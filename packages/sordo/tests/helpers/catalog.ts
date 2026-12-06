import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ComponentEntry } from "../../src/ui/types.ts";

const cn = { clsx: "^2.1.0", "tailwind-merge": "^2.5.0" } as const;

export const components: ComponentEntry[] = [
	{
		name: "hello",
		spec: "test:hello",
		phase: 0,
		kind: "primitive",
		island: "no",
		status: "completed",
		files: [{ from: "hello.tsx", to: "hello.tsx" }],
		peerDeps: {},
		internalHelpers: ["cn"],
		tokens: ["base"],
	},
	{
		name: "alert",
		spec: "test:alert",
		phase: 1,
		kind: "primitive",
		island: "no",
		status: "completed",
		files: [{ from: "alert.tsx", to: "alert.tsx" }],
		peerDeps: { ...cn, "class-variance-authority": "^0.7.0" },
		internalHelpers: ["cn", "variants"],
		tokens: ["base"],
	},
];

// Real helpers/tokens/themes from sordo/templates plus the fixture components.
export const TEMPLATES = join(tmpdir(), `sordo-catalog-${process.pid}`);

const real = join(import.meta.dir, "..", "..", "templates");
const fixtures = join(import.meta.dir, "..", "fixtures", "ui-catalog");
await Bun.$`rm -rf ${TEMPLATES} && mkdir -p ${TEMPLATES} && cp -R ${real}/. ${TEMPLATES} && cp ${fixtures}/hello.tsx ${fixtures}/alert.tsx ${TEMPLATES}/`.quiet();
