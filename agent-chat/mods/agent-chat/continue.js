import { installText } from "./install.js";
import { UUID, absolute, listSessions } from "./launch.js";

export const PROMPT_CHARS = 200;
export const EXIT_WAIT_MS = 30000;
export const EXIT_STEP_MS = 50;
export const EXIT_CHARS = 500;
export const SWITCH_LABEL = "agent-chat.terminal";

export const exitArgs = (terminal) => ["send", "--json", "--if", "idle", terminal, "--", "/exit"];

const plain = /^[A-Za-z0-9_-]{1,128}$/;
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

export async function switchLabel(terminal, hc) {
  const result = await hcGet(hc, terminal);
  const id = (result?.code === 0 ? parse(result.stdout) : null)?.labels?.[SWITCH_LABEL];
  return UUID.test(id ?? "") ? id : null;
}

export async function exitClaude({ terminal, claude, stays, io, show, typed = () => {} }) {
  if ((await claude()) !== "running") return null;
  if (!(await stays())) return { refused: "alone" };
  show({ exiting: true });
  const sent = await Promise.resolve().then(() => io.hc(exitArgs(terminal))).catch((error) => ({ code: null, stderr: String(error?.message ?? error) }));
  if (sent?.code !== 0 && hcError(sent)?.kind === "status_mismatch") return { refused: "working" };
  if (sent?.code !== 0) return { failure: "exit", reason: String(hcError(sent)?.message ?? (sent?.stderr || sent?.stdout || "")).trim().slice(-EXIT_CHARS) || null };
  typed();
  const until = io.now() + EXIT_WAIT_MS;
  for (;;) {
    if ((await claude()) === "gone") return null;
    if (io.now() >= until) return { refused: "exit" };
    await io.sleep(EXIT_STEP_MS);
  }
}

export function ownSession(raw, terminal) {
  const record = parse(raw);
  if (record?.protocol !== 1 || record.terminal !== terminal || !UUID.test(record.session_id ?? "") || !absolute(record.cwd)) return null;
  return { id: record.session_id, cwd: record.cwd };
}

export async function findSession({ target, installer, io, show, claude }) {
  const before = await claude();
  if (before !== "gone") return { refused: before };
  const ready = await installer.ensure(target.machine, (status) => show({ install: status }));
  if (!ready?.ok) return { failure: "install", reason: installText({ state: "failed", error: ready?.error ?? "failed", reason: ready?.reason ?? null }, target.machine) };
  const own = !target.machine && plain.test(target.terminal) ? ownSession(await Promise.resolve().then(() => io.read(`${io.bridge}/sessions/${target.terminal}.json`)).catch(() => null), target.terminal) : null;
  const cwd = own?.cwd ?? target.cwd;
  if (!cwd) return { refused: "folder" };
  const listed = await listSessions({ machine: target.machine, host: ready.host, io, cwd });
  if (!listed) return { cwd, failure: "sessions" };
  const sessions = listed.filter((entry) => UUID.test(entry.id));
  const mine = own && sessions.find((entry) => entry.id === own.id);
  if (mine) return mine.alive ? { cwd, refused: "alive" } : { cwd, pick: mine };
  return { cwd, sessions };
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
  if (state.sessions && !state.sessions.length) return `No Claude Code session was found in ${state.cwd} on ${where(machine)}.`;
  if (state.sessions) return `Pick a session in ${state.cwd} on ${where(machine)} to continue as a chat.`;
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
