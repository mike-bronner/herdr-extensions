import { createReader, SEEN_LIMIT, WINDOW_BYTES, WINDOW_ROWS } from "./transcript.js";

export const LIVE_LIMIT = 16384;
export const TASK_LIMIT = 50;
export const BANG_LIMIT = 20;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asText = (value) => (typeof value === "string" ? value : "");
const asList = (value) => (Array.isArray(value) ? value : []);
const STATES = ["running", "requires_action", "idle"];
const amount = (value) => (Number.isFinite(value) && value >= 0 ? value : null);
const windowOf = (usage, model) => (isObject(usage) && model ? (usage[model] ?? usage[model.replace(/\[[^\]]*\]$/, "")])?.contextWindow : undefined);

function bangOutcome(line) {
  const code = Number.isInteger(line.code) ? line.code : null;
  const failed = line.timed_out === true || Boolean(asText(line.signal)) || (code !== null && code !== 0);
  const took = amount(line.duration_ms);
  return { ...(failed || code === 0 ? { status: failed ? "error" : "done" } : {}), ...(code !== null ? { code } : {}), ...(took !== null ? { took } : {}) };
}

export function createStream({ liveLimit = LIVE_LIMIT, taskLimit = TASK_LIMIT, rows = WINDOW_ROWS, bytes = WINDOW_BYTES, remembered = SEEN_LIMIT } = {}) {
  const reader = createReader({ rows, bytes, remembered });
  const tasks = new Map();
  const bangs = new Map();
  const session = { id: null, model: null, mode: null, cwd: null, version: null, state: null, result: null };
  let live = null;
  let outputs = new Map();
  const shownOutputs = new WeakMap();

  function nesting(message) {
    const call = asText(message.parent_tool_use_id);
    if (!call) return {};
    const agentId = asText(message.agent_id) || [...tasks.values()].find((task) => task.toolUseId === call)?.id || "";
    return { isSidechain: true, agentId, parent_tool_use_id: call };
  }

  function base(message) {
    return {
      uuid: asText(message.uuid),
      timestamp: asText(message.timestamp) || null,
      ...(session.cwd ? { cwd: session.cwd } : {}),
      ...nesting(message),
    };
  }

  function userContent(content, nested) {
    if (!nested || !Array.isArray(content) || !content.every((block) => isObject(block) && block.type === "text")) return content;
    return content.map((block) => asText(block.text)).join("\n");
  }

  function withoutContext(message) {
    const content = asList(message.message.content);
    if (message.isReplay !== true || content.length < 2) return message.message.content;
    const shell = (block) => isObject(block) && block.type === "text" && asText(block.text).startsWith("<bash-input>");
    const rest = content.filter((block) => !shell(block));
    return rest.length ? rest : message.message.content;
  }

  function user(message) {
    const entry = base(message);
    const decision = asList(message.tool_result_meta).find((meta) => isObject(meta) && isObject(meta.permission_decision))?.permission_decision;
    reader.accept({
      ...entry,
      type: "user",
      message: { ...message.message, content: userContent(withoutContext(message), entry.isSidechain === true) },
      ...(isObject(message.tool_use_result) ? { toolUseResult: message.tool_use_result } : {}),
      ...(decision ? { permissionDecision: decision } : {}),
      ...(message.is_meta === true || message.isSynthetic === true ? { isMeta: true } : {}),
      ...(asText(message.sourceToolUseID) || asText(message.source_tool_use_id) ? { sourceToolUseID: asText(message.sourceToolUseID) || asText(message.source_tool_use_id) } : {}),
    });
  }

  function command(message, run) {
    const entry = base(message);
    const said = [`<command-name>/${asText(run.command)}</command-name>`, `<command-args>${asText(run.args)}</command-args>`].join("\n");
    const output = asList(message.message.content).filter((block) => isObject(block) && block.type === "text").map((block) => asText(block.text)).join("\n");
    if (reader.known(entry.uuid)) return;
    reader.accept({ ...entry, uuid: entry.uuid ? `${entry.uuid}:command` : "", type: "user", message: { role: "user", content: said } });
    reader.accept({ ...entry, type: "system", subtype: "local_command", content: `<local-command-stdout>${output}</local-command-stdout>` });
  }

  function assistant(message) {
    if (isObject(message.local_command_run) && asText(message.local_command_run.command)) return command(message, message.local_command_run);
    const entry = base(message);
    if (!entry.isSidechain && asList(message.message.content).some((block) => isObject(block) && block.type === "text")) live = null;
    reader.accept({ ...entry, type: "assistant", message: message.message, ...(message.error ? { isApiErrorMessage: true } : {}) });
  }

  function partial(message) {
    if (asText(message.parent_tool_use_id) || !isObject(message.event)) return;
    const { type, index, content_block: block, delta, usage } = message.event;
    if (type === "message_delta" && isObject(usage)) reader.accept({ type: "assistant", message: { role: "assistant", content: [], usage } });
    else if (type === "content_block_start" && isObject(block) && block.type === "text") live = { index, text: "", cut: false };
    else if (type === "content_block_delta" && live && live.index === index && isObject(delta) && delta.type === "text_delta") grow(asText(delta.text));
  }

  function grow(text) {
    const whole = live.text + text;
    live.cut ||= whole.length > liveLimit;
    live.text = whole.length > liveLimit ? whole.slice(whole.length - liveLimit) : whole;
  }

  function fromFile(file, read) {
    const message = isObject(file) && isObject(file.message) && !asText(file.message.parent_tool_use_id) ? file.message : null;
    const block = asList(message?.blocks).findLast((item) => isObject(item) && item.type === "text" && !(Number.isInteger(item.seq) && item.seq <= read));
    live = block ? { index: block.index, text: "", cut: Number(block.cut) > 0 } : null;
    if (block) grow(asText(block.text));
    const entries = asList(file?.outputs).filter((item) => isObject(item) && asText(item.tool_use_id) && typeof item.text === "string");
    outputs = new Map(entries.map((item) => [item.tool_use_id, { text: item.text, truncated: item.truncated === true || Number(item.cut) > 0 }]));
  }

  function withOutput(item) {
    const output = outputs.get(item.id);
    if (!output || item.kind !== "tool" || item.status !== "running" || item.result !== null) return item;
    const shown = shownOutputs.get(item);
    if (shown?.output === output) return shown.item;
    const copy = { ...item, result: output.truncated ? `…\n${output.text}` : output.text, streaming: true };
    shownOutputs.set(item, { output, item: copy });
    return copy;
  }

  function metaOf(task, finished) {
    return { agentType: task.agentType, description: task.description, toolUseId: task.toolUseId, spawnDepth: task.depth, finished };
  }

  function started(message) {
    const id = asText(message.task_id);
    if (!id) return;
    const task = {
      id,
      type: asText(message.task_type),
      toolUseId: asText(message.tool_use_id),
      description: asText(message.description),
      agentType: asText(message.subagent_type),
      background: message.is_backgrounded === true,
      depth: Number.isInteger(message.spawn_depth) ? message.spawn_depth : 1,
      status: "running",
      doing: "",
      lastTool: "",
      usage: null,
      summary: "",
    };
    tasks.set(id, task);
    prune();
    if (task.type === "local_agent") reader.meta(id, metaOf(task, false));
  }

  function prune() {
    while (tasks.size > taskLimit) {
      const done = [...tasks.values()].find((task) => task.status !== "running") ?? tasks.values().next().value;
      tasks.delete(done.id);
      if (done.status === "running" && done.type === "local_agent") reader.drop(done.id);
    }
  }

  function progress(message) {
    const task = tasks.get(asText(message.task_id));
    if (!task) return;
    task.doing = asText(message.description);
    task.lastTool = asText(message.last_tool_name);
    if (isObject(message.usage)) task.usage = { ...message.usage };
  }

  function updated(message) {
    const task = tasks.get(asText(message.task_id));
    const status = isObject(message.patch) ? asText(message.patch.status) : "";
    if (task && status) task.status = status;
  }

  function notified(message) {
    const task = tasks.get(asText(message.task_id));
    if (!task) return;
    task.status = asText(message.status) || task.status;
    task.summary = asText(message.summary);
    if (isObject(message.usage)) task.usage = { ...message.usage };
    if (task.type !== "local_agent") return;
    if (task.summary.trim()) {
      const usage = Number.isFinite(task.usage?.total_tokens) ? { usage: { input_tokens: task.usage.total_tokens } } : {};
      const entry = base({ uuid: message.uuid, parent_tool_use_id: task.toolUseId, agent_id: task.id });
      reader.accept({ ...entry, type: "assistant", message: { role: "assistant", content: [{ type: "text", text: task.summary }], ...usage } });
    }
    reader.meta(task.id, metaOf(task, true));
  }

  function init(message) {
    session.id = asText(message.session_id) || session.id;
    session.model = asText(message.model) || session.model;
    session.mode = asText(message.permissionMode) || session.mode;
    session.cwd = asText(message.cwd) || session.cwd;
    session.version = asText(message.claude_code_version) || session.version;
  }

  function system(message) {
    const subtype = asText(message.subtype);
    if (subtype === "init") init(message);
    else if (subtype === "session_state_changed" && STATES.includes(message.state)) session.state = message.state;
    else if (subtype === "status" && asText(message.permissionMode)) session.mode = message.permissionMode;
    else if (subtype === "task_started") started(message);
    else if (subtype === "task_progress") progress(message);
    else if (subtype === "task_updated") updated(message);
    else if (subtype === "task_notification") notified(message);
  }

  function result(message) {
    live = null;
    outputs = new Map();
    session.result = {
      subtype: asText(message.subtype),
      error: message.is_error === true,
      reason: asText(message.terminal_reason),
      denials: asList(message.permission_denials).filter(isObject).map((denial) => ({ tool: asText(denial.tool_name), id: asText(denial.tool_use_id) })),
      cost: amount(message.total_cost_usd),
      window: amount(windowOf(message.modelUsage, session.model)),
    };
    reader.accept({ type: "system", subtype: "turn_duration", uuid: asText(message.uuid), timestamp: null });
  }

  function bang(line) {
    const qid = asText(line?.qid);
    if (!qid) return;
    if (line.kind === "bang") {
      bangs.set(qid, asText(line.command));
      while (bangs.size > BANG_LIMIT) bangs.delete(bangs.keys().next().value);
      return;
    }
    if (line.kind !== "bang_result") return;
    const command = bangs.get(qid);
    bangs.delete(qid);
    if (!command) return;
    const content = `<bash-input>${command}</bash-input><bash-stdout>${asText(line.stdout)}</bash-stdout><bash-stderr>${asText(line.stderr)}</bash-stderr>`;
    reader.accept({ uuid: `bang-${qid}`, timestamp: null, ...(session.cwd ? { cwd: session.cwd } : {}), type: "user", message: { role: "user", content } }, bangOutcome(line));
  }

  function take(message) {
    if (!isObject(message)) return;
    if (message.type === "user" && isObject(message.message)) user(message);
    else if (message.type === "assistant" && isObject(message.message)) assistant(message);
    else if (message.type === "stream_event") partial(message);
    else if (message.type === "system") system(message);
    else if (message.type === "result") result(message);
  }

  function turns() {
    const list = outputs.size ? reader.turns().map((turn) => ({ ...turn, items: turn.items.map(withOutput) })) : reader.turns();
    if (!live) return list;
    const at = list.findLastIndex((turn) => !turn.prompt?.queued);
    const turn = at === -1 ? { id: "start", prompt: null, items: [] } : list[at];
    const shown = { ...turn, live: { text: live.text, cut: live.cut } };
    if (at === -1) list.unshift(shown);
    else list[at] = shown;
    return list;
  }

  return {
    take,
    bang,
    live: fromFile,
    history: (chunk, source) => reader.push(chunk, source),
    turns,
    agents: () => reader.agents(),
    lead: () => reader.lead(),
    session: () => ({ ...session }),
    tasks: () => [...tasks.values()].map((task) => ({ ...task })),
  };
}
