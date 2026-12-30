import narroLogoDark from "../assets/branding/narro-logo-horizontal-dark.svg";
import narroLogoLight from "../assets/branding/narro-logo-horizontal-light.svg";
import narroSymbol from "../assets/branding/narro-symbol.svg";
import { emitTo, listen } from "@tauri-apps/api/event";
import { TASK_HISTORY_REPORT_EVENT } from "./taskHistoryNavigation";
import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArchivePanel } from "./ArchivePanel";
import { ActionIcon, type ActionIconName } from "./ActionIcon";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";
import { restoreAvailableFocus } from "./focusReturn";
import { HomeDashboard, type HomeListCardSnapshot } from "./HomeDashboard";
import { ListBoard, type BoardTaskFocusRequest } from "./ListBoard";
import { MainTitleBar } from "./MainTitleBar";
import type { ListBoardRequestTarget } from "./listBoardApi";
import { ListEditorModal } from "./ListEditorModal";
import {
  createListFromEditor,
  duplicateListFromHome,
  type ListEditorRequest,
  updateListFromEditor,
} from "./listEditorApi";
import { archiveListFromSettings, undoListArchive } from "./listSettingsApi";
import { ReportsWorkspace } from "./ReportsWorkspace";
import { SearchPalette, type SearchPaletteMode } from "./SearchPalette";
import {
  FOCUS_IN_APP_SHORTCUT_EVENT,
  hasActiveModalShortcutBoundary,
  isEditableShortcutTarget,
  isFocusActionShortcut,
  resolveInAppShortcut,
} from "./inAppShortcuts";
import { ThemeSettingsPanel } from "./ThemeSettingsPanel";
import { snapshotTimerSession } from "./timerSessionApi";
import "./appShell.css";

export type AppDestination =
  | "home"
  | "reports"
  | "create-list"
  | "all-lists"
  | "archived-lists"
  | "search"
  | "settings";

type AppShellProps = {
  children?: ReactNode;
  fixtureMode?: boolean;
  homeContent?: ReactNode;
  fixtureSettingsContent?: (onRequestClose: () => void) => ReactNode;
};

type DestinationCopy = {
  eyebrow: string;
  title: string;
  description: string;
};

type ListEditorState =
  | { mode: "create"; anchor: HTMLElement | null }
  | { mode: "edit"; list: HomeListCardSnapshot; anchor: HTMLElement | null };

const destinationCopy: Record<AppDestination, DestinationCopy> = {
  home: {
    eyebrow: "Planning",
    title: "Home",
    description: "Your Lists and planning workspace.",
  },
  reports: {
    eyebrow: "History",
    title: "Reports",
    description: "Local productivity reports will use this destination without changing the shell geometry.",
  },
  "create-list": {
    eyebrow: "Lists",
    title: "Create a new list",
    description: "Create a local list without leaving the Home workspace.",
  },
  "all-lists": {
    eyebrow: "Lists",
    title: "All my lists",
    description: "Tasks from active local lists share one planning board without becoming a persisted synthetic list.",
  },
  "archived-lists": {
    eyebrow: "Archive",
    title: "Archived items",
    description: "Manage archived lists and review automatically archived done tasks.",
  },
  search: {
    eyebrow: "Find",
    title: "Search",
    description: "Search opens as a keyboard-first overlay rather than replacing the current workspace.",
  },
  settings: {
    eyebrow: "Preferences",
    title: "Settings",
    description: "Choose whether Narro follows Windows or uses an explicit light or dark appearance.",
  },
};

function NavButton({
  destination,
  activeDestination,
  label,
  onNavigate,
  className = "",
  icon,
  expanded,
}: {
  destination: AppDestination;
  activeDestination: AppDestination;
  label: string;
  onNavigate: (destination: AppDestination) => void;
  className?: string;
  icon?: ActionIconName;
  expanded?: boolean;
}) {
  const active = destination === activeDestination;

  return (
    <button
      type="button"
      className={`app-shell__nav-button ${className}`.trim()}
      aria-current={active ? "page" : undefined}
      aria-label={icon ? label : undefined}
      aria-expanded={expanded}
      aria-keyshortcuts={destination === "search" ? "Control+F" : undefined}
      title={icon ? (destination === "search" ? `${label} (Ctrl+F)` : label) : undefined}
      data-app-destination={destination}
      onClick={() => onNavigate(destination)}
    >
      {icon ? <ActionIcon name={icon} size={20} /> : label}
    </button>
  );
}

type ArchiveReceipt = { id: string; title: string; archivedAt: string };

export function AppShell({ children, fixtureMode = false, homeContent, fixtureSettingsContent }: AppShellProps) {
  const [activeDestination, setActiveDestination] = useState<AppDestination>("home");
  const [historyReportRequest, setHistoryReportRequest] = useState<{ taskId: string; sequence: number } | null>(null);
  const [boardFilters, setBoardFilters] = useState<import("./boardFilters").BoardFilters>({});
  const [boardTarget, setBoardTarget] = useState<ListBoardRequestTarget | null>(null);
  const [boardTaskFocus, setBoardTaskFocus] = useState<BoardTaskFocusRequest | null>(null);
  const [editorState, setEditorState] = useState<ListEditorState | null>(null);
  const [archiveReceipts, setArchiveReceipts] = useState<ArchiveReceipt[]>([]);
  useEffect(() => {
    if (!archiveReceipts.length) return;
    const expires = (item: ArchiveReceipt) => Date.parse(item.archivedAt) + 5000;
    const next = Math.min(...archiveReceipts.map(expires));
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setArchiveReceipts(items => items.filter(item => expires(item) > now));
    }, Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [archiveReceipts]);
  const [archivePendingId, setArchivePendingId] = useState<string | null>(null);
  const [duplicatePendingId, setDuplicatePendingId] = useState<string | null>(null);
  // React pending state becomes visible after render. One synchronous owner
  // excludes duplicate clicks and incompatible archive/duplicate writes immediately.
  const homeListMutationInFlightRef = useRef(false);
  const [homeMutationError, setHomeMutationError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const settingsOpenerRef = useRef<HTMLElement | null>(null);
  const restoreSettingsFocusRef = useRef(false);
  useLayoutEffect(() => {
    if (!preferencesOpen && restoreSettingsFocusRef.current) {
      restoreSettingsFocusRef.current = false;
      restoreAvailableFocus(settingsOpenerRef.current, document.querySelector<HTMLElement>('[data-app-destination="settings"]') ?? document.getElementById("main-content"));
      settingsOpenerRef.current = null;
    }
  }, [preferencesOpen]);
  const [searchMode, setSearchMode] = useState<SearchPaletteMode>("search");
  const [shortcutFeedback, setShortcutFeedback] = useState<string | null>(null);
  const [homeRefreshKey, setHomeRefreshKey] = useState(0);
  const copy = destinationCopy[activeDestination];
  const startupPending = useRef(!fixtureMode);
  const listWrite = useRef(Promise.resolve());
  const restoreInitialList = useCallback((listId?: string) => {
    if (!startupPending.current) return;
    startupPending.current = false;
    if (listId) {
      setBoardTarget({ kind: "list", id: listId });
      setActiveDestination("all-lists");
    }
  }, []);

  useEffect(() => {
    if (fixtureMode) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<{ taskId: string }>(TASK_HISTORY_REPORT_EVENT, event => {
      if (disposed || typeof event.payload?.taskId !== "string" || !event.payload.taskId) return;
      if (editorState || archivePendingId || duplicatePendingId || hasActiveModalShortcutBoundary() || document.querySelector("[data-list-editor-entity]")) {
        setShortcutFeedback("Finish the current operation before opening history in Reports.");
        return;
      }
      startupPending.current = false;
      setSearchOpen(false); setPreferencesOpen(false);
      setBoardTarget(null); setBoardTaskFocus(null);
      setHistoryReportRequest(previous => ({ taskId: event.payload.taskId, sequence: (previous?.sequence ?? 0) + 1 }));
      setActiveDestination("reports");
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; }).catch(() => {});
    return () => { disposed = true; stop?.(); };
  }, [fixtureMode, editorState, archivePendingId, duplicatePendingId]);

  useEffect(() => {
    // A slow first snapshot must never steal a user's navigation or editor.
    const cancel = () => { startupPending.current = false; };
    window.addEventListener("pointerdown", cancel, { capture: true, once: true });
    window.addEventListener("keydown", cancel, { capture: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("keydown", cancel, true);
    };
  }, []);

  useEffect(() => {
    if (fixtureMode) return;

    let disposed = false;
    let stopListening: (() => void) | undefined;
    void listenForBoardInvalidation(() => {
      if (!disposed) setHomeRefreshKey((value) => value + 1);
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stopListening = unlisten;
      })
      .catch(() => {
        // A live board owns its own refresh error. Home will reconcile on its
        // next local navigation/mutation if the cross-window listener fails.
      });

    return () => {
      disposed = true;
      stopListening?.();
    };
  }, [fixtureMode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = resolveInAppShortcut(event);
      if (!shortcut || event.defaultPrevented) return;
      if (editorState || archivePendingId || duplicatePendingId || hasActiveModalShortcutBoundary() || document.querySelector("[data-list-editor-entity]")) {
        // The modal owns recognized shortcuts, including WebView2's native Find default.
        event.preventDefault();
        return;
      }

      if (shortcut === "search" || shortcut === "create-task") {
        if (shortcut === "create-task" && isEditableShortcutTarget(event.target)) return;
        event.preventDefault();
        setShortcutFeedback(null);
        setSearchMode(shortcut === "create-task" ? "task-create" : "search");
        setBoardTaskFocus(null);
        setSearchOpen(true);
        setSearchFocusRequest((value) => value + 1);
        return;
      }

      if (!isFocusActionShortcut(shortcut) || isEditableShortcutTarget(event.target)) return;
      event.preventDefault();
      setShortcutFeedback(null);
      void snapshotTimerSession()
        .then((payload) => {
          if (hasActiveModalShortcutBoundary()) return;
          if (payload.runtime.timer.state === "idle" || payload.runtime.timer.task_id === null) {
            setShortcutFeedback("No active Focus task is available for this shortcut.");
            return;
          }
          return emitTo("focusSurface", FOCUS_IN_APP_SHORTCUT_EVENT, shortcut);
        })
        .catch((failure: unknown) => {
          setShortcutFeedback(`Focus shortcut could not be delivered. ${formatInvokeError(failure)}`);
        });
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorState, archivePendingId, duplicatePendingId]);

  useEffect(() => {
    if (!shortcutFeedback) return;
    const timeout = window.setTimeout(() => setShortcutFeedback(null), 3200);
    return () => window.clearTimeout(timeout);
  }, [shortcutFeedback]);

  function openCreateList() {
    if (homeListMutationInFlightRef.current) return;
    const active = document.activeElement;
    const anchor = active instanceof HTMLButtonElement && !active.closest('[role="dialog"], [data-search-palette]')
      ? active : document.querySelector<HTMLElement>('[data-app-destination="create-list"]');
    setSearchOpen(false);
    setEditorState({ mode: "create", anchor });
  }

  function openEditList(list: HomeListCardSnapshot) {
    setSearchOpen(false);
    if (homeListMutationInFlightRef.current) return;
    const anchor = document.querySelector<HTMLElement>(
      '[data-home-card="list"][data-list-id="' + CSS.escape(list.id) + '"] button[aria-haspopup="menu"]',
    );
    setEditorState({ mode: "edit", list, anchor });
  }

  async function archiveList(list: HomeListCardSnapshot) {
    if (archivePendingId || duplicatePendingId || homeListMutationInFlightRef.current) return;
    homeListMutationInFlightRef.current = true;
    setSearchOpen(false);
    setArchivePendingId(list.id);
    setHomeMutationError(null);
    try {
      const archivedAt = await archiveListFromSettings(list.id);
      setArchiveReceipts(items => [
        ...items.filter(item => item.id !== list.id),
        { id: list.id, title: list.title, archivedAt },
      ]);
      setHomeRefreshKey((value) => value + 1);
    } catch (failure) {
      setHomeMutationError(formatInvokeError(failure));
    } finally {
      homeListMutationInFlightRef.current = false;
      setArchivePendingId(null);
    }
  }

  async function undoArchive(receipt: ArchiveReceipt) {
    if (homeListMutationInFlightRef.current) return;
    homeListMutationInFlightRef.current = true;
    setArchivePendingId(receipt.id);
    try {
      await undoListArchive(receipt.id, receipt.archivedAt);
      setArchiveReceipts(items => items.filter(item => item !== receipt));
      setHomeRefreshKey((value) => value + 1);
    } catch (failure) {
      setShortcutFeedback(formatInvokeError(failure));
    } finally {
      homeListMutationInFlightRef.current = false;
      setArchivePendingId(null);
    }
  }

  async function duplicateList(list: HomeListCardSnapshot) {
    if (archivePendingId || duplicatePendingId || homeListMutationInFlightRef.current) return;
    homeListMutationInFlightRef.current = true;
    setSearchOpen(false);
    setDuplicatePendingId(list.id);
    setHomeMutationError(null);
    try {
      await duplicateListFromHome(list.id);
      setHomeRefreshKey((value) => value + 1);
    } catch (failure) {
      setHomeMutationError(formatInvokeError(failure));
    } finally {
      homeListMutationInFlightRef.current = false;
      setDuplicatePendingId(null);
    }
  }

  function openBoardTarget(target: ListBoardRequestTarget, taskId?: string) {
    startupPending.current = false;
    if (!fixtureMode && target.kind === "list") {
      // Serialize fast A -> B selections without delaying navigation.
      listWrite.current = listWrite.current
        .then(() => invoke<void>("remember_open_list", { listId: target.id }))
        .catch((failure: unknown) => setShortcutFeedback(`Could not remember this list. ${formatInvokeError(failure)}`));
    }
    setSearchOpen(false);
    setPreferencesOpen(false);
    setBoardTarget(target);
    setBoardTaskFocus(target.kind === "list" && taskId ? { listId: target.id, taskId } : null);
    setActiveDestination("all-lists");
  }

  function openAllListsBoard() {
    openBoardTarget({ kind: "all" });
  }

  function openListBoard(list: HomeListCardSnapshot) {
    openBoardTarget({ kind: "list", id: list.id });
  }

  function closePreferences() {
    restoreSettingsFocusRef.current = true;
    setPreferencesOpen(false);
  }

  function handleNavigate(destination: AppDestination) {
    startupPending.current = false;
    if (destination === "settings") {
      setSearchOpen(false);
      if (!preferencesOpen) settingsOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPreferencesOpen(true);
      return;
    }
    if (destination === "search") {
      setSearchMode("search");
      setBoardTaskFocus(null);
      setSearchOpen(true);
      setSearchFocusRequest((value) => value + 1);
      return;
    }
    setPreferencesOpen(false);
    if (destination === "create-list") {
      openCreateList();
      return;
    }
    if (destination === "all-lists") {
      openAllListsBoard();
      return;
    }
    setSearchOpen(false);
    setBoardTarget(null);
    setBoardTaskFocus(null);
    setActiveDestination(destination);
  }

  async function saveList(request: ListEditorRequest) {
    if (!editorState || homeListMutationInFlightRef.current) {
      throw new Error("Wait for the current list change to finish.");
    }
    homeListMutationInFlightRef.current = true;
    try {
      if (editorState.mode === "create") {
        await createListFromEditor(request);
      } else {
        await updateListFromEditor(editorState.list.id, request);
      }
    } catch (failure) {
      throw new Error(formatInvokeError(failure));
    } finally {
      homeListMutationInFlightRef.current = false;
    }

    setEditorState(null);
    setBoardTarget(null);
    setBoardTaskFocus(null);
    setActiveDestination("home");
    setHomeRefreshKey((value) => value + 1);
  }

  const runtimeHome = homeContent ?? (
    <HomeDashboard
      onInitialList={restoreInitialList}
      refreshKey={homeRefreshKey}
      actionError={homeMutationError}
      onOpenAllLists={openAllListsBoard}
      onCreateList={openCreateList}
      getListCardActions={(list) => ({
        onOpen: () => openListBoard(list),
        onEdit: () => openEditList(list),
        onDuplicate: archivePendingId || duplicatePendingId ? undefined : () => void duplicateList(list),
        onArchive: archivePendingId || duplicatePendingId ? undefined : () => void archiveList(list),
      })}
    />
  );

  return (
    <>
      <div
        className={`app-shell${fixtureMode ? " app-shell--fixture" : ""}`}
        data-app-shell="main"
        data-active-destination={activeDestination}
      >
        <MainTitleBar fixtureMode={fixtureMode} />
        <aside className="app-shell__sidebar" aria-label="List navigation">
          <div className="app-shell__brand" role="img" aria-label="Narro">
            <img className="app-shell__brand-logo app-shell__brand-logo--light" src={narroLogoLight} alt="" aria-hidden="true" />
            <img className="app-shell__brand-logo app-shell__brand-logo--dark" src={narroLogoDark} alt="" aria-hidden="true" />
            <img className="app-shell__brand-symbol" src={narroSymbol} alt="" aria-hidden="true" />
          </div>

          <nav className="app-shell__list-nav" aria-label="Lists">
            <NavButton
              destination="create-list"
              activeDestination={activeDestination}
              label="+ Create new list"
              onNavigate={handleNavigate}
              className="app-shell__nav-button--create"
            />
            <div className="app-shell__divider" aria-hidden="true" />
            <NavButton
              destination="all-lists"
              activeDestination={activeDestination}
              label="All my lists"
              onNavigate={handleNavigate}
            />
            <NavButton
              destination="archived-lists"
              activeDestination={activeDestination}
              label="Archived lists"
              onNavigate={handleNavigate}
            />
          </nav>
        </aside>

        <section className="app-shell__workspace">
          <header className="app-shell__topbar">
            <div className="app-shell__topbar-spacer" aria-hidden="true" />
            <div className="app-shell__utilities" aria-label="Utilities">
              <NavButton
                destination="search"
                activeDestination={activeDestination}
                label="Search"
                icon="search"
                expanded={searchOpen}
                onNavigate={handleNavigate}
                className="app-shell__utility-button"
              />
              <NavButton
                destination="settings"
                activeDestination={preferencesOpen ? "settings" : activeDestination}
                label="Settings"
                icon="settings"
                onNavigate={handleNavigate}
                className="app-shell__utility-button"
              />
            </div>
          </header>

          <main className="app-shell__content" id={preferencesOpen ? undefined : "main-content"} tabIndex={-1} hidden={preferencesOpen} inert={preferencesOpen}>
            {boardTarget ? (
              <ListBoard target={boardTarget} onTargetChange={openBoardTarget} searchFocusRequest={boardTaskFocus}
                filters={boardFilters} onFiltersChange={setBoardFilters} />
            ) : activeDestination === "home" ? (
              runtimeHome
            ) : activeDestination === "reports" ? (
              <ReportsWorkspace historyRequest={historyReportRequest} onHistoryRequestConsumed={() => setHistoryReportRequest(null)}
                onBack={() => setActiveDestination("home")} />
            ) : activeDestination === "archived-lists" ? (
              <ArchivePanel refreshKey={homeRefreshKey} />
            ) : (
              <section className="app-shell__placeholder" aria-labelledby="app-shell-page-title">
                <p className="app-shell__eyebrow type-metadata">{copy.eyebrow}</p>
                <h1 id="app-shell-page-title" className="app-shell__page-title type-page-title">
                  {copy.title}
                </h1>
                <p className="app-shell__description">{copy.description}</p>
              </section>
            )}

            {children}
          </main>

          {preferencesOpen ? (
            <main className="app-shell__content app-shell__content--settings" id="main-content" tabIndex={-1}>
              {fixtureMode && fixtureSettingsContent ? fixtureSettingsContent(closePreferences)
                : <ThemeSettingsPanel onRequestClose={closePreferences} />}
            </main>
          ) : null}

          <nav className="app-shell__primary-nav" aria-label="Primary">
            <NavButton
              destination="home"
              activeDestination={activeDestination}
              label="Home"
              onNavigate={handleNavigate}
              className="app-shell__primary-button"
            />
            <NavButton
              destination="reports"
              activeDestination={activeDestination}
              label="Reports"
              onNavigate={handleNavigate}
              className="app-shell__primary-button"
            />
          </nav>
        </section>
      </div>

      {editorState ? (
        <ListEditorModal
          key={editorState.mode === "edit" ? editorState.list.id : "create"}
          mode={editorState.mode}
          anchor={editorState.anchor}
          initialList={editorState.mode === "edit" ? editorState.list : undefined}
          onRequestClose={() => setEditorState(null)}
          onSave={saveList}
        />
      ) : null}

      <div className="app-shell__archive-notices" role="status" aria-live="polite">
        {archiveReceipts.map(receipt => (
          <div key={receipt.id + receipt.archivedAt}>
            <span>Archived {receipt.title}</span>
            <button type="button" aria-label={`Undo archive of ${receipt.title}`}
              disabled={Boolean(archivePendingId || duplicatePendingId)}
              onClick={() => void undoArchive(receipt)}>Undo</button>
          </div>
        ))}
      </div>
      {shortcutFeedback ? (
        <div className="app-shell__shortcut-feedback type-metadata" role="alert">{shortcutFeedback}</div>
      ) : null}

      <SearchPalette
        open={searchOpen}
        initialMode={searchMode}
        presentation="nonmodal"
        focusRequest={searchFocusRequest}
        onRequestClose={() => setSearchOpen(false)}
        onOpenList={(listId) => openBoardTarget({ kind: "list", id: listId })}
        onOpenTask={(task) => openBoardTarget({ kind: "list", id: task.listId }, task.id)}
        onAddList={openCreateList}
        onGoReports={() => {
          setSearchOpen(false);
          setPreferencesOpen(false);
          setBoardTarget(null);
          setBoardTaskFocus(null);
          setActiveDestination("reports");
        }}
        onTaskCreated={(listId, taskId) => {
          setHomeRefreshKey((value) => value + 1);
          openBoardTarget({ kind: "list", id: listId }, taskId);
        }}
      />
    </>
  );
}
