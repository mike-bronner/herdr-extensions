import { installText } from "./install.js";
import { UUID, absolute, listSessions } from "./launch.js";
import { TAIL_TIMEOUT_MS } from "./source.js";

export const PROMPT_CHARS = 200;
export const EXIT_WAIT_MS = 30000;
export const EXIT_STEP_MS = 50;
export const EXIT_CHARS = 500;
export const TURN_STEP_MS = 500;
const TURN_STATES = new Set(["working", "blocked"]);
export const SWITCH_LABEL = "agent-chat.terminal";

export const exitArgs = (terminal, idle = true) => ["send", "--json", ...(idle ? ["--if", "idle"] : []), terminal, "--", "/exit"];

const text = (value) => typeof value === "string" && value !== "";

function parse(raw) {
  try {
    const value = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const hcError = (result) => parse(result?.stdout)?.error ?? parse(result?.stderr)?.error ?? null;
const hcGet = (hc, terminal) => Promise.resolve().then(() => hc(["get", "--json", terminal])).catch(() => null);

export function continueTarget(request, spaces) {
  if (!text(request?.terminal) || !text(request.pane)) return null;
  const space = (Array.isArray(spaces) ? spaces : []).find((item) => item?.id === request.space);
  if (!space) return null;
  return { terminal: request.terminal, pane: request.pane, machine: text(space.machine) ? space.machine : null, cwd: absolute(request.cwd) ? request.cwd : null };
}

const claudeNamed = (names) => (names.some((name) => /claude/i.test(name)) ? "running" : "gone");

function listedAgent(entry) {
  if (text(entry?.report?.app)) return entry.report.app;
  const program = entry?.program;
  return (program?.shell === true || program?.agent === true) && text(program.key) ? program.key : null;
}

export async function claudeState(terminals, terminal, hc) {
  const entry = (Array.isArray(terminals) ? terminals : []).find((item) => item?.address === terminal);
  if (typeof entry?.state === "string" && entry.state !== "live") return "gone";
  const listed = listedAgent(entry);
  if (listed) return claudeNamed([listed]);
  const result = await hcGet(hc, terminal);
  if (!entry && result?.code !== 0 && hcError(result)?.kind === "not_found") return "gone";
  const core = result?.code === 0 ? parse(result.stdout) : null;
  if (!text(core?.state)) return "unknown";
  if (core.state !== "live") return "gone";
  const names = [core.status?.app, core.foreground?.name, core.foreground?.argv?.[0]].filter(text);
  return names.length ? claudeNamed(names) : "unknown";
}

export async function shellStays(terminal, hc) {
  const result = await hcGet(hc, terminal);
  const core = result?.code === 0 ? parse(result.stdout) : null;
  if (UUID.test(core?.labels?.[SWITCH_LABEL] ?? "")) return true;
  return Number.isInteger(core?.pid) && Number.isInteger(core.foreground?.pid) && core.pid !== core.foreground.pid;
}

const SHELL = /^-?(?:(?:ba|z|da|k|tc|c|fi)?sh|nu)$/;
const baseName = (name) => (text(name) ? name.slice(name.lastIndexOf("/") + 1) : "");

const SHELL_FLAG = /^(?:-[il]+|--login|--interactive)$/;
const bareShell = (argv) => Array.isArray(argv) && argv.length > 0 && argv.every(text) && SHELL.test(baseName(argv[0])) && argv.slice(1).every((flag) => SHELL_FLAG.test(flag));
const machinePart = (address) => address.slice(0, address.lastIndexOf("/") + 1);
const localPart = (address) => address.slice(address.lastIndexOf("/") + 1);
const PARENT_HOPS = 32;

async function readCore(hc, terminal) {
  const result = await hcGet(hc, terminal);
  return result?.code === 0 ? parse(result.stdout) : null;
}

async function anyDescendant(terminal, terminals, hc) {
  if (!Array.isArray(terminals)) return true;
  const prefix = machinePart(terminal);
  const own = localPart(terminal);
  const parents = new Map();
  const parentOf = async (address) => {
    if (!parents.has(address)) {
      const core = await readCore(hc, address);
      parents.set(address, core && (core.parent === null || text(core.parent)) ? core.parent : undefined);
    }
    return parents.get(address);
  };
  for (const entry of terminals) {
    const address = entry?.address;
    if (!text(address) || address === terminal || machinePart(address) !== prefix || (typeof entry.state === "string" && entry.state !== "live")) continue;
    let at = address;
    let ended = false;
    for (let hops = 0; hops < PARENT_HOPS && !ended; hops += 1) {
      const parent = await parentOf(at);
      if (parent === undefined || localPart(parent ?? "") === own) return true;
      if (parent === null) ended = true;
      else at = prefix + localPart(parent);
    }
    if (!ended) return true;
  }
  return false;
}

const NO_TTY = new Set(["?", "??", "-", ""]);

async function processTable(machine, exec) {
  const result = await Promise.resolve().then(() => exec("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "tty=", "-o", "comm="], { on: machine, timeout: TAIL_TIMEOUT_MS })).catch(() => null);
  if (result?.code !== 0 || typeof result.stdout !== "string") return null;
  return result.stdout.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [pid, ppid, tty, ...comm] = line.trim().split(/\s+/);
    return { pid: Number(pid), ppid: Number(ppid), tty, comm: comm.join(" ") };
  });
}

function aloneOnTty(pid, table) {
  const own = table.find((row) => row.pid === pid);
  if (!own || !SHELL.test(baseName(own.comm))) return false;
  return !table.some((row) => row.pid !== pid && (row.ppid === pid || (!NO_TTY.has(own.tty) && row.tty === own.tty)));
}

export async function shellIdle(terminal, machine, io) {
  if (!text(terminal) || machinePart(terminal) !== (text(machine) ? `${machine}/` : "")) return false;
  const core = await readCore(io.hc, terminal);
  const front = core?.foreground;
  if (core?.state !== "live" || !Number.isInteger(core.pid) || core.pid <= 1 || front?.pid !== core.pid || !bareShell(front.argv)) return false;
  if (core.labels === null || typeof core.labels !== "object" || Array.isArray(core.labels) || !(core.parent === null || text(core.parent))) return false;
  if (await anyDescendant(terminal, io.terminals(), io.hc)) return false;
  const table = await processTable(machine, io.exec);
  return table !== null && aloneOnTty(core.pid, table);
}

export const MISE_WAIT_MS = 5000;

function accountDirs(cwd, wait, others = false) {
  const { join, resolve } = require("path");
  const { execFileSync } = require("child_process");
  const { readdirSync, statSync } = require("fs");
  const home = require("os").homedir();
  const miseDir = () => {
    for (const mise of ["mise", join(home, ".local", "bin", "mise")]) {
      try {
        return JSON.parse(execFileSync(mise, ["env", "--json"], { cwd, encoding: "utf8", timeout: Number(wait), killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"] }))?.CLAUDE_CONFIG_DIR;
      } catch {}
    }
    return undefined;
  };
  const accounts = () => {
    try {
      return readdirSync(home).filter((name) => name.startsWith(".claude-")).sort().map((name) => join(home, name)).filter((dir) => statSync(join(dir, "projects"), { throwIfNoEntry: false })?.isDirectory());
    } catch {
      return [];
    }
  };
  const dirs = [cwd ? miseDir() : undefined, process.env.CLAUDE_CONFIG_DIR, join(home, ".claude"), ...(others ? accounts() : [])];
  return [...new Set(dirs.filter((dir) => typeof dir === "string" && dir !== "").map((dir) => resolve(dir)))];
}

function readRecord() {
  const { join } = require("path");
  const { readFileSync, statSync } = require("fs");
  const [pid, cwd, wait] = process.argv.slice(1);
  let found = null;
  for (const dir of accountDirs(cwd, wait)) {
    try {
      const path = join(dir, "sessions", `${pid}.json`);
      const record = JSON.parse(readFileSync(path, "utf8"));
      const at = statSync(path).mtimeMs;
      if (record?.pid === Number(pid) && (!found || at > found.at)) found = { dir, record, at };
    } catch {}
  }
  if (found) process.stdout.write(JSON.stringify({ dir: found.dir, record: found.record }));
  else process.exitCode = 1;
}

function readTranscript() {
  const { join } = require("path");
  const { realpathSync, statSync } = require("fs");
  const [id, cwd, wait] = process.argv.slice(1);
  let path = cwd;
  try {
    path = realpathSync(cwd);
  } catch {}
  if (process.platform === "darwin") path = path.normalize("NFC");
  const name = path.replace(/[^a-zA-Z0-9]/g, "-");
  let hash = 0;
  for (let index = 0; index < path.length; index++) hash = ((hash << 5) - hash + path.charCodeAt(index)) | 0;
  const project = name.length <= 200 ? name : `${name.slice(0, 200)}-${Math.abs(hash).toString(36)}`;
  let found = null;
  for (const dir of accountDirs(cwd, wait, true)) {
    const stat = statSync(join(dir, "projects", project, `${id}.jsonl`), { throwIfNoEntry: false });
    if (stat?.isFile() && (!found || stat.mtimeMs > found.at)) found = { dir, at: stat.mtimeMs };
  }
  if (found) process.stdout.write(JSON.stringify({ dir: found.dir, id }));
  else process.exitCode = 1;
}

function readAccounts() {
  const { join } = require("path");
  const { statSync } = require("fs");
  const [folder, wait] = process.argv.slice(1);
  const home = require("os").homedir();
  const cwd = folder === "~" ? home : folder.startsWith("~/") ? join(home, folder.slice(2)) : folder;
  const isDir = (dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
  const [account, ...others] = accountDirs(cwd, wait, true);
  process.stdout.write(JSON.stringify({ account, accounts: [account, ...others.filter(isDir)] }));
}

const script = (main) => `const accountDirs = ${accountDirs}; (${main})()`;
export const recordArgs = (pid, cwd = null) => ["-e", script(readRecord), String(pid), absolute(cwd) ? cwd : "", String(MISE_WAIT_MS)];
export const transcriptArgs = (id, cwd) => ["-e", script(readTranscript), id, cwd, String(MISE_WAIT_MS)];
export const accountsArgs = (folder) => ["-e", script(readAccounts), folder, String(MISE_WAIT_MS)];

export async function transcriptAccount(id, cwd, machine, io) {
  if (!UUID.test(id ?? "") || !absolute(cwd)) return null;
  const read = await Promise.resolve().then(() => io.exec("node", transcriptArgs(id, cwd), { on: machine, timeout: TAIL_TIMEOUT_MS })).catch(() => null);
  const reply = read?.code === 0 ? parse(read.stdout) : null;
  return reply?.id === id && absolute(reply.dir) ? reply.dir : null;
}

export async function claudeSession(terminal, machine, io, cwd = null) {
  const got = await hcGet(io.hc, terminal);
  const pid = (got?.code === 0 ? parse(got.stdout) : null)?.foreground?.pid;
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const read = await Promise.resolve().then(() => io.exec("node", recordArgs(pid, cwd), { on: machine, timeout: TAIL_TIMEOUT_MS })).catch(() => null);
  const reply = read?.code === 0 ? parse(read.stdout) : null;
  const record = reply?.record;
  return record?.pid === pid && UUID.test(record.sessionId ?? "") ? { id: record.sessionId, cwd: absolute(record.cwd) ? record.cwd : null, configDir: absolute(reply.dir) ? reply.dir : null } : null;
}

export async function switchLabel(terminal, hc) {
  const result = await hcGet(hc, terminal);
  const id = (result?.code === 0 ? parse(result.stdout) : null)?.labels?.[SWITCH_LABEL];
  return UUID.test(id ?? "") ? id : null;
}

async function agentStatus(terminal, hc) {
  const result = await hcGet(hc, terminal);
  const status = (result?.code === 0 ? parse(result.stdout) : null)?.status?.state;
  return text(status) ? status : null;
}

export async function exitClaude({ terminal, claude, stays, io, show, typed = () => {}, still = () => true }) {
  if ((await claude()) !== "running") return null;
  if (!(await stays())) return { refused: "alone" };
  show({ exiting: true });
  const send = (idle) => Promise.resolve().then(() => io.hc(exitArgs(terminal, idle))).catch((error) => ({ code: null, stderr: String(error?.message ?? error) }));
  const mismatch = (result) => result?.code !== 0 && hcError(result)?.kind === "status_mismatch";
  let sent = await send(true);
  let waited = false;
  let idled = false;
  while (mismatch(sent)) {
    const status = await agentStatus(terminal, io.hc);
    const done = status === "done";
    const retry = status === "idle" && !idled;
    if (!done && !retry && !TURN_STATES.has(status)) return { refused: "status", status };
    idled = retry;
    if (!done) {
      if (!retry) {
        waited = true;
        show({ turn: status });
      }
      await io.sleep(TURN_STEP_MS);
      if (!still()) return { refused: "called" };
      if ((await claude()) !== "running") {
        show({ turn: null });
        return null;
      }
    }
    if (!still()) return { refused: "called" };
    sent = await send(!done);
    if (done) break;
  }
  if (waited) show({ turn: null });
  if (sent?.code !== 0) return { failure: "exit", reason: String(hcError(sent)?.message ?? (sent?.stderr || sent?.stdout || "")).trim().slice(-EXIT_CHARS) || null };
  if (!still()) return { refused: "called" };
  typed();
  const until = io.now() + EXIT_WAIT_MS;
  for (;;) {
    if ((await claude()) === "gone") return null;
    if (io.now() >= until) return { refused: "exit" };
    await io.sleep(EXIT_STEP_MS);
  }
}

export const startOf = (entry, cwd, uuid) => (entry ? { id: entry.id, start: { folder: cwd, resume: true } } : { id: uuid(), start: { folder: cwd } });

export async function findSession({ target, installer, io, show, claude }) {
  const before = await claude();
  if (before !== "gone") return { refused: before };
  const ready = await installer.ensure(target.machine, (status) => show({ install: status }));
  if (!ready?.ok) return { failure: "install", reason: installText({ state: "failed", error: ready?.error ?? "failed", reason: ready?.reason ?? null }, target.machine) };
  const { cwd } = target;
  if (!cwd) return { refused: "folder" };
  const listed = await listSessions({ machine: target.machine, host: ready.host, io, cwd });
  if (!listed) return { cwd, failure: "sessions" };
  return { cwd, sessions: listed.filter((entry) => UUID.test(entry.id)) };
}

const where = (machine) => machine ?? "this computer";

export function continueText(state, machine) {
  if (state.refused === "running") return "Claude Code still runs in this terminal. Exit it there first, then use Continue in chat again.";
  if (state.refused === "unknown") return "Herdr cannot tell whether Claude Code still runs in this terminal, so nothing was started.";
  if (state.refused === "folder") return "Herdr does not know this terminal's folder, so it cannot list its sessions.";
  if (state.refused === "alive") return "An agent-chat host runs this session already. Open its chat instead.";
  if (state.refused === "target") return "Focus a terminal first, then use Continue in chat.";
  if (state.failure === "sessions") return `Herdr could not list the Claude Code sessions in ${state.cwd} on ${where(machine)}.`;
  if (state.failure === "install") return state.reason;
  if (state.failure === "error") return `Continue in chat failed: ${state.reason}`;
  if (state.sessions) return `Start a new chat, or pick a session in ${state.cwd} on ${where(machine)} to continue as a chat.`;
  return installText(state.install, machine) ?? "Looking for the session…";
}

export function promptLine(prompt) {
  const line = typeof prompt === "string" ? prompt.replace(/\s+/g, " ").trim() : "";
  if (!line) return "No prompt";
  const chars = [...line];
  return chars.length > PROMPT_CHARS ? `${chars.slice(0, PROMPT_CHARS).join("")}…` : line;
}

export function agoText(at, now) {
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
