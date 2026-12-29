import {
  addReportDays,
  addReportMonths,
  buildReportCalendarMonths,
  defaultReportDateRange,
  normalizeReportDateRange,
  reportDateKeyInTimeZone,
  reportPresetRange,
  reportRangeRequestBounds,
  zonedReportDateStartIso,
  historyDateTimeCandidates,
  historyTimestampInput,
  reportSessionDurationSeconds,
  formatSignedReportDuration,
  formatSignedReportSeconds,
} from "../src/reportOverviewPresentation.ts";
import { reportListAccent } from "../src/reportListAccent.ts";
import { reportChartSeriesPreset } from "../src/reportChartSeriesPreset.ts";

function invariant(condition, message) {
  if (!condition) throw new Error("Report Overview presentation contract failed: " + message);
}

invariant(formatSignedReportDuration("-30") === "−<1min", "negative period credit retains its sign");
invariant(formatSignedReportSeconds("-30") === "−30 s", "negative correction retains exact seconds");
invariant(formatSignedReportSeconds("9007199254740993") === "+9007199254740993 s", "correction labels retain integer precision");
invariant(formatSignedReportSeconds("invalid") === "—", "malformed credit does not invent a number");

invariant(addReportDays("2026-03-01", -1) === "2026-02-28", "date arithmetic must cross month boundaries");
invariant(addReportMonths("2024-02-01", 12) === "2025-02-01", "calendar next-year navigation preserves the month across a leap year");
invariant(addReportMonths("2025-02-01", -12) === "2024-02-01", "calendar previous-year navigation crosses back into the leap year");
invariant(addReportMonths("2026-01-01", -1) === "2025-12-01", "calendar single-month navigation crosses year boundaries");
invariant(addReportMonths(addReportMonths("2026-09-01", 12), -12) === "2026-09-01", "calendar year navigation must be reversible");
invariant(
  JSON.stringify(defaultReportDateRange("2026-10-03"))
    === JSON.stringify({ startDateKey: "2026-09-03", endDateKey: "2026-10-03" }),
  "default range must follow the source-evidenced Last 30 days boundary",
);
invariant(
  JSON.stringify(reportPresetRange("This week", "2026-10-03"))
    === JSON.stringify({ startDateKey: "2026-09-28", endDateKey: "2026-10-03" }),
  "This week must start on Monday",
);
invariant(
  JSON.stringify(normalizeReportDateRange("2026-10-03", "2026-09-30"))
    === JSON.stringify({ startDateKey: "2026-09-30", endDateKey: "2026-10-03" }),
  "custom range endpoints must normalize in calendar order",
);
invariant(
  zonedReportDateStartIso("2026-07-01", "Europe/Athens") === "2026-06-30T21:00:00.000Z",
  "Athens summer local midnight must convert to the correct UTC instant",
);
invariant(
  zonedReportDateStartIso("2026-01-01", "Europe/Athens") === "2025-12-31T22:00:00.000Z",
  "Athens winter local midnight must convert to the correct UTC instant",
);
// Focus Done Break history uses the same authoritative local-calendar
// boundaries; a DST day must NOT be approximated as exactly 24 hours.
invariant(
  reportDateKeyInTimeZone(new Date("2026-03-28T22:30:00.000Z"), "Europe/Athens") === "2026-03-29",
  "Focus Break local day must use the saved timezone across UTC midnight",
);
invariant(
  Date.parse(zonedReportDateStartIso("2026-03-30", "Europe/Athens"))
    - Date.parse(zonedReportDateStartIso("2026-03-29", "Europe/Athens")) === 23 * 3600_000,
  "Focus Break spring DST day has 23 hours, not a fabricated 24-hour window",
);
invariant(
  Date.parse(zonedReportDateStartIso("2026-10-26", "Europe/Athens"))
    - Date.parse(zonedReportDateStartIso("2026-10-25", "Europe/Athens")) === 25 * 3600_000,
  "Focus Break autumn DST day has 25 hours and retains the repeated hour",
);
invariant(
  JSON.stringify(reportRangeRequestBounds(
    { startDateKey: "2026-09-03", endDateKey: "2026-10-03" },
    "UTC",
  )) === JSON.stringify({
    startAt: "2026-09-03T00:00:00.000Z",
    endAt: "2026-10-04T00:00:00.000Z",
  }),
  "report range must use an exclusive next-day end boundary",
);

const calendars = buildReportCalendarMonths(
  "2026-09-01",
  { startDateKey: "2026-09-28", endDateKey: "2026-10-03" },
  "en-US",
);
invariant(calendars.length === 2, "date picker must render exactly two adjacent months");
invariant(calendars[0].weeks.flat().length === 42, "first calendar must use a stable six-week grid");
invariant(calendars[1].weeks.flat().length === 42, "second calendar must use a stable six-week grid");
const selected = calendars.flatMap((month) => month.weeks.flat()).filter((day) => day.selected);
invariant(selected.some((day) => day.dateKey === "2026-09-28"), "selected range start must be represented");
invariant(selected.some((day) => day.dateKey === "2026-10-03"), "selected range end must be represented");

for (const [preset, expected] of [
  ["all", { tasks: true, breaks: true, total: true }],
  ["tasks", { tasks: true, breaks: false, total: false }],
  ["breaks", { tasks: false, breaks: true, total: false }],
  ["total", { tasks: false, breaks: false, total: true }],
]) {
  const actual = reportChartSeriesPreset(preset);
  invariant(JSON.stringify(actual) === JSON.stringify(expected),
    "chart menu local-only visibility preset must project the requested series exactly");
  invariant(Object.values(actual).filter(Boolean).length >= 1,
    "chart menu must never leave all three series hidden");
}

const accents = new Map([
  ["current-list", "#48d6c5"],
  ["same-title-different-id", "#120a12"],
  ["malformed-list", "not-a-color"],
  ["empty-list", null],
]);
invariant(reportListAccent("current-list", accents) === "#48d6c5",
  "Done list badge uses authoritative identity-indexed current color");
invariant(reportListAccent("same-title-different-id", accents) === "#120a12",
  "two same-title lists retain independent identity and color");
invariant(reportListAccent("missing-archived-list", accents) === null,
  "archived/missing list cannot be assigned a fabricated historic color");
invariant(reportListAccent("malformed-list", accents) === null,
  "invalid CSS/list color must never become an inline style");
invariant(reportListAccent("empty-list", accents) === null,
  "lists without color preserve the neutral rendering fallback");

const missing = historyDateTimeCandidates("2026-03-29","03:15:05","Europe/Athens");
invariant(missing.length === 0, "history must reject nonexistent spring local time");
const repeated = historyDateTimeCandidates("2026-10-25","03:15:05","Europe/Athens");
invariant(repeated.length === 2, "history must request a repeated-hour UTC offset");
invariant(repeated[0].offset === "UTC+03:00" && repeated[1].offset === "UTC+02:00",
  "repeated hour must expose both exact offsets");
invariant(reportSessionDurationSeconds(repeated[0].iso,repeated[1].iso) === 3600,
  "identical local clock text can delimit an hour of actual work");
invariant(repeated.every(value => historyTimestampInput(value.iso,"Europe/Athens") === "2026-10-25T03:15:05"),
  "history must preserve second precision and round-trip both instants");
console.log("Report Overview presentation/date contracts: PASS");
