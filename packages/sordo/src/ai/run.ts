import { z } from "zod";
import { loadAnthropicSdk } from "./context.ts";
import { ToolInputInvalid } from "./errors.ts";
import { getTool } from "./registry.ts";
import { DEFAULT_MAX_TOKENS, streamText } from "./stream.ts";
import type { AgentConfig, AgentRunResult, AiContext } from "./types.ts";

const MAX_TOOL_ROUNDS = 8;

export async function runAgent(
	config: AgentConfig,
	input: { message: string } & Record<string, unknown>,
	ctx: AiContext,
): Promise<AgentRunResult> {
	// Resolve tool defs eagerly so missing tools throw before we open a stream.
	const toolDefs = (config.tools ?? []).map((name) => {
		const t = getTool(name);
		return {
			name: t.config.name,
			description: t.config.description,
			input_schema: zodToJsonSchemaLite(t.config.input),
		};
	});

	// A missing key or SDK must reject run(): once the caller has the stream, its
	// response headers are sent and an error can only drop the connection.
	await loadAnthropicSdk();
	void ctx.anthropic;

	const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [
		{ role: "user", content: input.message },
	];

	const encoder = new TextEncoder();

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			try {
				for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
					const events = streamText({
						ctx,
						model: config.model,
						system: config.systemPrompt,
						tools: toolDefs.length > 0 ? toolDefs : undefined,
						messages,
						maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
					});

					const accumulated = await consumeStream(events, controller, encoder);

					if (accumulated.toolUses.length === 0) break;

					messages.push({
						role: "assistant",
						content: accumulated.assistantContent,
					});

					const toolResults: Array<{
						type: "tool_result";
						tool_use_id: string;
						content: string;
						is_error?: boolean;
					}> = [];
					for (const use of accumulated.toolUses) {
						const tool = getTool(use.name);
						const parsed = tool.config.input.safeParse(use.input);
						if (!parsed.success) {
							throw new ToolInputInvalid(use.name, parsed.error.issues);
						}
						const out = await tool.config.handler(parsed.data, ctx);
						toolResults.push({
							type: "tool_result",
							tool_use_id: use.id,
							content: typeof out === "string" ? out : JSON.stringify(out),
						});
					}
					messages.push({ role: "user", content: toolResults });
				}
				controller.close();
			} catch (err) {
				controller.error(err);
			}
		},
	});

	return { stream };
}

interface ContentBlock {
	type: string;
	id?: string;
	name?: string;
	input?: unknown;
	text?: string;
	thinking?: string;
	signature?: string;
}

interface ToolUse extends ContentBlock {
	id: string;
	name: string;
}

interface Accumulated {
	toolUses: ToolUse[];
	assistantContent: ContentBlock[];
}

// The assistant turn is replayed with the tool results, so every block goes back
// as the model sent it: the API rejects an altered `thinking` block, and models
// that think by default send one before each tool call.
async function consumeStream(
	events: AsyncIterable<unknown>,
	controller: ReadableStreamDefaultController<Uint8Array>,
	encoder: TextEncoder,
): Promise<Accumulated> {
	const blocks: ContentBlock[] = [];
	let toolJson = "";

	for await (const ev of events as AsyncIterable<Record<string, unknown>>) {
		const block = blocks[blocks.length - 1];

		if (ev.type === "content_block_start") {
			blocks.push({ ...(ev.content_block as ContentBlock) });
			toolJson = "";
		} else if (ev.type === "content_block_delta") {
			const delta = ev.delta as {
				type: string;
				text?: string;
				thinking?: string;
				signature?: string;
				partial_json?: string;
			};
			if (delta.type === "text_delta" && delta.text) {
				controller.enqueue(encoder.encode(delta.text));
				if (block?.type === "text")
					block.text = (block.text ?? "") + delta.text;
			} else if (delta.type === "thinking_delta" && block) {
				block.thinking = (block.thinking ?? "") + (delta.thinking ?? "");
			} else if (delta.type === "signature_delta" && block) {
				block.signature = delta.signature;
			} else if (delta.type === "input_json_delta") {
				toolJson += delta.partial_json ?? "";
			}
		} else if (ev.type === "content_block_stop") {
			if (block?.type === "tool_use" && toolJson) {
				try {
					block.input = JSON.parse(toolJson) as unknown;
				} catch {
					// Left as the raw string so the tool's schema rejects it.
					block.input = toolJson;
				}
			}
			toolJson = "";
		}
	}

	return {
		toolUses: blocks.filter((b): b is ToolUse => b.type === "tool_use"),
		// The API rejects an empty text block.
		assistantContent: blocks.filter((b) => b.type !== "text" || b.text),
	};
}

function zodToJsonSchemaLite(schema: unknown): unknown {
	try {
		const out = z.toJSONSchema(schema as z.ZodType) as Record<string, unknown>;
		delete out.$schema;
		return out;
	} catch {
		return { type: "object" };
	}
}
