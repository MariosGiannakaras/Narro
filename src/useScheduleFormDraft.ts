import { useRef, useState, type SetStateAction } from "react";
import { useSharedTitleDraft } from "./useSharedTitleDraft";
import type { SharedScheduleField } from "./taskScheduleApi";

type Binding = { taskId: string; listId: string; field: SharedScheduleField; base: string };

// The base is a native snapshot token, not a stringified editor form.
// Ignore object key order when comparing the separately fetched projection.
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const fields = value as Record<string, unknown>;
  return "{" + Object.keys(fields).sort().map(key => JSON.stringify(key) + ":" + canonical(fields[key])).join(",") + "}";
}
function sameBase(left: string, right: string) {
  try { return canonical(JSON.parse(left)) === canonical(JSON.parse(right)); }
  catch { return false; }
}

export function useScheduleFormDraft<T extends Record<string, string | boolean | number>>(
  binding: Binding | null, defaults: T, isForm: (value: unknown) => value is T, localMode: boolean,
) {
  const shared = useSharedTitleDraft(binding && !localMode ? {
    taskId: binding.taskId, listId: binding.listId, scheduleField: binding.field, saved: binding.base,
  } : null);
  const [local, setLocal] = useState<T | null>(null);
  const formRef = useRef(defaults);
  let form = localMode ? local ?? defaults : defaults;
  let invalid = false;
  if (!localMode && shared.ready && shared.text !== shared.saved) {
    try {
      const recovered = JSON.parse(shared.text) as { form?: unknown };
      if (!isForm(recovered.form)) throw new Error("Invalid schedule draft");
      form = recovered.form;
    } catch { invalid = true; }
  }
  formRef.current = form;
  const baseMatches = localMode || Boolean(binding && shared.ready && sameBase(binding.base, shared.saved));
  const ready = localMode || (shared.ready && baseMatches && !invalid);
  const error = localMode ? null : shared.error ?? (invalid ? "The recovered draft is invalid. Discard it before continuing."
    : shared.ready && !baseMatches ? "Saved scheduling details changed. Reload them before editing." : null);

  const set = <K extends keyof T>(field: K, value: SetStateAction<T[K]>) => {
    if (!ready || shared.busy) return;
    const previous = formRef.current;
    const next = { ...previous, [field]: typeof value === "function"
      ? (value as (previous: T[K]) => T[K])(previous[field]) : value };
    formRef.current = next;
    if (localMode) setLocal(next);
    else shared.change(JSON.stringify({ form: next }));
  };

  const prepare = async (intent: unknown, override?: Partial<T>) => {
    if (!ready || shared.conflict || error) return null;
    if (localMode) return { revision: undefined, committed: () => {} };
    const staged = await shared.prepareSave(JSON.stringify({ form: { ...formRef.current, ...override }, intent }));
    return staged ? { revision: staged.request.draftRevision, committed: staged.committed } : null;
  };

  return {
    form, set, prepare, ready, error, busy: shared.busy,
    conflict: !localMode && shared.conflict,
    keep: shared.keep, refresh: shared.refresh,
    discard: async () => localMode ? true : shared.ready ? shared.discard() : false,
    resetLocal: () => setLocal(null),
  };
}
