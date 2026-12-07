---
spec: cli/01-entry
title: Entry & Dispatch
status: completed
phase: 0
file: bin/sordo.ts
last_reviewed: 2026-12-07
---

# CLI Spec 01 — Entry & Dispatch

## Purpose

The shebang'd executable that `package.json#bin` points at. Parses `argv`, picks a command handler, and exits with the handler's return code.

## Shape

```ts
#!/usr/bin/env bun

import { run } from "../cli/index.ts"

run(Bun.argv.slice(2)).then(
  (code) => process.exit(code ?? 0),
  (err) => { /* see 07-logging-errors.md */ process.exit(1) }
)
```

## Dispatch table

| Argument | Handler |
|---|---|
| `dev` | `cli/commands/dev.ts` |
| `build` | `cli/commands/build.ts` |
| `deploy` | `cli/commands/deploy.ts` |
| `secret` | `cli/commands/secret.ts` |
| `--version`, `-v` | print version from `package.json`, exit 0 |
| `--help`, `-h`, `help`, no args | print usage, exit 0 |
| unknown | print usage + the unknown token, exit 2 |

## Flag parsing

- Use a tiny hand-rolled parser. No `commander`, no `yargs`.
- Global flags: `--cwd <path>` (default `process.cwd()`), `--config <path>` (overrides discovery), `--verbose`.
- Command-specific flags live in each command's spec.

## Cwd handling

Resolve `--cwd` to an absolute path early. All later file lookups (config, app dir, output) treat that path as the root. Never read from `process.cwd()` after this point.

## Acceptance criteria

- `sordo` with no args prints usage and exits 0.
- `sordo --version` prints the version on stdout.
- `sordo frobnicate` exits 2 with "unknown command: frobnicate" plus usage.
- `sordo dev --cwd /tmp/app` operates on `/tmp/app`, ignoring `process.cwd()`.

## Amendment 2026-12-07 — readiness audit ([#101](https://github.com/bihaviour/sordo/issues/101))

Findings from the 1.0.1 readiness audit.

### Decisions (normative from this amendment)

- **Every command handles `--help` / `-h` before doing anything.** The dispatch table above covers only the top level. As of 1.0.1, `sordo build --help` builds, `sordo dev --help` starts a server and `sordo upgrade --help` rewrites `package.json`. ([#126](https://github.com/bihaviour/sordo/issues/126))
- **Unknown flags are a usage error (exit 2) for every command**, as [07-logging-errors](./07-logging-errors.md) already says. No command silently ignores a flag it does not know; this matters most for `deploy` and `upgrade`. ([#126](https://github.com/bihaviour/sordo/issues/126))
- **Per-command flags are discoverable.** Top-level help lists commands and global flags only, so `sordo <command> --help` is the one place a command's own flags are documented; as of 1.0.1 only `add`, `ui`, `secret` and `migrate` have it.

### Spec drift

The dispatch table above predates `start`, `run`, `doctor`, `add`, `ui`, `view`, `update`, `upgrade` and `migrate`. Top-level help already lists them.

### Acceptance criteria added

- `sordo <command> --help` prints that command's usage and exits 0 without side effects, for every command.
- `sordo build --frobnicate` exits 2.
