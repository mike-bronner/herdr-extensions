import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIRM_MS, dialogBlock, expectedOf, optionRows, planOf, reviewOf, screenFor, typeAnswer, typeCancel, untouched } from "../mods/agent-chat/dialog.js";
import { claudeDialog } from "./fixtures/dialog.js";

const fruit = { question: "Which fruit do you want?", header: "Fruit", multiSelect: false, options: [{ label: "Apple", description: "a" }, { label: "Banana", description: "b" }, { label: "Cherry", description: "c" }] };
const toppings = { question: "Which toppings?", header: "Toppings", multiSelect: true, options: [{ label: "Cheese", description: "c" }, { label: "Ham", description: "h" }, { label: "Olive", description: "o" }, { label: "Pepper", description: "p" }] };
const size = { question: "Size?", header: "Size", multiSelect: false, options: [{ label: "Small", description: "s" }, { label: "Large", description: "l" }] };
const extras = { question: "Extras?", header: "Extras", multiSelect: true, options: [{ label: "Ice", description: "i" }, { label: "Lemon", description: "l" }, { label: "Mint", description: "m" }] };
const name = { question: "Name?", header: "Name", multiSelect: false, options: [{ label: "Anon", description: "a" }, { label: "Guest", description: "g" }] };
const cup = { question: "Cup?", header: "Cup", multiSelect: true, options: [{ label: "Paper", description: "p" }, { label: "Glass", description: "g" }] };

const cardOf = (questions) => ({ id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 1, questions });
const stateOf = (picks, texts) => ({ cursor: 0, picks, texts: texts ?? picks.map(() => ""), sending: false, stopped: null });

function ioFor(sim, extra = {}) {
  let clock = 0;
  return {
    hc: sim.hc,
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    alive: () => true,
    settled: async () => sim.result,
    ...extra,
  };
}

const keysSent = (sim) => sim.calls.filter(([cmd, , key]) => cmd === "send" || (cmd === "keys" && key !== "f12")).map(([cmd, , ...rest]) => (cmd === "send" ? `send:${rest[0]}` : rest[0]));
const onlyTerminal = (sim) => assert.ok(sim.calls.every((args) => args[1] === sim.terminal), "every call names the asking terminal");

test("a single-select answer is the option's digit, and Claude receives that label", async () => {
  const sim = claudeDialog([fruit]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[2]]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["3"]);
  assert.deepEqual(sim.result.answers, { "Which fruit do you want?": "Cherry" });
  onlyTerminal(sim);
});

test("each key waits behind the f12 barrier, then re-reads the screen and the status, and the status comes right before the key", async () => {
  const sim = claudeDialog([fruit]);
  await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual(sim.calls.map((args) => args.slice(0, 3).join(" ")), ["get t1 --json", "read t1 --json", "keys t1 f12", "read t1 --json", "get t1 --json", "keys t1 1"]);
});

test("a free-text single-select answer picks Type something, then pastes the text with send --force as the very next call after the status check", async () => {
  const sim = claudeDialog([fruit]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[]], ["Navy blue, please — 2 coats!"]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["4", "send:Navy blue, please — 2 coats!"]);
  const send = sim.calls.findIndex(([cmd]) => cmd === "send");
  assert.deepEqual(sim.calls[send], ["send", "t1", "Navy blue, please — 2 coats!", "--force", "--json"]);
  assert.deepEqual(sim.calls[send - 1].slice(0, 2), ["get", "t1"]);
  assert.deepEqual(sim.result.answers, { "Which fruit do you want?": "Navy blue, please — 2 coats!" });
});

test("a multi-select answer toggles the digits, moves down to Submit, presses enter and confirms the review with 1", async () => {
  const sim = claudeDialog([toppings]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[3, 1]]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["2", "4", "down", "down", "enter", "1"]);
  assert.deepEqual(sim.result.answers, { "Which toppings?": "Ham, Pepper" });
});

test("a multi-select answer with typed text pastes it, checks its row with an extra enter, and Claude receives the labels then the text", async () => {
  const sim = claudeDialog([toppings]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[2]], ["Basil leaves"]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["3", "send:Basil leaves", "enter", "down", "enter", "1"]);
  assert.deepEqual(sim.result.answers, { "Which toppings?": "Olive, Basil leaves" });
});

test("a multi-select answer with picks, typed text holding a comma and a quoted attachment path submits, and Claude receives it in Claude Code's quoted form", async () => {
  const sim = claudeDialog([toppings]);
  const text = "Too salty, sadly \"/Users/me/Screen Shot 1.png\"";
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[0, 2]], [text]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["1", "3", `send:${text}`, "enter", "down", "enter", "1"]);
  assert.deepEqual(sim.result.answers, { "Which toppings?": "Cheese, Olive, \"Too salty, sadly \\\"/Users/me/Screen Shot 1.png\\\"\"" });
});

test("the expected multi-select answer quotes each part that holds a comma and a space or a double quote, as Claude Code does, and leaves the rest bare", () => {
  const q = { question: "Which?", header: "W", multiSelect: true, options: [{ label: "Salt, pepper", description: "" }, { label: "a,b", description: "" }, { label: "Plain", description: "" }] };
  const expect = (picks, text) => expectedOf(cardOf([q]), [{ picks, text }])["Which?"];
  assert.equal(expect([0, 1, 2], ""), "\"Salt, pepper\", a,b, Plain");
  assert.equal(expect([2], "say \"hi\""), "Plain, \"say \\\"hi\\\"\"");
  assert.equal(expect([2], "back\\slash, too"), "Plain, \"back\\\\slash, too\"");
  assert.equal(expect([], "no comma here"), "no comma here");
  assert.equal(expectedOf(cardOf([fruit]), [{ picks: [], text: "Red, \"ripe\"" }])["Which fruit do you want?"], "Red, \"ripe\"", "a single-select answer is never quoted");
});

test("several questions are answered tab by tab and submitted from the review", async () => {
  const questions = [size, extras, name, cup];
  const sim = claudeDialog(questions);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf(questions), stateOf([[0], [1, 2], [], [1]], ["", "Honey", "Zed Q", ""]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["1", "2", "3", "send:Honey", "enter", "down", "enter", "3", "send:Zed Q", "2", "down", "down", "enter", "1"]);
  assert.deepEqual(sim.result.answers, { "Size?": "Small", "Extras?": "Lemon, Mint, Honey", "Name?": "Zed Q", "Cup?": "Glass" });
  onlyTerminal(sim);
});

test("the card's cancel presses esc and Claude receives a cancel", async () => {
  const sim = claudeDialog([fruit]);
  const out = await typeCancel(ioFor(sim), "t1", cardOf([fruit]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["esc"]);
  assert.equal(sim.result.status, "declined");
});

test("a question that wraps, drawn with a bar on each line as Claude Code does, is still matched on screen", async () => {
  const long = { ...fruit, question: "Which of these fruits should go into the smoothie that we make for the team on Friday morning?" };
  const sim = claudeDialog([long], { width: 30 });
  assert.ok(dialogBlock(sim.screen()).filter((line) => line.startsWith("│ ")).length >= 3);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([long]), stateOf([[1]]));
  assert.deepEqual(out, { ok: true });
});

const zoom = { ...size, question: "Where should the switch between the terminal view and the chat view sit, while the terminal is zoomed?" };
const probe = { ...name, question: "May a test agent open a throwaway tab with a test terminal and a chat pane to measure pane zoom live?" };

test("two long questions, wrapped with a bar on the review as Claude Code draws them, are submitted from the review", async () => {
  const sim = claudeDialog([zoom, probe], { width: 40 });
  sim.before.push((args, s) => {
    if (s.review && args[0] === "read") assert.ok(s.screen().split("\n").filter((line) => line.startsWith(" │ ")).length >= 4);
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([zoom, probe]), stateOf([[1], [0]]));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["2", "1", "1"]);
  assert.deepEqual(sim.result.answers, { [zoom.question]: "Large", [probe.question]: "Anon" });
});

test("a review of two long wrapped questions that shows other answers than the card stops before 1 is pressed", async () => {
  const sim = claudeDialog([zoom, probe], { width: 40 });
  sim.before.push((args, s) => {
    if (s.review && args[0] === "keys" && args[2] === "f12") s.done[1] = "Guest";
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([zoom, probe]), stateOf([[1], [0]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, true, "the review shows other answers than the card"]);
  assert.equal(sim.result, null);
});

test("the review reader skips a question's bar at any spacing, so wrapped question lines never join an answer", () => {
  const screen = ["Review your answers", "", "│● Where should the", "│  switch sit?", "   → In the pane", "     header", "   │   ●   May a test", "      │     agent run?", "   → Run it now", " │ ● Short?", "→ Yes", "", "❯ 1. Submit answers", "  2. Cancel"].join("\n");
  assert.deepEqual(reviewOf(screen), { answers: ["In the pane header", "Run it now", "Yes"], submit: true });
});

test("a barred review line is question text: an arrow in it starts no answer, and a barred Submit row does not count", () => {
  assert.deepEqual(reviewOf(["Review your answers", "", " │ ● Should the flow go A", " │   → B?", "   → Yes", "", "❯ 1. Submit answers"].join("\n")), { answers: ["Yes"], submit: true });
  assert.equal(reviewOf(["Review your answers", "", " ● Ready?", "   → Yes", "", " │ 1. Submit answers"].join("\n")).submit, false);
});

test("a barred line after an answer closes it, so the answer differs from the same answer written without the bar", () => {
  const review = (next) => reviewOf(["Review your answers", "", " ● Size?", "   → Large and", next, "", "❯ 1. Submit answers"].join("\n")).answers;
  assert.deepEqual(review("     tall"), ["Large and tall"]);
  assert.deepEqual(review("   │ tall"), ["Large and"]);
});

const noKeys = (sim) => assert.deepEqual(keysSent(sim).concat(sim.calls.filter(([cmd, , key]) => cmd === "keys" && key === "f12").map(() => "f12")), []);

test("the pre-check types nothing when the terminal is not blocked on a question", async () => {
  const sim = claudeDialog([fruit]);
  sim.state = "done";
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual(out, { ok: false, typed: false, why: "the terminal is not waiting on a question" });
  noKeys(sim);
});

test("the pre-check types nothing when the status names another question or reports no turn", async () => {
  const sim = claudeDialog([size]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the terminal is waiting on another question"]);
  const late = claudeDialog([fruit], { turn: null });
  assert.equal((await typeAnswer(ioFor(late), "t1", cardOf([fruit]), stateOf([[0]]))).why, "the terminal reports no turn");
  noKeys(sim);
  noKeys(late);
});

test("a generic status message lets the answer and the cancel type once the screen shows the card's question", async () => {
  const sim = claudeDialog([fruit], { msg: "input needed" });
  assert.deepEqual(await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[1]])), { ok: true });
  assert.deepEqual(keysSent(sim), ["2"]);
  assert.deepEqual(sim.result.answers, { "Which fruit do you want?": "Banana" });
  const cancel = claudeDialog([fruit], { msg: "input needed" });
  assert.deepEqual(await typeCancel(ioFor(cancel), "t1", cardOf([fruit])), { ok: true });
  assert.deepEqual(keysSent(cancel), ["esc"]);
  assert.equal(cancel.result.status, "declined");
});

test("a status message that names another question stops the answer and the cancel, though the screen shows the card's question", async () => {
  const msg = "answer: Size? (Small · Large)";
  const sim = claudeDialog([fruit], { msg });
  assert.deepEqual(await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]])), { ok: false, typed: false, why: "the terminal is waiting on another question" });
  noKeys(sim);
  const cancel = claudeDialog([fruit], { msg });
  assert.deepEqual(await typeCancel(ioFor(cancel), "t1", cardOf([fruit])), { ok: false, typed: false, why: "the terminal is waiting on another question" });
  noKeys(cancel);
});

test("a screen that asks another question stops the answer and the cancel, whatever the status message says", async () => {
  for (const msg of ["input needed", "answer: Which fruit do you want? (Apple · Banana · Cherry)", ""]) {
    const sim = claudeDialog([size], { msg });
    const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
    assert.equal(out.typed, false);
    assert.equal(out.ok, false);
    noKeys(sim);
    const cancel = claudeDialog([size], { msg });
    assert.equal((await typeCancel(ioFor(cancel), "t1", cardOf([fruit]))).ok, false);
    noKeys(cancel);
  }
  const named = claudeDialog([size], { msg: "input needed" });
  assert.equal((await typeAnswer(ioFor(named), "t1", cardOf([fruit]), stateOf([[0]]))).why, 'the dialog on screen does not ask "Which fruit do you want?"');
});

test("the pre-check types nothing when the screen shows other options than the card", async () => {
  const sim = claudeDialog([{ ...fruit, options: [...fruit.options.slice(0, 2), { label: "Durian", description: "d" }] }]);
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out.typed, out.why], [false, "the options on screen differ from the card"]);
  noKeys(sim);
});

test("the pre-check answers only from an untouched dialog: a moved cursor, a checked box, typed text or an answered tab each stop it", async () => {
  const cases = [
    [[fruit], (sim) => { sim.cursor[0] = 2; }, "the dialog's cursor has moved"],
    [[toppings], (sim) => { sim.picks[0].add(1); }, "the dialog already holds a choice"],
    [[fruit], (sim) => { sim.texts[0] = "half"; }, "the dialog already holds typed text"],
    [[size, name], (sim) => { sim.done[0] = "Small"; sim.tab = 0; }, "the dialog already holds an answer"],
  ];
  for (const [questions, touch, why] of cases) {
    const sim = claudeDialog(questions);
    touch(sim);
    const out = await typeAnswer(ioFor(sim), "t1", cardOf(questions), stateOf(questions.map(() => [0])));
    assert.deepEqual([out.ok, out.typed, out.why], [false, false, why]);
    noKeys(sim);
  }
});

test("Mike typing in the terminal while the card waits behind the barrier stops it before its key", async () => {
  const sim = claudeDialog([toppings]);
  sim.before.push((args, s) => {
    if (args[0] === "keys" && args[2] === "f12" && !s.moved) {
      s.moved = true;
      s.cursor[0] = 3;
    }
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[1]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the dialog changed on screen"]);
  assert.deepEqual(keysSent(sim), []);
});

test("Mike answering in the terminal between two of the card's keys stops it on the turn and status checks", async () => {
  const sim = claudeDialog([toppings]);
  let f12 = 0;
  sim.before.push((args, s) => {
    if (args[0] === "keys" && args[2] === "f12" && (f12 += 1) === 2) {
      s.state = "working";
      s.turn += 1;
    }
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[0, 1]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, true, "the terminal moved on to another turn"]);
  assert.deepEqual(keysSent(sim), ["1"]);
});

test("a dialog that closes between the barrier and the key is caught by the status check, so no text is pasted", async () => {
  const sim = claudeDialog([fruit]);
  let gets = 0;
  sim.before.push((args, s) => {
    if (args[0] === "get" && (gets += 1) === 3) s.state = "idle";
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[]], ["Hello"]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, true, "the terminal is not waiting on a question"]);
  assert.deepEqual(keysSent(sim), ["4"]);
  assert.equal(sim.prompted, undefined);
});

test("a key whose reply shows the dialog gone stops the card before its next key", async () => {
  const sim = claudeDialog([toppings]);
  sim.before.push((args, s) => {
    if (args[0] === "keys" && args[2] === "2") s.turn += 1;
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[1, 2]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, true, "a key went in after the dialog closed"]);
  assert.deepEqual(keysSent(sim), ["2"]);
});

test("a refused barrier or key stops the card", async () => {
  const sim = claudeDialog([fruit]);
  sim.refuse = (args) => args[0] === "keys";
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the terminal refused a key"]);
  const thrown = claudeDialog([fruit]);
  const out2 = await typeAnswer(ioFor(thrown, { hc: async () => { throw new Error("no hc"); } }), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out2.ok, out2.typed], [false, false]);
});

test("a review that shows other answers than the card stops before 1 is pressed", async () => {
  const sim = claudeDialog([toppings]);
  sim.before.push((args, s) => {
    if (s.review && args[0] === "keys" && args[2] === "f12") s.picks[0].add(1);
  });
  const out = await typeAnswer(ioFor(sim), "t1", cardOf([toppings]), stateOf([[1]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, true, "the review shows other answers than the card"]);
  assert.equal(sim.result, null);
});

test("the post-check needs Claude's result for the call: another answer, no result in time, or an answer where a cancel was sent each fail", async () => {
  const tagged = claudeDialog([fruit]);
  tagged.tag = "<hc from=\"t0\">";
  const out = await typeAnswer(ioFor(tagged), "t1", cardOf([fruit]), stateOf([[]], ["Hi"]));
  assert.deepEqual(out, { ok: false, typed: true, why: "Claude received a different answer than the card's" });
  const silent = claudeDialog([fruit]);
  const io = ioFor(silent, { settled: async () => null });
  const late = await typeAnswer(io, "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual(late, { ok: false, typed: true, why: "Claude did not confirm the answer in time" });
  assert.ok(io.now() >= CONFIRM_MS);
  const flipped = claudeDialog([fruit]);
  const out3 = await typeCancel(ioFor(flipped, { settled: async () => ({ status: "answered", answers: {} }) }), "t1", cardOf([fruit]));
  assert.deepEqual(out3, { ok: false, typed: true, why: "Claude received a different answer than the card's" });
});

test("a panel that closes stops the card before its next key", async () => {
  const sim = claudeDialog([fruit]);
  const out = await typeAnswer(ioFor(sim, { alive: () => false }), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the panel closed"]);
  noKeys(sim);
});

test("a run that ends while a guard check waits sends no key once that check returns", async () => {
  const sim = claudeDialog([fruit]);
  let live = true;
  const hc = async (args) => {
    const out = await sim.hc(args);
    if (args[0] === "get" && sim.calls.some(([cmd, , key]) => cmd === "keys" && key === "f12")) live = false;
    return out;
  };
  const out = await typeAnswer(ioFor(sim, { hc, alive: () => live }), "t1", cardOf([fruit]), stateOf([[0]]));
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the panel closed"]);
  assert.deepEqual(sim.calls.map((args) => args.slice(0, 3).join(" ")), ["get t1 --json", "read t1 --json", "keys t1 f12", "read t1 --json", "get t1 --json"]);
  assert.deepEqual(keysSent(sim), []);
});

test("an answer the keys cannot type is refused before any call: a line break or a leading dash in the text, no options, too many options, or no pick", async () => {
  const sim = claudeDialog([fruit]);
  assert.equal((await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[]], ["two\nlines"]))).why, "a typed answer holds a line break");
  const wide = { ...fruit, options: Array.from({ length: 9 }, (_v, i) => ({ label: `O${i}`, description: "" })) };
  assert.equal((await typeAnswer(ioFor(sim), "t1", cardOf([wide]), stateOf([[0]]))).why, "a question has more options than the keys can reach");
  assert.equal((await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[]]))).why, "a question has no answer");
  assert.equal((await typeAnswer(ioFor(sim), "t1", cardOf([fruit]), stateOf([[]], ["--force me"]))).why, "a typed answer starts with a dash, which hc would read as an option");
  assert.equal((await typeAnswer(ioFor(sim), "t1", cardOf([{ ...fruit, options: [] }]), stateOf([[]], ["x"]))).why, "a question has no options");
  assert.deepEqual(sim.calls, []);
});

test("the plan sends a single-select's typed text instead of its pick, trims it, and orders multi-select picks", () => {
  const card = cardOf([fruit, toppings]);
  assert.deepEqual(planOf(card, stateOf([[1], [3, 0]], ["  Kiwi  ", " x "])), [{ picks: [], text: "Kiwi" }, { picks: [0, 3], text: "x" }]);
  assert.deepEqual(planOf(card, stateOf([[1], []])), [{ picks: [1], text: "" }, { picks: [], text: "" }]);
});

test("the screen readers find the dialog, its rows, the question and the review", () => {
  const sim = claudeDialog([toppings]);
  const block = dialogBlock(sim.screen());
  assert.equal(block[0].startsWith("────"), true);
  assert.equal(block.at(-1).includes("Esc to cancel"), true);
  assert.deepEqual(optionRows(block).slice(0, 2), [{ cursor: true, n: 1, box: " ", label: "Cheese" }, { cursor: false, n: 2, box: " ", label: "Ham" }]);
  assert.equal(screenFor(toppings, block), null);
  assert.equal(untouched(block, 1), null);
  assert.equal(screenFor(fruit, block), "the dialog on screen does not ask \"Which fruit do you want?\"");
  assert.equal(dialogBlock("no dialog here"), null);
  assert.equal(screenFor(fruit, null), "the dialog is not on screen");
  assert.deepEqual(reviewOf("Review your answers\n\n ● Size?\n   → Large and\n     tall\n ● Name?\n   → Guest\n\n❯ 1. Submit answers\n  2. Cancel"), { answers: ["Large and tall", "Guest"], submit: true });
  assert.equal(reviewOf("nothing"), null);
});

const stopsOn = async (sim, questions, state, why, keys) => {
  const out = await typeAnswer(ioFor(sim), "t1", cardOf(questions), state);
  assert.deepEqual(out, { ok: false, typed: true, why });
  assert.deepEqual(keysSent(sim), keys);
  assert.equal(sim.result, null);
};

test("a Type something row the cursor never reaches stops the card before it pastes", async () => {
  const sim = claudeDialog([fruit]);
  sim.drop = (name) => name === "4";
  await stopsOn(sim, [fruit], stateOf([[]], ["Kiwi"]), "the cursor did not reach Type something", ["4"]);
});

test("a multi-select toggle that never shows stops the card before its next key", async () => {
  const sim = claudeDialog([toppings]);
  sim.drop = (name) => name === "2";
  await stopsOn(sim, [toppings], stateOf([[1, 3]]), "the choice of \"Ham\" did not show", ["2"]);
});

test("a pasted multi-select answer that never shows in its row stops the card", async () => {
  const sim = claudeDialog([toppings]);
  sim.drop = (name) => name.startsWith("send:");
  await stopsOn(sim, [toppings], stateOf([[]], ["Basil leaves"]), "the typed answer did not show in its row", ["send:Basil leaves"]);
});

test("a typed multi-select row that does not check stops the card", async () => {
  const sim = claudeDialog([toppings]);
  sim.drop = (name) => name === "enter";
  await stopsOn(sim, [toppings], stateOf([[]], ["Basil leaves"]), "the typed answer did not stay chosen", ["send:Basil leaves", "enter"]);
});

test("a cursor that does not move down stops the card", async () => {
  const sim = claudeDialog([toppings]);
  sim.drop = (name) => name === "down";
  await stopsOn(sim, [toppings], stateOf([[1]]), "the cursor did not move", ["2", "down"]);
});

test("a multi-select with no Submit or Next row stops after one lap and never presses enter", async () => {
  const sim = claudeDialog([toppings]);
  sim.endless = true;
  await stopsOn(sim, [toppings], stateOf([[1]]), "the dialog shows no Submit row", ["2", "down", "down", "down", "down", "down", "down", "down"]);
});

test("a dialog that does not move on to the next question stops the card", async () => {
  const sim = claudeDialog([size, name]);
  sim.drop = (key, s) => s.tab === 0 && key === "2";
  await stopsOn(sim, [size, name], stateOf([[1], [1]]), "the dialog did not move on to \"Name?\"", ["2"]);
});

test("a review that never shows stops the card before it presses 1", async () => {
  const sim = claudeDialog([toppings]);
  sim.drop = (name) => name === "enter";
  await stopsOn(sim, [toppings], stateOf([[3]]), "the review of the answers did not show", ["4", "down", "down", "enter"]);
});

test("a key or a paste refused after the barrier passes stops the card, which counts it as typed", async () => {
  const keyed = claudeDialog([fruit]);
  keyed.refuse = (args) => args[0] === "keys" && args[2] !== "f12";
  assert.deepEqual(await typeAnswer(ioFor(keyed), "t1", cardOf([fruit]), stateOf([[0]])), { ok: false, typed: true, why: "the terminal refused a key" });
  assert.deepEqual(keysSent(keyed), ["1"]);
  const pasted = claudeDialog([fruit]);
  pasted.refuse = (args) => args[0] === "send";
  assert.deepEqual(await typeAnswer(ioFor(pasted), "t1", cardOf([fruit]), stateOf([[]], ["Hi"])), { ok: false, typed: true, why: "the terminal refused a key" });
  assert.deepEqual(keysSent(pasted), ["4", "send:Hi"]);
});

test("a call with several questions needs the row of questions on screen", () => {
  const block = dialogBlock(claudeDialog([fruit]).screen());
  assert.equal(untouched(block, 2), "the dialog shows no row of questions");
  assert.equal(untouched(dialogBlock(claudeDialog([size, name]).screen()), 2), null);
});

test("a cancel stops without esc when the screen or the turn changes behind the barrier", async () => {
  for (const [change, why] of [[(s) => { s.cursor[0] = 2; }, "the dialog changed on screen"], [(s) => { s.turn += 1; }, "the terminal moved on to another turn"]]) {
    const sim = claudeDialog([fruit]);
    sim.before.push((args, s) => {
      if (args[0] === "keys" && args[2] === "f12") change(s);
    });
    const out = await typeCancel(ioFor(sim), "t1", cardOf([fruit]));
    assert.deepEqual(out, { ok: false, typed: false, why });
    assert.deepEqual(keysSent(sim), []);
    assert.equal(sim.result, null);
  }
});
