// Every command's usage and flags. `main` validates argv against this before a
// command runs, so a flag that is missing here is a usage error even if the
// command's own parser knows it.

export interface FlagSpec {
	name: string;
	alias?: string;
	/** Placeholder for the flag's value; boolean flags have none. */
	value?: string;
	choices?: readonly string[];
	desc: string;
}

export interface CommandSpec {
	summary: string;
	usage: readonly string[];
	flags: readonly FlagSpec[];
	/** Most positional arguments the command takes. */
	positionals: number;
	/** Extra help printed after the flags. */
	details?: string;
	/** Lets this positional index start with "-" (`secret set KEY -s3cr3t`). */
	verbatim?: (positionals: string[]) => boolean;
}

const TARGET: FlagSpec = {
	name: "--target",
	value: "<target>",
	choices: ["bun", "edge"],
	desc: "Override config.target.",
};
const DRY_RUN: FlagSpec = {
	name: "--dry-run",
	desc: "Show what would change without writing.",
};
const FORCE: FlagSpec = { name: "--force", desc: "Overwrite existing files." };
const THEME: FlagSpec = {
	name: "--theme",
	value: "<name>",
	desc: "Base-color preset (neutral|slate|stone|zinc).",
};

export const COMMANDS: Record<string, CommandSpec> = {
	dev: {
		summary: "Start the dev server (bun --hot by default).",
		usage: ["sordo dev [flags]"],
		positionals: 0,
		flags: [
			{
				name: "--port",
				value: "<n>",
				desc: "Port (default: PORT, then config).",
			},
			{ name: "--host", value: "<host>", desc: "Hostname to bind." },
			{ name: "--app", value: "<dir>", desc: "App directory." },
			{ name: "--cold", desc: "Restart with bun --watch instead of --hot." },
			{ name: "--no-open", desc: "Do not open a browser." },
		],
	},
	build: {
		summary: "Produce a production bundle for the configured target.",
		usage: ["sordo build [flags]"],
		positionals: 0,
		flags: [
			TARGET,
			{ name: "--out", value: "<dir>", desc: "Output directory." },
			{ name: "--app", value: "<dir>", desc: "App directory." },
			{ name: "--compile", desc: "Single-file binary (bun target)." },
			{ name: "--dev", desc: "Build in development mode." },
		],
	},
	start: {
		summary: "Run the production server from the last build (bun target).",
		usage: ["sordo start [flags]"],
		positionals: 0,
		flags: [
			{ name: "--port", alias: "-p", value: "<n>", desc: "Port (sets PORT)." },
			{ name: "--out", value: "<dir>", desc: "Build directory to run." },
		],
	},
	run: {
		summary: "Run a workspace task with output caching + affected detection.",
		usage: ["sordo run <task> [flags]"],
		positionals: 1,
		flags: [
			{ name: "--filter", value: "<pattern>", desc: "Only matching packages." },
			{ name: "--affected", desc: "Only packages changed since --since." },
			{ name: "--since", value: "<ref>", desc: "Git ref for --affected." },
			{ name: "--no-cache", desc: "Neither read nor write the cache." },
			{ name: "--force", desc: "Re-run even on a cache hit." },
			{ name: "--dry-run", desc: "Print what would run." },
			{
				name: "--concurrency",
				value: "<n>",
				desc: "Reserved; tasks run in order.",
			},
			{ name: "--remote", desc: "Remote cache (not implemented yet)." },
		],
	},
	deploy: {
		summary: "Build then dispatch to an installed deploy plugin.",
		usage: ["sordo deploy [flags]"],
		positionals: 0,
		flags: [
			TARGET,
			{
				name: "--env",
				value: "<name>",
				desc: "Select a deploy plugin by name.",
			},
			{ name: "--skip-build", desc: "Deploy the last build." },
		],
	},
	secret: {
		summary: "Manage dev-time secrets in the OS keychain.",
		usage: [
			"sordo secret set <key> [value]",
			"sordo secret get <key> [--force]",
			"sordo secret list",
			"sordo secret rm <key>",
			"sordo secret doctor",
		],
		positionals: 3,
		verbatim: (p) => p[0] === "set" && p.length === 2,
		flags: [{ name: "--force", desc: "Let `get` print to a non-TTY stdout." }],
	},
	doctor: {
		summary: "Run project hygiene checks (deps, config, monorepo).",
		usage: ["sordo doctor [flags]"],
		positionals: 0,
		flags: [
			{ name: "--json", desc: "Machine-readable report." },
			{ name: "--offline", desc: "Skip checks that need the network." },
			{ name: "--no-audit", desc: "Skip the security audit." },
			{ name: "--no-outdated", desc: "Skip the outdated check." },
			{ name: "--strict", desc: "Exit non-zero on warnings too." },
			{
				name: "--audit-level",
				value: "<level>",
				desc: "low|moderate|high|critical (default high).",
			},
		],
	},
	add: {
		summary:
			"Stamp UI components (shadcn/ui, local, or registry) into your project.",
		usage: [
			"sordo add <component> [...components]",
			"sordo add ./path/to/component.tsx",
			"sordo add @namespace/component",
			"sordo add https://registry.example/component.json",
		],
		positionals: Number.POSITIVE_INFINITY,
		flags: [
			{ name: "--all", desc: "Stamp every completed catalog component." },
			{ name: "--list", desc: "Print the catalog." },
			DRY_RUN,
			FORCE,
			{ name: "--view", desc: "Print the source instead of stamping." },
			{ name: "--diff", desc: "Show how stamped files drift (read-only)." },
			{ name: "--check", desc: "With --diff, exit non-zero on drift." },
			{ name: "--path", value: "<dir>", desc: "Stamp into <dir>." },
			THEME,
			{ name: "--yes", alias: "-y", desc: "Skip the source confirmation." },
			{ name: "--allow-insecure", desc: "Permit http:// registry fetches." },
		],
		details: `Sources:
  <name>         A component from the built-in catalog (none ship by default;
                 use @shadcn/<name> for upstream shadcn/ui).
  <local-path>   A local component file or a built registry payload (.json).
  @ns/<name>     A namespaced registry from config.ui.registries.
  @shadcn/<name> Upstream shadcn/ui, stamped verbatim (built in; override the
                 base via config.ui.registries["@shadcn"]). Use it on pages
                 that export \`hydrate = true\`; run \`sordo ui init --shadcn\` once.
  <url>          An https URL to a built payload or shadcn registry item.`,
	},
	ui: {
		summary: "UI setup (ui init) and registry authoring (ui build).",
		usage: [
			"sordo ui init [--dry-run] [--force] [--theme <name>] [--shadcn]",
			"sordo ui build --out <dir> [--registry <path>] [--templates <dir>]",
		],
		positionals: 1,
		flags: [
			DRY_RUN,
			FORCE,
			THEME,
			{
				name: "--shadcn",
				desc: "init: add the @/* alias and @/lib/utils shadcn imports.",
			},
			{ name: "--out", value: "<dir>", desc: "build: output directory." },
			{ name: "--registry", value: "<path>", desc: "build: registry file." },
			{ name: "--templates", value: "<dir>", desc: "build: templates root." },
		],
	},
	view: {
		summary: "Print a component's source (same as add --view).",
		usage: ["sordo view <component> [...components]"],
		positionals: Number.POSITIVE_INFINITY,
		flags: [
			{ name: "--allow-insecure", desc: "Permit http:// registry fetches." },
		],
	},
	update: {
		summary: "Re-stamp catalog components after showing the diff.",
		usage: ["sordo update <component> [...components]", "sordo update --all"],
		positionals: Number.POSITIVE_INFINITY,
		flags: [
			{ name: "--all", desc: "Every stamped catalog component." },
			DRY_RUN,
		],
	},
	upgrade: {
		summary: "Update the project's sordo dependency to the newest release.",
		usage: ["sordo upgrade [--dry-run]"],
		positionals: 0,
		flags: [DRY_RUN],
	},
	migrate: {
		summary:
			"Codemods: radix imports / RTL logical properties / package scope.",
		usage: [
			"sordo migrate radix [<dir>] [--dry-run] [--force]",
			"sordo migrate rtl   [<dir>] [--dry-run] [--force]",
			"sordo migrate scope [<dir>] [--dry-run] [--force]",
		],
		positionals: 2,
		flags: [
			DRY_RUN,
			{ name: "--force", desc: "Run on a dirty or non-git tree." },
		],
		details: `  radix   Rewrite @radix-ui/react-* imports to the unified radix-ui import.
  rtl     Rewrite physical CSS/Tailwind props to logical (ml-* -> ms-*, etc.).
  scope   Rewrite sordo / sordo/<subpath> imports to @sordo/core and rename the
          dependency in package.json. Default: the whole project.

Default directory for radix and rtl: the resolved components dir.`,
	},
};

export function commandHelp(name: string): string {
	const spec = COMMANDS[name];
	if (!spec) return "";
	const rows = [
		...spec.flags.map((f) => {
			const names = f.alias ? `${f.name}, ${f.alias}` : f.name;
			return [f.value ? `${names} ${f.value}` : names, f.desc] as const;
		}),
		["--help, -h", "Show this message."] as const,
	];
	const width = Math.max(...rows.map(([label]) => label.length));
	return [
		`sordo ${name} — ${spec.summary}`,
		"",
		"Usage:",
		...spec.usage.map((u) => `  ${u}`),
		"",
		"Flags:",
		...rows.map(([label, desc]) => `  ${label.padEnd(width)}  ${desc}`),
		...(spec.details ? ["", spec.details] : []),
		"",
	].join("\n");
}

export type ArgCheck = { help: true } | { error: string } | null;

export function checkArgs(name: string, argv: string[]): ArgCheck {
	const spec = COMMANDS[name];
	if (!spec) return null;
	if (argv.includes("--help") || argv.includes("-h")) return { help: true };

	const positionals: string[] = [];
	let error: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] as string;
		const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
		const flagName = eq === -1 ? arg : arg.slice(0, eq);
		const flag = spec.flags.find(
			(f) => f.name === flagName || f.alias === flagName,
		);
		if (!flag) {
			if (arg.startsWith("-") && !spec.verbatim?.(positionals)) {
				error ??= `unknown flag ${flagName}`;
			} else {
				positionals.push(arg);
			}
			continue;
		}
		if (!flag.value) {
			if (eq !== -1) error ??= `${flag.name} takes no value`;
			continue;
		}
		const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
		if (!value || (eq === -1 && value.startsWith("-"))) {
			error ??= `${flag.name} requires a value`;
		} else if (flag.choices && !flag.choices.includes(value)) {
			error ??= `invalid ${flag.name} "${value}" (expected ${flag.choices.join(" | ")})`;
		} else if (flag.name === "--port" && !isPort(value)) {
			error ??= `invalid --port "${value}"`;
		}
	}
	const extra = positionals[spec.positionals];
	if (extra !== undefined) error ??= `unexpected argument "${extra}"`;
	return error ? { error } : null;
}

function isPort(value: string): boolean {
	const n = Number(value);
	return Number.isInteger(n) && n >= 0 && n <= 65535;
}
