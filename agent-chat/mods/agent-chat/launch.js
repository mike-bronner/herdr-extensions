import { installText } from "./install.js";
import { promptTitle } from "./transcript.js";
import { BEAT_MS, HOST_PROTOCOL, STALE_MS, TAIL_TIMEOUT_MS } from "./source.js";

export const START_WAIT_MS = 30000;
export const START_STEP_MS = 250;
export const SHOW_HOST = "agent-chat.showHost";
export const START_KEY = "agent-chat.start";
export const START_MS = 30000;
export const REASON_CHARS = 2048;
export const READ_LINES = 20;
export const ERROR_CHARS = 500;
export const UNSENT_CHARS = 500;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const absolute = (path) => typeof path === "string" && path.startsWith("/") && !/[\u0000-\u001f\u007f]/.test(path);
const said = (error) => String(error?.message ?? error);
const lastOf = (text) => String(text ?? "").trim().slice(-REASON_CHARS);
const remoteOf = (machine) => (typeof machine === "string" && machine !== "" ? machine : null);

function parse(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export function sessionOf(props) {
  return typeof props?.session === "string" && UUID.test(props.session) ? { id: props.session, machine: remoteOf(props.machine) } : null;
}

export function showsHost(text) {
  return parse(text)?.[SHOW_HOST] === true;
}

const textOrNull = (value) => value === null || typeof value === "string";
const startOf = (entry, now) => entry !== null && typeof entry === "object" && Number.isFinite(entry.at) && now - entry.at >= 0 && now - entry.at < START_MS
  && textOrNull(entry.folder) && (entry.resume === undefined || (entry.resume === true && absolute(entry.folder)));
const freshStarts = (value, now) => Object.fromEntries(Object.entries(value !== null && typeof value === "object" ? value : {}).filter(([id, entry]) => UUID.test(id) && startOf(entry, now)));

export const offerStart = (value, id, start, now) => ({ ...freshStarts(value, now), [id]: { ...start, at: now } });

export function takeStart(value, id, now) {
  const { [id]: start = null, ...rest } = freshStarts(value, now);
  return { start, rest };
}

export function folderIn(folder, home) {
  if (typeof folder !== "string" || folder === "" || folder === "~") return home;
  return folder.startsWith("~/") ? `${home}${folder.slice(1)}` : folder;
}

export function runArgs({ id, machine = null, cwd, host, resume = false, adopt = null, account = null }) {
  return [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${id.slice(0, 29)}`, "--cwd", cwd,
    ...(machine ? ["--on", machine] : []),
    "--label", `agent-chat.session=${id}`,
    "--", "node", host, "run", "--id", id,
    ...(resume ? ["--resume"] : []),
    ...(resume && absolute(adopt) ? ["--adopt", adopt] : []),
    ...(absolute(account) ? ["--config-dir", account] : []),
  ];
}

async function homeOn(io, machine) {
  try {
    const result = await io.exec("node", ["-p", "require('os').homedir()"], { on: machine });
    const home = result?.code === 0 ? String(result.stdout).trim() : "";
    return home.startsWith("/") ? home : null;
  } catch {
    return null;
  }
}

const newer = (state, after) => after === null || (Number.isInteger(state?.run) && state.run > after);

async function written({ id, machine, root, host, io, until, after }) {
  try {
    if (!machine) {
      const text = await io.read(`${root}/hosts/${id}/state.json`);
      return typeof text === "string" && newer(parse(text), after);
    }
    const timeout = Math.min(TAIL_TIMEOUT_MS, Math.max(until - io.now(), 1));
    const result = await io.exec("node", [host, "tail", "--id", id, "--from", "latest"], { on: machine, timeout });
    return result?.code === 0 && newer(parse(result.stdout)?.state, after);
  } catch {
    return false;
  }
}

async function exited(io, address) {
  try {
    const result = await io.hc(["get", address, "--json"]);
    const doc = result?.code === 0 ? parse(result.stdout) : null;
    return typeof doc?.state === "string" && doc.state !== "live";
  } catch {
    return false;
  }
}

async function lastWords(io, address) {
  try {
    const result = await io.hc(["read", address, "--lines", String(READ_LINES)]);
    return (result?.code === 0 && lastOf(result.stdout)) || null;
  } catch {
    return null;
  }
}

export async function startHost({ id, machine = null, root, host, cwd, io, resume = false, after = null, adopt = null, account = null }) {
  let result;
  try {
    result = await io.hc(runArgs({ id, machine, cwd, host, resume, adopt, account }));
  } catch (error) {
    return { ok: false, error: "hc", reason: lastOf(said(error)) || null };
  }
  const address = result?.code === 0 ? parse(result.stdout)?.address : null;
  if (typeof address !== "string" || address === "") {
    return { ok: false, error: "hc", reason: lastOf(parse(result?.stderr)?.error?.message ?? (result?.stderr || result?.stdout)) || null };
  }
  const until = io.now() + START_WAIT_MS;
  const check = { id, machine, root, host, io, until, after };
  let probe = io.now();
  for (;;) {
    const watch = machine ? null : watchOf(io, `${root}/hosts`);
    try {
      if (await written(check)) return { ok: true, address };
      if (io.now() >= probe) {
        probe = io.now() + BEAT_MS;
        if (await exited(io, address)) {
          if (await written(check)) return { ok: true, address };
          return { ok: false, error: "exited", reason: await lastWords(io, address) };
        }
      }
      if (io.now() >= until) {
        await io.hc(["kill", address]).catch(() => {});
        return { ok: false, error: "timeout", reason: null };
      }
      await (watch ? changed(watch, io) : io.sleep(START_STEP_MS));
    } finally {
      watch?.cancel();
    }
  }
}

function watchOf(io, dir) {
  try {
    const watch = io.watch(dir);
    watch.catch(() => {});
    return watch;
  } catch {
    return null;
  }
}

async function changed(watch, io) {
  const paths = await Promise.race([watch.then((list) => list, () => null), io.sleep(BEAT_MS).then(() => undefined)]);
  if (paths === null || paths?.length === 0) await io.sleep(START_STEP_MS);
}

export async function startChat({ id, machine = null, start, ready, io, listed = false }) {
  const [home, after, runs] = await Promise.all([
    machine ? homeOn(io, machine) : io.home(),
    start.resume ? runOf({ id, machine, root: ready.root, host: ready.host, io }) : 0,
    start.resume && !listed ? sessionRuns({ machine, host: ready.host, io, cwd: start.folder, session: id }) : false,
  ]);
  if (!home) return { ok: false, error: "home", reason: null };
  const host = machine ? `${home}/${ready.host}` : ready.host;
  if (!start.resume) return startHost({ id, machine, root: ready.root, host, cwd: folderIn(start.folder, home), io, account: start.account });
  if (after === null) return { ok: false, error: "state", reason: null };
  if (runs !== false) return { ok: false, error: runs ? "running" : "sessions", reason: null };
  return startHost({ id, machine, root: ready.root, host, cwd: start.folder, io, resume: true, after, adopt: start.adopt });
}

const RESUME_CHECKS = new Set(["running", "sessions", "state"]);

export async function launchChat({ id, machine = null, start = null, listed = false, installer, io, show }) {
  const ready = await installer.ensure(machine, (status) => show({ install: status }));
  if (!ready?.ok) return null;
  if (start) {
    show({ starting: true });
    const outcome = await startChat({ id, machine, start, ready, io, listed });
    if (!outcome.ok) {
      if (!RESUME_CHECKS.has(outcome.error)) installer.forget(machine);
      show({ starting: false, failure: outcome });
      return null;
    }
    show({ starting: false, address: outcome.address });
  }
  return ready;
}

const asObject = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : null);

export const unsentList = (list) => (Array.isArray(list) ? list : []).filter((item) => typeof asObject(item)?.text === "string").map((item) => ({
  qid: typeof item.qid === "string" ? item.qid : null,
  text: item.text,
  paths: Array.isArray(item.paths) ? item.paths.filter((path) => typeof path === "string" && path !== "") : [],
}));

export const unsentShown = (end) => unsentList(end?.unsent).map((item) => [item.text.length > UNSENT_CHARS ? `${item.text.slice(0, UNSENT_CHARS)}…` : item.text, ...item.paths].join("\n"));

export const unsentOf = (state) => unsentList(asObject(state?.ended) ? state.ended.unsent : state?.queue?.items);

async function hostState({ id, machine, root, host, io }) {
  try {
    if (!machine) {
      const state = asObject(parse(await io.read(`${root}/hosts/${id}/state.json`)));
      const beating = state?.ended === null && Number.isFinite(state.beat_at) && io.now() - state.beat_at <= STALE_MS;
      return state?.protocol === HOST_PROTOCOL ? { state, alive: beating } : null;
    }
    const result = await io.exec("node", [host, "tail", "--id", id, "--from", "latest"], { on: machine, timeout: TAIL_TIMEOUT_MS });
    const reply = result?.code === 0 ? parse(result.stdout) : null;
    return reply?.mismatch === undefined && asObject(reply?.state)?.protocol === HOST_PROTOCOL ? { state: reply.state, alive: reply.alive === true } : null;
  } catch {
    return null;
  }
}

export async function readSessions({ machine = null, host, io, cwd, configDir = null }) {
  try {
    const result = await io.exec("node", [host, "sessions", "--cwd", cwd, ...(absolute(configDir) ? ["--config-dir", configDir] : [])], { on: machine, timeout: TAIL_TIMEOUT_MS });
    const reply = result?.code === 0 ? parse(result.stdout) : null;
    const list = reply?.sessions;
    return Array.isArray(list) ? {
      sessions: list.filter((entry) => typeof asObject(entry)?.session_id === "string").map((entry) => ({
        id: entry.session_id,
        title: (typeof entry.title === "string" && entry.title.trim()) || promptTitle(entry.first_prompt) || null,
        at: Number.isFinite(entry.modified_at) ? entry.modified_at : null,
        alive: entry.host === "alive",
        held: entry.held !== false,
      })),
      configDir: absolute(reply.config_dir) ? reply.config_dir : null,
    } : null;
  } catch {
    return null;
  }
}

export const listSessions = async (args) => (await readSessions(args))?.sessions ?? null;

async function sessionRuns({ machine, host, io, cwd, session }) {
  const list = await listSessions({ machine, host, io, cwd });
  return list ? list.some((entry) => entry.id === session && entry.alive) : null;
}

const runIn = (state) => (Number.isInteger(state?.run) ? state.run : 0);

async function runOf({ id, machine, root, host, io }) {
  try {
    if (!machine) {
      const text = await io.read(`${root}/hosts/${id}/state.json`);
      return text === null ? 0 : runIn(parse(text));
    }
    const result = await io.exec("node", [host, "tail", "--id", id, "--from", "latest"], { on: machine, timeout: TAIL_TIMEOUT_MS });
    if (result?.code === 3) return 0;
    return result?.code === 0 ? runIn(parse(result.stdout)?.state) : null;
  } catch {
    return null;
  }
}

export async function resumeChat({ id, machine = null, installer, io, show, keep }) {
  installer.forget(machine);
  const ready = await installer.ensure(machine, (status) => show({ install: status }));
  if (!ready?.ok) return { failure: { error: "install", reason: installText({ state: "failed", error: ready?.error ?? "failed", reason: ready?.reason ?? null }, machine) } };
  const home = machine ? await homeOn(io, machine) : io.home();
  if (!home) return { failure: { error: "home", reason: null } };
  const found = await hostState({ id, machine, root: ready.root, host: ready.host, io });
  if (!found) return { failure: { error: "state", reason: null } };
  if (found.alive) {
    keep([]);
    return { ready };
  }
  const { state } = found;
  if (typeof state.cwd !== "string" || !state.cwd.startsWith("/")) return { failure: { error: "state", reason: null } };
  const session = typeof state.session_id === "string" ? state.session_id : id;
  const runs = await sessionRuns({ machine, host: ready.host, io, cwd: state.cwd, session });
  if (runs !== false) return { failure: { error: runs ? "running" : "sessions", reason: null } };
  keep(unsentOf(state));
  const outcome = await startHost({ id, machine, root: ready.root, host: machine ? `${home}/${ready.host}` : ready.host, cwd: state.cwd, io, resume: true, after: Number.isInteger(state.run) ? state.run : 0 });
  if (!outcome.ok) {
    installer.forget(machine);
    return { failure: outcome };
  }
  return { ready, address: outcome.address };
}

const ENDED = {
  "claude-exited": "Claude Code exited",
  stopped: "The session was stopped",
  signal: "The agent-chat host was ended by a signal",
  "claude-failed": "Claude Code failed",
  "host-error": "The agent-chat host failed",
  "interrupt-ignored": "Claude Code did not stop after an interrupt, so the agent-chat host ended it",
  "claude-not-found": "The agent-chat host found no claude program",
  "session-exists": "Claude Code refused the session, because its id is already in use",
  "session-not-found": "Claude Code found no conversation for this session",
  lost: "The agent-chat host stopped without an exit, such as after a restart or a crash",
};

export const resumable = (end) => end?.kind === "ended" && end.reason !== "session-not-found";

export function endText(end, kept = 0) {
  const signal = end?.reason === "signal" && typeof end.signal === "string" ? ` (${end.signal})` : "";
  const unsent = !kept ? "" : resumable(end) ? ` Resume puts ${kept === 1 ? "1 unsent message" : `${kept} unsent messages`} back in the box.` : ` ${kept === 1 ? "1 message was" : `${kept} messages were`} not sent, so ${kept === 1 ? "it shows" : "they show"} below to copy.`;
  const error = typeof end?.error === "string" && end.error.trim() ? `\n\n${end.error.trim().slice(-ERROR_CHARS)}` : "";
  const why = end?.upgrade ? "The agent-chat host stopped to restart on the current version" : ENDED[end?.reason] ?? "The session ended";
  return `${why}${signal}.${unsent}${error}`;
}

export function resumeText(failure, machine) {
  if (failure.error === "install" || failure.error === "switch") return failure.reason;
  if (failure.error === "state") return "The session's state could not be read, so it was not resumed.";
  if (failure.error === "sessions") return "Herdr could not check whether another host runs this session, so it was not resumed.";
  if (failure.error === "running") return "Another agent-chat host runs this session already, so it was not resumed here.";
  return startText(failure, machine);
}

export function startText(failure, machine) {
  const where = remoteOf(machine) ?? "this computer";
  const why = failure.reason ? `\n\n${failure.reason}` : "";
  if (failure.error === "timeout") return `The agent-chat host on ${where} did not start within ${START_WAIT_MS / 1000} s.`;
  if (failure.error === "exited") return `The agent-chat host on ${where} exited before it started.${why}`;
  if (failure.error === "home") return `The home folder on ${where} could not be found, so the agent-chat host did not start.`;
  return `Herdr could not start the agent-chat host on ${where}.${why}`;
}

export function chatText(chat) {
  if (chat.failure) return resumeText(chat.failure, chat.machine);
  const installing = installText(chat.install, chat.machine);
  if (installing) return installing;
  if (chat.end?.kind === "missing") return "Session not found.";
  if (chat.end?.kind === "mismatch") return "This session runs an older host.";
  if (chat.end?.kind === "refused") return `The agent-chat host refused to follow this session.${chat.end.reason ? `\n\n${chat.end.reason}` : ""}`;
  if (!chat.attached) return chat.starting ? `Starting the agent-chat host on ${remoteOf(chat.machine) ?? "this computer"}…` : "Opening the session…";
  return null;
}

export const START_HOOKS = 50;
export const HOOK_NAME_CHARS = 120;

export function createStarting() {
  let ready = false;
  const hooks = new Map();
  return {
    line: (line) => {
      if (line?.kind === "initialize") ready = true;
      const msg = line?.kind === "sdk" ? line.msg : null;
      if (ready || msg?.type !== "system" || msg.hook_event !== "SessionStart" || typeof msg.hook_id !== "string") return;
      if (msg.subtype === "hook_started" && !hooks.has(msg.hook_id) && hooks.size < START_HOOKS) hooks.set(msg.hook_id, { name: typeof msg.hook_name === "string" && msg.hook_name ? msg.hook_name.slice(0, HOOK_NAME_CHARS) : "SessionStart", done: false });
      if (msg.subtype === "hook_response" && hooks.has(msg.hook_id)) hooks.get(msg.hook_id).done = true;
    },
    init: () => {
      ready = true;
    },
    reset: () => {
      ready = false;
      hooks.clear();
    },
    state: () => (ready ? null : { hooks: [...hooks.values()].map((hook) => ({ ...hook })) }),
  };
}

export function startingText(state) {
  if (!state) return null;
  if (!state.hooks.length) return "Claude Code is starting.";
  const waiting = [...new Set(state.hooks.filter((hook) => !hook.done).map((hook) => hook.name))];
  const done = state.hooks.filter((hook) => hook.done).length;
  return `Claude Code is starting. SessionStart hooks: ${done} of ${state.hooks.length} done${waiting.length ? `, waiting for ${waiting.join(", ")}` : ""}.`;
}
