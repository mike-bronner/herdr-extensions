import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createKeeper } from "../mods/agent-chat/keeper.js";
import { SEEN_LABEL, SESSION_LABEL } from "../mods/agent-chat/pair.js";
import { SWITCH_LABEL } from "../mods/agent-chat/continue.js";

const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const CLAUDE_RUNS = { report: { app: "claude-code" }, program: { key: "claude", shell: false, agent: true } };
const SHELL_BACK = { report: null, program: { key: "zsh", shell: true, agent: false } };
const WRAPPER_SH = { report: null, program: { key: "sh", shell: true, agent: false } };
const switched = (now, extra = {}) => ({ address: "t2", state: "live", labels: { [SWITCH_LABEL]: SESSION }, argv: ["/bin/sh", "-c", "line", "sh", "/home/me", SESSION, ""], ...now, ...extra });
const plain = (extra = {}) => ({ pane: "p2", terminal: "t2", tab: "tab1", cwd: "/home/me", zoomed: false, ...extra });
const chatPane = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", ...extra });
const chatHost = (extra = {}) => ({ address: "t9", state: "live", labels: { [SESSION_LABEL]: SESSION }, status: "idle", turn: 3, ...extra });
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function world({ panes = [plain()], terminals = [], store = {}, focusedPane = null, active = true } = {}) {
  const w = { at: 1_000_000, panes, terminals, store, focusedPane, active, splits: [], execs: [], runs: [], labels: [], notes: [], writes: [], labelCode: 0 };
  w.io = {
    panes: () => w.panes.map((p) => ({ ...p })),
    terminals: () => w.terminals.map((t) => ({ ...t })),
    spaces: () => [{ id: "s1", machine: null, tabs: [{ id: "tab1" }] }],
    focused: () => (w.focusedPane ? { pane: w.focusedPane } : null),
    window: () => ({ active: w.active, visible: true }),
    shared: (key) => w.store[key],
    setShared: (key, value) => { w.writes.push(key); w.store[key] = value; return null; },
    hc: (args) => { w.labels.push(args); return Promise.resolve({ code: w.labelCode, stdout: "", stderr: "" }); },
    exec: (...args) => { w.execs.push(args); return Promise.resolve({ code: 0, stdout: "{}", stderr: "" }); },
    run: (name, args) => { w.runs.push([name, args]); return null; },
    notify: (body) => w.notes.push(body),
    split: async (args) => { w.splits.push(args); return { pane: `chatW${w.splits.length}`, why: null }; },
    uuid: () => "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37",
    now: () => w.at,
  };
  return w;
}

async function steps(keeper, w, n = 1) {
  for (let i = 0; i < n; i += 1) {
    w.at += 1000;
    keeper.step();
    await flush();
  }
}

test("the agent-chat copy of pair.js is byte for byte the header's copy, so both read status the same way", () => {
  const read = (mod) => readFileSync(new URL(`../mods/${mod}/pair.js`, import.meta.url), "utf8");
  assert.equal(read("agent-chat"), read("agent-chat-pane"));
});

test("once Claude Code ends in a terminal a switch opened, by any route, the keeper opens no chat, reads nothing and writes nothing, however long the shell stays", async () => {
  for (const after of [SHELL_BACK, WRAPPER_SH, { report: null, program: null }, { state: "exited" }]) {
    const w = world({ terminals: [switched(CLAUDE_RUNS)] });
    const keeper = createKeeper(w.io);
    await steps(keeper, w, 2);
    w.terminals = [switched(after)];
    await steps(keeper, w, 30);
    assert.deepEqual({ splits: w.splits, execs: w.execs, runs: w.runs, writes: w.writes, labels: w.labels, notes: w.notes }, { splits: [], execs: [], runs: [], writes: [], labels: [], notes: [] }, JSON.stringify(after));
  }
});

test("the keeper sets herdr.seen to the turn of the chat focused in the active window, once per turn, and again after a failed write", async () => {
  const w = world({ panes: [chatPane()], terminals: [chatHost()], store: { "agent-chat.hosted": { chat1: { session: SESSION, machine: null } } }, focusedPane: "chat1" });
  const keeper = createKeeper(w.io);
  await steps(keeper, w, 2);
  assert.deepEqual(w.labels, [["label", "t9", `${SEEN_LABEL}=3`]]);
  w.terminals = [chatHost({ turn: 4 })];
  w.labelCode = 1;
  await steps(keeper, w);
  w.labelCode = 0;
  await steps(keeper, w);
  assert.deepEqual(w.labels.slice(1), [["label", "t9", `${SEEN_LABEL}=4`], ["label", "t9", `${SEEN_LABEL}=4`]]);
  w.terminals = [chatHost({ turn: 4, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "4" } })];
  await steps(keeper, w);
  assert.equal(w.labels.length, 3, "a seen turn is not written again");
});

test("the keeper writes no herdr.seen in an inactive window, for a focused terminal, or for a chat pane with no session on record", async () => {
  const hosted = { "agent-chat.hosted": { chat1: { session: SESSION, machine: null } } };
  const cases = [
    world({ panes: [chatPane()], terminals: [chatHost()], store: hosted, focusedPane: "chat1", active: false }),
    world({ panes: [chatPane(), plain()], terminals: [chatHost()], store: hosted, focusedPane: "p2" }),
    world({ panes: [chatPane()], terminals: [chatHost()], store: {}, focusedPane: "chat1" }),
    world({ panes: [chatPane()], terminals: [chatHost()], store: hosted, focusedPane: null }),
  ];
  for (const w of cases) {
    await steps(createKeeper(w.io), w, 2);
    assert.deepEqual(w.labels, []);
  }
});
