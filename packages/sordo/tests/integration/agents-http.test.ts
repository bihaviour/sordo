// Agent triggers and edge jobs over HTTP, on every path that wires them: the dev
// router, the built bun server and the edge worker (#123, #124).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createRenderer } from "../../src/render/index.tsx";
import { createRouter } from "../../src/router/index.ts";
import { createServer } from "../../src/server/index.ts";
import { waitForListen } from "../adapters/smoke-harness.ts";

// A private copy of the framework, so that the stub SDK beside it is what its
// `import("@anthropic-ai/sdk")` resolves to.
const root = mkdtempSync(join(import.meta.dir, "../fixtures/.agents-"));
const appDir = join(root, "app");
const framework = join(root, "framework/src");

const STUB_SDK = `export default class Anthropic {
	constructor({ apiKey }) {
		this.messages = {
			create: async () => null,
			async *stream() {
				yield { type: "content_block_start", content_block: { type: "text", text: "" } };
				yield { type: "content_block_delta", delta: { type: "text_delta", text: "key=" + apiKey } };
			},
		};
	}
}
`;

const FILES: Record<string, string> = {
	"node_modules/@anthropic-ai/sdk/package.json": JSON.stringify({
		name: "@anthropic-ai/sdk",
		type: "module",
		main: "index.js",
	}),
	"node_modules/@anthropic-ai/sdk/index.js": STUB_SDK,
	"app/agents/booking.ts": `export default {
	name: "booking",
	model: "m",
	triggers: ["POST /api/booking/chat"],
}
`,
	"app/jobs/refresh.ts": `export default {
	name: "refresh",
	schedule: "*/15 * * * *",
	tz: "UTC",
	async handler(ctx) {
		const ran = (globalThis.__jobRuns ??= [])
		ran.push(typeof ctx.anthropic.messages.stream)
	},
}
`,
	"app/middleware.ts": `export default async (req, ctx, next) => {
	if (req.headers.has("x-deny")) return new Response("denied", { status: 401 })
	return next()
}
`,
	"app/routes/index.tsx": `export default () => <p>home</p>
`,
};

const chat = (headers: Record<string, string> = {}) => ({
	method: "POST",
	headers: { "Content-Type": "application/json", ...headers },
	body: JSON.stringify({ message: "hi" }),
});

async function build(target: "bun" | "edge"): Promise<string> {
	const outDir = join(root, `out-${target}`);
	const proc = Bun.spawn(
		[
			process.execPath,
			"-e",
			`const { build } = await import(${JSON.stringify(join(framework, "build/index.ts"))});
await build(${JSON.stringify({ appDir, outDir, target })});`,
		],
		{ stdout: "ignore", stderr: "pipe" },
	);
	const [stderr, code] = await Promise.all([
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(stderr);
	if (target === "edge") expect(stderr).toContain("will not run by themselves");
	return outDir;
}

beforeAll(async () => {
	cpSync(join(import.meta.dir, "../../src"), framework, { recursive: true });
	for (const [path, content] of Object.entries(FILES)) {
		await Bun.write(join(root, path), content);
	}
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("agent triggers over HTTP", () => {
	test("dev router serves the trigger, behind middleware", async () => {
		const router = await createRouter({
			appDir,
			renderer: createRenderer({ dev: true }),
			dev: true,
		});
		const server = createServer({
			routes: router.routes,
			fallback: router.fallback,
		});
		const url = "http://x/api/booking/chat";

		const denied = await server.fetch(
			new Request(url, chat({ "x-deny": "1" })),
		);
		expect(denied.status).toBe(401);

		const previous = process.env.ANTHROPIC_API_KEY;
		const logged: unknown[] = [];
		const orig = console.error;
		console.error = (...args: unknown[]) => logged.push(args);
		delete process.env.ANTHROPIC_API_KEY;
		try {
			const res = await server.fetch(new Request(url, chat()));
			expect(res.status).toBe(500);
			expect(await res.json()).toMatchObject({ error: "MissingAnthropicKey" });
			expect(logged).toHaveLength(1);
		} finally {
			console.error = orig;
			if (previous !== undefined) process.env.ANTHROPIC_API_KEY = previous;
		}
	});

	test("built bun server answers an error, then streams with a key", async () => {
		const outDir = await build("bun");
		for (const key of [undefined, "sk-bun"]) {
			const port = 33000 + Math.floor(Math.random() * 1000);
			const proc = Bun.spawn(
				[process.execPath, join(outDir, "server/server-entry.js")],
				{
					cwd: root,
					env: {
						...process.env,
						ANTHROPIC_API_KEY: key,
						PORT: String(port),
					},
					stdout: "pipe",
					stderr: "pipe",
				},
			);
			try {
				const base = `http://127.0.0.1:${port}`;
				await waitForListen(`${base}/`, proc);
				const res = await fetch(`${base}/api/booking/chat`, chat());
				if (key) {
					expect(res.status).toBe(200);
					expect(await res.text()).toBe("key=sk-bun");
				} else {
					expect(res.status).toBe(500);
					expect(await res.text()).toContain("MissingAnthropicKey");
				}
			} finally {
				proc.kill();
				await proc.exited;
			}
		}
	}, 60_000);

	test("edge worker reads the key from env and runs jobs", async () => {
		const outDir = await build("edge");
		const worker = (await import(join(outDir, "worker.js"))).default;
		const env = { ANTHROPIC_API_KEY: "sk-edge" };

		const res = await worker.fetch(
			new Request("http://x/api/booking/chat", chat()),
			env,
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("key=sk-edge");

		const runs = () => (globalThis as { __jobRuns?: string[] }).__jobRuns;
		await worker.scheduled({ cron: "*/15  * * * *" }, env);
		expect(runs()).toEqual(["function"]);
		delete (globalThis as { __jobRuns?: string[] }).__jobRuns;
	}, 60_000);
});
