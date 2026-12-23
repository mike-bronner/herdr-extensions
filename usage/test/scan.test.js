import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAUNCH, parseScan, runScan, SCAN_TIMEOUT_MS } from "../mods/usage/scan.js";
import { estimate, priceOf, PRICES } from "../mods/usage/prices.js";

const SCAN = join(dirname(fileURLToPath(import.meta.url)), "../mods/usage/scan.py");
const SECRET = "fixture-private-prompt-text-4242";
const EMAIL = "someone@example.com";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "usage-scan-"));
  const home = join(root, "home");
  mkdirSync(home);
  return { root, home, cache: join(root, "cache", "scan.sqlite") };
}

function scan(box, extra = [], env = {}) {
  const r = spawnSync("python3", [SCAN, "--since", "2026-12-01", "--cache", box.cache, ...extra], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: box.home, TZ: "UTC", ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function claudeLine({ id = "msg_1", req = "req_1", ts = "2026-12-10T10:00:00.000Z", cwd = "/nowhere/project", model = "claude-opus-5-5", usage = {} } = {}) {
  return JSON.stringify({
    parentUuid: null, type: "assistant", timestamp: ts, cwd, sessionId: "s-1", requestId: req,
    message: {
      model, id, type: "message", role: "assistant", content: [{ type: "text", text: `${SECRET} ${EMAIL}` }],
      usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 15, ephemeral_1h_input_tokens: 25 }, ...usage },
    },
  }) + "\n";
}

const userLine = (ts = "2026-12-10T09:59:00.000Z") => JSON.stringify({ type: "user", timestamp: ts, cwd: "/nowhere/project", message: { role: "user", content: SECRET } }) + "\n";

function writeClaude(box, rel, lines, folder = ".claude") {
  const path = join(box.home, folder, "projects", rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.join(""));
  return path;
}

const only = (out, agent = "claude") => out.rows.filter((r) => r.agent === agent);
const total = (rows, f) => rows.reduce((s, r) => s + r[f], 0);

test("a response written on several lines counts once, with the figures of its last line", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [
    userLine(),
    claudeLine({ usage: { output_tokens: 1 } }),
    claudeLine({ ts: "2026-12-10T10:00:02.000Z", usage: { output_tokens: 5 } }),
    claudeLine({ ts: "2026-12-10T10:00:04.000Z", usage: { output_tokens: 99 } }),
  ]);
  const rows = only(scan(box));
  assert.equal(rows.length, 1);
  assert.deepEqual({ messages: rows[0].messages, output: rows[0].output, input: rows[0].input, cacheRead: rows[0].cacheRead, cacheWrite: rows[0].cacheWrite, cacheWriteLong: rows[0].cacheWriteLong },
    { messages: 1, output: 99, input: 10, cacheRead: 30, cacheWrite: 15, cacheWriteLong: 25 });
});

test("a response copied into a resumed session's file counts once", () => {
  const box = sandbox();
  writeClaude(box, "p/first.jsonl", [claudeLine({ id: "msg_a" }), claudeLine({ id: "msg_b", req: "req_b", ts: "2026-12-10T10:01:00.000Z" })]);
  writeClaude(box, "p/resumed.jsonl", [claudeLine({ id: "msg_a" }), claudeLine({ id: "msg_b", req: "req_b", ts: "2026-12-10T10:01:00.000Z" }), claudeLine({ id: "msg_c", req: "req_c", ts: "2026-12-10T10:02:00.000Z" })]);
  const rows = only(scan(box));
  assert.equal(total(rows, "messages"), 3);
  assert.equal(total(rows, "input"), 30);
});

test("sub-agent files and every ~/.claude-* folder are read", () => {
  const box = sandbox();
  writeClaude(box, "p/s/subagents/agent-1.jsonl", [claudeLine({ id: "msg_sub" })]);
  writeClaude(box, "p/b.jsonl", [claudeLine({ id: "msg_other" })], ".claude-work");
  const out = scan(box);
  assert.equal(total(only(out), "messages"), 2);
  assert.equal(out.agents.claude.status, "found");
});

test("a synthetic model line is left out", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ model: "<synthetic>" }), claudeLine({ id: "msg_2", req: "req_2" })]);
  const rows = only(scan(box));
  assert.deepEqual(rows.map((r) => r.model), ["claude-opus-5-5"]);
});

test("a file that grows is read only from where the last scan stopped, and a half-written line waits", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "msg_1" })]);
  const first = scan(box);
  assert.equal(first.stats.bytesRead, statSync(path).size);
  const added = claudeLine({ id: "msg_2", req: "req_2", ts: "2026-12-10T10:01:00.000Z" });
  appendFileSync(path, added.slice(0, 40));
  const partial = scan(box);
  assert.equal(total(only(partial), "messages"), 1);
  assert.equal(partial.stats.bytesRead, 0);
  appendFileSync(path, added.slice(40));
  const grown = scan(box);
  assert.equal(grown.stats.bytesRead, Buffer.byteLength(added));
  assert.equal(total(only(grown), "messages"), 2);
  const again = scan(box);
  assert.equal(again.stats.filesRead, 0);
  assert.equal(again.stats.bytesRead, 0);
});

test("a file that shrinks is read again from its start", () => {
  const box = sandbox();
  const path = writeClaude(box, "p/a.jsonl", [claudeLine({ id: "msg_1" }), claudeLine({ id: "msg_2", req: "req_2", ts: "2026-12-10T10:01:00.000Z" })]);
  scan(box);
  writeFileSync(path, claudeLine({ id: "msg_1", usage: { output_tokens: 500 } }));
  const out = scan(box);
  assert.equal(out.stats.bytesRead, statSync(path).size);
  assert.equal(total(only(out), "output"), 520);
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

test("time adds the steps between records of one session and leaves out gaps over 5 minutes", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [
    claudeLine({ id: "m1", req: "r1", ts: "2026-12-10T10:00:00.000Z" }),
    claudeLine({ id: "m2", req: "r2", ts: "2026-12-10T10:01:00.000Z" }),
    claudeLine({ id: "m3", req: "r3", ts: "2026-12-10T10:07:40.000Z" }),
    claudeLine({ id: "m4", req: "r4", ts: "2026-12-10T10:08:10.000Z" }),
  ]);
  writeClaude(box, "p/b.jsonl", [
    claudeLine({ id: "m5", req: "r5", ts: "2026-12-10T10:00:00.000Z" }),
    claudeLine({ id: "m6", req: "r6", ts: "2026-12-10T10:05:00.000Z" }),
  ]);
  assert.equal(total(only(scan(box)), "seconds"), 60 + 30 + 300);
});

test("a day is the local calendar day of the record", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ ts: "2026-12-10T03:00:00.000Z" })]);
  assert.deepEqual(only(scan(box, [], { TZ: "America/Los_Angeles" })).map((r) => r.day), ["2026-12-09"]);
});

test("records before the range are left out of the figures", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "old", ts: "2026-11-20T10:00:00.000Z" }), claudeLine({ id: "new" })]);
  assert.deepEqual(only(scan(box)).map((r) => r.day), ["2026-12-10"]);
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

test("worktrees and subfolders count as their repository, removed worktrees included", () => {
  const box = sandbox();
  const repo = join(box.home, "Developer", "shop");
  git(repo);
  mkdirSync(join(repo, "src"), { recursive: true });
  worktree(repo, join(box.home, "Developer", "worktrees", "shop", "live-unit"), "live-unit");
  const plain = join(box.home, "Documents", "notes");
  mkdirSync(plain, { recursive: true });
  const cwds = [
    repo,
    join(repo, "src"),
    join(box.home, "Developer", "worktrees", "shop", "live-unit"),
    join(box.home, "Developer", "worktrees", "shop", "gone-unit"),
    join(repo, ".claude", "worktrees", "gone"),
    join(box.home, "Developer", "worktrees", "elsewhere", "gone-unit"),
    plain,
  ];
  writeClaude(box, "p/a.jsonl", cwds.map((cwd, i) => claudeLine({ id: `m${i}`, req: `r${i}`, cwd })));
  const projects = Object.fromEntries(only(scan(box)).map((r) => [r.project, r.messages]));
  assert.deepEqual(projects, { [repo]: 5, [join(box.home, "Developer", "worktrees", "elsewhere")]: 1, [plain]: 1 });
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

test("a record made in a temporary folder counts toward the session's own project", () => {
  const box = sandbox();
  const repo = "/nowhere/site";
  writeClaude(box, "p/a.jsonl", [claudeLine({ id: "m1", cwd: repo }), claudeLine({ id: "m2", req: "r2", cwd: "/private/tmp/claude-1/scratch" })]);
  assert.deepEqual(only(scan(box)).map((r) => [r.project, r.messages]), [[repo, 2]]);
});

function codexLines(kind, cwd = "/nowhere/codex") {
  const meta = { timestamp: "2026-12-10T10:00:00.000Z", type: "session_meta", payload: { id: "sess", cwd, base_instructions: SECRET } };
  const turn = { timestamp: "2026-12-10T10:00:01.000Z", type: "turn_context", payload: { cwd, model: "gpt-6-luna" } };
  const usage = (input, cached, output) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
  const count = (ts, last, totalUsage) => ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: totalUsage, last_token_usage: last } } });
  const record = (ts, id, u) => ({ timestamp: ts, type: "token_usage_record", payload: { response_id: id, model: "gpt-6-luna", usage: u } });
  const lines = kind === "records"
    ? [meta, turn, record("2026-12-10T10:00:10.000Z", "resp_1", usage(1000, 800, 50)), count("2026-12-10T10:00:10.000Z", usage(1000, 800, 50), usage(1000, 800, 50)),
      record("2026-12-10T10:00:40.000Z", "resp_2", usage(2000, 1500, 70)), count("2026-12-10T10:00:40.000Z", usage(2000, 1500, 70), usage(3000, 2300, 120))]
    : [meta, turn, count("2026-12-10T10:00:10.000Z", usage(1000, 800, 50), usage(1000, 800, 50)), count("2026-12-10T10:00:11.000Z", usage(1000, 800, 50), usage(1000, 800, 50)),
      count("2026-12-10T10:00:40.000Z", usage(2000, 1500, 70), usage(3000, 2300, 120))];
  return lines.map((l) => JSON.stringify(l) + "\n").join("");
}

function writeCodex(box, name, text, folder = "sessions") {
  const path = join(box.home, ".codex", folder, "2026", "12", "10", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("Codex cached input is taken out of its input figure", () => {
  const box = sandbox();
  writeCodex(box, "rollout-a.jsonl", codexLines("records"));
  const rows = only(scan(box), "codex");
  assert.deepEqual(rows.map((r) => ({ model: r.model, input: r.input, cacheRead: r.cacheRead, output: r.output, messages: r.messages, seconds: r.seconds })),
    [{ model: "gpt-6-luna", input: 700, cacheRead: 2300, output: 120, messages: 2, seconds: 30 }]);
});

test("older Codex files without usage records count each step once from its token count events", () => {
  const box = sandbox();
  writeCodex(box, "rollout-a.jsonl", codexLines("counts"));
  writeCodex(box, "rollout-b.jsonl", codexLines("counts"), "archived_sessions");
  const rows = only(scan(box), "codex");
  assert.deepEqual(rows.map((r) => ({ input: r.input, cacheRead: r.cacheRead, output: r.output, messages: r.messages })), [{ input: 700, cacheRead: 2300, output: 120, messages: 2 }]);
});

function writeOpencode(box, mode = "wal") {
  const path = join(box.home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(dirname(path), { recursive: true });
  const r = spawnSync("python3", ["-c", `
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("PRAGMA journal_mode = ${mode}")
db.execute("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, title TEXT, model TEXT, cost REAL, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER, time_created INTEGER, time_updated INTEGER)")
db.execute("CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)")
t = 1797328800000
db.execute("INSERT INTO session_v2 VALUES ('ses_1', '/nowhere/oc', ?, '{\\"id\\":\\"seaglass-alpha\\",\\"providerID\\":\\"opencode\\"}', 0.25, 100, 20, 5, 300, 40, ?, ?)", (sys.argv[2], t, t + 120000))
for i, step in enumerate((0, 30000, 60000, 500000)):
    db.execute("INSERT INTO session_message VALUES (?, 'ses_1', 'assistant', ?, ?)", ("m%d" % i, t + step, sys.argv[2]))
db.commit()
db.close()
`, path, SECRET], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return path;
}

test("OpenCode sessions give their recorded cost, tokens and time, and the database is only read", () => {
  const box = sandbox();
  const path = writeOpencode(box);
  const before = readFileSync(path);
  const out = scan(box);
  const rows = only(out, "opencode");
  assert.deepEqual(rows.map((r) => ({ model: r.model, input: r.input, output: r.output, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite, recordedCost: r.recordedCost, seconds: r.seconds })),
    [{ model: "seaglass-alpha", input: 100, output: 25, cacheRead: 300, cacheWrite: 40, recordedCost: 0.25, seconds: 60 }]);
  assert.equal(out.agents.opencode.status, "found");
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(dirname(path)), ["opencode.db"]);
  assert.equal(existsSync(`${box.cache}.opencode`), false);
  assert.equal(scan(box).agents.opencode.sessions, 0);
  spawnSync("python3", ["-c", "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute('UPDATE session_v2 SET tokens_input = 900, time_updated = time_updated + 1000'); db.commit()", path]);
  const updated = scan(box);
  assert.equal(updated.agents.opencode.sessions, 1);
  assert.deepEqual(only(updated, "opencode").map((r) => [r.input, r.messages]), [[900, 1]]);
});

test("an OpenCode database of an unknown form is named, not counted as zero", () => {
  const box = sandbox();
  const path = join(box.home, ".local", "share", "opencode", "opencode.db");
  mkdirSync(dirname(path), { recursive: true });
  spawnSync("python3", ["-c", "import sqlite3,sys; db=sqlite3.connect(sys.argv[1]); db.execute('CREATE TABLE other (x)'); db.commit()", path]);
  const out = scan(box);
  assert.deepEqual(out.agents.opencode, { status: "error", error: "OpenCode's database has a form the scan does not know" });
});

test("agents with no records are reported as not found", () => {
  const box = sandbox();
  const out = scan(box);
  assert.deepEqual(out.agents, { claude: { status: "none", files: 0 }, codex: { status: "none", files: 0 }, opencode: { status: "none" } });
  assert.deepEqual(out.rows, []);
});

test("a scan out of time says it is incomplete, and the next scan goes on", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const cut = scan(box, ["--budget", "0"]);
  assert.equal(cut.complete, false);
  assert.equal(cut.stats.pending, 1);
  const rest = scan(box);
  assert.equal(rest.complete, true);
  assert.equal(total(only(rest), "messages"), 1);
});

test("no prompt, reply or email reaches the output or the saved state", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [userLine(), claudeLine()]);
  writeCodex(box, "rollout-a.jsonl", codexLines("records"));
  writeOpencode(box);
  const r = spawnSync("python3", [SCAN, "--since", "2026-12-01", "--cache", box.cache], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: box.home, TZ: "UTC" } });
  for (const text of [r.stdout, ...readdirSync(dirname(box.cache)).map((f) => readFileSync(join(dirname(box.cache), f), "latin1"))]) {
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes(EMAIL), false);
    assert.equal(text.includes("msg_1"), false);
  }
});

test("the launcher names a machine without Python 3 instead of reporting zero", () => {
  const box = sandbox();
  const r = spawnSync("/bin/sh", ["-c", LAUNCH, "scan", "print(1)"], { encoding: "utf8", env: { PATH: box.root } });
  const out = parseScan({ code: r.status, stdout: r.stdout, stderr: r.stderr });
  assert.deepEqual(out, { ok: false, error: "Python 3 is not installed on this machine, so its usage history cannot be read" });
});

test("the launcher runs the scan with its arguments", () => {
  const box = sandbox();
  writeClaude(box, "p/a.jsonl", [claudeLine()]);
  const r = spawnSync("/bin/sh", ["-c", LAUNCH, "scan", readFileSync(SCAN, "utf8"), "--since", "2026-12-01", "--cache", box.cache], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: box.home, TZ: "UTC" } });
  const out = parseScan({ code: r.status, stdout: r.stdout, stderr: r.stderr });
  assert.equal(out.ok, true, r.stderr);
  assert.equal(out.since, "2026-12-01");
  assert.equal(out.rows.length, 1);
});

test("runScan sends the script through the launcher to the named machine", async () => {
  let seen;
  const exec = async (cmd, args, options) => {
    seen = { cmd, args, options };
    return { code: 0, stdout: JSON.stringify({ version: 1, ok: true, host: "box", since: "2026-12-01", complete: true, agents: {}, rows: [], stats: {} }), stderr: "" };
  };
  const out = await runScan({ exec, script: "SCRIPT", on: "studio", since: "2026-12-01", budget: 60 });
  assert.equal(out.ok, true);
  assert.deepEqual(seen, { cmd: "/bin/sh", args: ["-c", LAUNCH, "scan", "SCRIPT", "--since", "2026-12-01", "--budget", "60"], options: { on: "studio", timeout: SCAN_TIMEOUT_MS } });
});

test("runScan names an unreachable machine and a missing script", async () => {
  const exec = async () => { throw new Error("machine unreachable"); };
  assert.deepEqual(await runScan({ exec, script: "x", since: "2026-12-01" }), { ok: false, error: "Could not run the usage scan: machine unreachable" });
  assert.deepEqual(await runScan({ exec, script: null, since: "2026-12-01" }), { ok: false, error: "The scan script is missing from the mod's folder" });
});

test("parseScan refuses a failed, empty or malformed answer", () => {
  const good = { day: "2026-12-10", agent: "claude", project: "/p", model: "m", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, seconds: 0, messages: 1, recordedCost: null };
  const answer = (o) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 1, ok: true, agents: {}, ...o }) });
  assert.deepEqual(parseScan({ code: 1, stdout: "", stderr: "boom" }), { ok: false, error: "The usage scan exited with code 1" });
  assert.deepEqual(parseScan({ code: 0, stdout: "", stderr: "" }), { ok: false, error: "The usage scan returned no figures" });
  assert.deepEqual(parseScan({ code: 0, stdout: '{"version":1,"ok":false,"error":"busy"}', stderr: "" }), { ok: false, error: "Another usage scan is running on this machine" });
  assert.deepEqual(parseScan({ code: 0, stdout: '{"version":2,"ok":true}', stderr: "" }), { ok: false, error: "The scan answered in a form the mod does not know" });
  assert.deepEqual(parseScan(answer({ rows: [{ ...good, input: -1 }] })), { ok: false, error: "The scan answered in a form the mod does not know" });
  assert.deepEqual(parseScan(answer({ rows: [{ ...good, day: "yesterday" }] })), { ok: false, error: "The scan answered in a form the mod does not know" });
  assert.deepEqual(parseScan(answer({ rows: [{ ...good, recordedCost: "1" }] })), { ok: false, error: "The scan answered in a form the mod does not know" });
  assert.equal(parseScan(answer({ rows: [good] })).ok, true);
});

const row = (over) => ({ day: "2026-12-10", agent: "claude", project: "/p", model: "claude-opus-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, seconds: 0, messages: 1, recordedCost: null, ...over });

test("estimate prices each token kind at its list price", () => {
  const { rows, unpriced } = estimate([row({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, cacheWriteLong: 1e6 })]);
  assert.deepEqual(unpriced, []);
  assert.equal(rows[0].costSource, "list");
  assert.ok(Math.abs(rows[0].cost - (4 + 20 + 0.2 + 5 + 8)) < 1e-9);
});

test("estimate names unpriced models and leaves their cost empty, not zero", () => {
  const { rows, unpriced } = estimate([row({ model: "claude-new-9", input: 5 }), row({ model: "claude-new-9", day: "2026-12-11" }), row({ agent: "codex", model: "gpt-6-luna", input: 1e6 })]);
  assert.deepEqual(rows.map((r) => r.cost), [null, null, 0.1]);
  assert.deepEqual(unpriced, [{ agent: "claude", model: "claude-new-9" }]);
});

test("estimate keeps an agent's recorded cost, a recorded zero included", () => {
  const { rows, unpriced } = estimate([row({ agent: "opencode", model: "free-model", recordedCost: 0 })]);
  assert.deepEqual(rows.map((r) => [r.cost, r.costSource]), [[0, "recorded"]]);
  assert.deepEqual(unpriced, []);
});

test("model names with a date or a context tag find their price", () => {
  assert.deepEqual(priceOf("claude", "claude-sonnet-4-5-20250929"), PRICES.anthropic.models["claude-sonnet-4-5"]);
  assert.deepEqual(priceOf("claude", "claude-opus-5-5[1m]"), PRICES.anthropic.models["claude-opus-5-5"]);
  assert.equal(priceOf("claude", "claude-opus-5-5 (fast)"), null);
  assert.equal(priceOf("opencode", "gpt-6-luna"), null);
});

test("every price list names its source page and the date it was read", () => {
  for (const list of Object.values(PRICES)) {
    assert.match(list.source, /^https:\/\//);
    assert.match(list.checked, /^\d{4}-\d{2}-\d{2}$/);
    for (const p of Object.values(list.models)) assert.equal(p.length, 5);
  }
});
