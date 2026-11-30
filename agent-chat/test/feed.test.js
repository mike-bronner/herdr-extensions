import { test } from "node:test";
import assert from "node:assert/strict";
import { CHUNK, EXISTS_MS, FILE_MS, FILE_TRIES, createFeed, fileChips, withPictures } from "../mods/agent-chat/feed.js";
import { pieces } from "../mods/agent-chat/panel.js";
import { createReader } from "../mods/agent-chat/transcript.js";
import { MAIN, AGENTS, jsonl, user, assistant } from "./fixtures/session.js";

const PATH = "/home/me/.claude/projects/-work-demo/sess-1.jsonl";
const SUB = "/home/me/.claude/projects/-work-demo/sess-1/subagents";

function disk(start = {}) {
  const files = new Map(Object.entries(start));
  const calls = [];
  const io = {
    pauses: 0,
    read: async (path) => {
      calls.push(["read", path]);
      if (!files.has(path)) throw new Error("ENOENT");
      return files.get(path);
    },
    tail: async (path, bytes) => {
      calls.push(["tail", path, bytes]);
      if (!files.has(path)) return null;
      return Buffer.from(files.get(path), "utf8").subarray(bytes).toString("utf8");
    },
    list: async (dir) => {
      calls.push(["list", dir]);
      const names = [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1));
      if (!names.length) throw new Error("ENOENT");
      return names;
    },
    pause: async () => { io.pauses += 1; },
  };
  return { files, calls, io, append: (path, text) => files.set(path, (files.get(path) ?? "") + text) };
}

const flat = (feed) => feed.turns().flatMap((turn) => turn.items);
const texts = (feed) => flat(feed).filter((item) => item.display === "expanded").map((item) => item.detail);

function whole() {
  const start = { [PATH]: jsonl(MAIN) };
  for (const [id, entries] of Object.entries(AGENTS)) start[`${SUB}/agent-${id}.jsonl`] = jsonl(entries);
  return start;
}

test("a first sync reads the transcript and every sub-agent file into the same turns as the reader alone", async () => {
  const d = disk(whole());
  const feed = createFeed(PATH);
  assert.equal(feed.ready, false);
  await feed.sync(null, d.io);
  const direct = createReader();
  direct.push(jsonl(MAIN), "main");
  for (const entries of Object.values(AGENTS)) direct.push(jsonl(entries), "agent");
  assert.deepEqual(feed.turns(), direct.turns());
  assert.equal(feed.ready, true);
  assert.equal(feed.version, 1 + Object.keys(AGENTS).length);
  assert.ok(flat(feed).find((item) => item.id === "ag-1").transcript.length > 0);
});

test("new lines arrive through a tail from the byte after the last whole line read", async () => {
  const d = disk({ [PATH]: jsonl([user("u1", "Héllo 😀", { origin: { kind: "human" } })]) });
  const feed = createFeed(PATH);
  await feed.sync([PATH], d.io);
  const size = Buffer.byteLength(d.files.get(PATH), "utf8");
  d.append(PATH, jsonl([assistant("a1", [{ type: "text", text: "Réponse ✓" }])]));
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.filter(([kind]) => kind === "tail"), [["tail", PATH, size]]);
  assert.deepEqual(texts(feed), ["Héllo 😀", "Réponse ✓"]);
});

test("a line still being written waits until its newline arrives", async () => {
  const line = JSON.stringify(user("u1", "Wait for me", { origin: { kind: "human" } }));
  const d = disk({ [PATH]: line.slice(0, 20) });
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.deepEqual([feed.ready, feed.turns(), feed.version], [true, [], 0]);
  d.files.set(PATH, `${line}\n`);
  await feed.sync(null, d.io);
  assert.deepEqual(texts(feed), ["Wait for me"]);
  assert.deepEqual(d.calls.filter(([kind]) => kind !== "list").map(([kind]) => kind), ["read", "read"]);
});

test("a cut inside a multi-byte character never splits it, because only whole lines are taken", async () => {
  const line = `${JSON.stringify(user("u1", "naïve 😀 café", { origin: { kind: "human" } }))}\n`;
  const d = disk({ [PATH]: line });
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const next = `${JSON.stringify(user("u2", "😀😀 two", { origin: { kind: "human" } }))}\n`;
  const bytes = Buffer.from(next, "utf8");
  const emoji = bytes.indexOf(Buffer.from("😀", "utf8"));
  d.files.set(PATH, line + bytes.subarray(0, emoji + 2).toString("utf8"));
  await feed.sync([PATH], d.io);
  d.files.set(PATH, line + next);
  await feed.sync([PATH], d.io);
  assert.deepEqual(texts(feed), ["naïve 😀 café", "😀😀 two"]);
});

test("a missing transcript is not ready and reads again on the next sync", async () => {
  const d = disk();
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.deepEqual([feed.ready, feed.version], [false, 0]);
  d.files.set(PATH, jsonl([user("u1", "Now here", { origin: { kind: "human" } })]));
  await feed.sync([PATH], d.io);
  assert.deepEqual([feed.ready, texts(feed)], [true, ["Now here"]]);
});

test("a failed tail keeps the place and the next one goes on from there", async () => {
  const d = disk({ [PATH]: jsonl([user("u1", "One", { origin: { kind: "human" } })]) });
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  d.append(PATH, jsonl([user("u2", "Two", { origin: { kind: "human" } })]));
  const tail = d.io.tail;
  d.io.tail = async () => { throw new Error("tail failed"); };
  await feed.sync([PATH], d.io);
  assert.deepEqual(texts(feed), ["One"]);
  d.io.tail = async () => null;
  await feed.sync([PATH], d.io);
  d.io.tail = tail;
  await feed.sync([PATH], d.io);
  assert.deepEqual(texts(feed), ["One", "Two"]);
});

test("a change to another session's file reads nothing", async () => {
  const d = disk(whole());
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  d.calls.length = 0;
  await feed.sync(["/home/me/.claude/projects/-work-demo/other.jsonl"], d.io);
  assert.deepEqual(d.calls, []);
});

test("a change to the transcript alone reads only the transcript", async () => {
  const d = disk(whole());
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["tail", PATH]]);
});

test("a new sub-agent file is read in full when its folder changes, an old one only from its place, and a new meta file once", async () => {
  const d = disk({ [PATH]: jsonl(MAIN) });
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const [id, entries] = Object.entries(AGENTS)[0];
  const file = `${SUB}/agent-${id}.jsonl`;
  d.files.set(file, jsonl(entries.slice(0, 1)));
  await feed.sync([file], d.io);
  d.calls.length = 0;
  d.append(file, jsonl(entries.slice(1)));
  d.files.set(`${SUB}/agent-new.meta.json`, "{}");
  await feed.sync([file], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["list", SUB], ["read", `${SUB}/agent-new.meta.json`], ["tail", file]]);
  d.calls.length = 0;
  d.append(file, "\n");
  await feed.sync([file], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["list", SUB], ["tail", file]]);
  const agent = flat(feed).find((item) => item.agentId === id);
  assert.equal(agent.transcript.length, createReaderCount(entries));
});

function createReaderCount(entries) {
  const reader = createReader();
  reader.push(jsonl(MAIN));
  reader.push(jsonl(entries));
  return reader.turns().flatMap((turn) => turn.items).find((item) => item.agentId === entries[0].agentId).transcript.length;
}

test("a large file is fed in chunks with a pause between them", async () => {
  const many = Array.from({ length: 400 }, (_, i) => user(`u${i}`, `Prompt ${i} ${"x".repeat(1000)}`, { origin: { kind: "human" } }));
  const text = jsonl(many);
  assert.ok(text.length > CHUNK);
  const d = disk({ [PATH]: text });
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.ok(d.io.pauses >= Math.floor(text.length / CHUNK));
  assert.equal(feed.turns().length, 400);
  assert.equal(feed.version, 1);
});

test("syncs started together run one after another and never read a line twice", async () => {
  const d = disk({ [PATH]: jsonl([user("u1", "One", { origin: { kind: "human" } })]) });
  const feed = createFeed(PATH);
  const first = feed.sync(null, d.io);
  d.append(PATH, jsonl([user("u2", "Two", { origin: { kind: "human" } })]));
  const second = feed.sync([PATH], d.io);
  const third = feed.sync([PATH], d.io);
  await Promise.all([first, second, third]);
  assert.deepEqual(texts(feed), ["One", "Two"]);
});

test("a sub-agent listing that fails or holds odd names reads only real sub-agent and meta files", async () => {
  const d = disk({ [PATH]: jsonl(MAIN) });
  const feed = createFeed(PATH);
  d.io.list = async () => ["agent-a.jsonl", "nested/x.jsonl", 7, "agent-a.meta.json"];
  d.files.set(`${SUB}/agent-a.jsonl`, jsonl(AGENTS[Object.keys(AGENTS)[0]]));
  await feed.sync(null, d.io);
  assert.deepEqual(d.calls.filter(([kind]) => kind === "read").map(([, path]) => path), [PATH, `${SUB}/agent-a.meta.json`, `${SUB}/agent-a.jsonl`]);
  d.io.list = async () => "not a list";
  await feed.sync(null, d.io);
  d.io.list = async () => { throw new Error("gone"); };
  await feed.sync(null, d.io);
  assert.equal(feed.ready, true);
});

test("a meta file is read again only when its path is reported, ends its running agent, and a half-written one is tried again", async () => {
  const d = disk({ [PATH]: jsonl(MAIN.slice(0, 19)) });
  const meta = `${SUB}/agent-a2.meta.json`;
  d.files.set(`${SUB}/agent-a2.jsonl`, "\n");
  d.files.set(meta, "{\"toolUseId\":\"ag-2\"");
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const agent = () => flat(feed).find((item) => item.id === "ag-2");
  assert.equal(agent().status, "running");
  const a2 = () => feed.agents().find((a) => a.agentId === "a2");
  assert.equal(a2().type, "checker");
  d.files.set(meta, JSON.stringify({ toolUseId: "ag-2", agentType: "x:checker" }));
  d.calls.length = 0;
  await feed.sync([`${SUB}/agent-a2.jsonl`], d.io);
  assert.deepEqual(d.calls.filter(([kind]) => kind === "read").map(([, path]) => path), [meta]);
  assert.deepEqual([a2().type, a2().status], ["x:checker", "running"]);
  const version = feed.version;
  d.calls.length = 0;
  await feed.sync([`${SUB}/agent-a2.jsonl`], d.io);
  assert.deepEqual(d.calls.filter(([kind]) => kind === "read"), []);
  await feed.sync([meta], d.io);
  assert.equal(feed.version, version);
  d.files.set(meta, JSON.stringify({ toolUseId: "ag-2", agentType: "x:checker", finished: true }));
  await feed.sync([meta], d.io);
  assert.equal(feed.version, version + 1);
  assert.equal(agent().status, "done");
  assert.equal(a2().status, "done");
});

test("a broad change reads every known meta file again, and bumps the version only when one changed", async () => {
  const d = disk({ [PATH]: jsonl(MAIN.slice(0, 19)) });
  const meta = `${SUB}/agent-a2.meta.json`;
  d.files.set(`${SUB}/agent-a2.jsonl`, "\n");
  d.files.set(meta, JSON.stringify({ toolUseId: "ag-2" }));
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const agent = () => flat(feed).find((item) => item.id === "ag-2");
  for (const changed of [[SUB], null]) {
    d.files.set(meta, JSON.stringify({ toolUseId: "ag-2", agentType: `x:${changed ? "sub" : "all"}` }));
    const version = feed.version;
    d.calls.length = 0;
    await feed.sync(changed, d.io);
    assert.equal(d.calls.filter(([kind, path]) => kind === "read" && path === meta).length, 1);
    assert.equal(feed.version, version + 1);
    assert.equal(feed.agents().find((a) => a.agentId === "a2").type, `x:${changed ? "sub" : "all"}`);
    await feed.sync(changed, d.io);
    assert.equal(feed.version, version + 1);
  }
  assert.equal(agent().status, "running");
});

test("a transcript read checks an answered question's trailing paths once, and keeps only the files that exist as attachments", async () => {
  const q = { question: "Which shot?", header: "Shot", multiSelect: false, options: [{ label: "Old", description: "" }] };
  const answer = "compare /Users/me/old.png /Users/me/shot.png";
  const d = disk({ [PATH]: jsonl([
    user("u1", "Ask me", { origin: { kind: "human" } }),
    assistant("a-q", [{ type: "tool_use", id: "q-f", name: "AskUserQuestion", input: { questions: [q] } }]),
    user("r-q", [{ type: "tool_result", tool_use_id: "q-f", content: "answered" }], { toolUseResult: { questions: [q], answers: { "Which shot?": answer } } }),
  ]) });
  const asked = [];
  d.io.exists = async (path) => {
    asked.push(path);
    if (path === "/Users/me/old.png") throw new Error("EACCES");
    return path === "/Users/me/shot.png";
  };
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  d.append(PATH, jsonl([user("u2", "Next", { origin: { kind: "human" } })]));
  await feed.sync([PATH], d.io);
  assert.deepEqual(asked, ["/Users/me/old.png", "/Users/me/shot.png"]);
  assert.deepEqual(flat(feed).find((item) => item.id === "q-f").attached, ["/Users/me/shot.png"]);
});

function askedDisk(answer) {
  const q = { question: "Which shot?", header: "Shot", multiSelect: false, options: [{ label: "Old", description: "" }] };
  return disk({ [PATH]: jsonl([
    user("u1", "Ask me", { origin: { kind: "human" } }),
    assistant("a-q", [{ type: "tool_use", id: "q-f", name: "AskUserQuestion", input: { questions: [q] } }]),
    user("r-q", [{ type: "tool_result", tool_use_id: "q-f", content: "answered" }], { toolUseResult: { questions: [q], answers: { "Which shot?": answer } } }),
  ]) });
}

test("the feed version goes up once a question's attachments are found, so a view that drew during the check draws again", async () => {
  const d = askedDisk("look at /Users/me/shot.png");
  let seen = null;
  const feed = createFeed(PATH);
  d.io.exists = async () => {
    seen = feed.version;
    return true;
  };
  await feed.sync(null, d.io);
  assert.equal(seen, 1);
  assert.equal(feed.version, 2);
  assert.deepEqual(flat(feed).find((item) => item.id === "q-f").attached, ["/Users/me/shot.png"]);
  const none = askedDisk("look at /Users/me/gone.png");
  none.io.exists = async () => false;
  const plain = createFeed(PATH);
  await plain.sync(null, none.io);
  assert.equal(plain.version, 1);
});

test("an exists check that never answers counts as no file after the time limit, and later reads go on", async () => {
  const d = askedDisk("look at /Users/me/shot.png");
  const waits = [];
  d.io.exists = () => new Promise(() => {});
  d.io.sleep = (ms) => (ms === FILE_MS ? new Promise(() => {}) : (waits.push(ms), Promise.resolve()));
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.deepEqual(waits, [EXISTS_MS]);
  assert.equal(flat(feed).find((item) => item.id === "q-f").attached, undefined);
  d.append(PATH, jsonl([user("u2", "Next", { origin: { kind: "human" } })]));
  await feed.sync([PATH], d.io);
  assert.ok(flat(feed).some((item) => item.id === "u2:0" || item.detail === "Next"));
});

const SHOT = "/Users/me/Downloads/Screenshot 2026-11-28 at 5.29.48 PM.png";
const SENT = `The panel header should not be showing the agent details. "${SHOT}" /Users/me/notes.pdf /Users/me/50%.png`;

function sentFeed(text, log, existing) {
  const d = disk({ [PATH]: jsonl([user("s1", text, { origin: { kind: "human" }, promptSource: "typed" })]) });
  const asked = [];
  d.io.exists = async (path) => {
    asked.push(path);
    return existing.includes(path);
  };
  const feed = createFeed(PATH, () => createReader({ sent: (said) => log.has(said), attached: (said) => log.get(said) }));
  return { d, asked, feed, prompt: () => flat(feed).find((item) => item.id === "s1:0") };
}

const FILES = [SHOT, "/Users/me/notes.pdf", "/Users/me/50%.png"];

test("a prompt sent from the box shows its attached images as image lines and its other attached files as chips, in place of their paths", async () => {
  const { d, asked, feed, prompt } = sentFeed(SENT, new Map([[SENT, FILES]]), FILES);
  await feed.sync(null, d.io);
  assert.deepEqual(asked, FILES);
  assert.equal(feed.version, 2);
  assert.deepEqual(prompt().attached, FILES);
  assert.equal(prompt().detail, `The panel header should not be showing the agent details.\n\n![](<${SHOT}>)\n![](</Users/me/50%25.png>)`);
  assert.deepEqual(fileChips(prompt()), ["/Users/me/notes.pdf"]);
  assert.deepEqual(pieces(prompt().detail, "/Users/me", "/w").filter((part) => part.path).map((part) => part.path), [SHOT, "/Users/me/50%.png"]);
  assert.ok(prompt().summary.startsWith("The panel header should not be showing the agent details. \"/Users/me/Downloads/Screenshot"), prompt().summary);
  d.append(PATH, jsonl([user("s2", "Next", { origin: { kind: "human" } })]));
  await feed.sync([PATH], d.io);
  assert.equal(asked.length, 3);
});

test("only paths the box recorded as attachments are checked: a path typed at the end of the text stays text, and so does one with a control character", async () => {
  const bad = "/Users/me/bad\u0007.png";
  const text = `Look at /Users/me/typed.png ${bad} /Users/me/notes.pdf`;
  const { d, asked, feed, prompt } = sentFeed(text, new Map([[text, [bad, "/Users/me/notes.pdf"]]]), ["/Users/me/typed.png", bad, "/Users/me/notes.pdf"]);
  await feed.sync(null, d.io);
  assert.deepEqual(asked, ["/Users/me/notes.pdf"]);
  assert.equal(prompt().detail, `Look at /Users/me/typed.png ${bad}`);
  assert.deepEqual(fileChips(prompt()), ["/Users/me/notes.pdf"]);
});

test("a sent prompt whose attached image is gone keeps its path as text, and a prompt with no recorded attachments is not checked", async () => {
  const gone = sentFeed(SENT, new Map([[SENT, FILES]]), []);
  await gone.feed.sync(null, gone.d.io);
  assert.deepEqual([gone.prompt().detail, gone.prompt().attached, gone.feed.version], [SENT, undefined, 1]);
  const typedHere = sentFeed(SENT, new Map(), FILES);
  await typedHere.feed.sync(null, typedHere.d.io);
  assert.deepEqual([typedHere.asked, typedHere.prompt().detail, typedHere.prompt().paths], [[], SENT, undefined]);
  const plain = sentFeed(SENT, new Map([[SENT, []]]), FILES);
  await plain.feed.sync(null, plain.d.io);
  assert.deepEqual([plain.asked, plain.prompt().detail, plain.prompt().paths], [[], SENT, undefined]);
  const thrown = createReader({ sent: () => true, attached: () => { throw new Error("no log"); } });
  thrown.push(jsonl([user("s1", SENT, { origin: { kind: "human" } })]));
  assert.equal(thrown.turns()[0].prompt.paths, undefined);
});

test("a sent prompt whose exists check never answers waits the time limit once for each path and keeps its paths as text", async () => {
  const { d, feed, prompt } = sentFeed(SENT, new Map([[SENT, FILES]]), []);
  const waits = [];
  d.io.exists = () => new Promise(() => {});
  d.io.sleep = (ms) => (ms === FILE_MS ? new Promise(() => {}) : (waits.push(ms), Promise.resolve()));
  await feed.sync(null, d.io);
  assert.deepEqual(waits, [EXISTS_MS, EXISTS_MS, EXISTS_MS]);
  assert.deepEqual([prompt().detail, prompt().attached, feed.version], [SENT, undefined, 1]);
  d.append(PATH, jsonl([user("s2", "Next", { origin: { kind: "human" } })]));
  await feed.sync([PATH], d.io);
  assert.equal(waits.length, 3);
});

test("an attached picture whose path an image line cannot hold becomes a file chip, and a path that is not attached stays as text", () => {
  assert.equal(withPictures("see /Users/me/a>b.png", ["/Users/me/a>b.png"]), "see");
  assert.deepEqual(fileChips({ kind: "prompt", attached: ["/Users/me/a>b.png", "/Users/me/ok.png"] }), ["/Users/me/a>b.png"]);
  assert.equal(withPictures("/Users/me/only.png", ["/Users/me/only.png"]), "![](</Users/me/only.png>)");
  assert.equal(withPictures("see /Users/me/gone.pdf /Users/me/here.pdf", ["/Users/me/here.pdf"]), "see /Users/me/gone.pdf");
  assert.equal(withPictures("see /Users/me/gone.pdf", ["/Users/me/other.pdf"]), "see /Users/me/gone.pdf");
  assert.deepEqual([fileChips({ kind: "question", attached: ["/Users/me/x.pdf"] }), fileChips({ kind: "prompt" })], [[], []]);
});

function hanging(start) {
  const d = disk(start);
  const hang = new Set();
  const waits = [];
  for (const kind of ["read", "tail", "list"]) {
    const call = d.io[kind];
    d.io[kind] = (path, ...rest) => (hang.has(kind) || hang.has(path) ? (hang.delete(kind), hang.delete(path), new Promise(() => {})) : call(path, ...rest));
  }
  d.io.sleep = (ms) => {
    waits.push(ms);
    return new Promise((done) => setTimeout(done, 0));
  };
  return { ...d, hang, waits };
}

test("a transcript, listing, tail or meta read that never answers is given up after the time limit, and a sync after the last try reads on from the same place", async () => {
  const [id, entries] = Object.entries(AGENTS)[0];
  const file = `${SUB}/agent-${id}.jsonl`;
  const meta = `${SUB}/agent-lone.meta.json`;
  const d = hanging({ [PATH]: jsonl(MAIN), [`${SUB}/agent-other.jsonl`]: "" });
  const feed = createFeed(PATH);
  const tries = async (changed) => {
    for (let at = 0; at < FILE_TRIES; at += 1) await feed.sync(changed, d.io);
  };
  d.hang.add(PATH);
  await tries(null);
  assert.deepEqual([feed.ready, feed.turns().length, d.waits.includes(FILE_MS), d.calls.some(([kind]) => kind === "list")], [false, 0, true, true]);
  await feed.sync(null, d.io);
  assert.equal(feed.ready, true);
  d.files.set(file, jsonl(entries));
  d.hang.add("list");
  await tries([file]);
  assert.equal(flat(feed).find((item) => item.agentId === id).transcript.length, 0);
  await feed.sync([file], d.io);
  const steps = flat(feed).find((item) => item.agentId === id).transcript.length;
  assert.ok(steps > 0);
  d.append(PATH, jsonl([user("u-late", "Later", { origin: { kind: "human" } })]));
  d.hang.add("tail");
  await tries([PATH]);
  assert.equal(texts(feed).includes("Later"), false);
  await feed.sync([PATH], d.io);
  assert.equal(texts(feed).filter((text) => text === "Later").length, 1);
  d.files.set(meta, JSON.stringify({ agentType: "x:lone", finished: true }));
  d.hang.add(meta);
  await tries([meta]);
  assert.equal(feed.agents().some((agent) => agent.agentId === "lone"), false);
  await feed.sync([meta], d.io);
  assert.equal(feed.agents().find((agent) => agent.agentId === "lone").status, "done");
  assert.equal(flat(feed).find((item) => item.agentId === id).transcript.length, steps);
  assert.ok(d.waits.every((ms) => ms === FILE_MS));
});

test("syncs while a read or tail is still out wait on that same call, and start a new one only after its last try", async () => {
  const d = hanging({ [PATH]: jsonl([user("u1", "First", { origin: { kind: "human" } })]) });
  const feed = createFeed(PATH);
  let answer;
  let starts = 0;
  const read = d.io.read;
  d.io.read = (path) => {
    starts += 1;
    return path === PATH && !answer ? new Promise((done) => { answer = () => done(read(path)); }) : read(path);
  };
  for (let at = 0; at < FILE_TRIES - 1; at += 1) await feed.sync([PATH], d.io);
  assert.deepEqual([starts, feed.ready], [1, false]);
  answer();
  await feed.sync([PATH], d.io);
  assert.deepEqual([feed.ready, texts(feed)], [true, ["First"]]);
  d.append(PATH, jsonl([user("u2", "Second", { origin: { kind: "human" } })]));
  d.hang.add("tail");
  for (let at = 0; at < FILE_TRIES; at += 1) await feed.sync([PATH], d.io);
  assert.deepEqual([d.calls.filter(([kind]) => kind === "tail").length, texts(feed)], [0, ["First"]]);
  await feed.sync([PATH], d.io);
  assert.deepEqual([d.calls.filter(([kind]) => kind === "tail").length, texts(feed)], [1, ["First", "Second"]]);
});

const side = (agentId, count) => jsonl(Array.from({ length: count }, (_, at) => user(`${agentId}-${at}`, `Step ${at} of ${agentId}`, { isSidechain: true, agentId })));

function crewDisk() {
  const start = { [PATH]: jsonl(MAIN.slice(0, 3)) };
  for (const id of ["a", "b", "c"]) {
    start[`${SUB}/agent-${id}.jsonl`] = side(id, 3);
    start[`${SUB}/agent-${id}.meta.json`] = JSON.stringify({ agentType: `x:${id}`, finished: true });
  }
  return disk(start);
}

function throwing(bad, times = 1) {
  const pushed = [];
  let left = times;
  const make = () => {
    const reader = createReader();
    return {
      ...reader,
      push(chunk, source) {
        pushed.push([source, chunk]);
        reader.push(chunk, source);
        if (source === bad && left > 0) {
          left -= 1;
          throw new Error("out of memory");
        }
      },
    };
  };
  return { make, pushed, text: (source) => pushed.filter(([from]) => from === source).map(([, chunk]) => chunk).join("") };
}

test("a read that throws on one sub-agent file reads every meta file first and the other files after it, and notes the file that failed", async () => {
  const d = crewDisk();
  const bad = `${SUB}/agent-b.jsonl`;
  const failed = [];
  d.io.failed = (file, error) => failed.push([file, error.message]);
  const { make, text } = throwing(bad);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  const reads = d.calls.filter(([kind]) => kind === "read").map(([, path]) => path.slice(SUB.length + 1));
  assert.deepEqual(reads.slice(1), ["agent-a.meta.json", "agent-b.meta.json", "agent-c.meta.json", "agent-a.jsonl", "agent-b.jsonl", "agent-c.jsonl"]);
  assert.deepEqual(failed, [[bad, "out of memory"]]);
  assert.equal(text(`${SUB}/agent-c.jsonl`), d.files.get(`${SUB}/agent-c.jsonl`));
  assert.deepEqual(feed.agents().map((agent) => [agent.agentId, agent.type, agent.status]).sort(), [["a", "x:a", "done"], ["b", "x:b", "done"], ["c", "x:c", "done"]]);
  assert.equal(feed.incomplete, true);
});

test("after a read throws, a sync that names only the main transcript reads the missed file on from its place and never pushes a line twice", async () => {
  const d = crewDisk();
  const bad = `${SUB}/agent-b.jsonl`;
  d.io.failed = () => {};
  const { make, text } = throwing(bad);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  d.append(bad, side("b2", 2));
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["tail", PATH], ["list", SUB], ["tail", bad]]);
  assert.equal(text(bad), d.files.get(bad));
  assert.equal(feed.incomplete, false);
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["tail", PATH]]);
});

test("a file that throws on every read is tried a few times, then waits for a change that names it, and stops holding the feed incomplete", async () => {
  const d = crewDisk();
  const bad = `${SUB}/agent-b.jsonl`;
  const failed = [];
  d.io.failed = (file) => failed.push(file);
  d.io.pause = async () => {};
  const { make } = throwing(bad, Infinity);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  for (let at = 1; at < FILE_TRIES; at += 1) {
    d.append(bad, side(`b${at}`, 1));
    await feed.sync([PATH], d.io);
  }
  assert.deepEqual([failed.length, feed.incomplete], [FILE_TRIES, false]);
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["tail", PATH]]);
  d.append(bad, side("b-late", 1));
  d.calls.length = 0;
  await feed.sync([bad], d.io);
  assert.deepEqual([d.calls.some(([kind, path]) => kind === "tail" && path === bad), failed.length], [true, FILE_TRIES]);
});

test("a listing or a sub-agent read that fails leaves the feed incomplete, and the next sync that names only the main transcript reads what it missed", async () => {
  const d = crewDisk();
  const list = d.io.list;
  d.io.list = async () => { throw new Error("busy"); };
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.deepEqual([feed.incomplete, feed.agents()], [true, []]);
  d.io.list = list;
  const read = d.io.read;
  d.io.read = async (path) => (path.endsWith("agent-c.meta.json") || path.endsWith("agent-a.jsonl") ? null : read(path));
  await feed.sync([PATH], d.io);
  assert.deepEqual(feed.agents().map((agent) => [agent.agentId, agent.status]).sort(), [["a", "done"], ["b", "done"], ["c", "unknown"]]);
  assert.equal(feed.incomplete, true);
  d.io.read = read;
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path.slice(SUB.length + 1)]).slice(1), [["list", ""], ["read", "agent-c.meta.json"], ["read", "agent-a.jsonl"]]);
  assert.deepEqual(feed.agents().map((agent) => [agent.agentId, agent.status]).sort(), [["a", "done"], ["b", "done"], ["c", "done"]]);
  assert.equal(feed.incomplete, false);
});

test("a change to the session folder or a path under it outside the sub-agent folder runs the sub-agent step", async () => {
  const d = crewDisk();
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const session = SUB.slice(0, -"/subagents".length);
  for (const [changed, id] of [[[`${session}/tool-results/r.txt`], "d"], [[session], "e"]]) {
    d.files.set(`${SUB}/agent-${id}.jsonl`, side(id, 2));
    await feed.sync(changed, d.io);
    assert.ok(feed.agents().some((agent) => agent.agentId === id), id);
  }
  d.calls.length = 0;
  await feed.sync([`${session}-other/subagents/agent-z.jsonl`], d.io);
  assert.deepEqual(d.calls, []);
});

test("a catch-up reads only sub-agent and meta files not read yet, and with nothing pending it lists the folder and reads nothing", async () => {
  const d = crewDisk();
  const { make, text } = throwing(null, 0);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  const version = feed.version;
  d.calls.length = 0;
  await feed.catchUp(d.io);
  assert.deepEqual([d.calls, feed.version], [[["list", SUB]], version]);
  d.files.set(`${SUB}/agent-n.jsonl`, side("n", 2));
  d.files.set(`${SUB}/agent-n.meta.json`, JSON.stringify({ agentType: "x:n" }));
  d.append(`${SUB}/agent-a.jsonl`, side("a2", 1));
  d.calls.length = 0;
  await feed.catchUp(d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path.slice(SUB.length + 1)]), [["list", ""], ["read", "agent-n.meta.json"], ["read", "agent-n.jsonl"]]);
  assert.deepEqual(feed.agents().find((agent) => agent.agentId === "n").type, "x:n");
  await feed.sync([`${SUB}/agent-a.jsonl`], d.io);
  for (const [path, body] of d.files) if (path.endsWith(".jsonl")) assert.equal(text(path), body, path);
});

test("a meta read whose handling throws is tried again, and the agent gets its type and status on a later main-only sync", async () => {
  const d = crewDisk();
  const failed = [];
  d.io.failed = (file, error) => failed.push([file, error.message]);
  let left = 1;
  const make = () => {
    const reader = createReader();
    return { ...reader, meta(id, value) { if (id === "b" && left > 0) { left -= 1; throw new Error("meta broke"); } reader.meta(id, value); } };
  };
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  const status = () => Object.fromEntries(feed.agents().map((agent) => [agent.agentId, [agent.type, agent.status]]));
  assert.deepEqual(failed, [[`${SUB}/agent-b.meta.json`, "meta broke"]]);
  assert.deepEqual(status(), { a: ["x:a", "done"], b: ["", "unknown"], c: ["x:c", "done"] });
  await feed.sync([PATH], d.io);
  assert.deepEqual(status().b, ["x:b", "done"]);
  assert.equal(feed.incomplete, false);
});

test("a partly read file stays missed through a listing that fails, and is read on from its place once the listing heals", async () => {
  const d = crewDisk();
  const file = `${SUB}/agent-a.jsonl`;
  const { make, text } = throwing(null, 0);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  d.append(file, side("a2", 2));
  const tail = d.io.tail;
  d.io.tail = async (path, bytes) => (path === file ? null : tail(path, bytes));
  await feed.sync([file], d.io);
  assert.notEqual(text(file), d.files.get(file));
  d.io.tail = tail;
  const list = d.io.list;
  d.io.list = async () => "not a list";
  await feed.sync([PATH], d.io);
  assert.equal(feed.incomplete, true);
  d.io.list = list;
  await feed.sync([PATH], d.io);
  assert.equal(text(file), d.files.get(file));
  assert.equal(feed.incomplete, false);
});

test("a new sub-agent file first read with no whole line is read again in full by a later main-only sync or catch-up", async () => {
  for (const later of [(feed, d) => feed.sync([PATH], d.io), (feed, d) => feed.catchUp(d.io)]) {
    const d = crewDisk();
    const file = `${SUB}/agent-n.jsonl`;
    const { make, text } = throwing(null, 0);
    const feed = createFeed(PATH, make);
    await feed.sync(null, d.io);
    const whole = side("n", 2);
    d.files.set(file, whole.slice(0, 10));
    await feed.sync([file], d.io);
    assert.equal(text(file), "");
    d.files.set(file, whole);
    await later(feed, d);
    assert.equal(text(file), whole);
  }
});

test("a line whose handling throws inside a large transcript costs only that line, every other line arrives once, and the file is noted", async (t) => {
  const many = Array.from({ length: 600 }, (_, i) => user(`u${i}`, `Prompt ${i} ${"x".repeat(1000)}`, { origin: { kind: "human" } }));
  const body = jsonl(many);
  assert.ok(body.length > 2 * CHUNK);
  const d = disk({ [PATH]: body });
  const failed = [];
  d.io.failed = (file, error) => failed.push([file, error.message]);
  const add = Set.prototype.add;
  Set.prototype.add = function (value) { if (value === "u3") throw new Error("line broke"); return add.call(this, value); };
  t.after(() => { Set.prototype.add = add; });
  const { make, text } = throwing(null, 0);
  const feed = createFeed(PATH, make);
  await feed.sync(null, d.io);
  Set.prototype.add = add;
  assert.deepEqual(failed, [[PATH, "line broke"]]);
  assert.equal(text(PATH), body);
  const prompts = texts(feed).map((detail) => detail.split(" ").slice(0, 2).join(" "));
  assert.deepEqual(prompts, many.map((_, i) => `Prompt ${i}`).filter((p) => p !== "Prompt 3"));
  await feed.sync([PATH], d.io);
  assert.equal(text(PATH), body);
});

test("a read, listing or meta parse that fails is noted and counts as a try, and a missing sub-agent folder is never noted", async () => {
  const d = crewDisk();
  const bad = `${SUB}/agent-b.jsonl`;
  const failed = [];
  d.io.failed = (file, error) => failed.push([file, error.message]);
  const read = d.io.read;
  d.io.read = async (path) => (path === bad ? Promise.reject(new Error("EACCES")) : read(path));
  d.files.set(`${SUB}/agent-c.meta.json`, "{ half");
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  assert.deepEqual(failed.map(([file]) => file).sort(), [`${SUB}/agent-c.meta.json`, bad].sort());
  for (let at = 1; at < FILE_TRIES; at += 1) await feed.sync([PATH], d.io);
  assert.equal(failed.filter(([file]) => file === bad).length, FILE_TRIES);
  assert.equal(feed.incomplete, false);
  d.calls.length = 0;
  await feed.sync([PATH], d.io);
  assert.deepEqual(d.calls.map(([kind, path]) => [kind, path]), [["tail", PATH]]);
  const list = d.io.list;
  d.io.list = async () => { throw new Error("EIO"); };
  for (let at = 0; at < FILE_TRIES; at += 1) await feed.sync([`${SUB}/agent-a.jsonl`], d.io);
  assert.equal(failed.filter(([file]) => file === SUB).length, FILE_TRIES);
  d.io.list = list;
  const lone = disk({ [PATH]: jsonl(MAIN.slice(0, 3)) });
  const quiet = [];
  lone.io.failed = (file) => quiet.push(file);
  const solo = createFeed(PATH);
  for (let at = 0; at < FILE_TRIES + 2; at += 1) await solo.sync([PATH], lone.io);
  assert.deepEqual(quiet, []);
});

test("a sub-agent file and a meta file that fail until the cap are read again only on a change that names them, and are not noted past the cap", async () => {
  const d = crewDisk();
  const bad = `${SUB}/agent-b.jsonl`;
  const meta = `${SUB}/agent-c.meta.json`;
  const failed = [];
  d.io.failed = (file) => failed.push(file);
  const read = d.io.read;
  d.io.read = async (path) => (path === bad ? (d.calls.push(["read", path]), Promise.reject(new Error("EACCES"))) : read(path));
  d.files.set(meta, "{ never");
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  for (let at = 1; at < FILE_TRIES; at += 1) await feed.sync([PATH], d.io);
  const count = (file) => failed.filter((one) => one === file).length;
  assert.deepEqual([count(bad), count(meta), feed.incomplete], [FILE_TRIES, FILE_TRIES, false]);
  const reads = () => d.calls.filter(([kind, path]) => (kind === "read" || kind === "tail") && (path === bad || path === meta));
  d.calls.length = 0;
  await feed.sync([`${SUB}/agent-a.jsonl`], d.io);
  await feed.sync([`${SUB.slice(0, -"/subagents".length)}/tool-results/r.txt`], d.io);
  await feed.catchUp(d.io);
  assert.deepEqual([reads(), count(bad), count(meta)], [[], FILE_TRIES, FILE_TRIES]);
  await feed.sync([bad], d.io);
  await feed.sync([meta], d.io);
  assert.deepEqual(reads().map(([, path]) => path), [bad, meta]);
  assert.deepEqual([count(bad), count(meta)], [FILE_TRIES, FILE_TRIES]);
  d.io.read = read;
  d.files.set(meta, JSON.stringify({ agentType: "x:c", finished: true }));
  await feed.sync([bad, meta], d.io);
  assert.deepEqual(Object.fromEntries(feed.agents().map((agent) => [agent.agentId, agent.type])), { a: "x:a", b: "x:b", c: "x:c" });
});

test("a main transcript failure is still noted after more than four failures when good reads came between them", async () => {
  const d = disk({ [PATH]: jsonl([user("u0", "Start", { origin: { kind: "human" } })]) });
  const failed = [];
  d.io.failed = (file, error) => failed.push([file, error.message]);
  const feed = createFeed(PATH);
  await feed.sync(null, d.io);
  const tail = d.io.tail;
  for (let at = 1; at <= FILE_TRIES + 1; at += 1) {
    d.append(PATH, jsonl([user(`u${at}`, `Line ${at}`, { origin: { kind: "human" } })]));
    d.io.tail = async () => { throw new Error(`tail ${at}`); };
    await feed.sync([PATH], d.io);
    d.io.tail = tail;
    await feed.sync([PATH], d.io);
  }
  assert.deepEqual(failed.filter(([file]) => file === PATH).map(([, message]) => message), Array.from({ length: FILE_TRIES + 1 }, (_, at) => `tail ${at + 1}`));
  assert.deepEqual(texts(feed), ["Start", ...Array.from({ length: FILE_TRIES + 1 }, (_, at) => `Line ${at + 1}`)]);
});

test("fileChips skips an attached entry that is not a path", () => {
  assert.deepEqual(fileChips({ kind: "prompt", attached: [null, 7, "/Users/me/notes.pdf"] }), ["/Users/me/notes.pdf"]);
});
