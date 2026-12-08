---
"@sordo/core": minor
"@sordo/create": patch
---

Islands are bundled one entry each, with React in a shared chunk, and a page
links only the islands it renders: a page with none ships no JavaScript.
`<Island>` takes `hydrate="idle" | "visible"` to defer hydration.

`build()` now reports `clientManifest.entry` as `null`; use
`clientManifest.islands`. A hand-written `data-island` marker without
`<Island>` is no longer hydrated.
