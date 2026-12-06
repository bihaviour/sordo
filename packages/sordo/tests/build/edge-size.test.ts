import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeEdgeSize } from "../../src/build/edge-size.ts";
import { SordoConfigSchema } from "../../src/config/schema.ts";

let dir: string;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "sordo-edge-size-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

// Random bytes do not compress, so gz size ≈ raw size.
const noise = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function fixture() {
	await Bun.write(join(dir, "worker.js"), noise(2000));
	await Bun.write(join(dir, "big.bin"), noise(5000));
	await Bun.write(join(dir, "small.bin"), noise(500));
	return {
		workerPath: join(dir, "worker.js"),
		assets: [
			{ src: join(dir, "small.bin"), publicPath: "small.bin" },
			{ src: join(dir, "big.bin"), publicPath: "big.bin" },
		],
	};
}

test("reports inlined public/ total and files largest first", async () => {
	const r = await analyzeEdgeSize({
		...(await fixture()),
		inline: true,
		warnBytes: 10_000,
		maxBytes: 20_000,
	});
	expect(r.files.map((f) => f.publicPath)).toEqual(["big.bin", "small.bin"]);
	expect(r.publicBytes).toBeGreaterThan(5000);
	expect(r.level).toBe("ok");
});

test("warns at the threshold and errors above the platform limit", async () => {
	const f = await fixture();
	const base = { ...f, inline: true, maxBytes: 3000 };
	expect((await analyzeEdgeSize({ ...base, warnBytes: 1500 })).level).toBe(
		"warn",
	);
	expect(
		(await analyzeEdgeSize({ ...base, warnBytes: 1500, maxBytes: 1800 })).level,
	).toBe("error");
});

test("external mode lists no inlined public/ files", async () => {
	const r = await analyzeEdgeSize({
		...(await fixture()),
		inline: false,
		warnBytes: 10_000,
		maxBytes: 20_000,
	});
	expect(r.files).toEqual([]);
	expect(r.publicBytes).toBe(0);
});

test("adapter.edge thresholds default to 2.4 MB warn / 10 MB max and are configurable", () => {
	const d = SordoConfigSchema.parse({}).adapter.edge;
	expect(d.warnBytes).toBe(Math.round(0.8 * 3 * 1024 * 1024));
	expect(d.maxBytes).toBe(10 * 1024 * 1024);
	const c = SordoConfigSchema.parse({
		adapter: { edge: { maxBytes: 3 * 1024 * 1024 } },
	}).adapter.edge;
	expect(c.maxBytes).toBe(3 * 1024 * 1024);
	expect(c.assets).toBe("inline");
});
