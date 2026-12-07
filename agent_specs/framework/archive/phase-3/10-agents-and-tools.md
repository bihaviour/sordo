---
spec: framework/10-agents-and-tools
title: Agents & Tools (AI-Native Layer)
status: draft
phase: 3
file: app/agents/*.ts, app/tools/*.ts
last_reviewed: 2026-12-07
---

# Spec 10 — Agents & Tools (AI-Native Layer)

## Purpose

This is the layer that separates Sordo from HonoX. Agents and tools are first-class filesystem entries — not configuration, not plugins. The framework wires the Anthropic SDK, exposes `streamText` and `streamObject`, and propagates request context to every agent call.

## User contracts

### Agent

```ts
// app/agents/booking.ts
import { defineAgent } from "sordo/ai"

export default defineAgent({
  name: "booking",
  model: "claude-sonnet-4-6",
  tools: ["search", "availability"],     // tool names from app/tools/
  systemPrompt: "...",
  triggers: ["POST /api/booking/chat"]   // optional auto-wiring
})
```

### Tool

```ts
// app/tools/search.ts
import { defineTool } from "sordo/ai"
import { z } from "zod"

export default defineTool({
  name: "search",
  description: "Search hotel inventory by city and dates.",
  input: z.object({ city: z.string(), from: z.string(), to: z.string() }),
  async handler(input, ctx) {
    return { results: [] }
  }
})
```

## Framework exports

- `streamText(opts)` — wraps Anthropic Messages streaming with sensible Sordo defaults (prompt caching enabled, retry policy).
- `streamObject(opts)` — structured output streaming with a Zod schema.
- `getAgent(name)` — programmatic invocation in any route handler or background script.
- `getTool(name)` — same, for tools.
- `createAiContext(opts)` — build an `AiContext` for callers outside a request (CLI scripts, cron jobs, queue handlers, scheduled tasks, tests).

## AI context

Every agent and tool execution receives an `AiContext`:

```ts
interface AiContext {
  requestId: string
  user?: unknown               // populated by an auth plugin if present
  anthropic: Anthropic         // per-context client, prompt-caching keys scoped here
  signal?: AbortSignal
  // free-form bag plugins may attach to:
  vars: Record<string, unknown>
}
```

### Inside a request

A framework middleware (registered by `createRouter` when any agent or tool exists) populates `ctx.aiContext` once per request. Route handlers do not need to pass it explicitly:

```ts
// app/routes/api/booking/chat.ts
export async function POST(req: Request, ctx: SordoContext) {
  const result = await getAgent("booking").run({ message: "..." }, ctx.aiContext!)
  return new Response(result.stream, { headers: { "Content-Type": "text/event-stream" } })
}
```

### Outside a request (programmatic)

`getAgent(name).run(input, ctx)` requires an explicit `AiContext`. Construct one with `createAiContext`:

```ts
import { createAiContext, getAgent } from "sordo/ai"

const ctx = createAiContext({ requestId: crypto.randomUUID() })
await getAgent("booking").run({ message: "from a cron" }, ctx)
```

This keeps context flow visible and testable — no module-level globals, no `AsyncLocalStorage` traps. Tool handlers always receive the same `ctx` as their second argument.

## Scheduled jobs (`app/jobs/`)

Recurring work has a first-class home parallel to `app/agents/` and `app/tools/`:

```ts
// app/jobs/refresh-inventory.ts
import { defineJob } from "sordo/ai"

export default defineJob({
  name: "refresh-inventory",
  schedule: "*/15 * * * *",        // standard cron expression
  tz: "Asia/Makassar",             // explicit TZ required — no implicit process TZ
  async handler(ctx) {
    // ctx is AiContext, built per fire via createAiContext()
  },
})
```

Behavior:
- On boot, the framework scans `app/jobs/**/*.ts` via `Bun.Glob` and registers each handler with `Bun.cron(schedule, handler)` on the `bun` target.
- Each fire constructs a fresh `AiContext` via `createAiContext()` — no request to thread through, no `c.var`.
- On the `edge` target, the framework does not register cron handlers itself. The job inventory is exposed to deploy plugins via the `onJobsCollect` hook ([09-plugins](../phase-4/09-plugins.md)); each deploy plugin emits vendor-native cron triggers (`wrangler.toml [triggers]`, `vercel.json crons`, etc.).
- **Multi-instance fires**: Phase 2 ships without a singleton mechanism — multi-replica deploys fire each job N times. The `singleton: true + Redis` mechanism is a follow-up RFC once `@sordo/cache` lands. Document this in dev logs at boot if `server.reusePort` is true.

See [[rfc-bun-cron]].

## Triggers and route conflicts

`triggers: ["POST /api/booking/chat"]` is **opt-in auto-wiring**. When present, the framework registers a default handler at that method/path that streams the agent's response.

If a filesystem route file (e.g. `app/routes/api/booking/chat.ts` exporting `POST`) claims the same method+path:

- The filesystem route **always wins**. The framework does not register the trigger handler.
- A warning is logged at boot naming both the agent and the conflicting route file. The warning lists the path once per conflicting method.
- This is intentional: hand-written code is the source of truth; declarative triggers are convenience scaffolding the user can override at any time.

## Name enforcement

Agent and tool `name` fields must match their filename basename (kebab-case, see [13-conventions](../13-conventions.md)):

- `app/agents/booking.ts` must export `defineAgent({ name: "booking", ... })`.
- A mismatch (`name: "bookings"` in `booking.ts`) throws at boot with both names cited.
- Boot collects all mismatches before throwing, so the developer sees every problem in one error.
- Two agents (or two tools) declaring the same `name` is also a boot error — both file paths are named in the message.

## Anthropic SDK wiring

- The framework ships `@anthropic-ai/sdk` as a peer dependency.
- API key is read from `ANTHROPIC_API_KEY` env; failure to find one when an agent runs throws a typed error.
- Prompt caching is on by default for system prompts and tool definitions.

## Non-goals

- Multi-provider abstractions (Anthropic only — by design).
- A queue/worker layer. If you need queues, use whatever your host provides (Cloudflare Queues, AWS SQS, Upstash QStash, etc.) via a capability plugin — the framework stays neutral.

## Acceptance criteria

- An agent with one tool can be invoked from an API route and streams a response.
- Tool input validation failures return a `400` with the Zod issue list.
- Removing `ANTHROPIC_API_KEY` and invoking an agent throws `MissingAnthropicKey` with remediation text.

## Amendment 2026-12-07 — readiness audit ([#101](https://github.com/bihaviour/sordo/issues/101))

Findings from the 1.0.1 readiness audit.

### Deviations

- **Edge jobs.** The `onJobsCollect` hook exists, but no deploy plugin implements it: `@sordo/deploy-cloudflare` emits no cron triggers and the Worker exports no `scheduled` handler, so jobs silently never run on edge. ([#123](https://github.com/bihaviour/sordo/issues/123))
- **Edge agents.** The API key is read from the process environment rather than through the adapter-aware lookup, so a key bound on the Worker is not found; the SDK is loaded through `require`, which is unavailable on workerd. ([#123](https://github.com/bihaviour/sordo/issues/123))
- **Dev.** Triggers are wired only into the production entry, so `POST <trigger>` returns 404 under `sordo dev`. ([#124](https://github.com/bihaviour/sordo/issues/124))
- **Missing key in production** resets the connection instead of returning an HTTP error. ([#124](https://github.com/bihaviour/sordo/issues/124))

### Decisions (normative from this amendment)

- Triggers are registered in dev exactly as in production.
- The API key is resolved through `ctx.env`; the SDK is loaded with dynamic `import()`.
- A missing key or SDK answers `500` with a clear message and is logged; it never drops the connection.
- An edge build warns when the app defines jobs and no installed plugin handles `onJobsCollect`.

## Amendment 2026-12-07 — edge jobs and trigger errors ([#123](https://github.com/bihaviour/sordo/issues/123), [#124](https://github.com/bihaviour/sordo/issues/124))

- The edge Worker exports `scheduled`, which runs every job whose `schedule` equals the fired cron expression. Registering the triggers stays with the deploy plugin (`onJobsCollect` now receives `schedule` and `tz`); `@sordo/deploy-cloudflare` implements it.
- Agent triggers are ordinary routes: user and plugin middleware run on them.
- `run()` rejects on a missing key or SDK before returning a stream. A trigger answers a failure that precedes the first output chunk with an HTTP status (`400` for tool input, `500` otherwise).
