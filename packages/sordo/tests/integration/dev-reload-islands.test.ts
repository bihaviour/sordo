import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { NAV_HEADER } from "../../src/render/bootstrap.ts";
import { DEADLINE_MS, type DevApp, startDevApp } from "../helpers/dev-app.ts";

// Room for a startup or restart deadline plus the assertions around it.
const TEST_TIMEOUT_MS = DEADLINE_MS * 2;

// End-to-end for the client side of `sordo dev` (issue #38): island edits
// must rebuild the dev client bundle and tell browsers to reload, and
// whole-tree hydrated pages (`export const hydrate = true`) must pick up
// edits and additions. Edits go through `bun --hot`; added files go through
// the parent's app-tree watcher, which restarts the child.

const island = (marker: string) => `import { useState } from "react";

export default function Counter() {
	const [n, setN] = useState(0);
	return (
		<button type="button" onClick={() => setN(n + 1)}>
			${marker} {n}
		</button>
	);
}
`;

const ISLAND_PAGE = `import { Island } from "@sordo/core/render";
import Counter from "../islands/counter.tsx";

export default function Page() {
	return (
		<main>
			<Island name="counter">
				<Counter />
			</Island>
		</main>
	);
}
`;

const hydratedPage = (marker: string) => `export const hydrate = true;

export default function Page() {
	return <main><h1>${marker}</h1></main>;
}
`;

const CLIENT_URL_RE = /\/_sordo\/client\/[^"'\s)]+\.js/g;
const RELATIVE_IMPORT_RE = /["'](\.\/[^"'\s]+\.js)["']/g;

// Every `/_sordo/client/*` chunk a page's HTML pulls in, transitively, mapped
// to its body. Follows both absolute chunk URLs and relative split-chunk imports.
async function clientChunks(
	app: DevApp,
	path: string,
): Promise<Map<string, string>> {
	const html = (await app.get(path)).body;
	const queue = [...html.matchAll(CLIENT_URL_RE)].map((m) => m[0]);
	const chunks = new Map<string, string>();
	while (queue.length > 0) {
		const url = queue.shift() as string;
		if (chunks.has(url)) continue;
		const res = await app.get(url);
		if (res.status !== 200) throw new Error(`${url} → ${res.status}`);
		chunks.set(url, res.body);
		for (const m of res.body.matchAll(CLIENT_URL_RE)) queue.push(m[0]);
		for (const m of res.body.matchAll(RELATIVE_IMPORT_RE)) {
			queue.push(new URL(m[1] as string, `http://x${url}`).pathname);
		}
	}
	return chunks;
}

function chunkContaining(
	chunks: Map<string, string>,
	marker: string,
): string | undefined {
	for (const [url, body] of chunks) if (body.includes(marker)) return url;
	return undefined;
}

async function navPayload(
	app: DevApp,
	path: string,
): Promise<{ hydrated: boolean; route?: string; script?: string }> {
	const res = await app.get(path, { headers: { [NAV_HEADER]: "1" } });
	return JSON.parse(res.body);
}

describe("sordo dev rebuilds the client for island and hydrated-page changes", () => {
	let app: DevApp;

	beforeAll(async () => {
		app = await startDevApp(
			"sordo-dev-islands-",
			{
				"app/islands/counter.tsx": island("ISLAND-V1"),
				"app/routes/index.tsx": ISLAND_PAGE,
				"app/routes/hydrated.tsx": hydratedPage("HYDRATED-V1"),
			},
			async (a) => {
				const chunks = await clientChunks(a, "/");
				return chunkContaining(chunks, "ISLAND-V1") !== undefined;
			},
		);
	}, TEST_TIMEOUT_MS);

	afterAll(async () => {
		await app?.stop();
	});

	test(
		"an island edit serves a new client chunk and broadcasts a reload",
		async () => {
			const before = await clientChunks(app, "/");
			const oldChunk = chunkContaining(before, "ISLAND-V1");
			expect(oldChunk).toBeDefined();
			const hmr = await app.hmr();
			try {
				app.write("app/islands/counter.tsx", island("ISLAND-V2"));
				await app.until(() => hmr.messages.some((m) => m.type === "reload"));

				let after = new Map<string, string>();
				await app.until(async () => {
					after = await clientChunks(app, "/");
					return chunkContaining(after, "ISLAND-V2") !== undefined;
				});
				const newChunk = chunkContaining(after, "ISLAND-V2");
				expect(newChunk).not.toBe(oldChunk);
				expect(chunkContaining(after, "ISLAND-V1")).toBeUndefined();
				// Rebuild wipes the old output, so the stale hash no longer serves.
				expect((await app.get(oldChunk as string)).status).toBe(404);
				// SSR re-rendered the island from the edited module too.
				expect((await app.get("/")).body).toContain("ISLAND-V2");
				// `bun --hot`, not a restart: the socket stayed up and saw no new hello.
				expect(hmr.messages.filter((m) => m.type === "hello")).toHaveLength(1);
				expect(app.output()).not.toContain("restarting");
			} finally {
				hmr.close();
			}
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"an edit to a hydrated page shows up on the next GET and in its page chunk",
		async () => {
			const nav = await navPayload(app, "/hydrated");
			expect(nav.hydrated).toBe(true);
			expect(nav.route).toBe("/hydrated");
			const oldScript = nav.script as string;
			expect((await app.get(oldScript)).body).toBeTruthy();

			app.write("app/routes/hydrated.tsx", hydratedPage("HYDRATED-V2"));
			await app.until(async () =>
				(await app.get("/hydrated")).body.includes("HYDRATED-V2"),
			);
			let chunks = new Map<string, string>();
			await app.until(async () => {
				chunks = await clientChunks(app, "/hydrated");
				return chunkContaining(chunks, "HYDRATED-V2") !== undefined;
			});
			expect(chunkContaining(chunks, "HYDRATED-V1")).toBeUndefined();
			expect((await navPayload(app, "/hydrated")).script).not.toBe(oldScript);
			expect(app.output()).not.toContain("restarting");
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a newly added hydrated page is routed and gets a manifest.pages entry",
		async () => {
			expect((await app.get("/fresh")).status).toBe(404);
			const { serverId, close } = await app.hmr();
			close();
			app.write("app/routes/fresh.tsx", hydratedPage("FRESH-PAGE"));
			// Added files take the restart path, not `bun --hot`.
			await app.untilRestarted(serverId);
			await app.until(async () => {
				const res = await app.get("/fresh");
				return res.status === 200 && res.body.includes("FRESH-PAGE");
			});
			// The renderer only answers a nav request with `hydrated: true` when
			// `manifest.pages` has the route.
			const nav = await navPayload(app, "/fresh");
			expect(nav.hydrated).toBe(true);
			expect(nav.route).toBe("/fresh");
			expect((await app.get(nav.script as string)).status).toBe(200);
			const chunks = await clientChunks(app, "/fresh");
			expect(chunkContaining(chunks, "FRESH-PAGE")).toBeDefined();
			expect(app.output()).toContain("restarting");
		},
		TEST_TIMEOUT_MS,
	);
});
