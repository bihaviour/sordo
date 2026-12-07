import { expect, test } from "bun:test";
import { join } from "node:path";
import {
	CASES,
	type Case,
	type Discovered,
	type Expectation,
	type Target,
} from "./cases.ts";

export const FIXTURE = join(
	import.meta.dir,
	"..",
	"fixtures",
	"conformance-app",
);

// Runs every row as a plain test, to see the real failure behind a marker.
const IGNORE_KNOWN = Bun.env.SORDO_CONFORMANCE_IGNORE_KNOWN === "1";

export interface RunningServer {
	base: string;
	logs: () => string;
	discovered: Discovered;
}

export function randomPort(): number {
	return 31000 + Math.floor(Math.random() * 1000);
}

// Drains stdout and stderr into one buffer so a test can look for a log line.
export function collectLogs(proc: Bun.Subprocess<"ignore", "pipe", "pipe">): {
	logs: () => string;
} {
	let text = "";
	for (const stream of [proc.stdout, proc.stderr]) {
		const decoder = new TextDecoder();
		void (async () => {
			const reader = stream.getReader();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) return;
				text += decoder.decode(value, { stream: true });
			}
		})();
	}
	return { logs: () => text };
}

export async function discover(base: string): Promise<Discovered> {
	const html = await (await fetch(`${base}/`)).text();
	const chunk = html.match(/\/_sordo\/client\/[^"'\s]+\.js/)?.[0];
	if (!chunk) throw new Error(`no client chunk referenced by ${base}/`);
	return { clientChunk: chunk };
}

// `server` is read lazily: tests are registered at import time, the server
// starts in the caller's beforeAll.
export function registerConformance(
	target: Target,
	server: () => RunningServer,
	options: { skip?: boolean } = {},
): void {
	for (const c of CASES) {
		const issue = IGNORE_KNOWN ? undefined : c.known?.[target];
		const name =
			issue === undefined
				? `${target}: ${c.name}`
				: `${target}: ${c.name} [known #${issue}]`;
		const run = options.skip
			? test.skip
			: issue === undefined
				? test
				: test.failing;
		run(name, () => check(c, server()));
	}
}

async function check(c: Case, server: RunningServer): Promise<void> {
	const path =
		typeof c.path === "function" ? c.path(server.discovered) : c.path;
	const res = await fetch(`${server.base}${path}`, {
		method: c.method ?? "GET",
		redirect: "manual",
	});
	await assertResponse(res, c.expect, server);
}

async function assertResponse(
	res: Response,
	want: Expectation,
	server: RunningServer,
): Promise<void> {
	expect(res.status).toBeOneOf([want.status].flat());

	if (want.contentType !== undefined) {
		const media = (res.headers.get("content-type") ?? "")
			.split(";")[0]
			?.trim()
			.toLowerCase();
		expect(media).toBeOneOf([want.contentType].flat());
	}

	for (const [name, value] of Object.entries(want.headers ?? {})) {
		const got = res.headers.get(name);
		if (typeof value === "string") expect(got).toBe(value);
		else expect(got ?? "").toMatch(value);
	}

	if (want.allow !== undefined) {
		const allow = (res.headers.get("allow") ?? "")
			.split(",")
			.map((m) => m.trim().toUpperCase())
			.filter(Boolean)
			.sort();
		expect(allow).toEqual([...want.allow].sort());
	}

	if (want.location !== undefined) {
		const location = res.headers.get("location");
		expect(location).not.toBeNull();
		expect(new URL(location ?? "", server.base).pathname).toBe(want.location);
	}

	if (want.setCookies !== undefined) {
		const pairs = res.headers
			.getSetCookie()
			.map((c) => c.split(";")[0]?.trim());
		expect(pairs).toEqual(want.setCookies);
	}

	if (want.json !== undefined) {
		expect(await res.json()).toEqual(want.json);
	} else if (want.body !== undefined) {
		const body = await res.text();
		if (typeof want.body === "string") expect(body).toContain(want.body);
		else expect(body).toMatch(want.body);
	} else {
		await res.body?.cancel();
	}

	if (want.log !== undefined) {
		const needle = want.log;
		const deadline = Date.now() + 2_000;
		while (!server.logs().includes(needle) && Date.now() < deadline) {
			await Bun.sleep(50);
		}
		expect(server.logs()).toContain(needle);
	}
}
