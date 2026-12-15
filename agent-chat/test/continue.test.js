import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT_STEP_MS, EXIT_WAIT_MS, PROMPT_CHARS, SWITCH_LABEL, agoText, claudeState, continueTarget, continueText, exitArgs, exitClaude, findSession, promptLine, recordArgs, shellStays, startOf, switchLabel } from "../mods/agent-chat/continue.js";
import { TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";
import { installText } from "../mods/agent-chat/install.js";

const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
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

function exiting({ states, sent = { code: 0, stdout: "{}", stderr: "" }, sendMs = 0, stays = true, got = null }) {
  const calls = [];
  const replies = Array.isArray(sent) ? [...sent] : null;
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
        if (got instanceof Error) throw got;
        return got;
      }
      clock += sendMs;
      const reply = replies ? replies.shift() : sent;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  const claude = async () => states[Math.min(asked++, states.length - 1)];
  const typed = [];
  return { calls, shown, typed, clock: () => clock, reads: () => asked, run: (terminal = "t1") => exitClaude({ terminal, claude, stays: async () => stays, io, show: (patch) => shown.push(patch), typed: () => typed.push({ at: clock, sends: calls.length, reads: asked }) }) };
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

test("exitClaude reads Claude Code's status when hc's idle condition fails, and refuses with that status, typing nothing more, unless it is done", async () => {
  for (const sent of [MISMATCH, { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "status_mismatch", message: "status_mismatch" } }) }]) {
    for (const status of ["working", "blocked", "idle", "waiting"]) {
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

test("the record script prints sessions/<pid>.json from CLAUDE_CONFIG_DIR as it is, and exits nonzero with nothing printed when that pid has no record", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-record-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "sessions"));
  const record = JSON.stringify({ pid: 4242, sessionId: ID, cwd: "/work/claude", kind: "interactive" });
  writeFileSync(join(dir, "sessions", "4242.json"), record);
  writeFileSync(join(dir, "sessions", "4243.json"), JSON.stringify({ pid: 4243, sessionId: OTHER }));
  const read = (pid) => spawnSync(process.execPath, recordArgs(pid), { env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, encoding: "utf8" });
  const found = read(4242);
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout, record);
  const missing = read(4244);
  assert.notEqual(missing.status, 0);
  assert.equal(missing.stdout, "");
});
