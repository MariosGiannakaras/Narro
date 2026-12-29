import { useState } from "react";
import type { ReportPeriodComparison } from "./reportsApi";
import { formatSignedReportSeconds } from "./reportOverviewPresentation";
const signed = (n: number | null, unit: string) => n === null ? "—" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)} ${unit}`;
const scalar = (n: number | null, unit: string) => n === null ? "—" : `${n.toFixed(1)} ${unit}`;
export function PeriodComparisonPanel({ comparison: value, timeZone }: { comparison: ReportPeriodComparison; timeZone: string }) {
  const [visible, setVisible] = useState(false);
  const a = value.current, b = value.previous;
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone });
  const count = (s: string) => BigInt(s) > 0n ? "+" + s : s.replace(/^-/, "−");
  const rows = [
    ["Corrected work", a.correctedWorkSeconds + " s", b.correctedWorkSeconds + " s", formatSignedReportSeconds(value.workDeltaSeconds)],
    ["Completed tasks", a.completedTasks, b.completedTasks, count(value.completedDelta)],
    ["Mean observed session", scalar(a.meanObservedSessionSeconds, "s"), scalar(b.meanObservedSessionSeconds, "s"), signed(value.meanSessionDeltaSeconds, "s")],
    ["Within original EST ±10%", scalar(a.accuracyPercent, "%"), scalar(b.accuracyPercent, "%"), signed(value.accuracyDeltaPp, "pp")],
  ];
  return <section className="reports-overview__panel reports-comparison" aria-label="Previous period comparison">
    <label className="reports-comparison__control"><input type="checkbox" checked={visible} data-report-compare-toggle="true" onChange={event => setVisible(event.target.checked)} /> Compare with previous equivalent period</label>
    {visible ? <>
      <h2>Previous period comparison</h2>
      <p>{dates.format(new Date(value.previousStartAt))} – {dates.format(new Date(Date.parse(value.previousEndAt) - 1))}</p>
      <table data-report-comparison-table="true"><thead><tr><th>Metric</th><th>Current</th><th>Previous</th><th>Change</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row[0]}>{row.map((cell,index) => index === 0 ? <th scope="row" key={index}>{cell}</th> : <td key={index}>{cell}</td>)}</tr>)}</tbody></table>
      <p>Observed session samples: {a.observedSessionCount} / {b.observedSessionCount}. Eligible estimates: {a.accuracyEligibleCount} / {b.accuracyEligibleCount}. Missing samples are not zero. Accuracy changes are percentage points.</p>
    </> : null}
  </section>;
}
