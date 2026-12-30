import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "./App.css";
import { AppShell } from "./AppShell";
import { HomeDashboard, type HomeSnapshot } from "./HomeDashboard";
import { SearchPalette, type SearchPaletteMode } from "./SearchPalette";
import type { SearchPaletteData } from "./searchPaletteApi";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const requestedMode = params.get("mode");
const nonmodal = params.get("presentation") === "nonmodal";
const mode = requestedMode === "results"
  || requestedMode === "no-results"
  || requestedMode === "task-create"
  ? requestedMode
  : "empty";

document.documentElement.dataset.theme = theme;
document.body.classList.add("visual-fixture-body");
if (nonmodal) document.body.classList.add("search-palette-fixture--main");

const homeSnapshot: HomeSnapshot = {
  pendingCount: 5,
  aggregateEstSeconds: 9000,
  lists: [
    {
      id: "91111111-1111-4111-8111-111111111111",
      title: "Project Atlas",
      color: "#48d6c5",
      iconAsset: null,
      pendingCount: 3,
      aggregateEstSeconds: 5400,
      previewTasks: [
        { id: "92111111-1111-4111-8111-111111111111", title: "Draft project update", estSeconds: 1800 },
      ],
    },
    {
      id: "91111111-1111-4111-8111-111111111112",
      title: "Study",
      color: "#b7d96d",
      iconAsset: null,
      pendingCount: 2,
      aggregateEstSeconds: 3600,
      previewTasks: [
        { id: "92111111-1111-4111-8111-111111111112", title: "Review chapter notes", estSeconds: 3600 },
      ],
    },
  ],
};

const searchData: SearchPaletteData = {
  lists: homeSnapshot.lists.map((list) => ({ id: list.id, title: list.title })),
  tasks: [
    {
      id: "92111111-1111-4111-8111-111111111111",
      listId: "91111111-1111-4111-8111-111111111111",
      listTitle: "Project Atlas",
      title: "Draft project update",
      lane: "Today",
    },
    {
      id: "92111111-1111-4111-8111-111111111112",
      listId: "91111111-1111-4111-8111-111111111112",
      listTitle: "Study",
      title: "Review chapter notes",
      lane: "This Week",
    },
    {
      id: "92111111-1111-4111-8111-111111111113",
      listId: "91111111-1111-4111-8111-111111111111",
      listTitle: "Project Atlas",
      title: "Archive project receipts",
      lane: "Backlog",
    },
  ],
};

const initialMode: SearchPaletteMode = mode === "task-create" ? "task-create" : "search";
const initialQuery = mode === "results" ? "project" : mode === "no-results" ? "unfindable" : "";
const fixtureAction = () => undefined;

function FixtureSurface() {
  return (
    <>
      <AppShell
        fixtureMode
        homeContent={<HomeDashboard fixtureSnapshot={homeSnapshot} fixtureHour={10} />}
      />
      <SearchPalette
        open
        presentation={nonmodal ? "nonmodal" : "modal"}
        fixtureData={searchData}
        initialMode={initialMode}
        initialQuery={initialQuery}
        onRequestClose={fixtureAction}
        onOpenList={fixtureAction}
        onOpenTask={fixtureAction}
        onAddList={fixtureAction}
        onGoReports={fixtureAction}
        onTaskCreated={fixtureAction}
      />
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Search palette fixture root is missing.");
flushSync(() => {
  createRoot(root).render(<FixtureSurface />);
});
requestAnimationFrame(() => requestAnimationFrame(() => {
  const group = document.querySelector<HTMLElement>(mode === "empty"
    ? '[data-search-palette-actions="true"]' : '[data-search-palette-results="true"]');
  const rows = group ? Array.from(group.querySelectorAll<HTMLElement>('.search-palette__option')) : [];
  const geometry = rows.map(row => row.getBoundingClientRect().toJSON());
  const narrow = window.innerWidth <= 512;
  const horizontal = mode === "empty" && !narrow;
  const layoutPass = mode !== "empty" && mode !== "results" || geometry.length > 0 && geometry.every((rect, i) => {
    if (rect.left < -1 || rect.right > window.innerWidth + 1) return false;
    if (i === 0) return true;
    const previous = geometry[i - 1];
    return horizontal ? Math.abs(rect.top - previous.top) <= 1 && rect.left >= previous.right - 1
      : rect.top >= previous.bottom - 1;
  });
  const contract = document.createElement("script");
  contract.id = "search-palette-contract";
  contract.type = "application/json";
  const palette = document.querySelector<HTMLElement>('.search-palette')!;
  const paletteRect = palette.getBoundingClientRect();
  const actionsHeading = document.getElementById('search-palette-actions-title');
  const actionIcons = document.querySelectorAll<HTMLElement>('[data-search-palette-actions] .search-palette__option-icon');
  const viewportContainmentPass = paletteRect.left >= -1 && paletteRect.top >= -1
    && paletteRect.right <= innerWidth + 1 && paletteRect.bottom <= innerHeight + 1;
  const upperPlacementPass = innerWidth <= 576 || innerHeight < 600
    || paletteRect.top >= 20 && paletteRect.top < innerHeight * 0.35;
  const quickHeadingCasePass = !actionsHeading || getComputedStyle(actionsHeading).textTransform === 'none';
  // This is the current Search design: three visible accent glyphs without the
  // former opaque icon boxes, each inside a separately outlined action row.
  const unboxedActionGlyphsPass = actionIcons.length === 0 || actionIcons.length === 3 && Array.from(actionIcons).every(icon => {
    const option = icon.closest<HTMLElement>('.search-palette__option');
    const iconStyle = getComputedStyle(icon);
    const optionStyle = option ? getComputedStyle(option) : null;
    return Boolean(icon.querySelector('svg'))
      && iconStyle.backgroundColor === 'rgba(0, 0, 0, 0)'
      && Boolean(optionStyle && optionStyle.borderTopWidth !== '0px' && optionStyle.borderTopStyle === 'solid')
      && Boolean(optionStyle && iconStyle.color !== optionStyle.color);
  });
  const backdrop = palette.closest<HTMLElement>(".search-palette-backdrop")!;
  const toolbar = document.querySelector<HTMLElement>(".app-shell__topbar")!;
  const close = palette.querySelector<HTMLButtonElement>(".search-palette__close");
  const utilities = Array.from(toolbar.querySelectorAll<HTMLButtonElement>(".app-shell__utility-button"));
  const utilitiesReachable = utilities.length === 2 && utilities.every(button => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return Boolean(hit && button.contains(hit));
  });
  const mainUtilityPass = !nonmodal || (palette.getAttribute("aria-modal") === null
    && getComputedStyle(backdrop).pointerEvents === "none"
    && getComputedStyle(palette).pointerEvents === "auto"
    && paletteRect.top >= toolbar.getBoundingClientRect().bottom - 1
    && utilitiesReachable
    && (mode === "task-create" || Boolean(close && close.getAttribute("aria-label") === "Close search" && close.querySelector("svg"))));
  contract.textContent = JSON.stringify({ mode, theme, presentation: nonmodal ? "nonmodal" : "modal",
    viewport: window.innerWidth, layoutPass, horizontal, geometry,
    viewportContainmentPass, upperPlacementPass, quickHeadingCasePass, unboxedActionGlyphsPass, mainUtilityPass,
    paletteGeometry: paletteRect.toJSON() });
  document.body.appendChild(contract);
  document.documentElement.dataset.searchPaletteFixtureReady = "true";
}));
