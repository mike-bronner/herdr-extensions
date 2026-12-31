import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const STREAM = fileURLToPath(new URL("./fixtures/stream/", import.meta.url));
const NODE_DIR = mkdtempSync(join(tmpdir(), "agent-chat-node-"));
symlinkSync(process.execPath, join(NODE_DIR, "node"));
process.on("exit", () => rmSync(NODE_DIR, { recursive: true, force: true }));
const TEST_PATH = `${NODE_DIR}:/bin:/usr/bin`;
const KIB = 1024;
const LIMITS = {
  beat: 2000,
  stale: 15000,
  segment: 256 * KIB,
  line: 128 * KIB,
  string: 32 * KIB,
  state: 512 * KIB,
  init: 512 * KIB,
  runLog: 32 * KIB * KIB,
  live: 256 * KIB,
  liveText: 64 * KIB,
  liveRate: 100,
  tasks: 50,
  retention: 30 * 24 * 60 * 60 * 1000,
  initString: 2 * KIB,
  taskDescription: KIB,
  text: 2 * KIB,
  notices: 50,
  statusTitle: 192,
  statusMessage: 2048,
  mise: 5000,
  settle: 400,
};
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const SDK_VERSION = JSON.parse(readFileSync(join(SOURCE, "version.json"), "utf8")).sdk;

const alive = (pid) => {
  if (!Number.isInteger(pid)) return false;
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === "EPERM";
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bytes = (text) => Buffer.byteLength(text);
const parseLines = (text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const fixture = (name) => parseLines(readFileSync(join(STREAM, `${name}.wire.jsonl`), "utf8"));
const isInit = (line) => line.dir === "out" && line.msg.type === "control_response" && "commands" in (line.msg.response?.response ?? {});
const INIT_LINE = fixture("plain").find(isInit);
const INIT = INIT_LINE.msg.response.response;
const SESSION = fixture("plain").find((line) => line.msg?.subtype === "init").msg.session_id;
const hidden = (msg) => msg.type.startsWith("control_") || msg.type === "stream_event" || msg.subtype === "thinking_tokens" || (msg.sdk_host_only === true && msg.subtype !== "session_state_changed");
const unmarked = ({ sdk_host_only, ...msg }) => msg;
const shown = (msg) => (msg.subtype === "session_state_changed" ? unmarked(msg) : msg);
const logged = (name) => fixture(name).filter((line) => line.dir === "out" && !hidden(line.msg)).map((line) => shown(line.msg));

function setup(t, { sdk = true, limits = {} } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-host-")));
  const running = [];
  t.after(async () => {
    for (const run of running) run.child.kill("SIGKILL");
    await Promise.all(running.map((run) => run.done));
    for (const { pid } of running.flatMap((run) => run.record())) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const version = join(base, "root", "host", "1.4.0");
  mkdirSync(version, { recursive: true });
  for (const file of ["host.mjs", "version.json", "package.json"]) cpSync(join(SOURCE, file), join(version, file));
  let source = readFileSync(join(version, "host.mjs"), "utf8");
  for (const [name, value] of Object.entries(limits)) {
    const line = new RegExp(`^  ${name}: [^\\n]+,$`, "m");
    assert.match(source, line);
    source = source.replace(line, `  ${name}: ${value},`);
  }
  writeFileSync(join(version, "host.mjs"), source);
  if (sdk) symlinkSync(join(SOURCE, "node_modules"), join(version, "node_modules"));
  for (const folder of ["home", "project", "empty"]) mkdirSync(join(base, folder));
  let runs = 0;
  return { base, running, root: join(base, "root"), hosts: join(base, "root", "hosts"), host: join(version, "host.mjs"), home: join(base, "home"), project: join(base, "project"), empty: join(base, "empty"), next: () => ++runs };
}

function wire(ctx, lines) {
  const path = join(ctx.base, `wire-${ctx.next()}.jsonl`);
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  return path;
}

const custom = (ctx, messages, { init = INIT_LINE } = {}) => wire(ctx, [init, ...messages.map((msg) => (msg.dir ? msg : { dir: "out", msg }))]);

function prefix(ctx, name, until) {
  const lines = fixture(name).filter((line) => line.dir !== "exit");
  return wire(ctx, lines.slice(0, lines.findIndex((line) => line.dir === "out" && until(line.msg)) + 1));
}

function start(ctx, args, { wire: path = join(STREAM, "plain.wire.jsonl"), hold = false, env = {}, claude = FAKE } = {}) {
  const record = join(ctx.base, `record-${ctx.next()}.jsonl`);
  const child = spawn(process.execPath, [ctx.host, ...args, ...(claude ? ["--claude", claude] : [])], {
    cwd: ctx.project,
    env: { PATH: NODE_DIR, HOME: ctx.home, FAKE_CLAUDE_WIRE: path, FAKE_CLAUDE_RECORD: record, ...(hold ? { FAKE_CLAUDE_HOLD: "1" } : {}), ...env },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (data) => (stdout += data));
  child.stderr.on("data", (data) => (stderr += data));
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, stdout, stderr })));
  const run = { child, done, stdout: () => stdout, record: () => (existsSync(record) ? parseLines(readFileSync(record, "utf8")) : []) };
  ctx.running.push(run);
  return run;
}

async function host(ctx, args, options) {
  const run = start(ctx, args, options);
  return { ...(await run.done), record: run.record() };
}

const folder = (ctx, id = ID) => join(ctx.hosts, id);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const state = (ctx, id = ID) => readJson(join(folder(ctx, id), "state.json"));
const segments = (ctx, id = ID) => readdirSync(join(folder(ctx, id), "log")).sort();
const log = (ctx, id = ID) => segments(ctx, id).flatMap((name) => parseLines(readFileSync(join(folder(ctx, id), "log", name), "utf8")));
const mode = (path) => statSync(path).mode & 0o777;
const kinds = (lines, kind) => lines.filter((line) => line.kind === kind);
const OSC = /\u001b\]7501;([^\u001b]*)\u001b\\/g;
const reports = (stdout) => [...stdout.matchAll(OSC)].map((match) => match[1]);
const readable = (stdout) => stdout.replace(OSC, "").split("\n").filter(Boolean);
const base64 = (text) => Buffer.from(text).toString("base64");
const report = (state, { kind, title = "project", msg } = {}) => `state=${state}:app=agent-chat${kind ? `:kind=${kind}` : ""}${title ? `:title=${base64(title)}` : ""}${msg ? `:msg=${base64(msg)}` : ""}`;
const CLEAR = "state=clear";

async function waitFor(check, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    try {
      const value = check();
      if (value) return value;
    } catch {}
  }
  throw new Error(`timed out waiting for ${check}`);
}


function flag(argv, name) {
  const index = argv.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (index < 0) return undefined;
  return argv[index].includes("=") ? argv[index].slice(name.length + 3) : argv[index + 1] ?? null;
}

const assistant = (text, id = "msg_test", content = [{ type: "text", text }]) => ({ type: "assistant", parent_tool_use_id: null, session_id: SESSION, uuid: randomUUID(), message: { id, role: "assistant", content } });
const event = (event) => ({ type: "stream_event", event, parent_tool_use_id: null, session_id: SESSION, uuid: randomUUID(), api_message_id: "msg_live" });

const isRequest = (line) => line.dir === "out" && line.msg.request?.subtype === "can_use_tool";
const withdrawn = (lines, keep = -1) => lines.map((line, index) => (isRequest(line) && index !== keep ? { ...line, withdraw: true } : line));

for (const name of ["plain", "think", "tool", "subagent", "bash", "interrupt"]) {
  test(`run logs every SDK message of the recorded ${name} session as sdk lines, in order, after start and initialize`, async (t) => {
    const ctx = setup(t);
    const result = await host(ctx, ["run", "--id", ID], { wire: wire(ctx, withdrawn(fixture(name))) });
    const lines = log(ctx);
    assert.equal(result.code, 0);
    assert.deepEqual(lines.map((line) => line.seq), lines.map((_, index) => index + 1));
    assert.ok(lines.every((line, index) => Number.isInteger(line.at) && (index === 0 || line.at >= lines[index - 1].at)));
    const asked = fixture(name).filter(isRequest).map((line) => line.msg.request_id);
    assert.deepEqual(lines.filter((line) => !["request", "cancelled"].includes(line.kind)).map((line) => line.kind), ["start", "initialize", ...logged(name).map(() => "sdk"), "exit"]);
    assert.deepEqual(kinds(lines, "sdk").map((line) => line.msg), logged(name));
    assert.deepEqual(kinds(lines, "request").map((line) => line.request_id), asked);
    assert.deepEqual(kinds(lines, "cancelled").map((line) => [line.request_id, line.reason]), asked.map((id) => [id, "withdrawn"]));
    assert.ok(lines.every((line) => !("cut" in line) && !("dropped" in line)));
    assert.deepEqual(state(ctx).tasks, []);
    assert.equal(state(ctx).session_state, "idle");
  });
}

const isChange = (line) => line.dir === "out" && line.msg.subtype === "session_state_changed";

function checkpoints(name) {
  const lines = fixture(name).filter((line) => line.dir !== "exit");
  const changes = lines.flatMap((line, index) => (isChange(line) ? [index] : []));
  const points = [{ end: changes[0], expected: "idle", request: -1 }];
  for (const index of changes) {
    const request = isRequest(lines[index + 1] ?? {}) ? index + 1 : -1;
    points.push({ end: (request >= 0 ? request : index) + 1, expected: lines[index].msg.state, request });
  }
  return points.map((point) => ({ ...point, lines: withdrawn(lines.slice(0, point.end), point.request), requestId: lines[point.request]?.msg.request_id }));
}

for (const name of ["plain", "tool", "ask", "bash", "interrupt"]) {
  test(`state.json session_state follows each session_state_changed of the recorded ${name} session, and is idle before the first`, async (t) => {
    const ctx = setup(t);
    for (const point of checkpoints(name)) {
      rmSync(ctx.hosts, { recursive: true, force: true });
      const run = start(ctx, ["run", "--id", ID], { wire: wire(ctx, point.lines), hold: true });
      const last = point.lines.filter((line) => line.dir === "out" && !hidden(line.msg)).at(-1)?.msg;
      const reached = () => state(ctx).session_state === point.expected && (last ? JSON.stringify(kinds(log(ctx), "sdk").at(-1)?.msg) === JSON.stringify(shown(last)) : kinds(log(ctx), "initialize").length === 1);
      await waitFor(reached).catch(() => assert.fail(`${name} up to line ${point.end}: expected ${point.expected}, state.json has ${state(ctx).session_state}`));
      if (point.requestId) {
        await sleep(200);
        assert.deepEqual(run.record().filter((entry) => entry.in?.response?.request_id === point.requestId), []);
      }
      run.child.kill("SIGKILL");
      await run.done;
    }
  });
}

test("a request Claude Code withdraws closes it and leaves session_state to Claude Code's own report", async (t) => {
  const ctx = setup(t);
  const request = fixture("bash").find(isRequest);
  const reported = (value) => ({ dir: "out", msg: turnState(value) });
  const after = assistant("after the withdrawal");
  const run = start(ctx, ["run", "--id", ID], { wire: wire(ctx, [INIT_LINE, reported("requires_action"), { ...request, withdraw: true }, { dir: "out", msg: after }, { dir: "await", msg: join(ctx.base, "gate-running") }, reported("running")]), hold: true });
  await waitFor(() => kinds(log(ctx), "cancelled").length === 1 && kinds(log(ctx), "sdk").at(-1)?.msg.uuid === after.uuid);
  await sleep(200);
  assert.deepEqual([state(ctx).session_state, state(ctx).requests], ["requires_action", []]);
  writeFileSync(join(ctx.base, "gate-running"), "");
  await waitFor(() => state(ctx).session_state === "running");
  run.child.kill("SIGKILL");
});

test("the start line names the run, the session, the folder, the claude program and the versions", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID]);
  const [first] = log(ctx);
  assert.deepEqual({ ...first, at: 0 }, { seq: 1, at: 0, kind: "start", protocol: 1, version: "1.31.0", run: 1, id: ID, session_id: ID, resume: false, cwd: ctx.project, claude: FAKE, sdk: SDK_VERSION, node: process.version });
});

test("run starts Claude Code with the protocol's options in the host's working folder", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID]);
  const [{ argv, cwd }] = result.record;
  assert.equal(cwd, ctx.project);
  assert.equal(flag(argv, "session-id"), ID);
  assert.equal(flag(argv, "resume"), undefined);
  assert.equal(flag(argv, "permission-mode"), "default");
  assert.equal(flag(argv, "setting-sources"), "user,project,local");
  assert.equal(flag(argv, "permission-prompt-tool"), "stdio");
  assert.equal(flag(argv, "thinking"), "adaptive");
  assert.equal(flag(argv, "thinking-display"), "summarized");
  assert.equal(flag(argv, "model"), undefined);
  assert.ok(argv.includes("--include-partial-messages"));
  assert.ok(argv.includes("--replay-user-messages"));
});

test("run passes --model and --permission-mode on to Claude Code and into state.json", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID, "--model", "sonnet", "--permission-mode", "plan"], { wire: custom(ctx, [], { init: initWith({ current_permission_mode: "plan" }) }), hold: true });
  const [{ argv }] = await waitFor(() => run.record().length && run.record());
  assert.equal(flag(argv, "model"), "sonnet");
  assert.equal(flag(argv, "permission-mode"), "plan");
  const current = await waitFor(() => state(ctx).segments.length && state(ctx));
  assert.equal(current.model, "sonnet");
  assert.equal(current.permission_mode, "plan");
});

const writeSettings = (path, settings) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(settings));
};
const userSettings = (ctx, settings) => writeSettings(join(ctx.home, ".claude", "settings.json"), settings);
const ACCOUNT = { permissions: { defaultMode: "auto" }, model: "opus", effortLevel: "high" };

async function started(ctx, args, { mode, env } = {}) {
  const run = start(ctx, ["run", "--id", ID, ...args], { wire: custom(ctx, [], { init: initWith({ current_permission_mode: mode }) }), hold: true, env });
  const [{ argv }] = await waitFor(() => run.record().length && run.record());
  await waitFor(() => kinds(log(ctx), "initialize").length === 1);
  return { run, argv, current: state(ctx) };
}

test("with no chat choice, run starts Claude Code in the settings' permission mode and records the settings' mode, model and effort in state.json", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, ACCOUNT);
  const { argv, current } = await started(ctx, [], { mode: "auto" });
  assert.equal(flag(argv, "permission-mode"), "auto");
  assert.equal(flag(argv, "model"), undefined);
  assert.equal(flag(argv, "effort"), undefined);
  assert.equal(flag(argv, "thinking"), "adaptive");
  assert.equal(flag(argv, "thinking-display"), "summarized");
  assert.deepEqual([current.permission_mode, current.model, current.effort], ["auto", "opus", "high"]);
});

test("a mode and model given to run win over the settings' ones", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, ACCOUNT);
  const { argv, current } = await started(ctx, ["--model", "sonnet", "--permission-mode", "plan"], { mode: "plan" });
  assert.deepEqual([flag(argv, "permission-mode"), flag(argv, "model")], ["plan", "sonnet"]);
  assert.deepEqual([current.permission_mode, current.model, current.effort], ["plan", "sonnet", "high"]);
});

test("a mode, model and effort picked in the chat replace the settings' ones in state.json, and the default effort shows the settings' level again", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, ACCOUNT);
  const replies = [{ dir: "reply", subtype: "set_permission_mode", response: { mode: "default" } }, { dir: "reply", subtype: "set_model", response: { model: "claude-sonnet-5-5" } }, { dir: "reply", subtype: "apply_flag_settings" }, { dir: "reply", subtype: "apply_flag_settings" }];
  start(ctx, ["run", "--id", ID], { wire: custom(ctx, replies, { init: initWith({ current_permission_mode: "auto" }) }), hold: true });
  await waitFor(() => kinds(log(ctx), "initialize").length === 1);
  assert.deepEqual([state(ctx).permission_mode, state(ctx).model, state(ctx).effort], ["auto", "opus", "high"]);
  await ask(ctx, { cmd: "set_permission_mode", mode: "default" });
  await ask(ctx, { cmd: "set_model", model: "sonnet" });
  await ask(ctx, { cmd: "set_effort", effort: "low" });
  await waitFor(() => state(ctx).permission_mode === "default" && state(ctx).model === "claude-sonnet-5-5" && state(ctx).effort === "low");
  const reset = await ask(ctx, { cmd: "set_effort", effort: null });
  assert.deepEqual(strip(reset), okAck(reset.cmd_id, "set_effort", { effort: null }));
  await waitFor(() => state(ctx).effort === "high");
});

test("settings that turn thinking off leave out the thinking options, so Claude Code follows them", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, { alwaysThinkingEnabled: false });
  const { argv, current } = await started(ctx, [], { mode: "default" });
  assert.equal(flag(argv, "thinking"), undefined);
  assert.equal(flag(argv, "thinking-display"), undefined);
  assert.equal(flag(argv, "permission-mode"), "default");
  assert.deepEqual([current.model, current.effort], [null, null]);
});

test("the settings come from the account folder CLAUDE_CONFIG_DIR names", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, ACCOUNT);
  const account = join(ctx.base, "account");
  writeSettings(join(account, "settings.json"), { permissions: { defaultMode: "acceptEdits" }, model: "haiku" });
  const { argv, current } = await started(ctx, [], { mode: "acceptEdits", env: { CLAUDE_CONFIG_DIR: account } });
  assert.equal(flag(argv, "permission-mode"), "acceptEdits");
  assert.deepEqual([current.permission_mode, current.model, current.effort], ["acceptEdits", "haiku", null]);
});

for (const [name, write] of [
  ["an unknown mode in the user settings", (ctx) => userSettings(ctx, { permissions: { defaultMode: "yolo" }, effortLevel: "extreme", model: 5 })],
  ["an escalating mode in the project's committed settings", (ctx) => writeSettings(join(ctx.project, ".claude", "settings.json"), { permissions: { defaultMode: "bypassPermissions" } })],
  ["bypassPermissions in the project's local settings, which the SDK's filter drops", (ctx) => writeSettings(join(ctx.project, ".claude", "settings.local.json"), { permissions: { defaultMode: "bypassPermissions" } })],
  ["auto in the project's local settings, which the SDK's filter drops", (ctx) => writeSettings(join(ctx.project, ".claude", "settings.local.json"), { permissions: { defaultMode: "auto" } })],
]) {
  test(`${name} starts the session in ask mode`, async (t) => {
    const ctx = setup(t);
    write(ctx);
    const { argv, current } = await started(ctx, [], { mode: "default" });
    assert.equal(flag(argv, "permission-mode"), "default");
    assert.equal(flag(argv, "thinking"), "adaptive");
    assert.deepEqual([current.permission_mode, current.model, current.effort], ["default", null, null]);
  });
}

test("acceptEdits in the project's local settings starts the session in acceptEdits", async (t) => {
  const ctx = setup(t);
  writeSettings(join(ctx.project, ".claude", "settings.local.json"), { permissions: { defaultMode: "acceptEdits" } });
  const { argv, current } = await started(ctx, [], { mode: "acceptEdits" });
  assert.equal(flag(argv, "permission-mode"), "acceptEdits");
  assert.equal(current.permission_mode, "acceptEdits");
});

for (const [name, mode] of [["no current_permission_mode", undefined], ["an unknown current_permission_mode", "yolo"]]) {
  test(`an initialize response with ${name} leaves state.json at the host's own mode`, async (t) => {
    const ctx = setup(t);
    userSettings(ctx, ACCOUNT);
    const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [], { init: initWith({ current_permission_mode: mode }) }), hold: true });
    await waitFor(() => kinds(log(ctx), "initialize").length === 1);
    command(ctx, { cmd: "set_max_thinking_tokens", tokens: 1 });
    await waitFor(() => kinds(log(ctx), "ack").length === 1);
    assert.equal(state(ctx).permission_mode, "auto");
    run.child.kill("SIGKILL");
  });
}

test("state.json takes the permission mode Claude Code reports in its initialize response", async (t) => {
  const ctx = setup(t);
  userSettings(ctx, ACCOUNT);
  const { argv } = await started(ctx, [], { mode: "default" });
  assert.equal(flag(argv, "permission-mode"), "auto");
  await waitFor(() => state(ctx).permission_mode === "default");
});

test("settings the SDK cannot resolve start the session in ask mode with adaptive thinking, with a warn notice", async (t) => {
  const ctx = setup(t, { sdk: false });
  userSettings(ctx, ACCOUNT);
  const real = join(SOURCE, "node_modules", "@anthropic-ai", "claude-agent-sdk");
  const stub = join(dirname(ctx.host), "node_modules", "@anthropic-ai", "claude-agent-sdk");
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, "package.json"), JSON.stringify({ name: "@anthropic-ai/claude-agent-sdk", type: "module", main: "sdk.mjs", claudeCodeVersion: readJson(join(real, "package.json")).claudeCodeVersion }));
  writeFileSync(join(stub, "sdk.mjs"), `export * from ${JSON.stringify(join(real, "sdk.mjs"))};\nexport const resolveSettings = async () => { throw new Error("no settings engine"); };\n`);
  const { argv, current } = await started(ctx, [], { mode: "default" });
  assert.equal(flag(argv, "permission-mode"), "default");
  assert.equal(flag(argv, "thinking"), "adaptive");
  assert.deepEqual([current.permission_mode, current.model, current.effort], ["default", null, null]);
  const [notice] = kinds(log(ctx), "notice");
  assert.deepEqual([notice.level, notice.source], ["warn", "host"]);
  assert.match(notice.text, /could not be read.*no settings engine/);
});

const NO_PR = `echo 'no pull requests found for branch "main"' >&2\nexit 1`;

function fakeGit(ctx, script, gh = NO_PR) {
  const bin = join(ctx.base, "git-bin");
  const calls = join(ctx.base, "git-calls");
  const ghCalls = join(ctx.base, "gh-calls");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s %s\\n' "$PWD" "$*" >> '${calls}'\n${script}\n`);
  chmodSync(join(bin, "git"), 0o755);
  if (gh !== null) {
    writeFileSync(join(bin, "gh"), `#!/bin/sh\nprintf '%s|%s|%s|%s\\n' "$PWD" "$GH_PROMPT_DISABLED" "$GIT_TERMINAL_PROMPT" "$*" >> '${ghCalls}'\n${gh}\n`);
    chmodSync(join(bin, "gh"), 0o755);
  }
  const lines = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);
  return { env: { PATH: `${bin}:${NODE_DIR}` }, calls: () => lines(calls), branchCalls: () => lines(calls).filter((line) => line.endsWith(" symbolic-ref --short -q HEAD")), ghCalls: () => lines(ghCalls) };
}

const RESULT = fixture("plain").find((line) => line.dir === "out" && line.msg.type === "result").msg;

test("state.json branch is the session folder's git branch, read at start and again after each result", async (t) => {
  const ctx = setup(t);
  const name = join(ctx.base, "branch");
  const gate = join(ctx.base, "gate-result");
  writeFileSync(name, "main\n");
  const git = fakeGit(ctx, `read -r b < '${name}'\necho "$b"`);
  start(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "await", msg: gate }, RESULT]), hold: true, env: git.env });
  assert.equal((await waitFor(() => state(ctx).branch === "main" && state(ctx))).branch, "main");
  writeFileSync(name, "feat/agent-chat\n");
  writeFileSync(gate, "");
  await waitFor(() => state(ctx).branch === "feat/agent-chat");
  assert.deepEqual(git.branchCalls(), [`${ctx.project} symbolic-ref --short -q HEAD`, `${ctx.project} symbolic-ref --short -q HEAD`]);
});

const GIT_CALL = (ctx) => `n=0\nwhile read -r _; do n=$((n+1)); done < '${join(ctx.base, "git-calls")}'`;

function branchRun(t, script, limits = {}) {
  const ctx = setup(t, { limits });
  const git = fakeGit(ctx, script(ctx));
  const gate = join(ctx.base, "gate-result");
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "await", msg: gate }, RESULT]), hold: true, env: git.env });
  return { ctx, git, run, result: () => writeFileSync(gate, "") };
}

test("state.json branch goes back to null when the read after a result finds no branch", async (t) => {
  const { ctx, result } = branchRun(t, (ctx) => `read -r b < '${join(ctx.base, "branch")}'\n[ "$b" = none ] && exit 1\necho "$b"`);
  writeFileSync(join(ctx.base, "branch"), "main\n");
  await waitFor(() => state(ctx).branch === "main");
  writeFileSync(join(ctx.base, "branch"), "none\n");
  result();
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result") && state(ctx).branch === null);
});

test("a git that runs past the git wait is killed, branch stays null, the host goes on, and the read after the next result still works", async (t) => {
  const { ctx, git, run, result } = branchRun(t, (ctx) => `${GIT_CALL(ctx)}\n[ "$n" = 1 ] && echo $$ > '${join(ctx.base, "git-pid")}' && exec /bin/sleep 5\necho main`, { git: 300 });
  const pid = await waitFor(() => Number(readFileSync(join(ctx.base, "git-pid"), "utf8")));
  const began = Date.now();
  await waitFor(() => !alive(pid), 3000);
  assert.ok(Date.now() - began < 2000, "killed soon after the git wait, well before its 5 s sleep ends");
  assert.deepEqual([state(ctx).branch, state(ctx).ended, run.child.exitCode], [null, null, null]);
  result();
  await waitFor(() => state(ctx).branch === "main");
  assert.equal(git.branchCalls().length, 2);
});

test("only the newest branch read sets state.json branch, so a slow older read that ends last changes nothing", async (t) => {
  const { ctx, git, result } = branchRun(t, (ctx) => `${GIT_CALL(ctx)}\n[ "$n" = 1 ] && /bin/sleep 1 && echo old && exit 0\necho new`);
  await waitFor(() => git.calls().length === 1);
  result();
  await waitFor(() => state(ctx).branch === "new");
  await sleep(1500);
  assert.equal(state(ctx).branch, "new");
  assert.equal(git.branchCalls().length, 2);
});

for (const [why, script] of Object.entries({ "is not in a git repository": "echo 'fatal: not a git repository' >&2\nexit 128", "has a detached HEAD": "exit 1", "prints no branch": "exit 0" })) {
  test(`state.json branch and upstream stay null, and pr is unavailable with no gh call, when the session folder ${why}`, async (t) => {
    const ctx = setup(t);
    const git = fakeGit(ctx, script);
    start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true, env: git.env });
    const current = await waitFor(() => state(ctx).pr && state(ctx));
    assert.deepEqual([current.branch, current.upstream, current.pr], [null, null, { status: "unavailable" }]);
    assert.deepEqual([git.calls().length, git.ghCalls()], [1, []]);
  });
}

test("state.json branch and upstream are null and pr is unavailable when no git is on the PATH", async (t) => {
  const ctx = setup(t);
  start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true });
  const current = await waitFor(() => state(ctx).pr && state(ctx));
  assert.deepEqual([current.branch, current.upstream, current.pr], [null, null, { status: "unavailable" }]);
});

const GIT_FACTS = (ctx, upstream = "origin/main\\tahead 2, behind 1") => `case "$1" in\n  symbolic-ref) read -r b < '${join(ctx.base, "branch")}'; echo "$b" ;;\n  for-each-ref) printf '${upstream}\\n' ;;\nesac`;
const PR_JSON = { number: 42, title: "Show the session panel", state: "OPEN", author: "octocat", comments: 3, url: "https://github.com/acme/repo/pull/42" };
const ghPrints = (doc) => `printf '%s\\n' '${JSON.stringify(doc)}'`;

function factsRun(t, { git, gh, limits = {}, branch = "main", hold = true } = {}) {
  const ctx = setup(t, { limits });
  writeFileSync(join(ctx.base, "branch"), `${branch}\n`);
  const tools = fakeGit(ctx, git ? git(ctx) : GIT_FACTS(ctx), typeof gh === "function" ? gh(ctx) : gh);
  const gate = join(ctx.base, "gate-result");
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "await", msg: gate }, RESULT]), hold, env: tools.env });
  return { ctx, tools, run, result: () => writeFileSync(gate, "") };
}

test("state.json names the machine, folder, branch, upstream with ahead and behind counts, and the branch's pull request", async (t) => {
  const { ctx, tools } = factsRun(t, { gh: ghPrints(PR_JSON) });
  const current = await waitFor(() => state(ctx).pr && state(ctx).upstream && state(ctx));
  assert.deepEqual(
    { machine: current.machine, cwd: current.cwd, branch: current.branch, upstream: current.upstream, pr: current.pr },
    { machine: hostname(), cwd: ctx.project, branch: "main", upstream: { name: "origin/main", ahead: 2, behind: 1 }, pr: { status: "found", ...PR_JSON } },
  );
  assert.ok(tools.calls().includes(`${ctx.project} for-each-ref --format=%(upstream:short)%09%(upstream:track,nobracket) refs/heads/main`));
  const [call] = tools.ghCalls();
  const [where, noPrompt, noTerminalPrompt, args] = call.split("|");
  assert.deepEqual([where, noPrompt, noTerminalPrompt], [ctx.project, "1", "0"]);
  assert.match(args, /^pr view --json number,title,state,author,comments,url --jq /);
});

for (const [why, track, upstream] of [
  ["is in step with its upstream", "origin/main\\t", { name: "origin/main", ahead: 0, behind: 0 }],
  ["is only behind its upstream", "origin/main\\tbehind 7", { name: "origin/main", ahead: 0, behind: 7 }],
  ["is only ahead of its upstream", "origin/main\\tahead 4", { name: "origin/main", ahead: 4, behind: 0 }],
  ["has no upstream", "\\t", null],
  ["has an upstream that is gone", "origin/main\\tgone", null],
]) {
  test(`state.json upstream follows git when the branch ${why}`, async (t) => {
    const { ctx } = factsRun(t, { git: (ctx) => GIT_FACTS(ctx, track) });
    const current = await waitFor(() => state(ctx).pr && state(ctx));
    await sleep(200);
    assert.deepEqual(state(ctx).upstream, upstream);
    assert.equal(current.branch, "main");
  });
}

for (const [why, gh, pr] of [
  ["gh finds no pull request for the branch", NO_PR, { status: "none" }],
  ["gh is not logged in", "echo 'To get started with GitHub CLI, please run:  gh auth login' >&2\nexit 4", { status: "unavailable" }],
  ["the repository has no GitHub remote", "echo 'none of the git remotes configured for this repository point to a known GitHub host' >&2\nexit 1", { status: "unavailable" }],
  ["gh prints no JSON", "echo 'not json'", { status: "unavailable" }],
  ["gh prints a pull request with a link that is not https", ghPrints({ ...PR_JSON, url: "javascript:alert(1)" }), { status: "unavailable" }],
  ["gh prints a pull request with a field missing", ghPrints({ ...PR_JSON, author: undefined }), { status: "unavailable" }],
  ["gh prints a merged pull request", ghPrints({ ...PR_JSON, state: "MERGED" }), { status: "found", ...PR_JSON, state: "MERGED" }],
  ["gh prints a closed pull request", ghPrints({ ...PR_JSON, state: "CLOSED" }), { status: "found", ...PR_JSON, state: "CLOSED" }],
  ["gh prints a pull request with an unknown state", ghPrints({ ...PR_JSON, state: "DRAFT" }), { status: "unavailable" }],
  ["gh prints a pull request with no state", ghPrints({ ...PR_JSON, state: undefined }), { status: "unavailable" }],
  ["gh prints a title holding an OSC escape", ghPrints({ ...PR_JSON, title: "Fix \u001b]8;;https://evil.example\u0007this\u001b]8;;\u0007" }), { status: "unavailable" }],
  ["gh prints a title holding a C1 control character", ghPrints({ ...PR_JSON, title: "Fix \u009b31m" }), { status: "unavailable" }],
  ["gh prints an author holding a control character", ghPrints({ ...PR_JSON, author: "octo\u001b[2Jcat" }), { status: "unavailable" }],
  ["gh prints a link holding ESC and BEL", ghPrints({ ...PR_JSON, url: "https://github.com/acme/repo/pull/42\u001b]0;x\u0007" }), { status: "unavailable" }],
  ["gh prints a link holding a character outside printable ASCII", ghPrints({ ...PR_JSON, url: "https://gith\u00fcb.com/acme/repo/pull/42" }), { status: "unavailable" }],
]) {
  test(`state.json pr is ${pr.status} when ${why}, and the host writes no notice`, async (t) => {
    const { ctx } = factsRun(t, { gh });
    await waitFor(() => state(ctx).pr);
    assert.deepEqual(state(ctx).pr, pr);
    assert.deepEqual(kinds(log(ctx), "notice"), []);
  });
}

test("state.json pr is unavailable when no gh is on the PATH, and no folder on a test PATH holds a gh", async (t) => {
  const { ctx, tools } = factsRun(t, { gh: null });
  await waitFor(() => state(ctx).pr);
  assert.deepEqual(state(ctx).pr, { status: "unavailable" });
  const folders = [...tools.env.PATH.split(":"), ...TEST_PATH.split(":")];
  assert.deepEqual(folders.filter((folder) => existsSync(join(folder, "gh"))), []);
});

const counter = (file) => `echo x >> '${file}'\nn=0\nwhile read -r _; do n=$((n+1)); done < '${file}'`;
const pidsOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map(Number) : []);

test("a branch change never pairs the new branch with the old branch's upstream or pull request, even while gh hangs", async (t) => {
  const git = (ctx) => `read -r b < '${join(ctx.base, "branch")}'\ncase "$1" in\n  symbolic-ref) echo "$b" ;;\n  for-each-ref) printf 'origin/%s\\tahead 1\\n' "$b" ;;\nesac`;
  const gh = (ctx) => `${counter(join(ctx.base, "gh-n"))}\n[ "$n" -gt 1 ] && echo $$ >> '${join(ctx.base, "gh-pids")}' && exec /bin/sleep 30\n${ghPrints(PR_JSON)}`;
  const { ctx, result } = factsRun(t, { git, gh, limits: { gh: 1500 } });
  await waitFor(() => state(ctx).pr?.status === "found" && state(ctx).upstream?.name === "origin/main");
  writeFileSync(join(ctx.base, "branch"), "feat/other\n");
  const seen = [];
  const sample = setInterval(() => {
    try {
      seen.push(state(ctx));
    } catch {}
  }, 10);
  t.after(() => clearInterval(sample));
  result();
  const [pid] = await waitFor(() => pidsOf(join(ctx.base, "gh-pids")).length && pidsOf(join(ctx.base, "gh-pids")));
  await waitFor(() => !alive(pid), 5000);
  await sleep(200);
  clearInterval(sample);
  const mixed = seen.filter((doc) => doc.branch === "feat/other" && (doc.pr !== null || doc.upstream?.name === "origin/main"));
  assert.deepEqual(mixed, []);
  assert.deepEqual([state(ctx).branch, state(ctx).upstream, state(ctx).pr], ["feat/other", { name: "origin/feat/other", ahead: 1, behind: 0 }, null]);
});

test("a branch name holding a control character publishes branch and upstream as null and pr as unavailable, with no gh call", async (t) => {
  const { ctx, tools } = factsRun(t, { branch: "feat\u001b[31m" });
  const current = await waitFor(() => state(ctx).pr && state(ctx));
  assert.deepEqual([current.branch, current.upstream, current.pr], [null, null, { status: "unavailable" }]);
  assert.deepEqual(tools.ghCalls(), []);
});

test("an upstream name holding a control character publishes upstream as null", async (t) => {
  const { ctx, tools } = factsRun(t, { git: (ctx) => GIT_FACTS(ctx, "origin/\\033]0;x\\007main\\tahead 1"), gh: ghPrints(PR_JSON) });
  await waitFor(() => state(ctx).pr?.status === "found" && tools.calls().some((call) => call.includes(" for-each-ref ")));
  await sleep(200);
  assert.deepEqual([state(ctx).branch, state(ctx).upstream], ["main", null]);
});

test("a lock lost while gh hangs kills gh, and no git or gh call follows", async (t) => {
  const pids = (ctx) => join(ctx.base, "gh-pids");
  const hang = (ctx) => `echo $$ >> '${pids(ctx)}'\nexec /bin/sleep 30`;
  const { ctx, tools, run } = factsRun(t, { gh: hang, limits: { refresh: 200 } });
  await waitFor(() => pidsOf(pids(ctx)).length);
  writeFileSync(join(folder(ctx), "lock"), JSON.stringify({ pid: process.pid, at: Date.now() }));
  await waitFor(() => /exit lock-lost/.test(run.stdout()), 3 * LIMITS.beat);
  const calls = [tools.calls().length, tools.ghCalls().length];
  const result = await run.done;
  assert.equal(result.code, 1);
  await waitFor(() => pidsOf(pids(ctx)).every((pid) => !alive(pid)), 3000);
  await sleep(500);
  assert.deepEqual([tools.calls().length, tools.ghCalls().length], calls);
});

test("only the newest read sets upstream and pr, so slow older reads that end last change nothing", async (t) => {
  const git = (ctx) => `case "$1" in\n  symbolic-ref) echo main ;;\n  for-each-ref) ${counter(join(ctx.base, "fer-n"))}\n    [ "$n" = 1 ] && /bin/sleep 1 && printf 'origin/old\\tahead 1\\n' && exit 0\n    printf 'origin/new\\tahead 2\\n' ;;\nesac`;
  const gh = (ctx) => `${counter(join(ctx.base, "gh-n"))}\n[ "$n" = 1 ] && /bin/sleep 1 && ${ghPrints({ ...PR_JSON, number: 1 })} && exit 0\n${ghPrints({ ...PR_JSON, number: 2 })}`;
  const { ctx, tools, result } = factsRun(t, { git, gh });
  await waitFor(() => tools.ghCalls().length === 1 && tools.calls().some((call) => call.includes(" for-each-ref ")));
  result();
  await waitFor(() => state(ctx).pr?.number === 2 && state(ctx).upstream?.name === "origin/new");
  await sleep(1500);
  assert.deepEqual([state(ctx).upstream, state(ctx).pr], [{ name: "origin/new", ahead: 2, behind: 0 }, { status: "found", ...PR_JSON, number: 2 }]);
});

for (const [why, tool, expected] of [
  ["git prints a branch longer than the tool output limit", { git: () => `case "$1" in\n  symbolic-ref) printf '%0300d\\n' 0 ;;\nesac` }, { branch: null, pr: { status: "unavailable" }, gh: 0 }],
  ["gh prints more than the tool output limit", { gh: ghPrints({ ...PR_JSON, title: "t".repeat(300) }) }, { branch: "main", pr: { status: "unavailable" }, gh: 1 }],
]) {
  test(`output past the tool output limit counts as failed when ${why}`, async (t) => {
    const { ctx, tools } = factsRun(t, { ...tool, limits: { toolOutput: 200 } });
    await waitFor(() => state(ctx).pr);
    assert.deepEqual({ branch: state(ctx).branch, pr: state(ctx).pr, gh: tools.ghCalls().length }, expected);
  });
}

test("a failing upstream read leaves upstream null and still finds the pull request", async (t) => {
  const git = (ctx) => `case "$1" in\n  symbolic-ref) echo main ;;\n  for-each-ref) echo 'fatal: bad object' >&2; exit 128 ;;\nesac`;
  const { ctx, tools } = factsRun(t, { git, gh: ghPrints(PR_JSON) });
  await waitFor(() => state(ctx).pr?.status === "found" && tools.calls().some((call) => call.includes(" for-each-ref ")));
  await sleep(200);
  assert.deepEqual([state(ctx).branch, state(ctx).upstream, state(ctx).pr], ["main", null, { status: "found", ...PR_JSON }]);
});

test("the refresh stops when the host exits, and a git read still running dies with it", async (t) => {
  const pids = (ctx) => join(ctx.base, "git-pids");
  const git = (ctx) => `case "$1" in\n  symbolic-ref) echo main ;;\n  for-each-ref) echo $$ >> '${pids(ctx)}'; exec /bin/sleep 30 ;;\nesac`;
  const { ctx, tools, run, result } = factsRun(t, { git, limits: { refresh: 100 }, hold: false });
  await waitFor(() => tools.branchCalls().length >= 3);
  result();
  await run.done;
  assert.equal(kinds(log(ctx), "exit").length, 1);
  const calls = tools.calls().length;
  await waitFor(() => pidsOf(pids(ctx)).every((pid) => !alive(pid)), 3000);
  await sleep(500);
  assert.equal(tools.calls().length, calls);
});

test("a hostile branch name reaches git as one literal refs/heads/ argument", async (t) => {
  const hostile = "--format=%(objectname) $(touch pwned) ;touch pwned2 `touch pwned3`";
  const args = (ctx) => join(ctx.base, "fer-args");
  const git = (ctx) => `read -r b < '${join(ctx.base, "branch")}'\ncase "$1" in\n  symbolic-ref) printf '%s\\n' "$b" ;;\n  for-each-ref) printf '%s\\n' "$#" "$3" > '${args(ctx)}' ;;\nesac`;
  const { ctx } = factsRun(t, { git, branch: hostile, gh: ghPrints(PR_JSON) });
  await waitFor(() => state(ctx).pr?.status === "found" && existsSync(args(ctx)));
  assert.equal(state(ctx).branch, hostile);
  assert.deepEqual(readFileSync(args(ctx), "utf8").split("\n").filter(Boolean), ["3", `refs/heads/${hostile}`]);
  assert.deepEqual(["pwned", "pwned2", "pwned3"].filter((name) => existsSync(join(ctx.project, name)) || existsSync(join(ctx.base, name))), []);
});

test("a gh that runs past the gh wait is killed, pr keeps its last value, and the turn goes on while gh hangs", async (t) => {
  const hang = (ctx) => `n=0\nwhile read -r _; do n=$((n+1)); done < '${join(ctx.base, "gh-calls")}'\n[ "$n" = 2 ] && echo $$ > '${join(ctx.base, "gh-pid")}' && exec /bin/sleep 30\n${ghPrints(PR_JSON)}`;
  const { ctx, run, result } = factsRun(t, { gh: hang, limits: { gh: 1500 } });
  await waitFor(() => state(ctx).pr?.status === "found");
  result();
  const pid = await waitFor(() => Number(readFileSync(join(ctx.base, "gh-pid"), "utf8")));
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
  assert.ok(alive(pid), "the result was logged while gh still hung");
  const began = Date.now();
  await waitFor(() => !alive(pid), 5000);
  assert.ok(Date.now() - began < 3000, "killed soon after the gh wait, well before its 30 s sleep ends");
  await sleep(200);
  assert.deepEqual([state(ctx).pr, state(ctx).ended, run.child.exitCode], [{ status: "found", ...PR_JSON }, null, null]);
});

test("a git read that runs past the git wait leaves branch, upstream and pr as they were", async (t) => {
  const git = (ctx) => `${GIT_CALL(ctx)}\n[ "$n" -gt 2 ] && exec /bin/sleep 5\n${GIT_FACTS(ctx)}`;
  const { ctx, tools, result } = factsRun(t, { git, gh: ghPrints(PR_JSON), limits: { git: 300 } });
  const before = await waitFor(() => state(ctx).pr && state(ctx).upstream && state(ctx));
  result();
  await waitFor(() => tools.calls().length === 3);
  await sleep(800);
  const after = state(ctx);
  assert.deepEqual([after.branch, after.upstream, after.pr], [before.branch, before.upstream, before.pr]);
  assert.equal(tools.ghCalls().length, 1);
});

test("the host reads the facts again every refresh with no turn, and picks up a changed pull request", async (t) => {
  const counted = (ctx) => `if [ -f '${join(ctx.base, "more")}' ]; then ${ghPrints({ ...PR_JSON, comments: 9 })}; else ${ghPrints(PR_JSON)}; fi`;
  const { ctx, tools } = factsRun(t, { gh: counted, limits: { refresh: 300 } });
  await waitFor(() => state(ctx).pr?.comments === 3);
  writeFileSync(join(ctx.base, "more"), "");
  await waitFor(() => state(ctx).pr?.comments === 9);
  assert.ok(tools.branchCalls().length >= 2);
  assert.ok(!kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
});

test("a gh that still runs when the host ends is killed with it", async (t) => {
  const hang = (ctx) => `echo $$ > '${join(ctx.base, "gh-pid")}'\nexec /bin/sleep 30`;
  const { ctx, run } = factsRun(t, { gh: hang });
  const pid = await waitFor(() => Number(readFileSync(join(ctx.base, "gh-pid"), "utf8")));
  run.child.kill("SIGTERM");
  await run.done;
  await waitFor(() => !alive(pid), 3000);
  assert.equal(state(ctx).pr, null);
});

test("a resume continues the session state.json names, and starts a new session id otherwise", async (t) => {
  const ctx = setup(t);
  mkdirSync(folder(ctx), { recursive: true });
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ run: 1, session_id: OTHER, beat_at: 0, ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } }));
  const result = await host(ctx, ["run", "--id", ID, "--resume"]);
  const [{ argv }] = result.record;
  assert.equal(flag(argv, "resume"), OTHER);
  assert.equal(flag(argv, "session-id"), undefined);
  assert.deepEqual([log(ctx)[0].resume, log(ctx)[0].session_id], [true, OTHER]);
});

test("a resume with no state.json resumes the id itself", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.equal(flag(result.record[0].argv, "resume"), ID);
});

const HISTORY = { entries: 500, bytes: 4 * KIB * KIB };
const RECORDED = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/session-messages.json", import.meta.url)), "utf8"));
const entryId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const userEntry = (n, content = `m${n}`, extra = {}) => ({ isSidechain: false, type: "user", message: { role: "user", content }, uuid: entryId(n), timestamp: `2026-12-01T00:00:${String(n % 60).padStart(2, "0")}.000Z`, cwd: "/work", sessionId: ID, ...extra });
const assistantEntry = (n, content = [{ type: "text", text: `a${n}` }], extra = {}) => ({ isSidechain: false, type: "assistant", message: { id: `msg_${n}`, role: "assistant", content }, uuid: entryId(n), timestamp: "2026-12-01T00:00:00.000Z", cwd: "/work", sessionId: ID, requestId: `req_${n}`, ...extra });
const boundaryEntry = (n, extra = {}) => ({ parentUuid: null, logicalParentUuid: entryId(n - 1), isSidechain: false, type: "system", subtype: "compact_boundary", content: "Conversation compacted", isMeta: false, timestamp: "2026-12-01T00:00:00.000Z", uuid: entryId(n), level: "info", compactMetadata: { trigger: "manual", preTokens: 1234, postTokens: 56 }, sessionId: ID, ...extra });
const historyOf = (lines) => kinds(lines, "history").map((line) => line.msg);
const uuidsOf = (lines) => historyOf(lines).map((msg) => msg.uuid);
const endOf = (lines) => {
  const [{ seq, at, ...end }] = kinds(lines, "history_end");
  return end;
};

function linked(entries) {
  let last = null;
  return entries.map((entry) => {
    if (typeof entry === "string" || typeof entry.uuid !== "string") return entry;
    const withParent = "parentUuid" in entry ? entry : { parentUuid: last, ...entry };
    last = entry.uuid;
    return withParent;
  });
}

function writeTranscript(ctx, session, entries, root = join(ctx.home, ".claude")) {
  const dir = join(root, "projects", ctx.project.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${session}.jsonl`);
  writeFileSync(path, entries.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry))).join("\n") + "\n");
  return path;
}

function blockedTranscript(ctx) {
  const path = writeTranscript(ctx, ID, []);
  rmSync(path);
  assert.equal(spawnSync("mkfifo", [path]).status, 0);
  return () => {
    let fd;
    try {
      fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (error) {
      if (error.code === "ENXIO") return;
      throw error;
    }
    try {
      writeSync(fd, linked([userEntry(1), assistantEntry(2)]).map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    } finally {
      closeSync(fd);
    }
  };
}

test("a resume writes start, then one history line per user, assistant and compact_boundary entry on the live chain across every compact_boundary, then history_end, before any sdk line", async (t) => {
  const ctx = setup(t);
  const tool = { stdout: "ok", stderr: "", interrupted: false };
  writeTranscript(ctx, ID, linked([
    { type: "queue-operation", operation: "enqueue", sessionId: ID, content: "hi" },
    userEntry(1),
    assistantEntry(2),
    boundaryEntry(3),
    userEntry(4),
    boundaryEntry(5),
    userEntry(6, "summary", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    assistantEntry(7, [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "true" } }]),
    userEntry(8, [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }], { toolUseResult: tool }),
    userEntry(9, "<local-command-caveat>x</local-command-caveat>", { isMeta: true }),
    { type: "system", subtype: "turn_duration", durationMs: 5, uuid: entryId(10), sessionId: ID },
    { type: "attachment", attachment: { type: "file" }, uuid: entryId(11), sessionId: ID },
    { type: "file-history-snapshot", messageId: entryId(12), snapshot: {} },
    "not json",
    "null",
    "5",
    "[]",
    assistantEntry(13),
  ]));
  const result = await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.equal(result.code, 0);
  const lines = log(ctx);
  const end = lines.findIndex((line) => line.kind === "history_end");
  assert.deepEqual(lines.slice(0, end + 1).map((line) => line.kind), ["start", ...Array(10).fill("history"), "history_end"]);
  assert.ok(lines.findIndex((line) => line.kind === "sdk") > end);
  assert.ok(lines.findIndex((line) => line.kind === "initialize") > end);
  assert.equal(kinds(lines, "notice").length, 0);
  const common = (n) => ({ uuid: entryId(n), session_id: ID, parent_tool_use_id: null });
  assert.deepEqual(historyOf(lines), [
    { type: "user", ...common(1), timestamp: "2026-12-01T00:00:01.000Z", message: { role: "user", content: "m1" } },
    { type: "assistant", ...common(2), timestamp: "2026-12-01T00:00:00.000Z", message: assistantEntry(2).message },
    { type: "system", subtype: "compact_boundary", ...common(3), timestamp: "2026-12-01T00:00:00.000Z", compact_metadata: { trigger: "manual", pre_tokens: 1234 } },
    { type: "user", ...common(4), timestamp: "2026-12-01T00:00:04.000Z", message: { role: "user", content: "m4" } },
    { type: "system", subtype: "compact_boundary", ...common(5), timestamp: "2026-12-01T00:00:00.000Z", compact_metadata: { trigger: "manual", pre_tokens: 1234 } },
    { type: "user", ...common(6), timestamp: "2026-12-01T00:00:06.000Z", message: { role: "user", content: "summary" }, isCompactSummary: true },
    { type: "assistant", ...common(7), timestamp: "2026-12-01T00:00:00.000Z", message: assistantEntry(7, [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "true" } }]).message },
    { type: "user", ...common(8), timestamp: "2026-12-01T00:00:08.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] }, tool_use_result: tool },
    { type: "user", ...common(9), timestamp: "2026-12-01T00:00:09.000Z", message: { role: "user", content: "<local-command-caveat>x</local-command-caveat>" }, is_meta: true },
    { type: "assistant", ...common(13), timestamp: "2026-12-01T00:00:00.000Z", message: assistantEntry(13).message },
  ]);
  assert.deepEqual(endOf(lines), { kind: "history_end", count: 10, skipped: 0 });
});

test("a rewound transcript replays only the chain from the newest user or assistant entry, not the abandoned turns or a newer sidechain entry", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, [
    userEntry(1, "first", { parentUuid: null }),
    assistantEntry(2, undefined, { parentUuid: entryId(1) }),
    userEntry(3, "abandoned", { parentUuid: entryId(2) }),
    assistantEntry(4, undefined, { parentUuid: entryId(3) }),
    userEntry(5, "rewritten", { parentUuid: entryId(2) }),
    assistantEntry(6, undefined, { parentUuid: entryId(5) }),
    userEntry(7, "agent", { parentUuid: entryId(4), isSidechain: true }),
  ]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(uuidsOf(log(ctx)), [1, 2, 5, 6].map(entryId));
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: 4, skipped: 0 });
});

const call = (id) => ({ type: "tool_use", id, name: "Bash", input: { command: "true" } });
const answer = (id) => ({ type: "tool_result", tool_use_id: id, content: `ok ${id}` });

async function chainOf(t, entries) {
  const { liveChain } = await import(join(SOURCE, "host.mjs"));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-chain-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "transcript.jsonl");
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return [...(await liveChain(path, () => false))].sort();
}

test("the host writes the off-chain results of parallel tool calls as history lines under their calls, in file order, with their tool_use_result and the history_end count", async (t) => {
  const ctx = setup(t);
  const tool = { stdout: "ok", stderr: "", interrupted: false };
  writeTranscript(ctx, ID, [
    userEntry(1, "go", { parentUuid: null }),
    assistantEntry(2, [call("toolu_a")], { parentUuid: entryId(1) }),
    assistantEntry(3, [call("toolu_b")], { parentUuid: entryId(2) }),
    assistantEntry(4, [call("toolu_c")], { parentUuid: entryId(3) }),
    userEntry(5, [answer("toolu_b")], { parentUuid: entryId(3), toolUseResult: tool }),
    userEntry(6, [answer("toolu_a")], { parentUuid: entryId(2) }),
    { type: "attachment", attachment: { type: "hook_success" }, parentUuid: entryId(6), uuid: entryId(7), sessionId: ID },
    userEntry(8, [answer("toolu_c")], { parentUuid: entryId(4) }),
    assistantEntry(9, undefined, { parentUuid: entryId(8) }),
  ]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const replayed = historyOf(log(ctx));
  assert.deepEqual(replayed.map((msg) => msg.uuid), [1, 2, 3, 4, 5, 6, 8, 9].map(entryId));
  assert.deepEqual(replayed.filter((msg) => msg.type === "user").slice(1).map((msg) => msg.message.content), [[answer("toolu_b")], [answer("toolu_a")], [answer("toolu_c")]]);
  assert.deepEqual(replayed[4].tool_use_result, tool);
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: 8, skipped: 0 });
});

test("the host replays the valid entries with no warn notice when user entries carry no message, a null message or null content, since only the host process writes the notice and history_end", async (t) => {
  const ctx = setup(t);
  const bare = (n, extra) => ({ isSidechain: false, type: "user", uuid: entryId(n), parentUuid: entryId(2), sessionId: ID, ...extra });
  writeTranscript(ctx, ID, [
    userEntry(1, "go", { parentUuid: null }),
    assistantEntry(2, [call("toolu_a")], { parentUuid: entryId(1) }),
    bare(3, {}),
    bare(4, { message: null }),
    bare(5, { message: { role: "user", content: null } }),
    userEntry(6, [answer("toolu_a")], { parentUuid: entryId(2) }),
    assistantEntry(7, undefined, { parentUuid: entryId(6) }),
  ]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(uuidsOf(log(ctx)), [1, 2, 6, 7].map(entryId));
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: 4, skipped: 0 });
  assert.deepEqual(kinds(log(ctx), "notice"), []);
});

test("liveChain adds an off-chain entry that answers several live calls, but not one that also answers a call never made, nor a later duplicate", async (t) => {
  const live = await chainOf(t, [
    userEntry(1, "go", { parentUuid: null }),
    assistantEntry(2, [call("toolu_a"), call("toolu_b")], { parentUuid: entryId(1) }),
    userEntry(3, [answer("toolu_a"), answer("toolu_x")], { parentUuid: entryId(2) }),
    userEntry(4, [answer("toolu_a"), answer("toolu_b")], { parentUuid: entryId(2) }),
    userEntry(5, [answer("toolu_b")], { parentUuid: entryId(2) }),
    assistantEntry(6, undefined, { parentUuid: entryId(2) }),
  ]);
  assert.deepEqual(live, [1, 2, 4, 6].map(entryId));
});

test("liveChain adds no off-chain entry with a non-string tool_use_id, an answer to a call whose id is not a string, or a null block, and does not throw", async (t) => {
  const live = await chainOf(t, [
    userEntry(1, "go", { parentUuid: null }),
    assistantEntry(2, [call("toolu_a"), { type: "tool_use", id: 7, name: "Bash", input: {} }, null], { parentUuid: entryId(1) }),
    userEntry(3, [{ type: "tool_result", tool_use_id: 7, content: "x" }], { parentUuid: entryId(2) }),
    userEntry(4, [answer("7")], { parentUuid: entryId(2) }),
    userEntry(5, [answer("toolu_a"), null], { parentUuid: entryId(2) }),
    assistantEntry(6, undefined, { parentUuid: entryId(2) }),
  ]);
  assert.deepEqual(live, [1, 2, 6].map(entryId));
});

test("liveChain adds an off-chain tool result only when every block answers a live call the chain leaves unanswered, so rewound, duplicate, mixed and sidechain results stay out", async (t) => {
  const live = await chainOf(t, [
    userEntry(1, "first", { parentUuid: null }),
    assistantEntry(2, [call("toolu_1")], { parentUuid: entryId(1) }),
    userEntry(3, [answer("toolu_1")], { parentUuid: entryId(2) }),
    userEntry(4, "abandoned", { parentUuid: entryId(3) }),
    assistantEntry(5, [call("toolu_2")], { parentUuid: entryId(4) }),
    userEntry(6, [answer("toolu_2")], { parentUuid: entryId(5) }),
    userEntry(7, [answer("toolu_1")], { parentUuid: entryId(2) }),
    userEntry(8, "rewritten", { parentUuid: entryId(3) }),
    assistantEntry(9, [call("toolu_3"), call("toolu_4"), call("toolu_5")], { parentUuid: entryId(8) }),
    userEntry(10, [answer("toolu_4"), { type: "text", text: "extra" }], { parentUuid: entryId(9) }),
    userEntry(11, [answer("toolu_4")], { parentUuid: entryId(9), isSidechain: true }),
    userEntry(12, [answer("toolu_5")], { parentUuid: entryId(9) }),
    userEntry(13, [answer("toolu_5")], { parentUuid: entryId(9) }),
    userEntry(14, [answer("toolu_3")], { parentUuid: entryId(9) }),
  ]);
  assert.deepEqual(live, [1, 2, 3, 8, 9, 12, 14].map(entryId));
});

test("the chain walk stops at a parent the transcript does not hold and at a parent it already visited", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, [userEntry(1, "x", { parentUuid: entryId(3) }), userEntry(2, "gone", { parentUuid: entryId(99) }), userEntry(3, "y", { parentUuid: entryId(4) }), assistantEntry(4, undefined, { parentUuid: entryId(3) })]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(uuidsOf(log(ctx)), [3, 4].map(entryId));
  const other = setup(t);
  writeTranscript(other, ID, [userEntry(1, "x", { parentUuid: entryId(99) }), assistantEntry(2, undefined, { parentUuid: entryId(1) })]);
  await host(other, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(uuidsOf(log(other)), [1, 2].map(entryId));
});

test("a resume replays the transcript of the session state.json names", async (t) => {
  const ctx = setup(t);
  mkdirSync(folder(ctx), { recursive: true });
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ run: 1, session_id: OTHER, beat_at: 0, ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } }));
  writeTranscript(ctx, ID, [userEntry(1, "wrong", { parentUuid: null })]);
  writeTranscript(ctx, OTHER, [userEntry(2, "right", { parentUuid: null, sessionId: OTHER })]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(historyOf(log(ctx)).map((msg) => [msg.uuid, msg.session_id, msg.message.content]), [[entryId(2), OTHER, "right"]]);
});

test("a resume reads the transcript under CLAUDE_CONFIG_DIR when it is set", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  writeTranscript(ctx, ID, [userEntry(2, "config", { parentUuid: null })], config);
  await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["config"]);
});

const projectsOf = (ctx, root) => join(root, "projects", ctx.project.replace(/[^a-zA-Z0-9]/g, "-"));

test("a resume whose transcript is only under ~/.claude copies it and its session folder into the CLAUDE_CONFIG_DIR, resumes from the copy, and leaves the source in place", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  const source = writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  mkdirSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID, "subagents"), { recursive: true });
  writeFileSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID, "subagents", "agent-a.jsonl"), "{}\n");
  const result = await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(flag(result.record[0].argv, "resume"), ID);
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["home"]);
  assert.equal(readFileSync(join(projectsOf(ctx, config), `${ID}.jsonl`), "utf8"), readFileSync(source, "utf8"));
  assert.equal(readFileSync(join(projectsOf(ctx, config), ID, "subagents", "agent-a.jsonl"), "utf8"), "{}\n");
  assert.deepEqual(readdirSync(projectsOf(ctx, config)).sort(), [ID, `${ID}.jsonl`].sort());
  assert.ok(existsSync(source));
  assert.ok(existsSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID, "subagents", "agent-a.jsonl")));
});

test("a resume with --adopt copies the transcript from that account folder into the CLAUDE_CONFIG_DIR, resumes from the copy, and leaves ~/.claude unread", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "claude-insight");
  const other = join(ctx.base, "claude-other");
  const source = writeTranscript(ctx, ID, [userEntry(1, "other", { parentUuid: null })], other);
  writeTranscript(ctx, ID, [userEntry(2, "home", { parentUuid: null })]);
  const result = await host(ctx, ["run", "--id", ID, "--resume", "--adopt", other], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(flag(result.record[0].argv, "resume"), ID);
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["other"]);
  assert.equal(readFileSync(join(projectsOf(ctx, config), `${ID}.jsonl`), "utf8"), readFileSync(source, "utf8"));
  assert.ok(existsSync(source));
});

test("a resume with --adopt whose folder holds no transcript still copies the one under ~/.claude", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "claude-insight");
  writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  await host(ctx, ["run", "--id", ID, "--resume", "--adopt", join(ctx.base, "empty")], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["home"]);
});

test("a resume never overwrites a transcript or a session folder that the CLAUDE_CONFIG_DIR already holds", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  const kept = writeTranscript(ctx, ID, [userEntry(2, "config", { parentUuid: null })], config);
  const before = readFileSync(kept, "utf8");
  await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(readFileSync(kept, "utf8"), before);
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["config"]);
});

test("a resume copies the transcript but keeps a session folder the CLAUDE_CONFIG_DIR already holds", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  mkdirSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID));
  writeFileSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID, "custom-title.json"), "home");
  mkdirSync(join(projectsOf(ctx, config), ID), { recursive: true });
  writeFileSync(join(projectsOf(ctx, config), ID, "custom-title.json"), "config");
  await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(readFileSync(join(projectsOf(ctx, config), ID, "custom-title.json"), "utf8"), "config");
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["home"]);
});

test("a transcript copy that fails writes a host notice, leaves nothing half copied, and the resume reads no history", { skip: process.getuid?.() === 0 && "root writes into a folder of mode 0o500" }, async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  mkdirSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID));
  mkdirSync(projectsOf(ctx, config), { recursive: true });
  chmodSync(projectsOf(ctx, config), 0o500);
  await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  chmodSync(projectsOf(ctx, config), 0o700);
  const lines = log(ctx);
  const notice = kinds(lines, "notice").find((line) => line.text.startsWith("The transcript in ~/.claude could not be copied"));
  assert.deepEqual([notice?.level, notice?.source], ["warn", "host"]);
  assert.deepEqual(endOf(lines), { kind: "history_end", count: 0, skipped: 0 });
  assert.deepEqual(readdirSync(projectsOf(ctx, config)), []);
});

test("a transcript copy that fails after the session folder is copied removes that folder, writes a host notice, and the resume reads no history", { skip: process.getuid?.() === 0 && "root reads a file of mode 0" }, async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  const source = writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  mkdirSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID));
  writeFileSync(join(projectsOf(ctx, join(ctx.home, ".claude")), ID, "custom-title.json"), "home");
  mkdirSync(projectsOf(ctx, config), { recursive: true });
  chmodSync(source, 0);
  const result = await host(ctx, ["run", "--id", ID, "--resume"], { env: { CLAUDE_CONFIG_DIR: config } });
  chmodSync(source, 0o600);
  const lines = log(ctx);
  const notice = kinds(lines, "notice").find((line) => line.text.startsWith("The transcript in ~/.claude could not be copied"));
  assert.deepEqual([notice?.level, notice?.source], ["warn", "host"]);
  assert.match(notice.text, /EACCES/);
  assert.deepEqual(endOf(lines), { kind: "history_end", count: 0, skipped: 0 });
  assert.deepEqual(readdirSync(projectsOf(ctx, config)), []);
  assert.ok(result.record.length > 0);
});

test("with no CLAUDE_CONFIG_DIR, a resume copies nothing", async (t) => {
  const ctx = setup(t);
  const source = writeTranscript(ctx, ID, [userEntry(1, "home", { parentUuid: null })]);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(readdirSync(dirname(source)), [`${ID}.jsonl`]);
  assert.deepEqual(historyOf(log(ctx)).map((msg) => msg.message.content), ["home"]);
});

test("recorded transcripts replay across their compact_boundary, a tool result's tool_use_result, and only the live chain of a rewound session", async (t) => {
  const [compacted, tools, rewound] = RECORDED.cases;
  const common = (entry) => ({ uuid: entry.uuid, session_id: entry.sessionId, parent_tool_use_id: null, timestamp: entry.timestamp });
  const conversation = (entry) => ({ type: entry.type, ...common(entry), message: entry.message, ...(entry.toolUseResult !== undefined ? { tool_use_result: entry.toolUseResult } : {}) });

  const ctx = setup(t);
  writeTranscript(ctx, ID, compacted.transcript);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const at = compacted.transcript.findIndex((entry) => entry.subtype === "compact_boundary");
  const before = compacted.transcript.slice(0, at).filter((entry) => entry.type === "user" || entry.type === "assistant");
  const [boundary, summary] = compacted.transcript.slice(at).filter((entry) => ["user", "assistant"].includes(entry.type) || entry.subtype === "compact_boundary");
  assert.ok(before.some((entry) => entry.uuid === boundary.compactMetadata.preservedSegment.headUuid));
  assert.deepEqual(historyOf(log(ctx)), [
    ...before.map(conversation),
    { type: "system", subtype: "compact_boundary", ...common(boundary), compact_metadata: { trigger: boundary.compactMetadata.trigger, pre_tokens: boundary.compactMetadata.preTokens } },
    { ...conversation(summary), isCompactSummary: true },
  ]);
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: before.length + 2, skipped: 0 });

  const withTools = setup(t);
  writeTranscript(withTools, ID, tools.transcript);
  await host(withTools, ["run", "--id", ID, "--resume"]);
  const expected = tools.transcript.filter((entry) => entry.type === "user" || entry.type === "assistant").map(conversation);
  assert.ok(expected.some((msg) => msg.tool_use_result !== undefined));
  assert.deepEqual(historyOf(log(withTools)), expected);

  const rewind = setup(t);
  writeTranscript(rewind, ID, rewound.transcript);
  await host(rewind, ["run", "--id", ID, "--resume"]);
  const prompts = rewound.transcript.filter((entry) => entry.type === "user" && entry.parentUuid === rewound.transcript.find((first) => first.type === "attachment").uuid);
  assert.equal(prompts.length, 2);
  assert.deepEqual(uuidsOf(log(rewind)), rewound.calls[0].result.map((msg) => msg.uuid));
  assert.equal(uuidsOf(log(rewind))[0], prompts[1].uuid);
});

test("history keeps the newest 500 entries and counts the older ones in skipped", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, linked(Array.from({ length: HISTORY.entries + 100 }, (_, n) => userEntry(n + 1))));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const replayed = historyOf(log(ctx));
  assert.equal(replayed.length, HISTORY.entries);
  assert.deepEqual([replayed[0].uuid, replayed.at(-1).uuid], [entryId(101), entryId(HISTORY.entries + 100)]);
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: HISTORY.entries, skipped: 100 });
});

test("history keeps the newest entries whose lines fit in 4 MiB and counts the older ones in skipped", async (t) => {
  const ctx = setup(t);
  const total = 200;
  writeTranscript(ctx, ID, linked(Array.from({ length: total }, (_, n) => userEntry(n + 1, "x".repeat(30500)))));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const lines = kinds(log(ctx), "history");
  const sizes = lines.map((line) => bytes(JSON.stringify(line)) + 1);
  const kept = sizes.reduce((sum, value) => sum + value, 0);
  assert.ok(kept <= HISTORY.bytes);
  assert.ok(kept + Math.max(...sizes) > HISTORY.bytes);
  assert.equal(lines.at(-1).msg.uuid, entryId(total));
  assert.equal(lines[0].msg.uuid, entryId(total - lines.length + 1));
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: lines.length, skipped: total - lines.length });
});

test("a line that passes the line bound only with its seq and at is dropped, and history counts it at its dropped size", async (t) => {
  const ctx = setup(t);
  const numbers = Array.from({ length: 60 }, (_, n) => n + 10);
  const full = { type: "text", text: "w".repeat(32000) };
  const msgOf = (n, last) => ({ type: "assistant", uuid: entryId(n), session_id: ID, parent_tool_use_id: null, timestamp: "2026-12-01T00:00:00.000Z", message: assistantEntry(n, [full, full, full, full, { type: "text", text: last }]).message });
  const written = (msg, seq) => bytes(JSON.stringify({ seq, at: Date.now(), kind: "history", msg })) + 1;
  const pad = "v".repeat(LIMITS.line + 5 - written(msgOf(10, ""), 501));
  assert.ok(written(msgOf(10, pad), 10) > LIMITS.line);
  assert.ok(bytes(JSON.stringify({ kind: "history", msg: msgOf(10, pad) })) + 1 <= LIMITS.line);
  writeTranscript(ctx, ID, linked(numbers.map((n) => assistantEntry(n, [full, full, full, full, { type: "text", text: pad }]))));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const lines = kinds(log(ctx), "history");
  assert.ok(lines.every((line) => line.dropped === true));
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: numbers.length, skipped: 0 });
});

test("entries before a compact_boundary count toward the history limits, so the oldest of them are skipped", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, linked([...Array.from({ length: HISTORY.entries + 5 }, (_, n) => userEntry(n + 1)), boundaryEntry(HISTORY.entries + 6), userEntry(HISTORY.entries + 7)]));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const uuids = uuidsOf(log(ctx));
  assert.deepEqual([uuids.length, uuids[0], uuids.at(-2), uuids.at(-1)], [HISTORY.entries, entryId(8), entryId(HISTORY.entries + 6), entryId(HISTORY.entries + 7)]);
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: HISTORY.entries, skipped: 7 });
});

test("the entries Claude Code kept across a compaction replay before the compact_boundary, and its summary after it", async (t) => {
  const ctx = setup(t);
  const kept = { headUuid: entryId(2), anchorUuid: entryId(5), tailUuid: entryId(3) };
  writeTranscript(ctx, ID, linked([
    userEntry(1, "older", { parentUuid: null }),
    assistantEntry(2, [{ type: "text", text: "kept" }]),
    { type: "system", subtype: "stop_hook_summary", uuid: entryId(3), sessionId: ID },
    boundaryEntry(4, { compactMetadata: { trigger: "auto", preTokens: 900, preservedSegment: kept } }),
    userEntry(5, "summary", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    { type: "attachment", attachment: { type: "file" }, uuid: entryId(6), sessionId: ID },
    userEntry(7, "after"),
    assistantEntry(8),
  ]));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const history = historyOf(log(ctx));
  assert.deepEqual(history.map((msg) => [msg.uuid, msg.type === "system" ? msg.subtype : typeof msg.message.content === "string" ? msg.message.content : msg.message.content[0].text]), [
    [entryId(1), "older"],
    [entryId(2), "kept"],
    [entryId(4), "compact_boundary"],
    [entryId(5), "summary"],
    [entryId(7), "after"],
    [entryId(8), "a8"],
  ]);
  assert.equal(history[3].isCompactSummary, true);
  assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: 6, skipped: 0 });
});

test("a compact_boundary whose logicalParentUuid is absent, not a string, or not in the transcript ends the chain there, and entries before it are not counted in skipped", async (t) => {
  for (const logical of [undefined, null, 5, {}, [entryId(1)], entryId(99)]) {
    const ctx = setup(t);
    const { logicalParentUuid, ...bare } = boundaryEntry(2);
    writeTranscript(ctx, ID, linked([userEntry(1, "x", { parentUuid: null }), logical === undefined ? bare : { ...bare, logicalParentUuid: logical }, userEntry(3)]));
    await host(ctx, ["run", "--id", ID, "--resume"]);
    assert.deepEqual(uuidsOf(log(ctx)), [2, 3].map(entryId), `logicalParentUuid ${JSON.stringify(logical)}`);
    assert.deepEqual(endOf(log(ctx)), { kind: "history_end", count: 2, skipped: 0 });
  }
});

test("a logicalParentUuid that loops back to a newer entry ends the walk, and each entry replays once", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, linked([userEntry(1, "x", { parentUuid: null }), boundaryEntry(2, { logicalParentUuid: entryId(4) }), userEntry(3), assistantEntry(4)]));
  const result = await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.equal(result.code, 0);
  assert.deepEqual(uuidsOf(log(ctx)), [2, 3, 4].map(entryId));
  const pair = setup(t);
  writeTranscript(pair, ID, linked([boundaryEntry(1, { logicalParentUuid: entryId(3) }), userEntry(2, "x", { parentUuid: null }), boundaryEntry(3, { logicalParentUuid: entryId(1) }), userEntry(4)]));
  const paired = await host(pair, ["run", "--id", ID, "--resume"]);
  assert.equal(paired.code, 0);
  assert.deepEqual(uuidsOf(log(pair)), [1, 3, 4].map(entryId));
  assert.deepEqual(endOf(log(pair)), { kind: "history_end", count: 3, skipped: 0 });
});

test("a compact_boundary with no compactMetadata has no compact_metadata", async (t) => {
  const ctx = setup(t);
  const { compactMetadata, ...bare } = boundaryEntry(1);
  writeTranscript(ctx, ID, linked([bare, userEntry(2)]));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  assert.deepEqual(historyOf(log(ctx))[0], { type: "system", subtype: "compact_boundary", uuid: entryId(1), session_id: ID, parent_tool_use_id: null, timestamp: "2026-12-01T00:00:00.000Z" });
});

test("history lines pass the cut rule: long strings are cut and listed, and a line still too long is dropped to its kept fields", async (t) => {
  const ctx = setup(t);
  const block = { type: "text", text: "y".repeat(30 * KIB) };
  writeTranscript(ctx, ID, linked([userEntry(1, "z".repeat(LIMITS.string + 100)), assistantEntry(2, Array(5).fill(block))]));
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const [cut, dropped] = kinds(log(ctx), "history");
  assert.equal(cut.msg.message.content, "z".repeat(LIMITS.string));
  assert.deepEqual(cut.cut, ["msg.message.content"]);
  assert.deepEqual({ ...dropped, seq: 0, at: 0 }, { seq: 0, at: 0, kind: "history", msg: { type: "assistant", uuid: entryId(2), parent_tool_use_id: null, message: { id: "msg_2" } }, dropped: true });
  for (const line of kinds(log(ctx), "history")) assert.ok(bytes(JSON.stringify(line)) + 1 <= LIMITS.line);
});

test("a resume with no transcript writes history_end with count 0 and skipped 0", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const lines = log(ctx);
  assert.deepEqual(lines.slice(0, 2).map((line) => line.kind), ["start", "history_end"]);
  assert.deepEqual(endOf(lines), { kind: "history_end", count: 0, skipped: 0 });
  assert.equal(kinds(lines, "notice").length, 0);
});

test("a transcript that cannot be read writes a host notice and history_end with count 0", { skip: process.getuid?.() === 0 && "root reads a file of mode 0" }, async (t) => {
  const ctx = setup(t);
  chmodSync(writeTranscript(ctx, ID, [userEntry(1)]), 0);
  await host(ctx, ["run", "--id", ID, "--resume"]);
  const lines = log(ctx);
  assert.deepEqual(lines.slice(0, 3).map((line) => line.kind), ["start", "notice", "history_end"]);
  assert.deepEqual([lines[1].level, lines[1].source], ["warn", "host"]);
  assert.deepEqual(endOf(lines), { kind: "history_end", count: 0, skipped: 0 });
});

test("a signal during the replay ends the run with reason signal before Claude Code starts, and writes no history", async (t) => {
  const ctx = setup(t);
  const release = blockedTranscript(ctx);
  const run = start(ctx, ["run", "--id", ID, "--resume"]);
  await waitFor(() => kinds(log(ctx), "start").length);
  run.child.kill("SIGTERM");
  await waitFor(() => kinds(log(ctx), "exit").length);
  release();
  const result = await run.done;
  assert.equal(result.code, 0);
  assert.deepEqual(log(ctx).map((line) => line.kind), ["start", "exit"]);
  assert.deepEqual([log(ctx)[1].reason, log(ctx)[1].signal], ["signal", "SIGTERM"]);
  assert.deepEqual(run.record(), []);
});

test("a lock lost during the replay takes the lock-lost path before Claude Code starts, and writes no history", async (t) => {
  const ctx = setup(t);
  const release = blockedTranscript(ctx);
  const run = start(ctx, ["run", "--id", ID, "--resume"]);
  await waitFor(() => kinds(log(ctx), "start").length);
  writeFileSync(join(folder(ctx), "lock"), JSON.stringify({ pid: process.pid, at: Date.now() }));
  await waitFor(() => /exit lock-lost/.test(run.stdout()), 3 * LIMITS.beat);
  release();
  const result = await run.done;
  assert.equal(result.code, 1);
  assert.match(result.stdout, /exit lock-lost/);
  assert.deepEqual(log(ctx).map((line) => line.kind), ["start"]);
  assert.deepEqual(run.record(), []);
});

test("a run without --resume writes no history and no history_end, even when the transcript exists", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, ID, linked([userEntry(1), assistantEntry(2)]));
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  const lines = log(ctx);
  assert.ok(lines.some((line) => line.kind === "sdk"));
  assert.deepEqual([kinds(lines, "history").length, kinds(lines, "history_end").length], [0, 0]);
});

test("the child environment drops Claude Code's, hc's and Herdr's variables and keeps the rest", async (t) => {
  const ctx = setup(t);
  const dropped = { CLAUDECODE: "1", CLAUDE_CODE_SSE_PORT: "1234", HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: "/s", HC_: "bare", HC_OTHER: "x", HERDR_APP_HOME: "/h", HERDR_: "bare", HERDR_OTHER: "x" };
  const kept = { ANTHROPIC_BASE_URL: "http://example.test", CLAUDE_CODE_KEEP: "kept", KEEP_ME: "yes", HC: "1", HCX: "1", HCX_Y: "1", XHC_Y: "1", HERDR: "1", HERDRX: "1", HERDRX_Y: "1", XHERDR_Y: "1", CLAUDECODEX: "1", XCLAUDECODE: "1", CLAUDE_CODE_SSE_PORTX: "1", CLAUDE_CODE_ENTRYPOINTX: "1" };
  const env = { ...dropped, ...kept, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const [{ env: child }] = (await host(ctx, ["run", "--id", ID], { env })).record;
  for (const name of Object.keys(dropped)) assert.equal(child[name], undefined, name);
  for (const [name, value] of Object.entries(kept)) assert.equal(child[name], value, name);
  assert.notEqual(child.CLAUDE_CODE_ENTRYPOINT, "cli");
  assert.deepEqual([child.HOME, child.PATH], [ctx.home, NODE_DIR]);
});

test("Claude Code gets CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 over the host's own value, and a ! line keeps the host's value", async (t) => {
  const { ctx, run } = await session(t, [], { env: { PATH: TEST_PATH, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "0" } });
  const [{ env: child }] = run.record();
  assert.equal(child.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS, "1");
  await ask(ctx, { cmd: "bang", command: 'printf "$CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"' });
  const result = await waitFor(() => kinds(log(ctx), "bang_result")[0]);
  assert.equal(result.stdout, "0");
});

for (const args of [["run", "--id", ID], ["run", "--id", ID, "--resume"]]) {
  test(`Claude Code gets WORKBENCH_ATTENDED_HOST=herdr-agent-chat over the host's own value: ${args.join(" ")}`, async (t) => {
    const ctx = setup(t);
    const [{ argv, env: child }] = (await host(ctx, args, { env: { WORKBENCH_ATTENDED_HOST: "terminal" } })).record;
    assert.equal(flag(argv, "resume"), args.includes("--resume") ? ID : undefined);
    assert.equal(child.WORKBENCH_ATTENDED_HOST, "herdr-agent-chat");
  });
}

test("a ! line keeps the host's own WORKBENCH_ATTENDED_HOST while Claude Code gets herdr-agent-chat", async (t) => {
  const { ctx, run } = await session(t, [], { env: { PATH: TEST_PATH, WORKBENCH_ATTENDED_HOST: "terminal" } });
  const [{ env: child }] = run.record();
  assert.equal(child.WORKBENCH_ATTENDED_HOST, "herdr-agent-chat");
  await ask(ctx, { cmd: "bang", command: 'printf "$WORKBENCH_ATTENDED_HOST"' });
  const result = await waitFor(() => kinds(log(ctx), "bang_result")[0]);
  assert.equal(result.stdout, "terminal");
});

function fakeMise(ctx, script, bin = join(ctx.base, "bin")) {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "mise"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, "mise"), 0o755);
  return { PATH: `${bin}:${NODE_DIR}` };
}

test("run takes the folder's mise environment: mise env --json runs in the session folder, and Claude Code gets its CLAUDE_CONFIG_DIR", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "config");
  const call = join(ctx.base, "mise-call");
  const env = { ...fakeMise(ctx, `printf '%s %s' "$PWD" "$*" > '${call}'\nprintf '{"CLAUDE_CONFIG_DIR": "${config}", "FROM_MISE": "yes"}'`), CLAUDE_CONFIG_DIR: "/before" };
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 0);
  assert.equal(readFileSync(call, "utf8"), `${ctx.project} env --json`);
  assert.deepEqual([result.record[0].env.CLAUDE_CONFIG_DIR, result.record[0].env.FROM_MISE], [config, "yes"]);
  assert.equal(state(ctx).config_dir, config, "state.json records the account folder Claude Code ran under");
});

test("without --claude, run takes the claude on the PATH that mise sets", async (t) => {
  const ctx = setup(t);
  const bin = join(ctx.base, "mise-bin");
  const claude = wrapper(join(ctx.base, "mise-tools"));
  fakeMise(ctx, `printf '{"PATH": "${dirname(claude)}"}'`, bin);
  const result = await host(ctx, ["run", "--id", ID], { claude: null, env: { PATH: bin } });
  assert.equal(result.code, 0);
  assert.equal(log(ctx)[0].claude, claude);
  assert.equal(result.record[0].env.PATH, dirname(claude));
});

test("the session-record check reads the sessions folder of the mise CLAUDE_CONFIG_DIR", async (t) => {
  const ctx = setup(t);
  const config = join(ctx.base, "mise-claude");
  claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: ID } }, config);
  const result = await host(ctx, ["run", "--id", ID], { env: fakeMise(ctx, `printf '{"CLAUDE_CONFIG_DIR": "${config}"}'`) });
  assert.equal(result.code, 3);
  assert.deepEqual(result.record, []);
});

test("run finds mise in ~/.local/bin when no PATH folder has it", async (t) => {
  const ctx = setup(t);
  fakeMise(ctx, `printf '{"CLAUDE_CONFIG_DIR": "/from-local-bin"}'`, join(ctx.home, ".local", "bin"));
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  assert.equal(result.record[0].env.CLAUDE_CONFIG_DIR, "/from-local-bin");
});

test("with no mise, run starts with the environment it was given", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { env: { CLAUDE_CONFIG_DIR: "/given" } });
  assert.equal(result.code, 0);
  assert.equal(result.record[0].env.CLAUDE_CONFIG_DIR, "/given");
  assert.equal(state(ctx).config_dir, "/given");
});

test("--config-dir runs Claude Code under that account folder, over the folder's mise CLAUDE_CONFIG_DIR and the one run was given", async (t) => {
  const ctx = setup(t);
  const picked = join(ctx.base, "picked");
  const env = { ...fakeMise(ctx, `printf '{"CLAUDE_CONFIG_DIR": "/from-mise", "FROM_MISE": "yes"}'`), CLAUDE_CONFIG_DIR: "/given" };
  const result = await host(ctx, ["run", "--id", ID, "--config-dir", picked], { env });
  assert.equal(result.code, 0);
  assert.deepEqual([result.record[0].env.CLAUDE_CONFIG_DIR, result.record[0].env.FROM_MISE], [picked, "yes"], "the rest of the folder's environment still applies");
  assert.equal(state(ctx).config_dir, picked);
});

test("the session-record check reads the sessions folder of the --config-dir account", async (t) => {
  const ctx = setup(t);
  const picked = join(ctx.base, "picked");
  claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: ID } }, picked);
  const result = await host(ctx, ["run", "--id", ID, "--config-dir", picked]);
  assert.equal(result.code, 3);
  assert.deepEqual(result.record, []);
});

test("with no CLAUDE_CONFIG_DIR and no mise, state.json records ~/.claude as the account folder", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  assert.equal(result.record[0].env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(state(ctx).config_dir, join(ctx.home, ".claude"));
});

const BROKEN_MISE = {
  "exits with an error": "echo 'mise ERROR untrusted config' >&2\nexit 1",
  "prints JSON and then fails": `printf '{"CLAUDE_CONFIG_DIR": "/mise"}'\nexit 1`,
  "prints no JSON": "echo 'not json'",
  "prints a list": `printf '["/mise"]'`,
  "prints a value that is not a string": `printf '{"CLAUDE_CONFIG_DIR": "/mise", "COUNT": 1}'`,
};

for (const [name, script] of Object.entries(BROKEN_MISE)) {
  test(`when mise ${name}, run starts with the environment it was given`, async (t) => {
    const ctx = setup(t);
    const result = await host(ctx, ["run", "--id", ID], { env: { ...fakeMise(ctx, script), CLAUDE_CONFIG_DIR: "/given" } });
    assert.equal(result.code, 0);
    assert.equal(result.record[0].env.CLAUDE_CONFIG_DIR, "/given");
    assert.equal(result.record[0].env.COUNT, undefined);
  });
}

test("a mise that runs past the mise wait is killed, and run starts with the environment it was given", async (t) => {
  const ctx = setup(t);
  const began = Date.now();
  const result = await host(ctx, ["run", "--id", ID], { env: { ...fakeMise(ctx, "exec /bin/sleep 60"), CLAUDE_CONFIG_DIR: "/given" } });
  assert.equal(result.code, 0);
  assert.equal(result.record[0].env.CLAUDE_CONFIG_DIR, "/given");
  assert.ok(Date.now() - began >= LIMITS.mise && Date.now() - began < LIMITS.mise + 10000);
});

test("partials go to live.json only, and a block gets the seq of its assistant line", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: prefix(ctx, "think", (msg) => msg.type === "assistant"), hold: true });
  const live = await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks[0]?.seq && readJson(join(folder(ctx), "live.json")));
  const out = fixture("think").filter((line) => line.dir === "out").map((line) => line.msg);
  const until = out.findIndex((msg) => msg.type === "assistant");
  const thinking = out.slice(0, until).filter((msg) => msg.event?.delta?.type === "thinking_delta").map((msg) => msg.event.delta.thinking).join("");
  const tokens = out.slice(0, until).filter((msg) => msg.subtype === "thinking_tokens").at(-1).estimated_tokens;
  const line = log(ctx).find((entry) => entry.seq === live.message.blocks[0].seq);
  assert.deepEqual({ ...live, at: 0, rev: 0 }, { protocol: 1, run: 1, rev: 0, at: 0, thinking_tokens: tokens, message: { api_message_id: out[until].message.id, parent_tool_use_id: null, blocks: [{ index: 0, type: "thinking", text: thinking, cut: 0, seq: line.seq }] }, outputs: [] });
  assert.deepEqual(line.msg, out[until]);
  assert.ok(log(ctx).every((entry) => entry.msg?.type !== "stream_event" && entry.msg?.subtype !== "thinking_tokens"));
});

test("a tool_use block in live.json carries the tool's name and id and its input text", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: prefix(ctx, "tool", (msg) => msg.type === "assistant" && msg.message.content[0].type === "tool_use"), hold: true });
  const out = fixture("tool").filter((line) => line.dir === "out").map((line) => line.msg);
  const use = out.find((msg) => msg.type === "assistant" && msg.message.content[0].type === "tool_use").message.content[0];
  const json = out.filter((msg) => msg.event?.delta?.type === "input_json_delta").map((msg) => msg.event.delta.partial_json).join("");
  const live = await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks.find((block) => block.type === "tool_use" && block.seq));
  assert.deepEqual([live.name, live.id, JSON.parse(live.text)], [use.name, use.id, use.input]);
  assert.equal(live.text, json);
});

test("live.json ends with no message after the turn, and no thinking tokens", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID], { wire: join(STREAM, "think.wire.jsonl") });
  const live = readJson(join(folder(ctx), "live.json"));
  assert.deepEqual([live.message, live.thinking_tokens, live.run, live.protocol], [null, null, 1, 1]);
});

test("a live block keeps its newest text within the live text bound and counts the characters it dropped", async (t) => {
  const ctx = setup(t);
  const pieces = Array.from({ length: 20 }, (_, index) => `${index}:${"é".repeat(LIMITS.liveText / 16)}`);
  const full = pieces.join("");
  const messages = [event({ type: "message_start", message: { id: "msg_live" } }), event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }), ...pieces.map((text) => event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })), assistant(full, "msg_live")];
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, messages), hold: true });
  const [block] = await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks.filter((item) => item.seq));
  assert.ok(bytes(block.text) <= LIMITS.liveText && bytes(block.text) > LIMITS.liveText - 4);
  assert.ok(full.endsWith(block.text));
  assert.equal(block.cut, [...full].length - [...block.text].length);
});

test("live.json stays within the live bound by cutting the oldest blocks further", async (t) => {
  const ctx = setup(t);
  const count = Math.ceil(LIMITS.live / LIMITS.liveText) + 2;
  const messages = [event({ type: "message_start", message: { id: "msg_live" } })];
  for (let index = 0; index < count; index++) messages.push(event({ type: "content_block_start", index, content_block: { type: "text", text: "" } }), event({ type: "content_block_delta", index, delta: { type: "text_delta", text: `${index}`.repeat(LIMITS.liveText) } }));
  messages.push(assistant("last", "msg_live"));
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, messages), hold: true });
  await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks.some((item) => item.seq));
  const text = readFileSync(join(folder(ctx), "live.json"), "utf8");
  const { blocks } = JSON.parse(text).message;
  assert.ok(bytes(text) <= LIMITS.live);
  assert.equal(blocks.length, count);
  assert.equal(blocks.at(-1).text.length + blocks.at(-1).cut, LIMITS.liveText);
  assert.ok(blocks[0].cut > blocks.at(-1).cut);
  assert.ok(blocks.every((block) => block.text.length + block.cut === LIMITS.liveText));
});

test("every string over the string bound is cut at a character boundary and its path is listed in cut", async (t) => {
  const ctx = setup(t);
  const text = `a${"é".repeat(LIMITS.string)}`;
  const short = "fits";
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [assistant(text, "msg_cut", [{ type: "text", text: short }, { type: "text", text }])]) });
  const [line] = kinds(log(ctx), "sdk");
  const kept = line.msg.message.content[1].text;
  assert.deepEqual(line.cut, ["msg.message.content.1.text"]);
  assert.ok(bytes(kept) <= LIMITS.string && bytes(kept) > LIMITS.string - 4);
  assert.ok(text.startsWith(kept));
  assert.equal(line.msg.message.content[0].text, short);
});

test("a line still over the line bound keeps only its kind's fields and says dropped", async (t) => {
  const ctx = setup(t);
  const big = "x".repeat(LIMITS.string - 64);
  const blocks = Array.from({ length: Math.ceil(LIMITS.line / LIMITS.string) + 1 }, () => ({ type: "text", text: big }));
  const huge = assistant(null, "msg_huge", blocks);
  const status = { type: "system", subtype: "status", uuid: randomUUID(), session_id: SESSION, parts: blocks };
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [huge, status]) });
  const [first, second] = kinds(log(ctx), "sdk");
  assert.deepEqual({ ...first, at: 0 }, { seq: first.seq, at: 0, kind: "sdk", msg: { type: "assistant", uuid: huge.uuid, parent_tool_use_id: null, message: { id: "msg_huge" } }, dropped: true });
  assert.deepEqual({ ...second, at: 0 }, { seq: second.seq, at: 0, kind: "sdk", msg: { type: "system", subtype: "status", uuid: status.uuid }, dropped: true });
});

test("the log splits into segments named by their first seq, each within the segment bound, and state.json lists them", async (t) => {
  const ctx = setup(t);
  const messages = Array.from({ length: Math.ceil((2.5 * LIMITS.segment) / (LIMITS.string / 2)) }, (_, index) => assistant(`${index}`.padEnd(LIMITS.string / 2, "x")));
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, messages) });
  const names = segments(ctx);
  const files = names.map((name) => readFileSync(join(folder(ctx), "log", name), "utf8"));
  const lines = files.map(parseLines);
  assert.ok(names.length >= 3);
  assert.deepEqual(names, lines.map((part) => `${String(part[0].seq).padStart(12, "0")}.jsonl`));
  assert.ok(files.every((file) => bytes(file) <= LIMITS.segment && file.endsWith("\n")));
  assert.ok(files.slice(0, -1).every((file, index) => bytes(file) + bytes(`${JSON.stringify(lines[index + 1][0])}\n`) > LIMITS.segment));
  assert.deepEqual(lines.flat().map((line) => line.seq), lines.flat().map((_, index) => index + 1));
  assert.deepEqual(state(ctx).segments, lines.map((part, index) => ({ first: part[0].seq, bytes: bytes(files[index]) })));
  assert.equal(state(ctx).first_seq, 1);
});

test("past the run log bound the oldest segments go and first_seq rises", async (t) => {
  const ctx = setup(t);
  const size = LIMITS.string - 256;
  const messages = Array.from({ length: Math.ceil(LIMITS.runLog / size) + 2 * Math.ceil(LIMITS.segment / size) }, (_, index) => assistant(`${index}`.padEnd(size, "x")));
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, messages) });
  const current = state(ctx);
  const names = segments(ctx);
  const sizes = names.map((name) => statSync(join(folder(ctx), "log", name)).size);
  assert.equal(result.code, 0);
  assert.ok(current.first_seq > 1);
  assert.deepEqual(names, current.segments.map((segment) => `${String(segment.first).padStart(12, "0")}.jsonl`));
  assert.deepEqual(sizes, current.segments.map((segment) => segment.bytes));
  assert.ok(sizes.reduce((sum, value) => sum + value, 0) <= LIMITS.runLog);
  assert.ok(sizes.reduce((sum, value) => sum + value, 0) + LIMITS.segment > LIMITS.runLog);
  assert.equal(log(ctx)[0].seq, current.first_seq);
  assert.equal(log(ctx).at(-1).kind, "exit");
});

test("init.json holds the initialize response with each string cut to the init string bound", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID]);
  const init = readJson(join(folder(ctx), "init.json"));
  let cut = 0;
  const compare = (mine, theirs, path) => {
    if (typeof theirs === "string") {
      if (bytes(theirs) <= LIMITS.initString) return assert.equal(mine, theirs, path);
      cut++;
      return assert.ok(theirs.startsWith(mine) && bytes(mine) <= LIMITS.initString, path);
    }
    if (theirs && typeof theirs === "object") {
      assert.deepEqual(Object.keys(mine), Object.keys(theirs), path);
      for (const key of Object.keys(theirs)) compare(mine[key], theirs[key], `${path}.${key}`);
    } else assert.equal(mine, theirs, path);
  };
  compare(init, INIT, "init");
  const long = { ...INIT, commands: [...INIT.commands, { name: "long", description: "é".repeat(LIMITS.initString), argumentHint: "" }] };
  const again = setup(t);
  await host(again, ["run", "--id", ID], { wire: custom(again, [], { init: { dir: "out", msg: { ...INIT_LINE.msg, response: { ...INIT_LINE.msg.response, response: long } } } }) });
  const description = readJson(join(folder(again), "init.json")).commands.at(-1).description;
  assert.ok(bytes(description) <= LIMITS.initString && long.commands.at(-1).description.startsWith(description));
  assert.equal(log(ctx)[1].kind, "initialize");
  assert.deepEqual({ ...log(ctx)[1], at: 0 }, { seq: 2, at: 0, kind: "initialize", claude_code_version: INIT.claude_code_version });
});

function initWith(response) {
  return { dir: "out", msg: { ...INIT_LINE.msg, response: { ...INIT_LINE.msg.response, response: { ...INIT, ...response } } } };
}

test("init.json drops command descriptions and hints first when it passes the init bound", async (t) => {
  const ctx = setup(t);
  const commands = Array.from({ length: Math.ceil((1.5 * LIMITS.init) / LIMITS.initString) }, (_, index) => ({ name: `c${index}`, description: "d".repeat(LIMITS.initString), argumentHint: "<x>" }));
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [], { init: initWith({ commands }) }) });
  const init = readJson(join(folder(ctx), "init.json"));
  assert.equal(init.dropped, true);
  assert.deepEqual(init.commands, commands.map(({ name }) => ({ name })));
  assert.deepEqual(init.agents, INIT.agents);
  assert.deepEqual(init.models, INIT.models);
  assert.ok(bytes(JSON.stringify(init)) <= LIMITS.init);
});

test("init.json then drops agent and model descriptions when it still passes the init bound", async (t) => {
  const ctx = setup(t);
  const agents = Array.from({ length: Math.ceil((1.5 * LIMITS.init) / LIMITS.initString) }, (_, index) => ({ name: `a${index}`, description: "d".repeat(LIMITS.initString) }));
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [], { init: initWith({ agents }) }) });
  const init = readJson(join(folder(ctx), "init.json"));
  assert.equal(init.dropped, true);
  assert.deepEqual(init.agents, agents.map(({ name }) => ({ name })));
  assert.ok(init.models.every((model) => !("description" in model)));
  assert.ok(bytes(JSON.stringify(init)) <= LIMITS.init);
});

test("a Claude Code older than the one the SDK was built for gets a warning notice", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [], { init: initWith({ claude_code_version: "2.0.9" }) }) });
  const [notice] = kinds(log(ctx), "notice");
  assert.deepEqual([notice.level, notice.source], ["warn", "host"]);
  assert.match(notice.text, /2\.0\.9/);
  const same = setup(t);
  await host(same, ["run", "--id", ID]);
  assert.deepEqual(kinds(log(same), "notice"), []);
});

test("Claude Code's stderr becomes warn notices, cut to their bound, at most the per-minute count, then one count of the rest", async (t) => {
  const ctx = setup(t);
  const long = "é".repeat(LIMITS.text);
  const extra = 7;
  const stderr = [long, ...Array.from({ length: LIMITS.notices + extra - 1 }, (_, index) => `line ${index}`)].map((msg) => ({ dir: "stderr", msg }));
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, stderr) });
  const notices = kinds(log(ctx), "notice");
  const fromClaude = notices.filter((notice) => notice.source === "claude-stderr");
  assert.equal(fromClaude.length, LIMITS.notices);
  assert.ok(fromClaude.every((notice) => notice.level === "warn"));
  assert.ok(bytes(fromClaude[0].text) <= LIMITS.text && long.startsWith(fromClaude[0].text));
  assert.deepEqual(fromClaude.slice(1).map((notice) => notice.text), Array.from({ length: LIMITS.notices - 1 }, (_, index) => `line ${index}`));
  const [summary] = notices.filter((notice) => notice.source === "host");
  assert.match(summary.text, new RegExp(`\\b${extra}\\b`));
  assert.equal(notices.length, LIMITS.notices + 1);
});

test("a clean Claude Code exit ends the run with an exit line, state.json ended, and no lock", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID]);
  const exit = log(ctx).at(-1);
  const current = state(ctx);
  assert.equal(result.code, 0);
  assert.deepEqual({ ...exit, at: 0, seq: 0 }, { seq: 0, at: 0, kind: "exit", code: 0, signal: null, reason: "claude-exited", error: null, unsent: [] });
  assert.deepEqual({ ...current.ended, at: 0 }, { at: 0, code: 0, reason: "claude-exited", unsent: [] });
  assert.ok(current.ended.at >= exit.at);
  assert.deepEqual(current.queue.items, []);
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
});

test("a failing Claude Code ends the run as claude-failed with its error", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { wire: wire(ctx, withdrawn(fixture("denyinterrupt"))) });
  const exit = log(ctx).at(-1);
  assert.equal(result.code, 1);
  assert.deepEqual([exit.kind, exit.code, exit.reason, exit.signal], ["exit", 1, "claude-failed", null]);
  assert.ok(typeof exit.error === "string" && exit.error.length > 0 && bytes(exit.error) <= LIMITS.text);
  assert.deepEqual([state(ctx).ended.code, state(ctx).ended.reason], [1, "claude-failed"]);
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
  assert.equal(reports(result.stdout).at(-1), CLEAR);
});

test("a Claude Code ended by a signal names the signal in the exit line", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "signal", msg: "SIGTERM" }]) });
  const exit = log(ctx).at(-1);
  assert.equal(result.code, 1);
  assert.deepEqual([exit.reason, exit.signal], ["claude-failed", "SIGTERM"]);
});

test("a session id already in use ends the run as session-exists with code 6", async (t) => {
  const ctx = setup(t);
  const wirePath = wire(ctx, [{ dir: "stderr", msg: `Error: Session ID ${ID} is already in use.` }, { dir: "exit", msg: { code: 1 } }]);
  const result = await host(ctx, ["run", "--id", ID], { wire: wirePath });
  assert.equal(result.code, 6);
  assert.deepEqual([log(ctx).at(-1).reason, log(ctx).at(-1).code, state(ctx).ended.reason], ["session-exists", 6, "session-exists"]);
});

test("a resume that finds no transcript ends the run as session-not-found with code 6", async (t) => {
  const ctx = setup(t);
  const wirePath = wire(ctx, [{ dir: "stderr", msg: `No conversation found with session ID: ${ID}` }, { dir: "exit", msg: { code: 1 } }]);
  const result = await host(ctx, ["run", "--id", ID, "--resume"], { wire: wirePath });
  assert.equal(result.code, 6);
  assert.equal(log(ctx).at(-1).reason, "session-not-found");
});

test("with no claude program the run writes start and exit claude-not-found, and exits with code 5", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { claude: null, env: { PATH: ctx.empty } });
  const lines = log(ctx);
  assert.equal(result.code, 5);
  assert.deepEqual(lines.map((line) => line.kind), ["start", "exit"]);
  assert.equal(lines[0].claude, null);
  assert.deepEqual([lines[1].code, lines[1].reason], [5, "claude-not-found"]);
  assert.deepEqual([state(ctx).ended.code, state(ctx).ended.reason], [5, "claude-not-found"]);
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
  assert.deepEqual(result.record, []);
  assert.deepEqual(reports(result.stdout), [report("idle"), CLEAR]);
});

test("a --claude path that does not exist counts as no claude program", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { claude: join(ctx.empty, "claude") });
  assert.equal(result.code, 5);
});

function wrapper(folderPath) {
  mkdirSync(folderPath, { recursive: true });
  const path = join(folderPath, "claude");
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(path, 0o755);
  return path;
}

test("without --claude the host takes the first claude on its PATH", async (t) => {
  const ctx = setup(t);
  const first = wrapper(join(ctx.base, "bin1"));
  wrapper(join(ctx.base, "bin2"));
  wrapper(join(ctx.home, ".local", "bin"));
  const result = await host(ctx, ["run", "--id", ID], { claude: null, env: { PATH: [ctx.empty, "relative", first.replace(/\/claude$/, ""), join(ctx.base, "bin2")].join(":") } });
  assert.equal(result.code, 0);
  assert.equal(log(ctx)[0].claude, first);
  assert.ok(result.record.length > 0);
});

test("without --claude and none on PATH the host takes ~/.local/bin/claude", async (t) => {
  const ctx = setup(t);
  const local = wrapper(join(ctx.home, ".local", "bin"));
  writeFileSync(join(ctx.empty, "claude"), "not executable");
  const result = await host(ctx, ["run", "--id", ID], { claude: null, env: { PATH: ctx.empty } });
  assert.equal(result.code, 0);
  assert.equal(log(ctx)[0].claude, local);
});

for (const [label, args] of [
  ["no --id", ["run"]],
  ["an id that is not a UUID", ["run", "--id", "abc"]],
  ["an uppercase UUID", ["run", "--id", ID.toUpperCase()]],
  ["a path in the id", ["run", "--id", `../${ID}`]],
  ["an unknown argument", ["run", "--id", ID, "--bogus"]],
  ["a missing value", ["run", "--id", ID, "--model"]],
  ["an empty value", ["run", "--id", ID, "--model", ""]],
  ["an argument given twice", ["run", "--id", ID, "--id", OTHER]],
  ["--resume given twice", ["run", "--id", ID, "--resume", "--resume"]],
  ["an unknown permission mode", ["run", "--id", ID, "--permission-mode", "yolo"]],
  ["--adopt without --resume", ["run", "--id", ID, "--adopt", "/x/.claude"]],
  ["a relative --adopt", ["run", "--id", ID, "--resume", "--adopt", "x/.claude"]],
  ["a relative --config-dir", ["run", "--id", ID, "--config-dir", "x/.claude"]],
  ["a --config-dir with a control character", ["run", "--id", ID, "--config-dir", "/x/.claude\n"]],
  ["an unknown subcommand", ["walk", "--id", ID]],
  ["no subcommand", []],
]) {
  test(`${label} exits with code 2, prints why, and writes nothing`, async (t) => {
    const ctx = setup(t);
    const result = await host(ctx, args, { claude: null });
    assert.equal(result.code, 2);
    assert.ok(result.stderr.trim().length > 0);
    assert.equal(existsSync(ctx.hosts), false);
  });
}

for (const name of ["constructor", "__proto__"]) {
  test(`the subcommand ${name}, an own key of every object, exits with code 2 as an unknown subcommand`, async (t) => {
    const ctx = setup(t);
    const result = await host(ctx, [name], { claude: null });
    assert.equal(result.code, 2);
    assert.match(result.stderr, new RegExp(`unknown subcommand "${name}"`));
  });
}

test("a broken install with no SDK exits with code 4 and writes nothing", async (t) => {
  const ctx = setup(t, { sdk: false });
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 4);
  assert.match(result.stderr, /broken/);
  assert.equal(existsSync(ctx.hosts), false);
});

test("version prints the protocol, host version and SDK pin from version.json and the node version, and exits 0", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["version"], { claude: null });
  const { protocol, version, sdk } = readJson(join(SOURCE, "version.json"));
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), { protocol, version, sdk, node: process.version });
  assert.deepEqual(Object.keys(JSON.parse(result.stdout)), ["protocol", "version", "sdk", "node"]);
});

for (const [label, place] of [
  ["through a symlink to its version folder", (ctx) => {
    const link = join(ctx.base, "linked-version");
    symlinkSync(dirname(ctx.host), link);
    return { script: join(link, "host.mjs"), cwd: ctx.project };
  }],
  ["by a relative path from its version folder", (ctx) => ({ script: "host.mjs", cwd: dirname(ctx.host) })],
]) {
  test(`version started ${label} still runs the subcommand and exits 0`, (t) => {
    const ctx = setup(t);
    const { script, cwd } = place(ctx);
    assert.notEqual(script, ctx.host);
    const result = spawnSync(process.execPath, [script, "version"], { cwd, env: { PATH: NODE_DIR, HOME: ctx.home }, encoding: "utf8" });
    const { protocol, version, sdk } = readJson(join(SOURCE, "version.json"));
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), { protocol, version, sdk, node: process.version });
  });
}

test("version with no SDK exits 4 with broken and the reason", async (t) => {
  const ctx = setup(t, { sdk: false });
  const result = await host(ctx, ["version"], { claude: null });
  const reply = JSON.parse(result.stdout);
  assert.equal(result.code, 4);
  assert.deepEqual(Object.keys(reply), ["error", "reason"]);
  assert.equal(reply.error, "broken");
  assert.match(reply.reason, /claude-agent-sdk/);
});

for (const [label, change] of [
  ["a missing version.json", (path) => rmSync(path)],
  ["a version.json that does not parse", (path) => writeFileSync(path, "{")],
]) {
  test(`version with ${label} exits 4 with broken and the reason`, async (t) => {
    const ctx = setup(t);
    change(join(dirname(ctx.host), "version.json"));
    const result = await host(ctx, ["version"], { claude: null });
    const reply = JSON.parse(result.stdout);
    assert.equal(result.code, 4);
    assert.deepEqual(Object.keys(reply), ["error", "reason"]);
    assert.equal(reply.error, "broken");
    assert.ok(reply.reason.trim().length > 0);
  });
}

test("version with an argument exits 2 with bad-arguments and says why", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["version", "--id", ID], { claude: null });
  assert.equal(result.code, 2);
  assert.deepEqual(JSON.parse(result.stdout), { error: "bad-arguments" });
  assert.ok(result.stderr.trim().length > 0);
});

test("a running host holds its lock, beats state.json, keeps the protocol's modes, and refuses a second host on its id", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true });
  const first = await waitFor(() => existsSync(join(folder(ctx), "init.json")) && state(ctx));
  const lock = readJson(join(folder(ctx), "lock"));
  assert.equal(lock.pid, run.child.pid);
  assert.equal(first.pid, run.child.pid);
  for (const path of [ctx.hosts, folder(ctx), join(folder(ctx), "log"), join(folder(ctx), "in")]) assert.equal(mode(path), 0o700, path);
  for (const path of ["lock", "state.json", "init.json", join("log", segments(ctx)[0])]) assert.equal(mode(join(folder(ctx), path)), 0o600, path);
  const logBefore = readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8");
  const second = await host(ctx, ["run", "--id", ID]);
  assert.equal(second.code, 3);
  assert.ok(second.stderr.trim().length > 0);
  assert.deepEqual(second.record, []);
  assert.deepEqual(readJson(join(folder(ctx), "lock")), lock);
  assert.equal(readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), logBefore);
  assert.deepEqual([state(ctx).run, state(ctx).pid, state(ctx).ended], [1, run.child.pid, null]);
  const later = await waitFor(() => state(ctx).beat_at > first.beat_at && state(ctx), 3 * LIMITS.beat);
  assert.ok(later.beat_at - first.beat_at <= LIMITS.beat + 1000);
});

test("a second host for the session a running host has is refused, and leaves no folder of its own", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: prefix(ctx, "plain", (msg) => msg.subtype === "init"), hold: true });
  await waitFor(() => state(ctx).session_id === SESSION);
  const second = await host(ctx, ["run", "--id", SESSION]);
  assert.equal(second.code, 3);
  assert.equal(existsSync(folder(ctx, SESSION)), false);
  mkdirSync(folder(ctx, OTHER));
  const old = JSON.stringify({ run: 2, session_id: SESSION, beat_at: 0, ended: { at: Date.now(), code: 0, reason: "claude-exited", unsent: [] } });
  writeFileSync(join(folder(ctx, OTHER), "state.json"), old);
  const resumed = await host(ctx, ["run", "--id", OTHER, "--resume"]);
  assert.equal(resumed.code, 3);
  assert.deepEqual(readdirSync(folder(ctx, OTHER)), ["state.json"]);
  assert.equal(readFileSync(join(folder(ctx, OTHER), "state.json"), "utf8"), old);
});

function plant(ctx, id, { lock, state: doc }) {
  mkdirSync(folder(ctx, id), { recursive: true });
  if (lock) writeFileSync(join(folder(ctx, id), "lock"), JSON.stringify(lock));
  if (doc) writeFileSync(join(folder(ctx, id), "state.json"), JSON.stringify(doc));
}

async function deadPid() {
  const child = spawn(process.execPath, ["-e", ""]);
  await new Promise((resolve) => child.on("close", resolve));
  return child.pid;
}

function claudeRecords(ctx, records, config = join(ctx.base, "claude")) {
  const sessions = join(config, "sessions");
  mkdirSync(sessions, { recursive: true });
  for (const [name, record] of Object.entries(records)) writeFileSync(join(sessions, name), typeof record === "string" ? record : JSON.stringify(record));
  return { CLAUDE_CONFIG_DIR: config };
}

test("a session a live Claude Code process holds is refused with code 3, and leaves no folder", async (t) => {
  const ctx = setup(t);
  const env = claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: ID, kind: "interactive", entrypoint: "sdk-cli" } });
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 3);
  assert.match(result.stderr, new RegExp(`Claude Code process ${process.pid} holds session ${ID}`));
  assert.deepEqual(result.record, []);
  assert.equal(existsSync(folder(ctx)), false);
});

test("a resumed session a live Claude Code process holds is refused, and the old run stays untouched", async (t) => {
  const ctx = setup(t);
  const old = JSON.stringify({ run: 1, session_id: OTHER, beat_at: 0, ended: { at: Date.now(), code: 0, reason: "claude-exited", unsent: [] } });
  plant(ctx, ID, {});
  writeFileSync(join(folder(ctx), "state.json"), old);
  const env = claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: OTHER } });
  const result = await host(ctx, ["run", "--id", ID, "--resume"], { env });
  assert.equal(result.code, 3);
  assert.deepEqual(result.record, []);
  assert.deepEqual(readdirSync(folder(ctx)), ["state.json"]);
  assert.equal(readFileSync(join(folder(ctx), "state.json"), "utf8"), old);
});

test("with CLAUDE_CONFIG_DIR set elsewhere, a live record in the home folder's .claude/sessions still refuses the run with code 3", async (t) => {
  const ctx = setup(t);
  const env = claudeRecords(ctx, {});
  claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: ID } }, join(ctx.home, ".claude"));
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 3);
  assert.match(result.stderr, new RegExp(`Claude Code process ${process.pid} holds session ${ID}`));
  assert.deepEqual(result.record, []);
});

test("a session record whose process is gone, one for another session, and an unreadable record do not refuse the run", async (t) => {
  const ctx = setup(t);
  const dead = await deadPid();
  const env = claudeRecords(ctx, {
    [`${dead}.json`]: { pid: dead, sessionId: ID },
    [`${process.pid}.json`]: { pid: process.pid, sessionId: OTHER },
    "1.json": "{not json",
    [`${process.pid}.key`]: JSON.stringify({ pid: process.pid, sessionId: ID }),
  });
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 0);
  assert.ok(result.record.length > 0);
  assert.equal(state(ctx).ended.reason, "claude-exited");
});

test("the host's own Claude Code writes a record for the session, and the host runs on to the end", async (t) => {
  const ctx = setup(t);
  const env = { ...claudeRecords(ctx, {}), FAKE_CLAUDE_SESSION: ID };
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 0);
  const child = result.record[0].pid;
  assert.deepEqual(readJson(join(ctx.base, "claude", "sessions", `${child}.json`)), { pid: child, sessionId: ID, kind: "interactive", entrypoint: "sdk-cli" });
  assert.equal(state(ctx).ended.reason, "claude-exited");
});

test("with CLAUDE_CONFIG_DIR unset, a live record in the home folder's .claude/sessions refuses the run with code 3", async (t) => {
  const ctx = setup(t);
  claudeRecords(ctx, { [`${process.pid}.json`]: { pid: process.pid, sessionId: ID } }, join(ctx.home, ".claude"));
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 3);
  assert.match(result.stderr, new RegExp(`Claude Code process ${process.pid} holds session ${ID}`));
  assert.deepEqual(result.record, []);
});

test("a matching session record with a string pid or with no pid does not refuse the run", async (t) => {
  const ctx = setup(t);
  const env = claudeRecords(ctx, { "string.json": { pid: String(process.pid), sessionId: ID }, "none.json": { sessionId: ID } });
  const result = await host(ctx, ["run", "--id", ID], { env });
  assert.equal(result.code, 0);
  assert.equal(state(ctx).ended.reason, "claude-exited");
});

test("a Claude Code sessions folder that cannot be read refuses the run with code 3", { skip: process.getuid?.() === 0 && "root reads a folder of mode 0" }, async (t) => {
  const ctx = setup(t);
  const env = claudeRecords(ctx, {});
  const sessions = join(ctx.base, "claude", "sessions");
  chmodSync(sessions, 0o000);
  let result;
  try {
    result = await host(ctx, ["run", "--id", ID], { env });
  } finally {
    chmodSync(sessions, 0o700);
  }
  assert.equal(result.code, 3);
  assert.match(result.stderr, /sessions folder .* cannot be read/);
  assert.deepEqual(result.record, []);
  assert.equal(existsSync(folder(ctx)), false);
});

test("a lock whose process is gone is replaced", async (t) => {
  const ctx = setup(t);
  plant(ctx, ID, { lock: { pid: await deadPid(), at: 0 }, state: { run: 1, beat_at: Date.now(), ended: null } });
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  assert.equal(state(ctx).run, 2);
});

test("a lock whose process runs with a fresh beat is held, and the folder stays untouched", async (t) => {
  const ctx = setup(t);
  plant(ctx, ID, { lock: { pid: process.pid, at: 0 }, state: { run: 1, beat_at: Date.now(), ended: null } });
  const before = readdirSync(folder(ctx)).map((name) => readFileSync(join(folder(ctx), name), "utf8"));
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 3);
  assert.deepEqual(readdirSync(folder(ctx)).map((name) => readFileSync(join(folder(ctx), name), "utf8")), before);
});

test("a lock whose process runs with a stale beat is freed after the recheck", async (t) => {
  const ctx = setup(t);
  plant(ctx, ID, { lock: { pid: process.pid, at: 0 }, state: { run: 1, beat_at: Date.now() - LIMITS.stale - 1000, ended: null } });
  const began = Date.now();
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  assert.ok(Date.now() - began >= 2 * LIMITS.beat);
});

test("a stale beat that comes back during the recheck keeps the lock held", async (t) => {
  const ctx = setup(t);
  const doc = { run: 1, beat_at: Date.now() - LIMITS.stale - 1000, ended: null };
  plant(ctx, ID, { lock: { pid: process.pid, at: 0 }, state: doc });
  const run = start(ctx, ["run", "--id", ID]);
  await sleep(LIMITS.beat);
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ ...doc, beat_at: Date.now() }));
  const result = await run.done;
  assert.equal(result.code, 3);
});

test("a lock younger than stale is held while its host has written no beat yet, so a second host on the id is refused at once", async (t) => {
  const ctx = setup(t);
  plant(ctx, OTHER, { lock: { pid: process.pid, at: 0 }, state: { session_id: ID, beat_at: Date.now() - LIMITS.stale - 1000, ended: null } });
  const first = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true });
  await waitFor(() => existsSync(join(folder(ctx), "lock")));
  assert.equal(existsSync(join(folder(ctx), "state.json")), false);
  const began = Date.now();
  const second = await host(ctx, ["run", "--id", ID]);
  assert.equal(second.code, 3);
  assert.ok(Date.now() - began < 2 * LIMITS.beat);
  assert.equal(readJson(join(folder(ctx), "lock")).pid, first.child.pid);
});

test("a lock never shows without its content, and a stale lock is taken over by one starter only, the only one to start", async (t) => {
  const ctx = setup(t);
  plant(ctx, ID, { lock: { pid: await deadPid(), at: 0 }, state: { run: 1, beat_at: 0, ended: null } });
  const runs = Array.from({ length: 4 }, () => start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true }));
  const seen = [];
  const watch = setInterval(() => {
    try {
      seen.push(readFileSync(join(folder(ctx), "lock"), "utf8"));
    } catch {}
  }, 1);
  const done = runs.map(() => null);
  runs.forEach((run, index) => run.done.then((result) => (done[index] = result)));
  await waitFor(() => done.filter(Boolean).length === runs.length - 1, 4 * LIMITS.beat);
  await sleep(LIMITS.beat);
  clearInterval(watch);
  assert.deepEqual(done.filter(Boolean).map((result) => result.code), Array(runs.length - 1).fill(3));
  assert.ok(seen.length > 0 && seen.every((text) => Number.isInteger(JSON.parse(text).pid)));
  const winner = runs.find((_, index) => done[index] === null);
  assert.equal(readJson(join(folder(ctx), "lock")).pid, winner.child.pid);
  await waitFor(() => kinds(log(ctx), "initialize").length === 1);
  command(ctx, { cmd: "stop" });
  assert.equal((await winner.done).code, 0);
  assert.deepEqual(readdirSync(folder(ctx)).filter((name) => name.startsWith(".")), []);
  assert.equal(kinds(log(ctx), "start").length, 1);
  assert.equal(runs.filter((run) => run.record().length > 0).length, 1);
});

test("a host whose lock no longer names it stops at the next beat and writes nothing more", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true });
  await waitFor(() => kinds(log(ctx), "initialize").length && state(ctx));
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  const before = { log: readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), init: readFileSync(join(folder(ctx), "init.json"), "utf8") };
  const result = await Promise.race([run.done, sleep(3 * LIMITS.beat).then(() => null)]);
  assert.ok(result, "the host did not stop");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /lock/);
  assert.match(result.stdout, /exit lock-lost/);
  assert.deepEqual(reports(result.stdout), [report("idle"), CLEAR]);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
  assert.equal(readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), before.log);
  assert.equal(state(ctx).ended, null);
  await sleep(LIMITS.beat);
  assert.equal(readFileSync(join(folder(ctx), "init.json"), "utf8"), before.init);
  assert.ok(Date.now() - state(ctx).beat_at >= LIMITS.beat);
});

test("a host whose lock is taken while it waits on a sibling refuses with code 3 and leaves the folder as it was", async (t) => {
  const ctx = setup(t);
  plant(ctx, OTHER, { lock: { pid: process.pid, at: 0 }, state: { session_id: ID, beat_at: Date.now() - LIMITS.stale - 1000, ended: null } });
  mkdirSync(join(folder(ctx), "log"), { recursive: true });
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ run: 7, session_id: ID, beat_at: 0, ended: null }));
  writeFileSync(join(folder(ctx), "log", "000000000001.jsonl"), '{"seq":1,"kind":"old"}\n');
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []) });
  await waitFor(() => readJson(join(folder(ctx), "lock")).pid === run.child.pid);
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  const result = await run.done;
  assert.equal(result.code, 3);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
  assert.equal(state(ctx).run, 7);
  assert.equal(readFileSync(join(folder(ctx), "log", "000000000001.jsonl"), "utf8"), '{"seq":1,"kind":"old"}\n');
  assert.deepEqual(run.record(), []);
  assert.deepEqual(reports(result.stdout), []);
});

test("a host refused for its session after its lock was taken leaves the new owner's lock and folder alone", async (t) => {
  const ctx = setup(t);
  const sibling = { session_id: ID, beat_at: Date.now() - LIMITS.stale - 1000, ended: null };
  plant(ctx, OTHER, { lock: { pid: process.pid, at: 0 }, state: sibling });
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []) });
  await waitFor(() => readJson(join(folder(ctx), "lock")).pid === run.child.pid);
  writeFileSync(join(folder(ctx, OTHER), "state.json"), JSON.stringify({ ...sibling, beat_at: Date.now() }));
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  const result = await run.done;
  assert.equal(result.code, 3);
  assert.match(result.stderr, /session/);
  assert.doesNotMatch(result.stderr, /ENOTEMPTY|Error/);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
});

test("a host whose lock is taken just before Claude Code exits takes the lock-lost path and writes no exit", async (t) => {
  const ctx = setup(t);
  const go = join(ctx.base, "go");
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "await", msg: go }]) });
  await waitFor(() => kinds(log(ctx), "initialize").length);
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  writeFileSync(go, "");
  const result = await run.done;
  assert.equal(result.code, 1);
  assert.match(result.stdout, /exit lock-lost/);
  assert.equal(reports(result.stdout).at(-1), CLEAR);
  assert.deepEqual(kinds(log(ctx), "exit"), []);
  assert.equal(state(ctx).ended, null);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
});

async function signalled(ctx, options) {
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, []), hold: true, ...options });
  await waitFor(() => kinds(log(ctx), "initialize").length && run.record().length);
  return { run, claude: run.record()[0].pid };
}

for (const name of ["SIGTERM", "SIGHUP", "SIGINT"]) {
  test(`${name} ends Claude Code and the run with an exit line naming the signal, state.json ended, and no lock`, async (t) => {
    const ctx = setup(t);
    const { run, claude } = await signalled(ctx);
    assert.ok(alive(claude));
    run.child.kill(name);
    const result = await run.done;
    const exit = log(ctx).at(-1);
    assert.equal(alive(claude), false);
    assert.equal(result.code, 0);
    assert.deepEqual({ ...exit, at: 0, seq: 0 }, { seq: 0, at: 0, kind: "exit", code: 0, signal: name, reason: "signal", error: null, unsent: [] });
    assert.deepEqual({ ...state(ctx).ended, at: 0 }, { at: 0, code: 0, reason: "signal", unsent: [] });
    assert.equal(existsSync(join(folder(ctx), "lock")), false);
    assert.deepEqual(reports(result.stdout), [report("idle"), CLEAR]);
  });
}

test("a signal after the lock names another host takes the lock-lost path, ends Claude Code, and writes nothing more", async (t) => {
  const ctx = setup(t);
  const { run, claude } = await signalled(ctx);
  const beat = state(ctx).beat_at;
  await waitFor(() => state(ctx).beat_at > beat);
  const before = { log: readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), state: readFileSync(join(folder(ctx), "state.json"), "utf8") };
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  run.child.kill("SIGTERM");
  const result = await run.done;
  assert.equal(alive(claude), false);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /exit lock-lost/);
  assert.deepEqual(reports(result.stdout), [report("idle"), CLEAR]);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
  assert.equal(readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), before.log);
  assert.equal(readFileSync(join(folder(ctx), "state.json"), "utf8"), before.state);
  assert.deepEqual(kinds(log(ctx), "exit"), []);
});

test("a lock lost before Claude Code answers initialize writes no init.json, no initialize line and no notice", async (t) => {
  const ctx = setup(t);
  const init = { ...initWith({ claude_code_version: "2.0.9" }), late: true };
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [], { init }) });
  await waitFor(() => run.record().some((entry) => entry.in?.request?.subtype === "initialize"));
  const taken = JSON.stringify({ pid: process.pid, at: Date.now() });
  writeFileSync(join(folder(ctx), "lock"), taken);
  const result = await Promise.race([run.done, sleep(3 * LIMITS.beat).then(() => null)]);
  assert.ok(result, "the host did not stop");
  assert.equal(result.code, 1);
  assert.match(result.stdout, /exit lock-lost/);
  assert.equal(existsSync(join(folder(ctx), "init.json")), false);
  assert.deepEqual(log(ctx).map((line) => line.kind), ["start"]);
  assert.equal(state(ctx).ended, null);
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
});

test("a Claude Code that does not end after a signal is killed, and the run still ends with its exit line", async (t) => {
  const ctx = setup(t);
  const { run, claude } = await signalled(ctx, { env: { FAKE_CLAUDE_STUBBORN: "1" } });
  run.child.kill("SIGTERM");
  const result = await Promise.race([run.done, sleep(15000).then(() => null)]);
  assert.ok(result, "the host did not stop");
  assert.equal(alive(claude), false);
  assert.equal(result.code, 0);
  assert.deepEqual([log(ctx).at(-1).kind, log(ctx).at(-1).code, log(ctx).at(-1).reason, log(ctx).at(-1).signal], ["exit", 0, "signal", "SIGTERM"]);
  assert.equal(state(ctx).ended.reason, "signal");
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
});

test("a second signal while the host ends kills Claude Code at once and ends the run", async (t) => {
  const ctx = setup(t);
  const { run, claude } = await signalled(ctx, { env: { FAKE_CLAUDE_STUBBORN: "1" } });
  run.child.kill("SIGTERM");
  await sleep(200);
  assert.ok(alive(claude));
  run.child.kill("SIGINT");
  const result = await Promise.race([run.done, sleep(LIMITS.beat).then(() => null)]);
  assert.ok(result, "the host did not stop at the second signal");
  assert.equal(alive(claude), false);
  assert.equal(result.code, 0);
  assert.deepEqual([log(ctx).at(-1).kind, log(ctx).at(-1).code, log(ctx).at(-1).reason, log(ctx).at(-1).signal], ["exit", 0, "signal", "SIGTERM"]);
  assert.equal(state(ctx).ended.reason, "signal");
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
});

test("an error in the host itself mid-turn ends the run as host-error", async (t) => {
  const ctx = setup(t);
  const go = join(ctx.base, "go");
  const blocks = Array.from({ length: 3 }, () => ({ type: "text", text: "x".repeat(LIMITS.string - KIB) }));
  const messages = [{ dir: "await", msg: go }, ...Array.from({ length: 4 }, () => assistant(null, "msg_big", blocks))];
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, messages) });
  await waitFor(() => kinds(log(ctx), "initialize").length);
  for (let seq = 3; seq < 100; seq++) mkdirSync(join(folder(ctx), "log", `${String(seq).padStart(12, "0")}.jsonl`), { recursive: true });
  writeFileSync(go, "");
  const result = await run.done;
  for (const name of segments(ctx)) if (statSync(join(folder(ctx), "log", name)).isDirectory()) rmSync(join(folder(ctx), "log", name), { recursive: true });
  const exit = log(ctx).at(-1);
  assert.equal(result.code, 1);
  assert.deepEqual([exit.kind, exit.code, exit.reason], ["exit", 1, "host-error"]);
  assert.match(exit.error, /EISDIR/);
  assert.deepEqual(log(ctx).map((line) => line.seq), log(ctx).map((_, index) => index + 1));
  assert.ok(exit.error.length > 0 && bytes(exit.error) <= LIMITS.text);
  assert.deepEqual([state(ctx).ended.code, state(ctx).ended.reason], [1, "host-error"]);
  assert.equal(existsSync(join(folder(ctx), "lock")), false);
  assert.equal(reports(result.stdout).at(-1), CLEAR);
});

test("live.json is written at most once per live rate, and the newest text lands", async (t) => {
  const ctx = setup(t);
  const count = 400;
  const pieces = Array.from({ length: count }, (_, index) => `${index} `);
  const messages = [event({ type: "message_start", message: { id: "msg_live" } }), event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }), ...pieces.map((text) => event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }))];
  const began = Date.now();
  start(ctx, ["run", "--id", ID], { wire: custom(ctx, messages), hold: true });
  const live = await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks[0]?.text === pieces.join("") && readJson(join(folder(ctx), "live.json")));
  assert.ok(live.rev <= Math.ceil((Date.now() - began) / LIMITS.liveRate) + 1);
  assert.ok(live.rev < count / 4);
});

test("Claude Code's stderr with no line end keeps only its newest part", async (t) => {
  const ctx = setup(t);
  const text = `${"A".repeat(20 * KIB)}${"B".repeat(8 * KIB)}`;
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ dir: "stderr", msg: text, raw: true }]) });
  const [notice] = kinds(log(ctx), "notice");
  assert.equal(notice.source, "claude-stderr");
  assert.equal(notice.text, "B".repeat(LIMITS.text));
});

test("a start prunes ended and lost hosts past retention and keeps the rest, a running one included", async (t) => {
  const ctx = setup(t);
  const old = Date.now() - LIMITS.retention - 60000;
  const recent = Date.now() - LIMITS.retention + 60000;
  const ids = Array.from({ length: 6 }, () => randomUUID());
  plant(ctx, ids[0], { state: { beat_at: old, ended: { at: old, code: 0, reason: "claude-exited", unsent: [] } } });
  plant(ctx, ids[1], { state: { beat_at: old, ended: { at: recent, code: 0, reason: "claude-exited", unsent: [] } } });
  plant(ctx, ids[2], { state: { beat_at: old, ended: null } });
  plant(ctx, ids[3], { state: { beat_at: recent, ended: null } });
  plant(ctx, ids[4], {});
  plant(ctx, ids[5], { lock: { pid: process.pid, at: old }, state: { beat_at: Date.now(), ended: { at: old, code: 0, reason: "claude-exited", unsent: [] } } });
  plant(ctx, "notes", { state: { beat_at: old, ended: null } });
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0);
  assert.deepEqual(readdirSync(ctx.hosts).sort(), [ids[1], ids[3], ids[4], ids[5], "notes", ID].sort());
});

test("a resume after a stopped run deletes a stop that came after the old host ended, unread, so the new run keeps running", async (t) => {
  const ctx = setup(t);
  mkdirSync(join(folder(ctx), "in"), { recursive: true });
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ protocol: 1, version: "1.0.0", run: 2, pid: 2147483646, session_id: ID, beat_at: 0, queue: { paused: true, items: [] }, ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [{ qid: OTHER, text: "A made-up message.", paths: [] }] } }));
  command(ctx, { cmd: "stop" });
  const run = start(ctx, ["run", "--id", ID, "--resume"], { wire: custom(ctx, []), hold: true });
  await waitFor(() => kinds(log(ctx), "initialize").length === 1);
  assert.equal((await ask(ctx, { cmd: "unqueue", qid: randomUUID() })).error, "unknown-qid");
  assert.equal(state(ctx).run, 3);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), []);
  assert.equal(state(ctx).ended, null);
  assert.deepEqual(kinds(log(ctx), "exit"), []);
  assert.equal(run.child.exitCode, null);
});

test("a new run raises run, deletes the old run's log, live.json, init.json and inbox files, and resets the modes", async (t) => {
  const ctx = setup(t);
  const dir = folder(ctx);
  mkdirSync(join(dir, "log"), { recursive: true, mode: 0o755 });
  mkdirSync(join(dir, "in"), { mode: 0o755 });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ run: 4, session_id: ID, beat_at: 0, ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } }));
  writeFileSync(join(dir, "log", "000000000001.jsonl"), '{"seq":1,"kind":"old"}\n');
  writeFileSync(join(dir, "log", "000000000900.jsonl"), '{"seq":900,"kind":"old"}\n');
  writeFileSync(join(dir, "live.json"), '{"old":true}');
  writeFileSync(join(dir, "init.json"), '{"old":true}');
  writeFileSync(join(dir, "in", "0000000000001-a.json"), "{}");
  writeFileSync(join(dir, "in", ".hidden"), "{}");
  for (const path of [ctx.hosts, dir]) chmodSync(path, 0o755);
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, []) });
  assert.equal(state(ctx).run, 5);
  assert.equal(log(ctx)[0].run, 5);
  assert.ok(log(ctx).every((line) => line.kind !== "old"));
  assert.deepEqual(segments(ctx), ["000000000001.jsonl"]);
  assert.deepEqual(readdirSync(join(dir, "in")), []);
  assert.equal(existsSync(join(dir, "live.json")), false);
  assert.ok("commands" in readJson(join(dir, "init.json")));
  for (const path of [ctx.hosts, dir, join(dir, "log"), join(dir, "in")]) assert.equal(mode(path), 0o700, path);
});

test("state.json follows system/init, status and session state, and lists the running tasks", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: prefix(ctx, "subagent", (msg) => msg.subtype === "task_progress"), hold: true });
  const out = fixture("subagent").filter((line) => line.dir === "out").map((line) => line.msg);
  const init = out.find((msg) => msg.subtype === "init");
  const started = out.find((msg) => msg.subtype === "task_started");
  const progress = out.find((msg) => msg.subtype === "task_progress");
  const current = await waitFor(() => state(ctx).tasks.length && state(ctx));
  assert.deepEqual([current.session_id, current.model, current.permission_mode], [init.session_id, init.model, init.permissionMode]);
  const [task] = current.tasks;
  assert.deepEqual({ ...task, started_at: 0 }, { task_id: started.task_id, tool_use_id: started.tool_use_id, description: started.description, subagent_type: started.subagent_type, task_type: started.task_type, spawn_depth: 1, started_at: 0, step: progress.description, last_tool_name: progress.last_tool_name, usage: progress.usage });
  assert.ok(task.started_at >= current.started_at);
});

test("state.json keeps a task's own description across task_progress, and holds the latest step on its own, each within its bound", async (t) => {
  const ctx = setup(t);
  const task = (subtype, extra) => ({ type: "system", subtype, task_id: "a1", uuid: randomUUID(), session_id: SESSION, ...extra });
  const long = "é".repeat(LIMITS.taskDescription);
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [
    task("task_started", { tool_use_id: "toolu_a1", description: "Fix the parser", subagent_type: "general-purpose", task_type: "local_agent" }),
    task("task_progress", { description: "Reading the parser", last_tool_name: "Read", usage: { total_tokens: 10 } }),
    task("task_progress", { description: long, last_tool_name: "Bash", usage: { total_tokens: 20 } }),
  ]) });
  const [kept] = state(ctx).tasks;
  assert.deepEqual([kept.description, kept.last_tool_name, kept.usage], ["Fix the parser", "Bash", { total_tokens: 20 }]);
  assert.ok(bytes(kept.step) <= LIMITS.taskDescription && long.startsWith(kept.step) && kept.step.length > 0);
});

test("state.json keeps a task's spawn_depth from its task_started across task_progress", async (t) => {
  const ctx = setup(t);
  const task = (subtype, extra) => ({ type: "system", subtype, task_id: "a1", uuid: randomUUID(), session_id: SESSION, ...extra });
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [
    task("task_started", { tool_use_id: "toolu_a1", description: "Fix the parser", subagent_type: "general-purpose", task_type: "local_agent", spawn_depth: 2 }),
    task("task_progress", { description: "Reading the parser", last_tool_name: "Read", usage: { total_tokens: 10 }, spawn_depth: 5 }),
    task("task_progress", { description: "Running the tests", last_tool_name: "Bash", usage: { total_tokens: 20 } }),
  ]) });
  const [kept] = state(ctx).tasks;
  assert.deepEqual([kept.step, kept.spawn_depth], ["Running the tests", 2]);
});

test("state.json stores spawn_depth as null for a task_started without a positive whole spawn_depth", async (t) => {
  const ctx = setup(t);
  const depths = [undefined, null, 0, -1, 1.5, "2", true, [1], { depth: 1 }, 1e20];
  const started = depths.map((spawn_depth, index) => ({ type: "system", subtype: "task_started", task_id: `task${index}`, tool_use_id: `toolu_${index}`, description: "Run", task_type: "local_agent", spawn_depth, uuid: randomUUID(), session_id: SESSION }));
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, started) });
  const { tasks } = state(ctx);
  assert.deepEqual(tasks.map((task) => [task.task_id, task.spawn_depth]), started.map((task) => [task.task_id, null]));
  assert.equal(result.code, 0);
  assert.deepEqual(kinds(log(ctx), "notice"), []);
});

test("state.json takes the permission mode of a status line and the state of a session state line", async (t) => {
  const ctx = setup(t);
  const status = { type: "system", subtype: "status", status: null, permissionMode: "acceptEdits", uuid: randomUUID(), session_id: SESSION };
  const changed = { type: "system", subtype: "session_state_changed", state: "requires_action", uuid: randomUUID(), session_id: SESSION };
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [status, changed]) });
  assert.deepEqual([state(ctx).permission_mode, state(ctx).session_state], ["acceptEdits", "requires_action"]);
});

test("state.json cuts each string to the string bound", async (t) => {
  const ctx = setup(t);
  const model = "m".repeat(2 * LIMITS.string);
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [{ type: "system", subtype: "init", model, permissionMode: "default", session_id: SESSION, uuid: randomUUID() }]) });
  assert.equal(state(ctx).model, model.slice(0, LIMITS.string));
});

test("state.json keeps the newest tasks within the tasks bound, each description within its bound", async (t) => {
  const ctx = setup(t);
  const extra = 3;
  const started = Array.from({ length: LIMITS.tasks + extra }, (_, index) => ({ type: "system", subtype: "task_started", task_id: `task${index}`, tool_use_id: `toolu_${index}`, description: "é".repeat(LIMITS.taskDescription), task_type: "local_bash", uuid: randomUUID(), session_id: SESSION }));
  const ended = [{ type: "system", subtype: "task_notification", task_id: `task${extra}`, status: "completed", uuid: randomUUID(), session_id: SESSION }, { type: "system", subtype: "task_updated", task_id: `task${extra + 1}`, patch: { status: "failed" }, uuid: randomUUID(), session_id: SESSION }, { type: "system", subtype: "task_updated", task_id: `task${extra + 2}`, patch: { status: "running" }, uuid: randomUUID(), session_id: SESSION }];
  await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [...started, ...ended]) });
  const { tasks } = state(ctx);
  assert.deepEqual(tasks.map((task) => task.task_id), started.slice(extra + 2).map((task) => task.task_id));
  assert.ok(tasks.every((task) => bytes(task.description) <= LIMITS.taskDescription && started[0].description.startsWith(task.description)));
  assert.ok(bytes(readFileSync(join(folder(ctx), "state.json"), "utf8")) <= LIMITS.state);
});

test("the host prints one readable line per log line on its terminal", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID]);
  const printed = readable(result.stdout);
  const lines = log(ctx);
  assert.equal(printed.length, lines.length);
  printed.forEach((text, index) => assert.match(text, new RegExp(`^\\d\\d:\\d\\d:\\d\\d ${lines[index].kind}\\b`)));
});

let stamp = Date.now();
const turn = () => ({ type: "system", subtype: "init", session_id: SESSION, model: "claude-opus-5-5", permissionMode: "default", uuid: randomUUID() });
const turnState = (value) => ({ type: "system", subtype: "session_state_changed", state: value, uuid: randomUUID(), session_id: SESSION });
const ended = () => ({ type: "result", subtype: "success", is_error: false, session_id: SESSION, uuid: randomUUID() });
const out = (msg) => ({ dir: "out", msg });

const blockedBy = (request) => (request.tool_name === "AskUserQuestion" ? report("blocked", { kind: "question", msg: request.input.questions[0].question }) : report("blocked", { kind: "permission", msg: `${request.display_name}: ${request.input.command}` }));

const STATE_REPORTS = { idle: report("idle"), running: report("working"), requires_action: report("blocked") };

function recordedReports(name) {
  const expected = [report("idle")];
  let current = "idle";
  for (const line of fixture(name)) {
    if (line.dir === "out" && line.msg.subtype === "session_state_changed") current = line.msg.state;
    const next = line.dir !== "out" ? [] : line.msg.subtype === "session_state_changed" ? [STATE_REPORTS[current]] : isRequest(line) && current === "requires_action" ? [blockedBy(line.msg.request), STATE_REPORTS[current]] : [];
    for (const item of next) if (item !== expected.at(-1)) expected.push(item);
  }
  return [...expected, CLEAR];
}

for (const name of ["plain", "tool", "ask", "bash", "subagent"]) {
  test(`the host reports the recorded ${name} session to Herdr with OSC 7501 at each change of state, once each, and clears it at the end`, async (t) => {
    const ctx = setup(t);
    const result = await host(ctx, ["run", "--id", ID], { wire: wire(ctx, withdrawn(fixture(name))) });
    assert.equal(result.code, 0);
    assert.deepEqual(reports(result.stdout), recordedReports(name));
    const printed = readable(result.stdout);
    const lines = log(ctx);
    assert.equal(printed.length, lines.length);
    printed.forEach((text, index) => assert.match(text, new RegExp(`^\\d\\d:\\d\\d:\\d\\d ${lines[index].kind}\\b`)));
  });
}

test("a session state Herdr has no state for writes no report, and requires_action with no open request reports blocked with no kind", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [turnState("running"), turn(), turnState("requires_action"), turnState("compacting"), turnState("toString"), ended(), turnState("idle")]) });
  assert.deepEqual(reports(result.stdout), [report("idle"), report("working"), report("blocked"), report("idle"), CLEAR]);
});

const expectUser = { dir: "expect", msg: { type: "user" } };
const gate = (ctx, name) => join(ctx.base, `gate-${name}`);
const awaitGate = (ctx, name) => ({ dir: "await", msg: gate(ctx, name) });
const openGate = (ctx, name) => writeFileSync(gate(ctx, name), "");
const strip = (line) => ({ ...line, seq: 0, at: 0 });

function command(ctx, body, { id = randomUUID(), name, text } = {}) {
  stamp = Math.max(stamp + 1, Date.now());
  writeFileSync(join(folder(ctx), "in", name ?? `${String(stamp).padStart(13, "0")}-${id}.json`), text ?? JSON.stringify({ protocol: 1, id, from: "test-copy", at: stamp, ...body }));
  return id;
}
const acked = (ctx, id) => waitFor(() => log(ctx).find((line) => line.kind === "ack" && line.cmd_id === id));
const ask = (ctx, body, options) => acked(ctx, command(ctx, body, options));
const okAck = (id, cmd, result) => ({ seq: 0, at: 0, kind: "ack", cmd_id: id, cmd, from: "test-copy", ok: true, result });
const errorAck = (id, cmd, error, message = null, paths = null) => ({ seq: 0, at: 0, kind: "ack", cmd_id: id, cmd, from: "test-copy", ok: false, error, message, paths });
const userSent = (run) => run.record().filter((entry) => entry.in?.type === "user").map((entry) => entry.in);
const controlsSent = (run, subtype) => run.record().filter((entry) => entry.in?.type === "control_request" && entry.in.request?.subtype === subtype).map((entry) => entry.in.request);
const decisions = (run) => run.record().filter((entry) => entry.in?.type === "control_response").map((entry) => entry.in.response);
const decided = (run, count) => waitFor(() => decisions(run).length === count && decisions(run));
const lastQueue = (ctx) => kinds(log(ctx), "queue").at(-1);
const written = (ctx, reply) => waitFor(() => state(ctx).beat_at >= reply.at && state(ctx));

async function session(t, script, { limits, ...options } = {}) {
  const ctx = setup(t, { limits });
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, typeof script === "function" ? script(ctx) : script), hold: true, ...options });
  await waitFor(() => kinds(log(ctx), "initialize").length === 1);
  return { ctx, run };
}

const busy = (ctx) => [expectUser, out(turn()), { dir: "replay" }, awaitGate(ctx, "busy")];

test("a user message at idle goes out at once with its paths, its own uuid and an empty session id, and its replay marks it taken", async (t) => {
  const { ctx, run } = await session(t, [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }]);
  const spaced = join(ctx.project, 'my "notes" file.txt');
  writeFileSync(spaced, "");
  const plain = join(ctx.project, "plain.txt");
  writeFileSync(plain, "");
  const id = command(ctx, { cmd: "user", text: "Read these.  ", paths: [plain, spaced], now: false });
  assert.deepEqual(strip(await acked(ctx, id)), okAck(id, "user", { state: "sent" }));
  const taken = await waitFor(() => kinds(log(ctx), "taken")[0]);
  const [message] = userSent(run);
  const sentLine = kinds(log(ctx), "sent")[0];
  assert.deepEqual(message, { type: "user", message: { role: "user", content: `Read these. ${plain} "${ctx.project}/my \\"notes\\" file.txt"` }, parent_tool_use_id: null, session_id: "", uuid: message.uuid });
  assert.deepEqual(strip(sentLine), { seq: 0, at: 0, kind: "sent", qids: [id], uuid: message.uuid, now: false, context: 0 });
  assert.deepEqual(strip(taken), { seq: 0, at: 0, kind: "taken", qids: [id], uuid: message.uuid, replay_uuid: message.uuid });
  assert.ok(sentLine.seq < kinds(log(ctx), "ack")[0].seq);
  assert.equal(existsSync(join(folder(ctx), "in", `${String(stamp).padStart(13, "0")}-${id}.json`)), false);
  assert.equal(state(ctx).session_state, "running");
});

test("a replay with another uuid is matched to its message by text, in send order", async (t) => {
  const { ctx, run } = await session(t, [expectUser, expectUser, { dir: "replay", nth: 1, uuid: "replayed-elsewhere" }]);
  const first = await ask(ctx, { cmd: "user", text: "Match me by text.", paths: [], now: false });
  const second = await ask(ctx, { cmd: "user", text: "Match me by text.", paths: [], now: true });
  assert.deepEqual([first.result, second.result], [{ state: "sent" }, { state: "sent" }]);
  const taken = await waitFor(() => kinds(log(ctx), "taken")[0]);
  assert.deepEqual(strip(taken), { seq: 0, at: 0, kind: "taken", qids: [first.cmd_id], uuid: userSent(run)[0].uuid, replay_uuid: "replayed-elsewhere" });
  await sleep(200);
  assert.equal(kinds(log(ctx), "taken").length, 1);
});

test("the inbox applies files in name order, deletes each after its ack, and skips dot files and other extensions", async (t) => {
  const { ctx } = await session(t, [expectUser, out(turn()), { dir: "replay" }, expectUser]);
  const inbox = join(folder(ctx), "in");
  writeFileSync(join(inbox, ".hidden.json"), "{}");
  writeFileSync(join(inbox, "notes.txt"), "{}");
  const gateId = randomUUID();
  const gateName = `0000000000000-${gateId}.json`;
  const whole = JSON.stringify({ protocol: 1, id: gateId, cmd: "set_max_thinking_tokens", from: "test-copy", tokens: 1 });
  command(ctx, {}, { name: gateName, text: whole.slice(0, 10) });
  await sleep(300);
  const late = randomUUID();
  const early = randomUUID();
  command(ctx, { cmd: "user", text: "second", paths: [], now: false }, { id: late, name: `0000000000002-${late}.json` });
  command(ctx, { cmd: "user", text: "first", paths: [], now: false }, { id: early, name: `0000000000001-${early}.json` });
  await sleep(300);
  assert.deepEqual(kinds(log(ctx), "ack"), []);
  command(ctx, {}, { name: gateName, text: whole });
  await acked(ctx, late);
  assert.deepEqual(kinds(log(ctx), "ack").map((line) => line.cmd_id), [gateId, early, late]);
  assert.deepEqual(kinds(log(ctx), "ack").slice(1).map((line) => line.result.state), ["sent", "queued"]);
  assert.deepEqual(readdirSync(inbox).sort(), [".hidden.json", "notes.txt"]);
});

test("user messages written to the inbox while Claude Code starts, before it answers initialize, are applied once each and in order once it does", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: custom(ctx, [expectUser], { init: { ...INIT_LINE, gate: gate(ctx, "init") } }), hold: true });
  await waitFor(() => run.record().some((entry) => entry.in?.request?.subtype === "initialize"));
  const first = command(ctx, { cmd: "user", text: "first", paths: [], now: false });
  const second = command(ctx, { cmd: "user", text: "second", paths: [], now: false });
  await sleep(300);
  assert.deepEqual(kinds(log(ctx), "ack"), []);
  assert.deepEqual(kinds(log(ctx), "initialize"), []);
  openGate(ctx, "init");
  await acked(ctx, second);
  await sleep(300);
  assert.deepEqual(kinds(log(ctx), "ack").map((line) => [line.cmd_id, line.result.state]), [[first, "sent"], [second, "queued"]]);
  assert.deepEqual(userSent(run).map((message) => message.message.content), ["first"]);
  assert.deepEqual(state(ctx).queue.items.map((item) => item.text), ["second"]);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), []);
});

test("a second inbox file with an id the host already applied is acked with the first reply and not applied again", async (t) => {
  const { ctx, run } = await session(t, [expectUser, out(turn()), { dir: "replay" }]);
  const id = randomUUID();
  const body = { cmd: "user", text: "Only once.", paths: [], now: false };
  command(ctx, body, { id });
  command(ctx, body, { id });
  const acks = await waitFor(() => kinds(log(ctx), "ack").length === 2 && kinds(log(ctx), "ack"));
  assert.deepEqual(acks.map(strip), [okAck(id, "user", { state: "sent" }), okAck(id, "user", { state: "sent" })]);
  assert.equal(userSent(run).length, 1);
  assert.equal(kinds(log(ctx), "sent").length, 1);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")).filter((name) => name.endsWith(".json")), []);
});

test("the host remembers the ids of the last 256 commands it applied, and applies an older id again", async (t) => {
  const { ctx, run } = await session(t, []);
  const id = randomUUID();
  const tokens = { cmd: "set_max_thinking_tokens", tokens: 1 };
  const other = () => command(ctx, { cmd: "unqueue", qid: randomUUID() });
  command(ctx, tokens, { id });
  for (let n = 0; n < 255; n += 1) other();
  command(ctx, tokens, { id });
  other();
  command(ctx, tokens, { id });
  await waitFor(() => kinds(log(ctx), "ack").filter((line) => line.cmd_id === id).length === 3);
  assert.equal(kinds(log(ctx), "ack").length, 259);
  assert.equal(controlsSent(run, "set_max_thinking_tokens").length, 2);
});

test("a file with a bad name or an id that differs from its name is renamed .bad and acked bad-command", async (t) => {
  const { ctx } = await session(t, []);
  const inbox = join(folder(ctx), "in");
  const id = randomUUID();
  command(ctx, { cmd: "user", text: "x", paths: [], now: false }, { id, name: `soon-${id}.json` });
  const other = randomUUID();
  command(ctx, { cmd: "user", text: "x", paths: [], now: false }, { id: other, name: `0000000000003-${randomUUID()}.json` });
  await waitFor(() => kinds(log(ctx), "ack").length === 2);
  assert.deepEqual(kinds(log(ctx), "ack").map(strip), [errorAck(other, "user", "bad-command"), errorAck(id, "user", "bad-command")]);
  assert.deepEqual(readdirSync(inbox).filter((name) => name.endsWith(".json")), []);
  assert.equal(readdirSync(inbox).filter((name) => name.endsWith(".json.bad")).length, 2);
});

test("a half-written file is tried again and applied once it is whole", async (t) => {
  const { ctx } = await session(t, []);
  const id = randomUUID();
  const name = `${String(Date.now()).padStart(13, "0")}-${id}.json`;
  const whole = JSON.stringify({ protocol: 1, id, cmd: "set_max_thinking_tokens", from: "test-copy", tokens: 1024 });
  command(ctx, {}, { name, text: whole.slice(0, 20) });
  await sleep(600);
  assert.deepEqual(kinds(log(ctx), "ack"), []);
  command(ctx, {}, { name, text: whole });
  assert.deepEqual(strip(await acked(ctx, id)), okAck(id, "set_max_thinking_tokens", {}));
});

test("a file that never parses is renamed .bad after 5 s and acked unreadable with the parse error", async (t) => {
  const { ctx } = await session(t, []);
  const id = randomUUID();
  const name = `${String(Date.now()).padStart(13, "0")}-${id}.json`;
  command(ctx, {}, { name, text: '{"protocol": 1, "id": ' });
  await sleep(4000);
  assert.deepEqual(kinds(log(ctx), "ack"), []);
  const ack = await waitFor(() => kinds(log(ctx), "ack")[0], 4000);
  assert.deepEqual({ ...strip(ack), message: typeof ack.message }, { seq: 0, at: 0, kind: "ack", cmd_id: null, cmd: null, from: null, ok: false, error: "unreadable", message: "string", paths: null });
  assert.ok(ack.message.length > 0);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), [`${name}.bad`]);
});

test("an inbox entry that is not a file of the host's user is renamed .bad with an error notice and never applied", async (t) => {
  const { ctx, run } = await session(t, []);
  const id = randomUUID();
  const target = join(ctx.base, "elsewhere.json");
  writeFileSync(target, JSON.stringify({ protocol: 1, id, cmd: "user", text: "x", paths: [], now: false }));
  const name = `${String(Date.now()).padStart(13, "0")}-${id}.json`;
  symlinkSync(target, join(folder(ctx), "in", name));
  const notice = await waitFor(() => kinds(log(ctx), "notice").find((line) => line.level === "error"));
  assert.equal(notice.source, "host");
  assert.ok(notice.text.includes(name));
  await sleep(300);
  assert.deepEqual(kinds(log(ctx), "ack"), []);
  assert.deepEqual(userSent(run), []);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), [`${name}.bad`]);
});

test("a command of another protocol, an unknown cmd or a field of the wrong type is refused and changes nothing", async (t) => {
  const { ctx, run } = await session(t, []);
  const cases = [
    [{ cmd: "user", text: "x", paths: [], now: false, protocol: 2 }, "protocol"],
    [{ cmd: "dance" }, "bad-command"],
    [{ cmd: "user", text: "x", paths: [] }, "bad-command"],
    [{ cmd: "user", text: "x", paths: ["relative.txt"], now: false }, "bad-command"],
    [{ cmd: "user", text: "x", paths: ["/tmp/a\nb"], now: false }, "bad-command"],
    [{ cmd: "user", text: 7, paths: [], now: false }, "bad-command"],
    [{ cmd: "user", text: "x", paths: [], now: false, from: 3 }, "bad-command"],
    [{ cmd: "set_permission_mode", mode: "yolo" }, "bad-command"],
    [{ cmd: "set_model" }, "bad-command"],
    [{ cmd: "set_max_thinking_tokens", tokens: -1 }, "bad-command"],
    [{ cmd: "set_effort" }, "bad-command"],
    [{ cmd: "set_effort", effort: "extreme" }, "bad-command"],
    [{ cmd: "set_effort", effort: 3 }, "bad-command"],
    [{ cmd: "bang", command: 5 }, "bad-command"],
    [{ cmd: "edit", qid: "not-a-uuid", text: "x", paths: [] }, "bad-command"],
    [{ cmd: "answer" }, "bad-command"],
  ];
  for (const [body, error] of cases) {
    const ack = await ask(ctx, body);
    assert.equal(ack.ok, false, JSON.stringify(body));
    assert.equal(ack.error, error, JSON.stringify(body));
  }
  assert.deepEqual(userSent(run), []);
  assert.deepEqual(kinds(log(ctx), "queue"), []);
});

test("text over the message bound, measured escaped, is too-long, and a missing path is missing-path with the paths", async (t) => {
  const { ctx, run } = await session(t, [expectUser, out(turnState("running"))]);
  const quotes = '"'.repeat(32 * KIB + 1);
  const long = await ask(ctx, { cmd: "user", text: quotes, paths: [], now: false });
  assert.deepEqual(strip(long), errorAck(long.cmd_id, "user", "too-long"));
  const gone = join(ctx.project, "gone.txt");
  const here = join(ctx.project, "here.txt");
  writeFileSync(here, "");
  const missing = await ask(ctx, { cmd: "user", text: "x", paths: [here, gone], now: false });
  assert.deepEqual(strip(missing), errorAck(missing.cmd_id, "user", "missing-path", null, [gone]));
  const full = await ask(ctx, { cmd: "user", text: "a".repeat(64 * KIB), paths: [], now: false });
  assert.equal(full.result.state, "sent");
  await waitFor(() => userSent(run).length === 1);
  assert.equal(userSent(run)[0].message.content.length, 64 * KIB);
  await waitFor(() => state(ctx).session_state === "running");
  assert.deepEqual(kinds(log(ctx), "sdk").map((line) => line.msg.subtype), ["session_state_changed"]);
});

test("a user message while a turn runs is queued, and the result sends every held item as one message joined by a blank line", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), expectUser]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const one = await ask(ctx, { cmd: "user", text: "then this", paths: [], now: false });
  const two = await ask(ctx, { cmd: "user", text: "and this", paths: [], now: false });
  assert.deepEqual([one.result, two.result], [{ state: "queued" }, { state: "queued" }]);
  const queued = lastQueue(ctx);
  assert.deepEqual({ ...strip(queued), items: queued.items.map(({ at, ...item }) => [item, Number.isInteger(at)]) }, { seq: 0, at: 0, kind: "queue", paused: false, items: [[{ qid: one.cmd_id, text: "then this", paths: [] }, true], [{ qid: two.cmd_id, text: "and this", paths: [] }, true]] });
  await waitFor(() => JSON.stringify(state(ctx).queue) === JSON.stringify({ paused: queued.paused, items: queued.items }));
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2);
  const sent = await waitFor(() => kinds(log(ctx), "sent")[1]);
  assert.deepEqual({ ...strip(sent), uuid: typeof sent.uuid }, { seq: 0, at: 0, kind: "sent", qids: [one.cmd_id, two.cmd_id], uuid: "string", now: false, context: 0 });
  assert.equal(userSent(run)[1].message.content, "then this\n\nand this");
  assert.deepEqual(lastQueue(ctx).items, []);
  assert.ok(lastQueue(ctx).seq < sent.seq);
});

test("paths attached to a message that ends in a code block start on a new line, so the block closes before the paths and the next queued message", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), expectUser]);
  const file = join(ctx.project, "a.md");
  writeFileSync(file, "");
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "user", text: "Run:\n```\nnpm test\n```", paths: [file], now: false });
  await ask(ctx, { cmd: "user", text: "and this", paths: [], now: false });
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, `Run:\n\`\`\`\nnpm test\n\`\`\`\n${file}\n\nand this`);
});

test("with no session_state_changed in the run, init makes the session running, and idle comes 400 ms after the result with the queue", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), expectUser]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1 && state(ctx).session_state === "running");
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  const result = await waitFor(() => kinds(log(ctx), "sdk").find((line) => line.msg.type === "result"));
  assert.deepEqual([state(ctx).session_state, state(ctx).main_turn], ["running", true]);
  await waitFor(() => state(ctx).session_state === "idle");
  const idleAt = Date.now();
  const sent = await waitFor(() => kinds(log(ctx), "sent")[1]);
  assert.ok(sent.at - result.at >= 400 && sent.at - result.at < 1000, `sent ${sent.at - result.at} ms after the result`);
  assert.ok(idleAt - result.at >= 400 && idleAt - result.at < 1000, `idle ${idleAt - result.at} ms after the result`);
  assert.equal(userSent(run)[1].message.content, "held");
});

test("with no session_state_changed in the run, a user message in the 400 ms after a result is queued", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turn()), { dir: "replay" }, out(ended()), awaitGate(ctx, "never")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "soon", paths: [], now: false })).result, { state: "queued" });
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "soon");
});

test("with no session_state_changed in the run, an open request makes the session requires_action, and its answer running", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx } = await session(t, [out(turn()), out(request), out(assistant("after"))]);
  await opened(ctx);
  await waitFor(() => state(ctx).session_state === "requires_action");
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" });
  await waitFor(() => state(ctx).requests.length === 0);
  assert.equal(state(ctx).session_state, "running");
});

test("a session_state_changed after a result with no earlier event stops the 400 ms idle, and the queue waits", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), { dir: "pause", ms: 100 }, out(turnState("running")), awaitGate(ctx, "never")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.subtype === "session_state_changed"));
  await sleep(700);
  assert.deepEqual([state(ctx).session_state, userSent(run).length, lastQueue(ctx).items.length], ["running", 1, 1]);
});

test("with no session_state_changed in the run, an init within 400 ms of a result stops the idle, and the queue waits", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), { dir: "pause", ms: 100 }, out(turn()), awaitGate(ctx, "never")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.subtype === "init").length === 2);
  await sleep(700);
  assert.deepEqual([state(ctx).session_state, userSent(run).length, lastQueue(ctx).items.length], ["running", 1, 1]);
});

test("a stop within 400 ms of a result with no events ends the 400 ms idle, so the queue is never sent while the host waits for Claude Code to end", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), awaitGate(ctx, "never")], { env: { FAKE_CLAUDE_STUBBORN: "1" } });
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "user", text: "held", paths: [], now: false });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"), 10000);
  command(ctx, { cmd: "stop" });
  await run.done;
  await sleep(500);
  assert.equal(kinds(log(ctx), "sent").length, 1);
  assert.equal(userSent(run).length, 1);
  assert.deepEqual(log(ctx).at(-1).unsent.map((item) => item.text), ["held"]);
});

const background = (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(ended())];
const helperSays = (text) => ({ ...assistant(text, "msg_helper"), parent_tool_use_id: "toolu_helper", agent_id: "ahelper" });
const mainTurnEnded = async (ctx, run) => {
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1 && state(ctx).main_turn === true);
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result") && state(ctx).main_turn === false);
  assert.deepEqual([state(ctx).session_state, userSent(run).length], ["running", 1]);
};

test("once Claude Code reports its turn state, the main turn's result with a background agent still running leaves session_state running, sets main_turn false, and a new message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), out(helperSays("still working")), awaitGate(ctx, "end")]);
  assert.equal(state(ctx).main_turn, false);
  await mainTurnEnded(ctx, run);
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.parent_tool_use_id === "toolu_helper"));
  await sleep(LIMITS.settle + 200);
  assert.deepEqual([state(ctx).session_state, state(ctx).main_turn], ["running", false]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "second", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "second");
  assert.deepEqual(kinds(log(ctx), "queue"), []);
  await waitFor(() => state(ctx).main_turn === true);
});

test("messages queued during the main turn go out at its result as one message in queue order, while a background agent keeps session_state running", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const one = await ask(ctx, { cmd: "user", text: "then this", paths: [], now: false });
  const two = await ask(ctx, { cmd: "user", text: "and this", paths: [], now: false });
  assert.deepEqual([one.result, two.result], [{ state: "queued" }, { state: "queued" }]);
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "then this\n\nand this");
  assert.deepEqual(kinds(log(ctx), "sent")[1].qids, [one.cmd_id, two.cmd_id]);
  assert.deepEqual(lastQueue(ctx).items, []);
  assert.equal(state(ctx).session_state, "running");
});

test("an idle Claude Code reported before it got the queue sent at the result leaves the main turn running, so the next message waits for that turn's result", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(ended()), out(turnState("idle")), expectUser, awaitGate(ctx, "next"), out(turnState("running")), out(turn()), { dir: "replay" }, out(ended()), out(turnState("idle")), expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2 && kinds(log(ctx), "sdk").some((line) => line.msg.state === "idle"));
  await waitFor(() => state(ctx).session_state === "idle");
  assert.equal(state(ctx).main_turn, true);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "third", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "next");
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "third");
});

test("a queue an interrupt paused stays paused when the main turn ends while a background agent runs", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  assert.equal((await ask(ctx, { cmd: "interrupt" })).ok, true);
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result") && state(ctx).main_turn === false);
  await sleep(300);
  assert.deepEqual([userSent(run).length, lastQueue(ctx).paused, lastQueue(ctx).items.map((item) => item.text)], [1, true, ["held"]]);
});

test("a message sent after the main turn's result starts a turn, and a message sent before that turn's result is queued until it comes", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, awaitGate(ctx, "start"), out(turn()), { dir: "replay" }, awaitGate(ctx, "done"), out(ended()), expectUser, awaitGate(ctx, "end")]);
  await mainTurnEnded(ctx, run);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "second", paths: [], now: false })).result, { state: "sent" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "third", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "start");
  await waitFor(() => kinds(log(ctx), "taken").length === 2);
  await sleep(300);
  assert.equal(userSent(run).length, 2);
  openGate(ctx, "done");
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "third");
});

for (const [name, wake] of [["system/init", () => turn()], ["a main-thread assistant message", () => assistant("The helper finished.")]]) {
  test(`a main turn that a finished background agent starts with ${name}, with no user message, queues a new message until its result`, async (t) => {
    const { ctx, run } = await session(t, (ctx) => [...background(ctx), awaitGate(ctx, "wake"), out(wake()), awaitGate(ctx, "done"), out(ended()), expectUser, awaitGate(ctx, "end")]);
    await mainTurnEnded(ctx, run);
    openGate(ctx, "wake");
    await waitFor(() => state(ctx).main_turn === true);
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
    openGate(ctx, "done");
    await waitFor(() => userSent(run).length === 2);
    assert.equal(userSent(run)[1].message.content, "held");
  });
}

test("during the main turn, a foreground sub-agent's output and an open request leave the main turn running, so a message is queued until the result", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, out(helperSays("working")), out(turnState("requires_action")), out(request), out(turnState("running")), awaitGate(ctx, "busy"), out(ended()), expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await opened(ctx);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" });
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.subtype === "session_state_changed").length === 3);
  await sleep(300);
  assert.equal(userSent(run).length, 1);
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "held");
});

test("after the main turn's result while a background agent runs, Herdr still sees working, Send now still sends, and an interrupt Claude Code ignores still ends the host with interrupt-ignored", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  assert.match(reports(run.stdout()).at(-1), /^state=working:/);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "now", paths: [], now: true })).result, { state: "sent" });
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  const result = await run.done;
  const exit = kinds(log(ctx), "exit")[0];
  assert.deepEqual([result.code, exit.reason], [1, "interrupt-ignored"]);
  assert.ok(exit.at - asked >= WATCH.interruptWait);
});

const levelTask = (task_id, task_type, extra = {}) => ({ task_id, run_id: `run-${task_id}`, task_type, description: "Run the build", start_time: Date.now(), ...extra });
const level = (tasks) => ({ type: "system", subtype: "background_tasks_changed", tasks, uuid: randomUUID(), session_id: SESSION });
const BASH = levelTask("b1", "local_bash");
const AGENT = levelTask("a1", "local_agent", { subagent_type: "general-purpose" });
const WATCHER = levelTask("w1", "local_bash", { ambient: true });
const lastReport = (run, expected) => waitFor(() => reports(run.stdout()).at(-1) === expected);

test("after the main turn ends and Claude Code goes idle with background commands and a background agent left, Herdr sees working until the last one ends, and a new message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, out(level([BASH, AGENT])), awaitGate(ctx, "busy"), out(ended()), out(turnState("idle")), awaitGate(ctx, "agent"), out(level([BASH])), awaitGate(ctx, "bash"), out(level([])), awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  openGate(ctx, "busy");
  const after = await waitFor(() => {
    const current = state(ctx);
    return current.session_state === "idle" && current.background_tasks.length === 2 && current;
  });
  assert.deepEqual([after.session_state, after.main_turn, after.background_tasks], ["idle", false, ["b1", "a1"]]);
  await lastReport(run, report("working", { title: "first" }));
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 2);
  openGate(ctx, "agent");
  await waitFor(() => state(ctx).background_tasks.length === 1);
  await lastReport(run, report("working", { title: "first" }));
  openGate(ctx, "bash");
  await waitFor(() => state(ctx).background_tasks.length === 0);
  await lastReport(run, report("idle", { title: "first" }));
});

test("an open request reports blocked while background work runs, and the background work reports working again once it is answered and the turn is over", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx, run } = await session(t, (ctx) => [out(level([BASH])), expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, out(turnState("requires_action")), out(request), out(turnState("running")), awaitGate(ctx, "done"), out(ended()), out(turnState("idle")), awaitGate(ctx, "end")]);
  await waitFor(() => state(ctx).background_tasks.length === 1);
  await lastReport(run, report("working"));
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await opened(ctx);
  await lastReport(run, report("blocked", { kind: "permission", title: "first", msg: `${request.request.display_name}: ${request.request.input.command}` }));
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" });
  openGate(ctx, "done");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result") && state(ctx).session_state === "idle");
  await lastReport(run, report("working", { title: "first" }));
});

test("Herdr sees working at idle only while Claude Code's last background task list holds a task that is not ambient, and a list that is not an array changes nothing", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [level([WATCHER]), level([BASH, WATCHER, "b2", { task_id: 7 }]), { ...level([]), tasks: "b1" }, level([WATCHER]), level([AGENT]), { ...level([]), tasks: null }]) });
  assert.equal(result.code, 0);
  assert.deepEqual(reports(result.stdout), [report("idle"), report("working"), report("idle"), report("working"), CLEAR]);
  assert.deepEqual(state(ctx).background_tasks, ["a1"]);
});

test("a background task list whose only entries have no string task_id empties the list, and Herdr sees idle again", async (t) => {
  const ctx = setup(t);
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [level([BASH]), level([{ task_id: 7, task_type: "local_bash" }]), level([AGENT]), level([{ task_type: "local_agent" }])]) });
  assert.equal(result.code, 0);
  assert.deepEqual(reports(result.stdout), [report("idle"), report("working"), report("idle"), report("working"), report("idle"), CLEAR]);
  assert.deepEqual(state(ctx).background_tasks, []);
});

test("a background task list longer than the tasks limit keeps its first entries up to the limit, in order", async (t) => {
  const ctx = setup(t);
  const many = Array.from({ length: LIMITS.tasks + 5 }, (_, index) => levelTask(`b${index}`, "local_bash"));
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [level(many)]) });
  assert.equal(result.code, 0);
  assert.deepEqual(state(ctx).background_tasks, many.slice(0, LIMITS.tasks).map((task) => task.task_id));
  assert.deepEqual(reports(result.stdout), [report("idle"), report("working"), CLEAR]);
});

test("background work in an earlier run's state.json, and task_started lines with no background task list, leave a new run idle", async (t) => {
  const ctx = setup(t);
  mkdirSync(folder(ctx), { recursive: true });
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ run: 1, session_id: OTHER, beat_at: 0, session_state: "running", tasks: [{ task_id: "b0", task_type: "local_bash" }], background_tasks: ["b0"], ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } }));
  const result = await host(ctx, ["run", "--id", ID, "--resume"], { wire: custom(ctx, [bashTask("b1", "toolu_b1", { is_backgrounded: true }), turnState("idle")]) });
  assert.equal(result.code, 0);
  assert.deepEqual(reports(result.stdout), [report("idle"), CLEAR]);
  assert.deepEqual([state(ctx).tasks.map((task) => task.task_id), state(ctx).background_tasks], [["b1"], []]);
});

const queuedTurn = (count) => ({ ...ended(), queued_turn_count: count });

for (const [name, reported, replayed] of [["once Claude Code reports its turn state", true, true], ["when the queued turn's replay never comes", true, false], ["with no session_state_changed in the run", false, true]]) {
  test(`a result with queued_turn_count above 0 keeps the main turn for the Send now message Claude Code queued, and the queue goes out at that turn's own result, ${name}`, async (t) => {
    const states = (value) => (reported ? [out(turnState(value))] : []);
    const { ctx, run } = await session(t, (ctx) => [expectUser, ...states("running"), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(queuedTurn(1)), awaitGate(ctx, "next"), out(turn()), expectUser, ...(replayed ? [{ dir: "replay" }] : []), awaitGate(ctx, "done"), out(queuedTurn(0)), awaitGate(ctx, "end")]);
    await ask(ctx, { cmd: "user", text: "A", paths: [], now: false });
    await waitFor(() => kinds(log(ctx), "taken").length === 1);
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "B", paths: [], now: false })).result, { state: "queued" });
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "C", paths: [], now: true })).result, { state: "sent" });
    openGate(ctx, "busy");
    await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
    await sleep(LIMITS.settle + 200);
    assert.deepEqual([userSent(run).length, state(ctx).main_turn, state(ctx).session_state], [2, true, "running"]);
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "D", paths: [], now: false })).result, { state: "queued" });
    openGate(ctx, "next");
    await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.subtype === "init").length === 2);
    await sleep(300);
    assert.equal(userSent(run).length, 2);
    openGate(ctx, "done");
    await waitFor(() => userSent(run).length === 3);
    assert.equal(userSent(run)[2].message.content, "B\n\nD");
    assert.ok(kinds(log(ctx), "sdk").findLast((line) => line.msg.type === "result").seq < kinds(log(ctx), "sent").at(-1).seq);
  });
}

test("an idle with no result ends the main turn, so the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(turnState("idle")), awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1 && state(ctx).session_state === "running");
  assert.equal(state(ctx).main_turn, true);
  openGate(ctx, "busy");
  await waitFor(() => state(ctx).session_state === "idle");
  assert.equal(state(ctx).main_turn, false);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "next");
});

const flushedAtResult = async (ctx, run) => {
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "user", text: "held", paths: [], now: false });
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2);
};
const staleIdle = (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(ended()), awaitGate(ctx, "idle"), out(turnState("idle")), awaitGate(ctx, "end")];

for (const when of ["before", "after"]) {
  test(`after the queue goes out at a result, an interrupt Claude Code ignores ${when} the stale idle that follows still ends the host with interrupt-ignored`, async (t) => {
    const { ctx, run } = await session(t, staleIdle, { limits: WATCH });
    await flushedAtResult(ctx, run);
    if (when === "after") {
      openGate(ctx, "idle");
      await waitFor(() => state(ctx).session_state === "idle");
      assert.equal(state(ctx).main_turn, true);
    }
    const asked = Date.now();
    await ask(ctx, { cmd: "interrupt" });
    if (when === "before") openGate(ctx, "idle");
    const result = await run.done;
    const exit = kinds(log(ctx), "exit")[0];
    assert.deepEqual([result.code, exit.reason], [1, "interrupt-ignored"]);
    assert.ok(exit.at - asked >= WATCH.interruptWait);
    assert.ok(kinds(log(ctx), "sdk").some((line) => line.msg.state === "idle"));
  });
}

test("after the queue goes out at a result and a stale idle follows with no running, the quiet notice still comes", async (t) => {
  const { ctx, run } = await session(t, staleIdle, { limits: WATCH });
  await flushedAtResult(ctx, run);
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  const idleAt = kinds(log(ctx), "sdk").at(-1);
  const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
  assert.ok(notice.at - idleAt.at >= WATCH.quiet - 1);
  assert.match(reports(run.stdout()).at(-1), /^state=idle:/);
});

const withdrawable = (ctx, replies = []) => [...background(ctx), ...replies, { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true } }, awaitGate(ctx, "end")];
const queuedThenFlushed = async (ctx, run, texts) => {
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const ids = [];
  for (const text of texts) ids.push((await ask(ctx, { cmd: "user", text, paths: [], now: false })).cmd_id);
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2 && state(ctx).main_turn === true);
  assert.equal(state(ctx).session_state, "running");
  return ids;
};

test("a sent message taken back before Claude Code takes it, while a background agent runs, ends the main turn, so the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => withdrawable(ctx));
  const [id] = await queuedThenFlushed(ctx, run, ["held"]);
  const back = await ask(ctx, { cmd: "unqueue", qid: id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  assert.equal((await written(ctx, back)).main_turn, false);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "next");
});

test("the items put back when one item of a sent message is taken back, while a background agent runs, go out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => withdrawable(ctx));
  const [one] = await queuedThenFlushed(ctx, run, ["one", "two"]);
  const back = await ask(ctx, { cmd: "unqueue", qid: one });
  assert.deepEqual(back.result, { state: "withdrawn" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "two");
  assert.deepEqual([(await written(ctx, back)).main_turn, lastQueue(ctx).items], [true, []]);
});

test("the items put back when one item of a sent message is taken back stay in a paused queue, and the next message sends them with it", async (t) => {
  const { ctx, run } = await session(t, (ctx) => withdrawable(ctx, [{ dir: "reply", subtype: "interrupt", keep: [1] }]), { limits: { interruptWait: 60000 } });
  const [one] = await queuedThenFlushed(ctx, run, ["one", "two"]);
  assert.deepEqual((await ask(ctx, { cmd: "interrupt" })).result, { still_queued: [userSent(run)[1].uuid] });
  assert.deepEqual((await ask(ctx, { cmd: "unqueue", qid: one })).result, { state: "withdrawn" });
  await sleep(300);
  assert.deepEqual([userSent(run).length, state(ctx).main_turn, lastQueue(ctx).paused, lastQueue(ctx).items.map((item) => item.text)], [2, false, true, ["two"]]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "two\n\nnext");
});

test("a message sent at idle holds the next one in the queue until Claude Code reports the turn it starts", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, awaitGate(ctx, "start"), out(turnState("running")), out(turn()), { dir: "replay" }, out(ended()), out(turnState("idle")), expectUser]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "first", paths: [], now: false })).result, { state: "sent" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "second", paths: [], now: false })).result, { state: "queued" });
  assert.deepEqual([state(ctx).session_state, userSent(run).length], ["idle", 1]);
  openGate(ctx, "start");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "second");
  const sent = kinds(log(ctx), "sent")[1];
  assert.ok(kinds(log(ctx), "taken")[0].seq < sent.seq);
  assert.ok(kinds(log(ctx), "sdk").findLast((line) => line.msg.type === "result").seq < sent.seq);
});

test("a now: true message sent at idle holds the next one in the queue until Claude Code reports the turn it starts", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, awaitGate(ctx, "start"), out(turnState("running")), out(turn()), { dir: "replay" }, out(ended()), out(turnState("idle")), expectUser]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "first", paths: [], now: true })).result, { state: "sent" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "second", paths: [], now: false })).result, { state: "queued" });
  assert.equal(userSent(run).length, 1);
  openGate(ctx, "start");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "second");
});

const cancels = { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true } };

test("a message that got its result but was never replayed does not hold the main turn, so taking back a later message ends it and the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), awaitGate(ctx, "busy"), out(ended()), out(turnState("idle")), cancels, expectUser, expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => state(ctx).session_state === "running");
  openGate(ctx, "busy");
  await waitFor(() => state(ctx).session_state === "idle" && state(ctx).main_turn === false);
  assert.deepEqual(kinds(log(ctx), "taken"), []);
  const second = await ask(ctx, { cmd: "user", text: "second", paths: [], now: false });
  assert.deepEqual(second.result, { state: "sent" });
  const back = await ask(ctx, { cmd: "unqueue", qid: second.cmd_id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  assert.equal((await written(ctx, back)).main_turn, false);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "next");
});

test("taking back a Send now message during a real main turn leaves the main turn on, so a new message is queued", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, cancels, expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const now = await ask(ctx, { cmd: "user", text: "now", paths: [], now: true });
  await waitFor(() => userSent(run).length === 2);
  const back = await ask(ctx, { cmd: "unqueue", qid: now.cmd_id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  assert.equal((await written(ctx, back)).main_turn, true);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "queued" });
});

test("taking back a message whose turn has begun with no replay leaves the main turn on, so a new message is queued", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), cancels, awaitGate(ctx, "end")]);
  const first = await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.subtype === "init"));
  const back = await ask(ctx, { cmd: "unqueue", qid: first.cmd_id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  assert.deepEqual([(await written(ctx, back)).main_turn, kinds(log(ctx), "taken").length], [true, 0]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "queued" });
  assert.equal(userSent(run).length, 1);
});

test("taking back a message sent at idle before any running ends the main turn, and no quiet notice comes later", async (t) => {
  const { ctx } = await session(t, (ctx) => [cancels, expectUser, awaitGate(ctx, "end")], { limits: WATCH });
  const first = await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  const back = await ask(ctx, { cmd: "unqueue", qid: first.cmd_id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  const after = await written(ctx, back);
  assert.deepEqual([after.main_turn, after.session_state], [false, "idle"]);
  await sleep(WATCH.quiet + 2 * LIMITS.beat);
  assert.equal(quietNotices(ctx).length, 0);
});

test("one replay of two waiting messages, then a stale idle, leaves the main turn on, so a new message is queued", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(ended()), expectUser, expectUser, awaitGate(ctx, "idle"), { dir: "replay", nth: 1 }, out(turnState("idle")), awaitGate(ctx, "end")]);
  await flushedAtResult(ctx, run);
  await ask(ctx, { cmd: "user", text: "now", paths: [], now: true });
  await waitFor(() => userSent(run).length === 3);
  openGate(ctx, "idle");
  await waitFor(() => kinds(log(ctx), "taken").length === 2 && state(ctx).session_state === "idle");
  assert.equal(state(ctx).main_turn, true);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "queued" });
  assert.equal(userSent(run).length, 3);
});

test("once Claude Code reports its turn state, a result with a queued turn that never starts ends the main turn at the idle that follows, and the queue goes out", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(queuedTurn(1)), awaitGate(ctx, "idle"), out(turnState("idle")), expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
  await sleep(LIMITS.settle + 200);
  assert.deepEqual([userSent(run).length, state(ctx).main_turn], [1, true]);
  openGate(ctx, "idle");
  await waitFor(() => userSent(run).length === 2);
  assert.equal(userSent(run)[1].message.content, "held");
});

test("with no session_state_changed in the run, a result with a queued turn that never starts keeps the main turn on past the settle time, and the queue goes out at the result of a Send now message", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(queuedTurn(1)), expectUser, awaitGate(ctx, "done"), out(queuedTurn(0)), expectUser, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  const result = await waitFor(() => kinds(log(ctx), "sdk").find((line) => line.msg.type === "result"));
  await sleep(LIMITS.settle + 200);
  assert.ok(Date.now() - result.at > LIMITS.settle);
  assert.deepEqual([userSent(run).length, state(ctx).main_turn, state(ctx).session_state, lastQueue(ctx).items.map((item) => item.text)], [1, true, "running", ["held"]]);
  const now = await ask(ctx, { cmd: "user", text: "now", paths: [], now: true });
  assert.deepEqual(now.result, { state: "sent" });
  openGate(ctx, "done");
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "held");
});

test("a turn the queue starts after an interrupted turn ended with idle and no result is not held to that interrupt's wait, and an interrupt it ignores still ends the host", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "busy"), out(turnState("idle")), expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "end")], { limits: WATCH });
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "interrupt" });
  assert.equal(lastQueue(ctx).paused, true);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "held", paths: [], now: false })).result, { state: "queued" });
  openGate(ctx, "busy");
  await waitFor(() => userSent(run).length === 2 && kinds(log(ctx), "taken").length === 2 && state(ctx).session_state === "running");
  await sleep(WATCH.interruptWait + 1000);
  assert.deepEqual([state(ctx).ended, kinds(log(ctx), "exit")], [null, []]);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  const done = await run.done;
  const exit = kinds(log(ctx), "exit")[0];
  assert.deepEqual([done.code, exit.reason], [1, "interrupt-ignored"]);
  assert.ok(exit.at - asked >= WATCH.interruptWait);
});

test("taking back the only message waiting for its turn clears the wait of an interrupt made while it waited, so the host keeps running", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [{ dir: "reply", subtype: "interrupt", keep: [0] }, cancels, expectUser, awaitGate(ctx, "end")], { limits: WATCH });
  const first = await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  assert.deepEqual((await ask(ctx, { cmd: "interrupt" })).result, { still_queued: [userSent(run)[0].uuid] });
  const back = await ask(ctx, { cmd: "unqueue", qid: first.cmd_id });
  assert.deepEqual(back.result, { state: "withdrawn" });
  assert.equal((await written(ctx, back)).main_turn, false);
  await sleep(WATCH.interruptWait + 1000);
  assert.deepEqual([state(ctx).ended, kinds(log(ctx), "exit")], [null, []]);
});

const endsIgnored = async (ctx, run, asked) => {
  const done = await run.done;
  const exit = kinds(log(ctx), "exit")[0];
  assert.deepEqual([done.code, exit.reason], [1, "interrupt-ignored"]);
  assert.ok(exit.at - asked >= WATCH.interruptWait);
};
const keepsRunning = async (ctx) => {
  await sleep(WATCH.interruptWait + 1000);
  assert.deepEqual([state(ctx).ended, kinds(log(ctx), "exit")], [null, []]);
};
const takeBack = async (ctx, qid) => {
  const back = await ask(ctx, { cmd: "unqueue", qid });
  assert.deepEqual(back.result, { state: "withdrawn" });
  return written(ctx, back);
};
const sendNow = async (ctx, run, text) => {
  const reply = await ask(ctx, { cmd: "user", text, paths: [], now: true });
  assert.deepEqual(reply.result, { state: "sent" });
  await waitFor(() => userSent(run).some((message) => message.message.content === text));
  return reply.cmd_id;
};
const turnA = (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }];
const startA = async (ctx) => {
  await ask(ctx, { cmd: "user", text: "A", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
};

test("with the main turn over and a background agent running, a message sent after an interrupt and taken back leaves the interrupt's wait, so the host ends with interrupt-ignored when Claude Code ignores it", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), cancels, awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  const next = await ask(ctx, { cmd: "user", text: "next", paths: [], now: false });
  assert.deepEqual(next.result, { state: "sent" });
  assert.equal((await takeBack(ctx, next.cmd_id)).main_turn, false);
  await endsIgnored(ctx, run, asked);
});

test("with the main turn over and a background agent running, the result of a turn a message sent after an interrupt starts leaves the interrupt's wait, so the host ends with interrupt-ignored when Claude Code ignores it", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, out(turn()), { dir: "replay" }, out(ended()), awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.type === "result").length === 2);
  await endsIgnored(ctx, run, asked);
});

test("an interrupt during turn A, a Send now message B, and A's idle with no result leave B's turn free of A's wait, and an interrupt B ignores still ends the host", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), out(turnState("running")), out(turn()), { dir: "replay", nth: 1 }, awaitGate(ctx, "end")], { limits: WATCH });
  await startA(ctx);
  await ask(ctx, { cmd: "interrupt" });
  await sendNow(ctx, run, "B");
  openGate(ctx, "idle");
  await waitFor(() => kinds(log(ctx), "taken").length === 2 && state(ctx).session_state === "running");
  await keepsRunning(ctx);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  await endsIgnored(ctx, run, asked);
});

const B_STARTS = [
  ["its replay", [{ dir: "replay", nth: 1 }], (ctx) => kinds(log(ctx), "taken").length === 2],
  ["an assistant message with no replay", [out(assistant("on B"))], (ctx) => kinds(log(ctx), "sdk").some((line) => line.msg.type === "assistant")],
];

for (const [how, start, started] of B_STARTS) {
  test(`an interrupt made after a Send now message B was sent during turn A, heeded by keeping B and ending A with idle and no result, leaves B's turn free of the interrupt wait once it starts through ${how}, and an interrupt B's turn ignores still ends the host`, async (t) => {
    const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), { dir: "reply", subtype: "interrupt", keep: [1] }, expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), out(turnState("running")), ...start, awaitGate(ctx, "end")], { limits: WATCH });
    await startA(ctx);
    await sendNow(ctx, run, "B");
    assert.deepEqual((await ask(ctx, { cmd: "interrupt" })).result, { still_queued: [userSent(run)[1].uuid] });
    openGate(ctx, "idle");
    await waitFor(() => started(ctx) && state(ctx).session_state === "running");
    await keepsRunning(ctx);
    const asked = Date.now();
    await ask(ctx, { cmd: "interrupt" });
    await endsIgnored(ctx, run, asked);
  });
}

for (const [how, reply] of [["answers it keeping B", { keep: [1] }], ["never answers it", { delay: 600000 }]]) {
  test(`an interrupt made after a Send now message B was sent during turn A still ends the host with interrupt-ignored when A ends with idle and no result, B's turn never starts, and Claude Code ${how}`, async (t) => {
    const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), { dir: "reply", subtype: "interrupt", ...reply }, expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), awaitGate(ctx, "end")], { limits: WATCH });
    await startA(ctx);
    await sendNow(ctx, run, "B");
    const asked = Date.now();
    command(ctx, { cmd: "interrupt" });
    openGate(ctx, "idle");
    await waitFor(() => state(ctx).session_state === "idle");
    assert.deepEqual([state(ctx).main_turn, kinds(log(ctx), "taken").length], [true, 1]);
    await endsIgnored(ctx, run, asked);
  });
}

test("an interrupt made after a Send now message B was sent during turn A, heeded with A's result and no replay of B, clears B from the interrupt wait, so the host keeps running", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), { dir: "reply", subtype: "interrupt", keep: [1] }, expectUser, awaitGate(ctx, "done"), out(ended()), awaitGate(ctx, "end")], { limits: WATCH });
  await startA(ctx);
  await sendNow(ctx, run, "B");
  assert.deepEqual((await ask(ctx, { cmd: "interrupt" })).result, { still_queued: [userSent(run)[1].uuid] });
  openGate(ctx, "done");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
  assert.equal(kinds(log(ctx), "taken").length, 1);
  await keepsRunning(ctx);
});

test("with the main turn over and a background agent running, an interrupt the idle that follows heeds leaves the host running past the interrupt wait", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), awaitGate(ctx, "idle"), out(turnState("idle")), awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  await ask(ctx, { cmd: "interrupt" });
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  await keepsRunning(ctx);
});

test("an interrupt during the main turn heeded with the main turn's result, while a background agent keeps the session running, leaves the host running past the interrupt wait", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), awaitGate(ctx, "end")], { limits: WATCH });
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1 && state(ctx).main_turn === true);
  await ask(ctx, { cmd: "interrupt" });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result") && state(ctx).main_turn === false);
  assert.deepEqual([state(ctx).session_state, userSent(run).length], ["running", 1]);
  await keepsRunning(ctx);
});

test("with the main turn over and a background agent running, a message sent after an interrupt and a stale idle before its turn leave the host running past the interrupt wait while that turn runs", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), out(turnState("running")), out(turn()), { dir: "replay" }, awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  await ask(ctx, { cmd: "interrupt" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  openGate(ctx, "idle");
  await waitFor(() => kinds(log(ctx), "taken").length === 2 && state(ctx).session_state === "running");
  await keepsRunning(ctx);
});

test("with the main turn over and a background agent running, a second interrupt adds the message sent after the first to the interrupt wait, so the host ends with interrupt-ignored when that message's turn never starts after the stale idle", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await ask(ctx, { cmd: "interrupt" });
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  await endsIgnored(ctx, run, asked);
});

for (const [when, replies, send] of [
  ["just before", [{ dir: "reply", subtype: "interrupt", keep: [1] }], async (ctx) => {
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
    await ask(ctx, { cmd: "interrupt" });
  }],
  ["just after", [], async (ctx) => {
    await ask(ctx, { cmd: "interrupt" });
    assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  }],
]) {
  test(`with the main turn over and a background agent running, a message sent ${when} an interrupt runs a main turn longer than the interrupt wait with the host running, and the background agent that ignores the interrupt still ends the host with interrupt-ignored once that turn's result leaves no main turn`, async (t) => {
    const { ctx, run } = await session(t, (ctx) => [...background(ctx), ...replies, expectUser, awaitGate(ctx, "start"), out(turn()), { dir: "replay" }, awaitGate(ctx, "done"), out(ended()), awaitGate(ctx, "end")], { limits: WATCH });
    await mainTurnEnded(ctx, run);
    await send(ctx);
    openGate(ctx, "start");
    await waitFor(() => kinds(log(ctx), "taken").length === 2 && state(ctx).main_turn === true);
    await keepsRunning(ctx);
    assert.equal(alive(run.record()[0].pid), true);
    openGate(ctx, "done");
    const over = await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.type === "result")[1]);
    await endsIgnored(ctx, run, over.at);
  });
}

test("with the main turn over and a background agent running, an interrupt, a message whose turn's result reports a queued turn that never starts, and a second interrupt end the host with interrupt-ignored", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...background(ctx), expectUser, awaitGate(ctx, "start"), out(turn()), { dir: "replay" }, out(queuedTurn(1)), awaitGate(ctx, "end")], { limits: WATCH });
  await mainTurnEnded(ctx, run);
  await ask(ctx, { cmd: "interrupt" });
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  openGate(ctx, "start");
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.type === "result").length === 2);
  assert.equal(state(ctx).main_turn, true);
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  await endsIgnored(ctx, run, asked);
});

test("after A's idle with no result, taking back the Send now message that made the idle stale ends the main turn, so the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), cancels, expectUser, awaitGate(ctx, "end")]);
  await startA(ctx);
  const late = await sendNow(ctx, run, "B");
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  assert.equal(state(ctx).main_turn, true);
  const after = await takeBack(ctx, late);
  assert.deepEqual([after.main_turn, after.session_state], [false, "idle"]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "next");
});

const waitingPairs = {
  "after A's idle with no result": {
    script: (ctx) => [...turnA(ctx), expectUser, expectUser, awaitGate(ctx, "idle"), out(turnState("idle")), cancels, cancels, expectUser, awaitGate(ctx, "end")],
    async open(ctx, run) {
      await startA(ctx);
      const ids = [await sendNow(ctx, run, "B"), await sendNow(ctx, run, "C")];
      openGate(ctx, "idle");
      await waitFor(() => state(ctx).session_state === "idle");
      return ids;
    },
  },
  "after the main turn's result while a background agent runs": {
    script: (ctx) => [...background(ctx), expectUser, expectUser, cancels, cancels, expectUser, awaitGate(ctx, "end")],
    async open(ctx, run) {
      await mainTurnEnded(ctx, run);
      const first = await ask(ctx, { cmd: "user", text: "B", paths: [], now: false });
      assert.deepEqual(first.result, { state: "sent" });
      return [first.cmd_id, await sendNow(ctx, run, "C")];
    },
  },
};

for (const [window, { script, open }] of Object.entries(waitingPairs)) {
  for (const [order, picks] of [["first sent first", [0, 1]], ["last sent first", [1, 0]]]) {
    test(`${window}, two waiting messages taken back one after the other, ${order}, keep the main turn until the second take-back, which ends it, so the next message goes out at once`, async (t) => {
      const { ctx, run } = await session(t, script);
      const ids = await open(ctx, run);
      assert.equal((await takeBack(ctx, ids[picks[0]])).main_turn, true);
      assert.equal((await takeBack(ctx, ids[picks[1]])).main_turn, false);
      assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
      await waitFor(() => userSent(run).length === 4);
      assert.equal(userSent(run)[3].message.content, "next");
    });
  }
}

test("a Send now message taken back during a running turn does not make the idle with no result that ends the turn stale, so the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), cancels, awaitGate(ctx, "idle"), out(turnState("idle")), expectUser, awaitGate(ctx, "end")]);
  await startA(ctx);
  const late = await sendNow(ctx, run, "B");
  assert.equal((await takeBack(ctx, late)).main_turn, true);
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  assert.equal(state(ctx).main_turn, false);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "next");
});

test("a Send now message never replayed before a later turn state change does not make the idle with no result that follows stale, so the next message goes out at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...turnA(ctx), expectUser, awaitGate(ctx, "step"), out(turnState("requires_action")), out(turnState("running")), awaitGate(ctx, "idle"), out(turnState("idle")), expectUser, awaitGate(ctx, "end")]);
  await startA(ctx);
  await sendNow(ctx, run, "B");
  openGate(ctx, "step");
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.subtype === "session_state_changed").length === 3);
  openGate(ctx, "idle");
  await waitFor(() => state(ctx).session_state === "idle");
  assert.deepEqual([state(ctx).main_turn, kinds(log(ctx), "taken").length], [false, 1]);
  assert.deepEqual((await ask(ctx, { cmd: "user", text: "next", paths: [], now: false })).result, { state: "sent" });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "next");
});

test("pending counts held items and sent ones not yet taken, and refuses a message past 20 items with queue-full", async (t) => {
  const { ctx } = await session(t, (ctx) => [expectUser, out(turn()), awaitGate(ctx, "never")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  for (let index = 0; index < 19; index++) assert.equal((await ask(ctx, { cmd: "user", text: `item ${index}`, paths: [], now: false })).result.state, "queued");
  const full = await ask(ctx, { cmd: "user", text: "one more", paths: [], now: false });
  assert.deepEqual(strip(full), errorAck(full.cmd_id, "user", "queue-full"));
  const now = await ask(ctx, { cmd: "user", text: "one more now", paths: [], now: true });
  assert.equal(now.error, "queue-full");
  assert.equal(lastQueue(ctx).items.length, 19);
});

test("pending text is measured escaped, a message that fills it exactly fits, and one byte more is queue-full", async (t) => {
  const { ctx } = await session(t, (ctx) => [expectUser, out(turn()), awaitGate(ctx, "never")]);
  await ask(ctx, { cmd: "user", text: "go", paths: [], now: false });
  assert.equal((await ask(ctx, { cmd: "user", text: "a".repeat(64 * KIB), paths: [], now: false })).result.state, "queued");
  assert.equal((await ask(ctx, { cmd: "user", text: '"'.repeat(20000), paths: [], now: false })).error, "queue-full");
  assert.equal((await ask(ctx, { cmd: "user", text: "b".repeat(96 * KIB - 64 * KIB - 2), paths: [], now: false })).result.state, "queued");
  assert.equal((await ask(ctx, { cmd: "user", text: "x", paths: [], now: false })).error, "queue-full");
  assert.equal((await ask(ctx, { cmd: "user", text: "x", paths: [], now: true })).error, "queue-full");
});

test("edit replaces a held item's text and paths, counts its new text in place of the old, and refuses sent and unknown items", async (t) => {
  const { ctx } = await session(t, (ctx) => [expectUser, out(turn()), awaitGate(ctx, "never")]);
  const first = await ask(ctx, { cmd: "user", text: "go", paths: [], now: false });
  const other = await ask(ctx, { cmd: "user", text: "a".repeat(60000), paths: [], now: false });
  const held = await ask(ctx, { cmd: "user", text: "a".repeat(30000), paths: [], now: false });
  const file = join(ctx.project, "edit.txt");
  writeFileSync(file, "");
  const edit = (text, paths = []) => ask(ctx, { cmd: "edit", qid: held.cmd_id, text, paths });
  const room = 96 * KIB - 2 - 60000;
  const fits = await edit("b".repeat(room), [file]);
  assert.deepEqual(strip(fits), okAck(fits.cmd_id, "edit", {}));
  assert.deepEqual(lastQueue(ctx).items.map(({ qid, text, paths }) => [qid, text.length, paths]), [[other.cmd_id, 60000, []], [held.cmd_id, room, [file]]]);
  assert.equal((await edit("c".repeat(room + 1))).error, "queue-full");
  assert.equal((await edit("d".repeat(64 * KIB + 1))).error, "too-long");
  assert.deepEqual((await edit("x", [join(ctx.project, "nope")])).paths, [join(ctx.project, "nope")]);
  assert.equal((await ask(ctx, { cmd: "edit", qid: first.cmd_id, text: "x", paths: [] })).error, "already-sent");
  assert.equal((await ask(ctx, { cmd: "edit", qid: randomUUID(), text: "x", paths: [] })).error, "unknown-qid");
  assert.equal(lastQueue(ctx).items[1].text.length, room);
});

test("unqueue removes a held item, and refuses a taken or unknown one", async (t) => {
  const { ctx } = await session(t, (ctx) => busy(ctx));
  const first = await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const held = await ask(ctx, { cmd: "user", text: "held", paths: [], now: false });
  const kept = await ask(ctx, { cmd: "user", text: "kept", paths: [], now: false });
  const removed = await ask(ctx, { cmd: "unqueue", qid: held.cmd_id });
  assert.deepEqual(strip(removed), okAck(removed.cmd_id, "unqueue", { state: "removed" }));
  assert.deepEqual(lastQueue(ctx).items.map((item) => item.qid), [kept.cmd_id]);
  assert.equal((await ask(ctx, { cmd: "unqueue", qid: first.cmd_id })).error, "already-taken");
  assert.equal((await ask(ctx, { cmd: "unqueue", qid: randomUUID() })).error, "unknown-qid");
  assert.equal((await ask(ctx, { cmd: "unqueue", qid: held.cmd_id })).error, "unknown-qid");
});

test("a held item that unqueue removed never reaches Claude Code when the turn ends, and the item kept goes out alone", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), awaitGate(ctx, "after")]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const dropped = await ask(ctx, { cmd: "user", text: "drop me", paths: [], now: false });
  const kept = await ask(ctx, { cmd: "user", text: "keep me", paths: [], now: false });
  assert.equal((await ask(ctx, { cmd: "unqueue", qid: dropped.cmd_id })).result.state, "removed");
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sent").length === 2);
  assert.deepEqual(kinds(log(ctx), "sent")[1].qids, [kept.cmd_id]);
  assert.ok(!JSON.stringify(userSent(run)).includes("drop me"));
});

test("unqueue of a sent message calls cancel_async_message, writes withdrawn when Claude Code drops it, and already-taken when it does not", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true } }, { dir: "reply", subtype: "cancel_async_message", response: { cancelled: false } }]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const dropped = await ask(ctx, { cmd: "user", text: "drop me", paths: [], now: true });
  const kept = await ask(ctx, { cmd: "user", text: "keep me", paths: [], now: true });
  const [, droppedMessage, keptMessage] = await waitFor(() => userSent(run).length === 3 && userSent(run));
  const withdrawnAck = await ask(ctx, { cmd: "unqueue", qid: dropped.cmd_id });
  assert.deepEqual(strip(withdrawnAck), okAck(withdrawnAck.cmd_id, "unqueue", { state: "withdrawn" }));
  assert.deepEqual(strip(kinds(log(ctx), "withdrawn")[0]), { seq: 0, at: 0, kind: "withdrawn", qids: [dropped.cmd_id], uuid: droppedMessage.uuid, requeued: false, context: 0 });
  const takenAck = await ask(ctx, { cmd: "unqueue", qid: kept.cmd_id });
  assert.equal(takenAck.error, "already-taken");
  assert.deepEqual(controlsSent(run, "cancel_async_message"), [{ subtype: "cancel_async_message", message_uuid: droppedMessage.uuid }, { subtype: "cancel_async_message", message_uuid: keptMessage.uuid }]);
  assert.equal(kinds(log(ctx), "withdrawn").length, 1);
});

test("unqueue of one item of a message that carries several puts the other items back at the head of the queue, and they go out with the queue, because no turn started", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), out(ended()), awaitGate(ctx, "after"), { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true } }]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const one = await ask(ctx, { cmd: "user", text: "one", paths: [], now: false });
  const two = await ask(ctx, { cmd: "user", text: "two", paths: [], now: false });
  openGate(ctx, "busy");
  await waitFor(() => kinds(log(ctx), "sent").length === 2);
  const later = await ask(ctx, { cmd: "user", text: "later", paths: [], now: false });
  await ask(ctx, { cmd: "unqueue", qid: one.cmd_id });
  const withdrawn = kinds(log(ctx), "withdrawn")[0];
  assert.deepEqual([withdrawn.qids, withdrawn.requeued], [[one.cmd_id, two.cmd_id], true]);
  const queues = kinds(log(ctx), "queue");
  assert.deepEqual(queues.at(-2).items.map((item) => item.qid), [two.cmd_id, later.cmd_id]);
  assert.deepEqual([queues.at(-1).items, kinds(log(ctx), "sent").at(-1).qids], [[], [two.cmd_id, later.cmd_id]]);
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "two\n\nlater");
});

test("send_now and now: true send one item at once mid-turn and leave the other held items and paused as they were", async (t) => {
  const { ctx, run } = await session(t, (ctx) => busy(ctx));
  const first = await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const held = await ask(ctx, { cmd: "user", text: "held", paths: [], now: false });
  const pushed = await ask(ctx, { cmd: "user", text: "pushed", paths: [], now: false });
  const nowAck = await ask(ctx, { cmd: "send_now", qid: pushed.cmd_id });
  assert.deepEqual(strip(nowAck), okAck(nowAck.cmd_id, "send_now", { state: "sent" }));
  const direct = await ask(ctx, { cmd: "user", text: "direct", paths: [], now: true });
  assert.deepEqual(direct.result, { state: "sent" });
  assert.deepEqual(kinds(log(ctx), "sent").slice(1).map((line) => [line.qids, line.now]), [[[pushed.cmd_id], true], [[direct.cmd_id], true]]);
  await waitFor(() => userSent(run).length === 3);
  assert.deepEqual(userSent(run).slice(1).map((msg) => msg.message.content), ["pushed", "direct"]);
  assert.deepEqual(lastQueue(ctx).items.map((item) => item.qid), [held.cmd_id]);
  assert.equal(lastQueue(ctx).paused, false);
  assert.equal((await ask(ctx, { cmd: "send_now", qid: pushed.cmd_id })).error, "already-sent");
  assert.equal((await ask(ctx, { cmd: "send_now", qid: first.cmd_id })).error, "already-sent");
  assert.equal((await ask(ctx, { cmd: "send_now", qid: randomUUID() })).error, "unknown-qid");
});

test("interrupt pauses the queue, keeps a message Claude Code still holds, and at the result returns the others to the head of the queue", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), { dir: "reply", subtype: "interrupt", keep: [2] }, { dir: "expect", msg: { subtype: "interrupt" } }, out(assistant("partial")), out(ended()), expectUser, { dir: "replay" }, { dir: "replay", nth: 2 }]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const lost = await ask(ctx, { cmd: "user", text: "mid lost", paths: [], now: true });
  const kept = await ask(ctx, { cmd: "user", text: "mid kept", paths: [], now: true });
  const held = await ask(ctx, { cmd: "user", text: "held", paths: [], now: false });
  const [, lostMessage, keptMessage] = await waitFor(() => userSent(run).length === 3 && userSent(run));
  openGate(ctx, "busy");
  const stop = await ask(ctx, { cmd: "interrupt" });
  assert.deepEqual(strip(stop), okAck(stop.cmd_id, "interrupt", { still_queued: [keptMessage.uuid] }));
  assert.deepEqual(controlsSent(run, "interrupt"), [{ subtype: "interrupt" }]);
  const withdrawn = await waitFor(() => kinds(log(ctx), "withdrawn")[0]);
  assert.deepEqual(strip(withdrawn), { seq: 0, at: 0, kind: "withdrawn", qids: [lost.cmd_id], uuid: lostMessage.uuid, requeued: true, context: 0 });
  await waitFor(() => state(ctx).session_state === "idle");
  assert.deepEqual([lastQueue(ctx).paused, lastQueue(ctx).items.map((item) => item.qid)], [true, [lost.cmd_id, held.cmd_id]]);
  assert.equal(kinds(log(ctx), "sent").length, 3);
  const next = await ask(ctx, { cmd: "user", text: "next", paths: [], now: false });
  assert.deepEqual(next.result, { state: "sent" });
  await waitFor(() => kinds(log(ctx), "taken").length === 3);
  assert.deepEqual(kinds(log(ctx), "sent")[3].qids, [lost.cmd_id, held.cmd_id, next.cmd_id]);
  assert.equal(userSent(run)[3].message.content, "mid lost\n\nheld\n\nnext");
  assert.deepEqual(kinds(log(ctx), "taken").slice(1).map((line) => line.qids), [[lost.cmd_id, held.cmd_id, next.cmd_id], [kept.cmd_id]]);
  assert.deepEqual([lastQueue(ctx).paused, lastQueue(ctx).items], [false, []]);
});

test("an interrupt whose turn result comes before Claude Code's answer still returns the lost message to the queue", async (t) => {
  const { ctx } = await session(t, (ctx) => [...busy(ctx), { dir: "reply", subtype: "interrupt", delay: 300 }, { dir: "expect", msg: { subtype: "interrupt" } }, out(ended())]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const lost = await ask(ctx, { cmd: "user", text: "lost", paths: [], now: true });
  openGate(ctx, "busy");
  const stop = await ask(ctx, { cmd: "interrupt" });
  const result = kinds(log(ctx), "sdk").findLast((line) => line.msg.type === "result");
  const withdrawn = await waitFor(() => kinds(log(ctx), "withdrawn")[0]);
  assert.ok(result.seq < stop.seq);
  assert.deepEqual([withdrawn.qids, withdrawn.requeued], [[lost.cmd_id], true]);
  assert.deepEqual([lastQueue(ctx).paused, lastQueue(ctx).items.map((item) => item.qid)], [true, [lost.cmd_id]]);
});

test("a user message after an interrupt, while the turn still runs, is queued and clears paused", async (t) => {
  const { ctx } = await session(t, (ctx) => busy(ctx));
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "interrupt" });
  assert.equal(lastQueue(ctx).paused, true);
  const next = await ask(ctx, { cmd: "user", text: "next", paths: [], now: false });
  assert.deepEqual(next.result, { state: "queued" });
  assert.deepEqual([lastQueue(ctx).paused, lastQueue(ctx).items.map((item) => item.qid)], [false, [next.cmd_id]]);
});

test("a late replay of a withdrawn message recalls the message that sent its items and ! results again, so each reaches Claude Code once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), { dir: "expect", msg: { subtype: "interrupt" } }, out(ended()), expectUser, awaitGate(ctx, "late"), { dir: "replay", nth: 1 }, { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true } }], { env: { PATH: TEST_PATH } });
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "bang", command: "printf ctx" });
  await waitFor(() => state(ctx).pending_context === 1);
  const item = await ask(ctx, { cmd: "user", text: "item", paths: [], now: true });
  openGate(ctx, "busy");
  await ask(ctx, { cmd: "interrupt" });
  await waitFor(() => kinds(log(ctx), "withdrawn").length === 1);
  const other = await ask(ctx, { cmd: "user", text: "other", paths: [], now: false });
  await waitFor(() => userSent(run).length === 3);
  const [, firstCopy, secondCopy] = userSent(run);
  assert.deepEqual(kinds(log(ctx), "sent")[2].qids, [item.cmd_id, other.cmd_id]);
  assert.equal(kinds(log(ctx), "sent")[2].context, 1);
  openGate(ctx, "late");
  const recalled = await waitFor(() => kinds(log(ctx), "withdrawn")[1]);
  assert.deepEqual(strip(kinds(log(ctx), "taken")[1]), { seq: 0, at: 0, kind: "taken", qids: [item.cmd_id], uuid: firstCopy.uuid, replay_uuid: firstCopy.uuid });
  assert.deepEqual(controlsSent(run, "cancel_async_message"), [{ subtype: "cancel_async_message", message_uuid: secondCopy.uuid }]);
  assert.deepEqual(strip(recalled), { seq: 0, at: 0, kind: "withdrawn", qids: [item.cmd_id, other.cmd_id], uuid: secondCopy.uuid, requeued: true, context: 0 });
  assert.deepEqual(lastQueue(ctx).items.map((entry) => entry.qid), [other.cmd_id]);
  await waitFor(() => state(ctx).pending_context === 0);
});

test("a message a second interrupt withdraws while a late replay recalls it never puts the taken item back in the queue", async (t) => {
  const interrupted = { dir: "expect", msg: { subtype: "interrupt" } };
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), interrupted, out(ended()), expectUser, interrupted, awaitGate(ctx, "late"), { dir: "replay", nth: 1 }, { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true }, delay: 300 }, { dir: "expect", msg: { subtype: "cancel_async_message" } }, out(ended()), expectUser]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const x = await ask(ctx, { cmd: "user", text: "X", paths: [], now: true });
  openGate(ctx, "busy");
  await ask(ctx, { cmd: "interrupt" });
  await waitFor(() => kinds(log(ctx), "withdrawn").length === 1);
  const y = await ask(ctx, { cmd: "user", text: "Y", paths: [], now: false });
  await waitFor(() => userSent(run).length === 3);
  assert.deepEqual(kinds(log(ctx), "sent")[2].qids, [x.cmd_id, y.cmd_id]);
  await ask(ctx, { cmd: "interrupt" });
  openGate(ctx, "late");
  const second = await waitFor(() => kinds(log(ctx), "withdrawn")[1]);
  await waitFor(() => controlsSent(run, "cancel_async_message").length === 1);
  await sleep(500);
  assert.deepEqual(kinds(log(ctx), "taken")[1].qids, [x.cmd_id]);
  assert.ok(kinds(log(ctx), "taken")[1].seq < second.seq);
  assert.deepEqual([second.qids, second.requeued], [[x.cmd_id, y.cmd_id], true]);
  assert.equal(kinds(log(ctx), "withdrawn").length, 2);
  assert.deepEqual(lastQueue(ctx).items.map((item) => item.qid), [y.cmd_id]);
  const z = await ask(ctx, { cmd: "user", text: "Z", paths: [], now: false });
  await waitFor(() => userSent(run).length === 4);
  assert.deepEqual(kinds(log(ctx), "sent")[3].qids, [y.cmd_id, z.cmd_id]);
  assert.equal(userSent(run)[3].message.content, "Y\n\nZ");
});

test("unqueue of a message an interrupt's result withdraws while Claude Code answers the cancel removes the item and does not requeue it", async (t) => {
  const { ctx } = await session(t, (ctx) => [...busy(ctx), { dir: "expect", msg: { subtype: "interrupt" } }, { dir: "reply", subtype: "cancel_async_message", response: { cancelled: true }, delay: 300 }, { dir: "expect", msg: { subtype: "cancel_async_message" } }, out(ended())]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const drop = await ask(ctx, { cmd: "user", text: "drop", paths: [], now: true });
  openGate(ctx, "busy");
  await ask(ctx, { cmd: "interrupt" });
  const ack = await ask(ctx, { cmd: "unqueue", qid: drop.cmd_id });
  const withdrawn = kinds(log(ctx), "withdrawn")[0];
  assert.ok(withdrawn.seq < ack.seq);
  assert.deepEqual(strip(ack), okAck(ack.cmd_id, "unqueue", { state: "removed" }));
  assert.deepEqual(lastQueue(ctx).items, []);
  assert.equal((await ask(ctx, { cmd: "send_now", qid: drop.cmd_id })).error, "unknown-qid");
});

test("an error while handling one inbox file writes an error notice, deletes the file, and the next command is still applied", async (t) => {
  const { ctx } = await session(t, []);
  const inbox = join(folder(ctx), "in");
  const id = randomUUID();
  const name = `0000000000001-soon-${id}.json`;
  mkdirSync(join(inbox, `${name}.bad`));
  command(ctx, { cmd: "interrupt" }, { id, name });
  const next = await ask(ctx, { cmd: "set_max_thinking_tokens", tokens: 1 });
  assert.equal(next.ok, true);
  const notice = kinds(log(ctx), "notice").find((line) => line.level === "error");
  assert.deepEqual([notice.source, notice.text.includes(name)], ["host", true]);
  assert.deepEqual(readdirSync(inbox), [`${name}.bad`]);
});

test("a file with a bad name that does not parse goes to .bad at once with bad-command", async (t) => {
  const { ctx } = await session(t, []);
  const name = `later-${randomUUID()}.json`;
  const begun = Date.now();
  command(ctx, {}, { name, text: "{half" });
  const ack = await waitFor(() => kinds(log(ctx), "ack")[0]);
  assert.ok(Date.now() - begun < 2000);
  assert.deepEqual(strip(ack), { seq: 0, at: 0, kind: "ack", cmd_id: null, cmd: null, from: null, ok: false, error: "bad-command", message: null, paths: null });
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), [`${name}.bad`]);
});

test("a ! result rides the next message as context, comes back on withdrawn, and leaves the held context when a late replay takes its message", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx), { dir: "expect", msg: { subtype: "interrupt" } }, out(ended()), awaitGate(ctx, "late"), { dir: "replay", nth: 1 }, expectUser], { env: { PATH: TEST_PATH } });
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  await ask(ctx, { cmd: "bang", command: "printf out; printf err >&2" });
  await waitFor(() => state(ctx).pending_context === 1);
  const mid = await ask(ctx, { cmd: "user", text: "mid", paths: [], now: true });
  await waitFor(() => userSent(run).length === 2);
  assert.deepEqual(userSent(run)[1].message.content, [{ type: "text", text: "<bash-input>printf out; printf err >&2</bash-input>\n<bash-stdout>out</bash-stdout><bash-stderr>err</bash-stderr>" }, { type: "text", text: "mid" }]);
  assert.equal(kinds(log(ctx), "sent")[1].context, 1);
  assert.equal(state(ctx).pending_context, 0);
  openGate(ctx, "busy");
  await ask(ctx, { cmd: "interrupt" });
  const withdrawn = await waitFor(() => kinds(log(ctx), "withdrawn")[0]);
  assert.deepEqual([withdrawn.qids, withdrawn.requeued, withdrawn.context], [[mid.cmd_id], true, 1]);
  await waitFor(() => state(ctx).pending_context === 1);
  openGate(ctx, "late");
  const late = await waitFor(() => kinds(log(ctx), "taken")[1]);
  assert.deepEqual([late.qids, late.uuid], [[mid.cmd_id], userSent(run)[1].uuid]);
  await waitFor(() => state(ctx).pending_context === 0);
  assert.deepEqual(lastQueue(ctx).items, []);
  await ask(ctx, { cmd: "user", text: "after", paths: [], now: false });
  await waitFor(() => userSent(run).length === 3);
  assert.equal(userSent(run)[2].message.content, "after");
  assert.equal(kinds(log(ctx), "sent")[2].context, 0);
});

test("a ! line runs in the session's folder with the child environment, keeps the newest output within its bound, and holds a second line until the first ends", async (t) => {
  const { ctx } = await session(t, [], { env: { PATH: TEST_PATH, HC_TERMINAL_ID: "leak" } });
  const script = 'sleep 1; pwd; echo "${HC_TERMINAL_ID:-none}"; i=0; while [ $i -lt 3000 ]; do printf aaaaaaaaaa >&2; i=$((i+1)); done; exit 3';
  const first = await ask(ctx, { cmd: "bang", command: script });
  const second = await ask(ctx, { cmd: "bang", command: "printf second" });
  assert.deepEqual([strip(first), strip(second)], [okAck(first.cmd_id, "bang", { state: "running" }), okAck(second.cmd_id, "bang", { state: "waiting" })]);
  const results = await waitFor(() => kinds(log(ctx), "bang_result").length === 2 && kinds(log(ctx), "bang_result"));
  assert.deepEqual(kinds(log(ctx), "bang").map(strip), [{ seq: 0, at: 0, kind: "bang", qid: first.cmd_id, command: script }, { seq: 0, at: 0, kind: "bang", qid: second.cmd_id, command: "printf second" }]);
  const [one, two] = results;
  assert.deepEqual({ ...strip(one), duration_ms: typeof one.duration_ms, stderr: one.stderr.length }, { seq: 0, at: 0, kind: "bang_result", qid: first.cmd_id, code: 3, signal: null, stdout: `${ctx.project}\nnone\n`, stderr: 24 * KIB, stdout_cut: 0, stderr_cut: 30000 - 24 * KIB, timed_out: false, duration_ms: "number" });
  assert.deepEqual([two.stdout, two.code], ["second", 0]);
  assert.ok(kinds(log(ctx), "bang")[1].seq > one.seq);
  assert.equal(state(ctx).pending_context, 2);
  assert.deepEqual(state(ctx).bangs, []);
  assert.equal((await ask(ctx, { cmd: "bang", command: "x".repeat(16 * KIB + 1) })).error, "too-long");
});

test("interrupt stops a running ! line, and state.json lists the line while it runs", async (t) => {
  const { ctx, run } = await session(t, [], { env: { PATH: TEST_PATH } });
  const bang = await ask(ctx, { cmd: "bang", command: "sleep 30" });
  const running = await waitFor(() => state(ctx).bangs[0]);
  assert.deepEqual({ ...running, at: typeof running.at }, { qid: bang.cmd_id, command: "sleep 30", at: "number" });
  await ask(ctx, { cmd: "interrupt" });
  const result = await waitFor(() => kinds(log(ctx), "bang_result")[0]);
  assert.deepEqual([result.code, result.signal, result.timed_out], [null, "SIGKILL", false]);
  assert.deepEqual(controlsSent(run, "interrupt").length, 1);
  assert.deepEqual(lastQueue(ctx).paused, true);
});

const PERMISSION = fixture("bash").filter(isRequest)[0].msg;
const QUESTION = fixture("ask").find(isRequest).msg;
const requestOf = (base, request = {}) => ({ ...base, request_id: randomUUID(), request: { ...base.request, ...request } });
const opened = (ctx) => waitFor(() => kinds(log(ctx), "request").at(-1));

test("a permission request is logged with its fields, listed in state.json, and blocks the session until answered", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx } = await session(t, [out(turnState("running")), out(turn()), out(turnState("requires_action")), out(request), out(assistant("after"))]);
  const line = await opened(ctx);
  const raw = request.request;
  assert.deepEqual(strip(line), { seq: 0, at: 0, kind: "request", request_id: request.request_id, type: "permission", tool_name: "Bash", display_name: "Bash", input: raw.input, description: raw.description, suggestions: raw.permission_suggestions, blocked_path: raw.blocked_path, tool_use_id: raw.tool_use_id, parent_tool_use_id: null, agent_id: null, decision_reason_type: null });
  await waitFor(() => state(ctx).session_state === "requires_action");
  const { kind, ...listed } = line;
  assert.deepEqual(state(ctx).requests, [listed]);
});

test("an open request leaves session_state as Claude Code last reported it", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx } = await session(t, [out(turnState("running")), out(turn()), { ...out(request), open: true }]);
  await waitFor(() => state(ctx).requests.length === 1);
  await sleep(200);
  assert.equal(state(ctx).session_state, "running");
});

test("a sub-agent's request names its agent and the Agent call it runs under", async (t) => {
  const lines = fixture("subagent").filter((line) => line.dir !== "exit");
  const index = lines.findIndex(isRequest);
  const ctx = setup(t);
  start(ctx, ["run", "--id", ID], { wire: wire(ctx, lines.slice(0, index + 1)), hold: true });
  const line = await opened(ctx);
  const caller = lines.slice(0, index).findLast((entry) => entry.msg?.type === "assistant" && entry.msg.message.content.some((block) => block.id === line.tool_use_id)).msg;
  assert.deepEqual([line.agent_id, line.parent_tool_use_id, line.decision_reason_type], [lines[index].msg.request.agent_id, caller.parent_tool_use_id, "subcommandResults"]);
  assert.notEqual(line.parent_tool_use_id, null);
});

test("allow returns the request's input, writes answered, closes the request, and a second answer gets already-answered", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx, run } = await session(t, [out(turnState("running")), out(turn()), out(turnState("requires_action")), out(request), out(turnState("running")), out(assistant("after"))]);
  await opened(ctx);
  const first = await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" });
  const second = await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "deny" });
  assert.deepEqual(strip(first), okAck(first.cmd_id, "answer", {}));
  assert.deepEqual(strip(second), errorAck(second.cmd_id, "answer", "already-answered"));
  assert.deepEqual(strip(kinds(log(ctx), "answered")[0]), { seq: 0, at: 0, kind: "answered", request_id: request.request_id, behavior: "allow", always: false, rules: [], interrupt: false, by: first.cmd_id });
  const [decision] = await decided(run, 1);
  await sleep(200);
  assert.equal(decisions(run).length, 1);
  assert.deepEqual([decision.request_id, decision.response.behavior, decision.response.updatedInput, "updatedPermissions" in decision.response], [request.request_id, "allow", request.request.input, false]);
  await waitFor(() => state(ctx).session_state === "running");
  assert.deepEqual(state(ctx).requests, []);
});

test("always allow sends only the allow rules, each set to the project's local settings, and lists them in answered", async (t) => {
  const suggestions = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "touch always.txt" }], behavior: "allow", destination: "userSettings" }, { type: "addRules", rules: [{ toolName: "Read" }], behavior: "allow", destination: "session" }, { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm -rf" }], behavior: "deny", destination: "localSettings" }, { type: "addDirectories", directories: ["/elsewhere"], destination: "session" }, { type: "setMode", mode: "acceptEdits", destination: "session" }];
  const request = requestOf(PERMISSION, { permission_suggestions: suggestions });
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  await opened(ctx);
  const ack = await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow", always: true });
  assert.equal(ack.ok, true);
  const [decision] = await decided(run, 1);
  assert.deepEqual(decision.response.updatedPermissions, [{ ...suggestions[0], destination: "localSettings" }, { ...suggestions[1], destination: "localSettings" }]);
  assert.deepEqual(decision.response.updatedInput, request.request.input);
  const answered = kinds(log(ctx), "answered")[0];
  assert.deepEqual([answered.always, answered.rules], [true, ["Bash(touch always.txt)", "Read"]]);
  assert.deepEqual(readdirSync(ctx.home), []);
  assert.deepEqual(readdirSync(ctx.project), []);
});

test("always allow on a suggestion with a null or malformed rule still answers, closes the request, and lists the rules raw", async (t) => {
  const suggestions = [{ type: "addRules", rules: [null], behavior: "allow", destination: "session" }, { type: "addRules", rules: [{}, { toolName: 3 }, { toolName: "Bash", ruleContent: 4 }, { toolName: "Bash", ruleContent: "ls" }], behavior: "allow", destination: "session" }, { type: "addRules", rules: "Bash", behavior: "allow", destination: "session" }];
  const request = requestOf(PERMISSION, { permission_suggestions: suggestions });
  const { ctx, run } = await session(t, [out(turnState("running")), out(turn()), out(turnState("requires_action")), out(request), out(turnState("running"))]);
  await opened(ctx);
  const ack = await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow", always: true });
  assert.equal(ack.ok, true);
  const [decision] = await decided(run, 1);
  assert.deepEqual(decision.response.updatedPermissions, suggestions.map((suggestion) => ({ ...suggestion, destination: "localSettings" })));
  const answered = kinds(log(ctx), "answered")[0];
  assert.deepEqual([answered.always, answered.rules], [true, ["null", "{}", "{\"toolName\":3}", "{\"toolName\":\"Bash\",\"ruleContent\":4}", "Bash(ls)", "\"Bash\""]]);
  await waitFor(() => state(ctx).session_state === "running");
  assert.deepEqual(state(ctx).requests, []);
  assert.equal((await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "deny" })).error, "already-answered");
});

test("always allow on a suggestion with no rules key lists nothing for it in answered", async (t) => {
  const suggestions = [{ type: "addRules", behavior: "allow", destination: "session" }, { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls" }], behavior: "allow", destination: "session" }];
  const request = requestOf(PERMISSION, { permission_suggestions: suggestions });
  const { ctx, run } = await session(t, [out(turnState("running")), out(turn()), out(turnState("requires_action")), out(request), out(turnState("running"))]);
  await opened(ctx);
  assert.equal((await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow", always: true })).ok, true);
  await decided(run, 1);
  assert.deepEqual(kinds(log(ctx), "answered")[0].rules, ["Bash(ls)"]);
  await waitFor(() => state(ctx).session_state === "running");
  assert.deepEqual(state(ctx).requests, []);
});

test("always allow on a request with no allow rule gets no-rule, and the request stays open for a deny", async (t) => {
  const request = requestOf(PERMISSION, { permission_suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] });
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  await opened(ctx);
  assert.equal((await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow", always: true })).error, "no-rule");
  assert.deepEqual(decisions(run), []);
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "deny" });
  assert.deepEqual((await decided(run, 1))[0].response, { behavior: "deny", message: "The user denied this in agent chat.", toolUseID: request.request.tool_use_id });
});

test("deny passes the user's note framed as the user's, a deny with no note gets the default, and deny with interrupt asks Claude Code to end the turn", async (t) => {
  const first = requestOf(PERMISSION);
  const second = requestOf(PERMISSION);
  const { ctx, run } = await session(t, [out(turn()), out(first), out(second)]);
  await opened(ctx);
  await ask(ctx, { cmd: "answer", request_id: first.request_id, behavior: "deny", message: "Not that file." });
  await waitFor(() => kinds(log(ctx), "request").length === 2);
  const stop = await ask(ctx, { cmd: "answer", request_id: second.request_id, behavior: "deny", message: "", interrupt: true });
  assert.deepEqual((await decided(run, 2)).map((response) => response.response), [{ behavior: "deny", message: "The user denied this in agent chat, with this note: Not that file.", toolUseID: first.request.tool_use_id }, { behavior: "deny", message: "The user denied this in agent chat.", interrupt: true, toolUseID: second.request.tool_use_id }]);
  assert.deepEqual(kinds(log(ctx), "answered").map((line) => [line.behavior, line.interrupt, line.by]), [["deny", false, kinds(log(ctx), "ack")[0].cmd_id], ["deny", true, stop.cmd_id]]);
});

test("a malformed answer to a permission gets bad-answer and leaves the request open", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  await opened(ctx);
  const id = request.request_id;
  for (const body of [{ behavior: "allow", answers: {} }, { behavior: "maybe" }, {}, { behavior: "allow", message: "no" }, { behavior: "allow", interrupt: true }, { behavior: "deny", always: true }, { behavior: "deny", message: "x".repeat(8 * KIB + 1) }, { behavior: "deny", interrupt: "yes" }, { behavior: "allow", always: "yes" }]) {
    const ack = await ask(ctx, { cmd: "answer", request_id: id, ...body });
    assert.deepEqual(strip(ack), errorAck(ack.cmd_id, "answer", "bad-answer"), JSON.stringify(body));
  }
  assert.deepEqual(decisions(run), []);
  assert.equal(state(ctx).requests.length, 1);
  assert.equal((await ask(ctx, { cmd: "answer", request_id: id, behavior: "deny", message: "x".repeat(8 * KIB) })).ok, true);
});

test("a question's answers become updatedInput with the questions, and annotations when given", async (t) => {
  const request = requestOf(QUESTION);
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  const line = await opened(ctx);
  assert.deepEqual([line.type, line.suggestions, line.description, line.blocked_path], ["question", null, null, null]);
  const text = QUESTION.request.input.questions[0].question;
  const ack = await ask(ctx, { cmd: "answer", request_id: request.request_id, answers: { [text]: "Blue" }, annotations: { [text]: { notes: "Deep blue." } } });
  assert.equal(ack.ok, true);
  assert.deepEqual((await decided(run, 1))[0].response, { behavior: "allow", updatedInput: { questions: QUESTION.request.input.questions, answers: { [text]: "Blue" }, annotations: { [text]: { notes: "Deep blue." } } }, toolUseID: QUESTION.request.tool_use_id });
  assert.deepEqual(strip(kinds(log(ctx), "answered")[0]), { seq: 0, at: 0, kind: "answered", request_id: request.request_id, behavior: "allow", always: false, rules: [], interrupt: false, by: ack.cmd_id });
});

test("a question denied with a message and interrupt passes both on", async (t) => {
  const request = requestOf(QUESTION);
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  await opened(ctx);
  const ack = await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "deny", message: "Stop asking.", interrupt: true });
  assert.equal(ack.ok, true);
  assert.deepEqual((await decided(run, 1))[0].response, { behavior: "deny", message: "The user denied this in agent chat, with this note: Stop asking.", interrupt: true, toolUseID: QUESTION.request.tool_use_id });
  assert.deepEqual([kinds(log(ctx), "answered")[0].behavior, kinds(log(ctx), "answered")[0].interrupt], ["deny", true]);
});

test("a malformed answer to a question gets bad-answer, and a cancel denies it", async (t) => {
  const request = requestOf(QUESTION);
  const { ctx, run } = await session(t, [out(turn()), out(request)]);
  await opened(ctx);
  const text = QUESTION.request.input.questions[0].question;
  for (const body of [{ answers: { [text]: "Blue" }, always: true }, { behavior: "allow" }, {}, { answers: {} }, { answers: { [text]: "" } }, { answers: { [text]: "Blue", Extra: "x" } }, { answers: { [text]: "Blue" }, behavior: "allow" }, { answers: { [text]: "Blue" }, annotations: { Other: { notes: "x" } } }, { answers: { [text]: "Blue" }, annotations: { [text]: { color: "x" } } }, { behavior: "deny", annotations: { [text]: { notes: "x" } } }]) {
    assert.equal((await ask(ctx, { cmd: "answer", request_id: request.request_id, ...body })).error, "bad-answer", JSON.stringify(body));
  }
  assert.deepEqual(decisions(run), []);
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "deny" });
  assert.deepEqual((await decided(run, 1))[0].response, { behavior: "deny", message: "The user denied this in agent chat.", toolUseID: QUESTION.request.tool_use_id });
});

test("an answer to a withdrawn request gets withdrawn, and one to an id never seen gets unknown-request", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx } = await session(t, [out(turn()), { ...out(request), withdraw: true }]);
  const cancelled = await waitFor(() => kinds(log(ctx), "cancelled")[0]);
  assert.deepEqual(strip(cancelled), { seq: 0, at: 0, kind: "cancelled", request_id: request.request_id, reason: "withdrawn" });
  assert.equal((await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" })).error, "withdrawn");
  assert.equal((await ask(ctx, { cmd: "answer", request_id: randomUUID(), behavior: "allow" })).error, "unknown-request");
});

test("open requests that would pass the state bound are listed as stubs, the largest first, until state.json fits", async (t) => {
  const inputOf = (size) => Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`part${index}`, "x".repeat(size)]));
  const requests = [30, 30, 31, 30, 30].map((size, index) => requestOf(PERMISSION, { input: inputOf(size * KIB), tool_use_id: `toolu_${index}` }));
  const { ctx } = await session(t, [out(turn()), ...requests.map((request) => ({ ...out(request), open: true }))]);
  await waitFor(() => state(ctx).requests.length === 5);
  const listed = state(ctx).requests;
  const large = kinds(log(ctx), "request").find((line) => line.request_id === requests[2].request_id);
  assert.deepEqual(listed[2], { request_id: requests[2].request_id, type: "permission", tool_name: "Bash", tool_use_id: "toolu_2", agent_id: null, seq: large.seq, stub: true });
  assert.deepEqual(listed.filter((request) => request.stub).length, 1);
  assert.ok(kinds(log(ctx), "request").every((line) => !line.dropped));
  assert.ok(bytes(readFileSync(join(folder(ctx), "state.json"), "utf8")) <= LIMITS.state);
});

test("stop ends the run with no ack, cancels open requests, lists the held items as unsent, and a command behind it gets ended", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...busy(ctx)]);
  await ask(ctx, { cmd: "user", text: "first", paths: [], now: false });
  const held = await ask(ctx, { cmd: "user", text: "held", paths: ["/"], now: false });
  const stopId = command(ctx, { cmd: "stop", protocol: 99 });
  const behind = command(ctx, { cmd: "user", text: "too late", paths: [], now: false });
  const result = await run.done;
  const lines = log(ctx);
  assert.equal(result.code, 0);
  assert.deepEqual(strip(kinds(lines, "ack").find((line) => line.cmd_id === behind)), errorAck(behind, "user", "ended"));
  assert.equal(kinds(lines, "ack").some((line) => line.cmd_id === stopId), false);
  const exit = lines.at(-1);
  assert.deepEqual([exit.kind, exit.reason, exit.code, exit.unsent], ["exit", "stopped", 0, [{ qid: held.cmd_id, text: "held", paths: ["/"] }]]);
  assert.deepEqual(state(ctx).ended.unsent, exit.unsent);
  assert.deepEqual(state(ctx).queue.items, []);
  assert.deepEqual(readdirSync(join(folder(ctx), "in")), []);
  assert.equal(reports(result.stdout).at(-1), CLEAR);
});

test("an open request at the end of the run is cancelled with host-ended before the exit line", async (t) => {
  const request = requestOf(PERMISSION);
  const { ctx, run } = await session(t, [out(turnState("running")), out(turn()), out(turnState("requires_action")), out(request)]);
  await opened(ctx);
  command(ctx, { cmd: "stop" });
  const result = await run.done;
  const lines = log(ctx);
  assert.deepEqual(lines.slice(-2).map((line) => [line.kind, line.request_id ?? null, line.reason]), [["cancelled", request.request_id, "host-ended"], ["exit", null, "stopped"]]);
  assert.deepEqual(state(ctx).requests, []);
  assert.deepEqual(reports(result.stdout).slice(-2), [report("blocked", { kind: "permission", msg: `Bash: ${PERMISSION.request.input.command}` }), CLEAR]);
});

test("set_model sends Claude Code's set_model and acks the model it reports, which state.json takes", async (t) => {
  const { ctx, run } = await session(t, [{ dir: "reply", subtype: "set_model", response: { model: "claude-haiku-5-5" } }, { dir: "reply", subtype: "set_model", error: "Unknown model: nope" }]);
  const ack = await ask(ctx, { cmd: "set_model", model: "haiku" });
  assert.deepEqual(strip(ack), okAck(ack.cmd_id, "set_model", { model: "claude-haiku-5-5" }));
  await waitFor(() => state(ctx).model === "claude-haiku-5-5");
  const failed = await ask(ctx, { cmd: "set_model", model: null });
  assert.deepEqual({ ...strip(failed), message: failed.message.includes("Unknown model: nope") }, { ...errorAck(failed.cmd_id, "set_model", "claude"), message: true });
  assert.deepEqual(controlsSent(run, "set_model"), [{ subtype: "set_model", model: "haiku" }, { subtype: "set_model" }]);
});

test("set_permission_mode and set_max_thinking_tokens call Claude Code's controls and ack their results", async (t) => {
  const { ctx, run } = await session(t, [{ dir: "reply", subtype: "set_permission_mode", response: { mode: "acceptEdits" } }]);
  const mode = await ask(ctx, { cmd: "set_permission_mode", mode: "acceptEdits" });
  assert.deepEqual(strip(mode), okAck(mode.cmd_id, "set_permission_mode", { mode: "acceptEdits" }));
  await waitFor(() => state(ctx).permission_mode === "acceptEdits");
  const tokens = await ask(ctx, { cmd: "set_max_thinking_tokens", tokens: 2048 });
  const none = await ask(ctx, { cmd: "set_max_thinking_tokens", tokens: null });
  assert.deepEqual([tokens.result, none.result], [{}, {}]);
  assert.deepEqual(controlsSent(run, "set_max_thinking_tokens").map((request) => request.max_thinking_tokens), [2048, null]);
  assert.deepEqual(controlsSent(run, "set_permission_mode").map((request) => request.mode), ["acceptEdits"]);
});

const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];

test("set_effort applies Claude Code's effortLevel flag setting for each level and null, acks it, and records it in state.json, which a refusal leaves alone", async (t) => {
  const { ctx, run } = await session(t, [...EFFORT_LEVELS.map(() => ({ dir: "reply", subtype: "apply_flag_settings" })), { dir: "reply", subtype: "apply_flag_settings", error: "Effort not supported" }]);
  assert.equal(state(ctx).effort, null);
  for (const effort of EFFORT_LEVELS) {
    const ack = await ask(ctx, { cmd: "set_effort", effort });
    assert.deepEqual(strip(ack), okAck(ack.cmd_id, "set_effort", { effort }));
    await waitFor(() => state(ctx).effort === effort);
  }
  const failed = await ask(ctx, { cmd: "set_effort", effort: "low" });
  assert.deepEqual({ ...strip(failed), message: failed.message.includes("Effort not supported") }, { ...errorAck(failed.cmd_id, "set_effort", "claude"), message: true });
  assert.equal(state(ctx).effort, "max");
  const reset = await ask(ctx, { cmd: "set_effort", effort: null });
  assert.deepEqual(strip(reset), okAck(reset.cmd_id, "set_effort", { effort: null }));
  await waitFor(() => state(ctx).effort === null);
  assert.deepEqual(controlsSent(run, "apply_flag_settings").map((request) => request.settings), [...EFFORT_LEVELS, "low", null].map((effortLevel) => ({ effortLevel })));
});

test("a second run starts with effort null in state.json, after the first run set a level", async (t) => {
  const { ctx, run } = await session(t, []);
  await ask(ctx, { cmd: "set_effort", effort: "max" });
  await waitFor(() => state(ctx).effort === "max");
  command(ctx, { cmd: "stop" });
  await run.done;
  assert.equal(state(ctx).effort, "max");
  start(ctx, ["run", "--id", ID, "--resume"], { wire: custom(ctx, []), hold: true });
  await waitFor(() => state(ctx).run === 2 && log(ctx)[0].run === 2 && kinds(log(ctx), "initialize").length === 1);
  assert.equal(state(ctx).effort, null);
});

function sendCommand(ctx, args) {
  const result = spawnSync(process.execPath, [ctx.host, "send", ...args], { env: { PATH: NODE_DIR, HOME: ctx.home }, encoding: "utf8" });
  return { code: result.status, out: JSON.parse(result.stdout) };
}

test("send writes the command into the inbox, adding id, at and protocol, and the host applies it", async (t) => {
  const { ctx } = await session(t, [expectUser]);
  const text = JSON.stringify({ cmd: "user", text: "über the wire", paths: [], now: false, from: "remote-copy" });
  const cut = text.indexOf("über") + 1;
  const sent = sendCommand(ctx, ["--id", ID, text.slice(0, cut), text.slice(cut)]);
  assert.equal(sent.code, 0);
  assert.deepEqual(Object.keys(sent.out), ["ok", "id"]);
  assert.match(sent.out.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const ack = await acked(ctx, sent.out.id);
  assert.deepEqual([ack.cmd, ack.from, ack.ok, ack.result], ["user", "remote-copy", true, { state: "sent" }]);
});

test("send keeps a given id, names the file after it, and writes it private", async (t) => {
  const ctx = setup(t);
  const inbox = join(ctx.hosts, ID, "in");
  mkdirSync(inbox, { recursive: true });
  const id = randomUUID();
  const sent = sendCommand(ctx, ["--id", ID, JSON.stringify({ cmd: "interrupt", id })]);
  assert.deepEqual(sent, { code: 0, out: { ok: true, id } });
  const [name, ...rest] = readdirSync(inbox);
  assert.deepEqual(rest, []);
  assert.match(name, new RegExp(`^\\d{13}-${id}\\.json$`));
  const written = readJson(join(inbox, name));
  assert.deepEqual({ ...written, at: typeof written.at }, { cmd: "interrupt", id, at: "number", protocol: 1 });
  assert.equal(String(written.at).padStart(13, "0"), name.slice(0, 13));
  assert.equal(mode(join(inbox, name)), 0o600);
});

test("a send tried again with the same id writes a second file, and the host applies the command once", async (t) => {
  const { ctx, run } = await session(t, [expectUser, out(turn()), { dir: "replay" }]);
  const id = randomUUID();
  const text = JSON.stringify({ cmd: "user", id, text: "Sent twice over a bad link.", paths: [], now: false, from: "remote-copy" });
  assert.deepEqual(sendCommand(ctx, ["--id", ID, text]), { code: 0, out: { ok: true, id } });
  await sleep(2);
  assert.deepEqual(sendCommand(ctx, ["--id", ID, text]), { code: 0, out: { ok: true, id } });
  const acks = await waitFor(() => kinds(log(ctx), "ack").length === 2 && kinds(log(ctx), "ack"));
  assert.deepEqual(acks.map((ack) => [ack.cmd_id, ack.ok, ack.result]), [[id, true, { state: "sent" }], [id, true, { state: "sent" }]]);
  assert.equal(userSent(run).length, 1);
});

test("send refuses bad arguments and commands with code 2, a missing host with 3, and an ended host with 4, writing nothing", async (t) => {
  const ctx = setup(t);
  const bad = { code: 2, out: { ok: false, error: "bad-command" } };
  for (const args of [[], ["--id", ID], ["--id", "ABC", '{"cmd":"interrupt"}'], [ID, '{"cmd":"interrupt"}'], ["--id", ID, "{not json"], ["--id", ID, '{"text":"x"}'], ["--id", ID, '["cmd"]'], ["--id", ID, '{"cmd":"user","id":"nope"}'], ["--id", ID, '{"cmd":7}']]) assert.deepEqual(sendCommand(ctx, args), bad, JSON.stringify(args));
  assert.deepEqual(sendCommand(ctx, ["--id", ID, '{"cmd":"interrupt"}']), { code: 3, out: { ok: false, error: "no-host" } });
  mkdirSync(join(ctx.hosts, ID, "in"), { recursive: true });
  writeFileSync(join(ctx.hosts, ID, "state.json"), JSON.stringify({ ended: { at: 1, code: 0, reason: "stopped", unsent: [] } }));
  assert.deepEqual(sendCommand(ctx, ["--id", ID, '{"cmd":"interrupt"}']), { code: 4, out: { ok: false, error: "ended" } });
  assert.deepEqual(readdirSync(join(ctx.hosts, ID, "in")), []);
});

test("the first prompt becomes the report's title, an open question wins over a permission, each blocked report carries its request, and lines that change nothing write no report", async (t) => {
  const prompt = `Fix the\n  login bug ${"x".repeat(LIMITS.statusTitle)}`;
  const long = `touch ${"y".repeat(LIMITS.statusMessage)}`;
  const permission = requestOf(PERMISSION, { input: { ...PERMISSION.request.input, command: long } });
  const question = requestOf(QUESTION);
  const status = { type: "system", subtype: "status", status: null, permissionMode: "acceptEdits", uuid: randomUUID(), session_id: SESSION };
  const answered = { dir: "expect", msg: { type: "control_response" } };
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, out(assistant("one")), out(status), out(assistant("two")), out(turnState("requires_action")), { dir: "pause", ms: 100 }, { ...out(permission), open: true }, out(question), answered, answered, out(turnState("running")), awaitGate(ctx, "end"), out(ended()), out(turnState("idle")), expectUser, out(turnState("running"))]);
  const title = `Fix the login bug ${"x".repeat(LIMITS.statusTitle)}`.slice(0, LIMITS.statusTitle);
  const working = report("working", { title });
  const onPermission = report("blocked", { kind: "permission", title, msg: `Bash: ${long}`.slice(0, LIMITS.statusMessage) });
  const onQuestion = report("blocked", { kind: "question", title, msg: QUESTION.request.input.questions[0].question });
  await ask(ctx, { cmd: "user", text: prompt, paths: [], now: false });
  await waitFor(() => reports(run.stdout()).at(-1) === onQuestion);
  await ask(ctx, { cmd: "answer", request_id: question.request_id, answers: { [QUESTION.request.input.questions[0].question]: "Red" } });
  await waitFor(() => reports(run.stdout()).at(-1) === onPermission);
  await ask(ctx, { cmd: "answer", request_id: permission.request_id, behavior: "allow" });
  await waitFor(() => reports(run.stdout()).at(-1) === working);
  openGate(ctx, "end");
  await waitFor(() => state(ctx).session_state === "idle");
  await ask(ctx, { cmd: "user", text: "A second prompt", paths: [], now: true });
  await waitFor(() => state(ctx).session_state === "running");
  command(ctx, { cmd: "stop" });
  const result = await run.done;
  const waiting = report("blocked", { title });
  assert.deepEqual(reports(result.stdout), [report("idle"), report("idle", { title }), working, waiting, onPermission, onQuestion, onPermission, waiting, working, report("idle", { title }), working, CLEAR]);
  assert.equal(readable(result.stdout).length, log(ctx).length);
});

test("a blocked report's message names the tool with its command, else its file, else its description, and a question with no questions carries no message", async (t) => {
  const ctx = setup(t);
  const asking = (request) => ({ ...out(requestOf(PERMISSION, request)), withdraw: true });
  const requests = [
    asking({ tool_name: "Edit", display_name: "Edit", input: { file_path: "/work/a.txt", old_string: "a", new_string: "b" }, description: "Change a to b" }),
    asking({ tool_name: "WebFetch", display_name: "Fetch", input: { url: "https://example.com" }, description: "Fetch the page" }),
    asking({ tool_name: "Read", display_name: "Read", input: {}, description: null }),
    { ...out(requestOf(QUESTION, { input: {} })), withdraw: true },
  ];
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [turnState("running"), turn(), ...requests.flatMap((request) => [turnState("requires_action"), { dir: "pause", ms: 100 }, request, turnState("running")]), ended(), turnState("idle")]) });
  assert.deepEqual(reports(result.stdout).filter((line) => line.includes(":kind=")), [report("blocked", { kind: "permission", msg: "Edit: /work/a.txt" }), report("blocked", { kind: "permission", msg: "Fetch: Fetch the page" }), report("blocked", { kind: "permission", msg: "Read" }), report("blocked", { kind: "question" })]);
  assert.deepEqual([reports(result.stdout).at(-2), reports(result.stdout).at(-1)], [report("idle"), CLEAR]);
});

test("a blank first prompt keeps the folder as the title, and the next prompt with text names it", async (t) => {
  const { ctx, run } = await session(t, [expectUser, out(turnState("running")), out(turn()), out(ended()), out(turnState("idle")), expectUser, out(turnState("running")), out(turn())]);
  await ask(ctx, { cmd: "user", text: "  \n ", paths: [], now: false });
  await waitFor(() => state(ctx).session_state === "idle" && kinds(log(ctx), "sdk").length === 4);
  await ask(ctx, { cmd: "user", text: "Real work", paths: [], now: false });
  await waitFor(() => reports(run.stdout()).at(-1) === report("working", { title: "Real work" }));
  assert.deepEqual(reports(run.stdout()), [report("idle"), report("working"), report("idle"), report("idle", { title: "Real work" }), report("working", { title: "Real work" })]);
});

const FAMILY = "👩‍👩‍👧‍👦";
const fieldText = (field) => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(field.slice(field.indexOf("=") + 1), "base64"));
const fieldBytes = (field) => Buffer.from(field.slice(field.indexOf("=") + 1), "base64");
const reportField = (line, name) => line.split(":").find((part) => part.startsWith(`${name}=`));

test("a long first prompt and a long request with multi-byte characters report idle, working and blocked with a title and a message cut to Herdr's byte limits on a whole character", async (t) => {
  const prompt = `🚀 Deploy ✅ ${"é".repeat(LIMITS.statusTitle)}`;
  const long = `echo ${"ü".repeat(1015)}👨‍👩‍👧 rest`;
  const permission = requestOf(PERMISSION, { input: { ...PERMISSION.request.input, command: long } });
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), out(turnState("requires_action")), { dir: "pause", ms: 100 }, { ...out(permission), open: true }, awaitGate(ctx, "end")]);
  await ask(ctx, { cmd: "user", text: prompt, paths: [], now: false });
  const title = `🚀 Deploy ✅ ${"é".repeat(88)}`;
  const msg = `Bash: echo ${"ü".repeat(1015)}`;
  const blocked = report("blocked", { kind: "permission", title, msg });
  await waitFor(() => reports(run.stdout()).at(-1) === blocked);
  const sent = reports(run.stdout());
  assert.deepEqual(sent, [report("idle"), report("idle", { title }), report("working", { title }), report("blocked", { title }), blocked]);
  for (const line of sent.slice(1)) {
    assert.equal(fieldBytes(reportField(line, "title")).length, LIMITS.statusTitle);
    assert.equal(fieldText(reportField(line, "title")), title);
  }
  assert.ok(fieldBytes(reportField(blocked, "msg")).length <= LIMITS.statusMessage);
  assert.equal(fieldText(reportField(blocked, "msg")), msg);
});

test("the status title and message keep a text within Herdr's byte limits as it is, cut a longer one on a whole grapheme, and cut ASCII to the limit in characters", async () => {
  const { statusField } = await import(join(SOURCE, "host.mjs"));
  const max = LIMITS.statusTitle;
  const cut = (text, limit = max) => {
    const field = statusField("title", text, limit);
    if (!field) return "";
    assert.ok(fieldBytes(field).length <= limit, JSON.stringify(text));
    return fieldText(field);
  };
  const cases = [
    ["a".repeat(500), "a".repeat(max)],
    [`Fix\n  the 🚀 bug ✅ ${FAMILY} é`, `Fix the 🚀 bug ✅ ${FAMILY} é`],
    ["é".repeat(max / 2), "é".repeat(max / 2)],
    ["é".repeat(max / 2 + 1), "é".repeat(max / 2)],
    ["é".repeat(max), "é".repeat(max / 2)],
    [`${"x".repeat(max - 4)}😀`, `${"x".repeat(max - 4)}😀`],
    [`${"x".repeat(max - 2)}😀 more`, "x".repeat(max - 2)],
    [`${"x".repeat(max - 3)}€😀`, `${"x".repeat(max - 3)}€`],
    [`${"x".repeat(max - Buffer.byteLength(FAMILY))}${FAMILY} more`, `${"x".repeat(max - Buffer.byteLength(FAMILY))}${FAMILY}`],
    [`${"x".repeat(max - 10)}${FAMILY} more`, "x".repeat(max - 10)],
    [`${"x".repeat(max - 4)}🇺🇸`, "x".repeat(max - 4)],
    [`${"x".repeat(max - 2)}e\u0301`, "x".repeat(max - 2)],
    [`${"x".repeat(max - 3)}e\u0301`, `${"x".repeat(max - 3)}e\u0301`],
  ];
  for (const [text, expected] of cases) assert.equal(cut(text), expected, JSON.stringify(text));
  assert.equal(cut(`echo ${"ü".repeat(LIMITS.statusMessage)}`, LIMITS.statusMessage), `echo ${"ü".repeat((LIMITS.statusMessage - 6) / 2)}`);
  assert.equal(cut(`${"y".repeat(LIMITS.statusMessage * 2)}`, LIMITS.statusMessage), "y".repeat(LIMITS.statusMessage));
  assert.equal(cut(FAMILY, Buffer.byteLength(FAMILY) - 1), "");
  for (const empty of ["", "  \n ", undefined, null, 7]) assert.equal(statusField("title", empty, max), "");
});

test("the status title and message take out terminal color codes and every C0, DEL and C1 control character, still turn white space controls into one space, and keep a text without control characters as it is", async () => {
  const { statusField } = await import(join(SOURCE, "host.mjs"));
  const controls = /[\u0000-\u001f\u007f-\u009f]/;
  const every = Array.from({ length: 0xa0 }, (_, code) => String.fromCharCode(code)).filter((char) => controls.test(char)).join("x");
  for (const [name, max] of [["title", LIMITS.statusTitle], ["msg", LIMITS.statusMessage]]) {
    const cut = (text) => {
      const field = statusField(name, text, max);
      assert.ok(field.startsWith(`:${name}=`), JSON.stringify(text));
      return fieldText(field);
    };
    assert.equal(cut("\u001b[31mFAILED\u001b[0m build \u001b[1;32m✓\u001b[0m"), "FAILED build ✓");
    assert.equal(cut("\u009b1;33mwarn\u009b0m done"), "warn done");
    assert.equal(cut("a\u0000b\u0007c\u007fd\u0085e\u001bf\u001fg"), "abcdefg");
    assert.equal(cut("line one\r\n\tline two\u000b\u000c end"), "line one line two end");
    assert.equal(cut("a\u200bb\u202ec\ufffd d"), "a\u200bb\u202ec\ufffd d");
    assert.ok(!controls.test(cut(every)));
    assert.equal(cut(`\u001b[1m${"é".repeat(max)}\u001b[0m`), "é".repeat(max / 2));
  }
});

test("a host in a folder whose name is longer than the title limit reports an idle title cut to whole characters, with its control characters taken out", async (t) => {
  const ctx = setup(t);
  ctx.project = join(ctx.base, `\u001b[1m${"🚀".repeat(50)}`);
  mkdirSync(ctx.project);
  const result = await host(ctx, ["run", "--id", ID]);
  const title = "🚀".repeat(LIMITS.statusTitle / 4);
  assert.equal(reports(result.stdout)[0], report("idle", { title }));
  assert.equal(fieldBytes(reportField(reports(result.stdout)[0], "title")).length, LIMITS.statusTitle);
});

test("a long question with multi-byte characters and color codes gives a blocked message cut to Herdr's byte limit on a whole character", async (t) => {
  const ctx = setup(t);
  const asked = QUESTION.request.input.questions[0];
  const question = { ...out(requestOf(QUESTION, { input: { ...QUESTION.request.input, questions: [{ ...asked, question: `\u001b[33mPick\u001b[0m ${"ä".repeat(1023)}👍🏽 now` }] } })), withdraw: true };
  const result = await host(ctx, ["run", "--id", ID], { wire: custom(ctx, [turnState("running"), turn(), turnState("requires_action"), { dir: "pause", ms: 100 }, question, turnState("running"), ended(), turnState("idle")]) });
  const msg = `Pick ${"ä".repeat(1021)}`;
  const blocked = reports(result.stdout).filter((line) => line.includes(":kind="));
  assert.deepEqual(blocked, [report("blocked", { kind: "question", msg })]);
  assert.ok(fieldBytes(reportField(blocked[0], "msg")).length <= LIMITS.statusMessage);
});

const WATCH = { quiet: 3000, interruptWait: 2000 };
const QUIET_TEXT = "Claude Code has sent no output for 3 s. The turn still runs, because a long tool run or a background agent can be quiet.";
const quietNotices = (ctx) => kinds(log(ctx), "notice").filter((line) => line.source === "host" && line.text === QUIET_TEXT);
const lastSdk = (ctx) => kinds(log(ctx), "sdk").at(-1);
const ticks = Array.from({ length: 12 }, () => [{ dir: "pause", ms: 500 }, out(assistant("tick"))]).flat();

test("a running turn with no Claude Code output for the quiet limit gets one warn notice, the turn goes on, and output that comes again arms the next notice", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, out(turnState("running")), out(turn()), { dir: "replay" }, ...ticks, awaitGate(ctx, "first"), out(assistant("again")), awaitGate(ctx, "second"), out(ended()), out(turnState("idle"))], { limits: WATCH });
  await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "sdk").filter((line) => line.msg.type === "assistant").length === 12, 15000);
  assert.equal(quietNotices(ctx).length, 0);
  const lastTick = lastSdk(ctx);
  const first = await waitFor(() => quietNotices(ctx)[0], 15000);
  assert.deepEqual(strip(first), { seq: 0, at: 0, kind: "notice", level: "warn", source: "host", text: QUIET_TEXT });
  assert.ok(first.at - lastTick.at >= WATCH.quiet - 1);
  await sleep(WATCH.quiet + 2 * LIMITS.beat);
  assert.equal(quietNotices(ctx).length, 1);
  openGate(ctx, "first");
  const again = await waitFor(() => lastSdk(ctx).msg.message?.content?.[0]?.text === "again" && lastSdk(ctx));
  const second = await waitFor(() => quietNotices(ctx)[1], 15000);
  assert.ok(second.at - again.at >= WATCH.quiet - 1);
  assert.deepEqual([state(ctx).session_state, state(ctx).ended, controlsSent(run, "interrupt"), kinds(log(ctx), "exit")], ["running", null, [], []]);
  openGate(ctx, "second");
  await waitFor(() => state(ctx).session_state === "idle");
});

const QUIET_FEEDS = [
  ["stream_event deltas", () => [out(event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })), ...Array.from({ length: 12 }, (_, index) => [{ dir: "pause", ms: 500 }, out(event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `${index}` } }))]).flat()]],
  ["thinking_tokens", () => Array.from({ length: 12 }, (_, index) => [{ dir: "pause", ms: 500 }, out({ type: "system", subtype: "thinking_tokens", estimated_tokens: 10 * (index + 1), session_id: SESSION, uuid: randomUUID() })]).flat()],
];

for (const [name, feed] of QUIET_FEEDS) {
  test(`${name} count as output, so a turn that sends them for longer than the quiet limit gets no quiet notice`, async (t) => {
    const { ctx } = await session(t, (ctx) => [expectUser, out(turn()), { dir: "replay" }, ...feed(), out(assistant("done")), awaitGate(ctx, "end")], { limits: WATCH });
    await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
    const done = await waitFor(() => lastSdk(ctx).msg.message?.content?.[0]?.text === "done" && lastSdk(ctx), 15000);
    assert.equal(quietNotices(ctx).length, 0);
    const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
    assert.ok(notice.at - done.at >= WATCH.quiet - 1);
  });
}

test("an idle session gets no quiet notice, and the quiet clock starts when a message starts a turn that Claude Code never answers", async (t) => {
  const { ctx } = await session(t, (ctx) => [expectUser, awaitGate(ctx, "end")], { limits: WATCH });
  await sleep(WATCH.quiet + 2 * LIMITS.beat);
  assert.equal(quietNotices(ctx).length, 0);
  await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
  const sent = kinds(log(ctx), "sent")[0];
  const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
  assert.ok(notice.at - sent.at >= WATCH.quiet);
});

test("an open request gets no quiet notice, and the quiet clock starts again when the answer resumes the turn", async (t) => {
  const { ctx } = await session(t, (ctx) => [out(turn()), out(requestOf(PERMISSION)), awaitGate(ctx, "end")], { limits: WATCH });
  const request = await opened(ctx);
  await sleep(WATCH.quiet + 2 * LIMITS.beat);
  assert.deepEqual([state(ctx).session_state, quietNotices(ctx).length], ["requires_action", 0]);
  await ask(ctx, { cmd: "answer", request_id: request.request_id, behavior: "allow" });
  const answered = kinds(log(ctx), "answered")[0];
  assert.equal(state(ctx).session_state, "running");
  const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
  assert.ok(notice.at - answered.at >= WATCH.quiet);
});

const IGNORED = [
  ["answers the interrupt and sends no result", () => [], {}, { ok: true, result: { still_queued: [] } }],
  ["also ignores SIGTERM", () => [], { FAKE_CLAUDE_STUBBORN: "1" }, { ok: true, result: { still_queued: [] } }],
  ["never answers the interrupt", () => [{ dir: "reply", subtype: "interrupt", delay: 600000 }], {}, { ok: false, error: "claude", message: "Query closed before response received" }],
];

for (const [name, replies, env, reply] of IGNORED) {
  test(`an interrupt that Claude Code ignores for the interrupt wait ends Claude Code, and the host exits with interrupt-ignored, when Claude Code ${name}`, async (t) => {
    const { ctx, run } = await session(t, (ctx) => [...replies(), ...busy(ctx)], { limits: WATCH, env });
    await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
    await waitFor(() => kinds(log(ctx), "taken").length === 1);
    const claude = run.record()[0].pid;
    const asked = Date.now();
    const id = command(ctx, { cmd: "interrupt" });
    const result = await run.done;
    const ack = kinds(log(ctx), "ack").find((line) => line.cmd_id === id);
    assert.deepEqual(ack.ok ? { ok: true, result: ack.result } : { ok: false, error: ack.error, message: ack.message }, reply);
    const exit = kinds(log(ctx), "exit")[0];
    assert.deepEqual([result.code, exit.code, exit.reason, state(ctx).ended.reason], [1, 1, "interrupt-ignored", "interrupt-ignored"]);
    assert.ok(exit.at - asked >= WATCH.interruptWait);
    assert.equal(alive(claude), false);
  });
}

test("a second interrupt does not restart the interrupt wait, so the host ends Claude Code one interrupt wait after the first", async (t) => {
  const limits = { ...WATCH, interruptWait: 3000 };
  const { ctx, run } = await session(t, (ctx) => busy(ctx), { limits });
  await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "taken").length === 1);
  const first = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  await sleep(limits.interruptWait - 500);
  const second = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  await waitFor(() => reports(run.stdout()).at(-1) === CLEAR, 15000);
  const cleared = Date.now();
  assert.ok(cleared - first >= limits.interruptWait);
  assert.ok(cleared - second < limits.interruptWait);
  assert.equal((await run.done).code, 1);
});

test("an interrupt in the settle window after a result, with no session_state_changed, is stopped by the idle the settle sets, so the host keeps running", async (t) => {
  const limits = { ...WATCH, settle: 1500, interruptWait: 3000 };
  const { ctx, run } = await session(t, [expectUser, out(turn()), { dir: "replay" }, out(ended())], { limits });
  await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "result"));
  await ask(ctx, { cmd: "interrupt" });
  assert.equal(state(ctx).session_state, "running");
  await waitFor(() => state(ctx).session_state === "idle");
  await sleep(2 * limits.interruptWait);
  assert.deepEqual([run.child.exitCode, kinds(log(ctx), "exit"), state(ctx).ended, alive(run.record()[0].pid), quietNotices(ctx)], [null, [], null, true, []]);
});

test("an interrupt while a message sent at idle waits for its turn starts the interrupt wait, and the host exits with interrupt-ignored", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [expectUser, awaitGate(ctx, "end")], { limits: WATCH });
  await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
  assert.equal(state(ctx).session_state, "idle");
  const asked = Date.now();
  await ask(ctx, { cmd: "interrupt" });
  const result = await run.done;
  const exit = kinds(log(ctx), "exit")[0];
  assert.deepEqual([result.code, exit.reason], [1, "interrupt-ignored"]);
  assert.ok(exit.at - asked >= WATCH.interruptWait);
});

const HEEDED = [
  ["a result", (ctx) => [...busy(ctx), { dir: "expect", msg: { subtype: "interrupt" } }, out(ended())]],
  ["session_state_changed to idle with no result", (ctx) => [...busy(ctx), { dir: "expect", msg: { subtype: "interrupt" } }, out(turnState("idle"))]],
];

for (const [name, script] of HEEDED) {
  test(`an interrupt that ends the turn with ${name} leaves Claude Code and the host running past the interrupt wait`, async (t) => {
    const { ctx, run } = await session(t, script, { limits: WATCH });
    await ask(ctx, { cmd: "user", text: "work", paths: [], now: false });
    await waitFor(() => kinds(log(ctx), "taken").length === 1);
    openGate(ctx, "busy");
    await ask(ctx, { cmd: "interrupt" });
    await waitFor(() => state(ctx).session_state === "idle");
    await sleep(2 * WATCH.interruptWait);
    assert.deepEqual([run.child.exitCode, kinds(log(ctx), "exit"), state(ctx).ended, alive(run.record()[0].pid)], [null, [], null, true]);
  });
}

test("an interrupt at idle starts no interrupt wait, so the host keeps running", async (t) => {
  const { ctx, run } = await session(t, [], { limits: WATCH });
  await ask(ctx, { cmd: "interrupt" });
  await sleep(2 * WATCH.interruptWait);
  assert.deepEqual([run.child.exitCode, kinds(log(ctx), "exit"), state(ctx).ended, alive(run.record()[0].pid)], [null, [], null, true]);
});

const POLL = { outputPoll: 100 };
const liveOf = (ctx) => (existsSync(join(folder(ctx), "live.json")) ? readJson(join(folder(ctx), "live.json")) : { outputs: [] });
const bashTask = (task, tool, extra = {}) => ({ type: "system", subtype: "task_started", task_id: task, tool_use_id: tool, description: "Run the build", task_type: "local_bash", is_backgrounded: false, uuid: randomUUID(), session_id: SESSION, ...extra });
const taskDone = (task, tool) => ({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: tool, status: "completed", output_file: "", summary: "Run the build", uuid: randomUUID(), session_id: SESSION });
const bashResult = (tool, text) => ({ type: "user", parent_tool_use_id: null, session_id: SESSION, uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: text, is_error: false }] } });
const taskOutput = (output, extra = {}) => ({ dir: "reply", subtype: "get_task_output", response: { output, total_bytes: bytes(output), truncated: false, ...extra } });
const expectPoll = { dir: "expect", msg: { type: "control_request", subtype: "get_task_output" } };
const polled = (run) => controlsSent(run, "get_task_output").map((request) => request.task_id);

test("a running Bash task's output goes to live.json outputs from get_task_output polls, and its task_notification takes it out", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [taskOutput("line 1\n"), taskOutput("line 1\nline 2\n"), out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, expectPoll, awaitGate(ctx, "done"), out(taskDone("b1", "toolu_b1")), awaitGate(ctx, "end")], { limits: POLL });
  const live = await waitFor(() => liveOf(ctx).outputs[0]?.total_bytes === 14 && liveOf(ctx));
  assert.deepEqual(live.outputs, [{ tool_use_id: "toolu_b1", task_id: "b1", text: "line 1\nline 2\n", cut: 0, truncated: false, total_bytes: 14 }]);
  assert.ok(kinds(log(ctx), "sdk").every((line) => !JSON.stringify(line.msg).includes("line 2")));
  assert.deepEqual(polled(run).slice(0, 2), ["b1", "b1"]);
  openGate(ctx, "done");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.subtype === "task_notification") && liveOf(ctx).outputs.length === 0);
  const polls = polled(run).length;
  await sleep(10 * POLL.outputPoll);
  assert.equal(polled(run).length, polls);
});

test("a live output keeps the newest live output bytes at a character boundary, counts the characters it cut, and passes on truncated", async (t) => {
  const full = `${"é".repeat(6000)}end`;
  const { ctx } = await session(t, (ctx) => [taskOutput(full, { truncated: true, total_bytes: 50000 }), out(turn()), out(bashTask("b1", "toolu_b1")), awaitGate(ctx, "end")], { limits: POLL });
  const [entry] = await waitFor(() => liveOf(ctx).outputs.length && liveOf(ctx).outputs);
  assert.ok(bytes(entry.text) <= 8 * KIB && bytes(entry.text) >= 8 * KIB - 1);
  assert.ok(full.endsWith(entry.text) && !entry.text.includes("�"));
  assert.deepEqual([entry.cut, entry.truncated, entry.total_bytes], [[...full].length - [...entry.text].length, true, 50000]);
});

test("the host polls at most the outputs limit of Bash tasks at once", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [out(turn()), out(bashTask("b1", "toolu_b1")), out(bashTask("b2", "toolu_b2")), out(bashTask("b3", "toolu_b3")), awaitGate(ctx, "end")], { limits: { ...POLL, outputs: 2 } });
  await waitFor(() => new Set(polled(run)).size === 2);
  await sleep(10 * POLL.outputPoll);
  assert.deepEqual([...new Set(polled(run))].sort(), ["b1", "b2"]);
});

test("a poll reply that comes after the call's tool_result puts no output back", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [taskOutput("a"), { ...taskOutput("ab"), gate: gate(ctx, "late") }, out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, expectPoll, awaitGate(ctx, "result"), out(bashResult("toolu_b1", "ab")), awaitGate(ctx, "end")], { limits: POLL });
  await waitFor(() => liveOf(ctx).outputs[0]?.text === "a" && polled(run).length === 2);
  openGate(ctx, "result");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.type === "user") && liveOf(ctx).outputs.length === 0);
  openGate(ctx, "late");
  await sleep(1000);
  assert.deepEqual([liveOf(ctx).outputs, polled(run).length], [[], 2]);
});

test("a refusal after a good reply takes the task out of outputs with no notice, and frees its slot for a new task", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [taskOutput("one"), { dir: "reply", subtype: "get_task_output", error: "no shell or Monitor task with that task_id in this session", gate: gate(ctx, "refuse") }, taskOutput("two"), out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, expectPoll, awaitGate(ctx, "next"), out(bashTask("b2", "toolu_b2")), awaitGate(ctx, "end")], { limits: { ...POLL, outputs: 1 } });
  await waitFor(() => liveOf(ctx).outputs[0]?.text === "one");
  openGate(ctx, "refuse");
  await waitFor(() => liveOf(ctx).outputs.length === 0);
  openGate(ctx, "next");
  const [entry] = await waitFor(() => liveOf(ctx).outputs.length && liveOf(ctx).outputs);
  assert.deepEqual([entry.task_id, entry.text, polled(run)], ["b2", "two", ["b1", "b1", "b2"]]);
  assert.deepEqual(kinds(log(ctx), "notice"), []);
});

test("a malformed get_task_output reply puts nothing in outputs, writes no notice, and frees the task's slot", async (t) => {
  const malformed = [{ output: 5, total_bytes: 1, truncated: false }, { output: "a", total_bytes: 1.5, truncated: false }, null].map((response) => ({ dir: "reply", subtype: "get_task_output", response }));
  const { ctx, run } = await session(t, (ctx) => [...malformed, taskOutput("four"), out(turn()), out(bashTask("b1", "toolu_b1")), out(bashTask("b2", "toolu_b2")), out(bashTask("b3", "toolu_b3")), expectPoll, expectPoll, expectPoll, awaitGate(ctx, "next"), out(bashTask("b4", "toolu_b4")), awaitGate(ctx, "end")], { limits: { ...POLL, outputs: 3 } });
  await waitFor(() => polled(run).length === 3);
  await sleep(10 * POLL.outputPoll);
  assert.deepEqual([polled(run).length, liveOf(ctx).outputs], [3, []]);
  openGate(ctx, "next");
  const [entry] = await waitFor(() => liveOf(ctx).outputs.length && liveOf(ctx).outputs);
  assert.deepEqual([entry.task_id, entry.text], ["b4", "four"]);
  assert.deepEqual(kinds(log(ctx), "notice"), []);
});

test("a task_updated that completes a running task takes it out of outputs and stops its polls", async (t) => {
  const completed = { type: "system", subtype: "task_updated", task_id: "b1", patch: { status: "completed", end_time: 1 }, uuid: randomUUID(), session_id: SESSION };
  const { ctx, run } = await session(t, (ctx) => [...Array.from({ length: 60 }, (_, index) => taskOutput("x".repeat(index + 1))), out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, awaitGate(ctx, "done"), out(completed), awaitGate(ctx, "end")], { limits: POLL });
  await waitFor(() => liveOf(ctx).outputs.length === 1);
  openGate(ctx, "done");
  await waitFor(() => kinds(log(ctx), "sdk").some((line) => line.msg.subtype === "task_updated") && liveOf(ctx).outputs.length === 0);
  const polls = polled(run).length;
  await sleep(10 * POLL.outputPoll);
  assert.ok(polled(run).length <= polls + 1);
  assert.deepEqual(liveOf(ctx).outputs, []);
});

test("live.json stays within the live bound by cutting message blocks before outputs, and cut counts what each lost", async (t) => {
  const messages = [event({ type: "message_start", message: { id: "msg_live" } }), event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }), event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "m".repeat(1000) } }), taskOutput("o".repeat(5000)), bashTask("b1", "toolu_b1")];
  const ctx = setup(t, { limits: { ...POLL, live: 4096 } });
  messages.push(awaitGate(ctx, "end"));
  start(ctx, ["run", "--id", ID], { wire: custom(ctx, messages), hold: true });
  await waitFor(() => liveOf(ctx).outputs?.length === 1);
  const text = readFileSync(join(folder(ctx), "live.json"), "utf8");
  const { message, outputs: [output] } = JSON.parse(text);
  assert.ok(bytes(text) <= 4096);
  assert.deepEqual([message.blocks[0].text, message.blocks[0].cut], ["", 1000]);
  assert.ok(output.cut > 0 && output.text.length + output.cut === 5000 && output.text === "o".repeat(output.text.length));
});

test("a host that ends while a task runs leaves live.json with no outputs and no message, and polls no more", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...Array.from({ length: 60 }, (_, index) => taskOutput("x".repeat(index + 1))), out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, awaitGate(ctx, "exit"), { dir: "exit", msg: { code: 0 } }], { limits: POLL });
  await waitFor(() => liveOf(ctx).outputs.length === 1);
  openGate(ctx, "exit");
  const result = await run.done;
  const polls = polled(run).length;
  await sleep(10 * POLL.outputPoll);
  const live = liveOf(ctx);
  assert.deepEqual([result.code, kinds(log(ctx), "exit").length, live.outputs, live.message, polled(run).length], [0, 1, [], null, polls]);
});

test("createOutputs sends no poll and throws nothing for a query without getTaskOutput, and polls one that has it", async () => {
  const { createOutputs } = await import(join(SOURCE, "host.mjs"));
  const seen = (query) => {
    const calls = [];
    const outputs = createOutputs({ query: () => query, live: { output: (...args) => calls.push(args) }, heard: () => calls.push("heard") });
    outputs.observe(bashTask("b1", "toolu_b1"));
    return { calls, outputs };
  };
  const without = seen({});
  const withIt = seen({ getTaskOutput: async (id) => ({ output: "hi", total_bytes: 2, truncated: false, task_id: id }) });
  await sleep(1500);
  without.outputs.observe(ended());
  withIt.outputs.close();
  without.outputs.close();
  assert.deepEqual(without.calls, []);
  assert.deepEqual(withIt.calls, ["heard", ["b1", { tool_use_id: "toolu_b1", text: "hi", truncated: false, total_bytes: 2 }]]);
});

test("a refused get_task_output stops the polls of that task, shows no output and writes no notice", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [{ dir: "reply", subtype: "get_task_output", error: "Unsupported control request subtype: get_task_output" }, out(turn()), out(bashTask("b1", "toolu_b1")), expectPoll, awaitGate(ctx, "end")], { limits: POLL });
  await waitFor(() => polled(run).length === 1);
  await sleep(15 * POLL.outputPoll);
  assert.deepEqual([polled(run), liveOf(ctx).outputs, kinds(log(ctx), "notice")], [["b1"], [], []]);
});

test("only a foreground local_bash task of the main thread is polled, and going to the background or a result stops its polls", async (t) => {
  const backgrounded = { type: "system", subtype: "task_updated", task_id: "b1", patch: { is_backgrounded: true }, uuid: randomUUID(), session_id: SESSION };
  const { ctx, run } = await session(t, (ctx) => [
    taskOutput("one"), taskOutput("two"), ...Array.from({ length: 200 }, () => taskOutput("one")),
    out(turn()),
    out(bashTask("bg", "toolu_bg", { is_backgrounded: true })), out(bashTask("nested", "toolu_n", { parent_task_id: "a1" })), out(bashTask("agent", "toolu_a", { task_type: "local_agent" })), out(bashTask("bare", undefined)),
    out(bashTask("b1", "toolu_b1")), out(bashTask("b2", "toolu_b2")),
    awaitGate(ctx, "background"), out(backgrounded), awaitGate(ctx, "result"), out(ended()), awaitGate(ctx, "end"),
  ], { limits: POLL });
  await waitFor(() => liveOf(ctx).outputs.length === 2);
  assert.deepEqual([...new Set(polled(run))].sort(), ["b1", "b2"]);
  openGate(ctx, "background");
  await waitFor(() => liveOf(ctx).outputs.map((entry) => entry.task_id).join() === "b2");
  openGate(ctx, "result");
  await waitFor(() => liveOf(ctx).outputs.length === 0);
  const polls = polled(run).length;
  await sleep(10 * POLL.outputPoll);
  assert.equal(polled(run).length, polls);
});

const growing = (count, grow) => Array.from({ length: count }, (_, index) => taskOutput("x".repeat(grow ? index + 1 : 1)));

test("Bash output that grows counts as output, so a command that prints for longer than the quiet limit gets no quiet notice until it stops", async (t) => {
  const replies = 40;
  const { ctx, run } = await session(t, (ctx) => [...growing(replies, true), expectUser, out(turn()), { dir: "replay" }, out(bashTask("b1", "toolu_b1")), awaitGate(ctx, "end")], { limits: { ...WATCH, outputPoll: 200 } });
  await ask(ctx, { cmd: "user", text: "build", paths: [], now: false });
  const sent = kinds(log(ctx), "sent")[0];
  await waitFor(() => polled(run).length > replies, 15000);
  const stopped = Date.now();
  assert.ok(stopped - sent.at >= WATCH.quiet + 1000);
  assert.equal(quietNotices(ctx).length, 0);
  const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
  assert.ok(notice.at >= stopped);
});

test("Bash output that does not grow is not output, so polls never hide a quiet turn", async (t) => {
  const { ctx, run } = await session(t, (ctx) => [...growing(40, false), expectUser, out(turn()), { dir: "replay" }, out(bashTask("b1", "toolu_b1")), awaitGate(ctx, "end")], { limits: { ...WATCH, outputPoll: 200 } });
  await ask(ctx, { cmd: "user", text: "build", paths: [], now: false });
  const notice = await waitFor(() => quietNotices(ctx)[0], 15000);
  const last = kinds(log(ctx), "sdk").at(-1);
  assert.equal(last.msg.subtype, "task_started");
  assert.ok(notice.at - last.at >= WATCH.quiet - 1);
  assert.ok(polled(run).length >= 5);
});

const spendTurn = (id, model, [input, output, read, created], extra = {}) => ({ type: "assistant", isSidechain: false, sessionId: SESSION, message: { id, model, role: "assistant", content: [{ type: "text", text: "made up" }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: created } }, ...extra });
const jsonl = (entries) => entries.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry))).join("\n") + "\n";

function spendFolder(t) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-spend-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test("tallySpend counts each main-thread message once per model, keeping its largest usage, and skips sidechain, synthetic, unnamed and broken lines", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  writeFileSync(join(folder, `${SESSION}.jsonl`), jsonl([
    { type: "user", message: { role: "user", content: "made up" } },
    spendTurn("m1", "claude-opus-5-5", [2, 100, 900, 0]),
    spendTurn("m1", "claude-opus-5-5", [2, 100, 900, 0]),
    spendTurn("m2", "claude-haiku-5-5", [10, 5, 0, 85]),
    spendTurn("m3", "claude-opus-5-5", [1, 1, 1, 1], { isSidechain: true }),
    spendTurn("m4", "<synthetic>", [0, 50, 0, 0]),
    spendTurn("", "claude-opus-5-5", [1000, 0, 0, 0]),
    "{not json",
  ]) + JSON.stringify(spendTurn("m5", "claude-opus-5-5", [7, 7, 7, 7])));
  const spend = tallySpend(null, folder, SESSION);
  assert.deepEqual(spend.main.models, { "claude-opus-5-5": 1002, "claude-haiku-5-5": 100 });
  assert.deepEqual([spend.session, spend.folder, spend.agents], [SESSION, folder, {}]);
  assert.equal(spend.main.offset, statSync(join(folder, `${SESSION}.jsonl`)).size - bytes(JSON.stringify(spendTurn("m5", "claude-opus-5-5", [7, 7, 7, 7]))), "a line not yet ended by a newline waits");
  appendFileSync(join(folder, `${SESSION}.jsonl`), "\n");
  assert.equal(tallySpend(spend, folder, SESSION).main.models["claude-opus-5-5"], 1030);
});

test("tallySpend counts each sub-agent file under its agent id, takes its tool-use id from the meta file, and ignores other names", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const subagents = join(folder, SESSION, "subagents");
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(subagents, "agent-a1.jsonl"), jsonl([spendTurn("s1", "claude-opus-5-5", [2, 136, 0, 15139], { isSidechain: true, agentId: "a1" }), spendTurn("s2", "claude-opus-5-5", [2, 173, 15139, 1438], { isSidechain: true, agentId: "a1" }), spendTurn("s2", "claude-opus-5-5", [2, 173, 15139, 1438], { isSidechain: true, agentId: "a1" })]));
  writeFileSync(join(subagents, "agent-a1.meta.json"), JSON.stringify({ toolUseId: "toolu_a1" }));
  writeFileSync(join(subagents, "agent-b2.jsonl"), jsonl([spendTurn("s3", "claude-haiku-5-5", [10, 0, 0, 0], { isSidechain: true })]));
  writeFileSync(join(subagents, "notes.jsonl"), jsonl([spendTurn("x", "claude-opus-5-5", [5, 0, 0, 0])]));
  writeFileSync(join(subagents, "agent-__proto__.jsonl"), jsonl([spendTurn("y", "claude-opus-5-5", [5, 0, 0, 0])]));
  const spend = tallySpend(null, folder, SESSION);
  assert.deepEqual(Object.keys(spend.agents).sort(), ["a1", "b2"]);
  assert.equal(Object.getPrototypeOf(spend.agents), Object.prototype);
  assert.deepEqual([spend.agents.a1.models, spend.agents.a1.tool_use_id], [{ "claude-opus-5-5": 15277 + 16752 }, "toolu_a1"]);
  assert.deepEqual([spend.agents.b2.models, spend.agents.b2.tool_use_id], [{ "claude-haiku-5-5": 10 }, ""]);
  assert.deepEqual(spend.main.models, {}, "a main transcript not written yet counts nothing");
});

test("tallySpend continues saved totals from their offset, and counts a message split across two reads once", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const path = join(folder, `${SESSION}.jsonl`);
  writeFileSync(path, jsonl([spendTurn("m1", "claude-opus-5-5", [0, 10, 90, 0])]));
  const saved = JSON.parse(JSON.stringify(tallySpend(null, folder, SESSION)));
  appendFileSync(path, jsonl([spendTurn("m1", "claude-opus-5-5", [0, 10, 90, 0]), spendTurn("m2", "claude-opus-5-5", [0, 5, 195, 0])]));
  const spend = tallySpend(saved, folder, SESSION);
  assert.deepEqual(spend.main.models, { "claude-opus-5-5": 300 });
  assert.equal(spend.main.offset, statSync(path).size);
  assert.deepEqual(tallySpend(spend, folder, SESSION).main.models, { "claude-opus-5-5": 300 }, "a read with no new bytes adds nothing");
});

test("tallySpend recounts from the start when the file shrank, was replaced, or the totals belong to another session or folder", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const path = join(folder, `${SESSION}.jsonl`);
  writeFileSync(path, jsonl([spendTurn("m1", "claude-opus-5-5", [0, 0, 100, 0]), spendTurn("m2", "claude-opus-5-5", [0, 0, 100, 0])]));
  const counted = () => JSON.parse(JSON.stringify(tallySpend(null, folder, SESSION)));
  const inflated = (spend) => ({ ...spend, main: { ...spend.main, models: { "claude-opus-5-5": 999999 } } });
  const before = counted();
  writeFileSync(path, jsonl([spendTurn("m3", "claude-opus-5-5", [0, 0, 7, 0])]));
  assert.deepEqual(tallySpend(inflated(before), folder, SESSION).main.models, { "claude-opus-5-5": 7 }, "shorter than the offset");
  const whole = counted();
  const replaced = join(folder, "replacement.jsonl");
  writeFileSync(replaced, jsonl([spendTurn("m4", "claude-opus-5-5", [0, 0, 7, 0]), spendTurn("m5", "claude-opus-5-5", [0, 0, 7, 0])]));
  rmSync(path);
  cpSync(replaced, path);
  assert.deepEqual(tallySpend(inflated(whole), folder, SESSION).main.models, { "claude-opus-5-5": 14 }, "a different inode");
  const current = counted();
  assert.deepEqual(tallySpend({ ...inflated(current), session: OTHER }, folder, SESSION).main.models, { "claude-opus-5-5": 14 }, "another session");
  assert.deepEqual(tallySpend({ ...inflated(current), folder: "/elsewhere" }, folder, SESSION).main.models, { "claude-opus-5-5": 14 }, "another folder");
  assert.deepEqual(tallySpend({ ...inflated(current), main: { offset: -1 } }, folder, SESSION).main.models, { "claude-opus-5-5": 14 }, "malformed saved read");
  assert.deepEqual(tallySpend(inflated(current), folder, SESSION).main.models, { "claude-opus-5-5": 999999 }, "matching saved totals are kept as they are");
});

test("tallySpend reads at most its budget each call, finishes a line longer than the budget, and reaches the same totals", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const path = join(folder, `${SESSION}.jsonl`);
  const long = spendTurn("m0", "claude-opus-5-5", [0, 0, 1, 0], { padding: "x".repeat(5000) });
  writeFileSync(path, jsonl([long, ...Array.from({ length: 400 }, (_, n) => spendTurn(`m${n + 1}`, "claude-opus-5-5", [0, 0, 10, 0]))]));
  let spend = tallySpend(null, folder, SESSION, { budget: 1000 });
  assert.ok(spend.main.offset > 5000 && spend.main.offset < statSync(path).size, String(spend.main.offset));
  for (let calls = 0; spend.main.offset < statSync(path).size && calls < 1000; calls++) spend = tallySpend(spend, folder, SESSION, { budget: 1000 });
  assert.deepEqual(spend.main.models, { "claude-opus-5-5": 4001 });
});

test("a run writes the transcript's spend totals to state.json, and a resumed run carries them on from the saved offset", async (t) => {
  const ctx = setup(t);
  writeTranscript(ctx, SESSION, [spendTurn("m1", "claude-opus-5-5", [0, 0, 100, 0]), spendTurn("m2", "claude-opus-5-5", [0, 0, 50, 0])]);
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  const first = state(ctx).spend;
  assert.deepEqual([first.session, first.main.models], [SESSION, { "claude-opus-5-5": 150 }]);
  const saved = state(ctx);
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ ...saved, spend: { ...first, main: { ...first.main, models: { "claude-opus-5-5": 1000 } } } }));
  appendFileSync(join(projectsOf(ctx, join(ctx.home, ".claude")), `${SESSION}.jsonl`), jsonl([spendTurn("m2", "claude-opus-5-5", [0, 0, 50, 0]), spendTurn("m3", "claude-opus-5-5", [0, 0, 25, 0])]));
  assert.equal((await host(ctx, ["run", "--id", ID, "--resume"])).code, 0);
  assert.deepEqual(state(ctx).spend.main.models, { "claude-opus-5-5": 1025 }, "the saved totals continue, and only the new message is added");
  writeFileSync(join(folder(ctx), "state.json"), JSON.stringify({ ...state(ctx), spend: { ...state(ctx).spend, session: OTHER } }));
  assert.equal((await host(ctx, ["run", "--id", ID, "--resume"])).code, 0);
  assert.deepEqual(state(ctx).spend.main.models, { "claude-opus-5-5": 175 }, "totals of another session are recounted from the start");
});

test("a later line of the same message adds only the tokens beyond those counted, and a smaller one adds nothing, in one read or across two", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const lines = [spendTurn("m1", "claude-opus-5-5", [0, 0, 100, 0]), spendTurn("m1", "claude-opus-5-5", [0, 50, 200, 0]), spendTurn("m1", "claude-opus-5-5", [0, 0, 10, 0])];
  const once = spendFolder(t);
  writeFileSync(join(once, `${SESSION}.jsonl`), jsonl(lines.slice(0, 2)));
  assert.deepEqual(tallySpend(null, once, SESSION).main.models, { "claude-opus-5-5": 250 });
  writeFileSync(join(once, `${SESSION}.jsonl`), jsonl(lines));
  assert.deepEqual(tallySpend(null, once, SESSION).main.models, { "claude-opus-5-5": 250 });
  const split = spendFolder(t);
  const path = join(split, `${SESSION}.jsonl`);
  writeFileSync(path, jsonl(lines.slice(0, 1)));
  let spend = JSON.parse(JSON.stringify(tallySpend(null, split, SESSION)));
  assert.deepEqual(spend.main.models, { "claude-opus-5-5": 100 });
  appendFileSync(path, jsonl(lines.slice(1, 2)));
  spend = JSON.parse(JSON.stringify(tallySpend(spend, split, SESSION)));
  assert.deepEqual(spend.main.models, { "claude-opus-5-5": 250 });
  appendFileSync(path, jsonl(lines.slice(2)));
  assert.deepEqual(tallySpend(spend, split, SESSION).main.models, { "claude-opus-5-5": 250 });
});

test("once the main file uses the budget, each sub-agent file moves on one line per call, and repeated calls reach the full totals, with a budget of 0 too", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  for (const budget of [300, 0]) {
    const folder = spendFolder(t);
    writeFileSync(join(folder, `${SESSION}.jsonl`), jsonl(Array.from({ length: 6 }, (_, n) => spendTurn(`m${n}`, "claude-opus-5-5", [0, 0, 10, 0]))));
    const subagents = join(folder, SESSION, "subagents");
    mkdirSync(subagents, { recursive: true });
    const files = { a1: Array.from({ length: 3 }, (_, n) => spendTurn(`a${n}`, "claude-opus-5-5", [0, 0, 1, 0])), b2: Array.from({ length: 4 }, (_, n) => spendTurn(`b${n}`, "claude-haiku-5-5", [0, 0, 2, 0])) };
    for (const [agent, lines] of Object.entries(files)) writeFileSync(join(subagents, `agent-${agent}.jsonl`), jsonl(lines));
    const running = new Set(["a1", "b2"]);
    const ends = (lines) => lines.map((_, n) => bytes(jsonl(lines.slice(0, n + 1))));
    let spend = null;
    for (let call = 0; call < 4; call++) {
      spend = tallySpend(spend, folder, SESSION, { budget, running });
      assert.ok(spend.main.offset < statSync(join(folder, `${SESSION}.jsonl`)).size, `${budget}: the main file is not read whole in call ${call}`);
      for (const [agent, lines] of Object.entries(files)) assert.equal(spend.agents[agent].offset, ends(lines)[Math.min(call, lines.length - 1)], `${budget} ${agent} ${call}`);
    }
    for (let calls = 0; calls < 20; calls++) spend = tallySpend(spend, folder, SESSION, { budget, running });
    assert.deepEqual([spend.main.models, spend.agents.a1.models, spend.agents.b2.models], [{ "claude-opus-5-5": 60 }, { "claude-opus-5-5": 3 }, { "claude-haiku-5-5": 8 }], String(budget));
  }
});

test("a missing or malformed meta file is remembered as no tool-use id and not read again", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const subagents = join(folder, SESSION, "subagents");
  mkdirSync(subagents, { recursive: true });
  for (const agent of ["a1", "b2", "c3"]) writeFileSync(join(subagents, `agent-${agent}.jsonl`), jsonl([spendTurn(`${agent}-m`, "claude-opus-5-5", [0, 0, 1, 0])]));
  writeFileSync(join(subagents, "agent-b2.meta.json"), JSON.stringify({ toolUseId: "x".repeat(65) }));
  writeFileSync(join(subagents, "agent-c3.meta.json"), JSON.stringify({ toolUseId: "toolu bad/id" }));
  const running = new Set(["a1", "b2", "c3"]);
  const spend = tallySpend(null, folder, SESSION, { running });
  assert.deepEqual(["a1", "b2", "c3"].map((agent) => spend.agents[agent].tool_use_id), ["", "", ""]);
  writeFileSync(join(subagents, "agent-a1.meta.json"), JSON.stringify({ toolUseId: "toolu_late" }));
  assert.equal(tallySpend(spend, folder, SESSION, { running }).agents.a1.tool_use_id, "", "the miss is kept, so the meta file is not read on each beat");
});

test("a sub-agent file read whole on a call with no new bytes, whose task has ended, keeps only its totals and is not opened again until its task runs", async (t) => {
  const { tallySpend } = await import(join(SOURCE, "host.mjs"));
  const folder = spendFolder(t);
  const subagents = join(folder, SESSION, "subagents");
  mkdirSync(subagents, { recursive: true });
  const path = join(subagents, "agent-a1.jsonl");
  writeFileSync(path, jsonl([spendTurn("s1", "claude-opus-5-5", [0, 0, 100, 0])]));
  writeFileSync(join(subagents, "agent-a1.meta.json"), JSON.stringify({ toolUseId: "toolu_a1" }));
  let spend = tallySpend(null, folder, SESSION);
  assert.ok(Array.isArray(spend.agents.a1.recent), "a call that read new bytes does not close the file yet");
  spend = JSON.parse(JSON.stringify(tallySpend(spend, folder, SESSION)));
  assert.deepEqual(spend.agents.a1, { offset: statSync(path).size, ino: statSync(path).ino, models: { "claude-opus-5-5": 100 }, tool_use_id: "toolu_a1", done: true });
  appendFileSync(path, jsonl([spendTurn("s2", "claude-opus-5-5", [0, 0, 50, 0])]));
  assert.deepEqual(tallySpend(spend, folder, SESSION).agents.a1.models, { "claude-opus-5-5": 100 }, "an ended task's file is not opened");
  const reopened = tallySpend(spend, folder, SESSION, { running: new Set(["a1"]) }).agents.a1;
  assert.deepEqual([reopened.models, reopened.done, reopened.tool_use_id], [{ "claude-opus-5-5": 150 }, undefined, "toolu_a1"]);
});

test("fitSpend drops the ended agents' entries first until the document fits, and leaves a document that fits as it is", async () => {
  const { fitSpend } = await import(join(SOURCE, "host.mjs"));
  const entry = (done) => ({ offset: 100, ino: 1, models: { "claude-opus-5-5": 1000 }, tool_use_id: "toolu_x", ...(done ? { done: true } : { recent: [] }) });
  const agents = Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`agent${n}`, entry(n % 2 === 0)]));
  const doc = { other: "x", spend: { session: SESSION, folder: "/f", main: entry(false), agents } };
  const whole = bytes(JSON.stringify(doc));
  const limit = whole - 20 * bytes(JSON.stringify({ agent0: entry(true) })) + 50;
  fitSpend(doc, limit);
  assert.ok(bytes(JSON.stringify(doc)) <= limit, `${bytes(JSON.stringify(doc))} > ${limit}`);
  assert.ok(Object.values(doc.spend.agents).every((read) => !read.done), "every ended entry went before any running one");
  assert.equal(Object.keys(doc.spend.agents).length, 20);
  assert.equal(Object.keys(agents).length, 40, "the host's own totals are not changed");
  const small = { spend: { agents: { a: entry(true) } } };
  fitSpend(small, 10000);
  assert.deepEqual(Object.keys(small.spend.agents), ["a"]);
});

test("with many sub-agent files, the run's state.json stays within the state limit", async (t) => {
  const ctx = setup(t, { limits: { state: "48 * KIB" } });
  writeTranscript(ctx, SESSION, [spendTurn("m1", "claude-opus-5-5", [0, 0, 100, 0])]);
  const subagents = join(projectsOf(ctx, join(ctx.home, ".claude")), SESSION, "subagents");
  mkdirSync(subagents, { recursive: true });
  for (let n = 0; n < 1000; n++) writeFileSync(join(subagents, `agent-a${String(n).padStart(16, "0")}.jsonl`), jsonl([spendTurn(`s${n}`, "claude-opus-5-5", [0, 0, 10, 0])]));
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 0, result.stderr);
  const written = readFileSync(join(folder(ctx), "state.json"));
  assert.ok(written.length <= 48 * KIB, String(written.length));
  assert.deepEqual(JSON.parse(written).spend.main.models, { "claude-opus-5-5": 100 });
  assert.ok(Object.keys(JSON.parse(written).spend.agents).length > 0);
});

const PUSH_LIMITS = { pushWindow: 4, pushAuth: 200, pushClients: 8, pushFrame: 1024 };

function pushClient(port, address = "127.0.0.1") {
  const socket = new WebSocket(`ws://${address}:${port}/`);
  const frames = [];
  socket.addEventListener("message", (event) => frames.push(JSON.parse(event.data)));
  return {
    socket,
    frames,
    opened: new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    }),
    closed: new Promise((resolve) => socket.addEventListener("close", (event) => resolve(event.code))),
    send: (value) => socket.send(typeof value === "string" ? value : JSON.stringify(value)),
    next: (count) => waitFor(() => frames.length >= count && frames.slice()),
  };
}

async function pushServer(t, limits = PUSH_LIMITS) {
  const { createPush } = await import(join(SOURCE, "host.mjs"));
  const push = createPush({ run: 3, protocol: 1, version: "9.9.9", limits });
  const target = await push.listen();
  t.after(() => push.close());
  return { push, ...target };
}

const outsideAddresses = async () => {
  const { networkInterfaces } = await import("node:os");
  return Object.values(networkInterfaces()).flat().filter((entry) => entry && !entry.internal && entry.family === "IPv4").map((entry) => entry.address);
};

const refused = async (address, port) => {
  const { connect } = await import("node:net");
  return new Promise((resolve) => {
    const socket = connect({ host: address, port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(true));
  });
};

test("the push listener binds the loopback address only, and no other interface of the machine reaches it", async (t) => {
  const { push, port } = await pushServer(t);
  assert.equal(push.address().address, "127.0.0.1");
  assert.equal(push.address().port, port);
  for (const address of await outsideAddresses()) assert.equal(await refused(address, port), true, address);
});

test("a client that sends this host's token gets a welcome as frame 1, naming the run, the protocol and the host version", async (t) => {
  const { port, token } = await pushServer(t);
  assert.match(token, /^[0-9a-f]{64}$/);
  const client = pushClient(port);
  await client.opened;
  client.send({ t: "hello", token });
  assert.deepEqual(await client.next(1), [{ t: "welcome", n: 1, run: 3, protocol: 1, version: "9.9.9" }]);
  client.socket.close();
});

for (const [name, hello, code] of [
  ["a wrong token", (token) => ({ t: "hello", token: token.replace(/^./, (c) => (c === "a" ? "b" : "a")) }), 1008],
  ["a token of another length", (token) => ({ t: "hello", token: `${token}0` }), 1008],
  ["no token", () => ({ t: "hello" }), 1008],
  ["an ack before any hello", () => ({ t: "ack", n: 1 }), 1008],
  ["text that is not JSON", () => "hello", 1007],
]) {
  test(`the push listener refuses a client with ${name}: it closes the link and sends it nothing`, async (t) => {
    const { push, port, token } = await pushServer(t);
    const client = pushClient(port);
    await client.opened;
    client.send(hello(token));
    assert.equal(await client.closed, code);
    push.send("line", { first: 1, at: 0, text: "{}" });
    await sleep(50);
    assert.deepEqual(client.frames, []);
  });
}

test("the push listener closes a client that sends no hello within the hello wait, and sends it nothing", async (t) => {
  const { push, port } = await pushServer(t);
  const client = pushClient(port);
  await client.opened;
  const opened = Date.now();
  push.send("state", { state: {} });
  assert.equal(await client.closed, 1008);
  assert.ok(Date.now() - opened >= PUSH_LIMITS.pushAuth - 20);
  assert.deepEqual(client.frames, []);
});

test("the push listener answers a plain request with 426, and an upgrade to another path or of another version or key with 400", async (t) => {
  const { port } = await pushServer(t);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 426);
  const { request } = await import("node:http");
  const upgrade = (path, headers = {}) => new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": Buffer.alloc(16, 7).toString("base64"), ...headers } });
    sent.on("response", (response) => resolve(response.statusCode));
    sent.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    sent.on("error", reject);
    sent.end();
  });
  assert.equal(await upgrade("/"), 101);
  assert.equal(await upgrade("/other"), 400);
  assert.equal(await upgrade("/", { "Sec-WebSocket-Version": "8" }), 400);
  assert.equal(await upgrade("/", { "Sec-WebSocket-Key": "short" }), 400);
});

test("pushed frames go only to welcomed clients, numbered 1, 2, 3 per client, each naming the run", async (t) => {
  const { push, port, token } = await pushServer(t);
  const early = pushClient(port);
  await early.opened;
  early.send({ t: "hello", token });
  await early.next(1);
  const silent = pushClient(port);
  await silent.opened;
  push.send("line", { first: 1, at: 0, text: '{"seq":1}' });
  const late = pushClient(port);
  await late.opened;
  late.send({ t: "hello", token });
  await late.next(1);
  push.send("live", { live: { rev: 2 } });
  assert.deepEqual(await early.next(3), [
    { t: "welcome", n: 1, run: 3, protocol: 1, version: "9.9.9" },
    { t: "line", n: 2, run: 3, first: 1, at: 0, text: '{"seq":1}' },
    { t: "live", n: 3, run: 3, live: { rev: 2 } },
  ]);
  assert.deepEqual(await late.next(2), [{ t: "welcome", n: 1, run: 3, protocol: 1, version: "9.9.9" }, { t: "live", n: 2, run: 3, live: { rev: 2 } }]);
  assert.deepEqual(silent.frames, []);
  for (const client of [early, silent, late]) client.socket.close();
});

test("a client may hold at most the window of unacked frames: the host drops the rest, and the ack that frees the window brings a resync", async (t) => {
  const { push, port, token } = await pushServer(t);
  const client = pushClient(port);
  await client.opened;
  client.send({ t: "hello", token });
  await client.next(1);
  for (let seq = 1; seq <= 6; seq += 1) push.send("line", { first: 1, at: seq, text: `{"seq":${seq}}` });
  await client.next(PUSH_LIMITS.pushWindow);
  await sleep(100);
  assert.deepEqual(client.frames.map((frame) => [frame.t, frame.n]), [["welcome", 1], ["line", 2], ["line", 3], ["line", 4]]);
  client.send({ t: "ack", n: 9 });
  client.send({ t: "ack", n: 0 });
  await sleep(50);
  assert.equal(client.frames.length, 4, "an ack past what was sent, or not past the last ack, frees nothing");
  client.send({ t: "ack", n: 2 });
  const frames = await client.next(5);
  assert.deepEqual(frames.at(-1), { t: "resync", n: 5, run: 3 });
  push.send("line", { first: 1, at: 7, text: '{"seq":7}' });
  push.send("line", { first: 1, at: 8, text: '{"seq":8}' });
  assert.deepEqual((await client.next(6)).at(-1), { t: "line", n: 6, run: 3, first: 1, at: 7, text: '{"seq":7}' });
  await sleep(50);
  assert.equal(client.frames.length, 6, "frames 3 to 6 fill the window again, so line 8 is dropped");
  client.send({ t: "ack", n: 6 });
  assert.deepEqual((await client.next(7)).at(-1), { t: "resync", n: 7, run: 3 });
  client.socket.close();
});

test("the push listener closes a client whose frame passes the frame limit", async (t) => {
  const { port, token } = await pushServer(t);
  const client = pushClient(port);
  await client.opened;
  client.send({ t: "hello", token, pad: "x".repeat(PUSH_LIMITS.pushFrame) });
  assert.equal(await client.closed, 1002);
  assert.deepEqual(client.frames, []);
});

test("wsFrames reads masked frames split anywhere, and refuses an unmasked or fragmented frame", async () => {
  const { wsFrames } = await import(join(SOURCE, "host.mjs"));
  const masked = (opcode, text, fin = true) => {
    const payload = Buffer.from(text);
    const mask = Buffer.from([1, 2, 3, 4]);
    const head = payload.length < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | payload.length]) : Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, payload.length >> 8, payload.length & 255]);
    return Buffer.concat([head, mask, Buffer.from(payload.map((byte, index) => byte ^ mask[index & 3]))]);
  };
  const both = Buffer.concat([masked(1, "héllo"), masked(1, "y".repeat(300))]);
  for (let cut = 0; cut <= both.length; cut += 1) {
    const first = wsFrames(both.subarray(0, cut), 1024);
    const second = wsFrames(Buffer.concat([first.rest, both.subarray(cut)]), 1024);
    assert.deepEqual([...first.frames, ...second.frames].map((frame) => [frame.opcode, frame.payload.toString()]), [[1, "héllo"], [1, "y".repeat(300)]]);
    assert.equal(second.rest.length, 0);
  }
  assert.throws(() => wsFrames(Buffer.from([0x81, 0x01, 0x41]), 1024));
  assert.throws(() => wsFrames(masked(1, "part", false), 1024));
  assert.throws(() => wsFrames(masked(1, "y".repeat(300)), 100));
});

test("a running host names its push port and token in state.json, pushes each log line and state to a welcomed client as it writes them, and closes the listener when it ends", async (t) => {
  const { ctx } = await session(t, []);
  const target = await waitFor(() => state(ctx).push);
  assert.ok(Number.isInteger(target.port) && target.port > 0);
  assert.match(target.token, /^[0-9a-f]{64}$/);
  for (const address of await outsideAddresses()) assert.equal(await refused(address, target.port), true, address);
  const client = pushClient(target.port);
  await client.opened;
  client.send({ t: "hello", token: target.token });
  const [welcome] = await client.next(1);
  assert.deepEqual(welcome, { t: "welcome", n: 1, run: 1, protocol: 1, version: "1.31.0" });
  client.socket.addEventListener("message", (event) => client.send({ t: "ack", n: JSON.parse(event.data).n }));
  const id = command(ctx, { cmd: "unqueue", qid: randomUUID() });
  const pushed = await waitFor(() => client.frames.find((frame) => frame.t === "line" && JSON.parse(frame.text).cmd_id === id));
  const line = log(ctx).find((entry) => entry.cmd_id === id);
  assert.deepEqual(JSON.parse(pushed.text), line);
  const segment = readFileSync(join(folder(ctx), "log", `${String(pushed.first).padStart(12, "0")}.jsonl`));
  assert.equal(segment.subarray(pushed.at, pushed.at + bytes(pushed.text) + 1).toString(), `${pushed.text}\n`);
  assert.equal(pushed.run, 1);
  await waitFor(() => client.frames.some((frame) => frame.t === "state" && frame.n > pushed.n));
  command(ctx, { cmd: "stop" });
  await client.closed;
  assert.equal(state(ctx).ended.reason, "stopped");
  assert.equal(state(ctx).push, null);
  assert.deepEqual(client.frames.map((frame) => frame.n), client.frames.map((_, index) => index + 1));
  assert.equal(await refused("127.0.0.1", target.port), true);
});

test("the push listener drops a connection that never finishes its headers within the hello wait, and frees its slot", async (t) => {
  const { port, token } = await pushServer(t, { ...PUSH_LIMITS, pushClients: 1 });
  const { connect } = await import("node:net");
  const opened = Date.now();
  const stalled = connect({ host: "127.0.0.1", port });
  await new Promise((resolve) => stalled.once("connect", resolve));
  stalled.write("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n");
  let answer = "";
  stalled.on("data", (data) => (answer += data));
  await new Promise((resolve) => stalled.once("close", resolve));
  assert.match(answer, /^HTTP\/1\.1 408 /);
  const took = Date.now() - opened;
  assert.ok(took < PUSH_LIMITS.pushAuth * 3, `${took} ms`);
  const client = pushClient(port);
  await client.opened;
  client.send({ t: "hello", token });
  assert.deepEqual((await client.next(1))[0].t, "welcome");
  client.socket.close();
});

test("createLog names each pushed line's byte offset in its segment, counting a non-ASCII line in UTF-8 bytes", async (t) => {
  const { createLog } = await import(join(SOURCE, "host.mjs"));
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "log"));
  const state = { segments: [], first_seq: 1 };
  const frames = [];
  const log = createLog(dir, state, () => {}, (frame) => frames.push(frame));
  log({ kind: "notice", level: "info", source: "host", text: "Héllo 😀 ✓ — ünïcödé" });
  log({ kind: "notice", level: "info", source: "host", text: "plain" });
  assert.equal(frames.length, 2);
  assert.ok(frames[0].text.length < bytes(frames[0].text), "the first line holds multi-byte characters");
  assert.deepEqual([frames[0].first, frames[0].at, frames[1].first], [1, 0, 1]);
  assert.equal(frames[1].at, bytes(frames[0].text) + 1);
  const segment = readFileSync(join(dir, "log", "000000000001.jsonl"));
  assert.equal(segment.subarray(frames[1].at).toString(), `${frames[1].text}\n`);
  assert.equal(JSON.parse(frames[1].text).text, "plain");
});
