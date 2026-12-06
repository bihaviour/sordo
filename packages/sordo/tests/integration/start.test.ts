import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../../src/build/index.ts";
import { resolveServerCommand } from "../../src/cli/start.ts";

// `sordo build` + `sordo start` against an app with an island: every client
// URL the page or manifest references must be served by the production server,
// not just the HTML (#64).

const PKG_DIR = resolve(import.meta.dir, "../..");
const BIN = join(PKG_DIR, "bin/sordo.ts");
const FIXTURES = join(PKG_DIR, "tests/fixtures");
const DEADLINE_MS = 60_000;

let appRoot = "";
let outDir = "";
let proc: ReturnType<typeof Bun.spawn> | null = null;
let base = "";
let log = "";

function writeApp(root: string): void {
	const src = "../../../../../src";
	const files: Record<string, string> = {
		"app/islands/counter.tsx": `import * as React from "react";
export default function Counter(props: { start?: number }) {
	const [n, setN] = React.useState(props.start ?? 0);
	return <button type="button" onClick={() => setN(n + 1)}>count: {n}</button>;
}
`,
		"app/routes/index.tsx": `import { Island } from "${src}/render/island.tsx";
import Counter from "../islands/counter.tsx";
export default function Home() {
	return (
		<main>
			<h1>start smoke</h1>
			<Island name="counter" props={{ start: 2 }}><Counter start={2} /></Island>
		</main>
	);
}
`,
	};
	for (const [rel, body] of Object.entries(files)) {
		const path = join(root, rel);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, body);
	}
}

async function until(probe: () => Promise<boolean>): Promise<void> {
	const deadline = Date.now() + DEADLINE_MS;
	while (Date.now() < deadline) {
		if (await probe().catch(() => false)) return;
		await Bun.sleep(100);
	}
	throw new Error(`sordo start never became ready:\n${log}`);
}

beforeAll(async () => {
	// Inside the package so the app resolves react from the workspace.
	appRoot = mkdtempSync(join(FIXTURES, ".tmp-start-"));
	outDir = join(appRoot, ".sordo");
	writeApp(appRoot);
	await build({
		appDir: join(appRoot, "app"),
		outDir,
		target: "bun",
		mode: "production",
	});

	const port = 31000 + Math.floor(Math.random() * 2000);
	proc = Bun.spawn(
		[process.execPath, BIN, "start", "--port", String(port), "--out", outDir],
		{ cwd: appRoot, stdout: "pipe", stderr: "pipe", env: { ...process.env } },
	);
	for (const stream of [proc.stdout, proc.stderr]) {
		void new Response(stream as ReadableStream).text().then((t) => {
			log += t;
		});
	}
	base = `http://127.0.0.1:${port}`;
	await until(async () => (await fetch(`${base}/`)).status === 200);
}, DEADLINE_MS * 2);

afterAll(() => {
	proc?.kill();
	if (appRoot) rmSync(appRoot, { recursive: true, force: true });
});

test("serves the page on the --port it was given", async () => {
	const res = await fetch(`${base}/`);
	expect(res.status).toBe(200);
	const html = await res.text();
	expect(html).toContain("start smoke");
	expect(html).toContain('data-island="counter"');
});

test("serves every /_sordo/client/* URL in the page and the manifest", async () => {
	const html = await (await fetch(`${base}/`)).text();
	const manifest = (await Bun.file(join(outDir, "manifest.json")).json()) as {
		entry?: string;
		islands: Record<string, string>;
	};
	const fromHtml = html.match(/\/_sordo\/client\/[^"'\s)]+/g) ?? [];
	const urls = new Set([
		...fromHtml,
		...(manifest.entry ? [manifest.entry] : []),
		...Object.values(manifest.islands),
	]);
	expect(manifest.islands.counter).toBeDefined();
	expect(urls.size).toBeGreaterThan(0);

	for (const url of urls) {
		const res = await fetch(`${base}${url}`);
		expect({ url, status: res.status }).toEqual({ url, status: 200 });
		expect(res.headers.get("content-type") ?? "").toContain("javascript");
	}
});

test("start without a build reports it instead of crashing", async () => {
	const empty = mkdtempSync(join(tmpdir(), "sordo-start-empty-"));
	try {
		expect(await resolveServerCommand(join(empty, ".sordo"))).toBeNull();
		const res = Bun.spawnSync(
			[process.execPath, BIN, "start", "--no-update-check"],
			{ cwd: empty, stdout: "pipe", stderr: "pipe" },
		);
		const out = `${res.stdout.toString()}${res.stderr.toString()}`;
		expect(res.exitCode).not.toBe(0);
		expect(out).toContain("Run `sordo build` first");
	} finally {
		rmSync(empty, { recursive: true, force: true });
	}
});
