import { test } from "node:test";
import assert from "node:assert/strict";
import { linkable, panelKey, sessionFacts } from "../mods/agent-chat/session.js";

const keys = (facts) => facts.map((fact) => fact.key);

test("sessionFacts lists the folder, branch, model, mode and session id with their values, and leaves out a blank or missing one", () => {
  const chat = { folder: "/work/demo", branch: "main", model: "Opus", mode: "Plan", session: "id-1", machine: null };
  const facts = sessionFacts(chat);
  assert.deepEqual(keys(facts), ["folder", "branch", "model", "mode", "session"]);
  assert.deepEqual(facts.map((fact) => fact.value), ["/work/demo", "main", "Opus", "Plan", "id-1"]);
  assert.deepEqual(keys(sessionFacts({ ...chat, branch: null, model: "  ", session: undefined })), ["folder", "mode"]);
  assert.deepEqual(keys(sessionFacts({ ...chat, branch: 7 })), ["folder", "model", "mode", "session"]);
  assert.deepEqual(sessionFacts(null), []);
});

test("only a local session's absolute folder is a link", () => {
  const link = (chat) => sessionFacts(chat).filter((fact) => fact.link).map((fact) => fact.key);
  assert.deepEqual(link({ folder: "/work/demo", branch: "/work/demo", machine: null }), ["folder"]);
  assert.deepEqual(link({ folder: "/work/demo", machine: "vps" }), []);
  assert.deepEqual(link({ folder: "work/demo", machine: null }), []);
  assert.deepEqual(link({ folder: "/work/a\nb", machine: null }), []);
  assert.equal(linkable("/work/demo", undefined), true);
});

test("panelKey closes on Esc or p, opens the link on Enter or Space, and leaves chords and other keys alone", () => {
  const press = (key, modifiers = {}) => panelKey({ key, modifiers });
  assert.deepEqual(["escape", "p", "enter", "space"].map((key) => press(key)), ["close", "close", "open", "open"]);
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { function: true }, { shift: true }]) assert.equal(press("escape", modifiers), null, JSON.stringify(modifiers));
  assert.equal(press("j"), null);
  assert.equal(panelKey(null), null);
});
