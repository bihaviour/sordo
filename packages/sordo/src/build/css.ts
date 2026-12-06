import type { BunPlugin } from "bun";
import type { CssConfig } from "../config/schema.ts";

export type CssOption = CssConfig;

export interface CssBuildOutput {
	// Public URL of the hashed stylesheet; what the renderer links.
	href: string;
	// Every file the CSS build emitted (the sheet plus any url() assets too
	// large to inline), as public URL → absolute path on disk.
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
	const plugins: BunPlugin[] = tailwind
		? [await (input.loadTailwind ?? loadTailwindPlugin)(input.appDir)]
		: [];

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
	return { href: sheet.url, files };
}

function relativeTo(abs: string, dir: string): string {
	const rel = abs.startsWith(dir)
		? abs.slice(dir.length)
		: (abs.split("/").pop() ?? "");
	return rel.replace(/^\/+/, "");
}
