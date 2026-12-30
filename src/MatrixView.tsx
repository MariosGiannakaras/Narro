import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { boardInventory } from "./boardFilters";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { durationLabel } from "./calendarLayout";
import { formatInvokeError } from "./diagnosticApi";
import { restoreAvailableFocus } from "./focusReturn";
import type { ListBoardSnapshot, ListBoardTask } from "./listBoardApi";
import { applyMatrix, getMatrix, undoMatrix, type MatrixChoice, type MatrixSnapshot, type Priority } from "./matrixApi";
import { choose, choicesById, directions, estimateLoad, newPlan, priorities, priorityNames, protectedMove, recoverPlan,
  undoChoice, type MatrixArea, type Plan } from "./matrixPlan";
import { recurrenceDateLabel } from "./TaskScheduleDialog";
import "./matrixView.css";

type Props = {
  board: ListBoardSnapshot;
  tasks: ListBoardTask[];
  onEdit: (task: ListBoardTask) => void;
  dayMinutes: number;
  weekMinutes: number;
  fixtureSnapshot?: MatrixSnapshot;
};
type Mode = "matrix" | "quick" | "review";
const arrows = { asap: "→", later: "←", week: "↑", backlog: "↓" };
const laneNames = { today: "Today", this_week: "This Week", backlog: "Backlog" };
const memory = new Map<string, Plan>();
function recover(key: string) {
  try { return memory.get(key) ?? recoverPlan(sessionStorage.getItem(key)); }
  catch { return memory.get(key) ?? null; }
}

function persistPlan(key: string, value: Plan | null) {
  if (value) memory.set(key, value); else memory.delete(key);
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* The in-memory draft still spans workspace switches. */ }
}

function details(task: ListBoardTask) {
  return <div className="matrix-details type-metadata">
    <span>{task.listTitle}</span>
    <span>{task.estSeconds ? "EST " + durationLabel(task.estSeconds / 60) : "No EST"}</span>
    {task.deadlineDisplayDate && <span>⚑ {recurrenceDateLabel(task.deadlineDisplayDate)}</span>}
    {task.tags?.map(tag => <span key={tag.id}>#{tag.name}</span>)}
  </div>;
}

function loadLabel(label: string, value: number, capacity: number) {
  return <span data-overload={value > capacity || undefined}>
    {label} · {durationLabel(value)} / {durationLabel(capacity)}
    {capacity > 0 && " (" + Math.round(100 * value / capacity) + "%)"}
  </span>;
}

export function MatrixView(props: Props) {
  const storageKey = "narro.matrix.draft." + (props.board.target.id ?? "all");
  return <MatrixWorkspace {...props} key={storageKey} storageKey={storageKey} />;
}

function MatrixWorkspace({ board, tasks, onEdit, dayMinutes, weekMinutes, storageKey, fixtureSnapshot }: Props & { storageKey: string }) {
  const zone = board.displayTimezone;
  const [snapshot, setSnapshot] = useState<MatrixSnapshot | null>(fixtureSnapshot ?? null);
  const [plan, setPlan] = useState<Plan | null>(() => fixtureSnapshot ? null : recover(storageKey));
  const [mode, setMode] = useState<Mode>("matrix");
  const [fold, setFold] = useState(false);
  const [unsortedOnly, setUnsortedOnly] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const refresh = () => setRetry(n => n + 1);
  const lock = useRef(false);
  const serial = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  const [target, setTarget] = useState<MatrixArea | null>(null);
  const [departing, setDeparting] = useState<{ id: string; direction: Priority } | null>(null);
  const choicePending = useRef(false);
  const timeout = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!fixtureSnapshot) persistPlan(storageKey, plan);
    choicePending.current = false;
  }, [plan, storageKey, fixtureSnapshot]);
  useEffect(() => {
    if (fixtureSnapshot) return;
    const request = ++serial.current;
    if (lock.current) return;
    void getMatrix(zone).then(value => {
      if (request === serial.current) { setSnapshot(value); setReadError(""); }
    }).catch(failure => {
      if (request === serial.current) setReadError(formatInvokeError(failure));
    });
    return () => { ++serial.current; };
  }, [board, retry, zone, fixtureSnapshot]);
  useEffect(() => {
    const listener = fixtureSnapshot ? null : listenForBoardInvalidation(refresh);
    if (!fixtureSnapshot) window.addEventListener("focus", refresh);
    return () => {
      cancelDrag.current?.();
      if (timeout.current !== null) clearTimeout(timeout.current);
      window.removeEventListener("focus", refresh);
      if (listener) void listener.then(stop => stop()).catch(() => {});
    };
  }, [fixtureSnapshot]);
  useEffect(() => {
    if (mode !== "matrix") restoreMatrixFocus();
  }, [mode]);
  useEffect(() => () => cancelDrag.current?.(), [mode, snapshot?.version]);
  const rows = new Map(snapshot?.rows.map(row => [row.taskId, row]));
  const inventory = [...new Map(boardInventory(board).filter(t => rows.has(t.id)).map(t => [t.id, t])).values()];
  const visible = new Map(tasks.filter(task => rows.has(task.id)).map(task => [task.id, task]));
  const choices = choicesById(plan);
  const projected = estimateLoad(inventory, rows, choices);
  const changed = Boolean(plan && snapshot && plan.version !== snapshot.version);
  const disabled = busy || !!readError || !snapshot || changed || !!departing;
  const areaFor = (id: string): MatrixArea =>
    (choices.has(id) ? choices.get(id)?.priority : rows.get(id)?.priority) ?? "unsorted";
  const queue = [...visible.keys()].filter(id => !rows.get(id)?.active && (!unsortedOnly || areaFor(id) === "unsorted"));
  const currentId = departing?.id ?? plan?.queue[plan.index];
  const current = currentId ? visible.get(currentId) : undefined;
  const unavailable = [...choices.values()].some(choice => !visible.has(choice.taskId) || rows.get(choice.taskId)?.active
    || rows.get(choice.taskId)?.updatedAt !== choice.updatedAt);
  const applying = [...choices.values()].filter(choice => {
    const row = rows.get(choice.taskId);
    return row && (!protectedMove(row, choice.priority) || choice.manualOnly);
  });
  function restoreMatrixFocus(preferred: HTMLElement | null = null) {
    const root = workspace.current;
    if (!root?.isConnected || (document.activeElement !== document.body && !root.contains(document.activeElement))) return;
    restoreAvailableFocus(preferred, root);
  }
  function exit() {
    setMode("matrix");
    requestAnimationFrame(() => restoreMatrixFocus(opener.current));
  }
  function reset() {
    setPlan(null);
    setStatus("");
    setError("");
    exit();
  }
  function reviewCurrent() {
    if (!snapshot || !plan || lock.current || choicePending.current || timeout.current !== null) return;
    // Nothing is written here. Rebuild only from visible, still-actionable
    // IDs and require fresh manual-placement consent for every conflict.
    const decisions = plan.decisions.flatMap(({ choice, index }) => {
      const row = rows.get(choice.taskId);
      if (!row || row.active || !visible.has(choice.taskId)) return [];
      return [{ choice: { ...choice, updatedAt: row.updatedAt, manualOnly: false }, index }];
    });
    setPlan({ ...plan, version: snapshot.version, decisions });
    setMode("review");
    setError("");
    setStatus("Updated preview. Review the current tasks and conflicts before applying.");
  }
  function select(id: string, area: MatrixArea) {
    const row = rows.get(id);
    if (!snapshot || disabled || lock.current || choicePending.current || timeout.current !== null
      || !row || row.active || !visible.has(id)) return;
    const previous = plan ?? newPlan(snapshot.version);
    const next = choose(previous, row, area === "unsorted" ? null : area);
    setError("");
    setStatus("");
    if (mode !== "quick" || area === "unsorted") {
      setPlan({ ...next, index: previous.index });
      return;
    }
    // The user's choice is accepted now, not at the end of the animation.
    // Leaving the workspace during the departing card must not lose the draft.
    choicePending.current = true;
    if (!fixtureSnapshot) persistPlan(storageKey, next);
    setPlan(next);
    const advance = () => {
      timeout.current = null;
      setDeparting(null);
      if (next.index === next.queue.length) setMode("review");
      else restoreMatrixFocus();
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) advance();
    else {
      setDeparting({ id, direction: area });
      timeout.current = window.setTimeout(advance, 190);
    }
  }
  function navigate(step: number) {
    if (!plan || disabled || choicePending.current || timeout.current !== null) return;
    const index = Math.max(0, Math.min(plan.index + step, plan.queue.length));
    setPlan({ ...plan, index });
    setMode(index === plan.queue.length ? "review" : "quick");
    workspace.current?.focus();
  }
  function undoSelection() {
    if (!plan || disabled || choicePending.current || timeout.current !== null || !plan.decisions.length) return;
    const previous = undoChoice(plan);
    setPlan(previous);
    if (previous.queue[previous.index]) setMode("quick");
    workspace.current?.focus();
  }

  async function commit(undo: boolean) {
    if (fixtureSnapshot || lock.current || disabled || !snapshot || (undo ? !snapshot.undo : !plan || !applying.length || unavailable)) return;
    ++serial.current;
    lock.current = true;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const result = undo ? await undoMatrix(zone, snapshot.version, snapshot.undo!)
        : await applyMatrix(zone, plan!.version, applying);
      setSnapshot(result);
      reset();
      setStatus(undo ? "Priority changes undone." : "Applied " + applying.length + " priority changes.");
    } catch (failure) {
      setError(formatInvokeError(failure));
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }

  function drag(event: ReactPointerEvent<HTMLElement>, id: string) {
    if (disabled || cancelDrag.current || rows.get(id)?.active || event.button !== 0 || !event.isPrimary
      || (event.target as Element).closest("button,select,input")) return;
    const card = event.currentTarget;
    const startX = event.clientX, startY = event.clientY, pointer = event.pointerId;
    let dest: MatrixArea | null = null;
    let ghost: HTMLElement | null = null;
    function move(e: PointerEvent) {
      if (cancelDrag.current !== cancel || e.pointerId !== pointer) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      const distance = Math.hypot(dx, dy);
      if (!ghost && distance < 5) return;
      if (!ghost) {
        const bounds = card.getBoundingClientRect();
        ghost = card.cloneNode(true) as HTMLElement;
        ghost.inert = true;
        ghost.classList.add("matrix-ghost");
        Object.assign(ghost.style, { position: "fixed", left: bounds.left + "px", top: bounds.top + "px",
          width: bounds.width + "px", zIndex: "1500", pointerEvents: "none", animation: "none" });
        workspace.current?.append(ghost);
        card.style.opacity = "0.35";
      }
      if (mode === "quick") {
        dest = distance < 55 ? null : Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? "asap" : "later" : dy < 0 ? "week" : "backlog";
      } else {
        const zone = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-matrix-area]");
        dest = (zone?.dataset.matrixArea as MatrixArea) ?? null;
      }
      ghost.style.transform = "translate(" + dx + "px," + dy + "px) rotate(" + Math.max(-8, Math.min(8, dx / 20)) + "deg)";
      ghost.dataset.direction = dest ?? "";
      ghost.style.setProperty("--strength", Math.min(35, distance / 4) + "%");
      setTarget(dest);
    }
    function cancel() {
      if (cancelDrag.current !== cancel) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", cancelPointer);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      card.style.opacity = "";
      if (ghost) {
        const copy = ghost;
        if (!dest && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          copy.animate([{ transform: copy.style.transform }, { transform: "none", opacity: 0 }], { duration: 190 })
            .finished.then(() => copy.remove(), () => copy.remove());
        } else copy.remove();
      }
      cancelDrag.current = null;
      setTarget(null);
    }
    function cancelPointer(e: PointerEvent) {
      if (e.pointerId === pointer) cancel();
    }
    function release(e: PointerEvent) {
      if (cancelDrag.current !== cancel || e.pointerId !== pointer) return;
      move(e);
      cancel();
      if (dest && (mode === "quick" || dest !== areaFor(id))) select(id, dest);
    }
    function escape(e: KeyboardEvent) {
      if (cancelDrag.current !== cancel || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      dest = null;
      cancel();
    }
    cancelDrag.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", cancelPointer);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
  }

  function area(key: MatrixArea) {
    const group = inventory.filter(task => areaFor(task.id) === key);
    const shown = group.filter(task => visible.has(task.id));
    const compact = key === "unsorted" && fold;
    return <section key={key} className="matrix-area" data-matrix-area={key} data-target={target === key || undefined}
      aria-label={priorityNames[key]}>
      <header>
        {key === "unsorted" ? <button type="button" aria-expanded={!fold} onClick={() => setFold(!fold)}>
          {fold ? "▸" : "▾"} Unsorted</button> : <strong>{arrows[key]} {priorityNames[key]}</strong>}
        <span>{shown.length}{shown.length !== group.length && "/" + group.length}</span>
        <span>{durationLabel(shown.reduce((sum, task) => sum + (task.estSeconds ?? 0), 0) / 60)}</span>
      </header>
      {!compact && shown.map(task => {
        const row = rows.get(task.id)!;
        return <article className="matrix-card" key={task.id} data-staged={choices.has(task.id) || undefined}
          onPointerDown={event => drag(event, task.id)}>
          <button type="button" className="matrix-title" onClick={() => onEdit(task)}>{task.title}</button>
          {details(task)}
          {row.active ? <span>Active timer</span> : <select aria-label={"Priority for " + task.title}
            disabled={disabled} value={key} onChange={event => select(task.id, event.target.value as MatrixArea)}>
            {(["unsorted", ...priorities] as const).map(item =>
              <option key={item} value={item}>{priorityNames[item]}</option>)}
          </select>}
        </article>;
      })}
    </section>;
  }
  const conflict = (choice: MatrixChoice, enabled: boolean) => {
    if (!plan) return;
    setPlan({ ...plan, decisions: plan.decisions.map(item => item.choice === choice
      ? { ...item, choice: { ...choice, manualOnly: enabled } } : item) });
  };
  return <section className="matrix-view" aria-label="Matrix" tabIndex={-1} ref={workspace} onKeyDown={event => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || busy || departing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "Escape" && mode !== "matrix") {
      event.preventDefault(); event.stopPropagation(); exit(); return;
    }
    if (mode !== "quick" || !currentId || disabled || event.repeat) return;
    if (Object.hasOwnProperty.call(directions, event.key)) {
      event.preventDefault(); event.stopPropagation();
      select(currentId, directions[event.key as keyof typeof directions]);
    }
  }}>
    <div className="matrix-bar">
      {mode === "matrix" ? <>
        {!plan?.queue.length && <select aria-label="Quick Prioritize scope" value={unsortedOnly ? "unsorted" : "all"}
          onChange={event => setUnsortedOnly(event.target.value === "unsorted")}>
          <option value="unsorted">Unsorted only</option><option value="all">All visible tasks</option>
        </select>}
        <button ref={opener} type="button" className="matrix-primary" disabled={disabled || (!plan?.queue.length && !queue.length)} onClick={() => {
          if (!snapshot) return;
          if (!plan?.queue.length) setPlan({ ...(plan ?? newPlan(snapshot.version)), queue, index: 0 });
          setMode(plan?.queue.length && plan.index >= plan.queue.length ? "review" : "quick");
        }}>{plan?.queue.length ? "Resume Quick Prioritize" : "Quick Prioritize"}</button>
      </> : <button type="button" disabled={busy || !!departing} onClick={exit}>Back to Matrix</button>}
      {plan && <>
        <button type="button" disabled={disabled || !plan.decisions.length} onClick={undoSelection}>Undo choice</button>
        {mode !== "review" && <button type="button" disabled={disabled || choices.size === 0}
          onClick={() => setMode("review")}>Review ({choices.size})</button>}
        <button type="button" disabled={busy || !!departing} onClick={reset}>Discard draft</button>
      </>}
      {snapshot?.undo && !plan && <button type="button" disabled={disabled} onClick={() => void commit(true)}>Undo Apply</button>}
      {loadLabel("Today", projected.today, dayMinutes)}
      {loadLabel("Week", projected.week, weekMinutes)}
    </div>
    {!snapshot && !readError && <p role="status">Loading priorities…</p>}
    {status && <p role="status">{status}</p>}
    {(error || readError) && <p role="alert">{error} {readError} <button type="button" onClick={refresh}>Refresh</button></p>}
    {(changed || unavailable) && !readError && <p role="alert">Tasks, filters or the schedule changed. Nothing will be applied until reviewed.
      <button type="button" disabled={busy || !!departing} onClick={reviewCurrent}>Rebuild preview without unavailable or hidden tasks</button>
    </p>}
    {mode === "matrix" && snapshot && <div className="matrix-grid" data-fold={fold || undefined}>
      {area("unsorted")}{area("asap")}{area("later")}{area("week")}{area("backlog")}
    </div>}
    {mode === "quick" && plan && <div className="matrix-quick">
      <div className="matrix-bar">
        <button type="button" disabled={disabled || !plan.index} onClick={() => navigate(-1)}>Previous</button>
        <span role="status">{departing ? plan.index : plan.index + 1}/{plan.queue.length}</span>
        <button type="button" disabled={disabled} onClick={() => navigate(1)}>Skip</button>
      </div>
      <div className="matrix-compass">
        {priorities.map(key => <button key={key} type="button" disabled={!current || disabled || rows.get(current.id)?.active}
          data-direction={key} data-target={key === target || undefined} onClick={() => current && select(current.id, key)}>
          {arrows[key]} {priorityNames[key]}
        </button>)}
        <article className="matrix-card matrix-current" key={currentId} inert={!!departing} data-direction={departing?.direction}
          onPointerDown={event => current && drag(event, current.id)}>
          {current ? <>
            <button type="button" className="matrix-title" disabled={!!departing} onClick={() => onEdit(current)}>{current.title}</button>
            {details(current)}
            <span>{priorityNames[areaFor(current.id)]}</span>
          </> : "Outside this selection. Skip or change your filters."}
        </article>
      </div>
      <p className="type-metadata">Drag the card or use the arrow keys. Choices stay in this window until Apply.</p>
    </div>}
    {mode === "review" && plan && <div className="matrix-review">
      <h3>Review priorities</h3>
      {plan.queue.length > 0 && <button type="button" disabled={disabled} onClick={() => navigate(plan.index === plan.queue.length ? -1 : 0)}>
        Return to cards</button>}
      {[...choices.values()].map(choice => {
        const task = visible.get(choice.taskId), row = rows.get(choice.taskId);
        if (!task || !row) return <p key={choice.taskId}>Unavailable task</p>;
        return <article key={task.id}>
          <button className="matrix-title" type="button" onClick={() => onEdit(task)}>{task.title}</button>
          <span>{priorityNames[row.priority ?? "unsorted"]} → {priorityNames[choice.priority ?? "unsorted"]}</span>
          {protectedMove(row, choice.priority) && <label>
            <input type="checkbox" checked={choice.manualOnly} disabled={disabled}
              onChange={e => conflict(choice, e.target.checked)} />
            Change manual placement only. Do Date keeps this in {laneNames[row.effectiveLane]}. Leave unchecked to skip.
          </label>}
        </article>;
      })}
      <div className="matrix-bar">
        <button type="button" className="matrix-primary" disabled={disabled || !applying.length || unavailable} onClick={() => void commit(false)}>
          Apply ({applying.length})</button>
        {choices.size > applying.length && <span>{choices.size - applying.length} skipped</span>}
      </div>
    </div>}
  </section>;
}
