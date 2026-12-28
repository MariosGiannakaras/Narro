import { useState } from "react";
import { ReportsOverview } from "./ReportsOverview";
import { ReportsSessions } from "./ReportsSessions";
import type { ReportDateRange } from "./reportOverviewPresentation";
import type { ReportsChartVisibility } from "./ReportsOverviewView";

// Share applied choices across tabs. Draft dates, open menus and mutations
// belong only to the mounted tab and cannot leak into a different request.
function useReportFilters() {
  const [selectedListIds, setSelectedListIds] = useState<string[]>([]);
  const [appliedRange, setAppliedRange] = useState<ReportDateRange | null>(null);
  const [showBreakSessions, setShowBreakSessions] = useState(true);
  const [visibleSeries, setVisibleSeries] = useState<ReportsChartVisibility>({
    tasks: true, breaks: true, total: true,
  });
  return { selectedListIds, setSelectedListIds, appliedRange, setAppliedRange,
    showBreakSessions, setShowBreakSessions, visibleSeries, setVisibleSeries };
}

export type ReportFilters = ReturnType<typeof useReportFilters>;

type ReportsWorkspaceProps = {
  onBack?: () => void;
};

export function ReportsWorkspace({ onBack }: ReportsWorkspaceProps) {
  const [tab, setTab] = useState<"overview" | "sessions">("overview");

  const filters = useReportFilters();
  return tab === "sessions" ? (
    <ReportsSessions filters={filters} onBack={onBack} onOpenOverview={() => setTab("overview")} />
  ) : (
    <ReportsOverview filters={filters} onBack={onBack} onOpenSessions={() => setTab("sessions")} />
  );
}
