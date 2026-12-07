import type { Handler } from "../middleware/index.ts";
import { internalErrorResponse, logRequestError } from "../server/errors.ts";
import type { HTTPMethod, RouteEntry } from "../types.ts";
import { createAiContext } from "./context.ts";
import { getAgent } from "./registry.ts";
import type { AgentConfig } from "./types.ts";

export interface TriggerRoute {
	pattern: string;
	methods: Partial<Record<HTTPMethod, Handler>>;
}

// Opt-in agent triggers ("POST /api/booking/chat") as routes for the router to
// attach, so middleware runs on them like on any other route. Filesystem routes
// always win; conflicts are logged.
export function agentTriggerRoutes(
	agents: AgentConfig[],
	entries: RouteEntry[],
): TriggerRoute[] {
	// Route modules are not loaded here, so a route file claims every method on
	// its pattern.
	const claimed = new Set(entries.map((e) => e.bunPattern));
	const out: TriggerRoute[] = [];

	for (const agent of agents) {
		for (const trig of agent.triggers ?? []) {
			const parsed = parseTrigger(trig);
			if (!parsed) {
				console.warn(
					`[sordo] agent "${agent.name}": invalid trigger "${trig}" (expected "METHOD /path").`,
				);
				continue;
			}
			const { method, path } = parsed;
			if (claimed.has(path)) {
				console.warn(
					`[sordo] trigger conflict: agent "${agent.name}" trigger "${trig}" overlaps a filesystem route. ` +
						`The filesystem route wins; trigger handler not registered.`,
				);
				continue;
			}
			out.push({
				pattern: path,
				methods: { [method]: makeTriggerHandler(agent.name) },
			});
		}
	}
	return out;
}

function parseTrigger(t: string): { method: HTTPMethod; path: string } | null {
	const m = t.match(/^(GET|POST|PUT|DELETE|PATCH)\s+(\/[^\s]*)$/);
	if (!m?.[1] || !m[2]) return null;
	return { method: m[1] as HTTPMethod, path: m[2] };
}

function makeTriggerHandler(agentName: string): Handler {
	return async (req, ctx) => {
		const body = (await req.json().catch(() => ({}))) as Record<
			string,
			unknown
		> | null;
		const message = typeof body?.message === "string" ? body.message : "";
		const aiContext =
			ctx.aiContext ??
			createAiContext({
				requestId: ctx.requestId,
				signal: req.signal,
				apiKey: ctx.env.ANTHROPIC_API_KEY,
			});
		const log = (err: unknown) => logRequestError(req, err, ctx.requestId);
		try {
			const result = await getAgent(agentName).run(
				{ ...body, message },
				aiContext,
			);
			const reader = result.stream.getReader();
			// Waiting for the first chunk lets a failure before any output still be
			// an HTTP error.
			const first = await reader.read();
			return new Response(resume(first, reader, log), {
				headers: { "Content-Type": "text/event-stream" },
			});
		} catch (err) {
			return errorResponse(err, ctx.json, log);
		}
	};
}

function errorResponse(
	err: unknown,
	json: (body: unknown, init?: ResponseInit) => Response,
	log: (err: unknown) => void,
): Response {
	const e = err as { name?: string; issues?: unknown; message?: string };
	if (e.name === "ToolInputInvalid") {
		return json({ error: e.name, issues: e.issues }, { status: 400 });
	}
	log(err);
	// These two name the fix and carry nothing secret; other errors might.
	if (
		e.name === "MissingAnthropicKey" ||
		e.name === "AnthropicSdkNotInstalled"
	) {
		return json({ error: e.name, message: e.message }, { status: 500 });
	}
	return internalErrorResponse();
}

type Chunk = Awaited<
	ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>
>;

function resume(
	first: Chunk,
	reader: ReadableStreamDefaultReader<Uint8Array>,
	log: (err: unknown) => void,
): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			if (first.done) controller.close();
			else controller.enqueue(first.value);
		},
		async pull(controller) {
			try {
				const next = await reader.read();
				if (next.done) controller.close();
				else controller.enqueue(next.value);
			} catch (err) {
				log(err);
				controller.error(err);
			}
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});
}
