import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { ATTACH_BYTES, BACKOFF_MS, BEAT_MS, HOST_PROTOCOL, IDLE_MS, INIT_BYTES, LIVE_BYTES, LOST_MS, PASS_LIMIT_MS, PULSE_GAP_MS, READ_LIMIT_MS, RECHECK_MS, SEGMENT_BYTES, STALE_MS, STATE_BYTES, TAIL_TIMEOUT_MS, TAIL_WAIT_MS, WATCH_MS, createSource, hostRunning, keepReading, segmentName, startOf, streamSink } from "../mods/agent-chat/source.js";
import { createTrace } from "../mods/agent-chat/trace.js";
import { createStream } from "../mods/agent-chat/stream.js";
import { answerCommand, createRequests } from "../mods/agent-chat/requests.js";
import { createTasks } from "../mods/agent-chat/tasks.js";

const ROOT = "/home/me/.config/herdr-app/agent-chat";
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const DIR = `${ROOT}/hosts/${ID}`;
const HOST = ".config/herdr-app/agent-chat/host/1.0.0/host.mjs";
const MACHINE = "vps";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc");
const settle = async () => {
  for (let at = 0; at < 30; at += 1) await new Promise((resolve) => setImmediate(resolve));
};

const note = (seq, text = `line ${seq}`) => ({ seq, at: 1, kind: "notice", level: "info", source: "host", text });
const jsonl = (lines) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
const bytes = (text) => Buffer.byteLength(text, "utf8");
const segmentPath = (first) => `${DIR}/log/${segmentName(first)}`;

function hostFolder({ run = 1, segments = [[note(1)]], ...rest } = {}) {
  const files = new Map();
  const host = {
    files,
    state: { protocol: HOST_PROTOCOL, version: "1.0.0", id: ID, run, beat_at: 0, session_state: "idle", first_seq: 1, segments: [], requests: [], queue: { paused: false, items: [] }, ended: null, ...rest },
    write() {
      const firsts = [...files.keys()].filter((path) => path.startsWith(`${DIR}/log/`)).map((path) => Number(path.slice(-18, -6))).sort((a, b) => a - b);
      host.state.segments = firsts.map((first) => ({ first, bytes: bytes(files.get(segmentPath(first))) }));
      files.set(`${DIR}/state.json`, JSON.stringify(host.state));
    },
    newest: () => host.state.segments.at(-1).first,
    append(text) {
      const path = segmentPath(host.newest());
      files.set(path, files.get(path) + text);
      host.write();
    },
    cut(lines) {
      files.set(segmentPath(lines[0].seq), jsonl(lines));
      host.write();
    },
    patch(fields) {
      Object.assign(host.state, fields);
      host.write();
    },
    live(file) {
      files.set(`${DIR}/live.json`, JSON.stringify({ protocol: HOST_PROTOCOL, run: host.state.run, ...file }));
    },
  };
  for (const lines of segments) files.set(segmentPath(lines[0].seq), jsonl(lines));
  host.write();
  return host;
}

function localIo(host) {
  const io = {
    reads: [],
    open: 0,
    most: 0,
    clock: 0,
    watches: [],
    sleeps: [],
    async read(path) {
      io.reads.push(path);
      io.open += 1;
      io.most = Math.max(io.most, io.open);
      await new Promise((resolve) => setImmediate(resolve));
      io.open -= 1;
      return host.files.has(path) ? host.files.get(path) : null;
    },
    watch(path) {
      const handle = { path, cancelled: false };
      const promise = new Promise((resolve, reject) => Object.assign(handle, { resolve, reject }));
      promise.cancel = () => {
        handle.cancelled = true;
        handle.resolve([]);
      };
      io.watches.push(handle);
      return promise;
    },
    sleep: (ms) => new Promise((wake) => io.sleeps.push({ ms, wake })),
    now: () => io.clock,
    exec: async () => assert.fail("a local source runs no program"),
  };
  return io;
}

function recorder() {
  const events = [];
  const sink = new Proxy({}, { get: (_, name) => (...args) => events.push([name, ...args]) });
  return {
    sink,
    events,
    seqs: () => events.filter(([name]) => name === "line").map(([, line]) => line.seq),
    named: (name) => events.filter(([event]) => event === name).map(([, ...args]) => args),
  };
}

async function started(host, extra = {}) {
  const io = localIo(host);
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: record.sink, io, ...extra });
  source.start();
  await settle();
  return { io, record, source };
}

test("attaching reads state, init and the newest segments that fit the attach read, then live.json", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [1, 2, 3, 4, 5, 6].map((seq) => [pad(seq)]) });
  host.files.set(`${DIR}/init.json`, JSON.stringify({ commands: [] }));
  host.live({ rev: 4, message: null });
  assert.ok(host.state.segments.every((segment) => segment.bytes > ATTACH_BYTES / 5 && segment.bytes <= SEGMENT_BYTES));
  const { io, record } = await started(host);
  assert.deepEqual(record.seqs(), [3, 4, 5, 6]);
  assert.ok(!io.reads.includes(segmentPath(1)) && !io.reads.includes(segmentPath(2)));
  assert.deepEqual(record.named("init"), [[{ commands: [] }]]);
  assert.equal(record.named("live").at(-1)[0].rev, 4);
  assert.equal(record.named("state").at(-1)[0].run, 1);
  assert.deepEqual(io.watches.map((watch) => watch.path), [DIR]);
});

test("startOf picks the oldest segment whose span to the newest fits, and never less than the newest", () => {
  assert.equal(startOf([{ first: 1, bytes: 10 }, { first: 5, bytes: 10 }, { first: 9, bytes: 10 }], 25), 5);
  assert.equal(startOf([{ first: 9, bytes: 10 }, { first: 1, bytes: 10 }], 20), 1);
  assert.equal(startOf([{ first: 1, bytes: 10 }, { first: 5, bytes: 40 }], 25), 5);
  assert.equal(startOf([], 25), null);
});

test("a line without its newline waits, and a batch hands on only lines not read before", async () => {
  const whole = jsonl([note(1, "Héllo 😀")]);
  const second = JSON.stringify(note(2, "Réponse ✓"));
  const host = hostFolder({ segments: [] });
  host.files.set(segmentPath(1), whole + second.slice(0, 15));
  host.write();
  const { io, record, source } = await started(host);
  assert.deepEqual(record.seqs(), [1]);
  host.files.set(segmentPath(1), `${whole}${second}\n`);
  host.append(jsonl([note(3)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.equal(source.position().bytes, bytes(host.files.get(segmentPath(1))));
  assert.equal(record.named("line")[1][0].text, "Réponse ✓");
});

test("a batch that names a newer segment finishes the current one and moves on", async () => {
  const host = hostFolder({ segments: [[note(1), note(2)]] });
  const { io, record, source } = await started(host);
  host.append(jsonl([note(3)]));
  host.cut([note(4), note(5)]);
  io.watches.at(-1).resolve([segmentPath(4)]);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3, 4, 5]);
  assert.equal(source.position().first, 4);
});

test("the timer reads the log when state.json shows more bytes or a newer segment than were read", async () => {
  const host = hostFolder();
  const { record, source } = await started(host);
  host.append(jsonl([note(2)]));
  await source.tick();
  host.cut([note(3)]);
  await source.tick();
  assert.deepEqual(record.seqs(), [1, 2, 3]);
});

test("the timer reads live.json while the session runs, and not while it is idle", async () => {
  const host = hostFolder();
  host.live({ rev: 1, message: null });
  const { io, record, source } = await started(host);
  const liveReads = () => io.reads.filter((path) => path === `${DIR}/live.json`).length;
  const before = liveReads();
  await source.tick();
  assert.equal(liveReads(), before);
  host.patch({ session_state: "running" });
  host.live({ rev: 2, message: null });
  await source.tick();
  assert.equal(liveReads(), before + 1);
  assert.equal(record.named("live").at(-1)[0].rev, 2);
});

test("the beat loop ticks every beat without any watch batch", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  host.append(jsonl([note(2)]));
  const beat = io.sleeps.find((sleep) => sleep.ms === BEAT_MS);
  beat.wake();
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("a watch that resolves empty starts a new watch and reloads state, the segment and live.json", async () => {
  const host = hostFolder();
  host.live({ rev: 1, message: null });
  const { io, record } = await started(host);
  host.append(jsonl([note(2)]));
  host.live({ rev: 2, message: null });
  const count = io.reads.length;
  io.watches.at(-1).resolve([]);
  await settle();
  assert.equal(io.watches.length, 2);
  assert.deepEqual(io.reads.slice(count).sort(), [`${DIR}/live.json`, segmentPath(1), `${DIR}/state.json`].sort());
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.equal(record.named("live").at(-1)[0].rev, 2);
});

test("a watch that rejects waits a beat, then starts again with a full reload", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  host.append(jsonl([note(2)]));
  io.watches.at(-1).reject(new Error("too many folders"));
  await settle();
  assert.equal(io.watches.length, 1);
  io.sleeps.filter((sleep) => sleep.ms === BEAT_MS).at(-1).wake();
  await settle();
  assert.equal(io.watches.length, 2);
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("a batch that holds the folder itself reloads state, log and live.json", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  host.append(jsonl([note(2)]));
  host.live({ rev: 9, message: null });
  io.watches.at(-1).resolve([DIR]);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.equal(record.named("live").at(-1)[0].rev, 9);
});

test("an initialize line makes the reader read init.json once", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  host.files.set(`${DIR}/init.json`, JSON.stringify({ commands: [{ name: "clear" }] }));
  host.append(jsonl([{ seq: 2, at: 1, kind: "initialize", claude_code_version: "2.1.332" }]));
  const count = io.reads.filter((path) => path.endsWith("/init.json")).length;
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.equal(io.reads.filter((path) => path.endsWith("/init.json")).length, count + 1);
  assert.deepEqual(record.named("init").at(-1), [{ commands: [{ name: "clear" }] }]);
});

test("files over their size limits are reported and never parsed", async () => {
  const cases = [
    [`${DIR}/state.json`, STATE_BYTES],
    [`${DIR}/live.json`, LIVE_BYTES],
    [`${DIR}/init.json`, INIT_BYTES],
    [segmentPath(1), SEGMENT_BYTES],
  ];
  for (const [path, limit] of cases) {
    const host = hostFolder();
    host.live({ rev: 1, message: null });
    host.files.set(`${DIR}/init.json`, "{}");
    host.files.set(path, `${path.endsWith(".jsonl") ? jsonl([note(1)]) : "{}"}${" ".repeat(limit)}`);
    const { record } = await started(host);
    assert.deepEqual(record.named("error").map(([error]) => [error.path, error.reason]), [[path, "too-large"]], path);
    assert.equal(record.named("missing").length, 0);
    if (path.endsWith(".jsonl")) assert.deepEqual(record.seqs(), []);
    if (path.endsWith("state.json")) assert.deepEqual(record.named("state"), []);
    if (path.endsWith("live.json")) assert.deepEqual(record.named("live"), []);
    if (path.endsWith("init.json")) assert.deepEqual(record.named("init"), []);
  }
});

test("a file exactly at its size limit is read", async () => {
  const host = hostFolder();
  const text = jsonl([note(1)]);
  host.files.set(segmentPath(1), text + " ".repeat(SEGMENT_BYTES - bytes(text)));
  const { record } = await started(host);
  assert.deepEqual([record.seqs(), record.named("error")], [[1], []]);
});

test("a new run drops the rows and attaches again from its first segment", async () => {
  const host = hostFolder({ segments: [[note(1), note(2), note(3)]] });
  const { record, source } = await started(host);
  host.files.delete(segmentPath(1));
  host.files.set(segmentPath(1), jsonl([note(1, "new run")]));
  host.patch({ run: 2 });
  await source.tick();
  assert.deepEqual(record.seqs(), [1, 2, 3, 1]);
  assert.equal(record.events.findIndex(([name]) => name === "reset") > record.events.findIndex(([name, line]) => name === "line" && line.seq === 3), true);
  assert.equal(source.position().run, 2);
});

test("a log pruned past the place the reader reached is a gap, and the reader attaches again", async () => {
  const host = hostFolder({ segments: [[note(1)]] });
  const { record, source } = await started(host);
  host.files.delete(segmentPath(1));
  host.cut([note(5)]);
  host.patch({ first_seq: 5 });
  await source.tick();
  assert.deepEqual(record.named("reset"), [[]]);
  assert.deepEqual(record.seqs(), [1, 5]);
});

test("the timer and the watch never read two files at once", async () => {
  const host = hostFolder();
  host.live({ rev: 1, message: null });
  host.patch({ session_state: "running" });
  const { io, source } = await started(host);
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([DIR]);
  source.tick();
  source.tick();
  await settle();
  assert.equal(io.most, 1);
});

test("a folder with no state.json reports the session missing and stops", async () => {
  const host = hostFolder();
  host.files.delete(`${DIR}/state.json`);
  const { io, record } = await started(host);
  assert.deepEqual(record.named("missing"), [[{ id: ID, machine: null }]]);
  assert.equal(io.watches.at(-1).cancelled, true);
});

test("another protocol in state.json is reported and nothing is read from the log", async () => {
  const host = hostFolder();
  host.patch({ protocol: HOST_PROTOCOL + 1 });
  const { record } = await started(host);
  assert.deepEqual(record.named("mismatch"), [[HOST_PROTOCOL + 1]]);
  assert.deepEqual(record.seqs(), []);
});

test("an exit line ends the session with its reason, code, unsent items, error and signal, and stops the watch", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  const unsent = [{ qid: "q", text: "Then run the tests.", paths: [] }];
  host.append(jsonl([{ seq: 2, at: 1, kind: "exit", code: 0, signal: "SIGTERM", reason: "signal", error: null, unsent }]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.named("ended"), [[{ reason: "signal", code: 0, unsent, error: null, signal: "SIGTERM" }]]);
  assert.equal(io.watches.at(-1).cancelled, true);
});

test("state.json with ended set ends the session on the timer", async () => {
  const host = hostFolder();
  const { record, source } = await started(host);
  host.patch({ ended: { at: 1, code: 1, reason: "claude-failed", unsent: [] } });
  await source.tick();
  assert.deepEqual(record.named("ended"), [[{ reason: "claude-failed", code: 1, unsent: [], error: null, signal: null }]]);
});

test("a stale heartbeat ends the session as lost only on two stale reads at least the recheck time apart", async () => {
  const items = [{ qid: "q", text: "Left over", paths: [], at: 1 }];
  const host = hostFolder({ beat_at: 1000, queue: { paused: false, items } });
  const { io, record, source } = await started(host);
  io.clock = 1000 + STALE_MS;
  await source.tick();
  io.clock = 1000 + STALE_MS + 1;
  await source.tick();
  io.clock += RECHECK_MS - 2;
  await source.tick();
  assert.deepEqual(record.named("ended"), []);
  io.clock = 1001 + STALE_MS + RECHECK_MS;
  await source.tick();
  assert.deepEqual(record.named("ended"), [[{ reason: "lost", code: null, unsent: items, error: null, signal: null }]]);
});

test("a fresh heartbeat between two stale reads keeps the session alive", async () => {
  const host = hostFolder({ beat_at: 0 });
  const { io, record, source } = await started(host);
  io.clock = STALE_MS + 1;
  await source.tick();
  host.patch({ beat_at: io.clock });
  io.clock += RECHECK_MS;
  await source.tick();
  host.patch({ beat_at: 0 });
  io.clock += RECHECK_MS - 1;
  await source.tick();
  assert.deepEqual(record.named("ended"), []);
});

test("no line object is kept once it is handed on", async () => {
  const host = hostFolder({ segments: [Array.from({ length: 50 }, (_, at) => note(at + 1, "y".repeat(1000)))] });
  const refs = [];
  const io = localIo(host);
  const source = createSource({ id: ID, root: ROOT, io, sink: { line: (line) => refs.push(new WeakRef(line)) } });
  source.start();
  await settle();
  assert.equal(refs.length, 50);
  source.close();
  await settle();
  collect();
  await settle();
  assert.deepEqual(refs.filter((ref) => ref.deref() !== undefined), []);
});

test("the stream sink hands sdk and history lines to the normalizer, and a reset starts a new one", async () => {
  const user = { type: "user", uuid: "u1", parent_tool_use_id: null, session_id: ID, message: { role: "user", content: "Run the tests." } };
  const reply = { type: "assistant", uuid: "a1", parent_tool_use_id: null, session_id: ID, message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Done." }] } };
  const host = hostFolder({ segments: [[{ seq: 1, at: 1, kind: "history", msg: user }, { seq: 2, at: 1, kind: "notice", msg: { ...reply, uuid: "n1", message: { id: "m0", role: "assistant", content: [{ type: "text", text: "Never shown." }] } } }, { seq: 3, at: 1, kind: "sdk", msg: reply }]] });
  const resets = [];
  const sink = streamSink(createStream, { reset: () => resets.push(true) });
  const io = localIo(host);
  createSource({ id: ID, root: ROOT, io, sink }).start();
  await settle();
  const first = sink.stream();
  const details = first.turns().flatMap((turn) => turn.items).map((item) => item.detail);
  assert.deepEqual(details, ["Run the tests.", "Done."]);
  assert.ok(!JSON.stringify(first.turns()).includes("Never shown."));
  sink.reset();
  assert.notEqual(sink.stream(), first);
  assert.deepEqual([sink.stream().turns(), resets], [[], [true]]);
});

test("the stream sink shows live text until the reader has read the block's line", async () => {
  const host = hostFolder();
  host.patch({ session_state: "running" });
  host.live({ rev: 1, message: { api_message_id: "m1", parent_tool_use_id: null, blocks: [{ index: 0, type: "text", text: "Typing", cut: 0, seq: 2 }] } });
  const sink = streamSink();
  const io = localIo(host);
  const source = createSource({ id: ID, root: ROOT, io, sink });
  source.start();
  await settle();
  assert.equal(sink.stream().turns().at(-1).live.text, "Typing");
  host.append(jsonl([{ seq: 2, at: 1, kind: "sdk", msg: { type: "assistant", uuid: "a1", parent_tool_use_id: null, message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Typing done" }] } } }]));
  await source.tick();
  assert.equal(sink.stream().turns().at(-1).live, undefined);
});

function remoteIo(replies) {
  const io = {
    calls: [],
    sleeps: [],
    exec(command, args, options) {
      io.calls.push({ command, args, options });
      const next = replies.shift();
      if (next === undefined) return new Promise(() => {});
      if (next instanceof Error) return Promise.reject(next);
      if (typeof next === "function") return next();
      return Promise.resolve("code" in next && !("protocol" in next) ? next : { code: 0, stdout: JSON.stringify(next), stderr: "" });
    },
    sleep: async (ms) => {
      io.sleeps.push(ms);
    },
    read: async () => assert.fail("a remote source reads no file"),
    watch: () => assert.fail("a remote source watches no folder"),
    now: () => 0,
  };
  return io;
}

const remoteState = (fields = {}) => ({ protocol: HOST_PROTOCOL, run: 1, first_seq: 1, segments: [{ first: 1, bytes: 100 }, { first: 40, bytes: 100 }], session_state: "running", queue: { paused: false, items: [] }, ended: null, ...fields });
const latest = (fields = {}) => ({ protocol: HOST_PROTOCOL, run: 1, from: 60, next: 60, gap: false, lines: [], live: null, state: remoteState(), alive: true, init: { commands: [] }, ...fields });
const page = (lines, fields = {}) => ({ protocol: HOST_PROTOCOL, run: 1, from: lines[0]?.seq ?? 0, next: (lines.at(-1)?.seq ?? 0) + 1, gap: false, lines, live: null, state: remoteState(), alive: true, init: null, ...fields });

async function remote(replies) {
  const io = remoteIo(replies);
  const record = recorder();
  const source = createSource({ id: ID, machine: MACHINE, root: "~/.config/herdr-app/agent-chat", host: HOST, sink: record.sink, io });
  source.start();
  await settle();
  return { io, record, source };
}

test("remotely the reader attaches with tail --from latest --with-init, then long-polls from its place by seq", async () => {
  const live = { protocol: HOST_PROTOCOL, run: 1, rev: 7, message: null };
  const { io, record } = await remote([latest(), page([note(1), note(2)], { live }), page([note(3)])]);
  const options = { on: MACHINE, timeout: TAIL_TIMEOUT_MS };
  const wait = ["--wait", String(TAIL_WAIT_MS)];
  assert.deepEqual(io.calls.slice(0, 4), [
    { command: "node", args: [HOST, "tail", "--id", ID, "--from", "latest", "--with-init"], options },
    { command: "node", args: [HOST, "tail", "--id", ID, "--from", "1", ...wait], options },
    { command: "node", args: [HOST, "tail", "--id", ID, "--from", "3", ...wait, "--live-rev", "7"], options },
    { command: "node", args: [HOST, "tail", "--id", ID, "--from", "4", ...wait, "--live-rev", "7"], options },
  ]);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("init"), [[{ commands: [] }]]);
  assert.equal(record.named("live").at(-1)[0].rev, 7);
});

test("remotely the reader starts from the newest segments that fit the attach read", async () => {
  const state = remoteState({ segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 100 }] });
  const { io } = await remote([latest({ state })]);
  assert.deepEqual(io.calls[1].args.slice(4, 6), ["--from", "40"]);
});

test("a dropped link backs off, retries from the last seq, never ends the session, and reports the link back", async () => {
  const drops = Array.from({ length: BACKOFF_MS.length + 1 }, () => new Error("machine unreachable"));
  const { io, record } = await remote([latest(), page([note(1)]), ...drops, { code: 255, stdout: "", stderr: "ssh: lost" }, { code: 0, stdout: "not json", stderr: "" }, page([note(2)])]);
  assert.deepEqual(io.sleeps, [...BACKOFF_MS, ...Array(3).fill(BACKOFF_MS.at(-1))]);
  assert.deepEqual(io.calls.slice(2, -1).map((call) => call.args[5]), Array(drops.length + 3).fill("2"));
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.deepEqual([record.named("ended"), record.named("reset")], [[], []]);
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("a drop while attaching retries the attach", async () => {
  const { io, record } = await remote([new Error("down"), latest(), page([note(1)])]);
  assert.deepEqual(io.calls.slice(0, 3).map((call) => call.args[5]), ["latest", "latest", "1"]);
  assert.deepEqual(record.seqs(), [1]);
});

test("a gap or another run in a tail reply drops the rows and attaches again", async () => {
  for (const fields of [{ gap: true }, { run: 2, state: remoteState({ run: 2 }) }]) {
    const { io, record } = await remote([latest(), page([note(1)]), page([note(9)], fields)]);
    assert.deepEqual(record.named("reset"), [[]]);
    assert.deepEqual(record.seqs(), [1]);
    assert.equal(io.calls[3].args[5], "latest");
  }
});

test("a missing host folder, bad arguments and another protocol stop the remote reader", async () => {
  const missing = await remote([{ code: 3, stdout: '{"error": "no-host"}', stderr: "" }]);
  assert.deepEqual([missing.record.named("missing"), missing.io.calls.length], [[[{ id: ID, machine: MACHINE }]], 1]);
  const refused = await remote([{ code: 2, stdout: "", stderr: "bad --from" }]);
  assert.deepEqual([refused.record.named("error"), refused.io.calls.length], [[[{ reason: "refused", message: "bad --from" }]], 1]);
  const mismatch = await remote([{ protocol: HOST_PROTOCOL, mismatch: HOST_PROTOCOL + 1, state: {} }]);
  assert.deepEqual([mismatch.record.named("mismatch"), mismatch.io.calls.length, mismatch.record.seqs()], [[[HOST_PROTOCOL + 1]], 1, []]);
});

test("tail reporting alive false ends the session as lost, or with the reason state.json gives", async () => {
  const items = [{ qid: "q", text: "Left over", paths: [], at: 1 }];
  const lost = await remote([latest(), page([], { alive: false, state: remoteState({ queue: { paused: false, items } }) })]);
  assert.deepEqual(lost.record.named("ended"), [[{ reason: "lost", code: null, unsent: items, error: null, signal: null }]]);
  assert.equal(lost.io.calls.length, 2);
  const ended = { at: 1, code: 0, reason: "stopped", unsent: [] };
  const stopped = await remote([latest(), page([], { alive: false, state: remoteState({ ended }) })]);
  assert.deepEqual(stopped.record.named("ended"), [[{ reason: "stopped", code: 0, unsent: [], error: null, signal: null }]]);
});

test("an initialize line asks the next tail for init.json", async () => {
  const { io, record } = await remote([latest({ init: null }), page([{ seq: 1, at: 1, kind: "initialize" }]), page([note(2)], { init: { commands: [{ name: "clear" }] } })]);
  assert.ok(io.calls[2].args.includes("--with-init"));
  assert.ok(!io.calls[3].args.includes("--with-init"));
  assert.deepEqual(record.named("init"), [[{ commands: [{ name: "clear" }] }]]);
});

test("after an initialize line every tail asks for init.json until a reply carries init", async () => {
  const init = { commands: [{ name: "clear" }] };
  const { io, record } = await remote([latest({ init: null }), page([{ seq: 1, at: 1, kind: "initialize" }]), page([note(2)]), page([note(3)]), page([note(4)], { init }), page([note(5)])]);
  assert.deepEqual(io.calls.slice(1, 7).map((call) => call.args.includes("--with-init")), [false, true, true, true, false, false]);
  assert.deepEqual(record.named("init"), [[init]]);
});

test("a tail reply without a run counts as a dropped link, not as a new run", async () => {
  const { io, record } = await remote([latest(), page([note(1)]), { ...page([note(2)]), run: undefined }, page([note(2)])]);
  assert.deepEqual([record.named("reset"), record.named("link"), io.sleeps], [[], [[false], [true]], [BACKOFF_MS[0]]]);
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("closing the reader stops the watch and the remote poll", async () => {
  const host = hostFolder();
  const local = await started(host);
  local.source.close();
  assert.equal(local.io.watches.at(-1).cancelled, true);
  let answer;
  const far = await remote([latest(), () => new Promise((resolve) => { answer = resolve; }), page([note(2)])]);
  far.source.close();
  answer({ code: 0, stdout: JSON.stringify(page([note(1)])), stderr: "" });
  await settle();
  assert.deepEqual([far.io.calls.length, far.record.seqs()], [2, []]);
});

test("a batch before a good attach attaches, and the watch loop goes on", async () => {
  const host = hostFolder({ segments: [[note(1)]] });
  const good = host.files.get(`${DIR}/state.json`);
  host.files.set(`${DIR}/state.json`, good.slice(0, 20));
  const io = localIo(host);
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: record.sink, io });
  let failure = null;
  source.start().catch((error) => { failure = error; });
  await settle();
  assert.equal(source.position(), null);
  host.files.set(`${DIR}/state.json`, good);
  io.watches.at(-1).resolve([`${DIR}/state.json`]);
  await settle();
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual([record.seqs(), failure, record.named("missing")], [[1, 2], null, []]);
  assert.equal(io.watches.length, 3);
});

test("a dead host on the first remote reply still has its log read before it ends", async () => {
  const ended = { at: 1, code: 0, reason: "claude-exited", unsent: [] };
  const state = remoteState({ ended, segments: [{ first: 1, bytes: 100 }] });
  const { io, record } = await remote([latest({ alive: false, state }), page([note(1), note(2)], { alive: false, state }), page([], { alive: false, state })]);
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("ended"), [[{ reason: "claude-exited", code: 0, unsent: [], error: null, signal: null }]]);
  assert.ok(record.events.findIndex(([name]) => name === "ended") > record.events.findIndex(([name]) => name === "line"));
  assert.equal(io.calls.length, 3);
});

test("an alive false reply with lines left takes one more tail before the session ends", async () => {
  const { io, record } = await remote([latest(), page([note(1)], { alive: false }), page([note(2)], { alive: false }), page([], { alive: false })]);
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(io.calls.map((call) => call.args[5]), ["latest", "1", "2", "3"]);
  assert.deepEqual(record.named("ended"), [[{ reason: "lost", code: null, unsent: [], error: null, signal: null }]]);
});

test("a remote exit line ends the session with its reason, code, unsent items and error, and stops the poll", async () => {
  const unsent = [{ qid: "q", text: "Later", paths: [] }];
  const exit = { seq: 2, at: 1, kind: "exit", code: 1, signal: null, reason: "claude-failed", error: "boom", unsent };
  const { io, record } = await remote([latest(), page([note(1), exit]), page([note(3)])]);
  assert.deepEqual(record.named("ended"), [[{ reason: "claude-failed", code: 1, unsent, error: "boom", signal: null }]]);
  assert.equal(io.calls.length, 2);
});

test("a batch naming live.json hands on a new rev", async () => {
  const host = hostFolder();
  host.live({ rev: 1, message: null });
  const { io, record } = await started(host);
  host.live({ rev: 2, message: null });
  io.watches.at(-1).resolve([`${DIR}/live.json`]);
  await settle();
  assert.deepEqual(record.named("live").map(([file]) => file.rev), [1, 2]);
});

test("a batch naming state.json after a run change attaches again", async () => {
  const host = hostFolder({ segments: [[note(1), note(2)]] });
  const { io, record, source } = await started(host);
  host.files.set(segmentPath(1), jsonl([note(1, "new run")]));
  host.patch({ run: 2 });
  io.watches.at(-1).resolve([`${DIR}/state.json`]);
  await settle();
  assert.deepEqual([record.named("reset"), record.seqs(), source.position().run], [[[]], [1, 2, 1], 2]);
});

test("a batch naming only state.json after the host ended reads the exit line first", async () => {
  const host = hostFolder();
  const { io, record } = await started(host);
  host.append(jsonl([{ seq: 2, at: 1, kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: [] }]));
  host.patch({ ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  io.watches.at(-1).resolve([`${DIR}/state.json`]);
  await settle();
  assert.deepEqual([record.seqs(), record.named("ended")], [[1, 2], [[{ reason: "stopped", code: 0, unsent: [], error: null, signal: null }]]]);
});

test("a read that rejects is reported as unreadable", async () => {
  const host = hostFolder();
  const io = localIo(host);
  const failure = new Error("EACCES");
  io.read = async () => { throw failure; };
  const record = recorder();
  createSource({ id: ID, root: ROOT, sink: record.sink, io }).start();
  await settle();
  assert.deepEqual(record.named("error"), [[{ path: `${DIR}/state.json`, reason: "unreadable", error: failure }]]);
  assert.deepEqual(record.named("missing"), []);
});

test("a line that is not JSON is reported and the lines after it still go on", async () => {
  const host = hostFolder({ segments: [] });
  host.files.set(segmentPath(1), `${JSON.stringify(note(1))}\n{"seq": 2, broken\n${JSON.stringify(note(3))}\n`);
  host.write();
  const { record } = await started(host);
  assert.deepEqual(record.named("error").map(([error]) => [error.path, error.reason]), [[segmentPath(1), "bad-line"]]);
  assert.deepEqual(record.seqs(), [1, 3]);
});

test("a live.json of another run is ignored, and a repeated rev is shown once", async () => {
  const host = hostFolder();
  host.patch({ session_state: "running" });
  host.files.set(`${DIR}/live.json`, JSON.stringify({ protocol: HOST_PROTOCOL, run: 9, rev: 1, message: null }));
  const { record, source } = await started(host);
  assert.deepEqual(record.named("live"), []);
  host.live({ rev: 3, message: null });
  await source.tick();
  await source.tick();
  assert.deepEqual(record.named("live").map(([file]) => file.rev), [3]);
});

test("after a recovery, a second outage backs off from the start and reports the link down again", async () => {
  const { io, record } = await remote([latest(), new Error("down"), new Error("down"), page([note(1)]), new Error("down"), page([note(2)])]);
  assert.deepEqual(io.sleeps, [BACKOFF_MS[0], BACKOFF_MS[1], BACKOFF_MS[0]]);
  assert.deepEqual(record.named("link"), [[false], [true], [false], [true]]);
});

test("ticks with an unchanged state.json read no segment again", async () => {
  const host = hostFolder();
  const { io, source } = await started(host);
  const segmentReads = () => io.reads.filter((path) => path === segmentPath(1)).length;
  const before = segmentReads();
  await source.tick();
  await source.tick();
  assert.equal(segmentReads(), before);
});

test("the stale check runs on the last good state.json when the file turns unreadable", async () => {
  const host = hostFolder({ beat_at: 0 });
  const { io, record, source } = await started(host);
  host.files.set(`${DIR}/state.json`, "{\"protocol\":");
  io.clock = STALE_MS + 1;
  await source.tick();
  io.clock += RECHECK_MS;
  await source.tick();
  assert.deepEqual(record.named("ended"), [[{ reason: "lost", code: null, unsent: [], error: null, signal: null }]]);
});

test("after a reply shows the host dead, the next tail does not wait", async () => {
  const state = remoteState({ segments: [{ first: 1, bytes: 100 }] });
  const { io, record } = await remote([latest({ alive: false, state }), page([note(1)], { alive: false, state }), page([], { alive: false, state })]);
  assert.deepEqual(io.calls.map((call) => call.args.includes("--wait")), [false, false, false]);
  assert.deepEqual(record.seqs(), [1]);
  assert.equal(record.named("ended").length, 1);
  const alive = await remote([latest(), page([note(1)])]);
  assert.ok(alive.io.calls.slice(1).every((call) => call.args.includes("--wait")));
});

test("a pane that attaches while a ! line runs takes its command from state.json, so the result alone draws one row with its output", async () => {
  const QID = "00000000-0000-4000-8000-000000000001";
  const host = hostFolder({ bangs: [{ qid: QID, command: "make test", at: 1 }] });
  const states = [];
  const sink = streamSink(createStream, { state: (state) => states.push(state.bangs) });
  const source = createSource({ id: ID, root: ROOT, io: localIo(host), sink });
  source.start();
  await settle();
  assert.deepEqual(states[0], [{ qid: QID, command: "make test", at: 1 }], "the sink still hands each state on");
  host.patch({ bangs: [] });
  host.append(jsonl([{ seq: 2, at: 1, kind: "bang_result", qid: QID, code: 0, signal: null, stdout: "ok 12", stderr: "warn", stdout_cut: 0, stderr_cut: 0, timed_out: false, duration_ms: 5 }]));
  await source.tick();
  const items = sink.stream().turns().flatMap((turn) => turn.items);
  assert.deepEqual(items.map((item) => [item.kind, item.detail, item.output]), [["prompt", "! make test", { text: "ok 12", error: "warn", status: "done", code: 0, took: 5 }]]);
});

test("the stream sink hands ! lines and their results to the stream, and other host kinds to nothing", () => {
  const sink = streamSink();
  sink.line({ seq: 1, at: 1, kind: "bang", qid: "q1", command: "ls" });
  sink.line({ seq: 2, at: 1, kind: "queue", paused: false, items: [{ qid: "q2", text: "Never a row here.", paths: [] }] });
  sink.line({ seq: 3, at: 1, kind: "bang_result", qid: "q1", code: 0, signal: null, stdout: "a.txt", stderr: "" });
  sink.line({ seq: 4, at: 1, kind: "bang", qid: "q3", command: "ls gone" });
  sink.line({ seq: 5, at: 1, kind: "bang_result", qid: "q3", code: 1, signal: null, stdout: "", stderr: "No such file" });
  const items = sink.stream().turns().flatMap((turn) => turn.items);
  assert.deepEqual(items.map((item) => [item.detail, item.output]), [
    ["! ls", { text: "a.txt", error: "", status: "done", code: 0 }],
    ["! ls gone", { text: "", error: "No such file", status: "error", code: 1 }],
  ]);
});

const asked = (seq) => ({ seq, at: 1, kind: "request", request_id: `r${seq}`, type: "question", tool_name: "AskUserQuestion", input: { questions: [] } });
const stubOf = (seq) => ({ request_id: `r${seq}`, type: "question", tool_name: "AskUserQuestion", tool_use_id: null, agent_id: null, seq, stub: true });

test("a stub whose line lies before the attach read is read from the one segment that holds it, before the attach read, and handed on as a request", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [[pad(1), asked(2)], [pad(3)], [pad(4)], [pad(5)], [pad(6)], [pad(7)]] });
  host.patch({ requests: [stubOf(2), stubOf(6)] });
  const { io, record } = await started(host);
  assert.deepEqual(record.seqs(), [4, 5, 6, 7]);
  assert.deepEqual(record.named("request"), [[asked(2)]]);
  assert.deepEqual(io.reads.filter((path) => path.startsWith(`${DIR}/log/`)), [segmentPath(1), segmentPath(4), segmentPath(5), segmentPath(6), segmentPath(7)]);
  assert.ok(record.events.findIndex(([name]) => name === "request") < record.events.findIndex(([name]) => name === "line"));
  assert.equal(io.most, 1);
});

test("a stub whose segment is gone hands on no request, and the attach read goes on", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [[pad(1), asked(2)], [pad(3)], [pad(4)], [pad(5)], [pad(6)], [pad(7)]] });
  host.patch({ requests: [stubOf(2)] });
  host.files.delete(segmentPath(1));
  const gone = await started(host);
  assert.deepEqual([gone.record.named("request"), gone.record.seqs()], [[], [4, 5, 6, 7]]);
  host.files.set(segmentPath(1), jsonl([pad(1), asked(2)]));
  host.write();
  host.state.segments = host.state.segments.filter((segment) => segment.first > 1);
  host.files.set(`${DIR}/state.json`, JSON.stringify(host.state));
  const unlisted = await started(host);
  assert.deepEqual(unlisted.record.named("request"), []);
  assert.ok(!unlisted.io.reads.includes(segmentPath(1)));
});

test("remotely a stub before the attach read is fetched with tail --from its seq and --max-bytes 1, before the long-poll", async () => {
  const state = remoteState({ segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 100 }], requests: [stubOf(7), stubOf(41)] });
  const { io, record } = await remote([latest({ state }), page([asked(7)], { state }), page([note(40)], { state })]);
  const options = { on: MACHINE, timeout: TAIL_TIMEOUT_MS };
  assert.deepEqual(io.calls[1], { command: "node", args: [HOST, "tail", "--id", ID, "--from", "7", "--max-bytes", "1"], options });
  assert.deepEqual(io.calls[2].args.slice(4, 6), ["--from", "40"]);
  assert.deepEqual(record.named("request"), [[asked(7)]]);
  assert.deepEqual(record.seqs(), [40]);
});

test("remotely a stub whose segment is gone, a reply of another run, or a failed fetch hands on no request", async () => {
  const state = remoteState({ segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 100 }], requests: [stubOf(7), stubOf(8), stubOf(9)] });
  const { io, record } = await remote([latest({ state }), page([note(20)], { gap: true, state }), page([asked(8)], { run: 2, state }), new Error("down"), page([note(40)], { state })]);
  assert.deepEqual(io.calls.slice(1, 4).map((call) => call.args[5]), ["7", "8", "9"]);
  assert.deepEqual(record.named("request"), []);
  assert.deepEqual(record.named("reset"), []);
  assert.deepEqual(record.seqs(), [40]);
});

test("remotely a stub fetch that fails is tried again once the link recovers, and its request then arrives", async () => {
  const state = remoteState({ segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 100 }], requests: [stubOf(7)] });
  const { io, record } = await remote([latest({ state }), new Error("down"), new Error("down"), page([note(40)], { state }), page([asked(7)], { state })]);
  assert.deepEqual(io.calls.map((call) => call.args[5]), ["latest", "7", "40", "40", "7", "41"]);
  assert.deepEqual(io.calls[4].args, [HOST, "tail", "--id", ID, "--from", "7", "--max-bytes", "1"]);
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.deepEqual(record.named("request"), [[asked(7)]]);
  assert.deepEqual(record.seqs(), [40]);
});

test("remotely a failed stub fetch is tried again one at a time, only while state.json lists the stub, and a gone segment ends the tries", async () => {
  const both = remoteState({ segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 100 }], requests: [stubOf(7), stubOf(8)] });
  const eight = { ...both, requests: [stubOf(8)] };
  let open = 0;
  let most = 0;
  const slow = (reply) => async () => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((resolve) => setImmediate(resolve));
    open -= 1;
    if (reply instanceof Error) throw reply;
    return { code: 0, stdout: JSON.stringify(reply), stderr: "" };
  };
  const replies = [latest({ state: both }), new Error("down"), new Error("down"), page([note(40)], { state: eight }), page([note(20)], { gap: true, state: eight }), page([note(41)], { state: eight })];
  const { io, record } = await remote(replies.map(slow));
  assert.deepEqual(io.calls.map((call) => call.args[5]), ["latest", "7", "8", "40", "8", "41", "42"]);
  assert.deepEqual(record.named("request"), []);
  assert.deepEqual(record.named("reset"), []);
  assert.deepEqual(record.seqs(), [40, 41]);
  assert.equal(most, 1);
});

function failingIo(host, failing) {
  const io = localIo(host);
  const read = io.read;
  io.read = async (path) => {
    if (failing.delete(path)) throw new Error("EIO");
    return read(path);
  };
  return io;
}

test("locally a stub read that fails is tried again on the next read, and its request then arrives", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [[pad(1), asked(2)], [pad(3)], [pad(4)], [pad(5)], [pad(6)], [pad(7)]] });
  host.patch({ requests: [stubOf(2)] });
  const io = failingIo(host, new Set([segmentPath(1)]));
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: record.sink, io });
  source.start();
  await settle();
  assert.deepEqual(record.named("request"), []);
  assert.deepEqual(record.named("error").map(([error]) => [error.path, error.reason]), [[segmentPath(1), "unreadable"]]);
  await source.tick();
  assert.deepEqual(record.named("request"), [[asked(2)]]);
  const firstReads = () => io.reads.filter((path) => path === segmentPath(1)).length;
  const before = firstReads();
  await source.tick();
  assert.equal(firstReads(), before);
  assert.equal(io.most, 1);
});

test("locally a failed stub read is tried again only while state.json lists the stub, and a gone segment ends the tries", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [[pad(1), asked(2)], [asked(3), pad(4)], [pad(5)], [pad(6)], [pad(7)], [pad(8)]] });
  host.patch({ requests: [stubOf(2), stubOf(3)] });
  const io = failingIo(host, new Set([segmentPath(1), segmentPath(3)]));
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: record.sink, io });
  source.start();
  await settle();
  assert.deepEqual(record.seqs(), [5, 6, 7, 8]);
  host.patch({ requests: [stubOf(3)] });
  host.files.delete(segmentPath(3));
  const stubReads = () => io.reads.filter((path) => path === segmentPath(1) || path === segmentPath(3));
  await source.tick();
  assert.deepEqual(stubReads(), [segmentPath(3)]);
  await source.tick();
  assert.deepEqual(stubReads(), [segmentPath(3)]);
  assert.deepEqual(record.named("request"), []);
  assert.equal(io.most, 1);
});

test("each read ends by handing on the state.json it read, after the log lines that read took in", async () => {
  const host = hostFolder();
  const { record, source } = await started(host);
  assert.equal(record.events.at(-1)[0], "synced");
  host.append(jsonl([note(2)]));
  host.patch({ session_state: "running" });
  record.events.length = 0;
  await source.tick();
  const names = record.events.map(([name]) => name);
  assert.ok(names.indexOf("state") < names.indexOf("line") && names.indexOf("line") < names.lastIndexOf("synced"));
  assert.equal(record.named("synced").at(-1)[0].session_state, "running");
});

test("a line whose handler throws costs only that line, and the next read hands on the lines after it", async () => {
  const host = hostFolder();
  const io = localIo(host);
  const seqs = [];
  let thrown = false;
  const sink = {
    line: (line) => {
      seqs.push(line.seq);
      if (line.seq === 3 && !thrown) {
        thrown = true;
        throw new Error("handler failed");
      }
    },
  };
  const source = createSource({ id: ID, root: ROOT, sink, io });
  source.start();
  await settle();
  host.append(jsonl([note(2), note(3), note(4)]));
  await source.tick();
  assert.ok(thrown);
  await source.tick();
  assert.deepEqual(seqs, [1, 2, 3, 4]);
});

function failingOnce(record, name, when) {
  let thrown = false;
  const sink = new Proxy(record.sink, {
    get: (target, key) => (...args) => {
      target[key](...args);
      if (key === name && !thrown && when(...args)) {
        thrown = true;
        throw new Error(`${name} handler failed`);
      }
    },
  });
  return { sink, thrown: () => thrown };
}

async function startedWith(host, sink, io = localIo(host)) {
  const source = createSource({ id: ID, root: ROOT, sink, io });
  source.start();
  await settle();
  return { io, source };
}

const beat = async (io) => {
  const sleeps = io.sleeps.filter((sleep) => sleep.ms === BEAT_MS);
  sleeps.at(-1).wake();
  await settle();
};

test("a line handler that throws in a watch batch leaves the watch loop following later lines, and the beat reports the link back", async () => {
  const host = hostFolder();
  const record = recorder();
  const failing = failingOnce(record, "line", (line) => line.seq === 2);
  const { io } = await startedWith(host, failing.sink);
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.ok(failing.thrown());
  assert.deepEqual(record.named("link"), [[false]]);
  assert.deepEqual(record.named("error").map(([error]) => [error.reason, error.error?.message]), [["threw", "line handler failed"]]);
  host.append(jsonl([note(3)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("link"), [[false]]);
  await beat(io);
  assert.deepEqual(record.named("link"), [[false], [true]]);
});

test("a state handler that throws on the beat leaves the beat loop applying later state and lines, and the next sync carries the new state", async () => {
  const host = hostFolder();
  const record = recorder();
  const failing = failingOnce(record, "state", (state) => state.session_state === "running");
  const { io } = await startedWith(host, failing.sink);
  host.patch({ session_state: "running" });
  await beat(io);
  assert.ok(failing.thrown());
  assert.deepEqual(record.named("link"), [[false]]);
  host.append(jsonl([note(2)]));
  host.patch({ session_state: "idle", requests: [{ seq: 2, stub: false }] });
  await beat(io);
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("synced").at(-1)[0].requests, [{ seq: 2, stub: false }]);
  assert.deepEqual(record.named("link"), [[false], [true]]);
});

test("a state.json or segment read that rejects once leaves the reader applying later state and lines, and reports the link down then back", async () => {
  for (const failsOn of [`${DIR}/state.json`, segmentPath(1)]) {
    const host = hostFolder();
    const io = localIo(host);
    const read = io.read;
    let fail = false;
    io.read = (path) => (fail && path === failsOn ? ((fail = false), Promise.reject(new Error("EIO"))) : read(path));
    const record = recorder();
    await startedWith(host, record.sink, io);
    host.append(jsonl([note(2)]));
    fail = true;
    await beat(io);
    assert.equal(fail, false);
    assert.deepEqual(record.named("link"), [[false]]);
    host.append(jsonl([note(3)]));
    host.patch({ session_state: "running" });
    await beat(io);
    assert.deepEqual(record.seqs(), [1, 2, 3]);
    assert.equal(record.named("synced").at(-1)[0].session_state, "running");
    assert.deepEqual(record.named("link"), [[false], [true]]);
  }
});

test("a failure on every read reports the link down once, and each beat waits a full beat before it reads again", async () => {
  const host = hostFolder();
  const record = recorder();
  const sink = new Proxy(record.sink, {
    get: (target, key) => (...args) => {
      target[key](...args);
      if (key === "state") throw new Error("state handler failed");
    },
  });
  const { io } = await startedWith(host, sink);
  for (let round = 0; round < 5; round += 1) {
    const reads = io.reads.length;
    const sleeps = io.sleeps.length;
    await settle();
    assert.deepEqual([io.reads.length, io.sleeps.length], [reads, sleeps]);
    await beat(io);
    assert.ok(io.reads.length > reads);
    assert.deepEqual(io.sleeps.slice(sleeps).map((sleep) => sleep.ms), [BEAT_MS]);
  }
  assert.deepEqual(record.named("link"), [[false]]);
});

test("a clean reload after a failed pass reports the link back without waiting for a beat", async () => {
  const host = hostFolder();
  const record = recorder();
  const failing = failingOnce(record, "line", (line) => line.seq === 2);
  const { io } = await startedWith(host, failing.sink);
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.named("link"), [[false]]);
  const sleeps = io.sleeps.length;
  io.watches.at(-1).resolve([]);
  await settle();
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.equal(io.sleeps.length, sleeps);
});

async function remoteWith(replies, sink) {
  const io = remoteIo(replies);
  const source = createSource({ id: ID, machine: MACHINE, root: "~/.config/herdr-app/agent-chat", host: HOST, sink, io });
  source.start();
  await settle();
  return { io, source };
}

test("remotely a line or synced handler that throws once leaves the poll applying later lines and state, and reports the link down then back after one backoff", async () => {
  const throwsOn = { line: (line) => line.seq === 1, synced: () => true };
  for (const [name, when] of Object.entries(throwsOn)) {
    const record = recorder();
    const failing = failingOnce(record, name, when);
    const idle = remoteState({ session_state: "idle" });
    const { io } = await remoteWith([latest(), page([note(1)]), page([]), page([note(2)], { state: idle }), page([], { state: idle })], failing.sink);
    assert.ok(failing.thrown(), name);
    assert.deepEqual(record.seqs(), [1, 2], name);
    assert.equal(record.named("state").at(-1)[0].session_state, "idle", name);
    assert.equal(record.named("synced").at(-1)[0].session_state, "idle", name);
    assert.deepEqual(record.named("error").map(([error]) => error.reason), ["threw"], name);
    assert.deepEqual(record.named("link"), [[false], [true]], name);
    assert.deepEqual(io.sleeps, [BACKOFF_MS[0]], name);
    assert.deepEqual(record.named("ended"), [], name);
  }
});

const alwaysThrowing = (record, name) => new Proxy(record.sink, {
  get: (target, key) => (...args) => {
    target[key](...args);
    if (key === name) throw new Error(`${name} handler failed`);
  },
});

test("a synced or state handler that throws on every read still ends a local chat whose state.json has ended set", async () => {
  for (const name of ["synced", "state"]) {
    const host = hostFolder();
    const record = recorder();
    const { io } = await startedWith(host, alwaysThrowing(record, name));
    host.patch({ ended: { reason: "stopped", code: 0, unsent: [] } });
    await beat(io);
    assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"], name);
  }
});

test("a synced or state handler that throws on every reply still ends a remote chat, with the reason state.json gives or as lost", async () => {
  for (const name of ["synced", "state"]) {
    for (const [fields, reason] of [[{ ended: { reason: "stopped", code: 0, unsent: [] } }, "stopped"], [{}, "lost"]]) {
      const record = recorder();
      await remoteWith([latest(), page([], { state: remoteState(fields), alive: false })], alwaysThrowing(record, name));
      assert.deepEqual(record.named("ended").map(([end]) => end.reason), [reason], `${name} ${reason}`);
    }
  }
});

test("a synced, state or line handler that throws on every read still ends a local chat whose heartbeat went stale as lost", async () => {
  for (const name of ["synced", "state", "line"]) {
    const host = hostFolder({ beat_at: 1000 });
    const record = recorder();
    const { io, source } = await startedWith(host, alwaysThrowing(record, name));
    io.clock = 1001 + STALE_MS;
    await source.tick();
    io.clock += RECHECK_MS;
    await source.tick();
    assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["lost"], name);
  }
});

const STOPPED = { at: 1, code: 0, reason: "stopped", unsent: [] };
const exitLine = (seq) => ({ seq, at: 1, kind: "exit", code: 0, signal: null, reason: "claude-exited", error: null, unsent: [] });
const endedAfterLines = (record) => record.events.findIndex(([name]) => name === "ended") > record.events.findLastIndex(([name]) => name === "line");

test("a line handler that throws once while an ended host's log replays hands on every line, then ends once", async () => {
  const host = hostFolder({ segments: [[note(1), note(2), note(3)]], ended: STOPPED });
  const record = recorder();
  const failing = failingOnce(record, "line", (line) => line.seq === 1);
  const { io } = await startedWith(host, failing.sink);
  assert.ok(failing.thrown());
  await beat(io);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"]);
  assert.ok(endedAfterLines(record));
});

test("a segment read that rejects once while an ended host's log replays hands on every line, then ends once", async () => {
  const host = hostFolder({ segments: [[note(1), note(2), note(3)]], ended: STOPPED });
  const io = localIo(host);
  const read = io.read;
  let fail = true;
  io.read = (path) => (fail && path === segmentPath(1) ? ((fail = false), Promise.reject(new Error("EIO"))) : read(path));
  const record = recorder();
  await startedWith(host, record.sink, io);
  assert.equal(fail, false);
  await beat(io);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"]);
  assert.ok(endedAfterLines(record));
});

test("remotely a line handler that throws once on a page from an ended host hands on every line, then ends once", async () => {
  const state = remoteState({ ended: STOPPED });
  const record = recorder();
  const failing = failingOnce(record, "line", (line) => line.seq === 1);
  await remoteWith([latest({ state, alive: false }), page([note(1), note(2)], { state, alive: false }), page([note(2)], { state, alive: false }), page([], { state, alive: false })], failing.sink);
  assert.ok(failing.thrown());
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"]);
  assert.ok(endedAfterLines(record));
});

test("remotely a state handler that throws once on the first reply from an ended host still reads the log before the end", async () => {
  const state = remoteState({ ended: STOPPED });
  const record = recorder();
  const failing = failingOnce(record, "state", () => true);
  await remoteWith([latest({ state, alive: false }), latest({ state, alive: false }), page([note(1), note(2)], { state, alive: false }), page([], { state, alive: false })], failing.sink);
  assert.ok(failing.thrown());
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"]);
  assert.ok(endedAfterLines(record));
});

test("a line handler that throws on every line still ends a local chat on its exit line, or once the ended log is read", async () => {
  const exiting = hostFolder();
  const exitRecord = recorder();
  const exited = await startedWith(exiting, alwaysThrowing(exitRecord, "line"));
  exiting.append(jsonl([note(2), exitLine(3)]));
  await beat(exited.io);
  await beat(exited.io);
  assert.deepEqual(exitRecord.seqs(), [1, 2, 3]);
  assert.deepEqual(exitRecord.named("ended").map(([end]) => end.reason), ["claude-exited"]);

  const ended = hostFolder({ segments: [[note(1), note(2), note(3)]], ended: STOPPED });
  const endRecord = recorder();
  const stopped = await startedWith(ended, alwaysThrowing(endRecord, "line"));
  await beat(stopped.io);
  await beat(stopped.io);
  assert.deepEqual(endRecord.seqs(), [1, 2, 3]);
  assert.deepEqual(endRecord.named("ended").map(([end]) => end.reason), ["stopped"]);
  assert.ok(endedAfterLines(endRecord));
});

test("a line handler that throws on every line still ends a remote chat on its exit line, once the ended log is read, or as lost", async () => {
  const exitRecord = recorder();
  await remoteWith([latest(), page([note(1), exitLine(2)]), page([exitLine(2)])], alwaysThrowing(exitRecord, "line"));
  assert.deepEqual(exitRecord.seqs(), [1, 2]);
  assert.deepEqual(exitRecord.named("ended").map(([end]) => end.reason), ["claude-exited"]);

  for (const [fields, reason] of [[{ ended: STOPPED }, "stopped"], [{}, "lost"]]) {
    const state = remoteState(fields);
    const record = recorder();
    await remoteWith([latest({ state, alive: false }), page([note(1), note(2)], { state, alive: false }), page([note(2)], { state, alive: false }), page([], { state, alive: false })], alwaysThrowing(record, "line"));
    assert.deepEqual(record.seqs(), [1, 2], reason);
    assert.deepEqual(record.named("ended").map(([end]) => end.reason), [reason], reason);
    assert.ok(endedAfterLines(record), reason);
  }
});

test("a state handler that throws on every read still ends a local chat whose ended log can never be read", async () => {
  const host = hostFolder();
  const record = recorder();
  const { io } = await startedWith(host, alwaysThrowing(record, "state"));
  host.append(jsonl([note(2)]));
  host.patch({ ended: STOPPED });
  await beat(io);
  await beat(io);
  assert.deepEqual(record.named("ended").map(([end]) => end.reason), ["stopped"]);
});

function stalling(host) {
  const io = localIo(host);
  const read = io.read;
  const held = [];
  io.stall = null;
  io.read = (path) => {
    if (path !== io.stall) return read(path);
    io.stall = null;
    const text = host.files.get(path) ?? null;
    return new Promise((resolve) => held.push({ path, settle: () => resolve(text) }));
  };
  return { io, held };
}

const watchdog = async (io, clock) => {
  io.clock = clock;
  io.sleeps.filter((sleep) => sleep.ms === WATCH_MS).at(-1).wake();
  await settle();
};

test("a state.json or segment read that never settles is given up at the read limit, shows Reconnecting, and later lines and state still apply", async () => {
  for (const stalls of [`${DIR}/state.json`, segmentPath(1)]) {
    const host = hostFolder();
    const { io, held } = stalling(host);
    const record = recorder();
    await startedWith(host, record.sink, io);
    host.append(jsonl([note(2)]));
    io.stall = stalls;
    await beat(io);
    assert.deepEqual(held.map((read) => read.path), [stalls]);
    await watchdog(io, READ_LIMIT_MS - 1);
    await watchdog(io, READ_LIMIT_MS - 1);
    assert.deepEqual(record.named("link"), [], stalls);
    await watchdog(io, READ_LIMIT_MS);
    assert.deepEqual(record.named("link"), [[false]], stalls);
    host.append(jsonl([note(3)]));
    host.patch({ session_state: "running" });
    await beat(io);
    assert.deepEqual(record.seqs(), [1, 2, 3], stalls);
    assert.equal(record.named("synced").at(-1)[0].session_state, "running", stalls);
    assert.deepEqual(record.named("link"), [[false], [true]], stalls);
  }
});

test("a state.json or segment read that settles after the read limit applies nothing over the newer lines and state", async () => {
  for (const stalls of [`${DIR}/state.json`, segmentPath(1)]) {
    const host = hostFolder();
    const { io, held } = stalling(host);
    const record = recorder();
    const { source } = await startedWith(host, record.sink, io);
    host.append(jsonl([note(2)]));
    io.stall = stalls;
    await beat(io);
    await watchdog(io, READ_LIMIT_MS);
    await watchdog(io, READ_LIMIT_MS);
    host.cut([note(3)]);
    host.patch({ session_state: "running" });
    await beat(io);
    assert.deepEqual(record.seqs(), [1, 2, 3], stalls);
    const seen = record.events.length;
    const at = source.position();
    held[0].settle();
    await settle();
    assert.equal(record.events.length, seen, stalls);
    assert.deepEqual(source.position(), at, stalls);
    host.append(jsonl([note(4)]));
    await beat(io);
    assert.deepEqual(record.seqs(), [1, 2, 3, 4], stalls);
    assert.equal(record.named("synced").at(-1)[0].session_state, "running", stalls);
  }
});

function traced(host) {
  const files = new Map();
  const path = `${ROOT}/trace/${ID}.jsonl`;
  const { io, held } = stalling(host);
  const trace = createTrace({
    path,
    now: () => io.clock,
    io: {
      mkdir: async () => {},
      read: async (at) => files.get(at) ?? null,
      write: async (at, text) => void files.set(at, text),
    },
  });
  const lines = () => (files.get(path) ?? "").trimEnd().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { io, held, trace, files, lines };
}

test("a chat that reads without a stall writes no trace", async () => {
  const host = hostFolder();
  const { io, trace, files } = traced(host);
  const source = createSource({ id: ID, root: ROOT, sink: recorder().sink, io, trace });
  source.start();
  await settle();
  for (let round = 1; round <= 10; round += 1) {
    io.clock = round * BEAT_MS;
    host.append(jsonl([note(round + 1)]));
    await beat(io);
    await watchdog(io, round * BEAT_MS + 1);
  }
  assert.equal(files.size, 0);
});

test("a stalled read writes a trace in its own folder that names the read, the beat it held up and their times, and later its late answer", async () => {
  const host = hostFolder();
  const { io, held, trace, files, lines } = traced(host);
  const source = createSource({ id: ID, root: ROOT, sink: recorder().sink, io, trace });
  source.start();
  await settle();
  io.stall = `${DIR}/state.json`;
  io.clock = 100;
  await beat(io);
  await watchdog(io, 100 + READ_LIMIT_MS / 2);
  assert.equal(files.size, 0);
  await watchdog(io, 100 + READ_LIMIT_MS);
  assert.deepEqual([...files.keys()], [`${ROOT}/trace/${ID}.jsonl`]);
  const given = lines().find((event) => event.path === `${DIR}/state.json` && event.ms >= READ_LIMIT_MS);
  assert.ok(given);
  assert.equal(given.at, 100 + READ_LIMIT_MS);
  assert.equal(given.pass, "tick");
  assert.ok(lines().some((event) => event.loop === "beat" && event.ms >= READ_LIMIT_MS));
  assert.ok(lines().some((event) => event.path === `${DIR}/state.json` && event.at === 100));
  io.clock = 100 + READ_LIMIT_MS * 2;
  held[0].settle();
  await settle();
  assert.ok(lines().some((event) => event.path === `${DIR}/state.json` && event.ms === READ_LIMIT_MS * 2));
});

test("a read that a single late watchdog check finds past the read limit is still held, and the next check gives it up", async () => {
  const host = hostFolder();
  const { io, held } = stalling(host);
  const record = recorder();
  await startedWith(host, record.sink, io);
  io.stall = `${DIR}/state.json`;
  await beat(io);
  assert.deepEqual(held.map((read) => read.path), [`${DIR}/state.json`]);
  await watchdog(io, READ_LIMIT_MS * 3);
  assert.deepEqual(record.named("link"), []);
  assert.deepEqual(record.named("error"), []);
  await watchdog(io, READ_LIMIT_MS * 3);
  assert.deepEqual(record.named("link"), [[false]]);
  assert.deepEqual(record.named("error").map(([error]) => [error.path, error.reason]), [[`${DIR}/state.json`, "unreadable"]]);
});

test("a beat that a single late watchdog check finds past the idle time records no idle and writes no trace, and the next check records idle for the beat loop", async () => {
  const host = hostFolder();
  const { io, trace, files, lines } = traced(host);
  const source = createSource({ id: ID, root: ROOT, sink: recorder().sink, io, trace });
  source.start();
  await settle();
  await watchdog(io, IDLE_MS * 3);
  assert.equal(files.size, 0);
  assert.deepEqual(lines().filter((event) => event.kind === "idle"), []);
  await watchdog(io, IDLE_MS * 3);
  assert.deepEqual(lines().filter((event) => event.kind === "idle").map((event) => event.loop), ["beat"]);
});

test("a handler that throws with a trace attached records threw with its pass and error, and the chat reports as it does without a trace", async () => {
  const host = hostFolder();
  const { io, trace, lines } = traced(host);
  const record = recorder();
  const failing = failingOnce(record, "line", (line) => line.seq === 2);
  const source = createSource({ id: ID, root: ROOT, sink: failing.sink, io, trace });
  source.start();
  await settle();
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.named("error").map(([error]) => [error.reason, error.error?.message]), [["threw", "line handler failed"]]);
  assert.deepEqual(record.named("link"), [[false]]);
  const threw = lines().find((event) => event.kind === "threw");
  assert.deepEqual([threw.pass, threw.error], ["batch", "line handler failed"]);
  host.append(jsonl([note(3)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  await beat(io);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("link"), [[false], [true]]);
});

test("a local loop that rejects with a trace attached still makes start reject, and the trace holds start-failed with the error", async () => {
  const host = hostFolder();
  const { io, trace, lines } = traced(host);
  io.watch = () => {
    throw new Error("watch refused");
  };
  const source = createSource({ id: ID, root: ROOT, sink: recorder().sink, io, trace });
  await assert.rejects(source.start(), /watch refused/);
  await settle();
  const failed = lines().find((event) => event.kind === "start-failed");
  assert.equal(failed.error, "watch refused");
});

const taskLine = (seq, subtype, taskId, fields = {}) => ({ seq, at: seq, kind: "sdk", msg: { type: "system", subtype, task_id: taskId, ...fields } });

function taskFeed() {
  const tasks = createTasks();
  const seen = { state: null, ended: [] };
  const sink = {
    state: (state) => {
      tasks.state(state);
      seen.state = state.session_state;
    },
    line: (line) => tasks.line(line),
    ended: (end) => seen.ended.push(end),
  };
  const running = () => tasks.agents().filter((row) => row.status === "running").map((row) => [row.agentId, row.doing, row.started]);
  return { sink, seen, running };
}

async function stuckOnHosting(host) {
  const { io, trace, lines } = traced(host);
  const answers = [];
  io.hosting = () => new Promise((resolve) => answers.push(resolve));
  const feed = taskFeed();
  const source = createSource({ id: ID, root: ROOT, sink: feed.sink, io, trace });
  source.start();
  await settle();
  io.clock = STALE_MS + 1;
  await beat(io);
  io.clock += RECHECK_MS;
  await beat(io);
  assert.equal(answers.length, 1);
  return { io, lines, answers, feed };
}

test("a pass that never settles is dropped by the watchdog, so later lines and state still reach the task rows and the lead state, and the trace records it as stuck", async () => {
  const host = hostFolder({
    session_state: "running",
    segments: [[taskLine(1, "task_started", "alpha", { description: "Alpha", task_type: "local_agent" }), taskLine(2, "task_started", "beta", { description: "Beta", task_type: "local_bash" })]],
  });
  const { io, lines, feed } = await stuckOnHosting(host);
  assert.deepEqual(feed.running(), [["alpha", "", 1], ["beta", "", 2]]);
  host.append(jsonl([taskLine(3, "task_progress", "alpha", { description: "Reading files" }), taskLine(4, "task_notification", "beta", { status: "completed" })]));
  host.patch({ session_state: "idle", beat_at: io.clock });
  io.watches.at(-1).resolve([segmentPath(1), `${DIR}/state.json`]);
  await settle();
  assert.deepEqual(feed.running(), [["alpha", "", 1], ["beta", "", 2]]);
  assert.equal(feed.seen.state, "running");
  const stuckAt = io.clock;
  await watchdog(io, stuckAt + PASS_LIMIT_MS - 1);
  await watchdog(io, stuckAt + PASS_LIMIT_MS - 1);
  assert.equal(feed.seen.state, "running");
  await watchdog(io, stuckAt + PASS_LIMIT_MS);
  assert.deepEqual(feed.running(), [["alpha", "Reading files", 1]]);
  assert.equal(feed.seen.state, "idle");
  const stuck = lines().filter((event) => event.kind === "stuck");
  assert.deepEqual(stuck.map((event) => event.pass), ["tick"]);
  assert.ok(stuck[0].ms >= PASS_LIMIT_MS);
  host.append(jsonl([taskLine(5, "task_notification", "alpha", { status: "completed" })]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(feed.running(), []);
});

test("a dropped pass that settles later applies nothing over the newer state and does not end the chat", async () => {
  const host = hostFolder({ session_state: "running", segments: [[taskLine(1, "task_started", "alpha", { description: "Alpha", task_type: "local_agent" })]] });
  const { io, answers, feed } = await stuckOnHosting(host);
  host.patch({ session_state: "idle", beat_at: io.clock });
  io.watches.at(-1).resolve([`${DIR}/state.json`]);
  await settle();
  await watchdog(io, io.clock + PASS_LIMIT_MS);
  await watchdog(io, io.clock);
  assert.equal(feed.seen.state, "idle");
  answers[0](false);
  await settle();
  assert.deepEqual(feed.seen.ended, []);
  assert.equal(feed.seen.state, "idle");
  assert.deepEqual(feed.running(), [["alpha", "", 1]]);
});

test("a dropped tick whose host check answers late neither ends the chat nor holds off the drop of the newer stuck tick", async () => {
  const host = hostFolder({ session_state: "running", segments: [[taskLine(1, "task_started", "alpha", { description: "Alpha", task_type: "local_agent" })]] });
  const { io, lines, answers, feed } = await stuckOnHosting(host);
  const first = io.clock;
  await watchdog(io, first + PASS_LIMIT_MS);
  await watchdog(io, first + PASS_LIMIT_MS);
  assert.equal(lines().filter((event) => event.kind === "stuck").length, 1);
  io.clock = first + PASS_LIMIT_MS + RECHECK_MS;
  await beat(io);
  assert.equal(answers.length, 2);
  const second = io.clock;
  io.clock = second + PASS_LIMIT_MS - 1;
  answers[0](false);
  await settle();
  assert.deepEqual(feed.seen.ended, []);
  await watchdog(io, second + PASS_LIMIT_MS);
  await watchdog(io, second + PASS_LIMIT_MS);
  assert.equal(lines().filter((event) => event.kind === "stuck").length, 2);
  answers[1](false);
  await settle();
  assert.deepEqual(feed.seen.ended, []);
});

const asking = (seq, id) => ({ seq, at: seq, kind: "request", request_id: id, type: "question", tool_name: "AskUserQuestion", display_name: "AskUserQuestion", input: { questions: [{ question: `Which ${id}?`, header: "Pick", multiSelect: false, options: [{ label: "One", description: "" }, { label: "Two", description: "" }] }] }, description: null, suggestions: null, blocked_path: null, tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null, decision_reason_type: null });

test("after a dropped pass, a later answered line, a new request and the host's acks still reach the question cards", async () => {
  const host = hostFolder({ session_state: "requires_action", requests: [asking(1, "old")], segments: [[asking(1, "old")]] });
  const { io, trace, lines } = traced(host);
  const answers = [];
  io.hosting = () => new Promise((resolve) => answers.push(resolve));
  const requests = createRequests();
  const sink = { state: (state) => requests.state(state), line: (line) => requests.line(line), request: (line) => requests.line(line), synced: (state) => requests.sync(state) };
  const source = createSource({ id: ID, root: ROOT, sink, io, trace });
  source.start();
  await settle();
  assert.deepEqual(requests.cards().map((card) => card.id), ["old"]);
  const command = answerCommand({ id: "old", kind: "question", questions: requests.cards()[0].questions }, { "0": { picked: [0], other: "" } }, { id: "c-1", from: "pane", at: 5 });
  requests.sent(command);
  io.clock = STALE_MS + 1;
  await beat(io);
  io.clock += RECHECK_MS;
  await beat(io);
  assert.equal(answers.length, 1);
  host.append(jsonl([{ seq: 2, at: 2, kind: "answered", request_id: "old", behavior: "allow", by: "c-0" }, asking(3, "new"), { seq: 4, at: 4, kind: "ack", cmd_id: "c-1", cmd: "answer", ok: false, error: "already-answered" }]));
  host.patch({ beat_at: io.clock, requests: [asking(3, "new")] });
  io.watches.at(-1).resolve([segmentPath(1), `${DIR}/state.json`]);
  await settle();
  assert.deepEqual(requests.cards().map((card) => card.id), ["old"]);
  assert.equal(requests.pending(command), true);
  await watchdog(io, io.clock + PASS_LIMIT_MS);
  await watchdog(io, io.clock);
  assert.deepEqual(requests.cards().map((card) => card.id), ["new"]);
  assert.equal(requests.pending(command), false);
  assert.ok(lines().some((event) => event.kind === "stuck"));
});

async function hostedLocal(host, hosting) {
  const io = localIo(host);
  io.hosting = hosting;
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: record.sink, io });
  source.start();
  await settle();
  return { io, record, source };
}

async function hostedRemote(replies, hosting) {
  const io = remoteIo(replies);
  io.hosting = hosting;
  const record = recorder();
  const source = createSource({ id: ID, machine: MACHINE, root: "~/.config/herdr-app/agent-chat", host: HOST, sink: record.sink, io });
  source.start();
  await settle();
  return { io, record, source };
}

async function staleTwice(io, source) {
  io.clock = STALE_MS + 1;
  await source.tick();
  io.clock += RECHECK_MS;
  await source.tick();
}

const lostEnd = (unsent = []) => [[{ reason: "lost", code: null, unsent, error: null, signal: null }]];

test("hostRunning finds a live terminal labelled with the session on the chat's own machine, and nothing else", () => {
  const labelled = (address, extra = {}) => ({ address, state: "live", labels: { "agent-chat.session": ID }, ...extra });
  assert.equal(hostRunning([labelled("t9")], ID), true);
  assert.equal(hostRunning([labelled("vps/t9")], ID, MACHINE), true);
  assert.equal(hostRunning([labelled("t9")], ID, MACHINE), false);
  assert.equal(hostRunning([labelled("vps/t9")], ID), false);
  assert.equal(hostRunning([labelled("other/t9")], ID, MACHINE), false);
  assert.equal(hostRunning([labelled("t9", { state: "finished" })], ID), false);
  assert.equal(hostRunning([labelled("t9", { labels: { "agent-chat.session": "another" } })], ID), false);
  assert.equal(hostRunning([labelled("t9", { labels: {} }), labelled("")], ID), false);
  for (const terminals of [null, undefined, "t9", [null, 7]]) assert.equal(hostRunning(terminals, ID), false);
});

test("a stale heartbeat whose host terminal is still live shows Reconnecting instead of an end, and applies later lines once the heartbeat resumes", async () => {
  const host = hostFolder({ beat_at: 0 });
  const { io, record, source } = await hostedLocal(host, () => true);
  await staleTwice(io, source);
  assert.deepEqual(record.named("ended"), []);
  assert.deepEqual(record.named("link"), [[false]]);
  host.append(jsonl([note(2)]));
  host.patch({ beat_at: io.clock });
  await source.tick();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.deepEqual(record.named("ended"), []);
});

test("a stale heartbeat whose host terminal stays live for hours never ends the chat, keeps reading, and still ends it once the terminal is gone", async () => {
  let live = true;
  const items = [{ qid: "q", text: "Left over", paths: [], at: 1 }];
  const host = hostFolder({ beat_at: 0, queue: { paused: false, items } });
  const { io, record, source } = await hostedLocal(host, () => live);
  await staleTwice(io, source);
  for (let waited = 0; waited < 6 * 3600000; waited += 60000) {
    io.clock += 60000;
    await source.tick();
  }
  host.append(jsonl([note(2)]));
  await source.tick();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("ended"), []);
  assert.deepEqual(record.named("link"), [[false]]);
  live = false;
  io.clock += BEAT_MS;
  await source.tick();
  assert.deepEqual(record.named("ended"), lostEnd(items));
});

test("with no live host terminal, no terminal check, or a check that fails, a stale heartbeat still ends the chat as lost at the recheck", async () => {
  const checks = { gone: () => false, absent: undefined, throws: () => { throw new Error("no terminals"); }, rejects: async () => { throw new Error("no terminals"); }, unclear: () => "live" };
  for (const [name, hosting] of Object.entries(checks)) {
    const host = hostFolder({ beat_at: 0 });
    const { io, record, source } = await hostedLocal(host, hosting);
    io.clock = STALE_MS + 1;
    await source.tick();
    io.clock += RECHECK_MS - 1;
    await source.tick();
    assert.deepEqual(record.named("ended"), [], name);
    io.clock += 1;
    await source.tick();
    assert.deepEqual(record.named("ended"), lostEnd(), name);
  }
});

test("an ended state.json or an exit line ends the chat at once even while its host terminal is live and its heartbeat stale", async () => {
  const ended = hostFolder({ beat_at: 0 });
  const first = await hostedLocal(ended, () => true);
  await staleTwice(first.io, first.source);
  ended.patch({ ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await first.source.tick();
  assert.deepEqual(first.record.named("ended"), [[{ reason: "stopped", code: 0, unsent: [], error: null, signal: null }]]);
  const exiting = hostFolder({ beat_at: 0 });
  const second = await hostedLocal(exiting, () => true);
  await staleTwice(second.io, second.source);
  exiting.append(jsonl([{ seq: 2, at: 1, kind: "exit", reason: "claude-exited", code: 0, unsent: [] }]));
  await second.source.tick();
  assert.deepEqual(second.record.named("ended").map(([end]) => end.reason), ["claude-exited"]);
});

test("remotely an alive false reply whose host terminal is live shows Reconnecting, keeps long-polling, and applies later lines once alive returns", async () => {
  const { io, record } = await hostedRemote([latest(), page([], { alive: false }), page([], { alive: false }), page([note(1)]), page([])], () => true);
  assert.deepEqual(record.named("ended"), []);
  assert.deepEqual(record.seqs(), [1]);
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.ok(io.calls.slice(1).every((call) => call.args.includes("--wait")));
  assert.equal(io.calls.length, 6);
});

test("remotely a host terminal that stays live through many alive false replies never ends the chat, and its end comes once the terminal is gone", async () => {
  let live = true;
  const stale = Array.from({ length: 50 }, () => page([], { alive: false }));
  const replies = [latest(), ...stale, () => {
    live = false;
    return Promise.resolve({ code: 0, stdout: JSON.stringify(page([], { alive: false })), stderr: "" });
  }];
  const { io, record } = await hostedRemote(replies, () => live);
  assert.deepEqual(record.named("link"), [[false]]);
  assert.deepEqual(record.named("ended"), lostEnd());
  assert.equal(io.calls.length, 52);
  assert.ok(io.calls.slice(1).every((call) => call.args.includes("--wait")));
});

test("remotely with no live host terminal, or a check that fails, alive false still ends the chat as lost on that reply", async () => {
  const checks = { gone: () => false, absent: undefined, throws: () => { throw new Error("no terminals"); } };
  for (const [name, hosting] of Object.entries(checks)) {
    const { io, record } = await hostedRemote([latest(), page([], { alive: false })], hosting);
    assert.deepEqual(record.named("ended"), lostEnd(), name);
    assert.equal(io.calls.length, 2, name);
  }
});

test("remotely an ended state or an exit line ends the chat even while its host terminal is live", async () => {
  const state = remoteState({ ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  const stopped = await hostedRemote([latest(), page([], { alive: false, state })], () => true);
  assert.deepEqual(stopped.record.named("ended").map(([end]) => end.reason), ["stopped"]);
  const exiting = await hostedRemote([latest(), page([], { alive: false }), page([{ seq: 1, at: 1, kind: "exit", reason: "claude-exited", code: 0, unsent: [] }], { alive: false })], () => true);
  assert.deepEqual(exiting.record.named("ended").map(([end]) => end.reason), ["claude-exited"]);
});

test("a stale heartbeat whose host terminal is live keeps the link down after a stalled read settles, and brings it back once when the heartbeat resumes", async () => {
  const host = hostFolder({ beat_at: 0 });
  const { io, held } = stalling(host);
  io.hosting = () => true;
  const record = recorder();
  await startedWith(host, record.sink, io);
  io.clock = STALE_MS + 1;
  await beat(io);
  io.clock += RECHECK_MS;
  await beat(io);
  assert.deepEqual(record.named("link"), [[false]]);
  io.stall = `${DIR}/state.json`;
  await beat(io);
  assert.deepEqual(held.map((read) => read.path), [`${DIR}/state.json`]);
  await watchdog(io, io.clock + READ_LIMIT_MS);
  await watchdog(io, io.clock);
  assert.deepEqual(record.named("error").map(([error]) => error.reason), ["unreadable"]);
  held[0].settle();
  host.append(jsonl([note(2)]));
  await beat(io);
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(record.named("link"), [[false]]);
  host.patch({ beat_at: io.clock });
  await beat(io);
  await beat(io);
  assert.deepEqual(record.named("link"), [[false], [true]]);
  assert.deepEqual(record.named("ended"), []);
});

test("remotely a failed poll that clears while alive false and a live host terminal remain keeps the link down, and alive true brings it back once", async () => {
  const waiting = await hostedRemote([latest(), page([], { alive: false }), new Error("down"), page([], { alive: false })], () => true);
  assert.deepEqual(waiting.io.sleeps, [BACKOFF_MS[0]]);
  assert.equal(waiting.io.calls.length, 5);
  assert.deepEqual(waiting.record.named("link"), [[false]]);
  assert.deepEqual(waiting.record.named("ended"), []);
  const back = await hostedRemote([latest(), page([], { alive: false }), new Error("down"), page([], { alive: false }), page([]), page([])], () => true);
  assert.deepEqual(back.record.named("link"), [[false], [true]]);
  assert.deepEqual(back.record.named("ended"), []);
});

test("remotely an alive false reply with a gap or another run keeps the link down while the host terminal is live", async () => {
  const moved = remoteState({ run: 2 });
  for (const [fields, attach] of [[{ gap: true }, {}], [{ run: 2, state: moved }, { run: 2, state: moved }]]) {
    const { io, record } = await hostedRemote([latest(), page([], { alive: false }), page([note(9)], { alive: false, ...fields }), latest({ alive: false, ...attach })], () => true);
    assert.deepEqual(record.named("reset"), [[]]);
    assert.equal(io.calls[3].args[5], "latest");
    assert.deepEqual(record.named("link"), [[false]]);
    assert.deepEqual(record.named("ended"), []);
  }
});

test("a run change while a stale heartbeat waits on a live host terminal keeps the link down", async () => {
  const host = hostFolder({ beat_at: 0 });
  const { io, record, source } = await hostedLocal(host, () => true);
  await staleTwice(io, source);
  host.files.set(segmentPath(1), jsonl([note(1, "new run")]));
  host.patch({ run: 2 });
  io.watches.at(-1).resolve([`${DIR}/state.json`]);
  await settle();
  assert.deepEqual(record.named("reset"), [[]]);
  assert.equal(source.position().run, 2);
  assert.deepEqual(record.named("link"), [[false]]);
});

test("a state.json gone after attach while the host terminal is live shows Reconnecting once the last heartbeat goes stale, and ends as lost once the terminal is gone", async () => {
  let live = true;
  const host = hostFolder({ beat_at: 0 });
  const { io, record, source } = await hostedLocal(host, () => live);
  host.files.delete(`${DIR}/state.json`);
  await staleTwice(io, source);
  assert.deepEqual(record.named("missing"), []);
  assert.deepEqual(record.named("ended"), []);
  assert.deepEqual(record.named("link"), [[false]]);
  live = false;
  io.clock += BEAT_MS;
  await source.tick();
  assert.deepEqual(record.named("ended"), lostEnd());
});

const PUSH = { port: 4100, token: "f".repeat(64) };

function sockets() {
  const made = [];
  async function connect(url) {
    const socket = { url, sent: [], inbox: [], waiters: [], closed: false, n: 0 };
    socket.write = async (text) => {
      if (socket.closed) throw new Error("closed");
      socket.sent.push(JSON.parse(text));
    };
    socket.read = () => {
      if (socket.inbox.length) return Promise.resolve(socket.inbox.shift());
      if (socket.closed) return Promise.reject(new Error("closed"));
      return new Promise((resolve, reject) => socket.waiters.push({ resolve, reject }));
    };
    socket.frame = (frame) => {
      socket.n = frame.n ?? socket.n + 1;
      const text = JSON.stringify({ run: 1, ...frame, n: socket.n });
      const waiter = socket.waiters.shift();
      if (waiter) waiter.resolve(text);
      else socket.inbox.push(text);
    };
    socket.drop = () => {
      socket.closed = true;
      for (const waiter of socket.waiters.splice(0)) waiter.reject(new Error("closed"));
    };
    socket.close = async () => socket.drop();
    socket.acks = () => socket.sent.filter((message) => message.t === "ack").map((message) => message.n);
    made.push(socket);
    return socket;
  }
  return { made, connect };
}

function appended(host, line) {
  const first = host.newest();
  const at = bytes(host.files.get(segmentPath(first)));
  const text = JSON.stringify(line);
  host.append(`${text}\n`);
  return { t: "line", first, at, text };
}

async function pushing(host, { welcome = true, sink } = {}) {
  const io = localIo(host);
  const net = sockets();
  io.connect = net.connect;
  const record = recorder();
  const source = createSource({ id: ID, root: ROOT, sink: sink ?? record.sink, io });
  source.start();
  await settle();
  const socket = net.made[0];
  if (welcome && socket) {
    socket.frame({ t: "welcome", protocol: HOST_PROTOCOL, version: "1.18.0" });
    await settle();
  }
  return { io, net, record, source, socket };
}

test("a local source opens the push link the state names on the loopback address, and says hello with the state's token", async () => {
  const host = hostFolder({ push: PUSH });
  const { net, socket } = await pushing(host, { welcome: false });
  assert.equal(net.made.length, 1);
  assert.equal(socket.url, "ws://127.0.0.1:4100/");
  assert.deepEqual(socket.sent, [{ t: "hello", token: PUSH.token }]);
});

test("a line the host pushes reaches the sink at once, with no watch batch, no beat and no file read", async () => {
  const host = hostFolder({ push: PUSH });
  const { io, record, source, socket } = await pushing(host);
  const before = io.reads.length;
  socket.frame(appended(host, note(2, "pushed ✓")));
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.equal(record.named("line").at(-1)[0].text, "pushed ✓");
  assert.deepEqual(io.reads.slice(before), []);
  assert.ok(io.watches.every((watch) => !watch.cancelled), "no watch fired or was replaced");
  assert.equal(source.position().bytes, bytes(host.files.get(segmentPath(1))));
  assert.deepEqual(socket.acks(), [1, 2]);
  await source.tick();
  assert.ok(!io.reads.slice(before).includes(segmentPath(1)), "the timer finds nothing left to read in the log");
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("pushed live, state and init frames reach the sink with no file read", async () => {
  const host = hostFolder({ push: PUSH });
  const { io, record, socket } = await pushing(host);
  const before = io.reads.length;
  socket.frame({ t: "live", live: { protocol: HOST_PROTOCOL, run: 1, rev: 7, message: null } });
  socket.frame({ t: "state", state: { ...host.state, session_state: "running" } });
  socket.frame({ t: "init", init: { commands: ["x"] } });
  await settle();
  assert.equal(record.named("live").at(-1)[0].rev, 7);
  assert.equal(record.named("state").at(-1)[0].session_state, "running");
  assert.deepEqual(record.named("init").at(-1), [{ commands: ["x"] }]);
  assert.deepEqual(io.reads.slice(before), []);
});

test("an init frame spares the init.json read the initialize line would ask for", async () => {
  const host = hostFolder({ push: PUSH });
  const { io, socket } = await pushing(host);
  const before = io.reads.length;
  socket.frame({ t: "init", init: { commands: [] } });
  socket.frame(appended(host, { seq: 2, at: 1, kind: "initialize" }));
  socket.frame({ t: "state", state: host.state });
  await settle();
  assert.ok(!io.reads.slice(before).includes(`${DIR}/init.json`));
});

test("a pushed line the files already gave is not handed on twice", async () => {
  const host = hostFolder({ push: PUSH });
  const { record, source, socket } = await pushing(host);
  const frame = appended(host, note(2));
  await source.tick();
  socket.frame(frame);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(socket.acks(), [1, 2]);
});

for (const [name, expected, after, lose] of [
  ["a gap in the frame numbers", [1, 2], [1, 2, 3], (host, socket) => socket.frame({ ...appended(host, note(2)), n: socket.n + 2 })],
  ["a gap in the line seqs", [1, 2, 3], [1, 2, 3, 4], (host, socket) => {
    appended(host, note(2));
    socket.frame(appended(host, note(3)));
  }],
  ["a line at another byte offset than the one read up to", [1, 2], [1, 2, 3], (host, socket) => socket.frame({ ...appended(host, note(2)), at: 3 })],
  ["a resync frame", [1, 2, 3], [1, 2, 3, 4], (host, socket) => {
    appended(host, note(2));
    appended(host, note(3));
    socket.frame({ t: "resync" });
  }],
  ["a line frame whose text is not a log line", [1, 2], [1, 2, 3], (host, socket) => {
    appended(host, note(2));
    socket.frame({ t: "line", first: 1, at: 0, text: "not json" });
  }],
]) {
  test(`${name} makes the source read the log files, so no line is lost, doubled or out of order`, async () => {
    const host = hostFolder({ push: PUSH });
    const { io, record, socket } = await pushing(host);
    const before = io.reads.length;
    lose(host, socket);
    await settle();
    assert.ok(io.reads.slice(before).includes(segmentPath(1)), "the source read the log");
    assert.deepEqual(record.seqs(), expected);
    assert.equal(socket.acks().at(-1), socket.n);
    socket.frame(appended(host, note(expected.length + 1)));
    await settle();
    assert.deepEqual(record.seqs(), after);
  });
}

test("a pushed line that opens a new segment moves the source onto it", async () => {
  const host = hostFolder({ push: PUSH });
  const { io, record, source, socket } = await pushing(host);
  const before = io.reads.length;
  const text = JSON.stringify(note(2));
  host.cut([note(2)]);
  socket.frame({ t: "line", first: 2, at: 0, text });
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  assert.deepEqual(io.reads.slice(before), []);
  assert.deepEqual({ first: source.position().first, bytes: source.position().bytes }, { first: 2, bytes: bytes(text) + 1 });
});

test("pushed lines reach the sink in the order they came, and each frame is acked by its number", async () => {
  const host = hostFolder({ push: PUSH });
  const { record, socket } = await pushing(host);
  for (const seq of [2, 3, 4, 5]) socket.frame(appended(host, note(seq)));
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3, 4, 5]);
  assert.deepEqual(socket.acks(), [1, 2, 3, 4, 5]);
});

test("a dropped link reads the files at once, and after the backoff the next state opens a new link that reads again on its welcome", async () => {
  const host = hostFolder({ push: PUSH });
  const { io, net, record, source, socket } = await pushing(host);
  appended(host, note(2));
  socket.drop();
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  await source.tick();
  assert.equal(net.made.length, 1, "no new link before the backoff");
  io.clock += BACKOFF_MS[0];
  await source.tick();
  assert.equal(net.made.length, 2);
  const again = net.made[1];
  assert.deepEqual(again.sent, [{ t: "hello", token: PUSH.token }]);
  appended(host, note(3));
  again.frame({ t: "welcome", protocol: HOST_PROTOCOL });
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  again.frame(appended(host, note(4)));
  await settle();
  assert.deepEqual(record.seqs(), [1, 2, 3, 4]);
  assert.deepEqual(again.acks(), [1, 2]);
});

for (const [name, first] of [
  ["a welcome of another protocol", { t: "welcome", n: 1, protocol: HOST_PROTOCOL + 1 }],
  ["a first frame that is not a welcome", { t: "state", n: 1 }],
  ["a welcome that is not frame 1", { t: "welcome", n: 2, protocol: HOST_PROTOCOL }],
]) {
  test(`${name} closes the link, takes nothing from it, and leaves the files in use`, async () => {
    const host = hostFolder({ push: PUSH });
    const { io, record, socket } = await pushing(host, { welcome: false });
    socket.frame(first);
    await settle();
    assert.equal(socket.closed, true);
    assert.deepEqual(socket.acks(), []);
    host.append(jsonl([note(2)]));
    io.watches.at(-1).resolve([segmentPath(1)]);
    await settle();
    assert.deepEqual(record.seqs(), [1, 2]);
  });
}

for (const [name, fields] of [
  ["names no push link", {}],
  ["names a push port out of range", { push: { port: 70000, token: "x" } }],
  ["names a push link with no token", { push: { port: 4100, token: "" } }],
  ["shows the session ended", { push: PUSH, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } }],
]) {
  test(`a local source opens no push link when state.json ${name}`, async () => {
    const host = hostFolder(fields);
    const { net } = await pushing(host, { welcome: false });
    assert.equal(net.made.length, 0);
  });
}

test("closing the source closes its push link", async () => {
  const host = hostFolder({ push: PUSH });
  const { source, socket } = await pushing(host);
  source.close();
  await settle();
  assert.equal(socket.closed, true);
});

test("a push link that cannot open leaves the chat on its files, and the next state after the backoff tries again", async () => {
  const host = hostFolder({ push: PUSH });
  const io = localIo(host);
  const urls = [];
  io.connect = async (url) => {
    urls.push(url);
    throw new Error("connection refused");
  };
  const { record, source } = await started(host, { io });
  assert.deepEqual(urls, ["ws://127.0.0.1:4100/"]);
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  assert.deepEqual(record.seqs(), [1, 2]);
  await source.tick();
  assert.equal(urls.length, 1, "no new try before the backoff");
  io.clock += BACKOFF_MS[0];
  host.append(jsonl([note(3)]));
  await source.tick();
  assert.equal(urls.length, 2);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(record.named("error"), []);
});

const STATE = `${DIR}/state.json`;
const stateNow = (host) => JSON.parse(host.files.get(STATE));
const askLine = (seq, id) => ({ seq, at: 1, kind: "request", request_id: id, type: "question", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] }, tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null });

for (const [name, move] of [
  ["further on in the same segment", (host) => appended(host, note(2))],
  ["in a newer segment that holds fewer bytes", (host) => host.cut([note(2)])],
]) {
  test(`a pushed state older than the state.json the source read, which ends its log ${name}, is not handed on, and each sync carries the newer state`, async () => {
    const host = hostFolder({ push: PUSH, segments: [[note(1, "x".repeat(200))]] });
    const { io, record, socket } = await pushing(host);
    host.patch({ beat_at: 227 });
    const older = stateNow(host);
    move(host);
    host.patch({ beat_at: 228, session_state: "running" });
    io.watches.at(-1).resolve([STATE]);
    await settle();
    assert.equal(record.named("state").at(-1)[0].beat_at, 228);
    record.events.length = 0;
    socket.frame({ t: "state", state: older });
    socket.frame({ t: "state", state: { ...older } });
    await settle();
    assert.deepEqual(record.named("state"), []);
    assert.deepEqual(record.named("synced").map(([state]) => [state.beat_at, state.session_state]), [[228, "running"], [228, "running"]]);
    socket.frame({ t: "state", state: { ...stateNow(host), beat_at: 229, session_state: "idle" } });
    await settle();
    assert.deepEqual(record.named("state").map(([state]) => state.beat_at), [229], "a state at the same log position applies");
  });
}

test("a state.json read older than a state the push link gave is not handed on, and the read still goes on", async () => {
  const host = hostFolder({ push: PUSH });
  const { record, source, socket } = await pushing(host);
  const older = host.files.get(STATE);
  const frame = appended(host, note(2));
  host.patch({ beat_at: 228 });
  socket.frame(frame);
  socket.frame({ t: "state", state: stateNow(host) });
  await settle();
  host.files.set(STATE, older);
  record.events.length = 0;
  await source.tick();
  assert.deepEqual(record.named("state"), []);
  assert.deepEqual(record.named("synced").map(([state]) => state.beat_at), [228]);
  assert.equal(source.position().seq, 2);
});

test("a question's state, then an older state without it, then its request line, then the newer state again leaves its card open and answerable", async () => {
  const host = hostFolder({ push: PUSH, beat_at: 226 });
  const requests = createRequests();
  const events = [];
  const sink = {
    state: (state) => requests.state(state),
    synced: (state) => events.push(...requests.sync(state)),
    line: (line) => events.push(...requests.line(line)),
    request: (line) => events.push(...requests.line(line)),
  };
  const { io, socket } = await pushing(host, { sink });
  host.patch({ beat_at: 227 });
  const older = stateNow(host);
  const { kind, ...listed } = askLine(2, "r1");
  appended(host, { kind, ...listed });
  host.patch({ beat_at: 228, session_state: "requires_action", requests: [listed] });
  const newer = stateNow(host);
  io.watches.at(-1).resolve([STATE]);
  await settle();
  assert.equal(requests.isOpen("r1"), true);
  socket.frame({ t: "state", state: older });
  socket.frame({ t: "state", state: older });
  await settle();
  assert.equal(requests.isOpen("r1"), true, "the older state leaves the card open");
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  socket.frame({ t: "state", state: newer });
  await settle();
  assert.deepEqual([requests.isOpen("r1"), events], [true, []]);
  const command = answerCommand(requests.cards()[0], { "Which?": "A" }, { id: "00000000-0000-4000-8000-000000000001", from: ID, at: 1 });
  requests.sent(command);
  assert.equal(requests.waiting("r1"), true);
  socket.frame(appended(host, { seq: 3, at: 1, kind: "answered", request_id: "r1", behavior: "allow", by: command.id }));
  await settle();
  assert.deepEqual(events, [{ request_id: "r1", closed: "answered" }]);
});

test("an older host that writes no push link keeps a newer mod's chat on its files", async () => {
  const host = hostFolder({ version: "1.17.0" });
  const { io, net, record, source } = await pushing(host, { welcome: false });
  host.append(jsonl([note(2)]));
  io.watches.at(-1).resolve([segmentPath(1)]);
  await settle();
  host.append(jsonl([note(3)]));
  await source.tick();
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.equal(net.made.length, 0);
  assert.deepEqual(record.named("error"), []);
});

test("a remote source opens no push link even when the host's state names one, and long-polls with tail as before", async () => {
  const state = remoteState({ push: PUSH });
  const io = remoteIo([latest({ state }), page([note(1), note(2)], { state }), page([note(3)], { state })]);
  const urls = [];
  io.connect = async (url) => urls.push(url);
  const record = recorder();
  createSource({ id: ID, machine: MACHINE, root: "~/.config/herdr-app/agent-chat", host: HOST, sink: record.sink, io }).start();
  await settle();
  assert.deepEqual(urls, []);
  assert.deepEqual(record.seqs(), [1, 2, 3]);
  assert.deepEqual(io.calls.slice(1).map((call) => call.args.slice(2, 6)), [["--id", ID, "--from", "1"], ["--id", ID, "--from", "3"], ["--id", ID, "--from", "4"]]);
  assert.ok(io.calls.slice(1).every((call) => call.args.includes("--wait")));
});

function endable(host) {
  const made = traced(host);
  const { io } = made;
  const working = { read: io.read, sleep: io.sleep, watch: io.watch, hosting: io.hosting };
  const never = () => Object.assign(new Promise(() => {}), { cancel() {} });
  made.end = () => Object.assign(io, { read: never, sleep: never, watch: never, hosting: never });
  made.resume = () => Object.assign(io, working);
  return made;
}

function questionFeed() {
  const requests = createRequests();
  const lines = [];
  const sink = { state: (state) => requests.state(state), line: (line) => (lines.push(line.seq), requests.line(line)), request: (line) => requests.line(line), synced: (state) => requests.sync(state) };
  return { requests, lines, sink, cards: () => requests.cards().map((card) => card.id) };
}

async function kept(host, sink, extra = {}) {
  const made = endable(host);
  Object.assign(made.io, extra);
  const source = keepReading({ id: ID, root: ROOT, sink, io: made.io, trace: made.trace });
  source.start();
  await settle();
  return { ...made, source };
}

const watchedAgain = async (io, paths) => {
  io.watches.at(-1).resolve(paths);
  await settle();
};

function quietFor(source, io, ms = LOST_MS, step = 1000) {
  source.pulse(io.clock);
  for (let spent = 0; spent < ms; spent += step) {
    io.clock += step;
    if (source.pulse(io.clock)) return true;
  }
  return false;
}

const revives = (lines) => lines().filter((event) => event.kind === "revive");

test("a read loop whose job Herdr ends inside a pass, with no catch or finally run, reads its host again once the view timer has run for the lost time with nothing moving, and the trace records the dead pass and the revive", async () => {
  const host = hostFolder({ session_state: "requires_action", requests: [asking(1, "old")], segments: [[asking(1, "old")]] });
  const feed = questionFeed();
  const { io, source, end, resume, lines } = await kept(host, feed.sink);
  assert.deepEqual(feed.cards(), ["old"]);
  io.clock = 1000;
  end();
  host.append(jsonl([{ seq: 2, at: 2, kind: "answered", request_id: "old", behavior: "allow", by: "elsewhere" }, asking(3, "new"), note(4)]));
  host.patch({ session_state: "requires_action", requests: [asking(3, "new")] });
  await watchedAgain(io, [segmentPath(1), `${DIR}/state.json`]);
  assert.deepEqual([feed.cards(), feed.lines], [["old"], [1]]);
  resume();
  assert.equal(quietFor(source, io, LOST_MS - 1000), false);
  await settle();
  assert.deepEqual(feed.lines, [1]);
  io.clock += 1000;
  assert.equal(source.pulse(io.clock), true);
  await settle();
  assert.deepEqual(feed.cards(), ["new"]);
  assert.deepEqual(feed.lines, [1, 2, 3, 4]);
  const [revive] = revives(lines);
  assert.deepEqual([revive.pass, revive.quiet_ms, revive.seq, revive.revives, revive.sink], ["batch", LOST_MS, 1, 1, null]);
  const events = lines().map((event) => `${event.kind}:${event.pass ?? ""}`);
  assert.ok(events.lastIndexOf("enter:batch") < events.indexOf("revive:batch"));
});

test("a Mac that sleeps and wakes revives no reader, because time the view timer did not run never counts, while a dead reader is still revived once the timer has run long enough after the wake", async () => {
  const host = hostFolder({ session_state: "running" });
  const { io, source, end, resume, lines } = await kept(host, questionFeed().sink);
  source.pulse(io.clock);
  io.clock += 10 * 3600 * 1000;
  host.patch({ beat_at: io.clock });
  assert.equal(source.pulse(io.clock), false, "the first timer run after the wake");
  await beat(io);
  assert.equal(quietFor(source, io, LOST_MS - 1000), false, "a beat after the wake keeps it healthy");
  assert.deepEqual(revives(lines), []);
  end();
  host.append(jsonl([note(2)]));
  await beat(io);
  source.pulse(io.clock);
  io.clock += 10 * 3600 * 1000;
  assert.equal(source.pulse(io.clock), false);
  assert.equal(quietFor(source, io, LOST_MS - PULSE_GAP_MS - 1000), false, "the sleep counted only one timer gap");
  resume();
  io.clock += 1000;
  assert.equal(source.pulse(io.clock), true);
});

test("a read loop that dies again after a revive is revived again, and each revive reads on from where the last one got to", async () => {
  const host = hostFolder();
  const feed = questionFeed();
  const { io, source, end, resume, lines } = await kept(host, feed.sink);
  for (const round of [1, 2, 3]) {
    end();
    host.append(jsonl([note(round + 1)]));
    await watchedAgain(io, [segmentPath(1)]);
    assert.deepEqual(feed.lines, Array.from({ length: round }, (_, index) => index + 1), `round ${round}`);
    resume();
    assert.equal(quietFor(source, io), true, `round ${round}`);
    await settle();
    assert.deepEqual(feed.lines, Array.from({ length: round + 1 }, (_, index) => index + 1), `round ${round}`);
  }
  assert.deepEqual(revives(lines).map((event) => event.revives), [1, 2, 3]);
  host.append(jsonl([note(5)]));
  await watchedAgain(io, [segmentPath(1)]);
  assert.deepEqual(feed.lines, [1, 2, 3, 4, 5]);
});

test("a pass the view timer finds in a sink step that never returns is named in the revive, the new reader gives that line again once, and nothing the old pass does later reaches the sink", async () => {
  const host = hostFolder({ segments: [[note(1), note(2)]] });
  const seen = [];
  const cut = [];
  const made = {};
  const sink = {
    line: (line) => {
      if (line.seq !== 3 || cut.length) return void seen.push(line.seq);
      cut.push(line.seq);
      quietFor(made.source, made.io);
    },
  };
  Object.assign(made, await kept(host, sink));
  assert.deepEqual(seen, [1, 2]);
  host.append(jsonl([note(3), note(4)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  assert.deepEqual([cut, seen], [[3], [1, 2, 3, 4]]);
  const [revive] = revives(made.lines);
  assert.deepEqual([revive.pass, revive.sink, revive.seq], ["batch", "line:notice", 2]);
  host.append(jsonl([note(5)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
});

test("a line that ends the job each time is tried again twice, then the reader goes past it, the trace records it and the sink hears that one entry was skipped", async () => {
  const host = hostFolder({ segments: [[note(1), note(2)]] });
  const seen = [];
  const skipped = [];
  let tries = 0;
  const made = {};
  const sink = {
    line: (line) => {
      if (line.seq !== 3) return void seen.push(line.seq);
      tries += 1;
      quietFor(made.source, made.io);
    },
    skipped: (range) => skipped.push(range),
  };
  Object.assign(made, await kept(host, sink));
  host.append(jsonl([note(3), note(4)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  await settle();
  assert.equal(tries, 3);
  assert.deepEqual(skipped, [{ from: 2, to: 3 }]);
  assert.deepEqual(seen, [1, 2, 4]);
  const [skip] = made.lines().filter((event) => event.kind === "skipped");
  assert.deepEqual([skip.seq, skip.to, skip.sink], [2, 3, "line:notice"]);
  assert.equal(revives(made.lines).length, 3);
  host.append(jsonl([note(5)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  assert.deepEqual(seen, [1, 2, 4, 5]);
});

test("a revived reader whose old reader showed Reconnecting reports the link back on its first good pass", async () => {
  const host = hostFolder();
  const record = recorder();
  const { io, source, end, resume } = await kept(host, record.sink);
  const read = io.read;
  io.read = (path) => (path.endsWith("state.json") ? Promise.reject(new Error("refused")) : read(path));
  await watchedAgain(io, [`${DIR}/state.json`]);
  assert.deepEqual(record.named("link"), [[false]]);
  io.read = read;
  end();
  await watchedAgain(io, [`${DIR}/state.json`]);
  resume();
  assert.equal(quietFor(source, io), true);
  await settle();
  assert.deepEqual(record.named("link"), [[false], [true]]);
});

test("a reader that dies in its first attach is followed by one that attaches from the start, so stub requests, init.json and every line still arrive", async () => {
  const pad = (seq) => note(seq, "x".repeat(ATTACH_BYTES / 5));
  const host = hostFolder({ segments: [[pad(1), asked(2)], [pad(3)], [pad(4)], [pad(5)], [pad(6)], [pad(7)]] });
  host.patch({ requests: [stubOf(2)] });
  host.files.set(`${DIR}/init.json`, JSON.stringify({ commands: [] }));
  const made = endable(host);
  const read = made.io.read;
  let cut = true;
  made.io.read = (path) => {
    if (cut && path === segmentPath(5)) {
      cut = false;
      made.end();
      return made.io.read(path);
    }
    return read(path);
  };
  const record = recorder();
  const source = keepReading({ id: ID, root: ROOT, sink: record.sink, io: made.io, trace: made.trace });
  source.start();
  await settle();
  assert.deepEqual([record.seqs(), record.named("init")], [[4], []]);
  made.resume();
  made.io.read = read;
  assert.equal(quietFor(source, made.io), true);
  await settle();
  assert.deepEqual(record.named("request").map(([line]) => line.request_id), ["r2", "r2"]);
  assert.deepEqual(record.named("init"), [[{ commands: [] }]]);
  assert.deepEqual([...new Set(record.seqs())], [4, 5, 6, 7]);
});

test("an init.json read cut off by the job's end is read by the revived reader", async () => {
  const host = hostFolder();
  const record = recorder();
  const { io, source, end, resume } = await kept(host, record.sink);
  const inits = record.named("init").length;
  host.files.set(`${DIR}/init.json`, JSON.stringify({ commands: [{ name: "clear" }] }));
  host.append(jsonl([{ seq: 2, at: 1, kind: "initialize", claude_code_version: "2.1.332" }]));
  const read = io.read;
  io.read = (path) => {
    if (!path.endsWith("/init.json")) return read(path);
    end();
    return io.read(path);
  };
  await watchedAgain(io, [segmentPath(1)]);
  assert.equal(record.named("init").length, inits);
  resume();
  io.read = read;
  assert.equal(quietFor(source, io), true);
  await settle();
  assert.deepEqual(record.named("init").slice(inits), [[{ commands: [{ name: "clear" }] }]]);
  assert.deepEqual(record.seqs(), [1, 2]);
});

test("an answer check asked while the read loop is dead is asked again of the revived reader, and settles once a read shows the host took the answer", async () => {
  const host = hostFolder({ session_state: "requires_action", requests: [asking(1, "old")], segments: [[asking(1, "old")]] });
  const feed = questionFeed();
  const { io, source, end, resume } = await kept(host, feed.sink);
  const command = answerCommand({ id: "old", kind: "question", questions: feed.requests.cards()[0].questions }, { "0": { picked: [0], other: "" } }, { id: "c-1", from: "pane", at: 5 });
  feed.requests.sent(command);
  end();
  host.append(jsonl([{ seq: 2, at: 2, kind: "answered", request_id: "old", behavior: "allow", by: "c-1" }, { seq: 3, at: 3, kind: "ack", cmd_id: "c-1", cmd: "answer", ok: true }]));
  host.patch({ session_state: "running", requests: [] });
  await watchedAgain(io, [segmentPath(1), `${DIR}/state.json`]);
  const answers = [];
  source.confirm().then((read) => answers.push(read));
  await settle();
  assert.deepEqual([answers, feed.requests.pending(command), feed.cards()], [[], true, ["old"]]);
  resume();
  quietFor(source, io);
  await settle();
  assert.deepEqual([answers, feed.requests.pending(command), feed.cards()], [[true], false, []]);
});

test("an answer check that a replaced reader settles later counts for nothing, and only the current reader's read settles it", async () => {
  const host = hostFolder();
  host.live({ rev: 1, message: null });
  const { io, held, source, end, resume } = await kept(host, questionFeed().sink);
  io.stall = `${DIR}/live.json`;
  await watchedAgain(io, [`${DIR}/live.json`]);
  assert.equal(held.length, 1);
  const answers = [];
  source.confirm().then((read) => answers.push(read));
  end();
  assert.equal(quietFor(source, io), true);
  held[0].settle();
  await settle();
  assert.deepEqual(answers, [], "the old reader's late answer is ignored");
  resume();
  assert.equal(quietFor(source, io), true);
  await settle();
  assert.deepEqual(answers, [true]);
});

test("an answer check on a working reader settles after one fresh read, true when it read and false when the read failed", async () => {
  const host = hostFolder();
  const { io, source } = await kept(host, questionFeed().sink);
  const reads = io.reads.length;
  assert.equal(await source.confirm(), true);
  assert.ok(io.reads.slice(reads).includes(`${DIR}/state.json`));
  const read = io.read;
  io.read = (path) => (path.endsWith("state.json") ? Promise.reject(new Error("refused")) : read(path));
  assert.equal(await source.confirm(), false);
});

test("a reader that beats, or whose stuck pass the watchdog drops, is not revived, and nor is a closed or remote one", async () => {
  const host = hostFolder({ session_state: "running" });
  const { io, source, lines } = await kept(host, questionFeed().sink);
  source.pulse(io.clock);
  for (let round = 1; round <= 20; round += 1) {
    for (let step = 0; step < 4; step += 1) {
      io.clock += 1000;
      assert.equal(source.pulse(io.clock), false);
    }
    host.patch({ beat_at: io.clock });
    await beat(io);
  }
  const answers = [];
  io.hosting = () => new Promise((resolve) => answers.push(resolve));
  host.patch({ beat_at: io.clock - STALE_MS - 1 });
  await beat(io);
  io.clock += RECHECK_MS;
  await beat(io);
  assert.equal(answers.length, 1);
  source.pulse(io.clock);
  for (let step = 0; step < PASS_LIMIT_MS / 1000; step += 1) {
    io.clock += 1000;
    assert.equal(source.pulse(io.clock), false);
  }
  await watchdog(io, io.clock);
  await watchdog(io, io.clock);
  assert.equal(lines().filter((event) => event.kind === "stuck").length, 1);
  assert.equal(quietFor(source, io, LOST_MS - 1000), false, "the dropped pass moved the reader");
  source.close();
  assert.equal(quietFor(source, io, LOST_MS * 2), false);
  assert.deepEqual(revives(lines), []);
  const far = remoteIo([latest()]);
  const remoteSource = keepReading({ id: ID, machine: MACHINE, root: "~/.config/herdr-app/agent-chat", host: HOST, sink: recorder().sink, io: far });
  remoteSource.start();
  await settle();
  remoteSource.pulse(0);
  for (let at = 1000; at <= LOST_MS * 3; at += 1000) assert.equal(remoteSource.pulse(at), false);
  assert.equal(await remoteSource.confirm(), true);
  remoteSource.close();
});

test("a pushed line whose sink step never returns is revived as in the frozen chats: the trace names the push pass, its frame and the sink step, the old link closes and leaves the shared set, and a new link reads on from the last whole line", async () => {
  const host = hostFolder({ push: PUSH });
  const made = traced(host);
  const net = sockets();
  made.io.connect = net.connect;
  const seen = [];
  const cut = [];
  let source;
  const sink = {
    line: (line) => {
      if (line.seq !== 2 || cut.length) return void seen.push(line.seq);
      cut.push(line.seq);
      quietFor(source, made.io);
    },
  };
  source = keepReading({ id: ID, root: ROOT, sink, io: made.io, trace: made.trace });
  source.start();
  await settle();
  const links = globalThis[Symbol.for("agent-chat.links")];
  net.made[0].frame({ t: "welcome", protocol: HOST_PROTOCOL, version: "1.18.0" });
  await settle();
  const before = links.size;
  net.made[0].frame(appended(host, note(2)));
  await settle();
  assert.equal(net.made.length, 2);
  assert.equal(net.made[0].closed, true);
  assert.equal(links.size, before, "the closed link left the shared set, and only the new one is in it");
  net.made[1].frame({ t: "welcome", protocol: HOST_PROTOCOL, version: "1.18.0" });
  await settle();
  assert.deepEqual([cut, seen], [[2], [1, 2]]);
  net.made[1].frame(appended(host, note(3)));
  await settle();
  assert.deepEqual(seen, [1, 2, 3]);
  const events = made.lines();
  assert.ok(events.some((event) => event.kind === "enter" && event.pass === "push" && event.t === "line" && event.n === 2));
  const [revive] = revives(made.lines);
  assert.deepEqual([revive.pass, revive.sink, revive.seq], ["push", "line:notice", 1]);
  source.close();
});

test("a pushed frame whose type is not a string is traced with no type", async () => {
  const host = hostFolder({ push: PUSH });
  const made = traced(host);
  const net = sockets();
  made.io.connect = net.connect;
  const source = keepReading({ id: ID, root: ROOT, sink: recorder().sink, io: made.io, trace: made.trace });
  source.start();
  await settle();
  net.made[0].frame({ t: "welcome", protocol: HOST_PROTOCOL, version: "1.18.0" });
  await settle();
  net.made[0].frame({ t: { line: true } });
  await settle();
  quietFor(source, made.io, LOST_MS, 1000);
  await settle();
  const push = made.lines().find((event) => event.kind === "enter" && event.pass === "push");
  assert.equal(push.t, null);
  source.close();
});

test("deaths while no line is being applied pass no line and show no note, even three in a row, and a death on the first try of the next line still delivers it", async () => {
  const host = hostFolder();
  const seen = [];
  const skipped = [];
  let tries = 0;
  const made = {};
  const sink = {
    line: (line) => {
      if (line.seq === 2 && tries === 0) {
        tries += 1;
        quietFor(made.source, made.io);
        return;
      }
      seen.push(line.seq);
    },
    skipped: (range) => skipped.push(range),
  };
  Object.assign(made, await kept(host, sink));
  for (const round of [1, 2, 3]) {
    made.end();
    await watchedAgain(made.io, [`${DIR}/state.json`]);
    made.resume();
    assert.equal(quietFor(made.source, made.io), true, `idle death ${round}`);
    await settle();
  }
  assert.deepEqual([seen, skipped], [[1], []]);
  assert.deepEqual(made.lines().filter((event) => event.kind === "skipped"), []);
  for (const round of [1, 2]) {
    made.end();
    await watchedAgain(made.io, [`${DIR}/state.json`]);
    made.resume();
    assert.equal(quietFor(made.source, made.io), true, `idle death before the next line ${round}`);
    await settle();
  }
  host.append(jsonl([note(2)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  await settle();
  assert.equal(tries, 1);
  assert.deepEqual([seen, skipped], [[1, 2], []]);
});

test("a first attach that ends early after its place is set still commits later lines, so a reader replaced after them starts at the last applied line and hands on no earlier line again", async () => {
  const host = hostFolder({ segments: [[note(1), note(2), note(3)]] });
  const seen = [];
  let thrown = false;
  const sink = {
    line: (line) => {
      seen.push(line.seq);
      if (line.seq === 2 && !thrown) {
        thrown = true;
        throw new Error("apply failed");
      }
    },
  };
  const { io, source, end, resume } = await kept(host, sink);
  assert.deepEqual(seen, [1, 2]);
  host.append(jsonl([note(4)]));
  await watchedAgain(io, [segmentPath(1)]);
  assert.deepEqual(seen, [1, 2, 3, 4]);
  end();
  await watchedAgain(io, [`${DIR}/state.json`]);
  resume();
  assert.equal(quietFor(source, io), true);
  await settle();
  host.append(jsonl([note(5)]));
  await watchedAgain(io, [segmentPath(1)]);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
});

test("a replaced reader whose close throws does not keep the new reader from starting, and the trace records the throw", async () => {
  const host = hostFolder();
  const made = endable(host);
  const seen = [];
  let first = true;
  const make = (options) => {
    const source = createSource(options);
    if (!first) return source;
    first = false;
    return { ...source, close: () => {
      source.close();
      throw new Error("close refused");
    } };
  };
  const source = keepReading({ id: ID, root: ROOT, sink: { line: (line) => seen.push(line.seq) }, io: made.io, trace: made.trace }, make);
  source.start();
  await settle();
  made.end();
  await watchedAgain(made.io, [`${DIR}/state.json`]);
  made.resume();
  assert.equal(quietFor(source, made.io), true);
  await settle();
  host.append(jsonl([note(2)]));
  await watchedAgain(made.io, [segmentPath(1)]);
  assert.deepEqual(seen, [1, 2]);
  assert.ok(made.lines().some((event) => event.kind === "threw" && event.pass === "close"));
});
