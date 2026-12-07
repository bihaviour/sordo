// Production `bun` target behaviour the conformance suite cannot reach: it
// needs its own app, a shell without NODE_ENV, or `--compile` (#106, #107).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupDevClient } from "../../src/dev/client.ts";
import { createServer } from "../../src/server/index.ts";
import { waitForListen } from "../adapters/smoke-harness.ts";

const BUILD_MODULE = join(import.meta.dir, "../../src/build/index.ts");
const FIXTURE_APP = join(import.meta.dir, "../fixtures/conformance-app/app");

// Inside the package, so the copied app resolves react like a fixture does.
const root = mkdtempSync(join(import.meta.dir, "../fixtures/.bun-target-"));
const appDir = join(root, "app");
const outside = mkdtempSync(join(tmpdir(), "sordo-bun-target-"));

beforeAll(async () => {
	cpSync(FIXTURE_APP, appDir, {
		recursive: true,
		filter: (src) => !src.endsWith("sordo-gen"),
	});
	await Bun.write(`${appDir}/public/img/logo@2x.png`, "png");
	await Bun.write(`${appDir}/public/my notes.txt`, "notes");
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
	rmSync(outside, { recursive: true, force: true });
});

// A child process, because NODE_ENV must be absent from the building shell.
async function buildWithoutNodeEnv(
	outDir: string,
	compile = false,
): Promise<{ code: number; stderr: string }> {
	const options = { appDir, outDir, target: "bun", compile };
	const env: Record<string, string | undefined> = { ...process.env };
	delete env.NODE_ENV;
	const proc = Bun.spawn(
		[
			process.execPath,
			"-e",
			`const { build } = await import(${JSON.stringify(BUILD_MODULE)});
await build(${JSON.stringify(options)});`,
		],
		{ env, stdout: "ignore", stderr: "pipe" },
	);
	const [stderr, code] = await Promise.all([
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code, stderr };
}

async function serve(
	cmd: string[],
	check: (base: string) => Promise<void>,
): Promise<void> {
	const port = 32000 + Math.floor(Math.random() * 1000);
	const proc = Bun.spawn(cmd, {
		cwd: outside,
		env: { ...process.env, NODE_ENV: undefined, PORT: String(port) },
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	try {
		const base = `http://127.0.0.1:${port}`;
		await waitForListen(`${base}/`, proc);
		await check(base);
	} finally {
		proc.kill();
		await proc.exited;
	}
}

async function expectPublicFiles(base: string): Promise<void> {
	for (const [path, body] of [
		["/robots.txt", "User-agent: *"],
		["/img/logo@2x.png", "png"],
		["/img/logo%402x.png", "png"],
		["/my%20notes.txt", "notes"],
		["/_sordo/assets/my%20notes.txt", "notes"],
	] as const) {
		const res = await fetch(`${base}${path}`);
		expect([path, res.status]).toEqual([path, 200]);
		expect(await res.text()).toContain(body);
	}
}

describe("non-compiled server", () => {
	const outDir = join(outside, "out");

	beforeAll(async () => {
		expect(await buildWithoutNodeEnv(outDir)).toMatchObject({ code: 0 });
	}, 60_000);

	test("bundles React's production build only", async () => {
		const bundle = await Bun.file(`${outDir}/server/server-entry.js`).text();
		expect(bundle).toContain(".production.js");
		expect(bundle).not.toMatch(/react[\w.-]*\.development\.js/);
	});

	test("serves public/ from a moved output directory", async () => {
		const moved = join(outside, "moved");
		cpSync(outDir, moved, { recursive: true });
		await serve(
			[process.execPath, `${moved}/server/server-entry.js`],
			async (base) => {
				await expectPublicFiles(base);
				const head = await fetch(`${base}/robots.txt`, { method: "HEAD" });
				expect(head.status).toBe(200);
				const etag = head.headers.get("etag") as string;
				const again = await fetch(`${base}/robots.txt`, {
					headers: { "if-none-match": etag },
				});
				expect(again.status).toBe(304);
			},
		);
	}, 30_000);
});

test.skipIf(process.platform === "win32")(
	"compiled binary serves public/ and ships React's production build",
	async () => {
		const outDir = join(outside, "compiled");
		expect(await buildWithoutNodeEnv(outDir, true)).toMatchObject({ code: 0 });
		const binary = await Bun.file(`${outDir}/server-bin`).bytes();
		expect(Buffer.from(binary).includes("react.development.js")).toBe(false);
		await serve([`${outDir}/server-bin`], expectPublicFiles);
	},
	120_000,
);

test("dev serves public/ at the site root", async () => {
	const dev = await setupDevClient({
		appDir,
		outDir: join(outside, "dev"),
		css: null,
		hydrate: "off",
	});
	const server = createServer({
		routes: dev.routes,
		fallback: () => new Response("miss", { status: 404 }),
	});
	for (const path of ["/robots.txt", "/_sordo/assets/robots.txt"]) {
		const res = await server.fetch(new Request(`http://x${path}`));
		expect(await res.text()).toContain("User-agent: *");
	}
}, 30_000);

test("a public/ file at a route's path fails the build", async () => {
	const clash = `${appDir}/public/api/json`;
	await Bun.write(clash, "clash");
	const result = await buildWithoutNodeEnv(join(outside, "clash"));
	rmSync(clash);
	expect(result.code).not.toBe(0);
	expect(result.stderr).toContain("would replace routes");
}, 30_000);
