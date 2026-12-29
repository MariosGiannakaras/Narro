import type { ReportPlannedActualDay } from "./reportsApi";

// Preserve subsecond precision and signed values in the exact report/export labels.
function milliseconds(value: bigint): string {
  const magnitude = value < 0n ? -value : value;
  const fraction = (magnitude % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  return `${value < 0n ? "−" : ""}${magnitude / 1000n}${fraction ? "." + fraction : ""} s`;
}
function signedSeconds(value: bigint): string {
  return `${value > 0n ? "+" : value < 0n ? "−" : ""}${value < 0n ? -value : value} s`;
}

export function PlannedActualPanel({ days }: { days: ReportPlannedActualDay[] }) {
  const totals = days.reduce((sum, day) => ({
    planned: sum.planned + BigInt(day.plannedMs),
    covered: sum.covered + BigInt(day.coveredMs),
    observed: sum.observed + BigInt(day.observedWorkSeconds),
    unknown: sum.unknown + BigInt(day.unallocatedWorkSeconds),
    adjustment: sum.adjustment + BigInt(day.adjustmentSeconds),
    difference: sum.difference + BigInt(day.differenceMs),
  }), { planned: 0n, covered: 0n, observed: 0n, unknown: 0n, adjustment: 0n, difference: 0n });
  return (
    <section className="reports-overview__panel reports-planned-actual" aria-labelledby="reports-planned-title" data-report-planned-actual="true">
      <div className="reports-overview__panel-heading"><h2 id="reports-planned-title">Planned vs Actual</h2></div>
      <p>Current Calendar reservations compared with observed work in each selected day. Planned demand counts overlapping blocks; coverage counts each reserved instant once. Difference = observed work minus planned demand. Unknown placement and dated corrections are shown separately, not assigned to a block.</p>
      <div className="reports-planned-actual__scroll" role="region" aria-label="Daily planned and actual time" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Date</th><th scope="col">Planned demand</th><th scope="col">Coverage</th>
            <th scope="col">Observed work</th><th scope="col">Unknown placement</th><th scope="col">Corrections</th><th scope="col">Difference</th></tr></thead>
          <tbody>{days.map(day => <tr key={day.localDate} data-report-planned-day={day.localDate}>
            <th scope="row">{day.localDate}</th><td>{milliseconds(BigInt(day.plannedMs))}</td><td>{milliseconds(BigInt(day.coveredMs))}</td>
            <td>{day.observedWorkSeconds} s</td><td>{day.unallocatedWorkSeconds} s</td>
            <td>{signedSeconds(BigInt(day.adjustmentSeconds))}</td><td>{milliseconds(BigInt(day.differenceMs))}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Total</th><td>{milliseconds(totals.planned)}</td><td>{milliseconds(totals.covered)}</td>
            <td>{totals.observed} s</td><td>{totals.unknown} s</td><td>{signedSeconds(totals.adjustment)}</td><td>{milliseconds(totals.difference)}</td>
          </tr></tfoot>
        </table>
      </div>
    </section>
  );
}
