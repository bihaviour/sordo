import type { AiContext } from "../ai/types.ts";
import { publicEnv } from "../config/env.ts";
import { bunGlobal, runtimeEnv } from "../internal/runtime.ts";
import { CookieJar } from "./cookie-jar.ts";
import { finalizeResponse } from "./cookies.ts";
import { resolveRequestId } from "./request-id.ts";
import {
	htmlResponse,
	jsonResponse,
	redirectResponse,
} from "./response-helpers.ts";

// Apps augment this to type their Worker bindings on the edge target:
//   declare module "@sordo/core/middleware" { interface SordoBindings { CMS: Fetcher } }
// biome-ignore lint/suspicious/noEmptyInterface: declaration-merging seam
export interface SordoBindings {}

export interface SordoContext {
	params: Record<string, string>;
	// Framework-generated correlation id, populated before user middleware runs.
	// User middleware/plugins read it; they MUST NOT re-generate it.
	requestId: string;
	cookies: unknown;
	// Process env merged with the string vars/secrets from the Worker env on edge.
	env: Record<string, string | undefined>;
	// Raw Worker env (KV/R2/D1/service bindings) on edge; empty object on bun.
	bindings: SordoBindings;
	// Extends the request lifetime on edge; awaits nothing and swallows nothing on bun.
	waitUntil(p: Promise<unknown>): void;
	aiContext?: AiContext;
	csrf?: { token(): string; verify(t: string | null): boolean };
	vars: Record<string, unknown>;
	url: URL;
	json(body: unknown, init?: ResponseInit): Response;
	html(body: string | ReadableStream, init?: ResponseInit): Response;
	redirect(to: string, status?: 301 | 302 | 303 | 307 | 308): Response;
	// Responds 404 with the app's `app/routes/_404.tsx` page, or plain text if none.
	notFound(): Response | Promise<Response>;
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
	renderNotFound?: (req: Request, ctx: SordoContext) => Promise<Response>,
): SordoContext {
	let urlCache: URL | null = null;
	let cookiesCache: unknown;
	const { env: workerEnv, execCtx } = req as unknown as {
		env?: unknown;
		execCtx?: { waitUntil?: (p: Promise<unknown>) => void };
	};
	const bindings = (
		workerEnv && typeof workerEnv === "object" ? workerEnv : {}
	) as SordoBindings;
	const env: Record<string, string | undefined> = {
		...publicEnv(),
		...runtimeEnv(),
	};
	for (const [k, v] of Object.entries(bindings)) {
		if (typeof v === "string") env[k] = v;
	}

	const ctx: SordoContext = {
		params,
		requestId: resolveRequestId(req),
		get cookies() {
			if (cookiesCache === undefined) {
				const anyReq = req as unknown as { cookies?: unknown };
				if (anyReq.cookies != null) {
					cookiesCache = anyReq.cookies;
				} else {
					// Bun's `fetch:` catch-all (404 fallback) and non-Bun runtimes (edge)
					// don't populate req.cookies. Synthesize one from the Cookie header so
					// middleware can read/set cookies on every path.
					const header = req.headers.get("cookie") ?? "";
					const Ctor = bunGlobal()?.CookieMap;
					cookiesCache = Ctor ? new Ctor(header) : new CookieJar(header);
				}
			}
			return cookiesCache;
		},
		env,
		bindings,
		waitUntil(p) {
			if (typeof execCtx?.waitUntil === "function") {
				execCtx.waitUntil(p);
			} else {
				p.catch(() => {});
			}
		},
		vars: {},
		get url() {
			if (!urlCache) urlCache = new URL(req.url);
			return urlCache;
		},
		json: jsonResponse,
		html: htmlResponse,
		redirect: redirectResponse,
		notFound() {
			return renderNotFound
				? renderNotFound(req, ctx)
				: new Response("Not Found", { status: 404 });
		},
	};
	return ctx;
}

export { finalizeResponse };
