import { test } from "node:test";
import assert from "node:assert/strict";
import { after, answerFor, answerOf, answered, cardKey, cardStep, chatPane, freshState, questionsOf, stopOf, stops, tabbed, toTab, typed, unsentWhy, withoutCards } from "../mods/agent-chat/card.js";

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] };
const many = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] };

const asked = (questions = [pick, many]) => ({ id: "toolu_1", request_id: "toolu_1", kind: "question", questions: questionsOf(questions) });
const card = asked();

test("questionsOf reads every field the card shows, and fills a missing header, description and multiSelect", () => {
  assert.deepEqual(card.questions, [
    { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] },
    { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] },
  ]);
  assert.deepEqual(questionsOf([{ question: "Go?", options: [{ label: "Yes" }] }]), [{ question: "Go?", header: "", multiSelect: false, options: [{ label: "Yes", description: "" }] }]);
});

test("questionsOf refuses an empty, repeated or malformed list", () => {
  for (const list of [[], "x", null, [pick, pick], [{ ...pick, question: "" }], [{ ...pick, header: 4 }], [{ ...pick, options: "x" }], [{ ...pick, options: [{ label: "" }] }], [{ ...pick, options: [{ label: "A", description: 3 }] }], [{ ...pick, options: [{ label: "A", preview: {} }] }], [{ ...pick, options: [null] }]]) assert.equal(questionsOf(list), null, JSON.stringify(list));
});

const single = asked([pick]);
const lone = asked([many]);

test("a one-question card keeps one page of stops: its options, its own answer, then send and cancel", () => {
  assert.equal(tabbed(single), false);
  assert.deepEqual(stops(single), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { submit: true }, { cancel: true }]);
  assert.deepEqual(stops(lone).map((s) => Object.keys(s).filter((k) => k !== "q" && k !== "option").join() || "option"), ["option", "option", "option", "other", "submit", "cancel"]);
  assert.equal(stopOf(single, { submit: true }), 3);
  assert.deepEqual(after(single, freshState(single), 0), { ...freshState(single), cursor: 3 });
  assert.deepEqual(cardStep(single, freshState(single), "right"), { state: freshState(single), effect: null });
  assert.deepEqual(cardStep(single, freshState(single), "left"), { state: freshState(single), effect: null });
});

test("a several-question card has one tab per question and a Submit tab; a multi-select tab adds Next", () => {
  assert.equal(tabbed(card), true);
  assert.deepEqual(freshState(card).tab, 0);
  assert.deepEqual(stops(card, 0), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { cancel: true }]);
  assert.deepEqual(stops(card, 1), [{ q: 1, option: 0 }, { q: 1, option: 1 }, { q: 1, option: 2 }, { q: 1, other: true }, { q: 1, next: true }, { cancel: true }]);
  assert.deepEqual(stops(card, 2), [{ submit: true }, { cancel: true }]);
  assert.equal(stopOf(card, { q: 1, next: true }, 1), 4);
  assert.equal(stopOf(card, { q: 1, other: true }, 1), 3);
  assert.equal(stopOf(card, { submit: true }, 2), 0);
  assert.equal(stopOf(card, { submit: true }, 0), -1);
  assert.equal(stopOf(card, { q: 0, next: true }, 0), -1);
});

const run = (state, ...actions) => actions.reduce((acc, action) => cardStep(card, acc.state, action), { state, effect: null });

test("right and left move one tab at a time, stop at the first tab and at Submit, and put the cursor on the tab's first row", () => {
  const start = freshState(card);
  assert.deepEqual([run(start, "left").state.tab, run(start, "left").state.cursor], [0, 0]);
  const moved = run({ ...start, cursor: 2 }, "right").state;
  assert.deepEqual([moved.tab, moved.cursor], [1, 0]);
  assert.equal(run(start, "right", "right", "right", "right").state.tab, 2);
  assert.equal(run(start, "right", "right", "left").state.tab, 1);
  assert.deepEqual(toTab(card, { ...start, cursor: 3 }, 9), { ...start, tab: 2, cursor: 0 });
  assert.deepEqual(toTab(card, start, -1), { ...start, tab: 0, cursor: 0 });
});

test("moving stays inside the shown tab, and first and last jump to its ends", () => {
  const start = freshState(card);
  assert.equal(run(start, "prev").state.cursor, 0);
  assert.equal(run(start, "next", "next").state.cursor, 2);
  assert.equal(run(start, "last").state.cursor, 3);
  assert.equal(run(start, "last", "next").state.cursor, 3);
  assert.equal(run({ ...start, tab: 1 }, "last").state.cursor, 5);
  assert.equal(run({ ...start, tab: 2 }, "last", "next").state.cursor, 1);
  assert.equal(run({ ...start, cursor: 3 }, "first").state.cursor, 0);
});

test("Enter on a single-select option picks it and moves to the next tab; Space picks it in place", () => {
  const chosen = run({ ...freshState(card), cursor: 1 }, "choose").state;
  assert.deepEqual([chosen.picks[0], chosen.tab, chosen.cursor], [[1], 1, 0]);
  const spaced = run({ ...freshState(card), cursor: 1 }, "toggle").state;
  assert.deepEqual([spaced.picks[0], spaced.tab, spaced.cursor], [[1], 0, 1]);
  const switched = run({ ...chosen, tab: 0, cursor: 0 }, "toggle").state;
  assert.deepEqual(switched.picks[0], [0]);
});

test("the last question's single-select choice moves on to the Submit tab", () => {
  const last = asked([many, pick]);
  const out = cardStep(last, { ...freshState(last), tab: 1 }, "choose");
  assert.deepEqual([out.state.tab, out.state.cursor, out.state.picks[1]], [2, 0, [0]]);
});

test("a multi-select option toggles on and off in place with Space or Enter, and Next moves to the next tab", () => {
  const on = run({ ...freshState(card), tab: 1, cursor: 2 }, "toggle", "prev", "prev", "choose").state;
  assert.deepEqual([on.picks[1], on.tab, on.cursor], [[2, 0], 1, 0]);
  const off = run(on, "toggle").state;
  assert.deepEqual(off.picks[1], [2]);
  const next = run({ ...on, cursor: 4 }, "choose");
  assert.deepEqual([next.effect, next.state.tab, next.state.cursor, next.state.picks[1]], [null, 2, 0, [2, 0]]);
  assert.equal(run({ ...on, cursor: 4 }, "toggle").state.tab, 2);
});

test("Send with a question unanswered sends nothing and says why on the card, and answering clears the reason", () => {
  const lonely = cardStep(lone, { ...freshState(lone), cursor: stopOf(lone, { submit: true }) }, "choose");
  assert.deepEqual([lonely.effect, lonely.state.cursor, lonely.state.note], [null, 0, "Not sent: pick an option or type your own answer first."]);
  assert.equal(cardStep(lone, lonely.state, "toggle").state.note, null, "a pick clears it");
  assert.equal(typed(lone, lonely.state, 0, "x").note, null, "typing clears it");
  const tabs = cardStep(card, { ...freshState(card), tab: 2, cursor: 0 }, "choose");
  assert.deepEqual([tabs.effect, tabs.state.tab, tabs.state.note], [null, 0, "Not sent: Framework has no answer yet."]);
  const bare = asked([{ ...pick, header: undefined }, many]);
  assert.equal(unsentWhy(bare, freshState(bare)), "Not sent: Question 1 has no answer yet.");
  assert.equal(unsentWhy(lone, { ...freshState(lone), picks: [[1]] }), null);
});

test("the one-question card's single-select choice moves on to Send", () => {
  const out = cardStep(single, freshState(single), "choose");
  assert.equal(out.state.cursor, stopOf(single, { submit: true }));
});

test("the answer stop asks for typing, cancel asks to cancel the question, Esc and Tab ask for the chat", () => {
  assert.equal(run({ ...freshState(card), cursor: 2 }, "choose").effect, "type");
  assert.equal(run({ ...freshState(card), tab: 1, cursor: 3 }, "toggle").effect, "type");
  assert.equal(run({ ...freshState(card), cursor: 3 }, "choose").effect, "cancel");
  assert.equal(run({ ...freshState(card), tab: 2, cursor: 1 }, "choose").effect, "cancel");
  assert.equal(run(freshState(card), "feed").effect, "feed");
});

test("Submit with a question left unanswered moves to that question's tab instead of sending", () => {
  const half = { ...freshState(card), picks: [[0], []], tab: 2, cursor: 0 };
  const out = cardStep(card, half, "choose");
  assert.deepEqual([out.effect, out.state.tab, out.state.cursor], [null, 1, 0]);
  const none = cardStep(card, { ...freshState(card), tab: 2 }, "choose");
  assert.deepEqual([none.effect, none.state.tab], [null, 0]);
  const full = cardStep(card, { ...half, picks: [[0], [1]] }, "choose");
  assert.deepEqual([full.effect, full.state.tab], ["send", 2]);
  const lonely = cardStep(single, { ...freshState(single), cursor: 3 }, "choose");
  assert.deepEqual([lonely.effect, lonely.state.cursor], [null, 0]);
});

test("a tab counts as answered once its question has a pick or a typed answer", () => {
  const state = { ...freshState(card), picks: [[1], []], texts: ["", "  "] };
  assert.deepEqual([answered(card, state, 0), answered(card, state, 1)], [true, false]);
  assert.equal(answered(card, { ...state, texts: ["", "Smoke"] }, 1), true);
  assert.equal(answerFor(many, [2, 0], "More"), "Lint, Tests, More");
  assert.equal(answerFor(pick, [], " "), null);
});

test("a card that is sending ignores every action", () => {
  const sending = { ...freshState(card), sending: true, tab: 2, cursor: 0, picks: [[0], [1]] };
  for (const action of ["next", "choose", "toggle", "feed", "left", "right"]) assert.deepEqual(cardStep(card, sending, action), { state: sending, effect: null });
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
  assert.deepEqual(["j", "down", "k", "up", "left", "right", "home", "end", "space", "enter", "escape", "tab"].map((k) => key(k)), ["next", "next", "prev", "prev", "left", "right", "first", "last", "toggle", "choose", "feed", "feed"]);
  assert.equal(key("x"), null);
  for (const mod of ["control", "alt", "platform", "function", "shift"]) assert.deepEqual([key("enter", { [mod]: true }), key("right", { [mod]: true })], [null, null]);
  assert.equal(cardKey(null), null);
});

const panes = [
  { pane: "p1", terminal: "t1", tab: "tab1" },
  { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" },
  { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" },
  { pane: "chat3", terminal: null, mod: "agent-chat", tab: "x1" },
  { pane: "view", terminal: null, mod: "viewer", tab: "tab1" },
];

test("a chat pane id is a chat pane only when Herdr lists it as one", () => {
  assert.equal(chatPane(panes, "chat2"), "chat2");
  assert.equal(chatPane(panes, "p1"), null);
  assert.equal(chatPane(panes, undefined), null);
});

test("withoutCards drops the transcript row of each question that has an open card, at any depth, and keeps every other row", () => {
  const row = (id, kind, key = id) => ({ key, item: { id, kind } });
  const list = [row("toolu_1", "question"), row("toolu_2", "question"), row("t-bash", "tool"), row("toolu_3", "question", "ag-1/toolu_3")];
  const cards = [{ id: "toolu_1" }, { id: "toolu_3" }, { id: "t-bash" }];
  assert.deepEqual(withoutCards(list, cards).map((r) => r.key), ["toolu_2", "t-bash"]);
  assert.deepEqual(withoutCards(list, []).map((r) => r.key), ["toolu_1", "toolu_2", "t-bash", "ag-1/toolu_3"]);
});
