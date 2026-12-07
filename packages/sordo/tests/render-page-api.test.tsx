// A page's head, status and headers from loader data (#125).
import { describe, expect, test } from "bun:test";
import { makeContext } from "../src/middleware/index.ts";
import { NAV_HEADER } from "../src/render/bootstrap.ts";
import {
	createRenderer,
	type HeadArgs,
	type PageModule,
	pageData,
} from "../src/render/index.tsx";
import type { RouteEntry } from "../src/types.ts";

const entry: RouteEntry = {
	filePath: "/page.tsx",
	bunPattern: "/hotels/:city",
	kind: "page",
	segments: [],
};

async function render(
	mod: PageModule,
	{ nav = false }: { nav?: boolean } = {},
): Promise<Response> {
	const renderer = createRenderer({
		modules: { [entry.filePath]: mod },
		manifest: nav
			? { pages: { [entry.bunPattern]: "/_sordo/client/p.js" } }
			: {},
	});
	const req = new Request("http://x/hotels/ubud?ref=1", {
		headers: nav ? { [NAV_HEADER]: "1" } : {},
	});
	return renderer.renderPage(entry, req, makeContext(req, { city: "ubud" }));
}

const Page = ({ data }: { data?: { name: string } }) => <h1>{data?.name}</h1>;

describe("page API", () => {
	test("head and meta receive data, params and url", async () => {
		const res = await render({
			default: Page,
			loader: () => ({ name: "Ubud" }),
			meta: ({ data, params }: HeadArgs) => ({
				title: `${(data as { name: string }).name} (${params.city})`,
			}),
			head: ({ url }: HeadArgs) => <link rel="canonical" href={url.pathname} />,
		});
		const html = await res.text();
		expect(html).toContain("<title>Ubud (ubud)</title>");
		expect(html).toContain('<link rel="canonical" href="/hotels/ubud"/>');
		expect(res.status).toBe(200);
	});

	test("pageData sets status and headers and unwraps data", async () => {
		const res = await render({
			default: Page,
			loader: () =>
				pageData(
					{ name: "Gone" },
					{ status: 410, headers: { "Cache-Control": "max-age=60" } },
				),
		});
		expect(res.status).toBe(410);
		expect(res.headers.get("cache-control")).toBe("max-age=60");
		expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
		expect(await res.text()).toContain("<h1>Gone</h1>");
	});

	test("a plain result with a status key stays data", async () => {
		const res = await render({
			default: Page,
			loader: () => ({ name: "n", status: 404 }),
		});
		expect(res.status).toBe(200);
	});

	test("client navigation gets the data-driven title", async () => {
		for (const mod of [
			{ meta: ({ data }: HeadArgs) => ({ title: String(data) }) },
			{
				head: ({ data }: HeadArgs) => (
					<>
						<title>{String(data)}</title>
					</>
				),
			},
		]) {
			const res = await render(
				{ default: Page, loader: () => "Ubud", ...mod },
				{ nav: true },
			);
			expect(await res.json()).toMatchObject({
				title: "Ubud",
				bootstrap: { data: "Ubud" },
			});
		}
	});

	test("a navigation to a non-200 page carries the status", async () => {
		const res = await render(
			{ default: Page, loader: () => pageData(null, { status: 404 }) },
			{ nav: true },
		);
		expect(res.status).toBe(404);
		expect(res.headers.get("cache-control")).toBe("no-store");
	});
});
