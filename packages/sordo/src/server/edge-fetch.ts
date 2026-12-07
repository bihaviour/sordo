import { validateRequiredEnv } from "../config/env.ts";
import { runtimeEnv } from "../internal/runtime.ts";
import { resolveRequestId } from "../middleware/request-id.ts";
import { type Compiled, compilePatterns, dispatch } from "../router/match.ts";
import type { BunRoutes } from "../types.ts";
import { internalErrorResponse, logRequestError } from "./errors.ts";

export interface EdgeFetchOptions {
	routes: BunRoutes;
	fallback: (req: Request) => Promise<Response>;
	matchAsset?: (req: Request) => Response | null;
	requiredEnv?: string[];
}

interface ExecutionContext {
	waitUntil(p: Promise<unknown>): void;
}

export type EdgeFetch = (
	req: Request,
	env?: Record<string, unknown>,
	execCtx?: ExecutionContext,
) => Promise<Response>;

// The Worker's `fetch`. Nothing escapes it (#116): a throw anywhere below is
// logged with the request id and answered with a plain 500, instead of
// surfacing as the platform's error page. `env.required` is checked once per
// isolate, against the bindings of its first request (spec 08).
export function createEdgeFetch(opts: EdgeFetchOptions): EdgeFetch {
	const compiled: Compiled[] = compilePatterns(opts.routes);
	const required = opts.requiredEnv ?? [];
	let envChecked = required.length === 0;
	let envError: Error | null = null;

	return async (req, env = {}, execCtx) => {
		try {
			if (!envChecked) {
				envChecked = true;
				try {
					validateRequiredEnv(required, {
						...runtimeEnv(),
						...stringVars(env),
					});
				} catch (err) {
					envError = err as Error;
				}
			}
			if (envError) {
				const id = resolveRequestId(req);
				logRequestError(req, envError, id);
				return internalErrorResponse(id);
			}
			const asset = opts.matchAsset?.(req);
			if (asset) return asset;
			const hit = await dispatch(opts.routes, req, { env, execCtx }, compiled);
			if (hit) return hit;
			return await opts.fallback(Object.assign(req, { env, execCtx }));
		} catch (err) {
			const id = resolveRequestId(req);
			logRequestError(req, err, id);
			return internalErrorResponse(id);
		}
	};
}

function stringVars(env: Record<string, unknown>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(env)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}
