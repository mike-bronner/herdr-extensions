import { test } from "node:test";
import assert from "node:assert/strict";
import { attach, chipKey, chipStep, detach, fileName, filesKey, saveFiles, savedFiles, withPaths } from "../mods/agent-chat/attach.js";

const memory = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};

test("attach adds absolute paths after the ones held, once each, and gives null when the drop held none", () => {
  assert.deepEqual(attach([], ["/a.png", "/b c.txt"]), ["/a.png", "/b c.txt"]);
  assert.deepEqual(attach(["/a.png"], ["/b", "/a.png"]), ["/a.png", "/b"], "a path held already is not added twice");
  assert.deepEqual(attach(undefined, ["/x"]), ["/x"]);
  assert.deepEqual(attach(["/a"], ["rel/path", 7, null, "/ok", "/bad\u0007bell", "/bad\nline"]), ["/a", "/ok"]);
  assert.equal(attach(["/a"], ["rel"]), null);
  assert.equal(attach(["/a"], []), null);
  assert.equal(attach(["/a"], undefined), null);
});

test("detach takes out only the attachment at the place given", () => {
  assert.deepEqual(detach(["/a", "/b", "/c"], 1), ["/a", "/c"]);
  assert.deepEqual(detach(["/a"], 0), []);
  assert.deepEqual(detach(["/a", "/b"], 5), ["/a", "/b"]);
  assert.deepEqual(detach(undefined, 0), []);
});

test("withPaths adds the attached paths after the text, quoted when they hold a space or a quote, and leaves text with no attachments as it is", () => {
  assert.equal(withPaths("Look at these", ["/a.png", "/My Notes/b.md"]), "Look at these /a.png \"/My Notes/b.md\"");
  assert.equal(withPaths("Look\n", ["/say \"hi\".txt"]), "Look \"/say \\\"hi\\\".txt\"");
  assert.equal(withPaths("x", ["/a b\\c.txt"]), "x \"/a b\\\\c.txt\"", "a backslash inside the quotes is doubled");
  assert.equal(withPaths("x", ["/a\\b.txt"]), "x /a\\b.txt", "a path with no space or quote stays unquoted, backslash and all");
  assert.equal(withPaths("", ["/a.png"]), "/a.png", "attachments alone make the whole text");
  assert.equal(withPaths("  ", ["/a.png"]), "/a.png");
  assert.equal(withPaths("keep  this  ", []), "keep  this  ");
  assert.equal(withPaths("keep", undefined), "keep");
  assert.equal(withPaths("Run:\n```\nx\n```\n", ["/a.png", "/b c.md"]), "Run:\n```\nx\n```\n/a.png \"/b c.md\"", "after a closing fence the paths start on a new line");
  assert.equal(withPaths("~~~\nx\n~~~", ["/a.png"]), "~~~\nx\n~~~\n/a.png");
  assert.equal(withPaths("````", ["/a.png"]), "````\n/a.png");
  assert.equal(withPaths("say ``` here", ["/a.png"]), "say ``` here /a.png", "backticks inside a line are no fence line");
  assert.equal(withPaths("```\nx\n```\nafter", ["/a.png"]), "```\nx\n```\nafter /a.png", "text after the block keeps the paths on its line");
  assert.equal(withPaths("    ```", ["/a.png"]), "    ``` /a.png", "an indented line is no fence line");
  assert.equal(withPaths(undefined, undefined), "");
  assert.equal(withPaths("x", ["rel", "/ok"]), "x /ok", "a path that is not absolute never reaches the text");
});

test("fileName is the last part of the path", () => {
  assert.equal(fileName("/Users/me/My Notes/b.md"), "b.md");
  assert.equal(fileName("/a"), "a");
  assert.equal(fileName("/dir/"), "/dir/");
});

test("the box's attachments are kept per session, and a stored list that is broken or holds a bad path gives only the usable paths", () => {
  const store = memory();
  assert.equal(filesKey("0d6f4b8a-7c11-4c3a-9e21-5f0c2b9d4e10"), "agent-chat.files.0d6f4b8a-7c11-4c3a-9e21-5f0c2b9d4e10");
  saveFiles("k", ["/a", "/b"], store);
  assert.deepEqual(savedFiles("k", store), ["/a", "/b"]);
  saveFiles("k", [], store);
  assert.equal(store.map.has("k"), false, "an empty list removes the stored copy");
  store.setItem("k", "not json");
  assert.deepEqual(savedFiles("k", store), []);
  store.setItem("k", JSON.stringify({ path: "/a" }));
  assert.deepEqual(savedFiles("k", store), []);
  store.setItem("k", JSON.stringify(["/a", "rel", 3, "/a"]));
  assert.deepEqual(savedFiles("k", store), ["/a"]);
  assert.deepEqual(savedFiles("k", null), []);
  const broken = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
  assert.deepEqual(savedFiles("k", broken), []);
  assert.doesNotThrow(() => saveFiles("k", ["/a"], broken));
});

test("chipKey moves with the arrows or h and l, removes with Backspace or Delete, and goes back with Esc or Shift+Tab", () => {
  const key = (k, modifiers = {}) => chipKey({ key: k, modifiers });
  assert.deepEqual(["left", "h", "right", "l", "backspace", "delete", "escape"].map((k) => key(k)), ["prev", "prev", "next", "next", "remove", "remove", "back"]);
  assert.equal(key("tab", { shift: true }), "back");
  assert.equal(key("tab"), null);
  assert.equal(key("backspace", { platform: true }), null);
  assert.equal(key("left", { shift: true }), null);
  assert.equal(key("j"), null);
  assert.equal(chipKey(undefined), null);
});

test("chipStep keeps the pick inside the row, and a removal picks the next one or goes back when none is left", () => {
  assert.deepEqual(chipStep(3, 0, "prev"), { at: 0 });
  assert.deepEqual(chipStep(3, 1, "next"), { at: 2 });
  assert.deepEqual(chipStep(3, 2, "next"), { at: 2 });
  assert.deepEqual(chipStep(3, undefined, "prev"), { at: 1 }, "with no pick, the last one is where it starts");
  assert.deepEqual(chipStep(3, 9, "remove"), { remove: 2, at: 1, back: false });
  assert.deepEqual(chipStep(3, 0, "remove"), { remove: 0, at: 0, back: false });
  assert.deepEqual(chipStep(1, 0, "remove"), { remove: 0, at: -1, back: true });
  assert.deepEqual(chipStep(2, 1, "back"), { at: 1, back: true });
});
