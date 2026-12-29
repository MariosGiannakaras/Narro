import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatInvokeError } from "./diagnosticApi";
import { TIMER_SESSION_EVENT_NAME, type TimerSessionPayload } from "./timerSessionApi";
import "./shortSessionNotice.css";

type Notice = {
  sessionId: string;
  kind: "work" | "break";
  durationSeconds: number;
  remainingMs: number;
};
type ActiveNotice = Notice & { deadline: number };
const eventName = "short-session-undo-changed";

function closesSession(payload: TimerSessionPayload): boolean {
  switch (payload.change?.type) {
    case "task_completed": case "task_skipped": case "task_switched":
    case "manual_break_started": case "break_finished": case "break_skipped":
    case "post_completion_break_ended": return true;
    case "automatic_boundary": return payload.change.closed_session_id !== null;
    default: return false;
  }
}

/** One subscriber per webview, no clock polling or extension of native deadlines. */
export function useShortSessionNotice() {
  const [notices, setNotices] = useState<ActiveNotice[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const active = useRef(false);
  const revision = useRef(0);
  const refreshRef = useRef<() => void>(() => {});
  const inFlight = useRef<string | null>(null);

  useEffect(() => {
    active.current = true;
    const stops: (() => void)[] = [];
    let disposed = false;
    function refresh() {
      const expected = ++revision.current;
      const requestedAt = performance.now();
      void invoke<Notice[]>("get_short_session_notices").then(rows => {
        if (disposed || expected !== revision.current) return;
        setNotices(rows.map(row => ({ ...row, deadline: requestedAt + Math.min(5000, row.remainingMs) }))
          .filter(row => row.deadline > performance.now()));
      }).catch(() => {
        // A notice read cannot alter or retry a successful Timer transition.
        // Leave the previous bounded receipt to expire naturally.
      });
    }
    refreshRef.current = refresh;
    const register = (promise: Promise<() => void>) => promise.then(stop => {
      if (disposed) stop(); else stops.push(stop);
    }).catch(() => {});
    void Promise.all([
      register(listen<TimerSessionPayload>(TIMER_SESSION_EVENT_NAME, event => {
        if (closesSession(event.payload)) refresh();
      })),
      register(listen(eventName, refresh)),
    ]).then(() => { if (!disposed) refresh(); });
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      active.current = false;
      ++revision.current;
      refreshRef.current = () => {};
      stops.forEach(stop => stop());
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!notices.length) return;
    const next = Math.min(...notices.map(notice => notice.deadline));
    const timeout = window.setTimeout(() => {
      setNotices(rows => rows.filter(row => row.deadline > performance.now()));
    }, Math.max(1, Math.ceil(next - performance.now())));
    return () => window.clearTimeout(timeout);
  }, [notices]);

  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  async function undo(notice: ActiveNotice) {
    if (inFlight.current || notice.deadline <= performance.now()) return;
    inFlight.current = notice.sessionId;
    setPending(notice.sessionId);
    setFeedback(null);
    try {
      await invoke<void>("undo_short_session", { sessionId: notice.sessionId });
      if (active.current) {
        setNotices(rows => rows.filter(row => row.sessionId !== notice.sessionId));
        setFeedback("Session removed.");
      }
    } catch (failure: unknown) {
      if (active.current) setFeedback(formatInvokeError(failure));
    } finally {
      inFlight.current = null;
      if (active.current) {
        setPending(null);
        refreshRef.current();
      }
    }
  }

  return { notice: notices.length > 0 ? notices[0] : null, pending, feedback, undo };
}

export function ShortSessionNotice({ state, compact = false }: {
  state: ReturnType<typeof useShortSessionNotice>;
  compact?: boolean;
}) {
  const { notice, pending, feedback, undo } = state;
  if (!notice && !feedback) return null;
  return (
    <div className="short-session-notice" data-short-session-compact={compact ? "true" : "false"}>
      {notice && <span className="short-session-notice__receipt" data-short-session-id={notice.sessionId}>
        <span role="status" aria-atomic="true" title={notice.kind === "work" ? "Short work session saved" : "Short break saved"}>
          {notice.kind === "work" ? "Work" : "Break"} {notice.durationSeconds}s saved
        </span>
        <button type="button" disabled={pending !== null}
          aria-label={`Undo ${notice.durationSeconds} second ${notice.kind} session`}
          onClick={() => void undo(notice)}>{pending ? "Undoing…" : "Undo"}</button>
      </span>}
      {feedback && <span className="short-session-notice__feedback" role="status" title={feedback}>{feedback}</span>}
    </div>
  );
}

export function MainShortSessionNotice() {
  const state = useShortSessionNotice();
  return <div className="short-session-notice-main"><ShortSessionNotice state={state} /></div>;
}
