import { basename, dirname, join, resolve } from "node:path";
import type {
	DeployArtifacts,
	DeployContext,
	DeployPlugin,
	JobSummary,
} from "@sordo/core/plugin";

export interface RunResult {
	code: number;
	output: string;
}

export type Runner = (cmd: string[], cwd: string) => Promise<RunResult>;

export interface CloudflareDeployOptions {
	/** Worker name for the generated config. Defaults to package.json `name`. */
	name?: string;
	/** Path to your own wrangler config. Skips config generation. */
	config?: string;
	/** `compatibility_date` for the generated config. Defaults to today (UTC). */
	compatibilityDate?: string;
	/** Wrangler environment (`wrangler deploy --env <name>`). */
	wranglerEnv?: string;
	/** Run `wrangler deploy --dry-run`; also enabled by SORDO_DEPLOY_DRY_RUN=1. */
	dryRun?: boolean;
	/** Extra arguments appended to `wrangler deploy`. */
	args?: string[];
	/** Replace the process runner (tests). */
	run?: Runner;
}

const PLUGIN_NAME = "@sordo/deploy-cloudflare";
// Written next to worker.js so `deploy --skip-build` still knows the schedules.
const CRONS_FILE = "worker-crons.json";
const WRANGLER_CONFIGS = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"];
const WORKERS_DEV_URL = /https:\/\/[\w.-]+\.workers\.dev\S*/;
// React 19's server build creates a MessageChannel at module scope, which
// workerd only exposes from this date; older Workers fail at startup (#122).
const MIN_COMPATIBILITY_DATE = "2025-08-15";

const spawnRunner: Runner = async (cmd, cwd) => {
	const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
	let output = "";
	const pump = async (
		stream: ReadableStream<Uint8Array>,
		sink: "out" | "err",
	) => {
		const decoder = new TextDecoder();
		const reader = stream.getReader();
		for (;;) {
			const { done, value: chunk } = await reader.read();
			if (done) break;
			const text = decoder.decode(chunk, { stream: true });
			output += text;
			(sink === "out" ? process.stdout : process.stderr).write(text);
		}
	};
	await Promise.all([pump(proc.stdout, "out"), pump(proc.stderr, "err")]);
	return { code: await proc.exited, output };
};

async function findUserConfig(cwd: string): Promise<string | undefined> {
	for (const name of WRANGLER_CONFIGS) {
		const path = join(cwd, name);
		if (await Bun.file(path).exists()) return path;
	}
	return undefined;
}

async function workerName(cwd: string, explicit?: string): Promise<string> {
	if (explicit) return explicit;
	const pkg = Bun.file(join(cwd, "package.json"));
	if (await pkg.exists()) {
		const { name } = (await pkg.json()) as { name?: string };
		if (name) return name.replace(/^@[^/]+\//, "").replace(/[^a-z0-9-]/gi, "-");
	}
	return basename(cwd).replace(/[^a-z0-9-]/gi, "-");
}

// Cloudflare reads a cron expression in UTC and numbers weekdays 1 = Sunday, so
// both are worth a warning rather than a silently shifted schedule.
function cronsFrom(jobs: JobSummary[]): string[] {
	const crons = new Set<string>();
	for (const job of jobs) {
		if (!job.schedule) {
			console.warn(
				`[${PLUGIN_NAME}] job "${job.name}": no schedule could be read; no cron trigger emitted`,
			);
			continue;
		}
		const [, ...rest] = job.schedule.trim().split(/\s+/);
		const utc = !job.tz || /^(Etc\/)?(UTC|GMT)$/i.test(job.tz);
		if (!utc && rest.some((field) => field !== "*")) {
			console.warn(
				`[${PLUGIN_NAME}] job "${job.name}": Cloudflare runs "${job.schedule}" in UTC, not ${job.tz}. Write the schedule in UTC.`,
			);
		}
		if (/\d/.test(rest[3] ?? "")) {
			console.warn(
				`[${PLUGIN_NAME}] job "${job.name}": Cloudflare numbers weekdays from 1 = Sunday. Use names (MON-FRI) in "${job.schedule}".`,
			);
		}
		crons.add(job.schedule);
	}
	return [...crons];
}

async function readCrons(outDir: string): Promise<string[]> {
	const file = Bun.file(join(outDir, CRONS_FILE));
	return (await file.exists()) ? ((await file.json()) as string[]) : [];
}

async function generateConfig(
	outDir: string,
	cwd: string,
	options: CloudflareDeployOptions,
): Promise<string> {
	// The second path is where @sordo/core 1.0.x wrote the manifest.
	const hasAssets =
		(await Bun.file(join(outDir, "worker-assets-manifest.json")).exists()) ||
		(await Bun.file(join(outDir, "worker-assets", "manifest.json")).exists());
	const name = await workerName(cwd, options.name);
	const config: Record<string, unknown> = {
		name,
		main: "worker.js",
		compatibility_date:
			options.compatibilityDate ?? new Date().toISOString().slice(0, 10),
	};
	if (hasAssets) config.assets = { directory: "worker-assets" };
	const crons = await readCrons(outDir);
	if (crons.length > 0) config.triggers = { crons };
	// Wrangler only warns on an unknown --env and then deploys the top-level
	// (production-named) Worker, so the env must exist in the generated config.
	if (options.wranglerEnv) {
		config.env = {
			[options.wranglerEnv]: { name: `${name}-${options.wranglerEnv}` },
		};
	}
	const path = join(outDir, "wrangler.generated.jsonc");
	await Bun.write(path, `${JSON.stringify(config, null, 2)}\n`);
	return path;
}

interface WranglerEnv {
	compatibility_date?: unknown;
	triggers?: { crons?: string[] };
}

interface WranglerConfig extends WranglerEnv {
	env?: Record<string, WranglerEnv>;
}

// Strings are matched first so a `//` or `,}` inside one survives.
function parseJsonc(text: string): unknown {
	const strip = (src: string, re: RegExp) =>
		src.replace(re, (_m, str: string | undefined) => str ?? "");
	const noComments = strip(
		text,
		/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
	);
	return JSON.parse(strip(noComments, /("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g));
}

// The settings wrangler will deploy with, or undefined when they cannot be read;
// the checks are advisory, so a config wrangler rejects is left for it to report.
async function readConfig(
	configPath: string,
	options: CloudflareDeployOptions,
): Promise<WranglerEnv | undefined> {
	let config: WranglerConfig;
	try {
		const text = await Bun.file(configPath).text();
		config = (
			configPath.endsWith(".toml") ? Bun.TOML.parse(text) : parseJsonc(text)
		) as WranglerConfig;
	} catch {
		return undefined;
	}
	const env = options.wranglerEnv
		? config.env?.[options.wranglerEnv]
		: undefined;
	return { ...config, ...env };
}

function compatibilityDate(
	config: WranglerEnv | undefined,
	options: CloudflareDeployOptions,
): string | undefined {
	const args = options.args ?? [];
	const flag = args.indexOf("--compatibility-date");
	if (flag !== -1) return args[flag + 1];
	const inline = args.find((a) => a.startsWith("--compatibility-date="));
	if (inline) return inline.slice(inline.indexOf("=") + 1);
	const date = config?.compatibility_date;
	return typeof date === "string" ? date : undefined;
}

export function cloudflare(
	options: CloudflareDeployOptions = {},
): DeployPlugin {
	const run = options.run ?? spawnRunner;
	let crons: string[] = [];
	return {
		name: PLUGIN_NAME,
		// Keep in step with the `@sordo/core` peerDependency range in package.json.
		compat: ">=0.3.0",
		deployTarget: "edge",
		hooks: {
			onJobsCollect(jobs) {
				crons = cronsFrom(jobs);
			},
			async onBuildEnd(result) {
				if (basename(result.serverEntry) !== "worker.js") return;
				await Bun.write(
					join(dirname(result.serverEntry), CRONS_FILE),
					JSON.stringify(crons),
				);
			},
		},
		async deploy(
			artifacts: DeployArtifacts,
			ctx: DeployContext,
		): Promise<string | undefined> {
			const outDir = resolve(ctx.cwd, artifacts.outDir);
			if (!(await Bun.file(join(outDir, "worker.js")).exists())) {
				throw new Error(
					`no worker.js in ${outDir}. Build with \`sordo build --target edge\` first.`,
				);
			}

			let configPath: string | undefined = options.config
				? resolve(ctx.cwd, options.config)
				: await findUserConfig(ctx.cwd);
			if (configPath) {
				ctx.logger.info(`using ${configPath}`);
			} else {
				configPath = await generateConfig(outDir, ctx.cwd, options);
				ctx.logger.info(`no wrangler config found; generated ${configPath}`);
			}

			const wrangler = await readConfig(configPath, options);
			const missing = wrangler
				? (await readCrons(outDir)).filter(
						(cron) => !wrangler.triggers?.crons?.includes(cron),
					)
				: [];
			if (missing.length > 0) {
				ctx.logger.warn(
					`${configPath} has no cron trigger for ${missing.map((c) => `"${c}"`).join(", ")}; add them under triggers.crons or those jobs will not run`,
				);
			}
			const date = compatibilityDate(wrangler, options);
			if (date && date < MIN_COMPATIBILITY_DATE) {
				ctx.logger.warn(
					`compatibility_date ${date} is older than ${MIN_COMPATIBILITY_DATE}: the Worker will fail at startup with "MessageChannel is not defined"`,
				);
			}

			const dryRun = options.dryRun ?? process.env.SORDO_DEPLOY_DRY_RUN === "1";
			const cmd = ["bunx", "wrangler", "deploy", "--config", configPath];
			if (options.wranglerEnv) cmd.push("--env", options.wranglerEnv);
			if (dryRun) cmd.push("--dry-run");
			if (options.args) cmd.push(...options.args);

			const { code, output } = await run(cmd, ctx.cwd);
			if (code !== 0) throw new Error(`wrangler deploy exited with ${code}`);
			return dryRun ? undefined : output.match(WORKERS_DEV_URL)?.[0];
		},
	};
}
