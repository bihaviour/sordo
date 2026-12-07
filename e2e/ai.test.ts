// Agents and jobs with the real @anthropic-ai/sdk, installed from the peer range
// into an isolated-linker workspace, against a local stand-in for the API (#149).
// The workerd rows skip without `workerd` on PATH.
//
// To run the same rows against the real API (billed, a few small requests):
//   SORDO_E2E_API_KEY=<key> bun test ./e2e/ai.test.ts --timeout 180000
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	boot,
	freePort,
	get,
	packPackages,
	REPO,
	run,
	type Server,
	serve,
} from "./harness.ts";

const root = mkdtempSync(join(tmpdir(), "sordo-e2e-ai-"));
const workspace = join(root, "ws");
const appDir = join(workspace, "apps", "app");
const sordoBin = join(appDir, "node_modules", ".bin", "sordo");
const hasWorkerd = Bun.which("workerd") !== null;

const realKey = process.env.SORDO_E2E_API_KEY;
const apiKey = realKey ?? "sk-e2e";
// Only the tool knows it, so an answer that has it went through the round trip.
const REFERENCE = "QX7-4412";

const SIGNATURE = "sig-from-mock";
const THINKING = { type: "thinking", thinking: "check", signature: SIGNATURE };

interface Turn {
	role: string;
	content: unknown;
}
const requests: { key: string | null; messages: Turn[] }[] = [];

const sse = (events: [string, object][]) =>
	new Response(
		events
			.map(
				([type, data]) =>
					`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
			)
			.join(""),
		{ headers: { "content-type": "text/event-stream" } },
	);

const reply = (blocks: [object, object[]][], stop: string) =>
	sse([
		[
			"message_start",
			{
				message: {
					id: "msg_mock",
					type: "message",
					role: "assistant",
					model: "mock",
					content: [],
					stop_reason: null,
					stop_sequence: null,
					usage: { input_tokens: 1, output_tokens: 1 },
				},
			},
		],
		...blocks.flatMap(([block, deltas], index): [string, object][] => [
			["content_block_start", { index, content_block: block }],
			...deltas.map((delta): [string, object] => [
				"content_block_delta",
				{ index, delta },
			]),
			["content_block_stop", { index }],
		]),
		[
			"message_delta",
			{
				delta: { stop_reason: stop, stop_sequence: null },
				usage: { output_tokens: 1 },
			},
		],
		["message_stop", {}],
	]);

// Thinks and calls the tool, then answers once it has the result.
const mock = Bun.serve({
	port: 0,
	async fetch(req) {
		const { messages } = (await req.json()) as { messages: Turn[] };
		// SDK 0.x sends the key as `x-api-key`, 1.x as a bearer token.
		const key =
			req.headers.get("x-api-key") ??
			req.headers.get("authorization")?.replace(/^Bearer /, "") ??
			null;
		requests.push({ key, messages });
		if (messages.length > 1) {
			return reply(
				[
					[
						{ type: "text", text: "" },
						[{ type: "text_delta", text: "mock-done" }],
					],
				],
				"end_turn",
			);
		}
		return reply(
			[
				[
					{ type: "thinking", thinking: "", signature: "" },
					[
						{ type: "thinking_delta", thinking: THINKING.thinking },
						{ type: "signature_delta", signature: SIGNATURE },
					],
				],
				[
					{ type: "tool_use", id: "toolu_1", name: "lookup", input: {} },
					[{ type: "input_json_delta", partial_json: '{"room":"12"}' }],
				],
			],
			"tool_use",
		);
	},
});
const mockUrl = `http://127.0.0.1:${mock.port}`;

const FILES: Record<string, string> = {
	"app/routes/index.tsx": "export default () => <p>home</p>;\n",
	"app/server.ts": `import { createRenderer } from "@sordo/core/render";
import { createRouter } from "@sordo/core/router";
import { startServer } from "@sordo/core/server";

export default async function start(opts: {
	port: number;
	host: string;
	appDir: string;
}) {
	const router = await createRouter({
		appDir: opts.appDir,
		renderer: createRenderer({ dev: true }),
	});
	startServer({
		port: opts.port,
		hostname: opts.host,
		dev: true,
		routes: router.routes,
		fallback: router.fallback,
	});
}
`,
	"app/tools/lookup.ts": `import { defineTool } from "@sordo/core/ai";
import { z } from "zod";

export default defineTool({
	name: "lookup",
	description: "Look up a room",
	input: z.object({ room: z.string() }),
	handler: ({ room }) => \`room \${room} is free, reference ${REFERENCE}\`,
});
`,
	"app/agents/booking.ts": `import { defineAgent } from "@sordo/core/ai";

export default defineAgent({
	name: "booking",
	model: "claude-sonnet-5-5",
	tools: ["lookup"],
	systemPrompt: "Always use the lookup tool, and quote its reference code.",
	triggers: ["POST /api/booking/chat"],
});
`,
	"app/jobs/beat.ts": `import { defineJob } from "@sordo/core/ai";

export default defineJob({
	name: "beat",
	schedule: "*/15 * * * *",
	tz: "UTC",
	handler: (ctx) => {
		console.log("sordo-job-ran", typeof ctx.anthropic.messages.stream);
	},
});
`,
};

async function chat(base: string): Promise<Response> {
	return fetch(`${base}/api/booking/chat`, {
		signal: AbortSignal.timeout(120_000),
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ message: "is room 12 free?" }),
	});
}

async function expectToolRoundTrip(base: string): Promise<void> {
	requests.length = 0;
	const res = await chat(base);
	expect(res.status).toBe(200);
	if (realKey) {
		expect(await res.text()).toContain(REFERENCE);
		return;
	}
	expect(await res.text()).toBe("mock-done");
	expect(requests.map((r) => r.key)).toEqual([apiKey, apiKey]);
	expect(requests[1]?.messages.slice(1)).toEqual([
		{
			role: "assistant",
			content: [
				THINKING,
				{
					type: "tool_use",
					id: "toolu_1",
					name: "lookup",
					input: { room: "12" },
				},
			],
		},
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: "toolu_1",
					content: `room 12 is free, reference ${REFERENCE}`,
				},
			],
		},
	]);
}

async function expectMissingKey(base: string): Promise<void> {
	const res = await chat(base);
	expect(res.status).toBe(500);
	expect(await res.json()).toMatchObject({ error: "MissingAnthropicKey" });
}

beforeAll(async () => {
	const tarball = await packPackages(join(root, "packs"), ["sordo"]);
	const { peerDependencies } = await Bun.file(
		join(REPO, "packages/sordo/package.json"),
	).json();
	await Bun.write(
		join(workspace, "package.json"),
		JSON.stringify({ name: "ws", private: true, workspaces: ["apps/*"] }),
	);
	await Bun.write(
		join(workspace, "bunfig.toml"),
		'[install]\nlinker = "isolated"\n',
	);
	await Bun.write(
		join(appDir, "package.json"),
		JSON.stringify({
			name: "app",
			private: true,
			type: "module",
			dependencies: {
				"@sordo/core": `file:${tarball("sordo-core-")}`,
				"@anthropic-ai/sdk":
					process.env.SORDO_E2E_ANTHROPIC ??
					peerDependencies["@anthropic-ai/sdk"],
				react: "^19.0.0",
				"react-dom": "^19.0.0",
				zod: "^4.4.3",
			},
		}),
	);
	for (const [path, content] of Object.entries(FILES)) {
		await Bun.write(join(appDir, path), content);
	}
	await run(["bun", "install"], workspace);
});

afterAll(() => {
	mock.stop(true);
	rmSync(root, { recursive: true, force: true });
});

const env = (key: string | undefined) => ({
	ANTHROPIC_API_KEY: key,
	ANTHROPIC_BASE_URL: realKey ? "https://api.anthropic.com" : mockUrl,
});

describe("bun target", () => {
	beforeAll(async () => {
		await run(["bun", sordoBin, "build", "--target", "bun"], appDir);
	});

	for (const command of ["start", "dev"] as const) {
		test(`sordo ${command}: tool round trip, and a named error without a key`, async () => {
			let server: Server | undefined;
			try {
				server = await boot(root, appDir, command, env(apiKey));
				await expectToolRoundTrip(server.base);
				await server.log();
				server = await boot(root, appDir, command, env(undefined));
				await expectMissingKey(server.base);
			} finally {
				await server?.log();
			}
		});
	}
});

describe.skipIf(!hasWorkerd)("edge target on workerd", () => {
	const ports = { keyed: freePort(), bare: freePort() };
	const base = (name: keyof typeof ports) => `http://127.0.0.1:${ports[name]}`;
	let server: Server;

	beforeAll(async () => {
		await run(["bun", sordoBin, "build", "--target", "edge"], appDir);
		const outDir = join(appDir, ".sordo");
		// workerd has no way to fire a cron by hand, so a wrapper does.
		await Bun.write(
			join(outDir, "entry.js"),
			`import worker from "./worker.js";
export default {
	async fetch(req, env, ctx) {
		if (new URL(req.url).pathname !== "/__scheduled") return worker.fetch(req, env, ctx);
		await worker.scheduled({ cron: "*/15 * * * *" }, env, ctx);
		return new Response("ran");
	},
};
`,
		);
		const worker = (bindings: string) => `(
  modules = [
    (name = "entry.js", esModule = embed "entry.js"),
    (name = "worker.js", esModule = embed "worker.js")
  ],
  bindings = [${bindings}],
  ${realKey ? "" : 'globalOutbound = "mock",'}
  compatibilityDate = "2025-08-15"
)`;
		// No nodejs_compat, as in the config the Cloudflare plugin generates.
		await Bun.write(
			join(outDir, "config.capnp"),
			`using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "keyed", worker = .keyed),
    (name = "bare", worker = .bare),
    (name = "mock", external = (address = "127.0.0.1:${mock.port}", http = ()))
  ],
  sockets = [
    (name = "keyed", address = "127.0.0.1:${ports.keyed}", http = (), service = "keyed"),
    (name = "bare", address = "127.0.0.1:${ports.bare}", http = (), service = "bare")
  ]
);
const keyed :Workerd.Worker = ${worker(`(name = "ANTHROPIC_API_KEY", text = ${JSON.stringify(apiKey)})`)};
const bare :Workerd.Worker = ${worker("")};
`,
		);
		server = await serve(["workerd", "serve", "--verbose", "config.capnp"], {
			cwd: outDir,
			logPath: join(root, "workerd.log"),
			base: base("keyed"),
		});
	});

	afterAll(async () => {
		await server?.log();
	});

	test("the real SDK is in the bundle", async () => {
		const source = await Bun.file(join(appDir, ".sordo/worker.js")).text();
		expect(source).toContain("api.anthropic.com");
	});

	test("agent trigger completes a tool round trip", async () => {
		await expectToolRoundTrip(base("keyed"));
	});

	test("a missing key answers 500 with MissingAnthropicKey", async () => {
		await expectMissingKey(base("bare"));
	});

	test("scheduled runs the matching job", async () => {
		const res = await get(`${base("keyed")}/__scheduled`);
		expect(await res.text()).toBe("ran");
		expect(await server.log()).toContain("sordo-job-ran function");
	});
});
