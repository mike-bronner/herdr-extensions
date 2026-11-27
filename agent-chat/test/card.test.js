import { test } from "node:test";
import assert from "node:assert/strict";
import { after, alertFor, answerDoc, answerOf, beatDoc, cardKey, cardStep, chatPane, freshState, listed, ownPane, panelId, paneShown, questionsTouched, readQuestion, stopOf, stops, typed, withoutCards } from "../mods/agent-chat/card.js";

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] };
const many = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] };

const doc = (extra = {}) => ({ protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 100, expires_at: 10000, pid: 4, questions: [pick, many], ...extra });
const card = readQuestion(doc(), "toolu_1.json", "t1", 500);

test("a well-formed question for the panel's terminal reads as a card with every field the card shows", () => {
  assert.deepEqual(card, {
    id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 100,
    questions: [
      { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] },
      { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] },
    ],
  });
  const bare = readQuestion(doc({ questions: [{ question: "Go?", options: [{ label: "Yes" }] }] }), "toolu_1.json", "t1", 500);
  assert.deepEqual(bare.questions, [{ question: "Go?", header: "", multiSelect: false, options: [{ label: "Yes", description: "" }] }]);
});

test("a question for another terminal, under another file name, expired or malformed reads as no card", () => {
  const read = (d, name = "toolu_1.json", now = 500) => readQuestion(d, name, "t1", now);
  assert.equal(read(doc({ terminal: "t2" })), null);
  assert.equal(read(doc(), "toolu_2.json"), null);
  assert.equal(read(doc({ id: "../x" }), "../x.json"), null);
  assert.equal(read(doc(), "toolu_1.json", 10000), null);
  assert.equal(read(doc({ protocol: 2 })), null);
  assert.equal(read(doc({ session_id: "" })), null);
  assert.equal(read(doc({ session_id: 5 })), null);
  assert.equal(read(doc({ asked_at: "x" })), null);
  assert.equal(read(doc({ expires_at: undefined })), null);
  assert.equal(read(doc({ questions: [] })), null);
  assert.equal(read(doc({ questions: "x" })), null);
  assert.equal(read(doc({ questions: [pick, pick] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, question: "" }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, header: 4 }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, options: "x" }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, options: [{ label: "" }] }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, options: [{ label: "A", description: 3 }] }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, options: [{ label: "A", preview: {} }] }] })), null);
  assert.equal(read(doc({ questions: [{ ...pick, options: [null] }] })), null);
  assert.equal(read(null), null);
});

test("the card's stops run through each question's options and its own answer, then send and back", () => {
  assert.deepEqual(stops(card), [
    { q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true },
    { q: 1, option: 0 }, { q: 1, option: 1 }, { q: 1, option: 2 }, { q: 1, other: true },
    { submit: true }, { back: true },
  ]);
  assert.equal(stopOf(card, { q: 1, other: true }), 6);
  assert.equal(stopOf(card, { submit: true }), 7);
  assert.equal(stopOf(card, { back: true }), 8);
  assert.equal(after(card, 0), 3);
  assert.equal(after(card, 1), 7);
});

const run = (state, ...actions) => actions.reduce((acc, action) => cardStep(card, acc.state, action), { state, effect: null });

test("moving stays inside the card, and first and last jump to its ends", () => {
  const start = freshState(card);
  assert.equal(run(start, "prev").state.cursor, 0);
  assert.equal(run(start, "next", "next").state.cursor, 2);
  assert.equal(run(start, "last").state.cursor, 8);
  assert.equal(run(start, "last", "next").state.cursor, 8);
  assert.equal(run({ ...start, cursor: 5 }, "first").state.cursor, 0);
});

test("Enter on a single-select option picks it and moves to the next question; Space picks it in place", () => {
  const chosen = run({ ...freshState(card), cursor: 1 }, "choose").state;
  assert.deepEqual([chosen.picks[0], chosen.cursor], [[1], 3]);
  const spaced = run({ ...freshState(card), cursor: 1 }, "toggle").state;
  assert.deepEqual([spaced.picks[0], spaced.cursor], [[1], 1]);
  const switched = run({ ...chosen, cursor: 0 }, "toggle").state;
  assert.deepEqual(switched.picks[0], [0]);
});

test("a multi-select option toggles on and off in place with Space or Enter", () => {
  const on = run({ ...freshState(card), cursor: 5 }, "toggle", "prev", "prev", "choose").state;
  assert.deepEqual([on.picks[1], on.cursor], [[2, 0], 3]);
  const off = run(on, "toggle").state;
  assert.deepEqual(off.picks[1], [2]);
});

test("the last question's single-select choice moves on to Send", () => {
  const single = readQuestion(doc({ questions: [pick] }), "toolu_1.json", "t1", 500);
  const out = cardStep(single, freshState(single), "choose");
  assert.equal(out.state.cursor, stopOf(single, { submit: true }));
});

test("the answer stop asks for typing, back asks to send the question to the terminal, Esc and Tab ask for the chat", () => {
  assert.equal(run({ ...freshState(card), cursor: 2 }, "choose").effect, "type");
  assert.equal(run({ ...freshState(card), cursor: 6 }, "toggle").effect, "type");
  assert.equal(run({ ...freshState(card), cursor: 8 }, "choose").effect, "back");
  assert.equal(run(freshState(card), "feed").effect, "feed");
});

test("Send with a question left unanswered moves to that question instead of sending", () => {
  const half = { ...freshState(card), picks: [[0], []], cursor: 7 };
  const out = cardStep(card, half, "choose");
  assert.deepEqual([out.effect, out.state.cursor], [null, 3]);
  const none = cardStep(card, { ...freshState(card), cursor: 7 }, "choose");
  assert.deepEqual([none.effect, none.state.cursor], [null, 0]);
  const full = cardStep(card, { ...half, picks: [[0], [1]] }, "choose");
  assert.equal(full.effect, "send");
});

test("a card that is sending ignores every action", () => {
  const sending = { ...freshState(card), sending: true, cursor: 7, picks: [[0], [1]] };
  for (const action of ["next", "choose", "toggle", "feed"]) assert.deepEqual(cardStep(card, sending, action), { state: sending, effect: null });
});

test("answers hold each question's exact text: a label, labels in option order joined by comma and space, or the typed text", () => {
  const state = { ...freshState(card), picks: [[1], [2, 0]] };
  assert.deepEqual(answerOf(card, state), { "Which framework?": "Vue", "Which checks?": "Lint, Tests" });
  const typedIn = { ...state, texts: ["Explain the trade-offs first", ""] , picks: [[], [2]] };
  assert.deepEqual(answerOf(card, typedIn), { "Which framework?": "Explain the trade-offs first", "Which checks?": "Tests" });
  const both = { ...state, texts: ["", "  and the e2e run"] };
  assert.deepEqual(answerOf(card, both), { "Which framework?": "Vue", "Which checks?": "Lint, Tests,   and the e2e run" });
  const textOnly = { ...state, picks: [[0], []], texts: ["", "Only smoke tests"] };
  assert.equal(answerOf(card, textOnly)["Which checks?"], "Only smoke tests");
});

test("an unanswered question or a blank typed answer leaves the card with no answer", () => {
  assert.equal(answerOf(card, freshState(card)), null);
  assert.equal(answerOf(card, { ...freshState(card), picks: [[0], []] }), null);
  assert.equal(answerOf(card, { ...freshState(card), picks: [[], [0]], texts: ["   ", ""] }), null);
});

test("typing a single-select answer clears its pick, and picking clears the typed text; multi-select keeps both", () => {
  const picked = { ...freshState(card), picks: [[1], [0]] };
  const typedSingle = typed(card, picked, 0, "Neither");
  assert.deepEqual([typedSingle.picks[0], typedSingle.texts[0]], [[], "Neither"]);
  assert.deepEqual(typed(card, picked, 0, "  ").picks[0], [1]);
  const typedMulti = typed(card, picked, 1, "More");
  assert.deepEqual([typedMulti.picks[1], typedMulti.texts[1]], [[0], "More"]);
  const repicked = run({ ...typedSingle, cursor: 0 }, "toggle").state;
  assert.deepEqual([repicked.picks[0], repicked.texts[0]], [[0], ""]);
});

test("card keys map j, k, arrows, Home, End, Space, Enter, Esc and Tab, and refuse modified keys", () => {
  const key = (k, modifiers = {}) => cardKey({ key: k, modifiers });
  assert.deepEqual(["j", "down", "k", "up", "home", "end", "space", "enter", "escape", "tab"].map((k) => key(k)), ["next", "next", "prev", "prev", "first", "last", "toggle", "choose", "feed", "feed"]);
  assert.equal(key("x"), null);
  for (const mod of ["control", "alt", "platform", "function", "shift"]) assert.equal(key("enter", { [mod]: true }), null);
  assert.equal(cardKey(null), null);
});

test("the answer document echoes the question's id, terminal and session", () => {
  assert.deepEqual(answerDoc(card, { "Which framework?": "React" }), { protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-1", answers: { "Which framework?": "React" } });
  assert.deepEqual(beatDoc("t1", new Set(["a", "b"]), 9), { protocol: 1, terminal: "t1", at: 9, showing: ["a", "b"] });
});

const spaces = [{ active: false, tabs: [{ id: "x1", active: true }] }, { active: true, tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }] }];
const panes = [
  { pane: "p1", terminal: "t1", tab: "tab1" },
  { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" },
  { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" },
  { pane: "chat3", terminal: null, mod: "agent-chat", tab: "x1" },
  { pane: "view", terminal: null, mod: "viewer", tab: "tab1" },
];

test("a chat pane is on screen only in the shown tab of the shown space, and not behind another pane's zoom", () => {
  assert.equal(paneShown(panes, spaces, "chat1"), true);
  assert.equal(paneShown(panes, spaces, "chat2"), false);
  assert.equal(paneShown(panes, spaces, "chat3"), false);
  assert.equal(paneShown(panes, spaces, "view"), false);
  assert.equal(paneShown(panes, spaces, null), false);
  assert.equal(paneShown(panes, spaces, "gone"), false);
  assert.equal(paneShown(panes.map((p) => (p.pane === "p1" ? { ...p, zoomed: true } : p)), spaces, "chat1"), false);
  assert.equal(paneShown(panes.map((p) => (p.pane === "chat1" ? { ...p, zoomed: true } : p)), spaces, "chat1"), true);
  assert.equal(paneShown(panes, [], "chat1"), false);
  assert.equal(paneShown(null, null, "chat1"), false);
});

test("a panel knows its pane only when it is the one chat pane in the shown tab, or the pane is a chat pane", () => {
  assert.equal(ownPane(panes, spaces), "chat1");
  assert.equal(ownPane([...panes, { pane: "chat4", mod: "agent-chat", tab: "tab1" }], spaces), null);
  assert.equal(ownPane(panes, []), null);
  assert.equal(chatPane(panes, "chat2"), "chat2");
  assert.equal(chatPane(panes, "p1"), null);
  assert.equal(chatPane(panes, undefined), null);
});

test("question changes are told from the chat panel's own beat and answer writes", () => {
  const bridge = "/h/agent-chat";
  assert.equal(questionsTouched([`${bridge}/questions/toolu_1.json`], bridge), true);
  assert.equal(questionsTouched([`${bridge}/questions`], bridge), true);
  assert.equal(questionsTouched([bridge], bridge), true);
  assert.equal(questionsTouched(["/h"], bridge), true);
  assert.equal(questionsTouched(null, bridge), true);
  assert.equal(questionsTouched([`${bridge}/panels/t1/p.json`, `${bridge}/answers/toolu_1.json`], bridge), false);
  assert.equal(questionsTouched([`${bridge}/questionsX/a.json`], bridge), false);
});

test("a panel id is a plain name", () => {
  assert.match(panelId(Date.now(), 0.5), /^[A-Za-z0-9_-]{1,128}$/);
  assert.notEqual(panelId(1, 0.1), panelId(1, 0.2));
});

test("with the window visible only drawn cards are listed; with it hidden every loaded card is", () => {
  const cards = [{ id: "a" }, { id: "b" }];
  assert.deepEqual(listed(cards, new Set(["b", "gone"]), { visible: true }), ["b"]);
  assert.deepEqual(listed(cards, new Set(["b"]), { visible: false }), ["a", "b"]);
});

test("an alert plays the blocked sound, toasts unless Mike is looking, and stays quiet when Herdr already shows the agent blocked", () => {
  const ask = { terminal: "t1" };
  assert.deepEqual(alertFor(ask, [], { visible: false, active: false }), { sound: true, toast: true });
  assert.deepEqual(alertFor(ask, [], { visible: true, active: false }), { sound: true, toast: true });
  assert.deepEqual(alertFor(ask, [], { visible: true, active: true }), { sound: true, toast: false });
  assert.deepEqual(alertFor(ask, [{ address: "t1", status: "blocked" }], { visible: false }), { sound: false, toast: false });
  assert.deepEqual(alertFor(ask, [{ address: "t2", status: "blocked" }, { address: "t1", status: "working" }], { visible: false }), { sound: true, toast: true });
});

test("withoutCards drops the transcript row of each question that has an open card, at any depth, and keeps every other row", () => {
  const row = (id, kind, key = id) => ({ key, item: { id, kind } });
  const list = [row("toolu_1", "question"), row("toolu_2", "question"), row("t-bash", "tool"), row("toolu_3", "question", "ag-1/toolu_3")];
  const cards = [{ id: "toolu_1" }, { id: "toolu_3" }, { id: "t-bash" }];
  assert.deepEqual(withoutCards(list, cards).map((r) => r.key), ["toolu_2", "t-bash"]);
  assert.deepEqual(withoutCards(list, []).map((r) => r.key), ["toolu_1", "toolu_2", "t-bash", "ag-1/toolu_3"]);
});
