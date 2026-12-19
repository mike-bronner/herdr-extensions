import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `
const make = () => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "id") { id = args[0]; globalThis.ids.push(id); }
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && typeof args[0] === "string") globalThis.texts.push([id, args[0]]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (k === "on_key_down") globalThis.keys.set(id, args[0]);
        if (k === "accessibility_label") globalThis.labels.set(id, args[0]);
        if (k === "track_focus") globalThis.tracked.push(id);
        if (k === "hover" || k === "focus") args[0](new Proxy({}, { get: (_s, m) => function () { return this; } }));
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = () => make(); export const image = () => make();
    const path = { move_to() { return path; }, arc_to() { return path; }, build() { return "path"; } };
    export const PathBuilder = { stroke: () => path, fill: () => path };`,
  "gpui-base": `${element} export const h_flex = () => make(); export const v_flex = () => make(); export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.scrolled.push(i) }) };`,
  herdr: ["agents", "checking", "layout", "nextCommand", "openOverlay", "panes", "placement", "props", "run", "setAgentOrder", "setShared", "settings", "shared", "spaces", "theme", "updates", "window"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: GlassSidebar } = await import("../mods/glass-sidebar/main.js");
const { countText, gather, paneTitle, usageRings } = await import("../mods/glass-sidebar/model.js");

const NOW = 1_800_000_000_000;
const pane = (pane, tab, extra = {}) => ({ pane, tab, terminal: `t-${pane}`, title: "", name: null, cwd: "/w", branch: "main", status: null, program: { name: "zsh", key: "shell", shell: true, agent: false }, focused: false, ...extra });
const agent = (extra = {}) => ({ name: "Claude Code", key: "claude", shell: false, agent: true, icon: "icons/claude.svg", tint: true, ...extra });
const tree = (sidebar = {}) => ({ id: "root", type: "row", traffic_lights: [12, 16], children: [
  { id: "sidebar", type: "column", size: { px: 268 }, ...sidebar, children: [] },
  { id: "work-body", type: "row", children: [{ id: "sheet-left-margin", type: "row", size: { px: 76 }, hidden: !sidebar.hidden }] },
] });

let livePanes, liveSpaces, liveAgents, shownProps, shownLayout, commands, overlays, store, writes, order;

beforeEach(() => {
  livePanes = [
    pane("p1", "a1", { status: "blocked", title: "✳ fix the login bug", program: agent() }),
    pane("p2", "b1", { status: "working", title: "make test", program: { name: "make", key: "program", shell: false, agent: false } }),
    pane("p3", "a1", { status: "done", title: "write the docs", program: agent() }),
    pane("p4", "a1", { title: "~/w", focused: true }),
    pane("p5", "b1", { status: "idle", title: "review", branch: "feature", program: agent() }),
    pane("p6", "b1", { title: "~/w", branch: "main" }),
  ];
  liveSpaces = [
    { id: "s1", name: "shop", active: true, machine: null, tabs: [{ id: "a1", active: true }] },
    { id: "s2", name: "blog", active: false, machine: null, tabs: [{ id: "b1", active: true }] },
    { id: "s3", name: "notes", active: false, machine: null, tabs: [] },
  ];
  liveAgents = [{ pane: "p1", since: NOW - 5 * 60000 }, { pane: "p3", since: NOW - 2 * 3600000 }];
  shownLayout = tree();
  shownProps = { part: "list" };
  commands = [];
  overlays = [];
  store = new Map();
  writes = [];
  order = [];
  globalThis.scrolled = [];
  Date.now = () => NOW;
  globalThis.host = {
    agents: () => liveAgents,
    checking: () => false,
    layout: () => shownLayout,
    nextCommand: () => new Promise(() => {}),
    openOverlay: (spec) => overlays.push(spec),
    panes: () => livePanes,
    placement: () => ({ edge: "left", vertical: true }),
    props: () => shownProps,
    run: (name, args) => commands.push([name, args]),
    setAgentOrder: (list) => order.push(list),
    setShared: (key, value) => { writes.push(key); store.set(key, value); },
    settings: () => ({ zoom: 1 }),
    shared: (key) => store.get(key),
    spaces: () => liveSpaces,
    theme: () => new Proxy({}, { get: (_t, k) => (k === "background" ? "#ffffff" : `#${String(k)}`) }),
    updates: () => ({ app: { ready: null, available: null, downloading: false }, mode: "auto" }),
    window: () => ({ platform: "macos", titlebar: "none", fullscreen: false }),
  };
});

function mount(part = "list") {
  shownProps = { part };
  const focus = { on: false, is_focused() { return this.on; }, focus() { this.on = true; } };
  const view = new GlassSidebar();
  view.init(null, { focus_handle: () => focus, spawn: () => {} });
  return { view, focus };
}

function draw(view) {
  Object.assign(globalThis, { ids: [], texts: [], clicks: new Map(), keys: new Map(), labels: new Map(), tracked: [] });
  view.render();
}

const click = (id) => globalThis.clicks.get(id)(null, { stop_propagation() {} });
const press = (view, key) => {
  const handler = [...globalThis.keys.values()][0];
  handler({ key, modifiers: {} }, { stop_propagation() {}, notify() {} });
  draw(view);
};
const before = (a, b) => globalThis.ids.indexOf(a) < globalThis.ids.indexOf(b) && globalThis.ids.includes(a);

test("the control row has four icon controls, each with its own accessible name: toggle, command palette, settings and computer", () => {
  const { view } = mount("top");
  draw(view);
  const controls = ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer"];
  for (const id of controls) assert.ok(globalThis.labels.get(id), id);
  assert.equal(new Set(controls.map((id) => globalThis.labels.get(id))).size, 4);
  assert.deepEqual(globalThis.texts.filter(([id]) => controls.includes(id)), []);
});

test("each control does its one job: collapse, the palette, settings, and the shipped machine menu", () => {
  const { view } = mount("top");
  draw(view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]]);
  commands = [];
  click("glass-sidebar-palette");
  click("glass-sidebar-settings");
  assert.deepEqual(commands.map(([name]) => name), ["app.palette", "app.settings"]);
  click("glass-sidebar-computer");
  assert.equal(overlays[0].mod, "sheet-side");
  assert.equal(overlays[0].props.menu, "machines");
});

test("the computer control names the shown space's machine", () => {
  liveSpaces[0].machine = "studio";
  const { view } = mount("top");
  draw(view);
  assert.match(globalThis.labels.get("glass-sidebar-computer"), /studio/);
});

test("the keyboard reaches every control: arrows move along the row, Enter runs it, Down and Escape leave", () => {
  const { view, focus } = mount("top");
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes("glass-sidebar-toggle"));
  press(view, "right");
  assert.ok(globalThis.tracked.includes("glass-sidebar-palette"));
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["app.palette", undefined]);
  press(view, "right");
  press(view, "right");
  press(view, "right");
  assert.ok(globalThis.tracked.includes("glass-sidebar-computer"));
  press(view, "down");
  press(view, "escape");
  assert.deepEqual(commands.slice(-2), [["pane.go", { direction: "down" }], ["pane.go", { direction: "right" }]]);
});

test("the control row opens a sidebar that a legacy rail click left narrow at full width again", () => {
  shownLayout = tree({ size: { px: 76 } });
  const { view } = mount("top");
  draw(view);
  draw(view);
  assert.deepEqual(commands.filter(([name]) => name === "layout.resize"), [["layout.resize", { id: "sidebar", px: 268 }]]);
});

test("panes that are not idle, agents and terminals alike, sit in the inbox grouped as needs you, working and done, in that order", () => {
  const { view } = mount();
  draw(view);
  for (const [a, b] of [["inbox-blocked", "row-p1"], ["row-p1", "inbox-working"], ["inbox-working", "row-p2"], ["row-p2", "inbox-done"], ["inbox-done", "row-p3"], ["row-p3", "idle"]]) {
    assert.ok(before(a, b), `${a} before ${b}`);
  }
  assert.match(globalThis.labels.get("row-p1"), /fix the login bug/);
  assert.match(globalThis.labels.get("row-p1"), /shop/);
});

test("an inbox group with no panes is not shown", () => {
  livePanes = livePanes.filter((p) => p.status !== "working");
  const { view } = mount();
  draw(view);
  assert.ok(!globalThis.ids.includes("inbox-working"));
  assert.ok(globalThis.ids.includes("inbox-blocked"));
});

test("idle panes stay out of the inbox and every project is listed, folded by default, the one with no panes too", () => {
  const { view } = mount();
  draw(view);
  for (const id of ["project-s1", "project-s2", "project-s3"]) assert.ok(before("idle", id), id);
  for (const id of ["row-p4", "row-p5", "row-p6"]) assert.ok(!globalThis.ids.includes(id), id);
});

test("a click on an idle project unfolds its panes under it, and a second click folds it again", () => {
  const { view } = mount();
  draw(view);
  click("project-s1");
  draw(view);
  assert.ok(before("project-s1", "row-p4") && before("row-p4", "project-s2"));
  click("project-s1");
  draw(view);
  assert.ok(!globalThis.ids.includes("row-p4"));
});

test("the fold is shared state, so it survives a restart and the drawer shows the same fold", () => {
  const { view } = mount();
  draw(view);
  click("project-s2");
  assert.ok(writes.includes("glass-sidebar.open"));
  const again = mount().view;
  draw(again);
  assert.ok(globalThis.ids.includes("row-p5"));
  shownLayout = tree({ hidden: true });
  draw(mount("drawer").view);
  assert.ok(globalThis.ids.includes("drawer-row-p5"));
});

test("a saved fold that is not a list of ids leaves every project folded", () => {
  for (const saved of ["s2", { s2: true }, [7, null]]) {
    store.set("glass-sidebar.open", saved);
    const { view } = mount();
    draw(view);
    assert.ok(!globalThis.ids.includes("row-p5"), JSON.stringify(saved));
  }
});

test("a project whose idle panes are on several branches shows each branch over its panes, and one on a single branch shows none", () => {
  store.set("glass-sidebar.open", ["s1", "s2"]);
  const { view } = mount();
  draw(view);
  assert.ok(before("branch-s2-feature", "row-p5") && before("branch-s2-main", "row-p6"));
  assert.ok(!globalThis.ids.some((id) => id?.startsWith("branch-s1")));
});

test("a project with no panes cannot unfold: a click shows its space instead", () => {
  const { view } = mount();
  draw(view);
  click("project-s3");
  assert.deepEqual(commands, [["space.select", { id: "s3" }]]);
  assert.ok(!writes.includes("glass-sidebar.open"));
});

test("a click on an inbox row or an idle row shows that pane's space and tab and focuses the pane", () => {
  store.set("glass-sidebar.open", ["s2"]);
  const { view } = mount();
  draw(view);
  click("row-p2");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p2" }]]);
  commands = [];
  click("row-p6");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p6" }]]);
});

test("the keyboard walks the rows: Down moves, Right unfolds a project, Enter shows a pane, Up from the first row leaves", () => {
  const { view, focus } = mount();
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes("row-p1"));
  press(view, "up");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "up" }]);
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.ok(globalThis.tracked.includes("project-s2"));
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), ["s2"]);
  press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p5" }]);
  assert.ok(globalThis.scrolled.length > 0);
});

test("the sidebar gives every space without a colour one, so the project marks have colours without Herdr's spaces list", () => {
  const { view } = mount();
  draw(view);
  assert.deepEqual(Object.keys(store.get("space.colors")).sort(), ["s1", "s2", "s3"]);
});

test("agent navigation follows the order the sidebar shows: the inbox first, then the idle projects", () => {
  const { view } = mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["t-p1", "t-p2", "t-p3", "t-p5"]);
});

test("usage shows one ring per shared account with its reset, and an entry that is not an account is skipped", () => {
  store.set("usage.rings", { accounts: [
    { id: "a", name: "Claude", logo: "mods/usage/claude.svg", ratio: 1, percent: 62, color: "#d97757", reset: "in 2h", summary: "Claude", stale: false },
    { id: "b", name: "Codex", logo: "mods/usage/openai.svg", ratio: 1, percent: null, color: null, reset: null, summary: "Codex", stale: true },
    { id: 3, name: "broken" },
    null,
  ] });
  const { view } = mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^usage-[ab]$/.test(id)), ["usage-a", "usage-b"]);
  assert.match(globalThis.labels.get("usage-a"), /in 2h/);
  assert.ok(globalThis.texts.some(([, text]) => text === "in 2h"));
});

test("with no shared usage, the sidebar draws no usage row", () => {
  const { view } = mount();
  draw(view);
  assert.ok(!globalThis.ids.includes("glass-sidebar-usage"));
});

test("while the sidebar is open, the drawer renders nothing", () => {
  const { view } = mount("drawer");
  draw(view);
  assert.deepEqual(globalThis.ids, []);
});

test("with no sidebar in the layout, the drawer renders nothing", () => {
  shownLayout = { id: "root", type: "row", children: [] };
  const { view } = mount("drawer");
  draw(view);
  assert.deepEqual(globalThis.ids, []);
});

test("collapsed, the drawer carries the controls, the inbox panes with their status, the project marks and the usage rings", () => {
  shownLayout = tree({ hidden: true });
  store.set("usage.rings", { accounts: [{ id: "a", name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h", summary: "Claude" }] });
  const { view } = mount("drawer");
  draw(view);
  for (const id of ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer", "drawer-row-p1", "drawer-row-p2", "drawer-row-p3", "drawer-project-s1", "drawer-project-s2", "drawer-project-s3", "drawer-ring-a"]) {
    assert.ok(globalThis.ids.includes(id), id);
  }
  assert.ok(before("glass-sidebar-toggle", "drawer-row-p1") && before("drawer-row-p3", "drawer-project-s1") && before("drawer-project-s3", "drawer-ring-a"));
  assert.match(globalThis.labels.get("drawer-row-p1"), /fix the login bug/);
  assert.ok(!globalThis.clicks.has("drawer-usage-a"));
});

test("the drawer's toggle expands: it shows the sidebar column and hides the margin, resizing a narrow column back to full width first", () => {
  shownLayout = tree({ hidden: true });
  const { view } = mount("drawer");
  draw(view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]);
  commands = [];
  shownLayout = tree({ hidden: true, size: { px: 76 } });
  draw(view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands[0], ["layout.resize", { id: "sidebar", px: 268 }]);
});

test("a click in the drawer shows the pane, and a project click there folds like the sidebar's", () => {
  shownLayout = tree({ hidden: true });
  const { view } = mount("drawer");
  draw(view);
  click("drawer-row-p3");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p3" }]);
  click("drawer-project-s1");
  assert.deepEqual(store.get("glass-sidebar.open"), ["s1"]);
});

test("the drawer writes no space colours, so only the sidebar list assigns them", () => {
  shownLayout = tree({ hidden: true });
  draw(mount("drawer").view);
  assert.ok(!writes.includes("space.colors"));
});

test("a part the mod does not know draws nothing", () => {
  const { view } = mount("sideways");
  draw(view);
  assert.deepEqual(globalThis.ids, []);
});

test("a pane's title is its given name, else a telling terminal title, else its program", () => {
  assert.equal(paneTitle(pane("x", "a1", { name: "deploy", title: "anything" })), "deploy");
  assert.equal(paneTitle(pane("x", "a1", { title: "✳ fix it" })), "fix it");
  for (const title of ["~/w", "me@box: ~", "zsh", "t-x", ""]) assert.equal(paneTitle(pane("x", "a1", { title })), "zsh", title);
  assert.equal(paneTitle({ pane: "m", tab: "a1", terminal: null, mod: "files", title: "files", name: null }), "files");
});

test("a pane in a tab no space lists is dropped, and only the shown tab's focused pane is selected", () => {
  livePanes.push(pane("lost", "zz"));
  livePanes.push(pane("p7", "b1", { focused: true }));
  const { rows } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents });
  assert.ok(!rows.some((r) => r.pane === "lost"));
  assert.deepEqual(rows.filter((r) => r.selected).map((r) => r.pane), ["p4"]);
});

test("a project's count line counts its idle panes by kind, and says when it has none", () => {
  const rows = [{ kind: "agent" }, { kind: "agent" }, { kind: "shell" }];
  assert.notEqual(countText(rows, 3), countText(rows.slice(1), 2));
  assert.match(countText(rows, 3), /2/);
  assert.notEqual(countText([], 0), countText([], 2));
});

test("ring entries clamp their figure and drop a colour that is not a colour", () => {
  const [ring] = usageRings({ accounts: [{ id: "a", name: "A", logo: "x.svg", percent: 140, color: "red", ratio: -1 }] });
  assert.equal(ring.percent, 100);
  assert.equal(ring.color, null);
  assert.equal(ring.ratio, 1);
  assert.deepEqual(usageRings(undefined), []);
});
