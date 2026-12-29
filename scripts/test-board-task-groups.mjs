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
