import {
	hydrateMarker,
	type IslandComponent,
	islandMarkers,
} from "./islands.ts";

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
	register(name: string, component: IslandComponent): void;
	hydrateAll(): void;
}

export function createClient(): SordoClient {
	const components: Record<string, IslandComponent> = {};

	return {
		register(name, component) {
			components[name] = component;
		},
		hydrateAll() {
			for (const marker of islandMarkers()) {
				const name = marker.getAttribute("data-island");
				if (!name) continue;
				const Component = components[name];
				if (!Component) {
					console.error("[sordo] unknown island:", name);
					continue;
				}
				hydrateMarker(marker, name, Component);
			}
		},
	};
}
