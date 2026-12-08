# @sordo/deploy-cloudflare

## 1.2.1

## 1.2.0

## 1.1.1

## 1.1.0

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

- 29af70d: Edge target fixes (#101):

  - Inline binary assets are decoded once per isolate, not on every request (#117).
  - Inline assets are looked up by decoded pathname, so a name with `@`, `+` and the like is found however the client encodes it (#118).
  - CSS entry: a root-absolute `url("/…")` is left as written instead of failing the build, and an inlined font that carries a `#fragment` is extracted (#120).
  - External assets: the asset manifest moved from `worker-assets/manifest.json` (and `worker-assets/_sordo/manifest.json`), where it was publicly served, to `<outDir>/worker-assets-manifest.json` (#121). Upgrade `@sordo/deploy-cloudflare` together with `@sordo/core`: an older plugin generates a config without the assets directory.
  - The Cloudflare plugin warns when `compatibility_date` is older than `2025-08-15`, below which the Worker fails at startup (#122).

## 1.0.2

## 1.0.1

## 1.0.0

### Major Changes

- 7f48eb7: The framework now publishes as `@sordo/core` and the scaffolder as `@sordo/create`; `sordo` and `create-sordo` remain as thin re-export shims for a deprecation window. Imports change from `sordo/*` to `@sordo/core/*` (run `sordo migrate scope` to rewrite imports and `package.json`), and `sordo upgrade` now tracks `@sordo/core`. The `sordo` CLI binary keeps its name.

### Patch Changes

- b9a7257: edge: `sordo build --target edge` reports the inlined `public/` total and largest files, warns at `adapter.edge.warnBytes` and fails above `adapter.edge.maxBytes`, and prints the `worker.js` path last; docs state the `.sordo/worker.js` output path. deploy-cloudflare: `wranglerEnv` with a generated config now defines `env.<name>` (`<name>-<env>`) instead of deploying the unsuffixed Worker.

## 0.5.0

## 0.4.0

### Minor Changes

- b266211: New `@sordo/deploy-cloudflare` deploy plugin: `sordo deploy --target edge` runs `wrangler deploy` against the edge build, generating a minimal Wrangler config when the project has none. The README now documents the plugin and the manual Wrangler path (`.sordo/worker.js`, `bun run build`, external assets served under `/_sordo/assets/`), and the `sordo deploy` hint no longer calls the plugin unpublished.

### Patch Changes

- Updated dependencies [b266211]
- Updated dependencies [5ebcc79]
  - sordo@0.4.0
