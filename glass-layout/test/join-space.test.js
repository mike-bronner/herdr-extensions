import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
});

const element = `const el = (kind) => {
  const node = { kind, kids: [], ids: [], calls: [] };
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      t.calls.push([name, ...a]);
      if (name === "id") t.ids.push(a[0]);
      if (name === "child") t.kids.push(a[0]);
      if (name === "when" && a[0]) return a[1](e);
      return e;
    };
  } });
  return e;
};`;
const HERDR = ["checking", "closeOverlay", "exec", "focused", "home", "machines", "notify", "openOverlay", "panes", "props", "run", "setShared", "shared", "spaces", "terminals", "theme", "window"];
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div');`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex');`,
  herdr: HERDR.map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: JoinSpace } = await import("../mods/join-space/main.js");
const { ANSWER } = await import("../mods/join-space/watch.js");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "join-space-")));
  const main = join(root, "main");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  writeFileSync(join(main, "readme"), "one\n");
  git(main, "add", "readme");
  git(main, "commit", "-qm", "one");
  const src = join(main, "src");
  mkdirSync(src);
  const wt = join(root, "wt");
  git(main, "worktree", "add", "-q", "-b", "feature", wt);
  const inner = join(main, "inner");
  git(main, "worktree", "add", "-q", "-b", "inner", inner);
  const plain = join(root, "plain");
  mkdirSync(plain);
  return { root, main, src, wt, inner, plain };
}

let state;

function world() {
  state = {
    spaces: [], panes: [], terms: [], machines: [{ name: null, layout: "ready" }],
    focus: null, win: { active: true, visible: true }, shared: {}, props: null,
    commands: [], overlays: [], closed: [], notes: [], execs: [], queue: [],
    park: true, keep: true, keepPlain: false,
  };
}

const select = (id) => {
  for (const s of state.spaces) s.active = s.id === id;
  const space = state.spaces.find((s) => s.id === id);
  if (space) state.focus = { space: id, tab: space.tabs[0].id };
};

function addSpace(id, cwd, { machine = null, active = false, tabs = 1, panes = 1, branch = "main" } = {}) {
  const at = machine ? `${machine}/` : "";
  const space = { id: `${at}${id}`, name: id, machine, active: false, tabs: [] };
  for (let i = 1; i <= tabs; i++) {
    const tab = `${at}${id}-tab${i}`;
    space.tabs.push({ id: tab });
    for (let j = 1; j <= (i === 1 ? panes : 1); j++) {
      const terminal = `${at}${id}-t${i}${j}`;
      state.panes.push({ pane: `${at}${id}-p${i}${j}`, tab, terminal, cwd, branch });
      state.terms.push({ address: terminal, state: "live", labels: { "herdr.space": id, "herdr.tab": `${id}-tab${i}` } });
    }
  }
  state.spaces.push(space);
  if (active) select(space.id);
  return space;
}

function dropSpace(id) {
  const space = state.spaces.find((s) => s.id === id);
  state.spaces = state.spaces.filter((s) => s.id !== id);
  const tabs = new Set(space.tabs.map((t) => t.id));
  state.panes = state.panes.filter((p) => !tabs.has(p.tab));
}

let made = 0;
function runCommand(name, args) {
  state.commands.push([name, args]);
  if (name === "space.select") select(args.id);
  if (name === "terminal.park" && state.park) state.queue.push(() => {
    const pane = state.panes.find((p) => p.terminal === args.terminal);
    state.panes = state.panes.filter((p) => p !== pane);
    const space = state.spaces.find((s) => s.tabs.some((t) => t.id === pane.tab));
    if (space && !state.panes.some((p) => space.tabs.some((t) => t.id === p.tab))) dropSpace(space.id);
  });
  if (name === "terminal.keep" && (args.place === "tab" ? state.keep : state.keepPlain)) state.queue.push(() => {
    const space = state.spaces.find((s) => s.active);
    const tab = `kept-tab${++made}`;
    space.tabs.push({ id: tab });
    state.panes.push({ pane: `kept-p${made}`, tab, terminal: args.terminal, cwd: null, branch: null });
  });
}

beforeEach(() => {
  world();
  globalThis.host = {
    checking: () => false,
    closeOverlay: (id) => state.closed.push(id),
    exec: (cmd, args, opts) => {
      state.execs.push({ cmd, args, cwd: opts.cwd, on: opts.on });
      return new Promise((resolve, reject) => execFile(cmd, args, { cwd: opts.cwd, encoding: "utf8" }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") return reject(error);
        resolve({ code: error ? error.code : 0, stdout, stderr });
      }));
    },
    focused: () => state.focus,
    home: () => "/nowhere",
    machines: () => state.machines,
    notify: (n) => state.notes.push(n),
    openOverlay: (spec) => { state.overlays.push(spec); return `o${state.overlays.length}`; },
    panes: () => state.panes,
    props: () => state.props,
    run: runCommand,
    setShared: (key, value) => { state.shared[key] = value; },
    shared: (key) => state.shared[key],
    spaces: () => state.spaces,
    terminals: () => state.terms,
    theme: () => new Proxy({}, { get: (_t, name) => `#${String(name)}` }),
    window: () => state.win,
  };
});

function makeCx() {
  const cx = {
    tasks: [],
    timers: [],
    notified: 0,
    notify() { cx.notified++; },
    stop_propagation() {},
    focus_handle: () => ({ focus() {} }),
    spawn: (task) => { cx.tasks.push(task(cx)); },
    sleep: async () => { for (const step of state.queue.splice(0)) step(); },
    timer: { every: (ms, fn) => { cx.timers.push(fn); return { cancel() {} }; } },
  };
  return cx;
}

async function settle(cx) {
  for (let seen = 0; seen < cx.tasks.length; seen = cx.tasks.length) await Promise.all(cx.tasks.slice(seen));
}

function start() {
  const cx = makeCx();
  const watcher = new JoinSpace();
  state.props = null;
  watcher.init(null, cx);
  return { watcher, cx };
}

async function look(watcher, cx) {
  watcher.render(cx);
  await settle(cx);
}

function dialog(spec = state.overlays.at(-1)) {
  const cx = makeCx();
  const view = new JoinSpace();
  state.props = { ...spec.props, overlay: "o-dialog" };
  view.init(null, cx);
  return { view, cx };
}

const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));
const find = (node, id) => (node?.ids?.includes(id) ? node : (node?.kids ?? []).map((k) => find(k, id)).find(Boolean) ?? null);
const handler = (node, name) => node?.calls.find(([call]) => call === name)?.[1];
const key = (view, cx, keystroke) => handler(view.render(cx), "on_key_down")({ keystroke, key: keystroke }, cx);
const named = (name) => state.commands.filter(([n]) => n === name);

async function asked(cwd, existing, options = {}) {
  addSpace("api", existing);
  addSpace("home", "/nowhere", { active: true, branch: null });
  const run = start();
  addSpace("fresh", cwd, { active: true, ...options });
  await look(run.watcher, run.cx);
  return run;
}

test("a new shown space whose terminal is in a checkout another space holds asks once, naming that space and the branch, with no command behind it", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  assert.equal(state.overlays.length, 1);
  const spec = state.overlays[0];
  assert.equal(spec.mod, "join-space");
  assert.equal(spec.kind, "dialog");
  assert.equal(spec.props.target, "api");
  assert.equal(spec.props.space, "fresh");
  const { view, cx: dcx } = dialog(spec);
  const words = texts(view.render(dcx)).join(" ");
  assert.ok(words.includes("api") && words.includes("main"), words);
  for (let i = 0; i < 5; i++) await look(watcher, cx);
  assert.equal(state.overlays.length, 1);
  assert.deepEqual(state.commands, []);
});

test("with no branch checked out, the dialog names the checkout's folder instead", async () => {
  const { main, src } = repo();
  git(main, "checkout", "-q", "--detach");
  await asked(main, src, { branch: null });
  const { view, cx } = dialog();
  const line = texts(find(view.render(cx), "join-space-line")).join(" ");
  assert.ok(line.includes("api") && line.includes(main), line);
});

test("a new space on another machine is asked about when a space on that machine holds its checkout, and git runs there", async () => {
  const { main, src } = repo();
  state.machines.push({ name: "box", layout: "ready" });
  addSpace("api", src, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  assert.equal(state.overlays[0]?.props.target, "box/api");
  assert.ok(state.execs.every((e) => e.on === "box"));
});

test("Enter moves the new terminal into the existing space as a new tab, shows it with the keyboard there, and leaves no empty space", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  assert.deepEqual(state.closed, ["o-dialog"]);
  await look(watcher, cx);
  assert.deepEqual(state.commands.map(([n]) => n), ["space.select", "terminal.park", "terminal.keep", "tab.select", "pane.focus"]);
  assert.deepEqual(state.commands[0][1], { id: "api" });
  assert.deepEqual(state.commands[1][1], { terminal: "fresh-t11" });
  assert.deepEqual(state.commands[2][1], { terminal: "fresh-t11", place: "tab" });
  const pane = state.panes.find((p) => p.terminal === "fresh-t11");
  assert.ok(state.spaces.find((s) => s.id === "api").tabs.some((t) => t.id === pane.tab));
  assert.deepEqual(state.commands.slice(3).map(([, a]) => a), [{ id: pane.tab }, { pane: pane.pane }]);
  assert.ok(!state.spaces.some((s) => s.id === "fresh"));
  assert.equal(state.terms.find((t) => t.address === "fresh-t11").state, "live");
  assert.deepEqual(state.notes, []);
});

test("the move button and Space on the default choice move too", async () => {
  for (const press of [(view, cx) => handler(find(view.render(cx), "join-space-move"), "on_click")({}, cx), (view, cx) => key(view, cx, "space")]) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    press(view, dcx);
    await look(watcher, cx);
    assert.equal(named("terminal.keep").length, 1);
  }
});

test("Esc, the keep button, a click beside the dialog and Tab then Space keep the new space as it is, and it is not asked about again", async () => {
  const presses = [
    (view, cx) => key(view, cx, "escape"),
    (view, cx) => handler(find(view.render(cx), "join-space-keep"), "on_click")({}, cx),
    (view) => view.close(),
    (view, cx) => { key(view, cx, "tab"); key(view, cx, "space"); },
  ];
  for (const press of presses) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    press(view, dcx);
    view.close();
    assert.equal(state.shared[ANSWER].choice, "keep");
    await look(watcher, cx);
    addSpace("other", "/nowhere");
    await look(watcher, cx);
    select("api");
    select("fresh");
    await look(watcher, cx);
    assert.deepEqual(state.commands, []);
    assert.equal(state.overlays.length, 1);
    assert.ok(state.spaces.some((s) => s.id === "fresh"));
  }
});

test("an answer meant for another dialog, such as one saved before a restart, moves nothing", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  state.shared[ANSWER] = { ask: "an-older-ask", choice: "move" };
  await look(watcher, cx);
  assert.deepEqual(state.commands, []);
});

const quiet = [
  ["a checkout no other space holds", ({ wt }) => ({ cwd: wt, existing: "/nowhere" })],
  ["a folder outside git", ({ plain }) => ({ cwd: plain, existing: plain })],
  ["another worktree of the same repository", ({ wt, main }) => ({ cwd: wt, existing: main })],
  ["a checkout whose folder holds another space's worktree", ({ inner, main }) => ({ cwd: main, existing: inner })],
];

for (const [name, pick] of quiet) test(`no dialog for ${name}`, async () => {
  const { cwd, existing } = pick(repo());
  await asked(cwd, existing);
  assert.deepEqual(state.overlays, []);
});

test("no dialog for the same folder held by a space on another machine", async () => {
  const { main } = repo();
  state.machines.push({ name: "box", layout: "ready" });
  addSpace("api", main, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { active: true });
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  assert.ok(state.execs.every((e) => e.on === null));
});

test("no dialog for a space opened in the background, even when it is shown after the wait", async (t) => {
  const { main } = repo();
  addSpace("api", main, { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main);
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 6000);
  select("fresh");
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  assert.deepEqual(state.execs, []);
});

test("no dialog while the Herdr window is not the active one, or for a space shown in the state but not focused", async () => {
  const { main } = repo();
  state.win.active = false;
  await asked(main, main);
  assert.deepEqual(state.overlays, []);
  world();
  addSpace("api", main);
  const { watcher, cx } = start();
  addSpace("fresh", main);
  state.spaces.at(-1).active = true;
  state.focus = { space: "api", tab: "api-tab1" };
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
});

test("a space shown a moment after it appears, once its terminal has a folder, is asked about", async () => {
  const { main, src } = repo();
  addSpace("api", src, { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main);
  const pane = state.panes.at(-1);
  pane.cwd = null;
  await look(watcher, cx);
  select("fresh");
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  pane.cwd = main;
  cx.timers[0](cx);
  await settle(cx);
  assert.equal(state.overlays.length, 1);
});

test("no dialog for spaces present when the mod starts, or brought back when a machine's layout loads", async () => {
  const { main } = repo();
  state.machines = [{ name: null, layout: "loading" }];
  addSpace("api", main);
  const { watcher, cx } = start();
  addSpace("again", main, { active: true });
  state.machines = [{ name: null, layout: "ready" }];
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  world();
  addSpace("api", main);
  addSpace("again", main, { active: true });
  const second = start();
  await look(second.watcher, second.cx);
  assert.deepEqual(state.overlays, []);
  assert.deepEqual(state.execs, []);
});

for (const [name, options] of [["more than one tab", { tabs: 2 }], ["more than one terminal", { panes: 2 }]]) {
  test(`a new space that holds ${name} is left as it is with no dialog`, async () => {
    const { main } = repo();
    await asked(main, main, options);
    assert.deepEqual(state.overlays, []);
    assert.deepEqual(state.commands, []);
  });
}

test("a new space whose terminal has a sub-agent, or that holds another terminal with no pane, is left as it is", async () => {
  for (const extra of [{ address: "sub", state: "live", parent: "fresh-t11", labels: {} }, { address: "loose", state: "live", labels: { "herdr.space": "fresh" } }]) {
    world();
    const { main } = repo();
    addSpace("api", main, { active: true });
    const { watcher, cx } = start();
    addSpace("fresh", main, { active: true });
    state.terms.push(extra);
    await look(watcher, cx);
    assert.deepEqual(state.overlays, [], extra.address);
  }
});

test("when the new space or the existing one closes while the dialog is open, the dialog closes itself and nothing moves", async () => {
  for (const gone of ["fresh", "api"]) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    dropSpace(gone);
    view.render(dcx);
    view.close();
    assert.deepEqual(state.closed, ["o-dialog"], gone);
    assert.equal(state.shared[ANSWER].choice, "keep");
    await look(watcher, cx);
    assert.deepEqual(state.commands, []);
    assert.deepEqual(state.notes, []);
  }
});

test("a move asked for after the existing space closed, or after the new space gained a terminal, moves nothing and says so", async () => {
  for (const change of [() => dropSpace("api"), () => state.panes.push({ pane: "fresh-p2", tab: "fresh-tab1", terminal: "fresh-t2", cwd: "/" })]) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    key(view, dcx, "enter");
    change();
    await look(watcher, cx);
    assert.deepEqual(state.commands, []);
    assert.equal(state.notes.length, 1);
    assert.equal(state.notes[0].level, "info");
  }
});

test("a move whose new space closed before it ran does nothing", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  dropSpace("fresh");
  await look(watcher, cx);
  assert.deepEqual(state.commands, []);
  assert.deepEqual(state.notes, []);
});

test("when Herdr does not take the terminal out of the new space, it stays there, shown again, and nothing is kept elsewhere", async () => {
  const { main, src } = repo();
  state.park = false;
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  assert.deepEqual(state.commands.map(([n, a]) => [n, a]), [["space.select", { id: "api" }], ["terminal.park", { terminal: "fresh-t11" }], ["space.select", { id: "fresh" }]]);
  assert.ok(state.panes.some((p) => p.terminal === "fresh-t11"));
  assert.equal(state.focus.space, "fresh");
  assert.equal(state.notes[0].level, "warning");
});

test("when the tab placement fails, the terminal is kept again without a place, and gets a pane", async () => {
  const { main, src } = repo();
  state.keep = false;
  state.keepPlain = true;
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  assert.deepEqual(named("terminal.keep").map(([, a]) => a), [{ terminal: "fresh-t11", place: "tab" }, { terminal: "fresh-t11" }]);
  assert.ok(state.panes.some((p) => p.terminal === "fresh-t11"));
  assert.equal(named("pane.focus").length, 1);
  assert.deepEqual(state.notes, []);
});

test("when no keep gives the terminal a pane, an error notice offers to place it, and nothing ends it", async () => {
  const { main, src } = repo();
  state.keep = false;
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].level, "error");
  assert.deepEqual(state.notes[0].action, { name: "terminal.keep", args: { terminal: "fresh-t11", place: "tab" } });
  assert.ok(!state.commands.some(([n]) => n === "terminal.kill" || n === "pane.close" || n === "space.close"));
});

test("when the existing space closes while the terminal is parked, it is kept in the space shown then", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  const park = runCommand;
  globalThis.host.run = (name, args) => {
    park(name, args);
    if (name === "terminal.park") state.queue.push(() => { dropSpace("api"); select("home"); });
  };
  await look(watcher, cx);
  const pane = state.panes.find((p) => p.terminal === "fresh-t11");
  assert.ok(state.spaces.find((s) => s.id === "home").tabs.some((t) => t.id === pane.tab));
});

test("when the program ends while it is parked, nothing is kept and no notice shows", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  globalThis.host.run = (name, args) => {
    runCommand(name, args);
    if (name === "terminal.park") state.terms.find((t) => t.address === "fresh-t11").state = "finished";
  };
  await look(watcher, cx);
  assert.deepEqual(named("terminal.keep"), []);
  assert.deepEqual(state.notes, []);
});

test("while no space opens, the watcher starts no process, asks for no redraw and runs no command, in draws and timer ticks alike", async () => {
  const { main } = repo();
  addSpace("api", main, { active: true });
  addSpace("web", main);
  const { watcher, cx } = start();
  for (let i = 0; i < 50; i++) {
    watcher.render(cx);
    cx.timers[0](cx);
    select(i % 2 ? "api" : "web");
  }
  await settle(cx);
  assert.deepEqual(state.execs, []);
  assert.equal(cx.notified, 0);
  assert.deepEqual(state.commands.filter(([n]) => n !== "space.select"), []);
  assert.deepEqual(state.overlays, []);
  assert.equal(cx.tasks.length, 0);
});

test("a new space with no other space in its checkout costs one git call, and none in the draws after it", async () => {
  const { wt } = repo();
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", wt, { active: true });
  await look(watcher, cx);
  for (let i = 0; i < 20; i++) await look(watcher, cx);
  assert.equal(state.execs.length, 1);
  assert.equal(cx.notified, 0);
});

test("during herdr-app check the mod starts nothing and draws", () => {
  globalThis.host.checking = () => true;
  const { watcher, cx } = start();
  addSpace("fresh", "/nowhere", { active: true });
  watcher.render(cx);
  assert.deepEqual(cx.timers, []);
  assert.deepEqual(state.execs, []);
});
