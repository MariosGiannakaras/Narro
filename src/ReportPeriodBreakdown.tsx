import type { ReportPeriodCredit } from "./reportsApi";
import { formatSignedReportSeconds } from "./reportOverviewPresentation";

/** Shared period accounting in both live views; the Overview PDF prints it too.
 * Charts/list shares represent recorded session seconds, not signed corrections. */
export function ReportPeriodBreakdown({ credit, dailyCredits, adjustments, showBreaks = true }: {
  credit: ReportPeriodCredit;
  showBreaks?: boolean;
  dailyCredits?: { date: string; credit?: ReportPeriodCredit }[];
  adjustments?: { id: string; date: string; delta: string }[];
}) {
  const dated = dailyCredits?.filter(day => day.credit && day.credit.adjustmentSeconds !== "0") ?? [];
  const seconds = (value: string) => formatSignedReportSeconds(value).replace(/^\+/, "");
  return (
    <section className="reports-period__breakdown" aria-label="Period time accounting" data-report-period-credit="true">
      <h2>Period time accounting</h2>
      <dl>
        <dt>Observed work</dt><dd>{seconds(credit.observedWorkSeconds)}</dd>
        <dt>Work with unknown time placement</dt><dd>{seconds(credit.unallocatedWorkSeconds)}</dd>
        <dt>Dated corrections</dt><dd>{formatSignedReportSeconds(credit.adjustmentSeconds)}</dd>
        <dt>Corrected work total</dt><dd>{seconds(credit.correctedWorkSeconds)}</dd>
        {showBreaks ? <>
          <dt>Observed breaks</dt><dd>{seconds(credit.observedBreakSeconds)}</dd>
          <dt>Breaks with unknown time placement</dt><dd>{seconds(credit.unallocatedBreakSeconds)}</dd>
        </> : null}
      </dl>
      <p>Recorded session time is shown separately from corrections. Unknown placement is assigned to the start day, not an hour.</p>
      {adjustments ? <p>Focus or hover marked session durations for exact credit, full-session duration and unknown placement details.</p> : null}
      {dated.length ? <dl aria-label="Dated corrections by day">
        {dated.map(day => <div key={day.date} style={{ display: "contents" }}>
          <dt>{day.date}</dt><dd>{formatSignedReportSeconds(day.credit!.adjustmentSeconds)}</dd>
        </div>)}
      </dl> : null}
      {adjustments?.length ? <dl aria-label="Dated corrections">
        {adjustments.map(row => <div key={row.id} style={{ display: "contents" }}>
          <dt>{row.date}</dt><dd>{row.delta}</dd>
        </div>)}
      </dl> : null}
    </section>
  );
}
