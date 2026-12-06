import type { SordoContext } from "@sordo/core/middleware";

// API routes live under app/routes/api/ and export named HTTP methods
// (GET/POST/…) that return a standard Response. `ctx.json()` is the thin
// SordoContext helper for JSON replies.
export function GET(_req: Request, ctx: SordoContext): Response {
	return ctx.json({ ok: true });
}
