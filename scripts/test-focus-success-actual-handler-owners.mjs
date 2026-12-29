import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync("src/FocusSurfaceCoordinator.tsx", "utf8");
assert(source.includes("const completionSuccessActionInFlightRef = useRef(false);"),
  "one persistent synchronous coordinator owner must span both success commands");

function between(begin, end) {
  const i = source.indexOf(begin), j = source.indexOf(end, i + begin.length);
  assert(i >= 0 && j > i, `Missing production success handler ${begin}`);
  return source.slice(i, j);
}
const next = between("  const startNextTaskFromSuccess = async () => {", "  const mode = focusSurfaceModeOf(presentation);");
const rest = between("  const takeRestBetweenTasks = async () => {", "  const sharedTimerProjection = ");
const close = between("  const closeCompletionSuccess = () => {", "  // A successful Done has already committed");
for (const [name, handler, call] of [
  ["Next Task", next, "await snapshotTimerSession();"],
  ["Take a Break", rest, "await snapshotTimerSession();"],
]) {
  const guard = handler.indexOf("completionSuccessActionInFlightRef.current) return;");
  const claim = handler.indexOf("completionSuccessActionInFlightRef.current = true;");
  const wait = handler.indexOf(call);
  const release = handler.lastIndexOf("completionSuccessActionInFlightRef.current = false;");
  assert(guard >= 0 && claim > guard && wait > claim && release > wait
    && handler.includes("} finally {"), `${name} must claim before IPC and release in finally`);
}
assert(close.includes("completionSuccessPending || completionSuccessActionInFlightRef.current"),
  "Close cannot dismiss an executing post-Done command before React publishes pending");
// Execute the extracted TypeScript *production* function bodies, not a
// separate imitation mutex, with one real shared closure/ref and delayed IPC.
const projection = between("  const publishTimerProjection = useCallback(", "\n\n  const setTimerResizeBusy = useCallback(");
const skip = between("  const skipRest = async () => {", "  return (\n    <main");
const actualHandlers = ts.transpileModule(
  `${projection}\n${next}\n${close}\n${rest}\n${skip}\n({ skipRest, startNextTaskFromSuccess, takeRestBetweenTasks, closeCompletionSuccess });`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText;
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const idle = { runtime: { timer: { state: "idle", task_id: null } } };
function harness({ snapshot, start } = {}) {
  const calls = { snapshot: 0, start: 0, cleared: 0, pending: [], errors: [], statuses: [], focus: 0, projected: [] };
  const ctx = {
    focusTarget: { kind: "all" },
    getFocusBoardSnapshot: async () => ({ id: "task-next", title: "Next" }),
    nextEligibleTask: board => board,
    focusModeForTask: mode => mode,
    focusQueueAdmission: (_board, task, firstInQueue) => ({ id: task.id, firstInQueue }),
    isCommandErrorPayload: value => Boolean(value?.code && value?.message),
    completionSuccess: { completedTaskId: "done", nextTask: { id: "task-next", title: "Next", mode: { kind: "count_up" } } },
    completionSuccessPending: false, // intentionally stale same-render React closure
    completionSuccessActionInFlightRef: { current: false },
    completionSuccessError: null,
    inlineSuccess: true,
    setCompletionSuccessPending: (value) => calls.pending.push(value),
    setCompletionSuccessError: (value) => calls.errors.push(value),
    snapshotTimerSession: async () => { calls.snapshot++; return snapshot ? await snapshot() : idle; },
    startPostCompletionBreak: async id => {
      assert.equal(id, "done");
      return { runtime: { timer: { state: "break", break_kind: "post_completion", task_id: null } } };
    },
    startTimerTask: async (id, mode, admission) => {
      calls.start++;
      assert.equal(id, "task-next");
      assert.equal(mode.kind, "count_up");
      assert.equal(admission.id, id);
      assert.equal(admission.firstInQueue, true);
      return start ? await start() : { runtime: { timer: { state: "running" } } };
    },
    applyTimerSessionProjection: (_previous, payload) => payload,
    timerProjectionRef: { current: null },
    useCallback: (callback) => callback,
    setTimerProjection: (next) => { calls.projected.push(next); },
    setCompletionSuccess: (value) => { if (value === null) calls.cleared++; else calls.updated = value; },
    setPanelRefreshKey: (callback) => callback(0),
    setTimerRefreshKey: (callback) => callback(0),
    setShortcutStatus: (value) => calls.statuses.push(value),
    formatInvokeError: (error) => String(error.message ?? error),
    window: { requestAnimationFrame: (callback) => callback() },
    document: { querySelector: () => ({ focus: () => calls.focus++ }) },
  };
  return { calls, ctx, handlers: vm.runInNewContext(actualHandlers, ctx) };
}
// A late Skip must stay bound to the exact break shown, including across failure and retry.
{
  const { calls, ctx, handlers } = harness();
  const response = deferred();
  const sent = [];
  ctx.rest = { open_session_id: "rest-1" };
  ctx.skipPostCompletionBreak = (id) => { sent.push(id); return response.promise; };
  const first = handlers.skipRest();
  await handlers.skipRest();
  assert.deepEqual(sent, ["rest-1"]);
  response.reject(new Error("storage busy"));
  await first;
  assert.equal(calls.projected.length, 0);
  assert.match(calls.errors.at(-1), /storage busy/);
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
  ctx.skipPostCompletionBreak = async (id) => { sent.push(id); return idle; };
  await handlers.skipRest();
  assert.deepEqual(sent, ["rest-1", "rest-1"]);
  assert.deepEqual(calls.projected, [idle]);
  assert.equal(calls.start, 0);
}
// Close must not enter any timer mutation path.
{
  const { calls, handlers } = harness();
  handlers.closeCompletionSuccess();
  assert.equal(calls.cleared, 1);
  assert.equal(calls.snapshot, 0);
  assert.equal(calls.projected.length, 0);
  assert.equal(calls.start, 0);
}
// Only the title and ID actually offered may start.
for (const candidate of [null, { id: "other", title: "Next" }, { id: "task-next", title: "Changed" }]) {
  const { calls, ctx, handlers } = harness();
  ctx.getFocusBoardSnapshot = async () => candidate;
  await handlers.startNextTaskFromSuccess();
  assert.equal(calls.start, 0);
  assert.match(calls.errors.at(-1), /queue changed/);
  assert.equal(calls.updated.nextTask?.id, candidate?.id);
  assert.equal(calls.updated.nextTask?.title, candidate?.title);
  assert.equal(calls.cleared, 0);
}
// A conflict AFTER the fresh renderer read must not start a different
// candidate. The real handler replaces the proposal only and retains Done.
{
  const { calls, ctx, handlers } = harness();
  let reads = 0;
  ctx.getFocusBoardSnapshot = async () => ++reads === 1
    ? { id: "task-next", title: "Next" } : { id: "replacement", title: "Replacement" };
  ctx.startTimerTask = async (id, _mode, admission) => {
    calls.start++;
    assert.equal(id, "task-next");
    assert.equal(admission.firstInQueue, true);
    throw { code: "FOCUS_QUEUE_CHANGED", message: "Queue changed" };
  };
  await handlers.startNextTaskFromSuccess();
  assert.equal(calls.start, 1);
  assert.equal(calls.cleared, 0);
  assert.equal(calls.projected.length, 0);
  assert.equal(calls.updated.nextTask.id, "replacement");
  assert.match(calls.errors.at(-1), /Confirm the new task/);
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
}
// Next Task excludes itself AND competing Break through committed timer
// startup/async write and releases for a later legitimate action.
{
  const read = deferred(), write = deferred();
  const { calls, ctx, handlers } = harness({ snapshot: () => read.promise, start: () => write.promise });
  const first = handlers.startNextTaskFromSuccess();
  assert.equal(calls.snapshot, 1);
  await handlers.startNextTaskFromSuccess();
  await handlers.takeRestBetweenTasks();
  handlers.closeCompletionSuccess();
  assert.equal(calls.snapshot, 1, "same-render Next+Break must share the same IPC owner");
  assert.equal(calls.cleared, 0, "Close cannot dismiss an in-flight Next");
  read.resolve(idle);
  // The real coordinator awaits a snapshot helper that itself awaits the
  // deferred IPC. Drain its bounded microtask chain before inspecting the
  // subsequent native start: two Promise.resolve ticks are not sufficient
  // across the nested async wrapper and VM boundary.
  for (let tick = 0; tick < 24 && calls.start === 0; tick++) {
    await Promise.resolve();
  }
  assert.equal(calls.start, 1, "Next must start once after the deferred idle snapshot settles");
  await handlers.takeRestBetweenTasks();
  assert.equal(calls.snapshot, 1, "owner must survive committed-but-incomplete task startup");
  write.resolve({ runtime: { timer: { state: "running" } } });
  await first;
  assert.equal(calls.cleared, 1);
  assert.equal(calls.projected.length, 1, "Next must publish exactly one authoritative timer projection");
  assert.equal(ctx.timerProjectionRef.current, calls.projected[0], "live task ref must update before queued React commit");
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
}
// Take a Break opens a standalone rest, and it excludes Next
// even when both callbacks observe pending=false from the same React render.
{
  const read = deferred();
  const { calls, ctx, handlers } = harness({ snapshot: () => read.promise });
  const first = handlers.takeRestBetweenTasks();
  await handlers.startNextTaskFromSuccess();
  await handlers.takeRestBetweenTasks();
  assert.equal(calls.snapshot, 1);
  read.resolve(idle);
  await first;
  assert.equal(calls.start, 0, "rest must never start work");
  assert.equal(calls.cleared, 1);
  assert.equal(calls.projected.length, 1);
  assert.equal(calls.projected[0].runtime.timer.break_kind, "post_completion");
  assert.equal(calls.projected[0].runtime.timer.task_id, null);
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
}
// Native startup rejection releases the owner and a deliberate retry is valid;
// a saved success cannot be turned into a second native request while pending.
{
  let attempts = 0;
  const { calls, ctx, handlers } = harness({ start: async () => {
    attempts++;
    if (attempts === 1) throw new Error("native unavailable");
    return { runtime: { timer: { state: "running" } } };
  } });
  await handlers.startNextTaskFromSuccess();
  assert.equal(calls.start, 1);
  assert.equal(calls.cleared, 0);
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
  assert.match(calls.errors.at(-1), /native unavailable/);
  await handlers.startNextTaskFromSuccess();
  assert.equal(calls.start, 2);
  assert.equal(calls.cleared, 1);
  assert.equal(ctx.completionSuccessActionInFlightRef.current, false);
}
console.log("Actual Focus post-Done Next/Break/Close handlers: same-render shared owner, failure and retry passed.");
