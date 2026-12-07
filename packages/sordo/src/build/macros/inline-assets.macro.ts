import type { InlineAsset } from "../../server/inline-assets.ts";

// Bun macro: reads the build's client outputs (listed in a JSON file the build
// writes) and inlines their bytes into the server bundle, so the bun and edge
// servers serve them with no filesystem access at runtime.
//   import { INLINE_ASSETS } from "...inline-assets.macro.ts" with { type: "macro" }
//   const A = await INLINE_ASSETS("/abs/out/inline-assets.json")
export async function INLINE_ASSETS(
	listPath: string,
): Promise<Record<string, InlineAsset>> {
	const list = (await Bun.file(listPath).json()) as Array<{
		url: string;
		path: string;
		mutable?: boolean;
		etag?: string;
		aliases?: string[];
	}>;
	const out: Record<string, InlineAsset> = {};
	for (const { url, path, mutable, etag, aliases } of list) {
		const file = Bun.file(path);
		const type = file.type || "application/octet-stream";
		out[url] = {
			...(type.startsWith("text/")
				? { type, body: await file.text(), base64: false }
				: {
						type,
						body: Buffer.from(await file.arrayBuffer()).toString("base64"),
						base64: true,
					}),
			...(mutable ? { mutable } : {}),
			...(etag ? { etag } : {}),
			...(aliases ? { aliases } : {}),
		};
	}
	return out;
}
