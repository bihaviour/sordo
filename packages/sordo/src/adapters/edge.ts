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
		const assetsDir = `${ctx.outDir}/worker-assets`;
		const manifestPath = `${ctx.outDir}/worker-assets-manifest.json`;
		// A previous external build's output must not be deployed with an inline one.
		await Bun.$`rm -rf ${assetsDir} ${manifestPath}`.quiet();
		if (ctx.edgeAssets === "external") {
			const manifest = await writeExternalAssets(input, assetsDir);
			// Outside the assets directory: everything in there is public (#121).
			await Bun.write(manifestPath, JSON.stringify(manifest, null, 2));
			extraFiles.push(assetsDir, manifestPath);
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
): Promise<Record<string, { hash: string; bytes: number }>> {
	const manifest: Record<string, { hash: string; bytes: number }> = {};
	const rootFiles = input.assets.map((a) => ({
		url: a.publicPath.replace(/^\/_sordo\/assets\//, "/"),
		src: a.src,
	}));
	const files: { url: string; src: string }[] = [
		...(input.clientOutDir
			? await collectClientChunks(input.clientOutDir)
			: []),
		...input.assets.map((a) => ({ url: a.publicPath, src: a.src })),
		...rootFiles.filter((f) => f.url !== "/_headers"),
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
	return manifest;
}

function record(
	manifest: Record<string, { hash: string; bytes: number }>,
	url: string,
	bytes: Uint8Array,
): void {
	manifest[url] = { hash: xxh64(bytes), bytes: bytes.byteLength };
}
