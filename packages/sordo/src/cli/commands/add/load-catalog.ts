import { resolve } from "node:path";
import type { ComponentEntry } from "../../../ui/types.ts";

export interface Catalog {
	components: ComponentEntry[];
	templatesDir: string;
}

// Shared helpers (`_internal/`), tokens, and theme presets ship with sordo
// itself. There is no built-in component catalog: components come from
// upstream shadcn (`@shadcn/<name>`), local paths, URLs, or `ui.registries`.
const TEMPLATES_DIR = resolve(import.meta.dir, "../../../../templates");

let testOverride: Catalog | undefined;

export function setCatalogForTest(catalog: Catalog | undefined): void {
	testOverride = catalog;
}

export async function loadCatalog(_cwd: string): Promise<Catalog> {
	return testOverride ?? { components: [], templatesDir: TEMPLATES_DIR };
}
