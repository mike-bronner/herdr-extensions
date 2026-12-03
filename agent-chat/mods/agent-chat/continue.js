import { installText } from "./install.js";
import { UUID, absolute, listSessions } from "./launch.js";
import { TAIL_TIMEOUT_MS } from "./source.js";

export const PROMPT_CHARS = 200;
export const EXIT_WAIT_MS = 30000;
export const EXIT_STEP_MS = 50;
export const EXIT_CHARS = 500;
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

const SESSION_RECORD = 'const { join } = require("path"); const dir = process.env.CLAUDE_CONFIG_DIR || join(require("os").homedir(), ".claude"); process.stdout.write(require("fs").readFileSync(join(dir, "sessions", `${process.argv[1]}.json`), "utf8"))';
export const recordArgs = (pid) => ["-e", SESSION_RECORD, String(pid)];

export async function claudeSession(terminal, machine, io) {
  const got = await hcGet(io.hc, terminal);
  const pid = (got?.code === 0 ? parse(got.stdout) : null)?.foreground?.pid;
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const read = await Promise.resolve().then(() => io.exec("node", recordArgs(pid), { on: machine, timeout: TAIL_TIMEOUT_MS })).catch(() => null);
  const record = read?.code === 0 ? parse(read.stdout) : null;
  return record?.pid === pid && UUID.test(record.sessionId ?? "") ? { id: record.sessionId, cwd: absolute(record.cwd) ? record.cwd : null } : null;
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

export async function exitClaude({ terminal, claude, stays, io, show, typed = () => {} }) {
  if ((await claude()) !== "running") return null;
  if (!(await stays())) return { refused: "alone" };
  show({ exiting: true });
  const send = (idle) => Promise.resolve().then(() => io.hc(exitArgs(terminal, idle))).catch((error) => ({ code: null, stderr: String(error?.message ?? error) }));
  let sent = await send(true);
  if (sent?.code !== 0 && hcError(sent)?.kind === "status_mismatch") {
    const status = await agentStatus(terminal, io.hc);
    if (status !== "done") return { refused: "status", status };
    sent = await send(false);
  }
  if (sent?.code !== 0) return { failure: "exit", reason: String(hcError(sent)?.message ?? (sent?.stderr || sent?.stdout || "")).trim().slice(-EXIT_CHARS) || null };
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
