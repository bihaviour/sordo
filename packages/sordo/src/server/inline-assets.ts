// Build-time-inlined client outputs: hashed island/page chunks, the CSS sheet
// and its url() assets.
// Kept free of Bun APIs: the edge worker imports this too.
export interface InlineAsset {
	type: string;
	body: string;
	base64: boolean;
	// public/ files keep their names, so they must not be cached as immutable.
	mutable?: boolean;
}

// URLs carry a content hash, so a cached copy never goes stale.
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, max-age=0, must-revalidate";

export function inlineAssetResponse(asset: InlineAsset): Response {
	const body = asset.base64
		? Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0))
		: asset.body;
	return new Response(body, {
		headers: {
			"content-type": asset.type,
			"cache-control": asset.mutable ? REVALIDATE : IMMUTABLE,
		},
	});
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
	return asset ? inlineAssetResponse(asset) : null;
}
