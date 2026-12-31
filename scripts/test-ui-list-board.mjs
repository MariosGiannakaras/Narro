import fs from "node:fs";

const root = new URL("../", import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

function requireText(haystack, needle, label) {
  if (!haystack.includes(needle)) throw new Error(`Missing ${label}: ${needle}`);
}

const rust = read("src-tauri/src/list_board.rs");
const rustProduction = rust.split("#[cfg(test)]")[0];
const lib = read("src-tauri/src/lib.rs");
const blockingRead = read("src-tauri/src/blocking_read.rs");
const component = read("src/ListBoard.tsx");
const m7Rendered = read("src/m7IntegrationRegression.tsx");
requireText(component, "const initialRevision = externalRefreshRevisionRef.current;",
  "Q18 ListBoard initial read shares external invalidation revision clock");
requireText(component, "if (!disposed && initialRevision === externalRefreshRevisionRef.current)",
  "Q18 stale initial success/error must not overwrite refreshed board");
requireText(m7Rendered, "Q18 stale initial board read replaced the newer event snapshot",
  "Q18 mounted ListBoard out-of-order read test must remain in Windows M7 fixture");
const picker = read("src/BoardListPicker.tsx");
const pickerCss = read("src/boardListPicker.css");
const taskCard = read("src/TaskCard.tsx");
const css = read("src/listBoard.css");
const api = read("src/listBoardApi.ts");
const shell = read("src/AppShell.tsx");
const home = read("src/HomeDashboard.tsx");
const fixtures = read("src/visualFixtures.tsx");
const capture = read("scripts/capture-visual-fixtures.ps1");
const validator = read("scripts/validate-visual-fixtures.mjs");
const createEditValidator = read("scripts/validate-task-create-edit-captures.mjs");

for (const [haystack, needle, label] of [
  [rust, "active_lists(conn)?", "validated active-list persistence read"],
  [rust, "active_tasks_in_bucket(conn, list.id, manual_lane)?", "validated active task-bucket persistence read"],
  [rust, "scheduling::effective_planning_lane_at(", "M4 effective planning-lane projection"],
  [rust, "HashSet::new()", "stable identity projection guard"],
  [rust, "DuplicateTaskProjection", "duplicate task projection failure"],
  [rust, "checked_add(u64::from(seconds))", "checked nominal estimate arithmetic"],
  [rust, "saturating_sub(projected.time_taken_seconds)", "remaining estimate subtracts authoritative Time Taken"],
  [rust, ".checked_add(remaining_seconds)", "checked remaining estimate arithmetic"],
  [rust, "u64::try_from(self.tasks.len())", "checked task-count conversion"],
  [rust, "completed_at IS NOT NULL", "Done read excludes unfinished tasks"],
  [rust, "archived_at IS NULL", "board excludes archived tasks"],
  [rust, "get_preferences(conn)?", "persisted timezone preference read"],
  [rust, "scheduling::validate_timezone_identifier", "fail-closed timezone validation"],
  [rust, "pub async fn get_list_board_snapshot", "async renderer board snapshot command"],
  [rust, 'crate::blocking_read::read("LIST_BOARD_FAILED"', "list-board SQLite read offload"],
  [lib, "mod blocking_read;", "shared blocking-read module registration"],
  [lib, "async fn get_home_snapshot(", "async Home snapshot command"],
  [lib, 'blocking_read::read("HOME_SNAPSHOT_FAILED"', "Home SQLite read offload"],
  [blockingRead, "tauri::async_runtime::spawn_blocking(operation)", "native blocking-read worker boundary"],
  [blockingRead, "locked_sqlite_read_yields_to_caller_and_preserves_result", "blocked SQLite responsiveness regression"],
  [blockingRead, "worker_preserves_authoritative_command_errors", "authoritative error preservation regression"],
  [lib, "pub mod list_board;", "list board module registration"],
  [lib, "list_board::get_list_board_snapshot,", "list board command registration"],
  [api, 'invoke<ListBoardSnapshot>("get_list_board_snapshot"', "typed board IPC"],
  [api, "Intl.DateTimeFormat().resolvedOptions().timeZone", "Windows WebView display-timezone fallback"],
  [component, '{ key: "backlog", title: "Backlog", mutationLane: "backlog" }', "Backlog lane"],
  [component, '{ key: "thisWeek", title: "This Week", mutationLane: "this_week" }', "This Week lane"],
  [component, '{ key: "today", title: "Today", mutationLane: "today" }', "Today lane"],
  [component, '{ key: "done", title: "Done", mutationLane: null }', "Done lane"],
  [component, 'data-board-lane-count={LANES.length}', "four-lane board contract"],
  [component, 'data-board-add-slot="reserved"', "stable reserved add geometry"],
  [component, 'data-board-add-slot="bottom"', "production bottom add region"],
  [component, "data-board-add-task={pendingLane}", "pending-lane Add Task target"],
  [component, "aggregateRemainingEstSeconds ?? lane.aggregateEstSeconds", "remaining estimate presentation"],
  [component, 'laneKey === "today" ? <BlitzEntryButton visuallyMuted={!hasActionableTodayPreview(unfilteredLane.tasks)} /> : null', "Today-lane Blitz entry presentation is advisory only"],
  [component, "pendingLane !== null && !aggregateView", "Done and All Lists create exclusion"],
  [component, 'data-board-add-task-top={pendingLane}', "top-priority Add Task target"],
  [component, 'data-done-month-count=', "Done local-month count marker"],
  [component, 'groupCompletedBoardTasks(lane.tasks, displayTimezone)', "Done grouped from completion instants in authoritative board timezone"],
  [component, 'data-board-done-date={doneHeading.dayKey}', "per-completion-day heading"],
  [component, 'data-board-done-date-count={doneHeading.tasks.length}', "source per-date completed count"],
  [component, 'data-today-progress={laneKey === "today" ? "true" : undefined}', "Today done/total progress marker"],
  [component, 'data-week-progress={laneKey === "thisWeek" ? "true" : undefined}', "This Week done/total progress marker"],
  [api, "todayCompletionCount: number", "typed Today completion projection"],
  [api, "thisWeekCompletionCount: number", "typed This Week completion projection"],
  [rust, "task_completed_in_display_week", "This Week local-ISO-week completion predicate"],
  [rust, "scheduling::week_start(completed_date, starts_on)?\n        != scheduling::week_start(today, starts_on)?", "This Week configured local week boundary matching"],
  [rust, "this_week_completion_count", "This Week counted by authoritative Rust read model"],
  [component, "snapshot.thisWeekCompletionCount", "This Week completion numerator"],
  [component, "thisWeekDone + Math.max(0, snapshot.thisWeek.count)", "This Week progress denominator"],
  [fixtures, "thisWeekCompletionCount: 1", "individual board fixture includes weekly progress"],
  [component, "snapshot.todayCompletionCount", "Today completion numerator"],
  [component, "todayDone + Math.max(0, snapshot.today.count)", "Today progress denominator"],
  [rust, "task_completed_in_display_today", "Today completion local-day/effective-lane semantics"],
  [component, "<TaskCard", "task-card presentation projection"],
  [component, "actions={taskActions}", "task-card callback action projection"],
  [taskCard, 'data-board-task="task-card"', "task-card identity"],
  [picker, 'data-board-list-selector="true"', "confirmed Board list selector"],
  [picker, 'focus ? "Focus list" : "Planning list"', "Board accessibility name preserved alongside Focus variant"],
  [picker, 'role="listbox"', "anchored Board listbox"],
  [picker, 'role="option"', "accessible Board options"],
  [picker, 'aria-selected={selectedTarget === option.id}', "selected list state"],
  [picker, 'event.key === "ArrowDown"', "list keyboard traversal"],
  [picker, 'event.key === "Escape"', "list Escape dismissal"],
  [picker, 'aria-expanded={open}', "trigger disclosure semantics"],
  [picker, 'disabled={disabled}', "Board mutation lock on list switch"],
  [pickerCss, '.board-list-picker__menu', "Board list popup style"],
  [component, 'invoke<HomeSnapshot>("get_home_snapshot")', "reuse of validated active-list option projection"],
  [component, "onTargetChange", "selector target-change callback"],
  [component, "getListBoardSnapshot(target)", "authoritative board read"],
  [component, 'data-board-reorder-enabled={interactionReorderEnabled ? "true" : "false"}', "ordered reorder interaction gate"],
  [component, "onScheduleEdit={canEditSchedule", "ordered scheduling interaction"],
  [component, "onChangeListTask={requestTaskChangeList}", "current-source Change List interaction"],
  [component, "onDuplicateTask={(task) => void duplicateTaskFromBoard(task)}", "current-source Duplicate interaction"],
  [api, 'committedBoardMutation<void>("change_list_board_task"', "typed committed Change List board IPC"],
  [api, 'committedBoardMutation<string>("duplicate_list_board_task"', "typed committed Duplicate board IPC"],
  [lib, "board_task_mutation::change_list_board_task,", "Change List command registration"],
  [lib, "board_task_mutation::duplicate_list_board_task,", "Duplicate command registration"],
  [shell, "openBoardTarget", "shared board navigation target"],
  [shell, "onTargetChange={openBoardTarget}", "real selector target switching"],
  [shell, "onOpenAllLists={openAllListsBoard}", "All Lists Home navigation"],
  [shell, "onOpen: () => openListBoard(list)", "real list-card Open target"],
  [home, "onOpenAllLists", "aggregate card Open callback"],
  [fixtures, 'fixture === "list-board"', "individual board fixture route"],
  [fixtures, 'fixture === "list-board-all"', "aggregate board fixture route"],
  [capture, '"list-board"', "individual board Edge capture"],
  [capture, '"list-board-all"', "aggregate board Edge capture"],
  [validator, "validateListBoardFixture", "captured board validation"],
  [fixtures, "doneHeadings: wideBoard ? readDoneHeadingGeometry() : measureExpandedDoneHeadingGeometry()", "real wide and narrow expanded Done heading geometry capture"],
  [fixtures, "const geometry = readDoneHeadingGeometry();", "measure actual rendered date headings"],
  [fixtures, 'toggle.getAttribute("aria-expanded") !== "true"', "measure only after opening Done"],
  [fixtures, 'throw new Error("Done did not restore folded state")', "restore default folded Done"],
  [validator, "side.folded && side.expanded", "default folded lanes are independently validated"],
  [validator, "doneHeading.headingRight > doneHeading.countLeft", "reject zero-size hidden heading geometry"],
  [validator, "doneHeading.dateRight <= doneHeading.countLeft", "no date/count overlap in captured Board"],
  [validator, "doneHeading.countText ===", "singular/plural Done copy from rendered fixture"],
  [validator, "!doneHeading.dateOverflows && !doneHeading.countOverflows", "date/count clipping regression"],
  [validator, 'data-board-lane-count="4"', "captured four-lane validation"],
  [createEditValidator, "data-board-add-task", "captured production Add Task validation"],
  [css, "var(--backlog-width, var(--board-column)) repeat(2, var(--board-column)) var(--done-width, var(--board-column))", "independent side columns"],
  [css, "max-width: calc(1520px + 3 * var(--space-3))", "centered 380px columns"],
  [component, "compactSide && !expanded && !editing", "do not fold an active editor"],
  [pickerCss, ".board-list-picker__trigger", "picker trigger geometry contract"],
  [css, '.list-board-lane[data-board-lane="Today"]', "Today accent boundary"],
  [css, "border-radius: var(--radius-task-card);", "shared task-card radius"],
]) {
  requireText(haystack, needle, label);
}

for (const required of [
  "changeListBoardTask({",
  "duplicateListBoardTask({",
  "completeListBoardTask({",
  "permanentlyDeleteListBoardTask({",
  "completeTimerTask(task.id, timerPayload)",
  'data-task-delete-confirm="inline"',
]) {
  if (!(component + taskCard).includes(required)) {
    throw new Error(`List-board reconciliation is missing required task interaction: ${required}`);
  }
}

for (const forbidden of ["create_task", "move_task", "update_task", "complete_task", "reopen_task"]) {
  if (rustProduction.includes(forbidden)) {
    throw new Error(`List-board read model must not call a task mutation: ${forbidden}`);
  }
}

if (component.includes("TaskDeleteConfirmDialog")) {
  throw new Error("Permanent task delete confirmation must stay inline with the task card.");
}

requireText(shell, "onDuplicate:", "Home List Duplicate production wiring");

for (const forbidden of ["--color-text-muted", "--motion-duration-interactive", "--motion-distance-interactive"]) {
  if (css.includes(forbidden)) {
    throw new Error(`List board must use validated shared tokens only; found ${forbidden}.`);
  }
}

console.log("List board contract checks passed.");

const headerSource = component.slice(component.indexOf('<header className="list-board__header">'),
  component.indexOf('{planningView === "matrix"'));
if (!(headerSource.indexOf("<BoardListPicker") < headerSource.indexOf("<BoardFilterPicker")
    && headerSource.indexOf("<BoardFilterPicker") < headerSource.indexOf('className="planning-switch"'))) {
  throw new Error("Board toolbar visual/tab order must group list/filter before view navigation");
}
for (const [needle, label] of [
  ["--board-lane-surface:", "separate lane surface"],
  ["--board-card-surface:", "separate card surface"],
  ["border: 1px solid var(--board-card-edge);", "quiet card edge"],
  [".list-board__header .planning-switch button[aria-pressed=\"true\"]", "selected view treatment"],
  ["@container (max-width: 15rem)", "stable narrow-card action rail"],
  ["animation: board-inline-enter var(--motion-duration-inline)", "finite inline create feedback"],
  [".list-board-task--inline-create {\n    animation: none;", "reduced-motion inline create"],
  ["transform: scale(var(--motion-scale-press))", "icon-only press feedback"],
]) requireText(css, needle, label);
requireText(component, 'aria-describedby="list-board-description"', "accessible Board instructions");
requireText(fixtures, "cardEdges:", "actual computed Board style evidence");
requireText(validator, "card surface must be visibly distinct from its lane", "rendered surface separation");
requireText(validator, "card edge/elevation hierarchy differs", "rendered uniform card edges");

requireText(css, ".list-board-task * {\n  box-sizing: border-box;", "standalone TaskCard sizing");
requireText(css, "minmax(0, 1fr) minmax(0, max-content)", "bounded metadata columns");
requireText(css, '.list-board-lane[data-board-lane="Done"] .list-board-task[data-task-card-state="done"]', "scoped Done compactness");
requireText(css, "background: var(--color-accent-solid);\n  color: var(--color-accent-on-solid);", "quiet solid create CTA");

requireText(component, '(!fixtureSnapshot || fixtureShowFilters) && projection', "explicit fixture-only opt-in for real Board filtering");
requireText(fixtures, "function boardFilterGeometry()", "production Board filter interactions in rendered fixture");
requireText(fixtures, "sameGroup, crossGroup, cleared, escapeRestored", "OR/AND, reset and keyboard behavior");
requireText(validator, '"escapeRestored", "finalActive", "surface", "contained", "scrollable"', "strict actual rendered filter acceptance");
requireText(css, ".board-filters label:has(input:checked)", "stable selected filter row feedback");

requireText(css, "--board-filter-available-height", "filter panel scrollport height bound");
requireText(fixtures, "rect.bottom <= main.bottom + 1", "actual filter vertical containment");
requireText(fixtures, "last.bottom <= rect.bottom + 1", "last filter group reachable by panel scroll");

requireText(component, 'data-planning-view={planningView}', "scope planning layout without changing Board");
requireText(css, '.list-board:is([data-planning-view="calendar"], [data-planning-view="matrix"])', "planning layout uses allocated Main height");
