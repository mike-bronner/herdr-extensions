import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const element = `
const SLOTS = { image: "avatar_image", fallback: "avatar_fallback" };
const kindOf = (c) => typeof c === "function" && Array.isArray(c.__log) ? c.__log[0][0] : null;
const childable = (c) => ["string", "number", "boolean"].includes(typeof c) || (kindOf(c) !== null && !Object.values(SLOTS).includes(kindOf(c)));
const refuse = (c) => { throw new TypeError("child(value) expects an element, a string, or an entity, got " + (Array.isArray(c) ? "an array" : kindOf(c) ?? typeof c)); };
const make = (kind, arg) => {
  let id = null;
  const log = [[kind, arg]];
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then" || typeof k === "symbol") return undefined;
      if (k === "__log") return log;
      return (...args) => {
        if (k === "child" && !childable(args[0])) refuse(args[0]);
        if (Object.hasOwn(SLOTS, k) && kindOf(args[0]) !== SLOTS[k]) throw new TypeError(k + "(slot) expects a " + SLOTS[k] + ", got " + (kindOf(args[0]) ?? typeof args[0]));
        if (k === "children") { if (typeof args[0]?.[Symbol.iterator] !== "function") refuse(args[0]); args[0] = [...args[0]]; args[0].filter((c) => !childable(c)).forEach(refuse); }
        log.push([k, ...args.map((a) => (typeof a === "function" && a.__log) || a)]);
        if (k === "id") { id = args[0]; globalThis.ids.push(id); globalThis.logs.set(id, log); }
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && typeof args[0] === "string") globalThis.texts.push([id, args[0]]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (k === "on_key_down") globalThis.keys.set(id, args[0]);
        if (k === "on_hover") globalThis.hovers.set(id, args[0]);
        if (k === "on_mouse_down_out") globalThis.outs.set(id, args[0]);
        if (k === "on_window_mouse_move") globalThis.moves.set(id, args[0]);
        if (k === "accessibility_label") globalThis.labels.set(id, args[0]);
        if (k === "tooltip") globalThis.tips.set(id, args[0]);
        if (k === "on_size_change") globalThis.sizes.set(id, args[0]);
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
    const builder = (ops) => Object.fromEntries(["move_to", "line_to", "curve_to", "cubic_bezier_to", "arc_to", "add_polygon", "close", "dash_array"]
      .map((op) => [op, (...args) => builder([...ops, [op, ...args]])]).concat([["build", () => ({ ops })]]));
    export const PathBuilder = { stroke: (width) => builder([["stroke", width]]), fill: () => builder([["fill"]]) };`,
  "gpui-base": `${element} export const h_flex = () => make("h_flex"); export const v_flex = () => make("v_flex"); export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.scrolled.push(i) }) };
    export const Avatar = { new: () => make("avatar") }; export const AvatarImage = { new: (path) => make("avatar_image", path) }; export const AvatarFallback = { new: () => make("avatar_fallback") };`,
  "fs/promises": ["exists", "mkdir", "readFile", "unlink", "writeFile"].map((name) => `export const ${name} = (...a) => globalThis.host.fs.${name}(...a);`).join("\n"),
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "layout", "nextCommand", "openOverlay", "panes", "props", "run", "setAgentOrder", "setShared", "settings", "shared", "spaces", "theme", "updates", "window"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: GlassSidebar } = await import("../mods/glass-sidebar/main.js");
const { div } = await import("gpui-kit");
const { PALETTE, collapsed, countText, expand, gather, paneTitle, usageRings } = await import("../mods/glass-sidebar/model.js");
const { veil, arc, markSize, ringRadius, RING, initials, projectMark, reviewerFace } = await import("../mods/glass-sidebar/look.js");
const { Checkouts, RETRY, WAIT, repoName } = await import("../mods/glass-sidebar/repos.js");
const { EVERY, PULLS, headKey, pullOf, readPull } = await import("../mods/glass-sidebar/pulls.js");
const { AGE, AVATARS, LIMIT, RETRY: AGAIN } = await import("../mods/glass-sidebar/avatars.js");

const NOW = 1_800_000_000_000;
const pane = (pane, tab, extra = {}) => ({ pane, tab, terminal: `t-${pane}`, title: "", name: null, cwd: "/r/shop", branch: "main", status: null, program: { name: "zsh", key: "shell", shell: true, agent: false }, focused: false, ...extra });
const agent = (extra = {}) => ({ name: "Claude Code", key: "claude", shell: false, agent: true, icon: "icons/claude.svg", tint: true, ...extra });
const tree = (sidebar = {}) => ({ id: "root", type: "row", traffic_lights: [12, 16], children: [
  { id: "sidebar", type: "column", size: { px: 268 }, ...sidebar, children: [] },
  { id: "work", type: "column", children: [] },
] });
const RAIL = { size: { px: 76 } };
const SHOP = '[null,"/r/shop/.git"]', MAIN = '[null,"/r/shop"]', TREE = '[null,"/wt/shop/feature"]';
const checkouts = { "/r/shop": { repo: SHOP, name: "shop", id: MAIN, main: true, branch: "main" }, "/wt/shop/feature": { repo: SHOP, name: "shop", id: TREE, main: false, branch: "feature" } };
const NOT_GIT = { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" };
const gitAnswer = (args, hit) => {
  if (!hit) return NOT_GIT;
  if (args[0] === "symbolic-ref") return hit.head ? { code: 0, stdout: `${hit.head}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
  return { code: 0, stdout: args.includes("--show-toplevel") ? `${hit.top}\n` : `${hit.dir}\n${hit.common}\n`, stderr: "" };
};

const HOME = "/herdr-test-home";
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
let disk, downloads, faces, repos, looks, asks, prs, livePanes, liveSpaces, liveAgents, shownProps, shownLayout, shownWindow, commands, overlays, closed, store, writes, order;

beforeEach(() => {
  livePanes = [
    pane("p1", "a1", { status: "blocked", title: "✳ fix the login bug", program: agent() }),
    pane("p2", "b1", { title: "make test", cwd: "/wt/shop/feature", branch: "feature", program: { name: "make", key: "program", shell: false, agent: false } }),
    pane("p3", "a1", { status: "done", title: "write the docs", program: agent() }),
    pane("p4", "a1", { title: "~/w", focused: true }),
    pane("p5", "b1", { status: "idle", title: "review", cwd: "/wt/shop/feature", branch: "feature", program: agent() }),
    pane("p6", "b1", { title: "~/w", cwd: "/home/u", branch: null }),
    pane("p7", "b1", { status: "working", title: "port the parser", cwd: "/wt/shop/feature", branch: "feature", program: agent({ name: "Codex", key: "codex", icon: "icons/codex.svg" }) }),
  ];
  liveSpaces = [
    { id: "s1", name: "shop", active: true, machine: null, folder: "/r/shop", tabs: [{ id: "a1", active: true }] },
    { id: "s2", name: "blog", active: false, machine: null, folder: "/home/u", tabs: [{ id: "b1", active: true }] },
    { id: "s3", name: "notes", active: false, machine: null, folder: "/n", tabs: [] },
  ];
  repos = {
    "/r/shop": { top: "/r/shop", dir: "/r/shop/.git", common: "/r/shop/.git", head: "refs/heads/main" },
    "/wt/shop/feature": { top: "/wt/shop/feature", dir: "/r/shop/.git/worktrees/feature", common: "/r/shop/.git", head: "refs/heads/feature" },
  };
  looks = [];
  asks = [];
  prs = {};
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
  closed = [];
  shownWindow = { platform: "macos", titlebar: "none", fullscreen: false };
  store = new Map();
  writes = [];
  order = [];
  globalThis.scrolled = [];
  disk = new Map();
  downloads = [];
  faces = {};
  Date.now = () => NOW;
  globalThis.host = {
    agents: () => liveAgents,
    checking: () => false,
    layout: () => shownLayout,
    nextCommand: () => new Promise(() => {}),
    closeOverlay: (id) => closed.push(id),
    appHome: () => HOME,
    fs: {
      exists: async (path) => disk.has(path),
      mkdir: async () => {},
      readFile: async (path) => {
        if (!disk.has(path)) throw new Error(`ENOENT ${path}`);
        return disk.get(path);
      },
      unlink: async (path) => { disk.delete(path); },
      writeFile: async (path, bytes) => { disk.set(path, bytes); },
    },
    exec: async (command, args, options) => {
      if (command === "curl") {
        downloads.push([args, options]);
        const url = args.at(-1), login = /^https:\/\/github\.com\/([^/.?]+)\.png\?/.exec(url)?.[1];
        const bytes = Object.hasOwn(faces, login) ? faces[login] : PNG;
        if (bytes === null) return { code: 22, stdout: "", stderr: "curl: (22) The requested URL returned error: 404" };
        disk.set(args[args.indexOf("--output") + 1], new Uint8Array(bytes));
        return { code: 0, stdout: "", stderr: "" };
      }
      if (command === "gh") {
        asks.push([args, options]);
        const head = args.find((a) => a.startsWith("--head="))?.slice(7);
        return { code: 0, stdout: JSON.stringify(prs[head] ?? []), stderr: "" };
      }
      looks.push([command, args, options]);
      return gitAnswer(args, repos[options.cwd]);
    },
    openOverlay: (spec) => `overlay-${overlays.push(spec)}`,
    panes: () => livePanes,
    props: () => shownProps,
    run: (name, args) => commands.push([name, args]),
    setAgentOrder: (list) => order.push(list),
    setShared: (key, value) => { writes.push(key); store.set(key, value); },
    settings: () => ({ zoom: 1 }),
    shared: (key) => store.get(key),
    spaces: () => liveSpaces,
    theme: () => new Proxy({}, { get: (_t, k) => (k === "background" ? "#ffffff" : `#${String(k)}`) }),
    updates: () => ({ app: { ready: null, available: null, downloading: false }, mode: "auto" }),
    window: () => shownWindow,
  };
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function mount(part = "list", extra = {}) {
  shownProps = { part, ...extra };
  const focus = { on: false, is_focused() { return this.on; }, focus() { this.on = true; } };
  const view = new GlassSidebar();
  const timers = [];
  const cx = { focus_handle: () => focus, notify() {}, spawn: (task) => task(cx), timer: { every: (_ms, fn) => timers.push(fn) } };
  view.init(null, cx);
  await settle();
  const tick = async () => { timers.forEach((fn) => fn(cx)); await settle(); };
  return { view, focus, tick };
}

function draw(view) {
  Object.assign(globalThis, { ids: [], texts: [], clicks: new Map(), keys: new Map(), labels: new Map(), tips: new Map(), sizes: new Map(), tracked: [], logs: new Map(), hovers: new Map(), outs: new Map(), moves: new Map() });
  view.render();
}

const click = (id) => globalThis.clicks.get(id)(null, { stop_propagation() {} });
const press = (view, key) => {
  const handler = [...globalThis.keys.values()][0];
  handler({ key, modifiers: {} }, { stop_propagation() {}, notify() {} });
  draw(view);
};
const before = (a, b) => globalThis.ids.indexOf(a) < globalThis.ids.indexOf(b) && globalThis.ids.includes(a);
const logOf = (c) => (typeof c === "function" ? c.__log : c);
const holds = (log, id) => Array.isArray(log) && log.some(([k, ...a]) => (k === "id" && a[0] === id)
  || (k === "child" && holds(logOf(a[0]), id)) || (k === "children" && a[0].some((c) => holds(logOf(c), id))));
const drawnAt = (container, id) => globalThis.logs.get(container).find(([k]) => k === "children")[1].findIndex((el) => holds(el.__log, id));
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

test("the control row has four icon controls, each with its own accessible name: toggle, command palette, settings and computer", async () => {
  const { view } = await mount("top");
  draw(view);
  const controls = ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer"];
  for (const id of controls) assert.ok(globalThis.labels.get(id), id);
  assert.equal(new Set(controls.map((id) => globalThis.labels.get(id))).size, 4);
  assert.deepEqual(globalThis.texts.filter(([id]) => controls.includes(id)), []);
});

test("each control does its one job: collapse, the palette, settings, and the shipped machine menu", async () => {
  const { view } = await mount("top");
  draw(view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 76 }]]);
  commands = [];
  click("glass-sidebar-palette");
  click("glass-sidebar-settings");
  assert.deepEqual(commands.map(([name]) => name), ["app.palette", "app.settings"]);
  click("glass-sidebar-computer");
  assert.equal(overlays[0].mod, "sheet-side");
  assert.equal(overlays[0].props.menu, "machines");
});

test("the computer control names the shown space's machine", async () => {
  liveSpaces[0].machine = "studio";
  const { view } = await mount("top");
  draw(view);
  assert.match(globalThis.labels.get("glass-sidebar-computer"), /studio/);
});

test("the keyboard reaches every control: arrows move along the row, Enter runs it, Down and Escape leave", async () => {
  const { view, focus } = await mount("top");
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

test("collapse narrows the column to Herdr's rail width, which leaves room for the window buttons only on macOS, and never hides it", async () => {
  for (const [platform, px] of [["macos", 76], ["linux", 44], ["windows", 44]]) {
    shownWindow = { platform, titlebar: "none", fullscreen: false };
    commands = [];
    const { view } = await mount("top");
    draw(view);
    click("glass-sidebar-toggle");
    assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px }]], platform);
  }
});

test("while the sidebar is a rail, the control row above it draws nothing, so the window buttons have the row, and it changes no size", async () => {
  shownLayout = tree(RAIL);
  const { view, focus } = await mount("top");
  focus.focus();
  draw(view);
  draw(view);
  assert.deepEqual(globalThis.ids, []);
  assert.deepEqual(commands, []);
});

test("the sidebar counts as collapsed only while its shown column is narrower than an open one: a hidden or unsized column is not a rail", () => {
  assert.equal(collapsed(tree(RAIL)), true);
  assert.equal(collapsed(tree({ size: { px: 44 } })), true);
  assert.equal(collapsed(tree()), false);
  assert.equal(collapsed(tree({ size: { px: 160 } })), false);
  assert.equal(collapsed(tree({ ...RAIL, hidden: true })), false);
  assert.equal(collapsed(tree({ size: undefined })), false);
  assert.equal(collapsed({ id: "root", type: "row", children: [] }), false);
});

test("agent panes that are not idle sit in the inbox grouped as needs you, working and done, in that order", async () => {
  const { view } = await mount();
  draw(view);
  for (const [a, b] of [["inbox-blocked", "row-p1"], ["row-p1", "inbox-working"], ["inbox-working", "row-p7"], ["row-p7", "inbox-done"], ["inbox-done", "row-p3"], ["row-p3", "idle"]]) {
    assert.ok(before(a, b), `${a} before ${b}`);
  }
  assert.match(globalThis.labels.get("row-p1"), /fix the login bug/);
  assert.match(globalThis.labels.get("row-p1"), /shop/);
});

test("a plain terminal has no status, so it sits under its checkout's idle rows and never in the inbox", async () => {
  store.set("glass-sidebar.open", [TREE]);
  const { view } = await mount();
  draw(view);
  assert.ok(before("idle", `line-${TREE}`) && before(`line-${TREE}`, "row-p2"));
  assert.ok(before("row-p2", "row-p5"));
  const { rows, inbox } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents });
  const terminal = rows.find((r) => r.pane === "p2");
  assert.equal(terminal.status, "idle");
  assert.equal(terminal.kind, "shell");
  assert.ok(!inbox.some((g) => g.rows.includes(terminal)));
});

test("an inbox group with no panes is not shown", async () => {
  livePanes = livePanes.filter((p) => p.status !== "working");
  const { view } = await mount();
  draw(view);
  assert.ok(!globalThis.ids.includes("inbox-working"));
  assert.ok(globalThis.ids.includes("inbox-blocked"));
});

test("the idle list holds one card per repo, its main checkout's line first and then a line per worktree, and a card per space for panes outside a repo, all folded by default", async () => {
  livePanes.unshift(pane("p0", "b1", { cwd: "/wt/shop/feature", branch: "feature" }));
  const { view } = await mount();
  draw(view);
  const shown = ["idle", `card-${SHOP}`, `line-${MAIN}`, `line-${TREE}`, "line-s2", "line-s3"];
  shown.forEach((id, i) => assert.ok(i ? before(shown[i - 1], id) : globalThis.ids.includes(id), id));
  assert.equal(globalThis.ids.filter((id) => id?.startsWith("card-")).length, 1);
  for (const id of ["row-p0", "row-p2", "row-p4", "row-p5", "row-p6"]) assert.ok(!globalThis.ids.includes(id), id);
  const { cards } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents, checkoutOf: (p) => checkouts[p.cwd] ?? null });
  assert.deepEqual(cards.map((c) => [c.name, c.lines.map((l) => [l.id, l.main, l.branch, l.rows.length])]), [
    ["shop", [[MAIN, true, "main", 3], [TREE, false, "feature", 4]]],
    ["blog", [["s2", null, null, 1]]],
    ["notes", [["s3", null, null, 0]]],
  ]);
});

test("each checkout line counts its own idle panes, and says when it has none", async () => {
  const { view } = await mount();
  draw(view);
  const { cards } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents, checkoutOf: (p) => checkouts[p.cwd] ?? null });
  const [main, tree] = cards[0].lines;
  assert.deepEqual(tree.idle.map((r) => r.pane), ["p2", "p5"]);
  assert.equal(tree.count, countText(tree.idle, 3));
  assert.equal(main.count, countText(main.idle, 3));
  assert.equal(cards[2].lines[0].count, countText([], 0));
  for (const [id, line] of [[`line-${MAIN}`, main], [`line-${TREE}`, tree], ["line-s3", cards[2].lines[0]]]) {
    assert.ok(globalThis.labels.get(id).includes(line.count), id);
    assert.ok(globalThis.texts.some(([, text]) => text === line.count), id);
  }
});

test("a click on a checkout line with idle panes unfolds them under it, and a second click folds it again", async () => {
  const { view } = await mount();
  draw(view);
  click(`line-${TREE}`);
  draw(view);
  assert.ok(before(`line-${TREE}`, "row-p2") && before("row-p5", "line-s2"));
  assert.ok(!globalThis.ids.includes("row-p4"));
  click(`line-${TREE}`);
  draw(view);
  assert.ok(!globalThis.ids.includes("row-p2"));
});

test("the fold is shared state, so it survives a restart and the rail and the hover overlay show the same fold", async () => {
  const { view } = await mount();
  draw(view);
  click(`line-${TREE}`);
  assert.ok(writes.includes("glass-sidebar.open"));
  const again = (await mount()).view;
  draw(again);
  assert.ok(globalThis.ids.includes("row-p5"));
  shownLayout = tree(RAIL);
  draw((await mount()).view);
  assert.ok(globalThis.ids.includes("rail-row-p5"));
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(globalThis.ids.includes("row-p5"));
});

test("a saved fold that is not a list of ids leaves every checkout folded", async () => {
  for (const saved of [TREE, { [TREE]: true }, [7, null]]) {
    store.set("glass-sidebar.open", saved);
    const { view } = await mount();
    draw(view);
    assert.ok(!globalThis.ids.includes("row-p5"), JSON.stringify(saved));
  }
});

test("a line with no idle panes cannot unfold: a click shows the space it is in instead", async () => {
  livePanes = livePanes.filter((p) => p.pane !== "p4");
  const { view } = await mount();
  draw(view);
  click("line-s3");
  click(`line-${MAIN}`);
  assert.deepEqual(commands, [["space.select", { id: "s3" }], ["space.select", { id: "s1" }]]);
  assert.ok(!writes.includes("glass-sidebar.open"));
});

test("a click on an inbox row or an idle row shows that pane's space and tab and focuses the pane", async () => {
  store.set("glass-sidebar.open", [TREE, "s2"]);
  const { view } = await mount();
  draw(view);
  click("row-p2");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p2" }]]);
  commands = [];
  click("row-p6");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p6" }]]);
});

test("the keyboard walks the rows: Down moves, Right unfolds a checkout, Enter shows a pane, Up from the first row leaves", async () => {
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes("row-p1"));
  press(view, "up");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "up" }]);
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.ok(globalThis.tracked.includes(`line-${TREE}`));
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), [TREE]);
  press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
  assert.ok(globalThis.scrolled.length > 0);
});

test("each keyboard move in the list scrolls the row it lands on into view, by that row's place among the drawn headings, cards, lines and rows", async () => {
  store.set("glass-sidebar.open", [TREE]);
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  const down = walk(view, "glass-sidebar-rows", "down");
  assert.ok(down.includes("row-p5") && down.includes("line-s3"));
  assert.ok(drawnAt("glass-sidebar-rows", "row-p5") > drawnAt("glass-sidebar-rows", `card-${SHOP}`));
  const up = walk(view, "glass-sidebar-rows", "up");
  assert.equal(up.at(-1), "row-p1");
});

const kids = (log) => log.flatMap(([k, ...a]) => (k === "child" ? [logOf(a[0])] : k === "children" ? a[0].map(logOf) : [])).filter(Array.isArray);
const textsIn = (log) => [...log.flatMap(([k, ...a]) => (k === "child" && typeof a[0] === "string" ? [a[0]] : [])), ...kids(log).flatMap(textsIn)];
const svgsIn = (log) => [...log.filter(([k]) => k === "svg").map(([, path]) => path), ...kids(log).flatMap(svgsIn)];
const BRANCH = "mods/workspace-chrome/git-branch.svg";

test("an inbox row's second line names its repo with the repo's own mark, then a main marker or the branch glyph and the branch, and a pane outside a repo names its space with no branch", async () => {
  livePanes[5] = { ...livePanes[5], status: "blocked", program: agent() };
  const { view } = await mount();
  draw(view);
  const trail = (pane) => kids(globalThis.logs.get(`trail-${pane}`));
  const [main, worktree, outside] = ["p1", "p7", "p6"].map(trail);
  assert.deepEqual(textsIn(globalThis.logs.get("trail-p7")).slice(1), ["shop", "feature"]);
  assert.deepEqual(textsIn(globalThis.logs.get("trail-p1")).slice(1), ["shop", "main"]);
  assert.deepEqual(textsIn(globalThis.logs.get("trail-p6")).slice(1), ["blog"]);
  assert.deepEqual(svgsIn(globalThis.logs.get("trail-p7")), [BRANCH]);
  assert.deepEqual(svgsIn(globalThis.logs.get("trail-p1")), []);
  assert.equal(main.length, 4);
  assert.equal(worktree.length, 4);
  assert.equal(outside.length, 2);
  assert.equal(JSON.stringify(main[0]), JSON.stringify(worktree[0]));
  assert.notEqual(JSON.stringify(main[0]), JSON.stringify(outside[0]));
  assert.notEqual(JSON.stringify(main[2]), JSON.stringify(worktree[2]));
});

test("a checkout line whose panes report no branch shows the branch git names, or a detached state when git names none, and never the checkout's folder", async () => {
  livePanes = livePanes.map((p) => (p.cwd === "/wt/shop/feature" ? { ...p, branch: null, cwd: "/wt/shop/spare" } : p));
  repos["/wt/shop/spare"] = { top: "/wt/shop/spare", dir: "/r/shop/.git/worktrees/spare", common: "/r/shop/.git", head: "refs/heads/topic" };
  const id = `line-${JSON.stringify([null, "/wt/shop/spare"])}`;
  const { view } = await mount();
  draw(view);
  assert.equal(drawnTitle(id), "topic");
  assert.match(globalThis.labels.get(id), /topic/);
  assert.doesNotMatch(globalThis.labels.get(id), /spare/);
  repos["/wt/shop/spare"].head = null;
  const { view: detached } = await mount();
  draw(detached);
  const title = drawnTitle(id);
  assert.ok(title.length > 0);
  assert.ok(!["spare", "topic", "feature", "main"].includes(title), title);
  assert.ok(globalThis.labels.get(id).includes(title));
  assert.doesNotMatch(globalThis.labels.get(id), /spare|topic/);
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (options.cwd !== "/wt/shop/spare" || args[0] !== "symbolic-ref") return real(command, args, options);
    looks.push([command, args, options]);
    return { code: 0, stdout: "", stderr: "" };
  };
  const { view: empty } = await mount();
  draw(empty);
  assert.equal(drawnTitle(id), title);
  assert.ok(globalThis.labels.get(id).includes(title));
  assert.doesNotMatch(globalThis.labels.get(id), /spare|topic/);
});

test("a repo's mark takes the colour of the space holding its main checkout, so a worktree in another space shows the same mark", async () => {
  liveSpaces.reverse();
  const { cards } = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents, checkoutOf: (p) => checkouts[p.cwd] ?? null });
  const shop = cards.find((c) => c.key === SHOP);
  assert.equal(shop.space, "s1");
  assert.deepEqual(shop.lines.map((l) => l.id), [MAIN, TREE]);
  delete checkouts["/r/shop"];
  try {
    const only = gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents, checkoutOf: (p) => checkouts[p.cwd] ?? null }).cards.find((c) => c.key === SHOP);
    assert.equal(only.space, "s2");
  } finally {
    checkouts["/r/shop"] = { repo: SHOP, name: "shop", id: MAIN, main: true, branch: "main" };
  }
});

test("spoken labels name the repo and the worktree's branch, or the main checkout's branch alone, or only the space outside a repo, and the rail card names both branches", async () => {
  livePanes[5] = { ...livePanes[5], status: "blocked", program: agent() };
  livePanes = livePanes.map((p) => (p.cwd === "/r/shop" ? { ...p, branch: "trunk" } : p));
  repos["/r/shop"].head = "refs/heads/trunk";
  store.set("glass-sidebar.open", [TREE]);
  const { view } = await mount();
  draw(view);
  const label = (id) => globalThis.labels.get(id);
  for (const id of ["row-p7", "row-p5", `line-${TREE}`]) {
    assert.match(label(id), /shop/, id);
    assert.match(label(id), /feature/, id);
  }
  for (const id of ["row-p1", `line-${MAIN}`]) {
    assert.match(label(id), /shop/, id);
    assert.doesNotMatch(label(id), /feature/, id);
  }
  assert.match(label("row-p6"), /blog/);
  assert.doesNotMatch(label("row-p6"), /shop|feature/);
  const open = label("row-p7");
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(label("rail-row-p7"), open);
  assert.match(label(`rail-card-${SHOP}`), /trunk/);
  assert.match(label(`rail-card-${SHOP}`), /feature/);
});

test("a pane in the main checkout and one in a worktree of the same repo, alike in all else, get different spoken labels, and so do their lines", async () => {
  repos["/wt/shop/feature"].head = "refs/heads/main";
  livePanes = [
    pane("p1", "a1", { status: "blocked", title: "same", program: agent() }),
    pane("p2", "b1", { status: "blocked", title: "same", cwd: "/wt/shop/feature", program: agent() }),
  ];
  const { view } = await mount();
  draw(view);
  const label = (id) => globalThis.labels.get(id);
  assert.notEqual(label("row-p1"), label("row-p2"));
  assert.notEqual(label(`line-${MAIN}`), label(`line-${TREE}`));
});

test("in the rail each inbox tile carries its repo's mark, with the branch glyph only in a worktree, and a pane outside a repo its space's mark", async () => {
  livePanes[5] = { ...livePanes[5], status: "blocked", program: agent() };
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  const badge = (pane) => globalThis.logs.get(`rail-repo-${pane}`);
  assert.deepEqual(svgsIn(badge("p7")), [BRANCH]);
  assert.deepEqual(svgsIn(badge("p1")), []);
  assert.deepEqual(svgsIn(badge("p6")), []);
  assert.equal(JSON.stringify(kids(badge("p1"))[0]), JSON.stringify(kids(badge("p7"))[0]));
  assert.notEqual(JSON.stringify(kids(badge("p1"))[0]), JSON.stringify(kids(badge("p6"))[0]));
  assert.deepEqual(textsIn(badge("p7")), ["S"]);
  assert.deepEqual(textsIn(badge("p6")), ["B"]);
});

test("in the rail each card shows one bar per checkout, and a checkout with a pane in the inbox draws its bar apart from an idle one", async () => {
  const all = livePanes;
  livePanes = all.filter((p) => p.pane !== "p7");
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => id?.startsWith("rail-bar-")), [`rail-bar-${MAIN}`, `rail-bar-${TREE}`, "rail-bar-s2", "rail-bar-s3"]);
  const look = (id) => JSON.stringify(globalThis.logs.get(id).filter(([k]) => k !== "id"));
  assert.notEqual(look(`rail-bar-${MAIN}`), look(`rail-bar-${TREE}`));
  livePanes = all;
  draw(view);
  assert.equal(look(`rail-bar-${MAIN}`), look(`rail-bar-${TREE}`));
});

test("each place is asked of git once, on its own machine, three reads per place each with a time limit shorter than Herdr's default, and a mod pane asks where its space's first terminal is", async () => {
  liveSpaces[1].machine = "studio";
  livePanes.push({ pane: "m1", tab: "a1", terminal: null, mod: "files", title: "files", name: null, focused: false });
  livePanes.push({ pane: "m2", tab: "c1", terminal: null, mod: "files", title: "files", name: null, focused: false });
  liveSpaces[2].tabs = [{ id: "c1", active: true }];
  const { view, tick } = await mount();
  const asked = looks.map(([command, args, { cwd, on }]) => [command, args.at(-1), cwd, on]);
  assert.deepEqual(asked.filter(([, flag]) => flag === "--show-toplevel").map(([, , cwd, on]) => [cwd, on]).sort(), [
    ["/home/u", "studio"], ["/n", null], ["/r/shop", null], ["/wt/shop/feature", "studio"],
  ]);
  assert.equal(asked.length, 12);
  for (const cwd of ["/home/u", "/n", "/r/shop", "/wt/shop/feature"]) {
    assert.deepEqual(asked.filter((a) => a[2] === cwd).map(([, flag]) => flag).sort(), ["--git-common-dir", "--show-toplevel", "HEAD"], cwd);
  }
  assert.ok(asked.every(([command]) => command === "git"));
  assert.ok(WAIT > 0 && WAIT < 30000);
  assert.ok(looks.every(([, , options]) => options.timeout === WAIT));
  await tick();
  assert.equal(looks.length, 12);
  draw(view);
  assert.ok(globalThis.ids.includes(`line-${JSON.stringify(["studio", "/wt/shop/feature"])}`));
  assert.ok(globalThis.ids.includes(`card-${JSON.stringify(["studio", "/r/shop/.git"])}`));
});

for (const [which, fails] of [
  ["every git read", () => true],
  ["only the read of the branch", (args) => args[0] === "symbolic-ref"],
]) test(`until git answers, and while ${which} cannot reach it, a pane shows under its space with no repo, and a failed look is tried again only after a minute while git's own no is kept`, async () => {
  let fail = true;
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (options.cwd === "/r/shop" && fail && fails(args)) {
      looks.push([command, args, options]);
      throw new Error("the machine is away");
    }
    return real(command, args, options);
  };
  const { view, tick } = await mount();
  draw(view);
  assert.ok(globalThis.ids.includes("line-s1"));
  assert.ok(!globalThis.ids.includes(`line-${MAIN}`));
  const asked = () => looks.filter(([, args]) => args.includes("--show-toplevel")).map(([, , { cwd }]) => cwd);
  assert.deepEqual(asked().sort(), ["/home/u", "/r/shop", "/wt/shop/feature"]);
  fail = false;
  Date.now = () => NOW + RETRY - 1;
  await tick();
  assert.equal(asked().length, 3);
  Date.now = () => NOW + RETRY;
  await tick();
  assert.deepEqual(asked().slice(3), ["/r/shop"]);
  draw(view);
  assert.ok(globalThis.ids.includes(`line-${MAIN}`));
  Date.now = () => NOW + 10 * RETRY;
  await tick();
  assert.deepEqual(asked().slice(4), []);
});

const DUBIOUS = { code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository at '/r/shop'" };
const BROKEN_HEAD = { code: 1, stdout: "", stderr: "error: unable to read HEAD" };
for (const [which, fails, answer] of [
  ["every git read", () => true, DUBIOUS],
  ["only the read of the git folders", (args) => args.includes("--git-common-dir"), DUBIOUS],
  ["only the read of the branch", (args) => args[0] === "symbolic-ref", DUBIOUS],
  ["only the read of the branch, with exit 1,", (args) => args[0] === "symbolic-ref", BROKEN_HEAD],
]) {
  test(`when ${which} exits non-zero with an error other than not a git repository, the pane shows outside a repo and its place is asked again only after a minute`, async () => {
    let fail = true;
    const real = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => {
      if (options.cwd !== "/r/shop" || !fail || !fails(args)) return real(command, args, options);
      looks.push([command, args, options]);
      return answer;
    };
    const { view, tick } = await mount();
    draw(view);
    assert.ok(globalThis.ids.includes("line-s1"));
    assert.ok(!globalThis.ids.includes(`line-${MAIN}`));
    const asked = () => looks.filter(([, args, { cwd }]) => cwd === "/r/shop" && args.includes("--show-toplevel")).length;
    assert.equal(asked(), 1);
    fail = false;
    Date.now = () => NOW + RETRY - 1;
    await tick();
    assert.equal(asked(), 1);
    Date.now = () => NOW + RETRY;
    await tick();
    assert.equal(asked(), 2);
    draw(view);
    assert.ok(globalThis.ids.includes(`line-${MAIN}`));
  });
}

test("a checkout is a worktree exactly when its git folder is not the repo's common git folder, so a submodule and a separate git folder are main checkouts", async () => {
  Object.assign(repos, {
    "/s/sub": { top: "/s/sub", dir: "/s/.git/modules/sub", common: "/s/.git/modules/sub", head: "refs/heads/main" },
    "/r/apart": { top: "/r/apart", dir: "/g/apart.git", common: "/g/apart.git", head: "refs/heads/main" },
    "/wt/apart/x": { top: "/wt/apart/x", dir: "/g/apart.git/worktrees/x", common: "/g/apart.git", head: "refs/heads/x" },
    "/wt/sub/y": { top: "/wt/sub/y", dir: "/s/.git/modules/sub/worktrees/y", common: "/s/.git/modules/sub", head: "refs/heads/y" },
  });
  const git = new Checkouts();
  const kind = async (cwd) => {
    await git.look({ machine: null, cwd, key: cwd });
    return git.at(cwd).main;
  };
  assert.equal(await kind("/s/sub"), true);
  assert.equal(await kind("/r/apart"), true);
  assert.equal(await kind("/r/shop"), true);
  assert.equal(await kind("/wt/apart/x"), false);
  assert.equal(await kind("/wt/sub/y"), false);
  assert.equal(await kind("/wt/shop/feature"), false);
  assert.equal(git.at("/s/sub").name, "sub");
});

const hold = () => {
  const held = new Map();
  const real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => {
    if (command !== "git" || !held.has(options.cwd)) return real(command, args, options);
    looks.push([command, args, options]);
    return new Promise((resolve) => held.get(options.cwd).push(() => resolve(gitAnswer(args, repos[options.cwd]))));
  };
  return {
    wait: (cwd) => held.set(cwd, []),
    release: (cwd) => { held.get(cwd).forEach((go) => go()); held.delete(cwd); },
    waiting: () => [...held.values()].reduce((n, list) => n + list.length, 0),
  };
};
const askedAt = (cwd) => looks.filter(([, args, options]) => options.cwd === cwd && args.includes("--show-toplevel")).length;

test("while git has not answered for one place, a folder opened since still resolves, and the waiting place is not asked again", async () => {
  const git = hold();
  git.wait("/r/shop");
  const { view, tick } = await mount();
  repos["/wt/shop/new"] = { top: "/wt/shop/new", dir: "/r/shop/.git/worktrees/new", common: "/r/shop/.git", head: "refs/heads/new" };
  livePanes.push(pane("p8", "b1", { cwd: "/wt/shop/new", branch: "new" }));
  await tick();
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes(`line-${JSON.stringify([null, "/wt/shop/new"])}`));
  assert.ok(globalThis.ids.includes("line-s1"));
  assert.equal(askedAt("/r/shop"), 1);
  assert.equal(git.waiting(), 3);
  git.release("/r/shop");
  await settle();
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes(`line-${MAIN}`));
  assert.equal(askedAt("/r/shop"), 1);
});

test("git is asked about at most six places at once, and a place that answers frees its slot for the next one", async () => {
  const folders = Array.from({ length: 8 }, (_, i) => `/f/${i}`);
  livePanes = folders.map((cwd, i) => pane(`f${i}`, "a1", { cwd, status: "idle" }));
  const git = hold();
  folders.forEach(git.wait);
  const { tick } = await mount();
  const asking = () => folders.filter((cwd) => askedAt(cwd) > 0);
  assert.equal(asking().length, 6);
  assert.equal(git.waiting(), 18);
  await tick();
  assert.equal(asking().length, 6);
  git.release(asking()[0]);
  await settle();
  await tick();
  assert.equal(asking().length, 7);
  assert.equal(git.waiting(), 18);
  assert.ok(folders.every((cwd) => askedAt(cwd) <= 1));
});

test("a place due to be asked again waits while six places are held, and is asked once a held place frees its slot", async () => {
  const folders = Array.from({ length: 6 }, (_, i) => `/f/${i}`);
  livePanes = [pane("f6", "a1", { cwd: "/f/6", status: "idle" })];
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (options.cwd !== "/f/6") return real(command, args, options);
    looks.push([command, args, options]);
    return DUBIOUS;
  };
  const git = hold();
  folders.forEach(git.wait);
  const { tick } = await mount();
  assert.equal(askedAt("/f/6"), 1);
  livePanes = [...livePanes, ...folders.map((cwd, i) => pane(`f${i}`, "a1", { cwd, status: "idle" }))];
  await tick();
  assert.ok(folders.every((cwd) => askedAt(cwd) === 1));
  assert.equal(git.waiting(), 18);
  Date.now = () => NOW + RETRY;
  await tick();
  assert.equal(askedAt("/f/6"), 1);
  git.release("/f/0");
  await settle();
  await tick();
  assert.equal(askedAt("/f/6"), 2);
  assert.ok(folders.every((cwd) => askedAt(cwd) === 1));
});

test("git output that does not name a checkout leaves the pane outside a repo", async () => {
  globalThis.host.exec = async () => ({ code: 0, stdout: "\n", stderr: "" });
  const { view } = await mount();
  draw(view);
  assert.ok(globalThis.ids.includes("line-s1"));
  assert.ok(!globalThis.ids.some((id) => id?.startsWith("card-")));
});

test("a place no pane is in any more is forgotten, so a pane that comes back there is asked again", async () => {
  const { tick } = await mount();
  const asked = () => looks.filter(([, args]) => args.includes("--show-toplevel")).map(([, , { cwd }]) => cwd);
  const saved = livePanes;
  livePanes = livePanes.filter((p) => p.cwd !== "/home/u");
  await tick();
  livePanes = saved;
  await tick();
  assert.deepEqual(asked().filter((cwd) => cwd === "/home/u").length, 2);
});

test("a repo is named after the folder that holds its git folder, a bare repo after itself, and a hidden bare repo after its parent", () => {
  assert.equal(repoName("/r/shop/.git"), "shop");
  assert.equal(repoName("/r/shop.git"), "shop");
  assert.equal(repoName("/r/shop/.bare"), "shop");
  assert.equal(repoName("/r/plain"), "plain");
});

const open = (number, extra = {}) => ({ number, isDraft: false, headRefName: "feature", isCrossRepository: false, author: { login: "mike" }, reviewRequests: [], latestReviews: [], ...extra });
const review = (login, state) => ({ author: { login }, state });
const FOUR = { latestReviews: [review("ada", "APPROVED"), review("bob", "CHANGES_REQUESTED"), review("cy", "COMMENTED")], reviewRequests: [{ __typename: "User", login: "dee" }] };
const FEATURE_PR = headKey(SHOP, "feature");
const without = (log, ...keys) => JSON.stringify(log.filter(([k]) => !["id", ...keys].includes(k)));
const marks = (id) => globalThis.ids.filter((one) => one?.startsWith(`${id}-pr`) || one?.startsWith(`${id}-face-`));

test("a checkout whose branch has an open pull request shows a pill with only its number on its inbox trail and its idle card line, and a checkout with none shows no pill", async () => {
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const id of ["trail-p7-pr", `line-${TREE}-pr`]) {
    const text = textsIn(globalThis.logs.get(id)).join("");
    assert.match(text, /412/, id);
    assert.doesNotMatch(text, /\p{L}/u, id);
  }
  assert.deepEqual(marks("trail-p1"), []);
  assert.deepEqual(marks("trail-p6"), []);
  assert.deepEqual(marks(`line-${MAIN}`), []);
  assert.ok(!globalThis.ids.includes("trail-p7-faces"));
});

test("a draft pull request's pill is drawn apart from a ready one's, and its tooltip and spoken label say which with the number", async () => {
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const ready = without(globalThis.logs.get("trail-p7-pr"), "tooltip", "accessibility_label");
  const readyLabel = globalThis.labels.get("trail-p7-pr");
  prs.feature = [open(412, { isDraft: true })];
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  for (const id of ["trail-p7-pr", `line-${TREE}-pr`]) {
    assert.notEqual(without(globalThis.logs.get(id), "tooltip", "accessibility_label"), ready, id);
    assert.match(globalThis.labels.get(id), /412/, id);
    assert.notEqual(globalThis.labels.get(id), readyLabel, id);
    assert.equal(globalThis.tips.get(id), globalThis.labels.get(id), id);
  }
  assert.match(readyLabel, /412/);
  assert.equal(globalThis.tips.get("trail-p7-pr"), globalThis.labels.get("trail-p7-pr"));
});

test("each reviewer shows as a face whose badge tells approved, changes requested, commented and waiting apart, with a tooltip and spoken label naming the reviewer and the state", async () => {
  prs.feature = [open(412, FOUR)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const line of ["trail-p7", `line-${TREE}`]) {
    const faces = [0, 1, 2, 3].map((i) => `${line}-face-${i}`);
    assert.deepEqual(globalThis.ids.filter((id) => id?.startsWith(`${line}-face-`) && !id.endsWith("-badge")), faces);
    assert.equal(new Set(faces.map((id) => without(globalThis.logs.get(`${id}-badge`)))).size, 4, line);
    faces.forEach((id, i) => {
      const name = ["ada", "bob", "cy", "dee"][i];
      assert.match(globalThis.labels.get(id), new RegExp(name), id);
      assert.equal(globalThis.tips.get(id), globalThis.labels.get(id), id);
    });
    assert.equal(new Set(faces.map((id, i) => globalThis.labels.get(id).replace(["ada", "bob", "cy", "dee"][i], ""))).size, 4, line);
  }
});

test("a face shows the reviewer's initials, from the words or the capitals of the login", () => {
  assert.equal(initials("CallumInsight"), "CI");
  assert.equal(initials("rick-dubiel"), "RD");
  assert.equal(initials("claude"), "C");
  assert.equal(initials("copilot-pull-request-reviewer"), "CP");
});

test("a reviewer asked again after reviewing waits, the author's own reviews, dismissed and pending reviews show no face, and a team asked to review shows by its name", () => {
  const pr = readPull(JSON.stringify([open(7, {
    author: { login: "mike" },
    latestReviews: [review("mike", "COMMENTED"), review("ada", "APPROVED"), review("bob", "DISMISSED"), review("cy", "PENDING"), review("dee", "CHANGES_REQUESTED")],
    reviewRequests: [{ __typename: "User", login: "dee" }, { __typename: "Team", name: "Core team", slug: "core" }],
  })]), "feature");
  assert.deepEqual(pr.reviewers, [{ name: "ada", state: "approved" }, { name: "dee", state: "waiting" }, { name: "Core team", state: "waiting", team: true }]);
  assert.deepEqual(pullOf({ [FEATURE_PR]: pr }, SHOP, "feature").reviewers, pr.reviewers);
});

test("only an open pull request from this repo whose head is the branch counts, and one gh cannot describe fully counts as none", () => {
  const one = (list) => readPull(JSON.stringify(list), "feature");
  assert.equal(one([open(1, { headRefName: "other" })]), null);
  assert.equal(one([open(1, { isCrossRepository: true })]), null);
  assert.equal(one([open(1, { isCrossRepository: true }), open(2)]).number, 2);
  assert.equal(one([open("1")]), null);
  assert.equal(one([open(0)]), null);
  assert.equal(one([open(1, { isDraft: "yes" })]), null);
  assert.equal(one([]), null);
  assert.throws(() => readPull("{}", "feature"));
  assert.throws(() => readPull("not json", "feature"));
});

test("gh is asked only to list open pull requests, once per repo and branch on the branch's own machine, and again only after the refresh interval while the window shows", async () => {
  liveSpaces[1].machine = "studio";
  const { tick } = await mount();
  await tick();
  assert.ok(asks.every(([args]) => args[0] === "pr" && args[1] === "list" && args.includes("--state") && args[args.indexOf("--state") + 1] === "open"));
  assert.deepEqual(asks.map(([args, { cwd, on }]) => [args.find((a) => a.startsWith("--head=")), cwd, on]).sort(), [
    ["--head=feature", "/wt/shop/feature", "studio"], ["--head=main", "/r/shop", null],
  ]);
  Date.now = () => NOW + EVERY - 1;
  await tick();
  assert.equal(asks.length, 2);
  Date.now = () => NOW + EVERY;
  await tick();
  assert.equal(asks.length, 4);
  shownWindow = { ...shownWindow, visible: false };
  Date.now = () => NOW + 3 * EVERY;
  await tick();
  assert.equal(asks.length, 4);
  shownWindow = { ...shownWindow, visible: true };
  await tick();
  assert.equal(asks.length, 6);
});

test("a gh call that has not answered never holds back drawing, and no second call starts while it waits", async () => {
  globalThis.host.exec = ((real) => async (command, args, options) => {
    if (command !== "gh") return real(command, args, options);
    asks.push([args, options]);
    return new Promise(() => {});
  })(globalThis.host.exec);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes("row-p7"));
  assert.ok(globalThis.ids.includes(`line-${TREE}`));
  assert.deepEqual(marks("trail-p7"), []);
  const asked = asks.length;
  assert.ok(asked >= 1);
  Date.now = () => NOW + 2 * EVERY;
  await tick();
  assert.equal(asks.length, asked);
});

test("a gh call that has not answered for one branch holds back no other branch's pull request, and only that branch waits", async () => {
  prs.main = [open(7, { headRefName: "main" })];
  prs.feature = [open(412)];
  globalThis.host.exec = ((real) => async (command, args, options) => {
    if (command !== "gh" || !args.includes("--head=main")) return real(command, args, options);
    asks.push([args, options]);
    return new Promise(() => {});
  })(globalThis.host.exec);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes("trail-p7-pr"));
  assert.ok(globalThis.ids.includes(`line-${TREE}-pr`));
  assert.ok(Object.hasOwn(store.get(PULLS), FEATURE_PR));
  assert.ok(!Object.hasOwn(store.get(PULLS), headKey(SHOP, "main")));
  Date.now = () => NOW + EVERY;
  await tick();
  const heads = asks.map(([args]) => args.find((a) => a.startsWith("--head=")));
  assert.deepEqual(heads.filter((h) => h === "--head=main"), ["--head=main"]);
  assert.deepEqual(heads.filter((h) => h === "--head=feature"), ["--head=feature", "--head=feature"]);
});

test("gh is asked for exactly the fields a pull request is read from, and every gh call carries a finite time limit", async () => {
  prs.feature = [open(412, FOUR)];
  const { tick } = await mount();
  await tick();
  assert.ok(asks.length >= 2);
  const lists = new Set(asks.map(([args]) => args[args.indexOf("--json") + 1]));
  assert.equal(lists.size, 1);
  for (const [, options] of asks) assert.ok(Number.isFinite(options.timeout) && options.timeout > 0, String(options.timeout));
  const read = new Set(), parse = JSON.parse, text = JSON.stringify([open(412, FOUR)]);
  JSON.parse = (t) => parse(t).map((pr) => new Proxy(pr, { get: (o, k) => { if (typeof k === "string") read.add(k); return o[k]; } }));
  let pr;
  try {
    pr = readPull(text, "feature");
  } finally {
    JSON.parse = parse;
  }
  assert.equal(pr.reviewers.length, 4);
  assert.deepEqual(new Set([...lists][0].split(",")), read);
});

test("the control row never asks gh and never writes the shared pull requests, while the list in the same state does both", async () => {
  prs.feature = [open(412)];
  const top = await mount("top");
  await top.tick();
  Date.now = () => NOW + EVERY;
  await top.tick();
  assert.deepEqual(asks, []);
  assert.ok(!writes.includes(PULLS));
  const list = await mount("list");
  await list.tick();
  assert.ok(asks.length > 0);
  assert.ok(writes.includes(PULLS));
});

test("a checkout line shows the pull request of the branch it names, never one of another branch a pane in it reports", () => {
  const c = checkouts["/wt/shop/feature"], spaces = [{ id: "s1", name: "shop", tabs: [{ id: "a1" }] }];
  const pulls = { old: { number: 9, draft: false, reviewers: [] } };
  const lineOf = (ps) => gather({ panes: ps, spaces, agents: [], checkoutOf: () => c, pullOf: (repo, branch) => (repo === SHOP ? pulls[branch] ?? null : null) }).cards[0].lines[0];
  const two = [pane("p1", "a1", { cwd: "/wt/shop/feature", branch: "feature" }), pane("p2", "a1", { cwd: "/wt/shop/feature", branch: "old" })];
  let line = lineOf(two);
  assert.equal(line.branch, "feature");
  assert.equal(line.pr, null);
  assert.equal(line.rows[1].pr.number, 9);
  pulls.feature = { number: 412, draft: false, reviewers: [] };
  line = lineOf(two);
  assert.equal(line.pr.number, 412);
  line = lineOf(two.map((p) => ({ ...p, branch: null })));
  assert.equal(line.branch, "feature");
  assert.equal(line.pr.number, 412);
});

for (const [why, answer] of [
  ["gh is missing or the machine is away", async () => { throw new Error("spawn gh ENOENT"); }],
  ["gh is signed out or the folder has no GitHub remote", async () => ({ code: 1, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login" })],
  ["gh answers with something that is not a list", async () => ({ code: 0, stdout: "<html>", stderr: "" })],
]) {
  test(`when ${why}, the sidebar shows no pill, no face and no error, and a pill shown before goes away`, async () => {
    prs.feature = [open(412, FOUR)];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.ok(globalThis.ids.includes("trail-p7-pr"));
    globalThis.host.exec = ((real) => async (command, args, options) => command === "gh" ? answer() : real(command, args, options))(globalThis.host.exec);
    Date.now = () => NOW + EVERY;
    await tick();
    draw(view);
    assert.deepEqual(marks("trail-p7"), []);
    assert.deepEqual(marks(`line-${TREE}`), []);
    assert.ok(!globalThis.texts.some(([, text]) => /gh|auth|ENOENT|html/i.test(text)));
    assert.doesNotMatch(globalThis.labels.get("row-p7"), /412/);
  });
}

test("a branch no pane is on any more is forgotten, so its pull request leaves shared state", async () => {
  prs.feature = [open(412)];
  const { tick } = await mount();
  await tick();
  assert.ok(Object.hasOwn(store.get(PULLS), FEATURE_PR));
  livePanes = livePanes.filter((p) => p.branch !== "feature");
  await tick();
  assert.deepEqual(store.get(PULLS), {});
});

test("the hover overlay asks gh nothing and shows the pull requests the open sidebar shares", async () => {
  store.set(PULLS, { [FEATURE_PR]: { number: 412, draft: false, reviewers: [{ name: "ada", state: "approved" }] } });
  shownLayout = tree(RAIL);
  const { view, tick } = await mount("peek");
  await tick();
  draw(view);
  assert.deepEqual(asks, []);
  assert.ok(globalThis.ids.includes("trail-p7-pr"));
  assert.ok(globalThis.ids.includes("trail-p7-face-0"));
});

test("a shared pull request entry that is not one the sidebar wrote shows nothing, and a reviewer in an unknown state shows no face", async () => {
  shownLayout = tree(RAIL);
  const draw412 = async (entry) => {
    store.set(PULLS, { [FEATURE_PR]: entry });
    const { view } = await mount("peek");
    draw(view);
  };
  for (const entry of [{ number: "412", draft: false }, { number: 412 }, { number: -1, draft: true }, null, "412"]) {
    await draw412(entry);
    assert.ok(globalThis.ids.includes("trail-p7"), JSON.stringify(entry));
    assert.deepEqual(marks("trail-p7"), [], JSON.stringify(entry));
  }
  await draw412({ number: 412, draft: false, reviewers: [{ name: "ada", state: "approved" }, { name: "bob", state: "merged" }, { name: 3, state: "approved" }, null] });
  assert.deepEqual(marks("trail-p7"), ["trail-p7-pr", "trail-p7-face-0", "trail-p7-face-0-badge"]);
  assert.equal(pullOf("nope", SHOP, "feature"), null);
});

const FOLDER = `${HOME}/mods/glass-sidebar/.avatars`;
const picture = (id) => globalThis.logs.get(id).find(([k]) => k === "image")?.[1][0][1] ?? null;
const letters = (id) => globalThis.logs.get(id).find(([k]) => k === "fallback")?.[1].find(([k]) => k === "child")?.[1];
const fetched = () => downloads.map(([args]) => /github\.com\/(.+)\.png/.exec(args.at(-1))[1]);
const holdDownloads = () => {
  const held = [];
  globalThis.host.exec = ((real) => (command, args, options) => command === "curl"
    ? new Promise((resolve) => held.push(() => resolve(real(command, args, options))))
    : real(command, args, options))(globalThis.host.exec);
  return held;
};
const partly = (outcome) => {
  globalThis.host.exec = ((real) => async (command, args, options) => {
    if (command !== "curl") return real(command, args, options);
    downloads.push([args, options]);
    disk.set(args[args.indexOf("--output") + 1], new Uint8Array(PNG.slice(0, 6)));
    return outcome();
  })(globalThis.host.exec);
};
const BODIES = {
  jpg: [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3],
  gif: [...Buffer.from("GIF89a"), 1, 2, 3],
  webp: [...Buffer.from("RIFF\x10\x00\x00\x00WEBPVP8 ", "latin1"), 1, 2, 3],
};

test("a reviewer's face shows initials while the avatar downloads, then the cached avatar, and the hover overlay shows it without downloading", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
  const held = holdDownloads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  assert.equal(held.length, 1);
  draw(view);
  assert.ok(globalThis.ids.includes("row-p7"));
  assert.equal(picture("trail-p7-face-0"), null);
  assert.equal(letters("trail-p7-face-0"), "A");
  held[0]();
  await settle();
  draw(view);
  assert.equal(picture("trail-p7-face-0"), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(picture(`line-${TREE}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(letters("trail-p7-face-0"), "A");
  assert.match(globalThis.labels.get("trail-p7-face-0"), /ada/);
  assert.equal(globalThis.tips.get("trail-p7-face-0"), globalThis.labels.get("trail-p7-face-0"));
  assert.ok(globalThis.ids.includes("trail-p7-face-0-badge"));
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.png`]);
  assert.deepEqual([...disk.get(`${FOLDER}/ada.png`)], PNG);
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  await peek.tick();
  draw(peek.view);
  assert.equal(picture("trail-p7-face-0"), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(downloads.length, 1);
});

test("only a few avatars download at once, a login waiting for its download is not asked again, and the next starts when one ends", async () => {
  prs.feature = [open(412, FOUR)];
  const held = holdDownloads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  await tick();
  assert.ok(LIMIT >= 1 && LIMIT < 4);
  assert.equal(held.length, LIMIT);
  draw(view);
  assert.ok(globalThis.ids.includes("trail-p7-face-3"));
  held[0]();
  await settle();
  await tick();
  assert.equal(held.length, LIMIT + 1);
  assert.equal(new Set(fetched()).size, fetched().length);
  held.slice(1).forEach((go) => go());
  await settle();
  await tick();
  held.slice(LIMIT + 1).forEach((go) => go());
  await settle();
  assert.deepEqual(fetched().sort(), ["ada", "bob", "cy", "dee"]);
});

test("a cached avatar is downloaded again only after days, and a new sidebar copy keeps the cache the old one shared", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
  assert.ok(AGE >= 86400000);
  const first = await mount();
  await first.tick();
  await first.tick();
  assert.deepEqual(fetched(), ["ada"]);
  Date.now = () => NOW + AGE - 1;
  await first.tick();
  const second = await mount();
  await second.tick();
  await second.tick();
  draw(second.view);
  assert.equal(picture("trail-p7-face-0"), "mods/glass-sidebar/.avatars/ada.png");
  assert.deepEqual(fetched(), ["ada"]);
  Date.now = () => NOW + AGE;
  await second.tick();
  assert.deepEqual(fetched(), ["ada", "ada"]);
});

for (const [why, fail] of [
  ["GitHub has no avatar for the login", () => { faces.ada = null; }],
  ["curl cannot run", () => { globalThis.host.exec = ((real) => async (command, args, options) => { if (command === "curl") { downloads.push([args, options]); throw new Error("spawn curl ENOENT"); } return real(command, args, options); })(globalThis.host.exec); }],
  ["the download is not a picture", () => { faces.ada = [...Buffer.from("<html>sign in</html>")]; }],
  ["the download starts with RIFF but is not WebP", () => { faces.ada = [...Buffer.from("RIFF\x10\x00\x00\x00WAVEfmt ", "latin1")]; }],
  ["the download is an svg", () => { faces.ada = [...Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]; }],
  ["the download is empty", () => { faces.ada = []; }],
  ["curl writes part of the picture and then times out", () => { partly(() => ({ code: 28, stdout: "", stderr: "curl: (28) Operation timed out" })); }],
  ["curl writes part of the picture and then throws", () => { partly(() => { throw new Error("curl was stopped"); }); }],
]) {
  test(`when ${why}, the face keeps its initials, nothing is cached, and the download is tried again only after a wait`, async () => {
    prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
    fail();
    const { view, tick } = await mount();
    await tick();
    for (let i = 0; i < 5; i++) await tick();
    Date.now = () => NOW + AGAIN - 1;
    for (let i = 0; i < 5; i++) await tick();
    draw(view);
    assert.deepEqual(fetched(), ["ada"]);
    assert.equal(picture("trail-p7-face-0"), null);
    assert.equal(letters("trail-p7-face-0"), "A");
    assert.deepEqual([...disk.keys()], []);
    assert.equal(store.get(AVATARS).ada.kind, null);
    Date.now = () => NOW + AGAIN;
    await tick();
    assert.deepEqual(fetched(), ["ada", "ada"]);
  });
}

for (const [kind, body] of Object.entries(BODIES)) {
  test(`a ${kind} avatar is cached under its own kind and drawn`, async () => {
    prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
    faces.ada = body;
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.${kind}`]);
    assert.deepEqual([...disk.get(`${FOLDER}/ada.${kind}`)], body);
    assert.equal(store.get(AVATARS).ada.kind, kind);
    assert.equal(picture("trail-p7-face-0"), `mods/glass-sidebar/.avatars/ada.${kind}`);
  });
}

test("an avatar refreshed as another kind of picture leaves only the new file", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.png`]);
  faces.ada = BODIES.jpg;
  Date.now = () => NOW + AGE;
  await tick();
  draw(view);
  assert.deepEqual(fetched(), ["ada", "ada"]);
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.jpg`]);
  assert.equal(picture("trail-p7-face-0"), "mods/glass-sidebar/.avatars/ada.jpg");
});

test("a login that could leave the avatar folder or read as a curl option is never downloaded and leaves no file", async () => {
  const hostile = ["../../x", "a/b", "ada.png", "-x"];
  prs.feature = [open(412, { latestReviews: [...hostile, "ada"].map((login) => review(login, "APPROVED")), reviewRequests: [{ __typename: "User", login: "../y" }] })];
  const { view, tick } = await mount();
  for (let i = 0; i < 4; i++) await tick();
  draw(view);
  assert.ok(globalThis.ids.includes("trail-p7-face-5"));
  assert.deepEqual(fetched(), ["ada"]);
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.png`]);
  assert.deepEqual(Object.keys(store.get(AVATARS)), ["ada"]);
  hostile.forEach((_, i) => assert.equal(picture(`trail-p7-face-${i}`), null));
});

test("a refresh that fails keeps the avatar already cached and is tried again after the short wait, not after days", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  faces.ada = null;
  Date.now = () => NOW + AGE;
  await tick();
  draw(view);
  assert.deepEqual(fetched(), ["ada", "ada"]);
  assert.equal(picture("trail-p7-face-0"), "mods/glass-sidebar/.avatars/ada.png");
  assert.ok(AGAIN < AGE);
  Date.now = () => NOW + AGE + AGAIN - 1;
  await tick();
  assert.equal(fetched().length, 2);
  Date.now = () => NOW + AGE + AGAIN;
  await tick();
  assert.equal(fetched().length, 3);
});

test("a team and a name that is not a GitHub login are never downloaded and keep their initials", async () => {
  prs.feature = [open(412, { latestReviews: [review("../ada", "APPROVED")], reviewRequests: [{ __typename: "Team", name: "core", slug: "core" }] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(downloads, []);
  assert.match(globalThis.labels.get("trail-p7-face-1"), /core/);
  assert.notEqual(globalThis.labels.get("trail-p7-face-1").replace("core", ""), globalThis.labels.get("trail-p7-face-0").replace("../ada", ""));
  assert.equal(picture("trail-p7-face-1"), null);
  assert.equal(letters("trail-p7-face-1"), "C");
  assert.equal(picture("trail-p7-face-0"), null);
});

test("every avatar download reads a small picture from GitHub over https on this machine with a time limit, and writes only in the mod's own avatar folder in Herdr's folder", async () => {
  prs.feature = [open(412, FOUR)];
  const { tick } = await mount();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(downloads.length, 4);
  for (const [args, options] of downloads) {
    const url = new URL(args.at(-1));
    assert.equal(url.origin, "https://github.com");
    assert.ok(Number(url.searchParams.get("size")) > 0 && Number(url.searchParams.get("size")) <= 64, url.href);
    assert.equal(args[args.indexOf("--proto") + 1], "=https");
    assert.equal(args[args.indexOf("--proto-redir") + 1], "=https");
    assert.ok(args.includes("--fail"));
    assert.ok(args.includes("--max-filesize"));
    const limit = Number(args[args.indexOf("--max-filesize") + 1]);
    assert.ok(Number.isFinite(limit) && limit > 0, String(limit));
    assert.equal(args[args.indexOf("--output") + 1], `${FOLDER}/${url.pathname.slice(1, -".png".length)}.part`);
    assert.equal(options.on, null);
    assert.ok(Number.isFinite(options.timeout) && options.timeout > 0);
  }
  assert.deepEqual([...disk.keys()].sort(), ["ada", "bob", "cy", "dee"].map((login) => `${FOLDER}/${login}.png`));
});

test("the control row, the hover overlay and a hidden window download no avatar", async () => {
  prs.feature = [open(412, FOUR)];
  store.set(PULLS, { [FEATURE_PR]: { number: 412, draft: false, reviewers: [{ name: "ada", state: "approved" }] } });
  for (const part of ["top", "peek"]) {
    const { tick } = await mount(part);
    for (let i = 0; i < 3; i++) await tick();
  }
  shownWindow = { ...shownWindow, visible: false };
  const list = await mount();
  for (let i = 0; i < 3; i++) await list.tick();
  assert.deepEqual(downloads, []);
  assert.ok(!writes.includes(AVATARS));
  shownWindow = { ...shownWindow, visible: true };
  for (let i = 0; i < 3; i++) await list.tick();
  assert.ok(downloads.length > 0);
  assert.ok(writes.includes(AVATARS));
});

test("a shared avatar entry the sidebar did not write shows initials, and one it wrote shows the avatar", async () => {
  shownLayout = tree(RAIL);
  const drawWith = async (avatars, reviewer = { name: "ada", state: "approved" }) => {
    store.set(PULLS, { [FEATURE_PR]: { number: 412, draft: false, reviewers: [reviewer] } });
    store.set(AVATARS, avatars);
    const { view } = await mount("peek");
    draw(view);
    return picture("trail-p7-face-0");
  };
  for (const avatars of [{ ada: { next: NOW, kind: "exe" } }, { ada: { next: "soon", kind: "png" } }, { ada: { kind: "png" } }, { ada: null }, { ada: "png" }, "ada", null]) {
    assert.equal(await drawWith(avatars), null, JSON.stringify(avatars));
    assert.equal(letters("trail-p7-face-0"), "A");
  }
  assert.equal(await drawWith({ core: { next: NOW, kind: "png" } }, { name: "core", state: "waiting", team: true }), null);
  assert.equal(await drawWith({ "../ada": { next: NOW, kind: "png" } }, { name: "../ada", state: "approved" }), null);
  assert.equal(await drawWith({ ada: { next: NOW, kind: "jpg" } }), "mods/glass-sidebar/.avatars/ada.jpg");
});

test("an inbox row's and a checkout line's spoken labels name the pull request and each reviewer, and the rail tile keeps the row's label", async () => {
  prs.feature = [open(412, FOUR)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const id of ["row-p7", `line-${TREE}`]) {
    assert.ok(globalThis.labels.get(id).includes(globalThis.labels.get("trail-p7-pr")), id);
    for (const name of ["ada", "bob", "cy", "dee"]) assert.match(globalThis.labels.get(id), new RegExp(name), id);
  }
  assert.doesNotMatch(globalThis.labels.get("row-p1"), /412/);
  const row = globalThis.labels.get("row-p7");
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(globalThis.labels.get("rail-row-p7"), row);
});

test("the sidebar gives every space without a colour one, so the project marks have colours without Herdr's spaces list", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(Object.keys(store.get("space.colors")).sort(), ["s1", "s2", "s3"]);
});

test("agent navigation follows the order the sidebar shows, the inbox first and then the idle projects, by each agent's address", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p7", "a-p3", "a-p5"]);
});

test("usage shows one ring per shared account with no reset text beside it, its reset only in its tooltip and spoken label, and an entry that is not an account is skipped", async () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", ratio: 1, percent: 62, color: "#d97757", reset: "in 2h", stale: false },
    { name: "ChatGPT", logo: "mods/usage/openai.svg", ratio: 1, percent: null, color: null, reset: null, stale: true },
    { name: 3, logo: "mods/usage/claude.svg" },
    null,
  ] });
  const { view } = await mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^usage-\d+$/.test(id)), ["usage-0", "usage-1"]);
  assert.match(globalThis.labels.get("usage-0"), /Claude/);
  assert.match(globalThis.labels.get("usage-0"), /in 2h/);
  assert.match(globalThis.tips.get("usage-0"), /in 2h/);
  assert.ok(!globalThis.texts.some(([, text]) => /in 2h/.test(text)));
});

test("the sidebar draws a ring only for a logo from the usage mod's bundled set, every one of them included", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  assert.ok(logos.length > 0);
  assert.equal(usageRings({ accounts: logos.map((logo) => ({ name: "A", logo })) }).length, logos.length);
  const foreign = ["mods/usage/../../secret.svg", "mods/usage/evil.svg", "/Users/m/claude.svg", "mods/other/claude.svg", "mods/usage/claude.svg ", 42, null];
  assert.deepEqual(usageRings({ accounts: foreign.map((logo) => ({ name: "A", logo })) }), []);
});

const call = (entries, name) => entries?.find(([k]) => k === name)?.[1];
const ringParts = (id) => {
  const log = globalThis.logs.get(id);
  const kids = [...log.filter(([k]) => k === "child").map(([, arg]) => arg), ...log.filter(([k]) => k === "children").flatMap(([, arg]) => arg.map((el) => el.__log))]
    .filter(Array.isArray);
  const logoLog = kids.find((arg) => arg[0][0] === "svg");
  const tracks = kids.filter((arg) => call(arg, "border_color"));
  const arcs = kids.filter((arg) => call(arg, "path"));
  return { log, size: call(log, "size"), logoLog, logo: call(logoLog, "text_color"), tracks, arcs, track: call(tracks[0], "border_color"), arc: call(arcs[0], "bg") };
};
const paintStub = () => { globalThis.window = { paint_path: (path, color) => div().bg(color).path(path) }; };

test("every bundled logo keeps its aspect ratio and sits clear of its inner ring's track, with one ring or two, in the list and the rail", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.flatMap((logo, i) => [
    { name: `A${i}`, logo, ratio: 1 + i / 10, percent: 50 },
    { name: `B${i}`, logo, ratio: 1 + i / 10, percent: 70, session: { percent: 20 }, week: { percent: 70 } },
  ]);
  const rings = usageRings({ accounts });
  for (const [rail, prefix] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    store.set("usage.rings", { accounts });
    const { view } = await mount();
    draw(view);
    rings.forEach((ring, i) => {
      const parts = ringParts(`${prefix}${i}`);
      const [size, track, w, h, top] = [call(parts.tracks[0], "size"), call(parts.tracks[0], "border"), call(parts.logoLog, "w"), call(parts.logoLog, "h"), call(parts.logoLog, "top")];
      assert.equal(parts.tracks.length, i % 2 + 1, ring.name);
      assert.ok(Math.abs(w / h - accounts[i].ratio) < 1e-9, ring.logo);
      assert.ok(ring.reach * h / 2 + Math.abs(top + ring.lift * h) <= size / 2 - 1.5 * track + 1e-9, ring.logo);
    });
  }
});

const glass = (name) => JSON.parse(readFileSync(new URL(`../themes/glass-${name}.json`, import.meta.url), "utf8")).colors;
const relLuminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("each ring's logo keeps its provider's colour whatever the account's usage, while the arc and track take the usage colour, in the list and the rail", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const heats = ["#22aa44", "#dd2211"];
  const accounts = heats.flatMap((color) => logos.map((logo, i) => ({ name: `A${i}`, logo, percent: 50, color })));
  paintStub();
  try {
    for (const [name, rail, prefix] of [["dark", false, "usage-"], ["light", true, "rail-ring-"]]) {
      globalThis.host.theme = () => glass(name);
      shownLayout = tree(rail ? RAIL : {});
      store.set("usage.rings", { accounts });
      const { view } = await mount();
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

test("on both Glass themes every ring's logo stays visible at 3:1 on the ground it sits on, the sidebar's surface in the list and the rail and the overlay's own fill in the hover overlay", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.map((logo, i) => ({ name: `A${i}`, logo, percent: 20, color: "#22aa44" }));
  for (const name of ["light", "dark"]) {
    const colors = glass(name);
    globalThis.host.theme = () => colors;
    store.set("usage.rings", { accounts });
    for (const [mode, rail, prefix] of [["list", false, "usage-"], ["list", true, "rail-ring-"], ["peek", true, "usage-"]]) {
      shownLayout = tree(rail ? RAIL : {});
      const { view } = await mount(mode, { overlay: "o1" });
      draw(view);
      const ground = mode === "peek" ? globalThis.logs.get("glass-sidebar-peek").find(([k]) => k === "bg")[1] : colors.surface;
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
    const { view } = await mount();
    draw(view);
    logos.forEach((logo, i) => assert.notEqual(ringParts(`usage-${i}`).logo.toLowerCase(), unused, `${name} ${logo}`));
  }
});

test("on both Glass themes a project mark's letter and a reviewer's initials pass 4.5:1 on every fill they can take", () => {
  Object.assign(globalThis, { ids: [], texts: [], labels: new Map(), tips: new Map(), logs: new Map() });
  const paint = (el) => ["bg", "text_color"].map((k) => el.__log.find(([m]) => m === k)[1]);
  const greys = Array.from({ length: 16 }, (_, i) => `#${(i * 17).toString(16).padStart(2, "0").repeat(3)}`);
  for (const name of ["light", "dark"]) {
    const t = glass(name), faces = new Set();
    for (const color of [...PALETTE, undefined, "~", "#b55b34", ...greys]) {
      const [fill, ink] = paint(projectMark(t, { name: "shop" }, color, 14));
      assert.ok(contrast(ink, fill) >= 4.5, `${name} mark ${color}: ${ink} on ${fill} is ${contrast(ink, fill).toFixed(2)}:1`);
    }
    for (const who of ["a", "b", "c", "d", "e", "f"]) {
      const [fill, ink] = paint(reviewerFace(t, { name: who, state: "approved" }, `face-${who}`));
      faces.add(fill);
      assert.ok(contrast(ink, fill) >= 4.5, `${name} face ${who}: ${ink} on ${fill} is ${contrast(ink, fill).toFixed(2)}:1`);
    }
    assert.equal(faces.size, PALETTE.length);
  }
});

const traced = (path, box) => {
  assert.ok(path.ops.every(([op]) => ["stroke", "move_to", "line_to", "close"].includes(op)), JSON.stringify(path.ops.map(([op]) => op)));
  const points = path.ops.filter(([op]) => op === "move_to" || op === "line_to")
    .map(([, ...xy]) => xy.map((v) => (typeof v === "number" ? v : Number(/^(-?[\d.]+)%$/.exec(v)[1]) / 100 * box)));
  return { points, closed: path.ops.at(-1)[0] === "close" };
};
const degrees = ([x, y], box) => (Math.atan2(x - box / 2, box / 2 - y) * 180 / Math.PI + 360) % 360;

test("every point an arc passes through lies on its ring's circle in the painter's box, running clockwise from the top to its percent, and 100% closes the whole circle", () => {
  for (const count of [1, 2]) {
    const box = markSize(28, count);
    for (let i = 0; i < count; i++) {
      const r = ringRadius(28, i);
      for (const percent of [0.1, 1, 12.5, 33.3, 50, 50.1, 74.9, 99.9, 100]) {
        const { points, closed } = traced(arc(percent, box, r), box);
        const where = `${count} rings, ring ${i}, ${percent}%`;
        assert.equal(closed, percent === 100, where);
        const segments = [...points.slice(1).map((q, k) => [points[k], q]), ...(closed ? [[points.at(-1), points[0]]] : [])];
        assert.ok(segments.length > 0, where);
        for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - box / 2, y - box / 2) - r) < 1e-3, `${where}: ${x},${y}`);
        for (const [p, q] of segments) {
          const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          assert.ok(Math.abs(Math.hypot(mid[0] - box / 2, mid[1] - box / 2) - r) < 0.02, `${where}: a segment cuts inside the circle`);
        }
        assert.ok(Math.hypot(points[0][0] - box / 2, points[0][1] - (box / 2 - r)) < 1e-3, where);
        const turns = segments.map(([p, q]) => (degrees(q, box) - degrees(p, box) + 360) % 360);
        assert.ok(turns.every((d) => d > 0 && d < 10), `${where}: ${turns}`);
        assert.ok(Math.abs(turns.reduce((s, d) => s + d, 0) - percent * 3.6) < 1e-2, where);
      }
    }
  }
  assert.equal(arc(0, 28, ringRadius(28, 0)), null);
  assert.equal(arc(null, 28, ringRadius(28, 0)), null);
});

const SESSION = { percent: 42, color: "#22aa44", reset: "in 2h" };
const WEEK = { percent: 86, color: "#dd2211", reset: "Tue 9am" };
const ringAt = (track) => {
  const [top, left, size, border] = ["top", "left", "size", "border"].map((k) => call(track, k));
  return { cx: left + size / 2, cy: top + size / 2, r: size / 2 - border / 2 };
};

test("an account with both windows draws an inner ring for the 5-hour session and an outer ring for the week, each filled to its own percent in its own colour, on its own track, in the list, the rail and the overlay", async () => {
  shownWindow = { ...shownWindow, platform: "linux" };
  paintStub();
  try {
    store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK }] });
    for (const [mode, rail, id] of [["list", false, "usage-0"], ["list", true, "rail-ring-0"], ["peek", true, "usage-0"]]) {
      shownLayout = tree(rail ? { size: { px: 44 } } : {});
      const { view } = await mount(mode, { overlay: "o1" });
      draw(view);
      const parts = ringParts(id);
      assert.equal(parts.tracks.length, 2, id);
      assert.equal(parts.arcs.length, 2, id);
      const [inner, outer] = parts.tracks.map(ringAt);
      assert.ok(inner.r < outer.r, id);
      [[SESSION, inner, 0], [WEEK, outer, 1]].forEach(([w, circle, i]) => {
        const painted = parts.arcs[i];
        assert.deepEqual([call(painted, "top"), call(painted, "left"), call(painted, "size")], [0, 0, parts.size], id);
        assert.equal(call(painted, "bg"), w.color, id);
        assert.ok(call(parts.tracks[i], "border_color").startsWith(w.color), id);
        const { points } = traced(call(painted, "path"), parts.size);
        for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - circle.cx, y - circle.cy) - circle.r) < 1e-3, `${id} ring ${i}`);
        assert.ok(Math.abs(degrees(points.at(-1), parts.size) - w.percent * 3.6) < 1e-2, `${id} ring ${i}`);
      });
      assert.ok(parts.size <= 44, `${id} is ${parts.size}px across, wider than the 44px rail`);
    }
  } finally {
    delete globalThis.window;
  }
});

test("an account with one window, or with neither, draws one ring for the figure it has", async () => {
  paintStub();
  try {
    store.set("usage.rings", { accounts: [
      { name: "Grok", logo: "mods/usage/grok.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: null, week: WEEK },
      { name: "Kimi", logo: "mods/usage/kimi.svg", percent: 42, color: SESSION.color, reset: SESSION.reset, session: SESSION },
      { name: "Kiro", logo: "mods/usage/kiro.svg", percent: 12, color: "#3366ff", reset: "Dec 20" },
    ] });
    const { view } = await mount();
    draw(view);
    [[0, WEEK], [1, SESSION], [2, { percent: 12, color: "#3366ff" }]].forEach(([i, w]) => {
      const parts = ringParts(`usage-${i}`);
      assert.equal(parts.tracks.length, 1, String(i));
      assert.equal(parts.arcs.length, 1, String(i));
      assert.equal(call(parts.arcs[0], "bg"), w.color, String(i));
      const { points } = traced(call(parts.arcs[0], "path"), parts.size);
      assert.ok(Math.abs(degrees(points.at(-1), parts.size) - w.percent * 3.6) < 1e-2, String(i));
    });
  } finally {
    delete globalThis.window;
  }
});

test("the logo keeps its size and place whether the account shows one ring or two: centred in the inner ring, as high as the inner track allows at its reach, lifted by its own lift", async () => {
  const logos = Object.values(await import("../../usage/mods/usage/logos.js"));
  const accounts = logos.flatMap((logo) => [{ name: "A", logo, percent: 50 }, { name: "B", logo, percent: 86, session: SESSION, week: WEEK }]);
  const rings = usageRings({ accounts });
  for (const [rail, prefix] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    store.set("usage.rings", { accounts });
    const { view } = await mount();
    draw(view);
    logos.forEach((logo, k) => {
      const [one, two] = [2 * k, 2 * k + 1].map((i) => ringParts(`${prefix}${i}`));
      const placed = (parts) => ["w", "h", "top"].map((m) => call(parts.logoLog, m));
      assert.deepEqual(placed(two), placed(one), logo);
      const h = (28 - 3 * RING) / rings[2 * k].reach;
      assert.ok(Math.abs(call(one.logoLog, "h") - h) < 1e-9, logo);
      assert.ok(Math.abs(call(one.logoLog, "top") + rings[2 * k].lift * h) < 1e-9, logo);
      for (const parts of [one, two]) {
        const inner = ringAt(parts.tracks[0]);
        assert.equal(call(parts.tracks[0], "size"), 28, logo);
        assert.deepEqual([inner.cx, inner.cy], [parts.size / 2, parts.size / 2], logo);
        assert.ok(["items_center", "justify_center"].every((m) => parts.log.some(([c]) => c === m)), logo);
      }
    });
  }
});

test("the spoken label and the tooltip name the session figure and the week figure, each with its own reset, and an account with one window names only that one", async () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK },
    { name: "Grok", logo: "mods/usage/grok.svg", percent: 41, color: WEEK.color, reset: "Wed 9am", week: { ...WEEK, percent: 41, reset: "Wed 9am" } },
    { name: "Kimi", logo: "mods/usage/kimi.svg", percent: 30, color: SESSION.color, reset: "in 4h", session: { ...SESSION, percent: 30, reset: "in 4h" } },
  ] });
  for (const [rail, id] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount();
    draw(view);
    const [both, week, session] = [0, 1, 2].map((i) => globalThis.labels.get(`${id}${i}`));
    [0, 1, 2].forEach((i) => assert.equal(globalThis.tips.get(`${id}${i}`), globalThis.labels.get(`${id}${i}`)));
    assert.match(both, /^Claude\b/);
    assert.match(both, /session[^%]*\b42%[^%]*in 2h[^%]*week[^%]*\b86%[^%]*Tue 9am/i);
    assert.match(week, /week[^%]*\b41%[^%]*Wed 9am/i);
    assert.doesNotMatch(week, /session/i);
    assert.match(session, /session[^%]*\b30%[^%]*in 4h/i);
    assert.doesNotMatch(session, /week/i);
  }
});

test("a window that has reset or has not started reads as it is in the spoken label and the tooltip, with no \"resets\" before it", async () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: "reset", session: { ...SESSION, reset: "not started" }, week: { ...WEEK, reset: "reset" } },
  ] });
  for (const [rail, id] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount();
    draw(view);
    for (const read of [globalThis.labels, globalThis.tips]) {
      const idle = read.get(`${id}0`);
      assert.ok(idle.includes("not started"), idle);
      assert.match(idle, /\breset\b/, idle);
      assert.doesNotMatch(idle, /resets\W*(not started|reset\b)/i, idle);
    }
  }
});

test("a stale usage mark is drawn apart from a fresh one with the same figures, and is the fainter of the two, in the list and the rail", async () => {
  const account = { logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK };
  store.set("usage.rings", { accounts: [{ ...account, name: "Claude", stale: false }, { ...account, name: "Claude", stale: true }] });
  for (const [rail, id] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount();
    draw(view);
    const [fresh, stale] = [0, 1].map((i) => globalThis.logs.get(`${id}${i}`).filter(([k]) => k !== "id"));
    assert.notDeepEqual(stale, fresh, id);
    assert.ok(call(stale, "opacity") < (call(fresh, "opacity") ?? 1), id);
  }
});

test("ring entries take the session and the week from the shared entry, inner first, clamp each figure, drop a window with no figure, and fall back to the worst limit when neither is there", () => {
  const [both, broken, none] = usageRings({ accounts: [
    { name: "A", logo: "mods/usage/claude.svg", percent: 86, color: "#dd2211", reset: "Tue 9am", week: { percent: 140, color: "red", reset: 7 }, session: { percent: 42, color: "#22aa44", reset: "in 2h" } },
    { name: "B", logo: "mods/usage/claude.svg", percent: 30, session: { percent: "30" }, week: { percent: 30, color: "#dd2211", reset: "Tue 9am" } },
    { name: "C", logo: "mods/usage/claude.svg", percent: 12, color: "#3366ff", reset: "Dec 20", session: null, week: "full" },
  ] });
  assert.deepEqual(both.rings, [
    { window: "session", percent: 42, color: "#22aa44", reset: "in 2h" },
    { window: "week", percent: 100, color: null, reset: null },
  ]);
  assert.deepEqual(broken.rings, [{ window: "week", percent: 30, color: "#dd2211", reset: "Tue 9am" }]);
  assert.deepEqual(none.rings, [{ window: null, percent: 12, color: "#3366ff", reset: "Dec 20" }]);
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

test("with no shared usage, the sidebar draws no usage row", async () => {
  const { view } = await mount();
  draw(view);
  assert.ok(!globalThis.ids.includes("glass-sidebar-usage"));
});

test("the test element refuses what Herdr's child() and children() refuse, so a render that passes one fails", () => {
  Object.assign(globalThis, { ids: [], texts: [], logs: new Map() });
  for (const bad of [[div()], [], null, undefined, {}]) assert.throws(() => div().child(bad), TypeError);
  for (const bad of [[[div()]], [null], [{}], null, div()]) assert.throws(() => div().children(bad), TypeError);
  assert.doesNotThrow(() => div().child(div()).child("a").child(1).child(false).children([div(), "b"]).children(new Set([div()])));
});

const measure = (id, shown, full) => {
  let notified = 0;
  const cx = { notify: () => notified++ };
  globalThis.sizes.get(`${id}-title`)({ width: shown, height: 16 }, cx);
  globalThis.sizes.get(`${id}-full`)({ width: full, height: 16 }, cx);
  return notified;
};
const drawnTitle = (id) => globalThis.logs.get(`${id}-title`).filter(([k, c]) => k === "child" && Array.isArray(c) && !c.some(([m]) => m === "id"))
  .flatMap(([, c]) => c).find(([k, v]) => k === "child" && typeof v === "string")[1];
const fullCopy = (id) => (globalThis.logs.get(`${id}-full`) ?? []).flatMap(([k, ...a]) => (k === "child" ? [a[0]] : k === "children" ? a[0] : []));

for (const [place, part, extra, layoutOf] of [["the open sidebar", "list", {}, () => tree()], ["the hover overlay", "peek", { overlay: "o1" }, () => tree(RAIL)]]) {
  test(`in ${place} an inbox row, an idle row and a checkout line show no tooltip while their title fits, and only their title once it is cut off, with their spoken label unchanged`, async () => {
    shownLayout = layoutOf();
    const { view } = await mount(part, extra);
    draw(view);
    click(`line-${MAIN}`);
    draw(view);
    for (const id of ["row-p1", "row-p4", `line-${MAIN}`, "line-s2"]) {
      const label = globalThis.labels.get(id), title = drawnTitle(id);
      assert.ok(title && label, id);
      assert.deepEqual(fullCopy(id), [title], id);
      assert.ok(!globalThis.tips.has(id), id);
      assert.equal(measure(id, 200, 120), 0, id);
      draw(view);
      assert.ok(!globalThis.tips.has(id), id);
      assert.equal(measure(id, 100, 180), 1, id);
      draw(view);
      assert.equal(globalThis.tips.get(id), title, id);
      assert.notEqual(globalThis.labels.get(id), title, id);
      assert.equal(globalThis.labels.get(id), label, id);
      assert.equal(measure(id, 90, 180), 0, id);
      assert.equal(measure(id, 180, 180), 1, id);
      draw(view);
      assert.ok(!globalThis.tips.has(id), id);
      assert.equal(globalThis.labels.get(id), label, id);
    }
  });
}

test("a row's cut-off title gives only that row a tooltip, and a title with no width reported yet gives none", async () => {
  const { view } = await mount();
  draw(view);
  globalThis.sizes.get("row-p1-full")({ width: 180, height: 16 }, { notify() {} });
  measure("row-p7", 100, 180);
  draw(view);
  assert.ok(!globalThis.tips.has("row-p1"));
  assert.ok(globalThis.tips.has("row-p7"));
  assert.ok(!globalThis.tips.has("row-p3"));
});

test("in the rail, where no title shows, each pane and card icon's tooltip is its title alone, an unfolded checkout's idle panes included, and each control's is its name", async () => {
  store.set("glass-sidebar.open", [MAIN]);
  const { view } = await mount();
  draw(view);
  const titles = { "rail-row-p1": drawnTitle("row-p1"), "rail-card-s2": drawnTitle("line-s2"), [`rail-card-${SHOP}`]: "shop", "rail-row-p4": drawnTitle("row-p4") };
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.ids.includes("rail-row-p4"));
  for (const [id, title] of Object.entries(titles)) {
    assert.ok(title, id);
    assert.equal(globalThis.tips.get(id), title, id);
    assert.notEqual(globalThis.labels.get(id), title, id);
  }
  for (const id of ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer"]) assert.equal(globalThis.tips.get(id), globalThis.labels.get(id), id);
});

test("collapsed, the list block draws the rail: the controls with the toggle first, the inbox panes, a card per repo or space and the usage rings, each named, with no row text", async () => {
  shownLayout = tree(RAIL);
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  const { view } = await mount();
  draw(view);
  const shown = ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer", "rail-row-p1", "rail-row-p7", "rail-row-p3", `rail-card-${SHOP}`, "rail-card-s2", "rail-card-s3", "rail-ring-0"];
  shown.forEach((id, i) => assert.ok(i ? before(shown[i - 1], id) : globalThis.ids.includes(id), id));
  assert.match(globalThis.labels.get("rail-row-p1"), /fix the login bug/);
  assert.match(globalThis.labels.get(`rail-card-${SHOP}`), /shop/);
  assert.match(globalThis.labels.get(`rail-card-${SHOP}`), /feature/);
  assert.match(globalThis.labels.get("rail-ring-0"), /Claude/);
  assert.ok(!globalThis.texts.some(([, text]) => /login bug|shop|blog|notes|in 1h/.test(text)));
  assert.ok(!globalThis.ids.includes("glass-sidebar-rows"));
  assert.ok(!globalThis.clicks.has("rail-ring-0"));
});

test("in the rail each inbox pane carries a status mark that differs by status, and the panes of an unfolded checkout carry none", async () => {
  shownLayout = tree(RAIL);
  store.set("glass-sidebar.open", [TREE, "s2"]);
  const { view } = await mount();
  draw(view);
  const marks = ["p1", "p7", "p3"].map((pane) => globalThis.logs.get(`rail-mark-${pane}`));
  assert.ok(marks.every(Boolean));
  assert.equal(new Set(marks.map((log) => JSON.stringify(log))).size, 3);
  assert.ok(before(`rail-card-${SHOP}`, "rail-row-p2") && before("rail-row-p5", "rail-card-s2") && before("rail-card-s2", "rail-row-p6") && before("rail-row-p6", "rail-card-s3"));
  for (const pane of ["p2", "p5", "p6"]) {
    assert.ok(globalThis.ids.includes(`rail-row-${pane}`), pane);
    assert.ok(!globalThis.logs.has(`rail-mark-${pane}`), pane);
  }
});

test("one list view draws the full list while the sidebar is open, the rail once the column narrows, and the full list again once it widens", async () => {
  const { view } = await mount();
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-rows") && !globalThis.ids.includes("glass-sidebar-rail"));
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-rail") && !globalThis.ids.includes("glass-sidebar-rows"));
  shownLayout = tree();
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-rows") && !globalThis.ids.includes("glass-sidebar-rail"));
});

test("the keyboard operates the rail: Down walks the controls and the icons, Enter runs them, Right unfolds a card's checkouts, Left folds them, Up at the top stays, Escape leaves", async () => {
  shownLayout = tree(RAIL);
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-toggle"]);
  press(view, "up");
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-toggle"]);
  assert.deepEqual(commands, []);
  press(view, "enter");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
  commands = [];
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, ["rail-row-p1"]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p1" }]);
  for (let i = 0; i < 3; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [`rail-card-${SHOP}`]);
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), [MAIN, TREE]);
  press(view, "down");
  assert.deepEqual(globalThis.tracked, ["rail-row-p4"]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p4" }]);
  press(view, "up");
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.open"), []);
  press(view, "escape");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "right" }]);
});

test("in the rail a keyboard stop on an icon scrolls that icon's place among the drawn icons into view, and a stop on a control scrolls nothing", async () => {
  shownLayout = tree(RAIL);
  store.set("glass-sidebar.open", [TREE]);
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  for (let i = 0; i < 3; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-computer"]);
  assert.deepEqual(globalThis.scrolled, []);
  const down = walk(view, "rail-rows", "down");
  assert.ok(down.includes("rail-row-p5") && down.includes("rail-card-s3"));
  assert.ok(drawnAt("rail-rows", `rail-card-${SHOP}`) > drawnAt("rail-rows", "rail-row-p3") + 1);
  for (let i = 1; i < down.length; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, ["rail-row-p1"]);
  const scrolls = globalThis.scrolled.length;
  for (let i = 0; i < 4; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, ["glass-sidebar-toggle"]);
  assert.equal(globalThis.scrolled.length, scrolls);
});

test("the palette's Focus sidebar command gives the keyboard to the list block, which is the rail while the sidebar is collapsed, and a pane move reaches the control row only while it is open", async () => {
  const copies = () => {
    const queues = [];
    host.nextCommand = () => new Promise((resolve) => queues.at(-1).push(resolve));
    return ["top", "list", "peek"].map((part) => {
      shownProps = { part };
      const focus = { on: false, is_focused() { return this.on; }, focus() { this.on = true; } };
      const view = new GlassSidebar();
      const queue = [];
      queues.push(queue);
      view.init(null, { focus_handle: () => focus, spawn: (task) => task({ notify() {} }), timer: { every() {} } });
      return { part, focus, queue };
    }).filter((c) => c.queue.length);
  };
  const send = async (list, command) => {
    for (const c of list) c.queue.shift()(command);
    await new Promise((resolve) => setImmediate(resolve));
    return list.filter((c) => c.focus.on).map((c) => c.part);
  };
  shownLayout = tree(RAIL);
  assert.deepEqual(copies().map((c) => c.part), ["top", "list"]);
  assert.deepEqual(await send(copies(), "keyboard"), ["list"]);
  assert.deepEqual(await send(copies(), "elsewhere"), []);
  assert.deepEqual(await send(copies(), "focus"), ["list"]);
  shownLayout = tree();
  assert.deepEqual(await send(copies(), "keyboard"), ["list"]);
  assert.deepEqual(await send(copies(), "focus"), ["top", "list"]);
});

test("the rail's toggle expands: it widens the column back to its open width, and a column that was hidden is shown again", async () => {
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
  commands = [];
  expand(tree({ ...RAIL, hidden: true }));
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }], ["layout.show", { id: "sidebar" }]]);
  commands = [];
  expand(tree({ hidden: true }));
  assert.deepEqual(commands, [["layout.show", { id: "sidebar" }]]);
});

test("a click on a rail icon shows its pane, and a card click there unfolds every checkout with idle panes, folds them all once any is unfolded, and shows the space of a card with none", async () => {
  shownLayout = tree(RAIL);
  store.set("glass-sidebar.open", ["elsewhere"]);
  const { view } = await mount();
  draw(view);
  click("rail-row-p3");
  assert.deepEqual(commands, [["space.select", { id: "s1" }], ["tab.select", { id: "a1" }], ["pane.focus", { pane: "p3" }]]);
  click(`rail-card-${SHOP}`);
  assert.deepEqual(store.get("glass-sidebar.open"), ["elsewhere", MAIN, TREE]);
  store.set("glass-sidebar.open", [TREE]);
  draw(view);
  click(`rail-card-${SHOP}`);
  assert.deepEqual(store.get("glass-sidebar.open"), []);
  commands = [];
  click("rail-card-s3");
  assert.deepEqual(commands, [["space.select", { id: "s3" }]]);
});

test("the rail keeps giving spaces their colours and publishing the agent order, as the open list does", async () => {
  shownLayout = tree(RAIL);
  draw((await mount()).view);
  assert.ok(writes.includes("space.colors"));
  assert.deepEqual(order.at(-1), ["a-p1", "a-p7", "a-p3", "a-p5"]);
});

test("hovering the rail opens the full sidebar at the window's left edge as a frameless window overlay, which leaves the keyboard where it was, and changes no layout size, so the panes keep theirs", async () => {
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  const hover = globalThis.hovers.get("glass-sidebar-rail");
  hover(false, {});
  assert.deepEqual(overlays, []);
  hover(true, {});
  assert.equal(overlays.length, 1);
  const [spec] = overlays;
  assert.equal(spec.mod, "glass-sidebar");
  assert.equal(spec.props.part, "peek");
  assert.equal(spec.frame, "none");
  assert.equal(spec.kind, "window");
  assert.deepEqual(spec.at, { x: 0, y: 0 });
  assert.equal(spec.width, tree().children[0].size.px);
  assert.equal(spec.height, 1);
  assert.deepEqual(commands, []);
});

test("the rail sits on the sidebar's glass without a panel of its own: its root gets no background, border or shadow", async () => {
  shownLayout = tree(RAIL);
  draw((await mount()).view);
  const log = globalThis.logs.get("glass-sidebar-rail");
  assert.ok(log);
  assert.deepEqual(log.filter(([k]) => /^(bg|background|border|shadow)/.test(k)), []);
});

test("a new hover on the rail replaces the overlay it opened before, and the rail closes its overlay when Herdr closes the rail", async () => {
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  globalThis.hovers.get("glass-sidebar-rail")(true, {});
  globalThis.hovers.get("glass-sidebar-rail")(true, {});
  assert.equal(overlays.length, 2);
  assert.deepEqual(closed, ["overlay-1"]);
  view.close();
  assert.deepEqual(closed, ["overlay-1", "overlay-2"]);
  view.close();
  assert.deepEqual(closed, ["overlay-1", "overlay-2"]);
});

test("the hover overlay draws the open sidebar: the controls with a toggle that expands, the inbox and the idle cards with their names, and the rings", async () => {
  shownLayout = tree(RAIL);
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  const { view } = await mount("peek", { overlay: "o1" });
  draw(view);
  for (const id of ["glass-sidebar-toggle", "glass-sidebar-computer", "inbox-blocked", "row-p1", "idle", `card-${SHOP}`, `line-${TREE}`, "line-s2", "usage-0"]) assert.ok(globalThis.ids.includes(id), id);
  assert.ok(before("glass-sidebar-computer", "inbox-blocked"));
  assert.ok(globalThis.texts.some(([, text]) => text === "fix the login bug"));
  assert.ok(!globalThis.ids.includes("glass-sidebar-rail"));
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
  commands = [];
  click("row-p3");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p3" }]);
});

test("the hover overlay stays while the pointer is on it and closes itself once when the pointer leaves", async () => {
  shownLayout = tree(RAIL);
  const { view } = await mount("peek", { overlay: "o1" });
  draw(view);
  const hover = globalThis.hovers.get("glass-sidebar-peek");
  hover(true, {});
  assert.deepEqual(closed, []);
  hover(false, {});
  hover(false, {});
  assert.deepEqual(closed, ["o1"]);
});

test("the hover overlay closes when the pointer moves past its width at any zoom, and on a press outside it", async () => {
  shownLayout = tree(RAIL);
  for (const zoom of [1, 2]) {
    closed = [];
    globalThis.host.settings = () => ({ zoom });
    draw((await mount("peek", { overlay: "o1" })).view);
    const move = globalThis.moves.get("glass-sidebar-peek");
    move({ position: { x: 200 * zoom, y: 10 } }, {});
    assert.deepEqual(closed, [], `zoom ${zoom}`);
    move({ position: { x: 300 * zoom, y: 10 } }, {});
    assert.deepEqual(closed, ["o1"], `zoom ${zoom}`);
  }
  closed = [];
  draw((await mount("peek", { overlay: "o2" })).view);
  globalThis.outs.get("glass-sidebar-peek")({}, {});
  assert.deepEqual(closed, ["o2"]);
});

test("no press of any mouse button on the hover overlay reaches Herdr's window drag, because the overlay's root stops each one", async () => {
  shownLayout = tree(RAIL);
  draw((await mount("peek", { overlay: "o1" })).view);
  const downs = globalThis.logs.get("glass-sidebar-peek").filter(([k]) => k === "on_mouse_down");
  for (const button of ["left", "right", "middle", "back", "forward"]) {
    const handlers = downs.filter(([, b]) => b === button);
    assert.equal(handlers.length, 1, button);
    let stopped = 0;
    handlers[0][2]({ button }, { stop_propagation: () => stopped++ });
    assert.equal(stopped, 1, button);
  }
});

test("the hover overlay's fill falls back to the theme's popover when the surface is not a hex colour, and leaves it when the surface is one", async () => {
  shownLayout = tree(RAIL);
  for (const surface of [undefined, null, "", "transparent", "rgb(1, 2, 3)", "#abc", "#12345", "#1234567", "1234567"]) {
    const colors = { background: "#ffffff", surface, popover: "#popover" };
    assert.equal(veil(colors), "#popover", String(surface));
    globalThis.host.theme = () => colors;
    draw((await mount("peek", { overlay: "o1" })).view);
    assert.equal(globalThis.logs.get("glass-sidebar-peek").find(([k]) => k === "bg")[1], "#popover", String(surface));
  }
  for (const surface of ["#123456", "#123456cc", "#ABCDEF"]) assert.notEqual(veil({ surface, popover: "#popover" }), "#popover", surface);
});

test("the hover overlay closes itself and draws nothing once the sidebar is open again", async () => {
  const { view } = await mount("peek", { overlay: "o1" });
  draw(view);
  draw(view);
  assert.deepEqual(globalThis.ids, []);
  assert.deepEqual(closed, ["o1"]);
});

test("the hover overlay writes no space colours and publishes no agent order, so only the list block does", async () => {
  shownLayout = tree(RAIL);
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(!writes.includes("space.colors"));
  assert.deepEqual(order, []);
});

test("on both Glass themes the hover overlay's own fill keeps the sidebar's text at 4.5:1 over the sheet", async () => {
  shownLayout = tree(RAIL);
  for (const name of ["light", "dark"]) {
    const colors = glass(name);
    globalThis.host.theme = () => colors;
    draw((await mount("peek", { overlay: "o1" })).view);
    const fill = globalThis.logs.get("glass-sidebar-peek").find(([k]) => k === "bg")[1];
    assert.equal(fill, veil(colors));
    for (const key of ["foreground", "muted", "dim", "blocked"]) assert.ok(contrast(colors[key], fill) >= 4.5, `${name} ${key} on ${fill}`);
  }
});

test("a part the mod does not know draws nothing", async () => {
  const { view } = await mount("sideways");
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
