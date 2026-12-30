import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CalendarAction, CalendarBlock } from "./calendarApi";
import { calendarClock, initialDuration, minuteHeight, minuteMs, snapInstant, type DayRange } from "./calendarLayout";
import type { ListBoardTask } from "./listBoardApi";

type Source =
  | { kind: "new"; at: number }
  | { kind: "add"; task: ListBoardTask }
  | { kind: "move" | "resize"; block: CalendarBlock; grabMinutes: number };
type Preview = { startMs: number; minutes: number } | "remove";

export function useCalendarDrag(
  ranges: DayRange[],
  clock: ReturnType<typeof calendarClock>,
  drop: (action: CalendarAction) => void,
  disabled: boolean,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const ignoreClick = useRef(false);
  useEffect(() => () => stop.current?.(), [ranges, clock, disabled]);

  function begin(event: ReactPointerEvent<HTMLElement>, source: Source) {
    if (disabled || event.button !== 0 || !event.isPrimary || stop.current) return;
    event.stopPropagation();
    const scroll = scroller.current;
    if (!scroll) return;
    ignoreClick.current = false;
    const id = event.pointerId;
    const x = event.clientX, y = event.clientY;
    let px = x, py = y, moved = false, frame = 0;
    let current: Preview | null = null;
    function locate(): Preview | null {
      const target = document.elementFromPoint(px, py);
      if (target?.closest("[data-calendar-unplace]") && source.kind === "move") return "remove";
      const column = target?.closest<HTMLElement>("[data-calendar-day]");
      if (!column) return null;
      const range = ranges.find(value => value.day === column.dataset.calendarDay);
      if (!range || range.startMs === range.endMs) return null;
      const pos = py - column.getBoundingClientRect().top;
      const at = snapInstant(range, pos, source.kind === "resize" || source.kind === "new");
      if (source.kind === "new") {
        return { startMs: Math.min(source.at, at), minutes: Math.min(1440, Math.max(15, Math.abs(at - source.at) / minuteMs)) };
      }
      if (source.kind === "add") return { startMs: at, minutes: initialDuration(source.task.estSeconds) };
      if (source.kind === "resize") return {
        startMs: source.block.startMs,
        minutes: Math.max(15, Math.min(1440, Math.round((at - source.block.startMs) / (15 * minuteMs)) * 15)),
      };
      return { startMs: snapInstant(range, pos - source.grabMinutes * minuteHeight), minutes: source.block.minutes };
    }
    const paint = () => {
      const rect = scroll.getBoundingClientRect();
      const speed = (p: number, min: number, max: number) => p < min || p > max ? 0
        : p < min + 36 ? -10 : p > max - 36 ? 10 : 0;
      const dx = speed(px, rect.left, rect.right), dy = speed(py, rect.top, rect.bottom);
      if (dx || dy) scroll.scrollBy(dx, dy);
      const next = locate();
      if (next !== current && (!next || next === "remove" || !current || current === "remove"
        || next.startMs !== current.startMs || next.minutes !== current.minutes)) {
        current = next;
        setPreview(next);
      }
      frame = requestAnimationFrame(paint);
    };
    function pointerMove(e: PointerEvent) {
      if (e.pointerId !== id) return;
      px = e.clientX;
      py = e.clientY;
      if (!moved && Math.hypot(px - x, py - y) > 4) {
        moved = true;
        paint();
      }
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== id) return;
      px = e.clientX;
      py = e.clientY;
      const placement = moved ? locate() : null;
      cancel();
      if (moved) {
        ignoreClick.current = true;
        window.setTimeout(() => { ignoreClick.current = false; }, 0);
      }
      if (!placement) return;
      if (placement === "remove") {
        if (source.kind === "move") drop({ kind: "remove", id: source.block.id });
        return;
      }
      const slot = { ...clock.local(placement.startMs), minutes: placement.minutes };
      if (source.kind === "new") drop({ kind: "create", listId: "", title: "", ...slot });
      else if (source.kind === "add") drop({ kind: "add", taskId: source.task.id, updatedAt: source.task.updatedAt!, ...slot });
      else if (source.block.startMs !== placement.startMs || source.block.minutes !== placement.minutes) {
        drop({ kind: "move", id: source.block.id, ...slot });
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    }
    function pointerCancel(e: PointerEvent) {
      if (e.pointerId === id) cancel();
    }
    function cancel() {
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", pointerCancel);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      cancelAnimationFrame(frame);
      stop.current = null;
      setPreview(null);
    }
    stop.current = cancel;
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", pointerCancel);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
  }
  return { begin, scroller, preview, ignoreClick };
}
