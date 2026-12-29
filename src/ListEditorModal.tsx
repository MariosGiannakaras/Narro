import { ActionIcon } from "./ActionIcon";
import {
  type ChangeEvent, type CSSProperties, type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState,
} from "react";
import { createPortal } from "react-dom";
import { restoreAvailableFocus } from "./focusReturn";
import type { HomeListCardSnapshot } from "./HomeDashboard";
import type { ListEditorRequest } from "./listEditorApi";
import { BuiltinListIcon, isBuiltinListIconId } from "./BuiltinListIcon";
import { ListIcon } from "./ListIcon";
import { BuiltinIconPalette, EmojiPalette, ListAppearancePicker, type PickerTab, SpectrumColorPopover, useListEditorPosition } from "./ListEditorPopovers";
import { listIconContrast } from "./listSpectrumColor";
import "./listEditorModal.css";

const MAX_ICON_BYTES = 1_048_576;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const COLOR_SWATCHES = [
  "#48d6c5", "#b7d96d", "#5da7e8", "#8a78dc", "#e0a34d", "#df716b",
] as const;

export type ListEditorMode = "create" | "edit";
type ListEditorModalProps = {
  mode: ListEditorMode;
  entity?: "list" | "folder";
  anchor?: HTMLElement | null;
  initialList?: Pick<HomeListCardSnapshot, "id" | "title" | "color" | "iconAsset" | "iconId">;
  onRequestClose: () => void;
  onSave: (request: ListEditorRequest) => Promise<void>;
};
type IconDraft =
  | { kind: "keep" }
  | { kind: "letter" }
  | { kind: "builtin"; id: string }
  | { kind: "upload"; file: File; previewUrl: string };

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

async function validateIconFile(file: File): Promise<string | null> {
  if (file.size === 0) return "The selected icon is empty.";
  if (file.size > MAX_ICON_BYTES) return "Icons must be 1 MiB or smaller.";

  const extension = extensionOf(file.name);
  if (!["jpg", "jpeg", "png", "svg"].includes(extension)) {
    return "Choose a JPG, PNG, or SVG image.";
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (extension === "png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < signature.length || !signature.every((value, index) => bytes[index] === value)) {
      return "The selected file is not a valid PNG image.";
    }
  }
  if ((extension === "jpg" || extension === "jpeg")
    && (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)) {
    return "The selected file is not a valid JPG image.";
  }
  if (extension !== "svg") {
    // A matching file signature alone does not mean WebView can show an icon.
    try {
      const decoded = await createImageBitmap(file);
      decoded.close();
    } catch {
      return extension === "png"
        ? "The selected file is not a valid PNG image."
        : "The selected file is not a valid JPG image.";
    }
  }
  if (extension === "svg") {
    const text = new TextDecoder().decode(bytes).trimStart().toLowerCase();
    const hasSvgRoot = text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"));
    const unsafe = text.includes("<script") || text.includes("javascript:") || text.includes("<!doctype");
    if (!hasSvgRoot || unsafe) return "The selected SVG cannot be used as a list icon.";
  }

  return null;
}

export function ListEditorModal({
  mode, initialList, entity = "list", anchor, onRequestClose, onSave,
}: ListEditorModalProps) {
  const panelId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const iconButtonRef = useRef<HTMLButtonElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const restoreOpener = useRef(true);
  const colorAtOpen = useRef(initialList?.color ?? COLOR_SWATCHES[0]);
  const savingRef = useRef(false);
  const iconRequestRef = useRef(0);
  const iconValidationPendingRef = useRef(false);
  const iconValidationErrorRef = useRef(false);
  const mountedRef = useRef(true);
  const [title, setTitle] = useState(initialList?.title ?? "");
  const [color, setColor] = useState(initialList?.color ?? COLOR_SWATCHES[0]);
  const [tab, setTab] = useState<PickerTab | null>(null);
  const [iconDraft, setIconDraft] = useState<IconDraft>(
    mode === "edit" ? { kind: "keep" } : { kind: "letter" },
  );
  const [error, setError] = useState<string | null>(null);
  const [iconValidationPending, setIconValidationPending] = useState(false);
  const [iconValidationError, setIconValidationError] = useState(false);
  const iconDraftRef = useRef<IconDraft>(iconDraft);
  const [saving, setSaving] = useState(false);
  const heading = (mode === "create" ? "Create a new " : "Edit ") + entity;
  const submitLabel = mode === "create" ? "Create" : "Save changes";
  const initial = Array.from(title.trim())[0]?.toLocaleUpperCase() || (entity === "folder" ? "F" : "L");
  const retainedIcon = mode === "edit" && Boolean(initialList?.iconAsset) && iconDraft.kind === "keep";
  const builtinIconId = iconDraft.kind === "builtin" ? iconDraft.id
    : iconDraft.kind === "keep" && initialList?.iconId && isBuiltinListIconId(initialList.iconId)
      ? initialList.iconId : null;
  const iconLabel = iconDraft.kind === "upload" ? iconDraft.file.name
    : retainedIcon ? "Current local icon retained" : "Choose an image";
  const normalizedTitle = title.trim();
  const canSubmit = normalizedTitle.length > 0 && !saving
    && !iconValidationPending && !iconValidationError;
  const isPresetColor = COLOR_SWATCHES.some((preset) => preset === color.toLowerCase());
  const previewColor = HEX_COLOR.test(color) ? color : COLOR_SWATCHES[0];

  useLayoutEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    openerRef.current = anchor ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    titleInputRef.current?.focus({ preventScroll: true });
    const owner = dialogRef.current;
    return () => {
      mountedRef.current = false;
      iconRequestRef.current += 1;
      if (restoreOpener.current && (owner?.contains(document.activeElement) || document.activeElement === document.body)) {
        restoreAvailableFocus(openerRef.current, document.getElementById("main-content"));
      }
    };
  }, [anchor]);

  useListEditorPosition(dialogRef, openerRef);

  // A new icon choice invalidates all outstanding file readers synchronously.
  // React state alone cannot guard Save in the same browser event turn.
  function cancelIconValidation() {
    iconRequestRef.current += 1;
    iconValidationPendingRef.current = false;
    iconValidationErrorRef.current = false;
    setIconValidationPending(false);
    setIconValidationError(false);
  }
  function selectIconDraft(draft: IconDraft) {
    cancelIconValidation();
    iconDraftRef.current = draft;
    setIconDraft(draft);
    setError(null);
  }

  // The blob URL belongs to exactly one draft; changing selection or cancelling
  // revokes it, but never modifies the already-persisted uploaded file.
  useEffect(() => () => {
    if (iconDraft.kind === "upload") URL.revokeObjectURL(iconDraft.previewUrl);
  }, [iconDraft]);

  function requestClose() {
    if (savingRef.current) return;
    cancelIconValidation();
    onRequestClose();
  }

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (savingRef.current || !(event.target instanceof Node)) return;
      if (!dialogRef.current?.contains(event.target)) {
        // Do not steal focus from the destination of a pointer action.
        restoreOpener.current = false;
        requestClose();
      } else if (tab && !document.getElementById(panelId)?.contains(event.target)
        && !pickerTriggerRef.current?.contains(event.target)) {
        setTab(null);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [onRequestClose, tab, panelId]);

  function openPicker(next: PickerTab, trigger: HTMLButtonElement) {
    if (savingRef.current) return;
    if (tab && pickerTriggerRef.current === trigger) {
      closePicker();
      return;
    }
    pickerTriggerRef.current = trigger;
    colorAtOpen.current = color;
    setTab(next);
  }
  function closePicker() {
    setTab(null);
    restoreAvailableFocus(pickerTriggerRef.current, iconButtonRef.current);
  }
  function applyIcon(id: string | null) {
    selectIconDraft(id ? { kind: "builtin", id } : { kind: "letter" });
    closePicker();
  }
  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (tab) {
        setColor(colorAtOpen.current);
        closePicker();
      } else {
        requestClose();
      }
    } else if (event.key === "Enter" && event.target === titleInputRef.current) {
      event.preventDefault();
      if (canSubmit) titleInputRef.current?.form?.requestSubmit();
    }
  }
  async function handleIconChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || savingRef.current || !mountedRef.current) return;
    const request = ++iconRequestRef.current;
    iconValidationPendingRef.current = true;
    iconValidationErrorRef.current = false;
    setIconValidationPending(true);
    setIconValidationError(false);
    setError(null);
    try {
      const validationError = await validateIconFile(file);
      if (!mountedRef.current || request !== iconRequestRef.current || savingRef.current) return;
      if (validationError) {
        iconValidationErrorRef.current = true;
        setIconValidationError(true);
        setError(validationError);
        return;
      }
      const draft: IconDraft = { kind: "upload", file, previewUrl: URL.createObjectURL(file) };
      iconDraftRef.current = draft;
      setIconDraft(draft);
      if (document.getElementById(panelId)?.contains(document.activeElement)) closePicker();
      setError(null);
    } catch (failure) {
      if (!mountedRef.current || request !== iconRequestRef.current) return;
      iconValidationErrorRef.current = true;
      setIconValidationError(true);
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (mountedRef.current && request === iconRequestRef.current) {
        iconValidationPendingRef.current = false;
        setIconValidationPending(false);
      }
    }
  }
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || savingRef.current || iconValidationPendingRef.current
      || iconValidationErrorRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setTab(null);
    setError(null);
    try {
      const selectedIcon = iconDraftRef.current;
      const iconSelection = selectedIcon.kind === "upload"
        ? {
            kind: "upload" as const,
            filename: selectedIcon.file.name,
            bytes: Array.from(new Uint8Array(await selectedIcon.file.arrayBuffer())),
          }
        : selectedIcon.kind === "builtin" ? { kind: "builtin" as const, id: selectedIcon.id }
          : selectedIcon.kind === "keep" ? { kind: "keep" as const }
            : { kind: "letter" as const };
      await onSave({ title: normalizedTitle, color, iconUpload: null, iconSelection });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      savingRef.current = false;
      setSaving(false);
    }
  }

  return createPortal(
    <div ref={dialogRef} className="list-editor-modal" role="dialog" aria-modal="false"
      aria-label={heading} data-list-editor-mode={mode} data-list-editor-entity={entity}
      onKeyDown={handleDialogKeyDown}>
      <form className="list-editor-modal__form" onSubmit={handleSubmit}>
        <input ref={fileInputRef} className="list-editor-modal__file-input"
          type="file" tabIndex={-1}
          accept=".jpg,.jpeg,.png,.svg,image/jpeg,image/png,image/svg+xml"
          aria-label={"Choose a " + entity + " icon"}
          onChange={(event) => void handleIconChange(event)} disabled={saving} />
        <div className="list-editor-modal__name">
          <button type="button" ref={iconButtonRef} className="list-editor-modal__upload-circle motion-interactive"
            aria-label={"Choose " + entity + " appearance"} aria-controls={tab ? panelId : undefined}
            aria-expanded={tab !== null} disabled={saving}
            title={iconLabel}
            style={{
              "--selected-list-color": previewColor,
              "--list-preview-contrast": listIconContrast(previewColor),
            } as CSSProperties}
            onClick={(event) => openPicker("Icons", event.currentTarget)}>
            {iconDraft.kind === "upload" ? <img src={iconDraft.previewUrl} alt="" />
              : builtinIconId ? <BuiltinListIcon id={builtinIconId} />
                : retainedIcon && initialList
                  ? <ListIcon listId={initialList.id} iconAsset={initialList.iconAsset}
                      fallback={initial} imageClassName="list-editor-modal__upload-image" />
                  : <span aria-hidden="true">{initial}</span>}
          </button>
          <label className="list-editor-modal__field">
            <input ref={titleInputRef} type="text" value={title}
              aria-label={entity === "list" ? "List name" : "Folder name"}
              onChange={(event) => setTitle(event.target.value)} autoComplete="off"
              placeholder={entity === "list" ? "Enter your list title" : "Enter your folder title"}
              spellCheck required disabled={saving}
              aria-invalid={normalizedTitle.length === 0 && title.length > 0 ? "true" : undefined} />
          </label>
          <button type="button" className="list-editor-modal__close motion-interactive"
            aria-label={"Close " + entity + " editor"} onClick={requestClose} disabled={saving}><ActionIcon name="close" /></button>
        </div>
        <div className="list-editor-modal__color-options">
          <button type="button"
            className="list-editor-modal__swatch list-editor-modal__swatch--custom motion-interactive"
            aria-label={"Pick a custom " + entity + " color"} aria-controls={tab ? panelId : undefined}
            aria-expanded={tab === "Color"} data-custom-color-trigger="true"
            data-selected={!isPresetColor ? "true" : "false"}
            onClick={(event) => openPicker("Color", event.currentTarget)} disabled={saving}>
            <span aria-hidden="true">{!isPresetColor ? "✓" : "+"}</span>
          </button>
          <div className="list-editor-modal__swatches" role="radiogroup" aria-label={"Preset " + entity + " colors"}>
            {COLOR_SWATCHES.map((swatch) => {
              const selected = color.toLowerCase() === swatch;
              return (
                <label key={swatch} className="list-editor-modal__swatch"
                  style={{ "--list-editor-swatch": swatch } as CSSProperties}
                  data-selected={selected ? "true" : "false"}>
                  <input type="radio" name="list-color" value={swatch} checked={selected}
                    aria-label={"Color " + swatch}
                    disabled={saving} onChange={() => { setColor(swatch); setTab(null); }} />
                  <span aria-hidden="true">{selected ? "✓" : ""}</span>
                </label>
              );
            })}
          </div>
        </div>
        {iconValidationPending && <span role="status">Checking image…</span>}
        {error ? <div className="list-editor-modal__error" role="alert">{error}</div> : null}
        <footer className="list-editor-modal__footer">
          <button type="button" className="list-editor-modal__cancel motion-interactive"
            onClick={requestClose} disabled={saving}>Cancel</button>
          <button type="submit" className="list-editor-modal__submit motion-interactive"
            disabled={!canSubmit}>{saving ? "Saving…" : submitLabel}</button>
        </footer>
      </form>
      {tab && !saving && (
        <ListAppearancePicker tab={tab} onChange={setTab} dialogRef={dialogRef} panelId={panelId}>
          {tab === "Color" && (
            <SpectrumColorPopover color={color} onChange={setColor} onClose={closePicker} saving={saving} />
          )}
          {tab === "Icons" && (
            <BuiltinIconPalette selectedId={builtinIconId} initial={initial} onSelect={applyIcon} saving={saving} />
          )}
          {tab === "Emoji" && <EmojiPalette selectedId={builtinIconId} onSelect={applyIcon} />}
          {tab === "Image" && (
            <div className="list-appearance__image">
              <span className="list-editor-modal__upload-label">{iconLabel}</span>
              <span className="type-metadata">JPG, PNG or SVG · up to 1 MiB</span>
              <button type="button" onClick={() => fileInputRef.current?.click()}>Choose file</button>
              <button type="button" onClick={() => applyIcon(null)}>Use initial letter</button>
            </div>
          )}
        </ListAppearancePicker>
      )}
    </div>,
    document.body,
  );
}
