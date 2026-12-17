import { test } from "node:test";
import assert from "node:assert/strict";

const SOURCE = new URL("../mods/agent-chat/source.js", import.meta.url);
const build = (name) => import(`${SOURCE.href}?build=${name}`);
const ROOT = "/home/me/.config/herdr-app/agent-chat";
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const DIR = `${ROOT}/hosts/${ID}`;
const PUSH = { port: 4100, token: "f".repeat(64) };

const settle = async () => {
  for (let at = 0; at < 30; at += 1) await new Promise((resolve) => setImmediate(resolve));
};

function hostFiles(protocol, segmentName) {
  const text = `${JSON.stringify({ seq: 1, at: 1, kind: "notice", level: "info", source: "host", text: "one" })}\n`;
  const state = { protocol, version: "1.18.0", id: ID, run: 1, beat_at: 0, session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: Buffer.byteLength(text) }], requests: [], queue: { paused: false, items: [] }, push: PUSH, ended: null };
  return new Map([[`${DIR}/state.json`, JSON.stringify(state)], [`${DIR}/log/${segmentName(1)}`, text]]);
}

function sockets({ held = false } = {}) {
  const made = [];
  const opening = [];
  const open = (url) => {
    const socket = { url, sent: [], waiters: [], closed: false };
    socket.write = async (text) => {
      if (socket.closed) throw new Error("closed");
      socket.sent.push(JSON.parse(text));
    };
    socket.read = () => (socket.closed ? Promise.reject(new Error("closed")) : new Promise((resolve, reject) => socket.waiters.push({ resolve, reject })));
    socket.frame = (frame) => socket.waiters.shift().resolve(JSON.stringify({ run: 1, ...frame }));
    socket.close = async () => {
      socket.closed = true;
      for (const waiter of socket.waiters.splice(0)) waiter.reject(new Error("closed"));
    };
    made.push(socket);
    return socket;
  };
  const connect = (url) => {
    if (!held) return Promise.resolve(open(url));
    return new Promise((resolve) => opening.push(() => resolve(open(url))));
  };
  return { made, opening, connect };
}

async function chat(module, net) {
  const files = hostFiles(module.HOST_PROTOCOL, module.segmentName);
  const io = {
    reads: [],
    clock: 0,
    read: async (path) => {
      io.reads.push(path);
      return files.get(path) ?? null;
    },
    watch: () => {
      const promise = new Promise(() => {});
      promise.cancel = () => {};
      return promise;
    },
    sleep: () => new Promise(() => {}),
    now: () => io.clock,
    connect: net.connect,
  };
  const source = module.createSource({ id: ID, root: ROOT, io });
  source.start();
  await settle();
  return { io, source };
}

async function welcomed(socket, module) {
  socket.frame({ t: "welcome", n: 1, protocol: module.HOST_PROTOCOL });
  await settle();
}

test("a newer mod build that opens its push link closes the links older builds left open, keeps its own build's links, and the older builds open no new link", async () => {
  const oldest = await build("oldest");
  const oldestNet = sockets();
  const first = await chat(oldest, oldestNet);
  assert.equal(oldestNet.made.length, 1);
  const older = await build("older");
  const olderNet = sockets();
  const second = await chat(older, olderNet);
  const twin = await chat(older, olderNet);
  assert.equal(oldestNet.made.length, 1);
  assert.equal(olderNet.made.length, 2);
  assert.ok(oldestNet.made[0].closed, "the build after it already closed the oldest build's link");
  assert.ok(olderNet.made.every((socket) => !socket.closed), "links of one build leave each other open");
  for (const socket of olderNet.made) await welcomed(socket, older);
  const reads = [second.io.reads.length, twin.io.reads.length];
  const newer = await build("newer");
  const newerNet = sockets();
  await chat(newer, newerNet);
  assert.equal(newerNet.made.length, 1);
  assert.ok(olderNet.made.every((socket) => socket.closed));
  assert.equal(newerNet.made[0].closed, false);
  assert.deepEqual(newerNet.made[0].sent, [{ t: "hello", token: PUSH.token }]);
  assert.deepEqual([second.io.reads.length, twin.io.reads.length], reads, "a closed older link reads no file for it");
  for (const { io, source } of [first, second, twin]) {
    io.clock += 60000;
    await source.tick();
  }
  await settle();
  assert.equal(oldestNet.made.length, 1);
  assert.equal(olderNet.made.length, 2);
});

test("an older build's link that is still opening when a newer build connects is closed once it opens, and says no hello", async () => {
  const slow = await build("slow");
  const slowNet = sockets({ held: true });
  await chat(slow, slowNet);
  assert.equal(slowNet.opening.length, 1);
  const fast = await build("fast");
  const fastNet = sockets();
  await chat(fast, fastNet);
  slowNet.opening[0]();
  await settle();
  assert.equal(slowNet.made[0].closed, true);
  assert.deepEqual(slowNet.made[0].sent, []);
  assert.equal(fastNet.made[0].closed, false);
});

test("a build that loads but opens no link, such as a broken save, leaves the running build's link open and lets it open a new one", async () => {
  const running = await build("running");
  const runningNet = sockets();
  const { io, source } = await chat(running, runningNet);
  await welcomed(runningNet.made[0], running);
  await build("broken");
  await settle();
  assert.equal(runningNet.made[0].closed, false);
  await runningNet.made[0].close();
  await settle();
  io.clock += 60000;
  await source.tick();
  await settle();
  assert.equal(runningNet.made.length, 2);
  assert.deepEqual(runningNet.made[1].sent, [{ t: "hello", token: PUSH.token }]);
});
