import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GONE_MS, backText, claudeBack, closeTerminal, hostGone, hostedElsewhere, retaking, sessionHeld, strandedText, switchNote } from "../mods/agent-chat/switch.js";
import { CLAUDE_WAIT_MS, END_WAIT_MS, HELD_WAIT_MS, HOSTED_KEY, SHOW_WAIT_MS, SWITCHING_KEY, SWITCHING_MS, SWITCH_KEY, SWITCH_MS, SWITCH_STEP_MS, TAKEN_STEP_MS, TAKEOVER_KEY, TAKING_KEY, claudeLine, tookSession, hostedPane, killArgs, labelArgs, splitArgs, switchTerminal, switchText, switchToChat, takeoverText, switchToTerminal, switchingNow, tabOf, takeSwitch, selfHosted, takeTakeover, tookOver, withHosted, withSwitching, withoutSwitching, withoutTaking } from "../mods/agent-chat/switch.js";
import { TURN_STEP_MS, exitArgs, recordArgs, transcriptArgs } from "../mods/agent-chat/continue.js";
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

test("selfHosted records a listed chat pane that has no entry yet, and nothing for a pane with an entry or a pane Herdr does not list as a chat", () => {
  const panes = [CHAT, { pane: "p1", terminal: "t1", tab: "tab1" }];
  assert.deepEqual(selfHosted({}, panes, "chat1", ID, "vps"), { chat1: { session: ID, machine: "vps" } });
  assert.deepEqual(selfHosted(null, panes, "chat1", ID, null), { chat1: { session: ID, machine: null } });
  assert.equal(selfHosted({ chat1: { session: ID, machine: null, takeover: OTHER } }, panes, "chat1", ID, null), null, "a takeover's entry stays as its opener wrote it");
  assert.equal(selfHosted({}, panes, "p1", ID, null), null);
  assert.equal(selfHosted({}, panes, "gone", ID, null), null);
});

test("selfHosted keeps a takeover pane's token in the entry it writes back, so tookOver finds the pane again", () => {
  const value = selfHosted({}, [CHAT], "chat1", ID, "vps", OTHER);
  assert.deepEqual(value, { chat1: { session: ID, machine: "vps", takeover: OTHER } });
  assert.deepEqual(tookOver(value, [CHAT], OTHER), { pane: "chat1", id: ID, machine: "vps" });
});

test("selfHosted replaces a malformed entry for its pane, since the sweep reads a malformed entry as none", () => {
  assert.deepEqual(selfHosted({ chat1: { session: "x", machine: null } }, [CHAT], "chat1", ID, null), { chat1: { session: ID, machine: null } });
  assert.deepEqual(selfHosted({ chat1: null }, [CHAT], "chat1", ID, "vps"), { chat1: { session: ID, machine: "vps" } });
});

test("selfHosted never overwrites a well-formed entry for its pane that names another session, with or without a takeover token", () => {
  assert.equal(selfHosted({ chat1: { session: OTHER, machine: null } }, [CHAT], "chat1", ID, null), null);
  assert.equal(selfHosted({ chat1: { session: OTHER, machine: "vps" } }, [CHAT], "chat1", ID, null, OTHER), null);
  assert.equal(selfHosted({ chat1: { session: OTHER, machine: null, takeover: ID } }, [CHAT], "chat1", ID, "vps", ID), null);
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

test("hostedElsewhere finds a live chat pane other than the given one recorded for the session, also when two record it, and none for its own pane, another session or a pane Herdr no longer lists", () => {
  const panes = [CHAT, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }, { pane: "p1", terminal: "t1", tab: "tab1" }];
  assert.equal(hostedElsewhere({ chat2: { session: ID, machine: null } }, panes, ID, "chat1"), true);
  assert.equal(hostedElsewhere({ chat1: { session: ID }, chat2: { session: ID } }, panes, ID, "chat3"), true);
  assert.equal(hostedElsewhere({ chat1: { session: ID } }, panes, ID, "chat1"), false);
  assert.equal(hostedElsewhere({ chat2: { session: OTHER } }, panes, ID, "chat1"), false);
  assert.equal(hostedElsewhere({ gone: { session: ID }, p1: { session: ID } }, panes, ID, "chat1"), false);
  assert.equal(hostedElsewhere(null, panes, ID, "chat1"), false);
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

test("the switch splits the chat pane to the right with sh in the session's folder and the host's pid, labels the terminal agent-chat.terminal, and the line resumes the session, or starts a new claude under the session's own id", () => {
  assert.deepEqual(splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo", pid: 4242 }), { direction: "right", pane: "chat1", argv: ["/bin/sh", "-c", claudeLine(ID), "sh", "/work/demo", ID, "4242", ""] });
  assert.deepEqual(splitArgs({ id: ID, resume: false, pane: "chat1", cwd: "/work/demo" }), { direction: "right", pane: "chat1", argv: ["/bin/sh", "-c", claudeLine(ID, "--session-id"), "sh", "/work/demo", ID, "", ""] });
  assert.equal(splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo", configDir: "/Users/me/.claude-work" }).argv[7], "/Users/me/.claude-work", "the account folder is the line's fourth argument");
  for (const configDir of ["relative/dir", "", "/bad\nline", 7]) assert.equal(splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo", configDir }).argv[7], "", JSON.stringify(configDir));
  assert.deepEqual(labelArgs("vps/t9", ID), ["label", "--json", "vps/t9", `agent-chat.terminal=${ID}`]);
  assert.deepEqual(killArgs("vps/t9"), ["kill", "--json", "vps/t9"]);
});

function lineRun(argv, base) {
  const record = join(base, "shell.jsonl");
  const shell = join(base, "shell.mjs");
  writeFileSync(shell, `#!${process.execPath}\nimport { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), at: Date.now() }) + "\\n");\n`, { mode: 0o755 });
  const child = spawn(argv[0], argv.slice(1), { env: { PATH: "/usr/bin:/bin", HOME: base, SHELL: shell }, stdio: "ignore" });
  const done = new Promise((resolve) => child.on("exit", resolve));
  const started = () => (existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { done, started };
}

test("the terminal's line starts no Claude Code while the host's pid lives, starts it once that pid has ended, and starts at once with no pid", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "agent-chat-line-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const host = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  t.after(() => host.kill("SIGKILL"));
  const gated = lineRun(splitArgs({ id: ID, pane: "chat1", cwd: base, pid: host.pid }).argv, mkdtempSync(join(base, "gated-")));
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(gated.started(), [], "Claude Code waits while the host runs");
  const ended = Date.now();
  host.kill("SIGKILL");
  await gated.done;
  const [claude, after] = gated.started();
  assert.deepEqual(claude.args, ["-l", "-c", `claude --resume ${ID}`]);
  assert.equal(realpathSync(claude.cwd), realpathSync(base));
  assert.ok(claude.at >= ended, "Claude Code starts only after the host's pid ended");
  assert.ok(claude.at - ended < 1000);
  assert.deepEqual(after.args, ["-l"], "a login shell stays after Claude Code");
  const named = lineRun(splitArgs({ id: ID, resume: false, pane: "chat1", cwd: base }).argv, mkdtempSync(join(base, "named-")));
  await named.done;
  assert.deepEqual(named.started().map((entry) => entry.args), [["-l", "-c", `claude --session-id ${ID}`], ["-l"]]);
});

function accountRun(base, { configDir = null, onPath = true } = {}) {
  const bin = join(base, "bin");
  const local = join(base, ".local", "bin");
  const seen = join(base, "claude.log");
  const shell = join(base, "login.mjs");
  mkdirSync(bin, { recursive: true });
  mkdirSync(local, { recursive: true });
  const claude = `#!/bin/sh\nprintf '%s|%s|%s\\n' "$0" "$CLAUDE_CONFIG_DIR" "$*" >> ${JSON.stringify(seen)}\n`;
  writeFileSync(join(onPath ? bin : local, "claude"), claude, { mode: 0o755 });
  writeFileSync(shell, `#!${process.execPath}\nimport { spawnSync } from "node:child_process";\nconst [flag, c, line] = process.argv.slice(2);\nif (flag === "-l" && c === "-c") process.exit(spawnSync("/bin/sh", ["-c", line], { stdio: "inherit", env: { ...process.env, CLAUDE_CONFIG_DIR: "/from-profile" } }).status ?? 1);\n`, { mode: 0o755 });
  const { argv } = splitArgs({ id: ID, pane: "chat1", cwd: base, configDir });
  const child = spawn(argv[0], argv.slice(1), { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: base, SHELL: shell }, stdio: "ignore" });
  return new Promise((resolve) => child.on("exit", () => resolve(existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean).map((row) => row.split("|")) : [])));
}

test("the terminal's Claude Code runs with the account folder the switch passes, even when the login shell's profile sets another, and keeps the profile's account when the switch passes none", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "agent-chat-account-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const odd = join(base, `two words 'and" $HOME`);
  const passed = await accountRun(mkdtempSync(join(base, "passed-")), { configDir: odd });
  assert.deepEqual(passed.map(([, dir, args]) => [dir, args]), [[odd, `--resume ${ID}`]]);
  const none = await accountRun(mkdtempSync(join(base, "none-")));
  assert.deepEqual(none.map(([, dir, args]) => [dir, args]), [["/from-profile", `--resume ${ID}`]], "with no folder the line changes nothing");
});

test("when the login shell finds no claude, the line's ~/.local/bin/claude runs with the account folder the switch passes, and with none it sets no CLAUDE_CONFIG_DIR", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "agent-chat-account-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const passed = await accountRun(mkdtempSync(join(base, "passed-")), { configDir: "/Users/me/.claude-work", onPath: false });
  assert.deepEqual(passed.map(([path, dir, args]) => [path.endsWith("/.local/bin/claude"), dir, args]), [[true, "/Users/me/.claude-work", `--resume ${ID}`]]);
  const none = await accountRun(mkdtempSync(join(base, "none-")), { onPath: false });
  assert.deepEqual(none.map(([path, dir, args]) => [path.endsWith("/.local/bin/claude"), dir, args]), [[true, "", `--resume ${ID}`]], "with no folder the fallback keeps the terminal's own environment, as before");
});

const RUNNING = { state: "live", report: { app: "claude-code" }, program: { key: "claude", shell: false, agent: true } };
const SHELL = { state: "live", report: null, program: { key: "shell", shell: true, agent: false } };
const OK = { code: 0, stdout: "{}", stderr: "" };
const MISMATCH = { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" };
const PID = 4242;

function fake({ beside = null, zoomed = false, machine = null, end = null, ends = 2, endAs = { kind: "ended", reason: "stopped" }, hostAfter = undefined, stopFails = null, host = machine ? REMOTE_HOST : HOST, pid = PID, folder = machine ? "/home/me/site" : "/work/demo", sessions = [{ session_id: ID, host: "ended", held: false }], listCode = 0, address = machine ? "vps/t9" : "t9", shows = 2, starts = 0, program = RUNNING, refuse = {}, label = OK, kill = OK, extra = null, listed = [], late = null, keepZoom = false, configDir = null, listedDir = null } = {}) {
  const calls = [];
  let clock = 0;
  let stopped = null;
  let sleeps = 0;
  let split = null;
  let execs = 0;
  const chatPane = machine ? REMOTE_CHAT : CHAT;
  let panes = [{ ...chatPane, zoomed }, { pane: "other", terminal: "t1", tab: "tab9" }, ...(beside ? [{ pane: beside, terminal: "t2", tab: chatPane.tab, zoomed: false }] : [])];
  let terminals = listed;
  const state = { end, host };
  const chat = {
    end: () => state.end,
    host: () => state.host,
    folder: () => folder,
    pid: () => pid,
    configDir: () => configDir,
    stop: async () => {
      stopped = sleeps;
      calls.push(["stop"]);
      return stopFails;
    },
  };
  const io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      sleeps += 1;
      if (stopped !== null && ends !== null && sleeps - stopped === ends) {
        state.end = endAs;
        if (hostAfter !== undefined) state.host = hostAfter;
      }
      if (split !== null && sleeps - split === shows) panes = [...panes, { pane: "new1", terminal: address, tab: chatPane.tab, zoomed: false }, ...(extra ? [{ ...extra, tab: chatPane.tab }] : [])];
      if (split !== null && sleeps - split === shows + starts) terminals = [{ address, ...program }];
      if (split !== null && late !== null && sleeps - split === late) terminals = [{ address, state: "live", argv: ["/bin/sh", "-c", "x", "sh", folder, ID] }];
    },
    panes: () => panes,
    spaces: () => SPACES,
    terminals: () => terminals,
    exec: async (command, args, options) => {
      calls.push(["exec", command, args, options]);
      const list = typeof sessions === "function" ? sessions(execs++) : sessions;
      if (list === null) return { code: 1, stdout: "", stderr: "unreadable" };
      return { code: listCode, stdout: JSON.stringify({ sessions: list, ...(listedDir === null ? {} : { config_dir: listedDir }) }), stderr: "" };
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
      if (name === "pane.close") {
        const tab = panes.find((p) => p.pane === args.pane)?.tab;
        panes = panes.filter((p) => p.pane !== args.pane);
        if (!keepZoom && panes.filter((p) => p.tab === tab).length === 1) panes = panes.map((p) => (p.tab === tab ? { ...p, zoomed: false } : p));
      }
      if (name === "pane.zoom") {
        const on = !panes.find((p) => p.pane === args.pane)?.zoomed;
        const tab = panes.find((p) => p.pane === args.pane)?.tab;
        panes = panes.map((p) => (p.tab === tab ? { ...p, zoomed: p.pane === args.pane && on } : p));
      }
      if (name === "pane.swap") {
        const a = panes.findIndex((p) => p.pane === args.pane);
        const b = panes.findIndex((p) => p.pane === args.target);
        if (a < 0 || b < 0) throw new Error("no such pane");
        const next = [...panes];
        [next[a], next[b]] = [next[b], next[a]];
        panes = next;
      }
      return null;
    },
  };
  return { calls, chat, io, state, pane: chatPane.pane, machine, clock: () => clock, panes: () => panes };
}

const go = (f, id = ID) => switchToTerminal({ id, machine: f.machine, pane: f.pane, chat: f.chat, io: f.io });
const kinds = (calls) => calls.map(([kind, name]) => (kind === "run" ? name : kind === "hc" ? `hc ${name[0]}` : kind === "exec" ? `exec ${name}` : kind));
const NEW_ONLY = (args) => (args.pane === "new1" ? "pane is busy" : null);
const tabPanes = (f, tab = "tab1") => f.panes().filter((p) => p.tab === tab).map((p) => [p.pane, p.zoomed]);

test("on a running host the switch lists the sessions, splits a terminal gated on the host's pid, zooms it over the chat that is alone in its tab before any stop, labels it, then sends stop, waits for the host to end and for Claude Code, and closes the chat", async () => {
  const f = fake();
  assert.deepEqual(await go(f), { address: "t9" });
  assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "stop", "pane.close"]);
  assert.deepEqual(f.calls[0][2], [HOST, "sessions", "--cwd", "/work/demo"]);
  assert.deepEqual(f.calls[0][3], { on: null, timeout: TAIL_TIMEOUT_MS });
  assert.deepEqual(f.calls.slice(1), [
    ["run", "pane.split", splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo", pid: PID })],
    ["run", "pane.zoom", { pane: "new1" }],
    ["hc", labelArgs("t9", ID)],
    ["stop"],
    ["run", "pane.close", { pane: "chat1" }],
  ]);
  assert.deepEqual(tabPanes(f), [["new1", false]]);
});

test("the terminal fills the chat's place as soon as Herdr shows it, before the host is stopped or has ended", async () => {
  const f = fake({ ends: 40 });
  let seen = null;
  const stop = f.chat.stop;
  f.chat.stop = async () => {
    seen = tabPanes(f);
    return stop();
  };
  assert.deepEqual(await go(f), { address: "t9" });
  assert.deepEqual(seen, [["chat1", false], ["new1", true]]);
  const beside = fake({ beside: "user1", ends: 40 });
  const stopBeside = beside.chat.stop;
  beside.chat.stop = async () => {
    seen = tabPanes(beside);
    return stopBeside();
  };
  assert.deepEqual(await go(beside), { address: "t9" });
  assert.deepEqual(seen, [["new1", false], ["user1", false], ["chat1", false]], "the terminal takes the chat's slot, and the chat waits beside it");
});

test("each wait of the switch to a terminal reads Herdr's and the chat's state every SWITCH_STEP_MS of 50 ms", async () => {
  assert.equal(SWITCH_STEP_MS, 50);
  const f = fake({ ends: 3, shows: 2, starts: 4 });
  assert.deepEqual(await go(f), { address: "t9" });
  assert.equal(f.clock(), 6 * SWITCH_STEP_MS);
});

test("a chat beside other panes swaps the terminal into its slot with no zoom, and a zoomed chat hands its zoom to the terminal", async () => {
  const beside = fake({ beside: "user1" });
  assert.deepEqual(await go(beside), { address: "t9" });
  assert.deepEqual(kinds(beside.calls), ["exec node", "pane.split", "pane.swap", "hc label", "stop", "pane.close"]);
  assert.deepEqual(beside.calls.find(([, name]) => name === "pane.swap")[2], { pane: "new1", target: "chat1" });
  assert.deepEqual(tabPanes(beside), [["new1", false], ["user1", false]]);
  const zoomed = fake({ beside: "user1", zoomed: true });
  assert.deepEqual(await go(zoomed), { address: "t9" });
  assert.deepEqual(zoomed.calls.filter(([kind]) => kind === "run"), [
    ["run", "pane.split", splitArgs({ id: ID, pane: "chat1", cwd: "/work/demo", pid: PID })],
    ["run", "pane.zoom", { pane: "new1" }],
    ["run", "pane.close", { pane: "chat1" }],
  ]);
  assert.deepEqual(tabPanes(zoomed), [["user1", false], ["new1", true]]);
});

test("a terminal that Herdr leaves zoomed after the chat closes in a tab where the chat was alone is unzoomed, so the tab looks as before, and a zoomed chat's terminal keeps its zoom", async () => {
  const alone = fake({ keepZoom: true });
  assert.deepEqual(await go(alone), { address: "t9" });
  assert.deepEqual(alone.calls.at(-1), ["run", "pane.zoom", { pane: "new1" }]);
  assert.deepEqual(tabPanes(alone), [["new1", false]]);
  const zoomed = fake({ keepZoom: true, zoomed: true });
  assert.deepEqual(await go(zoomed), { address: "t9" });
  assert.deepEqual(zoomed.calls.at(-1), ["run", "pane.close", { pane: "chat1" }]);
  assert.deepEqual(tabPanes(zoomed), [["new1", true]]);
});

test("a remote session splits the chat pane in its own tab, which Herdr keeps on that machine, and labels the terminal by its machine address", async () => {
  const f = fake({ machine: "vps" });
  assert.deepEqual(await go(f), { address: "vps/t9" });
  assert.deepEqual(f.calls[0].slice(2), [[REMOTE_HOST, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]);
  assert.deepEqual(f.calls.slice(1), [
    ["run", "pane.split", splitArgs({ id: ID, pane: "vps/chat3", cwd: "/home/me/site", pid: PID })],
    ["run", "pane.zoom", { pane: "new1" }],
    ["hc", labelArgs("vps/t9", ID)],
    ["stop"],
    ["run", "pane.close", { pane: "vps/chat3" }],
  ]);
});

test("the switch starts the terminal's Claude Code under the account folder the chat's host recorded, else the one sessions names for the folder, else none, on this computer and on a remote machine", async () => {
  const folderOf = async (options) => {
    const f = fake(options);
    assert.ok((await go(f)).address, JSON.stringify(options));
    return f.calls.find(([, name]) => name === "pane.split")[2].argv[7];
  };
  assert.equal(await folderOf({ configDir: "/Users/me/.claude-work", listedDir: "/Users/me/.claude" }), "/Users/me/.claude-work", "the host's own account wins over the folder's");
  for (const configDir of [null, "", "relative/dir", "/bad\nline", 7]) assert.equal(await folderOf({ configDir, listedDir: "/Users/me/.claude" }), "/Users/me/.claude", JSON.stringify(configDir));
  assert.equal(await folderOf({ listedDir: "relative/dir" }), "");
  assert.equal(await folderOf({}), "", "an older host that names no account leaves the line as it was");
  assert.equal(await folderOf({ machine: "vps", configDir: "/home/me/.claude-work", listedDir: "/home/me/.claude" }), "/home/me/.claude-work");
  assert.equal(await folderOf({ machine: "vps", listedDir: "/home/me/.claude" }), "/home/me/.claude");
});

test("the id the switch gets is the one it resumes and checks for a live host, as after a /clear", async () => {
  const f = fake({ end: { kind: "ended" }, sessions: [{ session_id: OTHER, host: "ended", held: false }, { session_id: ID, host: "alive", held: false }] });
  assert.deepEqual(await go(f, OTHER), { address: "t9" });
  assert.deepEqual(f.calls.find(([, name]) => name === "pane.split")[2], splitArgs({ id: OTHER, pane: "chat1", cwd: "/work/demo" }));
  const alive = fake({ end: { kind: "ended" }, sessions: [{ session_id: ID, host: "ended", held: false }, { session_id: OTHER, host: "alive", held: false }] });
  assert.deepEqual(await go(alive, OTHER), { failure: "alive" });
});

test("an id that is not a session id starts nothing", async () => {
  for (const id of [null, "", "x; rm -rf /"]) {
    const f = fake();
    assert.deepEqual(await go(f, id), { failure: "session" });
    assert.deepEqual(f.calls, []);
  }
});

test("a host that has already ended, or that Herdr found missing, gets no stop and a terminal with no pid to wait for", async () => {
  for (const kind of ["ended", "missing"]) {
    const f = fake({ end: { kind } });
    assert.deepEqual(await go(f), { address: "t9" }, kind);
    assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "pane.close"], kind);
    assert.equal(f.calls.find(([, name]) => name === "pane.split")[2].argv[6], "", kind);
  }
});

test("a running host whose pid the chat does not know opens no terminal and stops nothing", async () => {
  for (const pid of [null, 0, 1, -5, 3.5, "4242"]) {
    const f = fake({ pid });
    assert.deepEqual(await go(f), { failure: "host" }, String(pid));
    assert.deepEqual(f.calls, [], String(pid));
  }
});

test("a host that has not ended when the wait runs out keeps its gated terminal, closes the chat and says so, so the chat never comes back by itself", async () => {
  const f = fake({ ends: null });
  assert.deepEqual(await go(f), { address: "t9", note: "running" });
  assert.ok(f.clock() >= END_WAIT_MS);
  assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "stop", "pane.close"]);
  assert.deepEqual(f.calls.at(-1), ["run", "pane.close", { pane: "chat1" }]);
  assert.deepEqual(tabPanes(f).map(([pane]) => pane), ["new1"]);
  assert.ok(!f.calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  const beside = fake({ beside: "user1", zoomed: true, ends: null });
  assert.deepEqual(await go(beside), { address: "t9", note: "running" });
  assert.deepEqual(tabPanes(beside).map(([pane]) => pane).sort(), ["new1", "user1"]);
});

test("a stop whose end never reaches the chat's feed hands over once the host's process is gone, keeping the terminal and closing the chat", async () => {
  const f = fake({ ends: null });
  let probes = 0;
  f.chat.gone = async () => (probes += 1) > 2;
  assert.deepEqual(await go(f), { address: "t9" });
  assert.equal(f.chat.end(), null);
  assert.ok(f.clock() < END_WAIT_MS);
  assert.deepEqual(tabPanes(f).map(([pane]) => pane), ["new1"]);
  assert.ok(!f.calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  const failing = fake({ ends: null });
  failing.chat.gone = async () => {
    throw new Error("probe failed");
  };
  assert.deepEqual(await go(failing), { address: "t9", note: "running" });
  assert.deepEqual(tabPanes(failing).map(([pane]) => pane), ["new1"]);
});

test("hostGone counts a host's process as gone only when a probe on its machine runs and reports that no such process lives", async () => {
  const calls = [];
  const exec = (reply) => async (command, args, options) => {
    calls.push([command, args, options]);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const said = (stdout, code = 0) => ({ code, stdout, stderr: "" });
  assert.equal(await hostGone(4242, null, exec(said("gone\n"))), true);
  assert.deepEqual([calls[0][0], calls[0][1].slice(2), calls[0][2]], ["/bin/sh", ["sh", "4242"], { on: null, timeout: GONE_MS }]);
  assert.equal(await hostGone(4242, "vps", exec(said("alive\n"))), false);
  assert.equal(calls[1][2].on, "vps");
  assert.equal(await hostGone(4242, null, exec(said("", 1))), false);
  assert.equal(await hostGone(4242, null, exec(said("gone", 1))), false);
  assert.equal(await hostGone(4242, null, exec(new Error("exec refused"))), false);
  const before = calls.length;
  for (const pid of [null, 1, 0, "4242"]) assert.equal(await hostGone(pid, null, exec(said("gone"))), false);
  assert.equal(calls.length, before);
});

test("the gone probe's line prints gone for a pid with no process and alive for a live one", async () => {
  const line = await new Promise((resolve) => {
    let seen = null;
    hostGone(process.pid, null, async (command, args) => {
      seen = [command, args];
      return { code: 0, stdout: "alive", stderr: "" };
    }).then(() => resolve(seen));
  });
  const run = (pid) => new Promise((resolve) => {
    const child = spawn(line[0], [...line[1].slice(0, 3), String(pid)]);
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", () => resolve(out.trim()));
  });
  assert.equal(await run(process.pid), "alive");
  const ended = spawn("/bin/sh", ["-c", "exit 0"]);
  await new Promise((resolve) => ended.on("close", resolve));
  assert.equal(await run(ended.pid), "gone");
});

test("after the wait, an end of kind mismatch keeps the terminal and notes host, and a chat that loses its host after the stop still opens the terminal", async () => {
  const mismatch = fake({ endAs: { kind: "mismatch", protocol: 2 } });
  assert.deepEqual(await go(mismatch), { address: "t9", note: "host" });
  assert.deepEqual(kinds(mismatch.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "stop", "pane.close"]);
  assert.deepEqual(mismatch.calls.at(-1), ["run", "pane.close", { pane: "chat1" }]);
  const lost = fake({ hostAfter: null });
  assert.deepEqual(await go(lost), { address: "t9" });
});

test("a stop that does not reach the host keeps the gated terminal, closes the chat and notes the reason, unless the host ended meanwhile", async () => {
  const f = fake({ stopFails: "write-failed" });
  assert.deepEqual(await go(f), { address: "t9", note: "stop", reason: "write-failed" });
  assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "stop", "pane.close"]);
  assert.deepEqual(tabPanes(f).map(([pane]) => pane), ["new1"]);
  const late = fake({ stopFails: "closed" });
  late.chat.stop = async () => {
    late.state.end = { kind: "ended" };
    return "closed";
  };
  assert.deepEqual(await go(late), { address: "t9" });
  const gone = fake({ stopFails: "closed", ends: null });
  gone.chat.gone = async () => true;
  assert.deepEqual(await go(gone), { address: "t9" });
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
  const alive = fake({ end: { kind: "ended" }, sessions: [{ session_id: OTHER, host: "ended", held: false }, { session_id: ID, host: "alive", held: false }] });
  assert.deepEqual(await go(alive), { failure: "alive" });
  assert.deepEqual(kinds(alive.calls), ["exec node"]);
});

test("on a running host, every check that can stop the switch before a terminal opens runs before the split and the stop, so a refusal leaves the host running", async () => {
  const failing = fake({ listCode: 1 });
  assert.deepEqual(await go(failing), { failure: "sessions", cwd: "/work/demo" });
  assert.deepEqual(kinds(failing.calls), ["exec node"]);
  for (const folder of [null, "relative/path"]) {
    const f = fake({ folder });
    assert.deepEqual(await go(f), { failure: "folder" });
    assert.deepEqual(f.calls, []);
  }
  const own = fake({ sessions: [{ session_id: ID, host: "alive", held: false }] });
  assert.deepEqual(await go(own), { address: "t9" }, "the live host the list names is the chat's own, which the stop ends");
});

test("a session with no transcript yet, running or ended, gets a terminal with a fresh claude in its folder, labelled like a resumed one, in the chat's place", async () => {
  for (const end of [null, { kind: "ended", reason: "session-not-found" }, { kind: "missing" }]) {
    const f = fake({ end, sessions: [{ session_id: OTHER, host: "ended", held: false }] });
    assert.deepEqual(await go(f), { address: "t9" }, JSON.stringify(end));
    assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", ...(end ? [] : ["stop"]), "pane.close"]);
    assert.deepEqual(f.calls.find(([, name]) => name === "pane.split")[2], splitArgs({ id: ID, resume: false, pane: "chat1", cwd: "/work/demo", pid: end ? null : PID }));
    assert.deepEqual(f.calls.find(([kind, args]) => kind === "hc" && args[0] === "label")[1], labelArgs("t9", ID));
  }
  const remote = fake({ machine: "vps", sessions: [] });
  assert.deepEqual(await go(remote), { address: "vps/t9" });
  assert.deepEqual(remote.calls.find(([, name]) => name === "pane.split")[2], splitArgs({ id: ID, resume: false, pane: "vps/chat3", cwd: "/home/me/site", pid: PID }));
});

test("a split Herdr refuses reports its reason and stops nothing, and a terminal Herdr never shows in the tab stops nothing", async () => {
  const refused = fake({ refuse: { "pane.split": "layout unavailable" } });
  assert.deepEqual(await go(refused), { failure: "split", reason: "layout unavailable" });
  assert.deepEqual(kinds(refused.calls), ["exec node"]);
  const unseen = fake({ shows: Infinity });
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

test("a switch refuses before the split while Claude Code runs in a live terminal labelled or marked for the session, as after a shown or close outcome", async () => {
  const labelled = { address: "t5", ...RUNNING, labels: { "agent-chat.terminal": ID } };
  const marked = { address: "t6", ...RUNNING, argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID, "4242"] };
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
  const two = fake({ extra: { pane: "user1", terminal: "t7" } });
  assert.deepEqual(await go(two), { failure: "shown" });
  assert.deepEqual(kinds(two.calls), ["exec node", "pane.split"]);
  assert.ok(two.panes().some((p) => p.pane === "user1"));
});

test("a terminal the switch cannot confirm Claude Code in after the host ended stays open, is never killed, and the chat still closes with a note", async () => {
  const exited = fake({ end: { kind: "ended" }, program: SHELL });
  assert.deepEqual(await go(exited), { address: "t9", note: "claude" });
  assert.ok(exited.clock() >= CLAUDE_WAIT_MS);
  assert.ok(!exited.calls.some(([kind, name]) => kind === "hc" && name[0] === "kill"));
  assert.deepEqual(exited.calls.filter(([, name]) => name === "pane.close"), [["run", "pane.close", { pane: "chat1" }]]);
  assert.deepEqual(tabPanes(exited).map(([pane]) => pane), ["new1"]);
  const stopped = fake({ program: SHELL });
  assert.deepEqual(await go(stopped), { address: "t9", note: "claude" }, "a host the switch stopped ends the same way");
  const dead = fake({ end: { kind: "ended" }, program: { state: "finished" } });
  assert.deepEqual(await go(dead), { address: "t9", note: "claude" });
  const swapped = fake({ beside: "user1", end: { kind: "ended" }, program: SHELL });
  assert.deepEqual(await go(swapped), { address: "t9", note: "claude" });
  assert.deepEqual(tabPanes(swapped).map(([pane]) => pane).sort(), ["new1", "user1"]);
  const slow = fake({ end: { kind: "ended" }, starts: 20 });
  assert.deepEqual(await go(slow), { address: "t9" }, "a shell that reads gone before claude starts is waited out");
  assert.deepEqual(slow.calls.filter(([kind]) => kind === "hc").slice(1, 2), [["hc", ["get", "--json", "t9"]]]);
});

const SESSION_AT = 1000;
const entry = (extra = {}) => ({ session_id: ID, host: "ended", held: false, modified_at: SESSION_AT, ...extra });
const sessionReads = (f) => f.calls.filter(([kind, , args]) => kind === "exec" && args[1] === "sessions").slice(1);

test("when the session's transcript gains entries after the host ended, the switch counts Claude Code as running in its terminal, keeps it and closes the chat, though Herdr never names Claude Code", async () => {
  for (const end of [null, { kind: "ended" }]) {
    const f = fake({ end, program: SHELL, sessions: (n) => [entry(n >= 3 ? { modified_at: SESSION_AT + 5 } : {})] });
    assert.deepEqual(await go(f), { address: "t9" }, JSON.stringify(end));
    assert.deepEqual(tabPanes(f), [["new1", false]]);
    assert.ok(f.clock() < CLAUDE_WAIT_MS, "the switch ends once the transcript moved, not at the end of the wait");
    assert.ok(!f.calls.some(([kind, name]) => kind === "hc" && name[0] === "kill"));
  }
});

test("a session the host's end left free that a Claude Code process holds afterwards, or whose transcript first shows up after the end, counts as taken", async () => {
  const held = fake({ end: { kind: "ended" }, program: SHELL, sessions: (n) => [entry({ held: n >= 2 })] });
  assert.deepEqual(await go(held), { address: "t9" });
  const fresh = fake({ end: { kind: "ended" }, program: SHELL, sessions: (n) => (n >= 2 ? [entry()] : []) });
  assert.deepEqual(await go(fresh), { address: "t9" });
});

test("while Claude Code is unconfirmed the switch reads the session again at most once per TAKEN_STEP_MS, under the chat's own account folder, and not at all while Herdr shows it running", async () => {
  const f = fake({ end: { kind: "ended" }, program: SHELL, configDir: "/Users/me/.claude-work" });
  const at = [];
  const exec = f.io.exec;
  f.io.exec = async (command, args, options) => {
    if (args[1] === "sessions") at.push(f.clock());
    return exec(command, args, options);
  };
  await go(f);
  const reads = at.slice(1);
  const gaps = reads.slice(1, -1).map((time, n) => time - reads[n]);
  assert.ok(reads.length > 2 && reads.length < CLAUDE_WAIT_MS / SWITCH_STEP_MS / 10, String(reads.length));
  assert.ok(gaps.every((gap) => gap >= TAKEN_STEP_MS), JSON.stringify(gaps));
  assert.ok(sessionReads(f).every(([, , args]) => args.join(" ") === `${HOST} sessions --cwd /work/demo --config-dir /Users/me/.claude-work`));
  const running = fake({ end: { kind: "ended" } });
  await go(running);
  assert.deepEqual(sessionReads(running), [], "a terminal Herdr shows running Claude Code in needs no read");
});

test("no evidence counts when the read after the end fails, or when the session's time or holder cannot be told apart from before", async () => {
  const cases = {
    "the first read fails": (n) => (n === 1 ? null : [entry({ modified_at: SESSION_AT + n })]),
    "the later reads fail": (n) => (n <= 1 ? [entry()] : null),
    "the holder was unknown before": () => [entry({ held: true })],
    "no time before": (n) => [entry(n <= 1 ? { modified_at: null } : { modified_at: SESSION_AT + 5 })],
    "no time after": (n) => [entry(n <= 1 ? {} : { modified_at: null })],
    "an older time": (n) => [entry(n <= 1 ? {} : { modified_at: SESSION_AT - 5 })],
    "the transcript went away": (n) => (n <= 1 ? [entry()] : []),
  };
  for (const [name, sessions] of Object.entries(cases)) {
    const f = fake({ end: { kind: "ended" }, program: SHELL, sessions });
    assert.deepEqual(await go(f), { address: "t9", note: "claude" }, name);
    assert.ok(f.panes().some((p) => p.pane === "new1"), name);
  }
});

test("tookSession takes a newer time, a holder that was free before, or a transcript that was missing before, and nothing from an unread side", () => {
  const before = { id: ID, at: 10, held: false };
  assert.equal(tookSession(before, { ...before, at: 11 }), true);
  assert.equal(tookSession(before, { ...before, held: true }), true);
  assert.equal(tookSession(false, before), true);
  assert.equal(tookSession(before, before), false);
  assert.equal(tookSession(before, { ...before, at: 9 }), false);
  assert.equal(tookSession({ ...before, held: true }, { ...before, held: true }), false);
  assert.equal(tookSession({ ...before, at: null }, { ...before, at: 11 }), false);
  for (const after of [null, false, undefined]) assert.equal(tookSession(before, after), false, String(after));
  for (const base of [null, undefined]) assert.equal(tookSession(base, { ...before, at: 11 }), false, String(base));
});

test("a switch never closes or kills the terminal it opened, also when Herdr would refuse to close that terminal", async () => {
  for (const f of [fake({ ends: null, refuse: { "pane.close": NEW_ONLY } }), fake({ machine: "vps", ends: null, refuse: { "pane.close": NEW_ONLY } })]) {
    assert.equal((await go(f)).note, "running");
    assert.ok(!f.calls.some(([kind, name, args]) => (kind === "hc" && name[0] === "kill") || (kind === "run" && name === "pane.close" && args.pane === "new1")));
    assert.ok(f.panes().some((p) => p.pane === "new1"));
    assert.ok(!f.panes().some((p) => p.pane === f.pane));
  }
});

test("a label hc refuses keeps the new terminal, still stops the host, closes the chat and notes the reason", async () => {
  for (const label of [{ code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "unknown terminal" } }) }, new Error("unknown terminal")]) {
    const f = fake({ label });
    assert.deepEqual(await go(f), { address: "t9", label: "unknown terminal" });
    assert.deepEqual(kinds(f.calls), ["exec node", "pane.split", "pane.zoom", "hc label", "stop", "pane.close"]);
    assert.deepEqual(f.calls.at(-1), ["run", "pane.close", { pane: "chat1" }]);
  }
});

test("a new terminal whose address is not on the session's machine is kept and never labelled or killed by that address, and the host still gets its stop", async () => {
  const local = fake({ address: "vps/t9" });
  const outcome = await go(local);
  assert.equal(outcome.away, true);
  assert.equal(outcome.address, "vps/t9");
  assert.deepEqual(kinds(local.calls).slice(0, 4), ["exec node", "pane.split", "pane.zoom", "stop"]);
  assert.ok(!local.calls.some(([kind, name]) => kind === "hc" && (name[0] === "label" || name[0] === "kill")));
  assert.deepEqual(local.calls.at(-1), ["run", "pane.close", { pane: "chat1" }]);
  const remote = fake({ machine: "vps", end: { kind: "ended" }, address: "t9" });
  assert.equal((await go(remote)).away, true);
  assert.ok(!remote.calls.some(([kind, name]) => kind === "hc" && (name[0] === "label" || name[0] === "kill")));
});

test("a close of the chat Herdr refuses says so, and ends the zoom so the chat beside the terminal is in view", async () => {
  const close = fake({ end: { kind: "ended" }, refuse: { "pane.close": (args) => (args.pane === "chat1" ? "busy" : null) } });
  assert.deepEqual(await go(close), { failure: "close", reason: "busy" });
  assert.deepEqual(close.calls.filter(([, name]) => name === "pane.zoom"), [["run", "pane.zoom", { pane: "new1" }], ["run", "pane.zoom", { pane: "new1" }]]);
  assert.deepEqual(tabPanes(close), [["chat1", false], ["new1", false]]);
});

test("a zoom or swap Herdr refuses leaves the switch to go on and close the chat", async () => {
  const zoom = fake({ refuse: { "pane.zoom": "layout unavailable" } });
  assert.deepEqual(await go(zoom), { address: "t9" });
  assert.deepEqual(tabPanes(zoom).map(([pane]) => pane), ["new1"]);
  const swap = fake({ beside: "user1", refuse: { "pane.swap": "layout unavailable" } });
  assert.deepEqual(await go(swap), { address: "t9" });
  assert.deepEqual(tabPanes(swap).map(([pane]) => pane), ["user1", "new1"]);
});

test("every failure has its own text, and an unknown one still says the switch failed", () => {
  const outcomes = [
    { failure: "busy" }, { failure: "session" }, { failure: "split", reason: "k" },
    { failure: "pane" }, { failure: "attaching" }, { failure: "host" },
    { failure: "folder" }, { failure: "sessions", cwd: "/work/demo" }, { failure: "alive" },
    { failure: "shown" }, { failure: "shown", address: "t9", ended: true }, { failure: "shown", address: "t9", ended: false }, { failure: "terminal", address: "t5" },
    { failure: "close", reason: "z" }, { failure: "error", reason: "boom" },
  ];
  const texts = outcomes.map((outcome) => switchText(outcome, null));
  assert.equal(new Set(texts).size, texts.length);
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.ok(switchText({ failure: "split", reason: "layout unavailable" }, null).includes("layout unavailable"));
  assert.ok(switchText({ failure: "sessions", cwd: "/home/me/site" }, "vps").includes("vps"));
  assert.ok(switchText({ failure: "terminal", address: "vps/t5" }, "vps").includes("vps/t5"));
});

test("each note after a kept terminal has its own text naming the terminal, a label refusal adds its reason, and a clean handover has no note", () => {
  const notes = ["stop", "running", "host", "claude"].map((note) => switchNote({ address: "t9", note, reason: "write-failed" }, null));
  assert.equal(new Set(notes).size, notes.length);
  assert.ok(notes.every((text) => typeof text === "string" && text.includes("t9")));
  assert.ok(switchNote({ address: "t9", note: "stop", reason: "write-failed" }, null).includes("write-failed"));
  assert.ok(switchNote({ address: "t9", label: "unknown terminal" }, null).includes("unknown terminal"));
  assert.ok(switchNote({ address: "t9", label: "unknown terminal", note: "running" }, null).includes("unknown terminal"));
  assert.ok(switchNote({ address: "vps/t9", away: true }, null).includes("vps/t9"));
  assert.equal(switchNote({ address: "t9" }, null), null);
});

const NEW = "9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const ENTRY = { terminal: "t1", pane: "p1", chat: "chat1", machine: null, cwd: "/work/pane" };
const REMOTE_ENTRY = { terminal: "vps/t7", pane: "vps/p3", chat: "vps/chat3", machine: "vps", cwd: "/home/me/site" };

function takeoverFake({ entry = ENTRY, argv = null, claude = "running", label = null, own = false, status = null, send = OK, exits = true, exitMs = 0, recheck = false, sessions = [{ session_id: ID, host: "ended", held: false }], listCode = 0, ready = { ok: true, host: HOST }, ensure = null, record = null, foreground = null, madeThrows = false, runsAgain = false, turn = null, still = () => true, quits = null } = {}) {
  const calls = [];
  const at = [];
  let clock = 0;
  let sentAt = null;
  let gone = 0;
  let threw = 0;
  const running = () => (runsAgain && at.some(([kind]) => kind === "list")) || (claude === "running" && !(exits && sentAt !== null && clock >= sentAt + exitMs) && !(quits !== null && clock >= quits));
  const io = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    uuid: () => NEW,
    terminals: () => {
      if (madeThrows && sentAt !== null && !threw) {
        threw += 1;
        throw new Error("terminals gone");
      }
      if (claude === "unknown" || (recheck && !running() && (gone += 1) > 1)) return [];
      return [{ address: entry.terminal, ...(running() ? RUNNING : SHELL), ...(argv ? { argv } : {}) }];
    },
    exec: async (command, args, options) => {
      calls.push(["exec", command, args, options]);
      if (args[0] === "-e") return typeof record === "function" ? record(args, options) : record ?? { code: 1, stdout: "", stderr: "ENOENT" };
      at.push(["list", clock, running()]);
      return { code: listCode, stdout: JSON.stringify({ sessions: typeof sessions === "function" ? sessions(args) : sessions }), stderr: "" };
    },
    hc: async (args) => {
      calls.push(["hc", args]);
      const now = turn ? turn(clock) : status;
      if (args[0] === "get") return claude === "unknown" ? { code: 0, stdout: "{}", stderr: "" } : { code: 0, stdout: JSON.stringify({ state: "live", pid: 10, status: now && { app: "claude-code", state: now }, foreground: foreground ?? { pid: own ? 10 : 11 }, labels: label ? { "agent-chat.terminal": label } : {} }), stderr: "" };
      const reply = turn ? (args.includes("--if") && now !== "idle" ? MISMATCH : OK) : Array.isArray(send) ? send[sends(calls).length - 1] : send;
      if (args[0] === "send" && reply.code === 0) sentAt = clock;
      return reply;
    },
  };
  const shown = [];
  const installer = { ensure: async (machine, show) => {
    calls.push(["ensure", machine]);
    at.push(["ensure", clock, running()]);
    if (ensure) return ensure();
    show({ state: "checking" });
    return ready;
  } };
  return { calls, at, shown, clock: () => clock, threw: () => threw, run: () => switchToChat({ entry, installer, io, show: (patch) => shown.push(patch), still: () => still(clock, sends(calls).length) }) };
}

const sends = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "send").map(([, args]) => args);
const lists = (calls) => calls.filter(([kind, , args]) => kind === "exec" && args[0] !== "-e").map(([, command, args, options]) => [command, args, options]);
const records = (calls) => calls.filter(([kind, , args]) => kind === "exec" && args[0] === "-e").map(([, command, args, options]) => [command, args, options]);
const ACCOUNT = "/Users/me/.claude-work";
const recordOf = (sessionId, cwd = "/work/claude", pid = 11, dir = ACCOUNT) => ({ code: 0, stdout: JSON.stringify({ dir, record: { pid, sessionId, cwd, kind: "interactive" } }), stderr: "" });

test("switchToChat types /exit into the idle Claude Code, waits until it ends, and resumes the session the terminal's label names in the pane's folder", async () => {
  const f = takeoverFake({ label: ID });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(sends(f.calls), [exitArgs("t1")]);
  assert.deepEqual(lists(f.calls), [["node", [HOST, "sessions", "--cwd", "/work/pane"], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  assert.ok(f.shown.some((patch) => patch.exiting === true));
  assert.ok(f.shown.some((patch) => patch.starting === true));
  assert.ok(f.calls.findIndex(([kind]) => kind === "ensure") > f.calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "send"), "nothing starts before Claude Code ends");
});

test("switchToChat checks the install, reads the terminal's label and whether the switch made it, and lists the sessions, all while Claude Code exits", async () => {
  const f = takeoverFake({ exitMs: 1000, label: ID });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(f.at.map(([kind, , running]) => [kind, running]), [["ensure", true], ["list", true]]);
  assert.ok(f.at.every(([, at]) => at < 1000));
  assert.equal(f.clock(), 1000);
  assert.ok(f.shown.findIndex((patch) => patch.install) > f.shown.findIndex((patch) => patch.exiting === true), "the install status shows once /exit is typed");
});

test("switchToChat runs its checks after the exit check when it types no /exit, and passes a failed lookup on to its caller", async () => {
  const idle = takeoverFake({ claude: "gone" });
  await idle.run();
  assert.deepEqual(idle.at.map(([kind, , running]) => [kind, running]), [["ensure", false], ["list", false]]);
  const broken = takeoverFake({ ensure: async () => {
    throw new Error("disk gone");
  } });
  await assert.rejects(broken.run(), /disk gone/);
  const slow = takeoverFake({ exits: false, ensure: async () => {
    throw new Error("disk gone");
  } });
  assert.deepEqual(await slow.run(), { refused: "exit", made: false }, "a lookup that fails while Claude Code still runs changes nothing");
});

test("switchToChat refused because Claude Code did not exit reports the switch did not make the terminal when that check fails", async () => {
  assert.deepEqual(await takeoverFake({ exits: false, label: ID }).run(), { refused: "exit", made: true });
  const failed = takeoverFake({ exits: false, label: ID, madeThrows: true });
  assert.deepEqual(await failed.run(), { refused: "exit", made: false });
  assert.equal(failed.threw(), 1);
});

test("switchToChat hands back the folder's sessions to pick from when the labelled session has no transcript, or the terminal carries no label, as one the user started", async () => {
  const listed = [{ id: OTHER, title: null, at: null, alive: false, held: false }];
  const none = takeoverFake({ label: ID, sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await none.run(), { sessions: listed, cwd: "/work/pane", made: true });
  const started = takeoverFake();
  assert.deepEqual(await started.run(), { sessions: [{ id: ID, title: null, at: null, alive: false, held: false }], cwd: "/work/pane", made: false });
  assert.deepEqual(sends(started.calls), [exitArgs("t1")]);
  const bare = takeoverFake({ claude: "gone", sessions: [{ session_id: ID, host: "alive", held: false }, { session_id: "not-a-session", host: "ended", held: false }] });
  assert.deepEqual(await bare.run(), { sessions: [{ id: ID, title: null, at: null, alive: true, held: false }], cwd: "/work/pane", made: false });
  assert.deepEqual(sends(bare.calls), [], "a terminal with no Claude Code gets nothing typed");
});

test("switchToChat starts a fresh chat in the pane's folder, with no list, when the folder has no session", async () => {
  for (const sessions of [[], [{ session_id: "not-a-session", host: "ended", held: false }]]) {
    assert.deepEqual(await takeoverFake({ sessions }).run(), { id: NEW, start: { folder: "/work/pane" }, made: false }, JSON.stringify(sessions));
    assert.deepEqual(await takeoverFake({ label: ID, sessions }).run(), { id: NEW, start: { folder: "/work/pane" }, made: true });
  }
});

test("switchToChat takes the session from the terminal's agent-chat.terminal label, on this computer and on a remote machine", async () => {
  const labelled = takeoverFake({ claude: "gone", label: OTHER, sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await labelled.run(), { id: OTHER, start: { folder: "/work/pane", resume: true }, made: true });
  const remote = takeoverFake({ entry: REMOTE_ENTRY, label: OTHER, sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await remote.run(), { id: OTHER, start: { folder: "/home/me/site", resume: true }, made: true });
  assert.deepEqual(sends(remote.calls), [exitArgs("vps/t7")]);
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "ensure"), [["ensure", "vps"]]);
  assert.deepEqual(lists(remote.calls), [["node", [HOST, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
});

test("switchToChat marks a terminal the switch made, by its session label or its split argv, and no terminal the user started", async () => {
  const marker = takeoverFake({ claude: "gone", argv: ["/bin/sh", "-c", "x", "sh", "/work/demo", ID] });
  assert.equal((await marker.run()).made, true);
  for (const argv of [["/bin/zsh", "-l"], ["/bin/sh", "-c", "x", "sh", "/work/demo", "not-a-session"], ["/bin/bash", "-c", "x", "sh", "/work/demo", ID]]) {
    const user = takeoverFake({ claude: "gone", argv });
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

test("switchToChat types /exit with no idle condition into a Claude Code that reports done after the idle send is refused, waits until it ends, and goes on", async () => {
  const f = takeoverFake({ label: ID, status: "done", send: [MISMATCH, OK] });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(sends(f.calls), [exitArgs("t1"), exitArgs("t1", false)]);
  assert.ok(f.calls.findIndex(([kind]) => kind === "ensure") > f.calls.findLastIndex(([kind, args]) => kind === "hc" && args[0] === "send"), "nothing starts before Claude Code ends");
});

test("switchToChat refuses with the status Claude Code reports when it is not idle, done, working or blocked, with alone when Claude Code is the terminal's own program, and with unknown when Herdr cannot tell, and starts nothing", async () => {
  const busy = takeoverFake({ status: "unknown", send: MISMATCH });
  assert.deepEqual(await busy.run(), { refused: "status", status: "unknown" });
  assert.deepEqual(sends(busy.calls), [exitArgs("t1")]);
  const unread = takeoverFake({ send: MISMATCH });
  assert.deepEqual(await unread.run(), { refused: "status", status: null });
  assert.deepEqual(sends(unread.calls), [exitArgs("t1")]);
  const alone = takeoverFake({ own: true });
  assert.deepEqual(await alone.run(), { refused: "alone" });
  assert.deepEqual(sends(alone.calls), []);
  const unknown = takeoverFake({ claude: "unknown" });
  assert.deepEqual(await unknown.run(), { refused: "unknown" });
  assert.deepEqual(sends(unknown.calls), []);
  for (const f of [busy, unread, alone, unknown]) {
    assert.deepEqual(lists(f.calls), []);
    assert.deepEqual(f.calls.filter(([kind]) => kind === "ensure"), []);
  }
});

test("switchToChat waits while Claude Code reports working or blocked in the terminal, types nothing and looks nothing up in that time, and hands the session over by itself once it is idle", async () => {
  const f = takeoverFake({ label: ID, turn: (clock) => (clock < TURN_STEP_MS ? "working" : clock < 3 * TURN_STEP_MS ? "blocked" : "idle") });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(sends(f.calls), [exitArgs("t1"), exitArgs("t1"), exitArgs("t1"), exitArgs("t1")]);
  const turns = f.shown.filter((patch) => "turn" in patch).map((patch) => patch.turn);
  assert.deepEqual([turns[0], turns.at(-1)], ["working", null]);
  assert.ok(turns.includes("blocked"));
  assert.ok(f.at.every(([, at]) => at >= 3 * TURN_STEP_MS), "the install check and the session list wait for the turn to end");
  assert.ok(f.calls.findIndex(([kind]) => kind === "ensure") > f.calls.findLastIndex(([kind, args]) => kind === "hc" && args[0] === "send"));
});

test("switchToChat waiting on a turn that ends in done types /exit with no idle condition last, looks nothing up before it, and hands the session over", async () => {
  const f = takeoverFake({ label: ID, turn: (clock) => (clock < TURN_STEP_MS ? "working" : "done") });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(sends(f.calls), [exitArgs("t1"), exitArgs("t1"), exitArgs("t1", false)]);
  assert.ok(f.calls.findIndex(([kind]) => kind === "ensure") > f.calls.findLastIndex(([kind, args]) => kind === "hc" && args[0] === "send"));
  assert.ok(lists(f.calls).length > 0);
});

test("switchToChat whose Claude Code exits by itself during a working wait types nothing more and hands the session over", async () => {
  const f = takeoverFake({ label: ID, turn: () => "working", quits: TURN_STEP_MS });
  assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.deepEqual(sends(f.calls), [exitArgs("t1")]);
});

test("switchToChat called off while a send that then lands is in flight refuses with called and starts nothing", async () => {
  const f = takeoverFake({ label: ID, turn: (clock) => (clock < TURN_STEP_MS ? "working" : "idle"), still: (clock, sent) => sent < 2 });
  assert.deepEqual(await f.run(), { refused: "called" });
  assert.deepEqual(sends(f.calls), [exitArgs("t1"), exitArgs("t1")]);
  assert.deepEqual([lists(f.calls), f.calls.filter(([kind]) => kind === "ensure")], [[], []]);
});

test("switchToChat called off while it waits for Claude Code's turn refuses with called, types nothing more, and looks nothing up", async () => {
  const f = takeoverFake({ label: ID, turn: () => "working", still: (clock) => clock < 2 * TURN_STEP_MS });
  assert.deepEqual(await f.run(), { refused: "called" });
  assert.deepEqual(sends(f.calls), [exitArgs("t1"), exitArgs("t1")]);
  assert.deepEqual([lists(f.calls), f.calls.filter(([kind]) => kind === "ensure")], [[], []]);
});

test("switchToChat refuses when Claude Code does not end within the wait, when /exit cannot be typed, when a host runs the session, or when no folder is known, and fails with the list or the install", async () => {
  const slow = takeoverFake({ exits: false });
  assert.deepEqual(await slow.run(), { refused: "exit", made: false });
  const blocked = takeoverFake({ send: { code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "blocked" } }) } });
  assert.deepEqual(await blocked.run(), { failure: "exit", reason: "blocked" });
  assert.deepEqual(await takeoverFake({ label: ID, sessions: [{ session_id: ID, host: "alive", held: false }] }).run(), { refused: "alive" });
  assert.deepEqual(await takeoverFake({ entry: { ...ENTRY, cwd: null } }).run(), { refused: "folder" });
  assert.deepEqual(await takeoverFake({ listCode: 1 }).run(), { failure: "sessions", cwd: "/work/pane", made: false });
  assert.deepEqual(await takeoverFake({ label: ID, listCode: 1 }).run(), { failure: "sessions", cwd: "/work/pane", made: true });
  const install = await takeoverFake({ ready: { ok: false, error: "no-node", reason: null } }).run();
  assert.deepEqual([install.failure, install.made], ["install", false]);
  assert.equal((await takeoverFake({ label: ID, ready: { ok: false, error: "no-node", reason: null } }).run()).made, true);
  assert.deepEqual(lists(blocked.calls), [], "no /exit typed, so nothing is looked up");
});

const AUTO = { ...ENTRY, auto: true };
const AUTO_REMOTE = { ...REMOTE_ENTRY, auto: true };

test("an automatic takeover of a terminal whose Claude Code has exited types nothing, reads no session record, and resumes the session the terminal's label names, on this computer and on a remote machine", async () => {
  const local = takeoverFake({ entry: AUTO, claude: "gone", label: ID });
  assert.deepEqual(await local.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  const remote = takeoverFake({ entry: AUTO_REMOTE, claude: "gone", label: OTHER, sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await remote.run(), { id: OTHER, start: { folder: "/home/me/site", resume: true }, made: true });
  assert.deepEqual(lists(remote.calls), [["node", [HOST, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(records(local.calls), [["node", transcriptArgs(ID, "/work/pane"), { on: null, timeout: TAIL_TIMEOUT_MS }]], "it searches for the transcript, and reads no session record");
  assert.deepEqual(records(remote.calls), [["node", transcriptArgs(OTHER, "/home/me/site"), { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  for (const f of [local, remote]) {
    assert.deepEqual(sends(f.calls), []);
    assert.ok(!f.shown.some((patch) => patch.exiting), "the pane never says it ends Claude Code");
  }
});

test("an automatic takeover resumes from the account folder that holds the session's transcript: sessions lists that folder, and the host copies the transcript from it", async () => {
  const found = (id, dir = "/x/.claude-work") => ({ code: 0, stdout: JSON.stringify({ dir, id }), stderr: "" });
  const byAccount = (args) => (args.includes("--config-dir") && args[args.indexOf("--config-dir") + 1] === "/x/.claude-work" ? [{ session_id: ID, host: "ended", held: false }] : [{ session_id: OTHER, host: "ended", held: false }]);
  const local = takeoverFake({ entry: AUTO, claude: "gone", label: ID, record: found(ID), sessions: byAccount });
  assert.deepEqual(await local.run(), { id: ID, start: { folder: "/work/pane", resume: true, adopt: "/x/.claude-work" }, made: true });
  assert.deepEqual(lists(local.calls), [["node", [HOST, "sessions", "--cwd", "/work/pane", "--config-dir", "/x/.claude-work"], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  const remote = takeoverFake({ entry: AUTO_REMOTE, claude: "gone", label: ID, record: found(ID, "/home/me/.claude-work"), sessions: [{ session_id: ID, host: "ended", held: false }] });
  assert.deepEqual(await remote.run(), { id: ID, start: { folder: "/home/me/site", resume: true, adopt: "/home/me/.claude-work" }, made: true });
  assert.deepEqual(lists(remote.calls)[0][1], [HOST, "sessions", "--cwd", "/home/me/site", "--config-dir", "/home/me/.claude-work"]);
  const argvOnly = takeoverFake({ entry: AUTO, claude: "gone", argv: ["/bin/sh", "-c", "line", "sh", "/work/pane", ID, "", ""], record: found(ID), sessions: byAccount });
  assert.deepEqual(await argvOnly.run(), { id: ID, start: { folder: "/work/pane", resume: true, adopt: "/x/.claude-work" }, made: true }, "the argv's session id is searched the same way");
  assert.deepEqual(records(argvOnly.calls), [["node", transcriptArgs(ID, "/work/pane"), { on: null, timeout: TAIL_TIMEOUT_MS }]]);
});

test("an automatic takeover with no session id searches for no transcript and refuses even when a transcript would be found, and one whose search finds nothing or a wrong reply lists and resumes as before", async () => {
  const unlabelled = takeoverFake({ entry: AUTO, claude: "gone", record: { code: 0, stdout: JSON.stringify({ dir: "/x/.claude-work", id: ID }), stderr: "" } });
  assert.deepEqual(await unlabelled.run(), { refused: "session" });
  assert.deepEqual(records(unlabelled.calls), [], "no search runs without a session id");
  const wrong = [null, { code: 0, stdout: JSON.stringify({ dir: "/x/.claude-work", id: OTHER }), stderr: "" }, { code: 0, stdout: JSON.stringify({ dir: "rel", id: ID }), stderr: "" }, () => {
    throw new Error("exec gone");
  }];
  for (const record of wrong) {
    const f = takeoverFake({ entry: AUTO, claude: "gone", label: ID, record });
    assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, String(record?.stdout ?? record));
    assert.deepEqual(lists(f.calls)[0][1], [HOST, "sessions", "--cwd", "/work/pane"]);
  }
});

test("Chat from a terminal never runs the transcript search, because the running Claude Code's record names its account", async () => {
  const f = takeoverFake({ label: ID, record: recordOf(OTHER), sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  await f.run();
  assert.deepEqual(records(f.calls).map(([, args]) => args), [recordArgs(11, "/work/pane")]);
  const gone = takeoverFake({ claude: "gone", label: ID });
  await gone.run();
  assert.deepEqual(records(gone.calls), [], "a Chat on a terminal whose Claude Code has exited lists the folder's own account, as before");
});

test("an automatic takeover refuses while Claude Code still runs in the terminal, or when Herdr cannot tell, and types, reads and looks up nothing", async () => {
  for (const [claude, refused] of [["running", "running"], ["unknown", "unknown"]]) {
    const f = takeoverFake({ entry: AUTO, claude, label: ID, record: recordOf(ID) });
    assert.deepEqual(await f.run(), { refused }, claude);
    assert.deepEqual(sends(f.calls), [], claude);
    assert.deepEqual(records(f.calls), [], claude);
    assert.deepEqual(lists(f.calls), [], claude);
    assert.deepEqual(f.calls.filter(([kind]) => kind === "ensure"), [], claude);
  }
});

test("an automatic takeover refuses a labelled session with no transcript, and a terminal with no label, where Chat would offer the folder's list", async () => {
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone", label: ID, sessions: [{ session_id: OTHER, host: "ended", held: false }] }).run(), { refused: "session" });
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone" }).run(), { refused: "session" });
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone", sessions: [] }).run(), { refused: "session" }, "no fresh chat starts by itself");
});

test("a takeover refuses a session the host's list still says a live Claude Code process holds, or does not say is free, once the held wait has passed, from Chat and automatically, and names the session", async () => {
  for (const held of [{ held: true }, {}, { held: null }]) {
    const sessions = [{ session_id: ID, host: "ended", ...held }];
    for (const f of [takeoverFake({ label: ID, sessions }), takeoverFake({ entry: AUTO, claude: "gone", label: ID, sessions })]) {
      assert.deepEqual(await f.run(), { refused: "held", session: ID }, JSON.stringify(held));
      assert.ok(f.clock() >= HELD_WAIT_MS, "it refuses only once the held wait has passed");
      assert.ok(lists(f.calls).length > 2, "it reads the list again while it waits");
      assert.deepEqual(new Set(lists(f.calls).map((list) => JSON.stringify(list))).size, 1, "every read lists the same folder and account");
    }
  }
});

test("a takeover whose held session leaves the list during the wait stops waiting: Chat offers the folder's sessions, and the take-back refuses with no transcript", async () => {
  for (const entry of [ENTRY, AUTO]) {
    let read = 0;
    const sessions = () => ((read += 1) <= 2 ? [{ session_id: ID, host: "ended", held: true }] : [{ session_id: OTHER, host: "ended", held: false }]);
    const f = takeoverFake({ entry, claude: entry.auto ? "gone" : "running", label: ID, sessions });
    const outcome = await f.run();
    assert.ok(f.clock() < HELD_WAIT_MS, JSON.stringify(entry));
    if (entry.auto) assert.deepEqual(outcome, { refused: "session" });
    else assert.deepEqual(outcome.sessions.map((item) => item.id), [OTHER]);
  }
});

test("sessionHeld lists the session's folder under its account on its machine, and says held for a held or hosted session, nothing for a free or unlisted one, and unread without a host or a list", async () => {
  const own = { id: ID, cwd: "/work/claude", configDir: "/Users/me/.claude-work" };
  const ioOf = (reply) => {
    const calls = [];
    return { calls, exec: async (command, args, options) => {
      calls.push([command, args, options]);
      if (reply instanceof Error) throw reply;
      return { code: 0, stdout: JSON.stringify({ sessions: reply }), stderr: "" };
    } };
  };
  const held = ioOf([{ session_id: ID, host: "ended", held: true }]);
  assert.equal(await sessionHeld({ own, machine: "vps", hostOf: () => REMOTE_HOST, io: held }), "held");
  assert.deepEqual(held.calls, [["node", [REMOTE_HOST, "sessions", "--cwd", "/work/claude", "--config-dir", "/Users/me/.claude-work"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => HOST, io: ioOf([{ session_id: ID, host: "alive", held: false }]) }), "held");
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => HOST, io: ioOf([{ session_id: ID, host: "ended", held: false }]) }), null);
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => HOST, io: ioOf([{ session_id: OTHER, host: "ended", held: true }]) }), null);
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => HOST, io: ioOf(new Error("disk gone")) }), "unread");
  const none = ioOf([]);
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => null, io: none }), "unread");
  assert.equal(await sessionHeld({ own, machine: null, hostOf: () => { throw new Error("install"); }, io: none }), "unread");
  assert.deepEqual(none.calls, []);
});

test("a takeover whose early list says the session is held, as while the old Claude Code still ends, lists again at once once Claude Code has ended and resumes the session when it is free, from Chat and automatically", async () => {
  for (const entry of [ENTRY, AUTO]) {
    let read = 0;
    const sessions = () => [{ session_id: ID, host: "ended", held: (read += 1) === 1 }];
    const f = takeoverFake({ entry, claude: entry.auto ? "gone" : "running", exitMs: 1000, label: ID, sessions });
    assert.deepEqual(await f.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, JSON.stringify(entry));
    assert.ok(lists(f.calls).length > 1);
    assert.equal(f.clock(), entry.auto ? 0 : 1000, "a free session on the next read adds no wait");
    assert.deepEqual(sends(f.calls).length, entry.auto ? 0 : 1);
  }
});

test("a takeover that waits for a held session goes on as soon as a read finds it free, refuses with alive when a host runs it meanwhile, fails with sessions when a read fails, and refuses with running when Claude Code starts again", async () => {
  const freeAt = (at, extra = {}) => (clock) => () => [{ session_id: ID, host: "ended", held: clock() < at, ...extra }];
  let f;
  const late = (make) => {
    const box = {};
    f = takeoverFake({ entry: AUTO, claude: "gone", label: ID, sessions: (args) => box.sessions(args) });
    box.sessions = make(() => f.clock());
    return f;
  };
  assert.deepEqual(await late(freeAt(600)).run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true });
  assert.ok(f.clock() >= 600 && f.clock() < HELD_WAIT_MS, "it goes on soon after the session is free");
  assert.deepEqual(await late((clock) => () => [{ session_id: ID, host: clock() >= 500 ? "alive" : "ended", held: true }]).run(), { refused: "alive" });
  assert.ok(f.clock() < HELD_WAIT_MS);
  assert.deepEqual(await late((clock) => () => {
    if (clock() >= 500) throw new Error("disk gone");
    return [{ session_id: ID, host: "ended", held: true }];
  }).run(), { failure: "sessions", cwd: "/work/pane", made: true });
  let read = 0;
  const again = takeoverFake({ entry: AUTO, claude: "gone", label: ID, runsAgain: true, sessions: () => [{ session_id: ID, host: "ended", held: (read += 1) === 1 }] });
  assert.deepEqual(await again.run(), { refused: "running" });
  assert.ok(read > 1);
});

test("a takeover reads Claude Code's state again once the lookup resolves, and refuses with running and starts nothing when it runs again in the terminal, from Chat and automatically", async () => {
  for (const entry of [ENTRY, AUTO]) {
    const f = takeoverFake({ entry, claude: "gone", label: ID, runsAgain: true });
    assert.deepEqual(await f.run(), { refused: "running" }, JSON.stringify(entry));
    assert.deepEqual(f.at.map(([kind, , running]) => [kind, running]), [["ensure", false], ["list", false]], "the first read and the lookup saw no Claude Code");
    assert.deepEqual(sends(f.calls), []);
  }
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone", label: ID }).run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, "the same terminal with no second Claude Code resumes");
});

test("a switch terminal with no label names its session by the switch's argv, from Chat and automatically, and a marked argv with no session id names none", async () => {
  const argv = ["/bin/sh", "-c", "line", "sh", "/work/demo", ID, ""];
  for (const entry of [ENTRY, AUTO]) {
    assert.deepEqual(await takeoverFake({ entry, claude: "gone", argv }).run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, JSON.stringify(entry));
    assert.deepEqual(await takeoverFake({ entry, claude: "gone", argv, label: OTHER, sessions: [{ session_id: OTHER, host: "ended", held: false }, { session_id: ID, host: "ended", held: false }] }).run(), { id: OTHER, start: { folder: "/work/pane", resume: true }, made: true }, "the label wins over the argv");
    assert.deepEqual(await takeoverFake({ entry, claude: "gone", argv, sessions: [{ session_id: OTHER, host: "ended", held: false }] }).run(), entry.auto ? { refused: "session" } : { sessions: [{ id: OTHER, title: null, at: null, alive: false, held: false }], cwd: "/work/pane", made: true }, "an unlisted argv session gets the folder's list, or nothing automatically");
  }
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone", argv: ["/bin/sh", "-c", "line", "sh", "/work/demo", "not-a-session"] }).run(), { refused: "session" });
  assert.deepEqual(await takeoverFake({ entry: AUTO, claude: "gone", argv: ["/bin/bash", "-c", "line", "sh", "/work/demo", ID] }).run(), { refused: "session" });
});

test("switchToChat carries whether the switch made the terminal on a refusal that comes after /exit was typed: the exit wait running out, or a recheck that cannot tell once Claude Code ended", async () => {
  assert.deepEqual(await takeoverFake({ exits: false, label: ID }).run(), { refused: "exit", made: true });
  const made = takeoverFake({ exitMs: 1000, recheck: true, label: ID });
  assert.deepEqual(await made.run(), { refused: "unknown", made: true });
  assert.deepEqual(sends(made.calls), [exitArgs("t1")]);
  assert.deepEqual(await takeoverFake({ exitMs: 1000, recheck: true }).run(), { refused: "unknown", made: false });
});

test("takeTakeover takes the header's fresh, well-formed hand-off for the pane's token, and keeps other fresh ones", () => {
  const now = 100000;
  const good = { ...ENTRY, at: now - 10 };
  const value = { [ID]: good, [OTHER]: { ...REMOTE_ENTRY, at: now - 5 }, [NEW]: { ...ENTRY, at: now - SWITCH_MS }, bad: { ...ENTRY, at: now } };
  assert.equal(TAKEOVER_KEY, "agent-chat.takeover");
  assert.deepEqual(takeTakeover(value, ID, now), { entry: { ...ENTRY, auto: false, fill: false }, rest: { [OTHER]: value[OTHER] } });
  assert.deepEqual(takeTakeover(value, NEW, now).entry, null);
  assert.equal(takeTakeover({ [ID]: { ...good, auto: true } }, ID, now).entry.auto, true, "the header's watch marks its hand-off");
  assert.deepEqual(takeTakeover({ [ID]: { ...good, auto: true, fill: true } }, ID, now).entry, { ...ENTRY, auto: true, fill: true });
  assert.equal(takeTakeover({ [ID]: { ...good, fill: true } }, ID, now).entry.fill, false, "only an auto hand-off leaves the chat to fill the terminal's place");
  assert.equal(takeTakeover({ [ID]: { ...good, auto: true, fill: "yes" } }, ID, now).entry.fill, false);
  for (const auto of ["true", 1, null]) assert.equal(takeTakeover({ [ID]: { ...good, auto } }, ID, now).entry.auto, false, JSON.stringify(auto));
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
    takeoverText({ refused: "status", status: "blocked" }, null),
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
    takeoverText({ sessions: [{ id: ID }], cwd: "/work/demo" }, "vps"),
    takeoverText({ sessions: [{ id: ID }], cwd: "/work/demo", busy: true }, "vps"),
    takeoverText({ refused: "status", status: null }, null),
    takeoverText({ refused: "held" }, null),
    takeoverText({ refused: "session" }, null),
    takeoverText({ exiting: true, turn: "working" }, null),
    takeoverText({ refused: "called", turn: "working" }, null),
  ];
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.equal(new Set(texts).size, texts.length);
  assert.match(texts[3], /vps/);
  assert.match(texts[8], /terminal is blocked/);
  assert.match(texts[13], /\/work\/demo/);
  assert.match(texts[13], /vps/);
  assert.equal(texts[14], "Node is not installed.");
  assert.match(texts[15], /boom/);
  assert.match(texts[16], /\/work\/demo/);
  assert.match(texts[16], /vps/);
  assert.match(texts[5], /blocked/);
  assert.notEqual(backText({ failure: "held" }), backText({ failure: "unread" }));
  assert.ok(backText({ failure: "unread", id: ID }).includes(`claude --resume ${ID}`), "an unread check gives the command to resume the session by hand");
});

test("strandedText has its own note for a closed terminal and for a session another chat pane runs, and none otherwise", () => {
  assert.ok(strandedText("closed") && strandedText("hosted"));
  assert.notEqual(strandedText("closed"), strandedText("hosted"));
  assert.equal(strandedText(null), null);
});

test("switchToChat reads the session record of the Claude Code running in the terminal, by its foreground pid, before it types /exit, and resumes that session in the record's folder with no list, for a terminal the user started", async () => {
  const f = takeoverFake({ record: recordOf(OTHER), sessions: [{ session_id: ID, host: "ended", held: false }, { session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await f.run(), { id: OTHER, start: { folder: "/work/claude", resume: true, adopt: ACCOUNT }, made: false });
  assert.deepEqual(records(f.calls), [["node", recordArgs(11, "/work/pane"), { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  assert.ok(f.calls.findIndex(([kind, args]) => kind === "exec" && args[0] === "-e") < f.calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "send"), "the record is read while Claude Code still runs");
  assert.deepEqual(sends(f.calls), [exitArgs("t1")]);
  assert.deepEqual(lists(f.calls), [["node", [HOST, "sessions", "--cwd", "/work/claude", "--config-dir", ACCOUNT], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(f.shown.filter((patch) => patch.own).map((patch) => patch.own), [{ id: OTHER, cwd: "/work/claude", resume: true, configDir: ACCOUNT }, { id: OTHER, cwd: "/work/claude", resume: true, configDir: ACCOUNT }]);
});

test("the running Claude Code's record wins over the terminal's label, as after a /clear in a terminal the switch made, and a remote terminal's record is read on its machine", async () => {
  const cleared = takeoverFake({ label: ID, record: recordOf(OTHER), sessions: [{ session_id: ID, host: "ended", held: false }, { session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await cleared.run(), { id: OTHER, start: { folder: "/work/claude", resume: true, adopt: ACCOUNT }, made: true });
  const remote = takeoverFake({ entry: REMOTE_ENTRY, record: recordOf(OTHER, "/home/me/other"), sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await remote.run(), { id: OTHER, start: { folder: "/home/me/other", resume: true, adopt: ACCOUNT }, made: false });
  assert.deepEqual(records(remote.calls), [["node", recordArgs(11, "/home/me/site"), { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(lists(remote.calls), [["node", [HOST, "sessions", "--cwd", "/home/me/other", "--config-dir", ACCOUNT], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
});

test("a terminal whose record sits under another account folder than the folder's own resumes from that account: sessions lists that folder, and the host copies the transcript from it", async () => {
  const byAccount = (args) => (args.includes("--config-dir") && args[args.indexOf("--config-dir") + 1] === "/x/.claude" ? [{ session_id: OTHER, host: "ended", held: false }] : [{ session_id: ID, host: "ended", held: false }]);
  const f = takeoverFake({ record: recordOf(OTHER, "/work/claude", 11, "/x/.claude"), sessions: byAccount });
  const outcome = await f.run();
  assert.deepEqual(outcome, { id: OTHER, start: { folder: "/work/claude", resume: true, adopt: "/x/.claude" }, made: false });
  assert.notDeepEqual(outcome.start, { folder: "/work/claude" }, "never a new session under the record's id");
  assert.deepEqual(lists(f.calls), [["node", [HOST, "sessions", "--cwd", "/work/claude", "--config-dir", "/x/.claude"], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  const labelled = takeoverFake({ label: ID, sessions: byAccount });
  assert.deepEqual(await labelled.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, "without a record, the folder's own account lists and nothing is copied");
  assert.deepEqual(lists(labelled.calls)[0][1], [HOST, "sessions", "--cwd", "/work/pane"]);
});

test("a running session with no transcript yet starts its chat under its own id in its folder, with no list, and one a host runs is refused", async () => {
  const fresh = takeoverFake({ record: recordOf(OTHER), sessions: [{ session_id: ID, host: "ended", held: false }] });
  assert.deepEqual(await fresh.run(), { id: OTHER, start: { folder: "/work/claude" }, made: false });
  assert.deepEqual(fresh.shown.filter((patch) => patch.own).at(-1).own, { id: OTHER, cwd: "/work/claude", resume: false, configDir: ACCOUNT });
  assert.deepEqual(await takeoverFake({ record: recordOf(OTHER), sessions: [{ session_id: OTHER, host: "alive", held: false }] }).run(), { refused: "alive" });
});

test("a record that cannot be read or does not match the running Claude Code leaves the session unknown, so the pane's folder lists its sessions and no other session starts", async () => {
  const pane = { sessions: [{ id: ID, title: null, at: null, alive: false, held: false }], cwd: "/work/pane", made: false };
  const bad = [
    null,
    { code: 1, stdout: "", stderr: "ENOENT" },
    { code: 0, stdout: "not json", stderr: "" },
    { code: 0, stdout: JSON.stringify({ pid: 11, sessionId: OTHER, cwd: "/work/claude" }), stderr: "" },
    recordOf(OTHER, "/work/claude", 12),
    recordOf("not-a-session"),
    () => {
      throw new Error("exec gone");
    },
  ];
  for (const record of bad) {
    const f = takeoverFake({ record });
    assert.deepEqual(await f.run(), pane, JSON.stringify(record));
    assert.equal(f.shown.some((patch) => patch.own), false);
  }
  const unrooted = takeoverFake({ record: recordOf(OTHER, "work/claude"), sessions: [{ session_id: OTHER, host: "ended", held: false }] });
  assert.deepEqual(await unrooted.run(), { id: OTHER, start: { folder: "/work/pane", resume: true, adopt: ACCOUNT }, made: false }, "a record with no absolute folder keeps the pane's");
  for (const dir of [null, "relative/dir", "/bad\nline", 7]) {
    const unnamed = takeoverFake({ record: recordOf(OTHER, "/work/claude", 11, dir), sessions: [{ session_id: OTHER, host: "ended", held: false }] });
    assert.deepEqual(await unnamed.run(), { id: OTHER, start: { folder: "/work/claude", resume: true }, made: false }, JSON.stringify(dir));
    assert.equal(unnamed.shown.filter((patch) => patch.own).at(-1).own.configDir, null, `a record found in ${JSON.stringify(dir)} names no account folder`);
  }
});

test("no record is read when Claude Code does not run in the terminal, or when Herdr names no foreground pid", async () => {
  const idle = takeoverFake({ claude: "gone", record: recordOf(OTHER) });
  assert.deepEqual((await idle.run()).sessions?.map((entry) => entry.id), [ID]);
  assert.deepEqual(records(idle.calls), []);
  const unknown = takeoverFake({ claude: "unknown", record: recordOf(OTHER) });
  assert.deepEqual(await unknown.run(), { refused: "unknown" });
  assert.deepEqual(records(unknown.calls), []);
});

test("no record is read while Claude Code runs when Herdr's foreground has no pid, pid 0, pid 1 or a pid that is not an integer, so the label or the folder's list names the session", async () => {
  const record = (args) => recordOf(OTHER, "/work/claude", Number(args[2]));
  for (const foreground of [{}, { pid: 0 }, { pid: 1 }, { pid: "11" }, { pid: 11.5 }]) {
    const labelled = takeoverFake({ label: ID, record, foreground, sessions: [{ session_id: ID, host: "ended", held: false }, { session_id: OTHER, host: "ended", held: false }] });
    assert.deepEqual(await labelled.run(), { id: ID, start: { folder: "/work/pane", resume: true }, made: true }, JSON.stringify(foreground));
    assert.deepEqual(records(labelled.calls), [], JSON.stringify(foreground));
    assert.equal(labelled.shown.some((patch) => patch.own), false);
    const listed = takeoverFake({ label: NEW, record, foreground, sessions: [{ session_id: ID, host: "ended", held: false }, { session_id: OTHER, host: "ended", held: false }] });
    assert.deepEqual((await listed.run()).sessions?.map((entry) => entry.id), [ID, OTHER], JSON.stringify(foreground));
    assert.deepEqual(records(listed.calls), [], JSON.stringify(foreground));
  }
});

const BACK_ENTRY = { terminal: "t2", pane: "p1", chat: "chat1", machine: null, cwd: "/work/pane" };
const BACK_OWN = { id: OTHER, cwd: "/work/claude", resume: true };
const touches = (calls, terminal) => calls.filter(([kind, args, more]) => (kind === "hc" && args.includes(terminal)) || (kind === "run" && Object.values(more ?? {}).includes(terminal)));

const back = (f, more = {}) => claudeBack({ entry: BACK_ENTRY, own: BACK_OWN, io: f.io, still: () => true, ...more });
const backRuns = (f) => f.calls.filter(([kind]) => kind === "run").map(([, name, args]) => [name, args]);

test("claudeBack starts the session's claude --resume in a new terminal split from the chat, puts it in the chat's place, labels it, and waits until Claude Code runs, never touching the user's terminal", async () => {
  const f = fake({ zoomed: true, beside: "p1" });
  assert.deepEqual(await back(f), { address: "t9" });
  assert.deepEqual(backRuns(f), [
    ["pane.split", splitArgs({ id: OTHER, pane: "chat1", cwd: "/work/claude" })],
    ["pane.zoom", { pane: "new1" }],
  ]);
  assert.equal(splitArgs({ id: OTHER, pane: "chat1", cwd: "/work/claude" }).argv[6], "", "no host pid to wait for");
  assert.deepEqual(f.calls.filter(([kind, args]) => kind === "hc" && args[0] === "label").map(([, args]) => args), [labelArgs("t9", OTHER)]);
  assert.deepEqual(touches(f.calls, "t2"), []);
});

test("claudeBack starts the terminal's Claude Code under the account folder its record was found in", async () => {
  const f = fake({ zoomed: true, beside: "p1" });
  assert.deepEqual(await back(f, { own: { ...BACK_OWN, configDir: ACCOUNT } }), { address: "t9" });
  assert.equal(backRuns(f)[0][1].argv[7], ACCOUNT);
  assert.deepEqual(backRuns(f)[0], ["pane.split", splitArgs({ id: OTHER, pane: "chat1", cwd: "/work/claude", configDir: ACCOUNT })]);
});

test("claudeBack starts a session with no message as a new claude under that session's own id, so the terminal it labels runs that session", async () => {
  const f = fake({ beside: "p1" });
  assert.deepEqual(await back(f, { own: { ...BACK_OWN, resume: false } }), { address: "t9" });
  assert.deepEqual(backRuns(f), [
    ["pane.split", splitArgs({ id: OTHER, resume: false, pane: "chat1", cwd: "/work/claude" })],
    ["pane.swap", { pane: "new1", target: "chat1" }],
  ]);
  assert.equal(backRuns(f)[0][1].argv[2], claudeLine(OTHER, "--session-id"));
  assert.deepEqual(f.calls.filter(([kind, args]) => kind === "hc" && args[0] === "label").map(([, args]) => args), [labelArgs("t9", OTHER)]);
});

test("claudeBack keeps its new terminal open beside the chat, out of zoom, when it cannot confirm Claude Code within the wait, and closes or kills nothing", async () => {
  for (const more of [{}, { still: () => false }]) {
    const never = fake({ zoomed: true, beside: "p1", starts: 1000 });
    assert.deepEqual(await back(never, more), { failure: "claude", address: "t9", kept: true });
    assert.ok(never.clock() >= CLAUDE_WAIT_MS);
    assert.ok(!never.calls.some(([kind, name]) => (kind === "run" && name === "pane.close") || (kind === "hc" && name[0] === "kill")));
    assert.ok(never.panes().some((p) => p.pane === "new1") && never.panes().every((p) => !p.zoomed));
    assert.deepEqual(touches(never.calls, "t2"), []);
  }
});

test("claudeBack counts Claude Code as running when the session's transcript moves or a process takes it after the start, read through the host under the record's account folder", async () => {
  const moved = fake({ beside: "p1", starts: 1000, sessions: (n) => [entry(n >= 2 ? { modified_at: SESSION_AT + 5 } : {})] });
  assert.deepEqual(await back(moved, { own: { ...BACK_OWN, id: ID, configDir: ACCOUNT }, hostOf: async () => HOST }), { address: "t9" });
  assert.ok(moved.clock() < CLAUDE_WAIT_MS);
  const reads = moved.calls.filter(([kind]) => kind === "exec");
  assert.ok(reads.length >= 2 && reads.every(([, , args]) => args.join(" ") === `${HOST} sessions --cwd /work/claude --config-dir ${ACCOUNT}`));
  const held = fake({ beside: "p1", starts: 1000, sessions: (n) => [entry({ held: n >= 1 })] });
  assert.deepEqual(await back(held, { own: { ...BACK_OWN, id: ID }, hostOf: () => HOST }), { address: "t9" });
});

test("claudeBack reads no session and keeps its terminal when it has no host to read through, or the host lookup fails", async () => {
  for (const hostOf of [undefined, () => null, () => "relative/host.mjs", async () => { throw new Error("no install"); }]) {
    const f = fake({ beside: "p1", starts: 1000, sessions: (n) => [entry({ modified_at: SESSION_AT + n })] });
    assert.deepEqual(await back(f, { own: { ...BACK_OWN, id: ID }, ...(hostOf ? { hostOf } : {}) }), { failure: "claude", address: "t9", kept: true });
    assert.deepEqual(f.calls.filter(([kind]) => kind === "exec"), []);
  }
});

test("claudeBack closes its own new terminal, gives a zoomed chat its zoom back and reports that terminal ended when the label fails or the address is off the machine", async () => {
  const zoomedRefused = fake({ zoomed: true, beside: "p1", label: { code: 1, stdout: "", stderr: "no" } });
  assert.deepEqual(await back(zoomedRefused), { failure: "label", reason: "no", address: "t9", ended: true });
  assert.deepEqual(backRuns(zoomedRefused).slice(-2), [["pane.close", { pane: "new1" }], ["pane.zoom", { pane: "chat1" }]]);
  assert.deepEqual(touches(zoomedRefused.calls, "t2"), []);
  const refused = fake({ beside: "p1", label: { code: 1, stdout: "", stderr: "no" } });
  assert.deepEqual(await back(refused), { failure: "label", reason: "no", address: "t9", ended: true });
  assert.deepEqual(backRuns(refused).slice(1), [["pane.swap", { pane: "new1", target: "chat1" }], ["pane.close", { pane: "new1" }]]);
  assert.deepEqual(touches(refused.calls, "t2"), []);
  const off = fake({ beside: "p1", address: "vps/t9" });
  assert.deepEqual(await back(off), { failure: "address", address: "vps/t9", ended: true });
  assert.deepEqual(backRuns(off).slice(1), [["pane.close", { pane: "new1" }]]);
  assert.deepEqual(off.calls.filter(([kind, args]) => kind === "hc" && args[0] !== "get"), []);
});

test("claudeBack ends its own terminal with hc kill and swaps the chat back when Herdr refuses to close the new pane, and never touches the user's terminal", async () => {
  const stuck = fake({ beside: "p1", label: { code: 1, stdout: "", stderr: "no" }, refuse: { "pane.close": NEW_ONLY } });
  assert.deepEqual(await back(stuck), { failure: "label", reason: "no", address: "t9", ended: true });
  assert.deepEqual(stuck.calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), [killArgs("t9")]);
  assert.deepEqual(backRuns(stuck).slice(1), [["pane.swap", { pane: "new1", target: "chat1" }], ["pane.swap", { pane: "chat1", target: "new1" }]]);
  assert.deepEqual(touches(stuck.calls, "t2"), []);
});

test("claudeBack reports its own terminal as not ended when Herdr refuses to close the new pane and hc kill fails or throws, when a late terminal's kill fails, and when the chat closed while it ran", async () => {
  for (const kill of [{ code: 1, stdout: "", stderr: "no" }, new Error("hc gone")]) {
    const stuck = fake({ beside: "p1", label: { code: 1, stdout: "", stderr: "no" }, refuse: { "pane.close": NEW_ONLY }, kill });
    assert.deepEqual(await back(stuck), { failure: "label", reason: "no", address: "t9", ended: false });
    assert.deepEqual(stuck.calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), [killArgs("t9")]);
    assert.deepEqual(backRuns(stuck).slice(1), [["pane.swap", { pane: "new1", target: "chat1" }], ["pane.swap", { pane: "chat1", target: "new1" }]]);
    assert.deepEqual(touches(stuck.calls, "t2"), []);
  }
  const late = fake({ shows: Infinity, late: 3, kill: { code: 1, stdout: "", stderr: "no" } });
  assert.deepEqual(await back(late, { own: { ...BACK_OWN, id: ID } }), { failure: "shown", address: "t9", ended: false });
  const closed = fake({ beside: "p1", refuse: { "pane.close": NEW_ONLY }, kill: { code: 1, stdout: "", stderr: "no" } });
  assert.deepEqual(await back(closed, { still: () => false }), { failure: "closed", address: "t9", kept: true });
  assert.ok(!closed.calls.some(([kind, name]) => (kind === "run" && name === "pane.close") || (kind === "hc" && name[0] === "kill")));
  assert.deepEqual(touches(closed.calls, "t2"), []);
});

test("backText names the new terminal that stays open only when the switch could not end it", () => {
  for (const failure of [{ failure: "shown" }, { failure: "label", reason: "no" }]) {
    const stays = backText({ ...failure, address: "t9", ended: false });
    assert.ok(stays.includes("t9"));
    assert.notEqual(stays, backText({ ...failure, address: "t9", ended: true }));
    assert.equal(backText({ ...failure, address: "t9", ended: true }), backText(failure));
    assert.ok(!backText(failure).includes("t9"));
  }
  assert.ok(backText({ failure: "label", reason: "no", address: "t9", ended: false }).includes("no"));
  assert.notEqual(backText({ failure: "hosted" }), backText({ failure: "split" }));
  const kept = backText({ failure: "claude", address: "vps/t9", kept: true });
  assert.ok(kept.includes("vps/t9"));
  const closed = backText({ failure: "closed", address: "vps/t9", kept: true });
  assert.ok(closed.includes("vps/t9"));
  assert.equal(new Set([kept, closed, backText({ failure: "shown" }), backText({ failure: "shown", address: "vps/t9", ended: false })]).size, 4);
});

test("claudeBack starts nothing without the chat's tab or a folder, and reports a refused split", async () => {
  const gone = fake();
  assert.deepEqual(await back(gone, { entry: { ...BACK_ENTRY, chat: "nowhere" } }), { failure: "pane" });
  assert.deepEqual(await back(gone, { own: { ...BACK_OWN, cwd: null } }), { failure: "folder" });
  assert.deepEqual(gone.calls, []);
  const split = fake({ refuse: { "pane.split": "no room" } });
  assert.deepEqual(await back(split), { failure: "split", reason: "no room" });
});

test("claudeBack kills its own terminal when its pane never shows in the chat's tab, but never a marked terminal that was live before the split or one off the session's machine", async () => {
  const hidden = fake({ shows: 1000 });
  assert.deepEqual(await back(hidden), { failure: "shown" });
  assert.deepEqual(hidden.calls.filter(([kind]) => kind === "hc"), []);
  const late = fake({ shows: Infinity, late: 3 });
  assert.deepEqual(await back(late, { own: { ...BACK_OWN, id: ID } }), { failure: "shown", address: "t9", ended: true });
  assert.deepEqual(late.calls.filter(([kind]) => kind === "hc").map(([, args]) => args), [killArgs("t9")]);
  const parked = { address: "t2", ...SHELL, labels: { "agent-chat.terminal": ID }, argv: ["/bin/sh", "-c", "x", "sh", "/work/claude", ID] };
  const before = fake({ shows: Infinity, listed: [parked] });
  assert.deepEqual(await back(before, { own: { ...BACK_OWN, id: ID } }), { failure: "shown" });
  assert.deepEqual(before.calls.filter(([kind]) => kind === "hc"), []);
  const remote = fake({ shows: Infinity, late: 3, address: "vps/t9" });
  assert.deepEqual(await back(remote, { own: { ...BACK_OWN, id: ID } }), { failure: "shown", address: "vps/t9", ended: false });
  assert.deepEqual(remote.calls.filter(([kind]) => kind === "hc"), []);
});

test("claudeBack keeps a terminal whose Claude Code it confirmed when the chat closed or the takeover changed while it ran, out of zoom, and closes its terminal when a step throws", async () => {
  const closed = fake({ zoomed: true, beside: "p1" });
  assert.deepEqual(await back(closed, { still: () => false }), { failure: "closed", address: "t9", kept: true });
  assert.ok(!closed.calls.some(([kind, name]) => (kind === "run" && name === "pane.close") || (kind === "hc" && name[0] === "kill")));
  assert.ok(closed.panes().some((p) => p.pane === "new1") && closed.panes().every((p) => !p.zoomed));
  assert.deepEqual(touches(closed.calls, "t2"), []);
  const taken = fake({ beside: "p1", starts: 1000, sessions: (n) => [entry(n >= 2 ? { modified_at: SESSION_AT + 5 } : {})] });
  assert.deepEqual(await back(taken, { own: { ...BACK_OWN, id: ID }, hostOf: () => HOST, still: () => false }), { failure: "closed", address: "t9", kept: true });
  assert.ok(taken.clock() < CLAUDE_WAIT_MS, "the sessions read confirmed Claude Code before the wait ran out");
  assert.ok(!taken.calls.some(([kind, name]) => (kind === "run" && name === "pane.close") || (kind === "hc" && name[0] === "kill")));
  const broken = fake({ beside: "p1" });
  let reads = 0;
  const io = { ...broken.io, terminals: () => {
    reads += 1;
    if (reads > 1) throw new Error("terminals gone");
    return broken.io.terminals();
  } };
  assert.deepEqual(await back(broken, { io }), { failure: "error", reason: "terminals gone", address: "t9", ended: true });
  assert.deepEqual(backRuns(broken).slice(1), [["pane.swap", { pane: "new1", target: "chat1" }], ["pane.close", { pane: "new1" }]]);
});
