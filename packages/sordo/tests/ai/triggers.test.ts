import { describe, expect, test } from "bun:test";
import { agentTriggerRoutes } from "../../src/ai/triggers.ts";
import type { RouteEntry } from "../../src/types.ts";

function captureWarnings<T>(run: () => T): { result: T; warns: string[] } {
	const warns: string[] = [];
	const orig = console.warn;
	console.warn = (...args: unknown[]) => warns.push(args.map(String).join(" "));
	try {
		return { result: run(), warns };
	} finally {
		console.warn = orig;
	}
}

describe("agent triggers", () => {
	test("wires synthetic route when no FS route claims the path", () => {
		const routes = agentTriggerRoutes(
			[{ name: "x", model: "m", triggers: ["POST /api/x/chat"] }],
			[],
		);
		expect(routes).toHaveLength(1);
		expect(routes[0]?.pattern).toBe("/api/x/chat");
		expect(typeof routes[0]?.methods.POST).toBe("function");
	});

	test("skips and warns when a FS route claims the path", () => {
		const entries: RouteEntry[] = [
			{
				filePath: "/x/api/y/chat.ts",
				bunPattern: "/api/y/chat",
				kind: "api",
				segments: [],
			},
		];
		const { result, warns } = captureWarnings(() =>
			agentTriggerRoutes(
				[{ name: "y", model: "m", triggers: ["POST /api/y/chat"] }],
				entries,
			),
		);
		expect(result).toHaveLength(0);
		expect(warns.some((w) => /trigger conflict/.test(w))).toBe(true);
	});

	test("invalid trigger format warns + skips", () => {
		const { result, warns } = captureWarnings(() =>
			agentTriggerRoutes(
				[{ name: "z", model: "m", triggers: ["totally-bad"] as never }],
				[],
			),
		);
		expect(result).toHaveLength(0);
		expect(warns.some((w) => /invalid trigger/.test(w))).toBe(true);
	});
});
