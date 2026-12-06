import type { AiContext } from "../ai/types.ts";
import { finalizeResponse } from "./cookies.ts";
import { resolveRequestId } from "./request-id.ts";
import {
	htmlResponse,
	jsonResponse,
	redirectResponse,
} from "./response-helpers.ts";

export interface SordoContext {
	params: Record<string, string>;
	// Framework-generated correlation id, populated before user middleware runs.
	// User middleware/plugins read it; they MUST NOT re-generate it.
	requestId: string;
	cookies: unknown;
	env: Record<string, string | undefined>;
	aiContext?: AiContext;
	csrf?: { token(): string; verify(t: string | null): boolean };
	vars: Record<string, unknown>;
	url: URL;
	json(body: unknown, init?: ResponseInit): Response;
	html(body: string | ReadableStream, init?: ResponseInit): Response;
	redirect(to: string, status?: 301 | 302 | 303 | 307 | 308): Response;
}

export type Handler = (
	req: Request,
	ctx: SordoContext,
) => Response | Promise<Response>;

export type Middleware = (
	req: Request,
	ctx: SordoContext,
	next: () => Promise<Response>,
) => Promise<Response>;

export function defineMiddleware(m: Middleware): Middleware {
	return m;
}

export function compose(middlewares: Middleware[], handler: Handler): Handler {
	return (req, ctx) => {
		let lastIdx = -1;
		const dispatch = (idx: number): Promise<Response> => {
			if (idx <= lastIdx) {
				return Promise.reject(new Error("next() called multiple times"));
			}
			lastIdx = idx;
			const fn = idx < middlewares.length ? middlewares[idx] : null;
			if (!fn) return Promise.resolve(handler(req, ctx));
			return Promise.resolve(fn(req, ctx, () => dispatch(idx + 1)));
		};
		return dispatch(0);
	};
}

export function makeContext(
	req: Request,
	params: Record<string, string> = {},
): SordoContext {
	let urlCache: URL | null = null;
	let cookiesCache: unknown;
	const env = (typeof Bun !== "undefined" ? Bun.env : process.env) as Record<
		string,
		string | undefined
	>;

	const ctx: SordoContext = {
		params,
		requestId: resolveRequestId(req),
		get cookies() {
			if (cookiesCache === undefined) {
				const anyReq = req as unknown as { cookies?: unknown };
				if (anyReq.cookies != null) {
					cookiesCache = anyReq.cookies;
				} else {
					// Bun's `fetch:` catch-all (404 fallback) doesn't populate req.cookies
					// the way the routes table does. Synthesize one from the Cookie header
					// so middleware can read/set cookies on every path.
					const Ctor = (
						Bun as unknown as { CookieMap?: new (init?: string) => unknown }
					).CookieMap;
					cookiesCache = Ctor
						? new Ctor(req.headers.get("cookie") ?? "")
						: null;
				}
			}
			return cookiesCache;
		},
		env,
		vars: {},
		get url() {
			if (!urlCache) urlCache = new URL(req.url);
			return urlCache;
		},
		json: jsonResponse,
		html: htmlResponse,
		redirect: redirectResponse,
	};
	return ctx;
}

export { finalizeResponse };
