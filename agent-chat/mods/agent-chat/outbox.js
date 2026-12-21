import { usable, withPaths } from "./attach.js";
import { utf8Length } from "./panel.js";
import { BACKOFF_MS, HOST_PROTOCOL } from "./source.js";
import { oneLine } from "./transcript.js";

export const MESSAGE_BYTES = 65536;
export const PENDING_ITEMS = 20;
export const PENDING_BYTES = 98304;
export const BANG_BYTES = 16384;
export const ARGUMENT_BYTES = 98304;
export const SEND_TIMEOUT_MS = 30000;
export const SEND_ERRORS = { 2: "bad-command", 3: "no-host", 4: "ended" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LIVE = ["sending", "queued", "sent", "running", "waiting"];
const ACKED = ["sent", "queued", "running", "waiting"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);

export const escapedLength = (text) => utf8Length(JSON.stringify(String(text))) - 2;

const shellWord = (path) => `'${path.replaceAll("'", "'\\''")}'`;
const bangLine = (text, paths) => (paths.length ? [text.trimEnd(), ...paths.map(shellWord)].filter(Boolean).join(" ") : text);

export const inboxName = (at, id) => `${String(at).padStart(13, "0")}-${id}.json`;

export function commandOf(text, paths, { id, from, at }) {
  const value = String(text ?? "");
  const files = asList(paths).filter(usable);
  const base = { protocol: HOST_PROTOCOL, id, from, at };
  if (value.startsWith("!")) return { ...base, cmd: "bang", command: bangLine(value.slice(1), files) };
  return { ...base, cmd: "user", text: value, paths: files, now: false };
}

export const sendNowCommand = (qid, { id, from, at }) => ({ protocol: HOST_PROTOCOL, id, from, at, cmd: "send_now", qid });

export const unqueueCommand = (qid, { id, from, at }) => ({ protocol: HOST_PROTOCOL, id, from, at, cmd: "unqueue", qid });

const unitBytes = (code) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);

export function pieces(text, max = ARGUMENT_BYTES) {
  if (utf8Length(text) <= max) return [text];
  const out = [];
  let piece = "";
  let size = 0;
  for (const char of text) {
    const bytes = unitBytes(char.codePointAt(0));
    if (size + bytes > max && piece) {
      out.push(piece);
      piece = "";
      size = 0;
    }
    piece += char;
    size += bytes;
  }
  if (piece) out.push(piece);
  return out;
}

export const sendCall = (host, session, command) => [host, "send", "--id", session, ...pieces(JSON.stringify(command))];

function sendReply(result, id) {
  try {
    const reply = JSON.parse(result.stdout);
    return isObject(reply) && reply.ok === true && reply.id === id;
  } catch {
    return false;
  }
}

export async function deliver({ command, session, machine = null, root, host, io, still = () => true }) {
  if (!machine) {
    try {
      await io.write(`${root}/hosts/${session}/in/${inboxName(command.at, command.id)}`, JSON.stringify(command));
      return null;
    } catch {
      return "write-failed";
    }
  }
  for (let misses = 0; still(); misses += 1) {
    let result;
    try {
      result = await io.exec("node", sendCall(host, session, command), { on: machine, timeout: SEND_TIMEOUT_MS });
    } catch {
      await io.sleep(BACKOFF_MS[Math.min(misses, BACKOFF_MS.length - 1)]);
      continue;
    }
    if (result?.code === 0 && sendReply(result, command.id)) return null;
    return SEND_ERRORS[result?.code] ?? "send-failed";
  }
  return "closed";
}

export function createOutbox({ items = PENDING_ITEMS, bytes = PENDING_BYTES } = {}) {
  const entries = new Map();
  const leaving = new Set();
  const cancels = new Set();
  let paused = false;
  let fresh = true;

  const textOf = (entry) => (entry.kind === "bang" ? entry.command : entry.text);
  const weight = (list) => list.reduce((sum, entry) => sum + escapedLength(textOf(entry)), 0);
  const live = () => [...entries.values()].filter((entry) => LIVE.includes(entry.state));

  function set(entry, patch) {
    Object.assign(entry, patch, { item: null });
  }

  function trim() {
    for (const entry of [...entries.values()]) {
      if (entries.size <= items && weight([...entries.values()]) <= bytes) return;
      if (!LIVE.includes(entry.state)) entries.delete(entry.qid);
    }
  }

  function check(command) {
    if (command.cmd === "bang") {
      if (!command.command.trim()) return "empty";
      if (utf8Length(command.command) > BANG_BYTES) return "too-long";
    } else {
      if (!command.text.trim() && !command.paths.length) return "empty";
      if (escapedLength(command.text) > MESSAGE_BYTES) return "too-long";
    }
    const held = live();
    const text = command.cmd === "bang" ? command.command : command.text;
    return held.length + 1 > items || weight(held) + escapedLength(text) > bytes ? "queue-full" : null;
  }

  function add(command) {
    const kind = command.cmd === "bang" ? "bang" : "user";
    entries.set(command.id, { qid: command.id, kind, text: command.text ?? "", paths: command.paths ?? [], command: command.command ?? "", state: "sending", why: null, missing: null, item: null });
    trim();
  }

  function rush(command) {
    const entry = entries.get(command.qid);
    if (entry?.state !== "queued" || entry.rushing || entry.cancelling) return false;
    set(entry, { rushing: command.id, rushWhy: null });
    return true;
  }

  function cancel(command) {
    const entry = entries.get(command.qid);
    if (entry?.state !== "queued" || entry.rushing || entry.cancelling) return false;
    set(entry, { cancelling: command.id });
    cancels.add(command.id);
    return true;
  }

  function cancelFailed(id) {
    cancels.delete(id);
    const entry = [...entries.values()].find((found) => found.cancelling === id);
    if (entry) set(entry, { cancelling: null });
  }

  function rushFailed(id, why) {
    const entry = [...entries.values()].find((found) => found.rushing === id);
    if (entry) set(entry, { rushing: null, rushWhy: why });
  }

  function fail(qid, why) {
    const entry = entries.get(qid);
    if (entry?.state === "sending") set(entry, { state: "refused", why });
  }

  function end(why) {
    for (const entry of entries.values()) if (entry.state === "sending") set(entry, { state: "refused", why });
  }

  function stranded() {
    return [...entries.values()].filter((entry) => entry.state === "refused" && entry.why === "ended").map((entry) => ({ qid: entry.qid, text: entry.kind === "bang" ? `!${entry.command}` : entry.text, paths: entry.kind === "bang" ? [] : entry.paths }));
  }

  function dropLeaving() {
    for (const qid of leaving) entries.delete(qid);
    leaving.clear();
  }

  function queue(list) {
    const ids = new Set();
    for (const item of asList(list)) {
      if (!isObject(item) || !UUID.test(item.qid ?? "") || typeof item.text !== "string") continue;
      ids.add(item.qid);
      leaving.delete(item.qid);
      const patch = { kind: "user", text: item.text, paths: asList(item.paths).filter(usable), state: "queued", why: null, missing: null };
      const entry = entries.get(item.qid);
      if (entry) set(entry, patch);
      else entries.set(item.qid, { qid: item.qid, command: "", ...patch, item: null });
    }
    for (const entry of entries.values()) if (entry.state === "queued" && !entry.cancelling && !ids.has(entry.qid)) leaving.add(entry.qid);
  }

  function ack(line) {
    if (line.cmd === "send_now") {
      if (line.ok === false && line.error !== "already-sent") rushFailed(line.cmd_id, typeof line.error === "string" ? line.error : "refused");
      return;
    }
    if (line.cmd === "unqueue") {
      if (!cancels.delete(line.cmd_id)) return;
      const entry = [...entries.values()].find((found) => found.cancelling === line.cmd_id);
      const state = isObject(line.result) ? line.result.state : null;
      if (line.ok === true && ["removed", "withdrawn"].includes(state)) {
        if (entry) set(entry, { state: "cancelled", cancelling: null, why: null });
        return;
      }
      if (entry) set(entry, { cancelling: null });
      return { notCancelled: typeof line.error === "string" ? line.error : "refused" };
    }
    const entry = entries.get(line.cmd_id);
    if (!entry || !["sending", "refused"].includes(entry.state)) return;
    if (line.ok === false) return set(entry, { state: "refused", why: typeof line.error === "string" ? line.error : "refused", missing: asList(line.paths).filter((path) => typeof path === "string") });
    const state = isObject(line.result) ? line.result.state : null;
    if (line.ok === true && ACKED.includes(state)) set(entry, { state, why: null, missing: null });
  }

  function bang(line) {
    const entry = entries.get(line.qid);
    if (entry) set(entry, { state: "running", why: null });
    else if (UUID.test(line.qid ?? "") && typeof line.command === "string") entries.set(line.qid, { qid: line.qid, kind: "bang", text: "", paths: [], command: line.command, state: "running", why: null, missing: null, item: null });
  }

  function each(qids, then) {
    for (const qid of asList(qids)) {
      const entry = entries.get(qid);
      if (entry) then(entry);
    }
  }

  function line(entry) {
    if (!isObject(entry)) return;
    if (entry.kind === "sent") {
      each(entry.qids, (found) => {
        leaving.delete(found.qid);
        set(found, { state: "sent", why: null, missing: null, now: entry.now === true, rushing: null, rushWhy: null });
      });
    }
    dropLeaving();
    const outcome = entry.kind === "ack" ? ack(entry) : null;
    if (entry.kind === "queue") {
      paused = entry.paused === true;
      queue(entry.items);
    } else if (entry.kind === "taken") each(entry.qids, (found) => entries.delete(found.qid));
    else if (entry.kind === "withdrawn") each(entry.qids, (found) => set(found, { state: entry.requeued === true ? "queued" : "withdrawn", why: null, now: false }));
    else if (entry.kind === "bang") bang(entry);
    else if (entry.kind === "bang_result") entries.delete(entry.qid);
    trim();
    return outcome;
  }

  function state(next) {
    if (!fresh || !isObject(next)) return false;
    fresh = false;
    paused = next.queue?.paused === true;
    queue(next.queue?.items);
    dropLeaving();
    for (const running of asList(next.bangs)) if (isObject(running)) bang({ qid: running.qid, command: running.command });
    trim();
    return true;
  }

  function reset() {
    fresh = true;
    leaving.clear();
    cancels.clear();
    for (const entry of [...entries.values()]) if (LIVE.includes(entry.state) && entry.state !== "sending") entries.delete(entry.qid);
  }

  function itemOf(entry) {
    const detail = entry.kind === "bang" ? `! ${entry.command}` : withPaths(entry.text, entry.paths);
    return { id: `pending-${entry.qid}`, kind: "prompt", display: "expanded", summary: oneLine(detail), detail, ...(entry.kind === "bang" && entry.command ? { command: entry.command } : {}), pending: { qid: entry.qid, state: entry.state, why: entry.why, missing: entry.missing, paused: entry.state === "queued" && paused, now: entry.now === true, rushing: Boolean(entry.rushing), rushWhy: entry.rushWhy ?? null, cancelling: Boolean(entry.cancelling) } };
  }

  function turns() {
    return [...entries.values()].map((entry) => {
      entry.item ??= itemOf(entry);
      return { id: entry.item.id, prompt: entry.item, items: [entry.item] };
    });
  }

  return {
    check,
    add,
    rush,
    rushFailed,
    cancel,
    cancelFailed,
    fail,
    end,
    line,
    state,
    reset,
    stranded,
    turns,
    busy: () => live().length > 0,
  };
}
