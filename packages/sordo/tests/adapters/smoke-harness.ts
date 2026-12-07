import { expect } from "bun:test";

// The oldest date the edge bundle boots on: React 19's server build creates a
// MessageChannel at module scope, which workerd only exposes from this date.
export const EDGE_COMPATIBILITY_DATE = "2025-08-15";

export async function runSmokeSuite(base: string): Promise<void> {
	const get = (p: string): Promise<Response> =>
		fetch(`${base}${p}`, { redirect: "manual" });
	const post = (p: string, body: unknown): Promise<Response> =>
		fetch(`${base}${p}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
			redirect: "manual",
		});

	// 1. SSR root
	const home = await get("/");
	expect(home.status).toBe(200);
	const html = await home.text();
	expect(html).toContain("edge smoke");

	// 2. Island marker in HTML — React may split text with an HTML comment so
	// match "count:" and "1" separately.
	expect(html).toMatch(/count:.*1/);

	// 3. API GET
	const apiGet = await get("/api/ping");
	expect(apiGet.status).toBe(200);
	expect(await apiGet.json()).toMatchObject({ ok: true });

	// 4. API POST
	const apiPost = await post("/api/ping", { value: 42 });
	expect(apiPost.status).toBe(200);
	expect(await apiPost.json()).toMatchObject({ ok: true, echo: 42 });

	// 5. Middleware redirect
	const redir = await get("/old");
	expect([301, 302, 307, 308]).toContain(redir.status);
	expect(redir.headers.get("location")).toBe("/about");

	// 6. 404
	const missing = await get("/does-not-exist");
	expect(missing.status).toBe(404);

	// 7. Cookies: read the inbound header, flush a Set-Cookie (#51)
	const cookie = await fetch(`${base}/api/cookie`, {
		headers: { cookie: "seen=yes" },
		redirect: "manual",
	});
	expect(cookie.status).toBe(200);
	expect(await cookie.json()).toEqual({ seen: "yes" });
	expect(cookie.headers.get("set-cookie") ?? "").toContain("visited=1");
}

/**
 * Polls `url` until the server answers. On timeout, or if `proc` exits first,
 * the runtime's stderr is put in the error: a Worker that dies at startup
 * otherwise shows up only as a timeout.
 */
export async function waitForListen(
	url: string,
	proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
	timeoutMs = 30_000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let exited = false;
	void proc.exited.then(() => {
		exited = true;
	});
	while (Date.now() < deadline && !exited) {
		try {
			const res = await fetch(url, { redirect: "manual" });
			if (res.status < 500) return;
		} catch {}
		await Bun.sleep(150);
	}
	if (!exited) proc.kill();
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	const why = exited
		? `runtime exited with code ${proc.exitCode}`
		: `timed out after ${timeoutMs}ms`;
	throw new Error(
		`${url} never answered: ${why}\n--- stderr ---\n${stderr}\n--- stdout ---\n${stdout}`,
	);
}
