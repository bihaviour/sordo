---
spec: cli/02-dev-command
title: sordo dev
status: completed
phase: 0-1
file: cli/commands/dev.ts
last_reviewed: 2026-12-07
notes: Phase 0 boots the server; Phase 1 adds HMR.
---

# CLI Spec 02 — `sordo dev`

## Purpose

Start the local development server with hot reload, ready to use in one command.

## Usage

```
sordo dev [--port <n>] [--host <h>] [--cold] [--cwd <path>] [--config <path>]
```

## Behavior

1. Load the resolved config ([06](./06-config-loading.md)).
2. Re-exec the dev runner under **`bun --hot`** (the default) — modules reload in place, `Bun.serve` is reused across reloads, and existing WebSockets survive. See framework spec [05-dev-hmr](../../framework/archive/phase-1/05-dev-hmr.md). The first invocation detects whether it is already the hot child via an env flag (e.g. `SORDO_DEV_HOT=1`) to avoid an infinite re-exec loop.
   - `--cold` opts into `bun --watch` instead (full process restart on each save). Useful when modules carry init-only state that doesn't reload cleanly.
3. Build (incremental) the client bundle once at start; subsequent reloads reuse cached chunks where possible.
4. Compile routes (framework [02](../../framework/archive/phase-0/02-router.md)) and start the server with `dev: true` (framework [01](../../framework/archive/phase-0/01-server.md)). Routing goes through `Bun.serve({ routes })` — no HTTP framework is loaded.
5. Print: `▲ Sordo dev ready at http://<host>:<port>` and the project root.
6. Forward `SIGINT` / `SIGTERM` to shut down cleanly.

## Flags

- `--port` — default from config, else `3000`.
- `--host` — default from config, else `0.0.0.0`.
- `--cold` — use `bun --watch` (process restart) instead of `bun --hot`.
- `--no-open` — reserved for future browser-open behavior; no-op today.

## Output

- One header line on boot.
- Each request: `→ GET /hotels/bali  200  12ms` (color when TTY).
- On error: stack with source mapped back to the user's file when possible.

## Acceptance criteria

- `sordo dev` in a fresh `bunx create-sordo` project starts a server on `http://localhost:3000` rendering the seed page.
- Editing `app/routes/index.tsx` causes the browser to reload within ~500ms.
- Ctrl-C exits with code 0 and no orphaned processes.
- An error in a route file prints a usable diagnostic and keeps the server up.

## Amendment 2026-12-07 — readiness audit ([#101](https://github.com/bihaviour/sordo/issues/101))

### Decision (normative from this amendment)

- **Port in use.** When the port is taken, `sordo dev` prints one line naming the port and how to change it (`--port`, `PORT`) and exits 1. It does not print a stack trace and it does not stay running without serving. `sordo start` behaves the same way. ([#133](https://github.com/bihaviour/sordo/issues/133))

### Note on #100

`sordo dev` must work from an installed package under Bun's isolated linker on every supported Bun version. The dev client build needs only island chunks and the CSS entry; it should not build the server bundle, which dev never uses and which is the step that fails on Bun 1.3.14. The regression test is the package e2e in [framework/14-testing](../../framework/archive/phase-1/14-testing.md).

### Acceptance criterion added

- With the port occupied, `sordo dev --port <n>` exits non-zero within a few seconds with a one-line message.
