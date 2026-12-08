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
import {
	DEADLINE_MS,
	type DevApp,
	SERVER_TS,
	startDevApp,
} from "../helpers/dev-app.ts";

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

const entry = join(root, "app", "server.ts");
const BROKEN = "export const x = 1;\n";

test.each([
	["is missing", null, "no app entry found"],
	["has no default export", BROKEN, "has no default export"],
	[
		"throws on import",
		'import "not-installed";\nexport default () => {};\n',
		"failed to load",
	],
	[
		"throws in start()",
		'export default () => {\n\tthrow new Error("boom");\n};\n',
		"failed to start",
	],
])(
	"sordo dev exits 1 when the app entry %s",
	async (_name, source, message) => {
		rmSync(entry, { force: true });
		if (source !== null) writeFileSync(entry, source);
		const { code, out } = await dev();
		expect(code).toBe(1);
		expect(out).toContain(message);
		expect(out).not.toContain("dev ready");
	},
	DEADLINE_MS,
);

const serves = async (app: DevApp) => (await app.get("/")).body.includes("ok");

const failures = (app: DevApp) =>
	app.output().split("has no default export").length - 1;

async function withRunningApp(
	flags: string[],
	scenario: (app: DevApp) => Promise<void>,
): Promise<void> {
	const app = await startDevApp(
		"sordo-entry-live-",
		{ "app/routes/index.tsx": "export default () => <h1>ok</h1>;\n" },
		serves,
		flags,
	);
	try {
		await scenario(app);
	} finally {
		await app.stop();
	}
}

test(
	"a hot reload that breaks the entry keeps the running server",
	() =>
		withRunningApp([], async (app) => {
			app.write("app/server.ts", BROKEN);
			await app.until(() => failures(app) > 0);
			expect(await serves(app)).toBe(true);
		}),
	DEADLINE_MS * 2,
);

test(
	"a restart for an added file waits for a broken entry to be fixed",
	() =>
		withRunningApp([], async (app) => {
			app.write("app/server.ts", BROKEN);
			await app.until(() => failures(app) > 0);
			const before = failures(app);
			app.write("app/routes/extra.tsx", "export default () => <p>x</p>;\n");
			await app.until(() => failures(app) > before);
			app.write("app/server.ts", SERVER_TS);
			await app.until(() => serves(app));
		}),
	DEADLINE_MS * 2,
);

test(
	"--cold waits for a broken entry to be fixed",
	() =>
		withRunningApp(["--cold"], async (app) => {
			app.write("app/server.ts", BROKEN);
			await app.until(() => failures(app) > 0);
			app.write("app/server.ts", SERVER_TS);
			await app.until(() => serves(app));
		}),
	DEADLINE_MS * 2,
);
