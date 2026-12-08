import * as React from "react";
import { renderToReadableStream } from "react-dom/server";
import type { RouteEntry, SordoContext } from "../types.ts";
import {
	type BootstrapPayload,
	encodeBootstrap,
	NAV_HEADER,
	type NavPayload,
} from "./bootstrap.ts";
import { renderDevErrorPage } from "./dev-error.tsx";
import { IslandChunks } from "./island.tsx";
import {
	defaultHead,
	type MetaInput,
	renderMetaTags,
	titleFrom,
} from "./meta.tsx";
import { isPageData, type PageInit } from "./page-data.ts";
import { Shell } from "./shell.tsx";

export {
	Island,
	type IslandHydrate,
	type IslandProps,
} from "./island.tsx";
export type { MetaInput } from "./meta.tsx";
export { type PageData, type PageInit, pageData } from "./page-data.ts";

import { HMR_CLIENT_SCRIPT } from "../internal/hmr-client.ts";
import { internalErrorResponse, logRequestError } from "../server/errors.ts";

export interface ClientManifest {
	// One script linked on every page, for callers that drive the renderer with
	// their own all-islands bundle. `build()` leaves it null.
	entry?: string | null;
	// Island name → entry chunk URL, linked by the pages that render the island.
	islands?: Record<string, string>;
	// Legacy lookup (page-route bunPattern → script URL). Kept for callers that
	// still drive the renderer without going through `build()`.
	byEntry?: Record<string, string>;
	// Whole-tree hydrated routes: page-route bunPattern → page entry chunk URL.
	// Presence here is what marks a route as hydrated at request time.
	pages?: Record<string, string>;
	// Hashed stylesheet URL from the `css` build entry; linked on every page.
	css?: string;
}

// What `head()` and a function-form `meta` are called with.
export interface HeadArgs<T = unknown> {
	// The loader's result, before `serialize`; undefined without a loader.
	data: T;
	params: Record<string, string>;
	url: URL;
}

// The page-module surface the renderer reads. Everything is optional except
// the default-exported component.
export interface PageModule {
	default?: unknown;
	meta?: MetaInput | ((args: HeadArgs) => MetaInput);
	head?: (args: HeadArgs) => React.ReactNode;
	// Opt into whole-tree hydration. Read statically at build time.
	hydrate?: boolean;
	// Runs on the server before render. Its result reaches the page as `data`.
	// Returning a Response (e.g. a redirect) short-circuits the render; wrap the
	// result in `pageData()` to set the page's status or headers.
	loader?: (req: Request, ctx: SordoContext) => unknown;
	// Converts `loader()` output to JSON-safe data for the bootstrap payload.
	serialize?: (data: unknown) => unknown;
	// Client-side inverse of `serialize`.
	deserialize?: (data: unknown) => unknown;
}

export interface RenderOptions {
	manifest?: ClientManifest;
	dev?: boolean;
	// Pre-imported page modules keyed by entry.filePath. When provided, used instead of `await import(entry.filePath)`.
	modules?: Record<string, unknown>;
}

export interface Renderer {
	// Whether this renderer was created for development; the router inherits it.
	readonly dev?: boolean;
	renderPage(
		entry: RouteEntry,
		req: Request,
		ctx: SordoContext,
	): Promise<Response>;
}

const HMR_TAG_BYTES = new TextEncoder().encode(
	`<script>${HMR_CLIENT_SCRIPT}</script>`,
);
const BODY_CLOSE_RE = /<\/body>/i;

export function createRenderer(options: RenderOptions = {}): Renderer {
	const { manifest, dev = false, modules } = options;

	return {
		dev,
		async renderPage(entry, req, ctx) {
			// React reports a shell error to onError and also rejects with it;
			// each error is logged once (#115).
			const logged = new WeakSet<object>();
			const logOnce = (err: unknown) => {
				if (typeof err === "object" && err !== null) {
					if (logged.has(err)) return;
					logged.add(err);
				}
				logRequestError(req, err, ctx.requestId);
			};
			try {
				const mod = (modules?.[entry.filePath] ??
					(await import(entry.filePath))) as PageModule;

				const Page = mod.default;
				if (typeof Page !== "function") {
					throw new Error(
						`Page module ${entry.filePath} has no default-exported component`,
					);
				}

				const pageScript = manifest?.pages?.[entry.bunPattern];
				const isNav = req.headers.get(NAV_HEADER) === "1";
				if (isNav && !pageScript) {
					return navResponse({ hydrated: false });
				}

				let data: unknown;
				let hasData = false;
				let init: PageInit = {};
				if (typeof mod.loader === "function") {
					const result = await mod.loader(req, ctx);
					if (result instanceof Response) return result;
					if (isPageData(result)) {
						data = result.data;
						init = result.init;
					} else {
						data = result;
					}
					hasData = true;
				}

				let bootstrap: BootstrapPayload | undefined;
				if (pageScript) {
					bootstrap = { params: { ...ctx.params } };
					if (hasData) {
						bootstrap.data = mod.serialize ? mod.serialize(data) : data;
					}
				}

				const headArgs: HeadArgs = {
					data,
					params: { ...ctx.params },
					url: ctx.url,
				};
				const meta =
					typeof mod.meta === "function" ? mod.meta(headArgs) : mod.meta;
				const userHead = mod.head?.(headArgs);

				if (isNav && pageScript && bootstrap) {
					return navResponse(
						{
							hydrated: true,
							route: entry.bunPattern,
							script: pageScript,
							bootstrap,
							// The first <title> wins in a document, and meta's comes first.
							title: meta?.title ?? titleFrom(userHead),
						},
						init,
					);
				}

				const headNodes: React.ReactNode[] = [];
				if (meta) {
					// Always include charset/viewport so opting into `meta` doesn't
					// silently drop the baseline head tags.
					headNodes.push(
						<meta key="charset" charSet="utf-8" />,
						<meta
							key="viewport"
							name="viewport"
							content="width=device-width, initial-scale=1"
						/>,
					);
					headNodes.push(...renderMetaTags(meta));
				} else if (!mod.head) {
					headNodes.push(...defaultHead(ctx.url.pathname));
				} else {
					// head() but no meta — still emit charset/viewport defaults.
					headNodes.push(
						<meta key="charset" charSet="utf-8" />,
						<meta
							key="viewport"
							name="viewport"
							content="width=device-width, initial-scale=1"
						/>,
					);
				}
				// Before the page's own head() so its tags can override the sheet.
				if (manifest?.css) {
					headNodes.push(
						<link key="sordo-css" rel="stylesheet" href={manifest.css} />,
					);
				}
				if (mod.head) {
					headNodes.push(
						<React.Fragment key="user-head">{userHead}</React.Fragment>,
					);
				}

				// A hydrated page's bundle replaces the island entries: the whole tree
				// hydrates, so per-island roots would be redundant.
				const clientScriptUrl =
					pageScript ??
					manifest?.byEntry?.[entry.bunPattern] ??
					manifest?.entry ??
					undefined;

				const props: Record<string, unknown> = { ...ctx.params };
				if (hasData) props.data = data;

				const tree = (
					<Shell
						headNodes={headNodes}
						clientScriptUrl={clientScriptUrl}
						bootstrap={bootstrap ? encodeBootstrap(bootstrap) : undefined}
					>
						<IslandChunks.Provider
							value={clientScriptUrl ? null : (manifest?.islands ?? null)}
						>
							{React.createElement(Page as React.FC, props)}
						</IslandChunks.Provider>
					</Shell>
				);

				const reactStream = await renderToReadableStream(tree, {
					onError: logOnce,
				});

				const combined = composeStream(reactStream, dev);

				const headers = new Headers(init.headers);
				if (!headers.has("Content-Type")) {
					headers.set("Content-Type", "text/html; charset=utf-8");
				}
				// Same URL serves HTML or a nav payload depending on NAV_HEADER.
				if (pageScript) headers.append("Vary", NAV_HEADER);
				return new Response(combined, { status: init.status ?? 200, headers });
			} catch (err) {
				logOnce(err);
				if (dev) return renderDevErrorPage(err);
				return internalErrorResponse();
			}
		},
	};
}

// A non-2xx status makes the client load the document instead, so a 404 or 410
// page is seen with its real status.
function navResponse(payload: NavPayload, init: PageInit = {}): Response {
	const headers = new Headers(init.headers);
	headers.set("Content-Type", "application/json; charset=utf-8");
	headers.set("Cache-Control", "no-store");
	headers.append("Vary", NAV_HEADER);
	return new Response(JSON.stringify(payload), {
		status: init.status ?? 200,
		headers,
	});
}

function composeStream(
	reactStream: ReadableStream<Uint8Array>,
	dev: boolean,
): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		async start(controller) {
			const reader = reactStream.getReader();
			const decoder = new TextDecoder();
			const encoder = new TextEncoder();
			let buffered = "";
			let injected = false;

			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					if (!dev || injected) {
						if (buffered) {
							controller.enqueue(encoder.encode(buffered));
							buffered = "";
						}
						controller.enqueue(value);
						continue;
					}
					buffered += decoder.decode(value, { stream: true });
					if (BODY_CLOSE_RE.test(buffered)) {
						const withInjection = buffered.replace(
							BODY_CLOSE_RE,
							`<script>${HMR_CLIENT_SCRIPT}</script></body>`,
						);
						controller.enqueue(encoder.encode(withInjection));
						buffered = "";
						injected = true;
					}
				}
				if (buffered) {
					if (dev && !injected) {
						controller.enqueue(encoder.encode(buffered));
						controller.enqueue(HMR_TAG_BYTES);
					} else {
						controller.enqueue(encoder.encode(buffered));
					}
				} else if (dev && !injected) {
					controller.enqueue(HMR_TAG_BYTES);
				}
				controller.close();
			} catch (err) {
				controller.error(err);
			}
		},
	});
}
