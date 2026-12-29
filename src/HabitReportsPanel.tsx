import { useState } from "react";
import type { ReportHabitAnalytics, ReportHabitBucket } from "./reportsApi";
const consistency = (value: number | null) => value === null ? "—" : value.toFixed(1) + "%";
function Progress({ title, buckets }: {title: string; buckets: ReportHabitBucket[]}) {
  return <section><h3>{title}</h3>{buckets.length ? <table><thead><tr><th>Period</th><th>Completed / scheduled</th></tr></thead>
    <tbody>{buckets.map(b => <tr key={b.key}><th scope="row">{b.key}</th><td>{b.completed} / {b.scheduled}</td></tr>)}</tbody></table> : <p>No scheduled periods.</p>}</section>;
}
export function HabitReportsPanel({ habits }: {habits: ReportHabitAnalytics[]}) {
  const [selected, setSelected] = useState("");
  const detail = habits.find(h => h.id === selected) ?? habits[0];
  return <section className="reports-overview__panel reports-habits" aria-labelledby="report-habits-title" data-report-habits="true">
    <h2 id="report-habits-title">Habits</h2>
    <p>Consistency is completed original slots / scheduled slots in the selected dates. Streaks count consecutive fully completed scheduled days through the last selected date; unscheduled days do not break them. Time is recorded session credit, not check-ins or goals.</p>
    {!habits.length ? <p>No habit history in this scope.</p> : <>
      <div className="reports-planned-actual__scroll"><table><thead><tr><th>Habit</th><th>Consistency</th><th>Slots</th><th>Current streak</th><th>Longest streak</th><th>Work</th></tr></thead>
        <tbody>{habits.map(h => <tr key={h.id}><th scope="row">{h.name} · {h.listTitle}{h.retired ? " (retired)" : ""}</th><td>{consistency(h.consistencyPercent)}</td><td>{h.completed}/{h.scheduled}</td><td>{h.currentStreak}</td><td>{h.longestStreak}</td><td>{h.recordedWorkSeconds} s</td></tr>)}</tbody></table></div>
      {detail ? <>
        <label className="reports-habits__selector">Habit detail <select value={detail.id} onChange={event => setSelected(event.target.value)}>{habits.map(h => <option key={h.id} value={h.id}>{h.name} · {h.listTitle}</option>)}</select></label>
        <h3>{detail.name} — completion calendar</h3>
        <div className="reports-habits__calendar" aria-label="Scheduled dates and completion counts">
          {detail.days.map(day => <span key={day.key} data-report-habit-day={day.key} data-complete={String(day.completed === day.scheduled)} title={`${day.key}: ${day.completed} of ${day.scheduled}`}>{day.key} · {day.completed}/{day.scheduled}</span>)}
        </div>
        {!detail.days.length ? <p>No scheduled dates in the selected period.</p> : null}
        <Progress title="Weekly progress (Monday start)" buckets={detail.weeks} />
        <Progress title="Monthly progress" buckets={detail.months} />
      </> : null}
    </>}
  </section>;
}
