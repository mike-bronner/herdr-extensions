import { savedRules, shownInput } from "./approval.js";
import { questionsOf } from "./card.js";
import { HOST_PROTOCOL, LOST_MS, PASS_LIMIT_MS } from "./source.js";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);
const asText = (value) => (typeof value === "string" ? value : "");
const TYPES = ["question", "permission"];
export const ANSWER_WAIT_MS = 30000;
export const CONFIRM_MS = LOST_MS + PASS_LIMIT_MS;
const CLOSES = { "already-answered": "lost", withdrawn: "withdrawn", "unknown-request": "unknown" };

const readable = (entry) => entry.stub !== true && entry.dropped !== true && !asList(entry.cut).some((path) => typeof path === "string" && (path === "input" || path.startsWith("input.")));

export function cardOf(entry) {
  if (!isObject(entry) || !asText(entry.request_id) || !TYPES.includes(entry.type)) return null;
  const card = {
    id: entry.request_id,
    request_id: entry.request_id,
    kind: entry.type,
    tool_name: asText(entry.tool_name),
    tool_use_id: asText(entry.tool_use_id) || null,
    agent_id: asText(entry.agent_id) || null,
    parent_tool_use_id: asText(entry.parent_tool_use_id) || null,
    stub: entry.stub === true,
  };
  if (entry.type !== "question") {
    const shown = card.stub || entry.dropped === true ? null : shownInput(card.tool_name, entry.input);
    return { ...card, unreadable: !shown, shown, ...(shown ? savedRules(entry.suggestions) : { always: false, rules: [], more: 0 }) };
  }
  const questions = readable(entry) && isObject(entry.input) ? questionsOf(entry.input.questions) : null;
  return { ...card, questions: questions ?? [], unreadable: !questions };
}

const commandBase = ({ id, from, at }) => ({ protocol: HOST_PROTOCOL, id, from, at, cmd: "answer" });

export const answerCommand = (card, answers, meta) => ({ ...commandBase(meta), request_id: card.request_id, answers });

export const cancelCommand = (card, meta) => ({ ...commandBase(meta), request_id: card.request_id, behavior: "deny" });

export function approvalCommand(card, choice, note, meta) {
  const base = { ...commandBase(meta), request_id: card.request_id };
  if (choice === "allow" || choice === "always") return { ...base, behavior: "allow", ...(choice === "always" ? { always: true } : {}) };
  const message = note.trim();
  return { ...base, behavior: "deny", ...(message ? { message } : {}), ...(choice === "stop" ? { interrupt: true } : {}) };
}

export function askerOf(card, agents) {
  if (!card.agent_id && !card.parent_tool_use_id) return null;
  const agent = asList(agents).find((item) => isObject(item) && card.agent_id && item.agentId === card.agent_id);
  return { type: asText(agent?.type).split(":").pop(), description: asText(agent?.description) };
}

export function createRequests() {
  const open = new Map();
  const mine = new Map();
  const late = new Map();
  const known = new Set();
  const shut = new Set();
  const guessed = new Set();
  const born = new Map();
  let fresh = true;
  let over = false;
  let last = null;
  let since = -Infinity;
  let run = null;

  const waiting = (id) => [...mine.values()].includes(id);

  function close(id, why) {
    if (!open.has(id)) return [];
    open.delete(id);
    born.delete(id);
    shut.add(id);
    for (const map of [mine, late]) for (const [cmd, request] of [...map]) if (request === id) map.delete(cmd);
    return [{ request_id: id, closed: why }];
  }

  function request(line) {
    const card = cardOf(line);
    if (!card) return;
    const was = open.get(card.id);
    if (was ? !was.stub : known.has(card.id) || shut.has(card.id) || (Number.isFinite(line.at) && line.at < since)) return;
    open.set(card.id, card);
    if (!was && Number.isFinite(line.at)) born.set(card.id, line.at);
  }

  function ack(line) {
    const id = mine.get(line.cmd_id);
    mine.delete(line.cmd_id);
    if (line.ok !== false || !open.has(id)) return [];
    if (CLOSES[line.error]) return close(id, CLOSES[line.error]);
    return [{ request_id: id, refused: asText(line.error) || "refused" }];
  }

  function line(entry) {
    if (!isObject(entry)) return [];
    if (Number.isInteger(entry.seq) && last?.seq === entry.seq && last.run === run) return last.events;
    const events = apply(entry);
    if (Number.isInteger(entry.seq)) last = { seq: entry.seq, run, events };
    return events;
  }

  function apply(entry) {
    if (entry.kind === "answered" || entry.kind === "cancelled") guessed.delete(entry.request_id);
    if (entry.kind === "request") request(entry);
    else if (entry.kind === "answered") {
      const id = entry.request_id;
      return close(id, mine.get(entry.by) === id || late.get(entry.by) === id ? "answered" : waiting(id) ? "lost" : "elsewhere");
    } else if (entry.kind === "cancelled") return close(entry.request_id, entry.reason === "host-ended" ? "host-ended" : "withdrawn");
    else if (entry.kind === "ack" && mine.has(entry.cmd_id)) return ack(entry);
    return [];
  }

  function state(next) {
    if (!fresh || !isObject(next)) return false;
    fresh = false;
    if (next.run !== run) mine.clear();
    run = next.run;
    since = Number.isFinite(next.beat_at) ? next.beat_at : -Infinity;
    for (const entry of asList(next.requests)) {
      const card = cardOf(entry);
      if (!card) continue;
      known.add(card.id);
      open.set(card.id, card);
    }
    for (const [cmd, id] of [...mine]) if (!open.has(id)) mine.delete(cmd);
    return true;
  }

  function sync(next) {
    if (fresh || over || !isObject(next) || next.run !== run) return [];
    const listed = new Map(asList(next.requests).map(cardOf).filter(Boolean).map((card) => [card.id, card]));
    const back = [...listed.keys()].filter((id) => guessed.delete(id) && shut.delete(id));
    for (const [id, card] of listed) if (!shut.has(id) && (!open.has(id) || (open.get(id).stub && !card.stub))) open.set(id, card);
    const asOf = Number.isFinite(next.beat_at) ? next.beat_at : -Infinity;
    const mineFor = (id) => waiting(id) || [...late.values()].includes(id);
    const closed = [...open.keys()].filter((id) => !listed.has(id) && !(born.get(id) >= asOf)).flatMap((id) => close(id, mineFor(id) ? "answered" : "unknown"));
    for (const event of closed) if (event.closed === "unknown") guessed.add(event.request_id);
    return [...back.map((id) => ({ request_id: id, reopened: true })), ...closed];
  }

  function end() {
    over = true;
    open.clear();
    born.clear();
    mine.clear();
    late.clear();
  }

  function reset() {
    last = null;
    open.clear();
    known.clear();
    guessed.clear();
    born.clear();
    over = false;
    fresh = true;
    since = -Infinity;
  }

  return {
    state,
    sync,
    line,
    end,
    reset,
    sent: (command) => mine.set(command.id, command.request_id),
    failed: (command) => mine.delete(command.id),
    stale: (command) => {
      if (mine.delete(command.id)) late.set(command.id, command.request_id);
    },
    pending: (command) => mine.has(command.id),
    waiting,
    isOpen: (id) => open.has(id),
    cards: () => [...open.values()],
  };
}
