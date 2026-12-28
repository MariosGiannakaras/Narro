import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";

export const TASK_HISTORY_REPORT_EVENT = "task-history-view-in-reports";
export async function openTaskHistoryInReports(taskId: string) {
  await invoke("main_window_show");
  await invoke("main_window_focus");
  await emitTo("main", TASK_HISTORY_REPORT_EVENT, { taskId });
}
