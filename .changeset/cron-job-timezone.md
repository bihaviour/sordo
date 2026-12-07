---
"@sordo/core": patch
---

Cron jobs on the `bun` target now fire in their declared `tz`. It was ignored, so schedules ran in UTC on Bun 1.3.x and in the server's zone on Bun 1.4. If you wrote a `schedule` in UTC to compensate, set that job's `tz` to `"UTC"`.

- An unknown `tz` now fails at boot.
- On Bun older than 1.3.12, which has no in-process `Bun.cron`, the server logs which jobs will not run instead of skipping them silently.
