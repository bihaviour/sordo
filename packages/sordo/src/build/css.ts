import { basename, dirname, resolve } from "node:path";
import type { BunPlugin } from "bun";
import type { CssConfig } from "../config/schema.ts";
import { xxh64 } from "./hash.ts";

export type CssOption = CssConfig;

export interface CssBuildOutput {
	// Public URL of the hashed stylesheet; what the renderer links.
	href: string;
	// Every file the CSS build emitted (the sheet plus its url() assets), as
	// public URL → absolute path on disk.
	files: Array<{ url: string; path: string }>;
}

export interface CssBuildInput {
	css: CssOption;
	appDir: string;
	clientOutDir: string;
	publicPrefix: string;
	mode: "development" | "production";
	loadTailwind?: (fromDir: string) => Promise<BunPlugin>;
}

const TAILWIND_RE = /@import\s+(?:url\(\s*)?["']tailwindcss["']|@tailwind\s/;

// Bun logs an unresolvable import as `Could not resolve: "pkg"`, and
// bun-plugin-tailwind as `Can't resolve 'pkg' in '<dir>'`.
export function missingPackageHint(msgs: string): string {
	const pkgs = new Set<string>();
	for (const m of msgs.matchAll(
		/(?:resolve|find)[^"'`\n]*["'`]([^"'`]+)["'`]/gi,
	)) {
		const spec = m[1] as string;
		if (spec.startsWith(".") || spec.startsWith("/")) continue;
		// Aliases, builtins and file-like specifiers (a missing url() asset)
		// are not installable packages.
		if (/^(@\/|~|node:|bun:)/.test(spec)) continue;
		if (/\.(?:[a-z0-9]{1,5})$/i.test(spec) && spec.includes("/")) continue;
		const parts = spec.split("/");
		pkgs.add(
			spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] as string),
		);
	}
	if (pkgs.size === 0) return "";
	return `\nMissing package${pkgs.size > 1 ? "s" : ""}: ${[...pkgs].join(", ")}. Run \`bun add -d ${[...pkgs].join(" ")}\`.`;
}

const TAILWIND_MISSING =
	'sordo build: the css entry imports Tailwind but "bun-plugin-tailwind" is not installed. Run `bun add -D bun-plugin-tailwind`, or set `css: { entry, tailwind: false }` to build it as plain CSS.';

export function usesTailwind(source: string): boolean {
	return TAILWIND_RE.test(source);
}

// Resolved from the app (not the framework) so a linked or hoisted sordo
// still finds the plugin the user installed next to their project.
export async function loadTailwindPlugin(
	fromDir: string,
	deps: {
		resolve?: (id: string, from: string) => string;
		importModule?: (path: string) => Promise<unknown>;
	} = {},
): Promise<BunPlugin> {
	const resolve = deps.resolve ?? Bun.resolveSync;
	const importModule = deps.importModule ?? ((p: string) => import(p));
	let path: string;
	try {
		path = resolve("bun-plugin-tailwind", fromDir);
	} catch {
		throw new Error(TAILWIND_MISSING);
	}
	const mod = (await importModule(path)) as { default?: unknown };
	const plugin = (mod.default ?? mod) as Partial<BunPlugin>;
	if (typeof plugin?.setup !== "function") {
		throw new Error(
			`sordo build: "bun-plugin-tailwind" at ${path} does not export a Bun plugin`,
		);
	}
	return plugin as BunPlugin;
}

export async function buildCss(input: CssBuildInput): Promise<CssBuildOutput> {
	const opt =
		typeof input.css === "string" ? { entry: input.css } : { ...input.css };
	const entry = opt.entry;
	const file = Bun.file(entry);
	if (!(await file.exists())) {
		throw new Error(`sordo build: css entry not found: ${entry}`);
	}
	const tailwind = opt.tailwind ?? usesTailwind(await file.text());
	const names = new Map<string, string>();
	const plugins: BunPlugin[] = [
		runtimeUrlPlugin,
		recordAssetNamesPlugin(names),
		...(tailwind
			? [await (input.loadTailwind ?? loadTailwindPlugin)(input.appDir)]
			: []),
	];

	const result = await Bun.build({
		entrypoints: [entry],
		outdir: input.clientOutDir,
		naming: "[name]-[hash].[ext]",
		minify: input.mode === "production",
		plugins,
		// Default is to reject with a bare "Bundle failed"; we want the logs.
		throw: false,
	});
	if (!result.success) {
		const msgs = result.logs.map((l) => l.message ?? String(l)).join("\n");
		throw new Error(
			`sordo build: css build failed\n${msgs}${missingPackageHint(msgs)}`,
		);
	}

	const files = result.outputs.map((o) => ({
		url: input.publicPrefix + relativeTo(o.path, input.clientOutDir),
		path: o.path,
	}));
	const sheet = files.find((f) => f.path.endsWith(".css"));
	if (!sheet) {
		throw new Error(
			`sordo build: css build emitted no stylesheet for ${entry}`,
		);
	}
	const { css, assets } = extractDataUrls(
		await Bun.file(sheet.path).text(),
		names,
	);
	if (assets.length > 0) {
		await Bun.write(sheet.path, css);
		for (const a of assets) {
			const path = `${dirname(sheet.path)}/${a.file}`;
			await Bun.write(path, a.bytes);
			files.push({
				url: input.publicPrefix + relativeTo(path, input.clientOutDir),
				path,
			});
		}
	}
	return { href: sheet.url, files };
}

// Bun inlines every url() asset under ~128 KB as a data: URI and has no option
// to stop it. Inlined fonts make the render-blocking sheet carry every
// unicode-range subset and defeat separate caching, so they are pulled back
// out into content-hashed files next to the sheet (the same immutable caching
// as the chunks). Small non-font assets (icons, cursors) stay inline.
export const INLINE_LIMIT = 4096;

// Bun may carry the reference's `#fragment` onto the data URI it inlines.
const DATA_URL_RE =
	/url\(\s*(["']?)data:([a-z]+\/[a-z0-9.+-]+)(?:;[^,;"')]*)*;base64,([A-Za-z0-9+/=]+)(#[^"')\s]*)?\1\s*\)/gi;

const MIME_EXT: Record<string, string> = {
	"font/woff2": "woff2",
	"font/woff": "woff",
	"font/ttf": "ttf",
	"font/otf": "otf",
	"application/vnd.ms-fontobject": "eot",
	"image/svg+xml": "svg",
	"image/jpeg": "jpg",
	"image/x-icon": "ico",
	"image/vnd.microsoft.icon": "ico",
};

export interface ExtractedAsset {
	file: string;
	bytes: Uint8Array;
}

export function extractDataUrls(
	css: string,
	// Content hash → source file name, so a font keeps its readable stem.
	names: Map<string, string> = new Map(),
	limit = INLINE_LIMIT,
): { css: string; assets: ExtractedAsset[] } {
	const assets = new Map<string, ExtractedAsset>();
	const out = css.replace(
		DATA_URL_RE,
		(match, _q: string, mime: string, b64: string, fragment = "") => {
			const type = mime.toLowerCase();
			const bytes = Uint8Array.from(Buffer.from(b64, "base64"));
			const isFont = type.startsWith("font/") || type.includes("font");
			if (!isFont && bytes.byteLength <= limit) return match;
			const hash = xxh64(bytes);
			const source = names.get(hash);
			const ext =
				(source && /\.([A-Za-z0-9]+)$/.exec(source)?.[1]) ??
				MIME_EXT[type] ??
				(type.split("/")[1] ?? "bin").replace(/[^a-z0-9]/g, "");
			const stem = (source?.replace(/\.[^.]+$/, "") ?? "asset").replace(
				/[^A-Za-z0-9_-]/g,
				"_",
			);
			const file = `${stem}-${hash.slice(0, 8)}.${ext}`;
			assets.set(file, { file, bytes });
			return `url("./${file}${fragment}")`;
		},
	);
	return { css: out, assets: [...assets.values()] };
}

const ASSET_RE =
	/\.(?:woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico|cur|bmp)(?:[?#].*)?$/i;

// A root-absolute url() names a runtime URL (a public/ file), not a file to
// bundle, so it stays as written (#120). `@import "/…"` still resolves on disk.
const runtimeUrlPlugin: BunPlugin = {
	name: "sordo-css-runtime-urls",
	setup(b) {
		b.onResolve({ filter: /^\// }, (args) =>
			args.kind.startsWith("entry-point") || args.kind === "import-rule"
				? undefined
				: { path: args.path, external: true },
		);
	},
};

// Observes (never answers) url() resolutions to map content back to a name.
function recordAssetNamesPlugin(names: Map<string, string>): BunPlugin {
	return {
		name: "sordo-css-asset-names",
		setup(b) {
			b.onResolve({ filter: ASSET_RE }, async (args) => {
				const spec = args.path.replace(/[?#].*$/, "");
				const from = args.importer ? dirname(args.importer) : process.cwd();
				let abs: string;
				try {
					abs =
						spec.startsWith(".") || spec.startsWith("/")
							? resolve(from, spec)
							: Bun.resolveSync(spec, from);
				} catch {
					return undefined;
				}
				const file = Bun.file(abs);
				if (await file.exists()) {
					names.set(xxh64(await file.bytes()), basename(abs));
				}
				return undefined;
			});
		},
	};
}

function relativeTo(abs: string, dir: string): string {
	const rel = abs.startsWith(dir)
		? abs.slice(dir.length)
		: (abs.split("/").pop() ?? "");
	return rel.replace(/^\/+/, "");
}
