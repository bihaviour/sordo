// The island half of the browser runtime. Kept apart from `index.ts` so an
// island page downloads neither `Link` nor the whole-page router.
import type { ComponentType } from "react";
import * as React from "react";
import { hydrateRoot } from "react-dom/client";

export type IslandComponent = ComponentType<Record<string, unknown>>;

// Upper bound on how long `hydrate="idle"` waits on a busy main thread.
const IDLE_TIMEOUT_MS = 2000;

// Called by every generated island entry: hydrates that island's markers only.
export function bootIsland(name: string, Component: IslandComponent): void {
	const start = () => {
		for (const marker of islandMarkers()) {
			if (marker.getAttribute("data-island") === name) {
				hydrateMarker(marker, name, Component);
			}
		}
	};
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", start, { once: true });
	} else {
		start();
	}
}

export function islandMarkers(): HTMLElement[] {
	return Array.from(document.querySelectorAll<HTMLElement>("[data-island]"));
}

// Hydrates one marker now, or later when its `data-hydrate` asks for that.
export function hydrateMarker(
	marker: HTMLElement,
	name: string,
	Component: IslandComponent,
): void {
	const run = () => {
		const props = readProps(marker, name);
		try {
			hydrateRoot(marker, React.createElement(Component, props));
		} catch (e) {
			console.error(`[sordo] hydrate failed for island '${name}':`, e);
		}
	};
	const when = marker.getAttribute("data-hydrate");
	if (when === "idle") {
		if (typeof requestIdleCallback === "function") {
			requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
		} else {
			setTimeout(run, 1);
		}
		return;
	}
	if (when === "visible" && typeof IntersectionObserver === "function") {
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			observer.disconnect();
			run();
		});
		for (const target of visibilityTargets(marker)) observer.observe(target);
		return;
	}
	run();
}

// The marker is `display: contents`, so it has no box and IntersectionObserver
// never reports it as intersecting. Watch the boxed elements it renders
// (looking through nested boxless ones, such as another island's marker); an
// island that renders none falls back to its nearest boxed ancestor. Targets
// are taken once: if the subtree is replaced before it scrolls into view, the
// island does not hydrate.
function visibilityTargets(marker: HTMLElement): Element[] {
	const targets = boxedDescendants(marker);
	if (targets.length > 0) return targets;
	for (let el = marker.parentElement; el; el = el.parentElement) {
		if (hasBox(el)) return [el];
	}
	return [document.body];
}

function boxedDescendants(el: Element): Element[] {
	return Array.from(el.children).flatMap((child) =>
		hasBox(child) ? [child] : boxedDescendants(child),
	);
}

function hasBox(el: Element): boolean {
	return el.getClientRects().length > 0;
}

function readProps(marker: HTMLElement, name: string): Record<string, unknown> {
	const propsTag = marker.nextElementSibling;
	if (!propsTag?.matches?.(`script[data-props][data-for="${name}"]`)) return {};
	try {
		return JSON.parse(propsTag.textContent || "{}");
	} catch (e) {
		console.error(`[sordo] island props parse for '${name}':`, e);
		return {};
	}
}
