# `@sordo/core` package conventions

This is the framework itself — the runtime, CLI, build pipeline, dev server,
renderer, router, middleware, and adapters. Most things you'd add to a
Bun-native full-stack framework live somewhere under `src/`.

Project-wide rules live in `../../CLAUDE.md`. Read those first. The notes
below are specific to working inside this package.

## Source layout

- `src/router/` — filesystem route scan + compile to Bun route patterns
- `src/render/` — React SSR (`renderToReadableStream`) + dev error overlay + island marker emission
- `src/client/` — browser hydration runtime: `islands.ts` hydrates `[data-island]` markers (on load, idle or visible), one generated entry per island, linked by `<Island>` itself (`render.islandRuntime: "preact"` aliases `react`/`react-dom` to `preact/compat` in the client bundle only, `src/build/client-runtime.ts`); `page.ts` boots whole-tree hydrated pages (`export const hydrate = true`) and drives client-side navigation (`Link` / `navigate`) from the `__sordo_bootstrap` payload (framework specs 28/29)
- `src/build/` — route + island scan, client/server entry generation, `Bun.build` pipeline. Hydrated pages get a generated per-route entry (`page-entry.ts`) bundled in the same split build as islands; `loader`/`serialize` are stripped from client bundles via `Bun.Transpiler` export elimination. `adapter.bun.compile` (production) runs `bun build --compile` against the generated server-entry SOURCE and embeds app/public + client chunks via `with { type: "file" }` / `Bun.embeddedFiles`; `--compile` with `--target edge` is a config-time error. An optional `css` config entry is built by `css.ts` into a hashed sheet under `client/`, recorded as `manifest.css` (the renderer links it), and inlined into the bun/edge server bundle via `inline-assets.macro.ts`. Bun inlines CSS `url()` assets as data URIs, so `extractDataUrls` writes fonts (and data URIs over 4 KB) back out as hashed files next to the sheet; Tailwind entries load `bun-plugin-tailwind` (optional peer) by dynamic import
- `src/middleware/` — composition, `SordoContext`. `request-id.ts` mints `ctx.requestId` (echoed as `X-Request-Id`, inbound junk ignored); the router finalizer folds in the cookie flush and dev-only `Server-Timing`
- `src/dev/` — `bun --hot` / `bun --watch` integration, HMR WebSocket, `setupDevClient` (bundles islands in dev and serves `/_sordo/client/*`)
- `src/server/` — `startServer` / `createServer` around `Bun.serve`
- `src/config/` — `defineConfig`, env + secrets loading, Zod schemas. `config.agentsMd.path` (string or string[]) picks where the manifest lands; default is `CLAUDE.md`
- `src/ai/` — optional agents / tools / jobs primitives (Anthropic SDK is an optional peer dep)
- `src/agents-md/` — manifest generator + `writeManifestToFile` (splices into a fenced section so rules around it survive regeneration)
- `src/plugin/` — plugin system
- `src/adapters/` — `bun` and `edge` runtime adapters

## Public entry points

Declared in `package.json#exports`:

`@sordo/core`, `@sordo/core/router`, `@sordo/core/render`, `@sordo/core/client`,
`@sordo/core/build`, `@sordo/core/dev`, `@sordo/core/config`, `@sordo/core/middleware`,
`@sordo/core/server`, `@sordo/core/ai`, `@sordo/core/agents-md`, `@sordo/core/plugin`.

CLI at `bin/sordo.ts` → `src/cli/index.ts` (`dev` / `build` / `start` / `run` / `deploy` / `secret` / `doctor` / `add` / `ui` / `view` / `update` / `upgrade` / `migrate`). `run` is the opt-in monorepo task orchestrator: `sordo run <task>` wraps each workspace `(package, task)` unit with a content-addressed output cache + affected detection (`src/cli/run.ts` + `src/cli/run/`, framework spec 27). Its cache is 100% Bun builtins (`Bun.CryptoHasher` sha256 key, `Bun.Glob`, `Bun.Archive` tarballs, `bun:sqlite` WAL index, `Bun.$` git, `Bun.spawn`); per-task `inputs`/`outputs`/`env`/`cache` come from a `tasks` block in `sordo.config.ts`. `sordo add <component>` stamps UI source (upstream shadcn/ui via `@shadcn/<name>`) into `app/components/ui/` (it also resolves local paths, https URLs, and `@ns/<name>` namespaced registries); `ui init` scaffolds tokens + helpers, `ui build` emits a fetchable registry, `view`/`update` preview-then-stamp, and `migrate` codemods radix imports / RTL logical props / the `sordo`→`@sordo/core` scope rename. See `src/cli/commands/` and `.claude/rules/ui-catalog.md`. `upgrade` bumps the project's `@sordo/core` dependency to the newest release on its channel (stable→`latest`, prerelease→its pre tag); the CLI also prints a cached, channel-aware "update available" banner on startup (`src/cli/update-check.ts`, opt out with `--no-update-check` / `NO_UPDATE_NOTIFIER`). `doctor` aggregates read-only project-hygiene checks (toolchain probes, `bun audit` / `bun outdated`, lockfile sync, config + biome validity, and monorepo single-React / catalog invariants) into one aligned report with a remedy per finding and a CI exit code (`src/cli/doctor.ts` + `src/cli/doctor/`, cli spec 20); Phase 1 is report-only — no `--fix`. Width-aware output utilities live in `src/cli/ansi.ts` (`Bun.stringWidth` / `stripANSI` / `wrapAnsi`).

## Dev mode wiring

`sordo dev` re-execs under `bun --hot --preserve-symlinks` and resolves the
re-exec entry through the user-project copy of the bin
(`<cwd>/node_modules/@sordo/core/bin/sordo.ts` when present). This keeps module
resolution rooted in the app even when `sordo` is linked from a workspace —
without it, two copies of React load and SSR hooks blow up.
Under Bun's isolated linker (the app's `react-dom` resolves into
`node_modules/.bun/`) the flag is dropped: there each package finds its
dependencies as store siblings, which preserved symlinks would hide.

Templates wire dev mode via `setupDevClient({ appDir })` from `@sordo/core/dev`:
it bundles islands in development through `buildClient` (the client half of
`build`: no server entry or server bundle, since dev SSR runs in-process — see
#100), mutates a `ClientManifest` the renderer
holds by reference, and returns a `BunRoutes` map for `/_sordo/client/*`.
Pages emit hydration markers only when wrapped in `<Island name=…>` — direct
island imports SSR fine but never hydrate.

## Tests

`bun test`. Snapshot-style assertions on the agent manifest live under
`tests/agents-md/`; the framework's checked-in `CLAUDE.md` manifest section
is regenerated by `scripts/generate-agents-md.ts` and CI fails on drift.

The manifest section below is auto-generated from
`tests/fixtures/ai-app/app`. Everything between the markers is regenerated
on every `sordo dev/build` (and by the script above); content outside the
markers is preserved.

<!-- sordo:manifest-start -->
> Generated by `sordo dev/build`. Edits inside the manifest markers are overwritten; content outside is preserved.

## Route map

| File | URL | Methods |
|---|---|---|
| tests/fixtures/ai-app/app/routes/_404.tsx | (not found) | * |
| tests/fixtures/ai-app/app/routes/api/rooms.ts | /api/rooms | GET, POST |
| tests/fixtures/ai-app/app/routes/index.tsx | / | GET |
| tests/fixtures/ai-app/app/routes/sitemap.xml.ts | /sitemap.xml | GET |

## Islands

_No islands._

## Agents

| Name | Model | Tools | Triggers |
|---|---|---|---|
| booking | claude-sonnet-4-6 | search | POST /api/booking/chat |
| concierge | claude-sonnet-4-6 |  |  |

## Tools

### `search`

Search hotel inventory.

Input schema:

```json
{
  "additionalProperties": false,
  "properties": {
    "city": {
      "type": "string"
    },
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    }
  },
  "required": [
    "city",
    "from",
    "to"
  ],
  "type": "object"
}
```

## Jobs

| Name | Schedule | TZ |
|---|---|---|
| refresh-inventory | */15 * * * * | Asia/Makassar |

## Middleware

Global middleware: `tests/fixtures/ai-app/app/middleware.ts`

Tracks request counts and attaches a marker for downstream handlers.

## Environment variables

_No declared env vars._
<!-- sordo:manifest-end -->
