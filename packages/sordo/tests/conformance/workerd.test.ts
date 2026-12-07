import { afterAll, beforeAll } from "bun:test";
import { build } from "../../src/build/index.ts";
import {
	EDGE_COMPATIBILITY_DATE,
	waitForListen,
} from "../adapters/smoke-harness.ts";
import {
	collectLogs,
	discover,
	FIXTURE,
	type RunningServer,
	randomPort,
	registerConformance,
} from "./runner.ts";

const available = Bun.which("workerd") !== null;

let outDir = "";
let proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
let server: RunningServer | null = null;

beforeAll(async () => {
	if (!available) return;

	outDir = (
		await Bun.$`mktemp -d -t sordo-conformance-workerd.XXXXXX`.text()
	).trim();
	await build({
		appDir: `${FIXTURE}/app`,
		outDir,
		target: "edge",
		mode: "production",
	});

	const port = randomPort();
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

	// --verbose: console output and uncaught exceptions reach stderr, as they
	// reach Workers Logs in production; the error rows look for them.
	proc = Bun.spawn(["workerd", "serve", "--verbose", capnp], {
		cwd: outDir,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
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

registerConformance(
	"edge",
	() => {
		if (!server) throw new Error("workerd did not come up");
		return server;
	},
	{ skip: !available },
);
