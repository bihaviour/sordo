import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEADLINE_MS, SERVER_TS } from "../helpers/dev-app.ts";

const PKG_DIR = resolve(import.meta.dir, "../..");
const root = mkdtempSync(join(tmpdir(), "sordo-port-"));
// macOS lets 0.0.0.0 and 127.0.0.1 share a port, so each server is blocked on
// the address it binds: dev on HOST, the built server on 0.0.0.0.
const hold = (hostname: string) =>
	Bun.serve({ port: 0, hostname, fetch: () => new Response() });
const devHolder = hold("127.0.0.1");
const startHolder = hold("0.0.0.0");

beforeAll(() => {
	symlinkSync(
		resolve(PKG_DIR, "../../node_modules"),
		join(root, "node_modules"),
	);
	mkdirSync(join(root, "app", "routes"), { recursive: true });
	writeFileSync(
		join(root, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" },
		}),
	);
	writeFileSync(join(root, "app", "server.ts"), SERVER_TS);
	writeFileSync(
		join(root, "app", "routes", "index.tsx"),
		"export default () => <h1>ok</h1>;\n",
	);
});

afterAll(() => {
	devHolder.stop(true);
	startHolder.stop(true);
	rmSync(root, { recursive: true, force: true });
});

async function sordo(
	...args: string[]
): Promise<{ code: number; out: string }> {
	const proc = Bun.spawn(
		["bun", join(PKG_DIR, "bin/sordo.ts"), "--no-update-check", ...args],
		{
			cwd: root,
			env: { ...process.env, HOST: "127.0.0.1", NO_COLOR: "1" },
			stdout: "pipe",
			stderr: "pipe",
			timeout: DEADLINE_MS,
		},
	);
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code, out: out + err };
}

function expectOneLine(
	result: { code: number; out: string },
	port: number | undefined,
): void {
	expect(result.code).toBe(1);
	expect(result.out).toContain(`port ${port} is already in use`);
	expect(result.out).not.toContain("EADDRINUSE");
}

test(
	"sordo dev exits 1 with one line when the port is taken",
	async () => {
		const { port } = devHolder;
		expectOneLine(await sordo("dev", "--port", String(port)), port);
	},
	DEADLINE_MS,
);

test(
	"sordo start does the same",
	async () => {
		expect((await sordo("build")).code).toBe(0);
		const { port } = startHolder;
		expectOneLine(await sordo("start", "--port", String(port)), port);
	},
	DEADLINE_MS * 2,
);
