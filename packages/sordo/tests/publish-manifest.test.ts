import { expect, test } from "bun:test";
import { join } from "node:path";

// npm 11 strips `bin` entries written as "./bin/x" at publish time, shipping a
// package with no CLI. Keep bin paths bare and pointing at real files.
const PACKAGES = join(import.meta.dir, "..", "..");

const DIRS = ["sordo", "create-sordo", "sordo-compat", "create-sordo-compat"];

for (const name of DIRS) {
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

// npm verifies provenance from CI's trusted publisher against repository.url;
// an empty one fails the publish with E422.
for (const name of DIRS) {
	test(`${name} declares the repository provenance is checked against`, async () => {
		const pkg = (await Bun.file(
			join(PACKAGES, name, "package.json"),
		).json()) as {
			repository?: { url?: string; directory?: string };
		};
		expect(pkg.repository?.url).toBe(
			"git+https://github.com/bihaviour/sordo.git",
		);
		expect(pkg.repository?.directory).toBe(`packages/${name}`);
	});
}
