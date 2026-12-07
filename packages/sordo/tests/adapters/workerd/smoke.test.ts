import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { build } from "../../../src/build/index.ts";
import {
	EDGE_COMPATIBILITY_DATE,
	runSmokeSuite,
	waitForListen,
} from "../smoke-harness.ts";

const FIXTURE = join(
	import.meta.dir,
	"..",
	"..",
	"fixtures",
	"edge-smoke",
	"app",
);

const available = Bun.which("workerd") !== null;

let outDir = "";
let proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
let base = "";

const port = 30000 + Math.floor(Math.random() * 1000);

beforeAll(async () => {
	if (!available) return;

	outDir = (await Bun.$`mktemp -d -t sordo-workerd-smoke.XXXXXX`.text()).trim();
	await build({
		appDir: FIXTURE,
		outDir,
		target: "edge",
		mode: "production",
	});

	const capnp = `${outDir}/config.capnp`;
	await Bun.write(
		capnp,
		`using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .worker)],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]
);
const worker :Workerd.Worker = (
  modules = [(name = "worker.js", esModule = embed "worker.js")],
  compatibilityDate = "${EDGE_COMPATIBILITY_DATE}"
);
`,
	);

	proc = Bun.spawn(["workerd", "serve", capnp], {
		cwd: outDir,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	base = `http://127.0.0.1:${port}`;
	await waitForListen(`${base}/`, proc);
}, 60_000);

afterAll(async () => {
	proc?.kill();
	if (outDir) await Bun.$`rm -rf ${outDir}`.quiet();
});

test.skipIf(!available)("workerd adapter smoke", async () => {
	expect(proc).not.toBeNull();
	await runSmokeSuite(base);
});
