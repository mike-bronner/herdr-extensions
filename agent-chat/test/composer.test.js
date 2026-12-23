import { test } from "node:test";
import assert from "node:assert/strict";
import { RING_STEPS, afterEnter, boxKey, draftKey, joinParts, offsetIn, openFence, opensBlock, sendButton, splitFences, usageShown, withoutNewline } from "../mods/agent-chat/composer.js";

const at = (n) => ({ start: n, end: n });

test("openFence is true only while a ``` fence is open before the cursor", () => {
  assert.equal(openFence(""), false);
  assert.equal(openFence("plain `code` text"), false);
  assert.equal(openFence("```js"), true);
  assert.equal(openFence("```js\nconst a = 1;"), true);
  assert.equal(openFence("```js\nconst a = 1;\n```"), false);
  assert.equal(openFence("```\na\n```\nmore\n```"), true);
  assert.equal(openFence("   ```"), true, "up to three spaces of indent still open a fence");
  assert.equal(openFence("    ```"), false, "four spaces of indent make an indented line, not a fence");
  assert.equal(openFence("``"), false);
  assert.equal(openFence("```a`b"), false, "an info string with a backtick is no fence");
  assert.equal(openFence("````\n```"), true, "a shorter fence does not close a longer one");
  assert.equal(openFence("````\n`````"), false, "a longer fence closes a shorter one");
  assert.equal(openFence("```\n``` not a close"), true, "a closing fence takes nothing after it");
  assert.equal(openFence("```\n```   "), false, "a closing fence may end in spaces");
  assert.equal(openFence(null), false);
  assert.equal(openFence("~~~"), true, "a tilde fence opens too");
  assert.equal(openFence("~~~py\nx\n~~~"), false);
  assert.equal(openFence("~~~ a`b"), true, "a tilde fence's info string may hold a backtick");
  assert.equal(openFence("~~~\n```"), true, "backticks do not close a tilde fence");
  assert.equal(openFence("```\n~~~"), true, "tildes do not close a backtick fence");
  assert.equal(openFence("~~~~\n~~~"), true, "a shorter tilde fence does not close a longer one");
  assert.equal(openFence("~~"), false);
});

test("withoutNewline gives back the text from before Enter added a line break at the cursor", () => {
  assert.deepEqual(withoutNewline("abcd", "ab\ncd", at(3)), { text: "abcd", at: 2 });
  assert.deepEqual(withoutNewline("  foo", "  foo\n  ", at(8)), { text: "  foo", at: 5 }, "with the indent the textarea carries over");
  assert.deepEqual(withoutNewline("abXYcd", "ab\ncd", at(3)), { text: "abXYcd", at: 2 }, "a selection Enter replaced comes back");
  assert.deepEqual(withoutNewline("", "\n", at(1)), { text: "", at: 0 });
});

test("withoutNewline finds nothing when the last edit was not a line break at the cursor", () => {
  assert.equal(withoutNewline("ab\ncd", "ab\ncd", at(3)), null, "no edit");
  assert.equal(withoutNewline("ab", "abc", at(3)), null, "a typed letter");
  assert.equal(withoutNewline("a\nb", "a\nbc", at(4)), null, "a letter after an older line break");
  assert.equal(withoutNewline("a\n", "a\n ", at(3)), null, "a space typed after an older line break");
  assert.equal(withoutNewline("a\nbc", "a\nb", at(3)), null, "a deletion");
  assert.equal(withoutNewline("ab", "a\nb", at(3)), null, "the cursor is not right after the break");
  assert.equal(withoutNewline("ab\ncd", "a\nd", at(2)), null, "a replaced selection that held a line break");
  assert.equal(withoutNewline("ab", "a\nb", null), null);
  assert.equal(withoutNewline("ab", "a\nb", at(9)), null);
  assert.equal(withoutNewline(null, "a\nb", at(2)), null);
});

test("afterEnter sends outside a fence, adds or keeps a line break inside one and for Shift+Enter", () => {
  assert.deepEqual(afterEnter("hi", "hi", at(2), false), { act: "send", text: "hi" });
  assert.deepEqual(afterEnter("hi", "hi\n", at(3), false), { act: "send", text: "hi" }, "the textarea's own break comes out of the prompt");
  assert.deepEqual(afterEnter("hi", "hi", at(2), true), { act: "newline" });
  assert.deepEqual(afterEnter("hi", "hi\n", at(3), true), { act: "keep" });
  assert.deepEqual(afterEnter("```js", "```js", at(5), false), { act: "newline" });
  assert.deepEqual(afterEnter("```js", "```js\n", at(6), false), { act: "keep" });
  const closed = "```js\na\n```";
  assert.deepEqual(afterEnter(closed, closed, at(closed.length), false), { act: "send", text: closed });
  assert.deepEqual(afterEnter(closed, closed, at(7), false), { act: "newline" }, "the cursor inside the fence decides, not the end of the text");
  assert.deepEqual(afterEnter("x", "x", null, false), { act: "send", text: "x" });
});

test("sendButton sends text, queues it while Claude works, offers Stop for an empty box while Claude works, and does nothing mid-stop", () => {
  assert.deepEqual(sendButton({ text: "Hi" }), { label: "Send", act: "send" });
  assert.deepEqual(sendButton({ text: "Hi", working: true }), { label: "Queue", act: "send" });
  assert.deepEqual(sendButton({ text: " \n ", working: true }), { label: "Stop", act: "stop" });
  assert.deepEqual(sendButton({ text: "", working: false }), { label: "Send", act: null });
  assert.deepEqual(sendButton({ text: "", working: true, stopping: true }), { label: "Stopping…", act: null });
  assert.deepEqual(sendButton({ text: "Hi", working: true, stopping: true }), { label: "Stopping…", act: null });
  assert.deepEqual(sendButton(), { label: "Send", act: null });
});

test("sendButton sends text directly when only background work runs, and still offers Stop for an empty box", () => {
  assert.deepEqual(sendButton({ text: "Hi", working: true, queues: false }), sendButton({ text: "Hi" }));
  assert.deepEqual(sendButton({ text: "Hi", working: true, queues: true }), sendButton({ text: "Hi", working: true }));
  assert.deepEqual(sendButton({ text: "", working: true, queues: false }), { label: "Stop", act: "stop" });
  assert.deepEqual(sendButton({ text: "", working: true, queues: false, stopping: true }), { label: "Stopping…", act: null });
});

test("the draft is kept per session", () => {
  assert.equal(draftKey("0d6f4b8a-7c11-4c3a-9e21-5f0c2b9d4e10"), "agent-chat.draft.0d6f4b8a-7c11-4c3a-9e21-5f0c2b9d4e10");
});

test("boxKey reads Cmd+O as pick, Cmd+Shift+Backspace as clear and Option+Tab as files, and passes every other chord on", () => {
  assert.equal(boxKey({ keystroke: "cmd-o" }), "pick");
  assert.equal(boxKey({ keystroke: "cmd-shift-backspace" }), "clear");
  assert.equal(boxKey({ keystroke: "alt-tab" }), "files");
  for (const keystroke of ["o", "shift-tab", "tab", "cmd-shift-o", "cmd-backspace", "shift-backspace", "enter", "escape"]) assert.equal(boxKey({ keystroke }), null, keystroke);
  assert.equal(boxKey({ key: "o", modifiers: { platform: true } }), null, "a key event without its keystroke spelling matches nothing");
  assert.equal(boxKey(undefined), null);
});


test("usageShown gives the context used as a whole percent with its ring step, and the cost in dollars and cents", () => {
  assert.deepEqual(usageShown({ tokens: 481000, window: 1000000, cost: 6.8912 }), { used: 48, ring: 4, cost: "$6.89" });
  assert.deepEqual(usageShown({ tokens: 0, window: 200000, cost: 0 }), { used: 0, ring: 0, cost: "$0.00" });
  assert.deepEqual(usageShown({ tokens: 1000, window: 200000 }), { used: 1, ring: 1, cost: null }, "any use shows at least one ring step");
  assert.deepEqual(usageShown({ tokens: 99000, window: 100000 }), { used: 99, ring: RING_STEPS - 1, cost: null }, "only a full context fills the ring");
  assert.deepEqual(usageShown({ tokens: 100000, window: 100000 }), { used: 100, ring: RING_STEPS, cost: null });
  assert.deepEqual(usageShown({ tokens: 250000, window: 200000 }), { used: 100, ring: RING_STEPS, cost: null }, "use past the window stays at 100");
});

test("usageShown shows no percent without both a token count and a context window, and no cost unless it is a usable number", () => {
  for (const [tokens, window] of [[undefined, 1000], [1000, undefined], [1000, 0], [-1, 1000], [1000, -5], [NaN, 1000], [1000, Infinity], ["10", 1000]]) assert.deepEqual(usageShown({ tokens, window }), { used: null, ring: null, cost: null }, `${tokens}/${window}`);
  for (const cost of [null, undefined, -0.01, NaN, Infinity, "6.89"]) assert.equal(usageShown({ cost }).cost, null, String(cost));
  assert.deepEqual(usageShown(), { used: null, ring: null, cost: null });
});

test("opensBlock cuts the text where three backticks end a line's start, so the rest of that line becomes code and later lines stay text", () => {
  assert.deepEqual(opensBlock("```", at(3)), { before: "", code: "", after: "" });
  assert.deepEqual(opensBlock("Look:\n```", at(9)), { before: "Look:", code: "", after: "" });
  assert.deepEqual(opensBlock("Look:\n```npm test\nThanks\nBye", at(9)), { before: "Look:", code: "npm test", after: "Thanks\nBye" });
  assert.deepEqual(opensBlock("a\n\n```\n", at(6)), { before: "a\n", code: "", after: "" }, "an empty line above stays in the text");
  assert.deepEqual(opensBlock("```\nx\n```\n```", at(13)), { before: "```\nx\n```", code: "", after: "" }, "a closed raw fence above does not stop a new block");
});

test("opensBlock opens nothing unless the cursor sits right after three backticks at the start of a line, outside an open raw fence", () => {
  assert.equal(opensBlock("``", at(2)), null);
  assert.equal(opensBlock("````", at(4)), null, "a fourth backtick is not the third");
  assert.equal(opensBlock("a```", at(4)), null, "backticks after text on the line");
  assert.equal(opensBlock(" ```", at(4)), null, "an indented fence is not at the start of the line");
  assert.equal(opensBlock("```js", at(5)), null, "the cursor is not right after the backticks");
  assert.equal(opensBlock("```", at(2)), null);
  assert.equal(opensBlock("```", { start: 0, end: 3 }), null, "a selection is not a typed backtick");
  assert.equal(opensBlock("```py\nx\n```", at(12)), null, "three backticks that close a raw fence stay a closing fence");
  assert.equal(opensBlock("~~~\n```", at(7)), null, "inside an open tilde fence");
  assert.equal(opensBlock("```", null), null);
  assert.equal(opensBlock("```", at(9)), null);
  assert.equal(opensBlock(null, at(3)), null);
});

test("joinParts writes text and code blocks in order as Markdown, drops empty text, and fences code longer than any backtick run in it", () => {
  assert.equal(joinParts([{ kind: "text", text: "hi" }]), "hi");
  assert.equal(joinParts([{ kind: "text", text: "" }]), "");
  assert.equal(joinParts([{ kind: "text", text: "Run:" }, { kind: "code", text: "npm test" }, { kind: "text", text: "" }]), "Run:\n```\nnpm test\n```");
  assert.equal(joinParts([{ kind: "text", text: "" }, { kind: "code", text: "a\nb" }, { kind: "text", text: "then" }]), "```\na\nb\n```\nthen");
  assert.equal(joinParts([{ kind: "code", text: "" }, { kind: "text", text: "" }]), "```\n\n```", "an empty block still sends its fences");
  assert.equal(joinParts([{ kind: "code", text: "x" }, { kind: "text", text: "" }, { kind: "code", text: "y" }, { kind: "text", text: "\nend" }]), "```\nx\n```\n```\ny\n```\n\nend");
  assert.equal(joinParts([{ kind: "code", text: "```js\nx\n```" }]), "````\n```js\nx\n```\n````", "code holding a fence gets a longer one");
  assert.equal(joinParts([{ kind: "code", text: "`````" }]), "``````\n`````\n``````");
  assert.equal(joinParts([{ kind: "code", text: "a `b` c" }]), "```\na `b` c\n```", "short backtick runs keep three");
});

test("joinParts fences code with any number of backtick runs, past the engine's argument limit", () => {
  const code = `${"`a".repeat(300000)}\`\`\`\`\``;
  assert.equal(joinParts([{ kind: "code", text: code }]), `\`\`\`\`\`\`\n${code}\n\`\`\`\`\`\``);
});

test("joinParts closes a raw fence left open in text before a block, and leaves the last text and closed fences as typed", () => {
  assert.equal(joinParts([{ kind: "text", text: "```py\nx" }, { kind: "code", text: "y" }, { kind: "text", text: "" }]), "```py\nx\n```\n```\ny\n```");
  assert.equal(joinParts([{ kind: "text", text: "~~~~\nx" }, { kind: "code", text: "y" }, { kind: "text", text: "" }]), "~~~~\nx\n~~~~\n```\ny\n```");
  assert.equal(joinParts([{ kind: "text", text: "````\nx" }, { kind: "code", text: "y" }, { kind: "text", text: "" }]), "````\nx\n````\n```\ny\n```");
  assert.equal(joinParts([{ kind: "text", text: "```\nx\n```" }, { kind: "code", text: "y" }, { kind: "text", text: "" }]), "```\nx\n```\n```\ny\n```", "a closed fence gets no second close");
  assert.equal(joinParts([{ kind: "code", text: "y" }, { kind: "text", text: "```\nstill open" }]), "```\ny\n```\n```\nstill open", "text after the last block stays as typed");
  assert.equal(joinParts([{ kind: "text", text: "```\nopen" }]), "```\nopen");
});

const pieces = (text) => splitFences(text).map(({ kind, text: part, keep, fence }) => (kind === "code" ? [kind, part, fence.open, fence.close] : [kind, part, keep]));

test("splitFences cuts each complete fenced block out of the text, keeps its own fence lines, and joins back to the exact text", () => {
  const cases = {
    "Run:\n```js\nnpm test\n```\nThanks": [["text", "Run:", false], ["code", "npm test", "```js", "```"], ["text", "Thanks", false]],
    "~~~ sh\nls\n~~~": [["text", "", false], ["code", "ls", "~~~ sh", "~~~"], ["text", "", false]],
    "````md\n```js\nx\n```\n````": [["text", "", false], ["code", "```js\nx\n```", "````md", "````"], ["text", "", false]],
    "~~~\na\n```\nb\n```\n~~~": [["text", "", false], ["code", "a\n```\nb\n```", "~~~", "~~~"], ["text", "", false]],
    "  ```py\n  y\n   ````": [["text", "", false], ["code", "  y", "  ```py", "   ````"], ["text", "", false]],
    "a\n\n```\nx\n```\n\n```\ny\n```\n\nb": [["text", "a\n", false], ["code", "x", "```", "```"], ["text", "", true], ["code", "y", "```", "```"], ["text", "\nb", false]],
    "```\nx\n```\n```\ny\n```": [["text", "", false], ["code", "x", "```", "```"], ["text", "", false], ["code", "y", "```", "```"], ["text", "", false]],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(pieces(text), want, text);
    assert.equal(joinParts(splitFences(text)), text, text);
  }
});

test("splitFences keeps a blank line written before or after a block as an empty text part that is still sent", () => {
  assert.deepEqual(pieces("```\nx\n```\n"), [["text", "", false], ["code", "x", "```", "```"], ["text", "", true]]);
  assert.deepEqual(pieces("\n```\nx\n```"), [["text", "", true], ["code", "x", "```", "```"], ["text", "", false]]);
  assert.deepEqual(pieces("```\n\n```"), [["text", "", false], ["code", "", "```", "```"], ["text", "", false]], "a block that holds one empty line is a block");
  for (const text of ["```\nx\n```\n", "\n```\nx\n```", "```\n\n```"]) assert.equal(joinParts(splitFences(text)), text);
  assert.deepEqual(splitFences("a\n```\nx\n```\nb").map((part) => part.from), [0, 6, 12], "each part knows where its text starts in the whole");
});

test("splitFences leaves text without a complete block as one text part", () => {
  for (const text of ["", "plain", "```py\nno end", "```\n```", "``` a`b\nx\n```", "    ```\n    x\n    ```", "```\nx\n~~~", "````\nx\n```"]) {
    assert.deepEqual(splitFences(text), [{ kind: "text", text, keep: false, from: 0 }], text);
  }
  assert.deepEqual(pieces("x\n```\na\n```\n```\nopen"), [["text", "x", false], ["code", "a", "```", "```"], ["text", "```\nopen", false]], "a fence with no end after a block stays text");
});

test("joinParts writes a block in its own fence lines until its code holds a line that would close them, then in a longer fence of the same kind with the language kept", () => {
  assert.equal(joinParts([{ kind: "code", text: "x", fence: { open: " ~~~ sh", close: "~~~~" } }]), " ~~~ sh\nx\n~~~~");
  assert.equal(joinParts([{ kind: "code", text: "a\n```\nb", fence: { open: "```js", close: "```" } }]), "````js\na\n```\nb\n````");
  assert.equal(joinParts([{ kind: "code", text: "a\n~~~~\nb", fence: { open: "  ~~~ sh", close: "~~~" } }]), "  ~~~~~ sh\na\n~~~~\nb\n  ~~~~~");
  assert.equal(joinParts([{ kind: "code", text: "a\n```js\nb", fence: { open: "```", close: "```" } }]), "```\na\n```js\nb\n```", "a fence line with a language does not close the block");
});

test("joinParts sends an empty text part marked to keep as its own line", () => {
  assert.equal(joinParts([{ kind: "code", text: "x" }, { kind: "text", text: "", keep: true }]), "```\nx\n```\n");
  assert.equal(joinParts([{ kind: "text", text: "", keep: true }, { kind: "code", text: "x" }, { kind: "text", text: "" }]), "\n```\nx\n```");
});

test("splitFences leaves a fence that starts on a list item's line as text, ends it at the item's closing fence, and still draws a later block", () => {
  const list = "1. ```\n   code\n   ```\ntext\n\n```\nx\n```";
  assert.deepEqual(pieces(list), [["text", "1. ```\n   code\n   ```\ntext\n", false], ["code", "x", "```", "```"], ["text", "", false]]);
  assert.equal(joinParts(splitFences(list)), list);
  const nested = "- a\n  - ~~~ sh\n    ls\n    ~~~\n~~~\ny\n~~~";
  assert.deepEqual(pieces(nested), [["text", "- a\n  - ~~~ sh\n    ls\n    ~~~", false], ["code", "y", "~~~", "~~~"], ["text", "", false]]);
  assert.equal(joinParts(splitFences(nested)), nested);
  for (const text of ["* ```\nx\n```", "2) ```js\nx\n  ```"]) assert.deepEqual(splitFences(text), [{ kind: "text", text, keep: false, from: 0 }], text);
});

test("a fence on a list item's line stays open only over blank lines and lines indented to the item's content, so Enter there adds a line, and plain text after it sends and lets three backticks open a block", () => {
  assert.equal(openFence("1. ```\n   code"), true);
  assert.equal(openFence("1. ```\n   code\n   ```"), false);
  assert.equal(openFence("- ```\n\n  x"), true, "a blank line stays in the item");
  assert.equal(openFence("- ```\nprose"), false, "a line indented less than the item's content ends the fence");
  assert.equal(openFence("- ```\n```"), true, "the line that ends the item's fence can open a fence of its own");
  assert.equal(openFence("-```"), false, "a dash with no space after it is not a list item");
  assert.deepEqual(afterEnter("- ```", "- ```\n", at(6), false), { act: "keep" });
  const after = "- ```\n  code\nprose";
  assert.deepEqual(afterEnter(after, `${after}\n`, at(after.length + 1), false), { act: "send", text: after });
  assert.deepEqual(opensBlock(`${after}\n\`\`\``, at(after.length + 4)), { before: after, code: "", after: "" });
  assert.deepEqual(opensBlock("- ```\n```", at(9)), { before: "- ```", code: "", after: "" }, "backticks right below the item's line end its fence and open a block");
  const reopened = "- ```\nprose\n```\nx\n```";
  assert.equal(opensBlock(reopened, at(reopened.length)), null, "backticks that close a fence opened after the item open no block");
});

test("splitFences ends a fence on a list item's line at the first non-blank line indented less than the item's content, and reads that line as one that may open a block", () => {
  const text = "- ```\n\n```\nx\n```\nprose\n```\ny\n```";
  assert.deepEqual(pieces(text), [["text", "- ```\n", false], ["code", "x", "```", "```"], ["text", "prose", false], ["code", "y", "```", "```"], ["text", "", false]]);
  assert.equal(joinParts(splitFences(text)), text);
  const nested = "1. a\n   - ```\n     z\n   b\n```\nw\n```";
  assert.deepEqual(pieces(nested), [["text", "1. a\n   - ```\n     z\n   b", false], ["code", "w", "```", "```"], ["text", "", false]]);
  assert.equal(joinParts(splitFences(nested)), nested);
});

test("splitFences reads a list item's fence with CRLF line endings, where a line of only \\r is blank, and joins back to the exact text", () => {
  const cases = {
    "- ```\r\n  x\r\n\r\n  ```\r\n```\r\ny\r\n```": [["text", "- ```\r\n  x\r\n\r\n  ```\r", false], ["code", "y\r", "```\r", "```"], ["text", "", false]],
    "- ```\r\n\r\n```\r\nx\r\n```": [["text", "- ```\r\n\r", false], ["code", "x\r", "```\r", "```"], ["text", "", false]],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(pieces(text), want, JSON.stringify(text));
    assert.equal(joinParts(splitFences(text)), text, JSON.stringify(text));
  }
  assert.equal(openFence("- ```\r\n\r\n  x\r"), true);
});

test("a tab-indented line under a list item's fence counts to the next multiple of four columns, so it stays inside an open fence and Enter there adds a line", () => {
  assert.equal(openFence("- ```\n\tnpm i"), true);
  assert.equal(openFence("1. ```\n  \tx"), true, "two spaces and a tab reach column four, past the item's three");
  assert.equal(openFence("- ```\n\t  ```"), true, "a fence line six columns in sits four columns into the item, so it is code and not a close");
  assert.equal(openFence("- ```\n\tx\nprose"), false, "a line indented less than the item's text still ends the fence");
  assert.deepEqual(afterEnter("- ```\n\tnpm i", "- ```\n\tnpm i\n", at(13), false), { act: "keep" });
  assert.deepEqual(opensBlock("- ```\n\tx\n```", at(12)), { before: "- ```\n\tx", code: "", after: "" }, "backticks back at the margin end the item's fence and open a block");
  assert.equal(opensBlock("- ```\n\tx\n  ```", at(14)), null, "backticks that close the item's fence open no block");
});

test("a tab-indented line under a list item's fence stays inside a closed fence, and a tab-indented closing fence closes it, so the block after it is drawn", () => {
  const inside = "- ```\n\tx\n  ```\n```\ny\n```";
  assert.deepEqual(pieces(inside), [["text", "- ```\n\tx\n  ```", false], ["code", "y", "```", "```"], ["text", "", false]]);
  assert.equal(joinParts(splitFences(inside)), inside);
  assert.equal(openFence("- ```\n  x\n\t```"), false, "a tab reaches past the item's two columns and leaves a closing fence");
  assert.equal(openFence("1. ```\n   x\n\t```"), false, "a tab reaches past the item's three columns and leaves a closing fence");
  assert.equal(openFence("- ```\n  x\n\t```\n\tmore"), false, "the line after the close is plain");
});

test("a fence that starts on a continuation line of a list item and is never closed ends with the item, so Enter in plain text after it sends", () => {
  const text = "- step:\n  ```\n  npm i\nthen restart";
  assert.equal(openFence(text), false);
  assert.deepEqual(afterEnter(text, `${text}\n`, at(text.length + 1), false), { act: "send", text });
  assert.equal(openFence("- step:\n  ```\n  npm i"), true, "inside the item the fence is still open");
  assert.equal(openFence("- step:\n  ```\n\n  npm i"), true, "a blank line stays in the item");
  assert.equal(openFence("- step:\n  ```\n\tnpm i"), true, "a tab-indented line stays in the item");
  assert.deepEqual(afterEnter("- step:\n  ```\n  npm i", "- step:\n  ```\n  npm i\n", at(22), false), { act: "keep" });
  assert.deepEqual(splitFences(text), [{ kind: "text", text, keep: false, from: 0 }]);
  assert.deepEqual(opensBlock(`${text}\n\`\`\``, at(text.length + 4)), { before: text, code: "", after: "" });
  const nested = "1. a\n   - b\n     ```\n     x\n   c";
  assert.equal(openFence(nested), false, "a line back at the outer item's text ends the inner item's fence");
  assert.equal(openFence(`${nested}\n   \`\`\`\n   y\nz`), false, "a fence on the outer item's continuation line ends with that item");
  assert.equal(openFence(`${nested}\n   \`\`\`\n   y`), true);
});

test("a fence that starts on a continuation line of a list item and is closed is still drawn as a block, and each text joins back to the exact input", () => {
  const cases = {
    "- step:\n  ```\n  npm i\n  ```\nthen restart": [["text", "- step:", false], ["code", "  npm i", "  ```", "  ```"], ["text", "then restart", false]],
    "- step:\n  ```sh\n  npm i\nnpm run\n  ```\nthen": [["text", "- step:", false], ["code", "  npm i\nnpm run", "  ```sh", "  ```"], ["text", "then", false]],
    "- a\n  ```\n  x\n  ```\n- b\n  ```\n  y\nthen restart": [["text", "- a", false], ["code", "  x", "  ```", "  ```"], ["text", "- b\n  ```\n  y\nthen restart", false]],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(pieces(text), want, JSON.stringify(text));
    assert.equal(joinParts(splitFences(text)), text, JSON.stringify(text));
  }
  const unclosed = "- a\n  ```\n  x\n  ```\n- b\n  ```\n  y\nthen restart";
  assert.equal(openFence(unclosed), false, "the second item's fence ends with that item");
});

test("a fence on a list item's continuation line is complete only when its closing line belongs to the item, so a later block is drawn and Enter at the end sends", () => {
  const cases = {
    "- step:\n  ```\n  npm i\nthen restart\n```\ny\n```\ndone": [["text", "- step:\n  ```\n  npm i\nthen restart", false], ["code", "y", "```", "```"], ["text", "done", false]],
    "- a\n  ```\n  x\n- b\n  ```\n  y\n  ```": [["text", "- a\n  ```\n  x\n- b", false], ["code", "  y", "  ```", "  ```"], ["text", "", false]],
    "- a\n  ```\n  x\n```\ny\n  ```": [["text", "- a\n  ```\n  x", false], ["code", "y", "```", "  ```"], ["text", "", false]],
    "- step:\n  ```\n  npm i\n\t```\n```\ny\n```": [["text", "- step:", false], ["code", "  npm i", "  ```", "\t```"], ["text", "", false], ["code", "y", "```", "```"], ["text", "", false]],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(pieces(text), want, JSON.stringify(text));
    assert.equal(joinParts(splitFences(text)), text, JSON.stringify(text));
    assert.deepEqual(afterEnter(text, `${text}\n`, at(text.length + 1), false), { act: "send", text }, JSON.stringify(text));
  }
  assert.equal(openFence("- step:\n  ```\n  npm i\nthen restart\n```\ny"), true, "inside the later block Enter adds a line");
  assert.equal(openFence("- a\n  ```\n  x\n- b\n  ```\n  y"), true, "inside item b's block Enter adds a line");
});

test("joinParts leaves a list item's open fence as typed when the block below ends it, and closes it at the item's indent when the block's fence line would stay inside it", () => {
  assert.equal(joinParts([{ kind: "text", text: "- ```" }, { kind: "code", text: "x" }, { kind: "text", text: "" }]), "- ```\n```\nx\n```");
  const indented = joinParts([{ kind: "text", text: "- ```" }, { kind: "code", text: "x", fence: { open: "  ```", close: "  ```" } }, { kind: "text", text: "" }]);
  assert.equal(indented, "- ```\n  ```\n  ```\nx\n  ```");
  assert.deepEqual(pieces(indented), [["text", "- ```\n  ```", false], ["code", "x", "  ```", "  ```"], ["text", "", false]]);
});

test("splitFences draws the blocks of text with CRLF or mixed line endings, keeps each \\r, and joins back to the exact text", () => {
  const cases = {
    "a\r\n```js\r\nx\r\n```\r\nb": [["text", "a\r", false], ["code", "x\r", "```js\r", "```\r"], ["text", "b", false]],
    "a\r\n~~~\nx\r\ny\n~~~\r\n": [["text", "a\r", false], ["code", "x\r\ny", "~~~", "~~~\r"], ["text", "", true]],
    "```\r\n\r\n```\r": [["text", "", false], ["code", "\r", "```\r", "```\r"], ["text", "", false]],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(pieces(text), want, JSON.stringify(text));
    assert.equal(joinParts(splitFences(text)), text, JSON.stringify(text));
  }
  assert.equal(openFence("```\r\nx\r\n```\r"), false, "a closing fence that ends in \\r closes");
  assert.equal(joinParts([{ kind: "code", text: "a\r\n```\r\nb", fence: { open: "```\r", close: "```\r" } }]), "````\na\r\n```\r\nb\n````", "a code line that ends in \\r still counts as a closing fence");
});

test("offsetIn gives where a cursor in one part sits in the joined text, inside a block's fence lines, and never past the end", () => {
  const parts = [{ kind: "text", text: "!a" }, { kind: "code", text: "xy", fence: { open: "```sh", close: "```" } }, { kind: "text", text: "b" }];
  const text = joinParts(parts);
  assert.equal(text, "!a\n```sh\nxy\n```\nb");
  assert.equal(offsetIn(parts, 0, 1), 1);
  assert.equal(text.slice(offsetIn(parts, 1, 1)), "y\n```\nb");
  assert.equal(text.slice(offsetIn(parts, 2, 0)), "b");
  const empty = [{ kind: "text", text: "!a" }, { kind: "code", text: "x" }, { kind: "text", text: "" }];
  assert.equal(offsetIn(empty, 2, 0), joinParts(empty).length, "an empty last line that is not sent puts the cursor at the end");
  const hidden = [{ kind: "text", text: "" }, { kind: "code", text: "x" }, { kind: "text", text: "!" }];
  assert.equal(offsetIn(hidden, 0, 0), 0);
  const skipped = [{ kind: "text", text: "!a" }, { kind: "code", text: "x" }, { kind: "text", text: "" }, { kind: "code", text: "yz" }, { kind: "text", text: "b" }];
  const joined = joinParts(skipped);
  assert.equal(joined, "!a\n```\nx\n```\n```\nyz\n```\nb", "the empty text between the blocks is not sent");
  assert.equal(joined.slice(offsetIn(skipped, 3, 1)), "z\n```\nb", "a cursor in the block after it counts no line for it");
  assert.equal(joined.slice(offsetIn(skipped, 2, 0)), "```\nyz\n```\nb");
});
