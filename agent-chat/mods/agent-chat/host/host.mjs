import { randomUUID } from "node:crypto";
import { accessSync, chmodSync, constants, linkSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const KIB = 1024;
const MIB = KIB * KIB;

const LIMITS = {
  beat: 2000,
  stale: 15000,
  segment: 256 * KIB,
  line: 128 * KIB,
  string: 32 * KIB,
  state: 512 * KIB,
  init: 512 * KIB,
  runLog: 32 * MIB,
  live: 256 * KIB,
  liveText: 64 * KIB,
  liveRate: 100,
  tasks: 50,
  retention: 30 * 24 * 60 * 60 * 1000,
  initString: 2 * KIB,
  taskDescription: KIB,
  text: 2 * KIB,
  notices: 50,
  noticeWindow: 60000,
  stop: 5000,
};

const STDERR_KEPT = 8 * KIB;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MODES = ["default", "acceptEdits", "bypassPermissions", "plan", "dontAsk", "auto"];
const PRIVATE = 0o600;
const FOLDER = 0o700;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const SDK = "@anthropic-ai/claude-agent-sdk";
const SDK_LINE_KEEP = ["type", "subtype", "uuid", "parent_tool_use_id"];
const UNCUT = { queue: /^items\.\d+\.text$/, exit: /^unsent\.\d+\.text$/ };
const STATE_UNCUT = /^(queue\.items|ended\.unsent)\.\d+\.text$/;
const ENDED_TASK = new Set(["completed", "failed", "killed"]);
const SIGNALS = ["SIGTERM", "SIGHUP", "SIGINT"];
const STRIPPED_ENV = /^(HC_|HERDR_)|^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT)$/;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bytes = (text) => Buffer.byteLength(text);
const size = (value) => bytes(JSON.stringify(value));

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function writeJson(dir, name, value) {
  const tmp = join(dir, `.${name}.tmp`);
  rmSync(tmp, { force: true });
  writeFileSync(tmp, JSON.stringify(value), { mode: PRIVATE });
  renameSync(tmp, join(dir, name));
}

function head(text, max) {
  if (text.length * 3 <= max || bytes(text) <= max) return text;
  const buf = Buffer.from(text);
  let end = max;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString();
}

function tail(text, max) {
  if (text.length * 3 <= max || bytes(text) <= max) return text;
  const buf = Buffer.from(text);
  let start = buf.length - max;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  return buf.subarray(start).toString();
}

function cutStrings(value, max, cuts, keep = () => false, path = "") {
  const at = (key) => (path ? `${path}.${key}` : String(key));
  if (typeof value === "string") {
    if (keep(path)) return value;
    const short = head(value, max);
    if (short !== value) cuts.push(path);
    return short;
  }
  if (Array.isArray(value)) return value.map((item, index) => cutStrings(item, max, cuts, keep, at(index)));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cutStrings(item, max, cuts, keep, at(key))]));
  return value;
}

function pick(value, keys) {
  return Object.fromEntries(keys.filter((key) => value?.[key] !== undefined).map((key) => [key, value[key]]));
}

function dropped(line) {
  const envelope = pick(line, ["seq", "at", "kind"]);
  if (line.kind === "sdk" || line.kind === "history") {
    const msg = pick(line.msg, SDK_LINE_KEEP);
    if (line.msg?.message?.id !== undefined) msg.message = { id: line.msg.message.id };
    return { ...envelope, msg, dropped: true };
  }
  if (line.kind === "request") {
    const { input, suggestions, cut, ...rest } = line;
    return { ...rest, dropped: true };
  }
  const scalars = Object.fromEntries(Object.entries(line).filter(([, item]) => item === null || typeof item !== "object" && typeof item !== "string"));
  return { ...scalars, ...envelope, dropped: true };
}

function fitLine(line) {
  const cuts = [];
  const uncut = UNCUT[line.kind];
  const cutLine = cutStrings(line, LIMITS.string, cuts, (path) => uncut?.test(path) ?? false);
  if (cuts.length) cutLine.cut = cuts;
  return size(cutLine) + 1 <= LIMITS.line ? cutLine : dropped(cutLine);
}

function fitInit(response) {
  const init = cutStrings(response, LIMITS.initString, []);
  const objects = (list) => (Array.isArray(list) ? list.filter((item) => item && typeof item === "object") : []);
  const steps = [
    () => objects(init.commands).forEach((command) => (delete command.description, delete command.argumentHint)),
    () => [...objects(init.agents), ...objects(init.models)].forEach((item) => delete item.description),
  ];
  for (const step of steps) {
    if (size(init) <= LIMITS.init) break;
    step();
    init.dropped = true;
  }
  return init;
}

function parseRun(args) {
  const valued = { "--id": "id", "--model": "model", "--permission-mode": "permissionMode", "--claude": "claude" };
  const opts = { resume: false };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (seen.has(arg)) throw new Error(`${arg} is given twice`);
    seen.add(arg);
    if (arg === "--resume") {
      opts.resume = true;
      continue;
    }
    if (!valued[arg]) throw new Error(`unknown argument ${JSON.stringify(arg)}`);
    if (index + 1 >= args.length || args[index + 1] === "") throw new Error(`${arg} needs a value`);
    opts[valued[arg]] = args[++index];
  }
  if (!UUID.test(opts.id ?? "")) throw new Error("--id must be a lowercase UUID");
  if (opts.permissionMode !== undefined && !MODES.includes(opts.permissionMode)) throw new Error(`--permission-mode must be one of ${MODES.join(", ")}`);
  return opts;
}

function running(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

const young = (at) => Number.isFinite(at) && Date.now() - at < LIMITS.stale;
const fresh = (dir, lock) => young(lock?.at) || young(readJson(join(dir, "state.json"))?.beat_at);

async function held(dir) {
  const lock = readJson(join(dir, "lock"));
  if (!running(lock?.pid)) return false;
  if (fresh(dir, lock)) return true;
  await sleep(2 * LIMITS.beat);
  return running(lock.pid) && fresh(dir, readJson(join(dir, "lock")));
}

function create(path) {
  const tmp = join(dirname(path), `.claim.${randomUUID()}.tmp`);
  writeFileSync(tmp, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: "wx", mode: PRIVATE });
  try {
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function takeLock(dir) {
  const path = join(dir, "lock");
  const gate = join(dir, ".takeover");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (create(path)) return true;
    const seen = readText(path);
    if (await held(dir)) return false;
    if (!create(gate)) {
      if (young(readJson(gate)?.at)) return false;
      rmSync(gate, { force: true });
      continue;
    }
    try {
      if (readText(path) === seen) rmSync(path, { force: true });
      if (create(path)) return true;
    } finally {
      rmSync(gate, { force: true });
    }
  }
  return false;
}

function siblings(hosts, id) {
  return readdirSync(hosts, { withFileTypes: true }).filter((entry) => entry.isDirectory() && UUID.test(entry.name) && entry.name !== id).map((entry) => join(hosts, entry.name));
}

async function sessionTaken(hosts, id, session) {
  for (const other of siblings(hosts, id)) if (readJson(join(other, "state.json"))?.session_id === session && (await held(other))) return true;
  return false;
}

async function prune(hosts, id) {
  for (const other of siblings(hosts, id)) {
    const state = readJson(join(other, "state.json"));
    const since = state?.ended ? state.ended.at : state?.beat_at;
    if (!Number.isFinite(since) || Date.now() - since <= LIMITS.retention) continue;
    if (!(await held(other))) rmSync(other, { recursive: true, force: true });
  }
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function findClaude(given) {
  if (given !== undefined) {
    const path = resolve(given);
    try {
      return statSync(path).isFile() ? path : null;
    } catch {
      return null;
    }
  }
  const folders = (process.env.PATH ?? "").split(delimiter).filter((folder) => isAbsolute(folder));
  const found = folders.map((folder) => join(folder, "claude")).find(executable);
  if (found) return found;
  const local = join(homedir(), ".local", "bin", "claude");
  return executable(local) ? local : null;
}

function childEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !STRIPPED_ENV.test(name)));
}

function older(version, than) {
  const parts = (text) => String(text).split(/[^0-9]+/).filter(Boolean).map(Number);
  const [a, b] = [parts(version), parts(than)];
  for (let index = 0; index < Math.max(a.length, b.length); index++) if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) < (b[index] ?? 0);
  return false;
}

function clock(at) {
  return new Date(at).toTimeString().slice(0, 8);
}

function describe(line) {
  const block = line.msg?.message?.content?.[0];
  const detail = {
    sdk: () => [line.msg?.type, line.msg?.subtype, line.msg?.state, block?.type, block?.name, block?.text].filter((part) => typeof part === "string").join(" "),
    start: () => `run ${line.run} ${line.session_id} ${line.cwd}`,
    initialize: () => `Claude Code ${line.claude_code_version}`,
    notice: () => `${line.level} ${line.text}`,
    exit: () => `${line.reason} ${line.code}${line.error ? ` ${line.error}` : ""}`,
  }[line.kind];
  return `${clock(line.at)} ${line.kind} ${(detail?.() ?? "").replace(/\s+/g, " ")}`.slice(0, 200).trimEnd();
}

function createLog(dir, state, wrote) {
  const folder = join(dir, "log");
  let seq = 0;
  let fd = null;
  const name = (first) => join(folder, `${String(first).padStart(12, "0")}.jsonl`);
  return (entry) => {
    const number = seq + 1;
    const line = fitLine({ seq: number, at: Date.now(), ...entry });
    const text = `${JSON.stringify(line)}\n`;
    const length = bytes(text);
    if (!state.segments.length || state.segments.at(-1).bytes + length > LIMITS.segment) {
      const next = openSync(name(number), "a", PRIVATE);
      if (fd !== null) closeSync(fd);
      fd = next;
      state.segments.push({ first: number, bytes: 0 });
    }
    writeSync(fd, text);
    seq = number;
    state.segments.at(-1).bytes += length;
    while (state.segments.length > 1 && state.segments.reduce((sum, segment) => sum + segment.bytes, 0) > LIMITS.runLog) {
      rmSync(name(state.segments.shift().first), { force: true });
      state.first_seq = state.segments[0].first;
    }
    process.stdout.write(`${describe(line)}\n`);
    wrote();
    return line;
  };
}

function createNotices(log) {
  let start = 0;
  let count = 0;
  let skipped = 0;
  const flush = () => {
    if (skipped) log({ kind: "notice", level: "warn", source: "host", text: `Left out ${skipped} notices in one minute.` });
    skipped = 0;
  };
  const roll = () => {
    if (Date.now() - start < LIMITS.noticeWindow) return;
    flush();
    start = Date.now();
    count = 0;
  };
  return {
    write(level, source, text) {
      roll();
      if (count >= LIMITS.notices) return void skipped++;
      count++;
      log({ kind: "notice", level, source, text: head(text, LIMITS.text) });
    },
    roll,
    flush,
  };
}

function createLive(dir, run) {
  let rev = 0;
  let message = null;
  let thinking = null;
  let last = 0;
  let timer = null;
  const fit = (block, max = LIMITS.liveText) => {
    const kept = tail(block.text, max);
    if (kept === block.text) return;
    block.cut += [...block.text.slice(0, block.text.length - kept.length)].length;
    block.text = kept;
  };
  const write = () => {
    clearTimeout(timer);
    timer = null;
    last = Date.now();
    const doc = () => ({ protocol: 1, run, rev: rev + 1, at: last, thinking_tokens: thinking, message });
    for (let excess = size(doc()) - LIMITS.live; excess > 0; excess = size(doc()) - LIMITS.live) {
      const block = message?.blocks.find((item) => item.text);
      if (!block) break;
      fit(block, Math.max(0, bytes(block.text) - excess));
    }
    rev++;
    writeJson(dir, "live.json", doc());
  };
  const later = () => {
    if (!timer) timer = setTimeout(write, Math.max(0, last + LIMITS.liveRate - Date.now()));
  };
  const open = (msg) => (message ??= { api_message_id: msg.api_message_id ?? null, parent_tool_use_id: null, blocks: [] });
  return {
    event(msg) {
      const event = msg.event ?? {};
      if (msg.parent_tool_use_id !== null && msg.parent_tool_use_id !== undefined) return;
      if (event.type === "message_start") message = { api_message_id: event.message?.id ?? msg.api_message_id ?? null, parent_tool_use_id: null, blocks: [] };
      else if (event.type === "content_block_start") {
        const start = event.content_block ?? {};
        const block = { index: event.index, type: start.type, text: start.text ?? start.thinking ?? "", cut: 0, seq: null };
        if (start.type === "tool_use") Object.assign(block, { name: start.name, id: start.id });
        open(msg).blocks.push(block);
      } else if (event.type === "content_block_delta") {
        const block = message?.blocks.find((item) => item.index === event.index);
        const delta = event.delta ?? {};
        const text = { text_delta: delta.text, thinking_delta: delta.thinking, input_json_delta: delta.partial_json }[delta.type];
        if (!block || typeof text !== "string") return;
        block.text += text;
        fit(block);
      } else if (event.type === "message_stop") message = null;
      else return;
      later();
    },
    thinking(tokens) {
      thinking = Number.isFinite(tokens) ? tokens : null;
      later();
    },
    assistant(msg, seq) {
      const type = msg.message?.content?.[0]?.type;
      if (msg.parent_tool_use_id || !message || msg.message?.id !== message.api_message_id) return;
      const block = message.blocks.findLast((item) => item.seq === null && item.type === type);
      if (!block) return;
      block.seq = seq;
      write();
    },
    turnEnded() {
      if (thinking === null) return;
      thinking = null;
      later();
    },
    stop() {
      clearTimeout(timer);
      timer = null;
    },
    close() {
      clearTimeout(timer);
      if (!rev && !timer && message === null) return;
      message = null;
      write();
    },
  };
}

function trackTask(tasks, msg) {
  const index = tasks.findIndex((task) => task.task_id === msg.task_id);
  const description = (text) => (typeof text === "string" ? head(text, LIMITS.taskDescription) : null);
  if (msg.subtype === "task_started") {
    if (index >= 0) tasks.splice(index, 1);
    tasks.push({ task_id: msg.task_id, tool_use_id: msg.tool_use_id ?? null, description: description(msg.description), subagent_type: msg.subagent_type ?? null, task_type: msg.task_type ?? null, started_at: Date.now(), last_tool_name: null, usage: null });
    tasks.splice(0, Math.max(0, tasks.length - LIMITS.tasks));
  } else if (index < 0) return;
  else if (msg.subtype === "task_progress") Object.assign(tasks[index], { description: description(msg.description) ?? tasks[index].description, last_tool_name: msg.last_tool_name ?? tasks[index].last_tool_name, usage: msg.usage ?? tasks[index].usage });
  else if (msg.subtype === "task_notification" || (msg.subtype === "task_updated" && ENDED_TASK.has(msg.patch?.status))) tasks.splice(index, 1);
}

function observe(state, msg) {
  if (msg.type === "result") state.session_state = "idle";
  if (msg.type !== "system") return;
  if (msg.subtype === "init") {
    if (UUID.test(msg.session_id ?? "")) state.session_id = msg.session_id;
    if (typeof msg.model === "string") state.model = msg.model;
    if (typeof msg.permissionMode === "string") state.permission_mode = msg.permissionMode;
    state.session_state = "running";
  } else if (msg.subtype === "status" && typeof msg.permissionMode === "string") state.permission_mode = msg.permissionMode;
  else if (msg.subtype === "session_state_changed" && typeof msg.state === "string") state.session_state = msg.state;
  else if (msg.subtype?.startsWith("task_")) trackTask(state.tasks, msg);
}

function failure(error, stderr) {
  const message = head(String(error?.message ?? error), LIMITS.text);
  const text = `${message}\n${stderr}`;
  if (/Session ID \S+ is already in use/.test(text)) return { code: 6, reason: "session-exists", error: message };
  if (/No conversation found with session ID/.test(text)) return { code: 6, reason: "session-not-found", error: message };
  return { code: 1, reason: "claude-failed", signal: /terminated by signal (SIG[A-Z0-9]+)/.exec(text)?.[1] ?? null, error: message };
}

function refuse(code, reason) {
  process.stderr.write(`agent-chat host: ${reason}\n`);
  return code;
}

async function run(args) {
  let opts;
  try {
    opts = parseRun(args);
  } catch (error) {
    return refuse(2, error.message);
  }
  let version, sdk, claudeCodeVersion;
  try {
    version = JSON.parse(readFileSync(join(HERE, "version.json"), "utf8"));
    sdk = await import(SDK);
    claudeCodeVersion = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.resolve(SDK))), "package.json"), "utf8")).claudeCodeVersion;
  } catch (error) {
    return refuse(4, `the install is broken: ${error.message}`);
  }

  const hosts = join(ROOT, "hosts");
  const dir = join(hosts, opts.id);
  const lock = join(dir, "lock");
  let created = false;
  try {
    statSync(dir);
  } catch {
    created = true;
  }
  mkdirSync(dir, { recursive: true, mode: FOLDER });
  if (!(await takeLock(dir))) return refuse(3, `another host runs for ${opts.id}`);
  const old = readJson(join(dir, "state.json"));
  const session = opts.resume && UUID.test(old?.session_id ?? "") ? old.session_id : opts.id;
  const ours = () => readJson(lock)?.pid === process.pid;
  if (await sessionTaken(hosts, opts.id, session)) {
    if (ours()) {
      rmSync(lock, { force: true });
      if (created && !readdirSync(dir).length) rmdirSync(dir);
    }
    return refuse(3, `another host runs for session ${session}`);
  }
  await prune(hosts, opts.id);
  if (!ours()) return refuse(3, `the lock for ${opts.id} was taken while this host started`);

  const runNumber = (Number.isInteger(old?.run) ? old.run : 0) + 1;
  for (const name of ["log", "live.json", "init.json"]) rmSync(join(dir, name), { recursive: true, force: true });
  mkdirSync(join(dir, "in"), { mode: FOLDER, recursive: true });
  for (const entry of readdirSync(join(dir, "in"), { withFileTypes: true })) if (!entry.isDirectory()) rmSync(join(dir, "in", entry.name), { force: true });
  mkdirSync(join(dir, "log"), { mode: FOLDER });
  for (const folder of [hosts, dir, join(dir, "log"), join(dir, "in")]) chmodSync(folder, FOLDER);

  const now = Date.now();
  const state = { protocol: version.protocol, version: version.version, id: opts.id, run: runNumber, pid: process.pid, started_at: now, beat_at: now, session_id: session, cwd: process.cwd(), model: opts.model ?? null, permission_mode: opts.permissionMode ?? "default", session_state: "idle", first_seq: 1, segments: [], requests: [], queue: { paused: false, items: [] }, bangs: [], pending_context: 0, tasks: [], ended: null };
  let pending = null;
  let lost = false;
  const saveState = () => {
    if (lost) return;
    clearImmediate(pending);
    pending = null;
    state.beat_at = Date.now();
    writeJson(dir, "state.json", cutStrings(state, LIMITS.string, [], (path) => STATE_UNCUT.test(path)));
  };
  const changed = () => {
    if (!pending && !state.ended && !lost) pending = setImmediate(saveState);
  };
  saveState();
  const log = createLog(dir, state, changed);
  const notices = createNotices(log);
  const live = createLive(dir, runNumber);
  const claude = findClaude(opts.claude);
  log({ kind: "start", protocol: version.protocol, version: version.version, run: runNumber, id: opts.id, session_id: session, resume: opts.resume, cwd: state.cwd, claude, sdk: version.sdk, node: process.version });
  let loseLock;
  const lockLost = new Promise((resolve) => (loseLock = resolve));
  const lose = () => {
    lost = true;
    clearInterval(beat);
    clearImmediate(pending);
    live.stop();
    loseLock({ lost: true });
  };
  const beat = setInterval(() => {
    if (!ours()) return lose();
    notices.roll();
    saveState();
  }, LIMITS.beat);

  let stderr = "";
  let partial = "";
  const takeStderr = (data) => {
    if (lost) return;
    stderr = tail(stderr + data, STDERR_KEPT);
    const lines = (partial + data).split("\n");
    partial = tail(lines.pop(), STDERR_KEPT);
    for (const line of lines) if (line.trim()) notices.write("warn", "claude-stderr", line);
  };

  let open = 0;
  const holdRequest = (signal) =>
    new Promise((resolve) => {
      const close = () => {
        open--;
        if (!open && state.session_state === "requires_action") state.session_state = "running";
        changed();
        resolve({ behavior: "deny", message: "The request was withdrawn." });
      };
      open++;
      state.session_state = "requires_action";
      changed();
      if (signal.aborted) close();
      else signal.addEventListener("abort", close, { once: true });
    });

  let q;
  const converse = async () => {
    try {
      q = sdk.query({
        prompt: (async function* () {
          await new Promise(() => {});
        })(),
        options: {
          pathToClaudeCodeExecutable: claude,
          cwd: state.cwd,
          ...(opts.resume ? { resume: session } : { sessionId: session }),
          permissionMode: state.permission_mode,
          ...(opts.model ? { model: opts.model } : {}),
          settingSources: ["user", "project", "local"],
          includePartialMessages: true,
          thinking: { type: "adaptive", display: "summarized" },
          extraArgs: { "replay-user-messages": null },
          canUseTool: (_tool, _input, { signal }) => holdRequest(signal),
          stderr: takeStderr,
          env: childEnv(),
        },
      });
      let response;
      try {
        response = await q.initializationResult();
      } catch (error) {
        return failure(error, stderr);
      }
      writeJson(dir, "init.json", fitInit(response));
      log({ kind: "initialize", claude_code_version: response.claude_code_version ?? null });
      if (response.claude_code_version && claudeCodeVersion && older(response.claude_code_version, claudeCodeVersion)) notices.write("warn", "host", `Claude Code ${response.claude_code_version} is older than ${claudeCodeVersion}, the version this host's SDK was built for.`);
      const messages = q[Symbol.asyncIterator]();
      for (;;) {
        let next;
        try {
          next = await messages.next();
        } catch (error) {
          return failure(error, stderr);
        }
        if (lost) return null;
        if (next.done) return { code: 0, reason: "claude-exited" };
        const msg = next.value;
        if (msg.type === "stream_event") live.event(msg);
        else if (msg.type === "system" && msg.subtype === "thinking_tokens") live.thinking(msg.estimated_tokens);
        else {
          const line = log({ kind: "sdk", msg });
          if (msg.type === "assistant") live.assistant(msg, line.seq);
          if (msg.type === "result") live.turnEnded();
          observe(state, msg);
          changed();
        }
      }
    } catch (error) {
      q?.close();
      return { code: 1, reason: "host-error", error: head(String(error?.stack ?? error), LIMITS.text) };
    }
  };

  let signalled = null;
  let force, onSignal;
  const forced = new Promise((resolve) => (force = resolve));
  const caught = new Promise((resolve) => (onSignal = resolve));
  const catchSignal = (name) => {
    if (signalled) return force();
    signalled = { code: 0, reason: "signal", signal: name };
    onSignal(signalled);
  };
  for (const name of SIGNALS) process.on(name, catchSignal);
  const endClaude = async () => {
    const child = q?.transport?.process;
    q?.close();
    const alive = () => Boolean(child) && child.exitCode === null && !child.signalCode;
    if (!alive()) return;
    const ended = new Promise((resolve) => child.once("exit", resolve));
    await Promise.race([ended, forced, sleep(LIMITS.stop)]);
    if (!alive()) return;
    child.kill("SIGKILL");
    await Promise.race([ended, sleep(LIMITS.stop)]);
  };

  const outcome = claude ? await Promise.race([converse(), lockLost, caught]) : { code: 5, reason: "claude-not-found", error: "No claude program was found." };
  if (outcome === signalled) {
    if (!ours()) lose();
    await endClaude();
  }
  if (!lost && !ours()) lose();
  if (lost) {
    q?.close();
    process.stdout.write(`${clock(Date.now())} exit lock-lost 1\n`);
    return refuse(1, `the lock for ${opts.id} no longer names this host, so it stopped without writing more`);
  }
  if (partial.trim()) notices.write("warn", "claude-stderr", partial);
  notices.flush();
  log({ kind: "exit", code: outcome.code, signal: outcome.signal ?? null, reason: outcome.reason, error: outcome.error ?? null, unsent: [] });
  clearInterval(beat);
  live.close();
  state.queue = { ...state.queue, items: [] };
  state.ended = { at: Date.now(), code: outcome.code, reason: outcome.reason, unsent: [] };
  saveState();
  rmSync(lock, { force: true });
  return outcome.code;
}

const COMMANDS = { run };

async function main([name, ...args]) {
  const command = COMMANDS[name];
  const code = command ? await command(args) : refuse(2, `unknown subcommand ${JSON.stringify(name ?? "")}`);
  await new Promise((done) => process.stdout.write("", done));
  process.exit(code);
}

main(process.argv.slice(2));
