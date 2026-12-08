---
"@sordo/core": patch
---

`sordo dev` now exits non-zero and names the problem when `app/server.ts` is missing or has no default export, instead of serving a stub that answered `/` with 200.
