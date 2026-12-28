import { useLayoutEffect, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import { getSharedTitleDraft, replaceSharedTitleDraft, getSharedSubtaskTitleDraft, replaceSharedSubtaskTitleDraft, getSharedMetricDraft, replaceSharedMetricDraft, type SharedMetricField, type SharedTitleDraft, type UpdateListBoardTaskTitleRequest } from "./listBoardApi";
import { createSharedDraftWriter } from "./noteDraft";
import { getSharedScheduleDraft, replaceSharedScheduleDraft, type SharedScheduleField } from "./taskScheduleApi";

type Binding = { taskId: string; listId: string; saved: string; subtaskId?: string | null; metric?: SharedMetricField; scheduleField?: SharedScheduleField };
const recoveryKey = (binding: Binding) => JSON.stringify([binding.taskId, binding.scheduleField !== undefined ? ["schedule", binding.scheduleField] : binding.metric !== undefined ? ["metric", binding.metric] : binding.subtaskId === undefined ? ["task"] : ["subtask", binding.subtaskId]]);
type View = { key: string; text: string; saved: string; base: string; conflict: boolean; ready: boolean; error: string | null };
type Session = {
  identity: Binding;
  view: View;
  writer: ReturnType<typeof createSharedDraftWriter<SharedTitleDraft>> | null;
  busy: boolean;
  generation: number;
  local?: SharedTitleDraft;
  divergent: boolean;
};

// Retain unacknowledged edits in this realm. Native memory owns the shared copy.
const recovery = new Map<string, SharedTitleDraft>();
const pendingStages = new Map<string, Promise<unknown>>();
const same = (a: SharedTitleDraft, b: SharedTitleDraft) => a.base === b.base && a.text === b.text;

export function useSharedTitleDraft(binding: Binding | null) {
  const key = binding ? JSON.stringify([recoveryKey(binding), binding.listId]) : "";
  const current = useRef<Session | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const publish = (session: Session, patch: Partial<View>) => {
    session.view = { ...session.view, ...patch };
    if (current.current === session) setView(session.view);
  };
  const retain = (session: Session, copy: SharedTitleDraft) => {
    session.local = copy;
    recovery.set(recoveryKey(session.identity), copy);
  };
  const retire = (session: Session, copy = session.local) => {
    if (copy && recovery.get(recoveryKey(session.identity)) === copy) recovery.delete(recoveryKey(session.identity));
    if (session.local === copy) session.local = undefined;
  };
  const trackStage = (session: Session, value: SharedTitleDraft | null) => {
    const field = recoveryKey(session.identity);
    const promise = session.writer!.stage(value);
    pendingStages.set(field, promise);
    const retire = () => { if (pendingStages.get(field) === promise) pendingStages.delete(field); };
    void promise.then(retire, retire);
    return promise;
  };
  const reconcile = async (session: Session) => {
    if (session.busy) return;
    const generation = ++session.generation;
    try {
      await session.writer?.settled();
      await pendingStages.get(recoveryKey(session.identity))?.catch(() => undefined);
      const { taskId, listId, subtaskId, metric, scheduleField } = session.identity;
      const result = scheduleField !== undefined ? await getSharedScheduleDraft(taskId, listId, scheduleField)
        : metric !== undefined ? await getSharedMetricDraft(taskId, listId, metric)
        : subtaskId === undefined
        ? await getSharedTitleDraft(taskId, listId)
        : await getSharedSubtaskTitleDraft(taskId, listId, subtaskId);
      if (current.current !== session || generation !== session.generation || session.busy) return;
      if (result.taskId !== taskId || result.listId !== listId
        || (scheduleField !== undefined && (!("scheduleField" in result) || result.scheduleField !== scheduleField))
        || (metric !== undefined && (!("metric" in result) || result.metric !== metric))
        || (subtaskId !== undefined && (!("subtaskId" in result) || result.subtaskId !== subtaskId))) {
        throw new Error("Mismatched title draft identity");
      }
      const local = session.local ?? recovery.get(recoveryKey(session.identity));
      const remote = result.slot.draft;
      const selected = local ?? remote;
      session.divergent = Boolean(local && (!remote || !same(local, remote)));
      session.writer = createSharedDraftWriter(result.slot, (revision, value) => scheduleField !== undefined ? replaceSharedScheduleDraft(taskId, listId, scheduleField, revision, value)
        : metric !== undefined ? replaceSharedMetricDraft(taskId, listId, metric, revision, value)
        : subtaskId === undefined
        ? replaceSharedTitleDraft(taskId, revision, value)
        : replaceSharedSubtaskTitleDraft(taskId, listId, subtaskId, revision, value));
      if (local && remote && same(local, remote)) retire(session, local);
      publish(session, {
        text: selected?.text ?? result.savedTitle,
        saved: result.savedTitle,
        base: selected?.base ?? result.savedTitle,
        conflict: session.divergent || Boolean(selected && selected.base !== result.savedTitle),
        ready: true,
        error: null,
      });
    } catch (failure) {
      if (current.current === session && generation === session.generation) publish(session, { error: formatInvokeError(failure) });
    }
  };

  useLayoutEffect(() => {
    if (!binding) {
      current.current = null;
      setView(null);
      setBusy(false);
      return;
    }
    const local = recovery.get(recoveryKey(binding));
    const session: Session = {
      identity: binding,
      view: { key, text: local?.text ?? binding.saved, saved: binding.saved, base: local?.base ?? binding.saved, conflict: false, ready: false, error: null },
      writer: null,
      busy: false,
      generation: 0,
      local,
      divergent: false,
    };
    current.current = session;
    setView(session.view);
    setBusy(false);
    void reconcile(session);
    const focus = () => { void reconcile(session); };
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      ++session.generation;
      if (current.current === session) current.current = null;
    };
    // Identity, not incidental board refreshes, owns the editing session.
  }, [key]);

  useLayoutEffect(() => {
    const session = current.current;
    if (session && binding && session.view.key === key && binding.saved !== session.view.saved) {
      void reconcile(session);
    }
  }, [key, binding?.saved]);

  const change = (text: string) => {
    const session = current.current;
    if (!session?.writer || session.busy || session.view.key !== key || !session.view.ready) return;
    ++session.generation;
    const copy = { base: session.view.base, text };
    retain(session, copy);
    publish(session, { text });
    if (session.view.conflict || session.view.error) return;
    const staged = session.identity.subtaskId === null && text === "" ? null : copy;
    void trackStage(session, staged).then(() => retire(session, copy)).catch(failure => {
      if (session.local === copy) publish(session, { error: formatInvokeError(failure), conflict: true });
    });
  };

  const keep = () => {
    const session = current.current;
    if (!session?.writer || session.busy || !session.view.ready) return;
    if (session.view.error) { void reconcile(session); return; }
    session.divergent = false;
    publish(session, { base: session.view.saved, conflict: false });
    change(session.view.text);
  };

  const discard = async (): Promise<boolean> => {
    const session = current.current;
    if (!session || session.busy || session.view.key !== key) return false;
    // A failed initial read may be closed without deleting unknown shared data.
    if (!session.writer) return true;
    if (session.view.error) { void reconcile(session); return false; }
    session.busy = true;
    setBusy(true);
    ++session.generation;
    try {
      if (!session.divergent) await trackStage(session, null);
      retire(session);
      if (current.current === session) {
        publish(session, { text: session.view.saved, base: session.view.saved, conflict: false, error: null });
      }
      return current.current === session;
    } catch (failure) {
      publish(session, { error: formatInvokeError(failure), conflict: true });
      return false;
    } finally {
      session.busy = false;
      if (current.current === session) setBusy(false);
    }
  };

  const prepareSave = async (submittedText?: string): Promise<{ request: UpdateListBoardTaskTitleRequest; committed: () => void } | null> => {
    const session = current.current;
    if (!session?.writer || session.busy || session.view.key !== key || !session.view.ready || session.view.conflict || session.view.error) return null;
    const copy = { base: session.view.base, text: submittedText ?? session.view.text };
    retain(session, copy);
    ++session.generation;
    session.busy = true;
    setBusy(true);
    try {
      const revision = await trackStage(session, copy);
      retire(session, copy);
      if (current.current !== session) return null;
      return {
        request: { taskId: session.identity.taskId, listId: session.identity.listId, expectedTitle: copy.base, title: copy.text.trim(), draftRevision: revision },
        committed: () => {
          retire(session, copy);
          if (current.current !== session) return;
          // The commit rotates the native slot revision. Do not send further
          // changes with the pre-commit writer while the new slot is read.
          session.writer = null;
          const saved = session.identity.subtaskId === null ? "" : copy.text.trim();
          publish(session, { text: saved, saved, base: saved, ready: false, error: null, conflict: false });
          void reconcile(session);
        },
      };
    } catch (failure) {
      publish(session, { error: formatInvokeError(failure), conflict: true });
      return null;
    } finally {
      session.busy = false;
      if (current.current === session) setBusy(false);
    }
  };

  return {
    ...(view?.key === key ? view : { key, text: binding?.saved ?? "", saved: binding?.saved ?? "", base: binding?.saved ?? "", ready: false, conflict: false, error: null }),
    busy, change, keep, discard, prepareSave,
    refresh: () => {
      const session = current.current;
      if (session?.view.key === key) void reconcile(session);
    },
  };
}
