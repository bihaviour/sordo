import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setupDevClient } from "../../src/dev/client.ts";

const APP_DIR = join(import.meta.dir, "..", "fixtures", "build-app", "app");
const created: string[] = [];

afterAll(async () => {
	for (const d of created) await Bun.$`rm -rf ${d}`.quiet();
	await Bun.$`rm -rf ${join(APP_DIR, "sordo-gen")}`.quiet();
});

// Regression for #100: bundling the server entry inside the `bun --hot` dev
// child failed under Bun's isolated linker. Dev SSR runs in-process, so the
// dev client must build only the client half.
test("setupDevClient bundles islands without a server entry or bundle", async () => {
	const outDir = (
		await Bun.$`mktemp -d -t sordo-devclient.XXXXXX`.text()
	).trim();
	created.push(outDir);
	await Bun.$`rm -rf ${join(APP_DIR, "sordo-gen")}`.quiet();

	const dev = await setupDevClient({
		appDir: APP_DIR,
		outDir,
		hydrate: "off",
		css: null,
	});

	expect(dev.manifest.entry).toMatch(/^\/_sordo\/client\/client-entry-/);
	expect(Object.keys(dev.manifest.islands)).toContain("counter");
	expect(existsSync(join(outDir, "server"))).toBeFalse();
	expect(existsSync(join(APP_DIR, "sordo-gen", "server-entry.ts"))).toBeFalse();

	const route = Object.values(dev.routes)[0] as unknown as (
		req: Request,
	) => Promise<Response>;
	const res = await route(new Request(`http://x${dev.manifest.entry ?? ""}`));
	expect(res.status).toBe(200);
});
