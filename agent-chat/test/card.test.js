import { test } from "node:test";
import assert from "node:assert/strict";
import { SLIDE_MS, answerFor, answerOf, answered, cardKey, cardStep, chatPane, finish, freshSlide, freshState, lastOpen, questionsOf, slideHeight, slideStep, stillOpen, stopOf, tabOf, stops, tabbed, toTab, typed, unsentWhy, withoutCards } from "../mods/agent-chat/card.js";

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

test("a one-question card keeps one page of stops: its options, its own answer, Send for a multi-select, then cancel", () => {
  assert.equal(tabbed(single), false);
  assert.deepEqual(stops(single), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { cancel: true }]);
  assert.deepEqual(stops(lone), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, option: 2 }, { q: 0, other: true }, { q: 0, next: true }, { cancel: true }]);
  assert.equal(stopOf(single, { cancel: true }), 3);
  assert.equal(stopOf(single, { q: 0, next: true }), -1);
  assert.deepEqual(cardStep(single, freshState(single), "right"), { state: freshState(single), effect: null });
  assert.deepEqual(cardStep(single, freshState(single), "left"), { state: freshState(single), effect: null });
});

test("a several-question card has one tab per question and no Submit tab; a multi-select tab adds Next", () => {
  assert.equal(tabbed(card), true);
  assert.deepEqual(freshState(card).tab, 0);
  assert.deepEqual(stops(card, 0), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { cancel: true }]);
  assert.deepEqual(stops(card, 1), [{ q: 1, option: 0 }, { q: 1, option: 1 }, { q: 1, option: 2 }, { q: 1, other: true }, { q: 1, next: true }, { cancel: true }]);
  assert.equal(stopOf(card, { q: 1, next: true }, 1), 4);
  assert.equal(stopOf(card, { q: 1, other: true }, 1), 3);
  assert.equal(stopOf(card, { q: 0, next: true }, 0), -1);
});

const run = (state, ...actions) => actions.reduce((acc, action) => cardStep(card, acc.state, action), { state, effect: null });

test("right and left move one tab at a time, stop at the first and the last question, and put the cursor on the tab's first row", () => {
  const start = freshState(card);
  assert.deepEqual([run(start, "left").state.tab, run(start, "left").state.cursor], [0, 0]);
  const moved = run({ ...start, cursor: 2 }, "right").state;
  assert.deepEqual([moved.tab, moved.cursor], [1, 0]);
  assert.equal(run(start, "right", "right", "right").state.tab, 1);
  assert.equal(run(start, "right", "left").state.tab, 0);
  assert.deepEqual(toTab(card, { ...start, cursor: 3 }, 9), { ...start, tab: 1, cursor: 0 });
  assert.deepEqual(toTab(card, start, -1), { ...start, tab: 0, cursor: 0 });
});

test("moving stays inside the shown tab, and first and last jump to its ends", () => {
  const start = freshState(card);
  assert.equal(run(start, "prev").state.cursor, 0);
  assert.equal(run(start, "next", "next").state.cursor, 2);
  assert.equal(run(start, "last").state.cursor, 3);
  assert.equal(run(start, "last", "next").state.cursor, 3);
  assert.equal(run({ ...start, tab: 1 }, "last").state.cursor, 5);
  assert.equal(run({ ...start, cursor: 3 }, "first").state.cursor, 0);
});

test("Enter on a one-question card's single-select option picks it and sends at once", () => {
  const out = cardStep(single, { ...freshState(single), cursor: 1 }, "choose");
  assert.deepEqual([out.effect, out.state.picks[0]], ["send", [1]]);
  assert.deepEqual(answerOf(single, out.state), { "Which framework?": "Vue" });
});

test("Space on a single-select option picks it in place and sends nothing", () => {
  const spaced = run({ ...freshState(card), cursor: 1 }, "toggle");
  assert.deepEqual([spaced.effect, spaced.state.picks[0], spaced.state.tab, spaced.state.cursor], [null, [1], 0, 1]);
  assert.deepEqual(run({ ...spaced.state, cursor: 0 }, "toggle").state.picks[0], [0]);
});

test("Enter on a sub-question with others unanswered picks it and moves to the next unanswered question, wrapping round", () => {
  const chosen = run({ ...freshState(card), cursor: 1 }, "choose");
  assert.deepEqual([chosen.effect, chosen.state.picks[0], chosen.state.tab, chosen.state.cursor], [null, [1], 1, 0]);
  const last = asked([many, pick]);
  const wrapped = cardStep(last, { ...freshState(last), tab: 1 }, "choose");
  assert.deepEqual([wrapped.effect, wrapped.state.tab, wrapped.state.picks[1]], [null, 0, [0]]);
  const three = asked([pick, { ...pick, question: "Second?", header: "Two" }, { ...pick, question: "Third?", header: "Three" }]);
  const skip = cardStep(three, { ...freshState(three), picks: [[], [0], []] }, "choose");
  assert.deepEqual([skip.effect, skip.state.tab], [null, 2], "an answered question is skipped");
});

test("Enter on the last unanswered sub-question sends the whole card at once", () => {
  const out = cardStep(card, { ...freshState(card), picks: [[], [2]], cursor: 0 }, "choose");
  assert.deepEqual([out.effect, out.state.picks], ["send", [[0], [2]]]);
});

test("a multi-select option toggles in place with Space, and Enter keeps it picked and answers the question", () => {
  const on = run({ ...freshState(card), tab: 1, cursor: 2 }, "toggle", "prev", "prev", "toggle").state;
  assert.deepEqual([on.picks[1], on.tab, on.cursor], [[2, 0], 1, 0]);
  assert.deepEqual(run(on, "toggle").state.picks[1], [2]);
  const kept = run({ ...on, picks: [[1], [2, 0]] }, "choose");
  assert.deepEqual([kept.effect, kept.state.picks[1]], ["send", [2, 0]], "Enter on a picked option keeps it");
  const added = cardStep(lone, { ...freshState(lone), picks: [[2]], cursor: 1 }, "choose");
  assert.deepEqual([added.effect, added.state.picks[0]], ["send", [2, 1]], "Enter on an unpicked option adds it");
});

test("Next on a multi-select sends once every other question has an answer, and moves on while one has none", () => {
  const on = { ...freshState(card), tab: 1, cursor: 4, picks: [[], [0]] };
  assert.equal(lastOpen(card, on, 1), false);
  const moved = run(on, "choose");
  assert.deepEqual([moved.effect, moved.state.tab, moved.state.cursor], [null, 0, 0]);
  const full = { ...on, picks: [[1], [0]] };
  assert.equal(lastOpen(card, full, 1), true);
  assert.equal(run(full, "toggle").effect, "send");
  const sent = cardStep(lone, { ...freshState(lone), picks: [[1]], cursor: 4 }, "choose");
  assert.equal(sent.effect, "send");
});

test("Next or Send on a multi-select with nothing picked sends nothing and says why on the card, and answering clears the reason", () => {
  const lonely = cardStep(lone, { ...freshState(lone), cursor: stopOf(lone, { q: 0, next: true }) }, "choose");
  assert.deepEqual([lonely.effect, lonely.state.cursor, lonely.state.note], [null, 4, "Not sent: pick an option or type your own answer first."]);
  assert.equal(cardStep(lone, { ...lonely.state, cursor: 0 }, "toggle").state.note, null, "a pick clears it");
  assert.equal(typed(lone, lonely.state, 0, "x").note, null, "typing clears it");
  const tabs = run({ ...freshState(card), tab: 1, cursor: 4, picks: [[1], []] }, "choose");
  assert.deepEqual([tabs.effect, tabs.state.tab, tabs.state.note], [null, 1, "Not sent: pick an option or type your own answer first."]);
});

test("finish sends a typed own answer, moves to the next unanswered question, or refuses a blank one", () => {
  assert.equal(finish(single, typed(single, freshState(single), 0, "Svelte"), 0).effect, "send");
  const moved = finish(card, typed(card, freshState(card), 0, "Svelte"), 0);
  assert.deepEqual([moved.effect, moved.state.tab], [null, 1]);
  const blank = finish(single, typed(single, freshState(single), 0, "  "), 0);
  assert.deepEqual([blank.effect, blank.state.note], [null, "Not sent: pick an option or type your own answer first."]);
});

test("unsentWhy names the first question with no answer", () => {
  const bare = asked([{ ...pick, header: undefined }, many]);
  assert.equal(unsentWhy(bare, freshState(bare)), "Not sent: Question 1 has no answer yet.");
  assert.equal(unsentWhy(card, { ...freshState(card), picks: [[0], []] }), "Not sent: Checks has no answer yet.");
  assert.equal(unsentWhy(lone, freshState(lone)), "Not sent: pick an option or type your own answer first.");
  assert.equal(unsentWhy(lone, { ...freshState(lone), picks: [[1]] }), null);
});

test("the answer stop asks for typing, cancel asks to cancel the question, Esc and Tab ask for the chat", () => {
  assert.equal(run({ ...freshState(card), cursor: 2 }, "choose").effect, "type");
  assert.equal(run({ ...freshState(card), tab: 1, cursor: 3 }, "toggle").effect, "type");
  assert.equal(run({ ...freshState(card), cursor: 3 }, "choose").effect, "cancel");
  assert.equal(run({ ...freshState(card), tab: 1, cursor: 5 }, "choose").effect, "cancel");
  assert.equal(run(freshState(card), "feed").effect, "feed");
});

test("a tab counts as answered once its question has a pick or a typed answer", () => {
  const state = { ...freshState(card), picks: [[1], []], texts: ["", "  "] };
  assert.deepEqual([answered(card, state, 0), answered(card, state, 1)], [true, false]);
  assert.equal(answered(card, { ...state, texts: ["", "Smoke"] }, 1), true);
  assert.equal(answerFor(many, [2, 0], "More"), "Lint, Tests, More");
  assert.equal(answerFor(pick, [], " "), null);
});

test("a card that is sending ignores every action", () => {
  const sending = { ...freshState(card), sending: true, tab: 1, cursor: 0, picks: [[0], [1]] };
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

test("withoutCards also drops a question this pane answered while its row is still open, and shows it once the row is answered", () => {
  const row = (id, status) => ({ key: id, item: { id, kind: "question", status } });
  const done = [{ id: "q-1", tool_use_id: "toolu_1" }];
  assert.deepEqual(withoutCards([row("toolu_1", "open"), row("toolu_2", "open")], [], done).map((r) => r.key), ["toolu_2"]);
  assert.deepEqual(withoutCards([row("toolu_1", "answered")], [], done).map((r) => r.key), ["toolu_1"]);
  assert.deepEqual(withoutCards([row("toolu_1", "declined")], [], done).map((r) => r.key), ["toolu_1"]);
});

test("a tab out of range acts on the nearest question", () => {
  const far = { ...freshState(card), tab: 5 };
  assert.equal(tabOf(card, far), 1);
  assert.equal(tabOf(card, { ...freshState(card), tab: -3 }), 0);
  assert.equal(tabOf(single, far), 0);
  const out = cardStep(card, far, "toggle");
  assert.deepEqual([out.state.picks, out.effect], [[[], [0]], null]);
  assert.equal(cardStep(card, { ...far, cursor: 4, picks: [[1], [0]] }, "choose").effect, "send", "the stops are question 2's, Next among them");
});

test("stillOpen keeps an answered question until its row, at any depth, is no longer open", () => {
  const done = [{ id: "q-1", tool_use_id: "toolu_1" }, { id: "q-2", tool_use_id: "toolu_2" }, { id: "q-3", tool_use_id: "toolu_3" }];
  const turns = [null, { items: null }, { items: [{ id: "toolu_1", kind: "question", status: "answered" }, { id: "g", kind: "agent", transcript: [{ id: "toolu_2", kind: "question", status: "declined" }] }, { id: "toolu_3", kind: "question", status: "open" }] }];
  assert.deepEqual(stillOpen(done, turns).map((card) => card.id), ["q-3"]);
  assert.deepEqual(stillOpen(done, []).map((card) => card.id), ["q-1", "q-2", "q-3"], "a row not read yet keeps it");
  const none = [];
  assert.equal(stillOpen(none, turns), none);
});

test("slideStep keeps a new card out of sight until it is measured, then open at its height", () => {
  const arrived = slideStep(freshSlide(), [card], 1000);
  assert.deepEqual(arrived.cards, [card]);
  assert.equal(slideHeight(arrived), 0);
  assert.equal(slideHeight({ ...arrived, height: 240 }), 240);
});

test("slideStep keeps a closed card drawn while it slides down, and drops it once the slide is over", () => {
  const open = { ...slideStep(freshSlide(), [card], 1000), height: 240 };
  const leaving = slideStep(open, [], 2000);
  assert.deepEqual([leaving.cards, leaving.gone, slideHeight(leaving)], [[card], 2000, 0]);
  assert.equal(slideStep(leaving, [], 2000 + SLIDE_MS - 1), leaving);
  assert.deepEqual(slideStep(leaving, [], 2000 + SLIDE_MS), freshSlide());
  assert.equal(slideStep(freshSlide(), [], 3000).cards.length, 0);
});

test("slideStep opens a card that comes back while it slides down at the height it had", () => {
  const leaving = slideStep({ ...slideStep(freshSlide(), [card], 1000), height: 240 }, [], 2000);
  const back = slideStep(leaving, [card], 2050);
  assert.deepEqual([back.gone, slideHeight(back)], [null, 240]);
});

test("slideStep starts a different card from out of sight, and keeps the height when a card of the set leaves", () => {
  const other = { ...card, id: "toolu_2", request_id: "toolu_2" };
  const open = { ...slideStep(freshSlide(), [card], 1000), height: 240 };
  const replaced = slideStep(open, [other], 1100);
  assert.deepEqual([replaced.cards, slideHeight(replaced)], [[other], 0]);
  assert.notEqual(replaced.round, open.round);
  const both = { ...slideStep(open, [card, other], 1100), height: 400 };
  const one = slideStep(both, [card], 1200);
  assert.deepEqual([slideHeight(one), one.round], [400, both.round]);
});

test("slideStep keeps the height and round when a card joins cards that stay open", () => {
  const other = { ...card, id: "toolu_2", request_id: "toolu_2" };
  const open = { ...slideStep(freshSlide(), [card], 1000), height: 240 };
  const joined = slideStep(open, [card, other], 1100);
  assert.deepEqual([joined.cards, joined.round, slideHeight(joined)], [[card, other], open.round, 240]);
  const swapped = slideStep({ ...joined, height: 400 }, [other, { ...card, id: "toolu_3", request_id: "toolu_3" }], 1200);
  assert.deepEqual([swapped.round, slideHeight(swapped)], [open.round, 400]);
});
