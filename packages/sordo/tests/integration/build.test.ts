import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { edgeAdapter } from "../../src/adapters/edge.ts";
import { assertNoRouteShadowing, build } from "../../src/build/index.ts";

const FIXTURES = join(import.meta.dir, "..", "fixtures");

// Spec 04 forbids `node:fs/promises` in framework code. Tests follow the same
// rule; mktemp/rm go through Bun.$ instead.
async function makeOut(): Promise<string> {
	const out = (await Bun.$`mktemp -d -t sordo-build.XXXXXX`.text()).trim();
	return out;
}

const created: string[] = [];

afterAll(async () => {
	for (const d of created) await Bun.$`rm -rf ${d}`.quiet();
	// gen dirs land inside fixtures — clean them too.
	for (const f of ["build-app", "no-middleware-app"]) {
		await Bun.$`rm -rf ${join(FIXTURES, f, "app", "sordo-gen")}`.quiet();
	}
});

test("zero-island project produces empty client manifest and no client files", async () => {
	const outDir = await makeOut();
	created.push(outDir);

	const res = await build({
		appDir: join(FIXTURES, "no-middleware-app/app"),
		outDir,
		target: "bun",
		mode: "production",
	});

	expect(res.clientManifest.entry).toBeNull();
	expect(Object.keys(res.clientManifest.islands)).toHaveLength(0);

	const glob = new Bun.Glob("**/*.{js,mjs}");
	const found: string[] = [];
	try {
		for await (const f of glob.scan({
			cwd: join(outDir, "client"),
			onlyFiles: true,
		})) {
			found.push(f);
		}
	} catch {
		// dir absent for zero-island case — that's fine
	}
	expect(found).toHaveLength(0);
});

test("one-island project emits an entry chunk and registers the island", async () => {
	const outDir = await makeOut();
	created.push(outDir);

	const res = await build({
		appDir: join(FIXTURES, "build-app/app"),
		outDir,
		target: "bun",
		mode: "production",
	});

	expect(res.clientManifest.entry).toBeString();
	expect(res.clientManifest.entry?.startsWith("/_sordo/client/")).toBeTrue();
	expect(res.clientManifest.islands.counter).toBeString();
	expect(
		res.clientManifest.islands.counter?.startsWith("/_sordo/client/"),
	).toBeTrue();

	// Spec acceptance: "exactly one chunk" for a single-island project.
	const glob = new Bun.Glob("**/*.js");
	let count = 0;
	for await (const _ of glob.scan({
		cwd: join(outDir, "client"),
		onlyFiles: true,
	}))
		count++;
	expect(count).toBe(1);
});

test("server bundle contains inlined route table and no runtime filesystem scan", async () => {
	const outDir = await makeOut();
	created.push(outDir);

	const res = await build({
		appDir: join(FIXTURES, "build-app/app"),
		outDir,
		target: "bun",
		mode: "production",
	});

	const source = await Bun.file(res.serverEntry).text();
	// Bun.build unquotes JSON object keys when bundling — accept either form.
	expect(source).toMatch(
		/bunPattern:\s*"\/api\/ping"|"bunPattern":\s*"\/api\/ping"/,
	);
	expect(source).not.toContain("Bun.Glob");
	expect(source).not.toMatch(/\bscanRoutes\s*\(/);
});

test("public assets are copied with content preserved", async () => {
	const outDir = await makeOut();
	created.push(outDir);

	const res = await build({
		appDir: join(FIXTURES, "build-app/app"),
		outDir,
		target: "bun",
		mode: "production",
	});

	const robots = res.assets.find((a) => a.src.endsWith("/robots.txt"));
	expect(robots).toBeDefined();
	if (!robots) throw new Error("robots.txt asset missing");
	const copied = await Bun.file(robots.dest).text();
	const original = await Bun.file(
		join(FIXTURES, "build-app/app/public/robots.txt"),
	).text();
	expect(copied).toBe(original);
});

test("edge target emits a `export default { fetch }` worker module", async () => {
	const outDir = await makeOut();
	created.push(outDir);

	const res = await build({
		appDir: join(FIXTURES, "build-app/app"),
		outDir,
		target: "edge",
		mode: "production",
	});

	const source = await Bun.file(res.serverEntry).text();
	expect(source).toMatch(
		/export\s*\{[^}]*\s+as\s+default\s*\}|export\s+default\s*\{/,
	);
	expect(source).toContain("fetch");
	// NODE_ENV is defined at build time: React's production server renderer.
	expect(source).not.toContain("react-dom-server.browser.development");
	expect(source).toContain("react-dom-server.browser.production");
});

test("edge worker never contains build-time secrets", async () => {
	const outDir = await makeOut();
	created.push(outDir);
	const SECRET = "sordo-test-secret-value-9f3a";
	process.env.SORDO_TEST_SECRET = SECRET;
	try {
		const res = await build({
			appDir: join(FIXTURES, "build-app/app"),
			outDir,
			target: "edge",
			mode: "production",
		});
		expect(await Bun.file(res.serverEntry).text()).not.toContain(SECRET);
	} finally {
		delete process.env.SORDO_TEST_SECRET;
	}
});

test.skipIf(process.platform === "win32")(
	"bun.compile embeds assets + chunks and serves them with no dist sidecar",
	async () => {
		const outDir = await makeOut();
		created.push(outDir);
		const port = 41000 + Math.floor(Math.random() * 2000);

		const res = await build({
			appDir: join(FIXTURES, "build-app/app"),
			outDir,
			target: "bun",
			mode: "production",
			compile: true,
			port,
		});

		const f = Bun.file(res.serverEntry);
		expect(await f.exists()).toBeTrue();
		// A `bun build --compile` binary embeds the Bun runtime — well over 1MB.
		expect(f.size).toBeGreaterThan(1_000_000);
		// Single-file deploy: no dist/assets sidecar.
		expect(
			await Bun.file(join(outDir, "assets/robots.txt")).exists(),
		).toBeFalse();

		// Run the binary from an EMPTY cwd so disk reads cannot satisfy assets —
		// everything served must come from the embedded-files table.
		const runDir = await makeOut();
		created.push(runDir);
		const proc = Bun.spawn({
			cmd: [res.serverEntry],
			cwd: runDir,
			stdout: "pipe",
			stderr: "pipe",
		});
		try {
			const baseUrl = `http://localhost:${port}`;
			let up = false;
			for (let i = 0; i < 100; i++) {
				try {
					await fetch(`${baseUrl}/_sordo/assets/robots.txt`);
					up = true;
					break;
				} catch {
					await Bun.sleep(100);
				}
			}
			if (!up) {
				throw new Error(
					`binary never bound :${port}\n${await new Response(proc.stderr).text()}`,
				);
			}

			const robotsRes = await fetch(`${baseUrl}/_sordo/assets/robots.txt`);
			expect(robotsRes.status).toBe(200);
			const original = await Bun.file(
				join(FIXTURES, "build-app/app/public/robots.txt"),
			).text();
			expect(await robotsRes.text()).toBe(original);

			const chunkUrl = res.clientManifest.entry;
			expect(chunkUrl).toBeString();
			const chunkRes = await fetch(`${baseUrl}${chunkUrl}`);
			expect(chunkRes.status).toBe(200);
			expect((await chunkRes.text()).length).toBeGreaterThan(0);
		} finally {
			proc.kill();
			await proc.exited;
		}
	},
	300_000,
);

test("edge + compile is a build error", async () => {
	const outDir = await makeOut();
	created.push(outDir);
	await expect(
		build({
			appDir: join(FIXTURES, "build-app/app"),
			outDir,
			target: "edge",
			mode: "production",
			compile: true,
		}),
	).rejects.toThrow(/only supported with target "bun"/);
});

test("apps without agents/tools/jobs bundle none of the AI runtime", async () => {
	for (const target of ["bun", "edge"] as const) {
		const outDir = await makeOut();
		created.push(outDir);
		const res = await build({
			appDir: join(FIXTURES, "build-app/app"),
			outDir,
			target,
			mode: "production",
		});
		const source = await Bun.file(res.serverEntry).text();
		expect(source).not.toContain("@anthropic-ai/sdk");
		expect(source).not.toContain("registerAgent");
	}
});

test("build empties client/ and server/ so stale chunks do not accumulate", async () => {
	const outDir = await makeOut();
	created.push(outDir);
	const opts = {
		appDir: join(FIXTURES, "no-middleware-app/app"),
		outDir,
		target: "bun" as const,
		mode: "production" as const,
	};
	await build(opts);
	await Bun.write(join(outDir, "client", "stale.js"), "// stale");
	await Bun.write(join(outDir, "server", "stale.js"), "// stale");
	await build(opts);
	expect(await Bun.file(join(outDir, "client", "stale.js")).exists()).toBe(
		false,
	);
	expect(await Bun.file(join(outDir, "server", "stale.js")).exists()).toBe(
		false,
	);
});

test("edge + external assets writes worker-assets and keeps bytes out of worker.js", async () => {
	const inlineOut = await makeOut();
	const externalOut = await makeOut();
	created.push(inlineOut, externalOut);
	const base = {
		appDir: join(FIXTURES, "build-app/app"),
		target: "edge",
		mode: "production",
	} as const;

	const inline = await build({ ...base, outDir: inlineOut });
	const external = await build({
		...base,
		outDir: externalOut,
		edgeAssets: "external",
	});

	const dir = join(externalOut, "worker-assets");
	const manifestPath = join(externalOut, "worker-assets-manifest.json");
	const manifest = (await Bun.file(manifestPath).json()) as Record<
		string,
		{ hash: string; bytes: number }
	>;
	// Everything in the assets directory is public, so no inventory there (#121).
	expect(await Bun.file(join(dir, "manifest.json")).exists()).toBeFalse();
	expect(
		await Bun.file(join(dir, "_sordo/manifest.json")).exists(),
	).toBeFalse();
	expect(external.artifacts).toContain(manifestPath);
	const urls = Object.keys(manifest);
	expect(urls.some((u) => u.startsWith("/_sordo/client/"))).toBeTrue();
	expect(urls).toContain("/_sordo/assets/robots.txt");
	expect(urls).toContain("/robots.txt");
	expect(urls).toContain("/.well-known/security.txt");
	for (const u of urls)
		expect(await Bun.file(join(dir, u)).exists()).toBeTrue();
	expect(await Bun.file(join(dir, "_headers")).text()).toContain("immutable");
	expect(external.artifacts).toContain(dir);

	const worker = await Bun.file(external.serverEntry).text();
	expect(worker).not.toContain("INLINE_ASSET_DATA");
	expect(await Bun.file(inline.serverEntry).text()).toContain(
		"INLINE_ASSET_DATA",
	);
	expect(inline.artifacts).not.toContain(dir);
	expect(worker.length).toBeLessThan(
		(await Bun.file(inline.serverEntry).text()).length,
	);
});

test("external assets refuse public/ files that would shadow a route", () => {
	const asset = (rel: string) => ({
		src: `/app/public/${rel}`,
		dest: "",
		publicPath: `/_sordo/assets/${rel}`,
		hash: "",
	});
	const entries = [
		{ bunPattern: "/", kind: "page", filePath: "/app/routes/index.tsx" },
		{
			bunPattern: "/robots.txt",
			kind: "api",
			filePath: "/app/routes/robots.txt.ts",
		},
		{
			bunPattern: "/docs",
			kind: "page",
			filePath: "/app/routes/docs/index.tsx",
		},
		{
			bunPattern: "/blog/:slug",
			kind: "page",
			filePath: "/app/routes/blog/[slug].tsx",
		},
	];
	for (const rel of [
		"index.html",
		"robots.txt",
		"docs.html",
		"docs/index.html",
	]) {
		expect(() => assertNoRouteShadowing([asset(rel)], entries)).toThrow(
			/would replace routes/,
		);
	}
	expect(() =>
		assertNoRouteShadowing(
			[asset("favicon.ico"), asset("blog/hello.html")],
			entries,
		),
	).not.toThrow();
});

test("external assets keep a public manifest.json and _headers and record them", async () => {
	const out = await makeOut();
	created.push(out);
	await Bun.write(`${out}/public/manifest.json`, '{"name":"pwa"}');
	await Bun.write(`${out}/public/_headers`, "/*\n  X-Frame-Options: DENY\n");
	await Bun.write(`${out}/server.js`, "export default {}");
	const asset = (rel: string) => ({
		src: `${out}/public/${rel}`,
		dest: "",
		publicPath: `/_sordo/assets/${rel}`,
		hash: "",
	});
	await edgeAdapter.emit(
		{
			serverEntryOut: `${out}/server.js`,
			serverEntrySrc: "",
			assets: [asset("manifest.json"), asset("_headers")],
			clientOutDir: `${out}/no-client`,
		},
		{ appDir: out, outDir: out, mode: "production", edgeAssets: "external" },
	);
	const dir = join(out, "worker-assets");
	expect(await Bun.file(join(dir, "manifest.json")).text()).toBe(
		'{"name":"pwa"}',
	);
	const headers = await Bun.file(join(dir, "_headers")).text();
	expect(headers).toContain("X-Frame-Options: DENY");
	expect(headers).toContain("immutable");
	const manifest = await Bun.file(
		join(out, "worker-assets-manifest.json"),
	).json();
	expect(Object.keys(manifest)).toEqual(
		expect.arrayContaining(["/manifest.json", "/_headers"]),
	);

	// An inline rebuild leaves nothing behind for a deploy to pick up.
	await edgeAdapter.emit(
		{
			serverEntryOut: `${out}/server.js`,
			serverEntrySrc: "",
			assets: [],
			clientOutDir: `${out}/no-client`,
		},
		{ appDir: out, outDir: out, mode: "production" },
	);
	expect(await Bun.file(join(dir, "_headers")).exists()).toBeFalse();
	expect(
		await Bun.file(join(out, "worker-assets-manifest.json")).exists(),
	).toBeFalse();
});
