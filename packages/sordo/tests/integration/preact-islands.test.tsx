import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { preactAliasPlugin } from "../../src/build/client-runtime.ts";
import { build } from "../../src/build/index.ts";
import { Island } from "../../src/render/island.tsx";
import Counter from "../fixtures/preact-app/app/islands/counter.tsx";

const FIXTURES = join(import.meta.dir, "..", "fixtures");
const PREACT_APP = join(FIXTURES, "preact-app", "app");
// bihaviour.com's total-JS budget for `/`, the target in #156.
const BUDGET_GZ = 60 * 1024;
const createdDirs: string[] = [];
let registered = false;

beforeAll(async () => {
	if (typeof document === "undefined") {
		const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
		GlobalRegistrator.register({ url: "http://localhost/" });
		registered = true;
	}
});

afterAll(async () => {
	for (const d of createdDirs) await Bun.$`rm -rf ${d}`.quiet();
	for (const f of ["preact-app", "preact-unsupported-app", "hydrate-app"]) {
		await Bun.$`rm -rf ${join(FIXTURES, f, "app", "sordo-gen")}`.quiet();
	}
	if (registered) {
		const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
		await GlobalRegistrator.unregister();
	}
});

async function makeOut(): Promise<string> {
	const out = (await Bun.$`mktemp -d -t sordo-preact.XXXXXX`.text()).trim();
	createdDirs.push(out);
	return out;
}

const STATIC_IMPORT_RE =
	/(?:import|export)\s*(?:[^"'`;]*?from\s*)?["'](\.\/[^"']+)["']/g;

// What a cold visit to a page with this one island downloads.
async function closure(clientDir: string, url: string) {
	const seen = new Set<string>();
	const queue = [url.replace("/_sordo/client/", "")];
	let text = "";
	while (queue.length > 0) {
		const rel = queue.pop() as string;
		if (seen.has(rel)) continue;
		seen.add(rel);
		const src = await Bun.file(`${clientDir}/${rel}`).text();
		text += src;
		for (const m of src.matchAll(STATIC_IMPORT_RE)) {
			queue.push((m[1] ?? "").slice(2));
		}
	}
	return { text, gz: Bun.gzipSync(text).length };
}

test("preact runtime: one-island page ships under 60 KB gz, without React", async () => {
	const out = await makeOut();
	const result = await build({
		appDir: PREACT_APP,
		outDir: out,
		islandRuntime: "preact",
	});
	const url = result.clientManifest.islands.counter as string;
	const { text, gz } = await closure(`${out}/client`, url);
	expect(gz).toBeLessThan(BUDGET_GZ);
	expect(text).not.toContain("__CLIENT_INTERNALS_DO_NOT_USE");
	expect(text).not.toContain("react.transitional.element");
});

test("preact runtime: hydrates React's SSR output and stays interactive", async () => {
	const out = await makeOut();
	const result = await build({
		appDir: PREACT_APP,
		outDir: out,
		islandRuntime: "preact",
	});
	document.body.innerHTML = renderToString(
		<Island name="counter" props={{ start: 2 }}>
			<Counter start={2} />
		</Island>,
	);
	const ssrButton = document.querySelector("button");
	expect(ssrButton?.textContent).toBe("count 2");

	const url = result.clientManifest.islands.counter as string;
	await import(`${out}/client/${url.replace("/_sordo/client/", "")}`);
	await Bun.sleep(0);

	const buttons = document.querySelectorAll("button");
	expect(buttons.length).toBe(1);
	// Hydration adopts the SSR node instead of re-creating it.
	expect(buttons[0]).toBe(ssrButton as HTMLButtonElement);
	(buttons[0] as HTMLButtonElement).click();
	await Bun.sleep(20);
	expect(document.querySelector("button")?.textContent).toBe("count 3");
});

test("preact runtime: a whole-tree hydrated page fails the build", async () => {
	const out = await makeOut();
	await expect(
		build({
			appDir: join(FIXTURES, "hydrate-app", "app"),
			outDir: out,
			islandRuntime: "preact",
		}),
	).rejects.toThrow(/hydrates islands only/);
});

test("preact runtime: a React 19 API preact/compat lacks fails the build", async () => {
	const out = await makeOut();
	await expect(
		build({
			appDir: join(FIXTURES, "preact-unsupported-app", "app"),
			outDir: out,
			islandRuntime: "preact",
		}),
	).rejects.toThrow(/useActionState is a React 19 API/);
});

test("preact runtime: missing preact names the install step", async () => {
	const dir = await makeOut();
	expect(() => preactAliasPlugin(dir)).toThrow(/bun add preact/);
});
