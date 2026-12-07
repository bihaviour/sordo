import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { build } from "../../../src/build/index.ts";
import { runSmokeSuite, waitForListen } from "../smoke-harness.ts";

const FIXTURE = join(
	import.meta.dir,
	"..",
	"..",
	"fixtures",
	"edge-smoke",
	"app",
);

const available = Bun.which("deno") !== null;

let outDir = "";
let proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
let base = "";

const port = 30000 + Math.floor(Math.random() * 1000);

beforeAll(async () => {
	if (!available) return;

	outDir = (await Bun.$`mktemp -d -t sordo-deno-smoke.XXXXXX`.text()).trim();
	await build({
		appDir: FIXTURE,
		outDir,
		target: "edge",
		mode: "production",
	});

	proc = Bun.spawn(
		[
			"deno",
			"serve",
			"--allow-net",
			"--allow-read",
			"--allow-env",
			"--port",
			String(port),
			`${outDir}/worker.js`,
		],
		{ stdin: "ignore", stdout: "pipe", stderr: "pipe" },
	);
	base = `http://127.0.0.1:${port}`;
	await waitForListen(`${base}/`, proc);
}, 60_000);

afterAll(async () => {
	proc?.kill();
	if (outDir) await Bun.$`rm -rf ${outDir}`.quiet();
});

test.skipIf(!available)("deno adapter smoke", async () => {
	expect(proc).not.toBeNull();
	await runSmokeSuite(base);
});
