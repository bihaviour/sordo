import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Drives the real `sordo dev` CLI against a throwaway app, so tests exercise
// the parent's app-tree watcher and the child's `bun --hot` together.

const PKG_DIR = resolve(import.meta.dir, "../..");
const ROOT_NODE_MODULES = resolve(PKG_DIR, "../../node_modules");
// Polling returns as soon as the condition holds, so a long deadline costs
// nothing when green. It has to absorb a cold `bun` start plus a dev build on
// a loaded CI runner or laptop, which can take tens of seconds.
export const DEADLINE_MS = 60_000;

export const SERVER_TS = `import { type DevServer, setupDevClient } from "@sordo/core/dev";
import { createRenderer } from "@sordo/core/render";
import { createRouter } from "@sordo/core/router";
import { startServer } from "@sordo/core/server";

export default async function start(opts: {
	devServer: DevServer;
	port: number;
	host: string;
	appDir: string;
}): Promise<void> {
	const devClient = await setupDevClient({ appDir: opts.appDir });
	const renderer = createRenderer({ manifest: devClient.manifest, dev: true });
	const router = await createRouter({ appDir: opts.appDir, renderer });
	startServer({
		port: opts.port,
		hostname: opts.host,
		dev: true,
		devServer: opts.devServer,
		routes: { ...devClient.routes, ...router.routes },
		fallback: router.fallback,
	});
}
`;

export interface DevApp {
	root: string;
	base: string;
	/** Combined stdout + stderr of the dev process so far. */
	output(): string;
	/** Writes `rel` (relative to the app root), creating parent dirs. */
	write(rel: string, content: string): void;
	get(
		path: string,
		init?: RequestInit,
	): Promise<{ status: number; body: string }>;
	/** Polls `probe` until it returns true; throws with the dev log on timeout. */
	until(
		probe: () => Promise<boolean> | boolean,
		timeoutMs?: number,
	): Promise<void>;
	/** Opens an HMR WebSocket and resolves once the server's hello arrives. */
	hmr(): Promise<HmrClient>;
	/** Waits for the dev child to come back with a server id other than `previousId`. */
	untilRestarted(previousId: string, timeoutMs?: number): Promise<void>;
	stop(): Promise<void>;
}

export interface HmrClient {
	/** Server id from the hello; changes only when the dev child restarts. */
	serverId: string;
	messages: Record<string, unknown>[];
	close(): void;
}

function freePort(): number {
	const s = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = s.port ?? 0;
	s.stop(true);
	return port;
}

export async function startDevApp(
	prefix: string,
	files: Record<string, string>,
	ready: (app: DevApp) => Promise<boolean>,
	flags: string[] = [],
): Promise<DevApp> {
	const root = mkdtempSync(join(tmpdir(), prefix));
	// Mirror an installed app: `node_modules/sordo` resolves to this package,
	// and React comes from the same tree as the framework.
	symlinkSync(ROOT_NODE_MODULES, join(root, "node_modules"));
	const write = (rel: string, content: string): void => {
		const abs = join(root, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, content);
	};
	write(
		"tsconfig.json",
		JSON.stringify({
			compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" },
		}),
	);
	write("app/server.ts", SERVER_TS);
	for (const [rel, content] of Object.entries(files)) write(rel, content);

	const port = freePort();
	const base = `http://127.0.0.1:${port}`;
	let log = "";
	const proc = Bun.spawn(
		[
			"bun",
			join(PKG_DIR, "bin/sordo.ts"),
			"--no-update-check",
			"dev",
			"--no-open",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
			...flags,
		],
		{
			cwd: root,
			env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	for (const stream of [proc.stdout, proc.stderr]) {
		stream.pipeTo(
			new WritableStream({
				write(chunk) {
					log += new TextDecoder().decode(chunk);
				},
			}),
		);
	}

	const app: DevApp = {
		root,
		base,
		output: () => log,
		write,
		async get(path, init) {
			const res = await fetch(`${base}${path}`, init);
			return { status: res.status, body: await res.text() };
		},
		async until(probe, timeoutMs = DEADLINE_MS) {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				try {
					if (await probe()) return;
				} catch {
					// Server mid-restart; keep polling.
				}
				await Bun.sleep(100);
			}
			throw new Error(
				`timed out waiting for the dev server\n--- dev output ---\n${log}`,
			);
		},
		async hmr() {
			const ws = new WebSocket(`${base.replace(/^http/, "ws")}/__sordo_hmr`);
			const messages: Record<string, unknown>[] = [];
			ws.addEventListener("message", (e) => {
				messages.push(JSON.parse(String(e.data)) as Record<string, unknown>);
			});
			const opened = new Promise<void>((res, rej) => {
				ws.addEventListener("open", () => res());
				ws.addEventListener("error", () => rej(new Error("hmr socket error")));
			});
			try {
				await opened;
				await app.until(() => messages.some((m) => m.type === "hello"), 10_000);
			} catch (err) {
				ws.close();
				throw err;
			}
			return {
				serverId: String(messages[0]?.serverId),
				messages,
				close: () => ws.close(),
			};
		},
		async untilRestarted(previousId, timeoutMs = DEADLINE_MS) {
			await app.until(async () => {
				const client = await app.hmr();
				client.close();
				return client.serverId !== previousId;
			}, timeoutMs);
		},
		async stop() {
			proc.kill("SIGTERM");
			await proc.exited;
			rmSync(root, { recursive: true, force: true });
		},
	};

	try {
		await app.until(() => ready(app));
	} catch (err) {
		await app.stop();
		throw err;
	}
	return app;
}
