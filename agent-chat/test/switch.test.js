import { test } from "node:test";
import assert from "node:assert/strict";
import { closeTerminal, retaking } from "../mods/agent-chat/switch.js";
import { CLAUDE_WAIT_MS, END_WAIT_MS, HOSTED_KEY, SHOW_WAIT_MS, SWITCHING_KEY, SWITCHING_MS, SWITCH_KEY, SWITCH_MS, TAKEOVER_KEY, TAKING_KEY, claudeLine, hostedPane, killArgs, labelArgs, splitArgs, switchTerminal, switchText, switchToChat, takeoverText, switchToTerminal, switchingNow, tabOf, takeSwitch, takeTakeover, tookOver, withHosted, withSwitching, withoutSwitching, withoutTaking } from "../mods/agent-chat/switch.js";
import { exitArgs } from "../mods/agent-chat/continue.js";
import { TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";

const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const HOST = "/Users/me/.config/herdr-app/agent-chat/host/1.4.0/host.mjs";
const REMOTE_HOST = ".config/herdr-app/agent-chat/host/1.4.0/host.mjs";
const SPACES = [{ id: "s1", machine: null, tabs: [{ id: "tab1" }] }, { id: "vps/s2", machine: "vps", tabs: [{ id: "vps/tab7" }] }];
const CHAT = { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" };
const REMOTE_CHAT = { pane: "vps/chat3", terminal: null, mod: "agent-chat", tab: "vps/tab7" };

test("the shared keys are agent-chat.hosted and agent-chat.switch", () => {
  assert.equal(HOSTED_KEY, "agent-chat.hosted");
  assert.equal(SWITCH_KEY, "agent-chat.switch");
});

test("withHosted records a chat pane's session and machine, and keeps only well-formed entries of agent-chat panes Herdr still lists", () => {
  const panes = [CHAT, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }, { pane: "p1", terminal: "t1", tab: "tab1" }];
  const value = {
    chat2: { session: OTHER, machine: "vps" },
    p1: { session: OTHER, machine: null },
    gone: { session: OTHER, machine: null },
    chat1: { session: OTHER, machine: null },
  };
  assert.deepEqual(withHosted(value, panes, "chat1", ID, null), { chat2: { session: OTHER, machine: "vps" }, chat1: { session: ID, machine: null } });
  assert.deepEqual(withHosted({ chat2: { session: "x", machine: null } }, panes, "chat1", ID, "vps"), { chat1: { session: ID, machine: "vps" } });
  assert.deepEqual(withHosted({ chat2: { session: OTHER, machine: "" } }, panes, "chat1", ID, null), { chat1: { session: ID, machine: null } });
  assert.deepEqual(withHosted(null, panes, "chat1", ID, null), { chat1: { session: ID, machine: null } });
});

test("takeSwitch takes only the fresh request keyed by the copy's own pane for its session, keeps other fresh requests, and drops stale, future and malformed ones", () => {
  const now = 100000;
  const value = {
    chat1: { session: ID, at: now - 10 },
    chat2: { session: OTHER, at: now - 10 },
    old: { session: ID, at: now - SWITCH_MS },
    later: { session: ID, at: now + 1 },
    bad: { session: "x", at: now },
  };
  assert.deepEqual(takeSwitch(value, "chat1", ID, now), { pane: "chat1", rest: { chat2: { session: OTHER, at: now - 10 } } });
  assert.deepEqual(takeSwitch({ old: { session: ID, at: now - SWITCH_MS } }, "old", ID, now), { pane: null, rest: {} });
  assert.deepEqual(takeSwitch(null, "chat1", ID, now), { pane: null, rest: {} });
  const two = { chatA: { session: OTHER, at: now - 10 }, chatB: { session: ID, at: now - 10 } };
  assert.deepEqual(takeSwitch(two, "chatA", ID, now), { pane: null, rest: two }, "another pane's request for the session stays for that pane");
  assert.deepEqual(takeSwitch(two, null, ID, now), { pane: null, rest: two }, "a copy that cannot name its pane takes nothing");
  assert.deepEqual(takeSwitch(two, "chatB", ID, now), { pane: "chatB", rest: { chatA: two.chatA } });
});

test("hostedPane names the one live chat pane recorded for the session, and nothing for none, two or a pane Herdr no longer lists", () => {
  const panes = [CHAT, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }, { pane: "p1", terminal: "t1", tab: "tab1" }];
  assert.equal(hostedPane({ chat1: { session: ID, machine: null }, chat2: { session: OTHER, machine: null } }, panes, ID), "chat1");
  assert.equal(hostedPane({ chat1: { session: ID }, chat2: { session: ID } }, panes, ID), null);
  assert.equal(hostedPane({ gone: { session: ID }, p1: { session: ID } }, panes, ID), null);
  assert.equal(hostedPane(null, panes, ID), null);
});

test("tabOf names the chat pane's tab when its space is on the session's machine, and nothing for an unlisted pane or another machine", () => {
  assert.equal(tabOf([CHAT], SPACES, "chat1", null), "tab1");
  assert.equal(tabOf([REMOTE_CHAT], SPACES, "vps/chat3", "vps"), "vps/tab7");
  assert.equal(tabOf([CHAT], SPACES, "gone", null), null);
  assert.equal(tabOf([CHAT], SPACES, "chat1", "vps"), null);
  assert.equal(tabOf([{ ...CHAT, tab: "nowhere" }], SPACES, "chat1", null), null);
});

test("the switching mark holds a session for SWITCHING_MS, and drops stale, future and malformed entries on each write", () => {
  const now = 500000;
  assert.equal(SWITCHING_KEY, "agent-chat.switching");
  assert.ok(switchingNow({ [ID]: now - SWITCHING_MS + 1 }, ID, now));
  for (const value of [{ [ID]: now - SWITCHING_MS }, { [ID]: now + 1 }, { [ID]: "x" }, { [OTHER]: now }, null]) assert.equal(switchingNow(value, ID, now), false, JSON.stringify(value));
  const value = { [OTHER]: now - 5, [ID]: now - SWITCHING_MS, bad: now };
  assert.deepEqual(withSwitching(value, ID, now), { [OTHER]: now - 5, [ID]: now });
  assert.deepEqual(withoutSwitching({ [OTHER]: now - 5, [ID]: now - 1, bad: now }, ID, now), { [OTHER]: now - 5 });
});

test("a chat copy clears its terminal from the taking record, and keeps only other fresh, well-formed entries", () => {
  const now = 500000;
  assert.equal(TAKING_KEY, "agent-chat.taking");
  const value = { "vps/t7": now - 5, t1: now - 1, old: now - SWITCHING_MS, later: now + 1, bad: "x", "": now };
  assert.deepEqual(withoutTaking(value, "t1", now), { "vps/t7": now - 5 });
  assert.deepEqual(withoutTaking(null, "t1", now), {});
});

test("the switch splits the chat pane to the right with sh in the session's folder, labels the terminal agent-chat.terminal, and the line resumes the session, or starts a fresh claude with no id, in the login shell and keeps a shell after", () => {
  assert.deepEqual(splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo" }), { direction: "right", pane: "chat1", argv: ["/bin/sh", "-c", claudeLine(ID), "sh", "/work/demo", ID] });
  assert.equal(claudeLine(ID), `cd "$1" || exit; s="\${SHELL:-/bin/sh}"; "$s" -l -c 'claude --resume ${ID}'; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then "$HOME/.local/bin/claude" --resume ${ID}; fi; exec "$s" -l`);
  assert.deepEqual(splitArgs({ id: ID, resume: false, pane: "chat1", cwd: "/work/demo" }), { direction: "right", pane: "chat1", argv: ["/bin/sh", "-c", claudeLine(null), "sh", "/work/demo", ID] });
  assert.equal(claudeLine(null), `cd "$1" || exit; s="\${SHELL:-/bin/sh}"; "$s" -l -c 'claude'; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then "$HOME/.local/bin/claude"; fi; exec "$s" -l`);
  assert.deepEqual(labelArgs("vps/t9", ID), ["label", "--json", "vps/t9", `agent-chat.terminal=${ID}`]);
  assert.deepEqual(killArgs("vps/t9"), ["kill", "--json", "vps/t9"]);
});

const RUNNING = { state: "live", report: { app: "claude-code" }, program: { key: "claude", shell: false, agent: true } };
const SHELL = { state: "live", report: null, program: { key: "shell", shell: true, agent: false } };
const OK = { code: 0, stdout: "{}", stderr: "" };

function fake({ machine = null, end = null, ends = 2, endAs = { kind: "ended", reason: "stopped" }, hostAfter = undefined, stopFails = null, host = machine ? REMOTE_HOST : HOST, folder = machine ? "/home/me/site" : "/work/demo", sessions = [{ session_id: ID, host: "ended" }], listCode = 0, address = machine ? "vps/t9" : "t9", shows = 2, starts = 0, program = RUNNING, refuse = {}, label = OK, kill = OK, extra = null, listed = [], late = null } = {}) {
  const calls = [];
  let clock = 0;
  let stops = 0;
  let sleeps = 0;
  let split = null;
  const chatPane = machine ? REMOTE_CHAT : CHAT;
  let panes = [chatPane, { pane: "other", terminal: "t1", tab: "tab9" }];
  let terminals = listed;
  const state = { end, host };
  const chat = {
    end: () => state.end,
    host: () => state.host,
    folder: () => folder,
    stop: async () => {
      stops += 1;
      calls.push(["stop"]);
      return stopFails;
    },
  };
  const io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      sleeps += 1;
      if (stops && ends !== null && sleeps === ends) {
        state.end = endAs;
        if (hostAfter !== undefined) state.host = hostAfter;
      }
      if (split !== null && sleeps - split === shows) panes = [...panes, { pane: "new1", terminal: address, tab: chatPane.tab }, ...(extra ? [{ ...extra, tab: chatPane.tab }] : [])];
      if (split !== null && sleeps - split === shows + starts) terminals = [{ address, ...program }];
      if (split !== null && late !== null && sleeps - split === late) terminals = [{ address, state: "live", argv: ["/bin/sh", "-c", "x", "sh", folder, ID] }];
    },
    panes: () => panes,
    spaces: () => SPACES,
    terminals: () => terminals,
    exec: async (command, args, options) => {
      calls.push(["exec", command, args, options]);
      return { code: listCode, stdout: JSON.stringify({ sessions }), stderr: "" };
    },
    hc: async (args) => {
      calls.push(["hc", args]);
      if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ state: "live", foreground: { name: "sh", argv: ["/bin/sh"] } }), stderr: "" };
      const reply = args[0] === "label" ? label : kill;
      if (reply instanceof Error) throw reply;
      return reply;
    },
    run: (name, args) => {
      const refused = typeof refuse[name] === "function" ? refuse[name](args) : refuse[name];
      if (refused) throw new Error(refused);
      calls.push(["run", name, args]);
      if (name === "pane.split") split = sleeps;
      if (name === "pane.close") panes = panes.filter((p) => p.pane !== args.pane);
      return null;
    },
  };
  return { calls, chat, io, state, pane: chatPane.pane, machine, clock: () => clock, panes: () => panes };
}

const go = (f, id = ID) => switchToTerminal({ id, machine: f.machine, pane: f.pane, chat: f.chat, io: f.io });
const kinds = (calls) => calls.map(([kind, name]) => (kind === "run" ? name : kind === "hc" ? `hc ${name[0]}` : kind === "exec" ? `exec ${name}` : kind));
const NEW_ONLY = (args) => (args.pane === "new1" ? "pane is busy" : null);

test("on a running host the switch lists the sessions first, then sends stop, waits for the host to end, splits a terminal beside the chat, labels it, confirms Claude Code runs in it, and only then swaps it into the chat's place and closes the chat", async () => {
  const f = fake();
  const outcome = await go(f);
  assert.deepEqual(outcome, { address: "t9" });
  assert.deepEqual(kinds(f.calls), ["exec node", "stop", "pane.split", "hc label", "pane.swap", "pane.close"]);
  assert.deepEqual(f.calls[0][2], [HOST, "sessions", "--cwd", "/work/demo"]);
  assert.deepEqual(f.calls[0][3], { on: null, timeout: TAIL_TIMEOUT_MS });
  assert.deepEqual(f.calls.slice(2), [
    ["run", "pane.split", splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo" })],
    ["hc", labelArgs("t9", ID)],
    ["run", "pane.swap", { pane: "new1", target: "chat1" }],
    ["run", "pane.close", { pane: "chat1" }],
  ]);
});

test("a remote session splits the chat pane in its own tab, which Herdr keeps on that machine, and labels the terminal by its machine address", async () => {
  const f = fake({ machine: "vps" });
  const outcome = await go(f);
  assert.deepEqual(outcome, { address: "vps/t9" });
  assert.deepEqual(f.calls[0].slice(2), [[REMOTE_HOST, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]);
  assert.deepEqual(f.calls.slice(2), [
    ["run", "pane.split", splitArgs({ id: ID, pane: "vps/chat3", cwd: "/home/me/site" })],
    ["hc", labelArgs("vps/t9", ID)],
    ["run", "pane.swap", { pane: "new1", target: "vps/chat3" }],
    ["run", "pane.close", { pane: "vps/chat3" }],
  ]);
});

test("the id the switch gets is the one it resumes and checks for a live host, as after a /clear", async () => {
  const f = fake({ end: { kind: "ended" }, sessions: [{ session_id: OTHER, host: "ended" }, { session_id: ID, host: "alive" }] });
  assert.deepEqual(await go(f, OTHER), { address: "t9" });
  assert.deepEqual(f.calls.find(([, name]) => name === "pane.split")[2], splitArgs({ id: OTHER, pane: "chat1", cwd: "/work/demo" }));
  const alive = fake({ end: { kind: "ended" }, sessions: [{ session_id: ID, host: "ended" }, { session_id: OTHER, host: "alive" }] });
  assert.deepEqual(await go(alive, OTHER), { failure: "alive" });
});

test("an id that is not a session id starts nothing", async () => {
  for (const id of [null, "", "x; rm -rf /"]) {
    const f = fake();
    assert.deepEqual(await go(f, id), { failure: "session" });
    assert.deepEqual(f.calls, []);
  }
});

test("a host that has already ended, or that Herdr found missing, gets no stop and goes straight to the terminal", async () => {
  for (const kind of ["ended", "missing"]) {
    const f = fake({ end: { kind } });
    assert.deepEqual(await go(f), { address: "t9" }, kind);
    assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "hc label", "pane.swap", "pane.close"], kind);
  }
});

test("a host that does not end within the wait opens no terminal and closes nothing", async () => {
  const f = fake({ ends: null });
  assert.deepEqual(await go(f), { failure: "running" });
  assert.ok(f.clock() >= END_WAIT_MS);
  assert.deepEqual(kinds(f.calls), ["exec node", "stop"]);
});

test("after the wait, an end of kind mismatch stops the switch as host, and a chat that loses its host after the stop still opens the terminal, because the list ran before the stop", async () => {
  const mismatch = fake({ endAs: { kind: "mismatch", protocol: 2 } });
  assert.deepEqual(await go(mismatch), { failure: "host" });
  assert.deepEqual(kinds(mismatch.calls), ["exec node", "stop"]);
  const lost = fake({ hostAfter: null });
  assert.deepEqual(await go(lost), { address: "t9" });
  assert.deepEqual(kinds(lost.calls), ["exec node", "stop", "pane.split", "hc label", "pane.swap", "pane.close"]);
});

test("a stop that does not reach the host stops the switch with its reason, unless the host ended meanwhile", async () => {
  const f = fake({ stopFails: "write-failed" });
  assert.deepEqual(await go(f), { failure: "stop", reason: "write-failed" });
  assert.deepEqual(kinds(f.calls), ["exec node", "stop"]);
  const late = fake({ stopFails: "closed" });
  late.chat.stop = async () => {
    late.state.end = { kind: "ended" };
    return "closed";
  };
  assert.deepEqual(await go(late), { address: "t9" });
});

test("a chat not yet attached, an end of another kind, no folder and a pane Herdr no longer lists each stop before any terminal opens", async () => {
  const detached = fake({ host: null });
  assert.deepEqual(await go(detached), { failure: "attaching" });
  assert.deepEqual(detached.calls, []);
  for (const kind of ["mismatch", "refused"]) {
    const f = fake({ end: { kind } });
    assert.deepEqual(await go(f), { failure: "host" }, kind);
    assert.deepEqual(f.calls, [], kind);
  }
  for (const folder of [null, "relative/path", ""]) {
    const f = fake({ end: { kind: "ended" }, folder });
    assert.deepEqual(await go(f), { failure: "folder" });
    assert.deepEqual(f.calls, []);
  }
  const gone = fake();
  gone.io.panes = () => [];
  assert.deepEqual(await go(gone), { failure: "pane" });
  assert.deepEqual(gone.calls, []);
});

test("on an ended chat, a sessions call that fails, or names the session with a live host, opens no terminal", async () => {
  const failing = fake({ end: { kind: "ended" }, listCode: 1 });
  assert.deepEqual(await go(failing), { failure: "sessions", cwd: "/work/demo" });
  assert.deepEqual(kinds(failing.calls), ["exec node"]);
  const alive = fake({ end: { kind: "ended" }, sessions: [{ session_id: OTHER, host: "ended" }, { session_id: ID, host: "alive" }] });
  assert.deepEqual(await go(alive), { failure: "alive" });
  assert.deepEqual(kinds(alive.calls), ["exec node"]);
});

test("on a running host, every check that can stop the switch runs before the stop, so a refusal leaves the host running", async () => {
  const failing = fake({ listCode: 1 });
  assert.deepEqual(await go(failing), { failure: "sessions", cwd: "/work/demo" });
  assert.deepEqual(kinds(failing.calls), ["exec node"]);
  for (const folder of [null, "relative/path"]) {
    const f = fake({ folder });
    assert.deepEqual(await go(f), { failure: "folder" });
    assert.deepEqual(f.calls, []);
  }
  const own = fake({ sessions: [{ session_id: ID, host: "alive" }] });
  assert.deepEqual(await go(own), { address: "t9" }, "the live host the list names is the chat's own, which the stop ends");
  assert.deepEqual(kinds(own.calls), ["exec node", "stop", "pane.split", "hc label", "pane.swap", "pane.close"]);
});

test("a session with no transcript yet, running or ended, gets a terminal with a fresh claude in its folder, labelled like a resumed one, in the chat's place", async () => {
  for (const end of [null, { kind: "ended", reason: "session-not-found" }, { kind: "missing" }]) {
    const f = fake({ end, sessions: [{ session_id: OTHER, host: "ended" }] });
    assert.deepEqual(await go(f), { address: "t9" }, JSON.stringify(end));
    assert.deepEqual(kinds(f.calls), ["exec node", ...(end ? [] : ["stop"]), "pane.split", "hc label", "pane.swap", "pane.close"]);
    assert.deepEqual(f.calls.find(([, name]) => name === "pane.split")[2], { direction: "right", pane: "chat1", argv: ["/bin/sh", "-c", claudeLine(null), "sh", "/work/demo", ID] });
    assert.deepEqual(f.calls.find(([kind, args]) => kind === "hc" && args[0] === "label")[1], labelArgs("t9", ID));
  }
  const remote = fake({ machine: "vps", sessions: [] });
  assert.deepEqual(await go(remote), { address: "vps/t9" });
  assert.deepEqual(remote.calls.find(([, name]) => name === "pane.split")[2], splitArgs({ id: ID, resume: false, pane: "vps/chat3", cwd: "/home/me/site" }));
});

test("a split Herdr refuses reports its reason and closes nothing, and a terminal Herdr never shows in the tab closes nothing", async () => {
  const refused = fake({ end: { kind: "ended" }, refuse: { "pane.split": "layout unavailable" } });
  assert.deepEqual(await go(refused), { failure: "split", reason: "layout unavailable" });
  assert.deepEqual(kinds(refused.calls), ["exec node"]);
  const unseen = fake({ end: { kind: "ended" }, shows: Infinity });
  assert.deepEqual(await go(unseen), { failure: "shown" });
  assert.ok(unseen.clock() >= SHOW_WAIT_MS);
  assert.deepEqual(kinds(unseen.calls), ["exec node", "pane.split"]);
});

test("a terminal the split started but Herdr shows in no pane within the wait is found by its marked argv and ended, so it never resumes the session beside the chat", async () => {
  const late = fake({ end: { kind: "ended" }, shows: Infinity, late: 3 });
  assert.deepEqual(await go(late), { failure: "shown", address: "t9", ended: true });
  assert.deepEqual(late.calls.filter(([kind]) => kind === "hc"), [["hc", killArgs("t9")]]);
  const stuck = fake({ end: { kind: "ended" }, shows: Infinity, late: 3, kill: { code: 1, stdout: "", stderr: "no" } });
  assert.deepEqual(await go(stuck), { failure: "shown", address: "t9", ended: false });
  const remote = fake({ machine: "vps", end: { kind: "ended" }, shows: Infinity, late: 3 });
  assert.deepEqual(await go(remote), { failure: "shown", address: "vps/t9", ended: true });
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "hc"), [["hc", killArgs("vps/t9")]]);
});

test("a switch refuses before the stop while Claude Code runs in a live terminal labelled or marked for the session, as after a shown or swap outcome", async () => {
  const labelled = { address: "t5", ...RUNNING, labels: { "agent-chat.terminal": ID } };
  const marked = { address: "t6", ...RUNNING, argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID] };
  for (const entry of [labelled, marked]) {
    const f = fake({ listed: [entry] });
    assert.deepEqual(await go(f), { failure: "terminal", address: entry.address }, entry.address);
    assert.deepEqual(f.calls, []);
  }
  for (const entry of [{ ...labelled, state: "exited" }, { ...marked, argv: ["/bin/zsh", "-c", "x", "sh", "/work/demo", ID] }, { ...labelled, labels: { "agent-chat.terminal": OTHER } }]) {
    const f = fake({ listed: [entry] });
    assert.deepEqual(await go(f), { address: "t9" }, JSON.stringify(entry));
  }
  const hc = async () => OK;
  assert.equal(await switchTerminal([labelled], ID, hc), "t5");
  assert.equal(await switchTerminal(null, ID, hc), null);
});

test("a labelled, marked terminal whose foreground is a login shell, as after Chat parked it, holds nothing, and one where Herdr cannot tell still holds the session", async () => {
  const parked = { address: "t5", state: "live", labels: { "agent-chat.terminal": ID }, argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID] };
  for (const entry of [parked, { ...parked, ...SHELL }]) {
    const f = fake({ listed: [entry] });
    assert.deepEqual(await go(f), { address: "t9" }, JSON.stringify(entry));
    assert.ok(!f.calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  }
  const unknown = async (args) => (args[0] === "get" ? OK : null);
  assert.equal(await switchTerminal([parked], ID, unknown), "t5");
});

test("a parked terminal of the session that was live before the split is never taken for the switch's late terminal, so it is never killed", async () => {
  const parked = { address: "t5", ...SHELL, labels: { "agent-chat.terminal": ID }, argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID] };
  const f = fake({ end: { kind: "ended" }, shows: Infinity, listed: [parked] });
  assert.deepEqual(await go(f), { failure: "shown" });
  assert.deepEqual(kinds(f.calls), ["exec node", "pane.split"]);
});

test("a late marked terminal at an address off the session's machine is never killed, on this computer or on a remote machine", async () => {
  const local = fake({ end: { kind: "ended" }, shows: Infinity, late: 3, address: "vps/t9" });
  assert.deepEqual(await go(local), { failure: "shown", address: "vps/t9", ended: false });
  assert.deepEqual(local.calls.filter(([kind]) => kind === "hc"), []);
  const remote = fake({ machine: "vps", end: { kind: "ended" }, shows: Infinity, late: 3, address: "t9" });
  assert.deepEqual(await go(remote), { failure: "shown", address: "t9", ended: false });
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "hc"), []);
});

test("the switch takes only the one new pane of the chat's tab as its own, so a second new pane there is closed and labelled by nobody", async () => {
  const two = fake({ end: { kind: "ended" }, extra: { pane: "user1", terminal: "t7" } });
  assert.deepEqual(await go(two), { failure: "shown" });
  assert.deepEqual(kinds(two.calls), ["exec node", "pane.split"]);
  assert.ok(two.panes().some((p) => p.pane === "user1"));
});

test("a terminal whose Claude Code exits at once, or never starts, is closed with its pane through Herdr, and the chat is neither swapped nor closed", async () => {
  const exited = fake({ end: { kind: "ended" }, program: SHELL });
  assert.deepEqual(await go(exited), { failure: "claude", address: "t9", ended: true });
  assert.ok(exited.clock() >= CLAUDE_WAIT_MS);
  assert.deepEqual(exited.calls.filter(([kind]) => kind === "run").slice(1), [["run", "pane.close", { pane: "new1" }]]);
  assert.deepEqual(exited.panes().map((p) => p.pane), ["chat1", "other"]);
  const dead = fake({ end: { kind: "ended" }, program: { state: "finished" } });
  assert.deepEqual(await go(dead), { failure: "claude", address: "t9", ended: true });
  assert.ok(!kinds(dead.calls).includes("pane.swap"));
  const slow = fake({ end: { kind: "ended" }, starts: 20 });
  assert.deepEqual(await go(slow), { address: "t9" }, "a shell that reads gone before claude starts is waited out");
  assert.deepEqual(slow.calls.filter(([kind]) => kind === "hc").slice(1, 2), [["hc", ["get", "--json", "t9"]]]);
});

test("when Herdr refuses to close the new pane, the switch ends its own terminal with hc kill, and says when that fails too", async () => {
  const killed = fake({ end: { kind: "ended" }, program: SHELL, refuse: { "pane.close": NEW_ONLY } });
  assert.deepEqual(await go(killed), { failure: "claude", address: "t9", ended: true });
  assert.deepEqual(killed.calls.at(-1), ["hc", killArgs("t9")]);
  for (const kill of [{ code: 1, stdout: "", stderr: "no such terminal" }, new Error("hc missing")]) {
    const kept = fake({ end: { kind: "ended" }, program: SHELL, refuse: { "pane.close": NEW_ONLY }, kill });
    assert.deepEqual(await go(kept), { failure: "claude", address: "t9", ended: false });
  }
  const remote = fake({ machine: "vps", program: SHELL, end: { kind: "ended" }, refuse: { "pane.close": NEW_ONLY } });
  assert.deepEqual(await go(remote), { failure: "claude", address: "vps/t9", ended: true });
  assert.deepEqual(remote.calls.at(-1), ["hc", killArgs("vps/t9")]);
});

test("a label hc refuses ends the new terminal before Claude Code is waited for, and keeps the chat", async () => {
  for (const label of [{ code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "unknown terminal" } }) }, new Error("unknown terminal")]) {
    const f = fake({ end: { kind: "ended" }, label });
    assert.deepEqual(await go(f), { failure: "label", address: "t9", reason: "unknown terminal", ended: true });
    assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "hc label", "pane.close"]);
    assert.deepEqual(f.calls.at(-1), ["run", "pane.close", { pane: "new1" }]);
  }
});

test("a new terminal whose address is not on the session's machine is closed through Herdr and never labelled or killed by that address", async () => {
  const local = fake({ end: { kind: "ended" }, address: "vps/t9" });
  assert.deepEqual(await go(local), { failure: "address", address: "vps/t9", ended: true });
  assert.deepEqual(kinds(local.calls), ["exec node", "pane.split", "pane.close"]);
  const remote = fake({ machine: "vps", end: { kind: "ended" }, address: "t9", refuse: { "pane.close": NEW_ONLY } });
  assert.deepEqual(await go(remote), { failure: "address", address: "t9", ended: false });
  assert.ok(!remote.calls.some(([kind]) => kind === "hc"));
});

test("repeated switches that fail leave no terminal of their own behind", async () => {
  const f = fake({ end: { kind: "ended" }, program: SHELL });
  for (let round = 0; round < 3; round += 1) {
    assert.equal((await go(f)).ended, true);
    assert.deepEqual(f.panes().map((p) => p.pane), ["chat1", "other"]);
  }
});

test("a swap or a close Herdr refuses says so, and a refused swap closes nothing", async () => {
  const swap = fake({ end: { kind: "ended" }, refuse: { "pane.swap": "not in the same tab" } });
  assert.deepEqual(await go(swap), { failure: "swap", address: "t9", reason: "not in the same tab" });
  assert.ok(!kinds(swap.calls).includes("pane.close"));
  const close = fake({ end: { kind: "ended" }, refuse: { "pane.close": (args) => (args.pane === "chat1" ? "busy" : null) } });
  assert.deepEqual(await go(close), { failure: "close", reason: "busy" });
});

test("every failure has its own text, and an unknown one still says the switch failed", () => {
  const outcomes = [
    { failure: "busy" }, { failure: "session" }, { failure: "split", reason: "k" }, { failure: "claude", address: "t9", ended: true },
    { failure: "pane" }, { failure: "attaching" }, { failure: "stop", reason: "write-failed" }, { failure: "running" }, { failure: "host" },
    { failure: "folder" }, { failure: "sessions", cwd: "/work/demo" }, { failure: "alive" },
    { failure: "shown" }, { failure: "shown", address: "t9", ended: true }, { failure: "shown", address: "t9", ended: false }, { failure: "terminal", address: "t5" }, { failure: "address", address: "vps/t9", ended: true }, { failure: "label", address: "t9", reason: "l", ended: true },
    { failure: "swap", address: "t9", reason: "y" }, { failure: "close", reason: "z" }, { failure: "error", reason: "boom" },
  ];
  const texts = outcomes.map((outcome) => switchText(outcome, null));
  assert.equal(new Set(texts).size, texts.length);
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.ok(switchText({ failure: "split", reason: "layout unavailable" }, null).includes("layout unavailable"));
  assert.ok(switchText({ failure: "claude", address: "vps/t9", ended: true }, "vps").includes("vps/t9"));
  assert.notEqual(switchText({ failure: "claude", address: "t9", ended: true }, null), switchText({ failure: "claude", address: "t9", ended: false }, null));
  assert.ok(switchText({ failure: "label", address: "t9", reason: "unknown terminal", ended: false }, null).includes("unknown terminal"));
  assert.ok(switchText({ failure: "sessions", cwd: "/home/me/site" }, "vps").includes("vps"));
  assert.ok(switchText({ failure: "terminal", address: "vps/t5" }, "vps").includes("vps/t5"));
});

const NEW = "9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const ENTRY = { terminal: "t1", pane: "p1", chat: "chat1", machine: null, cwd: "/work/pane" };
const REMOTE_ENTRY = { terminal: "vps/t7", pane: "vps/p3", chat: "vps/chat3", machine: "vps", cwd: "/home/me/site" };

function takeoverFake({ entry = ENTRY, argv = null, claude = "running", record = { protocol: 1, terminal: "t1", session_id: ID, cwd: "/work/demo" }, label = null, own = false, send = OK, exits = true, sessions = [{ session_id: ID, host: "ended" }], listCode = 0, ready = { ok: true, host: HOST } } = {}) {
  const calls = [];
  let clock = 0;
  let running = claude === "running";
  const io = {
    bridge: "/bridge",
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    uuid: () => NEW,
    terminals: () => (claude === "unknown" ? [] : [{ address: entry.terminal, ...(running ? RUNNING : SHELL), ...(argv ? { argv } : {}) }]),
    read: async (path) => {
      calls.push(["read", path]);
      return record ? JSON.stringify(record) : null;
    },
    exec: async (command, args, options) => {
      calls.push(["exec", command, args, options]);
      return { code: listCode, stdout: JSON.stringify({ sessions }), stderr: "" };
    },
    hc: async (args) => {
      calls.push(["hc", args]);
      if (args[0] === "get") return claude === "unknown" ? { code: 0, stdout: "{}", stderr: "" } : { code: 0, stdout: JSON.stringify({ state: "live", pid: 10, foreground: { pid: own ? 10 : 11 }, labels: label ? { "agent-chat.terminal": label } : {} }), stderr: "" };
      if (args[0] === "send" && send.code === 0 && exits) running = false;
      return send;
    },
  };
  const shown = [];
  const installer = { ensure: async (machine, show) => {
    calls.push(["ensure", machine]);
    show({ state: "checking" });
    return ready;
  } };
  return { calls, shown, run: () => switchToChat({ entry, installer, io, show: (patch) => shown.push(patch) }) };
}

const sends = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "send").map(([, args]) => args);
const lists = (calls) => calls.filter(([kind]) => kind === "exec").map(([, command, args, options]) => [command, args, options]);

test("switchToChat types /exit into the idle Claude Code, waits until it ends, and resumes the terminal's own session from the bridge record in that record's folder", async () => {
  const f = takeoverFake();
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/demo", resume: true }, made: false });
  assert.deepEqual(sends(f.calls), [exitArgs("t1")]);
  assert.deepEqual(f.calls.filter(([kind]) => kind === "read"), [["read", "/bridge/sessions/t1.json"]]);
  assert.deepEqual(lists(f.calls), [["node", [HOST, "sessions", "--cwd", "/work/demo"], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  assert.ok(f.shown.some((patch) => patch.exiting === true));
  assert.ok(f.shown.some((patch) => patch.starting === true));
  assert.ok(f.calls.findIndex(([kind]) => kind === "ensure") > f.calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "send"), "nothing starts before Claude Code ends");
});

test("switchToChat starts a fresh chat in the same folder when the terminal's session has no transcript, or the terminal names no session at all", async () => {
  const none = takeoverFake({ sessions: [{ session_id: OTHER, host: "ended" }] });
  assert.deepEqual(await none.run(), { id: NEW, start: { folder: "/work/demo" }, made: false });
  const bare = takeoverFake({ claude: "gone", record: null });
  assert.deepEqual(await bare.run(), { id: NEW, start: { folder: "/work/pane" }, made: false });
  assert.deepEqual(sends(bare.calls), [], "a terminal with no Claude Code gets nothing typed");
});

test("switchToChat takes the session from the terminal's agent-chat.terminal label when the bridge has no record, and reads no bridge record for a remote terminal", async () => {
  const labelled = takeoverFake({ claude: "gone", record: { protocol: 1, terminal: "t2", session_id: ID, cwd: "/work/demo" }, label: OTHER, sessions: [{ session_id: OTHER, host: "ended" }] });
  assert.deepEqual(await labelled.run(), { id: OTHER, start: { folder: "/work/pane", resume: true }, made: true });
  const remote = takeoverFake({ entry: REMOTE_ENTRY, label: OTHER, sessions: [{ session_id: OTHER, host: "ended" }] });
  assert.deepEqual(await remote.run(), { id: OTHER, start: { folder: "/home/me/site", resume: true }, made: true });
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "read"), []);
  assert.deepEqual(sends(remote.calls), [exitArgs("vps/t7")]);
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "ensure"), [["ensure", "vps"]]);
  assert.deepEqual(lists(remote.calls), [["node", [HOST, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
});

test("switchToChat marks a terminal the switch made, by its session label or its split argv, and no terminal the user started", async () => {
  const marker = takeoverFake({ claude: "gone", record: null, argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID] });
  assert.equal((await marker.run()).made, true);
  for (const argv of [["/bin/zsh", "-l"], ["/bin/sh", "-c", "x", "sh", "/work/demo", "not-a-session"], ["/bin/bash", "-c", "x", "sh", "/work/demo", ID]]) {
    const user = takeoverFake({ claude: "gone", record: null, argv });
    assert.equal((await user.run()).made, false, JSON.stringify(argv));
  }
});

test("closeTerminal closes the made terminal's pane through Herdr first, kills it only on the session's machine when Herdr refuses, and else ends nothing", async () => {
  const io = (refused, kill = OK) => {
    const calls = [];
    return { calls, run: (name, args) => {
      if (refused) throw new Error("no such pane");
      calls.push(["run", name, args]);
    }, hc: async (args) => {
      calls.push(["hc", args]);
      return kill;
    } };
  };
  const herdr = io(false);
  assert.equal(await closeTerminal(ENTRY, herdr), "closed");
  assert.deepEqual(herdr.calls, [["run", "pane.close", { pane: "p1" }]]);
  const local = io(true);
  assert.equal(await closeTerminal(ENTRY, local), "killed");
  assert.deepEqual(local.calls, [["hc", killArgs("t1")]]);
  const remote = io(true);
  assert.equal(await closeTerminal(REMOTE_ENTRY, remote), "killed");
  assert.deepEqual(remote.calls, [["hc", killArgs("vps/t7")]]);
  for (const entry of [{ ...ENTRY, terminal: "vps/t7" }, { ...REMOTE_ENTRY, terminal: "t7" }]) {
    const off = io(true);
    assert.equal(await closeTerminal(entry, off), null);
    assert.deepEqual(off.calls, [], entry.terminal);
  }
  const failed = io(true, { code: 1, stdout: "", stderr: "no" });
  assert.equal(await closeTerminal(ENTRY, failed), null);
});

test("retaking renews a terminal's taking mark once it is SWITCH_MS old, and leaves a newer mark alone", () => {
  const now = 500000;
  assert.equal(retaking({ t1: now - SWITCH_MS + 1 }, "t1", now), null);
  assert.deepEqual(retaking({ t1: now - SWITCH_MS, "vps/t7": now - 5, old: now - SWITCHING_MS }, "t1", now), { t1: now, "vps/t7": now - 5 });
  assert.deepEqual(retaking(null, "t1", now), { t1: now });
});

test("switchToChat refuses with working when Claude Code is not idle, with alone when Claude Code is the terminal's own program, and with unknown when Herdr cannot tell, and starts nothing", async () => {
  const busy = takeoverFake({ send: { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" } });
  assert.deepEqual(await busy.run(), { refused: "working" });
  assert.deepEqual(sends(busy.calls), [exitArgs("t1")]);
  const alone = takeoverFake({ own: true });
  assert.deepEqual(await alone.run(), { refused: "alone" });
  assert.deepEqual(sends(alone.calls), []);
  const unknown = takeoverFake({ claude: "unknown" });
  assert.deepEqual(await unknown.run(), { refused: "unknown" });
  assert.deepEqual(sends(unknown.calls), []);
  for (const f of [busy, alone, unknown]) {
    assert.deepEqual(lists(f.calls), []);
    assert.deepEqual(f.calls.filter(([kind]) => kind === "ensure"), []);
  }
});

test("switchToChat refuses when Claude Code does not end within the wait, when /exit cannot be typed, when a host runs the session, or when no folder is known, and fails with the list or the install", async () => {
  const slow = takeoverFake({ exits: false });
  assert.deepEqual(await slow.run(), { refused: "exit" });
  const blocked = takeoverFake({ send: { code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "blocked" } }) } });
  assert.deepEqual(await blocked.run(), { failure: "exit", reason: "blocked" });
  assert.deepEqual(await takeoverFake({ sessions: [{ session_id: ID, host: "alive" }] }).run(), { refused: "alive" });
  assert.deepEqual(await takeoverFake({ record: null, entry: { ...ENTRY, cwd: null } }).run(), { refused: "folder" });
  assert.deepEqual(await takeoverFake({ listCode: 1 }).run(), { failure: "sessions", cwd: "/work/demo" });
  const install = await takeoverFake({ ready: { ok: false, error: "no-node", reason: null } }).run();
  assert.equal(install.failure, "install");
  for (const f of [slow, blocked]) assert.deepEqual(lists(f.calls), []);
});

test("takeTakeover takes the header's fresh, well-formed hand-off for the pane's token, and keeps other fresh ones", () => {
  const now = 100000;
  const good = { ...ENTRY, at: now - 10 };
  const value = { [ID]: good, [OTHER]: { ...REMOTE_ENTRY, at: now - 5 }, [NEW]: { ...ENTRY, at: now - SWITCH_MS }, bad: { ...ENTRY, at: now } };
  assert.equal(TAKEOVER_KEY, "agent-chat.takeover");
  assert.deepEqual(takeTakeover(value, ID, now), { entry: ENTRY, rest: { [OTHER]: value[OTHER] } });
  assert.deepEqual(takeTakeover(value, NEW, now).entry, null);
  for (const broken of [{ chat: "" }, { terminal: null }, { pane: 3 }, { machine: "" }, { cwd: 5 }, { at: now + 1 }]) assert.equal(takeTakeover({ [ID]: { ...good, ...broken } }, ID, now).entry, null, JSON.stringify(broken));
  assert.deepEqual(takeTakeover(null, ID, now), { entry: null, rest: {} });
});

test("withHosted records the takeover token beside the session, and tookOver finds it again for a restored pane on a live chat pane only", () => {
  const panes = [CHAT];
  const value = withHosted(null, panes, "chat1", ID, null, NEW);
  assert.deepEqual(value, { chat1: { session: ID, machine: null, takeover: NEW } });
  assert.deepEqual(tookOver(value, panes, NEW), { pane: "chat1", id: ID, machine: null });
  assert.equal(tookOver(value, panes, OTHER), null);
  assert.equal(tookOver(value, [], NEW), null);
  assert.equal(tookOver({ chat1: { session: "x", machine: null, takeover: NEW } }, panes, NEW), null);
});

test("each takeover state has its own text in the pane, and the reasons, folder and machine reach it", () => {
  const texts = [
    takeoverText({}, null),
    takeoverText({ exiting: true }, null),
    takeoverText({ starting: true }, null),
    takeoverText({ starting: true, install: { state: "checking" } }, "vps"),
    takeoverText({ failure: "lost" }, null),
    takeoverText({ refused: "working" }, null),
    takeoverText({ refused: "alone" }, null),
    takeoverText({ refused: "exit" }, null),
    takeoverText({ failure: "exit", reason: "terminal is blocked" }, null),
    takeoverText({ refused: "running" }, null),
    takeoverText({ refused: "unknown" }, null),
    takeoverText({ refused: "folder" }, null),
    takeoverText({ refused: "alive" }, null),
    takeoverText({ failure: "sessions", cwd: "/work/demo" }, "vps"),
    takeoverText({ failure: "install", reason: "Node is not installed." }, null),
    takeoverText({ failure: "error", reason: "boom" }, null),
  ];
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.equal(new Set(texts).size, texts.length);
  assert.match(texts[3], /vps/);
  assert.match(texts[8], /terminal is blocked/);
  assert.match(texts[13], /\/work\/demo/);
  assert.match(texts[13], /vps/);
  assert.equal(texts[14], "Node is not installed.");
  assert.match(texts[15], /boom/);
});
