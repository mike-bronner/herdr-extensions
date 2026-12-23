import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInstaller } from "../mods/agent-chat/install.js";
import { ERROR_CHARS, HOOK_NAME_CHARS, READ_LINES, REASON_CHARS, START_HOOKS, START_MS, START_STEP_MS, START_WAIT_MS, UNSENT_CHARS, chatText, createStarting, endText, folderIn, launchChat, listSessions, offerStart, readSessions, resumable, resumeChat, resumeText, runArgs, sessionOf, startChat, startHost, startingText, takeStart, unsentOf, unsentShown } from "../mods/agent-chat/launch.js";
import { BEAT_MS, STALE_MS, TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const OWN = JSON.parse(readFileSync(join(SOURCE, "version.json"), "utf8"));
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const ROOT = "/Users/me/.config/herdr-app/agent-chat";
const HOST = `${ROOT}/host/${OWN.version}/host.mjs`;
const MOD = "/Users/me/.config/herdr-app/mods/agent-chat/host";
const REMOTE_HOST = `.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`;
const STATE = `${ROOT}/hosts/${ID}/state.json`;

function hostIo({ address = "t35", stateAt = 0, exitAt = Infinity, words = "host: claude-not-found\n", run, homeReply, tail } = {}) {
  const io = { clock: 0, hcs: [], execs: [], reads: [], sleeps: [], watches: [], cancels: 0 };
  const written = () => io.clock >= stateAt;
  io.now = () => io.clock;
  io.watch = (dir) => {
    io.watches.push(dir);
    const pending = new Promise(() => {});
    pending.cancel = () => {
      io.cancels += 1;
    };
    return pending;
  };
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
  const start = { folder: "/work/demo" };
  const offered = offerStart(offerStart(undefined, ID, start, 1000), OTHER, { folder: null }, 1001);
  assert.deepEqual(takeStart(offered, ID, 1000 + START_MS - 1), { start: { ...start, at: 1000 }, rest: { [OTHER]: { folder: null, at: 1001 } } });
  assert.deepEqual(takeStart(takeStart(offered, ID, 1002).rest, ID, 1003).start, null);
  assert.deepEqual(takeStart(offered, ID, 1000 + START_MS), { start: null, rest: { [OTHER]: { folder: null, at: 1001 } } });
  assert.deepEqual(takeStart(offered, ID, 999).start, null);
  assert.deepEqual(takeStart(offered, "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11", 1002).start, null);
});

test("offering a start drops stale and malformed entries, and taking one never returns a malformed entry", () => {
  const good = { folder: "/w", at: 1000 };
  const bad = {
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c12": { ...good, at: 1000 - START_MS },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c13": { ...good, at: "1000" },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c15": { ...good, folder: 7 },
    "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c17": null,
    "5F0C2A9E-1B7D-4C3A-9E21-0D6F4B8A7C18": good,
  };
  assert.deepEqual(offerStart(bad, ID, { folder: "/w" }, 1000), { [ID]: good });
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

test("pane props name a session only with a lowercase UUID, and a machine only as a name", () => {
  assert.deepEqual(sessionOf({ session: ID, machine: null }), { id: ID, machine: null });
  assert.deepEqual(sessionOf({ session: ID, machine: "vps" }), { id: ID, machine: "vps" });
  assert.deepEqual(sessionOf({ session: ID, machine: "" }), { id: ID, machine: null });
  for (const session of [ID.toUpperCase(), `${ID}x`, "../x", 7, null, undefined]) assert.equal(sessionOf({ session, machine: null }), null, String(session));
  assert.equal(sessionOf({ terminal: "t1" }), null);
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

test("the start reads state.json at least every beat until it exists, when nothing changes in the hosts folder", async () => {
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
  const io = hostIo({ stateAt: 2 * START_STEP_MS });
  const outcome = await startHost({ id: ID, machine: "vps", host: "/home/me/h.mjs", cwd: "/home/me", io });
  assert.deepEqual(outcome, { ok: true, address: "t35" });
  const tails = io.execs.filter((call) => call.args[1] === "tail");
  assert.deepEqual(tails.map((call) => call.args), Array(3).fill(["/home/me/h.mjs", "tail", "--id", ID, "--from", "latest"]));
  assert.deepEqual(tails.map((call) => call.options), [{ on: "vps", timeout: TAIL_TIMEOUT_MS }, { on: "vps", timeout: START_WAIT_MS - START_STEP_MS }, { on: "vps", timeout: START_WAIT_MS - 2 * START_STEP_MS }]);
  assert.deepEqual(io.reads, []);
  assert.deepEqual(io.watches, [], "a remote host folder cannot be watched from here");
});

test("a remote wait calls tail again START_STEP_MS of 250 ms after each answer, and asks hc whether the host exited at most once a beat", async () => {
  assert.equal(START_STEP_MS, 250);
  const io = hostIo({ stateAt: 2 * BEAT_MS });
  assert.deepEqual(await startHost({ id: ID, machine: "vps", host: "/h", cwd: "/", io }), { ok: true, address: "t35" });
  assert.deepEqual(io.sleeps, Array((2 * BEAT_MS) / START_STEP_MS).fill(START_STEP_MS));
  assert.equal(io.execs.filter((call) => call.args[1] === "tail").length, (2 * BEAT_MS) / START_STEP_MS + 1);
  assert.deepEqual(kinds(io), ["run", "get", "get"]);
});

function watchedIo() {
  const io = hostIo({ stateAt: Infinity });
  const fires = [];
  let state = null;
  io.watch = (dir) => {
    io.watches.push(dir);
    let fire;
    const pending = new Promise((resolve) => {
      fire = resolve;
    });
    pending.cancel = () => {
      io.cancels += 1;
      fire([]);
    };
    fires.push(fire);
    return pending;
  };
  io.sleep = (ms) => {
    io.sleeps.push(ms);
    return new Promise(() => {});
  };
  io.read = async (path) => {
    io.reads.push(path);
    return path === STATE ? state : null;
  };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { io, tick, fire: async (paths) => fires.at(-1)(paths), write: () => { state = "{}"; } };
}

test("a local wait watches the hosts folder and reads state.json again at each change, so the start ends when the host writes it, with no beat", async () => {
  const w = watchedIo();
  const started = local(w.io);
  await w.tick();
  assert.deepEqual(w.io.watches, [`${ROOT}/hosts`]);
  assert.deepEqual(w.io.sleeps, [BEAT_MS], "a beat bounds the wait in case nothing changes");
  w.write();
  await w.fire([STATE]);
  assert.deepEqual(await started, { ok: true, address: "t35" });
  assert.equal(w.io.clock, 0);
  assert.deepEqual(w.io.reads, [STATE, STATE]);
  assert.equal(w.io.cancels, w.io.watches.length, "each watch is released");
});

test("a local wait woken by other hosts' changes reads state.json each time, but asks hc whether its host exited at most once a beat", async () => {
  const w = watchedIo();
  const started = local(w.io);
  for (let change = 0; change < 5; change += 1) {
    await w.tick();
    await w.fire([`${ROOT}/hosts/other/live.json`]);
  }
  await w.tick();
  w.write();
  await w.fire([STATE]);
  assert.deepEqual(await started, { ok: true, address: "t35" });
  assert.equal(w.io.reads.length, 7);
  assert.deepEqual(kinds(w.io), ["run", "get"]);
  assert.equal(w.io.watches.length, 7);
  assert.equal(w.io.cancels, 7);
});

test("a local wait whose watch cannot start, rejects or is released reads state.json every START_STEP_MS instead", async () => {
  const refused = hostIo({ stateAt: 2 * START_STEP_MS });
  refused.watch = () => {
    throw new Error("too many watches");
  };
  assert.deepEqual(await local(refused), { ok: true, address: "t35" });
  assert.deepEqual(refused.sleeps, [START_STEP_MS, START_STEP_MS]);
  for (const settle of [() => Promise.reject(new Error("no folder")), () => Promise.resolve([])]) {
    const io = hostIo({ stateAt: Infinity });
    let state = null;
    io.read = async (path) => {
      io.reads.push(path);
      return state;
    };
    io.watch = (dir) => {
      io.watches.push(dir);
      const pending = settle();
      pending.cancel = () => {
        io.cancels += 1;
      };
      return pending;
    };
    const waits = [];
    io.sleep = (ms) => {
      io.sleeps.push(ms);
      return new Promise((resolve) => waits.push({ ms, resolve }));
    };
    const started = local(io);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(io.sleeps, [BEAT_MS, START_STEP_MS]);
    state = "{}";
    waits.find((wait) => wait.ms === START_STEP_MS).resolve();
    assert.deepEqual(await started, { ok: true, address: "t35" });
    assert.equal(io.cancels, io.watches.length);
  }
});

test("a remote tail that rejects is not yet a start", async () => {
  const io = hostIo({ stateAt: Infinity, tail: () => { throw new Error("down"); } });
  assert.deepEqual(await startHost({ id: ID, machine: "vps", host: "/h", cwd: "/", io }), { ok: false, error: "timeout", reason: null });
});

test("a remote start finds the machine's home, and passes absolute paths to hc run", async () => {
  const io = hostIo();
  const ready = { ok: true, root: "~/.config/herdr-app/agent-chat", host: REMOTE_HOST };
  const outcome = await startChat({ id: ID, machine: "vps", start: { folder: "~/work" }, ready, io });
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

test("a start labels the host with its session only", async () => {
  const ready = { ok: true, root: ROOT, host: HOST };
  for (const machine of [null, "vps"]) {
    const io = hostIo();
    await startChat({ id: ID, machine, start: { folder: "/work/demo" }, ready, io });
    const args = io.hcs[0];
    assert.deepEqual(args.filter((arg, at) => args[at - 1] === "--label"), [`agent-chat.session=${ID}`]);
    assert.ok(!args.some((arg) => arg.startsWith("herdr.")));
  }
});

test("a new start that names an account folder runs its host under that account with --config-dir, here and remote, and a relative folder or none adds no flag", async () => {
  for (const [machine, ready] of [[null, { ok: true, root: ROOT, host: HOST }], ["vps", { ok: true, root: "~/.config/herdr-app/agent-chat", host: REMOTE_HOST }]]) {
    const io = hostIo();
    await startChat({ id: ID, machine, start: { folder: "/work/demo", account: "/Users/me/.claude-work" }, ready, io });
    const run = io.hcs[0];
    assert.deepEqual(run.slice(-2), ["--config-dir", "/Users/me/.claude-work"], String(machine));
    assert.ok(run.indexOf("--config-dir") > run.indexOf("--"), "the flag goes to the host, not to hc");
  }
  for (const account of [undefined, null, "", "x/.claude"]) {
    const io = hostIo();
    await startChat({ id: ID, start: { folder: "/work/demo", account }, ready: { ok: true, root: ROOT, host: HOST }, io });
    assert.ok(!io.hcs[0].includes("--config-dir"), JSON.stringify(account));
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
  assert.deepEqual(ready, { ok: true, root: ROOT, host: HOST, version: OWN.version });
  assert.deepEqual(order, ["exec version", "hc run"]);
  assert.deepEqual(io.execs[0], { command: "node", args: [HOST, "version"], options: { on: null } });
  assert.deepEqual(shown.filter((patch) => "starting" in patch), [{ starting: true }, { starting: false }]);
});

test("a launch while another caller's version check never settles installs the host itself and starts", { timeout: 10000 }, async () => {
  const io = hostIo();
  const exec = io.exec;
  let versions = 0;
  let placed = false;
  io.exec = async (command, args, options) => {
    if (args[0] === "-e") {
      io.execs.push({ command, args, options });
      placed = true;
      return { code: 0, stdout: JSON.stringify({ ok: true, version: OWN.version }), stderr: "" };
    }
    if (args[1] === "version" && (versions += 1) === 1) return new Promise(() => {});
    if (args[1] === "version" && !placed) {
      io.execs.push({ command, args, options });
      return { code: 1, stdout: "", stderr: "Cannot find module" };
    }
    return exec(command, args, options);
  };
  const installer = launcher(io);
  installer.ensure(null);
  const shown = [];
  const ready = await launchChat({ id: ID, start: { folder: "/work/demo" }, installer, io, show: (patch) => shown.push(patch) });
  assert.deepEqual(ready, { ok: true, root: ROOT, host: HOST, version: OWN.version });
  assert.deepEqual(shown.filter((patch) => "install" in patch).map((patch) => patch.install.state), ["checking", "installing", "ready"]);
  assert.deepEqual(kinds(io).filter((kind) => kind === "run"), ["run"]);
  assert.deepEqual(shown.at(-1), { starting: false });
});

test("a launch with no start to make only checks the install, and runs no hc", async () => {
  const io = hostIo();
  assert.deepEqual(await launchChat({ id: ID, installer: launcher(io), io, show: () => {} }), { ok: true, root: ROOT, host: HOST, version: OWN.version });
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

test("forget during a check leaves that check's ready in place, and forget after it makes the next ensure check again", async () => {
  let release;
  let versions = 0;
  const io = hostIo();
  io.exec = (command, args) => {
    if (args[1] !== "version") return { code: 1, stdout: "", stderr: "" };
    versions += 1;
    return new Promise((resolve) => { release = resolve; });
  };
  const installer = launcher(io);
  const running = installer.ensure("vps");
  installer.forget("vps");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release({ code: 0, stdout: JSON.stringify(OWN), stderr: "" });
  await running;
  assert.equal((await installer.ensure("vps")).ok, true);
  assert.equal(versions, 1);
  installer.forget("vps");
  const again = installer.ensure("vps");
  while (versions < 2) await new Promise((resolve) => setImmediate(resolve));
  release({ code: 0, stdout: JSON.stringify(OWN), stderr: "" });
  assert.equal((await again).ok, true);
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

const hookLine = (subtype, id, extra = {}) => ({ seq: 1, at: 1, kind: "sdk", msg: { type: "system", subtype, hook_id: id, hook_name: "SessionStart:startup", hook_event: "SessionStart", ...extra } });

test("createStarting follows SessionStart hooks until an initialize line or init, and starts over on reset", () => {
  const starting = createStarting();
  assert.deepEqual(starting.state(), { hooks: [] });
  starting.line(hookLine("hook_started", "h1"));
  starting.line(hookLine("hook_started", "h2", { hook_name: "x".repeat(HOOK_NAME_CHARS + 10) }));
  starting.line(hookLine("hook_started", "h1"));
  starting.line(hookLine("hook_response", "h1", { exit_code: 0, outcome: "success" }));
  starting.line(hookLine("hook_response", "h9"));
  starting.line(hookLine("hook_started", "h3", { hook_event: "PreToolUse" }));
  starting.line(hookLine("hook_started", "h4", { hook_name: 5 }));
  starting.line({ seq: 2, at: 1, kind: "history", msg: hookLine("hook_started", "h5").msg });
  starting.line(hookLine("hook_started", 6));
  assert.deepEqual(starting.state(), { hooks: [{ name: "SessionStart:startup", done: true }, { name: "x".repeat(HOOK_NAME_CHARS), done: false }, { name: "SessionStart", done: false }] });
  starting.line({ seq: 3, at: 1, kind: "initialize", claude_code_version: "2.1.332" });
  assert.equal(starting.state(), null);
  starting.line(hookLine("hook_started", "h7"));
  assert.equal(starting.state(), null);
  starting.reset();
  assert.deepEqual(starting.state(), { hooks: [] });
  starting.init();
  assert.equal(starting.state(), null);
});

test("createStarting keeps at most START_HOOKS hooks", () => {
  const starting = createStarting();
  for (let n = 0; n <= START_HOOKS; n += 1) starting.line(hookLine("hook_started", `h${n}`));
  assert.equal(starting.state().hooks.length, START_HOOKS);
});

test("startingText is null once started, and otherwise differs with the hooks' progress", () => {
  assert.equal(startingText(null), null);
  const none = startingText({ hooks: [] });
  const waiting = startingText({ hooks: [{ name: "SessionStart:startup", done: false }] });
  const done = startingText({ hooks: [{ name: "SessionStart:startup", done: true }] });
  assert.ok(none && waiting && done);
  assert.equal(new Set([none, waiting, done]).size, 3);
  assert.ok(waiting.includes("SessionStart:startup"));
});

const UNSENT = [{ qid: "q1", text: "Then run the tests.", paths: ["/work/a.md"] }];
const ENDED_STATE = { protocol: 1, run: 3, cwd: "/work/demo", session_id: ID, beat_at: 0, ended: { at: 1, code: 0, reason: "stopped", unsent: UNSENT }, queue: { paused: false, items: [] } };
const aliveIn = (session) => () => ({ code: 0, stdout: JSON.stringify({ sessions: [{ session_id: session, host: "alive" }, { session_id: ID, host: "ended" }] }), stderr: "" });

function resumeIo({ state = ENDED_STATE, newAt = 0, sessions = aliveIn("other") } = {}) {
  const io = hostIo();
  io.order = [];
  io.kept = [];
  let started = null;
  const current = () => (state && started !== null && io.clock >= started + newAt ? { ...state, run: state.run + 1, ended: null, beat_at: io.clock } : state);
  io.read = async (path) => {
    io.reads.push(path);
    io.order.push("read");
    return path === STATE && current() ? JSON.stringify(current()) : null;
  };
  const hc = io.hc;
  io.hc = async (args) => {
    io.order.push(`hc ${args[0]}`);
    if (args[0] === "run") started = io.clock;
    return hc(args);
  };
  const exec = io.exec;
  io.exec = async (command, args, options) => {
    io.order.push(`exec ${args[1] ?? args[0]}`);
    if (args[1] === "sessions") {
      io.execs.push({ command, args, options });
      return sessions();
    }
    if (args[1] === "tail") {
      io.execs.push({ command, args, options });
      return current() ? { code: 0, stdout: JSON.stringify({ protocol: 1, run: current().run, lines: [], state: current(), alive: false }), stderr: "" } : { code: 3, stdout: "", stderr: "" };
    }
    return exec(command, args, options);
  };
  io.keep = (unsent) => {
    io.order.push("keep");
    io.kept.push(unsent);
  };
  return io;
}

const resumeOf = (io, machine = null) => resumeChat({ id: ID, machine, installer: launcher(io), io, show: () => {}, keep: io.keep });

test("a resume checks the install, reads state.json, asks sessions, keeps the unsent messages, then runs hc run with --resume in state.json's folder", async () => {
  const io = resumeIo();
  const outcome = await resumeOf(io);
  assert.deepEqual(outcome, { ready: { ok: true, root: ROOT, host: HOST, version: OWN.version } });
  assert.deepEqual(io.order, ["exec version", "read", "exec sessions", "keep", "hc run", "read"]);
  assert.deepEqual(io.execs.find((call) => call.args[1] === "sessions"), { command: "node", args: [HOST, "sessions", "--cwd", "/work/demo"], options: { on: null, timeout: TAIL_TIMEOUT_MS } });
  assert.deepEqual(io.kept, [UNSENT]);
  const run = io.hcs.find((args) => args[0] === "run");
  assert.deepEqual(run, runArgs({ id: ID, cwd: "/work/demo", host: HOST, resume: true }));
  assert.deepEqual(run.slice(run.indexOf("--")), ["--", "node", HOST, "run", "--id", ID, "--resume"]);
  assert.deepEqual(run.slice(run.indexOf("--cwd"), run.indexOf("--cwd") + 2), ["--cwd", "/work/demo"]);
});

test("a resume checks the install again even when this mod copy found it ready before", async () => {
  const io = resumeIo();
  const installer = launcher(io);
  await installer.ensure(null);
  await resumeChat({ id: ID, installer, io, show: () => {}, keep: io.keep });
  assert.equal(io.execs.filter((call) => call.args[1] === "version").length, 2);
});

test("a resume does not take the old run's state.json as its start, and waits a beat at a time for the new run", async () => {
  const io = resumeIo({ newAt: 2 * BEAT_MS });
  assert.deepEqual(await resumeOf(io), { ready: { ok: true, root: ROOT, host: HOST, version: OWN.version } });
  assert.deepEqual(io.hcs.find((args) => args[0] === "run"), runArgs({ id: ID, cwd: "/work/demo", host: HOST, resume: true }));
  const after = io.order.slice(io.order.indexOf("hc run") + 1);
  assert.deepEqual(after.slice(0, 2), ["read", "hc get"], "the old run's state.json is not a start");
  assert.ok(io.sleeps.includes(BEAT_MS));
  const late = resumeIo({ newAt: Infinity });
  assert.deepEqual((await resumeOf(late)).failure, { ok: false, error: "timeout", reason: null });
  assert.ok(late.hcs.some((args) => args[0] === "kill"));
});

test("a resume of a host that still runs, such as one another pane resumed, only reattaches, and keeps none of the old run's unsent messages", async () => {
  const io = resumeIo({ state: { ...ENDED_STATE, ended: null, beat_at: 10 ** 12, queue: { paused: false, items: UNSENT } } });
  assert.deepEqual(await resumeOf(io), { ready: { ok: true, root: ROOT, host: HOST, version: OWN.version } });
  assert.deepEqual(io.hcs, []);
  assert.deepEqual(io.kept, [[]]);
  assert.ok(!io.order.includes("exec sessions"));
});

test("a resume of a lost host keeps its queued items and resumes it", async () => {
  const items = [{ qid: "q2", text: "Queued", paths: [], at: 1 }];
  const io = resumeIo({ state: { ...ENDED_STATE, ended: null, beat_at: 0, queue: { paused: false, items } } });
  io.clock = STALE_MS + 1;
  assert.deepEqual(await resumeOf(io), { ready: { ok: true, root: ROOT, host: HOST, version: OWN.version } });
  assert.deepEqual(io.hcs.find((args) => args[0] === "run"), runArgs({ id: ID, cwd: "/work/demo", host: HOST, resume: true }));
  assert.deepEqual(io.kept, [[{ qid: "q2", text: "Queued", paths: [] }]]);
});

test("a resume starts nothing and keeps nothing when sessions names a live host, cannot answer, or state.json is missing, of another protocol or names no folder", async () => {
  const cases = [
    [{ sessions: aliveIn(ID) }, "running"],
    [{ sessions: () => ({ code: 1, stdout: JSON.stringify({ error: "unreadable" }), stderr: "" }) }, "sessions"],
    [{ sessions: () => { throw new Error("down"); } }, "sessions"],
    [{ sessions: () => ({ code: 0, stdout: "{}", stderr: "" }) }, "sessions"],
    [{ state: null }, "state"],
    [{ state: { ...ENDED_STATE, protocol: 2 } }, "state"],
    [{ state: { ...ENDED_STATE, cwd: null } }, "state"],
    [{ state: { ...ENDED_STATE, cwd: "work/demo" } }, "state"],
  ];
  for (const [options, error] of cases) {
    const io = resumeIo(options);
    assert.deepEqual((await resumeOf(io)).failure, { error, reason: null }, error);
    assert.deepEqual(io.hcs, []);
    assert.deepEqual(io.kept, []);
  }
});

test("a resume asks sessions about the session id state.json names, as after /clear", async () => {
  const cleared = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  const io = resumeIo({ state: { ...ENDED_STATE, session_id: cleared }, sessions: aliveIn(cleared) });
  assert.equal((await resumeOf(io)).failure.error, "running");
});

test("a resume whose install fails starts nothing and says why", async () => {
  const io = resumeIo();
  io.exec = async () => {
    throw new Error("node: command not found");
  };
  const outcome = await resumeOf(io);
  assert.equal(outcome.failure.error, "install");
  assert.match(outcome.failure.reason, /node: command not found/);
  assert.deepEqual(io.hcs, []);
});

const REMOTE_READY = { ready: { ok: true, root: "~/.config/herdr-app/agent-chat", host: REMOTE_HOST, version: OWN.version } };

test("a remote resume reads state through tail --from latest there, asks sessions there, and runs hc run with --on, absolute paths and --resume", async () => {
  const io = resumeIo({ state: { ...ENDED_STATE, cwd: "/home/me/site" } });
  assert.deepEqual(await resumeOf(io, "vps"), REMOTE_READY);
  assert.deepEqual(io.execs.find((call) => call.args[1] === "tail"), { command: "node", args: [REMOTE_HOST, "tail", "--id", ID, "--from", "latest"], options: { on: "vps", timeout: TAIL_TIMEOUT_MS } });
  assert.deepEqual(io.execs.find((call) => call.args[1] === "sessions"), { command: "node", args: [REMOTE_HOST, "sessions", "--cwd", "/home/me/site"], options: { on: "vps", timeout: TAIL_TIMEOUT_MS } });
  assert.deepEqual(io.hcs.find((args) => args[0] === "run"), runArgs({ id: ID, machine: "vps", cwd: "/home/me/site", host: `/home/me/${REMOTE_HOST}`, resume: true }));
  assert.ok(io.reads.length === 0);
});

test("a remote resume of a host that tail reports alive only reattaches", async () => {
  const io = resumeIo();
  const exec = io.exec;
  io.exec = async (command, args, options) => (args[1] === "tail" ? { code: 0, stdout: JSON.stringify({ protocol: 1, run: 3, lines: [], state: { ...ENDED_STATE, ended: null }, alive: true }), stderr: "" } : exec(command, args, options));
  assert.deepEqual(await resumeOf(io, "vps"), REMOTE_READY);
  assert.deepEqual(io.hcs, []);
});

test("a remote resume whose home lookup exits non-zero fails with home, and keeps nothing and runs no host", async () => {
  const io = resumeIo();
  const exec = io.exec;
  io.exec = async (command, args, options) => (args[0] === "-p" ? { code: 1, stdout: "", stderr: "node: not found" } : exec(command, args, options));
  assert.deepEqual(await resumeOf(io, "vps"), { failure: { error: "home", reason: null } });
  assert.deepEqual(io.kept, []);
  assert.deepEqual(io.hcs.filter((args) => args[0] === "run"), []);
});

test("with a shared installer, a resume whose start times out leaves no ready install for the machine, so the next ensure checks again", async () => {
  const io = resumeIo({ newAt: Infinity });
  const installer = launcher(io);
  const versions = () => io.execs.filter((call) => call.args[1] === "version").length;
  const outcome = await resumeChat({ id: ID, installer, io, show: () => {}, keep: io.keep });
  assert.equal(outcome.failure.error, "timeout");
  const before = versions();
  assert.equal((await installer.ensure(null)).ok, true);
  assert.equal(versions(), before + 1);
});

test("unsentOf takes ended.unsent after an exit and queue.items after a loss, and drops malformed items", () => {
  assert.deepEqual(unsentOf(ENDED_STATE), UNSENT);
  const items = [{ qid: "q", text: "A", paths: ["/a", 7, ""] }, { text: 5 }, null, "x", { text: "B" }];
  assert.deepEqual(unsentOf({ ended: null, queue: { items } }), [{ qid: "q", text: "A", paths: ["/a"] }, { qid: null, text: "B", paths: [] }]);
  assert.deepEqual(unsentOf({ ended: { unsent: null }, queue: { items } }), []);
  assert.deepEqual(unsentOf(null), []);
});

test("each exit reason the doc lists has its own Ended text, and the error, the signal and the unsent count reach it", () => {
  const reasons = ["claude-exited", "stopped", "signal", "claude-failed", "host-error", "interrupt-ignored", "claude-not-found", "session-exists", "session-not-found", "lost"];
  const texts = reasons.map((reason) => endText({ reason }));
  const unknown = endText({ reason: "something-else" });
  assert.equal(new Set([...texts, unknown]).size, reasons.length + 1);
  assert.match(endText({ reason: "claude-failed", error: "boom at line 3" }), /boom at line 3/);
  assert.match(endText({ reason: "signal", signal: "SIGTERM" }), /SIGTERM/);
  assert.notEqual(endText({ reason: "stopped" }, 2), endText({ reason: "stopped" }));
  assert.notEqual(endText({ reason: "stopped" }, 2), endText({ reason: "stopped" }, 1));
});

test("a stop the mod sent to restart an older host has its own Ended text in place of the stopped one", () => {
  assert.equal(endText({ reason: "stopped", upgrade: true }), "The agent-chat host stopped to restart on the current version.");
  assert.equal(endText({ reason: "stopped" }), "The session was stopped.");
});

test("endText keeps only the last ERROR_CHARS of a long error, and an error of white space alone adds nothing", () => {
  const text = endText({ reason: "claude-failed", error: `${"§".repeat(50)}${"¶".repeat(ERROR_CHARS)}` });
  assert.ok(text.endsWith("¶".repeat(ERROR_CHARS)));
  assert.ok(!text.includes("§"));
  assert.equal(endText({ reason: "claude-failed", error: " \n\t " }), endText({ reason: "claude-failed" }));
  assert.equal(endText({ reason: "claude-failed", error: null }), endText({ reason: "claude-failed" }));
});

test("every ended session is resumable except one whose exit reason is session-not-found, and a mismatch is not", () => {
  for (const reason of ["claude-exited", "stopped", "signal", "claude-failed", "host-error", "interrupt-ignored", "claude-not-found", "session-exists", "lost", null]) assert.equal(resumable({ kind: "ended", reason }), true, String(reason));
  assert.equal(resumable({ kind: "ended", reason: "session-not-found" }), false);
  assert.equal(resumable({ kind: "mismatch", protocol: 2 }), false);
  assert.equal(resumable(null), false);
});

test("unsentShown gives each well-formed unsent message as its text and paths, with the text cut to UNSENT_CHARS", () => {
  const long = "¶".repeat(UNSENT_CHARS + 10);
  const shown = unsentShown({ unsent: [{ text: long, paths: ["/work/a.md"] }, null, { text: 5 }, { text: "Short." }] });
  assert.equal(shown.length, 2);
  assert.ok(shown[0].startsWith("¶".repeat(UNSENT_CHARS)));
  assert.ok(!shown[0].includes("¶".repeat(UNSENT_CHARS + 1)));
  assert.ok(shown[0].includes("/work/a.md"));
  assert.ok(shown[1].startsWith("Short."));
  assert.deepEqual(unsentShown({ unsent: null }), []);
  assert.deepEqual(unsentShown(null), []);
});

test("the Ended text counts the messages listed for a session-not-found end, apart from the Resume count", () => {
  const lost = { kind: "ended", reason: "session-not-found" };
  const stopped = { kind: "ended", reason: "stopped" };
  assert.notEqual(endText(lost, 2), endText(lost));
  assert.notEqual(endText(lost, 2), endText(lost, 1));
  assert.notEqual(endText(lost, 2).slice(endText(lost).length), endText(stopped, 2).slice(endText(stopped).length));
});

test("each resume failure has its own text, and a start failure keeps the launcher's", () => {
  const texts = ["state", "sessions", "running"].map((error) => resumeText({ error, reason: null }, null));
  assert.equal(new Set(texts).size, 3);
  assert.equal(resumeText({ error: "install", reason: "Node is not installed." }, null), "Node is not installed.");
  assert.match(resumeText({ ok: false, error: "exited", reason: "refused: another host" }, "vps"), /refused: another host/);
});

const CONTINUE = { folder: "/work/demo", resume: true };

function continueIo({ state = null, sessions = aliveIn("other"), newAt = 0, tail = null } = {}) {
  const io = resumeIo({ state, sessions, newAt });
  let started = null;
  const fresh = () => started !== null && io.clock >= started + newAt;
  const current = () => (fresh() ? { protocol: 1, run: (state?.run ?? 0) + 1, ended: null, beat_at: io.clock } : state);
  io.read = async (path) => {
    io.reads.push(path);
    io.order.push("read");
    if (path !== STATE) return null;
    return current() ? JSON.stringify(current()) : null;
  };
  const hc = io.hc;
  io.hc = async (args) => {
    if (args[0] === "run") started = io.clock;
    return hc(args);
  };
  const exec = io.exec;
  io.exec = async (command, args, options) => {
    if (args[1] !== "tail") return exec(command, args, options);
    io.order.push("exec tail");
    io.execs.push({ command, args, options });
    if (tail && !fresh()) return tail();
    return current() ? { code: 0, stdout: JSON.stringify({ protocol: 1, run: current().run, lines: [], state: current(), alive: false }), stderr: "" } : { code: 3, stdout: JSON.stringify({ error: "no-host" }), stderr: "" };
  };
  return io;
}

async function continueOf(io, machine = null) {
  const ready = await launcher(io).ensure(machine);
  io.order.length = 0;
  io.execs.length = 0;
  return startChat({ id: ID, machine, start: CONTINUE, ready, io });
}

test("a resume start reads the session's old run, asks sessions about its id in the start's folder, then runs hc run with --resume there", async () => {
  const io = continueIo();
  assert.deepEqual(await continueOf(io), { ok: true, address: "t35" });
  assert.deepEqual(io.order, ["read", "exec sessions", "hc run", "read"]);
  assert.deepEqual(io.execs.find((call) => call.args[1] === "sessions"), { command: "node", args: [HOST, "sessions", "--cwd", "/work/demo"], options: { on: null, timeout: TAIL_TIMEOUT_MS } });
  const run = io.hcs.find((args) => args[0] === "run");
  assert.deepEqual(run, runArgs({ id: ID, cwd: "/work/demo", host: HOST, resume: true }));
  assert.deepEqual(run.slice(run.indexOf("--")), ["--", "node", HOST, "run", "--id", ID, "--resume"]);
});

test("a resume start of a session whose earlier host left a state.json takes only a newer run as its start", async () => {
  const io = continueIo({ state: ENDED_STATE, newAt: 2 * BEAT_MS });
  assert.equal((await continueOf(io)).address, "t35");
  const after = io.order.slice(io.order.indexOf("hc run") + 1);
  assert.deepEqual(after.slice(0, 2), ["read", "hc get"], "the old run's state.json is not a start");
  assert.ok(io.sleeps.includes(BEAT_MS));
});

test("a resume start starts nothing when sessions names a live host for the id or cannot answer, or the old state cannot be read", async () => {
  const cases = [
    [{ sessions: aliveIn(ID) }, "running"],
    [{ sessions: () => ({ code: 1, stdout: JSON.stringify({ error: "unreadable" }), stderr: "" }) }, "sessions"],
    [{ sessions: () => { throw new Error("down"); } }, "sessions"],
  ];
  for (const [options, error] of cases) {
    const io = continueIo(options);
    assert.deepEqual(await continueOf(io), { ok: false, error, reason: null }, error);
    assert.deepEqual(io.hcs, []);
  }
  const io = continueIo();
  io.read = async () => {
    throw new Error("EACCES");
  };
  assert.deepEqual(await continueOf(io), { ok: false, error: "state", reason: null });
  assert.deepEqual(io.hcs, []);
});

test("a remote resume start reads the old run through tail, where no-host means none, asks sessions there, and runs hc run with --on and absolute paths", async () => {
  const io = continueIo();
  assert.equal((await continueOf(io, "vps")).address, "t35");
  assert.deepEqual(io.execs.find((call) => call.args[1] === "tail"), { command: "node", args: [REMOTE_HOST, "tail", "--id", ID, "--from", "latest"], options: { on: "vps", timeout: TAIL_TIMEOUT_MS } });
  assert.deepEqual(io.execs.find((call) => call.args[1] === "sessions"), { command: "node", args: [REMOTE_HOST, "sessions", "--cwd", "/work/demo"], options: { on: "vps", timeout: TAIL_TIMEOUT_MS } });
  assert.deepEqual(io.hcs.find((args) => args[0] === "run"), runArgs({ id: ID, machine: "vps", cwd: "/work/demo", host: `/home/me/${REMOTE_HOST}`, resume: true }));
  assert.deepEqual(io.reads, []);
});

test("a remote resume start asks for the home folder, the old run and the session list at once, and starts only once all three answered", async () => {
  const io = continueIo();
  const ready = await launcher(io).ensure("vps");
  io.execs.length = 0;
  const exec = io.exec;
  let home;
  io.exec = (command, args, options) => (args[0] === "-p" ? new Promise((resolve) => { io.execs.push({ command, args, options }); home = resolve; }) : exec(command, args, options));
  const started = startChat({ id: ID, machine: "vps", start: CONTINUE, ready, io });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(io.execs.map((call) => call.args[0] === "-p" ? "home" : call.args[1]), ["home", "tail", "sessions"]);
  assert.deepEqual(io.hcs, [], "nothing starts before the home folder is known");
  home({ code: 0, stdout: "/home/me\n", stderr: "" });
  assert.equal((await started).address, "t35");
});

test("a resume start that the caller says has just listed the sessions runs no second list, and still reads the old run", async () => {
  for (const machine of [null, "vps"]) {
    const io = continueIo();
    const ready = await launcher(io).ensure(machine);
    io.order.length = 0;
    io.execs.length = 0;
    assert.equal((await startChat({ id: ID, machine, start: CONTINUE, ready, io, listed: true })).address, "t35");
    assert.ok(!io.execs.some((call) => call.args[1] === "sessions"), String(machine));
    assert.ok(io.order.includes(machine ? "exec tail" : "read"), String(machine));
  }
});

test("a resume start that names an account folder to adopt runs hc run with --adopt, here and remote, and a new start or a relative folder adds none", async () => {
  for (const machine of [null, "vps"]) {
    const io = continueIo();
    const ready = await launcher(io).ensure(machine);
    assert.equal((await startChat({ id: ID, machine, start: { ...CONTINUE, adopt: "/x/.claude" }, ready, io, listed: true })).address, "t35");
    const run = io.hcs.find((args) => args[0] === "run");
    assert.deepEqual(run.slice(run.indexOf("--")).slice(-3), ["--resume", "--adopt", "/x/.claude"], String(machine));
  }
  assert.deepEqual(runArgs({ id: ID, cwd: "/w", host: HOST, resume: true, adopt: "x/.claude" }), runArgs({ id: ID, cwd: "/w", host: HOST, resume: true }));
  assert.deepEqual(runArgs({ id: ID, cwd: "/w", host: HOST, adopt: "/x/.claude" }), runArgs({ id: ID, cwd: "/w", host: HOST }), "--adopt goes only with --resume");
});

test("a launch passes listed on to the start, so a chat that a takeover opened lists its sessions once", async () => {
  const io = continueIo();
  const installer = launcher(io);
  await launchChat({ id: ID, start: CONTINUE, listed: true, installer, io, show: () => {} });
  assert.ok(!io.execs.some((call) => call.args[1] === "sessions"));
  const unlisted = continueIo();
  await launchChat({ id: ID, start: CONTINUE, installer: launcher(unlisted), io: unlisted, show: () => {} });
  assert.equal(unlisted.execs.filter((call) => call.args[1] === "sessions").length, 1);
});

test("a remote resume start whose tail fails or rejects starts nothing, so an old run is never taken for the new one", async () => {
  for (const tail of [() => ({ code: 1, stdout: JSON.stringify({ error: "unreadable" }), stderr: "" }), () => { throw new Error("link down"); }]) {
    const io = continueIo({ tail });
    assert.deepEqual(await continueOf(io, "vps"), { ok: false, error: "state", reason: null });
    assert.deepEqual(io.hcs, []);
  }
});

test("a launch with a resume start that sessions refuses shows the resume reason and starts nothing", async () => {
  const io = continueIo({ sessions: aliveIn(ID) });
  const shown = [];
  assert.equal(await launchChat({ id: ID, start: CONTINUE, installer: launcher(io), io, show: (patch) => shown.push(patch) }), null);
  const failure = shown.at(-1).failure;
  assert.deepEqual(failure, { ok: false, error: "running", reason: null });
  assert.equal(chatText({ machine: null, failure }), resumeText(failure, null));
  assert.deepEqual(io.hcs, []);
});

test("a resume start that its own checks refuse keeps the machine's ready install, so the next launch does not check it again", async () => {
  const cases = [
    [{ sessions: aliveIn(ID) }, "running"],
    [{ sessions: () => ({ code: 1, stdout: "", stderr: "" }) }, "sessions"],
    [{ tail: () => ({ code: 1, stdout: "", stderr: "" }) }, "state", "vps"],
  ];
  for (const [options, error, machine = null] of cases) {
    const io = continueIo(options);
    const installer = launcher(io);
    const shown = [];
    assert.equal(await launchChat({ id: ID, machine, start: CONTINUE, installer, io, show: (patch) => shown.push(patch) }), null);
    assert.equal(shown.at(-1).failure.error, error);
    const versions = io.execs.filter((call) => call.args[1] === "version").length;
    const seen = [];
    assert.equal((await installer.ensure(machine, (status) => seen.push(status))).ok, true, error);
    assert.deepEqual(seen, [{ state: "ready" }], error);
    assert.equal(io.execs.filter((call) => call.args[1] === "version").length, versions, error);
  }
});

test("a resume start is taken only with resume true and an absolute folder", () => {
  const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  assert.deepEqual(takeStart(offerStart(undefined, ID, CONTINUE, 1000), ID, 1001).start, { ...CONTINUE, at: 1000 });
  for (const start of [{ folder: "work/demo", resume: true }, { folder: null, resume: true }, { folder: "~/demo", resume: true }, { folder: "/work/\ndemo", resume: true }, { folder: "/work/demo", resume: false }, { folder: "/work/demo", resume: "yes" }]) {
    const offered = offerStart(offerStart(undefined, OTHER, { folder: null }, 1000), ID, start, 1000);
    assert.deepEqual(takeStart(offered, ID, 1001), { start: null, rest: { [OTHER]: { folder: null, at: 1000 } } }, JSON.stringify(start));
  }
});

test("listSessions titles each entry by the host's stored title, else by its first prompt without wrapper tags", async () => {
  const io = hostIo();
  io.exec = async () => ({ code: 0, stdout: JSON.stringify({ sessions: [
    { session_id: "s1", first_prompt: "<command-name>/clear</command-name>", title: "Office desk LED strip" },
    { session_id: "s2", first_prompt: "<command-name>/clear</command-name>", title: null },
    { session_id: "s3", first_prompt: '<pasted_content id="p1">\na long paste cut', title: "   " },
    { session_id: "s4", first_prompt: "<system-reminder>only context</system-reminder>" },
  ] }), stderr: "" });
  assert.deepEqual((await listSessions({ host: HOST, io, cwd: "/w" })).map((entry) => entry.title), ["Office desk LED strip", "/clear", "a long paste cut", null]);
});

test("readSessions names the account folder sessions reports when it is absolute, passes --config-dir when asked, and listSessions still returns the bare list", async () => {
  const io = { execs: [] };
  let reply = { sessions: [{ session_id: ID, host: null }], config_dir: "/x/.claude-insight" };
  io.exec = async (command, args, options) => {
    io.execs.push(args);
    return { code: 0, stdout: JSON.stringify(reply), stderr: "" };
  };
  assert.deepEqual(await readSessions({ host: HOST, io, cwd: "/w" }), { sessions: [{ id: ID, title: null, at: null, alive: false, held: true }], configDir: "/x/.claude-insight" });
  for (const config_dir of ["rel", undefined, "", "/bad\nline", 7]) {
    reply = { sessions: [], config_dir };
    assert.deepEqual(await readSessions({ host: HOST, io, cwd: "/w" }), { sessions: [], configDir: null }, JSON.stringify(config_dir));
  }
  reply = { sessions: [{ session_id: ID, host: null, held: false }], config_dir: "/x/.claude" };
  assert.deepEqual(await listSessions({ host: HOST, io, cwd: "/w" }), [{ id: ID, title: null, at: null, alive: false, held: false }]);
  io.execs.length = 0;
  await readSessions({ host: HOST, io, cwd: "/w", configDir: "/x/.claude" });
  await listSessions({ host: HOST, io, cwd: "/w", configDir: "/x/.claude" });
  await readSessions({ host: HOST, io, cwd: "/w", configDir: "rel" });
  assert.deepEqual(io.execs, [[HOST, "sessions", "--cwd", "/w", "--config-dir", "/x/.claude"], [HOST, "sessions", "--cwd", "/w", "--config-dir", "/x/.claude"], [HOST, "sessions", "--cwd", "/w"]]);
});

test("listSessions runs sessions --cwd on the machine and keeps each entry's id, title, time, alive host, and held unless the host says false", async () => {
  const io = hostIo();
  io.exec = async (command, args, options) => {
    io.execs.push({ command, args, options });
    return { code: 0, stdout: JSON.stringify({ sessions: [
      { session_id: ID, modified_at: 5, bytes: 9, first_prompt: "Fix it", title: null, host: "alive", held: false },
      { session_id: "s2", modified_at: null, first_prompt: null, host: "ended", held: true },
      { session_id: 7 },
      null,
      { session_id: "s3", host: null },
      { session_id: "s4", host: null, held: "false" },
    ] }), stderr: "" };
  };
  assert.deepEqual(await listSessions({ machine: "vps", host: REMOTE_HOST, io, cwd: "/home/me/site" }), [
    { id: ID, title: "Fix it", at: 5, alive: true, held: false },
    { id: "s2", title: null, at: null, alive: false, held: true },
    { id: "s3", title: null, at: null, alive: false, held: true },
    { id: "s4", title: null, at: null, alive: false, held: true },
  ]);
  assert.deepEqual(io.execs, [{ command: "node", args: [REMOTE_HOST, "sessions", "--cwd", "/home/me/site"], options: { on: "vps", timeout: TAIL_TIMEOUT_MS } }]);
  io.exec = async () => ({ code: 0, stdout: JSON.stringify({ sessions: {} }), stderr: "" });
  assert.equal(await listSessions({ host: HOST, io, cwd: "/w" }), null);
});
