import { runtimeCwd } from "../internal/runtime.ts";
import { finalizeResponse, now } from "../middleware/cookies.ts";
import { compose, type Middleware, makeContext } from "../middleware/index.ts";
import {
	assertPluginCompat,
	type Plugin,
	type PluginContext,
	type PluginServer,
} from "../plugin/index.ts";
import type { Renderer } from "../render/index.tsx";
import {
	badRequestResponse,
	internalErrorResponse,
	isMalformedPath,
	logRequestError,
} from "../server/errors.ts";
import type {
	BunRoutes,
	Handler,
	HTTPMethod,
	RouteEntry,
	SordoContext,
} from "../types.ts";
import { HTTP_METHODS } from "../types.ts";
import { safeDecode } from "./match.ts";

export interface RouterOptions {
	appDir: string;
	middleware?: Middleware;
	plugins?: Plugin[];
	pluginContext?: PluginContext;
	frameworkVersion?: string;
	renderer: Renderer;
	// Pre-scanned route table. When provided, skips runtime scanRoutes().
	entries?: RouteEntry[];
	// Pre-imported route modules keyed by entry.filePath. When provided, used instead of `await import(entry.filePath)`.
	modules?: Record<string, unknown>;
	// Development mode: dev-only headers, errors left to the dev error page.
	// Defaults to the renderer's mode. Never inferred from NODE_ENV (#111).
	dev?: boolean;
}

export interface CompiledRouter {
	routes: BunRoutes;
	fallback: (req: Request) => Promise<Response>;
	entries: RouteEntry[];
}

export async function createRouter(
	options: RouterOptions,
): Promise<CompiledRouter> {
	const { appDir } = options;

	const userMiddleware =
		options.middleware ?? (await loadAppMiddleware(appDir));

	let entries = options.entries;
	if (!entries) {
		// Static import — fine for dev paths. The build pipeline (which always
		// pre-scans) bypasses this function entirely via createCompiledRouter().
		const { scanRoutes } = await import("./filesystem.ts");
		entries = await scanRoutes(appDir);
	}

	return createCompiledRouter({
		entries,
		middleware: userMiddleware,
		plugins: options.plugins,
		pluginContext: options.pluginContext,
		frameworkVersion: options.frameworkVersion,
		renderer: options.renderer,
		modules: options.modules,
		dev: options.dev,
	});
}

export interface CompiledRouterOptions {
	entries: RouteEntry[];
	middleware?: Middleware;
	plugins?: Plugin[];
	pluginContext?: PluginContext;
	frameworkVersion?: string;
	renderer: Renderer;
	modules?: Record<string, unknown>;
	dev?: boolean;
}

interface PendingRoute {
	pattern: string;
	methods: Partial<Record<HTTPMethod, Handler>>;
}

// Pure routing assembly — no filesystem access. The build module's generated
// server entry imports this directly so `Bun.Glob` / `scanRoutes` never enter
// the production bundle.
export async function createCompiledRouter(
	options: CompiledRouterOptions,
): Promise<CompiledRouter> {
	const { entries, renderer } = options;
	const dev = options.dev ?? renderer.dev ?? false;
	const plugins = options.plugins ?? [];
	const userMw = options.middleware;
	const pluginMiddleware: Middleware[] = [];
	const pendingRoutes: PendingRoute[] = [];

	for (const p of plugins) {
		try {
			if (options.frameworkVersion) {
				assertPluginCompat(options.frameworkVersion, p);
			}
		} catch (err) {
			throw wrapPluginError(p.name, err);
		}
		if (!p.setup) continue;
		const server: PluginServer = {
			route(pattern, methods) {
				pendingRoutes.push({ pattern, methods });
			},
			use(mw) {
				pluginMiddleware.push(mw);
			},
		};
		const ctx: PluginContext = options.pluginContext ?? {
			config: {},
			root: runtimeCwd(),
			logger: console,
		};
		try {
			await p.setup(server, ctx);
		} catch (err) {
			throw wrapPluginError(p.name, err);
		}
	}

	const middlewareChain: Middleware[] = [];
	if (userMw) middlewareChain.push(userMw);
	for (const mw of pluginMiddleware) middlewareChain.push(mw);

	const preloadedModules = options.modules;
	const routes: BunRoutes = {};

	const notFoundEntry = entries.find((e) => e.kind === "notFound");
	const renderNotFound = notFoundEntry
		? async (req: Request, ctx: SordoContext): Promise<Response> => {
				const res = await renderer.renderPage(notFoundEntry, req, ctx);
				// A _404 page that itself failed stays a 500.
				if (res.status >= 500) return res;
				return new Response(res.body, {
					status: 404,
					statusText: "Not Found",
					headers: res.headers,
				});
			}
		: undefined;

	for (const entry of entries) {
		if (entry.kind === "notFound") continue;
		if (entry.kind === "page") {
			const handler: Handler = (req, ctx) =>
				renderer.renderPage(entry, req, ctx);
			attach(
				routes,
				entry.bunPattern,
				{ GET: wrap(handler, middlewareChain) },
				{ dev, renderNotFound, catchAll: catchAllName(entry) },
			);
		} else {
			const mod = (preloadedModules?.[entry.filePath] ??
				(await import(entry.filePath))) as Record<string, unknown>;
			if (typeof mod.default === "function") {
				throw new Error(
					`API route ${entry.filePath} must not default-export a handler. ` +
						`Export named GET/POST/PUT/DELETE/PATCH/OPTIONS/HEAD instead.`,
				);
			}
			const methodMap: Partial<Record<HTTPMethod, Handler>> = {};
			let found = 0;
			for (const m of HTTP_METHODS) {
				const fn = mod[m];
				if (typeof fn === "function") {
					methodMap[m] = wrap(fn as Handler, middlewareChain);
					found++;
				}
			}
			if (found === 0) {
				throw new Error(
					`API route ${entry.filePath} exports no HTTP-method handlers ` +
						`(GET/POST/PUT/DELETE/PATCH/OPTIONS/HEAD).`,
				);
			}
			attach(routes, entry.bunPattern, methodMap, {
				dev,
				renderNotFound,
				catchAll: catchAllName(entry),
			});
		}
	}

	for (const pr of pendingRoutes) {
		const wrapped: Partial<Record<HTTPMethod, Handler>> = {};
		for (const [m, h] of Object.entries(pr.methods) as [
			HTTPMethod,
			Handler,
		][]) {
			wrapped[m] = wrap(h, middlewareChain);
		}
		attach(routes, pr.pattern, wrapped, { dev, renderNotFound });
	}

	const fallback = wrap((_req, ctx) => ctx.notFound(), middlewareChain);

	return {
		routes,
		fallback: async (req: Request) => {
			const startMs = now();
			const ctx = makeContext(req, {}, renderNotFound);
			const res = await runHandler(fallback, req, ctx, dev);
			return finalizeResponse(res, ctx, { startMs, dev });
		},
		entries,
	};
}

interface AttachOptions {
	dev: boolean;
	renderNotFound?: (req: Request, ctx: SordoContext) => Promise<Response>;
	// `name` of the route's `[...name]` segment.
	catchAll?: string;
}

type BunMethodHandler = (
	req: Request & { params: Record<string, string> },
) => Promise<Response>;

function attach(
	routes: BunRoutes,
	pattern: string,
	methodMap: Partial<Record<HTTPMethod, Handler>>,
	opts: AttachOptions,
): void {
	const { dev, renderNotFound, catchAll } = opts;
	const existing = routes[pattern];
	const bunWrapped: Record<string, BunMethodHandler> = {};
	for (const [m, h] of Object.entries(methodMap)) {
		if (!h) continue;
		bunWrapped[m] = async (req) => {
			const startMs = now();
			const params = withCatchAll(pattern, catchAll, req);
			const ctx = makeContext(req, params, renderNotFound);
			const res = isMalformedPath(ctx.url.pathname)
				? badRequestResponse()
				: await runHandler(h, req, ctx, dev);
			return finalizeResponse(res, ctx, { startMs, dev });
		};
	}
	const merged: Record<string, BunMethodHandler> =
		existing && typeof existing === "object" && !(existing instanceof Response)
			? { ...(existing as Record<string, BunMethodHandler>), ...bunWrapped }
			: bunWrapped;
	// HEAD answers like GET with the body dropped (#112). Neither Bun.serve nor
	// the edge matcher does this by itself.
	const get = merged.GET;
	if (get && !merged.HEAD) {
		merged.HEAD = async (req) => withoutBody(await get(req));
	}
	routes[pattern] = merged as unknown as (typeof routes)[string];
}

function catchAllName(entry: RouteEntry): string | undefined {
	return entry.segments.find((s) => s.kind === "catchall")?.name;
}

// Bun.serve reports no param for `*`, so the suffix is read from the path on
// both targets: `params.<name>`, with `params["*"]` as an alias (#109).
function withCatchAll(
	pattern: string,
	name: string | undefined,
	req: Request & { params?: Record<string, string> },
): Record<string, string> {
	const params = req.params ?? {};
	if (!pattern.endsWith("/*")) return params;
	const depth = pattern.split("/").filter(Boolean).length - 1;
	const rest = new URL(req.url).pathname
		.split("/")
		.filter(Boolean)
		.slice(depth)
		.map(safeDecode)
		.join("/");
	return { ...params, "*": rest, ...(name ? { [name]: rest } : {}) };
}

async function withoutBody(res: Response): Promise<Response> {
	await res.body?.cancel().catch(() => {});
	return new Response(null, {
		status: res.status,
		statusText: res.statusText,
		headers: res.headers,
	});
}

// Catches what a handler or middleware throws. In dev the error is rethrown
// so Bun's development error page shows it; otherwise it is logged once with
// the request id and becomes a plain 500 that still passes the finalizer.
async function runHandler(
	h: Handler,
	req: Request,
	ctx: SordoContext,
	dev: boolean,
): Promise<Response> {
	try {
		return await h(req, ctx);
	} catch (err) {
		if (dev) throw err;
		logRequestError(req, err, ctx.requestId);
		return internalErrorResponse();
	}
}

function wrap(handler: Handler, mws: Middleware[]): Handler {
	if (mws.length === 0) return handler;
	return compose(mws, handler);
}

function wrapPluginError(name: string, err: unknown): Error {
	const msg = (err as Error)?.message ?? String(err);
	if (msg.startsWith(`[plugin ${name}]`)) return err as Error;
	const wrapped = new Error(`[plugin ${name}] ${msg}`);
	(wrapped as Error & { cause?: unknown }).cause = err;
	return wrapped;
}

async function loadAppMiddleware(
	appDir: string,
): Promise<Middleware | undefined> {
	const path = `${appDir.replace(/\/+$/, "")}/middleware.ts`;
	const exists = await Bun.file(path).exists();
	if (!exists) return undefined;
	const mod = (await import(path)) as { default?: unknown };
	const fn = mod.default;
	if (fn === undefined) return undefined;
	if (typeof fn !== "function") {
		throw new Error(
			`${path}: default export must be a Middleware function (got ${typeof fn}).`,
		);
	}
	return fn as Middleware;
}
