import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// Completed feedback is based on the committed period projection; a pending
// write only disables the action. The existing progress tests cover both units.
const habitView = readFileSync(new URL("../src/Habits.tsx", import.meta.url), "utf8");
const habitCss = readFileSync(new URL("../src/habits.css", import.meta.url), "utf8");
assert.ok(habitView.includes("const done = progress(p) >= p.target;"));
assert.ok(habitView.includes("disabled={done || busy} data-habit-completed={done || undefined}"));
assert.ok(habitView.includes("aria-label={done ? `${p.name} ${p.slot} completed`"));
assert.match(habitCss, /button\[data-habit-completed="true"\]:disabled\s*\{[^}]*color: var\(--color-success\)/);
assert.ok(habitCss.includes("var(--motion-duration-hover-focus)"));
assert.ok(habitCss.includes("@media (forced-colors: active)"));
console.log("Habit rules and committed completion visual-state contracts: PASS");

const visual = readFileSync(new URL("../src/visualFixtures.tsx", import.meta.url), "utf8");
const captures = readFileSync(new URL("./capture-visual-fixtures.ps1", import.meta.url), "utf8");
const validator = readFileSync(new URL("./validate-visual-fixtures.mjs", import.meta.url), "utf8");
assert.ok(habitView.includes("return <TodayHabitsView") && visual.includes("<TodayHabitsView"));
assert.ok(visual.includes("incompleteNotSuccess") && validator.includes("disabledIncomplete === 3"));
assert.ok(visual.includes("collapsed && reopened") && captures.includes('"habits"'));
console.log("Actual Today Habits ready/pending/disclosure visual contract defined.");
