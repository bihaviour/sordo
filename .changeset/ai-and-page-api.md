---
"@sordo/core": minor
"@sordo/deploy-cloudflare": minor
"@sordo/create": patch
---

Page API and AI features (#101).

Pages (#125):

- `head` receives `{ data, params, url }`, and `meta` may be a function of the same.
- A loader can return `pageData(data, { status, headers })` to set the page's status and headers.
- Client navigation takes the title from loader-driven `meta` or `head`.

Agents, tools and jobs:

- Agent triggers work under `sordo dev` (#124).
- **Behaviour change:** `app/middleware.ts` and plugin middleware now run on agent trigger routes. Middleware that requires auth or a CSRF token on every `POST` now applies to them.
- A missing API key or SDK answers `500` with the reason instead of resetting the connection (#124). `agent.run()` rejects in that case.
- The Anthropic SDK is loaded with `import()`, so it loads in built servers and on edge, and edge reads `ANTHROPIC_API_KEY` from the Worker env (#123).
- The edge Worker exports a `scheduled` handler for jobs, `@sordo/deploy-cloudflare` emits their cron triggers, and an edge build with jobs but no plugin to schedule them warns (#123).
