// Mounted production controls with two independent React owners and a shared
// native IPC stub. Native transaction/registry tests own durable SQLite proof;
// this fixture covers transport ordering, input admission and render recovery.
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { HistoryUndoControl } from "./HistoryUndoControl";
import { TaskHistoryPopover } from "./TaskHistoryPopover";
import type { SessionHistoryRow } from "./reportsApi";
import { emitBoardInvalidated } from "./boardInvalidation";

type Notice = {
  token: string;
  sessionId: string | null;
  taskId: string | null;
  operation: "add" | "edit" | "delete" | "adjustment" | "split" | "move";
  taskIds?: string[];
};

export async function runHistoryUndoRegression(container: HTMLElement) {
  function check(condition: unknown, detail: string): void {
    if (!condition) throw new Error("D24.6 mounted Undo: " + detail);
  }
  async function waitFor(condition: () => unknown, detail: string) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    throw new Error("D24.6 mounted Undo timeout: " + detail);
  }
  const taskId = "71111111-1111-4111-8111-111111111111";
  const otherTask = "71111111-1111-4111-8111-111111111112";
  const sessionId = "72111111-1111-4111-8111-111111111111";
  const notice = (token: string, operation: Notice["operation"], task = taskId): Notice =>
    ({ token, operation, taskId: task, sessionId: operation === "adjustment" ? null : sessionId });
  let latest: Notice | null = notice("old-edit", "edit");
  let holdNextRead = false;
  const heldReads: Array<() => void> = [];
  let holdUndo = false;
  const heldUndo: Array<() => void> = [];
  let holdRefresh = false;
  const heldRefresh: Array<() => void> = [];
  const attempts: string[] = [];
  const pendingChanges: boolean[] = [];
  const commits: Array<string | null> = [];
  const row: SessionHistoryRow = {
    session: { id: sessionId, taskId, kind: "work", source: "manual", durationSeconds: "60",
      startedAt: "2026-09-04T10:00:00Z", endedAt: "2026-09-04T10:01:00Z",
      createdAt: "2026-09-04T10:02:00Z", updatedAt: "2026-09-04T10:02:00Z" },
    originalSource: "manual", legacy: false, requiresContinuousReplacement: false, unallocatedSeconds: "0", intervals: [{ id:"1",startedAt:"2026-09-04T10:00:00Z",endedAt:"2026-09-04T10:01:00Z",elapsedMs:"60000",creditedSeconds:"60",observed:true }],
  };
  let historyRows: SessionHistoryRow[] = [row];
  let deleted = 0;
  let splitWrites=0, moveWrites=0;
  const movePreview = {sessionId,expectedUpdatedAt:row.session.updatedAt,sourceTaskId:taskId,destinationTaskId:otherTask,sourceTaskVersion:"v1",destinationTaskVersion:"v2",sourceBeforeSeconds:"45",sourceAfterSeconds:"0",destinationBeforeSeconds:"10",destinationAfterSeconds:"70",sourceBalanceSeconds:"-15",destinationBalanceSeconds:"0",floorDeltaSeconds:"15"};
  let mockVersion = 0;
  const callbacks = new Map<number, (payload: unknown) => void>();
  const listeners = new Map<number, string>();
  let nextCallback = 0;
  const native = window as unknown as {
    __TAURI_INTERNALS__: { transformCallback: (callback: (value: unknown) => void) => number;
      invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (event: string, id: number) => void };
  };
  const oldNative = native.__TAURI_INTERNALS__;
  const oldEvent = native.__TAURI_EVENT_PLUGIN_INTERNALS__;
  function broadcast() {
    for (const [id,event] of [...listeners]) if (event === "board-data-invalidated") {
      callbacks.get(id)?.({ event, id, payload: null });
    }
  }
  native.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, id) => { listeners.delete(id); } };
  native.__TAURI_INTERNALS__ = {
    transformCallback(callback) { callbacks.set(++nextCallback, callback); return nextCallback; },
    async invoke(command, args = {}) {
      if (command === "plugin:event|listen") {
        const id = Number(args.handler); listeners.set(id,String(args.event)); return id;
      }
      if (command === "plugin:event|emit") { broadcast(); return; }
      if (command === "plugin:event|unlisten") { listeners.delete(Number(args.eventId)); return; }
      if (command === "get_history_undo") {
        const captured = latest;
        if (holdNextRead) {
          holdNextRead = false;
          return new Promise(resolve => heldReads.push(() => resolve(captured)));
        }
        return captured;
      }
      if (command === "undo_history_mutation") {
        const token = String(args.token); attempts.push(token);
        if (latest?.token !== token) throw new Error("History has changed");
        // Shared stub commits one exact receipt, independent of callback order.
        const operation = latest!.operation;
        latest = null;
        if ((operation === "delete" && token.startsWith("popover-delete-")) || operation === "split" || operation === "move") historyRows = [row];
        if (holdUndo) await new Promise<void>(resolve => heldUndo.push(resolve));
        broadcast();
        return;
      }
      if (command === "get_task_time_history") {
        check(args.taskId === taskId, "history read retargeted task");
        return { taskId, timeTakenSeconds: historyRows.length ? "60" : "0", sessions: [...historyRows], adjustments: [] };
      }
      if (command === "delete_report_session") {
        check(args.sessionId === sessionId && args.expectedUpdatedAt === row.session.updatedAt,
          "delete did not use exact captured session/version");
        deleted++;
        historyRows = [];
        latest = notice("popover-delete-" + ++mockVersion, "delete");
        // Intentionally lose the native invalidation. The local committed
        // callback must still refresh the authoritative receipt and history.
        return row.session;
      }
      if (command==="get_history_move_targets") return [{taskId:otherTask,title:"Destination",listTitle:"Other"}];
      if (command==="preview_report_session_move") {
        check(args.destinationTaskId===otherTask && args.expectedUpdatedAt===row.session.updatedAt,"move preview retargeted");
        return movePreview;
      }
      if (command==="split_report_session") {
        check(args.sessionId===sessionId && args.expectedUpdatedAt===row.session.updatedAt
          && Date.parse(String(args.splitAt))===Date.parse("2026-09-04T10:00:30Z"),"split not bound to exact captured row/cut");
        splitWrites++;
        const left={...row,session:{...row.session,durationSeconds:"30",endedAt:"2026-09-04T10:00:30Z"}};
        historyRows=[left,{...row,session:{...row.session,id:sessionId+"-right",durationSeconds:"30",startedAt:"2026-09-04T10:00:30Z"}}];
        latest=notice("split-"+splitWrites,"split");
        return left.session;
      }
      if(command==="move_report_session"){
        check(args.sessionId===sessionId && args.destinationTaskId===otherTask && args.confirmFloor===true
          && JSON.stringify(args.preview)===JSON.stringify(movePreview),"move omitted explicit native preview confirmation");
        moveWrites++;historyRows=[];latest={...notice("move-"+moveWrites,"move"),taskIds:[taskId,otherTask]};
        return {...row.session,taskId:otherTask,affectedTaskIds:[taskId,otherTask]};
      }
      throw new Error("Unexpected history regression IPC " + command);
    },
  };
  const mainHost = document.createElement("section");
  const focusHost = document.createElement("section");
  container.append(mainHost, focusHost);
  const main = createRoot(mainHost), focus = createRoot(focusHost);
  let localKey = 0;
  let rootsMounted = true;
  const button = (host: HTMLElement, label: string) =>
    host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]');
  const render = () => flushSync(() => {
    main.render(<HistoryUndoControl refreshKey={localKey} />);
    focus.render(<HistoryUndoControl taskId={taskId}
      onPendingChange={pending => pendingChanges.push(pending)}
      onCommitted={async id => {
        commits.push(id);
        if (holdRefresh) await new Promise<void>(resolve => heldRefresh.push(resolve));
      }} />);
  });
  const clickText = (host: ParentNode, text: string) => {
    const target = Array.from(host.querySelectorAll<HTMLButtonElement>("button"))
      .find(node => node.textContent?.trim() === text);
    check(target && !target.disabled, "missing enabled button " + text);
    target!.click();
  };
  try {
    render();
    await waitFor(() => button(mainHost,"Undo session edit") && button(focusHost,"Undo session edit"),"both independent owners initially read");
    latest = notice("new-adjustment","adjustment");
    // Simulate one WebView missing the native event. It may send the old
    // token, but must show the rejection and reload the newer receipt.
    button(focusHost,"Undo session edit")!.click();
    await waitFor(() => focusHost.querySelector('[role="alert"]') && button(focusHost,"Undo Time Taken adjustment"),
      "stale window reports conflict and refreshes");
    check(attempts.join(",") === "old-edit" && latest?.token === "new-adjustment" && commits.length === 0,
      "old token consumed or announced new mutation");
    await emitBoardInvalidated();
    await waitFor(() => button(mainHost,"Undo Time Taken adjustment"),"other owner refreshes same token");

    holdNextRead = true;
    await emitBoardInvalidated();
    await waitFor(() => heldReads.length === 1,"delayed old receipt response captured");
    latest = notice("new-delete","delete");
    await emitBoardInvalidated();
    await waitFor(() => button(mainHost,"Undo session deletion") && button(focusHost,"Undo session deletion"),
      "new response applied in both owners");
    heldReads.shift()!();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    check(button(mainHost,"Undo session deletion") && button(focusHost,"Undo session deletion"),"late old read replaced new token");

    holdUndo = true; holdRefresh = true;
    const before = attempts.length;
    const deleteUndo = button(focusHost,"Undo session deletion")!;
    deleteUndo.click(); deleteUndo.click();
    await waitFor(() => heldUndo.length === 1 && deleteUndo.disabled,"native Undo single flight");
    check(attempts.length === before + 1,"same-render repeated click sent duplicate native Undo");
    heldUndo.shift()!(); holdUndo = false;
    await waitFor(() => heldRefresh.length === 1 && !button(mainHost,"Undo session deletion"),"committed inverse refreshes other owner");
    check(pendingChanges[pendingChanges.length - 1] === true,"parent write gate released before post-commit refresh");
    heldRefresh.shift()!(); holdRefresh = false;
    await waitFor(() => pendingChanges[pendingChanges.length - 1] === false && !button(focusHost,"Undo session deletion"),"post-commit gate release");
    check(commits.length === 1 && commits[0] === taskId,"success announced wrong or duplicate task");

    latest = notice("other-task-add","add",otherTask);
    localKey++;
    render(); // no event: local refresh key must still read the new token
    await waitFor(() => button(mainHost,"Undo added session"),"local committed refresh with missing event");
    await emitBoardInvalidated();
    await waitFor(() => !button(focusHost,"Undo added session"),"task-scoped control excludes another task's receipt");
    flushSync(() => { main.unmount(); focus.unmount(); });
    rootsMounted = false;
    await waitFor(() => listeners.size === 0,"independent controls unregister listeners");

    // Exercise the real Board popover (not a stand-in for its save handler).
    // Focus/Done reuse this component. Delete's missing event must not hide Undo.
    latest = null;
    const pop = createRoot(mainHost);
    try {
      flushSync(() => pop.render(<TaskHistoryPopover taskId={taskId} value="00:01:00" surface="board" timeZone="UTC" />));
      mainHost.querySelector<HTMLButtonElement>('[data-task-metric="time_taken"]')!.click();
      const panel = () => document.querySelector<HTMLElement>(".task-history-popover");
      await waitFor(() => panel()?.querySelector(".task-history-popover__row"),"mounted history loads exact row");
      // Recovery without a native event: refresh on window focus, while keeping
      // the currently opened history and its exact task owner.
      historyRows = [];
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => panel()?.textContent?.includes("No recorded sessions."),"history missed-event focus recovery");
      historyRows = [row];
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => panel()?.querySelector(".task-history-popover__row"),"history focus read restores current row");
      const editButton = Array.from(panel()!.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.trim() === "Edit")!;
      editButton.focus();
      editButton.click();
      await waitFor(() => panel()?.querySelector('[data-session-history-editor] input') === document.activeElement,"nested history editor receives focus");
      const field = document.activeElement as HTMLInputElement;
      const previousValue = field.value;
      historyRows = [];
      await emitBoardInvalidated();
      await waitFor(() => panel()?.textContent?.includes("This session changed or was removed elsewhere."),"external removal retains captured editor");
      check(field.isConnected && field.value === previousValue && document.activeElement === field,"refresh discarded captured editor");
      field.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
      await waitFor(() => !panel()?.querySelector('[data-session-history-editor]') && document.activeElement === panel(),"removed opener falls back to history panel");
      historyRows = [row];
      await emitBoardInvalidated();
      await waitFor(() => panel()?.querySelector(".task-history-popover__row"),"history row returned");
      const deleteButton = Array.from(panel()!.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent?.trim() === "Delete")!;
      deleteButton.focus();
      deleteButton.click();
      await waitFor(() => panel()?.querySelector('[aria-label="Confirm session deletion"] button') === document.activeElement,"confirmation receives focus");
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
      await waitFor(() => !panel()?.querySelector('[aria-label="Confirm session deletion"]') && document.activeElement === deleteButton,"nested Escape restores actual opener");
      clickText(panel()!,"Delete");
      await waitFor(() => panel()?.querySelector('[aria-label="Confirm session deletion"]'),"inline delete confirmation");
      clickText(panel()!,"Delete session");
      await waitFor(() => panel()?.textContent?.includes("No recorded sessions.") && button(panel()!,"Undo session deletion"),
        "committed delete without event refreshes both receipt and history");
      check(deleted === 1,"delete did not commit exactly once");
      button(panel()!,"Undo session deletion")!.click();
      await waitFor(() => panel()?.querySelector(".task-history-popover__row")
        && panel()?.textContent?.includes("History restored.") && !button(panel()!,"Undo session deletion"),
        "mounted Undo restores deleted row and consumes token");
      clickText(panel()!,"Edit");
      await waitFor(()=>panel()?.querySelector('[data-session-history-editor]'),"shared editor mounted");
      clickText(panel()!,"Split");
      await waitFor(()=>Array.from(panel()!.querySelectorAll("button")).some(b=>b.textContent?.trim()==="Split session" && !b.disabled),"split mode ready");
      clickText(panel()!,"Split session");
      await waitFor(()=>splitWrites===1 && button(panel()!,"Undo session split"),"split commit and receipt refresh");
      button(panel()!,"Undo session split")!.click();
      await waitFor(()=>panel()?.querySelectorAll(".task-history-popover__row").length===1 && !button(panel()!,"Undo session split"),"split inverse restores one row");
      clickText(panel()!,"Edit");
      await waitFor(()=>panel()?.querySelector("[data-session-history-editor]"),"shared move editor mounted");
      clickText(panel()!,"Move");
      await waitFor(()=>panel()?.querySelector<HTMLSelectElement>('[aria-label="Destination task"]')?.options.length===2,"move destination catalog");
      const select=panel()!.querySelector<HTMLSelectElement>('[aria-label="Destination task"]')!;
      select.value=otherTask;select.dispatchEvent(new Event("change",{bubbles:true}));
      await waitFor(()=>panel()?.querySelector('[data-history-move-preview]'),"native move preview visible");
      const priorTheme=document.documentElement.dataset.theme;
      select.focus();
      try {
        for (const theme of ["light","dark"]) {
          document.documentElement.dataset.theme=theme;
          check(document.activeElement===select && select.value===otherTask && panel()?.querySelector('[data-history-move-preview]'),"theme change lost move selection, preview or focus");
        }
      } finally {
        if(priorTheme===undefined) delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme=priorTheme;
      }
      const moveButton=Array.from(panel()!.querySelectorAll("button")).find(b=>b.textContent?.trim()==="Move session")!;
      check(moveButton.disabled,"floor requires explicit confirmation");
      panel()!.querySelector<HTMLInputElement>('[data-history-move-preview] input')!.click();
      await waitFor(()=>!moveButton.disabled,"floor confirmation enables move");
      moveButton.click();
      await waitFor(()=>moveWrites===1 && button(panel()!,"Undo session move"),"move committed once, source sees receipt");
      button(panel()!,"Undo session move")!.click();
      await waitFor(()=>panel()?.querySelector(".task-history-popover__row") && !button(panel()!,"Undo session move"),"move inverse refreshes source");
    } finally { flushSync(() => pop.unmount()); }
    await waitFor(() => listeners.size === 0,"popover listeners cleaned");
    return { historyUndoLatestToken: true, historyUndoStaleRead: true, historyUndoSingleFlight: true,
      historyUndoLostEventRecovery: true, historyUndoMountedDeleteRestore: true, historySplitMoveSharedEditor: true, historyUndoListenerCleanup: true, historyPopoverFocusRecovery: true };
  } finally {
    if (rootsMounted) flushSync(() => { main.unmount(); focus.unmount(); });
    mainHost.remove(); focusHost.remove();
    native.__TAURI_INTERNALS__ = oldNative;
    native.__TAURI_EVENT_PLUGIN_INTERNALS__ = oldEvent;
  }
}
