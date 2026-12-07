import { defineMiddleware } from "../../../../src/middleware/index.ts";

export default defineMiddleware(async (_req, _ctx, next) => {
	const res = await next();
	res.headers.set("x-conformance-mw", "1");
	return res;
});
