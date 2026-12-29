import { useEffect, useRef, useState } from "react";
import { listenForBoardInvalidation } from "./boardInvalidation";
import { changeCalendar, getCalendar, type CalendarAction, type CalendarSnapshot } from "./calendarApi";
import { listCalendarOverlays, type CalendarOverlay } from "./calendarOverlays";
import { formatInvokeError } from "./diagnosticApi";
import type { ListBoardSnapshot } from "./listBoardApi";

export type Request = { action: CalendarAction; version: string; zone: string };

export function useCalendarData(board: ListBoardSnapshot, start: string, end: string) {
  const zone = board.displayTimezone;
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [overlays, setOverlays] = useState<CalendarOverlay[]>([]);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [overlap, setOverlap] = useState<Request | null>(null);
  const [undo, setUndo] = useState<Request | null>(null);
  const [retry, setRetry] = useState(0);
  const refresh = () => setRetry(n => n + 1);
  const lock = useRef(false);
  const serial = useRef(0);
  const owner = useRef(zone);
  owner.current = zone;

  useEffect(() => {
    setSnapshot(null);
    setUndo(null);
    setOverlap(null);
    setStatus("");
  }, [zone]);
  useEffect(() => {
    setOverlays([]);
  }, [zone, start, end]);
  useEffect(() => {
    const request = ++serial.current;
    if (lock.current) return;
    void Promise.all([getCalendar(zone), listCalendarOverlays(start, end, zone)])
      .then(([next, events]) => {
        if (serial.current !== request) return;
        setSnapshot(next);
        setOverlays(events);
        setReadError("");
      })
      .catch(failure => {
        if (serial.current === request) setReadError(formatInvokeError(failure));
      });
    return () => { ++serial.current; };
  }, [board, start, end, retry, zone]);
  useEffect(() => {
    const listener = listenForBoardInvalidation(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      void listener.then(stop => stop()).catch(() => {});
    };
  }, []);

  async function save(request: Request, allowOverlap = false) {
    if (lock.current || readError) return false;
    if (request.zone !== owner.current || request.version !== snapshot?.version) {
      setError("Calendar changed. Review the current blocks before continuing.");
      return false;
    }
    ++serial.current;
    lock.current = true;
    setBusy(true);
    setStatus("");
    setError("");
    setOverlap(null);
    try {
      const { action, version } = request;
      const result = await changeCalendar(zone, version, action, allowOverlap);
      if (zone !== owner.current) return false;
      if (result.overlap) {
        setOverlap(request);
        return false;
      }
      setSnapshot(result.snapshot);
      setUndo(result.undo ? { action: { kind: "undo", token: result.undo }, version: result.snapshot.version, zone } : null);
      setStatus(({ move: "Block moved.", create: "Task created.", add: "Block added.", remove: "Block removed.", undo: "Change undone." })[action.kind]);
      return true;
    } catch (failure) {
      setError(formatInvokeError(failure));
      return false;
    } finally {
      setBusy(false);
      lock.current = false;
      refresh();
    }
  }
  return { snapshot, overlays, readError, refresh, error, setError, status, busy, save, undo, overlap, setOverlap };
}
