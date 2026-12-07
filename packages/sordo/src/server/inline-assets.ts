// Build-time-inlined client outputs: hashed island/page chunks, the CSS sheet
// and its url() assets.
// Kept free of Bun APIs: the edge worker imports this too.
export interface InlineAsset {
	type: string;
	body: string;
	base64: boolean;
	// public/ files keep their names, so they must not be cached as immutable.
	mutable?: boolean;
	// Content hash; lets revalidating clients get a 304 instead of the body.
	etag?: string;
	// Further URLs for the same bytes, so they are inlined only once.
	aliases?: string[];
}

export function withAliases(
	assets: Record<string, InlineAsset>,
): Record<string, InlineAsset> {
	const out = { ...assets };
	for (const asset of Object.values(assets)) {
		for (const url of asset.aliases ?? []) out[url] = asset;
	}
	return out;
}

// URLs carry a content hash, so a cached copy never goes stale.
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, max-age=0, must-revalidate";

export function inlineAssetResponse(
	asset: InlineAsset,
	req?: Request,
): Response {
	const headers: Record<string, string> = {
		"content-type": asset.type,
		"cache-control": asset.mutable ? REVALIDATE : IMMUTABLE,
	};
	if (asset.etag) {
		const etag = `"${asset.etag}"`;
		headers.etag = etag;
		const inm = req?.headers.get("if-none-match");
		if (inm?.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
			return new Response(null, { status: 304, headers });
		}
	}
	const body = asset.base64
		? Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0))
		: asset.body;
	return new Response(body, { headers });
}

export function inlineAssetRoutes(
	assets: Record<string, InlineAsset>,
): Record<string, Response> {
	const out: Record<string, Response> = {};
	for (const [url, asset] of Object.entries(assets)) {
		out[url] = inlineAssetResponse(asset);
	}
	return out;
}

export function matchInlineAsset(
	assets: Record<string, InlineAsset>,
	req: Request,
): Response | null {
	if (req.method !== "GET" && req.method !== "HEAD") return null;
	const asset = assets[new URL(req.url).pathname];
	return asset ? inlineAssetResponse(asset, req) : null;
}
