import type { SordoContext } from "../../../../../src/types.ts";

export function GET() {
	return new Response("<urlset/>", {
		headers: { "Content-Type": "application/xml" },
	});
}

export function POST(_req: Request, ctx: SordoContext) {
	return ctx.notFound();
}
