import { useState } from "react";
import type { ReportFocusPatterns } from "./reportsApi";
import { formatReportDuration, reportSecondsNumber } from "./reportOverviewPresentation";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Bar({ value, maximum }: { value: number; maximum: number }) {
  return <span className="reports-focus-patterns__bar" aria-hidden="true">
    <i style={{ width: `${maximum > 0 ? Math.min(100, value / maximum * 100) : 0}%` }} />
  </span>;
}

/** Counts and observed duration are independent native series. A repeated
 * local hour contributes its real elapsed credit but only one original start. */
export function FocusPatternsPanel({ patterns }: { patterns: ReportFocusPatterns }) {
  const [mode, setMode] = useState<"duration" | "starts">("duration");
  const weekdayMaximum = Math.max(0, ...patterns.weekdayAverageSeconds.map(value => value ?? 0));
  const hourly = mode === "duration" ? patterns.observedWorkByHour : patterns.workStartsByHour;
  const maximum = Math.max(0, ...hourly.map(reportSecondsNumber));
  return (
    <section className="reports-overview__panel reports-focus-patterns" aria-labelledby="reports-focus-patterns-title" data-report-focus-patterns="true">
      <div className="reports-overview__panel-heading"><h2 id="reports-focus-patterns-title">Focus Patterns</h2></div>
      <h3>Average recorded work by weekday</h3>
      <p>Includes all selected dates, including days with no work. Unknown time placement is counted on its start day.</p>
      <div className="reports-focus-patterns__weekdays">
        {weekdays.map((label, index) => {
          const value = patterns.weekdayAverageSeconds[index] ?? null;
          return <div key={label} className="reports-focus-patterns__cell"
            title={`${patterns.weekdayDayCounts[index]} dates in selected period`}>
            <span>{label}</span>
            <Bar value={value ?? 0} maximum={weekdayMaximum} />
            <strong>{formatReportDuration(value)}</strong>
          </div>;
        })}
      </div>
      <div className="reports-focus-patterns__controls" role="group" aria-label="Hourly Focus Patterns measure">
        <button type="button" aria-pressed={mode === "duration"} data-report-focus-mode="duration" onClick={() => setMode("duration")}>Work duration</button>
        <button type="button" aria-pressed={mode === "starts"} data-report-focus-mode="starts" onClick={() => setMode("starts")}>Session starts</button>
      </div>
      <h3>{mode === "duration" ? "Observed work by local hour" : "Work-session starts by local hour"}</h3>
      <p>{mode === "duration" ? "Unknown time placement, breaks and corrections are excluded." : "One start per original work session; overlapping sessions that began outside the period are not counted again."}</p>
      <div className="reports-focus-patterns__hours">
        {hourly.map((value, hour) => (
          <div className="reports-focus-patterns__cell" key={hour} data-report-focus-hour={hour}>
            <span>{String(hour).padStart(2, "0")}:00</span>
            <Bar value={reportSecondsNumber(value)} maximum={maximum} />
            <strong>{mode === "duration" ? `${value} s` : `${value} ${value === "1" ? "start" : "starts"}`}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}
