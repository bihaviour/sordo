import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, checkArgs } from "../../src/cli/commands-table.ts";
import { main } from "../../src/cli/index.ts";

const dir = mkdtempSync(join(tmpdir(), "sordo-flags-"));
const manifest = `${JSON.stringify({ name: "x", dependencies: {} })}\n`;
beforeAll(async () => {
	await Bun.write(join(dir, "package.json"), manifest);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const cli = (...args: string[]) =>
	main(["--cwd", dir, "--no-update-check", ...args]);

describe("every command", () => {
	for (const name of Object.keys(COMMANDS)) {
		test(`${name}: --help and -h exit 0, an unknown flag exits 2, nothing is touched`, async () => {
			expect(await cli(name, "--help")).toBe(0);
			expect(await cli(name, "-h")).toBe(0);
			expect(await cli("help", name)).toBe(0);
			expect(await cli(name, "--frobnicate")).toBe(2);
			expect(readdirSync(dir)).toEqual(["package.json"]);
			expect(await Bun.file(join(dir, "package.json")).text()).toBe(manifest);
		});
	}
});

describe("checkArgs", () => {
	test("rejects bad values and stray arguments", () => {
		const bad: [string, string[]][] = [
			["build", ["--target", "foo"]],
			["build", ["--out"]],
			["build", ["--compile=yes"]],
			["dev", ["--port", "abc"]],
			["deploy", ["production"]],
			["upgrade", ["--dry-run", "now"]],
		];
		for (const [name, argv] of bad) {
			expect(checkArgs(name, argv)).toHaveProperty("error");
		}
	});

	test("accepts both value forms and aliases", () => {
		expect(checkArgs("build", ["--target=edge", "--out", "dist"])).toBeNull();
		expect(checkArgs("start", ["-p", "4000"])).toBeNull();
		expect(checkArgs("add", ["@shadcn/button", "-y"])).toBeNull();
	});

	test("a secret value may start with a dash", () => {
		expect(checkArgs("secret", ["set", "KEY", "-s3cr3t"])).toBeNull();
		expect(checkArgs("secret", ["get", "-x"])).toHaveProperty("error");
	});
});

// Docs drift (#134): every `sordo …` line in a shell block must still parse.
describe("documented commands", () => {
	const root = join(import.meta.dir, "../../../..");
	const docs = [
		"README.md",
		"packages/sordo/README.md",
		"packages/create-sordo/README.md",
		"packages/create-sordo/templates/default/README-template.md",
		"packages/create-sordo/templates/_claude/.claude/skills/sordo-cli/SKILL.md",
		"packages/create-sordo/templates/_codex/.codex/rules/sordo-cli.md",
	];
	for (const doc of docs) {
		test(doc, async () => {
			const text = await Bun.file(join(root, doc)).text();
			const broken: string[] = [];
			for (const [, block] of text.matchAll(/```(?:sh|bash)\n([\s\S]*?)```/g)) {
				for (const line of (block as string).split("\n")) {
					const command = line.replace(/\s+#.*$/, "").trim();
					const [, name, rest] =
						command.match(/^(?:bunx )?sordo (\S+)(.*)$/) ?? [];
					if (!name || name.startsWith("-")) continue;
					const argv = (rest ?? "").match(/"[^"]*"|\S+/g) ?? [];
					if (!COMMANDS[name] || checkArgs(name, [...argv])) {
						broken.push(command);
					}
				}
			}
			expect(broken).toEqual([]);
		});
	}

	test("the framework README mentions every command", async () => {
		const text = await Bun.file(join(root, "packages/sordo/README.md")).text();
		const missing = Object.keys(COMMANDS).filter(
			(name) => !text.includes(`sordo ${name}`),
		);
		expect(missing).toEqual([]);
	});
});
