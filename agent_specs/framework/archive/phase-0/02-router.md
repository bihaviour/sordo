---
spec: framework/02-router
title: Router
status: completed
phase: 0
file: router/index.ts
last_reviewed: 2026-12-07
---

# Spec 02 — Router

## Purpose

Compile the user's `app/routes/` directory into the `routes:` object consumed by [01-server](./01-server.md). This spec is the integration point between the filesystem layout and `Bun.serve`'s native dispatcher. There is no HTTP framework — the output is a plain `Record<pattern, methodHandlers>` plus a fallback handler.

## Public surface

```ts
export interface CompiledRouter {
  routes: BunRoutes                          // shape consumed by Bun.serve({ routes })
  fallback: (req: Request) => Promise<Response>
}

export async function createRouter(options: RouterOptions): Promise<CompiledRouter>
```

`RouterOptions`:
- `appDir: string` — absolute path to user's `app/` folder.
- `middleware?: Middleware` — global middleware from `app/middleware.ts` (see [07-middleware](../phase-1/07-middleware.md)).
- `plugins?: Plugin[]` — resolved plugins from [09-plugins](../phase-4/09-plugins.md).
- `renderer: Renderer` — from [03-render](./03-render.md).

## Behavior

Wiring order is fixed: **user middleware → plugins → routes**.

1. Read the build-time route table (in production, inlined via a Bun macro per [04-build](../phase-1/04-build.md); in dev, computed at boot via [02b](./02b-filesystem-router.md)).
2. Compose the middleware chain: `[userMiddleware, ...pluginMiddlewares].reduce(...)` produces a `wrap(handler)` function that returns a middleware-wrapped handler. This is the framework-owned composer (~50 lines) from [07](../phase-1/07-middleware.md).
3. Iterate plugin `setup(server, ctx)` calls in declared order ([09](../phase-4/09-plugins.md)). Plugins register routes via `server.route(pattern, methodHandlers)`; the framework adds those routes to the same `routes` map *after* user middleware wrapping. Plugin-registered routes are wrapped by user middleware just like filesystem routes.
4. For each `RouteEntry`:
   - **Page routes** (`app/routes/**/*.tsx`): produce a `GET` handler that calls `renderer.renderPage(entry, req, ctx)`.
   - **API routes** (`app/routes/api/**/*.ts`): import the module; for each exported HTTP method (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`), wrap with the middleware composer and add to `routes[pattern][method]`.
5. Return `{ routes, fallback }`. `fallback` is the middleware-wrapped 404 handler.

## Conventions enforced

- Dynamic segments: `[param].tsx` → `:param`, `[...rest].tsx` → `*` (Bun's catch-all).
- Index files: `index.tsx` → trailing-slash-stripped parent path.
- `app/routes/api/*` always becomes `/api/*`.
- Page routes only respond to `GET`; mutating verbs belong in API routes.
- Pattern strings emitted match `Bun.serve({ routes })` syntax exactly (no custom matcher dialect).

## Method-not-allowed

Patterns that match the URL but lack the requested method return `405`. (This paragraph originally said `Bun.serve({ routes })` does this by itself; it does not — see the amendment at the end of this spec.)

## Non-goals

- A handwritten path matcher on the Bun target. `Bun.serve({ routes })` is the matcher.
- Route-level config files (`page.config.ts`) — defer to a future RFC.
- Per-route middleware files — composition happens inside `app/middleware.ts` for now; a filesystem syntax is a future RFC.

## Acceptance criteria

- Given `app/routes/index.tsx`, `GET /` invokes the renderer with that module's default export.
- Given `app/routes/hotels/[city].tsx`, `GET /hotels/bali` resolves with `req.params.city === "bali"` (populated by Bun's native matcher).
- Given `app/routes/api/revenue.ts` exporting `GET`, `GET /api/revenue` invokes that export through the middleware composer.
- Unknown methods on a known API route return `405` with an `Allow` header (produced by framework code; see the amendment below).
- The compiled `routes` object contains no closures over Hono types or any HTTP framework — it's a plain map of plain functions.

## Amendment 2026-12-07 — readiness audit ([#101](https://github.com/bihaviour/sordo/issues/101))

Findings from the 1.0.1 readiness audit. The Bun.serve route map and the edge matcher ([12](../phase-2/12-edge-adapters.md)) are two implementations of this spec and must agree on everything below; the conformance suite in [14-testing](../phase-1/14-testing.md) is the guard.

### Correction

"Method-not-allowed" above said `Bun.serve({ routes })` returns 405 by itself when a method is missing. It does not: the request falls through to `fetch`, which is the 404 fallback. The framework has to produce the 405. ([#114](https://github.com/bihaviour/sordo/issues/114))

### Decisions (normative from this amendment)

- **HEAD.** Any route with a `GET` handler answers `HEAD` with the same status and headers and no body, on both targets. ([#112](https://github.com/bihaviour/sordo/issues/112))
- **Wrong method.** A path that matches a route but not the method returns `405` with an `Allow` header listing the route's methods. The response goes through user middleware and the response finalizer like any other, so middleware can answer `OPTIONS` (CORS preflight) before calling `next()`. ([#114](https://github.com/bihaviour/sordo/issues/114))
- **Canonical paths.** The canonical form has no trailing slash (except `/`) and no empty segments. A `GET` or `HEAD` to a non-canonical form of a known route answers `308` to the canonical path, query string preserved; other methods answer `404`. ([#113](https://github.com/bihaviour/sordo/issues/113))
- **Percent-encoding.** Path params are decoded exactly once. A malformed escape sequence returns `400`; it never throws out of the router. ([#116](https://github.com/bihaviour/sordo/issues/116))
- **Catch-all params.** `[...name]` exposes the matched suffix as `params.name` (decoded, `/`-separated). `params["*"]` stays as an alias. ([#109](https://github.com/bihaviour/sordo/issues/109))
- **Catch-all prefix.** `files/[...rest]` also answers `/files`, with an empty suffix, unless another route owns that path. The edge matcher already did this; the Bun route map registers the prefix to match, so `/files/` has somewhere to redirect. ([#113](https://github.com/bihaviour/sordo/issues/113))

### Deviations (as of 1.0.1)

| Behaviour | `bun` target | `edge` target |
|---|---|---|
| `HEAD` on a page | 200 | 405 |
| Wrong method | 404 page | bare 405 that skips middleware |
| Trailing or duplicate slash | 404 | 200 |
| Malformed `%` in a param | normal response | uncaught `URIError` |
| Catch-all params | none | `params["*"]` only |

### Spec drift, not yet written up here

Content routes outside `api/` (`sitemap.xml.ts`, `robots.txt.ts`), `_404.tsx` and `ctx.notFound()` shipped in 0.5.0 without an update to this spec or to [02b](./02b-filesystem-router.md), which still says a `.ts` file outside `api/` is an error.

### Acceptance criteria added

- `HEAD /` returns the `GET` status and headers with an empty body on both targets.
- An unknown method on a known route returns `405` with `Allow`, and the user middleware observes the request.
- `/docs/` redirects with `308` to `/docs`; `//docs` does the same.
- `GET /files/a/b/c` against `files/[...rest].tsx` yields `params.rest === "a/b/c"`.
- A request with a malformed escape in a dynamic segment returns `400` on both targets.
