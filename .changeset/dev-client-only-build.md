---
"@sordo/core": patch
---

dev: `setupDevClient` now builds only the client half (islands, hydrated pages, CSS) through the new `buildClient` export from `@sordo/core/build`, instead of the full `build()`. Dev SSR runs in-process and never used the server bundle, and bundling that server entry inside the `bun --hot` child is what made `sordo dev` fail under Bun's isolated linker with `Unseekable reading file: …/react/index.js` (#100). Dev boots faster and no longer writes `sordo-gen/server-entry.ts` or `.sordo/server`.
