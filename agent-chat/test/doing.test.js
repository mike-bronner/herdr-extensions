import { test } from "node:test";
import assert from "node:assert/strict";
import { LEAD_ID, STEP_LENGTH, crewHeading, leadAgent, liveLine } from "../mods/agent-chat/doing.js";

const turn = (prompt, items) => ({ id: prompt?.id ?? "start", prompt, items: prompt ? [prompt, ...items] : items });
const ask = (id, summary, timestamp, extra = {}) => ({ id, kind: "prompt", summary, timestamp, ...extra });
const bash = { kind: "tool", status: "running", summary: "Bash: run the tests" };
const stat = { last: Date.parse("2026-11-27T12:00:30.000Z"), tokens: 42000 };

test("leadAgent makes the main agent a running entry with its step and no wait while Herdr shows it working", () => {
  const turns = [turn(ask("p1", "Old ask", "2026-11-27T11:00:00.000Z"), []), turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  assert.deepEqual(leadAgent(turns, stat, "working"), {
    agentId: LEAD_ID, status: "running", type: "Claude", description: "Fix the build", depth: 1,
    started: Date.parse("2026-11-27T12:00:00.000Z"), last: stat.last, tokens: 42000, doing: "Bash: run the tests", waiting: null,
  });
});

test("leadAgent marks the main agent waiting on Mike while Herdr shows it blocked, with its step and its time", () => {
  const turns = [turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  const lead = leadAgent(turns, stat, "blocked");
  assert.deepEqual([lead.status, lead.waiting, lead.doing, lead.started], ["running", "waiting for you", "Bash: run the tests", Date.parse("2026-11-27T12:00:00.000Z")]);
});

test("leadAgent marks the main agent waiting while the panel shows a question or approval card, even when Herdr shows it working or idle", () => {
  const turns = [turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  for (const status of ["working", "blocked", "idle", "done", undefined]) {
    assert.equal(leadAgent(turns, stat, status, { id: "toolu_1", questions: [] }).waiting, "asking a question", String(status));
    assert.equal(leadAgent(turns, stat, status, { id: "toolu_P", kind: "permission" }).waiting, "waiting for approval", String(status));
    assert.equal(leadAgent(turns, stat, status, { id: "toolu_P", kind: "permission" }).doing, "Bash: run the tests", String(status));
  }
});

test("leadAgent reads an open question in the latest turn as asking only while Herdr shows the terminal active", () => {
  const open = { kind: "question", status: "open", summary: "Which framework?" };
  const turns = [turn(ask("p2", "Pick one", "2026-11-27T12:00:00.000Z"), [open])];
  for (const status of ["working", "blocked"]) {
    const lead = leadAgent(turns, stat, status);
    assert.deepEqual([lead.status, lead.waiting, lead.doing], ["running", "asking a question", "Which framework?"], status);
  }
  for (const status of ["idle", "done"]) assert.deepEqual([leadAgent(turns, stat, status).status, leadAgent(turns, stat, status).waiting], ["done", null], status);
  const answered = [turn(ask("p2", "Pick one", "2026-11-27T12:00:00.000Z"), [{ ...open, status: "answered" }, bash])];
  assert.equal(leadAgent(answered, stat, "working").waiting, null);
});

test("leadAgent marks the main agent done with no step and no wait once Herdr shows it idle, done or unknown and no card is open", () => {
  const turns = [turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  for (const status of ["idle", "done", undefined]) {
    const lead = leadAgent(turns, stat, status);
    assert.deepEqual([lead.status, lead.doing, lead.description, lead.waiting], ["done", "", "Fix the build", null], String(status));
  }
});

test("crewHeading counts a waiting agent as waiting, never as running, and leaves out an agent of unknown status", () => {
  const agent = (agentId, status, waiting = null) => ({ agentId, status, waiting });
  assert.equal(crewHeading([agent("main", "running", "asking a question"), agent("a", "running"), agent("b", "done")]), "Agents · 1 waiting · 1 running · 1 done");
  assert.equal(crewHeading([agent("main", "running", "waiting for you")]), "Agents · 1 waiting");
  assert.equal(crewHeading([agent("main", "running"), agent("a", "error")]), "Agents · 1 running · 1 failed");
  assert.equal(crewHeading([agent("main", "running"), agent("a", "unknown"), agent("b", "done")]), "Agents · 1 running · 1 done");
});

test("leadAgent skips queued prompts, takes no entry without a turn, and leaves times and tokens it cannot read empty", () => {
  const turns = [turn(ask("p1", "Real ask", "2026-11-27T12:00:00.000Z"), []), turn(ask("q1", "Later", "2026-11-27T12:01:00.000Z", { queued: true }), [])];
  assert.equal(leadAgent(turns, stat, "working").description, "Real ask");
  for (const none of [[], null, [turn(ask("q1", "Later", null, { queued: true }), [])]]) assert.equal(leadAgent(none, stat, "working"), null);
  const bare = leadAgent([turn(null, [bash])], { last: "soon", tokens: Number.NaN }, "working");
  assert.deepEqual([bare.started, bare.last, bare.tokens, bare.description, bare.doing], [null, null, null, "", "Bash: run the tests"]);
  assert.deepEqual([leadAgent([turn(null, [])], null, "idle").last, leadAgent([turn(null, [])], undefined, "idle").tokens], [null, null]);
});

test("leadAgent never takes a background agent's launch as the step, before or after a stop", () => {
  const launch = { kind: "agent", status: "running", background: true, summary: "Agent (workbench-dev-team:holmes): Final suite run herdr-extensions" };
  const answered = { kind: "question", status: "answered", summary: "Who runs the full test suite before the push?" };
  const asked = ask("p1", "When I submit images", "2026-11-29T00:30:51.000Z");
  assert.equal(leadAgent([turn(asked, [answered, launch])], stat, "working").doing, "Who runs the full test suite before the push?");
  assert.equal(leadAgent([turn(asked, [launch])], stat, "working").doing, "");
  assert.equal(leadAgent([{ ...turn(asked, [answered, launch]), stopped: 3 }], stat, "working").doing, "");
  assert.equal(leadAgent([{ ...turn(asked, [bash, launch]), stopped: 3 }], stat, "working").doing, "Bash: run the tests");
  const foreground = { ...launch, background: undefined, summary: "Agent (helper): Inline job" };
  assert.equal(leadAgent([turn(asked, [answered, foreground])], stat, "working").doing, "Agent (helper): Inline job");
});

test("leadAgent counts its time from Mike's prompt, or from when Claude last woke if that came later", () => {
  const asked = ask("p1", "When I submit images", "2026-11-29T00:30:51.000Z");
  const woke = Date.parse("2026-11-29T11:42:53.000Z");
  assert.equal(leadAgent([turn(asked, [bash])], { ...stat, woke }, "working").started, woke);
  assert.equal(leadAgent([turn(asked, [bash])], { ...stat, woke: Date.parse("2026-11-29T00:00:00.000Z") }, "working").started, Date.parse("2026-11-29T00:30:51.000Z"));
  assert.equal(leadAgent([turn(asked, [bash])], stat, "working").started, Date.parse("2026-11-29T00:30:51.000Z"));
  assert.equal(leadAgent([turn(null, [bash])], { ...stat, woke }, "working").started, woke);
  assert.equal(leadAgent([turn(null, [bash])], { ...stat, woke: "soon" }, "working").started, null);
  assert.equal(leadAgent([turn(asked, [bash])], { ...stat, woke }, "idle").started, woke);
});

const watson = (id, extra = {}) => ({ agentId: id, status: "running", type: "workbench-dev-team:watson", description: `Task ${id}`, depth: 1, doing: "", command: false, ...extra });
const command = (id, extra = {}) => ({ agentId: id, status: "running", type: "Bash", description: `Run ${id}`, depth: 1, doing: "", command: true, ...extra });
const between = (agents, extra = {}) => liveLine({ state: "running", mainTurn: false, ended: false, agents, ...extra });

const has = (text, ...parts) => parts.every((part) => text.includes(part));

test("liveLine names a running background agent and its step once the main turn is over, and its task while it has no step", () => {
  assert.ok(has(between([watson("a1", { doing: "running the Request model tests" })]), "watson", "running the Request model tests"));
  assert.ok(has(between([watson("a1")]), "watson", "Task a1"), "with no step the line shows the task");
  const bare = between([watson("a1", { description: "" })]);
  assert.ok(bare.endsWith("watson"), `nothing follows the name of an agent with no task and no step: ${bare}`);
  const waiting = between([watson("a1", { doing: "reading", waiting: "waiting for approval" })]);
  assert.ok(waiting.includes("waiting for approval") && !waiting.includes("reading"), "an agent's wait comes before its step");
  assert.ok(has(between([watson("a1", { doing: "running" })], { state: "requires_action" }), "watson", "running"));
});

test("liveLine stays short with several background agents, naming the first and its step and none of the others", () => {
  const one = between([watson("a1", { doing: "testing" })]);
  const several = between([watson("a1", { doing: "testing" }), watson("a2", { type: "workbench-dev-team:holmes", doing: "reviewing" }), watson("a3", { doing: "reading" })]);
  assert.ok(has(several, "watson", "testing"), several);
  for (const other of ["holmes", "reviewing", "reading", "Task a2", "Task a3"]) assert.ok(!several.includes(other), other);
  assert.notEqual(several, one, "several agents read differently from one");
  const two = between([watson("a1", { doing: "testing" }), watson("a2", { doing: "reviewing" })]);
  const three = between([watson("a1", { doing: "testing" }), watson("a2", { doing: "reviewing" }), watson("a3", { doing: "reading" })]);
  assert.ok(has(two, "watson", "testing") && has(three, "watson", "testing"), `${two} / ${three}`);
  assert.notEqual(three, two, "three agents read differently from two");
});

test("liveLine names the agent, not the commands it or the main agent started, and a command only when no agent runs", () => {
  const agent = between([watson("a1", { doing: "testing" })]);
  assert.equal(between([watson("a1", { doing: "testing" }), command("b1"), command("b2", { depth: 2 })]), agent, "commands add nothing beside an agent");
  const suite = between([command("b1", { description: "Run the suite" })]);
  assert.ok(suite.includes("Run the suite"), suite);
  const two = between([command("b1", { description: "Run the suite" }), command("b2", { description: "Watch the log" })]);
  assert.ok(two.includes("Run the suite") && !two.includes("Watch the log"), two);
  assert.notEqual(two, suite, "several commands read differently from one");
  const three = between([command("b1", { description: "Run the suite" }), command("b2", { description: "Watch the log" }), command("b3", { description: "Serve the docs" })]);
  assert.ok(three.includes("Run the suite"), three);
  assert.notEqual(three, two, "three commands read differently from two");
  assert.equal(between([watson("a1", { status: "done" }), command("b1", { description: "Run the suite" })]), suite, "an ended agent leaves the line to the command");
});

test("liveLine counts only the outermost agents, so a sub-agent's own sub-agent adds nothing", () => {
  assert.equal(between([watson("a1", { doing: "testing" }), watson("a2", { depth: 2, doing: "nested" })]), between([watson("a1", { doing: "testing" })]));
  const deeper = between([watson("a2", { depth: 2, doing: "nested" }), watson("a3", { depth: 3, doing: "deepest" })]);
  assert.equal(deeper, between([watson("a2", { depth: 2, doing: "nested" })]));
  assert.ok(deeper.includes("nested") && !deeper.includes("deepest"), deeper);
});

test("liveLine cuts a long step to the step length", () => {
  const text = between([watson("a1", { doing: "x".repeat(STEP_LENGTH * 2) })]);
  assert.ok(text.includes("x".repeat(STEP_LENGTH - 1)) && !text.includes("x".repeat(STEP_LENGTH)), text);
});

test("liveLine draws nothing during a main turn, with a host that writes no main_turn, in an ended chat, while idle, or with no background work running", () => {
  const agents = [watson("a1", { doing: "testing" })];
  assert.ok(has(between(agents), "watson", "testing"), "the same agents draw a line between turns");
  for (const mainTurn of [true, undefined, null, 0, "false"]) assert.equal(between(agents, { mainTurn }), "", `main_turn ${String(mainTurn)}`);
  assert.equal(between(agents, { ended: true }), "");
  for (const state of ["idle", undefined, "stopped"]) assert.equal(between(agents, { state }), "", `session_state ${String(state)}`);
  assert.equal(between([]), "");
  assert.equal(between(undefined), "");
  assert.equal(between([watson("a1", { status: "done" }), command("b1", { status: "error" })]), "");
});
