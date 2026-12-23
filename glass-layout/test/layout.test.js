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
  ["the sidebar's pull request feed, other panes and usage rings", "sidebar-list", "glass-sidebar", "list"],
  ["usage, gathered headless", "usage", "usage"],
  ["tabs", "tabs", "sheet-tabs-browser"],
  ["the side panel buttons", "side-panels", "side-panels"],
  ["files", "files", "files"],
  ["changes", "changes", "changes"],
  ["browser panel", "browser", "browser"],
  ["pull requests", "pull-requests", "branch-pr"],
  ["the side panel grip", "panel-grip", "side-panels"],
  ["agent alerts", "agent-alerts", "agent-alerts"],
  ["copy indicator", "copy-indicator", "copy-indicator"],
  ["the second-space question, watched headless", "join-space", "join-space"],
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

test("one block runs agent-alerts and none runs the older desktop-notifications or dock-badge mods", () => {
  const mods = nodes(layout).map((n) => n.content?.mod);
  assert.equal(mods.filter((m) => m === "agent-alerts").length, 1);
  assert.deepEqual(mods.filter((m) => m === "desktop-notifications" || m === "dock-badge"), []);
  assert.ok(!byId.has("desktop-notifications") && !byId.has("dock-badge"));
});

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

test("the top bar draws no Show sidebar button, since the rail's toggle brings a collapsed sidebar back", () => {
  assert.equal(byId.get("tabs").content.props?.restore_sidebar, false);
});

test("the top bar holds the control pill, the tabs and, at its end, the side panel buttons, which ship in this folder", () => {
  assert.deepEqual(byId.get("top-bar").children.map((c) => c.id), ["sidebar-top", "tabs", "side-panels"]);
  assert.equal(byId.get("top-bar").type, "row");
  assert.ok(existsSync(here("mods/side-panels/main.js")), "mods/side-panels/main.js is missing");
});

test("every block of the top bar moves the window when dragged", () => {
  for (const block of byId.get("top-bar").children) assert.equal(block.window_drag, true, `${block.id} does not move the window`);
});

test("the side panel buttons' block ships as wide as the side-panels mod's own block, which macOS keeps, since the mod resizes it only to add window buttons", () => {
  assert.equal(byId.get("side-panels").size.px, BLOCK);
});

test("the toolbar block's window insets count the control pill's block on the left and the side panel buttons on the right", () => {
  assert.deepEqual(windowInsets(layout), { left: byId.get("sidebar-top").size.px, right: byId.get("side-panels").size.px });
});

const RAILS = [76, 44];

for (const sidebar of [null, ...RAILS]) for (const panel of [null, byId.get("panel").size.px, 640]) test(`the tab capsule centres over the sheet with the sidebar ${sidebar ? `collapsed to a ${sidebar}px rail` : "open"} and ${panel ? `a ${panel}px side panel open` : "no side panel open"}`, () => {
  const shaped = structuredClone(layout);
  const find = (id) => nodes(shaped).find((n) => n.id === id);
  if (sidebar) find("sidebar").size = { px: sidebar };
  find("panel").hidden = !panel;
  if (panel) find("panel").size = { px: panel };
  const window = 2000, toolbar = windowInsets(shaped);
  const sheetLeft = sidebar ?? byId.get("sidebar").size.px;
  const sheetRight = window - find("sheet-right-margin").size.px - (panel ?? 0);
  const row = { width: window - toolbar.left - toolbar.right, left: Math.max(sheetInset(shaped), 0), right: 12, lead: 150, trail: 0, capsule: 300 };
  const first = row.left + row.lead + 2 * GAP, last = row.width - row.right - GAP - row.capsule;
  const shift = capsuleShift({ ...row, insets: centerInsets(shaped) });
  const start = first + (last - first - Math.abs(shift)) / 2 + Math.max(shift, 0);
  assert.ok(start > first && start < last);
  assert.equal(toolbar.left + start + row.capsule / 2, (sheetLeft + sheetRight) / 2);
});

test("with the sidebar open, the heading's leading edge meets the sheet's left edge", () => {
  assert.equal(windowInsets(layout).left + sheetInset(layout), byId.get("sidebar").size.px);
  assert.equal(sheetInset(layout), 0);
});

for (const sidebar of RAILS) test(`with the sidebar collapsed to a ${sidebar}px rail, the sheet reaches left of the tab block, so its inset is negative and the heading keeps its place`, () => {
  const shaped = structuredClone(layout);
  nodes(shaped).find((n) => n.id === "sidebar").size = { px: sidebar };
  assert.equal(windowInsets(shaped).left + sheetInset(shaped), sidebar);
  assert.ok(sheetInset(shaped) < 0);
});

test("the open sidebar is exactly as wide as the control pill's block above it, so the pill's right edge lines up with the sidebar's", () => {
  assert.equal(byId.get("sidebar-top").size.px, byId.get("sidebar").size.px);
});

for (const sidebar of RAILS) test(`collapsing the sidebar to a ${sidebar}px rail moves and resizes nothing in the top bar, and the content below it starts at the rail`, () => {
  const shaped = structuredClone(layout);
  nodes(shaped).find((n) => n.id === "sidebar").size = { px: sidebar };
  assert.ok(!pathOf(shaped, "top-bar").some((n) => n.id === "sidebar"));
  assert.deepEqual(nodes(shaped).find((n) => n.id === "top-bar"), byId.get("top-bar"));
  assert.deepEqual(windowInsets(shaped), windowInsets(layout));
  for (const id of ["sidebar-top", "tabs", "side-panels"]) assert.equal(centreOf(shaped, id), centreOf(layout, id), id);
  assert.deepEqual(holder("sidebar").children.map((c) => c.id), ["sidebar", "work"]);
  assert.equal(holder("sidebar").type, "row");
});

test("the boundary between the sidebar and the work column is the only one in the window that a drag can move, and it draws no line", () => {
  const draggable = nodes(layout).filter((n) => ["row", "column"].includes(n.type) && (n.children ?? []).length > 1 && n.resizable !== false);
  assert.deepEqual(draggable.map((n) => n.id), [holder("sidebar").id]);
  assert.deepEqual(holder("sidebar").children.map((c) => c.id), ["sidebar", "work"]);
  assert.ok(!Object.hasOwn(holder("sidebar"), "divider"));
});

test("the sidebar column holds only the pane list, under the top bar, so no separate Spaces or Agents list remains", () => {
  assert.deepEqual(byId.get("sidebar").children.map((n) => n.id), ["sidebar-list"]);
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

test("no floating block remains in the layout, so nothing but the rail stands in for a collapsed sidebar, and no margin beside the sheet waits for one", () => {
  assert.deepEqual(nodes(layout).flatMap((n) => n.floating ?? []), []);
  assert.deepEqual(byId.get("work-body").children.map((n) => n.id), ["sheet-split", "sheet-right-margin"]);
});

test("the sidebar column starts open, lets the mod narrow it to either rail width Herdr folds to, and lets a drag widen it to 480px", () => {
  const sidebar = byId.get("sidebar");
  assert.ok(sidebar.size.px >= 160);
  assert.notEqual(sidebar.hidden, true);
  for (const px of RAILS) assert.ok((sidebar.min ?? 0) <= px, `min ${sidebar.min} keeps the column wider than ${px}px`);
  assert.equal(sidebar.max, 480);
});

test("Settings keeps the Pane gaps option, and no sidebar option, since the sidebar collapses to its rail", () => {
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

const MAC_BUTTON = 14;
const lightsCentre = layout.traffic_lights[1] + MAC_BUTTON / 2;
const pathOf = (node, id) => node.id === id ? [node] : (node.children ?? []).reduce((found, child) => found ?? ((path) => path && [node, ...path])(pathOf(child, id)), null);

function centreOf(root, id) {
  const path = pathOf(root, id);
  let top = 0, height = Infinity;
  path.slice(1).forEach((node, i) => {
    const parent = path[i];
    const pad = Array.isArray(parent.padding) ? parent.padding[0] : parent.padding ?? 0;
    top += pad;
    height -= 2 * pad;
    if (parent.type !== "column") return;
    const shown = parent.children.filter((c) => !c.hidden);
    top += shown.slice(0, shown.indexOf(node)).reduce((sum, c) => sum + c.size.px + (parent.gap ?? 0) + (parent.divider?.width ?? 0), 0);
    height = node.size.px;
  });
  return top + height / 2;
}

for (const sidebar of [null, ...RAILS]) test(`every pill group's block is centred on the macOS window buttons with the sidebar ${sidebar ? `collapsed to a ${sidebar}px rail` : "open"}`, () => {
  const shaped = structuredClone(layout);
  if (sidebar) nodes(shaped).find((n) => n.id === "sidebar").size = { px: sidebar };
  for (const id of ["sidebar-top", "tabs", "side-panels"]) assert.equal(centreOf(shaped, id), lightsCentre, id);
});

test("the top bar is one full-width row, the root's first child, so it starts at the window's top edge and every pill in it shares one centre", () => {
  assert.equal(layout.children[0].id, "top-bar");
  assert.equal(byId.get("top-bar").type, "row");
  assert.equal(byId.get("top-bar").resizable, false);
});

const HELPERS = ["usage", "agent-alerts", "copy-indicator", "join-space"];
const AGENT_CHAT = { id: "agent-chat", type: "block", content: { mod: "agent-chat", props: { housekeeping: true } }, size: { px: 0 } };

test("the root column holds only the top bar over the body row and is not resizable, so both end at the window's right edge", () => {
  assert.deepEqual(layout.children.map((c) => c.id), ["top-bar", "body"]);
  assert.equal(layout.type, "column");
  for (const id of ["body", "work"]) assert.ok(!Object.hasOwn(byId.get(id), "padding") && !Object.hasOwn(byId.get(id), "gap"), id);
  assert.equal(layout.resizable, false);
  assert.ok(!Object.hasOwn(layout, "gap") && !Object.hasOwn(layout, "divider") && !Object.hasOwn(layout, "padding"));
  assert.ok(!Object.hasOwn(byId.get("work"), "padding"));
});

test("right of the cards, the work column holds only the 10px margin, so the cards end 10px before the window's right edge", () => {
  const body = byId.get("work-body").children;
  const after = body.slice(body.findIndex((c) => c.id === "sheet-split") + 1);
  assert.deepEqual(after.map((c) => [c.id, c.size.px]), [["sheet-right-margin", 10]]);
  assert.equal(byId.get("work-body").padding[1], 0);
});

test("the helper blocks sit in the helpers column inside the right margin, stacked along its length, each 0px, shown and outside any stack, so each mod starts and none costs the work column width", () => {
  const helpers = byId.get("helpers");
  assert.equal(holder("helpers").id, "sheet-right-margin");
  assert.equal(helpers.type, "column");
  assert.equal(helpers.resizable, false);
  assert.deepEqual(helpers.children.map((c) => c.id), HELPERS);
  for (const id of HELPERS) {
    assert.equal(byId.get(id).size.px, 0, id);
    for (const node of pathOf(layout, id)) {
      assert.notEqual(node.hidden, true, `${node.id} on the way to ${id} is hidden`);
      assert.notEqual(node.type, "stack", `${node.id} on the way to ${id} is a stack`);
    }
  }
});

test("an agent-chat block an install appends to the helpers column changes neither the root column, the margin nor the tab capsule's insets", () => {
  const shaped = structuredClone(layout);
  nodes(shaped).find((n) => n.id === "helpers").children.push(AGENT_CHAT);
  assert.deepEqual(shaped.children.map((c) => c.id), ["top-bar", "body"]);
  assert.deepEqual(nodes(shaped).find((n) => n.id === "sheet-right-margin").size, byId.get("sheet-right-margin").size);
  assert.deepEqual(windowInsets(shaped), windowInsets(layout));
  assert.deepEqual(centerInsets(shaped), centerInsets(layout));
  assert.equal(sheetInset(shaped), sheetInset(layout));
});

test("the root paints the one layer of glass, and no node between it and the sidebar, the top bar or the margins repaints it, so the glass reaches every window edge", () => {
  assert.ok(layout.background);
  for (const child of layout.children) assert.ok(!Object.hasOwn(child, "background"), child.id);
  for (const id of ["sidebar-top", "sidebar-list", "tabs", "side-panels", "panel-grip", "sheet-right-margin", "work-foot", ...HELPERS]) {
    for (const node of pathOf(layout, id).slice(1)) assert.ok(!Object.hasOwn(node, "background"), `${node.id} on the way to ${id}`);
  }
});
