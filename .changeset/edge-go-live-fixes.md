---
"@sordo/core": patch
---

Readiness fixes for a deployed site (#101):

- HEAD answers like GET, with no body, on both targets (#112).
- Loader, render and handler errors are logged once to stderr with the request id; the client gets a plain-text 500 (#115). A `_404` page that throws stays a 500.
- Nothing escapes the edge Worker's `fetch`; a malformed percent-escape in the path answers 400 (#116).
- `env.public` is inlined into the server and client bundles, and readable from `ctx.env` on edge; `env.required` is checked when the built server boots (bun) or on the Worker's first request (edge) (#119).
- Production mode comes from the build, not the runtime `NODE_ENV`: no `Server-Timing` in production on Workers with `nodejs_compat`, and a bundle started without `NODE_ENV` no longer serves Bun's development error page (#111). `createRouter` takes a `dev` option, defaulting to the renderer's.
