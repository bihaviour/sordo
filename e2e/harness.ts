import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const REPO = resolve(import.meta.dir, "..");
const BOOT_DEADLINE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const KILL_GRACE_MS = 5_000;

export async function run(cmd: string[], cwd: string): Promise<string> {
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

export async function packPackages(
	destination: string,
	packages: readonly string[],
): Promise<(prefix: string) => string> {
	mkdirSync(destination);
	for (const pkg of packages) {
		await run(
			["bun", "pm", "pack", "--destination", destination, "--quiet"],
			join(REPO, "packages", pkg),
		);
	}
	return (prefix) => {
		const name = readdirSync(destination).find(
			(f) => f.startsWith(prefix) && f.endsWith(".tgz"),
		);
		if (!name) throw new Error(`no ${prefix}*.tgz in ${destination}`);
		return join(destination, name);
	};
}

export async function editJson(
	path: string,
	edit: (json: Record<string, unknown>) => void,
): Promise<void> {
	const json = await Bun.file(path).json();
	edit(json);
	await Bun.write(path, `${JSON.stringify(json, null, 2)}\n`);
}

export function freePort(): number {
	const s = Bun.serve({ port: 0, fetch: () => new Response() });
	const { port } = s;
	s.stop(true);
	if (port === undefined) throw new Error("no free port");
	return port;
}

export function get(url: string, init?: RequestInit): Promise<Response> {
	return fetch(url, {
		...init,
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
}

export interface Server {
	base: string;
	log: () => Promise<string>;
}

// Waits for `GET /` on `base`; `log` stops the process and returns its output.
export async function serve(
	cmd: string[],
	opts: {
		cwd: string;
		logPath: string;
		base: string;
		env?: Record<string, string | undefined>;
	},
): Promise<Server> {
	// A file, not a pipe: nobody drains a pipe while the server runs, and
	// `sordo dev`'s re-exec'd child would hold it open past the parent's exit.
	const logFile = Bun.file(opts.logPath);
	const proc = Bun.spawn(cmd, {
		cwd: opts.cwd,
		stdin: "ignore",
		stdout: logFile,
		stderr: logFile,
		env: { ...process.env, NO_COLOR: "1", ...opts.env },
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
		const res = await get(`${opts.base}/`).catch(() => undefined);
		if (res?.ok) return { base: opts.base, log };
		await Bun.sleep(250);
	}
	throw new Error(
		`${cmd.join(" ")} did not serve ${opts.base}/\n${await log()}`,
	);
}

export function boot(
	root: string,
	appDir: string,
	command: "start" | "dev",
	env?: Record<string, string | undefined>,
): Promise<Server> {
	const port = freePort();
	const bin = join(appDir, "node_modules", ".bin", "sordo");
	return serve(["bun", bin, command, "--port", String(port)], {
		cwd: appDir,
		logPath: join(root, `${command}-${port}.log`),
		base: `http://127.0.0.1:${port}`,
		env,
	});
}
