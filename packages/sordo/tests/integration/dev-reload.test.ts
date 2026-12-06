import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { DEADLINE_MS, type DevApp, startDevApp } from "../helpers/dev-app.ts";

// Room for a startup or restart deadline plus the assertions around it.
const TEST_TIMEOUT_MS = DEADLINE_MS * 2;

// End-to-end: a running `sordo dev` must serve edits to existing routes and
// newly added / removed routes without a restart by the user. Regression for
// the dev bootstrap blocking the entry's top-level evaluation (which silently
// disables `bun --hot`) and for new files being invisible to the module graph.

const page = (marker: string) =>
	`export default function Page() { return <main><h1>${marker}</h1></main>; }\n`;

describe("sordo dev picks up route edits and additions without a restart", () => {
	let app: DevApp;

	beforeAll(async () => {
		app = await startDevApp(
			"sordo-dev-reload-",
			{ "app/routes/index.tsx": page("FIRST-RENDER") },
			async (a) => (await a.get("/")).body.includes("FIRST-RENDER"),
		);
	}, TEST_TIMEOUT_MS);

	afterAll(async () => {
		await app?.stop();
	});

	test(
		"editing an already-served page re-renders it",
		async () => {
			app.write("app/routes/index.tsx", page("EDITED-RENDER"));
			await app.until(async () =>
				(await app.get("/")).body.includes("EDITED-RENDER"),
			);
			// Served via `bun --hot`, not a process restart: the dev build's own
			// output (sordo-gen/, .sordo/) must not count as an added file.
			// The log line can trail the first fresh response, so poll for it.
			await app.until(() => app.output().includes("reloaded"));
			expect(app.output()).not.toContain("restarting");
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a newly added route is served",
		async () => {
			expect((await app.get("/about")).status).toBe(404);
			const { serverId, close } = await app.hmr();
			close();
			app.write("app/routes/about.tsx", page("ABOUT-PAGE"));
			await app.untilRestarted(serverId);
			await app.until(async () => {
				const res = await app.get("/about");
				return res.status === 200 && res.body.includes("ABOUT-PAGE");
			});
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"edits to the newly added route are picked up too",
		async () => {
			app.write("app/routes/about.tsx", page("ABOUT-EDITED"));
			await app.until(async () =>
				(await app.get("/about")).body.includes("ABOUT-EDITED"),
			);
		},
		TEST_TIMEOUT_MS,
	);

	test(
		"a deleted route stops being served",
		async () => {
			const { serverId, close } = await app.hmr();
			close();
			unlinkSync(join(app.root, "app/routes/about.tsx"));
			// `bun --hot` can serve the 404 from the old child before the tree
			// watcher kills it, so wait for the restarted child before asserting.
			await app.untilRestarted(serverId);
			await app.until(async () => (await app.get("/about")).status === 404);
			expect((await app.get("/")).body).toContain("EDITED-RENDER");
		},
		TEST_TIMEOUT_MS,
	);
});
