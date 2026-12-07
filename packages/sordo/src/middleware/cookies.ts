import { bunGlobal } from "../internal/runtime.ts";
import type { SordoContext } from "./index.ts";

// Collect Set-Cookie header values from a mutated Bun.CookieMap.
// Bun.CookieMap exposes toSetCookieHeaders() (per the bun-cookies RFC).
// We probe at runtime and return [] if the shape differs.
export function collectSetCookieHeaders(cookies: unknown): string[] {
	if (!cookies || typeof cookies !== "object") return [];
	const anyCookies = cookies as { toSetCookieHeaders?: () => string[] };
	if (typeof anyCookies.toSetCookieHeaders === "function") {
		return anyCookies.toSetCookieHeaders();
	}
	return [];
}

// Wall-clock millisecond reading. Prefer Bun.nanoseconds() on Bun; fall back to
// performance.now() on non-Bun targets. Both yield double-precision ms.
export function now(): number {
	const bun = bunGlobal();
	if (typeof bun?.nanoseconds === "function") {
		return Number(bun.nanoseconds()) / 1e6;
	}
	return performance.now();
}

// The response finalizer: header-additive, so the body, status and content type
// reach the client as the handler made them (#108). It flushes Set-Cookie headers, echoes the request id as
// X-Request-Id, and (in dev only) emits Server-Timing. Handler-set X-Request-Id
// and Server-Timing headers are never overwritten. `dev` comes from the router,
// never from NODE_ENV: on Workers with nodejs_compat `process.env` exists but
// NODE_ENV does not, which used to read as dev (#111).
export function finalizeResponse(
	res: Response,
	ctx: SordoContext,
	opts: { startMs: number; dev?: boolean },
): Response {
	const cookieValues = collectSetCookieHeaders(ctx.cookies);
	const addHeaders = (headers: Headers): void => {
		for (const v of cookieValues) headers.append("Set-Cookie", v);
		if (!headers.has("X-Request-Id")) {
			headers.set("X-Request-Id", ctx.requestId);
		}
		if (opts.dev === true && !headers.has("Server-Timing")) {
			const ms = now() - opts.startMs;
			headers.set("Server-Timing", `total;dur=${ms.toFixed(1)}`);
		}
	};

	// Bun infers a string or Blob body's content type only while the body is
	// intact, so an untyped response is cloned, never rebuilt from its stream.
	// Cloned, not mutated: a handler may hand out the same object twice.
	if (!res.headers.has("content-type")) {
		const copy = res.clone();
		try {
			addHeaders(copy.headers);
			// Stops a streamed body from buffering into the unread original.
			void res.body?.cancel().catch(() => {});
			return copy;
		} catch {
			// Immutable headers (a proxied fetch on edge): rebuild from the copy.
			res = copy;
		}
	}

	const headers = new Headers(res.headers);
	addHeaders(headers);
	return new Response(res.body, {
		status: res.status,
		statusText: res.statusText,
		headers,
	});
}
