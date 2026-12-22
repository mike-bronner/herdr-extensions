import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync, existsSync } from "node:fs";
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

const element = `const el = (kind, arg) => {
  const node = { kind, arg, kids: [], ids: [], calls: [] };
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      t.calls.push([name, ...a]);
      if (name === "id") t.ids.push(a[0]);
      if (name === "child") t.kids.push(a[0]);
      if (name === "children") t.kids.push(...a[0]);
      if (name === "when" && a[0]) return a[1](e);
      return e;
    };
  } });
  return e;
};`;
const HERDR = ["run", "props", "closeOverlay", "openOverlay", "theme", "spaces", "panes", "terminals", "focused", "checking", "notify", "home", "exec", "keys", "window"];
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex');`,
  herdr: HERDR.map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: CloseTab, losses } = await import("../mods/close-tab/main.js");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "close-tab-")));
  const main = join(root, "main");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  writeFileSync(join(main, "readme"), "one\n");
  git(main, "add", "readme");
  git(main, "commit", "-qm", "one");
  const wt = join(root, "wt");
  git(main, "worktree", "add", "-q", "-b", "feature", wt);
  return { root, main, wt };
}

const listed = (main) => git(main, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
const branches = (main) => git(main, "branch", "--format=%(refname:short)").split("\n");

let host, commands, closed, notes, calls, live;

function reset({ folder, machine = null, tabs = 1, extra = [] } = {}) {
  commands = [];
  closed = [];
  notes = [];
  calls = [];
  const at = machine ? `${machine}/` : "";
  live = [{ address: `${at}t1`, state: "live", cwd: folder, labels: { "herdr.space": "s1" } }];
  const space = { id: `${at}s1`, name: "feature", machine, tabs: Array.from({ length: tabs }, (_, i) => ({ id: `${at}tab${i + 1}` })) };
  host = {
    space,
    spaces: () => [space, ...extra.map((s) => s.space)].filter((s) => !s.gone),
    panes: () => [{ pane: "p1", tab: `${at}tab1`, terminal: `${at}t1`, cwd: folder }, ...extra.flatMap((s) => s.panes)],
    terminals: () => live,
    run: (name, args) => {
      commands.push([name, args]);
      if (name === "space.close") {
        space.gone = true;
        host.onSpaceClose?.();
        setTimeout(() => { for (const t of live) if (t.address === `${at}t1`) t.state = "finished"; }, 120);
      }
    },
    props: () => ({ overlay: "o1", tab: `${at}tab1` }),
    closeOverlay: (id) => closed.push(id),
    openOverlay: () => {},
    theme: () => new Proxy({}, { get: (_t, name) => `#${String(name)}` }),
    focused: () => ({ space: `${at}s1`, tab: `${at}tab1` }),
    checking: () => false,
    notify: (n) => notes.push(n),
    home: () => "/nowhere",
    keys: () => [],
    window: () => ({ platform: "macos" }),
    exec: (cmd, args, opts) => {
      calls.push({ args, on: opts.on, terminals: live.map((t) => t.state) });
      return new Promise((resolve, reject) => execFile(cmd, args, { cwd: opts.cwd, encoding: "utf8" }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") return reject(error);
        resolve({ code: error ? error.code : 0, stdout, stderr });
      }));
    },
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function makeCx() {
  const cx = {
    tasks: [],
    notify() {},
    stop_propagation() {},
    focus_handle: () => ({ focus() {} }),
    spawn: (task) => { cx.tasks.push(task(cx)); },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  return cx;
}

async function settle(cx) {
  for (let seen = 0; seen < cx.tasks.length; seen = cx.tasks.length) await Promise.all(cx.tasks.slice(seen));
}

async function open(cx = makeCx()) {
  const dialog = new CloseTab();
  dialog.init(null, cx);
  await settle(cx);
  return { dialog, cx };
}

function find(node, id) {
  if (node?.ids?.includes(id)) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));
const handler = (node, name) => node?.calls.find(([call]) => call === name)?.[1];
const buttons = (root) => ["delete", "cancel", "close"].filter((id) => find(root, id));
const clickable = (root) => buttons(root).filter((id) => handler(find(root, id), "on_click"));
const key = (dialog, cx, keystroke) => handler(dialog.render(cx), "on_key_down")({ keystroke, key: keystroke }, cx);
const click = (dialog, cx, id) => handler(find(dialog.render(cx), id), "on_click")({}, cx);
const removes = () => calls.filter((c) => c.args[0] === "worktree" && c.args[1] === "remove");

test("the last tab of a space in a linked worktree offers cancel, close only, and close and delete the worktree", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.deepEqual(clickable(dialog.render(cx)), ["delete", "cancel", "close"]);
});

test("Enter closes the space only and leaves the worktree", async () => {
  const { main, wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  key(dialog, cx, "enter");
  assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);
  assert.deepEqual(closed, ["o1"]);
  assert.ok(listed(main).includes(wt));
});

test("Escape cancels with nothing closed", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  key(dialog, cx, "escape");
  assert.deepEqual(commands, []);
  assert.deepEqual(closed, ["o1"]);
});

test("Tab, Shift-Tab and the arrows move between the choices, and Space presses the one they reach", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  let { dialog, cx } = await open();
  key(dialog, cx, "shift-tab");
  key(dialog, cx, "space");
  assert.deepEqual([commands, closed], [[], ["o1"]]);

  ({ dialog, cx } = await open());
  for (const k of ["tab", "right", "left", "left"]) key(dialog, cx, k);
  key(dialog, cx, "space");
  assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);

  commands = [];
  ({ dialog, cx } = await open());
  key(dialog, cx, "tab");
  key(dialog, cx, "space");
  await settle(cx);
  assert.equal(commands[0][0], "space.close");
  assert.ok(!existsSync(wt));
});

test("Cmd-W opens the dialog with no props and acts on the focused tab", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  host.props = () => ({ overlay: "o1" });
  const { dialog, cx } = await open();
  key(dialog, cx, "enter");
  assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);
});

test("a tab that is not the last one closes at once, with no question and no git check", async () => {
  const { wt } = repo();
  reset({ folder: wt, tabs: 2 });
  await open();
  assert.deepEqual(commands, [["tab.close", { id: "tab1" }]]);
  assert.deepEqual(closed, ["o1"]);
  assert.deepEqual(calls, []);
});

test("the last tab of a main checkout, or of a folder outside git, gets the plain question", async () => {
  const { root, main } = repo();
  for (const folder of [main, root]) {
    reset({ folder });
    const { dialog, cx } = await open();
    assert.deepEqual(buttons(dialog.render(cx)), ["cancel", "close"], folder);
    key(dialog, cx, "enter");
    assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]], folder);
  }
});

test("a git check that hangs or fails leaves the plain question, and Enter still closes", async () => {
  const { wt } = repo();
  for (const exec of [() => new Promise(() => {}), async () => { throw new Error("unreachable"); }, async () => ({ code: 128, stdout: "", stderr: "fatal" })]) {
    reset({ folder: wt });
    host.exec = exec;
    const cx = makeCx();
    const dialog = new CloseTab();
    dialog.init(null, cx);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(buttons(dialog.render(cx)), ["cancel", "close"]);
    key(dialog, cx, "enter");
    assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);
  }
});

test("close and delete on a clean worktree closes the space, waits for its programs, removes the folder and its record, and keeps the branch", async () => {
  const { main, wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, [["space.close", { id: "s1", confirmed: true }]]);
  assert.deepEqual(removes().map((c) => c.args), [["worktree", "remove", wt]]);
  assert.deepEqual(removes()[0].terminals, ["finished"]);
  assert.ok(!existsSync(wt));
  assert.ok(!listed(main).includes(wt));
  assert.ok(branches(main).includes("feature"));
  assert.ok(!calls.some((c) => c.args.includes("branch")));
  assert.deepEqual(closed, ["o1"]);
});

test("a space on another machine runs every git command there and deletes the same way", async () => {
  const { main, wt } = repo();
  reset({ folder: wt, machine: "vps" });
  const { dialog, cx } = await open();
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, [["space.close", { id: "vps/s1", confirmed: true }]]);
  assert.ok(calls.length > 0 && calls.every((c) => c.on === "vps"));
  assert.ok(!listed(main).includes(wt));
  assert.ok(branches(main).includes("feature"));
});

test("uncommitted and untracked files are named, and go only once that warning was on screen", async () => {
  const { main, wt } = repo();
  writeFileSync(join(wt, "readme"), "changed\n");
  writeFileSync(join(wt, "notes"), "new\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.found = null;
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(join(wt, "notes")));
  const shown = texts(dialog.render(cx)).join("\n");
  assert.match(shown, /readme/);
  assert.match(shown, /notes/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.equal(commands[0][0], "space.close");
  assert.ok(!existsSync(wt));
  assert.ok(branches(main).includes("feature"));
});

test("work that appears after the warning was drawn is named and stops the delete until confirmed", async () => {
  const { wt } = repo();
  writeFileSync(join(wt, "first"), "1\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.render(cx);
  writeFileSync(join(wt, "second"), "2\n");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.match(texts(dialog.render(cx)).join("\n"), /second/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

test("work that appears while the space's programs stop keeps the worktree until confirmed", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  host.onSpaceClose = () => writeFileSync(join(wt, "late"), "late\n");
  const { dialog, cx } = await open();
  dialog.render(cx);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.equal(removes().length, 0);
  assert.ok(existsSync(join(wt, "late")));
  const shown = texts(dialog.render(cx)).join("\n");
  assert.match(shown, /late/);
  assert.deepEqual(buttons(dialog.render(cx)), ["delete", "cancel"]);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

test("commits on no branch in a detached worktree are named", async () => {
  const { wt } = repo();
  git(wt, "checkout", "-q", "--detach");
  git(wt, "commit", "-q", "--allow-empty", "-m", "lonely");
  reset({ folder: wt });
  const { dialog } = await open();
  assert.equal(dialog.found.loose.length, 1);
  assert.equal(losses(dialog.found).length, 1);
});

test("unpushed submodule commits are named and go only after confirmation", async () => {
  const { root, main, wt: unused } = repo();
  git(main, "worktree", "remove", unused);
  const sub = join(root, "sub");
  execFileSync("git", ["init", "-q", "-b", "main", sub]);
  git(sub, "commit", "-q", "--allow-empty", "-m", "base");
  git(main, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "lib");
  git(main, "commit", "-qm", "add lib");
  const wt = join(root, "wt2");
  git(main, "worktree", "add", "-q", "-b", "two", wt);
  git(wt, "-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init");
  git(join(wt, "lib"), "commit", "-q", "--allow-empty", "-m", "only here");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.match(texts(dialog.render(cx)).join("\n"), /\blib\b/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
  assert.ok(removes()[0].args.includes("--force"));
  assert.ok(branches(main).includes("two"));
});

test("a locked worktree stays, with the lock's reason on screen and on a press", async () => {
  const { main, wt } = repo();
  git(main, "worktree", "lock", "--reason", "on a drive", wt);
  reset({ folder: wt });
  let { dialog, cx } = await open();
  let root = dialog.render(cx);
  assert.ok(!clickable(root).includes("delete"));
  assert.match(texts(root).join("\n"), /on a drive/);

  git(main, "worktree", "unlock", wt);
  ({ dialog, cx } = await open());
  dialog.render(cx);
  git(main, "worktree", "lock", "--reason", "late lock", wt);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(wt));
  assert.match(texts(dialog.render(cx)).join("\n"), /late lock/);
});

test("a worktree that another space or a terminal outside this space is in stays, with the reason", async () => {
  const { wt } = repo();
  const other = { space: { id: "s2", name: "review", machine: null, tabs: [{ id: "tab9" }] }, panes: [{ pane: "p9", tab: "tab9", terminal: "t9", cwd: join(wt) }] };
  reset({ folder: wt, extra: [other] });
  let { dialog, cx } = await open();
  let root = dialog.render(cx);
  assert.ok(!clickable(root).includes("delete"));
  assert.match(texts(root).join("\n"), /review/);

  reset({ folder: wt });
  ({ dialog, cx } = await open());
  const press = handler(find(dialog.render(cx), "delete"), "on_click");
  live.push({ address: "t7", state: "live", cwd: wt, labels: {} });
  press({}, cx);
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(wt));
  assert.match(texts(dialog.render(cx)).join("\n"), /t7/);
});

test("a sub-agent of the closing space does not count as another user", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  live.push({ address: "t2", state: "live", cwd: wt, parent: "t1" });
  const realRun = host.run;
  host.run = (name, args) => { realRun(name, args); if (name === "space.close") setTimeout(() => { live[1].state = "finished"; }, 120); };
  const { dialog, cx } = await open();
  assert.ok(clickable(dialog.render(cx)).includes("delete"));
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

test("the main checkout is never removed, even if a press reaches it", async () => {
  const { main, wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.target = { ...dialog.target, top: main };
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.deepEqual(removes(), []);
  assert.ok(existsSync(join(main, ".git")));
  assert.ok(dialog.error);
  assert.ok(texts(dialog.render(cx)).includes(dialog.error));
});

test("programs that do not stop keep the worktree, and say so", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  host.run = (name, args) => commands.push([name, args]);
  const { dialog, cx } = await open();
  let clock = Date.now();
  const realNow = Date.now;
  Date.now = () => clock;
  cx.sleep = async () => { clock += 1000; };
  try {
    click(dialog, cx, "delete");
    await settle(cx);
  } finally {
    Date.now = realNow;
  }
  assert.equal(commands[0][0], "space.close");
  assert.deepEqual(removes(), []);
  assert.ok(existsSync(wt));
  assert.ok(dialog.error);
  assert.ok(texts(dialog.render(cx)).includes(dialog.error));
});

test("a dialog closed before the deletion ran tells the person the worktree stays", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.busy = true;
  await dialog.close(cx);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /wt/);
});

test("herdr-app check renders the dialog without closing any tab or running git", async () => {
  for (const tabs of [1, 2]) {
    const { wt } = repo();
    reset({ folder: wt, tabs });
    host.checking = () => true;
    host.props = () => null;
    const { dialog, cx } = await open();
    dialog.render(cx);
    assert.deepEqual([commands, closed, calls], [[], [], []]);
  }
});
