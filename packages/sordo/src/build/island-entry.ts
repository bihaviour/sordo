import { slug } from "./page-entry.ts";
import type { IslandEntry } from "./scan-islands.ts";

// Stable per-build id; also the generated entry's file stem. The index keeps
// ids unique when two island names slug to the same string.
export function islandEntryId(island: IslandEntry, index: number): string {
	return `island-${index}-${slug(island.name)}`;
}

// One entry per island, so a page downloads only the islands it renders. React
// and the runtime land in a shared chunk through `splitting`.
export function generateIslandEntry(
	island: IslandEntry,
	options: {
		// Absolute path to the framework's `src/` root, so the generated entry
		// resolves from genDir wherever the app sits in the node_modules tree.
		frameworkRoot: string;
	},
): string {
	const runtime = JSON.stringify(`${options.frameworkRoot}/client/islands.ts`);
	return `import { bootIsland } from ${runtime}
import Component from ${JSON.stringify(island.filePath)}

bootIsland(${JSON.stringify(island.name)}, Component)
`;
}
