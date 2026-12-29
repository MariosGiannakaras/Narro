import { useEffect, useState } from "react";
import { ReportsOverview } from "./ReportsOverview";
import { ReportsSessions } from "./ReportsSessions";
import type { ReportDateRange } from "./reportOverviewPresentation";
import type { ReportsChartVisibility } from "./ReportsOverviewView";

// Share applied choices across tabs. Draft dates, open menus and mutations
// belong only to the mounted tab and cannot leak into a different request.
function useReportFilters() {
  const [selectedListIds, setSelectedListIds] = useState<string[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [appliedRange, setAppliedRange] = useState<ReportDateRange | null>(null);
  const [showBreakSessions, setShowBreakSessions] = useState(true);
  const [visibleSeries, setVisibleSeries] = useState<ReportsChartVisibility>({
    tasks: true, breaks: true, total: true,
  });
  return { selectedListIds, setSelectedListIds, selectedTagIds, setSelectedTagIds, selectedFolderIds, setSelectedFolderIds, appliedRange, setAppliedRange,
    showBreakSessions, setShowBreakSessions, visibleSeries, setVisibleSeries };
}

export type ReportFilters = ReturnType<typeof useReportFilters>;

type ReportsWorkspaceProps = {
  onBack?: () => void;
  historyRequest?: { taskId: string; sequence: number } | null;
  onHistoryRequestConsumed?: () => void;
};

export function ReportsWorkspace({ onBack, historyRequest, onHistoryRequestConsumed }: ReportsWorkspaceProps) {
  const [tab, setTab] = useState<"overview" | "sessions">(historyRequest ? "sessions" : "overview");
  const filters = useReportFilters();
  // Calendar drill-down owns a temporary Sessions date scope. Other filters
  // are shared; returning to Overview restores its original applied period.
  const [drillRange, setDrillRange] = useState<ReportDateRange | null>(null);
  useEffect(() => { if (historyRequest) { setDrillRange(null); setTab("sessions"); } }, [historyRequest]);
  const sessionsFilters = drillRange === null ? filters : {
    ...filters, appliedRange: drillRange, setAppliedRange: setDrillRange,
  };
  return tab === "sessions" ? (
    <ReportsSessions filters={sessionsFilters} onBack={onBack} onOpenOverview={() => {
      setDrillRange(null);
      setTab("overview");
    }}
      historyRequest={historyRequest} onHistoryRequestConsumed={onHistoryRequestConsumed} />
  ) : (
    <ReportsOverview filters={filters} onBack={onBack} onOpenSessions={() => {
      setDrillRange(null);
      setTab("sessions");
    }} onOpenActivityDay={date => {
      setDrillRange({ startDateKey: date, endDateKey: date });
      setTab("sessions");
    }} />
  );
}
