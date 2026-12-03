import { test } from "node:test";
import assert from "node:assert/strict";
import { afterEnter, boxKey, draftKey, openFence, sendButton, withoutNewline } from "../mods/agent-chat/composer.js";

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

