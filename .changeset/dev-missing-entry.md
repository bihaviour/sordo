---
"@sordo/core": patch
---

`sordo dev` now exits non-zero when `app/server.ts` is missing, has no default export, or throws while starting, instead of serving a stub that answered `/` with 200 or hanging. Once the app has started, a broken entry is logged and the session waits for the fix.
