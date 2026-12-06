import { expect, test } from "bun:test";
import { CookieJar } from "../../src/middleware/cookie-jar.ts";

test("parses the Cookie header, first value wins, values decoded", () => {
	const jar = new CookieJar("a=1; b=hello%20world; a=2; junk; =x");
	expect(jar.get("a")).toBe("1");
	expect(jar.get("b")).toBe("hello world");
	expect(jar.has("junk")).toBe(false);
	expect(jar.get("missing")).toBeNull();
	expect(jar.size).toBe(2);
});

test("unchanged jar flushes nothing", () => {
	expect(new CookieJar("a=1").toSetCookieHeaders()).toEqual([]);
});

test("set serializes attributes; later set of the same name replaces it", () => {
	const jar = new CookieJar();
	jar.set("s", "x");
	jar.set("s", "a b", {
		httpOnly: true,
		secure: true,
		sameSite: "lax",
		maxAge: 60,
		path: "/app",
	});
	jar.set({ name: "t", value: "1", domain: "example.com" });
	expect(jar.get("s")).toBe("a b");
	expect(jar.toSetCookieHeaders()).toEqual([
		"s=a%20b; Path=/app; Max-Age=60; Secure; HttpOnly; SameSite=Lax",
		"t=1; Domain=example.com; Path=/",
	]);
});

test("delete expires the cookie and drops it from reads", () => {
	const jar = new CookieJar("sid=abc");
	jar.delete("sid");
	expect(jar.has("sid")).toBe(false);
	expect(jar.toSetCookieHeaders()).toEqual([
		"sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0",
	]);
});

test("rejects names and attributes that would inject Set-Cookie attributes", () => {
	const jar = new CookieJar();
	expect(() => jar.set("a;b", "1")).toThrow(TypeError);
	expect(() => jar.set("a b", "1")).toThrow(TypeError);
	expect(() => jar.set("s", "1", { path: "/; Domain=evil.com" })).toThrow(
		TypeError,
	);
	expect(() => jar.set("s", "1", { domain: "x.com\r\nX-Evil: 1" })).toThrow(
		TypeError,
	);
	expect(() => jar.delete({ name: "s", path: "/;Secure" })).toThrow(TypeError);
	expect(jar.toSetCookieHeaders()).toEqual([]);
});

test("values are percent-encoded, so they cannot carry attributes", () => {
	const jar = new CookieJar();
	jar.set("s", "x; Domain=evil.com");
	expect(jar.toSetCookieHeaders()).toEqual([
		"s=x%3B%20Domain%3Devil.com; Path=/",
	]);
});
