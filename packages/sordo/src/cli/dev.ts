import {
	existsSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { generateAgentsMd } from "../agents-md/generate.ts";
import { writeManifestToFile } from "../agents-md/write.ts";
import { MissingEnv, validateRequiredEnv } from "../config/env.ts";
import { loadConfig } from "../config/load.ts";
import { loadSecrets } from "../config/secrets.ts";
import { hotState } from "../dev/hot.ts";
import { watchAppTree } from "../dev/tree.ts";
import { createDevServer } from "../dev/watcher.ts";
import { assertPluginCompat, type Plugin } from "../plugin/index.ts";
import { portInUseMessage } from "../server/index.ts";
import type { CliContext } from "./index.ts";
import { EXIT, installSigintHandler, log } from "./log.ts";

const FRAMEWORK_VERSION = (pkg as { version: string }).version;

export interface DevArgs {
	cold: boolean;
	port: number | null;
	host: string | null;
	appDir: string | null;
	noOpen: boolean;
}

export const REEXEC_FLAG = "SORDO_DEV_HOT";
// Path of a file the child creates once the app has started. A file, because it
// has to outlive both `--watch` restarts and respawns by the parent.
const BOOTED_FILE_ENV = "SORDO_DEV_BOOTED_FILE";

// Resolves to `null` once the dev server is up: the server owns the process
// from then on. The caller must not exit, and must not block on a promise that
// never settles either — `bun --hot` only reloads an entry whose top-level
// evaluation has finished.
export async function runDev(
	argv: string[],
	ctx: CliContext = { cwd: process.cwd(), verbose: false },
): Promise<number | null> {
	const args = parseArgs(argv, ctx.cwd);

	if (process.env[REEXEC_FLAG] !== "1") {
		return reexecUnderBun(args, ctx);
	}

	return bootstrap(args, ctx);
}

function parseArgs(argv: string[], cwd: string): DevArgs {
	const out: DevArgs = {
		cold: false,
		port: null,
		host: null,
		appDir: null,
		noOpen: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === undefined) continue;
		if (a === "--cold") out.cold = true;
		else if (a === "--no-open") out.noOpen = true;
		else if (a === "--port") out.port = Number(argv[++i]);
		else if (a === "--host") out.host = String(argv[++i]);
		else if (a === "--app") out.appDir = resolve(cwd, String(argv[++i]));
		else if (a.startsWith("--port=")) out.port = Number(a.slice(7));
		else if (a.startsWith("--host=")) out.host = a.slice(7);
		else if (a.startsWith("--app=")) out.appDir = resolve(cwd, a.slice(6));
	}
	return out;
}

interface ResolvedDev {
	port: number;
	host: string;
	appDir: string;
	requiredEnv: string[];
	secrets: string[];
}

async function resolveDev(
	args: DevArgs,
	ctx: CliContext,
): Promise<ResolvedDev> {
	const { config } = await loadConfig({
		cwd: ctx.cwd,
		configPath: ctx.configPath,
	});
	const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
	const envHost = process.env.HOST;
	return {
		port: args.port ?? envPort ?? config.server.port,
		host: args.host ?? envHost ?? config.server.hostname,
		appDir: args.appDir ?? config.appDir,
		requiredEnv: config.env.required,
		secrets: config.secrets,
	};
}

async function reexecUnderBun(args: DevArgs, ctx: CliContext): Promise<number> {
	const { appDir } = await resolveDev(args, ctx);
	const entry = resolveReexecEntry(ctx.cwd);
	const mode = args.cold ? "--watch" : "--hot";
	const passthrough: string[] = [];
	if (ctx.cwd !== process.cwd()) passthrough.push("--cwd", ctx.cwd);
	if (ctx.configPath) passthrough.push("--config", ctx.configPath);
	if (ctx.verbose) passthrough.push("--verbose");
	passthrough.push("dev");
	if (args.cold) passthrough.push("--cold");
	if (args.noOpen) passthrough.push("--no-open");
	if (args.port !== null) passthrough.push("--port", String(args.port));
	if (args.host !== null) passthrough.push("--host", args.host);
	if (args.appDir !== null) passthrough.push("--app", args.appDir);
	// `--preserve-symlinks` keeps module resolution rooted in the user's
	// project when `sordo` is linked from a workspace / `bun link`. Without
	// it, framework files realpath into the framework's own `node_modules`,
	// loading a *second* copy of React alongside the app's — which breaks
	// hooks during SSR ("Invalid hook call"). Paired with `resolveReexecEntry`'s
	// upward search, this also anchors resolution to the hoisted workspace-root
	// copy in a Bun-workspace monorepo, where `react`/`sordo` live at the root.
	const flags = preserveSymlinksFlag(ctx.cwd);
	const bootedFile = join(tmpdir(), `sordo-dev-${crypto.randomUUID()}`);
	const spawn = () =>
		Bun.spawn(["bun", ...flags, mode, entry, ...passthrough], {
			stdio: ["inherit", "inherit", "inherit"],
			env: {
				...process.env,
				[REEXEC_FLAG]: "1",
				[BOOTED_FILE_ENV]: bootedFile,
			},
		});
	let proc = spawn();
	let restartPending = false;
	// A new or deleted file is invisible to `bun --hot` (it isn't in the module
	// graph yet), so the route/island tables would stay stale. Restart the child;
	// connected browsers see a new server id on reconnect and reload.
	const tree = watchAppTree(appDir, () => {
		if (restartPending) return;
		restartPending = true;
		log.dim("  ↻ app files added or removed — restarting dev server");
		try {
			proc.kill("SIGTERM");
		} catch {}
	});
	// Forward termination signals to the child so it doesn't get orphaned
	// (reparented to init) and keep holding the listen port.
	const forward = (sig: NodeJS.Signals) => {
		tree.close();
		restartPending = false;
		try {
			proc.kill(sig);
		} catch {}
	};
	const onInt = () => forward("SIGINT");
	const onTerm = () => forward("SIGTERM");
	const onHup = () => forward("SIGHUP");
	process.on("SIGINT", onInt);
	process.on("SIGTERM", onTerm);
	process.on("SIGHUP", onHup);
	try {
		while (true) {
			const code = await proc.exited;
			if (!restartPending) return code ?? 0;
			restartPending = false;
			proc = spawn();
		}
	} finally {
		tree.close();
		rmSync(bootedFile, { force: true });
		process.off("SIGINT", onInt);
		process.off("SIGTERM", onTerm);
		process.off("SIGHUP", onHup);
	}
}

// Under Bun's isolated linker every package lives once in `node_modules/.bun/`
// and finds its own dependencies as siblings there, so real paths already give
// one React. Preserving symlinks would resolve from the app's symlink instead
// and miss those siblings (`Could not resolve: "scheduler"`, framework deps).
// Decided from the app's react-dom, not the framework's location: a framework
// linked from the workspace breaks the same way under the isolated linker.
export function preserveSymlinksFlag(
	cwd: string,
	resolveReal: (id: string, from: string) => string = (id, from) =>
		realpathSync(Bun.resolveSync(id, from)),
): string[] {
	try {
		const real = resolveReal("react-dom/package.json", cwd);
		if (/\/node_modules\/\.bun\//.test(real)) return [];
	} catch {}
	return ["--preserve-symlinks"];
}

// Prefer the user-project copy of the bin (under their `node_modules/@sordo/core`)
// over `process.argv[1]`, which may have already been realpath'd to the linked
// framework checkout. Combined with `--preserve-symlinks`, this keeps module
// resolution anchored in the user's project so `react` / `react-dom` resolve
// to a single copy.
//
// In a Bun-workspace monorepo, `@sordo/core` is hoisted to the workspace-root
// `node_modules`, so `<cwd>/node_modules/@sordo/core` does not exist when `cwd` is
// an app dir (e.g. `apps/web`). Climb parent `node_modules` directories and
// return the nearest existing bin — the hoisted root copy — restoring the
// app-tree anchor. In a flat app the first iteration matches, so behavior is
// unchanged. Stop at the first hit: a nested install is intentional if present.
export function resolveReexecEntry(cwd: string): string {
	let dir = cwd;
	while (true) {
		// `sordo` is the deprecated shim; its bin delegates to `@sordo/core`.
		for (const pkgName of ["@sordo/core", "sordo"]) {
			const candidate = `${dir}/node_modules/${pkgName}/bin/sordo.ts`;
			if (existsSync(candidate)) return candidate;
		}
		const parent = dirname(dir);
		if (parent === dir) break; // reached filesystem root
		dir = parent;
	}
	return process.argv[1] ?? "";
}

// SSR hooks read a module-level dispatcher inside `react`; if app components and
// the renderer (framework) resolve to *different* `react` instances, hooks crash
// with the cryptic "Invalid hook call." The real invariant is that the `react`
// reachable from the app equals the `react` reachable from the framework — in a
// hoisted monorepo a nested `apps/web/node_modules/react` makes the app resolve a
// copy the root-hoisted framework never sees. Detect that at boot and fail with
// both paths, instead of crashing later mid-render. Return-based so a future
// `sordo doctor` can reuse it. `projectDir` is the app *package* dir (e.g.
// `apps/web`), scanned for any extra nested copy as defense in depth.
export function assertSingleReact(
	projectDir: string,
	appDir: string,
	frameworkDir: string,
): { ok: true } | { ok: false; message: string } {
	// realpath → human label, deduped so a single shared copy collapses to one.
	const copies = new Map<string, string>();
	const add = (label: string, fromDir: string): void => {
		try {
			const real = realpathSync(Bun.resolveSync("react/package.json", fromDir));
			if (!copies.has(real)) copies.set(real, label);
		} catch {
			// No React reachable from this anchor — a genuinely missing React
			// surfaces elsewhere (the import itself); only duplicates concern us.
		}
	};
	add(appDir, appDir);
	add("framework", frameworkDir);

	const glob = new Bun.Glob("**/node_modules/react/package.json");
	for (const hit of glob.scanSync({ cwd: projectDir, onlyFiles: true })) {
		try {
			const real = realpathSync(resolve(projectDir, hit));
			if (!copies.has(real)) copies.set(real, "nested");
		} catch {}
	}

	if (copies.size <= 1) return { ok: true };

	const lines = ["✗ Two copies of React detected — SSR hooks will crash."];
	for (const [real, label] of copies) {
		lines.push(`    ${label} → ${real} (${readPkgVersion(real)})`);
	}
	lines.push(
		"  Align the version so Bun can hoist a single copy, then `bun install`.",
	);
	return { ok: false, message: lines.join("\n") };
}

function readPkgVersion(pkgJsonPath: string): string {
	try {
		const { version } = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
			version?: string;
		};
		return version ?? "unknown";
	} catch {
		return "unknown";
	}
}

async function bootstrap(
	args: DevArgs,
	ctx: CliContext,
): Promise<number | null> {
	const { config } = await loadConfig({
		cwd: ctx.cwd,
		configPath: ctx.configPath,
	});
	const resolved = await resolveDev(args, ctx);
	// `bun --hot` re-runs this whole bootstrap (and the user's `start`) on every
	// edit; `Bun.serve` hot-swaps its handlers in place on the second call.
	const reloaded = ++hotState().generation > 1;

	// `import.meta.dir` is where framework files resolve `react` from — the same
	// upward walk the renderer uses — so it's the right "framework" anchor.
	// The check walks `node_modules`, so it runs once per process, not per edit.
	if (!reloaded) {
		const react = assertSingleReact(ctx.cwd, resolved.appDir, import.meta.dir);
		if (!react.ok) {
			log.error(react.message);
			return EXIT.ERROR;
		}
	}

	await loadSecrets(config, { cwd: ctx.cwd });
	try {
		validateRequiredEnv(resolved.requiredEnv);
	} catch (err) {
		if (err instanceof MissingEnv) {
			log.error(err.message);
			return EXIT.ERROR;
		}
		throw err;
	}

	const plugins = (config.plugins ?? []) as Plugin[];
	for (const p of plugins) assertPluginCompat(FRAMEWORK_VERSION, p);

	const devServer = createDevServer({ appDir: resolved.appDir });

	for (const p of plugins) {
		const hook = p.hooks?.onDevStart;
		if (typeof hook !== "function") continue;
		try {
			await hook(devServer);
		} catch (err) {
			const msg = (err as Error)?.message ?? String(err);
			log.error(`[plugin ${p.name}] onDevStart: ${msg}`);
			return EXIT.ERROR;
		}
	}

	// Initial agent-manifest generation — fire-and-forget; never crashes dev.
	const agentsMdTargets = Array.isArray(config.agentsMd.path)
		? config.agentsMd.path
		: [config.agentsMd.path];
	generateAgentsMd(resolved.appDir, {
		appDir: resolved.appDir,
		env: { required: config.env.required, optional: config.env.public },
		plugins,
	})
		.then(async (md) => {
			for (const t of agentsMdTargets) {
				await writeManifestToFile(`${ctx.cwd}/${t.replace(/^\/+/, "")}`, md);
			}
		})
		.catch((err) =>
			log.warn(
				`agent manifest generation failed: ${(err as Error)?.message ?? String(err)}`,
			),
		);

	if (!reloaded) installSigintHandler();

	const entry = findUserEntry(resolved.appDir);
	if (!entry) {
		return failBoot(`no app entry found: create ${resolved.appDir}/server.ts`);
	}
	let mod: { default?: unknown };
	try {
		mod = (await import(entry)) as { default?: unknown };
	} catch (err) {
		return failBoot(`${entry} failed to load\n${Bun.inspect(err)}`);
	}
	const start = mod.default as
		| ((opts: {
				devServer: typeof devServer;
				port: number;
				host: string;
				appDir: string;
		  }) => void | Promise<void>)
		| undefined;
	if (typeof start !== "function") {
		return failBoot(`${entry} has no default export function`);
	}
	try {
		await start({
			devServer,
			port: resolved.port,
			host: resolved.host,
			appDir: resolved.appDir,
		});
	} catch (err) {
		const busy = portInUseMessage(err, resolved.port);
		if (!busy) return failBoot(`${entry} failed to start\n${Bun.inspect(err)}`);
		log.error(busy);
		return EXIT.ERROR;
	}
	const bootedFile = process.env[BOOTED_FILE_ENV];
	if (bootedFile) writeFileSync(bootedFile, "");
	if (reloaded) {
		log.dim("  ↻ reloaded");
		devServer.notifyChange(resolved.appDir);
	} else {
		printReady(resolved);
	}
	return null;
}

// Before the app has ever started, a bad entry is a failed command. After that
// it is usually a half-finished edit, so the session waits for the next one.
function failBoot(message: string): number | null {
	log.error(message);
	const bootedFile = process.env[BOOTED_FILE_ENV];
	// An explicit exit: `bun --hot` would otherwise stay alive with no server.
	if (!bootedFile || !existsSync(bootedFile)) return EXIT.ERROR;
	// A restarted child has no server holding the process open.
	hotState().keepAlive ??= setInterval(() => {}, 60_000);
	return null;
}

function printReady(resolved: ResolvedDev): void {
	// URL banner is printed by startServer (Local + Network). Here we only
	// confirm dev mode is up and show the app root for orientation.
	log.success("▲ Sordo dev ready");
	log.dim(`  root: ${resolved.appDir}`);
}

function findUserEntry(appDir: string): string | null {
	const candidates = [
		`${appDir}/server.ts`,
		`${appDir}/server.tsx`,
		`${appDir}/index.ts`,
	];
	for (const c of candidates) if (existsSync(c)) return c;
	return null;
}
