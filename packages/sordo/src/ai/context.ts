import { runtimeEnv } from "../internal/runtime.ts";
import { generateRequestId } from "../middleware/request-id.ts";
import { AnthropicSdkNotInstalled, MissingAnthropicKey } from "./errors.ts";
import type { AiContext, AnthropicLike } from "./types.ts";

type AnthropicCtor = new (opts: { apiKey: string }) => AnthropicLike;

let sdkCtor: AnthropicCtor | undefined;
let sdkError: unknown;
let sdkLoad: Promise<void> | undefined;

// `import()` so the optional SDK is bundled where it is installed (workerd has
// no require) and skipped where it is not. Never rejects: the failure surfaces
// when a client is first needed.
export function loadAnthropicSdk(): Promise<void> {
	sdkLoad ??= (async () => {
		try {
			// @ts-expect-error optional peer dependency: absent in apps without AI features
			sdkCtor = ctorFrom(await import("@anthropic-ai/sdk"));
		} catch (err) {
			sdkError = err;
		}
	})();
	return sdkLoad;
}

function ctorFrom(mod: unknown): AnthropicCtor | undefined {
	const m = mod as { default?: unknown; Anthropic?: unknown } | undefined;
	return (m?.default ?? m?.Anthropic) as AnthropicCtor | undefined;
}

// Scripts that read `ctx.anthropic` without awaiting `loadAnthropicSdk()` still
// work on Bun, which can require synchronously.
function requireSdk(): AnthropicCtor | undefined {
	const meta = import.meta as { require?: (id: string) => unknown };
	try {
		return ctorFrom(meta.require?.("@anthropic-ai/sdk"));
	} catch (err) {
		sdkError = err;
		return undefined;
	}
}

export interface CreateAiContextOptions {
	requestId?: string;
	user?: unknown;
	signal?: AbortSignal;
	vars?: Record<string, unknown>;
	// Inject a client (for tests or programmatic callers wanting per-context isolation).
	anthropic?: AnthropicLike;
	// Inject a constructor (for tests). Defaults to the real `@anthropic-ai/sdk`.
	anthropicCtor?: AnthropicCtor;
	apiKey?: string;
}

export function createAiContext(opts: CreateAiContextOptions = {}): AiContext {
	const requestId = opts.requestId ?? generateRequestId();
	let cached: AnthropicLike | null = opts.anthropic ?? null;

	const ctx: AiContext = {
		requestId,
		user: opts.user,
		signal: opts.signal,
		vars: opts.vars ?? {},
		get anthropic() {
			if (cached) return cached;
			cached = buildAnthropic(opts);
			return cached;
		},
	} as AiContext & { anthropic: AnthropicLike };

	return ctx;
}

function buildAnthropic(opts: CreateAiContextOptions): AnthropicLike {
	const apiKey = opts.apiKey ?? readApiKey();
	if (!apiKey) throw new MissingAnthropicKey();

	const Ctor = opts.anthropicCtor ?? sdkCtor ?? requireSdk();
	if (!Ctor) throw new AnthropicSdkNotInstalled(sdkError);
	return new Ctor({ apiKey });
}

function readApiKey(): string | undefined {
	return runtimeEnv().ANTHROPIC_API_KEY;
}
