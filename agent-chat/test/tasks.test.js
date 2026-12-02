import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEAD_ID, crewHeading, waitingFor } from "../mods/agent-chat/doing.js";
import { DONE_MS, FAILED_MS } from "../mods/agent-chat/panel.js";
import { TASK_LIMIT } from "../mods/agent-chat/stream.js";
import { askerOf } from "../mods/agent-chat/requests.js";
import { createTasks, sessionCrew, sessionHeading } from "../mods/agent-chat/tasks.js";

const BEAT = 1795430400000;
const recorded = (name) => readFileSync(new URL(`./fixtures/stream/${name}.wire.jsonl`, import.meta.url), "utf8").split("\n").filter(Boolean).map((raw) => JSON.parse(raw)).filter((line) => line.dir === "out" && String(line.msg?.subtype).startsWith("task_"));
const sdk = (msg, at) => ({ seq: 1, at, kind: "sdk", msg });
const state = (tasks, extra = {}) => ({ protocol: 1, run: 1, beat_at: BEAT, session_state: "running", tasks, ...extra });
const listed = (id, extra = {}) => ({ task_id: id, tool_use_id: `toolu_${id}`, description: `Task ${id}`, subagent_type: "workbench-dev-team:watson", task_type: "local_agent", started_at: BEAT - 5000, last_tool_name: null, usage: null, ...extra });
const started = (id, extra = {}) => ({ type: "system", subtype: "task_started", task_id: id, tool_use_id: `toolu_${id}`, description: `Task ${id}`, subagent_type: "general-purpose", task_type: "local_agent", ...extra });
const ids = (store) => store.agents().map((row) => row.agentId);
const states = (store) => store.agents().map((row) => [row.agentId, row.status]);

test("the first state.json of a run draws every listed task at once as a running row with its type, task, start and tokens", () => {
  const store = createTasks();
  assert.equal(store.state(state([listed("a1", { usage: { total_tokens: 1200 } }), listed("b1", { subagent_type: null, task_type: "local_bash" })])), true);
  const [agent, bash] = store.agents();
  assert.deepEqual([agent.agentId, agent.status, agent.type, agent.description, agent.started, agent.tokens], ["a1", "running", "workbench-dev-team:watson", "Task a1", BEAT - 5000, 1200]);
  assert.deepEqual([bash.agentId, bash.status, bash.type, bash.started, bash.tokens], ["b1", "running", "Bash", BEAT - 5000, null]);
});

test("a later state.json of the same run changes no row, so the rows follow the log from then on", () => {
  const store = createTasks();
  store.state(state([listed("a1")]));
  assert.equal(store.state(state([], { beat_at: BEAT + 2000 })), false);
  assert.deepEqual(ids(store), ["a1"]);
});

test("the recorded sub-agent and Bash task lines start a row, update its step and tokens, and end it as done", () => {
  const store = createTasks();
  store.state(state([]));
  const lines = [...recorded("subagent"), ...recorded("midturn")];
  for (const [n, line] of lines.entries()) {
    assert.equal(store.line(sdk(line.msg, BEAT + n)), true, line.msg.subtype);
    if (line.msg.subtype === "task_progress") assert.deepEqual([store.agents()[0].status, store.agents()[0].tokens, Boolean(store.agents()[0].doing)], ["running", 15142, true]);
  }
  const [agent, bash] = store.agents();
  assert.deepEqual([agent.agentId, agent.status, agent.type, agent.tokens, agent.started, agent.last], ["a910a979ded2e5a28", "done", "general-purpose", 16752, BEAT, 1796057062850]);
  assert.deepEqual([bash.agentId, bash.status, bash.type, bash.last], ["bh0qg79rw", "done", "Bash", BEAT + lines.length - 1]);
});

test("a task that fails or is killed ends as failed, and a task_updated that is not an end leaves the row running", () => {
  const store = createTasks();
  store.state(state([listed("f1"), listed("k1"), listed("r1"), listed("n1")]));
  store.line(sdk({ type: "system", subtype: "task_updated", task_id: "f1", patch: { status: "failed" } }, BEAT + 1));
  store.line(sdk({ type: "system", subtype: "task_updated", task_id: "k1", patch: { status: "killed" } }, BEAT + 1));
  store.line(sdk({ type: "system", subtype: "task_updated", task_id: "r1", patch: { status: "running" } }, BEAT + 1));
  store.line(sdk({ type: "system", subtype: "task_notification", task_id: "n1", status: "failed" }, BEAT + 1));
  assert.deepEqual(states(store), [["f1", "error"], ["k1", "error"], ["r1", "running"], ["n1", "error"]]);
});

test("task lines from before the state.json the pane attached with are replays, so an ended task never shows and a listed one keeps its state", () => {
  const store = createTasks();
  store.state(state([listed("a1", { description: "Running the tests" })]));
  for (const msg of [started("old"), { type: "system", subtype: "task_notification", task_id: "old", status: "completed" }, started("a1"), { type: "system", subtype: "task_progress", task_id: "a1", description: "Reading", usage: { total_tokens: 5 } }, { type: "system", subtype: "task_notification", task_id: "a1", status: "completed" }]) {
    assert.equal(store.line(sdk(msg, BEAT - 1)), false, msg.subtype);
  }
  const [row] = store.agents();
  assert.deepEqual([ids(store), row.status, row.description, row.doing, row.tokens], [["a1"], "running", "Running the tests", "", null]);
  assert.equal(store.line(sdk(started("new"), BEAT)), true, "a line at the state's own time is followed");
  assert.deepEqual(ids(store), ["a1", "new"]);
});

test("task lines for a task the pane does not know change nothing", () => {
  const store = createTasks();
  store.state(state([]));
  for (const msg of [{ type: "system", subtype: "task_progress", task_id: "x" }, { type: "system", subtype: "task_notification", task_id: "x", status: "completed" }, { type: "system", subtype: "task_started", task_id: "" }]) assert.equal(store.line(sdk(msg, BEAT + 1)), false);
  assert.deepEqual(store.agents(), []);
});

test("a reset keeps the rows until the next run's state.json replaces them, so the strip never blanks", () => {
  const store = createTasks();
  store.state(state([listed("a1")]));
  store.reset();
  assert.deepEqual(ids(store), ["a1"]);
  assert.equal(store.state(state([listed("b1")], { run: 2, beat_at: BEAT + 9000 })), true);
  assert.deepEqual(ids(store), ["b1"]);
  assert.equal(store.line(sdk(started("c1"), BEAT + 100)), false, "the new state's time applies");
});

test("the end of the host drops every running row and keeps an ended one", () => {
  const store = createTasks();
  store.state(state([listed("a1"), listed("b1")]));
  store.line(sdk({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed" }, BEAT + 1));
  store.end();
  assert.deepEqual(states(store), [["b1", "done"]]);
});

test("the task list holds at most the task bound, and ended tasks leave before running ones", () => {
  const store = createTasks();
  store.state(state(Array.from({ length: TASK_LIMIT + 5 }, (_v, n) => listed(`t${n}`))));
  assert.equal(store.agents().length, TASK_LIMIT);
  assert.equal(ids(store)[0], "t5", "the oldest listed tasks leave first");
  store.line(sdk({ type: "system", subtype: "task_notification", task_id: "t30", status: "completed" }, BEAT + 1));
  store.line(sdk(started("fresh"), BEAT + 2));
  assert.equal(store.agents().length, TASK_LIMIT);
  assert.ok(!ids(store).includes("t30") && ids(store).includes("t5") && ids(store).includes("fresh"));
  const small = createTasks(2);
  small.state(state([]));
  for (const id of ["a", "b", "c"]) small.line(sdk(started(id), BEAT + 1));
  assert.deepEqual(ids(small), ["b", "c"]);
});

test("the main agent's turn times come from the host's init and result lines, replayed ones included", () => {
  const store = createTasks();
  store.state(state([]));
  store.line(sdk({ type: "system", subtype: "init" }, BEAT - 3000));
  assert.deepEqual(store.lead(), { woke: BEAT - 3000, last: null });
  store.line(sdk({ type: "result", subtype: "success" }, BEAT - 1000));
  assert.deepEqual(store.lead(), { woke: BEAT - 3000, last: BEAT - 1000 });
  assert.equal(store.line({ kind: "history", at: BEAT, msg: { type: "result" } }), false);
});

const turn = { id: "p1", prompt: { id: "p1", kind: "prompt", summary: "Fix the build", timestamp: null }, items: [] };
const question = (id, extra = {}) => ({ id, request_id: id, kind: "question", agent_id: null, parent_tool_use_id: null, ...extra });
const approval = (id, extra = {}) => ({ ...question(id, extra), kind: "permission" });
const row = (id, extra = {}) => ({ agentId: id, toolUseId: `toolu_${id}`, status: "running", type: "general-purpose", description: `Task ${id}`, depth: 1, started: BEAT, last: null, tokens: null, doing: "", ...extra });
const crewOf = (extra) => sessionCrew({ turns: [turn], stat: { woke: BEAT - 1000, last: null, tokens: null }, state: "running", cards: [], tasks: [], now: BEAT, ...extra });
const lead = (crew) => crew.find((agent) => agent.agentId === LEAD_ID);

test("the main agent's row follows session_state: running works, requires_action waits on the user, idle is done", () => {
  const running = lead(crewOf({ state: "running" }));
  assert.deepEqual([running.status, running.waiting, running.started], ["running", null, BEAT - 1000]);
  const blocked = lead(crewOf({ state: "requires_action" }));
  assert.equal(blocked.status, "running");
  assert.ok(blocked.waiting);
  const idle = lead(crewOf({ state: "idle", stat: { woke: BEAT - 3000, last: BEAT - 1000, tokens: null } }));
  assert.deepEqual([idle.status, idle.waiting], ["done", null]);
  assert.equal(lead(crewOf({ state: "idle", stat: { woke: BEAT - 3000, last: BEAT - DONE_MS - 1, tokens: null } })), undefined, "an idle row leaves as the terminal's does");
});

test("the main agent's row shows while the session runs before any turn is read", () => {
  for (const turns of [[], [{ id: "q", prompt: { queued: true }, items: [] }]]) assert.equal(lead(crewOf({ turns })).status, "running");
  assert.equal(lead(crewOf({ turns: [], state: "idle", stat: { woke: null, last: null, tokens: null } })), undefined);
});

test("a card waits on the row of the agent that asked: the main agent's own card on the main row, a sub-agent's on its task row", () => {
  const tasks = [row("a1"), row("a2"), row("a3")];
  const cards = [question("q-1"), approval("p-2", { agent_id: "a1", parent_tool_use_id: "toolu_a1" }), approval("p-3", { parent_tool_use_id: "toolu_a3" })];
  const crew = crewOf({ state: "requires_action", cards, tasks });
  const waits = Object.fromEntries(crew.map((agent) => [agent.agentId, agent.waiting ?? null]));
  assert.ok(waits[LEAD_ID] && waits.a1 && waits.a3);
  assert.notEqual(waits[LEAD_ID], waits.a1, "a question and an approval wait differently");
  assert.equal(waits.a2, null);
});

test("while only a sub-agent asks, the main agent's row runs and does not wait", () => {
  const crew = crewOf({ state: "requires_action", cards: [question("q-1", { agent_id: "a1" })], tasks: [row("a1")] });
  assert.deepEqual([lead(crew).status, lead(crew).waiting], ["running", null]);
  assert.ok(crew.find((agent) => agent.agentId === "a1").waiting);
});

test("an ended task row stays as done or failed, and leaves after the terminal strip's time", () => {
  const done = row("d1", { status: "done", last: BEAT - 1000 });
  const failed = row("f1", { status: "error", last: BEAT - DONE_MS - 1000 });
  assert.deepEqual(crewOf({ tasks: [done, failed] }).filter((agent) => agent.agentId !== LEAD_ID).map((agent) => agent.agentId), ["f1", "d1"]);
  assert.deepEqual(crewOf({ tasks: [done, failed], now: BEAT + DONE_MS }).filter((agent) => agent.agentId !== LEAD_ID).map((agent) => agent.agentId), ["f1"]);
  assert.deepEqual(crewOf({ tasks: [done, failed], now: BEAT + FAILED_MS }).filter((agent) => agent.agentId !== LEAD_ID), []);
});

test("the strip's waiting count is the count it is given, and defaults to the waiting rows as the terminal strip counts them", () => {
  const crew = [{ agentId: LEAD_ID, status: "running", waiting: "asking a question" }, { agentId: "a1", status: "running" }];
  assert.equal(crewHeading(crew), crewHeading(crew, 1));
  assert.match(crewHeading(crew, 3), /\b3\b/);
  assert.equal(crewHeading(crew, 0), crewHeading(crew.slice(1)));
});

test("a row seeded from state.tasks shows the task's own description as its task and step as its current step, and keeps the task after it ends", () => {
  const store = createTasks();
  store.state(state([listed("a1", { description: "Fix the parser", step: "Reading the parser" })]));
  const [seeded] = store.agents();
  assert.deepEqual([seeded.description, seeded.doing], ["Fix the parser", "Reading the parser"]);
  assert.deepEqual(askerOf({ agent_id: "a1" }, store.agents()), { type: "watson", description: "Fix the parser" });
  store.line(sdk({ type: "system", subtype: "task_notification", task_id: "a1", status: "completed" }, BEAT + 1));
  const [ended] = store.agents();
  assert.deepEqual([ended.status, ended.description], ["done", "Fix the parser"]);
  const other = createTasks();
  other.state(state([listed("b1", { step: null })]));
  assert.equal(other.agents()[0].doing, "", "a task with no step yet has no current step");
});

test("a state.json that is not an object seeds nothing and leaves the next one to seed", () => {
  const store = createTasks();
  for (const bad of [null, undefined, [], "state"]) assert.equal(store.state(bad), false);
  assert.equal(store.state(state([listed("a1")])), true);
  assert.deepEqual(ids(store), ["a1"]);
});

test("a tasks field that is not a list, or holds entries that are not tasks, leaves only the real tasks, and with no beat_at every timed line is followed", () => {
  const empty = createTasks();
  assert.equal(empty.state({ run: 1, tasks: {} }), true);
  assert.deepEqual(empty.agents(), []);
  const store = createTasks();
  store.state({ run: 1, tasks: [null, 3, { task_id: "" }, "x", listed("ok")] });
  assert.deepEqual(ids(store), ["ok"]);
  assert.equal(store.line(sdk(started("early"), 1)), true);
  assert.deepEqual(ids(store), ["ok", "early"]);
});

test("a task line with no time cannot be placed against the state.json, so it changes no row", () => {
  const store = createTasks();
  store.state(state([listed("a1")]));
  for (const at of [undefined, null, Number.NaN, "2"]) {
    assert.equal(store.line({ seq: 2, at, kind: "sdk", msg: started("new") }), false, String(at));
    assert.equal(store.line({ seq: 3, at, kind: "sdk", msg: { type: "system", subtype: "task_notification", task_id: "a1", status: "completed" } }), false, String(at));
  }
  assert.deepEqual(states(store), [["a1", "running"]]);
});

test("spawn_depth sets a row's indent only when it is a positive whole number", () => {
  const store = createTasks();
  store.state(state([]));
  const depths = [[0, 1], [-1, 1], ["2", 1], [1.5, 1], [undefined, 1], [3, 3]];
  for (const [n, [depth]] of depths.entries()) store.line(sdk(started(`d${n}`, depth === undefined ? {} : { spawn_depth: depth }), BEAT + 1));
  assert.deepEqual(store.agents().map((row) => row.depth), depths.map(([, want]) => want));
});

test("a card waits on the row named by its agent_id, and falls back to its parent_tool_use_id only when no row has that agent_id", () => {
  const tasks = [row("a1"), row("a2")];
  const waiting = (cards) => crewOf({ state: "requires_action", cards, tasks }).filter((agent) => agent.waiting).map((agent) => agent.agentId);
  assert.deepEqual(waiting([question("q-1", { agent_id: "a1", parent_tool_use_id: "toolu_a2" })]), ["a1"]);
  assert.deepEqual(waiting([question("q-2", { agent_id: "gone", parent_tool_use_id: "toolu_a2" })]), ["a2"]);
  assert.deepEqual(waiting([question("q-3", { agent_id: "gone", parent_tool_use_id: "toolu_none" })]), []);
});

test("a row with two open cards waits on the first one, in either order", () => {
  const ask = question("q-1", { agent_id: "a1" });
  const allow = approval("p-2", { agent_id: "a1" });
  const waitOf = (cards) => crewOf({ state: "requires_action", cards, tasks: [row("a1")] }).find((agent) => agent.agentId === "a1").waiting;
  assert.notEqual(waitingFor(ask), waitingFor(allow));
  assert.equal(waitOf([ask, allow]), waitingFor(ask));
  assert.equal(waitOf([allow, ask]), waitingFor(allow));
});

test("a row that waits with no open card is listed with the running rows, and the waiting count stays the open cards", () => {
  const tasks = [row("a1")];
  const uncarded = crewOf({ state: "requires_action", tasks });
  assert.ok(lead(uncarded).waiting, "the main agent waits on the user");
  const asRunning = uncarded.map((agent) => ({ ...agent, waiting: null }));
  assert.equal(sessionHeading(uncarded, []), crewHeading(asRunning), "counted as running, with no waiting count");
  const card = question("q-1");
  const carded = crewOf({ state: "requires_action", tasks, cards: [card] });
  assert.equal(sessionHeading(carded, [card]), crewHeading(carded), "a carded wait is counted and not listed as running");
  assert.equal(sessionHeading(carded, [card, approval("p-2")]), crewHeading(carded, 2));
});
