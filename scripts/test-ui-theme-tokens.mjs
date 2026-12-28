import { readFile } from "node:fs/promises";

function invariant(condition, message) {
  if (!condition) {
    throw new Error(`UI theme token invariant failed: ${message}`);
  }
}

function escapedPattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const [themeCss, appCss] = await Promise.all([
  readFile(new URL("../src/theme.css", import.meta.url), "utf8"),
  readFile(new URL("../src/App.css", import.meta.url), "utf8"),
]);

const requiredTokens = [
  "--color-canvas",
  "--color-surface-raised",
  "--color-surface-deep",
  "--color-surface-interactive",
  "--color-surface-interactive-hover",
  "--color-border-subtle",
  "--color-border-strong",
  "--color-text-primary",
  "--color-text-secondary",
  "--color-text-inverse",
  "--color-accent-start",
  "--color-accent-end",
  "--color-accent-solid",
  "--color-accent-contrast",
  "--color-accent-on-solid",
  "--color-success",
  "--color-success-surface",
  "--color-warning",
  "--color-warning-surface",
  "--color-destructive",
  "--color-destructive-surface",
];

for (const token of requiredTokens) {
  const declarationCount = [...themeCss.matchAll(new RegExp(`${escapedPattern(token)}\\s*:`, "g"))]
    .length;
  invariant(
    declarationCount === 3,
    `${token} must be declared for light, explicit dark, and system-dark values; found ${declarationCount}`,
  );
}

invariant(themeCss.includes(':root[data-theme="light"]'), "missing explicit light theme selector");
invariant(themeCss.includes(':root[data-theme="dark"]'), "missing explicit dark theme selector");
invariant(themeCss.includes(':root[data-theme="system"]'), "missing explicit system theme selector");
invariant(themeCss.includes("color-scheme: light"), "light theme must expose color-scheme: light");
invariant(themeCss.includes("color-scheme: dark"), "dark theme must expose color-scheme: dark");
invariant(
  themeCss.includes("@media (prefers-color-scheme: dark)"),
  "system theme must follow prefers-color-scheme",
);
invariant(
  themeCss.includes(":root:not([data-theme])"),
  "theme-less bootstrap must follow the Windows/browser color-scheme preference",
);

invariant(appCss.startsWith('@import "./theme.css";'), "App.css must import the shared theme tokens first");

const requiredConsumption = [
  "var(--color-canvas)",
  "var(--color-surface-interactive)",
  "var(--color-border-subtle)",
  "var(--color-text-primary)",
  "var(--color-text-secondary)",
  "var(--color-accent-solid)",
  "var(--color-accent-contrast)",
  "var(--color-destructive)",
];

for (const reference of requiredConsumption) {
  invariant(appCss.includes(reference), `App.css does not consume ${reference}`);
}

invariant(!appCss.includes(".logo.vite"), "obsolete Vite scaffold logo styling must be removed");
invariant(!appCss.includes(".logo.react"), "obsolete React scaffold logo styling must be removed");
invariant(
  !/#[0-9a-f]{3,8}\b/i.test(appCss),
  "shared App.css must consume semantic theme tokens instead of hard-coded hex colors",
);

// D12: semantic role aliases derive from the same theme values.
const [boardCss, focusCss, floatingCss, reportsCss, successCss] = await Promise.all(
  ["listBoard.css", "focusPanel.css", "floatingTimerFoundation.css", "reportsOverview.css", "focusCompletionSuccess.css"]
    .map(name => readFile(new URL("../src/" + name, import.meta.url), "utf8")),
);
for (const [role, base] of [["progress", "success"], ["completed", "success"], ["overtime", "warning"], ["danger", "destructive"]]) {
  invariant(themeCss.includes("--color-" + role + ": var(--color-" + base + ");"), role + " must resolve from the canonical Narro palette");
}
invariant(boardCss.includes("background: var(--color-progress);") && focusCss.includes("background: var(--color-progress);")
  && floatingCss.includes("var(--color-progress) var(--floating-subtask-progress)"), "progress uses the same green role");
invariant(boardCss.includes("var(--color-today-border)") && focusCss.includes("var(--color-active-task)"), "Today and active task have semantic emphasis");
invariant(focusCss.includes('data-focus-timer-overtime="true"] { color: var(--color-overtime)')
  && floatingCss.includes('data-floating-timer-overtime="true"] {\n  color: var(--color-overtime)')
  && reportsCss.includes(".is-late { color: var(--color-overtime); }")
  && successCss.includes('data-timing-kind="overtime"] { color: var(--color-overtime); }'), "overrun uses amber across existing surfaces");
function luminance(hex) {
  const rgb = hex.slice(1).match(/.{2}/g).map(value => parseInt(value, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
for (const theme of ["light", "dark"]) {
  const section = themeCss.slice(themeCss.indexOf(':root[data-theme="' + theme + '"]'));
  const block = section.slice(0, section.indexOf("}"));
  const value = name => block.match(new RegExp("--color-" + name + ":\\s*(#[0-9a-f]{6})\\b", "i"))?.[1];
  for (const role of ["success", "warning", "destructive"]) {
    const fg = value(role), bg = value("surface-raised");
    invariant(fg && bg, theme + " missing color " + role);
    const a = luminance(fg), b = luminance(bg);
    invariant((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, theme + " " + role + " text contrast on raised surface");
  }
}
console.log("UI semantic theme token contract: PASS");
