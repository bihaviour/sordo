---
"@sordo/core": patch
---

Fixes from the phase 9 spike:

- The edge bundle defines `process.env.NODE_ENV`, so `worker.js` ships React's production server renderer and app code can tell it is in production (#93). The bun target still reads it at runtime.
- The `css` build emits `url()` fonts, and other assets over 4 KB, as content-hashed files next to the sheet instead of base64 `data:` URIs (#94).
- `sordo dev` works under Bun's isolated installs: it no longer passes `--preserve-symlinks` when the app's `react-dom` resolves from the `node_modules/.bun` store (#95).
- `adapter.edge.assets: "external"` lays `public/` out at the root of `worker-assets` (`/favicon.ico`, `/.well-known/*`), keeping the `/_sordo/assets/` copy. The build fails when a root-mounted file would shadow a route. `public/.well-known/` is now included; other dotfiles stay unpublished (#96).
- The agent manifest lists `app/middleware.ts`, the `_404.tsx` page, and the exported methods of API and content handlers (#97). `CollectedData.middlewareDocComment` is deprecated in favour of `middleware.docComment`; the new fields are optional, so 1.0.x-shaped data still renders.
