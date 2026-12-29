import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function invariant(condition, message) {
  if (!condition) throw new Error(`Focus visual-state contract failed: ${message}`);
}

const panel = read("src/FocusPanel.tsx");
const actions = read("src/FocusLiveActions.tsx");
const styles = read("src/focusVisualStates.css");
const actionSlots = read("src/focusActionSlots.css");
const fixture = read("src/focusPanelVisualFixture.tsx");
const capture = read("scripts/capture-focus-panel-fixtures.ps1");
const validator = read("scripts/validate-focus-visual-state-captures.mjs");
const pkg = JSON.parse(read("package.json"));

invariant(
  panel.includes('data-focus-live-state={timer?.runtime.timer.state ?? "idle"}'),
  "live-card visual state must project the authoritative timer state directly",
);
invariant(
  panel.includes('data-focus-overdue={task.isOverdue ? "true" : "false"}'),
  "ordinary Focus rows must project authoritative overdue state",
);
invariant(
  panel.includes('const noEligibleVisualState = liveTask === null && remainingTasks.length === 0 && scheduledTasks.length > 0;'),
  "no-eligible presentation must derive only from the existing Focus queue partition",
);
invariant(
  panel.includes('data-focus-live-state={noEligibleVisualState ? "no-eligible" : "idle"}'),
  "empty live-card presentation must distinguish no-eligible from generic idle without changing behavior",
);
invariant(
  panel.includes('<span className="type-metadata">No live task in this view</span>'),
  "generic idle copy must remain available outside the item-16 empty/no-eligible states",
);
for (const forbidden of [
  "pauseTimer(",
  "resumeTimer(",
  "startManualBreakTimer(",
  "completeTimerTask(",
]) {
  invariant(!panel.includes(forbidden), `FocusPanel presentation must not become general timer authority via ${forbidden}`);
}

const makeLiveStart = panel.indexOf("const makeTaskLive");
const makeLiveEnd = panel.indexOf("const exitFocusHome", makeLiveStart);
invariant(makeLiveStart >= 0 && makeLiveEnd > makeLiveStart, "Rocket Make Live orchestration boundary is missing");
const makeLive = panel.slice(makeLiveStart, makeLiveEnd);
invariant(makeLive.includes("snapshotTimerSession()"), "Rocket must read authoritative timer state before switching");
invariant(makeLive.includes("startTimerTask(task.id, mode, admission)"), "Rocket must start through the authoritative timer API when idle");
invariant(makeLive.includes("switchTimerTask(task.id, mode, timer, undefined, admission)"), "Rocket must switch through the authoritative timer API when work is live");
invariant(!makeLive.includes("completeTimerTask("), "Rocket must not complete the prior task while switching work");

for (const state of ["running", "paused", "break", "time_up", "overtime_running", "overtime_paused"]) {
  invariant(
    styles.includes(`[data-focus-live-state="${state}"]`),
    `${state} must have an explicit Focus visual-state selector`,
  );
}
invariant(
  styles.includes("linear-gradient(115deg, var(--color-accent-start), var(--color-accent-end)) border-box"),
  "running state must use the calibrated cyan→mint/lime edge",
);
invariant(
  styles.includes("0 0 8px color-mix(in srgb, var(--color-accent-start) 12%, transparent)"),
  "running state must retain only a restrained accent glow",
);
invariant(styles.includes('var(--color-warning)'), "paused/overtime states must reuse warning tokens");
invariant(styles.includes('var(--color-success)'), "break state must reuse success tokens");
invariant(styles.includes('var(--color-destructive)'), "Time's Up and overdue states must reuse destructive tokens");
invariant(
  styles.includes('.focus-panel__live-card.focus-panel__live-card--no-eligible[data-focus-live-state="no-eligible"]'),
  "no-eligible styling must outrank the base live-card border shorthand regardless of stylesheet import order",
);
invariant(styles.includes('.focus-panel__task-row[data-focus-overdue="true"]'), "overdue rows need explicit visual treatment");
invariant(styles.includes('.focus-panel__notes:not([hidden])'), "expanded Focus Notes need an explicit visual surface");
for (const forbidden of ["transform:", "animation:", "transition:", "position: absolute", "margin-left:", "margin-right:"]) {
  invariant(!styles.includes(forbidden), `visual-state styling must not move controls or introduce animation via ${forbidden}`);
}
invariant(
  actionSlots.startsWith('@import "./focusVisualStates.css";'),
  "Focus visual-state stylesheet must load through the existing Focus-scoped style entry",
);

invariant(actions.includes('aria-expanded={notesExpanded}'), "Notes control must expose its existing expanded state");
invariant(actions.includes('className="focus-panel__notes" hidden={!notesExpanded}'), "Notes visual state must reuse existing expansion behavior");
invariant(actions.includes('<TaskNotes'), "expanded Notes must keep the established TaskNotes editor path");

for (const scenario of ["running", "paused-metrics", "break", "time-up", "overtime", "notes-expanded", "no-eligible"]) {
  invariant(fixture.includes(`"${scenario}"`), `visual fixture is missing ${scenario} scenario`);
  if (scenario !== "running") {
    invariant(capture.includes(`scenario=${scenario}`), `Windows capture harness is missing ${scenario} scenario`);
  }
}
invariant(
  capture.includes('Name = "notes-expanded"; Suffix = "-notes-expanded"; Query = "&scenario=notes-expanded"; VirtualTimeBudgetMs = 500'),
  "Notes-expanded Windows capture must reserve virtual time for the asynchronous production Notes read/toggle path",
);
invariant(
  capture.includes('[Math]::Max(800, [int]$scenario.VirtualTimeBudgetMs)'),
  "Focus capture harness must let production focus and tooltip assertions settle in every scenario",
);
invariant(
  capture.includes('for ($attempt = 1; $attempt -le $maxAttempts; $attempt++)')
    && capture.includes('scripts/focus-panel-capture-readiness.mjs')
    && capture.includes('$gateStatus -ne 75')
    && capture.includes('$maxAttempts = 5'),
  "Focus Edge captures must retry only objectively unready React/paint states within a fixed bound",
);
invariant(fixture.includes("backgroundImage: style.backgroundImage"), "Focus visual fixture must measure the running edge gradient");
invariant(fixture.includes('command === "get_list_board_task_note"'), "Notes-expanded fixture must mock only the authoritative Notes read boundary");
invariant(fixture.includes("notesButton.click();"), "Notes-expanded fixture must exercise the production Notes toggle");
invariant(fixture.includes('const isSuccessScenario = scenario.startsWith("success");')
    && fixture.includes('const successQueueInert = isSuccessScenario && queuedRow.closest(\'[inert]\') !== null')
    && fixture.includes("if (document.activeElement === title) throw new Error('Committed success queue title incorrectly accepted focus')")
    && fixture.includes('} else if (rowIsVisible) {'),
  "B63 success fixture must test inert queued focus, not require interactive tooltip");
invariant(validator.includes('success.contract.queueTitleLayout?.successQueueInert === true'),
  "B63 Windows visual validator must require noninteractive yet visible success queue");
invariant(
  fixture.includes('scenario === "no-eligible" ? [scheduledTask]')
    && fixture.includes('scenario === "empty" ? []')
    && fixture.includes(': isSuccessScenario ? [overdueTask, longTitleTask, scheduledTask]')
    && fixture.includes('funGifEnabled: scenario === "success-fun-gif"')
    && fixture.includes(': normalTodayTasks;'),
  "no-eligible, empty and committed-success fixtures must retain distinct authoritative Today queues",
);
invariant(fixture.includes('const noLiveScenario = scenario === "no-eligible" || scenario === "empty" || isSuccessScenario;'), "no-live success/empty visual scenarios must not fabricate timer sessions");
invariant(fixture.includes('const timer: TimerSessionPayload | null = noLiveScenario ? null : {'), "no-eligible and empty fixtures must not fabricate a live timer");

invariant(
  pkg.scripts["test:ui-focus-visual-states"] === "node scripts/test-ui-focus-visual-states.mjs",
  "package script registration differs",
);
invariant(
  pkg.scripts["preflight:frontend"].includes("npm run test:ui-focus-visual-states"),
  "frontend preflight must run the Focus visual-state contract",
);
invariant(
  pkg.scripts["test:visual-regression:windows"].includes("validate-focus-visual-state-captures.mjs"),
  "Windows visual regression must validate Focus visual states",
);

console.log("Focus visual-state projection, scope, and fixture contracts passed.");
