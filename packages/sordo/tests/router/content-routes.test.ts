import { describe, expect, test } from "bun:test";
import { createRenderer } from "../../src/render/index.tsx";
import { createRouter } from "../../src/router/index.ts";
import { parseRouteFile } from "../../src/router/pattern.ts";
import { createServer } from "../../src/server/index.ts";

const APP = `${import.meta.dir}/../fixtures/content-app/app`;

async function build() {
	const { routes, fallback, entries } = await createRouter({
		appDir: APP,
		renderer: createRenderer({}),
	});
	return { server: createServer({ routes, fallback }), entries };
}

describe("parseRouteFile content handlers", () => {
	test("sitemap.xml.ts maps to /sitemap.xml as a handler", () => {
		const p = parseRouteFile("sitemap.xml.ts");
		expect(p.bunPattern).toBe("/sitemap.xml");
		expect(p.kind).toBe("api");
	});

	test("nested content handler", () => {
		expect(parseRouteFile("docs/llms.txt.ts").bunPattern).toBe(
			"/docs/llms.txt",
		);
	});

	test("plain .ts outside api/ is still rejected", () => {
		expect(() => parseRouteFile("foo.ts")).toThrow(/Non-API route/);
	});

	test("_404.tsx is the not-found entry", () => {
		expect(parseRouteFile("_404.tsx").kind).toBe("notFound");
	});
});

describe("content routes + custom 404", () => {
	test("/sitemap.xml serves its own Content-Type", async () => {
		const { server } = await build();
		const res = await server.fetch(new Request("http://localhost/sitemap.xml"));
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("application/xml");
		expect(await res.text()).toBe("<urlset/>");
	});

	test("/robots.txt is served", async () => {
		const { server } = await build();
		const res = await server.fetch(new Request("http://localhost/robots.txt"));
		expect(res.headers.get("Content-Type")).toBe("text/plain");
	});

	test("unknown path renders the app 404 page with status 404", async () => {
		const { server } = await build();
		const res = await server.fetch(new Request("http://localhost/nope"));
		expect(res.status).toBe(404);
		expect(res.headers.get("Content-Type")).toContain("text/html");
		expect(await res.text()).toContain("custom not found");
	});

	test("/_404 is not routable as a page", async () => {
		const { server } = await build();
		const res = await server.fetch(new Request("http://localhost/_404"));
		expect(res.status).toBe(404);
		expect(await res.text()).toContain("custom not found");
	});

	test("ctx.notFound() in a handler renders the 404 page", async () => {
		const { server } = await build();
		const res = await server.fetch(
			new Request("http://localhost/sitemap.xml", { method: "POST" }),
		);
		expect(res.status).toBe(404);
		expect(await res.text()).toContain("custom not found");
	});

	test("without _404.tsx the fallback stays plain text", async () => {
		const { routes, fallback } = await createRouter({
			appDir: `${import.meta.dir}/../fixtures/basic-app/app`,
			renderer: createRenderer({}),
		});
		const res = await createServer({ routes, fallback }).fetch(
			new Request("http://localhost/nope"),
		);
		expect(res.status).toBe(404);
		expect(await res.text()).toBe("Not Found");
	});
});
