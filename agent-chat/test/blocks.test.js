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

test("edge names what Up and Down would do without moving anything, and keys takes a key only where the box acts on it", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "top\n```");
  openNow(blocks);
  typed(blocks, "one\ntwo", 1);
  assert.deepEqual([blocks.edge(-1), blocks.edge(1), blocks.keys()], ["move", "pass", { up: true, down: false }]);
  assert.deepEqual([blocks.at, blocks.parts[1].state.range], [1, { start: 1, end: 1 }], "edge moved nothing");
  blocks.current().state.range = { start: 5, end: 5 };
  assert.deepEqual([blocks.edge(-1), blocks.edge(1), blocks.keys()], ["pass", "move", { up: false, down: true }]);
  blocks.go(0, 1);
  assert.deepEqual([blocks.edge(-1), blocks.edge(1), blocks.keys()], ["pass", "watch", { up: false, down: false }], "a text part's wrapped rows stay the text area's");
  blocks.go(0, 3);
  assert.deepEqual([blocks.edge(1), blocks.keys()], ["move", { up: false, down: true }]);
  blocks.go(2, 0);
  assert.deepEqual([blocks.edge(-1), blocks.edge(1), blocks.keys()], ["move", "pass", { up: true, down: false }]);
});

test("a block with no part above it keeps Up from its first line, so keys takes it", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  openNow(blocks);
  typed(blocks, "abc", 1);
  assert.deepEqual([blocks.edge(-1), blocks.keys()], ["stay", { up: true, down: true }]);
});

test("still holds only while the part that has the cursor and its selection are what mark saw", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "top\n```");
  openNow(blocks);
  assert.equal(blocks.still(), false, "nothing marked yet");
  typed(blocks, "one\ntwo", 1);
  blocks.mark();
  assert.equal(blocks.still(), true);
  blocks.current().state.range = { start: 1, end: 3 };
  assert.equal(blocks.still(), false, "the selection grew");
  blocks.mark();
  blocks.go(0, 1);
  blocks.parts[0].state.range = { start: 1, end: 3 };
  assert.equal(blocks.still(), false, "another part has the cursor at the same offsets");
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

const ranges = (blocks) => blocks.parts.map((part) => part.state.range);

test("a box made from a saved draft shows its complete fenced blocks as code parts, holds the exact text, and puts the cursor at the end", () => {
  const draft = "Look:\n~~~ sh\nls\n~~~\n\n```py\nx\n```\ntail";
  const blocks = new Blocks(fake([]), draft);
  assert.deepEqual(shape(blocks), [["text", "Look:"], ["code", "ls"], ["text", ""], ["code", "x"], ["text", "tail"]]);
  assert.equal(blocks.value(), draft);
  assert.equal(blocks.at, 4);
  assert.deepEqual(ranges(blocks), [null, null, null, null, { start: 4, end: 4 }]);
  assert.equal(blocks.parts[2].keep, true, "the blank line between the blocks is kept");
  assert.deepEqual(blocks.parts[1].fence, { open: "~~~ sh", close: "~~~" });
});

test("a block opened by typing after a list item's unclosed fence gives the same parts when its text comes back as a saved draft", () => {
  for (const [head, code] of [["- step:\n  ```\n  npm i\nthen restart", "y"], ["- a\n  ```\n  x", "z"]]) {
    const blocks = new Blocks(fake([]), "");
    typed(blocks, `${head}\n\`\`\``);
    openNow(blocks);
    typed(blocks, code);
    assert.deepEqual(shape(blocks), [["text", head], ["code", code], ["text", ""]], head);
    assert.deepEqual(shape(new Blocks(fake([]), blocks.value())), shape(blocks), head);
  }
});

test("a saved draft that starts with !, or holds no complete block, stays one text part", () => {
  for (const draft of ["!cat <<x\n```\ny\n```", "```py\nno end", "", undefined]) {
    const blocks = new Blocks(fake([]), draft);
    assert.equal(blocks.parts.length, 1, String(draft));
    assert.deepEqual([blocks.at, blocks.parts[0].state.range], [0, null]);
  }
});

test("a draft that starts with a block hides the empty line above it, but shows a blank line written there", () => {
  assert.deepEqual(new Blocks(fake([]), "```\nx\n```\n").shown().map((part) => part.kind), ["code", "text"]);
  const blocks = new Blocks(fake([]), "\n```\nx\n```");
  assert.deepEqual(blocks.shown().map((part) => part.kind), ["text", "code", "text"]);
  assert.equal(blocks.value(), "\n```\nx\n```");
});

test("set_value draws the fenced blocks of the text put back, with the cursor at its end, and moves the keyboard there when the box had it", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "");
  blocks.onFocus(blocks.parts[0], true);
  blocks.set_value("held\n```\nnpm test\n```");
  assert.deepEqual(shape(blocks), [["text", "held"], ["code", "npm test"], ["text", ""]]);
  assert.equal(blocks.value(), "held\n```\nnpm test\n```");
  assert.deepEqual([blocks.at, made[2].range, made[2].focused, made[0].focused], [2, { start: 0, end: 0 }, 1, 0]);
  blocks.set_value("again\n```\nx\n```\n");
  assert.deepEqual(made.slice(1, 3).map((state) => state.released), [true, true]);
  assert.deepEqual([blocks.at, blocks.parts[2].keep, blocks.value()], [2, true, "again\n```\nx\n```\n"]);
  blocks.onFocus(blocks.current(), false);
  blocks.set_value("```\ny\n```");
  assert.equal(blocks.current().state.focused, 0, "a box without the keyboard does not take it");
  blocks.set_value("!x\n```\ny\n```");
  assert.deepEqual(shape(blocks), [["text", "!x\n```\ny\n```"]]);
});

test("fenced text pasted into a text part becomes code parts with the exact text, and the cursor goes where it was in the pasted text", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "Hi\n```js\na\n```\nBye", 15);
  const part = blocks.parts[0];
  assert.equal(blocks.folded(part).length, 3);
  assert.equal(blocks.unfold(part), true);
  assert.deepEqual(shape(blocks), [["text", "Hi"], ["code", "a"], ["text", "Bye"]]);
  assert.equal(blocks.value(), "Hi\n```js\na\n```\nBye");
  assert.deepEqual([blocks.at, blocks.parts[2].state.range, blocks.parts[2].state.focused], [2, { start: 0, end: 0 }, 1], "a cursor at the start of the line below the block stays there");
  assert.equal(part.cut, 1, "an Enter still waiting on the old text is dropped");
  assert.equal(blocks.unfold(part), false, "nothing is left to cut");

  const inside = new Blocks(fake([]), "");
  typed(inside, "```\nabc\n```", 6);
  inside.unfold(inside.parts[0]);
  assert.deepEqual([inside.at, inside.parts[1].state.range], [1, { start: 2, end: 2 }]);

  for (const end of [11, 13, 14]) {
    const fence = new Blocks(fake([]), "");
    typed(fence, "Hi\n```js\na\n```\nBye", end);
    fence.unfold(fence.parts[0]);
    assert.deepEqual([fence.at, fence.parts[2].state.range], [2, { start: 0, end: 0 }], `a cursor at ${end}, on the closing fence line, goes to the start of the line below`);
  }
  const last = new Blocks(fake([]), "");
  typed(last, "Hi\n```js\na\n```\nBye", 10);
  last.unfold(last.parts[0]);
  assert.deepEqual([last.at, last.parts[1].state.range], [1, { start: 1, end: 1 }], "a cursor at the end of the code's last line stays in the block");

  const above = new Blocks(fake([]), "");
  typed(above, "top\n```\nx\n```", 2);
  above.unfold(above.parts[0]);
  assert.deepEqual([above.at, above.parts[0].state.range], [0, { start: 2, end: 2 }]);
});

test("a paste into the text below a block cuts that part only, and a part without the cursor leaves the cursor where it is", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  openNow(blocks);
  const below = blocks.parts[2];
  below.state.text = "```\ny\n```\n";
  assert.equal(blocks.unfold(below), true);
  assert.deepEqual(shape(blocks), [["text", ""], ["code", ""], ["text", ""], ["code", "y"], ["text", ""]]);
  assert.equal(blocks.value(), "```\n\n```\n```\ny\n```\n");
  assert.equal(blocks.at, 1, "the cursor stays in the first block");
  assert.equal(below.state.focused, 0);

  const later = new Blocks(fake([]), "a\n```\nx\n```\nb");
  later.go(0, 0);
  later.parts[2].state.text = "b\n~~~\nz\n~~~";
  later.unfold(later.parts[2]);
  assert.deepEqual(shape(later), [["text", "a"], ["code", "x"], ["text", "b"], ["code", "z"], ["text", ""]]);
  assert.equal(later.at, 0);
  later.go(3, 0);
  const held = later.current();
  later.parts[0].state.text = "a\n```\nq\n```";
  later.unfold(later.parts[0]);
  assert.deepEqual([later.at, later.current()], [5, held], "a cut above the cursor moves its index with it");
});

test("no paste is cut in a code part, in a part that left the box, or in a message that starts with !", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  openNow(blocks);
  blocks.parts[1].state.text = "```\nx\n```";
  assert.equal(blocks.folded(blocks.parts[1]), null);
  assert.equal(blocks.unfold(blocks.parts[1]), false);
  const gone = blocks.parts[2];
  blocks.set_value("");
  gone.state.text = "```\nx\n```";
  assert.equal(blocks.unfold(gone), false);
  typed(blocks, "!run\n```\nx\n```");
  assert.equal(blocks.unfold(blocks.parts[0]), false);
  typed(blocks, "```\nno end");
  assert.equal(blocks.folded(blocks.parts[0]), null);
});

test("drop removes an empty code block, joins the text around it, and puts the cursor where the block was", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "");
  typed(blocks, "Run:\n```");
  openNow(blocks);
  blocks.parts[2].state.text = "Thanks";
  assert.equal(blocks.drop(), true);
  assert.deepEqual(shape(blocks), [["text", "Run:\nThanks"]]);
  assert.deepEqual(made.map((state) => state.released), [false, true, true]);
  assert.deepEqual([blocks.at, made[0].range, made[0].focused], [0, { start: 4, end: 4 }, 1]);
  assert.equal(blocks.parts[0].cut, 2);

  const first = new Blocks(fake([]), "");
  typed(first, "```");
  openNow(first);
  first.parts[2].state.text = "after";
  first.drop();
  assert.deepEqual([shape(first), first.parts[0].state.range], [[["text", "after"]], { start: 0, end: 0 }]);

  const alone = new Blocks(fake([]), "");
  typed(alone, "Run:\n```");
  openNow(alone);
  alone.drop();
  assert.deepEqual([shape(alone), alone.value(), alone.parts[0].state.range], [[["text", "Run:"]], "Run:", { start: 4, end: 4 }]);
});

test("drop keeps a blank line written below the block and later blocks in place", () => {
  const blocks = new Blocks(fake([]), "a\n```\nx\n```\n\n```\ny\n```");
  blocks.parts[1].state.text = "";
  blocks.go(1, 0);
  assert.equal(blocks.drop(), true);
  assert.deepEqual(shape(blocks), [["text", "a\n"], ["code", "y"], ["text", ""]]);
  assert.equal(blocks.value(), "a\n\n```\ny\n```");
  assert.deepEqual([blocks.at, blocks.parts[0].state.range], [0, { start: 1, end: 1 }], "the cursor goes to the end of the text above, before the kept blank line");
});

test("drop of an empty block with empty text on both sides leaves one empty text part with the cursor at its start", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "");
  typed(blocks, "```");
  openNow(blocks);
  assert.equal(blocks.drop(), true);
  assert.deepEqual(shape(blocks), [["text", ""]]);
  assert.equal(blocks.value(), "");
  assert.deepEqual(made.map((state) => state.released), [false, true, true]);
  assert.deepEqual([blocks.at, made[0].range, made[0].focused], [0, { start: 0, end: 0 }, 1]);
});

test("drop does nothing in a code block that holds code, or in a text part", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```");
  openNow(blocks);
  blocks.parts[1].state.text = "x";
  assert.equal(blocks.drop(), false);
  blocks.go(2, 0);
  assert.equal(blocks.drop(), false);
  assert.equal(blocks.parts.length, 3);
  assert.equal(new Blocks(fake([]), "").drop(), false);
});

test("text that comes to start with ! turns the box back into one text part with the exact text, the cursor where it was, and any waiting Enter dropped", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "Run:\n```\nls\n```\nThanks");
  blocks.go(0, 0);
  blocks.onFocus(blocks.parts[0], true);
  assert.equal(blocks.shell(), false);
  typed(blocks, "!Run:", 1);
  assert.equal(blocks.shell(), true);
  assert.equal(blocks.plain(), true);
  assert.deepEqual(shape(blocks), [["text", "!Run:\n```\nls\n```\nThanks"]]);
  assert.deepEqual(made.map((state) => state.released), [false, true, true]);
  assert.deepEqual([blocks.at, made[0].range, blocks.parts[0].cut, blocks.parts[0].keep], [0, { start: 1, end: 1 }, 1, false]);
  assert.equal(blocks.shell(), false);
  assert.equal(blocks.plain(), false, "a box that is already plain is left alone");
  assert.equal(blocks.opening(blocks.parts[0]), null);
  assert.equal(blocks.folded(blocks.parts[0]), null);
});

test("plain puts a cursor from a later part at the same place in the joined text, and gives the keyboard to the text part when the box had it", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "x\n```sh\nab\n```\ny");
  blocks.parts[0].state.text = "!x";
  blocks.go(1, 1);
  blocks.onFocus(blocks.parts[1], true);
  assert.equal(blocks.plain(), true);
  assert.equal(blocks.value(), "!x\n```sh\nab\n```\ny");
  assert.deepEqual([made[0].range, made[0].focused], [{ start: 10, end: 10 }, 1]);
  assert.equal(blocks.value().slice(10), "b\n```\ny");
});

test("plain keeps a selection whose ends differ over the same text in the joined message, and leaves the keyboard alone when the box does not have it", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "x\n```sh\nab\n```\ny");
  blocks.parts[0].state.text = "!x";
  blocks.go(1, 0);
  blocks.parts[1].state.range = { start: 0, end: 2 };
  const focused = made[0].focused;
  assert.equal(blocks.inside, false);
  assert.equal(blocks.plain(), true);
  assert.deepEqual(made[0].range, { start: 9, end: 11 });
  assert.equal(blocks.value().slice(9, 11), "ab");
  assert.equal(made[0].focused, focused, "a box without the keyboard does not take it");
});

test("Backspace that drops an empty first block and brings a ! line to the front leaves one text part with the exact text", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "```\n\n```\n!ls\n```\ny\n```");
  assert.deepEqual(shape(blocks), [["text", ""], ["code", ""], ["text", "!ls"], ["code", "y"], ["text", ""]]);
  blocks.go(1, 0);
  assert.equal(blocks.drop(), true);
  assert.deepEqual(shape(blocks), [["text", "!ls\n```\ny\n```"]]);
  assert.equal(blocks.value(), "!ls\n```\ny\n```");
  assert.deepEqual(made.map((state) => state.released), [false, true, true, true, true]);
  assert.deepEqual([blocks.at, made[0].range], [0, { start: 0, end: 0 }]);
});

test("set_value with text that starts with ! releases every block and leaves one text part", () => {
  const made = [];
  const blocks = new Blocks(fake(made), "a\n```\nx\n```");
  blocks.set_value("!x\n```\ny\n```");
  assert.deepEqual(shape(blocks), [["text", "!x\n```\ny\n```"]]);
  assert.deepEqual(made.map((state) => state.released), [false, true, true]);
  assert.equal(blocks.at, 0);
});

const enter = (blocks, part, shift = false) => {
  const { state } = part;
  const at = state.selected_range().start;
  state.text = state.text.slice(0, at) + "\n" + state.text.slice(at);
  state.range = { start: at + 1, end: at + 1 };
  blocks.seen(part);
  return blocks.press(part, shift);
};

test("an Enter that would send, waiting while the box changes shape, has its new line taken out and is dropped", () => {
  const pasted = new Blocks(fake([]), "");
  typed(pasted, "See:\n```js\nx\n```");
  const part = pasted.parts[0];
  assert.deepEqual(enter(pasted, part), { now: "See:\n```js\nx\n```\n", text: "See:\n```js\nx\n```", at: 16 });
  assert.equal(pasted.unfold(part), true);
  assert.equal(pasted.value(), "See:\n```js\nx\n```");
  assert.deepEqual(shape(pasted), [["text", "See:"], ["code", "x"], ["text", ""]]);
  assert.equal(part.cut, 2, "the waiting Enter sees its part was cut");

  const dropped = new Blocks(fake([]), "");
  typed(dropped, "Run:\n```");
  openNow(dropped);
  enter(dropped, dropped.parts[0]);
  dropped.go(1, 0);
  assert.equal(dropped.drop(), true);
  assert.deepEqual([shape(dropped), dropped.parts[0].state.range], [[["text", "Run:"]], { start: 4, end: 4 }]);

  const shell = new Blocks(fake([]), "a\n```\nx\n```");
  shell.go(0, 1);
  typed(shell, "!a", 2);
  enter(shell, shell.parts[0]);
  assert.equal(shell.plain(), true);
  assert.deepEqual([shape(shell), shell.parts[0].state.range, shell.parts[0].cut], [[["text", "!a\n```\nx\n```"]], { start: 2, end: 2 }, 2]);
});

test("two Enters that would send, waiting while the box changes shape, both have their new lines taken out", () => {
  const blocks = new Blocks(fake([]), "");
  const pasted = "See:\n```js\nx\n```";
  typed(blocks, pasted);
  const part = blocks.parts[0];
  enter(blocks, part);
  assert.deepEqual(enter(blocks, part), { now: `${pasted}\n\n`, text: pasted, at: pasted.length });
  assert.equal(blocks.unfold(part), true);
  assert.equal(blocks.value(), pasted);
  assert.deepEqual(shape(blocks), [["text", "See:"], ["code", "x"], ["text", ""]]);

  const shell = new Blocks(fake([]), "a\n```\nx\n```");
  shell.go(0, 1);
  typed(shell, "!a", 2);
  enter(shell, shell.parts[0]);
  enter(shell, shell.parts[0]);
  assert.equal(shell.plain(), true);
  assert.deepEqual([shape(shell), shell.parts[0].state.range], [[["text", "!a\n```\nx\n```"]], { start: 2, end: 2 }]);
});

test("text typed between two Enters that would send, waiting while the box changes shape, stays, and only the second Enter's new line is taken out", () => {
  const blocks = new Blocks(fake([]), "");
  const pasted = "See:\n```js\nx\n```";
  typed(blocks, pasted);
  const part = blocks.parts[0];
  enter(blocks, part);
  typed(blocks, `${pasted}\ny`);
  assert.deepEqual(enter(blocks, part), { now: `${pasted}\ny\n`, text: `${pasted}\ny`, at: pasted.length + 2 });
  assert.equal(blocks.unfold(part), true);
  assert.equal(blocks.value(), `${pasted}\ny`);
  assert.deepEqual(shape(blocks), [["text", "See:"], ["code", "x"], ["text", "y"]]);
});

test("an Enter that adds a line, by Shift, in a code part or inside an open fence, keeps its new line when the box changes shape", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "a\n```\nx\n```");
  assert.equal(enter(blocks, blocks.parts[0], true), null);
  assert.equal(blocks.unfold(blocks.parts[0]), true);
  assert.equal(blocks.value(), "a\n```\nx\n```\n");
  const code = blocks.parts[1];
  blocks.go(1, 1);
  assert.equal(enter(blocks, code, true), null);
  const open = new Blocks(fake([]), "");
  typed(open, "```py");
  assert.equal(enter(open, open.parts[0]), null);
  assert.equal(open.parts[0].state.text, "```py\n");
});

test("a waiting Enter whose text changed again before the box changed shape is left as it is", () => {
  const blocks = new Blocks(fake([]), "");
  typed(blocks, "```\nx\n```");
  enter(blocks, blocks.parts[0]);
  typed(blocks, "```\nx\n```\nmore");
  blocks.unfold(blocks.parts[0]);
  assert.equal(blocks.value(), "```\nx\n```\nmore");
  assert.equal(blocks.parts[0].enter, null);
});
