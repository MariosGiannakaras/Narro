import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function invariant(condition, message) {
  if (!condition) throw new Error(`Focus Panel UI contract failed: ${message}`);
}

const panel = read("src/FocusPanel.tsx");
const overdueAge = read("src/focusOverdueAge.ts");
const success = read("src/FocusCompletionSuccess.tsx");
const coordinator = read("src/FocusSurfaceCoordinator.tsx");
invariant(success.includes("successTimingCopy(state.estSeconds, state.timeTakenSeconds)"), "success timing must use persisted EST and Taken");
invariant(success.includes('data-focus-success-timing="true"'), "source timing copy must be visible when valid");
invariant(panel.includes('data-focus-success-inline-card="true"'), "B63 Focus success belongs inside the active card");
invariant(panel.includes('data-focus-pomodoro-badge="true"'), "Pomodoro live/Break chip must be projected in active Focus card");
invariant(panel.includes('timer?.runtime.timer.mode?.kind === "pomodoro"'), "POMO chip must reflect authoritative Pomodoro mode rather than stale UI state");
invariant(read("src/focusPanel.css").includes(".focus-panel__pomodoro-badge"), "Pomodoro chip must use calibrated Focus styling");
const pomoFixture = read("src/focusPanelVisualFixture.tsx");
const captureScript = read("scripts/capture-focus-panel-fixtures.ps1");
const captureValidator = read("scripts/validate-focus-visual-state-captures.mjs");
for (const state of ["pomodoro-work", "pomodoro-break"]) {
  invariant(pomoFixture.includes(`"${state}",`)
    && captureScript.includes(`Name = "${state}"; Suffix = "-${state}"`)
    && captureValidator.includes(`readCapture(theme, "${state}")`),
    `POMO ${state} must be captured and validated in both themes`);
}
invariant(pomoFixture.includes('estSeconds: isPomodoroScenario ? 0 : 3600')
  && pomoFixture.includes('break_kind: isBreakScenario ? (isPomodoroScenario ? "pomodoro" : "manual") : null')
  && pomoFixture.includes("pomodoroBadge: (() => {")
  && captureValidator.includes("badge.visible && badge.fitsCard && badge.notClipped"),
  "POMO capture must use real zero-EST work and genuine Pomodoro break geometry");
const floating = read("src/FloatingTimerFoundation.tsx");
const catalog = read("src/useFocusListCatalog.ts");
const picker = read("src/BoardListPicker.tsx");
const pickerCss = read("src/boardListPicker.css");
const actions = read("src/FocusLiveActions.tsx");
const m7Integration = read("src/m7IntegrationRegression.tsx");
invariant(m7Integration.includes('Q03 Focus list trigger ArrowDown must open its ARIA listbox')
  && m7Integration.includes('Q03 End must focus last option')
  && m7Integration.includes('Q03 Home must focus first option')
  && m7Integration.includes('Q03 ArrowUp must wrap from first to last option')
  && m7Integration.includes('Q03 Escape must dismiss the menu and restore focus to the trigger')
  && m7Integration.includes('Q03 Tab must dismiss the listbox')
  && m7Integration.includes('Q03 reopen must focus the newly selected saved list'),
  "Q03 real Focus picker keyboard-event/ARIA focus regression must run in the M7 mounted component");
invariant(m7Integration.includes("focusBoardStaleResponsesRejected: true")
  && m7Integration.includes("focusBoardReadWaiters[1](freshFocusBoard)")
  && m7Integration.includes("focusBoardReadWaiters[0](staleFocusBoard)"),
  "A03 real Focus integration must resolve newer board before delayed old snapshot");
invariant(m7Integration.includes("focusBoardReadRejecters[staleFailureIndex](new Error")
  && m7Integration.includes("Q05 late initial read error replaced newer Focus data or exposed obsolete error"),
  "Q05 real mounted Focus integration must reject obsolete initial IPC errors after fresh event data");
invariant(panel.includes("const boardReadRevisionRef = useRef(0);")
  && panel.includes("readRevision === boardReadRevisionRef.current")
  && panel.includes("setBoardReadyTargetKey(expectedTargetKey);"),
  "A03 Focus board reads need cross-path freshness and presentation readiness guards");
invariant(m7Integration.includes("panelPause === null")
  && m7Integration.includes("panelActions.length === 5")
  && m7Integration.includes("finding35/B50 Time's Up must expose five controls with Extend instead of Pause"),
  "M7 rendered regression must accept five contextual B50 actions before expensive Windows capture");

const metrics = read("src/FocusLiveMetrics.tsx");
const metricsCss = read("src/focusLiveMetrics.css");
const subtasks = read("src/FocusLiveSubtasks.tsx");
const subtaskProjection = read("src/useSubtaskProjection.ts");
const taskSubtasks = read("src/TaskSubtasks.tsx");
const timerApi = read("src/timerSessionApi.ts");
const timerPresentation = read("src/focusTimerPresentation.ts");
const notes = read("src/TaskNotes.tsx");
const focusEntry = read("src/focus.tsx");
const css = read("src/focusPanel.css");
const fixture = read("src/focusPanelVisualFixture.tsx");
const vite = read("vite.config.ts");
const capture = read("scripts/capture-focus-panel-fixtures.ps1");
const validator = read("scripts/validate-focus-panel-captures.mjs");
invariant(validator.includes("contract.actionLabels.length === 5"), "B50 running/paused captured layout must require five action slots");
invariant(validator.includes('!dom.includes(\'data-focus-action="extend"\')'), "B50 running/paused capture must reject unavailable Extend");
invariant(validator.includes('for (const action of ["break", "notes", "pause-resume", "skip", "done"])'), "B50 validator must require the five real ordinary action controls");

const pkg = JSON.parse(read("package.json"));

for (const [haystack, needle, label] of [
  [panel, "getFocusBoardSnapshot(target)", "authoritative planning projection"],
  [panel, "target: controlledTarget", "optional coordinator-owned Focus target"],
  [panel, "const target = controlledTarget ?? localTarget;", "controlled/uncontrolled Focus target projection"],
  [panel, "onTargetChange?.(resolved);", "Focus target owner notification"],
  [coordinator, 'const [focusTarget, setFocusTarget] = useState<ListBoardRequestTarget>({ kind: "all" });', "persistent Focus target authority"],
  [coordinator, "target={focusTarget}", "Panel receives persistent Focus target"],
  [coordinator, "onTargetChange={setFocusTarget}", "Panel commits Focus target to coordinator"],
  [coordinator, "focusTarget={focusTarget}", "Floating receives persistent queue target"],
  [floating, "focusTarget?: ListBoardRequestTarget;", "Floating queue target contract"],
  [floating, "target={focusTarget}", "Floating live actions use persistent Focus target"],
  [floating, 'getFocusBoardSnapshot({ kind: "all" })', "Floating live-task identity remains globally readable"],
  [catalog, 'invoke<HomeSnapshot>("get_home_snapshot")', "authoritative active-list options"],
  [panel, "connectLiveTimerSessionProjection", "authoritative live timer-session projection"],
  [panel, "applyTimerSessionProjection", "timer revision ordering"],
  [panel, "currentTargetKeyRef.current === expectedTargetKey", "shared projection target-staleness guard"],
  [panel, "latest?.revision === expectedRevision", "shared projection revision-staleness guard"],
  [panel, "latest.runtime.timer.task_id === expectedTaskId", "shared projection live-task identity guard"],
  [panel, "latest.runtime.open_session_id === expectedSessionId", "shared projection session identity guard"],
  [panel, "<FocusLiveActions", "live action composition"],
  [panel, '<BoardListPicker', "source-evidenced anchored Focus listbox"],
  [panel, 'variant="focus"', "Focus-specific calibrated popup presentation"],
  [catalog, "id, title, color, iconAsset, iconId", "saved list identity from authoritative catalog"],
  [picker, 'data-focus-list-selector={focus ? "true" : undefined}', "Focus selector remains stable keyboard/focus target"],
  [picker, 'data-focus-list-option={focus ? option.id : undefined}', "real selectable Focus list identity"],
  [picker, 'role="listbox"', "accessible Focus popup"],
  [pickerCss, ".board-list-picker--focus .board-list-picker__menu", "scoped anchored Focus popover geometry"],
  [panel, ">Today<", "Today hierarchy title"],
  [panel, 'aria-label="Preferences"', "Preferences quick control"],
  [panel, 'aria-label="Home"', "Home quick control"],
  [panel, 'aria-label="Compact view"', "compact quick control"],
  [panel, "focus-panel__progress", "aggregate completion progress"],
  [panel, 'data-focus-live-card="true"', "active live card"],
  [panel, 'data-focus-live-timer="true"', "authoritative live timer readout"],
  [panel, 'focusOverdueAge(ageDate, displayTimezone, nowForOverdueAge)', "B31 local-calendar overdue age from source date"],
  [panel, 'data-focus-overdue-age={overdueAge ?? "unknown"}', "B31 visible relative age marker"],
  [overdueAge, 'timeZone: displayTimezone', "B31 authoritative Board timezone"],
  [css, '.focus-panel__overdue { color: var(--color-warning)', "B31 calibrated amber overdue metadata"],
  [panel, 'data-timer-numerals="true"', "tabular live timer numeral marker"],
  [timerPresentation, 'timer.mode?.kind === "count_up"', "count-up display projection"],
  [timerPresentation, 'timer.mode?.kind === "pomodoro"', "Pomodoro display projection"],
  [timerPresentation, 'timer.state === "break"', "break countdown projection"],
  [timerPresentation, 'timer.state === "time_up"', "Time's Up display projection"],
  [timerPresentation, 'timer.state === "overtime_running"', "overtime display projection"],
  [timerPresentation, 'formatOvertimeClock(timer.overtime_ms)', "B67 signed overtime clock"],
  [panel, 'data-focus-timer-overtime=', "B67 Focus overtime state"],
  [floating, 'data-floating-timer-overtime=', "B67 Floating overtime state"],
  [css, '.focus-panel__live-timer[data-focus-timer-overtime="true"]', "B67 calibrated Focus warning treatment"],
  [panel, 'const remainingCandidates = board.today.tasks.filter((task) => (', "Focus Break queue has conditional live task presentation"],
  [panel, 'task.id !== liveTaskId || breakView.suspendedTaskId === task.id', "suspended work is visible only as a Break queue projection"],
  [panel, 'remainingTasks.filter((task) => !task.habitPeriod && task.id !== breakView.suspendedTaskId', "suspended work cannot enter reorderable queue"],
  [panel, '(task.scheduledLocalDate === null || task.autoMoveDoDate === false) && task.listId === target.id', "manual dates retain position in the same list"],
  [panel, 'data-focus-break-card={breakView.showBreakCard ? "true" : undefined}', "Break live-card semantic marker"],
  [panel, '!isEligibleTodayTask(task)', "native readiness owns Today scheduled grouping"],
  [panel, 'const scheduledIds = new Set(scheduledTasks.map((task) => task.id));', "scheduled identity set"],
  [panel, 'const remainingTasks = remainingCandidates.filter((task) => !scheduledIds.has(task.id));', "remaining/scheduled identity partition"],
  [panel, 'const doneTasks = board.done.tasks;', "authoritative Done projection"],
  [panel, 'data-focus-group="remaining"', "remaining queue"],
  [panel, 'data-focus-task-row={done ? "done" : scheduled ? "scheduled" : "remaining"}', "section row identity markers"],
  [panel, "+ ADD TASK", "Add Task hierarchy row"],
  [panel, 'data-focus-group="scheduled"', "scheduled group"],
  [panel, 'data-focus-group="done"', "done group"],
  [panel, '{scheduledTasks.length} Scheduled {scheduledTasks.length === 1 ? "task" : "tasks"}', "scheduled count heading"],
  [panel, '{doneTasks.length + doneBreaks.length} Done', "Done display includes real completed task rows plus persisted Break history rows"],
  [panel, 'const totalCount = todayDone + Math.max(0, board.today.count);', "Break history never changes the authoritative task progress denominator"],
  [panel, 'data-focus-done-break-session-id={session.id}', "Break Done is keyed by durable SessionId instead of a fabricated task ID"],
  [panel, 'const doneBreaks = fixtureMode ? fixtureDoneBreaks ?? [] : doneBreakHistory.rows;', "fixture and native Break history remain independently owned"],
  [fixture, 'fixtureDoneBreaks={scenario === "break"', "Break visual fixture includes a real read-only Done projection"],
  [read("src/focusDoneBreaks.ts"), 'invoke<FocusDoneBreak[]>("get_focus_done_breaks"', "Break history uses dedicated typed read-only command"],
  [read("src/useFocusDoneBreaks.ts"), 'listenForBoardInvalidation(refresh)', "Break Done refreshes after authoritative session mutations"],
  [read("src/useFocusDoneBreaks.ts"), 'expectedRevision === readRevision', "Break history rejects stale read completions"],
  [read("src-tauri/src/persistence/sessions.rs"), 'LIMIT ?4', "Focus Break history SQL must return bounded rows"],
  [read("src-tauri/src/report_commands.rs"), 'pub async fn get_focus_done_breaks(', "validated native Focus Break history command"],
  [read("src-tauri/src/lib.rs"), 'report_commands::get_focus_done_breaks,', "registered native Focus Break history command"],
  [actions, "<FocusLiveMetrics", "live metric composition"],
  [actions, "fixtureEditor={fixtureMetricEditor}", "paused metric visual fixture wiring"],
  [actions, "interactionBlocked={busy}", "metric/action interaction guard"],
  [actions, "<FocusLiveSubtasks", "live subtask composition"],
  [actions, "getFocusBoardSnapshot(target)", "fresh authoritative board read before queue-changing actions"],
  [actions, "snapshotTimerSession()", "fresh authoritative timer read before queue-changing actions"],
  [actions, "assertExpectedLiveTask(authoritative, task.id)", "stale live-task guard"],
  [actions, 'return isEligibleTodayTask(task)', "shared native Focus eligibility projection for next task"],
  [actions, "switchTimerTask(next.id", "single authoritative Skip switch"],
  [actions, ": await skipTimerTask(task.id, timer);", "Skip idle fallback when no next task exists"],
  [actions, "const completed = await completeTimerTask(task.id, timer);", "authoritative Done completion boundary"],
  [actions, "compact: !showSuccessScreen", "explicit post-Done choices with either preference"],
  [actions, "Completion has already committed", "committed completion retry safety"],
  [actions, "startManualBreakTimer(defaultBreakMs, timer)", "persisted authoritative manual Break boundary"],
  [actions, "skipBreakTimer", "Resume from break via authoritative break skip"],
  [actions, "pauseTimer", "authoritative Pause boundary"],
  [actions, "resumeTimer", "authoritative Resume boundary"],
  [actions, "<TaskNotes", "validated Notes component reuse"],
  [actions, 'data-focus-action="break"', "Break control"],
  [actions, 'data-focus-action="notes"', "Notes control"],
  [actions, 'data-focus-action="pause-resume"', "Pause/Resume control"],
  [actions, 'data-focus-action="skip"', "Skip control"],
  [actions, 'data-focus-action="extend"', "Time's Up Extend control"],
  [actions, 'data-focus-action="done"', "Done control"],
  [metrics, 'timer.task_id === taskId', "exact live-task metric gate"],
  [metrics, 'timer.state === "paused" || timer.state === "overtime_paused"', "paused/overtime-paused metric gate"],
  [metrics, "setPausedTimerEstimate({", "authoritative paused EST mutation"],
  [metrics, "expectedEstSeconds: base === null ? null : Number(base)", "paused EST expected-value guard"],
  [metrics, "setPausedTimerTimeTaken({", "authoritative paused Time Taken mutation"],
  [metrics, "expectedTotalSeconds: base?.toString()", "paused Time Taken expected-total guard"],
  [metrics, "getFocusBoardSnapshot(target)", "authoritative Focus metric board refresh"],
  [metrics, "refreshed.listId !== task.listId", "metric task/list identity reconciliation"],
  [metrics, "Authoritative Focus EST did not reconcile after the saved change.", "saved EST reconciliation"],
  [metrics, "Authoritative Focus Time Taken did not reconcile after the saved change.", "saved Time Taken reconciliation"],
  [metrics, "Metric change was saved, but authoritative Focus details could not refresh.", "committed metric refresh-failure distinction"],
  [metrics, "setRefreshBlocked(true)", "unsafe metric retry blocker"],
  [metrics, "if ((!pausedEditable || !editorMatchesSession) && editor) setEditor(null);", "editor closes when authoritative timer leaves paused state"],
  [metrics, 'data-focus-live-metrics="true"', "Focus live metric surface marker"],
  [metrics, 'data-focus-metrics-editable={pausedEditable ? "true" : "false"}', "Focus live metric editability marker"],
  [metrics, 'data-focus-metric-control="display"', "running metric read-only marker"],
  [metrics, 'data-focus-metric-control="open"', "paused metric edit affordance"],
  [metrics, 'data-focus-metric-control="input"', "paused metric input"],
  [metrics, 'data-focus-metric-control="cancel"', "paused metric cancel control"],
  [metrics, 'data-focus-metric-control="save"', "paused metric save control"],
  [metrics, 'import { parseMetricDuration, metricBaseSeconds } from "./metricDurationInput";', "shared Focus parser"],
  [metrics, "H:MM or H:MM:SS", "Focus HH:MM compatibility for paused edit"],
  [read("src/metricDurationInput.ts"), "MAX_EDITABLE_SECONDS = 4_294_967_295n", "Rust u32 metric range mirror"],
  [metricsCss, "grid-template-columns: 5rem minmax(0, 1fr) 4.75rem", "stable Focus metric row geometry"],
  [metricsCss, "grid-template-columns: repeat(2, 2.25rem)", "stable metric action geometry"],
  [subtasks, "useSubtaskProjection({", "shared live-task detail projection"],
  [subtaskProjection, "await getListBoardTaskSubtasks(taskId, listId)", "authoritative owner-bound subtask read"],
  [subtaskProjection, "listenForBoardInvalidation", "cross-window detail invalidation"],
  [subtasks, "Promise.all([", "combined authoritative subtask/board refresh"],
  [subtasks, "getFocusBoardSnapshot(target)", "authoritative board progress refresh"],
  [subtasks, "projectedTotal !== subtasksPayload.subtasks.length || projectedCompleted !== actualCompleted", "subtask/list-board progress reconciliation"],
  [subtasks, "<TaskSubtasks", "validated TaskSubtasks component reuse"],
  [subtasks, "createListBoardSubtask({ taskId: staged.request.taskId, listId: staged.request.listId,", "persisted subtask create bound to staged identity"],
  [subtasks, "title: staged.request.title, draftRevision: staged.request.draftRevision", "subtask create consumes shared draft revision"],
  [subtasks, "updateListBoardSubtaskTitle({", "persisted subtask title edit"],
  [subtasks, "setListBoardSubtaskCompletion({", "persisted subtask completion toggle"],
  [subtasks, "reorderListBoardSubtasks({", "persisted subtask reorder"],
  [subtasks, "deleteListBoardSubtask({", "persisted subtask delete"],
  [subtasks, "expectedOrder: order.expectedOrder", "subtask reorder expected-order guard"],
  [subtasks, "Subtask change was saved, but authoritative Focus progress could not refresh.", "committed subtask refresh-failure distinction"],
  [subtasks, "setRefreshBlocked(true)", "unsafe subtask retry blocker"],
  [subtasks, 'data-focus-subtasks={expanded ? "expanded" : "collapsed"}', "Focus subtask expansion marker"],
  [subtasks, 'data-focus-subtask-progress="true"', "Focus subtask progress marker"],
  [subtasks, 'data-focus-subtask-control="toggle"', "Focus subtask toggle"],
  [subtasks, 'data-focus-subtask-control="add"', "Focus subtask add control"],
  [subtasks, 'data-focus-subtask-panel="true"', "Focus expanded subtask panel"],
  [taskSubtasks, "belongsToRenderedTask", "subtask parent-identity guard"],
  [timerApi, "connectLiveTimerSessionProjection", "live projection connector"],
  [timerApi, "const result = await invoke<TimerSessionPayload>(command, args);", "typed committed timer mutation boundary"],
  [timerApi, "await emitBoardInvalidated();", "cross-window timer mutation invalidation"],
  [timerApi, 'invoke<TimerSessionPayload>("timer_session_snapshot")', "authoritative Rust snapshot sampling"],
  [timerApi, 'committedTimerMutation("timer_start_task"', "typed task-start committed mutation"],
  [timerApi, 'committedTimerMutation("timer_pause", { expected: expectedWork(source?.runtime.timer.task_id, source) })', "typed pause committed mutation"],
  [timerApi, 'committedTimerMutation("timer_resume", { expected: expectedWork(source?.runtime.timer.task_id, source) })', "typed resume committed mutation"],
  [timerApi, 'committedTimerMutation("timer_extend", { expected: expectedWork(source?.runtime.timer.task_id, source) })', "typed Time's Up Extend committed mutation"],
  [timerApi, 'committedTimerMutation("timer_start_manual_break"', "typed manual-break committed mutation"],
  [timerApi, 'committedTimerMutation("timer_skip_break", { sessionId })', "typed break-skip committed mutation"],
  [timerApi, 'committedTimerMutation("timer_complete_task", { expected: expectedWork(taskId, source) })', "typed completion committed mutation"],
  [timerApi, 'committedTimerMutation("timer_skip_task", { expected: expectedWork(taskId, source) })', "typed skip fallback committed mutation"],
  [timerApi, 'committedTimerMutation("timer_switch_task"', "typed task-switch committed mutation"],
  [timerApi, 'committedTimerMutation("timer_set_estimate"', "typed paused EST committed mutation"],
  [timerApi, 'committedTimerMutation("timer_set_time_taken"', "typed paused Time Taken committed mutation"],
  [timerApi, 'state === "running" || state === "break" || state === "overtime_running"', "sampling limited to ticking states"],
  [timerApi, "applyTimerSessionProjection(latest, incoming)", "sample/event revision ordering"],
  [notes, "openUrl(link)", "explicit Notes URL opener remains confined to validated Notes component"],
  [focusEntry, "<FocusSurfaceCoordinator />", "single-host Focus product root"],
  [focusEntry, 'get("diagnostics") === "1"', "explicit diagnostic-mode preservation"],
  [css, "width: min(100%, 340px)", "compact source-evidenced panel width"],
  [css, ".focus-panel__live-timer { width: 10ch; flex: 0 0 10ch;", "fixed live timer geometry"],
  [css, ".focus-panel__notes .task-notes__trigger { display: none; }", "Focus Notes use action-strip trigger without duplicate control"],
  [css, ".focus-panel__live-meta > span:not([class]) { display: none; }", "legacy live subtask text hidden in favor of authoritative Focus progress surface"],
  [css, "conic-gradient(", "Focus subtask progress ring"],
  [css, "grid-template-columns: 2.25rem minmax(0, 1fr) 2rem", "stable Focus subtask toolbar geometry"],
  [css, ".focus-panel__subtasks .list-board-task__subtask-header { display: none; }", "single Focus subtask toolbar without duplicate Main header controls"],
  [css, "prefers-reduced-motion", "reduced-motion coverage"],
  [fixture, "fixtureBoard={board}", "deterministic production-component fixture"],
  [fixture, '"paused-metrics"', "paused metric visual scenario"],
  [fixture, 'case "paused-metrics":', "paused authoritative fixture timer branch"],
  [fixture, 'return "paused";', "paused authoritative fixture timer state"],
  [fixture, '"Review campaign notes"', "overdue remaining-row fixture"],
  [fixture, '"Plan weekend errands"', "ordinary remaining-row fixture"],
  [fixture, '"Client follow-up call"', "future-timed scheduled-row fixture"],
  [fixture, '"Confirm morning agenda"', "done-row fixture"],
  [fixture, 'liveTimer: optionalBox(".focus-panel__live-timer")', "deterministic live timer geometry fixture"],
  [fixture, 'metrics: optionalBox(".focus-panel__live-metrics")', "deterministic live metric geometry fixture"],
  [fixture, 'metricInput: scenario === "paused-metrics" ? optionalBox(".focus-panel__metric-input") : null', "deterministic paused metric input geometry fixture"],
  [fixture, 'subtasks: optionalBox(".focus-panel__subtasks")', "deterministic live subtask geometry fixture"],
  [fixture, 'subtaskRing: optionalBox(".focus-panel__subtask-ring")', "deterministic live subtask progress geometry fixture"],
  [fixture, 'actions: optionalBox(".focus-panel__live-actions")', "deterministic live action geometry fixture"],
  [vite, 'focusPanelFixture: "focus-panel-fixture.html"', "Vite fixture entry"],
  [capture, "focus-panel-fixture.html", "Windows Edge Focus capture"],
  [capture, 'Name = "paused-metrics"', "paused metric Windows Edge capture"],
  [capture, 'Name = "selector-open"', "source-evidenced Focus menu actual Edge capture"],
  [validator, 'contract.focusSelectorContract', "real colored Focus menu screenshot geometry assertion"],
  [fixture, 'if (scenario === "selector-open")', "production Focus popup fixture must open"],
  [validator, "hierarchy order differs from source evidence", "visual hierarchy validation"],
  [validator, "authoritative EST countdown value is missing", "visual live timer validation"],
  [validator, "live subtask progress ring is missing", "visual live subtask validation"],
  [validator, "live action group accessible name is missing", "visual live action validation"],
  [validator, "running metrics must remain read-only", "running metric visual restriction"],
  [validator, "paused metrics must be editable", "paused metric visual editability"],
  [validator, "paused EST editor input is missing", "paused metric visual editor"],
]) {
  invariant(haystack.includes(needle), `${label} is missing`);
}

for (const forbidden of ["setInterval(", "Date.now(", "performance.now(", "window.open(", "openUrl(", "timer_start_task", "start_blitz"]) {
  invariant(!panel.includes(forbidden), `production Focus Panel must not contain ${forbidden}`);
}
for (const forbidden of ["setInterval(", "Date.now(", "performance.now(", "window.open(", "openUrl("]) {
  invariant(!actions.includes(forbidden), `Focus actions must not contain ${forbidden}`);
}
for (const forbidden of ["setInterval(", "Date.now(", "performance.now(", "window.open(", "openUrl(", "updateListBoardTaskEstimate", "updateListBoardTaskTimeTaken", "invoke<"]) {
  invariant(!metrics.includes(forbidden), `Focus metrics must not contain ${forbidden}`);
}
for (const forbidden of ["setInterval(", "Date.now(", "performance.now(", "window.open(", "openUrl(", "timer_pause", "timer_resume", "timer_complete_task", "timer_switch_task"]) {
  invariant(!subtasks.includes(forbidden), `Focus subtasks must not contain ${forbidden}`);
}
for (const forbidden of ["setInterval(", "Date.now(", "performance.now("]) {
  invariant(!timerApi.includes(forbidden), `live timer projection must not derive authoritative elapsed time via ${forbidden}`);
}

invariant(timerApi.includes("window.setTimeout"), "live timer projection must schedule non-overlapping authoritative samples");
invariant(!timerApi.includes("window.setInterval"), "live timer projection must not use overlapping interval sampling");
invariant(css.includes("font-variant-numeric: tabular-nums"), "timer numerals must be tabular to prevent second-by-second layout jitter");
// Keep the actual 32x32px hit target, not the older padded shorthand
// whose intrinsic content width exceeded 32px around a 16px SVG.
const quickControlsCss = css.match(/\.focus-panel__quick-controls button\s*\{([^}]+)\}/)?.[1] ?? "";
for (const declaration of [
  "box-sizing: border-box", "display: inline-grid", "place-items: center",
  "width: 32px", "min-width: 32px", "height: 32px",
  "min-height: 32px", "padding: 0",
]) {
  invariant(quickControlsCss.split(";").some((part) => part.trim() === declaration),
    "quick-control must preserve centered 32px hit area: " + declaration);
}
invariant(css.includes("min-height: 54px"), "task rows must reserve stable compact geometry");
invariant(css.includes("min-height: 82px"), "live card must retain emphasis geometry");
invariant(css.includes("@media (prefers-reduced-motion: reduce)"), "Focus Panel must suppress transitions under reduced motion");
invariant(css.includes("transition: none"), "Focus reduced-motion rule must disable decorative transitions");
invariant(!panel.includes("account"), "account controls are excluded from Narro Focus Panel");
invariant(!panel.includes("upgrade"), "upgrade controls are excluded from Narro Focus Panel");
invariant(!panel.includes("trial"), "trial controls are excluded from Narro Focus Panel");
invariant(!panel.includes("ai-chat"), "AI controls are excluded from Narro Focus Panel");
invariant(!panel.includes("integration"), "integration controls are excluded from Narro Focus Panel");
invariant(!actions.includes("updateListBoardTaskEstimate"), "Focus action strip must not mutate EST through list-board renderer APIs");
invariant(!actions.includes("updateListBoardTaskTimeTaken"), "Focus action strip must not mutate Time Taken through list-board renderer APIs");
invariant(!actions.includes("createListBoardSubtask"), "Focus action strip must leave subtask persistence to the dedicated live-subtask component");
invariant(!metrics.includes("updateListBoardTaskEstimate"), "Focus metrics must not use generic list-board EST mutation APIs");
invariant(!metrics.includes("updateListBoardTaskTimeTaken"), "Focus metrics must not use generic list-board Time Taken mutation APIs");
invariant(!subtasks.includes("updateListBoardTaskEstimate"), "Focus subtasks must not mutate EST");
invariant(!subtasks.includes("updateListBoardTaskTimeTaken"), "Focus subtasks must not mutate Time Taken");
invariant(!subtasks.includes("timer_"), "Focus subtasks must not become timer authority");
invariant(!taskSubtasks.includes("invoke<"), "shared TaskSubtasks component must remain callback-driven rather than native authority");
invariant(metrics.indexOf("onTimerPayload(payload);") < metrics.indexOf("await refreshAfterCommittedMutation(metric, parsed.seconds);"), "committed metric timer payload must publish before secondary board refresh");
invariant(actions.includes("usePreferenceSettingsProjection(fixtureMode)"), "manual Break must consume the live Preferences projection");
invariant(actions.includes("preferences.snapshot.focus.defaultBreakSeconds * 1_000"), "manual Break must derive milliseconds from persisted M8 default-break seconds");
invariant(!actions.includes("DEFAULT_MANUAL_BREAK_MS"), "manual Break must not retain the pre-M8 hard-coded duration");
invariant(actions.includes('const breakState = timer.state === "break";'), "action state must identify an active break explicitly");
invariant(actions.includes("breakEnabled: working"), "Break must remain available only for working states");
invariant(actions.includes("pauseResumeEnabled: working || breakState"), "Pause/Resume slot must remain available for work and break states");
invariant(actions.includes('pauseResumeLabel: paused || breakState ? "Resume" : "Pause"'), "Pause/Resume label must switch to Resume for paused work and active break");
invariant(actions.includes('skipEnabled: working || timer.state === "time_up"'), "Skip must remain unavailable during break but available for work and Time's Up");
invariant(actions.includes('doneEnabled: working || timer.state === "time_up"'), "Done must remain unavailable during break but available for work and Time's Up");
invariant(actions.includes('extendEnabled: timer.state === "time_up"'), "Extend must be available only at Time's Up");
invariant(actions.indexOf('data-focus-action="break"') < actions.indexOf('data-focus-action="notes"'), "Break must precede Notes in action strip");
invariant(actions.indexOf('data-focus-action="notes"') < actions.indexOf('data-focus-action="pause-resume"'), "Notes must precede Pause/Resume in action strip");
invariant(actions.indexOf('data-focus-action="pause-resume"') < actions.indexOf('data-focus-action="skip"'), "Pause/Resume must precede Skip in action strip");
invariant(actions.indexOf('data-focus-action="extend"') < actions.indexOf('data-focus-action="skip"'), "Contextual Extend must share the third action slot before Skip");
invariant(actions.indexOf('data-focus-action="extend"') < actions.indexOf('data-focus-action="done"'), "Extend must precede Done in action strip");
invariant(panel.includes('data-focus-add-task="open"'), "Focus Add Task must expose its production open control");
invariant(panel.includes('data-focus-add-task="editor"'), "Focus Add Task must expose its persisted editor");
invariant(panel.includes('data-focus-add-task-list="true"'), "All Lists Focus create must require explicit owning-list selection");
invariant(panel.includes("createListBoardTask({"), "Focus Add Task must use the validated persistence create boundary");
invariant(panel.includes("reorderListBoardTask({"), "Focus queue reorder must use the validated stable-identity boundary");
invariant(panel.includes("completeListBoardTask({"), "ordinary Focus completion must reuse the validated completion boundary");
invariant(panel.includes("permanentlyDeleteListBoardTask({"), "ordinary Focus delete must reuse the confirmed permanent-delete boundary");
invariant(panel.includes("<TaskScheduleDialog"), "ordinary Focus scheduling must reuse the validated scheduling boundary");
invariant(panel.includes("<TaskNotes"), "ordinary Focus Notes must reuse the validated Notes boundary");
invariant(panel.includes("switchTimerTask(task.id, mode, timer, undefined, admission)"), "Rocket Make Live must use the authoritative guarded timer/session switch");
invariant(coordinator.includes("focusQueueAdmission(board, next, true)")
  && coordinator.includes('failure.code === "FOCUS_QUEUE_CHANGED"')
  && actions.includes("focusQueueAdmission(freshBoard, next, true)"),
  "Next and Skip must send the exact fresh native queue identity and handle rejection");
invariant(
  panel.includes("if (fixtureMode || !presentationActive || mutationPendingTaskId !== null) return;"),
  "inactive/prepainting Focus Panel must not execute Make Live mutations",
);
invariant(panel.includes('invoke<void>("focus_surface_exit_to_main")'), "Home must exit Focus through the native lifecycle command");
const homeStart = panel.indexOf("const exitFocusHome");
const homeEnd = panel.indexOf("const submitAddTask", homeStart);
const home = panel.slice(homeStart, homeEnd);
const homePause = home.indexOf("await pauseTimerForFocusHome();");
const homePausedFrame = home.indexOf("await waitForPresentedFrame();", homePause);
const homeExit = home.indexOf('await invoke<void>("focus_surface_exit_to_main");', homePausedFrame);
invariant(
  homeStart >= 0
    && homeEnd > homeStart
    && homePause >= 0
    && homePausedFrame > homePause
    && homeExit > homePausedFrame,
  "P3-M6-06 Home must commit its guarded pause, expose the PAUSED frame, then exit Focus",
);
invariant(
  home.includes("await resumeTimerFromFocusHome();")
    && !home.includes("pauseTimer()")
    && !home.includes("resumeTimer()"),
  "P3-M6-06 Home failure recovery must use only the one-shot guarded lease, never generic Pause/Resume",
);
invariant(
  panel.includes('data-focus-preferences-control="true"')
    && panel.includes('onClick={() => setQuickPreferencesOpen(true)}')
    && panel.includes('<FocusQuickPreferences onBack={() => setQuickPreferencesOpen(false)} />'),
  "Preferences quick control must open the Focus-local Quick Preferences surface",
);
invariant(
  panel.includes('data-focus-compact-control="true"')
    && panel.includes('disabled={!onRequestCompact || compactTransitionPending}')
    && panel.includes('onClick={onRequestCompact}'),
  "Compact view must activate only through the M7 product callback and remain disabled in fixtures without that callback",
);
invariant(pkg.scripts["test:ui-focus-panel"] === "node scripts/test-ui-focus-panel.mjs", "test:ui-focus-panel script is not registered");
invariant(pkg.scripts["preflight:frontend"].includes("npm run test:ui-focus-panel"), "Focus Panel contract gate is not in frontend preflight");
invariant(pkg.scripts["test:visual-regression:windows"].includes("capture-focus-panel-fixtures.ps1"), "Focus Panel capture is not in Windows visual regression");
invariant(pkg.scripts["test:visual-regression:windows"].includes("validate-focus-panel-captures.mjs"), "Focus Panel visual validation is not in Windows visual regression");

await import("./test-timer-session-identity.mjs");
await import("./test-focus-panel-single-flight.mjs");
await import("./test-focus-panel-shared-mutation-owners.mjs");
await import("./test-focus-automatic-completion-handoff.mjs");
console.log("Focus Panel hierarchy/live timer/workflow/actions/metrics/subtasks contract checks passed.");

await import("./test-focus-panel-read-lifetime.mjs");
await import("./test-focus-panel-render.mjs");
