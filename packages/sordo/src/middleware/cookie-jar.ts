// Minimal stand-in for Bun.CookieMap on runtimes that lack it (the `edge`
// target). Covers the surface middleware relies on: read the inbound Cookie
// header, set/delete, and flush changes as Set-Cookie values.

export interface CookieOptions {
	domain?: string;
	path?: string;
	expires?: Date | number | string;
	maxAge?: number;
	secure?: boolean;
	httpOnly?: boolean;
	sameSite?: "strict" | "lax" | "none" | "Strict" | "Lax" | "None";
	partitioned?: boolean;
}

export interface CookieInit extends CookieOptions {
	name: string;
	value: string;
}

function decode(v: string): string {
	try {
		return decodeURIComponent(v);
	} catch {
		return v;
	}
}

// RFC 6265 cookie-name token; attribute values must not smuggle `;` or CTLs.
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
function isUnsafeAttr(v: string): boolean {
	for (let i = 0; i < v.length; i++) {
		const c = v.charCodeAt(i);
		if (c === 0x3b || c < 0x20 || c === 0x7f) return true;
	}
	return false;
}

function assertSafe(c: CookieInit): void {
	if (!TOKEN.test(c.name)) {
		throw new TypeError(`Invalid cookie name: ${JSON.stringify(c.name)}`);
	}
	for (const key of ["domain", "path"] as const) {
		const v = c[key];
		if (v !== undefined && isUnsafeAttr(v)) {
			throw new TypeError(`Invalid cookie ${key}: ${JSON.stringify(v)}`);
		}
	}
}

function serialize(c: CookieInit): string {
	const parts = [`${c.name}=${encodeURIComponent(c.value)}`];
	if (c.domain) parts.push(`Domain=${c.domain}`);
	parts.push(`Path=${c.path ?? "/"}`);
	if (c.expires !== undefined) {
		parts.push(`Expires=${new Date(c.expires).toUTCString()}`);
	}
	if (c.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(c.maxAge)}`);
	if (c.secure) parts.push("Secure");
	if (c.httpOnly) parts.push("HttpOnly");
	if (c.sameSite) {
		const s = c.sameSite.toLowerCase();
		parts.push(`SameSite=${s[0]?.toUpperCase()}${s.slice(1)}`);
	}
	if (c.partitioned) parts.push("Partitioned");
	return parts.join("; ");
}

export class CookieJar {
	readonly #values = new Map<string, string>();
	readonly #changes = new Map<string, CookieInit>();

	constructor(header = "") {
		for (const pair of header.split(";")) {
			const eq = pair.indexOf("=");
			if (eq <= 0) continue;
			const name = pair.slice(0, eq).trim();
			if (name && !this.#values.has(name)) {
				this.#values.set(name, decode(pair.slice(eq + 1).trim()));
			}
		}
	}

	get size(): number {
		return this.#values.size;
	}

	get(name: string): string | null {
		return this.#values.get(name) ?? null;
	}

	has(name: string): boolean {
		return this.#values.has(name);
	}

	set(
		nameOrInit: string | CookieInit,
		value?: string,
		options: CookieOptions = {},
	): void {
		const init: CookieInit =
			typeof nameOrInit === "string"
				? { ...options, name: nameOrInit, value: value ?? "" }
				: nameOrInit;
		assertSafe(init);
		this.#values.set(init.name, init.value);
		this.#changes.set(init.name, init);
	}

	delete(
		nameOrOptions:
			| string
			| (Pick<CookieOptions, "domain" | "path"> & { name: string }),
	): void {
		const opts =
			typeof nameOrOptions === "string"
				? { name: nameOrOptions }
				: nameOrOptions;
		assertSafe({ ...opts, value: "" });
		this.#values.delete(opts.name);
		this.#changes.set(opts.name, { ...opts, value: "", expires: 0, maxAge: 0 });
	}

	entries(): IterableIterator<[string, string]> {
		return this.#values.entries();
	}

	[Symbol.iterator](): IterableIterator<[string, string]> {
		return this.entries();
	}

	toSetCookieHeaders(): string[] {
		return [...this.#changes.values()].map(serialize);
	}
}
