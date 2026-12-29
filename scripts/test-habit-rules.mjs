import assert from "node:assert/strict";
import { amount, copyTimes, daysFor, describe, newHabit, progress } from "../src/habitRules.ts";

const daily = newHabit("2026-12-29");
assert.equal(daysFor(daily.slots).length, 7);
assert.match(describe(daily), /Daily · Anytime/);
const selective = [
  { weekday: 0, time: "07:00", label: "Morning" },
  { weekday: 0, time: "19:00", label: "Evening" },
  { weekday: 4, time: "11:00", label: "" },
];
const copied = copyTimes(selective, 0);
assert.deepEqual(copied.map(s => s.time), ["07:00","19:00","07:00","19:00"]);
assert.deepEqual(daysFor(copied), [0,4]);
assert.equal(selective[2].time, "11:00");
assert.equal(amount(95, "seconds"), "1m 35s");
assert.equal(progress({ checked: 1, seconds: 300, unit: "count" }), 1);
assert.equal(progress({ checked: 300, seconds: 300, unit: "seconds" }), 300);
assert.equal(progress({ checked: 0, seconds: 120, unit: "seconds" }), 120);
