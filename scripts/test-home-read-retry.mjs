import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise the actual mounted HomeDashboard hooks and retry click callback.
// A failed initial read must neither render "No lists yet" nor require navigation.
const source = readFileSync("src/HomeDashboard.tsx", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const jsx = (type, props) => ({ type, props: props ?? {} });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function harness() {
  const state = [], effects = [], calls = [];
  let stateIndex = 0, effectIndex = 0, queued = [], disposed = false, writesAfterUnmount = 0;
  const react = {
    useState(initial) {
      const index = stateIndex++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (value) => {
        if (disposed) writesAfterUnmount++;
        state[index] = typeof value === "function" ? value(state[index]) : value;
      }];
    },
    useRef(initial) {
      const index = stateIndex++;
      return state[index] ??= { current: initial };
    },
    useMemo(factory) { return factory(); },
    useEffect(fn, deps) {
      const index = effectIndex++;
      const saved = effects[index];
      if (!saved || deps.some((value, position) => !Object.is(value, saved.deps[position]))) {
        queued.push({ index, fn, deps });
      }
    },
  };
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod, exports: mod.exports,
    window: { requestAnimationFrame: callback => callback() },
    require(id) {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (id === "@tauri-apps/api/core") return { invoke: (command, payload) => {
        assert.ok(command === "get_home_snapshot" || command === "mutate_home_folder");
        const request = { ...deferred(), command, payload };
        calls.push(request);
        return request.promise;
      } };
      if (id === "./diagnosticApi") return { formatInvokeError: (error) => String(error?.message ?? error) };
      if (id === "./ActionIcon") return { ActionIcon() {} };
      if (id === "./ListIcon") return { ListIcon() {} };
      if (id === "./ListEditorModal") return { ListEditorModal() {} };
      if (id === "./listSpectrumColor") return { listIconContrast: () => "white" };
      if (id === "./overlayPrimitives") return { Menu() {}, MenuItem() {} };
      if (id.endsWith(".css")) return {};
      throw Error("Unexpected Home dependency: " + id);
    },
  }, { filename: "HomeDashboard.transpiled.cjs" });
  assert.equal(typeof mod.exports.HomeDashboard, "function");
  return {
    calls,
    render(props = {}) {
      stateIndex = 0;
      effectIndex = 0;
      queued = [];
      const tree = mod.exports.HomeDashboard({ refreshKey: 0, fixtureHour: 10, ...props });
      for (const { index, fn, deps } of queued) {
        effects[index]?.cleanup?.();
        effects[index] = { deps, cleanup: fn() };
      }
      return tree;
    },
    unmount() {
      disposed = true;
      for (const slot of effects) slot?.cleanup?.();
    },
    renderCard(node) {
      stateIndex = 100;
      return node.type(node.props);
    },
    get writesAfterUnmount() { return writesAfterUnmount; },
  };
}
function* walk(node) {
  if (Array.isArray(node)) { for (const child of node) yield* walk(child); return; }
  if (!node || typeof node !== "object" || !("props" in node)) return;
  yield node;
  yield* walk(node.props.children);
}
function find(tree, predicate) { return [...walk(tree)].find(predicate); }
const byClass = (tree, value) => find(tree, node => (node.props.className ?? "").split(" ").includes(value));
const flush = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

{
  const h = harness();
  let tree = h.render();
  assert.equal(h.calls.length, 1, "Mount issues one real SQLite-backed snapshot read");
  assert.ok(byClass(tree, "home-dashboard__loading"));
  h.calls[0].reject(new Error("temporary local database busy"));
  await flush();
  tree = h.render();
  assert.ok(byClass(tree, "home-dashboard__error"), "Read failure must remain explicit");
  assert.equal(byClass(tree, "home-dashboard__empty"), undefined, "Read error is not an empty list catalog");
  const retry = find(tree, node => node.props["data-home-read-retry"] === "true");
  assert.ok(retry, "Error provides a reachable in-place retry button");
  retry.props.onClick();
  tree = h.render();
  assert.equal(h.calls.length, 2, "Click starts exactly one fresh native read");
  assert.equal(byClass(tree, "home-dashboard__error"), undefined, "Retry clears stale failure");
  assert.ok(byClass(tree, "home-dashboard__loading"), "Pending retry visibly represents loading");
  h.calls[1].resolve({ lists: [], pendingCount: 0, aggregateEstSeconds: 0 });
  await flush();
  tree = h.render();
  assert.ok(byClass(tree, "home-dashboard__empty"), "Only a successful empty read may display an empty catalog");
  assert.equal(find(tree, node => node.props["data-home-read-retry"] === "true"), undefined);
  h.unmount();
}
{
  // External refresh supersedes the earlier read without stale data overriding it.
  const h = harness();
  h.render();
  h.render({ refreshKey: 1 });
  assert.equal(h.calls.length, 2);
  h.calls[0].reject(new Error("obsolete read failed"));
  await flush();
  let tree = h.render({ refreshKey: 1 });
  assert.equal(byClass(tree, "home-dashboard__error"), undefined);
  h.calls[1].resolve({ lists: [], pendingCount: 0, aggregateEstSeconds: 0 });
  await flush();
  tree = h.render({ refreshKey: 1 });
  assert.ok(byClass(tree, "home-dashboard__empty"));
  h.unmount();
}
{
  const h = harness();
  h.render();
  h.unmount();
  h.calls[0].resolve({ lists: [], pendingCount: 0, aggregateEstSeconds: 0 });
  await flush();
  assert.equal(h.writesAfterUnmount, 0, "Late successful read cannot update disposed Home");
}
{
  const h = harness();
  const snapshot = { lists: [], pendingCount: 0, aggregateEstSeconds: 0 };
  const tree = h.render({ fixtureSnapshot: snapshot });
  assert.equal(h.calls.length, 0, "Visual fixture must never call production storage");
  assert.ok(byClass(tree, "home-dashboard__empty"));
  h.unmount();
}
{
  const h = harness();
  const list = { id: "l1", title: "Work", previewTasks: [], pendingCount: 1, aggregateEstSeconds: 30 };
  const folder = { id: "f1", revision: "v1", title: "Projects", listIds: [], pendingCount: 0, collapsed: false };
  const base = { lists: [list], folders: [folder], pendingCount: 1, aggregateEstSeconds: 30 };
  h.render();
  h.calls[0].resolve(base);
  await flush();
  let tree = h.render();
  const byDrop = key => find(tree, node => node.props["data-home-drop"] === key);
  const card = () => find(tree, node => node.props.card?.id === list.id);
  let edits = 0;
  const renderMenu = placement => h.renderCard({
    ...card(), props: { ...card().props, placement, actions: {
      onEdit: () => edits++, onArchive() {}, onDuplicate() {},
    } },
  });
  const action = (menu, label) => find(menu, node =>
    node.props.onSelect && [node.props.children].flat().includes(label));
  const rootMenu = renderMenu(undefined);
  assert.equal(action(rootMenu, "Move to folder"), undefined);
  action(rootMenu, "Edit List").props.onSelect();
  assert.equal(edits, 1);
  assert.ok(!action(rootMenu, "Archive List").props.destructive);
  const placement = card().props.placement;
  action(renderMenu(placement), "Move to folder").props.onSelect();
  const options = find(renderMenu(placement), node => node.props["data-folder-options"]);
  assert.ok(options);
  options.props.onKeyDown({ key: "Escape", stopPropagation() {}, preventDefault() {} });
  assert.ok(action(renderMenu(placement), "Move to folder"));
  const event = { preventDefault() {}, dataTransfer: { setData() {} }, currentTarget: {}, target: null };
  event.target = event.currentTarget;
  byDrop("f1").props.onDrop(event);
  assert.equal(h.calls.length, 1, "external drops cannot mutate Home");
  card().props.placement.onDragStart(event);
  byDrop("f1").props.onDrop(event);
  byDrop("f1").props.onDrop(event);
  assert.equal(h.calls.length, 2, "one drag, one native mutation");
  const change = h.calls[1].payload.change;
  assert.equal(h.calls[1].command, "mutate_home_folder");
  assert.deepEqual(JSON.parse(JSON.stringify(change)), { kind: "move", list: "l1",
    from: { kind: "root" }, to: { kind: "folder", folder: { id: "f1", revision: "v1" } } });
  h.calls[1].resolve();
  await flush();
  h.render();
  const grouped = { ...folder, revision: "v2", listIds: ["l1"], pendingCount: 1 };
  h.calls[2].resolve({ ...base, folders: [grouped] });
  await flush();
  tree = h.render();
  assert.equal([...walk(tree)].filter(n => n.props.card?.id === "l1").length, 1);
  assert.equal(card().props.placement.parent.id, "f1");
  assert.equal(find(tree, n => n.props.card?.aggregate)?.props.card.pendingCount, 1);
  byClass(tree, "home-folder__toggle").props.onClick();
  assert.equal(h.calls[3].payload.change.folder.revision, "v2");
  assert.equal(h.calls[3].payload.change.collapsed, true);
  h.calls[3].resolve();
  await flush();
  h.render();
  h.calls[4].resolve({ ...base, folders: [{ ...grouped, revision: "v3", collapsed: true }] });
  await flush();
  tree = h.render();
  assert.equal(card(), undefined, "collapsed groups hide their members");
  assert.equal(find(tree, n => n.props.card?.aggregate)?.props.card.pendingCount, 1);
  assert.equal(byClass(tree, "home-folder__toggle").props["aria-expanded"], false);
  find(tree, node => node.props["data-folder-delete"] === "f1").props.onClick();
  tree = h.render();
  assert.equal(h.calls.length, 5, "delete waits for explicit inline confirmation");
  find(tree, node => node.props.children === "Delete folder").props.onClick();
  assert.equal(h.calls[5].payload.change.kind, "delete");
  h.calls[5].reject(new Error("stale revision"));
  await flush();
  tree = h.render();
  assert.ok(byClass(tree, "home-dashboard__error"), "failed move or removal is recoverable");
  h.calls[6].resolve({ ...base, folders: [grouped] });
  await flush();
  tree = h.render();
  card().props.placement.onMove();
  assert.equal(h.calls[7].payload.change.to.kind, "root", "keyboard destination uses the same writer");
  h.unmount();
  h.calls[7].resolve();
  await flush();
  assert.equal(h.writesAfterUnmount, 0);
}
{
  const h = harness();
  h.render();
  h.calls[0].resolve({ lists: [], folders: [], pendingCount: 0, aggregateEstSeconds: 0 });
  await flush();
  const anchor = { focus() {} };
  find(h.render(), node => node.props["data-create-folder"] === "true").props.onClick({ currentTarget: anchor });
  const form = find(h.render(), node => node.props.entity === "folder");
  assert.equal(form.props.mode, "create");
  assert.equal(form.props.anchor, anchor);
  const saving = form.props.onSave({ title: "First", color: null, iconUpload: null });
  assert.equal(h.calls[1].payload.change.kind, "create");
  h.calls[1].resolve();
  await saving;
  assert.equal(find(h.render(), node => node.props.entity === "folder"), undefined);
  h.unmount();
}
console.log("Actual Home read: failure, retry, successful empty, refresh supersession, fixture isolation and unmount PASS");
