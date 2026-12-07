// UI starter integration (spec 18 §UI starter).
//
// create-sordo stays zero-dependency and offline, so instead of shelling out
// to `sordo ui init` + `sordo add` (which need the project's installed
// binary) we vendor the starter set under templates/ui-starter/ and copy it
// directly. The vendored copies are byte-for-byte identical to
// packages/sordo/templates/ (helpers, tokens, themes) — a drift test enforces
// that — so this is
// equivalent to what `sordo add button card input label` would stamp.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Theme } from "./prompts.ts";

// Runtime peer deps the starter components + _internal helpers import.
// Peer deps of the starter set:
//   button → cn + cva, card → cn, input → cn, label → cn + @radix-ui/react-label
export const UI_DEPS: Record<string, string> = {
	"@radix-ui/react-label": "^2.1.0",
	"class-variance-authority": "^0.7.0",
	clsx: "^2.1.0",
	"tailwind-merge": "^3.0.0",
};

// Dev-only: the Bun plugin sordo's `css` build entry loads to compile the
// Tailwind v4 stylesheet (`css: "app/styles/app.css"` in sordo.config.ts).
export const UI_DEV_DEPS: Record<string, string> = {
	"bun-plugin-tailwind": "^0.1.2",
	tailwindcss: "^4.0.0",
};

const STARTER_COMPONENTS = ["button", "card", "input", "label"] as const;

// Stamp the vendored starter set into an app directory and rewrite the demo to
// import the stamped components. `uiStarterDir` is templates/ui-starter.
export async function applyUiStarter(
	appRoot: string,
	theme: Theme,
	uiStarterDir: string,
): Promise<void> {
	const uiDir = `${appRoot}/app/components/ui`;
	const internalDir = `${uiDir}/_internal`;
	await Bun.$`mkdir -p ${internalDir}`.quiet();

	for (const name of STARTER_COMPONENTS) {
		await Bun.$`cp ${uiStarterDir}/${name}.tsx ${uiDir}/${name}.tsx`.quiet();
	}
	await Bun.$`cp -R ${uiStarterDir}/_internal/. ${internalDir}`.quiet();
	await writeStyling(appRoot, theme, uiStarterDir);

	// Demo page + island that import the stamped components. Only applies to
	// frontend / fullstack, which always have app/routes + app/islands.
	await Bun.$`cp ${uiStarterDir}/demo/index.tsx ${appRoot}/app/routes/index.tsx`.quiet();
	await Bun.$`cp ${uiStarterDir}/demo/TodoApp.tsx ${appRoot}/app/islands/TodoApp.tsx`.quiet();
}

// Upstream shadcn/ui deps for the vendored button + dialog. `cn` is shadcn's
// own clsx + tailwind-merge package, imported directly by upstream source.
export const UI_SHADCN_DEPS: Record<string, string> = {
	"class-variance-authority": "^0.7.1",
	cn: "^0.5.0",
	"lucide-react": "^1.59.0",
	"radix-ui": "^1.8.1",
};

// `--ui shadcn`: upstream shadcn/ui on a whole-tree hydrated demo page. The
// vendored components under templates/ui-shadcn/components are byte-for-byte
// what `sordo add @shadcn/<name>` stamps (drift-tested), so later adds slot
// in beside them.
export async function applyShadcnStarter(
	appRoot: string,
	theme: Theme,
	uiStarterDir: string,
	uiShadcnDir: string,
): Promise<void> {
	const uiDir = `${appRoot}/app/components/ui`;
	const libDir = `${appRoot}/app/lib`;
	await Bun.$`mkdir -p ${uiDir} ${libDir}`.quiet();
	await Bun.$`cp -R ${uiShadcnDir}/components/. ${uiDir}`.quiet();
	// Upstream `registry:lib/utils` — keeps `@/lib/utils` imports working.
	await Bun.write(`${libDir}/utils.ts`, 'export { cn } from "cn";\n');
	await writeStyling(appRoot, theme, uiStarterDir);
	await addAppAlias(appRoot);

	await Bun.$`cp ${uiShadcnDir}/demo/index.tsx ${appRoot}/app/routes/index.tsx`.quiet();
	// The hydrated page replaces the island demo.
	await Bun.$`rm -rf ${appRoot}/app/islands`.quiet();
}

// `@/*` → `./app/*`, the alias upstream shadcn source imports through.
async function addAppAlias(appRoot: string): Promise<void> {
	const path = `${appRoot}/tsconfig.json`;
	const config = (await Bun.file(path).json()) as {
		compilerOptions?: Record<string, unknown>;
	};
	config.compilerOptions = {
		...(config.compilerOptions ?? {}),
		paths: { "@/*": ["./app/*"] },
	};
	await Bun.write(path, `${JSON.stringify(config, null, "\t")}\n`);
}

// Tokens and the Tailwind entry both starters share; sordo.config.ts points its
// `css` option at app.css.
async function writeStyling(
	appRoot: string,
	theme: Theme,
	uiStarterDir: string,
): Promise<void> {
	const stylesDir = `${appRoot}/app/styles`;
	await Bun.$`mkdir -p ${stylesDir}`.quiet();

	const themeTokens = resolve(uiStarterDir, "themes", theme, "tokens.css");
	const tokens = existsSync(themeTokens)
		? themeTokens
		: resolve(uiStarterDir, "tokens.css");
	await Bun.$`cp ${tokens} ${stylesDir}/tokens.css`.quiet();
	// app.css is written (not vendored) because a committed `@theme` stylesheet
	// would trip this repo's Biome CSS parser, which has Tailwind directives off.
	await Bun.write(`${stylesDir}/app.css`, APP_CSS);
}

// Pre-wired Tailwind v4 + tokens stylesheet (the wiring `sordo ui init`
// prints). `sordo build` / `sordo dev` compile it via the `css` config option.
const APP_CSS = `@import "tailwindcss";
@import "./tokens.css";

@theme inline {
	--color-background: var(--background);
	--color-foreground: var(--foreground);
	--color-card: var(--card);
	--color-card-foreground: var(--card-foreground);
	--color-popover: var(--popover);
	--color-popover-foreground: var(--popover-foreground);
	--color-primary: var(--primary);
	--color-primary-foreground: var(--primary-foreground);
	--color-secondary: var(--secondary);
	--color-secondary-foreground: var(--secondary-foreground);
	--color-muted: var(--muted);
	--color-muted-foreground: var(--muted-foreground);
	--color-accent: var(--accent);
	--color-accent-foreground: var(--accent-foreground);
	--color-destructive: var(--destructive);
	--color-destructive-foreground: var(--destructive-foreground);
	--color-border: var(--border);
	--color-input: var(--input);
	--color-ring: var(--ring);
	--radius-lg: var(--radius);
	--radius-md: calc(var(--radius) - 2px);
	--radius-sm: calc(var(--radius) - 4px);
}
`;
