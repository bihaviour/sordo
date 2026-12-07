import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "../../src/build/index.ts";
import { waitForListen } from "../adapters/smoke-harness.ts";
import { collectLogs } from "../conformance/runner.ts";

// A production bun bundle started directly, with NODE_ENV unset, must behave
// like `sordo start`: the mode is the build's (#111). It also enforces
// `env.required` at boot (#119) and logs every error once (#115).

const PKG_DIR = resolve(import.meta.dir, "../..");
const FIXTURES = join(PKG_DIR, "tests/fixtures");
const REQUIRED = "SORDO_PROD_MODE_MUST_EXIST";

let appRoot = "";
let entry = "";
let proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
let base = "";
let logs: () => string = () => "";

function writeApp(root: string): void {
	const files: Record<string, string> = {
		"app/routes/index.tsx": `export default function Home() {
	return <h1>production mode</h1>;
}
`,
		"app/routes/boom.tsx": `export function loader() {
	throw new Error("prod-mode loader exploded");
}
export default function Boom() {
	return <p>never</p>;
}
`,
		"app/routes/api/throw.ts": `export function GET(): Response {
	throw new Error("prod-mode handler exploded");
}
`,
	};
	for (const [rel, body] of Object.entries(files)) {
		const path = join(root, rel);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, body);
	}
}

// The test runner's own env minus NODE_ENV and the required name.
function bareEnv(extra: Record<string, string> = {}): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(process.env)) {
		if (v !== undefined && k !== "NODE_ENV" && k !== REQUIRED) env[k] = v;
	}
	return { ...env, ...extra };
}

beforeAll(async () => {
	appRoot = mkdtempSync(join(FIXTURES, ".tmp-prod-mode-"));
	const outDir = join(appRoot, ".sordo");
	writeApp(appRoot);
	await build({
		appDir: join(appRoot, "app"),
		outDir,
		target: "bun",
		mode: "production",
		env: { required: [REQUIRED] },
	});
	entry = join(outDir, "server/server-entry.js");

	const port = 32000 + Math.floor(Math.random() * 2000);
	proc = Bun.spawn([process.execPath, entry], {
		cwd: appRoot,
		env: bareEnv({ PORT: String(port), [REQUIRED]: "set" }),
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	base = `http://127.0.0.1:${port}`;
	await waitForListen(`${base}/`, proc);
	({ logs } = collectLogs(proc));
}, 60_000);

afterAll(async () => {
	proc?.kill();
	await proc?.exited;
	if (appRoot) rmSync(appRoot, { recursive: true, force: true });
});

// Bun prints a code frame with the error, so the message itself can appear
// twice in one entry; count the framework's log lines for the request instead.
async function logLines(needle: string, line: string): Promise<number> {
	const deadline = Date.now() + 2_000;
	while (!logs().includes(needle) && Date.now() < deadline) {
		await Bun.sleep(50);
	}
	expect(logs()).toContain(needle);
	return logs()
		.split("\n")
		.filter((l) => l.includes(line)).length;
}

test("a throwing handler is a plain 500, logged once with the request id", async () => {
	const res = await fetch(`${base}/api/throw`, {
		headers: { "x-request-id": "prod-mode-0001" },
	});
	expect(res.status).toBe(500);
	expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
	expect(await res.text()).toBe("Internal Server Error");
	expect(
		await logLines(
			"prod-mode handler exploded",
			"[sordo] GET /api/throw (request prod-mode-0001) failed:",
		),
	).toBe(1);
});

test("a throwing loader is a plain 500, logged once", async () => {
	const res = await fetch(`${base}/boom`);
	expect(res.status).toBe(500);
	expect(await res.text()).toBe("Internal Server Error");
	expect(
		await logLines("prod-mode loader exploded", "[sordo] GET /boom "),
	).toBe(1);
});

test("no dev-only Server-Timing header without NODE_ENV", async () => {
	const res = await fetch(`${base}/`);
	await res.text();
	expect(res.status).toBe(200);
	expect(res.headers.has("server-timing")).toBe(false);
});

test("the server bundle carries React's production build", async () => {
	const src = await Bun.file(entry).text();
	expect(src).not.toMatch(/react-dom[\w.-]*\.development\.js/);
});

test("a missing env.required name stops the server before it binds", async () => {
	const res = Bun.spawnSync([process.execPath, entry], {
		cwd: appRoot,
		env: bareEnv({ PORT: "0" }),
		stdout: "pipe",
		stderr: "pipe",
		timeout: 20_000,
	});
	expect(res.exitCode).toBe(1);
	expect(res.stderr.toString()).toContain(`MissingEnv: ${REQUIRED}`);
});
