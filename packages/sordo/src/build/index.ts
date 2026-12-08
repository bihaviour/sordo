import { rm } from "node:fs/promises";
import { bunAdapter } from "../adapters/bun.ts";
import { edgeAdapter } from "../adapters/edge.ts";
import type { Adapter } from "../adapters/types.ts";
import { runSubprocessBatch } from "../agents-md/subprocess-runner.ts";
import {
	type ScannedModule,
	scanAgents,
	scanJobs,
	scanTools,
} from "../ai/scan.ts";
import { resolvePublicEnv } from "../config/env.ts";
import type { JobSummary, Plugin } from "../plugin/index.ts";
import { scanRoutes } from "../router/filesystem.ts";
import { publicUrls } from "../server/public-files.ts";
import type { RouteEntry } from "../types.ts";
import { type BuiltAsset, copyAssets } from "./assets.ts";
import {
	type ClientRuntime,
	explainPreactFailure,
	preactAliasPlugin,
} from "./client-runtime.ts";
import { buildCss, type CssOption } from "./css.ts";
import {
	collectClientChunks,
	type EmbeddedEntry,
	generateEmbeddedManifest,
} from "./embedded.ts";
import { generateIslandEntry, islandEntryId } from "./island-entry.ts";
import {
	generatePageEntry,
	type HydrateDefault,
	type HydratedPage,
	scanHydratedPages,
	stripServerExportsPlugin,
} from "./page-entry.ts";
import { type IslandEntry, scanIslands } from "./scan-islands.ts";
import { generateServerEntry } from "./server-entry.ts";

export type { BuiltAsset, ClientRuntime };

export interface ClientManifest {
	// Always null: there is no all-islands bundle, `islands` holds one entry each.
	entry: string | null;
	// Island name → that island's entry chunk URL.
	islands: Record<string, string>;
	// Whole-tree hydrated routes: bunPattern → page entry chunk URL.
	pages: Record<string, string>;
	// Hashed stylesheet URL. Present only when `css` is configured.
	css?: string;
}

export interface BuildCounts {
	routes: number;
	islands: number;
	agents: number;
	tools: number;
	jobs: number;
	hydratedPages: number;
}

export interface BuildResult {
	clientManifest: ClientManifest;
	// Hydrated route → bytes of its entry chunk plus every chunk it statically
	// imports (what a cold visit downloads). Empty when no route hydrates.
	clientBytes: Record<string, number>;
	serverEntry: string;
	assets: BuiltAsset[];
	counts: BuildCounts;
	artifacts: string[];
}

export interface BuildOptions {
	appDir: string;
	outDir?: string;
	target?: "bun" | "edge";
	mode?: "development" | "production";
	port?: number;
	// Emit a single standalone executable (Bun runtime + bundle) via
	// `bun build --compile`. Only honored when target === "bun" && mode ===
	// "production"; otherwise silently ignored. See spec 04 §"Single-binary
	// executable".
	compile?: boolean;
	plugins?: Plugin[];
	// `render.hydrate` from config: "pages" hydrates every route unless it
	// exports `hydrate = false`. Default "off".
	hydrate?: HydrateDefault;
	// Stylesheet entry (`config.css`). Relative paths resolve against cwd.
	css?: CssOption;
	// `render.islandRuntime`: "preact" bundles islands against preact/compat.
	islandRuntime?: ClientRuntime;
	// `adapter.edge.assets`: with "external" the edge build writes client
	// outputs + public/ to <outDir>/worker-assets instead of inlining them.
	edgeAssets?: "inline" | "external";
	// `config.env`. `public` names are inlined into the server and client
	// bundles from the build host's env; `required` names are checked when the
	// built server boots, not here, so CI can build without secrets.
	env?: { public?: string[]; required?: string[] };
}

const PUBLIC_PREFIX = "/_sordo/client/";

export async function build(options: BuildOptions): Promise<BuildResult> {
	const appDir = absolutize(options.appDir);
	const outDir = absolutize(options.outDir ?? ".sordo");
	const target = options.target ?? "bun";
	const mode = options.mode ?? "production";
	const plugins = options.plugins ?? [];

	if (options.compile === true && target === "edge") {
		throw new Error(
			'sordo build: adapter.bun.compile is only supported with target "bun" (got target "edge"). Remove --compile or set target: "bun".',
		);
	}
	// Compile path: embed assets into the binary. Bun + production only.
	const compile =
		options.compile === true && target === "bun" && mode === "production";

	for (const p of plugins) {
		if (!p.hooks?.onBuildStart) continue;
		try {
			await p.hooks.onBuildStart(options);
		} catch (err) {
			throw wrapHookError(p.name, "onBuildStart", err);
		}
	}

	// genDir lives under appDir so generated entries can resolve react/react-dom
	// via the normal upward node_modules walk. outDir holds only built artifacts.
	const genDir = `${appDir}/sordo-gen`;
	const clientOutDir = `${outDir}/client`;
	const serverOutDir = `${outDir}/server`;
	// Hashed chunk names change per edit; without this, stale chunks pile up
	// and get globbed into compiled binaries.
	await Bun.$`rm -rf ${clientOutDir} ${serverOutDir} ${`${outDir}/inline-assets.json`}`.quiet();

	const islands = await scanIslands(appDir);
	const entries = await scanRoutes(appDir);
	const agentMods = await scanAgents(appDir);
	const toolMods = await scanTools(appDir);
	const jobMods = await scanJobs(appDir);
	const hasUserMiddleware = await Bun.file(`${appDir}/middleware.ts`).exists();

	const jobPlugins = plugins.filter((p) => p.hooks?.onJobsCollect);
	if (target === "edge" && jobMods.length > 0 && jobPlugins.length === 0) {
		console.warn(
			`[sordo] ${jobMods.length} job(s) in app/jobs will not run by themselves on edge: no plugin schedules them. ` +
				"Add each schedule as a cron trigger on your platform (the Worker's `scheduled` handler runs the matching job), " +
				"or use a deploy plugin that does, such as @sordo/deploy-cloudflare.",
		);
	}
	if (jobPlugins.length > 0) {
		const summary = await summarizeJobs(jobMods);
		for (const p of jobPlugins) {
			try {
				await p.hooks?.onJobsCollect?.(summary);
			} catch (err) {
				throw wrapHookError(p.name, "onJobsCollect", err);
			}
		}
	}

	const frameworkRoot = resolveFrameworkRoot();
	const publicEnv = resolvePublicEnv(options.env?.public ?? [], Bun.env);
	const { manifest, clientBytes, hydratedPages } = await bundleClient({
		appDir,
		genDir,
		clientOutDir,
		frameworkRoot,
		islands,
		entries,
		hydrate: options.hydrate ?? "off",
		mode,
		css: options.css,
		islandRuntime: options.islandRuntime ?? "react",
		publicEnv,
	});

	// Listed once here: the inline list below and adapter.emit both read it.
	const assets = await copyAssets(appDir, outDir, { write: !compile });

	const externalAssets = target === "edge" && options.edgeAssets === "external";
	// public/ is root-mounted on every target, so a file at a route's path would
	// silently replace the route (#106).
	assertNoRouteShadowing(assets, entries, { html: externalAssets });

	// Non-compiled servers (bun + edge) serve every client output (island and
	// page chunks, the CSS sheet and its assets) from bytes inlined at build
	// time; compile mode embeds client/ into the binary instead.
	let inlineAssetsPath: string | undefined;
	if (!compile && !externalAssets) {
		const clientFiles: Array<{
			url: string;
			path: string;
			mutable?: boolean;
			etag?: string;
			aliases?: string[];
		}> = (await collectClientChunks(clientOutDir)).map((c) => ({
			url: c.url,
			path: c.src,
		}));
		// Edge has no filesystem at runtime, so public/ is inlined too. The bun
		// server reads it from <outDir>/assets instead.
		if (target === "edge") {
			for (const a of assets) {
				const [url, ...aliases] = publicUrls(publicRel(a));
				clientFiles.push({
					url: url as string,
					aliases,
					path: a.src,
					mutable: true,
					etag: a.hash,
				});
			}
		}
		if (clientFiles.length > 0) {
			inlineAssetsPath = `${outDir}/inline-assets.json`;
			await Bun.write(inlineAssetsPath, JSON.stringify(clientFiles, null, 2));
		}
	}

	// Manifest must hit disk before the server entry is generated — the server
	// entry pulls it back in via the MANIFEST macro, which reads from this path
	// at bundle time.
	const manifestPath = `${outDir}/manifest.json`;
	await Bun.write(manifestPath, JSON.stringify(manifest, null, 2));

	const routesMacroPath = `${frameworkRoot}/build/macros/routes.macro.ts`;
	const manifestMacroPath = `${frameworkRoot}/build/macros/manifest.macro.ts`;
	const agentsHashMacroPath = `${frameworkRoot}/build/macros/agents-hash.macro.ts`;
	const agentsMacroPath = `${frameworkRoot}/build/macros/agents.macro.ts`;
	const inlineAssetsMacroPath = `${frameworkRoot}/build/macros/inline-assets.macro.ts`;

	const serverEntrySource = generateServerEntry({
		appDir,
		entries,
		agents: agentMods,
		tools: toolMods,
		jobs: jobMods,
		hasUserMiddleware,
		frameworkRoot,
		routesMacroPath,
		manifestMacroPath,
		agentsHashMacroPath,
		agentsMacroPath,
		manifestPath,
		inlineAssets: inlineAssetsPath
			? { macroPath: inlineAssetsMacroPath, listPath: inlineAssetsPath }
			: undefined,
		target,
		port: options.port,
		compile,
		publicFiles:
			target === "bun" && !compile
				? assets.map((a) => ({ rel: publicRel(a), etag: a.hash }))
				: [],
		publicEnv,
		requiredEnv: options.env?.required,
	});
	const serverEntryPath = `${genDir}/server-entry.ts`;
	await Bun.write(serverEntryPath, serverEntrySource);

	// In compile mode the server entry imports ./embedded-manifest.ts; generate it
	// before the compile step so `with { type: "file" }` imports resolve. Client
	// chunks already exist on disk (the client build ran above); public assets are
	// enumerated without writing the dist/assets sidecar.
	if (compile) {
		const chunkEntries = await collectClientChunks(clientOutDir);
		const embedded: EmbeddedEntry[] = [
			...assets.flatMap((a) =>
				publicUrls(publicRel(a)).map((url) => ({ url, src: a.src })),
			),
			...chunkEntries,
		];
		await Bun.write(
			`${genDir}/embedded-manifest.ts`,
			generateEmbeddedManifest(embedded),
		);
	}

	const adapter: Adapter = target === "edge" ? edgeAdapter : bunAdapter;

	// Server bundle is intentionally NOT minified: spec acceptance requires the
	// inlined route table to be grep-verifiable in the output, and minification
	// mangles property names on object literals.
	//
	// Compile mode skips this stage entirely: `bun build --compile` runs against
	// the source entry (see bunAdapter) so file/macro import attributes survive.
	let serverEntryOut: string | undefined;
	if (!compile) {
		const serverResult = await Bun.build({
			entrypoints: [serverEntryPath],
			target: adapter.buildTarget,
			outdir: serverOutDir,
			minify: false,
			// The build's mode, not the runtime's NODE_ENV, picks React's build
			// and production behaviour on both targets (#111).
			define: {
				...publicEnvDefines(publicEnv),
				"process.env.NODE_ENV": JSON.stringify(mode),
			},
			throw: false,
		});

		if (!serverResult.success) {
			const msgs = serverResult.logs
				.map((l) => l.message ?? String(l))
				.join("\n");
			throw new Error(`sordo build: server bundle failed\n${msgs}`);
		}

		const serverOutput =
			serverResult.outputs.find((o) => o.kind === "entry-point") ??
			serverResult.outputs[0];
		serverEntryOut = serverOutput
			? serverOutput.path
			: `${serverOutDir}/server-entry.js`;
	}

	const emitted = await adapter.emit(
		{ serverEntryOut, serverEntrySrc: serverEntryPath, assets, clientOutDir },
		{
			appDir,
			outDir,
			mode,
			compile,
			edgeAssets: options.edgeAssets,
			define: {
				...publicEnvDefines(publicEnv),
				"process.env.NODE_ENV": JSON.stringify(mode),
			},
		},
	);

	const result: BuildResult = {
		clientManifest: manifest,
		clientBytes,
		serverEntry: emitted.serverEntry,
		assets: emitted.assets,
		counts: {
			routes: entries.length,
			islands: islands.length,
			agents: agentMods.length,
			tools: toolMods.length,
			jobs: jobMods.length,
			hydratedPages: hydratedPages.length,
		},
		artifacts: emitted.extraFiles ?? [],
	};

	for (const p of plugins) {
		if (!p.hooks?.onBuildEnd) continue;
		try {
			await p.hooks.onBuildEnd(result);
		} catch (err) {
			throw wrapHookError(p.name, "onBuildEnd", err);
		}
	}

	return result;
}

export interface ClientBuildOptions {
	appDir: string;
	outDir?: string;
	mode?: "development" | "production";
	hydrate?: HydrateDefault;
	css?: CssOption;
	islandRuntime?: ClientRuntime;
}

export interface ClientBuildResult {
	clientManifest: ClientManifest;
	clientBytes: Record<string, number>;
}

// The client half of `build`: islands, hydrated pages and the CSS sheet, with
// no server entry, server bundle or adapter output. `sordo dev` needs only
// this — SSR runs in-process there — and bundling the server entry inside the
// `bun --hot` child is what broke dev under Bun's isolated linker (#100).
export async function buildClient(
	options: ClientBuildOptions,
): Promise<ClientBuildResult> {
	const appDir = absolutize(options.appDir);
	const outDir = absolutize(options.outDir ?? ".sordo");
	const clientOutDir = `${outDir}/client`;
	await rm(clientOutDir, { recursive: true, force: true });

	const { manifest, clientBytes } = await bundleClient({
		appDir,
		genDir: `${appDir}/sordo-gen`,
		clientOutDir,
		frameworkRoot: resolveFrameworkRoot(),
		islands: await scanIslands(appDir),
		entries: await scanRoutes(appDir),
		hydrate: options.hydrate ?? "off",
		mode: options.mode ?? "production",
		css: options.css,
		islandRuntime: options.islandRuntime ?? "react",
	});
	return { clientManifest: manifest, clientBytes };
}

interface BundleClientOptions {
	appDir: string;
	genDir: string;
	clientOutDir: string;
	frameworkRoot: string;
	islands: IslandEntry[];
	entries: RouteEntry[];
	hydrate: HydrateDefault;
	mode: "development" | "production";
	css: CssOption | undefined;
	islandRuntime: ClientRuntime;
	publicEnv?: Record<string, string>;
}

async function bundleClient(opts: BundleClientOptions): Promise<{
	manifest: ClientManifest;
	clientBytes: Record<string, number>;
	hydratedPages: HydratedPage[];
}> {
	const { appDir, genDir, clientOutDir, frameworkRoot, islands, mode } = opts;
	const manifest: ClientManifest = { entry: null, islands: {}, pages: {} };
	const hydratedPages = await scanHydratedPages(opts.entries, opts.hydrate);
	const preact = opts.islandRuntime === "preact";
	// Hydrated pages run the React page runtime and client router, which the
	// Preact alias would silently swap underneath them.
	if (preact && hydratedPages.length > 0) {
		throw new Error(
			`sordo build: render.islandRuntime "preact" hydrates islands only, but these routes hydrate the whole page:\n${hydratedPages.map((p) => `  ${p.entry.filePath}`).join("\n")}\nRemove \`export const hydrate = true\` (or render.hydrate: "pages"), or set render.islandRuntime to "react".`,
		);
	}
	let clientBytes: Record<string, number> = {};

	const islandEntryPaths = new Map<string, string>();
	const islandById = new Map<string, IslandEntry>();
	for (const [index, island] of islands.entries()) {
		const id = islandEntryId(island, index);
		const path = `${genDir}/${id}.ts`;
		await Bun.write(path, generateIslandEntry(island, { frameworkRoot }));
		islandEntryPaths.set(path, id);
		islandById.set(id, island);
	}
	const pageEntryPaths = new Map<string, HydratedPage>();
	for (const page of hydratedPages) {
		const path = `${genDir}/${page.id}.ts`;
		await Bun.write(path, generatePageEntry(page, { frameworkRoot }));
		pageEntryPaths.set(path, page);
	}

	const entrypoints = [...islandEntryPaths.keys(), ...pageEntryPaths.keys()];

	// Zero-island, zero-hydrated-page project: write nothing to client/.
	if (entrypoints.length > 0) {
		// Under `bun test`, the process's first Bun.build that resolves several
		// absolute route paths can spuriously report "Could not resolve".
		// Resolving them once through the runtime resolver primes the shared cache.
		for (const file of [
			...islands.map((i) => i.filePath),
			...hydratedPages.map((p) => p.entry.filePath),
		]) {
			Bun.resolveSync(file, appDir);
		}
		// One build for islands + every page so React and shared components
		// land in common chunks instead of one copy per entry.
		const clientResult = await Bun.build({
			entrypoints,
			target: "browser",
			splitting: true,
			minify: mode === "production",
			outdir: clientOutDir,
			naming: "[name]-[hash].[ext]",
			// React picks its dev or prod build from NODE_ENV; without this the
			// browser bundle ships React's development build in production.
			define: {
				...publicEnvDefines(opts.publicEnv ?? {}),
				"process.env.NODE_ENV": JSON.stringify(mode),
			},
			throw: false,
			plugins: [
				stripServerExportsPlugin(hydratedPages.map((p) => p.entry.filePath)),
				...(preact ? [preactAliasPlugin(appDir)] : []),
			],
		});

		if (!clientResult.success) {
			const msgs = clientResult.logs
				.map((l) => l.message ?? String(l))
				.join("\n");
			throw new Error(
				`sordo build: client bundle failed\n${preact ? explainPreactFailure(msgs) : msgs}`,
			);
		}

		populateClientManifest(
			manifest,
			clientResult.outputs,
			islandById,
			hydratedPages,
			clientOutDir,
		);
		clientBytes = await measurePageBytes(manifest.pages, clientOutDir);
	}

	if (opts.css !== undefined) {
		const css =
			typeof opts.css === "string"
				? absolutize(opts.css)
				: { ...opts.css, entry: absolutize(opts.css.entry) };
		const cssOut = await buildCss({
			css,
			appDir,
			clientOutDir,
			publicPrefix: PUBLIC_PREFIX,
			mode,
		});
		manifest.css = cssOut.href;
	}
	return { manifest, clientBytes, hydratedPages };
}

// Job modules are loaded in a subprocess, so their side effects stay out of the
// build; one that fails to load is reported without a schedule.
async function summarizeJobs(mods: ScannedModule[]): Promise<JobSummary[]> {
	const results = await runSubprocessBatch(
		`${resolveFrameworkRoot()}/agents-md/subprocess-entry.ts`,
		mods.map((m) => ({ kind: "job" as const, file: m.filePath })),
	);
	return mods.map((m, i) => {
		const data = results[i]?.data as
			| { schedule?: string; tz?: string }
			| undefined;
		return {
			name: m.name,
			filePath: m.filePath,
			schedule: data?.schedule,
			tz: data?.tz,
		};
	});
}

function publicRel(asset: BuiltAsset): string {
	return asset.publicPath.replace(/^\/_sordo\/assets\//, "");
}

// public/ files answer before routes. With `html` (Workers static assets,
// html_handling: auto-trailing-slash) `.html` files also claim their
// extensionless path.
export function assertNoRouteShadowing(
	assets: BuiltAsset[],
	entries: Array<{ bunPattern: string; kind: string; filePath: string }>,
	{ html = true }: { html?: boolean } = {},
): void {
	const routes = new Map<string, string>();
	for (const e of entries) {
		if (e.kind === "notFound" || /[:*]/.test(e.bunPattern)) continue;
		routes.set(e.bunPattern, e.filePath);
	}
	const clashes: string[] = [];
	for (const a of assets) {
		const path = `/${publicRel(a)}`;
		const claimed = new Set([path]);
		if (html && path.endsWith(".html")) {
			claimed.add(path.slice(0, -".html".length).replace(/\/index$/, "/"));
		}
		for (const url of claimed) {
			const route = routes.get(url.length > 1 ? url.replace(/\/$/, "") : url);
			if (route) clashes.push(`  public${path} shadows ${url} (${route})`);
		}
	}
	if (clashes.length > 0) {
		throw new Error(
			`sordo build: public/ is served at the site root ahead of routes, so these files would replace routes:\n${clashes.join("\n")}\nRemove or rename the public/ file, or the route.`,
		);
	}
}

function wrapHookError(name: string, hook: string, err: unknown): Error {
	const msg = (err as Error)?.message ?? String(err);
	const wrapped = new Error(`[plugin ${name}] ${hook}: ${msg}`);
	(wrapped as Error & { cause?: unknown }).cause = err;
	return wrapped;
}

function populateClientManifest(
	manifest: ClientManifest,
	outputs: Array<{ path: string; kind: string }>,
	islandById: Map<string, IslandEntry>,
	pages: HydratedPage[],
	clientOutDir: string,
): void {
	const pageById = new Map(pages.map((p) => [p.id, p]));
	for (const out of outputs) {
		if (out.kind !== "entry-point") continue;
		const stem = outputStem(out.path);
		const page = pageById.get(stem);
		const island = islandById.get(stem);
		if (page) {
			manifest.pages[page.entry.bunPattern] = toPublicUrl(
				out.path,
				clientOutDir,
			);
		} else if (island) {
			manifest.islands[island.name] = toPublicUrl(out.path, clientOutDir);
		}
	}
}

function outputStem(path: string): string {
	const fname = path.split("/").pop() ?? "";
	return fname.replace(/-[A-Za-z0-9]+\.(js|mjs)$/, "");
}

const STATIC_IMPORT_RE =
	/(?:import|export)\s*(?:[^"'`;]*?from\s*)?["'](\.\/[^"']+)["']/g;

// Sum each hydrated route's entry chunk and its static import closure. Chunks
// shared with other routes (React) count toward every route that needs them.
async function measurePageBytes(
	pages: Record<string, string>,
	clientOutDir: string,
): Promise<Record<string, number>> {
	const sizes = new Map<string, { bytes: number; deps: string[] }>();
	const read = async (rel: string) => {
		const hit = sizes.get(rel);
		if (hit) return hit;
		const file = Bun.file(`${clientOutDir}/${rel}`);
		const text = (await file.exists()) ? await file.text() : "";
		const deps = [...text.matchAll(STATIC_IMPORT_RE)]
			.map((m) => (m[1] ?? "").slice(2))
			.filter(Boolean);
		const info = { bytes: new TextEncoder().encode(text).length, deps };
		sizes.set(rel, info);
		return info;
	};
	const out: Record<string, number> = {};
	for (const [route, url] of Object.entries(pages)) {
		const seen = new Set<string>();
		const queue = [url.slice(PUBLIC_PREFIX.length)];
		let total = 0;
		while (queue.length > 0) {
			const rel = queue.pop() as string;
			if (seen.has(rel)) continue;
			seen.add(rel);
			const info = await read(rel);
			total += info.bytes;
			queue.push(...info.deps);
		}
		out[route] = total;
	}
	return out;
}

function toPublicUrl(absPath: string, clientOutDir: string): string {
	const rel = absPath.startsWith(clientOutDir)
		? absPath.slice(clientOutDir.length)
		: `/${absPath.split("/").pop() ?? ""}`;
	return PUBLIC_PREFIX + rel.replace(/^\/+/, "");
}

function absolutize(p: string): string {
	if (p.startsWith("/")) return p.replace(/\/+$/, "");
	return (
		process.cwd().replace(/\/+$/, "") +
		"/" +
		p.replace(/^\.\//, "").replace(/\/+$/, "")
	);
}

function resolveFrameworkRoot(): string {
	// import.meta.dir is set by Bun for ES modules — points at src/build/.
	const here = import.meta.dir;
	return here.replace(/\/build\/?$/, "");
}

// Browsers have no `process`; `process.env.NAME` in a client chunk must be a
// literal by the time it ships.
function publicEnvDefines(
	values: Record<string, string>,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(values)) {
		if (/^[A-Za-z_$][\w$]*$/.test(k)) {
			out[`process.env.${k}`] = JSON.stringify(v);
		}
	}
	return out;
}
