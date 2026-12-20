import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const element = `
const childable = (c) => ["string", "number", "boolean"].includes(typeof c) || (typeof c === "function" && Array.isArray(c.__log));
const refuse = (c) => { throw new TypeError("child(value) expects an element, a string, or an entity, got " + (Array.isArray(c) ? "an array" : typeof c)); };
const make = (kind, arg) => {
  let id = null;
  const log = [[kind, arg]];
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then" || typeof k === "symbol") return undefined;
      if (k === "__log") return log;
      return (...args) => {
        if (k === "child" && !childable(args[0])) refuse(args[0]);
        if (k === "children") { if (typeof args[0]?.[Symbol.iterator] !== "function") refuse(args[0]); args[0] = [...args[0]]; args[0].filter((c) => !childable(c)).forEach(refuse); }
        log.push([k, ...args.map((a) => (typeof a === "function" && a.__log) || a)]);
        if (k === "id") { id = args[0]; globalThis.ids.push(id); globalThis.logs.set(id, log); }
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
  "gpui-kit": `${element} export class View {} export const div = () => make("div"); export const svg = (path) => make("svg", path); export const image = (path) => make("image", path);
    const path = { move_to() { return path; }, arc_to() { return path; }, build() { return "path"; } };
    export const PathBuilder = { stroke: () => path, fill: () => path };`,
  "gpui-base": `${element} export const h_flex = () => make("h_flex"); export const v_flex = () => make("v_flex"); export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.scrolled.push(i) }) };`,
  herdr: ["agents", "checking", "layout", "nextCommand", "openOverlay", "panes", "placement", "props", "run", "setAgentOrder", "setShared", "settings", "shared", "spaces", "theme", "updates", "window"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: GlassSidebar } = await import("../mods/glass-sidebar/main.js");
const { div } = await import("gpui-kit");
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
    pane("p2", "b1", { title: "make test", program: { name: "make", key: "program", shell: false, agent: false } }),
    pane("p3", "a1", { status: "done", title: "write the docs", program: agent() }),
    pane("p4", "a1", { title: "~/w", focused: true }),
    pane("p5", "b1", { status: "idle", title: "review", branch: "feature", program: agent() }),
    pane("p6", "b1", { title: "~/w", branch: "main" }),
    pane("p7", "b1", { status: "working", title: "port the parser", program: agent({ name: "Codex", key: "codex", icon: "icons/codex.svg" }) }),
  ];
  liveSpaces = [
    { id: "s1", name: "shop", active: true, machine: null, tabs: [{ id: "a1", active: true }] },
    { id: "s2", name: "blog", active: false, machine: null, tabs: [{ id: "b1", active: true }] },
    { id: "s3", name: "notes", active: false, machine: null, tabs: [] },
  ];
  liveAgents = [
    { pane: "p1", address: "a-p1", since: NOW - 5 * 60000 },
    { pane: "p3", address: "a-p3", since: NOW - 2 * 3600000 },
    { pane: "p5", address: "a-p5", since: null },
    { pane: "p7", address: "a-p7", since: NOW - 60000 },
  ];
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
  Object.assign(globalThis, { ids: [], texts: [], clicks: new Map(), keys: new Map(), labels: new Map(), tracked: [], logs: new Map() });
  view.render();
}

const click = (id) => globalThis.clicks.get(id)(null, { stop_propagation() {} });
const press = (view, key) => {
  const handler = [...globalThis.keys.values()][0];
  handler({ key, modifiers: {} }, { stop_propagation() {}, notify() {} });
  draw(view);
};
const before = (a, b) => globalThis.ids.indexOf(a) < globalThis.ids.indexOf(b) && globalThis.ids.includes(a);
const drawnAt = (container, id) => globalThis.logs.get(container).find(([k]) => k === "children")[1]
  .findIndex((el) => el.__log.find(([k]) => k === "id")?.[1] === id);
const walk = (view, container, key) => {
  const seen = [];
  for (let moved = true; moved;) {
    const from = globalThis.tracked[0], scrolls = globalThis.scrolled.length;
    press(view, key);
    moved = globalThis.tracked[0] !== from;
    if (!moved) break;
    const id = globalThis.tracked[0], at = drawnAt(container, id);
    seen.push(id);
    assert.ok(at >= 0, id);
    assert.equal(globalThis.scrolled.length, scrolls + 1, id);
    assert.equal(globalThis.scrolled.at(-1), at, id);
  }
  return seen;
};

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

test("agent panes that are not idle sit in the inbox grouped as needs you, working and done, in that order", () => {
  const { view } = mount();
  draw(view);
  for (const [a, b] of [["inbox-blocked", "row-p1"], ["row-p1", "inbox-working"], ["inbox-working", "row-p7"], ["row-p7", "inbox-done"], ["inbox-done", "row-p3"], ["row-p3", "idle"]]) {
    assert.ok(before(a, b), `${a} before ${b}`);
  }
  assert.match(globalThis.labels.get("row-p1"), /fix the login bug/);
  assert.match(globalThis.labels.get("row-p1"), /shop/);
});

test("a plain terminal has no status, so it sits under its project's idle rows and never in the inbox", () => {
  store.set("glass-sidebar.open", ["s2"]);
  const { view } = mount();
  draw(view);
  assert.ok(before("idle", "project-s2") && before("project-s2", "row-p2"));
  assert.ok(before("row-p2", "row-p6"));
  const { rows, inbox } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents });
  const terminal = rows.find((r) => r.pane === "p2");
  assert.equal(terminal.status, "idle");
  assert.equal(terminal.kind, "shell");
  assert.ok(!inbox.some((g) => g.rows.includes(terminal)));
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
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
  assert.ok(globalThis.scrolled.length > 0);
});

test("each keyboard move in the list scrolls the row it lands on into view, by that row's place among the drawn headings, projects, branches and rows", () => {
  store.set("glass-sidebar.open", ["s2"]);
  const { view, focus } = mount();
  focus.focus();
  draw(view);
  const down = walk(view, "glass-sidebar-rows", "down");
  assert.ok(down.includes("row-p5") && down.includes("project-s3"));
  assert.ok(drawnAt("glass-sidebar-rows", "row-p5") > drawnAt("glass-sidebar-rows", "branch-s2-feature"));
  const up = walk(view, "glass-sidebar-rows", "up");
  assert.equal(up.at(-1), "row-p1");
});

test("the sidebar gives every space without a colour one, so the project marks have colours without Herdr's spaces list", () => {
  const { view } = mount();
  draw(view);
  assert.deepEqual(Object.keys(store.get("space.colors")).sort(), ["s1", "s2", "s3"]);
});

test("agent navigation follows the order the sidebar shows, the inbox first and then the idle projects, by each agent's address", () => {
  const { view } = mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p7", "a-p3", "a-p5"]);
});

test("usage shows one ring per shared account with its reset, and an entry that is not an account is skipped", () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", ratio: 1, percent: 62, color: "#d97757", reset: "in 2h", stale: false },
    { name: "ChatGPT", logo: "mods/usage/openai.svg", ratio: 1, percent: null, color: null, reset: null, stale: true },
    { name: 3, logo: "mods/usage/claude.svg" },
    null,
  ] });
  const { view } = mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^usage-\d+$/.test(id)), ["usage-0", "usage-1"]);
  assert.match(globalThis.labels.get("usage-0"), /Claude/);
  assert.match(globalThis.labels.get("usage-0"), /in 2h/);
  assert.ok(globalThis.texts.some(([, text]) => text === "in 2h"));
});

test("the sidebar draws a ring only for a logo from the usage mod's bundled set, every one of them included", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  assert.ok(logos.length > 0);
  assert.equal(usageRings({ accounts: logos.map((logo) => ({ name: "A", logo })) }).length, logos.length);
  const foreign = ["mods/usage/../../secret.svg", "mods/usage/evil.svg", "/Users/m/claude.svg", "mods/other/claude.svg", "mods/usage/claude.svg ", 42, null];
  assert.deepEqual(usageRings({ accounts: foreign.map((logo) => ({ name: "A", logo })) }), []);
});

test("every bundled logo keeps its aspect ratio and sits clear of its ring's track, in the list and the drawer", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.map((logo, i) => ({ name: `A${i}`, logo, ratio: 1 + i / 10, percent: 50 }));
  const rings = usageRings({ accounts });
  for (const [mode, prefix] of [[undefined, "usage-"], ["drawer", "drawer-ring-"]]) {
    shownLayout = tree({ hidden: mode === "drawer" });
    store.set("usage.rings", { accounts });
    const { view } = mount(mode);
    draw(view);
    rings.forEach((ring, i) => {
      const log = globalThis.logs.get(`${prefix}${i}`);
      const call = (entries, name) => entries.find(([k]) => k === name)?.[1];
      const logo = log.find(([k, arg]) => k === "child" && Array.isArray(arg) && arg[0][0] === "svg")[1];
      const [size, track, w, h, top] = [call(log, "size"), call(log, "border"), call(logo, "w"), call(logo, "h"), call(logo, "top")];
      assert.ok(Math.abs(w / h - accounts[i].ratio) < 1e-9, ring.logo);
      assert.ok(ring.reach * h / 2 + Math.abs(top + ring.lift * h) <= size / 2 - 1.5 * track + 1e-9, ring.logo);
    });
  }
});

const glass = (name) => JSON.parse(readFileSync(new URL(`../themes/glass-${name}.json`, import.meta.url), "utf8")).colors;
const ringParts = (id) => {
  const log = globalThis.logs.get(id);
  const children = log.filter(([k]) => k === "child").map(([, arg]) => arg);
  const logo = children.find((arg) => Array.isArray(arg) && arg[0][0] === "svg");
  const arc = children.map((arg) => Array.isArray(arg) && arg.find(([k, a]) => k === "child" && Array.isArray(a))?.[1].find(([k]) => k === "bg")?.[1]).find(Boolean);
  return { logo: logo.find(([k]) => k === "text_color")[1], track: log.find(([k]) => k === "border_color")[1], arc };
};
const relLuminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("each ring's logo keeps its provider's colour whatever the account's usage, while the arc and track take the usage colour, in the list and the drawer", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const heats = ["#22aa44", "#dd2211"];
  const accounts = heats.flatMap((color) => logos.map((logo, i) => ({ name: `A${i}`, logo, percent: 50, color })));
  globalThis.window = { paint_path: (_path, color) => div().bg(color) };
  try {
    for (const [name, mode, prefix] of [["dark", undefined, "usage-"], ["light", "drawer", "drawer-ring-"]]) {
      globalThis.host.theme = () => glass(name);
      shownLayout = tree({ hidden: mode === "drawer" });
      store.set("usage.rings", { accounts });
      const { view } = mount(mode);
      draw(view);
      const parts = accounts.map((_a, i) => ringParts(`${prefix}${i}`));
      parts.forEach((part, i) => {
        const heat = accounts[i].color;
        assert.equal(part.arc, heat, accounts[i].logo);
        assert.ok(part.track.startsWith(heat), accounts[i].logo);
        assert.notEqual(part.logo, heat, accounts[i].logo);
        assert.match(part.logo, /^#[0-9a-f]{6}$/i, accounts[i].logo);
      });
      logos.forEach((logo, i) => assert.equal(parts[i].logo, parts[i + logos.length].logo, logo));
    }
  } finally {
    delete globalThis.window;
  }
});

test("on both Glass themes every ring's logo stays visible at 3:1 on the ground it sits on, the sidebar's surface in the list and the drawer's own fill in the collapsed drawer", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.map((logo, i) => ({ name: `A${i}`, logo, percent: 20, color: "#22aa44" }));
  for (const name of ["light", "dark"]) {
    const colors = glass(name);
    globalThis.host.theme = () => colors;
    store.set("usage.rings", { accounts });
    for (const [mode, prefix] of [["list", "usage-"], ["drawer", "drawer-ring-"]]) {
      shownLayout = tree({ hidden: mode === "drawer" });
      const { view } = mount(mode);
      draw(view);
      const ground = mode === "drawer" ? globalThis.logs.get("glass-sidebar-drawer").find(([k]) => k === "bg")[1] : colors.surface;
      accounts.forEach((_a, i) => {
        const color = ringParts(`${prefix}${i}`).logo;
        assert.ok(contrast(color, ground) >= 3, `${name} ${mode} ${logos[i]} ${color} on ${ground}`);
      });
    }
  }
});

test("every bundled logo draws in a colour of its own rather than falling back to the theme's foreground, on both Glass themes", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.map((logo, i) => ({ name: `A${i}`, logo, percent: 20, color: "#22aa44" }));
  const unused = "#123457";
  for (const name of ["light", "dark"]) {
    globalThis.host.theme = () => ({ ...glass(name), foreground: unused });
    store.set("usage.rings", { accounts });
    const { view } = mount();
    draw(view);
    logos.forEach((logo, i) => assert.notEqual(ringParts(`usage-${i}`).logo.toLowerCase(), unused, `${name} ${logo}`));
  }
});

const outline = (path) => {
  const d = path.trim();
  const read = (re) => { re.lastIndex = i; const m = re.exec(d); if (m) i = re.lastIndex; return m?.[1]; };
  const [CMD, NUM, FLAG] = [/[\s,]*([a-zA-Z])/y, /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy, /[\s,]*([01])/y];
  const arity = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  const lerp = (p, q, t) => p.map((v, k) => v + (q[k] - v) * t);
  const bezier = (ps, t) => ps.length === 1 ? ps[0] : bezier(ps.slice(1).map((q, k) => lerp(ps[k], q, t)), t);
  const arc = ([x1, y1], [rx, ry, deg, large, sweep], [x2, y2]) => {
    const [cos, sin] = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)];
    [rx, ry] = [Math.abs(rx), Math.abs(ry)];
    if (!rx || !ry) return (t) => lerp([x1, y1], [x2, y2], t);
    const [dx, dy] = [(x1 - x2) / 2, (y1 - y2) / 2];
    const [px, py] = [cos * dx + sin * dy, -sin * dx + cos * dy];
    const grow = Math.sqrt(Math.max(1, (px / rx) ** 2 + (py / ry) ** 2));
    [rx, ry] = [rx * grow, ry * grow];
    const [a, b] = [(rx * py) ** 2, (ry * px) ** 2];
    const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - a - b) / (a + b)));
    const [qx, qy] = [co * rx * py / ry, -co * ry * px / rx];
    const [cx, cy] = [cos * qx - sin * qy + (x1 + x2) / 2, sin * qx + cos * qy + (y1 + y2) / 2];
    const from = Math.atan2((py - qy) / ry, (px - qx) / rx);
    let turn = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - from;
    if (sweep && turn < 0) turn += 2 * Math.PI;
    if (!sweep && turn > 0) turn -= 2 * Math.PI;
    return (t) => {
      const [u, v] = [rx * Math.cos(from + turn * t), ry * Math.sin(from + turn * t)];
      return [cx + u * cos - v * sin, cy + u * sin + v * cos];
    };
  };
  const steps = Array.from({ length: 16 }, (_, k) => (k + 1) / 16);
  const out = [];
  let [i, at, start, knot, cmd, prev] = [0, [0, 0], [0, 0], null, "", ""];
  while (i < d.length) {
    cmd = read(CMD) ?? ({ M: "L", m: "l" }[cmd] ?? cmd);
    const op = cmd.toLowerCase();
    const rel = op === cmd;
    if (!(op in arity)) throw new Error(`unknown path command ${cmd}`);
    const args = Array.from({ length: arity[op] }, (_, k) => Number(read(op === "a" && (k === 3 || k === 4) ? FLAG : NUM)));
    if (args.some(Number.isNaN)) throw new Error(`unreadable path at ${i}`);
    const abs = ([x, y]) => rel ? [at[0] + x, at[1] + y] : [x, y];
    const pairs = Array.from({ length: Math.floor(args.length / 2) }, (_, k) => abs(args.slice(2 * k, 2 * k + 2)));
    const mirror = (ops) => ops.includes(prev) && knot ? [2 * at[0] - knot[0], 2 * at[1] - knot[1]] : at;
    const end = { z: start, h: [(rel ? at[0] : 0) + args[0], at[1]], v: [at[0], (rel ? at[1] : 0) + args[0]], a: abs(args.slice(5)) }[op] ?? pairs.at(-1);
    const ctrl = { c: pairs.slice(0, 2), s: [mirror("cs"), pairs[0]], q: pairs.slice(0, 1), t: [mirror("qt")] }[op] ?? [];
    const curve = op === "a" ? arc(at, args, end) : (t) => bezier([at, ...ctrl, end], t);
    out.push(...(op === "m" ? [end] : steps.map(curve)));
    knot = ctrl.at(-1) ?? null;
    if (op === "m") start = end;
    [at, prev] = [end, op];
  }
  return out;
};

test("each bundled logo's artwork lies inside its ring's inner circle at its reach and signed lift, and its reach stays within its viewBox's bounds", async () => {
  const { readFile } = await import("node:fs/promises");
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const rings = usageRings({ accounts: logos.map((logo) => ({ name: "A", logo })) });
  assert.equal(rings.length, logos.length);
  for (const { logo, reach, lift } of rings) {
    const svg = await readFile(new URL(`../../usage/${logo}`, import.meta.url), "utf8");
    const [vx, vy, vw, vh] = svg.match(/viewBox="([^"]+)"/)[1].trim().split(/[\s,]+/).map(Number);
    const paths = [...svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map(([, d]) => d);
    assert.equal(paths.length, 1, logo);
    const points = outline(paths[0]);
    const slack = 5e-4 * vh;
    assert.ok(points.length > 0, logo);
    for (const [x, y] of points) assert.ok(x >= vx - slack && x <= vx + vw + slack && y >= vy - slack && y <= vy + vh + slack, `${logo} outline point ${x},${y} falls outside its viewBox`);
    const [cx, cy] = [vx + vw / 2, vy + vh / 2 + lift * vh];
    const far = Math.max(...points.map(([x, y]) => Math.hypot(x - cx, y - cy)));
    assert.ok(far <= reach * vh / 2 + slack, `${logo} reach ${reach} and lift ${lift} leave its artwork outside the circle`);
    assert.ok(reach <= Math.hypot(vw / vh, 1 + 2 * Math.abs(lift)) + 1e-3, `${logo} reach ${reach} is wider than its artwork's box`);
  }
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

test("the test element refuses what Herdr's child() and children() refuse, so a render that passes one fails", () => {
  Object.assign(globalThis, { ids: [], texts: [], logs: new Map() });
  for (const bad of [[div()], [], null, undefined, {}]) assert.throws(() => div().child(bad), TypeError);
  for (const bad of [[[div()]], [null], [{}], null, div()]) assert.throws(() => div().children(bad), TypeError);
  assert.doesNotThrow(() => div().child(div()).child("a").child(1).child(false).children([div(), "b"]).children(new Set([div()])));
});

test("collapsed, the drawer carries the controls, the inbox panes with their status, the project marks and the usage rings", () => {
  shownLayout = tree({ hidden: true });
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  const { view } = mount("drawer");
  draw(view);
  for (const id of ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer", "drawer-row-p1", "drawer-row-p7", "drawer-row-p3", "drawer-project-s1", "drawer-project-s2", "drawer-project-s3", "drawer-ring-0"]) {
    assert.ok(globalThis.ids.includes(id), id);
  }
  assert.ok(before("glass-sidebar-toggle", "drawer-row-p1") && before("drawer-row-p3", "drawer-project-s1") && before("drawer-project-s3", "drawer-ring-0"));
  assert.match(globalThis.labels.get("drawer-row-p1"), /fix the login bug/);
  assert.ok(!globalThis.clicks.has("drawer-usage-0"));
});

test("collapsed, the drawer's inbox tiles come in needs you, working and done order, each with a status mark that differs by status, and idle rows carry none", () => {
  shownLayout = tree({ hidden: true });
  store.set("glass-sidebar.open", ["s2"]);
  const { view } = mount("drawer");
  draw(view);
  assert.ok(before("drawer-row-p1", "drawer-row-p7") && before("drawer-row-p7", "drawer-row-p3"));
  const marks = ["p1", "p7", "p3"].map((pane) => globalThis.logs.get(`drawer-mark-${pane}`));
  assert.ok(marks.every(Boolean));
  assert.equal(new Set(marks.map((log) => JSON.stringify(log))).size, 3);
  for (const pane of ["p2", "p5", "p6"]) {
    assert.ok(globalThis.ids.includes(`drawer-row-${pane}`), pane);
    assert.ok(!globalThis.logs.has(`drawer-mark-${pane}`), pane);
  }
});

test("one drawer view draws its contents while the sidebar is collapsed, then renders nothing once the sidebar expands", () => {
  shownLayout = tree({ hidden: true });
  const { view } = mount("drawer");
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-drawer"));
  shownLayout = tree();
  draw(view);
  assert.deepEqual(globalThis.ids, []);
});

test("the keyboard operates the collapsed drawer: Down walks the controls and the rows, Enter runs them, Right unfolds a project, Escape leaves", () => {
  shownLayout = tree({ hidden: true });
  const { view, focus } = mount("drawer");
  focus.focus();
  draw(view);
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-toggle"]);
  press(view, "enter");
  assert.deepEqual(commands, [["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]);
  commands = [];
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, ["drawer-row-p1"]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p1" }]);
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, ["drawer-project-s2"]);
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), ["s2"]);
  press(view, "down");
  assert.deepEqual(globalThis.tracked, ["drawer-row-p2"]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
  assert.ok(globalThis.scrolled.length > 0);
  press(view, "escape");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "right" }]);
});

test("in the collapsed drawer, a keyboard stop on a row scrolls that row's place among the drawn rows into view, and a stop on a control scrolls nothing", () => {
  shownLayout = tree({ hidden: true });
  store.set("glass-sidebar.open", ["s2"]);
  const { view, focus } = mount("drawer");
  focus.focus();
  draw(view);
  for (let i = 0; i < 3; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-computer"]);
  assert.deepEqual(globalThis.scrolled, []);
  const down = walk(view, "drawer-rows", "down");
  assert.ok(down.includes("drawer-row-p5") && down.includes("drawer-project-s3"));
  assert.ok(drawnAt("drawer-rows", "drawer-project-s1") > drawnAt("drawer-rows", "drawer-row-p3") + 1);
  for (let i = 1; i < down.length; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, ["drawer-row-p1"]);
  const scrolls = globalThis.scrolled.length;
  for (let i = 0; i < 4; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-toggle"]);
  assert.equal(globalThis.scrolled.length, scrolls);
});

test("the palette's Focus sidebar command gives the keyboard to the drawer while the sidebar is collapsed and to the list while it is open", async () => {
  const copies = () => {
    const queues = [];
    host.nextCommand = () => new Promise((resolve) => queues.at(-1).push(resolve));
    return ["top", "list", "drawer"].map((part) => {
      shownProps = { part };
      const focus = { on: false, is_focused() { return this.on; }, focus() { this.on = true; } };
      const view = new GlassSidebar();
      const queue = [];
      queues.push(queue);
      view.init(null, { focus_handle: () => focus, spawn: (task) => task({ notify() {} }) });
      return { part, focus, queue };
    });
  };
  const send = async (list, command) => {
    for (const c of list) c.queue.shift()(command);
    await new Promise((resolve) => setImmediate(resolve));
    return list.filter((c) => c.focus.on).map((c) => c.part);
  };
  shownLayout = tree({ hidden: true });
  assert.deepEqual(await send(copies(), "keyboard"), ["drawer"]);
  assert.deepEqual(await send(copies(), "elsewhere"), []);
  shownLayout = tree();
  assert.deepEqual(await send(copies(), "keyboard"), ["list"]);
  assert.deepEqual(await send(copies(), "focus"), ["top", "list"]);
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
  const [ring] = usageRings({ accounts: [{ name: "A", logo: "mods/usage/claude.svg", percent: 140, color: "red", ratio: -1 }] });
  assert.equal(ring.percent, 100);
  assert.equal(ring.color, null);
  assert.equal(ring.ratio, 1);
  assert.deepEqual(usageRings(undefined), []);
});
