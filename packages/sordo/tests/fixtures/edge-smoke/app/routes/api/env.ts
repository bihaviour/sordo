import type { SordoContext } from "../../../../../../src/middleware/index.ts";

export function GET(_req: Request, ctx: SordoContext): Response {
	return ctx.json({ site: ctx.env.PUBLIC_SMOKE_SITE ?? null });
}
