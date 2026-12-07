import { expect, spyOn, test } from "bun:test";
import {
	type InlineAsset,
	matchInlineAsset,
	withAliases,
} from "../../src/server/inline-assets.ts";
import { publicUrls } from "../../src/server/public-files.ts";

const BYTES = new Uint8Array([0, 1, 127, 128, 255]);

function assetsFor(rel: string): Record<string, InlineAsset> {
	const [url = "", ...aliases] = publicUrls(rel);
	return withAliases({
		[url]: {
			type: "image/png",
			body: Buffer.from(BYTES).toString("base64"),
			base64: true,
			aliases,
		},
	});
}

const get = (assets: Record<string, InlineAsset>, path: string) =>
	matchInlineAsset(assets, new Request(`http://x${path}`));

test("a binary asset is decoded once, whichever URL asks for it (#117)", async () => {
	const assets = assetsFor("a.png");
	const decode = spyOn(globalThis, "atob");
	try {
		for (const path of ["/a.png", "/a.png", "/_sordo/assets/a.png"]) {
			const res = get(assets, path);
			expect(new Uint8Array((await res?.arrayBuffer()) ?? [])).toEqual(BYTES);
		}
		expect(decode).toHaveBeenCalledTimes(1);
	} finally {
		decode.mockRestore();
	}
});

test("a name is found however the client encodes it (#118)", () => {
	const assets = assetsFor("img/logo@2x+a,b;c=d&e$f:g h.png");
	for (const path of [
		"/img/logo@2x+a,b;c=d&e$f:g%20h.png",
		"/img/logo%402x%2Ba%2Cb%3Bc%3Dd%26e%24f%3Ag%20h.png",
		"/img/logo@2x%2ba,b%3bc=d&e$f:g%20h.png",
		"/_sordo/assets/img/logo%402x+a,b;c=d&e$f:g%20h.png",
	]) {
		expect({ path, status: get(assets, path)?.status }).toEqual({
			path,
			status: 200,
		});
	}
});

test("decoding never invents a separator or throws on a bad escape", () => {
	const assets = assetsFor("img/a.png");
	expect(get(assets, "/img%2Fa.png")).toBeNull();
	expect(get(assets, "/img/%E0%A4%A")).toBeNull();
	expect(get(assets, "/constructor")).toBeNull();
});
