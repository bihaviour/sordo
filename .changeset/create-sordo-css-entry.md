---
"create-sordo": minor
---

UI starters use sordo's `css` build entry: the generated `sordo.config.ts` sets `css: "app/styles/app.css"` and `bun-plugin-tailwind` replaces `@tailwindcss/cli`. The `css` / `css:watch` scripts, `app.generated.css`, `css.d.ts`, the `/api/styles` route and `_head.tsx` (plus the `head` re-exports) are gone.
