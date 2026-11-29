import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTES_MAX, after, alertFor, answerFor, answerOf, answered, attachTo, beatDoc, cardKey, cardStep, chatPane, detachFrom, dropTarget, foreign, freshState, hiddenWhy, latestAsk, listed, newChatPane, noted, orphaned, ownPane, ownText, paneRecord, panelId, paneShown, remember, questionsTouched, readQuestion, settled, stopOf, stops, tabbed, toTab, unsentWhy, toTerminal, typed, withFiles, within, withoutCards, zoomedIn } from "../mods/agent-chat/card.js";

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] };
const many = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] };

const doc = (extra = {}) => ({ protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 100, questions: [pick, many], ...extra });
const card = readQuestion(doc(), "toolu_1.json", "t1");

test("a well-formed question for the panel's terminal reads as a card with every field the card shows", () => {
  assert.deepEqual(card, {
    id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 100,
    questions: [
      { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive", preview: "<App />\n  <Nav />" }] },
      { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit" }] },
    ],
  });
  const bare = readQuestion(doc({ questions: [{ question: "Go?", options: [{ label: "Yes" }] }] }), "toolu_1.json", "t1");
  assert.deepEqual(bare.questions, [{ question: "Go?", header: "", multiSelect: false, options: [{ label: "Yes", description: "" }] }]);
});

test("a question has no deadline: an old one, or one written with the old hold's fields, still reads as a card", () => {
  assert.deepEqual(readQuestion(doc({ asked_at: 1 }), "toolu_1.json", "t1").asked_at, 1);
  assert.ok(readQuestion(doc({ expires_at: 2, pid: 4 }), "toolu_1.json", "t1"));
});

test("a question for another terminal, under another file name, or malformed reads as no card", () => {
  const read = (d, name = "toolu_1.json") => readQuestion(d, name, "t1");
  assert.equal(read(doc({ terminal: "t2" })), null);
  assert.equal(read(doc(), "toolu_2.json"), null);
  assert.equal(read(doc({ id: "../x" }), "../x.json"), null);
  assert.equal(read(doc({ protocol: 2 })), null);
  assert.equal(read(doc({ session_id: "" })), null);
  assert.equal(read(doc({ session_id: 5 })), null);
  assert.equal(read(doc({ asked_at: "x" })), null);
  assert.equal(read(doc({ asked_at: undefined })), null);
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

const single = readQuestion(doc({ questions: [pick] }), "toolu_1.json", "t1");
const lone = readQuestion(doc({ questions: [many] }), "toolu_1.json", "t1");

test("a one-question card keeps one page of stops: its options, its own answer, then send, cancel and back", () => {
  assert.equal(tabbed(single), false);
  assert.deepEqual(stops(single), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { submit: true }, { cancel: true }, { back: true }]);
  assert.deepEqual(stops(lone).map((s) => Object.keys(s).filter((k) => k !== "q" && k !== "option").join() || "option"), ["option", "option", "option", "other", "submit", "cancel", "back"]);
  assert.equal(stopOf(single, { submit: true }), 3);
  assert.deepEqual(after(single, freshState(single), 0), { ...freshState(single), cursor: 3 });
  assert.deepEqual(cardStep(single, freshState(single), "right"), { state: freshState(single), effect: null });
  assert.deepEqual(cardStep(single, freshState(single), "left"), { state: freshState(single), effect: null });
});

test("a several-question card has one tab per question and a Submit tab; a multi-select tab adds Next", () => {
  assert.equal(tabbed(card), true);
  assert.deepEqual(freshState(card).tab, 0);
  assert.deepEqual(stops(card, 0), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { cancel: true }, { back: true }]);
  assert.deepEqual(stops(card, 1), [{ q: 1, option: 0 }, { q: 1, option: 1 }, { q: 1, option: 2 }, { q: 1, other: true }, { q: 1, next: true }, { cancel: true }, { back: true }]);
  assert.deepEqual(stops(card, 2), [{ submit: true }, { cancel: true }, { back: true }]);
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
  assert.equal(run(start, "last").state.cursor, 4);
  assert.equal(run(start, "last", "next").state.cursor, 4);
  assert.equal(run({ ...start, tab: 1 }, "last").state.cursor, 6);
  assert.equal(run({ ...start, tab: 2 }, "last", "next").state.cursor, 2);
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
  const last = readQuestion(doc({ questions: [many, pick] }), "toolu_1.json", "t1");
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
  assert.equal(attachTo(lone, lonely.state, 0, ["/a.png"]).note, null, "an attachment clears it");
  const tabs = cardStep(card, { ...freshState(card), tab: 2, cursor: 0 }, "choose");
  assert.deepEqual([tabs.effect, tabs.state.tab, tabs.state.note], [null, 0, "Not sent: Framework has no answer yet."]);
  const bare = readQuestion(doc({ questions: [{ ...pick, header: undefined }, many] }), "toolu_1.json", "t1");
  assert.equal(unsentWhy(bare, freshState(bare)), "Not sent: Question 1 has no answer yet.");
  assert.equal(unsentWhy(lone, { ...freshState(lone), picks: [[1]] }), null);
});

test("the one-question card's single-select choice moves on to Send", () => {
  const out = cardStep(single, freshState(single), "choose");
  assert.equal(out.state.cursor, stopOf(single, { submit: true }));
});

test("the answer stop asks for typing, cancel asks to cancel the dialog, back asks for the terminal, Esc and Tab ask for the chat", () => {
  assert.equal(run({ ...freshState(card), cursor: 2 }, "choose").effect, "type");
  assert.equal(run({ ...freshState(card), tab: 1, cursor: 3 }, "toggle").effect, "type");
  assert.equal(run({ ...freshState(card), cursor: 3 }, "choose").effect, "cancel");
  assert.equal(run({ ...freshState(card), cursor: 4 }, "choose").effect, "back");
  assert.equal(run({ ...freshState(card), tab: 2, cursor: 1 }, "choose").effect, "cancel");
  assert.equal(run({ ...freshState(card), tab: 2, cursor: 2 }, "choose").effect, "back");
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

test("a stopped card's stops leave out Send and Cancel, which it hides, and keep its options, own answer, Next and Answer in terminal", () => {
  const why = { ok: false, typed: false, why: "x" };
  assert.deepEqual(stops(single, 0, why), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { back: true }]);
  assert.deepEqual(stops(card, 0, why), [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, other: true }, { back: true }]);
  assert.deepEqual(stops(card, 1, why), [{ q: 1, option: 0 }, { q: 1, option: 1 }, { q: 1, option: 2 }, { q: 1, other: true }, { q: 1, next: true }, { back: true }]);
  assert.deepEqual(stops(card, 2, why), [{ back: true }]);
  assert.equal(stopOf(single, { submit: true }, 0, why), -1);
  assert.equal(stopOf(single, { back: true }, 0, why), 3);
});

test("on a stopped card the keys reach only the stops it shows: back still works, and a single-select pick moves to Answer in terminal", () => {
  const stopped = { ...freshState(card), picks: [[0], [1]], tab: 2, cursor: 0, stopped: { ok: false, typed: false, why: "x" } };
  assert.equal(cardStep(card, stopped, "choose").effect, "back");
  assert.equal(cardStep(card, stopped, "next").state.cursor, 0);
  assert.equal(cardStep(card, { ...stopped, tab: 0 }, "last").state.cursor, 3);
  assert.equal(cardStep(card, { ...stopped, tab: 0, cursor: 3 }, "choose").effect, "back");
  assert.equal(cardStep(card, { ...stopped, tab: 0, cursor: 2 }, "choose").effect, "type");
  const lone = { ...freshState(single), stopped: stopped.stopped };
  const picked = cardStep(single, lone, "choose").state;
  assert.deepEqual([picked.picks[0], stops(single, 0, picked.stopped)[picked.cursor]], [[0], { back: true }]);
  assert.equal(cardStep(single, freshState(single), "choose").state.cursor, stopOf(single, { submit: true }));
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

test("the beat document names the terminal, the time and the cards shown", () => {
  assert.deepEqual(beatDoc("t1", new Set(["a", "b"]), 9), { protocol: 2, terminal: "t1", at: 9, showing: ["a", "b"] });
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

test("a panel takes the one pane recorded for its terminal, or the only chat pane when none is recorded elsewhere, and never guesses by tab", () => {
  assert.equal(ownPane(panes, "t1", { t1: ["chat3"] }), "chat3");
  assert.equal(ownPane(panes, "t1", { t1: ["chat1", "chat2"] }), null);
  assert.equal(ownPane(panes, "t1", { t1: ["gone"] }), null);
  assert.equal(ownPane(panes, "t1", {}), null);
  assert.equal(ownPane(panes, "t1", null), null);
  const away = [{ pane: "pA", terminal: "tA", tab: "tab1" }, { pane: "chatB", mod: "agent-chat", tab: "tab1" }, { pane: "chatA", mod: "agent-chat", tab: "tab3" }];
  assert.equal(ownPane(away, "tA", { tB: ["chatB"], tA: ["chatA"] }), "chatA");
  assert.equal(ownPane(away, "tA", { tB: ["chatB"] }), null);
  assert.equal(ownPane(away, "tA", {}), null);
  assert.equal(ownPane([panes[0], panes[2]], "t1", {}), "chat2");
  assert.equal(ownPane([panes[0], panes[2]], "t1", { t2: ["chat2"] }), null);
  assert.equal(ownPane([], "t1", {}), null);
  assert.equal(ownPane(null, "t1", {}), null);
});

test("the pane record keeps only live chat panes under plain terminal names, and a pane belongs to one terminal", () => {
  assert.deepEqual(paneRecord({ t1: ["chat1", "chat1", "p1", "gone", 7], t2: ["view"], "bad/name": ["chat2"], t3: "chat3" }, panes), { t1: ["chat1"] });
  assert.deepEqual(paneRecord(["chat1"], panes), {});
  assert.deepEqual(paneRecord(null, panes), {});
  assert.deepEqual(remember({ t2: ["chat1", "chat2"] }, panes, "t1", "chat1"), { t2: ["chat2"], t1: ["chat1"] });
  assert.deepEqual(remember({ t2: ["chat1"] }, panes, "t1", "chat1"), { t1: ["chat1"] });
  assert.deepEqual(remember({}, panes, "t1", "p1"), {});
  assert.deepEqual(remember({}, panes, "a/b", "chat1"), {});
  assert.equal(foreign({ t2: ["chat1"] }, "t1", "chat1"), true);
  assert.equal(foreign({ t1: ["chat1"] }, "t1", "chat1"), false);
  assert.equal(newChatPane([panes[0]], panes.slice(0, 2)), "chat1");
  assert.equal(newChatPane([panes[0]], panes), null);
  assert.equal(newChatPane(panes, panes), null);
});

test("a hidden pane names why it is hidden", () => {
  assert.equal(hiddenWhy(panes, spaces, "chat1"), null);
  assert.equal(hiddenWhy(panes, spaces, null), "pane unknown");
  assert.equal(hiddenWhy(panes, spaces, "p1"), "pane unknown");
  assert.equal(hiddenWhy(panes, spaces, "chat2"), "tab hidden");
  assert.equal(hiddenWhy(panes, [], "chat1"), "tab hidden");
  assert.equal(hiddenWhy(panes.map((p) => (p.pane === "p1" ? { ...p, zoomed: true } : p)), spaces, "chat1"), "other pane zoomed");
});

test("a Latest press counts only for its own pane and only with a number for its time", () => {
  assert.equal(latestAsk({ pane: "chat1", at: 7 }, "chat1"), 7);
  assert.equal(latestAsk({ pane: "chat2", at: 7 }, "chat1"), null);
  assert.equal(latestAsk({ pane: "chat1", at: "7" }, "chat1"), null);
  assert.equal(latestAsk({ pane: "chat1", at: Infinity }, "chat1"), null);
  assert.equal(latestAsk({ pane: null, at: 7 }, null), null);
  for (const value of [undefined, null, "x", []]) assert.equal(latestAsk(value, "chat1"), null);
});

test("leaving a zoomed chat zooms its terminal in the same tab, and leaving any other chat focuses the terminal", () => {
  const zoomed = [{ pane: "p0", terminal: "t1", tab: "tab2" }, ...panes.map((p) => (p.pane === "chat1" ? { ...p, zoomed: true } : p))];
  assert.deepEqual(toTerminal(zoomed, "t1", "chat1"), ["pane.zoom", { pane: "p1" }]);
  assert.deepEqual(toTerminal(panes, "t1", "chat1"), ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(toTerminal(zoomed, "t9", "chat1"), ["pane.focus", { terminal: "t9" }], "no pane of that terminal in the tab");
  assert.deepEqual(toTerminal(zoomed, "t1", null), ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(toTerminal(null, "t1", "chat1"), ["pane.focus", { terminal: "t1" }]);
});

test("a chat pane claims the keyboard only while it is zoomed and its tab's focused pane", () => {
  const set = (extra) => panes.map((p) => (p.pane === "chat1" ? { ...p, ...extra } : p));
  assert.equal(zoomedIn(set({ zoomed: true, focused: true }), "chat1"), true);
  assert.equal(zoomedIn(set({ zoomed: true, focused: false }), "chat1"), false);
  assert.equal(zoomedIn(set({ zoomed: false, focused: true }), "chat1"), false);
  assert.equal(zoomedIn(panes.map((p) => ({ ...p, zoomed: true, focused: true })), "p1"), false, "a terminal pane is not a chat");
  assert.equal(zoomedIn(set({ zoomed: true, focused: true }), null), false);
  assert.equal(zoomedIn(undefined, "chat1"), false);
});

test("the note document keeps the last NOTES_MAX entries and starts over from text it cannot read", () => {
  const entry = (n) => ({ at: n, panel: "x", reason: "tab hidden" });
  assert.deepEqual(noted(null, "t1", entry(1)), { protocol: 1, terminal: "t1", entries: [entry(1)] });
  assert.deepEqual(noted("not json", "t1", entry(1)).entries, [entry(1)]);
  assert.deepEqual(noted(JSON.stringify({ entries: [entry(1), null, 3] }), "t1", entry(2)).entries, [entry(1), entry(2)]);
  let text = null;
  for (let n = 0; n < NOTES_MAX + 5; n += 1) text = JSON.stringify(noted(text, "t1", entry(n)));
  const kept = JSON.parse(text).entries;
  assert.equal(kept.length, NOTES_MAX);
  assert.equal(kept[0].at, 5);
  assert.equal(kept.at(-1).at, NOTES_MAX + 4);
});

test("a chat pane id is a chat pane only when Herdr lists it as one", () => {
  assert.equal(chatPane(panes, "chat2"), "chat2");
  assert.equal(chatPane(panes, "p1"), null);
  assert.equal(chatPane(panes, undefined), null);
});

test("question changes are told from the chat panel's own beat and note writes", () => {
  const bridge = "/h/agent-chat";
  assert.equal(questionsTouched([`${bridge}/questions/toolu_1.json`], bridge), true);
  assert.equal(questionsTouched([`${bridge}/questions`], bridge), true);
  assert.equal(questionsTouched([bridge], bridge), true);
  assert.equal(questionsTouched(["/h"], bridge), true);
  assert.equal(questionsTouched(null, bridge), true);
  assert.equal(questionsTouched([`${bridge}/panels/t1/p.json`, `${bridge}/notes/t1.json`], bridge), false);
  assert.equal(questionsTouched([`${bridge}/questionsX/a.json`], bridge), false);
  assert.equal(questionsTouched([`${bridge}/permissions/toolu_1.json`], bridge, "permissions"), true);
  assert.equal(questionsTouched([`${bridge}/permissions/toolu_1.json`], bridge), false);
  assert.equal(questionsTouched([`${bridge}/questions/toolu_1.json`], bridge, "permissions"), false);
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

test("settled finds a question's transcript row once it has a result, at any depth, and never an open one", () => {
  const q = (id, status) => ({ kind: "question", id, status });
  const turns = [
    { items: [q("toolu_open", "open"), { kind: "tool", id: "toolu_tool", status: "done" }, q("toolu_yes", "answered")] },
    { items: [{ kind: "agent", id: "ag", transcript: [q("toolu_deep", "declined")] }] },
  ];
  assert.equal(settled(turns, "toolu_yes").status, "answered");
  assert.equal(settled(turns, "toolu_deep").status, "declined");
  assert.equal(settled(turns, "toolu_open"), null);
  assert.equal(settled(turns, "toolu_tool"), null);
  assert.equal(settled(turns, "toolu_none"), null);
  assert.equal(settled(null, "toolu_yes"), null);
});

test("a question is orphaned when its terminal no longer runs Claude, or its session is not the terminal's current one, and never on doubt", () => {
  const q = { terminal: "t1", session_id: "s-1" };
  const live = [{ address: "t1", state: "live", agent: "claude-code" }];
  const current = { protocol: 1, terminal: "t1", session_id: "s-1" };
  assert.equal(orphaned(q, live, current), false);
  assert.equal(orphaned(q, live, null), false);
  assert.equal(orphaned(q, [{ address: "t2", state: "live" }], current), true);
  assert.equal(orphaned(q, [{ address: "t1", state: "finished" }], current), true);
  assert.equal(orphaned(q, [{ address: "t1", state: "live", agent: "zsh" }], current), true);
  assert.equal(orphaned(q, live, { ...current, session_id: "s-2" }), true);
  assert.equal(orphaned(q, live, { ...current, protocol: 2, session_id: "s-2" }), false);
  assert.equal(orphaned(q, live, { ...current, terminal: "t9", session_id: "s-2" }), false);
  assert.equal(orphaned(q, [], current), false);
  assert.equal(orphaned(q, null, current), false);
  assert.equal(orphaned({ terminal: "../x", session_id: "s-1" }, live, current), false);
  assert.equal(orphaned(null, live, current), false);
});

test("a fresh card holds no attachments, and attachTo adds a drop's paths to one question's answer only", () => {
  const start = freshState(card);
  assert.deepEqual(start.files, [[], []]);
  const one = attachTo(card, start, 1, ["/a.png", "rel.png"]);
  assert.deepEqual(one.files, [[], ["/a.png"]]);
  assert.deepEqual(attachTo(card, one, 1, ["/a.png", "/b.txt"]).files, [[], ["/a.png", "/b.txt"]]);
  assert.equal(attachTo(card, start, 0, ["rel.png"]), null, "a drop with no usable path changes nothing");
  assert.deepEqual(start.files, [[], []], "the old state is left as it was");
});

test("an attachment replaces a single-select pick, as a typed answer does, and keeps a multi-select's picks", () => {
  const picked = { ...freshState(card), picks: [[1], [0, 2]] };
  const single = attachTo(card, picked, 0, ["/a.png"]);
  assert.deepEqual(single.picks, [[], [0, 2]]);
  const multi = attachTo(card, picked, 1, ["/a.png"]);
  assert.deepEqual(multi.picks, [[1], [0, 2]]);
});

test("a single-select pick replaces the own answer with its attachments, and a multi-select pick keeps them", () => {
  const held = attachTo(card, attachTo(card, freshState(card), 0, ["/a.png"]), 1, ["/b.png"]);
  const out = cardStep(card, { ...held, cursor: 0 }, "toggle").state;
  assert.deepEqual([out.picks[0], out.files[0], out.files[1]], [[0], [], ["/b.png"]]);
  const many = cardStep(card, { ...held, tab: 1, cursor: 0 }, "toggle").state;
  assert.deepEqual([many.picks[1], many.files[1]], [[0], ["/b.png"]]);
});

test("detachFrom takes one attachment out of one question's answer", () => {
  const held = attachTo(card, freshState(card), 1, ["/a", "/b", "/c"]);
  assert.deepEqual(detachFrom(card, held, 1, 1).files, [[], ["/a", "/c"]]);
  assert.deepEqual(detachFrom(card, held, 0, 0).files, [[], ["/a", "/b", "/c"]]);
});

test("an answer counts its attachments: they make the own answer, after any typed text, and withFiles hands the dialog that text", () => {
  const files = attachTo(card, freshState(card), 0, ["/Shot 1.png"]);
  assert.equal(ownText(files, 0), "\"/Shot 1.png\"");
  assert.equal(answered(card, files, 0), true, "an attachment alone answers the question");
  const both = attachTo(card, { ...typed(card, files, 1, "See"), picks: [[], [0]] }, 1, ["/b.md"]);
  assert.deepEqual(answerOf(card, both), { "Which framework?": "\"/Shot 1.png\"", "Which checks?": "Lint, See /b.md" });
  const sent = withFiles(card, both);
  assert.deepEqual([sent.texts, sent.files, sent.picks], [["\"/Shot 1.png\"", "See /b.md"], [[], []], [[], [0]]]);
  assert.deepEqual(answerOf(card, sent), answerOf(card, both), "the dialog's text gives the same answer the card showed");
  assert.equal(ownText({ texts: ["plain"] }, 0), "plain", "a state from before attachments still reads");
});

test("a drop goes to the open question card's shown question, to the box when no question card is open, and nowhere on the review step", () => {
  assert.deepEqual(dropTarget(null, null), { to: "box" });
  assert.deepEqual(dropTarget({ kind: "permission", id: "p" }, {}), { to: "box" });
  assert.deepEqual(dropTarget(single, freshState(single)), { to: "card", q: 0 });
  assert.deepEqual(dropTarget(single, { ...freshState(single), tab: 3 }), { to: "card", q: 0 }, "a single question has no tabs");
  assert.deepEqual(dropTarget(card, { ...freshState(card), tab: 1 }), { to: "card", q: 1 });
  assert.deepEqual(dropTarget(card, undefined), { to: "card", q: 0 });
  assert.deepEqual(dropTarget(card, { ...freshState(card), tab: 2 }), { to: "none", why: "the card shows its review step, so open a question's tab first" });
});

test("within gives the work's result when it settles first, and the late value when the wait ends first", async () => {
  const asked = [];
  const sleep = (ms) => { asked.push(ms); return new Promise((r) => setTimeout(r, 5)); };
  assert.equal(await within(Promise.resolve("done"), 5000, sleep, "late"), "done");
  assert.equal(await within(new Promise(() => {}), 5000, sleep, "late"), "late");
  assert.equal(await within(new Promise(() => {}), 5000, sleep), undefined);
  assert.deepEqual(asked, [5000, 5000, 5000]);
});
