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
async function writeExternalAssets(
	input: AdapterBuildInput,
	dir: string,
): Promise<string> {
	await Bun.$`rm -rf ${dir}`.quiet();
	const manifest: Record<string, { hash: string; bytes: number }> = {};
	const files: { url: string; src: string }[] = [
		...(input.clientOutDir
			? await collectClientChunks(input.clientOutDir)
			: []),
		...input.assets.map((a) => ({ url: a.publicPath, src: a.src })),
	];
	for (const { url, src } of files) {
		const bytes = await Bun.file(src).bytes();
		await Bun.write(`${dir}${url}`, bytes);
		manifest[url] = { hash: xxh64(bytes), bytes: bytes.byteLength };
	}
	// Workers static assets reads `_headers`; client URLs carry a content hash.
	await Bun.write(
		`${dir}/_headers`,
		"/_sordo/client/*\n  Cache-Control: public, max-age=31536000, immutable\n",
	);
	await Bun.write(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
	return dir;
}
