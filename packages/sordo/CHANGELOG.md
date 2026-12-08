# sordo

## 1.2.1

### Patch Changes

- 1873ef2: `sordo dev` now exits non-zero when `app/server.ts` is missing, has no default export, or throws while starting, instead of serving a stub that answered `/` with 200 or hanging. Once the app has started, a broken entry is logged and the session waits for the fix.
- e583ca1: `<Island hydrate="visible">` now hydrates: the runtime observes the island's rendered children instead of its `display: contents` marker, which has no box and never reported as intersecting (#160).

## 1.2.0

### Minor Changes

- 9a8c632: Islands are bundled one entry each, with React in a shared chunk, and a page
  links only the islands it renders: a page with none ships no JavaScript.
  `<Island>` takes `hydrate="idle" | "visible"` to defer hydration.

  `build()` now reports `clientManifest.entry` as `null`; use
  `clientManifest.islands`. A hand-written `data-island` marker without
  `<Island>` is no longer hydrated.

- 1db847e: `render.islandRuntime: "preact"` hydrates islands with `preact/compat` instead
  of React, for JS budgets below React's client size. Islands keep importing
  `react`; only the client bundle is aliased, and SSR stays React. A page with
  one small island ships about 8 KB gz instead of about 60 KB. `preact` is an
  optional peer dependency. The build fails on whole-tree hydrated pages and on
  React 19 APIs `preact/compat` lacks (`useActionState`, `useOptimistic`,
  `cache`, `Activity`).

## 1.1.1

### Patch Changes

- 7d4847e: Agents with the real Anthropic SDK (#149):

  - A tool round trip sends the model's `thinking` blocks back with the tool result. They were dropped, and current models think by default.
  - The default `maxTokens` is 16000, up from 1024, which thinking could use up before any answer.
  - The optional peer range is `@anthropic-ai/sdk >=0.30.0 <2`. It allowed only 0.30.x.

## 1.1.0

### Upgrading from 1.0.x

This minor release changes behaviour you may rely on:

- Unknown CLI flags now exit 2. Remove any flag the CLI used to ignore from scripts.
- `app/middleware.ts` and plugin middleware now run on agent trigger routes. Auth or CSRF checks on every `POST` apply to them.
- A public file at the same path as a route now fails the build.
- `ctx.cookies` is now separate from Bun's `req.cookies`.
- Cron jobs on `bun` fire in their declared `tz`. A `schedule` written in UTC to compensate needs `tz: "UTC"`.
- Upgrade `@sordo/deploy-cloudflare` together with `@sordo/core`.

### Minor Changes

- 591d16c: Page API and AI features (#101).

  Pages (#125):

  - `head` receives `{ data, params, url }`, and `meta` may be a function of the same.
  - A loader can return `pageData(data, { status, headers })` to set the page's status and headers.
  - Client navigation takes the title from loader-driven `meta` or `head`.

  Agents, tools and jobs:

  - Agent triggers work under `sordo dev` (#124).
  - **Behaviour change:** `app/middleware.ts` and plugin middleware now run on agent trigger routes. Middleware that requires auth or a CSRF token on every `POST` now applies to them.
  - A missing API key or SDK answers `500` with the reason instead of resetting the connection (#124). `agent.run()` rejects in that case.
  - The Anthropic SDK is loaded with `import()`, so it loads in built servers and on edge, and edge reads `ANTHROPIC_API_KEY` from the Worker env (#123).
  - The edge Worker exports a `scheduled` handler for jobs, `@sordo/deploy-cloudflare` emits their cron triggers, and an edge build with jobs but no plugin to schedule them warns (#123).

### Patch Changes

- b945913: Readiness fixes for the production `bun` target (#101):

  - `app/public/` files are served by `sordo start`, `--compile` binaries and `sordo dev` at the site root, with `/_sordo/assets/<name>` kept as an alias; the inline edge Worker serves them at the root too (#106). **A public file at the same path as a route now fails the build on every target.**
  - React's production build is bundled whatever the building shell's `NODE_ENV` is, including in `--compile` binaries (#107).
  - String and Blob responses keep their content type, and the built-in 404 and 405 are `text/plain` (#108).
  - `[...name]` routes receive `params.name`, with `params["*"]` as an alias (#109).
  - Each `ctx.cookies` change emits one `Set-Cookie` header (#110). `ctx.cookies` is now separate from Bun's `req.cookies`.

- acd33f2: CLI and scaffolder fixes from the 1.0.1 readiness audit.

  - Every command takes `--help` without running, and unknown flags exit 2. Scripts that passed a flag the CLI used to ignore now fail. (#126)
  - `sordo dev` and `sordo start` print one line and exit when the port is taken. (#133)
  - `sordo doctor` works in a monorepo app, and names the apps when run at the workspace root. (#130)
  - The agent manifest only replaces markers that are alone on their line. (#128)
  - `sordo view` accepts the same sources as `sordo add --view`.
  - `@sordo/create` rejects unknown flags and values (#131), no longer offers deploy plugins that do not exist (#127), writes a well-formed README (#129), and fixes the monorepo root bin and container build (#132). New apps use TypeScript 7 and tailwind-merge 3.
  - Docs match the current CLI and package names. (#134)

- e8fb055: Cron jobs on the `bun` target now fire in their declared `tz`. It was ignored, so schedules ran in UTC on Bun 1.3.x and in the server's zone on Bun 1.4. If you wrote a `schedule` in UTC to compensate, set that job's `tz` to `"UTC"`.

  - An unknown `tz` now fails at boot.
  - On Bun older than 1.3.12, which has no in-process `Bun.cron`, the server logs which jobs will not run instead of skipping them silently.

- 8a923a0: Readiness fixes for a deployed site (#101):

  - HEAD answers like GET, with no body, on both targets (#112).
  - Loader, render and handler errors are logged once to stderr with the request id; the client gets a plain-text 500 (#115). A `_404` page that throws stays a 500.
  - Nothing escapes the edge Worker's `fetch`; a malformed percent-escape in the path answers 400 (#116).
  - `env.public` is inlined into the server and client bundles, and readable from `ctx.env` on edge; `env.required` is checked when the built server boots (bun) or on the Worker's first request (edge) (#119).
  - Production mode comes from the build, not the runtime `NODE_ENV`: no `Server-Timing` in production on Workers with `nodejs_compat`, and a bundle started without `NODE_ENV` no longer serves Bun's development error page (#111). `createRouter` takes a `dev` option, defaulting to the renderer's.

- 29af70d: Edge target fixes (#101):

  - Inline binary assets are decoded once per isolate, not on every request (#117).
  - Inline assets are looked up by decoded pathname, so a name with `@`, `+` and the like is found however the client encodes it (#118).
  - CSS entry: a root-absolute `url("/…")` is left as written instead of failing the build, and an inlined font that carries a `#fragment` is extracted (#120).
  - External assets: the asset manifest moved from `worker-assets/manifest.json` (and `worker-assets/_sordo/manifest.json`), where it was publicly served, to `<outDir>/worker-assets-manifest.json` (#121). Upgrade `@sordo/deploy-cloudflare` together with `@sordo/core`: an older plugin generates a config without the assets directory.
  - The Cloudflare plugin warns when `compatibility_date` is older than `2025-08-15`, below which the Worker fails at startup (#122).

- d6f7458: Routing behaves the same on the `bun` and `edge` targets:

  - A `GET` or `HEAD` with a trailing or duplicate slash answers `308` to the canonical path, query string preserved; other methods answer `404`. (#113)
  - A known path with the wrong method answers `405` with an `Allow` header, through middleware, so middleware can answer a CORS preflight. A route no longer hands a missing method to a less specific route on `bun`. (#114)
  - A `[...name]` route also answers its bare prefix on `bun`, as it already did on `edge`.

## 1.0.2

### Patch Changes

- a5aba21: dev: `setupDevClient` now builds only the client half (islands, hydrated pages, CSS) through the new `buildClient` export from `@sordo/core/build`, instead of the full `build()`. Dev SSR runs in-process and never used the server bundle, and bundling that server entry inside the `bun --hot` child is what made `sordo dev` fail under Bun's isolated linker with `Unseekable reading file: …/react/index.js` (#100). Dev boots faster and no longer writes `sordo-gen/server-entry.ts` or `.sordo/server`.

## 1.0.1

### Patch Changes

- abb1c32: Fixes from the phase 9 spike:

  - The edge bundle defines `process.env.NODE_ENV`, so `worker.js` ships React's production server renderer and app code can tell it is in production (#93). The bun target still reads it at runtime.
  - The `css` build emits `url()` fonts, and other assets over 4 KB, as content-hashed files next to the sheet instead of base64 `data:` URIs (#94).
  - `sordo dev` works under Bun's isolated installs: it no longer passes `--preserve-symlinks` when the app's `react-dom` resolves from the `node_modules/.bun` store (#95).
  - `adapter.edge.assets: "external"` lays `public/` out at the root of `worker-assets` (`/favicon.ico`, `/.well-known/*`), keeping the `/_sordo/assets/` copy. The build fails when a root-mounted file would shadow a route. `public/.well-known/` is now included; other dotfiles stay unpublished (#96).
  - The agent manifest lists `app/middleware.ts`, the `_404.tsx` page, and the exported methods of API and content handlers (#97). `CollectedData.middlewareDocComment` is deprecated in favour of `middleware.docComment`; the new fields are optional, so 1.0.x-shaped data still renders.

## 1.0.0

### Major Changes

- 7f48eb7: The framework now publishes as `@sordo/core` and the scaffolder as `@sordo/create`; `sordo` and `create-sordo` remain as thin re-export shims for a deprecation window. Imports change from `sordo/*` to `@sordo/core/*` (run `sordo migrate scope` to rewrite imports and `package.json`), and `sordo upgrade` now tracks `@sordo/core`. The `sordo` CLI binary keeps its name.

### Patch Changes

- b9a7257: edge: `sordo build --target edge` reports the inlined `public/` total and largest files, warns at `adapter.edge.warnBytes` and fails above `adapter.edge.maxBytes`, and prints the `worker.js` path last; docs state the `.sordo/worker.js` output path. deploy-cloudflare: `wranglerEnv` with a generated config now defines `env.<name>` (`<name>-<env>`) instead of deploying the unsuffixed Worker.

## 0.5.0

### Minor Changes

- 9d53d86: Routing: handler files with a content extension (`sitemap.xml.ts`, `robots.txt.ts`, `llms.txt.ts`) now work anywhere under `app/routes/`, and `app/routes/_404.tsx` renders a custom 404 page (status 404) for unknown paths. Handlers can call `ctx.notFound()` to respond with it.

### Patch Changes

- 5a49288: Fix the gaps found verifying the Cloudflare recipe. The UI starter now installs `tailwindcss`, and `--deploy cloudflare` on edge adds `@sordo/deploy-cloudflare` plus a `plugins` entry to `sordo.config.ts`. Edge builds in the default inline mode now serve `public/` files at `/_sordo/assets/<name>`. Build failures report the bundler's logs instead of a bare "Bundle failed", and a css build that cannot resolve a package names it. The generated edge `fetch` is typed so it passes a strict tsconfig. The README augments `SordoBindings` through `sordo/middleware` and no longer claims the scaffold's `build` script generates CSS.

## 0.4.0

### Minor Changes

- 5ebcc79: Edge: expose Worker bindings and `waitUntil` on `SordoContext` (`ctx.bindings`, typed via the augmentable `SordoBindings`), merge Worker string vars into `ctx.env`, and add `adapter.edge.assets: "external"` to emit client assets to `worker-assets/` instead of inlining them. `sordo build` warns when `worker.js` nears Cloudflare's size limit.

  Document the manual Cloudflare Workers deploy recipe (`wrangler deploy` against `worker.js`) in the README, and note in the `sordo deploy` hint that `@sordo/deploy-cloudflare` is not yet published.

### Patch Changes

- b266211: New `@sordo/deploy-cloudflare` deploy plugin: `sordo deploy --target edge` runs `wrangler deploy` against the edge build, generating a minimal Wrangler config when the project has none. The README now documents the plugin and the manual Wrangler path (`.sordo/worker.js`, `bun run build`, external assets served under `/_sordo/assets/`), and the `sordo deploy` hint no longer calls the plugin unpublished.

## 0.3.0

### Minor Changes

- 0f36821: Add an optional `css` build entry. Set `css: "app/styles/app.css"` (or `{ entry, tailwind }`) in `sordo.config.ts` and `sordo build` / the dev client compile it with `Bun.build` into a content-hashed sheet under `/_sordo/client/`, record it as `manifest.css`, and link it from every rendered page. The bun and edge servers serve the sheet from the bundle. Entries that `@import "tailwindcss"` load `bun-plugin-tailwind` (an optional peer dependency: `bun add -D bun-plugin-tailwind`). Apps without the option build exactly as before.

### Patch Changes

- 62a3969: Production servers now serve the app's client code. A non-compiled `bun` build and the `edge` worker serve every `/_sordo/client/*` output (island and page chunks, the CSS sheet and its assets) from bytes inlined at build time, so islands and hydrated pages hydrate in production. Before, only `--compile` builds served them, and every other build returned 404. Adds `sordo start`, which runs the last build's server (the compiled binary when there is one) and accepts `--port` / `--out`; scaffolded apps' `bun run start` already calls it. The built bun server now honours `PORT`.

## 0.2.0

### Minor Changes

- c5c1020: Remove the `patties-ui` package and its built-in 60-component catalog. `sordo add` now takes upstream shadcn/ui (`@shadcn/<name>`), local paths, URLs, and `ui.registries`; `sordo add <name>` for a non-catalog name points at `@shadcn/<name>`. The registry schema, `_internal` helpers, tokens, and theme presets now ship inside `sordo`, so `bun add -D patties-ui` is no longer needed. Scaffolded apps no longer depend on `patties-ui`.
- a50617f: `sordo add @shadcn/<name>` stamps upstream shadcn/ui verbatim: registry items are mapped onto the existing add pipeline (import alias rewrite, transitive registry deps, pinned peer deps, `cssVars` token merge, schema validation, HTTPS-only, never installs). `sordo ui init --shadcn` wires the `@/*` alias and `app/lib/utils.ts`. The registry `ComponentFileSchema` gains an optional `root` (`components` | `app`) for files stamped into `app/{components,hooks,lib}`; the stamper refuses any other app-dir destination.
- a50617f: Add opt-in whole-tree page hydration (`export const hydrate = true`, or `render: { hydrate: "pages" }`): the page's whole React tree hydrates as one root from a `__sordo_bootstrap` payload, so function props and shared context work. Pages can export `loader(req, ctx)` (plus optional `serialize`/`deserialize`); server-only exports are stripped from client bundles. Adds client-side navigation between hydrated pages (`Link`, `navigate`, `prefetch` from `sordo/client`), per-route client-bytes reporting in `sordo build`, and a `sordo doctor` check for pages mixing `<Island>` with `hydrate`. Client bundles now define `NODE_ENV`, so production builds ship React's production build. Routes without `hydrate` are unchanged.

### Patch Changes

- 36541a8: `sordo dev` no longer misses a newly added or deleted route when the file watcher drops its event; the app tree is also rescanned every second, so the server restarts within about a second instead of serving a stale route table.
- 089cb1a: Fix the `edge` target crashing every request with `Bun is not defined` / `process is not defined` on workerd. Cookies fall back to a small built-in jar when `Bun.CookieMap` is absent, and env / cwd / semver lookups no longer assume `Bun` or `process` exist.

## 0.1.0

### Minor Changes

- 748b2d7: Add `sordo run <task>`: a Bun-native task runner with a content-addressed
  output cache and affected detection for workspace monorepos.

  `sordo run` wraps each `(package, task)` unit with a cache built entirely on
  Bun builtins (`Bun.CryptoHasher`, `Bun.Glob`, `Bun.Archive`, `bun:sqlite`,
  `Bun.$`, `Bun.spawn`) — no Turborepo/Nx. It walks the workspace in topological
  order, computes a conservative nine-component sha256 cache key per task, and on a
  hit restores the task's declared outputs and replays its log instead of
  re-running. A leaf change rebuilds exactly it and its transitive dependents;
  everything else restores from cache.

  Declare per-task `inputs` / `outputs` / `env` / `cache` in a `tasks` block in
  `sordo.config.ts`. Flags: `--filter`, `--affected --since <ref>`, `--no-cache`,
  `--force`, and `--dry-run` (which explains every hit/miss and why a key changed).
  `sordo dev` / `build` are unchanged. Remote caching (`--remote`) is reserved
  for a later release.

- b893f36: Add `sordo doctor`: a read-only project hygiene report. Runs and contextualizes `bun audit` / `bun outdated`, adds sordo-specific checks (config validity, single-React invariant in monorepos), and prints one aligned report with a concrete remedy per finding. Composed from Bun builtins (`Bun.which`, `Bun.$`, `Bun.stringWidth`/`stripANSI`/`wrapAnsi`). Exit codes: 0 pass / 1 fail / 2 cannot-run.

### Patch Changes

- ffa0b2b: Add an "update available" banner and a `sordo upgrade` command.

  The CLI now prints a cached, channel-aware banner on startup when a newer
  `sordo` is published, and `sordo upgrade` bumps the project's dependency to
  the newest release on its channel (`bun add sordo@<latest|next|…>`). The
  banner reads from a local cache and refreshes in the background, so it never
  blocks the CLI; opt out with `--no-update-check` or `NO_UPDATE_NOTIFIER`.

- ffa0b2b: Make dev-server bin + React resolution workspace-aware so Bun-workspace monorepos (hoisted root `node_modules`) load a single copy of React and don't crash SSR with "Invalid hook call". Flat-app resolution is unchanged.
- a99d1bf: Make `patties-ui` truly optional at the CLI: the `add` / `ui` / `view` /
  `update` catalog commands (the only modules that import `patties-ui`) are now
  lazy-loaded in the command dispatcher, so `sordo dev` / `build` / `deploy` /
  `secret` no longer fail with "Cannot find module 'patties-ui/schema'" in
  projects that don't depend on the UI catalog (e.g. backend or `--no-ui`
  projects scaffolded by create-sordo).

## 0.0.12-next.0

### Patch Changes

- ffa0b2b: Add an "update available" banner and a `sordo upgrade` command.

  The CLI now prints a cached, channel-aware banner on startup when a newer
  `sordo` is published, and `sordo upgrade` bumps the project's dependency to
  the newest release on its channel (`bun add sordo@<latest|next|…>`). The
  banner reads from a local cache and refreshes in the background, so it never
  blocks the CLI; opt out with `--no-update-check` or `NO_UPDATE_NOTIFIER`.

- ffa0b2b: Make dev-server bin + React resolution workspace-aware so Bun-workspace monorepos (hoisted root `node_modules`) load a single copy of React and don't crash SSR with "Invalid hook call". Flat-app resolution is unchanged.
- a99d1bf: Make `patties-ui` truly optional at the CLI: the `add` / `ui` / `view` /
  `update` catalog commands (the only modules that import `patties-ui`) are now
  lazy-loaded in the command dispatcher, so `sordo dev` / `build` / `deploy` /
  `secret` no longer fail with "Cannot find module 'patties-ui/schema'" in
  projects that don't depend on the UI catalog (e.g. backend or `--no-ui`
  projects scaffolded by create-sordo).

## 0.0.8

### Patch Changes

- 67ab8ce: Internal: move framework source from the repo root into
  `packages/sordo/` so the framework participates in changesets-managed
  releases. The repo root is now a private workspace shell; both
  `sordo` and `create-sordo` live under `packages/*` and are
  discovered uniformly by changesets and `bun --filter`.

  No public API changes. The published tarball still ships `src/`,
  `bin/`, `AGENTS.md`, `README.md`, and `CHANGELOG.md` at the same
  relative paths inside the package.

## 0.0.3

### Patch Changes

- Ship phase 4: plugin system (`sordo/plugin` subpath). Adds `definePlugin`, `PluginServer.route`/`use`, `Bun.semver`-based compat checks, and hooks for build, dev, agents-md, and jobs.

## 0.0.1

### Patch Changes

- Initial release.
