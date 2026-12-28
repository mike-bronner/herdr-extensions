import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { EXIT_STEP_MS, MISE_WAIT_MS, TURN_STEP_MS, EXIT_WAIT_MS, PROMPT_CHARS, SWITCH_LABEL, accountsArgs, agoText, claudeState, continueTarget, continueText, exitArgs, exitClaude, findSession, promptLine, recordArgs, shellIdle, shellStays, transcriptAccount, transcriptArgs, startOf, switchLabel } from "../mods/agent-chat/continue.js";
import { TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";
import { installText } from "../mods/agent-chat/install.js";

const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const NEW_ID = "9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const ROOT = "/Users/me/.config/herdr-app/agent-chat";
const READY = { ok: true, root: ROOT, host: `${ROOT}/host/1.4.0/host.mjs` };
const REMOTE_READY = { ok: true, root: "~/.config/herdr-app/agent-chat", host: ".config/herdr-app/agent-chat/host/1.4.0/host.mjs" };
const SPACES = [{ id: "s1", machine: null }, { id: "vps/s2", machine: "vps" }];
const LOCAL = { terminal: "t1", pane: "p1", machine: null, cwd: "/work/demo" };
const REMOTE = { terminal: "vps/t7", pane: "vps/p3", machine: "vps", cwd: "/home/me/site" };

const entry = (id, host = "ended", first_prompt = `Prompt of ${id}`) => ({ session_id: id, modified_at: 1000, bytes: 10, first_prompt, host, held: false });

function fakes({ sessions = [entry(ID), entry(OTHER)], ready = READY, claude = "gone", listCode = 0 } = {}) {
  const calls = [];
  const io = {
    sleep: async () => {},
    exec: async (command, args, options) => {
      calls.push(["exec", command, args, options]);
      return { code: listCode, stdout: JSON.stringify({ sessions }), stderr: "" };
    },
  };
  const installer = {
    ensure: async (machine, show) => {
      calls.push(["ensure", machine]);
      show({ state: "checking" });
      return ready;
    },
  };
  const shown = [];
  return { calls, shown, args: { installer, io, show: (patch) => shown.push(patch), claude: async () => claude } };
}

test("continueTarget takes the terminal, the pane, the space's machine and an absolute folder, and nothing without a terminal, a pane or a known space", () => {
  assert.deepEqual(continueTarget({ terminal: "t1", pane: "p1", space: "s1", cwd: "/work/demo" }, SPACES), LOCAL);
  assert.deepEqual(continueTarget({ terminal: "vps/t7", pane: "vps/p3", space: "vps/s2", cwd: "/home/me/site" }, SPACES), REMOTE);
  assert.equal(continueTarget({ terminal: "t1", pane: "p1", space: "s1", cwd: "~/demo" }, SPACES).cwd, null);
  assert.equal(continueTarget({ terminal: "t1", pane: "p1", space: "s1", cwd: null }, SPACES).cwd, null);
  assert.deepEqual(continueTarget({ terminal: "t1", pane: "p1", space: "s1", cwd: "/work/demo", replace: true }, SPACES), LOCAL, "the dialog has no replace path");
  for (const request of [null, { pane: "p1", space: "s1" }, { terminal: "t1", space: "s1" }, { terminal: "t1", pane: "p1", space: "gone" }, { terminal: "", pane: "p1", space: "s1" }]) {
    assert.equal(continueTarget(request, SPACES), null, JSON.stringify(request));
  }
});

const SHELL = { key: "shell", name: "zsh", shell: true, agent: false };
const CLAUDE = { key: "claude", name: "Claude Code", shell: false, agent: true };
const UNLISTED = { key: "program", name: "2.1.334", shell: false, agent: false };
const CORE_SHELL = { address: "t1", state: "live", status: null, foreground: { argv: ["/bin/zsh", "-l"], name: "zsh", pid: 7 } };
const CORE_CLAUDE = { address: "t1", state: "live", status: { app: "claude-code", state: "idle" }, foreground: { argv: ["claude"], name: "2.1.334", pid: 8 } };

function core(reply) {
  const calls = [];
  const hc = async (args) => {
    calls.push(args);
    return typeof reply === "function" ? reply(args) : reply;
  };
  return { calls, hc };
}
const answer = (doc, code = 0) => ({ code, stdout: JSON.stringify(doc), stderr: "" });

test("claudeState takes the agent from terminals() when its report or program names one, and asks hc nothing", async () => {
  const cases = [
    [{ address: "t1", state: "live", status: null, report: null, program: SHELL }, "gone", answer(CORE_CLAUDE)],
    [{ address: "t1", state: "live", status: "idle", report: { app: "claude-code", state: "idle" }, program: CLAUDE }, "running", answer(CORE_SHELL)],
    [{ address: "t1", state: "live", report: null, program: CLAUDE }, "running", answer(CORE_SHELL)],
    [{ address: "vps/t7", state: "live", report: { app: "Claude" }, program: UNLISTED }, "running", answer(CORE_SHELL)],
    [{ address: "t1", state: "live", report: { app: "pi" }, program: { ...UNLISTED, key: "pi", agent: true } }, "gone", answer(CORE_CLAUDE)],
    [{ address: "t1", state: "finished", report: { app: "claude-code" }, program: CLAUDE }, "gone", answer(CORE_CLAUDE)],
  ];
  for (const [entry, state, reply] of cases) {
    const { calls, hc } = core(reply);
    assert.equal(await claudeState([{ address: "t9", state: "live", program: SHELL }, entry], entry.address, hc), state, JSON.stringify(entry));
    assert.deepEqual(calls, [], JSON.stringify(entry));
  }
});

test("claudeState asks hc get for the terminal when terminals() names no agent, and reads its state, status app and foreground program", async () => {
  const unnamed = [[], null, [{ address: "t1", state: "live" }], [{ address: "t1", state: "live", report: null, program: UNLISTED }], [{ address: "t2", state: "live", program: CLAUDE }]];
  const cases = [
    [CORE_SHELL, "gone"],
    [CORE_CLAUDE, "running"],
    [{ ...CORE_SHELL, status: { app: "claude-code", state: "working" } }, "running"],
    [{ ...CORE_CLAUDE, status: null }, "running"],
    [{ ...CORE_SHELL, foreground: { argv: ["/usr/bin/nvim"], name: "nvim" } }, "gone"],
    [{ ...CORE_CLAUDE, state: "finished" }, "gone"],
  ];
  for (const terminals of unnamed) {
    for (const [doc, state] of cases) {
      const { calls, hc } = core(answer(doc));
      assert.equal(await claudeState(terminals, "t1", hc), state, JSON.stringify([terminals, doc]));
      assert.deepEqual(calls, [["get", "--json", "t1"]]);
    }
  }
  const remote = core(answer({ ...CORE_SHELL, address: "vps/t7" }));
  assert.equal(await claudeState([], "vps/t7", remote.hc), "gone");
  assert.deepEqual(remote.calls, [["get", "--json", "vps/t7"]]);
});

test("claudeState is unknown only when neither terminals() nor hc get can name the terminal's program", async () => {
  const replies = [
    answer({ error: { kind: "not_found", message: "no terminal" } }, 3),
    answer(CORE_SHELL, 1),
    { code: 0, stdout: "not json", stderr: "" },
    { code: 0, stdout: "[]", stderr: "" },
    answer({ ...CORE_SHELL, state: undefined }),
    answer({ ...CORE_SHELL, foreground: null }),
    answer({ ...CORE_SHELL, foreground: { argv: [], name: "" } }),
    () => Promise.reject(new Error("hc is missing")),
    () => {
      throw new Error("hc threw");
    },
  ];
  for (const reply of replies) {
    const { calls, hc } = core(reply);
    assert.equal(await claudeState([{ address: "t1", state: "live", program: UNLISTED }], "t1", hc), "unknown", String(reply?.stdout ?? reply));
    assert.deepEqual(calls, [["get", "--json", "t1"]]);
  }
  assert.equal(await claudeState([], "t1", undefined), "unknown");
});

test("claudeState reads gone for a terminal that terminals() no longer lists and hc get does not find", async () => {
  for (const reply of [answer({ error: { kind: "not_found", message: "no terminal" } }, 3), { code: 3, stdout: "", stderr: JSON.stringify({ error: { kind: "not_found" } }) }]) {
    const { calls, hc } = core(reply);
    assert.equal(await claudeState([{ address: "t9", state: "live", program: SHELL }], "t1", hc), "gone");
    assert.deepEqual(calls, [["get", "--json", "t1"]]);
  }
  const { hc } = core(answer({ error: { kind: "unavailable", message: "machine offline" } }, 3));
  assert.equal(await claudeState([], "vps/t7", hc), "unknown");
});

test("the pick list holds the sessions of the terminal's folder with their first prompts, marks a live one, and picks none itself", async () => {
  const { calls, args } = fakes({ sessions: [entry(ID, "alive"), entry(OTHER), entry("not-a-uuid")] });
  const found = await findSession({ target: LOCAL, ...args });
  assert.deepEqual(found, { cwd: "/work/demo", sessions: [{ id: ID, title: `Prompt of ${ID}`, at: 1000, alive: true, held: false }, { id: OTHER, title: `Prompt of ${OTHER}`, at: 1000, alive: false, held: false }] });
  assert.deepEqual(calls, [
    ["ensure", null],
    ["exec", "node", [READY.host, "sessions", "--cwd", "/work/demo"], { on: null, timeout: TAIL_TIMEOUT_MS }],
  ]);
});

test("a remote terminal lists its sessions on its own machine with on", async () => {
  const { calls, args } = fakes({ ready: REMOTE_READY });
  const found = await findSession({ target: REMOTE, ...args });
  assert.equal(found.sessions.length, 2);
  assert.deepEqual(calls, [
    ["ensure", "vps"],
    ["exec", "node", [REMOTE_READY.host, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }],
  ]);
});

test("Claude Code in the terminal, or a terminal Herdr cannot read, refuses before the install check and lists nothing", async () => {
  for (const claude of ["running", "unknown"]) {
    const { calls, args } = fakes({ claude });
    assert.deepEqual(await findSession({ target: LOCAL, ...args }), { refused: claude });
    assert.deepEqual(calls, []);
  }
});

test("an install that fails, a terminal with no folder and a sessions call that fails each stop with their own state", async () => {
  const failed = fakes({ ready: { ok: false, error: "no-node", reason: "node: command not found" } });
  const install = await findSession({ target: LOCAL, ...failed.args });
  assert.equal(install.failure, "install");
  assert.match(install.reason, /node: command not found/);
  assert.equal(failed.calls.length, 1);
  const nowhere = fakes();
  assert.deepEqual(await findSession({ target: { ...LOCAL, cwd: null }, ...nowhere.args }), { refused: "folder" });
  assert.ok(!nowhere.calls.some(([kind]) => kind === "exec"));
  const broken = fakes({ listCode: 1 });
  assert.deepEqual(await findSession({ target: LOCAL, ...broken.args }), { cwd: "/work/demo", failure: "sessions" });
});

test("each state of the dialog has its own text, and the folder and machine reach the list texts", () => {
  const texts = [
    continueText({ refused: "running" }, null),
    continueText({ refused: "unknown" }, null),
    continueText({ refused: "folder" }, null),
    continueText({ refused: "alive" }, null),
    continueText({ refused: "target" }, null),
    continueText({ failure: "sessions", cwd: "/work/demo" }, "vps"),
    continueText({ failure: "install", reason: "Node is not installed." }, null),
    continueText({ failure: "error", reason: "boom" }, null),
    continueText({ sessions: [{ id: ID }], cwd: "/work/demo" }, "vps"),
    continueText({ install: { state: "checking" } }, null),
    continueText({}, null),
  ];
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.equal(new Set(texts).size, texts.length);
  assert.match(texts[5], /\/work\/demo/);
  assert.match(texts[5], /vps/);
  assert.equal(texts[6], "Node is not installed.");
  assert.match(texts[7], /boom/);
  assert.equal(texts[9], installText({ state: "checking" }, null));
  assert.equal(continueText({ install: { state: "installing" } }, "vps"), installText({ state: "installing" }, "vps"));
  assert.match(texts[8], /\/work\/demo/);
  assert.match(texts[8], /vps/);
});

test("startOf resumes a picked session in the folder, and starts a fresh session there with a new id when none is picked", () => {
  const uuid = () => OTHER;
  assert.deepEqual(startOf({ id: ID, title: "x", at: 1, alive: false }, "/work/demo", uuid), { id: ID, start: { folder: "/work/demo", resume: true } });
  assert.deepEqual(startOf(null, "/work/demo", uuid), { id: OTHER, start: { folder: "/work/demo" } });
});

function exiting({ states, sent = { code: 0, stdout: "{}", stderr: "" }, sendMs = 0, stays = true, got = null, still = () => true }) {
  const calls = [];
  const replies = Array.isArray(sent) ? [...sent] : null;
  const gets = Array.isArray(got) ? [...got] : null;
  const shown = [];
  let clock = 0;
  let asked = 0;
  const io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    hc: async (args) => {
      calls.push(args);
      if (args[0] === "get") {
        const reply = gets ? (gets.length > 1 ? gets.shift() : gets[0]) : got;
        if (reply instanceof Error) throw reply;
        return reply;
      }
      clock += sendMs;
      const reply = replies ? replies.shift() : sent;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  const claude = async () => states[Math.min(asked++, states.length - 1)];
  const typed = [];
  return { calls, shown, typed, clock: () => clock, reads: () => asked, run: (terminal = "t1") => exitClaude({ terminal, claude, stays: async () => stays, io, show: (patch) => shown.push(patch), typed: () => typed.push({ at: clock, sends: calls.length, reads: asked }), still: () => still(clock) }) };
}

test("exitClaude types /exit into a terminal where Claude Code runs, and waits until it reads gone", async () => {
  const f = exiting({ states: ["running", "running", "running", "gone"] });
  assert.equal(await f.run(), null);
  assert.deepEqual(f.calls, [["send", "--json", "--if", "idle", "t1", "--", "/exit"]]);
  assert.deepEqual(exitArgs("vps/t7"), ["send", "--json", "--if", "idle", "vps/t7", "--", "/exit"]);
  assert.deepEqual(f.shown, [{ exiting: true }]);
  const remote = exiting({ states: ["running", "gone"] });
  await remote.run("vps/t7");
  assert.deepEqual(remote.calls, [exitArgs("vps/t7")]);
});

test("exitClaude types nothing into a terminal with no Claude Code, or one Herdr cannot read, and leaves that to the checks after it", async () => {
  for (const state of ["gone", "unknown"]) {
    const f = exiting({ states: [state] });
    assert.equal(await f.run(), null, state);
    assert.deepEqual(f.calls, [], state);
    assert.deepEqual(f.shown, [], state);
  }
});

test("exitClaude refuses with exit when Claude Code still runs after EXIT_WAIT_MS, and fails with hc's reason when the send fails", async () => {
  const stays = exiting({ states: ["running"] });
  assert.deepEqual(await stays.run(), { refused: "exit" });
  assert.ok(stays.clock() >= EXIT_WAIT_MS);
  const unknown = exiting({ states: ["running", "unknown"] });
  assert.deepEqual(await unknown.run(), { refused: "exit" }, "only gone ends the wait");
  const blocked = exiting({ states: ["running"], sent: { code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "the terminal is blocked" } }) } });
  assert.deepEqual(await blocked.run(), { failure: "exit", reason: "the terminal is blocked" });
  assert.equal(blocked.clock(), 0);
  const thrown = exiting({ states: ["running"], sent: new Error("hc missing") });
  assert.deepEqual(await thrown.run(), { failure: "exit", reason: "hc missing" });
  const onStdout = exiting({ states: ["running"], sent: { code: 2, stdout: JSON.stringify({ error: { kind: "blocked", message: "t1 is blocked (question)" } }), stderr: "" } });
  assert.deepEqual(await onStdout.run(), { failure: "exit", reason: "t1 is blocked (question)" });
});

const MISMATCH = { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch", message: "status_mismatch" } }), stderr: "" };
const statusOf = (status) => answer({ ...CORE_CLAUDE, status: { app: "claude-code", state: status } });

test("exitClaude reads Claude Code's status when hc's idle condition fails, and refuses with that status, typing nothing more, unless it is done, working, blocked or idle", async () => {
  for (const sent of [MISMATCH, { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "status_mismatch", message: "status_mismatch" } }) }]) {
    for (const status of ["unknown", "waiting"]) {
      const f = exiting({ states: ["running", "gone"], sent, got: statusOf(status) });
      assert.deepEqual(await f.run(), { refused: "status", status }, status);
      assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"]], status);
      assert.equal(f.reads(), 1);
      assert.equal(f.clock(), 0);
      assert.deepEqual(f.typed, []);
    }
  }
  const passed = exiting({ states: ["running", "gone"], sent: { code: 0, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" } });
  assert.equal(await passed.run(), null, "only a send that fails is a refusal");
  assert.deepEqual(passed.calls, [exitArgs("t1")]);
});

const SENT = { code: 0, stdout: "{}", stderr: "" };
const sendsOf = (calls) => calls.filter((args) => args[0] === "send");

test("exitClaude waits while Claude Code reports working or blocked, types nothing in that time, and types /exit with the idle condition again every TURN_STEP_MS until hc takes it", async () => {
  assert.equal(TURN_STEP_MS, 500);
  const f = exiting({ states: ["running", "running", "running", "running", "gone"], sent: [MISMATCH, MISMATCH, SENT], got: [statusOf("working"), statusOf("blocked")] });
  assert.equal(await f.run(), null);
  assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1")]);
  assert.deepEqual(f.typed, [{ at: 2 * TURN_STEP_MS, sends: 5, reads: 3 }]);
  assert.deepEqual(f.shown, [{ exiting: true }, { turn: "working" }, { turn: "blocked" }, { turn: null }]);
});

test("exitClaude has no cap on the wait for Claude Code's turn, so a dialog answered after many minutes still ends in /exit", async () => {
  const steps = (10 * 60000) / TURN_STEP_MS;
  const f = exiting({ states: ["running", ...Array(steps).fill("running"), "gone"], sent: [...Array(steps).fill(MISMATCH), SENT], got: statusOf("working") });
  assert.equal(await f.run(), null);
  assert.equal(f.clock(), steps * TURN_STEP_MS);
  assert.equal(sendsOf(f.calls).length, steps + 1);
  assert.ok(sendsOf(f.calls).every((args) => args.includes("--if")), "every send keeps the idle condition");
  assert.equal(f.typed.length, 1);
});

test("exitClaude types /exit with no idle condition once Claude Code reports done after a wait", async () => {
  const f = exiting({ states: ["running", "running", "gone"], sent: [MISMATCH, MISMATCH, SENT], got: [statusOf("working"), statusOf("done")] });
  assert.equal(await f.run(), null);
  assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1", false)]);
  assert.equal(f.shown.at(-1).turn, null);
});

test("exitClaude refuses with called, and types nothing more, when its caller calls the switch off during the wait", async () => {
  for (const at of [0, TURN_STEP_MS]) {
    const f = exiting({ states: ["running"], sent: MISMATCH, got: statusOf("working"), still: (clock) => clock < at + TURN_STEP_MS });
    assert.deepEqual(await f.run(), { refused: "called" }, String(at));
    assert.equal(sendsOf(f.calls).length, at / TURN_STEP_MS + 1, String(at));
    assert.deepEqual(f.typed, []);
  }
  const done = exiting({ states: ["running"], sent: MISMATCH, got: statusOf("done"), still: () => false });
  assert.deepEqual(await done.run(), { refused: "called" }, "a done status sends nothing once the switch is called off");
  assert.deepEqual(sendsOf(done.calls), [exitArgs("t1")]);
  const gone = exiting({ states: ["running", "gone"], sent: MISMATCH, got: statusOf("working"), still: (clock) => clock < TURN_STEP_MS });
  assert.deepEqual(await gone.run(), { refused: "called" }, "a Claude Code that ends during a called-off wait does not go on to the chat");
});

test("exitClaude stops waiting with no further /exit once Claude Code no longer runs in the terminal, and leaves that to the checks after it", async () => {
  for (const state of ["gone", "unknown"]) {
    const f = exiting({ states: ["running", state], sent: MISMATCH, got: statusOf("working") });
    assert.equal(await f.run(), null, state);
    assert.deepEqual(sendsOf(f.calls), [exitArgs("t1")], state);
    assert.deepEqual(f.typed, []);
    assert.deepEqual(f.shown.at(-1), { turn: null });
  }
});

test("exitClaude sends the idle-conditioned /exit once more when its first send is refused but the status read after it says idle, as when the turn ended in between, and refuses with idle when that repeats", async () => {
  const f = exiting({ states: ["running", "running", "gone"], sent: [MISMATCH, SENT], got: statusOf("idle") });
  assert.equal(await f.run(), null);
  assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1")]);
  assert.equal(f.typed.length, 1);
  const stuck = exiting({ states: ["running"], sent: MISMATCH, got: statusOf("idle") });
  assert.deepEqual(await stuck.run(), { refused: "status", status: "idle" });
  assert.deepEqual(sendsOf(stuck.calls), [exitArgs("t1"), exitArgs("t1")]);
  assert.deepEqual(stuck.typed, []);
});

test("exitClaude refuses with the status, and types nothing more, when the status turns unreadable or unknown during the wait", async () => {
  for (const [later, status] of [[answer({ ...CORE_CLAUDE, status: null }), null], [statusOf("unknown"), "unknown"]]) {
    const f = exiting({ states: ["running"], sent: [MISMATCH, MISMATCH], got: [statusOf("working"), later] });
    assert.deepEqual(await f.run(), { refused: "status", status });
    assert.equal(sendsOf(f.calls).length, 2);
    assert.deepEqual(f.typed, []);
  }
});

test("exitClaude sends the idle-conditioned /exit again when the turn ends between a refused send and the status read during the wait, and refuses only when that repeats", async () => {
  const f = exiting({ states: ["running", "running", "running", "gone"], sent: [MISMATCH, MISMATCH, SENT], got: [statusOf("working"), statusOf("idle")] });
  assert.equal(await f.run(), null);
  assert.equal(sendsOf(f.calls).length, 3);
  assert.ok(sendsOf(f.calls).every((args) => args.includes("--if")));
  assert.equal(f.typed.length, 1);
  const stuck = exiting({ states: ["running"], sent: MISMATCH, got: [statusOf("working"), statusOf("idle")] });
  assert.deepEqual(await stuck.run(), { refused: "status", status: "idle" }, "Herdr refusing the idle send while it reports idle does not loop forever");
  assert.equal(sendsOf(stuck.calls).length, 3);
  assert.deepEqual(stuck.typed, []);
});

test("exitClaude refuses with called, and tells its caller nothing was typed, when the switch is called off while a send that then lands is in flight", async () => {
  const f = exiting({ states: ["running"], sent: [MISMATCH, SENT], got: statusOf("working"), sendMs: 600, still: (clock) => clock < 1500 });
  assert.deepEqual(await f.run(), { refused: "called" });
  assert.equal(sendsOf(f.calls).length, 2);
  assert.deepEqual(f.typed, []);
});

test("exitClaude refuses with no status, and types nothing more, when hc get cannot tell Claude Code's status", async () => {
  for (const got of [
    answer({ ...CORE_CLAUDE, status: { app: "claude-code", state: "done" } }, 1),
    answer({ ...CORE_CLAUDE, status: null }),
    answer({ ...CORE_CLAUDE, status: { app: "claude-code" } }),
    answer({ ...CORE_CLAUDE, status: { app: "claude-code", state: 3 } }),
    answer({ ...CORE_CLAUDE, status: { app: "claude-code", state: "" } }),
    { code: 0, stdout: "not json", stderr: "" },
    null,
    new Error("hc is missing"),
  ]) {
    const f = exiting({ states: ["running", "gone"], sent: MISMATCH, got });
    assert.deepEqual(await f.run(), { refused: "status", status: null }, String(got?.stdout ?? got));
    assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"]]);
    assert.deepEqual(f.typed, []);
  }
});

test("exitClaude types /exit with no idle condition into a Claude Code that reports done, and waits until it reads gone", async () => {
  assert.deepEqual(exitArgs("vps/t7", false), ["send", "--json", "vps/t7", "--", "/exit"]);
  const f = exiting({ states: ["running", "running", "gone"], sent: [MISMATCH, { code: 0, stdout: "{}", stderr: "" }], got: statusOf("done"), sendMs: 700 });
  assert.equal(await f.run(), null);
  assert.deepEqual(f.calls, [exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1", false)]);
  assert.deepEqual(f.typed, [{ at: 1400, sends: 3, reads: 1 }]);
  assert.equal(f.clock(), 1400 + EXIT_STEP_MS);
  const stays = exiting({ states: ["running"], sent: [MISMATCH, { code: 0, stdout: "{}", stderr: "" }], got: statusOf("done") });
  assert.deepEqual(await stays.run(), { refused: "exit" });
  const blocked = exiting({ states: ["running"], sent: [MISMATCH, { code: 2, stdout: JSON.stringify({ error: { kind: "blocked", message: "t1 is blocked (question)" } }), stderr: "" }], got: statusOf("done") });
  assert.deepEqual(await blocked.run(), { failure: "exit", reason: "t1 is blocked (question)" });
  assert.deepEqual(blocked.calls, [exitArgs("t1"), ["get", "--json", "t1"], exitArgs("t1", false)]);
  assert.deepEqual(blocked.typed, []);
  const again = exiting({ states: ["running"], sent: [MISMATCH, MISMATCH], got: statusOf("done") });
  assert.equal((await again.run()).failure, "exit", "a second refusal is a failed send, never a third");
  assert.equal(again.calls.length, 3);
});

test("exitClaude starts the exit wait when the send returns, so a send hc holds does not use up the wait", async () => {
  const late = exiting({ states: [...Array((EXIT_WAIT_MS - 5000) / EXIT_STEP_MS).fill("running"), "gone"], sendMs: EXIT_WAIT_MS + 5000 });
  assert.equal(await late.run(), null);
  assert.ok(late.clock() > 2 * EXIT_WAIT_MS - 5000, String(late.clock()));
  const stays = exiting({ states: ["running"], sendMs: EXIT_WAIT_MS + 5000 });
  assert.deepEqual(await stays.run(), { refused: "exit" });
  assert.ok(stays.clock() >= 2 * EXIT_WAIT_MS + 5000, String(stays.clock()));
});

test("exitClaude reads the terminal every EXIT_STEP_MS of 50 ms, and tells its caller once the send returns, before the exit wait", async () => {
  assert.equal(EXIT_STEP_MS, 50);
  const f = exiting({ states: ["running", "running", "running", "gone"], sendMs: 700 });
  assert.equal(await f.run(), null);
  assert.equal(f.clock(), 700 + 2 * EXIT_STEP_MS);
  assert.deepEqual(f.typed, [{ at: 700, sends: 1, reads: 1 }]);
  for (const options of [
    { states: ["gone"] },
    { states: ["unknown"] },
    { states: ["running"], stays: false },
    { states: ["running"], sent: { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" } },
    { states: ["running"], sent: { code: 2, stdout: "", stderr: "blocked" } },
    { states: ["running"], sent: new Error("hc missing") },
  ]) {
    const none = exiting(options);
    await none.run();
    assert.deepEqual(none.typed, [], JSON.stringify(options));
  }
});

test("exitClaude refuses with alone, and types nothing, when the terminal may not stay after the exit", async () => {
  const f = exiting({ states: ["running", "gone"], stays: false });
  assert.deepEqual(await f.run(), { refused: "alone" });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.shown, []);
  const idle = exiting({ states: ["gone"], stays: false });
  assert.equal(await idle.run(), null, "a terminal with no Claude Code needs no exit");
});

test("shellStays holds when hc get shows a process above Claude Code, and fails closed otherwise", async () => {
  const shell = core(answer({ address: "t1", state: "live", pid: 10, foreground: { pid: 11, name: "claude", argv: ["claude"] } }));
  assert.equal(await shellStays("t1", shell.hc), true);
  assert.deepEqual(shell.calls, [["get", "--json", "t1"]]);
  const replies = [
    answer({ address: "t1", state: "live", pid: 10, foreground: { pid: 10, name: "claude", argv: ["claude"] } }),
    answer({ address: "t1", state: "live", pid: 10, foreground: null }),
    answer({ address: "t1", state: "live", foreground: { pid: 11 } }),
    answer({ address: "t1", state: "live", pid: 10, foreground: { pid: 11 } }, 1),
    { code: 0, stdout: "not json", stderr: "" },
    () => Promise.reject(new Error("hc is missing")),
  ];
  for (const reply of replies) {
    const { hc } = core(reply);
    assert.equal(await shellStays("t1", hc), false, String(reply?.stdout ?? reply));
  }
});

test("shellStays holds for a terminal that carries the switch's agent-chat.terminal label, where sh and claude share one pid, and switchLabel reads that label's session id", async () => {
  const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
  assert.equal(SWITCH_LABEL, "agent-chat.terminal");
  const labelled = (labels) => answer({ address: "t1", state: "live", pid: 10, foreground: { pid: 10, name: "claude", argv: ["claude"] }, labels });
  const own = core(labelled({ [SWITCH_LABEL]: ID, "herdr.space": "s1" }));
  assert.equal(await shellStays("t1", own.hc), true);
  assert.equal(await switchLabel("t1", own.hc), ID);
  for (const labels of [{}, { [SWITCH_LABEL]: "" }, { [SWITCH_LABEL]: "x" }, { "agent-chat.session": ID }, null]) {
    const { hc } = core(labelled(labels));
    assert.equal(await shellStays("t1", hc), false, JSON.stringify(labels));
    assert.equal(await switchLabel("t1", hc), null, JSON.stringify(labels));
  }
  assert.equal(await switchLabel("t1", core(() => Promise.reject(new Error("hc is missing"))).hc), null);
});

test("promptLine shows a prompt on one line, cut to PROMPT_CHARS code points, and says when there is none", () => {
  assert.equal(promptLine("Fix\n  the   test"), "Fix the test");
  assert.equal(promptLine("x".repeat(PROMPT_CHARS)), "x".repeat(PROMPT_CHARS));
  assert.equal(promptLine(`${"😀".repeat(PROMPT_CHARS)}z`), `${"😀".repeat(PROMPT_CHARS)}…`);
  assert.equal(promptLine(null), promptLine("   "));
  assert.ok(promptLine(null).length > 0);
});

test("agoText gives the age of a session in minutes, hours or days, and nothing for no time", () => {
  const now = 10 * 86400000;
  const MIN = 60000;
  const HOUR_MS = 60 * MIN;
  const DAY = 24 * HOUR_MS;
  const ago = (ms) => agoText(now - ms, now);
  const count = (text) => Number(text.match(/\d+/)?.[0] ?? NaN);
  const unit = (text) => text.replace(/\d+/, "");
  assert.doesNotMatch(ago(0), /\d/);
  assert.equal(ago(MIN - 1), ago(0));
  assert.equal(agoText(now + MIN, now), ago(0));
  assert.notEqual(ago(MIN), ago(MIN - 1));
  assert.equal(count(ago(MIN)), 1);
  assert.equal(count(ago(5 * MIN)), 5);
  assert.equal(count(ago(HOUR_MS - 1)), 59);
  assert.notEqual(unit(ago(HOUR_MS)), unit(ago(HOUR_MS - 1)));
  assert.equal(count(ago(HOUR_MS)), 1);
  assert.equal(ago(2 * HOUR_MS - 1), ago(HOUR_MS));
  assert.equal(count(ago(DAY - 1)), 23);
  assert.notEqual(unit(ago(DAY)), unit(ago(DAY - 1)));
  assert.equal(count(ago(DAY)), 1);
  assert.equal(ago(2 * DAY - 1), ago(DAY));
  assert.equal(count(ago(2 * DAY)), 2);
  assert.notEqual(unit(ago(MIN)), unit(ago(DAY)));
  assert.equal(agoText(null, now), "");
});

function recordCase(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-record-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  const project = join(base, "project");
  const bin = join(base, "bin");
  for (const dir of [home, project, bin]) mkdirSync(dir);
  const records = (dir, entries) => {
    mkdirSync(join(dir, "sessions"), { recursive: true });
    for (const [pid, record] of Object.entries(entries)) writeFileSync(join(dir, "sessions", `${pid}.json`), JSON.stringify(record));
  };
  const mise = (script, folder = bin) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "mise"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  };
  const read = (pid, cwd = project, env = {}) => {
    const run = spawnSync(process.execPath, recordArgs(pid, cwd), { env: { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home, ...env }, encoding: "utf8" });
    return { status: run.status, stderr: run.stderr, reply: run.stdout ? JSON.parse(run.stdout) : null };
  };
  return { base, home, project, bin, records, mise, read };
}

test("the record script finds sessions/<pid>.json under the account folder mise sets for the terminal's folder, and names that folder", (t) => {
  const c = recordCase(t);
  const account = join(c.base, "claude-work");
  const record = { pid: 4242, sessionId: ID, cwd: "/work/claude", kind: "interactive" };
  c.records(account, { 4242: record });
  c.records(join(c.home, ".claude"), { 4242: { pid: 4242, sessionId: OTHER } });
  const old = new Date(Date.now() - 3600 * 1000);
  utimesSync(join(c.home, ".claude", "sessions", "4242.json"), old, old);
  c.mise(`printf '%s %s' "$PWD" "$*" > '${c.base}/mise-call'\nprintf '{"CLAUDE_CONFIG_DIR": "${account}"}'`);
  const found = c.read(4242);
  assert.equal(found.status, 0, found.stderr);
  assert.deepEqual(found.reply, { dir: account, record });
  assert.equal(readFileSync(join(c.base, "mise-call"), "utf8"), `${c.project} env --json`);
});

test("when several account folders hold a record for the pid, the record script takes the newest, so a stale one left by a crashed Claude Code never hides the live one", (t) => {
  const c = recordCase(t);
  const account = join(c.base, "claude-work");
  const live = { pid: 4242, sessionId: ID, cwd: "/work/live" };
  c.records(account, { 4242: { pid: 4242, sessionId: OTHER, cwd: "/work/stale" } });
  c.records(join(c.home, ".claude"), { 4242: live });
  const old = new Date(Date.now() - 3600 * 1000);
  utimesSync(join(account, "sessions", "4242.json"), old, old);
  c.mise(`printf '{"CLAUDE_CONFIG_DIR": "${account}"}'`);
  assert.deepEqual(c.read(4242).reply, { dir: join(c.home, ".claude"), record: live });
  utimesSync(join(c.home, ".claude", "sessions", "4242.json"), new Date(old - 1000), new Date(old - 1000));
  assert.equal(c.read(4242).reply.dir, account, "the newer record wins whichever folder holds it");
});

function transcriptCase(t) {
  const c = recordCase(t);
  const folder = c.project.replace(/[^a-zA-Z0-9]/g, "-");
  const transcript = (dir, id, ago = 0) => {
    mkdirSync(join(dir, "projects", folder), { recursive: true });
    const path = join(dir, "projects", folder, `${id}.jsonl`);
    writeFileSync(path, "{}\n");
    const at = new Date(Date.now() - ago);
    utimesSync(path, at, at);
  };
  const find = (id, extra = {}) => {
    const run = spawnSync(process.execPath, transcriptArgs(id, c.project), { env: { PATH: `${c.bin}:${dirname(process.execPath)}`, HOME: c.home, ...extra }, encoding: "utf8" });
    return { status: run.status, reply: run.stdout ? JSON.parse(run.stdout) : null };
  };
  return { ...c, folder, transcript, find };
}

test("the transcript script finds the session's transcript in a ~/.claude-* account that neither mise, CLAUDE_CONFIG_DIR nor ~/.claude names, and skips a ~/.claude-* folder with no projects folder", (t) => {
  const c = transcriptCase(t);
  const work = join(c.home, ".claude-work");
  c.transcript(join(c.home, ".claude"), OTHER);
  c.transcript(work, ID, 60_000);
  mkdirSync(join(c.home, ".claude-empty", "sessions"), { recursive: true });
  assert.deepEqual(c.find(ID), { status: 0, reply: { dir: work, id: ID } }, "the exact id wins over a newer transcript of another session");
  assert.deepEqual(c.find(NEW_ID), { status: 1, reply: null }, "no account holds the session");
});

test("the transcript script takes the newest copy of the session across the mise account, CLAUDE_CONFIG_DIR, ~/.claude and ~/.claude-* folders", (t) => {
  const c = transcriptCase(t);
  const mise = join(c.base, "mise-claude");
  const given = join(c.base, "given");
  const extra = join(c.home, ".claude-extra");
  c.mise(`printf '{"CLAUDE_CONFIG_DIR": "${mise}"}'`);
  c.transcript(mise, ID, 40_000);
  c.transcript(given, ID, 30_000);
  c.transcript(join(c.home, ".claude"), ID, 20_000);
  c.transcript(extra, ID, 50_000);
  assert.equal(c.find(ID, { CLAUDE_CONFIG_DIR: given }).reply.dir, join(c.home, ".claude"));
  c.transcript(extra, ID, 0);
  assert.equal(c.find(ID, { CLAUDE_CONFIG_DIR: given }).reply.dir, extra);
  c.transcript(given, ID, -10_000);
  assert.equal(c.find(ID, { CLAUDE_CONFIG_DIR: given }).reply.dir, given);
  c.transcript(mise, ID, -20_000);
  assert.equal(c.find(ID, { CLAUDE_CONFIG_DIR: given }).reply.dir, mise);
});

test("the transcript script names a long folder's project folder as the host's sessions does, so both find the same transcript", (t) => {
  const c = recordCase(t);
  const deep = join(c.project, ...Array(6).fill("a-very-long-folder-name-for-the-project-path"));
  mkdirSync(deep, { recursive: true });
  let hash = 0;
  for (let index = 0; index < deep.length; index++) hash = ((hash << 5) - hash + deep.charCodeAt(index)) | 0;
  const name = deep.replace(/[^a-zA-Z0-9]/g, "-");
  assert.ok(name.length > 200);
  const account = join(c.home, ".claude-work");
  mkdirSync(join(account, "projects", `${name.slice(0, 200)}-${Math.abs(hash).toString(36)}`), { recursive: true });
  writeFileSync(join(account, "projects", `${name.slice(0, 200)}-${Math.abs(hash).toString(36)}`, `${ID}.jsonl`), `${JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content: "hello" } })}\n`);
  const run = spawnSync(process.execPath, transcriptArgs(ID, deep), { env: { PATH: `${c.bin}:${dirname(process.execPath)}`, HOME: c.home }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run.stdout), { dir: account, id: ID });
  const host = join(dirname(new URL(import.meta.url).pathname), "..", "mods", "agent-chat", "host", "host.mjs");
  const listed = spawnSync(process.execPath, [host, "sessions", "--cwd", deep, "--config-dir", account], { env: { PATH: dirname(process.execPath), HOME: c.home }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(listed.stdout).sessions.map((session) => session.session_id), [ID]);
});

function accountsCase(t) {
  const c = recordCase(t);
  const list = (folder, env = {}) => {
    const run = spawnSync(process.execPath, accountsArgs(folder), { env: { PATH: `${c.bin}:${dirname(process.execPath)}`, HOME: c.home, ...env }, encoding: "utf8" });
    return run.status === 0 ? JSON.parse(run.stdout) : { status: run.status, stderr: run.stderr };
  };
  return { ...c, list };
}

test("the accounts script names the account mise sets for the project's folder first, then CLAUDE_CONFIG_DIR, ~/.claude and every ~/.claude-* account with a projects folder", (t) => {
  const c = accountsCase(t);
  const mise = join(c.base, "mise-claude");
  const given = join(c.base, "given");
  for (const dir of [mise, given, join(c.home, ".claude"), join(c.home, ".claude-work", "projects"), join(c.home, ".claude-empty", "sessions")]) mkdirSync(dir, { recursive: true });
  c.mise(`printf '{"CLAUDE_CONFIG_DIR": "${mise}"}' ; printf '%s' "$PWD" > '${join(c.base, "mise-at")}'`);
  assert.deepEqual(c.list(c.project, { CLAUDE_CONFIG_DIR: given }), { account: mise, accounts: [mise, given, join(c.home, ".claude"), join(c.home, ".claude-work")] });
  assert.equal(readFileSync(join(c.base, "mise-at"), "utf8"), c.project, "mise runs in the project's folder");
});

test("the accounts script expands a project folder under ~ with the machine's home, and without mise or CLAUDE_CONFIG_DIR the account is ~/.claude", (t) => {
  const c = accountsCase(t);
  mkdirSync(join(c.home, "site"));
  const seen = join(c.base, "mise-at");
  c.mise(`printf '%s' "$PWD" > '${seen}'; exit 1`);
  assert.deepEqual(c.list("~/site"), { account: join(c.home, ".claude"), accounts: [join(c.home, ".claude")] }, "the account a new chat would use is named even before its folder exists");
  assert.equal(readFileSync(seen, "utf8"), join(c.home, "site"));
  mkdirSync(join(c.home, ".claude-work", "projects"), { recursive: true });
  assert.deepEqual(c.list("~").accounts, [join(c.home, ".claude"), join(c.home, ".claude-work")]);
  assert.equal(readFileSync(seen, "utf8"), c.home);
});

test("the accounts script leaves out a CLAUDE_CONFIG_DIR that does not exist unless it is the project's own account", (t) => {
  const c = accountsCase(t);
  mkdirSync(join(c.home, ".claude"));
  assert.deepEqual(c.list(c.project, { CLAUDE_CONFIG_DIR: join(c.base, "missing") }), { account: join(c.base, "missing"), accounts: [join(c.base, "missing"), join(c.home, ".claude")] });
  c.mise(`printf '{"CLAUDE_CONFIG_DIR": "${join(c.home, ".claude")}"}'`);
  assert.deepEqual(c.list(c.project, { CLAUDE_CONFIG_DIR: join(c.base, "missing") }), { account: join(c.home, ".claude"), accounts: [join(c.home, ".claude")] });
});

test("transcriptAccount runs the transcript script on the session's machine for a session id and keeps only a reply that names that id and an absolute folder", async () => {
  const calls = [];
  let reply = { code: 0, stdout: JSON.stringify({ dir: "/x/.claude-work", id: ID }), stderr: "" };
  const io = { exec: async (command, args, options) => {
    calls.push([command, args, options]);
    if (reply instanceof Error) throw reply;
    return reply;
  } };
  assert.equal(await transcriptAccount(ID, "/work/demo", "vps", io), "/x/.claude-work");
  assert.deepEqual(calls, [["node", transcriptArgs(ID, "/work/demo"), { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  for (const bad of [
    { code: 0, stdout: JSON.stringify({ dir: "/x/.claude-work", id: OTHER }), stderr: "" },
    { code: 0, stdout: JSON.stringify({ dir: "x/.claude-work", id: ID }), stderr: "" },
    { code: 0, stdout: JSON.stringify({ dir: "/x/.claude-work", id: "nope" }), stderr: "" },
    { code: 0, stdout: "not json", stderr: "" },
    { code: 1, stdout: "", stderr: "" },
    new Error("exec gone"),
  ]) {
    reply = bad;
    assert.equal(await transcriptAccount(ID, "/work/demo", null, io), null, String(bad.stdout ?? bad.message));
  }
  calls.length = 0;
  assert.equal(await transcriptAccount(ID, "relative", null, io), null);
  for (const id of [null, undefined, "", "not-a-session"]) assert.equal(await transcriptAccount(id, "/work/demo", null, io), null, JSON.stringify(id));
  assert.deepEqual(calls, [], "no session id or a folder that is not absolute runs nothing");
});

test("the record script waits MISE_WAIT_MS for mise, and past its wait it falls back to CLAUDE_CONFIG_DIR, then ~/.claude", (t) => {
  assert.equal(recordArgs(4242, "/work/demo")[4], String(MISE_WAIT_MS));
  assert.equal(MISE_WAIT_MS, 5000);
  assert.equal(recordArgs(4242, "relative")[3], "", "a folder that is not absolute runs no mise");
  const c = recordCase(t);
  const given = join(c.base, "given");
  c.records(given, { 4242: { pid: 4242, sessionId: ID } });
  c.records(join(c.home, ".claude"), { 4243: { pid: 4243, sessionId: OTHER } });
  c.mise(`sleep 5\nprintf '{"CLAUDE_CONFIG_DIR": "/never"}'`);
  const quick = (pid, env) => {
    const args = recordArgs(pid, c.project);
    args[4] = "200";
    const started = Date.now();
    const run = spawnSync(process.execPath, args, { env: { PATH: `${c.bin}:${dirname(process.execPath)}`, HOME: c.home, ...env }, encoding: "utf8" });
    return { reply: run.stdout ? JSON.parse(run.stdout) : null, ms: Date.now() - started };
  };
  const env = quick(4242, { CLAUDE_CONFIG_DIR: given });
  assert.equal(env.reply.dir, given);
  assert.ok(env.ms < 3000, `mise was cut off after its wait, not awaited (${env.ms} ms)`);
  assert.equal(quick(4243, {}).reply.dir, join(c.home, ".claude"));
});

test("the record script falls back to CLAUDE_CONFIG_DIR, then ~/.claude, when mise names no account folder, fails or is absent, and finds mise in ~/.local/bin", (t) => {
  const c = recordCase(t);
  const given = join(c.base, "given");
  c.records(given, { 4242: { pid: 4242, sessionId: ID } });
  c.records(join(c.home, ".claude"), { 4243: { pid: 4243, sessionId: OTHER } });
  assert.equal(c.read(4242, c.project, { CLAUDE_CONFIG_DIR: given }).reply.dir, given, "no mise");
  assert.equal(c.read(4243, c.project, { CLAUDE_CONFIG_DIR: given }).reply.dir, join(c.home, ".claude"), "the record is in ~/.claude only");
  c.mise("exit 1");
  assert.equal(c.read(4242, c.project, { CLAUDE_CONFIG_DIR: given }).reply.dir, given, "mise fails");
  c.mise(`printf '{"PATH": "/x"}'`);
  assert.equal(c.read(4242, c.project, { CLAUDE_CONFIG_DIR: given }).reply.dir, given, "mise sets no CLAUDE_CONFIG_DIR");
  rmSync(join(c.bin, "mise"));
  const local = join(c.base, "local-account");
  c.records(local, { 4242: { pid: 4242, sessionId: ID } });
  c.mise(`printf '{"CLAUDE_CONFIG_DIR": "${local}"}'`, join(c.home, ".local", "bin"));
  assert.equal(c.read(4242, c.project, { CLAUDE_CONFIG_DIR: given }).reply.dir, local, "mise in ~/.local/bin");
});

test("the record script runs no mise without the terminal's folder, skips a record whose pid does not match, and exits nonzero with nothing printed when no folder holds that pid's record", (t) => {
  const c = recordCase(t);
  const account = join(c.base, "claude-work");
  c.records(account, { 4242: { pid: 9999, sessionId: ID } });
  c.records(join(c.home, ".claude"), { 4242: { pid: 4242, sessionId: OTHER } });
  c.mise(`touch '${c.base}/mise-ran'\nprintf '{"CLAUDE_CONFIG_DIR": "${account}"}'`);
  assert.equal(c.read(4242, null).reply.dir, join(c.home, ".claude"));
  assert.equal(existsSync(join(c.base, "mise-ran")), false, "no folder, no mise");
  assert.equal(c.read(4242).reply.dir, join(c.home, ".claude"), "the record whose pid differs is skipped");
  const missing = c.read(4244);
  assert.notEqual(missing.status, 0);
  assert.equal(missing.reply, null);
});

const idleCore = (extra = {}) => ({ address: "t1", state: "live", pid: 10, argv: ["/bin/sh", "-c", "line", "sh", "/work", ID, ""], foreground: { pid: 10, name: "zsh", argv: ["/bin/zsh", "-l"] }, labels: {}, parent: null, ...extra });
const PS_ROWS = ["    1     0 ??       /sbin/launchd", "   10     9 ttys003  -zsh", "   20     1 ttys004  -zsh", "   21    20 ttys004  vim"];
const psOut = (rows = PS_ROWS) => ({ code: 0, stdout: `${rows.join("\n")}\n`, stderr: "" });
function idleWorld({ target = idleCore(), others = [], listed = null, ps = psOut(), address = "t1" } = {}) {
  const calls = [];
  const cores = new Map([[address, target], ...others.map((item) => [item.address, item])]);
  const io = {
    hc: async (args) => {
      calls.push(["hc", args]);
      const found = cores.get(args.at(-1));
      if (typeof found === "function") return found();
      return found ? { code: 0, stdout: JSON.stringify(found), stderr: "" } : { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "not_found" } }) };
    },
    exec: async (...args) => {
      calls.push(["exec", ...args]);
      if (typeof ps === "function") return ps();
      return ps;
    },
    terminals: () => listed ?? [{ address }, ...others.map((item) => ({ address: item.address, state: item.state ?? "live" }))],
  };
  return { io, calls };
}

test("shellIdle holds only for a live bare interactive shell in the foreground of its own terminal, with no other process as its child or on its tty and no live Herdr descendant, and reads ps once on the terminal's machine", async () => {
  const local = idleWorld({ others: [idleCore({ address: "t5", parent: null })] });
  assert.equal(await shellIdle("t1", null, local.io), true);
  assert.deepEqual(local.calls.filter(([kind]) => kind === "exec"), [["exec", "ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "tty=", "-o", "comm="], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  for (const argv of [["-zsh"], ["/bin/bash", "--login"], ["zsh", "-il"], ["fish", "--interactive"]]) {
    assert.equal(await shellIdle("t1", null, idleWorld({ target: idleCore({ foreground: { pid: 10, name: "x", argv } }) }).io), true, JSON.stringify(argv));
  }
  const remote = idleWorld({ address: "vps/t7", target: idleCore({ address: "vps/t7" }) });
  assert.equal(await shellIdle("vps/t7", "vps", remote.io), true);
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "exec")[0][3], { on: "vps", timeout: TAIL_TIMEOUT_MS });
});

test("shellIdle fails closed for a program, a script, a child process, an unreadable or missing field, and a terminal that is not live", async () => {
  const cases = [
    ["Claude Code runs", { target: idleCore({ foreground: { pid: 11, name: "claude", argv: ["claude"] } }) }],
    ["a script with no child", { target: idleCore({ foreground: { pid: 10, name: "bash", argv: ["bash", "job.sh"] } }) }],
    ["a -lc command", { target: idleCore({ foreground: { pid: 10, name: "zsh", argv: ["zsh", "-lc", "sleep 9"] } }) }],
    ["a -c command", { target: idleCore({ foreground: { pid: 10, name: "sh", argv: ["/bin/sh", "-c", "x"] } }) }],
    ["no shell", { target: idleCore({ foreground: { pid: 10, name: "node", argv: ["node"] } }) }],
    ["a child process", { ps: psOut([...PS_ROWS, " 4242    10 ??       node"]) }],
    ["another process on its tty", { ps: psOut([...PS_ROWS, " 4243     1 ttys003  npm"]) }],
    ["its pid not in the table", { ps: psOut(PS_ROWS.filter((row) => !row.includes("ttys003"))) }],
    ["its pid not a shell in the table", { ps: psOut(PS_ROWS.map((row) => row.replace("-zsh", "node"))) }],
    ["ps fails", { ps: { code: 1, stdout: "", stderr: "bad" } }],
    ["ps throws", { ps: () => { throw new Error("no exec"); } }],
    ["no foreground", { target: idleCore({ foreground: null }) }],
    ["no foreground argv", { target: idleCore({ foreground: { pid: 10, name: "zsh" } }) }],
    ["no pid", { target: idleCore({ pid: undefined }) }],
    ["no labels", { target: idleCore({ labels: undefined }) }],
    ["no parent field", { target: idleCore({ parent: undefined }) }],
    ["finished", { target: idleCore({ state: "finished" }) }],
    ["unreadable", { target: () => ({ code: 0, stdout: "not json", stderr: "" }) }],
    ["hc fails", { target: () => Promise.reject(new Error("hc is missing")) }],
  ];
  for (const [name, setup] of cases) {
    const world = idleWorld(setup);
    assert.equal(await shellIdle("t1", null, world.io), false, name);
  }
  assert.equal(await shellIdle("", null, idleWorld().io), false);
});

test("shellIdle fails closed for a terminal with a live Herdr descendant by parent, near or far, and when a parent cannot be read", async () => {
  const child = idleCore({ address: "t5", parent: "t1" });
  assert.equal(await shellIdle("t1", null, idleWorld({ others: [child] }).io), false, "a direct sub-agent");
  const far = [idleCore({ address: "t5", parent: "t6", state: "live" }), idleCore({ address: "t6", parent: "t1", state: "finished" })];
  assert.equal(await shellIdle("t1", null, idleWorld({ others: far, listed: [{ address: "t1" }, { address: "t5", state: "live" }] }).io), false, "a sub-agent of a finished sub-agent");
  const remote = idleWorld({ address: "vps/t7", target: idleCore({ address: "vps/t7" }), others: [idleCore({ address: "vps/t8", parent: "t7" })] });
  assert.equal(await shellIdle("vps/t7", "vps", remote.io), false, "a remote sub-agent whose parent names the bare id");
  assert.equal(await shellIdle("t1", null, idleWorld({ listed: [{ address: "t1" }, { address: "t9" }] }).io), false, "a live terminal whose details cannot be read");
  const loop = [idleCore({ address: "t5", parent: "t6" }), idleCore({ address: "t6", parent: "t5" })];
  assert.equal(await shellIdle("t1", null, idleWorld({ others: loop }).io), false, "a parent loop never settles");
  assert.equal(await shellIdle("t1", null, idleWorld({ listed: "broken" }).io), false, "an unreadable terminal list");
  const finished = idleWorld({ others: [idleCore({ address: "t5", parent: "t1", state: "finished" })] });
  assert.equal(await shellIdle("t1", null, finished.io), true, "a finished sub-agent holds nothing");
  const elsewhere = idleWorld({ others: [idleCore({ address: "vps/t5", parent: "t1" })] });
  assert.equal(await shellIdle("t1", null, elsewhere.io), true, "a terminal on another machine is not a descendant");
});

test("shellIdle is false with no process read for an address that is not on the given machine, a bare shell in the foreground under another pid, and a pid of 0 or 1", async () => {
  const cases = [
    ["a local address with a remote machine", "t1", "vps", {}],
    ["a remote address with no machine", "vps/t7", null, { address: "vps/t7", target: idleCore({ address: "vps/t7" }) }],
    ["a remote address on another machine", "vps/t7", "box", { address: "vps/t7", target: idleCore({ address: "vps/t7" }) }],
    ["another pid in the foreground", "t1", null, { target: idleCore({ foreground: { pid: 11, name: "zsh", argv: ["zsh"] } }) }],
    ["pid 0", "t1", null, { target: idleCore({ pid: 0, foreground: { pid: 0, name: "zsh", argv: ["zsh"] } }) }],
    ["pid 1", "t1", null, { target: idleCore({ pid: 1, foreground: { pid: 1, name: "zsh", argv: ["zsh"] } }) }],
  ];
  for (const [name, address, machine, setup] of cases) {
    const world = idleWorld(setup);
    assert.equal(await shellIdle(address, machine, world.io), false, name);
    assert.deepEqual(world.calls.filter(([kind]) => kind === "exec"), [], name);
  }
});
