# @sordo/create

The official scaffolder for [Sordo](https://github.com/bihaviour/sordo) —
a Bun-native full-stack meta-framework with React 19 rendering.

```sh
bunx @sordo/create@latest my-app
```

In a terminal it asks for anything you did not pass (name, coding agent,
project type, UI, monorepo, target, deploy plugin), then scaffolds and
installs. Run `bunx sordo dev` inside the new project.

## Options

| Flag | Default | What it does |
|---|---|---|
| `--agent claude\|codex\|none` | `claude` | Agent overlay (`CLAUDE.md` + `.claude/`, `AGENTS.md` + `.codex/`, or nothing). `--template` is an alias. |
| `--type frontend\|backend\|fullstack` | `fullstack` | Shape of the starter app. |
| `--ui`, `--ui shadcn`, `--no-ui` | on | Styled starter components; `shadcn` uses upstream shadcn/ui on a hydrated page. Not for `backend`. |
| `--monorepo`, `--no-monorepo` | off | Bun workspace with the app under `apps/<name>/`. `fullstack` only. |
| `--target bun\|edge\|container` | `bun` | `container` adds a Dockerfile and is `fullstack` only. |
| `--deploy cloudflare\|none` | `none` | Installs `@sordo/deploy-cloudflare`. `edge` only. |
| `--theme neutral\|slate\|stone\|zinc` | `neutral` | Base color of the UI tokens. |
| `--git` | off | `git init` and an initial commit. |
| `--no-install` | off | Skip `bun install`. |
| `--yes`, `-y` | off | Take the defaults; no prompts. |
| `--help`, `-h` | | Print usage. |

An unknown flag or value exits with status 2 and writes nothing.

## Requires

Bun 1.3+. The scaffolder does not run under Node — install Bun from
[bun.sh](https://bun.sh) first.

Framework docs: [sordo.bihaviour.com](https://sordo.bihaviour.com).
