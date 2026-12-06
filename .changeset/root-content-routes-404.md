---
"sordo": minor
---

Routing: handler files with a content extension (`sitemap.xml.ts`, `robots.txt.ts`, `llms.txt.ts`) now work anywhere under `app/routes/`, and `app/routes/_404.tsx` renders a custom 404 page (status 404) for unknown paths. Handlers can call `ctx.notFound()` to respond with it.
