import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCatalogForTest } from "../../src/cli/commands/add/load-catalog.ts";
import { runAdd } from "../../src/cli/commands/add.ts";
import { components, TEMPLATES } from "../helpers/catalog.ts";

const captured: { stdout: string; stderr: string } = { stdout: "", stderr: "" };

function captureOutput(): { restore: () => void } {
	captured.stdout = "";
	captured.stderr = "";
	const origOut = process.stdout.write.bind(process.stdout);
	const origErr = process.stderr.write.bind(process.stderr);
	process.stdout.write = ((chunk: unknown) => {
		captured.stdout += String(chunk);
		return true;
	}) as typeof process.stdout.write;
	process.stderr.write = ((chunk: unknown) => {
		captured.stderr += String(chunk);
		return true;
	}) as typeof process.stderr.write;
	return {
		restore: () => {
			process.stdout.write = origOut;
			process.stderr.write = origErr;
		},
	};
}

let workdir: string;

beforeEach(async () => {
	workdir = await mkdtemp(join(tmpdir(), "sordo-add-"));
	setCatalogForTest({ components, templatesDir: TEMPLATES });
});

afterEach(async () => {
	setCatalogForTest(undefined);
	await rm(workdir, { recursive: true, force: true });
});

async function writePkg(extra: Record<string, unknown> = {}): Promise<void> {
	await Bun.write(
		join(workdir, "package.json"),
		`${JSON.stringify({ name: "app", version: "0.0.0", ...extra }, null, "\t")}\n`,
	);
}

function ctx(): { cwd: string; verbose: boolean } {
	return { cwd: workdir, verbose: false };
}

describe("sordo add", () => {
	test("--list prints the fixture row", async () => {
		await writePkg();
		const cap = captureOutput();
		const rc = await runAdd(["--list"], ctx());
		cap.restore();
		expect(rc).toBe(0);
		expect(captured.stdout).toContain("hello");
		expect(captured.stdout).toContain("completed");
	});

	test("refuses without package.json", async () => {
		const cap = captureOutput();
		const rc = await runAdd(["hello"], ctx());
		cap.restore();
		expect(rc).toBe(2);
		expect(captured.stderr).toContain("not a Sordo project");
	});

	test("unknown component exits non-zero", async () => {
		await writePkg();
		const cap = captureOutput();
		const rc = await runAdd(["nope"], ctx());
		cap.restore();
		expect(rc).toBe(2);
		expect(captured.stderr).toContain("unknown component: nope");
	});

	test("--dry-run writes nothing", async () => {
		await writePkg();
		const cap = captureOutput();
		const rc = await runAdd(["--dry-run", "hello"], ctx());
		cap.restore();
		expect(rc).toBe(0);
		expect(captured.stdout).toContain("hello.tsx");
		const wrote = await Bun.file(
			join(workdir, "app", "components", "ui", "hello.tsx"),
		).exists();
		expect(wrote).toBe(false);
	});

	test("stamps the fixture, merges tokens, is idempotent", async () => {
		await writePkg();

		const cap1 = captureOutput();
		const rc1 = await runAdd(["hello"], ctx());
		cap1.restore();
		expect(rc1).toBe(0);

		const helloPath = join(workdir, "app", "components", "ui", "hello.tsx");
		const cnPath = join(
			workdir,
			"app",
			"components",
			"ui",
			"_internal",
			"cn.ts",
		);
		const tokensPath = join(workdir, "app", "styles", "tokens.css");

		expect(await Bun.file(helloPath).exists()).toBe(true);
		expect(await Bun.file(cnPath).exists()).toBe(true);
		expect(await Bun.file(tokensPath).exists()).toBe(true);

		const tokens = await Bun.file(tokensPath).text();
		expect(tokens).toContain("/* @sordo:tokens base */");

		const cap2 = captureOutput();
		const rc2 = await runAdd(["hello"], ctx());
		cap2.restore();
		expect(rc2).toBe(0);
		expect(captured.stdout).toContain("skip");

		const tokensAfter = await Bun.file(tokensPath).text();
		expect(tokensAfter).toBe(tokens);
	});

	test("refuses under NODE_ENV=production", async () => {
		const prev = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			const cap = captureOutput();
			const rc = await runAdd(["hello"], ctx());
			cap.restore();
			expect(rc).toBe(2);
			expect(captured.stderr).toContain("dev-only");
		} finally {
			if (prev === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prev;
		}
	});
});
