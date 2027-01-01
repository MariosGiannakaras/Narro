import { flushSync } from "react-dom";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import { AppShell } from "./AppShell";
import { HomeDashboard, type HomeListCardSnapshot, type HomeSnapshot } from "./HomeDashboard";
import { BoardReadState, InlineCreateEditor, ListBoard } from "./ListBoard";
import type { Tag } from "./tagDraft";
import type { ListBoardSnapshot, ListBoardTask } from "./listBoardApi";
import { ListEditorModal } from "./ListEditorModal";
import { TaskCard, type TaskCardFixtureState } from "./TaskCard";
import { TodayHabitsView, HabitRoutinesView } from "./Habits";
import { RoutinesPanel } from "./RoutinesPanel";
import type { TaskRoutine, BoardRecurrenceRule } from "./taskScheduleApi";
import { boardInventory } from "./boardFilters";
import type { CalendarReadFixture } from "./useCalendarData";
import type { CalendarMode } from "./calendarLayout";
import type { MatrixSnapshot, Priority } from "./matrixApi";
import { newHabit, type Habit, type Period } from "./habitRules";
import "./visualFixtures.css";

const searchParams = new URLSearchParams(window.location.search);
const theme = searchParams.get("theme") === "dark" ? "dark" : "light";
const requestedFixture = searchParams.get("fixture");
const fixture = requestedFixture === "app-shell"
  || requestedFixture === "home"
  || requestedFixture === "list-card-states"
  || requestedFixture === "list-editor-create"
  || requestedFixture === "list-editor-edit"
  || requestedFixture === "list-board"
  || requestedFixture === "list-board-all"
  || requestedFixture === "list-board-wide"
  || requestedFixture === "task-card-states"
  || requestedFixture === "task-recurring-menu"
  || requestedFixture === "habits"
  || requestedFixture === "board-filters"
  || requestedFixture === "board-filters-reduced"
  || requestedFixture === "board-empty"
  || requestedFixture === "board-loading"
  || requestedFixture === "board-error"
  || requestedFixture === "board-long-titles"
  || requestedFixture === "board-inline"
  || requestedFixture === "board-inline-reduced"
  || requestedFixture === "calendar-day"
  || requestedFixture === "calendar-week"
  || requestedFixture === "matrix"
  || requestedFixture === "matrix-review"
  || requestedFixture === "routines-tasks"
  || requestedFixture === "routines-habits"
  ? requestedFixture
  : "foundation";
const wideBoard = fixture === "list-board-wide";
const captureViewport = wideBoard
  ? { width: window.innerWidth, height: window.innerHeight }
  : { width: 1280, height: 720 };
document.documentElement.dataset.theme = theme;
document.body.classList.add("visual-fixture-body");
if (wideBoard) document.body.classList.add("visual-fixture-body--wide-board");

const homeFixtureSnapshot: HomeSnapshot = {
  pendingCount: 8,
  aggregateEstSeconds: 19800,
  lists: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Work",
      color: "#32c7b5",
      iconAsset: null,
      pendingCount: 5,
      aggregateEstSeconds: 12600,
      previewTasks: [
        { id: "21111111-1111-4111-8111-111111111111", title: "Prepare project review", estSeconds: 3600 },
        { id: "21111111-1111-4111-8111-111111111112", title: "Reply to client notes", estSeconds: 1800 },
        { id: "21111111-1111-4111-8111-111111111113", title: "Outline next sprint", estSeconds: 2700 },
      ],
    },
    {
      id: "11111111-1111-4111-8111-111111111112",
      title: "Personal",
      color: "#8bcf55",
      iconAsset: null,
      pendingCount: 3,
      aggregateEstSeconds: 7200,
      previewTasks: [
        { id: "21111111-1111-4111-8111-111111111114", title: "Book dentist appointment", estSeconds: 900 },
        { id: "21111111-1111-4111-8111-111111111115", title: "Plan weekend errands", estSeconds: 1800 },
      ],
    },
  ],
};

const interactionFixtureSnapshot: HomeSnapshot = {
  pendingCount: 4,
  aggregateEstSeconds: 133200,
  lists: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Study",
      color: "#48d6c5",
      iconAsset: null,
      pendingCount: 4,
      aggregateEstSeconds: 133200,
      previewTasks: [
        { id: "43333333-3333-4333-8333-333333333331", title: "Review chapter notes", estSeconds: 3600 },
        { id: "43333333-3333-4333-8333-333333333332", title: "Practice problem set", estSeconds: 5400 },
        { id: "43333333-3333-4333-8333-333333333333", title: "Prepare flash cards", estSeconds: 1800 },
        { id: "43333333-3333-4333-8333-333333333334", title: "Draft revision plan", estSeconds: 2700 },
      ],
    },
  ],
};

type BoardTaskPresentation = {
  timeTakenSeconds?: string;
  scheduledLocalDate?: string | null;
  scheduledLocalTime?: string | null;
  isOverdue?: boolean;
};

function boardTask(
  id: string,
  title: string,
  estSeconds: number | null,
  listTitle = "Work",
  listColor: string | null = "#48d6c5",
  completedAt: string | null = null,
  presentation: BoardTaskPresentation = {},
): ListBoardTask {
  return {
    id,
    listId: listTitle === "Personal"
      ? "11111111-1111-4111-8111-111111111112"
      : "11111111-1111-4111-8111-111111111111",
    listTitle,
    listColor,
    title,
    estSeconds,
    timeTakenSeconds: presentation.timeTakenSeconds ?? "0",
    scheduledLocalDate: presentation.scheduledLocalDate ?? null,
    scheduledLocalTime: presentation.scheduledLocalTime ?? null,
    isOverdue: presentation.isOverdue ?? false,
    completedAt,
  };
}

const listBoardFixtureSnapshot: ListBoardSnapshot = {
  target: {
    kind: "list",
    id: "11111111-1111-4111-8111-111111111111",
    title: "Work",
    color: "#48d6c5",
  },
  displayTimezone: "Europe/Athens",
  backlog: {
    count: 2,
    aggregateEstSeconds: 5400,
    tasks: [
      boardTask("51111111-1111-4111-8111-111111111111", "Prepare quarterly outline", 3600),
      boardTask("51111111-1111-4111-8111-111111111112", "Review research notes", 1800),
    ],
  },
  thisWeek: {
    count: 2,
    aggregateEstSeconds: 4500,
    tasks: [
      boardTask("51111111-1111-4111-8111-111111111113", "Refine presentation", 2700),
      boardTask(
        "51111111-1111-4111-8111-111111111114",
        "Send project update",
        1800,
        "Work",
        "#48d6c5",
        null,
        { scheduledLocalDate: "2026-09-11" },
      ),
    ],
  },
  today: {
    count: 2,
    aggregateEstSeconds: 5400,
    tasks: [
      boardTask(
        "51111111-1111-4111-8111-111111111115",
        "Prepare project review",
        3600,
        "Work",
        "#48d6c5",
        null,
        { timeTakenSeconds: "900", scheduledLocalDate: "2026-09-07", isOverdue: true },
      ),
      boardTask(
        "51111111-1111-4111-8111-111111111116",
        "Reply to client notes",
        1800,
        "Work",
        "#48d6c5",
        null,
        { scheduledLocalDate: "2026-09-08", scheduledLocalTime: "18:00" },
      ),
    ],
  },
  todayCompletionCount: 1,
  thisWeekCompletionCount: 1,
  doneMonthCompletionCount: 1,
  done: {
    count: 1,
    aggregateEstSeconds: 1200,
    tasks: [
      boardTask(
        "51111111-1111-4111-8111-111111111117",
        "Confirm agenda",
        1200,
        "Work",
        "#48d6c5",
        "2026-09-08T09:00:00Z",
        { timeTakenSeconds: "1320" },
      ),
    ],
  },
};

const allListsBoardFixtureSnapshot: ListBoardSnapshot = {
  ...listBoardFixtureSnapshot,
  todayCompletionCount: 2,
  thisWeekCompletionCount: 2,
  doneMonthCompletionCount: 2,
  target: {
    kind: "all_lists",
    id: null,
    title: "All Lists",
    color: null,
  },
  backlog: {
    count: 2,
    aggregateEstSeconds: 4500,
    tasks: [
      boardTask("61111111-1111-4111-8111-111111111111", "Prepare quarterly outline", 3600),
      boardTask("61111111-1111-4111-8111-111111111112", "Plan weekend errands", 900, "Personal", "#b7d96d"),
    ],
  },
  thisWeek: {
    count: 2,
    aggregateEstSeconds: 5400,
    tasks: [
      boardTask("61111111-1111-4111-8111-111111111113", "Refine presentation", 2700),
      boardTask(
        "61111111-1111-4111-8111-111111111114",
        "Book dentist appointment",
        2700,
        "Personal",
        "#b7d96d",
        null,
        { scheduledLocalDate: "2026-09-12", scheduledLocalTime: "09:30" },
      ),
    ],
  },
  today: {
    count: 2,
    aggregateEstSeconds: 4500,
    tasks: [
      boardTask(
        "61111111-1111-4111-8111-111111111115",
        "Prepare project review",
        3600,
        "Work",
        "#48d6c5",
        null,
        { timeTakenSeconds: "900", scheduledLocalDate: "2026-09-07", isOverdue: true },
      ),
      boardTask("61111111-1111-4111-8111-111111111116", "Pick up groceries", 900, "Personal", "#b7d96d"),
    ],
  },
  done: {
    count: 2,
    aggregateEstSeconds: 2100,
    tasks: [
      boardTask(
        "61111111-1111-4111-8111-111111111117",
        "Confirm agenda",
        1200,
        "Work",
        "#48d6c5",
        "2026-09-08T09:00:00Z",
        { timeTakenSeconds: "1320" },
      ),
      boardTask(
        "61111111-1111-4111-8111-111111111118",
        "Morning walk",
        900,
        "Personal",
        "#b7d96d",
        "2026-09-08T08:30:00Z",
        { timeTakenSeconds: "840" },
      ),
    ],
  },
};

const editFixtureList: HomeListCardSnapshot = {
  ...homeFixtureSnapshot.lists[0],
  color: "#48d6c5",
  iconAsset: "list-icons/work.svg",
};

function FoundationFixtureSurface() {
  return (
    <main className="visual-fixture" data-visual-fixture="foundation">
      <section className="visual-fixture__card">
        <div>
          <h1 className="visual-fixture__title type-section-title">Foundation fixture</h1>
          <p className="visual-fixture__meta type-metadata">Stable geometry · {theme} theme</p>
        </div>
        <p className="visual-fixture__timer type-live-timer" data-timer-numerals="true">12:34</p>
        <button type="button" className="visual-fixture__button motion-interactive">Primary action</button>
      </section>

      <section className="visual-fixture__states" aria-label="Semantic state colors">
        <div className="visual-fixture__swatch visual-fixture__swatch--accent" aria-label="Accent" />
        <div className="visual-fixture__swatch visual-fixture__swatch--success" aria-label="Success" />
        <div className="visual-fixture__swatch visual-fixture__swatch--warning" aria-label="Warning" />
        <div className="visual-fixture__swatch visual-fixture__swatch--destructive" aria-label="Destructive" />
      </section>
    </main>
  );
}

function ShellPlaceholderFixture() {
  return (
    <section className="app-shell__placeholder" aria-labelledby="app-shell-page-title">
      <p className="app-shell__eyebrow type-metadata">Planning</p>
      <h1 id="app-shell-page-title" className="app-shell__page-title type-page-title">Home</h1>
      <p className="app-shell__description">Stable shell geometry fixture.</p>
    </section>
  );
}

const fixtureAction = () => undefined;
const fixtureSave = async () => undefined;

function ListEditorFixture({ mode }: { mode: "create" | "edit" }) {
  return (
    <>
      <AppShell
        fixtureMode
        homeContent={<HomeDashboard fixtureSnapshot={homeFixtureSnapshot} fixtureHour={20} />}
      />
      <ListEditorModal
        mode={mode}
        initialList={mode === "edit" ? editFixtureList : undefined}
        onRequestClose={fixtureAction}
        onSave={fixtureSave}
      />
    </>
  );
}

const emptyBoardLane = { count: 0, aggregateEstSeconds: 0, tasks: [] };
const emptyBoardFixtureSnapshot: ListBoardSnapshot = {
  ...listBoardFixtureSnapshot, backlog: emptyBoardLane, thisWeek: emptyBoardLane,
  today: emptyBoardLane, done: emptyBoardLane, todayCompletionCount: 0,
  thisWeekCompletionCount: 0, doneMonthCompletionCount: 0,
};

const longTitleGreek = "Προετοιμασία αναλυτικής παρουσίασης για την επόμενη εβδομαδιαία συνάντηση και αναθεώρηση του προγραμματισμού";
const longTitleLatin = "Prepare the detailed quarterly presentation and review the customer feedback before the next planning session";
const longTitleToken = "UnbrokenIdentifierForAnImportedTaskThatMustNotOverflowTheReservedActionRail";
const longBoardFixtureSnapshot: ListBoardSnapshot = {
  ...listBoardFixtureSnapshot,
  today: { ...listBoardFixtureSnapshot.today, tasks: listBoardFixtureSnapshot.today.tasks.map((task, i) =>
    ({ ...task, title: i === 0 ? longTitleGreek : longTitleLatin })) },
  thisWeek: { ...listBoardFixtureSnapshot.thisWeek, tasks: listBoardFixtureSnapshot.thisWeek.tasks.map((task, i) =>
    i === 0 ? { ...task, title: longTitleToken } : task) },
  done: { ...listBoardFixtureSnapshot.done, tasks: listBoardFixtureSnapshot.done.tasks.map(task => ({ ...task, title: longTitleLatin })) },
};

function ListBoardFixture({ aggregate, showFilters = false, empty = false, longTitles = false }: { aggregate: boolean; showFilters?: boolean; empty?: boolean; longTitles?: boolean }) {
  const baseline = empty ? emptyBoardFixtureSnapshot : longTitles ? longBoardFixtureSnapshot : aggregate ? allListsBoardFixtureSnapshot : listBoardFixtureSnapshot;
  const snapshot = showFilters ? { ...baseline, displayToday: "2026-09-08", weekStartsOn: 1 } : baseline;
  return (
    <AppShell
      fixtureMode
      homeContent={
        <ListBoard
          target={aggregate ? { kind: "all" } : { kind: "list", id: snapshot.target.id! }}
          fixtureSnapshot={snapshot}
          fixtureShowFilters={showFilters}
        />
      }
    />
  );
}

const taskCardFixtureStates: TaskCardFixtureState[] = [
  "normal",
  "action_revealed",
  "scheduled",
  "overdue",
  "done",
  "inline_create",
  "notes_expanded",
  "subtasks_expanded",
  "paused_editable",
  "destructive_confirm",
];

function stateLabel(state: TaskCardFixtureState): string {
  return state.replace(/_/g, " ");
}

function taskForFixtureState(state: TaskCardFixtureState, index: number): ListBoardTask {
  const base = boardTask(
    `71111111-1111-4111-8111-1111111111${String(index).padStart(2, "0")}`,
    state === "inline_create" ? "New task" : `Task card · ${stateLabel(state)}`,
    3600,
    "Work",
    "#48d6c5",
    state === "done" ? "2026-09-08T09:00:00Z" : null,
    { timeTakenSeconds: state === "done" ? "2700" : "900" },
  );

  if (state === "scheduled") {
    return { ...base, scheduledLocalDate: "2026-09-09", scheduledLocalTime: "14:30" };
  }
  if (state === "overdue") {
    return { ...base, scheduledLocalDate: "2026-09-07", isOverdue: true };
  }
  return base;
}

function TaskCardStatesFixture() {
  return (
    <AppShell
      fixtureMode
      homeContent={
        <section className="task-card-state-fixture" data-task-card-state-fixture="true" aria-labelledby="task-card-state-title">
          <header className="task-card-state-fixture__header">
            <p className="app-shell__eyebrow type-metadata">Task cards</p>
            <h1 id="task-card-state-title" className="type-page-title">State model</h1>
          </header>
          <div className="task-card-state-fixture__grid">
            {taskCardFixtureStates.map((state, index) => (
              <div key={state} className="task-card-state-fixture__item" data-task-card-fixture={state}>
                <span className="task-card-state-fixture__label type-metadata">{stateLabel(state)}</span>
                <TaskCard task={taskForFixtureState(state, index)} aggregateView fixtureState={state} />
              </div>
            ))}
          </div>
        </section>
      }
    />
  );
}

// B45: the real TaskCard overflow menu, opened without any persistence calls.
// This supplements source-level route checks; it does not simulate Rust edits.
function RecurringParentMenuFixture() {
  const task = {
    ...taskForFixtureState("normal", 0),
    title: "Repeat weekly review",
    recurrenceRuleId: "84444444-4444-4444-8444-444444444444",
    recurrenceCadence: "weekdays" as const,
  };
  return (
    <AppShell
      fixtureMode
      homeContent={
        <section className="task-recurring-menu-fixture" data-task-recurring-menu-fixture="true" aria-label="Recurring parent task menu fixture">
          <h1 className="type-page-title">Recurring parent task</h1>
          <div className="task-recurring-menu-fixture__card">
            <TaskCard
              task={task}
              aggregateView
              fixtureState="action_revealed"
              actions={{
                onSchedule: fixtureAction,
                onRemoveRecurring: fixtureAction,
                onChangeList: fixtureAction,
                onDuplicate: fixtureAction,
                onDelete: fixtureAction,
              }}
            />
          </div>
        </section>
      }
    />
  );
}

function HabitsFixture() {
  const day = "2026-12-30";
  const listId = "fixture-work";
  const habits: Habit[] = [
    { id: "completed", listId, version: 1, paused: false, next: day,
      config: { ...newHabit(day), name: "Read a chapter", target: 1 } },
    { id: "partial", listId, version: 1, paused: false, next: day,
      config: { ...newHabit(day), name: "Review vocabulary", target: 3 } },
    { id: "timed", listId, version: 1, paused: false, next: day,
      config: { ...newHabit(day), name: "Practice", unit: "seconds", target: 600, timer: true } },
  ];
  const periods: Period[] = habits.map((habit, index) => ({
    habitId: habit.id, name: habit.config.name, unit: habit.config.unit, target: habit.config.target,
    timer: habit.config.timer, slot: "", label: "", checked: index < 2 ? 1 : 0,
    seconds: index === 2 ? 120 : 0, revision: 1, taskId: index === 2 ? "fixture-timer-task" : null,
  }));
  const data = { today: day, lists: [{ id: listId, title: "Work" }], habits, periods };
  return <AppShell fixtureMode homeContent={<section className="habits-visual-fixture" data-habits-visual-fixture="true">
    <h1 className="type-page-title">Today · Habits</h1>
    <div className="habits-visual-fixture__grid">
      <div data-habits-state="ready"><p className="type-metadata">Ready</p>
        <TodayHabitsView listId={listId} data={data} busy={false} onCheck={fixtureAction} onStart={fixtureAction} />
      </div>
      <div data-habits-state="busy"><p className="type-metadata">Pending action</p>
        <TodayHabitsView listId={listId} data={data} busy onCheck={fixtureAction} onStart={fixtureAction} />
      </div>
    </div>
  </section>} />;
}

const planningBoard: ListBoardSnapshot = {
  ...listBoardFixtureSnapshot, displayToday: "2026-09-08", weekStartsOn: 1,
};
const planningTasks = boardInventory(planningBoard);
const calendarFixtureReads: CalendarReadFixture = {
  snapshot: {
    version: "visual-calendar-v1", lists: [{ id: planningBoard.target.id!, title: "Work" }],
    blocks: [
      { id: "visual-block-review", taskId: planningBoard.today.tasks[0].id,
        startMs: Date.parse("2026-09-08T05:00:00Z"), endMs: Date.parse("2026-09-08T06:30:00Z"),
        day: "2026-09-08", time: "08:00", offset: "+03:00", minutes: 90 },
      { id: "visual-block-client", taskId: planningBoard.today.tasks[1].id,
        startMs: Date.parse("2026-09-08T06:30:00Z"), endMs: Date.parse("2026-09-08T07:30:00Z"),
        day: "2026-09-08", time: "09:30", offset: "+03:00", minutes: 60 },
    ],
  },
  overlays: [
    { id: "visual-habit", kind: "habit", listId: planningBoard.target.id!, title: "Practice",
      day: "2026-09-08", startMs: null, minute: null, durationMinutes: 10,
      taskId: null, parentTaskId: null, completed: false, color: "#48d6c5" },
    { id: "visual-actual", kind: "actual", listId: planningBoard.target.id!, title: "Project review",
      day: "2026-09-08", startMs: Date.parse("2026-09-08T05:00:00Z"), minute: 480,
      durationMinutes: 25, taskId: planningBoard.today.tasks[0].id, parentTaskId: null, completed: false, color: "#48d6c5" },
  ],
};
const calendarFixtureNow = Date.parse("2026-09-08T05:30:00Z");
const planningPriorities: (Priority | null)[] = [null, null, "asap", "week", "later", "backlog"];
const matrixFixtureSnapshot: MatrixSnapshot = {
  version: "visual-matrix-v1", undo: null,
  rows: planningTasks.filter(task => !task.completedAt).map((task, index) => {
    const lane = index < 2 ? "backlog" : index < 4 ? "this_week" : "today";
    return { taskId: task.id, listId: task.listId, updatedAt: "2026-09-08T07:00:00Z",
      priority: planningPriorities[index], manualLane: lane, effectiveLane: lane,
      active: false, protectedLane: index === 4 };
  }),
};
const calendarFixtures = {
  Day: { ...calendarFixtureReads, now: calendarFixtureNow, mode: "Day" as const },
  Week: { ...calendarFixtureReads, now: calendarFixtureNow, mode: "Week" as const },
};

function PlanningFixture({ view, mode = "Day" }: { view: "calendar" | "matrix"; mode?: Extract<CalendarMode, "Day" | "Week"> }) {
  return <AppShell fixtureMode homeContent={<ListBoard target={{ kind: "list", id: planningBoard.target.id! }}
    fixtureSnapshot={planningBoard} fixtureShowFilters
    fixturePlanning={{ initialView: view, calendar: calendarFixtures[mode], matrix: matrixFixtureSnapshot,
      capacity: { weekdays: false, working: view === "calendar", from: "08:00", to: "17:00" } }} />} />;
}

const routineDay = "2026-09-08";
const routineList = planningBoard.target.id!;
const routineBase: BoardRecurrenceRule = {
  id: "visual-rule-weekly", intervalCount: 1, unit: "week", weekdayMask: 2,
  monthDay: null, startsLocalDate: routineDay, localTime: "09:00", timezone: "Europe/Athens",
  replaceExisting: false, isActive: true, updatedAt: "2026-09-08T06:00:00Z",
};
const routineRows: TaskRoutine[] = [
  { taskId: planningBoard.backlog.tasks[0].id, listId: routineList, listTitle: "Work", title: "Weekly review",
    recurrence: routineBase, nextLocalDate: routineDay },
  { taskId: planningBoard.backlog.tasks[1].id, listId: routineList, listTitle: "Work", title: "Monthly planning",
    recurrence: { ...routineBase, id: "visual-rule-monthly", unit: "month", monthDay: 8, weekdayMask: 0, isActive: false },
    nextLocalDate: null },
];
const routineHabits = {
  today: routineDay, lists: [{ id: routineList, title: "Work" }], periods: [],
  habits: [
    { id: "routine-read", listId: routineList, version: 1, paused: false, next: routineDay,
      config: { ...newHabit(routineDay), name: "Read a chapter", target: 1 } },
    { id: "routine-practice", listId: routineList, version: 1, paused: true, next: routineDay,
      config: { ...newHabit(routineDay), name: "Practice", unit: "seconds" as const, target: 600, timer: true } },
  ],
};

function RoutinesPlanningFixture() {
  const [open, setOpen] = useState(true);
  return <AppShell fixtureMode homeContent={<section className="routines-visual-fixture" data-routines-visual-fixture="true">
    {!open ? <button type="button" onClick={() => setOpen(true)}>Open routines</button> :
      <RoutinesPanel displayTimezone={planningBoard.displayTimezone} fixtureRows={routineRows} onClose={() => setOpen(false)}
        renderHabits={query => <HabitRoutinesView listId={null} query={query} data={routineHabits} busy={false}
          change={async () => false} />} />}
  </section>} />;
}

// Render the actual inline forms with isolated state, without native IPC.
// Requests only increment local intent counters. Completion is displayed only
// after an independently supplied read projection, never on a pending click.
function InlineBoardInteractionSurface() {
  const task = listBoardFixtureSnapshot.today.tasks[0];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const [titlePending, setTitlePending] = useState(false);
  const [titleIntents, setTitleIntents] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [est, setEst] = useState("");
  const [tags, setTags] = useState<Tag[]>([]);
  const [createPending, setCreatePending] = useState(false);
  const [createIntents, setCreateIntents] = useState(0);
  const [completionPending, setCompletionPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [completionIntents, setCompletionIntents] = useState(0);
  const [completionProjection, setCompletionProjection] = useState(0);
  return <section className="board-inline-fixture" data-inline-fixture="true"
    data-title-intents={titleIntents} data-create-intents={createIntents}
    data-title-draft={draft} data-create-draft={createTitle}
    data-completion-intents={completionIntents} data-completion-projection={completionProjection}>
    <h1 className="type-section-title">Inline task controls</h1>
    <div className="board-inline-fixture__grid">
      <div data-inline-part="title">
        <p className="type-metadata">Title editor · isolated draft</p>
        <TaskCard task={task} aggregateView={false} historyEnabled={false}
          onTitleEdit={() => { setDraft(task.title); setEditing(true); }}
          titleEditor={editing ? { value: draft, pending: titlePending, ready: true,
            onChange: setDraft, onSubmit: () => setTitleIntents(n => n + 1), onCancel: () => setEditing(false) } : undefined} />
        <button type="button" className="board-inline-fixture__control" data-fixture-title-pending
          onClick={() => setTitlePending(v => !v)} aria-pressed={titlePending}>Pending title request</button>
      </div>
      <div data-inline-part="create">
        <p className="type-metadata">Create editor · isolated draft</p>
        {creating ? <InlineCreateEditor tags={tags} onTagsChange={setTags} title={createTitle} est={est}
          autoParseEstFromTitle={false} pending={createPending} resetOrdinal={0} laneTitle="Today"
          onChange={setCreateTitle} onEstChange={setEst} onSubmit={() => setCreateIntents(n => n + 1)}
          onCancel={() => setCreating(false)} /> :
          <button type="button" className="list-board-lane__add-task motion-interactive"
            data-fixture-create onClick={() => { setCreateTitle(""); setEst(""); setTags([]); setCreating(true); }}>+ Add task</button>}
        <button type="button" className="board-inline-fixture__control" data-fixture-create-pending
          onClick={() => setCreatePending(v => !v)} aria-pressed={createPending}>Pending create request</button>
      </div>
      <div data-inline-part="completion">
        <p className="type-metadata">Authoritative completion projection</p>
        <TaskCard key={completionProjection >= 3 ? "restored" : "current"}
          task={{ ...listBoardFixtureSnapshot.backlog.tasks[0],
            completedAt: completed ? "2026-09-08T09:00:00Z" : null }} aggregateView={false}
          historyEnabled={false} interactionDisabled={completionPending}
          onComplete={() => { setCompletionIntents(n => n + 1); setCompletionPending(true); }} />
        <button type="button" className="board-inline-fixture__control" data-fixture-project-completion
          onClick={() => { setCompleted(true); setCompletionPending(false); setCompletionProjection(n => n + 1); }}>Supply committed projection</button>
      </div>
    </div>
  </section>;
}

function VisualFixtureSurface() {
  if (fixture === "app-shell") {
    return <AppShell fixtureMode homeContent={<ShellPlaceholderFixture />} />;
  }
  if (fixture === "home") {
    return (
      <AppShell
        fixtureMode
        homeContent={<HomeDashboard fixtureSnapshot={homeFixtureSnapshot} fixtureHour={20} />}
      />
    );
  }
  if (fixture === "list-card-states") {
    return (
      <AppShell
        fixtureMode
        homeContent={
          <HomeDashboard
            fixtureSnapshot={interactionFixtureSnapshot}
            fixtureHour={20}
            fixtureHoverListId="33333333-3333-4333-8333-333333333333"
            getListCardActions={() => ({
              onOpen: fixtureAction,
              onEdit: fixtureAction,
              onDuplicate: fixtureAction,
              onArchive: fixtureAction,
            })}
            onCreateList={fixtureAction}
          />
        }
      />
    );
  }
  if (fixture === "list-editor-create") return <ListEditorFixture mode="create" />;
  if (fixture === "list-editor-edit") return <ListEditorFixture mode="edit" />;
  if (fixture === "list-board" || fixture === "list-board-wide") return <ListBoardFixture aggregate={false} />;
  if (fixture === "list-board-all") return <ListBoardFixture aggregate />;
  if (fixture === "task-card-states") return <TaskCardStatesFixture />;
  if (fixture === "task-recurring-menu") return <RecurringParentMenuFixture />;
  if (fixture === "habits") return <HabitsFixture />;
  if (fixture === "board-filters" || fixture === "board-filters-reduced") return <ListBoardFixture aggregate={false} showFilters />;
  if (fixture === "board-empty") return <ListBoardFixture aggregate={false} empty />;
  if (fixture === "board-long-titles") return <ListBoardFixture aggregate={false} longTitles />;
  if (fixture === "board-inline" || fixture === "board-inline-reduced") return <AppShell fixtureMode homeContent={<InlineBoardInteractionSurface />} />;
  if (fixture === "board-loading" || fixture === "board-error") return <AppShell fixtureMode homeContent={
    <BoardReadState error={fixture === "board-error" ? "The local planning board could not be read." : null} />} />;
  if (fixture === "calendar-day" || fixture === "calendar-week") return <PlanningFixture view="calendar" mode={fixture === "calendar-day" ? "Day" : "Week"} />;
  if (fixture === "matrix" || fixture === "matrix-review") return <PlanningFixture view="matrix" />;
  if (fixture === "routines-tasks" || fixture === "routines-habits") return <RoutinesPlanningFixture />;
  return <FoundationFixtureSurface />;
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Visual fixture root is missing.");
}

flushSync(() => {
  createRoot(rootElement).render(<VisualFixtureSurface />);
});

if (fixture === "task-recurring-menu") {
  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-task-recurring-menu-fixture="true"] button[aria-label="Task actions"]',
  );
  if (!trigger) throw new Error("Recurring parent Task actions trigger is missing.");
  flushSync(() => trigger.click());
  if (!document.querySelector('[data-task-recurring-menu-fixture="true"] .overlay-menu[data-open="true"]')) {
    throw new Error("Recurring parent Task actions menu did not open.");
  }
}

if (fixture === "list-card-states") {
  const menuTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="More actions for Study"]');
  if (!menuTrigger) throw new Error("List-card state fixture menu trigger is missing.");
  flushSync(() => menuTrigger.click());
}

function boardFilterGeometry() {
  const trigger = document.querySelector<HTMLButtonElement>(".board-filters .overlay-trigger")!;
  const panel = document.querySelector<HTMLElement>(".board-filters .overlay-popover")!;
  const clear = panel.querySelector<HTMLButtonElement>(".board-filters__clear")!;
  const status = () => panel.querySelector('[role="status"]')?.textContent;
  const option = (group: string, value: string) => panel.querySelector<HTMLInputElement>(
    `[data-filter-group="${group}"][data-filter-value="${value}"] input`)!;
  const overdue = option("Dates", "Overdue");
  const today = option("Dates", "Today");
  const noEstimate = option("Estimated time", "No estimate");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const closedTransform = getComputedStyle(panel).transform;
  const durationMs = (element: Element) => Math.round(Math.max(...getComputedStyle(element).transitionDuration
    .split(",").map(value => value.trim().endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000)));
  const actualTaskIds = () => Array.from(document.querySelectorAll<HTMLElement>('[data-board-task="task-card"]'))
    .map(task => task.dataset.taskId);
  const overdueId = "51111111-1111-4111-8111-111111111115";
  const todayId = "51111111-1111-4111-8111-111111111116";
  trigger.focus();
  flushSync(() => trigger.click());
  const initial = trigger.getAttribute("aria-expanded") === "true" && status() === "7 / 7 tasks" && clear.disabled;
  overdue.focus();
  flushSync(() => overdue.click());
  const one = overdue.checked && status() === "1 / 7 tasks" && !clear.disabled
    && document.activeElement === overdue && actualTaskIds().includes(overdueId)
    && !actualTaskIds().includes(todayId);
  flushSync(() => today.click());
  const sameGroup = today.checked && overdue.checked && status() === "2 / 7 tasks"
    && actualTaskIds().includes(overdueId) && actualTaskIds().includes(todayId);
  flushSync(() => noEstimate.click());
  const crossGroup = noEstimate.checked && status() === "0 / 7 tasks"
    && !actualTaskIds().includes(overdueId) && !actualTaskIds().includes(todayId);
  const filteredEmpty = Array.from(document.querySelectorAll<HTMLElement>('.list-board-lane:not([data-folded="true"]) [data-board-empty="filtered"]'))
    .some(node => node.textContent === "No matching tasks" && node.getBoundingClientRect().height > 0);
  flushSync(() => clear.click());
  const cleared = status() === "7 / 7 tasks" && clear.disabled
    && !overdue.checked && !today.checked && !noEstimate.checked && !trigger.querySelector("b");
  overdue.focus();
  flushSync(() => overdue.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  const escapeRestored = panel.dataset.open === "false" && document.activeElement === trigger;
  flushSync(() => trigger.click());
  flushSync(() => overdue.click());
  // Rapid repeated toggles must preserve the selection and leave one open panel.
  for (let i = 0; i < 3; i++) {
    flushSync(() => trigger.click());
    flushSync(() => trigger.click());
  }
  const rapidToggle = panel.dataset.open === "true" && overdue.checked && status() === "1 / 7 tasks";
  const motion = { reducedMotion, panelMs: durationMs(panel), rowMs: durationMs(overdue.closest("label")!),
    noDisplacement: closedTransform === "none" && getComputedStyle(panel).transform === "none",
    property: getComputedStyle(panel).transitionProperty };
  // Final screenshot shows an actual active filter, not an artificial overlay.
  const finalActive = trigger.getAttribute("aria-expanded") === "true" && trigger.getAttribute("aria-label") === "Filters, 1 active"
    && trigger.querySelector("b")?.textContent === "1" && status() === "1 / 7 tasks" && overdue.checked;
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--workspace-card);color:var(--color-accent-on-solid);";
  document.body.append(reference);
  const expected = getComputedStyle(reference);
  const badge = trigger.querySelector("b")!;
  const surface = getComputedStyle(panel).backgroundColor === expected.backgroundColor
    && getComputedStyle(panel.querySelector(".board-filters__heading")!).backgroundColor === expected.backgroundColor
    && getComputedStyle(badge).color === expected.color;
  reference.remove();
  const rect = panel.getBoundingClientRect();
  const main = panel.closest("main")!.getBoundingClientRect();
  panel.scrollTop = panel.scrollHeight;
  const last = panel.querySelector("fieldset:last-child")!.getBoundingClientRect();
  const bottomReachable = panel.scrollTop > 0 && last.bottom <= rect.bottom + 1;
  panel.scrollTop = 0;
  return { initial, one, sameGroup, crossGroup, cleared, escapeRestored, finalActive, surface, filteredEmpty, rapidToggle, motion,
    contained: panel.scrollWidth <= panel.clientWidth + 1 && rect.left >= main.left - 1
      && rect.right <= main.right + 1 && rect.top >= main.top - 1 && rect.bottom <= main.bottom + 1
      && rect.width > 0 && rect.height > 0,
    scrollable: panel.scrollHeight > panel.clientHeight && bottomReachable };
}

function longBoardGeometry() {
  const root = document.querySelector<HTMLElement>(".list-board")!;
  const titles = [longTitleGreek, longTitleLatin, longTitleToken].map(value => {
    const title = Array.from(root.querySelectorAll<HTMLElement>(".list-board-task__title"))
      .find(node => node.textContent === value && node.closest(".list-board-lane")?.getAttribute("data-board-lane") !== "Done")!;
    const card = title.closest<HTMLElement>(".list-board-task")!;
    const rail = card.querySelector<HTMLElement>(".list-board-task__action-slot")!;
    const box = title.getBoundingClientRect(), cardBox = card.getBoundingClientRect(), railBox = rail.getBoundingClientRect();
    const css = getComputedStyle(title), lineHeight = parseFloat(css.lineHeight);
    return { fullTitle: title.title === value, width: Math.round(box.width), height: Math.round(box.height),
      twoLines: box.height > lineHeight + 1 && box.height <= lineHeight * 2 + 1,
      clamp: css.webkitLineClamp === "2", horizontal: title.scrollWidth <= title.clientWidth + 1,
      contained: box.left >= cardBox.left - 1 && box.right <= cardBox.right + 1
        && box.top >= cardBox.top - 1 && box.bottom <= cardBox.bottom + 1,
      separated: railBox.top >= box.bottom - 1 || railBox.left >= box.right - 1 };
  });
  const done = root.querySelector<HTMLElement>('[data-board-lane="Done"]')!;
  const toggle = done.querySelector<HTMLButtonElement>(".list-board-lane__toggle")!;
  flushSync(() => toggle.click());
  const title = done.querySelector<HTMLElement>(".list-board-task__title")!;
  const compactDone = title.title === longTitleLatin && getComputedStyle(title).whiteSpace === "nowrap"
    && title.getBoundingClientRect().height <= parseFloat(getComputedStyle(title).lineHeight) + 1;
  flushSync(() => toggle.click());
  return { titles, compactDone, restored: done.dataset.folded === "true", noMissingCards: root.querySelectorAll(".list-board-task").length === 7 };
}

function inlineBoardGeometry() {
  const host = document.querySelector<HTMLElement>("[data-inline-fixture]")!;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const click = (node: HTMLElement) => flushSync(() => node.click());
  const setText = (node: HTMLInputElement, value: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const escape = (node: HTMLElement, isComposing = false) => flushSync(() => node.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing })));
  const submit = (form: HTMLElement) => flushSync(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const titleButton = () => el<HTMLButtonElement>('[data-task-title-control="open"]');
  click(titleButton());
  let input = el<HTMLInputElement>('[data-task-title-control="input"]');
  const titleFocused = document.activeElement === input;
  setText(input, longTitleGreek);
  const titleDraft = host.dataset.titleDraft === longTitleGreek && input.value === longTitleGreek;
  escape(input, true);
  const compositionPreserved = !!el('[data-task-title-editor="true"]');
  click(el("[data-fixture-title-pending]"));
  const titleLocked = input.disabled && el<HTMLButtonElement>('[data-task-title-control="save"]').disabled
    && el<HTMLButtonElement>('[data-task-title-control="cancel"]').disabled;
  submit(el('[data-task-title-editor="true"]'));
  escape(input);
  const titlePendingGuard = host.dataset.titleIntents === "0" && !!el('[data-task-title-editor="true"]');
  click(el("[data-fixture-title-pending]"));
  input.focus();
  escape(input);
  const titleRestored = !el('[data-task-title-editor="true"]') && document.activeElement === titleButton()
    && titleButton().textContent === listBoardFixtureSnapshot.today.tasks[0].title;
  click(titleButton());
  input = el<HTMLInputElement>('[data-task-title-control="input"]');
  setText(input, longTitleLatin);
  submit(el('[data-task-title-editor="true"]'));
  const titleIntent = host.dataset.titleIntents === "1";
  // A delayed dismissal must not take focus from an unrelated control.
  const outside = el<HTMLButtonElement>("[data-fixture-title-pending]");
  outside.focus();
  click(el('[data-task-title-control="cancel"]'));
  const noFocusSteal = document.activeElement === outside && !el('[data-task-title-editor="true"]');
  click(el("[data-fixture-create]"));
  const createInput = el<HTMLInputElement>('[data-task-create-title="true"]');
  const createForm = el<HTMLFormElement>('[data-board-task-create="editor"]');
  const createFocused = document.activeElement === createInput;
  const createConfirm = el<HTMLButtonElement>(".list-board-task-create__confirm");
  const blankGuard = createConfirm.disabled;
  setText(createInput, "Plan the next review");
  const createDraft = host.dataset.createDraft === "Plan the next review" && !createConfirm.disabled;
  // Escape belongs to the input method while a composition is active, even in
  // the estimate field which does not use the quick-Tag keyboard handler.
  escape(createInput, true);
  const createTitleCompositionPreserved = createForm.isConnected && document.activeElement === createInput
    && createInput.value === "Plan the next review" && host.dataset.createIntents === "0";
  const estimateInput = el<HTMLInputElement>('[data-task-create-est="true"]');
  estimateInput.focus();
  setText(estimateInput, "00:30");
  escape(estimateInput, true);
  const createEstimateCompositionPreserved = createForm.isConnected && document.activeElement === estimateInput
    && estimateInput.value === "00:30" && createInput.value === "Plan the next review"
    && host.dataset.createIntents === "0";
  createInput.focus();
  const motionStyle = getComputedStyle(createForm);
  const animation = { name: motionStyle.animationName, duration: motionStyle.animationDuration,
    reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches };
  click(el("[data-fixture-create-pending]"));
  const createLocked = createInput.disabled && createConfirm.disabled && el<HTMLButtonElement>('[data-task-create-cancel="true"]').disabled;
  submit(createForm);
  escape(createInput);
  const createPendingGuard = host.dataset.createIntents === "0" && !!el('[data-board-task-create="editor"]');
  click(el("[data-fixture-create-pending]"));
  click(createConfirm);
  const createIntent = host.dataset.createIntents === "1";
  createInput.focus();
  escape(createInput);
  const createCancelled = !el('[data-board-task-create="editor"]');
  // Reopen/cancel immediately, before the entry animation could finish.
  let interruptedCreate = true;
  for (let i = 0; i < 3; i++) {
    click(el("[data-fixture-create]"));
    const freshInput = el<HTMLInputElement>('[data-task-create-title="true"]');
    interruptedCreate = interruptedCreate && document.activeElement === freshInput && freshInput.value === "";
    setText(freshInput, "Discard interrupted draft");
    // Ordinary Escape must still cancel from either input.
    const cancelInput = i === 2 ? el<HTMLInputElement>('[data-task-create-est="true"]') : freshInput;
    cancelInput.focus();
    escape(cancelInput);
    interruptedCreate = interruptedCreate && !el('[data-board-task-create="editor"]');
  }
  interruptedCreate = interruptedCreate && host.dataset.createIntents === "1";
  click(el("[data-fixture-create]"));
  setText(el<HTMLInputElement>('[data-task-create-title="true"]'), "Prepare next review");
  const complete = el<HTMLButtonElement>('[data-inline-part="completion"] [data-task-completion-control="complete"]');
  click(complete);
  const pendingCard = el('[data-inline-part="completion"] .list-board-task');
  const notOptimistic = complete.disabled && pendingCard.dataset.completed === "false"
    && !pendingCard.querySelector(".list-board-task__completion-mark svg");
  click(complete);
  const completionSingleIntent = host.dataset.completionIntents === "1"
    && pendingCard.dataset.completed === "false";
  click(el("[data-fixture-project-completion]"));
  const mark = el('[data-inline-part="completion"] .list-board-task__completion-mark');
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--color-completed)";
  document.body.append(reference);
  const committed = pendingCard.dataset.completed === "true" && !!mark.querySelector("svg")
    && getComputedStyle(mark).backgroundColor === getComputedStyle(reference).backgroundColor;
  // A refresh supplies a new task object with the same authoritative completedAt.
  // A remount models returning to an already-completed task, not a new completion.
  // Only inspect feedback animations on the completion mark, not unrelated hover.
  const settled = (node: HTMLElement) => {
    void getComputedStyle(node).animationName;
    return node.getAnimations({ subtree: true }).every(a => a.playState === "finished" || a.playState === "idle");
  };
  // Allow the initial committed feedback to finish; never finish a replay.
  for (const active of mark.getAnimations({ subtree: true })) {
    const endTime = active.effect?.getComputedTiming().endTime;
    if (typeof endTime === "number" && Number.isFinite(endTime) && active.playState !== "finished") active.finish();
  }
  const initialSettled = settled(mark);
  click(el("[data-fixture-project-completion]"));
  const refreshedMark = el('[data-inline-part="completion"] .list-board-task__completion-mark');
  const refreshNoReplay = initialSettled && host.dataset.completionProjection === "2" && refreshedMark === mark
    && !!refreshedMark.querySelector("svg") && settled(refreshedMark)
    && getComputedStyle(refreshedMark).backgroundColor === getComputedStyle(reference).backgroundColor;
  click(el("[data-fixture-project-completion]"));
  const restoredMark = el('[data-inline-part="completion"] .list-board-task__completion-mark');
  const remountNoReplay = host.dataset.completionProjection === "3" && restoredMark !== refreshedMark
    && !!restoredMark.querySelector("svg") && settled(restoredMark)
    && getComputedStyle(restoredMark).backgroundColor === getComputedStyle(reference).backgroundColor
    && host.dataset.completionIntents === "1" && !el('[data-inline-part="completion"] [data-task-completion-control="complete"]');
  reference.remove();
  // Leave the actual create form and committed card in the final capture.
  return { titleFocused, titleDraft, compositionPreserved, titleLocked, titlePendingGuard, titleRestored, titleIntent,
    noFocusSteal, createFocused, blankGuard, createDraft, createLocked, createPendingGuard, createIntent, createCancelled,
    createTitleCompositionPreserved, createEstimateCompositionPreserved, interruptedCreate, notOptimistic,
    completionSingleIntent, committed, refreshNoReplay, remountNoReplay, animation };
}

function boardReadGeometry() {
  const board = document.querySelector<HTMLElement>(".list-board")!;
  const main = board.closest("main")!.getBoundingClientRect();
  const bounds = board.getBoundingClientRect();
  if (fixture === "board-empty") {
    const lanes = Array.from(board.querySelectorAll<HTMLElement>(".list-board-lane"));
    const empty = lanes.map(lane => ({
      title: lane.dataset.boardLane,
      label: lane.querySelector("[data-board-empty]")?.textContent,
      state: lane.querySelector<HTMLElement>("[data-board-empty]")?.dataset.boardEmpty,
      count: lane.querySelector(".list-board-lane__count")?.textContent?.trim(),
    }));
    const slots = Array.from(board.querySelectorAll<HTMLButtonElement>("[data-board-add-task],[data-board-add-task-top]"));
    const sides = lanes.filter(lane => lane.dataset.folded === "true");
    const toggles = sides.map(lane => {
      const button = lane.querySelector<HTMLButtonElement>(".list-board-lane__toggle")!;
      flushSync(() => button.click());
      const expanded = button.getAttribute("aria-expanded") === "true" && !lane.hasAttribute("data-folded")
        && (lane.querySelector<HTMLElement>("[data-board-empty]")?.getBoundingClientRect().height ?? 0) > 0;
      flushSync(() => button.click());
      return expanded && button.getAttribute("aria-expanded") === "false";
    });
    return { state: "empty", empty, slots: slots.length, readOnly: slots.every(button => button.disabled),
      noCards: !board.querySelector(".list-board-task"), toggles: toggles.length === 2 && toggles.every(Boolean),
      contained: bounds.width > 0 && bounds.left >= main.left - 1 && bounds.right <= main.right + 1 };
  }
  const state = board.dataset.listBoard;
  const heading = board.querySelector<HTMLElement>("strong")!;
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--workspace-card);color:var(--color-destructive);font-size:var(--font-size-section-title)";
  document.body.append(reference);
  const surface = getComputedStyle(board).backgroundColor === getComputedStyle(reference).backgroundColor;
  const type = getComputedStyle(heading).fontSize === getComputedStyle(reference).fontSize;
  const destructive = getComputedStyle(heading).color === getComputedStyle(reference).color;
  reference.remove();
  if (state === "error") board.focus();
  return { state, role: board.getAttribute("role"), heading: heading.textContent, surface, type, destructive,
    focused: document.activeElement === board, noCards: !board.querySelector(".list-board-task"),
    contained: bounds.width > 0 && bounds.left >= main.left - 1 && bounds.right <= main.right + 1
      && bounds.top >= main.top - 1 && bounds.bottom <= main.bottom + 1 };
}

function semanticPrimary(button: HTMLButtonElement) {
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--color-accent-solid);color:var(--color-accent-on-solid);";
  document.body.append(reference);
  const style = getComputedStyle(button), expected = getComputedStyle(reference);
  const matches = style.backgroundColor === expected.backgroundColor && style.color === expected.color;
  reference.remove();
  return matches;
}

function planningSwitchGeometry(finalView: "calendar" | "matrix") {
  const board = document.querySelector<HTMLElement>(".list-board")!;
  const tabs = board.querySelector<HTMLElement>(".planning-switch")!;
  const select = (name: "Board" | "Matrix" | "Calendar") => {
    const target = Array.from(tabs.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent === name)!;
    flushSync(() => target.click());
    const expected = name.toLowerCase();
    const lanes = board.querySelector<HTMLElement>(".list-board__lanes")!;
    return board.dataset.planningView === expected && target.getAttribute("aria-pressed") === "true"
      && (name === "Board" ? !lanes.hidden : lanes.hidden)
      && !!board.querySelector(name === "Calendar" ? ".calendar-view" : name === "Matrix" ? ".matrix-view" : ".list-board__lanes");
  };
  const boardSelected = select("Board");
  const alternate = select(finalView === "calendar" ? "Matrix" : "Calendar");
  const restored = select(finalView === "calendar" ? "Calendar" : "Matrix");
  return boardSelected && alternate && restored;
}

function calendarGeometry() {
  const planningSwitch = planningSwitchGeometry("calendar");
  const root = document.querySelector<HTMLElement>(".calendar-view")!;
  const date = root.querySelector<HTMLInputElement>('[aria-label="Calendar date"]')!;
  const period = root.querySelector<HTMLElement>(".calendar-mode-switch")!;
  const button = (label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button"))
    .find(el => el.textContent === label)!;
  const click = (el: HTMLElement) => flushSync(() => el.click());
  const grid = () => root.querySelector<HTMLElement>(".calendar-grid")!;
  const mode = () => grid().dataset.mode;
  const initialMode = fixture === "calendar-day" ? "Day" : "Week";
  const planning = root.closest<HTMLElement>(".list-board")!;
  const planningTab = planning.querySelector(".planning-switch [aria-pressed=\"true\"]")?.textContent === "Calendar";
  const initial = date.value === planningBoard.displayToday && mode() === initialMode
    && period.querySelector('[aria-pressed="true"]')?.textContent === initialMode;
  click(root.querySelector<HTMLButtonElement>('[aria-label="Next period"]')!);
  const next = date.value === (initialMode === "Day" ? "2026-09-09" : "2026-09-15");
  click(button("Today"));
  const today = date.value === planningBoard.displayToday;
  click(button("Month"));
  const month = mode() === "Month" && root.querySelectorAll(".calendar-month-cell").length === 42;
  click(button("Day"));
  const day = mode() === "Day" && root.querySelectorAll("[data-calendar-day]").length === 1;
  click(button("Week"));
  const week = mode() === "Week" && root.querySelectorAll("[data-calendar-day]").length === 7;
  click(button(initialMode));
  const options = root.querySelector<HTMLDetailsElement>(".calendar-bar details")!;
  const summary = options.querySelector("summary")!;
  click(summary);
  const actual = Array.from(options.querySelectorAll("label")).find(label => label.textContent?.includes("Actual sessions"))!.querySelector("input")!;
  click(actual);
  const actualVisible = options.open && !!root.querySelector('[data-kind="actual"]');
  click(actual);
  const actualHidden = !root.querySelector('[data-kind="actual"]');
  click(summary);
  const habit = !!root.querySelector('[data-kind="habit"]');
  // Exercise actual add form and Escape; no save or native API call.
  const primary = button("+ Task");
  primary.focus();
  click(primary);
  const draft = root.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!;
  const createOpen = !!draft && document.activeElement === draft;
  const draftText = "Προγραμματισμός επόμενης εργασίας";
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(draft, draftText);
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const composingEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
  flushSync(() => draft.dispatchEvent(composingEscape));
  const compositionPreserved = draft.isConnected && document.activeElement === draft
    && draft.value === draftText && !composingEscape.defaultPrevented;
  const consumedEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  consumedEscape.preventDefault();
  flushSync(() => draft.dispatchEvent(consumedEscape));
  const consumedEscapePreserved = draft.isConnected && document.activeElement === draft && draft.value === draftText;
  const ordinaryEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  flushSync(() => draft.dispatchEvent(ordinaryEscape));
  const escapeRestored = ordinaryEscape.defaultPrevented && !root.querySelector("form") && document.activeElement === primary;
  const scroll = root.querySelector<HTMLElement>(".calendar-scroll")!;
  const mainElement = root.closest<HTMLElement>("main")!;
  const main = mainElement.getBoundingClientRect();
  const viewport = scroll.getBoundingClientRect();
  const savedTop = scroll.scrollTop;
  const firstBlock = scroll.querySelector<HTMLElement>('[data-calendar-block="visual-block-review"]')!;
  const stickyHeader = firstBlock.closest(".calendar-day")!.querySelector<HTMLElement>(".calendar-day-top")!;
  const headerBottom = stickyHeader.getBoundingClientRect().bottom;
  const blockRect = firstBlock.getBoundingClientRect();
  const visibleBlockHeight = Math.max(0, Math.min(blockRect.bottom, viewport.bottom) - Math.max(blockRect.top, headerBottom, viewport.top));
  const availableTimeline = Math.max(0, viewport.bottom - Math.max(headerBottom, viewport.top));
  const initialBlockVisible = availableTimeline > 0 && visibleBlockHeight >= Math.min(24, availableTimeline / 2);
  scroll.scrollTop = scroll.scrollHeight;
  const scrollEndReachable = scroll.scrollTop > 0 && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 2;
  scroll.scrollTop = savedTop;
  const blocks = Array.from(root.querySelectorAll<HTMLElement>("[data-calendar-block]")).map(block => ({
    id: block.dataset.calendarBlock, height: Math.round(block.getBoundingClientRect().height),
    width: Math.round(block.getBoundingClientRect().width),
  }));
  const counts = root.querySelectorAll("[data-calendar-day]").length;
  return { initial, next, today, month, day, week, actualVisible, actualHidden, habit, createOpen, compositionPreserved, consumedEscapePreserved, escapeRestored, planningTab, planningSwitch, scrollEndReachable, initialBlockVisible,
    visibleBlockHeight: Math.round(visibleBlockHeight), availableTimeline: Math.round(availableTimeline),
    primary: semanticPrimary(primary), blocks, counts,
    finalMode: mode(), scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth,
    internalScroll: scroll.scrollHeight > scroll.clientHeight && (initialMode === "Day" || scroll.scrollWidth > scroll.clientWidth),
    contained: viewport.left >= main.left - 1 && viewport.right <= main.right + 1 && viewport.width > 0 && viewport.height > 0,
    verticallyContained: viewport.top >= main.top - 1 && viewport.bottom <= main.bottom + 1 };
}

function matrixGeometry() {
  const planningSwitch = planningSwitchGeometry("matrix");
  const root = document.querySelector<HTMLElement>(".matrix-view")!;
  const button = (label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button"))
    .find(el => el.textContent === label)!;
  const click = (el: HTMLElement) => flushSync(() => el.click());
  const grid = () => root.querySelector<HTMLElement>(".matrix-grid")!;
  const planning = root.closest<HTMLElement>(".list-board")!;
  const planningTab = planning.querySelector(".planning-switch [aria-pressed=\"true\"]")?.textContent === "Matrix";
  const initial = root.querySelectorAll("[data-matrix-area]").length === 5 && root.querySelectorAll(".matrix-card").length === 6;
  const primary = semanticPrimary(button("Quick Prioritize"));
  const fold = root.querySelector<HTMLButtonElement>('[data-matrix-area="unsorted"] button[aria-expanded]')!;
  click(fold);
  const folded = grid().dataset.fold === "true" && fold.getAttribute("aria-expanded") === "false"
    && root.querySelectorAll('[data-matrix-area="unsorted"] .matrix-card').length === 0;
  click(fold);
  const unfolded = !grid().hasAttribute("data-fold") && root.querySelectorAll('[data-matrix-area="unsorted"] .matrix-card').length === 2;
  const select = root.querySelector<HTMLSelectElement>('[data-matrix-area="unsorted"] select')!;
  const taskTitle = select.getAttribute("aria-label")!.replace("Priority for ", "");
  flushSync(() => { select.value = "asap"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const staged = Array.from(root.querySelectorAll('[data-matrix-area="asap"] .matrix-card[data-staged="true"]'))
    .some(card => card.querySelector(".matrix-title")?.textContent === taskTitle);
  click(button("Review (1)"));
  const review = root.querySelector(".matrix-review")?.textContent?.includes(taskTitle) === true
    && button("Apply (1)").disabled === false && semanticPrimary(button("Apply (1)"));
  if (fixture !== "matrix-review") {
    click(button("Back to Matrix"));
    click(button("Discard draft"));
  }
  const clean = fixture === "matrix-review" || root.querySelectorAll(".matrix-card[data-staged]").length === 0;
  const main = root.closest("main")!.getBoundingClientRect();
  const rect = root.getBoundingClientRect();
  const areaElements = Array.from(root.querySelectorAll<HTMLElement>("[data-matrix-area]"));
  const areas = areaElements.map(area => ({
    key: area.dataset.matrixArea, width: Math.round(area.getBoundingClientRect().width),
    height: Math.round(area.getBoundingClientRect().height),
  }));
  const gridRect = fixture === "matrix-review" ? rect : grid().getBoundingClientRect();
  const localScrollReachable = fixture === "matrix-review" || areaElements.every(area => {
    const saved = area.scrollTop;
    area.scrollTop = area.scrollHeight;
    const reachable = area.scrollHeight - area.clientHeight - area.scrollTop <= 2;
    area.scrollTop = saved;
    return reachable;
  });
  return { initial, primary, folded, unfolded, staged, review, clean, planningTab, planningSwitch, localScrollReachable,
    finalReview: !!root.querySelector(".matrix-review"), areas,
    gridContained: fixture === "matrix-review" || grid().scrollWidth <= grid().clientWidth + 1,
    contained: rect.left >= main.left - 1 && rect.right <= main.right + 1 && rect.width > 0,
    verticallyContained: gridRect.top >= main.top - 1 && gridRect.bottom <= main.bottom + 1,
    cardCount: root.querySelectorAll(".matrix-card").length };
}

function routinesGeometry() {
  const host = document.querySelector<HTMLElement>(".routines-visual-fixture")!;
  const panel = () => host.querySelector<HTMLElement>(".routines-panel")!;
  const button = (label: string, scope: ParentNode = panel()) =>
    Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent === label)!;
  const click = (element: HTMLElement) => flushSync(() => element.click());
  const tab = (label: string) => button(label, panel().querySelector(".routines-panel__tabs")!);
  const tasks = () => panel().querySelector<HTMLElement>(".routines-panel__tasks")!;
  const habits = () => panel().querySelector<HTMLElement>(".routines-panel__habits")!;
  const search = panel().querySelector<HTMLInputElement>('[aria-label="Search routines"]')!;
  const setQuery = (value: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const all = !tasks().hidden && !habits().hidden && tasks().querySelectorAll(".routines-panel__row").length === 2
    && habits().querySelectorAll("[data-habit-rule]").length === 2;
  click(tab("Tasks"));
  const tasksOnly = !tasks().hidden && habits().hidden && tab("Tasks").getAttribute("aria-pressed") === "true";
  setQuery("weekly");
  const taskSearch = tasks().querySelectorAll(".routines-panel__row").length === 1
    && tasks().querySelector("article")?.getAttribute("aria-label") === "Weekly review";
  setQuery("");
  const paused = tasks().querySelector('[data-routine-paused="true"] .routines-panel__next')?.textContent === "Paused";
  const active = tasks().querySelector<HTMLElement>('article[aria-label="Weekly review"]')!;
  click(button("Pause", active));
  const confirmation = active.querySelector<HTMLElement>('[aria-label="Confirm routine change"]');
  const confirmOpen = !!confirmation && confirmation.textContent?.includes("Outstanding tasks stay.") === true;
  click(button("Cancel", confirmation!));
  const cancel = !active.querySelector('[aria-label="Confirm routine change"]');
  click(tab("Habits"));
  const habitsOnly = tasks().hidden && !habits().hidden && tab("Habits").getAttribute("aria-pressed") === "true";
  setQuery("practice");
  const habitSearch = habits().querySelectorAll("[data-habit-rule]").length === 1
    && habits().querySelector('[data-habit-paused="true"]')?.textContent?.includes("Practice") === true;
  setQuery("");
  const create = button("+ New habit", habits());
  const createPrimary = semanticPrimary(create);
  click(create);
  const editor = habits().querySelector<HTMLFormElement>("form.habit-editor")!;
  const editorOpen = !!editor && editor.querySelector('input[maxlength="200"]') === document.activeElement;
  flushSync(() => editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  const editorCancel = !habits().querySelector("form.habit-editor");
  // Exercise the real panel close handler, then remount the read-only view.
  const close = panel().querySelector<HTMLButtonElement>('[aria-label="Close routines"]')!;
  click(close);
  const closed = !host.querySelector(".routines-panel");
  click(button("Open routines", host));
  click(tab(fixture === "routines-tasks" ? "Tasks" : "Habits"));
  const visibleRoot = fixture === "routines-tasks" ? tasks() : habits();
  const card = visibleRoot.querySelector<HTMLElement>(fixture === "routines-tasks" ? ".routines-panel__row" : ".habit-rule")!;
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--workspace-card)";
  document.body.append(reference);
  const cardSurface = getComputedStyle(card).backgroundColor === getComputedStyle(reference).backgroundColor;
  reference.remove();
  const rect = panel().getBoundingClientRect();
  const bounds = host.closest("main")!.getBoundingClientRect();
  return { all, tasksOnly, taskSearch, paused, confirmOpen, cancel, habitsOnly, habitSearch, createPrimary, editorOpen, editorCancel, closed, cardSurface,
    contained: rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 && rect.top >= bounds.top - 1
      && rect.bottom <= bounds.bottom + 1 && panel().scrollWidth <= panel().clientWidth + 1,
    finalTab: panel().querySelector('.routines-panel__tabs [aria-pressed="true"]')?.textContent };
}

function habitsGeometry() {
  const container = document.querySelector<HTMLElement>('[data-habits-visual-fixture="true"]')!;
  const groups = Array.from(container.querySelectorAll<HTMLElement>(".habit-group--today"));
  const reference = document.createElement("span");
  reference.style.cssText = "position:absolute;visibility:hidden;background:var(--workspace-card);color:var(--color-success);";
  document.body.append(reference);
  try {
    const expected = getComputedStyle(reference);
    const geometry = groups.map(group => {
      const completed = group.querySelector<HTMLButtonElement>('[data-habit-completed="true"]')!;
      const incomplete = Array.from(group.querySelectorAll<HTMLButtonElement>('[aria-label^="Check in "], [aria-label^="Start timer for "]'));
      const box = group.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      return {
        width: Math.round(box.width), height: Math.round(box.height),
        contained: box.left >= bounds.left - 1 && box.right <= bounds.right + 1 && group.scrollWidth <= group.clientWidth + 1,
        cardSurface: getComputedStyle(group).backgroundColor === expected.backgroundColor,
        count: group.querySelector(".habit-group__count")?.textContent,
        completed: group.querySelectorAll('[data-habit-completed="true"]').length,
        completedStyle: completed.disabled && Boolean(completed.querySelector("svg"))
          && getComputedStyle(completed).color === expected.color,
        incomplete: incomplete.length, disabledIncomplete: incomplete.filter(button => button.disabled).length,
        incompleteNotSuccess: incomplete.every(button => !button.hasAttribute("data-habit-completed")
          && getComputedStyle(button).color !== expected.color),
      };
    });
    const heading = groups[0].querySelector<HTMLButtonElement>(".habit-group__heading")!;
    flushSync(() => heading.click());
    const collapsed = heading.getAttribute("aria-expanded") === "false"
      && groups[0].querySelectorAll("[data-habit-period]").length === 0;
    flushSync(() => heading.click());
    const reopened = heading.getAttribute("aria-expanded") === "true"
      && groups[0].querySelectorAll("[data-habit-period]").length === 3;
    return { geometry, disclosure: collapsed && reopened };
  } finally { reference.remove(); }
}

type VisualContractNode = {
  width?: number;
  height?: number;
  backgroundColor?: string;
  color?: string;
  borderRadius?: string;
  fontSize?: string;
  lineHeight?: string;
  fontVariantNumeric?: string;
};

function readVisualNode(selector: string, fields: Array<keyof VisualContractNode>): VisualContractNode {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Visual fixture selector is missing: ${selector}`);
  }

  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  const values: VisualContractNode = {};

  for (const field of fields) {
    if (field === "width") values.width = Math.round(rect.width);
    if (field === "height") values.height = Math.round(rect.height);
    if (field === "backgroundColor") values.backgroundColor = style.backgroundColor;
    if (field === "color") values.color = style.color;
    if (field === "borderRadius") values.borderRadius = style.borderRadius;
    if (field === "fontSize") values.fontSize = style.fontSize;
    if (field === "lineHeight") values.lineHeight = style.lineHeight;
    if (field === "fontVariantNumeric") values.fontVariantNumeric = style.fontVariantNumeric;
  }

  return values;
}


type DoneHeadingGeometry = {
  dateKey: string;
  count: number;
  dateText: string;
  countText: string;
  dateRight: number;
  countLeft: number;
  countRight: number;
  headingRight: number;
  dateOverflows: boolean;
  countOverflows: boolean;
};

function readDoneHeadingGeometry(): DoneHeadingGeometry[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-board-lane="Done"] [data-board-done-date]'),
    (heading) => {
      const date = heading.querySelector<HTMLElement>(".list-board-lane__done-date");
      const count = heading.querySelector<HTMLElement>(".list-board-lane__done-count");
      if (!date || !count) throw new Error("Done heading lost its date or count child");
      const dateRect = date.getBoundingClientRect();
      const countRect = count.getBoundingClientRect();
      return {
        dateKey: heading.dataset.boardDoneDate ?? "",
        count: Number(heading.dataset.boardDoneDateCount),
        dateText: date.textContent?.trim() ?? "",
        countText: count.textContent?.trim() ?? "",
        dateRight: dateRect.right,
        countLeft: countRect.left,
        countRight: countRect.right,
        headingRight: heading.getBoundingClientRect().right,
        dateOverflows: date.scrollWidth > date.clientWidth + 1,
        countOverflows: count.scrollWidth > count.clientWidth + 1,
      };
    },
  );
}

function readLayoutViewport() {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function mainTypeGeometry() {
  const probe = document.createElement("span");
  probe.className = "type-task-title";
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
  document.body.append(probe);
  const expected = getComputedStyle(probe);
  const expectedSize = expected.fontSize, expectedWeight = expected.fontWeight, expectedLine = expected.lineHeight;
  const labels = Array.from(document.querySelectorAll<HTMLElement>(".app-shell__nav-button:not(.app-shell__nav-button--create), .home-list-card__task-title"));
  const consistent = labels.every(label => {
    const style = getComputedStyle(label);
    return style.fontSize === expectedSize && style.fontWeight === expectedWeight && style.lineHeight === expectedLine;
  });
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const samples = ["Prepare project review", "Προετοιμασία παρουσίασης", "0123456789"];
  ctx.font = expectedWeight + " " + expectedSize + " " + getComputedStyle(document.body).fontFamily;
  const configured = samples.map(sample => Math.round(ctx.measureText(sample).width * 100) / 100);
  ctx.font = expectedWeight + " " + expectedSize + " system-ui, sans-serif";
  const system = samples.map(sample => Math.round(ctx.measureText(sample).width * 100) / 100);
  probe.remove();
  return { consistent, labels: labels.length, size: expectedSize, weight: expectedWeight, lineHeight: expectedLine,
    configured, system };
}

const shellContract = () => ({
  shell: readVisualNode(".app-shell", ["width", "height", "backgroundColor"]),
  sidebar: readVisualNode(".app-shell__sidebar", ["width", "height", "backgroundColor"]),
  workspace: readVisualNode(".app-shell__workspace", ["width", "height", "backgroundColor"]),
  primaryNav: readVisualNode(".app-shell__primary-nav", ["height", "backgroundColor"]),
  utilityControls: (() => {
    const group = document.querySelector<HTMLElement>(".app-shell__utilities")!;
    const bounds = group.getBoundingClientRect();
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button"));
    const rects = buttons.map(button => button.getBoundingClientRect());
    return {
      separate: rects.length === 2 && rects[0].right <= rects[1].left,
      controls: buttons.map((button, index) => {
        const rect = rects[index];
        const svg = button.querySelector("svg");
        const icon = svg?.getBoundingClientRect();
        return {
          destination: button.dataset.appDestination, label: button.getAttribute("aria-label"),
          tooltip: button.title, expanded: button.getAttribute("aria-expanded"),
          text: button.textContent?.trim(), width: rect.width, height: rect.height,
          iconWidth: icon?.width, iconHeight: icon?.height,
          iconHidden: svg?.getAttribute("aria-hidden") === "true",
          iconNonfocusable: svg?.getAttribute("focusable") === "false",
          centered: Boolean(icon && Math.abs((icon.left + icon.right) - (rect.left + rect.right)) <= 2
            && Math.abs((icon.top + icon.bottom) - (rect.top + rect.bottom)) <= 2),
          contained: rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
            && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1,
        };
      }),
    };
  })(),
  titleBar: (() => {
    const bar = document.querySelector<HTMLElement>("[data-main-titlebar]");
    if (!bar) throw new Error("Main custom title bar missing");
    const drag = bar.querySelector<HTMLElement>("[data-tauri-drag-region]");
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    if (!drag || buttons.length !== 3) throw new Error("Main caption controls missing");
    const bounds = bar.getBoundingClientRect();
    const dragBounds = drag.getBoundingClientRect();
    const shell = bar.closest(".app-shell")!.getBoundingClientRect();
    const sidebar = bar.parentElement!.querySelector(".app-shell__sidebar")!.getBoundingClientRect();
    return {
      height: bounds.height,
      fillsShell: Math.abs(bounds.width - (shell.width - 2)) <= 2,
      dragWidth: dragBounds.width,
      canvasMatch: getComputedStyle(bar).backgroundColor === getComputedStyle(bar.closest(".app-shell")!).backgroundColor,
      belowChrome: sidebar.top >= bounds.bottom - 1,
      controls: buttons.map(button => {
        const rect = button.getBoundingClientRect();
        return {
          action: button.dataset.windowAction,
          label: button.getAttribute("aria-label"),
          contained: rect.left >= dragBounds.right - 1 && rect.right <= bounds.right + 1
            && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1,
          width: rect.width,
          height: rect.height,
        };
      }),
    };
  })(),
});

const modalContract = () => ({
  ...shellContract(),
  layoutViewport: readLayoutViewport(),
  backdrop: Boolean(document.querySelector(".list-editor-backdrop")),
  bounds: (() => {
    const rect = document.querySelector(".list-editor-modal")!.getBoundingClientRect();
    return { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right };
  })(),
  modal: readVisualNode(".list-editor-modal", ["width", "height", "backgroundColor", "borderRadius"]),
  upload: readVisualNode(".list-editor-modal__upload-circle", ["width", "height", "borderRadius"]),
  swatches: readVisualNode(".list-editor-modal__swatches", ["width", "height"]),
  titleInput: readVisualNode('.list-editor-modal__field input[type="text"]', ["width", "height", "borderRadius"]),
  cancel: readVisualNode(".list-editor-modal__cancel", ["width", "height", "borderRadius"]),
  submit: readVisualNode(".list-editor-modal__submit", ["width", "height", "borderRadius"]),
});

const boardContract = () => ({
  ...shellContract(),
  board: readVisualNode(".list-board", ["width", "height"]),
  lanes: readVisualNode(".list-board__lanes", ["width", "height"]),
  firstLane: readVisualNode('.list-board-lane[data-board-lane="This Week"]', ["width", "height", "backgroundColor", "borderRadius"]),
  firstTask: readVisualNode('[data-board-lane="This Week"] .list-board-task', ["width", "height", "backgroundColor", "borderRadius"]),
  headerTitle: readVisualNode(".list-board__title", ["width", "height", "fontSize"]),
  cardEdges: (() => {
    const card = document.querySelector<HTMLElement>('[data-board-lane="This Week"] .list-board-task')!;
    const style = getComputedStyle(card);
    return { top: style.borderTopWidth, left: style.borderLeftWidth,
      shadow: style.boxShadow };
  })(),
  foldedSides: ["Backlog", "Done"].map(lane => {
    const node = document.querySelector<HTMLElement>(`[data-board-lane="${lane}"]`)!;
    const toggle = node.querySelector<HTMLButtonElement>(".list-board-lane__toggle");
    return { lane, folded: node.dataset.folded === "true", expanded: toggle?.getAttribute("aria-expanded") ?? null,
      width: node.getBoundingClientRect().width, hiddenTasks: Array.from(node.querySelectorAll(".list-board-task")).every(
        task => task.getBoundingClientRect().width === 0 && task.getBoundingClientRect().height === 0) };
  }),
});

function wideBoardGeometry() {
  const grid = document.querySelector<HTMLElement>(".list-board__lanes")!;
  const bounds = grid.getBoundingClientRect();
  const lanes = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .list-board-lane"));
  return {
    overflow: grid.scrollWidth > grid.clientWidth + 1,
    columns: lanes.map(lane => {
      const rect = lane.getBoundingClientRect();
      return { title: lane.dataset.boardLane, width: Math.round(rect.width),
        height: Math.round(rect.height), folded: lane.dataset.folded === "true",
        contained: rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1,
        cards: Array.from(lane.querySelectorAll<HTMLElement>(".list-board-task")).map(card => {
          const box = card.getBoundingClientRect();
          return { width: Math.round(box.width), height: Math.round(box.height),
            contained: box.left >= rect.left - 1 && box.right <= rect.right + 1,
            overflow: card.scrollWidth > card.clientWidth + 1 };
        }) };
    }),
  };
}

function measureExpandedDoneHeadingGeometry() {
  const toggle = document.querySelector<HTMLButtonElement>('[data-board-lane="Done"] .list-board-lane__toggle');
  if (!toggle || toggle.getAttribute("aria-expanded") !== "false") throw new Error("Done must initially be folded");
  flushSync(() => toggle.click());
  const geometry = readDoneHeadingGeometry();
  if (toggle.getAttribute("aria-expanded") !== "true" || geometry.some(row => row.headingRight <= row.countLeft)) {
    throw new Error("Expanded Done heading not visible");
  }
  flushSync(() => toggle.click());
  if (toggle.getAttribute("aria-expanded") !== "false") throw new Error("Done did not restore folded state");
  return geometry;
}

const taskCardStatesContract = () => ({
  ...shellContract(),
  gallery: readVisualNode(".task-card-state-fixture__grid", ["width", "height"]),
  normalCard: readVisualNode('[data-task-card-fixture="normal"] .list-board-task', ["width", "height", "borderRadius"]),
  actionCard: readVisualNode('[data-task-card-fixture="action_revealed"] .list-board-task', ["width", "height", "borderRadius"]),
  normalTitleRow: readVisualNode('[data-task-card-fixture="normal"] .list-board-task__title-row', ["width", "height"]),
  actionTitleRow: readVisualNode('[data-task-card-fixture="action_revealed"] .list-board-task__title-row', ["width", "height"]),
  actionSlot: readVisualNode('[data-task-card-fixture="action_revealed"] .list-board-task__action-slot', ["width", "height"]),
  notesCard: readVisualNode('[data-task-card-fixture="notes_expanded"] .list-board-task', ["width", "height"]),
  subtasksCard: readVisualNode('[data-task-card-fixture="subtasks_expanded"] .list-board-task', ["width", "height"]),
  destructiveCard: readVisualNode('[data-task-card-fixture="destructive_confirm"] .list-board-task', ["width", "height"]),
});

const visualContract = fixture === "app-shell"
  ? {
      fixture,
      theme,
      viewport: captureViewport,
      canvas: readVisualNode("body", ["backgroundColor", "color"]),
      ...shellContract(),
    }
  : fixture === "home"
    ? {
        fixture,
        theme,
        viewport: captureViewport,
        canvas: readVisualNode("body", ["backgroundColor", "color"]),
        ...shellContract(),
        home: readVisualNode(".home-dashboard", ["width", "height"]),
        aggregateCard: readVisualNode('[data-home-card="all-lists"]', ["width", "height", "backgroundColor", "borderRadius"]),
        listCard: readVisualNode('[data-home-card="list"]', ["width", "height", "backgroundColor", "borderRadius"]),
        taskPreviewRow: readVisualNode('[data-home-card="all-lists"] .home-list-card__task', ["width", "height", "backgroundColor", "borderRadius"]),
        taskPreviewOrdinal: readVisualNode('[data-home-card="all-lists"] .home-list-card__task-ordinal', ["color"]),
        mainType: mainTypeGeometry(),
      }
    : fixture === "list-card-states"
      ? {
          fixture,
          theme,
          viewport: captureViewport,
          canvas: readVisualNode("body", ["backgroundColor", "color"]),
          ...shellContract(),
          restCard: readVisualNode('[data-home-card="all-lists"]', ["width", "height", "borderRadius"]),
          interactiveCard: readVisualNode('[data-list-id="33333333-3333-4333-8333-333333333333"]', ["width", "height", "borderRadius"]),
          openButton: readVisualNode(".home-list-card__open", ["width", "height"]),
          createTile: readVisualNode('[data-home-create-list="true"]', ["width", "height", "borderRadius"]),
          menu: readVisualNode('.overlay-menu[data-open="true"]', ["width", "height", "borderRadius"]),
        }
      : fixture === "list-editor-create" || fixture === "list-editor-edit"
        ? {
            fixture,
            theme,
            viewport: captureViewport,
            canvas: readVisualNode("body", ["backgroundColor", "color"]),
            ...modalContract(),
          }
        : fixture === "list-board" || fixture === "list-board-all" || fixture === "list-board-wide"
          ? {
              fixture,
              theme,
              viewport: captureViewport,
              canvas: readVisualNode("body", ["backgroundColor", "color"]),
              ...boardContract(),
              doneHeadings: wideBoard ? readDoneHeadingGeometry() : measureExpandedDoneHeadingGeometry(),
              ...(wideBoard ? { wideGeometry: wideBoardGeometry() } : {}),
            }
          : fixture === "task-card-states"
            ? {
                fixture,
                theme,
                viewport: captureViewport,
                canvas: readVisualNode("body", ["backgroundColor", "color"]),
                ...taskCardStatesContract(),
              }
            : fixture === "task-recurring-menu"
              ? {
                  fixture,
                  theme,
                  viewport: captureViewport,
                  canvas: readVisualNode("body", ["backgroundColor", "color"]),
                  ...shellContract(),
                  parentCard: readVisualNode('[data-task-recurring-menu-fixture="true"] .list-board-task', ["width", "height", "borderRadius"]),
                  menu: readVisualNode('[data-task-recurring-menu-fixture="true"] .overlay-menu[data-open="true"]', ["width", "height", "borderRadius"]),
                }
              : fixture === "routines-tasks" || fixture === "routines-habits" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), routines: routinesGeometry(),
              } : fixture === "calendar-day" || fixture === "calendar-week" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), calendar: calendarGeometry(),
              } : fixture === "matrix" || fixture === "matrix-review" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), matrix: matrixGeometry(),
              } : fixture === "board-long-titles" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), longBoard: longBoardGeometry(),
              } : fixture === "board-inline" || fixture === "board-inline-reduced" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), inlineBoard: inlineBoardGeometry(),
              } : fixture === "board-empty" || fixture === "board-loading" || fixture === "board-error" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), boardRead: boardReadGeometry(),
              } : fixture === "board-filters" || fixture === "board-filters-reduced" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), filters: boardFilterGeometry(),
              } : fixture === "habits" ? {
                fixture, theme, viewport: captureViewport, ...shellContract(), habits: habitsGeometry(),
              } : {
                theme,
                viewport: captureViewport,
                canvas: readVisualNode("body", ["backgroundColor", "color"]),
                panel: readVisualNode(".visual-fixture", ["width", "height", "backgroundColor", "borderRadius"]),
                card: readVisualNode(".visual-fixture__card", ["width", "height", "backgroundColor", "borderRadius"]),
                button: readVisualNode(".visual-fixture__button", ["width", "height", "backgroundColor", "color", "borderRadius"]),
                timer: readVisualNode(".visual-fixture__timer", ["color", "fontSize", "lineHeight", "fontVariantNumeric"]),
              };

const contractNode = document.createElement("script");
contractNode.id = "visual-contract";
contractNode.type = "application/json";
contractNode.textContent = JSON.stringify(visualContract);
document.body.append(contractNode);
document.documentElement.dataset.visualFixtureReady = "true";
