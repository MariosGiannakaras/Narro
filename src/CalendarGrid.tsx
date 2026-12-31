import { useLayoutEffect, type CSSProperties, type MouseEvent } from "react";
import type { CalendarBlock } from "./calendarApi";
import type { CalendarOverlay } from "./calendarOverlays";
import { calendarClock, durationLabel, initialCalendarScrollTop, layoutDay, minuteHeight, minuteMs, minuteOfDay, snapInstant, type CalendarMode, type DayRange } from "./calendarLayout";
import type { ListBoardTask } from "./listBoardApi";
import type { useCalendarDrag } from "./useCalendarDrag";
import { formatVisibleTime } from "./dateTimeFormat";

type Props = {
  clock: ReturnType<typeof calendarClock>;
  ranges: DayRange[];
  mode: CalendarMode;
  cursor: string;
  now: number;
  tasks: Map<string, ListBoardTask>;
  blocks: CalendarBlock[];
  overlays: CalendarOverlay[];
  hours: { from: string; to: string } | null;
  drag: ReturnType<typeof useCalendarDrag>;
  disabled: boolean;
  selectDay: (day: string) => void;
  create: (at: number) => void;
  manage: (block: CalendarBlock) => void;
  edit: (task: ListBoardTask) => void;
  start: (task: ListBoardTask) => void;
};

const tint = (color?: string | null): CSSProperties => ({ "--cal-color": color || "var(--color-accent-solid)" } as CSSProperties);
const top = (at: number, range: DayRange) => (at - range.startMs) / minuteMs * minuteHeight;
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const overlayName = { actual: "Session", prediction: "Forecast", habit: "Habit" };

export function CalendarGrid({ clock, ranges, mode, cursor, now, tasks, blocks, overlays, hours, drag, disabled,
  selectDay, create, manage, edit, start }: Props) {
  const month = mode === "Month";
  const cols = month ? ranges.length / 6 : ranges.length;
  const today = clock.local(now).day;
  const capacity = hours ? minuteOfDay(hours.to) - minuteOfDay(hours.from) : 480;
  useLayoutEffect(() => {
    const scroller = drag.scroller.current;
    if (!scroller || month) return;
    const header = scroller.querySelector<HTMLElement>(".calendar-day-top");
    scroller.scrollTop = initialCalendarScrollTop(hours?.from ?? "08:00", scroller.clientHeight, header?.offsetHeight ?? 0);
  }, [month, drag.scroller]);
  function dayCell(range: DayRange) {
    const { day, startMs, endMs } = range;
    const minutes = (endMs - startMs) / minuteMs;
    const layout = layoutDay(range, blocks);
    const events = overlays.filter(event => event.day === day);
    const marks = [...tasks.values()].filter(task => !task.recurrenceRuleId &&
      ((task.doDisplayDate ?? task.scheduledLocalDate) === day || task.deadlineDisplayDate === day));
    const timed = layoutDay(range, events.flatMap(event => event.startMs === null ? [] : [{
      ...event, startMs: event.startMs, endMs: event.startMs + Math.max(1, event.durationMinutes ?? 15) * minuteMs,
    }]));
    const dayHead = (
      <header className="calendar-day-heading">
        <button type="button" aria-current={day === today ? "date" : undefined} onClick={() => selectDay(day)}>
          {dayLabel.format(new Date(day + "T00:00:00Z"))}
        </button>
        <span className="type-metadata" data-heavy={layout.demand > capacity || undefined}>
          {durationLabel(layout.demand)} / {durationLabel(capacity)}
          {layout.demand > layout.covered && <span> · {durationLabel(layout.covered)} covered</span>}
        </span>
      </header>
    );
    const notices = <>
      {marks.map(task =>
        <button type="button" key={task.id} className="calendar-chip" style={tint(task.listColor)} onClick={() => edit(task)}>
          {task.deadlineDisplayDate === day && <span title="Deadline">⚑ </span>}
          {(task.doDisplayDate ?? task.scheduledLocalDate) === day && "Do · "}
          {task.title}
        </button>)}
      {events.filter(event => month || event.startMs === null).map(event =>
        <div key={event.id} className="calendar-chip" data-kind={event.kind} style={tint(event.color)}>
          {overlayName[event.kind]} · {event.startMs !== null && formatVisibleTime(clock.local(event.startMs).time) + " · "}{event.title}
        </div>)}
    </>;
    if (month) return (
      <section key={day} className="calendar-month-cell" data-muted={!day.startsWith(cursor.slice(0, 7)) || undefined}>
        {dayHead}
        <div className="calendar-notices">
          {notices}
          {layout.rows.map(({ item }) => {
            const task = tasks.get(item.taskId)!;
            return <button key={item.id} type="button" className="calendar-chip" style={tint(task.listColor)}
              onClick={() => manage(item)}>{item.day === day ? formatVisibleTime(item.time) : "Continues"} · {task.title}</button>;
          })}
        </div>
      </section>
    );
    const at = (e: MouseEvent<HTMLElement>) => snapInstant(range, e.clientY - e.currentTarget.getBoundingClientRect().top);
    const preview = drag.preview && drag.preview !== "remove" ? drag.preview : null;
    const previewEnd = preview ? preview.startMs + preview.minutes * minuteMs : 0;
    return (
      <section key={day} className="calendar-day">
        <div className="calendar-day-top">{dayHead}
          <div className="calendar-notices">{notices}</div>
        </div>
        <div className="calendar-track" data-calendar-day={day} style={{ height: minutes * minuteHeight }}
          onPointerDown={e => { if (e.target === e.currentTarget) drag.begin(e, { kind: "new", at: at(e) }); }}
          onClick={e => { if (!disabled && e.target === e.currentTarget) create(at(e)); }}>
          {Array.from({ length: Math.ceil(minutes / 60) }, (_, index) => {
            const ms = startMs + index * 60 * minuteMs;
            const local = clock.local(ms);
            return <div key={ms} className="calendar-hour" style={{ top: top(ms, range), height: 60 * minuteHeight }}>
              {local.time}{minutes !== 1440 && " " + local.offset}
            </div>;
          })}
          {hours && Array.from({ length: Math.ceil(minutes / 15) }, (_, index) => {
            const ms = startMs + index * 15 * minuteMs;
            const local = clock.local(ms);
            return local.time < hours.from || local.time >= hours.to
              ? <div key={ms} className="calendar-off" style={{ top: top(ms, range), height: 15 * minuteHeight }} /> : null;
          })}
          {now > startMs && <div className="calendar-past" style={{ height: top(Math.min(now, endMs), range) }} />}
          {now >= startMs && now < endMs && <div className="calendar-now" style={{ top: top(now, range) }} />}
          {timed.rows.map(({ item, startMs: begin, endMs: end, column, columns }) => {
            const label = overlayName[item.kind] + " · " + item.title + " · " + durationLabel(item.durationMinutes ?? 0);
            const width = (layout.rows.length ? 28 : 85) / columns;
            return <div key={item.id} title={label} tabIndex={0} className="calendar-chip calendar-event" data-kind={item.kind}
              style={{ ...tint(item.color), top: top(begin, range), height: top(end, range) - top(begin, range),
                right: column * width + "%", width: width + "%" }}>{label}</div>;
          })}
          {layout.rows.map(({ item, startMs: begin, endMs: end, column, columns }) => {
            const task = tasks.get(item.taskId)!;
            const width = (timed.rows.length ? 70 : 98) / columns;
            const info = formatVisibleTime(item.time) + " " + item.offset + " · " + durationLabel(item.minutes);
            return <div key={item.id} className="calendar-chip calendar-block"
              data-completed={Boolean(task.completedAt) || undefined} data-calendar-block={item.id}
              style={{ ...tint(task.listColor), top: top(begin, range), height: top(end, range) - top(begin, range),
                left: column * width + "%", width: width + "%" }}
              onPointerDown={e => !task.completedAt && drag.begin(e, { kind: "move", block: item,
                grabMinutes: (e.clientY - e.currentTarget.getBoundingClientRect().top) / minuteHeight })}>
              <button type="button" title={task.title + " · " + info} className="calendar-title" onClick={() => edit(task)}>
                {task.deadlineDisplayDate && "⚑ "}{task.title}
              </button>
              <button className="calendar-manage" type="button" aria-label={"Manage block for " + task.title}
                onPointerDown={e => e.stopPropagation()} onClick={() => manage(item)}>…</button>
              <div className="type-metadata">{info}</div>
              {!task.completedAt && <button type="button" onPointerDown={e => e.stopPropagation()} disabled={disabled}
                onClick={() => start(task)}>Start</button>}
              {!task.completedAt && end === item.endMs && <span className="calendar-resize" title="Drag to resize"
                onPointerDown={e => drag.begin(e, { kind: "resize", block: item, grabMinutes: 0 })} />}
            </div>;
          })}
          {preview && preview.startMs < endMs && previewEnd > startMs &&
            <div className="calendar-preview" style={{ top: top(Math.max(startMs, preview.startMs), range),
              height: (Math.min(endMs, previewEnd) - Math.max(startMs, preview.startMs)) / minuteMs * minuteHeight }}>
              {clock.local(preview.startMs).time} · {durationLabel(preview.minutes)}
            </div>}
        </div>
      </section>
    );
  }
  return <div ref={drag.scroller} className="calendar-scroll">
    <div key={mode} className="calendar-grid" data-mode={mode}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(${month ? "8rem" : "9rem"}, 1fr))` }}>
      {ranges.map(dayCell)}
    </div>
  </div>;
}
