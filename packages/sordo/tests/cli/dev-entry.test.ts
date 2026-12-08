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
import { DEADLINE_MS, startDevApp } from "../helpers/dev-app.ts";

const PKG_DIR = resolve(import.meta.dir, "../..");
const root = mkdtempSync(join(tmpdir(), "sordo-entry-"));

beforeAll(() => {
	symlinkSync(
		resolve(PKG_DIR, "../../node_modules"),
		join(root, "node_modules"),
	);
	mkdirSync(join(root, "app"));
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

async function dev(): Promise<{ code: number; out: string }> {
	const proc = Bun.spawn(
		[
			"bun",
			join(PKG_DIR, "bin/sordo.ts"),
			"--no-update-check",
			"dev",
			"--port",
			"0",
		],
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

test(
	"sordo dev exits 1 and names the file when the app entry is missing",
	async () => {
		const { code, out } = await dev();
		expect(code).toBe(1);
		expect(out).toContain("app/server.ts");
		expect(out).not.toContain("dev ready");
	},
	DEADLINE_MS,
);

test(
	"sordo dev exits 1 when the app entry has no default export",
	async () => {
		writeFileSync(join(root, "app", "server.ts"), "export const x = 1;\n");
		const { code, out } = await dev();
		expect(code).toBe(1);
		expect(out).toContain("has no default export");
		expect(out).not.toContain("dev ready");
	},
	DEADLINE_MS,
);

test(
	"a hot reload that breaks the entry keeps the running server",
	async () => {
		const app = await startDevApp(
			"sordo-entry-hot-",
			{ "app/routes/index.tsx": "export default () => <h1>ok</h1>;\n" },
			async (a) => (await a.get("/")).status === 200,
		);
		try {
			app.write("app/server.ts", "export const x = 1;\n");
			await app.until(() => app.output().includes("has no default export"));
			expect((await app.get("/")).body).toContain("ok");
		} finally {
			await app.stop();
		}
	},
	DEADLINE_MS * 2,
);
