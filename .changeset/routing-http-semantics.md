---
"@sordo/core": patch
---

Routing behaves the same on the `bun` and `edge` targets:

- A `GET` or `HEAD` with a trailing or duplicate slash answers `308` to the canonical path, query string preserved; other methods answer `404`. (#113)
- A known path with the wrong method answers `405` with an `Allow` header, through middleware, so middleware can answer a CORS preflight. A route no longer hands a missing method to a less specific route on `bun`. (#114)
- A `[...name]` route also answers its bare prefix on `bun`, as it already did on `edge`.
