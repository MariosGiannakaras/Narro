import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionIcon } from "./ActionIcon";
import { emitBoardInvalidated, listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";
import { systemDisplayTimezone } from "./listBoardApi";
import { TIMER_SESSION_EVENT_NAME, type TimerSessionPayload } from "./timerSessionApi";
import {
  amount, copyTimes, daysFor, describe, newHabit, progress, weekdays,
  type Config, type Habit, type Period, type Slot,
} from "./habitRules";
import "./habits.css";

type Scope = { listId: string | null; displayTimezone?: string };
type Snapshot = {
  today: string;
  lists: { id: string; title: string }[];
  habits: Habit[];
  periods: Period[];
};
type Action = { kind: "create" | "edit"; config: Config } | { kind: "pause" | "resume" | "delete" }
  | { kind: "check"; slot: string; revision: number };

function useHabits({ listId, displayTimezone }: Scope) {
  const zone = displayTimezone || systemDisplayTimezone();
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const serial = useRef(0);
  const [retry, setRetry] = useState(0);
  const reload = () => setRetry(n => n + 1);

  useEffect(() => {
    let disposed = false;
    function load() {
      if (disposed || locked.current) return;
      const ticket = ++serial.current;
      void invoke<Snapshot>("get_habits", { listId, displayTimezone: zone }).then(result => {
        if (!disposed && ticket === serial.current) setData(result);
      }).catch(reason => {
        if (!disposed && ticket === serial.current) setError(formatInvokeError(reason));
      });
    }
    load();
    const board = listenForBoardInvalidation(load);
    const timer = listen<TimerSessionPayload>(TIMER_SESSION_EVENT_NAME, event => {
      if (event.payload.change) load();
    });
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", load);
    // Also cover midnight and a dropped invalidation while the Board stays foreground.
    const interval = window.setInterval(onVisible, 60000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
      for (const stop of [board, timer]) void stop.then(unsubscribe => unsubscribe()).catch(() => {});
    };
  }, [listId, zone, retry]);

  async function run(operation: () => Promise<void>) {
    if (locked.current) return false;
    locked.current = true;
    ++serial.current;
    setBusy(true);
    setError("");
    try {
      await operation();
      return true;
    } catch (reason) {
      setError(formatInvokeError(reason));
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
      reload();
    }
  }

  function change(owner: Pick<Habit, "id" | "version" | "listId">, action: Action) {
    return run(async () => {
      const { id, version, listId: ownerList } = owner;
      const result = await invoke<Snapshot>("change_habit", {
        listId, displayTimezone: zone, change: { id, version, listId: ownerList, day: data?.today, action },
      });
      setData(result);
      void emitBoardInvalidated();
    });
  }

  const alert = error && <div role="alert">{error} <button type="button" disabled={busy}
    onClick={() => { setError(""); reload(); }}>Reload</button></div>;
  return { data, alert, busy, change, run };
}

type TodayProps = Scope & { onStart: (taskId: string) => Promise<void> };

export function TodayHabits(props: TodayProps) {
  return <TodayGroup key={props.listId ?? "all"} {...props} />;
}

function TodayGroup(props: TodayProps) {
  const { data, busy, alert, change, run } = useHabits(props);
  return <TodayHabitsView listId={props.listId} data={data} busy={busy} alert={alert}
    onCheck={(habit, period) => void change(habit, { kind: "check", slot: period.slot, revision: period.revision })}
    onStart={task => void run(() => props.onStart(task))} />;
}

// The production view owns disclosure and presents only authoritative period
// progress. A fixture can exercise it with deterministic reads, no native IPC.
export function TodayHabitsView({ listId, data, busy, alert, onCheck, onStart }: {
  listId: string | null;
  data: Snapshot | null;
  busy: boolean;
  alert?: ReactNode;
  onCheck: (habit: Habit, period: Period) => void;
  onStart: (taskId: string) => void;
}) {
  const [open, setOpen] = useState(true);
  if (!data?.periods.length) return alert || null;
  const completed = data.periods.filter(p => progress(p) >= p.target).length;
  return <section className="habit-group habit-group--today" aria-label="Today's habits">
    <button type="button" className="habit-group__heading" aria-expanded={open}
      aria-label={`Habits, ${completed} of ${data.periods.length} completed`} onClick={() => setOpen(!open)}>
      <ActionIcon name={open ? "chevron-down" : "chevron-right"} size={14} />
      <strong>Habits</strong><span className="habit-group__count">{completed}/{data.periods.length}</span>
    </button>
    {alert}
    {open && data.periods.map(p => {
      const habit = data.habits.find(h => h.id === p.habitId);
      if (!habit) return null;
      const done = progress(p) >= p.target;
      const task = p.taskId;
      return <div key={p.habitId + "/" + data.today + "/" + p.slot} className="habit-row" data-habit-period={p.habitId}>
        <div className="habit-name"><strong>{p.name}</strong>
          <div>{[listId ? "" : data.lists.find(l => l.id === habit.listId)?.title,
            p.slot || "Anytime", p.label].filter(Boolean).join(" · ")}</div>
        </div>
        <span className="habit-period__progress" aria-live="polite">{amount(progress(p), p.unit)}/{amount(p.target, p.unit)}</span>
        <button type="button" disabled={done || busy} data-habit-completed={done || undefined}
          aria-label={done ? `${p.name} ${p.slot} completed` : `Check in ${p.name} ${p.slot}`}
          onClick={() => onCheck(habit, p)}>
          {done ? <ActionIcon name="check" size={14} /> : p.unit === "count" ? "+1" : "Check in"}
        </button>
        {!done && p.timer && task && <button type="button" disabled={busy}
          aria-label={`Start timer for ${p.name} ${p.slot}`} onClick={() => onStart(task)}>
          Start
        </button>}
      </div>;
    })}
  </section>;
}

type RoutineProps = Scope & { query: string };

export function HabitRoutines(props: RoutineProps) {
  return <RoutineGroup key={props.listId ?? "all"} {...props} />;
}

function RoutineGroup(props: RoutineProps) {
  const { data, alert, change, busy } = useHabits(props);
  return <HabitRoutinesView listId={props.listId} query={props.query} data={data} busy={busy} alert={alert} change={change} />;
}

export function HabitRoutinesView({ listId, query, data, busy, alert, change }: {
  listId: string | null;
  query: string;
  data: Snapshot | null;
  busy: boolean;
  alert?: ReactNode;
  change: (owner: Pick<Habit, "id" | "version" | "listId">, action: Action) => Promise<boolean>;
}) {
  const [editor, setEditor] = useState<{ habit?: Habit; listId: string } | null>(null);
  const [deleting, setDeleting] = useState<Habit | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const create = useRef<HTMLButtonElement>(null);
  function close() {
    setEditor(null);
    setDeleting(null);
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : create.current)?.focus());
  }
  if (!data) return alert || <span role="status">Loading habits…</span>;
  const filtered = data.habits.filter(h => h.id === editor?.habit?.id || h.id === deleting?.id ||
    [h.config.name, describe(h.config), ...h.config.slots.map(s => s.label)].join(" ").toLowerCase().includes(query.toLowerCase()));
  const form = editor && <HabitEditor original={editor.habit} data={data} listId={editor.listId} busy={busy}
    close={close} save={async (config, listId) => {
      const owner = editor.habit ?? { id: "", version: 0, listId };
      if (await change(owner, { kind: editor.habit ? "edit" : "create", config })) close();
    }} />;
  const blocked = busy || !!editor || !!deleting;
  return <section className="habit-group habit-group--routines" aria-label="Habit routines">
    <button type="button" className="habit-routines__create" ref={create} disabled={blocked || !data.lists.length}
      onClick={e => { trigger.current = e.currentTarget; setEditor({ listId: data.lists[0].id }); }}>+ New habit</button>
    {alert}
    {!data.lists.length && <span>Create a list first.</span>}
    {!editor?.habit && form}
    {editor?.habit && !data.habits.some(h => h.id === editor.habit?.id) &&
      <><span role="alert">This habit was deleted. Your draft is still here.</span>{form}</>}
    {filtered.map(h => <div key={h.id} className="habit-rule" data-habit-rule={h.id} data-habit-paused={h.paused || undefined}>
      <strong>{h.config.name}</strong>
      {!listId && <span className="habit-rule__meta">{data.lists.find(l => l.id === h.listId)?.title}</span>}
      <span className="habit-rule__meta">{describe(h.config)}</span>
      <span className="habit-rule__next">{h.paused ? "Paused" : "Next · " + h.next}</span>
      <div className="habit-row">
        <button type="button" disabled={blocked}
          onClick={e => { trigger.current = e.currentTarget; setEditor({ habit: h, listId: h.listId }); }}>Edit</button>
        <button type="button" disabled={blocked} onClick={() => void change(h, { kind: h.paused ? "resume" : "pause" })}>
          {h.paused ? "Resume" : "Pause"}
        </button>
        <button type="button" disabled={blocked}
          onClick={e => { trigger.current = e.currentTarget; setDeleting(h); }}>Delete</button>
      </div>
      {editor?.habit?.id === h.id && form}
      {deleting?.id === h.id && <div className="habit-row" role="group" aria-label="Confirm habit deletion"
        onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!busy) close(); }
        }}>
        Stop this habit and keep history?
        <button type="button" autoFocus disabled={busy} onClick={close}>Cancel</button>
        <button type="button" disabled={busy} onClick={async () => { if (await change(deleting, { kind: "delete" })) close(); }}>
          Delete habit
        </button>
      </div>}
    </div>)}
  </section>;
}

function HabitEditor({ original, data, listId, busy, close, save }: {
  original?: Habit; data: Snapshot; listId: string; busy: boolean; close: () => void;
  save: (config: Config, listId: string) => Promise<void>;
}) {
  const [owner, setOwner] = useState(listId);
  const [config, setConfig] = useState(() => original?.config ?? newHabit(data.today));
  const [timed, setTimed] = useState(() => config.slots.some(s => s.time !== ""));
  const [day, selectDay] = useState(config.slots[0].weekday);
  const patch = (change: Partial<Config>) => setConfig(current => ({ ...current, ...change }));
  const days = daysFor(config.slots);
  const currentDay = days.includes(day) ? day : days[0];
  const slots = config.slots.filter(s => s.weekday === currentDay);
  function setSlots(next: Slot[]) {
    patch({ slots: [...config.slots.filter(s => s.weekday !== currentDay), ...next] });
  }
  function toggleDay(selected: number) {
    if (days.includes(selected)) {
      patch({ slots: config.slots.filter(s => s.weekday !== selected) });
    } else {
      patch({ slots: [...config.slots, ...slots.map(s => ({ ...s, weekday: selected }))] });
      selectDay(selected);
    }
  }
  const invalidDay = timed ? days.find(d => {
    const times = config.slots.filter(s => s.weekday === d).map(s => s.time);
    return times.includes("") || new Set(times).size !== times.length;
  }) : undefined;
  const duration = config.unit === "seconds";
  return <form className="habit-editor" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!busy) close(); }
    else if (event.key === "Enter") event.stopPropagation();
  }} onSubmit={event => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy && invalidDay === undefined) void save(config, owner);
  }}>
    <fieldset disabled={busy}>
      <legend>{original ? "Edit future periods" : "New habit"}</legend>
      {original && <span>Current and past periods keep their goals and times.</span>}
      <label>Name <input autoFocus required maxLength={200} value={config.name}
        onChange={e => patch({ name: e.target.value })} /></label>
      {!original && data.lists.length > 1 && <label>List
        <select value={owner} onChange={e => setOwner(e.target.value)}>
          {data.lists.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
        </select>
      </label>}
      <label>Start <input type="date" required min={original ? undefined : data.today} value={config.start}
        onChange={e => patch({ start: e.target.value })} /></label>
      <label>Goal <select value={config.unit} onChange={e => patch(
        e.target.value === "count" ? { unit: "count", target: 1 } : { unit: "seconds", target: 600 })}>
        <option value="count">Count</option><option value="seconds">Duration</option>
      </select></label>
      <label>{duration ? "Minutes" : "Count"} per slot
        <input type="number" min={1} max={duration ? 1440 : 4294967295} step={1} required
          value={config.target ? config.target / (duration ? 60 : 1) : ""}
          onChange={e => patch({ target: Number(e.target.value) * (duration ? 60 : 1) })} />
      </label>
      <div className="habit-row" role="group" aria-label="Repeat on">
        {weekdays.map((label, i) => <button key={label} type="button" aria-pressed={days.includes(i)}
          disabled={days.length === 1 && days[0] === i} onClick={() => toggleDay(i)}>{label}</button>)}
      </div>
      <label>Schedule <select value={timed ? "times" : "any"} onChange={e => {
        const times = e.target.value === "times";
        setTimed(times);
        patch({ slots: days.map(weekday => ({ weekday, time: times ? "09:00" : "", label: "" })) });
      }}>
        <option value="any">Anytime</option><option value="times">At set times</option>
      </select></label>
      {timed && <>
        <label>Times for <select value={currentDay} onChange={e => selectDay(Number(e.target.value))}>
          {days.map(i => <option key={i} value={i}>{weekdays[i]}</option>)}
        </select></label>
        {slots.map((slot, i) => <div key={i} className="habit-row">
          <input type="time" required aria-label={"Time " + (i + 1)} value={slot.time}
            onChange={e => setSlots(slots.map((s, j) => i === j ? { ...s, time: e.target.value } : s))} />
          <input placeholder="Optional label" maxLength={80} aria-label={"Label " + (i + 1)} value={slot.label}
            onChange={e => setSlots(slots.map((s, j) => i === j ? { ...s, label: e.target.value } : s))} />
          {slots.length > 1 && <button type="button" aria-label={"Remove time " + (i + 1)}
            onClick={() => setSlots(slots.filter((_, j) => i !== j))}>×</button>}
        </div>)}
        {invalidDay !== undefined && <span role="alert">Choose distinct times for {weekdays[invalidDay]}.</span>}
        <div className="habit-row">
          <button type="button" onClick={() => setSlots([...slots, { weekday: currentDay, time: "", label: "" }])}>+ Time</button>
          {days.length > 1 && <button type="button" onClick={() => patch({ slots: copyTimes(config.slots, currentDay) })}>
            Apply to all selected days
          </button>}
        </div>
      </>}
      <label><input type="checkbox" checked={config.timer}
        onChange={e => patch({ timer: e.target.checked, inFocus: e.target.checked && config.inFocus })} />Enable Timer</label>
      <label><input type="checkbox" disabled={!config.timer} checked={config.inFocus}
        onChange={e => patch({ inFocus: e.target.checked })} />Include in Focus queue</label>
      <label><input type="checkbox" checked={config.onCalendar}
        onChange={e => patch({ onCalendar: e.target.checked })} />Show on Calendar</label>
      <span>{describe(config)}</span>
      <div className="habit-row">
        <button type="button" onClick={close}>Cancel</button>
        <button type="submit" disabled={invalidDay !== undefined}>Save habit</button>
      </div>
    </fieldset>
  </form>;
}
