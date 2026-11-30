import { test } from "node:test";
import assert from "node:assert/strict";
import { afterEnter, boxKey, draftKey, earlyWhy, openFence, ranWhy, sendArgs, sendButton, sendNowArgs, sentWhy, statusWhy, stopArgs, stoppedWhy, stopWhy, sentTexts, withoutNewline } from "../mods/agent-chat/composer.js";

const at = (n) => ({ start: n, end: n });
const json = (doc, code = 0) => ({ code, stdout: JSON.stringify(doc), stderr: "" });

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

test("earlyWhy refuses a terminal with no Claude and a session that has a question open", () => {
  assert.equal(earlyWhy(true, 0), null);
  assert.match(earlyWhy(false, 0), /no Claude Code session/);
  assert.match(earlyWhy(true, 1), /asking a question, so answer the card first/);
  assert.match(earlyWhy(true, 1, true), /asking for permission, so answer the card first/);
  assert.equal(earlyWhy(true, 0, true), null);
});

test("statusWhy refuses a blocked terminal and any state it cannot read", () => {
  assert.equal(statusWhy(json({ status: { state: "idle" } })), null);
  assert.equal(statusWhy(json({ status: { state: "working" } })), null);
  assert.equal(statusWhy(json({ status: null })), null);
  assert.match(statusWhy(json({ status: { state: "blocked", kind: "question" } })), /waiting on a question/);
  assert.match(statusWhy(json({ status: { state: "blocked", kind: "permission" } })), /permission prompt/);
  assert.match(statusWhy(json({ status: { state: "blocked" } })), /waiting on you/);
  for (const bad of [null, json({ status: { state: "idle" } }, 3), json({ error: { message: "x" } }), { code: 0, stdout: "not json" }, { code: 0, stdout: "null" }]) {
    assert.match(statusWhy(bad), /could not read/, JSON.stringify(bad));
  }
});

test("sentWhy passes only a confirmed send and quotes hc's own refusal", () => {
  assert.equal(sentWhy(json({ started: true, status: "idle", turn: 0 })), null);
  assert.equal(sentWhy(json({ error: { kind: "blocked", message: "t1 is blocked (question)" } }, 9)), "hc refused it: t1 is blocked (question)");
  for (const bad of [null, json({ started: false }), json({ started: true }, 1), { code: 0, stdout: "" }]) {
    assert.match(sentWhy(bad), /did not confirm/, JSON.stringify(bad));
  }
});

test("ranWhy passes a command send that started no turn, and still refuses an error or an unreadable answer", () => {
  assert.equal(ranWhy(json({ started: false, status: "done", turn: 1 })), null);
  assert.equal(ranWhy(json({ started: true, status: "idle", turn: 0 })), null);
  assert.equal(ranWhy(json({ error: { kind: "gone", message: "t1 has ended" } }, 9)), "hc refused it: t1 has ended");
  for (const bad of [null, json({ started: false }, 1), { code: 0, stdout: "" }, { code: 0, stdout: "null" }]) {
    assert.match(ranWhy(bad), /did not confirm the send/, JSON.stringify(bad));
  }
});

test("stopWhy allows only a working terminal, and refuses a blocked, idle or unreadable one", () => {
  assert.equal(stopWhy(json({ status: { state: "working" } })), null);
  assert.match(stopWhy(json({ status: { state: "blocked", kind: "question" } })), /waiting on a question/);
  assert.match(stopWhy(json({ status: { state: "blocked", kind: "permission" } })), /permission prompt/);
  assert.match(stopWhy(json({ status: { state: "blocked" } })), /waiting on you/);
  for (const state of ["idle", "done", undefined]) assert.match(stopWhy(json({ status: { state } })), /not working, so there is no turn to stop/, String(state));
  assert.match(stopWhy(json({ status: null })), /not working/);
  for (const bad of [null, json({ status: { state: "working" } }, 3), json({ error: { message: "x" } }), { code: 0, stdout: "not json" }]) {
    assert.match(stopWhy(bad), /could not read/, JSON.stringify(bad));
  }
});

test("stopArgs presses Esc, the key Claude Code interrupts a turn on", () => {
  assert.deepEqual(stopArgs("t1"), ["keys", "--json", "t1", "esc"]);
});

test("stoppedWhy passes a confirmed Esc, quotes hc's own refusal, and names the Esc, not a send, when hc does not confirm it", () => {
  assert.equal(stoppedWhy(json({ status: "working", turn: 1 })), null);
  assert.equal(stoppedWhy(json({ error: { kind: "gone", message: "t1 has ended" } }, 9)), "hc refused it: t1 has ended");
  for (const bad of [null, json({ started: false }), json({ status: "working" }, 1), { code: 0, stdout: "" }]) {
    assert.equal(stoppedWhy(bad), "hc did not confirm the Esc, so check the terminal", JSON.stringify(bad));
  }
});

test("sendButton sends text, queues it while Claude works, offers Stop for an empty box while Claude works, and does nothing mid-send or mid-stop", () => {
  assert.deepEqual(sendButton({ text: "Hi" }), { label: "Send", act: "send" });
  assert.deepEqual(sendButton({ text: "Hi", working: true }), { label: "Queue", act: "send" });
  assert.deepEqual(sendButton({ text: " \n ", working: true }), { label: "Stop", act: "stop" });
  assert.deepEqual(sendButton({ text: "", working: false }), { label: "Send", act: null });
  assert.deepEqual(sendButton({ text: "Hi", working: true, sending: true }), { label: "Sending…", act: null });
  assert.deepEqual(sendButton({ text: "", working: true, stopping: true }), { label: "Stopping…", act: null });
  assert.deepEqual(sendButton(), { label: "Send", act: null });
});

test("sendArgs ends hc's options before the text, so a leading dash is sent as typed", () => {
  assert.deepEqual(sendArgs("t1", "-v please"), ["send", "--json", "t1", "--", "-v please"]);
});

test("sendNowArgs presses ctrl+enter, the key Claude Code names for sending a queued message now, and sentWhy accepts what hc keys reports", () => {
  assert.deepEqual(sendNowArgs("t1"), ["keys", "--json", "t1", "ctrl+enter"]);
  assert.equal(sentWhy(json({ status: "working", turn: 1 })), null);
});

test("the draft is kept per terminal", () => {
  assert.equal(draftKey("t1"), "agent-chat.draft.t1");
});

test("boxKey reads Cmd+O as pick, Cmd+Shift+Backspace as clear and Option+Tab as files, and passes every other chord on", () => {
  assert.equal(boxKey({ keystroke: "cmd-o" }), "pick");
  assert.equal(boxKey({ keystroke: "cmd-shift-backspace" }), "clear");
  assert.equal(boxKey({ keystroke: "alt-tab" }), "files");
  for (const keystroke of ["o", "shift-tab", "tab", "cmd-shift-o", "cmd-backspace", "shift-backspace", "enter", "escape"]) assert.equal(boxKey({ keystroke }), null, keystroke);
  assert.equal(boxKey({ key: "o", modifiers: { platform: true } }), null, "a key event without its keystroke spelling matches nothing");
  assert.equal(boxKey(undefined), null);
});

test("the sent-text log knows each text the box sent, whatever its line endings or edge space, and keeps only the newest ones", () => {
  const log = sentTexts(null, 2);
  log.add("first\r\nline\n");
  log.add("  ");
  assert.deepEqual([log.has("first\nline"), log.has(" first\r\nline "), log.has("first"), log.has(""), log.has(undefined)], [true, true, false, false, false]);
  log.add("second");
  log.add("third");
  assert.deepEqual([log.has("first\nline"), log.has("second"), log.has("third")], [false, true, true]);
});

const storeOf = (saved = new Map()) => ({ saved, getItem: (k) => (saved.has(k) ? saved.get(k) : null), setItem: (k, v) => saved.set(k, String(v)) });

test("the sent-text log is kept per terminal in storage, so a new log for the same terminal after a reload still knows the texts", () => {
  const store = storeOf();
  sentTexts("t1", 2, store).add("Run this:\n  npm test");
  const later = sentTexts("t1", 2, store);
  assert.deepEqual([later.has("Run this:\n  npm test"), sentTexts("t2", 2, store).has("Run this:\n  npm test")], [true, false]);
  later.add("b");
  later.add("c");
  assert.deepEqual(JSON.parse(store.saved.get("agent-chat.sent.t1")), ["b", "c"]);
  const other = sentTexts("t1", 2, store);
  later.add("d");
  assert.equal(other.has("d"), true);
});

test("the sent-text log keeps the attached paths with each text, and gives the newest send's paths for a text", () => {
  const store = storeOf();
  const log = sentTexts("t1", 5, store);
  log.add("Look \"/Users/me/Shot 1.png\"", ["/Users/me/Shot 1.png", 7]);
  log.add("plain", []);
  assert.deepEqual(JSON.parse(store.saved.get("agent-chat.sent.t1")), [{ text: "Look \"/Users/me/Shot 1.png\"", files: ["/Users/me/Shot 1.png"] }, "plain"]);
  const later = sentTexts("t1", 5, store);
  assert.deepEqual([later.has("Look \"/Users/me/Shot 1.png\""), later.files("Look \"/Users/me/Shot 1.png\""), later.files("plain"), later.files("never sent")], [true, ["/Users/me/Shot 1.png"], [], []]);
  later.add("plain", ["/Users/me/a.pdf"]);
  assert.deepEqual(later.files("plain"), ["/Users/me/a.pdf"]);
  const junk = storeOf(new Map([["agent-chat.sent.t2", JSON.stringify([{ text: "x", files: [1] }, { text: 2, files: [] }, { text: "y" }, { text: "z", files: ["/a"] }])]]));
  const read = sentTexts("t2", 5, junk);
  assert.deepEqual([read.has("x"), read.has("y"), read.has("z"), read.files("z")], [false, false, true, ["/a"]]);
});

test("a sent-text log whose storage holds junk or throws still works for this panel's own sends", () => {
  const junk = storeOf(new Map([["agent-chat.sent.t1", "{not json"], ["agent-chat.sent.t2", JSON.stringify({ a: 1 })], ["agent-chat.sent.t3", JSON.stringify(["ok", 5, null])]]));
  const one = sentTexts("t1", 5, junk);
  assert.equal(one.has("x"), false);
  one.add("x");
  assert.equal(one.has("x"), true);
  assert.equal(sentTexts("t2", 5, junk).has("[object Object]"), false);
  assert.deepEqual([sentTexts("t3", 5, junk).has("ok"), sentTexts("t3", 5, junk).has("5")], [true, false]);
  const broken = { getItem: () => { throw new Error("no disk"); }, setItem: () => { throw new Error("no disk"); } };
  const log = sentTexts("t1", 5, broken);
  log.add("kept in memory");
  assert.equal(log.has("kept in memory"), true);
});
