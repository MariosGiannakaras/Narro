import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";

type HistoryUndoNotice = {
  token: string;
  sessionId: string | null;
  taskId: string | null;
  operation: "add" | "edit" | "delete" | "adjustment" | "split" | "move";
  taskIds?: string[];
};

const labels = { add: "Undo added session", edit: "Undo session edit", delete: "Undo session deletion", adjustment: "Undo Time Taken adjustment", split: "Undo session split", move: "Undo session move" };

/** A native, one-use receipt rather than one client-side inverse per window. */
export function HistoryUndoControl({ taskId, disabled = false, refreshKey, onBegin, onPendingChange, onCommitted }: {
  taskId?: string;
  disabled?: boolean;
  refreshKey?: string | number;
  onBegin?: () => boolean;
  onPendingChange?: (pending: boolean) => void;
  onCommitted?: (taskId: string | null) => void | Promise<void>;
}) {
  const [notice, setNotice] = useState<HistoryUndoNotice | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(false);
  const revision = useRef(0);
  const inFlight = useRef(false);
  const refresh = useRef<() => void>(() => {});
  const lastRefreshKey = useRef(refreshKey);

  useEffect(() => {
    alive.current = true;
    let disposed = false;
    let stop: (() => void) | undefined;
    function read() {
      const expected = ++revision.current;
      void invoke<HistoryUndoNotice | null>("get_history_undo").then(value => {
        if (!disposed && expected === revision.current) setNotice(value);
      }).catch(() => {
        if (!disposed && expected === revision.current) setNotice(null);
      });
    }
    refresh.current = read;
    void listenForBoardInvalidation(read).then(unlisten => {
      if (disposed) unlisten(); else { stop = unlisten; read(); }
    }).catch(() => { if (!disposed) read(); });
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      disposed = true; alive.current = false; ++revision.current;
      refresh.current = () => {}; stop?.();
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);

  useEffect(() => {
    if (lastRefreshKey.current !== refreshKey) {
      lastRefreshKey.current = refreshKey;
      refresh.current();
    }
  }, [refreshKey]);
  useEffect(() => { setError(null); }, [taskId]);

  const available = notice && (taskId === undefined || notice.taskId === taskId || notice.taskIds?.includes(taskId)) ? notice : null;
  async function undo() {
    if (!available || disabled || inFlight.current || (onBegin && !onBegin())) return;
    const receipt = available;
    inFlight.current = true; setPending(true); setError(null);
    onPendingChange?.(true);
    let committed = false;
    try {
      await invoke<void>("undo_history_mutation", { token: receipt.token });
      committed = true;
      if (alive.current) {
        ++revision.current;
        setNotice(previous => previous?.token === receipt.token ? null : previous);
        await onCommitted?.((receipt.taskIds?.length ?? 0) > 1 ? null : receipt.taskId);
      }
    } catch (failure) {
      if (alive.current) setError((committed ? "History restored; refresh failed: " : "") + formatInvokeError(failure));
    } finally {
      inFlight.current = false;
      onPendingChange?.(false);
      if (alive.current) { setPending(false); refresh.current(); }
    }
  }

  if (!available && !error) return null;
  return <div className="history-undo-control" data-history-undo="true">
    {available && <button type="button" className="motion-interactive" disabled={disabled || pending}
      aria-label={labels[available.operation]} onClick={() => void undo()}>
      {pending ? "Undoing…" : labels[available.operation]}
    </button>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
