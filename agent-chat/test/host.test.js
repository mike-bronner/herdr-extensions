import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const STREAM = fileURLToPath(new URL("./fixtures/stream/", import.meta.url));
const NODE_DIR = dirname(process.execPath);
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
const hidden = (msg) => msg.type.startsWith("control_") || msg.type === "stream_event" || msg.subtype === "thinking_tokens" || msg.sdk_host_only === true;
const logged = (name) => fixture(name).filter((line) => line.dir === "out" && !hidden(line.msg)).map((line) => line.msg);

function setup(t, { sdk = true } = {}) {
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
    rmSync(base, { recursive: true, force: true });
  });
  const version = join(base, "root", "host", "1.0.0");
  mkdirSync(version, { recursive: true });
  for (const file of ["host.mjs", "version.json", "package.json"]) cpSync(join(SOURCE, file), join(version, file));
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
  const run = { child, done, record: () => (existsSync(record) ? parseLines(readFileSync(record, "utf8")) : []) };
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
    assert.deepEqual(lines.map((line) => line.kind), ["start", "initialize", ...logged(name).map(() => "sdk"), "exit"]);
    assert.deepEqual(kinds(lines, "sdk").map((line) => line.msg), logged(name));
    assert.ok(lines.every((line) => !("cut" in line) && !("dropped" in line)));
    assert.deepEqual(state(ctx).tasks, []);
    assert.equal(state(ctx).session_state, "idle");
  });
}

const TRIGGERS = { init: "init", result: "result", request: "request" };
const trigger = (line) => (line.dir !== "out" ? null : line.msg.subtype === "init" ? TRIGGERS.init : line.msg.type === "result" ? TRIGGERS.result : isRequest(line) ? TRIGGERS.request : null);

function checkpoints(name) {
  const lines = fixture(name).filter((line) => line.dir !== "exit");
  const at = (test) => lines.flatMap((line, index) => (test(line) ? [index] : []));
  const triggers = at(trigger);
  const changes = at((line) => line.dir === "out" && line.msg.subtype === "session_state_changed");
  const points = [{ end: triggers[0], expected: "idle", request: -1 }];
  triggers.forEach((index, order) => {
    const kind = trigger(lines[index]);
    const recorded = kind === TRIGGERS.result ? changes.find((change) => change > index) : changes.findLast((change) => change < index);
    points.push({ end: kind === TRIGGERS.request ? index + 1 : triggers[order + 1] ?? lines.length, expected: lines[recorded].msg.state, request: kind === TRIGGERS.request ? index : -1 });
  });
  return points.map((point) => ({ ...point, lines: withdrawn(lines.slice(0, point.end), point.request), requestId: lines[point.request]?.msg.request_id }));
}

for (const name of ["plain", "tool", "ask", "bash", "interrupt"]) {
  test(`state.json session_state follows the recorded ${name} session: idle before a turn, running from its init, requires_action on an open request, idle on its result`, async (t) => {
    const ctx = setup(t);
    for (const point of checkpoints(name)) {
      rmSync(ctx.hosts, { recursive: true, force: true });
      const run = start(ctx, ["run", "--id", ID], { wire: wire(ctx, point.lines), hold: true });
      const last = point.lines.filter((line) => line.dir === "out" && !hidden(line.msg)).at(-1)?.msg;
      const reached = () => state(ctx).session_state === point.expected && (last ? JSON.stringify(kinds(log(ctx), "sdk").at(-1)?.msg) === JSON.stringify(last) : kinds(log(ctx), "initialize").length === 1);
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

test("a request Claude Code withdraws ends requires_action and the session runs on", async (t) => {
  const ctx = setup(t);
  const request = fixture("bash").find(isRequest);
  const turn = { type: "system", subtype: "init", session_id: SESSION, model: "claude-opus-5-5", permissionMode: "default", uuid: randomUUID() };
  const after = assistant("after the withdrawal");
  const run = start(ctx, ["run", "--id", ID], { wire: wire(ctx, [INIT_LINE, { dir: "out", msg: turn }, { ...request, withdraw: true }, { dir: "out", msg: after }]), hold: true });
  await waitFor(() => kinds(log(ctx), "sdk").at(-1)?.msg.uuid === after.uuid && state(ctx).session_state === "running");
  assert.equal(state(ctx).session_state, "running");
  run.child.kill("SIGKILL");
});

test("the start line names the run, the session, the folder, the claude program and the versions", async (t) => {
  const ctx = setup(t);
  await host(ctx, ["run", "--id", ID]);
  const [first] = log(ctx);
  assert.deepEqual({ ...first, at: 0 }, { seq: 1, at: 0, kind: "start", protocol: 1, version: "1.0.0", run: 1, id: ID, session_id: ID, resume: false, cwd: ctx.project, claude: FAKE, sdk: SDK_VERSION, node: process.version });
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
  const run = start(ctx, ["run", "--id", ID, "--model", "sonnet", "--permission-mode", "plan"], { wire: custom(ctx, []), hold: true });
  const [{ argv }] = await waitFor(() => run.record().length && run.record());
  assert.equal(flag(argv, "model"), "sonnet");
  assert.equal(flag(argv, "permission-mode"), "plan");
  const current = await waitFor(() => state(ctx).segments.length && state(ctx));
  assert.equal(current.model, "sonnet");
  assert.equal(current.permission_mode, "plan");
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

test("partials go to live.json only, and a block gets the seq of its assistant line", async (t) => {
  const ctx = setup(t);
  const run = start(ctx, ["run", "--id", ID], { wire: prefix(ctx, "think", (msg) => msg.type === "assistant"), hold: true });
  const live = await waitFor(() => readJson(join(folder(ctx), "live.json")).message?.blocks[0]?.seq && readJson(join(folder(ctx), "live.json")));
  const out = fixture("think").filter((line) => line.dir === "out").map((line) => line.msg);
  const until = out.findIndex((msg) => msg.type === "assistant");
  const thinking = out.slice(0, until).filter((msg) => msg.event?.delta?.type === "thinking_delta").map((msg) => msg.event.delta.thinking).join("");
  const tokens = out.slice(0, until).filter((msg) => msg.subtype === "thinking_tokens").at(-1).estimated_tokens;
  const line = log(ctx).find((entry) => entry.seq === live.message.blocks[0].seq);
  assert.deepEqual({ ...live, at: 0, rev: 0 }, { protocol: 1, run: 1, rev: 0, at: 0, thinking_tokens: tokens, message: { api_message_id: out[until].message.id, parent_tool_use_id: null, blocks: [{ index: 0, type: "thinking", text: thinking, cut: 0, seq: line.seq }] } });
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
  assert.equal(result.record.length > 0, true);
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

test("a broken install with no SDK exits with code 4 and writes nothing", async (t) => {
  const ctx = setup(t, { sdk: false });
  const result = await host(ctx, ["run", "--id", ID]);
  assert.equal(result.code, 4);
  assert.match(result.stderr, /broken/);
  assert.equal(existsSync(ctx.hosts), false);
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
  assert.equal(readFileSync(join(folder(ctx), "lock"), "utf8"), taken);
  assert.equal(readFileSync(join(folder(ctx), "log", segments(ctx)[0]), "utf8"), before.log);
  assert.equal(readFileSync(join(folder(ctx), "state.json"), "utf8"), before.state);
  assert.deepEqual(kinds(log(ctx), "exit"), []);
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
  assert.deepEqual({ ...task, started_at: 0 }, { task_id: started.task_id, tool_use_id: started.tool_use_id, description: progress.description, subagent_type: started.subagent_type, task_type: started.task_type, started_at: 0, last_tool_name: progress.last_tool_name, usage: progress.usage });
  assert.ok(task.started_at >= current.started_at);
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
  const printed = result.stdout.split("\n").filter(Boolean);
  const lines = log(ctx);
  assert.equal(printed.length, lines.length);
  printed.forEach((text, index) => assert.match(text, new RegExp(`^\\d\\d:\\d\\d:\\d\\d ${lines[index].kind}\\b`)));
});
