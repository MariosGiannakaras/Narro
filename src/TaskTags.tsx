import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { emitBoardInvalidated, listenForBoardInvalidation } from "./boardInvalidation";
import { formatInvokeError } from "./diagnosticApi";
import { acceptTag, tagChoices, tagKey, tagQuery, type Tag } from "./tagDraft";
import "./taskTags.css";

function useCatalog(active: boolean) {
  const [values, setValues] = useState<Tag[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt(n => n + 1);
  useEffect(() => {
    if (!active) { setValues(null); setError(""); return; }
    let disposed = false;
    let version = 0;
    const load = () => {
      const current = ++version;
      setError("");
      void invoke<Tag[]>("get_tag_catalog").then(items => {
        if (!disposed && version === current) setValues(items);
      }).catch(reason => {
        if (!disposed && version === current) { setValues(null); setError(formatInvokeError(reason)); }
      });
    };
    load();
    const stop = listenForBoardInvalidation(load);
    return () => {
      disposed = true;
      void stop.then(unsubscribe => unsubscribe()).catch(() => {});
    };
  }, [active, attempt]);
  return { values, error, reload };
}

const keyOf = (tag: Tag) => tag.id || "#" + tagKey(tag.name);

function Chip({ tag }: { tag: Tag }) {
  return <span className="task-tag" style={{ backgroundColor: tag.color + "25", borderColor: tag.color + "85" }}
    title={tag.name}>{tag.emoji && tag.emoji + " "}{tag.name}</span>;
}

function Selection({ tags, remove, disabled }: { tags: Tag[]; remove: (tag: Tag) => void; disabled: boolean }) {
  if (!tags.length) return null;
  return <div className="task-tags__selection">{tags.map(tag =>
    <button type="button" key={keyOf(tag)} disabled={disabled} aria-label={"Remove tag " + tag.name}
      onClick={() => remove(tag)}><Chip tag={tag} /> ×</button>)}</div>;
}

function Options({ tags, choose, index, disabled }: {
  tags: Tag[]; choose: (tag: Tag) => void; index: number; disabled: boolean;
}) {
  return <div className="task-tags__choices" role="group" aria-label="Tag suggestions">
    {tags.map((tag, i) => <button key={keyOf(tag)} type="button" disabled={disabled}
      aria-current={index === i ? "true" : undefined} onMouseDown={event => event.preventDefault()}
      onClick={() => choose(tag)}>{!tag.id && "Create "}<Chip tag={tag} /></button>)}
  </div>;
}

function CatalogState({ catalog }: { catalog: ReturnType<typeof useCatalog> }) {
  return catalog.error ? <div role="alert">{catalog.error} <button type="button" onClick={catalog.reload}>Reload tags</button></div>
    : catalog.values === null ? <span role="status">Loading tags…</span> : null;
}

// Suggestions are opt-in. Accepting a tag edits only the draft; the native task
// creation transaction owns both the new tag and its attachment.
export function useQuickTags(title: string, setTitle: (value: string) => void,
  tags: Tag[], setTags: (tags: Tag[]) => void, disabled: boolean) {
  const [cursor, setCursor] = useState<{ input: HTMLInputElement; title: string; at: number } | null>(null);
  const [index, setIndex] = useState(0);
  const token = cursor?.title === title ? tagQuery(title, cursor.at) : null;
  const catalog = useCatalog(Boolean(token));
  const options = token && catalog.values ? tagChoices(catalog.values, tags, token.value) : [];
  const selected = Math.min(index, Math.max(0, options.length - 1));
  const choose = (tag: Tag) => {
    if (disabled || !token || !cursor) return;
    const next = acceptTag(title, token);
    setTitle(next.text);
    setTags([...tags, tag]);
    setCursor(null);
    const input = cursor.input;
    requestAnimationFrame(() => {
      if (input.isConnected && input.value === next.text) {
        input.focus();
        input.setSelectionRange(next.caret, next.caret);
      }
    });
  };
  const change = (input: HTMLInputElement) => {
    setTitle(input.value);
    setIndex(0);
    setCursor({ input, title: input.value, at: input.selectionStart ?? input.value.length });
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return true;
    if (!token || disabled) return false;
    if (event.key === "Escape") setCursor(null);
    else if (event.key === "Enter" && options[selected]) choose(options[selected]);
    else if (event.key === "Enter" && !catalog.values && !catalog.error) { /* wait for suggestions */ }
    else if (options.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      setIndex((selected + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else {
      if (["Tab", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) setCursor(null);
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  return { change, keyDown, content: tags.length || token ? <div className="task-tags" data-quick-tags="true">
    <Selection tags={tags} disabled={disabled} remove={tag => setTags(tags.filter(t => t !== tag))} />
    {token && <><CatalogState catalog={catalog} />
      <Options tags={options} index={selected} disabled={disabled} choose={choose} /></>}
  </div> : null };
}

function StyleFields({ tag, change, disabled }: { tag: Tag; change: (value: Tag) => void; disabled: boolean }) {
  return <>
    <label>Color <input type="color" value={tag.color} disabled={disabled}
      onChange={event => change({ ...tag, color: event.target.value })} /></label>
    <label>Emoji <input className="task-tags__emoji" type="text" maxLength={32} placeholder="Optional"
      disabled={disabled} value={tag.emoji} onChange={event => change({ ...tag, emoji: event.target.value })} /></label>
  </>;
}

const blank: Tag = { id: "", name: "", color: "#627bd6", emoji: "" };

export function TaskTags({ task, open, onOpen, onClose, disabled, expanded = false }: {
  task: { id: string; listId: string; tags?: Tag[] };
  open: boolean; onOpen?: () => void; onClose: () => void; disabled: boolean; expanded?: boolean;
}) {
  const catalog = useCatalog(open);
  const [draft, setDraft] = useState(blank);
  const [result, setResult] = useState<{ base: Tag[] | undefined; tags: Tag[] } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) { input.current?.focus(); setDraft(blank); setError(""); }
  }, [open]);
  const tags = result && result.base === task.tags ? result.tags : task.tags ?? [];
  if (!open && !tags.length) return null;
  const close = () => {
    if (busy.current) return;
    const card = container.current?.closest("[data-task-id]");
    onClose();
    requestAnimationFrame(() => card?.querySelector<HTMLElement>(
      '[data-tag-trigger], [data-task-action="overflow"] button, [data-focus-row-action="more"]')?.focus());
  };
  const update = async (tag: Tag, selected: boolean) => {
    if (busy.current || disabled) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const linked = await invoke<Tag[]>("set_task_tag", { taskId: task.id, listId: task.listId, tag, selected });
      setResult({ base: task.tags, tags: linked });
      setDraft(blank);
      await emitBoardInvalidated();
      catalog.reload();
    } catch (reason) { setError(formatInvokeError(reason)); }
    finally {
      busy.current = false;
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  };
  const visible = expanded ? tags : tags.slice(0, 2);
  const chips = <>{visible.map(tag => <Chip key={tag.id} tag={tag} />)}
    {tags.length > visible.length && <span>+{tags.length - visible.length}</span>}</>;
  const options = catalog.values ? tagChoices(catalog.values, tags, draft.name, draft.color, draft.emoji) : [];
  return <div className="task-tags" ref={container} data-task-tags={task.id}
    onPointerDown={event => event.stopPropagation()} onKeyDown={event => {
      if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); close();
      }
    }}>
    {!open ? onOpen ? <button type="button" className="task-tags__trigger" data-tag-trigger="true"
      disabled={disabled} aria-label={"Edit tags " + tags.map(t => t.name).join(", ")} onClick={onOpen}>{chips}</button> : chips
      : <>
        <Selection tags={tags} disabled={pending || disabled} remove={tag => void update(tag, false)} />
        <input ref={input} value={draft.name} aria-label="Search or create tag" placeholder="Search or create tag"
          disabled={pending || disabled} onChange={event => setDraft({ ...draft, name: event.target.value })}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault(); event.stopPropagation();
            const match = options.find(t => !t.id || tagKey(t.name) === tagKey(draft.name.replace(/^#+/, "")));
            if (match) void update(match, true);
          }} />
        <button type="button" disabled={pending} onClick={close}>Done</button>
        {options.some(t => !t.id) && <StyleFields tag={draft} change={setDraft} disabled={pending || disabled} />}
        <CatalogState catalog={catalog} />
        {error && <span role="alert">{error}</span>}
        <Options tags={options} choose={tag => void update(tag, true)} index={-1} disabled={pending || disabled} />
      </>}
  </div>;
}

export function TagSettings() {
  const catalog = useCatalog(true);
  const [editor, setEditor] = useState<{ expected: Tag; draft: Tag; deleting: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = () => {
    setEditor(null);
    setError("");
    requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : heading.current)?.focus());
  };
  const save = async () => {
    if (!editor || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await invoke<Tag[]>("edit_tag_catalog", { expected: editor.expected, updated: editor.deleting ? null : editor.draft });
      close();
      catalog.reload();
      await emitBoardInvalidated();
    } catch (reason) { setError(formatInvokeError(reason)); catalog.reload(); }
    finally { busy.current = false; setPending(false); }
  };
  return <section className="theme-settings__section preference-settings__section" aria-label="Tags"
    onKeyDown={event => {
      if (event.key === "Escape" && editor && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation();
        if (!pending) close();
      }
    }}>
    <h2 className="type-section-title" ref={heading} tabIndex={-1}>Tags</h2>
    <p className="type-metadata">Shared by all lists. Create tags on a task or type # when adding one.</p>
    <CatalogState catalog={catalog} />
    {editor && <form className="task-tags" onSubmit={event => { event.preventDefault(); void save(); }}>
      {editor.deleting ? <p>Remove “{editor.expected.name}” from all tasks? Tasks will be kept.</p> : <>
        <label>Name <input autoFocus required value={editor.draft.name} disabled={pending}
          onChange={event => setEditor({ ...editor, draft: { ...editor.draft, name: event.target.value } })} /></label>
        <StyleFields tag={editor.draft} disabled={pending} change={draft => setEditor({ ...editor, draft })} />
        <Chip tag={editor.draft} />
      </>}
      <button type="button" disabled={pending} autoFocus={editor.deleting} onClick={close}>Cancel</button>
      {editor.deleting ? <button type="button" disabled={pending} onClick={() => void save()}>Delete tag</button>
        : <button type="submit" disabled={pending || !editor.draft.name.trim()}>Save</button>}
      {error && <span role="alert">{error}</span>}
    </form>}
    {catalog.values?.map(tag => <div key={tag.id} className="task-tags task-tags--setting">
      <Chip tag={tag} />
      {["Edit", "Delete"].map(label => <button key={label} type="button" disabled={Boolean(editor)}
        aria-label={label + " tag " + tag.name} onClick={event => {
          opener.current = event.currentTarget;
          setEditor({ expected: tag, draft: tag, deleting: label === "Delete" });
        }}>{label}</button>)}
    </div>)}
  </section>;
}
