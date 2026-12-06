import { collectClientChunks } from "../build/embedded.ts";
import { xxh64 } from "../build/hash.ts";
import type {
	Adapter,
	AdapterBuildInput,
	AdapterContext,
	EmittedArtifacts,
} from "./types.ts";

// Emits a portable WinterCG / workerd-style Worker module. The framework stays
// vendor-neutral: no wrangler.toml, vercel.json, etc. — those belong to deploy
// plugins. The bundled server entry already wraps itself in
// `export default { fetch }` via build/server-entry.ts::bootForEdge.
export const edgeAdapter: Adapter = {
	name: "edge",
	buildTarget: "browser",
	async emit(
		input: AdapterBuildInput,
		ctx: AdapterContext,
	): Promise<EmittedArtifacts> {
		// Surface the worker module under a predictable name. Bun.build wrote it as
		// `<outDir>/server/server-entry.js`; we re-emit it at `<outDir>/worker.js`
		// (`.sordo/worker.js` by default, not `dist/`) so deploy plugins and ad-hoc CLIs
		// (`wrangler deploy <file>`) can find a predictable path.
		const workerPath = `${ctx.outDir}/worker.js`;
		if (!input.serverEntryOut) {
			// Edge never compiles, so stage-1 Bun.build always runs and sets this.
			throw new Error(
				"sordo build: edge target requires a bundled server entry",
			);
		}
		const bytes = await Bun.file(input.serverEntryOut).bytes();
		await Bun.write(workerPath, bytes);
		const extraFiles = [workerPath];
		if (ctx.edgeAssets === "external") {
			extraFiles.push(
				await writeExternalAssets(input, `${ctx.outDir}/worker-assets`),
			);
		}
		return {
			serverEntry: workerPath,
			assets: input.assets,
			extraFiles,
		};
	},
};

// Lays files out so the directory root maps 1:1 to URL paths — point Workers
// static assets (`assets.directory`) at it. Client chunks are content-hashed by
// the client build; public/ files keep their names, the manifest records hashes.
// public/ is mounted at the root (favicon.ico, robots.txt, .well-known/) and
// also kept under /_sordo/assets/, the URL every other mode serves it at.
// Workers assets are content-addressed, so the second copy uploads nothing.
async function writeExternalAssets(
	input: AdapterBuildInput,
	dir: string,
): Promise<string> {
	await Bun.$`rm -rf ${dir}`.quiet();
	const manifest: Record<string, { hash: string; bytes: number }> = {};
	const rootFiles = input.assets.map((a) => ({
		url: a.publicPath.replace(/^\/_sordo\/assets\//, "/"),
		src: a.src,
	}));
	const reserved = new Set(["/_headers", "/manifest.json"]);
	const files: { url: string; src: string }[] = [
		...(input.clientOutDir
			? await collectClientChunks(input.clientOutDir)
			: []),
		...input.assets.map((a) => ({ url: a.publicPath, src: a.src })),
		...rootFiles.filter((f) => !reserved.has(f.url)),
	];
	for (const { url, src } of files) {
		const bytes = await Bun.file(src).bytes();
		await Bun.write(`${dir}${url}`, bytes);
		record(manifest, url, bytes);
	}
	// Workers static assets reads `_headers`; client URLs carry a content hash.
	// A public/_headers is kept, with the framework's rule appended.
	const userHeaders = rootFiles.find((f) => f.url === "/_headers");
	const ownHeaders =
		"/_sordo/client/*\n  Cache-Control: public, max-age=31536000, immutable\n";
	const headers = userHeaders
		? `${(await Bun.file(userHeaders.src).text()).replace(/\n*$/, "\n\n")}${ownHeaders}`
		: ownHeaders;
	await Bun.write(`${dir}/_headers`, headers);
	if (userHeaders)
		record(manifest, "/_headers", new TextEncoder().encode(headers));
	const userManifest = rootFiles.find((f) => f.url === "/manifest.json");
	if (userManifest) {
		record(
			manifest,
			"/manifest.json",
			await Bun.file(userManifest.src).bytes(),
		);
	}
	const manifestJson = JSON.stringify(manifest, null, 2);
	await Bun.write(`${dir}/_sordo/manifest.json`, manifestJson);
	// The root copy is what deploy plugins probe for; a public/manifest.json
	// (a web app manifest) takes the root path instead.
	await Bun.write(
		`${dir}/manifest.json`,
		userManifest ? Bun.file(userManifest.src) : manifestJson,
	);
	return dir;
}

function record(
	manifest: Record<string, { hash: string; bytes: number }>,
	url: string,
	bytes: Uint8Array,
): void {
	manifest[url] = { hash: xxh64(bytes), bytes: bytes.byteLength };
}
