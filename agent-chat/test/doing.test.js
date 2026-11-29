import { test } from "node:test";
import assert from "node:assert/strict";
import { LEAD_ID, leadAgent } from "../mods/agent-chat/doing.js";

const turn = (prompt, items) => ({ id: prompt?.id ?? "start", prompt, items: prompt ? [prompt, ...items] : items });
const ask = (id, summary, timestamp, extra = {}) => ({ id, kind: "prompt", summary, timestamp, ...extra });
const bash = { kind: "tool", status: "running", summary: "Bash: run the tests" };
const stat = { last: Date.parse("2026-11-27T12:00:30.000Z"), tokens: 42000 };

test("leadAgent makes the main agent a running entry with its step while Herdr shows it working or blocked", () => {
  const turns = [turn(ask("p1", "Old ask", "2026-11-27T11:00:00.000Z"), []), turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  for (const status of ["working", "blocked"]) {
    assert.deepEqual(leadAgent(turns, stat, status), {
      agentId: LEAD_ID, status: "running", type: "Claude", description: "Fix the build", depth: 1,
      started: Date.parse("2026-11-27T12:00:00.000Z"), last: stat.last, tokens: 42000, doing: "Bash: run the tests",
    }, status);
  }
});

test("leadAgent marks the main agent done with no step once Herdr shows it idle, done or unknown", () => {
  const turns = [turn(ask("p2", "Fix the build", "2026-11-27T12:00:00.000Z"), [bash])];
  for (const status of ["idle", "done", undefined]) {
    const lead = leadAgent(turns, stat, status);
    assert.deepEqual([lead.status, lead.doing, lead.description], ["done", "", "Fix the build"], String(status));
  }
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
