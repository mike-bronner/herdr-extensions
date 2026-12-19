import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { GAP, capsuleShift, centerInsets, sheetInset, windowInsets } from "../../browser-panel/mods/sheet-tabs-browser/center.js";
import { BLOCK } from "../mods/side-panels/group.js";

const here = (path) => new URL(`../${path}`, import.meta.url);
const layout = JSON.parse(readFileSync(here("layouts/glass.json"), "utf8"));

const nodes = (node) => [node, ...(node.children ?? []).flatMap(nodes)];
const byId = new Map(nodes(layout).map((n) => [n.id, n]));

const FUNCTIONS = [
  ["the sidebar's control pill", "sidebar-top", "glass-sidebar", "top"],
  ["the sidebar's pane inbox, idle projects and usage rings", "sidebar-list", "glass-sidebar", "list"],
  ["usage, gathered headless", "usage", "usage"],
  ["tabs", "tabs", "sheet-tabs-browser"],
  ["the side panel buttons", "side-panels", "side-panels"],
  ["files", "files", "files"],
  ["changes", "changes", "changes"],
  ["browser panel", "browser", "browser"],
  ["pull requests", "pull-requests", "branch-pr"],
  ["the side panel grip", "panel-grip", "side-panels"],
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

test("the panel stack holds files, changes, the browser and Pull requests, so a switch between them only picks a stack child", () => {
  assert.deepEqual(byId.get("panel-body").children.map((c) => c.id), ["files", "changes", "browser", "pull-requests"]);
  assert.equal(byId.get("panel-body").type, "stack");
  assert.ok(byId.get("panel"), "no panel node for the toolbar buttons to show");
});

const holder = (id) => nodes(layout).find((n) => n.children?.some((c) => c.id === id));

test("the side panel sits after the sheet, in a row whose only other child is the sheet, and starts open on Pull requests", () => {
  assert.ok(!nodes(byId.get("sheet")).some((n) => n.id === "panel"), "the panel is inside the sheet");
  assert.deepEqual(holder("panel").children.map((c) => c.id), ["sheet", "panel"]);
  assert.equal(holder("panel").type, "row");
  assert.notEqual(byId.get("panel").hidden, true);
  assert.equal(byId.get("panel-body").active, "pull-requests");
});

test("the panel holds the grip and then the card, so the grip shows and hides with the panel and sits in the gap beside the sheet", () => {
  assert.deepEqual(byId.get("panel").children.map((c) => c.id), ["panel-grip", "panel-card"]);
  assert.equal(byId.get("panel").type, "row");
  assert.equal(holder("panel-body").id, "panel-card");
});

test("the grip resizes the panel within 280 to 900px of card, and Herdr's own boundary drag is off on both sides of it", () => {
  const panel = byId.get("panel"), grip = byId.get("panel-grip").size.px;
  assert.equal(byId.get("panel-grip").content.props.grip, true);
  assert.equal(panel.min - grip, 280);
  assert.equal(panel.max - grip, 900);
  assert.ok(panel.min < panel.size.px && panel.size.px < panel.max);
  assert.equal(holder("panel").resizable, false);
  assert.equal(panel.resizable, false);
});

test("the gap before the panel is the grip alone, as wide as the margin after it, with no row gap, divider or gap node", () => {
  assert.equal(byId.get("panel-grip").size.px, byId.get("sheet-right-margin").size.px);
  for (const id of ["sheet-split", "panel"]) {
    assert.ok(!Object.hasOwn(byId.get(id), "gap"), `${id} has a gap`);
    assert.ok(!Object.hasOwn(byId.get(id), "divider"), `${id} has a divider`);
  }
  for (const id of ["panel-gap", "pull-requests-gap"]) assert.equal(byId.get(id), undefined, id);
});

test("the side panel card draws one frame per child: the card paints surface, radius 10 and the small shadow, Files, Changes and Browser draw the 1px border, and Pull requests draws its own", () => {
  const card = byId.get("panel-card");
  assert.equal(card.background, "surface");
  assert.equal(card.radius, 10);
  assert.equal(card.shadow, "sm");
  assert.ok(!Object.hasOwn(card, "border"));
  for (const id of ["files", "changes", "browser"]) {
    assert.deepEqual(byId.get(id).border, { width: 1, color: "border" }, id);
    assert.equal(byId.get(id).radius, card.radius, id);
  }
  assert.ok(!Object.hasOwn(byId.get("pull-requests"), "border"));
  assert.ok(!Object.hasOwn(byId.get("panel-grip"), "background"));
});

test("no Pane gaps choice restyles the side panel, and the sheet has no divider in the layout or in any choice", () => {
  const gaps = layout.options.pane_gaps.set;
  for (const [value, patch] of Object.entries(gaps)) {
    for (const id of ["panel", "panel-grip", "panel-card"]) assert.ok(!Object.hasOwn(patch, id), `pane gaps ${value} sets ${id}`);
    assert.ok(!Object.hasOwn(patch.sheet ?? {}, "divider"), `pane gaps ${value} sets a sheet divider`);
  }
  assert.ok(!Object.hasOwn(byId.get("sheet"), "divider"));
});

test("the top bar asks sheet-tabs-browser for its toolbar style", () => {
  assert.equal(byId.get("tabs").content.props?.style, "toolbar");
});

test("the top bar draws no Show sidebar button, since the drawer's toggle brings a collapsed sidebar back", () => {
  assert.equal(byId.get("tabs").content.props?.restore_sidebar, false);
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

test("the side panel buttons' block ships as wide as the side-panels mod's own block, which macOS keeps, since the mod resizes it only to add window buttons", () => {
  assert.equal(byId.get("side-panels").size.px, BLOCK);
});

test("the toolbar block's window insets count the sidebar on the left and the side panel buttons on the right", () => {
  assert.deepEqual(windowInsets(layout), { left: byId.get("sidebar").size.px, right: byId.get("side-panels").size.px });
});

for (const sidebarHidden of [false, true]) for (const panel of [null, byId.get("panel").size.px, 640]) test(`the tab capsule centres over the sheet with the sidebar ${sidebarHidden ? "hidden" : "shown"} and ${panel ? `a ${panel}px side panel open` : "no side panel open"}`, () => {
  const shaped = structuredClone(layout);
  const find = (id) => nodes(shaped).find((n) => n.id === id);
  find("sidebar").hidden = sidebarHidden;
  find("sheet-left-margin").hidden = !sidebarHidden;
  find("panel").hidden = !panel;
  if (panel) find("panel").size = { px: panel };
  const window = 2000, toolbar = windowInsets(shaped);
  const sheetLeft = sidebarHidden ? find("sheet-left-margin").size.px : find("sidebar").size.px;
  const sheetRight = window - find("sheet-right-margin").size.px - (panel ?? 0);
  const row = { width: window - toolbar.left - toolbar.right, left: sheetInset(shaped), right: 12, lead: 150, trail: 0, capsule: 300 };
  const first = row.left + row.lead + 2 * GAP, last = row.width - row.right - GAP - row.capsule;
  const shift = capsuleShift({ ...row, insets: centerInsets(shaped) });
  const start = first + (last - first - Math.abs(shift)) / 2 + Math.max(shift, 0);
  assert.ok(start > first && start < last);
  assert.equal(toolbar.left + start + row.capsule / 2, (sheetLeft + sheetRight) / 2);
});

for (const sidebarHidden of [false, true]) test(`the heading's leading edge meets the sheet's left edge${sidebarHidden ? " with the sidebar hidden and the sheet's left margin shown" : " with the sidebar shown"}`, () => {
  const shaped = structuredClone(layout);
  const find = (id) => nodes(shaped).find((n) => n.id === id);
  find("sidebar").hidden = sidebarHidden;
  find("sheet-left-margin").hidden = !sidebarHidden;
  const sheetEdge = byId.get(sidebarHidden ? "sheet-left-margin" : "sidebar").size.px;
  assert.equal(windowInsets(shaped).left + sheetInset(shaped), sheetEdge);
});

test("the sidebar holds only the control pill above the pane list, so no separate Spaces or Agents list remains", () => {
  assert.deepEqual(byId.get("sidebar").children.map((n) => n.id), ["sidebar-top", "sidebar-list"]);
  const named = nodes(layout).map((n) => n.content?.mod);
  assert.ok(!named.includes("sheet-side"));
  assert.ok(!named.includes("agent-inbox"));
});

test("the control pill's row moves the window when dragged, and the pane list does not", () => {
  assert.equal(byId.get("sidebar-top").window_drag, true);
  assert.notEqual(byId.get("sidebar-list").window_drag, true);
});

test("the usage block gathers headless and takes no room, so the rings come from the sidebar", () => {
  assert.equal(byId.get("usage").content.props?.headless, true);
  assert.equal(byId.get("usage").size.px, 0);
  assert.ok(!byId.get("sidebar").children.some((n) => n.content?.mod === "usage"));
});

test("the body under the top bar floats the sidebar drawer at its left edge as a peek drawer that runs glass-sidebar's drawer part", () => {
  const drawers = nodes(layout).flatMap((n) => n.floating ?? []);
  assert.equal(drawers.length, 1);
  const [drawer] = drawers;
  assert.ok(byId.get("work-body").floating.includes(drawer));
  assert.equal(drawer.edge, "left");
  assert.ok(drawer.peek > 0);
  assert.equal(drawer.content.mod, "glass-sidebar");
  assert.equal(drawer.content.props?.part, "drawer");
});

test("the sheet's left margin, which shows while the sidebar is collapsed, is wider than the drawer's peek, so the strip sits beside the sheet", () => {
  const [drawer] = byId.get("work-body").floating;
  assert.ok(byId.get("sheet-left-margin").size.px > drawer.peek);
  assert.equal(byId.get("sheet-left-margin").hidden, true);
});

test("Settings keeps the Pane gaps option, and no sidebar option, since the sidebar collapses to its drawer", () => {
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps"]);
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

test("under every Pane gaps choice, a pane's focus line is as wide as its resting border and differs from it in colour, so a focus move never resizes a terminal", () => {
  const base = byId.get("main").content.pane;
  const gaps = layout.options.pane_gaps;
  for (const value of gaps.choices.map((c) => c.value)) {
    const pane = { ...base, ...gaps.set[value]?.main?.content?.pane };
    assert.ok(pane.border && pane.focus, `pane gaps ${value} has no border or focus`);
    assert.equal(pane.focus.width, pane.border.width, `pane gaps ${value}`);
    assert.notEqual(pane.focus.color, pane.border.color, `pane gaps ${value}`);
  }
});

test("the panes reach the sheet's edge with no inset, and their corners nest inside the sheet's: the pane radius is the sheet's less its border, and the panes keep their space between them", () => {
  const sheet = byId.get("sheet"), main = byId.get("main");
  assert.deepEqual(holder("main").id, "sheet");
  assert.equal(main.padding ?? 0, 0);
  assert.equal(main.content.pane.radius, sheet.radius - sheet.border.width - (main.padding ?? 0));
  assert.ok(main.content.pane.gap > 0);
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
