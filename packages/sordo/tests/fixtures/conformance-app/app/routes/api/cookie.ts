import type { SordoContext } from "../../../../../../src/middleware/index.ts";

export function GET(_req: Request, ctx: SordoContext): Response {
	(ctx.cookies as { set(name: string, value: string): void }).set(
		"session",
		"abc",
	);
	return ctx.json({ ok: true });
}
