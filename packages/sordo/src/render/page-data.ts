// Lets a `loader` set the status and headers of the page it feeds. A wrapper
// rather than a `{ data, status }` shape, so existing loader results that happen
// to carry those keys keep their meaning. `Symbol.for` survives a second copy
// of the framework.
const PAGE_DATA = Symbol.for("sordo.pageData");

export interface PageInit {
	status?: number;
	headers?: ConstructorParameters<typeof Headers>[0];
}

export interface PageData<T = unknown> {
	readonly [PAGE_DATA]: true;
	readonly data: T;
	readonly init: PageInit;
}

export function pageData<T>(data: T, init: PageInit = {}): PageData<T> {
	return { [PAGE_DATA]: true, data, init };
}

export function isPageData(value: unknown): value is PageData {
	return typeof value === "object" && value !== null && PAGE_DATA in value;
}
