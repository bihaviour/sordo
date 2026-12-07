// `app/jobs` on the bun target. `Bun.cron` cannot be trusted with `tz`: 1.3.x
// reads every schedule as UTC and silently ignores a timezone option, while
// 1.4 defaults to the process zone. So each job ticks every minute and the
// schedule is matched here against the wall clock in the job's own zone.

import type { AiContext, JobConfig } from "./types.ts";
import type { NamedModule } from "./validate.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// First release with the in-process `Bun.cron(schedule, handler)` form.
const MIN_BUN = "1.3.12";

// 1.3.x takes no options; on 1.4 this keeps `parse` off the process zone.
const UTC = { tz: "UTC" };

type Parse = (schedule: string, from: Date, options: typeof UTC) => Date | null;

type Schedule = (
	schedule: string,
	handler: () => unknown,
	options: typeof UTC,
) => unknown;

// A zone's wall-clock minute, encoded as if it were UTC.
function wallClock(zone: Intl.DateTimeFormat, instant: number): number {
	const parts: Record<string, number> = {};
	for (const p of zone.formatToParts(instant)) parts[p.type] = Number(p.value);
	const { year = 0, month = 1, day, hour, minute } = parts;
	return Date.UTC(year, month - 1, day, hour, minute);
}

function zoneFormat(tz: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
	});
}

// Whether `schedule`, read in `tz`, fires in the minute starting at `instant`.
// DST follows cron convention: a fixed time that the clock skips runs once at
// the jump, and one that the clock repeats runs only the first time. Schedules
// with `*` in the minute or hour field just follow the wall clock.
export function isCronDue(
	schedule: string,
	tz: string,
	instant: number,
): boolean {
	const zone = zoneFormat(tz);
	const wall = wallClock(zone, instant);
	const [minuteField = "", hourField = ""] = schedule.trim().split(/\s+/);
	const wildcard =
		minuteField === "@hourly" ||
		minuteField.startsWith("*") ||
		hourField.startsWith("*");

	const dayAgo = instant - DAY;
	const fellBack = wallClock(zone, dayAgo) - dayAgo - (wall - instant);
	if (!wildcard && fellBack > 0) {
		if (wallClock(zone, instant - fellBack) === wall) return false;
	}

	const previous = wallClock(zone, instant - MINUTE);
	const after = wildcard ? wall - MINUTE : Math.min(previous, wall - MINUTE);
	const next = (Bun.cron.parse as Parse)(schedule, new Date(after), UTC);
	return next !== null && next.getTime() <= wall;
}

export function registerCronJobs(
	jobs: NamedModule<JobConfig>[],
	createContext: () => AiContext,
	bunVersion: string = Bun.version,
): void {
	if (!Bun.semver.satisfies(bunVersion, `>=${MIN_BUN}`)) {
		const names = jobs.map((j) => j.config.name).join(", ");
		console.error(
			`[sordo] cron jobs will NOT run: Bun ${bunVersion} has no in-process Bun.cron. Upgrade to Bun >=${MIN_BUN}. Affected: ${names}`,
		);
		return;
	}
	for (const { config } of jobs) {
		try {
			// Surfaces a bad expression at boot rather than on the first tick.
			(Bun.cron.parse as Parse)(config.schedule, new Date(), UTC);
			const tick = () => {
				// The timer may land a few ms short of the minute it is for.
				const now = Math.floor((Date.now() + 1000) / MINUTE) * MINUTE;
				if (!isCronDue(config.schedule, config.tz, now)) return;
				return config.handler(createContext());
			};
			(Bun.cron as unknown as Schedule)("* * * * *", tick, UTC);
		} catch (err) {
			console.error(`[sordo] failed to register cron job ${config.name}:`, err);
		}
	}
}
