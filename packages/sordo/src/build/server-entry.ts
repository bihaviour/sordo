import type { ScannedModule } from "../ai/scan.ts";
import type { RouteEntry } from "../types.ts";

export interface ServerEntryInput {
	appDir: string;
	entries: RouteEntry[];
	agents?: ScannedModule[];
	tools?: ScannedModule[];
	jobs?: ScannedModule[];
	hasUserMiddleware: boolean;
	frameworkRoot: string; // absolute path to the framework src/ root
	routesMacroPath: string; // absolute path to routes.macro.ts
	manifestMacroPath: string; // absolute path to manifest.macro.ts
	agentsHashMacroPath: string; // absolute path to agents-hash.macro.ts
	agentsMacroPath?: string; // absolute path to agents.macro.ts
	manifestPath: string; // absolute path to the on-disk manifest.json
	// Client outputs (island/page chunks, the CSS sheet and its assets) inlined
	// via macro and served from memory. Absent in compile mode and when the
	// build produced no client files.
	inlineAssets?: { macroPath: string; listPath: string };
	target: "bun" | "edge";
	port?: number;
	// `env.public` values resolved by the build; inlined as a literal.
	publicEnv?: Record<string, string>;
	// `env.required` names, checked at boot (bun) or on the first request
	// (edge), never at build.
	requiredEnv?: string[];
	// public/ files the non-compiled bun server serves from <outDir>/assets.
	publicFiles?: Array<{ rel: string; etag: string }>;
	/** Emit Bun.embeddedFiles static-map wiring (bun + --compile only). */
	compile?: boolean;
}

// Generate the source for the synthetic server entry written into outDir/.gen/.
// Build-time data (route table, public env, client manifest, AGENTS.md hash) is
// pulled in via Bun's `with { type: "macro" }` import attribute so the
// production bundle never performs a filesystem scan — the guarantee is
// compiler-enforced, not author-disciplined. See spec 04 §"Macro policy".
export function generateServerEntry(input: ServerEntryInput): string {
	const {
		appDir,
		entries,
		hasUserMiddleware,
		frameworkRoot,
		routesMacroPath,
		manifestMacroPath,
		agentsHashMacroPath,
		manifestPath,
		target,
		port,
	} = input;

	const publicEnvValues = JSON.stringify(input.publicEnv ?? {});
	const requiredEnvNames = JSON.stringify(input.requiredEnv ?? []);
	const agents = input.agents ?? [];
	const tools = input.tools ?? [];
	const jobs = input.jobs ?? [];

	// Compile mode embeds app/public assets + client chunks into the binary and
	// serves them from Bun.embeddedFiles. Bun-only; edge never compiles.
	const emitEmbedded = target === "bun" && input.compile === true;
	const embeddedImport = emitEmbedded
		? `import { EMBEDDED_ASSET_PATHS } from "./embedded-manifest.ts"`
		: "";
	const staticMapSetup = emitEmbedded
		? `const __filesByName = new Map()
for (const f of Bun.embeddedFiles) {
  __filesByName.set(f.name, f)
  const __base = String(f.name).split("/").pop()
  if (__base && !__filesByName.has(__base)) __filesByName.set(__base, f)
}
const __staticMap = {}
for (const [route, id] of Object.entries(EMBEDDED_ASSET_PATHS)) {
  const f = __filesByName.get(id) ?? __filesByName.get(String(id).split("/").pop())
  if (f) __staticMap[route] = new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } })
}`
		: "";

	const fwImport = (sub: string) => JSON.stringify(`${frameworkRoot}/${sub}`);

	const inline = input.inlineAssets;
	const inlineImports = inline
		? `import { INLINE_ASSETS } from ${JSON.stringify(inline.macroPath)} with { type: "macro" }
import { inlineAssetRoutes, matchInlineAsset, withAliases } from ${fwImport("server/inline-assets.ts")}
const INLINE_ASSET_DATA = withAliases(await INLINE_ASSETS(${JSON.stringify(inline.listPath)}))`
		: "";
	// Compile mode embeds client/ in the binary, so the build only passes
	// `inlineAssets` for non-compiled servers.
	const publicFiles = input.publicFiles ?? [];
	const publicImport = publicFiles.length
		? `import { publicFileRoutes } from ${fwImport("server/public-files.ts")}`
		: "";
	// <outDir>/assets, relative to the bundle so the build output can move.
	const staticSources = [
		inline ? "...inlineAssetRoutes(INLINE_ASSET_DATA)" : "",
		publicFiles.length
			? `...publicFileRoutes(import.meta.dir + "/../assets", ${JSON.stringify(publicFiles)})`
			: "",
	].filter(Boolean);
	const staticRoutesExpr = emitEmbedded
		? "__staticMap"
		: staticSources.length
			? `{ ${staticSources.join(", ")} }`
			: null;

	// Workaround: Bun.build can fail to resolve a `.tsx` import when a sibling
	// `.ts` import with a shared path prefix is encountered first. Emit the
	// import statements with `.tsx` files first; ROUTE_TABLE keeps the canonical
	// routing order separately.
	const importOrder = entries
		.map((e, idx) => ({ e, idx }))
		.sort((a, b) => {
			const ax = a.e.filePath.endsWith(".tsx") ? 0 : 1;
			const bx = b.e.filePath.endsWith(".tsx") ? 0 : 1;
			return ax - bx;
		});
	const routeImports = importOrder
		.map(
			({ e, idx }) => `import * as R${idx} from ${JSON.stringify(e.filePath)}`,
		)
		.join("\n");

	const moduleMapEntries = entries
		.map((e, idx) => `  [${JSON.stringify(e.filePath)}]: R${idx}`)
		.join(",\n");

	const middlewareImport = hasUserMiddleware
		? `import userMiddleware from ${JSON.stringify(`${appDir}/middleware.ts`)}`
		: `const userMiddleware = undefined`;

	const appDirLiteral = JSON.stringify(appDir);
	const manifestPathLiteral = JSON.stringify(manifestPath);

	const agentImports = agents
		.map((a, i) => `import AGENT_MOD_${i} from ${JSON.stringify(a.filePath)}`)
		.join("\n");
	const toolImports = tools
		.map((t, i) => `import TOOL_MOD_${i} from ${JSON.stringify(t.filePath)}`)
		.join("\n");
	const jobImports = jobs
		.map((j, i) => `import JOB_MOD_${i} from ${JSON.stringify(j.filePath)}`)
		.join("\n");

	const aiImports =
		agents.length || tools.length || jobs.length
			? `import { registerAgent, registerTool, registerJob, hasAny as __hasAnyAi } from ${fwImport("ai/index.ts")}
import { createAiContextMiddleware } from ${fwImport("ai/middleware.ts")}
import { registerAgentTriggers } from ${fwImport("ai/triggers.ts")}
import { createAiContext as __createAiContext } from ${fwImport("ai/context.ts")}
import { validateNamedModules, validateAgentToolReferences, validateJobs } from ${fwImport("ai/validate.ts")}`
			: "";

	const aiRegistration =
		agents.length || tools.length || jobs.length
			? `
const __agentMods = [
${agents.map((a, i) => `  { expectedName: ${JSON.stringify(a.name)}, filePath: ${JSON.stringify(a.filePath)}, config: AGENT_MOD_${i} }`).join(",\n")}
]
const __toolMods = [
${tools.map((t, i) => `  { expectedName: ${JSON.stringify(t.name)}, filePath: ${JSON.stringify(t.filePath)}, config: TOOL_MOD_${i} }`).join(",\n")}
]
const __jobMods = [
${jobs.map((j, i) => `  { expectedName: ${JSON.stringify(j.name)}, filePath: ${JSON.stringify(j.filePath)}, config: JOB_MOD_${i} }`).join(",\n")}
]
validateNamedModules("agent", __agentMods)
validateNamedModules("tool", __toolMods)
validateNamedModules("job", __jobMods)
validateAgentToolReferences(__agentMods, __toolMods)
validateJobs(__jobMods)
for (const t of __toolMods) registerTool(t.config, t.filePath)
for (const a of __agentMods) registerAgent(a.config, a.filePath)
for (const j of __jobMods) registerJob(j.config, j.filePath)
`
			: "";

	const aiMiddlewareInject =
		agents.length || tools.length
			? `const __aiMiddleware = __hasAnyAi() ? createAiContextMiddleware() : undefined
const __composedMiddleware = __aiMiddleware
  ? (userMiddleware
      ? async (req, ctx, next) => __aiMiddleware(req, ctx, () => userMiddleware(req, ctx, next))
      : __aiMiddleware)
  : userMiddleware`
			: `const __composedMiddleware = userMiddleware`;

	const triggerWire = agents.length
		? `registerAgentTriggers(router.routes, ROUTE_TABLE)`
		: "";

	const cronWire =
		jobs.length && target === "bun"
			? `
if (typeof (Bun).cron === "function") {
  for (const j of __jobMods) {
    try {
      (Bun).cron(j.config.schedule, () => {
        const __ctx = __createAiContext({ requestId: crypto.randomUUID() })
        return j.config.handler(__ctx)
      })
    } catch (err) {
      console.error("[sordo] failed to register cron job " + j.config.name + ":", err)
    }
  }
}
`
			: "";

	const bootForBun = `
try {
  validateRequiredEnv(${requiredEnvNames})
} catch (err) {
  if (!(err instanceof MissingEnv)) throw err
  console.error("[sordo] " + err.message)
  process.exit(1)
}
${triggerWire}
${cronWire}
${staticMapSetup}
const server = startServer({
  port: Number(Bun.env.PORT) || ${port ?? 3000},
  routes: router.routes,
  fallback: router.fallback,${staticRoutesExpr ? `\n  staticRoutes: ${staticRoutesExpr},` : ""}
})
export { server }
`.trim();

	const bootForEdge = `
${triggerWire}
export default {
  fetch: createEdgeFetch({
    routes: router.routes,
    fallback: router.fallback,${inline ? "\n    matchAsset: (req: Request) => matchInlineAsset(INLINE_ASSET_DATA, req)," : ""}
    requiredEnv: ${requiredEnvNames},
  }),
}
`.trim();

	const boot = target === "edge" ? bootForEdge : bootForBun;

	return `${routeImports}
${agentImports}
${toolImports}
${jobImports}
${middlewareImport}
${aiImports}
import { ROUTES } from ${JSON.stringify(routesMacroPath)} with { type: "macro" }
import { MANIFEST } from ${JSON.stringify(manifestMacroPath)} with { type: "macro" }
import { AGENTS_HASH } from ${JSON.stringify(agentsHashMacroPath)} with { type: "macro" }
import { createCompiledRouter } from ${fwImport("router/index.ts")}
import { createRenderer } from ${fwImport("render/index.tsx")}
import { setPublicEnv${target === "bun" ? ", validateRequiredEnv, MissingEnv" : ""} } from ${fwImport("config/env.ts")}
${target === "edge" ? `import { createEdgeFetch } from ${fwImport("server/edge-fetch.ts")}` : `import { startServer } from ${fwImport("server/index.ts")}`}
${embeddedImport}
${inlineImports}
${publicImport}

const ROUTE_TABLE = await ROUTES(${appDirLiteral})
setPublicEnv(${publicEnvValues})
const MANIFEST_DATA = await MANIFEST(${manifestPathLiteral})
const AGENTS_MD_HASH = await AGENTS_HASH(${appDirLiteral})
void AGENTS_MD_HASH
void ${appDirLiteral}
const MODULES = {
${moduleMapEntries}
}
${aiRegistration}
${aiMiddlewareInject}

const renderer = createRenderer({ manifest: MANIFEST_DATA, modules: MODULES, dev: false })
const router = await createCompiledRouter({
  renderer,
  middleware: __composedMiddleware,
  entries: ROUTE_TABLE,
  modules: MODULES,
})

${boot}
`;
}
