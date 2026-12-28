import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCache } from "../../mods/project-finder/cache.js";
import { HOME_SCRIPT, openSpaces } from "../../mods/project-finder/picker.js";
import { PROJECTS_KEY, lastRefresh, projectList, refreshProjects } from "../../mods/project-finder/share.js";

const NOW = 1_800_000_000;
const repo = (path, touched, machine = null) => ({ path, repo: null, kind: "repo", touched, machine });
const tree = (path, parent, touched, machine = null) => ({ path, repo: parent, kind: "worktree", touched, machine });
const space = (id, folder, more = {}) => ({ id, name: folder.split("/").at(-1), folder, machine: null, status: null, active: false, tabs: [{ id: `${id}-tab` }], ...more });
const chatPane = (spaceId) => ({ pane: `${spaceId}-chat`, terminal: null, mod: "agent-chat", tab: `${spaceId}-tab` });

test("the list gives each project's path, machine, kind and open space, open projects first and then the most recently touched", () => {
  const rows = [
    repo("/code/shop", NOW - 60),
    tree("/code/shop-wt/fix", "/code/shop", NOW - 10),
    repo("/code/ledger", NOW - 600),
    repo("/srv/infra", NOW - 5, "devbox"),
  ];
  const spaces = [space("s1", "/code/ledger"), space("s2", "/srv/infra", { machine: "devbox" })];
  assert.deepEqual(projectList(rows, openSpaces(spaces, [], rows)), [
    { path: "/code/ledger", machine: null, kind: "project", space: "s1" },
    { path: "/srv/infra", machine: "devbox", kind: "project", space: "s2" },
    { path: "/code/shop-wt/fix", machine: null, kind: "worktree", space: null },
    { path: "/code/shop", machine: null, kind: "project", space: null },
  ]);
});

test("a project open in two spaces names the first space Herdr lists", () => {
  const rows = [repo("/code/shop", NOW)];
  const spaces = [space("s2", "/code/shop"), space("s1", "/code/shop")];
  assert.equal(projectList(rows, openSpaces(spaces, [], rows))[0].space, "s2");
});

test("a space headed by a chat pane, with no terminal, is its folder's open space in the list", () => {
  const rows = [repo("/code/shop", NOW)];
  const spaces = [space("s1", "/code/shop", { name: "~" })];
  assert.equal(projectList(rows, openSpaces(spaces, [chatPane("s1")], rows))[0].space, "s1");
});

test("the last refresh time reads only a finite number, and anything else is no refresh", () => {
  assert.equal(lastRefresh({ at: 1234 }), 1234);
  for (const value of [undefined, null, "x", [], {}, { at: "1234" }, { at: Number.NaN }, { at: Infinity }, { at: null }]) {
    assert.equal(lastRefresh(value), null, JSON.stringify(value));
  }
});

const runLocal = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error?.code ?? 0, stdout, stderr });
    }),
  );

const temps = [];
function tempDir() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "project-finder-share-")));
  temps.push(dir);
  return dir;
}
test.after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const makeRepo = (path) => mkdirSync(join(path, ".git"), { recursive: true });

function world({ before, spaces = [], panes = [] }) {
  const local = tempDir();
  const box = tempDir();
  makeRepo(join(local, "shop"));
  makeRepo(join(box, "infra"));
  const store = { [PROJECTS_KEY]: before };
  const published = [];
  const saved = [];
  const io = {
    shared: (key) => store[key],
    setShared: (key, value) => {
      store[key] = value;
      published.push({ key, value });
    },
    spaces: () => spaces.map((s) => (typeof s === "function" ? s({ local, box }) : s)),
    panes: () => panes,
    exec: async (command, args, options = {}) => {
      if (options.on === "broken") throw new Error("broken cannot be reached");
      if (command === "sh" && args[1] === HOME_SCRIPT) return { code: 0, stdout: box, stderr: "" };
      return runLocal(command, args);
    },
    saveCache: (text) => saved.push(text),
    now: () => NOW * 1000,
  };
  const machines = [{ name: null, layout: "ready" }, { name: "devbox", layout: "ready" }, { name: "broken", layout: "ready" }];
  const setup = { machines, modJson: null, appSettings: null, home: local };
  return { local, box, io, setup, published, saved };
}

test("a refresh publishes the cached list at once, then each machine's result, and stamps the time only when every machine has answered", async () => {
  const w = world({ before: { at: 111, projects: [] } });
  const cached = [{ machine: null, home: w.local, root: w.local, rows: [repo(join(w.local, "gone"), NOW)] }];
  await refreshProjects(w.setup, cached, w.io);
  assert.ok(w.published.every((p) => p.key === PROJECTS_KEY));
  const values = w.published.map((p) => p.value);
  assert.equal(values.length, 5);
  assert.equal(values[0].at, 111);
  assert.deepEqual(values[0].projects, [{ path: join(w.local, "gone"), machine: null, kind: "project", space: null }]);
  assert.deepEqual(values.slice(0, 4).map((v) => v.at), [111, 111, 111, 111]);
  assert.equal(values[4].at, NOW * 1000);
  assert.deepEqual(values[4].projects.map((p) => [p.machine, p.path]).sort(), [
    [null, join(w.local, "shop")],
    ["devbox", join(w.box, "infra")],
  ]);
});

test("a refresh saves the cache after each machine that answers, and a machine that fails keeps its cached projects", async () => {
  const w = world({ before: undefined });
  const kept = { machine: "broken", home: "/home/b", root: "/home/b", rows: [repo("/home/b/app", NOW, "broken")] };
  const { found, records } = await refreshProjects(w.setup, [kept], w.io);
  assert.equal(w.saved.length, 2);
  const listed = w.setup.machines;
  assert.deepEqual(readCache(w.saved.at(-1), listed), records);
  assert.deepEqual(records.map((r) => r.machine).sort(), [null, "broken", "devbox"].sort());
  assert.ok(w.published.at(-1).value.projects.some((p) => p.machine === "broken" && p.path === "/home/b/app"));
  assert.deepEqual(found.notes, ["Skipped broken: broken cannot be reached"]);
});

test("a refresh with no earlier refresh, or an unreadable one, publishes no time until it finishes", async () => {
  for (const before of [undefined, { at: "soon" }]) {
    const w = world({ before });
    await refreshProjects(w.setup, [], w.io);
    const values = w.published.map((p) => p.value);
    assert.deepEqual(values.slice(0, -1).map((v) => v.at), values.slice(0, -1).map(() => null));
    assert.equal(values.at(-1).at, NOW * 1000);
  }
});

test("two refreshes that overlap never publish an older time after a newer one", async () => {
  const w = world({ before: { at: 111, projects: [] } });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const slow = { ...w.io, exec: async (command, args, options = {}) => (options.on === "devbox" ? gate.then(() => w.io.exec(command, args, options)) : w.io.exec(command, args, options)) };
  const fast = { ...w.io, now: () => NOW * 1000 + 5000 };
  const first = refreshProjects(w.setup, [], slow);
  await refreshProjects(w.setup, [], fast);
  release();
  await first;
  const stamps = w.published.map((p) => p.value.at);
  assert.ok(stamps.includes(NOW * 1000 + 5000));
  stamps.forEach((at, i) => assert.ok(i === 0 || at >= stamps[i - 1], JSON.stringify(stamps)));
  assert.equal(stamps.at(-1), NOW * 1000 + 5000);
});

const gated = (io, machine) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return { release, io: { ...io, exec: async (command, args, options = {}) => (options.on === machine ? gate.then(() => io.exec(command, args, options)) : io.exec(command, args, options)) } };
};
const sharedPaths = (w) => w.published.at(-1).value.projects.map((p) => p.path);
const savedPaths = (text) => readCache(text, [{ name: "devbox" }]).flatMap((r) => r.rows.map((row) => row.path));

test("a shared time later than this refresh's clock never moves back", async () => {
  const w = world({ before: { at: NOW * 1000 + 99_999, projects: [] } });
  await refreshProjects(w.setup, [], w.io);
  assert.deepEqual([...new Set(w.published.map((p) => p.value.at))], [NOW * 1000 + 99_999]);
});

test("an older refresh's good result for a machine is shared and saved beside a newer refresh that never settles", async () => {
  const w = world({ before: undefined });
  const older = gated(w.io, "devbox");
  const first = refreshProjects(w.setup, [], older.io);
  const stuck = { ...w.io, now: () => NOW * 1000 + 5000, exec: () => new Promise(() => {}) };
  refreshProjects(w.setup, [], stuck);
  older.release();
  await first;
  const infra = join(w.box, "infra");
  assert.ok(sharedPaths(w).includes(infra));
  assert.ok(savedPaths(w.saved.at(-1)).includes(infra));
});

test("an older refresh's good result for a machine is shared and saved beside a newer refresh that gets no answer from it", async () => {
  const w = world({ before: undefined });
  const older = gated(w.io, "devbox");
  const first = refreshProjects(w.setup, [], older.io);
  const deaf = { ...w.io, now: () => NOW * 1000 + 5000, exec: async (command, args, options = {}) => {
    if (options.on === "devbox") throw new Error("devbox gave no answer");
    return w.io.exec(command, args, options);
  } };
  await refreshProjects(w.setup, [], deaf);
  const infra = join(w.box, "infra");
  assert.ok(!sharedPaths(w).includes(infra));
  older.release();
  await first;
  assert.ok(sharedPaths(w).includes(infra));
  assert.ok(savedPaths(w.saved.at(-1)).includes(infra));
});

test("a newer refresh's good result for a machine is not replaced by an older refresh that ends later", async () => {
  const w = world({ before: undefined });
  let clock = NOW * 1000;
  w.io.now = () => clock;
  const older = gated(w.io, "devbox");
  const first = refreshProjects(w.setup, [], older.io);
  clock += 5000;
  await refreshProjects(w.setup, [], w.io);
  const late = join(w.box, "late");
  makeRepo(late);
  older.release();
  const { records } = await first;
  assert.ok(!sharedPaths(w).includes(late));
  assert.ok(!savedPaths(w.saved.at(-1)).includes(late));
  assert.ok(records.find((r) => r.machine === "devbox").rows.every((row) => row.path !== late));
});

test("a machine known only from the shared list keeps its projects when this refresh gets no answer from it", async () => {
  const w = world({ before: undefined });
  await refreshProjects(w.setup, [], w.io);
  const other = { ...w.io, now: () => NOW * 1000 + 5000, exec: async (command, args, options = {}) => {
    if (options.on === "devbox") throw new Error("devbox gave no answer");
    return w.io.exec(command, args, options);
  } };
  const from = w.published.length;
  await refreshProjects(w.setup, [], other);
  const infra = join(w.box, "infra");
  w.published.slice(from).forEach((p) => assert.ok(p.value.projects.some((e) => e.path === infra)));
});

test("a publish that throws does not stop the refresh, and the refresh reports the failure", async () => {
  const w = world({ before: undefined });
  const failing = { ...w.io, setShared: () => { throw new Error("store is full"); } };
  const { found, records, failure } = await refreshProjects(w.setup, [], failing);
  assert.match(String(failure?.message), /store is full/);
  assert.deepEqual(records.map((r) => r.machine).sort(), [null, "devbox"].sort());
  assert.ok(found.rows.length > 0);
  assert.ok(w.saved.length > 0);
});

test("a refreshed list names the open space of a project whose space has only a chat pane", async () => {
  const w = world({ before: undefined, spaces: [({ box }) => space("chat", join(box, "infra"), { machine: "devbox" })], panes: [chatPane("chat")] });
  await refreshProjects(w.setup, [], w.io);
  const infra = w.published.at(-1).value.projects.find((p) => p.machine === "devbox");
  assert.equal(infra.space, "chat");
});

test("other mods read the list under the project-finder.projects shared key", () => {
  assert.equal(PROJECTS_KEY, "project-finder.projects");
});
