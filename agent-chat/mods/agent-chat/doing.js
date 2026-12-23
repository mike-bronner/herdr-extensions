import { agentName, crewSummary } from "./panel.js";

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

const latest = (turns) => (Array.isArray(turns) ? turns : []).filter((one) => !one?.prompt?.queued).at(-1);
const asksNow = (turn) => (turn?.items ?? []).some((item) => item?.kind === "question" && item.status === "open");

export function stepOf(turns) {
  const turn = latest(turns);
  const items = turn?.items ?? [];
  const running = items.findLast((item) => made(item) && item.kind !== "question" && item.status === "running");
  const asking = items.findLast((item) => item?.kind === "question" && item.status === "open");
  const last = items.slice(turn?.stopped ?? 0).findLast(made);
  return cleanStep((running ?? asking ?? last)?.summary);
}

export const LEAD_ID = "main";

const ASKING = "asking a question";

export const waitingFor = (card) => (card.kind === "permission" ? "waiting for approval" : ASKING);

function waitOf(turn, status, card) {
  if (card) return waitingFor(card);
  if ((status === "working" || status === "blocked") && asksNow(turn)) return ASKING;
  return status === "blocked" ? "waiting for you" : null;
}

export function leadAgent(turns, stat, status, card) {
  const turn = latest(turns);
  if (!turn) return null;
  const waiting = waitOf(turn, status, card);
  const active = status === "working" || Boolean(waiting);
  const asked = Date.parse(turn.prompt?.timestamp ?? "");
  const woke = Number.isFinite(stat?.woke) ? stat.woke : null;
  const started = Number.isFinite(asked) ? Math.max(asked, woke ?? asked) : woke;
  const last = Number.isFinite(stat?.last) ? stat.last : null;
  return {
    agentId: LEAD_ID,
    status: active ? "running" : "done",
    type: "Claude",
    description: cleanStep(turn.prompt?.summary),
    depth: 1,
    started,
    last,
    tokens: Number.isFinite(stat?.tokens) ? stat.tokens : null,
    doing: active ? stepOf(turns) : "",
    waiting,
  };
}

export function crewHeading(crew, waiting = crew.filter((agent) => agent.waiting).length, listed = crew.filter((agent) => !agent.waiting)) {
  const summary = crewSummary(listed);
  return waiting ? summary.replace(/^Agents/, `Agents · ${waiting} waiting`) : summary;
}

const BUSY = new Set(["running", "requires_action"]);

export function liveLine({ state, mainTurn, ended, agents }) {
  if (ended || mainTurn !== false || !BUSY.has(state)) return "";
  const running = (Array.isArray(agents) ? agents : []).filter((agent) => agent?.status === "running");
  const own = running.filter((agent) => !agent.command);
  const pool = own.length ? own : running;
  const depthOf = (agent) => (Number.isFinite(agent.depth) ? agent.depth : 1);
  const top = Math.min(...pool.map(depthOf));
  const shown = pool.filter((agent) => depthOf(agent) === top);
  if (!shown.length) return "";
  const [first] = shown;
  const what = cleanStep(first.waiting || first.doing || first.description);
  const more = shown.length > 1 ? ` and ${shown.length - 1} more` : "";
  return `${agentName(first)}${more}${what ? `: ${what}` : ""}`;
}
