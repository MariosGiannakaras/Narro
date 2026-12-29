import { invoke } from "@tauri-apps/api/core";

export type ReportSessionKind = "work" | "break";
export type ReportSessionSource = "focus" | "manual" | "edit";

export type ReportRange = {
  startAt: string;
  endAt: string;
  listIds: string[];
};

export type ReportSession = {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  listId: string | null;
  listTitle: string | null;
  kind: ReportSessionKind;
  source: ReportSessionSource;
  startedAt: string;
  endedAt: string;
  durationSeconds: string;
  updatedAt: string;
  taskArchived: boolean;
  listArchived: boolean;
};

export type ReportCompletedTask = {
  taskId: string;
  listId: string;
  taskTitle: string;
  listTitle: string;
  estSeconds: number | null;
  /** Optional for existing visual fixtures; present in native report payloads. */
  originalEstSeconds?: number | null;
  originalEstState?: "legacy_unknown" | "pending" | "known" | "unestimated";
  completedAt: string;
  timeTakenSeconds: string;
  taskArchived: boolean;
  listArchived: boolean;
};

export type ReportTimeInterval = {
  id: string;
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: string | null;
  creditedSeconds: string;
  observed: boolean;
};

export type ReportTimeBasis = {
  sessions: {
    session: ReportSession;
    originalSource: "focus" | "manual" | "unknown";
    legacy: boolean;
    startInRange: boolean;
    unallocatedSeconds: string;
    intervals: ReportTimeInterval[];
  }[];
  adjustments: {
    id: string;
    taskId: string;
    listId: string;
    deltaSeconds: string;
    occurredAt: string;
    provenance: "manual" | "history_floor";
  }[];
};

export type ReportHistory = {
  /** Native P0a time basis. Older visual fixtures omit it. */
  timeBasis?: ReportTimeBasis;
  range: ReportRange;
  sessions: ReportSession[];
  completedTasks: ReportCompletedTask[];
};

export type ReportOverviewSummary = {
  totalWorkDays: string;
  totalTasksDone: string;
  averageTasksPerWorkDay: number | null;
  totalTimeSeconds: string;
  averageTimePerWorkDaySeconds: number | null;
  averageTimePerTaskSeconds: number | null;
};

export type ReportPeriodCredit = {
  observedWorkSeconds: string;
  unallocatedWorkSeconds: string;
  observedBreakSeconds: string;
  unallocatedBreakSeconds: string;
  adjustmentSeconds: string;
  correctedWorkSeconds: string;
};

export type ReportDailySeriesPoint = {
  periodCredit?: ReportPeriodCredit;
  localDate: string;
  taskSeconds: string;
  breakSeconds: string;
  totalSeconds: string;
};

export type ReportProductiveSummary = {
  localHourStart: number | null;
  weekdayFromMonday: number | null;
  monthKey: string | null;
};

export type ReportTimeByListRow = {
  listId: string;
  listTitle: string;
  workSeconds: string;
};

export type ReportCompletionTimingKind = "early" | "on_time" | "late";

export type ReportCompletionTiming = {
  kind: ReportCompletionTimingKind;
  differenceSeconds: string;
};

export type ReportDoneTaskInsight = {
  task: ReportCompletedTask;
  timing: ReportCompletionTiming | null;
};

export type ReportPunctualitySummary = {
  earlySeconds: string;
  lateSeconds: string;
  earlyPercent: number | null;
  latePercent: number | null;
};

export type ReportPlanningAccuracy = {
  earlyCount: string;
  withinCount: string;
  lateCount: string;
  eligibleCount: string;
  excludedCount: string;
};

export type ReportFocusPatterns = {
  weekdayAverageSeconds: (number | null)[];
  weekdayDayCounts: string[];
  observedWorkByHour: string[];
  workStartsByHour: string[];
};

export type ReportActivityDay = {
  localDate: string;
  workSeconds: string;
  completedTasks: string;
  workStarts: string;
  habitCompleted: string;
  habitScheduled: string;
};

export type ReportActivityCalendar = { year: number; days: ReportActivityDay[] };

export type ReportPlannedActualDay = {
  localDate: string;
  plannedMs: string;
  coveredMs: string;
  observedWorkSeconds: string;
  unallocatedWorkSeconds: string;
  adjustmentSeconds: string;
  differenceMs: string;
};

export type ReportComparisonMetrics = {
  correctedWorkSeconds: string;
  completedTasks: string;
  meanObservedSessionSeconds: number | null;
  observedSessionCount: string;
  accuracyPercent: number | null;
  accuracyEligibleCount: string;
};
export type ReportPeriodComparison = {
  previousStartAt: string;
  previousEndAt: string;
  current: ReportComparisonMetrics;
  previous: ReportComparisonMetrics;
  workDeltaSeconds: string;
  completedDelta: string;
  meanSessionDeltaSeconds: number | null;
  accuracyDeltaPp: number | null;
};
export type ReportHabitBucket = { key: string; completed: string; scheduled: string };
export type ReportHabitAnalytics = {
  id: string; name: string; listTitle: string; retired: boolean;
  completed: string; scheduled: string; consistencyPercent: number | null;
  currentStreak: string; longestStreak: string; recordedWorkSeconds: string;
  days: ReportHabitBucket[]; weeks: ReportHabitBucket[]; months: ReportHabitBucket[];
};
export type ReportClassificationItem = { id: string; name: string };
export type ReportClassificationOptions = { tags: ReportClassificationItem[]; folders: ReportClassificationItem[] };
export type ReportClassificationTimeRow = { id: string | null; name: string; workSeconds: string };
export type ReportClassifiedTime = { tags: ReportClassificationTimeRow[]; folders: ReportClassificationTimeRow[] };
export type ReportOverview = {
  classification?: ReportClassificationOptions;
  classifiedTime?: ReportClassifiedTime;
  habits?: ReportHabitAnalytics[];
  comparison?: ReportPeriodComparison | null;
  plannedActual?: ReportPlannedActualDay[];
  activityCalendar?: ReportActivityCalendar | null;
  periodCredit?: ReportPeriodCredit;
  focusPatterns?: ReportFocusPatterns;
  planningAccuracy?: ReportPlanningAccuracy;
  summary: ReportOverviewSummary;
  dailySeries: ReportDailySeriesPoint[];
  productive: ReportProductiveSummary;
  timeByList: ReportTimeByListRow[];
  doneTasks: ReportDoneTaskInsight[];
  punctuality: ReportPunctualitySummary;
};

export type ReportSessionsSummary = {
  totalFocusSeconds: string;
  totalTasks: string;
  totalSessions: string;
};

export type ReportSessionsRow = {
  periodSeconds?: string | null;
  unallocatedPeriodSeconds?: string | null;
  session: ReportSession;
  taskSessionOrdinal: string | null;
};

export type ReportSessions = {
  classification?: ReportClassificationOptions;
  periodCredit?: ReportPeriodCredit;
  adjustments?: ReportTimeBasis["adjustments"];
  summary: ReportSessionsSummary;
  rows: ReportSessionsRow[];
};

export type ReportTaskSessionsDetail = {
  taskId: string;
  taskTitle: string;
  listId: string;
  listTitle: string;
  taskArchived: boolean;
  listArchived: boolean;
  totalFocusSeconds: string;
  totalSessions: string;
  rows: ReportSessionsRow[];
};

export type ReportSessionMutation = {
  affectedTaskIds?: string[];
  id: string;
  taskId: string | null;
  kind: ReportSessionKind;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: string;
  source: ReportSessionSource;
  createdAt: string;
  updatedAt: string;
};

export type GetReportHistoryRequest = {
  tagIds?: string[];
  folderIds?: string[];
  startAt: string;
  endAt: string;
  listIds: string[];
};

export type GetReportOverviewRequest = {
  tagIds?: string[];
  folderIds?: string[];
  startAt: string;
  endAt: string;
  listIds: string[];
  displayTimezone: string;
};

export type GetReportSessionsRequest = {
  tagIds?: string[];
  folderIds?: string[];
  startAt: string;
  endAt: string;
  listIds: string[];
  showBreakSessions: boolean;
};

export type GetReportTaskSessionsRequest = {
  taskId: string;
};

export type CreateManualReportSessionRequest = {
  taskId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
};

export type SessionHistoryRow = {
  session: ReportSessionMutation;
  originalSource: "focus" | "manual" | "unknown";
  legacy: boolean;
  unallocatedSeconds: string;
  requiresContinuousReplacement: boolean;
  intervals: ReportTimeInterval[];
};

export type TaskTimeHistory = {
  taskId: string;
  timeTakenSeconds: string;
  sessions: SessionHistoryRow[];
  adjustments: {
    id: string;
    deltaSeconds: string;
    occurredAt: string | null;
    provenance: string;
  }[];
};

export function getTaskTimeHistory(taskId: string): Promise<TaskTimeHistory> {
  return invoke<TaskTimeHistory>("get_task_time_history", { taskId });
}

export function getSessionHistory(sessionId: string): Promise<SessionHistoryRow> {
  return invoke<SessionHistoryRow>("get_session_history", { sessionId });
}

export type EditReportSessionRequest = {
  /** Explicit review and replacement of a non-contiguous/uncertain session. */
  replaceUncertain?: boolean;
  sessionId: string;
  expectedUpdatedAt: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
};

export type DeleteReportSessionRequest = {
  sessionId: string;
  expectedUpdatedAt: string;
};

export type ReportExportResult = {
  path: string;
  rowCount: string;
};

export type ReportPdfExportResult = {
  path: string;
};

export type ExportReportOverviewPdfRequest = {
  startAt: string;
  endAt: string;
  displayTimezone: string;
};

export function getReportHistory(request: GetReportHistoryRequest): Promise<ReportHistory> {
  return invoke<ReportHistory>("get_report_history", request);
}

export function getReportOverview(request: GetReportOverviewRequest): Promise<ReportOverview> {
  return invoke<ReportOverview>("get_report_overview", request);
}

export function getReportSessions(request: GetReportSessionsRequest): Promise<ReportSessions> {
  return invoke<ReportSessions>("get_report_sessions", request);
}

export function exportReportOverviewPdf(
  request: ExportReportOverviewPdfRequest,
): Promise<ReportPdfExportResult> {
  return invoke<ReportPdfExportResult>("export_report_overview_pdf", request);
}

export function exportReportSessionsCsv(
  request: GetReportSessionsRequest,
  displayTimezone: string,
): Promise<ReportExportResult> {
  return invoke<ReportExportResult>("export_report_sessions_csv", { ...request, displayTimezone });
}

export function getReportTaskSessions(
  request: GetReportTaskSessionsRequest,
): Promise<ReportTaskSessionsDetail> {
  return invoke<ReportTaskSessionsDetail>("get_report_task_sessions", request);
}

export function createManualReportSession(
  request: CreateManualReportSessionRequest,
): Promise<ReportSessionMutation> {
  return invoke<ReportSessionMutation>("create_manual_report_session", request);
}

export function editReportSession(
  request: EditReportSessionRequest,
): Promise<ReportSessionMutation> {
  return invoke<ReportSessionMutation>("edit_report_session", request);
}

export function deleteReportSession(
  request: DeleteReportSessionRequest,
): Promise<ReportSessionMutation> {
  return invoke<ReportSessionMutation>("delete_report_session", request);
}

export type HistoryMoveTarget = { taskId: string; title: string; listTitle: string };
export type HistoryMovePreview = {
  sessionId: string; expectedUpdatedAt: string; sourceTaskId: string; destinationTaskId: string;
  sourceTaskVersion: string; destinationTaskVersion: string;
  sourceBeforeSeconds: string; sourceAfterSeconds: string;
  destinationBeforeSeconds: string; destinationAfterSeconds: string;
  sourceBalanceSeconds: string; destinationBalanceSeconds: string; floorDeltaSeconds: string;
};
export function getHistoryMoveTargets(): Promise<HistoryMoveTarget[]> {
  return invoke("get_history_move_targets");
}
export function previewReportSessionMove(request: {sessionId: string; expectedUpdatedAt: string; destinationTaskId: string}): Promise<HistoryMovePreview> {
  return invoke("preview_report_session_move", request);
}
export function splitReportSession(request: {sessionId: string; expectedUpdatedAt: string; splitAt: string}): Promise<ReportSessionMutation> {
  return invoke("split_report_session", request);
}
export function moveReportSession(request: {sessionId: string; expectedUpdatedAt: string; destinationTaskId: string; preview: HistoryMovePreview; confirmFloor: boolean}): Promise<ReportSessionMutation> {
  return invoke("move_report_session", request);
}
