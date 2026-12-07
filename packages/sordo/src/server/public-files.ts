// app/public on the bun target and in dev: served from disk at the site root,
// with /_sordo/assets/<name> kept as an alias (#106). The file list is fixed by
// the caller, so a production server never scans the directory.
import type { BunRoutes } from "../types.ts";

export interface PublicFile {
	// Path below public/.
	rel: string;
	// Content hash; lets revalidating clients get a 304 instead of the body.
	etag?: string;
}

const PREFIXES = ["/", "/_sordo/assets/"];

// Every pathname a client may use for a public file. Browsers leave `@`, `+`
// and the like literal; other clients percent-encode them.
export function publicUrls(rel: string): string[] {
	const literal = rel
		.replace(/%/g, "%25")
		.replace(/\?/g, "%3F")
		.replace(/#/g, "%23");
	const encoded = rel.split("/").map(encodeURIComponent).join("/");
	const urls = PREFIXES.flatMap((prefix) =>
		[literal, encoded].map(
			(form) => new URL(prefix + form, "http://x").pathname,
		),
	);
	return [...new Set(urls)];
}

export function publicFileRoutes(dir: string, files: PublicFile[]): BunRoutes {
	const routes: BunRoutes = {};
	for (const { rel, etag } of files) {
		const serve = (req: Request): Response => {
			const headers: Record<string, string> = {
				"cache-control": "public, max-age=0, must-revalidate",
			};
			if (etag) {
				headers.etag = `"${etag}"`;
				const seen = req.headers.get("if-none-match")?.split(",");
				if (seen?.some((t) => t.trim().replace(/^W\//, "") === headers.etag)) {
					return new Response(null, { status: 304, headers });
				}
			}
			return new Response(Bun.file(`${dir}/${rel}`), { headers });
		};
		for (const url of publicUrls(rel)) {
			// A `*` or a leading `:` would register a pattern, not a literal path.
			if (url.includes("*") || url.includes("/:")) continue;
			routes[url] = {
				GET: serve,
				HEAD: serve,
			} as unknown as BunRoutes[string];
		}
	}
	return routes;
}
