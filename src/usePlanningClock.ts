import { useLayoutEffect, useRef, useState } from "react";
import { getListBoardSnapshot, type ListBoardRequestTarget, type ListBoardSnapshot } from "./listBoardApi";
import { watchPlanningClock } from "./planningClock";

/** Share the owner's revision fence with invalidation and mutation readbacks.
 * A clock read changes only the projection, never selection or editor state. */
export function usePlanningClock(
  snapshot: ListBoardSnapshot | null,
  target: ListBoardRequestTarget,
  revision: { current: number },
  paused: boolean,
  accept: (fresh: ListBoardSnapshot) => void,
  focus = false,
) {
  const publish = useRef(accept);
  useLayoutEffect(() => { publish.current = accept; });
  const [failure, setFailure] = useState<ListBoardSnapshot | null>(null);
  const listId = target.kind === "list" ? target.id : null;
  useLayoutEffect(() => {
    const at = snapshot?.nextPlanningTransitionMs;
    if (!snapshot || at == null || !Number.isSafeInteger(at) || paused
      || snapshot.target.id !== listId) return;
    let disposed = false;
    const stop = watchPlanningClock(at, async () => {
      const current = ++revision.current;
      try {
        const fresh = await getListBoardSnapshot(listId === null ? { kind: "all" } : { kind: "list", id: listId }, focus);
        if (disposed || revision.current !== current) return false;
        setFailure(null);
        publish.current(fresh);
        return true;
      } catch {
        if (!disposed && revision.current === current) setFailure(snapshot);
        return false;
      }
    });
    return () => { disposed = true; stop(); };
  }, [snapshot, listId, revision, paused, focus]);
  return failure && failure === snapshot ? "Schedule refresh failed. Refocus this window to retry." : null;
}
