import { cleanStep, crewHeading, leadAgent, waitingFor } from "./doing.js";
import { activity, crewLine } from "./panel.js";
import { plain } from "./session.js";
import { TASK_LIMIT } from "./stream.js";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);
const asText = (value) => (typeof value === "string" ? value : "");
const finite = (value) => (Number.isFinite(value) ? value : null);
const ENDED = new Set(["completed", "failed", "killed"]);
const TASK_NAMES = new Map([["local_bash", "Bash"]]);

const typeOf = (subagentType, taskType) => plain(subagentType) || TASK_NAMES.get(asText(taskType)) || plain(taskType);
const tokensOf = (usage) => finite(usage?.total_tokens);
const depthOf = (entry) => (Number.isInteger(entry.spawn_depth) && entry.spawn_depth > 0 ? entry.spawn_depth : 1);
const MODEL_TOKENS = ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"];
const costOf = (tokens, rate) => (Number.isFinite(tokens) && Number.isFinite(rate) ? tokens * rate : null);

function spendOf(usage) {
  if (!isObject(usage) || !Number.isFinite(usage.costUSD) || usage.costUSD < 0) return null;
  const tokens = MODEL_TOKENS.reduce((sum, key) => sum + (Number.isFinite(usage[key]) && usage[key] > 0 ? usage[key] : 0), 0);
  return tokens > 0 ? { cost: usage.costUSD, tokens, canonical: asText(usage.canonicalModel) } : null;
}

function modelOf(msg) {
  const model = asText(msg.message?.model);
  return model && !model.startsWith("<") ? model : "";
}

function rowOf(entry, started, depth) {
  return {
    agentId: asText(entry.task_id),
    toolUseId: asText(entry.tool_use_id),
    status: "running",
    type: typeOf(entry.subagent_type, entry.task_type),
    description: cleanStep(entry.description),
    depth,
    started,
    last: null,
    tokens: tokensOf(entry.usage),
    model: null,
    doing: cleanStep(entry.step),
    command: asText(entry.task_type) === "local_bash",
  };
}

export function createTasks(limit = TASK_LIMIT) {
  const tasks = new Map();
  const lead = { woke: null, last: null };
  const spend = new Map();
  let usage = null;
  let leadModel = "";
  let fresh = true;
  let since = -Infinity;

  function put(row) {
    tasks.delete(row.agentId);
    tasks.set(row.agentId, row);
    while (tasks.size > limit) {
      const gone = [...tasks.values()].find((task) => task.status !== "running") ?? tasks.values().next().value;
      tasks.delete(gone.agentId);
    }
  }

  function finish(task, status, at) {
    task.status = status === "completed" ? "done" : "error";
    task.last ??= at;
  }

  function counted(next) {
    if (!isObject(next)) return false;
    const was = JSON.stringify(usage);
    usage = isObject(next.spend) && next.spend.session === next.session_id ? next.spend : null;
    return JSON.stringify(usage) !== was;
  }

  function state(next) {
    if (!fresh || !isObject(next)) return false;
    fresh = false;
    since = Number.isFinite(next.beat_at) ? next.beat_at : -Infinity;
    tasks.clear();
    for (const entry of asList(next.tasks)) if (isObject(entry) && asText(entry.task_id)) put(rowOf(entry, finite(entry.started_at), depthOf(entry)));
    return true;
  }

  function task(msg, at) {
    if (!Number.isFinite(at) || at < since) return false;
    const id = asText(msg.task_id);
    const known = tasks.get(id);
    if (msg.subtype === "task_started" && id) put(rowOf(msg, at, depthOf(msg)));
    else if (!known) return false;
    else if (msg.subtype === "task_progress") Object.assign(known, { doing: cleanStep(msg.description), tokens: tokensOf(msg.usage) ?? known.tokens });
    else if (msg.subtype === "task_updated" && ENDED.has(msg.patch?.status)) finish(known, msg.patch.status, finite(msg.patch.end_time) ?? at);
    else if (msg.subtype === "task_notification") {
      finish(known, asText(msg.status), at);
      known.tokens = tokensOf(msg.usage) ?? known.tokens;
    } else return false;
    return true;
  }

  function priced(msg) {
    for (const [model, usage] of Object.entries(isObject(msg.modelUsage) ? msg.modelUsage : {})) {
      const found = spendOf(usage);
      if (found) spend.set(model, found);
    }
  }

  function rate(model) {
    const own = spend.get(model) ?? [...spend.values()].find((entry) => model && entry.canonical === model);
    const pool = own ? [own] : [...spend.values()];
    const tokens = pool.reduce((sum, entry) => sum + entry.tokens, 0);
    return tokens > 0 ? pool.reduce((sum, entry) => sum + entry.cost, 0) / tokens : null;
  }

  const modelsOf = (read) => Object.entries(isObject(read?.models) ? read.models : {}).filter(([, tokens]) => Number.isFinite(tokens) && tokens > 0);

  function spentOf(read) {
    const models = modelsOf(read);
    const costs = models.map(([model, tokens]) => costOf(tokens, rate(model)));
    return costs.length && costs.every(Number.isFinite) ? costs.reduce((sum, cost) => sum + cost, 0) : null;
  }

  function stats() {
    const reads = [usage?.main, ...Object.values(isObject(usage?.agents) ? usage.agents : {})];
    const models = {};
    for (const [model, tokens] of reads.flatMap(modelsOf)) models[model] = (models[model] ?? 0) + tokens;
    return { models: Object.entries(models).map(([model, tokens]) => ({ model, tokens })).sort((a, b) => b.tokens - a.tokens), cost: spentOf({ models }) };
  }

  function readOf(row) {
    const agents = isObject(usage?.agents) ? usage.agents : {};
    if (Object.hasOwn(agents, row.agentId)) return agents[row.agentId];
    return row.toolUseId ? Object.values(agents).find((read) => isObject(read) && read.tool_use_id === row.toolUseId) : null;
  }

  function ran(msg) {
    const model = modelOf(msg);
    const parent = asText(msg.parent_tool_use_id);
    const row = parent ? [...tasks.values()].find((task) => task.toolUseId === parent) : null;
    if (!model || (parent && !row)) return false;
    if (row) row.model = model;
    else leadModel = model;
    return true;
  }

  function line(entry) {
    if (!isObject(entry) || entry.kind !== "sdk" || !isObject(entry.msg)) return false;
    const { msg } = entry;
    const at = finite(entry.at);
    if (msg.type === "result") {
      lead.last = at;
      priced(msg);
    } else if (msg.type === "assistant") return ran(msg);
    else if (msg.type === "system" && msg.subtype === "init") lead.woke = at;
    else if (msg.type === "system" && asText(msg.subtype).startsWith("task_")) return task(msg, at);
    else return false;
    return true;
  }

  function end() {
    for (const [id, row] of tasks) if (row.status === "running") tasks.delete(id);
  }

  return {
    state,
    counted,
    line,
    end,
    reset: () => {
      fresh = true;
    },
    lead: () => ({ ...lead, rate: rate(leadModel), spent: spentOf(usage?.main) }),
    stats,
    agents: () => [...tasks.values()].map((row) => ({ ...row, cost: costOf(row.tokens, rate(row.model)), spent: spentOf(readOf(row)) })),
  };
}

const ownCard = (card) => !card.agent_id && !card.parent_tool_use_id;

function askers(tasks, cards) {
  const running = tasks.filter((task) => task.status === "running");
  const asked = new Map();
  for (const card of cards.filter((item) => !ownCard(item))) {
    const row = running.find((task) => card.agent_id && task.agentId === card.agent_id) ?? running.find((task) => card.parent_tool_use_id && task.toolUseId === card.parent_tool_use_id);
    if (row && !asked.has(row.agentId)) asked.set(row.agentId, card);
  }
  return asked;
}

function marked(tasks, cards) {
  const list = asList(tasks).filter(isObject);
  const asked = askers(list, cards);
  return list.map((task) => (asked.has(task.agentId) ? { ...task, waiting: waitingFor(asked.get(task.agentId)), asked: true } : task));
}

export const sessionAgents = ({ tasks, cards }) => marked(tasks, asList(cards).filter(isObject));

export const agentLine = (agent, now) => (agent.waiting ? { ...crewLine(agent, now), status: "waiting", note: agent.waiting } : crewLine(agent, now));

export function sessionCrew({ turns, stat, state, cards, tasks, now }) {
  const open = asList(cards).filter(isObject);
  const own = open.find(ownCard) ?? null;
  const active = state === "running" || state === "requires_action";
  const status = !active ? "idle" : own || (state === "requires_action" && !open.length) ? "blocked" : "working";
  const shown = asList(turns).some((turn) => !turn?.prompt?.queued) ? turns : [{ id: "start", prompt: null, items: [] }];
  const lead = leadAgent(shown, stat, status, own);
  const waiting = own ? waitingFor(own) : status === "blocked" ? lead.waiting : null;
  const rows = marked(tasks, open);
  return [...activity([{ ...lead, waiting, asked: Boolean(own), cost: costOf(lead.tokens, stat?.rate), spent: Number.isFinite(stat?.spent) ? stat.spent : null }], now), ...activity(rows, now)];
}

export const sessionHeading = (crew, cards) => crewHeading(crew, asList(cards).length, crew.filter((agent) => !agent.asked));
