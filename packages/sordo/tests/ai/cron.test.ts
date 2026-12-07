import {
	afterEach,
	describe,
	expect,
	setSystemTime,
	spyOn,
	test,
} from "bun:test";
import { isCronDue, registerCronJobs } from "../../src/ai/cron.ts";
import type { AiContext } from "../../src/ai/types.ts";
import { generateServerEntry } from "../../src/build/server-entry.ts";

const MINUTE = 60_000;

// Every minute in [from, to) at which the schedule fires, as ISO instants.
function fires(schedule: string, tz: string, from: string, to: string) {
	const out: string[] = [];
	for (let t = Date.parse(from); t < Date.parse(to); t += MINUTE) {
		if (isCronDue(schedule, tz, t)) out.push(new Date(t).toISOString());
	}
	return out;
}

describe("isCronDue", () => {
	test("reads the schedule in the job's zone", () => {
		const day = ["2026-06-15T00:00Z", "2026-06-16T00:00Z"] as const;
		expect(fires("0 9 * * *", "UTC", ...day)).toEqual([
			"2026-06-15T09:00:00.000Z",
		]);
		expect(fires("0 9 * * *", "Asia/Makassar", ...day)).toEqual([
			"2026-06-15T01:00:00.000Z",
		]);
		expect(fires("0 9 * * *", "Asia/Kolkata", ...day)).toEqual([
			"2026-06-15T03:30:00.000Z",
		]);
	});

	test("day fields follow the zone's calendar", () => {
		// Monday 00:30 in Makassar is still Sunday in UTC.
		expect(
			fires(
				"30 0 * * MON",
				"Asia/Makassar",
				"2026-06-14T00:00Z",
				"2026-06-16T00:00Z",
			),
		).toEqual(["2026-06-14T16:30:00.000Z"]);
	});

	// New York jumps 02:00 -> 03:00 on 2026-03-08 and 02:00 -> 01:00 on 11-01.
	test("a skipped fixed time runs once at the jump", () => {
		expect(
			fires(
				"30 2 * * *",
				"America/New_York",
				"2026-03-08T00:00Z",
				"2026-03-09T00:00Z",
			),
		).toEqual(["2026-03-08T07:00:00.000Z"]);
	});

	test("a repeated fixed time runs once", () => {
		expect(
			fires(
				"30 1 * * *",
				"America/New_York",
				"2026-11-01T00:00Z",
				"2026-11-02T00:00Z",
			),
		).toEqual(["2026-11-01T05:30:00.000Z"]);
	});

	test("wildcard schedules follow the wall clock across jumps", () => {
		expect(
			fires(
				"30 * * * *",
				"America/New_York",
				"2026-03-08T06:00Z",
				"2026-03-08T08:00Z",
			),
		).toEqual(["2026-03-08T06:30:00.000Z", "2026-03-08T07:30:00.000Z"]);
		expect(
			fires(
				"30 * * * *",
				"America/New_York",
				"2026-11-01T05:00Z",
				"2026-11-01T07:00Z",
			),
		).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
	});
});

describe("registerCronJobs", () => {
	const ctx = {} as AiContext;
	let restore: Array<() => void> = [];

	afterEach(() => {
		for (const r of restore) r();
		restore = [];
		setSystemTime();
	});

	function job(schedule: string, handler: () => void = () => {}) {
		return {
			expectedName: "report",
			filePath: "/x/report.ts",
			config: { name: "report", schedule, tz: "Asia/Makassar", handler },
		};
	}

	function captureTicks() {
		const ticks: Array<() => unknown> = [];
		const { parse } = Bun.cron;
		const spy = spyOn(Bun, "cron").mockImplementation(((
			_schedule: string,
			tick: () => unknown,
		) => {
			ticks.push(tick);
		}) as unknown as typeof Bun.cron);
		// The spy replaces the function object that carries `parse`.
		Bun.cron.parse = parse;
		restore.push(() => spy.mockRestore());
		return ticks;
	}

	test("runs the handler only in the zone's matching minute", () => {
		const ticks = captureTicks();
		let runs = 0;
		registerCronJobs([job("0 9 * * *", () => runs++)], () => ctx, "1.3.12");
		expect(ticks).toHaveLength(1);

		setSystemTime(new Date("2026-06-15T09:00:00Z"));
		ticks[0]?.();
		expect(runs).toBe(0);
		// A timer that lands just short of the minute still counts for it.
		setSystemTime(new Date("2026-06-15T00:59:59.998Z"));
		ticks[0]?.();
		expect(runs).toBe(1);
	});

	test("says which jobs will not run on a Bun without in-process cron", () => {
		const error = spyOn(console, "error").mockImplementation(() => {});
		restore.push(() => error.mockRestore());
		const ticks = captureTicks();
		registerCronJobs([job("0 9 * * *")], () => ctx, "1.3.11");
		expect(ticks).toHaveLength(0);
		expect(error.mock.calls[0]?.[0]).toMatch(
			/will NOT run.*1\.3\.11.*Affected: report/,
		);
	});

	test("logs a bad expression at boot", () => {
		const error = spyOn(console, "error").mockImplementation(() => {});
		restore.push(() => error.mockRestore());
		registerCronJobs([job("not a cron")], () => ctx);
		expect(error.mock.calls[0]?.[0]).toMatch(/failed to register.*report/);
	});
});

test("only the bun server entry registers cron jobs", () => {
	const entry = (target: "bun" | "edge") =>
		generateServerEntry({
			appDir: "/app",
			entries: [],
			jobs: [{ name: "report", filePath: "/app/jobs/report.ts" }],
			hasUserMiddleware: false,
			frameworkRoot: "/fw",
			routesMacroPath: "/routes.macro.ts",
			manifestMacroPath: "/manifest.macro.ts",
			agentsHashMacroPath: "/hash.macro.ts",
			manifestPath: "/manifest.json",
			target,
		});
	expect(entry("bun")).toContain("registerCronJobs(__jobMods,");
	expect(entry("edge")).not.toContain("registerCronJobs");
});
