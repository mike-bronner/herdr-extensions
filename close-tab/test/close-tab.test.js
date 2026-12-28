import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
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
  globalThis.built = (globalThis.built ?? 0) + 1;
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
const HERDR = ["run", "props", "closeOverlay", "openOverlay", "theme", "spaces", "panes", "terminals", "focused", "checking", "notify", "home", "exec", "keys", "window", "shared", "hc"];
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path); export const uniform_list = (id, count, key, rows) => { const e = el('uniform_list', id); e.ids.push(id); e.count = count; e.rows = rows; return e; };`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex'); export const Scrollbar = { vertical: (id) => el('scrollbar', id) };`,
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
      if (name === "terminal.kill" && !host.stuck?.includes(args.terminal)) setTimeout(() => { for (const t of live) if (t.address === args.terminal) t.state = "finished"; }, host.killDelay ?? 60);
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
    store: {},
    shared: (k) => host.store[k] ?? null,
    gets: [],
    hc: async (args) => {
      if (args[0] !== "get") return { code: 2, stdout: "", stderr: "unexpected" };
      const address = args[args.length - 1];
      host.gets.push(address);
      const t = (host.records ?? live).find((x) => x.address === address);
      return t ? { code: 0, stdout: JSON.stringify({ labels: {}, parent: null, ...t }), stderr: "" } : { code: 1, stdout: "", stderr: "no such terminal" };
    },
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
const texts = (node) => (typeof node === "string" ? [node] : node?.kind === "uniform_list" ? node.rows({ start: 0, end: node.count }, {}).flatMap(texts) : (node?.kids ?? []).flatMap(texts));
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

function withSubmodule() {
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
  return { root, main, wt, lib: join(wt, "lib") };
}

test("a submodule commit that the branch records but no remote or main checkout holds is named, with the parent clean", async () => {
  const { main, wt, lib } = withSubmodule();
  git(lib, "commit", "-q", "--allow-empty", "-m", "only here");
  git(wt, "add", "lib");
  git(wt, "commit", "-qm", "pin lib");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.deepEqual(dialog.found.files, []);
  assert.deepEqual(dialog.found.unpushed.map((u) => [u.name, u.commits.length]), [["lib", 1]]);
  dialog.render(cx);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
  assert.ok(removes()[0].args.includes("--force"));
  assert.ok(branches(main).includes("two"));
});

test("a submodule commit pinned by a clean worktree, on no remote but held by the main checkout's copy, is not named, and one press deletes", async () => {
  const { main, wt, lib } = withSubmodule();
  git(lib, "commit", "-q", "--allow-empty", "-m", "shared");
  const pin = git(lib, "rev-parse", "HEAD");
  git(wt, "add", "lib");
  git(wt, "commit", "-qm", "pin lib");
  git(join(main, "lib"), "fetch", "-q", lib, pin);
  assert.equal(git(join(main, "lib"), "cat-file", "-t", pin), "commit");
  assert.equal(git(lib, "branch", "-r", "--contains", pin), "");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.deepEqual(dialog.found.files, []);
  assert.deepEqual(dialog.found.unpushed, []);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.equal(commands[0][0], "space.close");
  assert.ok(!existsSync(wt));
  assert.ok(branches(main).includes("two"));
  assert.deepEqual(closed, ["o1"]);
});

test("a submodule taken out with git rm still counts its unpushed commits", async () => {
  const { wt, lib } = withSubmodule();
  git(lib, "commit", "-q", "--allow-empty", "-m", "only here");
  git(wt, "rm", "-q", "-f", "lib");
  git(wt, "commit", "-qm", "drop lib");
  reset({ folder: wt });
  const { dialog } = await open();
  assert.deepEqual(dialog.found.files, []);
  assert.deepEqual(dialog.found.unpushed.map((u) => [u.name, u.commits.length]), [["lib", 1]]);
});

test("a submodule set to ignore its changes still has its changed files named, and one changed after the warning stops the press", async () => {
  const { wt, lib } = withSubmodule();
  git(wt, "config", "-f", ".gitmodules", "submodule.lib.ignore", "all");
  git(wt, "add", ".gitmodules");
  git(wt, "commit", "-qm", "ignore lib");
  git(wt, "config", "submodule.lib.ignore", "dirty");
  writeFileSync(join(lib, "early"), "1\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.match(texts(dialog.render(cx)).join("\n"), /lib\/early/);
  writeFileSync(join(lib, "late"), "2\n");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.match(texts(dialog.render(cx)).join("\n"), /lib\/late/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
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

test("a new file stays named when git is set to hide untracked files, and one added later stops the press", async () => {
  const { wt } = repo();
  git(wt, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(wt, "early"), "1\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.match(texts(dialog.render(cx)).join("\n"), /early/);
  writeFileSync(join(wt, "late"), "2\n");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.match(texts(dialog.render(cx)).join("\n"), /late/);
});

test("a file added to a new folder after the warning is named and stops the press", async () => {
  const { wt } = repo();
  execFileSync("mkdir", [join(wt, "fresh")]);
  writeFileSync(join(wt, "fresh", "one"), "1\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.match(texts(dialog.render(cx)).join("\n"), /fresh\/one/);
  writeFileSync(join(wt, "fresh", "two"), "2\n");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.match(texts(dialog.render(cx)).join("\n"), /fresh\/two/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

function ignoring(patterns) {
  const { root, main, wt: unused } = repo();
  git(main, "worktree", "remove", unused);
  writeFileSync(join(main, ".gitignore"), patterns.join("\n") + "\n");
  git(main, "add", ".gitignore");
  git(main, "commit", "-qm", "ignore");
  const wt = join(root, "wt3");
  git(main, "worktree", "add", "-q", "-b", "three", wt);
  return { main, wt };
}

test("ignored files are named apart from lost work, a whole ignored folder as one entry, and a worktree with only those goes in one press", async () => {
  const { main, wt } = ignoring(["node_modules/", "*.db"]);
  execFileSync("mkdir", ["-p", join(wt, "node_modules", "pkg")]);
  writeFileSync(join(wt, "node_modules", "pkg", "index.js"), "x\n");
  writeFileSync(join(wt, "local.db"), "x\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.deepEqual(losses(dialog.found), []);
  assert.deepEqual(dialog.found.ignored.sort(), ["local.db", "node_modules/"]);
  const ignoredList = texts(find(dialog.render(cx), "ignored")).join("\n");
  assert.match(ignoredList, /node_modules\//);
  assert.equal(find(dialog.render(cx), "losses"), null);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.equal(commands[0][0], "space.close");
  assert.ok(!existsSync(wt));
  assert.ok(branches(main).includes("three"));
});

test("an ignored file that appears after the dialog named the others stops the press until confirmed", async () => {
  const { wt } = ignoring(["*.db"]);
  writeFileSync(join(wt, "local.db"), "x\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.render(cx);
  writeFileSync(join(wt, "cache.db"), "x\n");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.match(texts(find(dialog.render(cx), "ignored")).join("\n"), /cache\.db/);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

test("a locked worktree nested in an ignored folder of the target keeps the target, with the reason, at open and on a press", async () => {
  const { main, wt } = ignoring(["nest/"]);
  const inner = join(wt, "nest", "inner");
  reset({ folder: wt });
  const late = await open();
  const press = handler(find(late.dialog.render(late.cx), "delete"), "on_click");
  git(main, "worktree", "add", "-q", "-b", "inner", inner);
  git(main, "worktree", "lock", inner);
  press({}, late.cx);
  await settle(late.cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(inner));
  assert.ok(late.dialog.error);
  assert.match(late.dialog.error, /inner/);

  reset({ folder: wt });
  const { dialog, cx } = await open();
  const root = dialog.render(cx);
  assert.ok(!clickable(root).includes("delete"));
  assert.match(texts(root).join("\n"), /inner/);
  assert.ok(listed(main).includes(inner));
});

test("a commit on no branch made after the warning stops the first press, and a second press deletes", async () => {
  const { wt } = repo();
  git(wt, "checkout", "-q", "--detach");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.render(cx);
  git(wt, "commit", "-q", "--allow-empty", "-m", "late");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.equal(dialog.found.loose.length, 1);
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(!existsSync(wt));
});

test("Tab to Close and delete, then Enter, closes only and keeps the folder", async () => {
  const { main, wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  key(dialog, cx, "tab");
  assert.equal(dialog.at, "delete");
  key(dialog, cx, "enter");
  await settle(cx);
  assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);
  assert.deepEqual(removes(), []);
  assert.ok(listed(main).includes(wt));
});

test("a terminal that starts in the worktree while the space closes keeps the folder, with the reason", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  host.onSpaceClose = () => live.push({ address: "t8", state: "live", cwd: wt, labels: {} });
  const { dialog, cx } = await open();
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(removes(), []);
  assert.ok(existsSync(wt));
  assert.match(dialog.error, /t8/);
  assert.ok(texts(dialog.render(cx)).includes(dialog.error));
});

function failing(match, stderr) {
  const real = host.exec;
  host.exec = (cmd, args, opts) => (match(args) ? (calls.push({ args, on: opts.on, terminals: [] }), Promise.resolve({ code: 128, stdout: "", stderr })) : real(cmd, args, opts));
}

test("git worktree remove returning an error keeps the dialog open with git's reason", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  failing((args) => args[0] === "worktree" && args[1] === "remove", "fatal: boom from git");
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(closed, []);
  assert.match(dialog.error, /boom from git/);
  assert.ok(existsSync(wt));
});

test("a status, lookup or submodule check that fails at delete time keeps the space and the folder, with the reason", async () => {
  const { wt } = repo();
  for (const [match, stderr] of [
    [(args) => args.includes("status"), "fatal: status broke"],
    [(args) => args.includes("ls-files"), "fatal: index broke"],
    [(args) => args.includes("--git-common-dir"), "fatal: lookup broke"],
  ]) {
    reset({ folder: wt });
    const { dialog, cx } = await open();
    failing(match, stderr);
    click(dialog, cx, "delete");
    await settle(cx);
    assert.deepEqual(commands, [], stderr);
    assert.ok(existsSync(wt), stderr);
    assert.ok(dialog.error.includes(stderr), stderr);
    assert.ok(texts(dialog.render(cx)).includes(dialog.error), stderr);
  }
});

test("a dialog closed while git removes the folder says the delete may not have finished, naming the folder", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const { dialog, cx } = await open();
  dialog.busy = true;
  await dialog.close(cx);
  dialog.stage = "removing";
  await dialog.close(cx);
  assert.equal(notes.length, 2);
  assert.notEqual(notes[0].title, notes[1].title);
  assert.ok(notes[1].body.includes(wt.replace(/\/nowhere/, "~")));
});

test("another space whose own folder is in the worktree counts as a user even after its panes moved away", async () => {
  const { root, wt } = repo();
  const other = { space: { id: "s2", name: "elsewhere", machine: null, folder: join(wt, "sub"), tabs: [{ id: "tab9" }] }, panes: [{ pane: "p9", tab: "tab9", terminal: "t9", cwd: root }] };
  reset({ folder: wt, extra: [other] });
  const { dialog, cx } = await open();
  const root2 = dialog.render(cx);
  assert.ok(!clickable(root2).includes("delete"));
  assert.match(texts(root2).join("\n"), /elsewhere/);
});

const many = (dir, count, name) => {
  for (let i = 0; i < count; i++) {
    const folder = join(dir, name(i), "..");
    execFileSync("mkdir", ["-p", folder]);
    writeFileSync(join(dir, name(i)), "x\n");
  }
};

function costOf(dialog, cx) {
  dialog.render(cx);
  const before = globalThis.built;
  const root = dialog.render(cx);
  return { root, built: globalThis.built - before };
}

const drawnRows = (list, visible) => list.rows({ start: 0, end: Math.min(visible, list.count) }, {}).length;

test("every uncommitted file is named in a lazy list, and a draw costs the same with three files or four hundred", async () => {
  const costs = [];
  for (const count of [3, 400]) {
    const { wt } = repo();
    const names = Array.from({ length: count }, (_, i) => `file-${i}`);
    many(wt, count, (i) => names[i]);
    reset({ folder: wt });
    const { dialog, cx } = await open();
    const { root, built } = costOf(dialog, cx);
    const list = find(root, "losses");
    assert.equal(list.kind, "uniform_list");
    assert.equal(list.count, count);
    const shown = new Set(texts(list).map((line) => line.replace(/^• /, "")));
    for (const name of names) assert.ok(shown.has(name), name);
    assert.equal(drawnRows(list, 7), Math.min(count, 7));
    costs.push(built);
  }
  assert.equal(costs[0], costs[1]);
});

test("hundreds of ignored entries show by folder, a lone file keeps its path, and a draw costs the same as with a few", async () => {
  const { main, wt } = ignoring(["*.log", "*.db"]);
  many(wt, 300, (i) => `storage/framework/f${i}.log`);
  many(wt, 200, (i) => `vendor/p${i}/x.log`);
  many(wt, 1, () => "conf/one.log");
  writeFileSync(join(wt, "local.db"), "x\n");
  reset({ folder: wt });
  const { dialog, cx } = await open();
  assert.equal(dialog.found.ignored.length, 502);
  const { root, built } = costOf(dialog, cx);
  const list = find(root, "ignored");
  assert.equal(list.count, 4);
  const shown = texts(list).join("\n");
  for (const part of ["storage/", "300", "vendor/", "200", "conf/one.log", "local.db"]) assert.ok(shown.includes(part), part);
  assert.equal(find(root, "losses"), null);

  const { wt: small } = ignoring(["*.db"]);
  writeFileSync(join(small, "local.db"), "x\n");
  reset({ folder: small });
  const few = await open();
  assert.equal(costOf(few.dialog, few.cx).built, built);

  reset({ folder: wt });
  const again = await open();
  again.dialog.render(again.cx);
  writeFileSync(join(wt, "storage", "framework", "fresh.log"), "x\n");
  click(again.dialog, again.cx, "delete");
  await settle(again.cx);
  assert.equal(commands[0]?.[0], "space.close");
  assert.ok(!existsSync(wt));
  assert.ok(branches(main).includes("three"));
});

test("a new ignored file that no shown line covers asks again, in a folder shown by one path or at the top", async () => {
  for (const late of ["conf/two.log", "other.db"]) {
    const { wt } = ignoring(["*.log", "*.db"]);
    many(wt, 50, (i) => `storage/f${i}.log`);
    many(wt, 1, () => "conf/one.log");
    reset({ folder: wt });
    const { dialog, cx } = await open();
    dialog.render(cx);
    many(wt, 1, () => late);
    click(dialog, cx, "delete");
    await settle(cx);
    assert.deepEqual(commands, [], late);
    assert.ok(existsSync(wt), late);
    click(dialog, cx, "delete");
    await settle(cx);
    assert.ok(!existsSync(wt), late);
  }
});

const SESSION = "11111111-2222-4333-8444-555555555555";
const OTHER_SESSION = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const processes = [];
after(() => { for (const p of processes) { try { process.kill(-p.pid, "SIGKILL"); } catch {} p.stdin?.destroy(); } });

function quietShell() {
  const p = spawn("sh", [], { stdio: ["pipe", "ignore", "ignore"], detached: true });
  processes.push(p);
  return p.pid;
}

async function busyShell() {
  const p = spawn("sh", ["-c", "sleep 60; true"], { stdio: "ignore", detached: true });
  processes.push(p);
  for (let i = 0; i < 100; i++) {
    try { execFileSync("pgrep", ["-P", String(p.pid)]); return p.pid; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("no child process appeared");
}

const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

const shellAt = (address, cwd, pid, extra = {}) => ({
  address, state: "live", cwd, pid, parent: null, argv: ["/bin/zsh", "-l"],
  labels: { "herdr.seen": "2", where: "the-index / 1" },
  foreground: { pid, name: "zsh", argv: ["-zsh"], cwd },
  program: { key: "shell", name: "zsh", shell: true },
  ...extra,
});

const hostAt = (address, cwd, session, extra = {}) => ({
  address, state: "live", cwd, pid: 4_000_000, parent: null, argv: ["node", "host.mjs"],
  labels: { "agent-chat.session": session },
  foreground: { pid: 4_000_000, name: "node", argv: ["node", "host.mjs"], cwd },
  program: { key: "node", name: "Node.js", shell: false },
  status: "idle",
  ...extra,
});

const agentAt = (address, cwd, parent) => ({
  address, state: "live", cwd, pid: 4_200_000, parent, argv: ["claude"],
  labels: {}, foreground: { pid: 4_200_000, name: "claude", argv: ["claude"], cwd },
  program: { key: "claude", name: "Claude Code", shell: false },
});

function chatPane(pane, tab, session, machine = null) {
  const before = host.panes;
  host.panes = () => [...before(), { pane, tab, mod: "agent-chat", terminal: null, cwd: null }];
  host.store["agent-chat.hosted"] = { ...(host.store["agent-chat.hosted"] ?? {}), [pane]: { session, machine } };
}

function psGives(answer) {
  const real = host.exec;
  host.exec = (cmd, args, opts) => (cmd === "ps" ? answer(args, opts) : real(cmd, args, opts));
}

const kills = () => commands.filter(([name]) => name === "terminal.kill").map(([, args]) => args.terminal).sort();
const reason = (dialog, cx) => texts(dialog.render(cx)).join("\n");

async function keeps(wt, names) {
  const { dialog, cx } = await open();
  assert.ok(!clickable(dialog.render(cx)).includes("delete"));
  for (const name of names) assert.match(reason(dialog, cx), name);
  dialog.press("delete", cx);
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(wt));
}

test("the closing space's chat host and an idle hidden shell leave the delete choice, and the delete waits for both to end, even when they stop after the space's own terminal", async () => {
  const { main, wt } = repo();
  reset({ folder: wt });
  host.killDelay = 400;
  chatPane("p2", "tab1", SESSION);
  live.push(hostAt("t3", wt, SESSION), shellAt("t5", wt, quietShell()));
  const { dialog, cx } = await open();
  assert.ok(clickable(dialog.render(cx)).includes("delete"));
  click(dialog, cx, "delete");
  await settle(cx);
  assert.equal(commands[0][0], "space.close");
  assert.deepEqual(kills(), ["t3", "t5"]);
  assert.equal(removes().length, 1);
  assert.deepEqual(removes()[0].terminals, ["finished", "finished", "finished"]);
  assert.ok(!existsSync(wt));
  assert.ok(!listed(main).includes(wt));
});

test("Cancel and plain Close end no chat host and no hidden shell", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  chatPane("p2", "tab1", SESSION);
  live.push(hostAt("t3", wt, SESSION), shellAt("t5", wt, quietShell()));
  let { dialog, cx } = await open();
  key(dialog, cx, "escape");
  ({ dialog, cx } = await open());
  key(dialog, cx, "enter");
  await settle(cx);
  assert.deepEqual(commands, [["tab.close", { id: "tab1", confirmed: true }]]);
  assert.ok(live.every((t) => t.state === "live"));
});

test("the idle facts come from a fresh read of each terminal, not from the terminal list alone", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const full = shellAt("t5", wt, quietShell());
  live.push({ address: "t5", state: "live", cwd: wt });
  host.records = [...live.slice(0, 1), full];
  let { dialog, cx } = await open();
  assert.ok(host.gets.includes("t5"));
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(kills(), ["t5"]);
  assert.ok(!existsSync(wt));

  const again = repo();
  reset({ folder: again.wt });
  live.push(shellAt("t5", again.wt, quietShell()));
  host.records = live.slice(0, 1);
  await keeps(again.wt, [/t5/]);
});

test("hidden shells that are not a bare idle shell keep the worktree and are named, and none is ended", async () => {
  const cases = [
    async (wt) => shellAt("t5", wt, await busyShell()),
    async (wt) => shellAt("t5", wt, 4_100_000, { foreground: { pid: 4_100_001, name: "nvim", argv: ["nvim"], cwd: wt }, program: { key: "nvim", name: "Neovim", shell: false } }),
    async (wt) => shellAt("t5", wt, undefined),
    async (wt) => shellAt("t5", wt, quietShell(), { parent: "t40" }),
    async (wt) => shellAt("t5", wt, deadPid()),
    async (wt) => { const pid = quietShell(); return shellAt("t5", wt, pid, { argv: ["bash", "job.sh"], foreground: { pid, name: "bash", argv: ["bash", "job.sh"], cwd: wt } }); },
    async (wt) => { const pid = quietShell(); return shellAt("t5", wt, pid, { argv: ["/bin/zsh", "-lc", "read x"], foreground: { pid, name: "zsh", argv: ["/bin/zsh", "-lc", "read x"], cwd: wt } }); },
    async (wt) => { const pid = quietShell(); return shellAt("t5", wt, pid, { argv: ["zsh", "-ic", "wait"], foreground: { pid, name: "zsh", argv: ["zsh", "-ic", "wait"], cwd: wt } }); },
  ];
  for (const make of cases) {
    const { wt } = repo();
    reset({ folder: wt });
    live.push(await make(wt));
    await keeps(wt, [/t5/, /zsh|Neovim/]);
  }
});

test("a process table that cannot be read, or that shows another process on the shell's terminal, keeps the worktree", async () => {
  const answers = [
    () => Promise.reject(new Error("no ps")),
    () => Promise.resolve({ code: 1, stdout: "", stderr: "failed" }),
    () => Promise.resolve({ code: 2, stdout: "", stderr: "failed" }),
    (pid) => Promise.resolve({ code: 0, stdout: ` ${pid} 1 ttys009 -zsh\n 9001 1 ttys009 sleep\n`, stderr: "" }),
    (pid) => Promise.resolve({ code: 0, stdout: ` ${pid} 1 ttys009 /usr/bin/python3\n`, stderr: "" }),
  ];
  for (const answer of answers) {
    const { wt } = repo();
    reset({ folder: wt });
    const pid = quietShell();
    live.push(shellAt("t5", wt, pid));
    psGives(() => answer(pid));
    await keeps(wt, [/t5/]);
  }

  const { wt } = repo();
  reset({ folder: wt });
  live.push(shellAt("t5", wt, 9000));
  psGives(() => Promise.resolve({ code: 0, stdout: " 9000 1 ttys009 -zsh\n 9001 1 ttys010 sleep\n", stderr: "" }));
  const { dialog, cx } = await open();
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(kills(), ["t5"]);
});

test("an idle shell or a chat host with a live Herdr sub-agent outside the worktree keeps it and names the sub-agent", async () => {
  const { root, wt } = repo();
  reset({ folder: wt });
  live.push(shellAt("t5", wt, quietShell()), agentAt("t9", root, "t5"));
  await keeps(wt, [/t9/, /Claude Code/]);

  reset({ folder: wt });
  chatPane("p2", "tab1", SESSION);
  live.push(hostAt("t3", wt, SESSION), agentAt("t9", root, "t3"));
  await keeps(wt, [/t9/, /Claude Code/]);
});

test("an ended hidden shell that never stops keeps the worktree, with the reason", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  live.push(shellAt("t5", wt, quietShell()));
  host.stuck = ["t5"];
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
  assert.deepEqual(kills(), ["t5"]);
  assert.deepEqual(removes(), []);
  assert.ok(existsSync(wt));
  assert.ok(dialog.error);
  assert.ok(texts(dialog.render(cx)).includes(dialog.error));
});

test("an idle shell that another space's pane shows is neither ended nor offered for the delete", async () => {
  const { wt } = repo();
  const other = { space: { id: "s2", name: "review", machine: null, tabs: [{ id: "tab9" }] }, panes: [{ pane: "p9", tab: "tab9", terminal: "t5", cwd: wt }] };
  reset({ folder: wt, extra: [other] });
  live.push(shellAt("t5", wt, quietShell()));
  await keeps(wt, [/review/]);
});

test("a hidden idle shell labelled to another space keeps the worktree and names that space, and one outside the worktree is never ended", async () => {
  const { root, wt } = repo();
  const other = { space: { id: "s2", name: "review", machine: null, tabs: [{ id: "tab9" }] }, panes: [] };
  reset({ folder: wt, extra: [other] });
  live.push(shellAt("t5", wt, quietShell(), { labels: { "herdr.space": "s2" } }));
  await keeps(wt, [/review/]);

  reset({ folder: wt });
  live.push(shellAt("t6", root, quietShell()));
  const { dialog, cx } = await open();
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(kills(), []);
  assert.ok(!existsSync(wt));
});

test("a chat shown in another space, a chat with no pane, and a chat this space shares with another keep the worktree and are named", async () => {
  const { wt } = repo();
  const other = { space: { id: "s2", name: "review", machine: null, tabs: [{ id: "tab9" }] }, panes: [] };
  reset({ folder: wt, extra: [other] });
  chatPane("p9", "tab9", SESSION);
  live.push(hostAt("t3", wt, SESSION));
  await keeps(wt, [/review/]);

  reset({ folder: wt });
  live.push(hostAt("t3", wt, SESSION, { report: { title: "Parser cleanup" } }));
  await keeps(wt, [/Parser cleanup/]);

  reset({ folder: wt, extra: [other] });
  chatPane("p2", "tab1", SESSION);
  chatPane("p9", "tab9", SESSION);
  live.push(hostAt("t3", wt, SESSION));
  await keeps(wt, [/review/]);
});

test("a chat record for another session or a malformed record does not let this space's chat claim a host", async () => {
  for (const hosted of [{ p2: { session: OTHER_SESSION } }, { p2: { session: "not-a-session" } }, "broken"]) {
    const { wt } = repo();
    reset({ folder: wt });
    chatPane("p2", "tab1", SESSION);
    host.store["agent-chat.hosted"] = hosted;
    live.push(hostAt("t3", wt, SESSION));
    await keeps(wt, [/t3/]);
  }
});

test("a hidden shell that starts a program after the dialog opened is not ended, and the worktree stays with a reason", async () => {
  const { wt } = repo();
  reset({ folder: wt });
  const shell = shellAt("t5", wt, quietShell());
  live.push(shell);
  let { dialog, cx } = await open();
  assert.ok(clickable(dialog.render(cx)).includes("delete"));
  const press = handler(find(dialog.render(cx), "delete"), "on_click");
  shell.foreground = { pid: shell.pid + 1, name: "nvim", argv: ["nvim"], cwd: wt };
  shell.program = { key: "nvim", name: "Neovim", shell: false };
  press({}, cx);
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(wt));
  assert.match(dialog.error, /Neovim/);

  reset({ folder: wt });
  const late = shellAt("t5", wt, quietShell());
  live.push(late);
  ({ dialog, cx } = await open());
  const real = host.exec;
  host.exec = (cmd, args, opts) => {
    if (args.includes("status")) {
      late.foreground = { pid: late.pid + 1, name: "nvim", argv: ["nvim"], cwd: wt };
      late.program = { key: "nvim", name: "Neovim", shell: false };
    }
    return real(cmd, args, opts);
  };
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(commands, []);
  assert.ok(existsSync(wt));
  assert.match(dialog.error, /Neovim/);
  assert.ok(texts(dialog.render(cx)).includes(dialog.error));
});

test("a chat of the closing space that is still working is stated before the delete, and the delete still ends it", async () => {
  const lines = {};
  for (const status of ["idle", "working", "blocked"]) {
    const { wt } = repo();
    reset({ folder: wt });
    chatPane("p2", "tab1", SESSION);
    live.push(hostAt("t3", wt, SESSION, { status }));
    const { dialog, cx } = await open();
    const root = dialog.render(cx);
    assert.ok(clickable(root).includes("delete"));
    lines[status] = texts(root).map((line) => line.replaceAll(wt, ""));
    if (status === "working") {
      click(dialog, cx, "delete");
      await settle(cx);
      assert.deepEqual(kills(), ["t3"]);
      assert.ok(!existsSync(wt));
    }
  }
  for (const status of ["working", "blocked"]) assert.ok(lines[status].some((line) => !lines.idle.includes(line)), status);
});

test("on another machine the chat host and idle shells are read and ended there, with a host of the same session on this computer listed first and left alone", async () => {
  const { main, wt } = repo();
  reset({ folder: wt, machine: "vps" });
  chatPane("p2", "vps/tab1", SESSION, "vps");
  live.unshift(hostAt("t7", wt, SESSION));
  live.push(shellAt("t6", wt, quietShell()), hostAt("vps/t3", wt, SESSION), shellAt("vps/t5", wt, quietShell()));
  const { dialog, cx } = await open();
  assert.ok(clickable(dialog.render(cx)).includes("delete"));
  click(dialog, cx, "delete");
  await settle(cx);
  assert.ok(calls.some((c) => c.args[0] === "-A"));
  assert.ok(calls.every((c) => c.on === "vps"));
  assert.ok(host.gets.includes("vps/t5") && !host.gets.includes("t6"));
  assert.deepEqual(kills(), ["vps/t3", "vps/t5"]);
  assert.equal(live[0].state, "live");
  assert.ok(!listed(main).includes(wt));
});

test("a chat host whose sub-agent shows in a pane of the closing space still gives the delete choice, and the delete completes", async () => {
  const { root, wt } = repo();
  reset({ folder: wt });
  chatPane("p2", "tab1", SESSION);
  const before = host.panes;
  host.panes = () => [...before(), { pane: "p3", tab: "tab1", terminal: "t9", cwd: root }];
  live.push(hostAt("t3", wt, SESSION), agentAt("t9", root, "t3"));
  const realRun = host.run;
  host.run = (name, args) => { realRun(name, args); if (name === "space.close") setTimeout(() => { live.find((t) => t.address === "t9").state = "finished"; }, 120); };
  const { dialog, cx } = await open();
  assert.ok(clickable(dialog.render(cx)).includes("delete"));
  click(dialog, cx, "delete");
  await settle(cx);
  assert.deepEqual(kills(), ["t3"]);
  assert.ok(!existsSync(wt));
});
