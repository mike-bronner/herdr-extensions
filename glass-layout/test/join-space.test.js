import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  herdr: HERDR.map((name) => `export const ${name} = (...a) => { globalThis.counts[${JSON.stringify(name)}] = (globalThis.counts[${JSON.stringify(name)}] ?? 0) + 1; return globalThis.host.${name}(...a); };`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
globalThis.counts = {};

const { default: JoinSpace } = await import("../mods/join-space/main.js");
const { ANSWER, ASKING, MOVING } = await import("../mods/join-space/watch.js");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "join-space-")));
  roots.push(root);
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

let state, clock;

function world() {
  state = {
    spaces: [], panes: [], terms: [], machines: [{ name: null, layout: "ready" }],
    focus: null, win: { active: true, visible: true }, shared: {}, props: null,
    commands: [], overlays: [], closed: [], notes: [], execs: [], queue: [],
    park: true, keep: true, afterExec: null,
  };
  globalThis.counts = {};
}

const select = (id) => {
  for (const s of state.spaces) s.active = s.id === id;
  const space = state.spaces.find((s) => s.id === id);
  if (space) state.focus = { space: id, tab: space.tabs[0].id };
};

function addSpace(id, cwd, { machine = null, active = false, tabs = 1, panes = 1, branch = "topic" } = {}) {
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
  if (space.active && state.spaces.length) select(state.spaces[0].id);
}

const parkNow = (terminal) => {
  const pane = state.panes.find((p) => p.terminal === terminal);
  state.panes = state.panes.filter((p) => p !== pane);
  const space = state.spaces.find((s) => s.tabs.some((t) => t.id === pane.tab));
  if (space && !state.panes.some((p) => space.tabs.some((t) => t.id === p.tab))) dropSpace(space.id);
};

let made = 0;
function runCommand(name, args) {
  state.commands.push([name, args]);
  if (name === "space.select") select(args.id);
  if (name === "terminal.park" && state.park) state.queue.push(() => parkNow(args.terminal));
  if (name === "terminal.keep" && state.keep) state.queue.push(() => {
    const space = state.spaces.find((s) => s.active);
    const tab = `${space.machine ? `${space.machine}/` : ""}kept-tab${++made}`;
    space.tabs.push({ id: tab });
    state.panes.push({ pane: `kept-p${made}`, tab, terminal: args.terminal, cwd: null, branch: null });
  });
  if (name === "space.new") state.queue.push(() => addSpace(`made${++made}`, args.folder, { machine: args.machine || null, active: true }));
}

beforeEach(() => {
  world();
  clock = 1_000_000;
  Date.now = () => clock;
  globalThis.host = {
    checking: () => false,
    closeOverlay: (id) => state.closed.push(id),
    exec: (cmd, args, opts) => {
      state.execs.push({ cmd, args, cwd: opts.cwd, on: opts.on });
      return new Promise((resolve, reject) => execFile(cmd, args, { cwd: opts.cwd, encoding: "utf8" }, (error, stdout, stderr) => {
        state.afterExec?.();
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
    run: (name, args) => runCommand(name, args),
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

async function drive(watcher, cx, times = 4) {
  for (let i = 0; i < times; i++) {
    for (const step of state.queue.splice(0)) step();
    await look(watcher, cx);
  }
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
const click = (view, cx, id) => handler(find(view.render(cx), id), "on_click")({}, cx);
const named = (name) => state.commands.filter(([n]) => n === name);
const paneOf = (terminal) => state.panes.find((p) => p.terminal === terminal);
const spaceOfTab = (tab) => state.spaces.find((s) => s.tabs.some((t) => t.id === tab));

async function asked(cwd, existing, options = {}) {
  addSpace("api", existing);
  addSpace("home", "/nowhere", { active: true, branch: null });
  const run = start();
  addSpace("fresh", cwd, { active: true, ...options });
  await look(run.watcher, run.cx);
  return run;
}

async function moving() {
  const { main, src } = repo();
  const run = await asked(main, src);
  const { view, cx } = dialog();
  key(view, cx, "enter");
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
  const line = texts(find(view.render(dcx), "join-space-line")).join(" ");
  assert.ok(line.includes("api") && line.includes("topic"), line);
  for (let i = 0; i < 5; i++) await look(watcher, cx);
  assert.equal(state.overlays.length, 1);
  assert.deepEqual(state.commands, []);
});

test("with no branch checked out, the dialog names the checkout's folder instead", async () => {
  const { main, src } = repo();
  await asked(main, src, { branch: null });
  const { view, cx } = dialog();
  const line = texts(find(view.render(cx), "join-space-line")).join(" ");
  assert.ok(line.includes("api") && line.includes(main) && !line.includes("topic"), line);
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
  assert.ok(state.execs.length > 0 && state.execs.every((e) => e.on === "box"));
});

test("Enter moves the new terminal into the existing space as a new tab, shows it with the keyboard there, and leaves no empty space", async () => {
  const { watcher, cx } = await moving();
  assert.equal(state.shared[ANSWER].choice, "move");
  assert.deepEqual(state.closed, ["o-dialog"]);
  await drive(watcher, cx);
  assert.deepEqual(state.commands.map(([n]) => n), ["space.select", "terminal.park", "terminal.keep", "tab.select", "pane.focus"]);
  assert.deepEqual(state.commands[0][1], { id: "api" });
  assert.deepEqual(state.commands[1][1], { terminal: "fresh-t11" });
  assert.deepEqual(state.commands[2][1], { terminal: "fresh-t11", place: "tab" });
  const pane = paneOf("fresh-t11");
  assert.equal(spaceOfTab(pane.tab).id, "api");
  assert.deepEqual(state.commands.slice(3).map(([, a]) => a), [{ id: pane.tab }, { pane: pane.pane }]);
  assert.ok(!state.spaces.some((s) => s.id === "fresh"));
  assert.equal(state.shared[MOVING], null);
  assert.deepEqual(state.notes, []);
});

test("the move button and Space on the chosen default move, each answering at the press", async () => {
  for (const press of [(view, cx) => click(view, cx, "join-space-move"), (view, cx) => key(view, cx, "space")]) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    press(view, dcx);
    assert.equal(state.shared[ANSWER]?.choice, "move");
    await drive(watcher, cx);
    assert.equal(named("terminal.keep").length, 1);
  }
});

test("Esc, the keep button, and Tab or an arrow followed by Enter or Space keep the new space, each answering at the press", async () => {
  const presses = [
    (view, cx) => key(view, cx, "escape"),
    (view, cx) => click(view, cx, "join-space-keep"),
    (view, cx) => { key(view, cx, "tab"); key(view, cx, "enter"); },
    (view, cx) => { key(view, cx, "left"); key(view, cx, "space"); },
  ];
  for (const press of presses) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    press(view, dcx);
    assert.equal(state.shared[ANSWER]?.choice, "keep");
    assert.deepEqual(state.closed, ["o-dialog"]);
    await drive(watcher, cx);
    assert.deepEqual(state.commands, []);
  }
});

test("Tab twice comes back to Move, so Enter moves again", async () => {
  const { main, src } = repo();
  await asked(main, src);
  const { view, cx } = dialog();
  key(view, cx, "tab");
  key(view, cx, "shift-tab");
  key(view, cx, "enter");
  assert.equal(state.shared[ANSWER].choice, "move");
});

test("a click beside the dialog keeps the new space, and a kept space is not asked about again", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view } = dialog();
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
  assert.equal(state.shared[ASKING], null);
});

test("an answer handled before a restart moves nothing and says nothing, and one never handled moves nothing and says it was over a minute old", async () => {
  const { main, src } = repo();
  state.shared[ANSWER] = { ask: "older", choice: "move", at: clock - 3_600_000, space: "fresh", name: "fresh", done: true };
  const { watcher, cx } = await asked(main, src);
  await drive(watcher, cx);
  assert.deepEqual(state.commands, []);
  assert.deepEqual(state.notes, []);
  state.shared[ANSWER] = { ...state.shared[ANSWER], ask: "unheard", done: false };
  await drive(watcher, cx);
  assert.deepEqual(state.commands, []);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].level, "info");
  assert.equal(state.notes[0].action, undefined);
});

test("a Move pressed in time but read only after the minute moves nothing, and its notice says so, not that it was pressed late", async () => {
  const { main, src } = repo();
  await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  clock += 11 * 60_000;
  const later = start();
  await drive(later.watcher, later.cx);
  assert.deepEqual(state.commands, []);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].level, "info");
  assert.equal(state.notes[0].action, undefined);
});

test("a Move pressed after the question stopped blocking others still moves, because the answer carries the move", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  clock += 11 * 60_000;
  await look(watcher, cx);
  assert.equal(state.shared[ASKING], null);
  key(view, dcx, "enter");
  await drive(watcher, cx);
  assert.equal(spaceOfTab(paneOf("fresh-t11").tab).id, "api");
  assert.deepEqual(state.notes, []);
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

test("no dialog for a space opened in the background, even when it is shown after the wait", async () => {
  const { main } = repo();
  addSpace("api", main, { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main);
  await look(watcher, cx);
  clock += 6000;
  select("fresh");
  await look(watcher, cx);
  assert.deepEqual(state.overlays, []);
  assert.deepEqual(state.execs, []);
});

test("no dialog while the Herdr window is not the active one, or for a space marked shown that does not have the focus", async () => {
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

test("a space the user looks away from during the git read is asked about when they come back within the wait, and not after it", async () => {
  for (const back of [1000, 6000]) {
    world();
    const { main, src } = repo();
    addSpace("api", src);
    addSpace("home", "/nowhere", { active: true });
    const { watcher, cx } = start();
    addSpace("fresh", main, { active: true });
    state.afterExec = () => { select("home"); state.afterExec = null; };
    await look(watcher, cx);
    assert.deepEqual(state.overlays, []);
    clock += back;
    select("fresh");
    await look(watcher, cx);
    assert.equal(state.overlays.length, back < 5000 ? 1 : 0, String(back));
  }
});

test("no dialog when the existing space closes during the git read", async () => {
  const { main, src } = repo();
  addSpace("api", src);
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { active: true });
  let reads = 0;
  state.afterExec = () => { if (++reads === 2) dropSpace("api"); };
  await look(watcher, cx);
  assert.equal(reads, 2);
  assert.deepEqual(state.overlays, []);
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

test("when this computer's layout loads with no change to the spaces, the next new space is still asked about", async () => {
  const { main, src } = repo();
  state.machines = [{ name: null, layout: "loading" }];
  addSpace("api", src);
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  state.machines = [{ name: null, layout: "ready" }];
  await look(watcher, cx);
  addSpace("fresh", main, { active: true });
  await look(watcher, cx);
  assert.equal(state.overlays.length, 1);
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
    assert.deepEqual(state.closed, ["o-dialog"], gone);
    assert.equal(state.shared[ANSWER].choice, "keep");
    await drive(watcher, cx);
    assert.deepEqual(state.commands, []);
    assert.deepEqual(state.notes, []);
  }
});

test("a move asked for after the existing space closed, the new space gained a terminal, or its terminal changed, moves nothing and names that reason", async () => {
  const changes = [
    [() => dropSpace("api"), /other space closed/],
    [() => state.panes.push({ pane: "fresh-p2", tab: "fresh-tab1", terminal: "fresh-t2", cwd: "/" }), /more than one terminal/],
    [() => { paneOf("fresh-t11").terminal = "fresh-t9"; state.terms.find((t) => t.address === "fresh-t11").state = "finished"; state.terms.push({ address: "fresh-t9", state: "live", labels: {} }); }, /terminal changed/],
  ];
  for (const [change, reason] of changes) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    key(view, dcx, "enter");
    change();
    await drive(watcher, cx);
    assert.deepEqual(state.commands.filter(([n]) => n !== "space.select"), []);
    assert.equal(state.notes.length, 1);
    assert.equal(state.notes[0].level, "info");
  }
});

test("a move whose new space closed before it ran does nothing", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  assert.equal(state.shared[ANSWER].choice, "move");
  dropSpace("fresh");
  await drive(watcher, cx);
  assert.deepEqual(state.commands, []);
  assert.deepEqual(state.notes, []);
});

test("a park that applies after the minute is followed by one notice that offers the terminal, with no keep, and a park that never applies ends quietly after five minutes", async () => {
  state.park = false;
  const { watcher, cx } = await moving();
  await drive(watcher, cx);
  clock += 90_000;
  await drive(watcher, cx);
  assert.notEqual(state.shared[MOVING], null);
  parkNow("fresh-t11");
  await drive(watcher, cx);
  assert.equal(state.shared[MOVING], null);
  assert.deepEqual(named("terminal.keep"), []);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].level, "warning");
  assert.deepEqual(state.notes[0].action, { name: "terminal.peek", args: { terminal: "fresh-t11" } });

  world();
  state.park = false;
  const second = await moving();
  await drive(second.watcher, second.cx);
  clock += 301_000;
  await drive(second.watcher, second.cx);
  assert.equal(state.shared[MOVING], null);
  assert.ok(paneOf("fresh-t11"));
  assert.deepEqual(state.notes, []);
});

test("while a late park is awaited after the minute, another new space is asked about", async () => {
  state.park = false;
  const { main, src, wt } = repo();
  addSpace("w1", wt);
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await drive(watcher, cx);
  clock += 61_000;
  addSpace("w2", wt, { active: true });
  await look(watcher, cx);
  assert.notEqual(state.shared[MOVING], null);
  assert.equal(state.overlays.length, 2);
  assert.equal(state.overlays[1].props.target, "w1");
});

test("a terminal found without a pane after the minute gets one notice and no attempt, whichever space is shown", async () => {
  for (const shown of ["home", "box/far"]) {
    world();
    state.machines.push({ name: "box", layout: "ready" });
    addSpace("far", "/", { machine: "box" });
    state.park = false;
    const { watcher, cx } = await moving();
    await look(watcher, cx);
    parkNow("fresh-t11");
    select(shown);
    clock += 61_000;
    const later = start();
    const before = state.commands.length;
    await drive(later.watcher, later.cx);
    assert.deepEqual(state.commands.slice(before), [], shown);
    assert.equal(state.focus.space, shown);
    assert.equal(state.notes.length, 1, shown);
    assert.deepEqual(state.notes[0].action, { name: "terminal.peek", args: { terminal: "fresh-t11" } });
    assert.equal(state.shared[MOVING], null);
  }
});

test("when keeps give no pane, the mod tries three times in all, then one notice offers to show the terminal, the move ends, and nothing ends the terminal", async () => {
  state.keep = false;
  const { watcher, cx } = await moving();
  await drive(watcher, cx);
  assert.equal(named("terminal.keep").length, 1);
  for (let i = 0; i < 4; i++) {
    clock += 10_000;
    await drive(watcher, cx);
  }
  assert.equal(named("terminal.keep").length, 3);
  assert.equal(state.notes.length, 1);
  assert.deepEqual(state.notes[0].action, { name: "terminal.peek", args: { terminal: "fresh-t11" } });
  assert.equal(state.shared[MOVING], null);
  clock += 60_000;
  await drive(watcher, cx);
  assert.equal(named("terminal.keep").length, 3);
  assert.equal(state.notes.length, 1);
  assert.ok(!state.commands.some(([n]) => n === "terminal.kill" || n === "pane.close" || n === "space.close"));
});

test("a keep retry shows the existing space again only while the choice is fresh", async () => {
  state.keep = false;
  const { watcher, cx } = await moving();
  await drive(watcher, cx);
  select("home");
  clock += 10_000;
  await drive(watcher, cx);
  assert.equal(state.focus.space, "api");
  assert.equal(named("space.select").length, 2);
});

test("the stranded notice still offers the terminal when its machine has no space left, and a terminal that ended or has a pane gets no notice", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  state.keep = false;
  const { main, src } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  for (const step of state.queue.splice(0)) step();
  dropSpace("box/api");
  globalThis.host.run = (name, args) => { state.commands.push([name, args]); if (name === "space.select") select(args.id); };
  clock += 61_000;
  await drive(watcher, cx);
  assert.equal(state.notes.length, 1);
  assert.deepEqual(state.notes[0].action, { name: "terminal.peek", args: { terminal: "box/fresh-t11" } });
  for (const end of [() => { state.terms.find((t) => t.address === "fresh-t11").state = "finished"; }, () => state.panes.push({ pane: "x", tab: "home-tab1", terminal: "fresh-t11", cwd: null })]) {
    world();
    state.park = false;
    const run = await moving();
    await look(run.watcher, run.cx);
    parkNow("fresh-t11");
    end();
    clock += 61_000;
    await drive(run.watcher, run.cx);
    assert.deepEqual(state.notes, []);
    assert.equal(state.shared[MOVING], null);
  }
});

test("a resumed move whose terminal got its pane in another tab after the minute ends without taking the keyboard or the shown space", async () => {
  const run = await moving();
  await look(run.watcher, run.cx);
  for (const step of state.queue.splice(0)) step();
  await look(run.watcher, run.cx);
  const queued = state.queue.splice(0);
  for (const step of queued) step();
  select("home");
  clock += 61_000;
  const later = start();
  await drive(later.watcher, later.cx);
  assert.deepEqual(named("tab.select"), []);
  assert.deepEqual(named("pane.focus"), []);
  assert.equal(state.focus.space, "home");
  assert.equal(state.shared[MOVING], null);
});

async function remoteMove() {
  state.machines.push({ name: "box", layout: "ready" });
  const { main, src, wt } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("w1", wt);
  addSpace("home", "/nowhere", { active: true });
  const run = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(run.watcher, run.cx);
  const { view, cx } = dialog();
  key(view, cx, "enter");
  await look(run.watcher, run.cx);
  return { ...run, wt };
}

test("a move whose machine drops before the park was seen waits for it, and once it is back a terminal with no pane gets the notice", async () => {
  const { watcher, cx } = await remoteMove();
  for (const step of state.queue.splice(0)) step();
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];
  clock += 120_000;
  await drive(watcher, cx);
  assert.notEqual(state.shared[MOVING], null);
  assert.deepEqual(state.notes, []);
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  await drive(watcher, cx);
  assert.equal(state.shared[MOVING], null);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].action.name, "terminal.peek");
  assert.deepEqual(named("terminal.keep"), []);
});

test("a move whose machine stays offline, is removed or keeps loading ends after five minutes with a warning that offers no click, and other new spaces are asked about meanwhile", async () => {
  for (const gone of [[{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }], [{ name: null, layout: "ready" }], [{ name: null, layout: "ready" }, { name: "box", layout: "loading" }]]) {
    world();
    const { watcher, cx, wt } = await remoteMove();
    state.machines = gone;
    clock += 61_000;
    addSpace("w2", wt, { active: true });
    await look(watcher, cx);
    assert.equal(state.overlays.length, 2);
    assert.equal(state.overlays[1].props.target, "w1");
    assert.notEqual(state.shared[MOVING], null);
    clock += 240_000;
    await look(watcher, cx);
    assert.equal(state.shared[MOVING], null);
    assert.equal(state.notes.length, 1);
    assert.equal(state.notes[0].level, "warning");
    assert.equal(state.notes[0].action, undefined);
  }
});

test("a Move heard while the new space's machine is still loading waits for it within the minute, and says nothing moved after it", async () => {
  for (const wait of [30_000, 61_000]) {
    world();
    state.machines.push({ name: "box", layout: "ready" });
    const { main, src } = repo();
    addSpace("api", src, { machine: "box" });
    addSpace("home", "/nowhere", { active: true });
    const { watcher, cx } = start();
    addSpace("fresh", main, { machine: "box", active: true });
    await look(watcher, cx);
    const { view, cx: dcx } = dialog();
    key(view, dcx, "enter");
    state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "loading" }];
    await look(watcher, cx);
    assert.deepEqual(state.commands, []);
    assert.equal(state.shared[ANSWER].done, undefined);
    clock += wait;
    state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
    await drive(watcher, cx);
    if (wait < 60_000) assert.equal(spaceOfTab(paneOf("box/fresh-t11").tab).id, "box/api");
    else {
      assert.deepEqual(state.commands, []);
      assert.equal(state.notes.length, 1);
      assert.equal(state.notes[0].level, "info");
    }
  }
});

test("a Move heard 50 seconds after the press still moves, and its minute counts from the press, so the rescue ends ten seconds later", async () => {
  const { main, src } = repo();
  await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  clock += 50_000;
  state.keep = false;
  const later = start();
  await drive(later.watcher, later.cx);
  assert.equal(named("terminal.park").length, 1);
  assert.equal(named("terminal.keep").length, 1);
  clock += 11_000;
  await drive(later.watcher, later.cx);
  assert.equal(named("terminal.keep").length, 1);
  assert.equal(state.shared[MOVING], null);
  assert.equal(state.notes.length, 1);
});

test("a late answer for a space that has closed shows no notice", async () => {
  const { main, src } = repo();
  await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  dropSpace("fresh");
  clock += 120_000;
  const later = start();
  await drive(later.watcher, later.cx);
  assert.deepEqual(state.notes, []);
  assert.deepEqual(state.commands, []);
});

test("a newer move ends an older one, with the notice only when the older terminal has no pane", async () => {
  for (const stranded of [true, false]) {
    world();
    const { main, src } = repo();
    const { watcher, cx } = await asked(main, src);
    state.shared[MOVING] = { terminal: "old-t1", tab: "old-tab", space: "old", target: "api", machine: null, top: main, name: "old", at: clock - 70_000, tries: 0, triedAt: null, made: false, opened: false };
    state.terms.push({ address: "old-t1", state: "live", labels: {} });
    if (!stranded) state.panes.push({ pane: "old-p", tab: "old-tab", terminal: "old-t1", cwd: main });
    const { view, cx: dcx } = dialog();
    key(view, dcx, "enter");
    await look(watcher, cx);
    assert.equal(state.shared[MOVING].terminal, "fresh-t11");
    assert.equal(state.notes.length, stranded ? 1 : 0, String(stranded));
  }
});

test("while a move is fresh, a new space that waits to be asked runs no git on later checks", async () => {
  const { wt } = repo();
  addSpace("w1", wt);
  const { watcher, cx } = await moving();
  state.park = false;
  await look(watcher, cx);
  const execs = state.execs.length;
  addSpace("w2", wt, { active: true });
  for (let i = 0; i < 4; i++) {
    clock += 1000;
    await look(watcher, cx);
  }
  assert.equal(state.execs.length, execs);
});

test("a question whose dialog stops showing it is alive expires after ten seconds, and one that keeps beating stays", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { cx: dcx } = dialog();
  for (let i = 0; i < 5; i++) {
    clock += 3000;
    dcx.timers[0](dcx);
    await look(watcher, cx);
  }
  assert.notEqual(state.shared[ASKING], null);
  clock += 11_000;
  await look(watcher, cx);
  assert.equal(state.shared[ASKING], null);
});

test("when the existing space closes while the terminal has no pane, it is kept in a space on its own machine, the shown one when it is there", async () => {
  const cases = [
    { shown: "home", want: "home" },
    { shown: "box/far", want: "home" },
  ];
  for (const { shown, want } of cases) {
    world();
    state.machines.push({ name: "box", layout: "ready" });
    const { main, src } = repo();
    addSpace("far", "/", { machine: "box" });
    const { watcher, cx } = await asked(main, src);
    const { view, cx: dcx } = dialog();
    key(view, dcx, "enter");
    await look(watcher, cx);
    for (const step of state.queue.splice(0)) step();
    dropSpace("api");
    select(shown);
    await drive(watcher, cx);
    assert.equal(spaceOfTab(paneOf("fresh-t11").tab).id, want, shown);
  }
});

test("when no space is left on the terminal's machine, one new space opens in its checkout and the terminal is kept there at once", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  const { main, src } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  for (const step of state.queue.splice(0)) step();
  dropSpace("box/api");
  await drive(watcher, cx, 6);
  assert.deepEqual(named("space.new").map(([, a]) => a), [{ machine: "box", folder: main, focus: true }]);
  const space = spaceOfTab(paneOf("box/fresh-t11").tab);
  assert.equal(space.machine, "box");
  assert.equal(named("terminal.keep").length, 1);
});

test("a new space that never appears is asked for once, and after three tries one notice offers the terminal and the move ends", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  const { main, src } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  for (const step of state.queue.splice(0)) step();
  dropSpace("box/api");
  globalThis.host.run = (name, args) => { state.commands.push([name, args]); if (name === "space.select") select(args.id); };
  for (let i = 0; i < 5; i++) {
    await look(watcher, cx);
    clock += 10_000;
  }
  assert.equal(named("space.new").length, 1);
  assert.equal(state.notes.length, 1);
  assert.equal(state.shared[MOVING], null);
});

test("when the program ends while it has no pane, or after a keep was asked, nothing more is asked and no notice shows", async () => {
  for (const when of ["parked", "kept"]) {
    world();
    state.keep = when !== "kept";
    const { watcher, cx } = await moving();
    await look(watcher, cx);
    for (const step of state.queue.splice(0)) step();
    if (when === "kept") await look(watcher, cx);
    state.terms.find((t) => t.address === "fresh-t11").state = "finished";
    clock += 20_000;
    await drive(watcher, cx);
    assert.equal(named("terminal.keep").length, when === "kept" ? 1 : 0, when);
    assert.equal(state.shared[MOVING], null);
    assert.deepEqual(state.notes, []);
  }
});

test("a reload of the mod at any step of the move still ends with the terminal in a tab of the existing space", async () => {
  const steps = [
    ["after the answer, before the watcher heard it", async () => {}],
    ["after the park was asked", async ({ watcher, cx }) => { await look(watcher, cx); }],
    ["while the terminal has no pane", async ({ watcher, cx }) => { await look(watcher, cx); for (const step of state.queue.splice(0)) step(); }],
    ["after the keep was asked", async ({ watcher, cx }) => { await look(watcher, cx); for (const step of state.queue.splice(0)) step(); await look(watcher, cx); }],
  ];
  for (const [name, before] of steps) {
    world();
    const run = await moving();
    await before(run);
    const queued = state.queue.splice(0);
    const fresh = start();
    for (const step of queued) step();
    await drive(fresh.watcher, fresh.cx);
    const pane = paneOf("fresh-t11");
    assert.ok(pane, name);
    assert.equal(spaceOfTab(pane.tab).id, "api", name);
    assert.equal(named("terminal.keep").length, 1, name);
    assert.equal(named("pane.focus").length, 1, name);
    assert.equal(state.shared[MOVING], null, name);
  }
});

test("a move found at a start before the terminal's machine has loaded waits for it, and then ends in a tab of the existing space", async () => {
  const run = await moving();
  await look(run.watcher, run.cx);
  for (const step of state.queue.splice(0)) step();
  const live = state.terms, shown = state.spaces;
  state.machines = [{ name: null, layout: "loading" }];
  state.terms = [];
  state.spaces = [];
  const fresh = start();
  await drive(fresh.watcher, fresh.cx);
  assert.deepEqual(state.commands.filter(([n]) => n !== "space.select" && n !== "terminal.park"), []);
  assert.notEqual(state.shared[MOVING], null);
  state.machines = [{ name: null, layout: "ready" }];
  state.terms = live;
  state.spaces = shown;
  await drive(fresh.watcher, fresh.cx);
  assert.equal(spaceOfTab(paneOf("fresh-t11").tab).id, "api");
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
  assert.deepEqual(state.commands, []);
  assert.deepEqual(state.overlays, []);
  assert.equal(cx.tasks.length, 0);
});

test("with 20 spaces and 25 terminals and no space opening, a check reads only the check flag, the space list, the machines and three shared values", () => {
  for (let i = 0; i < 20; i++) addSpace(`s${i}`, `/work/${i}`, { panes: i < 5 ? 2 : 1, active: i === 0 });
  assert.equal(state.terms.length, 25);
  const { watcher, cx } = start();
  globalThis.counts = {};
  for (let i = 0; i < 100; i++) watcher.render(cx);
  assert.deepEqual(globalThis.counts, { checking: 100, spaces: 100, machines: 100, shared: 300 });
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

test("after a stall that let the watcher drop an open question, the dialog's next beat holds it again, so no second dialog opens", async () => {
  const { main, src, wt } = repo();
  addSpace("w1", wt);
  const { watcher, cx } = await asked(main, src);
  const { cx: dcx } = dialog();
  clock += 30_000;
  await look(watcher, cx);
  assert.equal(state.shared[ASKING], null);
  dcx.timers[0](dcx);
  assert.equal(state.shared[ASKING].ask, state.overlays[0].props.ask);
  addSpace("w2", wt, { active: true });
  await look(watcher, cx);
  assert.equal(state.overlays.length, 1);
});

test("a dialog's beat does not renew a question that belongs to another dialog", async () => {
  const { main, src } = repo();
  await asked(main, src);
  const { cx: dcx } = dialog();
  state.shared[ASKING] = { ask: "another", at: clock - 5000 };
  clock += 3000;
  dcx.timers[0](dcx);
  assert.deepEqual(state.shared[ASKING], { ask: "another", at: clock - 8000 });
});

test("a Move waiting for a loading machine holds back new questions, so no other answer replaces it, and it moves once the machine is ready", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  const { main, src, wt } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("w1", wt);
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "loading" }];
  clock += 15_000;
  await look(watcher, cx);
  assert.equal(state.shared[ASKING], null);
  addSpace("w2", wt, { active: true });
  await look(watcher, cx);
  assert.equal(state.overlays.length, 1);
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  await drive(watcher, cx);
  assert.equal(spaceOfTab(paneOf("box/fresh-t11").tab).id, "box/api");
});

test("after a restart long past the press, a loading machine gets two minutes to load before the warning, and is judged as usual when it loads in time", async () => {
  for (const loads of [true, false]) {
    world();
    state.keep = false;
    const { watcher, cx } = await remoteMove();
    for (const step of state.queue.splice(0)) step();
    await look(watcher, cx);
    state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "loading" }];
    clock += 360_000;
    const later = start();
    await drive(later.watcher, later.cx);
    clock += 100_000;
    await drive(later.watcher, later.cx);
    assert.deepEqual(state.notes, [], String(loads));
    assert.notEqual(state.shared[MOVING], null);
    if (loads) state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
    clock += 21_000;
    await drive(later.watcher, later.cx);
    assert.equal(state.shared[MOVING], null);
    assert.equal(state.notes.length, 1);
    assert.equal(state.notes[0].action?.name, loads ? "terminal.peek" : undefined);
  }
});

test("a keep sent just before the minute ends gets its ten seconds, so a pane that lands then gets no warning", async () => {
  for (const lands of [true, false]) {
    world();
    state.keep = false;
    const { watcher, cx } = await moving();
    await look(watcher, cx);
    for (const step of state.queue.splice(0)) step();
    clock += 55_000;
    await look(watcher, cx);
    assert.equal(named("terminal.keep").length, 1);
    clock += 6000;
    await look(watcher, cx);
    assert.deepEqual(state.notes, []);
    if (lands) {
      state.keep = true;
      runCommand("terminal.keep", { terminal: "fresh-t11", place: "tab" });
      state.commands.pop();
    }
    clock += 5000;
    await drive(watcher, cx);
    assert.equal(state.shared[MOVING], null);
    assert.equal(state.notes.length, lands ? 0 : 1, String(lands));
    assert.deepEqual(named("pane.focus"), []);
  }
});

test("after the third try the move waits the full ten seconds before it ends", async () => {
  state.keep = false;
  const { watcher, cx } = await moving();
  await drive(watcher, cx);
  clock += 10_000;
  await drive(watcher, cx);
  clock += 10_000;
  await drive(watcher, cx);
  assert.equal(named("terminal.keep").length, 3);
  clock += 9000;
  await drive(watcher, cx);
  assert.notEqual(state.shared[MOVING], null);
  assert.deepEqual(state.notes, []);
  clock += 1000;
  await drive(watcher, cx);
  assert.equal(state.shared[MOVING], null);
  assert.equal(state.notes.length, 1);
});

test("after the minute, a terminal whose machine has no space left gets neither a new space nor a keep, only the notice", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  state.park = false;
  const { main, src } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "enter");
  await look(watcher, cx);
  parkNow("box/fresh-t11");
  dropSpace("box/api");
  clock += 61_000;
  await drive(watcher, cx);
  assert.deepEqual(named("space.new"), []);
  assert.deepEqual(named("terminal.keep"), []);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].action.name, "terminal.peek");
});

test("a Move that arrives during another new space's git read holds back its dialog, and that space is asked about once the answer is handled", async () => {
  state.machines.push({ name: "box", layout: "ready" });
  const { main, src, wt } = repo();
  addSpace("api", src, { machine: "box" });
  addSpace("w1", wt);
  addSpace("home", "/nowhere", { active: true });
  const { watcher, cx } = start();
  addSpace("fresh", main, { machine: "box", active: true });
  await look(watcher, cx);
  const { view, cx: dcx } = dialog();
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "loading" }];
  state.shared[ASKING] = null;
  addSpace("w2", wt, { active: true });
  state.afterExec = () => { state.afterExec = null; key(view, dcx, "enter"); };
  await look(watcher, cx);
  assert.equal(state.shared[ANSWER].choice, "move");
  assert.equal(state.shared[ANSWER].done, undefined);
  assert.equal(state.overlays.length, 1);
  dropSpace("box/api");
  state.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  await look(watcher, cx);
  assert.equal(state.shared[ANSWER].done, true);
  assert.equal(state.shared[MOVING], undefined);
  select("w2");
  await look(watcher, cx);
  assert.equal(state.overlays.length, 2);
  assert.equal(state.overlays[1].props.space, "w2");
});

test("the beat of a dialog that was already answered does not write its question back", async () => {
  const { main, src } = repo();
  const { watcher, cx } = await asked(main, src);
  const { view, cx: dcx } = dialog();
  key(view, dcx, "escape");
  await look(watcher, cx);
  assert.equal(state.shared[ASKING], null);
  clock += 3000;
  dcx.timers[0](dcx);
  assert.equal(state.shared[ASKING], null);
});
