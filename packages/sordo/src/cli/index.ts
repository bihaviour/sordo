import { isAbsolute, resolve } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { runBuild } from "./build.ts";
import { runDeploy } from "./commands/deploy.ts";
import { runMigrate } from "./commands/migrate.ts";
import { runSecret } from "./commands/secret.ts";
import { runUpgrade } from "./commands/upgrade.ts";
import { COMMANDS, checkArgs, commandHelp } from "./commands-table.ts";
import { REEXEC_FLAG, runDev } from "./dev.ts";
import { runDoctor } from "./doctor.ts";
import { EXIT, log, setVerbose } from "./log.ts";
import { runRun } from "./run.ts";
import { notifyUpdate } from "./update-check.ts";

const FRAMEWORK_VERSION = (pkg as { version: string }).version;

export interface CliContext {
	cwd: string;
	configPath?: string;
	verbose: boolean;
}

export interface GlobalFlags extends CliContext {
	noUpdateCheck: boolean;
	rest: string[];
}

// `null` means a long-running dev server now owns the process: don't exit.
export async function main(argv: string[]): Promise<number | null> {
	const globals = extractGlobals(argv);
	setVerbose(globals.verbose);

	let [cmd, ...rest] = globals.rest;

	if (cmd === "--version" || cmd === "-v") {
		log.info(FRAMEWORK_VERSION);
		return EXIT.OK;
	}

	// `sordo help <command>` is the same as `sordo <command> --help`.
	if (cmd === "help" && rest[0] !== undefined) {
		cmd = rest[0];
		rest = ["--help"];
	}

	if (cmd === undefined || cmd === "help" || cmd === "--help" || cmd === "-h") {
		printHelp();
		return EXIT.OK;
	}

	// Before anything with a side effect: `--help` and typos must never build,
	// deploy or install (cli/01-entry).
	const check = checkArgs(cmd, rest);
	if (check && "help" in check) {
		process.stdout.write(commandHelp(cmd));
		return EXIT.OK;
	}
	if (check) {
		log.error(`sordo ${cmd}: ${check.error} (see \`sordo ${cmd} --help\`)`);
		return EXIT.USAGE;
	}

	const ctx: CliContext = {
		cwd: globals.cwd,
		configPath: globals.configPath,
		verbose: globals.verbose,
	};

	// Prints from cache (instant) and refreshes in the background; never blocks.
	// Skipped in the re-exec'd dev child: the parent already printed it, and
	// `bun --hot` would repeat it on every edit.
	if (process.env[REEXEC_FLAG] !== "1") {
		await notifyUpdate(FRAMEWORK_VERSION, globals.noUpdateCheck);
	}

	switch (cmd) {
		case "dev":
			return runDev(rest, ctx);
		case "build":
			return runBuild(rest, ctx);
		case "start": {
			const { runStart } = await import("./start.ts");
			return runStart(rest, ctx);
		}
		case "run":
			return runRun(rest, ctx);
		case "deploy":
			return runDeploy(rest, ctx);
		case "secret":
			return runSecret(rest, ctx);
		case "doctor":
			return runDoctor(rest, ctx);
		// Import the UI commands lazily so `dev`/`build`/`deploy`/`secret`
		// don't load them.
		case "add": {
			const { runAdd } = await import("./commands/add.ts");
			return runAdd(rest, ctx);
		}
		case "ui": {
			const { runUi } = await import("./commands/ui.ts");
			return runUi(rest, ctx);
		}
		case "view": {
			const { runView } = await import("./commands/view.ts");
			return runView(rest, ctx);
		}
		case "update": {
			const { runUpdate } = await import("./commands/update.ts");
			return runUpdate(rest, ctx);
		}
		case "upgrade":
			return runUpgrade(rest, ctx);
		case "migrate":
			return runMigrate(rest, ctx);
		default:
			log.error(`unknown command: ${cmd}`);
			printHelp();
			return EXIT.USAGE;
	}
}

function extractGlobals(argv: string[]): GlobalFlags {
	const rest: string[] = [];
	let cwd = process.cwd();
	let configPath: string | undefined;
	let verbose = false;
	let noUpdateCheck = false;

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === undefined) continue;
		if (a === "--cwd") {
			const v = argv[++i];
			if (v !== undefined) cwd = absolutize(v);
		} else if (a.startsWith("--cwd=")) {
			cwd = absolutize(a.slice(6));
		} else if (a === "--config") {
			const v = argv[++i];
			if (v !== undefined) configPath = absolutize(v);
		} else if (a.startsWith("--config=")) {
			configPath = absolutize(a.slice(9));
		} else if (a === "--verbose") {
			verbose = true;
		} else if (a === "--no-update-check") {
			noUpdateCheck = true;
		} else {
			rest.push(a);
		}
	}
	return { cwd, configPath, verbose, noUpdateCheck, rest };
}

function absolutize(p: string): string {
	return isAbsolute(p) ? p : resolve(process.cwd(), p);
}

function printHelp(): void {
	const commands = Object.entries(COMMANDS)
		.map(([name, spec]) => `  ${name.padEnd(8)} ${spec.summary}`)
		.join("\n");
	process.stdout.write(`sordo — Bun-native full-stack meta-framework

Usage:
  sordo <command> [flags]

Commands:
${commands}
  help     Show this message.

Run \`sordo <command> --help\` for a command's flags.

Global flags:
  --cwd <path>        Project root (default: process.cwd()).
  --config <path>     Explicit config file (default: discovery in cwd).
  --verbose           Verbose diagnostics (include stacks).
  --no-update-check   Skip the "update available" banner.
  --version, -v       Print version.
  --help,    -h       Show this message.
`);
}
