import type { Middleware } from "../middleware/index.ts";
import { type CreateAiContextOptions, createAiContext } from "./context.ts";

// Populates ctx.aiContext on every request. Registered by `createRouter` and the
// built server entry when the app defines agents or tools.
export function createAiContextMiddleware(
	defaults: CreateAiContextOptions = {},
): Middleware {
	return async (req, ctx, next) => {
		if (!ctx.aiContext) {
			ctx.aiContext = createAiContext({
				...defaults,
				// Reuse the composer-generated correlation id so logs/agent traces
				// line up: ctx.aiContext.requestId === ctx.requestId.
				requestId: defaults.requestId ?? ctx.requestId,
				signal: req.signal,
				// ctx.env carries the Worker's secrets on edge.
				apiKey: defaults.apiKey ?? ctx.env.ANTHROPIC_API_KEY,
			});
		}
		return next();
	};
}
