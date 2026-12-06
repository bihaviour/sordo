// Codemod for the `sordo` -> `@sordo/core` rename (specs: issue #77).
const SUBPATHS =
	"config|plugin|middleware|server|router|render|client|build|dev|ai|agents-md";

// Matches `"sordo"` / `"sordo/<subpath>"` only when used as a module specifier
// (`from`, `import(`, `import "..."`, `declare module`, `require(`), so unrelated
// string literals such as `uiKind: "sordo"` are left alone.
const SPECIFIER = new RegExp(
	`(\\b(?:from|import|require\\(|import\\(|declare\\s+module)\\s*)(["'\`])sordo(?:/(${SUBPATHS}))?\\2`,
	"g",
);

export interface ScopeResult {
	output: string;
	changed: boolean;
}

export function rewriteScopeImports(source: string): ScopeResult {
	const output = source.replace(
		SPECIFIER,
		(_m, lead: string, q: string, sub: string | undefined) =>
			`${lead}${q}@sordo/core${sub ? `/${sub}` : ""}${q}`,
	);
	return { output, changed: output !== source };
}

const DEP_FIELDS = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
] as const;

// Renames the `sordo` dependency to `@sordo/core`, keeping the declared range
// unless `range` is given. Preserves key order and the file's indentation.
export function rewriteScopePackageJson(
	source: string,
	range?: string,
): ScopeResult {
	const pkg = JSON.parse(source) as Record<
		string,
		Record<string, string> | undefined
	>;
	let changed = false;
	for (const field of DEP_FIELDS) {
		const deps = pkg[field];
		if (!deps || !("sordo" in deps)) continue;
		const entries = Object.entries(deps).map(([k, v]) =>
			k === "sordo"
				? (["@sordo/core", range ?? v] as const)
				: ([k, v] as const),
		);
		pkg[field] = Object.fromEntries(entries);
		changed = true;
	}
	if (!changed) return { output: source, changed: false };
	const indent = /^(\s+)"/m.exec(source)?.[1] ?? "\t";
	const trailing = source.endsWith("\n") ? "\n" : "";
	return { output: `${JSON.stringify(pkg, null, indent)}${trailing}`, changed };
}
