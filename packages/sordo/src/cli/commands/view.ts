import type { CliContext } from "../index.ts";
import { EXIT, log } from "../log.ts";
import { runAdd } from "./add.ts";

// `sordo view <component>` — alias for `sordo add --view`. Read-only.
export async function runView(
	argv: string[],
	ctx: CliContext,
): Promise<number> {
	if (argv.every((a) => a.startsWith("-"))) {
		log.error("usage: sordo view <component>");
		return EXIT.USAGE;
	}
	return runAdd(["--view", ...argv], ctx);
}
