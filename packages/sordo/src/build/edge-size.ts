export interface EdgeSizeFile {
	publicPath: string;
	bytes: number;
}

export interface EdgeSizeReport {
	workerBytes: number;
	/** gzipped bytes of public/ files inlined into worker.js (0 in external mode). */
	publicBytes: number;
	/** Inlined public/ files, largest first. */
	files: EdgeSizeFile[];
	level: "ok" | "warn" | "error";
}

export interface EdgeSizeInput {
	workerPath: string;
	assets: ReadonlyArray<{ src: string; publicPath: string }>;
	inline: boolean;
	warnBytes: number;
	maxBytes: number;
}

async function gzSize(path: string): Promise<number> {
	try {
		return Bun.gzipSync(await Bun.file(path).bytes()).byteLength;
	} catch {
		return 0;
	}
}

export async function analyzeEdgeSize(
	input: EdgeSizeInput,
): Promise<EdgeSizeReport> {
	const workerBytes = await gzSize(input.workerPath);
	const files = input.inline
		? (
				await Promise.all(
					input.assets.map(async (a) => ({
						publicPath: a.publicPath,
						bytes: await gzSize(a.src),
					})),
				)
			).sort((a, b) => b.bytes - a.bytes)
		: [];
	const publicBytes = files.reduce((n, f) => n + f.bytes, 0);
	const level =
		workerBytes > input.maxBytes
			? "error"
			: workerBytes >= input.warnBytes
				? "warn"
				: "ok";
	return { workerBytes, publicBytes, files, level };
}
