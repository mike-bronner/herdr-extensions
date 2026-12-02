import { installText } from "./install.js";
import { BEAT_MS, TAIL_TIMEOUT_MS } from "./source.js";

export const START_WAIT_MS = 30000;
export const SHOW_HOST = "agent-chat.showHost";
export const START_KEY = "agent-chat.start";
export const START_MS = 30000;
export const REASON_CHARS = 2048;
export const READ_LINES = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
  && textOrNull(entry.folder);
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

export function runArgs({ id, machine = null, cwd, host }) {
  return [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${id.slice(0, 29)}`, "--cwd", cwd,
    ...(machine ? ["--on", machine] : []),
    "--label", `agent-chat.session=${id}`,
    "--", "node", host, "run", "--id", id,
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

async function written({ id, machine, root, host, io, until }) {
  try {
    if (!machine) return typeof (await io.read(`${root}/hosts/${id}/state.json`)) === "string";
    const timeout = Math.min(TAIL_TIMEOUT_MS, Math.max(until - io.now(), 1));
    return (await io.exec("node", [host, "tail", "--id", id, "--from", "latest"], { on: machine, timeout }))?.code === 0;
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

export async function startHost({ id, machine = null, root, host, cwd, io }) {
  let result;
  try {
    result = await io.hc(runArgs({ id, machine, cwd, host }));
  } catch (error) {
    return { ok: false, error: "hc", reason: lastOf(said(error)) || null };
  }
  const address = result?.code === 0 ? parse(result.stdout)?.address : null;
  if (typeof address !== "string" || address === "") {
    return { ok: false, error: "hc", reason: lastOf(parse(result?.stderr)?.error?.message ?? (result?.stderr || result?.stdout)) || null };
  }
  const until = io.now() + START_WAIT_MS;
  const check = { id, machine, root, host, io, until };
  for (;;) {
    if (await written(check)) return { ok: true, address };
    if (await exited(io, address)) {
      if (await written(check)) return { ok: true, address };
      return { ok: false, error: "exited", reason: await lastWords(io, address) };
    }
    if (io.now() >= until) {
      await io.hc(["kill", address]).catch(() => {});
      return { ok: false, error: "timeout", reason: null };
    }
    await io.sleep(BEAT_MS);
  }
}

export async function startChat({ id, machine = null, start, ready, io }) {
  const home = machine ? await homeOn(io, machine) : io.home();
  if (!home) return { ok: false, error: "home", reason: null };
  return startHost({
    id,
    machine,
    root: ready.root,
    host: machine ? `${home}/${ready.host}` : ready.host,
    cwd: folderIn(start.folder, home),
    io,
  });
}

export async function launchChat({ id, machine = null, start = null, installer, io, show }) {
  const ready = await installer.ensure(machine, (status) => show({ install: status }), io.sleep);
  if (!ready?.ok) return null;
  if (start) {
    show({ starting: true });
    const outcome = await startChat({ id, machine, start, ready, io });
    if (!outcome.ok) {
      installer.forget(machine);
      show({ starting: false, failure: outcome });
      return null;
    }
    show({ starting: false, address: outcome.address });
  }
  return ready;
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
  if (chat.failure) return startText(chat.failure, chat.machine);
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
