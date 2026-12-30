import { ActionIcon } from "./ActionIcon";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatInvokeError } from "./diagnosticApi";
import {
  createListBoardSubtask,
  deleteListBoardSubtask,
  getFocusBoardSnapshot,
  reorderListBoardSubtasks,
  setListBoardSubtaskCompletion,
  updateListBoardSubtaskTitle,
  type BoardSubtask,
  type BoardSubtaskSnapshot,
  type ListBoardRequestTarget,
  type ListBoardTask,
} from "./listBoardApi";
import { Tooltip } from "./overlayPrimitives";
import { useSubtaskProjection } from "./useSubtaskProjection";
import { TaskSubtasks, SubtaskDraftNotice, type TaskSubtasksModel } from "./TaskSubtasks";
import { useSharedTitleDraft } from "./useSharedTitleDraft";

type FocusLiveSubtasksProps = {
  task: ListBoardTask;
  target: ListBoardRequestTarget;
  fixtureMode: boolean;
  fixtureSnapshot?: BoardSubtaskSnapshot | null;
  fixtureExpanded?: boolean;
  presentation?: "panel" | "floating";
  expanded?: boolean;
  contentInert?: boolean;
  interactionPending?: boolean;
  onExpandedChange?: (expanded: boolean) => boolean | void | Promise<boolean | void>;
  onTaskProjection?: (task: ListBoardTask) => void;
};

function progressState(task: ListBoardTask, snapshot: BoardSubtaskSnapshot | null) {
  const total = snapshot?.subtasks.length ?? task.subtaskTotalCount ?? 0;
  const completed = snapshot
    ? snapshot.subtasks.filter((subtask) => subtask.completedAt !== null).length
    : task.subtaskCompletedCount ?? 0;
  const clampedTotal = Math.max(0, total);
  const clampedCompleted = Math.min(Math.max(0, completed), clampedTotal);
  const percent = clampedTotal === 0 ? 0 : Math.round((clampedCompleted / clampedTotal) * 100);
  return { total: clampedTotal, completed: clampedCompleted, percent };
}

function movedOrder(subtasks: BoardSubtask[], subtaskId: string, direction: "up" | "down") {
  const expectedOrder = subtasks.map((subtask) => subtask.id);
  const index = expectedOrder.indexOf(subtaskId);
  if (index < 0) return null;
  const nextIndex = direction === "up" ? index - 1 : index + 1;
  if (nextIndex < 0 || nextIndex >= expectedOrder.length) return null;
  const orderedIds = [...expectedOrder];
  [orderedIds[index], orderedIds[nextIndex]] = [orderedIds[nextIndex], orderedIds[index]];
  return { expectedOrder, orderedIds };
}

export function FocusLiveSubtasks({
  task,
  target,
  fixtureMode,
  fixtureSnapshot = null,
  fixtureExpanded = false,
  presentation = "panel",
  expanded: controlledExpanded,
  contentInert = false,
  interactionPending = false,
  onExpandedChange,
  onTaskProjection,
}: FocusLiveSubtasksProps) {
  const mountedRef = useRef(true);
  const [internalExpanded, setInternalExpanded] = useState(fixtureMode && fixtureExpanded);
  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<BoardSubtaskSnapshot | null>(fixtureMode ? fixtureSnapshot : null);
  const [error, setError] = useState<string | null>(null);
  const [fixtureCreateValue, setFixtureCreateValue] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editorSelection, setEditor] = useState<TaskSubtasksModel["editor"]>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // One synchronous mutation owner across Create/Edit/Toggle/Reorder/Delete;
  // the rendered pending flag can lag same-render keyboard/pointer handlers.
  const mutationInFlightRef = useRef(false);
  const [refreshBlocked, setRefreshBlocked] = useState(false);
  const committedRefreshBlockedRef = useRef(false);
  const expanded = controlledExpanded ?? internalExpanded;
  const bound = !fixtureMode && expanded && snapshot?.mutable && snapshot.taskId === task.id && snapshot.listId === task.listId;
  const draftChild = bound ? snapshot?.subtasks.find(child => child.id === editorSelection?.id) : null;
  const createDraft = useSharedTitleDraft(bound ? { taskId: task.id, listId: task.listId, subtaskId: null, saved: "" } : null);
  const editDraft = useSharedTitleDraft(bound && draftChild ? { taskId: task.id, listId: task.listId, subtaskId: draftChild.id, saved: draftChild.title } : null);
  const createValue = fixtureMode ? fixtureCreateValue : createDraft.text;
  const editor = editorSelection ? { ...editorSelection, value: fixtureMode ? editorSelection.value : editDraft.text } : null;
  const identity = JSON.stringify([task.id, task.listId]);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameFocusIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (presentation !== "floating" || fixtureMode || !editorSelection) { renameFocusIdRef.current = null; return; }
    if (!editDraft.ready || pending || renameFocusIdRef.current === editorSelection.id) return;
    renameFocusIdRef.current = editorSelection.id;
    if (document.activeElement === document.body || document.activeElement === renameInputRef.current) renameInputRef.current?.focus();
  }, [presentation, fixtureMode, editorSelection?.id, editDraft.ready, pending]);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  // Draft staging is also a write. Keep it behind the same synchronous
  // owner as the durable mutation, including the pre-render pending window.
  const draftInteractionBlocked = () => interactionPending || contentInert || pending
    || mutationInFlightRef.current || refreshBlocked || committedRefreshBlockedRef.current
    || !snapshot?.mutable;
  const changeCreate = (value: string) => {
    if (!fixtureMode && draftInteractionBlocked()) return;
    setTextError(null);
    if (fixtureMode) setFixtureCreateValue(value);
    else createDraft.change(value);
  };
  const changeEdit = (value: string) => {
    if (!fixtureMode && draftInteractionBlocked()) return;
    setTextError(null);
    if (fixtureMode) setEditor(current => current ? { ...current, value } : current);
    else editDraft.change(value);
  };
  useEffect(() => { setEditor(null); setCreateOpen(false); setTextError(null); }, [identity]);
  useEffect(() => {
    if (!fixtureMode && presentation === "floating" && expanded && createDraft.ready && createDraft.text) setCreateOpen(true);
  }, [fixtureMode, presentation, expanded, createDraft.ready, createDraft.text]);


  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!fixtureMode) return;
    setSnapshot(fixtureSnapshot);
    if (controlledExpanded === undefined) setInternalExpanded(fixtureExpanded);
    setLoading(false);
    setError(null);
    setFixtureCreateValue("");
    setCreateOpen(false);
    setEditor(null);
    setPending(false);
    committedRefreshBlockedRef.current = false;
    setRefreshBlocked(false);
  }, [controlledExpanded, fixtureExpanded, fixtureMode, fixtureSnapshot]);

  const progress = useMemo(() => progressState(task, expanded ? snapshot : null), [expanded, snapshot, task]);

  const mutable = Boolean(snapshot?.mutable) && !refreshBlocked;

  const subtaskProjection = useSubtaskProjection({
    taskId: task.id, listId: task.listId, enabled: !fixtureMode && expanded && !refreshBlocked,
    onLoad: () => { setLoading(true); setError(null); },
    onSnapshot: incoming => {
      if (committedRefreshBlockedRef.current) return;
      setSnapshot(incoming); setLoading(false); setError(null);
    },
    onError: failure => {
      if (committedRefreshBlockedRef.current) return;
      setLoading(false); setError(formatInvokeError(failure));
    },
  });

  const requestExpanded = async (nextExpanded: boolean) => {
    if (interactionPending || contentInert || pending || mutationInFlightRef.current) return false;
    const accepted = await onExpandedChange?.(nextExpanded);
    if (accepted === false) return false;
    if (controlledExpanded === undefined) setInternalExpanded(nextExpanded);
    return true;
  };

  const ensureExpanded = async (openCreate = false) => {
    if (interactionPending || contentInert || pending || mutationInFlightRef.current) return;
    if (expanded) {
      if (openCreate) setCreateOpen(true);
      return;
    }
    if (!refreshBlocked) setError(null);
    const accepted = await requestExpanded(true);
    if (accepted && openCreate) setCreateOpen(true);
  };

  const toggleExpanded = async () => {
    if (expanded) {
      const accepted = await requestExpanded(false);
      if (!accepted) return;
      setCreateOpen(false);
      setEditor(null);
      return;
    }
    await ensureExpanded();
  };


  const refreshSubtasksAndBoard = async () => {
    const [subtasksPayload, boardPayload] = await Promise.all([
      subtaskProjection.refresh(),
      getFocusBoardSnapshot(target),
    ]);
    if (!subtasksPayload || !subtaskProjection.isCurrent(subtasksPayload)) return; // Newer event/owner owns this read.
    if (subtasksPayload.taskId !== task.id || subtasksPayload.listId !== task.listId) {
      throw new Error("Authoritative subtask refresh did not match the live task.");
    }
    const projectedTask = boardPayload.today.tasks.find((candidate) => candidate.id === task.id);
    if (!projectedTask) {
      throw new Error("The live task was missing from the authoritative Focus board refresh.");
    }
    const projectedTotal = projectedTask.subtaskTotalCount ?? 0;
    const projectedCompleted = projectedTask.subtaskCompletedCount ?? 0;
    const actualCompleted = subtasksPayload.subtasks.filter((subtask) => subtask.completedAt !== null).length;
    if (projectedTotal !== subtasksPayload.subtasks.length || projectedCompleted !== actualCompleted) {
      throw new Error("Authoritative Focus subtask progress did not reconcile after the saved change.");
    }
    if (!mountedRef.current) return;
    onTaskProjection?.(projectedTask);
    setError(null);
  };

  const handleCommittedRefreshFailure = (failure: unknown) => {
    if (!mountedRef.current) return;
    // A later detail success cannot turn a committed/blocked write into an
    // unexplained disabled editor, including before the blocked render commits.
    committedRefreshBlockedRef.current = true;
    setRefreshBlocked(true);
    setError(
      `Subtask change was saved, but authoritative Focus progress could not refresh. ${formatInvokeError(failure)} Reopen Focus before making more subtask changes.`,
    );
  };

  const runMutation = async (
    mutation: () => Promise<unknown>,
    afterCommit?: () => void,
    onFailure?: (failure: unknown) => void,
  ) => {
    if (fixtureMode || draftInteractionBlocked()) return;
    mutationInFlightRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await mutation();
      if (result === false || !mountedRef.current || identityRef.current !== identity) return;
      afterCommit?.();
      try {
        await refreshSubtasksAndBoard();
      } catch (failure: unknown) {
        handleCommittedRefreshFailure(failure);
      }
    } catch (failure: unknown) {
      if (mountedRef.current && identityRef.current === identity) {
        if (onFailure) onFailure(failure);
        else setError(formatInvokeError(failure));
      }
    } finally {
      mutationInFlightRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  };

  const submitCreate = () => {
    if (!createDraft.ready || createDraft.conflict || createDraft.error || !createValue.trim()) return;
    setTextError(null);
    void runMutation(async () => {
      const staged = await createDraft.prepareSave();
      if (!staged || !mountedRef.current || identityRef.current !== identity) return false;
      await createListBoardSubtask({ taskId: staged.request.taskId, listId: staged.request.listId,
        title: staged.request.title, draftRevision: staged.request.draftRevision });
      staged.committed();
      return true;
    }, undefined, failure => { setTextError(formatInvokeError(failure)); createDraft.refresh(); });
  };
  const submitEdit = () => {
    if (!editor || !editDraft.ready || editDraft.conflict || editDraft.error || !editor.value.trim()) return;
    const childId = editor.id;
    setTextError(null);
    void runMutation(async () => {
      const staged = await editDraft.prepareSave();
      if (!staged || !mountedRef.current || identityRef.current !== identity) return false;
      await updateListBoardSubtaskTitle({ ...staged.request, subtaskId: childId });
      staged.committed();
      return true;
    }, () => setEditor(current => current?.id === childId ? null : current),
    failure => { setTextError(formatInvokeError(failure)); editDraft.refresh(); });
  };
  const cancelEdit = () => {
    if (pending || mutationInFlightRef.current || interactionPending || contentInert) return;
    if (fixtureMode) { setEditor(null); return; }
    if (draftInteractionBlocked()) return;
    const childId = editor?.id;
    void editDraft.discard().then(discarded => {
      if (discarded && mountedRef.current && identityRef.current === identity) setEditor(current => current?.id === childId ? null : current);
    });
  };

  const model: TaskSubtasksModel = {
    expanded,
    loading,
    error,
    mutable,
    subtasks: snapshot?.subtasks ?? [],
    createValue,
    editor,
    pending: pending || fixtureMode || interactionPending || contentInert || refreshBlocked,
    createDraft: fixtureMode ? undefined : createDraft,
    editDraft: fixtureMode ? undefined : editDraft,
    textError,
  };

  if (presentation === "floating") {
    const interactionBlocked = interactionPending || contentInert || pending || refreshBlocked || !snapshot?.mutable;
    return (
      <section
        className="floating-timer-foundation__subtasks"
        data-floating-subtasks={expanded ? "expanded" : "collapsed"}
        data-floating-subtasks-loading={expanded && loading ? "true" : undefined}
        data-floating-subtask-refresh-blocked={refreshBlocked ? "true" : "false"}
        data-task-id={task.id}
        aria-label={`Subtasks for ${task.title}`}
      >
        <div className="floating-timer-foundation__subtask-toolbar" aria-label="Floating Timer subtask summary">
          <span
            className="floating-timer-foundation__subtask-ring"
            role="progressbar"
            aria-label={`${progress.completed} of ${progress.total} subtasks complete`}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.completed}
            data-floating-subtask-progress="true"
            data-tauri-drag-region="true"
            style={{ "--floating-subtask-progress": `${progress.percent * 3.6}deg` } as CSSProperties}
          >
            <span aria-hidden="true">{progress.completed}/{progress.total}</span>
          </span>
          <span
            className="floating-timer-foundation__subtask-count type-metadata"
            data-floating-subtask-count="true"
            data-tauri-drag-region="true"
          >
            {progress.total === 0 ? "Subtasks" : `${progress.completed}/${progress.total} Subtasks`}
          </span>
          <Tooltip content="Add subtask" align="end">
            <button
              type="button"
              className="floating-timer-foundation__subtask-control motion-interactive"
              data-floating-subtask-control="add"
              aria-label={`Add subtask for ${task.title}`}
              disabled={interactionPending || pending || refreshBlocked}
              onClick={() => void ensureExpanded(true)}
            >
              +
            </button>
          </Tooltip>
          <Tooltip content={expanded ? "Collapse subtasks" : "Expand Floating Timer"} align="end">
            <button
              type="button"
              className="floating-timer-foundation__subtask-control motion-interactive"
              data-floating-subtask-control="expand"
              aria-label={expanded ? "Collapse Floating Timer" : "Expand Floating Timer"}
              aria-expanded={expanded}
              disabled={interactionPending || pending}
              onClick={() => void toggleExpanded()}
            >
              <ActionIcon name={expanded ? "chevron-up" : "chevron-down"} />
            </button>
          </Tooltip>
        </div>

        {expanded ? (
          <div className="floating-timer-foundation__subtask-panel" data-floating-subtask-panel="true" inert={contentInert} aria-hidden={contentInert ? true : undefined}>
            {loading ? (
              <span className="type-metadata" role="status">Loading subtasks…</span>
            ) : error ? (
              <span className="floating-timer-foundation__subtask-error type-metadata" role="alert">{error}</span>
            ) : (
              <>
                <div className="floating-timer-foundation__subtask-list" role="list" aria-label={`Subtasks for ${task.title}`}>
                  {(snapshot?.subtasks ?? []).length === 0 ? (
                    <span className="floating-timer-foundation__subtask-empty type-metadata">No subtasks yet.</span>
                  ) : (snapshot?.subtasks ?? []).map((subtask, index, subtasks) => {
                    const completed = subtask.completedAt !== null;
                    const editing = editor?.id === subtask.id;
                    return (
                      <div
                        key={subtask.id}
                        className="floating-timer-foundation__subtask-row"
                        data-floating-subtask-id={subtask.id}
                        data-floating-subtask-completed={completed ? "true" : "false"}
                        role="listitem"
                      >
                        <Tooltip content={completed ? "Reopen subtask" : "Complete subtask"} align="start">
                          <button
                            type="button"
                            className="floating-timer-foundation__subtask-check motion-interactive"
                            data-floating-subtask-action="complete"
                            aria-label={`${completed ? "Reopen" : "Complete"} subtask: ${subtask.title}`}
                            disabled={interactionBlocked || editing}
                            onClick={() => void runMutation(() => setListBoardSubtaskCompletion({
                              subtaskId: subtask.id,
                              taskId: task.id,
                              listId: task.listId,
                              expectedCompletedAt: subtask.completedAt,
                              completed: !completed,
                            }))}
                          >
                            <ActionIcon name={completed ? "circle-check" : "circle"} />
                          </button>
                        </Tooltip>

                        {editing && editor ? (
                          <input
                            className="floating-timer-foundation__subtask-title-input"
                            ref={renameInputRef}
                            data-floating-subtask-action="title-input"
                            aria-label="Subtask title"
                            value={editor.value}
                            disabled={interactionBlocked || (!fixtureMode && (editDraft.busy || !editDraft.ready))}
                            autoFocus={!fixtureMode}
                            onChange={(event) => changeEdit(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                cancelEdit();
                              } else if (event.key === "Enter") {
                                event.preventDefault();
                                submitEdit();
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="floating-timer-foundation__subtask-title motion-interactive"
                            data-floating-subtask-action="edit"
                            title={subtask.title}
                            aria-label={`Edit subtask: ${subtask.title}`}
                            disabled={interactionBlocked}
                            onClick={() => setEditor({
                              id: subtask.id,
                              expectedTitle: subtask.title,
                              value: subtask.title,
                            })}
                          >
                            {completed ? <s>{subtask.title}</s> : subtask.title}
                          </button>
                        )}

                        <span
                          className="floating-timer-foundation__subtask-actions"
                          data-floating-subtask-editing={editing ? "true" : "false"}
                        >
                          {editing && editor ? (
                            <>
                              <Tooltip content="Cancel subtask edit" align="end">
                                <button
                                  type="button"
                                  className="floating-timer-foundation__subtask-action motion-interactive"
                                  data-floating-subtask-action="cancel-edit"
                                  aria-label="Cancel subtask edit"
                                  disabled={interactionBlocked}
                                  onClick={cancelEdit}
                                ><ActionIcon name="close" /></button>
                              </Tooltip>
                              <Tooltip content="Save subtask title" align="end">
                                <button
                                  type="button"
                                  className="floating-timer-foundation__subtask-action motion-interactive"
                                  data-floating-subtask-action="save-edit"
                                  aria-label="Save subtask title"
                                  disabled={interactionBlocked || !editor.value.trim() || (!fixtureMode && (!editDraft.ready || editDraft.conflict || Boolean(editDraft.error)))}
                                  onClick={submitEdit}
                                ><ActionIcon name="check" /></button>
                              </Tooltip>
                            </>
                          ) : (
                            <>
                              <Tooltip content="Move subtask up" align="end">
                                <button
                                  type="button"
                                  className="floating-timer-foundation__subtask-action motion-interactive"
                                  data-floating-subtask-action="move-up"
                                  aria-label={`Move subtask up: ${subtask.title}`}
                                  disabled={interactionBlocked || index === 0}
                                  onClick={() => {
                                    const order = movedOrder(subtasks, subtask.id, "up");
                                    if (order) void runMutation(() => reorderListBoardSubtasks({
                                      taskId: task.id,
                                      listId: task.listId,
                                      expectedOrder: order.expectedOrder,
                                      orderedIds: order.orderedIds,
                                    }));
                                  }}
                                ><ActionIcon name="arrow-up" /></button>
                              </Tooltip>
                              <Tooltip content="Move subtask down" align="end">
                                <button
                                  type="button"
                                  className="floating-timer-foundation__subtask-action motion-interactive"
                                  data-floating-subtask-action="move-down"
                                  aria-label={`Move subtask down: ${subtask.title}`}
                                  disabled={interactionBlocked || index === subtasks.length - 1}
                                  onClick={() => {
                                    const order = movedOrder(subtasks, subtask.id, "down");
                                    if (order) void runMutation(() => reorderListBoardSubtasks({
                                      taskId: task.id,
                                      listId: task.listId,
                                      expectedOrder: order.expectedOrder,
                                      orderedIds: order.orderedIds,
                                    }));
                                  }}
                                ><ActionIcon name="arrow-down" /></button>
                              </Tooltip>
                              <Tooltip content="Delete subtask" align="end">
                                <button
                                  type="button"
                                  className="floating-timer-foundation__subtask-action floating-timer-foundation__subtask-action--delete motion-interactive"
                                  data-floating-subtask-action="delete"
                                  aria-label={`Delete subtask: ${subtask.title}`}
                                  disabled={interactionBlocked}
                                  onClick={() => void runMutation(() => deleteListBoardSubtask({
                                    subtaskId: subtask.id,
                                    taskId: task.id,
                                    listId: task.listId,
                                    expectedUpdatedAt: subtask.updatedAt,
                                  }))}
                                ><ActionIcon name="trash" /></button>
                              </Tooltip>
                            </>
                          )}
                        </span>
                        {editing && !fixtureMode ? <SubtaskDraftNotice draft={editDraft} pending={interactionBlocked} /> : null}
                      </div>
                    );
                  })}
                </div>

                {textError ? <span className="floating-timer-foundation__subtask-error type-metadata" role="alert">{textError}</span> : null}
                {createOpen ? (
                  <>
                  {!fixtureMode ? <SubtaskDraftNotice draft={createDraft} pending={interactionBlocked} /> : null}
                  <form
                    className="floating-timer-foundation__subtask-create"
                    onSubmit={(event) => { event.preventDefault(); submitCreate(); }}
                  >
                    <input
                      value={createValue}
                      aria-label={`New subtask for ${task.title}`}
                      placeholder="Add subtask"
                      disabled={interactionBlocked || (!fixtureMode && (!createDraft.ready || createDraft.busy))}
                      autoFocus={!fixtureMode}
                      onChange={(event) => changeCreate(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && !draftInteractionBlocked()) {
                          event.preventDefault();
                          setCreateOpen(false);
                          changeCreate("");
                        }
                      }}
                    />
                    <button type="submit" disabled={interactionBlocked || !createValue.trim() || (!fixtureMode && (!createDraft.ready || createDraft.conflict || Boolean(createDraft.error)))}>Add</button>
                  </form>
                  </>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section
      className="focus-panel__subtasks"
      data-focus-subtasks={expanded ? "expanded" : "collapsed"}
      data-focus-subtask-refresh-blocked={refreshBlocked ? "true" : "false"}
      aria-label={`Subtasks for ${task.title}`}
    >
      <div className="focus-panel__subtask-toolbar">
        {progress.total > 0 && (
          <span
            className="focus-panel__subtask-ring"
            role="progressbar"
            aria-label={`${progress.completed} of ${progress.total} subtasks complete`}
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.completed}
            style={{ "--focus-subtask-progress": `${progress.percent * 3.6}deg` } as CSSProperties}
            data-focus-subtask-progress="true"
          >
            <span aria-hidden="true">{progress.completed}/{progress.total}</span>
          </span>
        )}
        <button
          type="button"
          className="focus-panel__subtask-toggle motion-interactive"
          data-focus-subtask-control="toggle"
          aria-expanded={expanded}
          disabled={interactionPending || contentInert || pending}
          onClick={() => void toggleExpanded()}
        >
          <span>{progress.total === 0 ? "Subtasks" : `${progress.completed}/${progress.total} Subtasks`}</span>
          <ActionIcon name={expanded ? "chevron-up" : "chevron-down"} />
        </button>
        <Tooltip content="Add subtask">
          <button
            type="button"
            className="focus-panel__subtask-add motion-interactive"
            data-focus-subtask-control="add"
            aria-label={`Add subtask for ${task.title}`}
            disabled={fixtureMode || interactionPending || contentInert || pending || refreshBlocked}
            onClick={() => void ensureExpanded()}
          >
            +
          </button>
        </Tooltip>
      </div>

      {expanded ? (
        <div className="focus-panel__subtask-panel" data-focus-subtask-panel="true">
          <TaskSubtasks
            taskTitle={task.title}
            totalCount={progress.total}
            completedCount={progress.completed}
            model={model}
            canExpand
            onToggleExpanded={() => void toggleExpanded()}
            onCreateValueChange={changeCreate}
            onCreate={submitCreate}
            onStartEdit={(subtask) => { setTextError(null); setEditor({ id: subtask.id, expectedTitle: subtask.title, value: subtask.title }); }}
            onEditValueChange={changeEdit}
            onSaveEdit={submitEdit}
            onCancelEdit={cancelEdit}
            onToggleCompleted={(subtask) => {
              void runMutation(() => setListBoardSubtaskCompletion({
                subtaskId: subtask.id,
                taskId: task.id,
                listId: task.listId,
                expectedCompletedAt: subtask.completedAt,
                completed: subtask.completedAt === null,
              }));
            }}
            onMove={(subtask, direction) => {
              const order = movedOrder(snapshot?.subtasks ?? [], subtask.id, direction);
              if (!order) return;
              void runMutation(() => reorderListBoardSubtasks({
                taskId: task.id,
                listId: task.listId,
                expectedOrder: order.expectedOrder,
                orderedIds: order.orderedIds,
              }));
            }}
            onDelete={(subtask) => {
              void runMutation(() => deleteListBoardSubtask({
                subtaskId: subtask.id,
                taskId: task.id,
                listId: task.listId,
                expectedUpdatedAt: subtask.updatedAt,
              }));
            }}
          />
        </div>
      ) : null}
    </section>
  );
}
