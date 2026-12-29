import assert from "node:assert/strict";
import { matchingRoutines, recurrenceEnding, recurrencePresetLabels, recurrenceSummary, routineFrequency } from "../src/recurrenceSummary.ts";

const defaults = { preset: "custom", startDate: "2026-09-14", interval: 1, unit: "day", weekdayMask: 1, monthPattern: "date", monthDay: 14 };
assert.deepEqual(recurrencePresetLabels("2026-09-14"), { weekly: "Every Monday", monthly: "Every month on 14th" });
assert.deepEqual(recurrencePresetLabels("2026-11-01"), { weekly: "Every Sunday", monthly: "Every month on 1st" });
assert.deepEqual(recurrencePresetLabels("2026-02-30"), { weekly: "Every chosen weekday", monthly: "Every month on chosen date" });
assert.equal(recurrenceSummary({ ...defaults, preset: "none" }), "No repeat");
assert.equal(recurrenceSummary({ ...defaults, preset: "weekdays" }), "Every weekday");
assert.equal(recurrenceSummary({ ...defaults, preset: "weekly" }), "Every Monday");
assert.equal(recurrenceSummary({ ...defaults, preset: "monthly" }), "Every month on 14th");
assert.equal(recurrenceSummary({ ...defaults, interval: 3, unit: "day" }), "Every 3 days");
assert.equal(recurrenceSummary({ ...defaults, interval: 4, unit: "week", weekdayMask: 16 | 32 | 64 }), "Every 4 weeks on Friday, Saturday, Sunday");
assert.equal(recurrenceSummary({ ...defaults, interval: 4, unit: "month" }), "Every 4 months on 14th");
assert.equal(recurrenceSummary({ ...defaults, interval: 4, unit: "month", monthPattern: "weekdays", weekdayMask: 64 }), "Every 4 months on each Sunday");
assert.equal(recurrenceSummary({ ...defaults, interval: 4, unit: "month", monthPattern: "ordinal", weekdayMask: 64, monthWeekdayOrdinal: 2 }), "Every 4 months on the 2nd Sunday");
assert.equal(recurrenceSummary({ ...defaults, interval: 1, unit: "month", monthPattern: "ordinal", weekdayMask: 1, monthWeekdayOrdinal: 5 }), "Every month on the 5th Monday");
assert.equal(recurrenceSummary({ ...defaults, unit: "month", monthPattern: "ordinal", weekdayMask: 65, monthWeekdayOrdinal: 2 }), "Choose exactly one weekday");
assert.equal(recurrenceSummary({ ...defaults, unit: "month", monthPattern: "ordinal", weekdayMask: 0, monthWeekdayOrdinal: 2 }), "Choose exactly one weekday");
assert.equal(recurrenceSummary({ ...defaults, unit: "month", monthPattern: "ordinal", weekdayMask: 64, monthWeekdayOrdinal: 0 }), "Choose a valid week of month");
assert.equal(recurrenceSummary({ ...defaults, unit: "month", monthPattern: "ordinal", weekdayMask: 64, monthWeekdayOrdinal: 6 }), "Choose a valid week of month");
assert.equal(recurrenceSummary({ ...defaults, interval: 4, unit: "year" }), "Every 4 years");
assert.equal(recurrenceSummary({ ...defaults, interval: 0 }), "Choose a valid interval");
assert.equal(recurrenceSummary({ ...defaults, unit: "week", weekdayMask: 0 }), "Choose at least one weekday");
assert.equal(recurrenceSummary({ ...defaults, unit: "month", monthDay: 32 }), "Choose a valid day of month");
const start = "2028-02-29";
const form = { ends: "date", endLocalDate: start, maxOccurrences: 17 };
assert.deepEqual(recurrenceEnding(form, start), { endLocalDate: start, maxOccurrences: null });
for (const endLocalDate of ["", "2028-02-28", "2029-02-29", "2028-02-30"]) {
  assert.equal(recurrenceEnding({ ...form, endLocalDate }, start), null);
}
for (const maxOccurrences of [0, -1, 0.1, NaN, Infinity, 2 ** 32]) {
  assert.equal(recurrenceEnding({ ...form, ends: "count", maxOccurrences }, start), null);
}
assert.deepEqual(recurrenceEnding({ ...form, ends: "count" }, start), { endLocalDate: null, maxOccurrences: 17 });
assert.deepEqual(recurrenceEnding({ ...form, ends: "never" }, start), { endLocalDate: null, maxOccurrences: null });
const rows = [
  { title: "Review", listTitle: "Work", recurrence: { fromCompletion: true, intervalCount: 30, unit: "day" }, nextLocalDate: null },
  { title: "Review", listTitle: "Home", recurrence: { intervalCount: 1, unit: "month", monthWeekdayOrdinal: 2, weekdayMask: 64 }, nextLocalDate: start },
];
assert.equal(routineFrequency(rows[0].recurrence), "30 days after completion");
assert.equal(routineFrequency(rows[1].recurrence), "Every month on the 2nd Sunday");
assert.equal(routineFrequency({ intervalCount: 1, unit: "month", monthDay: 3, fromCompletion: true }), "1 month after completion");
assert.deepEqual(matchingRoutines(rows, "  Review  "), rows);
assert.deepEqual(matchingRoutines(rows, "HOME"), [rows[1]]);
assert.deepEqual(matchingRoutines(rows, "completion"), [rows[0]]);
assert.deepEqual(matchingRoutines(rows, "sunday"), [rows[1]]);
assert.deepEqual(matchingRoutines(rows, start), [rows[1]]);
assert.deepEqual(matchingRoutines(rows, "saturday"), []);
console.log("Recurrence summaries, endings and routine search: PASS");
