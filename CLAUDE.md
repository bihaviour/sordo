# Project conventions

## What this project is

`sordo` (published as `@sordo/core`) is a Bun-native full-stack meta-framework. The runtime is Bun (not
Node), HTTP comes from `Bun.serve`, bundling from `Bun.build`, filesystem
discovery from `Bun.Glob`. UI is React 19 via `renderToReadableStream`. Build
targets are `bun` and `edge`.

This repo is a Bun workspace monorepo. The two main packages (plus `@sordo/deploy-cloudflare` and the deprecated shims, see "Package names"):

- [`packages/sordo`](packages/sordo/CLAUDE.md) — the framework itself (`@sordo/core`)
- [`packages/create-sordo`](packages/create-sordo/CLAUDE.md) — the official scaffolder (`@sordo/create`)

Read the package-level `CLAUDE.md` for the package you're touching. The notes
below apply to the whole repo.

## Lint / typecheck

- Formatter and linter: **Biome** (`biome.json` at repo root).
- Typecheck: `bun run typecheck` (`tsc --noEmit`, runs across all workspace packages).
- A `PostToolUse` hook (`.claude/hooks/biome-check.sh`) runs `biome check <file>` plus `tsc --noEmit` after every `Edit`/`Write`/`MultiEdit`. The turn is blocked until both pass — fix the reported issues before moving on.
- Aggregate check: `bun run check` (biome + tsc). Full gate: `bun run validate` (lint + typecheck + test + knip).

## Boy-scout mode

When you touch a file, leave it cleaner than you found it:

- **Fix every Biome diagnostic in any file you edit**, even ones unrelated to your task — warnings and errors alike. Don't whitelist or `// biome-ignore` your way out unless there is a real reason (note it in a one-line comment).
- If `tsc --noEmit` surfaces a TypeScript error in a file you touched, fix it before claiming the task done.
- Don't expand scope into untouched files just to clean them — boy-scout applies to files already in your diff.

## Releasing

npm publishing is **manual**. Merging to `main` never publishes.

1. Merge PRs that include a changeset (`bunx changeset`).
2. `version-pr.yml` opens/updates the "Version Packages" PR on every push to `main`; review and merge it.
3. Actions → **Release** → Run workflow on `main`. Tick `dry-run` first to preview (`npm publish --dry-run`, nothing is published). The run fails while changesets are still pending; only versions ahead of npm are published, so a no-op run is safe.

Publishing uses npm trusted publishing (OIDC) bound to `release.yml` — keep that filename. `scripts/check-release-tag.ts` still guards prereleases.

## Tooling

- Runtime: Bun. Use `bun` / `bunx` rather than `node` / `npx`.
- Tests: `bun test` (do not introduce Jest/Vitest).
- Don't add comments that just describe what the code does. Only note WHY when non-obvious.

## Architectural rules

- **Bun-native first.** Do not pull in `chokidar`, a Node `http` server, Webpack, or Vite. Prefer `Bun.serve`, `Bun.Glob`, `Bun.build`, `bun --hot` / `bun --watch`.
- **Standards at the boundary.** Handlers receive standard `Request` and return standard `Response`. The framework adds `SordoContext` (params, cookies, env, vars, `json/html/redirect`) — keep it thin.
- **Do expensive thinking at build time.** Route + island discovery happens during `build`; the production server bundle must not re-scan the filesystem at runtime. Tests assert this — don't regress it.
- **Adapters, not vendor lock-in.** Deployment targets (`bun`, `edge`) live in `src/adapters/`. Keep platform specifics out of the framework core.
- **AI features are optional.** `@anthropic-ai/sdk` is an optional peer dep — code under `src/ai/` must not be required to import or instantiate it at module load for non-AI users.
- **Single React copy.** `sordo dev` re-execs with `--preserve-symlinks` and prefers the user-project bin path, because linked installs can otherwise resolve a second React from the framework's `node_modules` and crash SSR hooks. The flag is skipped when the app's `react-dom` resolves into Bun's isolated store (`node_modules/.bun/`): real paths already give one copy there, and preserving symlinks would hide each package's store-sibling dependencies.

## Agent manifest (`CLAUDE.md` / `AGENTS.md`)

`sordo dev` and `sordo build` regenerate an inventory of routes,
islands, agents, tools, jobs, middleware, and env vars from the user's app.
By default the inventory is written to `CLAUDE.md`, fenced between
`<!-- sordo:manifest-start -->` … `<!-- sordo:manifest-end -->`. Anything
outside the markers is preserved across regenerations — so rules and notes
above the section survive. Users override the target via
`config.agentsMd.path` (string or `string[]`) in `sordo.config.ts`.

In this repo, the framework workspace's manifest lives in
[`packages/sordo/CLAUDE.md`](packages/sordo/CLAUDE.md), generated from
`tests/fixtures/ai-app`. CI fails on drift; regenerate with
`bun --filter @sordo/core generate:agents-md`.

## Package names

`packages/sordo` publishes as `@sordo/core` and `packages/create-sordo` as `@sordo/create`. `packages/sordo-compat` (`sordo`) and `packages/create-sordo-compat` (`create-sordo`) are deprecated re-export shims kept for a deprecation window. The first publish of each new name is manual (`npm publish --access public`) before its trusted-publisher entry can be added.
