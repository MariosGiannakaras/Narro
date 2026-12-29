import { invoke } from "@tauri-apps/api/core";
import { emitBoardInvalidated } from "./boardInvalidation";

export type CalendarBlock = {
  id: string;
  taskId: string;
  startMs: number;
  endMs: number;
  day: string;
  time: string;
  offset: string;
  minutes: number;
};

export type CalendarSnapshot = {
  blocks: CalendarBlock[];
  lists: { id: string; title: string }[];
  version: string;
};

type Placement = { day: string; time: string; minutes: number; offset?: string };
export type CalendarAction =
  | ({ kind: "create"; listId: string; title: string } & Placement)
  | ({ kind: "add"; taskId: string; updatedAt: string } & Placement)
  | ({ kind: "move"; id: string } & Placement)
  | { kind: "remove"; id: string }
  | { kind: "undo"; token: string };

export type CalendarResult = { snapshot: CalendarSnapshot; overlap: boolean; undo: string | null };

export function getCalendar(displayTimezone: string) {
  return invoke<CalendarSnapshot>("get_calendar", { displayTimezone });
}

export async function changeCalendar(displayTimezone: string, version: string, action: CalendarAction, allowOverlap = false) {
  const result = await invoke<CalendarResult>("change_calendar", { displayTimezone, version, action, allowOverlap });
  if (!result.overlap) void emitBoardInvalidated();
  return result;
}
