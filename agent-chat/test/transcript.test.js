import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createReader, oneLine } from "../mods/agent-chat/transcript.js";
import { MAIN, AGENTS, QUESTIONS, jsonl, user, assistant, result } from "./fixtures/session.js";

const SOURCE = readFileSync(new URL("../mods/agent-chat/transcript.js", import.meta.url), "utf8");

function read(make = createReader) {
  const reader = make();
  reader.push(jsonl(MAIN), "session.jsonl");
  for (const [id, entries] of Object.entries(AGENTS)) reader.push(jsonl(entries), `agent-${id}.jsonl`);
  return reader.turns();
}

const items = (turns) => turns.flatMap((turn) => turn.items);
const byId = (turns, id) => items(turns).find((item) => item.id === id);
const shown = (turns) => items(turns).filter((item) => item.display === "expanded").map((item) => [item.kind, item.detail]);

test("user prompts and replies come out expanded, in order, grouped into turns", () => {
  const turns = read();
  assert.deepEqual(turns.map((turn) => [turn.id, turn.prompt?.detail ?? null]), [
    ["u1:0", "Plan the release notes."],
    ["u2:0", "/review 42"],
    ["u3:0", "! git status"],
    ["u4:text", "Does this screenshot match?\n[image]"],
    ["u5:0", "Why does <command-name>/x</command-name> appear in the docs?"],
  ]);
  assert.deepEqual(shown(turns).filter(([kind]) => kind === "prompt" || kind === "reply" || kind === "error"), [
    ["prompt", "Plan the release notes."],
    ["reply", "Here are the release notes.\n\n- Fixes\n- Features"],
    ["reply", "Summary added."],
    ["prompt", "/review 42"],
    ["prompt", "! git status"],
    ["error", "API Error: overloaded"],
    ["prompt", "Does this screenshot match?\n[image]"],
    ["reply", "Pick one tone."],
    ["prompt", "Why does <command-name>/x</command-name> appear in the docs?"],
  ]);
  assert.equal(turns[0].items[0], turns[0].prompt);
  assert.ok(turns.every((turn) => turn.items[0].kind === "prompt"));
});

test("only prompts, replies, errors and questions are expanded", () => {
  const kinds = new Set(items(read()).filter((item) => item.display === "expanded").map((item) => item.kind));
  assert.deepEqual([...kinds].sort(), ["error", "prompt", "question", "reply"]);
});

test("entries that are not conversation never show", () => {
  const all = items(read());
  assert.ok(!all.some((item) => item.detail.includes("This blob must never show.")));
  assert.equal(all.filter((item) => item.detail === "I will read the changelog.").length, 1);
  for (const id of ["x-style:0", "s-dur:0", "s-compact:0"]) assert.equal(all.find((item) => item.id === id), undefined, id);
});

test("text Claude writes before a working step is folded narration", () => {
  const turns = read();
  const narration = byId(turns, "a-text-1:0");
  assert.deepEqual([narration.kind, narration.display, narration.summary, narration.detail], ["narration", "folded", "I will read the changelog.", "I will read the changelog."]);
  assert.deepEqual([byId(turns, "a-text-4:0").kind, byId(turns, "a-text-4:0").display], ["reply", "expanded"]);
  assert.deepEqual([byId(turns, "a-text-2:0").kind, byId(turns, "a-text-3:0").kind], ["reply", "reply"]);
});

test("text stays a reply until a working step follows it", () => {
  const reader = createReader();
  reader.push(jsonl(MAIN.slice(0, 8)));
  assert.deepEqual([byId(reader.turns(), "a-text-1:0").kind, byId(reader.turns(), "a-text-1:0").display], ["reply", "expanded"]);
  reader.push(jsonl(MAIN.slice(8, 9)));
  assert.deepEqual([byId(reader.turns(), "a-text-1:0").kind, byId(reader.turns(), "a-text-1:0").display], ["narration", "folded"]);
});

test("thinking is folded with a one-line summary and the full text", () => {
  const turns = read();
  assert.deepEqual([byId(turns, "a-think-2:0").kind, byId(turns, "a-think-2:0").display, byId(turns, "a-think-2:0").summary, byId(turns, "a-think-2:0").detail], ["thinking", "folded", "Thinking: Check the changelog first.", "Check the changelog first.\nThen draft."]);
});

test("thinking with no text makes no row", () => {
  assert.equal(byId(read(), "a-think-1:0"), undefined);
  const reader = createReader();
  reader.push(jsonl([
    user("u1", "Go"),
    assistant("a1", [{ type: "thinking", thinking: " \n\t", signature: "s" }, { type: "redacted_thinking", data: "opaque" }, { type: "thinking", signature: "s" }, { type: "text", text: "Done." }]),
  ]));
  assert.deepEqual(items(reader.turns()).map((item) => [item.id, item.kind]), [["u1:0", "prompt"], ["a1:3", "reply"]]);
});

test("a tool call is folded with its input, result, status and hooks", () => {
  const turns = read();
  const bash = byId(turns, "t-bash");
  assert.deepEqual({ kind: bash.kind, display: bash.display, name: bash.name, summary: bash.summary, status: bash.status, result: bash.result }, {
    kind: "tool", display: "folded", name: "Bash", summary: "Bash: Read the changelog", status: "done", result: "## 1.0.0\n- First release",
  });
  assert.deepEqual(bash.input, { command: "cat CHANGELOG.md", description: "Read the changelog" });
  assert.ok(bash.detail.includes("cat CHANGELOG.md") && bash.detail.includes("- First release"));
  assert.deepEqual(bash.hooks, [{ event: "PostToolUse", name: "PostToolUse:Bash", type: "hook_success", output: "hook ok", exitCode: 0 }]);
  const missing = byId(turns, "t-read");
  assert.deepEqual([missing.summary, missing.status, missing.result], ["Read: /work/demo/MISSING.md", "error", "File does not exist."]);
});

test("a tool call with no result yet stays running", () => {
  const reader = createReader();
  reader.push(jsonl(MAIN.slice(0, 9)));
  const bash = byId(reader.turns(), "t-bash");
  assert.deepEqual([bash.status, bash.result], ["running", null]);
});

test("an Agent call is folded with its prompt, result and the sub-agent's own transcript", () => {
  const turns = read();
  const agent = byId(turns, "ag-1");
  assert.deepEqual({ kind: agent.kind, display: agent.display, summary: agent.summary, agentType: agent.agentType, agentId: agent.agentId, status: agent.status, result: agent.result }, {
    kind: "agent", display: "folded", summary: "Agent (writer): Draft the notes", agentType: "writer", agentId: "a1", status: "done", result: "Draft ready: three bullets.",
  });
  assert.equal(agent.prompt, "Draft notes from the changelog.");
  assert.deepEqual(agent.transcript.map((item) => [item.kind, item.display, item.summary]), [
    ["prompt", "folded", "Draft notes from the changelog."],
    ["thinking", "folded", "Thinking: Three bullets will do."],
    ["tool", "folded", "Grep: release"],
    ["agent", "folded", "Agent (speller): Spell check"],
    ["reply", "folded", "Draft ready: three bullets."],
  ]);
  assert.equal(agent.transcript[2].result, "CHANGELOG.md:1:release");
  assert.deepEqual(agent.transcript[3].transcript.map((item) => [item.kind, item.detail]), [["prompt", "Spell check the draft."], ["reply", "No typos."]]);
});

test("sub-agent entries never land in the main turns", () => {
  const all = items(read());
  assert.ok(!all.some((item) => item.id.startsWith("s1-") || item.id.startsWith("s3-") || item.id.startsWith("st-")));
});

test("a sub-agent transcript read before its Agent call still links", () => {
  const reader = createReader();
  for (const [id, entries] of Object.entries(AGENTS)) reader.push(jsonl(entries), id);
  reader.push(jsonl(MAIN));
  assert.equal(byId(reader.turns(), "ag-1").transcript.length, 5);
});

test("a background agent runs until its task notification carries the result", () => {
  const launched = createReader();
  launched.push(jsonl(MAIN.slice(0, 19)));
  assert.deepEqual([byId(launched.turns(), "ag-2").status, byId(launched.turns(), "ag-2").result], ["running", "Async agent launched successfully."]);
  const turns = read();
  const agent = byId(turns, "ag-2");
  assert.deepEqual([agent.status, agent.result, agent.agentId], ["done", "All 12 links resolve.", "a2"]);
  assert.ok(agent.detail.includes("All 12 links resolve."));
  assert.deepEqual(items(turns).filter((item) => item.kind === "notification").map((item) => item.id), ["u-note-2:0", "u-note-7:0"]);
});

test("a handback message from a background agent carries its report", () => {
  const turns = read();
  const agent = byId(turns, "ag-3");
  assert.deepEqual([agent.status, agent.result, agent.agentId], ["done", "Shots match. Both are 800 by 600.", "a4"]);
  const row = byId(turns, "u-handback:0");
  assert.deepEqual([row.kind, row.direction, row.peer, row.text], ["message", "in", "viewer", "Shots match."]);
  assert.equal(byId(turns, "u-peer-late:0").kind, "message");
});

test("a task notification with no matching agent is its own folded row", () => {
  const note = byId(read(), "u-note-2:0");
  assert.deepEqual([note.kind, note.display, note.summary, note.status], ["notification", "folded", "Background command \"Build docs\" completed (exit code 0)", "completed"]);
});

test("a failed task notification marks the agent as an error", () => {
  const reader = createReader();
  const failed = { ...MAIN[23], uuid: "u-note-x", message: { role: "user", content: MAIN[23].message.content.replace("completed</status>", "failed</status>") } };
  reader.push(jsonl([...MAIN.slice(0, 19), failed]));
  assert.equal(byId(reader.turns(), "ag-2").status, "error");
});

test("messages between agents are folded in both directions", () => {
  const turns = read();
  const out = byId(turns, "m-1");
  assert.deepEqual({ kind: out.kind, display: out.display, direction: out.direction, peer: out.peer, text: out.text, summary: out.summary, status: out.status, result: out.result }, {
    kind: "message", display: "folded", direction: "out", peer: "a2", text: "Please also check image links.", summary: "Message to a2: Also check images", status: "done", result: "Message sent to a2.",
  });
  const inbound = byId(turns, "u-peer:0");
  assert.deepEqual({ kind: inbound.kind, display: inbound.display, direction: inbound.direction, peer: inbound.peer, text: inbound.text, summary: inbound.summary }, {
    kind: "message", display: "folded", direction: "in", peer: "checker", text: "Links look fine so far.", summary: "Message from checker: Links look fine so far.",
  });
  const bare = byId(turns, "u-peer-bare:0");
  assert.deepEqual([bare.kind, bare.peer, bare.text], ["message", "docs-session", "Docs are frozen."]);
});

test("hooks, notes, command output and compaction are folded", () => {
  const turns = read();
  const rows = (id) => { const item = byId(turns, id); return [item.kind, item.display, item.summary]; };
  assert.deepEqual(rows("h-prompt:0"), ["hook", "folded", "Hook UserPromptSubmit"]);
  assert.equal(byId(turns, "h-prompt:0").detail, "Prompt context added.");
  assert.deepEqual(rows("s-stop-1:0"), ["hook", "folded", "Stop hook error: Stop hook said: add a summary line."]);
  assert.equal(byId(turns, "s-stop-2:0"), undefined);
  assert.deepEqual(rows("u-meta:0"), ["note", "folded", "Stop hook feedback:"]);
  assert.equal(byId(turns, "u-meta:0").detail, "Stop hook feedback:\nAdd a summary line.");
  assert.deepEqual(rows("u-out:0"), ["note", "folded", "Command output: Review queued"]);
  assert.deepEqual(rows("u-bash-out:0"), ["note", "folded", "Command output: nothing to commit"]);
  assert.deepEqual(rows("r-edit:1"), ["note", "folded", "[Request interrupted by user for tool use]"]);
  assert.deepEqual(rows("u-compact:0"), ["compaction", "folded", "Conversation compacted"]);
  assert.ok(byId(turns, "u-compact:0").detail.includes("notes drafted"));
  assert.deepEqual(rows("s-info:0"), ["note", "folded", "Session resumed."]);
  assert.equal(byId(turns, "t-edit").status, "error");
});

test("an answered AskUserQuestion is a question item with its options and answers", () => {
  const question = byId(read(), "q-1");
  assert.deepEqual({ kind: question.kind, display: question.display, summary: question.summary, status: question.status }, {
    kind: "question", display: "expanded", summary: "Which tone should the notes use?", status: "answered",
  });
  assert.deepEqual(question.questions, QUESTIONS);
  assert.deepEqual(question.answers, { "Which tone should the notes use?": "Plain", "Which sections go in?": "Fixes, Features" });
  assert.deepEqual(question.annotations, {});
  assert.ok(question.detail.includes("Tone: Which tone should the notes use?\n- Plain: Short factual bullets\n- Friendly: Warmer wording\nAnswer: Plain"));
  assert.ok(question.detail.includes("Answer: Fixes, Features"));
});

test("a declined question and an open question keep their state", () => {
  const turns = read();
  const declined = byId(turns, "q-2");
  assert.deepEqual([declined.kind, declined.status, declined.answers, declined.result], ["question", "declined", null, "The user doesn't want to proceed with this tool use."]);
  assert.ok(declined.detail.endsWith("The user doesn't want to proceed with this tool use."));
  const open = byId(turns, "q-3");
  assert.deepEqual([open.kind, open.status, open.answers, open.questions[0].multiSelect], ["question", "open", null, true]);
});

test("feeding the file in pieces gives the same result as feeding it whole", () => {
  const whole = read();
  const text = jsonl(MAIN);
  for (const size of [1, 7, 64, 333, 4096]) {
    const reader = createReader();
    for (let at = 0; at < text.length; at += size) reader.push(text.slice(at, at + size), "session.jsonl");
    for (const [id, entries] of Object.entries(AGENTS)) {
      const part = jsonl(entries);
      for (let at = 0; at < part.length; at += size) reader.push(part.slice(at, at + size), `agent-${id}.jsonl`);
    }
    assert.deepEqual(reader.turns(), whole, `pieces of ${size}`);
  }
});

test("a piece that ends mid-line holds the line until the rest arrives", () => {
  const reader = createReader();
  const line = JSON.stringify(MAIN[3]);
  reader.push(`${line.slice(0, 20)}`);
  assert.deepEqual(reader.turns(), []);
  reader.push(`${line.slice(20)}`);
  assert.deepEqual(reader.turns(), []);
  reader.push("\n");
  assert.equal(reader.turns()[0].prompt.detail, "Plan the release notes.");
});

test("streams buffer their partial lines apart", () => {
  const reader = createReader();
  const main = JSON.stringify(MAIN[3]);
  const side = JSON.stringify(AGENTS.a3[0]);
  reader.push(main.slice(0, 30), "main");
  reader.push(side.slice(0, 30), "side");
  reader.push(`${main.slice(30)}\n`, "main");
  reader.push(`${side.slice(30)}\n`, "side");
  assert.equal(reader.turns()[0].prompt.detail, "Plan the release notes.");
});

test("windows line endings parse", () => {
  const reader = createReader();
  reader.push(jsonl(MAIN.slice(3, 8)).replaceAll("\n", "\r\n"));
  assert.deepEqual(reader.turns()[0].items.map((item) => item.id), ["u1:0", "h-prompt:0", "a-think-2:0", "a-text-1:0"]);
});

test("malformed and unknown entries are skipped and never throw", () => {
  const reader = createReader();
  const junk = [
    "not json", "{\"type\":\"user\"", "null", "42", "[1,2]", "\"text\"", "{}",
    JSON.stringify({ type: "user" }),
    JSON.stringify({ type: "user", message: null }),
    JSON.stringify({ type: "user", message: { content: 7 } }),
    JSON.stringify({ type: "user", message: { content: [null, 3, { type: "tool_result", tool_use_id: "nobody" }, { type: "mystery" }] } }),
    JSON.stringify({ type: "assistant", message: { content: [null, { type: "tool_use" }, { type: "tool_use", id: "bad", name: "AskUserQuestion", input: { questions: "x" } }, { type: "tool_use", id: "bad2", name: "Agent", input: null }, { type: "text", text: 5 }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bad", content: { odd: true } }] }, toolUseResult: { answers: "nope" } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bad2", content: null }] }, toolUseResult: { agentId: 9 } }),
    JSON.stringify({ type: "system", subtype: "stop_hook_summary", hookErrors: "x" }),
    JSON.stringify({ type: "system", subtype: "informational", content: { a: 1 } }),
    JSON.stringify({ type: "attachment", attachment: { type: "hook_success", content: 5, stdout: null } }),
    JSON.stringify({ type: "attachment", attachment: "hook_success" }),
    JSON.stringify({ type: "future-kind", message: { content: "hi" } }),
    JSON.stringify({ type: "user", origin: "weird", message: { content: "<task-notification><tool-use-id>" } }),
  ].join("\n") + "\n";
  assert.doesNotThrow(() => reader.push(junk));
  assert.doesNotThrow(() => reader.push(null));
  assert.doesNotThrow(() => reader.push(undefined, {}));
  const turns = reader.turns();
  const all = items(turns);
  assert.deepEqual(all.find((item) => item.id === "bad").questions, []);
  assert.equal(all.find((item) => item.id === "bad").status, "answered");
  assert.deepEqual([all.find((item) => item.id === "bad2").agentId, all.find((item) => item.id === "bad2").status], [null, "done"]);
  assert.doesNotThrow(() => JSON.stringify(turns));
  reader.push(jsonl(MAIN.slice(3, 4)));
  assert.equal(reader.turns().at(-1).prompt.detail, "Plan the release notes.");
});

test("an agent whose transcript names itself does not loop", () => {
  const reader = createReader();
  reader.push(jsonl([
    { type: "assistant", uuid: "loop-a", agentId: "z1", isSidechain: true, message: { content: [{ type: "tool_use", id: "loop-call", name: "Agent", input: { description: "Self" } }] } },
    { type: "user", uuid: "loop-r", agentId: "z1", isSidechain: true, message: { content: [{ type: "tool_result", tool_use_id: "loop-call", content: "done" }] }, toolUseResult: { agentId: "z1" } },
    { type: "assistant", uuid: "top-a", message: { content: [{ type: "tool_use", id: "top-call", name: "Agent", input: { description: "Top" } }] } },
    { type: "user", uuid: "top-r", message: { content: [{ type: "tool_result", tool_use_id: "top-call", content: "done" }] }, toolUseResult: { agentId: "z1" } },
  ]));
  assert.doesNotThrow(() => JSON.stringify(reader.turns()));
  assert.equal(byId(reader.turns(), "top-call").transcript[0].transcript.length, 0);
});

test("oneLine keeps the first non-empty line and caps its length", () => {
  assert.equal(oneLine("\n\n  first   line  \nsecond"), "first line");
  assert.equal(oneLine("x".repeat(200)).length, 120);
  assert.ok(oneLine("x".repeat(200)).endsWith("…"));
  assert.equal(oneLine(null), "");
});

test("the reader imports nothing and runs without Node globals", () => {
  assert.ok(!/^\s*import\b/m.test(SOURCE));
  assert.ok(!/\bimport\s*\(/.test(SOURCE));
  assert.ok(!/\brequire\s*\(/.test(SOURCE));
  const sandbox = {};
  runInNewContext(`${SOURCE.replace(/^export /gm, "")}\nglobalThis.createReader = createReader;`, sandbox);
  for (const name of ["process", "require", "Buffer", "setTimeout", "setInterval", "window", "document"]) assert.equal(runInNewContext(`typeof ${name}`, sandbox), "undefined", name);
  assert.deepEqual(JSON.parse(JSON.stringify(read(sandbox.createReader))), JSON.parse(JSON.stringify(read())));
});

test("a question whose text names an object property gets no invented answer", () => {
  const reader = createReader();
  reader.push(jsonl([
    { type: "assistant", uuid: "p-a", message: { content: [{ type: "tool_use", id: "q-proto", name: "AskUserQuestion", input: { questions: [{ question: "toString", options: [{ label: "A" }] }] } }] } },
    { type: "user", uuid: "p-r", message: { content: [{ type: "tool_result", tool_use_id: "q-proto", content: "answered" }] }, toolUseResult: { answers: {} } },
  ]));
  const question = byId(reader.turns(), "q-proto");
  assert.deepEqual([question.status, question.answers, question.detail], ["answered", {}, "toString\n- A"]);
});

const bash = (uuid) => assistant(uuid, [{ type: "tool_use", id: `t-${uuid}`, name: "Bash", input: { command: "ls" } }]);
const stop = (wake, before = []) => {
  const reader = createReader();
  reader.push(jsonl([user("w-u", "Do the task.", { origin: { kind: "human" } }), ...before, assistant("w-reply", [{ type: "text", text: "All done." }]), wake, bash("w-bash")]));
  const reply = byId(reader.turns(), "w-reply:0");
  return [reply.kind, reply.display];
};

test("a reply that ended a stop stays a reply when Claude is woken without a prompt", () => {
  const launch = [
    assistant("w-agent", [{ type: "tool_use", id: "w-ag", name: "Agent", input: { description: "Help", run_in_background: true } }]),
    result("w-agent-r", "w-ag", "Async agent launched successfully.", { isAsync: true, status: "async_launched", agentId: "w1" }),
  ];
  const wakes = {
    "unmatched notification": [user("w-n", "<task-notification>\n<tool-use-id>t-none</tool-use-id>\n<status>completed</status>\n</task-notification>", { origin: { kind: "task-notification" } })],
    "matched agent notification": [user("w-n", "<task-notification>\n<tool-use-id>w-ag</tool-use-id>\n<status>completed</status>\n<result>Helped.</result>\n</task-notification>", { origin: { kind: "task-notification" } }), launch],
    "peer message": [user("w-n", "<agent-message from=\"w1\">\nBack.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "w1", name: "helper", body: "Back.", handback: true } }), launch],
    "isMeta note": [user("w-n", "Stop hook feedback:\nOne more thing.", { isMeta: true })],
  };
  for (const [name, [wake, before]] of Object.entries(wakes)) assert.deepEqual(stop(wake, before), ["reply", "expanded"], name);
});

test("other user entries that wake Claude also bound narration", () => {
  assert.deepEqual(stop(user("w-meta", [{ type: "text", text: "Injected context." }], { isMeta: true })), ["reply", "expanded"]);
  assert.deepEqual(stop(user("w-mixed", [{ type: "tool_result", tool_use_id: "t-none", content: "ok" }, { type: "text", text: "[Request interrupted by user]" }])), ["reply", "expanded"]);
  assert.deepEqual(stop(user("w-caveat", "<local-command-caveat>Caveat.</local-command-caveat>", { isMeta: true })), ["reply", "expanded"]);
  const reader = createReader();
  reader.push(jsonl([user("w-caveat", "<local-command-caveat>Caveat.</local-command-caveat>", { isMeta: true })]));
  assert.deepEqual(reader.turns(), []);
});

test("an informational system entry does not end a stop", () => {
  assert.deepEqual(stop({ type: "system", subtype: "informational", uuid: "w-info", content: "Notice." }), ["narration", "folded"]);
});

test("sub-agent entries read between main entries neither wake nor fold main replies", () => {
  const side = (entry) => ({ ...entry, isSidechain: true, agentId: "i1" });
  const prompt = user("i-u", "Go.", { origin: { kind: "human" } });
  const reply = assistant("i-reply", [{ type: "text", text: "Working on it." }]);
  const read = (entries) => { const reader = createReader(); for (const entry of entries) reader.push(jsonl([entry]), entry.agentId ? "side" : "main"); return reader.turns(); };
  const kind = (turns) => [byId(turns, "i-reply:0").kind, byId(turns, "i-reply:0").display];
  assert.deepEqual(kind(read([prompt, reply, side(user("i-side-u", "Side prompt.")), bash("i-bash")])), ["narration", "folded"]);
  assert.deepEqual(kind(read([prompt, reply, side(assistant("i-side-tool", [{ type: "tool_use", id: "t-side", name: "Bash", input: { command: "ls" } }]))])), ["reply", "expanded"]);
  const reader = createReader();
  reader.push(jsonl([assistant("i-call", [{ type: "tool_use", id: "i-ag", name: "Agent", input: { description: "Help" } }]), result("i-call-r", "i-ag", "done", { agentId: "i1" })]), "main");
  reader.push(jsonl([side(assistant("i-side-text", [{ type: "text", text: "Side reply." }]))]), "side");
  reader.push(jsonl([bash("i-bash-2")]), "main");
  const sideItem = byId(reader.turns(), "i-ag").transcript[0];
  assert.deepEqual([sideItem.id, sideItem.kind, sideItem.display], ["i-side-text:0", "reply", "folded"]);
});

test("the end of a stop also bounds narration", () => {
  for (const subtype of ["turn_duration", "stop_hook_summary"]) {
    assert.deepEqual(stop({ type: "system", subtype, uuid: `w-${subtype}`, hookErrors: [] }), ["reply", "expanded"], subtype);
  }
});

test("a tool result alone does not end a stop", () => {
  assert.deepEqual(stop(result("w-r", "t-none", "ok")), ["narration", "folded"]);
});

test("a reply followed by an Agent call or a SendMessage becomes narration", () => {
  for (const call of [
    { type: "tool_use", id: "n-ag", name: "Agent", input: { description: "Draft" } },
    { type: "tool_use", id: "n-msg", name: "SendMessage", input: { to: "a1", message: "Go on." } },
  ]) {
    const reader = createReader();
    reader.push(jsonl([user("n-u", "Go.", { origin: { kind: "human" } }), assistant("n-reply", [{ type: "text", text: "Sending it on." }]), assistant(`n-${call.name}`, [call])]));
    const reply = byId(reader.turns(), "n-reply:0");
    assert.deepEqual([reply.kind, reply.display], ["narration", "folded"], call.name);
  }
});

test("every folded branch of the fixture comes out as its own row", () => {
  const turns = read();
  const row = (id) => byId(turns, id);
  assert.ok(!items(turns).some((item) => item.detail === "Orphan sidechain prompt."));
  assert.deepEqual([row("u-peer-from:0").peer, row("u-peer-from:0").text], ["a7", "Seen."]);
  assert.deepEqual([row("u-bash-err:0").kind, row("u-bash-err:0").detail], ["note", "fatal: no remote"]);
  assert.deepEqual([row("u-cmd-err:0").kind, row("u-cmd-err:0").detail], ["note", "Unknown command"]);
  assert.equal(row("u-caveat:0"), undefined);
  assert.ok(!items(turns).some((item) => item.detail.includes("Caveat: the messages below")));
  assert.deepEqual([row("ag-5").status, row("ag-5").result], ["done", "Agent \"Tidy\" finished"]);
  assert.equal(row("u-note-5:0"), undefined);
  assert.deepEqual([row("ag-6").status, row("ag-6").result], ["done", "Swept 3 files."]);
  assert.deepEqual([row("u-note-7:0").kind, row("u-note-7:0").summary, row("u-note-7:0").status], ["notification", "Background task finished", "killed"]);
  assert.deepEqual([row("s-away:0").kind, row("s-away:0").display, row("s-away:0").summary], ["note", "folded", "While you were away: notes drafted."]);
  assert.deepEqual([row("h-stderr:0").kind, row("h-stderr:0").summary, row("h-stderr:0").detail, row("h-stderr:0").exitCode], ["hook", "Hook PreToolUse:Write", "lint warning", 1]);
  const empty = row("h-empty:0");
  assert.deepEqual([empty.summary, JSON.parse(empty.detail)], ["Hook hook_cancelled", { type: "hook_cancelled", hookName: "", toolUseID: "t-unknown", hookEvent: "" }]);
});

test("a background agent launched without isAsync runs until notified", () => {
  const reader = createReader();
  const upTo = MAIN.findIndex((entry) => entry.uuid === "u-note-5");
  reader.push(jsonl(MAIN.slice(0, upTo)));
  assert.equal(byId(reader.turns(), "ag-5").status, "running");
});

test("a question result with no answers and no error reads as answered", () => {
  const reader = createReader();
  reader.push(jsonl([
    assistant("na-a", [{ type: "tool_use", id: "q-na", name: "AskUserQuestion", input: { questions: [QUESTIONS[0]] } }]),
    result("na-r", "q-na", "Answered elsewhere."),
  ]));
  const question = byId(reader.turns(), "q-na");
  assert.deepEqual([question.status, question.answers], ["answered", null]);
  assert.ok(question.detail.endsWith("\n\nAnswered elsewhere."));
});

test("a long unfinished line arrives whole after many pieces", () => {
  const reader = createReader();
  const line = JSON.stringify(user("long", "x".repeat(5000), { origin: { kind: "human" } }));
  for (let at = 0; at < line.length; at += 3) reader.push(line.slice(at, at + 3));
  assert.deepEqual(reader.turns(), []);
  reader.push("\n");
  assert.equal(reader.turns()[0].prompt.detail.length, 5000);
});

test("a declined question shows its result text even when answers came back", () => {
  const reader = createReader();
  reader.push(jsonl([
    assistant("de-a", [{ type: "tool_use", id: "q-de", name: "AskUserQuestion", input: { questions: [QUESTIONS[0]] } }]),
    result("de-r", "q-de", "The user declined.", { answers: { "Which tone should the notes use?": "Plain" } }, { is_error: true }),
  ]));
  const question = byId(reader.turns(), "q-de");
  assert.deepEqual([question.status, question.answers], ["declined", { "Which tone should the notes use?": "Plain" }]);
  assert.ok(question.detail.endsWith("\n\nThe user declined."));
});
