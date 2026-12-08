<p align="center">
  <img src="./sordo-banner.png" alt="Bun + Sordo" />
</p>

# Bun + Sordo

Sordo is a Bun-native full-stack meta-framework with React for UI and `Bun.serve` for HTTP. It is intentionally built around Bun primitives — `Bun.serve`, `Bun.Glob`, `Bun.build`, `bun --hot` — rather than as a Node-era framework with a Bun adapter. The goal is a smaller, more legible architecture that treats Bun as the foundation instead of a faster place to run old assumptions.

## Quick start

```sh
bunx @sordo/create@latest my-app
cd my-app
bunx sordo dev
```

By default the scaffold includes a `CLAUDE.md` for Claude Code (rules +
auto-generated manifest fenced into a marked section). Pick a different
agent platform with `--agent`:

```sh
bunx @sordo/create@latest my-app --agent codex   # .codex/ + AGENTS.md
bunx @sordo/create@latest my-app --agent none    # no agent file
```

`--type frontend|backend|fullstack` and `--monorepo` change the project shape;
see the [scaffolder README](https://github.com/bihaviour/sordo/tree/main/packages/create-sordo).

## Manual setup

```sh
bun add @sordo/core react react-dom
```

```ts
import { setupDevClient } from "@sordo/core/dev"
import { createRenderer } from "@sordo/core/render"
import { createRouter } from "@sordo/core/router"
import { startServer } from "@sordo/core/server"

const appDir = import.meta.dir + "/app"
const devClient = await setupDevClient({ appDir })
const renderer = createRenderer({ manifest: devClient.manifest, dev: true })
const { routes, fallback } = await createRouter({ appDir, renderer })

startServer({
  routes: { ...devClient.routes, ...routes },
  fallback,
  dev: true,
})
```

Drop files into `app/routes/` for pages and API handlers, and into
`app/islands/` for components you want hydrated on the client. Wrap each
island use site in `<Island name="MyIsland">…</Island>` (from
`@sordo/core/render`) so the SSR markers are emitted and the client runtime
hydrates them. A page downloads only the islands it renders (React is a shared
chunk), and a page with none ships no JavaScript. `hydrate="idle"` or
`hydrate="visible"` on `<Island>` defers hydration; the default is on load.
For JS budgets below React's ~60 KB gz client runtime, `render.islandRuntime:
"preact"` (with `bun add preact`) hydrates islands with `preact/compat`
instead: about 8 KB gz for one small island. SSR stays React.

## Agent manifest

`sordo dev` / `sordo build` regenerate a route + island + agent +
tool + job + middleware + env inventory. It's spliced between
`<!-- sordo:manifest-start -->` … `<!-- sordo:manifest-end -->` so
rules and notes above the section are preserved across regenerations.
Default target is `CLAUDE.md`; override with `config.agentsMd.path`
(string or `string[]`) in `sordo.config.ts`.

## Whole-tree hydration and client navigation

A page that exports `hydrate = true` ships its whole component tree and
hydrates it as one root (or set `render.hydrate: "pages"` for every page).
Between hydrated pages, `Link` and `navigate` from `@sordo/core/client` change
page without a full reload:

```tsx
import { Link } from "@sordo/core/client";

export const hydrate = true;

export default function Home() {
	return <Link href="/about">About</Link>;
}
```

## Page head, status and headers

`meta` and `head` can use what the page loaded, and a loader can set the status
and headers of the page it feeds:

```tsx
import { type HeadArgs, pageData } from "@sordo/core/render";
import type { SordoContext } from "@sordo/core/middleware";

export async function loader(_req: Request, ctx: SordoContext) {
	const post = await findPost(ctx.params.slug);
	if (!post) return ctx.notFound();
	return pageData(post, {
		status: post.removed ? 410 : 200,
		headers: { "Cache-Control": "public, max-age=300" },
	});
}

export const meta = ({ data }: HeadArgs<Post>) => ({
	title: data.title,
	description: data.summary,
});

export const head = ({ url }: HeadArgs<Post>) => (
	<link rel="canonical" href={url.href} />
);
```

`head` and a function-form `meta` receive `{ data, params, url }`. Return plain
data from the loader when the defaults (`200`, HTML) are right.

## Agents and jobs

Agents (`app/agents/`), tools (`app/tools/`) and jobs (`app/jobs/`) work the same
under `sordo dev`, on `bun` and on edge. Install `@anthropic-ai/sdk` and set
`ANTHROPIC_API_KEY` (a Worker secret on edge). Agent `triggers` are routes:
`app/middleware.ts` runs on them, so gate them there.

See [Scheduled jobs](#scheduled-jobs) for when jobs run on each target.

## CLI

```sh
sordo dev               # bun --hot dev server (use --cold for bun --watch)
sordo build             # production bundle
sordo build --target edge
sordo start             # run the last bun-target build
sordo deploy            # build then dispatch to an installed deploy plugin
sordo secret list       # manage dev-time secrets in the OS keychain
sordo doctor            # toolchain, dependency, config and workspace checks
sordo run build         # monorepo task runner with an output cache
sordo upgrade           # move @sordo/core to the newest release
```

`sordo <command> --help` lists a command's flags.

`sordo build --target edge` writes the Worker to `.sordo/worker.js` (the
`outDir`, default `./.sordo`; override with `--out`) and prints that path as its
last line. Point wrangler's `main` at it (see the `wrangler.jsonc` below).

Client chunks, CSS and `public/` files are inlined into `worker.js` by
default. Set `adapter: { edge: { assets: "external" } }` to write them (and
`public/`) to `.sordo/worker-assets/` instead — URL paths mirror the directory,
with a `_headers` file — and upload that directory as Workers static assets.
The list of files with their hashes and sizes is written next to it, to
`.sordo/worker-assets-manifest.json`, so it is not published. The build reports the inlined `public/` total and its
largest files, warns when the gzipped `worker.js` reaches
`adapter.edge.warnBytes` (default 2.4 MB, 80% of the 3 MB free-plan limit) and
fails above `adapter.edge.maxBytes` (default 10 MB, the paid-plan limit; set
`3 * 1024 * 1024` on the free plan).

### Deploying to Cloudflare Workers

Install the deploy plugin and let `sordo deploy` build and ship the Worker:

```sh
bun add -d @sordo/deploy-cloudflare
```

```ts
// sordo.config.ts
import { defineConfig } from "@sordo/core/config";
import { cloudflare } from "@sordo/deploy-cloudflare";

export default defineConfig({
	target: "edge",
	plugins: [cloudflare({ name: "my-site" })],
});
```

```sh
bunx wrangler login
bun run build           # runs `sordo build`
sordo deploy --target edge
```

With no `wrangler.jsonc`/`wrangler.toml` in the project the plugin generates
`.sordo/wrangler.generated.jsonc`; add your own to control bindings, routes or
vars. See the plugin README for options (`wranglerEnv`, `dryRun`, `args`).

#### Manual path (no plugin)

Sordo emits no `wrangler.jsonc` — you own it. `sordo build --target edge` writes
`.sordo/worker.js` (default `outDir` is `./.sordo`, not `dist/`). Scaffolded
apps compile Tailwind CSS through the `css` entry in `sordo.config.ts`, so
`bun run build` and `sordo build` are equivalent.

```sh
bun run build
bunx wrangler deploy          # reads wrangler.jsonc
```

```jsonc
// wrangler.jsonc
{
  "name": "my-site",
  "main": ".sordo/worker.js",
  "compatibility_date": "2026-01-01", // 2025-08-15 or later
  "services": [{ "binding": "CMS", "service": "my-cms-worker" }]
  // only with adapter.edge.assets: "external":
  // "assets": { "directory": ".sordo/worker-assets" }
}
```

The Worker needs a `compatibility_date` of `2025-08-15` or later (React 19's
server build needs `MessageChannel`); on an older date it fails at startup with
`MessageChannel is not defined`.

Secrets: `bunx wrangler secret put NAME`. Handlers read them as `ctx.env.NAME`
and read bindings (service, KV, R2, D1) from `ctx.bindings`; `ctx.waitUntil(p)`
extends the request. Type bindings by augmenting the interface:

```ts
declare module "@sordo/core/middleware" {
  interface SordoBindings {
    CMS: { fetch: typeof fetch };
  }
}
```

By default `worker.js` is self-contained (client chunks and CSS are inlined), so
`main` is the only file Wrangler needs. Files from `app/public/` are inlined
too and served at `/<name>` (and `/_sordo/assets/<name>`), with
`must-revalidate` caching since their names are not content-hashed; they count
toward the worker's size, so keep large files out of `public/`. With
`adapter.edge.assets: "external"` also set `assets.directory`, and the same
files are served from there instead. Only `config.env.public` values are
inlined at build; secrets never are.

UI components (upstream shadcn/ui, local paths, or registries):

```sh
sordo ui init           # scaffold tokens + _internal helpers (once)
sordo add @shadcn/button # stamp components into app/components/ui/
sordo view @shadcn/button # print a component's source before stamping
sordo add --diff @shadcn/button # compare your copy with the source
sordo update --all      # re-stamp catalog components after showing the diff
sordo migrate radix     # codemod to the unified radix-ui import (also: rtl, scope)
sordo ui build --out dist/registry # emit a registry.json (for registry authors)
```

## Scheduled jobs

Each file in `app/jobs/` declares a cron job with `defineJob` from `@sordo/core/ai`:

```ts
export default defineJob({
	name: "nightly-report",
	schedule: "0 2 * * *",
	tz: "Asia/Makassar",
	handler: async (ctx) => {},
});
```

On the `bun` target the server runs jobs in process, and `schedule` is read in `tz` whatever the server's own time zone is. `tz` is required and must be an IANA name (or `"UTC"`).

- Jobs need **Bun >=1.3.12**. On an older Bun the server still boots and logs which jobs will not run.
- Across a daylight-saving jump, a fixed time that is skipped runs once right after the jump, and a repeated one runs only the first time. Schedules with `*` in the minute or hour field follow the wall clock.
- A run that is still going delays the next one; missed minutes are not replayed.

`sordo dev` does not schedule jobs.

On edge the Worker exports a `scheduled` handler that runs the jobs whose
`schedule` equals the cron trigger that fired. `@sordo/deploy-cloudflare` emits
those triggers; elsewhere, add them to your platform's config. The platform
decides the time zone there (Cloudflare uses UTC), so `tz` is not applied.

## What's in the box

- Filesystem routing compiled to Bun route patterns
- React server rendering via `renderToReadableStream`
- Client islands with on-demand hydration
- HMR over a small WebSocket layer
- Build pipeline that inlines route + island manifests for portable Bun / edge output
- Single-file `--compile` binaries (`adapter.bun.compile`) with app/public + client chunks embedded via `Bun.embeddedFiles` — no `dist/` sidecar to ship
- Per-request correlation IDs on `ctx.requestId`, echoed as `X-Request-Id`; dev responses also carry `Server-Timing: total;dur=<ms>`
- Middleware composition, typed context, config + secrets loading
- Optional AI primitives (agents, tools, jobs) and agent-manifest generation (default `CLAUDE.md`, configurable)
- Plugin system

## Background

Read the longer write-up: [_Bun, Patties, and Fries: A Complete Meal for the Bun-Native Web Stack_](https://medium.com/bihaviour/bun-patties-and-fries-a-complete-meal-for-the-bun-native-web-stack-01bcf977f564).
