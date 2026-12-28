import { ActionIcon } from "./ActionIcon";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { formatInvokeError } from "./diagnosticApi";
import {
  deleteListBoardTaskNote,
  getListBoardTaskNote,
  replaceSharedNoteDraft,
  saveListBoardTaskNote,
  updateListBoardTaskTitle,
  type BoardTaskNoteSnapshot,
  type NoteBlock,
  type NoteDocument,
  type NoteListItem,
  type NoteTextRun,
  type SharedNoteDraftSlot,
} from "./listBoardApi";
import { beginNoteWrite, createSharedNoteDraftWriter, endNoteWrite, openNoteDraft } from "./noteDraft";
import { Tooltip } from "./overlayPrimitives";
import { useSharedTitleDraft } from "./useSharedTitleDraft";
import "./taskNotes.css";

type TaskNotesProps = {
  taskId: string;
  listId: string;
  taskTitle: string;
  expanded: boolean;
  canExpand: boolean;
  readOnly: boolean;
  allowTitleEdit?: boolean;
  onTitleCommitted?: (title: string) => Promise<void> | void;
  onToggleExpanded: () => void;
  onMutationStatus: (status: string, error: string | null) => void;
  onRefreshBlocked: (message: string) => void;
};

type InlineStyle = {
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  link: string | null;
};

const EMPTY_NOTE: NoteDocument = {
  blocks: [{ kind: "paragraph", runs: [{ text: "" }] }],
};

function baseInlineStyle(): InlineStyle {
  return {
    bold: false,
    italic: false,
    strikethrough: false,
    link: null,
  };
}

function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const normalized = value.trim();
  return /^https?:\/\//i.test(normalized) ? normalized : null;
}

const HTTP_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_URL_PUNCTUATION = /[),.!?;:\]}]+$/;

type RecognizedUrlPart = {
  text: string;
  link: string | null;
};

function recognizedUrlParts(text: string): RecognizedUrlPart[] {
  const parts: RecognizedUrlPart[] = [];
  let cursor = 0;

  for (const match of text.matchAll(HTTP_URL_PATTERN)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ text: text.slice(cursor, index), link: null });

    const raw = match[0];
    const trailing = raw.match(TRAILING_URL_PUNCTUATION)?.[0] ?? "";
    const candidate = trailing ? raw.slice(0, -trailing.length) : raw;
    const link = safeExternalUrl(candidate);

    if (candidate) parts.push({ text: candidate, link });
    if (trailing) parts.push({ text: trailing, link: null });
    cursor = index + raw.length;
  }

  if (cursor < text.length) parts.push({ text: text.slice(cursor), link: null });
  return parts.length > 0 ? parts : [{ text, link: null }];
}

function autoLinkedRuns(run: NoteTextRun): NoteTextRun[] {
  if (run.link) return [run];
  return recognizedUrlParts(run.text).map((part) => ({
    ...run,
    text: part.text,
    link: part.link,
  }));
}

function sameStyle(left: NoteTextRun, right: InlineStyle): boolean {
  return Boolean(left.bold) === right.bold
    && Boolean(left.italic) === right.italic
    && Boolean(left.strikethrough) === right.strikethrough
    && (left.link ?? null) === right.link;
}

function appendRun(runs: NoteTextRun[], text: string, style: InlineStyle) {
  if (text.length === 0) return;
  const previous = runs[runs.length - 1];
  if (previous && sameStyle(previous, style)) {
    previous.text += text;
    return;
  }
  runs.push({
    text,
    bold: style.bold || undefined,
    italic: style.italic || undefined,
    strikethrough: style.strikethrough || undefined,
    link: style.link,
  });
}

function appendTextWithAutoLinks(runs: NoteTextRun[], text: string, style: InlineStyle) {
  if (style.link) {
    appendRun(runs, text, style);
    return;
  }
  recognizedUrlParts(text).forEach((part) => {
    appendRun(runs, part.text, { ...style, link: part.link });
  });
}

function readInlineNode(node: Node, style: InlineStyle, runs: NoteTextRun[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    appendTextWithAutoLinks(runs, node.textContent ?? "", style);
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  if (node.tagName === "BR") {
    appendRun(runs, "\n", style);
    return;
  }

  const next: InlineStyle = {
    bold: style.bold || node.tagName === "B" || node.tagName === "STRONG",
    italic: style.italic || node.tagName === "I" || node.tagName === "EM",
    strikethrough: style.strikethrough || node.tagName === "S" || node.tagName === "STRIKE",
    link: node.tagName === "A"
      ? safeExternalUrl(node.getAttribute("href"))
      : style.link,
  };
  node.childNodes.forEach((child) => readInlineNode(child, next, runs));
}

function readRuns(container: Node): NoteTextRun[] {
  const runs: NoteTextRun[] = [];
  container.childNodes.forEach((child) => readInlineNode(child, baseInlineStyle(), runs));
  return runs.length > 0 ? runs : [{ text: "" }];
}

function readSingleNode(node: Node): NoteTextRun[] {
  const runs: NoteTextRun[] = [];
  readInlineNode(node, baseInlineStyle(), runs);
  return runs.length > 0 ? runs : [{ text: "" }];
}

function editorDocument(root: HTMLElement): NoteDocument {
  const blocks: NoteBlock[] = [];
  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      blocks.push({ kind: "paragraph", runs: readSingleNode(node) });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === "UL" || node.tagName === "OL") {
      const items: NoteListItem[] = Array.from(node.children)
        .filter((child) => child.tagName === "LI")
        .map((child) => ({ runs: readRuns(child) }));
      blocks.push({
        kind: node.tagName === "UL" ? "bullet_list" : "numbered_list",
        items: items.length > 0 ? items : [{ runs: [{ text: "" }] }],
      });
      return;
    }
    blocks.push({ kind: "paragraph", runs: readRuns(node) });
  });
  return { blocks: blocks.length > 0 ? blocks : EMPTY_NOTE.blocks };
}

function styledRun(run: NoteTextRun, content: ReactNode): ReactNode {
  let node = content;
  if (run.bold) node = <strong>{node}</strong>;
  if (run.italic) node = <em>{node}</em>;
  if (run.strikethrough) node = <s>{node}</s>;
  return node;
}

type SelectionOffsets = {
  anchor: number;
  focus: number;
};

function textOffsetFromRoot(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return range.toString().length;
}

function captureSelectionOffsets(root: HTMLElement): SelectionOffsets | null {
  const selection = window.getSelection();
  if (
    !selection
    || !selection.anchorNode
    || !selection.focusNode
    || !root.contains(selection.anchorNode)
    || !root.contains(selection.focusNode)
  ) {
    return null;
  }
  return {
    anchor: textOffsetFromRoot(root, selection.anchorNode, selection.anchorOffset),
    focus: textOffsetFromRoot(root, selection.focusNode, selection.focusOffset),
  };
}

function textPointAtOffset(root: HTMLElement, offset: number): { node: Node; offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, offset);
  let lastText: Text | null = null;

  while (walker.nextNode()) {
    const textNode = walker.currentNode as Text;
    lastText = textNode;
    if (remaining <= textNode.data.length) return { node: textNode, offset: remaining };
    remaining -= textNode.data.length;
  }

  return lastText
    ? { node: lastText, offset: lastText.data.length }
    : { node: root, offset: root.childNodes.length };
}

function restoreSelectionOffsets(root: HTMLElement, offsets: SelectionOffsets | null) {
  if (!offsets) return;
  const selection = window.getSelection();
  if (!selection) return;
  const anchor = textPointAtOffset(root, offsets.anchor);
  const focus = textPointAtOffset(root, offsets.focus);
  selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

function normalizeAutoLinkedAnchors(root: HTMLElement, finalizePunctuation = false): boolean {
  let changed = false;
  root.querySelectorAll<HTMLAnchorElement>('a[data-note-auto-link="true"]').forEach((anchor) => {
    const raw = anchor.textContent ?? "";
    const trailingPattern = finalizePunctuation ? /[\s),.!?;:\]}]+$/ : /\s+$/;
    const trailing = raw.match(trailingPattern)?.[0] ?? "";
    const candidate = trailing ? raw.slice(0, -trailing.length) : raw;
    const link = safeExternalUrl(candidate);

    if (!link) {
      anchor.replaceWith(document.createTextNode(raw));
      changed = true;
      return;
    }

    if (anchor.getAttribute("href") !== link) {
      anchor.setAttribute("href", link);
      changed = true;
    }

    if (trailing) {
      anchor.textContent = candidate;
      anchor.after(document.createTextNode(trailing));
      changed = true;
    }
  });
  return changed;
}

function autoLinkEditorUrls(root: HTMLElement): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

  let changed = false;
  textNodes.forEach((textNode) => {
    if (textNode.parentElement?.closest("a")) return;
    const parts = recognizedUrlParts(textNode.data);
    if (!parts.some((part) => part.link)) return;

    const fragment = document.createDocumentFragment();
    parts.forEach((part) => {
      if (!part.link) {
        fragment.append(document.createTextNode(part.text));
        return;
      }
      const link = document.createElement("a");
      link.href = part.link;
      link.dataset.noteAutoLink = "true";
      link.textContent = part.text;
      fragment.append(link);
    });
    textNode.replaceWith(fragment);
    changed = true;
  });
  return changed;
}

function EditableRun({ run }: { run: NoteTextRun }) {
  const content = styledRun(run, run.text);
  const link = safeExternalUrl(run.link);
  return link ? <a href={link}>{content}</a> : <>{content}</>;
}

function EditableDocument({ document }: { document: NoteDocument }) {
  return document.blocks.map((block, blockIndex) => {
    if (block.kind === "paragraph") {
      return (
        <p key={`p-${blockIndex}`}>
          {block.runs.map((run, index) => <EditableRun key={index} run={run} />)}
        </p>
      );
    }
    const Tag = block.kind === "bullet_list" ? "ul" : "ol";
    return (
      <Tag key={`${block.kind}-${blockIndex}`}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>
            {item.runs.map((run, index) => <EditableRun key={index} run={run} />)}
          </li>
        ))}
      </Tag>
    );
  });
}

function NoteRun({
  run,
  onOpenError,
}: {
  run: NoteTextRun;
  onOpenError: (message: string | null) => void;
}) {
  const content = styledRun(run, run.text);
  const link = safeExternalUrl(run.link);
  if (!link) return <>{content}</>;
  return (
    <button
      type="button"
      className="task-notes__link"
      data-task-note-control="open-link"
      data-note-url-activation="explicit"
      aria-label={`Open saved note link: ${run.text || link}`}
      title={link}
      onClick={() => {
        onOpenError(null);
        void openUrl(link).catch(() => onOpenError("The saved link could not be opened."));
      }}
    >
      {content}
    </button>
  );
}

function NoteViewer({ document }: { document: NoteDocument }) {
  const [openError, setOpenError] = useState<string | null>(null);
  return (
    <div className="task-notes__viewer" data-task-note-viewer="true">
      {document.blocks.map((block, blockIndex) => {
        const runs = (item: NoteListItem | { runs: NoteTextRun[] }) => item.runs
          .flatMap(autoLinkedRuns)
          .map((run, index) => (
            <Fragment key={index}><NoteRun run={run} onOpenError={setOpenError} /></Fragment>
          ));
        if (block.kind === "paragraph") {
          return <p key={`p-${blockIndex}`}>{runs(block)}</p>;
        }
        const Tag = block.kind === "bullet_list" ? "ul" : "ol";
        return (
          <Tag key={`${block.kind}-${blockIndex}`}>
            {block.items.map((item, index) => <li key={index}>{runs(item)}</li>)}
          </Tag>
        );
      })}
      {openError ? <span className="task-notes__error type-metadata" role="alert">{openError}</span> : null}
    </div>
  );
}

function ToolbarButton({
  label,
  children,
  disabled,
  onAction,
}: {
  label: string;
  children: ReactNode;
  disabled: boolean;
  onAction: () => void;
}) {
  return (
    <Tooltip content={label} boundarySelector=".task-notes__editor-shell">
      <button
        type="button"
        className="task-notes__toolbar-button motion-interactive"
        data-task-note-control="format"
        aria-label={label}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onAction}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute("hidden"));
}

function RichNoteEditor({
  initialDocument: savedDocument,
  taskId,
  listId,
  version,
  sharedSlot,
  onReload,
  onReconcile,
  pending: parentPending,
  taskTitle,
  onSave,
}: {
  initialDocument: NoteDocument;
  taskId: string;
  listId: string;
  version: string | null;
  sharedSlot?: SharedNoteDraftSlot;
  onReload: () => Promise<void>;
  onReconcile: (payload: BoardTaskNoteSnapshot) => void;
  pending: boolean;
  taskTitle: string;
  onSave: (document: NoteDocument, committed: () => void, draftRevision?: string | null) => Promise<void>;
}) {
  const [draft] = useState(() => openNoteDraft(taskId, version, savedDocument, sharedSlot));
  const [writer] = useState(() => sharedSlot
    ? createSharedNoteDraftWriter(sharedSlot, (revision, value) => replaceSharedNoteDraft(taskId, revision, value))
    : null);
  const [staging, setStaging] = useState(false);
  const stagingRef = useRef(false);
  const pending = parentPending || staging;
  const [sharedError, setSharedError] = useState<string | null>(null);
  const initialDocument = draft.document;
  const [conflict, setConflict] = useState(draft.conflict);
  const editorRef = useRef<HTMLDivElement>(null);
  const editorShellRef = useRef<HTMLDivElement>(null);
  const presentationButtonRef = useRef<HTMLButtonElement>(null);
  const presentationId = useId();
  const [dirty, setDirty] = useState(draft.restored);
  const mountedRef = useRef(false);
  const editEpoch = useRef(0);
  useLayoutEffect(() => {
    mountedRef.current = true;
    const root = editorRef.current;
    return () => {
      mountedRef.current = false;
      if (root) draft.detach(() => editorDocument(root));
    };
  }, [draft]);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [largePresentation, setLargePresentation] = useState(false);

  useEffect(() => {
    if (!largePresentation) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() => presentationButtonRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
    };
  }, [largePresentation]);

  useEffect(() => {
    const root = editorRef.current;
    if (root) autoLinkEditorUrls(root);
  }, [initialDocument]);

  const selectionInsideEditor = () => {
    const selection = window.getSelection();
    const root = editorRef.current;
    return Boolean(root && selection?.anchorNode && root.contains(selection.anchorNode));
  };

  const stageCheckpoint = (document: NoteDocument) => {
    const copy = draft.markChanged(document);
    if (writer) void writer.stage({ base: draft.baseVersion(), document })
      .then(() => draft.acknowledge(copy))
      .catch((failure: unknown) => setSharedError(formatInvokeError(failure)));
  };
  const checkpoint = (root: HTMLElement) => {
    ++editEpoch.current;
    if (!writer) { draft.markChanged(); return; }
    const document = editorDocument(root);
    if (conflict || sharedError) draft.markChanged(document);
    else stageCheckpoint(document);
  };

  const reconcileShared = async () => {
    if (!writer || pending || stagingRef.current) return;
    const generation = ++editEpoch.current;
    try {
      await writer.settled();
      const payload = await getListBoardTaskNote(taskId, listId);
      if (!mountedRef.current || generation !== editEpoch.current || stagingRef.current) return;
      if (!validSnapshot(payload, taskId, listId) || !payload.draftSlot) throw new Error("Shared note identity could not be reconciled.");
      if (sharedError || !payload.mutable || payload.draftSlot.revision !== writer.revision()
        || (payload.note?.updatedAt ?? null) !== version) {
        onReconcile(payload);
      }
    } catch (failure: unknown) {
      if (mountedRef.current && generation === editEpoch.current) setSharedError(formatInvokeError(failure));
    }
  };
  useEffect(() => {
    if (!writer) return;
    const onFocus = () => { void reconcileShared(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  });

  const command = (name: string, value?: string) => {
    const root = editorRef.current;
    if (!root || pending || stagingRef.current) return;
    if (!selectionInsideEditor()) root.focus();
    document.execCommand(name, false, value);
    checkpoint(root);
    setDirty(true);
    setEditorError(null);
  };

  const save = async () => {
    const root = editorRef.current;
    if (!root || pending || stagingRef.current || conflict || sharedError) return;
    ++editEpoch.current;
    normalizeAutoLinkedAnchors(root, true);
    autoLinkEditorUrls(root);
    const document = editorDocument(root);
    draft.markChanged(document);
    stagingRef.current = true;
    setStaging(true);
    try {
      const revision = writer ? await writer.stage({ base: draft.baseVersion(), document }) : undefined;
      // Navigation during staging leaves the draft recoverable, without
      // invoking a save callback attached to an obsolete task panel.
      if (!mountedRef.current) return;
      await onSave(document, () => {
        draft.finish();
        setDirty(false);
      }, revision);
    } catch (failure: unknown) {
      setSharedError(formatInvokeError(failure));
    } finally {
      stagingRef.current = false;
      setStaging(false);
    }
  };

  const discard = async () => {
    if (pending || stagingRef.current || sharedError) return;
    ++editEpoch.current;
    stagingRef.current = true;
    setStaging(true);
    try {
      // A divergent local copy can be discarded without changing a different
      // window's shared draft. An accepted draft is cleared by exact revision.
      if (writer && !draft.sharedConflict) await writer.stage(null);
      draft.finish();
      if (mountedRef.current) await onReload();
    } catch (failure: unknown) {
      setSharedError(formatInvokeError(failure));
    } finally {
      stagingRef.current = false;
      setStaging(false);
    }
  };

  const closeLargePresentation = () => {
    if (!largePresentation) return;
    setLargePresentation(false);
    window.requestAnimationFrame(() => presentationButtonRef.current?.focus());
  };

  const toggleLargePresentation = () => {
    if (largePresentation) {
      closeLargePresentation();
    } else {
      setLargePresentation(true);
    }
  };

  const handlePresentationKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!largePresentation) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeLargePresentation();
      return;
    }
    if (event.key !== "Tab" || !editorShellRef.current) return;

    const focusable = focusableElements(editorShellRef.current);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !editorShellRef.current.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const presentationLabel = largePresentation ? "Return to compact notes" : "Open larger notes editor";

  return (
    <>
      <div
        className="task-notes__large-backdrop motion-modal"
        data-task-note-large-backdrop="true"
        aria-hidden="true"
        hidden={!largePresentation}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeLargePresentation();
        }}
      />
      <div
        id={presentationId}
        ref={editorShellRef}
        className="task-notes__editor-shell motion-modal"
        data-task-note-editor="true"
        data-task-note-presentation={largePresentation ? "large" : "compact"}
        data-task-note-resizable={largePresentation ? "true" : "false"}
        role={largePresentation ? "dialog" : undefined}
        aria-modal={largePresentation ? true : undefined}
        aria-label={largePresentation ? `Edit notes for ${taskTitle}` : undefined}
        onKeyDown={handlePresentationKeyDown}
      >
        <div className="task-notes__toolbar" role="toolbar" aria-label="Note formatting">
          <span className="task-notes__large-title type-metadata" aria-hidden={!largePresentation}>
            {taskTitle}
          </span>
          <ToolbarButton label="Bold" disabled={pending} onAction={() => command("bold")}><strong>B</strong></ToolbarButton>
          <ToolbarButton label="Italic" disabled={pending} onAction={() => command("italic")}><em>I</em></ToolbarButton>
          <ToolbarButton label="Strikethrough" disabled={pending} onAction={() => command("strikeThrough")}><s>S</s></ToolbarButton>
          <ToolbarButton label="Bulleted list" disabled={pending} onAction={() => command("insertUnorderedList")}>•</ToolbarButton>
          <ToolbarButton label="Numbered list" disabled={pending} onAction={() => command("insertOrderedList")}>1.</ToolbarButton>
          <ToolbarButton label="Undo" disabled={pending} onAction={() => command("undo")}><ActionIcon name="undo" /></ToolbarButton>
          <ToolbarButton label="Redo" disabled={pending} onAction={() => command("redo")}><ActionIcon name="redo" /></ToolbarButton>
          <Tooltip content={presentationLabel} align="end" boundarySelector=".task-notes__editor-shell">
            <button
              ref={presentationButtonRef}
              type="button"
              className="task-notes__toolbar-button task-notes__presentation-button motion-interactive"
              data-task-note-control="presentation"
              aria-label={presentationLabel}
              aria-controls={presentationId}
              aria-expanded={largePresentation}
              disabled={pending}
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleLargePresentation}
            >
              <ActionIcon name={largePresentation ? "shrink" : "expand"} />
            </button>
          </Tooltip>
        </div>
        <div
          ref={editorRef}
          className="task-notes__editor"
          contentEditable={!pending}
          spellCheck
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Task note"
          data-task-note-control="editor"
          onInput={() => {
            const root = editorRef.current;
            const selection = root ? captureSelectionOffsets(root) : null;
            if (root) {
              const normalized = normalizeAutoLinkedAnchors(root);
              const linked = autoLinkEditorUrls(root);
              if (normalized || linked) restoreSelectionOffsets(root, selection);
              checkpoint(root);
            }
            setDirty(true);
            setEditorError(null);
          }}
          onClick={(event: ReactMouseEvent<HTMLDivElement>) => {
            const target = event.target as Element;
            if (target.closest("a")) event.preventDefault();
          }}
        >
          <EditableDocument document={initialDocument} />
        </div>
        {conflict && (
          <div className="task-notes__draft-conflict type-metadata" role="alert">
            The saved note or shared draft changed. Review your draft before saving.
            <button type="button" disabled={pending || Boolean(sharedError)} onClick={() => {
              ++editEpoch.current;
              draft.acceptVersion();
              setConflict(false);
              const root = editorRef.current;
              if (root) stageCheckpoint(editorDocument(root));
            }}>Keep draft</button>
            <button type="button" disabled={pending || Boolean(sharedError)} onClick={() => void discard()}>Discard draft</button>
          </div>
        )}
        <div className="task-notes__editor-footer">
          <span className="type-metadata">{dirty ? "Unsaved changes" : "Saved content loaded"}</span>
          {writer && dirty && !conflict ? (
            <button type="button" className="task-notes__delete motion-interactive"
              data-task-note-control="discard-draft"
              disabled={pending || Boolean(sharedError)} onClick={() => void discard()}>
              Discard draft
            </button>
          ) : null}
          <button
            type="button"
            className="task-notes__save motion-interactive"
            data-task-note-control="save"
            disabled={pending || conflict || Boolean(sharedError)}
            onClick={() => void save()}
          >
            {pending ? "Saving…" : "Save note"}
          </button>
        </div>
        {sharedError ? <span className="task-notes__error type-metadata" role="alert">
          Shared draft could not be updated. Your local text is retained. {sharedError}
          {" "}<button type="button" disabled={pending} onClick={() => void reconcileShared()}>Reload draft</button>
        </span> : null}
        {editorError ? <span className="task-notes__error type-metadata" role="alert">{editorError}</span> : null}
      </div>
    </>
  );
}

function validSnapshot(
  payload: BoardTaskNoteSnapshot,
  taskId: string,
  listId: string,
): boolean {
  return payload.taskId === taskId && payload.listId === listId;
}

export function TaskNotes({
  taskId,
  listId,
  taskTitle,
  expanded,
  canExpand,
  readOnly,
  allowTitleEdit = false,
  onTitleCommitted,
  onToggleExpanded,
  onMutationStatus,
  onRefreshBlocked,
}: TaskNotesProps) {
  const [snapshot, setSnapshot] = useState<BoardTaskNoteSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [locallyBlocked, setLocallyBlocked] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);
  const panelGeneration = useRef(0);
  useLayoutEffect(() => {
    panelGeneration.current += 1;
    return () => { panelGeneration.current += 1; };
  }, [expanded, taskId, listId]);
  const sharedTitle = useSharedTitleDraft(allowTitleEdit && expanded && !readOnly ? { taskId, listId, saved: taskTitle } : null);
  const titleDraft = sharedTitle.text;
  const titleConflict = sharedTitle.conflict;
  const [titleError, setTitleError] = useState<string | null>(null);
  const titleSaveInFlight = useRef(false);

  useEffect(() => {
    if (!expanded) return;
    let disposed = false;
    setLoading(true);
    setPanelError(null);
    setLocallyBlocked(false);
    void getListBoardTaskNote(taskId, listId)
      .then((payload) => {
        if (disposed) return;
        if (!validSnapshot(payload, taskId, listId)) {
          setSnapshot(null);
          setPanelError("Authoritative note details did not match this task. Reopen the board before editing.");
          setLoading(false);
          return;
        }
        setSnapshot(payload);
        setPanelError(null);
        setLoading(false);
      })
      .catch((failure: unknown) => {
        if (disposed) return;
        setSnapshot(null);
        setPanelError(formatInvokeError(failure));
        setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [expanded, taskId, listId]);

  const refreshAfterCommit = async (generation = panelGeneration.current) => {
    const payload = await getListBoardTaskNote(taskId, listId);
    if (generation !== panelGeneration.current) return;
    if (!validSnapshot(payload, taskId, listId)) {
      throw new Error("authoritative note refresh returned a mismatched task/list identity");
    }
    setSnapshot(payload);
    setPanelError(null);
  };

  const handleCommittedRefreshFailure = (failure: unknown) => {
    const detail = formatInvokeError(failure);
    const message = `Note change was saved, but authoritative task details could not refresh. ${detail} Switch lists or reopen this board before making more task changes.`;
    setLocallyBlocked(true);
    setPanelError("Notes changed, but this panel is stale. Reopen the board before editing again.");
    onRefreshBlocked(message);
  };

  const saveTitle = async () => {
    if (!allowTitleEdit || titleConflict || readOnly || pending || locallyBlocked || titleSaveInFlight.current || !sharedTitle.ready || sharedTitle.error) return;
    const title = titleDraft.trim();
    if (!title || title === sharedTitle.saved) return;
    const generation = panelGeneration.current;
    titleSaveInFlight.current = true;
    setPending(true);
    setTitleError(null);
    onMutationStatus("", null);
    try {
      const staged = await sharedTitle.prepareSave();
      if (!staged || generation !== panelGeneration.current) return;
      try {
        await updateListBoardTaskTitle({ ...staged.request });
      } catch (failure: unknown) {
        if (generation === panelGeneration.current) {
          const detail = formatInvokeError(failure);
          setTitleError(detail);
          onMutationStatus("Could not save task title.", detail);
          sharedTitle.refresh();
        }
        return;
      }
      staged.committed();
      if (generation !== panelGeneration.current) return;
      onMutationStatus("Task title saved.", null);
      try {
        await onTitleCommitted?.(title);
        sharedTitle.refresh();
      } catch (failure: unknown) {
        const detail = formatInvokeError(failure);
        setLocallyBlocked(true);
        setTitleError("Title changed, but this Focus view is stale. Reopen Focus before editing again.");
        onRefreshBlocked("Task title was saved, but authoritative Focus details could not refresh. " + detail);
      }
    } finally {
      titleSaveInFlight.current = false;
      if (generation === panelGeneration.current) setPending(false);
    }
  };

  const saveNote = async (document: NoteDocument, committed: () => void, draftRevision?: string | null) => {
    const generation = panelGeneration.current;
    if (!snapshot || !snapshot.mutable || readOnly || pending || locallyBlocked) return;
    if (!validSnapshot(snapshot, taskId, listId)) return;
    if (!beginNoteWrite(taskId)) {
      setPanelError("Another change to this note is still saving.");
      return;
    }
    try {
      setPending(true);
      setPanelError(null);
      onMutationStatus("", null);
      try {
        await saveListBoardTaskNote({
          taskId,
          listId,
          expectedUpdatedAt: snapshot.note?.updatedAt ?? null,
          ...(draftRevision !== undefined ? { draftRevision } : {}),
          document,
        });
      } catch (failure: unknown) {
        const detail = formatInvokeError(failure);
        setPanelError(detail);
        onMutationStatus("Could not save task note.", detail);
        return;
      }

      committed();
      onMutationStatus("Task note saved.", null);
      try {
        await refreshAfterCommit(generation);
      } catch (failure: unknown) {
        if (generation === panelGeneration.current) handleCommittedRefreshFailure(failure);
      }
    } finally {
      endNoteWrite(taskId);
      setPending(false);
    }
  };

  const deleteNote = async () => {
    const generation = panelGeneration.current;
    const current = snapshot?.note;
    if (!snapshot?.mutable || readOnly || !current || pending || locallyBlocked) return;
    if (!validSnapshot(snapshot, taskId, listId)) return;
    if (!beginNoteWrite(taskId)) {
      setPanelError("Another change to this note is still saving.");
      return;
    }
    try {
      setPending(true);
      setPanelError(null);
      onMutationStatus("", null);
      try {
        await deleteListBoardTaskNote({
          taskId,
          listId,
          expectedUpdatedAt: current.updatedAt,
        });
      } catch (failure: unknown) {
        const detail = formatInvokeError(failure);
        setPanelError(detail);
        onMutationStatus("Could not delete task note.", detail);
        return;
      }

      onMutationStatus("Task note deleted.", null);
      try {
        await refreshAfterCommit(generation);
      } catch (failure: unknown) {
        if (generation === panelGeneration.current) handleCommittedRefreshFailure(failure);
      }
    } finally {
      endNoteWrite(taskId);
      setPending(false);
    }
  };

  const note = snapshot?.note ?? null;
  const editable = Boolean(snapshot?.mutable) && !readOnly && !locallyBlocked;
  const initialDocument = note?.document ?? EMPTY_NOTE;

  return (
    <div
      className="task-notes"
      data-task-notes={expanded ? "expanded" : "collapsed"}
      data-task-note-task-id={taskId}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="task-notes__trigger motion-interactive"
        data-task-note-control="toggle"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Collapse" : "Expand"} notes for ${taskTitle}`}
        disabled={pending || (!expanded && !canExpand)}
        draggable={false}
        onClick={onToggleExpanded}
      >
        <span>{note ? "Notes" : "Add notes"}</span>
        <ActionIcon name={expanded ? "chevron-up" : "chevron-down"} />
      </button>

      {expanded ? (
        <div className="task-notes__panel" data-task-note-panel="true">
          {loading ? (
            <span className="type-metadata" role="status">Loading notes…</span>
          ) : panelError && !snapshot ? (
            <span className="task-notes__error type-metadata" role="alert">{panelError}</span>
          ) : snapshot && validSnapshot(snapshot, taskId, listId) ? (
            <>
              {editable && allowTitleEdit ? (
                <form
                  className="task-notes__title-editor"
                  data-task-note-title-editor="true"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveTitle();
                  }}
                >
                  <label>
                    <span className="type-metadata">Live task title</span>
                    <input
                      value={titleDraft}
                      disabled={pending || sharedTitle.busy || !sharedTitle.ready}
                      aria-label="Live task title"
                      onChange={(event) => {
                        sharedTitle.change(event.target.value);
                        setTitleError(null);
                      }}
                    />
                  </label>
                  <button
                    type="submit"
                    className="task-notes__save motion-interactive"
                    data-task-note-control="save-title"
                    disabled={pending || sharedTitle.busy || !sharedTitle.ready || titleConflict || Boolean(sharedTitle.error) || titleDraft.trim().length === 0 || titleDraft.trim() === sharedTitle.saved}
                  >
                    Save title
                  </button>
                  {(titleConflict || sharedTitle.error) && (
                    <span className="task-notes__error type-metadata" role="alert">
                      {sharedTitle.error ?? ("Review your draft against “" + sharedTitle.saved + "”.")}
                      {" "}<button type="button" disabled={pending || sharedTitle.busy} onClick={sharedTitle.error ? sharedTitle.refresh : sharedTitle.keep}>{sharedTitle.error ? "Reload draft" : "Keep draft"}</button>
                    </span>
                  )}
                  {sharedTitle.ready && titleDraft !== sharedTitle.saved && (
                    <button type="button" disabled={pending || sharedTitle.busy} onClick={() => {
                      void sharedTitle.discard().then(discarded => { if (discarded) sharedTitle.refresh(); });
                    }}>Discard title draft</button>
                  )}
                  {titleError ? (
                    <span className="task-notes__error type-metadata" role="alert">{titleError}</span>
                  ) : null}
                </form>
              ) : null}

              {editable ? (
                <RichNoteEditor
                  key={JSON.stringify([taskId, listId, note?.updatedAt, editorRevision])}
                  taskId={taskId}
                  listId={listId}
                  version={note?.updatedAt ?? null}
                  sharedSlot={snapshot.draftSlot}
                  onReconcile={payload => {
                    if (!validSnapshot(payload, taskId, listId)) return;
                    setSnapshot(payload);
                    setPanelError(null);
                    setEditorRevision(value => value + 1);
                  }}
                  onReload={async () => {
                    // A late discard readback must not repaint another task
                    // or a reopened panel of the same task.
                    const generation = panelGeneration.current;
                    await refreshAfterCommit(generation);
                    if (generation === panelGeneration.current) setEditorRevision(value => value + 1);
                  }}
                  initialDocument={initialDocument}
                  pending={pending}
                  taskTitle={taskTitle}
                  onSave={saveNote}
                />
              ) : note ? (
                <NoteViewer document={note.document} />
              ) : (
                <span className="task-notes__empty type-metadata">No notes yet.</span>
              )}

              <div className="task-notes__inline-close">
                <button
                  type="button"
                  className="task-notes__close motion-interactive"
                  data-task-note-control="close"
                  aria-label={`Close notes for ${taskTitle}`}
                  disabled={pending}
                  onClick={onToggleExpanded}
                >
                  <ActionIcon name="close" />
                  Close
                </button>
              </div>

              {editable && note ? (
                <div className="task-notes__saved-preview">
                  <div className="task-notes__saved-preview-heading type-metadata">
                    <span>Saved note</span>
                    <button
                      type="button"
                      className="task-notes__delete motion-interactive"
                      data-task-note-control="delete"
                      disabled={pending}
                      onClick={() => void deleteNote()}
                    >Delete</button>
                  </div>
                  <NoteViewer document={note.document} />
                </div>
              ) : null}

              {readOnly ? (
                <span className="task-notes__readonly type-metadata">All Lists shows Notes as read-only.</span>
              ) : locallyBlocked ? (
                <span className="task-notes__readonly type-metadata">Reload this board before editing Notes again.</span>
              ) : null}

              {panelError ? <span className="task-notes__error type-metadata" role="alert">{panelError}</span> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
