import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { accessSync, chmodSync, constants, copyFileSync, cpSync, createReadStream, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, watch, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, hostname } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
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
  liveOutput: 8 * KIB,
  outputs: 8,
  outputPoll: 1000,
  tasks: 50,
  retention: 30 * 24 * 60 * 60 * 1000,
  initString: 2 * KIB,
  taskDescription: KIB,
  text: 2 * KIB,
  notices: 50,
  noticeWindow: 60000,
  stop: 5000,
  message: 64 * KIB,
  pendingItems: 20,
  pendingText: 96 * KIB,
  bangCommand: 16 * KIB,
  bangChars: 30000,
  bangOutput: 24 * KIB,
  bangTime: 120000,
  denyMessage: 8 * KIB,
  retry: 200,
  unreadable: 5000,
  applied: 256,
  tailWait: 25000,
  tailBytes: 256 * KIB,
  tailBytesMax: MIB,
  tailSettle: 100,
  tailPoll: 250,
  statusTitle: 192,
  statusMessage: 2048,
  sessions: 20,
  firstPrompt: 200,
  titleTail: 64 * KIB,
  historyEntries: 500,
  historyBytes: 4 * MIB,
  folderName: 200,
  mise: 5000,
  git: 5000,
  gh: 15000,
  refresh: 60000,
  toolOutput: 64 * KIB,
  settle: 400,
  quiet: 90000,
  interruptWait: 8000,
  spendRead: 4 * MIB,
  spendChunk: MIB,
  spendStep: 64 * KIB,
  spendRecent: 8,
  pushWindow: 4,
  pushAuth: 5000,
  pushClients: 8,
  pushFrame: 64 * KIB,
};

const STDERR_KEPT = 8 * KIB;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MODES = ["default", "acceptEdits", "bypassPermissions", "plan", "dontAsk", "auto"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const SETTING_SOURCES = ["user", "project", "local"];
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
const SEGMENT_FILE = /^\d{12}\.jsonl$/;
const TAIL_CODES = { unreadable: 1, "no-host": 3 };
const SPEND_USAGE = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];
const SUBAGENT_FILE = /^agent-(.+)\.jsonl$/;
const TOOL_USE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COMMAND_FILE = /^\d{13}-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const DENIED = "The user denied this in agent chat.";
const DENIED_WITH = "The user denied this in agent chat, with this note: ";
const ANNOTATION_FIELDS = ["notes", "preview"];
const STRIPPED_ENV = /^(HC_|HERDR_)|^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT)$/;
const HERDR_STATES = { idle: "idle", running: "working", requires_action: "blocked" };

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bytes = (text) => Buffer.byteLength(text);
const size = (value) => bytes(JSON.stringify(value));
const escaped = (text) => size(text) - 2;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const usable = (path) => typeof path === "string" && path.startsWith("/") && !/[\u0000-\u001f\u007f]/.test(path);
const quoted = (path) => (/[\s"]/.test(path) ? `"${path.replace(/["\\]/g, "\\$&")}"` : path);
const FENCE_END = /(^|\n) {0,3}(`{3,}|~{3,})[^\n]*$/;
const withPaths = (text, paths) => {
  if (!paths.length) return text;
  const body = text.trimEnd();
  return [body, paths.map(quoted).join(" ")].filter(Boolean).join(FENCE_END.test(body) ? "\n" : " ");
};
const plainText = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((block) => block?.type === "text").map((block) => block.text).join("\n") : "");
const bashBlock = ({ command, stdout, stderr }) => `<bash-input>${command}</bash-input>\n<bash-stdout>${stdout}</bash-stdout><bash-stderr>${stderr}</bash-stderr>`;
const segmentName = (first) => `${String(first).padStart(12, "0")}.jsonl`;
const rawText = (value) => JSON.stringify(value) ?? String(value);
const ruleText = (rule) => (!isObject(rule) || typeof rule.toolName !== "string" || (rule.ruleContent !== undefined && typeof rule.ruleContent !== "string") ? rawText(rule) : rule.ruleContent === undefined ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`);
const savedRules = (suggestion) => (Array.isArray(suggestion.rules) ? suggestion.rules : suggestion.rules === undefined ? [] : [suggestion.rules]).map(ruleText);

class Refused extends Error {
  constructor(error, extra = {}) {
    super(error);
    this.reply = { error, ...extra };
  }
}

function must(ok, error = "bad-command", extra) {
  if (!ok) throw new Refused(error, extra);
}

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

function parseArgs(args, valued, flags) {
  const opts = Object.fromEntries(Object.values(flags).map((name) => [name, false]));
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (seen.has(arg)) throw new Error(`${arg} is given twice`);
    seen.add(arg);
    if (Object.hasOwn(flags, arg)) {
      opts[flags[arg]] = true;
      continue;
    }
    if (!Object.hasOwn(valued, arg)) throw new Error(`unknown argument ${JSON.stringify(arg)}`);
    if (index + 1 >= args.length || args[index + 1] === "") throw new Error(`${arg} needs a value`);
    opts[valued[arg]] = args[++index];
  }
  return opts;
}

function withId(opts) {
  if (!UUID.test(opts.id ?? "")) throw new Error("--id must be a lowercase UUID");
  return opts;
}

function parseRun(args) {
  const opts = withId(parseArgs(args, { "--id": "id", "--model": "model", "--permission-mode": "permissionMode", "--claude": "claude", "--adopt": "adopt", "--config-dir": "configDir" }, { "--resume": "resume" }));
  if (opts.permissionMode !== undefined && !MODES.includes(opts.permissionMode)) throw new Error(`--permission-mode must be one of ${MODES.join(", ")}`);
  if (opts.adopt !== undefined && (!opts.resume || !usable(opts.adopt))) throw new Error("--adopt must be an absolute path, given with --resume");
  if (opts.configDir !== undefined && !usable(opts.configDir)) throw new Error("--config-dir must be an absolute path");
  return opts;
}

function parseTail(args) {
  const valued = { "--id": "id", "--from": "from", "--wait": "wait", "--max-bytes": "maxBytes", "--live-rev": "liveRev" };
  const opts = withId(parseArgs(args, valued, { "--with-init": "withInit" }));
  const count = (flag, min) => {
    const text = opts[valued[flag]];
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) < min) throw new Error(`${flag} must be a whole number of at least ${min}`);
    return Number(text);
  };
  if (opts.from === undefined) throw new Error("--from is required");
  return {
    id: opts.id,
    from: opts.from === "latest" ? "latest" : count("--from", 1),
    wait: Math.min(count("--wait", 0) ?? 0, LIMITS.tailWait),
    maxBytes: Math.min(count("--max-bytes", 1) ?? LIMITS.tailBytes, LIMITS.tailBytesMax),
    liveRev: count("--live-rev", 0),
    withInit: opts.withInit,
  };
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

async function held(dir, until = Infinity) {
  const lock = readJson(join(dir, "lock"));
  if (!running(lock?.pid)) return false;
  if (fresh(dir, lock)) return true;
  if (Date.now() + 2 * LIMITS.beat > until) return null;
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

const claudeFolder = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

function claudeHolds(others = []) {
  const holds = new Map();
  for (const folder of new Set([claudeFolder(), ...others, join(homedir(), ".claude")].map((config) => resolve(config, "sessions")))) {
    let names;
    try {
      names = readdirSync(folder);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return { unreadable: `the Claude Code sessions folder ${folder} cannot be read (${error.code})` };
    }
    for (const name of names.filter((name) => name.endsWith(".json"))) {
      const record = readJson(join(folder, name));
      if (typeof record?.sessionId === "string" && !holds.has(record.sessionId) && running(record.pid)) holds.set(record.sessionId, record.pid);
    }
  }
  return { holds };
}

function claudeHolder(session) {
  const { holds, unreadable } = claudeHolds();
  if (unreadable) return `${unreadable}, so it is unknown whether another process holds session ${session}`;
  return holds.has(session) ? `Claude Code process ${holds.get(session)} holds session ${session}` : null;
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
  return onPath("claude");
}

function onPath(name) {
  const folders = (process.env.PATH ?? "").split(delimiter).filter((folder) => isAbsolute(folder));
  return [...folders.map((folder) => join(folder, name)), join(homedir(), ".local", "bin", name)].find(executable) ?? null;
}

function loadMise(cwd) {
  const mise = onPath("mise");
  if (!mise) return;
  try {
    const env = JSON.parse(execFileSync(mise, ["env", "--json"], { cwd, encoding: "utf8", timeout: LIMITS.mise, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"] }));
    if (isObject(env) && Object.values(env).every((value) => typeof value === "string")) Object.assign(process.env, env);
  } catch {}
}

const TOOLS = new Set();
const TOOL_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };

function runTool(name, args, cwd, wait, done) {
  const file = onPath(name);
  if (!file) return done({ missing: true, error: new Error(`${name} is not on the PATH`) });
  const child = execFile(file, args, { cwd, encoding: "utf8", timeout: wait, killSignal: "SIGKILL", maxBuffer: LIMITS.toolOutput, env: { ...process.env, ...TOOL_ENV } }, (error, out, err) => {
    TOOLS.delete(child);
    done({ error, out, err, killed: Boolean(error?.killed || error?.signal) });
  });
  TOOLS.add(child);
}

function stopTools() {
  for (const child of TOOLS) child.kill("SIGKILL");
  TOOLS.clear();
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const plain = (text) => typeof text === "string" && !CONTROL.test(text);

function readBranch(cwd, done) {
  runTool("git", ["symbolic-ref", "--short", "-q", "HEAD"], cwd, LIMITS.git, ({ error, out, killed }) => {
    if (killed) return done(undefined);
    const name = error ? "" : out.trim();
    done(name && plain(name) ? name : null);
  });
}

function readUpstream(cwd, branch, done) {
  runTool("git", ["for-each-ref", "--format=%(upstream:short)%09%(upstream:track,nobracket)", `refs/heads/${branch}`], cwd, LIMITS.git, ({ error, out, killed }) => {
    if (killed) return done(undefined);
    const [name, track = ""] = error ? [] : out.replace(/\n$/, "").split("\t");
    if (!name || !plain(name) || track === "gone") return done(null);
    const count = (word) => Number(track.match(new RegExp(`\\b${word} (\\d+)\\b`))?.[1] ?? 0);
    done({ name, ahead: count("ahead"), behind: count("behind") });
  });
}

const PR_FIELDS = "{number, title, state, author: .author.login, comments: (.comments | length), url}";
const PR_STATES = new Set(["OPEN", "CLOSED", "MERGED"]);

function readPr(cwd, done) {
  runTool("gh", ["pr", "view", "--json", "number,title,state,author,comments,url", "--jq", PR_FIELDS], cwd, LIMITS.gh, ({ missing, error, out, err, killed }) => {
    if (killed) return done(undefined);
    if (missing) return done({ status: "unavailable" });
    if (error) return done({ status: /no pull requests found/i.test(err ?? "") ? "none" : "unavailable" });
    let pr;
    try {
      pr = JSON.parse(out);
    } catch {
      return done({ status: "unavailable" });
    }
    const valid = isObject(pr) && Number.isSafeInteger(pr.number) && pr.number > 0 && plain(pr.title) && PR_STATES.has(pr.state) && plain(pr.author) && Number.isSafeInteger(pr.comments) && pr.comments >= 0 && typeof pr.url === "string" && /^https:\/\/[\x21-\x7e]+$/.test(pr.url);
    done(valid ? { status: "found", number: pr.number, title: pr.title, state: pr.state, author: pr.author, comments: pr.comments, url: pr.url } : { status: "unavailable" });
  });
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
    request: () => `${line.tool_name}: ${line.input?.command ?? line.description ?? ""}`,
    answered: () => `${line.request_id} ${line.behavior}`,
    cancelled: () => `${line.request_id} ${line.reason}`,
    ack: () => `${line.cmd} ${line.ok ? "ok" : line.error}`,
    queue: () => `${line.items?.length} held${line.paused ? ", paused" : ""}`,
    sent: () => line.qids?.join(" "),
    taken: () => line.qids?.join(" "),
    withdrawn: () => line.qids?.join(" "),
    bang: () => line.command,
    bang_result: () => `${line.code ?? line.signal}`,
  }[line.kind];
  return `${clock(line.at)} ${line.kind} ${String(detail?.() ?? "").replace(/\s+/g, " ")}`.slice(0, 200).trimEnd();
}

export function createLog(dir, state, wrote, pushed = () => {}) {
  const folder = join(dir, "log");
  let seq = 0;
  let fd = null;
  const name = (first) => join(folder, segmentName(first));
  return (entry) => {
    const number = seq + 1;
    const line = fitLine({ seq: number, at: Date.now(), ...entry });
    const text = JSON.stringify(line);
    const length = bytes(text) + 1;
    if (!state.segments.length || state.segments.at(-1).bytes + length > LIMITS.segment) {
      const next = openSync(name(number), "a", PRIVATE);
      if (fd !== null) closeSync(fd);
      fd = next;
      state.segments.push({ first: number, bytes: 0 });
    }
    writeSync(fd, `${text}\n`);
    seq = number;
    const segment = state.segments.at(-1);
    pushed({ first: segment.first, at: segment.bytes, text });
    segment.bytes += length;
    while (state.segments.length > 1 && state.segments.reduce((sum, segment) => sum + segment.bytes, 0) > LIMITS.runLog) {
      rmSync(name(state.segments.shift().first), { force: true });
      state.first_seq = state.segments[0].first;
    }
    process.stdout.write(`${describe(line)}\n`);
    wrote();
    return line;
  };
}

function statusField(name, text, max) {
  const value = typeof text === "string" ? [...text.replace(/\s+/g, " ").trim()].slice(0, max).join("") : "";
  return value ? `:${name}=${Buffer.from(value).toString("base64")}` : "";
}

function requestText(request) {
  if (request.type === "question") return Array.isArray(request.input?.questions) ? request.input.questions[0]?.question : undefined;
  const detail = [request.input?.command, request.input?.file_path, request.description].find((text) => typeof text === "string" && text.trim());
  return [request.display_name, detail].filter((text) => typeof text === "string" && text.trim()).join(": ");
}

function createStatus(cwd) {
  let title = statusField("title", basename(cwd), LIMITS.statusTitle);
  let prompted = false;
  let last = null;
  let done = false;
  const report = (fields) => process.stdout.write(`\u001b]7501;${fields}\u001b\\`);
  return {
    named(text) {
      if (prompted || !text.trim()) return;
      prompted = true;
      title = statusField("title", text, LIMITS.statusTitle);
    },
    update(state) {
      const herdr = Object.hasOwn(HERDR_STATES, state.session_state) ? HERDR_STATES[state.session_state] : null;
      if (done || !herdr) return;
      const open = state.requests.find((request) => request.type === "question") ?? state.requests[0];
      const blocked = herdr === "blocked" && open;
      const fields = `state=${herdr}:app=agent-chat${blocked ? `:kind=${open.type}` : ""}${title}${blocked ? statusField("msg", requestText(open), LIMITS.statusMessage) : ""}`;
      if (fields === last) return;
      last = fields;
      report(fields);
    },
    clear() {
      if (done) return;
      done = true;
      report("state=clear");
    },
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

function createLive(dir, run, pushed = () => {}) {
  let rev = 0;
  let message = null;
  let thinking = null;
  const outputs = [];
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
    const doc = () => ({ protocol: 1, run, rev: rev + 1, at: last, thinking_tokens: thinking, message, outputs });
    for (let excess = size(doc()) - LIMITS.live; excess > 0; excess = size(doc()) - LIMITS.live) {
      const block = [...(message?.blocks ?? []), ...outputs].find((item) => item.text);
      if (!block) break;
      fit(block, Math.max(0, bytes(block.text) - excess));
    }
    rev++;
    const file = doc();
    writeJson(dir, "live.json", file);
    pushed(file);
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
    output(taskId, value) {
      const at = outputs.findIndex((item) => item.task_id === taskId);
      if (value) {
        const entry = { tool_use_id: value.tool_use_id, task_id: taskId, text: value.text, cut: 0, truncated: value.truncated, total_bytes: value.total_bytes };
        fit(entry, LIMITS.liveOutput);
        outputs.splice(at < 0 ? outputs.length : at, at < 0 ? 0 : 1, entry);
      } else if (at >= 0) outputs.splice(at, 1);
      else return;
      later();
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
      outputs.length = 0;
      write();
    },
  };
}

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const WS = { text: 1, binary: 2, close: 8, ping: 9, pong: 10 };

function wsFrame(opcode, payload) {
  const extra = payload.length < 126 ? 0 : payload.length < 65536 ? 2 : 8;
  const head = Buffer.alloc(2 + extra);
  head[0] = 0x80 | opcode;
  head[1] = extra === 0 ? payload.length : extra === 2 ? 126 : 127;
  if (extra === 2) head.writeUInt16BE(payload.length, 2);
  if (extra === 8) head.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([head, payload]);
}

export function wsFrames(buffer, max) {
  const frames = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    const [first, second] = [buffer[at], buffer[at + 1]];
    if ((first & 0xf0) !== 0x80 || !(second & 0x80)) throw new Error("not a whole, masked client frame");
    let length = second & 0x7f;
    let offset = at + 2;
    if (length === 126) {
      if (buffer.length < offset + 2) break;
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buffer.length < offset + 8) break;
      const big = buffer.readBigUInt64BE(offset);
      length = big > BigInt(max) ? Infinity : Number(big);
      offset += 8;
    }
    if (length > max) throw new Error("frame too large");
    if (buffer.length < offset + 4 + length) break;
    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
    for (let index = 0; index < length; index += 1) payload[index] ^= mask[index & 3];
    frames.push({ opcode: first & 0x0f, payload });
    at = offset + 4 + length;
  }
  return { frames, rest: buffer.subarray(at) };
}

export function createPush({ run, protocol, version, limits = LIMITS }) {
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from(token);
  const peers = new Set();
  const waits = { headersTimeout: limits.pushAuth, requestTimeout: limits.pushAuth, connectionsCheckingInterval: Math.max(50, Math.floor(limits.pushAuth / 5)) };
  const server = createServer(waits, (request, response) => response.writeHead(426, { Connection: "close" }).end());
  server.maxConnections = limits.pushClients;
  const drop = (peer, code) => {
    peers.delete(peer);
    clearTimeout(peer.timer);
    if (code === undefined) return peer.socket.destroy();
    const reason = Buffer.alloc(2);
    reason.writeUInt16BE(code);
    peer.socket.end(wsFrame(WS.close, reason));
  };
  const deliver = (peer, t, fields) => {
    if (peer.sent - peer.acked >= limits.pushWindow) {
      peer.behind = true;
      return;
    }
    peer.sent += 1;
    peer.socket.write(wsFrame(WS.text, Buffer.from(JSON.stringify({ t, n: peer.sent, run, ...fields }))));
  };
  const take = (peer, text) => {
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return drop(peer, 1007);
    }
    if (!peer.welcomed) {
      const given = Buffer.from(typeof message?.token === "string" ? message.token : "");
      if (message?.t !== "hello" || given.length !== expected.length || !timingSafeEqual(given, expected)) return drop(peer, 1008);
      peer.welcomed = true;
      clearTimeout(peer.timer);
      return deliver(peer, "welcome", { protocol, version });
    }
    if (message?.t !== "ack" || !Number.isInteger(message.n) || message.n <= peer.acked || message.n > peer.sent) return;
    peer.acked = message.n;
    if (peer.behind) {
      peer.behind = false;
      deliver(peer, "resync", {});
    }
  };
  const read = (peer, data) => {
    let parsed;
    try {
      parsed = wsFrames(Buffer.concat([peer.buffer, data]), limits.pushFrame);
    } catch {
      return drop(peer, 1002);
    }
    peer.buffer = parsed.rest;
    for (const { opcode, payload } of parsed.frames) {
      if (!peers.has(peer)) return;
      if (opcode === WS.text || opcode === WS.binary) take(peer, payload.toString("utf8"));
      else if (opcode === WS.ping) peer.socket.write(wsFrame(WS.pong, payload));
      else if (opcode === WS.close) drop(peer, 1000);
      else if (opcode !== WS.pong) drop(peer, 1002);
    }
  };
  server.on("upgrade", (request, socket) => {
    const key = request.headers["sec-websocket-key"];
    const fit = request.method === "GET" && request.url === "/" && String(request.headers.upgrade).toLowerCase() === "websocket" && request.headers["sec-websocket-version"] === "13" && typeof key === "string" && Buffer.from(key, "base64").length === 16;
    if (!fit) return socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay(true);
    const peer = { socket, buffer: Buffer.alloc(0), sent: 0, acked: 0, behind: false, welcomed: false };
    peer.timer = setTimeout(() => drop(peer, 1008), limits.pushAuth);
    peers.add(peer);
    socket.on("data", (data) => read(peer, data));
    socket.on("error", () => drop(peer));
    socket.on("close", () => drop(peer));
  });
  return {
    listen: () => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve({ port: server.address().port, token }));
    }),
    address: () => server.address(),
    send(t, fields) {
      for (const peer of peers) if (peer.welcomed) deliver(peer, t, fields);
    },
    close() {
      for (const peer of peers) drop(peer);
      server.close();
    },
  };
}

export function createOutputs({ query, live, heard }) {
  const polls = new Map();
  const stop = (taskId) => {
    const poll = polls.get(taskId);
    if (!poll) return;
    clearTimeout(poll.timer);
    polls.delete(taskId);
    live.output(taskId, null);
  };
  const read = async (taskId, poll) => {
    const reply = await Promise.resolve().then(() => query().getTaskOutput(taskId)).catch(() => null);
    if (polls.get(taskId) !== poll) return;
    if (!isObject(reply) || typeof reply.output !== "string" || !Number.isSafeInteger(reply.total_bytes)) return stop(taskId);
    if (reply.total_bytes > poll.bytes) {
      poll.bytes = reply.total_bytes;
      heard();
      live.output(taskId, { tool_use_id: poll.tool_use_id, text: reply.output, truncated: reply.truncated === true, total_bytes: reply.total_bytes });
    }
    poll.timer = setTimeout(read, LIMITS.outputPoll, taskId, poll);
  };
  const start = (msg) => {
    if (typeof msg.task_id !== "string" || typeof msg.tool_use_id !== "string" || polls.has(msg.task_id) || polls.size >= LIMITS.outputs) return;
    if (typeof query()?.getTaskOutput !== "function") return;
    const poll = { tool_use_id: msg.tool_use_id, bytes: 0, timer: null };
    polls.set(msg.task_id, poll);
    poll.timer = setTimeout(read, LIMITS.outputPoll, msg.task_id, poll);
  };
  const stopFor = (toolUseId) => {
    for (const [taskId, poll] of polls) if (poll.tool_use_id === toolUseId) stop(taskId);
  };
  return {
    observe(msg) {
      if (msg.type === "result") return [...polls.keys()].forEach(stop);
      if (msg.type === "user") {
        const content = msg.message?.content;
        if (Array.isArray(content)) for (const block of content) if (block?.type === "tool_result") stopFor(block.tool_use_id);
        return;
      }
      if (msg.type !== "system") return;
      if (msg.subtype === "task_started" && msg.task_type === "local_bash" && msg.is_backgrounded !== true && (msg.parent_task_id ?? null) === null) start(msg);
      else if (msg.subtype === "task_notification" || (msg.subtype === "task_updated" && (ENDED_TASK.has(msg.patch?.status) || msg.patch?.is_backgrounded === true))) stop(msg.task_id);
    },
    close() {
      for (const poll of polls.values()) clearTimeout(poll.timer);
      polls.clear();
    },
  };
}

function trackTask(tasks, msg) {
  const index = tasks.findIndex((task) => task.task_id === msg.task_id);
  const description = (text) => (typeof text === "string" ? head(text, LIMITS.taskDescription) : null);
  if (msg.subtype === "task_started") {
    if (index >= 0) tasks.splice(index, 1);
    tasks.push({ task_id: msg.task_id, tool_use_id: msg.tool_use_id ?? null, description: description(msg.description), subagent_type: msg.subagent_type ?? null, task_type: msg.task_type ?? null, spawn_depth: Number.isSafeInteger(msg.spawn_depth) && msg.spawn_depth > 0 ? msg.spawn_depth : null, started_at: Date.now(), step: null, last_tool_name: null, usage: null });
    tasks.splice(0, Math.max(0, tasks.length - LIMITS.tasks));
  } else if (index < 0) return;
  else if (msg.subtype === "task_progress") Object.assign(tasks[index], { step: description(msg.description) ?? tasks[index].step, last_tool_name: msg.last_tool_name ?? tasks[index].last_tool_name, usage: msg.usage ?? tasks[index].usage });
  else if (msg.subtype === "task_notification" || (msg.subtype === "task_updated" && ENDED_TASK.has(msg.patch?.status))) tasks.splice(index, 1);
}

const spendUsage = (usage) => SPEND_USAGE.reduce((sum, key) => sum + (Number.isFinite(usage?.[key]) && usage[key] > 0 ? usage[key] : 0), 0);
const freshRead = (ino = null) => ({ offset: 0, ino, recent: [], models: {} });
const validRead = (read) => isObject(read) && Number.isInteger(read.offset) && read.offset >= 0 && (read.done === true || Array.isArray(read.recent)) && isObject(read.models);
const metaToolUse = (path) => {
  const id = readJson(path)?.toolUseId;
  return typeof id === "string" && TOOL_USE_ID.test(id) ? id : "";
};

function spendLine(read, text, main) {
  let entry;
  try {
    entry = JSON.parse(text);
  } catch {
    return;
  }
  if (!isObject(entry) || entry.type !== "assistant" || !isObject(entry.message) || (main && entry.isSidechain === true)) return;
  const { id, model, usage } = entry.message;
  if (typeof id !== "string" || !id || typeof model !== "string" || !model || model.startsWith("<")) return;
  const tokens = spendUsage(usage);
  const seen = read.recent.find((known) => Array.isArray(known) && known[0] === id);
  const added = tokens - (seen?.[1] ?? 0);
  if (added > 0) read.models[model] = (read.models[model] ?? 0) + added;
  if (seen) seen[1] = Math.max(seen[1], tokens);
  else read.recent = [...read.recent, [id, tokens]].slice(-LIMITS.spendRecent);
}

function readSpend(path, read, main, budget) {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if (error.code === "ENOENT") return { taken: 0, whole: false };
    throw error;
  }
  try {
    const { size, ino } = fstatSync(fd);
    if (read.ino !== ino || size < read.offset) Object.assign(read, freshRead(ino));
    const from = read.offset;
    const parts = [];
    let pending = 0;
    let taken = 0;
    while (read.offset + pending < size && (taken < budget || read.offset === from)) {
      const single = taken >= budget;
      const buf = Buffer.alloc(Math.min(LIMITS.spendChunk, single ? LIMITS.spendStep : budget - taken, size - read.offset - pending));
      const got = readSync(fd, buf, 0, buf.length, read.offset + pending);
      if (!got) break;
      taken += got;
      const chunk = buf.subarray(0, got);
      const end = single ? chunk.indexOf(10) : chunk.lastIndexOf(10);
      if (end < 0) {
        parts.push(chunk);
        pending += got;
        continue;
      }
      for (const text of Buffer.concat([...parts, chunk.subarray(0, end)]).toString().split("\n")) spendLine(read, text, main);
      read.offset += pending + end + 1;
      parts.length = 0;
      pending = 0;
    }
    return { taken, whole: read.offset === size };
  } finally {
    closeSync(fd);
  }
}

export function fitSpend(doc, limit) {
  let excess = size(doc) - limit;
  if (excess <= 0 || !isObject(doc.spend?.agents)) return;
  const agents = { ...doc.spend.agents };
  for (const [agent, read] of Object.entries(agents).sort(([, a], [, b]) => Number(b?.done === true) - Number(a?.done === true))) {
    if (excess <= 0) break;
    excess -= size({ [agent]: read }) - 1;
    delete agents[agent];
  }
  doc.spend = { ...doc.spend, agents };
}

export function tallySpend(saved, folder, session, { budget = LIMITS.spendRead, running = new Set() } = {}) {
  const kept = isObject(saved) && saved.session === session && saved.folder === folder && validRead(saved.main) && !saved.main.done && isObject(saved.agents);
  const spend = kept ? saved : { session, folder, main: freshRead(), agents: {} };
  let left = budget - readSpend(join(folder, `${session}.jsonl`), spend.main, true, budget).taken;
  const subagents = join(folder, session, "subagents");
  let names = [];
  try {
    names = readdirSync(subagents);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const name of names.sort()) {
    const agent = SUBAGENT_FILE.exec(name)?.[1];
    if (!agent || agent === "__proto__") continue;
    const known = validRead(spend.agents[agent]) ? spend.agents[agent] : null;
    if (known?.done && !running.has(agent)) continue;
    const read = known?.done ? { offset: known.offset, ino: known.ino, recent: [], models: known.models, tool_use_id: known.tool_use_id } : known ?? freshRead();
    spend.agents[agent] = read;
    if (typeof read.tool_use_id !== "string") read.tool_use_id = metaToolUse(join(subagents, `agent-${agent}.meta.json`));
    const { taken, whole } = readSpend(join(subagents, name), read, false, Math.max(0, left));
    left -= taken;
    if (whole && !taken && !running.has(agent)) spend.agents[agent] = { offset: read.offset, ino: read.ino, models: read.models, tool_use_id: read.tool_use_id, done: true };
  }
  return spend;
}

async function settingsDefaults(sdk, cwd) {
  try {
    const { permissions, model, effortLevel, alwaysThinkingEnabled } = sdk.filterEscalatingDefaultMode(await sdk.resolveSettings({ cwd, settingSources: SETTING_SOURCES }));
    return { mode: MODES.includes(permissions?.defaultMode) ? permissions.defaultMode : "default", model: typeof model === "string" && model ? model : null, effort: EFFORTS.includes(effortLevel) ? effortLevel : null, thinking: alwaysThinkingEnabled !== false, error: null };
  } catch (error) {
    return { mode: "default", model: null, effort: null, thinking: true, error };
  }
}

function observe(state, msg) {
  if (msg.type !== "system") return;
  if (msg.subtype === "init") {
    if (UUID.test(msg.session_id ?? "")) state.session_id = msg.session_id;
    if (typeof msg.model === "string") state.model = msg.model;
    if (typeof msg.permissionMode === "string") state.permission_mode = msg.permissionMode;
  } else if (msg.subtype === "status" && typeof msg.permissionMode === "string") state.permission_mode = msg.permissionMode;
  else if (msg.subtype === "session_state_changed" && typeof msg.state === "string") state.session_state = msg.state;
  else if (msg.subtype?.startsWith("task_")) trackTask(state.tasks, msg);
}

function keptOutput(stream) {
  let start = 0;
  while (start < stream.kept.length && (stream.kept[start] & 0xc0) === 0x80) start++;
  const chars = [...stream.kept.subarray(start).toString()];
  const text = tail(chars.slice(-LIMITS.bangChars).join(""), LIMITS.bangOutput);
  return { text, cut: Math.max(0, stream.total - bytes(text)) };
}

function runBang(command, cwd, env, done) {
  const started = Date.now();
  const keep = LIMITS.bangChars * 4;
  const streams = { stdout: { kept: Buffer.alloc(0), total: 0 }, stderr: { kept: Buffer.alloc(0), total: 0 } };
  let timedOut = false;
  let finished = false;
  const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, LIMITS.bangTime);
  for (const name of ["stdout", "stderr"]) {
    child[name].on("data", (data) => {
      const stream = streams[name];
      stream.total += data.length;
      stream.kept = Buffer.concat([stream.kept, data]);
      if (stream.kept.length > 2 * keep) stream.kept = stream.kept.subarray(stream.kept.length - keep);
    });
  }
  const finish = (code, signal, error) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const [stdout, stderr] = [keptOutput(streams.stdout), keptOutput(streams.stderr)];
    done({ code, signal, stdout: stdout.text, stderr: error ? head(error.message, LIMITS.bangOutput) : stderr.text, stdout_cut: stdout.cut, stderr_cut: stderr.cut, timed_out: timedOut, duration_ms: Date.now() - started });
  };
  child.on("error", (error) => finish(null, null, error));
  child.on("close", (code, signal) => finish(code, signal));
  return { stop };
}

function createInbox(folder, { apply, stop, write, notices }) {
  const seen = new Map();
  const applied = new Map();
  const uid = process.getuid();
  let busy = null;
  let again = false;
  let closed = false;
  let watcher = null;
  let poll = null;
  let retry = null;
  const ack = (envelope, reply) => {
    if (closed) return;
    write({ kind: "ack", ...envelope, ...("error" in reply ? { ok: false, error: reply.error, message: reply.message ?? null, paths: reply.paths ?? null } : { ok: true, result: reply.result }) });
  };
  const parse = (text) => {
    try {
      return { command: JSON.parse(text) };
    } catch (error) {
      return { error };
    }
  };
  const envelopeOf = (command) => ({ cmd_id: typeof command?.id === "string" ? command.id : null, cmd: typeof command?.cmd === "string" ? command.cmd : null, from: typeof command?.from === "string" ? command.from : null });
  const bad = (path) => renameSync(path, `${path}.bad`);
  const take = async (name) => {
    const path = join(folder, name);
    let info;
    try {
      info = lstatSync(path);
    } catch {
      return;
    }
    if (info.isDirectory()) return;
    if (!info.isFile() || info.uid !== uid) {
      bad(path);
      return void notices.write("error", "host", `Left out the inbox file ${name}, because it is not a file of this host's user.`);
    }
    const text = readText(path);
    if (text === undefined) return;
    const match = COMMAND_FILE.exec(name);
    const { command, error } = parse(text);
    if (match && error) {
      const first = seen.get(name) ?? Date.now();
      seen.set(name, first);
      if (Date.now() - first < LIMITS.unreadable) return "wait";
      seen.delete(name);
      bad(path);
      return void ack(envelopeOf(null), { error: "unreadable", message: head(error.message, LIMITS.text) });
    }
    seen.delete(name);
    if (!match || !isObject(command) || command.id !== match[1]) {
      bad(path);
      return void ack(envelopeOf(command), { error: "bad-command" });
    }
    if (command.cmd === "stop") {
      rmSync(path, { force: true });
      return void stop();
    }
    let reply = applied.get(command.id);
    if (!reply) {
      reply = await apply(command);
      applied.set(command.id, reply);
      if (applied.size > LIMITS.applied) applied.delete(applied.keys().next().value);
    }
    ack(envelopeOf(command), reply);
    rmSync(path, { force: true });
  };
  const sweep = async () => {
    let names;
    try {
      names = readdirSync(folder).filter((name) => !name.startsWith(".") && name.endsWith(".json")).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (closed) return;
      let outcome;
      try {
        outcome = await take(name);
      } catch (error) {
        notices.write("error", "host", `Left out the inbox file ${name}: ${error.message}`);
        rmSync(join(folder, name), { force: true });
        continue;
      }
      if (outcome !== "wait") continue;
      clearTimeout(retry);
      retry = setTimeout(drain, LIMITS.retry);
      return;
    }
  };
  const drain = () => {
    if (closed) return busy;
    if (busy) {
      again = true;
      return busy;
    }
    busy = (async () => {
      do {
        again = false;
        await sweep();
      } while (again && !closed);
      busy = null;
    })();
    return busy;
  };
  return {
    start() {
      watcher = watch(folder, () => drain());
      watcher.on("error", () => {});
      poll = setInterval(drain, LIMITS.beat);
      drain();
    },
    async finish() {
      await Promise.race([busy, sleep(LIMITS.stop)]);
      if (!busy) await drain();
      this.close();
    },
    close() {
      closed = true;
      watcher?.close();
      clearInterval(poll);
      clearTimeout(retry);
    },
  };
}

function createTalk({ state, write, changed, push, query, cwd, env, named, ignored, settingsEffort }) {
  const queue = state.queue;
  const sent = [];
  const retired = [];
  const fate = new Map();
  const held = [];
  const spent = new WeakSet();
  const requests = new Map();
  const closed = new Map();
  const tools = new Map();
  const bangs = [];
  let bang = null;
  let doomed = null;
  let interrupting = null;
  let ended = false;
  let reported = false;
  let starting = false;
  let opening = null;
  const unheard = [];
  let settle = null;
  let deadline = null;
  let late = null;
  let lateUntil = 0;
  let guessed = false;
  let resulting = false;

  const idle = () => state.session_state === "idle" && !starting;
  const running = () => state.main_turn && !opening;
  const drop = (list, message) => list?.includes(message) && list.splice(list.indexOf(message), 1);
  const heeded = () => {
    clearTimeout(deadline?.timer);
    deadline = null;
  };
  const aimed = () => {
    if (deadline && !deadline.turn && !deadline.rest && !deadline.waiting.size) heeded();
  };
  const judge = () => {
    if (!deadline) return;
    const holds = deadline.turn || deadline.waiting.size > 0 || (deadline.rest && !running());
    if (holds) deadline.timer ??= setTimeout(ignored, LIMITS.interruptWait);
    else {
      clearTimeout(deadline.timer);
      deadline.timer = null;
    }
  };
  const begun = () => {
    opening = null;
    if (Date.now() <= lateUntil) for (const message of late ?? []) if (retired.includes(message)) take(message, null);
    late = null;
    if (deadline && !deadline.turn) {
      deadline.waiting.clear();
      aimed();
    }
  };
  const writeQueue = () => {
    write({ kind: "queue", paused: queue.paused, items: queue.items });
    changed();
  };
  const holdContext = (list, front = false) => {
    if (front) held.unshift(...list);
    else held.push(...list);
    state.pending_context = held.length;
  };
  const pendingFits = (extra, replacing) => {
    const all = [...queue.items.filter((item) => item.qid !== replacing), ...sent.flatMap((message) => message.items), ...extra];
    return all.length <= LIMITS.pendingItems && all.reduce((sum, item) => sum + escaped(item.text), 0) <= LIMITS.pendingText;
  };
  const dispatch = (items, now) => {
    const uuid = randomUUID();
    const context = held.splice(0);
    state.pending_context = 0;
    const text = items.map((item) => withPaths(item.text, item.paths)).join("\n\n");
    named(text);
    const content = context.length ? [...context.map((result) => ({ type: "text", text: bashBlock(result) })), { type: "text", text }] : text;
    push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "", uuid });
    const message = { uuid, qids: items.map((item) => item.qid), items, context, text: plainText(content), back: !resulting };
    late = null;
    sent.push(message);
    for (const item of items) fate.set(item.qid, "sent");
    if (state.session_state === "idle") starting = true;
    if (!state.main_turn) opening = [];
    opening?.push(message);
    state.main_turn = true;
    unheard.push(message);
    write({ kind: "sent", qids: items.map((item) => item.qid), uuid, now, context: context.length });
    changed();
  };
  const withdraw = (list, kept = (message) => message.items) => {
    if (!list.length) return;
    const back = [];
    const results = [];
    for (const message of list) {
      sent.splice(sent.indexOf(message), 1);
      drop(unheard, message);
      drop(opening, message);
      retired.push(message);
      const returned = kept(message).filter((item) => fate.get(item.qid) !== "taken");
      const context = message.context.filter((result) => !spent.has(result));
      back.push(...returned);
      results.push(...context);
      deadline?.waiting.delete(message);
      write({ kind: "withdrawn", qids: message.qids, uuid: message.uuid, requeued: returned.length > 0, context: context.length });
    }
    retired.splice(0, Math.max(0, retired.length - LIMITS.pendingItems));
    for (const item of back) fate.delete(item.qid);
    queue.items.unshift(...back);
    holdContext(results, true);
    if (back.length) writeQueue();
    if (opening && !opening.length) {
      opening = null;
      starting = false;
      state.main_turn = false;
      flush();
    }
    aimed();
    changed();
  };
  const taken = (msg) => {
    const text = plainText(msg.message?.content);
    const byUuid = (list) => list.find((message) => message.uuid === msg.uuid);
    const byText = (list) => list.find((message) => message.text === text);
    const message = byUuid(sent) ?? byUuid(retired) ?? byText(sent) ?? byText(retired);
    if (!message) return;
    if (!late?.includes(message)) late = null;
    take(message, msg.uuid ?? null);
    begun();
  };
  const take = (message, replay) => {
    deadline?.waiting.delete(message);
    write({ kind: "taken", qids: message.qids, uuid: message.uuid, replay_uuid: replay });
    for (const qid of message.qids) fate.set(qid, "taken");
    for (const result of message.context) spent.add(result);
    drop(unheard, message);
    if (sent.includes(message)) sent.splice(sent.indexOf(message), 1);
    else {
      retired.splice(retired.indexOf(message), 1);
      const before = queue.items.length;
      queue.items.splice(0, queue.items.length, ...queue.items.filter((item) => !message.qids.includes(item.qid)));
      if (queue.items.length !== before) writeQueue();
      const left = held.filter((result) => !message.context.includes(result));
      held.splice(0, held.length, ...left);
      state.pending_context = held.length;
      for (const again of sent.filter((entry) => entry.qids.some((qid) => message.qids.includes(qid)) || entry.context.some((result) => message.context.includes(result)))) recall(again);
    }
    changed();
  };
  const giveBack = (list) => {
    const given = list.filter((message) => message.back && opening?.includes(message));
    if (!given.length) return [];
    withdraw(given);
    late = [...(late ?? []), ...given];
    lateUntil = Date.now() + LIMITS.interruptWait;
    return given;
  };
  const recall = async (again) => {
    let cancelled = false;
    try {
      cancelled = await query().cancelAsyncMessage(again.uuid);
    } catch {}
    if (cancelled === true && sent.includes(again)) withdraw([again]);
  };
  const flush = () => {
    if (state.main_turn || !queue.items.length || queue.paused) return;
    const items = queue.items.splice(0);
    writeQueue();
    dispatch(items, false);
  };

  const control = async (call) => {
    try {
      return await call();
    } catch (error) {
      throw new Refused("claude", { message: head(String(error?.message ?? error), LIMITS.text) });
    }
  };
  const shaped = (command) => must(typeof command.text === "string" && Array.isArray(command.paths) && command.paths.every(usable));
  const checked = (command) => {
    must(escaped(command.text) <= LIMITS.message, "too-long");
    const missing = command.paths.filter((path) => !existsSync(path));
    must(!missing.length, "missing-path", { paths: missing });
    return { text: command.text, paths: command.paths };
  };
  const qidOf = (command) => {
    must(typeof command.qid === "string" && UUID.test(command.qid));
    return command.qid;
  };
  const gone = (qid, left) => {
    const where = fate.get(qid);
    return where === "sent" || where === "taken" ? left : "unknown-qid";
  };

  const startBang = () => {
    const job = bangs.shift();
    if (!job || ended) return;
    write({ kind: "bang", qid: job.qid, command: job.command });
    state.bangs = [{ qid: job.qid, command: job.command, at: Date.now() }];
    changed();
    bang = runBang(job.command, cwd, env, (result) => {
      bang = null;
      state.bangs = [];
      if (!ended) {
        write({ kind: "bang_result", qid: job.qid, ...result });
        holdContext([{ command: job.command, stdout: result.stdout, stderr: result.stderr }]);
      }
      changed();
      startBang();
    });
  };

  const close = (id, how) => {
    requests.delete(id);
    closed.set(id, how);
    state.requests = state.requests.filter((entry) => entry.request_id !== id);
    if (!reported && !requests.size && state.session_state === "requires_action") state.session_state = "running";
    changed();
  };
  const denial = (answer) => {
    must(answer.message === undefined || (typeof answer.message === "string" && bytes(answer.message) <= LIMITS.denyMessage), "bad-answer");
    must(answer.interrupt === undefined || typeof answer.interrupt === "boolean", "bad-answer");
    return { behavior: "deny", message: answer.message ? `${DENIED_WITH}${answer.message}` : DENIED, ...(answer.interrupt ? { interrupt: true } : {}) };
  };
  const decide = (open, answer) => {
    const has = (key) => answer[key] !== undefined;
    if (open.entry.type === "question") {
      must(!has("always"), "bad-answer");
      if (!has("answers")) {
        must(!has("annotations") && answer.behavior === "deny", "bad-answer");
        return denial(answer);
      }
      must(!has("behavior") && !has("message") && !has("interrupt"), "bad-answer");
      const questions = (Array.isArray(open.input.questions) ? open.input.questions : []).map((question) => question?.question);
      const answers = answer.answers;
      must(isObject(answers) && Object.keys(answers).length === questions.length && questions.every((question) => Object.hasOwn(answers, question) && typeof answers[question] === "string" && answers[question] !== ""), "bad-answer");
      const notes = answer.annotations;
      must(!has("annotations") || (isObject(notes) && Object.entries(notes).every(([question, note]) => questions.includes(question) && isObject(note) && Object.entries(note).every(([key, value]) => ANNOTATION_FIELDS.includes(key) && typeof value === "string"))), "bad-answer");
      return { behavior: "allow", updatedInput: { questions: open.input.questions, answers, ...(has("annotations") ? { annotations: notes } : {}) } };
    }
    must(!has("answers") && !has("annotations"), "bad-answer");
    if (answer.behavior === "deny") {
      must(!has("always") || answer.always === false, "bad-answer");
      return denial(answer);
    }
    must(answer.behavior === "allow" && !has("message") && !has("interrupt") && (!has("always") || typeof answer.always === "boolean"), "bad-answer");
    if (!answer.always) return { behavior: "allow", updatedInput: open.input };
    const rules = (Array.isArray(open.suggestions) ? open.suggestions : []).filter((suggestion) => suggestion?.type === "addRules" && suggestion.behavior === "allow");
    must(rules.length > 0, "no-rule");
    return { behavior: "allow", updatedInput: open.input, updatedPermissions: rules.map((suggestion) => ({ ...suggestion, destination: "localSettings" })) };
  };

  const commands = {
    user(command) {
      shaped(command);
      must(typeof command.now === "boolean");
      const item = { qid: command.id, ...checked(command), at: Date.now() };
      must(pendingFits([item]), "queue-full");
      if (command.now) {
        dispatch([item], true);
        return { state: "sent" };
      }
      if (!state.main_turn) {
        const changes = queue.items.length > 0 || queue.paused;
        const items = queue.items.splice(0);
        queue.paused = false;
        if (changes) writeQueue();
        dispatch([...items, item], false);
        return { state: "sent" };
      }
      queue.paused = false;
      queue.items.push(item);
      writeQueue();
      return { state: "queued" };
    },
    edit(command) {
      const qid = qidOf(command);
      shaped(command);
      const item = queue.items.find((entry) => entry.qid === qid);
      must(item, gone(qid, "already-sent"));
      const next = checked(command);
      must(pendingFits([{ ...item, ...next }], qid), "queue-full");
      Object.assign(item, next);
      writeQueue();
      return {};
    },
    async unqueue(command) {
      const qid = qidOf(command);
      const index = queue.items.findIndex((entry) => entry.qid === qid);
      if (index >= 0) {
        queue.items.splice(index, 1);
        fate.set(qid, "removed");
        writeQueue();
        return { state: "removed" };
      }
      const message = sent.find((entry) => entry.qids.includes(qid));
      must(message, gone(qid, "already-taken"));
      const cancelled = await control(() => query().cancelAsyncMessage(message.uuid));
      const back = queue.items.findIndex((entry) => entry.qid === qid);
      if (back >= 0) {
        queue.items.splice(back, 1);
        fate.set(qid, "removed");
        writeQueue();
        return { state: "removed" };
      }
      must(cancelled === true && sent.includes(message), "already-taken");
      withdraw([message], (entry) => entry.items.filter((item) => item.qid !== qid));
      fate.set(qid, "removed");
      return { state: "withdrawn" };
    },
    send_now(command) {
      const qid = qidOf(command);
      const index = queue.items.findIndex((entry) => entry.qid === qid);
      must(index >= 0, gone(qid, "already-sent"));
      const [item] = queue.items.splice(index, 1);
      writeQueue();
      dispatch([item], true);
      return { state: "sent" };
    },
    bang(command) {
      must(typeof command.command === "string");
      must(bytes(command.command) <= LIMITS.bangCommand, "too-long");
      bangs.push({ qid: command.id, command: command.command });
      if (bang) return { state: "waiting" };
      startBang();
      return { state: "running" };
    },
    answer(command) {
      must(typeof command.request_id === "string");
      const id = command.request_id;
      const open = requests.get(id);
      must(open, { answered: "already-answered", withdrawn: "withdrawn" }[closed.get(id)] ?? "unknown-request");
      const decision = decide(open, command);
      write({ kind: "answered", request_id: id, behavior: decision.behavior, always: Boolean(decision.updatedPermissions), rules: (decision.updatedPermissions ?? []).flatMap(savedRules), interrupt: decision.interrupt === true, by: command.id });
      close(id, "answered");
      open.resolve(decision);
      return {};
    },
    async interrupt() {
      if (!queue.paused) {
        queue.paused = true;
        writeQueue();
      }
      bang?.stop();
      if (!idle()) {
        const turn = running();
        deadline ??= { timer: null, turn: false, rest: false, waiting: new Set() };
        deadline.turn ||= turn;
        deadline.rest ||= !turn && state.session_state !== "idle";
        for (const message of [...unheard, ...(opening ?? [])]) deadline.waiting.add(message);
        judge();
      }
      const watch = { result: false };
      interrupting = watch;
      let receipt;
      try {
        receipt = await control(() => query().interrupt());
      } finally {
        interrupting = null;
      }
      const still = Array.isArray(receipt?.still_queued) ? receipt.still_queued : [];
      const lost = sent.filter((message) => !still.includes(message.uuid));
      if (watch.result) withdraw(lost);
      else {
        const given = state.session_state === "idle" && !guessed ? giveBack(lost) : [];
        doomed = [...new Set([...(doomed ?? []), ...lost.filter((message) => !given.includes(message))])];
      }
      return { still_queued: still };
    },
    async set_model(command) {
      must(Object.hasOwn(command, "model") && (command.model === null || typeof command.model === "string"));
      const response = await control(() => query().request({ subtype: "set_model", model: command.model ?? undefined }));
      const model = typeof response?.response?.model === "string" ? response.response.model : null;
      if (model) state.model = model;
      changed();
      return { model };
    },
    async set_permission_mode(command) {
      must(MODES.includes(command.mode));
      const response = await control(() => query().setPermissionMode(command.mode));
      const mode = typeof response?.mode === "string" ? response.mode : null;
      if (mode) state.permission_mode = mode;
      changed();
      return { mode };
    },
    async set_effort(command) {
      must(command.effort === null || EFFORTS.includes(command.effort));
      await control(() => query().applyFlagSettings({ effortLevel: command.effort }));
      state.effort = command.effort ?? settingsEffort;
      changed();
      return { effort: command.effort };
    },
    async set_max_thinking_tokens(command) {
      must(Object.hasOwn(command, "tokens") && (command.tokens === null || (Number.isInteger(command.tokens) && command.tokens >= 0)));
      await control(() => query().setMaxThinkingTokens(command.tokens));
      return {};
    },
  };

  return {
    async apply(command, protocol) {
      try {
        must(command.from === undefined || typeof command.from === "string");
        must(command.at === undefined || typeof command.at === "number");
        must(command.protocol === protocol, "protocol");
        must(!ended, "ended");
        must(Object.hasOwn(commands, command.cmd));
        return { result: await commands[command.cmd](command) };
      } catch (error) {
        if (error instanceof Refused) return error.reply;
        throw error;
      }
    },
    request(toolName, input, options) {
      const known = tools.get(options.toolUseID);
      const entry = {
        request_id: typeof options.requestId === "string" ? options.requestId : randomUUID(),
        type: toolName === "AskUserQuestion" ? "question" : "permission",
        tool_name: toolName,
        display_name: options.displayName ?? toolName,
        input,
        description: options.description ?? null,
        suggestions: options.suggestions ?? null,
        blocked_path: options.blockedPath ?? null,
        tool_use_id: options.toolUseID ?? null,
        parent_tool_use_id: known?.parent_tool_use_id ?? null,
        agent_id: options.agentID ?? known?.agent_id ?? null,
        decision_reason_type: options.decisionReasonType ?? null,
      };
      if (ended) return Promise.resolve({ behavior: "deny", message: "The host is ending." });
      return new Promise((resolve) => {
        const line = write({ kind: "request", ...entry });
        const { kind, ...logged } = line ?? entry;
        requests.set(entry.request_id, { entry, input, suggestions: options.suggestions, resolve });
        state.requests.push(logged);
        if (!reported) state.session_state = "requires_action";
        changed();
        const withdrawn = () => {
          if (!requests.has(entry.request_id)) return;
          write({ kind: "cancelled", request_id: entry.request_id, reason: ended ? "host-ended" : "withdrawn" });
          close(entry.request_id, "withdrawn");
          resolve({ behavior: "deny", message: "The request was withdrawn." });
        };
        if (options.signal.aborted) withdrawn();
        else options.signal.addEventListener("abort", withdrawn, { once: true });
      });
    },
    busy: () => state.session_state === "running" || starting,
    observe(msg) {
      if (msg.type === "assistant") {
        if (msg.parent_tool_use_id == null) {
          state.main_turn = true;
          begun();
        }
        for (const block of Array.isArray(msg.message?.content) ? msg.message.content : []) if (block?.type === "tool_use" && typeof block.id === "string") tools.set(block.id, { agent_id: msg.agent_id ?? null, parent_tool_use_id: msg.parent_tool_use_id ?? null });
      } else if (msg.type === "user" && msg.isReplay === true) taken(msg);
      else if (msg.type === "system" && msg.subtype === "init") {
        state.main_turn = true;
        begun();
        if (!reported) {
          clearTimeout(settle);
          state.session_state = "running";
        }
      } else if (msg.type === "system" && msg.subtype === "session_state_changed") {
        reported = true;
        guessed = false;
        clearTimeout(settle);
        const stale = state.session_state === "idle" && unheard.length > 0;
        starting = stale;
        opening = stale ? [...unheard] : null;
        if (stale && deadline) {
          deadline.turn = deadline.rest = false;
          for (const message of deadline.waiting) if (!opening.includes(message)) deadline.waiting.delete(message);
          aimed();
        } else if (state.session_state === "idle" && !stale) {
          state.main_turn = false;
          heeded();
        }
        if (state.session_state === "idle") late = null;
        if (stale && doomed) {
          const given = giveBack(doomed);
          doomed = doomed.filter((message) => !given.includes(message));
        }
        unheard.length = 0;
        flush();
      } else if (msg.type === "result") {
        tools.clear();
        starting = false;
        opening = null;
        late = null;
        if (interrupting) interrupting.result = true;
        if (doomed) withdraw(doomed.filter((message) => sent.includes(message)));
        doomed = null;
        clearTimeout(settle);
        if (deadline) {
          deadline.turn = false;
          deadline.waiting.clear();
          aimed();
        }
        unheard.length = 0;
        if (Number.isInteger(msg.queued_turn_count) && msg.queued_turn_count > 0) state.main_turn = true;
        else if (reported) {
          state.main_turn = false;
          resulting = true;
          flush();
          resulting = false;
        } else
          settle = setTimeout(() => {
            guessed = true;
            state.session_state = "idle";
            state.main_turn = false;
            heeded();
            changed();
            flush();
          }, LIMITS.settle);
      }
      if (idle()) heeded();
      judge();
    },
    end() {
      this.halt();
      for (const [id, open] of requests) {
        write({ kind: "cancelled", request_id: id, reason: "host-ended" });
        close(id, "withdrawn");
        open.resolve({ behavior: "deny", message: "The host is ending." });
      }
      return queue.items.map(({ qid, text, paths }) => ({ qid, text, paths }));
    },
    halt() {
      ended = true;
      clearTimeout(settle);
      heeded();
      bangs.length = 0;
      bang?.stop();
    },
  };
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

function printer(code, value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  return code;
}

async function run(args) {
  let opts;
  try {
    opts = parseRun(args);
  } catch (error) {
    return refuse(2, error.message);
  }
  loadMise(process.cwd());
  if (opts.configDir) process.env.CLAUDE_CONFIG_DIR = opts.configDir;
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
  const taken = (await sessionTaken(hosts, opts.id, session)) ? `another host runs for session ${session}` : claudeHolder(session);
  if (taken) {
    if (ours()) {
      rmSync(lock, { force: true });
      if (created && !readdirSync(dir).length) rmdirSync(dir);
    }
    return refuse(3, taken);
  }
  await prune(hosts, opts.id);
  if (!ours()) return refuse(3, `the lock for ${opts.id} was taken while this host started`);

  const runNumber = (Number.isInteger(old?.run) ? old.run : 0) + 1;
  for (const name of ["log", "live.json", "init.json"]) rmSync(join(dir, name), { recursive: true, force: true });
  mkdirSync(join(dir, "in"), { mode: FOLDER, recursive: true });
  for (const entry of readdirSync(join(dir, "in"), { withFileTypes: true })) if (!entry.isDirectory()) rmSync(join(dir, "in", entry.name), { force: true });
  mkdirSync(join(dir, "log"), { mode: FOLDER });
  for (const folder of [hosts, dir, join(dir, "log"), join(dir, "in")]) chmodSync(folder, FOLDER);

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
  const defaults = await settingsDefaults(sdk, process.cwd());
  const wire = createPush({ run: runNumber, protocol: version.protocol, version: version.version });
  const target = await wire.listen().catch(() => null);
  const now = Date.now();
  const state = { protocol: version.protocol, version: version.version, id: opts.id, run: runNumber, pid: process.pid, started_at: now, beat_at: now, session_id: session, cwd: process.cwd(), config_dir: resolve(claudeFolder()), machine: hostname(), branch: null, upstream: null, pr: null, model: opts.model ?? defaults.model, permission_mode: opts.permissionMode ?? defaults.mode, effort: defaults.effort, session_state: "idle", main_turn: false, first_seq: 1, segments: [], requests: [], queue: { paused: false, items: [] }, bangs: [], pending_context: 0, tasks: [], spend: isObject(old?.spend) && old.spend.session === session ? old.spend : null, push: target, ended: null };
  let pending = null;
  let lost = false;
  const saveState = () => {
    if (lost) return;
    clearImmediate(pending);
    pending = null;
    state.beat_at = Date.now();
    const doc = cutStrings(state, LIMITS.string, [], (path) => STATE_UNCUT.test(path));
    const largest = doc.requests.map((request, index) => [size(request), index]).sort((a, b) => b[0] - a[0]);
    for (const [, index] of largest) {
      if (size(doc) <= LIMITS.state) break;
      const { request_id, type, tool_name, tool_use_id, agent_id, seq } = doc.requests[index];
      doc.requests[index] = { request_id, type, tool_name, tool_use_id, agent_id, seq, stub: true };
    }
    fitSpend(doc, LIMITS.state);
    writeJson(dir, "state.json", doc);
    wire.send("state", { state: doc });
  };
  const status = createStatus(state.cwd);
  let talk = null;
  let heard = now;
  let quiet = false;
  let busy = false;
  const hear = () => {
    heard = Date.now();
    quiet = false;
  };
  let spendFailed = false;
  const countSpend = () => {
    try {
      state.spend = tallySpend(state.spend, projectsFolder(state.cwd), state.session_id, { running: new Set(state.tasks.map((task) => task.task_id)) });
    } catch (error) {
      if (!spendFailed) notices.write("warn", "host", `The transcript could not be read for the agents' spend: ${error.message}`);
      spendFailed = true;
    }
  };
  const changed = () => {
    const active = Boolean(talk?.busy());
    if (active && !busy) hear();
    busy = active;
    status.update(state);
    if (!pending && !state.ended && !lost) pending = setImmediate(saveState);
  };
  saveState();
  let factReads = 0;
  const facts = () => {
    const read = ++factReads;
    const set = (patch) => {
      if (read !== factReads || lost) return false;
      const fresh = Object.entries(patch).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(state[key]));
      Object.assign(state, Object.fromEntries(fresh));
      if (fresh.length) changed();
      return true;
    };
    readBranch(state.cwd, (name) => {
      if (name === undefined) return;
      if (!name) return set({ branch: null, upstream: null, pr: { status: "unavailable" } });
      if (!set(name === state.branch ? {} : { branch: name, upstream: null, pr: null })) return;
      readUpstream(state.cwd, name, (upstream) => upstream !== undefined && set({ upstream }));
      readPr(state.cwd, (pr) => pr !== undefined && set({ pr }));
    });
  };
  facts();
  const refresh = setInterval(facts, LIMITS.refresh);
  const log = createLog(dir, state, changed, (fields) => wire.send("line", fields));
  const notices = createNotices(log);
  const live = createLive(dir, runNumber, (file) => wire.send("live", { live: file }));
  const outputs = createOutputs({ query: () => q, live, heard: hear });
  const claude = findClaude(opts.claude);
  log({ kind: "start", protocol: version.protocol, version: version.version, run: runNumber, id: opts.id, session_id: session, resume: opts.resume, cwd: state.cwd, claude, sdk: version.sdk, node: process.version });
  if (defaults.error) notices.write("warn", "host", `The folder's Claude Code settings could not be read, so the session starts in ask mode with adaptive thinking: ${defaults.error.message}`);
  let loseLock;
  const lockLost = new Promise((resolve) => (loseLock = resolve));
  let inbox = null;
  const lose = () => {
    lost = true;
    inbox?.close();
    talk?.halt();
    outputs.close();
    clearInterval(beat);
    clearInterval(refresh);
    stopTools();
    clearImmediate(pending);
    live.stop();
    wire.close();
    loseLock({ lost: true });
  };
  const beat = setInterval(() => {
    if (!ours()) return lose();
    if (busy && !quiet && Date.now() - heard >= LIMITS.quiet) {
      quiet = true;
      notices.write("warn", "host", `Claude Code has sent no output for ${LIMITS.quiet / 1000} s. The turn still runs, because a long tool run or a background agent can be quiet.`);
    }
    notices.roll();
    countSpend();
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

  const write = (entry) => (lost ? null : log(entry));
  const input = [];
  let wake = null;
  const push = (msg) => {
    input.push(msg);
    wake?.();
  };
  let stopped, onStop;
  const stopping = new Promise((resolve) => (onStop = resolve));
  let ignored, onIgnored;
  const ignoring = new Promise((resolve) => (onIgnored = resolve));
  talk = createTalk({ state, write, changed, push, query: () => q, cwd: state.cwd, env: childEnv(), named: status.named, settingsEffort: defaults.effort, ignored: () => onIgnored((ignored ??= { code: 1, reason: "interrupt-ignored" })) });
  inbox = createInbox(join(dir, "in"), { apply: (command) => talk.apply(command, version.protocol), stop: () => (talk.halt(), onStop((stopped ??= { code: 0, reason: "stopped" }))), write, notices });

  let q;
  const converse = async () => {
    try {
      q = sdk.query({
        prompt: (async function* () {
          for (;;) {
            while (input.length) yield input.shift();
            await new Promise((resolve) => (wake = resolve));
            wake = null;
          }
        })(),
        options: {
          pathToClaudeCodeExecutable: claude,
          cwd: state.cwd,
          ...(opts.resume ? { resume: session } : { sessionId: session }),
          permissionMode: state.permission_mode,
          ...(opts.model ? { model: opts.model } : {}),
          settingSources: SETTING_SOURCES,
          includePartialMessages: true,
          ...(defaults.thinking ? { thinking: { type: "adaptive", display: "summarized" } } : {}),
          extraArgs: { "replay-user-messages": null },
          canUseTool: (toolName, toolInput, options) => talk.request(toolName, toolInput, options),
          stderr: takeStderr,
          env: { ...childEnv(), CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1", WORKBENCH_ATTENDED_HOST: "herdr-agent-chat" },
        },
      });
      let response;
      try {
        response = await q.initializationResult();
      } catch (error) {
        return failure(error, stderr);
      }
      if (lost) return null;
      const init = fitInit(response);
      writeJson(dir, "init.json", init);
      wire.send("init", { init });
      if (MODES.includes(response.current_permission_mode) && response.current_permission_mode !== state.permission_mode) {
        state.permission_mode = response.current_permission_mode;
        changed();
      }
      log({ kind: "initialize", claude_code_version: response.claude_code_version ?? null });
      if (response.claude_code_version && claudeCodeVersion && older(response.claude_code_version, claudeCodeVersion)) notices.write("warn", "host", `Claude Code ${response.claude_code_version} is older than ${claudeCodeVersion}, the version this host's SDK was built for.`);
      inbox.start();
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
        hear();
        if (msg.type === "stream_event") live.event(msg);
        else if (msg.type === "system" && msg.subtype === "thinking_tokens") live.thinking(msg.estimated_tokens);
        else {
          const line = log({ kind: "sdk", msg });
          if (msg.type === "assistant") live.assistant(msg, line.seq);
          if (msg.type === "result") {
            live.turnEnded();
            facts();
          }
          observe(state, msg);
          outputs.observe(msg);
          talk.observe(msg);
          changed();
        }
      }
    } catch (error) {
      q?.close();
      return { code: 1, reason: "host-error", error: head(String(error?.stack ?? error), LIMITS.text) };
    }
  };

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

  const halted = () => lost || signalled !== null;
  if (claude && opts.resume) {
    const home = join(homedir(), ".claude");
    for (const from of new Set([opts.adopt, home].filter(Boolean))) {
      try {
        adoptTranscript(state.cwd, session, from);
      } catch (error) {
        notices.write("warn", "host", `The transcript in ${from === home ? "~/.claude" : from} could not be copied, so the resume reads none: ${error.message}`);
      }
    }
    await Promise.race([replayHistory(transcriptPath(state.cwd, session), write, notices, halted), lockLost, caught]);
  }
  const outcome = claude ? await Promise.race([...(halted() ? [] : [converse()]), lockLost, caught, stopping, ignoring]) : { code: 5, reason: "claude-not-found", error: "No claude program was found." };
  status.clear();
  talk.halt();
  outputs.close();
  if (outcome === signalled || outcome === stopped || outcome === ignored) {
    if (!ours()) lose();
    await endClaude();
  }
  if (!lost && !ours()) lose();
  if (lost) {
    q?.close();
    process.stdout.write(`${clock(Date.now())} exit lock-lost 1\n`);
    return refuse(1, `the lock for ${opts.id} no longer names this host, so it stopped without writing more`);
  }
  await inbox.finish();
  const unsent = talk.end();
  if (partial.trim()) notices.write("warn", "claude-stderr", partial);
  notices.flush();
  log({ kind: "exit", code: outcome.code, signal: outcome.signal ?? null, reason: outcome.reason, error: outcome.error ?? null, unsent });
  clearInterval(beat);
  clearInterval(refresh);
  stopTools();
  live.close();
  state.queue.items = [];
  countSpend();
  state.ended = { at: Date.now(), code: outcome.code, reason: outcome.reason, unsent };
  state.push = null;
  saveState();
  wire.close();
  rmSync(lock, { force: true });
  return outcome.code;
}

function send(args) {
  const bad = () => printer(2, { ok: false, error: "bad-command" });
  if (args[0] !== "--id" || !UUID.test(args[1] ?? "") || args.length < 3) return bad();
  let command;
  try {
    command = JSON.parse(args.slice(2).join(""));
  } catch {
    return bad();
  }
  if (!isObject(command) || typeof command.cmd !== "string" || (command.id !== undefined && !(typeof command.id === "string" && UUID.test(command.id)))) return bad();
  const dir = join(ROOT, "hosts", args[1]);
  let folder;
  try {
    folder = statSync(dir).isDirectory();
  } catch {
    folder = false;
  }
  if (!folder) return printer(3, { ok: false, error: "no-host" });
  if (readJson(join(dir, "state.json"))?.ended) return printer(4, { ok: false, error: "ended" });
  const at = Date.now();
  const protocol = JSON.parse(readFileSync(join(HERE, "version.json"), "utf8")).protocol;
  const full = { ...command, id: command.id ?? randomUUID(), at: command.at ?? at, protocol: command.protocol ?? protocol };
  const inbox = join(dir, "in");
  const name = `${String(at).padStart(13, "0")}-${full.id}.json`;
  const tmp = join(inbox, `.${name}.tmp`);
  mkdirSync(inbox, { recursive: true, mode: FOLDER });
  writeFileSync(tmp, JSON.stringify(full), { mode: PRIVATE });
  renameSync(tmp, join(inbox, name));
  return printer(0, { ok: true, id: full.id });
}

function readBounded(path, max) {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    const length = fstatSync(fd).size;
    if (length > max) throw new Refused("unreadable");
    const buf = Buffer.alloc(length);
    return buf.subarray(0, readSync(fd, buf, 0, length, 0));
  } finally {
    closeSync(fd);
  }
}

function boundedObject(path, max) {
  try {
    const buf = readBounded(path, max);
    if (buf === null) return null;
    const value = JSON.parse(buf.toString());
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function hostState(dir) {
  let folder;
  try {
    folder = statSync(dir).isDirectory();
  } catch {
    folder = false;
  }
  if (!folder) throw new Refused("no-host");
  const state = boundedObject(join(dir, "state.json"), LIMITS.state);
  if (state === null) throw new Refused("no-host");
  if (!state) throw new Refused("unreadable");
  return state;
}

function segmentFirsts(dir) {
  try {
    return readdirSync(join(dir, "log")).filter((name) => SEGMENT_FILE.test(name)).map((name) => Number(name.slice(0, 12))).sort((a, b) => a - b);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function segmentLines(dir, first) {
  const buf = readBounded(join(dir, "log", segmentName(first)), LIMITS.segment);
  if (buf === null) throw Object.assign(new Error("segment gone"), { code: "ENOENT" });
  const end = buf.lastIndexOf(0x0a);
  return end < 0 ? [] : buf.subarray(0, end).toString().split("\n");
}

function parsedLine(raw) {
  try {
    const line = JSON.parse(raw);
    return isObject(line) && Number.isInteger(line.seq) ? line : null;
  } catch {
    return null;
  }
}

function* logLines(dir, firsts, from) {
  for (const first of firsts.slice(Math.max(0, firsts.findLastIndex((item) => item <= from)))) {
    for (const raw of segmentLines(dir, first)) {
      const line = parsedLine(raw);
      if (line && line.seq >= from) yield { line, size: bytes(raw) };
    }
  }
}

function newestSeq(dir, firsts) {
  for (const first of [...firsts].reverse()) {
    const seq = segmentLines(dir, first).map(parsedLine).findLast(Boolean)?.seq;
    if (seq !== undefined) return seq;
  }
  return 0;
}

function readLog(dir, { from, maxBytes }) {
  const firsts = segmentFirsts(dir);
  if (from === "latest") {
    const next = newestSeq(dir, firsts) + 1;
    return { from: next, next, gap: false, lines: [] };
  }
  const gap = firsts.length > 0 && from < firsts[0];
  const start = gap ? firsts[0] : from;
  const lines = [];
  let used = 0;
  for (const { line, size } of logLines(dir, firsts, start)) {
    if (lines.length && used + size > maxBytes) break;
    lines.push(line);
    used += size;
  }
  return { from: start, next: lines.length ? lines.at(-1).seq + 1 : start, gap, lines };
}

async function tailReply(dir, opts, protocol, until, known) {
  for (let attempt = 1; ; attempt++) {
    const state = hostState(dir);
    if (state.protocol !== protocol) return { protocol, mismatch: state.protocol ?? null, state };
    let log;
    try {
      log = readLog(dir, opts);
    } catch (error) {
      if (error.code === "ENOENT" && attempt < 3) continue;
      throw error;
    }
    const now = hostState(dir);
    if (now.run !== state.run && attempt < 3) continue;
    const live = boundedObject(join(dir, "live.json"), LIMITS.live) ?? null;
    return {
      protocol,
      run: now.run,
      ...log,
      live: live && live.rev !== opts.liveRev ? live : null,
      state: now,
      alive: now.ended == null && ((await held(dir, until)) ?? known),
      init: opts.withInit ? boundedObject(join(dir, "init.json"), LIMITS.init) ?? null : null,
    };
  }
}

function watchHost(dir) {
  let wake = () => {};
  const watchers = [dir, join(dir, "log")].flatMap((path) => {
    try {
      return [watch(path, () => wake()).on("error", () => {})];
    } catch {
      return [];
    }
  });
  return {
    nap: (ms) =>
      new Promise((done) => {
        const timer = setTimeout(done, ms);
        wake = () => {
          clearTimeout(timer);
          done();
        };
      }),
    close: () => watchers.forEach((watcher) => watcher.close()),
  };
}

const quiet = (reply) => reply.mismatch === undefined && !reply.lines.length && reply.live === null;
const withoutBeat = (state) => JSON.stringify({ ...state, beat_at: null });

async function tailLog(args) {
  let opts;
  try {
    opts = parseTail(args);
  } catch (error) {
    printer(2, { error: "bad-arguments" });
    return refuse(2, error.message);
  }
  const dir = join(ROOT, "hosts", opts.id);
  try {
    const protocol = JSON.parse(readFileSync(join(HERE, "version.json"), "utf8")).protocol;
    const deadline = Date.now() + opts.wait;
    const first = await tailReply(dir, opts, protocol);
    if (!opts.wait || !quiet(first)) return printer(0, first);
    const read = () => tailReply(dir, opts, protocol, deadline, first.alive);
    const moved = (now) => !quiet(now) || now.next !== first.next || now.run !== first.run || now.alive !== first.alive || withoutBeat(now.state) !== withoutBeat(first.state);
    const host = watchHost(dir);
    try {
      let last = first;
      while (Date.now() < deadline) {
        await host.nap(Math.min(LIMITS.tailPoll, deadline - Date.now()));
        last = await read();
        if (moved(last)) {
          await sleep(LIMITS.tailSettle);
          return printer(0, await read());
        }
      }
      return printer(0, last);
    } finally {
      host.close();
    }
  } catch (error) {
    if (error instanceof Refused && TAIL_CODES[error.reply.error]) return printer(TAIL_CODES[error.reply.error], error.reply);
    return printer(1, { error: "unreadable" });
  }
}

function projectFolder(cwd) {
  let path;
  try {
    path = realpathSync(cwd);
  } catch {
    path = cwd;
  }
  if (process.platform === "darwin") path = path.normalize("NFC");
  const name = path.replace(/[^a-zA-Z0-9]/g, "-");
  if (name.length <= LIMITS.folderName) return name;
  let hash = 0;
  for (let index = 0; index < path.length; index++) hash = ((hash << 5) - hash + path.charCodeAt(index)) | 0;
  return `${name.slice(0, LIMITS.folderName)}-${Math.abs(hash).toString(36)}`;
}

const projectsFolder = (cwd) => join(claudeFolder(), "projects", projectFolder(cwd));
const transcriptPath = (cwd, session) => join(projectsFolder(cwd), `${session}.jsonl`);

function adoptTranscript(cwd, session, config) {
  const to = projectsFolder(cwd);
  const from = join(config, "projects", projectFolder(cwd));
  const file = `${session}.jsonl`;
  if (resolve(to) === resolve(from) || existsSync(join(to, file)) || !existsSync(join(from, file))) return;
  mkdirSync(to, { recursive: true });
  const folder = existsSync(join(from, session)) && !existsSync(join(to, session));
  const part = join(to, `.${file}.${process.pid}`);
  try {
    if (folder) cpSync(join(from, session), join(to, session), { recursive: true, force: false, errorOnExist: true });
    copyFileSync(join(from, file), part);
    try {
      linkSync(part, join(to, file));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  } catch (error) {
    if (folder) rmSync(join(to, session), { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(part, { force: true });
  }
}

function firstChars(text, max) {
  let end = 0;
  for (let count = 0; count < max && end < text.length; count++) end += text.codePointAt(end) > 0xffff ? 2 : 1;
  return text.slice(0, end);
}

const UNMARKED = ["origin", "promptSource", "turnOrigin"];
const byPerson = (entry, text) => entry.isSidechain !== true && !text.trimStart().startsWith("<scheduled-task") && (entry.turnOrigin === "human" || entry.origin?.kind === "human" || UNMARKED.every((mark) => entry[mark] === undefined));

async function opening(path) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry?.type !== "user" || entry.isMeta === true) continue;
      const text = plainText(entry.message?.content);
      if (text.trim()) return { prompt: firstChars(text, LIMITS.firstPrompt), person: byPerson(entry, text) };
    }
    return { prompt: null, person: true };
  } finally {
    lines.close();
  }
}

const TITLES = { "custom-title": "customTitle", "ai-title": "aiTitle" };

function storedTitle(path) {
  const fd = openSync(path, "r");
  const titles = {};
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, LIMITS.titleTail);
    const buf = Buffer.alloc(length);
    const text = buf.subarray(0, readSync(fd, buf, 0, length, size - length)).toString();
    for (const line of text.split("\n")) {
      if (!line.includes('-title"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const field = TITLES[entry?.type];
      if (field && typeof entry[field] === "string") titles[field] = entry[field].trim();
    }
  } finally {
    closeSync(fd);
  }
  const title = titles.customTitle || titles.aiTitle;
  return title ? firstChars(title, LIMITS.firstPrompt) : null;
}

const replayed = (entry) => entry.type === "user" || entry.type === "assistant" || (entry.type === "system" && entry.subtype === "compact_boundary");

function historyMsg(entry) {
  const { type, uuid, sessionId: session_id, timestamp } = entry;
  const base = { type, ...(type === "system" && { subtype: entry.subtype }), uuid, session_id, parent_tool_use_id: null, timestamp };
  if (type === "system") return { ...base, ...(isObject(entry.compactMetadata) && { compact_metadata: { trigger: entry.compactMetadata.trigger, pre_tokens: entry.compactMetadata.preTokens } }) };
  return {
    ...base,
    message: entry.message,
    ...(entry.toolUseResult !== undefined && { tool_use_result: entry.toolUseResult }),
    ...(entry.isMeta === true && { is_meta: true }),
    ...(entry.isCompactSummary === true && { isCompactSummary: true }),
  };
}

async function* transcriptEntries(path, halted) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const text of lines) {
      if (halted()) return;
      let entry;
      try {
        entry = JSON.parse(text);
      } catch {
        continue;
      }
      if (isObject(entry)) yield entry;
    }
  } finally {
    lines.close();
  }
}

const contentBlocks = (entry) => (entry.isSidechain !== true && Array.isArray(entry.message?.content) ? entry.message.content.filter(isObject) : []);
const callIds = (entry) => contentBlocks(entry).filter((block) => block.type === "tool_use" && typeof block.id === "string").map((block) => block.id);

function resultIds(entry) {
  const blocks = contentBlocks(entry);
  const answers = blocks.length > 0 && blocks.length === entry.message.content.length && blocks.every((block) => block.type === "tool_result" && typeof block.tool_use_id === "string");
  return answers ? blocks.map((block) => block.tool_use_id) : [];
}

export async function liveChain(path, halted) {
  const parents = new Map();
  const calls = new Map();
  const results = new Map();
  let leaf = null;
  for await (const entry of transcriptEntries(path, halted)) {
    if (typeof entry.uuid !== "string") continue;
    parents.set(entry.uuid, entry.type === "system" && entry.subtype === "compact_boundary" ? entry.logicalParentUuid : entry.parentUuid);
    if ((entry.type === "user" || entry.type === "assistant") && entry.isSidechain !== true) leaf = entry.uuid;
    const ids = entry.type === "assistant" ? callIds(entry) : entry.type === "user" ? resultIds(entry) : [];
    if (ids.length) (entry.type === "assistant" ? calls : results).set(entry.uuid, ids);
  }
  const live = new Set();
  for (let uuid = leaf; parents.has(uuid) && !live.has(uuid); uuid = parents.get(uuid)) live.add(uuid);
  const called = new Set([...live].flatMap((uuid) => calls.get(uuid) ?? []));
  const answered = new Set([...live].flatMap((uuid) => results.get(uuid) ?? []));
  for (const [uuid, ids] of results) {
    if (live.has(uuid) || !ids.every((id) => called.has(id) && !answered.has(id))) continue;
    live.add(uuid);
    for (const id of ids) answered.add(id);
  }
  return live;
}

async function replayHistory(path, write, notices, halted) {
  const kept = [];
  let total = 0;
  let skipped = 0;
  try {
    const live = await liveChain(path, halted);
    for await (const entry of transcriptEntries(path, halted)) {
      if (!live.has(entry.uuid) || !replayed(entry)) continue;
      const { seq, at, ...line } = fitLine({ seq: LIMITS.historyEntries + 1, at: Date.now(), kind: "history", msg: historyMsg(entry) });
      const weight = size({ seq, at, ...line }) + 1;
      kept.push({ line, weight });
      total += weight;
      while (kept.length > LIMITS.historyEntries || total > LIMITS.historyBytes) {
        total -= kept.shift().weight;
        skipped++;
      }
    }
  } catch (error) {
    if (halted()) return;
    if (error.code !== "ENOENT") notices.write("warn", "host", `The transcript could not be read, so no history was replayed: ${error.message}`);
    kept.length = 0;
    skipped = 0;
  }
  if (halted()) return;
  for (const { line } of kept) write(line);
  write({ kind: "history_end", count: kept.length, skipped });
}

function hostFolders() {
  const hosts = join(ROOT, "hosts");
  let entries;
  try {
    entries = readdirSync(hosts, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries.filter((entry) => entry.isDirectory() && UUID.test(entry.name)).map(({ name }) => {
    const dir = join(hosts, name);
    const state = boundedObject(join(dir, "state.json"), LIMITS.state);
    return { dir, state, ids: [...new Set([name, state?.session_id])] };
  });
}

async function hostsBySession(folders, listed) {
  const found = new Map();
  for (const { dir, state, ids: named } of folders) {
    const ids = named.filter((id) => listed.has(id) && found.get(id) !== "alive");
    if (!ids.length) continue;
    const host = !state?.ended && (await held(dir)) ? "alive" : "ended";
    for (const id of ids) found.set(id, host);
  }
  return found;
}

async function sessions(args) {
  let cwd, configDir;
  try {
    ({ cwd, configDir } = parseArgs(args, { "--cwd": "cwd", "--config-dir": "configDir" }, {}));
    if (!usable(cwd)) throw new Error("--cwd must be an absolute path");
    if (configDir !== undefined && !usable(configDir)) throw new Error("--config-dir must be an absolute path");
  } catch (error) {
    printer(2, { error: "bad-arguments" });
    return refuse(2, error.message);
  }
  loadMise(cwd);
  const own = claudeFolder();
  if (configDir) process.env.CLAUDE_CONFIG_DIR = configDir;
  try {
    const folder = projectsFolder(cwd);
    let names;
    try {
      names = readdirSync(folder);
    } catch (error) {
      if (error.code === "ENOENT") return printer(0, { sessions: [], config_dir: resolve(claudeFolder()) });
      throw error;
    }
    const found = [];
    for (const name of names) {
      const id = name.slice(0, -".jsonl".length);
      if (!name.endsWith(".jsonl") || !UUID.test(id)) continue;
      const stat = statSync(join(folder, name), { throwIfNoEntry: false });
      if (stat?.isFile()) found.push({ session_id: id, modified_at: Math.trunc(stat.mtimeMs), bytes: stat.size });
    }
    found.sort((a, b) => b.modified_at - a.modified_at || (a.session_id < b.session_id ? -1 : 1));
    const folders = hostFolders();
    const hosted = new Set(folders.flatMap((host) => host.ids));
    const listed = [];
    for (const session of found) {
      if (listed.length === LIMITS.sessions) break;
      const path = join(folder, `${session.session_id}.jsonl`);
      try {
        const { prompt, person } = await opening(path);
        if (!person && !hosted.has(session.session_id)) continue;
        session.first_prompt = prompt;
        session.title = storedTitle(path);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      listed.push(session);
    }
    const hosts = await hostsBySession(folders, new Set(listed.map((session) => session.session_id)));
    const { holds } = claudeHolds([own]);
    for (const session of listed) {
      session.host = hosts.get(session.session_id) ?? null;
      session.held = !holds || holds.has(session.session_id);
    }
    return printer(0, { sessions: listed, config_dir: resolve(claudeFolder()) });
  } catch (error) {
    printer(1, { error: "unreadable" });
    return refuse(1, error.message);
  }
}

async function showVersion(args) {
  try {
    parseArgs(args, {}, {});
  } catch (error) {
    printer(2, { error: "bad-arguments" });
    return refuse(2, error.message);
  }
  try {
    const { protocol, version, sdk } = JSON.parse(readFileSync(join(HERE, "version.json"), "utf8"));
    await import(SDK);
    return printer(0, { protocol, version, sdk, node: process.version });
  } catch (error) {
    return printer(4, { error: "broken", reason: head(String(error?.message ?? error), LIMITS.text) });
  }
}

const COMMANDS = { run, send, tail: tailLog, sessions, version: showVersion };

async function main([name, ...args]) {
  const command = Object.hasOwn(COMMANDS, name ?? "") ? COMMANDS[name] : undefined;
  const code = command ? await command(args) : refuse(2, `unknown subcommand ${JSON.stringify(name ?? "")}`);
  await new Promise((done) => process.stdout.write("", done));
  process.exit(code);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
