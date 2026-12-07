import { type FSWatcher, watch } from "node:fs";

// `bun --hot` / `--watch` only see files already in the module graph, so a
// newly added route (or a deleted one) never triggers a reload and the route
// table built at startup goes stale. `sordo dev` watches the app tree for
// files appearing or disappearing and restarts the dev process — the one
// place runtime re-scanning is allowed (.claude/rules/build-time-discovery.md).
//
// Content edits are deliberately ignored: they belong to `bun --hot`. The
// comparison is on the set of files, so editors that save atomically
// (write a temp file, rename it over the original) don't cause restarts.

const SOURCE_GLOB = "**/*.{ts,tsx,js,jsx,mts,mjs,cts,cjs}";
// public/ routes are listed at startup, whatever the file type.
const GLOBS = [SOURCE_GLOB, "public/**/*"];
const DEBOUNCE_MS = 75;
// FSEvents can drop an event when it coalesces with a burst of writes (the
// dev build rewriting .sordo/ right as a route is added), leaving the new
// route unserved until some unrelated later event. A cheap periodic rescan
// bounds that to one interval; events stay the fast path.
const POLL_MS = 1000;
// Written by every dev build (src/build/index.ts); tracking it would restart
// the server right after its own first build.
const GENERATED_DIR = "sordo-gen";

function ignored(rel: string): boolean {
	return (
		rel.startsWith(".") ||
		rel === GENERATED_DIR ||
		rel.startsWith(`${GENERATED_DIR}/`) ||
		rel.startsWith("node_modules/") ||
		rel.includes("/node_modules/")
	);
}

export interface AppTreeWatcher {
	close(): void;
}

export function snapshotAppTree(appDir: string): Set<string> {
	const files = new Set<string>();
	try {
		for (const pattern of GLOBS) {
			// `dot: false` (the default) keeps the `.sordo` build output out.
			const glob = new Bun.Glob(pattern);
			for (const rel of glob.scanSync({ cwd: appDir, onlyFiles: true })) {
				if (!ignored(rel)) files.add(rel);
			}
		}
	} catch {
		// Missing app dir: an empty tree; a later `mkdir app` shows up as a change.
	}
	return files;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
	if (a.size !== b.size) return false;
	for (const v of a) if (!b.has(v)) return false;
	return true;
}

export function watchAppTree(
	appDir: string,
	onStructureChange: () => void,
	{ pollMs = POLL_MS }: { pollMs?: number } = {},
): AppTreeWatcher {
	let known = snapshotAppTree(appDir);
	let timer: ReturnType<typeof setTimeout> | null = null;

	const check = (): void => {
		timer = null;
		const next = snapshotAppTree(appDir);
		if (sameSet(known, next)) return;
		known = next;
		onStructureChange();
	};

	let watcher: FSWatcher | null = null;
	try {
		watcher = watch(appDir, { recursive: true }, (_event, filename) => {
			if (filename && ignored(String(filename))) return;
			if (timer) clearTimeout(timer);
			timer = setTimeout(check, DEBOUNCE_MS);
		});
	} catch {
		// No app dir to watch yet; the poll below still notices one appearing.
	}
	const poll = setInterval(() => {
		if (!timer) check();
	}, pollMs);

	return {
		close() {
			if (timer) clearTimeout(timer);
			clearInterval(poll);
			watcher?.close();
		},
	};
}
