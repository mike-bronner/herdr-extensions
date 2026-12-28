import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HC_LINE, createKeeper, takeTerminal } from "../mods/agent-chat/keeper.js";
import { DECLINED_KEY, PROBE_MS, SEEN_LABEL, SESSION_LABEL, SWITCHING_MS, SWITCH_LABEL, TAKEOVER_KEY, TAKING_KEY } from "../mods/agent-chat/pair.js";

const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const TOKEN = "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37";
const CLAUDE_RUNS = { report: { app: "claude-code" }, program: { key: "claude", shell: false, agent: true } };
const SHELL_BACK = { report: null, program: { key: "zsh", shell: true, agent: false } };
const WRAPPER_SH = { report: null, program: { key: "sh", shell: true, agent: false } };
const LINE_ARGV = ["/bin/sh", "-c", "line", "sh", "/home/me", SESSION, ""];
const switched = (now, extra = {}) => ({ address: "t2", state: "live", labels: { [SWITCH_LABEL]: SESSION }, ...now, ...extra });
const gotten = (argv) => ({ code: 0, stdout: JSON.stringify({ state: "live", foreground: { argv } }), stderr: "" });
const LINE_RUNS = gotten(LINE_ARGV);
const LOGIN_SHELL = gotten(["/bin/zsh", "-l"]);
const plain = (extra = {}) => ({ pane: "p2", terminal: "t2", tab: "tab1", cwd: "/home/me", zoomed: false, ...extra });
const chatPane = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", ...extra });
const chatHost = (extra = {}) => ({ address: "t9", state: "live", labels: { [SESSION_LABEL]: SESSION }, status: "idle", turn: 3, ...extra });
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function world({ panes = [plain()], terminals = [], store = {}, foreground = LINE_RUNS, focusedPane = null, active = true } = {}) {
  const w = { at: 1_000_000, panes, terminals, store, foreground, focusedPane, active, splits: [], gets: [], labels: [], notes: [], splitWhy: null, labelCode: 0 };
  w.io = {
    panes: () => w.panes.map((p) => ({ ...p })),
    terminals: () => w.terminals.map((t) => ({ ...t })),
    spaces: () => [{ id: "s1", machine: null, tabs: [{ id: "tab1" }] }, { id: "vps/s2", machine: "vps", tabs: [{ id: "vps/tab7" }] }],
    focused: () => (w.focusedPane ? { pane: w.focusedPane } : null),
    window: () => ({ active: w.active, visible: true }),
    shared: (key) => w.store[key],
    setShared: (key, value) => { w.store[key] = value; return null; },
    hc: (args) => { w.labels.push(args); return Promise.resolve({ code: w.labelCode, stdout: "", stderr: "" }); },
    exec: (command, args, options) => { w.gets.push([command, args, options]); return Promise.resolve(typeof w.foreground === "function" ? w.foreground() : w.foreground); },
    notify: (body) => w.notes.push(body),
    split: async (args) => {
      w.splits.push(args);
      if (w.splitWhy) return { pane: null, why: w.splitWhy };
      const pane = `chatW${w.splits.length}`;
      w.panes = [...w.panes, chatPane({ pane, tab: args.pane.startsWith("vps/") ? "vps/tab7" : "tab1" })];
      return { pane, why: null };
    },
    uuid: () => TOKEN,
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

test("the agent-chat copy of pair.js is byte for byte the header's copy, so both read status and take back the same way", () => {
  const read = (mod) => readFileSync(new URL(`../mods/${mod}/pair.js`, import.meta.url), "utf8");
  assert.equal(read("agent-chat"), read("agent-chat-pane"));
});

test("once Claude Code exits in a switch terminal, the keeper takes the session back once through Chat's own hand-off, marked auto, with no pane header", async () => {
  const w = world({ terminals: [switched(CLAUDE_RUNS)] });
  const keeper = createKeeper(w.io);
  await steps(keeper, w, 2);
  assert.deepEqual(w.splits, [], "nothing starts while Claude Code runs");
  w.terminals = [switched(SHELL_BACK)];
  await steps(keeper, w);
  assert.deepEqual(w.splits, [{ direction: "right", pane: "p2", mod: "agent-chat", props: { takeover: TOKEN } }]);
  const { at, ...entry } = w.store[TAKEOVER_KEY][TOKEN];
  assert.deepEqual(entry, { terminal: "t2", pane: "p2", chat: "chatW1", machine: null, cwd: "/home/me", auto: true, fill: true });
  assert.equal(at, w.at);
  assert.equal(w.store[TAKING_KEY].t2, w.at);
  w.store[TAKING_KEY] = {};
  await steps(keeper, w, 3);
  assert.equal(w.splits.length, 1, "a terminal that stays at its shell is taken back once");
  assert.deepEqual(w.notes, []);
});

test("the keeper's take-back hands over fill false beside another pane, and a remote terminal's machine", async () => {
  const shared = world({ panes: [plain(), plain({ pane: "p5", terminal: "t5" })], terminals: [switched(CLAUDE_RUNS)] });
  const keeper = createKeeper(shared.io);
  await steps(keeper, shared);
  shared.terminals = [switched(SHELL_BACK)];
  await steps(keeper, shared);
  assert.equal(shared.store[TAKEOVER_KEY][TOKEN].fill, false);
  const remote = world({ panes: [plain({ pane: "vps/p3", terminal: "vps/t7", tab: "vps/tab7" })], terminals: [switched(CLAUDE_RUNS, { address: "vps/t7" })] });
  const far = createKeeper(remote.io);
  await steps(far, remote);
  remote.terminals = [switched(SHELL_BACK, { address: "vps/t7" })];
  await steps(far, remote);
  assert.equal(remote.store[TAKEOVER_KEY][TOKEN].machine, "vps");
  assert.equal(remote.store[TAKEOVER_KEY][TOKEN].terminal, "vps/t7");
});

test("the keeper takes nothing back from a terminal it never saw run Claude Code, and never reads a terminal the user started", async () => {
  const w = world({ terminals: [switched(SHELL_BACK), { address: "t5", state: "live", ...SHELL_BACK }], panes: [plain(), plain({ pane: "p5", terminal: "t5" })], foreground: LOGIN_SHELL });
  const keeper = createKeeper(w.io);
  await steps(keeper, w, 3);
  assert.deepEqual(w.splits, []);
  assert.ok(w.gets.every(([, args]) => args.at(-1) === "t2"), "only the switch terminal is read");
});

test("while a switch of the terminal to a chat runs, as when the header took it first, the keeper starts nothing and shows no notice", async () => {
  const w = world({ terminals: [switched(CLAUDE_RUNS)] });
  const keeper = createKeeper(w.io);
  await steps(keeper, w);
  w.store[TAKING_KEY] = { t2: w.at };
  w.terminals = [switched(SHELL_BACK)];
  await steps(keeper, w, 3);
  assert.deepEqual(w.splits, []);
  assert.deepEqual(w.notes, []);
});

test("while a refused or failed Chat pane marks the terminal in agent-chat.declined, the keeper takes nothing back for that exit, also after the mark goes, and shows no notice", async () => {
  const w = world({ terminals: [switched(CLAUDE_RUNS)] });
  const keeper = createKeeper(w.io);
  await steps(keeper, w);
  w.store[DECLINED_KEY] = { t2: w.at };
  w.terminals = [switched(SHELL_BACK)];
  await steps(keeper, w, 2);
  assert.deepEqual(w.splits, []);
  assert.equal(w.store[TAKING_KEY], undefined, "nothing is taken");
  w.store[DECLINED_KEY] = {};
  await steps(keeper, w, 2);
  assert.deepEqual(w.splits, [], "the exit the mark covered starts nothing later");
  assert.deepEqual(w.notes, []);
});

test("a declined mark older than the switch run, or on another terminal, holds no take-back, and never holds the header's own Chat", async () => {
  for (const declined of [(at) => ({ t2: at - SWITCHING_MS }), (at) => ({ t5: at })]) {
    const w = world({ terminals: [switched(CLAUDE_RUNS)] });
    const keeper = createKeeper(w.io);
    await steps(keeper, w);
    w.store[DECLINED_KEY] = declined(w.at + 1000);
    w.terminals = [switched(SHELL_BACK)];
    await steps(keeper, w);
    assert.equal(w.splits.length, 1);
  }
  const manual = world({ store: { [DECLINED_KEY]: { t2: 1_000_000 } } });
  manual.io.run = () => null;
  await takeTerminal(plain(), manual.io, false);
  assert.equal(manual.splits.length, 1);
  assert.deepEqual(manual.notes, []);
});

test("two keepers on one switch terminal, as two windows' blocks, take the session back exactly once", async () => {
  const w = world({ terminals: [switched(CLAUDE_RUNS)] });
  const keepers = [createKeeper(w.io), createKeeper(w.io)];
  for (const keeper of keepers) keeper.step();
  await flush();
  w.terminals = [switched(SHELL_BACK)];
  w.at += 1000;
  for (const keeper of keepers) keeper.step();
  await flush();
  assert.equal(w.splits.length, 1);
});

test("a split Herdr refuses says why and frees the terminal for a later take-back", async () => {
  const w = world({ terminals: [switched(CLAUDE_RUNS)] });
  w.splitWhy = "no room";
  const keeper = createKeeper(w.io);
  await steps(keeper, w);
  w.terminals = [switched(SHELL_BACK)];
  await steps(keeper, w);
  assert.deepEqual(w.notes, ["Herdr could not open a chat pane: no room"]);
  assert.deepEqual(w.store[TAKING_KEY], {});
  assert.equal(w.store[TAKEOVER_KEY], undefined);
});

test("a tab Herdr lists in no space opens nothing and says why", async () => {
  const w = world({ panes: [plain({ tab: "gone" })], terminals: [switched(CLAUDE_RUNS)] });
  const keeper = createKeeper(w.io);
  await steps(keeper, w);
  w.terminals = [switched(SHELL_BACK)];
  await steps(keeper, w);
  assert.deepEqual(w.splits, []);
  assert.deepEqual(w.notes, ["Herdr does not list this terminal's tab in a space, so no chat was opened."]);
});

test("where Herdr names only the switch's /bin/sh, the keeper reads the foreground through hc and takes the session back once the line gives way to the login shell", async () => {
  const w = world({ terminals: [switched(WRAPPER_SH)] });
  const keeper = createKeeper(w.io);
  await steps(keeper, w, 2);
  assert.deepEqual(w.gets[0], ["/bin/sh", ["-c", HC_LINE, "sh", "get", "--json", "t2"], { timeout: PROBE_MS }]);
  assert.deepEqual(w.splits, []);
  w.foreground = LOGIN_SHELL;
  await steps(keeper, w);
  assert.equal(w.splits.length, 1);
  const reads = w.gets.length;
  await steps(keeper, w, 2);
  assert.equal(w.gets.length, reads, "once the line has ended the terminal is read no more");
});

test("a foreground read that never answers holds off a second read until PROBE_MS, and its late answer takes nothing back", async () => {
  const w = world({ terminals: [switched(WRAPPER_SH)] });
  let answer;
  w.foreground = () => new Promise((r) => { answer = r; });
  const keeper = createKeeper(w.io);
  await steps(keeper, w, 2);
  assert.equal(w.gets.length, 1);
  w.at += PROBE_MS;
  const late = answer;
  await steps(keeper, w);
  assert.equal(w.gets.length, 2);
  late(LOGIN_SHELL);
  await flush();
  assert.deepEqual(w.splits, []);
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
