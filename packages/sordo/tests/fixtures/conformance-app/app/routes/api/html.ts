import type { SordoContext } from "../../../../../../src/middleware/index.ts";

export function GET(_req: Request, ctx: SordoContext): Response {
	return ctx.html("<p>html</p>");
}
