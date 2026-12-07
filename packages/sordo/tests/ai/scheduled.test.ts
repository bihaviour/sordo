import { describe, expect, test } from "bun:test";
import { createScheduledHandler } from "../../src/ai/setup.ts";

describe("createScheduledHandler", () => {
	test("runs every job on the schedule, then reports the failure", async () => {
		const ran: string[] = [];
		const job = (name: string, schedule: string, fail = false) => ({
			name,
			schedule,
			tz: "UTC",
			handler: () => {
				ran.push(name);
				if (fail) throw new Error(`${name} broke`);
			},
		});
		const scheduled = createScheduledHandler([
			job("a", "0 * * * *", true),
			job("b", "0 * * * *"),
			job("c", "5 * * * *"),
		]);
		const orig = console.error;
		console.error = () => {};
		try {
			await expect(scheduled({ cron: "0 * * * *" })).rejects.toThrow("a broke");
		} finally {
			console.error = orig;
		}
		expect(ran).toEqual(["a", "b"]);
	});
});
