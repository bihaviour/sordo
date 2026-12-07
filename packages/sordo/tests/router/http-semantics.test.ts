import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Middleware } from "../../src/middleware/index.ts";
import type { Renderer } from "../../src/render/index.tsx";
import { createCompiledRouter } from "../../src/router/index.ts";
import { createServer } from "../../src/server/index.ts";

const preflight: Middleware = async (req, _ctx, next) =>
	req.method === "OPTIONS" ? new Response(null, { status: 204 }) : next();

function compile(middleware?: Middleware) {
	return createCompiledRouter({
		entries: [],
		renderer: {} as Renderer,
		middleware,
		plugins: [
			{
				name: "routes",
				setup(server) {
					server.route("/api/:name", { GET: () => new Response("param") });
					server.route("/api/send", { POST: () => new Response("sent") });
				},
			},
		],
	});
}

let server: ReturnType<typeof Bun.serve>;
const request = (path: string, method = "GET") =>
	fetch(`http://localhost:${server.port}${path}`, {
		method,
		redirect: "manual",
	});

beforeAll(async () => {
	const router = await compile();
	server = Bun.serve({
		port: 0,
		routes: router.routes,
		fetch: router.fallback,
	});
});

afterAll(() => {
	server.stop(true);
});

describe("wrong method on Bun.serve", () => {
	test("is not handed to a less specific route", async () => {
		const res = await request("/api/send");
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("POST");
	});

	test("a method outside HTTP_METHODS is 405 too", async () => {
		const res = await request("/api/send", "PROPFIND");
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("POST");
	});

	test("middleware can answer a preflight", async () => {
		const { routes, fallback } = await compile(preflight);
		const res = await createServer({ routes, fallback }).fetch(
			new Request("http://x/api/send", { method: "OPTIONS" }),
		);
		expect(res.status).toBe(204);
	});
});

test("the in-process matcher ranks routes by specificity, as Bun does", async () => {
	const { routes, fallback } = await compile();
	const res = await createServer({ routes, fallback }).fetch(
		new Request("http://x/api/send"),
	);
	expect(res.status).toBe(405);
});

test("a redirect target never starts with two slashes", async () => {
	const res = await request("//api//send/");
	expect(res.status).toBe(308);
	expect(res.headers.get("location")).toBe("/api/send");
});
