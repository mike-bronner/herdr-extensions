import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const here = (path) => new URL(`../${path}`, import.meta.url);
const layout = JSON.parse(readFileSync(here("layouts/glass.json"), "utf8"));

const nodes = (node) => [node, ...(node.children ?? []).flatMap(nodes)];
const byId = new Map(nodes(layout).map((n) => [n.id, n]));

const FUNCTIONS = [
  ["search and the sidebar button", "sidebar-top", "sheet-side", "top"],
  ["spaces", "spaces", "sheet-side", "spaces"],
  ["agents", "agents", "agent-inbox", "agents"],
  ["usage", "usage", "usage"],
  ["machine picker and settings", "sidebar-footer", "sheet-side", "foot"],
  ["tabs and the panel buttons", "tabs", "sheet-tabs-browser"],
  ["files", "files", "files"],
  ["changes", "changes", "changes"],
  ["browser panel", "browser", "browser"],
  ["pull requests", "pull-requests", "branch-pr"],
  ["desktop notifications", "desktop-notifications", "desktop-notifications"],
  ["Dock badge", "dock-badge", "dock-badge"],
  ["copy indicator", "copy-indicator", "copy-indicator"],
];

for (const [name, id, mod, part] of FUNCTIONS) {
  test(`the layout keeps ${name}: block ${id} runs ${mod}${part ? ` as ${part}` : ""}`, () => {
    const node = byId.get(id);
    assert.ok(node, `no node ${id}`);
    assert.equal(node.type, "block");
    assert.equal(node.content?.mod, mod);
    assert.equal(node.content?.props?.part, part);
    assert.notEqual(node.hidden, true, `${id} starts hidden`);
  });
}

test("the panel stack holds files, changes and the browser, and the panel can open", () => {
  assert.deepEqual(byId.get("panel-body").children.map((c) => c.id), ["files", "changes", "browser"]);
  assert.equal(byId.get("panel-body").type, "stack");
  assert.ok(byId.get("panel"), "no panel node for the toolbar buttons to show");
});

test("the top bar asks sheet-tabs-browser for its toolbar style", () => {
  assert.equal(byId.get("tabs").content.props?.style, "toolbar");
});

test("the agents list asks agent-inbox for its source-list style", () => {
  assert.equal(byId.get("agents").content.props?.style, "source-list");
});

test("Settings keeps mine's Look options: pane gaps, sidebar button, space marks and helpers", () => {
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps", "sidebar_button", "space_marks", "helpers"]);
  const gaps = layout.options.pane_gaps;
  assert.deepEqual(gaps.choices.map((c) => c.value), ["off", "4", "8", "12"]);
  assert.equal(gaps.default, "off");
  for (const value of ["4", "8", "12"]) {
    for (const id of Object.keys(gaps.set[value])) assert.ok(byId.get(id), `pane gaps ${value} sets missing node ${id}`);
    assert.equal(gaps.set[value].main.content.pane.gap, Number(value));
  }
});

test("the main block shows the active tab's panes with the agent-chat pane header", () => {
  const main = byId.get("main");
  assert.equal(main.content.tab, "active");
  assert.equal(main.content.pane.header.content.mod, "agent-chat-pane");
});

test("the layout names no mod beyond the ones it documents", () => {
  const named = new Set(nodes(layout).flatMap((n) => [n.content?.mod, n.content?.pane?.header?.content?.mod]).filter(Boolean));
  const documented = new Set([...FUNCTIONS.map(([, , mod]) => mod), "agent-chat-pane"]);
  assert.deepEqual([...named].filter((m) => !documented.has(m)), []);
});

test("every node id is unique", () => {
  const ids = nodes(layout).map((n) => n.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test("the root asks for window blur and points at files that ship in this folder", () => {
  assert.equal(layout.window_blur, true);
  assert.ok(layout.title);
  assert.ok(existsSync(here(layout.preview)), `${layout.preview} is missing`);
  for (const name of Object.values(layout.theme)) assert.ok(existsSync(here(`themes/${name}.json`)), `themes/${name}.json is missing`);
});
