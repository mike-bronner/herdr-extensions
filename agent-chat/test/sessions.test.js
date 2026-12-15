import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const FOLDERS = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/project-folders.json", import.meta.url)), "utf8")).folders;
const NODE_DIR = dirname(process.execPath);
const SESSIONS = 20;
const FIRST_PROMPT = 200;
const STATE = 512 * 1024;
const BEAT = 2000;
const STALE = 15000;
const CWD = "/work/project";
const FIELDS = ["session_id", "modified_at", "bytes", "first_prompt", "title", "host", "held"];

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jsonl = (entries) => entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
const user = (content, extra = {}) => ({ type: "user", isSidechain: false, message: { role: "user", content }, ...extra });
const goneProcess = () => spawnSync(process.execPath, ["-e", ""]).pid;

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-sessions-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const version = join(base, "root", "host", "1.4.0");
  mkdirSync(version, { recursive: true });
  for (const file of ["host.mjs", "version.json", "package.json"]) cpSync(join(SOURCE, file), join(version, file));
  symlinkSync(join(SOURCE, "node_modules"), join(version, "node_modules"));
  mkdirSync(join(base, "home"));
  return { base, host: join(version, "host.mjs"), home: join(base, "home"), hosts: join(base, "root", "hosts") };
}

function sessions(ctx, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ctx.host, "sessions", ...args], { cwd: ctx.base, env: { PATH: NODE_DIR, HOME: ctx.home, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => (stdout += data));
    child.stderr.on("data", (data) => (stderr += data));
    child.on("close", (code) => resolve({ code, stdout, stderr, reply: stdout ? JSON.parse(stdout) : undefined }));
  });
}

const projectDir = (ctx, folder = "-work-project", root = join(ctx.home, ".claude")) => join(root, "projects", folder);

function transcript(ctx, id, entries = [user("hello")], { folder, at, root } = {}) {
  const dir = projectDir(ctx, folder, root);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  writeFileSync(path, jsonl(entries));
  if (at !== undefined) utimesSync(path, at / 1000, at / 1000);
  return path;
}

function hostFolder(ctx, name, { state, lock } = {}) {
  const dir = join(ctx.hosts, name);
  mkdirSync(dir, { recursive: true });
  if (state) writeFileSync(join(dir, "state.json"), JSON.stringify({ protocol: 1, id: name, session_id: name, beat_at: Date.now(), ended: null, ...state }));
  if (lock) writeFileSync(join(dir, "lock"), JSON.stringify(lock));
}

const ids = (reply) => reply.sessions.map((session) => session.session_id);
const promptOf = async (ctx, entries) => {
  transcript(ctx, uuid(1), entries);
  return (await sessions(ctx, ["--cwd", CWD])).reply.sessions[0].first_prompt;
};

test("sessions prints each transcript with the protocol's fields: id, modification time in ms, size, first prompt, title, host and held", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  const path = transcript(ctx, uuid(1), [user("Fix the flaky test")], { at });
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(Object.keys(reply), ["sessions", "config_dir"]);
  assert.equal(reply.config_dir, join(ctx.home, ".claude"));
  assert.deepEqual(Object.keys(reply.sessions[0]), FIELDS);
  assert.deepEqual(reply.sessions[0], { session_id: uuid(1), modified_at: at, bytes: readFileSync(path).length, first_prompt: "Fix the flaky test", title: null, host: null, held: false });
});

test("sessions reads the transcript folder under CLAUDE_CONFIG_DIR when it is set", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  transcript(ctx, uuid(1), [user("home")]);
  transcript(ctx, uuid(2), [user("config")], { root: config });
  const { code, reply } = await sessions(ctx, ["--cwd", CWD], { CLAUDE_CONFIG_DIR: config });
  assert.equal(code, 0);
  assert.deepEqual(reply.sessions.map((session) => [session.session_id, session.first_prompt]), [[uuid(2), "config"]]);
  assert.equal(reply.config_dir, config);
});

function miseCase(t, script) {
  const ctx = setup(t);
  const cwd = join(ctx.base, "project");
  const bin = join(ctx.base, "bin");
  mkdirSync(cwd);
  mkdirSync(bin);
  writeFileSync(join(bin, "mise"), `#!/bin/sh\n${script(ctx)}\n`);
  chmodSync(join(bin, "mise"), 0o755);
  const folder = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  transcript(ctx, uuid(1), [user("home")], { folder });
  transcript(ctx, uuid(2), [user("mise")], { folder, root: join(ctx.base, "mise-claude") });
  return { ctx, cwd, run: () => sessions(ctx, ["--cwd", cwd], { PATH: `${bin}:${NODE_DIR}` }) };
}

test("sessions reads the transcript folder under the CLAUDE_CONFIG_DIR that mise sets for --cwd", async (t) => {
  const { ctx, cwd, run } = miseCase(t, (ctx) => `printf '%s' "$PWD" > '${ctx.base}/mise-pwd'\nprintf '{"CLAUDE_CONFIG_DIR": "${ctx.base}/mise-claude"}'`);
  const { code, reply } = await run();
  assert.equal(code, 0);
  assert.deepEqual(reply.sessions.map((session) => [session.session_id, session.first_prompt]), [[uuid(2), "mise"]]);
  assert.equal(readFileSync(join(ctx.base, "mise-pwd"), "utf8"), cwd);
  assert.equal(reply.config_dir, join(ctx.base, "mise-claude"), "config_dir names the account mise sets for --cwd");
});

test("sessions with --config-dir reads that account folder's transcripts over the one mise sets for --cwd, and names it", async (t) => {
  const { ctx, run } = miseCase(t, (ctx) => `printf '{"CLAUDE_CONFIG_DIR": "${ctx.base}/mise-claude"}'`);
  const account = join(ctx.base, "record-claude");
  const folder = join(ctx.base, "project").replace(/[^a-zA-Z0-9]/g, "-");
  transcript(ctx, uuid(3), [user("record")], { folder, root: account });
  const { code, reply } = await sessions(ctx, ["--cwd", join(ctx.base, "project"), "--config-dir", account], { PATH: `${join(ctx.base, "bin")}:${NODE_DIR}` });
  assert.equal(code, 0);
  assert.deepEqual(reply.sessions.map((session) => [session.session_id, session.first_prompt]), [[uuid(3), "record"]]);
  assert.equal(reply.config_dir, account);
  assert.deepEqual((await run()).reply.sessions.map((session) => session.session_id), [uuid(2)], "without it, mise's account");
});

test("sessions reads the home folder's .claude when mise fails for --cwd", async (t) => {
  const { ctx, run } = miseCase(t, () => "exit 1");
  const { code, reply } = await run();
  assert.equal(code, 0);
  assert.deepEqual(reply.sessions.map((session) => [session.session_id, session.first_prompt]), [[uuid(1), "home"]]);
  assert.equal(reply.config_dir, join(ctx.home, ".claude"));
});

for (const { cwd, folder, seen, platform } of FOLDERS) {
  test(`sessions finds the transcripts of ${JSON.stringify(cwd)} in the folder Claude Code names ${folder.length > 60 ? `${folder.slice(0, 60)}…` : folder} (${seen})`, { skip: platform !== undefined && platform !== process.platform }, async (t) => {
    const ctx = setup(t);
    transcript(ctx, uuid(7), undefined, { folder });
    const { code, reply } = await sessions(ctx, ["--cwd", cwd]);
    assert.equal(code, 0);
    assert.deepEqual(ids(reply), [uuid(7)]);
  });
}

test("sessions resolves a symlinked --cwd to its real path before it names the folder", async (t) => {
  const ctx = setup(t);
  const real = join(ctx.base, "real");
  mkdirSync(real);
  symlinkSync(real, join(ctx.base, "link"));
  transcript(ctx, uuid(3), undefined, { folder: real.replace(/[^a-zA-Z0-9]/g, "-") });
  assert.deepEqual(ids((await sessions(ctx, ["--cwd", join(ctx.base, "link")])).reply), [uuid(3)]);
});

test("sessions keeps the 20 newest by modification time, newest first, and a tie goes by session_id ascending", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  for (let n = 1; n <= SESSIONS + 2; n++) transcript(ctx, uuid(n), undefined, { at: at + n * 1000 });
  transcript(ctx, uuid(90), undefined, { at: at + 10 * 1000 });
  transcript(ctx, uuid(91), undefined, { at: at + 4 * 1000 });
  transcript(ctx, uuid(92), undefined, { at: at + 4 * 1000 });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  const expected = [22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 90, 9, 8, 7, 6, 5, 4].map(uuid);
  assert.equal(reply.sessions.length, SESSIONS);
  assert.deepEqual(ids(reply), expected);
  assert.deepEqual(reply.sessions.map((session) => session.modified_at), [22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 10, 9, 8, 7, 6, 5, 4].map((n) => at + n * 1000));
});

test("a tie at the 20th place keeps the lower session_id", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  for (let n = 1; n <= SESSIONS - 1; n++) transcript(ctx, uuid(100 + n), undefined, { at: at + n * 1000 });
  transcript(ctx, uuid(2), undefined, { at });
  transcript(ctx, uuid(1), undefined, { at });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(reply.sessions.length, SESSIONS);
  assert.equal(ids(reply).at(-1), uuid(1));
  assert.ok(!ids(reply).includes(uuid(2)));
});

test("sessions lists only UUID-named .jsonl files, not folders, other files or other names", async (t) => {
  const ctx = setup(t);
  transcript(ctx, uuid(1));
  const dir = projectDir(ctx);
  mkdirSync(join(dir, `${uuid(2)}.jsonl`));
  mkdirSync(join(dir, uuid(3), "subagents"), { recursive: true });
  writeFileSync(join(dir, `${uuid(4)}.json`), "{}");
  writeFileSync(join(dir, "ABCDEF00-0000-4000-8000-000000000005.jsonl"), jsonl([user("upper")]));
  writeFileSync(join(dir, "notes.jsonl"), jsonl([user("notes")]));
  assert.deepEqual(ids((await sessions(ctx, ["--cwd", CWD])).reply), [uuid(1)]);
});

test("a project with no transcript folder prints no sessions and exits 0", async (t) => {
  const ctx = setup(t);
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(reply, { sessions: [], config_dir: join(ctx.home, ".claude") });
});

test("a transcript folder that cannot be read exits 1 with unreadable", async (t) => {
  const ctx = setup(t);
  mkdirSync(dirname(projectDir(ctx)), { recursive: true });
  writeFileSync(projectDir(ctx), "not a folder");
  const { code, reply, stderr } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 1);
  assert.deepEqual(reply, { error: "unreadable" });
  assert.ok(stderr.trim().length > 0);
});

test("a transcript that cannot be read exits 1 with unreadable", { skip: process.getuid?.() === 0 && "root reads a file of mode 0" }, async (t) => {
  const ctx = setup(t);
  chmodSync(transcript(ctx, uuid(1)), 0);
  const { code, reply, stderr } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 1);
  assert.deepEqual(reply, { error: "unreadable" });
  assert.ok(stderr.trim().length > 0);
});

test("a hosts folder that cannot be read exits 1 with unreadable", async (t) => {
  const ctx = setup(t);
  transcript(ctx, uuid(1));
  writeFileSync(ctx.hosts, "not a folder");
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 1);
  assert.deepEqual(reply, { error: "unreadable" });
});

test("first_prompt is the first user text, past queue operations, meta entries, tool results and other kinds", async (t) => {
  const ctx = setup(t);
  const entries = [
    { type: "queue-operation", operation: "enqueue", content: "queued text" },
    { type: "summary", summary: "a summary" },
    user("<local-command-caveat>caveat</local-command-caveat>", { isMeta: true }),
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "assistant text" }] } },
    user([{ type: "tool_result", tool_use_id: "t1", content: "tool output" }]),
    user("   "),
    "not json",
    user([{ type: "image", source: {} }, { type: "text", text: "first part" }, { type: "text", text: "second part" }]),
    user("later prompt"),
  ];
  const dir = projectDir(ctx);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${uuid(1)}.jsonl`), entries.map((entry) => (typeof entry === "string" ? `${entry}\n` : `${JSON.stringify(entry)}\n`)).join(""));
  assert.equal((await sessions(ctx, ["--cwd", CWD])).reply.sessions[0].first_prompt, "first part\nsecond part");
});

test("first_prompt is null when the transcript holds no user text", async (t) => {
  const ctx = setup(t);
  assert.equal(await promptOf(ctx, [{ type: "summary", summary: "s" }, user([{ type: "tool_result", tool_use_id: "t", content: "x" }])]), null);
});

test("first_prompt is cut to 200 characters, and a prompt of exactly 200 stays whole", async (t) => {
  const ctx = setup(t);
  assert.equal(await promptOf(ctx, [user("a".repeat(FIRST_PROMPT + 50))]), "a".repeat(FIRST_PROMPT));
  assert.equal(await promptOf(ctx, [user("b".repeat(FIRST_PROMPT))]), "b".repeat(FIRST_PROMPT));
  assert.equal(await promptOf(ctx, [user("c".repeat(FIRST_PROMPT - 1))]), "c".repeat(FIRST_PROMPT - 1));
});

test("first_prompt counts a character outside the BMP as one and never splits it", async (t) => {
  const ctx = setup(t);
  const emoji = "\u{1F600}";
  assert.equal(await promptOf(ctx, [user(emoji.repeat(FIRST_PROMPT + 1))]), emoji.repeat(FIRST_PROMPT));
  assert.equal(await promptOf(ctx, [user(`${"a".repeat(FIRST_PROMPT - 1)}${emoji}z`)]), `${"a".repeat(FIRST_PROMPT - 1)}${emoji}`);
});

function claudeRecord(ctx, name, record, root = join(ctx.home, ".claude")) {
  const dir = join(root, "sessions");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), typeof record === "string" ? record : JSON.stringify(record));
  return dir;
}

const heldOf = (reply) => Object.fromEntries(reply.sessions.map((session) => [session.session_id, session.held]));

test("held is true for a session a live Claude Code process's record names, and false for one whose process is gone, one no record names, and with no sessions folder", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2, 3]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
  assert.deepEqual(heldOf((await sessions(ctx, ["--cwd", CWD])).reply), { [uuid(3)]: false, [uuid(2)]: false, [uuid(1)]: false });
  const dead = goneProcess();
  claudeRecord(ctx, `${process.pid}.json`, { pid: process.pid, sessionId: uuid(1) });
  claudeRecord(ctx, `${dead}.json`, { pid: dead, sessionId: uuid(2) });
  claudeRecord(ctx, "broken.json", "{not json");
  claudeRecord(ctx, `${process.pid}.key`, { pid: process.pid, sessionId: uuid(3) });
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(heldOf(reply), { [uuid(3)]: false, [uuid(2)]: false, [uuid(1)]: true });
});

test("held reads the records under CLAUDE_CONFIG_DIR and under the home folder's .claude", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  for (const n of [1, 2, 3]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000, root: config });
  claudeRecord(ctx, "a.json", { pid: process.pid, sessionId: uuid(1) }, config);
  claudeRecord(ctx, "b.json", { pid: process.pid, sessionId: uuid(2) });
  assert.deepEqual(heldOf((await sessions(ctx, ["--cwd", CWD], { CLAUDE_CONFIG_DIR: config })).reply), { [uuid(3)]: false, [uuid(2)]: true, [uuid(1)]: true });
});

function accountCase(t) {
  const { ctx, cwd } = miseCase(t, (ctx) => `printf '{"CLAUDE_CONFIG_DIR": "${ctx.base}/mise-claude"}'`);
  const account = join(ctx.base, "record-claude");
  transcript(ctx, uuid(3), [user("record")], { folder: cwd.replace(/[^a-zA-Z0-9]/g, "-"), root: account });
  const run = () => sessions(ctx, ["--cwd", cwd, "--config-dir", account], { PATH: `${join(ctx.base, "bin")}:${NODE_DIR}` });
  return { ctx, account, run };
}

test("sessions with --config-dir counts a session as held when a live Claude Code record for it sits in that account folder's sessions", async (t) => {
  const { ctx, account, run } = accountCase(t);
  assert.deepEqual(heldOf((await run()).reply), { [uuid(3)]: false }, "no record, so the session is free");
  const dead = goneProcess();
  claudeRecord(ctx, `${dead}.json`, { pid: dead, sessionId: uuid(3) }, account);
  assert.deepEqual(heldOf((await run()).reply), { [uuid(3)]: false }, "a record whose process is gone holds nothing");
  claudeRecord(ctx, `${process.pid}.json`, { pid: process.pid, sessionId: uuid(3) }, account);
  assert.deepEqual(heldOf((await run()).reply), { [uuid(3)]: true });
});

test("sessions with --config-dir still counts a session as held when the live Claude Code record sits only in the account folder mise sets for --cwd, because the chat's host runs under that account", async (t) => {
  const { ctx, run } = accountCase(t);
  const mise = join(ctx.base, "mise-claude");
  claudeRecord(ctx, `${process.pid}.json`, { pid: process.pid, sessionId: uuid(9) }, mise);
  assert.deepEqual(heldOf((await run()).reply), { [uuid(3)]: false }, "a record for another session holds nothing");
  claudeRecord(ctx, `${process.pid}.json`, { pid: process.pid, sessionId: uuid(3) }, mise);
  assert.deepEqual(heldOf((await run()).reply), { [uuid(3)]: true });
});

test("held is true for every session when the Claude Code sessions folder cannot be read, so nothing counts as free", { skip: process.getuid?.() === 0 && "root reads a folder of mode 0" }, async (t) => {
  const ctx = setup(t);
  transcript(ctx, uuid(1));
  const dir = claudeRecord(ctx, "a.json", { pid: goneProcess(), sessionId: uuid(1) });
  chmodSync(dir, 0o000);
  let result;
  try {
    result = await sessions(ctx, ["--cwd", CWD]);
  } finally {
    chmodSync(dir, 0o700);
  }
  const { code, reply } = result;
  assert.equal(code, 0);
  assert.deepEqual(heldOf(reply), { [uuid(1)]: true });
});

test("host is ended for a host folder named by the session id whose host is gone or ended, and null with no host", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2, 3, 4]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
  hostFolder(ctx, uuid(1), { state: { ended: { at: Date.now(), code: 0, reason: "claude-exited", unsent: [] } }, lock: { pid: process.pid, at: Date.now() } });
  hostFolder(ctx, uuid(2), { state: {}, lock: { pid: goneProcess(), at: Date.now() } });
  hostFolder(ctx, uuid(3), { state: {} });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.deepEqual(Object.fromEntries(reply.sessions.map((session) => [session.session_id, session.host])), { [uuid(4)]: null, [uuid(3)]: "ended", [uuid(2)]: "ended", [uuid(1)]: "ended" });
});

test("host is alive for a host folder named by the session id whose lock is held", async (t) => {
  const ctx = setup(t);
  transcript(ctx, uuid(1));
  hostFolder(ctx, uuid(1), { state: {}, lock: { pid: process.pid, at: Date.now() } });
  assert.equal((await sessions(ctx, ["--cwd", CWD])).reply.sessions[0].host, "alive");
});

test("host follows a host folder whose state.json session_id is the session, as after /clear, and alive wins over ended", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
  hostFolder(ctx, uuid(50), { state: { session_id: uuid(1), ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } } });
  hostFolder(ctx, uuid(51), { state: { session_id: uuid(2), ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } } });
  hostFolder(ctx, uuid(52), { state: { session_id: uuid(2) }, lock: { pid: process.pid, at: Date.now() } });
  hostFolder(ctx, uuid(53), { state: { session_id: uuid(2), ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } } });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.deepEqual(Object.fromEntries(reply.sessions.map((session) => [session.session_id, session.host])), { [uuid(2)]: "alive", [uuid(1)]: "ended" });
});

test("a host folder named by the session id whose lock is held is alive when its state.json is missing, does not parse, or passes the state bound", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2, 3]) {
    transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
    hostFolder(ctx, uuid(n), { lock: { pid: process.pid, at: Date.now() } });
  }
  writeFileSync(join(ctx.hosts, uuid(2), "state.json"), "{not json");
  writeFileSync(join(ctx.hosts, uuid(3), "state.json"), JSON.stringify({ session_id: uuid(3), ended: null, pad: "x".repeat(STATE) }));
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(Object.fromEntries(reply.sessions.map((session) => [session.session_id, session.host])), { [uuid(3)]: "alive", [uuid(2)]: "alive", [uuid(1)]: "alive" });
});

test("a held host folder whose state.json passes the state bound, is an array or does not parse matches no session by session_id", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
  for (const n of [70, 71, 72]) hostFolder(ctx, uuid(n), { lock: { pid: process.pid, at: Date.now() } });
  writeFileSync(join(ctx.hosts, uuid(70), "state.json"), JSON.stringify({ session_id: uuid(2), ended: null, pad: "x".repeat(STATE) }));
  writeFileSync(join(ctx.hosts, uuid(71), "state.json"), JSON.stringify([{ session_id: uuid(2), ended: null }]));
  writeFileSync(join(ctx.hosts, uuid(72), "state.json"), `{"session_id": "${uuid(2)}", "ended": null`);
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(Object.fromEntries(reply.sessions.map((session) => [session.session_id, session.host])), { [uuid(2)]: null, [uuid(1)]: null });
});

test("the hosts scan skips a folder not named by a UUID, a plain file named by one, and a session_id that is not a string", async (t) => {
  const ctx = setup(t);
  for (const n of [1, 2, 3]) transcript(ctx, uuid(n), undefined, { at: 1795430400000 + n * 1000 });
  hostFolder(ctx, "not-a-uuid", { state: { session_id: uuid(1) }, lock: { pid: process.pid, at: Date.now() } });
  writeFileSync(join(ctx.hosts, uuid(2)), JSON.stringify({ session_id: uuid(2) }));
  hostFolder(ctx, uuid(60), { state: { session_id: 3 }, lock: { pid: process.pid, at: Date.now() } });
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(reply.sessions.map((session) => session.host), [null, null, null]);
});

test("a stale-held host folder that matches no listed session is never checked, so sessions answers within one beat", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - 2 * STALE;
  transcript(ctx, uuid(1));
  hostFolder(ctx, uuid(60), { state: { session_id: uuid(61), beat_at: old }, lock: { pid: process.pid, at: old } });
  let started = Date.now();
  const unmatched = await sessions(ctx, ["--cwd", CWD]);
  assert.ok(Date.now() - started < BEAT, `took ${Date.now() - started} ms`);
  assert.equal(unmatched.reply.sessions[0].host, null);
  hostFolder(ctx, uuid(62), { state: { session_id: uuid(1), beat_at: old }, lock: { pid: process.pid, at: old } });
  started = Date.now();
  const matched = await sessions(ctx, ["--cwd", CWD]);
  assert.ok(Date.now() - started >= 2 * BEAT, `took ${Date.now() - started} ms`);
  assert.equal(matched.reply.sessions[0].host, "ended");
});

for (const [label, args] of [
  ["a relative --cwd", ["--cwd", "work/project"]],
  ["a --cwd of a dot", ["--cwd", "."]],
  ["a --cwd with a control character", ["--cwd", "/work/pro\u0007ject"]],
  ["no --cwd", []],
  ["an empty --cwd", ["--cwd", ""]],
  ["an unknown argument", ["--cwd", CWD, "--id", uuid(1)]],
  ["--cwd given twice", ["--cwd", CWD, "--cwd", CWD]],
  ["a relative --config-dir", ["--cwd", CWD, "--config-dir", "x/.claude"]],
  ["an empty --config-dir", ["--cwd", CWD, "--config-dir", ""]],
]) {
  test(`sessions with ${label} exits 2 with bad-arguments and says why`, async (t) => {
    const ctx = setup(t);
    transcript(ctx, uuid(1));
    const { code, reply, stderr } = await sessions(ctx, args);
    assert.equal(code, 2);
    assert.deepEqual(reply, { error: "bad-arguments" });
    assert.ok(stderr.trim().length > 0);
  });
}

const TASK = '<scheduled-task name="triage" file="/Users/me/.claude/scheduled-tasks/triage/SKILL.md">\nThis is an automated run of a scheduled task.\n</scheduled-task>';
const typed = (text) => user(text, { origin: { kind: "human" }, promptSource: "typed", turnOrigin: "human" });
const scheduled = () => user(TASK, { origin: { kind: "task-notification", subkind: "scheduled-trigger", fireReason: "scheduled" }, promptSource: "system", turnOrigin: "scheduled" });
const sdkRun = (text = "Item ID: 654") => user(text, { promptSource: "sdk", turnOrigin: "sdk" });
const TITLE_TAIL = 64 * 1024;

test("sessions leaves out sessions whose first prompt is automated, and keeps those a person started or that carry no mark", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  const kinds = [
    [1, [typed("typed in a terminal")], true],
    [2, [user("asked in the desktop app", { origin: { kind: "human" }, promptSource: "sdk", turnOrigin: "human" })], true],
    [3, [user("asked in an older desktop app", { origin: { kind: "human" } })], true],
    [4, [user("written before Claude Code marked prompts")], true],
    [5, [user("<command-name>/clear</command-name>")], true],
    [6, [{ type: "summary", summary: "no prompt yet" }], true],
    [7, [scheduled(), typed("a person follows up")], false],
    [8, [user(TASK, { origin: { kind: "human" }, promptSource: "sdk", turnOrigin: "human" })], false],
    [9, [user(`\n  ${TASK}`)], false],
    [10, [sdkRun()], false],
    [11, [user("<task-notification>done</task-notification>", { origin: { kind: "task-notification" }, promptSource: "system", turnOrigin: "task_notification" })], false],
    [12, [user("a mark this host does not know", { turnOrigin: "future" })], false],
    [13, [user("a mark with no turn origin", { promptSource: "sdk" })], false],
    [14, [user("a sub-agent's prompt", { isSidechain: true, origin: { kind: "human" }, promptSource: "typed", turnOrigin: "human" })], false],
  ];
  for (const [n, entries] of kinds) transcript(ctx, uuid(n), entries, { at: at + n * 1000 });
  const { code, reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.equal(code, 0);
  assert.deepEqual(ids(reply), kinds.filter(([, , person]) => person).map(([n]) => uuid(n)).reverse());
});

test("a person's session is listed under any number of newer automated runs, and the 20 counts only listed sessions", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  for (let n = 1; n <= SESSIONS + 1; n++) transcript(ctx, uuid(n), [typed(`person ${n}`)], { at: at + n * 1000 });
  for (let n = 1; n <= 3 * SESSIONS; n++) transcript(ctx, uuid(100 + n), [n % 2 ? scheduled() : sdkRun()], { at: at + (n % 3 ? 100000 + n * 1000 : n * 1000 + 500) });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.deepEqual(ids(reply), Array.from({ length: SESSIONS }, (_, n) => uuid(SESSIONS + 1 - n)));
  assert.deepEqual(reply.sessions.map((session) => session.first_prompt), Array.from({ length: SESSIONS }, (_, n) => `person ${SESSIONS + 1 - n}`));
});

test("an automated-looking session that an agent-chat host ran is listed, by its host folder's name or its state.json session_id", async (t) => {
  const ctx = setup(t);
  const at = 1795430400000;
  transcript(ctx, uuid(1), [sdkRun("hello from a chat")], { at: at + 1000 });
  transcript(ctx, uuid(2), [sdkRun("after /clear in a chat")], { at: at + 2000 });
  transcript(ctx, uuid(3), [sdkRun()], { at: at + 3000 });
  hostFolder(ctx, uuid(1), { state: { ended: { at, code: 0 } } });
  hostFolder(ctx, uuid(60), { state: { session_id: uuid(2), ended: { at, code: 0 } } });
  const { reply } = await sessions(ctx, ["--cwd", CWD]);
  assert.deepEqual(ids(reply), [uuid(2), uuid(1)]);
  assert.deepEqual(reply.sessions.map((session) => session.host), ["ended", "ended"]);
});

const titleOf = async (ctx, entries) => {
  transcript(ctx, uuid(1), entries);
  return (await sessions(ctx, ["--cwd", CWD])).reply.sessions[0].title;
};

test("title is Claude Code's stored title: the last custom title, else the last AI title, trimmed, and null without one", async (t) => {
  const ctx = setup(t);
  const custom = (customTitle) => ({ type: "custom-title", customTitle, sessionId: uuid(1) });
  const ai = (aiTitle) => ({ type: "ai-title", aiTitle, sessionId: uuid(1) });
  assert.equal(await titleOf(ctx, [user("p"), custom("Named"), ai("Generated")]), "Named");
  assert.equal(await titleOf(ctx, [user("p"), ai("Old"), ai("  New  "), custom("First"), custom("Renamed")]), "Renamed");
  assert.equal(await titleOf(ctx, [user("p"), ai("Generated"), custom("Named"), custom("  ")]), "Generated");
  assert.equal(await titleOf(ctx, [user("p"), ai(7), custom(null)]), null);
  assert.equal(await titleOf(ctx, [user("p"), { type: "summary", summary: "a summary" }]), null);
  assert.equal(await titleOf(ctx, [user("p")]), null);
});

test("title is read from the transcript's last 64 KiB, as Claude Code appends it again each turn", async (t) => {
  const ctx = setup(t);
  const early = { type: "ai-title", aiTitle: "Early", sessionId: uuid(1) };
  const late = { type: "ai-title", aiTitle: "Late", sessionId: uuid(1) };
  assert.equal(await titleOf(ctx, [user("p"), early, user("x".repeat(TITLE_TAIL))]), null);
  assert.equal(await titleOf(ctx, [user("p"), early, user("x".repeat(TITLE_TAIL)), late]), "Late");
});

test("title is cut to 200 characters like first_prompt, and never splits a character outside the BMP", async (t) => {
  const ctx = setup(t);
  assert.equal(await titleOf(ctx, [user("p"), { type: "custom-title", customTitle: "t".repeat(FIRST_PROMPT + 9) }]), "t".repeat(FIRST_PROMPT));
  assert.equal(await titleOf(ctx, [user("p"), { type: "custom-title", customTitle: "😀".repeat(FIRST_PROMPT + 1) }]), "😀".repeat(FIRST_PROMPT));
});
