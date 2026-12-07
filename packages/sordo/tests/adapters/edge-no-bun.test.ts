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
const ENV_APP = join(
	import.meta.dir,
	"..",
	"fixtures",
	"public-env-app",
	"app",
);
const outDirs: string[] = [];
let worker: Worker;
let outDir = "";
// console.error output from inside the realm, one string per call.
const errors: string[] = [];

async function loadWorker(
	env?: { public?: string[]; required?: string[] },
	appDir = APP,
): Promise<{ worker: Worker; outDir: string }> {
	const dir = (await Bun.$`mktemp -d -t sordo-edge-nobun.XXXXXX`.text()).trim();
	outDirs.push(dir);
	await build({
		appDir,
		outDir: dir,
		target: "edge",
		mode: "production",
		env,
	});

	const src = await Bun.file(`${dir}/worker.js`).text();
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
		console: {
			...console,
			error: (...args: unknown[]) => {
				errors.push(
					args
						.map((a) => (a instanceof Error ? `${a.message}` : String(a)))
						.join(" "),
				);
			},
		},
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
	return {
		worker: await vm.runInContext(`(async () => {${body}\n})()`, realm),
		outDir: dir,
	};
}

beforeAll(async () => {
	const prev = Bun.env.PUBLIC_SMOKE_SITE;
	Bun.env.PUBLIC_SMOKE_SITE = "https://smoke.example";
	try {
		({ worker, outDir } = await loadWorker({ public: ["PUBLIC_SMOKE_SITE"] }));
	} finally {
		if (prev === undefined) delete Bun.env.PUBLIC_SMOKE_SITE;
		else Bun.env.PUBLIC_SMOKE_SITE = prev;
	}
});

afterAll(async () => {
	for (const dir of outDirs) await Bun.$`rm -rf ${dir}`.quiet();
	await Bun.$`rm -rf ${join(APP, "sordo-gen")} ${join(ENV_APP, "sordo-gen")}`.quiet();
});

const get = (
	path: string,
	headers?: HeadersInit,
	method = "GET",
): Promise<Response> =>
	worker.fetch(new Request(`http://x${path}`, { headers, method }), {}, {});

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

test("edge worker answers HEAD like GET without a body (#112)", async () => {
	for (const path of ["/", "/api/ping"]) {
		const res = await get(path, undefined, "HEAD");
		expect({ path, status: res.status }).toEqual({ path, status: 200 });
		expect(await res.text()).toBe("");
	}
	const page = await get("/", undefined, "HEAD");
	expect(page.headers.get("content-type") ?? "").toContain("text/html");
});

test("edge worker answers a malformed percent-escape with 400 (#116)", async () => {
	const res = await get("/api/echo/%E0%A4%A");
	expect(res.status).toBe(400);
	expect((await get("/api/echo/caf%C3%A9")).status).toBe(200);
});

test("a throwing handler is a logged plain 500, not a rejected fetch (#115, #116)", async () => {
	errors.length = 0;
	const res = await get("/api/throw", { "x-request-id": "edge-throw-1234" });
	expect(res.status).toBe(500);
	expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
	expect(res.headers.get("x-request-id")).toBe("edge-throw-1234");
	const body = await res.text();
	expect(body).toBe("Internal Server Error");
	const lines = errors.filter((l) => l.includes("edge smoke handler exploded"));
	expect(lines).toHaveLength(1);
	expect(lines[0]).toContain("edge-throw-1234");
});

test("env.public is inlined at build and readable from ctx.env (#119)", async () => {
	const res = await get("/api/env");
	expect(await res.json()).toEqual({ site: "https://smoke.example" });
	const src = await Bun.file(`${outDir}/worker.js`).text();
	expect(src).toContain("https://smoke.example");
});

test("env.public reaches SSR and the client chunk as a literal (#119)", async () => {
	const prev = Bun.env.PUBLIC_ENV_FIXTURE_SITE;
	Bun.env.PUBLIC_ENV_FIXTURE_SITE = "https://fixture.example";
	let loaded: Awaited<ReturnType<typeof loadWorker>>;
	try {
		loaded = await loadWorker({ public: ["PUBLIC_ENV_*"] }, ENV_APP);
	} finally {
		if (prev === undefined) delete Bun.env.PUBLIC_ENV_FIXTURE_SITE;
		else Bun.env.PUBLIC_ENV_FIXTURE_SITE = prev;
	}
	const fetchPath = (path: string) =>
		loaded.worker.fetch(new Request(`http://x${path}`), {}, {});

	// SSR on a runtime with no `process` global.
	expect(await (await fetchPath("/")).text()).toContain(
		'data-site="https://fixture.example"',
	);
	const manifest = (await Bun.file(
		`${loaded.outDir}/manifest.json`,
	).json()) as {
		islands: Record<string, string>;
	};
	const chunks = (
		await Promise.all(
			Object.values(manifest.islands).map(async (u) =>
				(await fetchPath(u)).text(),
			),
		)
	).join("\n");
	expect(chunks).toContain("https://fixture.example");
	expect(chunks).not.toContain("process.env.PUBLIC_ENV_FIXTURE_SITE");
});

test("a missing env.required name is a logged 500 on every request (#119)", async () => {
	const { worker: strict } = await loadWorker({
		required: ["SORDO_SMOKE_MUST_EXIST"],
	});
	errors.length = 0;
	const res = await strict.fetch(new Request("http://x/api/ping"), {}, {});
	expect(res.status).toBe(500);
	expect(errors.join("\n")).toContain("MissingEnv: SORDO_SMOKE_MUST_EXIST");

	const { worker: ok } = await loadWorker({
		required: ["SORDO_SMOKE_MUST_EXIST"],
	});
	const bound = await ok.fetch(
		new Request("http://x/api/ping"),
		{ SORDO_SMOKE_MUST_EXIST: "yes" },
		{},
	);
	expect(bound.status).toBe(200);
});
