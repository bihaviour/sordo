import type { SordoContext } from "../../../../../../src/middleware/index.ts";

type Cookies = {
	get(name: string): string | null;
	set(name: string, value: string): void;
};

export function GET(_req: Request, ctx: SordoContext): Response {
	const cookies = ctx.cookies as Cookies;
	const seen = cookies.get("seen");
	cookies.set("visited", "1");
	return ctx.json({ seen });
}
