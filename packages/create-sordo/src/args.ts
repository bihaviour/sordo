// create-sordo's flag table and strict argv parser (cli/18). Unknown flags and
// out-of-range values are errors: nothing is silently replaced by a default.

import type {
	AgentTemplate,
	Deploy,
	ProjectType,
	Target,
	Theme,
} from "./prompts.ts";

// "sordo" stamps the vendored starter; "shadcn" vendors upstream shadcn/ui on a
// whole-tree hydrated demo page.
export type UiKind = "sordo" | "shadcn";

export interface Args {
	name?: string;
	template: AgentTemplate;
	templateExplicit: boolean;
	type: ProjectType;
	typeExplicit: boolean;
	ui: boolean;
	uiExplicit: boolean;
	uiKind: UiKind;
	monorepo: boolean;
	monorepoExplicit: boolean;
	target: Target;
	targetExplicit: boolean;
	theme: Theme;
	deploy: Deploy;
	deployExplicit: boolean;
	install: boolean;
	git: boolean;
	yes: boolean;
	help: boolean;
}

const AGENTS: AgentTemplate[] = ["claude", "codex", "none"];
const TYPES: ProjectType[] = ["frontend", "backend", "fullstack"];
const UI_KINDS: UiKind[] = ["sordo", "shadcn"];
const TARGETS: Target[] = ["bun", "edge", "container"];
export const DEPLOYS: Deploy[] = ["cloudflare", "none"];
const THEMES: Theme[] = ["neutral", "slate", "stone", "zinc"];

export const USAGE = `create-sordo — scaffold a new Sordo project

Usage:
  bunx @sordo/create@latest <name> [options]

Options:
  --agent      claude | codex | none                 (default claude)
  --type       frontend | backend | fullstack        (default fullstack)
  --ui [shadcn] | --no-ui                             (frontend/fullstack; default yes)
                                                      --ui shadcn: upstream shadcn/ui on a hydrated page
  --monorepo | --no-monorepo                          (fullstack only; default no)
  --target     bun | edge | container                (container = fullstack only; default bun)
  --deploy     cloudflare | none                     (edge only; default none)
  --theme      neutral | slate | stone | zinc         (ui only, default neutral)
  --yes, -y                                           (accept all defaults)
  --no-install                                        (skip 'bun install')
  --git                                               (run 'git init' + initial commit)
  --help, -h                                          (show this message)

Examples:
  bunx @sordo/create@latest my-app
  bunx @sordo/create@latest my-app --type backend
  bunx @sordo/create@latest my-app --type fullstack --monorepo --ui --theme slate
  bunx @sordo/create@latest my-app --ui shadcn
  bunx @sordo/create@latest my-app --agent codex
  bunx @sordo/create@latest my-app --agent none
`;

function defaults(): Args {
	return {
		template: "claude",
		templateExplicit: false,
		type: "fullstack",
		typeExplicit: false,
		ui: true,
		uiExplicit: false,
		uiKind: "sordo",
		monorepo: false,
		monorepoExplicit: false,
		target: "bun",
		targetExplicit: false,
		theme: "neutral",
		deploy: "none",
		deployExplicit: false,
		install: true,
		git: false,
		yes: false,
		help: false,
	};
}

function oneOf<T extends string>(
	flag: string,
	value: string | undefined,
	choices: readonly T[],
): T {
	if (value !== undefined && (choices as readonly string[]).includes(value)) {
		return value as T;
	}
	const got = value ? `unknown ${flag} "${value}"` : `${flag} requires a value`;
	throw new Error(`${got} (expected: ${choices.join(", ")})`);
}

const VALUE_FLAGS: Record<string, (out: Args, value?: string) => void> = {
	"--agent": setAgent,
	// The spec-05/09 name for --agent.
	"--template": setAgent,
	"--type": (out, v) => {
		out.type = oneOf("--type", v, TYPES);
		out.typeExplicit = true;
	},
	"--target": (out, v) => {
		out.target = oneOf("--target", v, TARGETS);
		out.targetExplicit = true;
	},
	"--deploy": (out, v) => {
		out.deploy = oneOf("--deploy", v, DEPLOYS);
		out.deployExplicit = true;
	},
	"--theme": (out, v) => {
		out.theme = oneOf("--theme", v, THEMES);
	},
};

function setAgent(out: Args, value?: string): void {
	const raw = value === "claude-code" ? "claude" : value;
	out.template = oneOf("--agent", raw, AGENTS);
	out.templateExplicit = true;
}

const BOOLEAN_FLAGS: Record<string, (out: Args) => void> = {
	"--no-ui": (out) => {
		out.ui = false;
		out.uiExplicit = true;
	},
	"--monorepo": (out) => {
		out.monorepo = true;
		out.monorepoExplicit = true;
	},
	"--no-monorepo": (out) => {
		out.monorepo = false;
		out.monorepoExplicit = true;
	},
	"--no-install": (out) => {
		out.install = false;
	},
	"--git": (out) => {
		out.git = true;
	},
	// Git is opt-in, so this only restates the default.
	"--no-git": (out) => {
		out.git = false;
	},
	"--yes": (out) => {
		out.yes = true;
	},
	"-y": (out) => {
		out.yes = true;
	},
	"--help": (out) => {
		out.help = true;
	},
	"-h": (out) => {
		out.help = true;
	},
	// Spec-09 flags superseded by --type; accepted so old invocations still run.
	"--blank": () => {},
	"--empty": () => {},
	"--demo": () => {},
};

/** Throws with a one-line reason on anything it does not recognise. */
export function parseArgs(argv: string[]): Args {
	const out = defaults();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i] as string;
		if (!a.startsWith("-")) {
			if (out.name !== undefined) {
				throw new Error(`unexpected argument "${a}"`);
			}
			out.name = a;
			continue;
		}
		const eq = a.indexOf("=");
		const flag = eq === -1 ? a : a.slice(0, eq);
		const inline = eq === -1 ? undefined : a.slice(eq + 1);
		const setValue = VALUE_FLAGS[flag];
		const toggle = BOOLEAN_FLAGS[flag];
		if (flag === "--ui") {
			out.ui = true;
			out.uiExplicit = true;
			// Optional value: `--ui shadcn`. Anything else is left for the name.
			const following = argv[i + 1] as UiKind;
			if (inline !== undefined) out.uiKind = oneOf("--ui", inline, UI_KINDS);
			else if (UI_KINDS.includes(following)) {
				out.uiKind = following;
				i++;
			}
		} else if (setValue) {
			setValue(out, inline ?? argv[++i]);
		} else if (toggle && inline === undefined) {
			toggle(out);
		} else {
			throw new Error(`unknown flag ${a} (see --help)`);
		}
	}
	return out;
}
