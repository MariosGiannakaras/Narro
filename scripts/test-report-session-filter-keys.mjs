import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync("src/ReportsSessionsView.tsx", "utf8");
const start = source.indexOf("export function ReportsSessionsView(");
assert.ok(start > 0);
const { outputText } = ts.transpileModule(source.slice(start), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});
const jsx = (type, props) => ({ type, props });
const module = { exports: {} };
let layout;
vm.runInNewContext(outputText, {
  module, exports: module.exports,
  require(id) {
    assert.equal(id, "react/jsx-runtime");
    return { jsx, jsxs: jsx };
  },
  useRef: current => ({ current }),
  useLayoutEffect: run => { layout = run; },
  ActionIcon: null, ReportListBadges: null, DateRangePicker: null,
});
function* nodes(item) {
  if (Array.isArray(item)) { for (const child of item) yield* nodes(child); }
  if (!item?.props) return;
  yield item.props;
  yield* nodes(item.props.children);
}
for (const mode of ["closed", "list", "date"]) {
  const calls = [];
  const tree = module.exports.ReportsSessionsView({
    groups: [], summary: {}, selectedListIds: [], listOptions: [{ id: null, title: "All" }],
    listFilterOpen: mode === "list", datePickerOpen: mode === "date",
    onCancelDateRange: () => calls.push("cancel"),
    onApplyDateRange: () => calls.push("apply"),
    onToggleListFilter: () => calls.push("toggle"),
  });
  const parts = [...nodes(tree)];
  const filters = parts.find(p => p.className === "reports-sessions__filters");
  const target = label => ({ focus(options) {
    assert.equal(options.preventScroll, true);
    calls.push(label);
  } });
  filters.ref.current = { querySelector: target };
  parts.find(p => p["data-report-session-list-filter"]).ref.current = target("list");
  parts.find(p => p["data-report-session-date-range"]).ref.current = target("range");
  layout();
  const press = key => filters.onKeyDown({
    key, preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop"),
  });
  press("ArrowDown");
  press("Escape");
  const expected = mode === "closed" ? [] : mode === "list"
    ? ['[role="option"]', "prevent", "stop", "toggle", "list"]
    : [".reports-overview__date-presets button", "prevent", "stop", "cancel", "range"];
  assert.deepEqual(calls, expected);
}
console.log("Sessions filters preserve unrelated keys and restore focus on Escape.");
