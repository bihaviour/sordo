// Wiring shared by the built server entry and `createRouter`. Must stay free of
// filesystem access: it is part of the production bundle.
import type { Middleware } from "../middleware/index.ts";
import { createAiContext } from "./context.ts";
import { createAiContextMiddleware } from "./middleware.ts";
import {
	forgetFileModule,
	registerAgent,
	registerJob,
	registerTool,
} from "./registry.ts";
import type { AgentConfig, JobConfig, ToolConfig } from "./types.ts";
import {
	type NamedModule,
	validateAgentToolReferences,
	validateJobs,
	validateNamedModules,
} from "./validate.ts";

export interface AiModules {
	agents: NamedModule<AgentConfig>[];
	tools: NamedModule<ToolConfig>[];
	jobs: NamedModule<JobConfig>[];
}

export function registerAiModules({ agents, tools, jobs }: AiModules): void {
	validateNamedModules("agent", agents);
	validateNamedModules("tool", tools);
	validateNamedModules("job", jobs);
	validateAgentToolReferences(agents, tools);
	validateJobs(jobs);
	for (const t of tools) {
		forgetFileModule("tool", t.config.name);
		registerTool(t.config, t.filePath);
	}
	for (const a of agents) {
		forgetFileModule("agent", a.config.name);
		registerAgent(a.config, a.filePath);
	}
	for (const j of jobs) {
		forgetFileModule("job", j.config.name);
		registerJob(j.config, j.filePath);
	}
}

// ctx.aiContext first, so user middleware can read or replace it.
export function withAiContext(userMiddleware?: Middleware): Middleware {
	const ai = createAiContextMiddleware();
	if (!userMiddleware) return ai;
	return (req, ctx, next) => ai(req, ctx, () => userMiddleware(req, ctx, next));
}

const normalizeCron = (expr: string) => expr.trim().split(/\s+/).join(" ");

// The edge Worker's `scheduled` export. The platform's cron trigger names only
// the expression that fired, so every job declaring it runs.
export function createScheduledHandler(jobs: JobConfig[]) {
	return async (
		event: { cron: string },
		env: Record<string, unknown> = {},
	): Promise<void> => {
		const cron = normalizeCron(event.cron);
		const due = jobs.filter((j) => normalizeCron(j.schedule) === cron);
		if (due.length === 0) {
			console.warn(`[sordo] no job has the schedule "${event.cron}"`);
			return;
		}
		const key = env.ANTHROPIC_API_KEY;
		const apiKey = typeof key === "string" ? key : undefined;
		const failures: unknown[] = [];
		await Promise.all(
			due.map(async (job) => {
				try {
					await job.handler(createAiContext({ apiKey }));
				} catch (err) {
					console.error(`[sordo] job "${job.name}" failed:`, err);
					failures.push(err);
				}
			}),
		);
		// Rethrown so the platform records the cron invocation as failed.
		if (failures.length > 0) throw failures[0];
	};
}
