import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { validateReportPrintLayout } from "./reportPrintLayoutRegression";
import { createRoot } from "react-dom/client";
import "./App.css";
import {
  ReportsOverviewView,
  type ReportsCalendarMonth,
  type ReportsChartDay,
  type ReportsDoneTask,
  type ReportsListOption,
  type ReportsListTime,
  type ReportsMetric,
} from "./ReportsOverviewView";
import {
  ReportAddSessionDialog,
  ReportTaskSessionsDialog,
  focusableDialogElements,
  ReportsSessionsView,
  type ReportsSessionViewRow,
  type ReportsTaskDetailView,
} from "./ReportsSessionsView";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "light" ? "light" : "dark";
const requestedMode = params.get("mode");
const mode = [
  "overview",
  "list-filter",
  "date-picker",
  "series-toggle",
  "chart-containment",
  "lower",
  "sessions-empty",
  "sessions-populated",
  "sessions-detail",
  "sessions-add",
  "sessions-add-keyboard",
  "sessions-detail-keyboard",
].includes(requestedMode ?? "")
  ? requestedMode!
  : "overview";

document.documentElement.dataset.theme = theme;
document.documentElement.dataset.reportsFixtureMode = mode;
const pdfDayCount = Number(params.get("pdfDays"));
const canonicalFixture = params.get("period") === "canonical";
const fixtureCredit = { observedWorkSeconds: "110", unallocatedWorkSeconds: "20",
  adjustmentSeconds: "-15", correctedWorkSeconds: "115", observedBreakSeconds: "30", unallocatedBreakSeconds: "0" };
const fixtureClassification = { tags: [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }], folders: [{ id: "f", name: "Folder" }] };
const fixtureClassifiedTime = { tags: [{ id: "a", name: "Alpha", workSeconds: "110" }, { id: "b", name: "Beta", workSeconds: "110" }], folders: [{ id: "f", name: "Folder", workSeconds: "110" }] };
const fixtureHabits = [{
  id: "read", name: "Read", listTitle: "Study", retired: false, completed: "3", scheduled: "4",
  consistencyPercent: 75, currentStreak: "2", longestStreak: "3", recordedWorkSeconds: "110",
  days: [{ key: "2026-09-29", completed: "1", scheduled: "2" }, { key: "2026-09-30", completed: "2", scheduled: "2" }],
  weeks: [{ key: "2026-09-28", completed: "3", scheduled: "4" }],
  months: [{ key: "2026-09", completed: "3", scheduled: "4" }],
}];
const fixtureComparison = {
  previousStartAt: "2026-09-28T00:00:00Z", previousEndAt: "2026-09-30T00:00:00Z",
  current: { correctedWorkSeconds: "115", completedTasks: "2", meanObservedSessionSeconds: 55, observedSessionCount: "2", accuracyPercent: 75, accuracyEligibleCount: "4" },
  previous: { correctedWorkSeconds: "200", completedTasks: "1", meanObservedSessionSeconds: 60, observedSessionCount: "1", accuracyPercent: 50, accuracyEligibleCount: "2" },
  workDeltaSeconds: "-85", completedDelta: "1", meanSessionDeltaSeconds: -5, accuracyDeltaPp: 25,
};
const fixturePlannedActual = [
  { localDate: "2026-09-30", plannedMs: "7200000", coveredMs: "5400000", observedWorkSeconds: "110",
    unallocatedWorkSeconds: "20", adjustmentSeconds: "-15", differenceMs: "-7090000" },
  { localDate: "2026-10-01", plannedMs: "0", coveredMs: "0", observedWorkSeconds: "0",
    unallocatedWorkSeconds: "0", adjustmentSeconds: "0", differenceMs: "0" },
];
const fixtureActivity = {
  year: 2028,
  days: Array.from({ length: 366 }, (_, index) => ({
    localDate: new Date(Date.UTC(2028, 0, index + 1)).toISOString().slice(0, 10),
    workSeconds: index === 0 ? "110" : "0", completedTasks: index === 0 ? "2" : "0",
    workStarts: index === 0 ? "1" : "0", habitCompleted: index === 0 ? "1" : "0", habitScheduled: index === 0 ? "2" : "0",
  })),
};
const fixturePatterns = {
  weekdayAverageSeconds: [0, 40, 90, null, null, null, null],
  weekdayDayCounts: ["1", "1", "1", "0", "0", "0", "0"],
  observedWorkByHour: Array.from({ length: 24 }, (_, hour) => hour === 9 ? "35" : hour === 10 ? "75" : "0"),
  workStartsByHour: Array.from({ length: 24 }, (_, hour) => hour === 9 ? "1" : "0"),
};
if ([8, 31, 61, 91].includes(pdfDayCount)) document.documentElement.dataset.reportPdfExport = "true";
document.body.classList.add("visual-fixture-body");

const metrics: ReportsMetric[] = [
  { label: "Total work days", value: "8", detail: "8 active days" },
  { label: "Total tasks done", value: "6", detail: "0.8 avg / active day" },
  { label: "Total time worked", value: "7hr 40min", detail: "58min avg / active day" },
  { label: "Avg. Time per task", value: "1hr 17min", detail: "includes partial tasks" },
];

const chartDays: ReportsChartDay[] = [
  { id: "aug-07", label: "Fri 07, Aug", taskSeconds: 2400, breakSeconds: 600 },
  { id: "aug-08", label: "Sat 08, Aug", taskSeconds: 3900, breakSeconds: 900 },
  { id: "aug-09", label: "Sun 09, Aug", taskSeconds: 1200, breakSeconds: 300 },
  { id: "aug-10", label: "Mon 10, Aug", taskSeconds: 5400, breakSeconds: 1200 },
  { id: "aug-11", label: "Tue 11, Aug", taskSeconds: 3000, breakSeconds: 600 },
  { id: "aug-12", label: "Wed 12, Aug", taskSeconds: 4200, breakSeconds: 900 },
  { id: "aug-13", label: "Thu 13, Aug", taskSeconds: 4800, breakSeconds: 600 },
  { id: "aug-14", label: "Fri 14, Aug", taskSeconds: 2700, breakSeconds: 600 },
];

const containmentDays: ReportsChartDay[] = Array.from({ length: 90 }, (_, index) => ({
  id: `containment-day-${index}`,
  label: `Day ${index + 1}, September 2026`,
  taskSeconds: 1200 + index * 60,
  breakSeconds: 300,
}));

const listOptions: ReportsListOption[] = [
  { id: null, title: "All Lists", color: "#48d6c5" },
  { id: "job-preparation", title: "Job Preparation", color: "#b7d96d" },
  { id: "rearrange", title: "ReArrange", color: "#48d6c5" },
  { id: "study", title: "STUDY", color: "#83a6ff" },
];

const timeByList: ReportsListTime[] = [
  { id: "job-preparation", title: "Job Preparation", color: "#b7d96d", seconds: 13200 },
  { id: "rearrange", title: "ReArrange", color: "#48d6c5", seconds: 8400 },
  { id: "study", title: "STUDY", color: "#83a6ff", seconds: 6000 },
];

const doneTasks: ReportsDoneTask[] = [
  {
    id: "done-1",
    title: "Prepare interview notes",
    listTitle: "Job Preparation",
    listColor: "#b7d96d",
    completionLabel: "Aug 12, 2026",
    timeTakenLabel: "1hr 05min",
    punctuality: "early",
    varianceLabel: "10min early",
  },
  {
    id: "done-2",
    title: "Refactor local archive flow",
    listTitle: "ReArrange",
    listColor: "#48d6c5",
    completionLabel: "Aug 13, 2026",
    timeTakenLabel: "1hr 30min",
    punctuality: "late",
    varianceLabel: "15min late",
  },
  {
    id: "done-3",
    title: "Review study plan",
    listTitle: "STUDY",
    completionLabel: "Aug 14, 2026",
    timeTakenLabel: "45min",
    punctuality: "none",
  },
];

type CalendarCellTuple = [
  key: string,
  label: string,
  muted?: boolean,
  selected?: boolean,
  edge?: "start" | "end",
];

function calendarMonth(
  label: string,
  values: CalendarCellTuple[],
): ReportsCalendarMonth {
  const cells = values.map(([key, dayLabel, muted = false, selected = false, edge]) => ({
    key,
    label: dayLabel,
    muted,
    selected,
    edge,
  }));
  const weeks: ReportsCalendarMonth["weeks"] = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  return { label, weeks };
}

const august = calendarMonth("Aug 2026", [
  ["jul-26", "26", true], ["jul-27", "27", true], ["jul-28", "28", true], ["jul-29", "29", true], ["jul-30", "30", true], ["jul-31", "31", true], ["aug-01", "1"],
  ["aug-02", "2"], ["aug-03", "3"], ["aug-04", "4"], ["aug-05", "5"], ["aug-06", "6"], ["aug-07", "7", false, true, "start"], ["aug-08", "8", false, true],
  ["aug-09", "9", false, true], ["aug-10", "10", false, true], ["aug-11", "11", false, true], ["aug-12", "12", false, true], ["aug-13", "13", false, true], ["aug-14", "14", false, true, "end"], ["aug-15", "15"],
  ["aug-16", "16"], ["aug-17", "17"], ["aug-18", "18"], ["aug-19", "19"], ["aug-20", "20"], ["aug-21", "21"], ["aug-22", "22"],
  ["aug-23", "23"], ["aug-24", "24"], ["aug-25", "25"], ["aug-26", "26"], ["aug-27", "27"], ["aug-28", "28"], ["aug-29", "29"],
  ["aug-30", "30"], ["aug-31", "31"], ["sep-01-prev", "1", true], ["sep-02-prev", "2", true], ["sep-03-prev", "3", true], ["sep-04-prev", "4", true], ["sep-05-prev", "5", true],
]);

const september = calendarMonth("Sep 2026", [
  ["aug-30-next", "30", true], ["aug-31-next", "31", true], ["sep-01", "1"], ["sep-02", "2"], ["sep-03", "3"], ["sep-04", "4"], ["sep-05", "5"],
  ["sep-06", "6"], ["sep-07", "7"], ["sep-08", "8"], ["sep-09", "9"], ["sep-10", "10"], ["sep-11", "11"], ["sep-12", "12"],
  ["sep-13", "13"], ["sep-14", "14"], ["sep-15", "15"], ["sep-16", "16"], ["sep-17", "17"], ["sep-18", "18"], ["sep-19", "19"],
  ["sep-20", "20"], ["sep-21", "21"], ["sep-22", "22"], ["sep-23", "23"], ["sep-24", "24"], ["sep-25", "25"], ["sep-26", "26"],
  ["sep-27", "27"], ["sep-28", "28"], ["sep-29", "29"], ["sep-30", "30"], ["oct-01", "1", true], ["oct-02", "2", true], ["oct-03", "3", true],
  ["oct-04", "4", true], ["oct-05", "5", true], ["oct-06", "6", true], ["oct-07", "7", true], ["oct-08", "8", true], ["oct-09", "9", true], ["oct-10", "10", true],
]);

const sessionRows: ReportsSessionViewRow[] = [
  {
    id: "session-04",
    taskId: "task-roadmap",
    taskTitle: "Project roadmap video",
    listTitle: "Content",
    listColor: "#d986ff",
    kind: "work",
    ordinalLabel: "Session 04",
    dateKey: "2025-12-04",
    dateLabel: "Dec 04, 2025",
    startLabel: "3:54 PM",
    endLabel: "5:54 PM",
    endTimeValue: "17:54",
    durationLabel: "2hr",
    updatedAt: "2025-12-04T17:54:00Z",
  },
  {
    id: "session-03",
    taskId: "task-email",
    taskTitle: "Email newsletter",
    listTitle: "Blitzit",
    listColor: "#48d6c5",
    kind: "work",
    ordinalLabel: "Session 03",
    dateKey: "2025-12-04",
    dateLabel: "Dec 04, 2025",
    startLabel: "12:39 PM",
    endLabel: "2:51 PM",
    endTimeValue: "14:51",
    durationLabel: "2hr 11min",
    updatedAt: "2025-12-04T14:51:00Z",
    initiallyEditing: mode === "sessions-detail",
  },
  {
    id: "session-break",
    taskId: "task-email",
    taskTitle: "Break",
    listTitle: "Blitzit",
    listColor: "#48d6c5",
    kind: "break",
    ordinalLabel: null,
    dateKey: "2025-12-04",
    dateLabel: "Dec 04, 2025",
    startLabel: "12:20 PM",
    endLabel: "12:30 PM",
    endTimeValue: "12:30",
    durationLabel: "10min",
    updatedAt: "2025-12-04T12:30:00Z",
  },
  {
    id: "session-02",
    taskId: "task-email",
    taskTitle: "Email newsletter",
    listTitle: "Blitzit",
    listColor: "#48d6c5",
    kind: "work",
    ordinalLabel: "Session 02",
    dateKey: "2025-11-02",
    dateLabel: "Nov 02, 2025",
    startLabel: "7:19 PM",
    endLabel: "7:20 PM",
    endTimeValue: "19:20",
    durationLabel: "0min",
    updatedAt: "2025-11-02T19:20:00Z",
  },
];

const taskDetail: ReportsTaskDetailView = {
  taskId: "task-email",
  taskTitle: "Email newsletter",
  listTitle: "Blitzit",
  listColor: "#48d6c5",
  totalTime: "2hr 13min",
  totalSessions: "3",
  rows: [
    sessionRows[1],
    sessionRows[3],
    {
      ...sessionRows[3],
      id: "session-01",
      ordinalLabel: "Session 01",
      startLabel: "7:15 PM",
      endLabel: "7:16 PM",
      endTimeValue: "19:16",
      durationLabel: "1min",
      updatedAt: "2025-11-02T19:16:00Z",
      initiallyEditing: false,
    },
  ],
};

const addTasks = [
  {
    id: "task-finding30-long",
    listId: "work",
    listTitle: "Work",
    listColor: "#55c2d0",
    title: "Finding30LongUnbrokenTaskTitleABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    lane: "Today" as const,
  },
  { id: "task-roadmap", listId: "content", listTitle: "Content", listColor: "#8cdd6b", title: "Project roadmap video", lane: "Today" as const },
  { id: "task-report", listId: "work", listTitle: "Work", title: "Prepare weekly report", lane: "This Week" as const },
  { id: "task-ugc", listId: "content", listTitle: "Content", title: "Launch UGC campaign", lane: "Backlog" as const },
  { id: "task-car", listId: "personal", listTitle: "Personal", title: "Repair car", lane: "Today" as const },
  { id: "task-gift", listId: "personal", listTitle: "Personal", title: "Order a gift for Alex", lane: "Backlog" as const },
];

const addDraft = {
  taskId: "",
  dateKey: "2025-12-04",
  startTime: "15:54",
  endTime: "17:54",
  durationLabel: "2hr",
};

function ReportsAddSessionKeyboardFixture() {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState(addDraft);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const unrelatedRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // A pointer/programmatic click need not focus its opener. The modal must
    // return to the actual Add Session trigger, not the previous Back control.
    unrelatedRef.current?.focus();
    setOpen(true);
  }, []);

  return (
    <>
      <button ref={unrelatedRef} type="button" data-report-add-keyboard-unrelated="true">← Back</button>
      <button ref={triggerRef} type="button" data-report-add-keyboard-trigger="true" onClick={() => setOpen(true)}>
        + Add Session
      </button>
      <button
        type="button"
        hidden
        aria-pressed={pending}
        data-report-add-keyboard-pending="true"
        onClick={() => setPending((value) => !value)}
      >
        Toggle pending fixture
      </button>
      {open ? (
        <ReportAddSessionDialog
          returnFocusTarget={triggerRef.current}
          tasks={addTasks}
          draft={draft}
          pending={pending}
          error={null}
          onDraftChange={(next) => setDraft(next)}
          onClose={() => setOpen(false)}
          onCommit={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}


function ReportsDetailKeyboardFixture() {
  const [detailOpen, setDetailOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const detailOpenerRef = useRef<HTMLButtonElement | null>(null);
  const nestedOpenerRef = useRef<HTMLElement | null>(null);

  return (
    <>
      <ReportsSessionsView
        summary={{ totalTime: "2hr 13min", totalTasks: "1", totalSessions: "3" }}
        groups={[{ dateKey: "2025-12-04", label: "Dec 04, 2025", rows: taskDetail.rows }]}
        listLabel="All Lists"
        selectedListIds={[]}
        listOptions={listOptions}
        rangeLabel="Nov 27, 2025 – Dec 04, 2025"
        calendarMonths={[august, september]}
        showBreakSessions
        listFilterOpen={false}
        datePickerOpen={false}
        pendingSessionId={null}
        onOpenOverview={() => undefined}
        onOpenAddSession={() => undefined}
        onToggleBreakSessions={() => undefined}
        onToggleListFilter={() => undefined}
        onToggleListSelection={() => undefined}
        onToggleDatePicker={() => undefined}
        onSelectDatePreset={() => undefined}
        onSelectCalendarDay={() => undefined}
        onPreviousCalendarMonth={() => undefined}
        onNextCalendarMonth={() => undefined}
        onPreviousCalendarYear={() => undefined}
        onNextCalendarYear={() => undefined}
        onCancelDateRange={() => undefined}
        onApplyDateRange={() => undefined}
        onCommitEndTime={async () => true}
        onOpenDetail={(_taskId, opener) => {
          detailOpenerRef.current = opener;
          setDetailOpen(true);
        }}
        onDelete={() => undefined}
      />
      <button hidden type="button" aria-pressed={pending} data-report-detail-keyboard-pending="true"
        onClick={() => setPending((previous) => !previous)}>Toggle pending</button>
      {detailOpen ? (
        <ReportTaskSessionsDialog
          detail={taskDetail}
          covered={addOpen}
          returnFocusTarget={detailOpenerRef.current}
          pendingSessionId={pending ? "session-01" : null}
          onClose={() => setDetailOpen(false)}
          onAddSession={(_taskId, opener) => {
            nestedOpenerRef.current = opener ?? null;
            setAddOpen(true);
          }}
          onCommitEndTime={async () => true}
          onDelete={() => undefined}
        />
      ) : null}
      {addOpen ? (
        <ReportAddSessionDialog
          returnFocusTarget={nestedOpenerRef.current}
          tasks={[...addTasks, {
            id: "task-email", listId: "blitzit", listTitle: "Blitzit",
            listColor: "#48d6c5", title: "Email newsletter", lane: "Today" as const,
          }]}
          draft={{ ...addDraft, taskId: "task-email" }}
          pending={false}
          error={null}
          onDraftChange={() => undefined}
          onClose={() => setAddOpen(false)}
          onCommit={() => {
            setPending(true);
            setAddOpen(false);
            // The real durable write closes Add before its fallible refresh.
            // Its parent must return focus only when controls are enabled again.
            window.setTimeout(() => setPending(false), 80);
          }}
        />
      ) : null}
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Reports fixture root is missing.");

flushSync(() => {
  const sessionMode = mode.startsWith("sessions-");
  createRoot(root).render(
    mode === "sessions-detail-keyboard" ? (
      <ReportsDetailKeyboardFixture />
    ) : mode === "sessions-add-keyboard" ? (
      <ReportsAddSessionKeyboardFixture />
    ) : sessionMode ? (
      <>
        <ReportsSessionsView
          periodCredit={canonicalFixture ? fixtureCredit : undefined}
          adjustments={canonicalFixture ? [{ id: "correction-1", date: "Dec 04, 2025", delta: "−15 s" }] : undefined}
          summary={mode === "sessions-empty"
            ? { totalTime: "0min", totalTasks: "2", totalSessions: "0" }
            : { totalTime: "17hr 22min", totalTasks: "39", totalSessions: "23" }}
          groups={mode === "sessions-empty" ? [] : [
            { dateKey: "2025-12-04", label: "Dec 04, 2025", rows: sessionRows.slice(0, 3) },
            { dateKey: "2025-11-02", label: "Nov 02, 2025", rows: sessionRows.slice(3) },
          ]}
          listLabel="All Lists"
          selectedListIds={[]}
          listOptions={listOptions}
          rangeLabel="Nov 27, 2025 – Dec 04, 2025"
          calendarMonths={[august, september]}
          showBreakSessions={!canonicalFixture || params.get("breaks") !== "hidden"}
          listFilterOpen={false}
          datePickerOpen={false}
          pendingSessionId={null}
          onOpenOverview={() => undefined}
          onOpenAddSession={() => undefined}
          onToggleBreakSessions={() => undefined}
          onToggleListFilter={() => undefined}
          onToggleListSelection={() => undefined}
          onToggleDatePicker={() => undefined}
          onSelectDatePreset={() => undefined}
          onSelectCalendarDay={() => undefined}
          onPreviousCalendarMonth={() => undefined}
          onNextCalendarMonth={() => undefined}
          onPreviousCalendarYear={() => undefined}
          onNextCalendarYear={() => undefined}
          onCancelDateRange={() => undefined}
          onApplyDateRange={() => undefined}
          onCommitEndTime={async () => true}
          onOpenDetail={() => undefined}
          onDelete={() => undefined}
        />
        {mode === "sessions-detail" ? (
          <ReportTaskSessionsDialog
            detail={taskDetail}
            pendingSessionId={null}
            onClose={() => undefined}
            onAddSession={() => undefined}
            onCommitEndTime={async () => true}
            onDelete={() => undefined}
          />
        ) : null}
        {mode === "sessions-add" ? (
          <ReportAddSessionDialog
            tasks={addTasks}
            draft={addDraft}
            pending={false}
            error={null}
            onDraftChange={() => undefined}
            onClose={() => undefined}
            onCommit={() => undefined}
          />
        ) : null}
      </>
    ) : (
      <ReportsOverviewView
        metrics={metrics}
        periodCredit={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixtureCredit : undefined}
        dailyCredits={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? [{ date: "2026-09-30", credit: fixtureCredit }] : undefined}
        focusPatterns={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixturePatterns : undefined}
        activityCalendar={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixtureActivity : undefined}
        plannedActual={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixturePlannedActual : undefined}
        comparison={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixtureComparison : undefined}
        habits={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixtureHabits : undefined}
        classification={canonicalFixture ? { options: fixtureClassification, tagIds: ["a","b"], folderIds: ["f"], onTags: ids => { document.documentElement.dataset.reportTagSelection = ids.join(","); } } : undefined}
        classifiedTime={canonicalFixture || [8, 31, 61, 91].includes(pdfDayCount) ? fixtureClassifiedTime : undefined}
        onOpenActivityDay={date => { document.documentElement.dataset.reportActivitySelectedDay = date; }}
        planningAccuracy={mode === "overview" && new URLSearchParams(location.search).get("accuracy") === "empty"
          ? { earlyCount: "0", withinCount: "0", lateCount: "0", eligibleCount: "0", excludedCount: "2" }
          : { earlyCount: "1", withinCount: "3", lateCount: "1", eligibleCount: "5", excludedCount: "2" }}
        chartDays={mode === "chart-containment" ? containmentDays : [8, 31, 61, 91].includes(pdfDayCount)
          ? Array.from({ length: pdfDayCount }, (_, index) => ({
            id: `pdf-${index}`, label: new Intl.DateTimeFormat("en-US", {
              weekday: "short", month: "short", day: "2-digit", timeZone: "UTC",
            }).format(new Date(Date.UTC(2026, 9, 15 - (pdfDayCount - 1) + index))),
            taskSeconds: 1200, breakSeconds: 300,
          })) : chartDays}
        productive={{ hour: "10 AM", day: "Thursday", month: "August" }}
        timeByList={timeByList}
        doneTasks={doneTasks}
        listLabel="All Lists"
        selectedListIds={[]}
        listOptions={listOptions}
        rangeLabel={[8, 31, 61, 91].includes(pdfDayCount)
          ? `${new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", year: "numeric", timeZone: "UTC" })
            .format(new Date(Date.UTC(2026, 9, 15 - (pdfDayCount - 1))))} – Oct 15, 2026`
          : "Aug 07, 2026  –  Aug 14, 2026"}
        calendarMonths={[august, september]}
        listFilterOpen={mode === "list-filter"}
        datePickerOpen={mode === "date-picker"}
        tooltipDayId={mode === "overview" || mode === "list-filter" ? "aug-10" : null}
        visibleSeries={{ tasks: true, breaks: true, total: mode !== "series-toggle" }}
        punctuality={{ earlyPercent: 67.25, latePercent: 32.75 }}
      />
    ),
  );
});

const markReady = () => {
  if (!pdfDayCount && (mode === "overview" || mode === "sessions-populated")) {
    const reference = document.createElement("span");
    reference.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;background:var(--workspace-card);box-shadow:var(--workspace-shadow);border-radius:var(--radius-panel);";
    document.body.append(reference);
    try {
      const expected = getComputedStyle(reference);
      const selector = mode === "overview"
        ? ".reports-overview__metric, .reports-overview__chart-card, .reports-overview__productive-grid article, .reports-overview__panel"
        : ".reports-sessions__summary article, .reports-sessions__group";
      const cards = Array.from(document.querySelectorAll<HTMLElement>(selector));
      requireFixture(cards.length >= 4 && cards.every(card => {
        const style = getComputedStyle(card);
        const box = card.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && style.backgroundColor === expected.backgroundColor
          && style.boxShadow === expected.boxShadow && style.borderTopLeftRadius === expected.borderTopLeftRadius;
      }), "Rendered Reports surfaces must use the shared workspace card roles.");
      if (mode === "sessions-populated") {
        const primary = document.querySelector<HTMLButtonElement>(".reports-sessions__primary");
        reference.style.background = "var(--color-accent-solid)";
        reference.style.color = "var(--color-accent-on-solid)";
        requireFixture(Boolean(primary && getComputedStyle(primary).backgroundImage === "none"
          && getComputedStyle(primary).backgroundColor === expected.backgroundColor
          && getComputedStyle(primary).color === expected.color), "Sessions primary action must use the solid accessible accent.");
      }
      document.documentElement.dataset.reportsWorkspaceStylePass = "true";
    } finally { reference.remove(); }
  }
  if (canonicalFixture) {
    const accounting = document.querySelector<HTMLElement>('[data-report-period-credit="true"]');
    requireFixture(accounting?.textContent?.includes("115 s") && accounting.textContent.includes("−15 s")
      && accounting.textContent.includes("20 s"), "Canonical period credit is missing from report.");
    if (mode.startsWith("sessions-")) {
      const toggle = document.querySelector('[data-report-show-breaks]');
      requireFixture(toggle?.getAttribute('aria-pressed') === String(params.get("breaks") !== "hidden"), "Show Breaks positive state mismatch.");
    }
    if (mode.startsWith("sessions-") && params.get("breaks") === "hidden") {
      requireFixture(!accounting?.textContent?.includes("Observed breaks"), "Hidden Break accounting is visible.");
    }
    const patterns = document.querySelector<HTMLElement>('[data-report-focus-patterns="true"]');
    if (!mode.startsWith("sessions-")) {
      const classification = document.querySelector('[data-report-classified-time="true"]');
      requireFixture(classification?.textContent?.includes("Alpha") && classification.textContent.includes("Beta")
        && classification.querySelectorAll('[data-report-classified-tag]').length === 2, "Independent tag allocation missing.");
      const tag = document.querySelector<HTMLInputElement>('[data-report-scope-tag="a"]');
      requireFixture(tag?.checked, "Selected Tag scope is missing.");
      const details = tag!.closest("details")!;
      const wasOpen = details.open;
      details.open = true;
      tag!.focus();
      const bounds = tag!.getBoundingClientRect();
      const priorTheme = document.documentElement.dataset.theme;
      try {
        for (const nextTheme of ["light", "dark"]) {
          document.documentElement.dataset.theme = nextTheme;
          const style = getComputedStyle(tag!);
          const rect = tag!.getBoundingClientRect();
          requireFixture(document.activeElement === tag && tag!.checked && details.open,
            "Theme switch lost selected filter, disclosure or focus.");
          requireFixture(Math.abs(rect.width - bounds.width) < 1 && Math.abs(rect.height - bounds.height) < 1,
            "Theme switch altered filter geometry.");
          requireFixture(style.getPropertyValue("--color-focus-ring").trim().length > 0,
            "Shared keyboard focus token is missing.");
        }
      } finally {
        document.documentElement.dataset.theme = priorTheme;
        details.open = wasOpen;
      }
      tag!.click();
      requireFixture(document.documentElement.dataset.reportTagSelection === "b", "Tag selection callback failed.");
      const habits = document.querySelector('[data-report-habits="true"]');
      requireFixture(habits?.textContent?.includes("75.0%") && habits.textContent.includes("110 s")
        && habits.querySelectorAll('[data-report-habit-day]').length === 2, "Habit consistency, time or calendar missing.");
      const compare = document.querySelector<HTMLInputElement>('[data-report-compare-toggle]');
      requireFixture(compare, "Period comparison toggle missing.");
      flushSync(() => compare!.click());
      const comparison = document.querySelector('[data-report-comparison-table]');
      requireFixture(comparison?.textContent?.includes("−85 s") && comparison.textContent.includes("+25.0 pp"), "Comparison signed delta or percentage points missing.");
      const planned = document.querySelector<HTMLElement>('[data-report-planned-actual="true"]');
      const plannedRow = planned?.querySelector('[data-report-planned-day="2026-09-30"]');
      requireFixture(plannedRow?.textContent?.includes("7200 s") && plannedRow.textContent.includes("5400 s")
        && plannedRow.textContent.includes("−7090 s"), "Planned vs Actual demand, coverage or signed difference mismatch.");
      const activity = document.querySelector<HTMLElement>('[data-report-activity-calendar="true"]');
      requireFixture(activity?.querySelectorAll('[data-report-activity-day]').length === 366, "Activity Calendar lost a leap-year day.");
      const habitMode = activity?.querySelector<HTMLButtonElement>('[data-report-activity-mode="habits"]');
      requireFixture(habitMode, "Activity Calendar Habit mode is missing.");
      flushSync(() => habitMode!.click());
      const firstDay = activity?.querySelector<HTMLButtonElement>('[data-report-activity-day="2028-01-01"]');
      requireFixture(firstDay?.getAttribute("aria-label")?.includes("1 of 2") && firstDay?.dataset.level === "2", "Habit consistency intensity or accessible detail is incorrect.");
      firstDay!.focus();
      firstDay!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const nextWeek = activity?.querySelector<HTMLButtonElement>('[data-report-activity-day="2028-01-08"]');
      requireFixture(document.activeElement === nextWeek, "Activity Calendar week keyboard navigation failed.");
      firstDay!.click();
      requireFixture(document.documentElement.dataset.reportActivitySelectedDay === "2028-01-01", "Activity Calendar day navigation failed.");
      requireFixture(patterns?.querySelectorAll('[data-report-focus-hour]').length === 24, "Focus Patterns hourly buckets are missing.");
      requireFixture(patterns?.querySelector('[data-report-focus-hour="9"]')?.textContent?.includes("35 s"), "Observed-hour duration is missing.");
      const starts = patterns?.querySelector<HTMLButtonElement>('[data-report-focus-mode="starts"]');
      requireFixture(starts, "Focus Patterns starts control is missing.");
      flushSync(() => starts!.click());
      requireFixture(patterns?.querySelector('[data-report-focus-hour="9"]')?.textContent?.includes("1 start"), "Start-count mode is missing.");
    }
    document.documentElement.dataset.reportCanonicalPeriodPass = "true";
  }
  const accuracy = document.querySelector<HTMLElement>('[data-report-planning-accuracy="true"]');
  if (accuracy) {
    const empty = mode === "overview" && new URLSearchParams(location.search).get("accuracy") === "empty";
    const sample = accuracy.querySelector('[data-report-accuracy-sample="true"]')?.textContent;
    requireFixture(sample?.includes(empty ? "0 eligible" : "5 eligible") && sample.includes("2 excluded"), "Planning Accuracy sample mismatch.");
    const groups = Array.from(accuracy.querySelectorAll('[data-report-accuracy-group]'));
    requireFixture(empty ? groups.length === 0 && accuracy.textContent?.includes("No completed tasks") : groups.length === 3 && groups[1]?.textContent?.includes("3 (60.0%)"), "Planning Accuracy groups mismatch.");
    document.documentElement.dataset.reportPlanningAccuracyPass = "true";
  }
  if (mode === "list-filter" || mode === "sessions-populated") {
    const trigger = document.querySelector<HTMLElement>(
      mode === "list-filter" ? '[data-report-list-filter="true"]' : '[data-report-session-list-filter="true"]',
    );
    requireFixture(trigger, "Reports list badge trigger missing.");
    const expected = listOptions.filter(option => option.id !== null);
    const assertBadges = (owner: HTMLElement, options: ReportsListOption[]) => {
      const group = owner.querySelector<HTMLElement>('[data-report-list-badges="true"]');
      requireFixture(group?.getAttribute("aria-hidden") === "true", "List initials must not replace accessible filter names.");
      const chips = Array.from(group!.querySelectorAll<HTMLElement>("[data-report-list-badge-id]"));
      requireFixture(chips.length === options.length, "Reports list badge count differs.");
      const bounds = owner.getBoundingClientRect();
      let previousRight = bounds.left;
      chips.forEach((chip, index) => {
        const option = options[index]!;
        const box = chip.getBoundingClientRect();
        requireFixture(chip.dataset.reportListBadgeId === option.id
          && chip.textContent?.trim() === option.title.charAt(0).toUpperCase(),
        "Reports list badge identity differs.");
        requireFixture(chip.style.getPropertyValue("--report-list-badge-color") === option.color,
          "Reports list badge must retain its saved color.");
        requireFixture(box.width > 0 && box.height > 0 && box.left >= previousRight - 1
          && box.right <= bounds.right + 1 && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1,
        "Reports list badge is clipped or overlaps its neighbor.");
        previousRight = box.right;
      });
    };
    assertBadges(trigger!, expected);
    if (mode === "list-filter") {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-report-list-menu="true"] button[role="option"]'));
      requireFixture(rows.length === listOptions.length, "Reports menu option count differs.");
      rows.forEach((row, index) => assertBadges(row, index === 0 ? expected : [listOptions[index]!]));
    }
    document.documentElement.dataset.reportsListIdentityBadgesPass = "true";
  }
  const cards = Array.from(document.querySelectorAll<HTMLElement>(".reports-sessions__summary article"));
  if (cards.length) {
    const firstTop = cards[0].getBoundingClientRect().top;
    requireFixture(cards.length === 3 && cards.every((card) => Math.abs(card.getBoundingClientRect().top - firstTop) <= 1),
      "Reports Sessions desktop summary must retain three cards in one row.");
    document.documentElement.dataset.reportsSummarySingleRow = "true";
  }
  document.documentElement.dataset.reportsFixtureReady = "true";
};

const wait = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
const requireFixture = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

async function waitForElement<T extends HTMLElement>(selector: string, present = true): Promise<T | null> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const element = document.querySelector<T>(selector);
    if (present ? Boolean(element) : !element) return element;
    await wait(25);
  }
  throw new Error(`Timed out waiting for Reports fixture selector ${selector} present=${present}`);
}

function dispatchFixtureKey(target: HTMLElement, key: string, shiftKey = false) {
  target.dispatchEvent(new KeyboardEvent("keydown", {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  }));
}

async function validateChartTooltipContainmentFixture() {
  // Interactive browsers exercise natural ResizeObserver/frame delivery. The
  // headless virtual clock can advance without producing those frames, so its
  // fixture explicitly exercises the production viewport-resize listener before
  // asserting actual DOM bounds; it never assigns tooltip placement itself.
  const naturalFrames = new URLSearchParams(window.location.search).get("renderFrames") === "true";
  document.documentElement.dataset.reportsChartLayoutDriver = naturalFrames ? "natural-frames" : "viewport-resize-event";
  const settle = async () => {
    if (naturalFrames) {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    } else {
      await wait(40);
      window.dispatchEvent(new Event("resize"));
    }
  };
  const scroll = await waitForElement<HTMLDivElement>(".reports-overview__chart-scroll");
  requireFixture(scroll, "Chart scroll viewport missing.");
  scroll!.style.maxWidth = "320px";
  scroll!.scrollIntoView({ block: "center" });
  await settle();
  const buttons = Array.from(scroll!.querySelectorAll<HTMLButtonElement>(".reports-overview__chart-hit"));
  requireFixture(buttons.length === 90, "Containment fixture must exercise actual long-range overflow.");
  const originalScrollWidth = scroll!.scrollWidth;
  let cases = 0;
  const bounded = (label: string) => {
    const tooltip = scroll!.querySelector<HTMLElement>('[role="tooltip"]');
    requireFixture(tooltip && window.getComputedStyle(tooltip).display !== "none", `${label}: tooltip did not remain visible.`);
    const b = scroll!.getBoundingClientRect();
    const t = tooltip!.getBoundingClientRect();
    requireFixture(t.left >= Math.max(0, b.left) + 3 && t.right <= Math.min(window.innerWidth, b.right) - 3,
      `${label}: tooltip clipped horizontally (${t.left},${t.right} vs ${b.left},${b.right}).`);
    requireFixture(t.top >= Math.max(0, b.top) + 3 && t.bottom <= Math.min(window.innerHeight, b.bottom) - 3,
      `${label}: tooltip clipped vertically.`);
    requireFixture(scroll!.scrollWidth === originalScrollWidth, `${label}: tooltip enlarged chart scroll extent.`);
    cases++;
  };
  const focus = async (button: HTMLButtonElement) => {
    flushSync(() => button.focus());
    await settle();
  };
  await focus(buttons[0]!);
  bounded("first date keyboard focus");
  scroll!.scrollLeft = 12;
  scroll!.dispatchEvent(new Event("scroll"));
  await settle();
  bounded("partly visible left date");
  await focus(buttons[89]!);
  bounded("last date keyboard focus");
  scroll!.style.maxWidth = "180px";
  await settle();
  const resizedViewport = scroll!.getBoundingClientRect();
  const resizedDate = buttons[89]!.getBoundingClientRect();
  const resizedTooltip = scroll!.querySelector<HTMLElement>('[role="tooltip"]')!;
  const tooltipBox = resizedTooltip.getBoundingClientRect();
  document.documentElement.dataset.reportsChartResizeObservation = JSON.stringify({
    chart: { left: resizedViewport.left, right: resizedViewport.right },
    date: { left: resizedDate.left, right: resizedDate.right },
    tooltip: { left: tooltipBox.left, right: tooltipBox.right, display: window.getComputedStyle(resizedTooltip).display },
    scrollLeft: scroll!.scrollLeft,
  });
  if (resizedDate.left >= resizedViewport.right || resizedDate.right <= resizedViewport.left) {
    requireFixture(window.getComputedStyle(scroll!.querySelector<HTMLElement>('[role="tooltip"]')!).display === "none", "Resize left an offscreen date tooltip visible.");
    cases++;
  } else {
    // Browsers may keep the focused date visible during resize. Both outcomes
    // are valid, but any visible tooltip must satisfy the complete bounds.
    bounded("resize retains visible focused date");
  }
  scroll!.scrollLeft = scroll!.scrollWidth;
  scroll!.dispatchEvent(new Event("scroll"));
  await settle();
  bounded("narrow viewport resize");
  scroll!.style.maxWidth = "320px";
  await focus(buttons[40]!);
  // Check the same actual chart category used by tooltip pointer ownership.
  // The existing test proved tooltip semantics but not that B28 paints the
  // vertical category wash and brightens Total on this rendered day.
  const hoveredDay = buttons[41]!.closest<HTMLElement>(".reports-overview__chart-day");
  const totalBar = hoveredDay?.querySelector<HTMLElement>(".reports-overview__chart-bar--total");
  if (!hoveredDay || !totalBar) throw new Error("Chart hover visual contract requires a real populated Total bar.");
  const idleWashOpacity = Number(getComputedStyle(hoveredDay, "::before").opacity);
  const idleTotalFilter = getComputedStyle(totalBar).filter;
  requireFixture(hoveredDay.dataset.reportChartActive === "false" && idleWashOpacity === 0,
    "Nonhovered category already has an active vertical wash.");
  flushSync(() => buttons[41]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: null })));
  await settle();
  bounded("pointer takes tooltip from focused date");
  // Edge headless virtual time advances timers without guaranteeing that CSS
  // opacity/filter animations reach their painted end frames. Complete only
  // the transitions initiated by the actual production hover state, just as
  // the existing Focus B49 visual fixture does; never set inline paint values.
  for (const animation of hoveredDay.getAnimations({ subtree: true })) {
    if (animation instanceof CSSTransition
      && (animation.transitionProperty === "opacity" || animation.transitionProperty === "filter")
      && animation.playState !== "finished") {
      animation.finish();
    }
  }
  const wash = getComputedStyle(hoveredDay, "::before");
  const activeWashOpacity = Number(wash.opacity);
  const activeTotalFilter = getComputedStyle(totalBar).filter;
  requireFixture(hoveredDay.dataset.reportChartActive === "true"
    && Number.isFinite(activeWashOpacity) && activeWashOpacity > idleWashOpacity
    && wash.backgroundColor !== "rgba(0, 0, 0, 0)" && wash.backgroundColor !== "transparent"
    && parseFloat(wash.height) >= hoveredDay.getBoundingClientRect().height - 2
    && activeTotalFilter.includes("brightness(") && activeTotalFilter !== idleTotalFilter,
    "Hovered chart category did not paint a tall translucent band and brighter Total bar: "
      + JSON.stringify({ active: hoveredDay.dataset.reportChartActive, idleWashOpacity,
        activeWashOpacity, washColor: wash.backgroundColor, washHeight: wash.height,
        dayHeight: hoveredDay.getBoundingClientRect().height,
        idleTotalFilter, activeTotalFilter }));
  document.documentElement.dataset.reportsChartHoverBandVerified = "true";
  requireFixture(buttons[41]!.getAttribute("aria-describedby") === "report-tooltip-containment-day-41", "Hover did not bind tooltip to hovered date.");
  flushSync(() => buttons[41]!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: scroll })));
  await settle();
  requireFixture(buttons[40]!.getAttribute("aria-describedby") === "report-tooltip-containment-day-40", "Pointer leave lost the still-focused date tooltip.");
  bounded("pointer leave restores focused date");
  flushSync(() => buttons[41]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: null })));
  await settle();
  await focus(buttons[42]!);
  requireFixture(buttons[42]!.getAttribute("aria-describedby") === "report-tooltip-containment-day-42", "New keyboard focus did not take tooltip ownership from stationary pointer hover.");
  bounded("new keyboard focus takes tooltip from stationary pointer");
  flushSync(() => buttons[41]!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: scroll })));
  await settle();
  requireFixture(buttons[42]!.getAttribute("aria-describedby") === "report-tooltip-containment-day-42", "Old pointer leave cleared the newer focused date tooltip.");
  bounded("old pointer leave preserves newer keyboard owner");
  scroll!.scrollLeft = 0;
  scroll!.dispatchEvent(new Event("scroll"));
  await settle();
  const hidden = scroll!.querySelector<HTMLElement>('[role="tooltip"]');
  requireFixture(hidden && window.getComputedStyle(hidden).display === "none", "Fully scrolled-out date retained a stale tooltip.");
  requireFixture(scroll!.scrollWidth === originalScrollWidth, "Hidden tooltip enlarged scroll extent.");
  cases++;
  await focus(buttons[0]!);
  scroll!.style.height = "60px";
  await settle();
  requireFixture(window.getComputedStyle(scroll!.querySelector<HTMLElement>('[role="tooltip"]')!).display === "none", "Vertically clipped chart exposed a cut tooltip.");
  cases++;
  scroll!.style.height = "";
  await settle();
  bounded("visible viewport restores tooltip after resize");
  document.documentElement.dataset.reportPdfExport = "true";
  await settle();
  requireFixture(window.getComputedStyle(scroll!.querySelector<HTMLElement>('[role="tooltip"]')!).display === "none", "PDF export did not hide chart tooltip.");
  cases++;
  delete document.documentElement.dataset.reportPdfExport;
  await settle();
  bounded("PDF state restoration preserves interactive tooltip");
  document.documentElement.dataset.reportsChartTooltipBounded = "true";
  document.documentElement.dataset.reportsChartTooltipCases = String(cases);
}

async function validateAddSessionKeyboardFixture() {
  const dialog = await waitForElement<HTMLElement>(".reports-sessions__add-dialog");
  requireFixture(dialog, "Add Session keyboard fixture did not open.");
  await wait(30);

  const pickerTrigger = dialog!.querySelector<HTMLButtonElement>('[data-report-task-selector-trigger="true"]');
  requireFixture(document.activeElement === pickerTrigger, "Add Session did not move initial focus to the collapsed task selector.");
  document.documentElement.dataset.reportsAddInitialFocus = "true";
  pickerTrigger!.click();
  await wait(30);
  const search = dialog!.querySelector<HTMLInputElement>('input[type="search"]');
  requireFixture(document.activeElement === search, "Opening the Add Session task picker did not focus its search.");
  requireFixture(pickerTrigger!.getAttribute("aria-expanded") === "true", "Add Session task picker did not disclose.");
  const options = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  requireFixture(options.length > 1, "Picker regression needs multiple actual task options.");
  const optionBounds = options[0].getBoundingClientRect();
  requireFixture(document.elementFromPoint(optionBounds.left + optionBounds.width / 2,
    optionBounds.top + optionBounds.height / 2)?.closest('[role="option"]') === options[0],
    "Task option is clipped or covered by its modal/footer/backdrop.");
  dispatchFixtureKey(search!, "ArrowDown");
  requireFixture(document.activeElement === options[0], "Search ArrowDown did not focus the first task.");
  dispatchFixtureKey(options[0], "End");
  requireFixture(document.activeElement === options[options.length - 1], "Picker End did not reach the last task.");
  dispatchFixtureKey(options[options.length - 1], "ArrowDown");
  requireFixture(document.activeElement === options[0], "Picker ArrowDown did not wrap.");
  dispatchFixtureKey(options[0], "Enter");
  await wait(30);
  requireFixture(pickerTrigger!.textContent?.includes(options[0].querySelector('span')!.textContent!),
    "Keyboard selection did not commit the task draft.");
  requireFixture(document.activeElement === pickerTrigger, "Selection lost picker trigger focus.");
  pickerTrigger!.click();
  await wait(30);
  const mouseOption = dialog!.querySelectorAll<HTMLButtonElement>('[role="option"]')[1];
  const mouseBounds = mouseOption.getBoundingClientRect();
  requireFixture(document.elementFromPoint(mouseBounds.left + mouseBounds.width / 2,
    mouseBounds.top + mouseBounds.height / 2)?.closest('[role="option"]') === mouseOption,
    "Selected-task form clips/obscures its picker option.");
  mouseOption.click();
  await wait(30);
  requireFixture(pickerTrigger!.textContent?.includes(mouseOption.querySelector('span')!.textContent!),
    "Pointer selection did not replace the previously selected task draft.");
  requireFixture(!dialog!.querySelector('[data-report-task-picker-open="true"]'), "Pointer selection did not close picker.");
  requireFixture(!dialog!.querySelector<HTMLButtonElement>('footer .reports-sessions__primary')!.disabled,
    "Selected task did not enable Add Session.");
  document.documentElement.dataset.reportsAddPickerInteractionPass = "true";
  pickerTrigger!.click();
  await wait(30);
  const reopenedSearch = dialog!.querySelector<HTMLInputElement>('input[type="search"]')!;
  dispatchFixtureKey(reopenedSearch, "Escape");
  await wait(30);
  requireFixture(document.querySelector(".reports-sessions__add-dialog"), "Picker Escape dismissed the whole Add Session modal.");
  requireFixture(document.activeElement === pickerTrigger, "Picker Escape did not restore trigger focus.");
  requireFixture(pickerTrigger!.getAttribute("aria-expanded") === "false", "Picker Escape did not close the list.");

  const focusable = Array.from(dialog!.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => !element.hasAttribute("hidden"));
  requireFixture(focusable.length >= 3, "Add Session keyboard fixture needs multiple focusable controls.");
  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  last.focus();
  dispatchFixtureKey(last, "Tab");
  requireFixture(document.activeElement === first, "Add Session Tab escaped instead of wrapping to first control.");

  first.focus();
  dispatchFixtureKey(first, "Tab", true);
  requireFixture(document.activeElement === last, "Add Session Shift+Tab escaped instead of wrapping to last control.");
  document.documentElement.dataset.reportsAddTabContained = "true";

  dispatchFixtureKey(last, "Escape");
  await waitForElement(".reports-sessions__add-dialog", false);
  await wait(30);
  const trigger = document.querySelector<HTMLButtonElement>('[data-report-add-keyboard-trigger="true"]');
  requireFixture(document.activeElement === trigger, "Add Session dismissal did not restore opener focus.");
  document.documentElement.dataset.reportsAddEscapeDismissed = "true";
  document.documentElement.dataset.reportsAddFocusRestored = "true";

  const pendingToggle = document.querySelector<HTMLButtonElement>('[data-report-add-keyboard-pending="true"]');
  requireFixture(trigger && pendingToggle, "Add Session keyboard fixture controls are missing.");
  pendingToggle!.click();
  for (let attempt = 0; attempt < 20 && pendingToggle!.getAttribute("aria-pressed") !== "true"; attempt += 1) {
    await wait(10);
  }
  requireFixture(pendingToggle!.getAttribute("aria-pressed") === "true", "Pending fixture state did not settle.");

  trigger!.focus();
  trigger!.click();
  const pendingDialog = await waitForElement<HTMLElement>(".reports-sessions__add-dialog");
  requireFixture(pendingDialog, "Pending Add Session fixture did not reopen.");
  await wait(30);
  requireFixture(document.activeElement === pendingDialog, "Pending Add Session did not move focus to its dialog shell.");
  dispatchFixtureKey(pendingDialog!, "Escape");
  await wait(30);
  requireFixture(document.querySelector(".reports-sessions__add-dialog"), "Pending Escape dismissed Add Session.");

  dispatchFixtureKey(pendingDialog!, "Tab");
  requireFixture(document.activeElement === pendingDialog, "Pending Add Session allowed Tab to escape with all controls disabled.");

  pendingToggle!.click();
  for (let attempt = 0; attempt < 20 && pendingToggle!.getAttribute("aria-pressed") !== "false"; attempt += 1) {
    await wait(10);
  }
  requireFixture(pendingToggle!.getAttribute("aria-pressed") === "false", "Pending fixture did not return to interactive state.");
  await wait(30);
  requireFixture(document.activeElement === pendingDialog, "Add Session unexpectedly moved focus after pending settled.");
  const restoredFocusable = Array.from(pendingDialog!.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => !element.hasAttribute("hidden"));
  requireFixture(restoredFocusable.length >= 3, "Restored Add Session needs multiple focusable controls.");
  const restoredLast = restoredFocusable[restoredFocusable.length - 1];
  dispatchFixtureKey(pendingDialog!, "Tab", true);
  requireFixture(
    document.activeElement === restoredLast,
    "Add Session Shift+Tab escaped after pending focus returned to the dialog shell.",
  );

  document.documentElement.dataset.reportsAddPendingGuard = "true";

  // Submission uses the same production cleanup as successful persistence.
  // Reproduce a pointer opener whose previous focus belongs to Back.
  const activePickerTrigger = pendingDialog!.querySelector<HTMLButtonElement>('[data-report-task-selector-trigger="true"]');
  activePickerTrigger!.click();
  const choice = await waitForElement<HTMLButtonElement>('.reports-sessions__task-picker button[role="option"]');
  requireFixture(choice, "Submission focus fixture has no owned task choice.");
  choice!.click();
  await wait(30);
  document.documentElement.dataset.reportsAddClientWidth = String(pendingDialog!.clientWidth);
  document.documentElement.dataset.reportsAddScrollWidth = String(pendingDialog!.scrollWidth);
  requireFixture(pendingDialog!.scrollWidth <= pendingDialog!.clientWidth + 1,
    "Selected long task creates horizontal overflow in Add Session.");
  document.documentElement.dataset.reportsAddLongTitleContained = "true";
  const addButton = pendingDialog!.querySelector<HTMLButtonElement>('footer .reports-sessions__primary');
  requireFixture(addButton && !addButton.disabled, "Submission focus fixture must enable Add Session.");
  addButton!.click();
  await waitForElement('.reports-sessions__add-dialog', false);
  await wait(30);
  requireFixture(document.activeElement === trigger, "Successful Add Session did not restore its actual opener.");
  document.documentElement.dataset.reportsAddCommitFocusRestored = "true";
  trigger!.click();
  await waitForElement('.reports-sessions__add-dialog');
  document.documentElement.dataset.reportsAddKeyboardPass = "true";
}

async function validateDetailSessionKeyboardFixture() {
  const trigger = await waitForElement<HTMLButtonElement>('[data-reports-sessions="true"] [data-report-session-row] button[aria-haspopup="menu"]');
  requireFixture(trigger, "Production session row action trigger is missing.");
  trigger!.focus();
  dispatchFixtureKey(trigger!, "ArrowDown");
  const edit = await waitForElement<HTMLButtonElement>('[data-reports-sessions="true"] [role="menu"][data-open="true"] [role="menuitem"]');
  requireFixture(edit && edit.textContent?.trim() === "Edit", "Production Edit menu item is missing.");
  // Reproduce keyboard selection while the ephemeral menu item owns focus.
  await wait(30);
  requireFixture(document.activeElement === edit, "Edit did not acquire menu keyboard focus.");
  edit!.click();
  let detail = await waitForElement<HTMLElement>('[data-report-session-detail-dialog="true"]');
  requireFixture(detail, "Task detail keyboard fixture did not open.");
  await wait(30);
  let close = detail!.querySelector<HTMLButtonElement>('button[aria-label="Close task session detail"]');
  let add = detail!.querySelector<HTMLButtonElement>(".reports-sessions__detail-actions button");
  requireFixture(close && add, "Detail keyboard controls are missing.");
  requireFixture(document.activeElement === close, "Task detail initial focus did not reach its Close control.");

  const focusable = focusableDialogElements(detail!);
  requireFixture(focusable.length >= 3, "Detail needs multiple focusable controls.");
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  last.focus();
  requireFixture(document.activeElement === last, "Last detail tab stop could not receive actual focus.");
  dispatchFixtureKey(last, "Tab");
  requireFixture(document.activeElement === first, "Detail Tab escaped the active modal.");
  first.focus();
  dispatchFixtureKey(first, "Tab", true);
  requireFixture(document.activeElement === last, "Detail Shift+Tab escaped the active modal.");

  add!.click();
  const nested = await waitForElement<HTMLElement>(".reports-sessions__add-dialog");
  requireFixture(nested, "Detail to Add Session transfer did not open.");
  requireFixture(detail!.closest<HTMLElement>('[data-report-session-detail="true"]')?.hidden
      && !detail!.hasAttribute("aria-modal") && add!.isConnected,
    "Nested Add must retain its opener in a hidden, inactive parent without a second modal owner.");
  requireFixture(document.querySelectorAll('[aria-modal="true"]').length === 1,
    "Add Session transfer has competing modal owners.");
  await wait(30);
  requireFixture(document.activeElement === nested!.querySelector('[data-report-task-selector-trigger="true"]'),
    "Transferred Add Session did not take focus.");

  const cancel = nested!.querySelector<HTMLButtonElement>("footer button");
  requireFixture(cancel, "Add Session Cancel control is missing.");
  cancel!.click();
  await waitForElement(".reports-sessions__add-dialog", false);
  requireFixture(detail === document.querySelector('[data-report-session-detail-dialog="true"]'),
    "Nested Cancel replaced its parent or disconnected the actual opener.");
  await wait(30);
  close = detail!.querySelector<HTMLButtonElement>('button[aria-label="Close task session detail"]');
  add = detail!.querySelector<HTMLButtonElement>(".reports-sessions__detail-actions button");
  requireFixture(document.querySelectorAll('[aria-modal="true"]').length === 1,
    "Detail was not restored as the sole owner after Add Session Cancel.");
  requireFixture(document.activeElement === add, "Nested Add Session Cancel did not restore its actual Add Session opener.");

  add!.click();
  const commitDialog = await waitForElement<HTMLElement>(".reports-sessions__add-dialog");
  requireFixture(document.querySelectorAll('[aria-modal="true"]').length === 1,
    "Detail and Add Session overlapped during commit path.");
  const commit = commitDialog!.querySelector<HTMLButtonElement>("footer .reports-sessions__primary");
  requireFixture(commit && !commit.disabled, "Preselected Add Session is not commit-ready.");
  commit!.click();
  await waitForElement(".reports-sessions__add-dialog", false);
  requireFixture(detail === document.querySelector('[data-report-session-detail-dialog="true"]'),
    "Nested Commit replaced its parent or disconnected the actual opener.");
  await waitForElement('.reports-sessions__detail-actions button:not([disabled])');
  await wait(30);
  requireFixture(document.querySelectorAll('[aria-modal="true"]').length === 1,
    "Detail was not restored as the sole owner after Add Session Commit.");
  requireFixture(document.activeElement === add, "Nested Add Session Commit did not restore its actual Add Session opener.");

  const pendingToggle = document.querySelector<HTMLButtonElement>('[data-report-detail-keyboard-pending="true"]');
  requireFixture(pendingToggle, "Detail pending fixture control is missing.");
  pendingToggle!.click();
  await wait(30);
  close = detail!.querySelector<HTMLButtonElement>('button[aria-label="Close task session detail"]');
  add = detail!.querySelector<HTMLButtonElement>(".reports-sessions__detail-actions button");
  requireFixture(close?.disabled && add?.disabled, "Pending detail allowed Close/Add Session mutation overlap.");
  requireFixture(document.activeElement === detail, "Pending detail did not place focus on its shell.");
  dispatchFixtureKey(detail!, "Escape");
  await wait(30);
  requireFixture(document.querySelector('[data-report-session-detail-dialog="true"]'),
    "Pending Escape dismissed task detail.");
  pendingToggle!.click();
  await wait(30);
  requireFixture(close && !close.disabled, "Detail remained disabled after pending ended.");

  dispatchFixtureKey(detail!, "Escape");
  await waitForElement('[data-report-session-detail-dialog="true"]', false);
  await wait(30);
  requireFixture(document.activeElement === trigger, "Task detail dismissal did not restore opener focus.");

  // A second row for the same task must restore its own trigger, not the
  // previous row or the active element before a pointer selection.
  const secondTrigger = document.querySelectorAll<HTMLButtonElement>('[data-reports-sessions="true"] [data-report-session-row] button[aria-haspopup="menu"]')[1];
  requireFixture(secondTrigger && secondTrigger !== trigger, "Second session row trigger is missing.");
  secondTrigger!.click();
  const secondEdit = await waitForElement<HTMLButtonElement>('[data-reports-sessions="true"] [role="menu"][data-open="true"] [role="menuitem"]');
  requireFixture(secondEdit && secondEdit.textContent?.trim() === "Edit", "Second row Edit is missing.");
  secondEdit!.click();
  const secondDetail = await waitForElement<HTMLElement>('[data-report-session-detail-dialog="true"]');
  requireFixture(secondDetail, "Second row detail did not open.");
  dispatchFixtureKey(secondDetail!, "Escape");
  await waitForElement('[data-report-session-detail-dialog="true"]', false);
  await wait(30);
  requireFixture(document.activeElement === secondTrigger, "Second row detail restored the wrong opener.");

  // Keep the modal visible for the screenshot after exercising restoration.
  trigger!.click();
  const reopenEdit = await waitForElement<HTMLButtonElement>('[data-reports-sessions="true"] [role="menu"][data-open="true"] [role="menuitem"]');
  requireFixture(reopenEdit, "Reopen Edit is missing.");
  reopenEdit!.click();
  const visuallyOpen = await waitForElement<HTMLElement>('[data-report-session-detail-dialog="true"]');
  requireFixture(visuallyOpen, "Detail keyboard screenshot has no reopened dialog.");
  await wait(30);
  const visualClose = visuallyOpen!.querySelector<HTMLButtonElement>('button[aria-label="Close task session detail"]');
  requireFixture(document.activeElement === visualClose, "Reopened detail did not acquire initial focus.");
  requireFixture(document.querySelectorAll('[aria-modal="true"]').length === 1,
    "Reopened detail screenshot has competing modal owners.");
  document.documentElement.dataset.reportsDetailKeyboardVisualReady = "true";
  document.documentElement.dataset.reportsDetailKeyboardPass = "true";
}

if ([8, 31, 61, 91].includes(pdfDayCount)) {
  void validateReportPrintLayout().then(markReady).catch((error: unknown) => {
    document.documentElement.dataset.reportsFixtureError = error instanceof Error ? error.message : String(error);
    throw error;
  });
} else if (mode === "chart-containment") {
  void validateChartTooltipContainmentFixture().then(markReady).catch((error: unknown) => {
    document.documentElement.dataset.reportsFixtureError = error instanceof Error ? error.message : String(error);
    throw error;
  });
} else if (mode === "sessions-detail-keyboard") {
  void validateDetailSessionKeyboardFixture()
    .then(markReady)
    .catch((error: unknown) => {
      document.documentElement.dataset.reportsFixtureError = error instanceof Error ? error.message : String(error);
      throw error;
    });
} else if (mode === "sessions-add-keyboard") {
  void validateAddSessionKeyboardFixture()
    .then(markReady)
    .catch((error: unknown) => {
      document.documentElement.dataset.reportsFixtureError = error instanceof Error ? error.message : String(error);
      throw error;
    });
} else if (mode === "sessions-add") {
  window.requestAnimationFrame(() => {
    const trigger = document.querySelector<HTMLButtonElement>('[data-report-task-selector-trigger="true"]');
    if (!trigger) throw new Error("Reports Add Session task selector trigger is missing.");
    trigger.click();
    window.setTimeout(() => {
      const picker = document.querySelector<HTMLElement>(".reports-sessions__task-picker");
      if (!picker) throw new Error("Reports Add Session task picker did not disclose.");
      if (picker.scrollWidth > picker.clientWidth + 1) {
        throw new Error(`Reports Recent Tasks picker has horizontal overflow: ${picker.scrollWidth} > ${picker.clientWidth}`);
      }
      document.documentElement.dataset.reportsTaskPickerBounded = "true";
      const options = Array.from(picker.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
      requireFixture(options.length > 1, "Recent Tasks must exercise multiple list chips.");
      const pickerBounds = picker.getBoundingClientRect();
      let longTitleChecked = false;
      for (const option of options) {
        const title = option.querySelector<HTMLElement>(":scope > span");
        const badge = option.querySelector<HTMLElement>('[data-session-task-list-badge="true"]');
        const chip = badge?.querySelector<HTMLElement>("i");
        requireFixture(title && badge && chip, "Recent Tasks option is missing its title or list identity.");
        const row = option.getBoundingClientRect();
        const text = title!.getBoundingClientRect();
        const owner = badge!.getBoundingClientRect();
        const icon = chip!.getBoundingClientRect();
        requireFixture(
          icon.width > 0 && icon.height > 0 && icon.left >= owner.left - 1 && icon.right <= owner.right + 1
            && icon.left >= Math.max(row.left, pickerBounds.left) - 1
            && icon.right <= Math.min(row.right, pickerBounds.right) + 1
            && text.right <= icon.left + 1,
          `Recent Tasks list chip clipped or overlaps title: ${title!.textContent} (${icon.left},${icon.right} vs badge ${owner.left},${owner.right}).`,
        );
        if (title!.textContent?.startsWith("Finding30LongUnbrokenTaskTitle")) {
          requireFixture(title!.scrollWidth > title!.clientWidth, "Long title must exercise actual ellipsis.");
          longTitleChecked = true;
        }
      }
      requireFixture(longTitleChecked, "Missing long-title list-chip regression case.");
      document.documentElement.dataset.reportsTaskPickerBadgesContained = "true";
      markReady();
    }, 50);
  });
} else if (mode === "lower") {
  window.requestAnimationFrame(() => {
    const lowerPanels = document.querySelector<HTMLElement>(".reports-overview__lower-grid");
    if (!lowerPanels) throw new Error("Reports lower-panel fixture region is missing.");

    lowerPanels.scrollIntoView({ block: "start" });
    window.requestAnimationFrame(() => {
      const bounds = lowerPanels.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > window.innerHeight) return;

      document.documentElement.dataset.reportsLowerViewportReady = "true";
      markReady();
    });
  });
} else {
  window.requestAnimationFrame(markReady);
}
