import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ListBoardSnapshot, ListBoardTask } from "./listBoardApi";
import type { CalendarAction, CalendarBlock } from "./calendarApi";
import { CalendarGrid } from "./CalendarGrid";
import { calendarClock, initialDuration, shiftDay, viewDays, type CalendarMode } from "./calendarLayout";
import { useCalendarData, type CalendarReadFixture, type Request } from "./useCalendarData";
import { ActionIcon } from "./ActionIcon";
import { useCalendarDrag } from "./useCalendarDrag";
import { formatInvokeError } from "./diagnosticApi";
import "./calendarView.css";

type Props = {
  board: ListBoardSnapshot;
  tasks: ListBoardTask[];
  filtersActive: boolean;
  capacity: CalendarCapacity;
  setCapacity: (next: CalendarCapacity) => void;
  onEdit: (task: ListBoardTask) => void;
  onStart: (task: ListBoardTask) => Promise<void>;
  onWeekStartChange: (day: number) => Promise<void>;
  fixture?: CalendarViewFixture;
};
type Placement = Extract<CalendarAction, { kind: "create" | "move" | "add" }>;
type Draft = Omit<Request, "action"> & { action: Placement };
const modes: CalendarMode[] = ["Day", "Week", "Month"];
function savedMode(): CalendarMode {
  try { return modes.find(m => localStorage.getItem("narro.calendar.view") === m) ?? "Week"; }
  catch { return "Week"; }
}

export type CalendarCapacity = { weekdays: boolean; working: boolean; from: string; to: string };
export type CalendarViewFixture = CalendarReadFixture & { now: number; mode: CalendarMode };
export function CalendarView({ board, tasks, filtersActive, onEdit, onStart, onWeekStartChange, capacity, setCapacity, fixture }: Props) {
  const [mode, setMode] = useState(() => fixture?.mode ?? savedMode());
  const zone = board.displayTimezone;
  const clock = useMemo(() => calendarClock(zone), [zone]);
  const [now, setNow] = useState(() => fixture?.now ?? Date.now());
  const [cursor, setCursor] = useState(() => board.displayToday ?? clock.local(now).day);
  const { weekdays, working, from, to } = capacity;
  const [completed, setCompleted] = useState(false);
  const [actual, setActual] = useState(false);
  const [habits, setHabits] = useState(true);
  const [open, setOpen] = useState(() => window.innerWidth > 1050);
  const [draft, setDraft] = useState<Draft | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const calendar = useRef<HTMLElement | null>(null);
  const overlapCancel = useRef<HTMLButtonElement | null>(null);
  const saveButton = useRef<HTMLButtonElement | null>(null);
  const hadOverlap = useRef(false);
  const starts = board.weekStartsOn ?? 1;
  const days = useMemo(() => viewDays(cursor, mode, starts, weekdays), [cursor, mode, starts, weekdays]);
  const ranges = useMemo(() => days.map(clock.range), [days, clock]);
  const data = useCalendarData(board, days[0], days[days.length - 1], fixture);
  const { snapshot, overlap, save, undo } = data;
  const disabled = !snapshot || data.busy || !!data.readError || !!overlap;
  const visible = new Map(tasks.filter(t => completed || !t.completedAt).map(t => [t.id, t]));
  const blocks = snapshot?.blocks.filter(b => visible.has(b.taskId)) ?? [];
  const scheduled = new Set(blocks.map(b => b.taskId));
  const overlays = data.overlays.filter(e => (!board.target.id || board.target.id === e.listId)
    && (e.kind === "habit" ? habits && !filtersActive && (completed || !e.completed)
      : e.kind === "actual" ? actual && !!e.taskId && (visible.has(e.taskId) || (!filtersActive && habits && !tasks.some(t => t.id === e.taskId)))
      : !!e.parentTaskId && visible.has(e.parentTaskId)));
  const hours = working && from && to && from < to ? { from, to } : null;
  useEffect(() => {
    const tick = fixture ? undefined : window.setInterval(() => setNow(Date.now()), 30000);
    const media = window.matchMedia("(max-width: 1050px)");
    const narrow = () => { if (media.matches) setOpen(false); };
    media.addEventListener("change", narrow);
    return () => { clearInterval(tick); media.removeEventListener("change", narrow); };
  }, [fixture]);
  useEffect(() => {
    if (fixture) return;
    try { localStorage.setItem("narro.calendar.view", mode); } catch { /* session-only */ }
  }, [mode, fixture]);
  // React re-enables the trigger in the commit that removes the form.
  useLayoutEffect(() => {
    const dismissed = hadOverlap.current && !overlap;
    hadOverlap.current = !!overlap;
    if (!overlap && !dismissed && (draft || !trigger.current)) return;
    const target = overlap ? overlapCancel.current : draft ? saveButton.current : trigger.current;
    if (!draft && !overlap) trigger.current = null;
    const root = calendar.current;
    if (!root || (document.activeElement !== document.body && !root.contains(document.activeElement))) return;
    if (target && root.contains(target)) {
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
    root.focus({ preventScroll: true });
  }, [draft, overlap]);
  const close = () => setDraft(null);
  async function commit(request: Request, allow = false) {
    if (await save(request, allow)) close();
  }
  function prepare(action: Placement) {
    if (!snapshot || disabled || draft) return;
    trigger.current = document.activeElement as HTMLElement | null;
    setDraft({ zone, version: snapshot.version, action });
  }
  function create(day = cursor, time = "09:00", minutes = 30, offset?: string) {
    prepare({ kind: "create", listId: board.target.id ?? snapshot?.lists[0]?.id ?? "", title: "", day, time, minutes, offset });
  }
  function add(task: ListBoardTask, day = cursor, time = "09:00") {
    if (task.updatedAt) prepare({ kind: "add", taskId: task.id, updatedAt: task.updatedAt,
      day, time, minutes: initialDuration(task.estSeconds) });
  }
  function manage(b: CalendarBlock) {
    const task = visible.get(b.taskId);
    if (task?.completedAt) { onEdit(task); return; }
    prepare({ kind: "move", id: b.id, day: b.day, time: b.time, minutes: b.minutes, offset: b.offset });
  }
  const drag = useCalendarDrag(ranges, clock, action => {
    if (action.kind === "create") create(action.day, action.time, action.minutes, action.offset);
    else if (snapshot) void commit({ action, zone, version: snapshot.version });
  }, disabled || !!draft);
  function step(direction: number) {
    if (mode !== "Month") return setCursor(shiftDay(cursor, direction * (mode === "Week" ? 7 : 1)));
    const date = new Date(cursor.slice(0, 7) + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + direction);
    setCursor(date.toISOString().slice(0, 10));
  }
  const action = draft?.action;
  const currentBlock = action?.kind === "move" ? blocks.find(b => b.id === action.id) : undefined;
  const selected = visible.get(currentBlock?.taskId ?? (action?.kind === "add" ? action.taskId : ""));
  function patch(fields: Partial<Pick<Placement, "day" | "time" | "minutes" | "offset">>) {
    if (draft) setDraft({ ...draft, action: { ...draft.action, ...fields } });
  }
  const report = (error: unknown) => data.setError(formatInvokeError(error));
  return <section ref={calendar} tabIndex={-1} className="calendar-view" aria-label="Calendar"
    onClickCapture={e => {
      if (drag.ignoreClick.current && e.detail > 0) {
        drag.ignoreClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }}
    onKeyDown={e => {
      if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing
        || data.busy || (!draft && !overlap)) return;
      e.preventDefault();
      e.stopPropagation();
      if (overlap) data.setOverlap(null);
      else close();
    }}>
    <div className="calendar-bar">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Unscheduled</button>
      <button type="button" className="calendar-period-icon" aria-label="Previous period" onClick={() => step(-1)}><ActionIcon name="chevron-left" /></button>
      <button type="button" onClick={() => setCursor(clock.local(fixture?.now ?? Date.now()).day)}>Today</button>
      <button type="button" className="calendar-period-icon" aria-label="Next period" onClick={() => step(1)}><ActionIcon name="chevron-right" /></button>
      <input type="date" aria-label="Calendar date" value={cursor} min="0002-01-01" max="9998-12-31"
        onChange={e => { if (e.target.value && e.target.validity.valid) setCursor(e.target.value); }} />
      <div className="calendar-mode-switch" role="group" aria-label="Calendar period">
        {modes.map(m => <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{m}</button>)}
      </div>
      <button type="button" className="calendar-primary" disabled={disabled || !!draft} onClick={() => create()}>+ Task</button>
      <details><summary>Options</summary>
        <div className="calendar-options">
          <label>First day <select value={starts} onChange={e => void onWeekStartChange(Number(e.target.value)).catch(report)}>
            {["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].map((day,i) =>
              <option value={i} key={day}>{day}</option>)}
          </select></label>
          <label><input type="checkbox" checked={weekdays} onChange={() => setCapacity({ ...capacity, weekdays: !weekdays })} />Hide weekends</label>
          <label><input type="checkbox" checked={completed} onChange={() => setCompleted(!completed)} />Completed</label>
          <label><input type="checkbox" checked={habits} onChange={() => setHabits(!habits)} />Habits</label>
          <label><input type="checkbox" checked={actual} onChange={() => setActual(!actual)} />Actual sessions</label>
          <label><input type="checkbox" checked={working} onChange={() => setCapacity({ ...capacity, working: !working })} />Working hours</label>
          {working && <><input aria-label="Work begins" type="time" value={from} onChange={e => setCapacity({ ...capacity, from:e.target.value })} />
            <input aria-label="Work ends" type="time" value={to} onChange={e => setCapacity({ ...capacity, to:e.target.value })} />
            {!hours && <span role="alert">Choose an end after the start.</span>}</>}
        </div>
      </details>
      <span role="status">{data.status}</span>
      {undo && <button type="button" disabled={disabled || !!draft} onClick={() => void commit(undo)}>Undo</button>}
    </div>
    {!snapshot && !data.readError && <p role="status">Loading calendar…</p>}
    {(data.readError || data.error) && <div role="alert">{data.readError || data.error}
      <button type="button" onClick={() => { data.setError(""); data.refresh(); }}>Refresh</button></div>}
    {overlap && <div className="calendar-bar" role="alert">This overlaps another block.
      <button type="button" disabled={data.busy} onClick={() => void commit(overlap,true)}>Allow overlap</button>
      <button type="button" ref={overlapCancel} disabled={data.busy} onClick={() => data.setOverlap(null)}>Cancel</button></div>}
    {draft && action && <form className="calendar-bar" onSubmit={e => { e.preventDefault(); void commit(draft); }}>
      {action.kind === "create" ? <>
        <input disabled={disabled} autoFocus required aria-label="Task title" placeholder="Task title" value={action.title}
          onChange={e => setDraft({ ...draft, action: { ...action, title: e.target.value } })} />
        <select disabled={disabled} required aria-label="Task list" value={action.listId}
          onChange={e => setDraft({ ...draft, action: { ...action, listId: e.target.value } })}>
          {snapshot?.lists.map(list => <option value={list.id} key={list.id}>{list.title}</option>)}
        </select></> : <strong>{selected?.title}</strong>}
      <input disabled={disabled} autoFocus={action.kind !== "create"} type="date" required aria-label="Block date" value={action.day} onChange={e => patch({ day: e.target.value, offset: undefined })} />
      <input disabled={disabled} type="time" required aria-label="Block time" value={action.time} onChange={e => patch({ time: e.target.value, offset: undefined })} />
      <input disabled={disabled} type="number" aria-label="Duration in minutes" required min={1} max={1440} value={action.minutes || ""}
        onChange={e => patch({ minutes: Number(e.target.value) })} /> min
      <input disabled={disabled} aria-label="UTC offset for repeated time" size={7} placeholder="±hh:mm" value={action.offset ?? ""}
        onChange={e => patch({ offset: e.target.value || undefined })} />
      {draft.version !== snapshot?.version && <span role="alert">Schedule changed. Review the current time and blocks.
        <button type="button" disabled={disabled || !snapshot || (action.kind === "move" && !currentBlock)}
          onClick={() => snapshot && setDraft({ ...draft, version: snapshot.version, zone })}>Use current calendar</button>
      </span>}
      <button ref={saveButton} className="calendar-primary" disabled={disabled || draft.version !== snapshot?.version} type="submit">Save</button>
      {currentBlock && selected && <>
        <button type="button" disabled={disabled} onClick={() => setDraft({ ...draft, action: { kind:"add",
          taskId:selected.id, updatedAt:selected.updatedAt!, day:action.day, time:action.time,
          minutes:initialDuration(selected.estSeconds), offset:action.offset } })}>Add another block</button>
        <button type="button" disabled={disabled} onClick={() => void commit({ ...draft,
          action:{ kind:"remove", id:currentBlock.id } })}>Remove block</button>
        <button type="button" disabled={disabled} onClick={() => void onStart(selected).catch(report)}>Start</button>
      </>}
      <button type="button" disabled={data.busy} onClick={() => { data.setOverlap(null); close(); }}>Cancel</button>
    </form>}
    <div className="calendar-body">
      {open && <aside data-calendar-unplace="" data-removing={drag.preview === "remove" || undefined}>
        <strong>Unscheduled</strong>
        {(["today","thisWeek","backlog"] as const).map((lane,i) => <section key={lane}>
          <h3>{["Today","This Week","Backlog"][i]}</h3>
          {board[lane].tasks.filter(t => visible.has(t.id) && !scheduled.has(t.id) && !t.recurrenceRuleId).map(t =>
            <button type="button" key={t.id} disabled={disabled || !!draft} onClick={() => add(t)}
              onPointerDown={e => drag.begin(e,{ kind:"add", task:t })}>{t.title}</button>)}
        </section>)}
      </aside>}
      <CalendarGrid clock={clock} ranges={ranges} mode={mode} cursor={cursor} now={now} tasks={visible}
        blocks={blocks} overlays={overlays} hours={hours} drag={drag} disabled={disabled || !!draft}
        selectDay={day => { setCursor(day); setMode("Day"); }}
        create={ms => { const at = clock.local(ms); create(at.day, at.time, 30, at.offset); }}
        manage={manage} edit={onEdit} start={task => void onStart(task).catch(report)} />
    </div>
  </section>;
}
