import type { TriggerRoute } from "../ai/triggers.ts";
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
import {
	type Compiled,
	canonicalPath,
	compilePatterns,
	safeDecode,
} from "./match.ts";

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

	// Same wiring the built server entry does, so agents work under `sordo dev`.
	let middleware = userMiddleware;
	let triggers: TriggerRoute[] | undefined;
	const { loadAiModules } = await import("../ai/load.ts");
	const ai = await loadAiModules(appDir);
	if (ai.agents.length || ai.tools.length || ai.jobs.length) {
		const { loadAnthropicSdk } = await import("../ai/context.ts");
		const { registerAiModules, withAiContext } = await import("../ai/setup.ts");
		const { agentTriggerRoutes } = await import("../ai/triggers.ts");
		await loadAnthropicSdk();
		registerAiModules(ai);
		if (ai.agents.length || ai.tools.length) {
			middleware = withAiContext(userMiddleware);
		}
		triggers = agentTriggerRoutes(
			ai.agents.map((a) => a.config),
			entries,
		);
	}

	return createCompiledRouter({
		entries,
		middleware,
		triggers,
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
	// Agent trigger routes; wrapped in middleware like plugin routes.
	triggers?: TriggerRoute[];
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

	pendingRoutes.push(...(options.triggers ?? []));

	const middlewareChain: Middleware[] = [];
	if (userMw) middlewareChain.push(userMw);
	for (const mw of pluginMiddleware) middlewareChain.push(mw);

	const preloadedModules = options.modules;
	const routes: BunRoutes = {};
	// The 405 handlers filled in below; `Allow` must not list them.
	const refusals = new WeakSet<BunMethodHandler>();
	// Compiled on first use, once every route below is attached.
	let compiled: Compiled[] | undefined;
	const matchRoute = (path: string): string | undefined => {
		compiled ??= compilePatterns(routes);
		return compiled.find((c) => c.match(path))?.pattern;
	};
	const allowedMethods = (pattern: string): string[] =>
		Object.entries(routes[pattern] as unknown as MethodMap)
			.filter(([, h]) => !refusals.has(h))
			.map(([m]) => m);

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

	// The answer when no route handler may run: 308 to the canonical path
	// (#113), 405 for a known path with the wrong method (#114), else 404. It
	// sits behind the middleware chain, so middleware can answer a preflight.
	const unrouted = (pattern?: string): Handler =>
		wrap((req, ctx) => {
			const { pathname, search } = ctx.url;
			const canonical = canonicalPath(pathname);
			if (canonical !== pathname) {
				const safe = req.method === "GET" || req.method === "HEAD";
				return safe && matchRoute(canonical)
					? permanentRedirect(canonical + search)
					: ctx.notFound();
			}
			const known = pattern ?? matchRoute(pathname);
			const allow = known ? allowedMethods(known) : [];
			if (allow.length === 0 || allow.includes(req.method)) {
				return ctx.notFound();
			}
			return methodNotAllowed(allow);
		}, middlewareChain);
	const attachOptions = { dev, renderNotFound, redirect: unrouted() };

	for (const entry of entries) {
		if (entry.kind === "notFound") continue;
		if (entry.kind === "page") {
			const handler: Handler = (req, ctx) =>
				renderer.renderPage(entry, req, ctx);
			attach(
				routes,
				entry.bunPattern,
				{ GET: wrap(handler, middlewareChain) },
				{ ...attachOptions, catchAll: catchAllName(entry) },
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
				...attachOptions,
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
		attach(routes, pr.pattern, wrapped, attachOptions);
	}

	// Every method gets a handler: Bun.serve otherwise hands a missing one to a
	// less specific route or to the 404 fallback.
	for (const [pattern, value] of Object.entries(routes)) {
		const map = value as unknown as MethodMap;
		const refuse = serve(pattern, unrouted(pattern), attachOptions);
		refusals.add(refuse);
		for (const m of HTTP_METHODS) map[m] ??= refuse;
		// `/files/*` also answers `/files`, as the edge matcher does.
		const bare = pattern.slice(0, -2);
		if (pattern.endsWith("/*") && bare) routes[bare] ??= value;
	}

	const fallback = unrouted();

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
	// Answers a request that reached a route by a non-canonical path.
	redirect: Handler;
	// `name` of the route's `[...name]` segment.
	catchAll?: string;
}

type BunMethodHandler = (
	req: Request & { params: Record<string, string> },
) => Promise<Response>;

type MethodMap = Partial<Record<string, BunMethodHandler>> &
	Record<string, BunMethodHandler>;

// Adapts a framework handler to what Bun.serve and the edge matcher call.
function serve(
	pattern: string,
	h: Handler,
	opts: AttachOptions,
): BunMethodHandler {
	const { dev, renderNotFound, redirect, catchAll } = opts;
	return async (req) => {
		const startMs = now();
		const params = withCatchAll(pattern, catchAll, req);
		const ctx = makeContext(req, params, renderNotFound);
		const { pathname } = ctx.url;
		const target = canonicalPath(pathname) === pathname ? h : redirect;
		const res = isMalformedPath(pathname)
			? badRequestResponse()
			: await runHandler(target, req, ctx, dev);
		return finalizeResponse(res, ctx, { startMs, dev });
	};
}

function attach(
	routes: BunRoutes,
	pattern: string,
	methodMap: Partial<Record<HTTPMethod, Handler>>,
	opts: AttachOptions,
): void {
	const existing = routes[pattern];
	const bunWrapped: Record<string, BunMethodHandler> = {};
	for (const [m, h] of Object.entries(methodMap)) {
		if (h) bunWrapped[m] = serve(pattern, h, opts);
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

// Not Response.redirect: its headers are immutable, and
// middleware may add to them.
function permanentRedirect(location: string): Response {
	return new Response(null, { status: 308, headers: { Location: location } });
}

function methodNotAllowed(allow: string[]): Response {
	return new Response("Method Not Allowed", {
		status: 405,
		headers: {
			Allow: allow.join(", "),
			"Content-Type": "text/plain; charset=utf-8",
		},
	});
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
