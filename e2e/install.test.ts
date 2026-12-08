import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	boot,
	editJson,
	get,
	packPackages,
	run,
	type Server,
} from "./harness.ts";

// Exercises the framework the way a user gets it: packed tarballs, scaffolded
// by the packed @sordo/create, installed into a workspace that uses Bun's
// isolated linker. Slow and needs the npm registry for third-party deps, so it
// lives outside every package's default `bun test`.

const PACKAGES = ["sordo", "create-sordo", "deploy-cloudflare"] as const;
const APP = "app";

const root = mkdtempSync(join(tmpdir(), "sordo-e2e-install-"));
const tool = join(root, "tool");
const workspace = join(root, APP);
const appDir = join(workspace, "apps", APP);
const sordoBin = join(appDir, "node_modules", ".bin", "sordo");
let tarball: (prefix: string) => string;

beforeAll(async () => {
	tarball = await packPackages(join(root, "packs"), PACKAGES);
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
		server = await boot(root, appDir, "start");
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

// #100: `sordo dev` used to fail to start under isolated installs.
test("sordo dev serves / (#100)", async () => {
	const server = await boot(root, appDir, "dev");
	try {
		const res = await get(`${server.base}/`);
		expect(res.status).toBe(200);
	} finally {
		await server.log();
	}
});
