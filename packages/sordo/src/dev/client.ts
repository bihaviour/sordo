import { copyAssets } from "../build/assets.ts";
import type { ClientRuntime } from "../build/client-runtime.ts";
import type { CssOption } from "../build/css.ts";
import { buildClient, type ClientManifest } from "../build/index.ts";
import type { HydrateDefault } from "../build/page-entry.ts";
import { loadConfig } from "../config/load.ts";
import { publicFileRoutes } from "../server/public-files.ts";
import type { BunRoutes } from "../types.ts";

export interface SetupDevClientOptions {
	appDir: string;
	/** Where to emit the dev client bundle. Defaults to `<appDir>/.sordo`. */
	outDir?: string;
	/** Whole-tree hydration default. Defaults to `render.hydrate` from config. */
	hydrate?: HydrateDefault;
	/** Stylesheet entry. Defaults to `css` from config; `null` disables it. */
	css?: CssOption | null;
	/** Island hydration runtime. Defaults to `render.islandRuntime` from config. */
	islandRuntime?: ClientRuntime;
}

export interface DevClient {
	manifest: ClientManifest;
	routes: BunRoutes;
	/** Re-runs the island bundles and mutates `manifest` in place. */
	rebuild(): Promise<void>;
}

const PUBLIC_PREFIX = "/_sordo/client/";

// Bundles islands in development (no minify) and serves the chunks under
// `/_sordo/client/*`, plus app/public at the site root. The returned `manifest` is what `createRenderer`
// needs to emit the `<script>` tags that hydrate islands in the browser —
// without it, dev pages SSR fine but never wake up client-side.
export async function setupDevClient(
	options: SetupDevClientOptions,
): Promise<DevClient> {
	const appDir = options.appDir.replace(/\/+$/, "");
	const outDir = (options.outDir ?? `${appDir}/.sordo`).replace(/\/+$/, "");
	const clientOutDir = `${outDir}/client`;

	const manifest: ClientManifest = { entry: null, islands: {}, pages: {} };
	const configured =
		options.hydrate === undefined ||
		options.css === undefined ||
		options.islandRuntime === undefined
			? await configuredDefaults()
			: undefined;
	const hydrate = options.hydrate ?? configured?.hydrate ?? "off";
	const islandRuntime =
		options.islandRuntime ?? configured?.islandRuntime ?? "react";
	const css =
		options.css === undefined ? configured?.css : (options.css ?? undefined);

	const rebuild = async (): Promise<void> => {
		const result = await buildClient({
			appDir,
			outDir,
			mode: "development",
			hydrate,
			css,
			islandRuntime,
		});
		manifest.entry = result.clientManifest.entry;
		if (result.clientManifest.css) manifest.css = result.clientManifest.css;
		else delete manifest.css;
		// Replace keys so removed islands/pages disappear from the manifest.
		replaceRecord(manifest.islands, result.clientManifest.islands);
		replaceRecord(manifest.pages, result.clientManifest.pages);
	};

	await rebuild();

	const serveFile = async (req: Request): Promise<Response> => {
		const url = new URL(req.url);
		const rel = url.pathname.slice(PUBLIC_PREFIX.length).replace(/^\/+/, "");
		if (!rel || rel.includes("..")) {
			return new Response("not found", { status: 404 });
		}
		const file = Bun.file(`${clientOutDir}/${rel}`);
		if (!(await file.exists())) {
			return new Response("not found", { status: 404 });
		}
		// Bun.file infers from the extension, which covers the CSS sheet's
		// extracted font files as well as the JS chunks.
		const ctype = file.type || "application/octet-stream";
		return new Response(file, { headers: { "Content-Type": ctype } });
	};

	// Listed at startup; `sordo dev` restarts when a public/ file appears.
	const publicAssets = await copyAssets(appDir, outDir, { write: false });
	const routes: BunRoutes = {
		[`${PUBLIC_PREFIX}*`]: serveFile as unknown as BunRoutes[string],
		...publicFileRoutes(
			`${appDir}/public`,
			publicAssets.map((a) => ({
				rel: a.publicPath.replace(/^\/_sordo\/assets\//, ""),
			})),
		),
	};

	return { manifest, routes, rebuild };
}

function replaceRecord(
	target: Record<string, string>,
	next: Record<string, string>,
): void {
	for (const k of Object.keys(target)) delete target[k];
	Object.assign(target, next);
}

// `sordo dev` runs from the project root, so the config there is the app's.
// A missing or invalid config falls back to defaults — the dev client must boot.
async function configuredDefaults(): Promise<{
	hydrate: HydrateDefault;
	css?: CssOption;
	islandRuntime?: ClientRuntime;
}> {
	try {
		const { config } = await loadConfig(process.cwd());
		return {
			hydrate: config.render.hydrate,
			css: config.css,
			islandRuntime: config.render.islandRuntime,
		};
	} catch {
		return { hydrate: "off" };
	}
}
