import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const actionSource = fs.readFileSync("src/FocusLiveActions.tsx", "utf8");
const panelSource = fs.readFileSync("src/FocusPanel.tsx", "utf8");
const panelCss = fs.readFileSync("src/focusPanel.css", "utf8");
const start = actionSource.indexOf("  const handleDone = async () => {");
const end = actionSource.indexOf("\n  const notesRequest =", start);
assert(start >= 0 && end > start, "actual Focus completion handler unavailable");
const actual = ts.transpileModule(
  actionSource.slice(start, end) + "\nhandleDone;",
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText;
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function harness({ next = true, successScreen = false, failReadback = false } = {}) {
  const pending = [], payloads = [], status = [], errors = [], events = [];
  const completedCall = deferred(), startCall = deferred(), refresh = deferred();
  const choices = [];
  let completeCount = 0, startCount = 0, snapshotCount = 0, finished = 0;
  const task = { id: "finished-1", title: "Finish report", estSeconds: 180, timeTakenSeconds: "18", listId: "list1" };
  const nextTask = next ? { id: "next-2", title: "Next task", estSeconds: 120, listId: "list1" } : null;
  const authoritative = { runtime: { timer: { task_id: task.id, state: "paused", mode: { kind: "count_up" } } } };
  const completed = { runtime: { timer: { task_id: null, state: "idle", mode: null } } };
  const started = { runtime: { timer: { task_id: nextTask?.id ?? null, state: "running", mode: { kind: "count_up" } } } };
  const board = { today: { tasks: nextTask ? [task, nextTask] : [task] }, done: { tasks: [task] } };
  const handler = vm.runInNewContext(actual, {
    beginMutation: () => true,
    getFocusBoardSnapshot: async () => {
      if (failReadback && completeCount) throw new Error("refresh unavailable");
      return board;
    },
    snapshotTimerSession: async () => {
      snapshotCount++;
      return snapshotCount === 1 ? authoritative : completed;
    },
    assertExpectedLiveTask: (payload, taskId) => {
      assert.equal(payload.runtime.timer.task_id, taskId);
      assert.notEqual(payload.runtime.timer.state, "idle");
    },
    nextEligibleTask: () => nextTask,
    focusModeForTask: () => ({ kind: "count_up" }),
    target: { kind: "list", id: "list1" },
    task,
    timer: authoritative,
    completeTimerTask: (id, source) => { assert.equal(id, task.id); assert.equal(source, authoritative); completeCount++; events.push("complete-request"); return completedCall.promise; },
    startTimerTask: (taskId) => {
      assert.equal(taskId, "next-2");
      startCount++;
      events.push("start-request");
      return startCall.promise;
    },
    showSuccessScreen: successScreen,
    doneSettingsPending: false, // Preferences already settled in handoff scenarios.
    preferences: { snapshot: { celebration: { successSoundEnabled: false, funGif: false } } },
    DEFAULT_SUCCESS_SOUND: "none",
    playLocalSound: () => Promise.resolve(),
    onCompletionSuccess: choice => { choices.push(choice); events.push("success-screen"); },
    onAutomaticAdvance: (state, feedback, failure) => {
      pending.push({ state, feedback, failure });
      events.push(state ? "handoff-" + state.phase : "handoff-settled");
    },
    applyPayload: payload => {
      payloads.push(payload.runtime.timer.state);
      events.push("timer-" + payload.runtime.timer.state);
    },
    setNotesExpanded: () => {},
    setStatus: value => status.push(value),
    onTaskMutationCommitted: () => {
      events.push("board-refresh-request");
      return refresh.promise;
    },
    formatInvokeError: e => String(e.message ?? e),
    fail: e => errors.push(String(e.message ?? e)),
    finishMutation: () => { finished++; },
    console,
  });
  return {
    handler, complete: completedCall, start: startCall, refresh,
    events, choices, pending, payloads, status, errors,
    get completeCount() { return completeCount; }, get startCount() { return startCount; },
    get finished() { return finished; },
    completed, started,
  };
}

// Success visuals are optional. Both paths commit once and leave the timer idle.
for (const successScreen of [true, false]) {
  for (const next of [true, false]) {
    const h = harness({ successScreen, next });
    const running = h.handler();
    await flush();
    assert(h.events.indexOf("handoff-completing") < h.events.indexOf("complete-request"));
    assert.equal(h.pending[0].state.phase, "completing");
    h.complete.resolve(h.completed);
    await flush();
    assert.equal(h.choices.length, 1);
    assert.equal(h.choices[0].compact, !successScreen);
    assert.equal(h.choices[0].nextTask?.title ?? null, next ? "Next task" : null);
    assert.equal(h.pending.at(-1).state, null);
    assert(h.events.indexOf("success-screen") < h.events.indexOf("timer-idle"));
    assert.deepEqual(h.payloads, ["idle"]);
    h.refresh.resolve();
    await running;
    assert.equal(h.completeCount, 1);
    assert.equal(h.startCount, 0);
    assert.equal(h.finished, 1);
    assert.deepEqual(h.errors, []);
  }
}

// Completion rejection releases pre-dispatch intent with parent-owned error,
// preserving the uncommitted task and normal error/retry semantics.
{
  const h = harness();
  const running = h.handler(); await flush();
  h.complete.reject(new Error("completion rejected by SQLite"));
  await running;
  assert.equal(h.pending[0].state.phase, "completing");
  assert.equal(h.pending.at(-1).state, null);
  assert.match(h.pending.at(-1).failure, /completion rejected/);
  assert.equal(h.startCount, 0);
  assert.match(h.errors[0], /completion rejected/);
  assert.equal(h.finished, 1);
}

// A failed post-commit read never exposes an old queue entry or retries Done.
for (const successScreen of [true, false]) {
  const h = harness({ successScreen, failReadback: true });
  const running = h.handler(); await flush();
  h.complete.resolve(h.completed); await flush();
  h.refresh.reject(new Error("board unavailable"));
  await running;
  assert.equal(h.choices[0].refreshFailed, true);
  assert.equal(h.choices[0].nextTask, null);
  assert.equal(h.choices[0].timeTakenSeconds, null);
  assert.equal(h.completeCount, 1);
  assert.equal(h.startCount, 0);
  assert.equal(h.finished, 1);
  assert.deepEqual(h.errors, []);
}

// These checks guard the real parent composition, not a model with a simulated
// timer/queue. Source task IDs are never rewritten to fabricate live state.
for (const text of [
  'const [automaticAdvanceState, setAutomaticAdvance] = useState<FocusAutomaticAdvanceState | null>(null)',
  'data-focus-live-card="advancing"',
  'className="focus-panel__live-title">{automaticAdvance.phase',
  'data-focus-advance-phase={automaticAdvance.phase}',
  'task.id !== automaticAdvance?.completedTaskId',
  'task.id !== automaticAdvance?.nextTaskId',
  'const liveTask = !automaticAdvance && liveTaskId',
  'if (currentTargetKeyRef.current !== currentTargetKey) return;',
  'automaticAdvance !== null',
  'fixtureMode || !presentationActive || automaticAdvance !== null || addTaskPending',
  'inert={Boolean(completionSuccessContent || automaticAdvance)}',
  'Focus list needs refresh',
]) {
  assert(panelSource.includes(text), "parent-owned Focus pending visual contract missing: " + text);
}
assert(!actionSource.includes("onAutomaticAdvance?.(advance);\n      setNotesExpanded(false);"),
  "completed timer publication must not precede the parent pending screen");
assert(panelCss.includes(".focus-panel__live-card--advancing { min-height: 210px; pointer-events: none; }")
  && panelCss.includes('.focus-panel__live-heading { min-height: 1.5rem; opacity: 1; }'),
  "pending card must retain full height and not hide its status heading on hover");
console.log("RA02 real Focus Done handler: completion/next/refresh ordering and parent visual guard PASS");

// A pending expand belongs to the active task and presentation only.
const notesEnd = actionSource.indexOf("\n  shortcutHandlerRef.current =", end);
assert(notesEnd > end);
const notesHandler = ts.transpileModule(actionSource.slice(end, notesEnd) + "\nopenNotes;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
for (const outcome of ["approved", "interrupted", "stale-error", "rejected"]) {
  const opening = deferred();
  const shown = [], errors = [], statuses = [];
  let invalidate;
  const open = vm.runInNewContext(notesHandler, {
    busy: false, task: { id: "original" }, presentationActive: true, floatingExpanded: false,
    useRef: current => ({ current }),
    useLayoutEffect: run => { invalidate = run(); },
    onEnsureNotesVisible: () => opening.promise,
    setStatus: value => statuses.push(value),
    setNotesExpanded: value => shown.push(value),
    fail: error => errors.push(error),
  });
  const result = open();
  if (outcome === "interrupted" || outcome === "stale-error") invalidate();
  if (outcome === "stale-error") opening.reject(new Error("superseded"));
  else opening.resolve(outcome !== "rejected");
  await result;
  assert.deepEqual(shown, outcome === "approved" ? [false, true] : [false]);
  assert.equal(errors.length, 0);
  assert.equal(statuses.filter(Boolean).length, outcome === "rejected" ? 1 : 0);
}
console.log("Notes expansion rejects stale task and presentation callbacks.");
