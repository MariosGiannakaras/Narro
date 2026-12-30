import { runNativeHandoffRegression } from "./nativeHandoffRegression";
import { runHistoryUndoRegression } from "./historyUndoRegression";
import { ShortSessionNotice } from "./ShortSessionNotice";
import { createRoot } from "react-dom/client";
import { SearchPalette } from "./SearchPalette";
import { SettingsWorkspaceView } from "./SettingsWorkspaceView";
import { ThemeRuntimeProvider, useThemeRuntime } from "./ThemeRuntime";
import { flushSync } from "react-dom";
import { useState } from "react";
import { FloatingTimerFoundation } from "./FloatingTimerFoundation";
import { FocusPanel } from "./FocusPanel";
import { FocusLiveSubtasks } from "./FocusLiveSubtasks";
import { FocusLiveMetrics } from "./FocusLiveMetrics";
import { TaskScheduleDialog } from "./TaskScheduleDialog";
import { CalendarView } from "./CalendarView";
import { MatrixView } from "./MatrixView";
import type { MatrixChoice, MatrixSnapshot } from "./matrixApi";
import { RoutinesPanel } from "./RoutinesPanel";
import type { TaskRoutine } from "./taskScheduleApi";
import { ListBoard } from "./ListBoard";
import { ArchivedListsPanel } from "./ArchivedListsPanel";
import type { ArchivedListSummary } from "./listSettingsApi";
import { AppShell } from "./AppShell";
import { BUILTIN_LIST_ICONS } from "./BuiltinListIcon";
import { createListFromEditor, updateListFromEditor, duplicateListFromHome } from "./listEditorApi";
import { archiveListFromSettings, undoListArchive, restoreListFromSettings, permanentlyDeleteListFromSettings } from "./listSettingsApi";
import { emitBoardInvalidated } from "./boardInvalidation";
import type { BoardSubtask, ListBoardRequestTarget, ListBoardTask, ListBoardSnapshot } from "./listBoardApi";
import type { TimerSessionPayload } from "./timerSessionApi";

// Render production components and call production APIs; replace only native
// IPC/storage. Assertions cover observable results and adverse response order.
export async function runM7IntegrationRegression(container: HTMLElement) {
  const nativeHandoff = await runNativeHandoffRegression(container);
  const historyUndo = await runHistoryUndoRegression(container);
  const assert = (value: unknown, text: string) => { if (!value) throw new Error("M7 projection: " + text); };
  const wait = () => new Promise<void>(resolve => setTimeout(resolve, 25));
  // Exercise the same compact notice surface without waiting on a real five-second timer.
  const receiptRoot = createRoot(container);
  const receipt = { sessionId: "91111111-1111-4111-8111-111111111111", kind: "work" as const, durationSeconds: 35, remainingMs: 5000, deadline: performance.now() + 5000 };
  const undoCalls: string[] = [];
  const undo = async (item: typeof receipt | { sessionId: string }) => { undoCalls.push(item.sessionId); };
  flushSync(() => receiptRoot.render(<ShortSessionNotice compact state={{ notice: receipt, pending: null, feedback: null, undo }} />));
  const undoButton = container.querySelector<HTMLButtonElement>('[data-short-session-id] button')!;
  assert(undoButton.getAttribute("aria-label") === "Undo 35 second work session", "short session exact action label");
  undoButton.click();
  assert(undoCalls.length === 1 && undoCalls[0] === receipt.sessionId, "short Undo must address the exact receipt");
  flushSync(() => receiptRoot.render(<ShortSessionNotice compact state={{ notice: receipt, pending: receipt.sessionId, feedback: null, undo }} />));
  const busyUndo = container.querySelector<HTMLButtonElement>('[data-short-session-id] button')!;
  assert(busyUndo.disabled, "pending short Undo must disable repeated action");
  busyUndo.click();
  assert(undoCalls.length === 1, "disabled Undo sent another action");
  flushSync(() => receiptRoot.render(<ShortSessionNotice state={{ notice: null, pending: null, feedback: null, undo }} />));
  assert(container.querySelector("[data-short-session-id]") === null, "expired receipt remained actionable");
  flushSync(() => receiptRoot.unmount());
  const id = "21111111-1111-4111-8111-111111111111";
  let lists: Array<{ id: string; title: string; color?: string | null; iconAsset?: string | null; iconId?: string | null }> = [{ id, title: "Original" }];
  const tasks: ListBoardTask[] = Array.from({ length: 12 }, (_, index) => ({
    id: `31111111-1111-4111-8111-${String(index + 1).padStart(12, "0")}`,
    listId: id, listTitle: "Original", listColor: null, title: index === 11
      ? "M7 PR233 CI948 LongUnbrokenTitleForNarrowMetricAndQueuedBadgeValidation1234567890"
      : `Queue task ${index + 1} with long readable title`,
    estSeconds: null, timeTakenSeconds: "0", subtaskTotalCount: 0, subtaskCompletedCount: 0,
    scheduledLocalDate: null, scheduledLocalTime: null, isOverdue: false, completedAt: null,
    updatedAt: "2026-10-06T09:00:00Z",
  }));
  const timer: TimerSessionPayload = { revision: 1, awaitingResume: false, change: null,
    runtime: { open_session_id: null, timer: { state: "idle", task_id: null,
      mode: null, work_elapsed_ms: 0, total_break_ms: 0, countdown_remaining_ms: null,
      overtime_ms: 0, break_kind: null, break_remaining_ms: null, break_planned_ms: null } } };

  const scopeListId = "41111111-1111-4111-8111-111111111111";
  const otherListId = "41111111-1111-4111-8111-222222222222";
  const scopedLiveTask: ListBoardTask = {
    ...tasks[0], id: "51111111-1111-4111-8111-111111111111",
    listId: scopeListId, listTitle: "Scoped", title: "Scoped live task", timeTakenSeconds: "12",
  };
  const scopedNextTask: ListBoardTask = {
    ...tasks[1], id: "51111111-1111-4111-8111-111111111112",
    listId: scopeListId, listTitle: "Scoped", title: "Scoped next task",
  };
  const globalOldTask: ListBoardTask = {
    ...tasks[2], id: "51111111-1111-4111-8111-999999999999",
    listId: otherListId, listTitle: "Other", title: "Global old task",
  };
  let scopeScenario = false;
  let scopeCompleted = false;
  let scopeBoardReads: Array<string | null> = [];
  let scopeTimer: TimerSessionPayload = {
    revision: 50,
    awaitingResume: false,
    change: null,
    runtime: {
      open_session_id: "scope-session",
      timer: {
        state: "running",
        task_id: scopedLiveTask.id,
        mode: { kind: "count_up" },
        work_elapsed_ms: 12_000,
        total_break_ms: 0,
        countdown_remaining_ms: null,
        overtime_ms: 0,
        break_kind: null,
        break_remaining_ms: null, break_planned_ms: null,
      },
    },
  };
  const scopeBoard = (target: ListBoardRequestTarget): ListBoardSnapshot => {
    const listScoped = target.kind === "list";
    const todayTasks = scopeCompleted
      ? (listScoped ? [scopedNextTask] : [globalOldTask, scopedNextTask])
      : (listScoped ? [scopedLiveTask, scopedNextTask] : [globalOldTask, scopedLiveTask, scopedNextTask]);
    return {
      target: listScoped
        ? { kind: "list", id: target.id, title: "Scoped", color: null }
        : { kind: "all_lists", id: null, title: "All Lists", color: null },
      displayTimezone: "Europe/Athens",
      backlog: { tasks: [], count: 0, aggregateEstSeconds: 0 },
      thisWeek: { tasks: [], count: 0, aggregateEstSeconds: 0 },
      today: { tasks: todayTasks, count: todayTasks.length, aggregateEstSeconds: 0 },
      done: {
        tasks: scopeCompleted ? [{ ...scopedLiveTask, completedAt: "2026-10-06T09:00:00Z" }] : [],
        count: scopeCompleted ? 1 : 0,
        aggregateEstSeconds: 0,
      },
      todayCompletionCount: scopeCompleted ? 1 : 0,
      thisWeekCompletionCount: 0,
      doneMonthCompletionCount: scopeCompleted ? 1 : 0,
    };
  };

  let boardTasks = [...tasks];
  let boardDoneTasks: ListBoardTask[] = [];
  const taskLanes = new Map<string, "backlog" | "thisWeek" | "today">();
  const laneTasks = (lane: "backlog" | "thisWeek" | "today") => boardTasks.filter(task => (taskLanes.get(task.id) ?? "today") === lane);
  const laneSnapshot = (lane: "backlog" | "thisWeek" | "today") => ({tasks: laneTasks(lane), count: laneTasks(lane).length, aggregateEstSeconds: 0});
  const board = (target: { kind: string; id?: string }): ListBoardSnapshot => ({
    target: target.kind === "list" ? { kind: "list", id: target.id!, title: "Original", color: null }
      : { kind: "all_lists", id: null, title: "All Lists", color: null },
    displayTimezone: "Europe/Athens",
    displayToday: "2026-10-06",
    orderVersion: boardTasks.map((task, index) => [task.id, "today", index, task.updatedAt ?? ""]),
    backlog: laneSnapshot("backlog"), thisWeek: laneSnapshot("thisWeek"), today: laneSnapshot("today"),
    done: { tasks: boardDoneTasks, count: boardDoneTasks.length, aggregateEstSeconds: 0 }, todayCompletionCount: 0, thisWeekCompletionCount: 0, doneMonthCompletionCount: boardDoneTasks.length,
  });
  const titleDraftSlots = new Map<string, { revision: string | null; draft: { base: string; text: string } | null }>();
  let titleDraftRevision = 0;
  const callbacks = new Map<number, (value: unknown) => void>();
  let archiveRestoreCalls = 0, archiveDeleteCalls = 0;
  const listeners = new Map<number, { event: string; handler: number }>();
  let callbackId = 0, homeReads = 0, emissions = 0, mutationFailure = false, deliveryFailure = false;
  let deferHome = false, deferFocusBoardReads = false, deleteFailure = false, deleteCalls = 0;
  const focusBoardReadWaiters: Array<(value: ListBoardSnapshot) => void> = [];
  const focusBoardReadRejecters: Array<(failure: unknown) => void> = [];
  const homeWaiters: Array<(value: unknown) => void> = [];
  let deferredDelete: (() => void) | undefined;
  const dragCalls: Array<Record<string, unknown>> = [];
  const createCalls: Array<Record<string, unknown>> = [];
  const quickClearCalls: Array<Record<string, unknown>> = [];
  const scheduleSaveCalls: Array<Record<string, unknown>> = [];
  let routines: TaskRoutine[] = [];
  let routineReadFailure = false;
  const routineCalls: Array<Record<string, unknown>> = [];
  let priorities: MatrixSnapshot = { rows: [], version: "m1", undo: null };
  const matrixWrites: MatrixChoice[][] = [];
  const ownedSubtasks: BoardSubtask[] = [];
  let subtaskCalls = 0, subtaskFail = false, subtaskRefreshFail = false;
  let releaseSubtask: (() => void) | undefined;
  let deferSubtaskReads = false;
  const subtaskReadWaiters: Array<{ resolve: (value: unknown) => void; reject: (failure: unknown) => void; payload: unknown }> = [];
  const native = window as unknown as {
    __TAURI_INTERNALS__: { transformCallback: (callback: (value: unknown) => void) => number;
      invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (event: string, id: number) => void };
  };
  native.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, listener) => { listeners.delete(listener); } };
  native.__TAURI_INTERNALS__ = {
    transformCallback(callback) { callbacks.set(++callbackId, callback); return callbackId; },
    async invoke(command, args = {}) {
      if (command === "plugin:event|listen") {
        const handler = Number(args.handler); listeners.set(handler, { event: String(args.event), handler }); return handler;
      }
      if (command === "plugin:event|emit") {
        emissions++;
        if (deliveryFailure) throw new Error("secondary notification failed");
        for (const listener of [...listeners.values()]) if (listener.event === args.event) {
          callbacks.get(listener.handler)!({ event: listener.event, id: listener.handler, payload: null });
        }
        return;
      }
      if (command.startsWith("plugin:event|")) return;
      if (command === "get_history_undo") return null;
      if (command === "get_task_time_history") {
        const task = boardTasks.find(row => row.id === args.taskId) ?? tasks.find(row => row.id === args.taskId);
        if (!task) throw new Error("Missing history task in mounted regression");
        return { taskId: task.id, timeTakenSeconds: task.timeTakenSeconds, sessions: [], adjustments: [] };
      }
      if (command === "get_home_snapshot") {
        homeReads++;
        if (deferHome) return new Promise(resolve => homeWaiters.push(resolve));
        if (scopeScenario) return {
          lists: [{ id: scopeListId, title: "Scoped" }, { id: otherListId, title: "Other" }],
          pendingCount: scopeBoard({ kind: "all" }).today.count,
          aggregateEstSeconds: 0,
        };
        return { lists: [...lists], pendingCount: boardTasks.length, aggregateEstSeconds: 0 };
      }
      if (command === "get_metric_draft" || command === "replace_metric_draft") {
        const task = boardTasks.find(task => task.id === args.taskId && task.listId === args.listId);
        if (!task) throw new Error("stale metric task");
        const key = JSON.stringify([args.taskId, "metric", args.metric]);
        const slot = titleDraftSlots.get(key) ?? { revision: null, draft: null };
        if (command === "get_metric_draft") {
          const value = args.metric === "estimate" ? task.estSeconds : task.timeTakenSeconds;
          const seconds = value === null ? null : BigInt(value);
          const savedTitle = seconds === null ? "" : `${seconds / 3600n}:${String((seconds % 3600n) / 60n).padStart(2, "0")}:${String(seconds % 60n).padStart(2, "0")}`;
          return { taskId: task.id, listId: task.listId, metric: args.metric, savedTitle, slot };
        }
        if (slot.revision !== args.expectedRevision) throw new Error("stale metric revision");
        const next = { revision: String(++titleDraftRevision), draft: args.draft as { base: string; text: string } | null };
        titleDraftSlots.set(key, next);
        return next;
      }
      if (command === "get_title_draft") {
        const task = boardTasks.find(task => task.id === args.taskId && task.listId === args.listId);
        if (!task) throw new Error("stale title task");
        return { taskId: task.id, listId: task.listId, savedTitle: task.title,
          slot: titleDraftSlots.get(task.id) ?? { revision: null, draft: null } };
      }
      if (command === "replace_title_draft") {
        const task = boardTasks.find(task => task.id === args.taskId);
        if (!task) throw new Error("stale title task");
        const current = titleDraftSlots.get(task.id);
        if ((current?.revision ?? null) !== args.expectedRevision) throw new Error("TITLE_DRAFT_STALE");
        const next = { revision: String(++titleDraftRevision), draft: args.draft as { base: string; text: string } | null };
        titleDraftSlots.set(task.id, next);
        return next;
      }
      if (command === "update_list_board_task_title") {
        const task = boardTasks.find(task => task.id === args.taskId && task.listId === args.listId);
        const slot = task && titleDraftSlots.get(task.id);
        if (!task || !slot || slot.revision !== args.draftRevision || slot.draft?.base !== task.title
          || args.expectedTitle !== task.title || slot.draft?.text.trim() !== args.title) throw new Error("TASK_EDIT_STALE");
        boardTasks = boardTasks.map(item => item.id === task.id ? { ...item, title: String(args.title) } : item);
        titleDraftSlots.set(task.id, { revision: String(++titleDraftRevision), draft: null });
        return;
      }
      if (command === "get_preference_settings") return {
        general: { hideTaskTimes: false },
        focus: { scrollingTitle: false },
        celebration: { showSuccessScreen: scopeScenario },
      };
      if (command === "get_archived_lists_for_settings") return { lists: [], doneTasks: [], filterLists: [] };
      if (command === "get_list_board_snapshot") {
        if (subtaskRefreshFail) throw new Error("controlled committed subtask refresh failure");
        if (deferFocusBoardReads) return new Promise((resolve, reject) => {
          focusBoardReadWaiters.push(resolve as (value: ListBoardSnapshot) => void);
          focusBoardReadRejecters.push(reject);
        });
        if (scopeScenario) {
          const requested = args.listId
            ? { kind: "list", id: String(args.listId) } as ListBoardRequestTarget
            : { kind: "all" } as ListBoardRequestTarget;
          scopeBoardReads.push(requested.kind === "list" ? requested.id : null);
          return scopeBoard(requested);
        }
        return board(args.listId ? { kind: "list", id: String(args.listId) } : { kind: "all" });
      }
      if (command === "timer_session_snapshot") return scopeScenario ? scopeTimer : timer;
      if (command === "timer_resume" && scopeScenario) {
        scopeTimer = {
          ...scopeTimer,
          revision: scopeTimer.revision + 1,
          change: null,
          runtime: {
            ...scopeTimer.runtime,
            timer: { ...scopeTimer.runtime.timer, state: "running" },
          },
        };
        return scopeTimer;
      }
      if (command === "timer_extend" && scopeScenario) {
        scopeTimer = {
          ...scopeTimer,
          revision: scopeTimer.revision + 1,
          change: null,
          runtime: {
            ...scopeTimer.runtime,
            timer: {
              ...scopeTimer.runtime.timer,
              state: "overtime_running",
              countdown_remaining_ms: null,
              overtime_ms: 0,
            },
          },
        };
        return scopeTimer;
      }
      if (command === "timer_complete_task" && scopeScenario) {
        scopeCompleted = true;
        scopeTimer = {
          revision: scopeTimer.revision + 1,
          awaitingResume: false,
          change: { type: "task_completed", task_id: scopedLiveTask.id, closed_session_id: "scope-session" },
          runtime: {
            open_session_id: null,
            timer: {
              state: "idle", task_id: null, mode: null, work_elapsed_ms: 0, total_break_ms: 0,
              countdown_remaining_ms: null, overtime_ms: 0, break_kind: null, break_remaining_ms: null, break_planned_ms: null,
            },
          },
        };
        return scopeTimer;
      }
      if (command === "move_list_board_task" || command === "reorder_list_board_task") {
        dragCalls.push({command, ...args});
        const task = boardTasks.find(task => task.id === args.taskId)!;
        assert(task && args.listId === id && task.scheduledLocalDate === null, "invalid drag mutation");
        const lane = String(args.targetLane ?? args.sourceLane).replace("this_week", "thisWeek") as "backlog" | "thisWeek" | "today";
        taskLanes.set(task.id, lane);
        boardTasks = boardTasks.filter(other => other.id !== task.id);
        const before = args.beforeTaskId ? boardTasks.findIndex(other => other.id === args.beforeTaskId) : -1;
        boardTasks.splice(before < 0 ? boardTasks.length : before, 0, task);
        return;
      }
      if (command === "resolve_list_board_schedule_shortcut") return { kind: "date_only", local_date: "2026-10-06" };
      if (command === "get_calendar") return { blocks: [], lists, version: "v1" };
      if (command === "get_matrix") return priorities;
      if (command === "apply_matrix") {
        assert(args.version === priorities.version, "D22 stale Matrix apply");
        matrixWrites.push(args.choices as MatrixChoice[]);
        priorities = { ...priorities, version: "m2", undo: "undo-m2" };
        return priorities;
      }
      if (command === "list_calendar_overlays") return [];
      if (command === "get_habits") return { today: "2026-10-06", lists, habits: [], periods: [] };
      if (command === "list_task_routines") {
        if (routineReadFailure) throw new Error("routine refresh unavailable");
        return routines;
      }
      if (command === "control_task_routine" || command === "remove_list_board_task_recurrence") {
        routineCalls.push(args);
        if (command === "control_task_routine") routineReadFailure = true;
        else routines = [];
        return;
      }
      if (command === "save_list_board_task_recurrence") {
        const key = JSON.stringify([args.taskId, "schedule", "recurrence"]);
        const slot = titleDraftSlots.get(key);
        assert(slot?.revision === args.draftRevision && slot?.draft
          && JSON.stringify(JSON.parse(slot.draft.text).intent.recurrence) === JSON.stringify(args.recurrence),
          "D20.1 save bypassed shared repeat intent");
        titleDraftSlots.set(key, { revision: String(++titleDraftRevision), draft: null });
        routineCalls.push(args);
        return { materializationWarning: null };
      }
      if (command === "get_schedule_draft" || command === "replace_schedule_draft") {
        const task = boardTasks.find(task => task.id === args.taskId && task.listId === args.listId);
        if (!task) throw new Error("stale schedule draft task");
        const field = String(args.scheduleField);
        const key = JSON.stringify([args.taskId, "schedule", field]);
        const slot = titleDraftSlots.get(key) ?? { revision: null, draft: null };
        if (command === "get_schedule_draft") {
          const schedule = task.scheduledLocalDate ? task.scheduledLocalTime
            ? { kind: "local_datetime", local_date: task.scheduledLocalDate, local_time: task.scheduledLocalTime, timezone: "Europe/Athens" }
            : { kind: "date_only", local_date: task.scheduledLocalDate } : { kind: "none" };
          const rule = routines.find(row => row.taskId === args.taskId)?.recurrence;
          const base = field === "schedule" ? { schedule, reminders: [], autoMoveDoDate: task.autoMoveDoDate ?? true, deadline: task.deadline ?? { kind: "none" }, parentTaskId: task.recurrenceParentTaskId ?? null }
            : { ruleId: rule?.id ?? null, updatedAt: rule?.updatedAt ?? null };
          return { taskId: task.id, listId: task.listId, scheduleField: field, savedTitle: JSON.stringify(base), slot };
        }
        if (slot.revision !== args.expectedRevision) throw new Error("stale schedule draft revision");
        const next = { revision: String(++titleDraftRevision), draft: args.draft as { base: string; text: string } | null };
        titleDraftSlots.set(key, next);
        return next;
      }
      if (command === "preview_board_task_dates") {
        const start = args.schedule as { local_date?: string };
        const end = args.deadline as { local_date?: string };
        return Boolean(start.local_date && end.local_date && start.local_date > end.local_date);
      }
      if (command === "update_list_board_task_schedule") {
        const details = args.details as { movement: { enabled: boolean; expected: boolean };
          deadline: NonNullable<ListBoardTask["deadline"]>; expectedDeadline: NonNullable<ListBoardTask["deadline"]> };
        assert(details.expectedDeadline.kind === "none" && details.movement.expected, "D19 stale schedule baseline");
        scheduleSaveCalls.push(args);
        const task = boardTasks.find(task => task.id === args.taskId && task.listId === args.listId);
        assert(task && (args.expectedSchedule as { local_date?: string }).local_date === task.scheduledLocalDate,
          "inline schedule save lost expected date and task identity");
        const schedule = args.schedule as { kind: string; local_date?: string; local_time?: string };
        const key = JSON.stringify([args.taskId, "schedule", "schedule"]);
        const slot = titleDraftSlots.get(key);
        assert(slot?.revision === args.draftRevision && slot?.draft
          && JSON.stringify(JSON.parse(slot.draft.text).intent) === JSON.stringify({ kind: "schedule", schedule, details }),
          "schedule save did not consume exact staged intent and revision");
        titleDraftSlots.set(key, { revision: String(++titleDraftRevision), draft: null });
        boardTasks = boardTasks.map(item => item.id === args.taskId
          ? { ...item, autoMoveDoDate: details.movement.enabled, deadline: details.deadline, scheduledLocalDate: schedule.kind === "none" ? null : schedule.local_date ?? null,
              scheduledLocalTime: schedule.local_time ?? null } : item);
        return;
      }
      if (command === "get_list_board_task_schedule_editor") {
        const task = boardTasks.find(task => task.id === args.taskId)!;
        assert(task && task.listId === args.listId && task.scheduledLocalDate, "invalid quick-clear editor identity");
        return { taskId: task.id, listId: task.listId, updatedAt: task.updatedAt,
          autoMoveDoDate: task.autoMoveDoDate ?? true, deadline: task.deadline ?? { kind: "none" },
          schedule: { kind: "date_only", local_date: task.scheduledLocalDate },
          recurrenceParentTaskId: task.recurrenceParentTaskId ?? null,
          recurrence: routines.find(row => row.taskId === args.taskId)?.recurrence ?? null,
          deleteExistingEligibleCount: 0, protectedExistingCount: 0 };
      }
      if (command === "quick_clear_list_board_task_schedule") {
        const request = args.request as Record<string, unknown>;
        quickClearCalls.push(request);
        const task = boardTasks.find(task => task.id === request.taskId)!;
        assert(task && request.listId === task.listId && request.expectedUpdatedAt === task.updatedAt
          && request.expectedRecurrenceParentTaskId === (task.recurrenceParentTaskId ?? null)
          && (request.expectedSchedule as { local_date: string }).local_date === task.scheduledLocalDate
          && typeof request.fallbackDisplayTimezone === "string", "quick clear lost authoritative CAS/timezone arguments");
        boardTasks = boardTasks.map(other => other.id === task.id
          ? { ...other, scheduledLocalDate: null, scheduledLocalTime: null, updatedAt: "2026-10-06T09:01:00Z" } : other);
        return;
      }
      if (command === "get_subtask_title_draft" || command === "replace_subtask_title_draft") {
        const task = [...boardTasks, ...tasks].find(task => task.id === args.taskId && task.listId === args.listId);
        assert(task, "subtask draft lost task/list identity");
        const child = args.subtaskId === null ? null : ownedSubtasks.find(child => child.id === args.subtaskId && child.taskId === args.taskId);
        assert(args.subtaskId === null || child, "subtask draft lost exact child identity");
        const key = JSON.stringify([args.taskId, args.subtaskId]);
        const slot = titleDraftSlots.get(key) ?? { revision: null, draft: null };
        if (command === "get_subtask_title_draft") return { taskId: args.taskId, listId: args.listId,
          subtaskId: args.subtaskId, savedTitle: child?.title ?? "", slot };
        assert(slot.revision === args.expectedRevision, "subtask draft stale revision");
        const next = { revision: String(++titleDraftRevision), draft: args.draft as { base: string; text: string } | null };
        titleDraftSlots.set(key, next);
        return next;
      }
      if (command === "get_list_board_task_subtasks") {
        const payload = { taskId: args.taskId, listId: args.listId, mutable: true,
          subtasks: ownedSubtasks.filter(child => child.taskId === args.taskId).map(child => ({ ...child })) };
        if (deferSubtaskReads) return new Promise((resolve, reject) => subtaskReadWaiters.push({ resolve, reject, payload }));
        return payload;
      }
      if (command === "create_list_board_subtask") {
        subtaskCalls++;
        const draftKey = JSON.stringify([args.taskId, null]);
        const slot = titleDraftSlots.get(draftKey);
        assert(slot?.revision === args.draftRevision && slot?.draft?.base === "" && slot?.draft?.text.trim() === args.title, "subtask create did not consume exact draft");
        assert(args.taskId === tasks[0].id && args.listId === id, "subtask create lost parent identity");
        if (subtaskFail) throw new Error("controlled uncommitted subtask failure");
        return new Promise<BoardSubtask>(resolve => {
          releaseSubtask = () => {
            const child: BoardSubtask = { id: `child-${subtaskCalls}`, taskId: String(args.taskId),
              title: String(args.title), sortRank: ownedSubtasks.length, completedAt: null, updatedAt: "2026-10-16T00:00:00Z" };
            ownedSubtasks.push(child);
            titleDraftSlots.set(draftKey, { revision: String(++titleDraftRevision), draft: null });
            boardTasks = boardTasks.map(task => task.id === child.taskId
              ? { ...task, subtaskTotalCount: ownedSubtasks.length, subtaskCompletedCount: ownedSubtasks.filter(child => child.completedAt !== null).length } : task);
            resolve(child);
          };
        });
      }
      if (command === "get_tag_catalog") return [
        { id: "shared", name: "Δρόμος", color: "#456789", emoji: "" },
      ];
      if (command === "create_list_board_task") {
        createCalls.push({ ...args });
        const created = {
          ...tasks[0],
          id: `61111111-1111-4111-8111-${String(createCalls.length).padStart(12, "0")}`,
          title: String(args.title),
          estSeconds: args.estSeconds as number | null,
        };
        taskLanes.set(created.id, String(args.lane).replace("this_week", "thisWeek") as "backlog" | "thisWeek" | "today");
        if (args.insertAtTop) boardTasks.unshift(created);
        else boardTasks.push(created);
        return created.id;
      }
      if (command === "permanently_delete_list_board_task") {
        deleteCalls++;
        if (deleteFailure) throw new Error("controlled delete failure");
        return new Promise<void>(resolve => {
          deferredDelete = () => {
            boardTasks = boardTasks.filter(task => task.id !== args.taskId); resolve();
          };
        });
      }
      if (/^(create_list_from_editor|update_list_from_editor|duplicate_list_from_home|archive_list_from_settings|undo_list_archive|restore_list_from_settings|permanently_delete_list_from_settings)$/.test(command)) {
        if (command === "restore_list_from_settings") archiveRestoreCalls++;
        if (command === "permanently_delete_list_from_settings") archiveDeleteCalls++;
        if (mutationFailure) throw new Error("controlled persistence failure");
        if (command === "create_list_from_editor") lists.push({ id: "new", title: "New" });
        if (command === "update_list_from_editor") lists = lists.map(list => list.id === args.listId ? { ...list, title: "Renamed" } : list);
        if (command === "duplicate_list_from_home") lists.push({ id: "copy", title: "Independent copy" });
        if (command === "archive_list_from_settings" || command === "permanently_delete_list_from_settings") lists = lists.filter(list => list.id !== args.listId);
        if (command === "archive_list_from_settings") return "2026-12-29T10:00:00Z";
        if (command === "undo_list_archive") {
          if (args.archivedAt !== "2026-12-29T10:00:00Z") throw new Error("stale archive");
          lists.unshift({ id: String(args.listId), title: "Original" });
        }
        if (command === "restore_list_from_settings") lists.push({ id: String(args.listId), title: "Restored" });
        return;
      }
      throw new Error("Unexpected native command: " + command);
    },
  };
  const root = createRoot(container);
  // Exercise the real production shell CSS, rather than the separately bounded
  // screenshot fixture. Tall content must scroll inside Main and keep its nav.
  const shellHost = document.createElement("div");
  shellHost.style.cssText = "position:fixed;inset:0;z-index:10000";
  document.body.append(shellHost);
  const shellRoot = createRoot(shellHost);
  try {
    flushSync(() => shellRoot.render(<AppShell fixtureMode homeContent={
      <div style={{ height: 1800 }}>Long owned planning/report content</div>
    } />));
    const shell = shellHost.querySelector<HTMLElement>(".app-shell")!;
    shell.classList.remove("app-shell--fixture");
    await wait();
    const main = shell.querySelector<HTMLElement>(".app-shell__content")!;
    const nav = shell.querySelector<HTMLElement>(".app-shell__primary-nav")!;
    assert(shell.getBoundingClientRect().bottom <= innerHeight + 1
      && nav.getBoundingClientRect().bottom <= innerHeight + 1,
    "production shell expands beyond the Windows viewport and hides navigation");
    assert(main.scrollHeight > main.clientHeight && main.clientHeight > 0,
      "long content must retain an internal scroll owner");
    main.scrollTop = 120;
    assert(main.scrollTop === 120, "Main scrolling was disabled instead of contained");
    assert(getComputedStyle(main).scrollbarWidth === "none",
      "Main exposes native scrollbar chrome");
  } finally {
    flushSync(() => shellRoot.unmount());
    shellHost.remove();
  }
  const renderFocus = (refreshKey = 0, presentationActive = true) => flushSync(() => root.render(
    <FocusPanel refreshKey={refreshKey} presentationActive={presentationActive}
      sharedTimerProjection={{ payload: timer, settled: true }} />));
  const selector = () => container.querySelector<HTMLButtonElement>('[data-focus-list-selector="true"]')!;
  const selectedValue = () => selector().dataset.focusSelectedTarget;
  const options = () => {
    flushSync(() => selector().click());
    const names = Array.from(container.querySelectorAll<HTMLElement>('[data-focus-list-option] .board-list-picker__option-title'),
      option => option.textContent);
    flushSync(() => selector().click());
    return names;
  };
  const chooseList = (listId: string) => {
    flushSync(() => selector().click());
    const option = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-focus-list-option]'))
      .find(candidate => candidate.dataset.focusListOption === listId);
    if (!option) throw new Error(`Focus list option ${listId} unavailable`);
    flushSync(() => option.click());
  };
  // Native PA03: autofocus exposed the title but left Add/Cancel below the
  // compact Panel queue. Exercise the production form at its real700px height.
  const originalBoardTasks = boardTasks;
  const originalTimerRuntime = timer.runtime;
  const originalScroll = { x: window.scrollX, y: window.scrollY };
  boardTasks = tasks.slice(0, 3);
  timer.runtime = { ...timer.runtime, open_session_id: "add-geometry-session",
    timer: { ...timer.runtime.timer, state: "paused", task_id: tasks[0].id,
      mode: { kind: "est_countdown", est_ms: 120_000 }, work_elapsed_ms: 126_000,
      countdown_remaining_ms: -6_000, overtime_ms: 6_000 } };
  renderFocus(); await wait(); await wait();
  const addPanel = container.querySelector<HTMLElement>(".focus-panel")!;
  const originalPanelHeight = addPanel.style.height;
  const originalPanelMinHeight = addPanel.style.minHeight;
  addPanel.style.height = "700px";
  addPanel.style.minHeight = "700px";
  const addQueue = addPanel.querySelector<HTMLElement>(".focus-panel__queue")!;
  const addTrigger = addPanel.querySelector<HTMLButtonElement>('[data-focus-add-task="open"]')!;
  flushSync(() => addTrigger.click());
  await wait();
  const editor = addPanel.querySelector<HTMLFormElement>('[data-focus-add-task="editor"]')!;
  const editorBounds = editor.getBoundingClientRect();
  const queueBounds = addQueue.getBoundingClientRect();
  assert(editorBounds.top >= queueBounds.top - 1 && editorBounds.bottom <= queueBounds.bottom + 1,
    "Focus Add Task complete form must fit inside its visible queue after opening.");
  assert(document.activeElement === editor.querySelector('[data-focus-add-task-title="true"]'),
    "Revealing the whole Focus Add form must preserve title-input autofocus.");
  flushSync(() => editor.querySelector<HTMLButtonElement>('button[type="button"]')!.click());
  addPanel.style.height = originalPanelHeight;
  addPanel.style.minHeight = originalPanelMinHeight;
  addQueue.scrollTop = 0;
  boardTasks = originalBoardTasks;
  timer.runtime = originalTimerRuntime;
  flushSync(() => root.render(<div>Reset isolated Add geometry scenario</div>));
  window.scrollTo(originalScroll.x, originalScroll.y);
  renderFocus(); await wait(); await wait();
  assert(options().includes("Original"), "initial active catalog missing");
  // Q03: drive the REAL Focus list-picker React keyboard handlers while its
  // production component is mounted. Source-string assertions alone cannot
  // establish focus/ARIA behavior in an actual browser DOM.
  const keyboardOptionNodes = () => Array.from(
    container.querySelectorAll<HTMLButtonElement>('[data-focus-list-option]'));
  const keyOn = (element: HTMLElement, key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    flushSync(() => element.dispatchEvent(event));
    return event;
  };
  selector().focus();
  const initialKeyboardOpen = keyOn(selector(), "ArrowDown");
  await wait();
  assert(initialKeyboardOpen.defaultPrevented && selector().getAttribute("aria-expanded") === "true",
    "Q03 Focus list trigger ArrowDown must open its ARIA listbox");
  assert(container.querySelector('[role="listbox"][aria-label="Choose Focus list"]') !== null,
    "Q03 keyboard-opened Focus selector must expose labeled listbox");
  const keyboardOptions = keyboardOptionNodes();
  assert(keyboardOptions.length === 2 && keyboardOptions[0].dataset.focusListOption === "__all_lists__"
    && keyboardOptions[1].dataset.focusListOption === id,
    "Q03 keyboard options must preserve the real saved-list identities");
  assert(keyboardOptions[0].getAttribute("aria-selected") === "true"
    && keyboardOptions[1].getAttribute("aria-selected") === "false"
    && document.activeElement === keyboardOptions[0],
    "Q03 opening a listbox must focus its current accessible selection");
  assert(keyOn(keyboardOptions[0], "End").defaultPrevented
    && document.activeElement === keyboardOptions[1],
    "Q03 End must focus last option");
  assert(keyOn(keyboardOptions[1], "Home").defaultPrevented
    && document.activeElement === keyboardOptions[0],
    "Q03 Home must focus first option");
  assert(keyOn(keyboardOptions[0], "ArrowUp").defaultPrevented
    && document.activeElement === keyboardOptions[1],
    "Q03 ArrowUp must wrap from first to last option");
  assert(keyOn(keyboardOptions[1], "ArrowDown").defaultPrevented
    && document.activeElement === keyboardOptions[0],
    "Q03 ArrowDown must wrap from last to first option");
  assert(keyOn(keyboardOptions[0], "Escape").defaultPrevented, "Q03 Escape must be handled");
  await wait();
  assert(selector().getAttribute("aria-expanded") === "false"
    && !container.querySelector('[role="listbox"]') && document.activeElement === selector(),
    "Q03 Escape must dismiss the menu and restore focus to the trigger");

  // Tab dismisses without hijacking the browser's natural next-focus action.
  assert(keyOn(selector(), "ArrowUp").defaultPrevented, "Q03 ArrowUp must open a closed listbox");
  await wait();
  assert(container.querySelector('[role="listbox"]') !== null, "Q03 ArrowUp listbox failed to open");
  keyOn(keyboardOptionNodes()[0], "Tab");
  await wait();
  assert(selector().getAttribute("aria-expanded") === "false"
    && !container.querySelector('[role="listbox"]'), "Q03 Tab must dismiss the listbox");

  // Existing native button click activation should update the controlled
  // selection and its accessibility state without changing component styling.
  chooseList(id); await wait();
  assert(selectedValue() === id && selector().getAttribute("aria-expanded") === "false",
    "Q03 selected saved-list identity must commit and close popup");
  keyOn(selector(), "ArrowDown"); await wait();
  const selectedKeyboardOption = keyboardOptionNodes().find(button => button.dataset.focusListOption === id);
  assert(selectedKeyboardOption?.getAttribute("aria-selected") === "true"
    && document.activeElement === selectedKeyboardOption,
    "Q03 reopen must focus the newly selected saved list");
  keyOn(selectedKeyboardOption!, "Escape"); await wait();
  chooseList("__all_lists__"); await wait();
  assert(selectedValue() === "__all_lists__",
    "Q03 restoring All Lists should preserve existing Focus catalog semantics");
  const request = { title: "New", color: null, iconUpload: null };
  const operations = [
    () => createListFromEditor(request), () => updateListFromEditor("new", request),
    () => duplicateListFromHome(id), () => archiveListFromSettings("copy"),
    () => restoreListFromSettings("copy"), () => permanentlyDeleteListFromSettings("copy"),
  ];
  for (const operation of operations) {
    const before = emissions; await operation(); await wait();
    assert(emissions === before + 1, "committed list mutation did not emit exactly once");
    assert(options().filter(label => label !== "All Lists").join("|") === lists.map(list => list.title).join("|"), "committed catalog remained stale");
  }
  mutationFailure = true;
  const beforeFailure = emissions;
  let rejected = false; try { await createListFromEditor(request); } catch { rejected = true; }
  assert(rejected && emissions === beforeFailure, "failed persistence falsely invalidated/reported success");
  mutationFailure = false; deliveryFailure = true;
  await updateListFromEditor("new", request); // Commit must remain success if secondary broadcast fails.
  deliveryFailure = false;
  renderFocus(1, false); await wait(); renderFocus(2, true); await wait();
  assert(options().includes("Renamed"), "Focus entry did not reconcile missed hint");
  deferHome = true; await emitBoardInvalidated(); await emitBoardInvalidated();
  assert(homeWaiters.length === 2, "stale-response exercise did not produce two reads");
  const newest = { lists: [...lists, { id: "latest", title: "Latest catalog" }] };
  homeWaiters[1](newest); await wait(); homeWaiters[0]({ lists: [{ id, title: "Stale" }] }); await wait();
  assert(options().includes("Latest catalog") && !options().includes("Stale"), "older response overwrote committed catalog");
  deferHome = false;
  chooseList(id); await wait();
  const archivedAt = await archiveListFromSettings(id); await wait(); await wait();
  assert(selectedValue() === "__all_lists__" && !options().includes("Original"), "archived selected list did not recover to All");
  await undoListArchive(id, archivedAt); await wait(); await wait();
  assert(selectedValue() === "__all_lists__" && options().includes("Original"), "Undo must restore the catalog without switching Focus");
  await archiveListFromSettings(id); await wait(); await wait();
  await restoreListFromSettings(id); await wait();
  chooseList(id); await wait();
  await permanentlyDeleteListFromSettings(id); await wait(); await wait();
  assert(selectedValue() === "__all_lists__", "deleted selected list did not recover to All");
  const quietReads = homeReads; await wait(); await wait(); assert(homeReads === quietReads, "catalog polls without changes");

  const panel = container.querySelector<HTMLElement>('.focus-panel')!;
  const queue = container.querySelector<HTMLElement>('.focus-panel__queue')!;
  const header = container.querySelector<HTMLElement>('.focus-panel__topbar')!;
  const geometries = [];
  for (const zoom of [1, 1.25]) {
    panel.style.height = "700px"; panel.style.minHeight = "700px"; panel.style.zoom = String(zoom);
    queue.scrollTop = 0; await wait();
    const headerTop = header.getBoundingClientRect().top;
    assert(queue.scrollHeight > queue.clientHeight && queue.tabIndex === 0, "long queue has no accessible scroll region");
    queue.focus();
    assert(document.activeElement === queue, "queue cannot receive keyboard focus");
    queue.scrollTop = queue.scrollHeight; await wait();
    const articles = queue.querySelectorAll<HTMLElement>('article');
    const last = queue.querySelector<HTMLElement>('[data-focus-task-id="' + tasks[11].id + '"]')
      ?? articles[articles.length - 1];
    assert(last.getBoundingClientRect().bottom <= queue.getBoundingClientRect().bottom + 1, "last task/actions remain inaccessible");
    assert(header.getBoundingClientRect().top === headerTop, "scroll moved fixed header");
    const more = last.querySelector<HTMLButtonElement>('[data-focus-row-action="more"]')!;
    more.focus(); more.click(); await wait();
    const menuButtons = last.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    assert(menuButtons.length === 4, "last row menu controls missing");
    assert(
      Array.from(menuButtons, (button) => button.textContent?.trim()).join("|")
        === "Schedule|Change list|Duplicate|Delete",
      "last row menu order diverged from the Focus source grammar",
    );
    menuButtons[3].focus(); await wait();
    assert(menuButtons[3].getBoundingClientRect().bottom <= queue.getBoundingClientRect().bottom + 1,
      "last row menu action cannot be reached through focus scrolling");
    assert(header.getBoundingClientRect().top === headerTop, "menu navigation moved fixed header");
    more.click(); await wait();
    assert(queue.scrollWidth <= queue.clientWidth + 1 && getComputedStyle(queue).overflowY === "auto"
      && getComputedStyle(queue).overflowX === "hidden", "queue scroll/overflow bounds wrong "
      + JSON.stringify({ zoom, scrollWidth: queue.scrollWidth, clientWidth: queue.clientWidth, y: getComputedStyle(queue).overflowY,
        excess: Array.from(queue.querySelectorAll<HTMLElement>('*')).filter(node => node.getBoundingClientRect().right > queue.getBoundingClientRect().right + 1)
          .slice(0, 8).map(node => ({ tag: node.tagName, class: node.className, right: node.getBoundingClientRect().right, text: node.textContent?.slice(0, 40) })) }));
    geometries.push({ zoom, scrollHeight: queue.scrollHeight, clientHeight: queue.clientHeight, lastBottom: last.getBoundingClientRect().bottom });
  }
  panel.style.zoom = "1";
  // A disposed in-flight response must not become the next mount's catalog.
  deferHome = true; await emitBoardInvalidated();
  const disposedRead = homeWaiters[homeWaiters.length - 1];
  flushSync(() => root.render(<div>Disposed Focus</div>)); await wait();
  disposedRead({ lists: [{ id: "disposed", title: "Disposed" }] }); await wait(); deferHome = false;

  // A03: resolve newer board invalidation before delayed initial board read.
  deferFocusBoardReads = true;
  renderFocus(10); await wait(); await wait();
  assert(focusBoardReadWaiters.length === 1, "A03 initial Focus board request must be deferred");
  await emitBoardInvalidated(); await wait(); await wait();
  assert(focusBoardReadWaiters.length === 2, "A03 invalidation must request a second board");
  const staleFocusBoard = board({ kind: "all" });
  const arriving = {
    ...tasks[1], id: "71111111-1111-4111-8111-111111111111",
    title: "A03 fresher committed queue item",
  };
  const freshFocusBoard = {
    ...staleFocusBoard,
    today: { ...staleFocusBoard.today, count: staleFocusBoard.today.count + 1,
      tasks: [arriving, ...staleFocusBoard.today.tasks] },
  };
  focusBoardReadWaiters[1](freshFocusBoard); await wait(); await wait();
  assert(container.textContent?.includes(arriving.title), "A03 new board was not rendered");
  focusBoardReadWaiters[0](staleFocusBoard); await wait(); await wait();
  assert(container.textContent?.includes(arriving.title),
    "A03 stale initial board overwrote newer event snapshot");
  // Q05: a stale *rejection* from the first Focus read is just as unsafe as
  // a stale success. The newer event read must keep its task AND clear any old
  // error even if an earlier IPC completes exceptionally afterward.
  const staleFailureIndex = focusBoardReadWaiters.length;
  flushSync(() => root.render(<div>A03 remount for stale-error inversion</div>)); await wait();
  renderFocus(11); await wait(); await wait();
  assert(focusBoardReadWaiters.length === staleFailureIndex + 1,
    "Q05 initial Focus board request must be delayed for stale-error inversion");
  await emitBoardInvalidated(); await wait(); await wait();
  assert(focusBoardReadWaiters.length === staleFailureIndex + 2,
    "Q05 newer Focus board invalidation must read a fresh snapshot");
  focusBoardReadWaiters[staleFailureIndex + 1](freshFocusBoard); await wait(); await wait();
  assert(container.textContent?.includes(arriving.title),
    "Q05 newer Focus snapshot was not rendered before stale rejection");
  focusBoardReadRejecters[staleFailureIndex](new Error("Q05 stale initial IPC must be ignored"));
  await wait(); await wait();
  assert(container.textContent?.includes(arriving.title)
    && !container.textContent?.includes("Q05 stale initial IPC must be ignored"),
    "Q05 late initial read error replaced newer Focus data or exposed obsolete error");
  deferFocusBoardReads = false;
  flushSync(() => root.render(<div>A03 finished</div>)); await wait();

  // Finding36 regression: the queue/list target must outlive the Panel subtree,
  // and Floating Done/success must compute Next Task from that target rather
  // than the global All-list board.
  lists = [{ id, title: "Original" }];
  function FocusScopeOwner({ visible }: { visible: boolean }) {
    const [ownedTarget, setOwnedTarget] = useState<ListBoardRequestTarget>({ kind: "all" });
    return visible ? (
      <FocusPanel
        target={ownedTarget}
        onTargetChange={setOwnedTarget}
        sharedTimerProjection={{ payload: timer, settled: true }}
      />
    ) : <div data-focus-scope-owner-hidden="true" />;
  }
  const renderScopeOwner = (visible: boolean) =>
    flushSync(() => root.render(<FocusScopeOwner visible={visible} />));
  renderScopeOwner(true); await wait(); await wait();
  chooseList(id); await wait(); await wait();
  assert(selectedValue() === id, "controlled Focus target did not commit selected list");
  renderScopeOwner(false); await wait();
  renderScopeOwner(true); await wait(); await wait();
  assert(selectedValue() === id, "coordinator-owned Focus target did not survive Panel remount");
  lists = [];
  await emitBoardInvalidated(); await wait(); await wait();
  assert(selectedValue() === "__all_lists__", "invalid controlled Focus target did not fall back through owner to All");

  scopeScenario = true;
  scopeCompleted = false;
  scopeBoardReads = [];
  delete container.dataset.scopeSuccessNextTaskId;
  scopeTimer = {
    revision: 50,
    awaitingResume: false,
    change: null,
    runtime: {
      open_session_id: "scope-session",
      timer: {
        state: "running", task_id: scopedLiveTask.id, mode: { kind: "count_up" },
        work_elapsed_ms: 12_000, total_break_ms: 0, countdown_remaining_ms: null,
        overtime_ms: 0, break_kind: null, break_remaining_ms: null, break_planned_ms: null,
      },
    },
  };
  flushSync(() => root.render(
    <FloatingTimerFoundation
      onReturnToPanel={() => {}}
      focusTarget={{ kind: "list", id: scopeListId }}
      sharedTimerProjection={{ payload: scopeTimer, settled: true }}
      presentationActive
      controlledExpanded
      onRequestExpanded={async () => {}}
      onCompletionSuccess={(state) => { container.dataset.scopeSuccessNextTaskId = state.nextTask?.id ?? ""; }}
    />,
  ));
  await wait(); await wait(); await wait();
  const scopedDone = container.querySelector<HTMLButtonElement>('[data-floating-action="done"]');
  if (!scopedDone || scopedDone.disabled) throw new Error("scoped Floating Done action unavailable");
  scopedDone.click();
  await wait(); await wait(); await wait(); await wait();
  const scopedSuccessNextTaskId = container.dataset.scopeSuccessNextTaskId;
  if (scopedSuccessNextTaskId === undefined) throw new Error("scoped completion success was not published");
  assert(scopedSuccessNextTaskId === scopedNextTask.id,
    "success Next Task escaped selected Focus queue: " + scopedSuccessNextTaskId);
  assert(scopedSuccessNextTaskId !== globalOldTask.id,
    "success Next Task selected global older task");
  assert(scopeBoardReads.filter(listId => listId === scopeListId).length >= 2,
    "Done/success did not refresh selected Focus target: " + JSON.stringify(scopeBoardReads));

  // Finding35 regression: a prior local success message must not survive the
  // authoritative automatic transition into Time's Up, and Floating must expose
  // the same Extend mutation already available in Panel.
  flushSync(() => root.render(<div data-finding35-reset="true" />)); await wait();
  scopeCompleted = false;
  scopeTimer = {
    revision: 70,
    awaitingResume: false,
    change: null,
    runtime: {
      open_session_id: "scope-session-time-up",
      timer: {
        state: "paused", task_id: scopedLiveTask.id,
        mode: { kind: "est_countdown", est_ms: 60_000 },
        work_elapsed_ms: 59_000, total_break_ms: 0, countdown_remaining_ms: 1_000,
        overtime_ms: 0, break_kind: null, break_remaining_ms: null, break_planned_ms: null,
      },
    },
  };
  const renderFinding35Floating = () => flushSync(() => root.render(
    <FloatingTimerFoundation
      onReturnToPanel={() => {}}
      focusTarget={{ kind: "list", id: scopeListId }}
      sharedTimerProjection={{ payload: scopeTimer, settled: true }}
      presentationActive
      controlledExpanded
      onRequestExpanded={async () => {}}
    />,
  ));
  renderFinding35Floating(); await wait(); await wait(); await wait();
  const resume = container.querySelector<HTMLButtonElement>('[data-floating-action="pause-resume"]');
  if (!resume || resume.disabled) throw new Error("finding35 Floating Resume action unavailable");
  resume.click(); await wait(); await wait(); await wait();
  assert(container.textContent?.includes("Task resumed."), "finding35 precondition did not publish resumed status");

  scopeTimer = {
    ...scopeTimer,
    revision: scopeTimer.revision + 1,
    runtime: {
      ...scopeTimer.runtime,
      timer: {
        ...scopeTimer.runtime.timer,
        state: "time_up",
        countdown_remaining_ms: 0,
        overtime_ms: 0,
      },
    },
  };
  renderFinding35Floating(); await wait(); await wait(); await wait();
  const timerReadout = container.querySelector<HTMLElement>('[data-floating-live-timer="true"]');
  const breakAction = container.querySelector<HTMLButtonElement>('[data-floating-action="break"]');
  const pauseAction = container.querySelector<HTMLButtonElement>('[data-floating-action="pause-resume"]');
  const skipAction = container.querySelector<HTMLButtonElement>('[data-floating-action="skip"]');
  const extendAction = container.querySelector<HTMLButtonElement>('[data-floating-action="extend"]');
  const doneAction = container.querySelector<HTMLButtonElement>('[data-floating-action="done"]');
  assert(container.querySelector<HTMLElement>('[data-floating-timer="foundation"]')?.dataset.floatingLiveState === "time_up",
    "finding35 Floating did not project authoritative Time's Up state");
  assert(timerReadout?.textContent?.trim() === "00:00" && timerReadout.getAttribute("aria-label") === "Time's Up",
    "finding35 Floating Time's Up readout mismatch");
  const timeUpActions = container.querySelectorAll<HTMLButtonElement>('[data-floating-action]');
  assert(Boolean(breakAction?.disabled) && pauseAction === null,
    "finding35 Time's Up retained a Pause/Resume slot instead of replacing it with Extend");
  assert(timeUpActions.length === 6,
    "finding35 Time's Up changed the fixed six-slot Floating action geometry");
  assert(Array.from(timeUpActions, action => action.dataset.floatingAction).join(",")
      === "break,notes,extend,skip,done,return-to-panel",
    "finding35 Time's Up changed the fixed Floating action-slot order");
  assert(Boolean(skipAction && !skipAction.disabled) && Boolean(doneAction && !doneAction.disabled)
      && Boolean(extendAction && !extendAction.disabled),
    "finding35 Time's Up did not expose Skip/Done/Extend");
  assert(!container.textContent?.includes("Task resumed."),
    "finding35 stale resumed status survived authoritative Time's Up");
  extendAction!.click(); await wait(); await wait(); await wait();
  assert(scopeTimer.runtime.timer.state === "overtime_running",
    "finding35 Floating Extend did not call authoritative timer_extend");
  assert(container.querySelector<HTMLElement>('[data-floating-timer="foundation"]')?.dataset.floatingLiveState === "overtime_running",
    "finding35 Floating Extend did not project overtime");
  assert(container.querySelector<HTMLButtonElement>('[data-floating-action="extend"]') === null
      && Boolean(container.querySelector<HTMLButtonElement>('[data-floating-action="pause-resume"]')),
    "finding35 overtime did not restore the ordinary Pause/Resume slot");
  const overtimeActions = container.querySelectorAll<HTMLButtonElement>('[data-floating-action]');
  assert(overtimeActions.length === 6,
    "finding35 overtime changed the fixed six-slot Floating action geometry");
  assert(Array.from(overtimeActions, action => action.dataset.floatingAction).join(",")
      === "break,notes,pause-resume,skip,done,return-to-panel",
    "finding35 overtime did not restore the ordinary Floating action-slot order");

  scopeTimer = {
    ...scopeTimer,
    revision: scopeTimer.revision + 1,
    runtime: {
      ...scopeTimer.runtime,
      timer: {
        ...scopeTimer.runtime.timer,
        state: "time_up",
        countdown_remaining_ms: 0,
        overtime_ms: 0,
      },
    },
  };
  flushSync(() => root.render(
    <FocusPanel
      target={{ kind: "list", id: scopeListId }}
      onTargetChange={() => {}}
      sharedTimerProjection={{ payload: scopeTimer, settled: true }}
      presentationActive
    />,
  ));
  await wait(); await wait(); await wait();
  const panelBreak = container.querySelector<HTMLButtonElement>('[data-focus-action="break"]');
  const panelPause = container.querySelector<HTMLButtonElement>('[data-focus-action="pause-resume"]');
  const panelSkip = container.querySelector<HTMLButtonElement>('[data-focus-action="skip"]');
  const panelExtend = container.querySelector<HTMLButtonElement>('[data-focus-action="extend"]');
  const panelDone = container.querySelector<HTMLButtonElement>('[data-focus-action="done"]');
  // B50 keeps five real controls and replaces Pause with Extend only at
  // Time's Up; the older six-control M7 acceptance assertion is obsolete.
  const panelActions = container.querySelectorAll<HTMLButtonElement>('[data-focus-action]');
  assert(panelActions.length === 5
      && Boolean(panelBreak?.disabled) && panelPause === null
      && Boolean(panelSkip && !panelSkip.disabled) && Boolean(panelExtend && !panelExtend.disabled)
      && Boolean(panelDone && !panelDone.disabled),
    "finding35/B50 Time's Up must expose five controls with Extend instead of Pause");
  scopeScenario = false;

  // Production pointer handlers, real rendered hit testing/placeholder reflow,
  // and actual production mutation APIs. Synthetic events are renderer-level
  // regression evidence, not a substitute for native WebView2 acceptance.
  lists = [{ id, title: "Original" }, { id: "other", title: "Other" }];
  const scheduled = {...tasks[3], scheduledLocalDate: "2026-10-06"};
  const renderBoard = (key: string) => flushSync(() => root.render(<ListBoard key={key} target={{kind:"list",id}} />));
  // Q18: actual mounted ListBoard initially requests a snapshot. A newer
  // cross-window board event can resolve before that old initial promise.
  // The initial read must never restore an obsolete two-task projection.
  const staleReadStart = focusBoardReadWaiters.length;
  boardTasks = [tasks[0], tasks[1]];
  const staleInitialBoard = board({kind: "list", id});
  deferFocusBoardReads = true;
  renderBoard("initial-event-inversion"); await wait(); await wait();
  assert(focusBoardReadWaiters.length === staleReadStart + 1,
    "Q18 real ListBoard initial request was not delayed");
  boardTasks = [tasks[0], tasks[1], tasks[2]];
  deferFocusBoardReads = false;
  await emitBoardInvalidated(); await wait(); await wait();
  assert(container.textContent?.includes(tasks[2].title),
    "Q18 new cross-window invalidation response was not rendered");
  focusBoardReadWaiters[staleReadStart](staleInitialBoard); await wait(); await wait();
  assert(container.textContent?.includes(tasks[2].title),
    "Q18 stale initial board read replaced the newer event snapshot");
  flushSync(() => root.render(<div data-q18-inversion-done="true" />)); await wait();

  // D10.1/D10.4: exercise the real internal settings route and nested Escape.
  const settingsHost = document.createElement("div");
  document.body.appendChild(settingsHost);
  const settingsRoot = createRoot(settingsHost);
  let settingsClosed = 0;
  try {
    flushSync(() => settingsRoot.render(<SettingsWorkspaceView onRequestClose={() => { settingsClosed++; }}
      groups={{ general: <button>General control</button>, focus: <button>Focus control</button>,
        notifications: <button>Notifications control</button>, appearance: <button>Theme control</button>,
        tags: <button>Tag control</button>, shortcuts: <button>Shortcut control</button> }} />));
    assert(settingsHost.querySelector('[data-settings-active-section="general"]') && !settingsHost.querySelector('[aria-modal="true"]'),
      "D10.1 Settings did not open as an internal workspace");
    for (const id of ["focus", "notifications", "appearance", "tags", "shortcuts"]) {
      settingsHost.querySelector<HTMLButtonElement>('[data-settings-section="' + id + '"]')!.click();
      await wait();
      assert(settingsHost.querySelector('[data-settings-active-section="' + id + '"]')
        && settingsHost.querySelector('[data-settings-section="' + id + '"][aria-current="page"]'), "D10.1 active settings section did not match navigation");
    }
    settingsHost.querySelector('[data-settings-active-section="shortcuts"] button')!.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}));
    await wait();
    assert(settingsClosed === 0 && settingsHost.querySelector('[data-settings-active-section="general"]')
      && document.activeElement === settingsHost.querySelector('[data-settings-section="general"]'), "D10.4 nested Escape did not return to Settings root");
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}));
    await wait();
    assert(Number(settingsClosed) === 1, "D10.4 root Escape did not close Settings");
  } finally { flushSync(() => settingsRoot.unmount()); settingsHost.remove(); }

  // D10.2: no surface preview before persistence; one same-render owner.
  const themeHost = document.createElement("div");
  document.body.appendChild(themeHost);
  const themeRoot = createRoot(themeHost);
  const previousTheme = document.documentElement.dataset.theme;
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const originalInvoke = internals.invoke;
  let storedTheme = "light";
  let themeWrites = 0;
  let rejectTheme = false;
  let releaseTheme: (() => void) | undefined;
  internals.invoke = async (command, args) => {
    if (command === "get_theme_preference") return storedTheme;
    if (command === "set_theme_preference") {
      themeWrites++;
      await new Promise<void>(resolve => { releaseTheme = resolve; });
      if (rejectTheme) throw new Error("theme write rejected");
      storedTheme = String(args?.theme);
      return storedTheme;
    }
    return originalInvoke(command, args);
  };
  function ThemeProbe() {
    const { theme, saveTheme, pending, error } = useThemeRuntime();
    return <div data-theme-probe={theme} data-theme-pending={String(pending)}>
      <button onClick={() => void saveTheme("dark")} data-theme-probe-dark>Dark</button>
      <button onClick={() => void saveTheme("light")} data-theme-probe-light>Light</button>
      <span data-theme-probe-error>{error}</span>
    </div>;
  }
  try {
    document.documentElement.dataset.theme = "light";
    flushSync(() => themeRoot.render(<ThemeRuntimeProvider><ThemeProbe /></ThemeRuntimeProvider>));
    await wait(); await wait();
    const dark = themeHost.querySelector<HTMLButtonElement>("[data-theme-probe-dark]")!;
    dark.click(); dark.click();
    await wait();
    assert(themeWrites === 1 && document.documentElement.dataset.theme === "light"
      && themeHost.querySelector('[data-theme-probe="light"]'), "D10.2 theme previewed or accepted duplicate selection before commit");
    releaseTheme!(); await wait(); await wait();
    assert(String(document.documentElement.dataset.theme) === "dark"
      && themeHost.querySelector('[data-theme-probe="dark"]'), "D10.2 committed theme not projected");
    rejectTheme = true;
    themeHost.querySelector<HTMLButtonElement>("[data-theme-probe-light]")!.click(); await wait();
    releaseTheme!(); await wait(); await wait();
    assert(String(document.documentElement.dataset.theme) === "dark"
      && themeHost.querySelector("[data-theme-probe-error]")?.textContent?.includes("theme write rejected"),
      "D10.2 rejected theme changed the saved surface or suppressed the error");
  } finally {
    flushSync(() => themeRoot.unmount()); themeHost.remove();
    internals.invoke = originalInvoke;
    if (previousTheme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = previousTheme;
  }

  // M11 D10.3: production modeless palette must not own the workspace Tab order.
  const modelessRoot = document.createElement("div");
  document.body.appendChild(modelessRoot);
  const modelessRender = createRoot(modelessRoot);
  let modelessRequest = 0;
  const openModeless = (open: boolean, initialMode: "search" | "task-create" = "search"): void => flushSync(() => modelessRender.render(<>
    <button data-modeless-underlying="true">Workspace control</button>
    <button data-modeless-other="true">Other workspace control</button>
    <SearchPalette open={open} presentation="nonmodal" initialMode={initialMode} focusRequest={modelessRequest} fixtureData={{lists: [], tasks: []}} onRequestClose={() => openModeless(false)} onOpenList={() => {}} onOpenTask={() => {}} onAddList={() => {}} onGoReports={() => {}} onTaskCreated={() => {}} />
  </>));
  try {
    openModeless(false);
    const underlying = modelessRoot.querySelector<HTMLButtonElement>("[data-modeless-underlying]")!;
    underlying.focus(); openModeless(true); await wait();
    const panel = modelessRoot.querySelector<HTMLElement>('[data-search-palette="main"]')!;
    assert(panel && panel.getAttribute("aria-modal") !== "true", "D10.3 search is still modal");
    const backdrop = panel.parentElement!;
    assert(getComputedStyle(backdrop).pointerEvents === "none" && getComputedStyle(panel).pointerEvents === "auto", "D10.3 search blocks workspace pointer events");
    const tab = new KeyboardEvent("keydown", {key:"Tab", bubbles:true, cancelable:true});
    panel.dispatchEvent(tab); assert(!tab.defaultPrevented, "D10.3 search traps Tab");
    underlying.focus(); await wait(); assert(document.activeElement === underlying, "D10.3 search steals workspace focus");
    const addTask = [...panel.querySelectorAll<HTMLButtonElement>('[data-search-palette-option="true"]')].find(button => button.textContent?.includes("Add new task"))!;
    addTask.click(); await wait();
    assert(panel.dataset.searchPaletteMode === "task-create", "D10.4 quick task did not open nested level");
    panel.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true})); await wait();
    assert(panel.dataset.searchPaletteMode === "search" && document.activeElement === panel.querySelector('input[type="search"]'), "D10.4 Escape did not return to Search");
    [...panel.querySelectorAll<HTMLButtonElement>('[data-search-palette-option="true"]')].find(button => button.textContent?.includes("Add new task"))!.click(); await wait();
    modelessRequest++; openModeless(true); await wait();
    assert(panel.dataset.searchPaletteMode === "search", "D10.4 repeated Search request did not restore Search input");
    modelessRequest++; openModeless(true, "task-create"); await wait();
    modelessRequest++; openModeless(true); await wait();
    assert(panel.dataset.searchPaletteMode === "search", "D10.4 explicit mode request did not preserve palette");
    panel.querySelector<HTMLInputElement>('input[type="search"]')!.focus();
    panel.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true})); await wait();
    assert(!modelessRoot.querySelector('[data-search-palette="main"]') && document.activeElement === underlying, "D10.4 close did not restore original opening control after mode changes");
    underlying.focus(); openModeless(true); await wait();
    const other = modelessRoot.querySelector<HTMLButtonElement>('[data-modeless-other]')!;
    other.focus();
    const outsideEscape = new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true});
    other.dispatchEvent(outsideEscape); await wait();
    assert(!outsideEscape.defaultPrevented && modelessRoot.querySelector('[data-search-palette="main"]') && document.activeElement === other,
      "D10.4 modeless search intercepted Escape owned by another workspace control");
    other.blur();
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true})); await wait();
    assert(!modelessRoot.querySelector('[data-search-palette="main"]') && document.activeElement === underlying,
      "D10.4 orphaned Escape did not dismiss and recover opener");
  } finally { flushSync(() => modelessRender.unmount()); modelessRoot.remove(); }

  // M11 D10.3 / V08: a pending search selects the newest exact task, even
  // in a folded lane; stale/moved IDs must never select a neighbouring card.
  const searchWidth = container.style.width;
  const searchBacklog = tasks[1].id;
  const renderSearchBoard = (listId: string, taskId: string) => flushSync(() => root.render(
    <ListBoard target={{kind:"list",id:listId}} searchFocusRequest={{listId,taskId}} />
  ));
  try {
    container.style.width = "800px";
    boardTasks = [tasks[0], tasks[1]];
    taskLanes.set(searchBacklog, "backlog");
    deferFocusBoardReads = true;
    const searchReadStart = focusBoardReadWaiters.length;
    renderSearchBoard(id, tasks[0].id); await wait(); await wait();
    renderSearchBoard(id, searchBacklog); await wait();
    assert(focusBoardReadWaiters.length === searchReadStart + 1,
      "D10.3 same-list search reset the in-flight authoritative board read");
    deferFocusBoardReads = false;
    focusBoardReadWaiters[searchReadStart](board({kind:"list",id})); await wait(); await wait(); await wait();
    const exact = container.querySelector<HTMLElement>('[data-board-drag-task="' + searchBacklog + '"]');
    assert(exact?.contains(document.activeElement), "D10.3 newest search task did not receive focus");
    assert(exact && !exact.closest('[data-folded="true"]'), "D10.3 searched compact lane remained folded");
    assert(container.querySelector('[data-list-board="main"]')?.getAttribute("data-board-task-editor") === "idle",
      "D10.3 search unexpectedly opened a mutation editor");
    renderSearchBoard(id, "missing-task"); await wait(); await wait();
    assert(container.querySelector("[data-search-task-feedback]")?.textContent?.includes("no longer visible")
      && document.activeElement === container.querySelector("#list-board-title"),
      "D10.3 missing task did not report a safe fallback");
    renderSearchBoard(id, tasks[0].id); await wait(); await wait();
    assert(container.querySelector('[data-board-drag-task="' + tasks[0].id + '"]')?.contains(document.activeElement),
      "D10.3 same-list retry did not select the exact task");
    renderSearchBoard("other", tasks[0].id); await wait(); await wait(); await wait();
    assert(container.querySelector("[data-search-task-feedback]")?.textContent?.includes("no longer visible")
      && document.activeElement === container.querySelector("#list-board-title"),
      "D10.3 task with mismatched list ownership was selected");
  } finally {
    deferFocusBoardReads = false;
    taskLanes.delete(searchBacklog);
    container.style.width = searchWidth;
    flushSync(() => root.render(<div data-search-focus-done="true" />)); await wait();
  }
  boardTasks = [...tasks];
  const shell = (taskId: string) => container.querySelector<HTMLElement>('[data-board-drag-task="' + taskId + '"]')!;
  // D09.4: recover a shared Focus title in the real Board editor and commit
  // only the exact staged draft, not the neighbouring task.
  const titleTask = tasks[0];
  const titleControl = (kind: string) => shell(titleTask.id)?.querySelector<HTMLElement>('[data-task-title-control="' + kind + '"]');
  titleDraftSlots.set(titleTask.id, { revision: String(++titleDraftRevision), draft: { base: titleTask.title, text: "Shared Focus title draft" } });
  renderBoard("shared-title-board"); await wait(); await wait(); await wait();
  const previousDensityTheme = document.documentElement.dataset.theme;
  const densityLane = container.querySelector<HTMLElement>('[data-board-lane="Today"]')!;
  const densityFill = densityLane.querySelector<HTMLElement>(".list-board-lane__progress-fill")!;
  const densityLabel = densityLane.querySelector<HTMLElement>(".list-board-lane__progress-label")!;
  const colorProbe = document.createElement("span");
  colorProbe.style.color = "var(--color-progress)";
  densityLane.appendChild(colorProbe);
  try {
    let lightInset = "";
    for (const theme of ["light", "dark"]) {
      document.documentElement.dataset.theme = theme;
      await wait();
      const laneStyle = getComputedStyle(densityLane);
      assert(getComputedStyle(densityFill).backgroundColor === getComputedStyle(colorProbe).color,
        "D12.3 Board progress does not use theme success role");
      assert(getComputedStyle(densityLabel).fontVariantNumeric.includes("tabular-nums"),
        "D12.2 Board duration and count digits are not tabular");
      if (theme === "light") lightInset = laneStyle.padding;
      else assert(laneStyle.padding === lightInset, "D12.1 theme changed compact lane spacing");
    }
  } finally {
    colorProbe.remove();
    if (previousDensityTheme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = previousDensityTheme;
  }
  titleControl("open")!.click(); await wait(); await wait();
  assert((titleControl("input") as HTMLInputElement)?.value === "Shared Focus title draft",
    "D09.4 Board did not restore the shared Focus title");
  titleControl("save")!.click(); await wait(); await wait(); await wait();
  assert(boardTasks[0].title === "Shared Focus title draft" && boardTasks[1].title === tasks[1].title
    && titleDraftSlots.get(titleTask.id)?.draft === null, "D09.4 title commit lost shared draft identity");
  flushSync(() => root.render(<div data-shared-title-done="true" />)); await wait();
  boardTasks = [...tasks];
  titleDraftSlots.clear();
  // D09.4: a partially typed duration travels between the actual editors,
  // independently of the other duration field. Neither transition saves it.
  const metricTask = { ...tasks[0], estSeconds: 3600 };
  boardTasks = [metricTask, tasks[1]];
  const metricKey = JSON.stringify([metricTask.id, "metric", "estimate"]);
  const takenKey = JSON.stringify([metricTask.id, "metric", "time_taken"]);
  const metricButton = (field: string) => shell(metricTask.id).querySelector<HTMLButtonElement>('[data-task-metric="' + field + '"][data-task-metric-control="open"]')!;
  renderBoard("shared-metric-board"); await wait(); await wait(); await wait();
  metricButton("estimate").click(); await wait(); await wait();
  const metricInput = shell(metricTask.id).querySelector<HTMLInputElement>('[data-task-metric-input="estimate"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(metricInput, "0:");
  metricInput.dispatchEvent(new Event("input", { bubbles: true })); await wait(); await wait();
  assert(titleDraftSlots.get(metricKey)?.draft?.text === "0:" && boardTasks[0].estSeconds === 3600, "D09.4 partial EST did not stage without saving");
  const pausedMetricTimer: TimerSessionPayload = { ...timer, runtime: { ...timer.runtime, open_session_id: "metric-handoff-session",
    timer: { ...timer.runtime.timer, task_id: metricTask.id, state: "paused", mode: { kind: "est_countdown", est_ms: 3600000 } } } };
  flushSync(() => root.render(<FocusLiveMetrics task={metricTask} target={{ kind: "list", id }} timer={pausedMetricTimer} fixtureMode={false} onTimerPayload={() => {}} />));
  await wait(); await wait();
  container.querySelector<HTMLButtonElement>('[data-focus-metric="estimate"] [data-focus-metric-control="open"]')!.click();
  await wait(); await wait();
  const focusMetricInput = container.querySelector<HTMLInputElement>('[data-focus-metric-control="input"]')!;
  assert(focusMetricInput.value === "0:", "D09.4 Focus did not restore incomplete Board EST");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(focusMetricInput, "0:25");
  focusMetricInput.dispatchEvent(new Event("input", { bubbles: true })); await wait(); await wait();
  renderBoard("shared-metric-return"); await wait(); await wait(); await wait();
  metricButton("time_taken").click(); await wait(); await wait();
  const adjustTotal = Array.from(document.querySelectorAll<HTMLButtonElement>('.task-history-popover button'))
    .find(button => button.textContent === "Adjust total");
  assert(adjustTotal, "D24.2 Taken must open shared history before adjustment");
  adjustTotal!.click(); await wait(); await wait();
  assert(shell(metricTask.id).querySelector<HTMLInputElement>('[data-task-metric-input="time_taken"]')?.value === "0:00:00"
    && !titleDraftSlots.get(takenKey)?.draft, "D09.4 EST crossed into Time Taken");
  shell(metricTask.id).querySelector<HTMLButtonElement>('[data-task-metric-control="cancel"]')!.click(); await wait(); await wait();
  metricButton("estimate").click(); await wait(); await wait();
  assert(shell(metricTask.id).querySelector<HTMLInputElement>('[data-task-metric-input="estimate"]')?.value === "0:25"
    && boardTasks[0].estSeconds === 3600, "D09.4 Focus→Board lost same-field draft or committed without Save");
  shell(metricTask.id).querySelector<HTMLButtonElement>('[data-task-metric-control="cancel"]')!.click(); await wait(); await wait();
  assert(titleDraftSlots.get(metricKey)?.draft === null && boardTasks[0].estSeconds === 3600, "D09.4 discard changed durable duration");
  flushSync(() => root.render(<div data-shared-metric-done="true" />)); await wait();
  boardTasks = [...tasks];
  titleDraftSlots.clear();
  // D09.2: production inline scheduling follows the exact task when a
  // cross-window refresh moves the card; Escape backs out one level at a time.
  const scheduledTask = { ...tasks[0], scheduledLocalDate: "2026-10-06" };
  boardTasks = [scheduledTask, tasks[1]];
  renderBoard("inline-schedule"); await wait(); await wait(); await wait();
  shell(scheduledTask.id).querySelector<HTMLButtonElement>('[data-task-schedule-control="open"]')!.click();
  await wait(); await wait();
  const inlineSchedule = shell(scheduledTask.id).querySelector<HTMLElement>('[data-task-schedule-presentation="inline"]')!;
  assert(inlineSchedule && !inlineSchedule.querySelector('[aria-modal="true"]'), "D09.2 schedule did not mount in the card");
  inlineSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="pick-date"]')!.click();
  await wait();
  taskLanes.set(scheduledTask.id, "backlog");
  await emitBoardInvalidated(); await wait(); await wait();
  assert(shell(scheduledTask.id).querySelector('[data-task-schedule-presentation="inline"]') === inlineSchedule
    && inlineSchedule.querySelector('[data-task-schedule-calendar]'), "D09.2 lane migration discarded the open editor");
  inlineSchedule.querySelector<HTMLElement>('[data-calendar-day]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait();
  assert(inlineSchedule.querySelector('[data-task-schedule-control="save-schedule"]'), "D09.2 Escape closed the whole editor instead of the nested calendar");
  // D09.4: keep both independent forms while leaving the Board. The
  // production Focus Panel mounts this same inline TaskScheduleDialog.
  const dateKey = JSON.stringify([scheduledTask.id, "schedule", "schedule"]);
  const repeatKey = JSON.stringify([scheduledTask.id, "schedule", "recurrence"]);
  inlineSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="time-toggle"]')!.click();
  await wait(); await wait();
  const movement = inlineSchedule.querySelector<HTMLInputElement>('[data-task-schedule-control="auto-move"]')!;
  assert(movement.checked, "D19.2 existing schedules default to automatic movement");
  movement.click(); await wait(); await wait();
  const deadlineInput = inlineSchedule.querySelector<HTMLInputElement>('[data-task-schedule-control="deadline"]')!;
  assert(deadlineInput && inlineSchedule.querySelector("[data-task-schedule-shortcut]")
    && !inlineSchedule.querySelector('[data-task-schedule-control="next"]'), "D19.1 scheduling split across steps");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(deadlineInput, "2026-10-05");
  deadlineInput.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(); await wait(); await wait();
  assert(inlineSchedule.textContent?.includes("after the deadline"), "D19.3 missing date warning");
  const expandRepeat = async (owner: HTMLElement) => {
    assert(!owner.querySelector('[data-task-recurrence-control="preset"]'), "D19.1 Repeat should start collapsed");
    owner.querySelector<HTMLButtonElement>('[data-task-recurrence-control="expand"]')!.click();
    await wait();
  };
  inlineSchedule.querySelector<HTMLButtonElement>('[data-reminder="toggle"]')!.click(); await wait();
  inlineSchedule.querySelector<HTMLButtonElement>('[data-reminder="add"]')!.click(); await wait(); await wait();
  assert(inlineSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="save-schedule"]')!.disabled,
    "D19 incomplete absolute reminder was saveable");
  const reminderBasis = inlineSchedule.querySelector<HTMLSelectElement>('[data-reminder="basis"]')!;
  reminderBasis.value = "deadline"; reminderBasis.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(); await wait();
  await expandRepeat(inlineSchedule);
  const selectPreset = (root: HTMLElement, value: string) => {
    const input = root.querySelector<HTMLSelectElement>('[data-task-recurrence-control="preset"]')!;
    input.value = value; input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  selectPreset(inlineSchedule, "monthly"); await wait(); await wait();
  assert(JSON.parse(titleDraftSlots.get(dateKey)!.draft!.text).form.useTime
    && JSON.parse(titleDraftSlots.get(repeatKey)!.draft!.text).form.preset === "monthly"
    && scheduleSaveCalls.length === 0, "D09.4 independent schedule/repeat edits were not staged");
  inlineSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="close"]')!.click();
  await wait(); await wait();
  flushSync(() => root.render(<TaskScheduleDialog taskId={scheduledTask.id} listId={id}
    taskTitle={scheduledTask.title} displayTimezone="Europe/Athens" presentation="inline"
    onClose={() => {}} onCommitted={async () => { throw new Error("handoff must not save"); }} />));
  await wait(); await wait(); await wait();
  assert(container.textContent?.includes("Reminders (1)"), "D19 reminder draft did not transfer to Focus");
  await expandRepeat(container);
  assert(container.querySelector('[data-task-schedule-control="time"]')
    && container.querySelector<HTMLSelectElement>('[data-task-recurrence-control="preset"]')?.value === "monthly"
    && scheduleSaveCalls.length === 0, "D09.4 Focus scheduling owner lost Board draft");
  selectPreset(container, "daily"); await wait(); await wait();
  renderBoard("inline-schedule-return"); await wait(); await wait(); await wait();
  shell(scheduledTask.id).querySelector<HTMLButtonElement>('[data-task-schedule-control="open"]')!.click();
  await wait(); await wait(); await wait();
  const resumedSchedule = shell(scheduledTask.id).querySelector<HTMLElement>('[data-task-schedule-presentation="inline"]')!;
  await expandRepeat(resumedSchedule);
  assert(resumedSchedule.querySelector<HTMLInputElement>('[data-task-schedule-control="auto-move"]')?.checked === false,
    "D19.2 shared draft lost manual placement");
  assert(resumedSchedule.querySelector('[data-task-schedule-control="time"]')
    && resumedSchedule.querySelector<HTMLSelectElement>('[data-task-recurrence-control="preset"]')?.value === "daily",
    "D09.4 resumed Board scheduling lost either field");
  resumedSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="clear"]')!.click();
  await wait();
  await wait(); await wait();
  assert(!resumedSchedule.textContent?.includes("after the deadline"), "D19.3 stale preview after clear");
  const scheduleSave = resumedSchedule.querySelector<HTMLButtonElement>('[data-task-schedule-control="save-schedule"]')!;
  scheduleSave.click(); scheduleSave.click();
  await wait(); await wait(); await wait();
  assert(scheduleSaveCalls.length === 1 && boardTasks[0].autoMoveDoDate === false && boardTasks[0].scheduledLocalDate === null && boardTasks[1].id === tasks[1].id,
    "D09.2 schedule mutation was repeated or applied to another task");
  const savedRules = (scheduleSaveCalls[0].details as { reminders: { basis: string; minutes: number }[] }).reminders;
  assert(savedRules.length === 1 && savedRules[0].basis === "deadline" && savedRules[0].minutes === 0,
    "D19 clear Do Date dropped a deadline reminder");
  const keptDeadline = boardTasks[0].deadline;
  assert(keptDeadline?.kind === "date_only" && keptDeadline.local_date === "2026-10-05",
    "D19.3 clearing Do Date discarded the independent deadline");
  assert(!container.querySelector('[data-task-schedule-presentation="inline"]'), "D09.2 committed editor remained open");
  assert(titleDraftSlots.get(dateKey)?.draft === null
    && JSON.parse(titleDraftSlots.get(repeatKey)!.draft!.text).form.preset === "daily",
    "D09.4 schedule commit erased independent repeat draft");
  titleDraftSlots.delete(dateKey); titleDraftSlots.delete(repeatKey);
  flushSync(() => root.render(<div data-inline-schedule-done="true" />)); await wait();
  {
    const matrixKey = "narro.matrix.draft.all";
    const original = sessionStorage.getItem(matrixKey);
    sessionStorage.removeItem(matrixKey);
    boardTasks = tasks.slice(0, 3);
    priorities.rows = boardTasks.map((task, i) => ({
      taskId: task.id, listId: id, updatedAt: task.updatedAt!, priority: null,
      effectiveLane: "today", manualLane: "today", protectedLane: i === 1, active: i === 2,
    }));
    const show = async () => {
      flushSync(() => root.render(<MatrixView board={board({ kind:"all" })} tasks={boardTasks}
        dayMinutes={480} weekMinutes={2400} onEdit={() => {}} />));
      await wait(); await wait();
    };
    const press = async (label: string) => {
      Array.from(container.querySelectorAll("button")).find(b => b.textContent === label)!.click();
      await wait(); await wait();
    };
    const arrow = async (key: string) => {
      container.querySelector(".matrix-view")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 260));
    };
    await show();
    assert(container.querySelectorAll("[data-matrix-area]").length === 5, "D22 four areas + Unsorted missing");
    await press("Quick Prioritize");
    await arrow("ArrowRight");
    flushSync(() => root.render(<div />));
    await show();
    await press("Resume Quick Prioritize");
    assert(container.textContent?.includes("2/2"), "D22 draft lost or active timer admitted");
    await arrow("ArrowUp");
    assert(!matrixWrites.length && container.textContent?.includes("1 skipped"), "D22 applied before review or replaced protected lane");
    container.querySelector<HTMLInputElement>('.matrix-review input[type="checkbox"]')!.click();
    await wait();
    await press("Apply (2)");
    assert(matrixWrites.length === 1 && matrixWrites[0][0].priority === "asap"
      && matrixWrites[0][1].priority === "week" && matrixWrites[0][1].manualOnly && !sessionStorage.getItem(matrixKey),
      "D22 missing atomic choices, conflict opt-in or draft cleanup");
    flushSync(() => root.render(<div />));
    if (original !== null) sessionStorage.setItem(matrixKey, original);
  }
  {
    const originalMode = localStorage.getItem("narro.calendar.view");
    localStorage.setItem("narro.calendar.view","Week");
    const planned = { ...scheduledTask, updatedAt:"v1", estSeconds:1200, recurrenceRuleId:null };
    boardTasks = [planned];
    const plan = board({kind:"all"});
    flushSync(() => root.render(<CalendarView board={plan} tasks={[planned]} filtersActive={false}
      capacity={{ weekdays:false, working:false, from:"09:00", to:"17:00" }} setCapacity={() => {}}
      onEdit={() => {}} onStart={async () => {}} onWeekStartChange={async () => {}} />));
    await wait(); await wait(); await wait();
    const click = async (label: string) => {
      Array.from(container.querySelectorAll("button")).find(b => b.textContent === label)!.click();
      await wait(); await wait();
    };
    assert(container.querySelectorAll("[data-calendar-day]").length === 7,"D21 Week missing");
    if (!container.querySelector("[data-calendar-unplace]")) await click("Unscheduled");
    container.querySelector<HTMLButtonElement>("[data-calendar-unplace] section button")!.click();
    await wait();
    assert(container.querySelector<HTMLInputElement>('[aria-label="Duration in minutes"]')?.value === "20",
      "D21 first placement did not inherit EST");
    await click("Cancel");
    await click("Month");
    assert(container.querySelectorAll(".calendar-month-cell").length === 42,"D21 Month missing");
    await click("Day");
    assert(container.querySelectorAll("[data-calendar-day]").length === 1,"D21 Day missing");
    flushSync(() => root.render(<div />));
    if (originalMode === null) localStorage.removeItem("narro.calendar.view");
    else localStorage.setItem("narro.calendar.view",originalMode);
  }
  {
    boardTasks = [scheduledTask];
    routines = [{ taskId: scheduledTask.id, title: scheduledTask.title, listId: id, listTitle: "Original", nextLocalDate: "2026-10-06",
      recurrence: { id: "routine", updatedAt: "v1", isActive: true, intervalCount: 30, unit: "day",
        startsLocalDate: "2026-10-06", localTime: null, timezone: null, weekdayMask: 0, monthDay: null,
        fromCompletion: true, maxOccurrences: 4, replaceExisting: false } }];
    let panelClosed = false;
    flushSync(() => root.render(<RoutinesPanel displayTimezone="Europe/Athens"
      renderHabits={query => <span data-habit-query={query} />} onClose={() => { panelClosed = true; }} />));
    const press = async (label: string) => {
      Array.from(container.querySelectorAll("button")).find(button => button.textContent === label)!.click();
      await wait(); await wait(); await wait();
    };
    await wait(); await wait();
    await press("Habits");
    assert(container.querySelector("article")?.closest("[hidden]"), "D20.2 Tasks leaked into Habits");
    await press("Tasks");
    assert(container.querySelector("[data-habit-query]")?.closest("[hidden]"), "D20.2 Habits leaked into Tasks");
    await press("Edit");
    assert(container.querySelector<HTMLSelectElement>('[data-task-recurrence-control="preset"]')?.value === "completion"
      && !container.querySelector("[data-task-schedule-shortcut]"), "D20.2 inline rule editor lost completion mode");
    const count = container.querySelector<HTMLInputElement>('[data-task-recurrence-control="count"]')!;
    const setCount = async (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(count, value);
      count.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(); await wait();
    };
    await setCount("0"); await press("Save recurrence");
    assert(!routineCalls.length && container.querySelector('[role="alert"]'), "D20.1 zero count accepted");
    await setCount("7"); await press("Save recurrence");
    const saved = routineCalls[0]?.recurrence as Record<string, unknown>;
    assert(saved.maxOccurrences === 7 && saved.endLocalDate === null && saved.fromCompletion === true
      && routineCalls[0].expectedRuleUpdatedAt === "v1" && routineCalls[0].expectedRuleId === "routine",
      "D20.1 recurrence limits or version missing");
    await press("Delete");
    container.querySelector('[aria-label="Confirm routine change"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    await wait();
    assert(!panelClosed && routineCalls.length === 1 && !container.querySelector('[aria-label="Confirm routine change"]'),
      "D20.2 Escape closed the panel or deleted a rule");
    await press("Skip next"); await press("Confirm");
    assert(routineCalls.length === 2 && routineCalls[1].action === "skip" && routineCalls[1].expectedNextLocalDate === "2026-10-06"
      && routineCalls[1].expectedRuleUpdatedAt === "v1" && container.textContent?.includes("Could not refresh"),
      "D20.2 skip identity or committed reload failure");
    routineReadFailure = false;
    await press("Refresh");
    assert(routineCalls.length === 2, "D20.2 recovery replayed Skip");
    await press("Delete"); await press("Confirm");
    assert(routineCalls[2].expectedRuleId === "routine" && routineCalls[2].deleteExistingTasks === false
      && !container.querySelector("article"), "D20.2 delete should preserve generated tasks");
    titleDraftSlots.delete(repeatKey);
    flushSync(() => root.render(<div />));
  }
  taskLanes.delete(scheduledTask.id);
  boardTasks = [...tasks];
  {
    const shared = { id: "shared", name: "Δρόμος", color: "#627bd6", emoji: "" };
    boardTasks = [{ ...tasks[0], tags: [shared] }, tasks[1], { ...tasks[2], tags: [shared] }];
    taskLanes.clear();
    const before = dragCalls.length;
    let savedFilters: import("./boardFilters").BoardFilters = {};
    const showFilteredBoard = () => root.render(<ListBoard key="filtered-order" target={{ kind: "list", id }}
      filters={savedFilters} onFiltersChange={next => { savedFilters = next; showFilteredBoard(); }} />);
    flushSync(showFilteredBoard); await wait(); await wait();
    const filterButton = () => container.querySelector<HTMLButtonElement>(".board-filters .overlay-trigger")!;
    filterButton().click(); await wait();
    const label = Array.from(container.querySelectorAll<HTMLLabelElement>(".board-filters label"))
      .find(node => node.textContent?.includes(shared.name));
    label!.querySelector("input")!.click(); await wait();
    assert(!container.querySelector(`[data-board-drag-task="${tasks[1].id}"]`) &&
      filterButton().getAttribute("aria-label") === "Filters, 1 active", "D17 tag selection did not restrict the view");
    keyOn(label!.querySelector("input")!, "Escape"); await wait();
    assert(document.activeElement === filterButton(), "D17 Escape lost filter trigger focus");
    shell(tasks[2].id).dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowUp", altKey: true, bubbles: true, cancelable: true,
    }));
    await wait(); await wait(); await wait();
    assert(dragCalls.length === before + 1 && dragCalls[before].beforeTaskId === tasks[0].id &&
      (dragCalls[before].expectedOrder as unknown[]).length === 3, "D17 hidden order missing from commit");
    boardTasks = boardTasks.map(task => task.tags?.length
      ? { ...task, tags: [{ ...shared, name: "Renamed" }] } : task);
    await emitBoardInvalidated(); await wait(); await wait();
    assert(!container.querySelector(`[data-board-drag-task="${tasks[1].id}"]`)
      && container.querySelector(".board-filters")?.textContent?.includes("Renamed"),
      "D17 changed tag name lost the selected identity");
    renderFocus(30); await wait(); await wait();
    assert(container.querySelector(".focus-panel") && !container.querySelector(".board-filters"),
      "D17 board filters leaked into Focus");
    flushSync(showFilteredBoard); await wait(); await wait();
    assert(filterButton().getAttribute("aria-label") === "Filters, 1 active" &&
      !container.querySelector(`[data-board-drag-task="${tasks[1].id}"]`), "D17 Focus return lost filters");
    filterButton().click(); await wait();
    container.querySelector<HTMLButtonElement>(".board-filters__heading button")!.click(); await wait();
    assert(boardTasks.map(task => task.id).join() === [tasks[2].id, tasks[0].id, tasks[1].id].join()
      && shell(tasks[1].id).isConnected, "D17 Clear lost full ordering");
  }
  const sendPointer = (element: EventTarget, type: string, x: number, y: number, pointerId = 7) =>
    element.dispatchEvent(new PointerEvent(type, {bubbles:true, cancelable:true, isPrimary:true, pointerId,
      pointerType:"mouse", button:0, buttons:type === "pointerup" ? 0 : 1, clientX:x, clientY:y}));
  const lift = async (taskId: string, targetNode?: HTMLElement) => {
    const source = shell(taskId);
    source.scrollIntoView({block:"nearest"}); await wait();
    const bounds = source.getBoundingClientRect();
    const x = bounds.left + 7, y = bounds.top + 7;
    sendPointer(targetNode ?? source,"pointerdown",x,y); await wait();
    sendPointer(window,"pointermove",x+12,y+12); await wait();
    return {x:x+12,y:y+12};
  };
  const releaseAt = async (x: number,y: number) => {
    sendPointer(window,"pointermove",x,y); await wait();
    sendPointer(window,"pointerup",x,y); sendPointer(window,"pointerup",x,y);
    await wait(); await wait(); await wait();
  };
  for (const zoom of [1,1.25]) {
    boardTasks = [tasks[0],tasks[1],tasks[2],scheduled]; taskLanes.clear();
    container.style.zoom = String(zoom); renderBoard("pointer-"+zoom); await wait(); await wait();
    const initialIds = boardTasks.map(task => task.id).sort().join("|");
    const count = dragCalls.length;
    await lift(tasks[0].id);
    const preview = document.querySelector<HTMLElement>('.list-board-task-drag-preview')!;
    assert(preview?.inert && preview.getAttribute('aria-hidden') === 'true'
      && shell(tasks[0].id).dataset.taskDragging === 'true'
      && container.querySelector('[data-task-drop-placeholder]'), "pointer lift/reflow/accessibility missing");
    const backlog = container.querySelector<HTMLElement>('[data-board-drop-lane="backlog"]')!.getBoundingClientRect();
    await releaseAt(backlog.left+backlog.width/2,backlog.top+backlog.height/2);
    assert(dragCalls.length === count+1 && taskLanes.get(tasks[0].id) === 'backlog'
      && dragCalls[count].taskId === tasks[0].id && !document.querySelector('.list-board-task-drag-preview'), "cross-lane drop not exactly once/cleaned");
    await lift(tasks[0].id);
    const returningAnchor = shell(tasks[1].id);
    const returnBeforeScroll = returningAnchor.getBoundingClientRect();
    document.scrollingElement!.scrollTop += returnBeforeScroll.top + returnBeforeScroll.height / 3 - window.innerHeight / 2;
    await wait();
    const today = returningAnchor.getBoundingClientRect();
    await releaseAt(today.left+today.width/2,today.top+today.height/3);
    assert(dragCalls.length === count+2 && taskLanes.get(tasks[0].id) === 'today', "return move failed "
      + JSON.stringify({zoom,count,calls:dragCalls.slice(count),target:today.toJSON(),height:window.innerHeight}));
    await lift(tasks[0].id);
    const reorderBeforeScroll = shell(tasks[1].id).getBoundingClientRect();
    document.scrollingElement!.scrollTop += reorderBeforeScroll.top + reorderBeforeScroll.height * 2 / 3 - window.innerHeight / 2;
    await wait();
    const first = shell(tasks[1].id).getBoundingClientRect();
    await releaseAt(first.left+first.width/2,first.top+first.height*2/3);
    assert(dragCalls.length === count+3 && dragCalls[count+2].command === 'reorder_list_board_task'
      && dragCalls[count+2].beforeTaskId === tasks[2].id
      && laneTasks('today').map(task => task.id).join('|') === [tasks[1].id,tasks[0].id,tasks[2].id,scheduled.id].join('|'), "same-lane positional reorder failed "
        + JSON.stringify({zoom, count, calls:dragCalls.slice(count), first:first.toJSON()}));
    assert(boardTasks.map(task => task.id).sort().join('|') === initialIds
      && boardTasks.every(task => task.timeTakenSeconds === '0'), "drag changed identities/tracked time");
    await lift(tasks[0].id);
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); await wait();
    assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview')
      && !container.querySelector('[data-task-drop-placeholder]'), "Escape drag cancellation mutated or leaked");
    for (const cancellation of ['pointercancel','blur','outside']) {
      await lift(tasks[0].id);
      if (cancellation === 'outside') await releaseAt(-5,-5);
      else window.dispatchEvent(cancellation === 'pointercancel'
        ? new PointerEvent('pointercancel',{pointerId:7}) : new Event('blur'));
      await wait();
      assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview'), cancellation+" drag cancellation mutated or leaked");
    }
    const titleButton = shell(tasks[0].id).querySelector<HTMLElement>('[data-task-title-control]')!;
    const point = await lift(tasks[0].id,titleButton); await releaseAt(point.x,point.y);
    assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview'), "interactive title began drag");
    const scheduledPoint = await lift(scheduled.id); await releaseAt(scheduledPoint.x,scheduledPoint.y);
    assert(dragCalls.length === count+3, "scheduled task became draggable");
    const shortSource = shell(tasks[0].id), shortBounds = shortSource.getBoundingClientRect();
    sendPointer(shortSource,'pointerdown',shortBounds.left+7,shortBounds.top+7);
    sendPointer(window,'pointermove',shortBounds.left+10,shortBounds.top+9);
    sendPointer(window,'pointerup',shortBounds.left+10,shortBounds.top+9); await wait();
    assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview'), "below-threshold pointer movement mutated task");
    await lift(tasks[0].id);
    await emitBoardInvalidated(); await wait(); await wait();
    assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview'), "external snapshot did not cancel stale drag");
    await lift(tasks[0].id);
    flushSync(() => root.render(<div>Disposed board</div>)); await wait();
    assert(dragCalls.length === count+3 && !document.querySelector('.list-board-task-drag-preview'), "unmount did not cancel drag");
    renderBoard('keyboard-'+zoom); await wait(); await wait();
    shell(tasks[0].id).dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true,cancelable:true}));
    await wait(); await wait(); await wait();
    assert(dragCalls.length === count+4 && dragCalls[count+3].command === 'reorder_list_board_task'
      && laneTasks('today')[0].id === tasks[0].id, "keyboard reorder regressed after pointer replacement");
  }
  container.style.zoom = "1"; taskLanes.clear();

  // Reuse the actual archive component and existing controlled native boundary.
  const savedLists = [...lists];
  archiveRestoreCalls = 0; archiveDeleteCalls = 0;
  const archivedCards: ArchivedListSummary[] = [0, 1].map(index => ({
    id: `71111111-1111-4111-8111-${String(index + 1).padStart(12, "0")}`,
    title: index === 0 ? "Long archived project title that remains identifiable" : "Archived reading",
    color: index === 0 ? "#48d6c5" : "#b7d96d", iconAsset: null,
    archivedAt: "2026-10-01T09:00:00Z",
    previewTasks: [0, 1].map(child => ({id: `${index}-${child}`, title: `Saved preview ${child + 1} with long recognizable task content`})),
  }));
  const savedWidth = container.style.width;
  flushSync(() => root.render(<ArchivedListsPanel fixtureLists={archivedCards} />)); await wait();
  const archivedRows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-archived-list-id]'));
  assert(archivedRows().length === 2, "Archive lost independent list identities");
  for (const zoom of [1, 1.25]) {
    container.style.zoom = String(zoom);
    for (const width of [320, 720]) {
      container.style.width = `${width}px`; await wait();
      for (const card of archivedRows()) {
        const bounds = card.getBoundingClientRect();
        const header = card.querySelector<HTMLElement>('.archived-list-row__header')!.getBoundingClientRect();
        const previews = card.querySelector<HTMLElement>('[data-archived-list-previews]')!.getBoundingClientRect();
        const actions = card.querySelector<HTMLElement>('.archived-list-row__actions')!.getBoundingClientRect();
        assert(header.bottom <= previews.top + 1 && previews.bottom <= actions.top + 1
          && actions.bottom <= bounds.bottom + 1, "Archive card no longer stacks title/previews/footer");
        assert(card.scrollWidth <= card.clientWidth + 1 && actions.right <= bounds.right + 1,
          "Archive card or footer overflows narrow viewport");
        const unarchive = card.querySelector<HTMLButtonElement>('.archived-list-row__restore')!;
        const forever = card.querySelector<HTMLButtonElement>('.archived-list-row__delete')!;
        assert(unarchive.textContent?.trim() === "Unarchive" && forever.textContent?.trim() === "Delete Forever",
          "Archive source footer action labels changed");
        unarchive.focus(); await wait();
        assert(getComputedStyle(card.querySelector('.archived-list-row__actions')!).opacity === "1"
          && Math.abs(card.getBoundingClientRect().height - bounds.height) <= 1,
          "Archive keyboard focus hides actions or changes card geometry");
        unarchive.blur();
      }
    }
  }
  container.style.zoom = "1"; container.style.width = savedWidth;
  const archiveDelete = () => archivedRows()[0].querySelector<HTMLButtonElement>('.archived-list-row__delete')!;
  archiveDelete().click(); await wait();
  const archiveDialog = () => document.querySelector<HTMLElement>('[data-list-confirm-action="delete"]')!;
  assert(archiveDialog(), "Archive Delete Forever failed to open its confirmation");
  assert(archiveDeleteCalls === 0, "Archive Delete Forever mutated before confirmation");
  Array.from(archiveDialog().querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === "Cancel")!.click(); await wait();
  assert(!archiveDialog() && archivedRows().length === 2, "Archive Cancel changed saved identities");
  const firstUnarchive = archivedRows()[0].querySelector<HTMLButtonElement>('.archived-list-row__restore')!;
  archiveRestoreCalls = 0; archiveDeleteCalls = 0;
  mutationFailure = true; firstUnarchive.click(); await wait(); await wait();
  assert(archiveRestoreCalls === 1 && archivedRows().length === 2 && container.querySelector('[role="alert"]'),
    "Failed Unarchive lost its card/error or retried unexpectedly");
  mutationFailure = false;
  firstUnarchive.click(); firstUnarchive.click(); archiveDelete().click(); await wait(); await wait();
  assert(archiveRestoreCalls === 2 && archiveDeleteCalls === 0 && !archiveDialog()
    && archivedRows().length === 1 && archivedRows()[0].dataset.archivedListId === archivedCards[1].id,
    "Unarchive duplicate/cross-owner click changed independent card or confirmation state");
  archiveDelete().click(); await wait();
  const archiveConfirm = () => Array.from(archiveDialog().querySelectorAll<HTMLButtonElement>('button'))
    .find(button => button.textContent?.trim() === "Permanently delete")!;
  mutationFailure = true; archiveConfirm().click(); await wait(); await wait();
  assert(archiveDeleteCalls === 1 && archivedRows().length === 1 && archiveDialog().querySelector('[role="alert"]'),
    "Archive delete failure dismissed context or lost retryable error");
  mutationFailure = false;
  const retryDelete = archiveConfirm(); retryDelete.click(); retryDelete.click(); await wait(); await wait();
  assert(archiveDeleteCalls === 2 && archivedRows().length === 0 && !archiveDialog(),
    "Archive delete retry duplicated commit or retained deleted card");
  lists = savedLists;

  // Exercise production Board grouping and heading styles together; header
  // presentation must not change persisted completion instants or row identity.
  boardTasks = [];
  boardDoneTasks = tasks.slice(0, 3).map((task, index) => ({
    ...task, completedAt: index === 0 ? "2026-10-17T09:00:00Z" : "2026-10-16T09:00:00Z",
  }));
  const originalDoneRows = JSON.stringify(boardDoneTasks);
  renderBoard("source-done-headings"); await wait(); await wait();
  const doneHeadings = Array.from(container.querySelectorAll<HTMLElement>("[data-board-done-date]"));
  assert(doneHeadings.length === 2
    && doneHeadings[0].dataset.boardDoneDate === "2026-10-17"
    && doneHeadings[1].dataset.boardDoneDate === "2026-10-16",
    "Done headings lost authoritative local-date grouping/order");
  assert(doneHeadings.map(heading => heading.querySelector(".list-board-lane__done-count")?.textContent?.trim()).join("|") === "1 task|2 tasks",
    "Done per-date counts lost singular/plural source wording");
  const laneSlots = Array.from(container.querySelectorAll<HTMLElement>('[data-board-lane="Done"] [data-board-drag-task]'));
  assert(laneSlots.map(slot => slot.dataset.boardDragTask).join("|") === boardDoneTasks.map(task => task.id).join("|"),
    "Done heading presentation changed completed row identity/order");
  const doneHeading = doneHeadings[0];
  const dateLabel = doneHeading.querySelector<HTMLElement>(".list-board-lane__done-date")!;
  const dateText = dateLabel.textContent;
  // Stress the real heading with long localized text; no formatter/domain override.
  dateLabel.textContent = "Wednesday, 30 September 2026 — LongUnbrokenLocalizedCalendarDate";
  const savedHeadingWidth = doneHeading.style.width;
  for (const zoom of [1, 1.25]) {
    container.style.zoom = String(zoom); await wait();
    for (const width of [112, 180, 320]) {
      doneHeading.style.width = `${width}px`; await wait();
      const headingBox = doneHeading.getBoundingClientRect();
      const dateBox = dateLabel.getBoundingClientRect();
      const countBox = doneHeading.querySelector<HTMLElement>(".list-board-lane__done-count")!.getBoundingClientRect();
      assert(dateBox.right <= countBox.left + 1 && dateBox.left >= headingBox.left - 1
        && countBox.right <= headingBox.right + 1 && Math.abs(countBox.right - headingBox.right) <= 1,
        "Done date overlaps/displaces right count: " + JSON.stringify({width, zoom, headingBox, dateBox, countBox}));
      assert(doneHeading.scrollWidth <= doneHeading.clientWidth + 1,
        "Done localized date/count overflows narrow heading");
    }
  }
  doneHeading.style.width = savedHeadingWidth;
  dateLabel.textContent = dateText;
  container.style.zoom = "1";
  assert(JSON.stringify(boardDoneTasks) === originalDoneRows, "Done heading layout mutated authoritative rows");
  boardDoneTasks = [];

  // Source bottom ADD TASK keeps the form below the rows, but creates
  // newest-first. Exercise the real handler, inputs, refresh and repeated entry.
  boardTasks = [];
  renderBoard("source-create"); await wait(); await wait();
  const emptyLanes = Array.from(container.querySelectorAll<HTMLElement>('.list-board-lane__empty'));
  assert(emptyLanes.length === 4 && emptyLanes.every(lane => lane.textContent === "All Clear"),
    "source empty state is inconsistent across the four lanes");
  assert(!container.querySelector('[data-board-lane="Done"] [data-board-add-task]'), "Done incorrectly permits task creation");
  const startCreate = async (selector: string) => {
    container.querySelector<HTMLButtonElement>(selector)!.click(); await wait();
    const form = container.querySelector<HTMLFormElement>('[data-board-task-create="editor"]')!;
    assert(form && form.querySelector('label')?.textContent === "Title", "source Title label missing");
    return form;
  };
  const fillCreate = async (form: HTMLFormElement, title: string) => {
    const input = form.querySelector<HTMLInputElement>('[data-task-create-title]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true })); await wait();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await wait(); await wait(); await wait();
    assert(input.value === "" && document.activeElement === input, "successful repeated entry lost cleared draft/focus");
    assert(form === container.querySelector('[data-board-task-create="editor"]'), "repeated create remounted the form");
  };
  const bottomForm = await startCreate('[data-board-add-task="today"]');
  const taggedTitle = bottomForm.querySelector<HTMLInputElement>('[data-task-create-title]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(taggedTitle, "Video #ΔΡΌΜΟΣ");
  taggedTitle.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(); await wait(); await wait();
  const pickTag = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
  taggedTitle.dispatchEvent(pickTag); await wait();
  assert(pickTag.defaultPrevented && taggedTitle.value.trim() === "Video" && !createCalls.length,
    "D18 Enter must accept the open Greek suggestion before creating the task");
  await fillCreate(bottomForm, "Video");
  assert((createCalls[0].tags as Array<{id:string}>)[0]?.id === "shared",
    "D18 quick entry lost the shared tag identity");
  await fillCreate(bottomForm, "Record voice");
  assert((createCalls[1].tags as unknown[]).length === 0, "D18 repeated add inherited the previous tags");
  const todayList = container.querySelector<HTMLElement>('[aria-label="Today tasks"]')!;
  const createdTitles = () => Array.from(todayList.querySelectorAll<HTMLElement>('[data-board-task="task-card"] .list-board-task__title')).map(node => node.textContent);
  assert(createdTitles().join("|") === "Record voice|Video", "bottom repeated create did not render newest-first");
  assert(bottomForm === todayList.lastElementChild, "bottom editor moved when the new task prepended");
  bottomForm.querySelector<HTMLButtonElement>('[data-task-create-cancel]')!.click(); await wait();
  const topForm = await startCreate('[data-board-add-task-top="today"]');
  await fillCreate(topForm, "Top entry");
  assert(topForm === todayList.firstElementChild && createdTitles()[0] === "Top entry", "explicit top entry lost its form or insertion position");
  topForm.querySelector<HTMLButtonElement>('[data-task-create-cancel]')!.click(); await wait();
  for (const lane of ["backlog", "thisWeek"]) {
    const form = await startCreate(`[data-board-add-task="${lane}"]`);
    await fillCreate(form, `${lane} entry`);
    form.querySelector<HTMLButtonElement>('[data-task-create-cancel]')!.click(); await wait();
  }
  assert(createCalls.length === 5 && createCalls.every(call => call.insertAtTop === true && call.listId === id),
    "Board create did not use the existing atomic prepend request exactly once per task");
  assert(boardTasks.length === 5 && new Set(boardTasks.map(task => task.id)).size === 5,
    "repeated Board create lost or aliased task identities");
  taskLanes.clear();

  // Exercise the actual Board menu, read/version check, dedicated native API,
  // event refresh and retained identity. Rust tests own the real SQLite lane
  // projection/atomicity; this mock never claims to prove that backend logic.
  boardTasks = [{ ...tasks[0], title: "Future scheduled task", scheduledLocalDate: "2026-12-18" }];
  taskLanes.set(tasks[0].id, "backlog");
  renderBoard("quick-clear"); await wait(); await wait();
  container.querySelector<HTMLButtonElement>('[aria-label="Task actions"]')!.click(); await wait();
  const quickX = container.querySelector<HTMLButtonElement>('[data-task-schedule-quick-remove] [role="menuitem"]')!;
  assert(quickX, "real scheduled menu omitted quick-X");
  quickX.click(); quickX.click(); await wait(); await wait(); await wait();
  assert(quickClearCalls.length === 1 && boardTasks.length === 1 && boardTasks[0].id === tasks[0].id
    && boardTasks[0].scheduledLocalDate === null && laneTasks("backlog")[0].id === tasks[0].id,
    "quick-X handler failed dedicated once-only command/refresh/identity path");
  container.querySelector<HTMLButtonElement>('[aria-label="Task actions"]')!.click(); await wait();
  assert(!container.querySelector('[data-task-schedule-quick-remove]'), "committed quick-X left stale scheduled controls");
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait();
  taskLanes.clear();

  // Actual Board + shared TaskSubtasks, with deferred native commit and real
  // pending/refresh renders. An isolated synchronous fixture misses the blur.
  boardTasks = [tasks[0]];
  renderBoard("subtask-create-focus"); await wait(); await wait();
  container.querySelector<HTMLButtonElement>('[data-task-subtask-control="toggle"]')!.click(); await wait(); await wait();
  const subtaskInput = () => container.querySelector<HTMLInputElement>('[data-task-subtask-control="create-input"]')!;
  const enterSubtaskDraft = async (input: HTMLInputElement, text: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(); await wait();
  };
  const beforeHandoff = subtaskCalls;
  await enterSubtaskDraft(subtaskInput(), "Board to Focus unsaved");
  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
    task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false} expanded /></div>));
  await wait(); await wait(); await wait();
  assert(subtaskInput()?.value === "Board to Focus unsaved" && subtaskCalls === beforeHandoff,
    "D09.4 Board→Focus lost draft or persisted without Save");
  await enterSubtaskDraft(subtaskInput(), "Focus to Floating unsaved");
  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
    task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false} presentation="floating" expanded /></div>));
  await wait(); await wait(); await wait();
  const floatingDraftInput = container.querySelector<HTMLInputElement>('.floating-timer-foundation__subtask-create input')!;
  assert(floatingDraftInput?.value === "Focus to Floating unsaved" && subtaskCalls === beforeHandoff,
    "D09.4 Focus→Floating lost draft or persisted without Save");
  renderBoard("subtask-draft-return"); await wait(); await wait();
  container.querySelector<HTMLButtonElement>('[data-task-subtask-control="toggle"]')!.click(); await wait(); await wait(); await wait();
  assert(subtaskInput()?.value === "Focus to Floating unsaved", "D09.4 Floating→Board lost same-task draft");
  await enterSubtaskDraft(subtaskInput(), "");
  assert(subtaskCalls === beforeHandoff, "D09.4 clearing draft created a durable subtask");
  const submitChild = async (title: string, doubleSubmit = true) => {
    const input = subtaskInput(); input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true })); await wait();
    const form = input.form!;
    if (doubleSubmit) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await wait();
    return input;
  };
  for (const title of ["First child", "Second child"]) {
    const calls = subtaskCalls;
    const input = await submitChild(title, title !== "First child");
    assert(input.disabled && subtaskCalls === calls + 1, "pending subtask duplicated native command or remained editable");
    releaseSubtask!(); await wait(); await wait(); await wait();
    assert(subtaskInput() === input && input.value === "" && !input.disabled && document.activeElement === input,
      "committed subtask create lost repeat-ready input/focus after authoritative refresh");
  }
  // Reproduce PA360 with the real mounted Board detail consumer. An event
  // carries no data: the independently stored child snapshot must be re-read.
  const verifyExternalSubtasks = async (surface: string) => {
    const input = subtaskInput(); input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Retained cross-window draft");
    input.dispatchEvent(new Event("input", { bubbles: true })); await wait();
    ownedSubtasks.push({ id: `external-${surface}`, taskId: tasks[0].id, title: `External ${surface}`,
      sortRank: ownedSubtasks.length, completedAt: null, updatedAt: "2026-10-16T10:00:00Z" });
    boardTasks = boardTasks.map(task => ({ ...task, subtaskTotalCount: ownedSubtasks.length }));
    await emitBoardInvalidated(); await wait(); await wait(); await wait();
    const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-subtask-id]'));
    assert(rows().length === ownedSubtasks.length && rows().some(row => row.dataset.subtaskId === `external-${surface}`),
      surface + " expanded detail missed cross-window create despite board invalidation");
    assert(subtaskInput() === input && input.value === "Retained cross-window draft" && document.activeElement === input,
      surface + " external detail refresh remounted, cleared or stole draft focus");
    ownedSubtasks.reverse();
    ownedSubtasks.forEach((child, index) => { child.sortRank = index; });
    ownedSubtasks[0] = { ...ownedSubtasks[0], title: `Renamed ${surface}`, completedAt: "2026-10-16T10:01:00Z" };
    boardTasks = boardTasks.map(task => ({ ...task, subtaskCompletedCount: ownedSubtasks.filter(child => child.completedAt !== null).length }));
    await emitBoardInvalidated(); await wait(); await wait(); await wait();
    assert(rows().map(row => row.dataset.subtaskId).join("|") === ownedSubtasks.map(child => child.id).join("|")
      && rows()[0].textContent?.includes(`Renamed ${surface}`) && rows()[0].dataset.subtaskCompleted === "true",
      surface + " same-count rename/reorder/completion remained stale");
    // Independently delayed native reads must not rewind details or publish
    // a stale failure after a newer event won, including same-count updates.
    for (const staleFailure of [false, true]) {
      deferSubtaskReads = true;
      await emitBoardInvalidated(); await wait();
      const older = subtaskReadWaiters.shift()!;
      assert(older, surface + " did not read detail on invalidation");
      ownedSubtasks[0] = { ...ownedSubtasks[0], title: `Latest ${surface} ${staleFailure}` };
      await emitBoardInvalidated(); await wait();
      const newer = subtaskReadWaiters.shift()!;
      assert(newer, surface + " coalesced away a newer required read");
      newer.resolve(newer.payload); await wait(); await wait();
      if (staleFailure) older.reject(new Error("obsolete detail read failure"));
      else older.resolve(older.payload);
      await wait(); await wait();
      assert(rows()[0].textContent?.includes(`Latest ${surface} ${staleFailure}`)
        && !container.textContent?.includes("obsolete detail read failure"), surface + " stale detail/error replaced latest event");
      deferSubtaskReads = false;
    }
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true })); await wait();
  };
  await verifyExternalSubtasks("Board");
  const clearInput = subtaskInput();
  const clearWidth = clearInput.getBoundingClientRect().width;
  const beforeClearCalls = subtaskCalls;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(clearInput, "Uncommitted draft");
  clearInput.dispatchEvent(new Event("input", { bubbles: true })); await wait();
  const clearButton = container.querySelector<HTMLButtonElement>('[data-task-subtask-control="cancel-create"]')!;
  const clearBounds = clearButton.getBoundingClientRect(), inputBounds = clearInput.getBoundingClientRect();
  assert(clearBounds.left >= inputBounds.left && clearBounds.right <= inputBounds.right,
    "subtask clear must remain inside its reserved input slot");
  clearButton.click(); await wait();
  assert(clearInput.value === "" && document.activeElement === clearInput && subtaskCalls === beforeClearCalls
    && clearInput.getBoundingClientRect().width === clearWidth, "subtask draft clear mutated storage or reflowed/lost input");
  subtaskFail = true;
  const failedInput = await submitChild("Retain failed draft"); await wait();
  assert(failedInput.value === "Retain failed draft" && !failedInput.disabled && document.activeElement === failedInput,
    "uncommitted failure lost editable draft/focus");
  subtaskFail = false;
  await submitChild("Navigation ownership");
  const elsewhere = document.createElement("button"); elsewhere.textContent = "Outside focus owner";
  document.body.append(elsewhere); elsewhere.focus();
  releaseSubtask!(); await wait(); await wait(); await wait();
  assert(document.activeElement === elsewhere, "completed native response stole explicitly moved focus");
  elsewhere.remove();
  await submitChild("Committed stale details");
  subtaskRefreshFail = true; deferSubtaskReads = true;
  releaseSubtask!(); await wait(); await wait(); await wait();
  assert(!subtaskInput() && document.activeElement !== failedInput
    && container.textContent?.includes("panel is stale"), "committed refresh failure refocused stale editing state");
  const lateBoardDetails = subtaskReadWaiters.splice(0);
  assert(lateBoardDetails.length > 0, "Board partial-failure case did not defer authoritative detail reads");
  deferSubtaskReads = false;
  for (const read of lateBoardDetails) read.resolve(read.payload);
  await wait(); await wait(); await wait();
  const boardCommittedErrorRetained = !subtaskInput() && Boolean(container.textContent?.includes("panel is stale"));
  subtaskRefreshFail = false;
  // Dispose an outstanding request; its completion must not focus a new tree.
  renderBoard("subtask-disposal"); await wait(); await wait();
  container.querySelector<HTMLButtonElement>('[data-task-subtask-control="toggle"]')!.click(); await wait(); await wait();
  await submitChild("Disposed owner");
  flushSync(() => root.render(<button id="new-focus-owner">New owner</button>));
  const newOwner = container.querySelector<HTMLButtonElement>("#new-focus-owner")!; newOwner.focus();
  releaseSubtask!(); await wait(); await wait();
  assert(document.activeElement === newOwner, "disposed subtask response stole replacement focus");
  assert(new Set(ownedSubtasks.map(child => child.id)).size === ownedSubtasks.length,
    "subtask capture fixture lost independent child identities");

  // Actual option projection, approved icon/initial consumer, and scope owner.
  lists = [{ id, title: "Glyph list", color: "#48d6c5", iconId: BUILTIN_LIST_ICONS[0].id },
    { id: "badge-second", title: "Second", color: "#b7d96d" },
    { id: "badge-third", title: "Third", color: "#de8db3" }];
  function BadgeBoardHarness() {
    const [target, setTarget] = useState<ListBoardRequestTarget>({ kind: "list", id });
    return <ListBoard target={target} onTargetChange={setTarget} />;
  }
  flushSync(() => root.render(<BadgeBoardHarness />)); await wait(); await wait();
  const badgeTrigger = () => container.querySelector<HTMLButtonElement>('[aria-label="Planning list"]')!;
  assert(badgeTrigger().querySelector('.board-list-picker__badge svg'), "Board dropped authoritative built-in icon metadata");
  badgeTrigger().click(); await wait();
  const boardBadgeOptions = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'));
  assert(boardBadgeOptions.length === 4 && boardBadgeOptions[0].querySelectorAll('.board-list-picker__badge').length === 2
    && boardBadgeOptions[0].querySelector('.board-list-picker__remaining-count')?.textContent === "+1"
    && boardBadgeOptions[1].querySelector('.board-list-picker__badge svg')
    && boardBadgeOptions[2].querySelector('.board-list-picker__badge')?.textContent === "S",
    "Board listbox lost icon/initial/AllLists remaining-count grammar");
  for (const badge of container.querySelectorAll<HTMLElement>('.board-list-picker__badge')) {
    const rect = badge.getBoundingClientRect();
    assert(rect.width >= 18 && rect.height >= 18 && Math.abs(rect.width - rect.height) <= 1,
      "Board source badges regressed to dots or distorted images");
  }
  boardBadgeOptions[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
  assert(document.activeElement === boardBadgeOptions[0], "Board Home did not reach AllLists");
  boardBadgeOptions[0].click(); await wait(); await wait();
  assert(badgeTrigger().textContent?.includes("All Lists") && !container.querySelector('[data-board-add-task]'),
    "Board AllLists scope failed or permitted owned-list creation");
  badgeTrigger().click(); await wait();
  container.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]')[1].click(); await wait(); await wait();
  assert(badgeTrigger().querySelector('.board-list-picker__badge svg') && container.querySelector('[data-board-add-task]'),
    "Board selected list/icon failed to return after AllLists");

  // Focus owns its toolbar and its minimal stylesheet; the shared input must
  // not depend on Board CSS specificity or reveal a second summary header.
  boardTasks = [tasks[0]];
  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
    task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false} /></div>));
  const boardOnlyStyles: Array<{ rule: CSSStyleRule; css: string }> = [];
  for (const sheet of Array.from(document.styleSheets)) for (const rule of Array.from(sheet.cssRules)) {
    if (rule instanceof CSSStyleRule && rule.selectorText.includes(".list-board-task__subtask")
      && !rule.selectorText.includes(".focus-panel__subtasks")) {
      boardOnlyStyles.push({ rule, css: rule.style.cssText });
      rule.style.cssText = "";
    }
  }
  assert(boardOnlyStyles.length > 0, "Focus isolation test did not remove any Board-only style dependency");
  let partialFocusErrorRetained = false;
  try {
  container.querySelector<HTMLButtonElement>('[data-focus-subtask-control="toggle"]')!.click(); await wait(); await wait();
  const panelInput = await submitChild("Panel shared keyboard create");
  assert(panelInput.disabled, "Focus shared create did not acquire native pending");
  releaseSubtask!(); await wait(); await wait(); await wait();
  assert(subtaskInput() === panelInput && !panelInput.disabled && panelInput.value === "" && document.activeElement === panelInput,
    "Focus shared input lost repeat-ready focus after real authoritative refresh");
  await verifyExternalSubtasks("Focus");
  const panelHeader = container.querySelector<HTMLElement>('[data-task-subtask-header]')!;
  assert(getComputedStyle(panelHeader).display === "none", "Focus revealed duplicate Board summary controls");
  const panelClear = container.querySelector<HTMLButtonElement>('[data-task-subtask-control="cancel-create"]')!.getBoundingClientRect();
  const panelBounds = panelInput.getBoundingClientRect();
  assert(panelClear.left >= panelBounds.left && panelClear.right <= panelBounds.right
    && panelClear.top >= panelBounds.top && panelClear.bottom <= panelBounds.bottom,
    "Focus scoped CSS displaced the shared in-field clear");
  await submitChild("Focus committed partial refresh failure");
  subtaskRefreshFail = true; deferSubtaskReads = true;
  releaseSubtask!(); await wait(); await wait(); await wait();
  assert(container.querySelector('[data-focus-subtask-refresh-blocked="true"]')
    && container.textContent?.includes("authoritative Focus progress could not refresh"),
    "Focus committed partial failure did not expose blocked error state");
  const lateFocusDetails = subtaskReadWaiters.splice(0);
  assert(lateFocusDetails.length > 0, "Focus partial-failure case did not defer authoritative detail reads");
  deferSubtaskReads = false;
  for (const read of lateFocusDetails) read.resolve(read.payload);
  await wait(); await wait(); await wait();
  partialFocusErrorRetained = Boolean(container.querySelector('[data-focus-subtask-refresh-blocked="true"]'))
    && Boolean(container.textContent?.includes("authoritative Focus progress could not refresh"));
  subtaskRefreshFail = false;
  } finally {
    for (const { rule, css } of boardOnlyStyles) rule.style.cssText = css;
  }

  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks key="fresh-owner-race"
    task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false} expanded /></div>));
  await wait(); await wait();
  // Keep the same component instance while its task owner changes; reject
  // the old owner's late payload and clean the event listener on disposal.
  deferSubtaskReads = true;
  await emitBoardInvalidated(); await wait();
  const oldOwnerRead = subtaskReadWaiters.shift()!;
  assert(oldOwnerRead, "Focus owner test needs an in-flight authoritative detail read");
  deferSubtaskReads = false;
  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
    key="fresh-owner-race" task={tasks[1]} target={{ kind: "list", id }} fixtureMode={false} expanded /></div>));
  await wait(); await wait();
  oldOwnerRead.resolve(oldOwnerRead.payload); await wait(); await wait();
  assert(!container.querySelector('[data-subtask-id]') && !container.textContent?.includes("Latest Focus"),
    "old task detail crossed into the new Focus owner");
  const detailListeners = () => [...listeners.values()].filter(listener => listener.event === "board-data-invalidated").length;
  const beforeDispose = detailListeners();
  deferSubtaskReads = true; await emitBoardInvalidated(); await wait();
  const disposedSubtaskRead = subtaskReadWaiters.shift()!;
  flushSync(() => root.render(<div>Disposed subtask owner</div>)); await wait();
  deferSubtaskReads = false; disposedSubtaskRead.reject(new Error("disposed detail read failure")); await wait(); await wait();
  assert(detailListeners() === beforeDispose - 1 && container.textContent === "Disposed subtask owner",
    "disposed subtask listener/read changed the next owner or leaked");

  // The same production data consumer serves expanded Floating Timer; its
  // separate visual editor must receive same-count invalidations as well.
  flushSync(() => root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
    task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false} presentation="floating" expanded /></div>));
  await wait(); await wait();
  ownedSubtasks[0] = { ...ownedSubtasks[0], title: "Floating external rename" };
  await emitBoardInvalidated(); await wait(); await wait();
  assert(container.querySelector('[data-floating-subtask-id]')?.textContent?.includes("Floating external rename"),
    "expanded Floating Timer retained stale shared child data");

  // A transition must block both editing and staging, without clearing either
  // shared draft. Re-render the same owner to model a pending transition.
  const renderFloatingSubtasks = (interactionPending: boolean) => flushSync(() =>
    root.render(<div style={{ width: 300 }}><FocusLiveSubtasks
      task={tasks[0]} target={{ kind: "list", id }} fixtureMode={false}
      presentation="floating" expanded interactionPending={interactionPending} /></div>));
  const floatingCreateInput = () => container.querySelector<HTMLInputElement>('.floating-timer-foundation__subtask-create input')!;
  const floatingRenameInput = () => container.querySelector<HTMLInputElement>('[data-floating-subtask-action="title-input"]')!;
  const enterFloatingDraft = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  container.querySelector<HTMLButtonElement>('[data-floating-subtask-control="add"]')!.click();
  container.querySelector<HTMLButtonElement>('[data-floating-subtask-action="edit"]')!.click();
  await wait(); await wait();
  enterFloatingDraft(floatingCreateInput(), "Pending create draft");
  enterFloatingDraft(floatingRenameInput(), "Pending rename draft");
  await wait(); await wait();
  const draftRevisionBeforeTransition = titleDraftRevision;
  renderFloatingSubtasks(true);
  await wait();
  assert(floatingCreateInput().disabled && floatingRenameInput().disabled,
    "pending Floating transition did not disable both shared text fields");
  assert(container.querySelector<HTMLButtonElement>('[data-floating-subtask-action="save-edit"]')?.disabled
    && container.querySelector<HTMLButtonElement>('[data-floating-subtask-action="cancel-edit"]')?.disabled,
    "pending transition left rename commit/discard available");
  assert(titleDraftRevision === draftRevisionBeforeTransition,
    "transition must not stage, clear or commit a draft");
  renderFloatingSubtasks(false);
  await wait();
  assert(!floatingCreateInput().disabled && !floatingRenameInput().disabled
    && floatingCreateInput().value === "Pending create draft"
    && floatingRenameInput().value === "Pending rename draft",
    "transition changed or discarded an existing shared draft");
  // Explicitly discard the two fixture drafts so later scenarios stay isolated.
  container.querySelector<HTMLButtonElement>('[data-floating-subtask-action="cancel-edit"]')!.click();
  await wait(); await wait();
  enterFloatingDraft(floatingCreateInput(), "");
  await wait(); await wait();

  assert(boardCommittedErrorRetained && partialFocusErrorRetained,
    "late detail read erased committed-refresh failure: " + JSON.stringify({ boardCommittedErrorRetained, partialFocusErrorRetained }));
  // Real ListBoard delete authority, not a presentation-only imitation.
  lists = [{ id, title: "Original" }, { id: "other", title: "Other" }]; boardTasks = [tasks[0], tasks[1]];
  renderBoard("delete"); await wait(); await wait();
  const actionTrigger = () => container.querySelector<HTMLButtonElement>('[aria-label="Task actions"]')!;
  const menu = () => container.querySelector<HTMLElement>('[role="menu"][data-open="true"]')!;
  const openDelete = async () => {
    actionTrigger().click(); await wait();
    const cardMetadata = Array.from(container.querySelectorAll<HTMLElement>('[data-board-task="task-card"]')).map(card => ({
      id: card.dataset.taskId, text: card.querySelector('.list-board-task__meta')!.textContent,
      height: card.getBoundingClientRect().height,
      metadataTop: card.querySelector('.list-board-task__meta')!.getBoundingClientRect().top,
    }));
    assert(Array.from(menu().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map(button => button.textContent).join("|")
      === "Schedule|Change List|Duplicate|Delete", "source menu order differs");
    const zoom = Number(container.style.zoom) || 1;
    // Layout dimensions exclude the menu's finite opening scale animation.
    const restingMenu = { width: menu().offsetWidth, height: menu().offsetHeight };
    for (const row of menu().querySelectorAll<HTMLElement>('[role="menuitem"]')) {
      const style = getComputedStyle(row);
      const height = row.getBoundingClientRect().height / zoom;
      assert(height >= 30 && height <= 36 && style.backgroundColor === "rgba(0, 0, 0, 0)",
        "source menu row uses raised/oversized button styling: " + JSON.stringify({ height, background: style.backgroundColor }));
    }
    const deletion = Array.from(menu().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(button => button.textContent === "Delete")!;
    deletion.click(); await wait();
    await new Promise<void>(resolve => setTimeout(resolve, 250));
    assert(menu() && menu().querySelector('[data-task-delete-confirm="inline"]'), "confirmation left source menu container");
    const confirmationBounds = { width: menu().offsetWidth, height: menu().offsetHeight };
    assert(Math.abs(confirmationBounds.width - restingMenu.width) <= 1
      && Math.abs(confirmationBounds.height - restingMenu.height) <= 1,
      "inline confirmation changed source menu geometry: " + JSON.stringify({ before: restingMenu, after: confirmationBounds }));
    assert(menu().querySelectorAll('[role="separator"]').length === 1
      && getComputedStyle(menu().querySelector('[data-task-delete-confirm]')!).borderTopStyle === "none",
      "inline confirmation duplicated the destructive separator");
    const confirmStyle = getComputedStyle(menu().querySelector('[data-task-delete-control="confirm"]')!);
    const cancelStyle = getComputedStyle(menu().querySelector('[data-task-delete-control="cancel"]')!);
    assert(confirmStyle.backgroundColor === "rgba(0, 0, 0, 0)" && cancelStyle.backgroundColor === "rgba(0, 0, 0, 0)"
      && confirmStyle.color !== cancelStyle.color, "source inline confirm/cancel lost plain destructive/neutral styling");
    assert(menu().textContent?.includes("Schedule") && menu().textContent?.includes("Change List") && menu().textContent?.includes("Duplicate"), "source sibling rows disappeared");
    assert(menu().querySelector('svg'), "trash glyph missing");
    const popup = menu();
    const bounds = popup.getBoundingClientRect();
    for (let y = bounds.top + 8; y < bounds.bottom - 8; y += 8) {
      for (let x = bounds.left + 8; x < bounds.right - 8; x += 12) {
        const hit = document.elementFromPoint(x, y);
        assert(hit && popup.contains(hit), "retained menu is occluded at " + JSON.stringify({ x, y, hit: hit?.outerHTML.slice(0, 160) }));
      }
    }
    for (const before of cardMetadata) {
      const card = container.querySelector<HTMLElement>('[data-task-id="' + before.id + '"]')!;
      assert(card.querySelector('.list-board-task__meta')!.textContent === before.text,
        "delete confirmation removed underlying task metadata");
      assert(Math.abs(card.getBoundingClientRect().height - before.height) <= 1
        && Math.abs(card.querySelector('.list-board-task__meta')!.getBoundingClientRect().top - before.metadataTop) <= 1,
        "delete confirmation reflowed underlying task card");
      assert(Array.from(card.querySelectorAll<HTMLButtonElement>('[data-task-title-control="open"], [data-task-metric-control="open"], [data-task-schedule-control="open"], [data-task-completion-control="complete"]'))
        .every(button => button.disabled), "retained task controls remain interactive during confirmation");
    }
    assert(document.activeElement === menu().querySelector('[data-task-delete-control="confirm"]'), "confirm keyboard focus missing: "
      + document.activeElement?.outerHTML.slice(0, 220));
  };
  for (const zoom of [1, 1.25]) {
    container.style.zoom = String(zoom); await wait();
    await openDelete();
    menu().querySelector<HTMLButtonElement>('[data-task-delete-control="cancel"]')!.click(); await wait();
    assert(deleteCalls === 0 && boardTasks.length === 2 && menu().textContent?.includes("Delete"), "cancel mutated task or failed to restore Delete row");
    menu().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await wait();
  }
  container.style.zoom = "1";
  await openDelete();
  menu().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await wait();
  assert(deleteCalls === 0 && !menu() && document.activeElement === actionTrigger(), "Escape did not cancel/restore trigger focus");
  await openDelete();
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait();
  assert(!menu() && deleteCalls === 0, "outside dismissal retained hidden confirmation or mutated task");
  await openDelete(); deleteFailure = true;
  menu().querySelector<HTMLButtonElement>('[data-task-delete-control="confirm"]')!.click(); await wait();
  assert(menu().querySelector('[role="alert"]') && boardTasks.length === 2, "delete failure lost menu/error or mutated identity");
  deleteFailure = false;
  const confirm = menu().querySelector<HTMLButtonElement>('[data-task-delete-control="confirm"]')!;
  confirm.click(); confirm.click(); await wait();
  assert(deleteCalls === 2 && confirm.disabled, "pending Confirm duplicated mutation");
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait();
  assert(menu(), "pending destructive commit dismissed its feedback");
  deferredDelete!(); await wait(); await wait();
  assert(boardTasks.length === 1 && boardTasks[0].id === tasks[1].id, "confirmed delete did not preserve independent task identity");
  await openDelete(); // Leave the source comparison state visible in the capture.
  await new Promise<void>(resolve => setTimeout(resolve, 250));
  return { ...nativeHandoff, ...historyUndo, shortSessionExactReceipt: true, catalogCommittedCrud: true, catalogStaleResponsesRejected: true, focusBoardStaleResponsesRejected: true, catalogEntryReconciled: true,
    catalogSelectedRecovery: true, catalogNoPolling: true, catalogDisposedResponseIgnored: true,
    focusTargetRemountPreserved: true, focusInvalidTargetOwnerFallback: true, focusSuccessNextTaskScoped: true,
    queueLastRowReachable: true, queueMenuReachable: true, queueHeaderStable: true, queueNoHorizontalOverflow: true, queueGeometries: geometries,
    focusAddEditorFullyVisible: true, productionShellViewportContained: true,
    pointerDragCrossLane: true, pointerDragSameLane: true, pointerDragIdentityPreserved: true,
    pointerDragCancellationSafe: true, pointerDragThresholdSafe: true, pointerDragInteractiveGuard: true, pointerDragScheduledGuard: true, pointerDragCleanup: true, keyboardReorderPreserved: true,
    deleteMenuRetained: true, deleteMenuUnobscured: true, deleteCardMetadataStable: true, deleteCancelAndDismissSafe: true, deleteFailureRetrySafe: true,
    deletePendingExactlyOnce: true, deleteIndependentIdentityPreserved: true,
    sourceMenuCompactPlain: true, deleteConfirmationGeometryStable: true, sourceEmptyAllFourLanes: true,
    sourceCreateTitleLabel: true, sourceBottomCreateNewestFirst: true, sourceCreateFormPositionStable: true,
    sourceCreateIndependentIdentities: true, quickClearNativeCommandAndRefresh: true,
    subtaskRepeatFocusAfterNativeRefresh: true, subtaskFailureDraftAndFocus: true,
    subtaskExplicitFocusOwnership: true, subtaskStaleRefreshFailClosed: true, subtaskDisposedFocusSafe: true,
    boardListGlyphsAndScope: true, subtaskInFieldClearStable: true, focusSharedSubtaskInput: true,
    subtaskCrossWindowCreate: true, subtaskCrossWindowSameCount: true, subtaskCrossWindowDraftPreserved: true,
    subtaskReadOrderAndErrorSafe: true, subtaskOwnerAndDisposalSafe: true, subtaskFloatingInvalidation: true, subtaskCommittedErrorRetained: true,
    doneDateHeadingSourceGrammar: true, doneDateHeadingNarrowContainment: true, doneDateHeadingIdentityPreserved: true,
    archiveCardSourceComposition: true, archiveCardKeyboardStable: true, archiveCardLifecycleSafe: true };
}
