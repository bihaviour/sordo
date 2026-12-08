# create-sordo

## 1.2.1

## 1.2.0

### Patch Changes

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

## 1.1.0

### Patch Changes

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

- acd33f2: CLI and scaffolder fixes from the 1.0.1 readiness audit.

  - Every command takes `--help` without running, and unknown flags exit 2. Scripts that passed a flag the CLI used to ignore now fail. (#126)
  - `sordo dev` and `sordo start` print one line and exit when the port is taken. (#133)
  - `sordo doctor` works in a monorepo app, and names the apps when run at the workspace root. (#130)
  - The agent manifest only replaces markers that are alone on their line. (#128)
  - `sordo view` accepts the same sources as `sordo add --view`.
  - `@sordo/create` rejects unknown flags and values (#131), no longer offers deploy plugins that do not exist (#127), writes a well-formed README (#129), and fixes the monorepo root bin and container build (#132). New apps use TypeScript 7 and tailwind-merge 3.
  - Docs match the current CLI and package names. (#134)

## 1.0.2

## 1.0.1

## 1.0.0

### Major Changes

- 7f48eb7: The framework now publishes as `@sordo/core` and the scaffolder as `@sordo/create`; `sordo` and `create-sordo` remain as thin re-export shims for a deprecation window. Imports change from `sordo/*` to `@sordo/core/*` (run `sordo migrate scope` to rewrite imports and `package.json`), and `sordo upgrade` now tracks `@sordo/core`. The `sordo` CLI binary keeps its name.

## 0.5.0

### Patch Changes

- 5a49288: Fix the gaps found verifying the Cloudflare recipe. The UI starter now installs `tailwindcss`, and `--deploy cloudflare` on edge adds `@sordo/deploy-cloudflare` plus a `plugins` entry to `sordo.config.ts`. Edge builds in the default inline mode now serve `public/` files at `/_sordo/assets/<name>`. Build failures report the bundler's logs instead of a bare "Bundle failed", and a css build that cannot resolve a package names it. The generated edge `fetch` is typed so it passes a strict tsconfig. The README augments `SordoBindings` through `sordo/middleware` and no longer claims the scaffold's `build` script generates CSS.

## 0.4.0

### Minor Changes

- 10e162a: UI starters use sordo's `css` build entry: the generated `sordo.config.ts` sets `css: "app/styles/app.css"` and `bun-plugin-tailwind` replaces `@tailwindcss/cli`. The `css` / `css:watch` scripts, `app.generated.css`, `css.d.ts`, the `/api/styles` route and `_head.tsx` (plus the `head` re-exports) are gone.

## 0.3.0

### Patch Changes

- c9b3d98: New apps pin `sordo@^0.3.0`, so they get the optional `css` build entry and a production server that serves client chunks (`bun run start`). `create-sordo` now releases in lockstep with `sordo`, so the version it pins always matches the latest `sordo`.

## 0.1.0

### Minor Changes

- 37f5e14: Add `--ui shadcn`: upstream shadcn/ui components on a whole-tree hydrated demo page. Scaffolded apps now pin `sordo` to the release create-sordo shipped with (`^<version>`) and `bun-types` to `^1.3.0` instead of `latest`.
- c5c1020: Remove the `patties-ui` package and its built-in 60-component catalog. `sordo add` now takes upstream shadcn/ui (`@shadcn/<name>`), local paths, URLs, and `ui.registries`; `sordo add <name>` for a non-catalog name points at `@shadcn/<name>`. The registry schema, `_internal` helpers, tokens, and theme presets now ship inside `sordo`, so `bun add -D patties-ui` is no longer needed. Scaffolded apps no longer depend on `patties-ui`.

## 0.0.13

### Patch Changes

- c606a1f: Fix scaffold UX gaps surfaced by dogfooding the UI + `/sordo-init` flow:

  - **Wire Tailwind for UI projects.** A `--ui` scaffold previously rendered
    unstyled — `app/styles/app.css` was written but never compiled or linked. Now
    the scaffolder ships a `css` script (`@tailwindcss/cli`, run by `dev`/`build`),
    a `app/routes/api/styles.ts` route that serves the compiled sheet, and a shared
    `app/components/_head.tsx` each page re-exports so styles load in dev and the
    compiled binary alike. The generated CSS is gitignored.
  - **Typecheck cleanly out of the box.** A fresh app failed `tsc --noEmit`: the
    `tsconfig` lacked `allowImportingTsExtensions`/`noEmit` (every `.ts`/`.tsx`
    extension import errored TS5097), and templates used the global `JSX.Element`
    namespace that React 19 removed (TS2503). Both fixed, plus a `typecheck` script
    and a `css` module type for the stylesheet import.
  - **`/sordo-init` starts clean.** The command now removes the placeholder
    TodoApp demo before scaffolding the first real feature, and carries the stable
    framework constraints (pages get only `ctx.params`; `.ts` routes live under
    `api/`; middleware gates pages; styling is opt-in per page) so the agent
    doesn't re-derive them from source. The `/sordo` recipes encode the same.
  - **Ignore build output.** `sordo-gen` (written at build time) is now in the
    default gitignore.

## 0.0.12

### Patch Changes

- a99d1bf: Redesign the scaffolder prompt flow (cli specs 18 + 19): coding agent moves
  earlier; a new **project type** (frontend / backend / fullstack) drives gated
  sub-prompts for **Patties UI** and **monorepo** and the deploy-target option
  set. Adds `--type`, `--ui`/`--no-ui`, `--monorepo`/`--no-monorepo`, `--theme`,
  and a `container` target (emits a `Dockerfile`). When Patties UI is chosen, a
  vendored starter set (button/card/input/label + tokens) is stamped so the demo
  renders with real components. Claude / Codex projects now ship the `/sordo`
  skill + `/sordo-init` command (Codex: a `sordo-patterns` rule), generated
  from one source so they can't drift, and the next-steps output hands off to
  `claude --permission-mode plan "/sordo-init"`. Stays zero-dependency.

## 0.0.12-next.0

### Patch Changes

- a99d1bf: Redesign the scaffolder prompt flow (cli specs 18 + 19): coding agent moves
  earlier; a new **project type** (frontend / backend / fullstack) drives gated
  sub-prompts for **Patties UI** and **monorepo** and the deploy-target option
  set. Adds `--type`, `--ui`/`--no-ui`, `--monorepo`/`--no-monorepo`, `--theme`,
  and a `container` target (emits a `Dockerfile`). When Patties UI is chosen, a
  vendored starter set (button/card/input/label + tokens) is stamped so the demo
  renders with real components. Claude / Codex projects now ship the `/sordo`
  skill + `/sordo-init` command (Codex: a `sordo-patterns` rule), generated
  from one source so they can't drift, and the next-steps output hands off to
  `claude --permission-mode plan "/sordo-init"`. Stays zero-dependency.

## 0.0.8

### Patch Changes

- 3b3f80d: Scaffolder DX overhaul (specs 09 + 10).

  - **Tool probes** — fail fast with a clear message when `bun` is missing
    from PATH; skip-and-warn when `git` is missing instead of silently
    swallowing failures.
  - **Interactive prompts** — when stdin is a TTY and flags were not passed,
    prompt for project name, target, deploy, and agent. Add `--yes` / `-y`
    to accept all defaults non-interactively.
  - **`--agent` alias** — the spec-05 `--agent claude-code` form is kept as
    a backwards-compatible alias for `--template claude`.
  - **Expanded agent overlays** — `_claude` now ships
    `.claude/settings.json` (with `bun`/`bunx`/`sordo` permissions and a
    Biome PostToolUse hook), `.claude/hooks/biome-check.sh` (no-ops when
    Biome is not installed), and empty `.claude/agents/` /
    `.claude/commands/` directories with README pointers. `_codex` now
    ships a `.codex/README.md`.
  - **Templated README** — `templates/default/README-template.md` is now a
    real onboarding doc with `{{name}}` / `{{agent}}` / `{{target}}` /
    `{{deploy}}` placeholders and HTML-comment conditional blocks. A
    generic templating pass also interpolates `{{name}}` into CLAUDE.md
    and AGENTS.md.

  - **Todo demo template** — the default scaffold now ships a `TodoApp.tsx`
    island and a route that mounts it. The README explains that buttons
    don't react under `bun dev` today (dev hydration lands with framework
    spec 18) and tells the user to `bun run build && bun start` to see the
    island work; it also includes a "Remove the demo" section for when the
    user is ready to start their real app.
  - **`--blank` flag** — `bunx create-sordo@latest <name> --blank`
    (alias: `--empty`) scaffolds a hello-world page with no demo and no
    `app/islands/` directory.
  - **Demo prompt** — interactive flow asks "Include the interactive
    todo demo? [Y/n]" right after the agent question.
  - **Git is now opt-in** — `git init` no longer runs by default. Pass
    `--git` to opt in. The success output reminds the user how to
    initialise a repo when they're ready. `--no-git` is kept as a no-op
    for back-compat.
  - **`_claude` overlay restructured.** The empty `.claude/agents/` and
    `.claude/commands/` placeholders are gone. Replaced with:
    - `.claude/skills/sordo-cli/SKILL.md` — a real skill teaching
      Claude how to use the project CLI (`sordo dev/build/start/deploy/secret`).
    - `.claude/rules/` — scaffolded meta-framework knowledge:
      `bun-native.md`, `web-standards-boundary.md`,
      `filesystem-routing.md`, `islands.md`, `build-time-discovery.md`,
      `optional-ai.md`. Mirrors the framework's own rules but tuned
      for users of the framework.
