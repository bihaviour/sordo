import type { ComponentType } from "react";
import * as React from "react";
import { hydrateRoot } from "react-dom/client";

export { Link, type LinkProps } from "./link.tsx";
export {
	bootPage,
	getCurrentRoute,
	type HydratePageOptions,
	hydratePage,
	type NavigateOptions,
	navigate,
	type PageExports,
	prefetch,
	resetPageRuntime,
} from "./page.ts";

export interface SordoClient {
	register(
		name: string,
		component: ComponentType<Record<string, unknown>>,
	): void;
	hydrateAll(): void;
}

export function createClient(): SordoClient {
	const components: Record<string, ComponentType<Record<string, unknown>>> = {};

	return {
		register(name, component) {
			components[name] = component;
		},
		hydrateAll() {
			const markers = document.querySelectorAll<HTMLElement>("[data-island]");
			markers.forEach((marker) => {
				const name = marker.getAttribute("data-island");
				if (!name) return;
				const Component = components[name];
				if (!Component) {
					console.error("[sordo] unknown island:", name);
					return;
				}
				let props: Record<string, unknown> = {};
				const propsTag = marker.nextElementSibling;
				if (
					propsTag &&
					(propsTag as Element).matches?.(
						`script[data-props][data-for="${name}"]`,
					)
				) {
					try {
						props = JSON.parse(propsTag.textContent || "{}");
					} catch (e) {
						console.error(`[sordo] island props parse for '${name}':`, e);
					}
				}
				try {
					hydrateRoot(marker, React.createElement(Component, props));
				} catch (e) {
					console.error(`[sordo] hydrate failed for island '${name}':`, e);
				}
			});
		},
	};
}
