import { describe, expect, spyOn, test } from "bun:test";
import { makeContext } from "../src/middleware/index.ts";
import { createRenderer } from "../src/render/index.tsx";
import type { RouteEntry } from "../src/types.ts";

const FIXTURES = `${import.meta.dir}/fixtures`;

function entryFor(filePath: string, bunPattern: string): RouteEntry {
	return {
		filePath,
		bunPattern,
		kind: "page",
		segments: [],
	};
}

describe("renderer", () => {
	test("returns streamed HTML with DOCTYPE and html content-type", async () => {
		const renderer = createRenderer({});
		const entry = entryFor(
			`${FIXTURES}/basic-app/app/routes/about.tsx`,
			"/about",
		);
		const req = new Request("http://localhost/about");
		const res = await renderer.renderPage(entry, req, makeContext(req));
		expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
		const body = await res.text();
		expect(body.startsWith("<!DOCTYPE html>")).toBe(true);
		expect(body).toContain("about page");
	});

	test("meta export produces <title>", async () => {
		const renderer = createRenderer({});
		const entry = entryFor(`${FIXTURES}/basic-app/app/routes/index.tsx`, "/");
		const req = new Request("http://localhost/");
		const res = await renderer.renderPage(entry, req, makeContext(req));
		const body = await res.text();
		expect(body).toContain("<title>Home</title>");
	});

	test("meta export still emits charset and viewport defaults", async () => {
		const renderer = createRenderer({});
		const entry = entryFor(`${FIXTURES}/basic-app/app/routes/index.tsx`, "/");
		const req = new Request("http://localhost/");
		const res = await renderer.renderPage(entry, req, makeContext(req));
		const body = await res.text();
		expect(body).toContain('<meta charSet="utf-8"');
		expect(body).toContain(
			'name="viewport" content="width=device-width, initial-scale=1"',
		);
	});

	test("dev: true renders an error page for a broken module", async () => {
		const renderer = createRenderer({ dev: true });
		const entry = entryFor(
			`${FIXTURES}/basic-app/app/routes/_does_not_exist.tsx`,
			"/nope",
		);
		const req = new Request("http://localhost/nope");
		const res = await renderer.renderPage(entry, req, makeContext(req));
		expect(res.status).toBe(500);
		const body = await res.text();
		expect(body).toContain("Render error");
		// no raw markup from the message — escaped output should never contain
		// a raw `<script>` tag injected through the inspected error.
		expect(body.toLowerCase()).not.toContain("<script>alert");
	});

	test("dev: true injects HMR client script", async () => {
		const renderer = createRenderer({ dev: true });
		const entry = entryFor(
			`${FIXTURES}/basic-app/app/routes/about.tsx`,
			"/about",
		);
		const req = new Request("http://localhost/about");
		const res = await renderer.renderPage(entry, req, makeContext(req));
		const body = await res.text();
		expect(body).toContain("__sordo_hmr");
	});
});

describe("renderer error logging (#115)", () => {
	async function render(mod: Record<string, unknown>, requestId: string) {
		const filePath = "/virtual/boom.tsx";
		const renderer = createRenderer({ modules: { [filePath]: mod } });
		const req = new Request("http://localhost/boom", {
			headers: { "x-request-id": requestId },
		});
		const spy = spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await renderer.renderPage(
				entryFor(filePath, "/boom"),
				req,
				makeContext(req),
			);
			await res.text();
			return { res, calls: spy.mock.calls.map((c) => c.map(String)) };
		} finally {
			spy.mockRestore();
		}
	}

	test("a component throw is a plain 500 logged once with the request id", async () => {
		const { res, calls } = await render(
			{
				default: () => {
					throw new Error("component exploded");
				},
			},
			"render-req-0001",
		);
		expect(res.status).toBe(500);
		expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.join(" ")).toContain("render-req-0001");
		expect(calls[0]?.join(" ")).toContain("component exploded");
	});

	test("a loader throw is logged once", async () => {
		const { res, calls } = await render(
			{
				default: () => null,
				loader: () => {
					throw new Error("loader exploded");
				},
			},
			"render-req-0002",
		);
		expect(res.status).toBe(500);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.join(" ")).toContain("loader exploded");
	});
});
