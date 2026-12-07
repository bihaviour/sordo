import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cloudflare, type Runner } from "../src/index.ts";

let cwd: string;
let outDir: string;

beforeEach(async () => {
	cwd = await mkdtemp(join(tmpdir(), "sordo-deploy-cf-"));
	outDir = join(cwd, ".sordo");
	await Bun.write(join(outDir, "worker.js"), "export default {};");
	await Bun.write(join(cwd, "package.json"), '{"name":"@acme/My_Site"}');
});

afterEach(() => rm(cwd, { recursive: true, force: true }));

const logger = { info() {}, warn() {}, error() {} };
const artifacts = () => ({
	outDir: ".sordo",
	serverEntry: ".sordo/server/server-entry.js",
});

function recorder(output = "") {
	const calls: string[][] = [];
	const run: Runner = async (cmd) => {
		calls.push(cmd);
		return { code: 0, output };
	};
	return { calls, run };
}

test("targets edge and has a stable plugin name", () => {
	const p = cloudflare();
	expect(p.deployTarget).toBe("edge");
	expect(p.name).toBe("@sordo/deploy-cloudflare");
	expect(p.compat).toBe(">=0.3.0");
});

test("generates a config next to worker.js and returns the workers.dev URL", async () => {
	const { calls, run } = recorder(
		"Deployed x triggers\n  https://my-site.acme.workers.dev\nCurrent Version ID: 1",
	);
	const url = await cloudflare({ run, compatibilityDate: "2026-01-01" }).deploy(
		artifacts(),
		{ cwd, logger },
	);
	expect(url).toBe("https://my-site.acme.workers.dev");
	const cfgPath = join(outDir, "wrangler.generated.jsonc");
	expect(calls[0]).toEqual(["bunx", "wrangler", "deploy", "--config", cfgPath]);
	expect(await Bun.file(cfgPath).json()).toEqual({
		name: "My-Site",
		main: "worker.js",
		compatibility_date: "2026-01-01",
	});
});

test("adds assets when external assets were built", async () => {
	await Bun.write(join(outDir, "worker-assets-manifest.json"), "{}");
	const { run } = recorder();
	await cloudflare({ run, name: "site" }).deploy(artifacts(), { cwd, logger });
	const cfg = await Bun.file(join(outDir, "wrangler.generated.jsonc")).json();
	expect(cfg.assets).toEqual({ directory: "worker-assets" });
	expect(cfg.name).toBe("site");
});

test("prefers the user's wrangler config over generating one", async () => {
	await Bun.write(join(cwd, "wrangler.jsonc"), "{}");
	const { calls, run } = recorder();
	await cloudflare({ run }).deploy(artifacts(), { cwd, logger });
	expect(calls[0]).toContain(join(cwd, "wrangler.jsonc"));
	expect(
		await Bun.file(join(outDir, "wrangler.generated.jsonc")).exists(),
	).toBe(false);
});

test("passes --env, --dry-run and extra args; dry run returns no URL", async () => {
	const { calls, run } = recorder("https://x.workers.dev");
	const url = await cloudflare({
		run,
		wranglerEnv: "staging",
		dryRun: true,
		args: ["--minify"],
	}).deploy(artifacts(), { cwd, logger });
	expect(url).toBeUndefined();
	expect(calls[0]?.slice(-4)).toEqual([
		"--env",
		"staging",
		"--dry-run",
		"--minify",
	]);
});

test("fails clearly when the edge build is missing", async () => {
	await rm(join(outDir, "worker.js"));
	await expect(
		cloudflare({ run: recorder().run }).deploy(artifacts(), { cwd, logger }),
	).rejects.toThrow("sordo build --target edge");
});

test("fails when wrangler exits non-zero", async () => {
	const run: Runner = async () => ({ code: 1, output: "" });
	await expect(
		cloudflare({ run }).deploy(artifacts(), { cwd, logger }),
	).rejects.toThrow("exited with 1");
});

test("wranglerEnv with a generated config defines env.<name> so it never deploys the unsuffixed Worker", async () => {
	const { calls, run } = recorder();
	await cloudflare({ run, name: "site", wranglerEnv: "staging" }).deploy(
		artifacts(),
		{ cwd, logger },
	);
	const cfg = await Bun.file(join(outDir, "wrangler.generated.jsonc")).json();
	expect(cfg.name).toBe("site");
	expect(cfg.env).toEqual({ staging: { name: "site-staging" } });
	expect(calls[0]).toContain("staging");
});

test("generated config has no env block without wranglerEnv", async () => {
	const { run } = recorder();
	await cloudflare({ run, name: "site" }).deploy(artifacts(), { cwd, logger });
	const cfg = await Bun.file(join(outDir, "wrangler.generated.jsonc")).json();
	expect(cfg.env).toBeUndefined();
});

test("still adds assets for a build from @sordo/core 1.0.x", async () => {
	await Bun.write(join(outDir, "worker-assets", "manifest.json"), "{}");
	const { run } = recorder();
	await cloudflare({ run, name: "site" }).deploy(artifacts(), { cwd, logger });
	const cfg = await Bun.file(join(outDir, "wrangler.generated.jsonc")).json();
	expect(cfg.assets).toEqual({ directory: "worker-assets" });
});

async function warnings(
	options: Parameters<typeof cloudflare>[0],
): Promise<string[]> {
	const warned: string[] = [];
	await cloudflare({ run: recorder().run, ...options }).deploy(artifacts(), {
		cwd,
		logger: { ...logger, warn: (m: string) => warned.push(m) },
	});
	return warned;
}

test.each([
	["wrangler.toml", 'name = "x"\ncompatibility_date = "2025-08-14"\n'],
	[
		"wrangler.jsonc",
		'{\n  // "compatibility_date": "2026-01-01",\n  "route": "x.com/*",\n  "compatibility_date": "2025-08-14", /* old */\n}\n',
	],
	["wrangler.json", '{"compatibility_date":"2025-08-14"}'],
])("warns on an old compatibility_date in %s", async (file, text) => {
	await Bun.write(join(cwd, file), text);
	const warned = await warnings({});
	expect(warned).toHaveLength(1);
	expect(warned[0]).toContain("2025-08-14");
	expect(warned[0]).toContain("MessageChannel");
});

test("checks the date wrangler will actually use", async () => {
	await Bun.write(
		join(cwd, "wrangler.jsonc"),
		'{"compatibility_date":"2024-01-01","env":{"staging":{"compatibility_date":"2025-08-15"}}}',
	);
	expect(await warnings({ wranglerEnv: "staging" })).toEqual([]);
	expect(
		await warnings({ args: ["--compatibility-date", "2026-01-01"] }),
	).toEqual([]);
	expect(await warnings({})).toHaveLength(1);
});

test("warns on an old compatibilityDate option, not on the default", async () => {
	expect(await warnings({})).toEqual([]);
	expect(await warnings({ compatibilityDate: "2025-01-01" })).toHaveLength(1);
});

async function buildWithJobs(plugin: ReturnType<typeof cloudflare>) {
	const warns: string[] = [];
	const orig = console.warn;
	console.warn = (msg: string) => warns.push(msg);
	try {
		await plugin.hooks?.onJobsCollect?.([
			{ name: "a", schedule: "*/15 * * * *", tz: "Asia/Makassar" },
			{ name: "b", schedule: "0 9 * * 1", tz: "Asia/Makassar" },
		]);
		await plugin.hooks?.onBuildEnd?.({
			serverEntry: join(outDir, "worker.js"),
		} as never);
	} finally {
		console.warn = orig;
	}
	return warns;
}

test("emits cron triggers for jobs, warning about UTC and weekdays", async () => {
	const { run } = recorder();
	const warns = await buildWithJobs(cloudflare({ run }));
	expect(warns).toHaveLength(2);
	expect(warns[0]).toContain("in UTC, not Asia/Makassar");
	expect(warns[1]).toContain("1 = Sunday");

	// A fresh instance, as with `deploy --skip-build`.
	await cloudflare({ run }).deploy(artifacts(), { cwd, logger });
	const config = await Bun.file(
		join(outDir, "wrangler.generated.jsonc"),
	).json();
	expect(config.triggers).toEqual({ crons: ["*/15 * * * *", "0 9 * * 1"] });
});

test("warns when your own config lacks a job's cron trigger", async () => {
	await Bun.write(
		join(cwd, "wrangler.jsonc"),
		'{ "triggers": { "crons": ["*/15 * * * *"] } }',
	);
	const { run } = recorder();
	const plugin = cloudflare({ run });
	await buildWithJobs(plugin);
	const warns: string[] = [];
	await plugin.deploy(artifacts(), {
		cwd,
		logger: { ...logger, warn: (m: string) => warns.push(m) },
	});
	expect(warns).toEqual([expect.stringContaining('for "0 9 * * 1"')]);
});
