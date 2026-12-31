import { ActionIcon } from "./ActionIcon";
import { invoke } from "@tauri-apps/api/core";
import { type CSSProperties, type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { ListEditorModal } from "./ListEditorModal";
import type { ListEditorRequest } from "./listEditorApi";
import { formatInvokeError } from "./diagnosticApi";
import { ListIcon } from "./ListIcon";
import { listIconContrast } from "./listSpectrumColor";
import { Menu, MenuItem } from "./overlayPrimitives";
import "./homeDashboard.css";

export type HomeTaskPreview = {
  id: string;
  title: string;
  estSeconds: number | null;
};

export type HomeListCardSnapshot = {
  id: string;
  title: string;
  color: string | null;
  iconAsset: string | null;
  iconId?: string | null;
  previewTasks: HomeTaskPreview[];
  pendingCount: number;
  aggregateEstSeconds: number;
};

type FolderRef = { id: string; revision: string };
export type HomeFolder = FolderRef & Pick<HomeListCardSnapshot, "title" | "color" | "iconAsset" | "iconId"> & {
  collapsed: boolean;
  listIds: string[];
  pendingCount: number;
};

type FolderTarget = { kind: "root" } | { kind: "folder"; folder: FolderRef };
type FolderChange =
  | { kind: "create"; request: ListEditorRequest }
  | { kind: "edit"; folder: FolderRef; request: ListEditorRequest }
  | { kind: "collapse"; folder: FolderRef; collapsed: boolean }
  | { kind: "delete"; folder: FolderRef }
  | { kind: "move"; list: string; from: FolderTarget; to: FolderTarget };

const folderRef = ({ id, revision }: HomeFolder): FolderRef => ({ id, revision });
const targetOf = (folder?: HomeFolder): FolderTarget =>
  folder ? { kind: "folder", folder: folderRef(folder) } : { kind: "root" };

type Placement = {
  folders: HomeFolder[];
  parent?: HomeFolder;
  onMove: (to?: HomeFolder) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
};

export type HomeSnapshot = {
  folders?: HomeFolder[];
  startupListId?: string;
  lists: HomeListCardSnapshot[];
  pendingCount: number;
  aggregateEstSeconds: number;
};

export type HomeListCardActions = {
  onOpen?: () => void;
  onEdit?: () => void;
  onDuplicate?: () => void;
  onArchive?: () => void;
};

type HomeDashboardProps = {
  onInitialList?: (listId?: string) => void;
  fixtureSnapshot?: HomeSnapshot;
  fixtureHour?: number;
  fixtureHoverListId?: string;
  refreshKey?: number;
  actionError?: string | null;
  getListCardActions?: (list: HomeListCardSnapshot) => HomeListCardActions | undefined;
  onOpenAllLists?: () => void;
  onCreateList?: () => void;
};

type DisplayCard = {
  id: string;
  title: string;
  color: string | null;
  iconAsset: string | null;
  iconId?: string | null;
  previewTasks: HomeTaskPreview[];
  pendingCount: number;
  aggregateEstSeconds: number;
  aggregate?: boolean;
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function formatEstimate(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "—";
  const totalMinutes = Math.max(1, Math.ceil(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function pendingLabel(count: number): string {
  return `${count} pending ${count === 1 ? "task" : "tasks"}`;
}

function safeAccent(color: string | null): CSSProperties | undefined {
  if (!color || !HEX_COLOR.test(color)) return undefined;
  return {
    "--home-list-accent": color,
    "--home-list-icon-contrast": listIconContrast(color),
  } as CSSProperties;
}

function ListCard({
  card,
  actions,
  placement,
  fixtureHovered = false,
}: {
  card: DisplayCard;
  actions?: HomeListCardActions;
  placement?: Placement;
  fixtureHovered?: boolean;
}) {
  const initial = card.aggregate ? "A" : Array.from(card.title.trim())[0]?.toLocaleUpperCase() || "L";
  const hasMenu = Boolean(placement || actions?.onEdit || actions?.onDuplicate || actions?.onArchive);
  const [choosing, setChoosing] = useState(false);
  const menuSlot = useRef<HTMLSpanElement>(null);

  function chooseFolder(open: boolean) {
    setChoosing(open);
    window.requestAnimationFrame(() => menuSlot.current?.querySelector<HTMLButtonElement>(
      open ? '[data-folder-options] [role="menuitem"]' : '[data-move-folder] [role="menuitem"]',
    )?.focus());
  }

  return (
    <article
      className={`home-list-card${card.aggregate ? " home-list-card--aggregate" : ""}`}
      data-home-card={card.aggregate ? "all-lists" : "list"}
      data-list-id={card.id}
      data-fixture-hovered={fixtureHovered ? "true" : "false"}
      style={safeAccent(card.color)}
      draggable={Boolean(placement)}
      onDragStart={placement?.onDragStart}
      onDragEnd={placement?.onDragEnd}
    >
      <header className="home-list-card__header">
        <span className="home-list-card__icon" aria-hidden="true">
          <ListIcon
            listId={card.id}
            iconAsset={card.iconAsset}
            iconId={card.iconId}
            fallback={initial}
            imageClassName="home-list-card__icon-image"
          />
        </span>
        <h3 className="home-list-card__title">{card.title}</h3>
        <span className="home-list-card__action-slot" ref={menuSlot}>
          {hasMenu ? (
            <Menu
              triggerLabel={`More actions for ${card.title}`}
              trigger={<ActionIcon name="more" />}
              align="end"
              onDismiss={() => setChoosing(false)}
            >
              {placement && choosing ? (
                <div data-folder-options="true" role="group" aria-label="Move to folder"
                  onKeyDown={event => {
                    if (event.key === "Escape" || event.key === "ArrowLeft") {
                      event.stopPropagation();
                      event.preventDefault();
                      chooseFolder(false);
                    }
                  }}>
                  <MenuItem closeOnSelect={false} onSelect={() => chooseFolder(false)}>Back</MenuItem>
                  {placement.parent && <MenuItem onSelect={() => placement.onMove()}>Move out of folder</MenuItem>}
                  {placement.folders.filter(folder => folder.id !== placement.parent?.id).map(folder =>
                    <MenuItem key={folder.id} onSelect={() => placement.onMove(folder)}><span>{folder.title}</span></MenuItem>)}
                </div>
              ) : <>
              {actions?.onEdit ? <MenuItem onSelect={actions.onEdit}><ActionIcon name="edit-list" />Edit List</MenuItem> : null}
              {actions?.onDuplicate ? <MenuItem onSelect={actions.onDuplicate}><ActionIcon name="copy-list" />Duplicate</MenuItem> : null}
              {placement && <div data-move-folder="true" role="none">
                <MenuItem closeOnSelect={false} onSelect={() => chooseFolder(true)}><ActionIcon name="folder" />Move to folder<ActionIcon name="chevron-right" size={12} /></MenuItem>
              </div>}
              {actions?.onArchive ? (
                <>
                  <div role="separator" className="home-list-card__menu-separator" />
                  <MenuItem onSelect={actions.onArchive}><ActionIcon name="archive-list" />Archive List</MenuItem>
                </>
              ) : null}
              </>}
            </Menu>
          ) : null}
        </span>
      </header>

      <div className="home-list-card__preview" aria-label={`${card.title} task preview`}>
        {card.previewTasks.length > 0 ? (
          card.previewTasks.map((task, index) => (
            <div className="home-list-card__task" key={task.id}>
              <span className="home-list-card__task-ordinal type-metadata" aria-hidden="true">{index + 1}</span>
              <span className="home-list-card__task-title type-task-title">{task.title}</span>
              {task.estSeconds ? (
                <span className="home-list-card__task-est type-metadata">
                  {formatEstimate(task.estSeconds)}
                </span>
              ) : null}
            </div>
          ))
        ) : (
          <p className="home-list-card__empty">No pending task previews</p>
        )}

        {actions?.onOpen ? (
          <button
            type="button"
            className="home-list-card__open motion-interactive"
            onClick={actions.onOpen}
          >
            Open
          </button>
        ) : null}
      </div>

      <footer className="home-list-card__footer type-metadata">
        <span>{pendingLabel(card.pendingCount)}</span>
        <span>Est: {formatEstimate(card.aggregateEstSeconds)}</span>
      </footer>
    </article>
  );
}

function CreateListTile({ onCreate }: { onCreate: () => void }) {
  return (
    <button
      type="button"
      className="home-create-list-tile motion-interactive"
      data-home-create-list="true"
      onClick={onCreate}
    >
      <span className="home-create-list-tile__plus" aria-hidden="true">+</span>
      <span>CREATE LIST</span>
    </button>
  );
}

export function HomeDashboard({
  onInitialList,
  fixtureSnapshot,
  fixtureHour,
  fixtureHoverListId,
  refreshKey = 0,
  actionError = null,
  getListCardActions,
  onOpenAllLists,
  onCreateList,
}: HomeDashboardProps) {
  const [snapshot, setSnapshot] = useState<HomeSnapshot | null>(fixtureSnapshot ?? null);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [editor, setEditor] = useState<{ anchor: HTMLElement; folder?: HomeFolder } | null>(null);
  const [confirm, setConfirm] = useState<HomeFolder | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const drag = useRef<{ list: string; parent?: HomeFolder } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const newFolderButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const folders = snapshot?.folders ?? [];
  const byId = new Map(snapshot?.lists.map(list => [list.id, list] as const));
  const grouped = new Set(folders.flatMap(folder => folder.listIds));
  const ungrouped = snapshot?.lists.filter(list => !grouped.has(list.id)) ?? [];

  async function mutate(change: FolderChange) {
    if (fixtureSnapshot || writing.current) return;
    writing.current = true;
    setBusy(true);
    setFolderError(null);
    const saving = change.kind === "edit" || change.kind === "create";
    try {
      await invoke<void>("mutate_home_folder", { change });
      if (!mounted.current) return;
      if (saving) {
        setEditor(null);
        editor?.anchor.focus({ preventScroll: true });
      }
      if (change.kind === "delete") {
        setConfirm(null);
        newFolderButton.current?.focus({ preventScroll: true });
      }
      setRetryKey(value => value + 1);
    } catch (failure) {
      if (!mounted.current) return;
      const message = formatInvokeError(failure);
      if (saving) throw new Error(message);
      setFolderError(message);
      setConfirm(null);
      setRetryKey(value => value + 1);
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function endDrag() {
    drag.current = null;
    setOver(null);
  }

  function dropZone(folder?: HomeFolder) {
    const key = folder?.id ?? "root";
    return {
      "data-home-drop": key,
      "data-drag-over": over === key,
      onDragOver(event: DragEvent<HTMLElement>) {
        if (!drag.current || busy || drag.current.parent?.id === folder?.id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(key);
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setOver(value => value === key ? null : value);
        }
      },
      onDrop(event: DragEvent<HTMLElement>) {
        const moving = drag.current;
        if (!moving) return;
        event.preventDefault();
        endDrag();
        if (moving.parent?.id === folder?.id || busy) return;
        void mutate({ kind: "move", list: moving.list, from: targetOf(moving.parent), to: targetOf(folder) });
      },
    };
  }

  function renderList(list: HomeListCardSnapshot, parent?: HomeFolder) {
    return <ListCard key={list.id} card={list} actions={getListCardActions?.(list)}
      fixtureHovered={fixtureHoverListId === list.id}
      placement={folders.length && !fixtureSnapshot && !editor && !busy ? {
        parent, folders,
        onMove: to => void mutate({ kind: "move", list: list.id, from: targetOf(parent), to: targetOf(to) }),
        onDragStart(event) {
          if (event.target !== event.currentTarget) { event.preventDefault(); return; }
          drag.current = { list: list.id, parent };
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-narro-list", list.id);
        },
        onDragEnd: endDrag,
      } : undefined} />;
  }

  useEffect(() => {
    if (fixtureSnapshot) return;

    let disposed = false;
    void invoke<HomeSnapshot>("get_home_snapshot")
      .then((payload) => {
        if (!disposed) {
          setSnapshot(payload);
          onInitialList?.(payload.startupListId);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          onInitialList?.();
          setSnapshot(null);
          setError(formatInvokeError(failure));
        }
      });

    return () => {
      disposed = true;
    };
  }, [fixtureSnapshot, refreshKey, retryKey, onInitialList]);

  const greetingHour = fixtureHour ?? new Date().getHours();
  const aggregateCard = useMemo<DisplayCard | null>(() => {
    if (!snapshot || snapshot.lists.length === 0) return null;
    return {
      id: "all-lists",
      title: "All Lists",
      color: null,
      iconAsset: null,
      previewTasks: snapshot.lists.flatMap((list) => list.previewTasks).slice(0, 4),
      pendingCount: snapshot.pendingCount,
      aggregateEstSeconds: snapshot.aggregateEstSeconds,
      aggregate: true,
    };
  }, [snapshot]);

  return (
    <section className="home-dashboard" data-home-dashboard="main" aria-labelledby="home-title">
      <header className="home-dashboard__greeting">
        <p className="home-dashboard__eyebrow type-metadata">Home</p>
        <h1 id="home-title" className="home-dashboard__title type-page-title">
          {greetingForHour(greetingHour)}
        </h1>
        <p className="home-dashboard__subtitle">Plan the next work that deserves your attention.</p>
      </header>

      <section className="home-dashboard__lists" aria-labelledby="home-lists-title">
        <div className="home-dashboard__section-heading">
          <h2 id="home-lists-title" className="type-section-title">Your Lists</h2>
          <p>Lists with your upcoming tasks</p>
          {snapshot && !fixtureSnapshot && <button type="button" ref={newFolderButton}
            className="home-folder__action motion-interactive" data-create-folder="true"
            onClick={event => {
              if (busy || editor) return;
              setConfirm(null);
              setEditor({ anchor: event.currentTarget });
            }}><ActionIcon name="plus" /> New folder</button>}
        </div>

        {folderError && <p role="alert" className="home-dashboard__error">{folderError}</p>}
        {editor && <ListEditorModal mode={editor.folder ? "edit" : "create"} entity="folder"
          initialList={editor.folder} anchor={editor.anchor}
          onRequestClose={() => {
            setEditor(null);
            editor.anchor.focus({ preventScroll: true });
          }}
          onSave={request => mutate(editor.folder
            ? { kind: "edit", folder: folderRef(editor.folder), request }
            : { kind: "create", request })} />}

        {actionError ? (
          <div className="home-dashboard__error" role="alert">
            List action failed. {actionError}
          </div>
        ) : null}

        {error ? (
          <div className="home-dashboard__error" role="alert">
            <span>Home data could not be loaded. {error}</span>
            <button type="button" className="home-dashboard__retry motion-interactive"
              data-home-read-retry="true"
              onClick={() => {
                setError(null);
                setSnapshot(null);
                setRetryKey((value) => value + 1);
              }}>Retry loading lists</button>
          </div>
        ) : snapshot === null ? (
          <div className="home-dashboard__loading" role="status">Loading your local lists…</div>
        ) : snapshot.lists.length === 0 && !folders.length ? (
          <div className="home-dashboard__empty">
            <strong>No lists yet</strong>
            <span>Your local lists will appear here after you create one.</span>
            {onCreateList ? (
              <button type="button" className="motion-interactive" onClick={onCreateList}>
                Create your first list
              </button>
            ) : null}
          </div>
        ) : (
          <div className="home-folders" aria-busy={busy}>
            <div className="home-dashboard__grid" data-home-list-count={snapshot.lists.length} {...dropZone()}>
              {aggregateCard ? (
                <ListCard
                  card={aggregateCard}
                  actions={onOpenAllLists ? { onOpen: onOpenAllLists } : undefined}
                />
              ) : null}
              {ungrouped.map(list => renderList(list))}
              {onCreateList ? <CreateListTile onCreate={onCreateList} /> : null}
              {folders.length > 0 && <span className="home-folders__hint type-metadata">
                Drag a list here to move it out of a folder.
              </span>}
            </div>
            {folders.map(folder => {
              const panelId = "home-folder-" + folder.id;
              return (
                <section key={folder.id} className="home-folder" {...dropZone(folder)}
                  style={safeAccent(folder.color)} aria-label={folder.title}>
                  <header className="home-folder__header">
                    <button className="home-folder__toggle motion-interactive" type="button"
                      aria-expanded={!folder.collapsed} aria-controls={panelId}
                      onClick={() => void mutate({ kind: "collapse", folder: folderRef(folder), collapsed: !folder.collapsed })}>
                      <ActionIcon name={folder.collapsed ? "chevron-right" : "chevron-down"} />
                      <span className="home-list-card__icon" aria-hidden="true">
                        <ListIcon listId={folder.id} iconId={folder.iconId} iconAsset={folder.iconAsset}
                          fallback={Array.from(folder.title.trim())[0]?.toLocaleUpperCase() || "F"}
                          imageClassName="home-list-card__icon-image" />
                      </span>
                      <span className="home-folder__title">{folder.title}</span>
                      <span className="type-metadata">{pendingLabel(folder.pendingCount)}</span>
                    </button>
                    <button className="home-folder__action motion-interactive" type="button"
                      aria-label={`Edit folder ${folder.title}`}
                      onClick={event => {
                        if (busy || editor) return;
                        setConfirm(null);
                        setEditor({ folder, anchor: event.currentTarget });
                      }}>Edit</button>
                    <button className="home-folder__action motion-interactive" type="button"
                      aria-label={`Delete folder ${folder.title}`} aria-expanded={confirm?.id === folder.id}
                      data-folder-delete={folder.id}
                      onClick={() => {
                        if (busy || editor) return;
                        setConfirm(confirm?.id === folder.id ? null : folder);
                      }}><ActionIcon name="trash" /></button>
                  </header>
                  {confirm?.id === folder.id && <div role="group" className="home-folder__confirm"
                    aria-label="Confirm folder removal"
                    onKeyDown={event => {
                      if (event.key === "Escape" && !busy) {
                        event.preventDefault();
                        event.stopPropagation();
                        setConfirm(null);
                        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>("[data-folder-delete]")?.focus();
                      }
                    }}>
                    <span>Delete this folder? All lists and tasks will be kept.</span>
                    <button type="button" disabled={busy} autoFocus onClick={event => {
                      setConfirm(null);
                      event.currentTarget.closest("section")?.querySelector<HTMLButtonElement>("[data-folder-delete]")?.focus();
                    }}>Cancel</button>
                    <button type="button" disabled={busy}
                      onClick={() => void mutate({ kind: "delete", folder: folderRef(confirm) })}>Delete folder</button>
                  </div>}
                  <div id={panelId} hidden={folder.collapsed}>
                    {!folder.collapsed && (folder.listIds.length ? (
                      <div className="home-dashboard__grid">
                        {folder.listIds.map(id => {
                          const list = byId.get(id);
                          return list ? renderList(list, folder) : null;
                        })}
                      </div>
                    ) : <p className="home-folders__hint type-metadata">Drag a list here or choose Move to folder on its card.</p>)}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}
