import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACE_EVENTS, TRACE_LIMIT_MS, TRACE_TAIL_MS, TRACE_TEXT, createTrace } from "../mods/agent-chat/trace.js";

const FOLDER = "/home/me/.config/herdr-app/agent-chat/trace";
const PATH = `${FOLDER}/5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11.jsonl`;

function traceIo() {
  const io = {
    files: new Map(),
    folders: [],
    writes: 0,
    reads: 0,
    clock: 0,
    hold: null,
    readHold: null,
    fail: 0,
    async mkdir(path) {
      io.folders.push(path);
    },
    async read(path) {
      io.reads += 1;
      if (io.readHold) await io.readHold;
      return io.files.get(path) ?? null;
    },
    async write(path, text, expected) {
      io.writes += 1;
      if (io.hold) await io.hold;
      if (io.fail > 0) {
        io.fail -= 1;
        throw new Error("EIO");
      }
      if ((io.files.get(path) ?? null) !== expected) throw new Error("stale snapshot");
      io.files.set(path, text);
    },
  };
  return io;
}

const made = (io) => createTrace({ path: PATH, now: () => io.clock, io });
const events = (io) => io.files.get(PATH).trimEnd().split("\n").map((line) => JSON.parse(line));

test("a trace with no anomaly writes nothing however many events it notes", async () => {
  const io = traceIo();
  const trace = made(io);
  for (let at = 0; at < TRACE_EVENTS * 3; at += 1) {
    io.clock = at;
    trace.note("read", { path: "/x" });
    await trace.flush();
  }
  assert.deepEqual([io.writes, io.folders, io.files.size], [0, [], 0]);
});

test("an anomaly writes the events before it, with their times, into the trace folder", async () => {
  const io = traceIo();
  const trace = made(io);
  io.clock = 5;
  trace.note("read", { path: "/hosts/a/state.json" });
  io.clock = 9;
  await trace.anomaly("read-timeout", { path: "/hosts/a/state.json", ms: 4 });
  assert.deepEqual(io.folders, [FOLDER]);
  assert.deepEqual(events(io).map(({ at, path }) => [at, path]), [[5, "/hosts/a/state.json"], [9, "/hosts/a/state.json"]]);
  assert.equal(events(io).at(-1).ms, 4);
});

test("a trace keeps only its newest events and clips long text, so its file stays bounded", async () => {
  const io = traceIo();
  const trace = made(io);
  await trace.anomaly("threw", { stack: "s".repeat(TRACE_TEXT * 5) });
  for (let at = 1; at <= TRACE_EVENTS * 4; at += 1) {
    io.clock = at;
    trace.note("read", { path: `/x/${at}` });
  }
  await trace.flush();
  const kept = events(io);
  assert.ok(kept.length <= TRACE_EVENTS);
  assert.equal(kept.at(-1).path, `/x/${TRACE_EVENTS * 4}`);
  assert.ok(!kept.some((event) => event.path === "/x/1"));
  const size = io.files.get(PATH).length;
  await trace.anomaly("threw", { stack: "s".repeat(TRACE_TEXT * 5) });
  assert.ok(io.files.get(PATH).length <= size + TRACE_TEXT * 2);
  assert.ok(events(io).at(-1).stack.length <= TRACE_TEXT);
});

test("after an anomaly the trace goes on writing new events for a while, then stops", async () => {
  const io = traceIo();
  const trace = made(io);
  await trace.anomaly("idle", { loop: "beat" });
  io.clock = TRACE_TAIL_MS / 2;
  trace.note("beat");
  await trace.flush();
  assert.equal(events(io).at(-1).at, TRACE_TAIL_MS / 2);
  const writes = io.writes;
  await trace.flush();
  assert.equal(io.writes, writes);
  io.clock = TRACE_TAIL_MS + 1;
  trace.note("beat");
  await trace.flush();
  assert.equal(io.writes, writes);
});

test("a failed trace write is tried again on the next flush, and one write runs at a time", async () => {
  const io = traceIo();
  const trace = made(io);
  io.fail = 1;
  await trace.anomaly("idle", { loop: "beat" });
  assert.equal(io.files.size, 0);
  let release;
  io.hold = new Promise((resolve) => (release = resolve));
  const first = trace.flush();
  trace.note("beat");
  trace.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(io.writes, 2);
  io.hold = null;
  release();
  await first;
  await trace.flush();
  assert.equal(io.writes, 3);
  assert.equal(events(io).at(-1).kind, "beat");
});

test("a trace whose own read or write never answers writes again on a later anomaly once the trace limit has passed", async () => {
  for (const hangs of ["readHold", "hold"]) {
    const io = traceIo();
    const trace = made(io);
    io[hangs] = new Promise(() => {});
    trace.anomaly("read-timeout", { path: "/hosts/a/state.json" });
    await new Promise((resolve) => setImmediate(resolve));
    const calls = io.reads + io.writes;
    io[hangs] = null;
    io.clock = TRACE_LIMIT_MS - 1;
    trace.anomaly("idle", { loop: "beat" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(io.reads + io.writes, calls, hangs);
    assert.equal(io.files.size, 0, hangs);
    io.clock = TRACE_LIMIT_MS;
    await trace.anomaly("idle", { loop: "beat" });
    assert.deepEqual(events(io).map(({ at, kind }) => [at, kind]), [[0, "read-timeout"], [TRACE_LIMIT_MS - 1, "idle"], [TRACE_LIMIT_MS, "idle"]], hangs);
  }
});

test("a trace reads its file only before its first write and after a write is refused, and writes over what it wrote last", async () => {
  const io = traceIo();
  const trace = made(io);
  await trace.anomaly("idle", { loop: "beat" });
  assert.equal(io.reads, 1);
  io.clock = 1;
  trace.note("beat");
  await trace.flush();
  io.clock = 2;
  trace.note("beat");
  await trace.flush();
  assert.equal(io.reads, 1);
  assert.equal(events(io).at(-1).at, 2);
  io.files.set(PATH, "changed elsewhere\n");
  io.clock = 3;
  trace.note("beat");
  await trace.flush();
  assert.equal(io.files.get(PATH), "changed elsewhere\n");
  await trace.flush();
  assert.equal(io.reads, 2);
  assert.equal(events(io).at(-1).at, 3);
});

test("a trace write given up at the limit that answers later does not end the write after it, so no third write starts beside that one", async () => {
  const io = traceIo();
  const trace = made(io);
  let releaseFirst;
  io.hold = new Promise((resolve) => (releaseFirst = resolve));
  trace.anomaly("read-timeout", { path: "/a" });
  await new Promise((resolve) => setImmediate(resolve));
  let releaseSecond;
  io.hold = new Promise((resolve) => (releaseSecond = resolve));
  io.clock = TRACE_LIMIT_MS;
  const second = trace.anomaly("idle", { loop: "beat" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(io.writes, 2);
  io.hold = null;
  releaseFirst();
  await new Promise((resolve) => setImmediate(resolve));
  io.clock = TRACE_LIMIT_MS + 1;
  trace.note("beat");
  trace.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(io.writes, 2);
  releaseSecond();
  await second;
  await trace.flush();
  assert.equal(events(io).at(-1).at, TRACE_LIMIT_MS + 1);
});
