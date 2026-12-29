import { listenForBoardInvalidation } from "./boardInvalidation";
import { ActionIcon } from "./ActionIcon";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { formatInvokeError } from "./diagnosticApi";
import type { HomeSnapshot } from "./HomeDashboard";
import {
  exportReportOverviewPdf,
  getReportOverview,
  type ReportOverview,
} from "./reportsApi";
import {
  ReportsOverviewView,
  type ReportsChartSeries,
  type ReportsDoneTask,
  type ReportsListOption,
  type ReportsListTime,
  type ReportsMetric,
} from "./ReportsOverviewView";
import { reportChartSeriesPreset, type ReportChartPreset } from "./reportChartSeriesPreset";
import {
  addReportMonths,
  buildReportCalendarMonths,
  defaultReportDateRange,
  formatProductiveHour,
  formatProductiveMonth,
  formatProductiveWeekday,
  formatReportCompletionDate,
  formatReportDayLabel,
  formatReportDuration,
  formatSignedReportDuration,
  formatReportRangeLabel,
  normalizeReportDateRange,
  reportDateKeyInTimeZone,
  reportMonthStart,
  reportPresetRange,
  reportRangeRequestBounds,
  reportSecondsNumber,
  type ReportDatePreset,
  type ReportDateRange,
} from "./reportOverviewPresentation";
import { usePreferenceSettingsProjection } from "./usePreferenceSettingsProjection";
import { reportListAccent } from "./reportListAccent";
import { orderReportDoneTasks } from "./reportDoneOrdering";
import type { ReportFilters } from "./ReportsWorkspace";

type ReportsOverviewProps = {
  filters: ReportFilters;
  onBack?: () => void;
  onOpenSessions?: () => void;
  onOpenActivityDay?: (date: string) => void;
};

type DraftRangeState = {
  range: ReportDateRange;
  waitingForEnd: boolean;
};

function resolvedLocale(): string {
  return globalThis.navigator?.language || "en-US";
}

function resolvedSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function waitForReportPrintLayout(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function buildMetrics(overview: ReportOverview): ReportsMetric[] {
  const workDays = overview.summary.totalWorkDays;
  return [
    {
      label: "Total work days",
      value: workDays,
      detail: `${workDays} active ${workDays === "1" ? "day" : "days"}`,
    },
    {
      label: "Total tasks done",
      value: overview.summary.totalTasksDone,
      detail: overview.summary.averageTasksPerWorkDay === null
        ? null
        : `${overview.summary.averageTasksPerWorkDay.toFixed(1)} avg / active day`,
    },
    {
      label: "Total time worked",
      value: overview.periodCredit ? formatSignedReportDuration(overview.periodCredit.correctedWorkSeconds) : formatReportDuration(overview.summary.totalTimeSeconds),
      detail: overview.summary.averageTimePerWorkDaySeconds === null
        ? null
        : `${formatReportDuration(overview.summary.averageTimePerWorkDaySeconds)} recorded avg / active day`,
    },
    {
      label: "Avg. Time per task",
      value: formatReportDuration(overview.summary.averageTimePerTaskSeconds),
      detail: "recorded time; includes partial tasks",
    },
  ];
}

function doneTaskPresentation(
  overview: ReportOverview,
  locale: string,
  timeZone: string,
  listColors: ReadonlyMap<string, string | null>,
): ReportsDoneTask[] {
  return orderReportDoneTasks(overview.doneTasks).map(({ task, timing }) => {
    const punctuality = timing?.kind === "early"
      ? "early"
      : timing?.kind === "late"
        ? "late"
        : timing?.kind === "on_time"
          ? "on_time"
          : "none";
    return {
      id: task.taskId,
      title: task.taskTitle,
      listTitle: task.listTitle,
      listColor: reportListAccent(task.listId, listColors),
      completionLabel: Number.isFinite(Date.parse(task.completedAt))
        ? formatReportCompletionDate(task.completedAt, locale, timeZone)
        : "Completion date unavailable",
      timeTakenLabel: formatReportDuration(task.timeTakenSeconds),
      punctuality,
      varianceLabel: timing === null
        ? null
        : timing.kind === "on_time"
          ? "On time"
          : `${formatReportDuration(timing.differenceSeconds)} ${timing.kind}`,
    };
  });
}

export function ReportsOverview({ filters, onBack, onOpenSessions, onOpenActivityDay }: ReportsOverviewProps) {
  const locale = resolvedLocale();
  const preferences = usePreferenceSettingsProjection();
  const [home, setHome] = useState<HomeSnapshot | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [homeReadAttempt, setHomeReadAttempt] = useState(0);
  const [overview, setOverview] = useState<ReportOverview | null>(null);
  const [overviewRequestKey, setOverviewRequestKey] = useState<string | null>(null);
  const [reportPending, setReportPending] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportErrorKey, setReportErrorKey] = useState<string | null>(null);
  const [reportReadAttempt, setReportReadAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenForBoardInvalidation(() => setReportReadAttempt(n => n + 1))
      .then(unlisten => { if (disposed) unlisten(); else stop = unlisten; })
      .catch(() => {});
    return () => { disposed = true; stop?.(); };
  }, []);
  const [exportPending, setExportPending] = useState(false);
  const [exportTimeZone, setExportTimeZone] = useState<string | null>(null);
  // A single Export can create a distinct PDF and temporarily lock body interaction.
  const exportInFlightRef = useRef(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { selectedListIds, setSelectedListIds, selectedTagIds, setSelectedTagIds, selectedFolderIds, setSelectedFolderIds, appliedRange, setAppliedRange,
    visibleSeries, setVisibleSeries } = filters;
  const [draftRange, setDraftRange] = useState<DraftRangeState | null>(null);
  const [calendarAnchor, setCalendarAnchor] = useState(() => appliedRange ? reportMonthStart(appliedRange.startDateKey) : null);
  const [listFilterOpen, setListFilterOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);

  const timeZone = exportTimeZone ?? (preferences.snapshot?.general.timezone || resolvedSystemTimeZone());
  const preferenceError = exportTimeZone === null ? preferences.error : null;
  const preferenceReady = exportTimeZone !== null || preferences.settled;
  const reportRequest = useMemo(() => {
    if (!appliedRange || !preferenceReady || preferenceError) return null;
    const bounds = reportRangeRequestBounds(appliedRange, timeZone);
    return {
      ...bounds,
      listIds: [...selectedListIds].sort(),
      ...(selectedTagIds?.length ? { tagIds: [...selectedTagIds].sort() } : {}),
      ...(selectedFolderIds?.length ? { folderIds: [...selectedFolderIds].sort() } : {}),
      displayTimezone: timeZone,
    };
  }, [appliedRange, preferenceError, preferenceReady, selectedListIds, selectedTagIds, selectedFolderIds, timeZone]);
  const reportRequestKey = useMemo(
    () => reportRequest === null ? null : JSON.stringify(reportRequest),
    [reportRequest],
  );
  // A newly selected filter/date/timezone must never label previous metrics.
  // Retain same-key results during refresh, but do not expose another key.
  const overviewForCurrentRequest = reportRequestKey !== null
    && overviewRequestKey === reportRequestKey ? overview : null;
  const overviewCurrent = overviewForCurrentRequest !== null && !reportPending;
  const currentReportError = reportRequestKey !== null && reportErrorKey === reportRequestKey ? reportError : null;

  useEffect(() => {
    let disposed = false;
    void invoke<HomeSnapshot>("get_home_snapshot")
      .then((payload) => {
        if (disposed) return;
        setHome(payload);
        setHomeError(null);
      })
      .catch((failure: unknown) => {
        if (!disposed) setHomeError(formatInvokeError(failure));
      });
    return () => {
      disposed = true;
    };
  }, [homeReadAttempt]);

  useEffect(() => {
    if (!preferenceReady || preferenceError || appliedRange !== null) return;
    const todayKey = reportDateKeyInTimeZone(new Date(), timeZone);
    const initial = defaultReportDateRange(todayKey);
    setAppliedRange(initial);
    setDraftRange({ range: initial, waitingForEnd: false });
    setCalendarAnchor(reportMonthStart(initial.startDateKey));
  }, [appliedRange, setAppliedRange, preferenceError, preferenceReady, timeZone]);

  useEffect(() => {
    if (reportRequest === null || reportRequestKey === null) return;
    let disposed = false;
    setReportPending(true);
    void getReportOverview(reportRequest)
      .then((payload) => {
        if (disposed) return;
        setOverview(payload);
        setOverviewRequestKey(reportRequestKey);
        setReportErrorKey(null);
        setReportError(null);
      })
      .catch((failure: unknown) => {
        if (disposed) return;
        setOverviewRequestKey(null);
        setReportErrorKey(reportRequestKey);
        setReportError(formatInvokeError(failure));
      })
      .finally(() => {
        if (!disposed) setReportPending(false);
      });
    return () => {
      disposed = true;
    };
  }, [reportRequest, reportRequestKey, reportReadAttempt]);

  const listOptions = useMemo<ReportsListOption[]>(() => [
    { id: null, title: "All Lists", color: null },
    ...(home?.lists.map((list) => ({
      id: list.id,
      title: list.title,
      color: list.color,
    })) ?? []),
  ], [home]);

  const listLabel = selectedListIds.length === 0
    ? "All Lists"
    : selectedListIds.length === 1
      ? listOptions.find((option) => option.id === selectedListIds[0])?.title ?? "Selected list"
      : `Selected ${selectedListIds.length} lists`;

  const selectedCalendarRange = draftRange?.range ?? appliedRange;
  const calendarMonths = useMemo(
    () => selectedCalendarRange && calendarAnchor
      ? buildReportCalendarMonths(calendarAnchor, selectedCalendarRange, locale)
      : [],
    [calendarAnchor, locale, selectedCalendarRange],
  );

  const toggleListSelection = (listId: string | null) => {
    if (listId === null) {
      setSelectedListIds([]);
      return;
    }
    setSelectedListIds((current) => current.includes(listId)
      ? current.filter((id) => id !== listId)
      : [...current, listId]);
  };

  const toggleListFilter = () => {
    // Only one Reports filter overlay owns input and focus at a time.
    if (!listFilterOpen) setDatePickerOpen(false);
    setListFilterOpen((open) => !open);
  };

  const toggleDatePicker = () => {
    if (!datePickerOpen) setListFilterOpen(false);
    setDatePickerOpen((open) => {
      const next = !open;
      if (next && appliedRange) {
        setDraftRange({ range: appliedRange, waitingForEnd: false });
        setCalendarAnchor(reportMonthStart(appliedRange.startDateKey));
      }
      return next;
    });
  };

  const selectDatePreset = (preset: ReportDatePreset) => {
    const todayKey = reportDateKeyInTimeZone(new Date(), timeZone);
    const range = reportPresetRange(preset, todayKey);
    setDraftRange({ range, waitingForEnd: false });
    setCalendarAnchor(reportMonthStart(range.startDateKey));
  };

  const selectCalendarDay = (dateKey: string) => {
    setDraftRange((current) => {
      if (!current || !current.waitingForEnd) {
        return {
          range: { startDateKey: dateKey, endDateKey: dateKey },
          waitingForEnd: true,
        };
      }
      return {
        range: normalizeReportDateRange(current.range.startDateKey, dateKey),
        waitingForEnd: false,
      };
    });
  };

  const cancelDateRange = () => {
    if (appliedRange) {
      setDraftRange({ range: appliedRange, waitingForEnd: false });
      setCalendarAnchor(reportMonthStart(appliedRange.startDateKey));
    }
    setDatePickerOpen(false);
  };

  const applyDateRange = () => {
    if (!draftRange) return;
    setAppliedRange(draftRange.range);
    setDatePickerOpen(false);
  };

  const toggleChartSeries = (series: ReportsChartSeries) => {
    setVisibleSeries((current) => {
      const visibleCount = Object.values(current).filter(Boolean).length;
      if (current[series] && visibleCount === 1) return current;
      return { ...current, [series]: !current[series] };
    });
  };

  const applyChartSeriesPreset = (preset: ReportChartPreset) => {
    setVisibleSeries(reportChartSeriesPreset(preset));
  };

  const exportOverviewPdf = async () => {
    if (reportRequest === null || !overviewCurrent || exportPending || exportInFlightRef.current) return;
    exportInFlightRef.current = true;

    setExportPending(true);
    setExportStatus(null);
    setExportError(null);
    setListFilterOpen(false);
    setDatePickerOpen(false);
    const bodyWasInert = document.body.inert;
    document.body.inert = true;
    document.documentElement.dataset.reportPdfExport = "true";

    try {
      // The native command prints this live WebView. Keep its report and the
      // filename bound to the same timezone while an external commit arrives.
      flushSync(() => setExportTimeZone(reportRequest.displayTimezone));
      await waitForReportPrintLayout();
      const result = await exportReportOverviewPdf({
        startAt: reportRequest.startAt,
        endAt: reportRequest.endAt,
        displayTimezone: reportRequest.displayTimezone,
      });
      setExportStatus(`Saved PDF to ${result.path}`);
    } catch (failure: unknown) {
      setExportError(formatInvokeError(failure));
    } finally {
      delete document.documentElement.dataset.reportPdfExport;
      document.body.inert = bodyWasInert;
      exportInFlightRef.current = false;
      setExportTimeZone(null);
      setExportPending(false);
    }
  };

  const blockingError = preferenceError || homeError || (overviewForCurrentRequest === null ? currentReportError : null);
  if (blockingError) {
    return (
      <section className="reports-overview reports-overview--state" data-reports-overview-state="error" role="alert">
        <h1>Reports</h1>
        <p>Reports could not be loaded from local data.</p>
        <code>{blockingError}</code>
        {(preferenceError || homeError || (overviewForCurrentRequest === null && currentReportError)) ? (
          <button type="button" className="motion-interactive" data-reports-overview-retry="true"
            onClick={() => {
              if (preferenceError) preferences.retry();
              if (homeError) {
                setHomeError(null);
                setHome(null);
                setHomeReadAttempt((attempt) => attempt + 1);
              }
              if (overviewForCurrentRequest === null && currentReportError) {
                setReportError(null);
                setReportPending(true);
                setReportReadAttempt((attempt) => attempt + 1);
              }
            }}>
            Retry loading reports
          </button>
        ) : null}
        <button type="button" className="motion-interactive" onClick={onBack}>Back</button>
      </section>
    );
  }

  if (!preferenceReady || home === null || appliedRange === null || overviewForCurrentRequest === null) {
    return (
      <section className="reports-overview" data-reports-overview-state="loading" aria-busy="true" aria-label="Loading local report history">
        <header className="reports-overview__header">
          <div className="reports-overview__title-row">
            <button type="button" className="reports-overview__back" onClick={onBack}><ActionIcon name="arrow-left" /> Back</button>
            <h1>Reports</h1>
          </div>
          <span className="reports-overview__pending-export" aria-hidden="true" />
        </header>
        <div className="reports-overview__pending" aria-hidden="true" inert>
          <div className="reports-overview__tabs" />
          <div className="reports-overview__filters">
            <span />
            <span />
          </div>
          <div className="reports-overview__metrics">
            {[0, 1, 2, 3].map((index) => <div key={index} className="reports-overview__metric" />)}
          </div>
          <div className="reports-overview__chart-card" />
        </div>
      </section>
    );
  }

  const listColors = new Map(home.lists.map((list) => [list.id, list.color]));
  const timeByList: ReportsListTime[] = overviewForCurrentRequest.timeByList.map((row) => ({
    id: row.listId,
    title: row.listTitle,
    color: listColors.get(row.listId) ?? null,
    seconds: reportSecondsNumber(row.workSeconds),
  }));

  return (
    <>
      {currentReportError ? (
        <p className="reports-overview__runtime-error" role="status">
          Latest report refresh failed: {currentReportError}
        </p>
      ) : null}
      {exportError ? (
        <p className="reports-overview__runtime-error" role="alert">
          PDF export failed: {exportError}
        </p>
      ) : exportStatus ? (
        <p className="reports-overview__export-status" role="status">
          {exportStatus}
        </p>
      ) : null}
      <ReportsOverviewView
        metrics={buildMetrics(overviewForCurrentRequest)}
        planningAccuracy={overviewForCurrentRequest.planningAccuracy}
        periodCredit={overviewForCurrentRequest.periodCredit}
        classification={overviewForCurrentRequest.classification ? { options: overviewForCurrentRequest.classification, tagIds: selectedTagIds ?? [], folderIds: selectedFolderIds ?? [], onTags: setSelectedTagIds, onFolders: setSelectedFolderIds } : undefined}
        classifiedTime={overviewForCurrentRequest.classifiedTime}
        focusPatterns={overviewForCurrentRequest.focusPatterns}
        activityCalendar={overviewForCurrentRequest.activityCalendar}
        plannedActual={overviewForCurrentRequest.plannedActual}
        comparison={overviewForCurrentRequest.comparison}
        habits={overviewForCurrentRequest.habits}
        comparisonTimeZone={timeZone}
        onOpenActivityDay={onOpenActivityDay}
        dailyCredits={overviewForCurrentRequest.dailySeries.map(day => ({ date: day.localDate, credit: day.periodCredit }))}
        chartDays={overviewForCurrentRequest.dailySeries.map((day) => ({
          id: day.localDate,
          label: formatReportDayLabel(day.localDate, locale),
          taskSeconds: reportSecondsNumber(day.taskSeconds),
          breakSeconds: reportSecondsNumber(day.breakSeconds),
        }))}
        productive={{
          hour: formatProductiveHour(overviewForCurrentRequest.productive.localHourStart, locale),
          day: formatProductiveWeekday(overviewForCurrentRequest.productive.weekdayFromMonday, locale),
          month: formatProductiveMonth(overviewForCurrentRequest.productive.monthKey, locale),
        }}
        timeByList={timeByList}
        doneTasks={doneTaskPresentation(overviewForCurrentRequest, locale, timeZone, listColors)}
        listLabel={listLabel}
        selectedListIds={selectedListIds}
        listOptions={listOptions}
        rangeLabel={formatReportRangeLabel(appliedRange, locale)}
        calendarMonths={calendarMonths}
        listFilterOpen={listFilterOpen}
        datePickerOpen={datePickerOpen}
        visibleSeries={visibleSeries}
        punctuality={{
          earlyPercent: overviewForCurrentRequest.punctuality.earlyPercent ?? 0,
          latePercent: overviewForCurrentRequest.punctuality.latePercent ?? 0,
        }}
        exportDisabled={exportPending || !overviewCurrent}
        exportPending={exportPending}
        interactionLocked={exportPending}
        sessionsDisabled={!onOpenSessions}
        onExport={() => void exportOverviewPdf()}
        onBack={onBack}
        onOpenSessions={onOpenSessions}
        onToggleListSelection={toggleListSelection}
        onToggleListFilter={toggleListFilter}
        onToggleDatePicker={toggleDatePicker}
        onToggleChartSeries={toggleChartSeries}
        onSelectChartPreset={applyChartSeriesPreset}
        onSelectDatePreset={selectDatePreset}
        onSelectCalendarDay={selectCalendarDay}
        onPreviousCalendarMonth={() => {
          setCalendarAnchor((current) => addReportMonths(current ?? reportMonthStart(appliedRange.startDateKey), -1));
        }}
        onNextCalendarMonth={() => {
          setCalendarAnchor((current) => addReportMonths(current ?? reportMonthStart(appliedRange.startDateKey), 1));
        }}
        onPreviousCalendarYear={() => {
          setCalendarAnchor((current) => addReportMonths(current ?? reportMonthStart(appliedRange.startDateKey), -12));
        }}
        onNextCalendarYear={() => {
          setCalendarAnchor((current) => addReportMonths(current ?? reportMonthStart(appliedRange.startDateKey), 12));
        }}
        onCancelDateRange={cancelDateRange}
        onApplyDateRange={applyDateRange}
      />
    </>
  );
}
