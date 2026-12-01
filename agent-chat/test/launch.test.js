import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInstaller } from "../mods/agent-chat/install.js";
import { READ_LINES, REASON_CHARS, SHOW_HOST, START_MS, START_WAIT_MS, chatText, folderIn, launchChat, offerStart, runArgs, sessionOf, showsHost, startChat, startHost, takeStart } from "../mods/agent-chat/launch.js";
import { BEAT_MS, TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const OWN = JSON.parse(readFileSync(join(SOURCE, "version.json"), "utf8"));
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const ROOT = "/Users/me/.config/herdr-app/agent-chat";
const HOST = `${ROOT}/host/${OWN.version}/host.mjs`;
const MOD = "/Users/me/.config/herdr-app/mods/agent-chat/host";
const REMOTE_HOST = `.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`;
const STATE = `${ROOT}/hosts/${ID}/state.json`;

function hostIo({ address = "t35", stateAt = 0, exitAt = Infinity, words = "host: claude-not-found\n", run, homeReply, tail } = {}) {
  const io = { clock: 0, hcs: [], execs: [], reads: [], sleeps: [] };
  const written = () => io.clock >= stateAt;
  io.now = () => io.clock;
  io.sleep = async (ms) => {
    io.sleeps.push(ms);
    io.clock += ms;
  };
  io.read = async (path) => {
    io.reads.push(path);
    return path === STATE && written() ? "{}" : null;
  };
  io.hc = async (args) => {
    io.hcs.push(args);
    if (args[0] === "run") return run ? run(args) : { code: 0, stdout: JSON.stringify({ address }), stderr: "" };
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address, state: io.clock >= exitAt ? "finished" : "live" }), stderr: "" };
    if (args[0] === "read") return { code: 0, stdout: words, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  io.exec = async (command, args, options) => {
    io.execs.push({ command, args, options });
    if (args[0] === "-p") return homeReply ? homeReply() : { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[1] === "tail") return tail ? tail() : { code: written() ? 0 : 3, stdout: "", stderr: "" };
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  io.home = () => "/Users/me";
  io.settings = async () => null;
  return io;
}

const local = (io, rest = {}) => startHost({ id: ID, root: ROOT, host: HOST, cwd: "/work/demo", io, ...rest });
const kinds = (io) => io.hcs.map((args) => args[0]);

test("the hc run line holds exactly the doc's arguments and label, with no --on for this computer", () => {
  assert.deepEqual(runArgs({ id: ID, cwd: "/work/demo", host: HOST }), [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", "ac-5f0c2a9e-1b7d-4c3a-9e21-0d6f4", "--cwd", "/work/demo",
    "--label", `agent-chat.session=${ID}`,
    "--", "node", HOST, "run", "--id", ID,
  ]);
});

test("the hc name is ac- and the session id's first 29 characters, within hc's 1-32 of a-z 0-9 - _ .", () => {
  for (const id of [ID, "ffffffff-ffff-4fff-bfff-ffffffffffff", "00000000-0000-4000-8000-000000000000"]) {
    const args = runArgs({ id, cwd: "/w", host: HOST });
    const name = args[args.indexOf("--name") + 1];
    assert.equal(name, `ac-${id.slice(0, 29)}`);
    assert.equal(name.length, 32);
    assert.match(name, /^[a-z0-9][a-z0-9._-]{0,31}$/);
  }
});

test("a start offered for a session is taken once, by that session, while it is under the start window old", () => {
  const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const start = { folder: "/work/demo", space: "s1", tab: "tab4" };
  const offered = offerStart(offerStart(undefined, ID, start, 1000), OTHER, { folder: null, space: "s1", tab: null }, 1001);
  assert.deepEqual(takeStart(offered, ID, 1000 + START_MS - 1), { start: { ...start, at: 1000 }, rest: { [OTHER]: { folder: null, space: "s1", tab: null, at: 1001 } } });
  assert.deepEqual(takeStart(takeStart(offered, ID, 1002).rest, ID, 1003).start, null);
  assert.deepEqual(takeStart(offered, ID, 1000 + START_MS), { start: null, rest: { [OTHER]: { folder: null, space: "s1", tab: null, at: 1001 } } });
  assert.deepEqual(takeStart(offered, ID, 999).start, null);
  assert.deepEqual(takeStart(offered, "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11", 1002).start, null);
});

test("offering a start drops stale and malformed entries, and taking one never returns a malformed entry", () => {
  const good = { folder: "/w", space: "s1", tab: "t1", at: 1000 };
  const bad = {
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c12": { ...good, at: 1000 - START_MS },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c13": { ...good, at: "1000" },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c14": { ...good, space: null },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c15": { ...good, folder: 7 },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c16": { ...good, tab: {} },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c17": null,
    "5F0C2A9E-1B7D-4C3A-9E21-0D6F4B8A7C18": good,
  };
  assert.deepEqual(offerStart(bad, ID, { folder: "/w", space: "s1", tab: "t1" }, 1000), { [ID]: good });
  for (const id of Object.keys(bad)) assert.equal(takeStart(bad, id, 1000).start, null, id);
  for (const value of [null, "x", 7, [good]]) assert.deepEqual(takeStart(value, ID, 1000), { start: null, rest: {} });
});

test("a remote machine adds --on before the label", () => {
  assert.deepEqual(runArgs({ id: ID, machine: "vps", cwd: "/home/me/x", host: "/home/me/h.mjs" }), [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", "ac-5f0c2a9e-1b7d-4c3a-9e21-0d6f4", "--cwd", "/home/me/x", "--on", "vps",
    "--label", `agent-chat.session=${ID}`,
    "--", "node", "/home/me/h.mjs", "run", "--id", ID,
  ]);
});

test("the herdr.space and herdr.tab labels come only with both ids, as ids local to the machine", () => {
  const labels = (args) => args.filter((arg, at) => args[at - 1] === "--label");
  assert.deepEqual(labels(runArgs({ id: ID, cwd: "/w", host: HOST, space: "s1", tab: "tab4" })), [`agent-chat.session=${ID}`, "herdr.space=s1", "herdr.tab=tab4"]);
  assert.deepEqual(labels(runArgs({ id: ID, machine: "vps", cwd: "/w", host: HOST, space: "vps/s2", tab: "vps/tab7" })), [`agent-chat.session=${ID}`, "herdr.space=s2", "herdr.tab=tab7"]);
  assert.deepEqual(labels(runArgs({ id: ID, cwd: "/w", host: HOST, space: "s1", tab: null })), [`agent-chat.session=${ID}`]);
  const args = runArgs({ id: ID, cwd: "/w", host: HOST, space: "s1", tab: "tab4" });
  assert.ok(args.indexOf("herdr.tab=tab4") < args.indexOf("--"));
});

test("pane props name a session only with a lowercase UUID, and a machine only as a name", () => {
  assert.deepEqual(sessionOf({ session: ID, machine: null }), { id: ID, machine: null });
  assert.deepEqual(sessionOf({ session: ID, machine: "vps" }), { id: ID, machine: "vps" });
  assert.deepEqual(sessionOf({ session: ID, machine: "" }), { id: ID, machine: null });
  for (const session of [ID.toUpperCase(), `${ID}x`, "../x", 7, null, undefined]) assert.equal(sessionOf({ session, machine: null }), null, String(session));
  assert.equal(sessionOf({ terminal: "t1" }), null);
});

test("the showHost setting is on only for a literal true in settings.json", () => {
  assert.equal(SHOW_HOST, "agent-chat.showHost");
  assert.equal(showsHost(JSON.stringify({ [SHOW_HOST]: true })), true);
  for (const text of [JSON.stringify({ [SHOW_HOST]: "true" }), JSON.stringify({ [SHOW_HOST]: 1 }), "{}", "not json", null, "null"]) assert.equal(showsHost(text), false, String(text));
});

test("the host's folder is the space's folder, with ~ expanded, or the machine's home", () => {
  assert.equal(folderIn("/work/demo", "/home/me"), "/work/demo");
  assert.equal(folderIn("~/work", "/home/me"), "/home/me/work");
  assert.equal(folderIn("~", "/home/me"), "/home/me");
  assert.equal(folderIn("", "/home/me"), "/home/me");
  assert.equal(folderIn(null, "/home/me"), "/home/me");
});

test("a host whose state.json is there at the first check starts without a wait", async () => {
  const io = hostIo();
  assert.deepEqual(await local(io), { ok: true, address: "t35" });
  assert.deepEqual(kinds(io), ["run"]);
  assert.deepEqual(io.reads, [STATE]);
  assert.deepEqual(io.sleeps, []);
});

test("the start reads state.json every beat until it exists", async () => {
  const io = hostIo({ stateAt: 3 * BEAT_MS });
  assert.deepEqual(await local(io), { ok: true, address: "t35" });
  assert.deepEqual(io.sleeps, [BEAT_MS, BEAT_MS, BEAT_MS]);
  assert.equal(io.reads.length, 4);
  assert.deepEqual(io.hcs.filter((args) => args[0] === "get"), Array(3).fill(["get", "t35", "--json"]));
});

test("a host that exits before state.json is a failed start with the end of its terminal output", async () => {
  const io = hostIo({ stateAt: Infinity, exitAt: 2 * BEAT_MS, words: "\nstarting\nclaude was not found\n\n" });
  assert.deepEqual(await local(io), { ok: false, error: "exited", reason: "starting\nclaude was not found" });
  assert.deepEqual(io.hcs.at(-1), ["read", "t35", "--lines", String(READ_LINES)]);
  assert.equal(READ_LINES, 20);
  assert.ok(!kinds(io).includes("kill"));
});

test("an exit reason keeps only its last characters", async () => {
  const io = hostIo({ stateAt: Infinity, exitAt: 0, words: `${"a".repeat(REASON_CHARS)}END` });
  const outcome = await local(io);
  assert.equal(outcome.reason.length, REASON_CHARS);
  assert.ok(outcome.reason.endsWith("END"));
});

test("a host that exits right after it wrote state.json still starts", async () => {
  const io = hostIo({ stateAt: BEAT_MS, exitAt: 0 });
  let checks = 0;
  const read = io.read;
  io.read = async (path) => {
    checks += 1;
    return checks === 2 ? "{}" : read(path);
  };
  assert.deepEqual(await local(io), { ok: true, address: "t35" });
  assert.deepEqual(io.sleeps, []);
});

test("an exited host with no terminal output still fails, with no reason", async () => {
  const io = hostIo({ stateAt: Infinity, exitAt: 0, words: "  \n" });
  assert.deepEqual(await local(io), { ok: false, error: "exited", reason: null });
});

test("no state.json within start wait is a failed start, and the host is killed", async () => {
  assert.equal(START_WAIT_MS, 30000);
  const io = hostIo({ stateAt: Infinity });
  assert.deepEqual(await local(io), { ok: false, error: "timeout", reason: null });
  assert.equal(io.clock, START_WAIT_MS);
  assert.equal(io.sleeps.length, START_WAIT_MS / BEAT_MS);
  assert.deepEqual(io.hcs.at(-1), ["kill", "t35"]);
});

test("state.json found at the last check of start wait is a start, not a timeout", async () => {
  const io = hostIo({ stateAt: START_WAIT_MS });
  assert.deepEqual(await local(io), { ok: true, address: "t35" });
  assert.ok(!kinds(io).includes("kill"));
});

test("an hc get that cannot answer is not taken as an exit", async () => {
  const io = hostIo({ stateAt: 2 * BEAT_MS });
  const hc = io.hc;
  io.hc = async (args) => (args[0] === "get" ? { code: 1, stdout: "", stderr: "no" } : hc(args));
  assert.deepEqual(await local(io), { ok: true, address: "t35" });
});

test("an hc run that fails or prints no address is a failed start with hc's reason, and nothing waits", async () => {
  const cases = [
    [() => ({ code: 1, stdout: "", stderr: JSON.stringify({ error: { message: "no such folder" } }) }), "no such folder"],
    [() => ({ code: 1, stdout: "", stderr: "plain failure\n" }), "plain failure"],
    [() => ({ code: 0, stdout: "{}", stderr: "" }), "{}"],
    [() => { throw new Error("hc is missing"); }, "hc is missing"],
  ];
  for (const [run, reason] of cases) {
    const io = hostIo({ run });
    assert.deepEqual(await local(io), { ok: false, error: "hc", reason });
    assert.deepEqual(kinds(io), ["run"]);
    assert.deepEqual(io.reads, []);
  }
});

test("on a remote machine the wait calls tail --from latest through on, and code 3 means not yet", async () => {
  const io = hostIo({ stateAt: BEAT_MS });
  const outcome = await startHost({ id: ID, machine: "vps", host: "/home/me/h.mjs", cwd: "/home/me", io });
  assert.deepEqual(outcome, { ok: true, address: "t35" });
  const tails = io.execs.filter((call) => call.args[1] === "tail");
  assert.deepEqual(tails.map((call) => call.args), Array(2).fill(["/home/me/h.mjs", "tail", "--id", ID, "--from", "latest"]));
  assert.deepEqual(tails.map((call) => call.options), [{ on: "vps", timeout: TAIL_TIMEOUT_MS }, { on: "vps", timeout: START_WAIT_MS - BEAT_MS }]);
  assert.deepEqual(io.reads, []);
});

test("a remote tail that rejects is not yet a start", async () => {
  const io = hostIo({ stateAt: Infinity, tail: () => { throw new Error("down"); } });
  assert.deepEqual(await startHost({ id: ID, machine: "vps", host: "/h", cwd: "/", io }), { ok: false, error: "timeout", reason: null });
});

test("a remote start finds the machine's home, and passes absolute paths to hc run", async () => {
  const io = hostIo();
  const ready = { ok: true, root: "~/.config/herdr-app/agent-chat", host: REMOTE_HOST };
  const outcome = await startChat({ id: ID, machine: "vps", start: { folder: "~/work", space: "vps/s2", tab: "vps/tab7" }, ready, io });
  assert.deepEqual(outcome, { ok: true, address: "t35" });
  assert.deepEqual(io.execs[0], { command: "node", args: ["-p", "require('os').homedir()"], options: { on: "vps" } });
  assert.deepEqual(io.hcs[0], runArgs({ id: ID, machine: "vps", cwd: "/home/me/work", host: `/home/me/${REMOTE_HOST}` }));
});

test("a remote start with no home folder fails before hc run", async () => {
  for (const homeReply of [() => ({ code: 0, stdout: "relative\n", stderr: "" }), () => ({ code: 1, stdout: "", stderr: "" }), () => { throw new Error("down"); }]) {
    const io = hostIo({ homeReply });
    const ready = { ok: true, root: "~/.config/herdr-app/agent-chat", host: REMOTE_HOST };
    assert.deepEqual(await startChat({ id: ID, machine: "vps", start: { folder: "" }, ready, io }), { ok: false, error: "home", reason: null });
    assert.deepEqual(io.hcs, []);
  }
});

test("with showHost on, the start labels the host for the chat's space and tab, and with it off it does not", async () => {
  const ready = { ok: true, root: ROOT, host: HOST };
  const start = { folder: "/work/demo", space: "s1", tab: "tab4" };
  const on = hostIo();
  on.settings = async () => JSON.stringify({ zoom: 1, [SHOW_HOST]: true });
  await startChat({ id: ID, start, ready, io: on });
  assert.deepEqual(on.hcs[0], runArgs({ id: ID, cwd: "/work/demo", host: HOST, space: "s1", tab: "tab4" }));
  assert.ok(on.hcs[0].includes("herdr.space=s1") && on.hcs[0].includes("herdr.tab=tab4"));
  for (const settings of [async () => JSON.stringify({ [SHOW_HOST]: false }), async () => null, async () => { throw new Error("unreadable"); }]) {
    const off = hostIo();
    off.settings = settings;
    await startChat({ id: ID, start, ready, io: off });
    assert.deepEqual(off.hcs[0], runArgs({ id: ID, cwd: "/work/demo", host: HOST }));
    assert.ok(!off.hcs[0].some((arg) => arg.startsWith("herdr.")));
  }
});

test("a local start runs from the space's folder, or from home when the space has none", async () => {
  const ready = { ok: true, root: ROOT, host: HOST };
  const io = hostIo();
  await startChat({ id: ID, start: { folder: "" }, ready, io });
  assert.deepEqual(io.hcs[0], runArgs({ id: ID, cwd: "/Users/me", host: HOST }));
  assert.ok(!io.execs.some((call) => call.args[0] === "-p"));
});

function launcher(io) {
  return createInstaller({ source: MOD, root: ROOT, exec: io.exec, read: async (path) => readFileSync(join(SOURCE, path.slice(MOD.length + 1))) });
}

test("a launch checks the install on the machine first, then runs hc run, and returns the ready install", async () => {
  const io = hostIo();
  const order = [];
  const exec = io.exec;
  io.exec = async (...call) => {
    order.push(`exec ${call[1][1] ?? call[1][0]}`);
    return exec(...call);
  };
  const hc = io.hc;
  io.hc = async (args) => {
    order.push(`hc ${args[0]}`);
    return hc(args);
  };
  const shown = [];
  const ready = await launchChat({ id: ID, start: { folder: "/work/demo" }, installer: launcher(io), io, show: (patch) => shown.push(patch) });
  assert.deepEqual(ready, { ok: true, root: ROOT, host: HOST });
  assert.deepEqual(order, ["exec version", "hc run"]);
  assert.deepEqual(io.execs[0], { command: "node", args: [HOST, "version"], options: { on: null } });
  assert.deepEqual(shown.filter((patch) => "starting" in patch), [{ starting: true }, { starting: false }]);
});

test("a launch with no start to make only checks the install, and runs no hc", async () => {
  const io = hostIo();
  assert.deepEqual(await launchChat({ id: ID, installer: launcher(io), io, show: () => {} }), { ok: true, root: ROOT, host: HOST });
  assert.deepEqual(io.hcs, []);
});

test("an install that fails shows its status and starts nothing", async () => {
  const io = hostIo();
  io.exec = async () => {
    throw new Error("node: command not found");
  };
  const shown = [];
  assert.equal(await launchChat({ id: ID, start: { folder: "/w" }, installer: launcher(io), io, show: (patch) => shown.push(patch) }), null);
  assert.deepEqual(shown.at(-1), { install: { state: "failed", error: "no-node", reason: "node: command not found" } });
  assert.deepEqual(io.hcs, []);
});

test("a start that fails shows its reason and clears the machine's ready entry, so the next launch checks again", async () => {
  const io = hostIo({ stateAt: Infinity, exitAt: 0, words: "host.mjs: cannot find module\n" });
  const installer = launcher(io);
  const versions = () => io.execs.filter((call) => call.args[1] === "version").length;
  const shown = [];
  assert.equal(await launchChat({ id: ID, start: { folder: "/w" }, installer, io, show: (patch) => shown.push(patch) }), null);
  assert.deepEqual(shown.at(-1), { starting: false, failure: { ok: false, error: "exited", reason: "host.mjs: cannot find module" } });
  assert.equal(installer.status(null), null);
  assert.equal(versions(), 1);
  await launchChat({ id: ID, start: { folder: "/w" }, installer, io, show: () => {} });
  assert.equal(versions(), 2);
});

test("a start that succeeds keeps the ready entry, so the next launch does not check again", async () => {
  const io = hostIo();
  const installer = launcher(io);
  await launchChat({ id: ID, start: { folder: "/w" }, installer, io, show: () => {} });
  await launchChat({ id: ID, start: { folder: "/w" }, installer, io, show: () => {} });
  assert.equal(io.execs.filter((call) => call.args[1] === "version").length, 1);
});

test("forget clears only a ready entry, never a check that runs or a failure", async () => {
  let release;
  const io = hostIo();
  io.exec = (command, args) => (args[1] === "version" ? new Promise((resolve) => { release = resolve; }) : { code: 1, stdout: "", stderr: "" });
  const installer = launcher(io);
  const running = installer.ensure("vps");
  installer.forget("vps");
  assert.deepEqual(installer.status("vps"), { state: "checking" });
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release({ code: 0, stdout: JSON.stringify(OWN), stderr: "" });
  await running;
  assert.deepEqual(installer.status("vps"), { state: "ready" });
  installer.forget("vps");
  assert.equal(installer.status("vps"), null);
});

test("each chat state the launcher can be in has a text, a failure's text names its reason, and an attached chat has none", () => {
  const base = { machine: null, install: null, starting: false, failure: null, attached: false, end: null };
  const texts = [
    chatText(base),
    chatText({ ...base, starting: true }),
    chatText({ ...base, install: { state: "checking" } }),
    chatText({ ...base, install: { state: "installing" } }),
    chatText({ ...base, install: { state: "failed", error: "npm", reason: "E404 registry" } }),
    chatText({ ...base, failure: { ok: false, error: "exited", reason: "claude was not found" } }),
    chatText({ ...base, failure: { ok: false, error: "timeout", reason: null } }),
    chatText({ ...base, failure: { ok: false, error: "hc", reason: "no such folder" } }),
    chatText({ ...base, failure: { ok: false, error: "home", reason: null } }),
    chatText({ ...base, attached: true, end: { kind: "missing" } }),
    chatText({ ...base, attached: true, end: { kind: "mismatch", protocol: 2 } }),
    chatText({ ...base, attached: true, end: { kind: "refused", reason: "bad id" } }),
  ];
  assert.ok(texts.every((text) => typeof text === "string" && text.length > 0));
  assert.equal(new Set(texts).size, texts.length);
  assert.match(texts[4], /E404 registry/);
  assert.match(texts[5], /claude was not found/);
  assert.match(texts[7], /no such folder/);
  assert.match(texts[11], /bad id/);
  assert.match(chatText({ ...base, machine: "vps", starting: true }), /vps/);
  assert.equal(chatText({ ...base, attached: true }), null);
  assert.equal(chatText({ ...base, attached: true, install: { state: "ready" } }), null);
  assert.equal(chatText({ ...base, attached: true, end: { kind: "ended", reason: "claude-exited" } }), null);
});

test("each remote tail of the wait gets at most the time left before start wait ends, so a stalled tail cannot stretch the wait", async () => {
  const io = hostIo({ stateAt: Infinity });
  io.exec = async (command, args, options) => {
    io.execs.push({ command, args, options });
    io.clock += options.timeout;
    throw new Error("timed out");
  };
  const outcome = await startHost({ id: ID, machine: "vps", host: "/h", cwd: "/", io });
  assert.deepEqual(outcome, { ok: false, error: "timeout", reason: null });
  assert.ok(io.clock <= START_WAIT_MS + BEAT_MS, String(io.clock));
  assert.ok(io.execs.every((call) => call.options.timeout >= 1 && call.options.timeout <= TAIL_TIMEOUT_MS));
  assert.equal(io.execs[0].options.timeout, START_WAIT_MS);
});

test("an hc run whose stderr is longer than the reason bound keeps its last characters", async () => {
  const stderr = `${"x".repeat(REASON_CHARS + 500)}TAIL`;
  const io = hostIo({ run: () => ({ code: 1, stdout: "", stderr }) });
  const outcome = await local(io);
  assert.equal(outcome.error, "hc");
  assert.equal(outcome.reason, stderr.slice(-REASON_CHARS));
});

test("an hc run that throws a long error keeps only the last characters of its message", async () => {
  const message = `${"y".repeat(REASON_CHARS + 10)}END`;
  const io = hostIo({ run: () => { throw new Error(message); } });
  assert.deepEqual(await local(io), { ok: false, error: "hc", reason: message.slice(-REASON_CHARS) });
});

test("an hc kill that rejects at start wait still gives a timeout", async () => {
  const io = hostIo({ stateAt: Infinity });
  const hc = io.hc;
  io.hc = async (args) => {
    if (args[0] === "kill") {
      io.hcs.push(args);
      throw new Error("no such terminal");
    }
    return hc(args);
  };
  assert.deepEqual(await local(io), { ok: false, error: "timeout", reason: null });
  assert.deepEqual(io.hcs.at(-1), ["kill", "t35"]);
});
