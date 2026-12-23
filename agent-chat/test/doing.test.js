import { test } from "node:test";
import assert from "node:assert/strict";
import { LEAD_ID, crewHeading, leadAgent, liveLine } from "../mods/agent-chat/doing.js";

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

const asked = ask("p9", "Fix the build", "2026-11-27T12:00:00.000Z");
const line = (turns, extra = {}) => liveLine({ mainTurn: true, ended: false, waiting: false, turns, ...extra });
const backgroundAgent = { kind: "agent", status: "running", background: true, summary: "watson: Fix the parser", transcript: [{ kind: "tool", status: "running", summary: "Bash: run the parser tests" }] };

test("liveLine shows a line while the main turn runs and no row of the main agent's own shows a running step, also before the first output", () => {
  assert.ok(line([turn(asked, [])]), "between a sent message and its first output");
  assert.ok(line([]), "before the first turn is read");
  assert.ok(line([turn(asked, [{ ...bash, status: "done" }, { kind: "reply", summary: "Done with that" }])]), "while Claude thinks between steps");
  assert.ok(line([turn(asked, [bash]), turn(ask("p10", "Then this", "2026-11-27T12:01:00.000Z"), [])]), "a running row in an earlier turn is no step of this one");
});

test("liveLine shows no line while a row of the main agent's own shows a running step", () => {
  assert.equal(line([turn(asked, [bash])]), "");
  assert.equal(line([turn(asked, [{ kind: "agent", status: "running", summary: "watson: Fix the parser" }])]), "", "the main agent's own Agent call is its step");
  assert.equal(line([turn(asked, [bash]), turn(ask("p10", "Later", "2026-11-27T12:01:00.000Z", { queued: true }), [])]), "", "a queued message is no turn yet");
});

const waitingMessage = (n, state = "queued") => {
  const prompt = { id: `pending-q${n}`, kind: "prompt", display: "expanded", summary: `Waiting ${n}`, detail: `Waiting ${n}`, pending: { qid: `q${n}`, state } };
  return { id: prompt.id, prompt, items: [prompt] };
};

test("liveLine shows no line while the main agent's tool runs and one or more messages wait in the outbox", () => {
  for (const waiting of [[waitingMessage(1)], [waitingMessage(1), waitingMessage(2, "sending")]]) {
    assert.equal(line([turn(asked, [bash]), ...waiting]), "", `${waiting.length} waiting`);
    assert.ok(line([turn(asked, [{ ...bash, status: "done" }]), ...waiting]), `${waiting.length} waiting, no running row`);
  }
});

test("leadAgent names the running turn's prompt and step while messages wait in the outbox, and takes no entry from waiting messages alone", () => {
  const turns = [turn(ask("p1", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash]), waitingMessage(1), waitingMessage(2)];
  const lead = leadAgent(turns, stat, "working");
  assert.deepEqual([lead.description, lead.doing, lead.started], ["Fix the build", "Bash: run the tests", Date.parse("2026-11-27T12:00:00.000Z")]);
  assert.equal(leadAgent([waitingMessage(1)], stat, "working"), null);
});

test("liveLine counts a row for background work as no running step of the main agent's, and never carries a sub-agent's name or step", () => {
  const text = line([turn(asked, [backgroundAgent])]);
  assert.ok(text, "a background agent's row leaves the main agent's line");
  for (const part of ["watson", "Fix the parser", "Bash", "parser tests"]) assert.ok(!text.includes(part), part);
  assert.equal(line([turn(asked, [{ ...bash, background: true }])]), text);
  assert.equal(line([turn(asked, [backgroundAgent, backgroundAgent])]), text, "several sub-agents read the same as one");
});

test("liveLine shows no line once the main turn is over, with a host that writes no main_turn, while a card waits, or in an ended chat", () => {
  const turns = [turn(asked, [backgroundAgent])];
  assert.ok(line(turns), "the same turns draw a line during the main turn");
  for (const mainTurn of [false, undefined, null, 1, "true"]) assert.equal(line(turns, { mainTurn }), "", `main_turn ${String(mainTurn)}`);
  assert.equal(line(turns, { waiting: true }), "");
  assert.equal(line(turns, { ended: true }), "");
});
