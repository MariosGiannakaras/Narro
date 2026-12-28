import assert from "node:assert/strict";
import vm from "node:vm";
import { build } from "esbuild";

// Execute the production wrappers with only the native bridge replaced.
const bundle = await build({
  entryPoints: ["src/timerSessionApi.ts"],
  bundle: true, write: false, format: "cjs", platform: "node",
  plugins: [{
    name: "timer-command-transport",
    setup(builder) {
      builder.onResolve({ filter: /^(@tauri-apps\/api\/(core|event)|\.\/boardInvalidation)$/ },
        ({ path }) => ({ path, namespace: "transport" }));
      builder.onLoad({ filter: /.*/, namespace: "transport" }, () => ({
        contents: "export const invoke = globalThis.dispatch, listen = () => {}, emitBoardInvalidated = globalThis.invalidate;",
      }));
    },
  }],
});
const mod = { exports: {} };
const calls = [];
let invalidations = 0;
let reject = false;
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod, exports: mod.exports,
  dispatch: async (name, args) => {
    calls.push({ name, args });
    if (reject) throw new Error("STALE_WORK_SESSION");
    return { revision: 42 };
  },
  invalidate: () => { invalidations++; },
});
const api = mod.exports;
const mode = { kind: "count_up" };
const snapshot = (id, state = "running", kind = null) => ({
  runtime: { timer: { task_id: "A", state, break_kind: kind }, open_session_id: id },
});
const live = snapshot("run-1");
for (const [command, action] of [
  ["timer_complete_task", () => api.completeTimerTask("A", live)],
  ["timer_pause", () => api.pauseTimer(live)],
  ["timer_resume", () => api.resumeTimer(snapshot("run-1", "paused"))],
  ["timer_extend", () => api.extendTimer(snapshot("run-1", "time_up"))],
  ["timer_start_manual_break", () => api.startManualBreakTimer(90000, live)],
  ["timer_skip_task", () => api.skipTimerTask("A", live)],
  ["timer_switch_task", () => api.switchTimerTask("B", mode, live)],
]) {
  const count = calls.length;
  await action();
  assert.equal(calls.length, count + 1);
  const { name, args } = calls.at(-1);
  assert.equal(name, command);
  assert.equal(args.expected.taskId, "A");
  assert.equal(args.expected.sessionId, "run-1");
  if (name === "timer_switch_task") assert.equal(args.taskId, "B");
}
await api.skipBreakTimer(snapshot("rest-1", "break", "manual"));
assert.equal(calls.at(-1).args.sessionId, "rest-1");
const committed = calls.length;
assert.equal(invalidations, committed);
await assert.rejects(api.completeTimerTask("B", live), /session changed/);
await assert.rejects(api.completeTimerTask("A", null), /session changed/);
await assert.rejects(api.skipTimerTask("A", snapshot(null)), /session changed/);
await assert.rejects(api.switchTimerTask("B", mode, live, "C"), /session changed/);
await assert.rejects(api.pauseTimer(snapshot("rest-1", "break", "pomodoro")), /session changed/);
await assert.rejects(api.skipBreakTimer(snapshot("rest-2", "break", "post_completion")), /break changed/);
assert.equal(calls.length, committed, "invalid input must not reach IPC");
reject = true;
await assert.rejects(api.completeTimerTask("A", live), /STALE_WORK_SESSION/);
assert.equal(calls.length, committed + 1, "no blind retry");
assert.equal(invalidations, committed, "failed writes must not announce success");
console.log("Timer work identity, Break scope and stale IPC rejection: PASS");
