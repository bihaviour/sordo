---
spec: cli/00-overview
title: Sordo CLI — Overview
status: completed
phase: all
last_reviewed: 2026-05-23
source: sordo-oss-guide.docx
---

# Sordo CLI — Draft Overview

## Mission

`sordo` is the single command-line entry point developers use to work with a Sordo project. Three verbs cover the daily loop — `dev`, `build`, `deploy` — plus a dev-only `secret` for keychain-stored credentials. A separate scaffolder `create-sordo` produces a new project. Nothing else ships in the CLI until a real workflow demands it.

## Design pillars

1. **One command, zero questions** — `bun dev` (which calls `sordo dev`) must work in a fresh project with no flags.
2. **Bun-native** — invoked via `bun bin/sordo.ts`. The CLI itself uses `Bun.spawn`, `Bun.file`, `Bun.argv`.
3. **Fast feedback** — startup under 200ms. No top-level network calls.
4. **Honest output** — surface errors with file + line, suggest the next action.

## Commands

| Command | Spec |
|---|---|
| `sordo dev` | [02-dev-command](./02-dev-command.md) |
| `sordo build` | [03-build-command](./03-build-command.md) |
| `sordo deploy` | [04-deploy-command](./04-deploy-command.md) |
| `sordo secret` | [08-secret-command](./08-secret-command.md) |
| `bunx create-sordo <name>` | [05-create-sordo](./05-create-sordo.md) → [09-create-sordo-dx](./09-create-sordo-dx.md) → redesigned by [18-create-sordo-redesign](../draft/18-create-sordo-redesign.md) |
| `/sordo` skill · `/sordo-init` flow | [19-sordo-agent-skill](../draft/19-sordo-agent-skill.md) |
| `sordo add @shadcn/<name>` · `ui init --shadcn` · `create-sordo --ui shadcn` | [21-shadcn-registry](./21-shadcn-registry.md) |

## Supporting specs

- [01-entry](./01-entry.md) — `bin/sordo.ts` dispatch.
- [06-config-loading](./06-config-loading.md) — how every command finds and loads `sordo.config.ts`.
- [07-logging-errors](./07-logging-errors.md) — output conventions, diagnostics, exit codes.

## Phase alignment

- Phase 0: entry, `dev`, scaffolder seed.
- Phase 1: `build`, `secret`.
- Phase 2: `deploy`.
- Phase 3+: no new commands; existing commands generate `AGENTS.md` automatically.
- Dev-DX (post-launch): 09 — overhauls `create-sordo` (template, README, prompts, agent overlays, name handling).
- Dev-DX (post-launch): 18 — redesigns the `create-sordo` prompt flow (agent → type → UI/monorepo → deploy target) and hands off to the agent for feature scaffolding; 19 — the `/sordo` skill (components + agent-only pattern modules) and the `/sordo-init` plan-mode onboarding flow.

## Non-goals

- An interactive REPL.
- A plugin-extensible command surface (plugins extend the framework, not the CLI). Revisit via RFC if user demand appears.
