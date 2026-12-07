// The one place an unhandled request error is logged and turned into a
// response. Production clients get a fixed plain 500; the detail goes to
// stderr with the request id so a platform log (`wrangler tail`, journald) can
// be correlated with the X-Request-Id the client saw.

export function logRequestError(
	req: Request,
	err: unknown,
	requestId?: string,
): void {
	let path = req.url;
	try {
		path = new URL(req.url).pathname;
	} catch {}
	const id = requestId ? ` (request ${requestId})` : "";
	console.error(`[sordo] ${req.method} ${path}${id} failed:`, err);
}

export function internalErrorResponse(requestId?: string): Response {
	const headers: Record<string, string> = {
		"Content-Type": "text/plain; charset=utf-8",
	};
	if (requestId) headers["X-Request-Id"] = requestId;
	return new Response("Internal Server Error", { status: 500, headers });
}

export function badRequestResponse(): Response {
	return new Response("Bad Request", {
		status: 400,
		headers: { "Content-Type": "text/plain; charset=utf-8" },
	});
}

// A path whose percent-escapes do not decode as UTF-8 cannot be routed
// faithfully; the router answers it with 400 instead of throwing.
export function isMalformedPath(pathname: string): boolean {
	try {
		decodeURIComponent(pathname);
		return false;
	} catch {
		return true;
	}
}
