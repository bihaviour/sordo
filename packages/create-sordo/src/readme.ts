// README + template-file rendering. See spec cli/09-create-sordo-dx item 2.
//
// `applyTemplate` does two passes:
//   1. Strip/keep conditional blocks delimited by:
//        <!-- if:KEY=VALUE -->...<!-- /if -->
//      The block is kept iff `vars[KEY] === VALUE`.
//   2. Replace `{{name}}`, `{{agent}}`, `{{type}}`, `{{ui}}`, `{{monorepo}}`,
//      `{{app_name}}`, `{{target}}`, `{{deploy}}` placeholders with the
//      corresponding `vars` entry.
//
// `renderTemplatesInTree` walks a scaffolded project and applies the template
// to every text file we care about (README.md, *.md, *.json, *.ts, *.tsx).
// Anything else is left untouched so we don't corrupt binary assets.

export interface TemplateVars {
	name: string;
	agent: "claude" | "codex" | "none";
	type: "frontend" | "backend" | "fullstack";
	ui: "yes" | "no";
	monorepo: "yes" | "no";
	target: "bun" | "edge" | "container";
	deploy: "cloudflare" | "none";
	app_name: string;
}

const CONDITIONAL_RE =
	/<!--\s*if:([a-zA-Z_]+)=([a-zA-Z0-9_-]+)\s*-->([\s\S]*?)<!--\s*\/if\s*-->(\n?)/g;

const TEXT_EXT_RE =
	/\.(md|mdx|json|jsonc|ts|tsx|js|jsx|sh|toml|yml|yaml|gitignore)$/;

export function applyTemplate(source: string, vars: TemplateVars): string {
	const stripped = source.replace(
		CONDITIONAL_RE,
		(_match, key: string, value: string, body: string, newline: string) => {
			const v = (vars as unknown as Record<string, string>)[key];
			if (v !== value) return "";
			// A one-line block keeps its newline, or the next line (often a closing
			// code fence) is glued onto it.
			return body.endsWith("\n") ? body : body + newline;
		},
	);
	return (
		stripped
			.replaceAll("{{name}}", vars.name)
			.replaceAll("{{agent}}", vars.agent)
			.replaceAll("{{type}}", vars.type)
			.replaceAll("{{ui}}", vars.ui)
			.replaceAll("{{monorepo}}", vars.monorepo)
			.replaceAll("{{app_name}}", vars.app_name)
			.replaceAll("{{target}}", vars.target)
			.replaceAll("{{deploy}}", vars.deploy)
			// Legacy placeholders from earlier overlay revisions — kept so existing
			// CLAUDE.md / AGENTS.md template text keeps interpolating.
			.replaceAll("{{PROJECT_NAME}}", vars.name)
			.replaceAll("{{DEPLOY_TARGET}}", vars.deploy)
	);
}

export async function renderTemplatesInTree(
	dir: string,
	vars: TemplateVars,
): Promise<void> {
	const glob = new Bun.Glob("**/*");
	for await (const rel of glob.scan({ cwd: dir, onlyFiles: true, dot: true })) {
		if (!TEXT_EXT_RE.test(rel) && !rel.endsWith("README.md")) continue;
		const path = `${dir}/${rel}`;
		const file = Bun.file(path);
		const text = await file.text();
		if (!hasTemplateMarkers(text)) continue;
		await Bun.write(path, applyTemplate(text, vars));
	}
}

function hasTemplateMarkers(text: string): boolean {
	return text.includes("{{") || text.includes("<!-- if:");
}
