import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIRM_MS, answerCommand, askerOf, cancelCommand, cardOf, createRequests } from "../mods/agent-chat/requests.js";
import { LOST_MS } from "../mods/agent-chat/source.js";
import { answerOf, cardStep, freshState, stops, typed } from "../mods/agent-chat/card.js";

const FROM = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const cmd = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const meta = (n) => ({ id: cmd(n), from: FROM, at: 1795430400000 + n });

const wire = readFileSync(new URL("./fixtures/stream/ask.wire.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const asked = wire.find((line) => line.msg?.request?.subtype === "can_use_tool").msg;

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive" }] };
const many = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types" }, { label: "Tests", description: "Unit" }] };

const request = (id, extra = {}) => ({
  request_id: id, type: "question", tool_name: "AskUserQuestion", display_name: "AskUserQuestion",
  input: { questions: [pick, many] }, description: null, suggestions: null, blocked_path: null,
  tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null, decision_reason_type: null, ...extra,
});
const line = (seq, kind, extra = {}) => ({ seq, at: 2000 + seq, kind, ...extra });
const ids = (store) => store.cards().map((card) => card.id);

test("a recorded AskUserQuestion request reads as a question card with its questions, keyed by the host's request id", () => {
  const { request_id, request: sdk } = asked;
  const card = cardOf({ request_id, type: "question", tool_name: sdk.tool_name, input: sdk.input, tool_use_id: sdk.tool_use_id, parent_tool_use_id: null, agent_id: null, seq: 30 });
  assert.deepEqual(card, {
    id: request_id, request_id, kind: "question", tool_name: "AskUserQuestion", tool_use_id: "toolu_01AdF2gwtsikxrxnhaGKZhZX",
    agent_id: null, parent_tool_use_id: null, stub: false, unreadable: false,
    questions: [{ question: "Which color do you prefer?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "You prefer red." }, { label: "Blue", description: "You prefer blue." }] }],
  });
});

test("a multi-select question keeps multiSelect, and every question offers its own text, so the answer can be labels, free text or both", () => {
  const card = cardOf(request("r1"));
  assert.deepEqual(card.questions.map((q) => q.multiSelect), [false, true]);
  assert.ok(stops(card, 1).some((stop) => stop.q === 1 && stop.other), "a multi-select question offers its own text");
  assert.ok(stops(card, 0).some((stop) => stop.q === 0 && stop.other), "a single-choice question offers its own text");
  let state = freshState(card);
  state = { ...state, picks: [[1], [0, 2]] };
  state = typed(card, state, 1, "Fuzz");
  assert.deepEqual(answerOf(card, state), { "Which framework?": "Vue", "Which checks?": "Lint, Tests, Fuzz" });
  assert.deepEqual(answerOf(card, typed(card, { ...state, picks: [[], [0]] }, 0, "Svelte")), { "Which framework?": "Svelte", "Which checks?": "Lint, Fuzz" });
});

test("a host question card offers Cancel but never Answer in terminal", () => {
  const one = cardOf(request("r1", { input: { questions: [pick] } }));
  assert.deepEqual(stops(one).filter((stop) => !("option" in stop) && !stop.other), [{ cancel: true }]);
  const two = cardOf(request("r2"));
  for (let tab = 0; tab <= 1; tab += 1) assert.ok(!stops(two, tab).some((stop) => stop.back), `tab ${tab}`);
});

test("a stub, a dropped line, an input cut, or malformed questions read as an unreadable card that offers Cancel only", () => {
  const cases = [
    { request_id: "s1", type: "question", tool_name: "AskUserQuestion", tool_use_id: "toolu_s1", agent_id: null, seq: 9, stub: true },
    request("d1", { input: undefined, dropped: true }),
    request("c1", { cut: ["input.questions.0.question"] }),
    request("m1", { input: { questions: [{ question: "No options" }] } }),
    request("m2", { input: { questions: [pick, pick] } }),
    request("m3", { input: { questions: [] } }),
    request("m4", { input: "text" }),
  ];
  for (const entry of cases) {
    const card = cardOf(entry);
    assert.equal(card.unreadable, true, entry.request_id);
    assert.deepEqual(card.questions, [], entry.request_id);
    assert.deepEqual(stops(card), [{ cancel: true }], entry.request_id);
    assert.equal(cardStep(card, freshState(card), "choose").effect, "cancel", entry.request_id);
  }
  assert.equal(cardOf(request("ok", { cut: ["description"] })).unreadable, false, "a cut outside the input leaves the card readable");
});

test("a permission request reads as a permission card, and a request with no id or an unknown type reads as none", () => {
  const card = cardOf({ request_id: "p1", type: "permission", tool_name: "Bash", input: { command: "ls" }, tool_use_id: "toolu_p", agent_id: null });
  assert.deepEqual([card.kind, card.tool_name, card.unreadable], ["permission", "Bash", false]);
  assert.equal(cardOf(request("")), null);
  assert.equal(cardOf(request("x", { type: "other" })), null);
  assert.equal(cardOf(null), null);
});

test("an answer is the host's answer command with the answers map and no behavior, and a cancel is a deny", () => {
  const card = cardOf(request("r1"));
  const answers = { "Which framework?": "Vue", "Which checks?": "Lint, Tests" };
  assert.deepEqual(answerCommand(card, answers, meta(1)), { protocol: 1, id: cmd(1), from: FROM, at: 1795430400001, cmd: "answer", request_id: "r1", answers });
  assert.deepEqual(cancelCommand(card, meta(2)), { protocol: 1, id: cmd(2), from: FROM, at: 1795430400002, cmd: "answer", request_id: "r1", behavior: "deny" });
});

test("a sub-agent's question names the agent that asked, from the agents the stream knows", () => {
  const agents = [{ agentId: "a910", type: "workbench-dev-team:watson", description: "Fix the parser" }, { agentId: "other", type: "Explore", description: "Look" }];
  assert.equal(askerOf(cardOf(request("r1")), agents), null, "the main session's question has no asker");
  assert.deepEqual(askerOf(cardOf(request("r2", { agent_id: "a910", parent_tool_use_id: "toolu_agent" })), agents), { type: "watson", description: "Fix the parser" });
  assert.deepEqual(askerOf(cardOf(request("r3", { agent_id: "unknown", parent_tool_use_id: "toolu_agent" })), agents), { type: "", description: "" }, "an agent the stream does not know still reads as a sub-agent");
  assert.deepEqual(askerOf(cardOf(request("r4", { parent_tool_use_id: "toolu_agent" })), agents), { type: "", description: "" }, "a parent call with no agent id still reads as a sub-agent");
});

test("the requests in the first state.json after attach draw open cards, and later state reads change nothing", () => {
  const store = createRequests();
  assert.equal(store.state({ beat_at: 5000, requests: [{ ...request("r1"), seq: 3 }, { ...request("r2"), seq: 4 }, { request_id: "bad" }] }), true);
  assert.deepEqual(ids(store), ["r1", "r2"]);
  assert.equal(store.state({ beat_at: 7000, requests: [] }), false);
  assert.deepEqual(ids(store), ["r1", "r2"]);
});

test("a request line opens a card, but a line written before the attach state that the state does not list was closed already", () => {
  const store = createRequests();
  store.state({ beat_at: 5000, requests: [{ ...request("open"), seq: 3 }] });
  store.line({ seq: 2, at: 4000, kind: "request", ...request("old") });
  store.line({ seq: 3, at: 4500, kind: "request", ...request("open") });
  store.line({ seq: 4, at: 4600, kind: "answered", request_id: "old", behavior: "allow", by: cmd(9) });
  store.line({ seq: 5, at: 5000, kind: "request", ...request("same-ms") });
  store.line({ seq: 6, at: 6000, kind: "request", ...request("new") });
  store.line({ seq: 7, kind: "request", ...request("untimed") });
  assert.deepEqual(ids(store), ["open", "same-ms", "new", "untimed"]);
});

test("with no beat_at in the attach state, every request line opens a card", () => {
  const store = createRequests();
  store.state({ requests: [] });
  store.line({ seq: 1, at: 1, kind: "request", ...request("r1") });
  assert.deepEqual(ids(store), ["r1"]);
});

test("a stub from state.json is filled from its request line, and a second request line for an open card changes nothing", () => {
  const store = createRequests();
  store.state({ beat_at: 5000, requests: [{ request_id: "r1", type: "question", tool_name: "AskUserQuestion", tool_use_id: "toolu_r1", agent_id: null, seq: 3, stub: true }] });
  assert.equal(store.cards()[0].unreadable, true);
  store.line({ seq: 3, at: 1000, kind: "request", ...request("r1") });
  const [filled] = store.cards();
  assert.deepEqual([filled.unreadable, filled.questions.length], [false, 2]);
  store.line({ seq: 3, at: 1000, kind: "request", ...request("r1", { input: { questions: [pick] } }) });
  assert.equal(store.cards()[0], filled);
});

test("a known request that closed is not opened again by a replayed request line", () => {
  const store = createRequests();
  store.state({ beat_at: 5000, requests: [{ ...request("r1"), seq: 3 }] });
  store.line(line(4, "cancelled", { request_id: "r1", reason: "withdrawn" }));
  store.line({ seq: 3, at: 9000, kind: "request", ...request("r1") });
  assert.deepEqual(ids(store), []);
});

test("an answered line for this pane's own command closes the card as answered, for an answer and for a cancel", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1"), request("r2")] });
  const card = (id) => store.cards().find((c) => c.id === id);
  const answer = answerCommand(card("r1"), { "Which framework?": "Vue", "Which checks?": "Lint" }, meta(1));
  const cancel = cancelCommand(card("r2"), meta(2));
  store.sent(answer);
  store.sent(cancel);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "answered" }]);
  assert.deepEqual(store.line(line(6, "answered", { request_id: "r2", behavior: "deny", by: cmd(2) })), [{ request_id: "r2", closed: "answered" }]);
  assert.deepEqual(store.line(line(7, "ack", { cmd_id: cmd(1), cmd: "answer", ok: true, result: {} })), []);
  assert.deepEqual(ids(store), []);
});

test("another pane's answer closes the card as lost while this pane's answer is on its way, and as answered elsewhere otherwise", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1"), request("r2")] });
  store.sent(answerCommand(store.cards()[0], {}, meta(1)));
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(8) })), [{ request_id: "r1", closed: "lost" }]);
  assert.deepEqual(store.line(line(6, "ack", { cmd_id: cmd(1), cmd: "answer", ok: false, error: "already-answered" })), [], "the late refusal finds no card");
  assert.deepEqual(store.line(line(7, "answered", { request_id: "r2", behavior: "allow", by: cmd(9) })), [{ request_id: "r2", closed: "elsewhere" }]);
  assert.deepEqual(store.line(line(8, "answered", { request_id: "r2", behavior: "allow", by: cmd(9) })), [], "a second close of one card reports nothing");
});

test("a send that failed is no longer on its way, so another pane's answer then closes the card as answered elsewhere", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  const command = answerCommand(store.cards()[0], {}, meta(1));
  store.sent(command);
  store.failed(command);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(8) })), [{ request_id: "r1", closed: "elsewhere" }]);
});

test("a cancelled line closes the card as withdrawn or as host-ended", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1"), request("r2")] });
  assert.deepEqual(store.line(line(5, "cancelled", { request_id: "r1", reason: "withdrawn" })), [{ request_id: "r1", closed: "withdrawn" }]);
  assert.deepEqual(store.line(line(6, "cancelled", { request_id: "r2", reason: "host-ended" })), [{ request_id: "r2", closed: "host-ended" }]);
  assert.deepEqual(ids(store), []);
});

test("a refusal of this pane's answer that says the request closed closes the card, and any other refusal keeps it open", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: ["r1", "r2", "r3", "r4"].map((id) => request(id)) });
  const send = (id, n) => store.sent(cancelCommand(store.cards().find((c) => c.id === id), meta(n)));
  send("r1", 1);
  send("r2", 2);
  send("r3", 3);
  send("r4", 4);
  const ack = (n, error) => store.line(line(10 + n, "ack", { cmd_id: cmd(n), cmd: "answer", ok: false, error }));
  assert.deepEqual(ack(1, "already-answered"), [{ request_id: "r1", closed: "lost" }]);
  assert.deepEqual(ack(2, "withdrawn"), [{ request_id: "r2", closed: "withdrawn" }]);
  assert.deepEqual(ack(3, "unknown-request"), [{ request_id: "r3", closed: "unknown" }]);
  assert.deepEqual(ack(4, "bad-answer"), [{ request_id: "r4", refused: "bad-answer" }]);
  assert.deepEqual(ids(store), ["r4"]);
  assert.deepEqual(store.line(line(30, "ack", { cmd_id: cmd(4), cmd: "answer", ok: false, error: "bad-answer" })), [], "a second ack line for one command reports once");
});

test("an ack for a command this pane did not send changes nothing", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  assert.deepEqual(store.line(line(5, "ack", { cmd_id: cmd(7), cmd: "answer", ok: false, error: "withdrawn" })), []);
  assert.deepEqual(ids(store), ["r1"]);
});

test("the end of the host drops every card, and a reset takes the next state.json as a fresh attach", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  store.end();
  assert.deepEqual(ids(store), []);
  assert.equal(store.state({ beat_at: 2, requests: [request("r2")] }), false);
  store.reset();
  assert.equal(store.state({ beat_at: 3, requests: [request("r3")] }), true);
  assert.deepEqual(ids(store), ["r3"]);
  assert.equal(store.isOpen("r3"), true);
});

test("a reset within the same run keeps this pane's answers on their way, so the answered line still reads as its own", () => {
  const store = createRequests();
  store.state({ run: 1, beat_at: 1, requests: [request("r1")] });
  const command = answerCommand(store.cards()[0], { "Which framework?": "Vue", "Which checks?": "Lint" }, meta(1));
  store.sent(command);
  store.reset();
  assert.deepEqual(ids(store), []);
  assert.equal(store.pending(command), true);
  store.state({ run: 1, beat_at: 2, requests: [request("r1")] });
  assert.equal(store.waiting("r1"), true);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "answered" }]);
});

test("a new run, a request the reread no longer lists, and the end of the host each drop this pane's answers on their way", () => {
  const store = createRequests();
  store.state({ run: 1, beat_at: 1, requests: [request("r1"), request("r2")] });
  const first = answerCommand(store.cards()[0], {}, meta(1));
  const second = cancelCommand(store.cards()[1], meta(2));
  store.sent(first);
  store.sent(second);
  store.reset();
  store.state({ run: 1, beat_at: 2, requests: [request("r1")] });
  assert.deepEqual([store.pending(first), store.pending(second)], [true, false]);
  store.reset();
  store.state({ run: 2, beat_at: 3, requests: [request("r1")] });
  assert.equal(store.pending(first), false);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "elsewhere" }]);
  const ending = createRequests();
  ending.state({ run: 1, beat_at: 1, requests: [request("r3")] });
  const third = answerCommand(ending.cards()[0], {}, meta(3));
  ending.sent(third);
  ending.end();
  assert.deepEqual([ending.pending(third), ending.waiting("r3")], [false, false]);
});

test("an answer given up on is no longer on its way, but its late answered line still closes the card as answered", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1"), request("r2")] });
  const command = answerCommand(store.cards()[0], {}, meta(1));
  store.sent(command);
  store.stale(command);
  assert.deepEqual([store.pending(command), store.waiting("r1")], [false, false]);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "answered" }]);
  const other = answerCommand(store.cards()[0], {}, meta(2));
  store.stale(other);
  assert.deepEqual(store.line(line(6, "answered", { request_id: "r2", behavior: "allow", by: cmd(2) })), [{ request_id: "r2", closed: "elsewhere" }], "a command never sent is not this pane's");
});

test("a later state.json that no longer lists a request closes its card, as answered when this pane's answer was on its way, and a late line for it changes nothing", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1"), request("r2"), request("r3")] });
  const card = (id) => store.cards().find((c) => c.id === id);
  const sent = answerCommand(card("r1"), {}, meta(1));
  const given = answerCommand(card("r2"), {}, meta(2));
  store.sent(sent);
  store.sent(given);
  store.stale(given);
  assert.deepEqual(store.sync({ beat_at: 2, requests: [request("r3")] }), [{ request_id: "r1", closed: "answered" }, { request_id: "r2", closed: "answered" }]);
  assert.deepEqual([store.pending(sent), store.waiting("r1"), store.isOpen("r1")], [false, false, false]);
  assert.deepEqual(store.sync({ beat_at: 3, requests: [] }), [{ request_id: "r3", closed: "unknown" }]);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), []);
  assert.deepEqual(store.line(line(6, "ack", { cmd_id: cmd(1), cmd: "answer", ok: false, error: "already-answered" })), []);
  store.line({ seq: 7, at: 9000, kind: "request", ...request("r3") });
  assert.deepEqual(ids(store), []);
});

test("a state.json read lists a request that has no card, and it opens as a card that takes an answer", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [] });
  assert.deepEqual(store.sync({ beat_at: 2, requests: [{ ...request("r1"), seq: 4 }] }), []);
  assert.deepEqual(ids(store), ["r1"]);
  const command = answerCommand(store.cards()[0], { "Which framework?": "Vue" }, meta(1));
  store.sent(command);
  assert.equal(store.waiting("r1"), true);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "answered" }]);
});

test("a state.json read fills a stub card from its full entry, and keeps a full card when it lists a stub", () => {
  const store = createRequests();
  const stub = (id) => ({ request_id: id, type: "question", tool_name: "AskUserQuestion", tool_use_id: `toolu_${id}`, agent_id: null, seq: 3, stub: true });
  store.state({ beat_at: 1, requests: [stub("r1"), request("r2")] });
  store.sync({ beat_at: 2, requests: [request("r1"), stub("r2")] });
  assert.deepEqual(store.cards().map((card) => [card.id, card.unreadable]), [["r1", false], ["r2", false]]);
});

test("a state.json read that still lists a request whose closing line was read does not open it again", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  store.line(line(5, "cancelled", { request_id: "r1", reason: "withdrawn" }));
  assert.deepEqual(store.sync({ beat_at: 2, requests: [request("r1")] }), []);
  assert.deepEqual(ids(store), []);
});

test("a card whose request line is newer than a state.json read stays open through it, and closes on a later read that leaves it out", () => {
  const store = createRequests();
  store.state({ beat_at: 1000, requests: [] });
  store.line({ seq: 2, at: 3000, kind: "request", ...request("new") });
  store.line({ seq: 3, at: 2000, kind: "request", ...request("same-ms") });
  store.line({ seq: 4, kind: "request", ...request("untimed") });
  assert.deepEqual(store.sync({ beat_at: 2000, requests: [] }), [{ request_id: "untimed", closed: "unknown" }]);
  assert.deepEqual(ids(store), ["new", "same-ms"]);
  assert.deepEqual(store.sync({ beat_at: 3001, requests: [] }), [{ request_id: "new", closed: "unknown" }, { request_id: "same-ms", closed: "unknown" }]);
});

test("a state.json read changes nothing before the attach state, after the host ended, or for another run", () => {
  const store = createRequests();
  assert.deepEqual(store.sync({ beat_at: 1, requests: [request("r1")] }), []);
  assert.deepEqual(ids(store), []);
  store.state({ run: 1, beat_at: 1, requests: [request("r1")] });
  assert.deepEqual(store.sync({ run: 2, beat_at: 2, requests: [] }), []);
  assert.deepEqual(ids(store), ["r1"]);
  store.end();
  assert.deepEqual(store.sync({ run: 1, beat_at: 3, requests: [request("r2")] }), []);
  assert.deepEqual(ids(store), []);
  store.reset();
  store.state({ run: 1, beat_at: 4, requests: [request("r1")] });
  store.sync({ run: 1, beat_at: 5, requests: [request("r1"), request("r2")] });
  assert.deepEqual(ids(store), ["r1", "r2"]);
});

test("a state.json read with no beat_at keeps a card whose request line it cannot place, and still closes a card it leaves out that came from state.json", () => {
  const store = createRequests();
  store.state({ beat_at: 1000, requests: [request("old")] });
  store.line({ seq: 2, at: 3000, kind: "request", ...request("new") });
  assert.deepEqual(store.sync({ requests: [] }), [{ request_id: "old", closed: "unknown" }]);
  assert.deepEqual(ids(store), ["new"]);
});

test("a card that a state.json read closed comes back when a later read lists it again, and takes an answer", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  assert.deepEqual(store.sync({ beat_at: 2, requests: [] }), [{ request_id: "r1", closed: "unknown" }]);
  assert.deepEqual(store.sync({ beat_at: 3, requests: [request("r1")] }), [{ request_id: "r1", reopened: true }]);
  assert.deepEqual(ids(store), ["r1"]);
  assert.deepEqual(store.sync({ beat_at: 4, requests: [request("r1")] }), [], "a card that is back opens once");
  const command = answerCommand(store.cards()[0], { "Which framework?": "Vue" }, meta(1));
  store.sent(command);
  assert.equal(store.waiting("r1"), true);
  assert.deepEqual(store.line(line(5, "answered", { request_id: "r1", behavior: "allow", by: cmd(1) })), [{ request_id: "r1", closed: "answered" }]);
  assert.deepEqual(store.sync({ beat_at: 6, requests: [request("r1")] }), [], "a card its answered line closed does not come back");
});

test("a card a state.json read closed before a reset opens from the next attach state, and a later read listing it reports no second return", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  assert.deepEqual(store.sync({ beat_at: 2, requests: [] }), [{ request_id: "r1", closed: "unknown" }]);
  store.reset();
  store.state({ beat_at: 3, requests: [request("r1")] });
  assert.deepEqual(ids(store), ["r1"]);
  assert.deepEqual(store.sync({ beat_at: 4, requests: [request("r1")] }), []);
  assert.deepEqual(ids(store), ["r1"]);
});

test("a card that a state.json read closed stays closed once a log line closes its request, or once the pane's own answer closed it", () => {
  for (const kind of ["cancelled", "answered"]) {
    const store = createRequests();
    store.state({ beat_at: 1, requests: [request("r1")] });
    store.sync({ beat_at: 2, requests: [] });
    store.line(line(5, kind, { request_id: "r1", reason: "withdrawn", behavior: "allow", by: cmd(9) }));
    assert.deepEqual(store.sync({ beat_at: 3, requests: [request("r1")] }), [], kind);
    assert.deepEqual(ids(store), [], kind);
  }
  const store = createRequests();
  store.state({ beat_at: 1, requests: [request("r1")] });
  store.sent(answerCommand(store.cards()[0], {}, meta(1)));
  assert.deepEqual(store.sync({ beat_at: 2, requests: [] }), [{ request_id: "r1", closed: "answered" }]);
  assert.deepEqual(store.sync({ beat_at: 3, requests: [request("r1")] }), []);
  assert.deepEqual(ids(store), []);
});

test("a line applied again after its apply was cut off gives the same close or refusal again, so the card still closes or comes back", () => {
  const store = createRequests();
  store.state({ beat_at: 1, requests: ["r1", "r2"].map((id) => request(id)) });
  const one = cancelCommand(store.cards().find((c) => c.id === "r1"), meta(1));
  const two = cancelCommand(store.cards().find((c) => c.id === "r2"), meta(2));
  store.sent(one);
  store.sent(two);
  const answered = line(11, "answered", { request_id: "r1", by: cmd(1) });
  const refused = line(12, "ack", { cmd_id: cmd(2), cmd: "answer", ok: false, error: "bad-answer" });
  const closed = store.line(answered);
  assert.deepEqual(store.line(answered), closed);
  assert.equal(closed[0].closed, "answered");
  const back = store.line(refused);
  assert.deepEqual(store.line(refused), back);
  assert.equal(back[0].refused, "bad-answer");
  assert.deepEqual(store.line(answered), [], "only the last line is given again");
  assert.deepEqual(ids(store), ["r2"]);
});

test("the answer check waits longer than the freeze limit, so a replaced reader reads before the not-confirmed note can come", () => {
  assert.ok(CONFIRM_MS > LOST_MS);
});
