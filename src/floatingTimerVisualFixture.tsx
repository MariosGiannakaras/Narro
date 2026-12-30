import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "./App.css";
import { FloatingTimerFoundation } from "./FloatingTimerFoundation";
import type { BoardSubtaskSnapshot, ListBoardSnapshot, ListBoardTask } from "./listBoardApi";
import type { TimerSessionPayload } from "./timerSessionApi";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "light" ? "light" : "dark";
const requestedState = params.get("state");
const idleRecovery = requestedState === "idle-recovery";
const timeUpFixture = requestedState === "time-up-compact" || requestedState === "time-up-expanded";
const fixtureState = requestedState === "expanded" || requestedState === "time-up-expanded" || idleRecovery ? "expanded" : "collapsed";
const expanded = fixtureState === "expanded";
const restingFixture = requestedState === "resting";
const fixtureHeight = expanded ? 300 : restingFixture ? 56 : 110;
const viewportHeight = expanded ? 380 : 240;

document.documentElement.dataset.theme = theme;
document.body.style.margin = "0";
document.body.style.width = "420px";
document.body.style.height = `${viewportHeight}px`;
document.body.style.overflow = "hidden";
document.body.style.background = "var(--color-canvas)";

const task: ListBoardTask = {
  id: "21111111-1111-4111-8111-111111111111",
  listId: "11111111-1111-4111-8111-111111111111",
  listTitle: "Work",
  listColor: "#48d6c5",
  title: "Prepare BFCM strategy",
  estSeconds: 3600,
  timeTakenSeconds: "1320",
  subtaskTotalCount: restingFixture ? 0 : 4,
  subtaskCompletedCount: restingFixture ? 0 : expanded ? 3 : 1,
  scheduledLocalDate: null,
  scheduledLocalTime: null,
  isOverdue: false,
  completedAt: null,
};

if (restingFixture) task.title = "Προετοιμασία παρουσίασης και αναλυτικός έλεγχος προθεσμιών";

const subtaskSnapshot: BoardSubtaskSnapshot = {
  taskId: task.id,
  listId: task.listId,
  mutable: true,
  subtasks: [
    { id: "41111111-1111-4111-8111-111111111111", taskId: task.id, title: "Plan", sortRank: 1, completedAt: "2026-09-23T08:00:00Z", updatedAt: "2026-09-23T08:00:00Z" },
    { id: "41111111-1111-4111-8111-111111111112", taskId: task.id, title: "Contacts", sortRank: 2, completedAt: "2026-09-23T08:01:00Z", updatedAt: "2026-09-23T08:01:00Z" },
    { id: "41111111-1111-4111-8111-111111111113", taskId: task.id, title: "Affiliates", sortRank: 3, completedAt: "2026-09-23T08:02:00Z", updatedAt: "2026-09-23T08:02:00Z" },
    { id: "41111111-1111-4111-8111-111111111114", taskId: task.id, title: "Emails", sortRank: 4, completedAt: null, updatedAt: "2026-09-23T08:03:00Z" },
  ],
};

const board: ListBoardSnapshot = {
  target: { kind: "all_lists", id: null, title: "All Lists", color: null },
  displayTimezone: "Europe/Athens",
  backlog: { tasks: [], count: 0, aggregateEstSeconds: 0 },
  thisWeek: { tasks: [], count: 0, aggregateEstSeconds: 0 },
  today: { tasks: [task], count: 1, aggregateEstSeconds: 3600 },
  done: { tasks: [], count: 0, aggregateEstSeconds: 0 },
  todayCompletionCount: 0,
  thisWeekCompletionCount: 0,
  doneMonthCompletionCount: 0,
};

const timer: TimerSessionPayload = {
  revision: 7,
  runtime: {
    timer: {
      state: "running",
      task_id: task.id,
      mode: { kind: "est_countdown", est_ms: 3_600_000 },
      work_elapsed_ms: 1_320_000,
      total_break_ms: 0,
      countdown_remaining_ms: 2_280_000,
      overtime_ms: 0,
      break_kind: null,
      break_remaining_ms: null, break_planned_ms: null,
    },
    open_session_id: "31111111-1111-4111-8111-111111111111",
  },
  awaitingResume: false,
  change: null,
};
const fixtureTimer: TimerSessionPayload = idleRecovery ? {
  ...timer,
  revision: timer.revision + 1,
  runtime: {
    timer: {
      state: "idle",
      task_id: null,
      mode: null,
      work_elapsed_ms: 0,
      total_break_ms: 0,
      countdown_remaining_ms: null,
      overtime_ms: 0,
      break_kind: null,
      break_remaining_ms: null, break_planned_ms: null,
    },
    open_session_id: null,
  },
} : timeUpFixture ? {
  ...timer,
  revision: timer.revision + 1,
  runtime: { ...timer.runtime, timer: {
    ...timer.runtime.timer,
    state: "time_up",
    countdown_remaining_ms: 0,
  } },
} : timer;

const root = document.getElementById("root");
if (!root) throw new Error("Floating Timer fixture root is missing.");
root.style.width = "340px";
root.style.height = `${fixtureHeight}px`;
root.style.margin = "20px";

flushSync(() => {
  createRoot(root).render(
    <FloatingTimerFoundation
      onReturnToPanel={() => undefined}
      fixtureBoard={board}
      fixtureTimer={fixtureTimer}
      fixtureExpanded={expanded}
      fixtureSubtasks={expanded ? subtaskSnapshot : null}
    />,
  );
});

const renderedTimer = document.querySelector<HTMLElement>(".floating-timer-foundation");
if (!renderedTimer) throw new Error("Floating Timer fixture production surface is missing.");
renderedTimer.style.width = "340px";
if (!restingFixture) renderedTimer.style.height = `${fixtureHeight}px`;

function box(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`Floating Timer fixture selector missing: ${selector}`);
  const rect = node.getBoundingClientRect();
  return { width: Math.round(rect.width), height: Math.round(rect.height) };
}

function optionalBox(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || node.closest('[inert]')) return null;
  return { width: Math.round(rect.width), height: Math.round(rect.height) };
}

if (!idleRecovery) {
const timeUpLabelNode = renderedTimer.querySelector<HTMLElement>('[data-floating-time-up-label="true"]');
const timeUpLabelRect = timeUpLabelNode?.getBoundingClientRect();
const headingRect = renderedTimer.querySelector(".floating-timer-foundation__heading")?.getBoundingClientRect();
const timeUpClockRect = renderedTimer.querySelector(".floating-timer-foundation__timer")?.getBoundingClientRect();
const timeUpClockFits = Boolean(timeUpClockRect && headingRect && timeUpClockRect.width > 0 && timeUpClockRect.height > 0
  && timeUpClockRect.left >= headingRect.left - 1 && timeUpClockRect.right <= headingRect.right + 1
  && timeUpClockRect.top >= headingRect.top - 1 && timeUpClockRect.bottom <= headingRect.bottom + 1);
const timeUpLabelClockSeparate = Boolean(timeUpLabelRect && timeUpClockRect
  && (timeUpLabelRect.right <= timeUpClockRect.left + 1 || timeUpClockRect.right <= timeUpLabelRect.left + 1
    || timeUpLabelRect.bottom <= timeUpClockRect.top + 1 || timeUpClockRect.bottom <= timeUpLabelRect.top + 1));
const timeUpLabelFits = Boolean(timeUpLabelNode && timeUpLabelRect && headingRect
  && timeUpLabelRect.width > 0 && timeUpLabelRect.height > 0
  && getComputedStyle(timeUpLabelNode).visibility === "visible"
  && getComputedStyle(timeUpLabelNode).display !== "none"
  && timeUpLabelRect.left >= headingRect.left - 1 && timeUpLabelRect.right <= headingRect.right + 1
  && timeUpLabelRect.top >= headingRect.top - 1 && timeUpLabelRect.bottom <= headingRect.bottom + 1);
const contract = {
  theme,
  state: timeUpFixture ? requestedState : fixtureState,
  timeUpLabel: optionalBox('[data-floating-time-up-label="true"]'),
  timeUpLabelText: timeUpLabelNode?.textContent?.trim() ?? null,
  timeUpLabelFits,
  timeUpClockFits,
  timeUpLabelClockSeparate,
  timer: box(".floating-timer-foundation"),
  heading: optionalBox(".floating-timer-foundation__heading"),
  title: optionalBox(".floating-timer-foundation__title"),
  liveTimer: optionalBox(".floating-timer-foundation__timer"),
  actionStrip: optionalBox(".floating-timer-foundation__actions"),
  subtaskToolbar: box(".floating-timer-foundation__subtask-toolbar"),
  subtaskRing: box(".floating-timer-foundation__subtask-ring"),
  add: box('[data-floating-subtask-control="add"]'),
  expand: box('[data-floating-subtask-control="expand"]'),
  returnToPanel: optionalBox('[data-floating-action="return-to-panel"]'),
  subtaskPanel: optionalBox(".floating-timer-foundation__subtask-panel"),
  subtaskRow: optionalBox(".floating-timer-foundation__subtask-row"),
  subtaskAction: optionalBox(".floating-timer-foundation__subtask-action"),
};

const contractNode = document.createElement("script");
contractNode.id = "floating-timer-visual-contract";
contractNode.type = "application/json";
contractNode.textContent = JSON.stringify(contract);
document.body.append(contractNode);
document.documentElement.dataset.floatingTimerFixtureReady = "true";

if (params.get("state") === "cycle") {
  const observations: Array<{
    expanded: string | undefined;
    actionStrips: number;
    headings: number;
    subtaskPanels: number;
  }> = [];
  const visibleCount = (selector: string) => Array.from(
    renderedTimer.querySelectorAll<HTMLElement>(selector),
  ).filter((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !node.closest('[inert]');
  }).length;

  const observe = () => {
    observations.push({
      expanded: renderedTimer.dataset.floatingExpanded,
      actionStrips: visibleCount(".floating-timer-foundation__actions"),
      headings: renderedTimer.querySelectorAll(".floating-timer-foundation__heading").length,
      subtaskPanels: renderedTimer.querySelectorAll(".floating-timer-foundation__subtask-panel").length,
    });
  };
  const toggle = () => {
    const button = renderedTimer.querySelector<HTMLButtonElement>('[data-floating-subtask-control="expand"]');
    if (!button || button.disabled) throw new Error("Floating Timer resize control is unavailable");
    flushSync(() => button.click());
    const nextExpanded = renderedTimer.dataset.floatingExpanded === "true";
    const nextHeight = nextExpanded ? 300 : 110;
    root.style.height = `${nextHeight}px`;
    if (!restingFixture) renderedTimer.style.height = `${nextHeight}px`;
  };

  observe();
  for (let cycle = 0; cycle < 3; cycle += 1) {
    toggle();
    observe();
    toggle();
    observe();
  }

  const node = document.createElement("script");
  node.id = "floating-timer-cycle-contract";
  node.type = "application/json";
  node.textContent = JSON.stringify(observations);
  document.body.append(node);
  document.documentElement.dataset.floatingTimerCycleReady = "true";
}

if (params.get("state") === "compact-focus" && renderedTimer) {
  // D02 keeps all six hit targets in fixed slots. The actual shared Tooltip
  // opens after its focus intent delay; there is no inline expanding label.
  const surface = renderedTimer;
  const runCompactFocus = async () => {
    const host = surface.querySelector<HTMLElement>('[data-floating-actions-controller]');
    const heading = surface.querySelector<HTMLElement>('.floating-timer-foundation__heading');
    const toolbar = surface.querySelector('.floating-timer-foundation__subtask-toolbar');
    const buttons = Array.from(surface.querySelectorAll<HTMLButtonElement>('[data-floating-action]'));
    if (!host || !heading || !toolbar || buttons.length !== 6) throw new Error("Compact focus controls missing");
    const rect = (node: Element) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const until = async (condition: () => boolean, message: string) => {
      const deadline = performance.now() + 2500;
      while (!condition() && performance.now() < deadline) await frames();
      if (!condition()) throw new Error(message);
    };
    const beforeInert = host.inert;
    const disabledActions = buttons.filter(button => button.disabled).map(button => button.dataset.floatingAction);
    flushSync(() => heading.focus());
    await frames();
    for (const button of buttons.filter(button => button.disabled)) {
      button.focus();
      if (document.activeElement !== heading) throw new Error("Disabled action took keyboard focus");
    }
    const observations = [];
    for (const button of buttons.filter(button => !button.disabled)) {
      flushSync(() => heading.focus());
      await frames();
      if (host.inert || document.activeElement !== heading) throw new Error("Keyboard opener did not reveal compact actions");
      const before = buttons.map(rect);
      const subtaskBefore = rect(toolbar);
      const label = (button.getAttribute("aria-describedby") ?? "").split(/\s+/)
        .map(id => document.getElementById(id)).find(node => node?.getAttribute("role") === "tooltip");
      if (!label) throw new Error("Compact action has no associated tooltip: " + button.dataset.floatingAction);
      flushSync(() => button.focus());
      await until(() => label.dataset.open === "true" && getComputedStyle(label).visibility === "visible"
        && Number(getComputedStyle(label).opacity) >= 0.99, "Compact tooltip did not open: " + button.dataset.floatingAction);
      await frames();
      const bounds = rect(surface);
      observations.push({
        action: button.dataset.floatingAction, before, after: buttons.map(rect), bounds,
        labelVisible: label.getBoundingClientRect().width > 0 && label.getBoundingClientRect().height > 0,
        label: label.textContent, expectedLabel: button.getAttribute("aria-label"),
        tooltip: rect(label),
        openTooltips: host.querySelectorAll('[role="tooltip"][data-open="true"]').length,
        selected: buttons.indexOf(button), focusIsSelected: document.activeElement === button,
        subtaskBefore, subtaskAfter: rect(toolbar), taskId: surface.dataset.floatingLiveTaskId,
      });
    }
    flushSync(() => (document.activeElement as HTMLElement)?.blur());
    await frames();
    const node = document.createElement('script');
    node.id = 'floating-timer-compact-focus-contract';
    node.type = 'application/json';
    node.textContent = JSON.stringify({ beforeInert, afterInert: host.inert, radius: getComputedStyle(surface).borderRadius,
      actions: buttons.map(button => button.dataset.floatingAction), disabledActions, observations });
    document.body.append(node);
    document.documentElement.dataset.floatingTimerCompactFocusReady = 'true';
  };
  void runCompactFocus().catch((error: unknown) => {
    document.documentElement.dataset.floatingTimerFixtureError = error instanceof Error ? error.message : String(error);
  });
}
} else {
  const observe = () => ({
    expanded: renderedTimer.dataset.floatingExpanded,
    liveState: renderedTimer.dataset.floatingLiveState,
    collapseButtons: renderedTimer.querySelectorAll('[data-floating-fallback-action="collapse"]').length,
    headings: renderedTimer.querySelectorAll(".floating-timer-foundation__heading").length,
  });
  const before = observe();
  const collapse = renderedTimer.querySelector<HTMLButtonElement>('[data-floating-fallback-action="collapse"]');
  if (!collapse || collapse.disabled) throw new Error("Idle expanded Timer has no usable collapse control");
  flushSync(() => collapse.click());
  const after = observe();
  const node = document.createElement("script");
  node.id = "floating-timer-idle-recovery-contract";
  node.type = "application/json";
  node.textContent = JSON.stringify({ before, after });
  document.body.append(node);
  document.documentElement.dataset.floatingTimerIdleRecoveryReady = "true";
}
