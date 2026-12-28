import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COVERED, LAUNCH, parseScan, runScan, scanArgs, SCAN_TIMEOUT_MS, SCAN_LIMIT_S, SCAN_BUDGET_S } from "../mods/usage/scan.js";
import { estimate, LONG, priceOf, PRICES } from "../mods/usage/prices.js";

const SCAN = join(dirname(fileURLToPath(import.meta.url)), "../mods/usage/scan.py");
const SECRET = "fixture-private-prompt-text-4242";
const EMAIL = "someone@example.com";
const TOKEN = "fixture-not-a-real-token-9999";
const T0 = Date.parse("2026-12-10T10:00:00.000Z");
const DAY2 = T0 + 86400_000;
const at = (s) => new Date(T0 + s * 1000).toISOString();

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "usage-scan-"));
  const home = join(root, "home");
  mkdirSync(home);
  return { root, home, cache: join(root, "cache", "scan.sqlite") };
}

const envOf = (box, env = {}) => ({ PATH: process.env.PATH, HOME: box.home, TZ: "UTC", ...env });

function run(box, extra = [], env = {}) {
  return spawnSync("python3", ["-I", SCAN, "--since", "2026-12-01", "--cache", box.cache, "--long", JSON.stringify(LONG), ...extra], { encoding: "utf8", env: envOf(box, env) });
}

function scan(box, extra, env) {
  const r = run(box, extra, env);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function claudeLine({ id = "msg_1", req = "req_1", s = 0, cwd = "/nowhere/project", model = "claude-opus-5-5", usage = {} } = {}) {
  const message = { id, type: "message", role: "assistant", content: [{ type: "text", text: `${SECRET} ${EMAIL}` }],
    usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 15, ephemeral_1h_input_tokens: 25 }, ...usage } };
  if (model !== null) message.model = model;
  return JSON.stringify({ parentUuid: null, isSidechain: false, message, requestId: req, type: "assistant", uuid: randomUUID(), timestamp: at(s), cwd, sessionId: "s-1" }) + "\n";
}

const userLine = ({ s = -60, cwd = "/nowhere/project" } = {}) =>
  JSON.stringify({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content: [{ type: "tool_result", content: SECRET }] }, uuid: randomUUID(), timestamp: at(s), cwd, sessionId: "s-1" }) + "\n";

function writeClaude(box, rel, lines, folder = ".claude") {
  const path = join(box.home, folder, "projects", rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.join(""));
  return path;
}

const only = (out, agent = "claude") => out.rows.filter((r) => r.agent === agent);
const total = (rows, f) => rows.reduce((sum, r) => sum + r[f], 0);
const pick = (rows, ...fields) => rows.map((r) => Object.fromEntries(fields.map((f) => [f, r[f]])));
const spent = (out, agent = "claude") => out.time.filter((t) => t.agent === agent).reduce((sum, t) => sum + t.seconds, 0);

test("a response written on several lines counts once, with the figures of its last line", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine({ usage: { output_tokens: 1 } }), claudeLine({ s: 2, usage: { output_tokens: 5 } }), claudeLine({ s: 4, usage: { output_tokens: 99 } })]);
  assert.deepEqual(pick(only(scan(box)), "messages", "input", "output", "cacheRead", "cacheWrite", "cacheWriteLong"),
    [{ messages: 1, input: 10, output: 99, cacheRead: 30, cacheWrite: 15, cacheWriteLong: 25 }]);
});

test("a response copied into a resumed session's file counts once", () => {
  const box = sandbox();
  writeClaude(box, "p/first.jsonl", [claudeLine({ id: "a" }), claudeLine({ id: "b", req: "rb", s: 60 })]);
  writeClaude(box, "p/resumed.jsonl", [claudeLine({ id: "a" }), claudeLine({ id: "b", req: "rb", s: 60 }), claudeLine({ id: "c", req: "rc", s: 120 })]);
  const rows = only(scan(box));
  assert.equal(total(rows, "messages"), 3);
  assert.equal(total(rows, "input"), 30);
});

test("sub-agent files and every ~/.claude-* folder are read", () => {
  const box = sandbox();
  writeClaude(box, "p/s/subagents/agent-1.jsonl", [claudeLine({ id: "sub" })]);
  writeClaude(box, "p/b.jsonl", [claudeLine({ id: "other" })], ".claude-work");
  const out = scan(box);
  assert.equal(total(only(out), "messages"), 2);
  assert.equal(out.agents.claude.status, "found");
});

test("two Claude Code homes on one machine give two sets of figures and working time, each naming the home it came from", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine({ usage: { input_tokens: 7 } })]);
  writeClaude(box, "p/b.jsonl", [userLine({ s: -120 }), claudeLine({ id: "other", req: "ro", usage: { input_tokens: 11 } })], ".claude-insight");
  const out = scan(box);
  const real = realpathSync(box.home);
  const main = join(real, ".claude");
  const insight = join(real, ".claude-insight");
  assert.deepEqual(pick(only(out), "home", "project", "input"), [{ home: main, project: "/nowhere/project", input: 7 }, { home: insight, project: "/nowhere/project", input: 11 }]);
  assert.deepEqual(pick(out.time, "home", "seconds"), [{ home: main, seconds: 60 }, { home: insight, seconds: 120 }]);
  assert.deepEqual(out.homes, [
    { agent: "claude", home: main, names: [join(box.home, ".claude")], older: false },
    { agent: "claude", home: insight, names: [join(box.home, ".claude-insight")], older: false },
  ]);
});

test("a home reached through a link or under a second spelling is one home that lists every spelling it was found under", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const elsewhere = join(box.root, "elsewhere");
  mkdirSync(join(elsewhere, "projects", "q"), { recursive: true });
  writeFileSync(join(elsewhere, "projects", "q", "b.jsonl"), claudeLine({ id: "linked", req: "rl" }));
  symlinkSync(elsewhere, join(box.home, ".claude-linked"));
  const out = scan(box, [], { CLAUDE_CONFIG_DIR: `${join(box.home, ".claude")}/` });
  const real = realpathSync(box.home);
  assert.deepEqual(out.homes.map((h) => [h.home, h.names]), [
    [join(real, ".claude"), [join(box.home, ".claude"), `${join(box.home, ".claude")}/`]],
    [realpathSync(elsewhere), [join(box.home, ".claude-linked")]],
  ]);
  assert.deepEqual(only(out).map((r) => [r.home, r.messages]).sort(), [[join(real, ".claude"), 1], [realpathSync(elsewhere), 1]].sort());
});

test("a response and a moment of work copied into a second home count once, both in the home of the file read last, also after the first file grows", () => {
  const box = sandbox();
  const lines = [userLine(), claudeLine({ id: "a" }), claudeLine({ id: "b", req: "rb", s: 60 })];
  const original = writeClaude(box, "p/a.jsonl", lines);
  writeClaude(box, "p/a.jsonl", lines, ".claude-copy");
  const copy = join(realpathSync(box.home), ".claude-copy");
  const main = join(realpathSync(box.home), ".claude");
  const out = scan(box);
  assert.deepEqual(pick(only(out), "home", "messages", "input"), [{ home: copy, messages: 2, input: 20 }]);
  assert.deepEqual(pick(out.time, "home", "seconds"), [{ home: copy, seconds: 120 }]);
  appendFileSync(original, claudeLine({ id: "c", req: "rc", s: 600 }) + claudeLine({ id: "d", req: "rd", s: 660 }));
  const later = scan(box);
  assert.deepEqual(pick(only(later), "home", "messages"), [{ home: main, messages: 2 }, { home: copy, messages: 2 }]);
  assert.deepEqual(pick(later.time, "home", "seconds"), [{ home: main, seconds: 60 }, { home: copy, seconds: 120 }]);
});

test("a home the scan does not see but whose records it keeps is listed with no spelling and an answer on older records", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  writeClaude(box, "w/c.jsonl", [claudeLine({ id: "w", req: "rw" })], ".claude-work");
  scan(box);
  renameSync(join(box.home, ".claude-work"), join(box.root, "away"));
  const out = scan(box);
  const work = join(realpathSync(box.home), ".claude-work");
  assert.deepEqual(out.homes.find((h) => h.home === work), { agent: "claude", home: work, names: [], older: false });
  assert.deepEqual(only(out).map((r) => r.home).sort(), [join(realpathSync(box.home), ".claude"), work].sort());
});

test("each home says on its own whether it holds older records, from a file last changed before the read", () => {
  const box = sandbox();
  const old = writeClaude(box, "p/old.jsonl", [claudeLine({ id: "x" })]);
  utimesSync(old, new Date("2026-11-01"), new Date("2026-11-01"));
  writeClaude(box, "p/new.jsonl", [claudeLine({ id: "y", req: "ry" })]);
  writeClaude(box, "p/new.jsonl", [claudeLine({ id: "z", req: "rz" })], ".claude-insight");
  assert.deepEqual(scan(box).homes.map((h) => [h.home.split("/").pop(), h.older]), [[".claude", true], [".claude-insight", false]]);
});

test("Codex figures and time name the Codex home, and each home says on its own whether it holds older records", () => {
  const box = sandbox();
  writeCodex(box, "rollout-a.jsonl", [cx.meta(0), cx.turn(1), cx.record(10, "resp_1", codexUsage(100, 0, 10))]);
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "old", s: -12 * 86400 }), claudeLine({ id: "new", req: "rn" })]);
  writeClaude(box, "p/b.jsonl", [claudeLine({ id: "fresh", req: "rf" })], ".claude-insight");
  const out = scan(box);
  const real = realpathSync(box.home);
  assert.deepEqual([...new Set([...only(out, "codex"), ...out.time.filter((t) => t.agent === "codex")].map((r) => r.home))], [join(real, ".codex")]);
  assert.deepEqual(out.homes.map((h) => [h.agent, h.home, h.older]), [
    ["claude", join(real, ".claude"), true],
    ["claude", join(real, ".claude-insight"), false],
    ["codex", join(real, ".codex"), false],
  ]);
});

test("a home that could not be read in full gives no answer on older records, while a home read in full still does", { skip: process.getuid?.() === 0 }, () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const locked = writeClaude(box, "q/b.jsonl", [claudeLine({ id: "m2", req: "r2" })], ".claude-insight");
  chmodSync(dirname(locked), 0o000);
  try {
    assert.deepEqual(scan(box).homes.map((h) => h.older), [false, null]);
  } finally {
    chmodSync(dirname(locked), 0o755);
  }
});

test("the query for one home's records older than the read searches the home and time index", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  scan(box);
  const plan = sql(box, "print(db.execute('EXPLAIN QUERY PLAN SELECT 1 FROM msgs WHERE home IS ? AND ts < ? AND agent = ? LIMIT 1', ('/h', 0.0, 'claude')).fetchall())");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /msgs_home_ts/);
});

test("a synthetic model line is left out, and a line without a model is named", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ model: "<synthetic>" }), claudeLine({ id: "m2", req: "r2" }), claudeLine({ id: "m3", req: "r3", model: null })]);
  assert.deepEqual(only(scan(box)).map((r) => r.model), ["(unknown)", "claude-opus-5-5"]);
});

test("a file that grows is read only from where the last scan stopped, and a half-written line waits", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1" })]);
  assert.equal(scan(box).stats.bytesRead, statSync(path).size);
  const added = claudeLine({ id: "m2", req: "r2", s: 60 });
  appendFileSync(path, added.slice(0, 40));
  const partial = scan(box);
  assert.equal(total(only(partial), "messages"), 1);
  assert.equal(partial.stats.bytesRead, 0);
  appendFileSync(path, added.slice(40));
  const grown = scan(box);
  assert.equal(grown.stats.bytesRead, Buffer.byteLength(added));
  assert.equal(total(only(grown), "messages"), 2);
  const again = scan(box);
  assert.deepEqual([again.stats.filesRead, again.stats.bytesRead], [0, 0]);
});

test("a file that shrinks is read again from its start", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1" }), claudeLine({ id: "m2", req: "r2", s: 60 })]);
  scan(box);
  writeFileSync(path, claudeLine({ id: "m1", usage: { output_tokens: 500 } }));
  const out = scan(box);
  assert.equal(out.stats.bytesRead, statSync(path).size);
  assert.equal(total(only(out), "output"), 520);
});

test("a file replaced by another of the same size is read again from its start", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", usage: { output_tokens: 111 } })]);
  scan(box);
  const next = join(dirname(path), "next.tmp");
  writeFileSync(next, claudeLine({ id: "m1", usage: { output_tokens: 222 } }));
  assert.equal(statSync(next).size, statSync(path).size);
  renameSync(next, path);
  const out = scan(box);
  assert.equal(out.stats.bytesRead, statSync(path).size);
  assert.equal(total(only(out), "output"), 222);
});

test("a file that disappears keeps the figures already counted", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine()]);
  scan(box);
  rmSync(path);
  const out = scan(box);
  assert.equal(total(only(out), "messages"), 1);
  assert.equal(out.stats.filesRead, 0);
});

test("time adds the steps between all records of a session, user and tool result records included, and leaves out gaps over 5 minutes", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", req: "r1", s: 0 }), userLine({ s: 200 }), claudeLine({ id: "m2", req: "r2", s: 400 }), userLine({ s: 1000 }), claudeLine({ id: "m3", req: "r3", s: 1030 })]);
  writeClaude(box, "p/b.jsonl", [claudeLine({ id: "m4", req: "r4", s: 0 }), claudeLine({ id: "m5", req: "r5", s: 300 })]);
  assert.equal(spent(scan(box)), 400 + 30 + 300);
});

test("time carries across a scan boundary, a user record before it included", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", s: 0 }), userLine({ s: 100 })]);
  assert.equal(spent(scan(box)), 100);
  appendFileSync(path, claudeLine({ id: "m2", req: "r2", s: 200 }));
  assert.equal(spent(scan(box)), 200);
  assert.equal(spent(scan(box)), 200);
});

test("time of a response written on several lines adds every step", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", s: 0 }), claudeLine({ id: "m2", req: "r2", s: 30 }), userLine({ s: 35 }), claudeLine({ id: "m2", req: "r2", s: 40 }), claudeLine({ id: "m2", req: "r2", s: 50 })]);
  const out = scan(box);
  assert.deepEqual([total(only(out), "messages"), spent(out)], [2, 50]);
});

test("time of a response copied into a resumed file counts once", () => {
  const box = sandbox();
  const lines = [claudeLine({ id: "m1", s: 0 }), claudeLine({ id: "m2", req: "r2", s: 60 }), claudeLine({ id: "m3", req: "r3", s: 120 })];
  writeClaude(box, "p/a.jsonl", lines);
  writeClaude(box, "p/b.jsonl", [...lines, claudeLine({ id: "m4", req: "r4", s: 180 })]);
  assert.equal(spent(scan(box)), 180);
});

test("a record earlier than the one before it adds no time", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", s: 100 }), claudeLine({ id: "m2", req: "r2", s: 0 }), claudeLine({ id: "m3", req: "r3", s: 160 })]);
  assert.equal(spent(scan(box)), 60);
});

test("a day is the local calendar day of the record", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ s: -7 * 3600 })]);
  assert.deepEqual(only(scan(box, [], { TZ: "America/Los_Angeles" })).map((r) => r.day), ["2026-12-09"]);
});

test("two days and two models in one project give one row each", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [
    claudeLine({ id: "m1", s: 0 }), claudeLine({ id: "m2", req: "r2", s: 10, model: "claude-sonnet-5-5" }), claudeLine({ id: "m3", req: "r3", s: 20 }),
    claudeLine({ id: "m4", req: "r4", s: 86400 }), claudeLine({ id: "m5", req: "r5", s: 86410, model: "claude-sonnet-5-5" }),
  ]);
  assert.deepEqual(pick(only(scan(box)), "day", "model", "messages"), [
    { day: "2026-12-10", model: "claude-opus-5-5", messages: 2 }, { day: "2026-12-10", model: "claude-sonnet-5-5", messages: 1 },
    { day: "2026-12-11", model: "claude-opus-5-5", messages: 1 }, { day: "2026-12-11", model: "claude-sonnet-5-5", messages: 1 },
  ]);
});

test("records before the range are left out, and a file last changed before the range is not opened", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "old", s: -20 * 86400 }), claudeLine({ id: "new" })]);
  const old = writeClaude(box, "p/b.jsonl", [claudeLine({ id: "x" })]);
  utimesSync(old, new Date("2026-11-01"), new Date("2026-11-01"));
  const out = scan(box);
  assert.deepEqual(only(out).map((r) => [r.day, r.messages]), [["2026-12-10", 1]]);
  assert.equal(out.stats.filesRead, 1);
});

test("a fast response is named and priced as fast mode through the whole scan", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ usage: { speed: "fast", input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } } })]);
  const { rows, unpriced } = estimate(only(scan(box)));
  assert.deepEqual(rows.map((r) => [r.model, r.cost, r.costSource]), [["claude-opus-5-5 (fast)", 8, "list"]]);
  assert.deepEqual(unpriced, []);
});

test("a response over its model's long-prompt limit is named and priced at the long rate", () => {
  const box = sandbox();
  const big = { input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 50_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } };
  writeClaude(box, "p/a.jsonl", [
    claudeLine({ id: "h1", model: "claude-haiku-5-5", usage: big }),
    claudeLine({ id: "h2", req: "r2", model: "claude-haiku-5-5", usage: { ...big, input_tokens: 40_000, cache_read_input_tokens: 60_000 } }),
    claudeLine({ id: "o1", req: "r3", usage: big }),
  ]);
  const { rows } = estimate(only(scan(box)));
  const cost = Object.fromEntries(rows.map((r) => [r.model, r.cost]));
  assert.deepEqual(Object.keys(cost).sort(), ["claude-haiku-5-5", "claude-haiku-5-5 (long)", "claude-opus-5-5"]);
  assert.ok(Math.abs(cost["claude-haiku-5-5 (long)"] - (0.5 + 0.05 * 0.05)) < 1e-9);
  assert.ok(Math.abs(cost["claude-haiku-5-5"] - (0.1 * 0.04 + 0.01 * 0.06)) < 1e-9);
});

function git(dir) {
  mkdirSync(join(dir, ".git"), { recursive: true });
}

function worktree(main, dir, unit) {
  mkdirSync(join(main, ".git", "worktrees", unit), { recursive: true });
  writeFileSync(join(main, ".git", "worktrees", unit, "commondir"), "../..\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${join(main, ".git", "worktrees", unit)}\n`);
}

function projectsOf(box, cwds) {
  writeClaude(box, "p/a.jsonl", cwds.map((cwd, i) => claudeLine({ id: `m${i}`, req: `r${i}`, s: i, cwd })));
  return Object.fromEntries(only(scan(box)).map((r) => [r.project, r.messages]));
}

test("every worktree layout the resolver knows counts as its repository, removed ones included", () => {
  const box = sandbox();
  const repo = join(box.home, "Developer", "shop");
  git(repo);
  mkdirSync(join(repo, "src"), { recursive: true });
  worktree(repo, join(box.home, "trees", "live"), "live");
  const projects = projectsOf(box, [
    repo,
    join(repo, "src"),
    join(box.home, "trees", "live"),
    join(repo, ".claude", "worktrees", "gone"),
    join(repo, ".worktrees", "gone"),
    join(box.home, ".codex", "worktrees", "ab12", "shop"),
    join(box.home, "Developer", "worktrees", "shop", "gone-unit"),
  ]);
  assert.deepEqual(projects, { [repo]: 7 });
});

test("a removed worktree's name resolves only to one repository, never to a plain folder or to two repositories", () => {
  const box = sandbox();
  git(join(box.home, "a", "dup"));
  git(join(box.home, "b", "dup"));
  mkdirSync(join(box.home, "Documents", "plain"), { recursive: true });
  const projects = projectsOf(box, [
    join(box.home, "a", "dup"),
    join(box.home, "b", "dup"),
    join(box.home, "Documents", "plain"),
    join(box.home, "Developer", "worktrees", "dup", "u1"),
    join(box.home, "Developer", "worktrees", "plain", "u2"),
    join(box.home, "Developer", "worktrees", "nothing", "u3"),
  ]);
  assert.deepEqual(projects, {
    [join(box.home, "a", "dup")]: 1, [join(box.home, "b", "dup")]: 1, [join(box.home, "Documents", "plain")]: 1,
    [join(box.home, "Developer", "worktrees", "dup")]: 1, [join(box.home, "Developer", "worktrees", "plain")]: 1, [join(box.home, "Developer", "worktrees", "nothing")]: 1,
  });
});

test("folders outside any repository group two levels below the home folder, or below the root outside it", () => {
  const box = sandbox();
  mkdirSync(join(box.home, "Documents", "Racing", "Dashboard", "src"), { recursive: true });
  const projects = projectsOf(box, [
    join(box.home, "Documents", "Racing"),
    join(box.home, "Documents", "Racing", "Dashboard"),
    join(box.home, "Documents", "Racing", "Dashboard", "src"),
    join(box.home, "Documents"),
    box.home,
    "/nowhere/else/deep/down",
  ]);
  assert.deepEqual(projects, { [join(box.home, "Documents", "Racing")]: 3, [join(box.home, "Documents")]: 1, [box.home]: 1, "/nowhere/else": 1 });
});

test("a worktree resolved while it existed keeps its repository after it is removed", () => {
  const box = sandbox();
  const repo = join(box.home, "code", "app");
  git(repo);
  const tree = join(box.home, "trees", "feature");
  worktree(repo, tree, "feature");
  writeClaude(box, "p/a.jsonl", [claudeLine({ cwd: tree })]);
  scan(box);
  rmSync(tree, { recursive: true });
  assert.deepEqual(only(scan(box)).map((r) => r.project), [repo]);
});

test("records in a temporary folder count toward the folder the session started in, sub-agent files included", () => {
  const box = sandbox();
  writeClaude(box, "p/s.jsonl", [userLine({ cwd: "/nowhere/site" }), claudeLine({ id: "m1", cwd: "/nowhere/site" }), claudeLine({ id: "m2", req: "r2", s: 1, cwd: "/private/tmp/claude-1/scratch" })]);
  writeClaude(box, "p/s/subagents/agent-1.jsonl", [userLine({ cwd: "/private/tmp/claude-1/x" }), claudeLine({ id: "m3", req: "r3", s: 2, cwd: "/private/tmp/claude-1/x" })]);
  writeClaude(box, "p/t.jsonl", [claudeLine({ id: "m4", req: "r4", s: 3, cwd: "/private/tmp/claude-1/started-here" })]);
  assert.deepEqual(only(scan(box)).map((r) => [r.project, r.messages]), [["/nowhere/site", 3], ["/private/tmp", 1]]);
});

const codexUsage = (input, cached, output, written = 0) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: written, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
const cx = {
  meta: (s, cwd = "/nowhere/codex") => ({ timestamp: at(s), type: "session_meta", payload: { id: "sess", cwd, base_instructions: SECRET } }),
  turn: (s, model = "gpt-6-luna", cwd = "/nowhere/codex") => ({ timestamp: at(s), type: "turn_context", payload: { cwd, model } }),
  record: (s, id, u, model = "gpt-6-luna") => ({ timestamp: at(s), type: "token_usage_record", payload: { response_id: id, model, usage: u } }),
  count: (s, last, running) => ({ timestamp: at(s), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: running, last_token_usage: last } } }),
  message: (s) => ({ timestamp: at(s), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: SECRET }] } }),
};
const jsonl = (records) => records.map((r) => JSON.stringify(r) + "\n").join("");

function writeCodex(box, name, records, folder = "sessions") {
  const path = join(box.home, ".codex", folder, "2026", "12", "10", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, jsonl(records));
  return path;
}

test("Codex cached input and cache writes are taken out of its input figure", () => {
  const box = sandbox();
  writeCodex(box, "rollout-a.jsonl", [cx.meta(0), cx.turn(1), cx.message(5),
    cx.record(10, "resp_1", codexUsage(1000, 600, 50, 100)), cx.count(10, codexUsage(1000, 600, 50, 100), codexUsage(1000, 600, 50, 100)),
    cx.record(40, "resp_2", codexUsage(2000, 1500, 70)), cx.count(40, codexUsage(2000, 1500, 70), codexUsage(3000, 2100, 120, 100))]);
  const out = scan(box);
  assert.deepEqual(pick(only(out, "codex"), "model", "input", "cacheRead", "cacheWrite", "output", "messages"),
    [{ model: "gpt-6-luna", input: 800, cacheRead: 2100, cacheWrite: 100, output: 120, messages: 2 }]);
  assert.equal(spent(out, "codex"), 40);
});

test("older Codex files count each step once from its token count events, an archived copy included", () => {
  const box = sandbox();
  const records = [cx.meta(0), cx.turn(1), cx.count(10, codexUsage(1000, 800, 50), codexUsage(1000, 800, 50)), cx.count(11, codexUsage(1000, 800, 50), codexUsage(1000, 800, 50)),
    cx.count(40, codexUsage(2000, 1500, 70), codexUsage(3000, 2300, 120))];
  writeCodex(box, "rollout-a.jsonl", records);
  writeCodex(box, "rollout-b.jsonl", records, "archived_sessions");
  assert.deepEqual(pick(only(scan(box), "codex"), "input", "cacheRead", "output", "messages"), [{ input: 700, cacheRead: 2300, output: 120, messages: 2 }]);
});

test("a Codex model and folder change inside one file splits its figures, in both record formats", () => {
  for (const format of ["records", "counts"]) {
    const box = sandbox();
    const u = codexUsage(100, 0, 10);
    const step = (s, id, running, model) => (format === "records" ? cx.record(s, id, u, model) : cx.count(s, u, running));
    writeCodex(box, "rollout-a.jsonl", [cx.meta(0, "/nowhere/one"), cx.turn(1, "gpt-6-luna", "/nowhere/one"), step(10, "r1", codexUsage(100, 0, 10), "gpt-6-luna"),
      cx.turn(20, "gpt-6.2-sol", "/nowhere/two"), step(30, "r2", codexUsage(200, 0, 20), "gpt-6.2-sol")]);
    assert.deepEqual(pick(only(scan(box), "codex"), "project", "model", "messages"),
      [{ project: "/nowhere/one", model: "gpt-6-luna", messages: 1 }, { project: "/nowhere/two", model: "gpt-6.2-sol", messages: 1 }], format);
  }
});

test("a Codex record in a temporary folder counts toward the folder the session started in", () => {
  const box = sandbox();
  writeCodex(box, "rollout-a.jsonl", [cx.meta(0, "/nowhere/site"), cx.turn(1, "gpt-6-luna", "/private/tmp/codex-x"), cx.record(10, "r1", codexUsage(100, 0, 10))]);
  assert.deepEqual(only(scan(box), "codex").map((r) => r.project), ["/nowhere/site"]);
});

test("a growing Codex file is read only from where the last scan stopped", () => {
  const box = sandbox();
  const path = writeCodex(box, "rollout-a.jsonl", [cx.meta(0), cx.turn(1), cx.record(10, "r1", codexUsage(100, 0, 10))]);
  scan(box);
  const added = jsonl([cx.record(40, "r2", codexUsage(200, 0, 20))]);
  appendFileSync(path, added);
  const out = scan(box);
  assert.equal(out.stats.bytesRead, Buffer.byteLength(added));
  assert.deepEqual(pick(only(out, "codex"), "messages", "input"), [{ messages: 2, input: 300 }]);
  assert.equal(spent(out, "codex"), 40);
});

function writeOpencode(box, { sessions = [{ id: "ses_1", directory: "/nowhere/oc" }], messages = [], mode = "wal" } = {}) {
  const path = join(box.home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(dirname(path), { recursive: true });
  const r = spawnSync("python3", ["-I", "-c", `
import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("PRAGMA journal_mode = " + sys.argv[2])
db.execute("CREATE TABLE IF NOT EXISTS session_v2 (id TEXT PRIMARY KEY, directory TEXT, title TEXT)")
db.execute("CREATE TABLE IF NOT EXISTS session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)")
spec = json.loads(sys.argv[3])
for s in spec["sessions"]:
    db.execute("INSERT OR REPLACE INTO session_v2 VALUES (?, ?, ?)", (s["id"], s["directory"], sys.argv[4]))
for m in spec["messages"]:
    db.execute("INSERT OR REPLACE INTO session_message VALUES (?, ?, ?, ?, ?, ?)", (m["id"], m["session"], m["type"], m["created"], m["updated"], json.dumps(m["data"])))
db.commit()
db.close()
`, path, mode, JSON.stringify({ sessions, messages }), SECRET], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return path;
}

const ocAssistant = (id, created, { model = "seaglass-alpha", cost = 0.25, input = 100 } = {}) => ({
  id, session: "ses_1", type: "assistant", created, updated: created + 500,
  data: { time: { created }, ...(model ? { model: { id: model, providerID: "opencode" } } : {}), content: [{ type: "text", text: SECRET }], ...(cost === null ? {} : { cost }), tokens: { input, output: 20, reasoning: 5, cache: { read: 300, write: 40 } } },
});
const ocUser = (id, created) => ({ id, session: "ses_1", type: "user", created, updated: created, data: { text: SECRET } });

function listing(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true }).sort().map((f) => {
    const st = statSync(join(dir, f));
    return [f, st.size, st.mtimeMs, st.isFile() ? readFileSync(join(dir, f)).toString("base64") : null];
  });
}

test("OpenCode counts each assistant message on its own day with its own model, tokens, cost and time", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocUser("u1", T0 - 20_000), ocAssistant("a1", T0), ocAssistant("a2", T0 + 30_000, { model: "other-model", cost: 0.5 }), ocAssistant("a3", DAY2, { cost: null }), ocAssistant("a4", DAY2 + 1000, { model: null })] });
  const out = scan(box);
  assert.equal(out.agents.opencode.status, "found");
  assert.deepEqual(pick(only(out, "opencode"), "day", "project", "model", "input", "output", "cacheRead", "cacheWrite", "recordedCost"), [
    { day: "2026-12-10", project: "/nowhere/oc", model: "other-model", input: 100, output: 25, cacheRead: 300, cacheWrite: 40, recordedCost: 0.5 },
    { day: "2026-12-10", project: "/nowhere/oc", model: "seaglass-alpha", input: 100, output: 25, cacheRead: 300, cacheWrite: 40, recordedCost: 0.25 },
    { day: "2026-12-11", project: "/nowhere/oc", model: "(unknown)", input: 100, output: 25, cacheRead: 300, cacheWrite: 40, recordedCost: 0.25 },
    { day: "2026-12-11", project: "/nowhere/oc", model: "seaglass-alpha", input: 100, output: 25, cacheRead: 300, cacheWrite: 40, recordedCost: null },
  ]);
  const home = join(realpathSync(box.home), ".local", "share", "opencode");
  assert.deepEqual(out.time.filter((t) => t.agent === "opencode"), [
    { day: "2026-12-10", agent: "opencode", home, project: "/nowhere/oc", seconds: 50 },
    { day: "2026-12-11", agent: "opencode", home, project: "/nowhere/oc", seconds: 1 },
  ]);
  assert.deepEqual([...new Set(only(out, "opencode").map((r) => r.home))], [home]);
  assert.deepEqual(out.homes, [{ agent: "opencode", home, names: [join(box.home, ".local", "share", "opencode")], older: false }]);
});

test("a message without a recorded cost keeps its own row beside one with a recorded cost", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocAssistant("a1", T0), ocAssistant("a2", T0 + 1000, { cost: null })] });
  const { rows, unpriced } = estimate(only(scan(box), "opencode"));
  assert.deepEqual(rows.map((r) => [r.recordedCost, r.cost, r.messages]), [[0.25, 0.25, 1], [null, null, 1]]);
  assert.deepEqual(unpriced, [{ agent: "opencode", model: "seaglass-alpha" }]);
});

test("an OpenCode session that resumes leaves an earlier day's figures in place, and an unchanged database is not read again", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
  const first = only(scan(box), "opencode");
  assert.equal(scan(box).agents.opencode.messages, 0);
  writeOpencode(box, { messages: [ocAssistant("a2", DAY2, { input: 900 })] });
  const out = scan(box);
  assert.equal(out.agents.opencode.messages, 1);
  const rows = only(out, "opencode");
  assert.deepEqual(rows.filter((r) => r.day === "2026-12-10"), first);
  assert.deepEqual(rows.filter((r) => r.day === "2026-12-11").map((r) => r.input), [900]);
});

test("OpenCode is read while a writer holds the database open, with committed figures only", () => {
  const box = sandbox();
  const path = writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
  const writer = new DatabaseSync(path);
  try {
    writer.exec("PRAGMA wal_autocheckpoint = 0");
    writer.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)").run("a2", "ses_1", "assistant", T0 + 1000, T0 + 1500, JSON.stringify(ocAssistant("a2", T0 + 1000).data));
    writer.exec("BEGIN IMMEDIATE");
    writer.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)").run("a3", "ses_1", "assistant", T0 + 2000, T0 + 2500, JSON.stringify(ocAssistant("a3", T0 + 2000).data));
    const out = scan(box);
    assert.equal(out.agents.opencode.status, "found");
    assert.equal(total(only(out, "opencode"), "messages"), 2);
    writer.exec("ROLLBACK");
  } finally {
    writer.close();
  }
});

test("a damaged OpenCode database or one of an unknown form is named by its code, and the scan is not complete", () => {
  const box = sandbox();
  const path = join(box.home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "not a database at all, just bytes ".repeat(200));
  const damaged = scan(box);
  assert.deepEqual([damaged.agents.opencode, damaged.complete], [{ status: "error", error: "opencode-unreadable", paths: [realpathSync(path)] }, false]);
  rmSync(path);
  spawnSync("python3", ["-I", "-c", "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute('CREATE TABLE other (x)'); db.commit()", path]);
  const unknown = scan(box);
  assert.deepEqual([unknown.agents.opencode, unknown.complete], [{ status: "error", error: "opencode-unknown-form", paths: [realpathSync(path)] }, false]);
});

test("a leftover OpenCode copy is gone after the next scan, with or without a database, and when out of time", () => {
  for (const withDb of [false, true]) {
    const box = sandbox();
    if (withDb) writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
    const work = `${box.cache}.opencode`;
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, "opencode.db"), SECRET);
    scan(box);
    assert.equal(existsSync(work), false);
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, "opencode.db"), SECRET);
    scan(box, ["--budget", "0"]);
    assert.equal(existsSync(work), false);
  }
});

test("a scan out of time leaves the logs and OpenCode for the next scan and says it is incomplete", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
  const cut = scan(box, ["--budget", "0"]);
  assert.deepEqual([cut.complete, cut.stats.pending, cut.agents.opencode.status, cut.rows.length], [false, 2, "pending", 0]);
  const rest = scan(box);
  assert.equal(rest.complete, true);
  assert.deepEqual(rest.rows.map((r) => r.agent), ["claude", "opencode"]);
});

test("an unreadable folder or file is named with its agent, and the scan is not complete", { skip: process.getuid?.() === 0 }, () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const locked = writeClaude(box, "q/b.jsonl", [claudeLine({ id: "m2" })]);
  const file = writeClaude(box, "r/c.jsonl", [claudeLine({ id: "m3" })]);
  chmodSync(dirname(locked), 0o000);
  chmodSync(file, 0o000);
  try {
    const out = scan(box);
    assert.deepEqual([out.agents.claude.status, out.agents.claude.error, out.agents.claude.unreadable, out.complete], ["partial", "unreadable", 2, false]);
    assert.equal(total(only(out), "messages"), 1);
  } finally {
    chmodSync(dirname(locked), 0o755);
    chmodSync(file, 0o644);
  }
});

test("the saved state is readable by its owner only", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  mkdirSync(dirname(box.cache), { mode: 0o755 });
  scan(box);
  assert.equal(statSync(dirname(box.cache)).mode & 0o777, 0o700);
  for (const f of readdirSync(dirname(box.cache))) assert.equal(statSync(join(dirname(box.cache), f)).mode & 0o077, 0, f);
});

test("a state of an older version is replaced", () => {
  const box = sandbox();
  mkdirSync(dirname(box.cache));
  const r = spawnSync("python3", ["-I", "-c", `
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.executescript("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('version', '1');"
  "CREATE TABLE msgs (key TEXT PRIMARY KEY, agent TEXT, ts REAL, cwd TEXT, model TEXT, input INTEGER, output INTEGER, cache_read INTEGER, cache_write_5m INTEGER, cache_write_1h INTEGER, secs REAL, cost REAL);"
  "INSERT INTO msgs VALUES ('c:old', 'claude', 1797328800, '/x', 'm', 1, 1, 0, 0, 0, 0, NULL);"
  "CREATE TABLE files (id TEXT PRIMARY KEY, agent TEXT, size INTEGER, mtime REAL, ino INTEGER, offset INTEGER, state TEXT);"
  "CREATE TABLE roots (cwd TEXT PRIMARY KEY, project TEXT);")
db.commit()
`, box.cache], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  assert.deepEqual(only(scan(box)).map((row) => [row.project, row.messages]), [["/nowhere/project", 1]]);
});

const OLD_STATE = "DROP INDEX msgs_home_ts; ALTER TABLE msgs DROP COLUMN home; ALTER TABLE msgs DROP COLUMN seq; ALTER TABLE spans DROP COLUMN home; "
  + "ALTER TABLE spans DROP COLUMN seq; ALTER TABLE files DROP COLUMN seq; DELETE FROM meta WHERE key = 'seq'; UPDATE meta SET value = '5' WHERE key = 'version';";

function toOldState(box) {
  const made = sql(box, `db.executescript("${OLD_STATE}"); db.commit()`);
  assert.equal(made.status, 0, made.stderr);
}

test("a state of the version before this one keeps its saved figures and time: those of a file still there get its home, and those of a file whose position an earlier read dropped count once in a group with no home", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine({ usage: { input_tokens: 70 } })]);
  const gone = writeClaude(box, "q/b.jsonl", [userLine({ s: 1000 }), claudeLine({ id: "b", req: "rb", s: 1100, usage: { input_tokens: 5 } })], ".claude-insight");
  const first = scan(box);
  rmSync(gone);
  scan(box);
  toOldState(box);
  const again = scan(box);
  const home = join(realpathSync(box.home), ".claude");
  assert.equal(again.stats.filesRead, 0);
  assert.deepEqual(pick(only(again), "home", "input"), [{ home: "", input: 5 }, { home, input: 70 }]);
  assert.deepEqual(pick(again.time, "home", "seconds"), [{ home: "", seconds: 100 }, { home, seconds: 60 }]);
  assert.deepEqual([total(only(again), "messages"), spent(again)], [total(only(first), "messages"), spent(first)]);
  assert.deepEqual(again.homes.find((h) => h.home === ""), { agent: "claude", home: "", names: [], older: false });
  appendFileSync(join(box.home, ".claude", "projects", "p", "a.jsonl"), claudeLine({ id: "c", req: "rc", s: 120, usage: { input_tokens: 1 } }));
  const later = scan(box);
  assert.deepEqual(pick(only(later), "home", "input"), [{ home: "", input: 5 }, { home, input: 71 }]);
  assert.deepEqual(pick(later.time, "home", "seconds"), [{ home: "", seconds: 100 }, { home, seconds: 180 }]);
  const kept = sql(box, "print(db.execute(\"SELECT value FROM meta WHERE key = 'version'\").fetchone()[0], db.execute('SELECT count(*) FROM msgs WHERE home IS NULL').fetchone()[0])");
  assert.equal(kept.stdout.trim(), "6 1");
});

test("an upgrade that runs out of read time keeps every saved figure once, and a folder not seen during the upgrade is read again when it is back, so its figures get their home", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine({ usage: { input_tokens: 70 } })]);
  writeClaude(box, "w/c.jsonl", [userLine(), claudeLine({ id: "w", req: "rw", usage: { input_tokens: 9 } })], ".claude-work");
  const first = scan(box);
  toOldState(box);
  const work = join(box.home, ".claude-work");
  const away = join(box.root, "away");
  renameSync(work, away);
  const short = scan(box, ["--budget", "0"]);
  const home = join(realpathSync(box.home), ".claude");
  assert.deepEqual(pick(only(short), "home", "input"), [{ home: "", input: 9 }, { home, input: 70 }]);
  assert.equal(spent(short), spent(first));
  renameSync(away, work);
  const back = scan(box);
  assert.equal(back.stats.filesRead, 1);
  assert.deepEqual(pick(only(back), "home", "input"), [{ home, input: 70 }, { home: join(realpathSync(box.home), ".claude-work"), input: 9 }]);
  assert.deepEqual([total(only(back), "messages"), spent(back)], [total(only(first), "messages"), spent(first)]);
  assert.equal(back.homes.some((h) => h.home === ""), false);
});

test("a state older than the version before this one is dropped and built again", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ usage: { input_tokens: 70 } })]);
  scan(box);
  const made = sql(box, "db.executescript(\"UPDATE msgs SET input = 999999; UPDATE meta SET value = '4' WHERE key = 'version';\"); db.commit()");
  assert.equal(made.status, 0, made.stderr);
  const again = scan(box);
  assert.equal(again.stats.filesRead, 1);
  assert.equal(total(only(again), "input"), 70);
});

test("the query for records older than the read searches the agent and time index", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  scan(box);
  const plan = sql(box, "print(db.execute('EXPLAIN QUERY PLAN SELECT 1 FROM msgs WHERE agent = ? AND ts < ? LIMIT 1', ('claude', 0.0)).fetchall())");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /msgs_agent_ts/);
});

function sql(box, code) {
  return spawnSync("python3", ["-I", "-c", `import sqlite3, sys\ndb = sqlite3.connect(sys.argv[1])\n${code}`, box.cache], { encoding: "utf8" });
}

const savedFiles = (box) => Number(sql(box, "print(db.execute('SELECT count(*) FROM files').fetchone()[0])").stdout.trim());

test("a records folder that one scan does not see keeps its saved positions, so the next scan that sees it reads nothing again, while a file gone from a folder that was read loses its position", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const gone = writeClaude(box, "p/b.jsonl", [claudeLine({ id: "m2", req: "r2", s: 30 })]);
  writeClaude(box, "w/c.jsonl", [claudeLine({ id: "m3", req: "r3", s: 60 })], ".claude-work");
  assert.equal(total(only(scan(box)), "messages"), 3);
  assert.equal(savedFiles(box), 3);
  const work = join(box.home, ".claude-work");
  const away = join(box.root, "away");
  renameSync(work, away);
  rmSync(gone);
  const hidden = scan(box);
  assert.equal(total(only(hidden), "messages"), 3);
  assert.equal(savedFiles(box), 2);
  renameSync(away, work);
  const back = scan(box);
  assert.deepEqual([back.stats.filesRead, back.stats.bytesRead], [0, 0]);
  assert.equal(total(only(back), "messages"), 3);
});

test("a records folder that cannot be read for one scan keeps its saved positions, so the next scan reads nothing again", { skip: process.getuid?.() === 0 }, () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const locked = writeClaude(box, "q/b.jsonl", [claudeLine({ id: "m2", req: "r2", s: 30 })]);
  const root = join(box.home, ".claude", "projects");
  assert.equal(total(only(scan(box)), "messages"), 2);
  chmodSync(root, 0o000);
  try {
    const out = scan(box);
    assert.equal(out.agents.claude.status, "error");
  } finally {
    chmodSync(root, 0o755);
  }
  chmodSync(dirname(locked), 0o000);
  try {
    assert.equal(scan(box).agents.claude.status, "partial");
  } finally {
    chmodSync(dirname(locked), 0o755);
  }
  assert.equal(savedFiles(box), 2);
  const again = scan(box);
  assert.deepEqual([again.stats.filesRead, again.stats.bytesRead], [0, 0]);
  assert.equal(total(only(again), "messages"), 2);
});

test("a scan with another CLAUDE_CONFIG_DIR or CODEX_HOME keeps the saved positions of the folders it does not see", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const config = join(box.root, "config");
  const path = join(config, "projects", "p", "b.jsonl");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, claudeLine({ id: "m2", req: "r2", s: 30 }));
  const session = (id) => [cx.meta(0), cx.turn(1), cx.record(10, id, codexUsage(100, 0, 10))];
  writeCodex(box, "rollout-a.jsonl", session("resp_1"));
  const codexHome = join(box.root, "codex");
  const env = { CLAUDE_CONFIG_DIR: config, CODEX_HOME: codexHome };
  mkdirSync(join(codexHome, "sessions"), { recursive: true });
  writeFileSync(join(codexHome, "sessions", "rollout-b.jsonl"), jsonl(session("resp_2")));
  const first = scan(box, [], env);
  assert.equal(first.stats.filesRead, 4);
  const saved = savedFiles(box);
  scan(box);
  assert.equal(savedFiles(box), saved);
  const again = scan(box, [], env);
  assert.deepEqual([again.stats.filesRead, again.stats.bytesRead], [0, 0]);
  assert.equal(total(only(again), "messages"), 2);
  assert.equal(total(only(again, "codex"), "messages"), 2);
});

test("a second scan while one holds the lock is refused as busy", async () => {
  const box = sandbox();
  mkdirSync(dirname(box.cache));
  const holder = spawn("python3", ["-I", "-c", "import fcntl,sys,time; f=open(sys.argv[1],'w'); fcntl.flock(f, fcntl.LOCK_EX); print('locked', flush=True); time.sleep(30)", `${box.cache}.lock`]);
  try {
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const out = scan(box);
    assert.deepEqual(out, { version: 4, ok: false, error: "busy" });
    assert.deepEqual(parseScan({ code: 0, stdout: JSON.stringify(out), stderr: "" }), { ok: false, code: "busy" });
  } finally {
    holder.kill();
  }
});

const lockFree = (box) => spawnSync("python3", ["-I", "-c", "import fcntl,sys; fcntl.flock(open(sys.argv[1],'w'), fcntl.LOCK_EX | fcntl.LOCK_NB)", `${box.cache}.lock`]).status === 0;

function ended(child) {
  let stdout = "";
  child.stdout.on("data", (d) => { stdout += d; });
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, stdout })));
}

test("the scanner's own limit ends a read after the read budget and before the app's limit, and a limit that is not a positive number is refused", () => {
  assert.ok(SCAN_BUDGET_S < SCAN_LIMIT_S && SCAN_LIMIT_S * 1000 < SCAN_TIMEOUT_MS);
  for (const limit of ["0", "-1", "nan", "never"]) assert.equal(scan(sandbox(), ["--limit", limit]).error, "bad-arguments");
});

test("a read held up past its limit inside a blocked database call ends itself, frees its lock, answers time-up, and the next read goes on from its saved work", async () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ input: 100 })]);
  assert.equal(scan(box).stats.filesRead, 1);
  const holder = spawn("python3", ["-I", "-c", "import sqlite3,sys,time; db=sqlite3.connect(sys.argv[1], isolation_level=None); db.execute('BEGIN EXCLUSIVE'); print('held', flush=True); time.sleep(30)", box.cache]);
  try {
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const began = Date.now();
    const { code, stdout } = await ended(spawn("python3", ["-I", SCAN, "--since", "2026-12-01", "--cache", box.cache, "--long", JSON.stringify(LONG), "--limit", "0.5"], { env: envOf(box) }));
    assert.ok(Date.now() - began < 4000, `${Date.now() - began} ms`);
    assert.equal(code, 0);
    const last = stdout.trim().split("\n").pop();
    assert.deepEqual(JSON.parse(last), { version: 4, ok: false, error: "time-up" });
    assert.deepEqual(parseScan({ code, stdout, stderr: "" }), { ok: false, code: "time-up" });
    assert.equal(lockFree(box), true);
  } finally {
    holder.kill();
  }
  await new Promise((resolve) => holder.on("close", resolve));
  const next = scan(box);
  assert.equal(next.ok, true);
  assert.equal(next.stats.filesRead, 0);
  assert.equal(total(only(next), "messages"), 1);
});

test("a read that reaches its limit takes its temporary OpenCode copy with it, wherever the read is", async () => {
  const box = sandbox();
  const work = `${box.cache}.opencode`;
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "opencode.db"), "copy");
  const code = "import importlib.util,sys,time; s=importlib.util.spec_from_file_location('scan', sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.guard(0.3, sys.argv[2]); time.sleep(30)";
  const began = Date.now();
  const out = await ended(spawn("python3", ["-I", "-B", "-c", code, SCAN, work]));
  assert.ok(Date.now() - began < 4000);
  assert.equal(out.code, 0);
  assert.deepEqual(JSON.parse(out.stdout.trim()), { version: 4, ok: false, error: "time-up" });
  assert.equal(existsSync(work), false);
  assert.equal(existsSync(join(dirname(SCAN), "__pycache__")), false);
});

test("agents with no records are reported as not found, with no record older than the read", () => {
  const out = scan(sandbox());
  assert.deepEqual(out.agents, { claude: { status: "none", files: 0, older: false }, codex: { status: "none", files: 0, older: false }, opencode: { status: "none", older: false } });
  assert.deepEqual([out.rows, out.complete], [[], true]);
});

test("a saved response from before the read, in a file changed inside it, says the agent holds older records, and only the later response counts", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "before", s: -11 * 86400 }), claudeLine({ id: "after", req: "r2", s: -7 * 86400 })]);
  const out = scan(box);
  assert.equal(out.agents.claude.older, true);
  assert.deepEqual(only(out).map((r) => [r.day, r.messages]), [["2026-12-03", 1]]);
  assert.equal(scan(box).agents.claude.older, true);
});

test("a file last changed before the read says the agent holds older records, and is still not opened", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "new" })]);
  const old = writeClaude(box, "p/b.jsonl", [claudeLine({ id: "x", req: "rx" })]);
  utimesSync(old, new Date("2026-11-01"), new Date("2026-11-01"));
  const out = scan(box);
  assert.equal(out.agents.claude.older, true);
  assert.equal(out.stats.filesRead, 1);
  assert.equal(total(only(out), "messages"), 1);
  const codexBox = sandbox();
  const rollout = writeCodex(codexBox, "rollout-old.jsonl", []);
  utimesSync(rollout, new Date("2026-11-01"), new Date("2026-11-01"));
  const codex = scan(codexBox);
  assert.deepEqual([codex.agents.codex.older, codex.stats.filesRead], [true, 0]);
});

test("records only inside the read say the agent holds no older record, and a record seen by an earlier scan still counts after its file is gone", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "inside", s: -5 * 86400 })]);
  assert.equal(scan(box).agents.claude.older, false);
  writeClaude(box, "p/b.jsonl", [claudeLine({ id: "early", req: "re", s: -12 * 86400 })]);
  assert.equal(scan(box).agents.claude.older, true);
  rmSync(path);
  rmSync(join(box.home, ".claude", "projects", "p", "b.jsonl"));
  assert.equal(scan(box).agents.claude.older, true);
});

test("an agent that could not be read in full gives no answer on older records unless it found one", { skip: process.getuid?.() === 0 }, () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const locked = writeClaude(box, "q/b.jsonl", [claudeLine({ id: "m2" })]);
  chmodSync(dirname(locked), 0o000);
  try {
    const out = scan(box);
    assert.deepEqual([out.agents.claude.status, out.agents.claude.older], ["partial", null]);
    const old = writeClaude(box, "r/c.jsonl", [claudeLine({ id: "m3", req: "r3" })]);
    utimesSync(old, new Date("2026-11-01"), new Date("2026-11-01"));
    const again = scan(box);
    assert.deepEqual([again.agents.claude.status, again.agents.claude.older], ["partial", true]);
  } finally {
    chmodSync(dirname(locked), 0o755);
  }
});

test("an OpenCode message from before the read says OpenCode holds older records", () => {
  const box = sandbox();
  const created = Date.parse("2026-11-20T10:00:00Z");
  writeOpencode(box, { messages: [ocAssistant("msg_old", created)] });
  const out = scan(box);
  assert.deepEqual([out.agents.opencode.status, out.agents.opencode.older], ["found", true]);
  assert.deepEqual(only(out, "opencode"), []);
});

test("no prompt, reply, email or credential reaches the output or the saved state, and the agents' folders are left as they were", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine()]);
  writeFileSync(join(box.home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, email: EMAIL } }));
  writeCodex(box, "rollout-a.jsonl", [cx.meta(0), cx.turn(1), cx.message(5), cx.record(10, "resp_1", codexUsage(1000, 600, 50))]);
  writeCodex(box, "rollout-b.jsonl", [cx.meta(0), cx.turn(1), cx.count(10, codexUsage(1000, 600, 50), { ...codexUsage(1000, 600, 50), note: SECRET })]);
  writeFileSync(join(box.home, ".codex", "auth.json"), JSON.stringify({ tokens: { access_token: TOKEN }, email: EMAIL }));
  writeOpencode(box, { messages: [ocUser("u1", T0 - 1000), ocAssistant("a1", T0)] });
  writeFileSync(join(box.home, ".local", "share", "opencode", "auth.json"), JSON.stringify({ opencode: { key: TOKEN } }));
  const folders = [join(box.home, ".claude"), join(box.home, ".codex"), join(box.home, ".local", "share", "opencode")];
  const before = folders.map(listing);
  const r = run(box);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.deepEqual(COVERED.map((a) => out.rows.some((row) => row.agent === a)), [true, true, true]);
  assert.deepEqual(folders.map(listing), before);
  const saved = readdirSync(dirname(box.cache)).map((f) => readFileSync(join(dirname(box.cache), f), "latin1"));
  for (const text of [r.stdout, ...saved]) {
    for (const secret of [SECRET, EMAIL, TOKEN, "msg_1", "resp_1", "ses_1", `${box.home}/.claude/projects`]) assert.equal(text.includes(secret), false, secret);
  }
});

test("the launcher names a machine without Python 3 by its code", () => {
  const box = sandbox();
  const r = spawnSync("/bin/sh", ["-c", LAUNCH, "scan", "print(1)"], { encoding: "utf8", env: { PATH: box.root } });
  assert.deepEqual(parseScan({ code: r.status, stdout: r.stdout, stderr: r.stderr }), { ok: false, code: "no-python" });
});

test("the launcher runs the scan with its arguments and imports no module from the working folder", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const work = join(box.root, "work");
  mkdirSync(work);
  writeFileSync(join(work, "json.py"), "raise SystemExit('planted module ran')\n");
  writeFileSync(join(work, "sqlite3.py"), "raise SystemExit('planted module ran')\n");
  const r = spawnSync("/bin/sh", [...scanArgs(readFileSync(SCAN, "utf8"), "2026-12-01"), "--cache", box.cache], { encoding: "utf8", cwd: work, env: envOf(box, { PYTHONPATH: work }) });
  const out = parseScan({ code: r.status, stdout: r.stdout, stderr: r.stderr });
  assert.equal(out.ok, true, r.stderr);
  assert.deepEqual([out.since, out.rows.length], ["2026-12-01", 1]);
});

test("runScan sends the script through the launcher to the named machine", async () => {
  let seen;
  const exec = async (cmd, args, options) => {
    seen = { cmd, args, options };
    return { code: 0, stdout: JSON.stringify({ version: 4, ok: true, host: "box", since: "2026-12-01", complete: true, agents: {}, homes: [], rows: [], time: [], stats: {} }), stderr: "" };
  };
  assert.equal((await runScan({ exec, script: "SCRIPT", on: "studio", since: "2026-12-01", budget: 60 })).ok, true);
  assert.deepEqual(seen, { cmd: "/bin/sh", args: ["-c", LAUNCH, "scan", "SCRIPT", "--since", "2026-12-01", "--budget", "60", "--limit", String(SCAN_LIMIT_S), "--long", JSON.stringify(LONG)], options: { on: "studio", timeout: SCAN_TIMEOUT_MS } });
});

test("runScan gives a code for an unreachable machine and a missing script", async () => {
  const exec = async () => { throw new Error("machine unreachable"); };
  assert.deepEqual(await runScan({ exec, script: "x", since: "2026-12-01" }), { ok: false, code: "unreachable", detail: "machine unreachable" });
  assert.deepEqual(await runScan({ exec, script: null, since: "2026-12-01" }), { ok: false, code: "no-script" });
});

test("parseScan gives a code for a failed, empty or malformed answer", () => {
  const good = { day: "2026-12-10", agent: "claude", home: "/h/.claude", project: "/p", model: "m", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, messages: 1, recordedCost: null };
  const answer = (o) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 4, ok: true, agents: { claude: { status: "found" } }, homes: [], time: [], ...o }) });
  const code = (r) => parseScan(r).code;
  assert.deepEqual(parseScan({ code: 1, stdout: "", stderr: "boom" }), { ok: false, code: "exit", detail: 1 });
  assert.equal(code({ code: 0, stdout: "", stderr: "" }), "no-output");
  assert.equal(code({ code: 0, stdout: '{"version":4,"ok":false,"error":"old-python"}', stderr: "" }), "old-python");
  assert.equal(code({ code: 0, stdout: '{"version":4,"ok":false,"error":"strange"}', stderr: "" }), "unknown-form");
  assert.equal(code({ code: 0, stdout: '{"version":1,"ok":true}', stderr: "" }), "unknown-form");
  assert.equal(code(answer({ rows: [{ ...good, input: -1 }] })), "unknown-form");
  assert.equal(code(answer({ rows: [{ ...good, day: "yesterday" }] })), "unknown-form");
  assert.equal(code(answer({ rows: [{ ...good, recordedCost: "1" }] })), "unknown-form");
  assert.equal(code(answer({ rows: [good], agents: { claude: {} } })), "unknown-form");
  assert.equal(code(answer({ rows: [good], time: [{ day: "2026-12-10", agent: "claude", home: "/h/.claude", project: "/p", seconds: -1 }] })), "unknown-form");
  assert.equal(code(answer({ rows: [{ ...good, home: undefined }] })), "unknown-form");
  assert.equal(code(answer({ rows: [good], time: [{ day: "2026-12-10", agent: "claude", project: "/p", seconds: 1 }] })), "unknown-form");
  assert.equal(code(answer({ rows: [good], homes: undefined })), "unknown-form");
  assert.equal(code(answer({ rows: [good], homes: [{ agent: "claude", home: "/h/.claude", names: [1], older: false }] })), "unknown-form");
  assert.equal(code(answer({ rows: [good], homes: [{ agent: "claude", home: "/h/.claude", names: [], older: "no" }] })), "unknown-form");
  assert.deepEqual(parseScan(answer({ rows: [good], homes: [{ agent: "claude", home: "/h/.claude", names: ["/h/.claude"], older: null, extra: 1 }] })).homes,
    [{ agent: "claude", home: "/h/.claude", names: ["/h/.claude"], older: null }]);
  assert.equal(code(answer({ rows: [good], time: undefined })), "unknown-form");
  assert.equal(parseScan(answer({ rows: [good] })).ok, true);
});

test("the scan refuses arguments it cannot read", () => {
  assert.deepEqual(scan(sandbox(), ["--long", "[1]"]), { version: 4, ok: false, error: "bad-arguments" });
});

const row = (over) => ({ day: "2026-12-10", agent: "claude", project: "/p", model: "claude-opus-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, messages: 1, recordedCost: null, ...over });

test("estimate prices each token kind at its list price", () => {
  const { rows, unpriced } = estimate([row({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, cacheWriteLong: 1e6 })]);
  assert.deepEqual([unpriced, rows[0].costSource], [[], "list"]);
  assert.ok(Math.abs(rows[0].cost - (4 + 20 + 0.2 + 5 + 8)) < 1e-9);
});

test("estimate names unpriced models and leaves their cost empty, not zero", () => {
  const { rows, unpriced } = estimate([row({ model: "claude-new-9", input: 5 }), row({ model: "claude-new-9", day: "2026-12-11" }), row({ agent: "codex", model: "gpt-6-luna", input: 1e6 })]);
  assert.deepEqual(rows.map((r) => r.cost), [null, null, 0.1]);
  assert.deepEqual(unpriced, [{ agent: "claude", model: "claude-new-9" }]);
});

test("estimate keeps an agent's recorded cost, a recorded zero included", () => {
  const { rows, unpriced } = estimate([row({ agent: "opencode", model: "free-model", recordedCost: 0 })]);
  assert.deepEqual([rows.map((r) => [r.cost, r.costSource]), unpriced], [[[0, "recorded"]], []]);
});

test("model names with a date, a context tag, fast mode or a long prompt find their price", () => {
  assert.deepEqual(priceOf("claude", "claude-sonnet-4-5-20250929"), PRICES.anthropic.models["claude-sonnet-4-5"]);
  assert.deepEqual(priceOf("claude", "claude-opus-5-5[1m]"), PRICES.anthropic.models["claude-opus-5-5"]);
  assert.deepEqual(priceOf("claude", "claude-opus-5-5 (fast)"), PRICES.anthropic.models["claude-opus-5-5 (fast)"]);
  assert.deepEqual(priceOf("claude", "claude-haiku-5-5-20261001 (long)"), PRICES.anthropic.models["claude-haiku-5-5 (long)"]);
  assert.deepEqual(priceOf("codex", "gpt-6.2-sol (long)"), PRICES.openai.models["gpt-6.2-sol (long)"]);
  assert.equal(priceOf("claude", "claude-sonnet-4-5 (fast)"), null);
  assert.deepEqual(priceOf("opencode", "gpt-6-luna"), PRICES.openai.models["gpt-6-luna"]);
  assert.equal(priceOf("opencode", "seaglass-alpha"), null);
});

test("every price list names its source page and the date it was read, and every long-prompt limit has a long price", () => {
  for (const list of Object.values(PRICES)) {
    assert.match(list.source, /^https:\/\//);
    assert.match(list.checked, /^\d{4}-\d{2}-\d{2}$/);
    for (const p of Object.values(list.models)) assert.equal(p.length, 5);
    for (const model of Object.keys(list.long)) assert.ok(list.models[`${model} (long)`], model);
  }
});

test("within one main session each moment counts once, with one or with several sub-agents, and separate sessions add up", () => {
  const box = sandbox();
  writeClaude(box, "p/s.jsonl", [userLine({ s: 0 }), claudeLine({ id: "m1", s: 10 }), userLine({ s: 200 }), claudeLine({ id: "m2", req: "r2", s: 210 })]);
  writeClaude(box, "p/s/subagents/agent-1.jsonl", [userLine({ s: 20 }), claudeLine({ id: "a1", req: "ra1", s: 100 }), claudeLine({ id: "a2", req: "ra2", s: 180 })]);
  const one = scan(box);
  assert.equal(spent(one), 210);
  writeClaude(box, "p/s/subagents/agent-2.jsonl", [userLine({ s: 30 }), claudeLine({ id: "b1", req: "rb1", s: 150 }), claudeLine({ id: "b2", req: "rb2", s: 260 })]);
  writeClaude(box, "p/s/subagents/agent-3.jsonl", [userLine({ s: 40 }), claudeLine({ id: "c1", req: "rc1", s: 190 })]);
  const several = scan(box);
  assert.equal(spent(several), 260);
  writeClaude(box, "p/other.jsonl", [userLine({ s: 0 }), claudeLine({ id: "o1", req: "ro1", s: 100 })]);
  assert.equal(spent(scan(box)), 360);
  assert.equal(spent(scan(box)), 360);
});

test("a Claude session resumed on a later day leaves the earlier day's figures and time in place", () => {
  const box = sandbox();
  const lines = [claudeLine({ id: "m1", s: 0 }), claudeLine({ id: "m2", req: "r2", s: 60 })];
  writeClaude(box, "p/a.jsonl", lines);
  const before = scan(box);
  writeClaude(box, "p/b.jsonl", [...lines, userLine({ s: 86400 - 30 }), claudeLine({ id: "m3", req: "r3", s: 86400 })]);
  const after = scan(box);
  const day = (out, d) => [only(out).filter((r) => r.day === d).map((r) => r.messages), out.time.filter((t) => t.day === d).map((t) => t.seconds)];
  assert.deepEqual(day(after, "2026-12-10"), day(before, "2026-12-10"));
  assert.deepEqual(day(before, "2026-12-10"), [[2], [60]]);
  assert.deepEqual(day(after, "2026-12-11"), [[1], [30]]);
});

test("a dated model name above its long-prompt limit is named and priced at the long rate", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ model: "claude-haiku-5-5-20261001", usage: { input_tokens: 150_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } } })]);
  const { rows } = estimate(only(scan(box)));
  assert.deepEqual(rows.map((r) => [r.model, r.cost]), [["claude-haiku-5-5-20261001 (long)", 0.5 * 0.15]]);
});

test("a start folder known only from a user record takes the session's temporary-folder work", () => {
  const box = sandbox();
  writeClaude(box, "p/s.jsonl", [userLine({ s: 0, cwd: "/nowhere/site" }), claudeLine({ id: "m1", s: 10, cwd: "/private/tmp/claude-1/x" })]);
  const out = scan(box);
  assert.deepEqual(only(out).map((r) => r.project), ["/nowhere/site"]);
  assert.deepEqual(out.time.map((t) => [t.project, t.seconds]), [["/nowhere/site", 10]]);
});

test("an agent home that cannot be searched is named as unreadable for each agent, and the scan is not complete", { skip: process.getuid?.() === 0 }, () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  writeCodex(box, "rollout-a.jsonl", [cx.meta(0), cx.turn(1), cx.record(10, "r1", codexUsage(100, 0, 10))]);
  writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
  const home = realpathSync(box.home);
  const locked = [join(home, ".claude"), join(home, ".codex"), join(home, ".local", "share", "opencode")];
  for (const dir of locked) chmodSync(dir, 0o000);
  try {
    const out = scan(box);
    assert.deepEqual(Object.values(out.agents).map((a) => [a.status, a.error]), [["error", "unreadable"], ["error", "unreadable"], ["error", "unreadable"]]);
    assert.deepEqual(out.agents.claude.paths, [join(home, ".claude", "projects")]);
    assert.deepEqual(out.agents.codex.paths, [join(home, ".codex", "sessions"), join(home, ".codex", "archived_sessions")]);
    assert.deepEqual(out.agents.opencode.paths, [join(home, ".local", "share", "opencode", "opencode.db")]);
    assert.equal(out.complete, false);
  } finally {
    for (const dir of locked) chmodSync(dir, 0o755);
  }
});

test("an OpenCode recorded cost of 0 counts as no recorded cost, priced at the list price when the model has one", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocAssistant("a1", T0, { model: "gpt-6-luna", cost: 0, input: 100_000 }), ocAssistant("a2", T0 + 1000, { model: "free-model", cost: 0 })] });
  const { rows, unpriced } = estimate(only(scan(box), "opencode"));
  assert.deepEqual(rows.map((r) => [r.model, r.recordedCost, r.costSource]), [["free-model", null, null], ["gpt-6-luna", null, "list"]]);
  assert.ok(Math.abs(rows[1].cost - ((100_000 * 0.1 + 25 * 0.5 + 300 * 0.01 + 40 * 0.125) / 1e6)) < 1e-12);
  assert.deepEqual(unpriced, [{ agent: "opencode", model: "free-model" }]);
});

test("an OpenCode message updated after a scan replaces its figures and adds no time", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocUser("u1", T0 - 10_000), ocAssistant("a1", T0)] });
  const first = scan(box);
  const updated = ocAssistant("a1", T0, { input: 777 });
  writeOpencode(box, { messages: [{ ...updated, updated: T0 + 60_000 }] });
  const out = scan(box);
  assert.equal(out.agents.opencode.messages, 1);
  assert.deepEqual(pick(only(out, "opencode"), "input", "messages"), [{ input: 777, messages: 1 }]);
  assert.equal(spent(out, "opencode"), spent(first, "opencode"));
  assert.equal(spent(first, "opencode"), 10);
});

test("an unchanged OpenCode database is not read again and keeps its figures", () => {
  const box = sandbox();
  writeOpencode(box, { messages: [ocAssistant("a1", T0)] });
  const first = scan(box);
  const again = scan(box);
  assert.equal(again.agents.opencode.messages, 0);
  assert.deepEqual([only(again, "opencode"), again.time], [only(first, "opencode"), first.time]);
});

test("OpenCode time adds up across two sessions and carries across scans", () => {
  const box = sandbox();
  const two = (id, session, created) => ({ ...ocAssistant(id, created), session });
  writeOpencode(box, { sessions: [{ id: "ses_1", directory: "/nowhere/oc" }, { id: "ses_2", directory: "/nowhere/oc" }],
    messages: [two("a1", "ses_1", T0), two("a2", "ses_1", T0 + 60_000), two("b1", "ses_2", T0 + 10_000), two("b2", "ses_2", T0 + 40_000)] });
  assert.equal(spent(scan(box), "opencode"), 60 + 30);
  writeOpencode(box, { sessions: [], messages: [two("a3", "ses_1", T0 + 100_000)] });
  assert.equal(spent(scan(box), "opencode"), 100 + 30);
});

test("no OpenCode copy is left after a damaged or an unknown database", () => {
  const box = sandbox();
  const path = join(box.home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "not a database at all, just bytes ".repeat(200));
  scan(box);
  assert.equal(existsSync(`${box.cache}.opencode`), false);
  rmSync(path);
  spawnSync("python3", ["-I", "-c", "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute('CREATE TABLE other (x)'); db.commit()", path]);
  scan(box);
  assert.equal(existsSync(`${box.cache}.opencode`), false);
});

test("files that share any response count as one main session, whichever is read first, across scans and through a third file", () => {
  const m = (n, s) => claudeLine({ id: `m${n}`, req: `r${n}`, s });
  const original = [m(1, 0), m(2, 60), m(3, 120)];
  const copy = [m(2, 60), m(3, 120), m(4, 180)];
  for (const [first, second] of [["0.jsonl", "a.jsonl"], ["a.jsonl", "0.jsonl"]]) {
    const box = sandbox();
    writeClaude(box, `p/${first}`, copy);
    writeClaude(box, `p/${second}`, original);
    assert.equal(spent(scan(box)), 180, first);
    assert.equal(spent(scan(box)), 180, first);
  }
  for (const [early, late] of [[copy, original], [original, copy]]) {
    const box = sandbox();
    writeClaude(box, "p/a.jsonl", early);
    assert.equal(spent(scan(box)), 120);
    writeClaude(box, "p/b.jsonl", late);
    assert.equal(spent(scan(box)), 180);
  }
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", original);
  writeClaude(box, "p/c.jsonl", [m(6, 150), m(4, 180), m(5, 240)]);
  assert.equal(spent(scan(box)), 120 + 90);
  writeClaude(box, "p/b.jsonl", [m(3, 120), m(4, 180)]);
  const out = scan(box);
  assert.equal(spent(out), 240);
  assert.equal(only(out).reduce((a, r) => a + r.messages, 0), 6);
});
