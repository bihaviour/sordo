---
"@sordo/core": patch
"@sordo/create": patch
---

CLI and scaffolder fixes from the 1.0.1 readiness audit.

- Every command takes `--help` without running, and unknown flags exit 2. Scripts that passed a flag the CLI used to ignore now fail. (#126)
- `sordo dev` and `sordo start` print one line and exit when the port is taken. (#133)
- `sordo doctor` works in a monorepo app, and names the apps when run at the workspace root. (#130)
- The agent manifest only replaces markers that are alone on their line. (#128)
- `sordo view` accepts the same sources as `sordo add --view`.
- `@sordo/create` rejects unknown flags and values (#131), no longer offers deploy plugins that do not exist (#127), writes a well-formed README (#129), and fixes the monorepo root bin and container build (#132). New apps use TypeScript 7 and tailwind-merge 3.
- Docs match the current CLI and package names. (#134)
