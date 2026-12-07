---
name: sordo-cli
description: Use when running, building, deploying, or managing secrets for a Sordo app. Covers `sordo dev`, `sordo build`, `sordo start`, `sordo deploy`, and `sordo secret`. Trigger phrases include "start the dev server", "build the app", "deploy", "set a secret", "run sordo".
---

# sordo CLI

`sordo` is the project's CLI. It's installed via the `@sordo/core` dependency
and exposed through `package.json#scripts` (`bun dev`, `bun run build`,
`bun start`). Reach for these commands directly instead of inventing
ad-hoc Bun invocations.

## Commands

### `sordo dev` — start the dev server

```sh
bunx sordo dev # the canonical invocation (bun dev runs the same thing via the package.json script)
sordo dev --port 4000
sordo dev --host 0.0.0.0
```

Starts the dev server with HMR over WebSocket. Reads `sordo.config.ts`
for `target`, `port`, env, and secrets. Islands are bundled and hydrated
in dev — the same code path users see in production, minus minification.

### `sordo build` — produce a production bundle

```sh
bun run build    # equivalent to `sordo build`
sordo build --target bun
sordo build --target edge --out dist
sordo build --compile           # bun target only; single-binary
```

Outputs to `.sordo/` by default. The server entry is at
`.sordo/server/server-entry.js`. Build also regenerates the agent
manifest section (default `CLAUDE.md`; configurable via
`config.agentsMd.path`).

### `sordo start` — run the production bundle

```sh
bun start        # equivalent to `sordo start`
```

Runs the last `sordo build` output. If no build exists, prints an
error directing you to `sordo build` first.

### `sordo deploy` — build then dispatch to a deploy plugin

```sh
sordo deploy                    # build + dispatch
sordo deploy --skip-build       # reuse the existing `.sordo/`
```

Requires a deploy plugin declared in `sordo.config.ts#plugins`. If no
plugin is installed, prints the command to run the server bundle
manually.

### `sordo secret` — manage dev-time secrets

Dev-only. In production, secrets come from the host's secrets surface
(env vars, Cloudflare bindings, Vercel env, etc.) — not from this CLI.

```sh
sordo secret set DATABASE_URL   # prompts for value
sordo secret set DATABASE_URL "postgres://..."
sordo secret get DATABASE_URL
sordo secret list
sordo secret rm DATABASE_URL
sordo secret doctor             # checks OS keychain access
```

Values live in the OS keychain (macOS Keychain, GNOME Keyring, Windows
Credential Manager). They are loaded into `Bun.env` automatically when
the dev server reads `config.secrets`.

## Global flags

- `--cwd <path>` — project root (default `process.cwd()`)
- `--config <path>` — explicit config file (default: discovery in cwd)
- `--verbose` — verbose diagnostics, includes stack traces
- `--version` / `-v` — print version
- `--help` / `-h` — show help

## Common workflows

**First-run sanity check after scaffolding:**
```sh
bun install
bunx sordo dev # opens http://localhost:3000 — SSR + island hydration
```

**Verify the production bundle:**
```sh
bun run build
bun start
```

**Iterate on a deploy config:**
```sh
sordo build --target edge
sordo deploy --skip-build
```

## What this skill does NOT cover

- Authoring framework primitives (routes, islands, agents, tools, jobs).
  See the project's `CLAUDE.md` and `.claude/rules/*.md` for those.
- Bun-the-runtime invocations (`bun add`, `bun upgrade`, `bun pm`).
  Those are upstream Bun commands; check `bun --help` directly.
