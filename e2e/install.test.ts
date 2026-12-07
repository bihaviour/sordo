import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Exercises the framework the way a user gets it: packed tarballs, scaffolded
// by the packed @sordo/create, installed into a workspace that uses Bun's
// isolated linker. Slow and needs the npm registry for third-party deps, so it
// lives outside every package's default `bun test`.

const REPO = resolve(import.meta.dir, "..");
const PACKAGES = ["sordo", "create-sordo", "deploy-cloudflare"] as const;
const APP = "app";
const BOOT_DEADLINE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KILL_GRACE_MS = 5_000;

const root = mkdtempSync(join(tmpdir(), "sordo-e2e-install-"));
const packs = join(root, "packs");
const tool = join(root, "tool");
const workspace = join(root, APP);
const appDir = join(workspace, "apps", APP);
const sordoBin = join(appDir, "node_modules", ".bin", "sordo");

async function run(cmd: string[], cwd: string): Promise<string> {
	const proc = Bun.spawn(cmd, {
		cwd,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, NO_COLOR: "1" },
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) {
		throw new Error(`${cmd.join(" ")} exited ${code} in ${cwd}\n${out}${err}`);
	}
	return out;
}

function tarball(prefix: string): string {
	const name = readdirSync(packs).find(
		(f) => f.startsWith(prefix) && f.endsWith(".tgz"),
	);
	if (!name) throw new Error(`no ${prefix}*.tgz in ${packs}`);
	return join(packs, name);
}

async function editJson(
	path: string,
	edit: (json: Record<string, unknown>) => void,
): Promise<void> {
	const json = await Bun.file(path).json();
	edit(json);
	await Bun.write(path, `${JSON.stringify(json, null, 2)}\n`);
}

function freePort(): number {
	const s = Bun.serve({ port: 0, fetch: () => new Response() });
	const { port } = s;
	s.stop(true);
	if (port === undefined) throw new Error("no free port");
	return port;
}

function get(url: string): Promise<Response> {
	return fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

interface Server {
	base: string;
	log: () => Promise<string>;
}

async function boot(command: "start" | "dev"): Promise<Server> {
	const port = freePort();
	const base = `http://127.0.0.1:${port}`;
	// A file, not a pipe: nobody drains a pipe while the server runs, and
	// `sordo dev`'s re-exec'd child would hold it open past the parent's exit.
	const logFile = Bun.file(join(root, `${command}-${port}.log`));
	const proc = Bun.spawn(["bun", sordoBin, command, "--port", String(port)], {
		cwd: appDir,
		stdin: "ignore",
		stdout: logFile,
		stderr: logFile,
		env: { ...process.env, NO_COLOR: "1" },
	});
	const log = async () => {
		proc.kill("SIGTERM");
		const exited = await Promise.race([
			proc.exited.then(() => true),
			Bun.sleep(KILL_GRACE_MS).then(() => false),
		]);
		if (!exited) {
			proc.kill("SIGKILL");
			await proc.exited;
		}
		return logFile.text();
	};
	const deadline = Date.now() + BOOT_DEADLINE_MS;
	while (Date.now() < deadline && proc.exitCode === null) {
		const res = await get(`${base}/`).catch(() => undefined);
		if (res?.ok) return { base, log };
		await Bun.sleep(250);
	}
	throw new Error(`sordo ${command} did not serve ${base}/\n${await log()}`);
}

beforeAll(async () => {
	mkdirSync(packs);
	for (const pkg of PACKAGES) {
		await run(
			["bun", "pm", "pack", "--destination", packs, "--quiet"],
			join(REPO, "packages", pkg),
		);
	}
	const core = tarball("sordo-core-");
	const create = tarball("sordo-create-");
	const deployCloudflare = tarball("sordo-deploy-cloudflare-");

	mkdirSync(tool);
	await Bun.write(
		join(tool, "package.json"),
		JSON.stringify({
			name: "e2e-tool",
			private: true,
			dependencies: { "@sordo/create": `file:${create}` },
		}),
	);
	await run(["bun", "install"], tool);
	await run(
		[
			"bun",
			join(tool, "node_modules", ".bin", "create-sordo"),
			APP,
			"--yes",
			"--no-install",
			"--agent",
			"none",
			"--monorepo",
		],
		root,
	);

	await Bun.write(
		join(workspace, "bunfig.toml"),
		'[install]\nlinker = "isolated"\n',
	);
	const local = {
		"@sordo/core": `file:${core}`,
		"@sordo/deploy-cloudflare": `file:${deployCloudflare}`,
	};
	await editJson(join(workspace, "package.json"), (json) => {
		json.overrides = local;
	});
	await editJson(join(appDir, "package.json"), (json) => {
		json.dependencies = {
			...(json.dependencies as Record<string, string>),
			...local,
		};
	});
	await Bun.write(
		join(appDir, "app", "public", "robots.txt"),
		"User-agent: *\n",
	);
	await run(["bun", "install"], workspace);
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

test("@sordo packages resolve from the packed tarballs", async () => {
	const lock = await Bun.file(join(workspace, "bun.lock")).text();
	for (const prefix of ["sordo-core-", "sordo-deploy-cloudflare-"]) {
		expect(lock).toContain(tarball(prefix));
	}
	const proc = Bun.spawnSync(
		["bun", "-e", "console.log(import.meta.resolve('@sordo/core'))"],
		{ cwd: appDir },
	);
	expect(proc.stdout.toString()).toContain("/node_modules/.bun/@sordo+core@");
});

test("tsc --noEmit passes on the scaffolded app", async () => {
	await run(["bun", "run", "typecheck"], appDir);
});

test("the workspace root has its own sordo bin", async () => {
	await run(
		[join(workspace, "node_modules", ".bin", "sordo"), "-v"],
		workspace,
	);
});

test("sordo doctor passes from the app dir", async () => {
	await run(["bun", sordoBin, "doctor", "--offline", "--strict"], appDir);
});

test("sordo build succeeds", async () => {
	await run(["bun", sordoBin, "build"], appDir);
});

describe("sordo start", () => {
	let server: Server;

	beforeAll(async () => {
		server = await boot("start");
	});

	afterAll(async () => {
		await server?.log();
	});

	test("serves /", async () => {
		const res = await get(`${server.base}/`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/html");
	});

	test("serves an API route", async () => {
		const res = await get(`${server.base}/api/health`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
	});

	test("serves a client chunk under /_sordo/client/", async () => {
		const html = await (await get(`${server.base}/`)).text();
		const chunk = html.match(/\/_sordo\/client\/[^"']+\.js/)?.[0];
		expect(chunk).toBeDefined();
		const res = await get(`${server.base}${chunk}`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("javascript");
	});

	test("serves a public/ file", async () => {
		const res = await get(`${server.base}/robots.txt`);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("User-agent: *\n");
	});
});

// #100: `sordo dev` fails intermittently under isolated installs, so neither a
// pass nor a fail is stable enough to assert. Run it with `bun test --todo`.
test.todo("sordo dev serves / (#100)", async () => {
	const server = await boot("dev");
	try {
		const res = await get(`${server.base}/`);
		expect(res.status).toBe(200);
	} finally {
		await server.log();
	}
});
