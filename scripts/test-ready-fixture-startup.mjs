import assert from "node:assert/strict";
import { waitForOwnedBlankPage, readyFixtureCompletionDeadline } from "./edgeCdpPageReadiness.mjs";

const target = { type: "page", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:1/owned" };
function environment(listPages, isAlive = () => true) {
  let time = 0;
  return { listPages, isAlive, now: () => time, sleep: async (ms) => { time += ms; }, deadline: 200 };
}
let reads = 0;
assert.equal(await waitForOwnedBlankPage(environment(async () => ++reads < 3 ? [] : [target])), target.webSocketDebuggerUrl);
assert.equal(reads, 3, "port-before-page startup must await actual target");
reads = 0;
assert.equal(await waitForOwnedBlankPage(environment(async () => {
  if (++reads === 1) throw Object.assign(new Error("server starting"), { cause: { code: "ECONNREFUSED" } });
  return [target];
})), target.webSocketDebuggerUrl);
await assert.rejects(waitForOwnedBlankPage(environment(async () => [target, { ...target }])), /ambiguous/);
await assert.rejects(waitForOwnedBlankPage(environment(async () => [target], () => false)), /exited/);
await assert.rejects(waitForOwnedBlankPage(environment(async () => [{ ...target, url: "https://unrelated.invalid" }])) , /deadline/);
await assert.rejects(waitForOwnedBlankPage(environment(async () => { throw new SyntaxError("malformed debugger JSON"); })), /malformed debugger JSON/);
console.log("Ready-fixture port/target race, ownership, exit, deadline and unexpected-error boundaries: 6/6 PASS.");

// Reproduce the exact pre-mount Windows Edge buffer failure from CI
// 52834009853. No application/semantic failure is eligible for retry.
const { isPreMountBufferFailure } = await import("./capture-m7-fixture-retry.mjs");
const url = "http://127.0.0.1:4173/focus-editor-fixture.html?theme=light&scenario=m7-integration&motion=True";
const transient = {
  kind: "m7-integration", url,
  failure: "Error: Ready-fixture renderer/network failure: net::ERR_NO_BUFFER_SPACE (see diagnostics)",
  observed: { url, rootChildren: 0, readyState: "interactive", dataset: {}, contract: null },
  events: [{ method: "Network.loadingFailed", params: { type: "Script", errorText: "net::ERR_NO_BUFFER_SPACE", canceled: false } }],
};
assert.equal(isPreMountBufferFailure(transient, url), true);
for (const observed of [
  { ...transient.observed, rootChildren: 1 },
  { ...transient.observed, dataset: { focusEditorFixtureReady: "true" } },
  { ...transient.observed, contract: { error: "semantic assertion" } },
  { ...transient.observed, url: "about:blank" },
  { ...transient.observed, readyState: "complete" },
]) assert.equal(isPreMountBufferFailure({ ...transient, observed }, url), false);
assert.equal(isPreMountBufferFailure({ ...transient, events: [...transient.events, { method: "Runtime.exceptionThrown" }] }, url), false);
assert.equal(isPreMountBufferFailure({ ...transient, failure: "M7 integration assertion failed" }, url), false);
assert.equal(isPreMountBufferFailure({ ...transient, kind: "wide-board" }, url), false);
assert.equal(isPreMountBufferFailure(null, url), false);
console.log("M7 pre-mount buffer retry classification and semantic fail-closed boundaries: PASS.");

// CI 52865766162: the owned target reached navigation but the shared budget
// expired with zero observations. Keep both startup and completion bounded.
assert.equal(readyFixtureCompletionDeadline("wide-board", 25_000, 26_000), 51_000);
assert.equal(readyFixtureCompletionDeadline("wide-board", 25_000, 5_000), 30_000);
for (const kind of ["m7-integration", "preferences", "shortcuts", "print", "floating-lifecycle"]) {
  assert.equal(readyFixtureCompletionDeadline(kind, 25_000, 26_000), 25_000);
}
console.log("Wide Board bounded post-navigation observation budget: PASS.");
