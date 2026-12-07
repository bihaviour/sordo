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
	return new Response(asset.base64 ? decoded(asset) : asset.body, { headers });
}

// Decoding costs CPU in proportion to the file (a few MB is far past a Worker's
// budget), so each asset is decoded once per isolate (#117).
const decodedBodies = new WeakMap<InlineAsset, Uint8Array<ArrayBuffer>>();

function decoded(asset: InlineAsset): Uint8Array<ArrayBuffer> {
	let bytes = decodedBodies.get(asset);
	if (!bytes) {
		const binary = atob(asset.body);
		bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		decodedBodies.set(asset, bytes);
	}
	return bytes;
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
	const asset = lookup(assets, new URL(req.url).pathname);
	return asset ? inlineAssetResponse(asset, req) : null;
}

const indexes = new WeakMap<
	Record<string, InlineAsset>,
	Map<string, InlineAsset>
>();

// Clients differ in what they percent-encode (`logo@2x.png` or `logo%402x.png`),
// so a miss is compared again by decoded pathname (#118).
function lookup(
	assets: Record<string, InlineAsset>,
	pathname: string,
): InlineAsset | undefined {
	if (Object.hasOwn(assets, pathname)) return assets[pathname];
	const key = canonicalPath(pathname);
	if (key === null) return undefined;
	let index = indexes.get(assets);
	if (!index) {
		index = new Map();
		for (const [url, asset] of Object.entries(assets)) {
			const canonical = canonicalPath(url);
			if (canonical !== null) index.set(canonical, asset);
		}
		indexes.set(assets, index);
	}
	return index.get(key);
}

// Decoded and re-encoded per segment, so an encoded `%2F` never becomes a
// separator. Null for a malformed escape; the router answers that with a 400.
function canonicalPath(pathname: string): string | null {
	try {
		return pathname
			.split("/")
			.map((s) => encodeURIComponent(decodeURIComponent(s)))
			.join("/");
	} catch {
		return null;
	}
}
