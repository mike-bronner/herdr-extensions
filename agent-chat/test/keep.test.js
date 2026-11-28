import { test } from "node:test";
import assert from "node:assert/strict";
import { fleeting, keepFiles, lostNote, refreshKept } from "../mods/agent-chat/keep.js";
import { MAX_BYTES, TIMEOUT_MS } from "../mods/agent-chat/preview.js";

const ROOT = "/app/mods/agent-chat-images";
const NAME = "Screenshot 2026-11-28 at 11.46.24 AM.png";
const SHOT = `/var/folders/gc/3yjgypx91c74qmy3tmxt4kmc0000gq/T/TemporaryItems/NSIRD_screencaptureui_vzbQjs/${NAME}`;
const BYTES = new Uint8Array([1, 2, 3]);
const REFUSED = { code: 1, stdout: "", stderr: "Operation not permitted" };
const named = (hash) => `${ROOT}/${hash}-${NAME}`;

function fakeIo({ read, stat = REFUSED, cp = { code: 0 }, existing = [], sleep } = {}) {
  const files = new Map(existing.map((path) => [path, new Uint8Array(0)]));
  const calls = [];
  return {
    root: ROOT,
    calls,
    files,
    read: async (path) => {
      calls.push(["read", path]);
      if (read instanceof Error) throw read;
      return typeof read === "function" ? read() : read ?? BYTES;
    },
    write: async (path, bytes) => { calls.push(["write", path]); files.set(path, bytes); },
    exists: async (path) => files.has(path),
    mkdir: async (path) => { calls.push(["mkdir", path]); },
    exec: async (command, args) => {
      calls.push([command, ...args]);
      if (command === "stat") return stat;
      if (command === "cp" && cp.code === 0) files.set(args[1], BYTES);
      return { stdout: "", stderr: "", code: 0, ...(command === "cp" ? cp : {}) };
    },
    hash: (value) => (typeof value === "string" ? `s${value.length}` : `b${value.length}`),
    sleep: sleep ?? (() => new Promise(() => {})),
  };
}

const ran = (io, name) => io.calls.some(([command]) => command === name);

test("fleeting names only a file in the macOS temporary root's TemporaryItems folder", () => {
  assert.equal(fleeting(SHOT), true);
  assert.equal(fleeting(`/private${SHOT}`), true);
  assert.equal(fleeting("/Users/me/Desktop/Screenshot 1.png"), false);
  assert.equal(fleeting("/Users/me/TemporaryItems/a.png"), false);
  assert.equal(fleeting("/Users/me/var/folders/a/b/T/TemporaryItems/a.png"), false);
  assert.equal(fleeting("/var/folders/a/b/c/T/TemporaryItems/a.png"), false);
  assert.equal(fleeting("/var/folders/a/b/T/TemporaryItemsX/a.png"), false);
  assert.equal(fleeting("var/folders/a/b/T/TemporaryItems/a.png"), false);
  assert.equal(fleeting(null), false);
});

test("an ordinary drop keeps its paths as they are and reads nothing", async () => {
  const io = fakeIo();
  const out = await keepFiles(["/Users/me/a.png", "/Users/me/My Notes/b.md"], io);
  assert.deepEqual(out, { paths: ["/Users/me/a.png", "/Users/me/My Notes/b.md"], lost: [] });
  assert.deepEqual(io.calls, []);
});

test("a readable screenshot is sized first, copied in-process under the image folder, keeps its name and takes the original's place", async () => {
  const io = fakeIo({ stat: { code: 0, stdout: "Regular File|3\n" } });
  const out = await keepFiles(["/Users/me/a.txt", SHOT, "/Users/me/b.txt"], io);
  assert.deepEqual(out, { paths: ["/Users/me/a.txt", named("b3"), "/Users/me/b.txt"], lost: [] });
  assert.equal(io.files.get(named("b3")), BYTES);
  assert.deepEqual(io.calls, [["stat", "-L", "-f", "%HT|%z", SHOT], ["mkdir", ROOT], ["read", SHOT], ["write", named("b3")]]);
});

test("when the child process cannot size the file, the in-process read still copies it within the limit", async () => {
  const io = fakeIo();
  assert.deepEqual((await keepFiles([SHOT], io)).paths, [named("b3")]);
  assert.ok(!ran(io, "cp"));
});

test("the same screenshot dropped again reuses its copy and refreshes its age", async () => {
  const io = fakeIo({ existing: [named("b3")] });
  assert.deepEqual((await keepFiles([SHOT], io)).paths, [named("b3")]);
  assert.ok(!ran(io, "write"));
  assert.deepEqual(io.calls.at(-1), ["touch", "-c", named("b3")], "-c, so a copy deleted meanwhile is not made again as an empty file");
});

test("a file the stat reports over the limit, empty or not regular is never read or copied", async () => {
  for (const stdout of [`Regular File|${MAX_BYTES + 1}`, "Regular File|0", "Directory|96"]) {
    const io = fakeIo({ stat: { code: 0, stdout } });
    assert.deepEqual(await keepFiles([SHOT], io), { paths: [], lost: [NAME] }, stdout);
    assert.ok(!ran(io, "read") && !ran(io, "cp") && !ran(io, "write"), `${stdout}: nothing is read or copied`);
  }
  const atLimit = fakeIo({ stat: { code: 0, stdout: `Regular File|${MAX_BYTES}` } });
  assert.equal((await keepFiles([SHOT], atLimit)).paths.length, 1, "a file of exactly the limit is kept");
});

test("an in-process read that turns out empty or oversized is not copied", async () => {
  for (const read of [new Uint8Array(0), { length: MAX_BYTES + 1 }]) {
    const io = fakeIo({ read });
    assert.deepEqual(await keepFiles([SHOT], io), { paths: [], lost: [NAME] });
    assert.ok(!ran(io, "write") && !ran(io, "cp"));
  }
});

test("when the in-process read is refused, a child process copies the regular file the stat sized", async () => {
  const io = fakeIo({ read: new Error("outside home"), stat: { code: 0, stdout: "Regular File|1234\n" } });
  const copy = named(`s${`${SHOT}|1234`.length}`);
  assert.deepEqual(await keepFiles([SHOT], io), { paths: [copy], lost: [] });
  assert.deepEqual(io.calls.at(-1), ["cp", SHOT, copy]);
});

test("a read that never settles falls back to the child process after the timeout", async () => {
  const waits = [];
  const sleep = (ms) => { waits.push(ms); return waits.length === 2 ? Promise.resolve() : new Promise(() => {}); };
  const io = fakeIo({ read: () => new Promise(() => {}), stat: { code: 0, stdout: "Regular File|10\n" }, sleep });
  const out = await keepFiles([SHOT], io);
  assert.equal(waits[1], TIMEOUT_MS);
  assert.deepEqual(out.paths, [named(`s${`${SHOT}|10`.length}`)], "the child process copied it after the read timed out");
});

test("nothing is attached when both routes are refused or the copy fails", async () => {
  for (const [why, stat, cp] of [
    ["stat refused", REFUSED, undefined],
    ["cp refused", { code: 0, stdout: "Regular File|10" }, { code: 1 }],
  ]) {
    const io = fakeIo({ read: new Error("refused"), stat, cp });
    assert.deepEqual(await keepFiles([SHOT], io), { paths: [], lost: [NAME] }, why);
  }
  const io = fakeIo();
  io.write = async () => { throw new Error("disk full"); };
  assert.deepEqual(await keepFiles([SHOT], io), { paths: [], lost: [NAME] }, "a failed write");
});

test("refreshKept touches only the panel's own copies", async () => {
  const io = fakeIo();
  const copy = `${ROOT}/0123456789abcdef-${NAME}`;
  await refreshKept([copy, "/Users/me/a.png", `${ROOT}/0123456789abcdef0123456789abcdef.png`, `${ROOT}/sub/0123456789abcdef-a.png`], io);
  assert.deepEqual(io.calls, [["touch", "-c", copy]]);
});

test("the lost note names each file, says why and how to attach it, and is empty with nothing lost", () => {
  const note = lostNote(["a.png", "b.png"]);
  assert.match(note, /^Not added: a\.png, b\.png could not be read, because macOS keeps a screenshot thumbnail's file in a private temporary folder/);
  assert.match(note, /Let the thumbnail save to the Desktop first, then drop the saved file\.$/);
  assert.equal(lostNote([]), null);
});
