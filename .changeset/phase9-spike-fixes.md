---
"@sordo/core": patch
---

Fixes from the phase 9 spike:

- The server and edge bundles define `process.env.NODE_ENV`, so `worker.js` ships React's production server renderer and app code can tell it is in production (#93).
- The `css` build emits `url()` fonts, and other assets over 4 KB, as content-hashed files next to the sheet instead of base64 `data:` URIs (#94).
- `sordo dev` works under Bun's isolated installs: it no longer passes `--preserve-symlinks` when the framework resolves from the `node_modules/.bun` store (#95).
- `adapter.edge.assets: "external"` lays `public/` out at the root of `worker-assets` (`/favicon.ico`, `/.well-known/*`), keeping the `/_sordo/assets/` copy. `public/` dotfiles are now included (#96).
- The agent manifest lists `app/middleware.ts`, the `_404.tsx` page, and the exported methods of API and content handlers (#97).
