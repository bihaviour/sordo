// Runtime discovery for `createRouter` (dev). The build inlines the same modules
// into the server entry instead.
import type { ScannedModule } from "./scan.ts";
import { scanAgents, scanJobs, scanTools } from "./scan.ts";
import type { AiModules } from "./setup.ts";
import type { NamedModule } from "./validate.ts";

async function importAll<T>(mods: ScannedModule[]): Promise<NamedModule<T>[]> {
	return Promise.all(
		mods.map(async (m) => ({
			expectedName: m.name,
			filePath: m.filePath,
			config: ((await import(m.filePath)) as { default: T }).default,
		})),
	);
}

export async function loadAiModules(appDir: string): Promise<AiModules> {
	const [agents, tools, jobs] = await Promise.all([
		scanAgents(appDir),
		scanTools(appDir),
		scanJobs(appDir),
	]);
	return {
		agents: await importAll(agents),
		tools: await importAll(tools),
		jobs: await importAll(jobs),
	};
}
