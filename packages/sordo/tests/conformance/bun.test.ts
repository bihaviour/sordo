import { afterAll, beforeAll } from "bun:test";
import { join } from "node:path";
import { build } from "../../src/build/index.ts";
import { waitForListen } from "../adapters/smoke-harness.ts";
import {
	collectLogs,
	discover,
	FIXTURE,
	type RunningServer,
	randomPort,
	registerConformance,
} from "./runner.ts";

const CLI = join(import.meta.dir, "..", "..", "bin", "sordo.ts");

let outDir = "";
let proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
let server: RunningServer | null = null;

beforeAll(async () => {
	outDir = (
		await Bun.$`mktemp -d -t sordo-conformance-bun.XXXXXX`.text()
	).trim();
	await build({
		appDir: `${FIXTURE}/app`,
		outDir,
		target: "bun",
		mode: "production",
	});

	const port = randomPort();
	proc = Bun.spawn(
		[
			process.execPath,
			CLI,
			"start",
			"--no-update-check",
			"--out",
			outDir,
			"--port",
			String(port),
		],
		{
			cwd: FIXTURE,
			env: { ...process.env, NODE_ENV: "production" },
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const base = `http://127.0.0.1:${port}`;
	await waitForListen(`${base}/`, proc);
	const { logs } = collectLogs(proc);
	server = { base, logs, discovered: await discover(base) };
}, 60_000);

afterAll(async () => {
	proc?.kill();
	await proc?.exited;
	if (outDir) await Bun.$`rm -rf ${outDir}`.quiet();
});

registerConformance("bun", () => {
	if (!server) throw new Error("sordo start did not come up");
	return server;
});
