import type { Tag } from "./tagDraft";
import { useQuickTags } from "./TaskTags";
import { ActionIcon } from "./ActionIcon";
import {
  type FormEvent as ReactFormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { formatInvokeError } from "./diagnosticApi";
import { restoreAvailableFocus } from "./focusReturn";
import { hasActiveModalShortcutBoundary } from "./inAppShortcuts";
import { parseEstimateSuffix } from "./taskEstimateParser";
import { usePreferenceSettingsProjection } from "./usePreferenceSettingsProjection";
import { createListBoardTask, type PlanningLaneToken } from "./listBoardApi";
import {
  getSearchPaletteData,
  type SearchPaletteData,
  type SearchPaletteTaskResult,
} from "./searchPaletteApi";
import "./searchPalette.css";

export type SearchPaletteMode = "search" | "task-create";

type SearchPaletteProps = {
  open: boolean;
  onRequestClose: () => void;
  onOpenList: (listId: string) => void;
  onOpenTask: (task: SearchPaletteTaskResult) => void;
  onAddList: () => void;
  onGoReports: () => void;
  onTaskCreated: (listId: string, taskId: string) => void;
  fixtureData?: SearchPaletteData;
  initialQuery?: string;
  initialMode?: SearchPaletteMode;
  taskCreateOnly?: boolean;
  presentation?: "modal" | "nonmodal";
  focusRequest?: number;
};

const FOCUSABLE_SELECTOR = [
  "button:not(:disabled)",
  "input:not(:disabled)",
  "select:not(:disabled)",
  '[href]:not([aria-disabled="true"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function normalized(value: string): string {
  return value.trim().toLowerCase();
}

function HighlightedMatch({ text, query }: { text: string; query: string }) {
  const token = normalized(query);
  if (!token) return <>{text}</>;
  const start = text.toLowerCase().indexOf(token);
  if (start < 0) return <>{text}</>;
  const end = start + token.length;
  return (
    <>
      {text.slice(0, start)}
      <mark className="search-palette__match" data-search-match="true">
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </>
  );
}

function SearchIcon() {
  return (
    <svg className="search-palette__search-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 16 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function SearchPalette({
  open,
  onRequestClose,
  onOpenList,
  onOpenTask,
  onAddList,
  onGoReports,
  onTaskCreated,
  fixtureData,
  initialQuery = "",
  initialMode = "search",
  taskCreateOnly = false,
  presentation = "modal",
  focusRequest = 0,
}: SearchPaletteProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const quickTaskTitleRef = useRef<HTMLInputElement>(null);
  const quickTaskInFlightRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const suppressFocusRestoreRef = useRef(false);
  const generationRef = useRef(0);
  const explicitDismissRef = useRef(false);
  const returnOnDismissRef = useRef(false);
  const nonmodal = presentation === "nonmodal";

  const [mode, setMode] = useState<SearchPaletteMode>(initialMode);
  const [query, setQuery] = useState(initialQuery);
  const [data, setData] = useState<SearchPaletteData | null>(fixtureData ?? null);
  const [loading, setLoading] = useState(open && !fixtureData);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataRetryKey, setDataRetryKey] = useState(0);
  const [quickTaskTitle, setQuickTaskTitle] = useState("");
  const [quickTaskListId, setQuickTaskListId] = useState("");
  const [quickTaskLane, setQuickTaskLane] = useState<PlanningLaneToken | "">("");
  const [quickTaskPending, setQuickTaskPending] = useState(false);
  const [quickTaskTags, setQuickTaskTags] = useState<Tag[]>([]);
  const quickTags = useQuickTags(quickTaskTitle, setQuickTaskTitle, quickTaskTags, setQuickTaskTags, quickTaskPending);
  const [quickTaskError, setQuickTaskError] = useState<string | null>(null);
  const preferences = usePreferenceSettingsProjection(Boolean(fixtureData));

  useLayoutEffect(() => {
    generationRef.current += 1;
    if (!open) return;

    suppressFocusRestoreRef.current = false;
    explicitDismissRef.current = false;
    returnOnDismissRef.current = false;
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const openingMode: SearchPaletteMode = taskCreateOnly ? "task-create" : initialMode;
    setMode(openingMode);
    setQuery(initialQuery);
    setQuickTaskTitle("");
    setQuickTaskListId("");
    setQuickTaskLane("backlog");
    setQuickTaskTags([]);
    setQuickTaskPending(quickTaskInFlightRef.current);
    setQuickTaskError(null);

    // Own keyboard focus immediately, including the loading shell.
    dialogRef.current?.focus();
    const animationFrame = window.requestAnimationFrame(() => {
      if (nonmodal && !dialogRef.current?.contains(document.activeElement)) return;
      if (openingMode === "task-create") (quickTaskTitleRef.current ?? dialogRef.current)?.focus();
      else (searchInputRef.current ?? dialogRef.current)?.focus();
    });

    return () => {
      window.cancelAnimationFrame(animationFrame);
      generationRef.current += 1;
      if (!suppressFocusRestoreRef.current && (!nonmodal || (explicitDismissRef.current && returnOnDismissRef.current))) {
        restoreAvailableFocus(previousFocusRef.current, document.querySelector<HTMLElement>('[data-app-destination="search"]') ?? document.getElementById("main-content"));
      }
      previousFocusRef.current = null;
    };
  // A mode request inside an already-open modeless palette must not replace its opener.
  }, [open, nonmodal ? null : initialMode, nonmodal ? null : initialQuery, taskCreateOnly, nonmodal]);

  useEffect(() => {
    if (!open || !nonmodal || focusRequest === 0 || quickTaskInFlightRef.current) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mode !== initialMode) {
      dialog.focus();
      setMode(initialMode);
      setQuickTaskError(null);
    } else {
      (mode === "search" ? searchInputRef.current ?? dialog : quickTaskTitleRef.current ?? dialog).focus();
    }
  }, [open, focusRequest, initialMode, nonmodal]);

  useEffect(() => {
    if (!open) return;
    if (fixtureData) {
      setData(fixtureData);
      setLoading(false);
      setDataError(null);
      return;
    }

    let disposed = false;
    setData(null);
    setLoading(true);
    setDataError(null);
    void getSearchPaletteData()
      .then((payload) => {
        if (!disposed) {
          setData(payload);
          setLoading(false);
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setData(null);
          setLoading(false);
          setDataError(formatInvokeError(failure));
        }
      });

    return () => {
      disposed = true;
    };
  }, [open, fixtureData, dataRetryKey]);

  // Quick-create fields mount only after the authoritative list read settles.
  // Keep loading/error keyboard focus in the modal, then focus the ready field.
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const active = document.activeElement;
    if (nonmodal && !dialog.contains(active)) return;
    if (active !== dialog && dialog.contains(active)) return;
    if (loading) dialog.focus();
    else if (mode === "task-create") (quickTaskTitleRef.current ?? dialog)?.focus();
    else (searchInputRef.current ?? dialog)?.focus();
  }, [open, loading, mode, nonmodal]);

  useEffect(() => {
    if (open && mode === "task-create" && data?.lists.length === 1) {
      setQuickTaskListId(data.lists[0].id);
    }
  }, [open, mode, data]);

  const queryToken = normalized(query);
  const matchingLists = useMemo(
    () => queryToken && data
      ? data.lists.filter((list) => normalized(list.title).includes(queryToken))
      : [],
    [data, queryToken],
  );
  const matchingTasks = useMemo(
    () => queryToken && data
      ? data.tasks.filter((task) => normalized(task.title).includes(queryToken))
      : [],
    [data, queryToken],
  );

  const dismiss = () => {
    if (quickTaskInFlightRef.current) return;
    explicitDismissRef.current = true;
    returnOnDismissRef.current = document.activeElement === document.body || Boolean(dialogRef.current?.contains(document.activeElement));
    suppressFocusRestoreRef.current = false;
    onRequestClose();
  };

  const transition = (action: () => void) => {
    if (quickTaskInFlightRef.current) return;
    suppressFocusRestoreRef.current = true;
    onRequestClose();
    action();
  };

  const optionElements = () => Array.from(
    dialogRef.current?.querySelectorAll<HTMLButtonElement>(
      '[data-search-palette-option="true"]:not(:disabled)',
    ) ?? [],
  );

  const moveOptionFocus = (direction: "next" | "previous") => {
    const options = optionElements();
    if (options.length === 0) return;
    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex = direction === "next"
      ? (currentIndex < 0 ? 0 : (currentIndex + 1) % options.length)
      : (currentIndex < 0 ? options.length - 1 : (currentIndex - 1 + options.length) % options.length);
    options[nextIndex]?.focus();
  };

  const trapTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [],
    ).filter((element) => element.tabIndex >= 0 && !element.hasAttribute("disabled"));
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const escapeOneLevel = () => {
    if (quickTaskInFlightRef.current) return;
    if (nonmodal && mode === "task-create" && initialMode === "search" && !taskCreateOnly) {
      returnToSearch();
    } else dismiss();
  };
  const returnToSearch = () => {
    setMode("search");
    setQuickTaskError(null);
    dialogRef.current?.focus();
    window.requestAnimationFrame(() => {
      if (dialogRef.current?.contains(document.activeElement)) searchInputRef.current?.focus();
    });
  };
  useEffect(() => {
    if (!open || !nonmodal) return;
    const onOrphanedEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || hasActiveModalShortcutBoundary()) return;
      if (document.activeElement !== document.body || !dialogRef.current?.isConnected) return;
      event.preventDefault();
      escapeOneLevel();
    };
    window.addEventListener("keydown", onOrphanedEscape);
    return () => window.removeEventListener("keydown", onOrphanedEscape);
  }, [open, nonmodal, mode, initialMode, taskCreateOnly, onRequestClose]);

  if (!open) return null;

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      escapeOneLevel();
      return;
    }
    if (event.key === "Tab") {
      if (!nonmodal) trapTab(event);
      return;
    }
    if (mode !== "search" || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;

    const target = event.target as HTMLElement;
    const fromSearchInput = target === searchInputRef.current;
    const fromOption = Boolean(target.closest('[data-search-palette-option="true"]'));
    if (!fromSearchInput && !fromOption) return;

    event.preventDefault();
    moveOptionFocus(event.key === "ArrowDown" ? "next" : "previous");
  };

  const submitQuickTask = async (event: ReactFormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (quickTaskPending || quickTaskInFlightRef.current) return;

    const title = quickTaskTitle.trim();
    if (!title) {
      setQuickTaskError("Task title must not be empty.");
      return;
    }
    if (!quickTaskListId) {
      setQuickTaskError("Choose the list that should own this task.");
      return;
    }
    if (!quickTaskLane) {
      setQuickTaskError("Choose Backlog, This Week, or Today.");
      return;
    }

    const automaticEstimate = preferences.snapshot?.general.autoParseEstFromTitle
      ? parseEstimateSuffix(title)
      : null;
    const persistedTitle = automaticEstimate?.titleWithoutSuffix ?? title;

    const generation = generationRef.current;
    quickTaskInFlightRef.current = true;
    setQuickTaskPending(true);
    setQuickTaskError(null);
    let taskId: string;
    try {
      taskId = await createListBoardTask({
        listId: quickTaskListId,
        lane: quickTaskLane,
        title: persistedTitle,
        tags: quickTaskTags,
        estSeconds: automaticEstimate?.seconds ?? null,
        insertAtTop: false,
      });
    } catch (failure: unknown) {
      quickTaskInFlightRef.current = false;
      setQuickTaskPending(false);
      if (generation === generationRef.current) setQuickTaskError(formatInvokeError(failure));
      return;
    }

    // SearchPalette remains mounted by AppShell while hidden. Releasing only
    // on failure permanently blocks Quick Task after the first successful add.
    // Keep the synchronous owner through close/navigation callbacks, then
    // release it so a freshly opened palette can create another task.
    try {
      // A non-modal user may have navigated elsewhere while the write settled.
      // The durable task still exists; an obsolete palette cannot redirect them.
      if (generation !== generationRef.current) return;
      suppressFocusRestoreRef.current = true;
      onRequestClose();
      onTaskCreated(quickTaskListId, taskId);
    } finally {
      quickTaskInFlightRef.current = false;
      setQuickTaskPending(false);
    }
  };

  const retryDataLoad = () => {
    if (!open || fixtureData || loading || !dataError) return;
    setDataError(null);
    setLoading(true);
    setDataRetryKey((value) => value + 1);
  };

  const renderSearchSurface = () => {
    const hasMatches = matchingLists.length > 0 || matchingTasks.length > 0;

    return (
      <>
        <h2 id="search-palette-title" className="search-palette__sr-only">Search Narro</h2>
        <div className="search-palette__query-row">
          <SearchIcon />
          <input
            ref={searchInputRef}
            className="search-palette__query"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search for tasks, lists"
            aria-label="Search tasks and lists"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="search-palette__shortcut" aria-label="Control F">Ctrl+F</kbd>
          {nonmodal ? <button type="button" className="search-palette__close motion-interactive" aria-label="Close search" onClick={dismiss} disabled={quickTaskPending}>×</button> : null}
        </div>

        <div className="search-palette__body">
          {dataError ? (
            <div className="search-palette__error" role="alert">
              Local search data could not be loaded. {dataError}
              <button type="button" className="motion-interactive" data-search-retry="true" onClick={retryDataLoad}>Retry local search</button>
            </div>
          ) : null}

          {dataError ? null : queryToken ? (
            loading ? (
              <div className="search-palette__message" role="status">Searching local tasks and lists…</div>
            ) : hasMatches ? (
              <div className="search-palette__results" data-search-palette-results="true">
                {matchingLists.length > 0 ? (
                  <section aria-labelledby="search-palette-lists-title">
                    <h3 id="search-palette-lists-title" className="search-palette__section-title type-metadata">
                      Lists
                    </h3>
                    <div className="search-palette__option-list">
                      {matchingLists.map((list) => (
                        <button
                          key={list.id}
                          type="button"
                          className="search-palette__option motion-interactive"
                          data-search-palette-option="true"
                          data-search-result-kind="list"
                          onClick={() => transition(() => onOpenList(list.id))}
                        >
                          <span className="search-palette__option-icon" aria-hidden="true">L</span>
                          <span className="search-palette__option-copy">
                            <strong><HighlightedMatch text={list.title} query={queryToken} /></strong>
                            <span>List</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {matchingTasks.length > 0 ? (
                  <section aria-labelledby="search-palette-tasks-title">
                    <h3 id="search-palette-tasks-title" className="search-palette__section-title type-metadata">
                      Tasks
                    </h3>
                    <div className="search-palette__option-list">
                      {matchingTasks.map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          className="search-palette__option motion-interactive"
                          data-search-palette-option="true"
                          data-search-result-kind="task"
                          data-search-task-id={task.id}
                          onClick={() => transition(() => onOpenTask(task))}
                        >
                          <span className="search-palette__option-icon"><ActionIcon name="check" /></span>
                          <span className="search-palette__option-copy">
                            <strong><HighlightedMatch text={task.title} query={queryToken} /></strong>
                            <span>{task.listTitle} · {task.lane}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
            ) : (
              <div className="search-palette__message" data-search-palette-empty="true">
                No matching tasks or lists.
              </div>
            )
          ) : (
            <section aria-labelledby="search-palette-actions-title">
              <h3 id="search-palette-actions-title" className="search-palette__section-title type-metadata">
                Quick actions
              </h3>
              <div className="search-palette__option-list" data-search-palette-actions="true">
                <button
                  type="button"
                  className="search-palette__option motion-interactive"
                  data-search-palette-option="true"
                  onClick={() => {
                    setMode("task-create");
                    window.requestAnimationFrame(() => quickTaskTitleRef.current?.focus());
                  }}
                  disabled={loading || Boolean(dataError)}
                >
                  <span className="search-palette__option-icon" aria-hidden="true"><ActionIcon name="plus" /></span>
                  <span className="search-palette__option-copy"><strong>Add new task</strong></span>
                </button>
                <button
                  type="button"
                  className="search-palette__option motion-interactive"
                  data-search-palette-option="true"
                  onClick={() => transition(onAddList)}
                >
                  <span className="search-palette__option-icon" aria-hidden="true"><ActionIcon name="plus" /></span>
                  <span className="search-palette__option-copy"><strong>Add new list</strong></span>
                </button>
                <button
                  type="button"
                  className="search-palette__option motion-interactive"
                  data-search-palette-option="true"
                  onClick={() => transition(onGoReports)}
                >
                  <span className="search-palette__option-icon" aria-hidden="true"><ActionIcon name="chart" /></span>
                  <span className="search-palette__option-copy"><strong>Go to Reports</strong></span>
                </button>
              </div>
              {loading ? <p className="search-palette__loading-hint type-metadata">Loading local task data…</p> : null}
            </section>
          )}
        </div>
      </>
    );
  };

  const renderQuickTask = () => (
    <>
      <header className="search-palette__task-header">
        <button
          type="button"
          className="search-palette__back motion-interactive"
          onClick={() => {
            if (taskCreateOnly) {
              dismiss();
              return;
            }
            returnToSearch();
          }}
          disabled={quickTaskPending}
        >
          {taskCreateOnly ? "Cancel" : <><ActionIcon name="arrow-left" /> Back</>}
        </button>
        <div>
          <p className="search-palette__eyebrow type-metadata">Quick action</p>
          <h2 id="search-palette-title" className="search-palette__task-title type-section-title">Add new task</h2>
        </div>
      </header>

      {loading ? (
        <div className="search-palette__message" role="status">Loading active lists…</div>
      ) : dataError ? (
        <div className="search-palette__error" role="alert">
          Active lists could not be loaded. {dataError}
          <button type="button" className="motion-interactive" data-search-retry="true" onClick={retryDataLoad}>Retry loading lists</button>
        </div>
      ) : data && data.lists.length === 0 ? (
        <div className="search-palette__message">
          <strong>Create a list first.</strong>
          <span>Quick task creation requires an explicit active list.</span>
          {taskCreateOnly ? (
            <span className="type-metadata">Open the Main window to create a list first.</span>
          ) : (
            <button type="button" className="motion-interactive" onClick={() => transition(onAddList)}>
              Add new list
            </button>
          )}
        </div>
      ) : (
        <form className="search-palette__task-form" onSubmit={(event) => void submitQuickTask(event)}>
          <label className="search-palette__field">
            <span>Task title</span>
            <input
              ref={quickTaskTitleRef}
              type="text"
              value={quickTaskTitle}
              onChange={(event) => quickTags.change(event.currentTarget)}
              onKeyDown={quickTags.keyDown}
              disabled={quickTaskPending}
              autoComplete="off"
              data-search-task-field="title"
            />
          </label>
          {quickTags.content}
          <label className="search-palette__field">
            <span>List</span>
            <select
              value={quickTaskListId}
              onChange={(event) => setQuickTaskListId(event.target.value)}
              disabled={quickTaskPending}
              data-search-task-field="list"
            >
              <option value="">Choose a list</option>
              {data?.lists.map((list) => (
                <option key={list.id} value={list.id}>{list.title}</option>
              ))}
            </select>
          </label>
          <label className="search-palette__field">
            <span>Planning lane</span>
            <select
              value={quickTaskLane}
              onChange={(event) => setQuickTaskLane(event.target.value as PlanningLaneToken | "")}
              disabled={quickTaskPending}
              data-search-task-field="lane"
            >
              <option value="">Choose a lane</option>
              <option value="backlog">Backlog</option>
              <option value="this_week">This Week</option>
              <option value="today">Today</option>
            </select>
          </label>

          {preferences.error ? (
            <div className="search-palette__error" role="alert">
              Preferences could not be loaded; automatic EST parsing is unavailable. {preferences.error}
            </div>
          ) : null}
          {quickTaskError ? <div className="search-palette__error" role="alert">{quickTaskError}</div> : null}

          <footer className="search-palette__task-footer">
            <button
              type="button"
              className="search-palette__secondary motion-interactive"
              onClick={() => {
                if (taskCreateOnly) dismiss();
                else returnToSearch();
              }}
              disabled={quickTaskPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="search-palette__primary motion-interactive"
              disabled={quickTaskPending}
            >
              {quickTaskPending ? "Adding…" : "Add task"}
            </button>
          </footer>
        </form>
      )}
    </>
  );

  return (
    <div
      className={`search-palette-backdrop motion-overlay${nonmodal ? " search-palette-backdrop--nonmodal" : ""}`}
      data-search-palette-backdrop="true"
      onPointerDown={(event) => {
        if (!nonmodal && event.target === event.currentTarget) dismiss();
      }}
    >
      <section
        ref={dialogRef}
        className="search-palette motion-overlay"
        role="dialog"
        tabIndex={-1}
        aria-modal={nonmodal ? undefined : true}
        aria-labelledby="search-palette-title"
        data-search-palette="main"
        data-search-palette-mode={mode}
        data-search-palette-presentation={presentation}
        onKeyDown={onDialogKeyDown}
      >
        {mode === "search" && !taskCreateOnly ? renderSearchSurface() : renderQuickTask()}
      </section>
    </div>
  );
}
