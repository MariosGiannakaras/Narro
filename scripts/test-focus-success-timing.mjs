import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { focusReactionVariant } from "../src/focusReactionVariant.ts";
import assert from "node:assert/strict";
import { successTimingCopy, successTimingKind } from "../src/focusSuccessTiming.ts";

assert.equal(successTimingKind(600, "601"), "overtime");
assert.equal(successTimingKind(600, "600"), "completed");
assert.equal(successTimingKind(600, "599"), "completed");
assert.equal(successTimingKind(null, "599"), null);
assert.equal(successTimingKind(600, "invalid"), null);

assert.equal(successTimingCopy(8 * 60 * 60 + 45 * 60, "0"), "525 minutes early");
assert.equal(successTimingCopy(600, "0"), "10 minutes early");
assert.equal(successTimingCopy(600, "540"), "1 minute early");
assert.equal(successTimingCopy(600, "601"), "Less than a minute late");
assert.equal(successTimingCopy(600, "660"), "1 minute late");
assert.equal(successTimingCopy(600, "600"), "Right on time");
assert.equal(successTimingCopy(600, "599"), "Less than a minute early");
assert.equal(successTimingCopy(600, "630"), "Less than a minute late");
assert.equal(successTimingCopy(600, "999999999999999999"), "16666666666666656 minutes late");
assert.equal(successTimingCopy(null, "300"), null, "unknown EST suppresses projection");
assert.equal(successTimingCopy(300, null), null, "unknown Taken suppresses projection");
assert.equal(successTimingCopy(300, "Infinity"), null);
assert.equal(successTimingCopy(300, "-1"), null);
assert.equal(successTimingCopy(300, "1.5"), null);
assert.equal(successTimingCopy(300, " 50"), null);
assert.equal(successTimingCopy(300, "00"), null);
assert.equal(successTimingCopy(-1, "0"), null);
assert.equal(successTimingCopy(Number.MAX_SAFE_INTEGER + 1, "0"), null);
const reactionChoices = new Set(Array.from({ length: 128 }, (_, index) => focusReactionVariant(`task-${index}`)));
assert.deepEqual([...reactionChoices].sort(), ["confetti", "ribbon", "spark"], "varied completed tasks receive all three local reactions");
assert.equal(focusReactionVariant("same-task-id"), focusReactionVariant("same-task-id"), "reaction is stable for a persisted task identity");

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const source = read("src/FocusCompletionSuccess.tsx");
const actions = read("src/FocusLiveActions.tsx");
const reaction = read("src/FocusCelebrationReaction.tsx");
const css = read("src/focusCompletionSuccess.css");
assert.ok(source.includes("state.funGifEnabled === true"), "reaction must not render when Fun GIF is off or unknown");
assert.ok(actions.includes("funGifEnabled: celebration?.funGif === true"), "successful completion must consume the authoritative persisted preference");
assert.ok(source.includes("<FocusCelebrationReaction taskId={state.completedTaskId} />"), "reaction must use completed task identity");
assert.ok(reaction.includes('data-focus-success-reaction="true"'), "reaction DOM contract is missing");
assert.ok(css.includes("@media (prefers-reduced-motion:reduce)"), "reduced-motion behavior must remain effective");
assert.ok(css.includes("focus-reaction-spark") && css.includes("animation:"), "reaction requires finite local animation");
assert.ok(!reaction.includes("http://") && !reaction.includes("https://"), "reaction presentation must not request remote content");
const panel = read("src/FocusPanel.tsx");
const coordinator = read("src/FocusSurfaceCoordinator.tsx");
assert.ok(panel.includes('data-focus-success-inline-card="true"')
  && panel.includes('{completionSuccessContent}'),
  "B63 success must render as the active card while preserving the Focus queue");
assert.ok(coordinator.includes("if (inlineSuccess)") && coordinator.includes('[data-focus-list-selector="true"]'),
  "B63 inline Close must restore keyboard focus to a stable visible Focus selector");
assert.ok(coordinator.includes('completionSuccessContent={inlineSuccess && completionSuccess ? (')
  && coordinator.includes('completionSuccess && !inlineSuccess ? ('),
  "B63 Panel success is inline; Floating success keeps the established overlay");
assert.ok(source.includes('role={inline ? "region" : "dialog"}')
  && source.includes('aria-modal={inline ? undefined : "true"}'),
  "inline success must not falsely advertise a modal dialog");
assert.ok(css.includes('.focus-completion-success[data-focus-success-placement="inline"]')
  && css.includes('position: static;'),
  "inline success may not obscure the Focus header or remaining queue");
assert.ok(panel.includes('inert={Boolean(completionSuccessContent)}'),
  "the visible queue must not accept a second task mutation during success");
// D06 creates a timed rest from idle without reopening completed work.
assert.ok(source.includes('data-focus-success-action="take-break" disabled={pending}')
  && source.includes('onClick={onTakeBreak}')
  && !source.includes("Take a Break is unavailable until"),
  "post-Done Take a Break must be an enabled, guarded local action");
const restStart = coordinator.indexOf("const takeRestBetweenTasks = async () => {");
const restEnd = coordinator.indexOf("const sharedTimerProjection =", restStart);
const restHandler = coordinator.slice(restStart, restEnd);
assert.ok(restStart >= 0 && restEnd > restStart
  && restHandler.includes("await snapshotTimerSession()")
  && restHandler.includes('timer.task_id !== null')
  && !/await\s+(?:startTimerTask|startManualBreakTimer|skipBreakTimer)\s*\(/.test(restHandler)
  && restHandler.includes('timer.state !== "idle"')
  && restHandler.includes("setCompletionSuccess(null)")
  && restHandler.includes("setCompletionSuccessPending(true)")
  && restHandler.includes("setCompletionSuccessError(formatInvokeError(failure))")
  && restHandler.includes("await startPostCompletionBreak(completionSuccess.completedTaskId)")
  && restHandler.includes("publishTimerProjection(started)")
  && coordinator.includes("onTakeBreak={() => void takeRestBetweenTasks()}"),
  "post-completion rest must start independently from idle");

const successFixture = read("src/focusPanelVisualFixture.tsx");
const successCapture = read("scripts/capture-focus-panel-fixtures.ps1");
const successValidator = read("scripts/validate-focus-visual-state-captures.mjs");
// Fast preflight must parse the actual Windows-only visual validator. It once
// escaped Node preflight with duplicate lexical declarations and failed late in
// Windows screenshot validation after successful capture.
execFileSync(process.execPath, ["--check", fileURLToPath(new URL("./validate-focus-visual-state-captures.mjs", import.meta.url))]);
assert.ok(successFixture.includes('"success"')
  && successFixture.includes("<FocusCompletionSuccess inline")
  && successFixture.includes('completionSuccessContent={isSuccessScenario'),
  "B63 rendered fixture must mount the real committed success inline");
assert.ok(successCapture.includes('Name = "success"; Suffix = "-success"; Query = "&scenario=success"')
  && successValidator.includes('readCapture(theme, "success")')
  && successValidator.includes('data-focus-success-inline-card="true"'),
  "B63 screenshot must be captured and validated in light and dark themes");
assert.ok(successFixture.includes('"success-fun-gif"')
  && successFixture.includes('funGifEnabled: scenario === "success-fun-gif"')
  && successFixture.includes("successReaction: (() => {")
  && successCapture.includes('Name = "success-fun-gif"; Suffix = "-success-fun-gif"')
  && successValidator.includes('readCapture(theme, "success-fun-gif")')
  && successValidator.includes("reaction.svgVisible && reaction.notClipped")
  && successValidator.includes("differentFocusPixels("),
  "enabled Fun GIF must be captured and visibly validated against disabled preference in both themes");
// Require every added Windows capture to inspect the actual production success UI.
for (const state of ["success-late", "success-equal", "success-no-est"]) {
  assert.ok(successFixture.includes(`"${state}",`)
    && successCapture.includes(`Name = "${state}"; Suffix = "-${state}"`)
    && successValidator.includes(`scenario: "${state}"`),
    `B65 ${state} rendered regression capture missing`);
}
assert.ok(successFixture.includes("successTiming: (() => {")
  && successValidator.includes("captured.contract.successTiming.notClipped"),
  "B65 Windows captures must measure true rendered timing and overflow");
await import("./test-focus-success-actual-handler-owners.mjs");
await import("./test-focus-done-preference-readiness.mjs");
console.log("Focus success timing and local Fun GIF reaction contracts: PASS");
