import { resolve } from "node:path";
import { loadConfig } from "../config/load.ts";
import type { CliContext } from "./index.ts";
import { EXIT, log } from "./log.ts";

export interface StartArgs {
	port?: number;
	outDir?: string;
}

// Runs the production server from the last `sordo build`: the compiled binary
// when the build used --compile, otherwise the bundled server entry.
export async function runStart(
	argv: string[],
	ctx: CliContext = { cwd: process.cwd(), verbose: false },
): Promise<number> {
	let args: StartArgs;
	try {
		args = parseStartArgs(argv, ctx.cwd);
	} catch (err) {
		log.error((err as Error).message);
		return EXIT.USAGE;
	}

	let config: Awaited<ReturnType<typeof loadConfig>>["config"];
	try {
		({ config } = await loadConfig({
			cwd: ctx.cwd,
			configPath: ctx.configPath,
		}));
	} catch (err) {
		log.error((err as Error)?.message ?? String(err));
		return EXIT.ERROR;
	}

	if (config.target === "edge") {
		log.error(
			"sordo start runs the bun target. An edge build (.sordo/worker.js) runs on its platform: e.g. `wrangler dev` with main = the built worker.js.",
		);
		return EXIT.USAGE;
	}

	const outDir = args.outDir ?? config.outDir;
	const cmd = await resolveServerCommand(outDir);
	if (!cmd) {
		log.error(
			`sordo start: no build found in ${outDir}. Run \`sordo build\` first.`,
		);
		return EXIT.ERROR;
	}

	const env: Record<string, string | undefined> = {
		...process.env,
		NODE_ENV: process.env.NODE_ENV ?? "production",
	};
	if (args.port !== undefined) env.PORT = String(args.port);

	const proc = Bun.spawn(cmd, {
		cwd: ctx.cwd,
		env,
		stdio: ["inherit", "inherit", "inherit"],
	});
	const forward = (sig: NodeJS.Signals) => () => proc.kill(sig);
	process.on("SIGINT", forward("SIGINT"));
	process.on("SIGTERM", forward("SIGTERM"));
	return await proc.exited;
}

export async function resolveServerCommand(
	outDir: string,
): Promise<string[] | null> {
	const bin = `${outDir}/server-bin`;
	if (await Bun.file(bin).exists()) return [bin];
	const entry = `${outDir}/server/server-entry.js`;
	if (await Bun.file(entry).exists()) return [process.execPath, entry];
	return null;
}

export function parseStartArgs(argv: string[], cwd: string): StartArgs {
	const out: StartArgs = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === undefined) continue;
		let port: string | undefined;
		if (a === "--port" || a === "-p") port = argv[++i];
		else if (a.startsWith("--port=")) port = a.slice(7);
		else if (a === "--out") out.outDir = resolve(cwd, String(argv[++i]));
		else if (a.startsWith("--out=")) out.outDir = resolve(cwd, a.slice(6));
		else throw new Error(`sordo start: unknown flag ${a}`);
		if (port !== undefined) {
			const n = Number(port);
			if (!Number.isInteger(n) || n < 0 || n > 65535) {
				throw new Error(`sordo start: invalid --port ${port}`);
			}
			out.port = n;
		}
	}
	return out;
}
