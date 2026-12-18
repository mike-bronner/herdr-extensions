import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { windowInsets } from "../../browser-panel/mods/sheet-tabs-browser/center.js";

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
  ["tabs", "tabs", "sheet-tabs-browser"],
  ["the side panel buttons", "side-panels", "side-panels"],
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

const holder = (id) => nodes(layout).find((n) => n.children?.some((c) => c.id === id));

test("the side panel is its own card after the sheet, in a row whose only other child is the sheet, and starts hidden", () => {
  assert.ok(!nodes(byId.get("sheet")).some((n) => n.id === "panel"), "the panel is inside the sheet");
  assert.deepEqual(holder("panel").children.map((c) => c.id), ["sheet", "panel"]);
  assert.equal(holder("panel").type, "row");
  assert.equal(byId.get("panel").hidden, true);
});

test("the boundary between the sheet and the side panel can be dragged, within the panel's limits, while Pull requests keeps a fixed width", () => {
  const panel = byId.get("panel");
  assert.notEqual(holder("panel").resizable, false);
  assert.ok(panel.min < panel.size.px && panel.size.px < panel.max);
  assert.equal(holder("pull-requests").resizable, false);
});

test("the gap before the side panel is its row's gap and divider, the same size as the gap before Pull requests, so it shows and hides with the panel", () => {
  const row = holder("panel");
  assert.equal(row.gap + row.divider.width, byId.get("pull-requests-gap").size.px);
  assert.equal(byId.get("panel-gap"), undefined);
});

test("the boundary's line is clear at rest and shows only while the pointer is over it or dragging it", () => {
  const { divider } = holder("panel");
  assert.match(divider.color, /^#[0-9a-f]{6}00$/i);
  assert.ok(divider.hover && !/^#[0-9a-f]{6}00$/i.test(divider.hover));
  assert.ok(divider.active && !/^#[0-9a-f]{6}00$/i.test(divider.active));
});

test("the side panel card draws its own frame: surface, radius 10, a 1px border line and the small shadow", () => {
  const panel = byId.get("panel");
  assert.equal(panel.background, "surface");
  assert.equal(panel.radius, 10);
  assert.deepEqual(panel.border, { width: 1, color: "border" });
  assert.equal(panel.shadow, "sm");
});

test("no Pane gaps choice restyles the side panel, and the sheet has no divider in the layout or in any choice", () => {
  const gaps = layout.options.pane_gaps.set;
  for (const [value, patch] of Object.entries(gaps)) {
    assert.ok(!Object.hasOwn(patch, "panel"), `pane gaps ${value} sets the panel`);
    assert.ok(!Object.hasOwn(patch.sheet ?? {}, "divider"), `pane gaps ${value} sets a sheet divider`);
  }
  assert.ok(!Object.hasOwn(byId.get("sheet"), "divider"));
});

test("the top bar asks sheet-tabs-browser for its toolbar style", () => {
  assert.equal(byId.get("tabs").content.props?.style, "toolbar");
});

test("the top bar holds the tabs and, at its end, the side panel buttons, which ship in this folder", () => {
  assert.deepEqual(byId.get("top-bar").children.map((c) => c.id), ["tabs", "side-panels"]);
  assert.equal(byId.get("top-bar").type, "row");
  assert.ok(existsSync(here("mods/side-panels/main.js")), "mods/side-panels/main.js is missing");
});

test("every row above the cards in the work column moves the window when dragged", () => {
  const work = byId.get("work").children;
  const above = work.slice(0, work.findIndex((c) => c.id === "work-body"));
  assert.ok(above.some((c) => c.id === "top-bar"));
  for (const row of above) {
    const blocks = row.children?.length ? row.children : [row];
    for (const block of blocks) assert.equal(block.window_drag, true, `${block.id} does not move the window`);
  }
});

test("the tab capsule still centres on the window: its insets count the sidebar on the left and the side panel buttons on the right", () => {
  assert.deepEqual(windowInsets(layout), { left: byId.get("sidebar").size.px, right: byId.get("side-panels").size.px });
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

test("the main block shows the active tab's panes with the Glass layout mod's pane header", () => {
  const main = byId.get("main");
  assert.equal(main.content.tab, "active");
  assert.equal(main.content.pane.header.content.mod, "glass");
  assert.ok(existsSync(here("mods/glass/main.js")), "mods/glass/main.js is missing");
});

test("the layout names no agent-chat mod", () => {
  const named = nodes(layout).flatMap((n) => [n.content?.mod, n.content?.pane?.header?.content?.mod]).filter(Boolean);
  assert.deepEqual(named.filter((m) => m.startsWith("agent-chat")), []);
});

test("the layout names no mod beyond the ones it documents", () => {
  const named = new Set(nodes(layout).flatMap((n) => [n.content?.mod, n.content?.pane?.header?.content?.mod]).filter(Boolean));
  const documented = new Set([...FUNCTIONS.map(([, , mod]) => mod), "glass"]);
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
