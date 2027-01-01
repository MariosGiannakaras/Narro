import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outputDirectory = path.resolve(root, process.argv[2] ?? "artifacts/visual-regression");
const themes = ["light", "dark"];
const expectedCapture = { width: 1280, height: 720 };
const homeGeometry = new Map();
const listCardStateGeometry = new Map();
const listEditorGeometry = new Map();
const listBoardGeometry = new Map();

function invariant(condition, message) {
  if (!condition) throw new Error(`Visual fixture validation failed: ${message}`);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function validatePng(screenshotPath, label, expected = expectedCapture) {
  invariant(fs.existsSync(screenshotPath), `${label} screenshot is missing`);
  invariant(fs.statSync(screenshotPath).size > 10_000, `${label} screenshot is unexpectedly small`);

  const png = fs.readFileSync(screenshotPath);
  const pngHeader = png.subarray(0, 8);
  invariant(pngHeader.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${label} capture is not a PNG`);
  invariant(png.length >= 24, `${label} PNG is missing its IHDR dimensions`);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  invariant(width === expected.width && height === expected.height, `${label} screenshot dimensions are ${width}x${height}, expected ${expected.width}x${expected.height}`);
}

function readVisualContract(domPath, label) {
  invariant(fs.existsSync(domPath), `${label} captured DOM is missing`);
  const dom = fs.readFileSync(domPath, "utf8");
  invariant(dom.includes('data-visual-fixture-ready="true"'), `${label} fixture did not report ready state`);

  const match = dom.match(/<script id="visual-contract" type="application\/json">([\s\S]*?)<\/script>/);
  invariant(match, `${label} visual contract was not present in captured DOM`);
  return { dom, contract: JSON.parse(match[1]) };
}

function validateShellContract(shell, label, theme, wide = false) {
  invariant(shell.theme === theme, `${label} contract theme differs`);
  if (wide) {
    invariant(shell.viewport?.width === 1920 && shell.viewport?.height === 1080, `${label} wide viewport contract differs: ${JSON.stringify(shell.viewport)}`);
    invariant(shell.shell?.width === 1800 && shell.shell?.height === 960, `${label} wide shell geometry differs`);
  } else {
    invariant(shell.viewport?.width === expectedCapture.width && shell.viewport?.height === expectedCapture.height, `${label} viewport contract differs`);
    invariant(shell.shell?.width === 960 && shell.shell?.height === 560, `${label} shell geometry differs from 960x560 fixture contract`);
  }
  invariant(shell.sidebar?.width === 208, `${label} sidebar width differs from 208px contract`);
  invariant(shell.primaryNav?.height === 56, `${label} primary navigation height differs from 56px contract`);
  const utility = shell.utilityControls;
  invariant(utility?.controls?.map(control => control.destination).join(",") === "search,settings"
    && utility.controls.every(control => control.contained && control.centered
      && control.width === 40 && control.height === 40 && control.iconWidth === 20 && control.iconHeight === 20
      && control.text === "" && control.iconHidden && control.iconNonfocusable
      && control.label === (control.destination === "search" ? "Search" : "Settings")
      && control.tooltip === (control.destination === "search" ? "Search (Ctrl+F)" : "Settings"))
    && utility.separate, `${label} icon-only Search/Settings target or accessibility geometry differs: ${JSON.stringify(utility)}`);
  invariant(utility.controls[0].expanded === "false", `${label} closed Search utility must expose its actual state`);
  const chrome = shell.titleBar;
  invariant(chrome?.height === 28 && chrome.fillsShell && chrome.belowChrome && chrome.dragWidth > 100 && chrome.canvasMatch,
    `${label} custom title bar must fit above workspace, use its canvas color and retain a usable drag region`);
  invariant(chrome.controls?.map(control => control.action).join(",") === "minimize,maximize,close"
    && chrome.controls.every(control => control.contained && control.label && control.width >= 40 && control.height === 28),
    `${label} caption controls must be labeled, separated from drag and contained`);
}

function validateListEditorFixture(theme, mode) {
  const fixtureName = `list-editor-${mode}`;
  const label = `${fixtureName}-${theme}`;
  const screenshotPath = path.join(outputDirectory, `${label}.png`);
  const domPath = path.join(outputDirectory, `${label}.html`);
  validatePng(screenshotPath, label);

  const { dom, contract } = readVisualContract(domPath, label);
  invariant(contract.fixture === fixtureName, `${label} contract fixture identity differs`);
  validateShellContract(contract, label, theme);
  invariant(dom.includes('role="dialog"'), `${label} dialog role is missing`);
  invariant(dom.includes('aria-modal="false"'), `${label} list editor must be non-modal`);
  invariant(dom.includes('aria-label="Close list editor"'), `${label} close control label is missing`);
  invariant(dom.includes('aria-label="Choose list appearance"'), `${label} icon picker is missing`);
  invariant(dom.includes(".jpg,.jpeg,.png,.svg"), `${label} accepted icon formats are missing`);
  invariant(dom.includes('role="radiogroup"'), `${label} color radiogroup is missing`);
  invariant(dom.includes('data-selected="true"'), `${label} selected color state is missing`);
  invariant(dom.includes('type="text"'), `${label} title input is missing`);
  invariant(dom.includes(">Cancel<"), `${label} Cancel action is missing`);

  if (mode === "create") {
    invariant(dom.includes("Create a new list"), `${label} create heading is missing`);
    invariant(dom.includes(">Create<"), `${label} Create action is missing`);
  } else {
    invariant(dom.includes("Edit list"), `${label} edit heading is missing`);
    invariant(dom.includes('value="Work"'), `${label} edit title is not prefilled`);
    invariant(dom.includes("Current local icon retained"), `${label} retained local icon state is missing`);
    invariant(dom.includes("Save changes"), `${label} Save changes action is missing`);
  }

  for (const [name, node] of [
    ["modal", contract.modal],
    ["upload target", contract.upload],
    ["color swatches", contract.swatches],
    ["title input", contract.titleInput],
    ["Cancel", contract.cancel],
    ["submit", contract.submit],
  ]) {
    invariant(node?.width > 0 && node?.height > 0, `${label} ${name} has invalid geometry`);
  }

  invariant(
    contract.layoutViewport?.width > 0 && contract.layoutViewport?.height > 0,
    `${label} measured DOM layout viewport is missing or invalid`,
  );
  invariant(contract.backdrop === false, `${label} list editor must not dim Home`);
  invariant(contract.bounds.top >= 0 && contract.bounds.left >= 0
    && contract.bounds.right <= contract.layoutViewport.width + 1
    && contract.bounds.bottom <= contract.layoutViewport.height + 1,
    `${label} editor exceeds the visible viewport`);
  invariant(contract.modal.width <= 352, `${label} editor exceeds the 22rem width contract`);
  invariant(contract.upload.width === contract.upload.height, `${label} icon upload target is not circular geometry`);
  invariant(contract.cancel.height === contract.submit.height, `${label} footer actions differ in height`);

  listEditorGeometry.set(`${mode}-${theme}`, {
    modal: {
      width: contract.modal.width,
      height: contract.modal.height,
      borderRadius: contract.modal.borderRadius,
    },
    upload: contract.upload,
    swatches: contract.swatches,
    titleInput: contract.titleInput,
    cancel: contract.cancel,
    submit: contract.submit,
  });
}

function validateListBoardFixture(theme, aggregate, wide = false) {
  const fixtureName = wide ? "list-board-wide" : aggregate ? "list-board-all" : "list-board";
  const label = `${fixtureName}-${theme}`;
  const screenshotPath = path.join(outputDirectory, `${label}.png`);
  const domPath = path.join(outputDirectory, `${label}.html`);
  validatePng(screenshotPath, label, wide ? { width: 1920, height: 1080 } : expectedCapture);

  const { dom, contract } = readVisualContract(domPath, label);
  invariant(contract.fixture === fixtureName, `${label} contract fixture identity differs`);
  validateShellContract(contract, label, theme, wide);
  invariant(dom.includes('data-list-board="main"'), `${label} list-board identity is missing`);
  invariant(dom.includes('data-board-lane-count="4"'), `${label} four-lane contract is missing`);
  invariant(
    dom.includes(`data-board-target="${aggregate ? "all_lists" : "list"}"`),
    `${label} target identity differs`,
  );
  invariant(dom.includes('data-board-list-selector="true"'), `${label} confirmed board list selector is missing`);
  invariant(dom.includes('aria-label="Planning list"'), `${label} board list selector label is missing`);
  invariant(dom.includes('data-today-progress="true"'), `${label} Today progress treatment is missing`);
  invariant(dom.includes('data-week-progress="true"'), `${label} This Week progress treatment is missing`);
  invariant(dom.includes("Done"), `${label} lane done/total labels are missing`);
  invariant(
    dom.includes('class="board-list-picker__current"'),
    `${label} collapsed planning picker label is missing`,
  );
  if (aggregate) {
    invariant(dom.includes(">All Lists</span>"), `${label} aggregate picker title is missing`);
    invariant(
      dom.includes('data-board-selected-target="__all_lists__"'),
      `${label} selector does not reflect the aggregate target`,
    );
  } else {
    invariant(
      dom.includes('data-board-selected-target="11111111-1111-4111-8111-111111111111"'),
      `${label} selector does not reflect the Work-list target`,
    );
    invariant(dom.includes(">Work<"), `${label} Work selector/list title is missing`);
  }

  const laneMarkers = ["Backlog", "This Week", "Today", "Done"].map((title) =>
    dom.indexOf(`data-board-lane="${title}"`),
  );
  invariant(laneMarkers.every((index) => index >= 0), `${label} one or more board lanes are missing`);
  invariant(
    laneMarkers.every((index, position) => position === 0 || index > laneMarkers[position - 1]),
    `${label} board lane order differs from Backlog / This Week / Today / Done`,
  );
  invariant(dom.includes('data-board-add-slot="reserved"'), `${label} future add-action geometry is not reserved`);
  invariant(dom.includes('data-completed="true"'), `${label} Done projection does not contain a completed task`);
  invariant(dom.includes("Est:"), `${label} lane/task estimate metadata is missing`);

  if (wide) {
    const geometry = contract.wideGeometry;
    invariant(geometry?.overflow === false && geometry.columns?.length === 4,
      `${label} wide Board has horizontal overflow or missing columns`);
    invariant(geometry.columns.map(column => column.title).join(",") === "Backlog,This Week,Today,Done",
      `${label} wide Board column order differs`);
    invariant(geometry.columns.every(column => !column.folded && column.contained
      && column.width >= 320 && column.width <= 380 && column.height > 0
      && column.cards.length > 0 && column.cards.every(card => card.contained && !card.overflow && card.width > 0 && card.height > 0)),
      `${label} wide Board lane/card containment differs: ${JSON.stringify(geometry)}`);
    invariant(new Set(geometry.columns.map(column => column.height)).size === 1,
      `${label} wide Board lanes do not share a stable height`);
  } else {
    invariant(Array.isArray(contract.foldedSides) && contract.foldedSides.length === 2
      && contract.foldedSides.every(side => side.folded && side.expanded === "false"
        && side.width > 0 && side.hiddenTasks), `${label} default folded side lanes must hide their task geometry`);
  }
  // The individual and aggregate production-Board fixtures deliberately exercise
  // singular (1 task) and plural (2 tasks) Done date headings at the same narrow
  // four-column shell width. Check actual rendered children/geometry, not only
  // static CSS or a detached mockup.
  invariant(Array.isArray(contract.doneHeadings) && contract.doneHeadings.length === 1,
    `${label} must render exactly one dated Done group`);
  const doneHeading = contract.doneHeadings[0];
  const expectedDoneCount = aggregate ? 2 : 1;
  invariant(doneHeading.dateKey === "2026-09-08",
    `${label} completion grouping changed the local day`);
  invariant(doneHeading.count === expectedDoneCount,
    `${label} Done group count differs from authoritative fixture tasks`);
  invariant(doneHeading.dateText.length > 0,
    `${label} date label is not rendered`);
  invariant(doneHeading.countText === `${expectedDoneCount} ${aggregate ? "tasks" : "task"}`,
    `${label} Done heading singular/plural copy is incorrect`);
  invariant(Number.isFinite(doneHeading.dateRight)
    && Number.isFinite(doneHeading.countLeft)
    && Number.isFinite(doneHeading.countRight)
    && Number.isFinite(doneHeading.headingRight) && doneHeading.headingRight > doneHeading.countLeft,
  `${label} Done heading geometry is invalid`);
  invariant(doneHeading.dateRight <= doneHeading.countLeft,
    `${label} Done date overlaps the right-hand group count`);
  invariant(doneHeading.countRight <= doneHeading.headingRight,
    `${label} Done count extends beyond its own heading`);
  invariant(!doneHeading.dateOverflows && !doneHeading.countOverflows,
    `${label} Done date or count text is clipped`);

  if (aggregate) {
    invariant(dom.includes("All Lists"), `${label} aggregate title is missing`);
    invariant(dom.includes('title="Work"'), `${label} Work origin label is missing`);
    invariant(dom.includes('title="Personal"'), `${label} Personal origin label is missing`);
  } else {
    invariant(dom.includes(">Work<"), `${label} individual list title is missing`);
  }

  for (const [name, node] of [
    ["board", contract.board],
    ["lanes", contract.lanes],
    ["first lane", contract.firstLane],
    ["first task", contract.firstTask],
  ]) {
    invariant(node?.width > 0 && node?.height > 0, `${label} ${name} has invalid geometry`);
  }
  invariant(contract.lanes.width <= contract.board.width, `${label} lane grid overflows board width`);
  invariant(contract.firstLane.borderRadius === "12px", `${label} lane radius differs from panel contract`);
  invariant(contract.firstTask.borderRadius === "10px", `${label} baseline task row radius differs from task-card contract`);
  invariant(contract.headerTitle?.width > 0 && contract.headerTitle?.height > 0
    && contract.headerTitle.fontSize === "20px", `${label} compact Board heading contract differs`);
  invariant(contract.firstTask.backgroundColor !== contract.firstLane.backgroundColor,
    `${label} card surface must be visibly distinct from its lane`);
  invariant(contract.cardEdges?.left === "1px" && contract.cardEdges?.top === "1px"
    && contract.cardEdges.shadow !== "none", `${label} card edge/elevation hierarchy differs`);
  invariant(dom.includes('aria-describedby="list-board-description"'),
    `${label} visually simplified header must retain accessible Board instructions`);

  listBoardGeometry.set(`${fixtureName}-${theme}`, {
    board: { width: contract.board.width, height: contract.board.height },
    lanes: { width: contract.lanes.width, height: contract.lanes.height },
    firstLane: {
      width: contract.firstLane.width,
      height: contract.firstLane.height,
      borderRadius: contract.firstLane.borderRadius,
    },
    foldedSides: contract.foldedSides,
    ...(wide ? { wideGeometry: contract.wideGeometry } : {}),
    firstTask: {
      width: contract.firstTask.width,
      height: contract.firstTask.height,
      borderRadius: contract.firstTask.borderRadius,
    },
  });
}

for (const theme of themes) {
  const screenshotPath = path.join(outputDirectory, `${theme}.png`);
  const domPath = path.join(outputDirectory, `${theme}.html`);
  const baselinePath = path.join(root, "tests", "visual-fixtures", `${theme}.json`);

  validatePng(screenshotPath, theme);
  const { contract: actual } = readVisualContract(domPath, theme);
  const expected = readJson(baselinePath);
  invariant(stableJson(actual) === stableJson(expected), `${theme} geometry/style contract differs from baseline\nExpected: ${JSON.stringify(expected, null, 2)}\nActual: ${JSON.stringify(actual, null, 2)}`);

  const shellLabel = `app-shell-${theme}`;
  const shellScreenshotPath = path.join(outputDirectory, `${shellLabel}.png`);
  const shellDomPath = path.join(outputDirectory, `${shellLabel}.html`);
  validatePng(shellScreenshotPath, shellLabel);

  const { dom: shellDom, contract: shell } = readVisualContract(shellDomPath, shellLabel);
  invariant(shellDom.includes('data-app-shell="main"'), `${shellLabel} app-shell identity is missing`);
  invariant(shellDom.includes('data-active-destination="home"'), `${shellLabel} default Home destination is missing`);
  invariant(shell.fixture === "app-shell", `${shellLabel} contract fixture identity differs`);
  validateShellContract(shell, shellLabel, theme);

  const homeLabel = `home-${theme}`;
  const homeScreenshotPath = path.join(outputDirectory, `${homeLabel}.png`);
  const homeDomPath = path.join(outputDirectory, `${homeLabel}.html`);
  validatePng(homeScreenshotPath, homeLabel);

  const { dom: homeDom, contract: home } = readVisualContract(homeDomPath, homeLabel);
  invariant(homeDom.includes('data-app-shell="main"'), `${homeLabel} app-shell identity is missing`);
  invariant(homeDom.includes('data-active-destination="home"'), `${homeLabel} active Home destination is missing`);
  invariant(homeDom.includes('data-home-dashboard="main"'), `${homeLabel} Home dashboard identity is missing`);
  invariant(homeDom.includes("Your Lists"), `${homeLabel} Your Lists heading is missing`);
  invariant(homeDom.includes("All Lists"), `${homeLabel} All Lists aggregate card is missing`);
  invariant(homeDom.includes("Work"), `${homeLabel} representative Work list card is missing`);
  invariant(homeDom.includes("Personal"), `${homeLabel} representative Personal list card is missing`);
  invariant(!homeDom.includes("Edit List"), `${homeLabel} must not expose callback-gated Edit List without a target`);
  invariant(!homeDom.includes('data-home-create-list="true"'), `${homeLabel} must not expose callback-gated Create List without a target`);
  invariant(home.fixture === "home", `${homeLabel} contract fixture identity differs`);
  validateShellContract(home, homeLabel, theme);
  invariant(home.home?.width > 0 && home.home?.height > 0, `${homeLabel} Home content has invalid geometry`);
  invariant(home.aggregateCard?.width > 0 && home.aggregateCard?.height > 0, `${homeLabel} aggregate card has invalid geometry`);
  invariant(home.listCard?.width > 0 && home.listCard?.height > 0, `${homeLabel} list card has invalid geometry`);
  invariant(home.aggregateCard?.borderRadius === home.listCard?.borderRadius, `${homeLabel} card radius contract diverges`);
  const type = home.mainType;
  invariant(type?.consistent === true && type.labels > 5 && type.size === "15px" && type.weight === "500"
    && type.configured?.length === 3 && type.system?.length === 3
    && [...type.configured, ...type.system].every(width => Number.isFinite(width) && width > 0),
    `${homeLabel} Main task/nav typography or glyph metrics differs: ${JSON.stringify(type)}`);

  homeGeometry.set(theme, {
    home: { width: home.home.width, height: home.home.height },
    aggregateCard: { width: home.aggregateCard.width, height: home.aggregateCard.height },
    listCard: { width: home.listCard.width, height: home.listCard.height },
  });

  const stateLabel = `list-card-states-${theme}`;
  const stateScreenshotPath = path.join(outputDirectory, `${stateLabel}.png`);
  const stateDomPath = path.join(outputDirectory, `${stateLabel}.html`);
  validatePng(stateScreenshotPath, stateLabel);

  const { dom: stateDom, contract: state } = readVisualContract(stateDomPath, stateLabel);
  invariant(state.fixture === "list-card-states", `${stateLabel} contract fixture identity differs`);
  validateShellContract(state, stateLabel, theme);
  invariant(stateDom.includes('data-fixture-hovered="true"'), `${stateLabel} forced hover state is missing`);
  invariant(stateDom.includes(">Open<"), `${stateLabel} Open affordance is missing`);
  invariant(stateDom.includes("Edit List"), `${stateLabel} Edit List menu item is missing`);
  invariant(stateDom.includes("Duplicate"), `${stateLabel} Duplicate menu item is missing`);
  invariant(stateDom.includes("Archive List"), `${stateLabel} Archive List menu item is missing`);
  invariant(stateDom.includes('role="separator"'), `${stateLabel} overflow menu divider is missing`);
  invariant(stateDom.includes('data-open="true"'), `${stateLabel} overflow menu is not captured open`);
  invariant(stateDom.includes('data-home-create-list="true"'), `${stateLabel} Create List tile is missing`);
  invariant(stateDom.includes("CREATE LIST"), `${stateLabel} Create List label is missing`);

  for (const [name, node] of [
    ["rest card", state.restCard],
    ["interactive card", state.interactiveCard],
    ["Open button", state.openButton],
    ["Create List tile", state.createTile],
    ["overflow menu", state.menu],
  ]) {
    invariant(node?.width > 0 && node?.height > 0, `${stateLabel} ${name} has invalid geometry`);
  }

  invariant(state.restCard.width === state.interactiveCard.width, `${stateLabel} hover/menu state changed card width`);
  invariant(state.restCard.height === state.interactiveCard.height, `${stateLabel} hover/menu state changed card height`);
  invariant(state.restCard.width === state.createTile.width, `${stateLabel} Create List tile width diverges from list-card grid cell`);
  invariant(state.restCard.height === state.createTile.height, `${stateLabel} Create List tile height diverges from list-card grid cell`);
  invariant(state.restCard.borderRadius === state.interactiveCard.borderRadius, `${stateLabel} hover state changed card radius`);
  invariant(state.restCard.borderRadius === state.createTile.borderRadius, `${stateLabel} Create List tile radius diverges from card radius`);

  listCardStateGeometry.set(theme, {
    restCard: state.restCard,
    interactiveCard: state.interactiveCard,
    openButton: state.openButton,
    createTile: state.createTile,
    menu: state.menu,
  });

  const habitsLabel = `habits-${theme}`;
  validatePng(path.join(outputDirectory, habitsLabel + ".png"), habitsLabel);
  const { dom: habitsDom, contract: habits } = readVisualContract(path.join(outputDirectory, habitsLabel + ".html"), habitsLabel);
  invariant(habits.fixture === "habits" && habitsDom.includes('data-habits-visual-fixture="true"'), `${habitsLabel} fixture identity differs`);
  validateShellContract(habits, habitsLabel, theme);
  const groups = habits.habits?.geometry;
  invariant(habits.habits?.disclosure === true && groups?.length === 2
    && groups.every(group => group.contained && group.cardSurface && group.completedStyle && group.incompleteNotSuccess
      && group.count === "1/3" && group.completed === 1 && group.incomplete === 3 && group.width > 0 && group.height > 0)
    && groups[0].disabledIncomplete === 0 && groups[1].disabledIncomplete === 3
    && groups[0].width === groups[1].width && groups[0].height === groups[1].height,
    `${habitsLabel} rendered Habit progress, committed completion, pending or disclosure contract differs: ${JSON.stringify(habits.habits)}`);

  const filterLabel = `board-filters-${theme}`;
  validatePng(path.join(outputDirectory, filterLabel + ".png"), filterLabel);
  const { dom: filterDom, contract: filtered } = readVisualContract(path.join(outputDirectory, filterLabel + ".html"), filterLabel);
  invariant(filtered.fixture === "board-filters" && filterDom.includes('aria-label="Filters, 1 active"'),
    `${filterLabel} exact active filter fixture missing`);
  validateShellContract(filtered, filterLabel, theme);
  for (const check of ["initial", "one", "sameGroup", "crossGroup", "cleared", "escapeRestored", "finalActive", "surface", "contained", "scrollable", "filteredEmpty", "rapidToggle"]) {
    invariant(filtered.filters?.[check] === true, `${filterLabel} actual filter ${check} failed: ${JSON.stringify(filtered.filters)}`);
  }

  invariant(filtered.filters.motion?.reducedMotion === false && filtered.filters.motion.panelMs === 150
    && filtered.filters.motion.rowMs === 120, `${filterLabel} normal motion token duration differs: ${JSON.stringify(filtered.filters.motion)}`);
  const reducedLabel = `board-filters-reduced-${theme}`;
  validatePng(path.join(outputDirectory, reducedLabel + ".png"), reducedLabel);
  const { dom: reducedDom, contract: reduced } = readVisualContract(path.join(outputDirectory, reducedLabel + ".html"), reducedLabel);
  invariant(reduced.fixture === "board-filters-reduced" && reducedDom.includes('aria-label="Filters, 1 active"'),
    `${reducedLabel} active selection identity differs`);
  validateShellContract(reduced, reducedLabel, theme);
  for (const check of ["initial", "one", "sameGroup", "crossGroup", "cleared", "escapeRestored", "finalActive", "surface", "contained", "scrollable", "filteredEmpty", "rapidToggle"]) {
    invariant(reduced.filters?.[check] === true, `${reducedLabel} actual filter ${check} failed: ${JSON.stringify(reduced.filters)}`);
  }
  invariant(reduced.filters.motion?.reducedMotion === true && reduced.filters.motion.panelMs <= 1
    && reduced.filters.motion.rowMs <= 1 && reduced.filters.motion.noDisplacement
    && reduced.filters.motion.property === "opacity",
    `${reducedLabel} reduced motion contract differs: ${JSON.stringify(reduced.filters.motion)}`);

  for (const state of ["empty", "loading", "error"]) {
    const label = `board-${state}-${theme}`;
    validatePng(path.join(outputDirectory, label + ".png"), label);
    const { contract } = readVisualContract(path.join(outputDirectory, label + ".html"), label);
    invariant(contract.fixture === "board-" + state, `${label} read state identity differs`);
    validateShellContract(contract, label, theme);
    const b = contract.boardRead;
    invariant(b?.state === state && b.contained && b.noCards, `${label} authoritative read state differs: ${JSON.stringify(b)}`);
    if (state === "empty") {
      invariant(b.empty?.length === 4 && b.empty.every(lane => lane.label === "All Clear" && lane.state === "clear"
        && (lane.title === "Done" ? lane.count === "0 completed this month" : lane.count === "0 tasks"))
        && b.slots === 6 && b.readOnly && b.toggles, `${label} empty lane/add geometry or disclosure differs: ${JSON.stringify(b)}`);
    } else {
      invariant(b.surface && b.type && (state === "error" ? b.role === "alert" && b.destructive && b.focused
        && b.heading === "List board could not be loaded." : b.role === "status" && b.heading === "Loading your local planning board…"),
        `${label} read-state accessible role, type or surface differs: ${JSON.stringify(b)}`);
    }
  }

  const longLabel = `board-long-titles-${theme}`;
  validatePng(path.join(outputDirectory, longLabel + ".png"), longLabel);
  const { contract: longBoard } = readVisualContract(path.join(outputDirectory, longLabel + ".html"), longLabel);
  invariant(longBoard.fixture === "board-long-titles", `${longLabel} identity differs`);
  validateShellContract(longBoard, longLabel, theme);
  const l = longBoard.longBoard;
  invariant(l?.titles?.length === 3 && l.titles.every(title => title.fullTitle && title.width > 0 && title.height > 0
    && title.twoLines && title.clamp && title.horizontal && title.contained && title.separated)
    && l.compactDone && l.restored && l.noMissingCards, `${longLabel} bilingual/long-token title geometry differs: ${JSON.stringify(l)}`);

  for (const variant of ["board-inline", "board-inline-reduced"]) {
    const label = `${variant}-${theme}`;
    validatePng(path.join(outputDirectory, label + ".png"), label);
    const { contract } = readVisualContract(path.join(outputDirectory, label + ".html"), label);
    invariant(contract.fixture === variant, `${label} identity differs`);
    validateShellContract(contract, label, theme);
    const c = contract.inlineBoard;
    for (const check of ["titleFocused", "titleDraft", "compositionPreserved", "titleLocked", "titlePendingGuard",
      "titleRestored", "titleIntent", "noFocusSteal", "createFocused", "blankGuard", "createDraft", "createLocked",
      "createPendingGuard", "createIntent", "createCancelled", "createTitleCompositionPreserved",
      "createEstimateCompositionPreserved", "interruptedCreate", "notOptimistic",
      "completionSingleIntent", "committed", "refreshNoReplay", "remountNoReplay"]) {
      invariant(c?.[check] === true, `${label} real inline control ${check} failed: ${JSON.stringify(c)}`);
    }
    const a = c.animation;
    invariant(variant === "board-inline-reduced"
      ? a.reduced && a.name === "none"
      : !a.reduced && a.name === "board-inline-enter" && a.duration === "0.18s",
      `${label} inline motion differs: ${JSON.stringify(a)}`);
  }

  for (const mode of ["day", "week"]) {
    const label = `calendar-${mode}-${theme}`;
    validatePng(path.join(outputDirectory, label + ".png"), label);
    const { dom, contract } = readVisualContract(path.join(outputDirectory, label + ".html"), label);
    invariant(contract.fixture === "calendar-" + mode && dom.includes('class="calendar-view"'), `${label} real Calendar identity missing`);
    validateShellContract(contract, label, theme);
    for (const check of ["initial", "next", "today", "month", "day", "week", "actualVisible", "actualHidden", "habit",
      "createOpen", "compositionPreserved", "consumedEscapePreserved", "escapeRestored", "primary", "internalScroll", "contained", "planningTab", "planningSwitch", "scrollEndReachable", "verticallyContained", "initialBlockVisible"]) {
      invariant(contract.calendar?.[check] === true, `${label} rendered Calendar ${check} failed: ${JSON.stringify(contract.calendar)}`);
    }
    const c = contract.calendar;
    invariant(c.finalMode === (mode === "day" ? "Day" : "Week") && c.counts === (mode === "day" ? 1 : 7)
      && c.blocks?.length === 2 && c.blocks.every(block => block.width > 0 && block.height > 0)
      && c.blocks.find(block => block.id === "visual-block-review")?.height === 149
      && c.blocks.find(block => block.id === "visual-block-client")?.height === 99,
      `${label} final Calendar mode/temporal block geometry differs: ${JSON.stringify(c)}`);
  }

  for (const mode of ["matrix", "matrix-review"]) {
    const label = `${mode}-${theme}`;
    validatePng(path.join(outputDirectory, label + ".png"), label);
    const { dom, contract } = readVisualContract(path.join(outputDirectory, label + ".html"), label);
    invariant(contract.fixture === mode && dom.includes('class="matrix-view"'), `${label} real Matrix identity missing`);
    validateShellContract(contract, label, theme);
    for (const check of ["initial", "primary", "folded", "unfolded", "staged", "review", "clean", "gridContained", "contained", "planningTab", "planningSwitch", "localScrollReachable", "verticallyContained"]) {
      invariant(contract.matrix?.[check] === true, `${label} rendered Matrix ${check} failed: ${JSON.stringify(contract.matrix)}`);
    }
    const m = contract.matrix;
    invariant(m.finalReview === (mode === "matrix-review") && (mode === "matrix-review"
      ? m.cardCount === 0 && m.areas.length === 0
      : m.cardCount === 6 && m.areas.length === 5 && m.areas.every(area => area.width > 0 && area.height > 0)),
      `${label} final Matrix mode/area geometry differs: ${JSON.stringify(m)}`);
  }

  for (const mode of ["tasks", "habits"]) {
    const label = `routines-${mode}-${theme}`;
    validatePng(path.join(outputDirectory, label + ".png"), label);
    const { dom, contract } = readVisualContract(path.join(outputDirectory, label + ".html"), label);
    invariant(contract.fixture === "routines-" + mode && dom.includes('data-routines-visual-fixture="true"'),
      `${label} real Routines identity missing`);
    validateShellContract(contract, label, theme);
    for (const check of ["all", "tasksOnly", "taskSearch", "paused", "confirmOpen", "cancel", "habitsOnly",
      "habitSearch", "createPrimary", "editorOpen", "editorCancel", "closed", "cardSurface", "contained"]) {
      invariant(contract.routines?.[check] === true, `${label} rendered Routines ${check} failed: ${JSON.stringify(contract.routines)}`);
    }
    invariant(contract.routines.finalTab === (mode === "tasks" ? "Tasks" : "Habits"), `${label} final tab differs`);
  }

  validateListEditorFixture(theme, "create");
  validateListEditorFixture(theme, "edit");
  validateListBoardFixture(theme, false);
  validateListBoardFixture(theme, true);
  validateListBoardFixture(theme, false, true);
}

invariant(
  stableJson(homeGeometry.get("light")) === stableJson(homeGeometry.get("dark")),
  "Home light/dark geometry differs; theme must preserve hierarchy and card sizing",
);

invariant(
  stableJson(listCardStateGeometry.get("light")) === stableJson(listCardStateGeometry.get("dark")),
  "List-card interaction-state light/dark geometry differs",
);

for (const mode of ["create", "edit"]) {
  invariant(
    stableJson(listEditorGeometry.get(`${mode}-light`)) === stableJson(listEditorGeometry.get(`${mode}-dark`)),
    `List editor ${mode} light/dark geometry differs`,
  );
}

for (const fixtureName of ["list-board", "list-board-all", "list-board-wide"]) {
  invariant(
    stableJson(listBoardGeometry.get(`${fixtureName}-light`))
      === stableJson(listBoardGeometry.get(`${fixtureName}-dark`)),
    `${fixtureName} light/dark geometry differs`,
  );
}

console.log("Captured visual fixture contracts: PASS");