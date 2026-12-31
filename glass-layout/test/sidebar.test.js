import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
        if (k === "content" && kindOf(args[0]) === null) throw new TypeError("content(slot) expects an element, got " + typeof args[0]);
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
  "gpui-base": `${element} export const h_flex = () => make("h_flex"); export const v_flex = () => make("v_flex"); export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.scrolled.push(i), offset: () => ({ x: 0, y: globalThis.scrollY }), viewport_size: () => ({ width: 0, height: globalThis.viewport && globalThis.rowsView() }), content_size: () => ({ width: 0, height: 0 }) }) };
    export const Popup = { new: (id, trigger) => { if (kindOf(trigger) === null) throw new TypeError("Popup.new(id, trigger) expects an element"); return make("popup", id).child(trigger); } };
    export const InputState = { new: (options) => { const handlers = {}; const state = { options, text: "", focused: false, on: (event, fn) => { handlers[event] = fn; return true; }, value: () => state.text, focus: () => { state.focused = true; }, type: (text, cx) => { state.text = text; handlers.change?.({}, cx); } }; globalThis.inputs.push(state); return state; } };
    export const Input = { new: (state) => make("input", state) };
    export const HoverCard = { new: (id) => make("hover_card", id) };
    export const Avatar = { new: () => make("avatar") }; export const AvatarImage = { new: (path) => make("avatar_image", path) }; export const AvatarFallback = { new: () => make("avatar_fallback") };`,
  "fs/promises": ["exists", "mkdir", "readFile", "unlink", "writeFile"].map((name) => `export const ${name} = (...a) => globalThis.host.fs.${name}(...a);`).join("\n"),
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "home", "layout", "machines", "nextCommand", "notify", "openOverlay", "panes", "props", "readTextFile", "run", "setAgentOrder", "setShared", "settings", "shared", "spaces", "terminals", "theme", "updates", "window"]
    .map((name) => name === "exec" ? "export const exec = (...a) => (a[0] === \"sh\" ? globalThis.host.scan : globalThis.host.exec)(...a);"
      : `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: GlassSidebar } = await import("../mods/glass-sidebar/main.js");
const { div } = await import("gpui-kit");
const { Popup } = await import("gpui-base");
const { FILTER, FILTERS, PALETTE, PROJECT, REASONS, STAMPS, age, ageWords, arrange, collapsed, countText, expand, openMin, openWidth, filtered, gather, hangsOnBranch, ignoresIn, ignoresOf, inProject, leadOf, paneTitle, projects, reasonOf, usageRings } = await import("../mods/glass-sidebar/model.js");
const { AWAY, CURRENT, HEADING, OPEN_TIP, REASON, STATUS, checksTip, prTip, stackTip, threadsTip, veil, arc, markSize, ringRadius, RING, initials, projectMark, reviewerFace, ringTone, ringLabel, faceLabel, behindWords, diffWords, issueWords, threadWords, assignedWords, stacked: stackedPull, stackWords, issueBadge, issueLabel, issueTip, prPill, pillWidth, issueWidth } = await import("../mods/glass-sidebar/look.js");
const { BRANCHES, Branches, Checkouts, LINKS, READ, RETRY, WAIT, branchHere, localBranches, pullBranch, readBranches, readLinks, readWorktrees, remoteRepos, remotesOf, repoName } = await import("../mods/glass-sidebar/repos.js");
const { BATCH, CAP, DETAILS, Details, EVERY, LAST, Pulls, MORE, PAGES, PULLS, QUERY, RETRY: SOON, SEARCH, Search, addressedBy, detailOf, detailsQuery, headKey, loginKey, mergeChecks, pullOf, readDetails, readPage, readPull, readSearch, searchOf, shownChecks, keptConflicts, withConflicts, withDetails, withFacts, BOARDS, COLORS, ISSUE_STATES, SCOPE_WAIT, withIssue, HOLD, holding, AT_ONCE: DETAILS_AT_ONCE } = await import("../mods/glass-sidebar/pulls.js");
const { AGE, AVATARS, LIMIT, RETRY: AGAIN } = await import("../mods/glass-sidebar/avatars.js");
const { CHAT, HOSTED, withChats } = await import("../mods/glass-sidebar/chats.js");

const NOW = 1_800_000_000_000;
const pane = (pane, tab, extra = {}) => ({ pane, tab, terminal: `t-${pane}`, title: "", name: null, cwd: "/r/shop", branch: "main", status: null, program: { name: "zsh", key: "shell", shell: true, agent: false }, focused: false, ...extra });
const agent = (extra = {}) => ({ name: "Claude Code", key: "claude", shell: false, agent: true, icon: "icons/claude.svg", tint: true, ...extra });
const tree = (sidebar = {}) => ({ id: "root", type: "row", traffic_lights: [12, 16], children: [
  { id: "sidebar", type: "column", size: { px: 268 }, ...sidebar, children: [] },
  { id: "work", type: "column", children: [] },
] });
const RAIL = { size: { px: 76 } };
const sized = (sidebar, top) => {
  const root = tree(sidebar);
  root.children.unshift({ id: "top-bar", type: "row", children: [{ id: "sidebar-top", type: "block", size: top === undefined ? undefined : { px: top } }] });
  return root;
};
const SHOP = '[null,"/r/shop/.git"]', MAIN = '[null,"/r/shop"]', TREE = '[null,"/wt/shop/feature"]';
const checkouts = { "/r/shop": { repo: SHOP, name: "shop", id: MAIN, main: true, branch: "main" }, "/wt/shop/feature": { repo: SHOP, name: "shop", id: TREE, main: false, branch: "feature" } };
const NOT_GIT = { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" };
const remoteRead = (args, text) => args.length === 2 && args[1] === "-v" ? text : [...new Set(text.split("\n").map((l) => l.split(/\s/)[0]).filter(Boolean))].map((name) => `${name}\n`).join("");
const linksRead = (args, text) => args.join(" ") === `config -z --get-regexp ${LINKS}` ? text : text.replaceAll("\n", " ").replaceAll("\0", "\n");
const porcelain = (hit) => Object.values(repos).filter((r) => r.common === hit.common).sort((a, b) => (b.dir === b.common) - (a.dir === a.common))
  .map((r) => `worktree ${r.top}\0HEAD 0123\0${r.head ? `branch ${r.head}` : "detached"}\0\0`).join("");
const gitAnswer = (args, hit) => {
  if (!hit) return NOT_GIT;
  if (args[0] === "worktree") return { code: 0, stdout: porcelain(hit), stderr: "" };
  if (args[0] === "for-each-ref" && hit.branches) return { code: 0, stdout: hit.branches.map((name) => `refs/heads/${name}\n`).join(""), stderr: "" };
  if (args[0] === "symbolic-ref") return hit.head ? { code: 0, stdout: `${hit.head}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
  if (args[0] === "remote") return { code: 0, stdout: remoteRead(args, hit.remotes ?? ""), stderr: "" };
  if (args[0] === "config") return hit.links ? { code: 0, stdout: linksRead(args, hit.links), stderr: "" } : { code: 1, stdout: "", stderr: "" };
  return { code: 0, stdout: args.includes("--show-toplevel") ? `${hit.top}\n` : `${hit.dir}\n${hit.common}\n`, stderr: "" };
};

const HOME = "/herdr-test-home";
const USER = "/Users/m";
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
let scans, cloneList, notes, appSettings, liveMachines, disk, downloads, faces, repos, looks, asks, prs, searches, pages, found, opened, lookups, threads, copied, livePanes, liveSpaces, liveAgents, liveTerminals, shownProps, shownLayout, shownWindow, commands, overlays, closed, store, writes, order;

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
  scans = [];
  cloneList = "";
  notes = [];
  appSettings = JSON.stringify({ worktrees: { directory: "~/wt" } });
  asks = [];
  prs = {};
  searches = [];
  pages = [];
  found = { me: "mike", mine: [], review: [], total: {} };
  opened = [];
  lookups = [];
  threads = {};
  copied = [];
  liveAgents = [
    { pane: "p1", address: "a-p1", since: NOW - 5 * 60000 },
    { pane: "p3", address: "a-p3", since: NOW - 2 * 3600000 },
    { pane: "p5", address: "a-p5", since: null },
    { pane: "p7", address: "a-p7", since: NOW - 60000 },
  ];
  liveMachines = [{ name: null, layout: "ready" }];
  liveTerminals = [];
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
  globalThis.scrollY = 0;
  globalThis.viewport = 0;
  globalThis.squeeze = undefined;
  globalThis.unlaid = false;
  globalThis.inputs = [];
  disk = new Map();
  downloads = [];
  faces = {};
  Date.now = () => NOW;
  globalThis.host = {
    agents: () => liveAgents,
    checking: () => false,
    layout: () => shownLayout,
    machines: () => liveMachines,
    nextCommand: () => new Promise(() => {}),
    closeOverlay: (id) => closed.push(id),
    appHome: () => HOME,
    home: () => USER,
    scan: async (command, args, options) => {
      scans.push([command, args, options]);
      return { code: 0, stdout: cloneList, stderr: "" };
    },
    notify: (n) => notes.push(n),
    readTextFile: async (path) => (path === `${HOME}/settings.json` ? appSettings : null),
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
      const paged = Object.keys(PAGES).find((k) => args[3] === `query=${PAGES[k]}`);
      if (command === "gh" && args[0] === "api" && paged) {
        pages.push([paged, args, options]);
        const from = Number(args.find((a, i) => args[i - 1] === "-f" && a.startsWith("after="))?.slice(6) ?? 0);
        return { code: 0, stdout: JSON.stringify({ data: { page: githubPage(paged, from) } }), stderr: "" };
      }
      if (command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}`) {
        lookups.push([args, options]);
        const asked = args.filter((a, i) => args[i - 1] === "-f" && /^i\d+=/.test(a)).map((a) => a.split("=")[1]);
        const part = (i) => args[3].split(/ (?=p\d+: node\()/).find((one) => one.startsWith(`p${i}: node(`)) ?? "";
        const factsOf = (id) => {
          const p = [...Object.values(prs).flat().map(asNode), ...found.mine, ...found.review].find((one) => one?.id === id);
          return p && { ...(/\bupdatedAt headRefOid\b/.test(args[3]) && { updatedAt: p.updatedAt, headRefOid: p.headRefOid }), ...(/\breviewDecision\b/.test(args[3]) && { reviewDecision: p.reviewDecision }), author: p.author, latestReviews: p.latestReviews, latestOpinionatedReviews: p.latestOpinionatedReviews, reviewRequests: p.reviewRequests, commits: p.commits, baseRef: p.baseRef, repository: p.repository, pushers: p.pushers };
        };
        const answered = (id, i) => {
          const { starters, ...rest } = threads[id] ?? {}, facts = factsOf(id);
          const timeline = facts && part(i).includes("timelineItems(") && [...found.mine, ...found.review].find((one) => one?.id === id)?.timelineItems;
          return threads[id] || facts ? { ...facts, ...(timeline && { timelineItems: timeline }), ...rest, ...(starters && part(i).includes("starters: reviewThreads(") && { starters }) } : null;
        };
        return { code: 0, stdout: JSON.stringify({ data: Object.fromEntries(asked.map((id, i) => [`p${i}`, answered(id, i)])) }), stderr: "" };
      }
      if (command === "gh" && args[0] === "api") {
        searches.push([args, options]);
        return { code: 0, stdout: JSON.stringify({ data: { viewer: { login: found.me }, mine: githubPage("mine", 0), review: githubPage("review", 0) } }), stderr: "" };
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
    terminals: () => liveTerminals,
    theme: () => new Proxy({}, { get: (_t, k) => (k === "background" ? "#ffffff" : `#${String(k)}`) }),
    updates: () => ({ app: { ready: null, available: null, downloading: false }, mode: "auto" }),
    window: () => shownWindow,
  };
});

const LIGHT = ["id", "number", "isDraft", "title", "url", "headRefName", "baseRefName", "isCrossRepository", "headRepository", "author", "reviewDecision", "updatedAt", "headRefOid", "additions", "deletions", "mergeable", "closingIssuesReferences", "assignees"];
const lighten = (n) => n && typeof n === "object" ? Object.fromEntries(Object.entries(n).filter(([k]) => LIGHT.includes(k))) : n;
const githubPage = (k, from) => {
  const nodes = found[k].slice(from, from + CAP).map(lighten), count = found.total[k] ?? found[k].length;
  return { issueCount: count, pageInfo: { endCursor: nodes.length ? String(from + nodes.length) : null, hasNextPage: nodes.length > 0 && from + nodes.length < count }, nodes };
};

const save = (key, value) => {
  const stamps = store.get(STAMPS) ?? {};
  store.set(key, value);
  store.set(STAMPS, { ...stamps, [key]: (stamps[key] ?? 0) + 1 });
};
const TALL = 100000;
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
  return { view, focus, tick, cx };
}

const AREA = "glass-sidebar-area";
const STACK = "glass-sidebar-stack";
const BELOW = "glass-sidebar-below";
const HEAD_H = 30;
const priorLogs = new WeakMap(), areaSeen = new WeakMap();
const styleIn = (logs, id, key) => logs.get(id)?.find(([k]) => k === key)?.[1] ?? 0;
const blockIn = (logs, id) => {
  const n = logs.get(id)?.find(([k]) => k === "children")?.[1].length ?? 0;
  return n ? styleIn(logs, id, "pt") + styleIn(logs, id, "pb") + n * HEAD_H + (n - 1) * styleIn(logs, id, "gap") : 0;
};
globalThis.rowsView = (logs = priorLogs.get(globalThis.drawn)) => {
  const area = globalThis.viewport;
  if (!logs) return globalThis.unlaid ? 0 : area;
  if (!logs.has(AREA)) return area;
  const floor = globalThis.squeeze === "padding" ? styleIn(logs, "glass-sidebar-rows", "pt") + styleIn(logs, "glass-sidebar-rows", "pb") : 0;
  return Math.max(floor, area - blockIn(logs, STACK) - blockIn(logs, BELOW));
};

function render(view) {
  if (globalThis.drawn === view && globalThis.logs) priorLogs.set(view, globalThis.logs);
  Object.assign(globalThis, { drawn: view, ids: [], texts: [], clicks: new Map(), keys: new Map(), labels: new Map(), tips: new Map(), tracked: [], logs: new Map(), hovers: new Map(), outs: new Map(), moves: new Map() });
  return view.render();
}

function draw(view) {
  const out = render(view), area = globalThis.viewport, sized = globalThis.logs.get(AREA)?.find(([k]) => k === "on_size_change")?.[1];
  if (!sized || !(area > 0) || areaSeen.get(view) === area) return out;
  areaSeen.set(view, area);
  const cx = { notified: 0, notify() { cx.notified++; } };
  sized({ width: 240, height: area }, cx);
  return cx.notified ? render(view) : out;
}

const eventCx = () => { const cx = { stop_propagation() {}, notify() {}, open_url: (url) => opened.push(url), write_to_clipboard: (text) => copied.push(text), spawn: (task) => task(cx) }; return cx; };
const click = (id) => globalThis.clicks.get(id)(null, eventCx());
const press = (view, key) => {
  const handler = [...globalThis.keys.values()][0];
  handler({ key, modifiers: {} }, eventCx());
  draw(view);
};
const before = (a, b) => globalThis.ids.indexOf(a) < globalThis.ids.indexOf(b) && globalThis.ids.includes(a);
const logOf = (c) => (typeof c === "function" ? c.__log : c);
const holds = (log, id) => Array.isArray(log) && log.some(([k, ...a]) => (k === "id" && a[0] === id)
  || ((k === "child" || k === "trigger") && holds(logOf(a[0]), id)) || (k === "children" && a[0].some((c) => holds(logOf(c), id))));
const drawnAt = (container, id) => globalThis.logs.get(container).find(([k]) => k === "children")[1].findIndex((el) => holds(el.__log, id));
const inRow = (id) => holds(globalThis.logs.get("glass-sidebar-filters"), id);
const STICKY = "glass-sidebar-sticky";
const stuck = (id) => holds(globalThis.logs.get(STICKY), id) || holds(globalThis.logs.get(STACK), id);
const fixed = (id) => inRow(id) || stuck(id);
const walk = (view, container, key) => {
  const seen = [];
  for (let moved = true; moved;) {
    const from = globalThis.tracked[0], scrolls = globalThis.scrolled.length;
    press(view, key);
    moved = globalThis.tracked[0] !== from;
    if (!moved) break;
    const id = globalThis.tracked[0], at = drawnAt(container, id);
    seen.push(id);
    if (fixed(id)) {
      assert.equal(at, -1, id);
      assert.equal(globalThis.scrolled.length, scrolls, id);
      continue;
    }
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

test("the control row fills its block, centres the pill in it from top to bottom, so the pill shares the block's centre with the window buttons, and ends it at the block's right edge, which is the open sidebar's", async () => {
  const { view } = await mount("top");
  draw(view);
  const row = globalThis.logs.get("glass-sidebar-top");
  assert.ok(row.some(([k]) => k === "size_full"));
  assert.ok(row.some(([k]) => k === "items_center"));
  assert.ok(row.some(([k]) => k === "justify_end"));
  assert.ok(holds(row, "glass-sidebar-pill-top"));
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

test("while the sidebar is a rail, the control row draws the same pill in the same place, its toggle now expands, the keyboard still reaches it, and drawing changes no size", async () => {
  const controls = ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer"];
  const { view, focus } = await mount("top");
  focus.focus();
  draw(view);
  const open = { ids: globalThis.ids, row: globalThis.logs.get("glass-sidebar-top"), toggle: globalThis.labels.get("glass-sidebar-toggle") };
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(globalThis.ids, open.ids);
  assert.deepEqual(globalThis.logs.get("glass-sidebar-top").filter(([k]) => k !== "child" && k !== "on_key_down"), open.row.filter(([k]) => k !== "child" && k !== "on_key_down"));
  assert.deepEqual(controls.filter((id) => globalThis.ids.includes(id)), controls);
  assert.notEqual(globalThis.labels.get("glass-sidebar-toggle"), open.toggle);
  assert.ok(globalThis.tracked.includes("glass-sidebar-toggle"));
  assert.deepEqual(commands, []);
  press(view, "enter");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
  shownLayout = tree();
  draw(view);
  assert.ok(globalThis.tracked.includes("glass-sidebar-toggle"));
});

test("the sidebar counts as collapsed only while its shown column is narrower than an open one: a hidden or unsized column is not a rail", () => {
  assert.equal(collapsed(tree(RAIL)), true);
  assert.equal(collapsed(tree({ size: { px: 44 } })), true);
  assert.equal(collapsed(tree()), false);
  assert.equal(collapsed(tree({ size: { px: openMin(tree()) } })), false);
  assert.equal(collapsed(tree({ size: { px: openMin(tree()) - 1 } })), true);
  assert.equal(collapsed(tree({ ...RAIL, hidden: true })), false);
  assert.equal(collapsed(tree({ size: undefined })), false);
  assert.equal(collapsed({ id: "root", type: "row", children: [] }), false);
});

const checkoutAt = (p) => checkouts[p.cwd] ?? null;
const gathered = () => gather({ panes: livePanes, spaces: liveSpaces, agents: liveAgents, checkoutOf: checkoutAt });
const MAIN_LINE = `s1:${MAIN}`, TREE_LINE = `s2:${TREE}`;
const shellsOnly = () => { livePanes = livePanes.filter((p) => !p.program?.agent); };
const SPARE_LINE = `s4:${MAIN}`;
const alone = (id, space) => {
  livePanes = livePanes.map((p) => (p.pane === id ? { ...p, tab: `t-${space}` } : p));
  liveSpaces.push({ id: space, name: space, active: false, machine: null, folder: "/r/shop", tabs: [{ id: `t-${space}`, active: true }] });
};
const spare = () => {
  livePanes.push(pane("p8", "d1"));
  liveSpaces.push({ id: "s4", name: "spare", active: false, machine: null, folder: "/r/shop", tabs: [{ id: "d1", active: true }] });
};

test("a space with no agent and no open pull request has one card under Other panes: in a repo it carries the repo's name and a line per checkout, the main checkout's first, then a line under the space's name for panes outside the repo, and an empty space a line of its own, all folded by default", async () => {
  shellsOnly();
  livePanes.unshift(pane("p0", "a1", { cwd: "/wt/shop/feature", branch: "feature" }));
  const { view } = await mount();
  draw(view);
  const shown = ["others", "repo-s1", `line-${MAIN_LINE}`, `line-s1:${TREE}`, "repo-s2", `line-${TREE_LINE}`, "line-s2", "line-s3"];
  shown.forEach((id, i) => assert.ok(i ? before(shown[i - 1], id) : globalThis.ids.includes(id), id));
  assert.equal(globalThis.ids.filter((id) => /^repo-[^-]*$/.test(id ?? "")).length, 2);
  assert.deepEqual(globalThis.ids.filter((id) => id?.startsWith("row-")), []);
  assert.equal(drawnTitle("line-s2"), "blog");
  assert.match(globalThis.labels.get("line-s2"), /blog/);
  assert.doesNotMatch(globalThis.labels.get("line-s2"), /feature/);
  const { cards, feed, agents } = gathered();
  assert.deepEqual(feed, []);
  assert.deepEqual(agents, []);
  assert.deepEqual(cards.map((c) => [c.key, c.name, c.lines.map((l) => [l.id, l.main, l.branch, l.rows.length])]), [
    ["s1", "shop", [[MAIN_LINE, true, "main", 1], [`s1:${TREE}`, false, "feature", 1]]],
    ["s2", "shop", [[TREE_LINE, false, "feature", 1], ["s2", null, null, 1]]],
    ["s3", "notes", [["s3", null, null, 0]]],
  ]);
});

test("each checkout line counts its shells and views by kind and says when it has none", async () => {
  shellsOnly();
  livePanes.push({ pane: "m1", tab: "a1", terminal: null, mod: "files", title: "files", name: null, cwd: "/r/shop", focused: false });
  const { view } = await mount();
  draw(view);
  const { cards } = gathered();
  const [main] = cards[0].lines, [worktree] = cards[1].lines, empty = cards[2].lines[0];
  assert.deepEqual(main.rows.map((r) => r.pane), ["p4", "m1"]);
  assert.deepEqual(worktree.rows.map((r) => r.pane), ["p2"]);
  assert.equal(main.count, countText(main.rows));
  assert.notEqual(main.count, countText(main.rows.filter((r) => r.kind === "shell")));
  assert.equal(empty.count, countText([]));
  assert.notEqual(empty.count, main.count);
  for (const [id, line] of [[`line-${MAIN_LINE}`, main], [`line-${TREE_LINE}`, worktree], ["line-s3", empty]]) {
    assert.ok(globalThis.labels.get(id).includes(line.count), id);
    assert.ok(globalThis.texts.some(([, text]) => text === line.count), id);
  }
});

const spaceOf = (id) => liveSpaces.find((s) => s.tabs.some((t) => t.id === livePanes.find((p) => p.pane === id)?.tab))?.id;
const AGENT = (pane) => `card-space:${spaceOf(pane)}`;
const RAIL_AGENT = (pane) => `rail-agent-space:${spaceOf(pane)}`;
const spread = () => {
  const crew = livePanes.filter((p) => p.program?.agent).map((p) => p.pane);
  livePanes = livePanes.map((p) => (crew.includes(p.pane) ? { ...p, tab: `t${p.pane}` } : p));
  liveSpaces = [...liveSpaces, ...crew.map((id) => ({ id: `s${id}`, name: `work ${id}`, active: false, machine: null, folder: "/r/shop", tabs: [{ id: `t${id}`, active: true }] }))];
};
const sectionIds = () => globalThis.ids.filter((id) => /^section-/.test(id ?? ""));
const sectionOf = (id) => globalThis.ids.slice(0, globalThis.ids.indexOf(id)).findLast((x) => /^(section-|away$|others$)/.test(x ?? ""));
const headingCount = (id) => textsIn(globalThis.logs.get(id)).at(-1);

test("the open sidebar starts with Needs you, Done, Working and Idle sections, each with its count, and a space whose one agent has no pull request has its card under that agent's status, never under Other panes", async () => {
  store.set("glass-sidebar.open", [MAIN_LINE, TREE_LINE, "s2"]);
  spread();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(sectionIds(), ["section-blocked", "section-done", "section-working", "section-idle"]);
  assert.equal(globalThis.ids.find((id) => /^(section-|card-|others$)/.test(id ?? "")), "section-blocked");
  assert.ok(before("section-idle", "others"));
  for (const [pane, section] of [["p1", "blocked"], ["p3", "done"], ["p7", "working"], ["p5", "idle"]]) {
    assert.equal(sectionOf(AGENT(pane)), `section-${section}`, pane);
    assert.equal(headingCount(`section-${section}`), "1", pane);
    assert.ok(!globalThis.ids.includes(`row-${pane}`), pane);
  }
  for (const pane of ["p2", "p4", "p6"]) assert.ok(globalThis.ids.includes(`row-${pane}`), pane);
  livePanes = livePanes.map((p) => (p.pane === "p5" ? { ...p, status: "blocked" } : p));
  draw(view);
  assert.equal(sectionOf(AGENT("p5")), "section-blocked");
  assert.equal(headingCount("section-blocked"), "2");
  assert.ok(!globalThis.ids.includes("section-idle"));
});

test("an agent card shows its title, then its repo and worktree branch with no repo mark, or its space alone outside a repo, carries its status mark, and a click or Enter focuses its pane", async () => {
  livePanes.push(pane("p9", "c1", { status: "working", title: "loose agent", cwd: "/home/u", branch: null, program: agent() }));
  liveSpaces.push({ id: "s4", name: "misc", active: false, machine: null, folder: "/home/u", tabs: [{ id: "c1", active: true }] });
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  const id = AGENT("p7"), [head, place] = kids(faceOf(id)).flatMap(kids);
  assert.ok(holds(head, `${id}-title`));
  assert.equal(drawnTitle(id), "port the parser");
  assert.ok(holds(place, `${id}-checkout`));
  assert.deepEqual(textsIn(place), ["shop", "feature"]);
  assert.deepEqual(svgsIn(place).filter((p) => p === BRANCH), [BRANCH]);
  const main = kids(faceOf(AGENT("p1"))).flatMap(kids)[1];
  assert.ok(textsIn(main).includes("main") && !svgsIn(main).includes(BRANCH));
  const loose = kids(faceOf(AGENT("p9"))).flatMap(kids)[1];
  assert.ok(textsIn(loose).includes("misc") && !holds(loose, `${AGENT("p9")}-checkout`));
  const looks = [];
  for (const status of ["idle", "working", "done", "blocked"]) {
    livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status } : p));
    draw(view);
    looks.push(JSON.stringify(kids(kids(faceOf(id))[0])[0]));
  }
  assert.equal(new Set(looks).size, 4);
  click(id);
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  commands = [];
  for (let i = 0; i < 20 && !globalThis.tracked.includes(id); i++) press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
});

test("a click on a checkout line unfolds its panes under it, and a second click folds it again", async () => {
  shellsOnly();
  const { view } = await mount();
  draw(view);
  click(`line-${TREE_LINE}`);
  draw(view);
  livePanes.push(pane("p8", "b1", { title: "tail", cwd: "/wt/shop/feature", branch: "feature" }));
  draw(view);
  for (const [a, b] of [[`line-${TREE_LINE}`, "row-p2"], ["row-p2", "row-p8"], ["row-p8", "line-s2"]]) assert.ok(before(a, b), `${a} before ${b}`);
  assert.ok(!globalThis.ids.includes("row-p4"));
  click(`line-${TREE_LINE}`);
  draw(view);
  assert.ok(!globalThis.ids.includes("row-p2"));
});

test("the fold is shared state, so it survives a restart and the rail and the hover overlay show the same fold", async () => {
  shellsOnly();
  const { view } = await mount();
  draw(view);
  click(`line-${TREE_LINE}`);
  assert.ok(writes.includes("glass-sidebar.open"));
  const again = (await mount()).view;
  draw(again);
  assert.ok(globalThis.ids.includes("row-p2"));
  shownLayout = tree(RAIL);
  draw((await mount()).view);
  assert.ok(globalThis.ids.includes("rail-row-p2"));
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(globalThis.ids.includes("row-p2"));
});

test("a saved fold that is not a list of ids leaves every checkout folded", async () => {
  shellsOnly();
  store.set("glass-sidebar.open", [TREE_LINE]);
  draw((await mount()).view);
  assert.ok(globalThis.ids.includes("row-p2"));
  for (const saved of [TREE_LINE, { [TREE_LINE]: true }, [7, null]]) {
    store.set("glass-sidebar.open", saved);
    const { view } = await mount();
    draw(view);
    assert.ok(!globalThis.ids.includes("row-p2"), JSON.stringify(saved));
  }
});

test("a line with no panes cannot unfold: a click shows the space it is in instead", async () => {
  const { view } = await mount();
  draw(view);
  click("line-s3");
  assert.deepEqual(commands, [["space.select", { id: "s3" }]]);
  assert.ok(!writes.includes("glass-sidebar.open"));
});

test("a click on a row of an unfolded line shows that pane's space and tab and focuses the pane", async () => {
  shellsOnly();
  store.set("glass-sidebar.open", [TREE_LINE, "s2"]);
  const { view } = await mount();
  draw(view);
  click("row-p2");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p2" }]]);
  commands = [];
  click("row-p6");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p6" }]]);
});

test("the keyboard walks the heading, lines and rows: Down moves, Right unfolds a checkout, Left folds it, Enter shows a pane, Up from the heading leaves", async () => {
  livePanes = livePanes.filter((p) => !p.program?.agent);
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
  press(view, "up");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "up" }]);
  press(view, "down");
  assert.ok(globalThis.tracked.includes("others"));
  press(view, "down");
  assert.ok(globalThis.tracked.includes(`line-${MAIN_LINE}`));
  press(view, "down");
  assert.ok(globalThis.tracked.includes(`line-${TREE_LINE}`));
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), [TREE_LINE]);
  press(view, "down");
  assert.ok(globalThis.tracked.includes("row-p2"));
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
  press(view, "up");
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.open"), []);
  assert.ok(globalThis.scrolled.length > 0);
});

test("each keyboard move in the list scrolls the card, line or row it lands on into view by its place among the drawn cards, heading, lines and rows", async () => {
  prs.feature = [open(412)];
  livePanes.push(pane("p8", "d1"));
  liveSpaces.push({ id: "s4", name: "spare", active: false, machine: null, folder: "/r/shop", tabs: [{ id: "d1", active: true }] });
  store.set("glass-sidebar.open", [`s4:${MAIN}`]);
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes(FILTER_ROW));
  const down = walk(view, "glass-sidebar-rows", "down");
  assert.deepEqual(down, [PROJECT_PILL, WT_BUTTON, "section-blocked", AGENT("p1"), "section-working", CARD, "others", "line-s3", `line-s4:${MAIN}`, "row-p8"]);
  assert.ok(drawnAt("glass-sidebar-rows", `line-s4:${MAIN}`) > drawnAt("glass-sidebar-rows", "repo-s4"));
  assert.ok(drawnAt("glass-sidebar-rows", "repo-s4") > drawnAt("glass-sidebar-rows", "others"));
  const up = walk(view, "glass-sidebar-rows", "up");
  assert.deepEqual(up.slice(-5), [AGENT("p1"), "section-blocked", WT_BUTTON, PROJECT_PILL, FILTER_ROW]);
});

test("a plain terminal has no status, so it counts as a shell on its line", async () => {
  shellsOnly();
  const { rows, cards } = gathered();
  const terminal = rows.find((r) => r.pane === "p6");
  assert.equal(terminal.status, "idle");
  assert.equal(terminal.kind, "shell");
  const line = cards.find((c) => c.key === "s2").lines.find((l) => l.id === "s2");
  assert.equal(line.count, countText([terminal]));
});

test("the Other panes heading shows only while a pane or an empty space sits outside every open pull request's checkout", async () => {
  prs.feature = [open(412)];
  liveSpaces = [liveSpaces[1]];
  livePanes = livePanes.filter((p) => p.cwd === "/wt/shop/feature");
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes(CARD));
  assert.ok(!globalThis.ids.includes("others"));
  livePanes.push(pane("p9", "b1", { cwd: "/home/u", branch: null }));
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes("others"));
  livePanes.push(pane("p10", "c1", { cwd: "/home/u", branch: null }));
  liveSpaces.push({ id: "s4", name: "misc", active: false, machine: null, folder: "/home/u", tabs: [{ id: "c1", active: true }] });
  await tick();
  draw(view);
  assert.ok(before(CARD, "others") && before("others", "line-s4"));
});

const kids = (log) => log.flatMap(([k, ...a]) => (k === "child" || k === "trigger" ? [logOf(a[0])] : k === "children" ? a[0].map(logOf) : [])).filter(Array.isArray);
const textsIn = (log) => [...log.flatMap(([k, ...a]) => (k === "child" && typeof a[0] === "string" ? [a[0]] : [])), ...kids(log).flatMap(textsIn)];
const svgsIn = (log) => [...log.filter(([k]) => k === "svg").map(([, path]) => path), ...kids(log).flatMap(svgsIn)];
const BRANCH = "mods/workspace-chrome/git-branch.svg";
const isLine = (id) => /^line-/.test(id ?? "") && !/-(title|full)$/.test(id);
const inRepo = (pane) => {
  store.set("glass-sidebar.open", globalThis.ids.filter(isLine).map((id) => id.slice(5)));
  draw(globalThis.drawn);
  if (globalThis.ids.includes(AGENT(pane))) return globalThis.ids.includes(`${AGENT(pane)}-checkout`);
  const at = globalThis.ids.indexOf(`row-${pane}`);
  assert.ok(at >= 0, pane);
  return /^line-\w+:\[/.test(globalThis.ids.slice(0, at).findLast(isLine));
};

test("a main checkout's line shows a dot and a worktree's line the branch glyph, each before its branch, under the repo's mark and name, and a line outside a repo shows its space's mark and name", async () => {
  shellsOnly();
  const { view } = await mount();
  draw(view);
  const line = (id) => globalThis.logs.get(`line-${id}`);
  assert.equal(drawnTitle(`line-${MAIN_LINE}`), "main");
  assert.equal(drawnTitle(`line-${TREE_LINE}`), "feature");
  assert.equal(drawnTitle("line-s2"), "blog");
  assert.ok(svgsIn(line(TREE_LINE)).includes(BRANCH));
  assert.ok(!svgsIn(line(MAIN_LINE)).includes(BRANCH));
  assert.ok(!svgsIn(line("s2")).includes(BRANCH));
  assert.notEqual(JSON.stringify(kids(kids(line(MAIN_LINE))[0])[1]), JSON.stringify(kids(kids(line(TREE_LINE))[0])[1]));
  assert.deepEqual(textsIn(globalThis.logs.get("repo-s1")), ["S", "shop"]);
  assert.ok(textsIn(line("s2")).includes("B"));
});

test("a checkout line whose panes report no branch shows the branch git names, or a detached state when git names none, and never the checkout's folder", async () => {
  shellsOnly();
  livePanes = livePanes.map((p) => (p.cwd === "/wt/shop/feature" ? { ...p, branch: null, cwd: "/wt/shop/spare" } : p));
  repos["/wt/shop/spare"] = { top: "/wt/shop/spare", dir: "/r/shop/.git/worktrees/spare", common: "/r/shop/.git", head: "refs/heads/topic" };
  const id = `line-s2:${JSON.stringify([null, "/wt/shop/spare"])}`;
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
  const markOf = () => gathered().rows.find((r) => r.pane === "p7").card;
  assert.equal(markOf().space, "s1");
  assert.equal(markOf().key, SHOP);
  shellsOnly();
  assert.equal(gathered().cards.find((c) => c.key === "s2").space, "s1");
  assert.deepEqual(gathered().cards.find((c) => c.key === "s2").lines.map((l) => l.id), [TREE_LINE, "s2"]);
  delete checkouts["/r/shop"];
  try {
    assert.equal(gathered().rows.find((r) => r.pane === "p2").card.space, "s2");
    assert.equal(gathered().cards.find((c) => c.key === "s2").space, "s2");
  } finally {
    checkouts["/r/shop"] = { repo: SHOP, name: "shop", id: MAIN, main: true, branch: "main" };
  }
});

test("spoken labels name the repo and the worktree's branch, or the main checkout's branch alone, or only the space outside a repo, a rail pane and a rail agent tile keep their label, and the rail card names both branches", async () => {
  livePanes = livePanes.map((p) => (p.cwd === "/r/shop" ? { ...p, branch: "trunk" } : p));
  repos["/r/shop"].head = "refs/heads/trunk";
  store.set("glass-sidebar.open", [MAIN_LINE, TREE_LINE, "s2"]);
  spread();
  const { view } = await mount();
  draw(view);
  const label = (id) => globalThis.labels.get(id);
  for (const id of [AGENT("p7"), AGENT("p5"), "row-p2", `line-${TREE_LINE}`]) {
    assert.match(label(id), /shop/, id);
    assert.match(label(id), /feature/, id);
  }
  for (const id of [AGENT("p1"), "row-p4", `line-${MAIN_LINE}`]) {
    assert.match(label(id), /shop/, id);
    assert.match(label(id), /trunk/, id);
    assert.doesNotMatch(label(id), /feature/, id);
  }
  assert.match(label("row-p6"), /blog/);
  assert.doesNotMatch(label("row-p6"), /shop|feature/);
  const open = label(AGENT("p7")), row = label("row-p2");
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(label(RAIL_AGENT("p7")), open);
  assert.equal(label("rail-row-p2"), row);
  assert.match(label("rail-card-s1"), /trunk/);
  assert.match(label("rail-card-s2"), /feature/);
});

test("a pane in the main checkout and one in a worktree of the same repo, alike in all else, get different spoken labels, and so do their lines", async () => {
  repos["/wt/shop/feature"].head = "refs/heads/main";
  livePanes = [
    pane("p1", "a1", { title: "same" }),
    pane("p2", "b1", { title: "same", cwd: "/wt/shop/feature" }),
    pane("p8", "a1", { status: "blocked", title: "same", program: agent() }),
    pane("p9", "b1", { status: "blocked", title: "same", cwd: "/wt/shop/feature", program: agent() }),
  ];
  spread();
  store.set("glass-sidebar.open", [MAIN_LINE, TREE_LINE]);
  const { view } = await mount();
  draw(view);
  const label = (id) => globalThis.labels.get(id);
  assert.notEqual(label("row-p1"), label("row-p2"));
  assert.notEqual(label(AGENT("p8")), label(AGENT("p9")));
  assert.notEqual(label(`line-${MAIN_LINE}`), label(`line-${TREE_LINE}`));
});

test("in the rail each space's card shows one bar per checkout", async () => {
  shellsOnly();
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => id?.startsWith("rail-bar-")), [`rail-bar-${MAIN_LINE}`, `rail-bar-${TREE_LINE}`, "rail-bar-s2", "rail-bar-s3"]);
});

test("each place is asked of git once, on its own machine, five reads per place each with a time limit shorter than Herdr's default, and a mod pane asks where its space's first terminal is", async () => {
  liveSpaces[1].machine = "studio";
  shellsOnly();
  livePanes.push({ pane: "m1", tab: "a1", terminal: null, mod: "files", title: "files", name: null, focused: false });
  livePanes.push({ pane: "m2", tab: "c1", terminal: null, mod: "files", title: "files", name: null, focused: false });
  liveSpaces[2].tabs = [{ id: "c1", active: true }];
  const { view, tick } = await mount();
  const asked = looks.map(([command, args, { cwd, on }]) => [command, args.at(-1), cwd, on]);
  assert.deepEqual(asked.filter(([, flag]) => flag === "--show-toplevel").map(([, , cwd, on]) => [cwd, on]).sort(), [
    ["/home/u", "studio"], ["/n", null], ["/r/shop", null], ["/wt/shop/feature", "studio"],
  ]);
  assert.equal(asked.length, 20);
  for (const cwd of ["/home/u", "/n", "/r/shop", "/wt/shop/feature"]) {
    assert.deepEqual(asked.filter((a) => a[2] === cwd).map(([, flag]) => flag).sort(), ["--git-common-dir", "--show-toplevel", "-v", "HEAD", LINKS].sort(), cwd);
  }
  assert.ok(asked.every(([command]) => command === "git"));
  assert.ok(WAIT > 0 && WAIT < 30000);
  assert.ok(looks.every(([, , options]) => options.timeout === WAIT));
  await tick();
  await tick();
  assert.deepEqual(looks.slice(20).map(([command, args, { cwd, on, timeout }]) => [command, args, cwd, on, timeout]).sort(), [
    ["git", ["config", "-z", "--get-regexp", LINKS], "/r/shop", null, WAIT],
    ["git", ["config", "-z", "--get-regexp", LINKS], "/wt/shop/feature", "studio", WAIT],
    ["git", ["remote", "-v"], "/r/shop", null, WAIT],
    ["git", ["remote", "-v"], "/wt/shop/feature", "studio", WAIT],
    ["git", ["worktree", "list", "--porcelain", "-z"], "/r/shop", null, WAIT],
    ["git", ["worktree", "list", "--porcelain", "-z"], "/wt/shop/feature", "studio", WAIT],
  ]);
  draw(view);
  assert.ok(globalThis.ids.includes(`line-s2:${JSON.stringify(["studio", "/wt/shop/feature"])}`));
  assert.ok(globalThis.ids.includes("repo-s2"));
  assert.ok(inRepo("p2"));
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
  assert.ok(!inRepo("p4"));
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
  assert.ok(inRepo("p4"));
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
    assert.ok(!inRepo("p4"));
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
    assert.ok(inRepo("p4"));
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
  assert.ok(inRepo("p8"));
  assert.ok(!inRepo("p4"));
  assert.equal(askedAt("/r/shop"), 1);
  assert.equal(git.waiting(), 5);
  git.release("/r/shop");
  await settle();
  await tick();
  draw(view);
  assert.ok(inRepo("p4"));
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
  assert.equal(git.waiting(), 30);
  await tick();
  assert.equal(asking().length, 6);
  git.release(asking()[0]);
  await settle();
  await tick();
  assert.equal(asking().length, 7);
  assert.equal(git.waiting(), 30);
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
  assert.equal(git.waiting(), 30);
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
  for (const p of livePanes) assert.ok(!inRepo(p.pane), p.pane);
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

const open = (number, extra = {}) => ({ id: `PR_${number}`, number, isDraft: false, headRefName: "feature", headRefOid: "c0ffee", baseRefName: "main", isCrossRepository: false, closingIssuesReferences: [], assignees: [], author: { login: "mike" }, reviewRequests: [], latestReviews: [], reviewDecision: "",
  title: "Port the parser", statusCheckRollup: [], additions: 12, deletions: 3, mergeable: "MERGEABLE", updatedAt: new Date(NOW - 3600000).toISOString(), url: `https://github.com/acme/shop/pull/${number}`, ...extra });
const ZERO = "0001-01-01T00:00:00Z";
const trunked = (n, name = "main") => ({ ...n, updatedAt: new Date(NOW - 3600000).toISOString(), headRefOid: "c0ffee", repository: { trunk: { name } } });
const asRun = (c) => (!c || typeof c !== "object" ? c : (({ workflowName, startedAt, event, ...rest }) => (rest.__typename === "StatusContext" ? { ...rest, createdAt: startedAt }
  : { ...rest, startedAt: startedAt === ZERO ? null : startedAt, checkSuite: { workflowRun: workflowName || event ? { ...(event && { event }), workflow: { name: workflowName } } : null } }))(c));
const whole = (list) => (Array.isArray(list) ? { totalCount: list.length, nodes: list } : list);
const asNode = (p) => p && typeof p === "object" ? { ...p, latestReviews: whole(p.latestReviews), latestOpinionatedReviews: whole(p.latestOpinionatedReviews ?? []),
  reviewRequests: whole(Array.isArray(p.reviewRequests) ? p.reviewRequests.map((r) => ({ requestedReviewer: r })) : p.reviewRequests), assignees: whole(p.assignees),
  closingIssuesReferences: { nodes: p.closingIssuesReferences }, commits: { nodes: [{ commit: { statusCheckRollup: Array.isArray(p.statusCheckRollup) ? { contexts: whole(p.statusCheckRollup.map(asRun)) } : {} } }] } } : p;
const node = (number, extra = {}) => {
  const { reviewRequests = [{ __typename: "User", login: "mike" }], ...rest } = { ...open(number, { author: { login: "sam" } }), ...extra };
  return asNode({ ...rest, reviewRequests });
};
const review = (login, state) => ({ author: { login }, state });
const viaPage = (n) => {
  const pr = readPage(JSON.stringify({ data: { page: { issueCount: 1, nodes: [lighten(n)], pageInfo: { hasNextPage: false } } } })).list[0];
  return withDetails(pr, readDetails(JSON.stringify({ data: { p0: n } }), [pr], "mike")[pr.url]?.facts ?? null);
};
const viaSearch = (n) => {
  const pr = readSearch(JSON.stringify({ data: { viewer: { login: "mike" }, mine: { issueCount: 1, nodes: [lighten(n)] }, review: { issueCount: 0, nodes: [] } } })).mine[0];
  return withDetails(pr, readDetails(JSON.stringify({ data: { p0: n } }), [pr], "mike")[pr.url]?.facts ?? null);
};
const ruled = ({ classic = null, update = null, rules = [], total } = {}) => ({ branchProtectionRule: classic, refUpdateRule: update === null ? null : { requiredApprovingReviewCount: update }, rules: { totalCount: total ?? rules.length, nodes: rules } });
const mustRule = (...names) => ({ type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: names.map((name) => ({ context: name })) } });
const gate = ({ pushers = [], pushersTotal, trunk = {}, ...base } = {}) => ({ baseRef: ruled(base), repository: { defaultBranchRef: ruled(trunk) },
  pushers: { totalCount: pushersTotal ?? pushers.length, nodes: pushers } });
const FOUR = { latestReviews: [review("ada", "APPROVED"), review("bob", "CHANGES_REQUESTED"), review("cy", "COMMENTED")], reviewRequests: [{ __typename: "User", login: "dee" }] };
const FEATURE_PR = headKey(SHOP, "feature");
const CARD = "card-space:s2";
const without = (log, ...keys) => JSON.stringify(log.filter(([k]) => !["id", ...keys].includes(k)));
const marks = (id) => globalThis.ids.filter((one) => one?.startsWith(`${id}-pr`) || one?.startsWith(`${id}-face-`));

const FILTER_ROW = "glass-sidebar-filter";
const PROJECT_PILL = "glass-sidebar-project";
const WT_BUTTON = "glass-sidebar-worktree";
const cardIds = () => globalThis.ids.filter((id) => /^card-(\[|space:)/.test(id ?? "") && !id.slice(5).includes("-") && globalThis.ids.includes(`${id}-pr`));

test("a checkout whose branch has an open pull request gets a card whose pill holds only its number, and a checkout with none gets no card", async () => {
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [CARD]);
  const text = textsIn(globalThis.logs.get(`${CARD}-pr`)).join("");
  assert.match(text, /412/);
  assert.doesNotMatch(text, /\p{L}/u);
  for (const line of [MAIN, "s2"]) assert.deepEqual(marks(`line-${line}`), [], line);
  assert.ok(!globalThis.ids.includes(`${CARD}-faces`));
});

test("a draft pull request's pill is drawn apart from a ready one's, and its spoken label says which with the number", async () => {
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = `${CARD}-pr`;
  const ready = without(globalThis.logs.get(id), "accessibility_label");
  const readyLabel = globalThis.labels.get(id);
  assert.match(readyLabel, /412/);
  prs.feature = [open(412, { isDraft: true })];
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.notEqual(without(globalThis.logs.get(id), "accessibility_label"), ready);
  assert.match(globalThis.labels.get(id), /412/);
  assert.notEqual(globalThis.labels.get(id), readyLabel);
});

test("every reviewer face, of the same status as its neighbour or not, is its own entry in the faces row with its own ring, every entry after the first has a parting of its own and the first has none, and no entry holds another reviewer's face, ring or parting", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED"), review("bob", "APPROVED"), review("cy", "COMMENTED")] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const entries = kids(globalThis.logs.get(`${CARD}-faces`));
  assert.equal(entries.length, 3);
  entries.forEach((entry, i) => {
    assert.deepEqual([0, 1, 2].filter((n) => holds(entry, `${CARD}-face-${n}`)), [i]);
    assert.deepEqual([0, 1, 2].filter((n) => holds(entry, `${CARD}-face-${n}-ring`)), [i]);
    assert.deepEqual([0, 1, 2].filter((n) => holds(entry, `${CARD}-face-${n}-gap`)), i ? [i] : []);
  });
  const shown = [0, 1, 2].map((i) => without(globalThis.logs.get(`${CARD}-face-${i}-ring`)));
  assert.ok(shown[0] === shown[1] && shown[1] !== shown[2]);
});

test("each reviewer shows as a face whose ring, a plain ring with nothing in it, tells approved, changes requested, commented and waiting apart, with a spoken label naming the reviewer and the state", async () => {
  prs.feature = [open(412, FOUR)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const faces = [0, 1, 2, 3].map((i) => `${CARD}-face-${i}`);
  assert.deepEqual(globalThis.ids.filter((id) => /-face-\d+$/.test(id ?? "") && id.startsWith(CARD)), faces);
  assert.equal(new Set(faces.map((id) => without(globalThis.logs.get(`${id}-ring`)))).size, 4);
  faces.forEach((id) => assert.ok(!globalThis.logs.get(`${id}-ring`).some(([k]) => k === "child" || k === "children"), id));
  faces.forEach((id, i) => {
    const name = ["ada", "bob", "cy", "dee"][i];
    assert.match(globalThis.labels.get(id), new RegExp(name), id);
  });
  assert.equal(new Set(faces.map((id, i) => globalThis.labels.get(id).replace(["ada", "bob", "cy", "dee"][i], ""))).size, 4);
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
  for (const title of [undefined, null, "", "  ", 7]) assert.equal(one([open(1, { title })]), null, JSON.stringify(title));
  assert.equal(one([]), null);
  assert.throws(() => readPull("{}", "feature"));
  assert.throws(() => readPull("not json", "feature"));
});

const run_ = (conclusion, status = "COMPLETED") => ({ __typename: "CheckRun", status, conclusion });
const context = (state) => ({ __typename: "StatusContext", state });

test("a pull request's checks pass only when every check and status passed, fail when any failed, run while any is unfinished, are none with a list read empty, and are unknown when no list was read", () => {
  const checks = (statusCheckRollup) => viaSearch(mine(7, { statusCheckRollup })).checks;
  assert.equal(checks([run_("SUCCESS"), run_("SKIPPED"), run_("NEUTRAL"), context("SUCCESS")]), "passing");
  for (const failed of [run_("FAILURE"), run_("TIMED_OUT"), run_("CANCELLED"), run_("ACTION_REQUIRED"), run_("STARTUP_FAILURE"), context("FAILURE"), context("ERROR")]) {
    assert.equal(checks([run_("SUCCESS"), failed, run_(null, "IN_PROGRESS")]), "failing", JSON.stringify(failed));
  }
  for (const open_ of [run_(null, "IN_PROGRESS"), run_(null, "QUEUED"), context("PENDING"), context("EXPECTED"), null, run_("STALE")]) {
    assert.equal(checks([run_("SUCCESS"), open_]), "running", JSON.stringify(open_));
  }
  assert.equal(checks([]), "none");
  for (const none of [null, undefined, "SUCCESS"]) assert.equal(checks(none), null, JSON.stringify(none));
});

test("a pull request's review follows GitHub's decision, and without one, changes requested by any reviewer outrank an approval, which the branch read alone never takes as approved", () => {
  const reviewOf = (extra) => readPull(JSON.stringify([open(1, extra)]), "feature").review;
  assert.equal(reviewOf({ reviewDecision: "APPROVED" }), null);
  assert.equal(reviewOf({ reviewDecision: "CHANGES_REQUESTED" }), "changes");
  assert.equal(reviewOf({ reviewDecision: "REVIEW_REQUIRED", latestReviews: [review("ada", "APPROVED")] }), null);
  assert.equal(reviewOf({ reviewDecision: "", latestReviews: [review("ada", "APPROVED")] }), null);
  assert.equal(reviewOf({ reviewDecision: null, latestReviews: [review("ada", "APPROVED"), review("bob", "CHANGES_REQUESTED")] }), "changes");
  assert.equal(reviewOf({ reviewDecision: "", latestReviews: [review("ada", "COMMENTED")] }), null);
});

test("a pull request keeps its title, its lines added and removed, whether GitHub reports conflicts, reads a mergeable state GitHub has not worked out as unknown, and when it last changed, and drops a count or time it cannot read", () => {
  const pr = readPull(JSON.stringify([open(1, { additions: 412, deletions: 88, mergeable: "CONFLICTING" })]), "feature");
  assert.deepEqual([pr.title, pr.additions, pr.deletions, pr.conflicts, pr.updated], ["Port the parser", 412, 88, true, NOW - 3600000]);
  assert.equal(readPull(JSON.stringify([open(1, { mergeable: "MERGEABLE" })]), "feature").conflicts, false);
  for (const mergeable of ["UNKNOWN", null, undefined]) assert.equal(readPull(JSON.stringify([open(1, { mergeable })]), "feature").conflicts, null, String(mergeable));
  const odd = readPull(JSON.stringify([open(1, { additions: -1, deletions: "8", updatedAt: "yesterday" })]), "feature");
  assert.deepEqual([odd.additions, odd.deletions, odd.updated], [null, null, null]);
  assert.deepEqual(pullOf({ [FEATURE_PR]: pr }, SHOP, "feature"), { ...pr, reviewers: [] });
  const shared = pullOf({ [FEATURE_PR]: { ...pr, review: "maybe", checks: "green", additions: 1.5, conflicts: "yes", updated: "now" } }, SHOP, "feature");
  assert.deepEqual([shared.review, shared.checks, shared.additions, shared.conflicts, shared.updated], [null, null, null, null, null]);
  assert.equal(pullOf({ [FEATURE_PR]: { ...pr, conflicts: false } }, SHOP, "feature").conflicts, false);
  assert.equal(pullOf({ [FEATURE_PR]: { ...pr, title: "" } }, SHOP, "feature"), null);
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

test("a checkout whose only pane is a mod pane with no branch of its own asks gh about the branch git names, and gets its card when that branch has an open pull request", async () => {
  repos["/wt/shop/login"] = { top: "/wt/shop/login", dir: "/r/shop/.git/worktrees/login", common: "/r/shop/.git", head: "refs/heads/login-flow-overhaul" };
  liveSpaces[2].tabs = [{ id: "c1", active: true }];
  liveSpaces[2].folder = "/wt/shop/login";
  livePanes.push({ pane: "m1", tab: "c1", terminal: null, mod: "agent-chat", title: "chat", name: null, focused: false, cwd: null, branch: null });
  prs["login-flow-overhaul"] = [open(77, { headRefName: "login-flow-overhaul", title: "Login flow overhaul" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const ask = asks.find(([args]) => args.includes("--head=login-flow-overhaul"));
  assert.ok(ask);
  assert.equal(ask[1].cwd, "/wt/shop/login");
  const card = "card-space:s3";
  assert.ok(globalThis.ids.includes(card));
  assert.ok(!globalThis.ids.includes("row-m1"));
  assert.match(globalThis.labels.get(card), /#77/);
  click(card);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "m1" }]);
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
  assert.ok(globalThis.ids.includes(CARD) && !globalThis.ids.includes(`${CARD}-pr`));
  assert.deepEqual(cardIds(), []);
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
  assert.ok(globalThis.ids.includes(`${CARD}-pr`));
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

test("a checkout's panes all join the pull request of the branch its first branch-reporting pane names, or git's branch when none reports one, never one of another branch a pane in it reports", () => {
  const c = checkouts["/wt/shop/feature"], spaces = [{ id: "s1", name: "shop", tabs: [{ id: "a1" }] }];
  const pulls = { old: { number: 9, draft: false, title: "Old", reviewers: [] } };
  const feedOf = (ps) => gather({ panes: ps, spaces, agents: [], checkoutOf: () => c, pullOf: (repo, branch) => (repo === SHOP ? pulls[branch] ?? null : null) });
  const two = [pane("p1", "a1", { cwd: "/wt/shop/feature", branch: "feature" }), pane("p2", "a1", { cwd: "/wt/shop/feature", branch: "old" })];
  let found = feedOf(two);
  assert.deepEqual(found.feed, []);
  assert.deepEqual(found.cards.flatMap((c) => c.rows).map((r) => [r.pane, r.branch]), [["p1", "feature"], ["p2", "feature"]]);
  assert.deepEqual(found.checkouts.map((e) => e.branch), ["feature"]);
  pulls.feature = { number: 412, draft: false, title: "Port the parser", reviewers: [] };
  found = feedOf(two);
  assert.deepEqual(found.feed.map((card) => [card.pr.number, card.rows.map((r) => r.pane)]), [[412, ["p1", "p2"]]]);
  found = feedOf(two.map((p) => ({ ...p, branch: null })));
  assert.deepEqual(found.feed.map((card) => [card.pr.number, card.branch]), [[412, "feature"]]);
});

const branchFailures = [
  ["gh is missing or the machine is away", async () => { throw new Error("spawn gh ENOENT"); }],
  ["gh runs past its time limit", async () => { throw new Error("timed out"); }],
  ["gh is stopped at its time limit and exits with no code", async () => ({ code: null, stdout: "", stderr: "" })],
  ["gh is signed out or the folder has no GitHub remote", async () => ({ code: 1, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login" })],
  ["gh answers with something that is not JSON", async () => ({ code: 0, stdout: "<html>", stderr: "" })],
  ["gh answers with JSON that is not a list", async () => ({ code: 0, stdout: JSON.stringify({ number: 412 }), stderr: "" })],
];

const failBranch = (answer) => {
  let failing = true;
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[0] === "pr" && args.includes("--head=feature") && failing
    ? (asks.push([args, options]), answer())
    : real(command, args, options)))(globalThis.host.exec);
  return () => { failing = false; };
};

const readsOf = (branch) => asks.filter(([args]) => args.includes(`--head=${branch}`)).length;

for (const [why, answer] of branchFailures) {
  test(`when ${why} after a good branch read, the card keeps its pull request, the shared pull requests stay, and no error shows`, async () => {
    prs.feature = [open(412, FOUR)];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.ok(globalThis.ids.includes(`${CARD}-pr`));
    const good = structuredClone(store.get(PULLS));
    const shown = marks(CARD).sort();
    failBranch(answer);
    Date.now = () => NOW + EVERY;
    await tick();
    draw(view);
    assert.equal(readsOf("feature"), 2);
    assert.deepEqual(cardIds(), [CARD]);
    assert.deepEqual(marks(CARD).sort(), shown);
    assert.ok(!globalThis.ids.includes(`line-${TREE}`));
    assert.deepEqual(store.get(PULLS), good);
    assert.ok(!globalThis.texts.some(([, text]) => /gh|auth|ENOENT|html|timed/i.test(text)));
  });

  test(`when ${why}, that branch is read again after the short wait, well before the regular interval, while other branches keep the regular interval, and a good answer brings it back`, async () => {
    prs.feature = [open(412)];
    const { tick } = await mount();
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [1, 1]);
    const recover = failBranch(answer);
    Date.now = () => NOW + EVERY;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [2, 2]);
    assert.ok(SOON <= EVERY / 2);
    Date.now = () => NOW + EVERY + SOON - 1;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [2, 2]);
    Date.now = () => NOW + EVERY + SOON;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [3, 2]);
    recover();
    Date.now = () => NOW + EVERY + 2 * SOON;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [4, 2]);
    Date.now = () => NOW + EVERY + 3 * SOON;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [4, 2]);
    Date.now = () => NOW + 2 * EVERY;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [4, 3]);
    Date.now = () => NOW + 2 * EVERY + 2 * SOON - 1;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [4, 3]);
    Date.now = () => NOW + 2 * EVERY + 2 * SOON;
    await tick();
    assert.deepEqual([readsOf("feature"), readsOf("main")], [5, 3]);
  });
}

test("when the first branch read fails, the sidebar shows no pull request card and no error, and the branch's space keeps its card with no pull request", async () => {
  prs.feature = [open(412, FOUR)];
  failBranch(branchFailures[0][1]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(readsOf("feature"), 1);
  assert.deepEqual(cardIds(), []);
  assert.deepEqual(marks(CARD), []);
  assert.ok(globalThis.ids.includes(CARD) && !globalThis.ids.includes(`${CARD}-pr`));
  assert.ok(!Object.hasOwn(store.get(PULLS) ?? {}, FEATURE_PR));
  assert.doesNotMatch(globalThis.labels.get(CARD), /412/);
});

for (const failed of [false, true]) {
  test(`a good branch read that finds no open pull request removes it from the card${failed ? ", also after a failed read kept it" : ""}`, async () => {
    prs.feature = [open(412, FOUR)];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.ok(globalThis.ids.includes(`${CARD}-pr`));
    let at = NOW + EVERY;
    if (failed) {
      const recover = failBranch(branchFailures[0][1]);
      Date.now = () => at;
      await tick();
      draw(view);
      assert.ok(globalThis.ids.includes(`${CARD}-pr`));
      recover();
      at += SOON;
    }
    prs.feature = [];
    Date.now = () => at;
    await tick();
    draw(view);
    assert.equal(readsOf("feature"), failed ? 3 : 2);
    assert.deepEqual(cardIds(), []);
    assert.deepEqual(marks(CARD), []);
    assert.ok(globalThis.ids.includes(CARD) && !globalThis.ids.includes(`${CARD}-pr`));
    assert.ok(!Object.hasOwn(store.get(PULLS), FEATURE_PR));
    assert.doesNotMatch(globalThis.labels.get(CARD), /412/);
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
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [{ name: "ada", state: "approved" }] } });
  shownLayout = tree(RAIL);
  const { view, tick } = await mount("peek");
  await tick();
  draw(view);
  assert.deepEqual(asks, []);
  assert.ok(globalThis.ids.includes(`${CARD}-pr`));
  assert.ok(globalThis.ids.includes(`${CARD}-face-0`));
});

test("a shared pull request entry that is not one the sidebar wrote shows nothing, and a reviewer in an unknown state shows no face", async () => {
  shownLayout = tree(RAIL);
  const draw412 = async (entry) => {
    save(PULLS, { [FEATURE_PR]: entry });
    const { view } = await mount("peek");
    draw(view);
  };
  for (const entry of [{ number: "412", draft: false, title: "T" }, { number: 412, title: "T" }, { number: -1, draft: true, title: "T" }, { number: 412, draft: false }, null, "412"]) {
    await draw412(entry);
    assert.ok(globalThis.ids.includes(CARD) && !globalThis.ids.includes(`${CARD}-pr`), JSON.stringify(entry));
    assert.deepEqual(cardIds(), [], JSON.stringify(entry));
  }
  await draw412({ number: 412, draft: false, title: "Port the parser", reviewers: [{ name: "ada", state: "approved" }, { name: "bob", state: "merged" }, { name: 3, state: "approved" }, null] });
  assert.deepEqual(marks(CARD).sort(), [`${CARD}-face-0`, `${CARD}-face-0-ring`, `${CARD}-face-0-tip`, `${CARD}-pr`]);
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
  prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
  const held = holdDownloads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  assert.equal(held.length, 1);
  draw(view);
  assert.ok(globalThis.ids.includes(CARD));
  assert.equal(picture(`${CARD}-face-0`), null);
  assert.equal(letters(`${CARD}-face-0`), "A");
  held[0]();
  await settle();
  draw(view);
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(letters(`${CARD}-face-0`), "A");
  assert.match(globalThis.labels.get(`${CARD}-face-0`), /ada/);
  assert.ok(globalThis.ids.includes(`${CARD}-face-0-ring`));
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.png`]);
  assert.deepEqual([...disk.get(`${FOLDER}/ada.png`)], PNG);
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  await peek.tick();
  draw(peek.view);
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
  assert.equal(downloads.length, 1);
});

test("only a few avatars download at once, a login waiting for its download is not asked again, and the next starts when one ends", async () => {
  prs.feature = [open(412, { ...FOUR, author: null })];
  const held = holdDownloads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  await tick();
  assert.ok(LIMIT >= 1 && LIMIT < 4);
  assert.equal(held.length, LIMIT);
  draw(view);
  assert.ok(globalThis.ids.includes(`${CARD}-face-3`));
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
  prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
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
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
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
    prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
    fail();
    const { view, tick } = await mount();
    await tick();
    for (let i = 0; i < 5; i++) await tick();
    Date.now = () => NOW + AGAIN - 1;
    for (let i = 0; i < 5; i++) await tick();
    draw(view);
    assert.deepEqual(fetched(), ["ada"]);
    assert.equal(picture(`${CARD}-face-0`), null);
    assert.equal(letters(`${CARD}-face-0`), "A");
    assert.deepEqual([...disk.keys()], []);
    assert.equal(store.get(AVATARS).ada.kind, null);
    Date.now = () => NOW + AGAIN;
    await tick();
    assert.deepEqual(fetched(), ["ada", "ada"]);
  });
}

for (const [kind, body] of Object.entries(BODIES)) {
  test(`a ${kind} avatar is cached under its own kind and drawn`, async () => {
    prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
    faces.ada = body;
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.${kind}`]);
    assert.deepEqual([...disk.get(`${FOLDER}/ada.${kind}`)], body);
    assert.equal(store.get(AVATARS).ada.kind, kind);
    assert.equal(picture(`${CARD}-face-0`), `mods/glass-sidebar/.avatars/ada.${kind}`);
  });
}

test("an avatar refreshed as another kind of picture leaves only the new file", async () => {
  prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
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
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.jpg");
});

test("a login that could leave the avatar folder or read as a curl option is never downloaded and leaves no file", async () => {
  const hostile = ["../../x", "a/b", "ada.png", "-x"];
  prs.feature = [open(412, { author: null, latestReviews: [...hostile, "ada"].map((login) => review(login, "APPROVED")), reviewRequests: [{ __typename: "User", login: "../y" }] })];
  const { view, tick } = await mount();
  for (let i = 0; i < 4; i++) await tick();
  draw(view);
  assert.ok(globalThis.ids.includes(`${CARD}-face-5`));
  assert.deepEqual(fetched(), ["ada"]);
  assert.deepEqual([...disk.keys()], [`${FOLDER}/ada.png`]);
  assert.deepEqual(Object.keys(store.get(AVATARS)), ["ada"]);
  hostile.forEach((_, i) => assert.equal(picture(`${CARD}-face-${i}`), null));
});

test("a refresh that fails keeps the avatar already cached and is tried again after the short wait, not after days", async () => {
  prs.feature = [open(412, { author: null, latestReviews: [review("ada", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  faces.ada = null;
  Date.now = () => NOW + AGE;
  await tick();
  draw(view);
  assert.deepEqual(fetched(), ["ada", "ada"]);
  assert.equal(picture(`${CARD}-face-0`), "mods/glass-sidebar/.avatars/ada.png");
  assert.ok(AGAIN < AGE);
  Date.now = () => NOW + AGE + AGAIN - 1;
  await tick();
  assert.equal(fetched().length, 2);
  Date.now = () => NOW + AGE + AGAIN;
  await tick();
  assert.equal(fetched().length, 3);
});

test("a team and a name that is not a GitHub login are never downloaded and keep their initials", async () => {
  prs.feature = [open(412, { author: null, latestReviews: [review("../ada", "APPROVED")], reviewRequests: [{ __typename: "Team", name: "core", slug: "core" }] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(downloads, []);
  assert.match(globalThis.labels.get(`${CARD}-face-1`), /core/);
  assert.notEqual(globalThis.labels.get(`${CARD}-face-1`).replace("core", ""), globalThis.labels.get(`${CARD}-face-0`).replace("../ada", ""));
  assert.equal(picture(`${CARD}-face-1`), null);
  assert.equal(letters(`${CARD}-face-1`), "C");
  assert.equal(picture(`${CARD}-face-0`), null);
});

test("every avatar download reads a small picture from GitHub over https on this machine with a time limit, and writes only in the mod's own avatar folder in Herdr's folder", async () => {
  prs.feature = [open(412, { ...FOUR, author: null })];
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
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [{ name: "ada", state: "approved" }] } });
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
    save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [reviewer] } });
    save(AVATARS, avatars);
    const { view } = await mount("peek");
    draw(view);
    return picture(`${CARD}-face-0`);
  };
  for (const avatars of [{ ada: { next: NOW, kind: "exe" } }, { ada: { next: "soon", kind: "png" } }, { ada: { kind: "png" } }, { ada: null }, { ada: "png" }, "ada", null]) {
    assert.equal(await drawWith(avatars), null, JSON.stringify(avatars));
    assert.equal(letters(`${CARD}-face-0`), "A");
  }
  assert.equal(await drawWith({ core: { next: NOW, kind: "png" } }, { name: "core", state: "waiting", team: true }), null);
  assert.equal(await drawWith({ "../ada": { next: NOW, kind: "png" } }, { name: "../ada", state: "approved" }), null);
  assert.equal(await drawWith({ ada: { next: NOW, kind: "jpg" } }), "mods/glass-sidebar/.avatars/ada.jpg");
});

test("a card's spoken label names its reason, its pull request and each reviewer, a pane outside it names none of them, and its rail tile keeps the card's label", async () => {
  prs.feature = [open(412, FOUR)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const label = globalThis.labels.get(CARD);
  assert.ok(label.includes(globalThis.labels.get(`${CARD}-pr`)));
  for (const name of ["ada", "bob", "cy", "dee"]) assert.ok(label.includes(globalThis.labels.get(`${CARD}-face-${["ada", "bob", "cy", "dee"].indexOf(name)}`)), name);
  assert.ok(label.includes("Port the parser"));
  assert.doesNotMatch(globalThis.labels.get(AGENT("p1")), /412|ada|Port the parser/);
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(globalThis.labels.get(`rail-pr-space:s2`), label);
});

test("the sidebar gives every space without a colour one, so the project marks have colours without Herdr's spaces list", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(Object.keys(store.get("space.colors")).sort(), ["s1", "s2", "s3"]);
});

test("agent navigation follows the order the sidebar shows, section by section, by each agent's address, and keeps every agent of a space whose agents share one card", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
  spread();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p7", "a-p5"]);
});

test("usage shows one ring per shared account with no reset text beside it, its reset only in its spoken label, and an entry that is not an account is skipped", async () => {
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
      reviewerFace(t, { name: who, state: "approved" }, `face-${who}`);
      const [fill, ink] = paint({ __log: globalThis.logs.get(`face-${who}`) });
      faces.add(fill);
      assert.ok(contrast(ink, fill) >= 4.5, `${name} face ${who}: ${ink} on ${fill} is ${contrast(ink, fill).toFixed(2)}:1`);
    }
    assert.equal(faces.size, PALETTE.length);
  }
});

test("on both Glass themes every reviewer status ring, the addressed gray included, passes 3:1 on each card ground and on the gap around the photo", () => {
  const mix = (top, ground) => {
    const alpha = top.length === 9 ? parseInt(top.slice(7), 16) / 255 : 1;
    return `#${[1, 3, 5].map((i) => Math.round(alpha * parseInt(top.slice(i, i + 2), 16) + (1 - alpha) * parseInt(ground.slice(i, i + 2), 16)).toString(16).padStart(2, "0")).join("")}`;
  };
  for (const name of ["light", "dark"]) {
    const theme = JSON.parse(readFileSync(new URL(`../themes/glass-${name}.json`, import.meta.url), "utf8"));
    const t = { ...theme.colors, ...Object.fromEntries(theme.ansi.map((c, i) => [`ansi${i}`, c])) };
    const grounds = [t.surface, mix(t.raised, t.chrome.slice(0, 7)), t.raised_current, t.popover];
    const tones = ["approved", "changes", "commented", "waiting"].flatMap((state) => [{ state }, { state, addressed: true }]).map((r) => ringTone(t, { name: "ada", ...r }));
    assert.equal(new Set(tones).size, 5);
    for (const tone of tones) for (const ground of grounds) assert.ok(contrast(tone, ground) >= 3, `${name} ${tone} on ${ground} is ${contrast(tone, ground).toFixed(2)}:1`);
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
  for (const count of [1, 2, 3]) {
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

test("an account with both windows draws an inner ring for the week and an outer ring for the 5-hour session, each filled to its own percent in its own colour, on its own track, in the list, the rail and the overlay", async () => {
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
      [[WEEK, inner, 0], [SESSION, outer, 1]].forEach(([w, circle, i]) => {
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

const CREDITS = { percent: 12, color: "#dd2211", reset: "Dec 1" };

test("an account's credits draw a third ring outside the session ring, filled to their percent, in one colour of their own at every fill level whatever colour the entry sends, at 3:1 on every ground the marks sit on in both Glass themes, in the list, the 44px rail and the overlay", async () => {
  shownWindow = { ...shownWindow, platform: "linux" };
  paintStub();
  try {
    const levels = [[1, "#22aa44"], [50, "#e5c07b"], [95, "#dd2211"], [100, "#dd2211"]];
    const accounts = levels.map(([percent, color], i) => ({ name: `A${i}`, logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK, credits: { percent, color, reset: "Dec 1" } }));
    for (const name of ["light", "dark"]) {
      globalThis.host.theme = () => glass(name);
      store.set("usage.rings", { accounts });
      const seen = new Set();
      for (const [mode, rail, prefix] of [["list", false, "usage-"], ["list", true, "rail-ring-"], ["peek", true, "usage-"]]) {
        shownLayout = tree(rail ? { size: { px: 44 } } : {});
        const { view } = await mount(mode, { overlay: "o1" });
        draw(view);
        const ground = mode === "peek" ? globalThis.logs.get("glass-sidebar-peek").find(([k]) => k === "bg")[1] : glass(name).surface;
        levels.forEach(([percent, sent], i) => {
          const id = `${name} ${mode} ${prefix}${i}`, parts = ringParts(`${prefix}${i}`);
          assert.equal(parts.tracks.length, 3, id);
          assert.equal(parts.arcs.length, 3, id);
          const [, session, credit] = parts.tracks.map(ringAt);
          assert.ok(credit.r > session.r, id);
          const painted = parts.arcs[2], color = call(painted, "bg");
          assert.notEqual(color, sent, id);
          assert.ok(call(parts.tracks[2], "border_color").startsWith(color), id);
          assert.ok(contrast(color, ground) >= 3, `${id}: ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
          const { points, closed } = traced(call(painted, "path"), parts.size);
          for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - credit.cx, y - credit.cy) - credit.r) < 1e-3, id);
          assert.equal(closed, percent === 100, id);
          if (!closed) assert.ok(Math.abs(degrees(points.at(-1), parts.size) - percent * 3.6) < 1e-2, id);
          assert.ok(parts.size <= 44, `${id} is ${parts.size}px across, wider than the 44px rail`);
          seen.add(color);
        });
      }
      assert.equal(seen.size, 1, name);
    }
  } finally {
    delete globalThis.window;
  }
});

test("credits at 0% draw only their faint track outside the session ring, with no arc", async () => {
  paintStub();
  try {
    store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK, credits: { ...CREDITS, percent: 0 } }] });
    const { view } = await mount();
    draw(view);
    const parts = ringParts("usage-0");
    assert.equal(parts.tracks.length, 3);
    assert.equal(parts.arcs.length, 2);
    assert.ok(ringAt(parts.tracks[2]).r > ringAt(parts.tracks[1]).r);
    assert.match(call(parts.tracks[2], "border_color"), /^#[0-9a-f]{6}(?!ff)[0-9a-f]{2}$/i, "the 0% credit track is not translucent");
    assert.deepEqual(parts.arcs.map((a) => call(a, "bg")), [WEEK.color, SESSION.color]);
  } finally {
    delete globalThis.window;
  }
});

test("a null, missing or malformed credits field draws no credit ring, and the account draws the rings it draws with no credits", async () => {
  const base = { name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK };
  const broken = [undefined, null, "full", 30, [], {}, { percent: "30", color: "#dd2211", reset: "Dec 1" }, { percent: null, reset: "Dec 1" }, { percent: Infinity }];
  const accounts = broken.map((credits) => (credits === undefined ? base : { ...base, credits }));
  const [plain] = usageRings({ accounts: [base] });
  usageRings({ accounts }).forEach((a, i) => assert.deepEqual(a.rings, plain.rings, JSON.stringify(broken[i])));
  paintStub();
  try {
    store.set("usage.rings", { accounts });
    const { view } = await mount();
    draw(view);
    broken.forEach((credits, i) => assert.equal(ringParts(`usage-${i}`).tracks.length, 2, JSON.stringify(credits)));
  } finally {
    delete globalThis.window;
  }
});

test("an account with credits but no session or week figure draws its credit ring outside the one ring it shows for its worst limit", async () => {
  const account = { name: "Kiro", logo: "mods/usage/kiro.svg", percent: 40, color: "#3366ff", reset: "Dec 20", credits: CREDITS };
  const [entry] = usageRings({ accounts: [account] });
  assert.deepEqual(entry.rings, [
    { window: null, percent: 40, color: "#3366ff", reset: "Dec 20" },
    { window: "credits", percent: 12, color: CREDITS.color, reset: "Dec 1" },
  ]);
  paintStub();
  try {
    store.set("usage.rings", { accounts: [account] });
    const { view } = await mount();
    draw(view);
    const parts = ringParts("usage-0");
    assert.equal(parts.tracks.length, 2);
    assert.equal(parts.arcs.length, 2);
    const [worst, credit] = parts.tracks.map(ringAt);
    assert.ok(credit.r > worst.r);
    assert.equal(call(parts.arcs[0], "bg"), "#3366ff");
    const { points } = traced(call(parts.arcs[1], "path"), parts.size);
    for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - credit.cx, y - credit.cy) - credit.r) < 1e-3);
    assert.ok(Math.abs(degrees(points.at(-1), parts.size) - CREDITS.percent * 3.6) < 1e-2);
  } finally {
    delete globalThis.window;
  }
});

test("the spoken label names the credits with their percent and reset beside the week and the session, and an account with no credits names none", async () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK, credits: CREDITS },
    { name: "Kiro", logo: "mods/usage/kiro.svg", percent: 40, color: "#3366ff", reset: "Dec 20", credits: { ...CREDITS, percent: 0, reset: null } },
    { name: "Grok", logo: "mods/usage/grok.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK, credits: null },
  ] });
  for (const [rail, id] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount();
    draw(view);
    const [all, zero, none] = [0, 1, 2].map((i) => globalThis.labels.get(`${id}${i}`));
    assert.match(all, /week[^%]*\b86%[^%]*Tue 9am/i);
    assert.match(all, /session[^%]*\b42%[^%]*in 2h/i);
    assert.match(all, /credits[^%]*\b12%[^%]*Dec 1/i);
    assert.match(zero, /credits[^%]*\b0%/i);
    assert.doesNotMatch(zero.slice(zero.indexOf("credits")), /resets|null|undefined/i, zero);
    assert.doesNotMatch(none, /credit/i);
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

test("the spoken label names the week figure and the session figure, each with its own reset, and an account with one window names only that one", async () => {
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
    assert.match(both, /^Claude\b/);
    assert.match(both, /week[^%]*\b86%[^%]*Tue 9am/i);
    assert.match(both, /session[^%]*\b42%[^%]*in 2h/i);
    assert.match(week, /week[^%]*\b41%[^%]*Wed 9am/i);
    assert.doesNotMatch(week, /session/i);
    assert.match(session, /session[^%]*\b30%[^%]*in 4h/i);
    assert.doesNotMatch(session, /week/i);
  }
});

test("a window that has reset or has not started reads as it is in the spoken label, with no \"resets\" before it", async () => {
  store.set("usage.rings", { accounts: [
    { name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: "reset", session: { ...SESSION, reset: "not started" }, week: { ...WEEK, reset: "reset" } },
  ] });
  for (const [rail, id] of [[false, "usage-"], [true, "rail-ring-"]]) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount();
    draw(view);
    const idle = globalThis.labels.get(`${id}0`);
    assert.ok(idle.includes("not started"), idle);
    assert.match(idle, /\breset\b/, idle);
    assert.doesNotMatch(idle, /resets\W*(not started|reset\b)/i, idle);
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

test("ring entries take the week and the session from the shared entry, inner first, clamp each figure, drop a window with no figure, and fall back to the worst limit when neither is there", () => {
  const [both, broken, none] = usageRings({ accounts: [
    { name: "A", logo: "mods/usage/claude.svg", percent: 86, color: "#dd2211", reset: "Tue 9am", week: { percent: 140, color: "red", reset: 7 }, session: { percent: 42, color: "#22aa44", reset: "in 2h" } },
    { name: "B", logo: "mods/usage/claude.svg", percent: 30, session: { percent: "30" }, week: { percent: 30, color: "#dd2211", reset: "Tue 9am" } },
    { name: "C", logo: "mods/usage/claude.svg", percent: 12, color: "#3366ff", reset: "Dec 20", session: null, week: "full" },
  ] });
  assert.deepEqual(both.rings, [
    { window: "week", percent: 100, color: null, reset: null },
    { window: "session", percent: 42, color: "#22aa44", reset: "in 2h" },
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

const TWO_RINGS = { accounts: [
  { name: "Claude", logo: "mods/usage/claude.svg", percent: 62, color: "#d97757", reset: "in 2h" },
  { name: "ChatGPT", logo: "mods/usage/openai.svg", percent: 10, color: "#22aa44", reset: "in 3d" },
] };
const RING_GROUPS = [["list", false, "glass-sidebar-usage", "usage-"], ["list", true, "rail-usage", "rail-ring-"], ["peek", true, "glass-sidebar-usage", "usage-"]];
const stopCounting = () => { const cx = eventCx(); cx.stopped = 0; cx.stop_propagation = () => { cx.stopped++; }; return cx; };
const walkToEnd = (view) => {
  const seen = [];
  for (let i = 0; i < 60; i++) {
    press(view, "down");
    if (globalThis.tracked[0] === seen.at(-1)) break;
    seen.push(globalThis.tracked[0]);
  }
  return seen;
};

test("a click anywhere on the ring group opens the Usage window through the usage mod's command, in the list, the rail and the hover overlay, and the press stops at the group", async () => {
  store.set("usage.rings", TWO_RINGS);
  for (const [mode, rail, id, ring] of RING_GROUPS) {
    shownLayout = tree(rail ? RAIL : {});
    const { view } = await mount(mode, { overlay: "o1" });
    draw(view);
    const log = globalThis.logs.get(id), kept = JSON.stringify([...store]);
    assert.ok(holds(log, `${ring}0`) && holds(log, `${ring}1`), `${mode} ${id}`);
    assert.ok(log.some(([k, v]) => k === "role" && v === "button"), `${mode} ${id}`);
    commands = [];
    closed = [];
    overlays = [];
    const cx = stopCounting();
    log.find(([k, button]) => k === "on_mouse_down" && button === "left")[2](null, cx);
    globalThis.clicks.get(id)(null, cx);
    assert.equal(cx.stopped, 2, `${mode} ${id}`);
    assert.deepEqual(commands, [["usage.window", undefined]], `${mode} ${id}`);
    assert.deepEqual(closed, [], `${mode} ${id}`);
    assert.deepEqual(overlays, [], `${mode} ${id}`);
    assert.equal(JSON.stringify([...store]), kept, `${mode} ${id}`);
  }
});

test("with no usage figures there is no ring control and no keyboard stop for it, in the list, the rail and the hover overlay", async () => {
  for (const saved of [undefined, { accounts: [] }, { accounts: [{ name: 3, logo: "mods/usage/claude.svg" }, null] }]) {
    store.set("usage.rings", saved);
    for (const [mode, rail, id] of RING_GROUPS) {
      shownLayout = tree(rail ? RAIL : {});
      const { view, focus } = await mount(mode, { overlay: "o1" });
      if (mode === "list") focus.focus();
      draw(view);
      assert.ok(!globalThis.ids.includes(id), `${mode} ${id}`);
      if (mode === "list") assert.ok(!walkToEnd(view).includes(id), `${mode} ${id}`);
      assert.ok(!view.stops.some((stop) => stop.id === id), `${mode} ${id}`);
    }
  }
});

test("with a usage mod that is missing or older than the Usage window, a click or Enter on the rings throws nothing and changes nothing else", async () => {
  store.set("usage.rings", TWO_RINGS);
  for (const fails of [true, false]) {
    const ran = [];
    globalThis.host.run = (name, args) => {
      ran.push([name, args]);
      if (fails && name === "usage.window") throw new Error("no mod named usage");
      return null;
    };
    for (const [mode, rail, id] of RING_GROUPS) {
      shownLayout = tree(rail ? RAIL : {});
      const { view, focus } = await mount(mode, { overlay: "o1" });
      if (mode === "list") focus.focus();
      draw(view);
      const kept = JSON.stringify([...store]);
      ran.length = 0;
      assert.doesNotThrow(() => click(id), `${mode} ${id}`);
      if (mode === "list") {
        walkToEnd(view);
        assert.equal(globalThis.tracked[0], id, `${mode} ${id}`);
        assert.doesNotThrow(() => press(view, "enter"), `${mode} ${id}`);
      }
      assert.deepEqual(ran.map(([name]) => name).filter((name) => name !== "usage.window"), [], `${mode} ${id}`);
      assert.equal(ran.length, mode === "list" ? 2 : 1, `${mode} ${id}`);
      assert.equal(JSON.stringify([...store]), kept, `${mode} ${id}`);
      draw(view);
      assert.ok(globalThis.ids.includes(id), `${mode} ${id}`);
    }
  }
});

test("with no card at all and usage figures present, the keyboard walks down to the rings as the last stop with no error, in the list and the rail, and Enter and Space each open the Usage window", async () => {
  store.set("usage.rings", TWO_RINGS);
  for (const [rail, id] of [[false, "glass-sidebar-usage"], [true, "rail-usage"]]) {
    shownLayout = tree(rail ? RAIL : {});
    livePanes = [];
    liveSpaces = [];
    const { view, focus } = await mount();
    focus.focus();
    draw(view);
    assert.deepEqual(view.stops.filter((stop) => stop.child !== null), [], id);
    assert.equal(view.stops.at(-1).id, id);
    let seen;
    assert.doesNotThrow(() => { seen = walkToEnd(view); }, id);
    assert.equal(seen.at(-1), id);
    assert.equal(globalThis.tracked[0], id);
    commands = [];
    press(view, "enter");
    press(view, "space");
    assert.deepEqual(commands, [["usage.window", undefined], ["usage.window", undefined]], id);
  }
});

test("on the 44px rail the focus ring around a three-ring usage mark reaches at most 1px past each side of the rail", async () => {
  shownWindow = { ...shownWindow, platform: "linux" };
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK, credits: CREDITS }] });
  const outline = {};
  for (const [rail, id, ring] of [[false, "glass-sidebar-usage", "usage-0"], [true, "rail-usage", "rail-ring-0"]]) {
    shownLayout = tree(rail ? { size: { px: 44 } } : {});
    livePanes = [];
    liveSpaces = [];
    const { view, focus } = await mount();
    focus.focus();
    draw(view);
    walkToEnd(view);
    draw(view);
    assert.equal(view.holder(), id);
    outline[id] = call(globalThis.logs.get(id), "border");
    assert.ok(outline[id] > 0, id);
    if (rail) assert.ok(call(globalThis.logs.get(ring), "size") + 2 * outline[id] <= 44 + 2, `${outline[id]}px focus ring around the rail mark`);
  }
});

test("in the rail the ring group is the last keyboard stop, after the panes of the unfolded lines: Enter and Space open the Usage window, Up moves back, and the group has a spoken name from its rings", async () => {
  shownLayout = tree(RAIL);
  store.set("glass-sidebar.open", [SPARE_LINE]);
  store.set("usage.rings", TWO_RINGS);
  spare();
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  const seen = walkToEnd(view);
  assert.equal(seen.at(-1), "rail-usage");
  assert.equal(seen.at(-2), "rail-row-p8");
  commands = [];
  press(view, "enter");
  press(view, "space");
  assert.deepEqual(commands, [["usage.window", undefined], ["usage.window", undefined]]);
  press(view, "up");
  assert.deepEqual(globalThis.tracked, ["rail-row-p8"]);
  const label = globalThis.labels.get("rail-usage");
  assert.ok(usageRings(TWO_RINGS).every((a) => label.includes(ringLabel(a))));
});

test("the test element refuses what Herdr's child() and children() refuse, so a render that passes one fails", () => {
  Object.assign(globalThis, { ids: [], texts: [], logs: new Map() });
  for (const bad of [[div()], [], null, undefined, {}]) assert.throws(() => div().child(bad), TypeError);
  for (const bad of [[[div()]], [null], [{}], null, div()]) assert.throws(() => div().children(bad), TypeError);
  assert.doesNotThrow(() => div().child(div()).child("a").child(1).child(false).children([div(), "b"]).children(new Set([div()])));
});

const drawnTitle = (id) => globalThis.logs.get(`${id}-title`).find(([k, v]) => k === "child" && typeof v === "string")[1];

test("collapsed, the list block draws the rail with no controls of its own: one tile per space with an agent or pull request in section order, a card per space for the other panes and the usage rings, each named, with no row text", async () => {
  shownLayout = tree(RAIL);
  spare();
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  const { view } = await mount();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^glass-sidebar-(toggle|palette|settings|computer|pill)/.test(id ?? "")), []);
  const shown = [RAIL_AGENT("p1"), `rail-pr-space:s2`, "rail-card-s3", "rail-card-s4", "rail-ring-0"];
  shown.forEach((id, i) => assert.ok(i ? before(shown[i - 1], id) : globalThis.ids.includes(id), id));
  assert.deepEqual(globalThis.ids.filter((id) => /^rail-(row|agent|pr|card)-[^-]*$/.test(id ?? "")), shown.slice(0, -1));
  assert.match(globalThis.labels.get("rail-card-s4"), /shop/);
  assert.match(globalThis.labels.get(`rail-pr-space:s2`), /412/);
  assert.match(globalThis.labels.get("rail-ring-0"), /Claude/);
  assert.ok(!globalThis.texts.some(([, text]) => /login bug|Port the parser|shop|blog|notes|in 1h/.test(text)));
  assert.ok(!globalThis.ids.includes("glass-sidebar-rows"));
  assert.ok(!globalThis.clicks.has("rail-ring-0"));
});

test("in the rail each agent tile follows the section order, Needs you, Done, Working and Idle, and carries a status mark that differs by status, an idle one none", async () => {
  shownLayout = tree(RAIL);
  spread();
  const { view } = await mount();
  draw(view);
  const tiles = globalThis.ids.filter((id) => /^rail-agent-space:[^-]+$/.test(id ?? ""));
  assert.deepEqual(tiles, ["p1", "p3", "p7", "p5"].map(RAIL_AGENT));
  assert.ok(before(RAIL_AGENT("p5"), "rail-card-s1"));
  const markOf = (pane) => `rail-agent-mark-space:${spaceOf(pane)}`;
  const marks = ["p1", "p3", "p7"].map((pane) => globalThis.logs.get(markOf(pane)));
  assert.ok(marks.every(Boolean));
  assert.equal(new Set(marks.map((log) => JSON.stringify(log.filter(([k]) => k !== "id")))).size, 3);
  assert.ok(!globalThis.logs.has(markOf("p5")));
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

test("the keyboard operates the rail: Down walks the icons, Enter runs them, Right unfolds a card's checkouts, Left folds them, Up at the top moves to the control row above, Escape leaves", async () => {
  shownLayout = tree(RAIL);
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  spare();
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.deepEqual(globalThis.tracked, [RAIL_AGENT("p1")]);
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [RAIL_AGENT("p1")]);
  assert.deepEqual(commands, [["pane.go", { direction: "up" }]]);
  commands = [];
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p1" }]);
  press(view, "down");
  assert.deepEqual(globalThis.tracked, [`rail-pr-space:s2`]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p7" }]);
  press(view, "down");
  press(view, "down");
  assert.deepEqual(globalThis.tracked, ["rail-card-s4"]);
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.open"), [SPARE_LINE]);
  press(view, "down");
  assert.deepEqual(globalThis.tracked, ["rail-row-p8"]);
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p8" }]);
  press(view, "up");
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.open"), []);
  press(view, "escape");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "right" }]);
});

test("in the rail a keyboard stop on an icon scrolls that icon's place among the drawn icons into view", async () => {
  shownLayout = tree(RAIL);
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  store.set("glass-sidebar.open", [SPARE_LINE]);
  spare();
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.deepEqual(globalThis.tracked, [RAIL_AGENT("p1")]);
  const down = walk(view, "rail-rows", "down");
  assert.deepEqual(down, [`rail-pr-space:s2`, "rail-card-s3", "rail-card-s4", "rail-row-p8"]);
  assert.ok(drawnAt("rail-rows", "rail-card-s3") > drawnAt("rail-rows", `rail-pr-space:s2`) + 1);
  for (let i = 0; i < down.length; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, [RAIL_AGENT("p1")]);
  assert.equal(globalThis.scrolled.at(-1), drawnAt("rail-rows", RAIL_AGENT("p1")));
});

test("an empty rail still hands the keyboard up to the control row and Escape still leaves", async () => {
  shownLayout = tree(RAIL);
  livePanes = [];
  liveSpaces = [];
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-rail"));
  assert.deepEqual(globalThis.ids.filter((id) => /^rail-(agent|pr|card|row)-/.test(id ?? "")), []);
  press(view, "enter");
  assert.deepEqual(commands, []);
  press(view, "up");
  press(view, "escape");
  assert.deepEqual(commands, [["pane.go", { direction: "up" }], ["pane.go", { direction: "right" }]]);
});

test("the palette's Focus sidebar command reaches the control row and the list block, which is the rail while the sidebar is collapsed, and Focus keyboard reaches the list block alone", async () => {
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
  assert.deepEqual(await send(copies(), "focus"), ["top", "list"]);
  shownLayout = tree();
  assert.deepEqual(await send(copies(), "keyboard"), ["list"]);
  assert.deepEqual(await send(copies(), "focus"), ["top", "list"]);
});

const holdAt = async (top, root, ticks = 2) => {
  shownLayout = root;
  for (let i = 0; i < ticks; i++) await top.tick();
};
const PLATFORMS = [["macos", 76, 240], ["linux", 44, 164]];
const firstOf = (log, key) => {
  for (const [k, ...a] of log ?? []) {
    if (k === key) return a[0];
    const inner = k === "child" ? firstOf(logOf(a[0]), key) : undefined;
    if (inner !== undefined) return inner;
  }
  return undefined;
};

test("the open sidebar takes any width from the room its top row needs to 480px, and once a width holds still the control row's block takes it, once", async () => {
  for (const [platform, , min] of PLATFORMS) {
    shownWindow = { platform, titlebar: "none", fullscreen: false };
    assert.equal(openMin(sized(RAIL, 268)), min, platform);
    const top = await mount("top"), list = await mount();
    for (const px of [min, 268, 300, 480]) {
      commands = [];
      await holdAt(top, sized({ size: { px } }, 268));
      await holdAt(top, sized({ size: { px } }, px), 4);
      assert.deepEqual(commands, px === 268 ? [] : [["layout.resize", { id: "sidebar-top", px }]], `${platform} ${px}`);
      draw(list.view);
      assert.ok(!globalThis.ids.includes("glass-sidebar-rail"), `${platform} ${px}`);
    }
    shownLayout = sized({ size: { px: min - 1 } }, 268);
    draw(list.view);
    assert.ok(globalThis.ids.includes("glass-sidebar-rail"), platform);
  }
});

test("at the narrowest open width the window buttons' room, the control capsule and the right padding all fit in the top row, at any zoom and without window buttons", async () => {
  for (const [platform, zoom] of [["macos", 1], ["macos", 2], ["linux", 1]]) {
    shownWindow = { platform, titlebar: "none", fullscreen: false };
    globalThis.host.settings = () => ({ zoom });
    const root = sized({ size: { px: 300 } }, 300), min = openMin(root);
    shownLayout = root;
    draw((await mount("top")).view);
    const row = globalThis.logs.get("glass-sidebar-top"), pill = globalThis.logs.get("glass-sidebar-pill-top");
    const buttons = pill.find(([k]) => k === "children")[1].map((b) => firstOf(logOf(b), "w"));
    const pad = pill.find(([k]) => k === "p")[1], gap = pill.find(([k]) => k === "gap")[1], border = pill.some(([k]) => k === "border_1") ? 1 : 0;
    const used = row.find(([k]) => k === "pl")[1] + row.find(([k]) => k === "pr")[1] + 2 * (pad + border) + buttons.reduce((a, b) => a + b, 0) + gap * (buttons.length - 1);
    assert.ok(buttons.every(Number.isFinite), `${platform} ${zoom}`);
    assert.ok(used <= min, `${platform} zoom ${zoom}: ${used} > ${min}`);
  }
});

test("collapsing to the rail leaves the control row's block at the open width, so nothing in the top bar moves", async () => {
  shownLayout = sized({ size: { px: 340 } }, 340);
  const top = await mount("top");
  draw(top.view);
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 76 }]]);
  commands = [];
  await holdAt(top, sized(RAIL, 340), 4);
  assert.deepEqual(commands, []);
});

test("a drag from 400px through narrower widths to the rail keeps 400px, which expand gives back, also from a freshly loaded mod, and the hover overlay opens at that width and closes past it", async () => {
  const top = await mount("top");
  await holdAt(top, sized({ size: { px: 400 } }, 268));
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar-top", px: 400 }]]);
  commands = [];
  for (const px of [400, 220, 170, 100]) await holdAt(top, sized({ size: { px } }, 400), 1);
  assert.deepEqual(commands, []);
  await top.tick();
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 76 }]]);
  for (const view of [top.view, (await mount("top")).view]) {
    commands = [];
    shownLayout = sized(RAIL, 400);
    draw(view);
    click("glass-sidebar-toggle");
    assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 400 }]]);
  }
  draw((await mount()).view);
  globalThis.hovers.get("glass-sidebar-rail")(true, {});
  assert.equal(overlays.at(-1).width, 400);
  closed = [];
  draw((await mount("peek", { overlay: "o1" })).view);
  const move = globalThis.moves.get("glass-sidebar-peek");
  move({ position: { x: 380, y: 10 } }, {});
  assert.deepEqual(closed, []);
  move({ position: { x: 400, y: 10 } }, {});
  assert.deepEqual(closed, ["o1"]);
});

test("a width below the minimum that holds still ends as the rail at the rail's own width, again after a drag undoes the snap, with no endless resends, and a rail dragged to the minimum opens", async () => {
  for (const [platform, rail, min] of PLATFORMS) {
    shownWindow = { platform, titlebar: "none", fullscreen: false };
    const top = await mount("top");
    commands = [];
    await holdAt(top, sized({ size: { px: rail } }, 268), 4);
    assert.deepEqual(commands, [], platform);
    const snap = ["layout.resize", { id: "sidebar", px: rail }];
    await holdAt(top, sized({ size: { px: 100 } }, 268));
    assert.deepEqual(commands, [snap], platform);
    await holdAt(top, sized({ size: { px: 120 } }, 268), 1);
    await holdAt(top, sized({ size: { px: 100 } }, 268));
    assert.deepEqual(commands, [snap, snap], platform);
    await holdAt(top, sized({ size: { px: 100 } }, 268), 12);
    assert.deepEqual(commands, [snap, snap, snap], platform);
    commands = [];
    await holdAt(top, sized({ size: { px: min - 1 } }, 268));
    assert.deepEqual(commands, [snap], platform);
    commands = [];
    await holdAt(top, sized({ size: { px: min } }, 268));
    assert.deepEqual(commands, [["layout.resize", { id: "sidebar-top", px: min }]], platform);
  }
});

test("the saved open width stays between the minimum and 480px, and a missing or unusable one gives 268px", () => {
  for (const [top, px] of [[600, 480], [60, 240], [300, 300], [undefined, 268], [Number.NaN, 268], ["wide", 268]]) {
    commands = [];
    expand(sized(RAIL, top));
    assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px }]], String(top));
    assert.equal(openWidth(sized(RAIL, top)), px, String(top));
  }
});

test("a hidden sidebar, or one whose size is no number of pixels, gets no command", async () => {
  const top = await mount("top");
  for (const sidebar of [{ hidden: true, size: { px: 300 } }, { hidden: true, size: { px: 100 } }, { size: { weight: 1 } }, { size: { px: "wide" } }, { size: undefined }]) {
    await holdAt(top, sized(sidebar, 268), 4);
  }
  assert.deepEqual(commands, []);
});

test("the control row's toggle expands a rail: it widens the column back to its open width, and a column that was hidden is shown again", async () => {
  shownLayout = tree(RAIL);
  const { view } = await mount("top");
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

test("a click on a rail pane icon or agent tile shows its pane, and a click on a pull request tile shows its card's pane that needs you, else its last active pane", async () => {
  shownLayout = tree(RAIL);
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  store.set("glass-sidebar.open", [SPARE_LINE]);
  spare();
  const { view } = await mount();
  draw(view);
  click("rail-row-p8");
  assert.deepEqual(commands, [["space.select", { id: "s4" }], ["tab.select", { id: "d1" }], ["pane.focus", { pane: "p8" }]]);
  commands = [];
  click(RAIL_AGENT("p3"));
  assert.deepEqual(commands, [["space.select", { id: "s1" }], ["tab.select", { id: "a1" }], ["pane.focus", { pane: "p1" }]]);
  commands = [];
  click(`rail-pr-space:s2`);
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  livePanes = livePanes.map((p) => (p.pane === "p2" ? { ...p, status: "blocked", program: agent() } : p));
  draw(view);
  click(`rail-pr-space:s2`);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
});

test("the rail keeps giving spaces their colours and publishing the agent order, as the open list does", async () => {
  shownLayout = tree(RAIL);
  draw((await mount()).view);
  assert.ok(writes.includes("space.colors"));
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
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

test("the hover overlay draws the open sidebar: the controls with a toggle that expands, the pull request cards, the other panes' cards with their names, and the rings", async () => {
  shownLayout = tree(RAIL);
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  store.set("glass-sidebar.open", [SPARE_LINE]);
  spare();
  const { view } = await mount("peek", { overlay: "o1" });
  draw(view);
  for (const id of ["glass-sidebar-toggle", "glass-sidebar-computer", AGENT("p1"), CARD, "others", "repo-s4", "row-p8", "line-s3", "usage-0"]) assert.ok(globalThis.ids.includes(id), id);
  assert.ok(before("glass-sidebar-computer", AGENT("p1")) && before(AGENT("p1"), CARD) && before(CARD, "row-p8"));
  assert.ok(globalThis.texts.some(([, text]) => text === "fix the login bug"));
  assert.ok(!globalThis.ids.includes("glass-sidebar-rail"));
  click("glass-sidebar-toggle");
  assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
  commands = [];
  click(AGENT("p3"));
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p1" }]);
  click("row-p8");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p8" }]);
  click(CARD);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p7" }]);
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

test("ring entries clamp their figure and drop a colour that is not a colour", () => {
  const [ring] = usageRings({ accounts: [{ name: "A", logo: "mods/usage/claude.svg", percent: 140, color: "red", ratio: -1 }] });
  assert.equal(ring.percent, 100);
  assert.equal(ring.color, null);
  assert.equal(ring.ratio, 1);
  assert.deepEqual(usageRings(undefined), []);
});

const ATTENTION = ["needs", "asked", "changes", "ready", "review", "draft"];
const cardOf = (branch) => `card-space:${{ main: "s1", feature: "s2" }[branch] ?? branch}`;
const feedFixture = () => {
  const extra = { needs: {}, asked: { author: { login: "sam" } }, changes: { reviewDecision: "CHANGES_REQUESTED" }, ready: { reviewDecision: "APPROVED", statusCheckRollup: [run_("SUCCESS")], ...gate() }, review: {}, draft: { isDraft: true } };
  const status = { needs: "blocked", asked: "idle", changes: "working", ready: "idle", review: "done", draft: "idle" };
  livePanes = [...ATTENTION].reverse().map((b) => pane(`q${b}`, `t${b}`, { cwd: `/wt/shop/${b}`, branch: b, status: status[b], title: `work on ${b}`, program: agent() }));
  liveSpaces = [...liveSpaces, ...[...ATTENTION].reverse().map((b) => ({ id: b, name: "shop", active: false, machine: null, folder: `/wt/shop/${b}`, tabs: [{ id: `t${b}`, active: true }] }))];
  ATTENTION.forEach((b, i) => {
    repos[`/wt/shop/${b}`] = { top: `/wt/shop/${b}`, dir: `/r/shop/.git/worktrees/${b}`, common: "/r/shop/.git", head: `refs/heads/${b}` };
    prs[b] = [open(100 + i, { headRefName: b, title: `Change ${b}`, ...extra[b] })];
  });
  found.review = [node(100 + ATTENTION.indexOf("asked"), { title: "Change asked" })];
};
const faceOf = (id) => kids(globalThis.logs.get(id))[0];
const colorOf = (log) => log.find(([k]) => k === "text_color")[1];

const SECTIONED = ["needs", "review", "changes", "ready", "draft", "asked"];

test("the open sidebar lists pull request cards by the section of their most urgent pane, and in attention order inside a section, an agent needing you first, then changes requested, ready to merge, in review and drafts, each naming its reason in its spoken label", async () => {
  feedFixture();
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), SECTIONED.map(cardOf));
  assert.deepEqual(SECTIONED.map((b) => sectionOf(cardOf(b))), ["section-blocked", "section-done", "section-working", "section-idle", "section-idle", "section-review"]);
  const ids = ATTENTION.map(cardOf);
  assert.deepEqual(REASONS, ATTENTION);
  assert.equal(new Set(Object.values(REASON)).size, ATTENTION.length);
  ids.forEach((id, i) => {
    assert.ok(globalThis.labels.get(id).includes(REASON[ATTENTION[i]]), id);
    for (const other of ATTENTION.filter((_, j) => j !== i)) assert.ok(!globalThis.labels.get(id).includes(REASON[other]), `${id} ${other}`);
  });
});

test("a card's reason: an agent needing you outranks everything, then changes requested, a draft's included, then drafts, and ready to merge needs an approval with checks known and none failing and no conflicts, so running checks count as ready and unknown checks do not", () => {
  const pr = (extra = {}) => ({ draft: false, review: null, checks: null, conflicts: false, ...extra });
  const idle = [{ status: "idle" }], blocked = [{ status: "working" }, { status: "blocked" }];
  assert.equal(reasonOf(pr({ draft: true, review: "changes" }), blocked), "needs");
  assert.equal(reasonOf(pr({ draft: true, review: "changes" }), idle), "changes");
  assert.equal(reasonOf(pr({ draft: true, review: "approved", checks: "passing" }), idle), "draft");
  assert.equal(reasonOf(pr({ draft: true }), idle), "draft");
  assert.equal(reasonOf(pr({ review: "changes", checks: "passing" }), idle), "changes");
  for (const checks of ["passing", "running", "none"]) assert.equal(reasonOf(pr({ review: "approved", checks }), idle), "ready", String(checks));
  for (const extra of [{ checks: "failing" }, { checks: null }, { conflicts: true }, { checks: "running", conflicts: true }]) assert.equal(reasonOf(pr({ review: "approved", ...extra }), idle), "review", JSON.stringify(extra));
  assert.equal(reasonOf(pr({ checks: "passing" }), [{ status: "working" }]), "review");
});

test("a draft with changes requested sorts with changes requested above a ready pull request, and an approved pull request with running checks sorts as ready to merge", async () => {
  livePanes = livePanes.map((p) => (p.status ? { ...p, status: "idle" } : p));
  prs.feature = [open(412, { isDraft: true, reviewDecision: "CHANGES_REQUESTED" })];
  prs.main = [open(7, { headRefName: "main", reviewDecision: "APPROVED", statusCheckRollup: [run_(null, "IN_PROGRESS")], ...gate() })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [cardOf("feature"), cardOf("main")]);
  assert.ok(globalThis.labels.get(cardOf("feature")).includes(REASON.changes));
  assert.ok(globalThis.labels.get(cardOf("main")).includes(REASON.ready));
});

test("cards with the same reason list the pull request's latest GitHub activity first, and a pane's status change neither moves a card nor sets its time", () => {
  const checkoutOf = (p) => ({ repo: SHOP, name: "shop", id: p.cwd, main: false, branch: p.branch });
  const updated = { old: NOW - 3 * 3600000, new: NOW - 3600000, busy: NOW - 5 * 3600000 };
  const spaces = Object.keys(updated).map((b) => ({ id: `s-${b}`, name: "shop", tabs: [{ id: `a-${b}` }] }));
  const pullOf = (_repo, branch) => ({ number: Object.keys(updated).indexOf(branch) + 1, draft: false, title: branch, reviewers: [], review: null, checks: null, additions: null, deletions: null, conflicts: false, updated: updated[branch] });
  const panes = Object.keys(updated).map((b) => pane(`p-${b}`, `a-${b}`, { cwd: `/wt/${b}`, branch: b, status: "done", program: agent() }));
  const agents = [{ pane: "p-busy", since: NOW - 60000 }];
  const { feed } = gather({ panes, spaces, agents, checkoutOf, pullOf });
  assert.deepEqual(feed.map((c) => c.branch), ["new", "old", "busy"]);
  assert.deepEqual(feed.map((c) => c.activity), [NOW - 3600000, NOW - 3 * 3600000, NOW - 5 * 3600000]);
});

for (const [which, status] of [["a pane at work", null], ["only idle panes", "idle"]]) test(`a pull request card with ${which} shows three rows: its agent's icon, title, its pull request's last GitHub activity and status mark, then its repo name and worktree branch with no repo mark, then its number pill, checks and conflicts flag with its reviewers last, no lines added or removed, and no pane icons`, async () => {
  if (status) livePanes = livePanes.map((p) => (p.cwd === "/wt/shop/feature" ? { ...p, status } : p));
  prs.feature = [open(412, { ...FOUR, additions: 9876, deletions: 5432, mergeable: "CONFLICTING", statusCheckRollup: [run_("FAILURE")] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const rows = kids(faceOf(CARD)).flatMap(kids), [head, place, pull] = rows;
  assert.equal(rows.length, 3);
  assert.ok(holds(head, `${CARD}-title`) && !holds(head, `${CARD}-pr`));
  assert.deepEqual(textsIn(head).filter((t) => t !== "Port the parser"), [age(3600000)]);
  assert.equal(drawnTitle(CARD), "Port the parser");
  assert.ok(holds(head, `${CARD}-session`));
  assert.deepEqual(svgsIn(head).filter((p) => p.startsWith("icons/")), ["icons/codex.svg"]);
  assert.equal(svgsIn(head).filter((p) => !p.startsWith("icons/")).length, status ? 0 : 1);
  assert.ok(holds(place, `${CARD}-branch`) && holds(place, `${CARD}-checkout`));
  assert.deepEqual(textsIn(place), ["shop", "feature"]);
  assert.deepEqual(svgsIn(place).filter((p) => p === BRANCH), [BRANCH]);
  const at = (id) => kids(pull).findIndex((part) => holds(part, id));
  const order = [`${CARD}-pr`, `${CARD}-checks`, `${CARD}-conflicts`, `${CARD}-face-0`].map(at);
  assert.ok(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])), String(order));
  assert.equal(at(`${CARD}-face-0`), kids(pull).length - 1);
  assert.equal(at(`${CARD}-face-3`), kids(pull).length - 1);
  assert.ok(!textsIn(pull).some((t) => /9876|5432/.test(t)));
  assert.deepEqual(globalThis.ids.filter((id) => /^card-pane-/.test(id ?? "")), []);
  const conflicted = globalThis.labels.get(CARD);
  prs.feature = [open(412, { ...FOUR, additions: 412, deletions: 88, statusCheckRollup: [run_("FAILURE")] })];
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(`${CARD}-conflicts`));
  assert.notEqual(globalThis.labels.get(CARD), conflicted);
});

test("a pull request card on the main checkout shows the main checkout's dot, not the branch glyph, before its branch", async () => {
  prs.main = [open(7, { headRefName: "main" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = cardOf("main"), place = kids(faceOf(id)).flatMap(kids)[1];
  assert.ok(holds(place, `${id}-checkout`) && textsIn(place).includes("main"));
  assert.ok(!svgsIn(place).includes(BRANCH));
});

test("checks that pass, fail or run each draw their own solid icon and are named in the card's spoken label, and a pull request with no checks shows none", async () => {
  for (const [rollup, icon, words] of [[[run_("SUCCESS")], "circle-check-solid", "checks passing"], [[run_("FAILURE")], "octagon-x-solid", "checks failing"], [[run_(null, "IN_PROGRESS")], "clock-solid", "checks running"]]) {
    prs.feature = [open(412, { statusCheckRollup: rollup })];
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    assert.deepEqual(svgsIn(globalThis.logs.get(`${CARD}-checks`)), [`mods/glass-sidebar/${icon}.svg`], words);
    assert.equal(globalThis.labels.get(`${CARD}-checks`), words);
    assert.ok(globalThis.labels.get(CARD).includes(words), words);
  }
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(`${CARD}-checks`));
});

test("every pane of a space with no agent and no open pull request appears under Other panes in its space's card, and no pane of a space with a status or pull request card appears there", async () => {
  prs.feature = [open(412)];
  spare();
  livePanes.push({ pane: "m1", tab: "d1", terminal: null, mod: "files", title: "files", name: null, focused: false });
  store.set("glass-sidebar.open", [MAIN_LINE, TREE_LINE, "s2", SPARE_LINE]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^row-[pm]\d+$/.test(id ?? "")), ["row-p8", "row-m1"]);
  assert.ok(!globalThis.ids.includes(`line-${TREE_LINE}`) && !globalThis.ids.includes(`line-${MAIN_LINE}`));
  assert.ok(before(CARD, "others") && before("others", "repo-s4") && before(`line-${SPARE_LINE}`, "row-p8"));
});

test("a click or Enter on a card goes to its pane that needs you, else to its last active pane, a working one included", async () => {
  prs.feature = [open(412)];
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  click(CARD);
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  commands = [];
  for (let i = 0; i < 9 && !globalThis.tracked.includes(CARD); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes(CARD));
  press(view, "enter");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  liveAgents = liveAgents.map((a) => (a.pane === "p5" ? { ...a, since: NOW - 1000 } : a));
  draw(view);
  click(CARD);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p5" }]);
  livePanes = livePanes.map((p) => (p.pane === "p2" ? { ...p, status: "blocked", program: agent() } : p));
  draw(view);
  click(CARD);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p2" }]);
  const rows = [{ pane: "a", status: "idle", since: NOW - 9 }, { pane: "b", status: "done", since: NOW - 1 }, { pane: "c", status: "idle", since: null }];
  assert.equal(leadOf(rows).pane, "b");
  assert.equal(leadOf([...rows, { pane: "d", status: "working", since: NOW - 5 }]).pane, "b");
  assert.equal(leadOf([...rows, { pane: "e", status: "blocked", since: NOW - 99 }, { pane: "f", status: "blocked", since: NOW - 50 }]).pane, "f");
  assert.equal(leadOf([{ pane: "g", status: "idle", since: null }, { pane: "h", status: "idle", since: null }]).pane, "g");
});

test("a pull request card is one keyboard stop with no pane icons, so the keyboard moves from the card straight to what follows it", async () => {
  prs.feature = [open(412)];
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^card-pane-/.test(id ?? "")), []);
  for (let i = 0; i < 20 && !globalThis.tracked.includes(CARD); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes(CARD));
  press(view, "down");
  assert.ok(globalThis.tracked.includes("others"));
});

test("the rail shows one tile per space with a pull request or agent in section order, each pull request with its repo mark, number and the status of its most urgent pane, then a card per space for the other panes", async () => {
  feedFixture();
  livePanes.push(pane("p9", "a1", { title: "loose", status: "working", program: agent() }));
  const { view, tick } = await mount();
  await tick();
  await tick();
  await tick();
  shownLayout = tree(RAIL);
  draw(view);
  const tiles = SECTIONED.map((b) => `rail-pr-space:${b}`);
  assert.deepEqual(globalThis.ids.filter((id) => /^rail-pr-space:[^-]+$/.test(id ?? "")), tiles);
  assert.ok(before(tiles[2], RAIL_AGENT("p9")) && before(RAIL_AGENT("p9"), tiles[3]));
  assert.ok(before(tiles.at(-1), "rail-card-s2"));
  tiles.forEach((id, i) => {
    assert.ok(textsIn(globalThis.logs.get(id)).includes("S"), id);
    assert.match(textsIn(globalThis.logs.get(`${id}-pr`)).join(""), new RegExp(String(100 + ATTENTION.indexOf(SECTIONED[i]))), id);
  });
  const marked = ATTENTION.filter((b) => globalThis.logs.has(`rail-pr-mark-space:${b}`));
  assert.deepEqual(marked, ["needs", "changes", "review"]);
  assert.equal(new Set(marked.map((b) => JSON.stringify(globalThis.logs.get(`rail-pr-mark-space:${b}`)))).size, 3);
  tiles.forEach((id, i) => assert.ok(globalThis.labels.get(id).startsWith(REASON[SECTIONED[i]]), id));
  click(tiles[0]);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "qneeds" }]);
});

test("a pull request's rail tile shows the mark of its most urgent pane, working above done above idle, while a click still goes to its last active pane", async () => {
  prs.feature = [open(412)];
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, status: "working" } : p));
  livePanes.push(pane("p8", "b1", { status: "idle", title: "tidy up", cwd: "/wt/shop/feature", branch: "feature", program: agent() }));
  liveAgents = liveAgents.map((a) => (a.pane === "p5" ? { ...a, since: NOW - 1000 } : a));
  alone("p3", "s4");
  const { view, tick } = await mount();
  await tick();
  shownLayout = tree(RAIL);
  const tile = `rail-pr-space:s2`, mark = `rail-pr-mark-space:s2`;
  const look = (id) => JSON.stringify(globalThis.logs.get(id).filter(([k]) => k !== "id"));
  const set = (id, status) => { livePanes = livePanes.map((p) => (p.pane === id ? { ...p, status } : p)); draw(view); };
  draw(view);
  const working = look("rail-agent-mark-space:s1"), done = look("rail-agent-mark-space:s4");
  assert.notEqual(working, done);
  assert.equal(look(mark), working);
  click(tile);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p5" }]);
  set("p8", "done");
  assert.equal(look(mark), working);
  set("p7", "idle");
  assert.equal(look(mark), done);
  click(tile);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p5" }]);
  set("p8", "idle");
  assert.ok(globalThis.ids.includes(tile));
  assert.ok(!globalThis.logs.has(mark));
});

test("Down walks the cards section by section, Needs you, Done, Working and Idle, with pull request cards in two sections between agent cards", async () => {
  livePanes.push(pane("p8", "a1", { status: "idle", title: "tidy up", cwd: "/wt/shop/fix", branch: "fix", program: agent() }));
  alone("p8", "s4");
  alone("p3", "s5");
  repos["/wt/shop/fix"] = { top: "/wt/shop/fix", dir: "/r/shop/.git/worktrees/fix", common: "/r/shop/.git", head: "refs/heads/fix" };
  prs.feature = [open(412)];
  prs.fix = [open(413, { headRefName: "fix" })];
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  const walk = [AGENT("p1"), AGENT("p3"), CARD, AGENT("p8")];
  assert.deepEqual(walk.map(sectionOf), ["section-blocked", "section-done", "section-working", "section-idle"]);
  const stops = [];
  for (let i = 0; i < 12; i++) {
    stops.push(...globalThis.tracked.filter((id) => walk.includes(id) && !stops.includes(id)));
    press(view, "down");
  }
  assert.deepEqual(stops, walk);
});

test("agent navigation follows the sections' cards in order, a pull request card's panes included", async () => {
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
});

const fullTheme = (name) => {
  const json = JSON.parse(readFileSync(new URL(`../themes/glass-${name}.json`, import.meta.url), "utf8"));
  return { ...json.colors, ...Object.fromEntries(json.ansi.map((c, i) => [`ansi${i}`, c])) };
};
const blend = (hex, ground) => {
  const n = (h, i) => parseInt(h.slice(i, i + 2), 16);
  const alpha = hex.length === 9 ? n(hex, 7) / 255 : 1;
  return `#${[1, 3, 5].map((i) => Math.round(alpha * n(hex, i) + (1 - alpha) * n(ground, i)).toString(16).padStart(2, "0")).join("")}`;
};

const ink = (log) => log.findLast(([k]) => k === "text_color")?.[1];
const painted = (log, ground, inherited = null, out = { texts: [], marks: [], grounds: new Set() }) => {
  const fill = log.find(([k]) => k === "bg")?.[1];
  const here = fill ? blend(fill, ground) : ground, color = ink(log) ?? inherited;
  out.grounds.add(here);
  if (color && log[0][0] === "svg") out.marks.push([color, here]);
  if (color && log.some(([k, a]) => k === "child" && typeof a === "string")) out.texts.push([color, here]);
  for (const kid of kids(log)) painted(kid, here, color, out);
  return out;
};

test("on both Glass themes every word on a pull request card and an agent card passes 4.5:1 and every icon 3:1 on the ground it is drawn on", async () => {
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name);
    globalThis.host.theme = () => t;
    feedFixture();
    livePanes.push(pane("x1", "a1", { status: "blocked", title: "loose", program: agent() }), pane("x2", "a1", { status: "done", title: "outside", cwd: "/home/u", branch: null, program: agent() }));
    for (const [b, rollup] of [["needs", [run_("SUCCESS")]], ["changes", [run_("FAILURE")]], ["review", [run_(null, "QUEUED")]]]) {
      prs[b] = [{ ...prs[b][0], statusCheckRollup: rollup, mergeable: "CONFLICTING", additions: 4, deletions: 2 }];
    }
    const { view, tick } = await mount();
    await tick();
    draw(view);
    const seen = { texts: [], marks: [], grounds: new Set() };
    for (const id of [...ATTENTION.map(cardOf), AGENT("x1"), AGENT("x2")]) painted(faceOf(id), t.chrome.slice(0, 7), null, seen);
    assert.ok(seen.texts.length > ATTENTION.length && seen.marks.length > 3, name);
    for (const [color, ground] of seen.texts) assert.ok(contrast(color, ground) >= 4.5, `${name} ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
    for (const [color, ground] of seen.marks) assert.ok(contrast(color, ground) >= 3, `${name} ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
  }
});

const fillOf = (log) => log.find(([k]) => k === "bg")?.[1];
const cardsFixture = () => {
  feedFixture();
  livePanes.push(pane("x1", "a1", { status: "working", title: "loose", program: agent() }), pane("x2", "d1", { title: "make" }), pane("x3", "b1", { cwd: "/home/u", branch: null }), pane("x4", "d1", { title: "logs" }));
  liveSpaces.push({ id: "s4", name: "spare", active: false, machine: null, folder: "/r/shop", tabs: [{ id: "d1", active: true }] });
  store.set("glass-sidebar.open", [SPARE_LINE]);
};
const segmentsOf = (...ids) => {
  const rows = globalThis.logs.get("glass-sidebar-rows");
  return rows ? kids(rows).filter((log) => ids.some((id) => holds(log, id))) : [];
};
const cardFills = () => {
  const parts = globalThis.ids.filter((id) => /^(repo|line|row)-/.test(id ?? ""));
  const faces = globalThis.ids.filter((id) => (/^(card-|rail-pr-)\[/.test(id ?? "") && !/\]-/.test(id)) || /^(rail-card-|rail-agent-space:|rail-pr-space:|card-space:)[^-]*$/.test(id ?? "")).map(faceOf);
  return [...segmentsOf(...parts), ...faces].map(fillOf);
};

test("on both Glass themes every card ground in the open sidebar, the rail and the hover overlay is translucent and, laid over the glass behind the sidebar, lighter than it", async () => {
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name);
    globalThis.host.theme = () => t;
    const glass = t.chrome.slice(0, 7), app = relLuminance(glass);
    const check = (where, fills, least) => {
      assert.ok(fills.length >= least, `${name} ${where}: ${fills.length} card grounds`);
      for (const fill of fills) {
        assert.match(fill ?? "", /^#[0-9a-f]{6}(?!ff)[0-9a-f]{2}$/i, `${name} ${where}: ${fill} is not translucent`);
        assert.ok(relLuminance(blend(fill, glass)) > app, `${name} ${where}: ${fill} over ${glass} is not lighter than it`);
      }
    };
    cardsFixture();
    shownLayout = tree();
    const { view, tick } = await mount();
    await tick();
    draw(view);
    check("the open sidebar", cardFills(), ATTENTION.length + 5);
    shownLayout = tree(RAIL);
    draw(view);
    check("the rail", cardFills(), ATTENTION.length + 3);
    draw((await mount("peek", { overlay: "o1" })).view);
    check("the hover overlay", cardFills(), ATTENTION.length + 3);
  }
});

const groundsById = () => {
  const out = new Map();
  const faces = globalThis.ids.filter((id) => (/^(card-|rail-pr-)\[/.test(id ?? "") && !/\]-/.test(id)) || /^(rail-card-|rail-agent-space:|rail-pr-space:|card-space:)[^-]*$/.test(id ?? ""));
  for (const id of faces) out.set(id, fillOf(faceOf(id)));
  const parts = globalThis.ids.filter((id) => /^(repo|line|row)-/.test(id ?? "") && !id.endsWith("-title"));
  for (const log of segmentsOf(...parts)) for (const id of parts.filter((id) => holds(log, id))) out.set(id, fillOf(log));
  return out;
};
const saidCurrent = () => [...globalThis.labels].filter(([, label]) => label.split(", ").includes(CURRENT)).map(([id]) => id).sort();

test("on both Glass themes only the card holding the focused pane draws on an opaque ground lighter than the glass, keeps its words and icons legible on it and says it is current, in the open sidebar, the rail and the hover overlay, and that card follows focus", async () => {
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name);
    globalThis.host.theme = () => t;
    cardsFixture();
    withChat({}, { tab: "e1" });
    liveSpaces.push({ id: "s5", name: "chat", active: false, machine: null, folder: "/home/u", tabs: [{ id: "e1", active: true }] });
    const glass = t.chrome.slice(0, 7);
    const focusOn = (pane) => {
      livePanes = livePanes.map((p) => ({ ...p, focused: p.pane === pane }));
      const shown = pane === "x3" ? "s1" : spaceOf(pane);
      liveSpaces = liveSpaces.map((s) => ({ ...s, active: s.id === shown }));
    };
    const check = (where, current, said) => {
      const grounds = groundsById();
      assert.ok(grounds.size > ATTENTION.length, `${name} ${where}: ${grounds.size} card grounds`);
      const opaque = [...grounds].filter(([, fill]) => /^#[0-9a-f]{6}(ff)?$/i.test(fill ?? "")).map(([id]) => id).sort();
      assert.deepEqual(opaque, [...current].sort(), `${name} ${where}`);
      for (const id of opaque) {
        assert.ok(relLuminance(grounds.get(id).slice(0, 7)) > relLuminance(glass), `${name} ${where}: ${id} ${grounds.get(id)} is not lighter than ${glass}`);
        const seen = painted(/^(card-|rail-)/.test(id) ? faceOf(id) : segmentsOf(id)[0], glass);
        assert.ok(seen.texts.length + seen.marks.length > 0, `${name} ${where}: ${id} draws nothing`);
        for (const [color, ground] of seen.texts) assert.ok(contrast(color, ground) >= 4.5, `${name} ${where} ${id}: ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
        for (const [color, ground] of seen.marks) assert.ok(contrast(color, ground) >= 3, `${name} ${where} ${id}: ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
      }
      assert.deepEqual(saidCurrent(), [...said].sort(), `${name} ${where}`);
    };
    const shop = ["repo-s4", `line-${SPARE_LINE}`, "row-x2", "row-x4"];
    const states = [
      ["qneeds", [cardOf("needs")], [cardOf("needs")], ["rail-pr-space:needs"]],
      ["x1", [AGENT("x1")], [AGENT("x1")], [RAIL_AGENT("x1")]],
      ["c1", [AGENT("c1")], [AGENT("c1")], [RAIL_AGENT("c1")]],
      ["x2", shop, [`line-${SPARE_LINE}`], ["rail-card-s4"]],
      ["x3", [], [], []],
    ];
    const { view, tick } = await mount();
    await tick();
    for (const [pane, list, said, rail] of states) {
      focusOn(pane);
      shownLayout = tree();
      draw(view);
      check(`the open sidebar, ${pane} focused`, list, said);
      shownLayout = tree(RAIL);
      draw(view);
      check(`the rail, ${pane} focused`, rail, rail);
    }
    focusOn("qneeds");
    draw((await mount("peek", { overlay: "o1" })).view);
    check("the hover overlay", [cardOf("needs")], [cardOf("needs")]);
  }
});

test("every pull request card and rail tile starts its spoken label with its reason, in the open sidebar, the rail and the hover overlay", async () => {
  cardsFixture();
  const named = (pattern) => globalThis.ids.filter((id) => pattern.test(id ?? "") && !/\]-/.test(id) && globalThis.ids.includes(`${id}-pr`));
  const reasons = (ids) => ids.forEach((id) => assert.ok(REASONS.some((r) => globalThis.labels.get(id).startsWith(REASON[r])), id));
  shownLayout = tree();
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(named(/^card-space:[^-]*$/).length, ATTENTION.length);
  reasons(named(/^card-space:[^-]*$/));
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(named(/^rail-pr-space:[^-]*$/).length, ATTENTION.length);
  reasons(named(/^rail-pr-space:[^-]*$/));
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.equal(named(/^card-space:[^-]*$/).length, ATTENTION.length);
  reasons(named(/^card-space:[^-]*$/));
});

const urlOf = (number, repo = "acme/web") => `https://github.com/${repo}/pull/${number}`;
const away = (number, repo = "acme/web") => `card-${JSON.stringify([urlOf(number, repo)])}`;
const mine = (number, extra = {}) => node(number, { author: { login: "mike" }, reviewRequests: [], url: urlOf(number), title: `Mine ${number}`, ...extra });
const asked = (number, extra = {}) => node(number, { url: urlOf(number), title: `Asked ${number}`, ...extra });
const chipTexts = () => textsIn(globalThis.logs.get(FILTER_ROW));
const shownCards = () => globalThis.ids.filter((id) => /^card-(\[|agent:)/.test(id ?? "") && !/(\]|agent:p\d+)-/.test(id)).length;

test("Mike's open pull requests with no pane show below the sections under their own heading as cards marked as having no pane, sorted by attention, and one that already has a card shows once", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(7, { reviewDecision: "APPROVED", statusCheckRollup: [run_("SUCCESS")], ...gate() }), mine(8, { isDraft: true }), node(412, { author: { login: "mike" }, reviewRequests: [], title: "Port the parser again" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [CARD, away(7), away(8)]);
  assert.ok(before("section-working", "away") && before("away", away(7)));
  assert.equal(headingCount("away"), "2");
  for (const id of [away(7), away(8)]) assert.equal(sectionOf(id), "away", id);
  for (const id of [away(7), away(8)]) {
    assert.ok(globalThis.logs.has(`${id}-away`), id);
    assert.ok(globalThis.labels.get(id).includes(AWAY), id);
    assert.ok(globalThis.labels.get(id).includes("acme/web"), id);
    assert.match(textsIn(globalThis.logs.get(`${id}-pr`)).join(""), /\d/);
  }
  assert.ok(!globalThis.logs.has(`${CARD}-away`));
  assert.ok(!globalThis.labels.get(CARD).includes(AWAY));
  assert.equal(cardIds().filter((id) => globalThis.labels.get(id).includes("#412")).length, 1);
});

test("a pull request with no pane is drawn as three rows like a local card: its title and the no-pane mark with no repo initial, then its repo name, head branch and author, then its number pill, checks, conflicts and reviewers, and no pane icons", async () => {
  found.mine = [mine(7, { latestReviews: [review("ada", "APPROVED")], statusCheckRollup: [run_("FAILURE")], mergeable: "CONFLICTING", headRefName: "fix/parser" })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(7);
  const rows = kids(faceOf(id)).flatMap(kids), [line, place, pull] = rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(textsIn(line), ["Mine 7"]);
  assert.ok(holds(line, `${id}-title`) && holds(line, `${id}-away`));
  for (const part of ["pr", "face-0", "checks", "author"]) assert.ok(!holds(line, `${id}-${part}`), part);
  assert.ok(holds(place, `${id}-branch`) && holds(place, `${id}-checkout`) && holds(place, `${id}-author`));
  assert.deepEqual(textsIn(place).slice(0, 2), ["web", "fix/parser"]);
  assert.deepEqual(svgsIn(place), [BRANCH]);
  assert.ok(!holds(place, `${id}-machine`));
  const at = (part) => kids(pull).findIndex((one) => holds(one, `${id}-${part}`));
  assert.deepEqual(["pr", "checks", "conflicts"].map(at), [0, 1, 2]);
  assert.ok(at("face-0") > at("conflicts"));
  assert.ok(globalThis.labels.get(id).includes("acme/web"));
  assert.ok(globalThis.labels.get(id).includes("fix/parser"));
  assert.ok(!globalThis.ids.some((one) => one?.startsWith("card-pane-") && holds(globalThis.logs.get(id), one)));
  click(id);
  assert.deepEqual(opened, [urlOf(7)]);
});

test("a pull request with no pane that asks for review names its own repo and head branch in its second row and spoken label", async () => {
  found.review = [asked(9, { url: "https://github.com/acme/shop/pull/9", headRefName: "sam/cache" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = away(9, "acme/shop"), place = kids(faceOf(id)).flatMap(kids)[1];
  assert.deepEqual(textsIn(place).slice(0, 2), ["shop", "sam/cache"]);
  assert.ok(globalThis.labels.get(id).includes("acme/shop") && globalThis.labels.get(id).includes("sam/cache"));
});

const rowsOf = (id) => kids(faceOf(id)).flatMap(kids);
const statusRings = (id, n) => Array.from({ length: n }, (_, i) => without(globalThis.logs.get(`${id}-face-${i}-ring`)));
const faceLabels = (id, n) => Array.from({ length: n }, (_, i) => globalThis.labels.get(`${id}-face-${i}`));
const times = (id, words) => globalThis.labels.get(id).split(words).length - 1;
const onlyAuthor = (id, end) => holds(end, `${id}-author`) && !textsIn(end).includes("Review");

test("a pull request of Mike's on GitHub only shows its reviewers on its third row, its author's face with no ring at the right end of its second row and no review word, and its spoken label names the author once", async () => {
  found.mine = [mine(7, { latestReviews: [review("ada", "APPROVED")], reviewRequests: [{ __typename: "User", login: "dee" }] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(7), [line, place, pull] = rowsOf(id);
  assert.ok(holds(pull, `${id}-face-0`) && holds(pull, `${id}-face-1`));
  assert.ok(!holds(line, `${id}-face-0`) && !holds(place, `${id}-face-0`) && !holds(line, `${id}-author`));
  assert.ok(onlyAuthor(id, kids(place).at(-1)));
  assert.ok(!globalThis.ids.includes(`${id}-review`));
  assert.ok(!globalThis.ids.includes(`${id}-author-ring`));
  assert.equal(letters(`${id}-author`), "M");
  assert.equal(times(id, "by mike"), 1);
  assert.equal(times(id, "ada, approved"), 1);
  assert.equal(times(id, "dee, waiting for review"), 1);
});

test("a pull request on GitHub only that asks for Mike's review shows each reviewer, Mike included, as a face with a status ring at the right end of its third row, ends its second row with its author's face with no ring and no review word, and its spoken label names the reason, the author and each reviewer once", async () => {
  found.review = [asked(9, { latestReviews: [review("ada", "APPROVED")], reviewRequests: [{ __typename: "User", login: "mike" }, { __typename: "User", login: "dee" }] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(9), [line, place, pull] = rowsOf(id);
  for (const n of [0, 1, 2]) assert.ok(holds(kids(pull).at(-1), `${id}-face-${n}`) && !holds(line, `${id}-face-${n}`) && !holds(place, `${id}-face-${n}`), String(n));
  assert.ok(!globalThis.ids.includes(`${id}-face-3`));
  const tones = statusRings(id, 3);
  assert.ok(tones[0] !== tones[1] && tones[1] === tones[2]);
  assert.deepEqual(faceLabels(id, 3), [faceLabel({ name: "ada", state: "approved" }), faceLabel({ name: "mike", state: "waiting" }), faceLabel({ name: "dee", state: "waiting" })]);
  assert.ok(!holds(line, `${id}-author`) && !holds(line, `${id}-pr`) && holds(pull, `${id}-pr`));
  assert.ok(onlyAuthor(id, kids(place).at(-1)));
  assert.ok(!textsIn(globalThis.logs.get(id)).includes("Review"));
  assert.ok(!globalThis.ids.includes(`${id}-author-ring`));
  assert.equal(letters(`${id}-author`), "S");
  assert.equal(times(id, REASON.asked), 1);
  assert.equal(times(id, "by sam"), 1);
  for (const face of ["ada, approved", "mike, waiting for review", "dee, waiting for review"]) assert.equal(times(id, face), 1, face);
});

test("the author's avatar of a pull request on GitHub only and of a local one downloads like a reviewer's and shows on the card, and an author GitHub names no login for, or one that is not a login, shows initials or nothing and downloads nothing", async () => {
  prs.feature = [open(412, { author: { login: "kim" } })];
  found.review = [asked(9, { reviewRequests: [] }), asked(10, { reviewRequests: [], author: null }), asked(11, { reviewRequests: [], author: { login: "../etc" } })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  await settle();
  draw(view);
  assert.deepEqual(fetched().sort(), ["kim", "sam"]);
  assert.equal(picture(`${CARD}-author`), "mods/glass-sidebar/.avatars/kim.png");
  assert.equal(picture(`${away(9)}-author`), "mods/glass-sidebar/.avatars/sam.png");
  assert.equal(letters(`${away(9)}-author`), "S");
  assert.ok(!globalThis.ids.includes(`${away(10)}-author`));
  assert.ok(holds(kids(rowsOf(away(10))[1]).at(-1), `${away(10)}-checkout`));
  assert.equal(times(away(10), "by "), 0);
  assert.equal(picture(`${away(11)}-author`), null);
  assert.ok(letters(`${away(11)}-author`));
  assert.equal(times(away(11), "by ../etc"), 1);
});

test("a local pull request card shows its author's face at the right end of its second row, after the machine name when more than one computer is connected, keeps its reviewers on its third row, shows no review word, and names the author once, and an agent card with no pull request shows no author", async () => {
  prs.feature = [open(412, { ...FOUR, author: { login: "sam" } })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const check = () => {
    const [, place, pull] = rowsOf(CARD);
    assert.ok(onlyAuthor(CARD, kids(place).at(-1)));
    assert.ok(holds(pull, `${CARD}-face-0`) && !holds(pull, `${CARD}-author`));
    assert.ok(!globalThis.ids.includes(`${CARD}-review`) && !globalThis.ids.includes(`${CARD}-author-ring`));
    assert.equal(letters(`${CARD}-author`), "S");
    assert.equal(times(CARD, "by sam"), 1);
    return place;
  };
  assert.ok(!holds(check(), `${CARD}-machine`));
  const agents = globalThis.ids.filter((one) => /^card-space:[^-]+$/.test(one ?? "") && one !== CARD);
  assert.ok(agents.length > 0);
  for (const one of agents) assert.ok(!globalThis.ids.includes(`${one}-author`), one);
  liveMachines = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  draw(view);
  const place = check(), at = (one) => kids(place).findIndex((part) => holds(part, one));
  assert.ok(at(`${CARD}-machine`) >= 0 && at(`${CARD}-machine`) === at(`${CARD}-author`) - 1);
});

test("a local card for a pull request that asks for Mike's review shows its author's face, no review word, and its reviewers on its third row", async () => {
  feedFixture();
  prs.asked = [open(101, { headRefName: "asked", title: "Change asked", author: { login: "sam" }, ...FOUR })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = cardOf("asked"), [line, place, pull] = rowsOf(id);
  assert.ok(globalThis.labels.get(id).startsWith(REASON.asked));
  assert.ok(onlyAuthor(id, kids(place).at(-1)));
  assert.ok(!globalThis.ids.includes(`${id}-review`));
  for (const n of [0, 1, 2, 3]) assert.ok(holds(pull, `${id}-face-${n}`) && !holds(line, `${id}-face-${n}`) && !holds(place, `${id}-face-${n}`), String(n));
});

test("a pull request with no pane whose head branch GitHub does not name shows its repo name alone in the second row, with no branch glyph", async () => {
  found.mine = [mine(7, { headRefName: null })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = away(7), place = kids(faceOf(id)).flatMap(kids)[1];
  assert.ok(holds(place, `${id}-branch`) && !holds(place, `${id}-checkout`));
  assert.deepEqual(textsIn(place), ["web"]);
  assert.deepEqual(svgsIn(place), []);
});

test("open pull requests that ask for Mike's review show as to-review cards under To review, with a pane or with none, while his own pull request with no pane stays on GitHub only, and name their author", async () => {
  feedFixture();
  found.review = [...found.review, asked(31, { author: { login: "sam" } })];
  found.mine = [mine(9, { reviewDecision: "CHANGES_REQUESTED" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const ids = cardIds();
  assert.deepEqual(new Set(ids.slice(5, 7)), new Set([cardOf("asked"), away(31)]));
  assert.deepEqual([...ids.slice(0, 5), ...ids.slice(7)], [...SECTIONED.filter((b) => b !== "asked").map(cardOf), away(9)]);
  for (const id of [cardOf("asked"), away(31)]) assert.equal(sectionOf(id), "section-review", id);
  assert.equal(sectionOf(away(9)), "away");
  for (const id of [away(31), cardOf("asked")]) assert.ok(globalThis.labels.get(id).startsWith(REASON.asked), id);
  assert.ok(!globalThis.labels.get(away(9)).includes(REASON.asked));
  assert.ok(globalThis.labels.get(away(31)).includes("sam"));
});

test("a pull request that asks for review where an agent of Mike's needs him still sorts as needs you", () => {
  const pr = { draft: false, review: null, checks: null, conflicts: false };
  assert.equal(reasonOf(pr, [{ status: "blocked" }], "review"), "needs");
  assert.equal(reasonOf(pr, [{ status: "idle" }], "review"), "asked");
  assert.equal(reasonOf({ ...pr, review: "changes" }, [], "review"), "asked");
  assert.equal(reasonOf({ ...pr, review: "changes" }, [], "mine"), "changes");
});

test("the GitHub search only reads: one GraphQL query, never a mutation, for Mike's open pull requests and the open ones that request his review, a team's included, capped in count", async () => {
  const { tick } = await mount();
  await tick();
  assert.equal(searches.length, 1);
  const [args, options] = searches[0];
  assert.deepEqual(args.slice(0, 3), ["api", "graphql", "-f"]);
  assert.equal(args.length, 4);
  assert.equal(args[3], `query=${QUERY}`);
  assert.match(QUERY, /^query \{/);
  assert.doesNotMatch(QUERY, /\b(mutation|subscription)\b/i);
  assert.match(QUERY, /is:pr is:open[^"]* author:@me/);
  assert.match(QUERY, /is:pr is:open[^"]* review-requested:@me/);
  assert.doesNotMatch(QUERY, /user-review-requested/);
  assert.equal((QUERY.match(new RegExp(`type: ISSUE, first: ${CAP}\\)`, "g")) ?? []).length, 2);
  assert.equal((QUERY.match(new RegExp(`type: ISSUE, first: ${CAP}\\) \\{ issueCount `, "g")) ?? []).length, 2);
  assert.match(QUERY, /^query \{ viewer \{ login \} /);
  assert.equal(options.on, null);
  assert.ok(Number.isFinite(options.timeout) && options.timeout > 0);
});

const answer = (data) => JSON.stringify({ data: { viewer: { login: "mike" }, mine: { issueCount: 1, nodes: [mine(7)] }, review: { issueCount: 1, nodes: [asked(31)] }, ...data } });
const numbers = (list) => list.map((pr) => pr.number);
const badNodes = () => [null, 3, "x", {}, mine(0), mine(-2), mine(1.5), mine("8"), mine(9, { isDraft: "no" }), mine(10, { title: "" }), mine(11, { title: "  " }), mine(12, { title: null }),
  mine(13, { url: "https://github.com/acme/web/issues/13" }), mine(14, { url: "javascript:alert(1)" }), mine(15, { url: urlOf(150) }), mine(16, { url: "http://github.com/acme/web/pull/16" }),
  mine(17, { url: `${urlOf(17)}?x=1` }), mine(18, { url: null }), mine(19, { url: "https://github.com@evil.test/acme/web/pull/19" }), mine(20, { url: "https://github.com\\evil.test/acme/web/pull/20" })];

test("readSearch keeps Mike's login, each search's results and GitHub's total for each search", () => {
  const read = readSearch(answer({ mine: { issueCount: 34, nodes: [mine(7)] }, review: { issueCount: 0, nodes: [] } }));
  assert.equal(read.me, "mike");
  assert.deepEqual(numbers(read.mine), [7]);
  assert.equal(read.mine[0].url, urlOf(7));
  assert.deepEqual(read.review, []);
  assert.deepEqual(read.total, { mine: 34, review: 0 });
});

test("readSearch refuses an answer that is not JSON, has no data, no viewer login, a search without its list, or a search without a whole count", () => {
  for (const text of ["<html>", "null", "{}", JSON.stringify({ data: null })]) assert.throws(() => readSearch(text), text);
  const bad = [
    { viewer: null }, { viewer: {} }, { viewer: { login: "" } }, { viewer: { login: " " } }, { viewer: { login: 7 } },
    ...["mine", "review"].flatMap((kind) => [
      { [kind]: undefined }, { [kind]: null }, { [kind]: { issueCount: 1 } }, { [kind]: { issueCount: 1, nodes: "x" } }, { [kind]: { issueCount: 1, nodes: {} } },
      { [kind]: { nodes: [] } }, { [kind]: { issueCount: null, nodes: [] } }, { [kind]: { issueCount: -1, nodes: [] } }, { [kind]: { issueCount: 1.5, nodes: [] } }, { [kind]: { issueCount: "3", nodes: [] } },
    ]),
  ];
  for (const data of bad) assert.throws(() => readSearch(answer(data)), TypeError, JSON.stringify(data));
  assert.doesNotThrow(() => readSearch(answer({})));
});

test("readSearch drops each result that is not a pull request with its own pull request address on a plain host, and keeps the good one beside them", () => {
  for (const kind of ["mine", "review"]) for (const bad of badNodes()) {
    assert.deepEqual(numbers(readSearch(answer({ [kind]: { issueCount: 2, nodes: [bad, mine(21)] } }))[kind]), [21], `${kind} ${JSON.stringify(bad)}`);
  }
});

test("readSearch keeps no more than the cap from each search, the first ones in GitHub's order", () => {
  const nodes = Array.from({ length: CAP + 5 }, (_, i) => mine(200 + i));
  const read = readSearch(answer({ mine: { issueCount: 99, nodes }, review: { issueCount: 99, nodes } }));
  for (const kind of ["mine", "review"]) assert.deepEqual(numbers(read[kind]), numbers(nodes.slice(0, CAP)), kind);
  assert.deepEqual(read.total, { mine: 99, review: 99 });
});

const saved = (number, extra = {}) => ({ number, draft: false, title: `Saved ${number}`, reviewers: [], author: "mike", url: urlOf(number), ...extra });

test("searchOf reads a saved search that is missing or not an object as empty, with no login and nothing more on GitHub", () => {
  for (const value of [null, undefined, "x", 3, [], {}]) assert.deepEqual(searchOf(value), { me: null, mine: [], review: [], total: { mine: 0, review: 0 }, done: { mine: false, review: false } }, JSON.stringify(value));
});

test("searchOf keeps a saved login only when it is a name, and a saved list only when it is a list", () => {
  assert.equal(searchOf({ me: "mike" }).me, "mike");
  for (const me of ["", " ", 7, {}, ["mike"]]) assert.equal(searchOf({ me }).me, null, JSON.stringify(me));
  for (const list of ["x", {}, null, 3]) assert.deepEqual(searchOf({ mine: list, review: list }), searchOf(null), JSON.stringify(list));
});

test("searchOf drops each saved entry that is not a pull request with its own pull request address on a plain host, and keeps the good one beside them", () => {
  const bad = [null, 3, "x", {}, saved(0), saved(-2), saved(1.5), saved("8"), saved(9, { draft: "no" }), saved(10, { title: "" }), saved(11, { title: " " }),
    saved(13, { url: "https://github.com/acme/web/issues/13" }), saved(14, { url: "javascript:alert(1)" }), saved(15, { url: urlOf(150) }), saved(18, { url: null }),
    saved(19, { url: "https://github.com@evil.test/acme/web/pull/19" }), saved(20, { url: "https://github.com\\evil.test/acme/web/pull/20" })];
  for (const kind of ["mine", "review"]) for (const one of bad) assert.deepEqual(numbers(searchOf({ [kind]: [one, saved(21)] })[kind]), [21], `${kind} ${JSON.stringify(one)}`);
});

test("searchOf keeps every saved pull request once, or no more than the cap it is given, the first ones in order, and counts a cut list as not done", () => {
  const list = Array.from({ length: CAP + 5 }, (_, i) => saved(300 + i)), done = { mine: true, review: true };
  const whole = searchOf({ mine: [...list, saved(300)], review: list, done });
  for (const kind of ["mine", "review"]) assert.deepEqual(numbers(whole[kind]), numbers(list), kind);
  assert.deepEqual(whole.done, done);
  const cut = searchOf({ mine: list, review: list.slice(0, 2), done }, CAP);
  assert.deepEqual(numbers(cut.mine), numbers(list.slice(0, CAP)));
  assert.deepEqual(cut.done, { mine: false, review: true });
  for (const flag of [undefined, null, "true", 1, {}]) assert.deepEqual(searchOf({ mine: list, done: { mine: flag } }).done.mine, false, JSON.stringify(flag));
});

test("searchOf keeps a saved total only when it is a whole count at least as large as the list, else counts the list", () => {
  const two = [saved(1), saved(2)];
  assert.deepEqual(searchOf({ mine: two, review: two, total: { mine: 34, review: 5 } }).total, { mine: 34, review: 5 });
  for (const kind of ["mine", "review"]) for (const total of [undefined, null, "34", { [kind]: -1 }, { [kind]: 1.5 }, { [kind]: "34" }, { [kind]: 1 }, { [kind]: null }]) {
    assert.equal(searchOf({ [kind]: two, total }).total[kind], 2, `${kind} ${JSON.stringify(total)}`);
  }
});

test("the view reads the search through readSearch and the shared search through searchOf, so a bad result shows no card in the list or the hover overlay", async () => {
  found.mine = [{}, mine(14, { url: "javascript:alert(1)" }), mine(19, { url: "https://github.com@evil.test/acme/web/pull/19" }), mine(21)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [away(21)]);
  save(SEARCH, { mine: [saved(5, { url: "javascript:alert(1)" }), saved(6)], review: "x" });
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  draw(peek.view);
  assert.deepEqual(cardIds(), [away(6)]);
});

test("the search runs again only after the refresh interval, only while the window shows, never from the control row or the hover overlay, and a call that has not answered holds back no drawing", async () => {
  const top = await mount("top");
  await top.tick();
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  await peek.tick();
  assert.equal(searches.length, 0);
  shownLayout = tree();
  const { tick } = await mount();
  await tick();
  assert.equal(searches.length, 1);
  Date.now = () => NOW + EVERY - 1;
  await tick();
  assert.equal(searches.length, 1);
  Date.now = () => NOW + EVERY;
  await tick();
  assert.equal(searches.length, 2);
  shownWindow = { ...shownWindow, visible: false };
  Date.now = () => NOW + 3 * EVERY;
  await tick();
  assert.equal(searches.length, 2);
  globalThis.host.exec = ((real) => async (command, args, options) => {
    if (command !== "gh" || args[0] !== "api") return real(command, args, options);
    searches.push([args, options]);
    return new Promise(() => {});
  })(globalThis.host.exec);
  shownWindow = { ...shownWindow, visible: true };
  prs.feature = [open(412)];
  const held = await mount();
  await held.tick();
  draw(held.view);
  assert.deepEqual(cardIds(), [CARD]);
  const waiting = searches.length;
  Date.now = () => NOW + 9 * EVERY;
  await held.tick();
  assert.equal(searches.length, waiting);
});

const searchFailures = [
  ["gh is missing or the machine is away", async () => { throw new Error("spawn gh ENOENT"); }],
  ["gh runs past its time limit", async () => { throw new Error("timed out"); }],
  ["gh is stopped at its time limit and exits with no code", async () => ({ code: null, stdout: "", stderr: "" })],
  ["gh is signed out", async () => ({ code: 1, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login" })],
  ["gh answers with something that is not JSON", async () => ({ code: 0, stdout: "<html>", stderr: "" })],
  ["gh answers without both searches", async () => ({ code: 0, stdout: JSON.stringify({ data: { mine: { nodes: [] } } }), stderr: "" })],
];

const failSearch = (answer) => {
  let failing = true;
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[3] === `query=${QUERY}` && failing
    ? (searches.push([args, options]), answer())
    : real(command, args, options)))(globalThis.host.exec);
  return () => { failing = false; };
};

for (const [why, answer] of searchFailures) {
  test(`when ${why} after a good search, the cards without a pane and the to-review cards stay, the shared search stays, and no error shows`, async () => {
    found.mine = [mine(7)];
    found.review = [asked(31)];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.deepEqual(cardIds().sort(), [away(7), away(31)].sort());
    const good = structuredClone(store.get(SEARCH));
    failSearch(answer);
    Date.now = () => NOW + EVERY;
    await tick();
    draw(view);
    assert.equal(searches.length, 2);
    assert.deepEqual(cardIds().sort(), [away(7), away(31)].sort());
    assert.deepEqual(store.get(SEARCH), good);
    assert.deepEqual(view.search.shown(), good);
    assert.ok(!globalThis.texts.some(([, text]) => /gh|auth|ENOENT|html|timed/i.test(text)));
  });

  test(`when ${why}, the search is tried again after the short wait, well before the regular interval, and a good answer brings the regular interval back`, async () => {
    const { tick } = await mount();
    await tick();
    assert.equal(searches.length, 1);
    const recover = failSearch(answer);
    Date.now = () => NOW + EVERY;
    await tick();
    assert.equal(searches.length, 2);
    assert.ok(SOON <= EVERY / 2);
    Date.now = () => NOW + EVERY + SOON - 1;
    await tick();
    assert.equal(searches.length, 2);
    Date.now = () => NOW + EVERY + SOON;
    await tick();
    assert.equal(searches.length, 3);
    recover();
    Date.now = () => NOW + EVERY + 2 * SOON;
    await tick();
    assert.equal(searches.length, 4);
    Date.now = () => NOW + EVERY + 3 * SOON;
    await tick();
    assert.equal(searches.length, 4);
    Date.now = () => NOW + 2 * EVERY + 2 * SOON - 1;
    await tick();
    assert.equal(searches.length, 4);
    Date.now = () => NOW + 2 * EVERY + 2 * SOON;
    await tick();
    assert.equal(searches.length, 5);
  });
}

test("a good search after a failed one replaces the shown result, so a pull request that closed or merged meanwhile goes away", async () => {
  found.mine = [mine(7), mine(8)];
  found.review = [asked(31)];
  const { view, tick } = await mount();
  await tick();
  const recover = failSearch(searchFailures[0][1]);
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.deepEqual(cardIds().sort(), [away(7), away(8), away(31)].sort());
  recover();
  found.mine = [mine(8)];
  found.review = [];
  Date.now = () => NOW + EVERY + SOON;
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [away(8)]);
  assert.deepEqual(numbers(store.get(SEARCH).mine), [8]);
  assert.deepEqual(store.get(SEARCH).review, []);
});

test("after a restart the sidebar shows the saved search until a search answers, keeps it when the first search fails, and replaces it with the first good answer", async () => {
  save(SEARCH, { me: "mike", mine: [saved(5), saved(6)], review: [], total: { mine: 2, review: 0 } });
  const before = searchOf(store.get(SEARCH));
  const recover = failSearch(searchFailures[3][1]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(searches.length, 1);
  assert.deepEqual(cardIds().sort(), [away(5), away(6)].sort());
  assert.deepEqual(store.get(SEARCH), before);
  assert.deepEqual(numbers(view.search.shown().mine), [5, 6]);
  recover();
  found.mine = [mine(6)];
  Date.now = () => NOW + SOON;
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [away(6)]);
});

const SHOP_REMOTE = "origin\tgit@github.com:Acme/Shop.git (fetch)\norigin\tgit@github.com:Acme/Shop.git (push)\n";

test("a pull request from the search whose branch a pane has checked out in a repo with its GitHub remote is local, even before the branch read answers: it draws as the three-row card in its section, and a click or Enter opens that pane, never the browser, in the list and the rail", async () => {
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  found.mine = [mine(412, { url: "https://github.com/acme/shop/pull/412", title: "Port the parser" })];
  const release = holdBranch("feature");
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  assert.deepEqual(cardIds(), [CARD]);
  assert.equal(sectionOf(CARD), "section-working");
  assert.ok(!globalThis.ids.includes("away") && !globalThis.ids.includes(`${CARD}-away`));
  assert.equal(kids(faceOf(CARD)).flatMap(kids).length, 3);
  assert.ok(globalThis.ids.includes(`${CARD}-branch`) && globalThis.ids.includes(`${CARD}-pull`));
  click(CARD);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p7" }]);
  commands = [];
  for (let i = 0; i < 9 && !globalThis.tracked.includes(CARD); i++) press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  shownLayout = tree(RAIL);
  draw(view);
  click(`rail-pr-space:s2`);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p7" }]);
  assert.ok(!globalThis.logs.has(`rail-pr-away-space:s2`));
  assert.deepEqual(opened, []);
  release();
  await settle();
  shownLayout = tree();
  draw(view);
  assert.deepEqual(cardIds(), [CARD]);
});

test("a pull request from the search stays a one-line card that opens in the browser when its branch is checked out only in another repo, it comes from a fork, or the checkout has no GitHub remote", async () => {
  found.mine = [mine(7), mine(8, { url: "https://github.com/acme/shop/pull/8", isCrossRepository: true })];
  repos["/r/shop"].remotes = "";
  found.review = [asked(9, { url: "https://github.com/acme/shop/pull/9", headRefName: "main" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const shop = (n) => `card-${JSON.stringify([`https://github.com/acme/shop/pull/${n}`])}`;
  for (const id of [away(7), shop(8), shop(9)]) {
    assert.equal(sectionOf(id), id === shop(9) ? "section-review" : "away", id);
    assert.ok(globalThis.logs.has(`${id}-away`), id);
    click(id);
  }
  assert.deepEqual(opened, [urlOf(7), "https://github.com/acme/shop/pull/8", "https://github.com/acme/shop/pull/9"]);
  assert.deepEqual(commands, []);
});

test("a checkout's GitHub repos come from its remotes' addresses, in any case and form, and a local path or file address names none", () => {
  const text = ["origin\tgit@github.com:Acme/Shop.git (fetch)", "origin\tgit@github.com:Acme/Shop.git (push)", "up\thttps://github.com/acme/web (fetch)",
    "ent\tssh://git@ghe.example:22/team/tool.git/ (fetch)", "disk\t/srv/repo (fetch)", "file\tfile:///srv/a/b (fetch)", ""].join("\n");
  assert.deepEqual(remotesOf(text), ["acme/shop", "acme/web", "team/tool"]);
  assert.deepEqual(remotesOf(""), []);
});

test("when git cannot list a checkout's remotes, the pane still shows in its repo and a pull request from the search stays one that opens in the browser", async () => {
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  found.mine = [mine(412, { url: "https://github.com/acme/shop/pull/412" })];
  globalThis.host.exec = ((real) => async (command, args, options) => {
    if (command !== "git" || args[0] !== "remote") return real(command, args, options);
    if (options.cwd === "/wt/shop/feature") throw new Error("the machine is away");
    return { code: 128, stdout: "", stderr: "fatal: unable to read config" };
  })(globalThis.host.exec);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(inRepo("p2") && inRepo("p4"));
  const id = `card-${JSON.stringify(["https://github.com/acme/shop/pull/412"])}`;
  assert.equal(sectionOf(id), "away");
  click(id);
  assert.deepEqual(opened, ["https://github.com/acme/shop/pull/412"]);
});

for (const [why, failure] of [
  ["cannot reach the machine", async () => { throw new Error("the machine is away"); }],
  ["exits non-zero", async () => ({ code: 128, stdout: "", stderr: "fatal: unable to read config" })],
]) {
  test(`when git's remote read ${why}, the place is asked again only after a minute, and a pull request from the search becomes local once the read answers, before the branch read answers`, async () => {
    repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
    found.mine = [mine(412, { url: "https://github.com/acme/shop/pull/412" })];
    let fail = true;
    const reads = [];
    globalThis.host.exec = ((real) => async (command, args, options) => {
      if (command !== "git" || args[0] !== "remote" || options.cwd !== "/wt/shop/feature") return real(command, args, options);
      reads.push(options.cwd);
      return fail ? failure() : real(command, args, options);
    })(globalThis.host.exec);
    holdBranch("feature");
    const { view, tick } = await mount();
    await tick();
    draw(view);
    const id = `card-${JSON.stringify(["https://github.com/acme/shop/pull/412"])}`;
    assert.equal(reads.length, 1);
    assert.equal(sectionOf(id), "away");
    fail = false;
    Date.now = () => NOW + RETRY - 1;
    await tick();
    assert.equal(reads.length, 1);
    Date.now = () => NOW + RETRY;
    await tick();
    assert.equal(reads.length, 2);
    draw(view);
    assert.deepEqual(cardIds(), [CARD]);
    assert.equal(sectionOf(CARD), "section-working");
    assert.ok(!globalThis.ids.includes(id));
    Date.now = () => NOW + 10 * RETRY;
    await tick();
    assert.equal(reads.length, 2);
  });
}

test("a pull request from the search whose address names its repo in mixed case is local in a checkout whose remote names it in lower case", async () => {
  repos["/wt/shop/feature"].remotes = "origin\thttps://github.com/acme/shop.git (fetch)\norigin\thttps://github.com/acme/shop.git (push)\n";
  found.mine = [mine(412, { url: "https://github.com/Acme/Shop/pull/412" })];
  holdBranch("feature");
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [CARD]);
  assert.equal(sectionOf(CARD), "section-working");
  assert.ok(!globalThis.ids.includes("away"));
});

test("a click or Enter on a card with no pane opens its pull request in the browser and moves no pane, in the list and in the rail", async () => {
  found.mine = [mine(7)];
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  click(away(7));
  assert.deepEqual(opened, [urlOf(7)]);
  for (let i = 0; i < 20 && !globalThis.tracked.includes(away(7)); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes(away(7)));
  press(view, "enter");
  assert.deepEqual(opened, [urlOf(7), urlOf(7)]);
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.logs.has(`rail-pr-away-${JSON.stringify([urlOf(7)])}`));
  click(`rail-pr-${JSON.stringify([urlOf(7)])}`);
  assert.deepEqual(opened, [urlOf(7), urlOf(7), urlOf(7)]);
  assert.deepEqual(commands, []);
});

test("the All, Mine and To review chips sit above the cards with no number on any chip, and each shows only its cards in the list and the rail, an agent card counting as Mine and showing under every chip while it needs you", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(7)];
  found.review = [asked(31), asked(32)];
  alone("p3", "s4");
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(before(FILTER_ROW, AGENT("p1")) && before(FILTER_ROW, away(31)));
  assert.ok(chipTexts().length > 0);
  assert.ok(chipTexts().every((text) => !/\d/.test(text)), JSON.stringify(chipTexts()));
  const shown = () => new Set(cardIds());
  const agentsShown = () => ["p1", "p3"].filter((pane) => globalThis.ids.includes(AGENT(pane)));
  assert.deepEqual(shown(), new Set([CARD, away(7), away(31), away(32)]));
  assert.deepEqual(agentsShown(), ["p1", "p3"]);
  click("filter-mine");
  assert.equal(store.get(FILTER), "mine");
  draw(view);
  assert.deepEqual(shown(), new Set([CARD, away(7)]));
  assert.deepEqual(agentsShown(), ["p1", "p3"]);
  assert.ok(chipTexts().every((text) => !/\d/.test(text)), JSON.stringify(chipTexts()));
  click("filter-review");
  draw(view);
  assert.deepEqual(shown(), new Set([away(31), away(32)]));
  assert.deepEqual(agentsShown(), ["p1"]);
  assert.ok(globalThis.ids.includes("line-s3"));
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => /^rail-pr-\[[^\]]*\]$/.test(id ?? "")).sort(), [away(31), away(32)].map((id) => `rail-pr-${id.slice(5)}`).sort());
  assert.ok(globalThis.ids.includes(RAIL_AGENT("p1")) && !globalThis.ids.includes(RAIL_AGENT("p3")));
  shownLayout = tree();
  draw(view);
  click("filter-all");
  draw(view);
  assert.deepEqual(shown(), new Set([CARD, away(7), away(31), away(32)]));
});

test("each chip has a spoken label with its count and says which one is chosen, and no chips show while there is no card", async () => {
  livePanes = livePanes.filter((p) => !p.program?.agent);
  found.mine = [mine(7)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const name of FILTERS) {
    store.set(FILTER, name);
    draw(view);
    const n = shownCards(), heard = globalThis.labels.get(`filter-${name}`);
    assert.ok(heard.split(/\D+/).includes(String(n)), `${name}: ${heard} does not say ${n}`);
  }
  store.set(FILTER, "all");
  draw(view);
  assert.equal(new Set(FILTERS.map((name) => globalThis.labels.get(`filter-${name}`))).size, 3);
  const chosen = () => FILTERS.filter((name) => globalThis.logs.get(`filter-${name}`).some(([k, v]) => k === "aria_selected" && v === true));
  assert.deepEqual(chosen(), ["all"]);
  click("filter-mine");
  draw(view);
  assert.deepEqual(chosen(), ["mine"]);
  found.mine = [];
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(FILTER_ROW));
});

test("the keyboard reaches the chips first: Right and Left move the choice, Enter moves it on, and Down goes on to the project pill and then the cards", async () => {
  prs.feature = [open(412)];
  found.review = [asked(31)];
  alone("p3", "s4");
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  assert.ok(globalThis.tracked.includes(FILTER_ROW));
  const steps = [];
  for (const key of ["right", "right", "right", "left", "left", "left", "enter", "enter", "enter"]) {
    press(view, key);
    steps.push(store.get(FILTER) ?? "all");
    assert.ok(globalThis.tracked.includes(FILTER_ROW), key);
  }
  assert.deepEqual(steps, ["mine", "review", "review", "mine", "all", "all", "mine", "review", "all"]);
  const next = [PROJECT_PILL, WT_BUTTON, "section-blocked", AGENT("p1"), "section-done", AGENT("p3"), "section-working", CARD, "section-review", away(31)].map((id) => {
    press(view, "down");
    return globalThis.tracked.includes(id);
  });
  assert.deepEqual(next, next.map(() => true));
});

test("the chosen chip is shared state, so it survives a restart and the hover overlay shows the same choice, and a saved choice it does not know shows all", async () => {
  prs.feature = [open(412)];
  found.review = [asked(31)];
  const first = await mount();
  await first.tick();
  draw(first.view);
  click("filter-review");
  assert.equal(store.get(FILTER), "review");
  const again = await mount();
  await again.tick();
  draw(again.view);
  assert.deepEqual(cardIds(), [away(31)]);
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  draw(peek.view);
  assert.deepEqual(cardIds(), [away(31)]);
  for (const saved of ["nope", 3, null, ["mine"]]) {
    store.set(FILTER, saved);
    draw(peek.view);
    assert.deepEqual(new Set(cardIds()), new Set([CARD, away(31)]), JSON.stringify(saved));
  }
});

const optionIds = () => globalThis.ids.filter((id) => /^project-\d+$/.test(id ?? ""));
const optionNamed = (name) => optionIds().find((id) => globalThis.labels.get(id) === name);
const projectFixture = async () => {
  prs.feature = [open(412)];
  found.review = [asked(31)];
  const mounted = await mount();
  await mounted.tick();
  draw(mounted.view);
  return mounted;
};

test("the project pill sits beside the chips in a group of its own, opens a menu of all projects and each project or space the cards belong to, and a pick shows only that project's cards, in the list, Other panes and the rail, finding a space's Other panes card by its repo, while a card whose agent needs Mike still shows", async () => {
  alone("p3", "s5");
  spare();
  livePanes.push(pane("p9", "e1", { cwd: "/home/u", branch: null }));
  liveSpaces.push({ id: "s6", name: "blog", active: false, machine: null, folder: "/home/u", tabs: [{ id: "e1", active: true }] });
  const { view } = await projectFixture();
  assert.ok(globalThis.ids.includes(PROJECT_PILL) && !holds(globalThis.logs.get(FILTER_ROW), PROJECT_PILL));
  assert.ok(holds(globalThis.logs.get("glass-sidebar-filters"), FILTER_ROW) && holds(globalThis.logs.get("glass-sidebar-filters"), PROJECT_PILL));
  assert.deepEqual(optionIds(), []);
  click(PROJECT_PILL);
  draw(view);
  const names = optionIds().map((id) => globalThis.labels.get(id));
  assert.equal(names.length, 5);
  assert.deepEqual(new Set(names.slice(1)), new Set(["blog", "notes", "shop", "web"]));
  click(optionNamed("web"));
  assert.equal(store.get(PROJECT), "web");
  draw(view);
  assert.deepEqual(optionIds(), []);
  assert.deepEqual(new Set(cardIds()), new Set([away(31)]));
  assert.ok(globalThis.ids.includes(AGENT("p1")) && !globalThis.ids.includes(AGENT("p3")));
  assert.ok(!globalThis.ids.includes("others"));
  assert.ok(textsIn(globalThis.logs.get(PROJECT_PILL)).includes("web"));
  assert.match(globalThis.labels.get(PROJECT_PILL), /\bweb\b/);
  store.set(PROJECT, "blog");
  draw(view);
  assert.deepEqual(cardIds(), []);
  assert.ok(globalThis.ids.includes("line-s6") && !globalThis.ids.includes(`line-${SPARE_LINE}`) && !globalThis.ids.includes("line-s3"));
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.ids.includes("rail-card-s6") && !globalThis.ids.includes("rail-card-s4"));
  assert.ok(globalThis.ids.includes(RAIL_AGENT("p1")) && !globalThis.ids.includes(RAIL_AGENT("p3")));
  shownLayout = tree();
  store.set(PROJECT, "shop");
  draw(view);
  assert.ok(globalThis.ids.includes(`line-${SPARE_LINE}`) && !globalThis.ids.includes("line-s6") && !globalThis.ids.includes("line-s3"));
  assert.deepEqual(new Set(cardIds()), new Set([CARD]));
  assert.ok(globalThis.ids.includes(AGENT("p3")));
  click(PROJECT_PILL);
  draw(view);
  click(optionNamed("All projects"));
  assert.equal(store.get(PROJECT), null);
  draw(view);
  assert.deepEqual(new Set(cardIds()), new Set([CARD, away(31)]));
  assert.ok(globalThis.ids.includes(`line-${SPARE_LINE}`) && globalThis.ids.includes("line-s3") && globalThis.ids.includes("line-s6"));
});

test("the project pill has a spoken label that names the choice and whether its menu is open, and each option says which one is chosen", async () => {
  store.set(PROJECT, "shop");
  const { view } = await projectFixture();
  assert.match(globalThis.labels.get(PROJECT_PILL), /\bshop\b/);
  assert.match(globalThis.labels.get(PROJECT_PILL), /collapsed/);
  click(PROJECT_PILL);
  draw(view);
  assert.match(globalThis.labels.get(PROJECT_PILL), /expanded/);
  const chosen = optionIds().filter((id) => globalThis.logs.get(id).some(([k, v]) => k === "aria_selected" && v === true));
  assert.deepEqual(chosen.map((id) => globalThis.labels.get(id)), ["shop"]);
  store.set(PROJECT, null);
  click(PROJECT_PILL);
  draw(view);
  assert.doesNotMatch(globalThis.labels.get(PROJECT_PILL), /\bshop\b/);
});

test("the keyboard reaches the project pill after the chips: Enter opens its menu, Up and Down move the highlight, Enter picks, Escape shuts it with no change, and focus stays on the pill", async () => {
  const { view, focus } = await projectFixture();
  focus.focus();
  draw(view);
  press(view, "down");
  assert.ok(globalThis.tracked.includes(PROJECT_PILL));
  press(view, "enter");
  assert.ok(optionIds().length > 1);
  const highlighted = () => optionIds().filter((id) => globalThis.logs.get(id).some(([k]) => k === "aria_active_descendant")).map((id) => globalThis.labels.get(id));
  assert.deepEqual(highlighted(), ["All projects"]);
  press(view, "down");
  press(view, "down");
  press(view, "up");
  const target = highlighted()[0];
  assert.notEqual(target, "All projects");
  press(view, "escape");
  assert.deepEqual(optionIds(), []);
  assert.equal(store.get(PROJECT), undefined);
  assert.ok(globalThis.tracked.includes(PROJECT_PILL));
  assert.deepEqual(commands, []);
  press(view, "enter");
  press(view, "down");
  press(view, "down");
  press(view, "up");
  press(view, "enter");
  assert.equal(store.get(PROJECT), target);
  assert.deepEqual(optionIds(), []);
  assert.ok(globalThis.tracked.includes(PROJECT_PILL));
  press(view, "enter");
  assert.deepEqual(highlighted(), [target]);
  for (let i = 0; i < 10; i++) press(view, "up");
  press(view, "enter");
  assert.equal(store.get(PROJECT), null);
  press(view, "down");
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
  press(view, "down");
  assert.ok(globalThis.tracked.includes("section-blocked"));
});

test("a press outside the open project menu shuts it, and the press on the pill that shut it does not open it again", async () => {
  const { view } = await projectFixture();
  click(PROJECT_PILL);
  draw(view);
  assert.ok(optionIds().length > 1);
  globalThis.outs.get(`${PROJECT_PILL}-menu`)({}, { notify() {} });
  click(PROJECT_PILL);
  draw(view);
  assert.deepEqual(optionIds(), []);
  Date.now = () => NOW + 1000;
  click(PROJECT_PILL);
  draw(view);
  assert.ok(optionIds().length > 1);
  click(PROJECT_PILL);
  draw(view);
  assert.deepEqual(optionIds(), []);
});

test("the chosen project is shared state, so it survives a restart and the hover overlay shows it, and a saved value that is not a project name shows all", async () => {
  const first = await projectFixture();
  click(PROJECT_PILL);
  draw(first.view);
  click(optionNamed("web"));
  const again = await mount();
  await again.tick();
  draw(again.view);
  assert.deepEqual(cardIds(), [away(31)]);
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  draw(peek.view);
  assert.deepEqual(cardIds(), [away(31)]);
  for (const saved of ["", 3, null, ["web"], { name: "web" }]) {
    store.set(PROJECT, saved);
    draw(peek.view);
    assert.deepEqual(new Set(cardIds()), new Set([CARD, away(31)]), JSON.stringify(saved));
  }
});

test("the project list names each project once, sorted, keeps a saved choice that no card holds, and the project filter keeps only that project's cards and every card whose agent needs Mike", () => {
  const card = (repos, reason = null) => ({ repos: repos.map(([name, space]) => ({ name, space })), reason });
  const data = { feed: [card([["web", null]]), card([["shop", "s1"]])], agents: [card([["shop", "s1"]], "needs")], cards: [card([["blog", "s2"], ["docs", "s3"]])] };
  assert.deepEqual(projects(data), [{ name: "blog", space: "s2" }, { name: "docs", space: "s3" }, { name: "shop", space: "s1" }, { name: "web", space: null }]);
  assert.deepEqual(projects(data, "gone").map((p) => p.name), ["blog", "docs", "gone", "shop", "web"]);
  const all = [...data.feed, ...data.agents, ...data.cards, card([["blog", "s2"]], "needs")];
  assert.deepEqual(inProject(all, null), all);
  assert.deepEqual(inProject(all, "shop"), [data.feed[1], data.agents[0], all[4]]);
  assert.deepEqual(inProject(all, "docs"), [data.agents[0], data.cards[0], all[4]]);
  assert.deepEqual(inProject(all, "gone"), [data.agents[0], all[4]]);
});

const feedWith =(away, extra = {}) => gather({ panes: [], spaces: [], agents: [], away: { me: null, mine: [], review: [], total: {}, ...away }, ...extra }).feed;

test("a pull request Mike wrote is his own, with his own reason, even when a team's review request also finds it", () => {
  const ours = saved(5, { author: "mike" }), theirs = saved(6, { author: "sam" });
  for (const away of [{ me: "mike", review: [ours] }, { me: "mike", mine: [ours], review: [ours] }, { me: null, mine: [ours], review: [ours] }, { me: null, review: [ours, theirs], mine: [ours] }]) {
    const card = feedWith(away).find((c) => c.pr.number === 5);
    assert.equal(card.kind, "mine", JSON.stringify(away));
    assert.notEqual(card.reason, "asked", JSON.stringify(away));
    assert.equal(feedWith(away).filter((c) => c.pr.number === 5).length, 1);
  }
  const theirsCard = feedWith({ me: "mike", review: [theirs] })[0];
  assert.equal(theirsCard.kind, "review");
  assert.equal(theirsCard.reason, "asked");
  assert.equal(feedWith({ me: null, review: [ours] })[0].kind, "review");
});

test("a pull request with a pane that Mike wrote stays his own when a team's review request also finds it", () => {
  const c = checkouts["/wt/shop/feature"], spaces = [{ id: "s1", name: "shop", tabs: [{ id: "a1" }] }];
  const pr = saved(5, { author: "mike" });
  const feed = feedWith({ me: "mike", review: [pr] }, { panes: [pane("p1", "a1", { cwd: "/wt/shop/feature", branch: "feature" })], spaces, checkoutOf: () => c, pullOf: () => pr });
  assert.deepEqual(feed.map((card) => [card.pr.number, card.kind, card.rows.length]), [[5, "mine", 1]]);
  assert.notEqual(feed[0].reason, "asked");
  const sams = saved(6, { author: "sam" });
  const asked = feedWith({ me: "mike", review: [sams] }, { panes: [pane("p1", "a1", { cwd: "/wt/shop/feature", branch: "feature" })], spaces, checkoutOf: () => c, pullOf: () => sams });
  assert.deepEqual(asked.map((card) => [card.kind, card.reason]), [["review", "asked"]]);
});

test("the feed counts what GitHub holds beyond each search's listed pull requests, and nothing when it lists them all", () => {
  const listed = Array.from({ length: 3 }, (_, i) => saved(i + 1));
  const { more } = gather({ panes: [], spaces: [], agents: [], away: { me: "mike", mine: listed, review: listed.slice(0, 2), total: { mine: 34, review: 2 } } });
  assert.deepEqual(more, [{ kind: "mine", shown: 3, total: 34 }]);
  assert.deepEqual(gather({ panes: [], spaces: [], agents: [], away: { mine: listed, review: [], total: { mine: 3, review: 0 } } }).more, []);
  assert.deepEqual(gather({ panes: [], spaces: [], agents: [] }).more, []);
});

test("when GitHub holds more of Mike's pull requests or review requests than the feed lists, the feed says how many exist under the chip that shows them", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP }, (_, i) => mine(1000 + i));
  found.review = [asked(31)];
  found.total = { mine: CAP + 14 };
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const words = () => textsIn(globalThis.logs.get("feed-more-mine")).join(" ");
  assert.match(words(), new RegExp(`\\b${CAP}\\b`));
  assert.match(words(), new RegExp(`\\b${CAP + 14}\\b`));
  assert.equal(globalThis.labels.get("feed-more-mine"), words());
  assert.ok(!globalThis.ids.includes("feed-more-review"));
  click("filter-review");
  draw(view);
  assert.ok(!globalThis.ids.includes("feed-more-mine"));
  found.total = { mine: CAP, review: 9 };
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.match(textsIn(globalThis.logs.get("feed-more-review")).join(" "), /\b9\b/);
  click("filter-mine");
  draw(view);
  assert.ok(!globalThis.ids.includes("feed-more-review"));
  assert.ok(!globalThis.ids.includes("feed-more-mine"));
});

test("the search asks GitHub where each list ends, and each further page is one read-only search of one kind, no larger than the first, that starts after a cursor GitHub gave", () => {
  assert.equal((QUERY.match(/\bpageInfo \{ endCursor hasNextPage \}/g) ?? []).length, 2);
  for (const [kind, words] of [["mine", "author:@me"], ["review", "review-requested:@me"]]) {
    const page = PAGES[kind];
    assert.match(page, /^query\(\$after: String\) \{ page: search\(/);
    assert.doesNotMatch(page, /\b(mutation|subscription)\b/i);
    assert.equal((page.match(/search\(/g) ?? []).length, 1);
    assert.match(page, new RegExp(`is:pr is:open[^"]* ${words} `));
    assert.match(page, new RegExp(`type: ISSUE, first: ${CAP}, after: \\$after\\) \\{ issueCount pageInfo \\{ endCursor hasNextPage \\} `));
  }
  const pageOf = (pageInfo) => ({ issueCount: 3, pageInfo, nodes: [mine(7)] });
  const read = readSearch(answer({ mine: pageOf({ endCursor: "Y3Vyc29yOjIw", hasNextPage: true }), review: pageOf({ endCursor: "Y3Vyc29yOjIw", hasNextPage: false }) }));
  assert.deepEqual(read.after, { mine: "Y3Vyc29yOjIw", review: null });
  assert.deepEqual(read.done, { mine: false, review: true });
  for (const pageInfo of [undefined, null, {}, { hasNextPage: true }, { endCursor: 20, hasNextPage: true }, { endCursor: "", hasNextPage: true }, { endCursor: "a b", hasNextPage: true }, { endCursor: "--x\n", hasNextPage: true }, { endCursor: "x".repeat(201), hasNextPage: true }, { endCursor: "abc", hasNextPage: "yes" }]) {
    assert.deepEqual(readSearch(answer({ mine: pageOf(pageInfo) })).done.mine, true, JSON.stringify(pageInfo));
  }
  const page = readPage(JSON.stringify({ data: { page: { issueCount: 45, pageInfo: { endCursor: "NDA=", hasNextPage: true }, nodes: [mine(7), ...badNodes()] } } }));
  assert.deepEqual([numbers(page.list), page.total, page.after], [[7], 45, "NDA="]);
  for (const text of ["<html>", "null", "{}", JSON.stringify({ data: { page: null } }), JSON.stringify({ data: { page: { issueCount: 1 } } }), JSON.stringify({ data: { page: { issueCount: -1, nodes: [] } } })]) assert.throws(() => readPage(text), text);
});

const loadMore = (view, kind = "mine") => {
  globalThis.viewport = TALL;
  draw(view);
  click(`feed-more-${kind}`);
};

const HOUR = 3600000;
const requestEvent = (name, ago, team = false) => ({ __typename: "ReviewRequestedEvent", createdAt: new Date(NOW - ago).toISOString(), requestedReviewer: team ? { __typename: "Team", name } : { __typename: "User", login: name } });
const readyEvent = (ago) => ({ __typename: "ReadyForReviewEvent", createdAt: new Date(NOW - ago).toISOString() });
const timeline = (...events) => ({ timelineItems: { nodes: events } });
const waiting = (...events) => ({ reviewRequests: [{ __typename: "User", login: "mike" }], ...timeline(...events) });
const reviewSearch = (review) => readSearch(JSON.stringify({ data: { viewer: { login: "Mike" }, mine: { issueCount: 0, nodes: [] }, review: { issueCount: review.length, nodes: review } } }));
const waitedFor = (id, ago) => globalThis.labels.get(id).includes(`waiting ${ageWords(ago)}`);

test("only the details query asks GitHub for the last 20 review-request and ready-for-review events, only for a pull request from the review search, with each one's time, the user or team it asked, and nothing more", () => {
  const ask = /timelineItems\(last: 20, itemTypes: \[REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT\]\) \{ nodes \{ __typename \.\.\. on ReviewRequestedEvent \{ createdAt requestedReviewer \{ __typename \.\.\. on User \{ login \} \.\.\. on Team \{ name \} \} \} \.\.\. on ReadyForReviewEvent \{ createdAt \} \} \}/;
  for (const query of [QUERY, PAGES.mine, PAGES.review]) assert.doesNotMatch(query, /timelineItems/);
  const prs = [{ id: "PR_7", url: urlOf(7), base: "main" }, { id: "PR_9", url: urlOf(9), base: "main" }];
  const [mine, review] = detailsQuery(prs, {}, true, new Set([urlOf(9)])).split(" p1: node(");
  assert.doesNotMatch(mine, /timelineItems/);
  assert.match(review, ask);
  assert.doesNotMatch(detailsQuery(prs), /timelineItems/);
});

test("a review request has waited since Mike's latest request, or since the pull request was marked ready when that came later, and since the latest request to a team he was asked through when he was not asked himself", () => {
  const me = [{ __typename: "User", login: "mike" }];
  const team = [{ __typename: "Team", name: "Core" }];
  const cases = [
    ["his latest request, whatever the letter case", me, [requestEvent("mike", 5 * HOUR), requestEvent("MIKE", 2 * HOUR), requestEvent("dee", HOUR)], NOW - 2 * HOUR],
    ["ready after the request", me, [requestEvent("mike", 5 * HOUR), readyEvent(HOUR)], NOW - HOUR],
    ["ready before the request", me, [readyEvent(6 * HOUR), requestEvent("mike", 3 * HOUR)], NOW - 3 * HOUR],
    ["only through a team", team, [requestEvent("Core", 4 * HOUR, true), requestEvent("Other", HOUR, true), requestEvent("dee", HOUR / 2)], NOW - 4 * HOUR],
    ["himself and through a team", [...me, ...team], [requestEvent("mike", 3 * HOUR), requestEvent("Core", HOUR, true)], NOW - 3 * HOUR],
    ["no request that names him", me, [requestEvent("dee", HOUR), readyEvent(HOUR)], undefined],
    ["a team he was not asked through", team, [requestEvent("Other", HOUR, true)], undefined],
    ["no time GitHub can read", me, [{ ...requestEvent("mike", HOUR), createdAt: "soon" }], undefined],
    ["no events", me, [], undefined],
  ];
  const requested = (n, me = "Mike", errors) => readDetails(JSON.stringify({ data: { p0: n }, errors }), [{ url: urlOf(9) }], me)[urlOf(9)].facts.requested;
  for (const [name, reviewRequests, events, want] of cases) assert.equal(requested(asked(9, { reviewRequests, ...timeline(...events) })), want ?? null, name);
  assert.equal(Object.hasOwn(readDetails(JSON.stringify({ data: { p0: asked(9, { reviewRequests: me }) } }), [{ url: urlOf(9) }], "mike")[urlOf(9)].facts, "requested"), false);
  assert.equal(requested(asked(9, waiting(requestEvent("mike", HOUR))), null), null);
  assert.equal(requested(asked(9, waiting(requestEvent("mike", HOUR))), "mike", [{ path: ["p0", "timelineItems"] }]), null);
  assert.equal(reviewSearch([asked(9, waiting(requestEvent("mike", HOUR)))]).review[0].requested, undefined);
});

test("a saved review request keeps its waiting time across a restart, and a saved time that is not a number is dropped", () => {
  const kept = searchOf({ me: "mike", mine: [], review: [saved(5, { requested: NOW - HOUR }), saved(6, { requested: "yesterday" }), saved(7, { requested: NaN })] }).review;
  assert.deepEqual(kept.map((pr) => pr.requested), [NOW - HOUR, undefined, undefined]);
});

test("a review request on GitHub only shows how long it has waited for Mike at the right end of its first row, in a local card's time form, and in the hover overlay, and its spoken label says it asks for his review and how long it waited", async () => {
  found.review = [asked(9, waiting(requestEvent("mike", 3 * HOUR)))];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(9), check = () => {
    const [line] = rowsOf(id), parts = kids(line);
    assert.deepEqual(textsIn(line), ["Asked 9", age(3 * HOUR)]);
    assert.equal(parts.findIndex((one) => textsIn(one).includes(age(3 * HOUR))), parts.length - 2);
    assert.ok(holds(parts.at(-1), `${id}-away`));
    assert.equal(rowsOf(id).length, 3);
    assert.equal(times(id, REASON.asked), 1);
    assert.ok(waitedFor(id, 3 * HOUR));
    assert.ok(globalThis.labels.get(id).includes(AWAY));
  };
  check();
  shownLayout = tree(RAIL);
  draw((await mount("peek", { overlay: "o1" })).view);
  check();
});

test("Mike's own pull request on GitHub only shows no waiting time, even when GitHub names a request for him, and keeps its reviewers on its third row", async () => {
  found.mine = [mine(7, { reviewRequests: [{ __typename: "User", login: "dee" }, { __typename: "User", login: "mike" }], ...timeline(requestEvent("mike", 3 * HOUR)) })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(7), [line, , pull] = rowsOf(id);
  assert.deepEqual(textsIn(line), ["Mine 7"]);
  assert.ok(holds(pull, `${id}-face-0`));
  assert.ok(!waitedFor(id, 3 * HOUR));
});

test("a review request whose waiting time is unknown, as one saved by an earlier version or one with no request event, shows no time and still draws", async () => {
  save(SEARCH, { me: "mike", mine: [], review: [saved(5, { author: "sam" }), saved(6, { author: "sam", requested: "x" })], total: { mine: 0, review: 2 } });
  const { view } = await mount();
  draw(view);
  for (const n of [5, 6]) {
    assert.deepEqual(textsIn(rowsOf(away(n))[0]), [`Saved ${n}`], String(n));
    assert.ok(globalThis.labels.get(away(n)).startsWith(REASON.asked) && !/waiting \d|waiting less/.test(globalThis.labels.get(away(n))), String(n));
  }
  found.review = [asked(9, waiting(requestEvent("dee", HOUR)))];
  const { view: next, tick } = await mount();
  await tick();
  draw(next);
  assert.deepEqual(textsIn(rowsOf(away(9))[0]), ["Asked 9"]);
});

test("a review request brought in by the load-more line shows how long it has waited too", async () => {
  found.review = Array.from({ length: CAP + 5 }, (_, i) => asked(300 + i, waiting(requestEvent("mike", (i + 1) * HOUR))));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(away(300 + CAP)));
  loadMore(view, "review");
  await tick();
  await tick();
  draw(view);
  const last = 300 + CAP + 4;
  assert.deepEqual(textsIn(rowsOf(away(last))[0]), [`Asked ${last}`, age((CAP + 5) * HOUR)]);
  assert.ok(waitedFor(away(last), (CAP + 5) * HOUR));
});

test("a spoken waiting time names its unit in words", () => {
  assert.equal(ageWords(30000), "less than a minute");
  assert.equal(ageWords(60000), "1 minute");
  assert.equal(ageWords(5 * 60000), "5 minutes");
  assert.equal(ageWords(HOUR), "1 hour");
  assert.equal(ageWords(26 * HOUR), "1 day");
  assert.equal(ageWords(72 * HOUR), "3 days");
});

test("the line under the cards is a button that loads the next 100 of that search, again until GitHub has listed them all, and then it goes away", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: 2 * CAP + 25 }, (_, i) => mine(1000 + i));
  found.review = [asked(31)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(cardIds().length, CAP + 1);
  assert.ok(globalThis.logs.get("feed-more-mine").some(([k, v]) => k === "role" && v === "button"));
  const first = globalThis.labels.get("feed-more-mine");
  assert.match(first, new RegExp(`\\b${CAP} of ${2 * CAP + 25}, load ${CAP} more\\b`));
  assert.ok(!globalThis.ids.includes("feed-more-review"));
  click("feed-more-mine");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  await tick();
  assert.equal(pages.length, 1);
  const [kind, args, options] = pages[0];
  assert.equal(kind, "mine");
  assert.deepEqual(args, ["api", "graphql", "-f", `query=${PAGES.mine}`, "-f", `after=${CAP}`]);
  assert.equal(options.on, null);
  assert.ok(Number.isFinite(options.timeout) && options.timeout > 0);
  assert.deepEqual(store.get(MORE), {});
  draw(view);
  assert.equal(cardIds().length, 2 * CAP + 1);
  assert.ok(cardIds().includes(away(1000 + 2 * CAP - 1)));
  assert.match(globalThis.labels.get("feed-more-mine"), new RegExp(`\\b${2 * CAP} of ${2 * CAP + 25}, load 25 more\\b`));
  assert.notEqual(globalThis.labels.get("feed-more-mine"), first);
  loadMore(view);
  await tick();
  assert.deepEqual(pages.map(([, a]) => a.at(-1)), [`after=${CAP}`, `after=${2 * CAP}`]);
  draw(view);
  assert.equal(cardIds().length, 2 * CAP + 26);
  assert.ok(!globalThis.ids.includes("feed-more-mine"));
  assert.equal(searches.length, 1);
});

test("Enter on the line loads more, a click in the hover overlay does too, and the open sidebar runs both loads", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  for (let i = 0; i < 3 * CAP && !globalThis.tracked.includes("feed-more-mine"); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes("feed-more-mine"));
  press(view, "enter");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  await tick();
  draw(view);
  assert.equal(cardIds().length, CAP + 10);
  assert.ok(!globalThis.ids.includes("feed-more-mine"));
  found.mine = Array.from({ length: 2 * CAP + 50 }, (_, i) => mine(1000 + i));
  Date.now = () => NOW + EVERY;
  await tick();
  shownLayout = tree(RAIL);
  const peek = await mount("peek");
  draw(peek.view);
  click("feed-more-mine");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  const loaded = pages.length;
  await peek.tick();
  assert.equal(pages.length, loaded);
  await tick();
  assert.equal(pages.length, loaded + 1);
  assert.equal(searchOf(store.get(SEARCH)).mine.length, 2 * CAP + 50);
});

test("while a load runs the line says so, a second press or Enter starts no second load, and neither the regular search nor another load runs beside it", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: CAP + 10 }, (_, i) => asked(3000 + i));
  const { view, focus, tick } = await mount();
  await tick();
  const held = [];
  globalThis.host.exec = ((real) => async (command, args, options) => (Object.values(PAGES).some((q) => args[3] === `query=${q}`)
    ? new Promise((resolve) => held.push(() => resolve(real(command, args, options))))
    : real(command, args, options)))(globalThis.host.exec);
  focus.focus();
  draw(view);
  const idle = globalThis.labels.get("feed-more-mine");
  click("feed-more-mine");
  await tick();
  draw(view);
  assert.notEqual(globalThis.labels.get("feed-more-mine"), idle);
  assert.equal(textsIn(globalThis.logs.get("feed-more-mine")).join(" "), globalThis.labels.get("feed-more-mine"));
  click("feed-more-mine");
  for (let i = 0; i < 3 * CAP && !globalThis.tracked.includes("feed-more-mine"); i++) press(view, "down");
  press(view, "enter");
  click("feed-more-review");
  Date.now = () => NOW + 2 * EVERY;
  await tick();
  await tick();
  assert.equal(held.length, 1);
  assert.equal(searches.length, 1);
  assert.deepEqual(store.get(MORE), { mine: "loading", review: "loading" });
  held.shift()();
  await settle();
  await tick();
  assert.equal(held.length, 1);
  assert.deepEqual(store.get(MORE), { review: "loading" });
  held.shift()();
  await settle();
  await tick();
  assert.deepEqual(store.get(MORE), {});
  assert.equal(searches.length, 2);
  draw(view);
  assert.equal(cardIds().length, 2 * CAP + 20);
});

test("a load that fails keeps every card, starts no retry by itself, says it failed, and a press tries again", async () => {
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const idle = globalThis.labels.get("feed-more-mine");
  for (const [why, answer] of searchFailures) {
    let failing = true;
    const real = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => (args[3] === `query=${PAGES.mine}` && failing ? (pages.push(["mine", args, options]), answer()) : real(command, args, options));
    loadMore(view);
    await tick();
    draw(view);
    assert.equal(cardIds().length, CAP, why);
    assert.equal(searchOf(store.get(SEARCH)).mine.length, CAP, why);
    assert.deepEqual(store.get(MORE), { mine: "failed" }, why);
    assert.notEqual(globalThis.labels.get("feed-more-mine"), idle, why);
    const tried = pages.length;
    await tick();
    assert.equal(pages.length, tried, why);
    globalThis.host.exec = real;
    failing = false;
  }
  loadMore(view);
  await tick();
  draw(view);
  assert.equal(cardIds().length, CAP + 10);
  assert.deepEqual(store.get(MORE), {});
});

test("the regular search keeps the number Mike loaded with one more page call of one kind after the first, lists each pull request once when GitHub's pages overlap, and keeps the last good list when a page fails", async () => {
  found.mine = Array.from({ length: 2 * CAP + 25 }, (_, i) => mine(1000 + i));
  found.review = [asked(31)];
  const { view, tick } = await mount();
  await tick();
  loadMore(view);
  await tick();
  assert.equal(pages.length, 1);
  found.mine = [mine(999), ...found.mine];
  Date.now = () => NOW + EVERY;
  await tick();
  assert.equal(searches.length, 2);
  assert.deepEqual(pages.slice(1).map(([kind, a]) => [kind, a.at(-1)]), [["mine", `after=${CAP}`]]);
  draw(view);
  const ids = cardIds();
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 2 * CAP + 1);
  assert.ok(ids.includes(away(999)));
  const overlap = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    const r = await overlap(command, args, options);
    if (args[3] !== `query=${PAGES.mine}`) return r;
    const data = JSON.parse(r.stdout);
    data.data.page.nodes.splice(0, 2, mine(1005), mine(1006));
    return { ...r, stdout: JSON.stringify(data) };
  };
  Date.now = () => NOW + 2 * EVERY;
  await tick();
  draw(view);
  const again = cardIds();
  assert.equal(new Set(again).size, again.length);
  assert.equal(numbers(store.get(SEARCH).mine).length, new Set(numbers(store.get(SEARCH).mine)).size);
  assert.ok(store.get(SEARCH).mine.length >= 2 * CAP);
  const good = structuredClone(store.get(SEARCH));
  globalThis.host.exec = async (command, args, options) => (args[3] === `query=${PAGES.mine}` ? (pages.push(["mine", args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }) : overlap(command, args, options));
  Date.now = () => NOW + 3 * EVERY;
  await tick();
  assert.deepEqual(store.get(SEARCH), good);
  const calls = searches.length;
  Date.now = () => NOW + 3 * EVERY + SOON;
  await tick();
  assert.equal(searches.length, calls + 1);
  for (const [, a] of pages) assert.ok([PAGES.mine, PAGES.review].map((q) => `query=${q}`).includes(a[3]));
});

test("with no press the sidebar asks for no further page, and after a restart it starts with 100 of each search, its saved loads and load states dropped", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: 2 * CAP + 25 }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: 2 * CAP + 25 }, (_, i) => asked(3000 + i));
  const first = await mount();
  await first.tick();
  Date.now = () => NOW + EVERY;
  await first.tick();
  assert.equal(pages.length, 0);
  assert.equal(searches.length, 2);
  save(SEARCH, { me: "mike", mine: Array.from({ length: 2 * CAP }, (_, i) => saved(1000 + i)), review: [saved(3000)], total: { mine: 2 * CAP + 25, review: 2 * CAP + 25 }, done: { mine: false, review: false } });
  store.set(MORE, { mine: "loading", review: "failed" });
  const { view, tick } = await mount();
  assert.deepEqual(store.get(MORE), {});
  assert.equal(store.get(SEARCH).mine.length, CAP);
  assert.equal(view.search.shown().mine.length, CAP);
  Date.now = () => NOW + 2 * EVERY;
  await tick();
  draw(view);
  assert.equal(pages.length, 0);
  assert.equal(cardIds().length, 2 * CAP);
  assert.match(globalThis.labels.get("feed-more-mine"), new RegExp(`\\b${CAP} of ${2 * CAP + 25}\\b`));
});

test("a pull request a load brings in shows under its chip and project, in the rail, with its author's avatar, and takes the card of the checkout that has its branch", async () => {
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  found.mine = [...Array.from({ length: CAP }, (_, i) => mine(200 + i)), mine(412, { url: "https://github.com/acme/shop/pull/412", title: "Port the parser" }), mine(413, { author: { login: "lena" }, assignees: [], title: "Later" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(!cardIds().includes(CARD));
  loadMore(view);
  await tick();
  await tick();
  draw(view);
  assert.ok(cardIds().includes(CARD));
  assert.equal(sectionOf(CARD), "section-working");
  assert.ok(cardIds().includes(away(413)));
  assert.ok(downloads.some(([a]) => a.at(-1).startsWith("https://github.com/lena.png")));
  click("filter-review");
  draw(view);
  assert.ok(!cardIds().includes(away(413)));
  click("filter-mine");
  store.set("glass-sidebar.project", "web");
  draw(view);
  assert.ok(cardIds().includes(away(413)));
  assert.ok(!cardIds().includes(CARD));
  store.set("glass-sidebar.project", null);
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.ids.includes(`rail-pr-${JSON.stringify([urlOf(413)])}`));
});

test("the details read asks about at most 10 pull requests in one call, and still asks about every one, the loaded ones too", async () => {
  found.mine = Array.from({ length: CAP + 15 }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: CAP + 15 }, (_, i) => asked(3000 + i));
  const { view, tick } = await mount();
  await tick();
  loadMore(view, "mine");
  await tick();
  loadMore(view, "review");
  await tick();
  lookups = [];
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  const ids = lookups.flatMap(([args]) => args.filter((a, i) => args[i - 1] === "-f" && /^i\d+=/.test(a)).map((a) => a.split("=")[1]));
  assert.equal(BATCH, 10);
  for (const [args] of lookups) assert.ok(args.filter((a) => /^i\d+=/.test(a)).length <= BATCH);
  assert.equal(lookups.length, Math.ceil((2 * CAP + 30) / BATCH));
  assert.equal(ids.length, 2 * CAP + 30);
  assert.deepEqual(new Set(ids), new Set([...found.mine, ...found.review].map((pr) => pr.id)));
});

test("one press makes one page call and takes fewer than 100 new ones when a pull request that moved up repeats on the next page", async () => {
  found.mine = Array.from({ length: 2 * CAP + 25 }, (_, i) => mine(1000 + i));
  const { view, tick } = await mount();
  await tick();
  found.mine = [mine(1000 + CAP + 5), ...found.mine.filter((pr) => pr.number !== 1000 + CAP + 5)];
  loadMore(view);
  await tick();
  await tick();
  assert.equal(pages.length, 1);
  draw(view);
  const ids = cardIds();
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length <= 2 * CAP);
  assert.ok(ids.length > CAP);
  assert.ok(globalThis.ids.includes("feed-more-mine"));
});

test("a press before any search has answered waits for the search and then makes one page call", async () => {
  save(SEARCH, { me: "mike", mine: Array.from({ length: CAP }, (_, i) => saved(1000 + i)), review: [], total: { mine: CAP + 10, review: 0 }, done: { mine: false, review: true } });
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  const held = [];
  globalThis.host.exec = ((real) => async (command, args, options) => (args[3] === `query=${QUERY}` && !held.length
    ? new Promise((resolve) => held.push(() => resolve(real(command, args, options))))
    : real(command, args, options)))(globalThis.host.exec);
  const { view, tick } = await mount();
  loadMore(view);
  await tick();
  await tick();
  assert.equal(held.length, 1);
  assert.equal(pages.length, 0);
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  held[0]();
  await settle();
  await tick();
  await tick();
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0][1].at(-1), `after=${CAP}`);
  assert.deepEqual(store.get(MORE), {});
  draw(view);
  assert.equal(cardIds().length, CAP + 10);
});

test("a press that waits for a search fails when the search fails, another press waits again, and a later good search runs the load", async () => {
  globalThis.viewport = TALL;
  save(SEARCH, { me: "mike", mine: Array.from({ length: CAP }, (_, i) => saved(1000 + i)), review: [], total: { mine: CAP + 10, review: 0 }, done: { mine: false, review: true } });
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  const recover = failSearch(searchFailures[3][1]);
  const { view, tick } = await mount();
  draw(view);
  const idle = globalThis.labels.get("feed-more-mine");
  click("feed-more-mine");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  await tick();
  Date.now = () => NOW + SOON;
  await tick();
  assert.equal(searches.length, 2);
  assert.equal(pages.length, 0);
  assert.deepEqual(store.get(MORE), { mine: "failed" });
  draw(view);
  assert.notEqual(globalThis.labels.get("feed-more-mine"), idle);
  click("feed-more-mine");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  recover();
  Date.now = () => NOW + 2 * SOON;
  await tick();
  await tick();
  assert.equal(pages.length, 1);
  assert.deepEqual(store.get(MORE), {});
  draw(view);
  assert.equal(cardIds().length, CAP + 10);
});

test("pressing until GitHub's next page is empty hides the line even while its count stays above what it lists", async () => {
  found.mine = Array.from({ length: CAP + 5 }, (_, i) => mine(1000 + i));
  found.total = { mine: CAP + 10 };
  const { view, tick } = await mount();
  await tick();
  loadMore(view);
  await tick();
  draw(view);
  assert.equal(cardIds().length, CAP + 5);
  assert.ok(globalThis.ids.includes("feed-more-mine"));
  loadMore(view);
  await tick();
  draw(view);
  assert.equal(pages.length, 2);
  assert.equal(cardIds().length, CAP + 5);
  assert.ok(!globalThis.ids.includes("feed-more-mine"));
});

test("a refresh that succeeds clears the failed state of both searches' lines", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: CAP + 10 }, (_, i) => asked(3000 + i));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const idle = { mine: globalThis.labels.get("feed-more-mine"), review: globalThis.labels.get("feed-more-review") };
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (Object.values(PAGES).some((q) => args[3] === `query=${q}`) ? { code: 1, stdout: "", stderr: "gh: timed out" } : real(command, args, options));
  loadMore(view, "mine");
  await tick();
  loadMore(view, "review");
  await tick();
  assert.deepEqual(store.get(MORE), { mine: "failed", review: "failed" });
  globalThis.host.exec = real;
  Date.now = () => NOW + EVERY;
  await tick();
  assert.deepEqual(store.get(MORE), {});
  draw(view);
  assert.deepEqual({ mine: globalThis.labels.get("feed-more-mine"), review: globalThis.labels.get("feed-more-review") }, idle);
});

test("a load makes the details read due at once, so the loaded pull requests are asked about without waiting for the clock", async () => {
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  const { view, tick } = await mount();
  await tick();
  await tick();
  assert.equal(lookups.length, CAP / BATCH);
  loadMore(view);
  await tick();
  await tick();
  const round = lookups.slice(CAP / BATCH);
  assert.equal(round.length, CAP / BATCH + 1);
  assert.deepEqual(round.at(-1)[0].filter((a) => /^i\d+=/.test(a)), Array.from({ length: 10 }, (_, i) => `i${i}=PR_${1000 + CAP + i}`));
});

test("with no press, two full searches and a local pull request are all asked about in one details round, in calls of at most 10, the local one first", async () => {
  prs.feature = [open(412)];
  found.mine = Array.from({ length: CAP }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: CAP }, (_, i) => asked(3000 + i));
  const { tick } = await mount();
  await tick();
  await tick();
  const ids = lookups.flatMap(([args]) => args.filter((a) => /^i\d+=/.test(a)).map((a) => a.split("=")[1]));
  assert.equal(lookups.length, Math.ceil((2 * CAP + 1) / BATCH));
  for (const [args] of lookups) assert.ok(args.filter((a) => /^i\d+=/.test(a)).length <= BATCH);
  assert.equal(new Set(ids).size, 2 * CAP + 1);
  assert.equal(lookups[0][0].find((a) => a.startsWith("i0=")), "i0=PR_412");
});

test("the details of every batch reach their cards, and in a round where one batch fails, its cards keep their saved marks while the other batch's new data shows", async () => {
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => mine(1000 + i));
  threads.PR_1005 = detail([false], 0);
  threads[`PR_${1000 + CAP + 5}`] = detail([false], 0);
  const { view, tick } = await mount();
  await tick();
  loadMore(view);
  await tick();
  await tick();
  assert.ok(lookups.some(([args]) => args.includes(`i0=PR_${1000 + CAP}`)));
  draw(view);
  const [words] = counted("threads", 1);
  for (const n of [1005, 1000 + CAP + 5]) assert.ok(globalThis.labels.get(away(n)).includes(words), String(n));
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (command === "gh" && args.includes(`i0=PR_${1000 + CAP}`) ? (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }) : real(command, args, options));
  threads.PR_1005 = detail([false, false], 0);
  threads[`PR_${1000 + CAP + 5}`] = detail([], 0);
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  draw(view);
  const [two] = counted("threads", 2);
  assert.ok(globalThis.labels.get(away(1005)).includes(two), globalThis.labels.get(away(1005)));
  assert.ok(globalThis.labels.get(away(1000 + CAP + 5)).includes(words));
});

test("a card whose agent needs Mike shows under every chip, whichever kind it is, a card holding both kinds shows under both chips, and the other kinds' cards do not", () => {
  const card = (kinds, reason) => ({ kinds, reason });
  const feed = [card(["mine"], "needs"), card(["review"], "needs"), card(["mine"], "review"), card(["review"], "asked"), card(["mine", "review"], "review")];
  assert.deepEqual(filtered(feed, "all"), feed);
  assert.deepEqual(filtered(feed, "mine"), [feed[0], feed[1], feed[2], feed[4]]);
  assert.deepEqual(filtered(feed, "review"), [feed[0], feed[1], feed[3], feed[4]]);
});

test("a card whose agent needs Mike shows under All, Mine and To review, in the list and in the rail", async () => {
  feedFixture();
  found.review = [...found.review, node(100, { title: "Change needs" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const needs = cardOf("needs"), tile = `rail-pr-${needs.slice(5)}`;
  assert.ok(globalThis.labels.get(needs).startsWith(REASON.needs));
  for (const name of FILTERS) {
    store.set(FILTER, name);
    shownLayout = tree();
    draw(view);
    assert.ok(cardIds().includes(needs), name);
    shownLayout = tree(RAIL);
    draw(view);
    assert.ok(globalThis.ids.includes(tile), name);
  }
  store.set(FILTER, "mine");
  shownLayout = tree();
  draw(view);
  assert.ok(!cardIds().includes(cardOf("asked")));
});

test("a reviewer on a pull request with no pane gets the avatar download a reviewer of a local pull request gets", async () => {
  found.review = [asked(31, { latestReviews: [review("ada", "APPROVED")] })];
  const { tick } = await mount();
  await tick();
  await tick();
  await tick();
  assert.ok(fetched().includes("ada"));
});

test("on both Glass themes the chips' and the project pill's words pass 4.5:1 on the pill group over the glass, at rest and hovered, the chosen chip's on its own ground, each project option's on the menu at rest, hovered and highlighted, and a card's no-pane mark passes 3:1 on a card", async () => {
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name);
    globalThis.host.theme = () => t;
    found.mine = [mine(7)];
    found.review = [asked(31)];
    store.set(FILTER, "all");
    const { view, tick } = await mount();
    await tick();
    draw(view);
    const card = blend(t.hover, t.surface), group = blend(t.hover, t.chrome.slice(0, 7)), menu = t.popover.slice(0, 7);
    const passes = (what, color, grounds) => {
      for (const ground of grounds) assert.ok(contrast(color, ground) >= 4.5, `${name} ${what} ${color} on ${ground} is ${contrast(color, ground).toFixed(2)}:1`);
    };
    for (const chip of FILTERS) {
      const log = globalThis.logs.get(`filter-${chip}`), chosen = log.some(([k, v]) => k === "aria_selected" && v === true);
      passes(chip, colorOf(log), chosen ? [t.surface] : [group, blend(t.selected, group)]);
    }
    passes("project pill", colorOf(globalThis.logs.get(`${PROJECT_PILL}-face`)), [group, blend(t.selected, group)]);
    click(PROJECT_PILL);
    draw(view);
    const options = globalThis.ids.filter((id) => /^project-\d+$/.test(id ?? ""));
    assert.ok(options.length > 1);
    for (const id of options) passes(id, colorOf(globalThis.logs.get(id)), [menu, blend(t.hover, menu), blend(t.selected, menu)]);
    const glyphColor = colorOf(kids(globalThis.logs.get(`${away(7)}-away`))[0]);
    for (const ground of [card, t.surface]) assert.ok(contrast(glyphColor, ground) >= 3, `${name} no-pane mark ${glyphColor} on ${ground}`);
  }
});

const issue = (number, repo = "acme/shop") => ({ number, url: `https://github.com/${repo}/issues/${number}` });
const thread = (...states) => ({ totalCount: states.length, nodes: states.map((isResolved) => ({ isResolved })) });
const detail = (resolved, behind) => ({ reviewThreads: thread(...resolved), headRef: behind === null ? null : { compare: { aheadBy: behind } } });
const counted = (field, ...values) => values.map((n) => ({ threads: threadWords, behind: behindWords })[field]({ [field]: n, base: "main" }));

async function shownCard(extra = {}) {
  prs.feature = [open(412, { additions: 412, deletions: 88, mergeable: "CONFLICTING", closingIssuesReferences: [issue(99)], ...extra })];
  threads.PR_412 = detail([false, false, true], 7);
  const mounted = await mount();
  await mounted.tick();
  await mounted.tick();
  draw(mounted.view);
  return mounted;
}

test("readPull and the search keep each pull request's node id, branch, base branch, fork flag and the first issue it closes, and a saved copy keeps them too", () => {
  const pr = readPull(JSON.stringify([open(7, { closingIssuesReferences: [issue(99), issue(100)] })]), "feature");
  assert.deepEqual([pr.id, pr.branch, pr.base, pr.fork, pr.issue], ["PR_7", "feature", "main", false, issue(99)]);
  assert.deepEqual(pullOf({ [FEATURE_PR]: pr }, SHOP, "feature"), pr);
  const read = readSearch(answer({ mine: { issueCount: 1, nodes: [mine(7, { headRefName: "fix-login", baseRefName: "develop", isCrossRepository: true, closingIssuesReferences: [issue(5, "acme/web")] })] } }));
  assert.deepEqual([read.mine[0].id, read.mine[0].branch, read.mine[0].base, read.mine[0].fork, read.mine[0].issue], ["PR_7", "fix-login", "develop", true, issue(5, "acme/web")]);
  assert.deepEqual(searchOf(read).mine[0], read.mine[0]);
});

test("a linked issue counts only with a whole number and its own issue address on a plain host, and a missing id, branch or base reads as unknown", () => {
  const one = (extra) => readPull(JSON.stringify([open(7, extra)]), "feature");
  for (const bad of [{ number: 0, url: issue(0).url }, { number: "9", url: issue(9).url }, { number: 9, url: issue(10).url }, { number: 9, url: "https://github.com/acme/shop/pull/9" },
    { number: 9, url: "http://github.com/acme/shop/issues/9" }, { number: 9, url: "https://github.com@evil.test/acme/shop/issues/9" }, { number: 9, url: `${issue(9).url}?x=1` }, { number: 9 }, null, 9]) {
    assert.equal(one({ closingIssuesReferences: [bad] }).issue, null, JSON.stringify(bad));
  }
  assert.deepEqual(one({ closingIssuesReferences: [null, issue(9)] }).issue, issue(9));
  assert.equal(one({ closingIssuesReferences: "x" }).issue, null);
  const blank = one({ id: "", baseRefName: null });
  assert.deepEqual([blank.id, blank.base], [null, null]);
  const saved = pullOf({ [FEATURE_PR]: { number: 7, draft: false, title: "x", reviewers: [], id: 3, branch: " ", base: [], fork: "yes", issue: { number: 9, url: "javascript:alert(1)" } } }, SHOP, "feature");
  assert.deepEqual([saved.id, saved.branch, saved.base, saved.fork, saved.issue], [null, null, null, false, null]);
});

test("the branch read and the search ask GitHub for the new fields within their own one call each, and the search still never mutates", async () => {
  prs.feature = [open(412)];
  const { tick } = await mount();
  await tick();
  const fields = asks.find(([args]) => args.includes("--head=feature"))[0].at(-1).split(",");
  for (const field of ["id", "baseRefName", "closingIssuesReferences"]) assert.ok(fields.includes(field), field);
  for (const field of ["id", "headRefName", "baseRefName", "isCrossRepository", "closingIssuesReferences"]) assert.match(QUERY, new RegExp(`\\b${field}\\b`), field);
  assert.equal(asks.filter(([args]) => args.includes("--head=feature")).length, 1);
  assert.equal(searches.length, 1);
});

test("once every branch read and the search have answered, one read-only GraphQL call per refresh reads unresolved threads for each pull request it can ask about, and how far behind base for each that is not from a fork", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(7), mine(8, { isCrossRepository: true }), mine(9, { id: null }), mine(10, { baseRefName: "" })];
  found.review = [asked(31), asked(7, { url: urlOf(7) })];
  const { tick } = await mount();
  await tick();
  assert.equal(lookups.length, 0);
  await tick();
  assert.equal(lookups.length, 1);
  const [args, options] = lookups[0];
  assert.deepEqual(args.slice(0, 3), ["api", "graphql", "-f"]);
  const shape = [{ fork: false }, { fork: false, url: urlOf(7) }, { fork: true }, { fork: false, url: urlOf(31) }];
  assert.equal(args[3], `query=${detailsQuery(shape, {}, true, new Set([urlOf(7), urlOf(31)]))}`);
  assert.deepEqual(args.slice(4), ["-f", "i0=PR_412", "-f", "b0=main", "-f", "i1=PR_7", "-f", "b1=main", "-f", "i2=PR_8", "-f", "i3=PR_31", "-f", "b3=main"]);
  assert.doesNotMatch(detailsQuery(shape), /\b(mutation|subscription)\b/i);
  assert.match(detailsQuery(shape), /^query\(\$i0: ID!, \$b0: String!, \$i1: ID!, \$b1: String!, \$i2: ID!, \$i3: ID!, \$b3: String!\) \{ /);
  assert.equal((detailsQuery(shape).match(/compare\(headRef: \$b\d\)/g) ?? []).length, 3);
  assert.doesNotMatch(detailsQuery(shape), /compare\(headRef: \$b2\)/);
  assert.equal(options.on, null);
  assert.ok(Number.isFinite(options.timeout) && options.timeout > 0);
  const [branchReads, searched] = [asks.length, searches.length];
  Date.now = () => NOW + EVERY - 1;
  await tick();
  await tick();
  assert.equal(lookups.length, 1);
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  assert.equal(lookups.length, 2);
  assert.equal(searches.length - searched, 1);
  assert.equal(asks.length - branchReads, 2);
});

test("with no pull request to ask about, and while the search has not answered, no details call runs and drawing goes on", async () => {
  const empty = await mount();
  await empty.tick();
  await empty.tick();
  assert.equal(lookups.length, 0);
  prs.feature = [open(412)];
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[3] === `query=${QUERY}` ? new Promise(() => {}) : real(command, args, options)))(globalThis.host.exec);
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.equal(lookups.length, 0);
  assert.deepEqual(cardIds(), [CARD]);
});

test("readDetails counts unresolved threads only when GitHub listed them all, reads behind base from the head's comparison, skips a pull request GitHub did not answer, and refuses an answer with no data", () => {
  const asked = [{ url: urlOf(1) }, { url: urlOf(2) }, { url: urlOf(3) }, { url: urlOf(4) }];
  const read = readDetails(JSON.stringify({ data: {
    p0: detail([false, true, false], 3),
    p1: { reviewThreads: { totalCount: 150, nodes: thread(false).nodes }, headRef: null },
    p2: null,
    p3: { reviewThreads: thread(), headRef: { compare: { aheadBy: 0 } } },
  } }), asked);
  assert.deepEqual(read, { [urlOf(1)]: { threads: 2, behind: 3, addressed: null, startedBy: null, parent: null, facts: null }, [urlOf(2)]: { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null }, [urlOf(4)]: { threads: 0, behind: 0, addressed: null, startedBy: null, parent: null, facts: null } });
  for (const bad of ["<html>", "{}", JSON.stringify({ data: null }), JSON.stringify({ data: 3 })]) assert.throws(() => readDetails(bad, asked), bad);
  assert.deepEqual(detailOf({ [urlOf(1)]: { threads: 2, behind: 3 } }, urlOf(1)), { threads: 2, behind: 3, addressed: null, startedBy: null, parent: null, facts: null });
  for (const saved of [null, "x", {}, { [urlOf(1)]: { threads: -1, behind: 1.5 } }, { [urlOf(1)]: { threads: "2", behind: null } }]) {
    assert.deepEqual(detailOf(saved, urlOf(1)), { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null }, JSON.stringify(saved));
  }
  assert.deepEqual(detailOf({}, "constructor"), { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null });
});

for (const [why, stdout] of [["prints nothing", ""], ["prints no JSON", "<html>"], ["prints JSON with no data", JSON.stringify({ errors: [{ message: "Could not resolve" }] })]]) {
  test(`a details call that exits non-zero and ${why} shares no details, so the card's spoken label leaves out threads and behind base while it keeps every other field`, async () => {
    let refused = 0;
    globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}` ? (refused++, { code: 1, stdout, stderr: "gh: Could not resolve" }) : real(command, args, options)))(globalThis.host.exec);
    await shownCard();
    assert.equal(refused, 1);
    assert.deepEqual(store.get(DETAILS) ?? {}, {});
    const label = globalThis.labels.get(CARD);
    for (const words of [diffWords({ additions: 412, deletions: 88 }), issueWords({ issue: issue(99) })]) assert.ok(label.includes(words), words);
    for (const words of [...counted("threads", 0, 2), ...counted("behind", 0, 7)]) assert.ok(!label.includes(words), words);
  });
}

test("a details call that exits non-zero with an error for one pull request keeps the details GitHub returned for the others", async () => {
  found.mine = [mine(7)];
  const errors = [{ type: "NOT_FOUND", path: ["p1"], message: "Could not resolve to a node with the global id of 'PR_7'" }];
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}`
    ? (lookups.push([args, options]), { code: 1, stdout: JSON.stringify({ data: { p0: detail([false, false, true], 7), p1: null }, errors }), stderr: "gh: Could not resolve" })
    : real(command, args, options)))(globalThis.host.exec);
  await shownCard();
  assert.equal(lookups.length, 1);
  assert.deepEqual(lookups[0][0].filter((a) => /^i\d=/.test(a)), ["i0=PR_412", "i1=PR_7"]);
  assert.deepEqual(store.get(DETAILS), { "https://github.com/acme/shop/pull/412": { threads: 2, behind: 7, addressed: null, startedBy: null, parent: null, facts: null, asked: { oid: "c0ffee", updated: NOW - 3600000 } } });
  for (const words of [...counted("threads", 2), ...counted("behind", 7)]) assert.ok(globalThis.labels.get(CARD).includes(words), words);
  for (const words of [...counted("threads", 0, 1, 2), ...counted("behind", 0, 1, 7)]) assert.ok(!globalThis.labels.get(away(7)).includes(words), words);
});

const holdBranch = (branch) => {
  const held = [];
  let holding = true;
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args.includes(`--head=${branch}`) && holding
    ? new Promise((resolve) => held.push(() => resolve(real(command, args, options))))
    : real(command, args, options)))(globalThis.host.exec);
  return () => { holding = false; held.forEach((go) => go()); };
};

test("the details call waits while a branch read has not answered, and runs once it answers", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(7)];
  const release = holdBranch("feature");
  const { tick } = await mount();
  await tick();
  await tick();
  assert.equal(searches.length, 1);
  assert.equal(lookups.length, 0);
  release();
  await settle();
  await tick();
  assert.equal(lookups.length, 1);
});

test("the details call waits while git has not answered for a place, and runs once it answers", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(7)];
  const git = hold();
  git.wait("/home/u");
  const { tick } = await mount();
  await tick();
  await tick();
  assert.equal(searches.length, 1);
  assert.ok(asks.some(([args]) => args.includes("--head=feature")));
  assert.equal(lookups.length, 0);
  git.release("/home/u");
  await settle();
  await tick();
  assert.equal(lookups.length, 1);
});

const LATER = 60000;
const touched = (n = 1) => new Date(NOW + n * 1000).toISOString();
const waitingPull = (extra = {}) => open(412, { reviewRequests: [{ __typename: "User", login: "ada" }], ...extra });
const askedIds = (lookup) => lookup[0].filter((a) => /^i\d+=/.test(a)).map((a) => a.split("=")[1]);
async function settledApart() {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [waitingPull()];
  threads.PR_412 = detail([], 0);
  const mounted = await mount();
  await mounted.tick();
  Date.now = () => NOW + LATER;
  await mounted.tick();
  assert.equal(lookups.length, 1);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-waiting");
  return mounted;
}

test("a branch read with a newer update time than the saved details runs the details query once the reads have answered, without its 3 minutes, and the card keeps its section meanwhile", async () => {
  const { view, tick } = await settledApart();
  prs.feature = [waitingPull({ updatedAt: touched() })];
  Date.now = () => NOW + EVERY;
  await tick();
  assert.equal(lookups.length, 1);
  draw(view);
  assert.equal(sectionOf(CARD), "section-waiting");
  await tick();
  assert.equal(lookups.length, 2);
  assert.deepEqual(askedIds(lookups[1]), ["PR_412"]);
  draw(view);
  assert.equal(sectionOf(CARD), "section-waiting");
  await tick();
  assert.equal(lookups.length, 2);
});

test("a pull request that the search lists too runs the early details query when the branch read sees a newer head than the search", async () => {
  found.mine = [waitingPull()];
  const { tick } = await settledApart();
  prs.feature = [waitingPull({ headRefOid: "beef", updatedAt: touched() })];
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  assert.equal(searches.length, 2);
  assert.equal(lookups.length, 2);
  assert.deepEqual(askedIds(lookups[1]), ["PR_412"]);
});

test("a branch read with a new head commit runs the details query early too", async () => {
  const { view, tick } = await settledApart();
  prs.feature = [waitingPull({ headRefOid: "beef" })];
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  assert.equal(lookups.length, 2);
  draw(view);
  assert.equal(sectionOf(CARD), "section-waiting");
});

const lagging = {
  "an answer older than the branch read": (real) => async (command, args, options) => {
    const r = await real(command, args, options);
    return { ...r, stdout: r.stdout.replaceAll(touched(), open(412).updatedAt) };
  },
  "a failed answer": () => async (command, args, options) => (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }),
  "an answer with no usable facts": () => async (command, args, options) => (lookups.push([args, options]), { code: 0, stdout: JSON.stringify({ data: { p0: detail([], 0) } }), stderr: "" }),
};
for (const [why, wrap] of Object.entries(lagging)) {
  test(`after ${why}, one change gets no second early details query, and the next one waits ${why === "a failed answer" ? "30 seconds" : "3 minutes"} from the early one`, async () => {
    const wait = why === "a failed answer" ? SOON : EVERY;
    const { view, tick } = await settledApart();
    const real = globalThis.host.exec;
    const late = wrap(real);
    globalThis.host.exec = (command, args, options) => (command === "gh" && args[0] === "api" && args[3]?.startsWith("query=query($i0") ? late(command, args, options) : real(command, args, options));
    prs.feature = [waitingPull({ updatedAt: touched() })];
    Date.now = () => NOW + EVERY;
    await tick();
    await tick();
    assert.equal(lookups.length, 2);
    for (let i = 0; i < 3; i++) await tick();
    Date.now = () => NOW + EVERY + wait - 1;
    await tick();
    await tick();
    assert.equal(lookups.length, 2);
    draw(view);
    assert.equal(sectionOf(CARD), why === "a failed answer" ? "section-waiting" : "section-idle");
    globalThis.host.exec = real;
    Date.now = () => NOW + EVERY + wait;
    await tick();
    await tick();
    assert.equal(lookups.length, 3);
    draw(view);
    assert.equal(sectionOf(CARD), "section-waiting");
  });
}

test("while no pull request changes, the branch reads run no early details query and the details query keeps its 3 minutes", async () => {
  const { tick } = await settledApart();
  const [branchReads, searched] = [asks.length, searches.length];
  Date.now = () => NOW + EVERY;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(asks.length - branchReads, branchReads);
  assert.equal(searches.length - searched, 1);
  Date.now = () => NOW + LATER + EVERY - 1;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(lookups.length, 1);
  Date.now = () => NOW + LATER + EVERY;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(lookups.length, 2);
});

test("a details query on its 3 minutes that fails while no pull request changed runs no early query after it, keeps the saved details and the card's section, and tries again after 30 seconds", async () => {
  const { view, tick } = await settledApart();
  const saved = store.get(DETAILS)[open(412).url];
  const real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => (command === "gh" && args[0] === "api" && args[3]?.startsWith("query=query($i0") ? (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }) : real(command, args, options));
  Date.now = () => NOW + LATER + EVERY;
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(lookups.length, 2);
  assert.deepEqual(store.get(DETAILS)[open(412).url], saved);
  draw(view);
  assert.equal(sectionOf(CARD), "section-waiting");
  Date.now = () => NOW + LATER + EVERY + SOON - 1;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(lookups.length, 2);
  Date.now = () => NOW + LATER + EVERY + SOON;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(lookups.length, 3);
});

const AT = 1000;
const version = (updated, extra = {}) => ({ url: open(412).url, id: "PR_412", base: "main", oid: "c0ffee", updated, ...extra });
const answered = (details, at, updated) => Object.assign(details, { found: updated === null ? {} : { [open(412).url]: { facts: { reviewers: null, checks: null, updated, oid: "c0ffee" } } }, at, pending: false });
const readOnce = () => {
  const details = new Details();
  assert.equal(details.due(AT, [version(1)]), true);
  answered(details, AT, 1);
  assert.equal(details.due(AT + 1, [version(1)]), false);
  return details;
};

test("a pull request checked out in two places runs one early details query when either copy sees the change first, and none when the other copy catches up", () => {
  for (const order of [[version(2), version(1)], [version(1), version(2)]]) {
    const details = readOnce();
    assert.equal(details.due(AT + 2, order), true, JSON.stringify(order));
    answered(details, AT + 2, 1);
    assert.equal(details.due(AT + 3, order), false);
    assert.equal(details.due(AT + 4, [version(2), version(2)]), false);
    assert.equal(details.due(AT + 2 + EVERY, [version(2), version(2)]), true);
  }
});

test("a change seen while a details query is in flight runs one early query after an answer that does not match it, before the 3 minutes", () => {
  const details = new Details();
  assert.equal(details.due(AT, [version(1)]), true);
  assert.equal(details.due(AT + 1, [version(2)]), false);
  answered(details, AT + 2, 1);
  assert.equal(details.due(AT + 3, [version(2)]), true);
  answered(details, AT + 3, 1);
  assert.equal(details.due(AT + 4, [version(2)]), false);
});

for (const [why, updated] of [["an early answer that was out of date", 1], ["an early answer that did not arrive", null]]) {
  test(`after ${why}, a second change gets its own early details query, long before the 3 minutes`, () => {
    const details = readOnce();
    assert.equal(details.due(AT + 2, [version(2)]), true);
    answered(details, AT + 2, updated);
    assert.equal(details.due(AT + 3, [version(2)]), false);
    assert.equal(details.due(AT + 4, [version(3)]), true);
    assert.ok(AT + 4 < AT + 2 + EVERY);
  });
}

test("after a restart with saved pull requests and details, the first details query runs once, as before, and no early one follows", async () => {
  await settledApart();
  assert.ok(store.get(DETAILS)?.[open(412).url]);
  lookups = [];
  const { tick } = await mount();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(lookups.length, 1);
  Date.now = () => NOW + LATER + EVERY - 1;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(lookups.length, 1);
});

test("pull requests that change in the same round of branch reads share one early details query, also when one read answers later", async () => {
  prs.main = [open(411, { headRefName: "main" })];
  await settledApart().then(async ({ tick }) => {
    assert.deepEqual(new Set(askedIds(lookups[0])), new Set(["PR_411", "PR_412"]));
    prs.main = [open(411, { headRefName: "main", updatedAt: touched() })];
    prs.feature = [waitingPull({ updatedAt: touched(2) })];
    const release = holdBranch("main");
    Date.now = () => NOW + EVERY;
    await tick();
    await tick();
    assert.equal(lookups.length, 1);
    release();
    await settle();
    await tick();
    await tick();
    assert.equal(lookups.length, 2);
    assert.deepEqual(new Set(askedIds(lookups[1])), new Set(["PR_411", "PR_412"]));
  });
});

test("a pull request card's spoken label names its size, unresolved threads, behind base and the linked issue", async () => {
  await shownCard();
  const label = globalThis.labels.get(CARD);
  for (const words of [diffWords({ additions: 412, deletions: 88 }), ...counted("threads", 2), ...counted("behind", 7), issueWords({ issue: issue(99) })]) assert.ok(label.includes(words), words);
});
test("the card's spoken label names the unresolved threads and how far behind base once the details call answers", async () => {
  prs.feature = [open(412)];
  threads.PR_412 = detail([false], 5);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const before = globalThis.labels.get(CARD);
  await tick();
  draw(view);
  assert.notEqual(globalThis.labels.get(CARD), before);
  assert.match(globalThis.labels.get(CARD), /\b5\b/);
});

test("a pull request card's spoken label leaves out an issue it does not close, and tells no threads and up to date apart from a count", async () => {
  threads.PR_412 = detail([true], 0);
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const label = globalThis.labels.get(CARD);
  assert.ok(!label.includes(issueWords({ issue: issue(99) })));
  for (const words of [...counted("threads", 0), ...counted("behind", 0)]) assert.ok(label.includes(words), words);
  for (const words of [...counted("threads", 2), ...counted("behind", 7)]) assert.ok(!label.includes(words), words);
});
test("the hover overlay names the shared details in its card's spoken label and never asks GitHub itself", async () => {
  save(PULLS, { [FEATURE_PR]: readPull(JSON.stringify([open(412, { closingIssuesReferences: [issue(99)] })]), "feature") });
  save(DETAILS, { "https://github.com/acme/shop/pull/412": { threads: 4, behind: 6 } });
  shownLayout = tree(RAIL);
  const { view, tick } = await mount("peek", { overlay: "o1" });
  await tick();
  await tick();
  draw(view);
  for (const words of [...counted("threads", 4), ...counted("behind", 6), issueWords({ issue: issue(99) })]) assert.ok(globalThis.labels.get(CARD).includes(words), words);
  assert.deepEqual([lookups.length, searches.length, asks.length], [0, 0, 0]);
});

const by = (login, isResolved) => ({ isResolved, comments: { nodes: [{ author: login === null ? null : { login } }] } });
const startedBy = (...list) => ({ reviewThreads: thread(...list.map((t) => t.isResolved)), starters: { totalCount: list.length, nodes: list }, headRef: { compare: { aheadBy: 0 } } });
const FOUR_NAMES = [["ada", "approved"], ["bob", "changes"], ["cy", "commented"], ["dee", "waiting"]];

test("readDetails names each reviewer whose own threads are all resolved, lets a thread with no author match nobody, and knows no one when a thread's author or state is unknown or GitHub held back threads", () => {
  const asked = [1, 2, 3, 4, 5].map((n) => ({ url: urlOf(n) }));
  const read = readDetails(JSON.stringify({ data: {
    p0: startedBy(by("Ada", true), by("ada", true), by("bob", true), by("bob", false), by("dee", false), by("dee", true), by("coderabbitai", true), by(null, false), by("cy", false)),
    p1: { reviewThreads: thread(true), starters: { totalCount: 51, nodes: [by("ada", true)] }, headRef: null },
    p2: startedBy(by("ada", true), { isResolved: true }),
    p3: startedBy(by("ada", true), { comments: { nodes: [{ author: { login: "bob" } }] } }),
    p4: startedBy(by("ada", true), { isResolved: true, comments: { nodes: [] } }),
    p5: startedBy(by("ada", true), { isResolved: true, comments: { nodes: [{}] } }),
    p6: { reviewThreads: thread(true), headRef: null },
  } }), [...asked, { url: urlOf(6) }, { url: urlOf(7) }]);
  assert.deepEqual(read[urlOf(1)].addressed.sort(), ["ada", "coderabbitai"]);
  for (const n of [2, 3, 4, 5, 6, 7]) assert.equal(read[urlOf(n)].addressed, null, n);
});

test("a reviewer counts as addressed only when they commented or requested changes and their login matches in any letter case, with or without an app/ prefix or a [bot] suffix", () => {
  const addressed = ["coderabbitai", "copilot", "ada"];
  for (const name of ["coderabbitai", "CodeRabbitAI", "app/coderabbitai", "App/CodeRabbitAI", "coderabbitai[bot]", "Copilot[bot]", "app/copilot", "ADA"]) {
    for (const state of ["commented", "changes"]) assert.equal(addressedBy(addressed, { name, state }), true, `${name} ${state}`);
    for (const state of ["approved", "waiting"]) assert.equal(addressedBy(addressed, { name, state }), false, `${name} ${state}`);
  }
  for (const name of ["bob", "[bot]", "app/", "", "ada-two"]) assert.equal(addressedBy(addressed, { name, state: "commented" }), false, name);
  assert.equal(addressedBy(addressed, { name: "ada", state: "commented", team: true }), false);
  for (const none of [null, undefined, "ada", {}]) assert.equal(addressedBy(none, { name: "ada", state: "commented" }), false, JSON.stringify(none));
  assert.equal(loginKey("app/Copilot[bot]"), "copilot");
});

test("saved details keep who is addressed only as a list of plain lowercase logins, and details saved without that list know no one", () => {
  assert.deepEqual(detailOf({ [urlOf(1)]: { threads: 0, behind: 0, addressed: ["ada", "coderabbitai"] } }, urlOf(1)).addressed, ["ada", "coderabbitai"]);
  for (const addressed of [undefined, null, "ada", [3], [null], ["ada", null], ["Ada"], ["app/ada"], ["ada[bot]"], [""]]) {
    assert.equal(detailOf({ [urlOf(1)]: { threads: 0, behind: 0, addressed } }, urlOf(1)).addressed, null, JSON.stringify(addressed));
  }
});

test("on a local card, a reviewer who requested changes or commented and whose own threads are all resolved gets a gray ring, unlike any of the four, and a spoken label that says so, while approved and waiting keep theirs", async () => {
  prs.feature = [open(412, FOUR)];
  threads.PR_412 = startedBy(by("ada", true), by("bob", true), by("cy", true), by("dee", true));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const before = statusRings(CARD, 4);
  assert.equal(new Set(before).size, 4);
  await tick();
  draw(view);
  const after = statusRings(CARD, 4);
  assert.equal(after[1], after[2]);
  assert.ok(!before.includes(after[1]));
  assert.deepEqual([after[0], after[3]], [before[0], before[3]]);
  const labels = faceLabels(CARD, 4);
  FOUR_NAMES.forEach(([name, state], i) => assert.equal(labels[i], faceLabel({ name, state, addressed: i === 1 || i === 2 }), name));
  assert.notEqual(faceLabel({ name: "bob", state: "changes", addressed: true }), faceLabel({ name: "bob", state: "changes" }));
  assert.ok(globalThis.labels.get(CARD).includes(labels[1]) && globalThis.labels.get(CARD).includes(labels[2]));
});

test("a reviewer keeps their ring with an unresolved thread of their own or with no thread of their own, whatever the other reviewers' threads and a deleted account's thread look like", async () => {
  prs.feature = [open(412, FOUR)];
  threads.PR_412 = startedBy(by("bob", true), by("bob", false), by("ada", true), by("dee", true), by("eve", true), by(null, true));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const [before, spoken] = [statusRings(CARD, 4), faceLabels(CARD, 4)];
  await tick();
  draw(view);
  assert.ok(lookups.length > 0);
  assert.deepEqual(store.get(DETAILS)["https://github.com/acme/shop/pull/412"].addressed.sort(), ["ada", "dee", "eve"]);
  assert.deepEqual(statusRings(CARD, 4), before);
  assert.deepEqual(faceLabels(CARD, 4), spoken);
});

for (const [why, answer] of [
  ["GitHub held back threads", () => { threads.PR_412 = { reviewThreads: thread(true, true), starters: { totalCount: 51, nodes: [by("bob", true), by("cy", true)] }, headRef: null }; }],
  ["the details call failed", () => { globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}` ? (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: error" }) : real(command, args, options)))(globalThis.host.exec); }],
]) {
  test(`every reviewer keeps their ring and spoken label when ${why}`, async () => {
    prs.feature = [open(412, FOUR)];
    answer();
    const { view, tick } = await mount();
    await tick();
    draw(view);
    const [before, spoken] = [statusRings(CARD, 4), faceLabels(CARD, 4)];
    await tick();
    draw(view);
    assert.ok(lookups.length > 0);
    assert.deepEqual(statusRings(CARD, 4), before);
    assert.deepEqual(faceLabels(CARD, 4), spoken);
  });
}

test("the details query really sent asks for the first comment's author on at most 50 threads only for a pull request with a reviewer, not a team, who commented or requested changes, as the branch read or an earlier details read names them, asks once more right after a details answer first names such a reviewer, when no earlier read found unresolved threads, and still counts 100 threads for every pull request", async () => {
  prs.feature = [open(412, FOUR)];
  found.mine = [mine(7, { latestReviews: [review("ada", "APPROVED")], reviewRequests: [{ __typename: "User", login: "dee" }, { __typename: "Team", name: "core", slug: "core" }] }), mine(8)];
  found.review = [asked(31, { latestReviews: [review("cy", "COMMENTED")] })];
  const { tick } = await mount();
  await tick();
  await tick();
  assert.equal(lookups.length, 1);
  assert.ok(!lookups[0][0][3].split(/ (?=p\d+: node\()/).find((one) => one.includes("timelineItems(")).includes("starters"));
  await tick();
  await tick();
  assert.equal(lookups.length, 2);
  const [args] = lookups[1], query = args[3].slice("query=".length);
  const ids = args.filter((a) => /^i\d+=/.test(a)).map((a) => a.split("="));
  const part = (id) => {
    const i = ids.find(([, value]) => value === id)[0].slice(1);
    return query.split(/ (?=p\d+: node\()/).find((one) => one.startsWith(`p${i}: node(`));
  };
  const counted = "reviewThreads(first: 100) { totalCount nodes { isResolved } }";
  const authors = "starters: reviewThreads(first: 50) { totalCount nodes { isResolved comments(first: 1) { nodes { author { login } } } } }";
  for (const id of ["PR_412", "PR_31"]) assert.ok(part(id).includes(counted) && part(id).includes(authors), id);
  for (const id of ["PR_7", "PR_8"]) {
    assert.ok(part(id).includes(counted), id);
    assert.ok(!part(id).includes("comments(") && !part(id).includes("starters"), id);
  }
  assert.equal(query.split("comments(first: 1)").length - 1, 2);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(lookups.length, 2);
});

test("the hover overlay keeps every ring and spoken label from details saved without the addressed list, and grays a ring from details saved with it", async () => {
  save(PULLS, { [FEATURE_PR]: readPull(JSON.stringify([open(412, FOUR)]), "feature") });
  save(DETAILS, { "https://github.com/acme/shop/pull/412": { threads: 0, behind: 0 } });
  shownLayout = tree(RAIL);
  const old = await mount("peek", { overlay: "o1" });
  await old.tick();
  draw(old.view);
  const [before, spoken] = [statusRings(CARD, 4), faceLabels(CARD, 4)];
  assert.equal(new Set(before).size, 4);
  FOUR_NAMES.forEach(([name, state], i) => assert.equal(spoken[i], faceLabel({ name, state }), name));
  save(DETAILS, { "https://github.com/acme/shop/pull/412": { threads: 0, behind: 0, addressed: ["bob"] } });
  draw(old.view);
  const after = statusRings(CARD, 4);
  assert.ok(!before.includes(after[1]));
  assert.deepEqual([after[0], after[2], after[3]], [before[0], before[2], before[3]]);
  assert.equal(lookups.length, 0);
});

test("on cards on GitHub only and on local cards alike, a bot or person matches their threads across the login forms each route returns", async () => {
  prs.feature = [open(412, { latestReviews: [review("app/coderabbitai", "COMMENTED"), review("Copilot[bot]", "CHANGES_REQUESTED"), review("ada", "COMMENTED")] })];
  threads.PR_412 = startedBy(by("CodeRabbitAI", true), by("copilot", true));
  found.mine = [mine(7, { latestReviews: [review("coderabbitai", "COMMENTED"), review("Ada", "CHANGES_REQUESTED"), review("bob", "COMMENTED")] })];
  threads.PR_7 = startedBy(by("coderabbitai", true), by("ada", true), by("bob", false));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const local0 = statusRings(CARD, 3);
  await tick();
  draw(view);
  const before = { local: local0, away: statusRings(away(7), 3) };
  await tick();
  await tick();
  draw(view);
  const local = statusRings(CARD, 3), remote = statusRings(away(7), 3);
  assert.equal(new Set([local[0], local[1], remote[0], remote[1]]).size, 1);
  assert.ok(![...before.local, ...before.away].includes(local[0]));
  assert.deepEqual([local[2], remote[2]], [before.local[2], before.away[2]]);
  assert.equal(faceLabels(away(7), 3)[0], faceLabel({ name: "coderabbitai", state: "commented", addressed: true }));
  assert.equal(faceLabels(CARD, 3)[1], faceLabel({ name: "Copilot[bot]", state: "changes", addressed: true }));
});

test("a card on GitHub only that asks for Mike's review grays the ring of a reviewer whose own threads are all resolved, in the list and in the hover overlay, like a local card", async () => {
  prs.feature = [open(412, FOUR)];
  threads.PR_412 = startedBy(by("ada", true), by("bob", true), by("cy", true), by("dee", true));
  found.review = [asked(31, FOUR)];
  threads.PR_31 = startedBy(by("ada", true), by("bob", true), by("cy", true), by("dee", true));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const local0 = statusRings(CARD, 4);
  await tick();
  draw(view);
  const before = statusRings(away(31), 4);
  assert.equal(new Set(before).size, 4);
  assert.deepEqual(before, local0);
  await tick();
  await tick();
  draw(view);
  const after = statusRings(away(31), 4), spoken = faceLabels(away(31), 4);
  assert.deepEqual(after, statusRings(CARD, 4));
  assert.equal(after[1], after[2]);
  assert.ok(!before.includes(after[1]));
  assert.deepEqual([after[0], after[3]], [before[0], before[3]]);
  FOUR_NAMES.forEach(([name, state], i) => assert.equal(spoken[i], faceLabel({ name, state, addressed: i === 1 || i === 2 }), name));
  shownLayout = tree(RAIL);
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.deepEqual(statusRings(away(31), 4), after);
  assert.deepEqual(faceLabels(away(31), 4), spoken);
});

test("a card on GitHub only with no reviewers, Mike's own or one that asks for his review, still draws its three rows with its number pill and no face", async () => {
  found.mine = [mine(7)];
  found.review = [asked(9, { reviewRequests: [] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const id of [away(7), away(9)]) {
    const rows = rowsOf(id);
    assert.equal(rows.length, 3, id);
    assert.ok(holds(rows[2], `${id}-pr`), id);
    assert.ok(!globalThis.ids.some((one) => one?.startsWith(`${id}-face-`)), id);
  }
});

test("no card opens a full card or action lane by keyboard: Up and Down walk the cards and headings, Right and Left on a card stay on it, and Enter opens the card", async () => {
  found.mine = [mine(7)];
  alone("p3", "s4");
  const { view, focus } = await shownCard();
  focus.focus();
  draw(view);
  const none = () => assert.ok(!globalThis.ids.some((id) => /^card-.*-(hover|open|agent|copy)$/.test(id ?? "")), globalThis.tracked[0]);
  for (const id of [PROJECT_PILL, WT_BUTTON, "section-blocked", AGENT("p1")]) {
    press(view, "down");
    assert.ok(globalThis.tracked.includes(id), id);
  }
  none();
  for (const id of ["section-done", AGENT("p3"), "section-working", CARD]) {
    press(view, "down");
    assert.ok(globalThis.tracked.includes(id), id);
    none();
  }
  for (const key of ["right", "left", "right"]) {
    press(view, key);
    assert.ok(globalThis.tracked.includes(CARD), key);
    none();
  }
  press(view, "down");
  assert.ok(globalThis.tracked.includes("away"));
  press(view, "down");
  assert.ok(globalThis.tracked.includes(away(7)));
  press(view, "right");
  assert.ok(globalThis.tracked.includes(away(7)));
  none();
  press(view, "enter");
  assert.deepEqual(opened, [urlOf(7)]);
  press(view, "up");
  assert.ok(globalThis.tracked.includes("away"));
  press(view, "up");
  assert.ok(globalThis.tracked.includes(CARD));
  assert.deepEqual(copied, []);
});
test("the test element refuses a content slot that is not an element and a Popup whose trigger is not one, as Herdr does", () => {
  Object.assign(globalThis, { ids: [], texts: [], logs: new Map() });
  for (const bad of ["text", null, undefined, {}, [div()]]) {
    assert.throws(() => Popup.new("p", div()).content(bad), TypeError);
    assert.throws(() => Popup.new("p", bad), TypeError);
  }
  assert.doesNotThrow(() => Popup.new("p", div()).content(div()));
});

const FIX_PR = headKey(SHOP, "fix");
const FIX_CARD = `card-${FIX_PR}`;
const withFix = () => {
  repos["/r/shop"].remotes = SHOP_REMOTE;
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  repos["/wt/shop/fix"] = { top: "/wt/shop/fix", dir: "/r/shop/.git/worktrees/fix", common: "/r/shop/.git", head: "refs/heads/fix" };
  found.mine = [mine(31, { url: "https://github.com/acme/shop/pull/31", headRefName: "fix", title: "Fix the cart" })];
};

test("a pull request from the search whose branch is checked out in a worktree of an open repo, with no pane there, is local: it sits under Idle, not On GitHub only, and a click or Enter opens a new space in that worktree on this computer, in the list and the rail", async () => {
  withFix();
  const { view, focus, tick } = await mount();
  await tick();
  await tick();
  focus.focus();
  draw(view);
  assert.equal(sectionOf(FIX_CARD), "section-idle");
  assert.ok(!globalThis.ids.includes("away") && !globalThis.ids.includes(`${FIX_CARD}-away`));
  assert.ok(globalThis.ids.includes(`${FIX_CARD}-branch`) && globalThis.ids.includes(`${FIX_CARD}-pull`));
  assert.ok(!globalThis.ids.includes(`${FIX_CARD}-agent`));
  click(FIX_CARD);
  assert.deepEqual(commands, [["space.new", { folder: "/wt/shop/fix", machine: "" }]]);
  commands = [];
  for (let i = 0; i < 12 && !globalThis.tracked.includes(FIX_CARD); i++) press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands, [["space.new", { folder: "/wt/shop/fix", machine: "" }]]);
  shownLayout = tree(RAIL);
  draw(view);
  commands = [];
  click(`rail-pr-${FIX_PR}`);
  assert.deepEqual(commands, [["space.new", { folder: "/wt/shop/fix", machine: "" }]]);
  assert.deepEqual(opened, []);
});

test("a worktree's pull request stays on GitHub only when it comes from a fork, when the repo has no remote for it, or when git cannot list the worktrees, and a failed list is asked again only after a minute", async () => {
  withFix();
  found.mine.push(mine(32, { url: "https://github.com/acme/shop/pull/32", headRefName: "fork", isCrossRepository: true }));
  repos["/wt/shop/fork"] = { top: "/wt/shop/fork", dir: "/r/shop/.git/worktrees/fork", common: "/r/shop/.git", head: "refs/heads/fork" };
  let fail = true;
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (args[0] !== "worktree" || !fail) return real(command, args, options);
    looks.push([command, args, options]);
    throw new Error("the machine is away");
  };
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const shop = (n) => `card-${JSON.stringify([`https://github.com/acme/shop/pull/${n}`])}`;
  assert.equal(sectionOf(shop(31)), "away");
  const lists = () => looks.filter(([, args]) => args[0] === "worktree").length;
  assert.equal(lists(), 1);
  fail = false;
  Date.now = () => NOW + RETRY - 1;
  await tick();
  assert.equal(lists(), 1);
  Date.now = () => NOW + RETRY;
  await tick();
  assert.equal(lists(), 2);
  draw(view);
  assert.equal(sectionOf(FIX_CARD), "section-idle");
  assert.equal(sectionOf(shop(32)), "away");
  repos["/r/shop"].remotes = "";
  repos["/wt/shop/feature"].remotes = "";
  const { view: bare, tick: again } = await mount();
  await again();
  await again();
  draw(bare);
  assert.equal(sectionOf(shop(31)), "away");
});

test("git's worktree list counts a branch's worktree only once it names a branch and a folder, so the bare repo, a detached worktree and one whose folder is gone are left out, and the first listed is the main checkout", () => {
  const text = "worktree /r/app.bare\0bare\0\0worktree /wt/app/one\0HEAD 1\0branch refs/heads/one\0\0worktree /wt/app/two\0HEAD 2\0detached\0\0worktree /wt/app/gone\0HEAD 3\0branch refs/heads/gone\0prunable gitdir file points to non-existent location\0\0worktree /wt/app/three\0HEAD 4\0branch refs/heads/three\0locked\0\0";
  assert.deepEqual(readWorktrees(text, "studio"), [
    { id: JSON.stringify(["studio", "/wt/app/one"]), machine: "studio", path: "/wt/app/one", branch: "one", main: false },
    { id: JSON.stringify(["studio", "/wt/app/three"]), machine: "studio", path: "/wt/app/three", branch: "three", main: false },
  ]);
  assert.deepEqual(readWorktrees("worktree /r/app\0HEAD 1\0branch refs/heads/main\0\0worktree /wt/app/x\0HEAD 2\0branch refs/heads/x\0\0", null).map((w) => [w.path, w.main]), [["/r/app", true], ["/wt/app/x", false]]);
  assert.deepEqual(readWorktrees("", null), []);
});

test("on another machine, a pane's pull request and a worktree's pull request match like local ones: git lists that machine's worktrees there, the pane's card opens the pane, and the worktree's card opens a new space on that machine", async () => {
  withFix();
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  found.mine.push(mine(412, { url: "https://github.com/acme/shop/pull/412", title: "Port the parser" }));
  liveSpaces[0].machine = "studio";
  liveSpaces[1].machine = "studio";
  const STUDIO = JSON.stringify(["studio", "/r/shop/.git"]);
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.ok(looks.filter(([, args]) => args[0] === "worktree").every(([, , { on }]) => on === "studio"));
  const pane = CARD, worktree = `card-${headKey(STUDIO, "fix")}`;
  assert.equal(sectionOf(pane), "section-working");
  assert.equal(sectionOf(worktree), "section-idle");
  click(pane);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p7" }]);
  commands = [];
  click(worktree);
  assert.deepEqual(commands, [["space.new", { folder: "/wt/shop/fix", machine: "studio" }]]);
  assert.deepEqual(opened, []);
});

test("with more than one machine connected, every card that belongs to a machine names it, a pull request on GitHub only names none, and with one machine, or a second one offline, no card names a machine", async () => {
  withFix();
  found.mine.push(mine(7));
  liveSpaces[1].machine = "studio";
  spare();
  livePanes.push(pane("p9", "e1", { cwd: "/home/u", branch: null }));
  liveSpaces.push({ id: "s6", name: "blog", active: false, machine: "studio", folder: "/home/u", tabs: [{ id: "e1", active: true }] });
  const tags = () => globalThis.ids.filter((id) => id?.endsWith("-machine"));
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(tags(), []);
  liveMachines = [{ name: null, layout: "ready" }, { name: "studio", layout: "unavailable" }];
  draw(view);
  assert.deepEqual(tags(), []);
  liveMachines = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  draw(view);
  const named = (id) => globalThis.texts.filter(([at]) => at === `${id}-machine`).map(([, text]) => text);
  assert.equal(named(FIX_CARD).length, 1);
  assert.notDeepEqual(named(FIX_CARD), ["studio"]);
  assert.deepEqual(named(AGENT("p7")), ["studio"]);
  assert.deepEqual(named("line-s6"), ["studio"]);
  assert.equal(named(AGENT("p1")).length, 1);
  assert.notDeepEqual(named(AGENT("p1")), ["studio"]);
  assert.equal(named("repo-s4").length, 1);
  assert.notDeepEqual(named("repo-s4"), ["studio"]);
  assert.ok(!tags().includes(`${away(7)}-machine`));
  assert.ok(globalThis.labels.get(AGENT("p7")).includes("studio"));
});

test("a machine whose git is slow holds back no other machine: each machine asks about at most six places at once, and a worktree list waiting on one machine leaves the others' cards to show", async () => {
  const folders = Array.from({ length: 8 }, (_, i) => `/f/${i}`);
  liveSpaces[1].machine = "studio";
  livePanes = [...folders.map((cwd, i) => pane(`f${i}`, "b1", { cwd, status: "idle" })), pane("g1", "a1", { cwd: "/r/shop", status: "idle" })];
  const git = hold();
  folders.forEach(git.wait);
  const { tick } = await mount();
  assert.equal(folders.filter((cwd) => askedAt(cwd) > 0).length, 6);
  assert.equal(askedAt("/r/shop"), 1);
  await tick();
  assert.equal(folders.filter((cwd) => askedAt(cwd) > 0).length, 6);
});

test("a worktree list that never answers on one machine is not asked again while it waits, and leaves this computer's worktree cards to show", async () => {
  withFix();
  livePanes.push(pane("s9", "b1", { cwd: "/wt/shop/feature" }));
  liveSpaces[1].machine = "studio";
  const real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => {
    if (args[0] !== "worktree" || options.on !== "studio") return real(command, args, options);
    looks.push([command, args, options]);
    return new Promise(() => {});
  };
  const { view, tick } = await mount();
  await tick();
  await tick();
  Date.now = () => NOW + 2 * RETRY;
  await tick();
  draw(view);
  assert.equal(looks.filter(([, args, { on }]) => args[0] === "worktree" && on === "studio").length, 1);
  assert.equal(sectionOf(FIX_CARD), "section-idle");
});

for (const [why, failure] of [
  ["throws", async () => { throw new Error("the machine is away"); }],
  ["exits 128", async () => ({ code: 128, stdout: "", stderr: "fatal: unable to read the worktrees" })],
]) {
  test(`when a worktree list that answered before ${why}, the sidebar keeps the last list, so its pull request stays under Idle, and git is asked again a minute later`, async () => {
    withFix();
    let fail = false;
    const real = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => {
      if (args[0] !== "worktree" || !fail) return real(command, args, options);
      looks.push([command, args, options]);
      return failure();
    };
    const lists = () => looks.filter(([, args]) => args[0] === "worktree").length;
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    assert.equal(sectionOf(FIX_CARD), "section-idle");
    assert.equal(lists(), 1);
    fail = true;
    Date.now = () => NOW + RETRY;
    await tick();
    assert.equal(lists(), 2);
    draw(view);
    assert.equal(sectionOf(FIX_CARD), "section-idle");
    Date.now = () => NOW + 2 * RETRY - 1;
    await tick();
    assert.equal(lists(), 2);
    Date.now = () => NOW + 2 * RETRY;
    await tick();
    assert.equal(lists(), 3);
    draw(view);
    assert.equal(sectionOf(FIX_CARD), "section-idle");
  });
}

test("a worktree folder with spaces or a newline keeps its whole path, and a newline in a folder never gives a worktree a branch it does not have", () => {
  const text = "worktree /r/app\0HEAD 1\0branch refs/heads/main\0\0"
    + "worktree /wt/app/my fix\0HEAD 2\0branch refs/heads/fix\0\0"
    + "worktree /wt/app/odd\nname\0HEAD 3\0branch refs/heads/odd\0\0"
    + "worktree /wt/app/lost\nbranch refs/heads/fake\0HEAD 4\0detached\0\0";
  assert.deepEqual(readWorktrees(text, null).map((w) => [w.path, w.branch]), [
    ["/r/app", "main"], ["/wt/app/my fix", "fix"], ["/wt/app/odd\nname", "odd"],
  ]);
});

test("a card with no panes has no lead pane", () => {
  assert.equal(leadOf([]), null);
});

test("a pull request shows once among worktree cards: two worktrees on branches of one pull request give one card, a worktree with a pane gives only the pane's card, and a pull request on a pane's card gets no second card from a worktree", () => {
  const spaces = [{ id: "s1", name: "shop", machine: null, tabs: [{ id: "a1", active: true }] }];
  const checkoutOf = (p) => checkouts[p.cwd] ?? null;
  const pr = (number) => ({ number, url: `https://github.com/acme/shop/pull/${number}`, draft: false, title: `PR ${number}`, reviewers: [], review: null, checks: null, conflicts: false, updated: null });
  const wt = (path, branch, main = false) => ({ id: JSON.stringify([null, path]), machine: null, path, branch, main });
  const feedOf = (panes, trees, pulls) => gather({ panes, spaces, agents: [], checkoutOf, treesOf: (repo) => (repo === SHOP ? trees : []), pullOf: (repo, branch) => (repo === SHOP ? pulls[branch] ?? null : null) }).feed;
  const onMain = [pane("m", "a1", { cwd: "/r/shop", branch: "main" })];
  const onFeature = [pane("f", "a1", { cwd: "/wt/shop/feature", branch: "feature" })];

  const twice = feedOf(onMain, [wt("/r/shop", "main", true), wt("/wt/x", "x"), wt("/wt/y", "y")], { x: pr(5), y: pr(5) });
  assert.equal(twice.length, 1);
  assert.equal(twice[0].pr.url, pr(5).url);
  assert.deepEqual(twice[0].place, { machine: null, folder: "/wt/x" });

  const withPane = feedOf(onFeature, [wt("/r/shop", "main", true), wt("/wt/shop/feature", "feature")], { feature: pr(6) });
  assert.equal(withPane.length, 1);
  assert.deepEqual(withPane[0].rows.map((r) => r.pane), ["f"]);
  assert.equal(withPane[0].place, undefined);
  assert.deepEqual(feedOf(onFeature, [wt("/wt/shop/feature", "fix")], { fix: pr(7) }), []);

  const onPane = feedOf(onMain, [wt("/r/shop", "main", true), wt("/wt/z", "z")], { main: pr(8), z: pr(8) });
  assert.equal(onPane.length, 1);
  assert.deepEqual(onPane[0].rows.map((r) => r.pane), ["m"]);
  assert.equal(onPane[0].place, undefined);
});

test("worktree lists are capped per machine: with seven repos whose list never answers on one machine and one repo here, six lists wait there, the one here is asked, and a later tick adds none there", async () => {
  liveSpaces[1].machine = "studio";
  const folders = Array.from({ length: 7 }, (_, i) => `/s/${i}`);
  for (const top of folders) repos[top] = { top, dir: `${top}/.git`, common: `${top}/.git`, head: "refs/heads/main" };
  livePanes = [pane("g1", "a1", { cwd: "/r/shop", status: "idle" }), ...folders.map((cwd, i) => pane(`s${i}`, "b1", { cwd, status: "idle" }))];
  const real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => {
    if (args[0] !== "worktree" || options.on !== "studio") return real(command, args, options);
    looks.push([command, args, options]);
    return new Promise(() => {});
  };
  const lists = (on) => looks.filter(([, args, options]) => args[0] === "worktree" && options.on === on).length;
  const { tick } = await mount();
  await tick();
  await tick();
  await tick();
  assert.ok(folders.every((cwd) => askedAt(cwd) === 1));
  assert.equal(lists("studio"), 6);
  assert.equal(lists(null), 1);
  await tick();
  assert.equal(lists("studio"), 6);
  assert.equal(lists(null), 1);
  Date.now = () => NOW + 2 * RETRY;
  await tick();
  assert.equal(lists("studio"), 6);
  assert.equal(lists(null), 2);
});

const AGENT_MARK = `${CARD}-session`;
const HEADINGS = ["section-blocked", "section-done", "section-working", "section-idle", "away", "others"];
const foldAll = () => {
  prs.feature = [open(412)];
  found.mine = [mine(7)];
  found.total = { mine: 30 };
  livePanes = livePanes.map((p) => (p.pane === "p5" ? { ...p, cwd: "/r/shop", branch: "main" } : p));
  alone("p5", "s5");
  alone("p3", "s6");
  spare();
};

test("a pull request card shows its agent's icon, with a spoken label naming the agent that the card's label carries too, even when its last active pane is a shell", async () => {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const lead = leadOf(gathered().rows.filter((r) => r.checkout?.id === TREE));
  assert.deepEqual([lead.pane, lead.kind], ["p2", "shell"]);
  assert.ok(globalThis.ids.includes(AGENT_MARK));
  assert.deepEqual(svgsIn(globalThis.logs.get(AGENT_MARK)), ["icons/claude.svg"]);
  const words = globalThis.labels.get(AGENT_MARK);
  assert.match(words, /Claude Code/);
  assert.ok(globalThis.labels.get(CARD).includes(words));
});

test("a pull request card whose panes are only shells and views, a worktree card with no pane, and a card on GitHub only show no agent icon and name no agent", async () => {
  livePanes = livePanes.filter((p) => !["p5", "p7"].includes(p.pane));
  livePanes.push({ pane: "m1", tab: "b1", terminal: null, mod: "files", title: "files", name: null, cwd: "/wt/shop/feature", focused: false });
  prs.feature = [open(412)];
  withFix();
  found.mine.push(mine(7));
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  for (const id of [CARD, FIX_CARD, away(7)]) {
    assert.ok(globalThis.ids.includes(id), id);
    assert.ok(!globalThis.ids.includes(`${id}-session`), id);
    assert.doesNotMatch(globalThis.labels.get(id), /Claude Code|Codex/, id);
  }
});

test("every section heading is a button whose spoken label names it, its count and whether it is expanded, and a click folds it to its heading and count and a second click unfolds it", async () => {
  foldAll();
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(globalThis.ids.filter((id) => HEADINGS.includes(id)), HEADINGS);
  const inside = { "section-blocked": [AGENT("p1")], "section-done": [AGENT("p3")], "section-working": [CARD], "section-idle": [AGENT("p5")], away: [away(7), "feed-more-mine"], others: ["repo-s4", `line-${SPARE_LINE}`, "line-s3"] };
  for (const id of HEADINGS) {
    draw(view);
    const count = headingCount(id), open = globalThis.labels.get(id), look = JSON.stringify(globalThis.logs.get(id));
    assert.ok(globalThis.logs.get(id).some(([k, v]) => k === "role" && v === "button"), id);
    assert.ok(open.includes(count), id);
    for (const part of inside[id]) assert.ok(globalThis.ids.includes(part), `${id} ${part}`);
    click(id);
    draw(view);
    assert.equal(headingCount(id), count, id);
    assert.notEqual(globalThis.labels.get(id), open, id);
    assert.ok(globalThis.labels.get(id).includes(count), id);
    assert.notEqual(JSON.stringify(globalThis.logs.get(id)), look, id);
    for (const part of inside[id]) assert.ok(!globalThis.ids.includes(part), `${id} ${part}`);
    for (const other of HEADINGS.filter((h) => h !== id)) for (const part of inside[other]) assert.ok(globalThis.ids.includes(part), `${id} hid ${part}`);
    click(id);
    draw(view);
    assert.equal(globalThis.labels.get(id), open, id);
    for (const part of inside[id]) assert.ok(globalThis.ids.includes(part), `${id} ${part}`);
  }
});

test("the keyboard reaches each section heading: Left folds it, Right unfolds it, Enter and Space flip it, and Down from a folded heading skips its cards", async () => {
  prs.feature = [open(412)];
  alone("p3", "s4");
  const { view, focus, tick } = await mount();
  await tick();
  focus.focus();
  draw(view);
  for (let i = 0; i < 20 && !globalThis.tracked.includes("section-done"); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes("section-done"));
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["done"]);
  assert.ok(!globalThis.ids.includes(AGENT("p3")));
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["done"]);
  press(view, "down");
  assert.ok(globalThis.tracked.includes("section-working"));
  press(view, "up");
  press(view, "right");
  assert.deepEqual(store.get("glass-sidebar.folded"), []);
  press(view, "down");
  assert.ok(globalThis.tracked.includes(AGENT("p3")));
  press(view, "up");
  press(view, "enter");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["done"]);
  press(view, "space");
  assert.deepEqual(store.get("glass-sidebar.folded"), []);
  assert.equal(store.get("glass-sidebar.open"), undefined);
});

test("the section fold is shared state under its own key, so it survives a restart and the hover overlay shows it, and it leaves the checkout folds alone", async () => {
  store.set("glass-sidebar.open", [SPARE_LINE]);
  spare();
  const { view } = await mount();
  draw(view);
  click("section-blocked");
  click("others");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["blocked", "others"]);
  assert.deepEqual(store.get("glass-sidebar.open"), [SPARE_LINE]);
  draw((await mount()).view);
  assert.ok(globalThis.ids.includes("section-blocked") && !globalThis.ids.includes(AGENT("p1")));
  assert.ok(globalThis.ids.includes("others") && !globalThis.ids.includes("row-p8"));
  shownLayout = tree(RAIL);
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(globalThis.ids.includes("section-blocked") && !globalThis.ids.includes(AGENT("p1")));
  click("section-blocked");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["others"]);
});

test("a saved section fold that is not a list of section names folds nothing it does not know", async () => {
  alone("p3", "s4");
  for (const saved of ["blocked", { blocked: true }, [7, null, "line", MAIN]]) {
    store.set("glass-sidebar.folded", saved);
    const { view } = await mount();
    draw(view);
    for (const id of [AGENT("p1"), AGENT("p3"), "line-s3"]) assert.ok(globalThis.ids.includes(id), `${JSON.stringify(saved)} ${id}`);
  }
  store.set("glass-sidebar.folded", ["done", "nope"]);
  draw((await mount()).view);
  assert.ok(!globalThis.ids.includes(AGENT("p3")) && globalThis.ids.includes(AGENT("p1")));
});

test("agent navigation walks the agents of unfolded sections first and those of folded sections after them, and the rail, which shows no fold, keeps the section order", async () => {
  store.set("glass-sidebar.folded", ["blocked"]);
  spread();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p3", "a-p7", "a-p5", "a-p1"]);
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p7", "a-p5"]);
  assert.ok(globalThis.ids.includes(RAIL_AGENT("p1")));
});

const CHAT_SESSION = "0b6c1f7e-4c4d-4a51-9f0e-2d1c3b4a5e6f";
const chatPane = (extra = {}) => ({ pane: "c1", tab: "b1", terminal: null, mod: "agent-chat", title: "agent-chat", name: null, focused: false, ...extra });
const chatHost = (extra = {}) => ({ address: "t9", state: "live", status: "blocked", turn: 2, status_ms: NOW - 30000, cwd: "/home/u", labels: { "agent-chat.session": CHAT_SESSION, "herdr.seen": "1" }, report: { title: "Plan the release" }, ...extra });
const withChat = (hostExtra = {}, paneExtra = {}) => {
  const chat = chatPane({ tab: "tc", ...paneExtra });
  livePanes = [...livePanes, chat];
  if (chat.tab === "tc" && !liveSpaces.some((s) => s.id === "sc")) liveSpaces.push({ id: "sc", name: "chat", active: false, machine: null, folder: "/home/u", tabs: [{ id: "tc", active: true }] });
  liveTerminals = [chatHost(hostExtra)];
  store.set(HOSTED, { c1: { session: CHAT_SESSION, machine: null } });
};
const CHAT_CARD = () => AGENT("c1");

test("an agent-chat pane with a live host shows one card in the section of its host's status, a question or permission request under Needs you, and leaves Other panes", async () => {
  withChat();
  const { view } = await mount();
  for (const [hostExtra, section] of [[{ status: "blocked" }, "blocked"], [{ status: "working" }, "working"], [{ status: "idle", turn: 2 }, "done"], [{ status: "idle", turn: 2, labels: { "agent-chat.session": CHAT_SESSION, "herdr.seen": "2" } }, "idle"]]) {
    liveTerminals = [chatHost(hostExtra)];
    draw(view);
    assert.equal(globalThis.ids.filter((id) => id === CHAT_CARD()).length, 1, section);
    assert.equal(sectionOf(CHAT_CARD()), `section-${section}`, section);
    assert.ok(!globalThis.ids.includes("row-c1"), section);
  }
});

test("a chat card takes its host's report title, a click or Enter on it focuses the chat pane, and its spoken label carries the title", async () => {
  withChat();
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  assert.ok(textsIn(globalThis.logs.get(CHAT_CARD())).includes("Plan the release"));
  assert.ok(globalThis.labels.get(CHAT_CARD()).includes("Plan the release"));
  assert.deepEqual(svgsIn(globalThis.logs.get(CHAT_CARD())).filter((path) => path === CHAT.icon), [CHAT.icon]);
  click(CHAT_CARD());
  assert.deepEqual(commands, [["space.select", { id: "sc" }], ["tab.select", { id: "tc" }], ["pane.focus", { pane: "c1" }]]);
  commands = [];
  for (let i = 0; i < 9 && !globalThis.tracked.includes(CHAT_CARD()); i++) press(view, "down");
  assert.ok(globalThis.tracked.includes(CHAT_CARD()));
  press(view, "enter");
  assert.deepEqual(commands, [["space.select", { id: "sc" }], ["tab.select", { id: "tc" }], ["pane.focus", { pane: "c1" }]]);
  liveTerminals = [chatHost({ report: {} })];
  draw(view);
  assert.ok(!textsIn(globalThis.logs.get(CHAT_CARD())).includes("Plan the release"));
});

test("a chat waiting on you in a pull request's checkout gives that card the needs-you reason, its section, and the chat's agent icon, and shows it under the To review filter too", async () => {
  livePanes = livePanes.filter((p) => !["p5", "p7"].includes(p.pane));
  withChat({ cwd: "/wt/shop/feature" }, { tab: "b1" });
  prs.feature = [open(412, { author: { login: "sam" } })];
  found.review = [];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(CHAT_CARD(), CARD);
  assert.equal(globalThis.ids.filter((id) => /^card-space:[^-]*$/.test(id ?? "")).length, 2);
  assert.equal(sectionOf(CARD), "section-blocked");
  assert.ok(globalThis.labels.get(CARD).startsWith(REASON.needs));
  assert.deepEqual(svgsIn(globalThis.logs.get(AGENT_MARK)), [CHAT.icon]);
  assert.ok(filtered(view.data().data.feed, "review").some((card) => card.key === "space:s2"));
});

test("a chat with no live host, an ended or unknown host, a missing or malformed hosted entry, or another session's host shows no status card and stays under Other panes", async () => {
  const cases = [
    () => { liveTerminals = []; },
    () => { liveTerminals = [chatHost({ state: "exited" })]; },
    () => { liveTerminals = [chatHost({ status: "unknown" })]; },
    () => { liveTerminals = [chatHost({ labels: { "agent-chat.session": "1b6c1f7e-4c4d-4a51-9f0e-2d1c3b4a5e6f" } })]; },
    () => { store.set(HOSTED, {}); },
    () => { store.set(HOSTED, { c1: { session: "not-a-uuid" } }); liveTerminals = [chatHost({ labels: { "agent-chat.session": "not-a-uuid" } })]; },
    () => { store.set(HOSTED, null); },
  ];
  for (const [i, setup] of cases.entries()) {
    livePanes = livePanes.filter((p) => p.pane !== "c1");
    withChat();
    setup();
    store.set("glass-sidebar.open", ["sc"]);
    const { view } = await mount();
    draw(view);
    assert.ok(!globalThis.ids.includes(CHAT_CARD()), String(i));
    assert.ok(globalThis.ids.includes("row-c1"), String(i));
    assert.equal(sectionOf("row-c1"), "others", String(i));
  }
});

test("a live chat takes its host's folder and status time, and a pane of another mod is left as it is", () => {
  const terminals = [chatHost({ status: "working" })];
  const [chat, other] = withChats([chatPane({ cwd: null }), chatPane({ pane: "m1", mod: "files" })], terminals, { c1: { session: CHAT_SESSION }, m1: { session: CHAT_SESSION } });
  assert.deepEqual([chat.status, chat.cwd, chat.since, chat.program.agent], ["working", "/home/u", NOW - 30000, true]);
  assert.deepEqual(other, chatPane({ pane: "m1", mod: "files" }));
});

test("two chat panes with their own hosts each take their own host's status and title, and two panes naming one session both take that host's", () => {
  const OTHER_SESSION = "1b6c1f7e-4c4d-4a51-9f0e-2d1c3b4a5e6f";
  const terminals = [
    chatHost({ status: "blocked", report: { title: "Plan the release" } }),
    chatHost({ address: "t8", status: "working", report: { title: "Fix the build" }, labels: { "agent-chat.session": OTHER_SESSION } }),
  ];
  const panes = [chatPane(), chatPane({ pane: "c2" })];
  const own = withChats(panes, terminals, { c1: { session: CHAT_SESSION }, c2: { session: OTHER_SESSION } });
  assert.deepEqual(own.map((p) => [p.pane, p.status, p.name]), [["c1", "blocked", "Plan the release"], ["c2", "working", "Fix the build"]]);
  const shared = withChats(panes, terminals, { c1: { session: CHAT_SESSION }, c2: { session: CHAT_SESSION } });
  assert.deepEqual(shared.map((p) => [p.pane, p.status, p.name]), [["c1", "blocked", "Plan the release"], ["c2", "blocked", "Plan the release"]]);
});

test("agent navigation keeps the terminal agents in the order shown and leaves chats out, because Herdr drops an address that is not a pane's agent", async () => {
  withChat();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
});

const who = (...logins) => logins.map((login) => ({ login }));
const HANDOFF = "section-handoff";
const railTiles = () => globalThis.ids.filter((id) => /^rail-(pr|agent)-[^-]*$/.test(id ?? "") || /^rail-pr-\[[^\]]*\]$/.test(id ?? "") || id === "rail-away-gap");
const handoffFixture = () => {
  livePanes = livePanes.map((p) => (["p3", "p7"].includes(p.pane) ? { ...p, status: "idle" } : p));
  alone("p3", "s4");
  prs.feature = [open(412, { assignees: who("mike", "sam") })];
  found.mine = [mine(7, { assignees: who("ada", "bob") }), mine(8), mine(9, { assignees: who("sam", "Mike") })];
};

test("a pull request Mike wrote that is assigned to someone else, with or without him, sits under Handed off, after Idle and before On GitHub only, whether it has a pane or not, in the list and the rail, and counts as Mine", async () => {
  handoffFixture();
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(sectionOf(AGENT("p3")), "section-idle");
  for (const id of [CARD, away(7), away(9)]) assert.equal(sectionOf(id), HANDOFF, id);
  assert.equal(sectionOf(away(8)), "away");
  assert.ok(before("section-idle", HANDOFF) && before(HANDOFF, "away"));
  assert.equal(headingCount(HANDOFF), "3");
  assert.ok(globalThis.labels.get(HANDOFF).includes("3"));
  assert.ok(globalThis.logs.get(HANDOFF).some(([k, v]) => k === "role" && v === "button"));
  assert.ok(globalThis.logs.has(`${away(7)}-away`) && !globalThis.logs.has(`${CARD}-away`));
  assert.ok(globalThis.ids.includes(`${CARD}-branch`) && globalThis.ids.includes(`${away(7)}-branch`));
  assert.deepEqual(textsIn(globalThis.logs.get(`${away(7)}-branch`)), ["web", "feature"]);
  assert.ok(globalThis.labels.get(away(7)).includes("feature"));
  assert.ok(globalThis.labels.get(CARD).includes("sam"));
  assert.ok(globalThis.labels.get(away(7)).includes("ada") && globalThis.labels.get(away(7)).includes("bob"));
  click("filter-mine");
  draw(view);
  assert.equal(sectionOf(CARD), HANDOFF);
  assert.equal(sectionOf(away(7)), HANDOFF);
  assert.equal(sectionOf(away(9)), HANDOFF);
  click("filter-review");
  draw(view);
  assert.ok(!globalThis.ids.includes(HANDOFF) && !globalThis.ids.includes(CARD) && !globalThis.ids.includes(away(7)));
  click("filter-all");
  shownLayout = tree(RAIL);
  draw(view);
  const tiles = railTiles();
  assert.deepEqual(tiles.slice(0, 2), [RAIL_AGENT("p1"), RAIL_AGENT("p3")]);
  assert.deepEqual(new Set(tiles.slice(2, 5)), new Set([`rail-pr-space:s2`, `rail-pr-${away(7).slice(5)}`, `rail-pr-${away(9).slice(5)}`]));
  assert.deepEqual(tiles.slice(5), ["rail-away-gap", `rail-pr-${away(8).slice(5)}`]);
});

test("a handed-off pull request whose agent needs Mike, is working or is done stays in that status section", async () => {
  prs.feature = [open(412, { assignees: who("sam") })];
  for (const [status, section] of [["working", "section-working"], ["blocked", "section-blocked"], ["done", "section-done"]]) {
    livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status } : p));
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.equal(sectionOf(CARD), section, status);
    assert.ok(!globalThis.ids.includes(HANDOFF), status);
  }
});

test("a pull request is not handed off when Mike is its only assignee in any case, it has none, someone else wrote it, or its assignees cannot be read whole", async () => {
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "idle" } : p));
  prs.feature = [open(412, { assignees: [{ login: "sam" }, { name: "no login" }] })];
  found.mine = [
    mine(7, { assignees: who("Mike") }),
    mine(8),
    mine(9, { assignees: { totalCount: 2, nodes: [{ login: "sam" }] } }),
    { ...mine(10), assignees: who("sam") },
    mine(11, { assignees: { totalCount: 2, nodes: [{ login: "sam" }, { login: "" }] } }),
    mine(12, { assignees: null }),
  ];
  found.review = [asked(31, { assignees: who("sam") })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(HANDOFF));
  assert.equal(sectionOf(CARD), "section-idle");
  for (const n of [7, 8, 9, 10, 11, 12]) assert.equal(sectionOf(away(n)), "away", String(n));
  assert.equal(sectionOf(away(31)), "section-review");
});

test("a pull request is handed off only once Mike's login is known, by authorship or by the author:@me search", () => {
  const pr = { number: 7, draft: false, title: "T", reviewers: [], review: null, checks: null, conflicts: false, updated: null, author: "mike", url: urlOf(7), assignees: ["sam"] };
  const handed = (away) => gather({ panes: [], spaces: [], agents: [], away: { review: [], ...away } }).feed[0].handed;
  assert.equal(handed({ mine: [pr], me: "mike" }), true);
  assert.equal(handed({ mine: [{ ...pr, author: null }], me: "mike" }), true);
  assert.equal(handed({ mine: [pr] }), false);
  assert.equal(handed({ mine: [pr], me: null }), false);
  assert.equal(handed({ mine: [], review: [{ ...pr, author: "sam" }], me: "mike" }), false);
  assert.equal(handed({ mine: [{ ...pr, assignees: [] }], me: "mike" }), false);
  assert.equal(handed({ mine: [{ ...pr, assignees: null }], me: "mike" }), false);
  assert.equal(handed({ mine: [{ ...pr, assignees: ["MIKE", "sam"] }], me: "mike" }), true);
  assert.equal(handed({ mine: [{ ...pr, assignees: ["MIKE"] }], me: "mike" }), false);
  assert.equal(handed({ mine: [], review: [{ ...pr, author: "sam", assignees: ["mike", "sam"] }], me: "mike" }), false);
});

test("readPull, readSearch and a saved copy keep each assignee's login, and read assignees that are not a whole list of logins as unknown", () => {
  const branch = (assignees) => readPull(JSON.stringify([open(412, { assignees })]), "feature").assignees;
  assert.deepEqual(branch(who("sam", "ada")), ["sam", "ada"]);
  assert.deepEqual(branch([]), []);
  for (const bad of [undefined, null, "sam", { login: "sam" }, [{ login: "sam" }, null], [{ login: " " }], [{ login: 7 }], ["sam"]]) assert.equal(branch(bad), null, JSON.stringify(bad));
  const search = (assignees) => readSearch(answer({ mine: { issueCount: 1, nodes: [{ ...mine(7), assignees }] } })).mine[0].assignees;
  assert.deepEqual(search({ totalCount: 1, nodes: who("sam") }), ["sam"]);
  for (const bad of [{ totalCount: 21, nodes: who("sam") }, { nodes: who("sam") }, { totalCount: 1 }, null, who("sam"), { totalCount: 1, nodes: [{}] }]) assert.equal(search(bad), null, JSON.stringify(bad));
  const saved = (assignees) => searchOf({ mine: [{ number: 7, draft: false, title: "T", url: urlOf(7), assignees }] }).mine[0].assignees;
  assert.deepEqual(saved(["sam"]), ["sam"]);
  for (const bad of [undefined, "sam", ["sam", null], ["sam", ""], [{ login: "sam" }]]) assert.equal(saved(bad), null, JSON.stringify(bad));
  assert.deepEqual(pullOf({ [FEATURE_PR]: { number: 7, draft: false, title: "T", assignees: ["sam"] } }, SHOP, "feature").assignees, ["sam"]);
  assert.equal(pullOf({ [FEATURE_PR]: { number: 7, draft: false, title: "T", assignees: [3] } }, SHOP, "feature").assignees, null);
});

test("assignees come within the branch read's and the search's own one call each, read whole, and the search still never mutates", async () => {
  prs.feature = [open(412, { assignees: who("sam") })];
  const { tick } = await mount();
  await tick();
  const reads = asks.filter(([args]) => args.includes("--head=feature"));
  assert.equal(reads.length, 1);
  assert.ok(reads[0][0].at(-1).split(",").includes("assignees"));
  assert.match(QUERY, /\bassignees\(first: \d+\) \{ totalCount nodes \{ login \} \}/);
  assert.doesNotMatch(QUERY, /\b(mutation|subscription)\b/i);
  assert.equal(searches.length, 1);
});

test("a handed-off card's spoken label names its assignees, and a card with none names nobody", async () => {
  found.mine = [mine(7, { assignees: who("sam") }), mine(8)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(globalThis.labels.get(away(7)).includes(assignedWords({ assignees: ["sam"] })));
  assert.ok(!globalThis.labels.get(away(8)).includes(assignedWords({ assignees: ["sam"] })));
});
test("the Handed off section folds from its heading, and the fold is shared state that survives a restart", async () => {
  handoffFixture();
  const { view, tick } = await mount();
  await tick();
  draw(view);
  click(HANDOFF);
  assert.deepEqual(store.get("glass-sidebar.folded"), ["handoff"]);
  const again = await mount();
  await again.tick();
  draw(again.view);
  assert.ok(globalThis.ids.includes(HANDOFF) && !globalThis.ids.includes(CARD) && !globalThis.ids.includes(away(7)));
  assert.equal(headingCount(HANDOFF), "3");
  assert.ok(globalThis.ids.includes(away(8)) && globalThis.ids.includes(AGENT("p3")));
  click(HANDOFF);
  draw(again.view);
  assert.deepEqual(store.get("glass-sidebar.folded"), []);
  assert.ok(globalThis.ids.includes(CARD) && globalThis.ids.includes(away(7)));
});

test("only the marks, badges and faces on the cards show a tooltip, in the list and the hover overlay alike, no control, heading, pane row or usage mark shows one, and each element keeps its spoken label", async () => {
  prs.feature = [open(412, { ...FOUR, statusCheckRollup: [run_("FAILURE")] })];
  found.mine = [mine(7, { ...FOUR, statusCheckRollup: [run_("SUCCESS")] })];
  store.set("glass-sidebar.open", [SPARE_LINE, "s6"]);
  spare();
  livePanes.push(pane("p9", "e1", { cwd: "/home/u", branch: null }));
  liveSpaces.push({ id: "s6", name: "blog", active: false, machine: null, folder: "/home/u", tabs: [{ id: "e1", active: true }] });
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 86, color: WEEK.color, reset: WEEK.reset, session: SESSION, week: WEEK }] });
  const AWAY_KEY = JSON.stringify([urlOf(7)]), faces = (id) => [0, 1, 2, 3].map((i) => `${id}-face-${i}`);
  const card = (id) => [id, `${id}-pr`, `${id}-checks`, ...faces(id)];
  const list = [...card(CARD), `${CARD}-session`, ...card(away(7)), `${away(7)}-away`, AGENT("p1"), "row-p8", "row-p9", `line-${SPARE_LINE}`, "line-s6", "usage-0"];
  const controls = ["glass-sidebar-toggle", "glass-sidebar-palette", "glass-sidebar-settings", "glass-sidebar-computer"];
  const rail = [RAIL_AGENT("p1"), "rail-row-p8", `rail-pr-space:s2`, `rail-pr-space:s2-pr`, `rail-pr-${AWAY_KEY}`, `rail-pr-away-${AWAY_KEY}`, "rail-card-s4", "rail-card-s6", "rail-ring-0"];
  const tipped = [`${CARD}-pr`, `${CARD}-checks`, ...faces(CARD).map((id) => `${id}-tip`), `${CARD}-author-tip`, `${CARD}-session`, `${CARD}-status`,
    `${away(7)}-pr`, `${away(7)}-checks`, ...faces(away(7)).map((id) => `${id}-tip`), `${away(7)}-author-tip`, `${away(7)}-away`, `${AGENT("p1")}-status`, `${AGENT("p1")}-session`];
  shownLayout = tree();
  const { view, tick } = await mount();
  await tick();
  await tick();
  const top = (await mount("top")).view;
  for (const [place, layoutOf, viewOf, ids, tips] of [
    ["the open list", tree, () => view, list, tipped],
    ["the top block", tree, () => top, controls, []],
    ["the rail", () => tree(RAIL), () => view, rail, [`rail-pr-away-${AWAY_KEY}`]],
    ["the top block over the rail", () => tree(RAIL), () => top, controls, []],
    ["the hover overlay", () => tree(RAIL), async () => (await mount("peek", { overlay: "o1" })).view, [...list, ...controls], tipped],
  ]) {
    shownLayout = layoutOf();
    draw(await viewOf());
    assert.deepEqual([...globalThis.tips.keys()].sort(), [...tips].sort(), place);
    for (const id of tips) assert.ok(globalThis.tips.get(id).trim(), `${place}: ${id}`);
    for (const id of ids) assert.ok(globalThis.ids.includes(id) && globalThis.labels.get(id), `${place}: ${id}`);
  }
});

const failing = (failedChecks, extra = {}) => ({ failedChecks, mustPass: ["build"], testChecks: ["phpunit"], otherChecks: "passing", ...extra });
const pressLink = (id) => {
  const cx = stopCounting();
  globalThis.logs.get(id).find(([k, button]) => k === "on_mouse_down" && button === "left")[2](null, cx);
  globalThis.clicks.get(id)(null, cx);
  return cx.stopped;
};
const cardLines = (id) => textsIn(globalThis.logs.get(`${id}-tip`));
const TIP_VIEWS = [["the open list", () => tree(), () => mount()], ["the hover overlay", () => tree(RAIL), () => mount("peek", { overlay: "o1" })]];

test("the checks mark's tooltip says plainly when checks pass or still run, and names the failing checks with the ones that block apart from the ones that do not", () => {
  assert.equal(checksTip({}, "passing"), "All checks passed");
  assert.equal(checksTip({}, "running"), "Checks still running");
  assert.equal(checksTip(failing(["build", "phpunit", "codecov/patch"]), "failing"), "Checks failing\nBlocking: build, phpunit\nNot blocking: codecov/patch");
  assert.equal(checksTip(failing(["codecov/patch"]), "warning"), "Only optional checks failing\nNot blocking: codecov/patch");
  assert.equal(checksTip(failing(["build"], { otherChecks: "running" }), "failing"), "Checks failing\nBlocking: build\nOther checks still running");
  assert.equal(checksTip(failing(["build", "lint"], { mustPass: null }), "failing"), "Checks failing\nFailing: build, lint\nNot known yet which ones block");
  assert.equal(checksTip(failing(["build", "lint"], { testChecks: null }), "failing"), "Checks failing\nFailing: build, lint\nNot known yet which ones block");
  for (const names of [null, [], ["", "  "]]) assert.equal(checksTip(failing(names), "failing"), "Checks failing", JSON.stringify(names));
});

test("the checks mark's tooltip shows at most three check names per group, says how many more fail, cuts a long name short and keeps a name with line breaks or bidi characters on one line", () => {
  const five = ["build", "a", "b", "c", "d"];
  assert.equal(checksTip(failing(five, { mustPass: five }), "failing"), "Checks failing\nBlocking: build, a, b and 2 more");
  assert.equal(checksTip(failing(["build", "x", "y", "z"]), "failing"), "Checks failing\nBlocking: build\nNot blocking: x, y, z");
  const long = checksTip(failing(["build", "n".repeat(300)]), "failing").split("\n")[2];
  assert.ok(long.startsWith("Not blocking: nnn") && long.endsWith("…") && long.length < 60, long);
  assert.equal(checksTip(failing(["evil\u202e name\nInjected"], { mustPass: ["evil\u202e name\nInjected"] }), "failing"), "Checks failing\nBlocking: evil name Injected");
});

test("a card's checks mark names the check that failed in its tooltip, in the open list and the hover overlay", async () => {
  prs.feature = [open(412, { statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE", name: "phpunit" }] })];
  await (await mount()).tick();
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    const words = globalThis.tips.get(`${CARD}-checks`);
    assert.ok(words.startsWith("Checks failing\n") && words.includes("phpunit"), `${place}: ${words}`);
    assert.ok(globalThis.labels.get(`${CARD}-checks`), place);
  }
});

test("the stacked mark's tooltip names the parent branch it merges into and the branch it is not on", () => {
  assert.equal(stackTip({ base: "feature/base", trunk: "main" }), "Stacked on feature/base\nMerges into feature/base, not main");
});

const SHOP_412 = "https://github.com/acme/shop/pull/412";
const parentPull = (extra = {}) => ({ number: 400, title: "Base work", headRefName: "feature/base", isCrossRepository: false, repository: { nameWithOwner: "acme/shop" }, ...extra });
const parentList = (...nodes) => ({ associatedPullRequests: { totalCount: nodes.length, nodes } });
const parentRead = (parent, errors) => readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread(), parent } }, ...(errors && { errors }) }), [{ url: SHOP_412, base: "feature/base" }])[SHOP_412].parent;
const startersRead = (starters, errors) => readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread(...starters.nodes.map((t) => t.isResolved)), starters } }, ...(errors && { errors }) }), [{ url: SHOP_412 }])[SHOP_412].startedBy;
const listedStarters = (...nodes) => ({ totalCount: nodes.length, nodes });

test("readDetails counts who started each unresolved thread, the most first and then by login, leaves out resolved threads, and counts a thread from a deleted account apart", () => {
  assert.deepEqual(startersRead(listedStarters(by("cy", false), by("bob", false), by("ada", false), by("bob", false), by("ada", true), by("dee", true), by(null, false))),
    { people: [{ name: "bob", count: 2 }, { name: "ada", count: 1 }, { name: "cy", count: 1 }], unknown: 1 });
  assert.deepEqual(startersRead(listedStarters(by("ada", true))), { people: [], unknown: 0 });
});

test("readDetails knows no thread starters when GitHub held back threads, a thread's state or first comment is missing, or an error touches the starters", () => {
  assert.equal(startersRead({ totalCount: 51, nodes: [by("ada", false)] }), null);
  assert.equal(startersRead(listedStarters(by("ada", false), { isResolved: false, comments: { nodes: [] } })), null);
  assert.equal(startersRead(listedStarters(by("ada", false), { isResolved: false, comments: { nodes: [{}] } })), null);
  assert.equal(startersRead(listedStarters(by("ada", false), { isResolved: false })), null);
  assert.equal(startersRead(listedStarters(by("ada", false)), [{ path: ["p0", "starters", "nodes", 0, "comments"] }]), null);
  assert.equal(readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread(false) } } }), [{ url: SHOP_412 }])[SHOP_412].startedBy, null);
});

test("readDetails names the parent pull request only when exactly one open pull request from the same repository has the base branch as its head, and never one from a fork that shares the branch name", () => {
  assert.deepEqual(parentRead(parentList(parentPull())), { number: 400, title: "Base work", branch: "feature/base" });
  assert.deepEqual(parentRead(parentList(parentPull({ repository: { nameWithOwner: "ACME/Shop" } }))), { number: 400, title: "Base work", branch: "feature/base" });
  assert.deepEqual(parentRead(parentList(parentPull({ number: 9, isCrossRepository: true, repository: { nameWithOwner: "fork/shop" } }), parentPull())), { number: 400, title: "Base work", branch: "feature/base" });
  for (const [why, parent] of [
    ["a fork with the same branch name", parentList(parentPull({ isCrossRepository: true, repository: { nameWithOwner: "fork/shop" } }))],
    ["a fork flag that is not known", parentList(parentPull({ isCrossRepository: undefined }))],
    ["another repository", parentList(parentPull({ repository: { nameWithOwner: "acme/web" } }))],
    ["another head branch", parentList(parentPull({ headRefName: "feature/other" }))],
    ["two candidates", parentList(parentPull(), parentPull({ number: 401 }))],
    ["a list GitHub cut short", { associatedPullRequests: { totalCount: 6, nodes: [parentPull()] } }],
    ["no open pull request", parentList()],
    ["a base branch that is gone", null],
    ["no number", parentList(parentPull({ number: 0 }))],
    ["no title", parentList(parentPull({ title: " " }))],
  ]) assert.equal(parentRead(parent), null, why);
  assert.equal(parentRead(parentList(parentPull()), [{ path: ["p0", "parent", "associatedPullRequests"] }]), null);
  assert.equal(readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread(), parent: parentList(parentPull()) } } }), [{ url: SHOP_412 }])[SHOP_412].parent, null);
});

test("an error inside the parent pull request leaves the thread count, behind base and facts as read", () => {
  const node = { ...trunked(mine(7)), reviewThreads: thread(false), headRef: { compare: { aheadBy: 2 } }, parent: parentList(parentPull()) };
  const asked = [{ url: urlOf(7), base: "feature/base" }];
  const plain = readDetails(JSON.stringify({ data: { p0: node } }), asked)[urlOf(7)], broken = readDetails(JSON.stringify({ data: { p0: node }, errors: [{ path: ["p0", "parent"] }] }), asked)[urlOf(7)];
  assert.equal(broken.parent, null);
  assert.deepEqual({ ...broken, parent: plain.parent }, plain);
});

test("saved details keep valid thread starters and a parent pull request, and details saved before either was read still load with both unknown", () => {
  const startedBy = { people: [{ name: "ada", count: 2 }], unknown: 1 }, parent = { number: 400, title: "Base work", branch: "feature/base" };
  assert.deepEqual(detailOf(JSON.parse(JSON.stringify({ [SHOP_412]: { threads: 3, behind: 0, startedBy, parent } })), SHOP_412), { threads: 3, behind: 0, addressed: null, startedBy, parent, facts: null });
  assert.deepEqual(detailOf({ [SHOP_412]: { threads: 3, behind: 0, addressed: [] } }, SHOP_412), { threads: 3, behind: 0, addressed: [], startedBy: null, parent: null, facts: null });
  for (const bad of [{ people: [{ name: "", count: 1 }], unknown: 0 }, { people: [{ name: "ada", count: 0 }], unknown: 0 }, { people: [{ name: "ada", count: 1 }] }, { people: "ada", unknown: 0 }, "ada"]) {
    assert.equal(detailOf({ [SHOP_412]: { threads: 1, startedBy: bad } }, SHOP_412).startedBy, null, JSON.stringify(bad));
  }
  for (const bad of [{ ...parent, number: "400" }, { ...parent, title: "" }, { ...parent, branch: null }, 400]) assert.equal(detailOf({ [SHOP_412]: { parent: bad } }, SHOP_412).parent, null, JSON.stringify(bad));
});

test("the details query asks every pull request, a fork too, for the open pull requests on its base branch, and asks who started the threads of one whose last read found unresolved threads", () => {
  const prs = [{ id: "PR_1", base: "main", url: urlOf(1) }, { id: "PR_2", fork: true, url: urlOf(2) }, { id: "PR_3", base: "main", url: urlOf(3) }, { id: "PR_4", base: "main", url: urlOf(4) }];
  const parts = detailsQuery(prs, { [urlOf(1)]: { threads: 2 }, [urlOf(2)]: { threads: 1 }, [urlOf(3)]: { threads: 0 } }).split(/ (?=p\d+: node\()/).slice(1);
  const asksParent = "parent: baseRef { associatedPullRequests(states: OPEN, first: 5) { totalCount nodes { number title headRefName isCrossRepository repository { nameWithOwner } } } }";
  assert.deepEqual(parts.map((part) => part.includes(asksParent)), [true, true, true, true]);
  assert.deepEqual(parts.map((part) => part.includes("starters: reviewThreads(first: 50)")), [true, true, false, false]);
  assert.ok(!detailsQuery(prs).includes("starters"));
});

test("the threads mark's tooltip names who started the unresolved threads with a count each, the most first, and how many more people there are", () => {
  const people = (...list) => list.map(([name, count]) => ({ name, count }));
  assert.equal(threadsTip({ threads: 3, startedBy: { people: people(["bob", 2], ["ada", 1]), unknown: 0 } }), "3 unresolved review threads\nStarted by bob (2), ada (1)");
  assert.equal(threadsTip({ threads: 6, startedBy: { people: people(["bob", 2], ["ada", 1], ["cy", 1], ["dee", 1], ["eve", 1]), unknown: 0 } }), "6 unresolved review threads\nStarted by bob (2), ada (1), cy (1) and 2 more people");
  assert.equal(threadsTip({ threads: 5, startedBy: { people: people(["bob", 2], ["ada", 1], ["cy", 1], ["dee", 1]), unknown: 0 } }), "5 unresolved review threads\nStarted by bob (2), ada (1), cy (1) and 1 more person");
  const odd = threadsTip({ threads: 1, startedBy: { people: people([`evil\u202e${"n".repeat(80)}\nInjected`, 1]), unknown: 0 } }).split("\n");
  assert.equal(odd.length, 2);
  assert.ok(odd[1].startsWith("Started by evilnnn") && odd[1].endsWith("… (1)") && !odd[1].includes("\u202e"), odd[1]);
});

test("the threads mark's tooltip gives only the thread count when the starters are not known or do not add up to it, and names no one for a thread whose author is not known", () => {
  assert.equal(threadsTip({ threads: 2, startedBy: null }), "2 unresolved review threads");
  assert.equal(threadsTip({ threads: 2 }), "2 unresolved review threads");
  assert.equal(threadsTip({ threads: 3, startedBy: { people: [{ name: "ada", count: 1 }], unknown: 0 } }), "3 unresolved review threads");
  assert.equal(threadsTip({ threads: 3, startedBy: { people: [{ name: "ada", count: 2 }], unknown: 1 } }), "3 unresolved review threads\nStarted by ada (2)\n1 thread by an author not known");
  assert.equal(threadsTip({ threads: 2, startedBy: { people: [], unknown: 2 } }), "2 unresolved review threads\n2 threads by an author not known");
});

test("the stacked mark's tooltip names the parent pull request's number and title with its branch, and falls back to the branch when the parent was read for another base or is not known", () => {
  const pr = { base: "feature/base", trunk: "main" }, parent = { number: 400, title: "Base work", branch: "feature/base" };
  assert.equal(stackTip({ ...pr, parent }), "Stacked on #400: Base work\nMerges into feature/base, not main");
  assert.equal(stackTip({ ...pr, parent: { ...parent, branch: "feature/older" } }), "Stacked on feature/base\nMerges into feature/base, not main");
  assert.equal(stackTip({ ...pr, parent: null }), "Stacked on feature/base\nMerges into feature/base, not main");
  const long = stackTip({ ...pr, parent: { ...parent, title: `Fix\u202e ${"t".repeat(200)}\nInjected` } }).split("\n");
  assert.equal(long.length, 2);
  assert.ok(long[0].startsWith("Stacked on #400: Fix ttt") && long[0].endsWith("…") && [...long[0]].length <= 100 && !long[0].includes("\u202e"), long[0]);
});

test("a card's threads mark names who started the unresolved threads once the details read asks for them, in the open list and the hover overlay, and keeps its spoken labels", async () => {
  await shownCard();
  const before = [globalThis.labels.get(`${CARD}-threads`), globalThis.labels.get(CARD)];
  assert.ok(!lookups.some(([args]) => args[3].includes("starters: reviewThreads(")));
  threads.PR_412 = { ...detail([false, false, true], 7), starters: listedStarters(by("bob", false), by("bob", false), by("ada", true)) };
  const again = await mount();
  await again.tick();
  await again.tick();
  assert.ok(lookups.some(([args]) => args[3].includes("starters: reviewThreads(")));
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    assert.equal(globalThis.tips.get(`${CARD}-threads`), "2 unresolved review threads\nStarted by bob (2)", place);
  }
  shownLayout = tree();
  draw((await mount()).view);
  assert.deepEqual([globalThis.labels.get(`${CARD}-threads`), globalThis.labels.get(CARD)], before);
});

test("a stacked card's mark names the parent pull request in its tooltip, in the open list and the hover overlay, and keeps its spoken label", async () => {
  prs.feature = [open(412, { baseRefName: "feature/base", statusCheckRollup: [run_("FAILURE")] })];
  threads.PR_412 = { ...trunked(detail([true], 0)), parent: parentList(parentPull()) };
  const { tick } = await mount();
  await tick();
  await tick();
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    assert.equal(globalThis.tips.get(`${CARD}-stacked`), "Stacked on #400: Base work\nMerges into feature/base, not main", place);
    assert.equal(globalThis.labels.get(`${CARD}-stacked`), "stacked on feature/base", place);
  }
});

test("the conflict and thread marks' tooltips say what they stand for with the thread count, and the PR badge's tooltip gives its state, branches, diff size and commits behind, in the open list and the hover overlay", async () => {
  await shownCard();
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    assert.equal(globalThis.tips.get(`${CARD}-conflicts`), "Merge conflicts with main\nResolve them before it can merge", place);
    assert.equal(globalThis.tips.get(`${CARD}-threads`), "2 unresolved review threads", place);
    assert.equal(globalThis.tips.get(`${CARD}-pr`), `Pull request #412, ready for review\nfeature into main\n+412 \u221288 lines\n7 commits behind main\n${OPEN_TIP}`, place);
  }
});

test("the PR badge's tooltip says draft, up to date and which other pull requests the card holds, and leaves out what is not known", () => {
  const pr = { number: 5, draft: true, branch: null, base: "main", additions: null, deletions: 3, behind: 0, url: null };
  assert.equal(prTip(pr, [6, 7, 8, 9].map((number) => ({ number }))), "Pull request #5, draft\nInto main\nUp to date with main\nAlso #6, #7, #8 and 1 more");
  assert.equal(prTip({ ...pr, base: null, behind: null }), "Pull request #5, draft");
});

test("a click on the PR badge or the issue badge opens its address in the browser and stops there, so the card's own action does not run, in the open list and the hover overlay", async () => {
  await shownCard();
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    const kept = JSON.stringify([...store]);
    commands = [];
    overlays = [];
    opened = [];
    assert.equal(pressLink(`${CARD}-pr`), 2, place);
    assert.equal(pressLink(`${CARD}-issue`), 2, place);
    assert.deepEqual(opened, ["https://github.com/acme/shop/pull/412", issue(99).url], place);
    assert.deepEqual([commands, overlays], [[], []], place);
    assert.equal(JSON.stringify([...store]), kept, place);
    for (const id of [`${CARD}-pr`, `${CARD}-issue`]) assert.ok(globalThis.logs.get(id).some(([k, v]) => k === "role" && v === "link"), `${place}: ${id}`);
  }
});

test("a card whose pull request closes an issue shows a badge with the issue's number and a hover card that names its repo, with no title row while the title is not known, and its spoken label still names the issue", async () => {
  prs.feature = [open(412, { closingIssuesReferences: [issue(5, "acme/web")] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = `${CARD}-issue`;
  assert.deepEqual(textsIn(globalThis.logs.get(id)), ["5"]);
  assert.deepEqual(cardLines(id), ["Closes issue #5 in acme/web", OPEN_TIP]);
  assert.ok(!globalThis.ids.includes(`${id}-title`) && !globalThis.tips.has(id));
  assert.equal(globalThis.labels.get(id), "Closes issue #5");
  assert.ok(globalThis.labels.get(CARD).includes("closes issue #5"));
  assert.ok(holds(rowsOf(CARD)[2], id) && !holds(rowsOf(CARD)[1], id) && holds(rowsOf(CARD)[1], `${CARD}-author`));
});

const badgeParts = (log) => log.filter(([k]) => k === "child").map(([, a]) => (typeof a === "string" ? a : logOf(a)[0][0] === "svg" ? logOf(a)[0][1] : null)).filter((part) => part !== null);
const PR_ICON = "mods/glass-sidebar/git-pull-request.svg", DRAFT_ICON = "mods/glass-sidebar/git-pull-request-draft.svg";

test("the PR badge shows GitHub's pull request icon before the number for a ready pull request and the draft icon for a draft, and neither badge writes a #, in the open list, the hover overlay and the rail", async () => {
  for (const icon of [PR_ICON, DRAFT_ICON]) assert.ok(existsSync(new URL(`../${icon}`, import.meta.url)), icon);
  assert.match(readFileSync(new URL("../mods/glass-sidebar/LICENSE-Octicons.txt", import.meta.url), "utf8"), /MIT License[\s\S]*GitHub/);
  for (const [draft, icon] of [[false, PR_ICON], [true, DRAFT_ICON]]) {
    prs.feature = [open(412, { isDraft: draft, closingIssuesReferences: [issue(5)] })];
    for (const [place, layoutOf, mounted] of TIP_VIEWS) {
      shownLayout = layoutOf();
      const { view, tick } = await mounted();
      await tick();
      draw(view);
      assert.deepEqual(badgeParts(globalThis.logs.get(`${CARD}-pr`)), [icon, "412"], `${place} draft ${draft}`);
      assert.deepEqual(badgeParts(globalThis.logs.get(`${CARD}-issue`)), ["mods/glass-sidebar/circle-dot.svg", "5"], `${place} draft ${draft}`);
      assert.match(globalThis.labels.get(`${CARD}-pr`), /#412/, place);
      assert.match(globalThis.labels.get(`${CARD}-issue`), /#5/, place);
    }
    shownLayout = tree();
    const { view, tick } = await mount();
    await tick();
    shownLayout = tree(RAIL);
    draw(view);
    assert.deepEqual(badgeParts(globalThis.logs.get("rail-pr-space:s2-pr")), [icon, "412"], `the rail draft ${draft}`);
  }
  shownLayout = tree();
});

test("the PR badge and the issue badge draw their icon at one size with one space before the number, in one text size and padding, and each reserves its side padding, gap, icon and number", () => {
  Object.assign(globalThis, { ids: [], texts: [], labels: new Map(), tips: new Map(), logs: new Map() });
  const t = fullTheme("light");
  const look = (log) => ({
    root: ["gap", "px", "py", "h", "size", "border", "text_size", "items_center"].map((k) => log.filter(([n]) => n === k).map(([, ...a]) => a)),
    icon: kids(log).filter((kid) => kid[0][0] === "svg").map((kid) => kid.filter(([n]) => n !== "svg")),
  });
  issueBadge(t, { ...issue(99), state: "open" }, "issue");
  const badge = look(globalThis.logs.get("issue"));
  for (const draft of [false, true]) {
    prPill(t, { number: 99, draft }, `pr-${draft}`);
    assert.deepEqual(look(globalThis.logs.get(`pr-${draft}`)), badge, `draft ${draft}`);
  }
  const digit = pillWidth({ number: 10 }) - pillWidth({ number: 1 });
  assert.ok(digit > 0);
  for (const [width, log] of [[pillWidth, globalThis.logs.get("pr-false")], [issueWidth, globalThis.logs.get("issue")]]) {
    const icon = kids(log).find((kid) => kid[0][0] === "svg");
    for (const number of [7, 99, 412, 12345]) assert.equal(width({ number }), 2 * call(log, "px") + call(log, "gap") + call(icon, "size") + String(number).length * digit, `${width.name} ${number}`);
  }
  assert.ok(pillWidth({ number: 412 }, 1) > pillWidth({ number: 412 }));
});

const tileOf = (log, id) => (log.some(([k]) => k === "w") && holds(log, id) ? log : kids(log).map((kid) => tileOf(kid, id)).find(Boolean));

test("in the rail the PR pill stacks its icon above the number, so it is no wider than the number and a # sign would make it, and a pill of one or two digits fits inside its tile", async () => {
  prs.feature = [open(42)];
  shownLayout = tree();
  const { view, tick } = await mount();
  await tick();
  shownLayout = tree(RAIL);
  draw(view);
  const id = "rail-pr-space:s2-pr", pill = globalThis.logs.get(id), tile = tileOf(globalThis.logs.get("rail-pr-space:s2"), id);
  assert.equal(pill[0][0], "v_flex");
  assert.deepEqual(badgeParts(pill), [PR_ICON, "42"]);
  const inside = call(tile, "w") - 2 * call(tile, "p") - (tile.some(([k]) => k === "border_1") ? 2 : 0);
  const pad = call(pill, "px"), icon = call(kids(pill).find((kid) => kid[0][0] === "svg"), "size");
  const digit = pillWidth({ number: 10 }) - pillWidth({ number: 1 });
  shownLayout = tree();
  for (const number of [7, 42, 412, 12345]) {
    for (const more of [0, 1]) {
      const text = String(number).length * digit + pillWidth({ number }, more) - pillWidth({ number });
      const width = 2 * pad + Math.max(icon, text);
      assert.ok(width <= 2 * pad + digit + text, `${number} +${more}`);
      if (String(number).length <= 2 && !more) assert.ok(width <= inside, `${number}: ${width} in ${inside}`);
    }
  }
});

test("on both Glass themes the PR badge's icon and number pass 4.5:1 on its fill, ready and draft", () => {
  Object.assign(globalThis, { ids: [], texts: [], labels: new Map(), tips: new Map(), logs: new Map() });
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name);
    for (const draft of [false, true]) {
      prPill(t, { number: 412, draft }, `${name}-${draft}`);
      const seen = painted(globalThis.logs.get(`${name}-${draft}`), t.surface);
      assert.ok(seen.texts.length && seen.marks.length, `${name} draft ${draft}`);
      for (const [ink, ground] of [...seen.texts, ...seen.marks]) assert.ok(contrast(ink, ground) >= 4.5, `${name} draft ${draft}: ${ink} on ${ground} is ${contrast(ink, ground).toFixed(2)}:1`);
    }
  }
});

test("on a full card the issue badge sits right after the PR badge and before every mark on the pull request row, not on the branch row, and each of six reviewer faces keeps its ring and tooltip, in the open list and the hover overlay", async () => {
  const six = [...FOUR.latestReviews, review("eve", "APPROVED"), review("fay", "COMMENTED")];
  prs.feature = [open(412, { ...FOUR, latestReviews: six, baseRefName: "feature/base", mergeable: "CONFLICTING", statusCheckRollup: [run_("FAILURE")], closingIssuesReferences: [issue(99)] })];
  threads.PR_412 = trunked(detail([false, false, true], 7));
  const { tick } = await mount();
  await tick();
  await tick();
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted()).view);
    const [, branch, pull] = rowsOf(CARD), at = (id) => kids(pull).findIndex((part) => holds(part, id));
    const order = ["pr", "issue", "checks", "stacked", "conflicts", "threads", "faces"].map((part) => at(`${CARD}-${part}`));
    assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `${place}: ${order}`);
    assert.ok(!holds(branch, `${CARD}-issue`) && holds(branch, `${CARD}-author`), place);
    for (let i = 0; i < 6; i++) {
      assert.ok(globalThis.ids.includes(`${CARD}-face-${i}-ring`), `${place}: ring ${i}`);
      assert.ok(globalThis.tips.get(`${CARD}-face-${i}-tip`), `${place}: tooltip ${i}`);
    }
  }
});

test("a draw reads the layout as often with twelve pull request cards as with one, in the open list and the hover overlay, and still draws every card's pull request row", async () => {
  for (const [place, layoutOf, mounted] of TIP_VIEWS) {
    const reads = async (n) => {
      found.mine = Array.from({ length: n }, (_, i) => mine(500 + i));
      shownLayout = layoutOf();
      const { view, tick } = await mounted();
      await tick();
      const read = globalThis.host.layout;
      let count = 0;
      globalThis.host.layout = (...a) => { count++; return read(...a); };
      try { draw(view); } finally { globalThis.host.layout = read; }
      for (let i = 0; i < n; i++) assert.ok(globalThis.ids.includes(`${away(500 + i)}-pull`), `${place}: card ${i} of ${n}`);
      return count;
    };
    const one = await reads(1);
    assert.equal(await reads(12), one, place);
  }
});

test("a sidebar width that changes between two draws sets the pull request row at the next draw, the same as a fresh draw at that width", async () => {
  const six = [...FOUR.latestReviews, review("eve", "APPROVED"), review("fay", "COMMENTED")];
  prs.feature = [open(412, { ...FOUR, latestReviews: six, baseRefName: "feature/base", mergeable: "CONFLICTING", statusCheckRollup: [run_("FAILURE")], closingIssuesReferences: [issue(99)] })];
  threads.PR_412 = trunked(detail([false, false, true], 7));
  for (const login of ["ada", "bob", "cy", "dee", "eve", "fay", "mike"]) faces[login] = null;
  for (const [place, sidebar, part] of [["the open list", {}, () => mount()], ["the hover overlay", RAIL, () => mount("peek", { overlay: "o1" })]]) {
    const flat = (v) => (typeof v === "function" ? (v.__log ? flat(v.__log) : String(v)) : Array.isArray(v) ? v.map(flat) : v);
    const pull = () => JSON.stringify(flat(rowsOf(CARD)[2]));
    shownLayout = sized(sidebar, 240);
    const { view, tick } = await part();
    await tick();
    await tick();
    draw(view);
    const narrow = pull();
    shownLayout = sized(sidebar, 480);
    draw(view);
    const changed = pull();
    const fresh = await part();
    await fresh.tick();
    await fresh.tick();
    draw(fresh.view);
    assert.notEqual(changed, narrow, place);
    assert.equal(changed, pull(), place);
  }
});

test("a card with no linked issue, or one whose address the sidebar does not accept, shows no issue badge", async () => {
  for (const refs of [[], [{ number: 9, url: "javascript:alert(9)" }], [{ number: 9, url: "https://github.com/acme/shop/issues/10" }]]) {
    prs.feature = [open(412, { closingIssuesReferences: refs })];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    assert.ok(globalThis.ids.includes(`${CARD}-pr`) && !globalThis.ids.includes(`${CARD}-issue`), JSON.stringify(refs));
  }
});

test("each reviewer face's tooltip gives the login and the review state, and the author, agent, status and away marks each have a tooltip", async () => {
  prs.feature = [open(412, { ...FOUR, author: { login: "sam" } })];
  found.mine = [mine(7)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  FOUR_NAMES.forEach(([name, state], i) => assert.equal(globalThis.tips.get(`${CARD}-face-${i}-tip`), faceLabel({ name, state }), name));
  assert.equal(globalThis.tips.get(`${CARD}-author-tip`), "Author: sam");
  assert.equal(globalThis.tips.get(`${CARD}-session`), "Codex agent session open");
  assert.equal(globalThis.tips.get(`${AGENT("p1")}-status`), "An agent needs you");
  assert.equal(globalThis.labels.get(`${AGENT("p1")}-status`), STATUS.blocked);
  assert.equal(globalThis.tips.get(`${away(7)}-away`), AWAY);
});

test("the agent mark's tooltip takes control and bidi characters out of the program name and cuts a long one short, like every other tooltip line", async () => {
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, program: agent({ name: `evil\u202e\nInjected${"n".repeat(300)}`, key: "codex", icon: "icons/codex.svg" }) } : p));
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const words = globalThis.tips.get(`${CARD}-session`);
  assert.ok(words.startsWith("Evil Injectednnn") && words.endsWith("…") && [...words].length <= 120, words);
  assert.ok(!/[\u202e\n]/.test(words), words);
});

test("a PR badge whose address the sidebar does not accept opens nothing on a click and its tooltip does not offer a click, in the open list and the hover overlay", async () => {
  for (const url of ["javascript:alert(412)", "http://github.com/acme/shop/pull/412", "https://github.com/acme/shop/pull/413"]) {
    prs.feature = [open(412, { url })];
    for (const [place, layoutOf, mounted] of TIP_VIEWS) {
      shownLayout = layoutOf();
      const { view, tick } = await mounted();
      await tick();
      draw(view);
      const id = `${CARD}-pr`, at = `${url} in ${place}`;
      assert.ok(globalThis.ids.includes(id), at);
      assert.equal(globalThis.clicks.get(id), undefined, at);
      assert.ok(!globalThis.logs.get(id).some(([k, v]) => k === "role" && v === "link" || k === "on_mouse_down"), at);
      assert.ok(!globalThis.tips.get(id).includes(OPEN_TIP), at);
    }
  }
});

const { ADD, CLONES, Clones, FETCH, OPENING, QUICK, SCAN, SCRIPT, SETTLE, addressOf, clonesFor, folderName, readClones, slug, worktreePath, worktreeRoot } = await import("../mods/glass-sidebar/clones.js");
const { OPENING: OPENING_WORDS, WORKTREE } = await import("../mods/glass-sidebar/look.js");
const promisesWorktree = (id) => globalThis.labels.get(id)?.includes(WORKTREE) === true;
const WEB = "/Users/m/Developer/web";
const WEB_REMOTE = "origin\tgit@github.com:Acme/Web.git (fetch)\norigin\tgit@github.com:Acme/Web.git (push)\n";
const scanned = (...clones) => clones.map(([dir, common, remotes]) => `\x1e${dir}\n${common}\n${remotes}`).join("");
const NEW_TREE = "/Users/m/wt/web/fix-parser";
const TRACKS = (remote = "origin", merge = "refs/heads/fix/parser") => ({ "branch.fix/parser.remote": remote, "branch.fix/parser.merge": merge });
const configWrites = (git) => git.calls.filter(([, args]) => args[0] === "config" && args[1] === "--replace-all").map(([, args]) => args);
const WRITES = (remote = "origin") => [["config", "--replace-all", "branch.fix/parser.remote", remote], ["config", "--replace-all", "branch.fix/parser.merge", "refs/heads/fix/parser"]];
const fixParser = (extra = {}) => mine(7, { headRefName: "fix/parser", ...extra });

function gitDouble(state = {}) {
  const calls = [], reads = [], real = globalThis.host.exec;
  const s = { trees: { [WEB]: [[WEB, "main"]] }, remotes: { [WEB]: WEB_REMOTE }, remote: "b".repeat(40), local: null, older: [], config: {}, mapped: true, exists: false, ...state };
  const porcelain = (list) => list.map(([path, branch]) => `worktree ${path}\0HEAD 0123\0${branch ? `branch refs/heads/${branch}` : "detached"}\0\0`).join("");
  const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
  globalThis.host.exec = async (command, args, options) => {
    const verb = args?.[0];
    const looking = verb === "config" && args.includes("--get-regexp") && !Object.hasOwn(s.trees, options?.cwd);
    const mine_ = !looking && (command === "test" || command === "pwd" || ["check-ref-format", "fetch", "merge-base", "merge", "update-ref", "config", "branch", "for-each-ref"].includes(verb))
      || (verb === "rev-parse" && args.includes("--verify")) || (verb === "worktree" && args[1] === "add") || Object.hasOwn(s.trees, options?.cwd) || Object.hasOwn(s.tops ?? {}, options?.cwd);
    if (!mine_) return real(command, args, options);
    (options?.timeout === READ ? reads : calls).push([command, args, options?.cwd, options?.timeout]);
    if (s.crash?.(command, args, options)) throw new Error("spawn git ENOENT");
    if (s.hold?.(command, args)) return new Promise((resolve) => { s.release = () => resolve(ok()); });
    const failed = s.fail?.(command, args);
    if (failed != null) {
      if (s.leaves && verb === "worktree" && args[1] === "add") s.trees[options.cwd].push([s.listedAs ?? args.find((a) => a.startsWith("/")), s.leftBranch ?? (args.includes("-b") ? args[args.indexOf("-b") + 1] : args.at(-1))]);
      return { code: s.code ?? 128, stdout: "", stderr: failed };
    }
    if (!s.mapped && args.some((a) => a === "--track" || a.startsWith("--set-upstream-to"))) return { code: 128, stdout: "", stderr: "fatal: cannot set up tracking information; starting point is not a branch" };
    if (command === "test") return { code: s.exists ? 0 : 1, stdout: "", stderr: "" };
    if (command === "pwd") return ok(`${s.physical?.[options.cwd] ?? options.cwd}\n`);
    if (verb === "rev-parse" && args.includes("--git-common-dir")) {
      const asked = args.filter((a) => ["--show-toplevel", "--show-prefix", "--git-common-dir"].includes(a));
      const answer = { "--show-toplevel": s.tops?.[options.cwd], "--show-prefix": s.prefixes?.[options.cwd] ?? "", "--git-common-dir": s.commons?.[options.cwd] ?? `${WEB}/.git` };
      return asked.includes("--show-toplevel") && !Object.hasOwn(s.tops ?? {}, options.cwd) ? NOT_GIT : ok(asked.map((a) => `${answer[a]}\n`).join(""));
    }
    if (verb === "worktree" && args[1] === "list") return ok(porcelain(s.trees[options.cwd] ?? []));
    if (verb === "remote") return ok(remoteRead(args, s.remotes[options.cwd] ?? ""));
    if (verb === "rev-parse" && args.includes("--show-toplevel")) return ok(`${s.tops[options.cwd]}\n${args.includes("--show-prefix") ? `${s.prefixes?.[options.cwd] ?? ""}\n` : ""}`);
    if (verb === "fetch" && args.includes("--porcelain")) {
      return s.remote ? ok(`* ${"0".repeat(40)} ${s.remote} FETCH_HEAD\n`) : { code: 128, stdout: "", stderr: `fatal: couldn't find remote ref ${args.at(-1)}` };
    }
    if (verb === "for-each-ref") return ok(Object.keys(s.locals ?? {}).map((name) => `refs/heads/${name}\n`).join(""));
    if (verb === "rev-parse") {
      const ref = args.find((a) => a.startsWith("refs/"));
      const sha = !ref ? (args.at(-1) === `${s.remote}^{commit}` ? s.remote : null) : ref.startsWith("refs/remotes/") ? s.remote : s.locals ? (s.folded ? Object.entries(s.locals).find(([name]) => name.toLowerCase() === ref.slice(11, -9).toLowerCase())?.[1] : s.locals[ref.slice(11, -9)]) ?? null : s.local;
      return sha ? ok(`${sha}\n`) : { code: 1, stdout: "", stderr: "" };
    }
    if (verb === "config" && args.includes("--get-regexp")) {
      const urls = (s.remotes[options.cwd] ?? "").split("\n").filter((l) => l.split(/\s+/)[2] === "(fetch)").map((l) => [`remote.${l.split(/\s+/)[0]}.url`, l.split(/\s+/)[1]]);
      const all = [...urls, ...Object.entries(s.config)].filter(([key]) => new RegExp(args.at(-1)).test(key));
      return all.length ? ok(linksRead(args, all.map(([key, value]) => `${key}\n${value}\0`).join(""))) : { code: 1, stdout: "", stderr: "" };
    }
    if (verb === "merge-base") {
      const [older, newer] = args.slice(2);
      return { code: older === newer || s.older.some(([a, b]) => a === older && b === newer) ? 0 : 1, stdout: "", stderr: "" };
    }
    if (verb === "config" && args[1] === "--add") s.config[args[2]] = Object.hasOwn(s.config, args[2]) ? `${s.config[args[2]]}\n${args[3]}` : args[3];
    if (verb === "config" && (args[1] === "--get" || args[1] === "--get-all")) return Object.hasOwn(s.config, args[2]) ? ok(`${s.config[args[2]]}\n`) : { code: 1, stdout: "", stderr: "" };
    if (verb === "config" && args[1] === "--replace-all") s.config[args[2]] = args[3];
    if (verb === "config" && args[1] === "--unset-all") { if (!Object.hasOwn(s.config, args[2])) return { code: 5, stdout: "", stderr: "" }; delete s.config[args[2]]; }
    if (verb === "branch" && s.locals) s.locals[args.at(-2)] = args.at(-1);
    return ok();
  };
  return { calls, reads, state: s, verbs: () => calls.map(([command, args]) => command === "test" ? "test" : args[0] === "worktree" ? `worktree ${args[1]}` : args[0]) };
}

async function withClone(prs_ = [fixParser()], remote = WEB_REMOTE, scan = null) {
  found.mine = prs_;
  cloneList = scan ?? scanned([WEB, `${WEB}/.git`, remote]);
  const mounted = await mount();
  await mounted.tick();
  mounted.focus.focus();
  draw(mounted.view);
  return mounted;
}

test("the open sidebar looks for clones on this computer with one shell scan under the home folder that names the folder only as an argument, with a finite time limit, and shares what it found", async () => {
  cloneList = scanned([WEB, `${WEB}/.git`, WEB_REMOTE]);
  const { tick } = await mount();
  await tick();
  assert.equal(scans.length, 1);
  const [command, args, options] = scans[0];
  assert.equal(command, "sh");
  assert.deepEqual(args, ["-c", SCRIPT, "sh", USER]);
  assert.ok(!SCRIPT.includes(USER));
  assert.equal(options.on, null);
  assert.ok(Number.isFinite(options.timeout) && options.timeout === SCAN);
  assert.deepEqual(store.get(CLONES), [{ path: WEB, common: `${WEB}/.git`, name: "web", remotes: [{ name: "origin", repo: "acme/web" }] }]);
  await tick();
  assert.equal(scans.length, 1);
  const peek = await mount("peek", { overlay: "o1" });
  await peek.tick();
  assert.equal(scans.length, 1);
});

test("a clone scan names each repo once by its common git folder, prefers its main checkout's folder, keeps each remote's name, and drops a block it cannot read", () => {
  const text = scanned(
    ["/h/wt/web/fix", "/h/Developer/web/.git", WEB_REMOTE],
    ["/h/Developer/web", "/h/Developer/web/.git", WEB_REMOTE],
    ["/h/Developer/forks/web-copy", "/h/Developer/forks/web-copy/.git", "up\thttps://github.com/acme/web (fetch)\norigin\thttps://github.com/mike/web (fetch)\n"],
    ["relative", "/x/.git", ""],
  );
  assert.deepEqual(readClones(text), [
    { path: "/h/Developer/forks/web-copy", common: "/h/Developer/forks/web-copy/.git", name: "web-copy", remotes: [{ name: "up", repo: "acme/web" }, { name: "origin", repo: "mike/web" }] },
    { path: "/h/Developer/web", common: "/h/Developer/web/.git", name: "web", remotes: [{ name: "origin", repo: "acme/web" }] },
  ]);
});

test("among several clones of a repo, one open in Herdr comes first, then one whose origin is the repo, then the rest in a stable order, and a checkout on another machine is no clone", () => {
  const saved = [
    { path: "/h/a/web-copy", common: "/h/a/web-copy/.git", name: "web-copy", remotes: [{ name: "up", repo: "acme/web" }] },
    { path: "/h/b/web", common: "/h/b/web/.git", name: "web", remotes: [{ name: "origin", repo: "acme/web" }] },
    { path: "/h/c/other", common: "/h/c/other/.git", name: "other", remotes: [{ name: "origin", repo: "acme/other" }] },
  ];
  assert.deepEqual(clonesFor("Acme/Web", [], saved), [{ path: "/h/b/web", name: "web" }, { path: "/h/a/web-copy", name: "web-copy" }]);
  const open = (machine, root, common) => ({ checkout: { repo: JSON.stringify([machine, common]), id: JSON.stringify([machine, root]), name: common.split("/").at(-2), remotes: ["acme/web"] } });
  assert.deepEqual(clonesFor("acme/web", [open(null, "/h/a/web-copy", "/h/a/web-copy/.git")], saved).map((c) => c.path), ["/h/a/web-copy", "/h/b/web"]);
  assert.deepEqual(clonesFor("acme/web", [open(null, "/h/z/web", "/h/z/web/.git")], []), [{ path: "/h/z/web", name: "web" }]);
  assert.deepEqual(clonesFor("acme/web", [open("studio", "/h/z/web", "/h/z/web/.git")], []), []);
  assert.deepEqual(clonesFor("acme/none", [], saved), []);
});

test("a worktree folder is named as Herdr's own worktree dialog names it, under the configured directory, and a name that would leave it is refused", () => {
  assert.equal(worktreeRoot(JSON.stringify({ worktrees: { directory: "~/Developer/worktrees/" } }), "/Users/m"), "/Users/m/Developer/worktrees");
  assert.equal(worktreeRoot(null, "/Users/m"), "/Users/m/.herdr/worktrees");
  assert.throws(() => worktreeRoot(JSON.stringify({ worktrees: { directory: "worktrees" } }), "/Users/m"));
  assert.equal(worktreePath("/w", "web", "fix/parser"), "/w/web/fix-parser");
  assert.equal(slug("feature/ünïcode bug"), "feature-ünïcode-bug");
  assert.match(slug("@@@"), /^branch-[0-9a-f]{8}$/);
  for (const [name, branch] of [["..", "fix"], [".", "fix"], ["a/b", "fix"], ["web", "-."]]) {
    assert.throws(() => worktreePath("/w", name, branch), /outside/, `${name} ${branch}`);
  }
});

test("a click on a card on GitHub only whose repo has a clone on this computer fetches its branch, makes a worktree that tracks it at <worktrees.directory>/<repo>/<branch>, and opens a new space there", async () => {
  const git = gitDouble();
  const { view } = await withClone();
  const id = away(7);
  assert.equal(sectionOf(id), "away");
  click(id);
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(git.verbs(), ["check-ref-format", "worktree list", "test", "remote", "for-each-ref", "rev-parse", "fetch", "rev-parse", "worktree add", "config", "config", "config", "config"]);
  assert.deepEqual(git.calls.find(([, args]) => args[0] === "check-ref-format")[1], ["check-ref-format", "refs/heads/fix/parser"]);
  const fetch = git.calls.find(([, args]) => args[0] === "fetch");
  assert.deepEqual(fetch.slice(1), [["fetch", "--no-tags", "origin", "+refs/heads/fix/parser:refs/remotes/origin/fix/parser"], WEB, FETCH]);
  assert.deepEqual(git.calls.find(([command]) => command === "test")[1], ["-e", NEW_TREE]);
  const add = git.calls.find(([, args]) => args[1] === "add");
  assert.deepEqual(add.slice(1), [["worktree", "add", "--no-track", "-b", "fix/parser", NEW_TREE, "refs/remotes/origin/fix/parser"], WEB, ADD]);
  assert.deepEqual(git.state.config, TRACKS());
  assert.ok(git.calls.filter(([, args]) => !["fetch", "worktree"].includes(args[0]) || args[1] === "list").every(([, , , timeout]) => timeout === QUICK));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(Object.keys(store.get(OPENING)), [urlOf(7)]);
  assert.deepEqual(notes, []);
  draw(view);
});

test("a clone open in Herdr that the disk scan never found still counts, and its folder name names the worktree's repo folder", async () => {
  repos["/r/shop"].remotes = SHOP_REMOTE;
  const git = gitDouble({ trees: {}, remotes: { "/r/shop": SHOP_REMOTE } });
  found.mine = [mine(9, { url: "https://github.com/Acme/Shop/pull/9", headRefName: "fix" })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const id = away(9, "Acme/Shop");
  assert.ok(promisesWorktree(id));
  click(id);
  await settle();
  assert.deepEqual(opened, []);
  assert.ok(git.calls.some(([, args, cwd]) => args[0] === "fetch" && cwd === "/r/shop"));
  assert.deepEqual(commands.at(-1), ["space.new", { folder: "/Users/m/wt/shop/fix", machine: "" }]);
});

test("a branch already checked out in a clone's main checkout or one of its worktrees makes nothing and opens that checkout: its space when it has one, else a new space", async () => {
  const git = gitDouble({ trees: { [WEB]: [[WEB, "main"], ["/Users/m/wt/web/fix-parser-old", "fix/parser"]] } });
  await withClone();
  click(away(7));
  await settle();
  assert.deepEqual(git.verbs(), ["check-ref-format", "worktree list"]);
  assert.deepEqual(commands, [["space.new", { folder: "/Users/m/wt/web/fix-parser-old", machine: "" }]]);
  const COPY = "/Users/m/Developer/web-copy";
  const both = gitDouble({ trees: { [WEB]: [[WEB, "main"]], [COPY]: [[COPY, "fix/parser"]] }, remotes: { [WEB]: WEB_REMOTE, [COPY]: WEB_REMOTE } });
  commands.length = 0;
  found.mine = [fixParser()];
  cloneList = scanned([WEB, `${WEB}/.git`, WEB_REMOTE], [COPY, `${COPY}/.git`, WEB_REMOTE]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  click(away(7));
  await settle();
  assert.deepEqual(both.calls.map(([, args, cwd]) => [args.slice(0, 2).join(" "), cwd]), [["check-ref-format refs/heads/fix/parser", WEB], ["worktree list", WEB], ["worktree list", COPY]]);
  assert.ok(!both.verbs().some((v) => ["fetch", "worktree add"].includes(v)));
  assert.deepEqual(commands, [["space.new", { folder: COPY, machine: "" }]]);
});

test("an existing checkout of the branch with a space selects that space instead of making a new one", async () => {
  const git = gitDouble({ trees: { [WEB]: [[WEB, "main"], ["/wt/shop/feature", "fix/parser"]] } });
  await withClone();
  click(away(7));
  await settle();
  assert.ok(!git.verbs().includes("worktree add"));
  assert.deepEqual(commands, [["space.select", { id: "s2" }]]);
});

const LOCAL = "a".repeat(40), PUSHED = "b".repeat(40), TRACKING = "refs/remotes/origin/fix/parser";
const MOVES = ["update-ref", "merge", "reset", "branch"];
const forced = (git) => git.calls.some(([, args]) => args.some((a) => /^-f$|--force|^-B$|^-D$|reset/.test(a)));

async function clickLocal(state) {
  notes.length = 0;
  commands.length = 0;
  const git = gitDouble({ local: LOCAL, remote: PUSHED, config: TRACKS(), ...state });
  await withClone();
  click(away(7));
  await settle();
  return git;
}

test("an existing local branch gets its worktree before git fetches or moves anything, so git's own check for a branch in use runs first", async () => {
  const git = await clickLocal({ older: [[LOCAL, PUSHED]] });
  const verbs = git.verbs();
  assert.ok(verbs.indexOf("worktree add") < verbs.indexOf("fetch"));
  assert.deepEqual(git.calls.find(([, args]) => args[1] === "add")[1], ["worktree", "add", NEW_TREE, "fix/parser"]);
  assert.ok(!verbs.includes("update-ref"));
  assert.ok(!forced(git));
});

test("a branch that a rebase or bisect holds is refused by git: no ref moves, nothing is fetched, no space opens, and the message gives git's reason", async () => {
  for (const held of ["rebasing", "bisecting"]) {
    const why = `fatal: 'fix/parser' is already used by worktree at '${WEB}' (${held})`;
    const git = await clickLocal({ older: [[LOCAL, PUSHED]], config: TRACKS("origin", "refs/heads/main"), fail: (command, args) => args[0] === "worktree" && args[1] === "add" ? why : null });
    assert.ok(!git.verbs().some((v) => ["fetch", ...MOVES].includes(v)), held);
    assert.deepEqual(commands, [], held);
    assert.equal(notes.length, 1, held);
    assert.equal(notes[0].level, "error", held);
    assert.ok(notes[0].body.includes(why), held);
    assert.deepEqual(store.get(OPENING), {}, held);
  }
});

test("a local branch only behind the pushed one is fast-forwarded inside its new worktree to the pushed commit, with no notice", async () => {
  const git = await clickLocal({ older: [[LOCAL, PUSHED]] });
  const merges = git.calls.filter(([, args]) => args[0] === "merge");
  assert.deepEqual(merges.map(([, args, cwd]) => [args, cwd]), [[["merge", "--ff-only", PUSHED], NEW_TREE]]);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
});

test("a local branch with commits of its own and nothing new on GitHub keeps its commits, with no notice", async () => {
  const git = await clickLocal({ older: [[PUSHED, LOCAL]] });
  assert.ok(!git.verbs().some((v) => ["merge", "update-ref"].includes(v)));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
});

test("a local branch that has diverged from GitHub keeps its commits, opens, and a notice says GitHub has newer commits", async () => {
  const git = await clickLocal({ older: [] });
  assert.ok(!git.verbs().some((v) => ["merge", "update-ref"].includes(v)));
  assert.ok(!forced(git));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("fix/parser"));
});

test("a local branch already at the pushed commit is neither moved nor compared, with no notice", async () => {
  const git = await clickLocal({ local: PUSHED });
  assert.ok(!git.verbs().some((v) => ["merge-base", "merge", "update-ref"].includes(v)));
  assert.deepEqual(notes, []);
});

test("the new worktree's branch tracks the pull request's branch: one that tracked another branch is changed with a notice naming the old one, one that tracked nothing is set quietly, and one already right is left", async () => {
  const other = await clickLocal({ local: PUSHED, config: TRACKS("origin", "refs/heads/main") });
  assert.deepEqual(other.calls.filter(([, args]) => args[1] === "--get").map(([, args, cwd]) => [args, cwd]), [[["config", "--get", "branch.fix/parser.remote"], WEB], [["config", "--get", "branch.fix/parser.merge"], WEB]]);
  assert.deepEqual(configWrites(other), WRITES());
  assert.deepEqual(other.state.config, TRACKS());
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("origin/main"));
  const local_ = await clickLocal({ local: PUSHED, config: TRACKS(".", "refs/heads/main") });
  assert.deepEqual(configWrites(local_), WRITES());
  assert.ok(notes[0].body.includes("main") && !notes[0].body.includes("./main"));
  const none = await clickLocal({ local: PUSHED, config: {} });
  assert.deepEqual(configWrites(none), WRITES());
  assert.deepEqual(none.state.config, TRACKS());
  assert.deepEqual(notes, []);
  const right = await clickLocal({ local: PUSHED });
  assert.deepEqual(configWrites(right), []);
  assert.deepEqual(notes, []);
});

test("in a clone whose fetch refspecs do not cover the branch, such as a single-branch, shallow or bare clone, a new branch and an existing one both get a worktree that tracks the pull request's branch, set without --track", async () => {
  for (const [why, state] of [["new", { local: null }], ["behind", { older: [[LOCAL, PUSHED]] }], ["same", { local: PUSHED }]]) {
    const git = await clickLocal({ mapped: false, config: {}, ...state });
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], why);
    assert.deepEqual(notes, [], why);
    assert.deepEqual(git.state.config, TRACKS(), why);
    assert.ok(!git.calls.some(([, args]) => args.some((a) => a === "--track" || a.startsWith("--set-upstream-to"))), why);
    assert.equal(git.verbs().includes("merge"), why === "behind", why);
  }
});

test("when tracking cannot be set, the space still opens and a notice says the branch does not track the pull request's branch, with git's reason, and claims nothing about its commits", async () => {
  const fail = (command, args) => args[1] === "--replace-all" ? "error: could not lock config file" : null;
  for (const [why, state] of [["new", { local: null }], ["fast-forwarded", { older: [[LOCAL, PUSHED]] }]]) {
    const git = await clickLocal({ config: {}, fail, ...state });
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], why);
    assert.equal(notes.length, 1, why);
    assert.equal(notes[0].level, "warning", why);
    assert.ok(notes[0].body.includes("could not lock config file") && notes[0].body.includes("origin/fix/parser"), why);
    assert.ok(!/as it was|local commits/.test(notes[0].body), why);
    assert.equal(git.verbs().includes("merge"), why === "fast-forwarded", why);
  }
});

test("when a step after the worktree exists fails, the space still opens, the branch keeps its local commits, a notice gives git's reason, and tracking is still set once the fetch has answered", async () => {
  for (const [step, state, tracks] of [
    ["fetch", { fail: (command, args) => args[0] === "fetch" ? "fatal: fetch broke" : null }, false],
    ["merge-base", { fail: (command, args) => args[0] === "merge-base" ? "fatal: merge-base broke" : null }, true],
    ["merge", { older: [[LOCAL, PUSHED]], fail: (command, args) => args[0] === "merge" ? "fatal: merge broke" : null }, true],
    ["config read", { local: PUSHED, fail: (command, args) => args[1] === "--get" ? "fatal: config read broke" : null }, false],
    ["config write", { local: PUSHED, fail: (command, args) => args[1] === "--replace-all" ? "fatal: config write broke" : null }, true],
  ]) {
    const git = await clickLocal({ config: TRACKS("origin", "refs/heads/main"), ...state });
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], step);
    assert.equal(notes.length, 1, step);
    assert.equal(notes[0].level, "warning", step);
    assert.ok(notes[0].body.includes(`${step} broke`), step);
    assert.ok(!git.verbs().includes("update-ref"), step);
    assert.ok(!forced(git), step);
    if (step !== "merge") assert.ok(!git.verbs().includes("merge"), step);
    assert.equal(configWrites(git).length > 0, tracks, step);
  }
});

test("when git worktree add fails but the worktree exists, as after a failed post-checkout hook, the space opens and a notice gives the hook's failure", async () => {
  for (const local of [null, PUSHED]) {
    notes.length = 0;
    commands.length = 0;
    gitDouble({ local, config: TRACKS(), leaves: true, code: 1, fail: (command, args) => args[0] === "worktree" && args[1] === "add" ? "hook: npm install failed" : null });
    await withClone();
    click(away(7));
    await settle();
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], String(local));
    assert.equal(notes.length, 1, String(local));
    assert.equal(notes[0].level, "warning", String(local));
    assert.ok(notes[0].body.includes("npm install failed"), String(local));
  }
});

test("a bare repo's worktree folder is named as Herdr's own dialog names it: after the bare folder itself, after its project for a hidden .bare, and after the checkout otherwise", async () => {
  assert.equal(folderName("/h/Developer/web/.git"), "web");
  assert.equal(folderName("/h/Developer/web.git"), "web.git");
  assert.equal(folderName("/h/Developer/web/.bare"), "web");
  assert.equal(readClones(scanned(["/h/wt/web.git/main", "/h/Developer/web.git", WEB_REMOTE]))[0].name, "web.git");
  const open = { checkout: { repo: JSON.stringify([null, "/h/Developer/web.git"]), id: JSON.stringify([null, "/h/wt/web.git/main"]), name: "web", remotes: ["acme/web"] } };
  assert.deepEqual(clonesFor("acme/web", [open], []), [{ path: "/h/wt/web.git/main", name: "web.git" }]);
  const TREE = "/Users/m/wt/web.git/main";
  gitDouble({ trees: { [TREE]: [[TREE, "main"]] }, remotes: { [TREE]: WEB_REMOTE } });
  found.mine = [fixParser()];
  cloneList = scanned([TREE, "/Users/m/Developer/web.git", WEB_REMOTE]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  click(away(7));
  await settle();
  assert.deepEqual(commands.at(-1), ["space.new", { folder: "/Users/m/wt/web.git/fix-parser", machine: "" }]);
});

test("a second click, Enter or rail click while a worktree is being made starts nothing more, and the card, the rail tile and their spoken labels say it is opening", async () => {
  const git = gitDouble({ hold: (command, args) => args[0] === "worktree" && args[1] === "add" });
  const { view } = await withClone();
  const id = away(7);
  click(id);
  await settle();
  draw(view);
  assert.ok(globalThis.logs.has(`${id}-opening`) && !promisesWorktree(id));
  assert.ok(globalThis.labels.get(id).includes(OPENING_WORDS));
  click(id);
  for (let i = 0; i < 20 && !globalThis.tracked.includes(id); i++) press(view, "down");
  press(view, "enter");
  shownLayout = tree(RAIL);
  draw(view);
  const key = JSON.stringify([urlOf(7)]);
  assert.ok(globalThis.logs.has(`rail-pr-opening-${key}`));
  assert.ok(globalThis.labels.get(`rail-pr-${key}`).includes(OPENING_WORDS));
  click(`rail-pr-${key}`);
  await settle();
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  assert.equal(git.verbs().filter((v) => v === "fetch").length, 1);
  assert.deepEqual(commands, []);
  git.state.release();
  await settle();
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
});

test("when the fetch or the worktree fails, a message names the reason, no space opens, and the card can be tried again", async () => {
  let failing = "fetch";
  const git = gitDouble({ fail: (command, args) => args[0] === failing || (failing === "add" && args[1] === "add") ? `fatal: ${failing} went wrong` : null });
  const { view } = await withClone();
  click(away(7));
  await settle();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /fetch went wrong/);
  assert.deepEqual(commands, []);
  assert.deepEqual(store.get(OPENING), {});
  draw(view);
  assert.ok(promisesWorktree(away(7)));
  failing = "add";
  click(away(7));
  await settle();
  assert.equal(notes.length, 2);
  assert.match(notes[1].body, /add went wrong/);
  assert.deepEqual(commands, []);
  assert.equal(git.verbs().filter((v) => v === "fetch").length, 2);
  failing = null;
  click(away(7));
  await settle();
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
});

test("a plain folder at the worktree's place is not overwritten or opened: a message names it, no worktree is made, and the card can be tried again once it is gone", async () => {
  const git = gitDouble({ exists: true });
  const { view } = await withClone();
  click(away(7));
  await settle();
  assert.match(notes[0].body, /~\/wt\/web\/fix-parser already exists/);
  await failsThenOpens(view, git, () => { git.state.exists = false; });
});

const THEIRS = "/Users/m/Developer/Insight/wt/web/fix-parser";

async function existingAt(state, scan = null) {
  notes.length = 0;
  commands.length = 0;
  const git = gitDouble({ exists: true, local: "c".repeat(40), ...state });
  const mounted = await withClone([fixParser()], WEB_REMOTE, scan);
  click(away(7));
  await settle();
  return { git, ...mounted };
}

test("when the pull request's folder is already a worktree of the same clone, a click opens it as it is, also when git lists it at the path a symlink resolves to, and fetches, makes and writes nothing", async () => {
  for (const listed of [NEW_TREE, THEIRS]) {
    const { git: again } = await existingAt({ trees: { [WEB]: [[WEB, "main"], [listed, "trudata-rebuild"]] }, tops: { [NEW_TREE]: listed } });
    assert.deepEqual(commands, [["space.new", { folder: listed, machine: "" }]], listed);
    assert.equal(notes.length, 1, listed);
    assert.equal(notes[0].level, "warning", listed);
    assert.ok(notes[0].body.includes("trudata-rebuild"), listed);
    assert.ok(!made(again), again.verbs().join(" "));
    assert.ok(again.calls.every(([command, args]) => command === "test" || !["--add", "--unset-all", "--replace-all"].includes(args[1])), listed);
    assert.ok(store.get(OPENING)[urlOf(7)].opened > 0, listed);
  }
});

test("an existing worktree in the pull request's folder with no branch checked out opens with a notice that says so", async () => {
  const { git } = await existingAt({ trees: { [WEB]: [[WEB, "main"], [THEIRS, null]] }, tops: { [NEW_TREE]: THEIRS } });
  assert.deepEqual(commands, [["space.new", { folder: THEIRS, machine: "" }]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("0123"), notes[0].body);
  assert.ok(!made(git));
});

test("an existing worktree in someone else's fork's folder opens with no question, and with a notice when it holds a branch with the pull request's branch name that is not the pull request's", async () => {
  const folder = "/Users/m/wt/web/octo-fix-parser";
  const { git } = await clickFork({ locals: { "fix/parser": PUSHED }, config: TRACKS(), exists: true, trees: { [WEB]: [[WEB, "main"], [folder, "fix/parser"]] }, remotes: { [WEB]: FORK_REMOTE }, tops: { [folder]: folder } });
  assert.deepEqual(dialogs(), []);
  assert.deepEqual(questions(), []);
  assert.deepEqual(commands, [["space.new", { folder, machine: "" }]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("fix/parser"), notes[0].body);
  assert.ok(!made(git));
});

test("a worktree in the pull request's folder opens before the remote, branch list and letter-case checks, so one on a branch whose name differs only in letter case opens with one warning and no error", async () => {
  const { git } = await existingAt({ trees: { [WEB]: [[WEB, "main"], [NEW_TREE, "Fix/Parser"]] }, tops: { [NEW_TREE]: NEW_TREE }, locals: { "Fix/Parser": PUSHED }, remotes: { [WEB]: "" } });
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("Fix/Parser"), notes[0].body);
  assert.ok(!git.verbs().includes("for-each-ref"));
  assert.ok(!made(git));
});

test("the folder's git common folder decides whether it is the clone's worktree, with symlinks resolved on both sides", async () => {
  const LINKED = "/Users/m/links/web/.git";
  const { git } = await existingAt({ trees: { [WEB]: [[WEB, "main"], [NEW_TREE, "other"]] }, tops: { [NEW_TREE]: NEW_TREE }, commons: { [NEW_TREE]: LINKED }, physical: { [LINKED]: `${WEB}/.git` } });
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.equal(notes[0].level, "warning");
  assert.ok(git.calls.some(([command, , cwd]) => command === "pwd" && cwd === LINKED));
  assert.ok(git.calls.some(([command, , cwd]) => command === "pwd" && cwd === `${WEB}/.git`));
});

test("a worktree elsewhere on disk that holds the pull request's branch wins over a worktree in the folder with its name", async () => {
  const ELSEWHERE = "/Users/m/elsewhere/fix-parser";
  const { git } = await existingAt({ trees: { [WEB]: [[WEB, "main"], [ELSEWHERE, "fix/parser"], [NEW_TREE, "trudata-rebuild"]] }, tops: { [NEW_TREE]: NEW_TREE } });
  assert.deepEqual(commands, [["space.new", { folder: ELSEWHERE, machine: "" }]]);
  assert.deepEqual(notes, []);
  assert.ok(!git.verbs().includes("test"));
});

test("a plain folder, a folder inside another worktree, a worktree of another clone, a folder the clone lists that belongs to another clone, or a folder where git fails to start ends the click with an error that names the folder, and nothing is made", async () => {
  const OTHER = "/Users/m/Developer/web-two";
  const both = scanned([WEB, `${WEB}/.git`, WEB_REMOTE], [OTHER, `${OTHER}/.git`, WEB_REMOTE]);
  for (const [state, scan] of [
    [{}],
    [{ trees: { [WEB]: [[WEB, "main"], ["/Users/m/wt/web", "other"]] }, tops: { [NEW_TREE]: "/Users/m/wt/web" }, prefixes: { [NEW_TREE]: "fix-parser/" } }],
    [{ trees: { [WEB]: [[WEB, "main"]], [OTHER]: [[OTHER, "main"], [NEW_TREE, "trudata-rebuild"]] }, remotes: { [WEB]: WEB_REMOTE, [OTHER]: WEB_REMOTE }, tops: { [NEW_TREE]: NEW_TREE }, commons: { [OTHER]: `${OTHER}/.git`, [NEW_TREE]: `${OTHER}/.git` } }, both],
    [{ trees: { [WEB]: [[WEB, "main"], [NEW_TREE, "trudata-rebuild"]] }, tops: { [NEW_TREE]: NEW_TREE }, commons: { [NEW_TREE]: `${OTHER}/.git` } }],
    [{ trees: { [WEB]: [[WEB, "main"], [NEW_TREE, "trudata-rebuild"]] }, tops: { [NEW_TREE]: NEW_TREE }, crash: (command, args, options) => command === "git" && options?.cwd === NEW_TREE }],
  ]) {
    const { git } = await existingAt(state, scan);
    const why = JSON.stringify(state);
    if (scan) assert.ok(git.calls.some(([, args, cwd]) => args[0] === "worktree" && cwd === OTHER), why);
    assert.equal(notes.length, 1, why);
    assert.equal(notes[0].level, "error", why);
    assert.ok(notes[0].body.includes("~/wt/web/fix-parser"), why);
    assert.deepEqual(commands, [], why);
    assert.ok(!made(git), why);
    assert.deepEqual(store.get(OPENING), {}, why);
  }
});

test("a branch name that could act as an option, or that git refuses, reaches no fetch and no worktree, says why, and leaves the card free to be tried again", async () => {
  for (const [branch, refuses] of [["--upload-pack=touch /tmp/x", false], ["-b", false], ["fix..parser", true], ["fix parser", false]]) {
    notes.length = 0;
    const git = gitDouble({ fail: (command, args) => refuses && args[0] === "check-ref-format" ? "" : null });
    const { view } = await withClone([fixParser({ headRefName: branch })]);
    click(away(7));
    await settle();
    assert.ok(!git.verbs().some((v) => ["fetch", "worktree add", "worktree list"].includes(v)), branch);
    assert.equal(notes.length, 1, branch);
    assert.deepEqual(commands, [], branch);
    assert.deepEqual(store.get(OPENING), {}, branch);
    draw(view);
    assert.ok(promisesWorktree(away(7)), branch);
    click(away(7));
    await settle();
    assert.equal(notes.length, 2, branch);
    assert.equal(git.verbs().filter((v) => v === "check-ref-format").length, refuses ? 2 : 0, branch);
  }
});

test("a pull request whose repo has no clone, from a fork or not, still opens in the browser and says so", async () => {
  const git = gitDouble();
  await withClone([mine(8, { url: urlOf(8, "acme/api"), headRefName: "fix/parser" }), mine(9, { url: urlOf(9, "acme/api"), headRefName: "fix/parser", isCrossRepository: true })]);
  for (const id of [away(8, "acme/api"), away(9, "acme/api")]) {
    assert.ok(globalThis.logs.has(`${id}-away`) && !promisesWorktree(id), id);
    assert.ok(globalThis.labels.get(id).includes(AWAY) && !globalThis.labels.get(id).includes(WORKTREE), id);
    click(id);
  }
  await settle();
  assert.deepEqual(opened, [urlOf(8, "acme/api"), urlOf(9, "acme/api")]);
  assert.deepEqual(git.calls, []);
  assert.deepEqual(commands, []);
});

const FORK_URL = "git@github.com:octo/Web.git";
const OCTO_TREE = "/Users/m/wt/web/octo-fix-parser";
const FORK_REMOTE = `${WEB_REMOTE}fork\tgit@github.com:octo/web.git (fetch)\nfork\tgit@github.com:octo/web.git (push)\n`;
const OWN_REMOTE = "origin\tgit@github.com:octo/web.git (fetch)\norigin\tgit@github.com:octo/web.git (push)\nupstream\tgit@github.com:Acme/Web.git (fetch)\nupstream\tgit@github.com:Acme/Web.git (push)\n";
const forkPull = (extra = {}) => fixParser({ isCrossRepository: true, headRepository: { nameWithOwner: "octo/Web" }, ...extra });
const linksText = (entries) => Object.entries(entries).map(([key, value]) => `${key}\n${value}\0`).join("");
const TRACK = (name = "fix/parser", remote = FORK_URL, merge = "refs/heads/fix/parser") => ({ [`branch.${name}.remote`]: remote, [`branch.${name}.merge`]: merge });
const TRACK_WRITES = (name = "fix/parser", remote = FORK_URL) => [["config", "--replace-all", `branch.${name}.remote`, remote], ["config", "--replace-all", `branch.${name}.merge`, "refs/heads/fix/parser"]];
const callOf = (git, verb, second) => git.calls.find(([, args]) => args[0] === verb && (second === undefined || args[1] === second));
const pushes = (note) => / git push (\S+) HEAD:refs\/heads\/fix\/parser$/m.exec(note.body)?.[1] ?? null;
const touches = (git, pattern) => git.calls.some(([, args]) => args.some((a) => pattern.test(a)));

const questions = () => Object.entries(store.get(OPENING) ?? {}).filter(([, saved]) => typeof saved.asking === "string");

async function replyTo(list, button) {
  const [[url, saved]] = questions(), shown = shownProps;
  const dialog = await mount("ask", { url, overlay: saved.asking });
  draw(dialog.view);
  const at = commands.length;
  click(button);
  const sent = commands.splice(at);
  shownProps = shown;
  list.view.start(list.cx);
  await settle();
  return { dialog, sent };
}

const READS = ["check-ref-format", "worktree list", "config", "remote", "for-each-ref", "rev-parse"];
const onlyReads = (calls) => calls.every(([command, args]) => command === "test" || command === "git" && READS.includes(args[0] === "worktree" ? `worktree ${args[1]}` : args[0]) && args[1] !== "--replace-all");

async function activate(list, id = away(7), git = null) {
  const from = git?.calls.length ?? 0;
  draw(list.view);
  click(id);
  await settle();
  if (!questions().length) return;
  if (git) {
    assert.ok(onlyReads(git.calls.slice(from)), git.verbs().slice(from).join(" "));
    git.calls.length = from;
  }
  const { sent } = await replyTo(list, "glass-sidebar-ask-open");
  assert.deepEqual(sent, [["glass-sidebar.open", undefined]]);
}

async function clickFork(state, pull = forkPull(), scan = WEB_REMOTE) {
  notes.length = 0;
  commands.length = 0;
  opened.length = 0;
  const git = gitDouble({ remote: PUSHED, locals: {}, ...state });
  const mounted = await withClone([pull], scan);
  await activate(mounted, away(7), git);
  return { git, ...mounted };
}

test("a local branch is a fork pull request's branch when it tracks that branch in the repo that holds it, through a remote named by the address git resolves or through a plain address, or when it tracks nothing and the clone has a remote for that repo", () => {
  const remotes = remoteRepos("origin\tgit@github.com:Acme/Web.git (fetch)\nfork\tgit@github.com:octo/web.git (fetch)\nfork\tgit@github.com:octo/web.git (push)\n");
  assert.deepEqual(Object.fromEntries(remotes), { origin: "acme/web", fork: "octo/web" });
  const pr = { head: "octo/Web", branch: "fix/parser" };
  const is = (text, local = "fix/parser", held = ["acme/web"]) => {
    const links = readLinks(text, remotes);
    return pullBranch(pr, local, links.has(local) ? links.get(local) : null, held);
  };
  assert.equal(is(linksText({ "remote.fork.url": "mb:web.git", ...TRACK("fix/parser", "fork") })), true);
  assert.equal(is(linksText(TRACK("octo/fix/parser", "https://github.com/octo/web.git")), "octo/fix/parser"), true);
  assert.equal(is(linksText(TRACK("mine", "fork")), "mine"), true);
  assert.equal(is("", "fix/parser", ["acme/web", "octo/web"]), true);
  for (const [why, text, local = "fix/parser", held = ["acme/web", "octo/web"]] of [
    ["tracks nothing with no remote for the fork", "", "fix/parser", ["acme/web"]],
    ["tracks nothing under another name", "", "octo/fix/parser"],
    ["tracks the branch in the base repo", linksText(TRACK("fix/parser", "origin"))],
    ["tracks another branch of the fork", linksText(TRACK("fix/parser", "fork", "refs/heads/main"))],
    ["tracks a pull request's head", linksText(TRACK("fix/parser", "fork", "refs/pull/7/head"))],
    ["tracks a local branch", linksText(TRACK("fix/parser", "."))],
    ["tracks a remote git does not list", linksText(TRACK("fix/parser", "gone"))],
    ["tracks a folder", linksText(TRACK("fix/parser", "/srv/web"))],
    ["sets only merge", linksText({ "branch.fix/parser.merge": "refs/heads/fix/parser" })],
    ["sets two remotes", `${linksText(TRACK("fix/parser", "fork"))}branch.fix/parser.remote\norigin\0`],
    ["sets two merges", `${linksText(TRACK("fix/parser", "fork"))}branch.fix/parser.merge\nrefs/heads/other\0`],
  ]) assert.equal(is(text, local, held), false, why);
  assert.equal(pullBranch(pr, "fix/parser", undefined, ["acme/web", "octo/web"]), false);
  assert.equal(pullBranch({ head: null, branch: "fix/parser" }, "fix/parser", null, ["acme/web"]), false);
});

test("the address of the repo that holds a fork's branch is the base repo's address with the owner and name swapped, and only a plain owner and name are put in", () => {
  assert.equal(addressOf("git@github.com:Acme/Web.git", "octo/Web"), FORK_URL);
  assert.equal(addressOf("https://github.com/acme/web", "octo/web"), "https://github.com/octo/web.git");
  assert.equal(addressOf("ssh://git@ghe.example.com/scm/acme/web.git", "octo/web"), "ssh://git@ghe.example.com/scm/octo/web.git");
  for (const [url, repo] of [["/srv/web", "octo/web"], ["", "octo/web"], ["git@github.com:Acme/Web.git", "-x/web"], ["git@github.com:Acme/Web.git", "octo/.."], ["git@github.com:Acme/Web.git", "octo/web --upload-pack=x"], ["git@github.com:Acme/Web.git", "a/b/c"]]) {
    assert.equal(addressOf(url, repo), null, `${url} ${repo}`);
  }
  assert.deepEqual(readSearch(answer({ mine: { issueCount: 3, nodes: [forkPull(), forkPull({ number: 8, url: urlOf(8), headRepository: { nameWithOwner: "x/y z" } }), forkPull({ number: 9, url: urlOf(9), headRepository: null })] } })).mine.map((pr) => pr.head ?? null), ["octo/Web", null, null]);
  assert.deepEqual(searchOf({ mine: [{ number: 7, draft: false, title: "x", reviewers: [], url: urlOf(7), fork: true, head: "../evil" }] }).mine[0].head, undefined);
});

test("a click on a fork's card whose clone has no remote for the fork fetches the author's branch from the fork's address with no destination, writes its tracking first, makes the branch under its own name at the fetched commit, adds its worktree and opens one new space there", async () => {
  const { git, view } = await clickFork({});
  assert.deepEqual(opened, []);
  assert.deepEqual(git.verbs(), ["check-ref-format", "check-ref-format", "worktree list", "config", "remote", "for-each-ref", "rev-parse", "rev-parse", "test", "fetch", "rev-parse", "config", "config", "config", "config", "branch", "worktree add"]);
  assert.deepEqual(callOf(git, "check-ref-format")[1], ["check-ref-format", "refs/heads/fix/parser"]);
  assert.deepEqual(callOf(git, "fetch").slice(1), [["fetch", "--porcelain", "--no-tags", FORK_URL, "refs/heads/fix/parser"], WEB, FETCH]);
  assert.deepEqual(configWrites(git), TRACK_WRITES());
  assert.deepEqual(callOf(git, "branch")[1], ["branch", "--no-track", "fix/parser", PUSHED]);
  assert.deepEqual(callOf(git, "worktree", "add").slice(1), [["worktree", "add", NEW_TREE, "fix/parser"], WEB, ADD]);
  assert.deepEqual(git.state.config, TRACK());
  assert.ok(!touches(git, /refs\/pull|refs\/remotes|pr-7/));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
  draw(view);
  assert.ok(globalThis.logs.has(`${away(7)}-opening`));
});

test("a fork whose repo is gone, or whose head repo GitHub does not name, opens in the browser and runs no git", async () => {
  for (const headRepository of [null, { nameWithOwner: "" }]) {
    const git = gitDouble();
    opened.length = 0;
    await withClone([forkPull({ headRepository })]);
    assert.ok(globalThis.logs.has(`${away(7)}-away`) && !promisesWorktree(away(7)), String(headRepository));
    click(away(7));
    await settle();
    assert.deepEqual(opened, [urlOf(7)]);
    assert.deepEqual(git.calls, []);
  }
});

test("when the clone has a remote for the fork, the click fetches from that remote and the new branch tracks it there, and a clone of the fork alone counts", async () => {
  const { git } = await clickFork({ remotes: { [WEB]: FORK_REMOTE } });
  assert.deepEqual(callOf(git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", "fork", "refs/heads/fix/parser"]);
  assert.deepEqual(configWrites(git), TRACK_WRITES("fix/parser", "fork"));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  const only = "origin\tgit@github.com:octo/web.git (fetch)\norigin\tgit@github.com:octo/web.git (push)\n";
  const alone = await clickFork({ remotes: { [WEB]: only } }, forkPull(), only);
  assert.deepEqual(callOf(alone.git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", "origin", "refs/heads/fix/parser"]);
  assert.deepEqual(configWrites(alone.git), TRACK_WRITES("fix/parser", "origin"));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(clonesFor(["acme/web", "octo/Web"], [], [{ path: "/h/web", common: "/h/web/.git", name: "web", remotes: [{ name: "origin", repo: "octo/web" }] }]), [{ path: "/h/web", name: "web" }]);
});

test("your own pull request from your fork opens the branch you work on as it is: a branch that tracks it, or tracks nothing beside a remote for the fork, gets its worktree, is fast-forwarded only when behind, keeps its own commits with a notice, and a checkout already on it opens", async () => {
  found.me = "octo";
  const own = (state) => clickFork({ remotes: { [WEB]: OWN_REMOTE }, ...state }, forkPull(), OWN_REMOTE);
  const behind = await own({ locals: { "fix/parser": LOCAL }, older: [[LOCAL, PUSHED]], config: TRACK("fix/parser", "origin") });
  const verbs = behind.git.verbs();
  assert.ok(verbs.indexOf("worktree add") < verbs.indexOf("fetch"));
  assert.deepEqual(callOf(behind.git, "worktree", "add")[1], ["worktree", "add", NEW_TREE, "fix/parser"]);
  assert.deepEqual(callOf(behind.git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", "origin", "refs/heads/fix/parser"]);
  assert.deepEqual(behind.git.calls.filter(([, args]) => args[0] === "merge").map(([, args, cwd]) => [args, cwd]), [[["merge", "--ff-only", PUSHED], NEW_TREE]]);
  assert.ok(!verbs.includes("branch"));
  assert.deepEqual(configWrites(behind.git), []);
  assert.deepEqual(notes, []);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  const diverged = await own({ locals: { "fix/parser": LOCAL }, config: TRACK("fix/parser", "origin") });
  assert.ok(!diverged.git.verbs().some((v) => ["merge", "update-ref", "branch"].includes(v)));
  assert.ok(!forced(diverged.git));
  assert.deepEqual(configWrites(diverged.git), []);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "warning");
  assert.ok(notes[0].body.includes("fix/parser"));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  const untracked = await own({ locals: { "fix/parser": PUSHED } });
  assert.deepEqual(callOf(untracked.git, "worktree", "add")[1], ["worktree", "add", NEW_TREE, "fix/parser"]);
  assert.deepEqual(configWrites(untracked.git), TRACK_WRITES("fix/parser", "origin"));
  assert.deepEqual(notes, []);
  const there = await own({ locals: { "fix/parser": PUSHED }, config: TRACK("fix/parser", "origin"), trees: { [WEB]: [[WEB, "fix/parser"]] } });
  assert.deepEqual(there.git.verbs(), ["check-ref-format", "check-ref-format", "worktree list", "config", "remote"]);
  assert.deepEqual(commands, [["space.new", { folder: WEB, machine: "" }]]);
});

test("a local branch of the same name that is not the pull request's stays untouched, with its settings and remote-tracking branch, the new branch carries the author's name in front, and a branch under that name that is the pull request's is used, also once the other branch is gone", async () => {
  for (const [why, state] of [
    ["tracks the base repo", { config: TRACK("fix/parser", "origin") }],
    ["tracks nothing with no remote for the fork", { config: {} }],
    ["tracks the base repo beside a remote for the fork", { config: TRACK("fix/parser", "origin"), remotes: { [WEB]: FORK_REMOTE } }],
  ]) {
    const before = { ...state.config };
    const { git } = await clickFork({ locals: { "fix/parser": LOCAL }, ...state });
    const source = state.remotes ? "fork" : FORK_URL;
    assert.deepEqual(git.calls.filter(([, args]) => args[0] === "check-ref-format").map(([, args]) => args[1]), ["refs/heads/fix/parser", "refs/heads/octo/fix/parser"], why);
    assert.deepEqual(callOf(git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", source, "refs/heads/fix/parser"], why);
    assert.deepEqual(configWrites(git), TRACK_WRITES("octo/fix/parser", source), why);
    assert.deepEqual(callOf(git, "branch")[1], ["branch", "--no-track", "octo/fix/parser", PUSHED], why);
    assert.deepEqual(callOf(git, "worktree", "add")[1], ["worktree", "add", OCTO_TREE, "octo/fix/parser"], why);
    assert.deepEqual(Object.fromEntries(Object.entries(git.state.config).filter(([key]) => key.startsWith("branch.fix/parser."))), before, why);
    assert.equal(git.state.locals["fix/parser"], LOCAL, why);
    assert.ok(!touches(git, /refs\/remotes|:refs|^\+/), why);
    assert.ok(!git.verbs().some((v) => ["merge", "update-ref"].includes(v)) && !forced(git), why);
    assert.deepEqual(commands, [["space.new", { folder: OCTO_TREE, machine: "" }]], why);
    assert.deepEqual(notes.map(pushes), [source], why);
  }
  const prefixed = await clickFork({ locals: { "fix/parser": LOCAL, "octo/fix/parser": PUSHED }, config: { ...TRACK("fix/parser", "origin"), ...TRACK("octo/fix/parser") } });
  assert.deepEqual(callOf(prefixed.git, "worktree", "add")[1], ["worktree", "add", OCTO_TREE, "octo/fix/parser"]);
  assert.ok(!prefixed.git.verbs().includes("branch"));
  assert.deepEqual(configWrites(prefixed.git), []);
  assert.deepEqual(notes.map(pushes), [FORK_URL]);
  assert.deepEqual(commands, [["space.new", { folder: OCTO_TREE, machine: "" }]]);
  const alone = await clickFork({ locals: { "octo/fix/parser": PUSHED }, config: TRACK("octo/fix/parser") });
  assert.deepEqual(callOf(alone.git, "worktree", "add")[1], ["worktree", "add", OCTO_TREE, "octo/fix/parser"]);
  assert.ok(!alone.git.verbs().includes("branch"));
  assert.deepEqual(commands, [["space.new", { folder: OCTO_TREE, machine: "" }]]);
  const stranger = await clickFork({ locals: { "octo/fix/parser": LOCAL }, config: TRACK("octo/fix/parser", "origin") });
  assert.deepEqual(callOf(stranger.git, "branch")[1], ["branch", "--no-track", "fix/parser", PUSHED]);
  assert.equal(stranger.git.state.locals["octo/fix/parser"], LOCAL);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
  const config = { ...TRACK("fix/parser", "origin"), ...TRACK("octo/fix/parser", "origin", "refs/heads/main") };
  const both = await clickFork({ locals: { "fix/parser": LOCAL, "octo/fix/parser": LOCAL }, config: { ...config } });
  assert.ok(!both.git.verbs().some((v) => ["fetch", "worktree add", "merge", "update-ref", "branch"].includes(v)));
  assert.deepEqual(configWrites(both.git), []);
  assert.deepEqual(both.git.state.config, config);
  assert.deepEqual(commands, []);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.ok(notes[0].body.includes("octo/fix/parser"));
  assert.deepEqual(store.get(OPENING), {});
  draw(both.view);
  assert.ok(promisesWorktree(away(7)));
});

test("a worktree on a branch of the same name that is not the pull request's is not opened for it, and one on the pull request's branch under any name is", async () => {
  const other = await clickFork({ locals: { "fix/parser": LOCAL }, config: TRACK("fix/parser", "origin"), trees: { [WEB]: [[WEB, "main"], ["/Users/m/elsewhere/fix-parser", "fix/parser"]] } });
  assert.deepEqual(commands, [["space.new", { folder: OCTO_TREE, machine: "" }]]);
  assert.ok(!other.git.calls.some(([, args, cwd]) => cwd === "/Users/m/elsewhere/fix-parser"));
  await clickFork({ locals: { mine: PUSHED }, config: TRACK("mine"), trees: { [WEB]: [[WEB, "main"], ["/Users/m/elsewhere/mine", "mine"]] } });
  assert.deepEqual(commands, [["space.new", { folder: "/Users/m/elsewhere/mine", machine: "" }]]);
});

test("when a fork's branch was made but its worktree was not, the next click finds the branch by its tracking, adds its worktree and opens it, under its own name and under the author's name", async () => {
  for (const [locals, config, name, folder] of [[{}, {}, "fix/parser", NEW_TREE], [{ "fix/parser": LOCAL }, TRACK("fix/parser", "origin"), "octo/fix/parser", OCTO_TREE]]) {
    let failing = true;
    const forked = await clickFork({ locals: { ...locals }, config: { ...config }, fail: (command, args) => failing && args[0] === "worktree" && args[1] === "add" ? "fatal: could not create directory" : null }), { git } = forked;
    assert.equal(git.state.locals[name], PUSHED, name);
    assert.deepEqual(commands, [], name);
    assert.equal(notes.length, 1, name);
    assert.equal(notes[0].level, "error", name);
    assert.deepEqual(store.get(OPENING), {}, name);
    failing = false;
    notes.length = 0;
    git.calls.length = 0;
    await activate(forked, away(7), git);
    assert.ok(!git.verbs().includes("branch"), name);
    assert.deepEqual(callOf(git, "worktree", "add")[1], ["worktree", "add", folder, name], name);
    assert.deepEqual(configWrites(git), [], name);
    assert.deepEqual(notes.map(pushes), name === "fix/parser" ? [] : [FORK_URL], name);
    assert.deepEqual(commands, [["space.new", { folder, machine: "" }]], name);
  }
});

test("when git cannot write a new fork branch's tracking, no branch or worktree is made, the message gives git's reason, and the card can be tried again", async () => {
  const forked = await clickFork({ fail: (command, args) => args[1] === "--replace-all" ? "error: could not lock config file" : null }), { git } = forked;
  assert.ok(!git.verbs().some((v) => ["branch", "worktree add"].includes(v)));
  assert.deepEqual(git.state.locals, {});
  assert.equal(notes.length, 1);
  assert.ok(notes[0].body.includes("could not lock config file"));
  assert.deepEqual(store.get(OPENING), {});
  git.state.fail = null;
  await activate(forked, away(7), git);
  assert.equal(commands.length, 1);
});

test("when git cannot read which branches track what, a click on a fork's card ends in a message with git's reason, makes and changes nothing, and can be tried again", async () => {
  for (const trees of [{ [WEB]: [[WEB, "main"]] }, { [WEB]: [[WEB, "main"], ["/Users/m/elsewhere/fix-parser", "fix/parser"]] }]) {
    const forked = await clickFork({ locals: { "fix/parser": LOCAL }, config: TRACK(), trees, fail: (command, args) => args.includes("--get-regexp") ? "fatal: bad config line 3" : null }), { git } = forked;
    const label = String(trees[WEB].length);
    assert.ok(!git.verbs().some((v) => ["fetch", "worktree add", "merge", "branch"].includes(v)), label);
    assert.deepEqual(configWrites(git), [], label);
    assert.deepEqual(commands, [], label);
    assert.equal(notes.length, 1, label);
    assert.equal(notes[0].level, "error", label);
    assert.ok(notes[0].body.includes("bad config line 3"), label);
    git.state.fail = null;
    await activate(forked, away(7), git);
    assert.equal(commands.length, 1, label);
  }
});

test("while git cannot read which branches track what, a fork's worktree is not its card, and the read is asked again after a minute", async () => {
  const SHOP_FORK = "/wt/shop/octo-main", links = linksText({ "branch.octo/main.remote": "git@github.com:octo/shop.git", "branch.octo/main.merge": "refs/heads/main" });
  for (const at of ["/r/shop", "/wt/shop/feature"]) Object.assign(repos[at], { remotes: SHOP_REMOTE, links });
  repos[SHOP_FORK] = { top: SHOP_FORK, dir: "/r/shop/.git/worktrees/octo-main", common: "/r/shop/.git", head: "refs/heads/octo/main", links };
  found.mine = [mine(33, { url: "https://github.com/acme/shop/pull/33", headRefName: "main", isCrossRepository: true, headRepository: { nameWithOwner: "octo/shop" } })];
  let broken = true;
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (!broken || !args?.includes("--get-regexp")) return real(command, args, options);
    looks.push([command, args, options]);
    return { code: 128, stdout: "", stderr: "fatal: bad config line 3" };
  };
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const card = `card-${headKey(SHOP, "octo/main")}`, reads = () => looks.filter(([, args]) => args.includes("--get-regexp")).length;
  assert.ok(!globalThis.ids.includes(card));
  assert.equal(sectionOf(`card-${JSON.stringify(["https://github.com/acme/shop/pull/33"])}`), "away");
  const failed = reads();
  broken = false;
  Date.now = () => NOW + RETRY - 1;
  await tick();
  assert.equal(reads(), failed);
  Date.now = () => NOW + RETRY;
  await tick();
  await tick();
  assert.ok(reads() > failed);
  draw(view);
  assert.equal(sectionOf(card), "section-idle");
});

test("a fork's card that opens a worktree shows no browser mark and promises a worktree, shows it is opening while the work runs and after, ignores repeated clicks, and after a failed fetch names git's reason and can be tried again", async () => {
  let failing = true;
  const git = gitDouble({ remote: PUSHED, locals: {}, fail: (command, args) => failing && args[0] === "fetch" ? "fatal: couldn't find remote ref refs/heads/fix/parser" : null });
  const list = await withClone([forkPull()]), { view } = list;
  const id = away(7), key = JSON.stringify([urlOf(7)]);
  assert.ok(!globalThis.logs.has(`${id}-away`));
  assert.ok(globalThis.labels.get(id).includes(WORKTREE) && !globalThis.labels.get(id).includes(AWAY));
  await activate(list, id, git);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /refs\/heads\/fix\/parser/);
  assert.deepEqual(commands, []);
  assert.deepEqual(configWrites(git), []);
  assert.deepEqual(git.state.locals, {});
  assert.deepEqual(store.get(OPENING), {});
  failing = false;
  git.state.hold = (command, args) => args[0] === "worktree" && args[1] === "add";
  await activate(list, id, git);
  draw(view);
  assert.ok(globalThis.logs.has(`${id}-opening`));
  assert.ok(globalThis.labels.get(id).includes(OPENING_WORDS));
  click(id);
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.logs.has(`rail-pr-opening-${key}`));
  click(`rail-pr-${key}`);
  await settle();
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  git.state.release();
  await settle();
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  draw(view);
  assert.ok(globalThis.logs.has(`rail-pr-opening-${key}`));
  click(`rail-pr-${key}`);
  await settle();
  assert.equal(commands.length, 1);
});

test("once a pane in the new worktree is on the pull request's branch, the fork's card is local and leaves On GitHub only, and a pane on a branch of that name that is not the pull request's does not make it local", async () => {
  for (const [linked, links] of [[true, linksText(TRACK())], [false, ""], [false, linksText(TRACK("fix/parser", "origin"))]]) {
    const { view, tick } = await clickFork({});
    repos[NEW_TREE] = { top: NEW_TREE, dir: `${WEB}/.git/worktrees/fix-parser`, common: `${WEB}/.git`, head: "refs/heads/fix/parser", remotes: WEB_REMOTE, links };
    liveSpaces.push({ id: "s9", name: "fix-parser", active: false, machine: null, folder: NEW_TREE, tabs: [{ id: "n1", active: true }] });
    livePanes.push(pane("p9", "n1", { cwd: NEW_TREE, branch: "fix/parser" }));
    await tick();
    await tick();
    draw(view);
    const local = "card-space:s9";
    assert.equal(globalThis.ids.includes(local), linked, links);
    assert.equal(globalThis.ids.includes(away(7)), !linked, links);
    if (linked) {
      assert.notEqual(sectionOf(local), "away");
      assert.deepEqual(store.get(OPENING), {});
      assert.ok(globalThis.labels.get(local).includes("fix/parser"));
    }
    liveSpaces.pop();
    livePanes.pop();
    delete repos[NEW_TREE];
  }
});

test("a fork's worktree with no pane, in a repo open in Herdr, is the pull request's local card after a restart only while its branch is the pull request's, a remote stored under an address alias included, and a click opens a new space there", async () => {
  const SHOP_FORK = "/wt/shop/octo-main", FORKED = `${SHOP_REMOTE}fork\tgit@github.com:octo/shop.git (fetch)\n`;
  const MAIN_TRACKS = { "branch.main.remote": "origin", "branch.main.merge": "refs/heads/main" };
  const octo = (remote, merge = "refs/heads/main") => linksText({ ...MAIN_TRACKS, "branch.octo/main.remote": remote, "branch.octo/main.merge": merge });
  for (const [linked, links, remotes] of [
    [true, octo("git@github.com:octo/shop.git"), SHOP_REMOTE],
    [true, linksText({ "remote.fork.url": "mb:shop.git" }) + octo("fork"), FORKED],
    [false, octo("origin"), SHOP_REMOTE],
    [false, octo("git@github.com:octo/shop.git", "refs/heads/other"), SHOP_REMOTE],
    [false, linksText(MAIN_TRACKS), FORKED],
  ]) {
    for (const at of ["/r/shop", "/wt/shop/feature"]) Object.assign(repos[at], { remotes, links });
    repos[SHOP_FORK] = { top: SHOP_FORK, dir: "/r/shop/.git/worktrees/octo-main", common: "/r/shop/.git", head: "refs/heads/octo/main", remotes, links };
    found.mine = [mine(33, { url: "https://github.com/acme/shop/pull/33", headRefName: "main", isCrossRepository: true, headRepository: { nameWithOwner: "octo/Shop" } })];
    commands = [];
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    const card = `card-${headKey(SHOP, "octo/main")}`, label = String(links);
    assert.equal(globalThis.ids.includes(card), linked, label);
    assert.equal(sectionOf(`card-${JSON.stringify(["https://github.com/acme/shop/pull/33"])}`) === "away", !linked, label);
    if (linked) {
      assert.equal(sectionOf(card), "section-idle");
      click(card);
      assert.deepEqual(commands, [["space.new", { folder: SHOP_FORK, machine: "" }]]);
    }
  }
});

const SHOP_FIX = () => mine(33, { url: "https://github.com/acme/shop/pull/33", headRefName: "fix", isCrossRepository: true, headRepository: { nameWithOwner: "octo/Shop" } });
const SHOP_PULL = `card-${JSON.stringify(["https://github.com/acme/shop/pull/33"])}`;
const onBranch = (branch) => {
  for (const p of livePanes) if (p.cwd === "/r/shop") p.branch = branch;
  repos["/r/shop"].head = `refs/heads/${branch}`;
};

test("a clone of the fork alone, open in Herdr on the pull request's branch, shows the fork's pull request as its local card", async () => {
  const ONLY = "origin\tgit@github.com:octo/shop.git (fetch)\norigin\tgit@github.com:octo/shop.git (push)\n";
  Object.assign(repos["/r/shop"], { remotes: ONLY, links: linksText(TRACK("fix", "origin", "refs/heads/fix")) });
  onBranch("fix");
  found.mine = [SHOP_FIX()];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const card = "card-space:s1";
  assert.ok(globalThis.ids.includes(card));
  assert.ok(!globalThis.ids.includes(SHOP_PULL));
  assert.notEqual(sectionOf(card), "away");
});

test("checking out a fork's pull request branch in an open pane makes its card local without a restart, with one more git read for that place and none after", async () => {
  repos["/r/shop"].remotes = SHOP_REMOTE;
  found.mine = [SHOP_FIX()];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.equal(sectionOf(SHOP_PULL), "away");
  assert.equal(askedAt("/r/shop"), 1);
  onBranch("fix");
  repos["/r/shop"].links = linksText(TRACK("fix", "git@github.com:octo/shop.git", "refs/heads/fix"));
  await tick();
  await tick();
  draw(view);
  const card = "card-space:s1";
  assert.ok(globalThis.ids.includes(card));
  assert.ok(!globalThis.ids.includes(SHOP_PULL));
  assert.equal(askedAt("/r/shop"), 2);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(askedAt("/r/shop"), 2);
});

test("when the read for a pane's new branch fails, the pane keeps what the last good read found and is asked again after a minute", async () => {
  repos["/r/shop"].remotes = SHOP_REMOTE;
  const { view, tick } = await mount();
  await tick();
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => options?.cwd === "/r/shop" && command === "git"
    ? (looks.push([command, args, options]), { code: 128, stdout: "", stderr: "fatal: unable to read index" }) : real(command, args, options);
  onBranch("other");
  await tick();
  await tick();
  draw(view);
  assert.equal(askedAt("/r/shop"), 2);
  assert.ok(inRepo("p4"));
  Date.now = () => NOW + RETRY;
  await tick();
  assert.equal(askedAt("/r/shop"), 3);
});

test("a card that opens a worktree shows no terminal mark and no browser mark, and its spoken label promises a worktree, not the browser, in the list, the rail and the hover overlay", async () => {
  gitDouble();
  const { view } = await withClone();
  const id = away(7), key = JSON.stringify([urlOf(7)]);
  const bare = (one) => svgsIn(globalThis.logs.get(one)).every((path) => !path.includes("terminal") && !path.includes("external-link"));
  assert.ok(!globalThis.logs.has(`${id}-away`) && bare(id));
  assert.ok(globalThis.labels.get(id).includes(WORKTREE) && !globalThis.labels.get(id).includes(AWAY));
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(!globalThis.logs.has(`rail-pr-away-${key}`) && !globalThis.logs.has(`rail-pr-mark-${key}`) && bare(`rail-pr-${key}`));
  assert.ok(globalThis.labels.get(`rail-pr-${key}`).includes(WORKTREE));
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(!globalThis.logs.has(`${id}-away`) && bare(id));
  assert.ok(globalThis.labels.get(id).includes(WORKTREE));
});

test("a click in the hover overlay asks the open sidebar to make the worktree, so it runs no git itself, and the open sidebar's open command alone makes it once", async () => {
  const git = gitDouble();
  const waiting = [];
  globalThis.host.nextCommand = () => new Promise((resolve) => waiting.push(resolve));
  await withClone();
  shownLayout = tree(RAIL);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  click(away(7));
  await settle();
  assert.deepEqual(git.calls, []);
  assert.deepEqual(commands, [["glass-sidebar.open", undefined]]);
  assert.deepEqual(Object.keys(store.get(OPENING)), [urlOf(7)]);
  draw(peek.view);
  assert.ok(globalThis.logs.has(`${away(7)}-opening`));
  click(away(7));
  assert.equal(commands.length, 1);
  waiting.shift()("open");
  await settle();
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  assert.deepEqual(commands.at(-1), ["space.new", { folder: NEW_TREE, machine: "" }]);
});

const { openPull, plain, question } = await import("../mods/glass-sidebar/clones.js");
const dialogs = () => overlays.filter((o) => o.kind === "dialog");
const UNSEEN = /[\p{Cc}\p{Cf}]/u;
const MADE = ["fetch", "branch", "worktree add", "merge", "update-ref"];
const made = (git) => git.verbs().some((v) => MADE.includes(v)) || configWrites(git).length > 0;

async function askedFork(pull = forkPull()) {
  const git = gitDouble({ remote: PUSHED, locals: {} });
  const list = await withClone([pull]);
  click(away(7));
  await settle();
  return { git, list };
}

test("a click on a card that would make a worktree from someone else's fork asks first, in a dialog that names whose fork it is and says git hooks run on that code, and nothing is fetched, made or written before an answer", async () => {
  const { git, list } = await askedFork();
  assert.deepEqual(dialogs().map((o) => [o.mod, o.props]), [["glass-sidebar", { part: "ask", url: urlOf(7) }]]);
  assert.ok(onlyReads(git.calls), git.verbs().join(" "));
  assert.ok(!made(git));
  assert.deepEqual(commands, []);
  assert.deepEqual(notes, []);
  assert.equal(store.get(OPENING)[urlOf(7)].asking, "overlay-1");
  const dialog = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
  draw(dialog.view);
  const text = globalThis.texts.map(([, t]) => t).join(" ");
  assert.match(text, /octo/);
  assert.match(text, /hooks/);
  assert.match(text, /#7/);
  assert.ok(globalThis.labels.get("glass-sidebar-ask").includes("octo"));
  assert.ok(!made(git));
  draw(list.view);
  assert.ok(!globalThis.logs.has(`${away(7)}-opening`));
});

test("the question shows the author, repo, branch and title as plain text: control, direction and invisible characters are removed, and a long title is cut short", () => {
  const sneaky = `Fix\u202Eevil\u0007 parser\nnow\u200B ${"x".repeat(300)}`;
  const words = question({ number: 7, title: sneaky, head: "octo/Web", branch: "fix/\u2066parser\u2069" });
  for (const value of Object.values(words)) assert.ok(!UNSEEN.test(value), JSON.stringify(value));
  assert.ok([...words.pull].length < 140);
  assert.ok(words.from.includes("octo/Web") && !words.from.includes("parser") && words.branch.includes("fix/parser"));
  assert.ok(words.title.includes("octo"));
  assert.equal(plain("a\u0000b\u202Ec\r\nd", 80), "a bc d");
  assert.equal([...plain("y".repeat(50), 10)].length, 10);
  assert.ok(!UNSEEN.test(question({ number: 7, title: "x", head: "oc\u202Eto/Web", branch: "b" }).title));
});

test("agreeing opens the worktree once and its space, and a second press on agree, Enter or a repeated click starts nothing more", async () => {
  const { git, list } = await askedFork();
  const dialog = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
  draw(dialog.view);
  click("glass-sidebar-ask-open");
  click("glass-sidebar-ask-open");
  assert.deepEqual(commands, [["glass-sidebar.open", undefined]]);
  assert.deepEqual(closed, ["overlay-1"]);
  dialog.view.close();
  assert.equal(store.get(OPENING)[urlOf(7)].agreed, true);
  shownProps = { part: "list" };
  list.view.start(list.cx);
  list.view.start(list.cx);
  await settle();
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  assert.deepEqual(commands.slice(1), [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.equal(dialogs().length, 1);
  draw(list.view);
  click(away(7));
  await settle();
  assert.equal(dialogs().length, 1);
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
});

test("declining by Cancel, Escape, Enter on the default choice, or Herdr closing the dialog makes nothing, shows no error, and leaves the card ready to ask again", async () => {
  const ways = {
    cancel: () => click("glass-sidebar-ask-cancel"),
    escape: (view) => press(view, "escape"),
    enter: (view) => press(view, "enter"),
    closed: (view) => view.close(),
  };
  for (const [way, decline] of Object.entries(ways)) {
    overlays = [];
    notes.length = 0;
    const { git, list } = await askedFork();
    const dialog = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
    assert.ok(dialog.focus.is_focused(), way);
    draw(dialog.view);
    decline(dialog.view);
    dialog.view.close();
    assert.deepEqual(store.get(OPENING), {}, way);
    assert.ok(!commands.some(([name]) => name === "glass-sidebar.open"), way);
    shownProps = { part: "list" };
    list.view.start(list.cx);
    await settle();
    assert.ok(!made(git), way);
    assert.deepEqual(notes, [], way);
    draw(list.view);
    assert.ok(promisesWorktree(away(7)), way);
    click(away(7));
    await settle();
    assert.equal(dialogs().length, 2, way);
  }
});

test("Enter on a fork's card in the list asks the question, and the keyboard reaches it: Tab moves from Cancel, the default, to Open worktree, and Enter there agrees", async () => {
  const git = gitDouble({ remote: PUSHED, locals: {} });
  const { view } = await withClone([forkPull()]);
  for (let i = 0; i < 30 && !globalThis.tracked.includes(away(7)); i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [away(7)]);
  press(view, "enter");
  await settle();
  assert.equal(dialogs().length, 1);
  assert.ok(!made(git));
  const dialog = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
  assert.ok(dialog.focus.is_focused());
  draw(dialog.view);
  assert.ok(globalThis.tracked.includes("glass-sidebar-ask"));
  press(dialog.view, "tab");
  press(dialog.view, "enter");
  assert.deepEqual(commands, [["glass-sidebar.open", undefined]]);
  assert.equal(store.get(OPENING)[urlOf(7)].agreed, true);
});

test("no question comes for the repo's own branch, a fork your login owns, a pull request whose checkout exists, or a card that opens in the browser", async () => {
  gitDouble();
  await withClone();
  click(away(7));
  await settle();
  assert.deepEqual(dialogs(), []);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  found.me = "OCTO";
  const own = await clickFork({});
  assert.deepEqual(dialogs(), []);
  assert.equal(own.git.verbs().filter((v) => v === "worktree add").length, 1);
  found.me = "mike";
  const there = await clickFork({ locals: { "fix/parser": PUSHED }, config: TRACK(), trees: { [WEB]: [[WEB, "main"], ["/Users/m/elsewhere/fix-parser", "fix/parser"]] } });
  assert.deepEqual(dialogs(), []);
  assert.ok(!made(there.git));
  assert.deepEqual(commands, [["space.new", { folder: "/Users/m/elsewhere/fix-parser", machine: "" }]]);
  const git = gitDouble();
  opened.length = 0;
  await withClone([mine(9, { url: urlOf(9, "acme/api"), headRefName: "fix/parser", isCrossRepository: true, headRepository: { nameWithOwner: "octo/api" } })]);
  click(away(9, "acme/api"));
  await settle();
  assert.deepEqual(opened, [urlOf(9, "acme/api")]);
  assert.deepEqual(dialogs(), []);
  assert.deepEqual(git.calls, []);
});

test("with no known login every fork counts as someone else's, and an answer is needed before git fetches or writes", async () => {
  const fork = { repo: "acme/web", branch: "fix/parser", fork: true, head: "octo/Web", number: 7, clones: [{ path: WEB, name: "web" }] };
  for (const login of [null, undefined, "", "mike"]) {
    const git = gitDouble({ remote: PUSHED, locals: {} });
    assert.deepEqual(await openPull(fork, { root: "/Users/m/wt", home: USER, login }), { asking: true, made: false, notices: [] }, String(login));
    assert.ok(!made(git), String(login));
  }
  const git = gitDouble({ remote: PUSHED, locals: {} });
  assert.equal((await openPull(fork, { root: "/Users/m/wt", home: USER, login: null, agreed: true })).folder, NEW_TREE);
  assert.ok(made(git));
});

test("the question comes from the rail and from the hover overlay, where the open sidebar asks it, so it outlives the overlay, and a repeated click shows one question", async () => {
  const git = gitDouble({ remote: PUSHED, locals: {} });
  const list = await withClone([forkPull()]);
  shownLayout = tree(RAIL);
  draw(list.view);
  const key = JSON.stringify([urlOf(7)]);
  click(`rail-pr-${key}`);
  await settle();
  assert.equal(dialogs().length, 1);
  draw(list.view);
  click(`rail-pr-${key}`);
  await settle();
  assert.equal(dialogs().length, 1);
  save(OPENING, {});
  overlays = [];
  const waiting = [];
  globalThis.host.nextCommand = () => new Promise((resolve) => waiting.push(resolve));
  const open = await withClone([forkPull()]);
  shownLayout = tree(RAIL);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  click(away(7));
  await settle();
  assert.deepEqual(dialogs(), []);
  click(away(7));
  peek.view.close();
  waiting.shift()("open");
  await settle();
  assert.equal(dialogs().length, 1);
  assert.equal(store.get(OPENING)[urlOf(7)].asking, "overlay-1");
  shownProps = { part: "list" };
  await open.tick();
  assert.equal(dialogs().length, 1);
  assert.ok(!made(git));
});

test("a restart while the question is open frees the card, and the old question's agree then starts nothing", async () => {
  const { git } = await askedFork();
  const again = await mount();
  await again.tick();
  assert.deepEqual(store.get(OPENING), {});
  const stale = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
  draw(stale.view);
  click("glass-sidebar-ask-open");
  assert.deepEqual(commands, []);
  assert.deepEqual(store.get(OPENING), {});
  shownProps = { part: "list" };
  draw(again.view);
  click(away(7));
  await settle();
  assert.equal(dialogs().length, 2);
  assert.ok(!made(git));
});

test("the question shows the repo the code comes from in full on a line of its own above the branch, however long or padded the branch name is", async () => {
  const branch = `${"\u2800".repeat(40)}${" ".repeat(40)}${"x".repeat(300)}`;
  save(OPENING, { [urlOf(7)]: { repo: "acme/web", branch, number: 7, title: "T", fork: true, head: "octo/Web", clones: [{ path: WEB, name: "web" }], asking: "overlay-1" } });
  const dialog = await mount("ask", { url: urlOf(7), overlay: "overlay-1" });
  draw(dialog.view);
  const textOf = (id) => globalThis.texts.filter(([at]) => at === id).map(([, t]) => t).join("");
  assert.ok(textOf("glass-sidebar-ask-from").includes("octo/Web"));
  assert.ok(!textOf("glass-sidebar-ask-from").includes("x"));
  assert.ok(textOf("glass-sidebar-ask-branch").includes("xxx"));
  assert.ok(before("glass-sidebar-ask-from", "glass-sidebar-ask-branch"));
  assert.ok(!globalThis.logs.get("glass-sidebar-ask-from").some(([k]) => k === "truncate"));
});

test("when the request is removed while the checks before the question still run, the question that comes is closed at once and nothing is made", async () => {
  let held = 0;
  const git = gitDouble({ remote: PUSHED, locals: {}, hold: (command, args) => args[0] === "for-each-ref" && !held++ });
  const list = await withClone([forkPull()]);
  click(away(7));
  await settle();
  assert.deepEqual(dialogs(), []);
  save(OPENING, {});
  git.state.release();
  await settle();
  assert.equal(dialogs().length, 1);
  assert.deepEqual(closed, ["overlay-1"]);
  assert.deepEqual(store.get(OPENING), {});
  assert.ok(!made(git));
  assert.deepEqual(commands, []);
  draw(list.view);
  assert.ok(!globalThis.logs.has(`${away(7)}-opening`));
});

test("when an earlier clone of the repo has no worktree on the branch and a later one has, the click opens the later one's and makes nothing, for the repo's own branch and for a fork's", async () => {
  const OTHER = "/Users/m/Developer/web-two", THERE = "/Users/m/elsewhere/fix-parser";
  for (const fork of [false, true]) {
    const git = gitDouble({ trees: { [WEB]: [[WEB, "main"]], [OTHER]: [[OTHER, "main"], [THERE, "fix/parser"]] }, remotes: { [WEB]: WEB_REMOTE, [OTHER]: FORK_REMOTE }, locals: { "fix/parser": PUSHED }, config: TRACK("fix/parser", "fork") });
    const pull = { repo: "acme/web", branch: "fix/parser", fork, head: fork ? "octo/Web" : undefined, number: 7, clones: [{ path: WEB, name: "web" }, { path: OTHER, name: "web-two" }] };
    assert.deepEqual(await openPull(pull, { root: "/Users/m/wt", home: USER, login: "mike" }), { folder: THERE, made: false, notices: [] }, String(fork));
    assert.ok(!made(git), String(fork));
  }
});

test("a fork's branch whose name starts with a remote's name is made with the author's name in front, and when that would hide a remote's branch too, nothing is made and a message says why", async () => {
  found.me = "octo";
  const { git } = await clickFork({}, forkPull({ headRefName: "origin/main" }));
  assert.deepEqual(callOf(git, "branch")[1], ["branch", "--no-track", "octo/origin/main", PUSHED]);
  assert.ok(!git.calls.some(([, args]) => args.includes("origin/main") && args[0] !== "fetch" && args[0] !== "config"));
  assert.deepEqual(commands, [["space.new", { folder: "/Users/m/wt/web/octo-origin-main", machine: "" }]]);
  const OCTO_REMOTE = `${WEB_REMOTE}octo\tgit@github.com:octo/web.git (fetch)\n`;
  for (const [why, pull, state] of [
    ["both names start with a remote's", forkPull({ headRefName: "origin/main" }), {}],
    ["the free name starts with the owner's remote", forkPull(), { locals: { "fix/parser": LOCAL }, config: TRACK("fix/parser", "origin") }],
  ]) {
    const hidden = await clickFork({ remotes: { [WEB]: OCTO_REMOTE }, ...state }, pull);
    assert.ok(!hidden.git.verbs().some((v) => ["fetch", "branch", "worktree add"].includes(v)), why);
    assert.deepEqual(configWrites(hidden.git), [], why);
    assert.deepEqual(commands, [], why);
    assert.equal(notes.length, 1, why);
    assert.equal(notes[0].level, "error", why);
  }
});

test("in a partial clone, whose remote list carries a filter after (fetch), a click opens the repo's own branch and a fork's branch", async () => {
  const PARTIAL = "origin\tgit@github.com:Acme/Web.git (fetch) [blob:none]\norigin\tgit@github.com:Acme/Web.git (push)\n";
  const own = gitDouble({ remotes: { [WEB]: PARTIAL } });
  await withClone([fixParser()], PARTIAL);
  click(away(7));
  await settle();
  assert.equal(own.verbs().filter((v) => v === "worktree add").length, 1);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
  const forked = await clickFork({ remotes: { [WEB]: `${PARTIAL}fork\tgit@github.com:octo/web.git (fetch) [blob:none]\n` } }, forkPull(), PARTIAL);
  assert.deepEqual(callOf(forked.git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", "fork", "refs/heads/fix/parser"]);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
  assert.deepEqual(notes, []);
});

test("when making a fork's branch fails, the tracking settings the click wrote are removed or put back as they were, no worktree or space is made, and a retry works once the cause is gone", async () => {
  for (const [why, config, fail] of [
    ["no settings before", {}, (command, args) => args[0] === "branch" ? "fatal: cannot lock ref 'refs/heads/fix/parser': 'refs/heads/fix' exists" : null],
    ["settings before", TRACK("fix/parser", "origin"), (command, args) => args[0] === "branch" ? "fatal: cannot lock ref" : null],
    ["two values of a setting before", { "branch.fix/parser.remote": "origin\nupstream" }, (command, args) => args[0] === "branch" ? "fatal: cannot lock ref" : null],
    ["the second setting fails", {}, (command, args) => args[1] === "--replace-all" && args[2].endsWith(".merge") ? "error: could not lock config file" : null],
  ]) {
    const forked = await clickFork({ config: { ...config }, fail }), { git } = forked;
    assert.deepEqual(git.state.config, config, why);
    assert.deepEqual(git.state.locals, {}, why);
    assert.ok(!git.verbs().includes("worktree add"), why);
    assert.deepEqual(commands, [], why);
    assert.equal(notes.length, 1, why);
    assert.equal(notes[0].level, "error", why);
    assert.deepEqual(store.get(OPENING), {}, why);
    git.state.fail = null;
    await activate(forked, away(7), git);
    assert.deepEqual(git.state.config, TRACK(), why);
    assert.equal(git.state.locals["fix/parser"], PUSHED, why);
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], why);
  }
});

test("the push command in the notice for a branch with the author's name in front names the pull request's branch by its full reference on the author's repo as the shell reads it, whatever characters the branch name holds", async () => {
  const name = "fix/it's-$(id)`id`;&|\"";
  const { git } = await clickFork({ locals: { [name]: LOCAL }, config: TRACK(name, "origin", `refs/heads/${name}`) }, forkPull({ headRefName: name }));
  assert.equal(callOf(git, "branch")[1][2], `octo/${name}`);
  const command = notes[0].body.slice(notes[0].body.lastIndexOf("git push "));
  const words = execFileSync("sh", ["-c", `set -- ${command}; printf '%s\\0' "$@"`], { encoding: "utf8" }).split("\0").slice(0, -1);
  assert.deepEqual(words, ["git", "push", FORK_URL, `HEAD:refs/heads/${name}`]);
});

test("a fork's branch whose name differs only in letter case from a local branch takes the author's name in front, whether git finds the local branch under the fork's spelling or not, and the local branch, its settings and its worktree stay as they were", async () => {
  found.me = "octo";
  const config = TRACK("main", "origin", "refs/heads/main");
  for (const [why, folded] of [["git finds main under Main", true], ["git does not", false]]) {
    const { git } = await clickFork({ locals: { main: LOCAL }, config: { ...config }, folded, remotes: { [WEB]: FORK_REMOTE } }, forkPull({ headRefName: "Main" }));
    assert.deepEqual(callOf(git, "for-each-ref")[1], ["for-each-ref", "--format=%(refname)", "refs/heads/"], why);
    assert.deepEqual(callOf(git, "branch")[1], ["branch", "--no-track", "octo/Main", PUSHED], why);
    assert.deepEqual(callOf(git, "worktree", "add")[1], ["worktree", "add", "/Users/m/wt/web/octo-Main", "octo/Main"], why);
    assert.ok(!git.calls.some(([, args]) => args.includes("Main") || args.includes("main")), why);
    assert.ok(!git.verbs().some((v) => ["merge", "update-ref"].includes(v)), why);
    assert.equal(git.state.locals.main, LOCAL, why);
    assert.deepEqual(Object.fromEntries(Object.entries(git.state.config).filter(([key]) => key.startsWith("branch.main."))), config, why);
    assert.deepEqual(commands, [["space.new", { folder: "/Users/m/wt/web/octo-Main", machine: "" }]], why);
  }
  const both = await clickFork({ locals: { main: LOCAL, "Octo/Main": LOCAL }, config: { ...config }, folded: true, remotes: { [WEB]: FORK_REMOTE } }, forkPull({ headRefName: "Main" }));
  assert.ok(!both.git.verbs().some((v) => ["fetch", "branch", "worktree add", "merge", "update-ref"].includes(v)));
  assert.deepEqual(configWrites(both.git), []);
  assert.deepEqual(both.git.state.locals, { main: LOCAL, "Octo/Main": LOCAL });
  assert.deepEqual(commands, []);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
});

test("a fork's branch whose name starts with a remote's name in other letter case takes the author's name in front, and when that name starts with a remote's name in any letter case too, nothing is made and a message says why", async () => {
  found.me = "octo";
  const { git } = await clickFork({}, forkPull({ headRefName: "ORIGIN/main" }));
  assert.deepEqual(callOf(git, "branch")[1], ["branch", "--no-track", "octo/ORIGIN/main", PUSHED]);
  assert.deepEqual(commands, [["space.new", { folder: "/Users/m/wt/web/octo-ORIGIN-main", machine: "" }]]);
  const hidden = await clickFork({ remotes: { [WEB]: `${WEB_REMOTE}Octo\tgit@github.com:octo/web.git (fetch)\n` } }, forkPull({ headRefName: "Origin/main" }));
  assert.ok(!hidden.git.verbs().some((v) => ["fetch", "branch", "worktree add"].includes(v)));
  assert.deepEqual(configWrites(hidden.git), []);
  assert.deepEqual(commands, []);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
});

test("a pull request's branch in the repo itself whose name differs only in letter case from a local branch makes no worktree, fetches nothing and says why", async () => {
  for (const folded of [true, false]) {
    notes.length = 0;
    commands.length = 0;
    const git = gitDouble({ locals: { "fix/parser": LOCAL }, folded });
    await withClone([fixParser({ headRefName: "Fix/parser" })]);
    click(away(7));
    await settle();
    assert.ok(!git.verbs().some((v) => ["fetch", "branch", "worktree add", "merge", "update-ref"].includes(v)), String(folded));
    assert.deepEqual(configWrites(git), [], String(folded));
    assert.equal(git.state.locals["fix/parser"], LOCAL, String(folded));
    assert.deepEqual(commands, [], String(folded));
    assert.equal(notes.length, 1, String(folded));
    assert.equal(notes[0].level, "error", String(folded));
  }
});

test("the fork's address drops a credential from the base repo's address, keeping an ssh user name, and an address that git or a shell could read as an option is not used", () => {
  for (const [url, address] of [
    ["https://x-access-token:s3cr3t@github.com/Acme/Web.git", "https://github.com/octo/Web.git"],
    ["https://s3cr3t@github.com/acme/web", "https://github.com/octo/Web.git"],
    ["ssh://git:s3cr3t@ghe.example.com/acme/web.git", "ssh://git@ghe.example.com/octo/Web.git"],
    ["git+ssh://git@ghe.example.com/acme/web.git", "git+ssh://git@ghe.example.com/octo/Web.git"],
  ]) assert.equal(addressOf(url, "octo/Web"), address, url);
  for (const url of ["-oProxyCommand=x@github.com:acme/web.git", "git:s3cr3t@github.com:acme/web.git"]) assert.equal(addressOf(url, "octo/Web"), null, url);
});

test("no credential from a remote's address reaches a notice, a message or a tracking setting the click writes, and a fork's pull request still opens from an address that held one", async () => {
  found.me = "octo";
  const SIGNED = "origin\thttps://x-access-token:s3cr3t@github.com/Acme/Web.git (fetch)\norigin\thttps://x-access-token:s3cr3t@github.com/Acme/Web.git (push)\n";
  const CLEAN = "https://github.com/octo/Web.git";
  const { git } = await clickFork({ remotes: { [WEB]: SIGNED }, locals: { "fix/parser": LOCAL }, config: TRACK("fix/parser", "origin") }, forkPull(), SIGNED);
  assert.deepEqual(callOf(git, "fetch")[1], ["fetch", "--porcelain", "--no-tags", CLEAN, "refs/heads/fix/parser"]);
  assert.deepEqual(configWrites(git), TRACK_WRITES("octo/fix/parser", CLEAN));
  assert.deepEqual(notes.map(pushes), [CLEAN]);
  assert.ok(!touches(git, /s3cr3t/));
  assert.ok(!JSON.stringify(notes).includes("s3cr3t"));
  assert.deepEqual(commands, [["space.new", { folder: OCTO_TREE, machine: "" }]]);
  const FORK_SIGNED = `${WEB_REMOTE}fork\thttps://octo:s3cr3t@github.com/octo/web.git (fetch)\n`;
  await clickFork({ remotes: { [WEB]: FORK_SIGNED }, fail: (command, args) => args[0] === "fetch" ? "fatal: unable to access 'https://octo:s3cr3t@github.com/octo/web.git/': The requested URL returned error: 403" : null }, forkPull(), FORK_SIGNED);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.ok(notes[0].body.includes("github.com/octo/web.git") && !notes[0].body.includes("s3cr3t"));
  notes.length = 0;
  const own = gitDouble({ local: PUSHED, config: { "branch.fix/parser.remote": "https://tok:s3cr3t@github.com/acme/web.git", "branch.fix/parser.merge": "refs/heads/main" } });
  await withClone();
  click(away(7));
  await settle();
  assert.equal(notes.length, 1);
  assert.ok(notes[0].body.includes("github.com/acme/web.git/main") && !notes[0].body.includes("s3cr3t"));
  assert.ok(!configWrites(own).some((args) => args.some((a) => a.includes("s3cr3t"))));
});

test("the reads that find a pull request's branch ask git for the remote list with its addresses and for every tracking setting NUL-separated", async () => {
  const { git } = await clickFork({});
  assert.deepEqual(callOf(git, "remote")[1], ["remote", "-v"]);
  assert.deepEqual(callOf(git, "config")[1], ["config", "-z", "--get-regexp", LINKS]);
});

test("a request left from before a restart is dropped when the open sidebar starts, so it makes no worktree on its own", async () => {
  const git = gitDouble();
  save(OPENING, { [urlOf(7)]: { repo: "acme/web", branch: "fix/parser", number: 7, clones: [{ path: WEB, name: "web" }] } });
  const { tick } = await mount();
  await tick();
  assert.deepEqual(store.get(OPENING), {});
  assert.deepEqual(git.calls, []);
});

test("a clone scan or a worktree that has not answered holds back no git look, no pull request read and no drawing", async () => {
  globalThis.host.scan = (command, args, options) => { scans.push([command, args, options]); return new Promise(() => {}); };
  prs.feature = [open(412)];
  found.mine = [fixParser()];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(scans.length, 1);
  assert.ok(globalThis.ids.includes(CARD) && globalThis.ids.includes(away(7)));
  assert.ok(asks.length > 0 && searches.length > 0);
  await tick();
  assert.ok(lookups.length > 0);
  globalThis.host.scan = async (command, args, options) => ({ code: 0, stdout: scanned([WEB, `${WEB}/.git`, WEB_REMOTE]), stderr: "" });
  const git = gitDouble({ hold: (command, args) => args[0] === "fetch" });
  const again = await withClone();
  click(away(7));
  await settle();
  const before_ = looks.length;
  livePanes.push(pane("p9", "a1", { cwd: "/n" }));
  await again.tick();
  assert.ok(looks.length > before_);
  draw(again.view);
  assert.ok(globalThis.ids.includes(CARD));
  assert.equal(git.verbs().filter((v) => v === "fetch").length, 1);
});

test("after its space opens the card stays opening, so a repeated click, Enter or rail click opens no second space, and it leaves On GitHub only once a pane on its branch shows in the space that click opened", async () => {
  const git = gitDouble();
  const { view, tick } = await withClone();
  const id = away(7), key = JSON.stringify([urlOf(7)]);
  click(id);
  await settle();
  assert.equal(commands.length, 1);
  const [name, { folder }] = commands[0];
  assert.equal(name, "space.new");
  await tick();
  draw(view);
  assert.ok(globalThis.logs.has(`${id}-opening`));
  click(id);
  for (let i = 0; i < 30 && !globalThis.tracked.includes(id); i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [id]);
  press(view, "enter");
  shownLayout = tree(RAIL);
  draw(view);
  click(`rail-pr-${key}`);
  await settle();
  await tick();
  assert.equal(commands.length, 1);
  assert.equal(git.verbs().filter((v) => v === "check-ref-format").length, 1);
  shownLayout = tree();
  repos[folder] = { top: folder, dir: `${WEB}/.git/worktrees/fix-parser`, common: `${WEB}/.git`, head: "refs/heads/fix/parser", remotes: WEB_REMOTE };
  liveSpaces.push({ id: "s9", name: "fix-parser", active: false, machine: null, folder, tabs: [{ id: "n1", active: true }] });
  livePanes.push(pane("p9", "n1", { cwd: folder, branch: "fix/parser" }));
  await tick();
  await tick();
  draw(view);
  const local = "card-space:s9";
  assert.ok(!globalThis.ids.includes(id));
  assert.ok(globalThis.ids.includes(local));
  assert.notEqual(sectionOf(local), "away");
  assert.deepEqual(store.get(OPENING), {});
});

test("a card whose new space never shows a pane on its branch stays opening until the wait for it ends, and can then be opened again", async () => {
  const git = gitDouble();
  const { view, tick } = await withClone();
  const id = away(7);
  click(id);
  await settle();
  Date.now = () => NOW + SETTLE - 1;
  await tick();
  draw(view);
  assert.ok(globalThis.logs.has(`${id}-opening`));
  click(id);
  await settle();
  assert.equal(commands.length, 1);
  Date.now = () => NOW + SETTLE;
  await tick();
  draw(view);
  assert.ok(promisesWorktree(id));
  assert.deepEqual(store.get(OPENING), {});
  click(id);
  await settle();
  assert.equal(git.verbs().filter((v) => v === "check-ref-format").length, 2);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }], ["space.new", { folder: NEW_TREE, machine: "" }]]);
});

test("Enter on a card on GitHub only that holds the focus in the list makes its worktree and opens a new space there", async () => {
  const git = gitDouble();
  const { view } = await withClone();
  const id = away(7);
  for (let i = 0; i < 30 && !globalThis.tracked.includes(id); i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [id]);
  assert.deepEqual(git.calls, []);
  press(view, "enter");
  await settle();
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
});

test("a click on a rail tile on GitHub only makes its worktree and opens a new space there", async () => {
  const git = gitDouble();
  const { view } = await withClone();
  shownLayout = tree(RAIL);
  draw(view);
  click(`rail-pr-${JSON.stringify([urlOf(7)])}`);
  await settle();
  assert.deepEqual(opened, []);
  assert.equal(git.verbs().filter((v) => v === "worktree add").length, 1);
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
});

const SYMLINKED = "/Users/m/Developer/worktrees/web/fix-parser", RESOLVED = "/Users/m/Developer/Insight/worktrees/web/fix-parser";

test("when git worktree add fails under a worktree directory that goes through a symlink, a worktree git lists at the folder's resolved path is recognised and opened with a notice, and one at another path is not", async () => {
  appSettings = JSON.stringify({ worktrees: { directory: "~/Developer/worktrees" } });
  for (const local of [null, PUSHED]) {
    for (const [top, opens] of [[RESOLVED, true], ["/Users/m/Developer/elsewhere", false]]) {
      const why = `${local} ${top}`;
      notes.length = 0;
      commands.length = 0;
      gitDouble({ local, config: TRACKS(), leaves: true, code: 1, listedAs: RESOLVED, tops: { [SYMLINKED]: top }, fail: (command, args) => args[0] === "worktree" && args[1] === "add" ? "hook: npm install failed" : null });
      await withClone();
      click(away(7));
      await settle();
      assert.equal(notes.length, 1, why);
      assert.ok(notes[0].body.includes("npm install failed"), why);
      assert.equal(notes[0].level, opens ? "warning" : "error", why);
      assert.deepEqual(commands, opens ? [["space.new", { folder: SYMLINKED, machine: "" }]] : [], why);
    }
  }
});

async function failsThenOpens(view, git, fix) {
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.deepEqual(commands, []);
  assert.ok(!git.verbs().includes("worktree add"));
  assert.deepEqual(store.get(OPENING), {});
  draw(view);
  assert.ok(promisesWorktree(away(7)));
  fix();
  click(away(7));
  await settle();
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
}

test("when the remote has no such branch after the fetch, a message says so, no worktree is made, and the card can be tried again", async () => {
  const git = gitDouble({ remote: null });
  const { view } = await withClone();
  click(away(7));
  await settle();
  assert.ok(git.verbs().includes("fetch"));
  assert.match(notes[0].body, /fix\/parser/);
  await failsThenOpens(view, git, () => { git.state.remote = PUSHED; });
});

test("when git cannot list the worktrees of the first clone, a message gives git's reason, nothing is fetched or made, and the card can be tried again", async () => {
  let broken = true;
  const git = gitDouble({ fail: (command, args) => broken && args[0] === "worktree" && args[1] === "list" ? "fatal: cannot list worktrees" : null });
  const { view } = await withClone();
  click(away(7));
  await settle();
  assert.match(notes[0].body, /cannot list worktrees/);
  assert.ok(!git.verbs().includes("fetch"));
  await failsThenOpens(view, git, () => { broken = false; });
});

test("when Herdr's settings cannot be read, hold no JSON, or name no usable worktree directory, a message says why, git is not run, and the card can be tried again", async () => {
  const read = globalThis.host.readTextFile;
  for (const [why, settings] of [["unreadable", null], ["not JSON", "{ worktrees"], ["no path", JSON.stringify({ worktrees: { directory: 5 } })]]) {
    notes.length = 0;
    commands.length = 0;
    appSettings = settings;
    globalThis.host.readTextFile = settings === null ? async () => { throw new Error("EACCES: settings.json"); } : read;
    const git = gitDouble();
    const { view } = await withClone();
    click(away(7));
    await settle();
    assert.deepEqual(git.calls, [], why);
    await failsThenOpens(view, git, () => {
      appSettings = JSON.stringify({ worktrees: { directory: "~/wt" } });
      globalThis.host.readTextFile = read;
    });
  }
});

test("a clone whose only remote for the repo is not called origin fetches from that remote, and the new or existing branch tracks that remote's branch", async () => {
  const UPSTREAM = "upstream\tgit@github.com:Acme/Web.git (fetch)\nupstream\tgit@github.com:Acme/Web.git (push)\nmine\tgit@github.com:mike/web.git (fetch)\n";
  const UP_TRACKING = "refs/remotes/upstream/fix/parser";
  for (const local of [null, PUSHED]) {
    commands.length = 0;
    const git = gitDouble({ local, remote: PUSHED, remotes: { [WEB]: UPSTREAM } });
    found.mine = [fixParser()];
    cloneList = scanned([WEB, `${WEB}/.git`, UPSTREAM]);
    const { view, tick } = await mount();
    await tick();
    draw(view);
    click(away(7));
    await settle();
    const why = String(local);
    assert.deepEqual(git.calls.find(([, args]) => args[0] === "fetch")[1], ["fetch", "--no-tags", "upstream", `+refs/heads/fix/parser:${UP_TRACKING}`], why);
    if (!local) assert.deepEqual(git.calls.find(([, args]) => args[1] === "add")[1], ["worktree", "add", "--no-track", "-b", "fix/parser", NEW_TREE, UP_TRACKING], why);
    assert.deepEqual(configWrites(git), WRITES("upstream"), why);
    assert.deepEqual(git.state.config, TRACKS("upstream"), why);
    assert.ok(!git.calls.some(([, args]) => args.some((a) => /origin|mine/.test(a))), why);
    assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]], why);
  }
});

test("when git cannot read a clone's remotes, or the clone has no remote for the repo, a message says why, nothing is fetched or made, and the card can be tried again", async () => {
  for (const [why, state, fix] of [
    ["unreadable", { fail: (command, args) => args[0] === "remote" ? "fatal: bad config line 3" : null }, (git) => { git.state.fail = null; }],
    ["no remote", { remotes: { [WEB]: "origin\tgit@github.com:mike/other.git (fetch)\n" } }, (git) => { git.state.remotes[WEB] = WEB_REMOTE; }],
  ]) {
    notes.length = 0;
    commands.length = 0;
    const git = gitDouble(state);
    const { view } = await withClone();
    click(away(7));
    await settle();
    assert.ok(git.verbs().includes("remote"), why);
    assert.ok(!git.verbs().includes("fetch"), why);
    assert.ok(notes[0].body.includes(why === "unreadable" ? "bad config line 3" : "acme/web"), why);
    await failsThenOpens(view, git, () => fix(git));
  }
});

test("when git worktree add fails and leaves a worktree at the folder on another branch, it is not taken for the pull request's: a message gives git's reason, no space opens, and the card can be tried again", async () => {
  for (const local of [null, PUSHED]) {
    notes.length = 0;
    commands.length = 0;
    const git = gitDouble({ local, config: TRACKS(), leaves: true, leftBranch: "other", code: 1, fail: (command, args) => args[0] === "worktree" && args[1] === "add" ? "hook: npm install failed" : null });
    const { view } = await withClone();
    click(away(7));
    await settle();
    assert.equal(notes.length, 1, String(local));
    assert.equal(notes[0].level, "error", String(local));
    assert.ok(notes[0].body.includes("npm install failed"), String(local));
    assert.deepEqual(commands, [], String(local));
    assert.deepEqual(store.get(OPENING), {}, String(local));
    draw(view);
    assert.ok(promisesWorktree(away(7)), String(local));
  }
});

test("a pane in the new worktree's folder on another branch does not make the card local: it stays opening until a pane there is on the pull request's branch", async () => {
  gitDouble();
  const { view, tick } = await withClone();
  const id = away(7);
  click(id);
  await settle();
  const [[, { folder }]] = commands;
  repos[folder] = { top: folder, dir: `${WEB}/.git/worktrees/fix-parser`, common: `${WEB}/.git`, head: "refs/heads/other", remotes: WEB_REMOTE };
  liveSpaces.push({ id: "s9", name: "fix-parser", active: false, machine: null, folder, tabs: [{ id: "n1", active: true }] });
  livePanes.push(pane("p9", "n1", { cwd: folder, branch: "other" }));
  await tick();
  await tick();
  draw(view);
  assert.ok(globalThis.logs.has(`${id}-opening`));
  assert.deepEqual(Object.keys(store.get(OPENING)), [urlOf(7)]);
  click(id);
  await settle();
  assert.equal(commands.length, 1);
  repos[folder].head = "refs/heads/fix/parser";
  livePanes = livePanes.map((p) => (p.pane === "p9" ? { ...p, branch: "fix/parser" } : p));
  await tick();
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(id));
  assert.deepEqual(store.get(OPENING), {});
});

test("while the fetch for an existing branch runs, the worktree that git already lists in a repo open in Herdr makes a card that shows it is opening in the list, the rail and the overlay, a click or Enter there opens nothing, one space opens after the fetch, and the 30-second limit frees the card", async () => {
  const SHOP_TREE = "/Users/m/wt/shop/fix";
  repos["/r/shop"].remotes = SHOP_REMOTE;
  repos["/wt/shop/feature"].remotes = SHOP_REMOTE;
  const git = gitDouble({ trees: {}, remotes: { "/r/shop": SHOP_REMOTE }, local: LOCAL, remote: PUSHED, older: [[LOCAL, PUSHED]], config: { "branch.fix.remote": "origin", "branch.fix.merge": "refs/heads/fix" }, hold: (command, args) => args[0] === "fetch" });
  found.mine = [mine(9, { url: "https://github.com/Acme/Shop/pull/9", headRefName: "fix" })];
  const { view, tick, focus } = await mount();
  await tick();
  focus.focus();
  draw(view);
  click(away(9, "Acme/Shop"));
  await settle();
  assert.deepEqual(git.verbs().filter((v) => ["worktree add", "fetch"].includes(v)), ["worktree add", "fetch"]);
  repos[SHOP_TREE] = { top: SHOP_TREE, dir: "/r/shop/.git/worktrees/fix", common: "/r/shop/.git", head: "refs/heads/fix" };
  Date.now = () => NOW + 60000;
  await tick();
  draw(view);
  const key = headKey(SHOP, "fix"), place = `card-${key}`;
  assert.ok(globalThis.ids.includes(place) && !globalThis.ids.includes(away(9, "Acme/Shop")));
  assert.ok(globalThis.logs.has(`${place}-opening`));
  assert.ok(globalThis.labels.get(place).includes(OPENING_WORDS));
  click(place);
  for (let i = 0; i < 30 && !globalThis.tracked.includes(place); i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [place]);
  press(view, "enter");
  shownLayout = tree(RAIL);
  draw(view);
  assert.ok(globalThis.logs.has(`rail-pr-opening-${key}`));
  assert.ok(globalThis.labels.get(`rail-pr-${key}`).includes(OPENING_WORDS));
  click(`rail-pr-${key}`);
  const peek = await mount("peek", { overlay: "o1" });
  await peek.tick();
  draw(peek.view);
  assert.ok(globalThis.logs.has(`${place}-opening`));
  click(place);
  await settle();
  assert.deepEqual(commands, []);
  git.state.release();
  await settle();
  await tick();
  assert.deepEqual(commands, [["space.new", { folder: SHOP_TREE, machine: "" }]]);
  shownLayout = tree();
  draw(view);
  assert.ok(globalThis.logs.has(`${place}-opening`));
  click(place);
  assert.equal(commands.length, 1);
  Date.now = () => NOW + 60000 + SETTLE;
  await tick();
  draw(view);
  assert.ok(!globalThis.logs.has(`${place}-opening`));
  assert.deepEqual(store.get(OPENING), {});
  click(place);
  assert.deepEqual(commands.at(-1), ["space.new", { folder: SHOP_TREE, machine: "" }]);
});

test("the clone scan, run for real by sh against folders made for the test, finds a repo three folders down and one with a space in its name, and none deeper, hidden or under Library", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-scan-")));
  try {
    const repo = (path, name) => {
      execFileSync("git", ["init", "-q", join(root, path)]);
      execFileSync("git", ["-C", join(root, path), "remote", "add", "origin", `git@github.com:acme/${name}.git`]);
    };
    repo("a/b/c", "deep");
    repo("Developer/my web", "web");
    repo("a/b/c2/d", "deeper");
    repo(".hidden/repo", "hidden");
    repo("Developer/.cache/repo", "cached");
    repo("Library/repo", "library");
    globalThis.host.scan = (command, args, options) => new Promise((resolve) => execFile(command, args, { timeout: options.timeout }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr })));
    const clones = new Clones([]);
    await clones.look(root);
    assert.deepEqual(clones.shown(), [
      { path: join(root, "Developer/my web"), common: join(root, "Developer/my web/.git"), name: "my web", remotes: [{ name: "origin", repo: "acme/web" }] },
      { path: join(root, "a/b/c"), common: join(root, "a/b/c/.git"), name: "c", remotes: [{ name: "origin", repo: "acme/deep" }] },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const { usable } = await import("../mods/glass-sidebar/clones.js");
const MENU = ["worktree-open", "worktree-new", "worktree-other"];
const menuShown = () => MENU.filter((id) => globalThis.ids.includes(id));
const worktreeDialogs = () => overlays.filter((o) => o.mod === "worktree");
const picker = () => overlays.filter((o) => o.mod === "glass-sidebar" && o.props?.part === "clones");
const gitReads = (answer, missing = []) => {
  const calls = [], real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command === "test" && args[0] === "-d") return { code: missing.includes(args[1]) ? 1 : 0, stdout: "", stderr: "" };
    if (command !== "git" || Object.hasOwn(repos, options?.cwd) || !["--is-bare-repository", "list"].some((a) => args.includes(a))) return real(command, args, options);
    calls.push(args);
    return answer(args, options);
  };
  return calls;
};
const everyGit = () => {
  const calls = [], inner = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command === "git") calls.push(args.join(" "));
    return inner(command, args, options);
  };
  return calls;
};
const said = (stdout, code = 0) => ({ code, stdout, stderr: code ? stdout : "" });
const BARE = "/Users/m/Developer/tools";

test("the worktree button shares one group with the project pill at the end of the filter row, after it, and stands alone in it when no card shows, with a spoken label", async () => {
  await projectFixture();
  const row = globalThis.logs.get("glass-sidebar-filters"), group = () => globalThis.logs.get("glass-sidebar-filters-end");
  assert.ok(holds(row, PROJECT_PILL) && holds(row, WT_BUTTON));
  assert.ok(holds(group(), PROJECT_PILL) && holds(group(), WT_BUTTON) && !holds(group(), FILTER_ROW));
  assert.ok(globalThis.ids.indexOf(PROJECT_PILL) < globalThis.ids.indexOf(WT_BUTTON));
  assert.match(globalThis.labels.get(WT_BUTTON), /\bshop\b/);
  livePanes = livePanes.filter((p) => !p.program?.agent);
  [prs, found.review, store] = [{}, [], new Map()];
  const { view } = await mount();
  draw(view);
  assert.ok(globalThis.ids.includes(WT_BUTTON) && !globalThis.ids.includes(FILTER_ROW) && !globalThis.ids.includes(PROJECT_PILL));
  assert.ok(holds(group(), WT_BUTTON));
  assert.ok(globalThis.labels.get(WT_BUTTON));
});

test("the worktree menu offers Open worktree and New worktree for the focused pane's repo, and each starts Herdr's own dialog on that pane's space and folder and nothing else", async () => {
  const { view } = await projectFixture();
  assert.deepEqual(menuShown(), []);
  click(WT_BUTTON);
  draw(view);
  assert.deepEqual(menuShown(), MENU);
  assert.ok(textsIn(globalThis.logs.get(`${WT_BUTTON}-menu`)).includes("shop"));
  assert.match(globalThis.labels.get(WT_BUTTON), /expanded/);
  for (const id of MENU) assert.ok(globalThis.labels.get(id), id);
  click("worktree-open");
  draw(view);
  assert.deepEqual(menuShown(), []);
  click(WT_BUTTON);
  draw(view);
  click("worktree-new");
  assert.deepEqual(worktreeDialogs().map((o) => [o.kind, o.props]), [
    ["dialog", { space: "s1", folder: "/r/shop", action: "open" }],
    ["dialog", { space: "s1", folder: "/r/shop", action: "new" }],
  ]);
  assert.deepEqual(commands, []);
});

test("the project filter's project is the current one before the focused pane's, on that project's own space, so a project on another machine opens there", async () => {
  repos["/home/u"] = { top: "/home/u", dir: "/home/u/.git", common: "/home/u/.git", head: "refs/heads/main" };
  liveSpaces[1].machine = "studio";
  store.set(PROJECT, "u");
  const { view } = await projectFixture();
  assert.match(globalThis.labels.get(WT_BUTTON), /\bu\b/);
  click(WT_BUTTON);
  draw(view);
  assert.ok(textsIn(globalThis.logs.get(`${WT_BUTTON}-menu`)).some((text) => text.includes("studio")));
  click("worktree-open");
  assert.deepEqual(worktreeDialogs().map((o) => o.props), [{ space: "s2", folder: "/home/u", action: "open" }]);
});

test("with no current project, a press or Enter on the worktree button goes straight to the project picker, and so does Other project in the menu", async () => {
  livePanes = livePanes.filter((p) => p.pane === "p4" || p.program?.agent).map((p) => ({ ...p, cwd: "/nowhere" }));
  const { view, focus } = await projectFixture();
  assert.doesNotMatch(globalThis.labels.get(WT_BUTTON), /shop/);
  click(WT_BUTTON);
  draw(view);
  assert.deepEqual(menuShown(), []);
  assert.equal(picker().length, 1);
  assert.equal(picker()[0].kind, "dialog");
  focus.focus();
  draw(view);
  press(view, "down");
  press(view, "down");
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
  press(view, "enter");
  assert.equal(picker().length, 2);
  assert.deepEqual(worktreeDialogs(), []);
  store.set(PROJECT, "nothing-here");
  draw(view);
  press(view, "enter");
  assert.equal(picker().length, 3);
});

test("Other project in the menu opens the project picker and starts nothing else", async () => {
  const { view } = await projectFixture();
  click(WT_BUTTON);
  draw(view);
  click("worktree-other");
  draw(view);
  assert.deepEqual(menuShown(), []);
  assert.equal(picker().length, 1);
  assert.deepEqual(worktreeDialogs(), []);
});

test("by keyboard the worktree button comes after the project pill: Enter opens its menu, Up and Down move the highlight, Escape shuts it with nothing opened and the keyboard still on the button, and Enter picks", async () => {
  const { view, focus } = await projectFixture();
  focus.focus();
  draw(view);
  press(view, "down");
  press(view, "down");
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
  press(view, "enter");
  assert.deepEqual(menuShown(), MENU);
  const highlighted = () => MENU.filter((id) => globalThis.logs.get(id)?.some(([k]) => k === "aria_active_descendant"));
  assert.deepEqual(highlighted(), ["worktree-open"]);
  press(view, "down");
  press(view, "down");
  press(view, "down");
  assert.deepEqual(highlighted(), ["worktree-other"]);
  press(view, "up");
  assert.deepEqual(highlighted(), ["worktree-new"]);
  press(view, "escape");
  assert.deepEqual(menuShown(), []);
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
  assert.deepEqual(overlays, []);
  assert.deepEqual(commands, []);
  press(view, "enter");
  press(view, "down");
  press(view, "enter");
  assert.deepEqual(menuShown(), []);
  assert.deepEqual(worktreeDialogs().map((o) => o.props.action), ["new"]);
  assert.ok(globalThis.tracked.includes(WT_BUTTON));
});

test("a press outside the worktree menu shuts it with nothing opened, the press on the button that shut it does not open it again, and collapsing the sidebar shuts it", async () => {
  const { view } = await projectFixture();
  click(WT_BUTTON);
  draw(view);
  globalThis.outs.get(`${WT_BUTTON}-menu`)({}, { notify() {} });
  draw(view);
  assert.deepEqual(menuShown(), []);
  assert.doesNotMatch(globalThis.labels.get(WT_BUTTON), /expanded/);
  click(WT_BUTTON);
  draw(view);
  assert.deepEqual(menuShown(), []);
  assert.deepEqual(overlays, []);
  Date.now = () => NOW + 1000;
  click(WT_BUTTON);
  draw(view);
  assert.deepEqual(menuShown(), MENU);
  shownLayout = tree(RAIL);
  draw(view);
  shownLayout = tree();
  draw(view);
  assert.deepEqual(menuShown(), []);
});

test("the hover overlay draws the worktree button, and a press there opens the same menu and starts Herdr's dialog", async () => {
  prs.feature = [open(412)];
  const list = await mount();
  await list.tick();
  shownLayout = tree(RAIL);
  const peek = await mount("peek", { overlay: "o1" });
  await peek.tick();
  draw(peek.view);
  assert.ok(globalThis.ids.includes(WT_BUTTON) && globalThis.labels.get(WT_BUTTON));
  click(WT_BUTTON);
  draw(peek.view);
  assert.deepEqual(menuShown(), MENU);
  click("worktree-open");
  assert.deepEqual(worktreeDialogs().map((o) => o.props), [{ space: "s1", folder: "/r/shop", action: "open" }]);
});

test("a project on GitHub only whose repo has a clone is the current project by the project filter: an action asks git only whether the clone is bare, then starts Herdr's dialog in it, and one that git cannot read says why and opens nothing", async () => {
  const reads = gitReads(() => said("false\n"));
  const { view } = await withClone();
  store.set(PROJECT, "web");
  draw(view);
  click(WT_BUTTON);
  draw(view);
  click("worktree-new");
  await settle();
  assert.deepEqual(worktreeDialogs().map((o) => o.props), [{ folder: WEB, machine: null, action: "new" }]);
  assert.deepEqual(reads, [["rev-parse", "--is-bare-repository"]]);
  gitReads(() => said("fatal: cannot change to the folder", 128));
  draw(view);
  click(WT_BUTTON);
  draw(view);
  click("worktree-open");
  await settle();
  assert.equal(worktreeDialogs().length, 1);
  assert.equal(notes.at(-1).level, "error");
  assert.match(notes.at(-1).body, /cannot change/);
});

test("a clone that is a bare repo opens in its first worktree git does not call prunable whose folder exists, past a locked one whose folder is gone, and a bare repo with no such worktree, or a folder git cannot read, says why it cannot be used", async () => {
  const tree_ = (path, extra) => `worktree ${path}\0${extra}\0\0`;
  const locked = tree_("/Users/m/wt/tools/gone", "HEAD 1\0branch refs/heads/gone\0locked");
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(tree_(BARE, "bare") + locked + tree_("/Users/m/wt/tools/main", "HEAD 2\0branch refs/heads/main")), ["/Users/m/wt/tools/gone"]);
  assert.equal(await usable({ path: BARE, name: "tools" }), "/Users/m/wt/tools/main");
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(tree_(BARE, "bare") + locked), ["/Users/m/wt/tools/gone"]);
  await assert.rejects(usable({ path: BARE, name: "tools" }), /tools/);
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(tree_(BARE, "bare") + tree_("/Users/m/wt/tools/gone", "HEAD 1\0branch refs/heads/gone\0prunable gitdir file points to non-existent location") + tree_("/Users/m/wt/tools/main", "HEAD 2\0branch refs/heads/main")));
  assert.equal(await usable({ path: BARE, name: "tools" }), "/Users/m/wt/tools/main");
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(tree_(BARE, "bare")));
  await assert.rejects(usable({ path: BARE, name: "tools" }), /tools/);
  gitReads(() => { throw new Error("spawn git ENOENT"); });
  await assert.rejects(usable({ path: BARE, name: "tools" }), /ENOENT/);
});

const clone = (path, name = path.split("/").at(-1)) => ({ path, common: `${path}/.git`, name, remotes: [] });
const pickerRows = () => globalThis.ids.filter((id) => /^clone-\d+$/.test(id ?? ""));
const typeIn = (view, text) => { globalThis.inputs.at(-1).type(text, eventCx()); draw(view); };

test("the project picker lists every clone the scan found, two clones of one name apart by their folder, and typing part of a name narrows the list", async () => {
  save(CLONES, [clone("/Users/m/Developer/web"), clone("/Users/m/forks/web"), clone("/Users/m/Developer/api"), clone("/srv/shop")]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  const labels = pickerRows().map((id) => globalThis.labels.get(id));
  assert.equal(labels.length, 4);
  assert.equal(new Set(labels).size, 4);
  const webs = labels.filter((label) => label.startsWith("web"));
  assert.equal(webs.length, 2);
  assert.ok(webs.some((label) => label.includes("~/Developer/web")) && webs.some((label) => label.includes("~/forks/web")));
  assert.ok(labels.some((label) => label.includes("/srv/shop")));
  typeIn(view, "WE");
  assert.deepEqual(pickerRows().map((id) => globalThis.labels.get(id)), webs);
  typeIn(view, "zzz");
  assert.deepEqual(pickerRows(), []);
  assert.ok(globalThis.ids.includes("glass-sidebar-clones-empty"));
});

test("a pick in the project picker, by pointer or by keyboard, offers Open worktree and New worktree, and the action starts Herdr's dialog in that clone and closes the picker", async () => {
  gitReads(() => said("false\n"));
  save(CLONES, [clone("/Users/m/Developer/web"), clone("/Users/m/Developer/api")]);
  const first = await mount("clones", { overlay: "o9" });
  draw(first.view);
  click("clone-1");
  await settle();
  draw(first.view);
  assert.match(globalThis.labels.get("glass-sidebar-clones"), /web/);
  assert.ok(globalThis.ids.includes("glass-sidebar-clones-open") && globalThis.ids.includes("glass-sidebar-clones-new"));
  assert.deepEqual(worktreeDialogs(), []);
  click("glass-sidebar-clones-new");
  assert.deepEqual(worktreeDialogs().map((o) => o.props), [{ folder: "/Users/m/Developer/web", machine: null, action: "new" }]);
  assert.deepEqual(closed, ["o9"]);
  const second = await mount("clones", { overlay: "o10" });
  draw(second.view);
  typeIn(second.view, "api");
  press(second.view, "enter");
  await settle();
  draw(second.view);
  press(second.view, "tab");
  press(second.view, "enter");
  assert.deepEqual(worktreeDialogs().at(-1).props, { folder: "/Users/m/Developer/api", machine: null, action: "new" });
  assert.deepEqual(closed, ["o9", "o10"]);
  assert.deepEqual(commands, []);
});

test("a picked clone that is a bare repo starts Herdr's dialog in its worktree", async () => {
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(`worktree ${BARE}\0bare\0\0worktree /Users/m/wt/tools/main\0HEAD 2\0branch refs/heads/main\0\0`));
  save(CLONES, [clone(BARE)]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  press(view, "enter");
  await settle();
  draw(view);
  press(view, "enter");
  assert.deepEqual(worktreeDialogs().map((o) => o.props), [{ folder: "/Users/m/wt/tools/main", machine: null, action: "open" }]);
});

test("in the project picker the arrows move the highlight among the shown clones and Enter picks the highlighted one", async () => {
  gitReads(() => said("false\n"));
  save(CLONES, [clone("/Users/m/a"), clone("/Users/m/b"), clone("/Users/m/c")]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  press(view, "down");
  press(view, "enter");
  await settle();
  draw(view);
  assert.deepEqual(textsIn(globalThis.logs.get("glass-sidebar-clones-title")), ["b"]);
});

test("a picked clone that cannot be used says why and offers no action, and Enter there starts nothing", async () => {
  gitReads((args) => args.includes("--is-bare-repository") ? said("true\n") : said(`worktree ${BARE}\0bare\0\0`));
  save(CLONES, [clone(BARE)]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  press(view, "enter");
  await settle();
  draw(view);
  assert.ok(globalThis.ids.includes("glass-sidebar-clones-reason"));
  assert.ok(!globalThis.ids.includes("glass-sidebar-clones-open") && !globalThis.ids.includes("glass-sidebar-clones-new"));
  press(view, "enter");
  assert.deepEqual(worktreeDialogs(), []);
  assert.deepEqual(closed, []);
});

test("the project picker says so in place of a list when the scan has not finished, and says something else when it found no clone", async () => {
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  assert.deepEqual(pickerRows(), []);
  const waiting = textsIn(globalThis.logs.get("glass-sidebar-clones-empty")).join("");
  assert.ok(waiting);
  save(CLONES, []);
  draw(view);
  assert.deepEqual(pickerRows(), []);
  const none = textsIn(globalThis.logs.get("glass-sidebar-clones-empty")).join("");
  assert.ok(none);
  assert.notEqual(none, waiting);
});

test("Escape or a press outside closes the project picker and opens nothing", async () => {
  save(CLONES, [clone("/Users/m/a")]);
  const first = await mount("clones", { overlay: "o9" });
  draw(first.view);
  press(first.view, "escape");
  assert.deepEqual(closed, ["o9"]);
  const second = await mount("clones", { overlay: "o10" });
  draw(second.view);
  globalThis.outs.get("glass-sidebar-clones")({}, eventCx());
  assert.deepEqual(closed, ["o9", "o10"]);
  assert.deepEqual(overlays, []);
});

test("the clone scan shares an empty list once a scan succeeds, so the picker can tell an empty scan from one that has not finished, and a failed scan shares nothing", async () => {
  cloneList = "";
  const done = await mount();
  await done.tick();
  assert.deepEqual(store.get(CLONES), []);
  store = new Map();
  globalThis.host.scan = async () => ({ code: 1, stdout: "", stderr: "find: failed" });
  const failed = await mount();
  await failed.tick();
  assert.equal(store.has(CLONES), false);
});

test("nothing but the bare check and the worktree list reaches git when an action runs from the menu on a clone, or a normal or bare clone is picked in the picker", async () => {
  const tree_ = (path, extra) => `worktree ${path}\0${extra}\0\0`;
  gitReads((args, options) => args.includes("--is-bare-repository") ? said(options.cwd === BARE ? "true\n" : "false\n") : said(tree_(BARE, "bare") + tree_("/Users/m/wt/tools/main", "HEAD 2\0branch refs/heads/main")));
  const calls = everyGit();
  const { view } = await withClone();
  store.set(PROJECT, "web");
  for (const action of ["worktree-open", "worktree-new"]) {
    draw(view);
    click(WT_BUTTON);
    draw(view);
    const before = calls.length;
    click(action);
    await settle();
    assert.deepEqual(calls.slice(before), ["rev-parse --is-bare-repository"], action);
  }
  assert.deepEqual(worktreeDialogs().map((o) => o.props.action), ["open", "new"]);
  save(CLONES, [clone("/Users/m/Developer/web"), clone(BARE)]);
  for (const [name, expected] of [["web", ["rev-parse --is-bare-repository"]], ["tools", ["rev-parse --is-bare-repository", "worktree list --porcelain -z"]]]) {
    const picked = await mount("clones", { overlay: `o-${name}` });
    draw(picked.view);
    const row = pickerRows().find((id) => globalThis.labels.get(id).startsWith(name));
    const before = calls.length;
    click(row);
    await settle();
    assert.deepEqual(calls.slice(before), expected, name);
  }
});

test("when the current project goes away while the worktree menu is open, the menu shuts and the keyboard is no longer caught by it", async () => {
  const { view, focus } = await projectFixture();
  focus.focus();
  draw(view);
  press(view, "down");
  press(view, "down");
  press(view, "enter");
  assert.deepEqual(menuShown(), MENU);
  store.set(PROJECT, "nothing-here");
  draw(view);
  assert.deepEqual(menuShown(), []);
  assert.doesNotMatch(globalThis.labels.get(WT_BUTTON), /expanded/);
  press(view, "escape");
  assert.deepEqual(commands.at(-1), ["pane.go", { direction: "right" }]);
  assert.deepEqual(overlays, []);
});

test("typing in the project picker scrolls back to the first row, which it highlights", async () => {
  save(CLONES, [clone("/Users/m/a"), clone("/Users/m/b"), clone("/Users/m/c")]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  press(view, "down");
  press(view, "down");
  assert.notEqual(globalThis.scrolled.at(-1), 0);
  typeIn(view, "/");
  assert.equal(globalThis.scrolled.at(-1), 0);
  assert.ok(globalThis.logs.get("clone-0").some(([k]) => k === "aria_active_descendant"));
});

test("the project picker shows a clone's name and folder, and git's reason, with control and invisible characters removed", async () => {
  const hidden = /[\p{Cc}\p{Cf}]/u;
  gitReads(() => said("fatal: \u001b[31mnot\u202e a repo\n\u0007", 128));
  save(CLONES, [clone("/Users/m/odd\u202eone\nhere", "odd\u202eone\u0007")]);
  const { view } = await mount("clones", { overlay: "o9" });
  draw(view);
  assert.ok(globalThis.labels.get("clone-0").includes("odd"));
  assert.doesNotMatch(globalThis.labels.get("clone-0"), hidden);
  assert.ok(globalThis.texts.every(([, text]) => !hidden.test(text)));
  press(view, "enter");
  await settle();
  draw(view);
  const reason = textsIn(globalThis.logs.get("glass-sidebar-clones-reason")).join("");
  assert.match(reason, /not/);
  assert.doesNotMatch(reason, hidden);
  assert.ok(globalThis.texts.every(([, text]) => !hidden.test(text)));
});

const { Kept, REMEMBERED, markInk, remembered, save: saveShared, spans, stampOf } = await import("../mods/glass-sidebar/model.js");
const SCREEN = 600;
const ROWS = "glass-sidebar-rows";
const loaded = (n, extra = () => ({})) => ({ me: "mike", mine: Array.from({ length: n }, (_, i) => saved(1000 + i, extra(i))), review: [], total: { mine: n, review: 0 }, done: { mine: true, review: true } });
const childrenOf = (id) => globalThis.logs.get(id).find(([k]) => k === "children")[1];
const skips = (id) => childrenOf(id).map((el) => el.__log).filter((log) => log.some(([k, a]) => k === "id" && String(a).startsWith(`${id}-skip-`)))
  .map((log) => log.find(([k]) => k === "h")[1]);
const handlerOf = (id, name) => globalThis.logs.get(id).find(([k]) => k === name)?.[1];
const counting = () => { const cx = { notified: 0, notify() { cx.notified++; }, stop_propagation() {} }; return cx; };
const work = (view) => ({ kept: Object.fromEntries(Object.entries(view.kept).map(([k, v]) => [k, v.made])), dressed: view.dressed, matched: view.matches.made });
const freshCopies = () => { globalThis.host.shared = (key) => structuredClone(store.get(key)); };

test("spans draws every entry that meets the window, folds each run of the others into one gap of their heights and the gaps between them, and draws a kept entry wherever it is", () => {
  const sizes = [26, 28, 74, 74, 74, 74, 74, 28, 52, 52, 20];
  const plan = spans(sizes, 4, 100, 250);
  assert.deepEqual(plan.filter((p) => typeof p === "number"), [2, 3, 4]);
  assert.deepEqual(plan.filter((p) => typeof p !== "number"), [{ at: 0, h: 26 + 4 + 28 }, { at: 5, h: 74 + 4 + 74 + 4 + 28 + 4 + 52 + 4 + 52 + 4 + 20 }]);
  const kept = spans(sizes, 4, 100, 250, new Set([9]));
  assert.deepEqual(kept, [{ at: 0, h: 58 }, 2, 3, 4, { at: 5, h: 74 + 4 + 74 + 4 + 28 + 4 + 52 }, 9, { at: 10, h: 20 }]);
  for (const [from, to] of [[-500, -1], [0, 10], [100, 101], [400, 900], [2000, 3000], [-Infinity, Infinity]]) {
    let y = 0;
    const tops = [], drawn = spans(sizes, 4, from, to, new Set([1]));
    for (const p of drawn) {
      if (typeof p === "number") tops[p] = y;
      y += (typeof p === "number" ? sizes[p] : p.h) + 4;
    }
    assert.equal(y, sizes.reduce((sum, h) => sum + h + 4, 0), `${from} ${to}`);
    tops.forEach((top, i) => assert.equal(top, sizes.slice(0, i).reduce((sum, h) => sum + h + 4, 0), `${from} ${to} ${i}`));
  }
  assert.deepEqual(spans(sizes, 4, -Infinity, Infinity), sizes.map((_, i) => i));
  assert.deepEqual(spans([], 4, 0, 100), []);
});

test("Kept reads and makes its value only on its first use and when the stamp moves, and a make that is stopped keeps nothing", () => {
  let calls = 0, reads = 0, stop = false;
  const kept = new Kept((raw) => { if (stop) throw new Error("stopped"); return { calls: ++calls, raw }; });
  const read = (raw) => () => { reads++; return raw; };
  const first = kept.of(0, read({ a: [1, 2] }));
  assert.equal(kept.of(0, read({ a: [9] })), first);
  assert.equal(reads, 1);
  const second = kept.of(1, read({ a: [1, 3] }));
  assert.notEqual(second, first);
  assert.deepEqual(second, { calls: 2, raw: { a: [1, 3] } });
  stop = true;
  assert.throws(() => kept.of(2, read({ a: [4] })), /stopped/);
  stop = false;
  assert.deepEqual(kept.of(2, read({ a: [4] })), { calls: 3, raw: { a: [4] } });
  assert.equal(kept.of(2, read(null)).calls, 3);
  assert.equal(kept.made, 3);
  assert.equal(reads, 4);
});

test("remembered makes a value once for each set of arguments, makes it anew for new arguments, starts over once it holds its most, and a make that throws keeps nothing", () => {
  let made = 0, stop = false;
  const pair = remembered((a, b) => { if (stop) throw new Error("stopped"); made++; return { a, b }; }, 3);
  const first = pair("x", 1);
  assert.equal(pair("x", 1), first);
  assert.equal(made, 1);
  assert.deepEqual(pair("x", 2), { a: "x", b: 2 });
  assert.deepEqual(pair("y", 1), { a: "y", b: 1 });
  assert.equal(pair("x", 1), first);
  assert.equal(made, 3);
  pair("z", 0);
  assert.equal(made, 4);
  const again = pair("x", 1);
  assert.notEqual(again, first);
  assert.deepEqual(again, first);
  assert.equal(made, 5);
  stop = true;
  assert.throws(() => pair("w", 9), /stopped/);
  stop = false;
  assert.deepEqual(pair("w", 9), { a: "w", b: 9 });
  assert.equal(made, 6);
  let count = 0;
  const one = remembered((n) => ++count);
  for (let i = 0; i < REMEMBERED; i++) one(i);
  assert.equal(one(0), 1);
  one(REMEMBERED);
  assert.equal(one(0), REMEMBERED + 2);
});

test("remembered never gives one argument list the result it kept for another", () => {
  const kind = remembered(arg => typeof arg);
  kind(null);
  assert.equal(kind(undefined), "undefined");
  const asked = remembered((...args) => ({ args }));
  const object = { a: 1 }, other = { a: 1 };
  const lists = [[null], [undefined], [""], [], [1], ["1"], ["a\0b"], ["a", "b"], [object], [other], [0], [-0], [NaN], ["a", undefined], ["a"]];
  const first = lists.map(args => asked(...args));
  assert.equal(new Set(first).size, lists.length);
  first.forEach(({ args }, i) => assert.ok(args.length === lists[i].length && args.every((arg, j) => Object.is(arg, lists[i][j])), String(i)));
  lists.forEach((args, i) => assert.equal(asked(...args), first[i], String(i)));
  assert.equal(asked(NaN), first[12]);
});

test("remembered still starts over once it holds its most results", () => {
  let made = 0;
  const one = remembered(() => ++made, 2);
  one(null);
  one(undefined);
  assert.equal(one(null), 1);
  one("");
  assert.equal(made, 3);
  assert.equal(one(null), 4);
  assert.equal(one(""), 3);
  assert.equal(one(undefined), 5);
});

test("a mark's ink and a face's initials follow the colour and the name they are asked for, whatever was asked before", () => {
  assert.equal(markInk("#ffffff"), "#000000");
  assert.equal(markInk("#000000"), "#ffffff");
  assert.equal(markInk("#ffffff"), "#000000");
  for (const missing of [undefined, null, "", "white"]) assert.equal(markInk(missing), "#ffffff", String(missing));
  assert.equal(initials("ada-lovelace"), "AL");
  assert.equal(initials("bob"), "B");
  assert.equal(initials("ada-lovelace"), "AL");
});

test("plain gives the same text whether or not the text needs any cleaning or cutting", () => {
  for (const [text, max, want] of [
    ["fix the login bug", 80, "fix the login bug"], ["abc", 3, "abc"], ["abcd", 3, "ab\u2026"], ["ab", 1, "\u2026"], ["a  b", 80, "a b"], [" a", 80, "a"], ["a ", 80, "a"],
    ["a\tb", 80, "a b"], ["a\u00a0b", 80, "a b"], ["a\u200db", 80, "ab"], ["a\u0007b", 80, "a b"], ["\u2728 x", 3, "\u2728 x"], ["\u{1F600}\u{1F600}", 2, "\u{1F600}\u{1F600}"],
    ["\u{1F600}\u{1F600}\u{1F600}", 2, "\u{1F600}\u2026"], ["ab cd", 4, "ab\u2026"], [42, 10, "42"], [null, 10, ""], [undefined, 10, ""], ["abc", undefined, "abc"], ["abc", Infinity, "abc"],
    ["a\u2028b", 80, "a b"], ["a\u202eb", 80, "ab"], ["a\ufeffb", 80, "ab"], ["\ufeff", 80, ""], ["a\ud800b", 80, "a\ud800b"], ["\udc00", 80, "\udc00"],
  ]) assert.equal(plain(text, max), want, JSON.stringify([text, max]));
});

test("a mounted view draws a renamed reviewer's new initials in the next draw", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada-lovelace", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.match(JSON.stringify(globalThis.logs.get(`${CARD}-face-0`)), /"child","AL"\]/);
  prs.feature = [open(412, { latestReviews: [review("bob-ross", "APPROVED")] })];
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  const face = JSON.stringify(globalThis.logs.get(`${CARD}-face-0`));
  assert.match(face, /"child","BR"\]/);
  assert.doesNotMatch(face, /"AL"/);
});

test("a mounted view draws its reviewer rings in the new theme's tones in the next draw after the theme changes, and back again", async () => {
  prs.feature = [open(412, { latestReviews: [review("ada", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  for (const name of ["light", "dark", "light"]) {
    const colors = glass(name);
    globalThis.host.theme = () => colors;
    draw(view);
    assert.equal(globalThis.logs.get(`${CARD}-face-0-ring`).find(([k]) => k === "border_color")[1], ringTone(colors, { name: "ada", state: "approved" }), name);
  }
  assert.notEqual(ringTone(glass("light"), { state: "approved" }), ringTone(glass("dark"), { state: "approved" }));
});

test("a mounted view draws a usage ring to its new percent in the next draw after the percent changes, and back again", async () => {
  paintStub();
  try {
    const { view } = await mount();
    for (const percent of [86, 30, 86]) {
      store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent, color: WEEK.color, reset: WEEK.reset, week: { ...WEEK, percent } }] });
      draw(view);
      const parts = ringParts("usage-0"), { points } = traced(call(parts.arcs[0], "path"), parts.size);
      assert.ok(Math.abs(degrees(points.at(-1), parts.size) - percent * 3.6) < 1e-2, String(percent));
    }
  } finally {
    delete globalThis.window;
  }
});

test("save writes a saved value and moves only that key's stamp, and a missing or broken stamp reads as 0", () => {
  store.set(STAMPS, { [SEARCH]: 4, [PULLS]: "x" });
  saveShared(SEARCH, { me: "mike" });
  assert.deepEqual(store.get(SEARCH), { me: "mike" });
  assert.equal(stampOf(SEARCH), 5);
  assert.equal(stampOf(PULLS), 0);
  assert.equal(stampOf(DETAILS), 0);
  for (const broken of [null, [], "stamps", 7, { [SEARCH]: 1.5 }, { [SEARCH]: -1 }, { [SEARCH]: Number.MAX_SAFE_INTEGER }, { [SEARCH]: 2 ** 53 }]) assert.equal(stampOf(SEARCH, broken), 0, JSON.stringify(broken));
  assert.equal(stampOf(SEARCH, { [SEARCH]: Number.MAX_SAFE_INTEGER - 1 }), Number.MAX_SAFE_INTEGER - 1);
  saveShared(PULLS, { a: 1 });
  assert.equal(stampOf(PULLS), 1);
  assert.equal(stampOf(SEARCH), 5);
  assert.deepEqual(writes, [SEARCH, STAMPS, PULLS, STAMPS]);
});

test("a redraw where only a pane, an agent or the focus changed cleans, dresses and matches clones for no saved pull request again, even when Herdr hands over a fresh copy of the saved data", async () => {
  freshCopies();
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  save(SEARCH, loaded(30, (i) => ({ reviewers: [{ name: `r${i}`, state: "approved" }], branch: `b${i}` })));
  save(CLONES, [{ path: "/Users/m/web", common: "/Users/m/web/.git", name: "web", remotes: [{ name: "origin", repo: "acme/web" }] }]);
  save(AVATARS, { r1: { next: NOW + 1, kind: "png" } });
  save(DETAILS, { [urlOf(1001)]: { threads: 2, behind: 1, addressed: null } });
  draw(view);
  const before = work(view);
  assert.ok(before.dressed >= 31 && before.matched > 0, JSON.stringify(before));
  const cards = view.data().data.feed;
  livePanes = livePanes.map((p) => ({ ...p, focused: p.pane === "p1", title: p.pane === "p3" ? "write more docs" : p.title }));
  liveAgents = liveAgents.map((a) => ({ ...a, since: a.since === null ? NOW - 1000 : a.since - 1000 }));
  livePanes.push(pane("p8", "a1", { status: "blocked", title: "a new agent", program: agent() }));
  liveAgents.push({ pane: "p8", address: "a-p8", since: NOW });
  draw(view);
  draw(view);
  assert.deepEqual(work(view), before);
  const again = view.data().data.feed;
  for (const card of cards) assert.equal(again.find((c) => c.key === card.key).pr, card.pr, card.key);
  assert.equal(drawnTitle(AGENT("p8")), "a new agent");
});

test("a change to the saved search, pull requests, avatars, details or clones shows on the next draw, exactly as a sidebar that starts with it draws it", async () => {
  freshCopies();
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  const web = { path: "/Users/m/web", common: "/Users/m/web/.git", name: "web", remotes: [{ name: "origin", repo: "acme/web" }] };
  save(SEARCH, loaded(3, () => ({ branch: "fix", reviewers: [{ name: "ann", state: "commented" }] })));
  save(CLONES, [web]);
  draw(view);
  const id = away(1001), label = () => globalThis.labels.get(id);
  const flat = (v) => (typeof v === "function" ? (v.__log ? flat(v.__log) : null) : Array.isArray(v) ? v.map(flat) : v);
  const drawing = () => JSON.stringify(flat([globalThis.logs.get(id), globalThis.logs.get(CARD)]));
  assert.ok(label().includes(WORKTREE));
  const same = async () => {
    const was = drawing();
    const fresh = (await mount()).view;
    draw(fresh);
    assert.equal(drawing(), was);
    draw(view);
    assert.equal(drawing(), was);
  };
  const steps = [
    () => save(SEARCH, loaded(3, (i) => ({ branch: "fix", title: `Renamed ${i}`, reviewers: [{ name: "ann", state: "commented" }] }))),
    () => save(DETAILS, { [urlOf(1001)]: { threads: 3, behind: 2, addressed: ["ann"] } }),
    () => save(AVATARS, { ann: { next: NOW + 1, kind: "png" } }),
    () => save(CLONES, []),
    () => save(PULLS, { [FEATURE_PR]: { number: 412, draft: true, title: "Port the parser again", reviewers: [] } }),
  ];
  for (const change of steps) {
    const was = drawing();
    change();
    draw(view);
    assert.notEqual(drawing(), was, String(change));
    await same();
  }
  assert.ok(!label().includes(WORKTREE));
  assert.ok(textsIn(globalThis.logs.get(id)).includes("Renamed 1"));
  assert.ok(textsIn(globalThis.logs.get(CARD)).includes("Port the parser again"));
});

const SAVED_KEYS = [AVATARS, DETAILS, PULLS, SEARCH, CLONES];
const freshHost = () => {
  freshCopies();
  for (const name of ["panes", "spaces", "agents", "terminals", "machines"]) {
    const read = globalThis.host[name];
    globalThis.host[name] = () => structuredClone(read());
  }
};
const savedReads = (keys) => {
  const seen = [], read = globalThis.host.shared;
  globalThis.host.shared = (key) => { if (keys.includes(key)) seen.push(key); return read(key); };
  return seen;
};
const stopOnce = (key) => {
  const read = globalThis.host.shared;
  let armed = true;
  globalThis.host.shared = (k) => { if (k === key && armed) { armed = false; throw new Error("interrupted"); } return read(k); };
};
const stepsOf = (view) => ({ gathered: view.gathered, grouped: view.grouped, ...work(view) });
const newAgent = (title = "a new agent") => {
  livePanes.push(pane("p8", "a1", { status: "blocked", title, program: agent() }));
  liveAgents.push({ pane: "p8", address: "a-p8", since: NOW });
};
const loadedSidebar = async () => {
  freshHost();
  prs.feature = [open(412)];
  const mounted = await mount();
  await mounted.tick();
  save(SEARCH, loaded(30, (i) => ({ reviewers: [{ name: `r${i}`, state: "approved" }], branch: `b${i}` })));
  save(CLONES, [{ path: "/Users/m/web", common: "/Users/m/web/.git", name: "web", remotes: [{ name: "origin", repo: "acme/web" }] }]);
  save(AVATARS, { r1: { next: NOW + 1, kind: "png" } });
  save(DETAILS, { [urlOf(1001)]: { threads: 2, behind: 1, addressed: null } });
  draw(mounted.view);
  return mounted;
};

test("a draw for which no saved value changed reads none of the saved pull requests, search, details, avatars or clones, so it turns none of them into text, and a save is read once by the next draw", async () => {
  const { view } = await loadedSidebar();
  const seen = savedReads(SAVED_KEYS);
  newAgent();
  draw(view);
  livePanes = livePanes.map((p) => ({ ...p, focused: p.pane === "p8" }));
  draw(view);
  draw(view);
  assert.deepEqual(seen, []);
  assert.equal(drawnTitle(AGENT("p8")), "a new agent");
  save(SEARCH, loaded(30, (i) => ({ title: `Renamed ${i}`, branch: `b${i}` })));
  draw(view);
  draw(view);
  assert.deepEqual(seen, [SEARCH]);
  assert.ok(textsIn(globalThis.logs.get(away(1001))).includes("Renamed 1"));
});

test("a draw for which no pane, space, agent, machine, checkout or saved value changed gathers, sorts and arranges no card again, even when Herdr hands over fresh copies, and a change shows on the next draw", async () => {
  const { view } = await loadedSidebar();
  const before = stepsOf(view);
  assert.ok(before.gathered > 0 && before.grouped > 0, JSON.stringify(before));
  draw(view);
  draw(view);
  assert.deepEqual(stepsOf(view), before);
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "blocked" } : p));
  draw(view);
  assert.equal(view.gathered, before.gathered + 1);
  assert.ok(globalThis.labels.get(CARD).startsWith(REASON.needs), globalThis.labels.get(CARD));
  const moved = stepsOf(view);
  assert.ok(globalThis.ids.includes(away(1001)));
  store.set(FILTER, "review");
  draw(view);
  assert.equal(view.gathered, moved.gathered);
  assert.ok(view.grouped > moved.grouped);
  assert.ok(!globalThis.ids.includes(away(1001)));
  assert.ok(globalThis.ids.includes(CARD));
  const filtered = stepsOf(view);
  draw(view);
  assert.deepEqual(stepsOf(view), filtered);
});

test("a draw stopped after its cards were gathered and arranged leaves them for the next draw, which repeats no step and shows the current cards", async () => {
  const { view } = await loadedSidebar();
  newAgent();
  stopOnce("usage.rings");
  assert.throws(() => draw(view), /interrupted/);
  const done = stepsOf(view);
  draw(view);
  assert.deepEqual(stepsOf(view), done);
  assert.equal(drawnTitle(AGENT("p8")), "a new agent");
});

test("on draws that reuse the kept cards, the rings still open the Usage window by click in the list, the rail and the hover overlay and by Enter and Space in the list and the rail, with no card gathered again, no saved value read and no shared write", async () => {
  store.set("usage.rings", TWO_RINGS);
  for (const [mode, rail, id] of RING_GROUPS) {
    shownLayout = tree(rail ? RAIL : {});
    freshHost();
    prs.feature = [open(412)];
    const { view, focus, tick } = await mount(mode, { overlay: "o1" });
    await tick();
    save(SEARCH, loaded(30, (i) => ({ reviewers: [{ name: `r${i}`, state: "approved" }], branch: `b${i}` })));
    if (mode === "list") focus.focus();
    draw(view);
    draw(view);
    const steps = stepsOf(view), seen = savedReads(SAVED_KEYS), kept = JSON.stringify([...store]);
    assert.ok(steps.gathered > 0, `${mode} ${id}`);
    commands = [];
    draw(view);
    globalThis.clicks.get(id)(null, eventCx());
    assert.deepEqual(commands, [["usage.window", undefined]], `${mode} ${id}`);
    if (mode === "list") {
      for (let i = 0; i < 200 && view.stops[view.at]?.id !== id; i++) press(view, "down");
      assert.equal(view.stops.at(-1).id, id, `${mode} ${id}`);
      assert.equal(view.stops[view.at].id, id, `${mode} ${id}`);
      press(view, "enter");
      press(view, "space");
      assert.deepEqual(commands, [["usage.window", undefined], ["usage.window", undefined], ["usage.window", undefined]], `${mode} ${id}`);
    }
    assert.deepEqual(stepsOf(view), steps, `${mode} ${id}`);
    assert.deepEqual(seen, [], `${mode} ${id}`);
    assert.equal(JSON.stringify([...store]), kept, `${mode} ${id}`);
  }
});

test("a draw stopped while it reads a changed saved value keeps the old value for nothing, so the next draw reads it, shows it and makes no other saved value again", async () => {
  const { view } = await loadedSidebar();
  const before = work(view).kept;
  save(SEARCH, loaded(30, (i) => ({ title: `Renamed ${i}`, branch: `b${i}` })));
  stopOnce(SEARCH);
  assert.throws(() => draw(view), /interrupted/);
  draw(view);
  assert.deepEqual(work(view).kept, { ...before, search: before.search + 1 });
  assert.ok(textsIn(globalThis.logs.get(away(1001))).includes("Renamed 1"));
});

test("a draw stopped in the middle of gathering keeps no half-made cards, so the next draw gathers once and shows the current cards", async () => {
  const { view } = await loadedSidebar();
  const before = view.gathered, of = view.matches.homes.bind(view.matches);
  let armed = true;
  view.matches.homes = (...args) => { if (armed) { armed = false; throw new Error("interrupted"); } return of(...args); };
  newAgent("gathered after a stop");
  assert.throws(() => draw(view), /interrupted/);
  assert.equal(view.gathered, before);
  draw(view);
  draw(view);
  assert.equal(view.gathered, before + 1);
  assert.equal(drawnTitle(AGENT("p8")), "gathered after a stop");
});

test("a git or worktree read that finds what the sidebar already knows asks for no redraw and writes no shared value, and one that finds a change asks for one", async () => {
  prs.feature = [open(412)];
  const { view, tick, cx } = await mount();
  await tick();
  await tick();
  await tick();
  draw(view);
  let asked = 0;
  cx.notify = () => { asked++; };
  const wrote = writes.length, read = looks.length;
  for (const n of [1, 2]) {
    Date.now = () => NOW + n * RETRY;
    draw(view);
    await tick();
  }
  assert.ok(looks.slice(read).some(([, args]) => args[0] === "worktree"));
  assert.equal(asked, 0);
  assert.deepEqual(writes.slice(wrote), []);
  const gathered = view.gathered;
  draw(view);
  assert.equal(view.gathered, gathered);
  repos["/r/shop/other"] = { top: "/wt/shop/other", dir: "/r/shop/.git/worktrees/other", common: "/r/shop/.git", head: "refs/heads/other" };
  Date.now = () => NOW + 3 * RETRY;
  draw(view);
  assert.equal(view.gathered, gathered);
  await tick();
  assert.ok(asked > 0);
  draw(view);
  assert.equal(view.gathered, gathered + 1);
});

test("with nothing else changing, a shown age reads its new value after a minute through at most one redraw a minute, and no redraw comes while the window is hidden", async () => {
  const { view, tick, cx } = await mount();
  await tick();
  draw(view);
  const id = AGENT("p1"), shown = () => textsIn(globalThis.logs.get(id));
  assert.ok(shown().includes(age(5 * 60000)), JSON.stringify(shown()));
  let asked = 0;
  cx.notify = () => { asked++; };
  Date.now = () => NOW + 30000;
  await tick();
  assert.equal(asked, 0);
  Date.now = () => NOW + 60000;
  await tick();
  assert.equal(asked, 1);
  draw(view);
  await tick();
  assert.equal(asked, 1);
  assert.ok(shown().includes(age(6 * 60000)), JSON.stringify(shown()));
  shownWindow = { ...shownWindow, visible: false };
  Date.now = () => NOW + 5 * 60000;
  await tick();
  assert.equal(asked, 1);
  shownWindow = { ...shownWindow, visible: true };
  await tick();
  assert.equal(asked, 2);
});

const asksAt = async (tick, cx, seconds) => {
  let asked = 0;
  cx.notify = () => { asked++; };
  const times = [];
  for (const s of seconds) {
    Date.now = () => NOW + s * 1000;
    const was = asked;
    await tick();
    if (asked > was) times.push(s);
  }
  return times;
};

test("while every draw is stopped the sidebar asks again about every ten seconds, not every second, from its first draw on, and once a draw finishes it asks at most once a minute, with nothing asked while the window is hidden", async () => {
  const { view, tick, cx } = await mount();
  await tick();
  const read = globalThis.host.shared;
  globalThis.host.shared = (key) => { if (key === "usage.rings") throw new Error("interrupted"); return read(key); };
  assert.throws(() => draw(view), /interrupted/);
  const seconds = Array.from({ length: 25 }, (_, i) => i + 1);
  let n = 0;
  const stopping = async (s) => { const times = await asksAt(tick, cx, [s]); if (times.length) { n++; assert.throws(() => draw(view), /interrupted/); } return times; };
  const asked = [];
  for (const s of seconds) asked.push(...await stopping(s));
  assert.deepEqual(asked, [10, 20]);
  assert.equal(n, 2);
  shownWindow = { ...shownWindow, visible: false };
  assert.deepEqual(await asksAt(tick, cx, [40, 60]), []);
  shownWindow = { ...shownWindow, visible: true };
  assert.deepEqual(await asksAt(tick, cx, [61]), [61]);
  globalThis.host.shared = read;
  draw(view);
  assert.deepEqual(await asksAt(tick, cx, [62, 70, 80, 100, 120, 121]), [121]);
});

test("the rail and the hover overlay draw again after a minute with nothing else changing, so the rail's spoken waiting time and the overlay's card read their later value", async () => {
  const waitingCard = { me: "mike", mine: [], review: [saved(5, { author: "dee", requested: NOW - 5 * 60000 })], total: { mine: 0, review: 1 }, done: { mine: true, review: true } };
  for (const [part, id] of [["list", `rail-pr-${JSON.stringify([urlOf(5)])}`], ["peek", away(5)]]) {
    shownLayout = tree(RAIL);
    save(SEARCH, waitingCard);
    const { view, tick, cx } = await mount(part, part === "peek" ? { overlay: "o1" } : {});
    await tick();
    save(SEARCH, waitingCard);
    Date.now = () => NOW;
    draw(view);
    assert.ok(waitedFor(id, 5 * 60000), `${part} ${globalThis.labels.get(id)}`);
    assert.deepEqual(await asksAt(tick, cx, [30, 59, 60]), [60], part);
    draw(view);
    assert.ok(waitedFor(id, 6 * 60000), `${part} ${globalThis.labels.get(id)}`);
    assert.deepEqual(await asksAt(tick, cx, [61, 90]), [], part);
  }
});

test("a draw Herdr stops after a finished one is asked again ten seconds after the stopped draw, not a minute after the finished one", async () => {
  const { view, tick, cx } = await mount();
  await tick();
  Date.now = () => NOW;
  draw(view);
  const read = globalThis.host.shared;
  globalThis.host.shared = (key) => { if (key === "usage.rings") throw new Error("interrupted"); return read(key); };
  Date.now = () => NOW + 30000;
  assert.throws(() => draw(view), /interrupted/);
  globalThis.host.shared = read;
  assert.deepEqual(await asksAt(tick, cx, [31, 35, 39, 40]), [40]);
});

test("the clone picker reads, cleans and sorts the saved clones only when their count moved, and shows a later save", async () => {
  freshCopies();
  const clone = (name) => ({ path: `/Users/m/${name}`, common: `/Users/m/${name}/.git`, name, remotes: [] });
  save(CLONES, [clone("web"), clone("api")]);
  const { view } = await mount("clones");
  draw(view);
  const seen = savedReads([CLONES]);
  draw(view);
  draw(view);
  assert.deepEqual(seen, []);
  assert.deepEqual(globalThis.texts.filter(([id]) => /^clone-\d+-name$/.test(id ?? "")).map(([, t]) => t), ["api", "web"]);
  save(CLONES, [clone("web"), clone("api"), clone("blog")]);
  draw(view);
  draw(view);
  assert.deepEqual(seen, [CLONES]);
  assert.deepEqual(globalThis.texts.filter(([id]) => /^clone-\d+-name$/.test(id ?? "")).map(([, t]) => t), ["api", "blog", "web"]);
});

test("a branch change in a folder that holds a pane asks for a redraw once git reads it, and the next draw has the checkout on the new branch", async () => {
  const { view, tick, cx } = await mount();
  await tick();
  draw(view);
  let asked = 0;
  cx.notify = () => { asked++; };
  repos["/wt/shop/feature"].head = "refs/heads/other";
  livePanes = livePanes.map((p) => (p.cwd === "/wt/shop/feature" ? { ...p, branch: "other" } : p));
  draw(view);
  await tick();
  assert.equal(asked, 1);
  draw(view);
  assert.equal(view.data().data.checkouts.find((e) => e.checkout.id === TREE).checkout.branch, "other");
});

test("a sidebar whose saved state holds no counts, a damaged count or one too large to raise draws what is saved and shows each later save", async () => {
  for (const stamps of [undefined, "broken", { [SEARCH]: -3 }, { [SEARCH]: 1.5 }, { [SEARCH]: Number.MAX_SAFE_INTEGER }, { [SEARCH]: 2 ** 53 }]) {
    store.clear();
    store.set(SEARCH, loaded(3));
    if (stamps !== undefined) store.set(STAMPS, stamps);
    const { view } = await mount();
    draw(view);
    assert.ok(textsIn(globalThis.logs.get(away(1001))).includes("Saved 1001"), JSON.stringify(stamps));
    for (const name of ["Renamed", "Again"]) {
      saveShared(SEARCH, loaded(3, (i) => ({ title: `${name} ${i}` })));
      draw(view);
      assert.ok(textsIn(globalThis.logs.get(away(1001))).includes(`${name} 1`), `${JSON.stringify(stamps)} ${name}`);
    }
  }
});

test("the list draws about the same number of cards in full with 300 loaded pull requests as with 30, all of them from what is on screen", async () => {
  globalThis.viewport = SCREEN;
  const counted = async (n) => {
    const { view } = await mount();
    save(SEARCH, loaded(n));
    draw(view);
    return { cards: cardIds().length, built: globalThis.ids.length };
  };
  const few = await counted(30), many = await counted(300);
  assert.ok(few.cards > 0 && few.cards < 30, JSON.stringify(few));
  assert.equal(many.cards, few.cards);
  assert.ok(Math.abs(many.built - few.built) <= 2, `${few.built} ${many.built}`);
  globalThis.viewport = SCREEN * 2;
  const taller = await counted(300);
  assert.ok(taller.cards > few.cards && taller.cards < 300, JSON.stringify(taller));
});

test("the rail and the hover overlay draw about the same number of tiles and cards in full with 300 loaded pull requests as with 30", async () => {
  globalThis.viewport = SCREEN;
  const counted = async (n, part, pattern) => {
    shownLayout = tree(RAIL);
    save(SEARCH, loaded(n));
    const { view } = await mount(part, part === "peek" ? { overlay: "o1" } : {});
    save(SEARCH, loaded(n));
    draw(view);
    return globalThis.ids.filter((id) => pattern.test(id ?? "")).length;
  };
  for (const [part, pattern] of [["list", /^rail-pr-\[.*\]$/], ["peek", /^card-\[.*\]$/]]) {
    const few = await counted(30, part, pattern), many = await counted(300, part, pattern);
    assert.ok(few > 0 && few < 30, `${part} ${few}`);
    assert.equal(many, few, part);
  }
});

test("scrolled down, the list draws the cards on screen in full, one gap above them for the cards it skips, and a click on one acts as before", async () => {
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = 120 * 78;
  draw(view);
  const shown = cardIds();
  assert.ok(shown.length > 0 && shown.length < 30);
  assert.ok(!globalThis.ids.includes(away(1000)) && inRow(FILTER_ROW) && inRow(WT_BUTTON) && drawnAt(ROWS, FILTER_ROW) === -1);
  const gaps = skips(ROWS);
  assert.equal(gaps.length, 2);
  assert.ok(gaps[0] > globalThis.scrollY - 420 && gaps[0] < globalThis.scrollY, String(gaps));
  const scrolls = globalThis.scrolled.length;
  save(SEARCH, loaded(300, (i) => (i < 10 || i > 250 ? { title: `Changed ${i}` } : {})));
  livePanes[0] = { ...livePanes[0], title: "fix the login bug again" };
  draw(view);
  assert.deepEqual(cardIds(), shown);
  assert.deepEqual(skips(ROWS), gaps);
  assert.equal(globalThis.scrolled.length, scrolls);
  click(shown[0]);
  assert.deepEqual(opened, [JSON.parse(shown[0].slice(5))[0]]);
  const label = globalThis.labels.get(shown[0]);
  globalThis.viewport = TALL;
  globalThis.scrollY = 0;
  draw(view);
  assert.equal(globalThis.labels.get(shown[0]), label);
});

test("the arrow keys reach every card of 120 loaded pull requests and the load button below them, each drawn in full with its neighbours and scrolled into view by its place among the drawn children", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = 400;
  const { view, focus } = await mount();
  save(SEARCH, { ...loaded(120), total: { mine: 150, review: 0 }, done: { mine: false, review: true } });
  focus.focus();
  draw(view);
  const skipped = (el) => Boolean(el?.__log.some(([k, a]) => k === "id" && String(a).startsWith(`${ROWS}-skip-`)));
  const seen = [];
  for (let moved = true; moved;) {
    const from = globalThis.tracked[0], scrolls = globalThis.scrolled.length;
    press(view, "down");
    const id = globalThis.tracked[0];
    moved = id !== from;
    if (!moved) break;
    seen.push(id);
    const at = drawnAt(ROWS, id), kids = childrenOf(ROWS);
    if (fixed(id)) {
      assert.equal(at, -1, id);
      assert.equal(globalThis.scrolled.length, scrolls, id);
      continue;
    }
    assert.ok(at >= 0, id);
    assert.equal(globalThis.scrolled.length, scrolls + 1, id);
    assert.equal(globalThis.scrolled.at(-1), at, id);
    if (/^card-\[.*\]$/.test(id)) assert.ok(!skipped(kids[at - 1]) && !skipped(kids[at + 1]), id);
  }
  assert.equal(seen.filter((id) => /^card-\[.*\]$/.test(id)).length, 120);
  assert.equal(seen.at(-1), "feed-more-mine");
  press(view, "enter");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
  for (let i = 0; i < 140; i++) press(view, "up");
  assert.deepEqual(globalThis.tracked, [FILTER_ROW]);
  assert.ok(inRow(FILTER_ROW));
});

test("scrolled away from the focused card, the list still draws it in full so the keyboard keeps it, and the project menu stays drawn while it is open", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view, focus } = await mount();
  save(SEARCH, loaded(300));
  focus.focus();
  draw(view);
  press(view, "down");
  assert.deepEqual(globalThis.tracked, [PROJECT_PILL]);
  press(view, "enter");
  assert.ok(globalThis.ids.includes(`${PROJECT_PILL}-menu`));
  globalThis.scrollY = 200 * 78;
  draw(view);
  assert.ok(globalThis.ids.includes(`${PROJECT_PILL}-menu`));
  assert.deepEqual(globalThis.tracked, [PROJECT_PILL]);
  assert.ok(inRow(PROJECT_PILL) && drawnAt(ROWS, PROJECT_PILL) === -1);
  assert.ok(skips(ROWS).length === 2);
  press(view, "escape");
  for (let i = 0; i < 3; i++) press(view, "down");
  const held = globalThis.tracked[0];
  assert.match(held, /^card-\[/);
  globalThis.scrolled = [];
  draw(view);
  assert.deepEqual(globalThis.tracked, [held]);
  assert.deepEqual(globalThis.scrolled, []);
  assert.ok(drawnAt(ROWS, held) >= 0);
});

test("folding, the filters, the project filter and the load button work over a long list as over a short one", async () => {
  globalThis.viewport = SCREEN;
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  const { view } = await mount();
  save(SEARCH, { ...loaded(200), review: [saved(5, { title: "Asked 5", author: "sam" })], total: { mine: 250, review: 1 }, done: { mine: false, review: true } });
  draw(view);
  click("away");
  draw(view);
  assert.equal(sectionOf(away(5)), "section-review");
  click("section-review");
  draw(view);
  assert.ok(!globalThis.ids.some((id) => /^card-\[/.test(id ?? "")));
  assert.deepEqual(skips(ROWS), []);
  click("away");
  click("section-review");
  click("filter-review");
  draw(view);
  assert.deepEqual(cardIds(), [away(5)]);
  click("filter-all");
  store.set("glass-sidebar.project", "nothing-here");
  draw(view);
  assert.deepEqual(cardIds(), []);
  store.set("glass-sidebar.project", "web");
  globalThis.scrollY = 200 * 78;
  draw(view);
  assert.ok(globalThis.ids.includes("feed-more-mine"));
  click("feed-more-mine");
  assert.deepEqual(store.get(MORE), { mine: "loading" });
});

test("at every scroll position, in the open sidebar and the hover overlay, the filter row is drawn above the scrolled list and outside it, and the list draws no gap at its top or its bottom end", async () => {
  globalThis.viewport = SCREEN;
  for (const part of ["list", "peek"]) {
    if (part === "peek") shownLayout = tree(RAIL);
    const { view } = await mount(part, part === "peek" ? { overlay: "o1" } : {});
    save(SEARCH, loaded(300));
    for (const y of [0, 150 * 78, 1e7]) {
      globalThis.scrollY = y;
      draw(view);
      draw(view);
      const why = `${part} ${y}`, kids = childrenOf(ROWS), skipped = (el) => el.__log.some(([k, a]) => k === "id" && String(a).startsWith(`${ROWS}-skip-`));
      assert.ok(inRow(FILTER_ROW) && inRow(WT_BUTTON) && drawnAt(ROWS, FILTER_ROW) === -1 && drawnAt(ROWS, WT_BUTTON) === -1, why);
      assert.ok(before(FILTER_ROW, cardIds()[0]), why);
      assert.ok(cardIds().length > 0, why);
      if (y === 0) assert.ok(!skipped(kids[0]), why);
      if (y === 1e7) assert.ok(!skipped(kids.at(-1)), why);
    }
  }
});

test("the project menu opens from the filter row by click while the list is scrolled far down", async () => {
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  globalThis.scrollY = 200 * 78;
  draw(view);
  click(PROJECT_PILL);
  draw(view);
  assert.ok(globalThis.ids.includes(`${PROJECT_PILL}-menu`));
});

const leadingSkip = () => childrenOf(ROWS)[0].__log.some(([k, a]) => k === "id" && String(a).startsWith(`${ROWS}-skip-`));

test("the worktree menu opens from the filter row by click while the list is scrolled far down", async () => {
  globalThis.viewport = SCREEN;
  const { view } = await projectFixture();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = 200 * 78;
  draw(view);
  assert.ok(leadingSkip() && drawnAt(ROWS, "section-blocked") === -1);
  click(WT_BUTTON);
  draw(view);
  assert.deepEqual(menuShown(), MENU);
  assert.ok(leadingSkip());
});

test("far down the list, the keyboard opens and shuts each menu in the filter row, walks to the first section heading in its fixed place with no scroll, then into the cards with a scroll to the first one, and walks back to the row", async () => {
  globalThis.viewport = SCREEN;
  const { view, focus } = await projectFixture();
  save(SEARCH, loaded(300));
  focus.focus();
  draw(view);
  globalThis.scrollY = 200 * 78;
  draw(view);
  assert.ok(leadingSkip());
  assert.deepEqual(globalThis.tracked, [FILTER_ROW]);
  globalThis.scrolled = [];
  press(view, "down");
  assert.deepEqual(globalThis.tracked, [PROJECT_PILL]);
  press(view, "enter");
  assert.ok(globalThis.ids.includes(`${PROJECT_PILL}-menu`));
  press(view, "escape");
  assert.ok(!globalThis.ids.includes(`${PROJECT_PILL}-menu`));
  press(view, "down");
  assert.deepEqual(globalThis.tracked, [WT_BUTTON]);
  press(view, "enter");
  assert.deepEqual(menuShown(), MENU);
  press(view, "escape");
  assert.deepEqual(menuShown(), []);
  assert.deepEqual(globalThis.scrolled, []);
  press(view, "down");
  const heading = globalThis.tracked[0];
  assert.ok(heading !== WT_BUTTON && stuck(heading) && drawnAt(ROWS, heading) === -1, heading);
  assert.deepEqual(globalThis.scrolled, []);
  press(view, "down");
  const card = globalThis.tracked[0];
  assert.ok(card !== heading && drawnAt(ROWS, card) >= 0, card);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, card)]);
  globalThis.scrollY = 0;
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [heading]);
  assert.ok(stuck(heading));
  assert.equal(globalThis.scrolled.length, 1);
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [WT_BUTTON]);
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [PROJECT_PILL]);
  assert.equal(globalThis.scrolled.length, 1);
});

const reserved = (id, h) => { const cx = counting(); handlerOf(id, "on_size_change")({ width: 240, height: h }, cx); return cx.notified === 0; };

test("a card's measured height replaces the guess for it, a focused card's ring is not counted, and only a height that differs asks for a redraw", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view, focus } = await mount();
  save(SEARCH, loaded(100));
  draw(view);
  const first = away(1000), cx = counting();
  handlerOf(first, "on_size_change")({ width: 240, height: 74 }, cx);
  assert.equal(cx.notified, 0);
  handlerOf(first, "on_size_change")({ width: 240, height: 80 }, cx);
  assert.equal(cx.notified, 1);
  draw(view);
  assert.ok(reserved(first, 80));
  focus.focus();
  for (let i = 0; i < 4; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [first]);
  const ring = counting();
  handlerOf(first, "on_size_change")({ width: 248, height: 80 + 8 }, ring);
  assert.equal(ring.notified, 0);
  handlerOf(first, "on_size_change")({ width: 248, height: 80 }, ring);
  assert.equal(ring.notified, 1);
});

test("a wheel turn, a pointer move or the clock asks for a redraw only when the screen nears the edge of what is drawn, and a new list height asks for one", async () => {
  globalThis.viewport = SCREEN;
  livePanes = [];
  liveSpaces = [];
  const { view, tick, cx } = await mount();
  let ticked = 0;
  cx.notify = () => ticked++;
  save(SEARCH, loaded(300));
  draw(view);
  const wheel = handlerOf(away(1000), "on_scroll_wheel"), move = handlerOf(ROWS, "on_mouse_move"), sized = handlerOf(AREA, "on_size_change");
  const turn = (y) => { const cx = counting(); wheel({ delta: { x: 0, y } }, cx); return cx.notified; };
  assert.equal(turn(-10), 0);
  assert.equal(turn(-2000), 1);
  const still = counting();
  move({}, still);
  assert.equal(still.notified, 0);
  globalThis.scrollY = 2000;
  const moved = counting();
  move({}, moved);
  assert.equal(moved.notified, 1);
  draw(view);
  const after = counting();
  handlerOf(ROWS, "on_mouse_move")({}, after);
  assert.equal(after.notified, 0);
  await tick();
  assert.equal(ticked, 0);
  globalThis.scrollY = 6000;
  await tick();
  assert.equal(ticked, 1);
  const resize = counting();
  sized({ width: 240, height: SCREEN }, resize);
  assert.equal(resize.notified, 0);
  sized({ width: 240, height: SCREEN + 200 }, resize);
  assert.equal(resize.notified, 1);
});

const focusOn = (id) => {
  livePanes = livePanes.map((p) => ({ ...p, focused: p.pane === id }));
  const at = spaceOf(id);
  liveSpaces = liveSpaces.map((sp) => ({ ...sp, active: sp.id === at }));
};
const split = () => {
  alone("p1", "s7");
  alone("p3", "s8");
  livePanes.push(pane("p0", "a1", { cwd: "/wt/shop/feature", branch: "feature" }));
};
const S1_TREE = `s1:${TREE}`;
const FAR = 300 * 78;
const P1 = "card-space:s7";
const shopParts = () => globalThis.ids.filter((id) => ["repo-s1", `line-${MAIN_LINE}`, `line-${S1_TREE}`].includes(id));

test("opened, the list scrolls only as far as the bottom of the selected card below the screen, so the whole card shows", async () => {
  split();
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  const parts = shopParts();
  assert.deepEqual(parts, ["repo-s1", `line-${MAIN_LINE}`, `line-${S1_TREE}`]);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
  assert.ok(drawnAt(ROWS, "repo-s1") < drawnAt(ROWS, `line-${S1_TREE}`));
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
});

test("when the focused pane moves to a card above the screen, the list scrolls that card into view once, and no redraw, tick, data refresh or new height scrolls it again, also after scrolling away", async () => {
  split();
  globalThis.viewport = SCREEN;
  const { view, tick } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = FAR;
  draw(view);
  assert.ok(!globalThis.ids.includes(P1));
  globalThis.scrolled = [];
  focusOn("p1");
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, P1)]);
  globalThis.scrollY = 0;
  draw(view);
  await tick();
  save(SEARCH, loaded(300, (i) => ({ title: `Changed ${i}` })));
  livePanes[0] = { ...livePanes[0], title: "fix the login bug again" };
  draw(view);
  handlerOf(P1, "on_size_change")({ width: 240, height: 140 }, counting());
  draw(view);
  globalThis.scrollY = 150 * 78;
  draw(view);
  await tick();
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
  assert.ok(!globalThis.ids.includes(P1));
});

test("when the list gets shorter, a selected card that was fully in view and no longer is scrolls back into view once, and a shorter list that still shows it, or one that already cut it off, scrolls nothing", async () => {
  split();
  globalThis.viewport = SCREEN;
  focusOn("p1");
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  draw(view);
  globalThis.scrolled = [];
  globalThis.viewport = 400;
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  globalThis.viewport = 50;
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, P1)]);
  draw(view);
  globalThis.viewport = 40;
  draw(view);
  globalThis.viewport = 400;
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
});

test("when the selected card moves to another section while the list is scrolled away from it, the list scrolls it into view at its new place", async () => {
  split();
  globalThis.viewport = SCREEN;
  focusOn("p1");
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  assert.ok(before("section-blocked", P1) && before(P1, "section-done"));
  globalThis.scrollY = 150 * 78;
  draw(view);
  globalThis.scrolled = [];
  livePanes[0] = { ...livePanes[0], status: "working" };
  draw(view);
  assert.ok(before("section-working", P1) && !globalThis.ids.includes("section-blocked"));
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, P1)]);
});

test("a selected card fully in view at its new place leaves the list where it is: Herdr is asked only for the card's own child, and a move of an Other panes card that stays in view asks for nothing", async () => {
  split();
  globalThis.viewport = TALL;
  focusOn("p1");
  const { view } = await mount();
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, P1)]);
  livePanes[0] = { ...livePanes[0], status: "working" };
  draw(view);
  assert.ok(before("section-working", P1));
  assert.deepEqual(globalThis.scrolled.slice(1), [drawnAt(ROWS, P1)]);
  assert.deepEqual(skips(ROWS), []);
  focusOn("p4");
  draw(view);
  assert.equal(globalThis.scrolled.at(-1), drawnAt(ROWS, `line-${S1_TREE}`));
  const asked = globalThis.scrolled.length;
  save(SEARCH, loaded(3));
  draw(view);
  assert.ok(before(away(1002), "repo-s1"));
  assert.equal(globalThis.scrolled.length, asked);
});

test("a selected card in a folded section scrolls nothing and unfolds nothing, while one that is shown still scrolls", async () => {
  split();
  globalThis.viewport = SCREEN;
  store.set("glass-sidebar.folded", ["others"]);
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = FAR;
  draw(view);
  assert.ok(globalThis.ids.includes("others") && !shopParts().length);
  focusOn("p1");
  livePanes[0] = { ...livePanes[0], status: "working" };
  store.set("glass-sidebar.folded", ["others", "working"]);
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  assert.deepEqual(store.get("glass-sidebar.folded"), ["others", "working"]);
  assert.ok(!globalThis.ids.includes(P1));
  focusOn("p3");
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "card-space:s8")]);
});

test("the rail scrolls the selected card's tile into view when it is opened and when the focused pane moves to another card off screen, and only then", async () => {
  split();
  globalThis.viewport = SCREEN;
  shownLayout = tree(RAIL);
  const { view, tick } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt("rail-rows", "rail-card-s1")]);
  globalThis.scrollY = FAR;
  draw(view);
  await tick();
  save(SEARCH, loaded(300));
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
  focusOn("p1");
  draw(view);
  assert.equal(globalThis.scrolled.length, 2);
  assert.equal(globalThis.scrolled.at(-1), drawnAt("rail-rows", "rail-agent-space:s7"));
  globalThis.scrollY = 150 * 52;
  draw(view);
  await tick();
  assert.equal(globalThis.scrolled.length, 2);
  livePanes[0] = { ...livePanes[0], status: "working" };
  draw(view);
  assert.equal(globalThis.scrolled.length, 3);
  assert.equal(globalThis.scrolled.at(-1), drawnAt("rail-rows", "rail-agent-space:s7"));
});

test("the hover overlay opens with the selected card in view", async () => {
  split();
  globalThis.viewport = SCREEN;
  shownLayout = tree(RAIL);
  save(SEARCH, loaded(300));
  const { view } = await mount("peek", { overlay: "o1" });
  save(SEARCH, loaded(300));
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
});

test("while the sidebar holds the keyboard deep in the list, a move of the selected card far above keeps the keyboard's card and scrolls nothing, and the first draw after the keyboard leaves scrolls to the card", async () => {
  split();
  globalThis.viewport = SCREEN;
  const { view, focus } = await mount();
  save(SEARCH, loaded(300));
  focus.focus();
  draw(view);
  while (globalThis.tracked[0] !== away(1100)) press(view, "down");
  globalThis.scrollY = 100 * 78;
  draw(view);
  assert.ok(!globalThis.ids.includes(P1));
  globalThis.scrolled = [];
  focusOn("p3");
  livePanes[2] = { ...livePanes[2], status: "working" };
  draw(view);
  assert.deepEqual(globalThis.tracked, [away(1100)]);
  assert.deepEqual(globalThis.scrolled, []);
  assert.ok(!globalThis.ids.includes("card-space:s8"));
  focus.on = false;
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "card-space:s8")]);
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
});

test("from a position scrolled away, a change of only the card beside the selected one asks for no scroll", async () => {
  split();
  globalThis.viewport = SCREEN;
  focusOn("p1");
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = FAR;
  draw(view);
  globalThis.scrolled = [];
  livePanes[2] = { ...livePanes[2], status: "blocked" };
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  globalThis.scrollY = 0;
  draw(view);
  assert.ok(before("section-blocked", "card-space:s8") && before("card-space:s8", "section-working"));
  assert.ok(before("section-blocked", P1) && before(P1, "section-working"));
  assert.deepEqual(globalThis.scrolled, []);
});

test("100 more pull requests above a selected Other panes card in view ask for one scroll to it, and with the card scrolled away for none", async () => {
  split();
  globalThis.viewport = SCREEN;
  const shown = await mount();
  save(SEARCH, loaded(20));
  draw(shown.view);
  globalThis.scrollY = shown.view.placed.bottom - SCREEN + 20;
  assert.ok(shown.view.placed.top > globalThis.scrollY);
  draw(shown.view);
  globalThis.scrolled = [];
  save(SEARCH, loaded(120));
  draw(shown.view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
  globalThis.scrollY = 0;
  const hidden = await mount();
  save(SEARCH, loaded(20));
  draw(hidden.view);
  draw(hidden.view);
  assert.ok(hidden.view.placed.top > SCREEN);
  globalThis.scrolled = [];
  save(SEARCH, loaded(120));
  draw(hidden.view);
  assert.deepEqual(globalThis.scrolled, []);
});

test("a focus on a card, a scroll away, a focus on a pane in a folded section and a focus on the card again ask for one scroll, to that card", async () => {
  split();
  globalThis.viewport = SCREEN;
  focusOn("p1");
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = FAR;
  draw(view);
  globalThis.scrolled = [];
  store.set("glass-sidebar.folded", ["done"]);
  focusOn("p3");
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  focusOn("p1");
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, P1)]);
});

test("a card of several entries above the screen scrolls to its first entry, and so does one taller than the screen above or below it", async () => {
  split();
  for (let i = 4; i < 10; i++) liveSpaces.push({ id: `s${i}`, name: `n${i}`, active: false, machine: null, folder: `/x${i}`, tabs: [] });
  const opened = async (viewport, scrollY) => {
    globalThis.viewport = viewport;
    globalThis.scrollY = scrollY;
    globalThis.scrolled = [];
    const { view } = await mount();
    draw(view);
    assert.equal(globalThis.scrolled.length, 1);
    assert.deepEqual(shopParts(), ["repo-s1", `line-${MAIN_LINE}`, `line-${S1_TREE}`]);
    return view;
  };
  const fits = await opened(160, TALL);
  assert.ok(fits.placed.bottom - fits.placed.top <= 160);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "repo-s1")]);
  await opened(40, TALL);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "repo-s1")]);
  await opened(40, 0);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "repo-s1")]);
  await opened(160, 0);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
});

test("a selected pull request card scrolls into view in the list and in the rail", async () => {
  split();
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", reviewers: [] } });
  for (const [layout, rows, id] of [[tree(), ROWS, CARD], [tree(RAIL), "rail-rows", `rail-pr-space:s2`]]) {
    globalThis.viewport = SCREEN;
    globalThis.scrollY = 0;
    shownLayout = layout;
    focusOn("p1");
    liveSpaces = liveSpaces.map((sp) => ({ ...sp, active: sp.id === "s1" }));
    const { view } = await mount();
    save(SEARCH, loaded(300));
    draw(view);
    globalThis.scrollY = FAR;
    draw(view);
    globalThis.scrolled = [];
    liveSpaces = liveSpaces.map((sp) => ({ ...sp, active: sp.id === "s2" }));
    focusOn("p7");
    draw(view);
    assert.ok(globalThis.ids.includes(id), id);
    assert.deepEqual(globalThis.scrolled, [drawnAt(rows, id)], id);
    focusOn("p5");
    draw(view);
    assert.equal(globalThis.scrolled.length, 1, id);
  }
});

test("the rail scrolls to the last row of a selected Other panes card with unfolded lines", async () => {
  split();
  globalThis.viewport = SCREEN;
  shownLayout = tree(RAIL);
  store.set("glass-sidebar.open", [MAIN_LINE]);
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  assert.ok(globalThis.ids.includes("rail-card-s1") && before("rail-card-s1", "rail-row-p4"));
  assert.deepEqual(globalThis.scrolled, [drawnAt("rail-rows", "rail-row-p4")]);
});

test("one view switched from the list to the rail and back asks each time for the selected card, and a redraw after that for nothing", async () => {
  split();
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(globalThis.scrolled.slice(1), [drawnAt("rail-rows", "rail-card-s1")]);
  shownLayout = tree();
  draw(view);
  assert.deepEqual(globalThis.scrolled.slice(2), [drawnAt(ROWS, `line-${S1_TREE}`)]);
  draw(view);
  assert.equal(globalThis.scrolled.length, 3);
});

test("two cards of one kind keep their own measured heights, a card already given a height keeps it until it is measured itself, and a new card takes its kind's last measured height", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(100));
  draw(view);
  const [a, b, far] = [away(1000), away(1001), away(1090)];
  assert.ok(!globalThis.ids.includes(far));
  assert.ok(!reserved(a, 80));
  assert.ok(!reserved(b, 70));
  globalThis.scrollY = 90 * 78;
  draw(view);
  assert.ok(reserved(far, 74));
  globalThis.scrollY = 0;
  draw(view);
  assert.ok(reserved(a, 80));
  assert.ok(reserved(b, 70));
  save(SEARCH, { ...loaded(100), mine: [saved(999), ...loaded(100).mine] });
  draw(view);
  assert.ok(reserved(away(999), 70));
  assert.ok(reserved(a, 80));
});

test("at a zoom of 2 a card's measured height counts in the px the script writes", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  globalThis.host.settings = () => ({ zoom: 2 });
  const { view } = await mount();
  save(SEARCH, loaded(100));
  draw(view);
  const first = away(1000);
  assert.ok(reserved(first, 148));
  assert.ok(!reserved(first, 160));
  draw(view);
  assert.ok(reserved(first, 160));
  save(SEARCH, { ...loaded(100), mine: [saved(999), ...loaded(100).mine] });
  draw(view);
  assert.ok(reserved(away(999), 160));
});

test("an entry whose shape changed since it was measured is given its new shape's height", async () => {
  split();
  globalThis.viewport = SCREEN;
  shownLayout = tree(RAIL);
  const { view } = await mount();
  draw(view);
  const id = "rail-card-s1", lines = () => globalThis.ids.filter((x) => x?.startsWith("rail-bar-") && globalThis.logs.get(id) && holds(globalThis.logs.get(id), x)).length;
  const two = lines();
  assert.ok(!reserved(id, 90));
  draw(view);
  assert.ok(reserved(id, 90));
  const all = livePanes;
  livePanes = all.filter((p) => p.cwd !== "/wt/shop/feature");
  draw(view);
  assert.notEqual(lines(), two);
  assert.ok(!reserved(id, 90));
  assert.ok(!reserved(id, 40));
  draw(view);
  assert.ok(reserved(id, 40));
  livePanes = all;
  draw(view);
  assert.equal(lines(), two);
  assert.ok(reserved(id, 90));
});

test("after the list shrinks below a deep scroll position, the next draw holds its last cards and not only empty blocks", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = 250 * 78;
  draw(view);
  assert.ok(cardIds().length > 0);
  save(SEARCH, loaded(20));
  draw(view);
  const kids = childrenOf(ROWS);
  assert.ok(holds(kids.at(-1).__log, away(1019)));
  assert.ok(cardIds().length > 3, String(cardIds().length));
  assert.ok(skips(ROWS).length <= 1);
});

test("a switch from the list to the rail at a deep position draws the rail's last tiles, and the rail draws a block for the tiles it leaves out", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = 290 * 78;
  draw(view);
  shownLayout = tree(RAIL);
  draw(view);
  const tiles = () => globalThis.ids.filter((id) => /^rail-pr-\[.*\]$/.test(id ?? ""));
  assert.ok(holds(childrenOf("rail-rows").at(-1).__log, `rail-pr-${JSON.stringify([urlOf(1299)])}`));
  assert.ok(tiles().length > 3 && tiles().length < 40, String(tiles().length));
  assert.equal(skips("rail-rows").length, 1);
  globalThis.scrollY = 5000;
  draw(view);
  const gaps = skips("rail-rows");
  assert.equal(gaps.length, 2);
  assert.ok(gaps[0] > 5000 - 10 - 320 - 60 && gaps[0] <= 5000, String(gaps));
  assert.ok(tiles().length > 3 && tiles().length < 40, String(tiles().length));
});

test("scrolled up past the drawn part from a deep position, a wheel turn asks for a redraw that draws the cards now on screen", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  globalThis.scrollY = 200 * 78;
  draw(view);
  const deep = cardIds(), wheel = handlerOf(deep[0], "on_scroll_wheel");
  globalThis.scrollY = 100 * 78;
  const cx = counting();
  wheel({ delta: { x: 0, y: 100 * 78 } }, cx);
  assert.equal(cx.notified, 1);
  draw(view);
  const shown = cardIds();
  assert.ok(shown.length > 3 && shown.every((id) => !deep.includes(id)), String(shown));
  const gaps = skips(ROWS);
  assert.equal(gaps.length, 2);
  assert.ok(gaps[0] > globalThis.scrollY - 400 && gaps[0] < globalThis.scrollY, String(gaps));
});

test("from a deep position the up arrow reaches a card above the drawn part, draws it in full with its neighbours and scrolls it into view", async () => {
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  const { view, focus } = await mount();
  save(SEARCH, loaded(300));
  focus.focus();
  draw(view);
  while (globalThis.tracked[0] !== away(1005)) press(view, "down");
  globalThis.scrollY = 200 * 78;
  draw(view);
  assert.deepEqual(globalThis.tracked, [away(1005)]);
  assert.ok(!globalThis.ids.includes(away(1004)));
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [away(1004)]);
  const at = drawnAt(ROWS, away(1004)), kids = childrenOf(ROWS);
  const skipped = (el) => el.__log.some(([k, a]) => k === "id" && String(a).startsWith(`${ROWS}-skip-`));
  assert.ok(at > 0);
  assert.equal(globalThis.scrolled.at(-1), at);
  assert.ok(!skipped(kids[at - 1]) && !skipped(kids[at + 1]));
});

test("with the selected card fully in view near the bottom edge, the first measurement of entries above it asks for no scroll, also of several before one redraw, while the growth of one already measured that pushes the card past the edge asks for one", async () => {
  split();
  globalThis.viewport = SCREEN;
  const { view } = await mount();
  save(SEARCH, loaded(20));
  draw(view);
  globalThis.scrollY = view.placed.bottom - SCREEN + 20;
  draw(view);
  assert.ok(view.placed.top > globalThis.scrollY);
  assert.ok(globalThis.ids.includes(away(1018)) && globalThis.ids.includes(away(1019)));
  globalThis.scrolled = [];
  handlerOf(away(1019), "on_size_change")({ width: 240, height: 74 + 30 }, counting());
  handlerOf(away(1018), "on_size_change")({ width: 240, height: 74 + 30 }, counting());
  draw(view);
  assert.ok(view.placed.bottom > globalThis.scrollY + SCREEN);
  assert.deepEqual(globalThis.scrolled, []);
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  globalThis.scrollY = view.placed.bottom - SCREEN + 20;
  draw(view);
  assert.deepEqual(globalThis.scrolled, []);
  handlerOf(away(1019), "on_size_change")({ width: 240, height: 74 + 30 + 40 }, counting());
  draw(view);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, `line-${S1_TREE}`)]);
});

test("in the rail away from the top, a selected tile that moves to a place still fully on the screen in its section asks for no new scroll", async () => {
  split();
  globalThis.viewport = SCREEN;
  shownLayout = tree(RAIL);
  const { view } = await mount();
  save(SEARCH, loaded(300));
  draw(view);
  assert.equal(globalThis.scrolled.length, 1);
  globalThis.scrollY = view.placed.bottom - SCREEN + 60;
  draw(view);
  const was = view.placed.top;
  save(SEARCH, loaded(301));
  draw(view);
  assert.ok(view.placed.top > was && view.placed.bottom <= globalThis.scrollY + SCREEN && globalThis.scrollY > 0);
  assert.equal(globalThis.scrolled.length, 1);
  save(SEARCH, loaded(303));
  draw(view);
  assert.equal(globalThis.scrolled.length, 2);
  assert.equal(globalThis.scrolled.at(-1), drawnAt("rail-rows", "rail-card-s1"));
});

const styleOf = (id, key) => globalThis.logs.get(id).find(([k]) => k === key)?.[1] ?? 0;
const idOf = (el) => el.__log.find(([k]) => k === "id")[1];
const headingOf = (id) => (/^fold-/.test(id) ? id.slice(5) : null);
const marginOf = (el) => el.__log.find(([k]) => k === "mt")?.[1] ?? 0;
const laidOut = (view) => {
  globalThis.viewport = TALL;
  globalThis.scrollY = 0;
  draw(view);
  const gap = styleOf(ROWS, "gap");
  let top = styleOf(ROWS, "pt");
  return childrenOf(ROWS).map((el) => {
    const id = idOf(el), h = headingOf(id) ? 30 : 60;
    el.__log.find(([k]) => k === "on_size_change")[1]({ width: 240, height: h }, counting());
    const at = { id, heading: headingOf(id), top, bottom: top + marginOf(el) + h, joined: marginOf(el) < 0 };
    top = at.bottom + gap;
    return at;
  });
};
const ROOM = HEAD_H + 4;
const stacked = (id) => holds(globalThis.logs.get(STACK), id);
const under = (id) => holds(globalThis.logs.get(BELOW), id);
const room = () => ({ up: blockIn(globalThis.logs, STACK), down: blockIn(globalThis.logs, BELOW) });
const heightOf = (el) => (idOf(el).startsWith(`${ROWS}-`) ? el.__log.find(([k]) => k === "h")[1] : marginOf(el) + (headingOf(idOf(el)) ? 30 : 60));
const contentTops = () => {
  const gap = styleOf(ROWS, "gap");
  let y = styleOf(ROWS, "pt");
  return childrenOf(ROWS).map((el) => { const at = y; y += heightOf(el) + gap; return at; });
};
const onScreen = () => {
  const tops = contentTops(), { up } = room();
  return new Map(childrenOf(ROWS).map((el, i) => [idOf(el), up + tops[i] - globalThis.scrollY]));
};
const clear = (id, h = 60) => {
  const s = onScreen().get(id), { up, down } = room();
  return s !== undefined && s >= up - 0.5 && s + h <= globalThis.viewport - down + 0.5;
};
const likeGpui = (view) => {
  const k = globalThis.scrolled.at(-1), kids = childrenOf(ROWS), tops = contentTops(), { up, down } = room(), shown = globalThis.viewport - up - down;
  if (k >= 0) {
    const top = tops[k], bottom = top + heightOf(kids[k]);
    if (top < globalThis.scrollY) globalThis.scrollY = top;
    else if (bottom > globalThis.scrollY + shown) globalThis.scrollY = bottom - shown;
  }
  const content = kids.length ? tops.at(-1) + heightOf(kids.at(-1)) + styleOf(ROWS, "pb") : 0;
  globalThis.scrollY = Math.max(0, Math.min(globalThis.scrollY, content - shown));
  draw(view);
};
const headingsIn = (id, names) => (globalThis.logs.has(id) ? childrenOf(id).map((el) => headingOf(idOf(el))).filter((h) => names.includes(h)) : []);
const places = (names) => ({ top: headingsIn(STACK, names), list: headingsIn(ROWS, names), bottom: headingsIn(BELOW, names) });
const leadIn = () => [...HEADINGS, "section-handoff"].find((id) => stuck(id) && !stacked(id));
const fixedPlaces = async (part = "list", extra = {}) => {
  if (!liveSpaces.some((sp) => sp.id === "s7")) split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  store.set("glass-sidebar.folded", ["others"]);
  const mounted = await mount(part, extra);
  save(SEARCH, loaded(12));
  const rows = laidOut(mounted.view);
  globalThis.viewport = SCREEN;
  draw(mounted.view);
  const lead = leadIn();
  return { ...mounted, rows, lead, names: rows.filter((r) => r.heading).map((r) => r.heading), end: rows.at(-1).bottom + 8 - SCREEN };
};
const flowMatches = (rows, why) => {
  const gap = styleOf(ROWS, "gap"), shown = onScreen(), { up, down } = room();
  const flow = rows.filter((r) => !r.heading || !(stacked(r.heading) || under(r.heading)));
  let at = 0;
  for (const el of childrenOf(ROWS)) {
    const id = idOf(el);
    if (id === `${ROWS}-fill`) continue;
    if (id.startsWith(`${ROWS}-skip-`)) {
      let sum = 0;
      while (sum < heightOf(el) + gap - 0.5) sum += flow[at++].bottom - flow[at - 1].top + gap;
      assert.ok(Math.abs(sum - heightOf(el) - gap) < 0.5, `${why} ${id}`);
      continue;
    }
    const r = flow[at++];
    assert.equal(id, r.id, why);
    const s = shown.get(id);
    if (s + (r.bottom - r.top) > up && s < globalThis.viewport - down) assert.ok(Math.abs(s - (r.top - globalThis.scrollY)) < 0.5, `${why} ${id} drawn at ${s}, laid out at ${r.top - globalThis.scrollY}`);
  }
  assert.equal(at, flow.length, why);
};

test("at every scroll position, in the open sidebar and the hover overlay, each section with a card shows its heading and count once, in section order: those scrolled past under the filter row with the current section's last, those of sections below the cards above the usage rings, and the rest among the cards on screen, with every card where the plain list would put it", async () => {
  for (const part of ["list", "peek"]) {
    if (part === "peek") shownLayout = tree(RAIL);
    const { view, rows, lead, names, end } = await fixedPlaces(part, part === "peek" ? { overlay: "o1" } : {});
    assert.ok(names.length >= 4, part);
    const points = [0, end];
    for (let y = 0; y <= end; y += 7) points.push(y);
    for (const r of rows.filter((r) => r.heading)) for (let k = 0; k <= names.length; k++) for (const d of [-1, 0, 1]) points.push(r.top - k * ROOM + d, r.bottom - SCREEN + k * ROOM + d);
    for (const y of points.filter((y) => y >= 0 && y <= end)) {
      globalThis.scrollY = y;
      globalThis.scrolled = [];
      draw(view);
      const why = `${part} ${y}`, { top, list, bottom } = places(names), { up, down } = room();
      assert.equal(leadIn(), lead, why);
      assert.deepEqual([...top, ...list, ...bottom], names, why);
      for (const id of [lead, ...names]) assert.equal(globalThis.ids.filter((x) => x === id).length, 1, `${why} ${id}`);
      for (const id of list) assert.ok(clear(`fold-${id}`, 30), `${why} ${id}`);
      const seen = rows.filter((r) => !r.heading && r.bottom - y > up && r.top - y < SCREEN - down);
      for (const r of seen) {
        const heading = rows.filter((h) => h.heading && h.top < r.top).at(-1)?.heading ?? lead;
        assert.ok(!bottom.includes(heading), `${why} ${r.id}`);
        if (!rows.some((h) => h.heading && list.includes(h.heading) && h.top < r.top)) assert.equal(top.at(-1) ?? lead, heading, `${why} ${r.id}`);
      }
      flowMatches(rows, why);
      assert.deepEqual(globalThis.scrolled, [], why);
    }
  }
});

test("a redraw at the same scroll position draws the same fixed places, and the measured heights, the list area's unchanged size and a pointer move ask for no redraw of their own", async () => {
  const { view, names, end } = await fixedPlaces();
  for (const y of [0, end / 3, end / 2, end]) {
    globalThis.scrollY = y;
    draw(view);
    const was = places(names), measures = [STACK, BELOW].filter((id) => globalThis.logs.has(id)).flatMap(childrenOf);
    let asked = 0;
    for (const el of measures) { const cx = counting(); el.__log.find(([k]) => k === "on_size_change")[1]({ width: 240, height: 30 }, cx); asked += cx.notified; }
    const sized = counting(), moved = counting();
    handlerOf(AREA, "on_size_change")({ width: 240, height: SCREEN }, sized);
    handlerOf(ROWS, "on_mouse_move")({}, moved);
    assert.equal(asked + sized.notified + moved.notified, 0, `${y}`);
    draw(view);
    assert.deepEqual(places(names), was, `${y}`);
  }
});

const boundary = (view, names, from) => {
  globalThis.scrollY = from;
  draw(view);
  let was = JSON.stringify(places(names));
  for (let y = from + 1; ; y++) {
    globalThis.scrollY = y;
    draw(view);
    const now = JSON.stringify(places(names));
    if (now !== was) return y;
    was = now;
  }
};

test("a wheel turn or a pointer move asks for a redraw when the fixed places would change, a wheel turn also one step ahead, and not for a move that keeps them", async () => {
  const { view, names } = await fixedPlaces();
  const b = boundary(view, names, 0);
  globalThis.scrollY = b - 3;
  draw(view);
  const move = (y) => { globalThis.scrollY = y; const cx = counting(); handlerOf(ROWS, "on_mouse_move")({}, cx); return cx.notified; };
  const wheel = (y, d = 0) => { globalThis.scrollY = y; const cx = counting(); handlerOf(ROWS, "on_scroll_wheel")({ delta: { x: 0, y: d } }, cx); return cx.notified; };
  assert.equal(move(b - 1), 0);
  assert.equal(move(b + 1), 1);
  assert.equal(wheel(b - 2), 0);
  assert.equal(wheel(b + 1), 1);
  assert.equal(wheel(b - 3, 1), 0);
  assert.equal(wheel(b - 3, 10), 1);
});

test("the first card shows whole at the top with only the first heading fixed, and the last card shows whole at the end with nothing fixed below it", async () => {
  const { view, rows, names, end } = await fixedPlaces();
  globalThis.scrollY = 0;
  draw(view);
  assert.deepEqual(places(names).top, []);
  assert.ok(clear(rows[0].id));
  globalThis.scrollY = end;
  draw(view);
  assert.deepEqual(places(names).bottom, []);
  const last = rows.filter((r) => !r.heading).at(-1);
  assert.ok(clear(last.id));
});

const reach = (view, focus, id) => {
  if (!focus.is_focused()) { focus.focus(); draw(view); }
  for (let i = 0; i < 80 && globalThis.tracked[0] !== id; i++) press(view, "down");
  assert.deepEqual(globalThis.tracked, [id]);
};
const useOn = (view, focus, id, use) => {
  if (use !== "click") reach(view, focus, id);
  globalThis.scrolled = [];
  if (use === "click") {
    click(id);
    draw(view);
  } else press(view, use);
};
const shut = (id) => (store.get("glass-sidebar.folded") ?? []).includes(id);

test("a click, Enter or Space on a heading under the filter row folds its section, keeps the heading in its place and scrolls what follows right under it, and a second use there unfolds it and scrolls its first card whole into view right under it", async () => {
  const { view, focus, rows } = await fixedPlaces();
  const working = rows.find((r) => r.heading === "section-working"), card = rows[rows.indexOf(working) + 1], away = rows.find((r) => r.heading === "away");
  const deep = working.top + 20, after = rows[rows.indexOf(away) + 1];
  const spot = () => [stacked("section-working"), drawnAt(STACK, "section-working")];
  globalThis.scrollY = deep;
  draw(view);
  const was = spot();
  assert.ok(was[0]);
  for (const use of ["click", "enter", "space"]) {
    globalThis.scrollY = deep;
    draw(view);
    globalThis.scrolled = [];
    useOn(view, focus, "section-working", use);
    assert.ok(shut("working"), use);
    assert.deepEqual(spot(), was, use);
    assert.equal(globalThis.scrolled.length, 1, use);
    likeGpui(view);
    assert.deepEqual(spot(), was, use);
    assert.ok(stacked("away"), use);
    assert.ok(Math.abs(onScreen().get(after.id) - room().up) < 0.5, use);
    useOn(view, focus, "section-working", use);
    assert.ok(!shut("working"), use);
    assert.deepEqual(spot(), was, use);
    assert.equal(globalThis.scrolled.length, 1, use);
    likeGpui(view);
    assert.deepEqual(spot(), was, use);
    assert.ok(Math.abs(onScreen().get(card.id) - room().up) < 0.5, use);
  }
  press(view, "left");
  assert.ok(shut("working"));
  assert.deepEqual(spot(), was);
  press(view, "right");
  assert.ok(!shut("working"));
  assert.deepEqual(spot(), was);
});

test("a click, Enter or Space on a heading above the usage rings folds its section with no scroll, keeps it and the headings after it in their places and every card on screen where it was, and a second use there unfolds it the same way", async () => {
  const { view, focus, names } = await fixedPlaces();
  globalThis.viewport = 280;
  globalThis.scrollY = 0;
  draw(view);
  assert.ok(places(names).bottom.length >= 2 && under("away"));
  const snapshot = () => {
    const { up, down } = room();
    return { bottom: places(names).bottom, seen: [...onScreen()].filter(([, s]) => s + 60 > up && s < globalThis.viewport - down) };
  };
  const was = snapshot();
  for (const use of ["click", "enter", "space"]) {
    if (use !== "click") { reach(view, focus, "away"); draw(view); }
    globalThis.scrolled = [];
    useOn(view, focus, "away", use);
    assert.ok(shut("away"), use);
    assert.deepEqual(snapshot(), was, use);
    useOn(view, focus, "away", use);
    assert.ok(!shut("away"), use);
    assert.deepEqual(snapshot(), was, use);
    assert.deepEqual(globalThis.scrolled, [], use);
  }
  globalThis.viewport = 200;
  draw(view);
  const open = places(names).bottom.filter((id) => !shut(id.replace("section-", ""))), before = snapshot();
  assert.ok(open.length >= 2);
  for (const id of open) {
    click(id);
    draw(view);
    assert.deepEqual(snapshot(), before, id);
  }
  assert.deepEqual(globalThis.scrolled, []);
});

test("a click, Enter or Space on a heading among the cards folds and unfolds its section with no scroll and leaves the heading where it was", async () => {
  const { view, focus, names } = await fixedPlaces();
  globalThis.scrollY = 0;
  draw(view);
  const id = places(names).list[0], at = () => onScreen().get(`fold-${id}`), was = at();
  assert.ok(was !== undefined);
  for (const use of ["click", "enter", "space"]) {
    useOn(view, focus, id, use);
    assert.ok(shut(id.replace("section-", "")), use);
    assert.equal(at(), was, use);
    useOn(view, focus, id, use);
    assert.ok(!shut(id.replace("section-", "")), use);
    assert.equal(at(), was, use);
    assert.deepEqual(globalThis.scrolled, [], use);
  }
});

test("folding the first section from its heading under the filter row while scrolled inside it, by click and by Left, keeps the heading there with what follows under it, and unfolding scrolls its first card right under it", async () => {
  livePanes = [];
  const { view, focus } = await mount();
  save(SEARCH, loaded(40));
  const rows = laidOut(view);
  assert.ok(!rows.some((r) => r.heading === "away"));
  globalThis.viewport = SCREEN;
  globalThis.scrollY = 900;
  draw(view);
  assert.ok(stuck("away") && !stacked("away"));
  globalThis.scrolled = [];
  click("away");
  draw(view);
  assert.ok(shut("away") && stuck("away"));
  assert.equal(cardIds().length, 0);
  assert.equal(globalThis.scrolled.length, 1);
  likeGpui(view);
  assert.ok(stuck("away") && stacked("others"));
  globalThis.scrolled = [];
  click("away");
  draw(view);
  assert.ok(!shut("away") && stuck("away"));
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, rows[0].id)]);
  likeGpui(view);
  assert.ok(Math.abs(onScreen().get(rows[0].id) - room().up) < 0.5);
  focus.focus();
  draw(view);
  reach(view, focus, "away");
  press(view, "left");
  assert.ok(shut("away") && stuck("away"));
  assert.deepEqual(globalThis.tracked, ["away"]);
  press(view, "right");
  assert.ok(!shut("away") && stuck("away"));
});

test("folding the last section from under the filter row at the end of the list keeps its heading there over an empty block that holds the offset Herdr would clamp, and a second click in the same place unfolds it with its first entry under it", async () => {
  split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  store.set("glass-sidebar.open", [MAIN, TREE, "s2", "s3"]);
  const { view } = await mount();
  save(SEARCH, loaded(12));
  const rows = laidOut(view), others = rows.find((r) => r.heading === "others");
  globalThis.viewport = 240;
  globalThis.scrollY = others.top + 10;
  assert.ok(globalThis.scrollY <= rows.at(-1).bottom + 8 - 240);
  draw(view);
  const spot = () => [stacked("others"), drawnAt(STACK, "others")], was = spot();
  assert.ok(was[0]);
  globalThis.scrolled = [];
  click("others");
  draw(view);
  assert.ok(shut("others"));
  assert.deepEqual(spot(), was);
  const at = globalThis.scrollY;
  likeGpui(view);
  assert.equal(globalThis.scrollY, at);
  assert.deepEqual(spot(), was);
  assert.equal(idOf(childrenOf(ROWS).at(-1)), `${ROWS}-fill`);
  assert.equal(globalThis.ids.filter((id) => id === "others").length, 1);
  assert.deepEqual(globalThis.scrolled, []);
  click("others");
  draw(view);
  assert.ok(!shut("others"));
  assert.deepEqual(spot(), was);
  assert.deepEqual(globalThis.scrolled, [drawnAt(ROWS, "repo-s1")]);
});

test("after a fold under the filter row, entries below that measure shorter keep the room at the end, so the folded heading stays in its place with no scroll and no redraw asked, also once Herdr holds the offset to the content, until a wheel turn hands the list back to its usual end", async () => {
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  store.set("glass-sidebar.open", []);
  const { view } = await mount();
  save(SEARCH, loaded(40));
  const rows = laidOut(view), away = rows.find((r) => r.heading === "away");
  globalThis.viewport = 400;
  globalThis.scrollY = away.bottom + 600;
  draw(view);
  const spot = () => [stacked("away"), drawnAt(STACK, "away")], was = spot();
  assert.ok(was[0]);
  globalThis.scrolled = [];
  click("away");
  draw(view);
  likeGpui(view);
  assert.deepEqual(spot(), was);
  globalThis.scrolled = [];
  const shrink = (h) => { for (const el of childrenOf(ROWS).filter((el) => /^seg-/.test(idOf(el)))) el.__log.find(([k]) => k === "on_size_change")[1]({ width: 240, height: h }, counting()); };
  const fill = () => childrenOf(ROWS).find((el) => idOf(el) === `${ROWS}-fill`)?.__log.find(([k]) => k === "h")[1] ?? 0, folded = fill();
  shrink(20);
  draw(view);
  assert.deepEqual(spot(), was);
  assert.ok(fill() > folded);
  assert.deepEqual(globalThis.scrolled, []);
  const at = globalThis.scrollY;
  likeGpui(view);
  assert.equal(globalThis.scrollY, at);
  assert.deepEqual(spot(), was);
  const cx = counting();
  handlerOf(ROWS, "on_mouse_move")({}, cx);
  assert.equal(cx.notified, 0);
  draw(view);
  assert.deepEqual(spot(), was);
  const turned = counting();
  handlerOf(ROWS, "on_scroll_wheel")({ delta: { x: 0, y: 0 } }, turned);
  assert.equal(turned.notified, 1);
  const held = fill();
  shrink(5);
  draw(view);
  assert.equal(fill(), held);
});

test("each heading is one keyboard stop in section order wherever it sits, a heading in a fixed place takes the keyboard with no scroll, and each card the keyboard reaches shows whole, clear of the fixed headings", async () => {
  const { view, focus, lead, names } = await fixedPlaces();
  globalThis.viewport = 300;
  globalThis.scrollY = 0;
  focus.focus();
  draw(view);
  for (const key of ["down", "up"]) {
    const headings = [];
    for (let moved = true; moved;) {
      const from = globalThis.tracked[0], asked = globalThis.scrolled.length;
      press(view, key);
      const id = globalThis.tracked[0];
      moved = id !== from;
      if (!moved) break;
      const fixedHeading = stuck(id) || under(id);
      if (globalThis.scrolled.length > asked) likeGpui(view);
      if ([lead, ...names].includes(id)) {
        headings.push(id);
        if (fixedHeading) assert.equal(globalThis.scrolled.length, asked, `${key} ${id}`);
        assert.ok(stuck(id) || under(id) || clear(`fold-${id}`, 30), `${key} ${id}`);
      } else if (/^card-/.test(id)) assert.ok(clear(id), `${key} ${id}`);
    }
    assert.deepEqual(headings, key === "down" ? [lead, ...names] : [...names].reverse().slice(1).concat(lead), key);
  }
});

test("a selected card that comes into view shows whole, clear of the fixed headings, from below the screen and from above it", async () => {
  const { view, rows } = await fixedPlaces();
  globalThis.viewport = 200;
  for (const [pane, y] of [["p5", 0], ["p1", rows.at(-1).bottom + 8 - 200]]) {
    globalThis.scrollY = y;
    draw(view);
    globalThis.scrolled = [];
    focusOn(pane);
    draw(view);
    assert.equal(globalThis.scrolled.length, 1, pane);
    likeGpui(view);
    assert.ok(clear(AGENT(pane)), pane);
  }
});

test("in a window too short for every heading and a card, the fixed places leave room for the tallest card, and every heading can be reached by scrolling and by the keyboard", async () => {
  const { view, focus, lead, names, rows } = await fixedPlaces();
  globalThis.viewport = 150;
  const end = rows.at(-1).bottom + 8 - 150, seen = new Set();
  for (let y = 0; y <= end; y += 5) {
    globalThis.scrollY = y;
    draw(view);
    const { up, down } = room();
    assert.ok(150 - up - down >= 60 + 2 * styleOf(ROWS, "pt"), `${y}`);
    for (const id of [lead, ...names]) assert.ok(globalThis.ids.filter((x) => x === id).length <= 1, `${y} ${id}`);
    for (const id of names) if (stacked(id) || under(id) || clear(`fold-${id}`, 30)) seen.add(id);
  }
  assert.deepEqual(names.filter((id) => seen.has(id)), names);
  globalThis.scrollY = 0;
  focus.focus();
  draw(view);
  const reached = [];
  for (let moved = true; moved;) {
    const from = globalThis.tracked[0], asked = globalThis.scrolled.length;
    press(view, "down");
    const id = globalThis.tracked[0];
    moved = id !== from;
    if (globalThis.scrolled.length > asked) likeGpui(view);
    if (moved && names.includes(id)) {
      reached.push(id);
      assert.ok(stacked(id) || under(id) || clear(`fold-${id}`, 30), id);
    }
  }
  assert.deepEqual(reached, names);
});

const seenAt = (id, h) => {
  const s = onScreen().get(id), { up, down } = room();
  return s !== undefined && s + h > up && s < globalThis.viewport - down;
};
const cardSpans = (rows) => rows.filter((r) => !r.heading).reduce((cards, r) => {
  if (r.joined && cards.length) cards.at(-1).push(r);
  else cards.push([r]);
  return cards;
}, []).map((parts) => ({ id: parts[0].id, last: parts.at(-1).id, top: parts[0].top, h: parts.at(-1).bottom - parts[0].top }));
const contiguous = (part, names) => part.length === 0 || names.join("|").includes(part.join("|"));
const headingAbove = (rows, r, lead) => rows.filter((h) => h.heading && h.top < r.top).at(-1)?.heading ?? lead;

test("in a window too short for every heading and a card, the fixed places keep the headings next to the cards on screen in section order, every card stays where the plain list puts it, and the same short height sent again asks for no redraw", async () => {
  const { view, lead, names, rows } = await fixedPlaces();
  globalThis.viewport = 150;
  const end = rows.at(-1).bottom + 8 - 150;
  let capped = 0;
  for (let y = 0; y <= end; y += 3) {
    globalThis.scrollY = y;
    draw(view);
    const why = `${y}`, { top, bottom } = places(names), list = places(names).list.filter((id) => seenAt(`fold-${id}`, 30)), { up, down } = room();
    if (top.length + list.length + bottom.length < names.length) capped++;
    assert.ok(contiguous(top, names) && contiguous(bottom, names), why);
    const kept = [...top, ...list, ...bottom];
    assert.deepEqual(kept, names.filter((id) => kept.includes(id)), why);
    const seen = rows.filter((r) => !r.heading && r.bottom - y > up && r.top - y < 150 - down);
    if (seen.length && top.length && !rows.some((h) => h.heading && list.includes(h.heading) && h.top < seen[0].top)) assert.equal(top.at(-1), headingAbove(rows, seen[0], lead), why);
    if (seen.length && bottom.length) assert.equal(bottom[0], names[Math.max(names.indexOf(list.at(-1)), names.indexOf(headingAbove(rows, seen.at(-1), lead))) + 1], why);
    flowMatches(rows, why);
    const moved = counting(), resized = counting();
    handlerOf(ROWS, "on_mouse_move")({}, moved);
    handlerOf(AREA, "on_size_change")({ width: 240, height: 150 }, resized);
    assert.equal(moved.notified + resized.notified, 0, why);
    const was = places(names);
    render(view);
    assert.deepEqual(places(names), was, why);
    const again = counting();
    handlerOf(AREA, "on_size_change")({ width: 240, height: 150 }, again);
    assert.equal(again.notified, 0, why);
  }
  assert.ok(capped > 0);
});

test("after the window shrinks in one step below all the headings together, and on a first draw in such a window, the fixed places leave room for a whole card and keep the headings that fit, with the list area's own size the only redraw asked, whether the squeezed list reports zero or its padding", async () => {
  for (const squeeze of ["zero", "padding"]) {
    globalThis.squeeze = squeeze;
    const { view, rows, names, lead } = await fixedPlaces();
    globalThis.scrollY = rows.find((r) => r.heading === "away").top + 40;
    draw(view);
    assert.deepEqual([lead, names], ["section-blocked", ["section-done", "section-working", "away", "others"]], squeeze);
    assert.deepEqual([places(names).top, places(names).bottom], [["section-done", "section-working", "away"], ["others"]], squeeze);
    const padding = styleOf(ROWS, "pt") + styleOf(ROWS, "pb");
    assert.ok(120 - room().up - room().down < 0 && padding > 0, squeeze);
    globalThis.viewport = 120;
    const squeezed = globalThis.rowsView(globalThis.logs);
    assert.equal(squeezed, squeeze === "zero" ? 0 : padding, squeeze);
    draw(view);
    const { up, down } = room(), shown = names.filter((id) => stacked(id) || under(id) || clear(`fold-${id}`, 30));
    assert.deepEqual([places(names).top, places(names).bottom], [["away"], []], squeeze);
    assert.ok(120 - up - down >= 60 + 2 * styleOf(ROWS, "pt"), squeeze);
    assert.ok(rows.some((r) => !r.heading && seenAt(r.id, 60)), squeeze);
    assert.ok(shown.includes("away") && stuck(lead), squeeze);
    for (const id of [lead, ...names]) assert.ok(globalThis.ids.filter((x) => x === id).length <= 1, `${squeeze} ${id}`);
    const fresh = await mount();
    globalThis.unlaid = true;
    globalThis.scrollY = 0;
    draw(fresh.view);
    globalThis.unlaid = false;
    const left = 120 - room().up - room().down;
    assert.deepEqual([leadIn(), places(names).top, places(names).bottom], ["section-blocked", [], ["section-working"]], `${squeeze} first draw`);
    assert.ok(left >= 60 + 2 * styleOf(ROWS, "pt"), `${squeeze} first draw`);
    for (const el of childrenOf(ROWS)) el.__log.find(([k]) => k === "on_size_change")?.[1]({ width: 240, height: headingOf(idOf(el)) ? 30 : 60 }, counting());
    draw(fresh.view);
    assert.ok(childrenOf(ROWS).some((el) => !headingOf(idOf(el)) && !idOf(el).startsWith(`${ROWS}-`) && clear(idOf(el))), `${squeeze} first draw`);
    assert.ok(stuck(leadIn()), `${squeeze} first draw`);
  }
});

test("a list area measured at zero is a measured size: the list draws no fixed heading below the lead and asks for no redraw until the size changes", async () => {
  const { view } = await fixedPlaces();
  globalThis.scrollY = 400;
  draw(view);
  const cx = counting();
  handlerOf(AREA, "on_size_change")({ width: 240, height: 0 }, cx);
  assert.equal(cx.notified, 1);
  globalThis.viewport = undefined;
  draw(view);
  assert.ok(!globalThis.ids.includes(STACK) && !globalThis.ids.includes(BELOW));
  const again = counting();
  handlerOf(AREA, "on_size_change")({ width: 240, height: 0 }, again);
  assert.equal(again.notified, 0);
});

test("with an Other panes card taller than the list area, unfolded and then folded, every other section's heading stays on screen at every scroll position", async () => {
  split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  liveSpaces.push({ id: "s9", name: "big", active: false, machine: null, folder: "/big", tabs: [{ id: "t-s9", active: true }] });
  for (let i = 0; i < 16; i++) livePanes.push(pane(`q${i}`, "t-s9", { cwd: "/big", branch: null }));
  store.set("glass-sidebar.open", ["s9"]);
  const { view } = await mount();
  save(SEARCH, loaded(6));
  const rows = laidOut(view), names = rows.filter((r) => r.heading).map((r) => r.heading), lead = leadIn();
  const big = rows.filter((r) => r.id === "seg-line-s9" || /^seg-row-q/.test(r.id)), tall = big.at(-1).bottom - big[0].top;
  const fits = Math.max(...cardSpans(rows).filter((c) => c.id !== big[0].id).map((c) => c.h));
  const area = (names.length + 1) * ROOM + fits + 2 * styleOf(ROWS, "pt") + 20;
  assert.ok(names.includes("others") && tall > area, `${tall} ${area}`);
  globalThis.viewport = area;
  const check = (why, end) => {
    for (let y = 0; y <= end; y += 5) {
      globalThis.scrollY = y;
      globalThis.scrolled = [];
      draw(view);
      likeGpui(view);
      assert.ok(stuck(lead), `${why} ${y}`);
      for (const id of names) assert.ok(stacked(id) || under(id) || clear(`fold-${id}`, 30), `${why} ${y} ${id}`);
    }
  };
  check("unfolded", rows.at(-1).bottom + 8 - area);
  globalThis.scrollY = 0;
  draw(view);
  click("others");
  draw(view);
  assert.ok(shut("others"));
  check("folded", rows.find((r) => r.heading === "others").bottom + 8);
});

const twoOthers = async () => {
  split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  liveSpaces.push({ id: "s9", name: "big", active: false, machine: null, folder: "/big", tabs: [{ id: "t-s9", active: true }] });
  liveSpaces.push({ id: "s10", name: "mid", active: false, machine: null, folder: "/mid", tabs: [{ id: "t-s10", active: true }] });
  for (let i = 0; i < 16; i++) livePanes.push(pane(`q${i}`, "t-s9", { cwd: "/big", branch: null }));
  for (let i = 0; i < 4; i++) livePanes.push(pane(`r${i}`, "t-s10", { cwd: "/mid", branch: null }));
  store.set("glass-sidebar.open", ["s9", "s10"]);
  const mounted = await mount();
  save(SEARCH, loaded(6));
  const rows = laidOut(mounted.view), names = rows.filter((r) => r.heading).map((r) => r.heading), cards = cardSpans(rows);
  const big = cards.find((c) => c.id === "seg-line-s9"), mid = cards.find((c) => c.id === "seg-line-s10");
  const area = mid.h + 2 * styleOf(ROWS, "pt") + 2 * ROOM;
  assert.equal(mid.last, "seg-row-r3");
  assert.ok(big.h > area && mid.h === Math.max(...cards.filter((c) => c !== big).map((c) => c.h)), `${big.h} ${mid.h}`);
  assert.ok((names.length + 1) * ROOM + mid.h + 2 * styleOf(ROWS, "pt") > area, `${names.length}`);
  globalThis.viewport = area;
  return { ...mounted, rows, names, mid, area };
};
const midWhole = ({ view, focus, rows, mid, area }, why) => {
  let whole = 0;
  for (let y = 0; y <= rows.at(-1).bottom + 8 - area; y++) {
    globalThis.scrollY = y;
    draw(view);
    if (clear(mid.id, mid.h)) whole++;
  }
  assert.ok(whole > 0, why);
  globalThis.scrollY = 0;
  focus.focus();
  draw(view);
  for (let i = 0; i < 200 && globalThis.tracked[0] !== "row-r3"; i++) {
    const asked = globalThis.scrolled.length;
    press(view, "down");
    if (globalThis.scrolled.length > asked) likeGpui(view);
  }
  assert.deepEqual(globalThis.tracked, ["row-r3"], why);
  assert.ok(clear(mid.id, mid.h), why);
};

test("beside an Other panes card taller than the list, a second Other panes card that fits shows whole between the fixed headings, reached by scrolling and by the keyboard, in a list too short for every heading and that card", async () => {
  midWhole(await twoOthers(), "unfolded");
});

test("with Other panes folded, the room between the fixed headings still fits its second card as it was when unfolded, at every scroll position, and after unfolding that card shows whole by scrolling and by the keyboard", async () => {
  const setup = await twoOthers(), { view, names, mid, area } = setup;
  globalThis.scrollY = 0;
  draw(view);
  click("others");
  draw(view);
  assert.ok(shut("others") && !globalThis.ids.includes("seg-line-s10"));
  let checked = 0;
  for (let y = 0; y <= 400; y += 7) {
    globalThis.scrollY = y;
    globalThis.scrolled = [];
    draw(view);
    likeGpui(view);
    const { up, down } = room();
    assert.ok(area - up - down >= mid.h + 2 * styleOf(ROWS, "pt") - 0.5, `${y} ${up} ${down}`);
    if (places(names).list.some((id) => onScreen().get(`fold-${id}`) + 30 <= up + 0.5)) checked++;
  }
  assert.ok(checked > 0);
  globalThis.scrollY = 0;
  draw(view);
  click("others");
  draw(view);
  assert.ok(!shut("others"));
  midWhole(setup, "unfolded again");
});

test("the list draws its parts in order: the filter row, the first heading, then the list area with the headings scrolled past, the cards and the headings below, then the usage rings", async () => {
  store.set("usage.rings", { accounts: [{ name: "Claude", logo: "mods/usage/claude.svg", percent: 10, reset: "in 1h" }] });
  const { view, rows } = await fixedPlaces();
  globalThis.viewport = 280;
  globalThis.scrollY = rows.find((r) => r.heading === "section-working").top + 20;
  draw(view);
  const parts = (id) => kids(globalThis.logs.get(id)).map((log) => log.find(([k]) => k === "id")?.[1]);
  assert.deepEqual(parts("glass-sidebar-list"), ["glass-sidebar-keys-list", "glass-sidebar-filters", STICKY, AREA, "glass-sidebar-usage"]);
  assert.deepEqual(parts(AREA), [STACK, ROWS, BELOW]);
});

test("in the list the ring group is the keyboard stop right after the headings fixed below the cards, as on screen: Enter and Space open the Usage window, Up moves back, and the group has a spoken name from its rings", async () => {
  store.set("usage.rings", TWO_RINGS);
  const { view, focus } = await fixedPlaces();
  globalThis.viewport = 280;
  focus.focus();
  draw(view);
  const below = childrenOf(BELOW).map((el) => idOf(el)).map(headingOf);
  assert.ok(below.length > 0);
  const seen = walkToEnd(view);
  assert.equal(seen.at(-1), "glass-sidebar-usage");
  assert.equal(seen.at(-2), below.at(-1));
  assert.ok(under(seen.at(-2)));
  commands = [];
  press(view, "enter");
  press(view, "space");
  assert.deepEqual(commands, [["usage.window", undefined], ["usage.window", undefined]]);
  assert.equal(store.get("glass-sidebar.folded").join(), "others");
  press(view, "up");
  assert.deepEqual(globalThis.tracked, [below.at(-1)]);
  const label = globalThis.labels.get("glass-sidebar-usage");
  assert.ok(usageRings(TWO_RINGS).every((a) => label.includes(ringLabel(a))));
});

test("with every section folded and usage figures present, the rings' keyboard stop comes right after the last heading, as on screen", async () => {
  split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  store.set("glass-sidebar.folded", ["blocked", "done", "working", "idle", "waiting", "handoff", "away", "others"]);
  store.set("usage.rings", TWO_RINGS);
  const { view, focus } = await mount();
  save(SEARCH, loaded(5));
  globalThis.viewport = SCREEN;
  focus.focus();
  draw(view);
  const headings = globalThis.ids.filter((id) => /^fold-/.test(id ?? "")).map(headingOf);
  assert.ok(headings.length >= 5);
  const seen = walkToEnd(view);
  assert.equal(seen.at(-1), "glass-sidebar-usage");
  assert.equal(seen.at(-2), headings.at(-1));
  assert.deepEqual(seen.slice(seen.indexOf(headings[0]), -1), headings);
  commands = [];
  press(view, "enter");
  press(view, "space");
  assert.deepEqual(commands, [["usage.window", undefined], ["usage.window", undefined]]);
});

test("with every section folded, with one section only and with an empty list, each heading shows once, the fixed places hold headings only while there are some, and the list draws no empty block", async () => {
  split();
  livePanes = livePanes.map((p) => ({ ...p, focused: false }));
  store.set("glass-sidebar.folded", ["blocked", "done", "working", "idle", "handoff", "away", "others"]);
  const folded = await mount();
  save(SEARCH, loaded(5));
  globalThis.viewport = SCREEN;
  draw(folded.view);
  const shown = HEADINGS.filter((id) => globalThis.ids.includes(id));
  assert.ok(shown.length >= 5);
  for (const id of shown) assert.equal(globalThis.ids.filter((x) => x === id).length, 1, id);
  assert.deepEqual(shown.filter(stuck), [shown[0]]);
  assert.ok(!globalThis.ids.includes(STACK) && !globalThis.ids.includes(BELOW));
  assert.equal(childrenOf(ROWS).length, shown.length - 1);
  globalThis.viewport = 90;
  for (const y of [0, 20, 60, 200]) {
    globalThis.scrollY = y;
    draw(folded.view);
    for (const id of shown) assert.equal(globalThis.ids.filter((x) => x === id).length, 1, `${y} ${id}`);
  }
  store.set("glass-sidebar.folded", []);
  livePanes = [];
  liveSpaces = [];
  globalThis.viewport = SCREEN;
  globalThis.scrollY = 0;
  const one = await mount();
  save(SEARCH, loaded(3));
  draw(one.view);
  assert.deepEqual(HEADINGS.filter(stuck), ["away"]);
  assert.equal(globalThis.ids.filter((x) => x === "away").length, 1);
  assert.equal(cardIds().length, 3);
  assert.ok(!globalThis.ids.includes(STACK) && !globalThis.ids.includes(BELOW));
  assert.ok(!childrenOf(ROWS).some((el) => headingOf(idOf(el))));
  assert.deepEqual(skips(ROWS), []);
  save(SEARCH, loaded(0));
  draw(one.view);
  assert.ok(!globalThis.ids.includes(STICKY) && !globalThis.ids.includes(BELOW));
  assert.deepEqual(HEADINGS.filter(stuck), []);
  assert.deepEqual(childrenOf(ROWS), []);
});

const areaTop = () => styleOf("glass-sidebar-filters", "pb") + (globalThis.logs.has(STICKY) ? HEAD_H + styleOf(STICKY, "pb") : 0);
const noHeadingFirst = async () => {
  livePanes = [];
  save(SEARCH, { ...loaded(0), total: { mine: 30, review: 0 }, done: { mine: false, review: true } });
  const mounted = await mount();
  return { ...mounted, rows: laidOut(mounted.view) };
};

test("when the list starts with no heading, the place under the filter row is absent until a heading has scrolled up to it, then holds that heading alone", async () => {
  const { view, rows } = await noHeadingFirst();
  assert.equal(rows[0].id, "feed-more-mine");
  assert.deepEqual(rows.filter((r) => r.heading).map((r) => r.heading), ["others"]);
  const others = rows.find((r) => r.heading === "others");
  globalThis.viewport = 120;
  globalThis.scrollY = 0;
  draw(view);
  assert.ok(!globalThis.ids.includes(STICKY) && !globalThis.ids.includes(STACK));
  globalThis.scrollY = others.top;
  draw(view);
  assert.deepEqual(HEADINGS.filter(stuck), ["others"]);
  assert.ok(stacked("others") && !globalThis.ids.includes(STICKY) && drawnAt(ROWS, "others") === -1);
});

test("when the list starts with no heading, no card moves on screen beyond the scrolled distance as a heading joins the place under the filter row or leaves it", async () => {
  const { view, rows } = await noHeadingFirst();
  globalThis.viewport = 120;
  const end = rows.at(-1).bottom + 8 - 120, flow = rows.filter((r) => !r.heading);
  let joined = false, left = false, base = null;
  for (const y of [...Array.from({ length: end + 1 }, (_, i) => i), ...Array.from({ length: end + 1 }, (_, i) => end - i)]) {
    const was = stacked("others");
    globalThis.scrollY = y;
    draw(view);
    if (stacked("others") !== was) [joined, left] = [joined || !was, left || was];
    const shown = onScreen(), { up, down } = room();
    for (const r of flow) {
      const s = shown.get(r.id);
      if (s === undefined || s + (r.bottom - r.top) <= up || s >= 120 - down) continue;
      const at = areaTop() + s - (r.top - y);
      base ??= at;
      assert.ok(Math.abs(at - base) < 0.5, `${y} ${r.id} drawn ${at - base} from its place`);
    }
  }
  assert.ok(joined && left && base !== null);
});

test("scrolled deep, a changed filter or a shorter list shows each heading once in section order, and a pointer move afterwards asks for no redraw", async () => {
  const { view } = await fixedPlaces();
  save(SEARCH, loaded(40));
  laidOut(view);
  globalThis.viewport = SCREEN;
  globalThis.scrollY = 2000;
  draw(view);
  const check = (why) => {
    const names = [...HEADINGS, "section-handoff"].filter((id) => globalThis.ids.includes(id)), { top, list, bottom } = places(names);
    for (const id of names) assert.equal(globalThis.ids.filter((x) => x === id).length, 1, `${why} ${id}`);
    const lead = names.find((id) => stuck(id) && !stacked(id));
    assert.deepEqual([lead, ...top, ...list, ...bottom].filter(Boolean), names, why);
    const cx = counting();
    handlerOf(ROWS, "on_mouse_move")({}, cx);
    assert.equal(cx.notified, 0, why);
  };
  check("deep");
  click("filter-review");
  draw(view);
  check("review");
  click("filter-all");
  save(SEARCH, loaded(3));
  draw(view);
  check("shorter");
});

const spaceCards = () => globalThis.ids.filter((id) => /^card-space:[^-]*$/.test(id ?? ""));
const railSpaces = () => globalThis.ids.filter((id) => /^rail-(agent|pr)-space:[^-]*$/.test(id ?? ""));

test("each open space has exactly one card in the list, the rail and the hover overlay: a space with two agents and a shell, a space with agents on a worktree beside a shell outside the repo, and an empty space", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(spaceCards(), ["card-space:s1", "card-space:s2"]);
  assert.deepEqual(globalThis.ids.filter((id) => /^line-[^-]*$/.test(id ?? "")), ["line-s3"]);
  assert.deepEqual(sectionIds(), ["section-blocked", "section-working"]);
  const { feed, agents, cards } = gathered();
  assert.deepEqual([...feed, ...agents, ...cards].map((c) => c.key).sort(), ["s3", "space:s1", "space:s2"]);
  assert.deepEqual(agents.map((c) => c.rows.map((r) => r.pane)), [["p1", "p3", "p4"], ["p2", "p5", "p6", "p7"]]);
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(railSpaces(), ["rail-agent-space:s1", "rail-agent-space:s2"]);
  assert.deepEqual(globalThis.ids.filter((id) => /^rail-card-[^-]*$/.test(id ?? "")), ["rail-card-s3"]);
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.deepEqual(spaceCards(), ["card-space:s1", "card-space:s2"]);
});

test("a space's card sits in the section of its most pressing pane, needs you, then working, then done, then idle, shows only that status mark, and a click or Enter goes to the pane that needs you, else to the last active pane, in that space", async () => {
  const { view, focus } = await mount();
  focus.focus();
  draw(view);
  const s1 = AGENT("p1"), s2 = AGENT("p7"), markOf = (id) => JSON.stringify(kids(kids(faceOf(id))[0]).at(-1));
  assert.equal(sectionOf(s1), "section-blocked");
  assert.equal(sectionOf(s2), "section-working");
  assert.ok(globalThis.labels.get(s2).includes(STATUS.working) && !globalThis.labels.get(s2).includes(STATUS.idle));
  const working = markOf(s2);
  click(s2);
  assert.deepEqual(commands, [["space.select", { id: "s2" }], ["tab.select", { id: "b1" }], ["pane.focus", { pane: "p7" }]]);
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, status: "idle" } : p));
  draw(view);
  assert.equal(sectionOf(s1), "section-done");
  assert.notEqual(markOf(s1), working);
  click(s1);
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p1" }]);
  livePanes = livePanes.map((p) => (p.pane === "p5" ? { ...p, status: "blocked" } : p));
  draw(view);
  assert.equal(sectionOf(s2), "section-blocked");
  assert.equal(spaceCards().filter((id) => id === s2).length, 1);
  commands = [];
  for (let i = 0; i < 12 && !globalThis.tracked.includes(s2); i++) press(view, "down");
  press(view, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p5" }]);
  livePanes = livePanes.map((p) => (["p5", "p7"].includes(p.pane) ? { ...p, status: "idle" } : p));
  draw(view);
  assert.equal(sectionOf(s2), "section-idle");
});

test("two spaces on one pull request get a card each, both naming the pull request, and that pull request gets no card on GitHub only", async () => {
  prs.feature = [open(412)];
  found.mine = [mine(412, { url: "https://github.com/acme/shop/pull/412", title: "Port the parser" })];
  livePanes.push(pane("p8", "d1", { status: "done", title: "check the parser", cwd: "/wt/shop/feature", branch: "feature", program: agent() }));
  liveSpaces.push({ id: "s4", name: "review", active: false, machine: null, folder: "/wt/shop/feature", tabs: [{ id: "d1", active: true }] });
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(new Set(cardIds()), new Set([CARD, "card-space:s4"]));
  for (const id of cardIds()) assert.match(textsIn(globalThis.logs.get(`${id}-pr`)).join(""), /412/, id);
  assert.equal(sectionOf("card-space:s4"), "section-done");
  assert.ok(!globalThis.ids.includes(away(412, "acme/shop")) && !globalThis.ids.includes("away"));
  click("card-space:s4");
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p8" }]);
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(railSpaces().filter((id) => id.startsWith("rail-pr-")), ["rail-pr-space:s4", "rail-pr-space:s2"]);
});

test("two spaces on one checkout with no agent and no pull request each get their own card under Other panes, with their own lines and folds", async () => {
  shellsOnly();
  livePanes.push(pane("p8", "d1", { title: "tail", cwd: "/wt/shop/feature", branch: "feature" }));
  liveSpaces.push({ id: "s4", name: "logs", active: false, machine: null, folder: "/wt/shop/feature", tabs: [{ id: "d1", active: true }] });
  const { view } = await mount();
  draw(view);
  assert.ok(before(`line-${TREE_LINE}`, `line-s4:${TREE}`));
  click(`line-s4:${TREE}`);
  draw(view);
  assert.ok(globalThis.ids.includes("row-p8") && !globalThis.ids.includes("row-p2"));
  assert.deepEqual(gathered().cards.map((c) => c.key), ["s1", "s2", "s3", "s4"]);
});

test("a space holding two pull requests shows the lead pane's on its card with a +1 on the number pill, counting two panes on the other one once, its spoken label names the other one once, and neither shows anywhere else", async () => {
  repos["/wt/shop/fix"] = { top: "/wt/shop/fix", dir: "/r/shop/.git/worktrees/fix", common: "/r/shop/.git", head: "refs/heads/fix" };
  livePanes.push(pane("p8", "b1", { title: "tests", cwd: "/wt/shop/fix", branch: "fix" }), pane("p9", "b1", { title: "lint", cwd: "/wt/shop/fix", branch: "fix" }));
  prs.feature = [open(412)];
  prs.fix = [open(413, { headRefName: "fix", title: "Fix the cart" })];
  found.mine = [mine(413, { url: "https://github.com/acme/shop/pull/413", headRefName: "fix", title: "Fix the cart" })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(cardIds(), [CARD]);
  const pill = textsIn(globalThis.logs.get(`${CARD}-pr`)).join("");
  assert.match(pill, /412/);
  assert.match(pill, /\+1/);
  assert.doesNotMatch(pill, /413|\+2|#/);
  const label = globalThis.labels.get(CARD);
  assert.match(label, /#412/);
  assert.match(label, /1 more/);
  assert.equal(label.match(/#413/g)?.length, 1);
  assert.match(label, /Fix the cart/);
  assert.ok(!globalThis.ids.includes(away(413, "acme/shop")) && !globalThis.ids.includes("away"));
  shownLayout = tree(RAIL);
  draw(view);
  assert.match(textsIn(globalThis.logs.get("rail-pr-space:s2-pr")).join(""), /\+1/);
  assert.doesNotMatch(textsIn(globalThis.logs.get("rail-pr-space:s2-pr")).join(""), /#/);
  assert.equal(globalThis.labels.get("rail-pr-space:s2"), label);
  shownLayout = tree();
  livePanes = livePanes.filter((p) => !["p8", "p9"].includes(p.pane));
  draw(view);
  assert.doesNotMatch(textsIn(globalThis.logs.get(`${CARD}-pr`)).join(""), /\+/);
  assert.doesNotMatch(globalThis.labels.get(CARD), /more/);
});

test("a space whose lead pane has no pull request shows another pane's, and pull requests that open spaces hold, the extra one included, get no worktree card and no card on GitHub only, while the others keep theirs", () => {
  const repo = "R", spaces = [{ id: "sA", name: "a", tabs: [{ id: "tA" }] }, { id: "sB", name: "b", tabs: [{ id: "tB" }] }];
  const checkoutOf = (p) => ({ repo, name: "shop", id: p.cwd, main: false, branch: p.branch, remotes: [] });
  const pr = (n, branch) => ({ number: n, draft: false, title: `PR ${n}`, reviewers: [], review: null, checks: null, conflicts: false, updated: NOW - n, url: `https://github.com/acme/shop/pull/${n}`, branch });
  const pulls = { a: pr(1, "a"), b: pr(2, "b"), c: pr(3, "c") };
  const panes = [
    pane("x1", "tA", { cwd: "/wt/a", branch: "a", status: "working", program: agent() }),
    pane("x2", "tA", { cwd: "/wt/b", branch: "b" }),
    pane("y1", "tB", { cwd: "/wt/none", branch: "none", status: "done", program: agent() }),
    pane("y2", "tB", { cwd: "/wt/c", branch: "c" }),
  ];
  const treesOf = () => [{ id: "/wt/b2", branch: "b", path: "/wt/b2", main: false, machine: null }, { id: "/wt/d", branch: "d", path: "/wt/d", main: false, machine: null }];
  const d = pr(4, "d"), e = pr(5, "e");
  const { feed, agents, cards } = gather({ panes, spaces, agents: [], checkoutOf, pullOf: (_r, branch) => (branch === "d" ? d : pulls[branch] ?? null), treesOf, away: { mine: [pulls.b, pulls.c, e], review: [], total: {} } });
  const byKey = new Map(feed.map((c) => [c.key, c]));
  assert.equal(byKey.get("space:sA").pr.number, 1);
  assert.deepEqual(byKey.get("space:sA").extra.map((p) => p.number), [2]);
  assert.equal(byKey.get("space:sA").lead.pane, "x1");
  assert.equal(byKey.get("space:sB").pr.number, 3);
  assert.deepEqual(byKey.get("space:sB").extra, []);
  assert.equal(byKey.get("space:sB").lead.pane, "y1");
  assert.deepEqual(feed.filter((c) => !c.key.startsWith("space:")).map((c) => c.pr.number).sort(), [4, 5]);
  assert.ok(feed.find((c) => c.pr.number === 4).place);
  assert.ok(feed.find((c) => c.pr.number === 5).url);
  assert.deepEqual([agents, cards], [[], []]);
});

test("exactly one card is current while a pane of an open space is focused, also when two spaces share a pull request, and every agent stays in the published order", async () => {
  prs.feature = [open(412)];
  livePanes.push(pane("p8", "d1", { status: "idle", title: "check", cwd: "/wt/shop/feature", branch: "feature", program: agent() }));
  liveAgents = [...liveAgents, { pane: "p8", address: "a-p8", since: null }];
  liveSpaces.push({ id: "s4", name: "review", active: false, machine: null, folder: "/wt/shop/feature", tabs: [{ id: "d1", active: true }] });
  const { view, tick } = await mount();
  await tick();
  const current = () => { const { feed, agents, cards } = view.data().data; return [...feed, ...agents, ...cards].filter((c) => c.active).map((c) => c.key); };
  draw(view);
  assert.deepEqual(current(), ["space:s1"]);
  assert.deepEqual(saidCurrent(), [AGENT("p1")]);
  livePanes = livePanes.map((p) => ({ ...p, focused: p.pane === "p8" }));
  liveSpaces = liveSpaces.map((sp) => ({ ...sp, active: sp.id === "s4" }));
  draw(view);
  assert.deepEqual(current(), ["space:s4"]);
  assert.deepEqual(saidCurrent(), ["card-space:s4"]);
  assert.deepEqual([...order.at(-1)].sort(), ["a-p1", "a-p3", "a-p5", "a-p7", "a-p8"]);
});

const DOCS_MAIN = JSON.stringify([null, "/r/docs"]), DOCS_TREE = JSON.stringify([null, "/wt/docs/notes"]);
const docsRepo = (head) => {
  repos["/r/docs"] = { top: "/r/docs", dir: "/r/docs/.git", common: "/r/docs/.git", head: `refs/heads/${head}` };
  repos["/wt/docs/notes"] = { top: "/wt/docs/notes", dir: "/r/docs/.git/worktrees/notes", common: "/r/docs/.git", head: "refs/heads/notes" };
};

test("the project picker lists every repo a space's card holds, the pull request behind +1 and an Other panes checkout included, and a pick of that repo shows the agent, pull request and Other panes cards that hold it, in the list and the rail", async () => {
  docsRepo("guide");
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, status: "working" } : p));
  livePanes.push(
    pane("p8", "b1", { title: "guide", cwd: "/r/docs", branch: "guide" }),
    pane("p9", "a1", { title: "notes", cwd: "/wt/docs/notes", branch: "notes" }),
    pane("p10", "d1"),
    pane("p11", "d1", { title: "notes", cwd: "/wt/docs/notes", branch: "notes" }),
  );
  liveSpaces.push({ id: "s4", name: "spare", active: false, machine: null, folder: "/r/shop", tabs: [{ id: "d1", active: true }] });
  prs.feature = [open(412)];
  prs.guide = [open(500, { headRefName: "guide", title: "Write the guide" })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const { feed, agents, cards } = view.data().data;
  assert.deepEqual(feed.find((c) => c.key === "space:s2").extra.map((pr) => pr.number), [500]);
  assert.equal(feed.find((c) => c.key === "space:s2").name, "shop");
  assert.equal(agents.find((c) => c.key === "space:s1").name, "shop");
  assert.equal(cards.find((c) => c.key === "s4").name, "shop");
  click(PROJECT_PILL);
  draw(view);
  const names = optionIds().map((id) => globalThis.labels.get(id));
  assert.equal(names.filter((name) => name === "docs").length, 1);
  click(optionNamed("docs"));
  assert.equal(store.get(PROJECT), "docs");
  draw(view);
  assert.deepEqual(new Set(spaceCards()), new Set(["card-space:s1", "card-space:s2"]));
  assert.ok(globalThis.ids.includes(`line-s4:${DOCS_TREE}`) && !globalThis.ids.includes("line-s3"));
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(new Set(railSpaces()), new Set(["rail-agent-space:s1", "rail-pr-space:s2"]));
  assert.ok(globalThis.ids.includes("rail-card-s4") && !globalThis.ids.includes("rail-card-s3"));
  shownLayout = tree();
  store.set(PROJECT, "notes");
  draw(view);
  assert.deepEqual(spaceCards(), []);
  assert.ok(globalThis.ids.includes("line-s3") && !globalThis.ids.includes(`line-s4:${DOCS_TREE}`));
});

test("an Other panes card that spans two repos names each line's own repo on screen and in its spoken label, so two main checkouts read apart, and its rail card names both", async () => {
  shellsOnly();
  docsRepo("main");
  livePanes.push(pane("p8", "a1", { title: "docs", cwd: "/r/docs", branch: "main" }));
  const { view } = await mount();
  draw(view);
  const label = (id) => globalThis.labels.get(id), docs = `line-s1:${DOCS_MAIN}`, shop = `line-${MAIN_LINE}`;
  assert.ok(globalThis.ids.includes(docs) && globalThis.ids.includes(shop));
  assert.deepEqual(textsIn(globalThis.logs.get("repo-s1")).slice(-1), ["shop"]);
  assert.match(drawnTitle(docs), /docs/);
  assert.doesNotMatch(drawnTitle(shop), /docs/);
  assert.notEqual(drawnTitle(docs), drawnTitle(shop));
  assert.match(label(docs), /docs/);
  assert.doesNotMatch(label(docs), /shop/);
  assert.match(label(shop), /shop/);
  assert.doesNotMatch(label(shop), /docs/);
  shownLayout = tree(RAIL);
  draw(view);
  assert.match(label("rail-card-s1"), /shop/);
  assert.match(label("rail-card-s1"), /docs/);
});

const pullAt = (n, branch, extra = {}) => ({ number: n, draft: false, title: `PR ${n}`, reviewers: [], review: null, checks: null, conflicts: false, updated: NOW - n, url: `https://github.com/acme/shop/pull/${n}`, branch, author: "mike", assignees: [], ...extra });
const oneSpace = (panes, pulls, away = {}, agents = []) => gather({
  panes, spaces: [{ id: "sA", name: "a", tabs: [{ id: "tA" }] }], agents,
  checkoutOf: (p) => ({ repo: "R", name: "shop", id: p.cwd, main: false, branch: p.branch, remotes: [] }),
  pullOf: (_r, branch) => pulls[branch] ?? null, away: { me: "mike", mine: [], review: [], total: {}, ...away },
});

test("a space's card shows under Mine and under To review when any pull request it holds is of that kind, and an idle space's card sits under Handed off only when every pull request it holds is handed off", () => {
  const panes = [pane("x1", "tA", { cwd: "/wt/a", branch: "a", status: "idle", program: agent() }), pane("x2", "tA", { cwd: "/wt/b", branch: "b" })];
  const placeIn = (feed) => arrange({ feed, agents: [] }, "all").sections.find((s) => s.cards.some((c) => c.key === "space:sA"))?.status;
  const handed = pullAt(1, "a", { assignees: ["sam"] }), asked = pullAt(2, "b", { author: "ann" });
  const both = oneSpace(panes, { a: handed, b: asked }, { mine: [handed], review: [asked] }).feed;
  assert.equal(both[0].pr.number, 1);
  assert.deepEqual(both[0].extra.map((pr) => pr.number), [2]);
  assert.deepEqual(filtered(both, "mine").map((c) => c.key), ["space:sA"]);
  assert.deepEqual(filtered(both, "review").map((c) => c.key), ["space:sA"]);
  assert.equal(placeIn(both), "idle");
  const kept = pullAt(2, "b");
  const one = oneSpace(panes, { a: handed, b: kept }, { mine: [handed, kept] }).feed;
  assert.deepEqual(filtered(one, "review"), []);
  assert.equal(placeIn(one), "idle");
  const gone = pullAt(2, "b", { assignees: ["ann"] });
  const all = oneSpace(panes, { a: handed, b: gone }, { mine: [handed, gone] }).feed;
  assert.equal(placeIn(all), "handoff");
  const busy = oneSpace(panes.map((p) => (p.pane === "x1" ? { ...p, status: "working" } : p)), { a: handed, b: gone }, { mine: [handed, gone] }).feed;
  assert.equal(placeIn(busy), "working");
});

test("a space's card shows the lead pane's pull request when a pane before it sits on another one, a shell or a less recent agent alike", () => {
  const a = pullAt(1, "a"), b = pullAt(2, "b");
  const shell = oneSpace([pane("x0", "tA", { cwd: "/wt/b", branch: "b" }), pane("x1", "tA", { cwd: "/wt/a", branch: "a", status: "working", program: agent() })], { a, b }).feed[0];
  assert.equal(shell.lead.pane, "x1");
  assert.equal(shell.pr.number, 1);
  assert.deepEqual(shell.extra.map((pr) => pr.number), [2]);
  const crew = [pane("y0", "tA", { cwd: "/wt/b", branch: "b", status: "done", program: agent() }), pane("y1", "tA", { cwd: "/wt/a", branch: "a", status: "done", program: agent() })];
  const older = oneSpace(crew, { a, b }, {}, [{ pane: "y0", since: NOW - 60000 }, { pane: "y1", since: NOW - 1000 }]).feed[0];
  assert.equal(older.lead.pane, "y1");
  assert.equal(older.pr.number, 1);
  assert.deepEqual(older.extra.map((pr) => pr.number), [2]);
});

const parentOf = (log, id) => {
  for (const k of kids(log)) {
    if (k.some(([op, a]) => op === "id" && a === id)) return log;
    const hit = parentOf(k, id);
    if (hit) return hit;
  }
  return null;
};
const listMark = (id) => without(kids(parentOf(globalThis.logs.get(id), `${id}-title`)).at(-1));
const railMark = (id) => JSON.stringify(kids(globalThis.logs.get(id))[0]);

test("an agent card and a pull request card, and their rail tiles, show and speak the most pressing status when the lead pane has a less pressing one", async () => {
  prs.feature = [open(412)];
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, status: "working" } : p));
  liveAgents = liveAgents.map((a) => (a.pane === "p3" ? { ...a, since: NOW - 1000 } : a));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const s1 = AGENT("p1");
  assert.equal(view.data().data.agents.find((c) => c.key === "space:s1").lead.pane, "p3");
  assert.equal(view.data().data.feed.find((c) => c.key === "space:s2").lead.pane, "p7");
  assert.equal(sectionOf(s1), "section-working");
  assert.ok(globalThis.labels.get(s1).includes(STATUS.working) && !globalThis.labels.get(s1).includes(STATUS.done));
  assert.equal(listMark(s1), listMark(CARD));
  const working = listMark(s1);
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(railMark("rail-agent-mark-space:s1"), railMark("rail-pr-mark-space:s2"));
  const railWorking = railMark("rail-agent-mark-space:s1");
  assert.ok(globalThis.labels.get("rail-agent-space:s1").includes(STATUS.working) && !globalThis.labels.get("rail-agent-space:s1").includes(STATUS.done));
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "done" } : p.pane === "p5" ? { ...p, status: "working" } : p));
  shownLayout = tree();
  draw(view);
  assert.equal(view.data().data.feed.find((c) => c.key === "space:s2").lead.pane, "p7");
  assert.equal(sectionOf(CARD), "section-working");
  assert.equal(listMark(CARD), working);
  const busy = view.data().data.rows.find((r) => r.pane === "p5"), spoken = `${busy.title} ${STATUS.working.toLowerCase()}`;
  assert.ok(globalThis.labels.get(CARD).includes(spoken));
  shownLayout = tree(RAIL);
  draw(view);
  assert.equal(railMark("rail-pr-mark-space:s2"), railWorking);
  assert.ok(globalThis.labels.get("rail-pr-space:s2").includes(spoken));
});

test("an opened pull request that its new space holds behind +1, beside the lead pane's pull request, ends the opening state", async () => {
  prs.feature = [open(412)];
  gitDouble();
  const { view, tick } = await withClone();
  click(away(7));
  await settle();
  const [, { folder }] = commands[0];
  await tick();
  draw(view);
  assert.ok(globalThis.logs.has(`${away(7)}-opening`));
  repos[folder] = { top: folder, dir: `${WEB}/.git/worktrees/fix-parser`, common: `${WEB}/.git`, head: "refs/heads/fix/parser", remotes: WEB_REMOTE };
  liveSpaces.push({ id: "s9", name: "fix-parser", active: false, machine: null, folder, tabs: [{ id: "n1", active: true }] });
  livePanes.push(pane("p9", "n1", { cwd: folder, branch: "fix/parser" }), pane("p10", "n1", { status: "working", title: "port", cwd: "/wt/shop/feature", branch: "feature", program: agent() }));
  await tick();
  await tick();
  draw(view);
  const card = view.data().data.feed.find((c) => c.key === "space:s9");
  assert.equal(card.pr.number, 412);
  assert.deepEqual(card.extra.map((pr) => pr.number), [7]);
  assert.ok(!globalThis.ids.includes(away(7)));
  assert.deepEqual(store.get(OPENING), {});
});

const WAITING = "section-waiting";
const ADA = [{ __typename: "User", login: "ada" }];
const waitingOn = (extra = {}, n = 1, branch = "a") => pullAt(n, branch, { reviewers: [{ name: "ada", state: "waiting" }], checks: "passing", wholeReviews: true, threads: 0, ...extra });
const idleOn = (...branches) => branches.map((b, i) => pane(`w${i}`, "tA", { cwd: `/wt/${b}`, branch: b, status: "idle", program: agent() }));
const placedIn = (feed) => arrange({ feed, agents: [] }, "all").sections.find((s) => s.cards.some((c) => c.key === "space:sA"))?.status;
const placeOne = (pr, away = {}, panes = idleOn("a")) => placedIn(oneSpace(panes, { a: pr }, away).feed);
const ranAt = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const namedRun = (name, conclusion, startedAt, extra = {}) => ({ ...run_(conclusion), name, workflowName: "CI", startedAt, ...extra });

test("an idle card whose every pull request is Mike's, asks a reviewer and leaves him nothing sits under Waiting on others, also with checks still running, a list of checks read empty, a team asked, or a reviewer asked again after GitHub's decision says changes requested", () => {
  assert.equal(placeOne(waitingOn()), "waiting");
  assert.equal(placeOne(waitingOn({ checks: "running" })), "waiting");
  assert.equal(placeOne(waitingOn({ checks: "none" })), "waiting");
  assert.equal(placeOne(waitingOn({ reviewers: [{ name: "core", state: "waiting", team: true }] })), "waiting");
  assert.equal(placeOne(waitingOn({ review: "changes", reviewers: [{ name: "ada", state: "waiting" }, { name: "bob", state: "commented" }] })), "waiting");
  const searched = waitingOn({ author: null });
  assert.equal(placeOne(searched, { mine: [searched] }), "waiting");
});

test("each thing left for Mike keeps an idle card in Idle on its own: a draft, conflicts, failing checks, an unresolved thread, an approval, a reviewer's open request for changes, no reviewer asked, and an unknown fact", () => {
  const left = {
    draft: { draft: true }, conflicts: { conflicts: true }, "failing checks": { checks: "failing" }, "an unresolved thread": { threads: 1 }, approved: { review: "approved" },
    "changes requested": { reviewers: [{ name: "ada", state: "waiting" }, { name: "bob", state: "changes" }] },
    "a reviewer who only commented": { reviewers: [{ name: "bob", state: "commented" }] }, "no reviewer": { reviewers: [] },
    "conflicts unknown": { conflicts: null }, "checks unknown": { checks: null }, "threads unknown": { threads: null }, "threads not read": { threads: undefined },
    "draft unknown": { draft: null }, "author unknown": { author: null }, "reviewers unknown": { reviewers: null },
    "reviews or review requests cut short": { wholeReviews: false }, "reviews saved without the whole flag": { wholeReviews: undefined },
  };
  for (const [why, extra] of Object.entries(left)) assert.equal(placeOne(waitingOn(extra)), "idle", why);
  assert.equal(placeOne(waitingOn(), { me: null }), "idle", "Mike's login unknown");
});

const othersPull = (extra = {}, n = 1, branch = "a") => pullAt(n, branch, { author: "rick", reviewers: [], wholeReviews: true, namedRequests: true, ...extra });

test("an idle card for someone else's pull request that asks no review of Mike and is not assigned to him sits under Waiting on others, whatever its conflicts, checks, threads, draft state, approval or reviews", () => {
  const whatever = {
    "no reviewer asked": {}, "a reviewer asked": { reviewers: [{ name: "ada", state: "waiting" }] }, conflicts: { conflicts: true }, "conflicts unknown": { conflicts: null },
    "failing checks": { checks: "failing" }, "checks unknown": { checks: null }, "an unresolved thread": { threads: 3 }, "threads unknown": { threads: null }, draft: { draft: true },
    approved: { review: "approved", reviewers: [{ name: "ada", state: "approved" }] }, "Mike requested changes": { review: "changes", reviewers: [{ name: "mike", state: "changes" }] },
    "Mike approved": { reviewers: [{ name: "Mike", state: "approved" }] }, "Mike commented": { reviewers: [{ name: "mike", state: "commented" }] },
    "another reviewer requested changes": { reviewers: [{ name: "bob", state: "changes" }] }, "assigned to another": { assignees: ["rick"] },
    "a team asked while the review search is whole": { reviewers: [{ name: "core", state: "waiting", team: true }] },
  };
  for (const [why, extra] of Object.entries(whatever)) assert.equal(placeOne(othersPull(extra), { total: { review: 0 } }), "waiting", why);
  const finished = othersPull({ reviewers: [{ name: "core", state: "waiting", team: true }] }, 1), other = othersPull({ author: "ann" }, 9, "z");
  assert.equal(placeOne(finished, { review: [other], total: { review: 1 }, done: { review: false } }), "waiting", "a team asked, with every review request loaded");
});

test("a pull request shaped like decisioncloud 22603, by Rick, with Mike's changes requested and no longer asked, other reviewers asked, nobody assigned and conflicts, sits under Waiting on others", () => {
  const pr = othersPull({
    conflicts: true, checks: "failing", review: "changes", threads: 2,
    reviewers: [{ name: "mike", state: "changes" }, { name: "shannon", state: "waiting" }, { name: "ada", state: "waiting" }],
  });
  assert.equal(placeOne(pr, { total: { review: 0 }, done: { review: true } }), "waiting");
  assert.equal(placeOne(pr), "waiting");
});

test("someone else's pull request that the review search finds, asked of Mike directly or through a team, sits under To review, and one that asks him before the search finds it or is assigned to him stays in Idle", () => {
  const direct = othersPull({ reviewers: [{ name: "Mike", state: "waiting" }] });
  assert.equal(placeOne(direct), "idle", "asked directly, before the review search finds it");
  assert.equal(placeOne(direct, { review: [direct], total: { review: 1 } }), "review", "asked directly, found by the review search");
  const searched = othersPull();
  assert.equal(placeOne(searched, { review: [searched], total: { review: 1 } }), "review", "found by the review search");
  const team = othersPull({ reviewers: [{ name: "core", state: "waiting", team: true }] });
  assert.equal(placeOne(team, { review: [team], total: { review: 1 } }), "review", "asked through a team");
  assert.equal(placeOne(othersPull({ assignees: ["Mike"] })), "idle", "assigned to Mike");
  assert.equal(placeOne(othersPull({ assignees: ["rick", "mike"] })), "idle", "assigned to Mike and the author");
});

test("someone else's pull request stays in Idle while a fact that decides whether Mike must act is unknown, and facts that do not decide it hold nothing", () => {
  const team = { reviewers: [{ name: "core", state: "waiting", team: true }] }, other = othersPull({ author: "ann" }, 9, "z");
  const unknown = {
    "Mike's login": [{}, { me: null }], author: [{ author: null }, {}], assignees: [{ assignees: null }, {}], "assignees not saved": [{ assignees: undefined }, {}],
    "reviewers or requests cut short": [{ wholeReviews: false }, {}], "a review request whose reviewer is unreadable": [{ namedRequests: false }, {}], "requests saved without the named flag": [{ namedRequests: undefined }, {}], "reviews saved without the whole flag": [{ wholeReviews: undefined }, {}], "reviewers not read": [{ reviewers: null }, {}],
    "a team with more review requests than loaded": [team, { review: [other], total: { review: 2 }, done: { review: false } }],
    "a team with the search finished short of its count": [team, { review: [other], total: { review: 2 }, done: { review: true } }],
    "a team with no count of review requests": [team, {}],
  };
  for (const [why, [extra, away]] of Object.entries(unknown)) assert.equal(placeOne(othersPull(extra), away), "idle", why);
  assert.equal(placeOne(othersPull({ conflicts: null, checks: null, threads: undefined, draft: null })), "waiting", "unknown facts that do not decide it");
  assert.equal(placeOne(othersPull({ reviewers: [{ name: "ada", state: "waiting" }] }), { review: [other], total: { review: 5 } }), "waiting", "a person asked while the review search is not whole");
});

test("a card holding several pull requests sits under Waiting on others only when each of them qualifies under the rule for its own author", () => {
  const panes = idleOn("a", "b"), a = waitingOn();
  const place = (b, away = {}) => placedIn(oneSpace(panes, { a, b }, away).feed);
  assert.equal(place(waitingOn({}, 2, "b")), "waiting");
  assert.equal(place(othersPull({ conflicts: true, checks: "failing" }, 2, "b")), "waiting");
  for (const extra of [{ draft: true }, { checks: "failing" }, { threads: 2 }, { reviewers: [] }]) assert.equal(place(waitingOn(extra, 2, "b")), "idle", JSON.stringify(extra));
  for (const extra of [{ assignees: ["mike"] }, { reviewers: [{ name: "mike", state: "waiting" }] }, { assignees: null }]) assert.equal(place(othersPull(extra, 2, "b")), "idle", JSON.stringify(extra));
  const asking = othersPull({}, 2, "b");
  assert.equal(place(asking, { review: [asking] }), "idle");
  const panesOfOthers = idleOn("a", "b"), both = (a2, b2) => placedIn(oneSpace(panesOfOthers, { a: a2, b: b2 }).feed);
  assert.equal(both(othersPull({ draft: true }), othersPull({ author: "ann" }, 2, "b")), "waiting");
  assert.equal(both(othersPull(), othersPull({ assignees: ["mike"] }, 2, "b")), "idle");
  assert.equal(both(othersPull(), waitingOn({ conflicts: true }, 2, "b")), "idle");
});

test("a pull request whose author is Mike's login in another letter case sorts as his own, also when the author search does not list it", () => {
  assert.equal(placeOne(waitingOn({ author: "Mike" })), "waiting");
  assert.equal(placeOne(waitingOn({ author: "Mike", conflicts: true })), "idle");
  assert.equal(placeOne(waitingOn({ author: "Mike", reviewers: [] })), "idle");
});

test("a review request whose reviewer GitHub does not name keeps someone else's card in Idle from the search and from the details read through its save, and leaves Mike's own sorting as before", () => {
  const hidden = { reviewRequests: [{ __typename: "User", login: "ada" }, null] }, named = { reviewRequests: [{ __typename: "User", login: "ada" }] };
  const searchedAs = (extra) => ({ ...viaSearch(node(7, { author: { login: "rick" }, ...extra })), threads: 0 });
  assert.equal(placeOne(searchedAs(named)), "waiting");
  assert.equal(placeOne(searchedAs(hidden)), "idle");
  const savedAs = (extra) => searchOf(JSON.parse(JSON.stringify({ me: "mike", mine: [], review: [searchedAs(extra)], total: { mine: 0, review: 1 }, done: { mine: true, review: true } }))).review[0];
  assert.equal(savedAs(named).namedRequests, true);
  assert.equal(savedAs(hidden).namedRequests, false);
  const detailed = (who, extra) => {
    const n = node(7, { author: { login: who }, ...extra }), facts = viaDetails(n);
    const saved = detailOf(JSON.parse(JSON.stringify({ [urlOf(7)]: { threads: 0, behind: 0, addressed: [], facts } })), urlOf(7)).facts;
    const branch = (who === "mike" ? waitingOn : othersPull)({ wholeReviews: false, namedRequests: false, checks: "passing", threads: 0, oid: facts.oid, updated: facts.updated, url: urlOf(7) }, 7, "a");
    return placeOne(withFacts(branch, saved));
  };
  assert.equal(detailed("rick", named), "waiting");
  assert.equal(detailed("rick", hidden), "idle");
  assert.equal(detailed("mike", named), "waiting");
  assert.equal(detailed("mike", hidden), "waiting");
  assert.equal(placeOne(waitingOn({ namedRequests: false })), "waiting");
});

test("Mike's own pull requests, a review asked of him aside, sort as before whatever the review search holds", () => {
  const busy = { review: [othersPull({ author: "ann" }, 9, "z")], total: { review: 5 } };
  assert.equal(placeOne(waitingOn(), busy), "waiting");
  assert.equal(placeOne(waitingOn({ reviewers: [{ name: "core", state: "waiting", team: true }] }), busy), "waiting");
  assert.equal(placeOne(waitingOn({ conflicts: true }), busy), "idle");
  assert.equal(placeOne(waitingOn({ reviewers: [] }), busy), "idle");
  assert.equal(placeOne(waitingOn({ assignees: null }), busy), "waiting");
});

test("a review asked of Mike, a card in Needs you, Done or Working, a Handed off card and an On GitHub only card stay where they are", () => {
  const pr = waitingOn();
  assert.equal(placeOne(pr, { review: [pr] }), "idle");
  assert.equal(placeOne(waitingOn({ reviewers: [{ name: "ada", state: "waiting" }, { name: "Mike", state: "waiting" }] })), "idle");
  for (const status of ["blocked", "done", "working"]) assert.equal(placeOne(pr, {}, idleOn("a").map((p) => ({ ...p, status }))), status, status);
  assert.equal(placeOne(waitingOn({ assignees: ["sam"] })), "handoff");
  const github = gather({ panes: [], spaces: [], agents: [], away: { me: "mike", mine: [pr], review: [], total: {} } }), shown = arrange(github, "all");
  assert.deepEqual([shown.sections, shown.away.map((c) => c.pr.number)], [[], [1]]);
});

test("someone else's pull request that would wait on others stays in Needs you, Done or Working with its agent, and To review keeps one that asks for Mike's review", () => {
  const pr = othersPull();
  for (const status of ["blocked", "done", "working"]) assert.equal(placeOne(pr, {}, idleOn("a").map((p) => ({ ...p, status }))), status, status);
  const asked = othersPull({ reviewers: [{ name: "mike", state: "waiting" }] });
  const github = gather({ panes: [], spaces: [], agents: [], away: { me: "mike", mine: [], review: [asked], total: { review: 1 } } });
  const shown = arrange({ ...github, feed: github.feed.map((card) => ({ ...card, waiting: true })) }, "all");
  assert.deepEqual([shown.sections.map((s) => [s.status, s.cards.map((c) => c.pr.number)]), shown.away], [[["review", [1]]], []]);
  assert.equal(placeOne(othersPull({ assignees: ["sam"] })), "waiting", "someone else's pull request is never handed off");
});

const waitingFixture = () => {
  livePanes = livePanes.map((p) => (["p3", "p5", "p7"].includes(p.pane) ? { ...p, status: "idle" } : p));
  alone("p3", "s4");
  prs.feature = [open(412, { reviewDecision: "CHANGES_REQUESTED", latestReviews: [review("ada", "CHANGES_REQUESTED")], reviewRequests: ADA,
    statusCheckRollup: [namedRun("PR Checks (8.5)", "CANCELLED", ranAt(10)), namedRun("PR Checks (8.5)", "SUCCESS", ranAt(5))] })];
  threads.PR_412 = detail([true], 0);
  found.mine = [mine(7, { assignees: who("ada") }), mine(8, { reviewRequests: ADA, statusCheckRollup: [run_("SUCCESS")] })];
  threads.PR_8 = detail([], 0);
};
const waitingMounted = async (part = "list", extra = {}) => {
  const mounted = await mount(part, extra);
  await mounted.tick();
  await mounted.tick();
  draw(mounted.view);
  return mounted;
};

test("Waiting on others shows after Idle and before Handed off with its count, in the list, the hover overlay and the rail's order, and On GitHub only keeps its cards", async () => {
  waitingFixture();
  const { view } = await waitingMounted();
  const placed = () => {
    assert.equal(sectionOf(CARD), WAITING);
    assert.equal(sectionOf(AGENT("p3")), "section-idle");
    assert.equal(sectionOf(away(7)), HANDOFF);
    assert.equal(sectionOf(away(8)), "away");
    assert.ok(before("section-idle", WAITING) && before(WAITING, HANDOFF));
    assert.equal(headingCount(WAITING), "1");
    assert.ok(globalThis.labels.get(WAITING).includes("1"));
  };
  placed();
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(railTiles(), [RAIL_AGENT("p1"), RAIL_AGENT("p3"), "rail-pr-space:s2", `rail-pr-${away(7).slice(5)}`, "rail-away-gap", `rail-pr-${away(8).slice(5)}`]);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  placed();
});

test("Waiting on others shows only while it holds a card", async () => {
  waitingFixture();
  threads.PR_412 = detail([false], 0);
  await waitingMounted();
  assert.equal(sectionOf(CARD), "section-idle");
  assert.ok(!globalThis.ids.includes(WAITING));
});

test("the Waiting on others section folds by click and by keyboard, keeps its fold across a restart, is one keyboard stop, and its agents keep their place in the published agent order", async () => {
  waitingFixture();
  const { view, focus } = await waitingMounted();
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
  click("section-idle");
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p5", "a-p7", "a-p3"]);
  click("section-idle");
  focus.focus();
  draw(view);
  const walked = [];
  for (let i = 0; i < 30 && !globalThis.tracked.includes(HANDOFF); i++) {
    press(view, "down");
    walked.push(globalThis.tracked[0]);
  }
  assert.equal(walked.filter((id) => id === WAITING).length, 1);
  assert.ok(walked.indexOf(WAITING) < walked.indexOf(CARD) && walked.indexOf(CARD) < walked.indexOf(HANDOFF));
  press(view, "up");
  press(view, "up");
  assert.ok(globalThis.tracked.includes(WAITING));
  press(view, "left");
  assert.deepEqual(store.get("glass-sidebar.folded"), ["waiting"]);
  assert.ok(!globalThis.ids.includes(CARD));
  press(view, "down");
  assert.ok(globalThis.tracked.includes(HANDOFF));
  const again = await mount();
  draw(again.view);
  assert.ok(globalThis.ids.includes(WAITING) && !globalThis.ids.includes(CARD));
  assert.equal(headingCount(WAITING), "1");
  click(WAITING);
  draw(again.view);
  assert.deepEqual(store.get("glass-sidebar.folded"), []);
  assert.ok(globalThis.ids.includes(CARD));
});

test("at every scroll position, in the open sidebar and the hover overlay, the Waiting on others heading shows once in section order with the other headings, and each heading stays one keyboard stop", async () => {
  livePanes = livePanes.map((p) => (["p5", "p7"].includes(p.pane) ? { ...p, status: "idle" } : p));
  const url = "https://github.com/acme/shop/pull/412";
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", author: "mike", url, reviewers: [{ name: "ada", state: "waiting" }], checks: "passing", wholeReviews: true, conflicts: false } });
  save(DETAILS, { [url]: { threads: 0, behind: 0 } });
  for (const part of ["list", "peek"]) {
    if (part === "peek") shownLayout = tree(RAIL);
    const { view, focus, lead, names, end } = await fixedPlaces(part, part === "peek" ? { overlay: "o1" } : {});
    const all = [lead, ...names];
    assert.ok(all.indexOf("section-done") < all.indexOf(WAITING) && all.indexOf(WAITING) < all.indexOf("away"), part);
    for (let y = 0; y <= end; y += 13) {
      globalThis.scrollY = y;
      draw(view);
      const { top, list, bottom } = places(names);
      assert.deepEqual([...top, ...list, ...bottom], names, `${part} ${y}`);
      assert.equal(globalThis.ids.filter((x) => x === WAITING).length, 1, `${part} ${y}`);
    }
    if (part === "peek") continue;
    globalThis.scrollY = 0;
    focus.focus();
    draw(view);
    const headings = [];
    for (let i = 0; i < 200; i++) {
      const from = globalThis.tracked[0], asked = globalThis.scrolled.length;
      press(view, "down");
      if (globalThis.tracked[0] === from) break;
      if (globalThis.scrolled.length > asked) likeGpui(view);
      if (all.includes(globalThis.tracked[0])) headings.push(globalThis.tracked[0]);
    }
    assert.deepEqual(headings, all);
  }
});

test("a qualifying pull request in a worktree with no pane sits under Waiting on others, and one with something left for Mike stays in Idle", () => {
  const placeTree = (pr) => {
    const { feed } = gather({
      panes: [pane("x1", "tA", { cwd: "/wt/a", branch: "a", status: "idle", program: agent() })], spaces: [{ id: "sA", name: "a", tabs: [{ id: "tA" }] }], agents: [],
      checkoutOf: (p) => ({ repo: "R", name: "shop", id: p.cwd, main: false, branch: p.branch, remotes: [] }),
      pullOf: (_r, branch) => (branch === "d" ? pr : null), treesOf: () => [{ id: "/wt/d", branch: "d", path: "/wt/d", main: false, machine: null }],
      away: { me: "mike", mine: [], review: [], total: {} },
    });
    const key = headKey("R", "d");
    assert.ok(feed.some((c) => c.key === key && !c.url && c.rows.length === 0));
    return arrange({ feed, agents: [] }, "all").sections.find((s) => s.cards.some((c) => c.key === key))?.status;
  };
  assert.equal(placeTree(waitingOn({}, 4, "d")), "waiting");
  assert.equal(placeTree(waitingOn({ checks: "failing" }, 4, "d")), "idle");
  assert.equal(placeTree(othersPull({ checks: "failing", conflicts: true }, 4, "d")), "waiting");
  assert.equal(placeTree(othersPull({ assignees: ["mike"] }, 4, "d")), "idle");
});

test("with Waiting on others folded, every agent stays in the published order, its agents after those of the sections still open, also after a restart", async () => {
  waitingFixture();
  repos["/wt/shop/fix"] = { top: "/wt/shop/fix", dir: "/r/shop/.git/worktrees/fix", common: "/r/shop/.git", head: "refs/heads/fix" };
  livePanes.push(pane("p9", "x9", { status: "idle", title: "hand off", cwd: "/wt/shop/fix", branch: "fix", program: agent() }));
  alone("p9", "s9");
  liveAgents.push({ pane: "p9", address: "a-p9", since: NOW - 30000 });
  prs.fix = [open(413, { headRefName: "fix", assignees: who("sam") })];
  const { view } = await waitingMounted();
  assert.equal(sectionOf("card-space:s9"), HANDOFF);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7", "a-p9"]);
  click(WAITING);
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p9", "a-p5", "a-p7"]);
  order = [];
  await waitingMounted();
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p9", "a-p5", "a-p7"]);
});

const viaDetails = (n) => readDetails(JSON.stringify({ data: { p0: n } }), [{ url: urlOf(7) }])[urlOf(7)].facts;
const ROUTES = [["search", viaSearch], ["details", viaDetails]];
const bothChecks = (rollup, want, why) => { for (const [route, read] of ROUTES) assert.equal(read(mine(7, { statusCheckRollup: rollup })).checks, want, `${route}: ${why}`); };

test("of several runs of one check only the latest by time counts in the search and the details read, a run with no start time counting as the latest, while a check whose only or latest run was cancelled still fails and checks that share a name across workflows stay apart", () => {
  const cases = [
    ["a cancelled run done again", [namedRun("PR Checks (8.5)", "CANCELLED", ranAt(10)), namedRun("PR Checks (8.5)", "SUCCESS", ranAt(5))], "passing"],
    ["the latest run cancelled, listed first", [namedRun("Build", "CANCELLED", ranAt(1)), namedRun("Build", "SUCCESS", ranAt(5))], "failing"],
    ["the only run cancelled", [namedRun("Build", "CANCELLED", ranAt(1)), namedRun("Lint", "SUCCESS", ranAt(5))], "failing"],
    ["a cancelled run started again and still queued", [namedRun("Build", "CANCELLED", ranAt(5)), namedRun("Build", null, ZERO, { status: "QUEUED" })], "running"],
    ["a queued run listed before the cancelled one", [namedRun("Build", null, ZERO, { status: "QUEUED" }), namedRun("Build", "CANCELLED", ranAt(5))], "running"],
    ["one name in two workflows", [namedRun("test", "CANCELLED", ranAt(10), { workflowName: "Nightly" }), namedRun("test", "SUCCESS", ranAt(5))], "failing"],
    ["a status posted again, the newer listed first", [{ ...context("SUCCESS"), context: "ci/jenkins", startedAt: ranAt(5) }, { ...context("FAILURE"), context: "ci/jenkins", startedAt: ranAt(10) }], "passing"],
    ["a status that failed when posted again, the newer listed first", [{ ...context("FAILURE"), context: "ci/jenkins", startedAt: ranAt(5) }, { ...context("SUCCESS"), context: "ci/jenkins", startedAt: ranAt(10) }], "failing"],
    ["a status and a check run of one name", [{ ...context("FAILURE"), context: "Build", startedAt: ranAt(10) }, namedRun("Build", "SUCCESS", ranAt(5))], "failing"],
  ];
  for (const [why, rollup, want] of cases) bothChecks(rollup, want, why);
});

test("in the search and the details read a failure followed by a passing run of the same event reads passing, and a failure of one event beside a passing run of another reads failing, as on GitHub's own list", () => {
  const runs = (older, newer, failed = "FAILURE") => [namedRun("Build", failed, ranAt(10), { event: older }), namedRun("Build", "SUCCESS", ranAt(5), { event: newer })];
  bothChecks(runs("pull_request", "pull_request"), "passing", "same event");
  bothChecks(runs("push", "push", "TIMED_OUT"), "passing", "same event, timed out first");
  bothChecks(runs("push", "pull_request"), "failing", "push failed, pull request passed");
  bothChecks(runs("pull_request", "push", "CANCELLED"), "failing", "pull request cancelled, push passed");
  bothChecks([{ ...run_("FAILURE"), name: "CodeRabbit", startedAt: ranAt(10) }, { ...run_("SUCCESS"), name: "CodeRabbit", startedAt: ranAt(5) }], "passing", "a check from no workflow run again");
});

test("a list of checks read whole and empty is none in the search and the details read, one not read is unknown, and one cut short is unknown unless a check it holds failed", () => {
  const contexts = (list, totalCount = list.length) => ({ nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount, nodes: list.map(asRun) } } } }] });
  const three = [namedRun("a", "SUCCESS", ranAt(5)), namedRun("b", "SUCCESS", ranAt(5)), namedRun("c", "SUCCESS", ranAt(5))];
  for (const [route, read] of ROUTES) {
    const checks = (commits) => read({ ...mine(7), commits }).checks;
    assert.equal(checks({ nodes: [{ commit: { statusCheckRollup: null } }] }), "none", route);
    assert.equal(checks(contexts([])), "none", route);
    for (const unread of [{ nodes: [] }, undefined, { nodes: [{ commit: {} }] }, { nodes: [{ commit: { statusCheckRollup: {} } }] }]) assert.equal(checks(unread), null, `${route} ${JSON.stringify(unread)}`);
    assert.equal(checks(contexts(three, 101)), null, route);
    assert.equal(checks(contexts([...three, namedRun("Build", "FAILURE", ranAt(5))], 101)), "failing", route);
    assert.equal(checks(contexts(three)), "passing", route);
  }
});

test("the search asks for no reviews, review requests, checks or merge rules, and the details read asks for the total count of every list whose completeness it judges, and the run's event, workflow, name and start", () => {
  for (const query of [QUERY, PAGES.mine, PAGES.review]) {
    assert.doesNotMatch(query, /\b(latestReviews|latestOpinionatedReviews|reviewRequests|commits|statusCheckRollup|contexts|baseRef|branchProtectionRule|refUpdateRule|rules|defaultBranchRef|pushers|timelineItems|reviewThreads)\b/);
    assert.match(query, new RegExp(`first: ${CAP}\\b`));
  }
  for (const query of [detailsQuery([{ id: "PR_1", base: "main" }])]) {
    assert.match(query, /\bcontexts\(first: 100\) \{ totalCount nodes/);
    for (const field of ["latestReviews", "latestOpinionatedReviews", "reviewRequests"]) assert.match(query, new RegExp(`\\b${field}\\(first: \\d+\\) \\{ totalCount nodes`), field);
    assert.match(query, /\.\.\. on CheckRun \{[^}]*\bname\b[^}]*\bstartedAt\b.*\bworkflowRun \{ event workflow \{ name \} \}/);
    assert.match(query, /\.\.\. on StatusContext \{[^}]*\bcontext\b[^}]*\bcreatedAt\b[^}]*\}/);
    assert.doesNotMatch(query, /\b(mutation|subscription)\b/i);
  }
});

test("reviews and review requests count as read whole only when GitHub holds no more than were read, in the search and the details read, and a saved copy keeps what it was told", () => {
  for (const [route, read] of ROUTES) {
    assert.equal(read(mine(7)).wholeReviews, true, route);
    for (const field of ["latestReviews", "latestOpinionatedReviews", "reviewRequests"]) {
      assert.equal(read({ ...mine(7), [field]: { totalCount: 21, nodes: [] } }).wholeReviews, false, `${route} ${field}`);
      assert.equal(read({ ...mine(7), [field]: undefined })?.wholeReviews ?? false, false, `${route} ${field} missing`);
    }
  }
  assert.equal(searchOf({ mine: [{ ...saved(7), wholeReviews: true }] }).mine[0].wholeReviews, true);
  assert.equal(searchOf({ mine: [saved(7)] }).mine[0].wholeReviews, false);
  const facts = { reviewers: [{ name: "ada", state: "waiting" }, { name: "core", state: "waiting", team: true }], checks: "none", failedChecks: [], testChecks: [], otherChecks: "none", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW, oid: "c0ffee" };
  assert.deepEqual(detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts, facts);
  for (const bad of [{ ...facts, reviewers: [{ name: "ada", state: "asleep" }] }, { ...facts, reviewers: "ada" }, { ...facts, updated: "now" }, { ...facts, oid: "" }, "facts", null]) assert.equal(detailOf({ [urlOf(7)]: { facts: bad } }, urlOf(7)).facts, null, JSON.stringify(bad));
  assert.deepEqual(detailOf({ [urlOf(7)]: { facts: { ...facts, checks: "green", wholeReviews: "yes" } } }, urlOf(7)).facts, { ...facts, checks: null, wholeReviews: false });
  assert.deepEqual(detailOf({ [urlOf(7)]: { facts: { ...facts, reviewers: null } } }, urlOf(7)).facts, { ...facts, reviewers: null, wholeReviews: false, namedRequests: false });
  assert.deepEqual(detailOf({ [urlOf(7)]: { facts: { ...facts, namedRequests: "yes" } } }, urlOf(7)).facts, { ...facts, namedRequests: false });
  assert.equal(readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread() } } }), [{ url: urlOf(7) }])[urlOf(7)].facts, null);
});

test("a reviewer's request for changes stays open after a later comment until they approve, it is dismissed or they are asked again, in the search and the details read, a request known only from the opinionated reviews included, while a reviewer who only commented stays commented", () => {
  for (const [route, read] of ROUTES) {
    const reviewers = (latestOpinionatedReviews, extra = {}) => read(mine(7, { latestReviews: [review("ada", "COMMENTED")], latestOpinionatedReviews, ...extra })).reviewers;
    assert.deepEqual(reviewers([review("ada", "CHANGES_REQUESTED")]), [{ name: "ada", state: "changes" }], route);
    assert.deepEqual(reviewers([review("ada", "CHANGES_REQUESTED")], { reviewRequests: ADA }), [{ name: "ada", state: "waiting" }], route);
    assert.deepEqual(reviewers([review("ada", "APPROVED")]), [{ name: "ada", state: "approved" }], route);
    assert.deepEqual(reviewers([review("ada", "DISMISSED")]), [{ name: "ada", state: "commented" }], route);
    assert.deepEqual(reviewers([]), [{ name: "ada", state: "commented" }], route);
    assert.deepEqual(reviewers([review("bob", "CHANGES_REQUESTED")], { latestReviews: [] }), [{ name: "bob", state: "changes" }], `${route} opinion only`);
  }
});

test("the branch read finds the pull request as gh pr list does, the first open one gh lists for the branch, sends gh exactly that list command, and leaves the checks and the reviews' completeness unknown until the details read answers", async () => {
  prs.feature = [open(413, { title: "Newer" }), open(412, { title: "Older" })];
  assert.equal(readPull(JSON.stringify(prs.feature), "feature").number, 413);
  const one = readPull(JSON.stringify([open(412, { statusCheckRollup: [run_("SUCCESS")], latestOpinionatedReviews: [review("ada", "CHANGES_REQUESTED")] })]), "feature");
  assert.deepEqual([one.checks, one.wholeReviews], [null, false]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.match(globalThis.labels.get(CARD), /#413/);
  assert.doesNotMatch(globalThis.labels.get(CARD), /#412/);
  const [args] = asks.find(([a]) => a.includes("--head=feature"));
  assert.deepEqual(args.slice(0, 6), ["pr", "list", "--state", "open", "--head=feature", "--json"]);
  assert.equal(args.length, 7);
});

test("a pull request from the branch read takes its checks, reviewers and review from the details read, and an approval hidden behind a later comment keeps the card in Idle unless GitHub's decision still asks for reviews", () => {
  const pr = waitingOn({ checks: null, wholeReviews: false, decision: "", oid: "c0ffee", updated: NOW, reviewers: [{ name: "ada", state: "commented" }, { name: "cy", state: "waiting" }] });
  assert.equal(placeOne(pr), "idle");
  const facts = (reviewers) => ({ reviewers, checks: "passing", wholeReviews: true, quorum: true, updated: NOW, oid: "c0ffee" });
  const approved = [{ name: "ada", state: "approved" }, { name: "cy", state: "waiting" }];
  assert.equal(placeOne(withFacts(pr, facts([{ name: "ada", state: "commented" }, { name: "cy", state: "waiting" }]))), "waiting");
  assert.equal(withFacts(pr, facts(approved)).review, "approved");
  assert.equal(placeOne(withFacts(pr, facts(approved))), "idle");
  assert.equal(placeOne(withFacts({ ...pr, decision: "REVIEW_REQUIRED" }, facts(approved))), "waiting");
  assert.equal(withFacts(pr, null), pr);
  const known = facts([{ name: "ada", state: "commented" }, { name: "cy", state: "waiting" }]);
  for (const stale of [{ updated: NOW - 1 }, { oid: "beef" }]) assert.equal(withFacts(pr, { ...known, ...stale }), pr, JSON.stringify(stale));
  assert.equal(withFacts({ ...pr, updated: null }, known).checks, null);
  assert.equal(placeOne(withFacts(pr, { ...known, updated: NOW + 1 })), "waiting");
  const unread = withFacts({ ...pr, checks: "failing" }, { ...known, reviewers: null, checks: null });
  assert.deepEqual([unread.reviewers, unread.wholeReviews, unread.checks], [pr.reviewers, false, "failing"]);
  assert.equal(withFacts({ ...pr, checks: "failing" }, known).checks, "failing");
  assert.equal(withFacts(pr, { ...known, checks: null }).checks, null);
});

test("a checked-out pull request whose details read failed shows no checks mark and stays in Idle", async () => {
  waitingFixture();
  globalThis.host.exec = ((real) => async (command, args, options) => (command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}` ? { code: 1, stdout: "", stderr: "gh: failed" } : real(command, args, options)))(globalThis.host.exec);
  await waitingMounted();
  assert.equal(sectionOf(CARD), "section-idle");
  assert.ok(!globalThis.ids.includes(`${CARD}-checks`));
});

const asksDetails = (command, args) => command === "gh" && args[0] === "api" && args[3] !== `query=${QUERY}` && !Object.values(PAGES).some((q) => args[3] === `query=${q}`);
const detailsWith = (change) => ((real) => async (command, args, options) => {
  const r = await real(command, args, options);
  if (!asksDetails(command, args)) return r;
  return change(JSON.parse(r.stdout), args) ?? r;
})(globalThis.host.exec);
const holdDetails = () => {
  const held = [];
  let holding = true;
  globalThis.host.exec = ((real) => async (command, args, options) => (holding && asksDetails(command, args)
    ? new Promise((resolve) => held.push(() => resolve(real(command, args, options))))
    : real(command, args, options)))(globalThis.host.exec);
  return { held, release: () => { holding = false; held.forEach((go) => go()); } };
};
const CHECKS_PATH = ["commits", "nodes", 0, "commit", "statusCheckRollup"];
const edited = [];
const editNode = (id, edit) => detailsWith((answer, args) => {
  const key = `p${args.filter((a, j) => args[j - 1] === "-f" && /^i\d+=/.test(a)).findIndex((a) => a.endsWith(`=${id}`))}`;
  if (!answer.data?.[key]) return null;
  edited.push(id);
  return edit(answer, key);
});

test("a details answer whose errors touch a pull request's checks, reviews or review requests leaves those facts unknown, a null list of checks with no error still reads as none, and an error on one pull request leaves the others' facts as read", () => {
  const asked = [{ url: urlOf(7) }, { url: urlOf(8) }];
  const empty = (n) => ({ ...mine(n, { reviewRequests: ADA }), commits: { nodes: [{ commit: { statusCheckRollup: null } }] } });
  const read = (errors) => readDetails(JSON.stringify({ data: { p0: empty(7), p1: empty(8) }, ...(errors && { errors }) }), asked);
  const clean = read();
  assert.deepEqual([clean[urlOf(7)].facts.checks, clean[urlOf(7)].facts.wholeReviews], ["none", true]);
  const checks = read([{ message: "boom", path: ["p0", ...CHECKS_PATH] }]);
  assert.equal(checks[urlOf(7)].facts.checks, null);
  assert.equal(checks[urlOf(7)].facts.wholeReviews, true);
  assert.deepEqual(checks[urlOf(8)].facts, clean[urlOf(8)].facts);
  for (const field of ["latestReviews", "latestOpinionatedReviews", "reviewRequests", "author"]) {
    const facts = read([{ path: ["p0", field, "nodes", 0] }])[urlOf(7)].facts;
    assert.deepEqual([facts.reviewers, facts.wholeReviews, facts.checks], [null, false, "none"], field);
  }
  for (const errors of [[{ path: ["p0"] }], [{ message: "no path" }], [{ path: [] }], [{ path: ["p0", "updatedAt"] }]]) assert.equal(read(errors)[urlOf(7)].facts, null, JSON.stringify(errors));
  assert.equal(read([{ message: "no path" }])[urlOf(8)].facts, null);
  assert.equal(read([{ path: ["p0", "reviewThreads"] }])[urlOf(7)].facts.checks, "none");
});

test("a checked-out pull request whose details answer carries an error on its checks stays in Idle, while one whose checks GitHub reads as null with no error moves under Waiting on others", async () => {
  waitingFixture();
  edited.length = 0;
  globalThis.host.exec = editNode("PR_412", (answer, key) => {
    answer.data[key].commits = { nodes: [{ commit: { statusCheckRollup: null } }] };
    return { code: 1, stdout: JSON.stringify({ ...answer, errors: [{ message: "Something went wrong", path: [key, ...CHECKS_PATH] }] }), stderr: "" };
  });
  await waitingMounted();
  assert.ok(edited.includes("PR_412"));
  assert.equal(sectionOf(CARD), "section-idle");
});

test("a checked-out pull request whose checks GitHub reads as null with no error moves under Waiting on others", async () => {
  waitingFixture();
  edited.length = 0;
  globalThis.host.exec = editNode("PR_412", (answer, key) => {
    answer.data[key].commits = { nodes: [{ commit: { statusCheckRollup: null } }] };
    return { code: 0, stdout: JSON.stringify(answer), stderr: "" };
  });
  await waitingMounted();
  assert.ok(edited.includes("PR_412"));
  assert.equal(sectionOf(CARD), WAITING);
});

test("a pull request from the search takes its checks and reviewers from the details answer, since the search reads neither", async () => {
  found.mine = [mine(9, { reviewDecision: "APPROVED", statusCheckRollup: [run_(null, "IN_PROGRESS")], ...gate() })];
  edited.length = 0;
  globalThis.host.exec = editNode("PR_9", (answer, key) => {
    answer.data[key] = { ...answer.data[key], latestReviews: whole([]), latestOpinionatedReviews: whole([review("bob", "CHANGES_REQUESTED")]), commits: asNode(open(9, { statusCheckRollup: [run_("FAILURE")] })).commits };
    return { code: 0, stdout: JSON.stringify(answer), stderr: "" };
  });
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.ok(edited.includes("PR_9"));
  const card = away(9), label = globalThis.labels.get(card);
  assert.ok(globalThis.ids.includes(`${card}-checks`), card);
  assert.ok(label.includes(REASON.review) && !label.includes(REASON.ready), label);
  assert.ok(label.includes("checks failing") && label.includes("bob, requested changes"), label);
});

test("an approved pull request with a failing check that gh pr list can see shows the failure and is in review, not ready to merge, before the details query is asked, and is not ready to merge after the details read failed or answered with the approval met, on another GitHub host, while the same pull request with that check passing is ready to merge", async () => {
  livePanes = livePanes.map((p) => (p.status ? { ...p, status: "idle" } : p));
  const plain = globalThis.host.exec, last = (conclusion) => [namedRun("Build", "SUCCESS", ranAt(30)), namedRun("Lint", conclusion, ranAt(5))];
  const shownWith = async (conclusion, details) => {
    prs.feature = [open(412, { reviewDecision: "APPROVED", url: "https://git.acme.dev/acme/shop/pull/412", statusCheckRollup: last(conclusion), ...gate({ rules: [mustRule("Lint")] }) })];
    globalThis.host.exec = details;
    lookups = [];
    const { view, tick } = await mount();
    await tick();
    draw(view);
    const label = globalThis.labels.get(CARD), early = { asked: lookups.length, shown: globalThis.ids.includes(`${CARD}-checks`), review: label.includes(REASON.review), ready: label.includes(REASON.ready) };
    await tick();
    draw(view);
    const card = view.data().data.feed.find((c) => c.key === "space:s2");
    return { early, late: { asked: lookups.length, checks: card.pr.checks, shown: globalThis.ids.includes(`${CARD}-checks`), ready: globalThis.labels.get(CARD).includes(REASON.ready), approved: [card.pr.review, card.pr.quorum] } };
  };
  const refused = detailsWith(() => ({ code: 1, stdout: "", stderr: "gh: Could not resolve to a node" }));
  const { early, late } = await shownWith("FAILURE", refused);
  assert.deepEqual(early, { asked: 0, shown: true, review: true, ready: false });
  assert.deepEqual(late, { asked: 1, checks: "failing", shown: true, ready: false, approved: [null, null] });
  assert.ok(globalThis.labels.get(CARD).includes(REASON.review));
  assert.deepEqual((await shownWith("FAILURE", plain)).late, { asked: 1, checks: "failing", shown: true, ready: false, approved: ["approved", true] });
  assert.deepEqual((await shownWith("SUCCESS", plain)).late, { asked: 1, checks: "passing", shown: true, ready: true, approved: ["approved", true] });
});

test("the branch read takes a check as failing only when its latest run by workflow and name failed, so a cancelled run that ran again, or an older failure of a run whose event gh does not give, reads unknown, and it never reads passing or none", () => {
  const checks = (statusCheckRollup) => readPull(JSON.stringify([open(412, { statusCheckRollup })]), "feature").checks;
  assert.equal(checks([namedRun("PR Checks", "CANCELLED", ranAt(10)), namedRun("PR Checks", "SUCCESS", ranAt(5))]), null);
  assert.equal(checks([namedRun("PR Checks", "SUCCESS", ranAt(5)), namedRun("PR Checks", "CANCELLED", ranAt(10))]), null);
  assert.equal(checks([namedRun("Build", "FAILURE", ranAt(10)), namedRun("Build", "SUCCESS", ranAt(5))]), null);
  assert.equal(checks([namedRun("Build", "SUCCESS", ranAt(10)), namedRun("Build", "FAILURE", ranAt(5))]), "failing");
  assert.equal(checks([namedRun("Build", "CANCELLED", ranAt(10)), namedRun("Build", null, ZERO, { status: "QUEUED" })]), null);
  assert.equal(checks([namedRun("test", "FAILURE", ranAt(5), { workflowName: "Nightly" }), namedRun("test", "SUCCESS", ranAt(1))]), "failing");
  assert.equal(checks([{ ...context("FAILURE"), context: "ci/jenkins", startedAt: ranAt(5) }]), "failing");
  for (const rollup of [[], [namedRun("Build", "SUCCESS", ranAt(5))], [namedRun("Build", null, ZERO, { status: "IN_PROGRESS" })], undefined]) assert.equal(checks(rollup), null, JSON.stringify(rollup));
});

test("GitHub's review decision travels from the branch read through the saved copy to the card's section, so an approval keeps the card in Idle", () => {
  const read = (reviewDecision) => readPull(JSON.stringify([open(412, { reviewDecision, reviewRequests: ADA })]), "feature");
  const placed = (reviewDecision) => {
    const pr = pullOf({ [FEATURE_PR]: read(reviewDecision) }, SHOP, "feature");
    const facts = { reviewers: [{ name: "ada", state: "waiting" }], checks: "passing", wholeReviews: true, updated: pr.updated, oid: pr.oid };
    return placeOne({ ...withFacts(pr, facts), threads: 0 });
  };
  assert.equal(read("APPROVED").decision, "APPROVED");
  assert.equal(placed("APPROVED"), "idle");
  assert.equal(placed("REVIEW_REQUIRED"), "waiting");
  assert.equal(placed(""), "waiting");
});

const pusher = (state, can = true) => ({ state, authorCanPushToRepository: can });
const prRule = (n) => ({ type: "PULL_REQUEST", parameters: { requiredApprovingReviewCount: n } });
const CLASSIC = (n) => ({ requiresApprovingReviews: true, requiredApprovingReviewCount: n });
const RICK = review("rickdubiel", "APPROVED");
const RULES_22626 = [...Array.from({ length: 12 }, (_, i) => ({ type: i % 2 ? "DELETION" : "REQUIRED_STATUS_CHECKS", parameters: null })), prRule(2), prRule(2)];
const ASKED_TWO = [{ __typename: "User", login: "ada" }, { __typename: "User", login: "bob" }];
const shaped22626 = (approvers = [RICK], extra = {}) => ({ reviewDecision: null, latestReviews: approvers, latestOpinionatedReviews: approvers, reviewRequests: ASKED_TWO,
  ...gate({ classic: CLASSIC(2), rules: RULES_22626, pushers: approvers.map(() => pusher("APPROVED")) }), ...extra });
const GATE_ROUTES = [
  ["search", (extra) => viaSearch(mine(7, extra))],
  ["further page", (extra) => viaPage(mine(7, extra))],
  ["details", (extra) => withFacts(readPull(JSON.stringify([open(7, { reviewDecision: extra.reviewDecision ?? "" })]), "feature"), viaDetails(mine(7, extra)))],
];
const A = pusher("APPROVED");

test("with no review decision, an approval reads as approved only once approvals from people who can push reach the highest count classic protection and every pull request rule ask, in the search and the details read", () => {
  for (const [route, read] of GATE_ROUTES) {
    const reviewOf = (args, opinions = [RICK]) => read({ reviewDecision: null, latestOpinionatedReviews: opinions, ...gate(args) });
    const one = read(shaped22626());
    assert.deepEqual([one.review, one.quorum, one.decision], [null, false, null], `${route} #22626`);
    assert.deepEqual([read(shaped22626([RICK, review("ada", "APPROVED")])).review, read(shaped22626([RICK, review("ada", "APPROVED")])).quorum], ["approved", true], `${route} two approvals`);
    const cases = [
      ["classic 2", { classic: CLASSIC(2), pushers: [A] }, null],
      ["classic 2, two approvals", { classic: CLASSIC(2), pushers: [A, A] }, "approved"],
      ["rules 1 and 3, two approvals", { rules: [prRule(1), prRule(3)], pushers: [A, A] }, null],
      ["rules 1 and 3, three approvals", { rules: [prRule(1), prRule(3)], pushers: [A, A, A] }, "approved"],
      ["classic 3 above rule 1, two approvals", { classic: CLASSIC(3), rules: [prRule(1)], pushers: [A, A] }, null],
      ["classic 3 above rule 1, three approvals", { classic: CLASSIC(3), rules: [prRule(1)], pushers: [A, A, A] }, "approved"],
      ["classic 1 below rule 2, one approval", { classic: CLASSIC(1), rules: [prRule(2)], pushers: [A] }, null],
      ["classic 1 below rule 2, two approvals", { classic: CLASSIC(1), rules: [prRule(2)], pushers: [A, A] }, "approved"],
      ["cli/cli shape: classic not readable, update rule 1, no approval that counts", { update: 1, pushers: [pusher("APPROVED", false)] }, null],
      ["cli/cli shape: classic not readable, update rule 1, one approval that counts", { update: 1, pushers: [A] }, "approved"],
      ["update rule 3 above classic 1 and rule 2, two approvals", { classic: CLASSIC(1), update: 3, rules: [prRule(2)], pushers: [A, A] }, null],
      ["admin shape: classic 2, update rule 0, two rules of 2, one approval", { classic: CLASSIC(2), update: 0, rules: RULES_22626, pushers: [A] }, null],
      ["admin shape: classic 2, update rule 0, two rules of 2, two approvals", { classic: CLASSIC(2), update: 0, rules: RULES_22626, pushers: [A, A] }, "approved"],
      ["one approver cannot push", { classic: CLASSIC(2), pushers: [A, pusher("APPROVED", false)] }, null],
      ["push right not given", { classic: CLASSIC(2), pushers: [A, pusher("APPROVED", null)] }, null],
      ["a request for changes does not count", { classic: CLASSIC(2), pushers: [A, pusher("CHANGES_REQUESTED")] }, null],
      ["a dismissed approval does not count", { classic: CLASSIC(2), pushers: [A, pusher("DISMISSED")] }, null],
    ];
    for (const [why, args, want] of cases) assert.equal(reviewOf(args).review, want, `${route} ${why}`);
  }
});

test("with no review decision and GitHub showing no approval requirement, an approval reads as approved as before, and none reads as approved with no approval", () => {
  for (const [route, read] of GATE_ROUTES) {
    const reviewOf = (args, opinions = [RICK]) => read({ reviewDecision: null, latestOpinionatedReviews: opinions, ...gate(args) });
    assert.deepEqual([reviewOf({}).review, reviewOf({}).quorum], ["approved", true], `${route} no rule`);
    assert.equal(reviewOf({ pushers: [pusher("APPROVED", false)] }).review, "approved", `${route} an approver who cannot push`);
    assert.equal(reviewOf({ classic: { requiresApprovingReviews: false, requiredApprovingReviewCount: 3 }, rules: [{ type: "DELETION", parameters: null }] }).review, "approved", `${route} classic asks no review`);
    assert.equal(reviewOf({ rules: [prRule(0)] }).review, "approved", `${route} rule asks none`);
    assert.equal(reviewOf({ update: 0 }).review, "approved", `${route} update rule asks none`);
    assert.equal(read({ reviewDecision: null, latestOpinionatedReviews: [RICK], ...gate(), baseRef: { ...gate().baseRef, refUpdateRule: { requiredApprovingReviewCount: null } } }).review, "approved", `${route} update rule with no count`);
    assert.equal(reviewOf({ pushers: [pusher("APPROVED", false)], pushersTotal: 21 }).review, "approved", `${route} no requirement, approver list cut short`);
    assert.equal(reviewOf({}, [review("ada", "COMMENTED")]).review, null, `${route} only a comment`);
  }
});

test("with no review decision, an approval does not read as approved while the requirement is not read, cut short or of the wrong shape, or the approvals that count are not read whole", () => {
  for (const [route, read] of GATE_ROUTES) {
    const reviewOf = (fields) => read({ reviewDecision: null, latestOpinionatedReviews: [RICK], ...fields });
    const twoRequired = gate({ classic: CLASSIC(2), pushers: [A] }), trunk = { repository: { defaultBranchRef: ruled() } };
    const readable = reviewOf({ baseRef: { branchProtectionRule: null, refUpdateRule: null, rules: whole([]) }, ...trunk, pushers: whole([A]) });
    assert.deepEqual([readable.review, readable.quorum], ["approved", true], `${route} both branches read, neither requires approvals`);
    const cases = [
      ["no base branch asked", { ...trunk, pushers: whole([A]) }],
      ["base branch null", { baseRef: null, ...trunk, pushers: whole([A]) }],
      ["rules not read", { baseRef: { branchProtectionRule: null, refUpdateRule: null }, ...trunk, pushers: whole([A]) }],
      ["classic rule not read", { baseRef: { refUpdateRule: null, rules: whole([]) }, ...trunk, pushers: whole([A]) }],
      ["update rule not read", { baseRef: { branchProtectionRule: null, rules: whole([]) }, ...trunk, pushers: whole([A]) }],
      ["update rule of the wrong shape", { baseRef: { branchProtectionRule: null, refUpdateRule: "1", rules: whole([]) }, ...trunk, pushers: whole([A]) }],
      ["nothing asked", {}],
      ["update rule's count of the wrong type", gate({ update: "1", pushers: [A] })],
      ["rules cut short", gate({ rules: RULES_22626.slice(0, 13), total: 14, pushers: [A] })],
      ["a rule of the wrong shape", gate({ rules: [null], pushers: [A] })],
      ["a rule's count missing", gate({ rules: [{ type: "PULL_REQUEST", parameters: {} }], pushers: [A] })],
      ["a rule's count of the wrong type", gate({ rules: [prRule("2")], pushers: [A] })],
      ["classic count missing", gate({ classic: { requiresApprovingReviews: true }, pushers: [A] })],
      ["classic of the wrong shape", gate({ classic: "yes", pushers: [A] })],
      ["approvals cut short", { ...twoRequired, pushers: { totalCount: 21, nodes: [A] } }],
      ["approvals not read", { ...twoRequired, pushers: undefined }],
      ["an approval of the wrong shape", { ...twoRequired, pushers: whole([A, null]) }],
    ];
    for (const [why, fields] of cases) {
      const pr = reviewOf(fields);
      assert.deepEqual([pr.review, pr.quorum], [null, null], `${route} ${why}`);
    }
  }
});

const shaped22681 = (approvers = [RICK], extra = {}) => ({ reviewDecision: "APPROVED", latestReviews: approvers, latestOpinionatedReviews: approvers, reviewRequests: ASKED_TWO,
  ...gate({ trunk: { update: 0, rules: RULES_22626 }, pushers: approvers.map(() => A) }), ...extra });

test("a review decision of APPROVED reads as approved only once approvals from people who can push reach the higher of the base branch's and the default branch's requirement, in the search, a further page and the details read", () => {
  for (const [route, read] of GATE_ROUTES) {
    const approved = (args, opinions = [RICK]) => read({ reviewDecision: "APPROVED", latestOpinionatedReviews: opinions, ...gate(args) });
    const one = read(shaped22681());
    assert.deepEqual([one.review, one.quorum, one.decision], [null, false, "APPROVED"], `${route} #22681`);
    const two = read(shaped22681([RICK, review("ada", "APPROVED")]));
    assert.deepEqual([two.review, two.quorum], ["approved", true], `${route} #22681 two approvals`);
    const cases = [
      ["neither branch requires approvals, one approval", { pushers: [A] }, "approved", true],
      ["neither branch requires approvals, no approval that counts", {}, "approved", true],
      ["default branch rule 2, base nothing, one approval", { trunk: { rules: [prRule(2)] }, pushers: [A] }, null, false],
      ["default branch rule 2, base nothing, two approvals", { trunk: { rules: [prRule(2)] }, pushers: [A, A] }, "approved", true],
      ["default branch classic 2, one approval", { trunk: { classic: CLASSIC(2) }, pushers: [A] }, null, false],
      ["default branch update rule 2, one approval", { trunk: { update: 2 }, pushers: [A] }, null, false],
      ["base classic 3 above default branch rule 2, two approvals", { classic: CLASSIC(3), trunk: { rules: [prRule(2)] }, pushers: [A, A] }, null, false],
      ["base classic 3 above default branch rule 2, three approvals", { classic: CLASSIC(3), trunk: { rules: [prRule(2)] }, pushers: [A, A, A] }, "approved", true],
      ["base rule 1 below default branch rule 2, one approval", { rules: [prRule(1)], trunk: { rules: [prRule(2)] }, pushers: [A] }, null, false],
      ["default branch rule 2, one approver cannot push", { trunk: { rules: [prRule(2)] }, pushers: [A, pusher("APPROVED", false)] }, null, false],
    ];
    for (const [why, args, review_, enough] of cases) assert.deepEqual([approved(args).review, approved(args).quorum], [review_, enough], `${route} ${why}`);
    const none = read({ reviewDecision: null, latestOpinionatedReviews: [RICK], ...gate({ trunk: { rules: [prRule(2)] }, pushers: [A] }) });
    assert.deepEqual([none.review, none.quorum], [null, false], `${route} no decision, default branch rule 2, one approval`);
    assert.equal(read({ reviewDecision: null, latestOpinionatedReviews: [RICK, review("ada", "APPROVED")], ...gate({ trunk: { rules: [prRule(2)] }, pushers: [A, A] }) }).review, "approved", `${route} no decision, default branch rule 2, two approvals`);
  }
});

test("a review decision of APPROVED does not read as approved while either branch's requirement is not read, cut short or of the wrong shape", () => {
  for (const [route, read] of GATE_ROUTES) {
    const met = gate({ pushers: [A, A] });
    const cases = [
      ["no requirement asked", {}],
      ["default branch not asked", { baseRef: met.baseRef, pushers: met.pushers }],
      ["repository null", { ...met, repository: null }],
      ["default branch null", { ...met, repository: { defaultBranchRef: null } }],
      ["default branch rules not read", { ...met, repository: { defaultBranchRef: { branchProtectionRule: null, refUpdateRule: null } } }],
      ["default branch rules cut short", gate({ trunk: { rules: RULES_22626.slice(0, 13), total: 14 }, pushers: [A, A] })],
      ["default branch rule's count of the wrong type", gate({ trunk: { rules: [prRule("2")] }, pushers: [A, A] })],
      ["base branch null", { ...met, baseRef: null }],
      ["approvals that count not read", { ...gate({ trunk: { rules: [prRule(2)] } }), pushers: undefined }],
    ];
    for (const [why, fields] of cases) {
      const pr = read({ reviewDecision: "APPROVED", latestOpinionatedReviews: [RICK, review("ada", "APPROVED")], ...fields });
      assert.deepEqual([pr.review, pr.quorum, pr.decision], [null, null, "APPROVED"], `${route} ${why}`);
    }
  }
});

test("an open request for changes outranks any number of approvals that meet both branches' requirements, and a decision of review required reads as not approved", () => {
  for (const [route, read] of GATE_ROUTES) {
    const met = gate({ trunk: { rules: [prRule(2)] }, pushers: [A, A, A] });
    assert.equal(read({ reviewDecision: "CHANGES_REQUESTED", latestOpinionatedReviews: [RICK, review("ada", "APPROVED")], ...met }).review, "changes", `${route} changes requested`);
    assert.equal(read({ reviewDecision: null, latestOpinionatedReviews: [RICK, review("ada", "APPROVED"), review("cy", "APPROVED"), review("bob", "CHANGES_REQUESTED")], ...met }).review, "changes", `${route} open request for changes`);
    assert.equal(read({ reviewDecision: null, latestOpinionatedReviews: [RICK, review("bob", "CHANGES_REQUESTED")] }).review, "changes", `${route} open request for changes, requirement not read`);
    assert.equal(read({ reviewDecision: "REVIEW_REQUIRED", latestOpinionatedReviews: [RICK], ...gate({ pushers: [A] }) }).review, null, `${route} review required`);
  }
});

test("Mike's own pull request with a decision of APPROVED sits under Waiting on others while the requirement is read and not met, stays in Idle while it is unknown or met, and does not read as ready to merge until it is met", () => {
  const approved = [{ name: "rickdubiel", state: "approved" }, { name: "ada", state: "waiting" }];
  assert.equal(placeOne(waitingOn({ decision: "APPROVED", quorum: false, reviewers: approved })), "waiting");
  assert.equal(placeOne(waitingOn({ decision: "APPROVED", quorum: null, reviewers: approved })), "idle");
  assert.equal(placeOne(waitingOn({ decision: "APPROVED", reviewers: approved })), "idle");
  assert.equal(placeOne(waitingOn({ decision: "APPROVED", quorum: true, review: "approved", reviewers: approved })), "idle");
  for (const [route, read] of GATE_ROUTES) {
    const one = { ...read(shaped22681()), checks: "passing", threads: 0 }, two = { ...read(shaped22681([RICK, review("ada", "APPROVED")])), checks: "passing", threads: 0 };
    assert.deepEqual([reasonOf(waitingOn(one), idleOn("a")), placeOne(waitingOn(one))], ["review", "waiting"], `${route} one approval`);
    assert.deepEqual([reasonOf(waitingOn(two), idleOn("a")), placeOne(waitingOn(two))], ["ready", "idle"], `${route} two approvals`);
    const unknown = { ...read({ ...shaped22681(), repository: null }), checks: "passing", threads: 0 };
    assert.deepEqual([reasonOf(waitingOn(unknown), idleOn("a")), placeOne(waitingOn(unknown))], ["review", "idle"], `${route} requirement unknown`);
  }
  const local = readPull(JSON.stringify([open(412, { ...shaped22681([RICK, review("ada", "APPROVED")]), statusCheckRollup: [run_("SUCCESS")] })]), "feature");
  assert.deepEqual([local.review, local.quorum, local.decision], [null, null, "APPROVED"]);
  assert.notEqual(reasonOf({ ...local, checks: "passing" }, idleOn("a")), "ready");
  assert.equal(placeOne(waitingOn({ ...local, checks: "passing", wholeReviews: true, threads: 0 })), "idle");
});

test("Mike's checked-out pull request shaped like #22681 does not read as ready to merge before or after its details are read while one approval counts, and reads ready to merge in Idle once a second one arrives, with no more gh calls than before", async () => {
  waitingFixture();
  prs.feature = [open(412, shaped22681())];
  threads.PR_412 = detail([true], 0);
  const details = holdDetails();
  const { view, tick } = await waitingMounted();
  const card = () => view.data().data.feed.find((c) => c.key === "space:s2");
  assert.deepEqual([details.held.length, lookups.length], [1, 0]);
  assert.deepEqual([card().pr.review, card().pr.quorum, card().pr.decision], [null, null, "APPROVED"]);
  assert.notEqual(card().reason, "ready");
  assert.equal(sectionOf(CARD), "section-idle");
  details.release();
  await tick();
  draw(view);
  assert.equal(sectionOf(CARD), WAITING);
  assert.deepEqual([card().pr.review, card().pr.quorum], [null, false]);
  assert.notEqual(card().reason, "ready");
  assert.deepEqual([searches.length, lookups.length], [1, 1]);
  assert.match(lookups[0][0][3], /\brepository \{ defaultBranchRef \{ branchProtectionRule \{/);
  Date.now = () => NOW + EVERY;
  prs.feature = [open(412, shaped22681([RICK, review("ada", "APPROVED")]))];
  await tick();
  await tick();
  draw(view);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(card().reason, "ready");
  assert.deepEqual([searches.length, lookups.length], [2, 2]);
});

test("Mike's own pull request with an approval and no review decision sits under Waiting on others only once the requirement is read and not met, stays in Idle while it is unknown or met, and a review decision places it as before", () => {
  const approved = [{ name: "rickdubiel", state: "approved" }, { name: "ada", state: "waiting" }];
  assert.equal(placeOne(waitingOn({ decision: null, quorum: false, reviewers: approved })), "waiting");
  assert.equal(placeOne(waitingOn({ decision: null, quorum: null, reviewers: approved })), "idle");
  assert.equal(placeOne(waitingOn({ decision: null, reviewers: approved })), "idle");
  assert.equal(placeOne(waitingOn({ decision: null, quorum: true, review: "approved", reviewers: approved })), "idle");
  assert.equal(placeOne(waitingOn({ decision: "REVIEW_REQUIRED", quorum: null, reviewers: approved })), "waiting");
  assert.equal(placeOne(waitingOn({ decision: null, quorum: null })), "waiting");
  assert.equal(reasonOf(waitingOn({ ...viaSearch(mine(7, shaped22626())), checks: "passing" }), idleOn("a")), "review");
  assert.equal(reasonOf(waitingOn({ ...viaSearch(mine(7, shaped22626([RICK, review("ada", "APPROVED")]))), checks: "passing" }), idleOn("a")), "ready");
});

test("Mike's checked-out pull request shaped like #22626 sits under Waiting on others with its thread resolved and does not read as ready to merge, stays in Idle with the thread open, and reads ready to merge once a second approval that counts arrives, with no more gh calls than before", async () => {
  waitingFixture();
  prs.feature = [open(412, shaped22626())];
  threads.PR_412 = detail([true], 0);
  const { view, tick } = await waitingMounted();
  const card = () => view.data().data.feed.find((c) => c.key === "space:s2");
  assert.equal(sectionOf(CARD), WAITING);
  assert.equal(card().pr.review, null);
  assert.notEqual(card().reason, "ready");
  assert.deepEqual([searches.length, lookups.length], [1, 1]);
  assert.match(lookups[0][0][3], /\bbaseRef \{ target \{ oid \} branchProtectionRule \{/);
  let at = NOW;
  const again = async () => {
    at += EVERY;
    Date.now = () => at;
    await tick();
    await tick();
    draw(view);
  };
  threads.PR_412 = detail([false], 0);
  await again();
  assert.equal(sectionOf(CARD), "section-idle");
  threads.PR_412 = detail([true], 0);
  prs.feature = [open(412, shaped22626([RICK, review("ada", "APPROVED")]))];
  await again();
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(card().reason, "ready");
  assert.deepEqual([searches.length, lookups.length], [3, 3]);
});

test("an error on the base branch's requirement or on who can push leaves the approval unsettled and every other fact of the details answer as read, and the search and a further page, which ask for neither, fail on any error", () => {
  const met = (n) => mine(n, { reviewDecision: null, latestOpinionatedReviews: [RICK], reviewRequests: ADA, statusCheckRollup: [run_("SUCCESS")], ...gate({ classic: CLASSIC(1), pushers: [A] }) });
  const facts = (pr) => [pr.reviewers, pr.checks, pr.wholeReviews, pr.namedRequests];
  for (const path of [["baseRef", "rules"], ["baseRef", "refUpdateRule"], ["baseRef"], ["repository", "defaultBranchRef", "rules"], ["repository"], ["pushers", "nodes", 0, "authorCanPushToRepository"]]) {
    const asked = [{ url: urlOf(7) }, { url: urlOf(8) }], body = { data: { p0: { ...met(7), reviewThreads: thread(false) }, p1: met(8) } };
    const plain = readDetails(JSON.stringify(body), asked), broken = readDetails(JSON.stringify({ ...body, errors: [{ path: ["p0", ...path] }] }), asked);
    assert.deepEqual([plain[urlOf(7)].facts.quorum, broken[urlOf(7)].facts.quorum, broken[urlOf(8)].facts.quorum], [true, null, true], path.join("."));
    assert.deepEqual({ ...broken[urlOf(7)], facts: facts(broken[urlOf(7)].facts) }, { ...plain[urlOf(7)], facts: facts(plain[urlOf(7)].facts) }, path.join("."));
  }
  for (const path of [["mine", "nodes", 0, "baseRef"], ["mine", "nodes", 0, "title"], ["mine", "baseRef"]]) assert.throws(() => readSearch(JSON.stringify({ ...JSON.parse(answer({})), errors: [{ path }] })), path.join("."));
  assert.throws(() => readPage(JSON.stringify({ data: { page: { issueCount: 1, nodes: [lighten(met(7))], pageInfo: { hasNextPage: false } } }, errors: [{ path: ["page", "nodes", 0, "pushers"] }] })));
});

test("for a pull request from the branch read, the details facts decide the approval requirement whatever a search read of the same pull request said", () => {
  const local = { ...readPull(JSON.stringify([open(7, { reviewDecision: "" })]), "feature"), updated: NOW };
  const facts = (enough) => ({ reviewers: [{ name: "rickdubiel", state: "approved" }, { name: "ada", state: "waiting" }], checks: "passing", wholeReviews: true, namedRequests: true, quorum: enough, updated: NOW, oid: "c0ffee" });
  const unknown = withFacts({ ...local, quorum: true, review: "approved" }, facts(null));
  assert.deepEqual([unknown.quorum, unknown.review], [null, null]);
  const known = withFacts({ ...local, quorum: false, review: null }, facts(true));
  assert.deepEqual([known.quorum, known.review], [true, "approved"]);
});

const metNode = (n, extra = {}) => mine(n, { reviewDecision: null, latestOpinionatedReviews: [RICK], ...gate({ classic: CLASSIC(1), pushers: [A] }), ...extra });
const ghRefuses = (errorsFor) => ((real) => async (command, args, options) => {
  const r = await real(command, args, options), search = args[3] === `query=${QUERY}`;
  if (command !== "gh" || args[0] !== "api" || !(search || Object.values(PAGES).some((q) => args[3] === `query=${q}`))) return r;
  const errors = errorsFor(search ? "mine" : "page");
  return errors ? { code: 1, stdout: JSON.stringify({ ...JSON.parse(r.stdout), errors }), stderr: "gh: GraphQL: Resource not accessible by integration" } : r;
})(globalThis.host.exec);
const cardPr = (view, n) => view.data().data.feed.find((c) => c.pr.url === urlOf(n))?.pr;

test("a search that gh exits 1 on with any error keeps the last good search, with one gh call each time", async () => {
  found.mine = [metNode(7)];
  found.review = [asked(31)];
  const { view, tick } = await mount();
  await tick();
  for (const [why, errors] of [["an error on a field", (key) => [{ message: "no", path: [key, "nodes", 0, "title"] }]], ["an error with no path", () => [{ message: "boom" }]]]) {
    globalThis.host.exec = ghRefuses(errors);
    found.mine = [metNode(7), metNode(8)];
    const at = Date.now() + EVERY;
    Date.now = () => at;
    const before = searches.length;
    await tick();
    draw(view);
    assert.ok(!cardIds().includes(away(8)), why);
    assert.ok(cardIds().includes(away(7)) && cardIds().includes(away(31)), why);
    assert.equal(searches.length, before + 1, why);
  }
});

test("a further page that gh exits 1 on with any error fails and keeps the loaded cards, with one gh call", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP + 10 }, (_, i) => metNode(1000 + i));
  found.review = [asked(31)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(cardIds().length, CAP + 1);
  globalThis.host.exec = ghRefuses((key) => key === "page" && [{ message: "no", path: ["page", "nodes", 0, "title"] }]);
  click("feed-more-mine");
  await tick();
  draw(view);
  assert.equal(pages.length, 1);
  assert.equal(cardIds().length, CAP + 1);
  assert.deepEqual(store.get(MORE), { mine: "failed" });
});

test("the details query asks for the base branch's approval and check requirements and who can push for every pull request", () => {
  for (const query of [detailsQuery([{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }])]) {
    assert.match(query, /\bbaseRef \{ target \{ oid \} branchProtectionRule \{ requiresApprovingReviews requiredApprovingReviewCount requiresStatusChecks requiredStatusCheckContexts requiresDeployments \} refUpdateRule \{ requiredApprovingReviewCount requiredStatusCheckContexts \} rules\(first: 100\) \{ totalCount nodes \{ type parameters \{ \.\.\. on PullRequestParameters \{ requiredApprovingReviewCount \} \.\.\. on RequiredStatusChecksParameters \{ requiredStatusChecks \{ context \} \} \.\.\. on WorkflowsParameters \{ workflows \{ path \} \} \} \} \} \}/);
    assert.match(query, /\brepository \{ defaultBranchRef \{ branchProtectionRule \{ requiresApprovingReviews requiredApprovingReviewCount requiresStatusChecks requiredStatusCheckContexts requiresDeployments \} refUpdateRule \{ requiredApprovingReviewCount requiredStatusCheckContexts \} rules\(first: 100\) \{ totalCount nodes \{ type parameters \{ \.\.\. on PullRequestParameters \{ requiredApprovingReviewCount \} \.\.\. on RequiredStatusChecksParameters \{ requiredStatusChecks \{ context \} \} \.\.\. on WorkflowsParameters \{ workflows \{ path \} \} \} \} \} \} trunk: defaultBranchRef \{ name \} \}/);
    assert.match(query, /\bpushers: latestOpinionatedReviews\(first: 20\) \{ totalCount nodes \{ state authorCanPushToRepository \} \}/);
  }
  assert.equal(detailsQuery([{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }]).match(/\bbaseRef \{ target \{ oid \} branchProtectionRule/g).length, 2);
  assert.equal(detailsQuery([{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }]).match(/\brepository \{ defaultBranchRef \{/g).length, 2);
});

const legacy = ({ quorum: _, ...rest }, extra = {}) => ({ ...rest, enough: true, ...extra });
const TWO = [RICK, review("ada", "APPROVED")];
const searched7 = (approvers) => viaSearch(mine(7, shaped22681(approvers)));
const checkedOut = (approvers, n = 412) => readPull(JSON.stringify([open(n, shaped22681(approvers))]), "feature");
const facts7 = (approvers) => viaDetails({ ...mine(7, shaped22681(approvers)), updatedAt: new Date(NOW).toISOString() });
const shownAs = (pr) => waitingOn({ ...pr, checks: "passing", wholeReviews: true, threads: 0 });

test("a pull request or details facts saved before the default branch's requirement counted keep no approval from GitHub's decision or the saved enough, also with no decision, in the checkout pulls, the search results and the details facts, so Mike's card stays in Idle and does not read as ready to merge", () => {
  const search = searchOf({ mine: [legacy(searched7(), { review: "approved" })] }).mine[0];
  const local = pullOf({ [FEATURE_PR]: legacy(checkedOut(), { review: "approved" }) }, SHOP, "feature");
  const facts = detailOf({ [urlOf(7)]: { facts: legacy(facts7()) } }, urlOf(7)).facts;
  const detailed = withFacts({ ...readPull(JSON.stringify([open(7, shaped22681())]), "feature"), updated: NOW }, facts);
  assert.equal(facts.quorum, null);
  for (const [where, pr] of [["search", search], ["checkout", local], ["details", detailed]]) {
    assert.deepEqual([pr.review, pr.quorum, pr.decision], [null, null, "APPROVED"], where);
    assert.notEqual(reasonOf(shownAs(pr), idleOn("a")), "ready", where);
    assert.equal(placeOne(shownAs(pr)), "idle", where);
  }
  const undecided = { review: "approved", decision: null };
  const plain = [["search", searchOf({ mine: [legacy(searched7(), undecided)] }).mine[0]], ["checkout", pullOf({ [FEATURE_PR]: legacy(checkedOut(), undecided) }, SHOP, "feature")]];
  for (const [where, pr] of plain) {
    assert.deepEqual([pr.review, pr.quorum, pr.decision], [null, null, null], `${where} no decision`);
    assert.ok(pr.reviewers.some((r) => r.state === "approved"), `${where} no decision`);
    assert.notEqual(reasonOf(shownAs(pr), idleOn("a")), "ready", `${where} no decision`);
    assert.equal(placeOne(shownAs(pr)), "idle", `${where} no decision`);
  }
  const met = { ...readPull(JSON.stringify([open(7, shaped22681(TWO))]), "feature"), updated: NOW };
  assert.deepEqual([withFacts(met, detailOf({ [urlOf(7)]: { facts: legacy(facts7(TWO)) } }, urlOf(7)).facts).review, withFacts(met, facts7(TWO)).review], [null, "approved"]);
  const changes = searchOf({ mine: [legacy(searched7(), { review: "changes", decision: "CHANGES_REQUESTED" })] }).mine[0];
  assert.equal(changes.review, "changes");
});

test("a pull request and details facts the new version saved keep their approval and their requirement across a restart, also when they were not met", () => {
  const restart = (value) => JSON.parse(JSON.stringify(value));
  for (const [approvers, review_, quorum, place] of [[TWO, "approved", true, "idle"], [[RICK], null, false, "waiting"]]) {
    const search = searchOf(restart({ mine: [searched7(approvers)] })).mine[0];
    const local = pullOf(restart({ [FEATURE_PR]: { ...checkedOut(approvers, 7), updated: NOW } }), SHOP, "feature");
    const detailed = withFacts(local, detailOf(restart({ [urlOf(7)]: { facts: facts7(approvers) } }), urlOf(7)).facts);
    for (const [where, pr] of [["search", search], ["details", detailed]]) {
      assert.deepEqual([pr.review, pr.quorum], [review_, quorum], `${where} ${approvers.length}`);
      assert.equal(placeOne(shownAs(pr)), place, `${where} ${approvers.length}`);
    }
    assert.deepEqual([local.review, local.quorum], [null, null]);
    assert.equal(reasonOf(shownAs(detailed), idleOn("a")) === "ready", quorum, `details ${approvers.length}`);
  }
});

test("old, partial or malformed saved approval facts load with the requirement unknown and no approval", () => {
  const old = saved(7, { review: "approved", decision: null, reviewers: [{ name: "rickdubiel", state: "approved" }] });
  assert.deepEqual([searchOf({ mine: [old] }).mine[0].review, searchOf({ mine: [old] }).mine[0].quorum], [null, null]);
  assert.equal(searchOf({ mine: [{ ...old, decision: "APPROVED" }] }).mine[0].review, null);
  assert.equal(searchOf({ mine: [{ ...old, quorum: true }] }).mine[0].review, "approved");
  for (const quorum of [false, "yes", 1, null]) assert.equal(searchOf({ mine: [{ ...old, quorum }] }).mine[0].review, null, JSON.stringify(quorum));
  for (const quorum of ["yes", 1, {}]) assert.equal(searchOf({ mine: [{ ...old, quorum }] }).mine[0].quorum, null, JSON.stringify(quorum));
  assert.equal(searchOf({ mine: [{ ...old, review: "changes" }] }).mine[0].review, "changes");
  assert.deepEqual([pullOf({ [FEATURE_PR]: { ...old, url: undefined } }, SHOP, "feature").review, pullOf({ [FEATURE_PR]: { ...old, url: undefined, quorum: true } }, SHOP, "feature").quorum], [null, true]);
  const facts = { reviewers: [{ name: "rickdubiel", state: "approved" }], checks: "passing", wholeReviews: true, namedRequests: true, updated: NOW, oid: "c0ffee" };
  for (const extra of [{}, { enough: true }, { quorum: "yes" }, { quorum: 1 }]) assert.equal(detailOf({ [urlOf(7)]: { facts: { ...facts, ...extra } } }, urlOf(7)).facts.quorum, null, JSON.stringify(extra));
  assert.equal(detailOf({ [urlOf(7)]: { facts: { ...facts, quorum: false } } }, urlOf(7)).facts.quorum, false);
  for (const partial of [{ ...facts, oid: undefined, enough: true }, { enough: true }, "approved", null]) assert.equal(detailOf({ [urlOf(7)]: { facts: partial } }, urlOf(7)).facts, null, JSON.stringify(partial));
  assert.equal(searchOf({ mine: [{ ...old, quorum: false }] }).mine[0].quorum, false);
  const approved = [{ name: "rickdubiel", state: "approved" }, { name: "ada", state: "waiting" }];
  const kept = pullOf({ [FEATURE_PR]: waitingOn({ decision: null, quorum: false, reviewers: approved, namedRequests: true }) }, SHOP, "feature");
  assert.deepEqual([kept.quorum, placeOne({ ...kept, threads: 0 })], [false, "waiting"]);
  for (const container of [null, "x", [], { mine: "x" }, { mine: [null, "x", { enough: true }] }]) assert.deepEqual(searchOf(container).mine, [], JSON.stringify(container));
  const local = { ...readPull(JSON.stringify([open(7, { reviewDecision: "" })]), "feature"), updated: NOW };
  assert.equal(withFacts(local, detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts).review, null);
  assert.equal(viaSearch(mine(7, shaped22626(TWO))).review, "approved");
  assert.equal(withFacts(local, viaDetails({ ...mine(7, shaped22626(TWO)), updatedAt: new Date(NOW).toISOString() })).review, "approved");
});

test("Mike's card for a pull request saved before the default branch's requirement counted stays in Idle and not ready to merge from the saved state alone, and follows the new rule once GitHub is read", async () => {
  waitingFixture();
  prs.feature = [open(412, shaped22681())];
  threads.PR_412 = detail([true], 0);
  found.mine = [mine(7, shaped22681())];
  const url = open(412).url;
  save(PULLS, { [FEATURE_PR]: legacy(checkedOut(), { review: "approved", checks: "passing", wholeReviews: true }) });
  save(DETAILS, { [url]: { threads: 0, behind: 0, addressed: [], facts: legacy(readDetails(JSON.stringify({ data: { p0: asNode(open(412, shaped22681())) } }), [{ url }])[url].facts) } });
  save(SEARCH, { me: "mike", mine: [legacy(searched7(), { review: "approved", checks: "passing" })], review: [], total: { mine: 1, review: 0 }, done: { mine: true, review: true } });
  const { view, tick } = await mount();
  draw(view);
  const card = () => view.data().data.feed.find((c) => c.key === "space:s2");
  assert.deepEqual([searches.length, lookups.length, asks.length], [0, 0, 0]);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.deepEqual([card().pr.review, card().pr.quorum, card().pr.decision], [null, null, "APPROVED"]);
  assert.notEqual(card().reason, "ready");
  assert.deepEqual([cardPr(view, 7).review, cardPr(view, 7).quorum], [null, null]);
  await tick();
  await tick();
  draw(view);
  assert.equal(sectionOf(CARD), WAITING);
  assert.deepEqual([card().pr.review, card().pr.quorum], [null, false]);
  assert.deepEqual([cardPr(view, 7).review, cardPr(view, 7).quorum], [null, false]);
  assert.deepEqual([searches.length, lookups.length], [1, 1]);
});

test("a draw from saved state whose pull requests or details are partial, malformed or from an older version shows the card without its approval", async () => {
  waitingFixture();
  const url = open(412).url;
  for (const [pulls, details, search, shown] of [
    [{ [FEATURE_PR]: { number: 412, draft: false, title: "Port the parser", decision: "APPROVED", review: "approved", enough: true } }, { [url]: { facts: { enough: true } } }, { mine: [{ enough: true }] }, true],
    ["garbage", { [url]: "garbage" }, "garbage", false],
    [{ [FEATURE_PR]: legacy(checkedOut(), { review: "approved", reviewers: "x" }) }, { [url]: { facts: { reviewers: "x", enough: true, updated: NOW, oid: "c0ffee" } } }, { mine: "x", total: "x", done: null }, true],
  ]) {
    save(PULLS, pulls);
    save(DETAILS, details);
    save(SEARCH, search);
    const { view } = await mount();
    draw(view);
    const pr = [...view.data().data.feed, ...view.data().data.cards].find((c) => c.key === "space:s2")?.pr;
    assert.deepEqual([globalThis.ids.includes(CARD), globalThis.ids.includes(`${CARD}-pr`)], [true, shown], JSON.stringify(pulls));
    assert.deepEqual(shown ? [pr.review, pr.quorum] : [], shown ? [null, null] : [], JSON.stringify(pulls));
  }
});

test("the details query asks for the author, and your own comment on your pull request never makes you its reviewer in the details facts", () => {
  assert.match(detailsQuery([{ id: "PR_1", base: "main" }]), /\bauthor \{ login \}/);
  const facts = viaDetails(mine(7, { latestReviews: [review("mike", "COMMENTED"), review("ada", "COMMENTED")], latestOpinionatedReviews: [review("mike", "APPROVED")], reviewRequests: [] }));
  assert.deepEqual(facts.reviewers, [{ name: "ada", state: "commented" }]);
  const unknown = viaDetails({ ...mine(7, { latestReviews: [review("mike", "COMMENTED")] }), author: null });
  assert.deepEqual([unknown.reviewers, unknown.wholeReviews, unknown.namedRequests], [[{ name: "mike", state: "commented" }], false, false]);
  const broken = readDetails(JSON.stringify({ data: { p0: mine(7, { latestReviews: [review("ada", "COMMENTED")] }) }, errors: [{ path: ["p0", "author"] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.deepEqual([broken.reviewers, broken.wholeReviews], [null, false]);
});

test("a reviewer known only from the details read gets their avatar downloaded too", async () => {
  prs.feature = [open(412, { latestReviews: [], latestOpinionatedReviews: [review("bob", "CHANGES_REQUESTED")] })];
  const { tick } = await mount();
  await tick();
  await tick();
  await tick();
  assert.ok(fetched().includes("bob"), JSON.stringify(fetched()));
});

test("a search answer or a further page that carries an error is not read, so the last good search stays", () => {
  const good = answer({ mine: { issueCount: 1, nodes: [mine(7)] } });
  assert.equal(readSearch(good).mine.length, 1);
  assert.throws(() => readSearch(JSON.stringify({ ...JSON.parse(good), errors: [{ message: "boom", path: ["mine", "nodes", 0, "commits"] }] })));
  const page = { data: { page: { issueCount: 1, nodes: [mine(7)], pageInfo: { hasNextPage: false } } } };
  assert.equal(readPage(JSON.stringify(page), "mike").list.length, 1);
  assert.throws(() => readPage(JSON.stringify({ ...page, errors: [{ message: "boom" }] }), "mike"));
});

test("the details query asks for each pull request's last update and head commit, which decide whether its facts are as new as the branch read", () => {
  const query = detailsQuery([{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }]);
  for (const i of [0, 1]) assert.match(query.split(/ (?=p\d+: node\()/).find((one) => one.startsWith(`p${i}: node(`)), /\bupdatedAt\b.*\bheadRefOid\b/);
});

test("an error inside one pull request's review threads leaves its thread count unknown and the other's as read, one inside its thread starters leaves who is addressed unknown, and an error with no path leaves every fact of the answer unknown", () => {
  const asked = [{ url: urlOf(7) }, { url: urlOf(8) }];
  const starters = { totalCount: 1, nodes: [{ isResolved: true, comments: { nodes: [{ author: { login: "ada" } }] } }] };
  const one = (n) => ({ ...mine(n), reviewThreads: thread(false, true), starters, headRef: { compare: { aheadBy: 2 } } });
  const read = (p0, errors) => readDetails(JSON.stringify({ data: { p0, p1: one(8) }, ...(errors && { errors }) }), asked);
  const clean = read(one(7));
  assert.deepEqual([clean[urlOf(7)].threads, clean[urlOf(7)].behind, clean[urlOf(7)].addressed], [1, 2, ["ada"]]);
  const broken = read({ ...one(7), reviewThreads: { totalCount: 2, nodes: [null, { isResolved: true }] } }, [{ message: "boom", path: ["p0", "reviewThreads", "nodes", 0] }]);
  assert.equal(broken[urlOf(7)].threads, null);
  assert.deepEqual(broken[urlOf(7)].addressed, ["ada"]);
  assert.deepEqual(broken[urlOf(8)], clean[urlOf(8)]);
  assert.equal(read({ ...one(7), reviewThreads: { totalCount: 2, nodes: [null, { isResolved: true }] } })[urlOf(7)].threads, null);
  assert.equal(read(one(7), [{ path: ["p0", "starters", "nodes", 0, "comments"] }])[urlOf(7)].addressed, null);
  assert.equal(read(one(7), [{ path: ["p0", "headRef", "compare"] }])[urlOf(7)].behind, null);
  const beside = read(one(7), [{ message: "boom", path: ["p0", "reviewThreads", "nodes", 1, "comments"] }]);
  assert.deepEqual([beside[urlOf(7)].threads, beside[urlOf(7)].behind, beside[urlOf(7)].addressed], [null, 2, ["ada"]]);
  const whole = read(one(7), [{ message: "boom", path: ["p0"] }]);
  assert.deepEqual(whole[urlOf(7)], { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null });
  assert.deepEqual(whole[urlOf(8)], clean[urlOf(8)]);
  const pathless = read(one(7), [{ message: "Something went wrong" }]);
  for (const url of [urlOf(7), urlOf(8)]) assert.deepEqual(pathless[url], { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null }, url);
});

const RUN_CHECKS = (conclusion = "FAILURE") => namedRun("run-checks", conclusion, ranAt(5));
const withList = (ignores, sidebar = {}) => {
  const root = tree(sidebar);
  root.children[0].children = [{ id: "sidebar-list", type: "block", content: { mod: "glass-sidebar", props: { part: "list", ...(ignores !== undefined && { waiting_ignores_checks: ignores }) } } }];
  return root;
};
const placeIgnoring = (pr, ignores) => placedIn(gather({
  panes: idleOn("a"), spaces: [{ id: "sA", name: "a", tabs: [{ id: "tA" }] }], agents: [],
  checkoutOf: (p) => ({ repo: "R", name: "shop", id: p.cwd, main: false, branch: p.branch, remotes: [] }),
  pullOf: (_r, branch) => (branch === "a" ? pr : null), away: { me: "mike", mine: [], review: [], total: {} }, ignores: ignoresOf(ignores),
}).feed);
const SHOP_LIST = { "acme/shop": ["run-checks"] };
const onlyListed = (extra = {}) => waitingOn({ checks: "failing", failedChecks: ["run-checks"], otherChecks: "passing", ...extra });

test("the search, the details read and the branch read keep the names of the failing checks, by check or status name, beside what the other checks say, which only a whole list of checks can tell", () => {
  const rollup = [RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5)), { ...context("ERROR"), context: "ci/deploy", startedAt: ranAt(5) }];
  for (const [route, read] of ROUTES) {
    const one = (statusCheckRollup) => read(mine(7, { statusCheckRollup }));
    assert.deepEqual([one(rollup).checks, one(rollup).failedChecks, one(rollup).otherChecks], ["failing", ["run-checks", "ci/deploy"], "passing"], route);
    assert.deepEqual([one([RUN_CHECKS(), namedRun("Build", null, ZERO, { status: "IN_PROGRESS" })]).failedChecks, one([RUN_CHECKS(), namedRun("Build", null, ZERO, { status: "IN_PROGRESS" })]).otherChecks], [["run-checks"], "running"], route);
    assert.deepEqual([one([RUN_CHECKS()]).failedChecks, one([RUN_CHECKS()]).otherChecks], [["run-checks"], "none"], route);
    assert.deepEqual([one([namedRun("run-checks", "CANCELLED", ranAt(10)), RUN_CHECKS("SUCCESS")]).failedChecks, one([namedRun("run-checks", "CANCELLED", ranAt(10)), RUN_CHECKS("SUCCESS")]).otherChecks], [[], "passing"], route);
    const cut = read({ ...mine(7), commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 101, nodes: [RUN_CHECKS()].map(asRun) } } } }] } });
    assert.deepEqual([cut.checks, cut.failedChecks, cut.otherChecks], ["failing", ["run-checks"], null], `${route} cut short`);
  }
  const branch = readPull(JSON.stringify([open(412, { statusCheckRollup: rollup })]), "feature");
  assert.deepEqual([branch.checks, branch.failedChecks, branch.otherChecks], ["failing", ["run-checks", "ci/deploy"], null]);
  const broken = readDetails(JSON.stringify({ data: { p0: mine(7, { statusCheckRollup: rollup }) }, errors: [{ path: ["p0", ...CHECKS_PATH] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.deepEqual([broken.checks, broken.failedChecks, broken.otherChecks], [null, null, null]);
});

test("with a check listed for a repository, Mike's pull request there whose only failing check is that one sits under Waiting on others when nothing else is left for him, and in Idle when something is", () => {
  assert.equal(placeIgnoring(onlyListed(), SHOP_LIST), "waiting");
  assert.equal(placeIgnoring(onlyListed({ otherChecks: "running" }), SHOP_LIST), "waiting");
  assert.equal(placeIgnoring(onlyListed({ otherChecks: "none" }), SHOP_LIST), "waiting");
  assert.equal(placeIgnoring(onlyListed(), { "Acme/Shop": ["run-checks"] }), "waiting");
  for (const extra of [{ draft: true }, { conflicts: true }, { threads: 1 }, { review: "approved" }, { reviewers: [] }, { wholeReviews: false }]) {
    assert.equal(placeIgnoring(onlyListed(extra), SHOP_LIST), "idle", JSON.stringify(extra));
  }
  assert.equal(placeIgnoring(onlyListed(), {}), "idle");
});

test("a pull request with any other failing check stays in Idle, and the same check name counts as before in a repository it is not listed for", () => {
  assert.equal(placeIgnoring(onlyListed({ failedChecks: ["run-checks", "Lint"] }), SHOP_LIST), "idle");
  assert.equal(placeIgnoring(onlyListed({ failedChecks: ["run-checks", "Lint"] }), { "acme/shop": ["run-checks", "Lint"] }), "waiting");
  assert.equal(placeIgnoring(onlyListed({ failedChecks: [""] }), SHOP_LIST), "idle");
  assert.equal(placeIgnoring(onlyListed(), { "acme/web": ["run-checks"] }), "idle");
  assert.equal(placeIgnoring(onlyListed(), { "acme/shop": ["Run-Checks"] }), "idle");
  assert.equal(placeIgnoring(onlyListed({ url: null }), SHOP_LIST), "idle");
});

test("both routes that read checks give the same section, and an unknown, errored or cut short checks answer keeps the card in Idle", () => {
  const node = mine(7, { reviewRequests: ADA, statusCheckRollup: [RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5))] });
  const list = { "acme/web": ["run-checks"] }, ready = { threads: 0, branch: "a" };
  const branch = readPull(JSON.stringify([{ ...open(7, { reviewRequests: ADA, url: urlOf(7), statusCheckRollup: node.commits.nodes[0].commit.statusCheckRollup.contexts.nodes }), headRefName: "a" }]), "a");
  const searched = { ...viaSearch(node), ...ready }, detailed = { ...withFacts(branch, viaDetails(node)), ...ready };
  assert.deepEqual([placeIgnoring(searched, list), placeIgnoring(detailed, list)], ["waiting", "waiting"]);
  assert.deepEqual([placeIgnoring(searched, {}), placeIgnoring(detailed, {})], ["idle", "idle"]);
  const lint = mine(7, { reviewRequests: ADA, statusCheckRollup: [RUN_CHECKS(), namedRun("Lint", "FAILURE", ranAt(5))] });
  assert.deepEqual([placeIgnoring({ ...viaSearch(lint), ...ready }, list), placeIgnoring({ ...withFacts(branch, viaDetails(lint)), ...ready }, list)], ["idle", "idle"]);
  assert.equal(placeIgnoring({ ...branch, ...ready }, list), "idle", "no details answer");
  const errored = readDetails(JSON.stringify({ data: { p0: node }, errors: [{ path: ["p0", ...CHECKS_PATH] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.equal(placeIgnoring({ ...withFacts(branch, errored), ...ready }, list), "idle", "errored checks");
  const cut = { ...node, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 101, nodes: node.commits.nodes[0].commit.statusCheckRollup.contexts.nodes } } } }] } };
  assert.equal(placeIgnoring({ ...viaSearch(cut), ...ready }, list), "idle", "search cut short");
  assert.equal(placeIgnoring({ ...withFacts(branch, viaDetails(cut)), ...ready }, list), "idle", "details cut short");
  assert.equal(placeIgnoring(onlyListed({ failedChecks: null }), SHOP_LIST), "idle", "names unknown");
  assert.equal(placeIgnoring(onlyListed({ otherChecks: null }), SHOP_LIST), "idle", "other checks unknown");
  assert.equal(placeIgnoring(onlyListed({ failedChecks: [] }), SHOP_LIST), "idle", "failing with no name read");
  const unnamed = withFacts({ ...branch, failedChecks: null }, viaDetails(node));
  assert.equal(placeIgnoring({ ...unnamed, ...ready }, list), "idle", "a branch failure whose names were lost");
});

test("a saved pull request and saved details keep the failing checks' names and what the other checks say, and a saved value of the wrong shape reads as unknown", () => {
  const facts = { reviewers: [], checks: "failing", failedChecks: ["run-checks"], testChecks: [], otherChecks: "passing", mustPass: ["build"], wholeReviews: true, namedRequests: true, quorum: false, trunk: "main", updated: NOW, oid: "c0ffee" };
  assert.deepEqual(detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts, facts);
  const one = searchOf({ mine: [saved(7, { checks: "failing", failedChecks: ["run-checks"], otherChecks: "running" })] }).mine[0];
  assert.deepEqual([one.failedChecks, one.otherChecks], [["run-checks"], "running"]);
  for (const [failedChecks, otherChecks] of [["run-checks", "failing"], [[7], "green"], [null, null], [undefined, undefined]]) {
    const bad = searchOf({ mine: [saved(7, { checks: "failing", failedChecks, otherChecks })] }).mine[0], badFacts = detailOf({ [urlOf(7)]: { facts: { ...facts, failedChecks, otherChecks } } }, urlOf(7)).facts;
    assert.deepEqual([bad.failedChecks, bad.otherChecks, badFacts.failedChecks, badFacts.otherChecks], [null, null, null, null], JSON.stringify([failedChecks, otherChecks]));
  }
  assert.deepEqual(pullOf({ [FEATURE_PR]: readPull(JSON.stringify([open(412, { statusCheckRollup: [RUN_CHECKS()] })]), "feature") }, SHOP, "feature").failedChecks, ["run-checks"]);
});

test("an empty, missing or malformed list sorts as before, and a list entry of the wrong shape is dropped while the others still count", () => {
  for (const value of [undefined, null, {}, [], "run-checks", 7, true, ["acme/shop", "run-checks"]]) {
    assert.deepEqual([...ignoresOf(value)], [], JSON.stringify(value));
    assert.equal(placeIgnoring(onlyListed(), value), "idle", JSON.stringify(value));
    assert.equal(placeIgnoring(waitingOn(), value), "waiting", JSON.stringify(value));
  }
  for (const bad of [{ "acme/shop": "run-checks" }, { "acme/shop": [7] }, { "acme/shop": [""] }, { "acme/shop": ["run-checks", null] }, { "acme/shop": ["run-checks", 7] }, { "acme/shop": ["run-checks", ""] }, { acme: ["run-checks"] }, { "acme/shop/extra": ["run-checks"] }]) {
    assert.equal(placeIgnoring(onlyListed(), bad), "idle", JSON.stringify(bad));
  }
  assert.equal(placeIgnoring(onlyListed(), { "acme/shop": ["run-checks"], acme: 7, "acme/web": [null] }), "waiting");
  assert.deepEqual(ignoresIn(withList(SHOP_LIST)), SHOP_LIST);
  for (const root of [withList(), tree(), null, { id: "root", children: [{ content: { mod: "glass-sidebar", props: { part: "top", waiting_ignores_checks: SHOP_LIST } } }] }]) assert.equal(ignoresIn(root), null);
});

const listedFixture = () => {
  waitingFixture();
  prs.feature = [open(412, { reviewRequests: ADA, statusCheckRollup: [RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5))] })];
};

test("in the sidebar, a listed check moves the card under Waiting on others in the list and the hover overlay, a change of the list takes effect on the next draw, and the card keeps its red checks mark and is not ready to merge", async () => {
  listedFixture();
  const { view } = await waitingMounted();
  assert.equal(sectionOf(CARD), "section-idle");
  const mark = globalThis.logs.get(`${CARD}-checks`);
  assert.ok(mark);
  shownLayout = withList(SHOP_LIST);
  draw(view);
  assert.equal(sectionOf(CARD), WAITING);
  assert.deepEqual(globalThis.logs.get(`${CARD}-checks`), mark);
  shownLayout = withList(SHOP_LIST, RAIL);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  assert.equal(sectionOf(CARD), WAITING);
  shownLayout = withList({ "acme/web": ["run-checks"] });
  draw(view);
  assert.equal(sectionOf(CARD), "section-idle");
  shownLayout = withList("run-checks");
  draw(view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("an approved pull request whose only failing check is listed keeps its checks mark and is not ready to merge", async () => {
  listedFixture();
  prs.feature = [open(412, { reviewDecision: "APPROVED", statusCheckRollup: [RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5))], ...gate({ rules: [mustRule("run-checks")] }) })];
  const { view } = await waitingMounted();
  const mark = globalThis.logs.get(`${CARD}-checks`), label = globalThis.labels.get(CARD);
  shownLayout = withList(SHOP_LIST);
  draw(view);
  assert.deepEqual(globalThis.logs.get(`${CARD}-checks`), mark);
  assert.equal(globalThis.labels.get(CARD), label);
  assert.ok(!label.includes(REASON.ready), label);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("with a list set, a draw for which nothing changed gathers and arranges no card again, and a change of the list gathers once", async () => {
  listedFixture();
  shownLayout = withList(SHOP_LIST);
  const { view } = await waitingMounted();
  const before = stepsOf(view);
  shownLayout = withList(SHOP_LIST);
  draw(view);
  draw(view);
  assert.deepEqual(stepsOf(view), before);
  shownLayout = withList({});
  draw(view);
  draw(view);
  assert.equal(view.gathered, before.gathered + 1);
  assert.equal(sectionOf(CARD), "section-idle");
});

const branchOf = (rollup) => readPull(JSON.stringify([{ ...open(7, { reviewRequests: ADA, url: urlOf(7), statusCheckRollup: rollup }), headRefName: "a" }]), "a");
const detailsOf = (rollup) => viaDetails(mine(7, { reviewRequests: ADA, statusCheckRollup: rollup }));
const WEB_LIST = { "acme/web": ["run-checks"] };
const READY = { threads: 0, branch: "a" };

test("a branch read that saw the listed check still running takes the details answer that has it failed, so the card sits under Waiting on others with the list and in Idle without it or beside another failure", () => {
  const branch = branchOf([RUN_CHECKS(null), namedRun("Build", "SUCCESS", ranAt(5))].map((c) => (c.conclusion === null ? { ...c, status: "IN_PROGRESS" } : c)));
  assert.deepEqual([branch.checks, branch.failedChecks], [null, []]);
  const failedNow = { ...withFacts(branch, detailsOf([RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5))])), ...READY };
  assert.deepEqual([failedNow.checks, failedNow.failedChecks, failedNow.otherChecks], ["failing", ["run-checks"], "passing"]);
  assert.equal(placeIgnoring(failedNow, WEB_LIST), "waiting");
  assert.equal(placeIgnoring(failedNow, {}), "idle");
  const withLint = { ...withFacts(branch, detailsOf([RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5)), namedRun("Lint", "FAILURE", ranAt(5))])), ...READY };
  assert.equal(placeIgnoring(withLint, WEB_LIST), "idle");
});

test("a failure the branch read saw stays among the failing names when the details answer no longer has it, so the card stays in Idle", () => {
  const branch = branchOf([RUN_CHECKS(), namedRun("Lint", "FAILURE", ranAt(5))]);
  const merged = { ...withFacts(branch, detailsOf([RUN_CHECKS(), namedRun("Lint", "SUCCESS", ranAt(5))])), ...READY };
  assert.ok(merged.failedChecks.includes("Lint"), JSON.stringify(merged.failedChecks));
  assert.equal(placeIgnoring(merged, WEB_LIST), "idle");
});

test("a pull request whose owner and repository GitHub writes with capitals matches a list entry in lower case", () => {
  assert.equal(placeIgnoring(onlyListed({ url: "https://github.com/Acme/Shop/pull/1" }), SHOP_LIST), "waiting");
});

test("a failing check with no name, read through the search and through the details, keeps the card in Idle beside a listed failure", () => {
  const rollup = [RUN_CHECKS(), run_("FAILURE")];
  const searched = { ...viaSearch(mine(7, { reviewRequests: ADA, statusCheckRollup: rollup })), ...READY };
  const detailed = { ...withFacts(branchOf(rollup), detailsOf(rollup)), ...READY };
  for (const [route, pr] of [["search", searched], ["details", detailed]]) {
    assert.deepEqual(pr.failedChecks, ["run-checks", ""], route);
    assert.equal(placeIgnoring(pr, WEB_LIST), "idle", route);
  }
  assert.equal(placeIgnoring({ ...viaSearch(mine(7, { reviewRequests: ADA, statusCheckRollup: [RUN_CHECKS()] })), ...READY }, WEB_LIST), "waiting");
});

const CODECOV = (name, state = "FAILURE") => ({ ...context(state), context: name, startedAt: ranAt(5) });
const AUTOMATED = (conclusion = "FAILURE") => namedRun("run-checks", conclusion, ranAt(5), { workflowName: "Automated Checks" });
const PEST = (conclusion = "FAILURE") => namedRun("Testing / PEST Tests (Feature)", conclusion, ranAt(5), { workflowName: "Pull Request 2026-06-12" });
const LIKE_22359 = [CODECOV("codecov/patch"), CODECOV("codecov/project"), AUTOMATED(), namedRun("Build", "SUCCESS", ranAt(5))];
const gated = (rollup, rules = {}, extra = {}) => mine(7, { reviewRequests: ADA, statusCheckRollup: rollup, ...gate(rules), ...extra });
const pulled = (read, rollup, rules = {}) => read === viaDetails ? withFacts(branchOf(rollup), viaDetails(gated(rollup, rules))) : viaSearch(gated(rollup, rules));
const placedVia = (read, rollup, rules = {}, ignores = {}) => placeIgnoring({ ...pulled(read, rollup, rules), ...READY }, ignores);

test("a failing check that is not a test and that neither the base branch nor the default branch requires reads as a warning, holds Mike's own card in no section, and lets an approval read as ready to merge, on both routes that read rules", () => {
  for (const [route, read] of ROUTES) {
    const pr = read(gated(LIKE_22359));
    assert.deepEqual([pr.checks, pr.mustPass, pr.testChecks, shownChecks(pr), mergeChecks(pr)], ["failing", [], [], "warning", "passing"], route);
    assert.equal(placedVia(read, LIKE_22359), "waiting", route);
    assert.equal(reasonOf({ ...pr, review: "approved", conflicts: false }, []), "ready", route);
    const running = read(gated([...LIKE_22359, namedRun("Deploy", null, ZERO, { status: "IN_PROGRESS" })]));
    assert.deepEqual([shownChecks(running), mergeChecks(running)], ["warning", "running"], `${route} running beside`);
    assert.equal(placedVia(read, [...LIKE_22359, namedRun("Deploy", null, ZERO, { status: "IN_PROGRESS" })]), "waiting", `${route} running beside`);
  }
  const passing = viaSearch(gated([CODECOV("codecov/patch", "SUCCESS"), AUTOMATED("SUCCESS")]));
  assert.deepEqual([shownChecks(passing), mergeChecks(passing)], ["passing", "passing"]);
});

test("a failing check that the base branch or the default branch requires, through classic protection, the update rule or a ruleset, shows as a failure, keeps Mike's own card in Idle and keeps an approval from ready to merge", () => {
  const classic = { requiresApprovingReviews: false, requiresStatusChecks: true, requiredStatusCheckContexts: ["codecov/patch"], requiresDeployments: false };
  const update = (contexts) => ({ base: { refUpdateRule: { requiredApprovingReviewCount: null, requiredStatusCheckContexts: contexts } } });
  const cases = [
    ["base classic", { classic }],
    ["default classic", { trunk: { classic } }],
    ["base ruleset", { rules: [mustRule("run-checks")] }],
    ["default ruleset", { trunk: { rules: [mustRule("codecov/project")] } }],
  ];
  for (const [route, read] of ROUTES) {
    for (const [name, rules] of cases) {
      const pr = read(gated(LIKE_22359, rules));
      assert.equal(shownChecks(pr), "failing", `${route} ${name}`);
      assert.equal(placedVia(read, LIKE_22359, rules), "idle", `${route} ${name}`);
      assert.notEqual(reasonOf({ ...pr, review: "approved", conflicts: false }, []), "ready", `${route} ${name}`);
    }
    const node = gated(LIKE_22359);
    const viaUpdate = read({ ...node, baseRef: { ...node.baseRef, ...update(["run-checks"]).base } });
    assert.deepEqual([viaUpdate.mustPass, shownChecks(viaUpdate)], [["run-checks"], "failing"], `${route} update rule`);
    const noUpdate = read({ ...node, baseRef: { ...node.baseRef, ...update(null).base } });
    assert.deepEqual([noUpdate.mustPass, shownChecks(noUpdate)], [[], "warning"], `${route} update rule with no contexts`);
    const both = read(gated(LIKE_22359, { rules: [mustRule("Build")], trunk: { rules: [mustRule("codecov/patch")] } }));
    assert.deepEqual(both.mustPass, ["Build", "codecov/patch"], `${route} both branches count`);
    const off = read(gated(LIKE_22359, { classic: { ...classic, requiresStatusChecks: false } }));
    assert.equal(shownChecks(off), "warning", `${route} classic that requires no status checks`);
  }
});

test("a failing check whose own name or workflow's name holds a test word stays a failure even when no branch requires it, and a word that only contains one does not count", () => {
  const shown = (check) => shownChecks(viaSearch(gated([check, CODECOV("codecov/patch")])));
  assert.equal(shown(PEST()), "failing");
  for (const name of ["test", "Unit Tests", "unit_tests", "phpUnit", "PHPUnit", "PHPunit", "phpunit8", "E2E", "Run E2E", "frontendTests", "APITests", "pytest", "e2e-suite", "Jest", "Feature specs", "Integration", "testsuite"]) {
    assert.equal(shown(namedRun(name, "FAILURE", ranAt(5))), "failing", name);
    assert.equal(shown(namedRun("build", "FAILURE", ranAt(5), { workflowName: name })), "failing", `workflow ${name}`);
  }
  assert.equal(shown(namedRun("lint", "FAILURE", ranAt(5), { workflowName: "Tests" })), "failing", "workflow named Tests");
  assert.equal(shown(CODECOV("ci/tests")), "failing", "a status named for tests");
  for (const name of ["latest", "attestation", "Deploy latest build", "contest", "run-checks"]) {
    assert.equal(shown(namedRun(name, "FAILURE", ranAt(5))), "warning", name);
  }
  assert.deepEqual(viaSearch(gated([PEST(), AUTOMATED(), CODECOV("codecov/patch")])).testChecks, ["Testing / PEST Tests (Feature)"]);
  assert.equal(placedVia(viaSearch, [PEST(), CODECOV("codecov/patch")]), "idle");
  const branch = readPull(JSON.stringify([open(412, { statusCheckRollup: [PEST(), AUTOMATED()] })]), "feature");
  assert.deepEqual(branch.testChecks, ["Testing / PEST Tests (Feature)"], "the branch read knows a test from gh's workflow name");
});

test("checks requirements that are unknown, errored or cut short keep a failing check a failure and the card in Idle", () => {
  const node = gated(LIKE_22359);
  const unknowns = [
    ["classic contexts missing", { classic: { requiresStatusChecks: true } }],
    ["classic of the wrong shape", { classic: "yes" }],
    ["rules cut short", { total: 101 }],
    ["a workflows rule with workflows", { rules: [{ type: "WORKFLOWS", parameters: { workflows: [{ path: ".github/workflows/ci.yml" }] } }] }],
    ["a workflows rule with no parameters", { rules: [{ type: "WORKFLOWS", parameters: null }] }],
    ["a code scanning rule", { rules: [{ type: "CODE_SCANNING", parameters: {} }] }],
    ["a required checks rule of the wrong shape", { rules: [{ type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: [{ context: "" }] } }] }],
    ["a default branch cut short", { trunk: { total: 101 } }],
  ];
  for (const [route, read] of ROUTES) {
    for (const [name, rules] of unknowns) {
      const pr = read(gated(LIKE_22359, rules));
      assert.deepEqual([pr.mustPass, shownChecks(pr)], [null, "failing"], `${route} ${name}`);
      assert.equal(placedVia(read, LIKE_22359, rules), "idle", `${route} ${name}`);
    }
    assert.equal(shownChecks(read({ ...node, baseRef: null })), "failing", `${route} no base branch`);
    assert.equal(shownChecks(read({ ...node, repository: { defaultBranchRef: undefined } })), "failing", `${route} no default branch`);
    assert.equal(shownChecks(read(gated(LIKE_22359, { rules: [{ type: "WORKFLOWS", parameters: { workflows: [] } }] }))), "warning", `${route} a workflows rule with none`);
  }
  const errored = readDetails(JSON.stringify({ data: { p0: node }, errors: [{ path: ["p0", "baseRef", "rules"] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.deepEqual([errored.mustPass, shownChecks({ ...withFacts(branchOf(LIKE_22359), errored) })], [null, "failing"]);
  const trunkless = readDetails(JSON.stringify({ data: { p0: node }, errors: [{ path: ["p0", "repository", "defaultBranchRef"] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.deepEqual([trunkless.mustPass, shownChecks(withFacts(branchOf(LIKE_22359), trunkless))], [null, "failing"]);
  const cut = viaSearch({ ...node, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 101, nodes: node.commits.nodes[0].commit.statusCheckRollup.contexts.nodes } } } }] } });
  assert.deepEqual([cut.mustPass, shownChecks(cut), mergeChecks(cut)], [[], "failing", "failing"], "checks cut short");
});

test("the branch read alone, a branch read joined with the details, and a restart from saved state warn only when the requirements and test names were read", () => {
  const branch = branchOf(LIKE_22359);
  assert.deepEqual([branch.mustPass, shownChecks(branch)], [null, "failing"]);
  assert.equal(placeIgnoring({ ...branch, ...READY }, {}), "idle", "before the details answer");
  const joined = withFacts(branch, viaDetails(gated(LIKE_22359)));
  assert.deepEqual([joined.mustPass, joined.testChecks, shownChecks(joined), mergeChecks(joined)], [[], [], "warning", "passing"]);
  assert.equal(placeIgnoring({ ...joined, ...READY }, {}), "waiting");
  const withTest = withFacts(branchOf([...LIKE_22359, PEST()]), viaDetails(gated(LIKE_22359)));
  assert.deepEqual([withTest.testChecks, shownChecks(withTest)], [["Testing / PEST Tests (Feature)"], "failing"], "a test failure the branch read saw stays");
  assert.equal(shownChecks(withFacts({ ...branch, testChecks: null }, viaDetails(gated(LIKE_22359)))), "failing", "test names lost on the branch read");
  const kept = searchOf({ mine: [saved(7, { checks: "failing", failedChecks: ["codecov/patch"], testChecks: [], otherChecks: "passing", mustPass: ["Build"] })] }).mine[0];
  assert.deepEqual([kept.mustPass, kept.testChecks, shownChecks(kept)], [["Build"], [], "warning"]);
  const facts = { reviewers: [], checks: "failing", failedChecks: ["codecov/patch"], testChecks: [], otherChecks: "passing", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW, oid: "c0ffee" };
  assert.equal(shownChecks(withFacts({ ...open(7), checks: "failing", failedChecks: ["codecov/patch"], testChecks: [], oid: "c0ffee", updated: NOW }, detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts)), "warning");
  const { mustPass, ...older } = facts;
  for (const extra of [{}, { mustPass: "Build" }, { mustPass: [7] }, { mustPass: [""] }, { testChecks: "x" }, { testChecks: undefined, mustPass: [] }]) {
    const old = searchOf({ mine: [saved(7, { checks: "failing", failedChecks: ["codecov/patch"], otherChecks: "passing", testChecks: [], ...extra })] }).mine[0];
    assert.equal(shownChecks(old), "failing", JSON.stringify(extra));
    const oldFacts = detailOf({ [urlOf(7)]: { facts: { ...older, ...extra } } }, urlOf(7)).facts;
    assert.equal(Array.isArray(oldFacts.mustPass) && Array.isArray(oldFacts.testChecks), false, JSON.stringify(extra));
  }
});

test("a check listed in waiting_ignores_checks stays out of the section choice whatever its name, beside checks that only warn, while a listed required check keeps the failure mark and ready to merge", () => {
  const list = { "acme/web": ["Testing / PEST Tests (Feature)"] };
  for (const [route, read] of ROUTES) {
    assert.equal(placedVia(read, [PEST(), ...LIKE_22359], {}, list), "waiting", route);
    assert.equal(placedVia(read, [PEST(), ...LIKE_22359]), "idle", route);
  }
  const required = viaSearch(gated(LIKE_22359, { rules: [mustRule("run-checks")] }));
  assert.equal(placeIgnoring({ ...required, ...READY }, WEB_LIST), "waiting");
  assert.equal(shownChecks(required), "failing");
  assert.notEqual(reasonOf({ ...required, review: "approved", conflicts: false }, []), "ready");
});

const DECISIONCLOUD = { rules: ["NON_FAST_FORWARD", "FILE_EXTENSION_RESTRICTION", "FILE_PATH_RESTRICTION", "COMMIT_MESSAGE_PATTERN", "DELETION"].map((type) => ({ type, parameters: type === "NON_FAST_FORWARD" || type === "DELETION" ? null : {} }))
  .concat([{ type: "PULL_REQUEST", parameters: { requiredApprovingReviewCount: 1 } }, { type: "WORKFLOWS", parameters: { workflows: [] } }]) };

test("a pull request shaped like 22359 under decisioncloud's rule types warns on both the search and the details route", () => {
  for (const [route, read] of ROUTES) {
    const pr = pulled(read, LIKE_22359, { ...DECISIONCLOUD, trunk: DECISIONCLOUD });
    assert.deepEqual([pr.mustPass, shownChecks(pr)], [[], "warning"], route);
    assert.equal(placedVia(read, LIKE_22359, { ...DECISIONCLOUD, trunk: DECISIONCLOUD }), "waiting", route);
  }
});

test("required deployments, a rule type the sidebar does not know, and rule parameters or update rule contexts of the wrong shape show the failure icon and keep the card in Idle", () => {
  const node = gated(LIKE_22359);
  const cases = [
    ["required deployments", { rules: [{ type: "REQUIRED_DEPLOYMENTS", parameters: {} }] }],
    ["a rule type GitHub adds later", { rules: [{ type: "SOMETHING_NEW", parameters: {} }] }],
    ["a rule with no type", { rules: [{ parameters: {} }] }],
    ["classic requires deployments", { classic: { requiresApprovingReviews: false, requiresStatusChecks: false, requiresDeployments: true } }],
    ["a required checks rule with null parameters", { rules: [{ type: "REQUIRED_STATUS_CHECKS", parameters: null }] }],
  ];
  for (const [route, read] of ROUTES) {
    for (const [name, rules] of cases) {
      assert.deepEqual([pulled(read, LIKE_22359, rules).mustPass, shownChecks(pulled(read, LIKE_22359, rules))], [null, "failing"], `${route} ${name}`);
      assert.equal(placedVia(read, LIKE_22359, rules), "idle", `${route} ${name}`);
    }
    for (const update of [{ requiredApprovingReviewCount: null }, { requiredApprovingReviewCount: null, requiredStatusCheckContexts: "run-checks" }]) {
      const pr = read({ ...node, baseRef: { ...node.baseRef, refUpdateRule: update } });
      assert.deepEqual([pr.mustPass, shownChecks(pr)], [null, "failing"], `${route} ${JSON.stringify(update)}`);
    }
  }
});

test("a red check with no name beside requirements that name no check shows the failure icon and keeps the card in Idle", () => {
  for (const [route, read] of ROUTES) {
    const pr = pulled(read, [run_("FAILURE"), ...LIKE_22359]);
    assert.deepEqual([pr.mustPass, shownChecks(pr)], [[], "failing"], route);
    assert.equal(placedVia(read, [run_("FAILURE"), ...LIKE_22359]), "idle", route);
  }
});

test("a branch read that saw the PEST suite still running, joined to a details answer with it red beside Codecov, shows the failure icon and keeps the card in Idle", () => {
  const branch = branchOf([{ ...PEST(null), status: "IN_PROGRESS" }, CODECOV("codecov/patch", "SUCCESS")]);
  const joined = withFacts(branch, viaDetails(gated([PEST(), CODECOV("codecov/patch")])));
  assert.deepEqual([joined.testChecks, shownChecks(joined)], [["Testing / PEST Tests (Feature)"], "failing"]);
  assert.equal(placeIgnoring({ ...joined, ...READY }, {}), "idle");
});

test("in the sidebar, a pull request shaped like 22359 shows the warning icon with its own spoken label and sits under Waiting on others in the list and the hover overlay, and a required failure there shows the failure icon in Idle", async () => {
  waitingFixture();
  prs.feature = [open(412, { reviewRequests: ADA, statusCheckRollup: LIKE_22359, ...gate() })];
  const { view } = await waitingMounted();
  const shown = () => [svgsIn(globalThis.logs.get(`${CARD}-checks`)), globalThis.labels.get(`${CARD}-checks`), sectionOf(CARD)];
  assert.deepEqual(shown(), [["mods/glass-sidebar/triangle-alert-solid.svg"], "optional checks failing", WAITING]);
  assert.ok(globalThis.labels.get(CARD).includes("optional checks failing"));
  shownLayout = tree(RAIL);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  assert.deepEqual(shown(), [["mods/glass-sidebar/triangle-alert-solid.svg"], "optional checks failing", WAITING]);
});

test("in the sidebar, the same pull request with one of those checks required shows the failure icon and stays in Idle", async () => {
  waitingFixture();
  prs.feature = [open(412, { reviewRequests: ADA, statusCheckRollup: LIKE_22359, ...gate({ rules: [mustRule("codecov/patch")] }) })];
  await waitingMounted();
  assert.deepEqual([svgsIn(globalThis.logs.get(`${CARD}-checks`)), globalThis.labels.get(`${CARD}-checks`), sectionOf(CARD)], [["mods/glass-sidebar/octagon-x-solid.svg"], "checks failing", "section-idle"]);
});

const NEEDS_YOU = "glass-sidebar.needs-you";

test("the sidebar publishes the panes its Needs you cards show, in the order it shows them, a pull request card where an agent needs you first, so agent-alerts can show the first one", async () => {
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "blocked" } : p));
  prs.feature = [open(412)];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p7", "p1"]);
});

test("the published Needs you order follows the space order for agent cards, holds a waiting chat's pane, and changes only when the cards change", async () => {
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "blocked" } : p));
  spread();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p1", "p7"]);
  const before = writes.filter((key) => key === NEEDS_YOU).length;
  draw(view);
  assert.equal(writes.filter((key) => key === NEEDS_YOU).length, before);
  liveSpaces = [...liveSpaces.filter((s) => s.id === "sp7"), ...liveSpaces.filter((s) => s.id !== "sp7")];
  withChat();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p7", "p1", "c1"]);
  livePanes = livePanes.map((p) => (p.status === "blocked" ? { ...p, status: "working" } : p));
  liveTerminals = [chatHost({ status: "working" })];
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), []);
});

test("a folded Needs you section and the rail publish the same order, and the hover overlay publishes none", async () => {
  store.set("glass-sidebar.folded", ["blocked"]);
  spread();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p1"]);
  store.delete(NEEDS_YOU);
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p1"]);
  store.delete(NEEDS_YOU);
  writes = [];
  draw((await mount("peek", { overlay: "o1" })).view);
  assert.ok(!writes.includes(NEEDS_YOU));
});

test("each Needs you card publishes every pane in it that needs you, its lead first, so a lead that is a sub-agent or a chat's second pane does not hide the card's top-level agent", async () => {
  livePanes = livePanes.map((p) => (p.pane === "p3" || p.pane === "p7" ? { ...p, status: "blocked" } : p));
  spread();
  const { view } = await mount();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p1", "p3", "p7"]);
  livePanes = livePanes.map((p) => (p.pane === "p3" ? { ...p, tab: "a1" } : p.pane === "p7" ? { ...p, tab: "a1" } : p));
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p7", "p3", "p1"]);
});

test("closing the list clears the published order, and while Herdr only checks the mod nothing is published", async () => {
  const { view } = await mount();
  draw(view);
  assert.deepEqual(store.get(NEEDS_YOU), ["p1"]);
  view.close();
  assert.equal(store.get(NEEDS_YOU), null);
  const peek = (await mount("peek", { overlay: "o1" })).view;
  store.set(NEEDS_YOU, ["p1"]);
  peek.close();
  assert.deepEqual(store.get(NEEDS_YOU), ["p1"]);
  store.delete(NEEDS_YOU);
  writes = [];
  globalThis.host.checking = () => true;
  const checked = (await mount()).view;
  draw(checked);
  checked.close();
  assert.ok(!writes.includes(NEEDS_YOU));
});

const STACKED_SVG = "mods/glass-sidebar/layers-solid.svg";
const CONFLICTS_SVG = "mods/glass-sidebar/git-merge-conflict-solid.svg";
const THREADS_SVG = "mods/glass-sidebar/message-square-warning-solid.svg";
const markIn = (id, kind) => globalThis.ids.includes(`${id}-${kind}`) ? svgsIn(globalThis.logs.get(`${id}-${kind}`)) : null;
const STACK_ROUTES = [
  ["search", (extra) => viaSearch(mine(7, extra))],
  ["further page", (extra) => viaPage(mine(7, extra))],
  ["checked out", (extra) => withFacts(readPull(JSON.stringify([open(7, { baseRefName: extra.baseRefName })]), "feature"), viaDetails(mine(7, extra)))],
];
const onTrunk = (base, trunk) => ({ baseRefName: base, repository: { ...gate().repository, ...(trunk !== undefined && { trunk }) } });

test("a pull request is stacked when its base is not its repository's default branch, in the search, a further page and the details read of a checked-out one, and is not when the base is the default branch or either name is unknown", () => {
  for (const [route, read] of STACK_ROUTES) {
    const pr = read(onTrunk("feature/base", { name: "main" }));
    assert.deepEqual([pr.base, pr.trunk, stackedPull(pr), stackWords(pr)], ["feature/base", "main", true, "stacked on feature/base"], route);
    assert.deepEqual([stackedPull(read(onTrunk("main", { name: "main" }))), stackWords(read(onTrunk("main", { name: "main" })))], [false, null], route);
    for (const trunk of [undefined, null, { name: "" }, { name: 3 }, {}]) {
      const unknown = read(onTrunk("feature/base", trunk));
      assert.deepEqual([unknown.trunk, stackedPull(unknown), stackWords(unknown)], [null, false, null], `${route} ${JSON.stringify(trunk)}`);
    }
    assert.equal(stackedPull(read(onTrunk("", { name: "main" }))), false, route);
  }
  const checkedOut = readPull(JSON.stringify([open(7, { baseRefName: "feature/base" })]), "feature");
  assert.deepEqual([checkedOut.trunk, stackedPull(checkedOut)], [null, false]);
});

test("the details query asks for the default branch's name, and the search and a further page do not", () => {
  const query = detailsQuery([{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }]);
  assert.equal(query.match(/\btrunk: defaultBranchRef \{ name \}/g).length, 2);
  assert.doesNotMatch(query, /\b(mutation|subscription)\b/i);
  for (const search of [QUERY, PAGES.mine, PAGES.review]) assert.doesNotMatch(search, /defaultBranchRef/);
});

test("a saved pull request and saved details keep the default branch name, state saved before it was read draws no stacked mark, and a saved name of the wrong shape reads as unknown", () => {
  const read = { mine: [viaSearch(mine(7, onTrunk("feature/base", { name: "main" })))] };
  assert.equal(searchOf(read).mine[0].trunk, "main");
  assert.ok(stackedPull(searchOf(read).mine[0]));
  const old = searchOf({ mine: [saved(7, { base: "feature/base" })] }).mine[0];
  assert.deepEqual([old.trunk, stackedPull(old)], [null, false]);
  for (const bad of ["", 3, ["main"], { name: "main" }]) assert.equal(searchOf({ mine: [saved(7, { base: "feature/base", trunk: bad })] }).mine[0].trunk, null, JSON.stringify(bad));
  assert.equal(pullOf({ [FEATURE_PR]: { ...saved(7), base: "feature/base", trunk: "main" } }, SHOP, "feature").trunk, "main");
  const facts = { reviewers: [], checks: "none", failedChecks: [], otherChecks: "none", wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW, oid: "c0ffee" };
  assert.equal(detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts.trunk, "main");
  const { trunk: _, ...before } = facts;
  assert.equal(detailOf({ [urlOf(7)]: { facts: before } }, urlOf(7)).facts.trunk, null);
  assert.equal(detailOf({ [urlOf(7)]: { facts: { ...facts, trunk: 3 } } }, urlOf(7)).facts.trunk, null);
  const local = { ...readPull(JSON.stringify([open(7, { baseRefName: "feature/base" })]), "feature"), updated: NOW };
  assert.ok(stackedPull(withFacts(local, detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts)));
  assert.ok(!stackedPull(withFacts(local, detailOf({ [urlOf(7)]: { facts: before } }, urlOf(7)).facts)));
});

test("an error on the default branch's name leaves its pull request unstacked and every other fact, the approval requirement included, of the details answer as read", () => {
  const met = (n) => mine(n, { reviewDecision: null, latestOpinionatedReviews: [RICK], reviewRequests: ADA, statusCheckRollup: [run_("SUCCESS")], baseRefName: "feature/base", ...gate({ classic: CLASSIC(1), pushers: [A] }) });
  const named = (n) => { const one = met(n); return { ...one, repository: { ...one.repository, trunk: { name: "main" } } }; };
  for (const path of [["repository", "trunk", "name"], ["repository", "trunk"]]) {
    const asked = [{ url: urlOf(7) }], plain = readDetails(JSON.stringify({ data: { p0: { ...named(7), reviewThreads: thread(false) } } }), asked);
    const broken = readDetails(JSON.stringify({ data: { p0: { ...met(7), reviewThreads: thread(false) } }, errors: [{ path: ["p0", ...path] }] }), asked);
    assert.deepEqual([plain[urlOf(7)].facts.trunk, broken[urlOf(7)].facts.trunk, plain[urlOf(7)].facts.quorum, broken[urlOf(7)].facts.quorum], ["main", null, true, true], path.join("."));
    assert.deepEqual({ ...broken[urlOf(7)], facts: { ...broken[urlOf(7)].facts, trunk: "main" } }, plain[urlOf(7)], path.join("."));
  }
});

test("a checked-out pull request card shows the stacked mark after the checks once the details read names a default branch other than its base, and its spoken label says it is stacked and on which branch", async () => {
  prs.feature = [open(412, { baseRefName: "feature/base", statusCheckRollup: [run_("FAILURE")] })];
  threads.PR_412 = trunked(detail([true], 0));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(markIn(CARD, "stacked"), null);
  assert.ok(!globalThis.labels.get(CARD).includes("stacked"));
  await tick();
  draw(view);
  assert.deepEqual(markIn(CARD, "stacked"), [STACKED_SVG]);
  assert.equal(globalThis.labels.get(`${CARD}-stacked`), "stacked on feature/base");
  assert.ok(globalThis.labels.get(CARD).includes("stacked on feature/base"));
  const pull = kids(faceOf(CARD)).flatMap(kids)[2], at = (id) => kids(pull).findIndex((part) => holds(part, id));
  assert.ok(at(`${CARD}-checks`) >= 0 && at(`${CARD}-stacked`) > at(`${CARD}-checks`));
});

for (const [why, base, name] of [["its base is the default branch", "main", "main"], ["the default branch is not known", "feature/base", ""]]) test(`a checked-out pull request card shows no stacked mark when ${why}`, async () => {
  prs.feature = [open(412, { baseRefName: base })];
  threads.PR_412 = trunked(detail([true], 0), name);
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.equal(markIn(CARD, "stacked"), null);
  assert.ok(!globalThis.labels.get(CARD).includes("stacked"));
});

test("a pull request card with conflicts shows the merge conflict mark in place of the word, and its spoken label still says it has conflicts", async () => {
  prs.feature = [open(412, { mergeable: "CONFLICTING", statusCheckRollup: [run_("FAILURE")] })];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(markIn(CARD, "conflicts"), [CONFLICTS_SVG]);
  assert.equal(globalThis.labels.get(`${CARD}-conflicts`), "has conflicts");
  assert.ok(globalThis.labels.get(CARD).includes("has conflicts"));
  assert.ok(!textsIn(kids(faceOf(CARD)).flatMap(kids)[2]).includes("conflicts"));
  const pull = kids(faceOf(CARD)).flatMap(kids)[2], at = (id) => kids(pull).findIndex((part) => holds(part, id));
  assert.ok(at(`${CARD}-conflicts`) > at(`${CARD}-checks`));
});

test("a pull request card with unresolved review threads shows the comment mark, and its spoken label keeps the count, while none or an unknown count shows no mark", async () => {
  for (const [list, total, mark] of [[[false, false, true], 3, true], [[true], 1, false], [[false], 150, false]]) {
    prs.feature = [open(412)];
    threads.PR_412 = { ...detail([], 0), reviewThreads: { totalCount: total, nodes: list.map((isResolved) => ({ isResolved })) } };
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    assert.deepEqual(markIn(CARD, "threads"), mark ? [THREADS_SVG] : null, JSON.stringify([list, total]));
    if (mark) assert.equal(globalThis.labels.get(`${CARD}-threads`), "2 unresolved threads");
    if (mark) assert.ok(globalThis.labels.get(CARD).includes("2 unresolved threads"));
    view.close?.();
  }
});

test("a pull request on GitHub only, from the search, shows the stacked, conflict and comment marks after its checks in that order, and its spoken label names all three", async () => {
  found.mine = [mine(7, { ...onTrunk("feature/base", { name: "main" }), mergeable: "CONFLICTING", statusCheckRollup: [run_("FAILURE")] })];
  threads.PR_7 = detail([false, false], 0);
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(7);
  assert.deepEqual(["stacked", "conflicts", "threads"].map((kind) => markIn(id, kind)), [[STACKED_SVG], [CONFLICTS_SVG], [THREADS_SVG]]);
  const pull = kids(faceOf(id)).flatMap(kids)[2], at = (part) => kids(pull).findIndex((one) => holds(one, `${id}-${part}`));
  assert.deepEqual(["pr", "checks", "stacked", "conflicts", "threads"].map(at), [0, 1, 2, 3, 4]);
  for (const words of ["stacked on feature/base", "has conflicts", "2 unresolved threads"]) assert.ok(globalThis.labels.get(id).includes(words), words);
});

test("after a restart a saved pull request shows its stacked, conflict and comment marks before GitHub answers, and one saved before the default branch was read shows no stacked mark", async () => {
  save(SEARCH, { me: "mike", mine: [saved(5, { base: "feature/base", trunk: "main", conflicts: true }), saved(6, { base: "feature/base", conflicts: true })], review: [], total: { mine: 2, review: 0 } });
  save(DETAILS, { [urlOf(5)]: { threads: 2 }, [urlOf(6)]: { threads: 1 } });
  failSearch(searchFailures[3][1]);
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.deepEqual(["stacked", "conflicts", "threads"].map((kind) => markIn(away(5), kind)), [[STACKED_SVG], [CONFLICTS_SVG], [THREADS_SVG]]);
  assert.deepEqual(["stacked", "conflicts", "threads"].map((kind) => markIn(away(6), kind)), [null, [CONFLICTS_SVG], [THREADS_SVG]]);
  assert.ok(globalThis.labels.get(away(5)).includes("stacked on feature/base"));
  assert.ok(!globalThis.labels.get(away(6)).includes("stacked"));
});

const PR_412 = open(412).url;
const searched412 = (extra = {}) => node(412, { author: { login: "mike" }, reviewRequests: [{ __typename: "User", login: "ada" }], url: PR_412, ...extra });
async function mergeableRead({ branch = "UNKNOWN", search = null, oid = "c0ffee" } = {}) {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [waitingPull({ mergeable: branch })];
  if (search) found.mine = [searched412({ mergeable: search, headRefOid: oid })];
  threads.PR_412 = detail([], 0);
  const mounted = await mount();
  await mounted.tick();
  await mounted.tick();
  draw(mounted.view);
  return mounted;
}
const readAgain = async (tick, at) => {
  Date.now = () => at;
  await tick();
  await tick();
};

test("the search and the branch read ask for the head commit, and a conflicts answer keeps the time it was read only beside a known answer, also in saved state", () => {
  for (const query of [QUERY, ...Object.values(PAGES)]) assert.match(query, /\bheadRefOid\b/);
  const key = headKey(SHOP, "feature");
  assert.equal(pullOf({ [key]: saved(1, { conflicts: true, checked: NOW }) }, SHOP, "feature").checked, NOW);
  for (const [conflicts, checked] of [[null, NOW], [true, "now"], [true, undefined]]) assert.equal(Object.hasOwn(pullOf({ [key]: saved(1, { conflicts, checked }) }, SHOP, "feature"), "checked"), false, JSON.stringify([conflicts, checked]));
  assert.equal(searchOf({ me: "mike", mine: [saved(2, { conflicts: false, checked: NOW })], review: [] }).mine[0].checked, NOW);
});

test("a newly read known conflicts answer replaces the earlier one in both directions, and an unknown keeps the earlier one only for the same pull request and head commit", () => {
  const read = { url: PR_412, oid: "c0ffee", conflicts: null }, before = (conflicts, extra = {}) => ({ ...read, conflicts, checked: NOW - 5, ...extra });
  for (const [now, earlier] of [[true, false], [false, true]]) assert.deepEqual(keptConflicts({ ...read, conflicts: now }, before(earlier), NOW), { ...read, conflicts: now, checked: NOW });
  for (const earlier of [true, false]) assert.deepEqual(keptConflicts(read, before(earlier), NOW), before(earlier));
  for (const other of [before(true, { oid: "beef" }), before(true, { url: urlOf(412) }), before(null), before(true, { checked: undefined }), null]) assert.deepEqual(keptConflicts(read, other, NOW), read, JSON.stringify(other));
  assert.deepEqual(keptConflicts({ ...read, oid: null }, before(true, { oid: null }), NOW), { ...read, oid: null });
  assert.equal(keptConflicts(null, before(true), NOW), null);
});

test("a checked-out pull request takes the newest known conflicts answer for its head from the branch read and the search, in both directions, and ignores one for another head or pull request", () => {
  const branch = { url: PR_412, oid: "c0ffee", conflicts: false, checked: NOW }, search = { ...branch, conflicts: true, checked: NOW + 1 };
  assert.equal(withConflicts(branch, [search]).conflicts, true);
  assert.equal(withConflicts({ ...branch, conflicts: true }, [{ ...search, conflicts: false }]).conflicts, false);
  for (const later of [false, true]) assert.equal(withConflicts({ ...branch, conflicts: later, checked: NOW + 2 }, [{ ...search, conflicts: !later }]).conflicts, later);
  assert.equal(withConflicts(branch, [{ ...search, checked: NOW }]).conflicts, true);
  const unknown = { url: PR_412, oid: "c0ffee", conflicts: null };
  assert.deepEqual(withConflicts(unknown, [search]), { ...unknown, conflicts: true, checked: NOW + 1 });
  for (const other of [{ ...search, oid: "beef" }, { ...search, url: urlOf(412) }, { ...search, conflicts: null }, { ...search, checked: undefined }]) assert.equal(withConflicts(unknown, [other]), unknown, JSON.stringify(other));
  assert.equal(withConflicts({ ...unknown, oid: null }, [{ ...search, oid: null }]).conflicts, null);
  assert.equal(withConflicts(null, [search]), null);
});

test("a checked-out pull request whose branch read says unknown, while the search knows the same head has no conflicts, sits under Waiting on others", async () => {
  await mergeableRead({ search: "MERGEABLE" });
  assert.equal(sectionOf(CARD), "section-waiting");
  assert.equal(markIn(CARD, "conflicts"), null);
});

test("the same card with a search that knows the head has conflicts shows the conflict mark and sits in Idle", async () => {
  await mergeableRead({ search: "CONFLICTING" });
  assert.equal(sectionOf(CARD), "section-idle");
  assert.deepEqual(markIn(CARD, "conflicts"), [CONFLICTS_SVG]);
});

for (const [why, read] of [["no route knows", {}], ["the search answers for another head commit", { search: "MERGEABLE", oid: "beef" }]]) test(`a checked-out pull request with a mergeable state that is unknown stays in Idle with no conflict mark when ${why}`, async () => {
  await mergeableRead(read);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(markIn(CARD, "conflicts"), null);
});

for (const [answer, section, mark] of [["MERGEABLE", "section-waiting", null], ["CONFLICTING", "section-idle", [CONFLICTS_SVG]]]) {
  test(`when every route answers unknown, the branch read's last known ${answer} answer for the same head decides, also after a restart from saved state`, async () => {
    const { view, tick } = await mergeableRead({ branch: answer });
    assert.equal(sectionOf(CARD), section);
    const branchReads = asks.length;
    prs.feature = [waitingPull({ mergeable: "UNKNOWN" })];
    await readAgain(tick, NOW + EVERY);
    assert.ok(asks.length > branchReads);
    draw(view);
    assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
    assert.equal(store.get(PULLS)[FEATURE_PR].conflicts, answer === "CONFLICTING");
    const again = await mount();
    await again.tick();
    await again.tick();
    assert.ok(asks.length > branchReads + 1);
    draw(again.view);
    assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
  });

  test(`when every route answers unknown, the search's last known ${answer} answer for the same head decides, also after a restart from saved state`, async () => {
    const { view, tick } = await mergeableRead({ search: answer });
    assert.equal(sectionOf(CARD), section);
    const searched = searches.length;
    found.mine = [searched412({ mergeable: "UNKNOWN" })];
    await readAgain(tick, NOW + EVERY);
    assert.ok(searches.length > searched);
    draw(view);
    assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
    const again = await mount();
    await again.tick();
    await again.tick();
    assert.ok(searches.length > searched + 1);
    draw(again.view);
    assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
  });
}

for (const [why, search] of [["the search moves to the new head too", (extra) => searched412({ mergeable: "UNKNOWN", headRefOid: "beef", ...extra })], ["the search still holds the old head", () => searched412({ mergeable: "MERGEABLE" })]]) test(`after a new push to the branch an unknown mergeable state reads as the old head's answer for 2 minutes, also after the details answer and after a restart, the branch is read again after 30 seconds meanwhile, and after the limit the card moves to Idle, when ${why}`, async () => {
  const { view, tick } = await mergeableRead({ branch: "MERGEABLE", search: "MERGEABLE" });
  assert.equal(sectionOf(CARD), "section-waiting");
  prs.feature = [waitingPull({ mergeable: "UNKNOWN", headRefOid: "beef" })];
  found.mine = [search()];
  await readAgain(tick, NOW + EVERY);
  assert.equal(store.get(DETAILS)[PR_412].facts.oid, "beef");
  draw(view);
  assert.equal(sectionOf(CARD), "section-waiting");
  assert.equal(cardPull(view).conflicts, false);
  const reads = asks.length;
  await readAgain(tick, NOW + EVERY + SOON - 1);
  assert.equal(asks.length, reads);
  await readAgain(tick, NOW + EVERY + SOON);
  assert.equal(asks.length, reads + 1);
  const again = await mount();
  await again.tick();
  await again.tick();
  draw(again.view);
  assert.equal(sectionOf(CARD), "section-waiting");
  Date.now = () => NOW + EVERY + HOLD;
  draw(again.view);
  assert.equal(sectionOf(CARD), "section-idle");
  draw(view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("after a new push, a known conflict shows at once, and an earlier head's conflict reads as a conflict while the new head's answer is unknown", async () => {
  const { view, tick } = await mergeableRead({ branch: "MERGEABLE" });
  prs.feature = [waitingPull({ mergeable: "CONFLICTING", headRefOid: "beef" })];
  await readAgain(tick, NOW + EVERY);
  draw(view);
  assert.deepEqual([sectionOf(CARD), cardPull(view).conflicts], ["section-idle", true]);
  prs.feature = [waitingPull({ mergeable: "UNKNOWN", headRefOid: "f00d" })];
  await readAgain(tick, NOW + 2 * EVERY);
  draw(view);
  assert.deepEqual([sectionOf(CARD), cardPull(view).conflicts], ["section-idle", true]);
});

for (const [first, then, section, mark] of [["CONFLICTING", "MERGEABLE", "section-waiting", null], ["MERGEABLE", "CONFLICTING", "section-idle", [CONFLICTS_SVG]]]) test(`a branch read that answers ${then} after an earlier ${first} decides the card`, async () => {
  const { view, tick } = await mergeableRead({ branch: first });
  prs.feature = [waitingPull({ mergeable: then })];
  await readAgain(tick, NOW + EVERY);
  draw(view);
  assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
});

test("a further page of the search stamps a known conflicts answer with the time it was read, so it can decide a checked-out card", async () => {
  found.mine = [mine(7, { mergeable: "MERGEABLE" }), mine(8, { mergeable: "UNKNOWN" })];
  const search = new Search({ me: "mike", mine: [], review: [] });
  search.after.mine = "0";
  assert.equal(await search.more("mine"), true);
  assert.deepEqual(search.shown().mine.map((pr) => [pr.conflicts, pr.checked]), [[false, NOW], [null, undefined]]);
});

test("a known conflicts answer that repeats the earlier one for the same head keeps the earlier time, unless the other route holds a different answer at least as new", () => {
  const read = { url: PR_412, oid: "c0ffee" }, before = (conflicts) => ({ ...read, conflicts, checked: NOW - 5 });
  for (const answer of [true, false]) {
    assert.equal(keptConflicts({ ...read, conflicts: answer }, before(answer), NOW).checked, NOW - 5);
    assert.equal(keptConflicts({ ...read, conflicts: answer }, before(answer), NOW, [{ ...read, conflicts: answer, checked: NOW - 1 }]).checked, NOW - 5);
    assert.equal(keptConflicts({ ...read, conflicts: answer }, before(answer), NOW, [{ ...read, conflicts: !answer, checked: NOW - 6 }]).checked, NOW - 5);
    for (const at of [NOW - 5, NOW - 1]) assert.equal(keptConflicts({ ...read, conflicts: answer }, before(answer), NOW, [{ ...read, conflicts: !answer, checked: at }]).checked, NOW, String(at));
    assert.equal(keptConflicts({ ...read, conflicts: answer }, before(answer), NOW, [{ ...read, oid: "beef", conflicts: !answer, checked: NOW - 1 }]).checked, NOW - 5);
  }
});

test("a tie in time between the branch read and the search goes to the conflict whichever route holds it", () => {
  const at = { url: PR_412, oid: "c0ffee", checked: NOW };
  assert.equal(withConflicts({ ...at, conflicts: false }, [{ ...at, conflicts: true }]).conflicts, true);
  assert.equal(withConflicts({ ...at, conflicts: true }, [{ ...at, conflicts: false }]).conflicts, true);
});

test("the branch read keeps the last known answer of at most the bounded number of heads, the oldest dropped first", async () => {
  const pulls = new Pulls(Object.fromEntries(Array.from({ length: LAST + 1 }, (_, i) => [headKey(SHOP, `b${i}`), saved(i + 1, { conflicts: true, checked: NOW, oid: "c0ffee" })])));
  assert.equal(pulls.last.size, LAST);
  assert.equal(pulls.last.has(headKey(SHOP, "b0")), false);
  for (const value of [null, "x", [saved(1, { conflicts: true, checked: NOW })]]) assert.equal(new Pulls(value).last.size, 0, JSON.stringify(value));
  prs.feature = [open(412, { mergeable: "CONFLICTING" })];
  await pulls.look({ key: FEATURE_PR, machine: null, cwd: "/wt/shop/feature", branch: "feature" });
  assert.equal(pulls.last.size, LAST);
  assert.deepEqual([...pulls.last.keys()].slice(-1), [FEATURE_PR]);
  assert.equal(pulls.last.has(headKey(SHOP, "b1")), false);
});

const moveFeature = (branch) => {
  repos["/wt/shop/feature"].head = `refs/heads/${branch}`;
  livePanes = livePanes.map((p) => (p.cwd === "/wt/shop/feature" ? { ...p, branch } : p));
};
for (const [startup, later, section, mark] of [["MERGEABLE", "CONFLICTING", "section-idle", [CONFLICTS_SVG]], ["CONFLICTING", "MERGEABLE", "section-waiting", null]]) test(`a branch that leaves its pane and comes back while GitHub answers unknown keeps the ${later} answer read after startup over the ${startup} one saved before it`, async () => {
  await mergeableRead({ branch: startup });
  const { view, tick } = await mount();
  await tick();
  await tick();
  prs.feature = [waitingPull({ mergeable: later })];
  await readAgain(tick, NOW + EVERY);
  moveFeature("other");
  await readAgain(tick, NOW + 2 * EVERY);
  await tick();
  assert.equal(store.get(PULLS)[FEATURE_PR], undefined);
  moveFeature("feature");
  prs.feature = [waitingPull({ mergeable: "UNKNOWN" })];
  await readAgain(tick, NOW + 3 * EVERY);
  await tick();
  draw(view);
  assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
  assert.equal(store.get(PULLS)[FEATURE_PR].conflicts, later === "CONFLICTING");
});

test("a branch read and a search that repeat the same answers one interval later save nothing new", async () => {
  const { tick } = await mergeableRead({ branch: "MERGEABLE", search: "MERGEABLE" });
  const [branchReads, searched, saves] = [asks.length, searches.length, writes.filter((key) => key === PULLS || key === SEARCH).length];
  await readAgain(tick, NOW + EVERY);
  assert.ok(asks.length > branchReads && searches.length > searched);
  assert.equal(writes.filter((key) => key === PULLS || key === SEARCH).length, saves);
});

for (const [first, then, section, mark] of [["MERGEABLE", "CONFLICTING", "section-idle", [CONFLICTS_SVG]], ["CONFLICTING", "MERGEABLE", "section-waiting", null]]) test(`a card on screen moves when only the search's answer for the same head changes from ${first} to ${then}`, async () => {
  const { view, tick } = await mergeableRead({ search: first });
  assert.notEqual(sectionOf(CARD), section);
  found.mine = [searched412({ mergeable: then })];
  await readAgain(tick, NOW + EVERY);
  draw(view);
  assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], [section, mark]);
});

test("a checked-out pull request by another author, listed only among the review requests, takes the search's conflict for the same head while its branch read says unknown", async () => {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [open(412, { author: { login: "sam" }, reviewRequests: [{ __typename: "User", login: "mike" }], mergeable: "UNKNOWN" })];
  found.review = [node(412, { url: PR_412, mergeable: "CONFLICTING" })];
  threads.PR_412 = detail([], 0);
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.deepEqual(markIn(CARD, "conflicts"), [CONFLICTS_SVG]);
  assert.ok(globalThis.labels.get(CARD).includes("has conflicts"));
});

const holdExec = (held) => {
  const real = globalThis.host.exec;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  globalThis.host.exec = async (command, args, options) => {
    if (held(command, args)) await gate;
    return real(command, args, options);
  };
  return async () => {
    release();
    for (let i = 0; i < 5; i++) await settle();
    globalThis.host.exec = real;
  };
};
const T1 = NOW + EVERY, T2 = NOW + EVERY + 1000;

test("a branch read that answers no conflicts after a search landed a conflict while it waited takes its finish time and decides the card", async () => {
  const { view, tick } = await mergeableRead({ branch: "MERGEABLE", search: "MERGEABLE" });
  const release = holdExec((command, args) => command === "gh" && args[0] === "pr");
  found.mine = [searched412({ mergeable: "CONFLICTING" })];
  Date.now = () => T1;
  await tick();
  assert.deepEqual([store.get(SEARCH).mine[0].conflicts, store.get(SEARCH).mine[0].checked], [true, T1]);
  Date.now = () => T2;
  await release();
  assert.deepEqual([store.get(PULLS)[FEATURE_PR].conflicts, store.get(PULLS)[FEATURE_PR].checked], [false, T2]);
  draw(view);
  assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], ["section-waiting", null]);
});

test("a search that answers no conflicts after a branch read landed a conflict while it waited takes its finish time and decides the card", async () => {
  const { view, tick } = await mergeableRead({ branch: "MERGEABLE", search: "MERGEABLE" });
  const release = holdExec((command, args) => command === "gh" && args[0] === "api" && args[3] === `query=${QUERY}`);
  prs.feature = [waitingPull({ mergeable: "CONFLICTING" })];
  Date.now = () => T1;
  await tick();
  assert.deepEqual([store.get(PULLS)[FEATURE_PR].conflicts, store.get(PULLS)[FEATURE_PR].checked], [true, T1]);
  Date.now = () => T2;
  await release();
  assert.deepEqual([store.get(SEARCH).mine[0].conflicts, store.get(SEARCH).mine[0].checked], [false, T2]);
  draw(view);
  assert.deepEqual([sectionOf(CARD), markIn(CARD, "conflicts")], ["section-waiting", null]);
});

test("a further page that answers no conflicts after the other route landed a conflict while it waited takes its finish time", async () => {
  found.review = [node(7, { url: urlOf(7), mergeable: "MERGEABLE" })];
  const search = new Search({ me: "mike", mine: [saved(7, { conflicts: false, checked: NOW, oid: "c0ffee" })], review: [] });
  search.after.review = "0";
  let rivals = [{ url: urlOf(7), oid: "c0ffee", conflicts: false, checked: NOW }];
  const release = holdExec((command, args) => args[3] === `query=${PAGES.review}`);
  const more = search.more("review", () => rivals);
  await settle();
  rivals = [{ url: urlOf(7), oid: "c0ffee", conflicts: true, checked: T1 }];
  Date.now = () => T2;
  await release();
  assert.equal(await more, true);
  assert.deepEqual(search.shown().review.map((pr) => [pr.conflicts, pr.checked]), [[false, T2]]);
});

const { AGAIN: MERGE_AGAIN, GIT, MERGE, MERGES, Merges, STEPS, conflicted, stuckAfter, mergeClones, mergeFor, mergesOf, readMerge, triable } = await import("../mods/glass-sidebar/merges.js");
const { AT_ONCE } = await import("../mods/glass-sidebar/repos.js");
const { conflictsTip } = await import("../mods/glass-sidebar/look.js");
const HEAD_OID = "a".repeat(40), BASE_OID = "b".repeat(40), LOCAL_OID = "c".repeat(40);
const conflicting = (extra = {}) => ({ url: urlOf(7), conflicts: true, oid: HEAD_OID, baseOid: BASE_OID, base: "main", ...extra });
const treeOut = (...files) => ({ code: 1, stdout: `${"d".repeat(40)}\0${files.map((f) => `${f}\0`).join("")}`, stderr: "" });

test("the conflicts tooltip gives how many files conflict and names the first three with how many more, says when the count comes from a local copy of the base that may be out of date, and cleans and cuts each path", () => {
  const pr = { base: "main" };
  assert.equal(conflictsTip(pr), "Merge conflicts with main\nResolve them before it can merge");
  assert.equal(conflictsTip(pr, { total: 1, files: ["app.js"], exact: true }), "Merge conflicts with main\n1 file conflicts\napp.js\nResolve them before it can merge");
  assert.equal(conflictsTip(pr, { total: 5, files: ["a.js", "b.js", "c.js"], exact: true }), "Merge conflicts with main\n5 files conflict\na.js, b.js, c.js and 2 more\nResolve them before it can merge");
  assert.equal(conflictsTip(pr, { total: 2, files: ["a.js", "b.js"], exact: false }), "Merge conflicts with main\n2 files conflict with the local copy of main, which may be out of date\na.js, b.js\nResolve them before it can merge");
  const lines = conflictsTip(pr, { total: 1, files: [`src/${"n".repeat(300)}/\u202eevil\nInjected.js`], exact: true }).split("\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[2], "…/evil Injected.js");
});

test("a checks, threads or conflicts tooltip with more names than it shows, each as long as a name can be, keeps the three names it shows and ends the line with how many more there are", () => {
  const long = (c) => c.repeat(300), names = ["a", "b", "c", "d", "e"].map(long);
  const ends = (line, more) => {
    assert.ok(line.endsWith(more) && [...line].length <= 120, line);
    for (const c of ["a", "b", "c"]) assert.ok(line.includes(c.repeat(10)), `${c} in ${line}`);
  };
  ends(checksTip(failing(names, { mustPass: names }), "failing").split("\n")[1], " and 2 more");
  ends(checksTip(failing(names, { mustPass: [], testChecks: [] }), "warning").split("\n")[1], " and 2 more");
  const people = names.map((name, i) => ({ name, count: 5 - i }));
  ends(threadsTip({ threads: 15, startedBy: { people, unknown: 0 } }).split("\n")[1], " and 2 more people");
  ends(conflictsTip({ base: "main" }, { total: 7, files: ["a", "b", "c"].map((c) => `src/${c.repeat(200)}`), exact: true }).split("\n")[2], " and 4 more");
});

test("the conflicts tooltip shortens a long file path from its start, so the file name stays readable, and a trial merge keeps the end of a long path", () => {
  const files = ["rich-editor.js", "markdown-editor.js", "file-upload.js"].map((name) => `public/vendor/filament/js/filament/forms/components/${name}`);
  const line = conflictsTip({ base: "main" }, { total: 3, files, exact: true }).split("\n")[2];
  const shown = line.split(", ");
  assert.equal(shown.length, 3, line);
  shown.forEach((path, i) => assert.ok(path.startsWith("…/") && path.endsWith(`/${files[i].split("/").pop()}`) && [...path].length <= 40, path));
  assert.equal(conflictsTip({ base: "main" }, { total: 1, files: ["src/app.js"], exact: true }).split("\n")[2], "src/app.js");
  assert.equal(conflictsTip({ base: "main" }, { total: 1, files: [`${"n".repeat(60)}.js`], exact: true }).split("\n")[2], `…${"n".repeat(36)}.js`);
  const kept = readMerge(treeOut(`${"dir/".repeat(80)}app.js`)).files[0];
  assert.ok(kept.startsWith("…/") && kept.endsWith("/dir/app.js") && [...kept].length <= 200, kept);
});

test("a trial merge's answer gives the conflicting files once each, a clean merge gives no count, and a missing commit, an error, an old git or output without a tree reads as unknown", () => {
  assert.deepEqual(readMerge(treeOut("a.js", "b c.js", "a.js")), { total: 2, files: ["a.js", "b c.js"] });
  assert.deepEqual(readMerge(treeOut("1", "2", "3", "4", "5")), { total: 5, files: ["1", "2", "3"] });
  assert.deepEqual(readMerge({ code: 0, stdout: `${"d".repeat(40)}\0`, stderr: "" }), { total: 0 });
  for (const r of [{ code: 1, stdout: "", stderr: `merge-tree: ${HEAD_OID} - not something we can merge` }, { code: 129, stdout: "", stderr: "usage: git merge-tree" }, { code: 128, stdout: "", stderr: "fatal" },
    { code: 125, stdout: "", stderr: "" }, treeOut(), { code: 1, stdout: "not a tree\0a.js\0", stderr: "" }, null]) assert.equal(readMerge(r), null, JSON.stringify(r));
});

test("only a pull request that GitHub says conflicts, with a full head and base commit, a base branch and an address, is worked out", () => {
  assert.ok(triable(conflicting()));
  for (const extra of [{ conflicts: false }, { conflicts: null }, { oid: "c0ffee" }, { oid: null }, { baseOid: undefined }, { baseOid: `-${"b".repeat(39)}` }, { base: null }, { url: null }]) assert.ok(!triable(conflicting(extra)), JSON.stringify(extra));
  assert.ok(triable(conflicting({ oid: "e".repeat(64), baseOid: "f".repeat(64) })));
});

test("the search and the details query keep the base branch's current commit, not the one the pull request last recorded, a saved copy and a checked-out pull request keep it, and one that is not a full commit id is left out", () => {
  const tip = (oid) => ({ baseRef: { target: { oid } } });
  const read = { mine: [viaSearch(mine(7, { baseRefOid: LOCAL_OID, ...tip(BASE_OID) }))] };
  assert.equal(read.mine[0].baseOid, BASE_OID);
  assert.equal(searchOf(read).mine[0].baseOid, BASE_OID);
  for (const bad of ["c0ffee", "", null, 7, `--${"b".repeat(38)}`]) assert.ok(!Object.hasOwn(viaSearch(mine(7, tip(bad))), "baseOid"), String(bad));
  const pr = readPull(JSON.stringify([open(7, { baseRefOid: LOCAL_OID })]), "feature");
  assert.ok(!Object.hasOwn(pr, "baseOid"));
  assert.equal(pullOf({ [FEATURE_PR]: { ...pr, baseOid: BASE_OID } }, SHOP, "feature").baseOid, BASE_OID);
  assert.ok(!Object.hasOwn(pullOf({ [FEATURE_PR]: { ...pr, baseOid: "--exec" } }, SHOP, "feature"), "baseOid"));
  const details = (extra, errors) => readDetails(JSON.stringify({ data: { p0: { ...trunked(detail([], 0)), ...extra } }, ...(errors && { errors }) }), [pr])[pr.url];
  const seen = details(tip(BASE_OID));
  assert.equal(seen.facts.baseOid, BASE_OID);
  assert.equal(detailOf({ [pr.url]: seen }, pr.url).facts.baseOid, BASE_OID);
  assert.equal(withFacts(pr, detailOf({ [pr.url]: seen }, pr.url).facts).baseOid, BASE_OID);
  assert.ok(!Object.hasOwn(withFacts(pr, { ...seen.facts, oid: "e".repeat(40) }), "baseOid"));
  assert.ok(!Object.hasOwn(details(tip(BASE_OID), [{ path: ["p0", "baseRef", "rules"], message: "denied" }]).facts, "baseOid"));
  assert.ok(!Object.hasOwn(detailOf({ [pr.url]: { ...seen, facts: { ...seen.facts, baseOid: "-x" } } }, pr.url).facts, "baseOid"));
});

test("a saved trial merge counts only for the same head and base commits, keeps when it was answered, and a saved entry that cannot be read is dropped", () => {
  const found = { head: HEAD_OID, base: BASE_OID, total: 4, files: ["a", "b", "c"], exact: true, at: NOW };
  const merges = mergesOf({ [urlOf(7)]: found, [urlOf(8)]: { head: HEAD_OID, base: BASE_OID, total: null }, [urlOf(9)]: { head: "x", base: BASE_OID, total: 1 }, [urlOf(10)]: { ...found, files: "a" }, [urlOf(12)]: { head: HEAD_OID, base: BASE_OID, total: null, at: "soon" } });
  assert.deepEqual(Object.keys(merges), [urlOf(7), urlOf(8), urlOf(10), urlOf(12)]);
  assert.deepEqual(merges[urlOf(10)], { head: HEAD_OID, base: BASE_OID, total: null, at: NOW });
  assert.deepEqual([merges[urlOf(8)].at, merges[urlOf(12)].at], [0, 0]);
  assert.deepEqual(mergeFor(merges, conflicting()), found);
  for (const extra of [{ oid: "e".repeat(40) }, { baseOid: "e".repeat(40) }, { url: urlOf(8) }, { url: urlOf(11) }]) assert.equal(mergeFor(merges, conflicting(extra)), null, JSON.stringify(extra));
  for (const bad of [null, [], "x"]) assert.deepEqual(mergesOf(bad), {});
});

test("a trial merge starts only for a conflicting pull request with a clone, once per head and base commit, and again when either changes", async () => {
  const runs = [], real = globalThis.host.scan;
  globalThis.host.scan = async (command, args, options) => args[1] === MERGE ? (runs.push([args.slice(3), options]), treeOut("a.js")) : real(command, args, options);
  const merges = new Merges(null), clones = [{ path: WEB, name: "web" }];
  const card = (extra = {}, more = {}) => ({ pr: conflicting(extra), clones, ...more });
  assert.deepEqual(merges.due([card({ conflicts: false }), card({ conflicts: null }), card({}, { clones: [] }), card({}, { clones: undefined }), card({ baseOid: undefined })], NOW), []);
  const [job, ...rest] = merges.due([card(), card()], NOW);
  assert.equal(rest.length, 0);
  assert.deepEqual(merges.due([card()], NOW), []);
  await merges.look(job);
  assert.deepEqual(runs, [[[BASE_OID, HEAD_OID], { cwd: WEB, on: null, timeout: QUICK }]]);
  assert.deepEqual(merges.shown(), { [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, total: 1, files: ["a.js"], exact: true, at: NOW } });
  assert.deepEqual(merges.due([card()], NOW), []);
  const later = merges.due([card({ oid: "e".repeat(40) })], NOW);
  assert.equal(later.length, 1);
  await merges.look(later[0]);
  assert.deepEqual(merges.due([card({ oid: "e".repeat(40), baseOid: "f".repeat(40) })], NOW).length, 1);
  assert.deepEqual(new Merges(merges.shown()).due([card({ oid: "e".repeat(40) })], NOW), []);
});

test("a trial merge that gives no count is tried again only after a wait, also after a restart, and gets the exact count once the clone holds the commit, which is then never worked out again for the same commits", async () => {
  const real = globalThis.host.scan;
  let runs = 0, holds = false;
  globalThis.host.scan = async (command, args, options) => args[1] === MERGE ? (runs++, holds ? treeOut("a.js", "b.js") : { code: 1, stdout: "", stderr: "not something we can merge" }) : real(command, args, options);
  const merges = new Merges(null), clones = [{ path: WEB, name: "web" }, { path: "/Users/m/other", name: "other" }], cards = [{ pr: conflicting(), clones }];
  const [job] = merges.due(cards, NOW);
  await merges.look(job);
  assert.equal(runs, 2);
  assert.deepEqual(merges.shown(), { [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, total: null, at: NOW } });
  assert.equal(mergeFor(merges.shown(), conflicting()), null);
  for (const at of [NOW, NOW + MERGE_AGAIN - 1]) {
    assert.deepEqual(merges.due(cards, at), [], String(at));
    assert.deepEqual(new Merges(merges.shown()).due(cards, at), [], `restarted ${at}`);
  }
  assert.equal(new Merges(merges.shown()).due(cards, NOW + MERGE_AGAIN).length, 1);
  holds = true;
  Date.now = () => NOW + MERGE_AGAIN;
  const [again] = merges.due(cards, NOW + MERGE_AGAIN);
  await merges.look(again);
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), { head: HEAD_OID, base: BASE_OID, total: 2, files: ["a.js", "b.js"], exact: true, at: NOW + MERGE_AGAIN });
  assert.deepEqual(merges.due(cards, NOW + 100 * MERGE_AGAIN), []);
  assert.deepEqual(new Merges(merges.shown()).due(cards, NOW + 100 * MERGE_AGAIN), []);
  assert.equal(new Merges({ [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, total: null } }).due(cards, NOW).length, 1);
  globalThis.host.scan = async (command, args) => { if (args[1] === MERGE) throw new Error("spawn sh ENOENT"); return real(command, args); };
  const failed = new Merges(null), [broken] = failed.due(cards, NOW);
  await failed.look(broken);
  assert.deepEqual(failed.shown(), { [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, total: null, at: NOW + MERGE_AGAIN } });
});

test("a count against the clone's older copy of the base is tried again after a wait, keeps showing while a try gives no answer, and becomes exact once the clone holds GitHub's base commit", async () => {
  const remotes = { code: 0, stdout: "origin\tgit@github.com:acme/web.git (fetch)\n", stderr: "" };
  let answer = (base) => base === LOCAL_OID ? treeOut("old.js") : { code: 1, stdout: "", stderr: "not something we can merge" };
  globalThis.host.scan = async (command, args) => args[1] !== GIT ? answer(args[3]) : args[3] === "remote" ? remotes : { code: 0, stdout: `${LOCAL_OID} commit refs/remotes/origin/main\n`, stderr: "" };
  const merges = new Merges(null), cards = [{ pr: conflicting(), clones: [{ path: WEB, name: "web" }] }];
  const step = async (at) => {
    Date.now = () => at;
    const jobs = merges.due(cards, at);
    await Promise.all(jobs.map((job) => merges.look(job)));
    return jobs.length;
  };
  assert.equal(await step(NOW), 1);
  const older = { head: HEAD_OID, base: BASE_OID, total: 1, files: ["old.js"], exact: false };
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), { ...older, at: NOW });
  assert.equal(await step(NOW + MERGE_AGAIN - 1), 0);
  answer = () => ({ code: 128, stdout: "", stderr: "fatal" });
  assert.equal(await step(NOW + MERGE_AGAIN), 1);
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), { ...older, at: NOW + MERGE_AGAIN });
  answer = (base) => base === BASE_OID ? treeOut("a.js", "b.js") : treeOut("old.js");
  assert.equal(await step(NOW + 2 * MERGE_AGAIN - 1), 0);
  assert.equal(await step(NOW + 2 * MERGE_AGAIN), 1);
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), { head: HEAD_OID, base: BASE_OID, total: 2, files: ["a.js", "b.js"], exact: true, at: NOW + 2 * MERGE_AGAIN });
  assert.equal(await step(NOW + 100 * MERGE_AGAIN), 0);
});

const MISSING = { code: 1, stdout: "", stderr: "not something we can merge" };
const heldRuns = () => {
  const held = [], seen = { running: 0, most: 0 };
  const hold = (command, args, { cwd }) => new Promise((resolve) => {
    seen.most = Math.max(seen.most, ++seen.running);
    held.push({ what: command === "sh" ? args[3] : args[0], cwd, answer: (r) => (seen.running--, resolve(r)) });
  });
  globalThis.host.scan = globalThis.host.exec = hold;
  return { held, seen, at: (cwd) => held.filter((h) => h.cwd === cwd) };
};

test("no more trial merges run at once than the limit however many cards are due, the next starts as one ends, and one that never answers gives up its card after a while but keeps its place until its git process ends", async () => {
  const { held, seen, at } = heldRuns();
  const cards = Array.from({ length: AT_ONCE + 4 }, (_, i) => ({ pr: conflicting({ url: urlOf(i + 1) }), clones: [{ path: `/c/${i + 1}`, name: "web" }] }));
  const merges = new Merges(null), looks = new Map(), late = stuckAfter(cards[0].clones);
  const start = (at) => merges.due(cards, at).map((job) => (looks.set(job.pr.url, merges.look(job)), job.pr.url));
  assert.deepEqual(start(NOW), cards.slice(0, AT_ONCE).map((c) => c.pr.url));
  await settle();
  assert.deepEqual(held.map((h) => h.cwd), cards.slice(0, AT_ONCE).map((c) => c.clones[0].path));
  assert.deepEqual(start(NOW + 1), []);
  at("/c/1")[0].answer(treeOut("a.js"));
  await looks.get(urlOf(1));
  assert.deepEqual(start(NOW + 1), [urlOf(AT_ONCE + 1)]);
  assert.deepEqual(start(NOW + late - 1), []);
  assert.deepEqual(start(NOW + late), []);
  for (let n = 2; n <= AT_ONCE; n++) assert.deepEqual(merges.shown()[urlOf(n)], { head: HEAD_OID, base: BASE_OID, total: null, at: NOW + late }, String(n));
  at("/c/2")[0].answer(treeOut("late.js"));
  at("/c/3")[0].answer(MISSING);
  await Promise.all([looks.get(urlOf(2)), looks.get(urlOf(3))]);
  assert.deepEqual(mergeFor(merges.shown(), conflicting({ url: urlOf(2) })).files, ["late.js"]);
  assert.equal(merges.shown()[urlOf(3)].total, null);
  assert.deepEqual(at("/c/3").map((h) => h.what), [BASE_OID]);
  assert.deepEqual(start(NOW + late), [urlOf(AT_ONCE + 2), urlOf(AT_ONCE + 3)]);
  assert.deepEqual(start(NOW + late + MERGE_AGAIN), []);
  assert.equal(seen.running, AT_ONCE);
  for (const n of [5, 6, AT_ONCE + 1, AT_ONCE + 2, AT_ONCE + 3]) at(`/c/${n}`)[0].answer(MISSING);
  await settle();
  assert.equal(seen.running, 1);
  assert.deepEqual(start(NOW + late + MERGE_AGAIN), [3, 4, 5, 6, AT_ONCE + 4].map((n) => urlOf(n)));
  await settle();
  assert.deepEqual([at("/c/4").length, seen.running, seen.most], [2, AT_ONCE, AT_ONCE]);
});

test("a healthy trial merge through several slow clones is not given up, while one given up starts no further git process", async () => {
  const { held, seen } = heldRuns();
  const clones = ["/c/1", "/c/2", "/c/3"].map((path) => ({ path, name: "web" })), cards = [{ pr: conflicting(), clones }];
  const steps = STEPS * clones.length, slow = 20000 - 1, remotes = { code: 0, stdout: "origin\tgit@github.com:acme/web.git (fetch)\n", stderr: "" };
  const merges = new Merges(null), [job] = merges.due(cards, NOW), looking = merges.look(job);
  for (let n = 1; n <= steps; n++) {
    await settle();
    assert.equal(held.length, n);
    assert.deepEqual(merges.due(cards, NOW + n * slow), []);
    assert.equal(merges.at(urlOf(7)), null, String(n));
    const { what, cwd } = held[n - 1];
    held[n - 1].answer(what === "remote" ? remotes : what === "for-each-ref" ? { code: 0, stdout: `${LOCAL_OID} commit refs/remotes/origin/main\n`, stderr: "" } : what === LOCAL_OID && cwd === "/c/3" ? treeOut("old.js") : MISSING);
  }
  Date.now = () => NOW + steps * slow;
  await looking;
  assert.equal(NOW + steps * slow < NOW + stuckAfter(clones), true);
  assert.deepEqual(held.map((h) => [h.what, h.cwd]), [...clones.map((c) => [BASE_OID, c.path]), ...clones.flatMap((c) => [["remote", c.path], ["for-each-ref", c.path], [LOCAL_OID, c.path]])]);
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), { head: HEAD_OID, base: BASE_OID, total: 1, files: ["old.js"], exact: false, at: NOW + steps * slow });
  held.length = 0;
  const given = new Merges(null), [stuck] = given.due(cards, NOW), stalled = given.look(stuck);
  await settle();
  assert.deepEqual(given.due(cards, NOW + stuckAfter(clones)), []);
  assert.equal(given.at(urlOf(7)).total, null);
  held[0].answer(MISSING);
  await stalled;
  await settle();
  assert.deepEqual(held.map((h) => [h.what, h.cwd]), [[BASE_OID, "/c/1"]]);
  assert.equal(seen.running, 0);
});

test("a late answer from a trial merge that was given up is saved only while nothing newer has run for the card: not over an exact answer, not over a newer commit, and a late clean merge removes the count", async () => {
  const { held, at } = heldRuns();
  const clones = [{ path: "/c/1", name: "web" }], late = stuckAfter(clones), NEWER = "e".repeat(40);
  const run = (merges, cards, now) => merges.due(cards, now).map((job) => merges.look(job));
  const older = { head: HEAD_OID, base: BASE_OID, total: 1, files: ["old.js"], exact: false, at: NOW };
  const exactAfter = new Merges({ [urlOf(7)]: older }), cards = [{ pr: conflicting(), clones }];
  const [stale] = run(exactAfter, cards, NOW + MERGE_AGAIN);
  await settle();
  assert.deepEqual(run(exactAfter, cards, NOW + MERGE_AGAIN + late), []);
  assert.deepEqual(mergeFor(exactAfter.shown(), conflicting()), { ...older, at: NOW + MERGE_AGAIN + late });
  const [fresh] = run(exactAfter, cards, NOW + 2 * MERGE_AGAIN + late);
  await settle();
  assert.equal(at("/c/1").length, 2);
  Date.now = () => NOW + 3 * MERGE_AGAIN;
  at("/c/1")[1].answer(treeOut("fresh.js"));
  await fresh;
  at("/c/1")[0].answer(treeOut("stale.js"));
  await stale;
  assert.deepEqual(mergeFor(exactAfter.shown(), conflicting()), { head: HEAD_OID, base: BASE_OID, total: 1, files: ["fresh.js"], exact: true, at: NOW + 3 * MERGE_AGAIN });
  held.length = 0;
  const newer = new Merges(null);
  const [first] = run(newer, cards, NOW);
  await settle();
  assert.deepEqual(run(newer, cards, NOW + late), []);
  const moved = [{ pr: conflicting({ oid: NEWER }), clones }], [second] = run(newer, moved, NOW + late);
  await settle();
  at("/c/1")[0].answer(treeOut("stale.js"));
  await first;
  assert.equal(newer.at(urlOf(7)).head, HEAD_OID);
  assert.equal(newer.at(urlOf(7)).total, null);
  at("/c/1")[1].answer(MISSING);
  await settle();
  at("/c/1")[2].answer({ code: 128, stdout: "", stderr: "fatal" });
  await second;
  assert.deepEqual([newer.at(urlOf(7)).head, newer.at(urlOf(7)).total], [NEWER, null]);
  held.length = 0;
  const cleaned = new Merges({ [urlOf(7)]: older }), [gone] = run(cleaned, cards, NOW + MERGE_AGAIN);
  await settle();
  run(cleaned, cards, NOW + MERGE_AGAIN + late);
  Date.now = () => NOW + 2 * MERGE_AGAIN;
  at("/c/1")[0].answer({ code: 0, stdout: `${"d".repeat(40)}\0`, stderr: "" });
  await gone;
  assert.deepEqual(cleaned.at(urlOf(7)), { head: HEAD_OID, base: BASE_OID, total: 0, exact: true, at: NOW + 2 * MERGE_AGAIN });
  assert.equal(mergeFor(cleaned.shown(), conflicting()), null);
});

test("an exact trial merge that comes out clean removes an earlier count from an older copy of the base and is not worked out again for the same commits, also after a restart, while a new commit runs it again", async () => {
  const runs = [];
  globalThis.host.scan = async (command, args, { cwd }) => (runs.push([args[3], cwd]), { code: 0, stdout: `${"d".repeat(40)}\0`, stderr: "" });
  const older = { head: HEAD_OID, base: BASE_OID, total: 2, files: ["a.js", "b.js"], exact: false, at: NOW };
  const merges = new Merges({ [urlOf(7)]: older }), cards = [{ pr: conflicting(), clones: [{ path: WEB, name: "web" }, { path: "/Users/m/other", name: "other" }] }];
  assert.deepEqual(mergeFor(merges.shown(), conflicting()), older);
  Date.now = () => NOW + MERGE_AGAIN;
  await Promise.all(merges.due(cards, NOW + MERGE_AGAIN).map((job) => merges.look(job)));
  assert.deepEqual(runs, [[BASE_OID, WEB]]);
  assert.deepEqual(merges.shown(), { [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, total: 0, exact: true, at: NOW + MERGE_AGAIN } });
  assert.equal(mergeFor(merges.shown(), conflicting()), null);
  const restarted = new Merges(JSON.parse(JSON.stringify(merges.shown())));
  assert.deepEqual(restarted.shown(), merges.shown());
  assert.equal(mergeFor(restarted.shown(), conflicting()), null);
  for (const m of [merges, restarted]) assert.deepEqual(m.due(cards, NOW + 100 * MERGE_AGAIN), []);
  assert.equal(restarted.due([{ ...cards[0], pr: conflicting({ oid: "e".repeat(40) }) }], NOW + 100 * MERGE_AGAIN).length, 1);
  for (const saved of [{ total: 0, exact: false }, { total: 0 }, { total: 0, exact: "yes" }]) assert.deepEqual(mergesOf({ [urlOf(7)]: { head: HEAD_OID, base: BASE_OID, at: NOW, ...saved } })[urlOf(7)], { head: HEAD_OID, base: BASE_OID, total: null, at: NOW }, JSON.stringify(saved));
});

test("a trial merge takes the card's own checkout on this Mac for a card with a pane or a worktree with no pane, the found clones for a card with neither, and nothing for a checkout on another machine", () => {
  const spaces = [{ id: "s1", name: "shop", machine: null, tabs: [{ id: "a1", active: true }] }, { id: "s2", name: "far", machine: "m2", tabs: [{ id: "b1", active: true }] }];
  const far = { repo: '["m2","/r/shop/.git"]', name: "shop", id: '["m2","/wt/shop/feature"]', main: false, branch: "feature" };
  const checkoutOf = (p) => p.tab === "b1" ? far : checkouts[p.cwd] ?? null;
  const pr = (number) => conflicting({ number, url: `https://github.com/acme/shop/pull/${number}` });
  const wt = (machine, path, branch) => ({ id: JSON.stringify([machine, path]), machine, path, branch, main: false });
  const feedOf = (panes, trees, pulls, away) => gather({ panes, spaces, agents: [], checkoutOf, treesOf: () => trees, pullOf: (_r, branch) => pulls[branch] ?? null, away }).feed;
  const here = feedOf([pane("f", "a1", { cwd: "/wt/shop/feature", branch: "feature" })], [], { feature: pr(6) });
  assert.deepEqual(here.map(mergeClones), [[{ path: "/wt/shop/feature" }]]);
  assert.deepEqual(feedOf([pane("f", "b1", { cwd: "/wt/shop/feature", branch: "feature" })], [], { feature: pr(6) }).map(mergeClones), [[]]);
  const tree_ = feedOf([pane("m", "a1", { cwd: "/r/shop", branch: "main" })], [wt(null, "/wt/x", "x")], { x: pr(5) });
  assert.deepEqual(tree_.map(mergeClones), [[{ path: "/wt/x" }]]);
  const farTree = feedOf([pane("m", "a1", { cwd: "/r/shop", branch: "main" })], [wt("m2", "/wt/x", "x")], { x: pr(5) });
  assert.deepEqual(farTree.map((card) => [card.place.machine, mergeClones(card)]), [["m2", []]]);
  const github = feedOf([], [], {}, { mine: [pr(9)], review: [] })[0];
  github.clones = [{ path: WEB, name: "web" }];
  assert.deepEqual(mergeClones(github), [{ path: WEB, name: "web" }]);
});

test("saved trial merges keep only pull requests the sidebar still knows", () => {
  const entry = { head: HEAD_OID, base: BASE_OID, total: null, at: NOW };
  const merges = new Merges({ [urlOf(7)]: entry, [urlOf(8)]: entry });
  merges.keep(new Set([urlOf(7), urlOf(9)]));
  assert.deepEqual(merges.shown(), { [urlOf(7)]: entry });
  const same = merges.shown();
  merges.keep(new Set([urlOf(7)]));
  assert.equal(merges.shown(), same);
});

const realRun = (env) => (command, args, options) => new Promise((resolve) => execFile(command, args, { cwd: options.cwd, timeout: options.timeout, env: { ...process.env, ...env } },
  (error, stdout, stderr) => resolve({ code: error ? (Number.isInteger(error.code) ? error.code : -1) : 0, stdout, stderr })));

function scratchRepo(root, format = "sha1") {
  const dir = join(root, "web"), git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString().trim();
  execFileSync("git", ["init", "-q", "-b", "main", `--object-format=${format}`, dir]);
  for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"], ["commit.gpgsign", "false"]]) git("config", key, value);
  const write = (name, text) => execFileSync("sh", ["-c", 'printf "%s\\n" "$2" > "$1"', "sh", join(dir, name), text]);
  for (const name of ["a.js", "b c.js", "d.js", "--help"]) write(name, "start");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("switch", "-qc", "feature");
  for (const name of ["a.js", "b c.js", "--help"]) write(name, "theirs");
  git("commit", "-qam", "feature");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  for (const name of ["a.js", "b c.js", "--help"]) write(name, "ours");
  git("commit", "-qam", "main");
  const older = git("rev-parse", "HEAD");
  write("a.js", "newer");
  git("commit", "-qam", "newer main");
  const base = git("rev-parse", "HEAD");
  git("remote", "add", "origin", "git@github.com:acme/web.git");
  git("update-ref", "refs/remotes/origin/main", older);
  write("d.js", "staged");
  git("add", "d.js");
  write("b c.js", "unstaged");
  git("stash", "push", "-q", "--keep-index");
  write("b c.js", "unstaged again");
  git("gc", "-q");
  const state = () => JSON.stringify({ refs: git("for-each-ref", "--format=%(refname) %(objectname)"), head: readFileSync(join(dir, ".git/HEAD"), "utf8"), index: readFileSync(join(dir, ".git/index")).toString("base64"),
    config: readFileSync(join(dir, ".git/config"), "utf8"), status: git("status", "--porcelain=v2", "--branch"), stash: git("stash", "list"), objects: git("count-objects", "-v"), loose: git("count-objects") });
  return { dir, head, base, older, state };
}

test("a trial merge, run for real by git on a scratch repo, counts and names the files that conflict and leaves the clone's branches, index, checkout, stash, configuration and objects as they were", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), temp = join(root, "tmp");
  execFileSync("mkdir", [temp]);
  try {
    const repo = scratchRepo(root), before = repo.state(), run = realRun({ TMPDIR: temp });
    globalThis.host.scan = run;
    globalThis.host.exec = run;
    assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: repo.base, url: urlOf(7) }), [{ path: repo.dir, name: "web" }]), { total: 3, files: ["--help", "a.js", "b c.js"], exact: true });
    assert.equal(repo.state(), before);
    assert.deepEqual(readdirSync(temp), []);
    assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID, url: urlOf(7) }), [{ path: repo.dir, name: "web" }]), { total: 3, files: ["--help", "a.js", "b c.js"], exact: false });
    assert.deepEqual(await conflicted(conflicting({ oid: repo.base, baseOid: repo.older, url: urlOf(7) }), [{ path: repo.dir, name: "web" }]), { total: 0, exact: true });
    assert.equal(await conflicted(conflicting({ oid: LOCAL_OID, baseOid: repo.base, url: urlOf(7) }), [{ path: repo.dir, name: "web" }]), null);
    assert.equal(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID, base: "develop", url: urlOf(7) }), [{ path: repo.dir, name: "web" }]), null);
    assert.equal(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID, url: urlOf(7, "acme/other") }), [{ path: repo.dir, name: "web" }]), null);
    assert.equal(repo.state(), before);
    assert.deepEqual(readdirSync(temp), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge makes its folder in TMPDIR, so it gives no count when TMPDIR cannot take one, and leaves nothing there after a run", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), temp = join(root, "tmp");
  execFileSync("mkdir", [temp]);
  try {
    const repo = scratchRepo(root), pr = conflicting({ oid: repo.head, baseOid: repo.base }), clones = [{ path: repo.dir, name: "web" }];
    globalThis.host.scan = globalThis.host.exec = realRun({ TMPDIR: temp });
    chmodSync(temp, 0o500);
    if (process.getuid?.() === 0) t.skip("root can write in a folder without write permission");
    else assert.equal(await conflicted(pr, clones), null);
    chmodSync(temp, 0o700);
    assert.deepEqual(await conflicted(pr, clones), { total: 3, files: ["--help", "a.js", "b c.js"], exact: true });
    assert.deepEqual(readdirSync(temp), []);
  } finally {
    chmodSync(temp, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge runs no merge driver that the clone's or the global git configuration names, while the same merge run in the clone runs both", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), home = join(root, "home"), clone = join(root, "clone-ran"), global = join(root, "global-ran");
  execFileSync("mkdir", [home]);
  try {
    const repo = scratchRepo(root), git = (...args) => execFileSync("git", args, { cwd: repo.dir, stdio: "pipe", env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig") } }).toString();
    git("config", "merge.cloned.driver", `touch '${clone}'; exit 1`);
    writeFileSync(join(repo.dir, ".git/info/attributes"), "*.js merge=cloned\n");
    writeFileSync(join(home, ".gitconfig"), `[merge "global"]\n\tdriver = touch '${global}'; exit 1\n[core]\n\tattributesFile = ${join(home, "attributes")}\n`);
    writeFileSync(join(home, "attributes"), "--help merge=global\n");
    const before = repo.state();
    globalThis.host.scan = globalThis.host.exec = realRun({ HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), XDG_CONFIG_HOME: home });
    assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: repo.base }), [{ path: repo.dir, name: "web" }]), { total: 3, files: ["--help", "a.js", "b c.js"], exact: true });
    assert.deepEqual([existsSync(clone), existsSync(global)], [false, false]);
    assert.equal(repo.state(), before);
    assert.equal(spawnSync("git", ["merge-tree", "--write-tree", "--name-only", repo.base, repo.head], { cwd: repo.dir, env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig") } }).status, 1);
    assert.deepEqual([existsSync(clone), existsSync(global)], [true, true]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge in a partial clone that lacks the files fetches nothing and gives no count, though the clone could fetch them", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), server = join(root, "server.git"), partial = join(root, "partial");
  try {
    const repo = scratchRepo(root), git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } }).toString().trim();
    execFileSync("git", ["clone", "-q", "--bare", repo.dir, server]);
    git(server, "config", "uploadpack.allowFilter", "true");
    execFileSync("git", ["clone", "-q", "--no-checkout", "--filter=blob:none", `file://${server}`, partial]);
    git(partial, "remote", "add", "github", "git@github.com:acme/web.git");
    git(partial, "update-ref", "refs/remotes/github/main", repo.older);
    const blob = git(partial, "rev-parse", `${repo.head}:a.js`), packs = () => readdirSync(join(partial, ".git/objects/pack")).sort().join(" "), objects = [git(partial, "count-objects", "-v"), packs()];
    assert.throws(() => git(partial, "cat-file", "-e", blob));
    globalThis.host.scan = globalThis.host.exec = realRun({});
    assert.equal(await conflicted(conflicting({ oid: repo.head, baseOid: repo.base }), [{ path: partial, name: "web" }]), null);
    assert.equal(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID }), [{ path: partial, name: "web" }]), null);
    assert.deepEqual([git(partial, "count-objects", "-v"), packs()], objects);
    assert.throws(() => git(partial, "cat-file", "-e", blob));
    execFileSync("git", ["cat-file", "-p", blob], { cwd: partial, stdio: "pipe" });
    assert.equal(git(partial, "cat-file", "-t", blob), "blob");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the remote and ref reads of a trial merge in a partial clone fetch nothing when a base branch ref points at an object the clone lacks, though the same read run in the clone fetches it", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), server = join(root, "server.git"), partial = join(root, "partial");
  try {
    const repo = scratchRepo(root), git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } }).toString().trim();
    execFileSync("git", ["clone", "-q", "--bare", repo.dir, server]);
    git(server, "config", "uploadpack.allowFilter", "true");
    execFileSync("git", ["clone", "-q", "--no-checkout", "--filter=blob:none", `file://${server}`, partial]);
    git(partial, "remote", "add", "github", "git@github.com:acme/web.git");
    const blob = git(partial, "rev-parse", `${repo.head}:a.js`), ref = join(partial, ".git/refs/remotes/github/main"), packs = () => readdirSync(join(partial, ".git/objects/pack")).sort().join(" ");
    execFileSync("mkdir", ["-p", join(partial, ".git/refs/remotes/github")]);
    writeFileSync(ref, `${blob}\n`);
    const objects = [git(partial, "count-objects", "-v"), packs()], runs = [], real = realRun({});
    assert.throws(() => git(partial, "cat-file", "-e", blob));
    globalThis.host.scan = globalThis.host.exec = (command, args, options) => (runs.push(args[3]), real(command, args, options));
    assert.equal(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID }), [{ path: partial, name: "web" }]), null);
    assert.deepEqual(runs.slice(1), ["remote", "for-each-ref"]);
    assert.deepEqual([git(partial, "count-objects", "-v"), packs()], objects);
    assert.throws(() => git(partial, "cat-file", "-e", blob));
    execFileSync("git", ["for-each-ref", "--format=%(objectname) %(objecttype) %(refname)", "refs/remotes/github/main"], { cwd: partial, stdio: "pipe" });
    assert.equal(git(partial, "cat-file", "-t", blob), "blob");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a shallow clone gives no count, also when its history reaches the merge base, leaves its shallow file as it was, and a full clone after it in the list gives the exact count", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), temp = join(root, "tmp");
  execFileSync("mkdir", [temp]);
  try {
    const source = join(root, "source"), git = (...args) => execFileSync("git", args, { cwd: source, stdio: "pipe" }).toString().trim();
    execFileSync("git", ["init", "-q", "-b", "main", source]);
    for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"], ["commit.gpgsign", "false"]]) git("config", key, value);
    const commit = (name, text, message) => (writeFileSync(join(source, name), `${text}\n`), git("add", "-A"), git("commit", "-qm", message), git("rev-parse", "HEAD"));
    for (const n of [1, 2, 3]) commit(`old-${n}.txt`, String(n), `old ${n}`);
    commit("a.js", "start", "start");
    git("switch", "-qc", "feature");
    const head = commit("a.js", "theirs", "feature");
    git("switch", "-q", "main");
    const base = commit("a.js", "ours", "main");
    const clone = (depth) => {
      const dir = join(root, `shallow-${depth}`);
      execFileSync("git", ["clone", "-q", `--depth=${depth}`, "--no-single-branch", `file://${source}`, dir], { stdio: "pipe" });
      return dir;
    };
    const deep = clone(2), cut = clone(1), full = join(root, "full"), file = (dir) => join(dir, ".git/shallow"), state = (dir) => [readFileSync(file(dir), "utf8"), statSync(file(dir)).mtimeMs, execFileSync("git", ["count-objects", "-v"], { cwd: dir }).toString()];
    execFileSync("git", ["clone", "-q", "--no-single-branch", `file://${source}`, full], { stdio: "pipe" });
    assert.equal(spawnSync("git", ["merge-tree", "--write-tree", "--name-only", base, head], { cwd: deep }).status, 1);
    const before = [state(deep), state(cut)], pr = conflicting({ oid: head, baseOid: base });
    assert.ok(readFileSync(file(deep), "utf8").length > 0);
    assert.equal(existsSync(file(full)), false);
    globalThis.host.scan = globalThis.host.exec = realRun({ TMPDIR: temp });
    assert.equal(await conflicted(pr, [{ path: deep, name: "web" }]), null);
    assert.equal(await conflicted(pr, [{ path: cut, name: "web" }]), null);
    assert.deepEqual(await conflicted(pr, [{ path: deep, name: "web" }, { path: cut, name: "web" }, { path: full, name: "web" }]), { total: 1, files: ["a.js"], exact: true });
    assert.deepEqual([state(deep), state(cut)], before);
    assert.deepEqual(readdirSync(temp), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge counts the same whatever your own attributes file says, while the same merge run in the clone takes it", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), home = join(root, "home"), xdg = join(root, "xdg");
  try {
    const repo = scratchRepo(root), pr = conflicting({ oid: repo.head, baseOid: repo.base }), clones = [{ path: repo.dir, name: "web" }];
    for (const dir of [join(home, ".config/git"), join(xdg, "git")]) {
      execFileSync("mkdir", ["-p", dir]);
      writeFileSync(join(dir, "attributes"), "* merge=union\n");
    }
    for (const env of [{ HOME: home, XDG_CONFIG_HOME: "" }, { HOME: home, XDG_CONFIG_HOME: xdg }]) {
      const where = JSON.stringify(env), full = { ...process.env, GIT_CONFIG_GLOBAL: join(home, ".gitconfig"), ...env };
      assert.equal(spawnSync("git", ["merge-tree", "--write-tree", "--name-only", repo.base, repo.head], { cwd: repo.dir, env: full }).status, 0, where);
      globalThis.host.scan = globalThis.host.exec = realRun(env);
      assert.deepEqual(await conflicted(pr, clones), { total: 3, files: ["--help", "a.js", "b c.js"], exact: true }, where);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge in a sha256 repository counts the files that conflict against GitHub's base commit and the clone's own copy of the base, and the count shows on the card", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-")));
  try {
    const repo = scratchRepo(root, "sha256"), clones = [{ path: repo.dir, name: "web" }];
    assert.deepEqual([repo.head.length, repo.base.length, repo.older.length], [64, 64, 64]);
    globalThis.host.scan = globalThis.host.exec = realRun({});
    const pr = conflicting({ oid: repo.head, baseOid: repo.base }), merges = new Merges(null);
    await Promise.all(merges.due([{ pr, clones }], NOW).map((job) => merges.look(job)));
    assert.deepEqual(mergeFor(merges.shown(), pr), { head: repo.head, base: repo.base, total: 3, files: ["--help", "a.js", "b c.js"], exact: true, at: NOW });
    assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: "f".repeat(64) }), clones), { total: 3, files: ["--help", "a.js", "b c.js"], exact: false });
    assert.deepEqual(await conflicted(conflicting({ oid: repo.base, baseOid: repo.older }), clones), { total: 0, exact: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trial merge counts the files of the card's own clone and runs no default merge driver whatever git settings, repository paths, shallow or graft file your environment passes, while the same merge run in the clone takes them", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "glass-merge-"))), ran = [1, 2].map((n) => join(root, `ran-${n}`));
  try {
    const repo = scratchRepo(root), other = join(root, "other");
    execFileSync("git", ["init", "-q", "-b", "main", other]);
    writeFileSync(join(root, "shallow"), `${repo.head}\n`);
    writeFileSync(join(root, "grafts"), `${repo.head}\n`);
    const otherBefore = execFileSync("git", ["count-objects", "-v"], { cwd: other }).toString(), before = repo.state();
    const params = { GIT_CONFIG_PARAMETERS: `'merge.default'='env' 'merge.env.driver'='touch ${ran[0]}; exit 1'` };
    const counted = { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "merge.default", GIT_CONFIG_VALUE_0: "env", GIT_CONFIG_KEY_1: "merge.env.driver", GIT_CONFIG_VALUE_1: `touch ${ran[1]}; exit 1` };
    const paths = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_COMMON_DIR: join(other, ".git"), GIT_INDEX_FILE: join(other, ".git/index"), GIT_OBJECT_DIRECTORY: join(other, ".git/objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: join(other, ".git/objects") };
    const history = { GIT_SHALLOW_FILE: join(root, "shallow"), GIT_GRAFT_FILE: join(root, "grafts") };
    const noDriver = () => assert.deepEqual(ran.map((p) => existsSync(p)), [false, false]);
    for (const [env, check] of [[params, noDriver], [counted, noDriver], [paths, () => assert.equal(execFileSync("git", ["count-objects", "-v"], { cwd: other }).toString(), otherBefore)], [history, () => {}]]) {
      globalThis.host.scan = globalThis.host.exec = realRun(env);
      assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: repo.base }), [{ path: repo.dir, name: "web" }]), { total: 3, files: ["--help", "a.js", "b c.js"], exact: true }, Object.keys(env).join(" "));
      assert.deepEqual(await conflicted(conflicting({ oid: repo.head, baseOid: LOCAL_OID }), [{ path: repo.dir, name: "web" }]), { total: 3, files: ["--help", "a.js", "b c.js"], exact: false }, Object.keys(env).join(" "));
      check();
      assert.equal(repo.state(), before);
    }
    const inClone = (env) => spawnSync("git", ["merge-tree", "--write-tree", "--name-only", repo.base, repo.head], { cwd: repo.dir, env: { ...process.env, ...env } }).status;
    assert.equal(inClone(params), 1);
    assert.deepEqual(ran.map((p) => existsSync(p)), [true, false]);
    assert.equal(inClone(counted), 1);
    assert.deepEqual(ran.map((p) => existsSync(p)), [true, true]);
    assert.equal(spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: repo.dir, env: { ...process.env, ...paths } }).stdout.toString().trim(), join(other, ".git"));
    for (const one of Object.entries(history)) assert.notEqual(inClone(Object.fromEntries([one])), 1, one[0]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a clone that holds both commits answers before any clone's older copy of the base branch, also when that older copy merges cleanly, an exact clean merge answers with no conflict, and a clean merge against one clone's older copy goes on to the next clone's count", async () => {
  const OLDER = "/Users/m/older", BOTH = "/Users/m/both", runs = [];
  const remotes = { code: 0, stdout: "origin\tgit@github.com:acme/web.git (fetch)\norigin\tgit@github.com:acme/web.git (push)\n", stderr: "" };
  const missing = { code: 1, stdout: "", stderr: "not something we can merge" }, clean = { code: 0, stdout: `${"d".repeat(40)}\0`, stderr: "" };
  const look = async (olderAnswer, bothAnswer) => {
    runs.length = 0;
    globalThis.host.scan = async (command, args, { cwd }) => args[1] === GIT ? (runs.push([args[3], cwd]), args[3] === "remote" ? remotes : { code: 0, stdout: `${LOCAL_OID} commit refs/remotes/origin/main\n`, stderr: "" })
      : (runs.push([args.slice(3).join(" "), cwd]), cwd === BOTH ? bothAnswer(args[3]) : args[3] === LOCAL_OID ? olderAnswer : missing);
    return conflicted(conflicting(), [{ path: OLDER, name: "web" }, { path: BOTH, name: "web" }]);
  };
  for (const olderAnswer of [clean, treeOut("old.js")]) {
    assert.deepEqual(await look(olderAnswer, () => treeOut("a.js", "b.js")), { total: 2, files: ["a.js", "b.js"], exact: true });
    assert.deepEqual(runs, [[`${BASE_OID} ${HEAD_OID}`, OLDER], [`${BASE_OID} ${HEAD_OID}`, BOTH]]);
    assert.deepEqual(await look(olderAnswer, () => clean), { total: 0, exact: true });
  }
  assert.deepEqual(await look(treeOut("old.js"), (base) => base === BASE_OID ? missing : treeOut("x.js")), { total: 1, files: ["old.js"], exact: false });
  assert.deepEqual(runs.map(([what, cwd]) => [what.split(" ")[0], cwd]), [[BASE_OID, OLDER], [BASE_OID, BOTH], ["remote", OLDER], ["for-each-ref", OLDER], [LOCAL_OID, OLDER]]);
  assert.equal(await look(clean, () => missing), null);
  assert.deepEqual(await look(clean, (base) => base === BASE_OID ? missing : treeOut("x.js")), { total: 1, files: ["x.js"], exact: false });
  assert.deepEqual(runs.map(([what, cwd]) => [what.split(" ")[0], cwd]), [[BASE_OID, OLDER], [BASE_OID, BOTH], ["remote", OLDER], ["for-each-ref", OLDER], [LOCAL_OID, OLDER], ["remote", BOTH], ["for-each-ref", BOTH], [LOCAL_OID, BOTH]]);
});

test("a base branch name git could read as an option or a pattern starts no git command that carries it", async () => {
  const calls = [];
  globalThis.host.scan = async (command, args) => (calls.push(args.slice(2)), args[1] === GIT ? { code: 0, stdout: "origin\tgit@github.com:acme/web.git (fetch)\n", stderr: "" } : { code: 1, stdout: "", stderr: "not something we can merge" });
  for (const base of ["-x", "--upload-pack=touch", "a b", "main~1", "x:y", "a*", "a?", "a[b", "a\\b", "a^", "a\nb"]) {
    calls.length = 0;
    assert.equal(await conflicted(conflicting({ base }), [{ path: WEB, name: "web" }]), null, base);
    assert.deepEqual(calls, [["sh", BASE_OID, HEAD_OID]], base);
  }
  calls.length = 0;
  await conflicted(conflicting({ base: "main" }), [{ path: WEB, name: "web" }]);
  assert.ok(calls.some((args) => args.includes("refs/remotes/origin/main")), JSON.stringify(calls));
});

test("a conflicting card with a clone works out its files once in the open sidebar and shows the count in its conflicts tooltip in the open list and the hover overlay, while its spoken label and place stay as GitHub's conflict state left them", async () => {
  const runs = [];
  globalThis.host.scan = async (command, args, options) => {
    if (args[1] === MERGE) { runs.push(args.slice(3)); return treeOut("app/Models/User.php", "routes/web.php", "composer.lock", "package.json"); }
    scans.push([command, args, options]);
    return { code: 0, stdout: cloneList, stderr: "" };
  };
  const mounted = await withClone([fixParser({ mergeable: "CONFLICTING", headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } }), fixParser({ number: 8, url: urlOf(8), headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } }), fixParser({ number: 9, url: urlOf(9), mergeable: "UNKNOWN", headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } })]);
  const label = globalThis.labels.get(away(7)), at = globalThis.ids.indexOf(away(7));
  await mounted.tick();
  await mounted.tick();
  assert.deepEqual(runs, [[BASE_OID, HEAD_OID]]);
  assert.deepEqual(Object.keys(store.get(MERGES)), [urlOf(7)]);
  const tip = "Merge conflicts with main\n4 files conflict\napp/Models/User.php, routes/web.php, composer.lock and 1 more\nResolve them before it can merge";
  for (const [place, layoutOf, mounted_] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted_()).view);
    assert.equal(globalThis.tips.get(`${away(7)}-conflicts`), tip, place);
    assert.equal(globalThis.labels.get(away(7)), label, place);
  }
  shownLayout = tree();
  draw(mounted.view);
  assert.equal(globalThis.ids.indexOf(away(7)), at);
  assert.equal(runs.length, 1);
});

const conflictedCard = async () => {
  prs.feature = [open(412, { mergeable: "CONFLICTING", headRefOid: HEAD_OID })];
  threads.PR_412 = { ...detail([true], 0), headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } };
  const mounted = await mount();
  await mounted.tick();
  await mounted.tick();
  return mounted;
};

test("a conflicting card with a pane works out its files in its own checkout and shows the count in its conflicts tooltip in the open list and the hover overlay", async () => {
  const runs = [];
  globalThis.host.scan = async (command, args, options) => args[1] === MERGE ? (runs.push([args.slice(3), options.cwd]), treeOut("a.js", "b.js")) : (scans.push([command, args, options]), { code: 0, stdout: cloneList, stderr: "" });
  const mounted = await conflictedCard();
  await mounted.tick();
  assert.deepEqual(runs, [[[BASE_OID, HEAD_OID], "/wt/shop/feature"]]);
  for (const [place, layoutOf, mounted_] of TIP_VIEWS) {
    shownLayout = layoutOf();
    draw((await mounted_()).view);
    assert.equal(globalThis.tips.get(`${CARD}-conflicts`), "Merge conflicts with main\n2 files conflict\na.js, b.js\nResolve them before it can merge", place);
  }
});

test("a card draws with its conflicts tooltip while its trial merge never answers, and no second trial merge starts for it meanwhile", async () => {
  const runs = [];
  globalThis.host.scan = (command, args, options) => args[1] === MERGE ? (runs.push(options.cwd), new Promise(() => {})) : Promise.resolve((scans.push([command, args, options]), { code: 0, stdout: cloneList, stderr: "" }));
  const mounted = await conflictedCard();
  await mounted.tick();
  draw(mounted.view);
  assert.deepEqual(runs, ["/wt/shop/feature"]);
  assert.equal(globalThis.tips.get(`${CARD}-conflicts`), "Merge conflicts with main\nResolve them before it can merge");
  Date.now = () => NOW + stuckAfter(runs);
  await mounted.tick();
  draw(mounted.view);
  assert.deepEqual(runs, ["/wt/shop/feature"]);
  assert.equal(store.get(MERGES)["https://github.com/acme/shop/pull/412"].total, null);
  assert.equal(globalThis.tips.get(`${CARD}-conflicts`), "Merge conflicts with main\nResolve them before it can merge");
});

test("the open sidebar drops saved trial merges of pull requests it no longer knows, and keeps the others through a failed or incomplete search and a restart", async () => {
  const entry = { head: HEAD_OID, base: BASE_OID, total: 2, files: ["a.js", "b.js"], exact: true, at: NOW };
  store.set(MERGES, { [urlOf(7)]: entry, [urlOf(99)]: entry });
  found.mine = [fixParser({ mergeable: "CONFLICTING", headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } })];
  const first = await mount();
  await first.tick();
  await first.tick();
  assert.deepEqual(Object.keys(store.get(MERGES)), [urlOf(7)]);
  for (const [why, answer] of searchFailures) {
    const recover = failSearch(answer);
    const again = await mount();
    await again.tick();
    await again.tick();
    assert.deepEqual(store.get(MERGES), { [urlOf(7)]: entry }, why);
    recover();
  }
});

test("a conflicting card with no clone starts no trial merge and its conflicts tooltip still says it conflicts with no count", async () => {
  const runs = [];
  globalThis.host.scan = async (command, args, options) => args[1] === MERGE ? (runs.push(args), treeOut("a.js")) : (scans.push([command, args, options]), { code: 0, stdout: cloneList, stderr: "" });
  const mounted = await withClone([fixParser({ mergeable: "CONFLICTING", headRefOid: HEAD_OID, baseRef: { target: { oid: BASE_OID } } })], WEB_REMOTE, "");
  await mounted.tick();
  draw(mounted.view);
  assert.deepEqual(runs, []);
  assert.equal(globalThis.tips.get(`${away(7)}-conflicts`), "Merge conflicts with main\nResolve them before it can merge");
});

const ISSUE_99 = "https://github.com/acme/shop/issues/99";
const board = (name, color, title = "Code Commandos", extra = {}) => ({ updatedAt: new Date(NOW - 3600000).toISOString(), project: { title, closed: false }, status: { __typename: "ProjectV2ItemFieldSingleSelectValue", name, color }, ...extra });
const boards = (...items) => ({ totalCount: items.length, nodes: items });
const linkedNode = (extra = {}, number = 99) => ({ totalCount: 1, nodes: [{ number, url: `https://github.com/acme/shop/issues/${number}`, state: "OPEN", stateReason: null, ...extra }] });
const issueParts = (list) => {
  const one = list?.nodes?.[0];
  if (!one || typeof one !== "object" || !Object.hasOwn(one, "projectItems")) return { linked: list };
  const { projectItems, ...rest } = one;
  return { linked: { ...list, nodes: [rest] }, boards: { totalCount: 1, nodes: [{ number: one.number, url: one.url, projectItems }] } };
};
const linkedRead = (linked, errors, extra = {}) => readDetails(JSON.stringify({ data: { p0: { reviewThreads: thread(false), ...issueParts(linked), ...extra } }, ...(errors && { errors }) }), [{ url: SHOP_412 }])[SHOP_412];

test("readDetails reads the linked issue's status on its project board with the board's name and color, and its open or closed state", () => {
  assert.deepEqual(linkedRead(linkedNode({ projectItems: boards(board("In Review", "PINK")) })).linked, { number: 99, url: ISSUE_99, state: "open", status: { name: "In Review", color: "PINK", board: "Code Commandos" } });
  for (const [state, stateReason, read] of [["OPEN", null, "open"], ["CLOSED", "COMPLETED", "completed"], ["CLOSED", null, "completed"], ["CLOSED", "NOT_PLANNED", "not_planned"], ["CLOSED", "DUPLICATE", "duplicate"], ["CLOSED", "constructor", "completed"]]) {
    assert.deepEqual(linkedRead(linkedNode({ state, stateReason })).linked, { number: 99, url: ISSUE_99, state: read, status: null }, `${state} ${stateReason}`);
  }
  for (const color of COLORS) assert.equal(linkedRead(linkedNode({ projectItems: boards(board("Todo", color)) })).linked.status.color, color);
  assert.deepEqual([...ISSUE_STATES].sort(), ["completed", "duplicate", "not_planned", "open"]);
});

test("an issue on several boards takes the status of the board where its card moved last, and on a tie the board whose name sorts first, so one answer comes out whatever order GitHub lists them in", () => {
  const older = board("In Progress", "YELLOW", "Alpha", { updatedAt: new Date(NOW - 7200000).toISOString() });
  const newer = board("In Review", "PINK", "Zulu", { updatedAt: new Date(NOW - 60000).toISOString() });
  for (const items of [[older, newer], [newer, older]]) assert.equal(linkedRead(linkedNode({ projectItems: boards(...items) })).linked.status.board, "Zulu");
  const tieA = board("Done", "PURPLE", "Alpha"), tieB = board("Blocked", "RED", "Beta");
  for (const items of [[tieA, tieB], [tieB, tieA]]) assert.deepEqual(linkedRead(linkedNode({ projectItems: boards(...items) })).linked.status, { name: "Done", color: "PURPLE", board: "Alpha" });
  const twinA = board("Blocked", "RED", "Same"), twinB = board("Todo", "GRAY", "Same"), twinC = board("Blocked", "ORANGE", "Same");
  for (const items of [[twinA, twinB, twinC], [twinB, twinC, twinA], [twinC, twinA, twinB]]) assert.deepEqual(linkedRead(linkedNode({ projectItems: boards(...items) })).linked.status, { name: "Blocked", color: "ORANGE", board: "Same" });
});

test("a board that is closed, has no status, has a status field of another kind, an unknown color or no name, or a card with no update time gives no status, the next board answers, and with none the state answers alone", () => {
  const good = board("In Review", "PINK", "Good", { updatedAt: new Date(NOW - 7200000).toISOString() });
  const bad = [
    board("Done", "GREEN", "Shut", { project: { title: "Shut", closed: true } }), board("Done", "GREEN", "Gone", { project: null }), board("Done", "GREEN", "", {}),
    board("Done", "GREEN", "Plain", { status: null }), board("Done", "GREEN", "Text", { status: { __typename: "ProjectV2ItemFieldTextValue", name: "Done", color: "GREEN" } }),
    board("Done", "TEAL"), board("Done", "green"), board(" ", "GREEN"), board(null, "GREEN"), board("Done", "GREEN", "Late", { updatedAt: "soon" }), null,
  ];
  for (const one of bad) {
    assert.equal(linkedRead(linkedNode({ projectItems: boards(one, good) })).linked.status.board, "Good", JSON.stringify(one));
    assert.deepEqual(linkedRead(linkedNode({ projectItems: boards(one) })).linked, { number: 99, url: ISSUE_99, state: "open", status: null }, JSON.stringify(one));
  }
});

test(`when GitHub held back boards beyond the first ${BOARDS}, or an error touches the boards, the status stays unknown and the state and every other fact still count`, () => {
  const plain = linkedRead(linkedNode({ projectItems: boards(board("In Review", "PINK")) }));
  const held = linkedRead(linkedNode({ projectItems: { totalCount: BOARDS + 1, nodes: [board("In Review", "PINK")] } }));
  const touched = linkedRead(linkedNode({ projectItems: boards(board("In Review", "PINK")) }), [{ type: "FORBIDDEN", path: ["p0", "boards", "nodes", 0, "projectItems", "nodes", 0, "project"] }]);
  for (const read of [held, touched]) assert.deepEqual(read, { ...plain, linked: { ...plain.linked, status: null } });
});

test("an error on the boards field itself, which GitHub answers by dropping the whole issue from the boards part, costs only the status, and the issue's state still counts from its own part", () => {
  const plain = linkedRead(linkedNode());
  const dropped = linkedRead(linkedNode(), [{ type: "FORBIDDEN", path: ["p0", "boards", "nodes", 0, "projectItems"] }], { boards: { totalCount: 1, nodes: [null] } });
  assert.deepEqual(dropped, plain);
  assert.deepEqual(dropped.linked, { number: 99, url: ISSUE_99, state: "open", status: null });
  const other = linkedRead(linkedNode(), undefined, { boards: { totalCount: 1, nodes: [{ number: 98, url: "https://github.com/acme/shop/issues/98", projectItems: boards(board("In Review", "PINK")) }] } });
  assert.deepEqual(other.linked, { number: 99, url: ISSUE_99, state: "open", status: null });
});

test("a status name made only of format, control or space characters counts as no status, so the fill and the words both fall back to the state, read live and saved", () => {
  for (const name of ["\u200b", "\u202e\u200b", "\u0007", " \n "]) {
    assert.deepEqual(linkedRead(linkedNode({ projectItems: boards(board(name, "PINK")) })).linked, { number: 99, url: ISSUE_99, state: "open", status: null }, JSON.stringify(name));
    assert.deepEqual(detailOf({ [SHOP_412]: { linked: { number: 99, url: ISSUE_99, state: "open", status: { name, color: "PINK", board: "b" } } } }, SHOP_412).linked, { number: 99, url: ISSUE_99, state: "open", status: null }, JSON.stringify(name));
  }
});

test("a linked issue with no accepted address, no known state and no status, or an error on its own fields, is left out of the details and every other fact still counts", () => {
  const plain = linkedRead(linkedNode());
  for (const linked of [linkedNode({ url: "javascript:alert(1)" }), linkedNode({ url: "https://github.com/acme/shop/issues/98" }), linkedNode({ number: "99" }), linkedNode({ state: "MERGED" }), { totalCount: 0, nodes: [] }, null, undefined, "x"]) {
    const read = linkedRead(linked);
    assert.equal(Object.hasOwn(read, "linked"), false, JSON.stringify(linked));
    assert.deepEqual({ ...read, linked: plain.linked }, plain);
  }
  const broken = linkedRead(linkedNode(), [{ path: ["p0", "linked", "nodes", 0, "state"] }]);
  assert.equal(Object.hasOwn(broken, "linked"), false);
  assert.deepEqual({ ...broken, linked: plain.linked }, plain);
});

test("saved details keep the linked issue's state and status, drop a malformed one, and details saved by the installed version, with no linked issue, still load as before", () => {
  const linked = { number: 99, url: ISSUE_99, state: "open", status: { name: "In Review", color: "PINK", board: "Code Commandos" } };
  assert.deepEqual(detailOf(JSON.parse(JSON.stringify({ [SHOP_412]: { threads: 1, behind: 0, linked } })), SHOP_412).linked, linked);
  assert.deepEqual(detailOf({ [SHOP_412]: { linked: { ...linked, state: null } } }, SHOP_412).linked, { ...linked, state: null });
  assert.deepEqual(detailOf({ [SHOP_412]: { linked: { ...linked, status: { ...linked.status, color: "TEAL" } } } }, SHOP_412).linked, { ...linked, status: null });
  for (const bad of [{ ...linked, url: "javascript:alert(1)" }, { ...linked, number: 98 }, { ...linked, state: "merged", status: null }, { ...linked, state: null, status: { name: "", color: "PINK", board: "x" } }, "linked", 7]) {
    assert.equal(Object.hasOwn(detailOf({ [SHOP_412]: { threads: 1, linked: bad } }, SHOP_412), "linked"), false, JSON.stringify(bad));
  }
  assert.deepEqual(detailOf({ [SHOP_412]: { threads: 1, behind: 0, addressed: null, startedBy: null, parent: null, facts: null } }, SHOP_412), { threads: 1, behind: 0, addressed: null, startedBy: null, parent: null, facts: null });
});

test("the details query asks for the first linked issue's state and, unless told not to, its status on each of its first boards, and only reads", () => {
  const prs = [{ id: "PR_1", base: "main" }, { id: "PR_2", fork: true }];
  const withBoards = detailsQuery(prs), without = detailsQuery(prs, {}, false);
  for (const query of [withBoards, without]) {
    assert.equal((query.match(/ linked: closingIssuesReferences\(first: 1\) \{ nodes \{ number url state stateReason/g) ?? []).length, 2);
    assert.doesNotMatch(query, /\b(mutation|subscription)\b/i);
  }
  assert.equal((withBoards.match(new RegExp(`boards: closingIssuesReferences\\(first: 1\\) \\{ nodes \\{ number url projectItems\\(first: ${BOARDS}, includeArchived: false\\) \\{ totalCount nodes \\{ updatedAt project \\{ title closed \\} status: fieldValueByName\\(name: "Status"\\)`, "g")) ?? []).length, 2);
  assert.ok(!without.includes("projectItems") && !without.includes("boards:"));
});

test("a card's issue takes the read state and status only when the details name the same issue", () => {
  const linked = { number: 99, url: ISSUE_99, state: "open", status: { name: "In Review", color: "PINK", board: "Code Commandos" } };
  assert.deepEqual(withIssue(issue(99), linked), { ...issue(99), state: "open", status: linked.status });
  for (const other of [{ ...linked, number: 98, url: "https://github.com/acme/shop/issues/98" }, { ...linked, url: "https://github.com/acme/web/issues/99" }, undefined]) assert.deepEqual(withIssue(issue(99), other), issue(99));
  assert.equal(withIssue(null, linked), null);
});

const refusing = (calls, refuse = { on: true }) => {
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command === "gh" && args[0] === "api" && /\bp0: node\(/.test(args[3] ?? "")) {
      calls.push(args[3].includes("projectItems"));
      if (refuse.on && args[3].includes("projectItems")) return { code: 1, stdout: JSON.stringify({ errors: [{ type: "INSUFFICIENT_SCOPES", locations: [{ line: 1, column: 1 }], message: "Your token has not been granted the required scopes to execute this query. The 'projectItems' field requires one of the following scopes: ['read:project']" }] }), stderr: "" };
    }
    return real(command, args, options);
  };
};

test("with a login that lacks the project scope, each details query that started with the boards is asked once more without them, a group that starts later goes without them, every card in every group keeps its threads, behind base and the issue's state, and the boards are not asked again for an hour", async () => {
  prs.feature = [open(412, { closingIssuesReferences: [issue(99)] })];
  threads.PR_412 = { ...detail([false, true], 3), linked: linkedNode() };
  found.mine = Array.from({ length: 30 }, (_, i) => mine(1000 + i));
  threads.PR_1029 = { ...detail([false], 2), linked: linkedNode({}, 77) };
  const calls = [], refuse = { on: false };
  refusing(calls, refuse);
  const { view, tick } = await mount();
  await tick();
  await tick();
  assert.ok(store.get(DETAILS)?.[urlOf(1029)], "the last group was asked before the refusal");
  assert.deepEqual(calls, [true, true, true, true]);
  calls.length = 0;
  refuse.on = true;
  store.set(DETAILS, {});
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  assert.deepEqual(calls, [true, true, true, false, false, false, false]);
  const saved = store.get(DETAILS);
  for (const url of [SHOP_412, ...found.mine.map((pr) => pr.url)]) assert.ok(saved[url]?.facts, url);
  const kept = (url) => { const { threads: open1, behind, linked } = saved[url]; return { open1, behind, linked }; };
  assert.deepEqual(kept(SHOP_412), { open1: 1, behind: 3, linked: { number: 99, url: ISSUE_99, state: "open", status: null } });
  assert.deepEqual(kept(urlOf(1029)), { open1: 1, behind: 2, linked: { number: 77, url: "https://github.com/acme/shop/issues/77", state: "open", status: null } });
  draw(view);
  assert.equal(globalThis.labels.get(`${CARD}-issue`), "Closes issue #99, open");
  for (const later of [2 * EVERY, 3 * EVERY, EVERY + SCOPE_WAIT - 1]) {
    Date.now = () => NOW + later;
    await tick();
    await tick();
  }
  assert.deepEqual(calls.slice(7), Array(12).fill(false));
  Date.now = () => NOW + 2 * EVERY + SCOPE_WAIT;
  await tick();
  await tick();
  assert.deepEqual(calls.slice(19), [true, true, true, false, false, false, false]);
});

test("a card's issue badge names the status and its board in its tooltip and the status in its spoken label, falls back to the issue's state, and says neither while neither is known", async () => {
  const linked = (extra) => ({ ...detail([false], 0), ...issueParts(linkedNode(extra)) });
  for (const [detailed, label, line] of [
    [linked({ projectItems: boards(board("In Review", "PINK")) }), "Closes issue #99, In Review", "In Review on Code Commandos"],
    [linked({}), "Closes issue #99, open", "Open"],
    [linked({ state: "CLOSED", stateReason: "COMPLETED" }), "Closes issue #99, closed as completed", "Closed as completed"],
    [linked({ state: "CLOSED", stateReason: "NOT_PLANNED" }), "Closes issue #99, closed as not planned", "Closed as not planned"],
    [linked({ projectItems: boards(board(`Review\u202e\n${"x".repeat(80)}`, "PINK", `Board\u0007${"y".repeat(80)}`)) }), null, null],
    [detail([false], 0), "Closes issue #99", null],
    [{ ...detail([false], 0), ...issueParts(linkedNode({ projectItems: boards(board("In Review", "PINK")) }, 98)) }, "Closes issue #99", null],
  ]) {
    prs.feature = [open(412, { closingIssuesReferences: [issue(99)] })];
    threads.PR_412 = detailed;
    store = new Map();
    const { view, tick } = await mount();
    await tick();
    await tick();
    draw(view);
    const tip = cardLines(`${CARD}-issue`).join("\n"), said = globalThis.labels.get(`${CARD}-issue`);
    if (label === null) {
      assert.ok(said.length < 80 && !/[\u202e\u0007\n]/.test(said) && said.startsWith("Closes issue #99, Review x"), said);
      assert.ok(tip.split("\n").every((one) => one.length <= 120 && !/[\u202e\u0007]/.test(one)) && tip.split("\n")[1].includes(" on Board y"), tip);
      continue;
    }
    assert.equal(said, label);
    assert.equal(tip, ["Closes issue #99 in acme/shop", line, OPEN_TIP].filter(Boolean).join("\n"));
    assert.ok(globalThis.labels.get(CARD).includes(label.replace("Closes", "closes")), globalThis.labels.get(CARD));
  }
});

test("readDetails reads the linked issue's title, leaves out a title made only of format, control or space characters, and saved details keep the title, drop such a title and still load without one, as the installed version saved them", () => {
  assert.deepEqual(linkedRead(linkedNode({ title: "Fix the login" })).linked, { number: 99, url: ISSUE_99, state: "open", status: null, title: "Fix the login" });
  const saved = { number: 99, url: ISSUE_99, state: "open", status: null };
  for (const title of ["\u200b", "\u202e\u0007", " \n ", 7, null]) {
    assert.deepEqual(linkedRead(linkedNode({ title })).linked, saved, JSON.stringify(title));
    assert.deepEqual(detailOf({ [SHOP_412]: { linked: { ...saved, title } } }, SHOP_412).linked, saved, JSON.stringify(title));
  }
  assert.deepEqual(detailOf(JSON.parse(JSON.stringify({ [SHOP_412]: { linked: { ...saved, title: "Fix the login" } } })), SHOP_412).linked, { ...saved, title: "Fix the login" });
  assert.deepEqual(detailOf({ [SHOP_412]: { linked: saved } }, SHOP_412).linked, saved);
  assert.equal((detailsQuery([{ id: "PR_1" }]).match(/ linked: closingIssuesReferences\(first: 1\) \{ nodes \{ number url state stateReason title \} \}/g) ?? []).length, 1);
});

test("a card's issue badge shows the cleaned issue title first in its hover card, then the number and repo, the status and the click hint, names the title in its spoken label, and keeps Herdr's tooltip off the badge, in the open list and the hover overlay", async () => {
  const long = `Fix\u202e the\u0007 login\n${"x".repeat(200)}`;
  for (const [title, shown] of [["Fix the login", "Fix the login"], [long, null]]) {
    prs.feature = [open(412, { closingIssuesReferences: [issue(99)] })];
    threads.PR_412 = { ...detail([false], 0), ...issueParts(linkedNode({ title, projectItems: boards(board("In Review", "PINK")) })) };
    store = new Map();
    const { tick } = await mount();
    await tick();
    await tick();
    for (const [place, layoutOf, mounted] of TIP_VIEWS) {
      shownLayout = layoutOf();
      draw((await mounted()).view);
      const id = `${CARD}-issue`, [first, ...rest] = cardLines(id), said = globalThis.labels.get(id);
      const hover = kids(rowsOf(CARD)[2]).find((part) => part[0][0] === "hover_card"), slot = (name) => hover.filter(([k]) => k === name).map(([, el]) => logOf(el));
      assert.deepEqual([slot("trigger").length, slot("content").length], [1, 1], place);
      assert.ok(slot("trigger")[0].some(([k, v]) => k === "id" && v === id), place);
      assert.equal(slot("content")[0], globalThis.logs.get(`${id}-tip`), place);
      assert.ok(!hover.some(([k]) => k === "child" || k === "children"), place);
      assert.deepEqual(rest, ["Closes issue #99 in acme/shop", "In Review on Code Commandos", OPEN_TIP], place);
      assert.deepEqual(textsIn(globalThis.logs.get(`${id}-title`)), [first], place);
      assert.ok(!globalThis.tips.has(id), place);
      if (shown) {
        assert.equal(first, shown, place);
        assert.equal(said, `Closes issue #99, ${shown}, In Review`, place);
        continue;
      }
      assert.ok([...first].length <= 120 && first.startsWith("Fix the login x") && first.endsWith("\u2026") && !/[\u202e\u0007\n]/.test(first), first);
      assert.ok(said.startsWith(`Closes issue #99, ${first}, `) && said.endsWith(", In Review"), said);
    }
  }
});

const fontFamilies = (bytes) => {
  const tables = bytes.readUInt16BE(4), at = Array.from({ length: tables }, (_, i) => 12 + 16 * i).find((o) => bytes.toString("latin1", o, o + 4) === "name");
  const table = bytes.readUInt32BE(at + 8), count = bytes.readUInt16BE(table + 2), strings = table + bytes.readUInt16BE(table + 4);
  return Array.from({ length: count }, (_, i) => table + 6 + 12 * i).filter((r) => [1, 16, 21].includes(bytes.readUInt16BE(r + 6))).map((r) => {
    const text = Buffer.from(bytes.subarray(strings + bytes.readUInt16BE(r + 10), strings + bytes.readUInt16BE(r + 10) + bytes.readUInt16BE(r + 8)));
    return bytes.readUInt16BE(r) === 1 ? text.toString("latin1") : text.swap16().toString("utf16le");
  });
};

test("the issue title asks for a font family that a font in the sidebar's own fonts folder carries, never the plain Geist that every other text uses, and that folder ships the font's license", async () => {
  const folder = new URL("../mods/glass-sidebar/fonts/", import.meta.url), files = readdirSync(folder);
  const families = files.filter((name) => /\.(ttf|otf)$/.test(name)).flatMap((name) => fontFamilies(Buffer.from(readFileSync(new URL(name, folder)))));
  assert.ok(families.length > 0 && !families.includes("Geist"), JSON.stringify(families));
  assert.match(readFileSync(new URL("LICENSE-Geist.txt", folder), "utf8"), /SIL Open Font License, Version 1\.1/);
  prs.feature = [open(412, { closingIssuesReferences: [issue(99)] })];
  threads.PR_412 = { ...detail([false], 0), ...issueParts(linkedNode({ title: "Fix the login" })) };
  store = new Map();
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const asked = globalThis.logs.get(`${CARD}-issue-title`).filter(([k]) => k === "font_family").map(([, family]) => family);
  assert.equal(asked.length, 1);
  assert.ok(families.includes(asked[0]), asked[0]);
});

test("on both Glass themes the issue badge fills with a color of its own for each board status color, open shares the green status's fill, completed the purple's and not planned and duplicate the gray's, an unknown issue keeps no fill, and its number and icon pass 4.5:1 on every fill", () => {
  Object.assign(globalThis, { ids: [], texts: [], labels: new Map(), tips: new Map(), logs: new Map() });
  const badge = (t, issueState, id) => {
    issueBadge(t, { ...issue(99), ...issueState }, id);
    return globalThis.logs.get(id);
  };
  for (const name of ["light", "dark"]) {
    const t = fullTheme(name), fills = new Map();
    for (const color of COLORS) {
      const log = badge(t, { state: "open", status: { name: "x", color, board: "b" } }, `${name}-${color}`), fill = fillOf(log);
      fills.set(color, fill);
      const seen = painted(log, t.surface);
      assert.ok(fill && seen.texts.length && seen.marks.length, `${name} ${color}`);
      for (const [ink, ground] of [...seen.texts, ...seen.marks]) assert.ok(contrast(ink, ground) >= 4.5, `${name} ${color}: ${ink} on ${ground} is ${contrast(ink, ground).toFixed(2)}:1`);
    }
    assert.equal(new Set(fills.values()).size, COLORS.length, name);
    for (const [state, color] of [["open", "GREEN"], ["completed", "PURPLE"], ["not_planned", "GRAY"], ["duplicate", "GRAY"]]) assert.equal(fillOf(badge(t, { state, status: null }, `${name}-${state}`)), fills.get(color), `${name} ${state}`);
    assert.equal(fillOf(badge(t, {}, `${name}-unknown`)), undefined, name);
  }
});

const HELD_CHECKS = {
  "passing checks": { statusCheckRollup: [namedRun("Build", "SUCCESS", ranAt(5))], ...gate({ rules: [mustRule("Build")] }) },
  "an optional failure": { statusCheckRollup: [RUN_CHECKS(), namedRun("Build", "SUCCESS", ranAt(5))], ...gate({ rules: [mustRule("Build")] }) },
};
const cardNow = () => ({ section: sectionOf(CARD), label: globalThis.labels.get(CARD), shown: globalThis.ids.filter((id) => id?.startsWith(`${CARD}-`)), tips: [...globalThis.tips].filter(([id]) => id.startsWith(`${CARD}-`)) });
const cardPull = (view) => view.data().data.feed.find((c) => c.key === "space:s2").pr;
async function heldApart(extra, pull = waitingPull) {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [pull(extra)];
  threads.PR_412 = detail([], 0);
  const mounted = await mount();
  await mounted.tick();
  Date.now = () => NOW + LATER;
  await mounted.tick();
  draw(mounted.view);
  return { ...mounted, before: cardNow() };
}
async function changedOnGitHub(mounted, pr) {
  const held = holdDetails();
  prs.feature = [pr];
  Date.now = () => NOW + EVERY;
  await mounted.tick();
  await mounted.tick();
  assert.equal(store.get(PULLS)[FEATURE_PR].updated, NOW + 1000);
  assert.equal(held.held.length, 1);
  return held;
}
const answerHeld = async (release) => {
  release();
  for (let i = 0; i < 3; i++) await settle();
};

for (const [why, extra] of Object.entries(HELD_CHECKS)) {
  test(`with ${why}, a branch read with a newer last update for the same head commit leaves the card's checks mark, rings, tooltips, spoken label and section as they were until the details query answers`, async () => {
    const mounted = await heldApart(extra);
    assert.equal(mounted.before.section, WAITING);
    const { release } = await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
    draw(mounted.view);
    assert.deepEqual(cardNow(), mounted.before);
    await answerHeld(release);
    assert.equal(store.get(DETAILS)[SHOP_412].facts.updated, NOW + 1000);
    draw(mounted.view);
    assert.deepEqual(cardNow(), mounted.before);
  });

  test(`with ${why}, a branch read with a new head commit leaves the card as it was until the details query answers`, async () => {
    const mounted = await heldApart(extra);
    const { release } = await changedOnGitHub(mounted, waitingPull({ ...extra, headRefOid: "beef", updatedAt: touched() }));
    draw(mounted.view);
    assert.deepEqual(cardNow(), mounted.before);
    await answerHeld(release);
    assert.equal(store.get(DETAILS)[SHOP_412].facts.oid, "beef");
    draw(mounted.view);
    assert.equal(sectionOf(CARD), WAITING);
  });
}

const APPROVED_PULL = { reviewDecision: "APPROVED", latestReviews: [review("ada", "APPROVED")], statusCheckRollup: [namedRun("Build", "SUCCESS", ranAt(5))], ...gate() };
const approvedOn = (extra) => open(412, { ...APPROVED_PULL, ...extra });
const readsApproved = () => [globalThis.labels.get(CARD), ...[...globalThis.tips].filter(([id]) => id.startsWith(`${CARD}-`)).map(([, tip]) => tip)].some((words) => words.includes(REASON.ready) || words.includes(faceLabel({ name: "ada", state: "approved" })));

test("after a new head commit whose approval GitHub dismissed, a held card that was ready to merge reads neither ready to merge nor approved, in its review, its marks, its tooltips or its spoken label", async () => {
  const mounted = await heldApart({}, approvedOn);
  assert.equal(cardPull(mounted.view).review, "approved");
  assert.equal(readsApproved(), true);
  await changedOnGitHub(mounted, approvedOn({ headRefOid: "beef", updatedAt: touched(), reviewDecision: "REVIEW_REQUIRED", latestReviews: [review("ada", "DISMISSED")] }));
  draw(mounted.view);
  assert.notEqual(cardPull(mounted.view).review, "approved");
  assert.notEqual(mounted.view.data().data.feed.find((c) => c.key === "space:s2").reason, "ready");
  assert.equal(readsApproved(), false);
});

test("after a new head commit whose approval GitHub keeps, the held card keeps the reviewer's approved ring from the branch read and still does not read as ready to merge before the answer", async () => {
  const mounted = await heldApart({}, approvedOn);
  const { release } = await changedOnGitHub(mounted, approvedOn({ headRefOid: "beef", updatedAt: touched() }));
  draw(mounted.view);
  const pr = cardPull(mounted.view);
  assert.deepEqual(pr.reviewers.map((r) => [r.name, r.state]), [["ada", "approved"]]);
  assert.equal(pr.quorum, null);
  assert.notEqual(pr.review, "approved");
  assert.ok(!globalThis.labels.get(CARD).includes(REASON.ready));
  await answerHeld(release);
  draw(mounted.view);
  assert.ok(globalThis.labels.get(CARD).includes(REASON.ready));
});

test("for the same head commit, a held approved card stays ready to merge, because the approval is for that commit", async () => {
  const mounted = await heldApart({}, approvedOn);
  await changedOnGitHub(mounted, approvedOn({ updatedAt: touched() }));
  draw(mounted.view);
  assert.deepEqual(cardNow(), mounted.before);
  assert.equal(cardPull(mounted.view).review, "approved");
});

test("when the held card's details answer, it shows the new facts at once, and a new failure of a required check moves it to Idle with its red checks mark", async () => {
  const extra = HELD_CHECKS["passing checks"];
  const mounted = await heldApart(extra);
  const { release } = await changedOnGitHub(mounted, waitingPull({ ...extra, headRefOid: "beef", updatedAt: touched() }));
  draw(mounted.view);
  assert.equal(sectionOf(CARD), WAITING);
  prs.feature = [waitingPull({ ...extra, statusCheckRollup: [namedRun("Build", "FAILURE", ranAt(1))], headRefOid: "beef", updatedAt: touched() })];
  await answerHeld(release);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(shownChecks(cardPull(mounted.view)), "failing");
  assert.deepEqual(cardPull(mounted.view).failedChecks, ["Build"]);
  assert.ok(globalThis.ids.includes(`${CARD}-checks`));
});

test("a failure of a required check that the branch read itself sees shows at once during a hold, and stays after the answer", async () => {
  const extra = HELD_CHECKS["passing checks"];
  const mounted = await heldApart(extra);
  const failed = { ...extra, statusCheckRollup: [namedRun("Build", "FAILURE", ranAt(1))], headRefOid: "beef", updatedAt: touched() };
  const { release } = await changedOnGitHub(mounted, waitingPull(failed));
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(shownChecks(cardPull(mounted.view)), "failing");
  await answerHeld(release);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("once the hold's time limit passes with no answer, the card follows today's rules again, and the view asks to redraw by itself at that moment", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  let redraws = 0;
  mounted.cx.notify = () => redraws++;
  Date.now = () => NOW + EVERY + HOLD - 1;
  draw(mounted.view);
  assert.equal(sectionOf(CARD), WAITING);
  await mounted.tick();
  const early = redraws;
  Date.now = () => NOW + EVERY + HOLD;
  await mounted.tick();
  assert.ok(redraws > early);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.equal(shownChecks(cardPull(mounted.view)), "failing");
});

test("after a restart in the middle of a hold, the card stays held, a failed details query keeps the hold until its time limit, and a restart after the time limit shows today's rules", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const first = await heldApart(extra);
  await changedOnGitHub(first, waitingPull({ ...extra, updatedAt: touched() }));
  Date.now = () => NOW + EVERY + 1000;
  const restarted = await mount();
  draw(restarted.view);
  assert.deepEqual(cardNow(), first.before);
  const late = await mount();
  Date.now = () => NOW + EVERY + HOLD;
  draw(late.view);
  assert.equal(sectionOf(CARD), "section-idle");
  Date.now = () => NOW + EVERY + 1000;
  const real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => (asksDetails(command, args) ? (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }) : real(command, args, options));
  const failing = await mount();
  draw(failing.view);
  assert.equal(sectionOf(CARD), WAITING);
  const asked = lookups.length;
  for (let i = 0; i < 3; i++) await failing.tick();
  assert.ok(lookups.length > asked);
  draw(failing.view);
  assert.equal(sectionOf(CARD), WAITING);
  Date.now = () => NOW + EVERY + HOLD;
  await failing.tick();
  draw(failing.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("after a details answer that still does not match the branch read, the card follows today's rules at once", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  const { release } = await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  draw(mounted.view);
  assert.equal(sectionOf(CARD), WAITING);
  prs.feature = [waitingPull(extra)];
  await answerHeld(release);
  assert.equal(store.get(DETAILS)[SHOP_412].facts.updated, NOW - 3600000);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("during a hold the open sidebar, the hover overlay and the rail show what they showed before the change", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  const places = async () => {
    shownLayout = tree();
    draw(mounted.view);
    const list = cardNow();
    shownLayout = tree(RAIL);
    draw(mounted.view);
    const rail = { tiles: railTiles(), label: globalThis.labels.get("rail-pr-space:s2") };
    const peek = await mount("peek", { overlay: "o1" });
    draw(peek.view);
    return { list, rail, peek: cardNow() };
  };
  const before = await places();
  assert.equal(before.peek.section, WAITING);
  shownLayout = tree();
  await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  assert.deepEqual(await places(), before);
});

test("holding needs earlier facts, a branch read that saw the change within the time limit, and no answer yet for that head commit and last update", () => {
  const pr = { oid: "beef", updated: NOW + 1000, seen: NOW, reviewers: [] };
  const facts = { reviewers: [], updated: NOW - 1, oid: "c0ffee", quorum: true };
  assert.equal(holding(pr, facts, null, NOW), true);
  assert.equal(holding(pr, facts, { oid: "c0ffee", updated: NOW - 1 }, NOW), true);
  assert.equal(holding(pr, null, null, NOW), false, "no earlier facts");
  assert.equal(holding(pr, facts, { oid: "beef", updated: NOW + 1000 }, NOW), false, "answered for this version");
  assert.equal(holding(pr, facts, null, NOW + HOLD - 1), true);
  assert.equal(holding(pr, facts, null, NOW + HOLD), false, "time limit");
  assert.equal(holding(pr, facts, null, NOW - 1), false, "seen in the future");
  const { seen, ...unseen } = pr;
  assert.equal(holding(unseen, facts, null, NOW), false, "never seen change");
  assert.equal(holding({ ...pr, oid: "c0ffee", updated: NOW - 1 }, facts, null, NOW), false, "facts current");
});

test("a held new head commit never counts the earlier commit's approvals: the quorum reads as unknown, and an approved reviewer keeps the ring only while the branch read still lists them approved", () => {
  const facts = { reviewers: [{ name: "ada", state: "approved" }, { name: "bob", state: "approved" }, { name: "cy", state: "waiting" }], checks: "passing", updated: NOW - 1, oid: "c0ffee", quorum: true, wholeReviews: true, namedRequests: true };
  const pr = { oid: "beef", updated: NOW, decision: "APPROVED", checks: null, reviewers: [{ name: "ada", state: "approved" }, { name: "bob", state: "waiting" }] };
  const held = withFacts(pr, facts, true);
  assert.deepEqual(held.reviewers, [{ name: "ada", state: "approved" }, { name: "bob", state: "waiting" }, { name: "cy", state: "waiting" }]);
  assert.deepEqual([held.quorum, held.review, held.checks], [null, null, "passing"]);
  const same = withFacts({ ...pr, oid: "c0ffee" }, facts, true);
  assert.deepEqual([same.reviewers, same.quorum, same.review], [facts.reviewers, true, "approved"]);
  assert.equal(withFacts(pr, facts), pr);
});

test("a branch read stamps when it first saw each head commit and last update, keeps that time while they stay, and stamps none on its first read of a branch", async () => {
  prs.feature = [open(412)];
  const pulls = new Pulls();
  const head = { key: FEATURE_PR, machine: null, cwd: "/wt/shop/feature", branch: "feature" };
  await pulls.look(head);
  assert.equal(pulls.shown()[FEATURE_PR].seen, undefined);
  prs.feature = [open(412, { updatedAt: touched() })];
  Date.now = () => NOW + EVERY;
  await pulls.look(head);
  assert.equal(pulls.shown()[FEATURE_PR].seen, NOW + EVERY);
  Date.now = () => NOW + 2 * EVERY;
  await pulls.look(head);
  assert.equal(pulls.shown()[FEATURE_PR].seen, NOW + EVERY);
  const restarted = new Pulls(pulls.shown());
  prs.feature = [open(412, { headRefOid: "beef", updatedAt: touched(2) })];
  Date.now = () => NOW + 3 * EVERY;
  await restarted.look(head);
  assert.equal(restarted.shown()[FEATURE_PR].seen, NOW + 3 * EVERY);
  assert.equal(pullOf(restarted.shown(), SHOP, "feature").seen, NOW + 3 * EVERY);
});

const failDetails = (real = globalThis.host.exec) => (globalThis.host.exec = (command, args, options) => (asksDetails(command, args) ? (lookups.push([args, options]), { code: 1, stdout: "", stderr: "gh: timed out" }) : real(command, args, options)));
const linkedIssue = { linked: { nodes: [{ number: 99, url: "https://github.com/acme/shop/issues/99", state: "OPEN", stateReason: null, title: "Parser crash" }] } };
async function keptApart() {
  livePanes = livePanes.filter((p) => p.pane !== "p7");
  prs.feature = [waitingPull({ closingIssuesReferences: [issue(99)] })];
  threads.PR_412 = { ...detail([false], 3), ...linkedIssue };
  const mounted = await mount();
  await mounted.tick();
  Date.now = () => NOW + LATER;
  await mounted.tick();
  draw(mounted.view);
  return { ...mounted, saved: store.get(DETAILS)[SHOP_412], label: globalThis.labels.get(CARD) };
}

test("a failed details query keeps the saved details of a card that did not change, its issue state, threads and behind count included, so its label and section stay", async () => {
  const mounted = await keptApart();
  assert.equal(mounted.saved.linked.state, "open");
  failDetails();
  Date.now = () => NOW + LATER + EVERY;
  for (let i = 0; i < 3; i++) await mounted.tick();
  assert.equal(lookups.length, 2);
  assert.deepEqual(store.get(DETAILS)[SHOP_412], mounted.saved);
  draw(mounted.view);
  assert.equal(globalThis.labels.get(CARD), mounted.label);
});

test("an answer that brings no node keeps a card's saved details, changed or not, and a checked-out card that changed shows its branch read and not the saved facts", async () => {
  const mounted = await keptApart();
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (asksDetails(command, args) ? (lookups.push([args, options]), { code: 0, stdout: JSON.stringify({ data: { p0: null } }), stderr: "" }) : real(command, args, options));
  Date.now = () => NOW + LATER + EVERY;
  for (let i = 0; i < 3; i++) await mounted.tick();
  assert.deepEqual(store.get(DETAILS)[SHOP_412], mounted.saved);
  prs.feature = [waitingPull({ closingIssuesReferences: [issue(99)], updatedAt: touched() })];
  Date.now = () => NOW + LATER + 2 * EVERY;
  for (let i = 0; i < 3; i++) await mounted.tick();
  assert.deepEqual(store.get(DETAILS)[SHOP_412].facts, mounted.saved.facts);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("an answer that reports an error on one fact of an unchanged card leaves that fact unknown and keeps nothing saved in its place", async () => {
  const mounted = await keptApart();
  globalThis.host.exec = detailsWith((answer) => ({ code: 1, stdout: JSON.stringify({ ...answer, data: { p0: { ...answer.data.p0, reviewThreads: null } }, errors: [{ type: "FORBIDDEN", path: ["p0", "reviewThreads"] }] }), stderr: "gh: forbidden" }));
  Date.now = () => NOW + LATER + EVERY;
  for (let i = 0; i < 3; i++) await mounted.tick();
  const now = store.get(DETAILS)[SHOP_412];
  assert.equal(now.threads, null);
  assert.equal(now.behind, 3);
});

test("a restart starts from the saved details, so a failed first details query keeps them for a card that did not change", async () => {
  const first = await keptApart();
  failDetails();
  const asked = lookups.length;
  const again = await mount();
  for (let i = 0; i < 3; i++) await again.tick();
  assert.ok(lookups.length > asked);
  assert.deepEqual(store.get(DETAILS)[SHOP_412], first.saved);
  draw(again.view);
  assert.equal(globalThis.labels.get(CARD), first.label);
});

test("an approved card with a reviewer still asked keeps its section during a hold on a new head commit, and never reads as approved or ready to merge", async () => {
  const pull = (extra) => approvedOn({ reviewRequests: ADA, latestReviews: [review("bob", "APPROVED")], ...extra });
  const mounted = await heldApart({}, pull);
  assert.equal(cardPull(mounted.view).review, "approved");
  await changedOnGitHub(mounted, pull({ headRefOid: "beef", updatedAt: touched() }));
  draw(mounted.view);
  assert.equal(sectionOf(CARD), mounted.before.section);
  assert.notEqual(cardPull(mounted.view).review, "approved");
  assert.ok(!globalThis.labels.get(CARD).includes(REASON.ready));
});

for (const [why, data] of [["no usable facts", { p0: detail([], 0) }], ["no node", { p0: null }]]) test(`during a hold an answer with ${why} for the changed card ends the hold at once`, async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  const real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (asksDetails(command, args) ? { code: 0, stdout: JSON.stringify({ data }), stderr: "" } : real(command, args, options));
  const { release } = await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  draw(mounted.view);
  assert.equal(sectionOf(CARD), WAITING);
  await answerHeld(release);
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("the view asks for no redraw while no hold ends, and still asks once a hold ends after a data read between ticks", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  draw(mounted.view);
  let redraws = 0;
  mounted.cx.notify = () => redraws++;
  Date.now = () => NOW + EVERY + 1000;
  draw(mounted.view);
  await mounted.tick();
  await mounted.tick();
  assert.equal(redraws, 0);
  Date.now = () => NOW + EVERY + HOLD;
  mounted.view.data();
  await mounted.tick();
  assert.equal(redraws, 1);
});

test("the view asks for no redraw at the end of a hold while the window is hidden", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const back = await heldApart(extra);
  await changedOnGitHub(back, waitingPull({ ...extra, updatedAt: touched() }));
  Date.now = () => NOW + EVERY + 1000;
  draw(back.view);
  shownWindow = { ...shownWindow, visible: false };
  let hidden = 0;
  back.cx.notify = () => hidden++;
  Date.now = () => NOW + EVERY + HOLD;
  await back.tick();
  await back.tick();
  assert.equal(hidden, 0);
});

test("a clock moved back before the change ends the hold in a mounted view, and at the hold's end the overlay and the rail follow today's rules like the list", async () => {
  const extra = HELD_CHECKS["an optional failure"];
  const mounted = await heldApart(extra);
  await changedOnGitHub(mounted, waitingPull({ ...extra, updatedAt: touched() }));
  Date.now = () => NOW + EVERY - 1;
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
  Date.now = () => NOW + EVERY + 1000;
  draw(mounted.view);
  assert.equal(sectionOf(CARD), WAITING);
  const rail = () => {
    shownLayout = tree(RAIL);
    draw(mounted.view);
    return globalThis.labels.get("rail-pr-space:s2");
  };
  const heldRail = rail();
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  assert.equal(sectionOf(CARD), WAITING);
  Date.now = () => NOW + EVERY + HOLD;
  assert.notEqual(rail(), heldRail);
  draw(peek.view);
  assert.equal(sectionOf(CARD), "section-idle");
  shownLayout = tree();
  draw(mounted.view);
  assert.equal(sectionOf(CARD), "section-idle");
});

test("a restart in the middle of a hold keeps when the change was first seen, also while the mergeable state is unknown", async () => {
  prs.feature = [open(412)];
  const pulls = new Pulls();
  const head = { key: FEATURE_PR, machine: null, cwd: "/wt/shop/feature", branch: "feature" };
  await pulls.look(head);
  prs.feature = [open(412, { headRefOid: "beef", updatedAt: touched(), mergeable: "UNKNOWN" })];
  Date.now = () => NOW + EVERY;
  await pulls.look(head);
  assert.deepEqual([pulls.shown()[FEATURE_PR].seen, pulls.shown()[FEATURE_PR].heldConflicts], [NOW + EVERY, false]);
  const restarted = new Pulls(pulls.shown());
  Date.now = () => NOW + EVERY + SOON;
  await restarted.look(head);
  assert.deepEqual([restarted.shown()[FEATURE_PR].seen, restarted.shown()[FEATURE_PR].heldConflicts], [NOW + EVERY, false]);
});

const OLD_TREE = "/Users/m/wt/web/fix-parser-old";
const branchCards = (id) => globalThis.ids.filter((x) => x === id).length;
const railOf = (id) => `rail-pr-${id.slice(5)}`;
async function withLocal(state, prs_ = [fixParser()], remote = WEB_REMOTE) {
  const git = gitDouble({ locals: {}, ...state });
  const mounted = await withClone(prs_, remote);
  await mounted.tick();
  draw(mounted.view);
  return { git, ...mounted };
}

test("the branch read lists the local branches, what each tracks and the remotes, and tells a branch that tracks nothing from one that tracks a remote's branch and one whose tracking git holds twice", () => {
  const remote = "origin\tgit@github.com:Acme/Web.git (fetch)\norigin\tgit@github.com:Acme/Web.git (push)\nfork\tgit@github.com:octo/web.git (fetch)\n";
  const config = linksText({ ...TRACK("fix/parser", "fork"), "branch.twice.remote": "origin", "branch.twice.merge": "refs/heads/a" }) + linksText({ "branch.twice.merge": "refs/heads/b", ...TRACK("gone", "fork") });
  assert.deepEqual(readBranches("refs/heads/main\nrefs/heads/fix/parser\nrefs/heads/twice\n", config, remote), {
    remotes: ["acme/web", "octo/web"],
    branches: [["main"], ["fix/parser", "octo/web", "fix/parser"], ["twice", null, null]],
  });
  assert.deepEqual(readBranches("", "", ""), { remotes: [], branches: [] });
});

test("a saved branch read that is not an object, a clone that is not an absolute path, and a read of the wrong shape are left out", () => {
  for (const bad of [null, undefined, [], "x", 3]) assert.deepEqual(localBranches(bad), new Map());
  const good = { remotes: ["acme/web"], branches: [["main"], ["fix", "acme/web", "fix"], ["odd", null, null]] };
  const held = localBranches({ "/h/web": good, "h/rel": good, "/h/a": { remotes: "acme/web", branches: [] }, "/h/b": { remotes: [], branches: [[""]] }, "/h/c": { remotes: [], branches: [["x", "y"]] }, "/h/d": { remotes: [], branches: [["x", 1, null]] }, "/h/e": null, "/h/f": { remotes: [1], branches: [] } });
  assert.deepEqual([...held.keys()], ["/h/web"]);
  assert.deepEqual([...held.get("/h/web").names], ["main", "fix", "odd"]);
  assert.deepEqual([...held.get("/h/web").free], ["main"]);
});

test("a pull request is held on this computer when a clone that was read has its branch: the repo's own by name beside a remote for the repo, a fork's by the rules of a fork's checkout, and never through a clone not read yet or a name a fork's branch only shares", () => {
  const held = localBranches({
    "/h/web": { remotes: ["acme/web"], branches: [["fix/parser"], ["mine", "octo/web", "fork-fix"], ["named", "acme/web", "fix/other"]] },
    "/h/both": { remotes: ["acme/web", "octo/web"], branches: [["fork-fix"]] },
    "/h/origin": { remotes: ["acme/web", "octo/web"], branches: [["fork-fix", "acme/web", "fork-fix"]] },
    "/h/blog": { remotes: ["acme/blog"], branches: [["fix/parser"]] },
  });
  const at = (...paths) => paths.map((path) => ({ path: `${path}/src`, common: path, name: "web" }));
  const own = { branch: "fix/parser", fork: false };
  assert.equal(branchHere(own, "Acme/Web", at("/h/web"), held), true);
  assert.equal(branchHere(own, "acme/web", at("/h/unread", "/h/web"), held), true);
  assert.equal(branchHere(own, "acme/web", at("/h/blog"), held), false);
  assert.equal(branchHere(own, "acme/web", at("/h/unread"), held), false);
  assert.equal(branchHere(own, "acme/web", [], held), false);
  assert.equal(branchHere({ ...own, branch: "gone" }, "acme/web", at("/h/web"), held), false);
  assert.equal(branchHere({ ...own, branch: null }, "acme/web", at("/h/web"), held), false);
  const fork = (branch, head = "octo/Web") => ({ branch, fork: true, head });
  assert.equal(branchHere(fork("fork-fix"), "acme/web", at("/h/web"), held), true);
  assert.equal(branchHere(fork("fork-fix"), "acme/web", at("/h/both"), held), true);
  assert.equal(branchHere(fork("fork-fix"), "acme/web", at("/h/origin"), held), false);
  assert.equal(branchHere(fork("fix/parser"), "acme/web", at("/h/web"), held), false);
  assert.equal(branchHere(fork("fork-fix", "sam/web"), "acme/web", at("/h/web", "/h/both"), held), false);
  assert.equal(branchHere(fork("fork-fix", null), "acme/web", at("/h/both"), held), false);
});

test("a pull request whose branch is a local branch with no checkout, in a clone with no pane, leaves On GitHub only for Idle once git lists the branch, in the list, the rail, the hover overlay and the counts, and a click still opens it in a worktree", async () => {
  const git = gitDouble({ locals: { "fix/parser": LOCAL } });
  const list = await withClone();
  assert.equal(sectionOf(away(7)), "away");
  assert.deepEqual(git.reads, []);
  const chips = FILTERS.map((name) => globalThis.labels.get(`filter-${name}`));
  await list.tick();
  draw(list.view);
  assert.equal(sectionOf(away(7)), "section-idle");
  assert.equal(headingCount("section-idle"), "1");
  assert.ok(!globalThis.ids.includes("away"));
  assert.ok(promisesWorktree(away(7)));
  assert.equal(branchCards(away(7)), 1);
  assert.deepEqual(FILTERS.map((name) => globalThis.labels.get(`filter-${name}`)), chips);
  shownLayout = tree(RAIL);
  draw(list.view);
  assert.deepEqual(railTiles().filter((id) => id.startsWith("rail-pr-[")), [railOf(away(7))]);
  assert.ok(!railTiles().includes("rail-away-gap"));
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  assert.equal(sectionOf(away(7)), "section-idle");
  assert.ok(!globalThis.ids.includes("away"));
  shownProps = { part: "list" };
  shownLayout = tree();
  draw(list.view);
  click(away(7));
  await settle();
  assert.ok(git.verbs().includes("worktree add") && !git.verbs().includes("branch"));
  assert.deepEqual(commands, [["space.new", { folder: NEW_TREE, machine: "" }]]);
});

test("a pull request checked out in a worktree of a clone with no pane shows once under Idle, and a click opens that worktree and makes nothing", async () => {
  const { git, view } = await withLocal({ trees: { [WEB]: [[WEB, "main"], [OLD_TREE, "fix/parser"]] }, locals: { "fix/parser": LOCAL } });
  assert.equal(sectionOf(away(7)), "section-idle");
  assert.equal(branchCards(away(7)), 1);
  draw(view);
  click(away(7));
  await settle();
  assert.deepEqual(git.verbs(), ["check-ref-format", "worktree list"]);
  assert.deepEqual(commands, [["space.new", { folder: OLD_TREE, machine: "" }]]);
});

test("a pull request with no local branch, and a fork's whose name only a local branch shares, stay on GitHub only, while a fork's branch that tracks the fork or beside a remote for it moves to Idle", async () => {
  await withLocal({ locals: { main: LOCAL } });
  assert.equal(sectionOf(away(7)), "away");
  await withLocal({ locals: { "fix/parser": LOCAL } }, [forkPull()]);
  assert.equal(sectionOf(away(7)), "away");
  await withLocal({ locals: { "fix/parser": LOCAL }, config: TRACK("fix/parser", "origin") }, [forkPull()], FORK_REMOTE);
  assert.equal(sectionOf(away(7)), "away");
  await withLocal({ locals: { "fix/parser": LOCAL }, remotes: { [WEB]: FORK_REMOTE } }, [forkPull()], FORK_REMOTE);
  assert.equal(sectionOf(away(7)), "section-idle");
  await withLocal({ locals: { "octo/fix/parser": LOCAL }, config: TRACK("octo/fix/parser") }, [forkPull()]);
  assert.equal(sectionOf(away(7)), "section-idle");
});

test("a pull request with a local branch goes where a checked-out one with no pane goes: Handed off when Mike handed it off, Waiting on others when it only waits for others", async () => {
  waitingFixture();
  const git = gitDouble({ locals: { feature: LOCAL } });
  cloneList = scanned([WEB, `${WEB}/.git`, WEB_REMOTE]);
  const { view } = await waitingMounted();
  draw(view);
  assert.equal(sectionOf(away(7)), HANDOFF);
  assert.equal(sectionOf(away(8)), WAITING);
  assert.ok(!globalThis.ids.includes("away"));
  assert.ok(git.reads.length > 0);
});

test("a branch made or deleted later moves its card at the next read, a minute after the last, while a failed read and a read still running move no card, and a restart keeps the card where the last read put it", async () => {
  const { git, view, tick } = await withLocal({});
  const reads = () => git.reads.filter(([, args]) => args[0] === "for-each-ref").length;
  assert.equal(sectionOf(away(7)), "away");
  assert.equal(reads(), 1);
  git.state.locals["fix/parser"] = LOCAL;
  Date.now = () => NOW + RETRY - 1;
  await tick();
  draw(view);
  assert.equal(reads(), 1);
  assert.equal(sectionOf(away(7)), "away");
  Date.now = () => NOW + RETRY;
  await tick();
  draw(view);
  assert.equal(reads(), 2);
  assert.equal(sectionOf(away(7)), "section-idle");
  delete git.state.locals["fix/parser"];
  git.state.fail = (_command, args) => args[0] === "for-each-ref" ? "fatal: unable to read refs" : null;
  Date.now = () => NOW + 2 * RETRY;
  await tick();
  draw(view);
  assert.equal(reads(), 3);
  assert.equal(sectionOf(away(7)), "section-idle");
  git.state.fail = null;
  git.state.hold = (_command, args) => args[0] === "for-each-ref";
  Date.now = () => NOW + 3 * RETRY;
  await tick();
  draw(view);
  assert.equal(reads(), 4);
  assert.equal(sectionOf(away(7)), "section-idle");
  Date.now = () => NOW + 4 * RETRY;
  await tick();
  assert.equal(reads(), 4);
  git.state.hold = null;
  git.state.release();
  await settle();
  draw(view);
  assert.equal(sectionOf(away(7)), "away");
  git.state.locals["fix/parser"] = LOCAL;
  Date.now = () => NOW + 5 * RETRY;
  await tick();
  draw(view);
  assert.equal(reads(), 5);
  assert.equal(sectionOf(away(7)), "section-idle");
  git.state.hold = () => true;
  const restarted = await mount();
  draw(restarted.view);
  assert.equal(sectionOf(away(7)), "section-idle");
});

test("git is read only in the clones of pull requests on GitHub only, on this computer, with the branch read's time limit, three read-only commands per clone, and a saved read of a clone no scan lists any more is dropped", async () => {
  const BLOG = "/Users/m/Developer/blog", BLOG_REMOTE = "origin\tgit@github.com:Acme/Blog.git (fetch)\n";
  store.set(BRANCHES, { "/Users/m/gone": { remotes: ["acme/web"], branches: [["fix/parser"]] } });
  gitDouble({ locals: { "fix/parser": LOCAL }, trees: { [WEB]: [[WEB, "main"]], [BLOG]: [[BLOG, "main"]] }, remotes: { [WEB]: WEB_REMOTE, [BLOG]: BLOG_REMOTE } });
  const seen = [], real = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (options?.timeout === READ) seen.push([command, args.join(" "), options.cwd, options.on]);
    return real(command, args, options);
  };
  const list = await withClone([fixParser()], WEB_REMOTE, scanned([WEB, `${WEB}/.git`, WEB_REMOTE], [BLOG, `${BLOG}/.git`, BLOG_REMOTE]));
  await list.tick();
  assert.deepEqual(seen, [
    ["git", "for-each-ref --format=%(refname) refs/heads/", WEB, null],
    ["git", `config -z --get-regexp ${LINKS}`, WEB, null],
    ["git", "remote -v", WEB, null],
  ]);
  assert.deepEqual(Object.keys(store.get(BRANCHES)), [`${WEB}/.git`]);
  assert.deepEqual(store.get(BRANCHES)[`${WEB}/.git`], { remotes: ["acme/web"], branches: [["fix/parser"]] });
  seen.length = 0;
  const top = await mount("top");
  await top.tick();
  assert.deepEqual(seen, []);
});

test("a pull request whose branch is a local branch with no checkout, in a repo with an open pane, leaves On GitHub only for Idle once git lists the branch there", async () => {
  withFix();
  delete repos["/wt/shop/fix"];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  const shop = `card-${JSON.stringify(["https://github.com/acme/shop/pull/31"])}`;
  assert.equal(sectionOf(shop), "away");
  repos["/r/shop"].branches = ["main", "feature", "fix"];
  await tick();
  draw(view);
  assert.equal(sectionOf(shop), "section-idle");
  assert.ok(promisesWorktree(shop));
});

const REVIEW = "section-review";
const reviewFixture = () => {
  livePanes = livePanes.map((p) => (["p3", "p7"].includes(p.pane) ? { ...p, status: "idle" } : p));
  alone("p3", "s4");
  prs.feature = [open(412, { author: { login: "sam" } })];
  found.review = [node(412), asked(31)];
  found.mine = [mine(8)];
};
const reviewMounted = async (part = "list", extra = {}) => {
  const mounted = await mount(part, extra);
  await mounted.tick();
  draw(mounted.view);
  return mounted;
};
const headingsShown = () => [...new Set(globalThis.ids.filter((id) => /^(section-[a-z]+|away|others)$/.test(id ?? "")))];
const reviewPlaces = (pr, data) => {
  const { sections, away: rest } = arrange(data, "all");
  return [...sections.flatMap((s) => s.cards.map((c) => [s.status, c])), ...rest.map((c) => ["away", c])]
    .filter(([, c]) => [c.pr, ...(c.extra ?? [])].some((p) => p?.url === pr.url)).map(([status]) => status);
};

test("a review request with no busy agent sits under To review once, with a pane, with only a worktree of an open repo, with only a local branch and with nothing on this computer", () => {
  const pr = othersPull({}, 2, "b"), away = { review: [pr], total: { review: 1 } };
  assert.deepEqual(reviewPlaces(pr, oneSpace(idleOn("b"), { b: pr }, away)), ["review"]);
  const tree = gather({
    panes: idleOn("a"), spaces: [{ id: "sA", name: "a", tabs: [{ id: "tA" }] }], agents: [],
    checkoutOf: (p) => ({ repo: "R", name: "shop", id: p.cwd, main: false, branch: p.branch, remotes: [] }),
    pullOf: (_r, branch) => (branch === "b" ? pr : null), treesOf: () => [{ id: "/wt/b", branch: "b", main: false, machine: null, path: "/wt/b" }],
    away: { me: "mike", mine: [], ...away },
  });
  assert.ok(tree.feed.some((card) => card.place?.folder === "/wt/b" && card.pr === pr));
  assert.deepEqual(reviewPlaces(pr, tree), ["review"]);
  for (const local of [true, false, undefined]) {
    const github = gather({ panes: [], spaces: [], agents: [], away: { me: "mike", mine: [], ...away } });
    github.feed.forEach((card) => { card.local = local; });
    assert.deepEqual(reviewPlaces(pr, github), ["review"], String(local));
  }
  const own = pullAt(3, "c"), mineOnly = gather({ panes: [], spaces: [], agents: [], away: { me: "mike", mine: [own], review: [], total: {} } });
  assert.deepEqual(reviewPlaces(own, mineOnly), ["away"]);
});

test("a review request whose agent needs Mike, works or is done stays in that status section, and a card leaves To review for the section the present rules give it once the search no longer asks Mike", () => {
  const pr = othersPull(), asked = { review: [pr], total: { review: 1 } };
  assert.equal(placeOne(pr, asked), "review");
  for (const status of ["blocked", "done", "working"]) assert.equal(placeOne(pr, asked, idleOn("a").map((p) => ({ ...p, status }))), status, status);
  assert.equal(placeOne(pr), "waiting");
  const assigned = othersPull({ assignees: ["mike"] });
  assert.equal(placeOne(assigned, { review: [assigned], total: { review: 1 } }), "review");
  assert.equal(placeOne(assigned), "idle");
});

test("a card that holds one of Mike's own pull requests beside a review request sits where the rules before To review put it", () => {
  const panes = idleOn("a", "b"), asking = othersPull({}, 2, "b"), away = { review: [asking], total: { review: 1 } };
  const place = (a, at = panes) => placedIn(oneSpace(at, { a, b: asking }, away).feed);
  assert.equal(place(pullAt(1, "a")), "idle");
  assert.equal(place(waitingOn()), "idle");
  assert.equal(place(pullAt(1, "a", { assignees: ["sam"] })), "idle");
  for (const status of ["blocked", "done", "working"]) assert.equal(place(pullAt(1, "a"), panes.map((p) => ({ ...p, status }))), status, status);
  const mixed = oneSpace(panes, { a: pullAt(1, "a"), b: asking }, away).feed[0];
  assert.deepEqual([...mixed.kinds].sort(), ["mine", "review"]);
});

test("To review sits right after Idle while Waiting on others holds no card, and directly above Handed off, with its count and spoken label, in the list, the hover overlay and the rail, and holds a review request with a pane and one on GitHub only once each", async () => {
  reviewFixture();
  found.mine = [...found.mine, mine(9, { assignees: who("sam") })];
  const { view } = await reviewMounted();
  const placed = () => {
    for (const id of [CARD, away(31)]) {
      assert.equal(sectionOf(id), REVIEW, id);
      assert.equal(globalThis.ids.filter((x) => x === id).length, 1, id);
    }
    assert.equal(sectionOf(AGENT("p3")), "section-idle");
    assert.equal(sectionOf(away(8)), "away");
    const headings = headingsShown();
    assert.deepEqual(headings.slice(headings.indexOf(REVIEW) - 1, headings.indexOf(REVIEW) + 2), ["section-idle", REVIEW, HANDOFF]);
    assert.equal(sectionOf(away(9)), HANDOFF);
    assert.equal(headingCount(REVIEW), "2");
    assert.ok(globalThis.labels.get(REVIEW).startsWith(`${HEADING.review}, 2`));
    assert.ok(globalThis.logs.get(REVIEW).some(([k, v]) => k === "role" && v === "button"));
    assert.ok(globalThis.logs.has(`${away(31)}-away`) && !globalThis.logs.has(`${CARD}-away`));
    assert.ok(globalThis.labels.get(away(31)).startsWith(REASON.asked) && globalThis.labels.get(CARD).startsWith(REASON.asked));
  };
  placed();
  shownLayout = tree(RAIL);
  draw(view);
  const tiles = railTiles();
  assert.deepEqual(tiles.slice(0, 2), [RAIL_AGENT("p1"), RAIL_AGENT("p3")]);
  assert.deepEqual(new Set(tiles.slice(2, 4)), new Set(["rail-pr-space:s2", `rail-pr-${away(31).slice(5)}`]));
  assert.deepEqual(tiles.slice(4), [`rail-pr-${away(9).slice(5)}`, "rail-away-gap", `rail-pr-${away(8).slice(5)}`]);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  placed();
});

test("To review sits directly below Waiting on others and directly above Handed off in the list, the hover overlay and the rail, and Down walks it in that order", async () => {
  waitingFixture();
  found.review = [asked(31, { author: { login: "sam" } })];
  const { view, focus } = await waitingMounted();
  const placed = () => {
    assert.equal(sectionOf(CARD), WAITING);
    assert.equal(sectionOf(away(31)), REVIEW);
    assert.equal(sectionOf(away(7)), HANDOFF);
    const headings = headingsShown();
    assert.deepEqual(headings.slice(headings.indexOf(WAITING), headings.indexOf(WAITING) + 3), [WAITING, REVIEW, HANDOFF]);
  };
  placed();
  focus.focus();
  draw(view);
  const walked = [];
  for (let i = 0; i < 30 && !globalThis.tracked.includes("away"); i++) {
    press(view, "down");
    walked.push(globalThis.tracked[0]);
  }
  const stops = [WAITING, CARD, REVIEW, away(31), HANDOFF, away(7)].map((id) => walked.indexOf(id));
  assert.ok(stops.every((at, i) => at >= 0 && (i === 0 || at > stops[i - 1])), JSON.stringify(walked));
  shownLayout = tree(RAIL);
  draw(view);
  assert.deepEqual(railTiles(), [RAIL_AGENT("p1"), RAIL_AGENT("p3"), "rail-pr-space:s2", `rail-pr-${away(31).slice(5)}`, `rail-pr-${away(7).slice(5)}`, "rail-away-gap", `rail-pr-${away(8).slice(5)}`]);
  const peek = await mount("peek", { overlay: "o1" });
  draw(peek.view);
  placed();
});

test("the sections run Needs you, Done, Working, Idle, Waiting on others, To review and Handed off, and To review keeps its place among them when Waiting on others, Handed off or both hold no card", () => {
  const card = (n, extra = {}) => ({ key: `k${n}`, url: urlOf(n), pr: { number: n }, kinds: ["mine"], handed: false, local: true, status: "idle", rows: [], reason: "review", repos: [], ...extra });
  const every = { blocked: card(1, { status: "blocked" }), done: card(2, { status: "done" }), working: card(3, { status: "working" }), idle: card(4), waiting: card(5, { waiting: true }), review: card(6, { kinds: ["review"] }), handoff: card(7, { handed: true }) };
  const shown = (...empty) => arrange({ feed: Object.entries(every).filter(([s]) => !empty.includes(s)).map(([, c]) => c), agents: [] }, "all").sections.map((s) => s.status);
  assert.deepEqual(shown(), ["blocked", "done", "working", "idle", "waiting", "review", "handoff"]);
  assert.deepEqual(shown("waiting"), ["blocked", "done", "working", "idle", "review", "handoff"]);
  assert.deepEqual(shown("handoff"), ["blocked", "done", "working", "idle", "waiting", "review"]);
  assert.deepEqual(shown("waiting", "handoff"), ["blocked", "done", "working", "idle", "review"]);
  assert.deepEqual(shown("idle", "waiting", "handoff"), ["blocked", "done", "working", "review"]);
});

test("To review shows only while it holds a card, and a failed search keeps its cards until a good search no longer asks Mike, when the card with a pane moves to Idle", async () => {
  reviewFixture();
  found.review = [node(412)];
  const { view, tick } = await reviewMounted();
  assert.equal(sectionOf(CARD), REVIEW);
  const recover = failSearch(searchFailures[0][1]);
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.equal(sectionOf(CARD), REVIEW);
  recover();
  found.review = [];
  Date.now = () => NOW + EVERY + SOON;
  await tick();
  draw(view);
  assert.equal(sectionOf(CARD), "section-idle");
  assert.ok(!globalThis.ids.includes(REVIEW));
});

test("To review folds by click and keeps its fold across a restart, folds saved before it existed stay as they were, it is one keyboard stop, and folding it moves its agents to the end of the published agent order", async () => {
  reviewFixture();
  store.set("glass-sidebar.folded", ["idle", "away"]);
  const { view, focus } = await reviewMounted();
  assert.ok(globalThis.ids.includes(CARD) && globalThis.ids.includes(away(31)));
  assert.ok(!globalThis.ids.includes(AGENT("p3")) && !globalThis.ids.includes(away(8)));
  store.set("glass-sidebar.folded", []);
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
  focus.focus();
  draw(view);
  const walked = [];
  for (let i = 0; i < 30 && !globalThis.tracked.includes("away"); i++) {
    press(view, "down");
    walked.push(globalThis.tracked[0]);
  }
  assert.equal(walked.filter((id) => id === REVIEW).length, 1);
  assert.ok(walked.indexOf("section-idle") < walked.indexOf(REVIEW));
  assert.ok(walked.indexOf(REVIEW) < walked.indexOf(CARD) && walked.indexOf(REVIEW) < walked.indexOf(away(31)));
  store.set("glass-sidebar.folded", ["idle"]);
  draw(view);
  assert.deepEqual(order.at(-1), ["a-p1", "a-p5", "a-p7", "a-p3"]);
  click(REVIEW);
  draw(view);
  assert.deepEqual(new Set(store.get("glass-sidebar.folded")), new Set(["idle", "review"]));
  assert.ok(!globalThis.ids.includes(CARD) && !globalThis.ids.includes(away(31)));
  assert.deepEqual(order.at(-1), ["a-p1", "a-p3", "a-p5", "a-p7"]);
  const again = await mount();
  draw(again.view);
  assert.ok(globalThis.ids.includes(REVIEW) && !globalThis.ids.includes(CARD));
  assert.equal(headingCount(REVIEW), "2");
  click(REVIEW);
  draw(again.view);
  assert.deepEqual(store.get("glass-sidebar.folded"), ["idle"]);
  assert.ok(globalThis.ids.includes(CARD) && globalThis.ids.includes(away(31)));
});

test("the filter chips and the project filter show To review's cards as they show every section's, and To review's heading counts only what they let through", async () => {
  reviewFixture();
  const { view } = await reviewMounted();
  click("filter-mine");
  draw(view);
  assert.ok(!globalThis.ids.includes(REVIEW) && !globalThis.ids.includes(CARD) && !globalThis.ids.includes(away(31)));
  assert.ok(globalThis.ids.includes(AGENT("p3")) && globalThis.ids.includes(away(8)));
  click("filter-review");
  draw(view);
  assert.equal(sectionOf(CARD), REVIEW);
  assert.equal(sectionOf(away(31)), REVIEW);
  assert.ok(!globalThis.ids.includes(AGENT("p3")) && !globalThis.ids.includes(away(8)));
  click("filter-all");
  store.set("glass-sidebar.project", "web");
  draw(view);
  assert.equal(sectionOf(away(31)), REVIEW);
  assert.ok(!globalThis.ids.includes(CARD));
  assert.equal(headingCount(REVIEW), "1");
  store.set("glass-sidebar.project", "nothing-here");
  draw(view);
  assert.ok(!globalThis.ids.includes(REVIEW));
});

test("the line that loads more review requests stays reachable when every loaded request sits under To review and On GitHub only is empty", async () => {
  globalThis.viewport = TALL;
  reviewFixture();
  found.mine = [];
  found.total = { review: 9 };
  await reviewMounted();
  assert.ok(!globalThis.ids.includes("away"));
  assert.equal(sectionOf(away(31)), REVIEW);
  assert.ok(globalThis.ids.includes("feed-more-review"));
  assert.match(textsIn(globalThis.logs.get("feed-more-review")).join(" "), /\b9\b/);
  click("feed-more-review");
  assert.deepEqual(store.get(MORE), { review: "loading" });
});

test("a review request whose branch is a local branch, or is checked out in a worktree, of a clone with no pane shows once under To review", async () => {
  found.review = [asked(7, { headRefName: "fix/parser" })];
  await withLocal({ locals: { "fix/parser": LOCAL } }, []);
  assert.equal(sectionOf(away(7)), REVIEW);
  assert.equal(branchCards(away(7)), 1);
  assert.ok(!globalThis.ids.includes("away") && !globalThis.ids.includes("section-idle"));
  await withLocal({ trees: { [WEB]: [[WEB, "main"], [OLD_TREE, "fix/parser"]] }, locals: { "fix/parser": LOCAL } }, []);
  assert.equal(sectionOf(away(7)), REVIEW);
  assert.equal(branchCards(away(7)), 1);
});

test("the line that loads more review requests is the last row of To review and folds with it only, and while To review holds no card it stays reachable whatever the fold of On GitHub only", async () => {
  globalThis.viewport = TALL;
  reviewFixture();
  const shop8 = `card-${JSON.stringify(["https://github.com/acme/shop/pull/8"])}`;
  found.mine = [mine(8, { url: "https://github.com/acme/shop/pull/8" })];
  found.total = { review: 25 };
  const { view } = await reviewMounted();
  const at = (id) => globalThis.ids.indexOf(id);
  assert.equal(sectionOf("feed-more-review"), REVIEW);
  assert.ok(at("feed-more-review") > at(CARD) && at("feed-more-review") > at(away(31)) && at("section-idle") < at(REVIEW) && at("feed-more-review") < at("away"));
  click("away");
  draw(view);
  assert.equal(sectionOf("feed-more-review"), REVIEW);
  assert.ok(!globalThis.ids.includes(shop8));
  click(REVIEW);
  draw(view);
  assert.ok(!globalThis.ids.includes("feed-more-review"));
  click(REVIEW);
  draw(view);
  assert.ok(globalThis.ids.includes("feed-more-review"));
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "blocked" } : p));
  store.set(PROJECT, "shop");
  draw(view);
  assert.equal(sectionOf(CARD), "section-blocked");
  assert.ok(!globalThis.ids.includes(REVIEW) && globalThis.ids.includes("away") && !globalThis.ids.includes(shop8));
  assert.deepEqual(store.get("glass-sidebar.folded"), ["away"]);
  assert.ok(globalThis.ids.includes("feed-more-review") && before("away", "feed-more-review"));
  click("feed-more-review");
  assert.deepEqual(store.get(MORE), { review: "loading" });
});

const SHOP_31 = `card-${JSON.stringify(["https://github.com/acme/shop/pull/31"])}`;
const sharedClone = () => {
  withFix();
  delete repos["/wt/shop/fix"];
  for (const top of ["/r/shop", "/wt/shop/feature"]) repos[top].branches = ["main", "feature", "fix"];
};
const branchReads = () => {
  const real = globalThis.host.exec, s = { mode: null, held: [], seen: [] };
  globalThis.host.exec = async (command, args, options) => {
    if (args?.[0] !== "for-each-ref" || options?.timeout !== READ) return real(command, args, options);
    s.seen.push(options.cwd);
    if (s.mode === "hold") return new Promise((resolve) => s.held.push(() => resolve(real(command, args, options))));
    if (s.mode === "fail") return { code: 128, stdout: "", stderr: "fatal: unable to read refs" };
    return real(command, args, options);
  };
  return s;
};

test("a card stays local when the pane of the path its clone was read through closes and another worktree of the same clone has a pane, while the next read through the other path is held or fails", async () => {
  sharedClone();
  const reads = branchReads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  assert.deepEqual(reads.seen, ["/r/shop"]);
  livePanes = livePanes.filter((p) => p.cwd !== "/r/shop");
  draw(view);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  reads.mode = "hold";
  Date.now = () => NOW + RETRY;
  await tick();
  draw(view);
  assert.deepEqual(reads.seen, ["/r/shop", "/wt/shop/feature"]);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  reads.mode = "fail";
  reads.held.splice(0).forEach((release) => release());
  await settle();
  Date.now = () => NOW + 2 * RETRY;
  await tick();
  draw(view);
  assert.equal(reads.seen.length, 3);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  assert.deepEqual(Object.keys(store.get(BRANCHES)), ["/r/shop/.git"]);
});

test("a card stays local when the scan later lists the main checkout of a clone first read through a worktree with a pane, while the next read through the main checkout is held", async () => {
  sharedClone();
  livePanes = livePanes.filter((p) => p.cwd !== "/r/shop");
  const reads = branchReads();
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  assert.deepEqual(reads.seen, ["/wt/shop/feature"]);
  save(CLONES, [{ path: "/r/shop", common: "/r/shop/.git", name: "shop", remotes: [{ name: "origin", repo: "acme/shop" }] }]);
  draw(view);
  assert.equal(sectionOf(SHOP_31), "section-idle");
  reads.mode = "hold";
  Date.now = () => NOW + RETRY;
  await tick();
  draw(view);
  assert.deepEqual(reads.seen, ["/wt/shop/feature", "/r/shop"]);
  assert.equal(sectionOf(SHOP_31), "section-idle");
});

test("only a card whose section can turn on a local branch makes its clone's branches read, and a card that starts to depend on it is read at once", () => {
  const card = (extra) => ({ url: urlOf(7), pr: { number: 7 }, kinds: ["mine"], handed: false, status: "idle", rows: [], reason: "review", repos: [], ...extra });
  const placed = (c, local) => { const { sections, away: rest } = arrange({ feed: [{ ...c, local }], agents: [] }, "all"); return rest.length ? "away" : sections[0].status; };
  for (const extra of [{}, { kinds: ["review"] }, { handed: true }, { url: undefined }, { kinds: ["mine", "review"] }]) {
    const c = card(extra);
    assert.equal(placed(c, true) !== placed(c, false), hangsOnBranch(c), JSON.stringify(extra));
  }
  assert.equal(hangsOnBranch(card({ kinds: ["review"] })), false);
  assert.equal(hangsOnBranch(card({ handed: true })), false);
  assert.equal(hangsOnBranch(card({})), true);
});

test("review requests and handed off pull requests start no branch read, Mike's own pull request on GitHub only does, and one that turns into his own is read at the next draw", async () => {
  const git = gitDouble({ locals: { "fix/parser": LOCAL } });
  const branchCalls = () => git.reads.filter(([, args]) => args[0] === "for-each-ref").length;
  found.review = [asked(7, { headRefName: "fix/parser" })];
  const { view, tick } = await withClone([fixParser({ number: 9, url: urlOf(9), assignees: who("sam") })]);
  await tick();
  draw(view);
  assert.equal(sectionOf(away(7)), REVIEW);
  assert.equal(sectionOf(away(9)), HANDOFF);
  assert.equal(branchCalls(), 0);
  found.review = [];
  found.mine = [fixParser({ number: 9, url: urlOf(9), assignees: who("sam") }), fixParser()];
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  draw(view);
  assert.equal(branchCalls(), 1);
  assert.equal(sectionOf(away(7)), "section-idle");
});

const BRANCH_REMOTES = "origin\tgit@github.com:acme/web.git (fetch)\nfork\tgit@github.com:octo/web.git (fetch)\nsam\tgit@github.com:sam/web.git (fetch)\n";
const branchGit = (answers) => {
  globalThis.host.exec = async (command, args, options) => {
    const answer = answers[options.cwd]?.[args[0]];
    if (typeof answer === "function") return answer();
    return answer ?? { code: 0, stdout: "", stderr: "" };
  };
};
const good = (stdout) => ({ code: 0, stdout, stderr: "" });
const FORK_PR = { branch: "fix/parser", fork: true, head: "octo/web" };
const WEB_HOME = [{ path: "/h/web", common: "/h/web/.git", name: "web" }];
const heldHere = (branches) => branchHere(FORK_PR, "acme/web", WEB_HOME, localBranches(branches.shown()));

test("a branch read whose config call or remote call alone fails after a good read keeps the good read, so a fork's same-named local branch that tracks another repo still does not count", async () => {
  for (const failing of ["config", "remote"]) {
    const branches = new Branches(null), clone = { key: "/h/web/.git", cwd: "/h/web", machine: null };
    const answers = { "/h/web": { "for-each-ref": good("refs/heads/fix/parser\n"), config: good(linksText(TRACK("fix/parser", "sam"))), remote: good(BRANCH_REMOTES) } };
    branchGit(answers);
    assert.equal(await branches.look(clone), true, failing);
    const before = structuredClone(branches.shown());
    assert.equal(heldHere(branches), false, failing);
    answers["/h/web"][failing] = { code: failing === "config" ? 3 : 128, stdout: "", stderr: "fatal: bad config" };
    assert.equal(await branches.look(clone), false, failing);
    assert.deepEqual(branches.shown(), before, failing);
    assert.equal(heldHere(branches), false, failing);
  }
});

test("a branch read whose git call throws keeps the last read, and the next good read shows a changed branch", async () => {
  const branches = new Branches(null), clone = { key: "/h/web/.git", cwd: "/h/web", machine: null };
  const answers = { "/h/web": { "for-each-ref": good("refs/heads/main\n"), config: { code: 1, stdout: "", stderr: "" }, remote: good(BRANCH_REMOTES) } };
  branchGit(answers);
  await branches.look(clone);
  const before = structuredClone(branches.shown());
  answers["/h/web"]["for-each-ref"] = () => { throw new Error("spawn git ENOENT"); };
  assert.equal(await branches.look(clone), false);
  assert.deepEqual(branches.shown(), before);
  answers["/h/web"]["for-each-ref"] = good("refs/heads/main\nrefs/heads/fix/parser\n");
  assert.equal(await branches.look(clone), true);
  assert.deepEqual(branches.shown()["/h/web/.git"].branches, [["main"], ["fix/parser"]]);
});

test("after a fresh start with saved reads for two clones, one that cannot be read keeps its saved read and one that changed takes the new read", async () => {
  const saved = { "/h/a/.git": { remotes: ["acme/web"], branches: [["one"]] }, "/h/b/.git": { remotes: ["acme/web"], branches: [["two"]] } };
  const branches = new Branches(structuredClone(saved));
  branchGit({
    "/h/a": { "for-each-ref": { code: 128, stdout: "", stderr: "fatal: not a git repository" } },
    "/h/b": { "for-each-ref": good("refs/heads/two\nrefs/heads/three\n"), config: { code: 1, stdout: "", stderr: "" }, remote: good("origin\tgit@github.com:acme/web.git (fetch)\n") },
  });
  assert.equal(await branches.look({ key: "/h/a/.git", cwd: "/h/a", machine: null }), false);
  assert.equal(await branches.look({ key: "/h/b/.git", cwd: "/h/b", machine: null }), true);
  assert.deepEqual(branches.shown(), { "/h/a/.git": saved["/h/a/.git"], "/h/b/.git": { remotes: ["acme/web"], branches: [["two"], ["three"]] } });
});

test("a saved branch read of a scanned clone that no card uses now is kept and not read again", async () => {
  const kept = { remotes: ["acme/web"], branches: [["fix/parser"]] };
  store.set(BRANCHES, { [`${WEB}/.git`]: kept });
  store.set(CLONES, [{ path: WEB, common: `${WEB}/.git`, name: "web", remotes: [{ name: "origin", repo: "acme/web" }] }]);
  const git = gitDouble({ locals: { "fix/parser": LOCAL } });
  const { tick } = await withClone([]);
  await tick();
  assert.deepEqual(git.reads.filter(([, args]) => args[0] === "for-each-ref"), []);
  assert.deepEqual(store.get(BRANCHES), { [`${WEB}/.git`]: kept });
});

test("a remote address or a branch's remote that holds a token never reaches the saved branch read", async () => {
  const branches = new Branches(null);
  branchGit({ "/h/web": {
    "for-each-ref": good("refs/heads/fix/parser\n"),
    config: good(linksText(TRACK("fix/parser", "https://sam:ghp_SECRETTWO@github.com/octo/web.git"))),
    remote: good("origin\thttps://x-access-token:ghp_SECRETONE@github.com/acme/web.git (fetch)\n"),
  } });
  assert.equal(await branches.look({ key: "/h/web/.git", cwd: "/h/web", machine: null }), true);
  const text = JSON.stringify(branches.shown());
  assert.ok(!/SECRET|ghp_|access-token|sam:/.test(text), text);
  assert.deepEqual(branches.shown()["/h/web/.git"], { remotes: ["acme/web"], branches: [["fix/parser", "octo/web", "fix/parser"]] });
});

const readyNode = (n, extra = {}) => mine(n, { reviewDecision: "APPROVED", latestReviews: [review("ada", "APPROVED")], latestOpinionatedReviews: [review("ada", "APPROVED")], statusCheckRollup: [run_("SUCCESS")], ...gate({ pushers: [pusher("APPROVED")] }), ...extra });
const parkDetails = () => {
  const held = [], real = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => (asksDetails(command, args) ? new Promise((resolve) => held.push((answer) => resolve(answer ?? real(command, args, options)))) : real(command, args, options));
  return held;
};

test("with 100 open pull requests of each kind, one search request lists every one with no press and no load-more line", async () => {
  globalThis.viewport = TALL;
  found.mine = Array.from({ length: CAP }, (_, i) => mine(1000 + i));
  found.review = Array.from({ length: CAP }, (_, i) => asked(3000 + i));
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.equal(CAP, 100);
  assert.equal(searches.length, 1);
  assert.equal(pages.length, 0);
  assert.equal(cardIds().length, 2 * CAP);
  assert.ok(!globalThis.ids.includes("feed-more-mine") && !globalThis.ids.includes("feed-more-review"));
});

test("the details batches run at the same time, never more than three at once, and the search and the details read each pull request once per refresh", async () => {
  found.mine = Array.from({ length: 5 * BATCH }, (_, i) => mine(1000 + i));
  const { tick } = await mount();
  await tick();
  const held = parkDetails();
  await tick();
  assert.equal(DETAILS_AT_ONCE, 3);
  assert.equal(held.length, DETAILS_AT_ONCE);
  held.shift()();
  await settle();
  await settle();
  assert.equal(held.length, DETAILS_AT_ONCE);
  while (held.length) {
    held.shift()();
    await settle();
    await settle();
  }
  const ids = lookups.flatMap(([args]) => args.filter((a) => /^i\d+=/.test(a)).map((a) => a.split("=")[1]));
  assert.equal(lookups.length, 5);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(ids.length, 5 * BATCH);
  assert.equal(searches.length, 1);
});

test("a pull request with no details yet shows with no checks mark, no faces and never as ready, failing or approved, and takes its section and marks once its details arrive", async () => {
  found.mine = [readyNode(7)];
  found.review = [asked(9, { latestReviews: [review("ada", "CHANGES_REQUESTED")], statusCheckRollup: [run_("FAILURE")] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  for (const n of [7, 9]) {
    const id = away(n), label = globalThis.labels.get(id);
    assert.ok(cardIds().includes(id), id);
    assert.ok(!globalThis.ids.includes(`${id}-checks`) && !globalThis.ids.some((one) => one?.startsWith(`${id}-face-`)), id);
    assert.ok(!label.includes(REASON.ready) && !label.includes("checks failing") && !label.includes("approved"), label);
  }
  assert.ok(globalThis.labels.get(away(7)).startsWith(REASON.review));
  await tick();
  draw(view);
  assert.ok(globalThis.labels.get(away(7)).startsWith(REASON.ready));
  assert.ok(globalThis.ids.includes(`${away(7)}-checks`) && globalThis.ids.includes(`${away(7)}-face-0`));
  assert.ok(globalThis.labels.get(away(9)).includes("checks failing") && globalThis.labels.get(away(9)).includes("ada, requested changes"));
});

test("a search answer that brings a newer head before the details keeps a known card's faces, marks and badges for 2 minutes at most, through unanswered rounds, and never reads it as ready on the earlier commit", async () => {
  found.mine = [readyNode(7, { closingIssuesReferences: [issue(99)], assignees: [{ login: "mike" }] })];
  threads.PR_7 = { ...detail([false], 0), linked: linkedNode() };
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  const id = away(7), shown = () => [globalThis.labels.get(id), marks(id), globalThis.labels.get(`${id}-issue`)];
  const before = shown();
  assert.ok(before[0].startsWith(REASON.ready), before[0]);
  assert.ok(before[1].includes(`${id}-face-0`) && before[1].includes(`${id}-pr`));
  found.mine = [readyNode(7, { closingIssuesReferences: [issue(99)], assignees: [{ login: "mike" }], reviewDecision: "APPROVED", headRefOid: "beef", updatedAt: new Date(NOW).toISOString(), latestReviews: [], latestOpinionatedReviews: [], statusCheckRollup: [run_("FAILURE")] })];
  failDetails();
  Date.now = () => NOW + EVERY;
  await tick();
  draw(view);
  assert.equal(searches.length, 2);
  const held = shown();
  assert.ok(!held[0].startsWith(REASON.ready) && held[0].includes("checks passing") && held[0].includes("ada, approved"), held[0]);
  assert.deepEqual(held.slice(1), before.slice(1));
  const asked = lookups.length;
  for (const later of [1000, SOON + 1000, 2 * SOON + 2000, HOLD - 1]) {
    Date.now = () => NOW + EVERY + later;
    await tick();
    await tick();
    draw(view);
    assert.deepEqual(shown(), held);
  }
  assert.ok(lookups.length - asked >= 3);
  Date.now = () => NOW + EVERY + HOLD;
  await tick();
  draw(view);
  const after = globalThis.labels.get(id);
  assert.ok(!after.startsWith(REASON.ready) && !after.includes("checks passing") && !after.includes("ada"), after);
  assert.ok(!globalThis.ids.includes(`${id}-face-0`) && !globalThis.ids.includes(`${id}-checks`));
});

test("a search card keeps the time it first listed a head commit across later search answers for that head, and starts again for a new head", () => {
  const search = new Search(null), pr = viaSearch(readyNode(7));
  const first = search.carried([pr], NOW, []);
  assert.equal(first[0].seen, NOW);
  search.found = { ...search.found, mine: first };
  assert.equal(search.carried([{ ...pr, updated: pr.updated + 1000 }], NOW + HOUR, [])[0].seen, NOW);
  assert.equal(search.carried([{ ...pr, oid: "beef" }], NOW + HOUR, [])[0].seen, NOW + HOUR);
});

test("a pull request whose author GitHub returns as null shows its reviewers' faces once its details are in", async () => {
  found.review = [asked(31, { author: null, latestReviews: [review("ada", "APPROVED")], latestOpinionatedReviews: [review("ada", "APPROVED")] })];
  const { view, tick } = await mount();
  await tick();
  draw(view);
  assert.ok(!globalThis.ids.includes(`${away(31)}-face-0`));
  await tick();
  draw(view);
  assert.ok(globalThis.ids.includes(`${away(31)}-face-0`));
  assert.ok(globalThis.labels.get(away(31)).includes("ada, approved"), globalThis.labels.get(away(31)));
});

test("after the details for the newer version arrive, the card shows that version's checks, reviewers and section", async () => {
  found.mine = [readyNode(7)];
  const { view, tick } = await mount();
  await tick();
  await tick();
  draw(view);
  assert.ok(globalThis.labels.get(away(7)).startsWith(REASON.ready));
  found.mine = [readyNode(7, { reviewDecision: "REVIEW_REQUIRED", headRefOid: "beef", updatedAt: new Date(NOW).toISOString(), latestReviews: [], latestOpinionatedReviews: [], statusCheckRollup: [run_("FAILURE")] })];
  Date.now = () => NOW + EVERY;
  await tick();
  await tick();
  draw(view);
  const label = globalThis.labels.get(away(7));
  assert.ok(label.startsWith(REASON.review) && label.includes("checks failing") && !label.includes("ada"), label);
});

test("withDetails applies current facts as they are, holds the facts of the same head with no time limit, holds an earlier head's facts for 2 minutes from the search's first listing and never as approved, and leaves a pull request with no facts as the search read it", () => {
  const pr = { ...viaSearch(readyNode(7)), requested: NOW - HOUR }, light = readSearch(JSON.stringify({ data: { viewer: { login: "mike" }, mine: { issueCount: 1, nodes: [lighten(readyNode(7))] }, review: { issueCount: 0, nodes: [] } } })).mine[0];
  const facts = { reviewers: [{ name: "ada", state: "approved" }], checks: "passing", failedChecks: [], testChecks: [], otherChecks: "passing", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: light.updated, oid: light.oid, decision: "APPROVED", requested: NOW - 2 * HOUR };
  assert.equal(withDetails(light, null, NOW), light);
  assert.deepEqual([light.checks, light.reviewers, light.review, light.quorum], [null, [], null, null]);
  const fresh = withDetails(light, facts, NOW);
  assert.deepEqual([fresh.checks, fresh.review, fresh.quorum, fresh.reviewers, fresh.requested], ["passing", "approved", true, facts.reviewers, NOW - 2 * HOUR]);
  const touched = withDetails({ ...light, updated: light.updated + 1000, decision: "APPROVED" }, facts, NOW + 10 * HOUR);
  assert.deepEqual([touched.checks, touched.review, touched.quorum, touched.reviewers], ["passing", "approved", true, facts.reviewers]);
  const newer = { ...light, oid: "beef", updated: light.updated + 1000, decision: "APPROVED", seen: NOW };
  const held = withDetails(newer, facts, NOW + HOLD - 1);
  assert.deepEqual([held.checks, held.review, held.quorum, held.decision, held.reviewers, held.oid, held.updated], ["passing", null, null, "APPROVED", facts.reviewers, "beef", newer.updated]);
  assert.equal(withDetails(newer, facts, NOW + HOLD), newer);
  const unseen = { ...newer, seen: undefined };
  assert.equal(withDetails(unseen, facts, NOW), unseen);
  assert.deepEqual(withDetails({ ...newer, prior: facts }, null, NOW + 1000).reviewers, facts.reviewers);
  const { decision: _, requested: __, ...older } = facts;
  const plain = withDetails({ ...newer, decision: "REVIEW_REQUIRED", requested: NOW - HOUR }, older, NOW + 1000);
  assert.deepEqual([plain.decision, plain.review, plain.requested], ["REVIEW_REQUIRED", null, NOW - HOUR]);
  assert.equal(Object.hasOwn(withDetails({ ...light, requested: NOW - HOUR }, { ...facts, requested: null }, NOW), "requested"), false);
  assert.equal(pr.requested, NOW - HOUR);
});

test("details facts keep the review decision and the waiting time across a restart, and saved facts from the current version, with neither, still load", () => {
  const facts = { reviewers: [], checks: "none", wholeReviews: true, namedRequests: true, quorum: true, updated: NOW, oid: "c0ffee" };
  const kept = detailOf({ [urlOf(7)]: { facts: { ...facts, decision: "APPROVED", requested: NOW - HOUR } } }, urlOf(7)).facts;
  assert.deepEqual([kept.decision, kept.requested], ["APPROVED", NOW - HOUR]);
  const old = detailOf({ [urlOf(7)]: { facts } }, urlOf(7)).facts;
  assert.ok(old && !Object.hasOwn(old, "decision") && !Object.hasOwn(old, "requested"));
  const odd = detailOf({ [urlOf(7)]: { facts: { ...facts, decision: "MAYBE", requested: "soon" } } }, urlOf(7)).facts;
  assert.deepEqual([odd.decision, odd.requested], [null, null]);
  const read = readDetails(JSON.stringify({ data: { p0: readyNode(7) } }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.equal(read.decision, "APPROVED");
  const broken = readDetails(JSON.stringify({ data: { p0: readyNode(7) }, errors: [{ path: ["p0", "reviewDecision"] }] }), [{ url: urlOf(7) }])[urlOf(7)].facts;
  assert.ok(!Object.hasOwn(broken, "decision"));
});

test("a first start of this version reads the search and details the earlier version saved, keeps each card's section, faces, checks mark and waiting time once the light search answers, with or without a details entry, and holds a card whose head changed for 2 minutes at most and never as ready", async () => {
  const heavy = { reviewers: [{ name: "ada", state: "approved" }], review: "approved", decision: "APPROVED", quorum: true, checks: "passing", otherChecks: "passing", failedChecks: [], testChecks: [], mustPass: [], wholeReviews: true, namedRequests: true, conflicts: false, updated: NOW - HOUR, oid: "c0ffee", base: "main", branch: "feature", trunk: "main" };
  const full = { me: "mike", mine: [saved(7, { ...heavy, id: "PR_7" }), saved(8, { ...heavy, id: "PR_8" }), saved(10, { ...heavy, id: "PR_10", oid: "dead" })],
    review: [saved(9, { author: "sam", reviewers: [{ name: "mike", state: "waiting" }], requested: NOW - 3 * HOUR, updated: NOW - HOUR, oid: "c0ffee", id: "PR_9", base: "main", branch: "feature", url: urlOf(9) })], total: { mine: 3, review: 1 }, done: { mine: true, review: true } };
  save(SEARCH, full);
  save(DETAILS, { [urlOf(7)]: { threads: 0, behind: 0, facts: { reviewers: [{ name: "ada", state: "approved" }], checks: "passing", failedChecks: [], testChecks: [], otherChecks: "passing", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW - HOUR, oid: "c0ffee" } } });
  found.mine = [7, 8, 10].map((n) => readyNode(n, { updatedAt: new Date(NOW - HOUR).toISOString() }));
  found.review = [asked(9, waiting(requestEvent("mike", 3 * HOUR)))];
  const { view, tick } = await mount();
  draw(view);
  for (const n of [7, 8, 10]) assert.ok(globalThis.labels.get(away(n)).startsWith(REASON.ready), globalThis.labels.get(away(n)));
  assert.ok(waitedFor(away(9), 3 * HOUR));
  parkDetails();
  await tick();
  draw(view);
  assert.equal(searches.length, 1);
  const kept = (n) => globalThis.ids.includes(`${away(n)}-face-0`) && globalThis.ids.includes(`${away(n)}-checks`) && globalThis.labels.get(away(n)).includes("checks passing");
  for (const n of [7, 8]) {
    assert.ok(globalThis.labels.get(away(n)).startsWith(REASON.ready), globalThis.labels.get(away(n)));
    assert.ok(kept(n), String(n));
  }
  assert.ok(!globalThis.labels.get(away(10)).startsWith(REASON.ready), globalThis.labels.get(away(10)));
  assert.ok(kept(10));
  assert.ok(waitedFor(away(9), 3 * HOUR));
  Date.now = () => NOW + HOLD;
  await tick();
  draw(view);
  assert.ok(kept(8));
  assert.ok(!globalThis.ids.includes(`${away(10)}-face-0`) && !globalThis.ids.includes(`${away(10)}-checks`));
});

test("a search card saved by the earlier version drops its prior facts in memory and in the saved search once its own details arrive, through later searches, while a card with no details yet keeps them", async () => {
  const heavy = { reviewers: [{ name: "ada", state: "approved" }], review: "approved", decision: "APPROVED", quorum: true, checks: "passing", otherChecks: "passing", failedChecks: [], testChecks: [], mustPass: [], wholeReviews: true, namedRequests: true, conflicts: false, updated: NOW - HOUR, oid: "c0ffee", base: "main", branch: "feature", trunk: "main" };
  save(SEARCH, { me: "mike", mine: [saved(7, { ...heavy, id: "PR_7" }), saved(8, { ...heavy, id: "PR_8" })], review: [], total: { mine: 2, review: 0 }, done: { mine: true, review: true } });
  found.mine = [7, 8].map((n) => readyNode(n, { updatedAt: new Date(NOW - HOUR).toISOString() }));
  edited.length = 0;
  globalThis.host.exec = editNode("PR_8", (answer, key) => ({ code: 0, stdout: JSON.stringify({ ...answer, data: { ...answer.data, [key]: null } }), stderr: "" }));
  const { view, tick } = await mount();
  const priors = () => Object.fromEntries(store.get(SEARCH).mine.map((pr) => [pr.number, Object.hasOwn(pr, "prior")]));
  await tick();
  assert.deepEqual(priors(), { 7: true, 8: true });
  await tick();
  assert.ok(edited.includes("PR_8"));
  assert.ok(Object.hasOwn(store.get(DETAILS), urlOf(7)) && !Object.hasOwn(store.get(DETAILS), urlOf(8)));
  assert.deepEqual(priors(), { 7: false, 8: true });
  Date.now = () => NOW + EVERY;
  await tick();
  assert.equal(searches.length, 2);
  assert.deepEqual(priors(), { 7: false, 8: true });
  const withPrior = new Set(view.search.shown().mine.filter((pr) => Object.hasOwn(pr, "prior")).map((pr) => pr.number));
  assert.deepEqual([...withPrior], [8]);
});

const { Same } = await import("../mods/glass-sidebar/model.js");

test("Same hands back the value it kept for a key while the new value reads the same as text, the new value once it differs, and forgets a key that two rounds in a row did not hand it", () => {
  const same = new Same(), a = { n: 1, list: ["x"] };
  assert.equal(same.of("a", a), a);
  same.turn();
  assert.equal(same.of("a", { n: 1, list: ["x"] }), a);
  const b = { n: 2, list: ["x"] };
  assert.equal(same.of("a", b), b);
  assert.equal(same.of("a", { n: 2, list: ["x"] }), b);
  same.turn();
  same.turn();
  const c = { n: 2, list: ["x"] };
  assert.equal(same.of("a", c), c);
  assert.equal(same.of("other", { n: 2, list: ["x"] }) === c, false);
});

const drawingOf = (ids) => {
  const flat = (v) => (typeof v === "function" ? (v.__log ? flat(v.__log) : null) : Array.isArray(v) ? v.map(flat) : v);
  return JSON.stringify(ids.map((id) => flat(globalThis.logs.get(id) ?? null)));
};
const drawsAsFresh = async (view, ids) => {
  draw(view);
  const was = drawingOf(ids);
  draw((await mount()).view);
  assert.equal(drawingOf(ids), was);
};
const RAILED = tree(RAIL);
const reviewed = (i) => ({ reviewers: [{ name: `r${i}`, state: "approved" }], branch: `b${i}` });

test("a details save dresses again only the pull requests whose own details changed, even when Herdr hands over fresh copies, and each card draws exactly as in a sidebar that starts with that save", async () => {
  const { view } = await loadedSidebar();
  const before = view.dressed;
  save(DETAILS, { [urlOf(1001)]: { threads: 2, behind: 1, addressed: null }, [urlOf(1002)]: { threads: 5, behind: 0, addressed: null } });
  draw(view);
  assert.equal(view.dressed, before + 1);
  assert.equal(view.data().data.feed.find((card) => card.url === urlOf(1002)).pr.threads, 5);
  save(DETAILS, structuredClone(store.get(DETAILS)));
  draw(view);
  assert.equal(view.dressed, before + 1);
  await drawsAsFresh(view, [away(1001), away(1002), away(1003), CARD]);
});

test("a search save dresses again only the pull requests the search lists differently, and each card draws exactly as in a sidebar that starts with that save", async () => {
  const { view } = await loadedSidebar();
  const before = view.dressed;
  save(SEARCH, loaded(30, (i) => ({ ...reviewed(i), ...(i === 3 && { title: "Renamed 3" }) })));
  draw(view);
  assert.equal(view.dressed, before + 1);
  assert.ok(textsIn(globalThis.logs.get(away(1003))).includes("Renamed 3"));
  assert.ok(textsIn(globalThis.logs.get(away(1004))).includes("Saved 1004"));
  await drawsAsFresh(view, [away(1002), away(1003), away(1004)]);
});

test("an avatar save dresses again only the pull requests that show that person, and their faces draw exactly as in a sidebar that starts with that save", async () => {
  const { view } = await loadedSidebar();
  const before = view.dressed, avatar = () => view.data().data.feed.find((card) => card.url === urlOf(1002)).pr.reviewers[0].avatar;
  assert.equal(avatar(), null);
  save(AVATARS, { r1: { next: NOW + 1, kind: "png" }, r2: { next: NOW + 1, kind: "png" } });
  draw(view);
  assert.equal(view.dressed, before + 1);
  assert.ok(avatar().endsWith("/r2.png"), avatar());
  await drawsAsFresh(view, [away(1001), away(1002), away(1003)]);
});

test("a pull request held on its earlier head's details is dressed again when its 2 minutes end, with no other pull request dressed again, and draws as a sidebar that starts then", async () => {
  const facts = { reviewers: [{ name: "ada", state: "approved" }], checks: "passing", failedChecks: [], testChecks: [], otherChecks: "passing", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW - HOUR, oid: "old" };
  freshHost();
  const { view } = await mount();
  save(SEARCH, loaded(5, (i) => (i === 0 ? { oid: "new", updated: NOW - 1000, seen: NOW - 1000 } : {})));
  save(DETAILS, { [urlOf(1000)]: { threads: 0, behind: 0, facts } });
  draw(view);
  assert.ok(globalThis.ids.includes(`${away(1000)}-face-0`));
  const before = view.dressed;
  Date.now = () => NOW - 1000 + HOLD;
  draw(view);
  assert.equal(view.dressed, before + 1);
  assert.ok(!globalThis.ids.includes(`${away(1000)}-face-0`));
  await drawsAsFresh(view, [away(1000), away(1001)]);
});

test("a save of the pull request on a checked-out branch dresses it again only when its content changed, and its card draws as in a sidebar that starts with that save", async () => {
  const { view } = await loadedSidebar();
  const before = view.dressed;
  save(PULLS, structuredClone(store.get(PULLS)));
  draw(view);
  assert.equal(view.dressed, before);
  save(PULLS, { [FEATURE_PR]: { number: 412, draft: true, title: "Port the parser again", reviewers: [] } });
  draw(view);
  assert.equal(view.dressed, before + 1);
  assert.ok(textsIn(globalThis.logs.get(CARD)).includes("Port the parser again"));
  await drawsAsFresh(view, [CARD]);
});

test("a search answer that arrives in the background is gathered, dressed and arranged before the next draw, so that draw repeats none of it and shows the answer, in the list and in the rail", async () => {
  for (const layout of [tree(), RAILED]) {
    freshHost();
    shownLayout = layout;
    parkDetails();
    found.mine = [mine(7), mine(8)];
    const { view, tick } = await mount();
    draw(view);
    await tick();
    const ready = stepsOf(view);
    assert.ok(ready.dressed >= 2, JSON.stringify(ready));
    draw(view);
    assert.deepEqual(stepsOf(view), ready);
    assert.ok(globalThis.ids.includes(layout === RAILED ? `rail-pr-${JSON.stringify([urlOf(7)])}` : away(7)));
  }
});

test("background work prepares no cards while the window is hidden, nor for the control row or the hover overlay, and the next draw shows the saved data", async () => {
  freshHost();
  const { view } = await mount();
  shownWindow = { ...shownWindow, visible: false };
  save(SEARCH, loaded(3));
  const hidden = stepsOf(view);
  view.ready();
  assert.deepEqual(stepsOf(view), hidden);
  shownWindow = { ...shownWindow, visible: true };
  for (const part of ["top", "peek"]) {
    const other = (await mount(part)).view, was = stepsOf(other);
    other.ready();
    assert.deepEqual(stepsOf(other), was, part);
  }
  draw(view);
  assert.ok(globalThis.ids.includes(away(1001)));
});

test("a late avatar of a reviewer whom only the details name shows on a search card and on a checked-out card, in the same view, as a sidebar that starts with that avatar draws them", async () => {
  const { view } = await loadedSidebar();
  const facts = { reviewers: [{ name: "zed", state: "approved" }], checks: "passing", failedChecks: [], testChecks: [], otherChecks: "passing", mustPass: [], wholeReviews: true, namedRequests: true, quorum: true, trunk: "main", updated: NOW - HOUR, oid: "c0ffee" };
  const own = { ...store.get(PULLS)[FEATURE_PR], reviewers: [], oid: "c0ffee", updated: NOW - HOUR };
  save(SEARCH, loaded(30, (i) => (i === 2 ? { ...reviewed(i), reviewers: [], oid: "c0ffee", updated: NOW - HOUR } : reviewed(i))));
  save(PULLS, { [FEATURE_PR]: own });
  save(DETAILS, { [urlOf(1002)]: { threads: 0, behind: 0, facts }, [own.url]: { threads: 0, behind: 0, facts } });
  draw(view);
  const faces = () => view.data().data.feed.filter((card) => card.pr.url === urlOf(1002) || card.pr.url === own.url).map((card) => card.pr.reviewers.map((r) => [r.name, r.avatar]));
  assert.deepEqual(faces(), [[["zed", null]], [["zed", null]]]);
  save(AVATARS, { r1: { next: NOW + 1, kind: "png" }, zed: { next: NOW + 1, kind: "png" } });
  draw(view);
  for (const [[name, avatar]] of faces()) assert.ok(name === "zed" && avatar?.endsWith("/zed.png"), String(avatar));
  await drawsAsFresh(view, [away(1002), CARD]);
});

test("each store that keeps unchanged pull requests forgets one after two saves that no longer hold it", async () => {
  const { view } = await loadedSidebar();
  const url = urlOf(1029), held = () => [view.same.search, view.same.details, view.same.own].map((s) => [s.now, s.was].some((m) => m.has(s === view.same.own ? FEATURE_PR : url)));
  save(DETAILS, { [url]: { threads: 1, behind: 0, addressed: null } });
  draw(view);
  assert.deepEqual(held(), [true, true, true]);
  livePanes = livePanes.filter((p) => !p.cwd.includes("/shop"));
  for (let i = 0; i < 2; i++) {
    save(SEARCH, loaded(29, reviewed));
    save(DETAILS, {});
    save(PULLS, {});
    draw(view);
  }
  assert.deepEqual(held(), [false, false, false]);
});

test("a pane that turns to needs you on a tick with no task due is gathered and arranged on that tick, so the next draw repeats none of it and shows it", async () => {
  freshHost();
  parkDetails();
  const { view, tick } = await mount();
  await tick();
  draw(view);
  livePanes = livePanes.map((p) => (p.pane === "p7" ? { ...p, status: "blocked" } : p));
  const before = view.gathered, real = globalThis.host.exec, calls = [];
  globalThis.host.exec = (...args) => (calls.push(args), real(...args));
  await tick();
  globalThis.host.exec = real;
  assert.deepEqual(calls, []);
  assert.equal(view.gathered, before + 1);
  const ready = stepsOf(view);
  draw(view);
  assert.deepEqual(stepsOf(view), ready);
  assert.ok(globalThis.labels.get(CARD).startsWith(REASON.needs), globalThis.labels.get(CARD));
});
