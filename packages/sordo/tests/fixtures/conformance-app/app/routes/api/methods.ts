import type { SordoContext } from "../../../../../../src/middleware/index.ts";

export function GET(_req: Request, ctx: SordoContext): Response {
	return ctx.json({ method: "GET" });
}

export function POST(_req: Request, ctx: SordoContext): Response {
	return ctx.json({ method: "POST" });
}
