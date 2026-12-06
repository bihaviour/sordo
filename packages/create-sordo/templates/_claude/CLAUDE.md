# {{name}}

Built with Sordo — a Bun-native full-stack meta-framework.

Project conventions live in `.claude/rules/` as small focused files.
Read each one when it's relevant to the task at hand:

- @.claude/rules/bun-native.md — reach for Bun primitives, not Node-era replacements
- @.claude/rules/web-standards-boundary.md — handlers use standard Request / Response; SordoContext stays thin
- @.claude/rules/filesystem-routing.md — how `app/routes/` becomes URLs
- @.claude/rules/islands.md — when and how to use `app/islands/*.tsx`
- @.claude/rules/build-time-discovery.md — discovery happens at build, not at request time
- @.claude/rules/optional-ai.md — keep `@anthropic-ai/sdk` import-disjoint from non-AI code paths

The CLI surface (`sordo dev/build/start/deploy/secret`) lives in the
`sordo-cli` skill at `.claude/skills/sordo-cli/SKILL.md` — it loads
automatically when CLI work is in scope.

The live inventory of routes, islands, agents, tools, and jobs is spliced
into this file between `<!-- sordo:manifest-start -->` and
`<!-- sordo:manifest-end -->` — regenerated on every `sordo dev/build`
while everything else here is preserved. Trust that section for inventory
questions; trust the rules files for conventions. Change the target file
with `config.agentsMd.path` in `sordo.config.ts` if you'd rather the
manifest live elsewhere.

<!-- sordo:manifest-start -->
<!-- sordo:manifest-end -->
