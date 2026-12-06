import { expect, test } from "bun:test";
import {
	rewriteScopeImports,
	rewriteScopePackageJson,
} from "../../src/cli/commands/ui/migrate/scope.ts";

test("rewrites bare and subpath specifiers", () => {
	const src = [
		'import { defineConfig } from "sordo/config";',
		"import { Island } from 'sordo/render';",
		'import type { SordoContext } from "sordo/middleware";',
		'const x = await import("sordo/server");',
		'declare module "sordo/middleware" {}',
		'export * from "sordo";',
	].join("\n");
	const { output, changed } = rewriteScopeImports(src);
	expect(changed).toBe(true);
	expect(output).toContain('from "@sordo/core/config"');
	expect(output).toContain("from '@sordo/core/render'");
	expect(output).toContain('import("@sordo/core/server")');
	expect(output).toContain('declare module "@sordo/core/middleware"');
	expect(output).toContain('from "@sordo/core"');
	expect(output).not.toMatch(/"sordo/);
});

test("leaves unrelated literals and already-scoped imports alone", () => {
	const src = [
		'const kind = "sordo";',
		'import a from "@sordo/core/config";',
		'import b from "@sordo/deploy-cloudflare";',
		'import c from "sordo-extras";',
	].join("\n");
	expect(rewriteScopeImports(src)).toEqual({ output: src, changed: false });
});

test("package.json: renames the dependency, keeps order and indent", () => {
	const src = `${JSON.stringify(
		{ name: "app", dependencies: { a: "1", sordo: "^0.5.0", z: "2" } },
		null,
		"\t",
	)}\n`;
	const { output, changed } = rewriteScopePackageJson(src, "^1.0.0");
	expect(changed).toBe(true);
	const pkg = JSON.parse(output);
	expect(Object.keys(pkg.dependencies)).toEqual(["a", "@sordo/core", "z"]);
	expect(pkg.dependencies["@sordo/core"]).toBe("^1.0.0");
	expect(output.startsWith('{\n\t"name"')).toBe(true);
	expect(output.endsWith("\n")).toBe(true);
});

test("package.json without sordo is untouched", () => {
	const src = '{"name":"x"}\n';
	expect(rewriteScopePackageJson(src)).toEqual({ output: src, changed: false });
});
