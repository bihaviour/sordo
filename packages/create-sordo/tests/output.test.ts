import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	MANIFEST_END,
	MANIFEST_START,
	writeManifestToFile,
} from "../../sordo/src/agents-md/write.ts";
import { USAGE } from "../src/args.ts";
import { run } from "../src/index.ts";

const created: string[] = [];
afterAll(() => {
	for (const d of created) rmSync(d, { recursive: true, force: true });
});

// An absolute name is not a valid project name, so scaffold into a temp cwd.
async function scaffold(
	...flags: string[]
): Promise<{ code: number; dir: string }> {
	const root = mkdtempSync(join(tmpdir(), "sordo-out-"));
	created.push(root);
	const prev = process.cwd();
	process.chdir(root);
	try {
		const code = await run(["demo", "--no-install", "--yes", ...flags]);
		return { code, dir: join(root, "demo") };
	} finally {
		process.chdir(prev);
	}
}

describe("strict flags", () => {
	const rejected = [
		["--tpye", "backend"],
		["--target", "foo"],
		["--target"],
		["--deploy", "vercel"],
		["--theme=pink"],
		["--type", "api"],
		["--agent", "gpt"],
		["--no-install=false"],
		["second-name"],
	];
	for (const flags of rejected) {
		test(`${flags.join(" ")} exits 2 and writes nothing`, async () => {
			const { code, dir } = await scaffold(...flags);
			expect(code).toBe(2);
			expect(existsSync(dir)).toBe(false);
		});
	}

	test("--help writes nothing", async () => {
		const { code, dir } = await scaffold("--help");
		expect(code).toBe(0);
		expect(existsSync(dir)).toBe(false);
	});
});

const SHAPES = [
	[],
	["--type", "frontend", "--no-ui"],
	["--type", "backend", "--agent", "codex"],
	["--monorepo"],
	["--monorepo", "--target", "container", "--agent", "codex"],
	["--target", "container", "--agent", "none"],
	["--target", "edge", "--deploy", "cloudflare"],
	["--ui", "shadcn"],
];

function expectWellFormed(markdown: string): void {
	const lines = markdown.split("\n");
	const fences = lines.filter((l) => l.includes("```"));
	for (const line of fences) expect(line).toMatch(/^\s*```[a-z]*$/);
	expect(fences.length % 2).toBe(0);
	expect(markdown).not.toContain("<!-- if:");
	expect(markdown).not.toContain("{{");
}

describe("generated documents", () => {
	for (const flags of SHAPES) {
		test(`[${flags.join(" ")}] README fences and manifest markers`, async () => {
			const { code, dir } = await scaffold(...flags);
			expect(code).toBe(0);
			expectWellFormed(await Bun.file(join(dir, "README.md")).text());

			for (const name of ["CLAUDE.md", "AGENTS.md"]) {
				const path = join(dir, name);
				if (!existsSync(path)) continue;
				const before = await Bun.file(path).text();
				await writeManifestToFile(path, "INVENTORY");
				expect(await Bun.file(path).text()).toBe(
					before.replace(
						`\n${MANIFEST_START}\n${MANIFEST_END}`,
						`\n${MANIFEST_START}\nINVENTORY\n${MANIFEST_END}`,
					),
				);
				expect(before.split(MANIFEST_START)).toHaveLength(2);
			}
		});
	}
});

describe("--monorepo", () => {
	test("root resolves sordo locally and owns the manifest", async () => {
		const { dir } = await scaffold("--monorepo");
		const pkg = (await Bun.file(join(dir, "package.json")).json()) as {
			devDependencies: Record<string, string>;
			scripts: Record<string, string>;
		};
		expect(pkg.devDependencies["@sordo/core"]).toStartWith("^");
		expect(pkg.scripts.dev).toBe("bun --filter demo dev");
		const config = await Bun.file(
			join(dir, "apps/demo/sordo.config.ts"),
		).text();
		expect(config).toContain('path: "../../CLAUDE.md"');
	});

	test("container: Dockerfile sits with the lockfile, at the root", async () => {
		const { dir } = await scaffold("--monorepo", "--target", "container");
		const dockerfile = await Bun.file(join(dir, "Dockerfile")).text();
		expect(dockerfile).toContain("bun --filter demo build");
		expect(dockerfile).toContain("WORKDIR /app/apps/demo");
		expect(existsSync(join(dir, "apps/demo/Dockerfile"))).toBe(false);
		const ignore = await Bun.file(join(dir, ".dockerignore")).text();
		expect(ignore).toContain("**/.env\n**/.env.*\n");
		expect(dockerfile).not.toContain("COPY --from=build /app ./\n");
	});
});

test("README documents every flag the scaffolder takes", async () => {
	const readme = await Bun.file(join(import.meta.dir, "../README.md")).text();
	const flags = new Set(USAGE.match(/--[a-z][a-z-]*/g));
	expect([...flags].filter((f) => !readme.includes(f))).toEqual([]);
});
