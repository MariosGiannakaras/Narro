import { invoke } from "@tauri-apps/api/core";

export type CalendarOverlay = {
  id: string;
  kind: "prediction" | "habit" | "actual";
  listId: string;
  title: string;
  day: string;
  startMs: number | null;
  minute: number | null;
  durationMinutes: number | null;
  taskId: string | null;
  parentTaskId: string | null;
  completed: boolean;
  color: string | null;
};

/** Inclusive display dates. Predictions and habit slots are view-only. */
export function listCalendarOverlays(start: string, end: string, displayTimezone: string): Promise<CalendarOverlay[]> {
  return invoke("list_calendar_overlays", { start, end, displayTimezone });
}
