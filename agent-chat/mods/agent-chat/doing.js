export const ACTIVITY_KEY = "agent-chat.activity";
export const STEP_LENGTH = 80;

const RUNS = new Set(["tool", "agent", "message", "question"]);
const CONTROL = /\p{Cc}/gu;
const INVISIBLE = /(?![\u200c\u200d])[\p{Cf}\p{Cs}]/gu;
const JOINERS_ONLY = /^[\u200c\u200d\s]*$/u;

export function cleanStep(text) {
  const flat = (typeof text === "string" ? text : "").replace(INVISIBLE, "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (JOINERS_ONLY.test(flat)) return "";
  const chars = Array.from(flat);
  return chars.length > STEP_LENGTH ? `${chars.slice(0, STEP_LENGTH - 1).join("").trimEnd()}…` : flat;
}

const made = (item) => RUNS.has(item?.kind) && typeof item.status === "string" && (item.kind !== "message" || item.direction === "out");

export function stepOf(turns) {
  const turn = (Array.isArray(turns) ? turns : []).filter((one) => !one?.prompt?.queued).at(-1);
  const items = turn?.items ?? [];
  const running = items.findLast((item) => made(item) && item.kind !== "question" && item.status === "running");
  const asking = items.findLast((item) => item?.kind === "question" && item.status === "open");
  const last = items.slice(turn?.stopped ?? 0).findLast(made);
  return cleanStep((running ?? asking ?? last)?.summary);
}

export function withStep(record, terminal, text) {
  const base = record && typeof record === "object" && !Array.isArray(record) ? record : {};
  const had = Object.hasOwn(base, terminal);
  if (text ? had && base[terminal] === text : !had) return null;
  const { [terminal]: _gone, ...rest } = base;
  return text ? { ...rest, [terminal]: text } : rest;
}

export const LEAD_ID = "main";

export function leadAgent(turns, stat, status) {
  const turn = (Array.isArray(turns) ? turns : []).filter((one) => !one?.prompt?.queued).at(-1);
  if (!turn) return null;
  const working = status === "working" || status === "blocked";
  const started = Date.parse(turn.prompt?.timestamp ?? "");
  const last = Number.isFinite(stat?.last) ? stat.last : null;
  return {
    agentId: LEAD_ID,
    status: working ? "running" : "done",
    type: "Claude",
    description: cleanStep(turn.prompt?.summary),
    depth: 1,
    started: Number.isFinite(started) ? started : null,
    last,
    tokens: Number.isFinite(stat?.tokens) ? stat.tokens : null,
    doing: working ? stepOf(turns) : "",
  };
}
