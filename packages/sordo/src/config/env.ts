import { runtimeEnv } from "../internal/runtime.ts";

export class MissingEnv extends Error {
	names: string[];
	constructor(names: string[]) {
		super(`MissingEnv: ${names.join(", ")}`);
		this.name = "MissingEnv";
		this.names = names;
	}
}

type EnvSource = Record<string, string | undefined>;

function defaultSource(): EnvSource {
	return runtimeEnv();
}

export function getEnv(name: string, source?: EnvSource): string | undefined {
	const src = source ?? defaultSource();
	const v = src[name];
	if (v === undefined || v === "") return undefined;
	return v;
}

export function validateRequiredEnv(
	required: string[],
	source?: EnvSource,
): void {
	const src = source ?? defaultSource();
	const missing: string[] = [];
	for (const name of required) {
		const v = src[name];
		if (v === undefined || v === "") missing.push(name);
	}
	if (missing.length > 0) throw new MissingEnv(missing);
}

// `env.public` names resolved against the build host's env. A trailing `*`
// matches every name with that prefix; absent names become "" (spec 08).
export function resolvePublicEnv(
	names: string[],
	source: EnvSource,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const entry of names) {
		if (entry.endsWith("*")) {
			const prefix = entry.slice(0, -1);
			for (const k of Object.keys(source)) {
				if (k.startsWith(prefix)) out[k] = source[k] ?? "";
			}
		} else {
			out[entry] = source[entry] ?? "";
		}
	}
	return out;
}

// Public values inlined by the build. The generated server entry registers
// them once at boot; `ctx.env` layers the runtime env and bindings on top.
let inlinedPublicEnv: Record<string, string> = {};

export function setPublicEnv(values: Record<string, string>): void {
	inlinedPublicEnv = { ...values };
}

export function publicEnv(): Record<string, string> {
	return inlinedPublicEnv;
}
