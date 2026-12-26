import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createReader, SEEN_LIMIT, WINDOW_BYTES, WINDOW_ROWS } from "../mods/agent-chat/transcript.js";
import { BANG_LIMIT, createStream, LIVE_LIMIT, TASK_LIMIT } from "../mods/agent-chat/stream.js";

const DIR = new URL("./fixtures/stream/", import.meta.url);
const text = (name) => readFileSync(new URL(name, DIR), "utf8");
const wire = (name) => text(`${name}.wire.jsonl`).trim().split("\n").map((line) => JSON.parse(line)).filter((line) => line.dir === "out").map((line) => line.msg);
const AGENT = /^(\w+)\.agent-([A-Za-z0-9_-]+)\.(jsonl|meta\.json)$/;

function transcript(name, chunk = text(`${name}.transcript.jsonl`)) {
  const reader = createReader();
  reader.push(chunk, "session.jsonl");
  for (const file of readdirSync(DIR).sort()) {
    const [, owner, agentId, kind] = AGENT.exec(file) ?? [];
    if (owner !== name) continue;
    if (kind === "jsonl") reader.push(text(file), `agent-${agentId}.jsonl`);
    else reader.meta(agentId, JSON.parse(text(file)));
  }
  return reader;
}

function streamed(...names) {
  const stream = createStream();
  for (const name of names) for (const message of wire(name)) stream.take(message);
  return stream;
}

const rows = (turns) => turns.flatMap((turn) => turn.items);
const bare = (value, drop = []) => JSON.parse(JSON.stringify(value, (key, field) => (drop.includes(key) ? undefined : field)));
const textDeltas = (messages) => messages.filter((message) => message.type === "stream_event" && message.parent_tool_use_id === null && message.event?.delta?.type === "text_delta");
const lastTurn = (stream) => stream.turns().at(-1);
const queueIds = (name) => text(`${name}.transcript.jsonl`).trim().split("\n").flatMap((line, at) => (JSON.parse(line).operation === "enqueue" ? [`queued-${at + 1}`] : []));

function turnEnds(mine, theirs) {
  assert.ok(mine.length > 0 && mine.every((turn) => turn.stopped === turn.items.length));
  assert.ok(theirs.every((turn) => !("stopped" in turn)));
}

function queueLinks(name, mine, theirs) {
  const linked = theirs.filter((item) => "was" in item).map((item) => item.was);
  assert.ok(linked.length > 0);
  assert.deepEqual(linked.filter((id) => !queueIds(name).includes(id)), []);
  assert.ok(!mine.some((item) => "was" in item));
}

const ENDS = "only the stream marks turn ends, because the SDK transcript has no turn-end line";
const LINKS = "only the transcript links prompts to queue lines, because the host holds the queue and the stream has none";

for (const name of ["ask", "bang", "bash", "denyinterrupt", "interrupt", "tool"]) {
  test(`${name}: the stream gives the same turns, rows and crew as the transcript; ${ENDS}, and ${LINKS}`, () => {
    const stream = streamed(name);
    const reader = transcript(name);
    assert.ok(rows(reader.turns()).length > 1);
    turnEnds(stream.turns(), reader.turns());
    queueLinks(name, rows(stream.turns()), rows(reader.turns()));
    assert.deepEqual(bare(stream.turns(), ["was", "stopped"]), bare(reader.turns(), ["was", "stopped"]));
    assert.deepEqual(stream.agents(), reader.agents());
    assert.deepEqual([stream.lead().last, stream.lead().tokens], [reader.lead().last, reader.lead().tokens]);
  });
}

test(`plain, interrupt and denyinterrupt: every finished turn is stopped at its last row in the stream; ${ENDS}`, () => {
  for (const [name, wires] of [["plain", ["plain", "resume"]], ["interrupt", ["interrupt"]], ["denyinterrupt", ["denyinterrupt"]]]) {
    const mine = streamed(...wires).turns();
    const theirs = transcript(name).turns();
    assert.deepEqual(mine.map((turn) => [turn.id, turn.stopped]), theirs.map((turn) => [turn.id, turn.items.length]), name);
    assert.deepEqual(theirs.map((turn) => turn.stopped), theirs.map(() => undefined), name);
  }
});

test(`plain then resume: two processes of one session give the same rows as its transcript; ${ENDS}, and ${LINKS}`, () => {
  const stream = streamed("plain", "resume");
  const reader = transcript("plain");
  assert.equal(reader.turns().length, 2);
  turnEnds(stream.turns(), reader.turns());
  queueLinks("plain", rows(stream.turns()), rows(reader.turns()));
  assert.deepEqual(bare(stream.turns(), ["was", "stopped"]), bare(reader.turns(), ["was", "stopped"]));
  assert.deepEqual([stream.lead().last, stream.lead().tokens], [reader.lead().last, reader.lead().tokens]);
});

test(`resume: history from the transcript plus the new turn from the stream gives the whole session once; ${ENDS}`, () => {
  const replayed = wire("resume").find((message) => message.type === "user" && message.isReplay === true);
  const lines = text("plain.transcript.jsonl").trim().split("\n");
  const before = lines.filter((line) => Date.parse(JSON.parse(line).timestamp) < Date.parse(replayed.timestamp));
  assert.ok(before.length > 0 && before.length < lines.length);
  const stream = createStream();
  stream.history(`${before.join("\n")}\n`, "session.jsonl");
  for (const message of wire("resume")) stream.take(message);
  const reader = transcript("plain");
  turnEnds(stream.turns(), reader.turns());
  assert.deepEqual(bare(stream.turns(), ["stopped"]), bare(reader.turns(), ["stopped"]));
});

test(`resume: history that overlaps the stream adds no second copy of a row; ${ENDS}`, () => {
  const stream = createStream();
  stream.history(text("plain.transcript.jsonl"), "session.jsonl");
  for (const message of wire("resume")) stream.take(message);
  const ids = rows(stream.turns()).map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  const reader = transcript("plain");
  turnEnds(stream.turns(), reader.turns());
  assert.deepEqual(bare(stream.turns(), ["stopped"]), bare(reader.turns(), ["stopped"]));
});

test(`subagent: rows and crew match the transcript, and the sub-agent's report comes from task_notification; ${ENDS}, and ${LINKS}`, () => {
  const stream = streamed("subagent");
  const reader = transcript("subagent");
  const notice = wire("subagent").find((message) => message.subtype === "task_notification");
  const call = (turns) => rows(turns).find((item) => item.kind === "agent");
  const mine = call(stream.turns());
  const theirs = call(reader.turns());
  const report = mine.transcript.at(-1);
  const recorded = theirs.transcript.at(-1);
  assert.deepEqual([report.kind, report.display, report.detail, report.id], [recorded.kind, recorded.display, recorded.detail, `${notice.uuid}:0`]);
  assert.equal(report.detail, notice.summary);
  assert.deepEqual(bare(mine.transcript.slice(0, -1)), bare(theirs.transcript.slice(0, -1)));
  turnEnds(stream.turns(), reader.turns());
  queueLinks("subagent", rows(stream.turns()), rows(reader.turns()));
  assert.deepEqual(bare(stream.turns(), ["transcript", "was", "stopped"]), bare(reader.turns(), ["transcript", "was", "stopped"]));
  const [agent] = stream.agents();
  const [known] = reader.agents();
  assert.deepEqual({ ...agent, last: null }, { ...known, last: null });
  assert.equal(agent.last, Date.parse(wire("subagent").filter((message) => message.agent_id).at(-1).timestamp));
});

test(`midturn: a message sent during a tool call opens its own turn from its replay, and ${LINKS}`, () => {
  const stream = streamed("midturn");
  const reader = transcript("midturn");
  const sent = wire("midturn").filter((message) => message.type === "user" && message.isReplay === true).at(-1);
  const prompt = rows(stream.turns()).find((item) => item.id === `${sent.uuid}:0`);
  assert.deepEqual([prompt.kind, prompt.detail], ["prompt", sent.message.content]);
  assert.equal(stream.turns().at(-1).prompt, prompt);
  queueLinks("midturn", rows(stream.turns()), rows(reader.turns()));
  assert.deepEqual(bare(rows(stream.turns()).filter((item) => item !== prompt)), bare(rows(reader.turns()), ["was"]));
  assert.deepEqual(stream.agents(), reader.agents());
});

test("slash: a local command shows as its command with its output, as in the transcript", () => {
  const stream = streamed("slash");
  const reader = transcript("slash");
  const assistant = wire("slash").find((message) => message.type === "assistant");
  const [mine] = rows(stream.turns());
  const [theirs] = rows(reader.turns());
  assert.equal(mine.id, `${assistant.uuid}:command:0`);
  assert.deepEqual(bare(mine, ["id", "timestamp"]), bare(theirs, ["id", "timestamp"]));
  assert.equal(rows(stream.turns()).length, rows(reader.turns()).length);
});

test(`slash: history that overlaps the stream keeps one command row with its output once; ${ENDS}`, () => {
  const stream = createStream();
  stream.history(text("slash.transcript.jsonl"), "session.jsonl");
  for (const message of wire("slash")) stream.take(message);
  const reader = transcript("slash");
  assert.equal(rows(stream.turns()).length, 1);
  assert.equal(rows(stream.turns())[0].output.text, rows(reader.turns())[0].output.text);
  turnEnds(stream.turns(), reader.turns());
  assert.deepEqual(bare(stream.turns(), ["stopped"]), bare(reader.turns(), ["stopped"]));
});

test(`controls: set_model output shows as a command output note, where the transcript shows the /model command, and ${LINKS}`, () => {
  const stream = streamed("controls");
  const reader = transcript("controls");
  const notes = rows(stream.turns()).filter((item) => item.kind === "note");
  const commands = rows(reader.turns()).filter((item) => item.kind === "prompt" && item.detail.startsWith("/model"));
  assert.equal(notes.length, 2);
  assert.deepEqual(notes.map((note) => note.detail), commands.map((command) => command.output.text));
  queueLinks("controls", rows(stream.turns()), rows(reader.turns()));
  const rest = (list, drop) => bare(list.filter((item) => !drop.includes(item)), ["was"]);
  assert.deepEqual(rest(rows(stream.turns()), notes), rest(rows(reader.turns()), commands));
});

test("think: with no replayed prompt, the thinking and the reply match the transcript", () => {
  const stream = streamed("think");
  const reader = transcript("think");
  const mine = rows(stream.turns());
  const theirs = rows(reader.turns()).filter((item) => item.kind !== "prompt");
  assert.deepEqual(mine.map((item) => item.kind), ["thinking", "reply"]);
  assert.deepEqual(bare(mine), bare(theirs));
});

test("images in a replayed prompt and in a tool result come out as the transcript's do", () => {
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } };
  const replay = wire("tool").find((message) => message.type === "user" && message.isReplay === true);
  const pictured = (message) => {
    const content = message.message.content;
    if (message.uuid === replay.uuid) return { ...message, message: { ...message.message, content: [{ type: "text", text: content }, picture] } };
    if (!Array.isArray(content) || !content.some((block) => block.type === "tool_result")) return message;
    return { ...message, message: { ...message.message, content: content.map((block) => ({ ...block, content: [{ type: "text", text: "read" }, picture] })) } };
  };
  const stream = createStream();
  for (const message of wire("tool")) stream.take(message.type === "user" ? pictured(message) : message);
  const reader = createReader();
  for (const line of text("tool.transcript.jsonl").trim().split("\n")) {
    const entry = JSON.parse(line);
    reader.accept(entry.type === "user" ? pictured(entry) : entry);
  }
  const pictures = (turns) => rows(turns).filter((item) => item.images).map((item) => [item.id, item.kind, item.images]);
  assert.deepEqual(pictures(reader.turns()).map(([, kind]) => kind), ["prompt", "tool"]);
  assert.deepEqual(pictures(stream.turns()), pictures(reader.turns()));
});

test("an assistant message that carries an error is an error row", () => {
  const stream = createStream();
  for (const message of wire("plain")) stream.take(message.type === "assistant" ? { ...message, error: "rate_limit" } : message);
  assert.deepEqual(rows(stream.turns()).map((item) => item.kind), ["prompt", "error"]);
});

test("live text grows with each text delta on the open turn, and the final message replaces it with one reply", () => {
  const messages = wire("plain");
  const final = messages.findIndex((message) => message.type === "assistant");
  const deltas = textDeltas(messages.slice(0, final));
  assert.ok(deltas.length > 1);
  const stream = createStream();
  let typed = "";
  for (const message of messages.slice(0, final)) {
    stream.take(message);
    if (!deltas.includes(message)) continue;
    typed += message.event.delta.text;
    const turn = lastTurn(stream);
    assert.deepEqual(turn.live, { text: typed, cut: false });
    assert.equal(turn.prompt.kind, "prompt");
    assert.ok(!turn.items.some((item) => item.kind === "reply"));
  }
  const reply = messages[final].message.content[0].text;
  assert.equal(typed, reply);
  stream.take(messages[final]);
  const turn = lastTurn(stream);
  assert.equal(turn.live, undefined);
  assert.deepEqual(turn.items.filter((item) => item.kind === "reply").map((item) => item.detail), [reply]);
  for (const message of messages.slice(final + 1)) stream.take(message);
  assert.equal(rows(stream.turns()).filter((item) => item.detail === reply).length, 1);
});

test("live text with no prompt row yet shows on a start turn", () => {
  const messages = wire("think");
  const first = messages.indexOf(textDeltas(messages)[0]);
  const stream = createStream();
  for (const message of messages.slice(0, first + 1)) stream.take(message);
  const turns = stream.turns();
  assert.equal(turns.at(-1).id, "start");
  assert.equal(turns.at(-1).live.text, messages[first].event.delta.text);
});

test("an interrupt keeps the text written so far as one row and clears the live text", () => {
  const messages = wire("interrupt");
  const stop = messages.findIndex((message) => message.type === "result");
  const stream = createStream();
  for (const message of messages.slice(0, stop)) stream.take(message);
  const partial = messages.slice(0, stop).filter((message) => message.type === "assistant").at(-1).message.content[0].text;
  assert.equal(lastTurn(stream).live, undefined);
  assert.equal(rows(stream.turns()).filter((item) => item.detail === partial).length, 1);
});

test("the result clears live text that no final message replaced", () => {
  const messages = wire("plain").filter((message) => message.type !== "assistant");
  const stream = createStream();
  const stop = messages.findIndex((message) => message.type === "result");
  for (const message of messages.slice(0, stop)) stream.take(message);
  assert.ok(lastTurn(stream).live.text);
  stream.take(messages[stop]);
  assert.equal(lastTurn(stream).live, undefined);
});

test("sub-agent text deltas make no live text", () => {
  const stream = createStream();
  for (const message of wire("plain")) {
    if (message.type === "assistant") break;
    stream.take(message.type === "stream_event" ? { ...message, parent_tool_use_id: "toolu_x" } : message);
  }
  assert.equal(lastTurn(stream).live, undefined);
});

test("the result ends the turn, so the turn marks where work stopped", () => {
  const messages = wire("plain");
  const stop = messages.findIndex((message) => message.type === "result");
  const stream = createStream();
  for (const message of messages.slice(0, stop)) stream.take(message);
  assert.equal(lastTurn(stream).stopped, undefined);
  stream.take(messages[stop]);
  assert.equal(lastTurn(stream).stopped, lastTurn(stream).items.length);
});

test("sub-agent rows nest under the Agent call by parent_tool_use_id before the call returns", () => {
  const messages = wire("subagent");
  const done = messages.findIndex((message) => message.subtype === "task_notification");
  const stream = createStream();
  for (const message of messages.slice(0, done)) stream.take(message);
  const nested = messages.slice(0, done).filter((message) => message.parent_tool_use_id);
  const [prompt, step] = nested;
  const call = rows(stream.turns()).find((item) => item.kind === "agent");
  assert.deepEqual([prompt.type, step.type], ["user", "assistant"]);
  assert.equal(call.id, prompt.parent_tool_use_id);
  assert.equal(call.agentId, prompt.agent_id);
  assert.deepEqual(call.transcript.map((item) => [item.id, item.kind]), [[`${prompt.uuid}:0`, "prompt"], [step.message.content[0].id, "tool"]]);
  assert.equal(call.transcript[1].status, "done");
  const main = rows(stream.turns()).map((item) => item.id);
  assert.ok(!call.transcript.some((item) => main.includes(item.id)));
  assert.equal(stream.agents()[0].status, "running");
});

test("sub-agent rows without agent_id nest through the task that names the Agent call", () => {
  const stream = createStream();
  for (const message of wire("subagent")) stream.take({ ...message, agent_id: undefined });
  const call = rows(stream.turns()).find((item) => item.kind === "agent");
  assert.deepEqual(bare(call.transcript), bare(rows(streamed("subagent").turns()).find((item) => item.kind === "agent").transcript));
});

test("sub-agent rows with no known agent stay out of the main rows", () => {
  const stream = createStream();
  for (const message of wire("subagent")) if (message.type !== "system" || message.subtype !== "task_started") stream.take({ ...message, agent_id: undefined });
  const call = rows(stream.turns()).find((item) => item.kind === "agent");
  assert.deepEqual(call.transcript, []);
  assert.deepEqual(bare(rows(stream.turns()), ["transcript"]), bare(rows(streamed("subagent").turns()), ["transcript"]));
});

test("task events are exposed as tasks with their status, progress and summary", () => {
  const messages = wire("subagent");
  const startedAt = messages.findIndex((message) => message.subtype === "task_started");
  const start = messages[startedAt];
  const stream = createStream();
  for (const message of messages.slice(0, startedAt + 1)) stream.take(message);
  assert.deepEqual(stream.tasks(), [{ id: start.task_id, type: "local_agent", toolUseId: start.tool_use_id, description: start.description, agentType: start.subagent_type, background: false, depth: start.spawn_depth, status: "running", doing: "", lastTool: "", usage: null, summary: "" }]);
  assert.deepEqual(stream.agents().map((agent) => [agent.agentId, agent.status, agent.type, agent.description]), [[start.task_id, "running", start.subagent_type, start.description]]);
  const progress = messages.find((message) => message.subtype === "task_progress");
  for (const message of messages.slice(startedAt + 1, messages.indexOf(progress) + 1)) stream.take(message);
  assert.deepEqual([stream.tasks()[0].doing, stream.tasks()[0].lastTool, stream.tasks()[0].usage], [progress.description, progress.last_tool_name, progress.usage]);
  for (const message of messages.slice(messages.indexOf(progress) + 1)) stream.take(message);
  const notice = messages.find((message) => message.subtype === "task_notification");
  assert.deepEqual([stream.tasks()[0].status, stream.tasks()[0].summary, stream.tasks()[0].usage], [notice.status, notice.summary, notice.usage]);
});

test("a shell task is a task but not an agent", () => {
  const stream = streamed("midturn");
  const start = wire("midturn").find((message) => message.subtype === "task_started");
  assert.deepEqual(stream.tasks().map((task) => [task.id, task.type, task.status]), [[start.task_id, "local_bash", "completed"]]);
  assert.deepEqual(stream.agents(), []);
});

test("session state follows session_state_changed through a permission request", () => {
  const stream = createStream();
  const states = [];
  for (const message of wire("subagent")) {
    stream.take(message);
    if (message.subtype === "session_state_changed") states.push(stream.session().state);
  }
  assert.deepEqual(states, ["running", "requires_action", "running", "idle"]);
});

test("session facts come from init and status, and the result is kept", () => {
  const init = wire("controls").filter((message) => message.subtype === "init");
  const stream = createStream();
  const changes = [];
  for (const message of wire("controls")) {
    const before = stream.session().mode;
    stream.take(message);
    if (message.subtype === "status" && message.permissionMode) changes.push([before, stream.session().mode, message.permissionMode]);
  }
  const session = stream.session();
  assert.deepEqual([session.id, session.model, session.cwd, session.version], [init.at(-1).session_id, init.at(-1).model, init.at(-1).cwd, init.at(-1).claude_code_version]);
  assert.ok(changes.length > 0);
  for (const [before, after, sent] of changes) assert.deepEqual([after, before === sent], [sent, false]);
  const last = wire("controls").findLast((message) => message.type === "result");
  assert.deepEqual(session.result, { subtype: "success", error: false, reason: "completed", denials: [], cost: last.total_cost_usd, window: last.modelUsage[init.at(-1).model].contextWindow });
});

test("the result keeps the session cost and the session model's context window, and null for either when it is missing or not a usable number", () => {
  const init = { type: "system", subtype: "init", session_id: "s", model: "claude-fable-5-2[1m]" };
  const result = (extra) => ({ type: "result", subtype: "success", uuid: "r", ...extra });
  const facts = (...messages) => {
    const stream = createStream();
    for (const message of messages) stream.take(message);
    const { cost, window } = stream.session().result;
    return { cost, window };
  };
  const usage = { "claude-haiku-5-5": { contextWindow: 200000 }, "claude-fable-5-2": { contextWindow: 1000000 } };
  assert.deepEqual(facts(init, result({ total_cost_usd: 6.89, modelUsage: usage })), { cost: 6.89, window: 1000000 }, "a model id with a [1m] tag finds its plain entry");
  assert.deepEqual(facts(init, result({ total_cost_usd: 0, modelUsage: { ...usage, "claude-fable-5-2[1m]": { contextWindow: 2000000 } } })), { cost: 0, window: 2000000 }, "an exact entry wins");
  assert.deepEqual(facts(result({ total_cost_usd: 1, modelUsage: usage })), { cost: 1, window: null }, "no init, so no model to look up");
  assert.deepEqual(facts(init, result({ modelUsage: { "claude-haiku-5-5": { contextWindow: 200000 } } })), { cost: null, window: null }, "no cost, and no entry for the session model");
  for (const bad of [-1, "6.89", NaN, Infinity, null]) assert.deepEqual(facts(init, result({ total_cost_usd: bad, modelUsage: { "claude-fable-5-2": { contextWindow: bad } } })), { cost: null, window: null }, String(bad));
  assert.deepEqual(facts(init, result({ modelUsage: "x" })), { cost: null, window: null });
});

test("the result keeps permission denials and an aborted turn's reason", () => {
  const denied = createStream();
  const messages = wire("bash");
  const withDenial = messages.find((message) => message.type === "result" && message.permission_denials.length);
  for (const message of messages.slice(0, messages.indexOf(withDenial) + 1)) denied.take(message);
  assert.deepEqual(denied.session().result.denials, withDenial.permission_denials.map((denial) => ({ tool: denial.tool_name, id: denial.tool_use_id })));
  const { subtype, error, reason } = streamed("denyinterrupt").session().result;
  assert.deepEqual([subtype, error, reason], ["error_during_execution", true, "aborted_tools"]);
});

test("an unknown state and non-object messages change nothing", () => {
  const stream = streamed("plain");
  const before = [stream.session(), bare(stream.turns())];
  for (const message of [null, "text", [], { type: "system", subtype: "session_state_changed", state: "sleeping" }, { type: "user" }, { type: "assistant", message: null }]) stream.take(message);
  assert.deepEqual([stream.session(), bare(stream.turns())], before);
});

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc");
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("no message object is kept once it is converted", async () => {
  const stream = createStream();
  const refs = [];
  for (const name of ["subagent", "ask", "bash", "slash", "interrupt"]) {
    const lines = text(`${name}.wire.jsonl`).trim().split("\n");
    for (const line of lines) {
      const { dir, msg } = JSON.parse(line);
      if (dir !== "out") continue;
      refs.push(new WeakRef(msg));
      stream.take(msg);
    }
  }
  const held = refs[refs.length - 1].deref();
  assert.ok(rows(stream.turns()).length > 10);
  await settle();
  collect();
  await settle();
  assert.deepEqual(refs.filter((ref) => ref.deref() !== undefined).map((ref) => ref.deref()), [held]);
});

test("live text keeps only the newest characters up to its limit", () => {
  const messages = wire("plain");
  const final = messages.findIndex((message) => message.type === "assistant");
  const typed = textDeltas(messages.slice(0, final)).map((message) => message.event.delta.text).join("");
  const limit = Math.floor(typed.length / 2);
  const stream = createStream({ liveLimit: limit });
  for (const message of messages.slice(0, final)) stream.take(message);
  assert.deepEqual(lastTurn(stream).live, { text: typed.slice(-limit), cut: true });
  stream.take(messages[final]);
  assert.equal(lastTurn(stream).live, undefined);
  assert.equal(rows(stream.turns()).find((item) => item.kind === "reply").detail, messages[final].message.content[0].text);
});

test("live text stays within the default limit however long the reply runs", () => {
  const messages = wire("plain");
  const delta = textDeltas(messages)[0];
  const stream = createStream();
  for (const message of messages.slice(0, messages.indexOf(delta))) stream.take(message);
  const rounds = Math.ceil((LIVE_LIMIT * 3) / delta.event.delta.text.length);
  for (let round = 0; round < rounds; round += 1) stream.take(delta);
  const { live } = lastTurn(stream);
  assert.equal(live.text.length, LIVE_LIMIT);
  assert.equal(live.cut, true);
  assert.ok(live.text.endsWith(delta.event.delta.text));
});

test("task_updated sets the status its patch names, and an unknown task or an empty patch changes nothing", () => {
  const messages = wire("subagent");
  const start = messages.find((message) => message.subtype === "task_started");
  const update = messages.find((message) => message.subtype === "task_updated");
  const stream = createStream();
  stream.take(start);
  stream.take({ ...update, task_id: "unknown" });
  stream.take({ ...update, patch: {} });
  stream.take({ ...update, patch: null });
  assert.deepEqual(stream.tasks().map((task) => [task.id, task.status]), [[start.task_id, "running"]]);
  stream.take(update);
  assert.deepEqual(stream.tasks().map((task) => task.status), [update.patch.status]);
});

test("a main message_delta moves the lead's tokens to its usage and adds no row, and a sub-agent's is ignored", () => {
  const messages = wire("plain");
  const stream = createStream();
  for (const message of messages) stream.take(message);
  const delta = messages.findLast((message) => message.event?.type === "message_delta");
  const before = { tokens: stream.lead().tokens, rows: bare(stream.turns()) };
  const usage = { ...delta.event.usage, output_tokens: delta.event.usage.output_tokens + 1000 };
  stream.take({ ...delta, parent_tool_use_id: "toolu_x", event: { ...delta.event, usage } });
  assert.equal(stream.lead().tokens, before.tokens);
  stream.take({ ...delta, event: { ...delta.event, usage } });
  assert.equal(stream.lead().tokens, before.tokens + 1000);
  assert.deepEqual(bare(stream.turns()), before.rows);
});

const prompts = (count, size = 0, from = 0) => {
  const replay = wire("plain").find((message) => message.type === "user" && message.isReplay === true);
  return Array.from({ length: count }, (_, at) => ({ ...replay, uuid: `${replay.uuid}-${from + at}`, message: { role: "user", content: `Prompt ${from + at} ${"x".repeat(size)}` } }));
};

test("the window keeps only the newest rows when the row limit is passed, and the turn ends stay right", () => {
  const whole = streamed("bash");
  const all = rows(whole.turns());
  const limit = Math.floor(all.length / 2);
  const stream = createStream({ rows: limit });
  for (const message of wire("bash")) stream.take(message);
  const kept = rows(stream.turns());
  assert.equal(kept.length, limit);
  assert.deepEqual(bare(kept), bare(all.slice(-limit)));
  assert.ok(stream.turns().every((turn) => turn.stopped === turn.items.length));
});

test("the window counts a sub-agent's rows, and drops the agent with its Agent call", () => {
  const whole = streamed("subagent");
  const count = rows(whole.turns()).reduce((sum, item) => sum + 1 + (item.transcript?.length ?? 0), 0);
  const bounded = createStream({ rows: count - 1 });
  for (const message of wire("subagent")) bounded.take(message);
  assert.ok(rows(bounded.turns()).length < rows(whole.turns()).length);
  const stream = createStream({ rows: 2 });
  for (const message of [...wire("subagent"), ...wire("plain")]) stream.take(message);
  assert.ok(!rows(stream.turns()).some((item) => item.kind === "agent"));
  assert.deepEqual(stream.agents(), []);
});

test("the window keeps the newest rows within its byte limit, and always the newest row", () => {
  const size = 1000;
  const small = createStream({ bytes: size * 3 });
  for (const message of prompts(10, size)) small.take(message);
  const kept = rows(small.turns());
  assert.ok(kept.length > 0 && kept.length < 10);
  assert.deepEqual(kept.map((item) => item.detail), prompts(10, size).slice(-kept.length).map((message) => message.message.content));
  const tiny = createStream({ bytes: 1 });
  for (const message of prompts(3, size)) tiny.take(message);
  assert.deepEqual(rows(tiny.turns()).map((item) => item.detail), [prompts(3, size)[2].message.content]);
});

test("by default the window holds the row limit", () => {
  const stream = createStream();
  for (const message of prompts(WINDOW_ROWS + 20)) stream.take(message);
  const kept = rows(stream.turns());
  assert.equal(kept.length, WINDOW_ROWS);
  assert.equal(kept.at(-1).detail, prompts(1, 0, WINDOW_ROWS + 19)[0].message.content.trim());
});

test("by default the window holds the byte limit", () => {
  const size = Math.ceil(WINDOW_BYTES / 8);
  const stream = createStream();
  for (const message of prompts(20, size)) stream.take(message);
  const kept = rows(stream.turns());
  assert.ok(kept.length < 20);
  assert.ok(kept.reduce((sum, item) => sum + Buffer.byteLength(item.detail), 0) <= WINDOW_BYTES);
  assert.equal(kept.at(-1).detail, prompts(1, size, 19)[0].message.content);
});

test("only the newest uuids are remembered, so a resent old message is new again and a resent recent one is not", () => {
  const stream = createStream({ remembered: 2 });
  const [first, second, third] = prompts(3);
  for (const message of [first, second, third, third]) stream.take(message);
  assert.equal(rows(stream.turns()).length, 3);
  stream.take(first);
  assert.equal(rows(stream.turns()).length, 4);
  const fresh = createStream();
  const many = prompts(SEEN_LIMIT + 1);
  for (const message of many) fresh.take(message);
  const ids = rows(fresh.turns()).map((item) => item.id);
  fresh.take(many.at(-1));
  assert.deepEqual(rows(fresh.turns()).map((item) => item.id), ids);
  fresh.take(many[0]);
  assert.equal(rows(fresh.turns()).at(-1).id, `${many[0].uuid}:0`);
});

test("tasks stay within their limit, dropping finished tasks before running ones", () => {
  const start = wire("subagent").find((message) => message.subtype === "task_started");
  const started = (id) => ({ ...start, task_id: id, tool_use_id: `toolu_${id}` });
  const stream = createStream({ taskLimit: 2 });
  stream.take(started("a"));
  stream.take(started("b"));
  stream.take({ type: "system", subtype: "task_updated", task_id: "b", patch: { status: "completed" } });
  stream.take(started("c"));
  assert.deepEqual(stream.tasks().map((task) => task.id), ["a", "c"]);
  stream.take(started("d"));
  assert.deepEqual(stream.tasks().map((task) => task.id), ["c", "d"]);
  const full = createStream();
  for (let at = 0; at < TASK_LIMIT + 5; at += 1) full.take(started(`t${at}`));
  assert.equal(full.tasks().length, TASK_LIMIT);
  assert.equal(full.tasks().at(-1).id, `t${TASK_LIMIT + 4}`);
});

test("sub-agent rows alone push out the Agent call they follow, and the agent's later lines and notification leave no crew entry and no rows", () => {
  const messages = wire("subagent");
  const call = messages.find((message) => message.type === "assistant" && message.message.content[0].name === "Agent");
  const reply = messages.find((message) => message.type === "assistant" && message.parent_tool_use_id === null && message.message.content[0].type === "text");
  const order = messages.filter((message) => message !== reply);
  order.splice(order.indexOf(call) + 1, 0, reply);
  const nested = order.filter((message) => message.parent_tool_use_id);
  const notice = order.find((message) => message.subtype === "task_notification");
  const stream = createStream({ rows: 3 });
  for (const message of order.slice(0, order.indexOf(nested[0]) + 1)) stream.take(message);
  assert.deepEqual(rows(stream.turns()).map((item) => item.kind), ["agent", "reply"]);
  assert.deepEqual(stream.agents().map((agent) => [agent.agentId, agent.status]), [[nested[0].agent_id, "running"]]);
  stream.take(nested[1]);
  assert.deepEqual(rows(stream.turns()).map((item) => item.kind), ["reply"]);
  assert.deepEqual(stream.agents(), []);
  assert.ok(order.indexOf(nested.at(-1)) < order.indexOf(notice));
  for (const message of order.slice(order.indexOf(nested[1]) + 1)) stream.take(message);
  assert.deepEqual(stream.agents(), []);
  assert.deepEqual(rows(stream.turns()).map((item) => [item.kind, item.transcript ?? null]), [["reply", null]]);
});

test("two local commands with no uuid give two command rows, each with its own output", () => {
  const assistant = wire("slash").find((message) => message.type === "assistant");
  const stream = createStream();
  stream.take({ ...assistant, uuid: undefined });
  stream.take({ ...assistant, uuid: undefined, message: { ...assistant.message, content: [{ type: "text", text: "second" }] } });
  assert.deepEqual(rows(stream.turns()).map((item) => [item.kind, item.output.text]), [["prompt", assistant.message.content[0].text], ["prompt", "second"]]);
});

test("a running agent task pushed out by the task limit takes its crew entry with it, and its later notification brings none back", () => {
  const start = wire("subagent").find((message) => message.subtype === "task_started");
  const notice = wire("subagent").find((message) => message.subtype === "task_notification");
  const started = (id) => ({ ...start, task_id: id, tool_use_id: `toolu_${id}` });
  const stream = createStream({ taskLimit: 2 });
  for (const id of ["a", "b", "c"]) stream.take(started(id));
  stream.take({ ...notice, task_id: "a", tool_use_id: "toolu_a" });
  assert.deepEqual(stream.tasks().map((task) => [task.id, task.status]), [["b", "running"], ["c", "running"]]);
  assert.deepEqual(stream.agents().map((agent) => [agent.agentId, agent.status]), [["b", "running"], ["c", "running"]]);
});

test("the byte limit counts UTF-8 bytes, so text under it in characters but over it in bytes is cut", () => {
  const size = 10000;
  const twice = (letter) => {
    const stream = createStream({ bytes: size * 3 });
    for (const message of prompts(2)) stream.take({ ...message, message: { role: "user", content: letter.repeat(size) } });
    return rows(stream.turns()).length;
  };
  assert.equal(twice("e"), 2);
  assert.equal(twice("é"), 1);
});

test("a cut inside a finished turn lowers its stop mark by the rows cut, and a cut past it leaves no stop mark", () => {
  const stream = createStream({ rows: 3 });
  for (const message of wire("plain")) stream.take(message);
  assert.deepEqual(stream.turns().map((turn) => [turn.items.length, turn.stopped]), [[2, 2]]);
  const [x, y, z, w] = prompts(4, 0, 100);
  stream.take(x);
  stream.take(y);
  assert.deepEqual(stream.turns().map((turn) => [turn.id, turn.items.length, turn.stopped]), [["start", 1, 1], [`${x.uuid}:0`, 1, undefined], [`${y.uuid}:0`, 1, undefined]]);
  stream.take(z);
  stream.take(w);
  assert.deepEqual(stream.turns().map((turn) => turn.stopped), [undefined, undefined, undefined]);
  const result = wire("plain").find((message) => message.type === "result");
  stream.take({ ...result, uuid: "end" });
  assert.deepEqual(stream.turns().map((turn) => turn.stopped), [1, 1, 1]);
});

test("a row limit one under the total, nested rows included, cuts exactly the oldest row", () => {
  const all = rows(streamed("subagent").turns());
  const total = all.reduce((sum, item) => sum + 1 + (item.transcript?.length ?? 0), 0);
  const stream = createStream({ rows: total - 1 });
  for (const message of wire("subagent")) stream.take(message);
  assert.deepEqual(bare(rows(stream.turns())), bare(all.slice(1)));
});

test("live.json shows its newest text block that the reader has not read yet", () => {
  const stream = createStream();
  const file = (blocks, parent = null) => ({ protocol: 1, run: 1, rev: 1, message: { api_message_id: "m1", parent_tool_use_id: parent, blocks } });
  const blocks = [{ index: 0, type: "thinking", text: "Hmm", cut: 0, seq: null }, { index: 1, type: "text", text: "First", cut: 0, seq: 4 }, { index: 2, type: "text", text: "Second", cut: 3, seq: null }];
  stream.live(file(blocks), 3);
  assert.deepEqual(lastTurn(stream).live, { text: "Second", cut: true });
  stream.live(file(blocks.slice(0, 2)), 3);
  assert.deepEqual(lastTurn(stream).live, { text: "First", cut: false });
  stream.live(file(blocks.slice(0, 2)), 4);
  assert.equal(lastTurn(stream), undefined);
  stream.live(file(blocks), 3);
  stream.live(file(blocks, "toolu_1"), 3);
  assert.equal(lastTurn(stream), undefined);
  stream.live(file(blocks), 3);
  stream.live({ protocol: 1, run: 1, rev: 2, message: null }, 3);
  assert.equal(lastTurn(stream), undefined);
});

test("live.json text keeps only the newest characters up to the live limit", () => {
  const limit = 8;
  const stream = createStream({ liveLimit: limit });
  stream.live({ message: { parent_tool_use_id: null, blocks: [{ index: 0, type: "text", text: "abcdefghijkl", cut: 0, seq: null }] } }, 0);
  assert.deepEqual(lastTurn(stream).live, { text: "efghijkl", cut: true });
});

test("a host ! line shows once its result is in, as one prompt row with its command and its output, even with a reply between", () => {
  const stream = createStream();
  stream.bang({ seq: 1, kind: "bang", qid: "q1", command: "git status" });
  assert.deepEqual(stream.turns(), []);
  stream.take({ type: "assistant", uuid: "a1", parent_tool_use_id: null, message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Still working." }] } });
  stream.bang({ seq: 3, kind: "bang_result", qid: "q1", code: 1, signal: null, stdout: "On branch main", stderr: "warning: x", stdout_cut: 0, stderr_cut: 0, timed_out: false, duration_ms: 9 });
  const row = rows(stream.turns()).at(-1);
  assert.deepEqual([row.kind, row.detail, row.output], ["prompt", "! git status", { text: "On branch main", error: "warning: x", status: "error", code: 1, took: 9 }]);
  stream.bang({ seq: 4, kind: "bang_result", qid: "q1", stdout: "again", stderr: "" });
  assert.equal(rows(stream.turns()).filter((item) => item.kind === "prompt").length, 1, "a result read twice adds no second row");
});

test("the commands of running ! lines stay within their limit", () => {
  const stream = createStream();
  for (let n = 0; n <= BANG_LIMIT; n += 1) stream.bang({ kind: "bang", qid: `q${n}`, command: `cmd ${n}` });
  stream.bang({ kind: "bang_result", qid: "q0", stdout: "late", stderr: "" });
  stream.bang({ kind: "bang_result", qid: `q${BANG_LIMIT}`, stdout: "kept", stderr: "" });
  assert.deepEqual(rows(stream.turns()).map((item) => item.detail), [`! cmd ${BANG_LIMIT}`], "the oldest command went, so its result draws no row");
});

test("a replayed message drops the ! results the host sent ahead of its text, which already show as their own rows", () => {
  const stream = createStream();
  const context = { type: "text", text: "<bash-input>git status</bash-input>\n<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>" };
  stream.take({ type: "user", uuid: "u1", isReplay: true, message: { role: "user", content: [context, { type: "text", text: "Commit it." }] } });
  assert.deepEqual(rows(stream.turns()).map((item) => [item.kind, item.detail]), [["prompt", "Commit it."]]);
  stream.take({ type: "user", uuid: "u2", message: { role: "user", content: [context, { type: "text", text: "Kept." }] } });
  assert.equal(rows(stream.turns()).at(-1).detail, "! git status", "a message that is not a replay keeps its blocks as they are");
});

const bashRow = (stream) => rows(stream.turns()).find((item) => item.name === "Bash");

function bashRunning() {
  const messages = wire("midturn");
  const start = messages.findIndex((message) => message.subtype === "task_started");
  const stream = createStream();
  for (const message of messages.slice(0, start + 1)) stream.take(message);
  return { stream, messages, start, call: messages[start].tool_use_id };
}

test("a running Bash row shows the live.json output for its call as its result, and its tool_result replaces it", () => {
  const { stream, messages, start, call } = bashRunning();
  assert.deepEqual([bashRow(stream).status, bashRow(stream).result], ["running", null]);
  stream.live({ outputs: [{ tool_use_id: call, task_id: messages[start].task_id, text: "waiting\n", cut: 0, truncated: false, total_bytes: 8 }] }, 0);
  assert.deepEqual([bashRow(stream).status, bashRow(stream).result, bashRow(stream).streaming], ["running", "waiting\n", true]);
  assert.equal(bashRow(stream), bashRow(stream));
  stream.take(messages[start + 1]);
  stream.take(messages[start + 2]);
  assert.deepEqual([bashRow(stream).status, bashRow(stream).result, bashRow(stream).streaming], ["done", "first-done", undefined]);
});

test("a live output that Claude Code or the host cut starts with an ellipsis line", () => {
  const { stream, call } = bashRunning();
  stream.live({ outputs: [{ tool_use_id: call, text: "end", cut: 0, truncated: true }] }, 0);
  assert.equal(bashRow(stream).result, "…\nend");
  stream.live({ outputs: [{ tool_use_id: call, text: "later", cut: 3, truncated: false }] }, 0);
  assert.equal(bashRow(stream).result, "…\nlater");
});

test("a live output for no running row, or with no text, changes no row, and the next live.json or a result takes outputs away", () => {
  const { stream, messages, call } = bashRunning();
  const before = stream.turns();
  stream.live({ outputs: [{ tool_use_id: "toolu_other", text: "elsewhere" }, { tool_use_id: call, text: 7 }, { text: "no call" }, null] }, 0);
  assert.deepEqual(stream.turns(), before);
  stream.live({ outputs: [{ tool_use_id: call, text: "shown" }] }, 0);
  assert.equal(bashRow(stream).result, "shown");
  stream.live({ message: null }, 0);
  assert.equal(bashRow(stream).result, null);
  stream.live({ outputs: [{ tool_use_id: call, text: "shown" }] }, 0);
  stream.take(messages.find((message) => message.type === "result"));
  assert.equal(bashRow(stream).result, null);
});

test("a skill's loaded text folds into its Skill call whether it streams as isSynthetic or replays as is_meta, and a plain user text stays a prompt", () => {
  const said = (uuid, content, extra = {}) => ({ type: "user", uuid, parent_tool_use_id: null, message: { role: "user", content }, ...extra });
  for (const flag of [{ isSynthetic: true }, { is_meta: true }]) {
    const stream = createStream();
    stream.take(said("k-1", "Load it."));
    stream.take({ type: "assistant", uuid: "k-2", parent_tool_use_id: null, message: { role: "assistant", content: [{ type: "tool_use", id: "t-k", name: "Skill", input: { skill: "probe" } }] } });
    stream.take(said("k-3", [{ type: "tool_result", tool_use_id: "t-k", content: "Launching skill: probe" }], { tool_use_result: { success: true, commandName: "probe" } }));
    stream.take(said("k-4", [{ type: "text", text: "Probe body." }], flag));
    const turns = stream.turns();
    assert.equal(turns.length, 1, JSON.stringify(flag));
    assert.deepEqual(rows(turns).map((item) => item.kind), ["prompt", "tool"]);
    assert.equal(rows(turns)[1].loaded, "Probe body.");
  }
  const plain = createStream();
  plain.take(said("k-5", [{ type: "text", text: "Typed." }]));
  assert.deepEqual(rows(plain.turns()).map((item) => [item.kind, item.display]), [["prompt", "expanded"]]);
});

test("streamed skill texts land on their Skill calls in order, skip a failed call, and follow a source tool-use id when the stream carries one", () => {
  const said = (uuid, content, extra = {}) => ({ type: "user", uuid, parent_tool_use_id: null, message: { role: "user", content }, ...extra });
  const use = (uuid, ...ids) => ({ type: "assistant", uuid, parent_tool_use_id: null, message: { role: "assistant", content: ids.map((id) => ({ type: "tool_use", id, name: "Skill", input: { skill: id } })) } });
  const done = (uuid, id, extra = {}) => said(uuid, [{ type: "tool_result", tool_use_id: id, content: `Launching skill: ${id}`, ...extra }]);
  const text = (uuid, body, extra = {}) => said(uuid, [{ type: "text", text: body }], { isSynthetic: true, ...extra });
  const run = (...messages) => {
    const stream = createStream();
    stream.take(said("o-0", "Go."));
    for (const message of messages) stream.take(message);
    return rows(stream.turns());
  };
  const two = run(use("o-1", "t-1", "t-2"), done("o-2", "t-1"), done("o-3", "t-2"), text("o-4", "First body."), text("o-5", "Second body."));
  assert.deepEqual(two.map((item) => [item.kind, item.loaded ?? null]), [["prompt", null], ["tool", "First body."], ["tool", "Second body."]]);
  const failed = run(use("o-6", "t-3"), done("o-7", "t-3", { is_error: true }), text("o-8", "Orphan text."));
  assert.deepEqual(failed.map((item) => [item.kind, item.display, item.loaded ?? null]), [["prompt", "expanded", null], ["tool", "folded", null], ["note", "folded", null]]);
  const linked = run(use("o-9", "t-4", "t-5"), done("o-10", "t-4"), done("o-11", "t-5"), text("o-12", "Second's body.", { sourceToolUseID: "t-5" }));
  assert.deepEqual(linked.map((item) => item.loaded ?? null), [null, null, "Second's body."]);
});

test("a host ! line ended by a signal or by its time limit counts as failed, and one with no exit code, signal or run time carries no outcome", () => {
  const outcome = (fields) => {
    const stream = createStream();
    stream.bang({ kind: "bang", qid: "q1", command: "sleep 9" });
    stream.bang({ kind: "bang_result", qid: "q1", stdout: "", stderr: "", ...fields });
    const { text, error, ...rest } = rows(stream.turns()).at(-1).output;
    return rest;
  };
  assert.deepEqual(outcome({ code: null, signal: "SIGTERM", timed_out: false, duration_ms: 40 }), { status: "error", took: 40 });
  assert.deepEqual(outcome({ code: 0, signal: null, timed_out: true, duration_ms: 120000 }), { status: "error", code: 0, took: 120000 });
  assert.deepEqual(outcome({ code: 0, signal: null, timed_out: false }), { status: "done", code: 0 });
  assert.deepEqual(outcome({}), {});
  assert.deepEqual(outcome({ code: "1", duration_ms: -5 }), {});
});

const cutOnce = (block, key, value) => {
  let cut = true;
  return Object.defineProperty(block, key, {
    enumerable: true,
    get() {
      if (!cut) return value;
      cut = false;
      throw new Error("cut off");
    },
  });
};

test("a message whose apply was cut off after its first row is applied again with its missing row added and no row twice", () => {
  const stream = createStream();
  const message = { type: "assistant", uuid: "a1", parent_tool_use_id: null, message: { id: "m1", role: "assistant", content: [{ type: "text", text: "First part." }, cutOnce({ type: "text" }, "text", "Second part.")] } };
  stream.take(message);
  assert.deepEqual(rows(stream.turns()).map((item) => item.detail), ["First part."]);
  stream.take(message);
  assert.deepEqual(rows(stream.turns()).map((item) => item.detail), ["First part.", "Second part."]);
  stream.take(message);
  assert.deepEqual(rows(stream.turns()).map((item) => item.detail), ["First part.", "Second part."], "a whole apply is not repeated");
});

test("a ! result whose apply was cut off shows its row once when applied again", () => {
  const stream = createStream();
  stream.bang({ seq: 1, kind: "bang", qid: "q1", command: "git status" });
  const result = cutOnce({ seq: 2, kind: "bang_result", qid: "q1", stderr: "", code: 0 }, "stdout", "On branch main");
  assert.throws(() => stream.bang(result));
  stream.bang(result);
  stream.bang(result);
  const prompts = rows(stream.turns()).filter((item) => item.kind === "prompt");
  assert.deepEqual(prompts.map((item) => [item.detail, item.output.text]), [["! git status", "On branch main"]]);
});
