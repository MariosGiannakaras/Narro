import { useState, type CSSProperties, type KeyboardEvent } from "react";
import type { ReportActivityCalendar, ReportActivityDay } from "./reportsApi";
import { reportSecondsNumber } from "./reportOverviewPresentation";

type Mode = "work" | "completed" | "starts" | "habits";
const modes: { key: Mode; label: string }[] = [
  { key: "work", label: "Work time" }, { key: "completed", label: "Completed tasks" },
  { key: "starts", label: "Session starts" }, { key: "habits", label: "Habit consistency" },
];
const dateAt = (key: string) => new Date(key + "T00:00:00Z");
const valueOf = (day: ReportActivityDay, mode: Mode) => {
  if (mode === "habits") {
    const scheduled = reportSecondsNumber(day.habitScheduled);
    return scheduled ? reportSecondsNumber(day.habitCompleted) / scheduled : 0;
  }
  return reportSecondsNumber(mode === "work" ? day.workSeconds : mode === "completed" ? day.completedTasks : day.workStarts);
};
const detail = (day: ReportActivityDay) => `${day.localDate}: ${day.workSeconds} s work; ${day.completedTasks} completed tasks; ${day.workStarts} work-session starts; ${day.habitScheduled === "0" ? "no scheduled habit periods" : `${day.habitCompleted} of ${day.habitScheduled} habit periods completed`}`;

export function ActivityCalendarPanel({ calendar, onOpenDay }: {
  calendar: ReportActivityCalendar;
  onOpenDay?: (date: string) => void;
}) {
  const [mode, setMode] = useState<Mode>("work");
  const [active, setActive] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const days = calendar.days;
  const first = days[0]?.localDate;
  const offset = first ? (dateAt(first).getUTCDay() + 6) % 7 : 0;
  const weeks = Math.ceil((offset + days.length) / 7);
  const maximum = mode === "habits" ? 1 : Math.max(0, ...days.map(day => valueOf(day, mode)));
  const activeDay = days.find(day => day.localDate === active);
  const detailDay = days.find(day => day.localDate === (hovered ?? active));
  const months = days.flatMap((day, index) => day.localDate.endsWith("-01") ? [{
    index: Math.floor((offset + index) / 7) + 1,
    label: new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(dateAt(day.localDate)),
  }] : []);
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const offsets: Record<string, number | undefined> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    const delta = offsets[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const next = days[index + delta];
    if (!next) return;
    const grid = event.currentTarget.parentElement;
    grid?.querySelector<HTMLButtonElement>(`[data-report-activity-day="${next.localDate}"]`)?.focus();
  }
  return (
    <section className="reports-overview__panel reports-activity-calendar" aria-labelledby="reports-activity-title" data-report-activity-calendar="true">
      <div className="reports-overview__panel-heading"><h2 id="reports-activity-title">Activity Calendar · {calendar.year}</h2></div>
      <p>Full year of the last selected date, using the selected lists. Work is recorded session time. Select a day to open Sessions.</p>
      <div className="reports-activity-calendar__controls" role="group" aria-label="Activity measure">
        {modes.map(item => <button key={item.key} type="button" aria-pressed={mode === item.key}
          data-report-activity-mode={item.key} onClick={() => setMode(item.key)}>{item.label}</button>)}
      </div>
      <p>{modes.find(item => item.key === mode)?.label}</p>
      <div className="reports-activity-calendar__scroll" role="region" aria-label={`Daily activity in ${calendar.year}`}
        style={{ "--activity-weeks": Math.max(1, weeks) } as CSSProperties}>
        <div className="reports-activity-calendar__months" aria-hidden="true">
          {months.map((month, index) => <span key={index} style={{ gridColumn: month.index }}>{month.label}</span>)}
        </div>
        <div className="reports-activity-calendar__body">
          <div className="reports-activity-calendar__weekdays" aria-hidden="true">{["Mon", "", "Wed", "", "Fri", "", "Sun"].map((day, index) => <span key={index}>{day}</span>)}</div>
          <div className="reports-activity-calendar__grid">
            {Array.from({ length: offset }, (_, i) => <span className="reports-activity-calendar__blank" aria-hidden="true" key={`blank-${i}`} />)}
            {days.map((day, index) => {
              const value = valueOf(day, mode);
              const level = value > 0 && maximum > 0 ? Math.min(4, Math.ceil(value / maximum * 4)) : 0;
              return <button type="button" key={day.localDate} data-report-activity-day={day.localDate} data-level={level}
                aria-label={detail(day)} title={detail(day)}
                tabIndex={active === day.localDate || (!activeDay && index === 0) ? 0 : -1}
                onFocus={() => { setHovered(null); setActive(day.localDate); }} onMouseEnter={() => setHovered(day.localDate)} onMouseLeave={() => setHovered(null)}
                onKeyDown={event => move(event, index)}
                onClick={() => onOpenDay?.(day.localDate)} />;
            })}
          </div>
        </div>
      </div>
      <div className="reports-activity-calendar__legend">{mode === "habits" ? "0–100% of scheduled habit periods" : "No activity → highest daily activity in year"}</div>
      <p className="reports-activity-calendar__detail" aria-live="polite">{detailDay ? detail(detailDay) : "Focus or hover a date to see its recorded activity."}</p>
    </section>
  );
}
