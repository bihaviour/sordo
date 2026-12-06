import { xxh64 } from "./hash.ts";

export interface BuiltAsset {
	src: string; // absolute source path
	dest: string; // absolute destination path
	publicPath: string; // URL path under /_sordo/assets/
	hash: string;
}

export interface CopyAssetsOptions {
	/** When false, enumerate + hash assets but do not write them to outDir.
	 * Compile mode embeds assets into the binary, so the disk copy is skipped. */
	write?: boolean;
}

export async function copyAssets(
	appDir: string,
	outDir: string,
	options: CopyAssetsOptions = {},
): Promise<BuiltAsset[]> {
	const write = options.write ?? true;
	const publicDir = `${appDir.replace(/\/+$/, "")}/public`;
	const destDir = `${outDir.replace(/\/+$/, "")}/assets`;
	const glob = new Bun.Glob("**/*");
	const out: BuiltAsset[] = [];

	try {
		// dot: /.well-known/* has to be served; other dotfiles (.gitkeep,
		// .env, editor state) are never published.
		for await (const rel of glob.scan({
			cwd: publicDir,
			onlyFiles: true,
			dot: true,
		})) {
			if (isHiddenPath(rel)) continue;
			const src = `${publicDir}/${rel}`;
			const bytes = await Bun.file(src).bytes();
			const hash = xxh64(bytes);
			const dest = `${destDir}/${rel}`;
			if (write) await Bun.write(dest, bytes);
			out.push({
				src,
				dest,
				publicPath: `/_sordo/assets/${rel}`,
				hash,
			});
		}
	} catch (err) {
		const msg = (err as Error)?.message ?? "";
		if (/ENOENT|no such file/i.test(msg)) return [];
		throw err;
	}

	return out;
}

function isHiddenPath(rel: string): boolean {
	const parts = rel.split("/");
	const start = parts[0] === ".well-known" ? 1 : 0;
	return parts.slice(start).some((p) => p.startsWith("."));
}
