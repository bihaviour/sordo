import { z } from "zod";
import type { Plugin } from "../plugin/index.ts";

const MB = 1024 * 1024;
const EDGE_WARN_BYTES = Math.round(0.8 * 3 * MB);
const EDGE_MAX_BYTES = 10 * MB;

const PluginSchema = z.custom<Plugin>(
	(v) =>
		typeof v === "object" &&
		v !== null &&
		typeof (v as { name?: unknown }).name === "string",
	{ message: "plugin must be an object with a `name: string`" },
);

// Optional UI-scaffolding overrides. Everything not listed here stays a fixed
// convention (style, baseColor, cssVariables, rsc, aliases, iconLibrary) — see
// framework/25-ui-config-block. `.strict()` so an unknown key (e.g. `aliases`)
// is a config error pointing the user at the convention it replaces. Paths are
// kept relative here; the project-root-escape guard lives in `resolveUiPaths`.
export const UiConfigSchema = z
	.object({
		componentsDir: z.string().default("app/components/ui"),
		internalDir: z.string().optional(),
		tokensFile: z.string().default("app/styles/tokens.css"),
		// Third-party registries for namespaced installs (`sordo add @acme/x`).
		// Keys are `@namespace`; values are an https base URL or a local path that
		// `sordo ui build` produced. `@shadcn` is built in. See cli/15.
		registries: z.record(z.string().regex(/^@/), z.string()).optional(),
	})
	.strict();

export type UiConfig = z.infer<typeof UiConfigSchema>;

// Per-task cache config for `sordo run` (framework/27-task-runner-cache).
// `.strict()` so a typo (e.g. `output` for `outputs`, or a `dependsOn` field —
// ordering is owned by the workspace graph, not a DSL) is a config error.
// All fields optional: a bare `{}` means "cache with default inputs (the
// package's tracked + untracked-non-ignored files minus `outputs`) and no
// declared outputs to restore".
export const TaskConfigSchema = z
	.object({
		inputs: z.array(z.string()).optional(),
		outputs: z.array(z.string()).optional(),
		env: z.array(z.string()).optional(),
		cache: z.boolean().optional(),
	})
	.strict();

export type TaskConfig = z.infer<typeof TaskConfigSchema>;

export const TasksConfigSchema = z.record(z.string(), TaskConfigSchema);

export type TasksConfig = z.infer<typeof TasksConfigSchema>;

// Optional stylesheet entry built by `sordo build` / the dev client into a
// content-hashed asset the renderer links. A string is shorthand for
// `{ entry }`. `tailwind` defaults to detecting `@import "tailwindcss"` in the
// entry; Tailwind needs `bun-plugin-tailwind` installed in the app.
export const CssConfigSchema = z.union([
	z.string().min(1),
	z
		.object({
			entry: z.string().min(1),
			tailwind: z.boolean().optional(),
		})
		.strict(),
]);

export type CssConfig = z.infer<typeof CssConfigSchema>;

export const SordoConfigSchema = z.object({
	target: z.enum(["bun", "edge"]).default("bun"),
	appDir: z.string().default("./app"),
	outDir: z.string().default("./.sordo"),
	plugins: z.array(PluginSchema).default([]),
	env: z
		.object({
			required: z.array(z.string()).default([]),
			public: z.array(z.string()).default([]),
		})
		.default({ required: [], public: [] }),
	secrets: z.array(z.string()).default([]),
	server: z
		.object({
			port: z.number().int().min(0).default(3000),
			hostname: z.string().default("0.0.0.0"),
			unix: z.string().optional(),
			reusePort: z.boolean().optional(),
		})
		.default({ port: 3000, hostname: "0.0.0.0" }),
	adapter: z
		.object({
			bun: z
				.object({
					compile: z.boolean().default(false),
				})
				.default({ compile: false }),
			edge: z
				.object({
					// "inline" bakes client chunks + CSS into worker.js; "external" writes
					// them to <outDir>/worker-assets for Workers static assets, with
					// public/ at the root (and under /_sordo/assets/).
					assets: z.enum(["inline", "external"]).default("inline"),
					// gzipped worker.js size that triggers a warning (default 2.4 MB =
					// 80% of the 3 MB free-plan limit).
					warnBytes: z.number().int().positive().default(EDGE_WARN_BYTES),
					// gzipped worker.js size above which the build fails (default 10 MB,
					// the paid-plan limit; set 3 MB on the free plan).
					maxBytes: z.number().int().positive().default(EDGE_MAX_BYTES),
				})
				.default({
					assets: "inline",
					warnBytes: EDGE_WARN_BYTES,
					maxBytes: EDGE_MAX_BYTES,
				}),
		})
		.default({
			bun: { compile: false },
			edge: {
				assets: "inline",
				warnBytes: EDGE_WARN_BYTES,
				maxBytes: EDGE_MAX_BYTES,
			},
		}),
	// Generated agent-manifest target(s). Defaults to "CLAUDE.md" so the
	// manifest lands in the same file Claude already reads. The CLI splices
	// the manifest between fenced markers so any human-written content
	// (rules, notes) around the section is preserved across regenerations.
	// Use an array to write the same manifest to multiple files
	// (e.g. ["CLAUDE.md", "AGENTS.md"]).
	agentsMd: z
		.object({
			path: z
				.union([z.string(), z.array(z.string()).min(1)])
				.default("CLAUDE.md"),
		})
		.default({ path: "CLAUDE.md" }),
	// Whole-tree page hydration default. "off" keeps SSR-first / island-only
	// behavior; "pages" hydrates every route unless it exports `hydrate = false`.
	// `islandRuntime: "preact"` hydrates islands with preact/compat (an optional
	// peer) instead of React, for JS budgets below React's client size. SSR
	// stays React; whole-tree hydrated pages are rejected under it.
	render: z
		.object({
			hydrate: z.enum(["off", "pages"]).default("off"),
			islandRuntime: z.enum(["react", "preact"]).default("react"),
		})
		.strict()
		.default({ hydrate: "off", islandRuntime: "react" }),
	// Optional, no default: absent must behave exactly as today (conventions only).
	ui: UiConfigSchema.optional(),
	// Relative paths resolve against the project root (where the config lives).
	css: CssConfigSchema.optional(),
	// Per-task input/output declarations consumed by `sordo run` (the cache
	// layer). Absent ⇒ `sordo run <task>` falls back to per-task defaults.
	tasks: TasksConfigSchema.optional(),
});

export type SordoConfig = z.infer<typeof SordoConfigSchema>;
export type SordoConfigInput = z.input<typeof SordoConfigSchema>;
