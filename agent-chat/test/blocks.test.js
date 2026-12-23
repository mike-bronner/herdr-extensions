import { test } from "node:test";
import assert from "node:assert/strict";
import { Blocks } from "../mods/agent-chat/blocks.js";

const fake = (made) => (value, part) => {
  const state = { text: value, range: null, focused: 0, blurred: 0, released: false, part,
    value() { return this.text; },
    set_value(text) { this.text = text; this.range = null; },
    selected_range() { return this.range ?? { start: this.text.length, end: this.text.length }; },
    set_selected_range(range) { this.range = range; },
    focus() { this.focused += 1; },
    blur() { this.blurred += 1; },
    release() { this.released = true; return true; } };
  made.push(state);
  return state;
};
const typed = (blocks, text, at = text.length) => {
  const { state } = blocks.current();
  state.text = text;
  state.range = { start: at, end: at };
  blocks.seen(blocks.current());
};
const openNow = (blocks) => {
  const part = blocks.current();
  const mark = blocks.opening(part);
  return Boolean(mark) && blocks.open(part, mark);
};
const shape = (blocks) => blocks.parts.map((part) => [part.kind, part.state.value()]);

test("a text part opens a code block on three backticks at a line's start, keeps the text above, and puts the cursor at the start of the block", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "");
  typed(blocks, "Run:\n```");
  assert.deepEqual(blocks.opening(blocks.parts[0]), { at: 8, head: "Run:\n```" });
  assert.equal(openNow(blocks), true);
  assert.deepEqual(shape(blocks), [["text", "Run:"], ["code", ""], ["text", ""]]);
  assert.equal(blocks.at, 1);
  assert.equal(made[1].focused, 1);
  assert.deepEqual(made[1].range, { start: 0, end: 0 });
  assert.equal(made[1].part, blocks.parts[1], "each state is made for its own part");
  assert.deepEqual([blocks.parts[0].prev, blocks.parts[0].now, blocks.parts[0].cut], ["Run:", "Run:", 1]);
  assert.equal(blocks.value(), "Run:\n```\n\n```");
});

test("text typed after the backticks before the block opens becomes code, with the cursor kept after it", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "a\n```");
  const mark = blocks.opening(blocks.parts[0]);
  typed(blocks, "a\n```xy\nb", 7);
  assert.equal(blocks.open(blocks.parts[0], mark), true);
  assert.deepEqual(shape(blocks), [["text", "a"], ["code", "xy"], ["text", "b"]]);
  assert.deepEqual(blocks.parts[1].state.range, { start: 2, end: 2 });
});

test("a pending block does not open once the text before its backticks changed, or for a part that left the box", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  const mark = blocks.opening(blocks.parts[0]);
  typed(blocks, "x```");
  assert.equal(blocks.open(blocks.parts[0], mark), false);
  typed(blocks, "```");
  assert.equal(openNow(blocks), true);
  assert.equal(blocks.open(blocks.parts[0], mark), false, "a second open of the same backticks does nothing");
  const gone = blocks.parts[2];
  blocks.set_value("");
  gone.state.text = "```";
  assert.equal(blocks.opening(gone), null);
  assert.equal(blocks.open(gone, mark), false);
});

test("no block opens in a code part, in a message that starts with !, or without three backticks at a line's start", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "``");
  assert.equal(blocks.opening(blocks.parts[0]), null);
  typed(blocks, "!ls\n```");
  assert.equal(blocks.opening(blocks.parts[0]), null);
  assert.equal(blocks.open(blocks.parts[0], { at: 7, head: "!ls\n```" }), false);
  typed(blocks, "```");
  openNow(blocks);
  typed(blocks, "x\n```");
  assert.equal(blocks.opening(blocks.parts[1]), null);
  assert.equal(blocks.open(blocks.parts[1], { at: 5, head: "x\n```" }), false);
});

test("a block opened below another block splits the text between them", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "a\n```npm test\nb", 5);
  openNow(blocks);
  assert.deepEqual(shape(blocks), [["text", "a"], ["code", "npm test"], ["text", "b"]]);
  blocks.go(2, 1);
  typed(blocks, "b\n```");
  openNow(blocks);
  assert.deepEqual(shape(blocks), [["text", "a"], ["code", "npm test"], ["text", "b"], ["code", ""], ["text", ""]]);
  assert.equal(blocks.at, 3);
});

test("an empty first text part above a block is hidden while another part has the cursor, and Up cannot reach it", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  openNow(blocks);
  assert.deepEqual(blocks.shown(), blocks.parts.slice(1));
  typed(blocks, "abc", 1);
  assert.equal(blocks.step(-1), "stay");
  assert.deepEqual([blocks.at, blocks.parts[1].state.range], [1, { start: 1, end: 1 }]);
  blocks.go(0, 0);
  assert.deepEqual(blocks.shown(), blocks.parts, "the first part shows while it has the cursor");
});

test("a code part is left at once from its first line upward and its last line downward, and passes the key on elsewhere", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "top\n```");
  openNow(blocks);
  typed(blocks, "one\ntwo", 1);
  assert.equal(blocks.step(1), "pass", "Down on the block's first of two lines");
  blocks.current().state.range = { start: 5, end: 5 };
  assert.equal(blocks.step(-1), "pass", "Up on the block's second line");
  assert.equal(blocks.step(1), "moved");
  assert.deepEqual([blocks.at, blocks.parts[2].state.range], [2, { start: 0, end: 0 }]);
  assert.equal(blocks.step(1), "pass", "Down on the last part of the box");
  assert.equal(blocks.step(-1), "moved", "Up at the start of the empty line");
  assert.deepEqual([blocks.at, blocks.parts[1].state.range], [1, { start: 7, end: 7 }]);
  blocks.current().state.range = { start: 2, end: 2 };
  assert.equal(blocks.step(-1), "moved");
  assert.deepEqual([blocks.at, blocks.parts[0].state.range], [0, { start: 3, end: 3 }]);
  assert.equal(blocks.step(-1), "pass", "Up on the first part of the box");
});

test("a text part leaves at once only from its very start or end, and otherwise asks to watch whether the text area moved", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "top\n```");
  openNow(blocks);
  blocks.go(0, 1);
  assert.equal(blocks.step(1), "watch");
  assert.equal(blocks.at, 0);
  assert.equal(blocks.leave(blocks.parts[0], 1), true);
  assert.equal(blocks.at, 1);
  assert.equal(blocks.leave(blocks.parts[0], 1), false, "a part that no longer has the cursor does not leave");
  blocks.go(2, 0);
  blocks.parts[2].state.text = "long line";
  blocks.parts[2].state.range = { start: 4, end: 4 };
  assert.equal(blocks.step(-1), "watch");
  blocks.parts[2].state.range = { start: 0, end: 0 };
  assert.equal(blocks.step(-1), "moved");
  blocks.go(0, 3);
  assert.equal(blocks.step(1), "moved", "Down at the end of the text");
});

test("set_value brings the box back to one text part, releases the others, and gives the keyboard to the first part only when another part had it", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "");
  typed(blocks, "```");
  openNow(blocks);
  blocks.onFocus(blocks.parts[1], true);
  blocks.set_value("plain");
  assert.deepEqual(shape(blocks), [["text", "plain"]]);
  assert.deepEqual(made.map((state) => state.released), [false, true, true]);
  assert.equal(blocks.at, 0);
  assert.equal(made[0].focused, 1);
  assert.deepEqual([blocks.parts[0].prev, blocks.parts[0].now], ["plain", "plain"]);
  typed(blocks, "```");
  openNow(blocks);
  blocks.onFocus(blocks.parts[1], false);
  blocks.set_value("");
  assert.equal(made[0].focused, 1, "a box without the keyboard does not take it");
  blocks.onFocus(blocks.parts[0], true);
  blocks.set_value("x");
  assert.equal(made[0].focused, 1, "the first part that has the keyboard keeps it");
});

test("only a blur from the part with the cursor takes the box out of typing, in either order of blur and focus", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "top\n```");
  openNow(blocks);
  blocks.onFocus(blocks.parts[1], true);
  blocks.go(2, 0);
  blocks.onFocus(blocks.parts[1], false);
  blocks.onFocus(blocks.parts[2], true);
  assert.deepEqual([blocks.inside, blocks.at], [true, 2]);
  blocks.go(1, 0);
  blocks.onFocus(blocks.parts[1], true);
  blocks.onFocus(blocks.parts[2], false);
  assert.deepEqual([blocks.inside, blocks.at], [true, 1]);
  blocks.onFocus(blocks.parts[1], false);
  assert.equal(blocks.inside, false);
  blocks.onFocus({ kind: "text" }, true);
  assert.deepEqual([blocks.inside, blocks.at], [false, 1], "a part that left the box marks nothing");
  blocks.focus();
  blocks.blur();
  assert.deepEqual([blocks.parts[1].state.focused, blocks.parts[1].state.blurred], [3, 1]);
  blocks.set_selected_range({ start: 0, end: 0 });
  assert.deepEqual(blocks.parts[1].state.range, { start: 0, end: 0 });
});

test("seen keeps the text before the last change, and put sets both to the new text", () => {
  const blocks = new Blocks(fake([]), "a");
  typed(blocks, "ab");
  assert.deepEqual([blocks.parts[0].prev, blocks.parts[0].now], ["a", "ab"]);
  blocks.seen(blocks.parts[0]);
  assert.deepEqual([blocks.parts[0].prev, blocks.parts[0].now], ["a", "ab"], "no change keeps both");
  blocks.put(blocks.parts[0], "c");
  assert.deepEqual([blocks.parts[0].prev, blocks.parts[0].now, blocks.parts[0].state.text], ["c", "c", "c"]);
});
