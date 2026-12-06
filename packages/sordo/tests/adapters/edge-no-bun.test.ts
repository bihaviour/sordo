import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import vm from "node:vm";
import { build } from "../../src/build/index.ts";

// workerd has no `Bun` and, without nodejs_compat, no `process`. The workerd
// smoke only runs where the binary is installed, so this evaluates the built
// worker in a fresh realm that exposes web globals only (#51).

type Worker = {
	fetch: (req: Request, env?: unknown, ctx?: unknown) => Promise<Response>;
};

const APP = join(import.meta.dir, "..", "fixtures", "edge-smoke", "app");
let outDir = "";
let worker: Worker;

beforeAll(async () => {
	outDir = (await Bun.$`mktemp -d -t sordo-edge-nobun.XXXXXX`.text()).trim();
	await build({ appDir: APP, outDir, target: "edge", mode: "production" });

	const src = await Bun.file(`${outDir}/worker.js`).text();
	const body = src.replace(
		/export\s*\{\s*(\w+) as default\s*\};?\s*$/,
		"return $1;",
	);
	expect(body).not.toBe(src);

	const realm = vm.createContext({
		AbortController,
		atob,
		Blob,
		btoa,
		clearInterval,
		clearTimeout,
		console,
		crypto,
		FormData,
		Headers,
		MessageChannel,
		performance,
		queueMicrotask,
		ReadableStream,
		Request,
		Response,
		setInterval,
		setTimeout,
		structuredClone,
		TextDecoder,
		TextEncoder,
		TransformStream,
		URL,
		URLSearchParams,
		WritableStream,
	});
	expect(vm.runInContext("typeof Bun + typeof process", realm)).toBe(
		"undefinedundefined",
	);
	worker = await vm.runInContext(`(async () => {${body}\n})()`, realm);
});

afterAll(async () => {
	if (outDir) await Bun.$`rm -rf ${outDir}`.quiet();
	await Bun.$`rm -rf ${join(APP, "sordo-gen")}`.quiet();
});

const get = (path: string, headers?: HeadersInit): Promise<Response> =>
	worker.fetch(new Request(`http://x${path}`, { headers }), {}, {});

test("edge worker serves SSR, API and 404 without a Bun or process global", async () => {
	const home = await get("/");
	expect(home.status).toBe(200);
	expect(await home.text()).toContain("edge smoke");

	const api = await get("/api/ping");
	expect(api.status).toBe(200);
	expect(await api.json()).toEqual({ ok: true, mw: "ran" });

	const redir = await get("/old");
	expect(redir.status).toBe(302);

	expect((await get("/does-not-exist")).status).toBe(404);
});

test("edge worker with no ambient env omits dev-only Server-Timing", async () => {
	const res = await get("/api/ping");
	expect(res.headers.has("server-timing")).toBe(false);
	expect(res.headers.get("x-request-id") ?? "").toMatch(
		/^[A-Za-z0-9._-]{8,128}$/,
	);
});

test("edge worker reads the Cookie header and flushes Set-Cookie", async () => {
	const res = await get("/api/cookie", { cookie: "a=1; seen=yes" });
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ seen: "yes" });
	expect(res.headers.getSetCookie()).toEqual(["visited=1; Path=/"]);
});

test("edge worker serves every client chunk the manifest references (#64)", async () => {
	const manifest = (await Bun.file(`${outDir}/manifest.json`).json()) as {
		entry?: string;
		islands: Record<string, string>;
	};
	const urls = [
		...(manifest.entry ? [manifest.entry] : []),
		...Object.values(manifest.islands),
	];
	expect(urls.length).toBeGreaterThan(0);
	for (const url of urls) {
		const res = await get(url);
		expect({ url, status: res.status }).toEqual({ url, status: 200 });
		expect(res.headers.get("content-type") ?? "").toContain("javascript");
	}
});
