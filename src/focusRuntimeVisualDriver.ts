import { invoke } from "@tauri-apps/api/core";
import { applyFocusSurfacePresentation } from "./focusSurfaceModeApi";
import type { HomeSnapshot } from "./HomeDashboard";
import { createListBoardTask, createListBoardSubtask } from "./listBoardApi";
import { createListFromEditor } from "./listEditorApi";
import { startTimerTask } from "./timerSessionApi";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

async function seedActiveRuntimeFocus(): Promise<{ taskId: string; listId: string }> {
  const listTitle = "CI Focus Runtime";
  await createListFromEditor({
    title: listTitle,
    color: "#48d6c5",
    iconUpload: null,
  });
  const home = await invoke<HomeSnapshot>("get_home_snapshot");
  const list = [...home.lists].reverse().find((candidate) => candidate.title === listTitle);
  if (!list) throw new Error("Packaged runtime capture could not resolve its Focus fixture list.");

  const taskId = await createListBoardTask({
    listId: list.id,
    lane: "today",
    title: "Packaged runtime focus task",
    estSeconds: 3_600,
    insertAtTop: true,
  });
  await startTimerTask(taskId, { kind: "est_countdown", est_ms: 3_600_000 });
  return { taskId, listId: list.id };
}


function runtimeSnapshot() {
  const metrics = (element: Element | null) => {
    if (!(element instanceof HTMLElement)) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      overflowX: style.overflowX, overflowY: style.overflowY,
      visibility: style.visibility, display: style.display, opacity: style.opacity,
    };
  };
  const coordinator = document.querySelector(".focus-surface-coordinator");
  const active = document.querySelector('.focus-surface-coordinator__presentation[data-focus-visibility="active"]');
  const unintendedScrollers = [...document.querySelectorAll("html, body, #root")]
    .filter((element) => element instanceof HTMLElement
      && (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight))
    .map((element) => ({
      tag: element.tagName, id: element.id, className: element.className, metrics: metrics(element),
    }));
  return {
    now: performance.now(),
    viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
    documentElement: metrics(document.documentElement), body: metrics(document.body),
    root: metrics(document.getElementById("root")), coordinator: metrics(coordinator), active: metrics(active),
    activePresentation: active?.getAttribute("data-focus-presentation") ?? null,
    presentation: coordinator?.getAttribute("data-focus-presentation") ?? null,
    hydrated: coordinator?.getAttribute("data-focus-presentation-hydrated") ?? null,
    transitionPending: coordinator?.getAttribute("data-focus-transition-pending") ?? null,
    geometryMotion: {
      from: coordinator?.getAttribute("data-focus-geometry-motion-from") ?? null,
      to: coordinator?.getAttribute("data-focus-geometry-motion-to") ?? null,
      phase: coordinator?.getAttribute("data-focus-geometry-motion-phase") ?? null,
    },
    floatingResting: document.querySelector(".floating-timer-foundation")?.getAttribute("data-floating-resting") ?? null,
    floatingTaskId: document.querySelector(".floating-timer-foundation")?.getAttribute("data-floating-live-task-id") ?? null,
    floatingResizePending: document.querySelector(".floating-timer-foundation")?.getAttribute("data-floating-resize-pending") ?? null,
    floatingSubtaskTotal: document.querySelector("[data-floating-subtask-progress]")?.getAttribute("aria-valuemax") ?? null,
    floatingSubtasksLoading: document.querySelector("[data-floating-subtasks]")?.getAttribute("data-floating-subtasks-loading") ?? null,
    floatingExpanded: document.querySelector(".floating-timer-foundation")?.getAttribute("data-floating-expanded") ?? null,
    floatingRegionExpanded: document.querySelector(".floating-timer-foundation")?.getAttribute("data-floating-region-expanded") ?? null,
    visibleTextLength: (document.body?.innerText ?? "").trim().length,
    prefersReducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    unintendedScrollers,
  };
}

async function waitForPresentation(presentation: "panel" | "timerCompact" | "timerExpanded") {
  const deadline = performance.now() + 8_000;
  const activePresentation = presentation === "panel" ? "panel" : "timer";
  while (performance.now() < deadline) {
    const snapshot = runtimeSnapshot();
    if (snapshot.hydrated === "true" && snapshot.presentation === presentation
      && snapshot.activePresentation === activePresentation
      && snapshot.transitionPending === "false") return snapshot;
    await sleep(25);
  }
  throw new Error(`Focus presentation ${presentation} did not settle for packaged runtime capture`);
}

// Verify the actual projected task/count and acknowledged native resting state,
// not just the requested presentation. The external harness independently checks HWND.
async function waitForTimerGeometry(
  presentation: "timerCompact" | "timerExpanded",
  taskId: string,
  count: number,
  resting: boolean,
) {
  const deadline = performance.now() + 8_000;
  while (performance.now() < deadline) {
    const snapshot = runtimeSnapshot();
    if (snapshot.hydrated === "true" && snapshot.presentation === presentation
      && snapshot.activePresentation === "timer" && snapshot.transitionPending === "false"
      && snapshot.floatingResizePending === "false" && snapshot.floatingTaskId === taskId
      && snapshot.floatingSubtaskTotal === String(count) && snapshot.floatingResting === String(resting)
      && snapshot.floatingExpanded === String(presentation === "timerExpanded")
      && snapshot.floatingRegionExpanded === String(presentation === "timerExpanded")
      && snapshot.floatingSubtasksLoading !== "true") return snapshot;
    await sleep(25);
  }
  throw new Error(`Timer geometry ${presentation} / ${count} subtasks / resting=${resting} did not settle: ${JSON.stringify(runtimeSnapshot())}`);
}

async function checkpoint(phase: string, snapshot = runtimeSnapshot()) {
  await invoke("focus_runtime_capture_checkpoint", {
    phase,
    snapshot: JSON.stringify({ phase, snapshot }, null, 2),
  });
}

async function waitForCaptureAck(phase: string) {
  const deadline = performance.now() + 30_000;
  while (performance.now() < deadline) {
    if (await invoke<boolean>("focus_runtime_capture_acknowledged", { phase })) return;
    await sleep(25);
  }
  throw new Error(`Packaged runtime capture did not acknowledge ${phase}`);
}

let started = false;

export function startFocusRuntimeVisualDriver() {
  if (started) return;
  started = true;
  void (async () => {
    await sleep(250);
    const { taskId, listId } = await seedActiveRuntimeFocus();
    await sleep(100);
    // The normal entry path must start with a visible Main. Verify the
    // return through the native Home boundary before starting Timer fixtures.
    await invoke("main_window_show");
    await invoke("present_focus_for_blitz", { reducedMotion: false });
    await waitForPresentation("panel");
    await invoke("focus_surface_exit_to_main");
    await invoke("present_focus_for_blitz", { reducedMotion: false });
    await waitForPresentation("panel");

    // A clean CI profile has no saved Timer placement, so production correctly
    // plans the first Timer at the current Panel position. Seed one distinct,
    // safe placement through the production persistence path before capturing
    // motion, then return to Panel and begin the formal sequence.
    await applyFocusSurfacePresentation("timerCompact");
    await waitForPresentation("timerCompact");
    await invoke("focus_runtime_capture_seed_timer_placement");
    await applyFocusSurfacePresentation("panel");
    await checkpoint("panel", await waitForPresentation("panel"));
    await waitForCaptureAck("panel");

    await checkpoint("panel-to-timer-start");
    await waitForCaptureAck("panel-to-timer-start");
    const compactButton = document.querySelector<HTMLButtonElement>('[data-focus-compact-control="true"]');
    if (!compactButton) throw new Error("Compact view button missing");
    compactButton.click();
    await checkpoint("timer-resting", await waitForTimerGeometry("timerCompact", taskId, 0, true));
    await waitForCaptureAck("timer-resting");

    // D01: a real persisted subtask must grow the same active Timer from
    // 56px resting to the 110px summary without replacing its task.
    await createListBoardSubtask({ taskId, listId, title: "Runtime geometry subtask" });
    await checkpoint("timer-compact", await waitForTimerGeometry("timerCompact", taskId, 1, false));
    await waitForCaptureAck("timer-compact");

    await applyFocusSurfacePresentation("timerExpanded");
    await checkpoint("timer-expanded", await waitForTimerGeometry("timerExpanded", taskId, 1, false));
    await waitForCaptureAck("timer-expanded");

    await applyFocusSurfacePresentation("timerCompact");
    await checkpoint("timer-to-panel-start", await waitForTimerGeometry("timerCompact", taskId, 1, false));
    await waitForCaptureAck("timer-to-panel-start");
    const returnButton = document.querySelector<HTMLButtonElement>('[aria-label="Return to Focus Panel"]');
    if (!returnButton) throw new Error("Return to Focus Panel button missing");
    returnButton.click();
    await checkpoint("panel-returned", await waitForPresentation("panel"));
    await waitForCaptureAck("panel-returned");
    await checkpoint("complete");
  })().catch(async (error: unknown) => {
    // Tauri rejects with structured CommandError objects, not always Error.
    // Preserve the actual code/message instead of "[object Object]".
    const message = error instanceof Error ? error.stack ?? error.message
      : error !== null && typeof error === "object" ? JSON.stringify(error) : String(error);
    try {
      await invoke("focus_runtime_capture_checkpoint", {
        phase: "complete",
        snapshot: JSON.stringify({ phase: "complete", error: message }, null, 2),
      });
    } catch {}
  });
}
