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

const made = (item) => RUNS.has(item?.kind) && typeof item.status === "string" && !item.background && (item.kind !== "message" || item.direction === "out");

export function stepOf(turns) {
  const turn = (Array.isArray(turns) ? turns : []).filter((one) => !one?.prompt?.queued).at(-1);
  const items = turn?.items ?? [];
  const running = items.findLast((item) => made(item) && item.kind !== "question" && item.status === "running");
  const asking = items.findLast((item) => item?.kind === "question" && item.status === "open");
  const last = items.slice(turn?.stopped ?? 0).findLast(made);
  return cleanStep((running ?? asking ?? last)?.summary);
}

export const LEAD_ID = "main";

export function leadAgent(turns, stat, status) {
  const turn = (Array.isArray(turns) ? turns : []).filter((one) => !one?.prompt?.queued).at(-1);
  if (!turn) return null;
  const working = status === "working" || status === "blocked";
  const asked = Date.parse(turn.prompt?.timestamp ?? "");
  const woke = Number.isFinite(stat?.woke) ? stat.woke : null;
  const started = Number.isFinite(asked) ? Math.max(asked, woke ?? asked) : woke;
  const last = Number.isFinite(stat?.last) ? stat.last : null;
  return {
    agentId: LEAD_ID,
    status: working ? "running" : "done",
    type: "Claude",
    description: cleanStep(turn.prompt?.summary),
    depth: 1,
    started,
    last,
    tokens: Number.isFinite(stat?.tokens) ? stat.tokens : null,
    doing: working ? stepOf(turns) : "",
  };
}
