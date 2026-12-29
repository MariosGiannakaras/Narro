import assert from "node:assert/strict";
import { tagKey, tagQuery, tagChoices, acceptTag } from "../src/tagDraft.ts";
const greek = { id: "1", name: "Δρόμος", color: "#123456", emoji: "" };
assert.equal(tagKey("  ΔΡΌΜΟΣ  "), tagKey("Δρόμοσ"));
assert.deepEqual(tagChoices([greek], [], "Δρόμοσ"), [greek]);
assert.deepEqual(tagChoices([greek], [greek], "Δρόμος"), []);
assert.equal(tagQuery("C#", 2), null);
assert.equal(tagQuery("a #tagging", 6), null);
assert.deepEqual(acceptTag("a #tag end", tagQuery("a #tag end", 6)), { text: "a end", caret: 2 });
import { boardTaskSubgroup, groupedBoardTasks, scheduledGroupHeading } from "../src/boardTaskGroups.ts";

const task = (id, recurrenceRuleId = null, scheduledLocalDate = null) =>
  ({ id, recurrenceRuleId, scheduledLocalDate });
const source = [
  task("rec-a", "rule-a"),
  task("scheduled-a", null, "2026-09-08"),
  task("ordinary-a"),
  task("scheduled-b", null, "2026-09-09"),
  task("ordinary-b"),
  task("rec-b", "rule-b"),
];
const grouped = groupedBoardTasks(source);
assert.deepEqual(grouped.map((item) => item.id), [
  "ordinary-a", "ordinary-b", "rec-a", "rec-b", "scheduled-a", "scheduled-b",
]);
assert.deepEqual(source.map((item) => item.id), [
  "rec-a", "scheduled-a", "ordinary-a", "scheduled-b", "ordinary-b", "rec-b",
], "source rank/order must not be mutated");
assert.deepEqual(grouped.map(boardTaskSubgroup), [
  "ordinary", "ordinary", "recurring", "recurring", "scheduled", "scheduled",
]);
assert.equal(boardTaskSubgroup(task("parent", "rule", "2026-09-08")), "recurring",
  "parent rule wins over stale schedule fields");
assert.equal(scheduledGroupHeading(1, "backlog"), "1 Scheduled task in backlog");
assert.equal(scheduledGroupHeading(4, "thisWeek"), "4 Scheduled tasks this week");
assert.equal(scheduledGroupHeading(2, "today"), "2 Scheduled tasks today");
assert.deepEqual(groupedBoardTasks([]), []);
console.log("Board recurring/scheduled subgroup order and headings: PASS");

const manual = { ...task("manual", null, "2026-09-10"), autoMoveDoDate: false };
assert.equal(boardTaskSubgroup(manual), "ordinary");
assert.deepEqual(groupedBoardTasks([manual, task("other")]).map(row => row.id), ["manual", "other"]);
assert.equal(boardTaskSubgroup({ ...manual, autoMoveDoDate: true }), "scheduled");

import { selectBoardTasks, visibleLane, toggleFilter, filterCount } from "../src/boardFilters.ts";

{
  const open = { completedAt: null, estSeconds: 1800, timeTakenSeconds: "0", scheduledLocalDate: null };
  const a = { ...open, id: "A", isOverdue: true, tags: [greek], subtaskTotalCount: 2, subtaskCompletedCount: 1 };
  const b = { ...open, id: "B", scheduledLocalDate: "2027-01-03", estSeconds: 7200, timeTakenSeconds: "7200" };
  const c = { ...open, id: "C", scheduledLocalDate: "2027-01-03", doDisplayDate: "2027-01-04",
    timeTakenSeconds: "1801", recurrenceParentTaskId: "parent", tags: [{ ...greek, name: "Renamed" }] };
  const tasks = [a, b, c];
  const choose = (filters, active = null) => selectBoardTasks([...tasks, c], filters, "2027-01-03", active);
  const filters = { Dates: ["No date", "Tomorrow"], "Estimated time": ["≤30m", "≤1h"], Tags: [greek.id] };
  const result = choose(filters);
  assert.deepEqual([...result.matches], ["A", "C"]);
  assert.equal(result.total, 3);
  assert.equal(result.counts.get("Dates:Overdue"), 1);
  assert.equal(result.counts.get("Estimated time:≤30m"), 2);
  assert.equal(result.counts.get("Estimated time:≤1h"), 2);
  assert.equal(choose({ "Estimated time": ["≤15m"] }).counts.get("Estimated time:≤2h"), 3);
  assert.deepEqual([...choose({ Dates: ["This Week"] }).matches], ["B"]);
  assert.deepEqual([...choose({ Dates: ["Today"] }).matches], ["B"]);
  assert.deepEqual([...choose({ Progress: ["Over estimate"], Recurring: ["Recurring tasks"] }).matches], ["C"]);
  assert.deepEqual([...choose({ Progress: ["Not started"], Subtasks: ["Has incomplete subtasks"] }).matches], ["A"]);
  assert.equal(choose({ Progress: ["In progress"] }, "A").matches.size, 3);
  const full = { tasks, count: 3, aggregateEstSeconds: 10800 };
  const visible = visibleLane(full, result.matches, new Set());
  assert.deepEqual(visible.tasks.map(row => row.id), ["A", "C"]);
  assert.equal(visible.aggregateRemainingEstSeconds, 1800);
  assert.equal(visible.aggregateEstSeconds, 3600);
  assert.equal(visibleLane(full, result.matches, new Set(["B"])), full, "retain a hidden draft until it closes");
  assert.equal(visibleLane(full, choose({}).matches, new Set()), full, "clear preserves the full snapshot");
  assert.equal(filterCount(toggleFilter(filters, "Dates", "Tomorrow")), 4);
  assert.equal(filterCount(filters), 5);
  assert.deepEqual(tasks.map(row => row.id), ["A", "B", "C"]);
}
