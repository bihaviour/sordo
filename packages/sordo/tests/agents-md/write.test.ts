import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	MANIFEST_END,
	MANIFEST_START,
	writeManifestToFile,
} from "../../src/agents-md/write.ts";

const dir = mkdtempSync(join(tmpdir(), "sordo-manifest-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PROSE = `Between \`${MANIFEST_START}\` and\n\`${MANIFEST_END}\` lives the inventory.\n`;

async function splice(name: string, source: string, manifest: string) {
	const path = join(dir, name);
	await Bun.write(path, source);
	await writeManifestToFile(path, manifest);
	return Bun.file(path).text();
}

test("markers quoted in prose are left alone", async () => {
	const out = await splice(
		"a.md",
		`${PROSE}\n${MANIFEST_START}\nold\n${MANIFEST_END}\ntail\n`,
		"costs $& and $1",
	);
	expect(out).toBe(
		`${PROSE}\n${MANIFEST_START}\ncosts $& and $1\n${MANIFEST_END}\ntail\n`,
	);
});

test("prose alone gets a section appended, once", async () => {
	const first = await splice("b.md", PROSE, "one");
	expect(first.startsWith(PROSE)).toBe(true);
	const second = await splice("b.md", first, "two");
	expect(second).toBe(first.replace("one", "two"));
});

test("CRLF marker lines still match", async () => {
	const out = await splice(
		"c.md",
		`a\r\n${MANIFEST_START}\r\n${MANIFEST_END}\r\nb\r\n`,
		"x",
	);
	expect(out).toBe(`a\r\n${MANIFEST_START}\nx\n${MANIFEST_END}\r\nb\r\n`);
});
