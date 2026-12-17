import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSource } from "../mods/agent-chat/source.js";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const STREAM = fileURLToPath(new URL("./fixtures/stream/", import.meta.url));
const NODE_DIR = mkdtempSync(join(tmpdir(), "agent-chat-node-"));
symlinkSync(process.execPath, join(NODE_DIR, "node"));
process.on("exit", () => rmSync(NODE_DIR, { recursive: true, force: true }));
const KIB = 1024;
const MIB = KIB * KIB;
const LIMITS = { beat: 2000, stale: 15000, segment: 256 * KIB, state: 512 * KIB, init: 512 * KIB, live: 256 * KIB, tailWait: 25000, tailBytes: 256 * KIB, tailBytesMax: MIB, tailSettle: 100, tailPoll: 250 };
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const FIELDS = ["protocol", "run", "from", "next", "gap", "lines", "live", "state", "alive", "init"];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bytes = (text) => Buffer.byteLength(text);
const parseLines = (text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const note = (seq, text = `line ${seq}`) => ({ seq, at: 1, kind: "notice", level: "info", source: "host", text });
const jsonl = (lines) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
const segmentName = (first) => `${String(first).padStart(12, "0")}.jsonl`;
const seqs = (reply) => reply.lines.map((line) => line.seq);
const putJson = (path, value) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value));
  renameSync(`${path}.tmp`, path);
};
const goneProcess = () => spawnSync(process.execPath, ["-e", ""]).pid;

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-tail-")));
  const children = [];
  t.after(async () => {
    for (const child of children) child.kill("SIGKILL");
    await Promise.all(children.map((child) => child.closed));
    for (const child of children) {
      for (const { pid } of child.record?.() ?? []) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
    rmSync(base, { recursive: true, force: true });
  });
  const version = join(base, "root", "host", "1.4.0");
  mkdirSync(version, { recursive: true });
  for (const file of ["host.mjs", "version.json", "package.json"]) cpSync(join(SOURCE, file), join(version, file));
  symlinkSync(join(SOURCE, "node_modules"), join(version, "node_modules"));
  for (const folder of ["home", "project"]) mkdirSync(join(base, folder));
  return { base, children, host: join(version, "host.mjs"), dir: join(base, "root", "hosts", ID), home: join(base, "home"), project: join(base, "project") };
}

function spawned(ctx, args, env = {}) {
  const child = spawn(process.execPath, [ctx.host, ...args], { cwd: ctx.project, env: { PATH: NODE_DIR, HOME: ctx.home, ...env } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (data) => (stdout += data));
  child.stderr.on("data", (data) => (stderr += data));
  child.closed = new Promise((resolve) => child.on("close", (code) => resolve({ code, stdout, stderr })));
  ctx.children.push(child);
  return child;
}

async function tail(ctx, args, during) {
  const started = Date.now();
  const child = spawned(ctx, ["tail", "--id", ID, ...args]);
  await during?.();
  const { code, stdout, stderr } = await child.closed;
  return { code, stdout, stderr, reply: stdout ? JSON.parse(stdout) : undefined, ms: Date.now() - started };
}

function writeState(ctx, fields = {}) {
  const firsts = existsSync(join(ctx.dir, "log")) ? readdirSync(join(ctx.dir, "log")).filter((name) => name.endsWith(".jsonl")).sort() : [];
  const now = Date.now();
  const state = { protocol: 1, version: "1.0.0", id: ID, run: 1, pid: process.pid, started_at: now, beat_at: now, session_id: ID, cwd: ctx.project, model: null, permission_mode: "default", session_state: "idle", first_seq: firsts.length ? Number(firsts[0].slice(0, 12)) : 1, segments: firsts.map((name) => ({ first: Number(name.slice(0, 12)), bytes: bytes(readFileSync(join(ctx.dir, "log", name), "utf8")) })), requests: [], queue: { paused: false, items: [] }, bangs: [], pending_context: 0, tasks: [], ended: null, ...fields };
  putJson(join(ctx.dir, "state.json"), state);
  return state;
}

function hostFolder(ctx, { segments = [[note(1)]], state = {}, lock = { pid: process.pid, at: Date.now() }, live, init } = {}) {
  mkdirSync(join(ctx.dir, "log"), { recursive: true });
  mkdirSync(join(ctx.dir, "in"), { recursive: true });
  for (const lines of segments) writeFileSync(join(ctx.dir, "log", segmentName(lines[0].seq)), jsonl(lines));
  if (lock) writeFileSync(join(ctx.dir, "lock"), JSON.stringify(lock));
  if (live) writeFileSync(join(ctx.dir, "live.json"), JSON.stringify(live));
  if (init) writeFileSync(join(ctx.dir, "init.json"), JSON.stringify(init));
  return writeState(ctx, state);
}

const append = (ctx, lines) => {
  const names = readdirSync(join(ctx.dir, "log")).sort();
  appendFileSync(join(ctx.dir, "log", names.at(-1)), jsonl(lines));
};

const fakeWire = (ctx, messages) => {
  const plain = parseLines(readFileSync(join(STREAM, "plain.wire.jsonl"), "utf8"));
  const init = plain.find((line) => line.dir === "out" && line.msg.type === "control_response" && "commands" in (line.msg.response?.response ?? {}));
  const path = join(ctx.base, `wire-${randomUUID()}.jsonl`);
  writeFileSync(path, jsonl([init, ...messages]));
  return path;
};

function runHost(ctx, wire, { hold = false } = {}) {
  const record = join(ctx.base, `record-${randomUUID()}.jsonl`);
  const child = spawned(ctx, ["run", "--id", ID, "--claude", FAKE], { FAKE_CLAUDE_WIRE: wire, FAKE_CLAUDE_RECORD: record, ...(hold ? { FAKE_CLAUDE_HOLD: "1" } : {}) });
  child.record = () => (existsSync(record) ? parseLines(readFileSync(record, "utf8")) : []);
  return child;
}

const logOf = (ctx) => readdirSync(join(ctx.dir, "log")).sort().flatMap((name) => parseLines(readFileSync(join(ctx.dir, "log", name), "utf8")));

async function waitFor(check, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    try {
      const value = check();
      if (value) return value;
    } catch {}
  }
  throw new Error(`timed out waiting for ${check}`);
}

test("tail returns the whole lines from --from on across segments, with the protocol's reply fields", async (t) => {
  const ctx = setup(t);
  const state = hostFolder(ctx, { segments: [[note(1), note(2), note(3)], [note(4), note(5), note(6)]] });
  const { code, reply } = await tail(ctx, ["--from", "2"]);
  assert.equal(code, 0);
  assert.deepEqual(Object.keys(reply), FIELDS);
  assert.deepEqual(reply, { protocol: 1, run: 1, from: 2, next: 7, gap: false, lines: [2, 3, 4, 5, 6].map((seq) => note(seq)), live: null, state, alive: true, init: null });
});

test("a last line without its newline is not returned until it is whole", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1), note(2)]] });
  appendFileSync(join(ctx.dir, "log", segmentName(1)), JSON.stringify(note(3)).slice(0, 20));
  const { reply } = await tail(ctx, ["--from", "1"]);
  assert.deepEqual([seqs(reply), reply.next], [[1, 2], 3]);
});

test("--max-bytes bounds the line text of a reply, and one line still comes back when it alone is longer", async (t) => {
  const ctx = setup(t);
  const lines = [1, 2, 3, 4].map((seq) => note(seq, "é".repeat(100)));
  const size = bytes(JSON.stringify(lines[0]));
  hostFolder(ctx, { segments: [lines] });
  const at = async (max) => (await tail(ctx, ["--from", "1", "--max-bytes", String(max)])).reply;
  assert.deepEqual([seqs(await at(2 * size)), (await at(2 * size)).next], [[1, 2], 3]);
  assert.deepEqual(seqs(await at(2 * size - 1)), [1]);
  assert.deepEqual(seqs(await at(1)), [1]);
  assert.deepEqual(seqs(await at(4 * size)), [1, 2, 3, 4]);
});

test("--max-bytes defaults to the tail bytes bound and is capped at the tail bytes maximum", async (t) => {
  const ctx = setup(t);
  const lines = Array.from({ length: 12 }, (_, index) => note(index + 1, "x".repeat(100 * KIB)));
  const size = bytes(JSON.stringify(lines[0]));
  assert.ok(2 * size <= LIMITS.tailBytes && 3 * size > LIMITS.tailBytes);
  assert.ok(10 * size <= LIMITS.tailBytesMax && 11 * size > LIMITS.tailBytesMax);
  hostFolder(ctx, { segments: lines.map((line) => [line]) });
  assert.deepEqual(seqs((await tail(ctx, ["--from", "1"])).reply), [1, 2]);
  assert.deepEqual(seqs((await tail(ctx, ["--from", "1", "--max-bytes", String(4 * MIB)])).reply), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("--from latest returns no lines and next past the newest whole line", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1), note(2)], [note(3), note(4)]] });
  appendFileSync(join(ctx.dir, "log", segmentName(3)), JSON.stringify(note(5)).slice(0, 20));
  const { code, reply } = await tail(ctx, ["--from", "latest"]);
  assert.equal(code, 0);
  assert.deepEqual([reply.lines, reply.from, reply.next, reply.gap], [[], 5, 5, false]);
});

test("--from latest on a log with no line yet gives next 1", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [] });
  const { reply } = await tail(ctx, ["--from", "latest"]);
  assert.deepEqual([reply.lines, reply.next], [[], 1]);
});

test("a --from older than the oldest segment is a gap, and the lines start at that segment", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(5), note(6)], [note(7)]] });
  const gap = (await tail(ctx, ["--from", "2"])).reply;
  assert.deepEqual([gap.gap, gap.from, seqs(gap), gap.next], [true, 5, [5, 6, 7], 8]);
  const none = (await tail(ctx, ["--from", "5"])).reply;
  assert.deepEqual([none.gap, seqs(none)], [false, [5, 6, 7]]);
});

test("the gap and from come from the log/ listing, not from state.json first_seq or segments", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(5), note(6)], [note(7)]], state: { first_seq: 1, segments: [{ first: 1, bytes: 10 }, { first: 5, bytes: 10 }] } });
  const older = (await tail(ctx, ["--from", "2"])).reply;
  assert.deepEqual([older.state.first_seq, older.gap, older.from, seqs(older), older.next], [1, true, 5, [5, 6, 7], 8]);
  rmSync(join(ctx.dir, "log"), { recursive: true });
  hostFolder(ctx, { segments: [[note(1), note(2)], [note(3)]], state: { first_seq: 3, segments: [{ first: 3, bytes: 10 }] } });
  const newer = (await tail(ctx, ["--from", "1"])).reply;
  assert.deepEqual([newer.state.first_seq, newer.gap, newer.from, seqs(newer), newer.next], [3, false, 1, [1, 2, 3], 4]);
});

test("log lines that are not a JSON object with a whole-number seq are skipped", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1)]] });
  const junk = ["not json", "[1,2]", "5", '"text"', "null", JSON.stringify({ at: 1, kind: "notice" }), JSON.stringify({ seq: "3" }), JSON.stringify({ seq: 3.5 })];
  appendFileSync(join(ctx.dir, "log", segmentName(1)), [...junk, JSON.stringify(note(2)), ...junk].map((line) => `${line}\n`).join(""));
  const { code, reply } = await tail(ctx, ["--from", "1"]);
  assert.deepEqual([code, reply.lines, reply.next], [0, [note(1), note(2)], 3]);
  const newest = (await tail(ctx, ["--from", "latest"])).reply;
  assert.deepEqual([newest.lines, newest.from, newest.next], [[], 3, 3]);
});

test("a --from past the newest line returns no lines and keeps next at --from", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1), note(2)]] });
  const { reply } = await tail(ctx, ["--from", "9"]);
  assert.deepEqual([reply.lines, reply.from, reply.next, reply.gap], [[], 9, 9, false]);
});

test("after a new run the reply carries the new run and only the new run's lines", async (t) => {
  const ctx = setup(t);
  assert.equal((await runHost(ctx, fakeWire(ctx, [])).closed).code, 0);
  const old = logOf(ctx);
  assert.equal((await runHost(ctx, fakeWire(ctx, [{ dir: "out", msg: { type: "system", subtype: "status", status: null, session_id: ID, uuid: randomUUID() } }])).closed).code, 0);
  assert.notDeepEqual(logOf(ctx), old);
  const fresh = await tail(ctx, ["--from", "1"]);
  assert.equal(fresh.reply.run, 2);
  assert.deepEqual(fresh.reply.lines, logOf(ctx));
  assert.deepEqual([fresh.reply.lines[0].kind, fresh.reply.lines[0].run], ["start", 2]);
  const behind = await tail(ctx, ["--from", "1000"]);
  assert.deepEqual([behind.reply.run, behind.reply.lines], [2, []]);
});

test("live is live.json while its rev differs from --live-rev, and null when it matches or is missing", async (t) => {
  const ctx = setup(t);
  const live = { protocol: 1, run: 1, rev: 7, at: 1, thinking_tokens: null, message: null };
  hostFolder(ctx, { live });
  assert.deepEqual((await tail(ctx, ["--from", "1"])).reply.live, live);
  assert.deepEqual((await tail(ctx, ["--from", "1", "--live-rev", "6"])).reply.live, live);
  assert.equal((await tail(ctx, ["--from", "1", "--live-rev", "7"])).reply.live, null);
  rmSync(join(ctx.dir, "live.json"));
  assert.equal((await tail(ctx, ["--from", "1"])).reply.live, null);
});

test("init is init.json only with --with-init, and null while init.json does not exist", async (t) => {
  const ctx = setup(t);
  const init = { commands: [{ name: "clear" }], models: [] };
  hostFolder(ctx, { init });
  assert.deepEqual((await tail(ctx, ["--from", "latest", "--with-init"])).reply.init, init);
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.init, null);
  rmSync(join(ctx.dir, "init.json"));
  assert.equal((await tail(ctx, ["--from", "latest", "--with-init"])).reply.init, null);
});

test("a live.json or init.json over its bound comes back null, and one at its bound comes back whole", async (t) => {
  const ctx = setup(t);
  const sized = (base, max) => ({ ...base, pad: "x".repeat(max - bytes(JSON.stringify({ ...base, pad: "" }))) });
  const live = sized({ protocol: 1, run: 1, rev: 3, message: null }, LIMITS.live);
  const init = sized({ commands: [] }, LIMITS.init);
  hostFolder(ctx, { live, init });
  const whole = (await tail(ctx, ["--from", "latest", "--with-init"])).reply;
  assert.deepEqual([whole.live, whole.init], [live, init]);
  writeFileSync(join(ctx.dir, "live.json"), JSON.stringify({ ...live, pad: `${live.pad}x` }));
  writeFileSync(join(ctx.dir, "init.json"), JSON.stringify({ ...init, pad: `${init.pad}x` }));
  const over = await tail(ctx, ["--from", "latest", "--with-init"]);
  assert.deepEqual([over.code, over.reply.live, over.reply.init], [0, null, null]);
});

test("a reply with every part at its bound stays within the reply bound", async (t) => {
  const ctx = setup(t);
  const sized = (base, max) => ({ ...base, pad: "x".repeat(max - bytes(JSON.stringify({ ...base, pad: "" }))) });
  const lines = Array.from({ length: 10 }, (_, index) => note(index + 1, "y".repeat(LIMITS.tailBytesMax / 10 - 100)));
  hostFolder(ctx, { segments: lines.map((line) => [line]), live: sized({ protocol: 1, run: 1, rev: 1 }, LIMITS.live), init: sized({ commands: [] }, LIMITS.init) });
  const state = JSON.parse(readFileSync(join(ctx.dir, "state.json"), "utf8"));
  writeFileSync(join(ctx.dir, "state.json"), JSON.stringify(sized(state, LIMITS.state)));
  const { stdout, reply } = await tail(ctx, ["--from", "1", "--max-bytes", String(LIMITS.tailBytesMax), "--with-init"]);
  assert.equal(reply.lines.length, 10);
  assert.ok(reply.live && reply.init && reply.state.pad);
  assert.ok(bytes(stdout) <= LIMITS.tailBytesMax + LIMITS.state + LIMITS.live + LIMITS.init + KIB, `${bytes(stdout)} bytes`);
});

test("without --wait tail returns at once when nothing is new", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2"]);
  assert.deepEqual(reply.lines, []);
  assert.ok(ms < 1500, `${ms} ms`);
});

test("with --wait and nothing new, tail returns at the deadline with no lines", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "800"]);
  assert.deepEqual([reply.lines, reply.next], [[], 2]);
  assert.ok(ms >= 800, `${ms} ms`);
});

test("with --wait tail returns at once when a line is already there", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1), note(2)]] });
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "5000"]);
  assert.deepEqual(seqs(reply), [2]);
  assert.ok(ms < 2000, `${ms} ms`);
});

test("a new line wakes a waiting tail, and a line written within the settle time after the wake comes with it", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "8000"], async () => {
    await sleep(400);
    append(ctx, [note(2)]);
    await sleep(40);
    append(ctx, [note(3)]);
  });
  assert.deepEqual([seqs(reply), reply.next], [[2, 3], 4]);
  assert.ok(ms < 4000, `${ms} ms`);
});

test("a line written after the settle time is left for the next tail", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply } = await tail(ctx, ["--from", "2", "--wait", "8000"], async () => {
    await sleep(400);
    append(ctx, [note(2)]);
    await sleep(LIMITS.tailPoll + LIMITS.tailSettle + 250);
    append(ctx, [note(3)]);
  });
  assert.deepEqual([seqs(reply), reply.next], [[2], 3]);
});

test("a new live rev wakes a waiting tail", async (t) => {
  const ctx = setup(t);
  const live = { protocol: 1, run: 1, rev: 7, message: null };
  hostFolder(ctx, { live });
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "8000", "--live-rev", "7"], async () => {
    await sleep(400);
    putJson(join(ctx.dir, "live.json"), { ...live, rev: 8 });
  });
  assert.deepEqual([reply.live.rev, reply.lines], [8, []]);
  assert.ok(ms < 4000, `${ms} ms`);
});

test("a state change other than beat_at wakes a waiting tail", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "8000"], async () => {
    await sleep(400);
    writeState(ctx, { session_state: "running" });
  });
  assert.equal(reply.state.session_state, "running");
  assert.ok(ms < 4000, `${ms} ms`);
});

test("a change of beat_at alone does not wake a waiting tail", async (t) => {
  const ctx = setup(t);
  const state = hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "1500"], async () => {
    for (const delay of [300, 300, 300]) {
      await sleep(delay);
      putJson(join(ctx.dir, "state.json"), { ...state, beat_at: Date.now() });
    }
  });
  assert.ok(ms >= 1500, `${ms} ms`);
  assert.ok(reply.state.beat_at > state.beat_at);
});

test("a change of alive wakes a waiting tail", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "8000"], async () => {
    await sleep(400);
    rmSync(join(ctx.dir, "lock"));
  });
  assert.equal(reply.alive, false);
  assert.ok(ms < 4000, `${ms} ms`);
});

test("--wait is capped at the tail wait bound", async (t) => {
  const ctx = setup(t);
  const state = hostFolder(ctx);
  const beat = setInterval(() => putJson(join(ctx.dir, "state.json"), { ...state, beat_at: Date.now() }), LIMITS.beat);
  t.after(() => clearInterval(beat));
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", "600000"]);
  assert.deepEqual([reply.lines, reply.alive], [[], true]);
  assert.ok(ms >= LIMITS.tailWait && ms < LIMITS.tailWait + 4000, `${ms} ms`);
});

test("alive is true while the lock's process runs and its lock or beat is fresh", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - 2 * LIMITS.stale;
  hostFolder(ctx, { lock: { pid: process.pid, at: old } });
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.alive, true);
  writeState(ctx, { beat_at: old });
  writeFileSync(join(ctx.dir, "lock"), JSON.stringify({ pid: process.pid, at: Date.now() }));
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.alive, true);
});

test("alive is false with no lock, a lock whose process is gone, or ended set", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { lock: null });
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.alive, false);
  writeFileSync(join(ctx.dir, "lock"), JSON.stringify({ pid: goneProcess(), at: Date.now() }));
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.alive, false);
  writeFileSync(join(ctx.dir, "lock"), JSON.stringify({ pid: process.pid, at: Date.now() }));
  writeState(ctx, { ended: { at: Date.now(), code: 0, reason: "claude-exited", unsent: [] } });
  assert.equal((await tail(ctx, ["--from", "latest"])).reply.alive, false);
});

test("alive is false when the lock's process runs but its lock and beat stay stale through the recheck", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - 2 * LIMITS.stale;
  hostFolder(ctx, { lock: { pid: process.pid, at: old }, state: { beat_at: old } });
  const { reply, ms } = await tail(ctx, ["--from", "latest"]);
  assert.equal(reply.alive, false);
  assert.ok(ms >= 2 * LIMITS.beat, `${ms} ms`);
});

test("a long-poll on a running process with a stale lock and beat answers within the mod's exec timeout", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - 2 * LIMITS.stale;
  hostFolder(ctx, { lock: { pid: process.pid, at: old }, state: { beat_at: old } });
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", String(LIMITS.tailWait)]);
  assert.deepEqual([reply.lines, reply.alive, reply.state.ended], [[], false, null]);
  assert.ok(ms < 30000, `${ms} ms`);
});

test("a long-poll whose lock goes stale during a short --wait keeps the first read's alive and answers at --wait, without the lock recheck", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - 2 * LIMITS.stale;
  hostFolder(ctx, { lock: { pid: process.pid, at: Date.now() - LIMITS.stale + 2500 }, state: { beat_at: old } });
  const wait = 3000;
  const { reply, ms } = await tail(ctx, ["--from", "2", "--wait", String(wait)]);
  assert.deepEqual([reply.lines, reply.alive, reply.state.beat_at], [[], true, old]);
  assert.ok(ms >= wait && ms < wait + LIMITS.tailSettle + 1400, `${ms} ms`);
});

test("--from latest with --wait long-polls, and a line appended during the wait shows as a new next with no lines", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1), note(2)]] });
  const { code, reply, ms } = await tail(ctx, ["--from", "latest", "--wait", "8000"], async () => {
    await sleep(400);
    append(ctx, [note(3)]);
  });
  assert.deepEqual([code, reply.lines, reply.from, reply.next], [0, [], 4, 4]);
  assert.ok(ms >= 400 && ms < 4000, `${ms} ms`);
});

test("a missing folder, or a folder with no state.json, exits 3 with no-host", async (t) => {
  const ctx = setup(t);
  const missing = await tail(ctx, ["--from", "latest"]);
  assert.deepEqual([missing.code, missing.reply], [3, { error: "no-host" }]);
  hostFolder(ctx);
  rmSync(join(ctx.dir, "state.json"));
  const empty = await tail(ctx, ["--from", "1", "--wait", "5000"]);
  assert.deepEqual([empty.code, empty.reply], [3, { error: "no-host" }]);
});

test("a folder that goes away while tail waits exits 3 with no-host", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx);
  const { code, reply } = await tail(ctx, ["--from", "2", "--wait", "8000"], async () => {
    await sleep(400);
    rmSync(ctx.dir, { recursive: true, force: true });
  });
  assert.deepEqual([code, reply], [3, { error: "no-host" }]);
});

test("a state.json that does not parse, is not an object, passes the state bound or cannot be read exits 1 with unreadable", async (t) => {
  const ctx = setup(t);
  const state = hostFolder(ctx);
  const path = join(ctx.dir, "state.json");
  const pad = (max) => JSON.stringify({ ...state, pad: "x".repeat(max - bytes(JSON.stringify({ ...state, pad: "" }))) });
  writeFileSync(path, pad(LIMITS.state));
  assert.equal((await tail(ctx, ["--from", "latest"])).code, 0);
  for (const text of ['{"protocol": 1, "run"', "[1, 2]", "null", pad(LIMITS.state + 1)]) {
    writeFileSync(path, text);
    const result = await tail(ctx, ["--from", "latest"]);
    assert.deepEqual([result.code, result.reply], [1, { error: "unreadable" }], text.slice(0, 30));
  }
  rmSync(path);
  mkdirSync(path);
  const folder = await tail(ctx, ["--from", "latest"]);
  assert.deepEqual([folder.code, folder.reply], [1, { error: "unreadable" }]);
});

test("another protocol in state.json prints the mismatch with the state and no lines", async (t) => {
  const ctx = setup(t);
  const state = hostFolder(ctx, { state: { protocol: 2 } });
  const { code, reply } = await tail(ctx, ["--from", "1", "--wait", "5000"]);
  assert.deepEqual([code, reply], [0, { protocol: 1, mismatch: 2, state }]);
});

const BAD = {
  "no --id": ["--from", "1"],
  "an id that is not a lowercase UUID": ["--id", ID.toUpperCase(), "--from", "1"],
  "no --from": ["--id", ID],
  "--from 0": ["--id", ID, "--from", "0"],
  "--from that is not a seq": ["--id", ID, "--from", "1.5"],
  "a negative --wait": ["--id", ID, "--from", "1", "--wait", "-1"],
  "--max-bytes 0": ["--id", ID, "--from", "1", "--max-bytes", "0"],
  "a --live-rev that is not a number": ["--id", ID, "--from", "1", "--live-rev", "x"],
  "an unknown argument": ["--id", ID, "--from", "1", "--tail"],
  "an argument named like an object's own key": ["--id", ID, "--from", "1", "constructor", "x"],
  "an argument given twice": ["--id", ID, "--from", "1", "--from", "2"],
  "an argument with no value": ["--id", ID, "--from"],
  "an argument with an empty value": ["--id", ID, "--from", ""],
};

for (const [label, args] of Object.entries(BAD)) {
  test(`${label} exits 2 with bad-arguments and a reason`, async (t) => {
    const ctx = setup(t);
    hostFolder(ctx);
    const child = spawned(ctx, ["tail", ...args]);
    const { code, stdout, stderr } = await child.closed;
    assert.deepEqual([code, JSON.parse(stdout)], [2, { error: "bad-arguments" }]);
    assert.ok(stderr.trim().length > 0);
  });
}

test("tail reads only the segments it returns: one before --from and one past the byte budget are never opened", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1)], [note(3), note(4)], [note(5), note(6)]] });
  mkdirSync(join(ctx.dir, "log", segmentName(2)));
  mkdirSync(join(ctx.dir, "log", segmentName(7)));
  const size = bytes(JSON.stringify(note(3)));
  const { code, reply } = await tail(ctx, ["--from", "3", "--max-bytes", String(3 * size)]);
  assert.deepEqual([code, seqs(reply)], [0, [3, 4, 5]]);
  const broken = await tail(ctx, ["--from", "5"]);
  assert.deepEqual([broken.code, broken.reply], [1, { error: "unreadable" }]);
});

test("--from latest reads the log back from its newest segment only", async (t) => {
  const ctx = setup(t);
  hostFolder(ctx, { segments: [[note(1)], [note(3), note(4)]] });
  mkdirSync(join(ctx.dir, "log", segmentName(2)));
  const { code, reply } = await tail(ctx, ["--from", "latest"]);
  assert.deepEqual([code, reply.next], [0, 5]);
});

test("a segment over the segment bound is never read whole and exits 1 with unreadable", async (t) => {
  const ctx = setup(t);
  const line = (pad) => note(1, "z".repeat(pad));
  const fit = LIMITS.segment - bytes(jsonl([line(0)]));
  hostFolder(ctx, { segments: [[line(fit)]] });
  assert.deepEqual(seqs((await tail(ctx, ["--from", "1"])).reply), [1]);
  writeFileSync(join(ctx.dir, "log", segmentName(1)), jsonl([line(fit + 1)]));
  const over = await tail(ctx, ["--from", "1"]);
  assert.deepEqual([over.code, over.reply], [1, { error: "unreadable" }]);
});

test("tail returns exactly the log a real run wrote, in pages that join without a gap", async (t) => {
  const ctx = setup(t);
  const text = (index) => `${index}`.padEnd(20 * KIB, "a");
  const messages = Array.from({ length: 30 }, (_, index) => ({ dir: "out", msg: { type: "assistant", parent_tool_use_id: null, session_id: ID, uuid: randomUUID(), message: { id: `msg_${index}`, role: "assistant", content: [{ type: "text", text: text(index) }] } } }));
  const run = runHost(ctx, fakeWire(ctx, messages));
  assert.equal((await run.closed).code, 0);
  const log = logOf(ctx);
  assert.ok(readdirSync(join(ctx.dir, "log")).length >= 2);
  const pages = [];
  for (let from = 1; from <= log.length; ) {
    const { reply } = await tail(ctx, ["--from", String(from), "--max-bytes", String(100 * KIB)]);
    assert.ok(reply.lines.length > 0);
    assert.equal(reply.from, from);
    pages.push(...reply.lines);
    from = reply.next;
  }
  assert.deepEqual(pages, log);
  const { reply } = await tail(ctx, ["--from", "latest"]);
  assert.deepEqual([reply.next, reply.alive, reply.state.ended.reason], [log.length + 1, false, "claude-exited"]);
});

test("a line a running host writes wakes a waiting tail", async (t) => {
  const ctx = setup(t);
  const go = join(ctx.base, "go");
  const after = { type: "assistant", parent_tool_use_id: null, session_id: ID, uuid: randomUUID(), message: { id: "msg_after", role: "assistant", content: [{ type: "text", text: "after" }] } };
  const run = runHost(ctx, fakeWire(ctx, [{ dir: "await", msg: go }, { dir: "out", msg: after }]), { hold: true });
  await waitFor(() => logOf(ctx).some((line) => line.kind === "initialize") && run.record().length);
  await sleep(300);
  const from = logOf(ctx).length + 1;
  const { reply, ms } = await tail(ctx, ["--from", String(from), "--wait", "10000"], async () => {
    await sleep(500);
    writeFileSync(go, "");
  });
  assert.deepEqual(reply.lines.map((line) => [line.seq, line.kind, line.msg?.uuid]), [[from, "sdk", after.uuid]]);
  assert.equal(reply.alive, true);
  assert.ok(ms < 5000, `${ms} ms`);
});

function realExec(ctx) {
  return {
    calls: [],
    exec(command, args, options) {
      this.calls.push({ command, args, options });
      return spawned(ctx, args.slice(1)).closed;
    },
    sleep: (ms) => sleep(Math.min(ms, 50)),
    read: async () => assert.fail("a remote source reads no file"),
    watch: () => assert.fail("a remote source watches no folder"),
    now: () => Date.now(),
  };
}

function followed(ctx, extra = {}) {
  const events = [];
  const io = Object.assign(realExec(ctx), extra);
  const sink = new Proxy({}, { get: (_, name) => (...args) => events.push([name, ...args]) });
  const source = createSource({ id: ID, machine: "vps", root: "~/.config/herdr-app/agent-chat", host: ctx.host, sink, io });
  source.start();
  const ended = () => events.find(([name]) => ["ended", "missing", "error", "mismatch"].includes(name));
  return { io, events, source, ended, seqs: () => events.filter(([name]) => name === "line").map(([, line]) => line.seq) };
}

test("source.js's remote reader follows a real tail through a whole ended run", async (t) => {
  const ctx = setup(t);
  const run = runHost(ctx, join(STREAM, "plain.wire.jsonl"));
  assert.equal((await run.closed).code, 0);
  const reader = followed(ctx);
  const end = await waitFor(reader.ended, 20000);
  assert.deepEqual(end, ["ended", { reason: "claude-exited", code: 0, unsent: [], error: null, signal: null }]);
  assert.deepEqual(reader.seqs(), logOf(ctx).map((line) => line.seq));
  assert.deepEqual(reader.events.filter(([name]) => name === "init").length, 1);
  assert.equal(reader.io.calls[0].args.includes("--with-init"), true);
});

test("source.js's remote reader long-polls a real running host and ends with its exit line after a signal", async (t) => {
  const ctx = setup(t);
  const run = runHost(ctx, fakeWire(ctx, []), { hold: true });
  await waitFor(() => logOf(ctx).some((line) => line.kind === "initialize") && run.record().length);
  const reader = followed(ctx);
  t.after(() => reader.source.close());
  await waitFor(() => reader.seqs().length === logOf(ctx).length && reader.io.calls.length >= 3, 15000);
  assert.ok(reader.io.calls.at(-1).args.includes("--wait"));
  run.kill("SIGTERM");
  const end = await waitFor(reader.ended, 15000);
  assert.deepEqual(end, ["ended", { reason: "signal", code: 0, unsent: [], error: null, signal: "SIGTERM" }]);
  assert.deepEqual(reader.seqs(), logOf(ctx).map((line) => line.seq));
});

function held(ctx) {
  const go = join(ctx.base, `go-${randomUUID()}`);
  const after = { type: "assistant", parent_tool_use_id: null, session_id: ID, uuid: randomUUID(), message: { id: "msg_after", role: "assistant", content: [{ type: "text", text: "after" }] } };
  const run = runHost(ctx, fakeWire(ctx, [{ dir: "await", msg: go }, { dir: "out", msg: after }]), { hold: true });
  return { run, go: () => writeFileSync(go, ""), wrote: () => logOf(ctx).find((line) => line.msg?.uuid === after.uuid) };
}

function nodeSocket(url, frames) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    let closed = false;
    socket.addEventListener("message", (event) => {
      frames.push(JSON.parse(event.data));
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(event.data);
      else inbox.push(event.data);
    });
    socket.addEventListener("close", () => {
      closed = true;
      for (const waiter of waiters.splice(0)) waiter.reject(new Error("closed"));
    });
    socket.addEventListener("error", reject);
    socket.addEventListener("open", () => resolve({
      read: () => (inbox.length ? Promise.resolve(inbox.shift()) : closed ? Promise.reject(new Error("closed")) : new Promise((done, fail) => waiters.push({ resolve: done, reject: fail }))),
      write: async (text) => socket.send(text),
      close: async () => socket.close(),
    }));
  });
}

function localReader(ctx, { watch = 100, push = false } = {}) {
  const events = [];
  const frames = [];
  const io = {
    connects: [],
    read: (path) => readFile(path, "utf8").catch(() => null),
    watch() {
      let cancel;
      const promise = new Promise((resolve) => {
        const timer = watch === null ? null : setTimeout(() => resolve([]), watch);
        cancel = () => {
          clearTimeout(timer);
          resolve([]);
        };
      });
      promise.cancel = cancel;
      return promise;
    },
    sleep: (ms) => (watch === null ? new Promise(() => {}) : sleep(Math.min(ms, 50))),
    now: () => Date.now(),
  };
  if (push) io.connect = (url) => (io.connects.push(url), nodeSocket(url, frames));
  const sink = new Proxy({}, { get: (_, name) => (...args) => events.push([name, ...args]) });
  const source = createSource({ id: ID, root: join(ctx.base, "root"), sink, io });
  source.start();
  return { io, events, frames, source, seqs: () => events.filter(([name]) => name === "line").map(([, line]) => line.seq) };
}

test("a remote reader of a real host that names a push link opens no link, and long-polls with tail as before", async (t) => {
  const ctx = setup(t);
  const host = held(ctx);
  const target = await waitFor(() => JSON.parse(readFileSync(join(ctx.dir, "state.json"), "utf8")).push);
  assert.ok(Number.isInteger(target.port) && target.token);
  const connects = [];
  const reader = followed(ctx, { connect: (url) => connects.push(url) });
  t.after(() => reader.source.close());
  await waitFor(() => reader.seqs().length === logOf(ctx).length && reader.io.calls.length >= 2, 15000);
  host.go();
  const line = await waitFor(host.wrote);
  await waitFor(() => reader.seqs().includes(line.seq), 15000);
  assert.deepEqual(connects, []);
  assert.deepEqual(reader.io.calls.slice(1).map((call) => [call.command, call.args.slice(1, 4), call.args.includes("--wait")]), reader.io.calls.slice(1).map(() => ["node", ["tail", "--id", ID], true]));
  assert.deepEqual(reader.seqs(), logOf(ctx).map((entry) => entry.seq));
});

test("a local reader without push, as an older mod build reads, follows a real host that names a push link through its files", async (t) => {
  const ctx = setup(t);
  const host = held(ctx);
  await waitFor(() => JSON.parse(readFileSync(join(ctx.dir, "state.json"), "utf8")).push);
  const reader = localReader(ctx);
  t.after(() => reader.source.close());
  await waitFor(() => reader.seqs().length === logOf(ctx).length && reader.seqs().length > 0);
  host.go();
  const line = await waitFor(host.wrote);
  await waitFor(() => reader.seqs().includes(line.seq));
  assert.deepEqual(reader.seqs(), logOf(ctx).map((entry) => entry.seq));
  assert.equal(reader.events.filter(([name]) => name === "state").at(-1)[1].protocol, 1);
});

test("a local reader with push gets a real host's next line through the link, with no folder watch and no beat", async (t) => {
  const ctx = setup(t);
  const host = held(ctx);
  const target = await waitFor(() => JSON.parse(readFileSync(join(ctx.dir, "state.json"), "utf8")).push);
  const reader = localReader(ctx, { watch: null, push: true });
  t.after(() => reader.source.close());
  await waitFor(() => reader.frames.some((frame) => frame.t === "welcome"));
  await waitFor(() => reader.seqs().length === logOf(ctx).length);
  assert.deepEqual(reader.io.connects, [`ws://127.0.0.1:${target.port}/`]);
  host.go();
  const line = await waitFor(host.wrote);
  await waitFor(() => reader.seqs().includes(line.seq));
  assert.ok(reader.frames.some((frame) => frame.t === "line" && JSON.parse(frame.text).seq === line.seq));
  const seqs = reader.seqs();
  assert.deepEqual(seqs, [...new Set(seqs)].sort((a, b) => a - b));
});
