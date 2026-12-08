import type { BunPlugin } from "bun";

// Which library hydrates islands in the browser. SSR always renders with React.
export type ClientRuntime = "react" | "preact";

// React specifiers an island bundle may import, and their preact/compat
// stand-ins. Anything else under react/react-dom fails the build.
const PREACT_ALIASES: Record<string, string> = {
	react: "preact/compat",
	"react-dom": "preact/compat",
	"react-dom/client": "preact/compat/client",
	"react/jsx-runtime": "preact/compat/jsx-runtime",
	"react/jsx-dev-runtime": "preact/compat/jsx-dev-runtime",
};

// React 19 exports preact/compat lacks. Bun reports a missing named import
// with a generic message; this list lets the build name the runtime as the cause.
export const PREACT_UNSUPPORTED = [
	"useActionState",
	"useOptimistic",
	"cache",
	"Activity",
] as const;

// Resolved from the app so the app's own preact copy is bundled; preact stays
// an optional peer that only apps opting in install.
export function preactAliasPlugin(appDir: string): BunPlugin {
	const resolved = new Map<string, string>();
	for (const [from, to] of Object.entries(PREACT_ALIASES)) {
		try {
			resolved.set(from, Bun.resolveSync(to, appDir));
		} catch {
			throw new Error(
				`sordo build: render.islandRuntime is "preact", but preact is not installed in ${appDir}. Run \`bun add preact\`, or set render.islandRuntime to "react".`,
			);
		}
	}
	return {
		name: "sordo-preact-alias",
		setup(builder) {
			builder.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) => {
				const path = resolved.get(args.path);
				if (path) return { path };
				throw new Error(
					`sordo build: "${args.path}" (imported by ${args.importer}) has no Preact equivalent. render.islandRuntime "preact" supports ${Object.keys(PREACT_ALIASES).join(", ")}.`,
				);
			});
		},
	};
}

// Bun's "No matching export" names the symbol; point it at the runtime.
export function explainPreactFailure(message: string): string {
	const hit = PREACT_UNSUPPORTED.find((name) =>
		new RegExp(`\\b${name}\\b`).test(message),
	);
	if (!hit) return message;
	return `${message}\n${hit} is a React 19 API that preact/compat does not provide. Remove it from the island, or set render.islandRuntime to "react".`;
}
