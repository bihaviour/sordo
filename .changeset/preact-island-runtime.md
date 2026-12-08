---
"@sordo/core": minor
"@sordo/create": patch
---

`render.islandRuntime: "preact"` hydrates islands with `preact/compat` instead
of React, for JS budgets below React's client size. Islands keep importing
`react`; only the client bundle is aliased, and SSR stays React. A page with
one small island ships about 8 KB gz instead of about 60 KB. `preact` is an
optional peer dependency. The build fails on whole-tree hydrated pages and on
React 19 APIs `preact/compat` lacks (`useActionState`, `useOptimistic`,
`cache`, `Activity`).
