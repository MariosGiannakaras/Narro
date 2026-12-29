import { invoke } from "@tauri-apps/api/core";
import { emitBoardInvalidated } from "./boardInvalidation";
import type { PlanningLaneToken } from "./listBoardApi";

export type Priority = "asap" | "later" | "week" | "backlog";

export type MatrixRow = {
  taskId: string;
  listId: string;
  updatedAt: string;
  priority: Priority | null;
  manualLane: PlanningLaneToken;
  effectiveLane: PlanningLaneToken;
  protectedLane: boolean;
  active: boolean;
};
export type MatrixChoice = {
  taskId: string;
  updatedAt: string;
  priority: Priority | null;
  manualOnly: boolean;
};
export type MatrixSnapshot = {
  rows: MatrixRow[];
  version: string;
  undo: string | null;
};

export function getMatrix(displayTimezone: string) {
  return invoke<MatrixSnapshot>("get_matrix", { displayTimezone });
}

export async function applyMatrix(displayTimezone: string, version: string, choices: MatrixChoice[]) {
  const snapshot = await invoke<MatrixSnapshot>("apply_matrix", { displayTimezone, version, choices });
  void emitBoardInvalidated();
  return snapshot;
}

export async function undoMatrix(displayTimezone: string, version: string, token: string) {
  const snapshot = await invoke<MatrixSnapshot>("undo_matrix", { displayTimezone, version, token });
  void emitBoardInvalidated();
  return snapshot;
}
