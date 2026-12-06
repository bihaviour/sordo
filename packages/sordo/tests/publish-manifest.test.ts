import { expect, test } from "bun:test";
import { join } from "node:path";

// npm 11 strips `bin` entries written as "./bin/x" at publish time, shipping a
// package with no CLI. Keep bin paths bare and pointing at real files.
const PACKAGES = join(import.meta.dir, "..", "..");

for (const name of ["sordo", "create-sordo"]) {
	test(`${name} bin paths survive npm publish`, async () => {
		const dir = join(PACKAGES, name);
		const pkg = (await Bun.file(join(dir, "package.json")).json()) as {
			bin: Record<string, string>;
		};
		expect(Object.keys(pkg.bin).length).toBeGreaterThan(0);
		for (const path of Object.values(pkg.bin)) {
			expect(path).not.toStartWith("./");
			expect(await Bun.file(join(dir, path)).exists()).toBe(true);
		}
	});
}
