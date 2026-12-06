// Runtime-global lookups that survive the `edge` target. workerd has neither
// `Bun` nor (without `nodejs_compat`) `process`, and a bare reference to either
// is a ReferenceError — so read them off `globalThis` instead.

type Env = Record<string, string | undefined>;

export function bunGlobal(): Partial<typeof Bun> | undefined {
	return (globalThis as { Bun?: Partial<typeof Bun> }).Bun;
}

function processGlobal(): { env?: Env; cwd?: () => string } | undefined {
	return (globalThis as { process?: { env?: Env; cwd?: () => string } })
		.process;
}

// Bun.env on Bun, process.env on Node / nodejs_compat, else an empty object.
export function runtimeEnv(): Env {
	return (bunGlobal()?.env as Env | undefined) ?? processGlobal()?.env ?? {};
}

// process.cwd() where it exists; "/" on runtimes without a filesystem.
export function runtimeCwd(): string {
	const cwd = processGlobal()?.cwd;
	return typeof cwd === "function" ? cwd() : "/";
}
