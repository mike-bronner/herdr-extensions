import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { CACHE_KEY, cacheText } from "../../mods/project-finder/cache.js";
import { HOME_SCRIPT, skipNote } from "../../mods/project-finder/picker.js";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROJECTS_KEY } from "../../mods/project-finder/share.js";

const element = `const el = (kind) => {
  const node = { kind, kids: [] };
  globalThis.built.push(kind);
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      if (name === "child") t.kids.push(a[0]);
      if (name === "children") t.kids.push(...a[0]);
      if (name === "when" && a[0]) return a[1](e);
      return e;
    };
  } });
  return e;
};`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el("div");`,
  "gpui-base": `${element}
export const v_flex = () => el("v_flex");
export const h_flex = () => el("h_flex");
export const Input = { new: () => el("input") };
export const Scrollbar = { vertical: () => el("scrollbar") };
export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
export const InputState = { new: () => { globalThis.built.push("input-state"); const input = { focused: 0, on() {}, focus() { input.focused += 1; }, value: () => "" }; globalThis.input = input; return input; } };`,
  herdr: ["spaces", "panes", "machines", "run", "exec", "home", "appHome", "theme", "props", "closeOverlay", "readTextFile", "notify", "checking", "shared", "setShared"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)) };
globalThis.built = [];
const { default: ProjectFinder } = await import("../../mods/project-finder/main.js");

const NOW = 1_800_000_000;
const MACHINES = [{ name: null, layout: "ready" }, { name: "devbox", layout: "ready" }];
const repo = (path, machine = null) => ({ path, repo: null, kind: "repo", touched: NOW, machine });
const CACHED = [
  { machine: null, home: "/home/me", root: "/home/me", rows: [repo("/home/me/shop")] },
  { machine: "devbox", home: "/home/box", root: "/home/box", rows: [repo("/home/box/infra", "devbox")] },
];

let host;
let state;
beforeEach(() => {
  memory.clear();
  globalThis.built = [];
  state = { shared: {}, published: [], closed: [], notes: [], spawned: [], props: { overlay: "o1" }, checking: false, order: [], publishedBeforeClose: null };
  host = {
    spaces: () => [],
    panes: () => [],
    machines: () => MACHINES,
    run() {},
    exec: async () => { throw new Error("unreachable"); },
    home: () => "/home/me",
    appHome: () => "/app",
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    props: () => state.props,
    closeOverlay: (id) => { state.closed.push(id); state.order.push("close"); state.publishedBeforeClose = state.published.length; },
    readTextFile: async () => { throw new Error("missing"); },
    notify: (note) => { state.notes.push(note); state.order.push("notify"); },
    checking: () => state.checking,
    shared: (key) => state.shared[key],
    setShared: (key, value) => { state.shared[key] = value; state.published.push({ key, value }); },
  };
  globalThis.host = host;
});

const cx = {
  notify() {},
  focus_handle: () => { globalThis.built.push("focus-handle"); return { focus() {} }; },
  bind_keys() {},
  timer: { after: (ms, fn) => { state.later = fn; } },
  spawn: (task) => state.spawned.push(task(cx)),
};

function open() {
  const view = new ProjectFinder();
  view.init({}, cx);
  return view;
}

test("a refresh request builds no picker, refreshes the shared list, closes its overlay and draws nothing", async () => {
  state.props = { overlay: "o7", refresh: true };
  memory.set(CACHE_KEY, cacheText(CACHED));
  const view = open();
  assert.equal(state.spawned.length, 1);
  await state.spawned[0];
  assert.deepEqual(state.closed, ["o7"]);
  assert.ok(state.publishedBeforeClose > 0);
  assert.equal(state.publishedBeforeClose, state.published.length);
  assert.ok(state.published.every((p) => p.key === PROJECTS_KEY));
  const last = state.published.at(-1).value;
  assert.ok(Number.isFinite(last.at));
  assert.deepEqual(last.projects.map((p) => [p.machine, p.path]).sort(), [[null, "/home/me/shop"], ["devbox", "/home/box/infra"]].sort());
  assert.deepEqual(state.notes, []);
  globalThis.built = [];
  const drawn = view.render();
  assert.deepEqual(drawn.kids, []);
  assert.deepEqual(globalThis.built, ["div"]);
  assert.ok(!globalThis.built.includes("input-state"));
});

test("a refresh request whose refresh fails still closes its overlay, warns, and leaves no rejected task", async () => {
  state.props = { overlay: "o7", refresh: true };
  host.machines = () => { throw new Error("no machines"); };
  open();
  assert.equal(state.spawned.length, 1);
  await assert.doesNotReject(state.spawned[0]);
  assert.deepEqual(state.closed, ["o7"]);
  assert.deepEqual(state.notes.map((n) => n.level), ["warning"]);
  assert.deepEqual(state.order, ["notify", "close"]);
  assert.deepEqual(state.published, []);
});

test("a refresh request while the app checks the mod spawns nothing and draws nothing", () => {
  state.props = { overlay: "o7", refresh: true };
  state.checking = true;
  const view = open();
  assert.deepEqual(state.spawned, []);
  assert.deepEqual(state.closed, []);
  assert.deepEqual(view.render().kids, []);
});

test("the picker spawns nothing while the app checks the mod", () => {
  state.checking = true;
  open();
  assert.deepEqual(state.spawned, []);
});

test("the picker focuses its filter again when its delayed refocus fires", () => {
  open();
  const before = globalThis.input.focused;
  assert.equal(typeof state.later, "function");
  state.later();
  assert.equal(globalThis.input.focused, before + 1);
});

test("a refresh prop other than true opens the picker", () => {
  state.props = { overlay: "o1", refresh: "yes" };
  state.checking = true;
  const view = open();
  assert.ok(globalThis.built.includes("input-state"));
  assert.notDeepEqual(view.render().kids, []);
});

test("the picker shows the kept rows at once, refreshes through the shared list, and keeps each failed machine's note", async () => {
  memory.set(CACHE_KEY, cacheText(CACHED));
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  host.exec = async (_command, _args, options = {}) => {
    if (options.on === "devbox") await gate;
    throw new Error(options.on ? "box down" : "local down");
  };
  const view = open();
  assert.ok(globalThis.built.includes("input-state"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const paths = (v) => v.entries.map((e) => [e.machine, e.path]).sort();
  assert.equal(view.refreshing, true);
  assert.deepEqual(paths(view), [[null, "/home/me/shop"], ["devbox", "/home/box/infra"]].sort());
  assert.deepEqual(view.notes, [skipNote(null, "local down")]);
  assert.ok(state.published.length > 0);
  release();
  await state.spawned[0];
  assert.equal(view.refreshing, false);
  assert.deepEqual(view.notes.slice().sort(), [skipNote(null, "local down"), skipNote("devbox", "box down")].sort());
  assert.deepEqual(paths(view), [[null, "/home/me/shop"], ["devbox", "/home/box/infra"]].sort());
  assert.equal(view.error, "");
  assert.ok(Number.isFinite(state.shared[PROJECTS_KEY].at));
});

const temps = [];
test.after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function machinesOnDisk() {
  const [local, box] = [0, 1].map(() => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "project-finder-main-")));
    temps.push(dir);
    return dir;
  });
  mkdirSync(join(local, "shop", ".git"), { recursive: true });
  mkdirSync(join(box, "infra", ".git"), { recursive: true });
  host.home = () => local;
  host.exec = (command, args, options = {}) => {
    if (options.on === "devbox" && state.devboxDown) return Promise.reject(new Error("devbox gave no answer"));
    if (command === "sh" && args[1] === HOME_SCRIPT) return Promise.resolve({ code: 0, stdout: options.on ? box : local, stderr: "" });
    return new Promise((resolve, reject) => execFile(command, args, { maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error?.code ?? 0, stdout, stderr });
    }));
  };
  return { shop: join(local, "shop"), infra: join(box, "infra") };
}
const sharedPaths = (value) => value.projects.map((p) => p.path).sort();
const savedPaths = () => JSON.parse(memory.get(CACHE_KEY)).machines.flatMap((m) => m.rows.map((r) => r.path)).sort();

test("the picker shows, shares and saves the projects its search finds", async () => {
  const { shop, infra } = machinesOnDisk();
  const view = open();
  await state.spawned[0];
  assert.deepEqual(view.entries.map((e) => e.path).sort(), [infra, shop].sort());
  assert.deepEqual(sharedPaths(state.shared[PROJECTS_KEY]), [infra, shop].sort());
  assert.deepEqual(savedPaths(), [infra, shop].sort());
});

test("a quiet refresh shares and saves the projects its search finds", async () => {
  const { shop, infra } = machinesOnDisk();
  state.props = { overlay: "o7", refresh: true };
  open();
  await state.spawned[0];
  assert.deepEqual(sharedPaths(state.shared[PROJECTS_KEY]), [infra, shop].sort());
  assert.deepEqual(savedPaths(), [infra, shop].sort());
  assert.deepEqual(state.closed, ["o7"]);
});

test("a quiet refresh with its own empty storage never shares a list without the projects the picker found on a machine that gives it no answer", async () => {
  const { infra } = machinesOnDisk();
  open();
  await state.spawned[0];
  memory.clear();
  state.devboxDown = true;
  state.props = { overlay: "o7", refresh: true };
  const from = state.published.length;
  open();
  await state.spawned[1];
  assert.ok(state.published.length > from);
  state.published.slice(from).forEach((p) => assert.ok(p.value.projects.some((e) => e.path === infra)));
  assert.deepEqual(state.notes, []);
});

test("a publish that throws leaves the picker searching and showing its rows, and notes the failure", async () => {
  const { shop, infra } = machinesOnDisk();
  host.setShared = () => { throw new Error("store is full"); };
  const view = open();
  await state.spawned[0];
  assert.deepEqual(view.entries.map((e) => e.path).sort(), [infra, shop].sort());
  assert.equal(view.error, "");
  assert.ok(view.notes.some((note) => note.includes("store is full")));
});

test("a quiet refresh whose publish throws warns and still closes", async () => {
  machinesOnDisk();
  host.setShared = () => { throw new Error("store is full"); };
  state.props = { overlay: "o7", refresh: true };
  open();
  await state.spawned[0];
  assert.deepEqual(state.notes.map((n) => n.level), ["warning"]);
  assert.deepEqual(state.closed, ["o7"]);
});

test("a record whose found time is ahead of the clock counts as oldest, so the search's result replaces it in the rows, the shared value and the saved cache", async () => {
  const { shop, infra } = machinesOnDisk();
  const ahead = Date.now() + 86_400_000;
  const ghost = { machine: "devbox", home: "/home/box", root: "/home/box", found: ahead, rows: [{ path: "/home/box/ghost", repo: null, kind: "repo", touched: NOW }] };
  state.shared[PROJECTS_KEY] = { at: null, projects: [], records: [ghost] };
  memory.set(CACHE_KEY, JSON.stringify({ version: 1, machines: [ghost] }));
  const view = open();
  await state.spawned[0];
  const value = state.shared[PROJECTS_KEY];
  assert.deepEqual(view.entries.map((e) => e.path).sort(), [infra, shop].sort());
  assert.deepEqual(sharedPaths(value), [infra, shop].sort());
  assert.deepEqual(value.records.flatMap((r) => r.rows.map((row) => row.path)).sort(), [infra, shop].sort());
  assert.deepEqual(savedPaths(), [infra, shop].sort());
});
