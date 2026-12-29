import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";
import type { AlertRule } from "./taskScheduleApi";

const leads = [[0, "At the time"], [5, "5 minutes"], [15, "15 minutes"], [30, "30 minutes"],
  [60, "1 hour"], [120, "2 hours"], [1440, "1 day"], [2880, "2 days"], [10080, "1 week"]] as const;

export function isReminderList(value: unknown): value is AlertRule[] {
  return Array.isArray(value) && value.every(item => item && (item.basis === "absolute"
    ? typeof item.date === "string" && typeof item.time === "string" && typeof item.timezone === "string"
    : (item.basis === "do_date" || item.basis === "deadline") && typeof item.minutes === "number"));
}

export function reminderError(rows: AlertRule[]) {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.basis === "absolute") {
      if (!row.date || !row.time || !row.timezone) return "Choose a reminder date and time.";
    } else if (!Number.isSafeInteger(row.minutes) || row.minutes < 0 || row.minutes > 4294967295) {
      return "Enter a whole number of minutes, zero or greater.";
    }
    const key = row.basis === "absolute" ? [row.date, row.time, row.timezone].join("/") : row.basis + "/" + row.minutes;
    if (keys.has(key)) return "Remove or change the duplicate reminder.";
    keys.add(key);
  }
  return null;
}

type EditorProps = {
  rows: AlertRule[]; zone: string; doDate: string; deadline: string; disabled: boolean;
  onChange: (rows: AlertRule[]) => void;
};

export function TaskAlertsEditor({ rows, zone, doDate, deadline, disabled, onChange }: EditorProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const replace = (at: number, row: AlertRule) => onChange(rows.map((item, index) => index === at ? row : item));
  const error = reminderError(rows);
  return <section className="task-alert-editor" onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
  }}>
    <button type="button" ref={trigger} aria-expanded={open} data-reminder="toggle"
      className="task-schedule-dialog__text-action motion-interactive"
      onClick={() => setOpen(value => !value)}>Reminders ({rows.length})</button>
    {open && <fieldset disabled={disabled}>
      <legend className="type-metadata">Times use the displayed zone. Offsets count elapsed minutes.</legend>
      {rows.map((row, i) => <div key={i} className="task-alert-row" role="group" aria-label={"Reminder " + (i + 1)}>
        <select aria-label="Reminder basis" data-reminder="basis" value={row.basis} onChange={event => {
          const basis = event.target.value as AlertRule["basis"];
          replace(i, basis === "absolute" ? { basis, date: doDate || deadline, time: "", timezone: zone }
            : { basis, minutes: row.basis === "absolute" ? 0 : row.minutes });
        }}>
          <option value="absolute">Specific date and time</option>
          <option value="do_date">Before Do Date</option>
          <option value="deadline">Before Deadline</option>
        </select>
        {row.basis === "absolute" ? <>
          <input type="date" aria-label="Reminder date" value={row.date} onChange={e => replace(i, { ...row, date: e.target.value })}/>
          <input type="time" aria-label="Reminder time" value={row.time} step={60} onChange={e => replace(i, { ...row, time: e.target.value })}/>
          <small>{row.timezone}</small>
        </> : <>
          <select aria-label="Reminder preset" value={leads.some(([value]) => value === row.minutes) ? row.minutes : "custom"}
            onChange={e => replace(i, { ...row, minutes: e.target.value === "custom" ? -1 : Number(e.target.value) })}>
            {leads.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            <option value="custom">Custom</option>
          </select>
          <label>Minutes before
            <input type="number" aria-label="Custom minutes before" min={0} step={1} value={row.minutes < 0 ? "" : row.minutes}
              onChange={e => replace(i, { ...row, minutes: e.target.value === "" ? -1 : e.target.valueAsNumber })}/>
          </label>
          {!(row.basis === "do_date" ? doDate : deadline) &&
            <small role="status">Paused until you set the {row.basis === "do_date" ? "Do Date" : "Deadline"}.</small>}
          <small>Without a time, use the {row.basis === "do_date" ? "start" : "end"} of the day in {zone}.</small>
        </>}
        <button type="button" aria-label={"Remove reminder " + (i + 1)} onClick={() => {
          onChange(rows.filter((_, index) => index !== i)); add.current?.focus();
        }}>Remove</button>
      </div>)}
      <button type="button" data-reminder="add" ref={add} onClick={() => onChange([...rows,
        { basis: "absolute", date: doDate || deadline, time: "", timezone: zone }])}>Add reminder</button>
    </fieldset>}
    {error && <p role="alert" className="task-schedule-dialog__error">{error}</p>}
  </section>;
}

type Notice = { token: string; title: string; dueMs: number };
export function TaskAlertInbox() {
  const [items, setItems] = useState<Notice[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const revision = useRef(0);
  const locked = useRef(false);
  const refresh = useCallback(() => {
    const rev = ++revision.current;
    void invoke<Notice[]>("get_task_alerts").then(next => {
      if (rev === revision.current) { setItems(next); setReadError(null); }
    }).catch(error => { if (rev === revision.current) setReadError(formatInvokeError(error)); });
  }, []);
  useEffect(() => {
    let disposed = false;
    const sync = () => { if (!disposed) refresh(); };
    const eventListeners = [listen("task-alerts-changed", sync), listenForBoardInvalidation(sync)];
    void Promise.allSettled(eventListeners).then(sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true; revision.current++;
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      eventListeners.forEach(sub => void sub.then(stop => stop()).catch(() => {}));
    };
  }, [refresh]);
  const respond = async (token: string, minutes: number | null) => {
    if (locked.current) return;
    locked.current = true; setPending(true); setSaveError(null);
    try {
      await invoke<boolean>("respond_task_alert", { token, minutes });
      refresh();
    } catch (error) { setSaveError(formatInvokeError(error)); }
    finally { locked.current = false; setPending(false); }
  };
  if (!items.length && !readError && !saveError) return null;
  return <aside aria-label="Task reminders" className="task-alert-inbox type-metadata">
    {readError && <p role="alert">{readError} <button type="button" onClick={refresh}>Retry</button></p>}
    {saveError && <p role="alert">{saveError} <button type="button" onClick={() => {setSaveError(null); refresh();}}>Refresh</button></p>}
    {items.map(item => <article key={item.token}>
      <strong role="status">{item.title}</strong>
      <time>{new Date(item.dueMs).toLocaleString()}</time>
      <form onSubmit={event => {
        event.preventDefault();
        void respond(item.token, Number(new FormData(event.currentTarget).get("minutes")));
      }}>
        <select name="minutes" aria-label="Snooze duration" defaultValue="5">
          {leads.slice(1).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <button type="submit" disabled={pending}>Snooze</button>
        <button type="button" disabled={pending} onClick={() => void respond(item.token, null)}>Dismiss</button>
      </form>
    </article>)}
  </aside>;
}
