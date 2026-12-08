import * as React from "react";

export type IslandHydrate = "load" | "idle" | "visible";

// Island name → entry chunk URL, provided by the renderer. Null on whole-tree
// hydrated pages and outside the renderer, where islands link no script.
// Keyed globally: a linked install can load this module twice, and the page's
// `<Island>` must still see the renderer's context.
const CONTEXT_KEY = Symbol.for("sordo.island-chunks");
const globals = globalThis as {
	[CONTEXT_KEY]?: React.Context<Record<string, string> | null>;
};
export const IslandChunks: React.Context<Record<string, string> | null> =
	globals[CONTEXT_KEY] ??
	React.createContext<Record<string, string> | null>(null);
globals[CONTEXT_KEY] = IslandChunks;

const warned = new Set<string>();

export interface IslandProps {
	// Registered island name (matches the file in `app/islands/`).
	name: string;
	// JSON-serializable props passed to the client component on hydrate.
	props?: Record<string, unknown>;
	// Pre-rendered SSR output of the island component. Required so SSR HTML
	// matches what `hydrateRoot` will render — otherwise React logs a
	// hydration-mismatch warning and discards the SSR tree.
	children?: React.ReactNode;
	// When to hydrate: on page load (default), when the browser is idle, or when
	// the island scrolls into view. "visible" watches the island's rendered
	// elements; an island that renders only text watches its nearest boxed
	// ancestor instead, so it hydrates once that ancestor is on screen.
	hydrate?: IslandHydrate;
}

// Renders the marker + props blob the client runtime looks for. Layout:
//   <div data-island="<name>">…SSR output…</div>
//   <script type="application/json" data-props data-for="<name>">{"…":…}</script>
//
// The script must be the marker's `nextElementSibling` — that's how the
// runtime locates it via `matches('script[data-props][data-for="<name>"]')`.
//
// The island's own module script is an async `<script src>`, which React hoists
// out of this position and emits once per URL, Suspense boundaries included.
export function Island({ name, props, children, hydrate }: IslandProps) {
	const chunks = React.useContext(IslandChunks);
	const src = chunks && Object.hasOwn(chunks, name) ? chunks[name] : undefined;
	if (chunks && !src && !warned.has(name)) {
		warned.add(name);
		console.warn(`[sordo] unknown island: ${name} (no file in app/islands/)`);
	}
	// `<` is the only character that can break out of a <script> raw-text element.
	// React escapes it inside text children to `\u003c`, which JSON.parse accepts.
	const json = JSON.stringify(props ?? {});
	return (
		<>
			{src ? <script type="module" async src={src} /> : null}
			<div
				data-island={name}
				data-hydrate={hydrate === "load" ? undefined : hydrate}
			>
				{children}
			</div>
			<script type="application/json" data-props data-for={name}>
				{json}
			</script>
		</>
	);
}
