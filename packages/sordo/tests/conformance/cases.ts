// The HTTP behaviour both build targets must share (#105). Each row states the
// correct behaviour, not what either target does today. A row that a target
// still gets wrong names the open issue in `known`; the runner turns it into a
// `test.failing`, so fixing the defect fails the suite until the marker goes.

export type Target = "bun" | "edge";

export interface Discovered {
	clientChunk: string;
}

export interface Expectation {
	status: number | number[];
	// Media type only (the part before `;`); a list accepts any of them.
	contentType?: string | string[];
	headers?: Record<string, string | RegExp>;
	// Methods the `Allow` header must list, compared as a set.
	allow?: string[];
	// Path the `Location` header must resolve to.
	location?: string;
	body?: string | RegExp;
	json?: unknown;
	// Every Set-Cookie header, as `name=value` pairs, in order.
	setCookies?: string[];
	// Text the server must write to its own log for this request.
	log?: string;
}

export interface Case {
	name: string;
	method?: string;
	path: string | ((d: Discovered) => string);
	expect: Expectation;
	known?: Partial<Record<Target, number>>;
}

export const CASES: Case[] = [
	{
		name: "GET page renders HTML",
		path: "/",
		expect: {
			status: 200,
			contentType: "text/html",
			body: "conformance home",
			headers: { "x-conformance-mw": "1" },
		},
	},
	{
		name: "HEAD page answers like GET",
		method: "HEAD",
		path: "/",
		expect: { status: 200, contentType: "text/html" },
		known: { bun: 112, edge: 112 },
	},
	{
		name: "HEAD API route answers like GET",
		method: "HEAD",
		path: "/api/json",
		expect: { status: 200, contentType: "application/json" },
		known: { bun: 112, edge: 112 },
	},
	{
		name: "POST to a page is 405 with Allow, through middleware",
		method: "POST",
		path: "/",
		expect: {
			status: 405,
			allow: ["GET", "HEAD"],
			headers: { "x-conformance-mw": "1" },
		},
		known: { bun: 114, edge: 114 },
	},
	{
		name: "DELETE on an API route without that handler is 405 with Allow",
		method: "DELETE",
		path: "/api/methods",
		expect: {
			status: 405,
			allow: ["GET", "HEAD", "POST"],
			headers: { "x-conformance-mw": "1" },
		},
		known: { bun: 114, edge: 114 },
	},
	{
		name: "OPTIONS on an API route lists the allowed methods",
		method: "OPTIONS",
		path: "/api/methods",
		expect: {
			status: [204, 405],
			allow: ["GET", "HEAD", "POST"],
			headers: { "x-conformance-mw": "1" },
		},
		known: { bun: 114, edge: 114 },
	},
	{
		name: "trailing slash on an API route redirects to the canonical path",
		path: "/api/json/",
		expect: { status: 308, location: "/api/json" },
		known: { bun: 113, edge: 113 },
	},
	{
		name: "trailing slash on a page redirects to the canonical path",
		path: "/docs/intro/",
		expect: { status: 308, location: "/docs/intro" },
		known: { bun: 113, edge: 113 },
	},
	{
		name: "duplicate slashes redirect to the canonical path",
		path: "//docs//intro",
		expect: { status: 308, location: "/docs/intro" },
		known: { bun: 113, edge: 113 },
	},
	{
		name: "dynamic page param",
		path: "/docs/intro",
		expect: { status: 200, contentType: "text/html", body: "slug=intro" },
	},
	{
		name: "percent-encoded UTF-8 param is decoded",
		path: "/api/echo/caf%C3%A9",
		expect: { status: 200, json: { params: { id: "café" } } },
	},
	{
		name: "percent-encoded slash stays inside one param",
		path: "/api/echo/a%2Fb",
		expect: { status: 200, json: { params: { id: "a/b" } } },
	},
	{
		name: "malformed percent-encoding is a client error",
		path: "/api/echo/%E0%A4%A",
		expect: { status: [400, 404] },
		known: { bun: 116, edge: 116 },
	},
	{
		name: "catch-all API route receives its named param",
		path: "/api/files/a/b/c",
		expect: { status: 200, json: { params: { rest: "a/b/c" } } },
		known: { bun: 109, edge: 109 },
	},
	{
		name: "catch-all page receives its named param",
		path: "/files/a/b/c",
		expect: { status: 200, contentType: "text/html", body: "rest=a/b/c" },
		known: { bun: 109, edge: 109 },
	},
	{
		name: "string Response body is text/plain",
		path: "/api/plain",
		expect: { status: 200, contentType: "text/plain", body: "hello" },
		known: { bun: 108 },
	},
	{
		name: "ctx.json is application/json",
		path: "/api/json",
		expect: {
			status: 200,
			contentType: "application/json",
			json: { ok: true },
		},
	},
	{
		name: "ctx.html is text/html",
		path: "/api/html",
		expect: { status: 200, contentType: "text/html", body: "<p>html</p>" },
	},
	{
		name: "throwing loader is a logged 500",
		path: "/boom-loader",
		expect: { status: 500, log: "conformance loader exploded" },
		known: { bun: 115, edge: 115 },
	},
	{
		name: "throwing component is a logged 500",
		path: "/boom-render",
		expect: { status: 500, log: "conformance render exploded" },
		known: { bun: 115, edge: 115 },
	},
	{
		name: "unknown page path is a typed 404",
		path: "/no-such-page",
		expect: {
			status: 404,
			contentType: ["text/html", "text/plain"],
			headers: { "x-conformance-mw": "1" },
		},
		known: { bun: 108 },
	},
	{
		name: "unknown API path is a 404",
		path: "/api/no-such-route",
		expect: { status: 404, headers: { "x-conformance-mw": "1" } },
	},
	{
		name: "a cookie set once is emitted once",
		path: "/api/cookie",
		expect: { status: 200, setCookies: ["session=abc"] },
		known: { bun: 110 },
	},
	{
		name: "public/ file is served",
		path: "/_sordo/assets/robots.txt",
		expect: { status: 200, contentType: "text/plain", body: "User-agent: *" },
		known: { bun: 106 },
	},
	{
		name: "client chunks are cached immutably",
		path: (d) => d.clientChunk,
		expect: {
			status: 200,
			contentType: "text/javascript",
			headers: { "cache-control": /\bimmutable\b/ },
		},
	},
];
