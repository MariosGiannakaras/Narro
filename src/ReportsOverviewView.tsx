import { formatReportDuration as formatDuration } from "./reportOverviewPresentation";
import { ActionIcon } from "./ActionIcon";
import { reportChartPrintLabelIndices } from "./reportChartPrintLabels";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ReportListBadges } from "./ReportListBadges";
import { Menu, MenuItem } from "./overlayPrimitives";
import type { ReportChartPreset } from "./reportChartSeriesPreset";
import type { ReportPlanningAccuracy, ReportPeriodCredit, ReportFocusPatterns, ReportActivityCalendar, ReportPlannedActualDay, ReportPeriodComparison, ReportHabitAnalytics, ReportClassifiedTime } from "./reportsApi";
import { ClassificationControls, ClassifiedTimePanel, type ClassificationControlsProps } from "./ReportClassificationControls";
import { HabitReportsPanel } from "./HabitReportsPanel";
import { PeriodComparisonPanel } from "./PeriodComparisonPanel";
import { PlannedActualPanel } from "./PlannedActualPanel";
import { ActivityCalendarPanel } from "./ActivityCalendarPanel";
import { FocusPatternsPanel } from "./FocusPatternsPanel";
import { ReportPeriodBreakdown } from "./ReportPeriodBreakdown";
import type { ReportDatePreset } from "./reportOverviewPresentation";
import { placeReportChartTooltip } from "./reportChartTooltipPlacement";
import "./reportsOverview.css";

export type ReportsMetric = {
  label: string;
  value: string;
  detail?: string | null;
};

export type ReportsChartDay = {
  id: string;
  label: string;
  taskSeconds: number;
  breakSeconds: number;
};

export type ReportsProductiveSummary = {
  hour: string;
  day: string;
  month: string;
};

export type ReportsChartSeries = "tasks" | "breaks" | "total";
export type ReportsChartVisibility = Record<ReportsChartSeries, boolean>;

export type ReportsPunctuality = {
  earlyPercent: number;
  latePercent: number;
};

export type ReportsListOption = {
  id: string | null;
  title: string;
  color?: string | null;
};

export type ReportsListTime = {
  id: string;
  title: string;
  color?: string | null;
  seconds: number;
};

export type ReportsDoneTask = {
  id: string;
  title: string;
  listTitle: string;
  listColor?: string | null;
  completionLabel: string;
  timeTakenLabel: string;
  punctuality: "early" | "on_time" | "late" | "none";
  varianceLabel?: string | null;
};

export type ReportsCalendarMonth = {
  label: string;
  weeks: Array<Array<{
    key: string;
    label: string;
    dateKey?: string;
    muted?: boolean;
    selected?: boolean;
    edge?: "start" | "end";
  }>>;
};

export type ReportsOverviewViewProps = {
  metrics: ReportsMetric[];
  classification?: ClassificationControlsProps;
  classifiedTime?: ReportClassifiedTime;
  planningAccuracy?: ReportPlanningAccuracy;
  periodCredit?: ReportPeriodCredit;
  focusPatterns?: ReportFocusPatterns;
  activityCalendar?: ReportActivityCalendar | null;
  plannedActual?: ReportPlannedActualDay[];
  comparison?: ReportPeriodComparison | null;
  habits?: ReportHabitAnalytics[];
  comparisonTimeZone?: string;
  onOpenActivityDay?: (date: string) => void;
  dailyCredits?: { date: string; credit?: ReportPeriodCredit }[];
  chartDays: ReportsChartDay[];
  productive: ReportsProductiveSummary;
  timeByList: ReportsListTime[];
  doneTasks: ReportsDoneTask[];
  listLabel: string;
  selectedListIds: string[];
  listOptions: ReportsListOption[];
  rangeLabel: string;
  calendarMonths: ReportsCalendarMonth[];
  listFilterOpen?: boolean;
  datePickerOpen?: boolean;
  tooltipDayId?: string | null;
  visibleSeries?: ReportsChartVisibility;
  punctuality: ReportsPunctuality;
  onBack?: () => void;
  onToggleListSelection?: (listId: string | null) => void;
  onToggleListFilter?: () => void;
  onToggleDatePicker?: () => void;
  onToggleChartSeries?: (series: ReportsChartSeries) => void;
  onSelectChartPreset?: (preset: ReportChartPreset) => void;
  onSelectDatePreset?: (preset: ReportDatePreset) => void;
  onSelectCalendarDay?: (dateKey: string) => void;
  onPreviousCalendarMonth?: () => void;
  onNextCalendarMonth?: () => void;
  onPreviousCalendarYear?: () => void;
  onNextCalendarYear?: () => void;
  onCancelDateRange?: () => void;
  onApplyDateRange?: () => void;
  onOpenSessions?: () => void;
  onExport?: () => void;
  sessionsDisabled?: boolean;
  exportDisabled?: boolean;
  exportPending?: boolean;
  interactionLocked?: boolean;
};

function chartStyle(day: ReportsChartDay, maximum: number): CSSProperties {
  const taskPercent = day.taskSeconds <= 0 ? 0 : Math.max(1.5, (day.taskSeconds / maximum) * 100);
  const breakPercent = day.breakSeconds <= 0 ? 0 : Math.max(1.5, (day.breakSeconds / maximum) * 100);
  const totalPercent = day.taskSeconds + day.breakSeconds <= 0
    ? 0 : Math.max(1.5, ((day.taskSeconds + day.breakSeconds) / maximum) * 100);
  return {
    "--report-task-height": `${taskPercent}%`,
    "--report-break-height": `${breakPercent}%`,
    "--report-total-height": `${totalPercent}%`,
  } as CSSProperties;
}

function ReportChart({
  days,
  tooltipDayId,
  visibleSeries,
  onToggleSeries,
  onSelectPreset,
}: {
  days: ReportsChartDay[];
  tooltipDayId?: string | null;
  visibleSeries: ReportsChartVisibility;
  onToggleSeries?: (series: ReportsChartSeries) => void;
  onSelectPreset?: (preset: ReportChartPreset) => void;
}) {
  const [hoveredDayId, setHoveredDayId] = useState<string | null>(null);
  const [focusedDayId, setFocusedDayId] = useState<string | null>(null);
  const activeTooltipDayId = tooltipDayId ?? hoveredDayId ?? focusedDayId;
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const maximum = Math.max(1, ...days.map((day) => day.taskSeconds + day.breakSeconds));

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tooltip = tooltipRef.current;
    const scroll = scrollRef.current;
    if (!anchor || !tooltip || !scroll) return;
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = scroll; node; node = node.parentElement) ancestors.push(node);
    const print = window.matchMedia("print");
    const place = () => {
      // Print/export CSS owns its hidden state. Do not turn that temporary
      // zero-sized box into a persistent inline display:none after export.
      if (document.documentElement.dataset.reportPdfExport === "true" || print.matches) return;
      tooltip.style.display = "grid";
      const origin = anchor.getBoundingClientRect();
      const scale = anchor.offsetWidth > 0 ? origin.width / anchor.offsetWidth : 1;
      if (!Number.isFinite(scale) || scale <= 0) {
        tooltip.style.display = "none";
        return;
      }
      const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      // A horizontally scrolling chart also clips vertically; Main's scroll
      // viewport can further trim it. Bound to every actual clipping ancestor.
      for (const node of ancestors) {
        const style = window.getComputedStyle(node);
        const box = node.getBoundingClientRect();
        const ratio = node.offsetWidth > 0 ? box.width / node.offsetWidth : 1;
        if (style.overflowX !== "visible") {
          clip.left = Math.max(clip.left, box.left + node.clientLeft * ratio);
          clip.right = Math.min(clip.right, box.left + (node.clientLeft + node.clientWidth) * ratio);
        }
        if (style.overflowY !== "visible") {
          clip.top = Math.max(clip.top, box.top + node.clientTop * ratio);
          clip.bottom = Math.min(clip.bottom, box.top + (node.clientTop + node.clientHeight) * ratio);
        }
      }
      tooltip.style.maxWidth = `${Math.max(0, (clip.right - clip.left) / scale - 8)}px`;
      const placement = placeReportChartTooltip(origin, clip, tooltip.offsetWidth * scale, tooltip.offsetHeight * scale, scale);
      tooltip.style.display = placement ? "grid" : "none";
      if (placement) {
        tooltip.style.left = `${placement.left}px`;
        tooltip.style.top = `${placement.top}px`;
        tooltip.style.maxWidth = `${placement.maxWidth}px`;
      }
    };
    place();
    const observer = new ResizeObserver(place);
    for (const node of [...ancestors, anchor, tooltip]) observer.observe(node);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    print.addEventListener("change", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      print.removeEventListener("change", place);
    };
  }, [activeTooltipDayId, days]);

  const printLabelIndices = reportChartPrintLabelIndices(days.length);
  return (
    <section className="reports-overview__chart-card" aria-labelledby="reports-productivity-title">
      <div className="reports-overview__section-heading">
        <div>
          <p className="reports-overview__section-kicker">Productivity</p>
          <h2 id="reports-productivity-title">Time by day</h2>
        </div>
        <span className="reports-overview__chart-options" data-report-chart-options="available">
          <Menu triggerLabel="Chart options" trigger={<ActionIcon name="more" />} align="end">
            <MenuItem onSelect={() => onSelectPreset?.("all")}>Show all series</MenuItem>
            <MenuItem onSelect={() => onSelectPreset?.("tasks")}>Tasks only</MenuItem>
            <MenuItem onSelect={() => onSelectPreset?.("breaks")}>Breaks only</MenuItem>
            <MenuItem onSelect={() => onSelectPreset?.("total")}>Total only</MenuItem>
          </Menu>
        </span>
      </div>

      <div
        ref={scrollRef}
        className="reports-overview__chart-scroll"
        role="region"
        aria-label="Daily Tasks, Breaks and Total session time"
        tabIndex={days.length > 14 ? 0 : undefined}
      >
      <div
        className="reports-overview__chart"
        style={{ "--report-chart-day-count": Math.max(1, days.length) } as CSSProperties}
        data-report-sparse-labels={days.length > 14 ? "true" : "false"}
      >
        {days.map((day, index) => {
          const total = day.taskSeconds + day.breakSeconds;
          const tooltipOpen = activeTooltipDayId === day.id;
          return (
            <div
              ref={tooltipOpen ? anchorRef : undefined}
              key={day.id}
              className="reports-overview__chart-day"
              style={chartStyle(day, maximum)}
              data-report-chart-day={day.id}
              data-report-chart-active={tooltipOpen ? "true" : "false"}
            >
              <button
                type="button"
                className="reports-overview__chart-hit"
                aria-label={`${day.label}: Tasks ${formatDuration(day.taskSeconds)}, Breaks ${formatDuration(day.breakSeconds)}, Total ${formatDuration(total)}`}
                aria-describedby={tooltipOpen ? `report-tooltip-${day.id}` : undefined}
                onMouseEnter={() => setHoveredDayId(day.id)}
                onMouseLeave={() => setHoveredDayId(null)}
                onFocus={() => {
                  setHoveredDayId(null);
                  setFocusedDayId(day.id);
                }}
                onBlur={() => setFocusedDayId(null)}
              >
                <span
                  className="reports-overview__chart-bars"
                  aria-hidden="true"
                  data-visible-series-count={Object.values(visibleSeries).filter(Boolean).length}
                >
                  {visibleSeries.tasks && day.taskSeconds > 0 ? <span className="reports-overview__chart-bar reports-overview__chart-bar--tasks" /> : null}
                  {visibleSeries.breaks && day.breakSeconds > 0 ? <span className="reports-overview__chart-bar reports-overview__chart-bar--breaks" /> : null}
                  {visibleSeries.total && total > 0 ? <span className="reports-overview__chart-bar reports-overview__chart-bar--total" /> : null}
                </span>
                <span className="reports-overview__chart-label" data-report-print-label={printLabelIndices.has(index) ? "true" : "false"}>
                  {days.length <= 14 || index % 7 === 0 || index === days.length - 1 ? day.label : ""}
                </span>
              </button>

              {tooltipOpen ? (
                <div
                  ref={tooltipRef}
                  id={`report-tooltip-${day.id}`}
                  className="reports-overview__chart-tooltip"
                  role="tooltip"
                  data-report-chart-tooltip="true"
                >
                  <strong>{day.label}</strong>
                  <span><i className="reports-overview__legend-dot reports-overview__legend-dot--tasks" />TASKS: {formatDuration(day.taskSeconds)}</span>
                  <span><i className="reports-overview__legend-dot reports-overview__legend-dot--breaks" />BREAKS: {formatDuration(day.breakSeconds)}</span>
                  <span><i className="reports-overview__legend-dot reports-overview__legend-dot--total" />TOTAL: {formatDuration(total)}</span>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      </div>

      <div className="reports-overview__legend" aria-label="Chart legend">
        {([
          ["tasks", "Tasks"],
          ["breaks", "Breaks"],
          ["total", "Total"],
        ] as const).map(([series, label]) => (
          <button
            type="button"
            key={series}
            aria-pressed={visibleSeries[series]}
            onClick={() => onToggleSeries?.(series)}
          >
            <i className={`reports-overview__legend-dot reports-overview__legend-dot--${series}`} />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

function DateRangePicker({
  months,
  onSelectPreset,
  onSelectDay,
  onPreviousMonth,
  onNextMonth,
  onPreviousYear,
  onNextYear,
  onCancel,
  onApply,
  returnFocusTarget,
}: {
  months: ReportsCalendarMonth[];
  onSelectPreset?: (preset: ReportDatePreset) => void;
  onSelectDay?: (dateKey: string) => void;
  onPreviousMonth?: () => void;
  onNextMonth?: () => void;
  onPreviousYear?: () => void;
  onNextYear?: () => void;
  onCancel?: () => void;
  onApply?: () => void;
  returnFocusTarget?: HTMLElement | null;
}) {
  const firstPresetRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    firstPresetRef.current?.focus({ preventScroll: true });
    return () => {
      if (returnFocusTarget?.isConnected) returnFocusTarget.focus({ preventScroll: true });
    };
  }, [returnFocusTarget]);

  function handleDatePickerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onCancel?.();
  }

  return (
    <div
      className="reports-overview__date-popover"
      role="dialog"
      aria-label="Choose report date range"
      data-report-date-picker="true"
      onKeyDown={handleDatePickerKeyDown}
    >
      <div className="reports-overview__date-presets" aria-label="Date presets">
        {(["Today", "Yesterday", "This week", "Last 30 days", "Last 60 days", "Last 90 days"] as ReportDatePreset[]).map((preset, index) => (
          <button type="button" key={preset} ref={index === 0 ? firstPresetRef : undefined}
            onClick={() => onSelectPreset?.(preset)}>{preset}</button>
        ))}
      </div>

      <div className="reports-overview__calendars">
        {months.slice(0, 2).map((month) => (
          <section className="reports-overview__calendar" key={month.label} aria-label={month.label}>
            <header>
              <button type="button" aria-label={`Previous year from ${month.label}`} onClick={onPreviousYear} disabled={!onPreviousYear}><ActionIcon name="chevrons-left" /></button>
              <button type="button" aria-label={`Previous month from ${month.label}`} onClick={onPreviousMonth}><ActionIcon name="chevron-left" /></button>
              <strong>{month.label}</strong>
              <button type="button" aria-label={`Next month from ${month.label}`} onClick={onNextMonth}><ActionIcon name="chevron-right" /></button>
              <button type="button" aria-label={`Next year from ${month.label}`} onClick={onNextYear} disabled={!onNextYear}><ActionIcon name="chevrons-right" /></button>
            </header>
            <div className="reports-overview__weekdays" aria-hidden="true">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day}>{day}</span>)}
            </div>
            <div className="reports-overview__calendar-days">
              {month.weeks.flat().map((day) => (
                <button
                  type="button"
                  key={day.key}
                  className={[
                    day.muted ? "is-muted" : "",
                    day.selected ? "is-selected" : "",
                    day.edge ? `is-${day.edge}` : "",
                  ].filter(Boolean).join(" ")}
                  aria-pressed={day.selected || undefined}
                  onClick={() => {
                    if (day.dateKey) onSelectDay?.(day.dateKey);
                  }}
                >
                  {day.label}
                </button>
              ))}
            </div>
          </section>
        ))}

        <footer className="reports-overview__date-actions">
          <button type="button" className="reports-overview__date-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" className="reports-overview__date-apply" onClick={onApply}>Apply</button>
        </footer>
      </div>
    </div>
  );
}

function PlanningAccuracyPanel({ accuracy }: { accuracy: ReportPlanningAccuracy }) {
  const sample = Number(accuracy.eligibleCount);
  const groups = [
    { key: "early", label: "Under estimate", count: accuracy.earlyCount, range: "Less than −10%" },
    { key: "within", label: "Within estimate", count: accuracy.withinCount, range: "−10% to +10%" },
    { key: "late", label: "Over estimate", count: accuracy.lateCount, range: "More than +10%" },
  ];
  const percent = (count: string) => sample > 0 ? Number(count) / sample * 100 : 0;
  return (
    <section className="reports-overview__panel reports-overview__accuracy" aria-labelledby="reports-accuracy-title"
      data-report-planning-accuracy="true">
      <div className="reports-overview__panel-heading">
        <h2 id="reports-accuracy-title">Planning Accuracy</h2>
      </div>
      <p className="reports-overview__accuracy-note">
        Original estimate versus total time taken for tasks completed in the selected period.
      </p>
      {sample > 0 ? (
        <>
          <div className="reports-overview__accuracy-bar" aria-hidden="true">
            {groups.map((group) => (
              <i key={group.key} className={`is-${group.key}`} style={{ width: `${percent(group.count)}%` }} />
            ))}
          </div>
          <div className="reports-overview__accuracy-groups">
            {groups.map((group) => (
              <div key={group.key} data-report-accuracy-group={group.key}>
                <span><i className={`is-${group.key}`} aria-hidden="true" />{group.label}</span>
                <strong>{group.count} ({percent(group.count).toFixed(1)}%)</strong>
                <small>{group.range}</small>
              </div>
            ))}
          </div>
        </>
      ) : <p className="reports-overview__empty">No completed tasks with a known positive original estimate.</p>}
      <p className="reports-overview__accuracy-note" data-report-accuracy-sample="true">
        Sample: {accuracy.eligibleCount} eligible · {accuracy.excludedCount} excluded (missing or unknown original estimate)
      </p>
    </section>
  );
}

export function ReportsOverviewView({
  metrics,
  classification,
  classifiedTime,
  planningAccuracy,
  periodCredit,
  focusPatterns,
  activityCalendar,
  plannedActual,
  comparison,
  habits,
  comparisonTimeZone,
  onOpenActivityDay,
  dailyCredits,
  chartDays,
  productive,
  timeByList,
  doneTasks,
  listLabel,
  selectedListIds,
  listOptions,
  rangeLabel,
  calendarMonths,
  listFilterOpen = false,
  datePickerOpen = false,
  tooltipDayId = null,
  visibleSeries = { tasks: true, breaks: true, total: true },
  punctuality,
  onBack,
  onToggleListSelection,
  onToggleListFilter,
  onToggleDatePicker,
  onToggleChartSeries,
  onSelectChartPreset,
  onSelectDatePreset,
  onSelectCalendarDay,
  onPreviousCalendarMonth,
  onNextCalendarMonth,
  onPreviousCalendarYear,
  onNextCalendarYear,
  onCancelDateRange,
  onApplyDateRange,
  onOpenSessions,
  onExport,
  sessionsDisabled = false,
  exportDisabled = false,
  exportPending = false,
  interactionLocked = false,
}: ReportsOverviewViewProps) {
  const totalListSeconds = timeByList.reduce((total, item) => total + Math.max(0, item.seconds), 0);
  const rangeTriggerRef = useRef<HTMLButtonElement>(null);
  const listTriggerRef = useRef<HTMLButtonElement>(null);
  const firstListOptionRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (listFilterOpen && onToggleListFilter) firstListOptionRef.current?.focus({ preventScroll: true });
  }, [listFilterOpen]);

  const closeListFilterOnEscape = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !listFilterOpen) return;
    event.preventDefault();
    event.stopPropagation();
    onToggleListFilter?.();
    listTriggerRef.current?.focus({ preventScroll: true });
  };

  let listCursor = 0;
  const listSegments = timeByList.map((item) => {
    const start = totalListSeconds > 0 ? (listCursor / totalListSeconds) * 100 : 0;
    listCursor += Math.max(0, item.seconds);
    const end = totalListSeconds > 0 ? (listCursor / totalListSeconds) * 100 : start;
    return `${item.color ?? "var(--color-accent-solid)"} ${start}% ${end}%`;
  });
  const listDonutStyle = {
    "--report-list-donut": listSegments.length
      ? `conic-gradient(${listSegments.join(", ")})`
      : "conic-gradient(var(--color-surface-interactive) 0 100%)",
  } as CSSProperties;

  const doneGroups = Array.from(
    doneTasks.reduce((groups, task) => {
      const existing = groups.get(task.completionLabel);
      if (existing) existing.push(task);
      else groups.set(task.completionLabel, [task]);
      return groups;
    }, new Map<string, ReportsDoneTask[]>()),
  );

  return (
    <section
      className="reports-overview"
      data-reports-overview="true"
      aria-labelledby="reports-overview-title"
      aria-busy={interactionLocked || undefined}
      inert={interactionLocked ? true : undefined}
    >
      <header className="reports-overview__header">
        <div className="reports-overview__title-row">
          <button type="button" className="reports-overview__back" onClick={onBack}><ActionIcon name="arrow-left" /> Back</button>
          <h1 id="reports-overview-title">Reports</h1>
        </div>
        <button
          type="button"
          className="reports-overview__export"
          onClick={onExport}
          disabled={exportDisabled}
          aria-busy={exportPending || undefined}
          title={exportPending ? "Exporting the current Overview to PDF…" : undefined}
        >
          {exportPending ? "Exporting…" : <><ActionIcon name="download" /> Export PDF</>}
        </button>
      </header>

      <div className="reports-overview__tabs" role="tablist" aria-label="Reports">
        <button type="button" role="tab" aria-selected="true">Overview</button>
        <button
          type="button"
          role="tab"
          aria-selected="false"
          disabled={sessionsDisabled}
          onClick={onOpenSessions}
          title={sessionsDisabled ? "Sessions UI is implemented in the next Reports slice." : undefined}
        >
          Sessions <span>Beta</span>
        </button>
      </div>

      <div className="reports-overview__filters">
        <div className="reports-overview__filter-anchor">
          <button
            type="button"
            className="reports-overview__filter-button"
            aria-haspopup="listbox"
            aria-expanded={listFilterOpen}
            onClick={onToggleListFilter}
            data-report-list-filter="true"
            ref={listTriggerRef}
            aria-controls={listFilterOpen ? "reports-overview-list-menu" : undefined}
            onKeyDown={closeListFilterOnEscape}
          >
            <ReportListBadges options={listOptions} selectedListIds={selectedListIds} />
            {listLabel}
            <ActionIcon name={listFilterOpen ? "chevron-up" : "chevron-down"} />
          </button>
          {listFilterOpen ? (
            <div
              className="reports-overview__list-menu"
              role="listbox"
              aria-multiselectable="true"
              aria-label="Filter reports by list"
              data-report-list-menu="true"
              id="reports-overview-list-menu"
              onKeyDown={closeListFilterOnEscape}
            >
              {listOptions.map((option) => {
                const selected = option.id === null
                  ? selectedListIds.length === 0
                  : selectedListIds.includes(option.id);
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    key={option.id ?? "all"}
                    ref={option.id === null ? firstListOptionRef : undefined}
                    onClick={() => onToggleListSelection?.(option.id)}
                  >
                    <span className="reports-overview__list-check">{selected ? <ActionIcon name="check" /> : null}</span>
                    <ReportListBadges options={option.id === null ? listOptions : [option]} selectedListIds={[]} />
                    {option.title}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="reports-overview__date-anchor">
          <button
            type="button"
            className="reports-overview__range-button"
            ref={rangeTriggerRef}
            aria-haspopup="dialog"
            aria-expanded={datePickerOpen}
            onClick={onToggleDatePicker}
            data-report-date-range="true"
          >
            <ActionIcon name="calendar" />
            {rangeLabel}
          </button>
          {datePickerOpen ? (
            <DateRangePicker
              months={calendarMonths}
              onSelectPreset={onSelectDatePreset}
              onSelectDay={onSelectCalendarDay}
              onPreviousMonth={onPreviousCalendarMonth}
              onNextMonth={onNextCalendarMonth}
              onPreviousYear={onPreviousCalendarYear}
              onNextYear={onNextCalendarYear}
              onCancel={onCancelDateRange}
              onApply={onApplyDateRange}
              returnFocusTarget={rangeTriggerRef.current}
            />
          ) : null}
        </div>
      </div>

      {classification ? <ClassificationControls {...classification} /> : null}
      <div className="reports-overview__metrics" data-report-summary-metrics="true">
        {metrics.slice(0, 4).map((metric) => (
          <article className="reports-overview__metric" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            {metric.detail ? <small>{metric.detail}</small> : null}
          </article>
        ))}
      </div>

      {comparison ? <PeriodComparisonPanel comparison={comparison} timeZone={comparisonTimeZone ?? "UTC"} /> : null}
      {periodCredit ? <ReportPeriodBreakdown credit={periodCredit} dailyCredits={dailyCredits} /> : null}

      <ReportChart
        days={chartDays}
        tooltipDayId={tooltipDayId}
        visibleSeries={visibleSeries}
        onToggleSeries={onToggleChartSeries}
        onSelectPreset={onSelectChartPreset}
      />

      {activityCalendar ? <ActivityCalendarPanel calendar={activityCalendar} onOpenDay={onOpenActivityDay} /> : null}

      <div className="reports-overview__productive-grid" data-report-productive-cards="true">
        {[
          ["Most Productive hour", productive.hour],
          ["Most Productive day", productive.day],
          ["Most Productive month", productive.month],
        ].map(([label, value]) => (
          <article key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>

      {focusPatterns ? <FocusPatternsPanel patterns={focusPatterns} /> : null}
      {planningAccuracy ? <PlanningAccuracyPanel accuracy={planningAccuracy} /> : null}
      {plannedActual ? <PlannedActualPanel days={plannedActual} /> : null}
      {habits ? <HabitReportsPanel habits={habits} /> : null}
      {classifiedTime ? <ClassifiedTimePanel time={classifiedTime} /> : null}

      <div className="reports-overview__lower-grid" data-report-lower-panels="true">
        <section className="reports-overview__panel" aria-labelledby="reports-time-by-list-title">
          <div className="reports-overview__panel-heading reports-overview__panel-heading--time-list">
            <h2 id="reports-time-by-list-title">Time By List</h2>
            <span>Total Time: <strong>{formatDuration(totalListSeconds)}</strong></span>
          </div>
          {timeByList.length ? (
            <div className="reports-overview__list-time" data-report-list-donut="true">
              <div className="reports-overview__list-donut" style={listDonutStyle} aria-hidden="true">
                <span>{formatDuration(totalListSeconds)}</span>
              </div>
              <div className="reports-overview__list-time-legend">
                {timeByList.map((item) => {
                  const percent = totalListSeconds > 0 ? (item.seconds / totalListSeconds) * 100 : 0;
                  return (
                    <div className="reports-overview__list-time-row" key={item.id}>
                      <span className="reports-overview__list-time-name">
                        <i style={{ backgroundColor: item.color ?? "var(--color-accent-solid)" }} aria-hidden="true" />
                        {item.title}
                      </span>
                      <strong>{formatDuration(item.seconds)}</strong>
                      <span>{Math.round(percent)}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="reports-overview__empty">No report on the selected date range</p>
          )}
        </section>

        <section className="reports-overview__panel" aria-labelledby="reports-done-title">
          <div className="reports-overview__panel-heading reports-overview__panel-heading--done">
            <h2 id="reports-done-title">Done Tasks</h2>
            <div className="reports-overview__punctuality" aria-label="Completion punctuality">
              <span className="is-early">● Early {punctuality.earlyPercent.toFixed(2)}%</span>
              <span className="is-late">● Late {punctuality.latePercent.toFixed(2)}%</span>
            </div>
          </div>
          <div className="reports-overview__punctuality-bar" aria-hidden="true">
            <i className="is-early" style={{ width: `${Math.max(0, Math.min(100, punctuality.earlyPercent))}%` }} />
            <i className="is-late" style={{ width: `${Math.max(0, Math.min(100, punctuality.latePercent))}%` }} />
          </div>
          {doneTasks.length ? (
            <div className="reports-overview__done-list" role="region" aria-label="Done Tasks" tabIndex={0}>
              {doneGroups.map(([completionLabel, tasks]) => (
                <section className="reports-overview__done-group" key={completionLabel} data-report-done-group="true">
                  <header>
                    <strong>{completionLabel}</strong>
                    <span>{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>
                  </header>
                  {tasks.map((task) => (
                    <article className="reports-overview__done-row" key={task.id}>
                      <div className="reports-overview__done-copy">
                        <strong>{task.title}</strong>
                        <span className="reports-overview__done-list-label">
                          <i className="reports-overview__done-list-badge" aria-hidden="true"
                            style={task.listColor ? {
                              "--reports-done-list-color": task.listColor,
                            } as CSSProperties : undefined} />
                          {task.listTitle}
                        </span>
                      </div>
                      <div className="reports-overview__done-metrics">
                        <span className={`reports-overview__done-status is-${task.punctuality}`}>
                          {task.punctuality === "none" ? "No Est" : task.varianceLabel}
                        </span>
                        <span>Time Taken {task.timeTakenLabel}</span>
                      </div>
                    </article>
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <p className="reports-overview__empty">No completed tasks in this range</p>
          )}
        </section>
      </div>
    </section>
  );
}
