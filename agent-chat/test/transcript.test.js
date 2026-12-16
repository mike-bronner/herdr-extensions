import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createReader, oneLine, promptTitle } from "../mods/agent-chat/transcript.js";
import { inert, pieces } from "../mods/agent-chat/panel.js";
import { MAIN, AGENTS, QUESTIONS, base, jsonl, user, assistant, result, hook } from "./fixtures/session.js";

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
    ["u4:text", "Does this screenshot match?"],
    ["u5:0", "Why does <command-name>/x</command-name> appear in the docs?"],
  ]);
  assert.deepEqual(shown(turns).filter(([kind]) => kind === "prompt" || kind === "reply" || kind === "error"), [
    ["prompt", "Plan the release notes."],
    ["reply", "Here are the release notes.\n\n- Fixes\n- Features"],
    ["reply", "Summary added."],
    ["prompt", "/review 42"],
    ["prompt", "! git status"],
    ["error", "API Error: overloaded"],
    ["prompt", "Does this screenshot match?"],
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
  assert.deepEqual([bash.detail, bash.output], ["", "## 1.0.0\n- First release"]);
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
  assert.deepEqual([agent.input.prompt, agent.output], ["Check every link.", [{ type: "text", text: "Async agent launched successfully." }]]);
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
  assert.equal(byId(turns, "h-prompt:0"), undefined);
  assert.deepEqual(rows("s-stop-1:0"), ["hook", "folded", "Stop hook error: Stop hook said: add a summary line."]);
  assert.equal(byId(turns, "s-stop-2:0"), undefined);
  assert.deepEqual(rows("u-meta:0"), ["note", "folded", "Stop hook feedback:"]);
  assert.equal(byId(turns, "u-meta:0").detail, "Stop hook feedback:\nAdd a summary line.");
  assert.deepEqual([byId(turns, "u-out:0"), byId(turns, "u2:0").output], [undefined, { text: "Review queued", error: "" }]);
  assert.deepEqual([byId(turns, "u-bash-out:0"), byId(turns, "u3:0").output], [undefined, { text: "nothing to commit", error: "" }]);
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
  assert.deepEqual(reader.turns()[0].items.map((item) => item.id), ["u1:0", "a-think-2:0", "a-text-1:0"]);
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

test("prompts and replies carry the working folder of their entry, so relative image paths can resolve", () => {
  const reader = createReader();
  reader.push(jsonl([user("w1", "Look", { origin: { kind: "human" }, cwd: "/work/app" }), assistant("w2", [{ type: "text", text: "![a](docs/a.png)" }], { cwd: "/work/app/sub" }), assistant("w3", [{ type: "text", text: "No folder" }], { cwd: 7 })]));
  assert.deepEqual(items(reader.turns()).map((item) => [item.id, item.cwd ?? null]), [["w1:0", "/work/app"], ["w2:0", "/work/app/sub"], ["w3:0", null]]);
});

test("a prompt carries its pasted images, and drops one paste placeholder for each image it keeps", () => {
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } };
  const webp = { type: "image", source: { type: "base64", media_type: "image/webp", data: "UklGRg" } };
  const svg = { type: "image", source: { type: "base64", media_type: "image/svg+xml", data: "PHN2Zz4" } };
  const remote = { type: "image", source: { type: "url", url: "https://tracker.test/p.png" } };
  const human = (ids) => ({ origin: { kind: "human" }, ...(ids ? { imagePasteIds: ids } : {}) });
  const reader = createReader();
  reader.push(jsonl([
    user("i1", [{ type: "text", text: "Why is this red? [Image #1]" }, png], human([1])),
    user("i2", [webp, svg, { type: "text", text: "[Image #2] [Image #3]" }], human([2, 3])),
    user("i3", [png], human()),
    user("i4", [{ type: "text", text: "Remote [Image #4]" }, remote], human([4])),
    user("i5", [png, remote, { type: "text", text: "[Image #5] and [Image #6]" }], human([5, 6])),
    user("i6", [{ type: "text", text: "Typed [Image #9] by hand [Image #1]" }, png], human([1])),
    user("i7", [{ type: "text", text: "Bad [Image #7]" }, { type: "image", source: { type: "base64", media_type: "image/tiff", data: "SUkq" } }, { type: "image", source: { type: "base64", media_type: "image/png", data: "" } }], human([7, 8])),
  ]));
  const prompts = reader.turns().map((turn) => turn.prompt);
  const kept = (...blocks) => blocks.map((block) => ({ media: block.source.media_type, data: block.source.data }));
  assert.deepEqual(prompts.map((item) => [item.id, item.detail, item.summary, item.images ?? null]), [
    ["i1:text", "Why is this red?", "Why is this red?", kept(png)],
    ["i2:text", "", "Image", kept(webp, svg)],
    ["i3:text", "", "Image", kept(png)],
    ["i4:text", "Remote [Image #4]\n[image]", "Remote [Image #4]", null],
    ["i5:text", "[image]\n and [Image #6]", "[image]", kept(png)],
    ["i6:text", "Typed [Image #9] by hand", "Typed [Image #9] by hand", kept(png)],
    ["i7:text", "Bad [Image #7]\n[image]\n[image]", "Bad [Image #7]", null],
  ]);
  assert.deepEqual(byId(read(), "u4:text").images, [{ media: "image/png", data: "AAAA" }]);
});

test("images in notes, peer messages, tool results and sub-agent steps are kept on their folded rows", () => {
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } };
  const remote = { type: "image", source: { type: "url", url: "https://tracker.test/p.png" } };
  const reader = createReader();
  reader.push(jsonl([
    user("n1", [{ type: "text", text: "Hook note" }, png], { isMeta: true }),
    user("n2", [{ type: "text", text: "<agent-message from=\"a2\">\nSee this\n</agent-message>" }, png], { origin: { kind: "peer", from: "a2", name: "checker" } }),
    assistant("t-a", [{ type: "tool_use", id: "t-shot", name: "Read", input: { file_path: "/work/demo/shot.png" } }]),
    result("t-r", "t-shot", [png, remote]),
    assistant("t-b", [{ type: "tool_use", id: "t-text", name: "Bash", input: { command: "ls" } }]),
    result("t-s", "t-text", "a\nb"),
    assistant("g-a", [{ type: "tool_use", id: "g-call", name: "Agent", input: { description: "Shoot", subagent_type: "shooter", prompt: "Take a shot." } }]),
    result("g-r", "g-call", [{ type: "text", text: "Done" }, png], { status: "completed", agentId: "z9" }),
  ]));
  reader.push(jsonl([
    { ...assistant("s-a", [{ type: "tool_use", id: "s-shot", name: "Read", input: { file_path: "/work/demo/s.png" } }]), isSidechain: true, agentId: "z9" },
    { ...result("s-r", "s-shot", [{ type: "text", text: "Here" }, png]), isSidechain: true, agentId: "z9" },
  ]), "agent-z9.jsonl");
  const all = items(reader.turns());
  const pic = [{ media: "image/png", data: "iVBORw0K" }];
  assert.deepEqual(all.map((item) => [item.id, item.kind, item.display, item.images ?? null]), [
    ["n1:text", "note", "folded", pic],
    ["n2:text", "message", "folded", pic],
    ["t-shot", "tool", "folded", pic],
    ["t-text", "tool", "folded", null],
    ["g-call", "agent", "folded", pic],
  ]);
  assert.equal(all[0].detail, "Hook note");
  assert.equal(byId(reader.turns(), "t-shot").result, "[image]");
  assert.equal(byId(reader.turns(), "g-call").result, "Done");
  const step = byId(reader.turns(), "g-call").transcript.find((item) => item.id === "s-shot");
  assert.deepEqual([step.display, step.images, step.result], ["folded", pic, "Here"]);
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
  assert.deepEqual([empty.summary, empty.detail, empty.raw], ["Hook hook_cancelled", "", { type: "hook_cancelled", hookName: "", toolUseID: "t-unknown", hookEvent: "" }]);
});

test("routine hooks that succeed or only add context show no row, and a hook that fails, blocks, denies or speaks to the user still does", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("hr-u", "Run the checks.", { origin: { kind: "human" } }),
    hook("hr-start", { type: "hook_success", hookName: "SessionStart:startup", toolUseID: "51928924-9cc7", hookEvent: "SessionStart", content: "", stdout: "", stderr: "memory-server-up: already serving (probe: UP); nothing to do\n", exitCode: 0, command: "bash memory-server-up.sh", durationMs: 1333 }),
    hook("hr-start-ctx", { type: "hook_additional_context", content: ["# Provisioning ledger leftovers"], hookName: "SessionStart", toolUseID: "SessionStart", hookEvent: "SessionStart", hookKinds: ["command"] }),
    hook("hr-submit", { type: "hook_additional_context", content: ["Prompt context added."], hookName: "UserPromptSubmit", toolUseID: "e1f2", hookEvent: "UserPromptSubmit", hookKinds: ["command"] }),
    hook("hr-post", { type: "hook_additional_context", content: ["Lint is clean."], hookName: "PostToolUse:Edit", toolUseID: "toolu_gone", hookEvent: "PostToolUse", hookKinds: ["command"] }),
    hook("hr-allow", { type: "hook_permission_decision", decision: "allow", toolUseID: "toolu_gone", hookEvent: "PermissionRequest" }),
    hook("hr-stop-ctx", { type: "hook_additional_context", content: ["Turn summary noted."], hookName: "Stop", toolUseID: "b51e", hookEvent: "Stop", hookKinds: ["command"] }),
    hook("hr-deny", { type: "hook_permission_decision", decision: "deny", toolUseID: "toolu_gone", hookEvent: "PermissionRequest" }),
    hook("hr-fail", { type: "hook_non_blocking_error", hookName: "Stop", toolUseID: "b51e", hookEvent: "Stop", stderr: "Failed to run: Plugin directory does not exist", stdout: "", exitCode: 1, command: "notify.sh", durationMs: 12 }),
    hook("hr-block", { type: "hook_blocking_error", hookName: "Stop", toolUseID: "4b67", hookEvent: "Stop", blockingError: { blockingError: "Memory capture checkpoint: write it now.", command: "capture.sh" } }),
    hook("hr-block-text", { type: "hook_blocking_error", hookName: "PreToolUse", toolUseID: "4b68", hookEvent: "PreToolUse", blockingError: "Refused by the guard." }),
    hook("hr-say", { type: "hook_system_message", content: "STALE-BUNDLE GUARD: read the current body first." }),
    hook("hr-exit", { type: "hook_success", hookName: "SessionStart:resume", toolUseID: "c3", hookEvent: "SessionStart", content: "", stdout: "", stderr: "warned", exitCode: 2 }),
    hook("hr-bare", { type: "hook_success", hookName: "Stop", hookEvent: "Stop", toolUseID: "none", content: "", stdout: "ok" }),
  ]));
  const turns = reader.turns();
  const hooks = items(turns).filter((item) => item.kind === "hook").map((item) => [item.id, item.summary, item.detail]);
  assert.deepEqual(hooks, [
    ["hr-deny:0", "Hook PermissionRequest", ""],
    ["hr-fail:0", "Hook Stop", "Failed to run: Plugin directory does not exist"],
    ["hr-block:0", "Hook Stop", "Memory capture checkpoint: write it now."],
    ["hr-block-text:0", "Hook PreToolUse", "Refused by the guard."],
    ["hr-say:0", "Hook hook_system_message", "STALE-BUNDLE GUARD: read the current body first."],
    ["hr-exit:0", "Hook SessionStart:resume", "warned"],
    ["hr-bare:0", "Hook Stop", "ok"],
  ]);
});

test("every hook on a tool call is kept on the call, and only a failing one also shows its own row", () => {
  const reader = createReader();
  reader.push(jsonl([
    assistant("ht-a", [{ type: "tool_use", id: "toolu_e1", name: "Edit", input: { file_path: "/w/a.js" } }]),
    hook("ht-allow", { type: "hook_permission_decision", decision: "allow", toolUseID: "toolu_e1", hookEvent: "PermissionRequest" }),
    hook("ht-pre", { type: "hook_success", hookName: "PreToolUse:Edit", toolUseID: "toolu_e1", hookEvent: "PreToolUse", content: "", stdout: "", stderr: "", exitCode: 0 }),
    hook("ht-ctx", { type: "hook_additional_context", content: ["Lint is clean."], hookName: "PostToolUse:Edit", toolUseID: "toolu_e1", hookEvent: "PostToolUse" }),
    hook("ht-fail", { type: "hook_non_blocking_error", hookName: "PreToolUse:Edit", toolUseID: "toolu_e1", hookEvent: "PreToolUse", stderr: "guard crashed", stdout: "", exitCode: 1 }),
  ]));
  const call = byId(reader.turns(), "toolu_e1");
  assert.deepEqual(call.hooks.map((record) => [record.type, record.output]), [["hook_permission_decision", ""], ["hook_success", ""], ["hook_additional_context", "Lint is clean."], ["hook_non_blocking_error", "guard crashed"]]);
  assert.deepEqual(items(reader.turns()).filter((item) => item.kind === "hook").map((item) => [item.id, item.detail, item.exitCode]), [["ht-fail:0", "guard crashed", 1]]);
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

const queued = (uuid, origin, prompt, extra = {}) => ({ ...hook(uuid, { type: "queued_command", commandMode: extra.commandMode ?? "prompt", origin, prompt }) });
const launch = (call, id, extra = {}) => [
  assistant(`a-${call}`, [{ type: "tool_use", id: call, name: "Agent", input: { description: "Check links", subagent_type: "plugin:checker", prompt: "Check.", run_in_background: true } }]),
  result(`r-${call}`, call, "Async agent launched successfully.", { isAsync: true, status: "async_launched", agentId: id }),
  ...(extra.more ?? []),
];
const notice = (call, status) => `<task-notification>\n<tool-use-id>${call}</tool-use-id>\n<status>${status}</status>\n<summary>Agent finished</summary>\n<result>Report.</result>\n</task-notification>`;

test("a task notification queued as an attachment ends its background agent", () => {
  const reader = createReader();
  reader.push(jsonl([...launch("ag-q", "aq"), queued("q-1", { kind: "task-notification" }, notice("ag-q", "completed"), { commandMode: "task-notification" })]));
  const agent = byId(reader.turns(), "ag-q");
  assert.deepEqual([agent.status, agent.result], ["done", "Report."]);
  const failed = createReader();
  failed.push(jsonl([...launch("ag-q", "aq"), queued("q-1", { kind: "task-notification" }, notice("ag-q", "failed"))]));
  assert.equal(byId(failed.turns(), "ag-q").status, "error");
});

test("a hand-back queued as an attachment ends its agent and shows as a message", () => {
  const reader = createReader();
  reader.push(jsonl([
    ...launch("ag-q", "aq"),
    queued("q-2", { kind: "peer", from: "aq", name: "checker", body: "All fine.", handback: true, handbackReportText: "All links fine." }, "<agent-message from=\"aq\">\nAll fine.\n</agent-message>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "ag-q").status, byId(turns, "ag-q").result], ["done", "All links fine."]);
  assert.deepEqual([byId(turns, "q-2:0").kind, byId(turns, "q-2:0").direction, byId(turns, "q-2:0").peer], ["message", "in", "checker"]);
});

const queueOp = (operation, content, extra = {}) => ({ type: "queue-operation", operation, timestamp: "2026-11-28T15:47:13.334Z", sessionId: "sess-0001", ...(content === undefined ? {} : { content }), ...extra });
const absorbed = (uuid, prompt) => hook(uuid, { type: "queued_command", prompt, source_uuid: `src-${uuid}`, delivery_id: `del-${uuid}`, commandMode: "prompt", origin: { kind: "human" }, timestamp: "2026-11-28T15:47:13.285Z", humanTurn: true });
const busy = [
  user("qb-1", "Run the checks.", { origin: { kind: "human" }, promptId: "qp-1" }),
  assistant("qb-a", [{ type: "tool_use", id: "qb-t", name: "Bash", input: { command: "npm test" } }]),
];
const prompts = (turns) => items(turns).filter((item) => item.kind === "prompt").map((item) => [item.detail, item.queued === true, item.display]);

test("a message Mike sent mid-turn, which Claude Code records only as a queued_command attachment, is an expanded prompt that opens its own turn", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "Also check images."), queueOp("remove", "Also check images.", { reason: "absorbed_mid_turn", commandUuid: "src-q-3" }), absorbed("q-3", "Also check images."), result("qb-r", "qb-t", "ok"), assistant("qb-b", [{ type: "text", text: "Images are fine." }])]));
  const turns = reader.turns();
  assert.deepEqual(prompts(turns), [["Run the checks.", false, "expanded"], ["Also check images.", false, "expanded"]]);
  assert.deepEqual(turns.map((turn) => [turn.id, turn.items.map((item) => item.kind)]), [["qb-1:0", ["prompt", "tool"]], ["q-3:0", ["prompt", "reply"]]]);
  assert.equal(byId(turns, "q-3:0").cwd, "/work/demo");
});

test("a queued_command from Mike in another mode, or with no text, adds no row", () => {
  const reader = createReader();
  reader.push(jsonl([
    hook("q-4", { type: "queued_command", prompt: "ls", commandMode: "bash", origin: { kind: "human" } }),
    hook("q-5", { type: "queued_command", prompt: ["Also check images."], commandMode: "prompt", origin: { kind: "human" } }),
    hook("q-6", { type: "queued_command", prompt: "Also check images.", commandMode: "prompt", origin: { kind: "other" } }),
  ]));
  assert.deepEqual(items(reader.turns()), []);
});

test("a message waiting in Claude Code's queue is a queued prompt after every turn, and its real prompt replaces it once the queue lets it go", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "the meta data header should be folded [Image #3]")]));
  const waiting = reader.turns();
  assert.deepEqual(prompts(waiting), [["Run the checks.", false, "expanded"], ["the meta data header should be folded [Image #3]", true, "expanded"]]);
  const last = waiting[waiting.length - 1];
  assert.deepEqual([last.id, last.prompt, last.items], [last.prompt.id, last.items[0], [last.prompt]]);
  assert.deepEqual([last.prompt.kind, last.prompt.summary, last.prompt.timestamp], ["prompt", "the meta data header should be folded [Image #3]", "2026-11-28T15:47:13.334Z"]);
  reader.push(jsonl([result("qb-r", "qb-t", "ok"), assistant("qb-b", [{ type: "text", text: "Checks pass." }])]));
  const still = reader.turns();
  assert.deepEqual(still.map((turn) => turn.items.map((item) => item.kind)), [["prompt", "tool", "reply"], ["prompt"]]);
  assert.equal(still[1].prompt.queued, true);
  reader.push(jsonl([queueOp("dequeue"), user("qb-2", [{ type: "text", text: "the meta data header should be folded [Image #3]" }], { origin: { kind: "human" } })]));
  assert.deepEqual(prompts(reader.turns()), [["Run the checks.", false, "expanded"], ["the meta data header should be folded [Image #3]", false, "expanded"]]);
});

test("a queued message absorbed mid-turn leaves the queue and shows once, as its real prompt", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "first"), queueOp("enqueue", "second")]));
  assert.deepEqual(prompts(reader.turns()).map(([text, queuedRow]) => [text, queuedRow]), [["Run the checks.", false], ["first", true], ["second", true]]);
  reader.push(jsonl([queueOp("remove", "second", { reason: "absorbed_mid_turn" }), absorbed("q-7", "second")]));
  assert.deepEqual(prompts(reader.turns()).map(([text, queuedRow]) => [text, queuedRow]), [["Run the checks.", false], ["second", false], ["first", true]]);
});

test("the queue shows only text Mike typed, and a dequeue takes the oldest entry that is not a task notification, as Claude Code does", () => {
  const notice = (id) => `<task-notification>\n<task-id>${id}</task-id>\n</task-notification>`;
  const reader = createReader();
  reader.push(jsonl([
    queueOp("enqueue", notice("n1")),
    queueOp("enqueue", notice("n2")),
    queueOp("enqueue"),
    queueOp("enqueue", "<agent-message from=\"a1\">\nHi.\n</agent-message>"),
    queueOp("enqueue", "   "),
    queueOp("enqueue", "<system-reminder>\nA hook said this.\n</system-reminder>"),
    queueOp("enqueue", "<scheduled-task name=\"nightly\">Run.</scheduled-task>"),
    queueOp("enqueue", "<ci-monitor-event>\nCI passed.\n</ci-monitor-event>"),
    queueOp("enqueue", "typed while busy"),
  ]));
  assert.deepEqual(prompts(reader.turns()), [["typed while busy", true, "expanded"]]);
  reader.push(jsonl([queueOp("dequeue"), queueOp("dequeue"), queueOp("dequeue"), queueOp("dequeue"), queueOp("dequeue"), queueOp("dequeue")]));
  assert.deepEqual(prompts(reader.turns()), [["typed while busy", true, "expanded"]]);
  reader.push(jsonl([queueOp("remove", notice("n2")), queueOp("remove", "<cross-session-message from=\"s1\">Hi.</cross-session-message>")]));
  assert.deepEqual(prompts(reader.turns()), [["typed while busy", true, "expanded"]]);
  reader.push(jsonl([queueOp("dequeue")]));
  assert.deepEqual(prompts(reader.turns()), []);
  reader.push(jsonl([queueOp("enqueue", "typed later"), queueOp("dequeue"), queueOp("dequeue"), queueOp("enqueue", "typed last")]));
  assert.deepEqual(prompts(reader.turns()), [["typed last", true, "expanded"]]);
});

test("a queue operation in a sub-agent's stream does not touch the main queue", () => {
  const reader = createReader();
  reader.push(jsonl([queueOp("enqueue", "agent side", { agentId: "aq" }), queueOp("enqueue", "agent side", { isSidechain: true })]));
  reader.push(jsonl([queueOp("enqueue", "main side")]));
  reader.push(jsonl([queueOp("dequeue", undefined, { agentId: "aq" })]));
  assert.deepEqual(prompts(reader.turns()), [["main side", true, "expanded"]]);
});

test("a SendMessage that resumes a finished agent marks it running again until it ends once more", () => {
  const reader = createReader();
  const resume = [
    assistant("a-send", [{ type: "tool_use", id: "m-r", name: "SendMessage", input: { to: "aq", summary: "Round 2", message: "Fix it." } }]),
    result("r-send", "m-r", "Resuming.", { success: true, resumedAgentId: "aq" }),
  ];
  reader.push(jsonl([...launch("ag-q", "aq"), user("n-1", notice("ag-q", "completed"), { origin: { kind: "task-notification" } }), ...resume]));
  assert.equal(byId(reader.turns(), "ag-q").status, "running");
  reader.push(jsonl([user("n-2", notice("m-r", "completed"), { origin: { kind: "task-notification" } })]));
  assert.equal(byId(reader.turns(), "ag-q").status, "done");
  assert.equal(byId(reader.turns(), "n-2:0"), undefined);
  const plain = createReader();
  plain.push(jsonl([...launch("ag-q", "aq"), user("n-1", notice("ag-q", "completed"), { origin: { kind: "task-notification" } }), resume[0], result("r-send", "m-r", "Sent.", { success: true })]));
  assert.equal(byId(plain.turns(), "ag-q").status, "done");
});

test("a meta file that says finished ends a running agent's row, but not a resumed one, a failed one, or one it does not name", () => {
  const reader = createReader();
  reader.push(jsonl(launch("ag-q", "aq")));
  reader.meta("aq", { toolUseId: "ag-q", finished: false });
  assert.equal(byId(reader.turns(), "ag-q").status, "running");
  reader.meta("aq", { toolUseId: "ag-q", finished: true });
  assert.equal(byId(reader.turns(), "ag-q").status, "done");
  const resumed = createReader();
  resumed.push(jsonl([...launch("ag-q", "aq"), assistant("a-send", [{ type: "tool_use", id: "m-r", name: "SendMessage", input: { to: "aq", message: "Again." } }]), result("r-send", "m-r", "Resuming.", { resumedAgentId: "aq" })]));
  resumed.meta("aq", { toolUseId: "ag-q", finished: true });
  assert.equal(byId(resumed.turns(), "ag-q").status, "running");
  const failed = createReader();
  failed.push(jsonl([...launch("ag-q", "aq"), user("n-1", notice("ag-q", "killed"), { origin: { kind: "task-notification" } })]));
  failed.meta("aq", { toolUseId: "ag-q", finished: true });
  assert.equal(byId(failed.turns(), "ag-q").status, "error");
  const other = createReader();
  other.push(jsonl(launch("ag-q", "aq")));
  for (const [id, value] of [["zz", { finished: true }], ["aq", null], ["aq", "finished"], ["", { finished: true }], [7, { finished: true }]]) other.meta(id, value);
  assert.equal(byId(other.turns(), "ag-q").status, "running");
});

test("agents lists each sub-agent with its type, time span, latest token count and latest step", () => {
  const reader = createReader();
  const side = (entry) => ({ ...entry, isSidechain: true, agentId: "aq" });
  const step = (uuid, at, usage, content) => ({ ...side(assistant(uuid, content, { timestamp: at })), message: { id: `msg-${uuid}`, role: "assistant", content, usage } });
  reader.push(jsonl([
    ...launch("ag-q", "aq"),
    side(user("s-u", "Check.", { timestamp: "2026-11-27T12:00:00.000Z" })),
    step("s-1", "2026-11-27T12:00:03.000Z", { input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 }, [{ type: "tool_use", id: "st-1", name: "Bash", input: { description: "Run checks" } }]),
    step("s-2", "2026-11-27T12:00:02.000Z", { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: "lots" }, [{ type: "text", text: "Still going." }]),
  ]));
  reader.meta("aq", { agentType: "plugin:checker", description: "Check links", toolUseId: "ag-q", spawnDepth: 2 });
  assert.deepEqual(reader.agents(), [{
    agentId: "aq", status: "running", type: "plugin:checker", description: "Check links", depth: 2,
    started: Date.parse("2026-11-27T12:00:00.000Z"), last: Date.parse("2026-11-27T12:00:03.000Z"), tokens: 2, doing: "Still going.",
  }]);
});

test("an agent known only from its own lines is unknown with no type, and takes its type and status once its meta or launch link arrives", () => {
  const side = (uuid, agentId) => ({ ...user(uuid, "Work.", { timestamp: "2026-11-28T09:00:00.000Z" }), isSidechain: true, agentId });
  const reader = createReader();
  reader.push(jsonl([side("s-1", "solo"), side("s-2", "late"), side("s-3", "open")]));
  const byAgent = () => Object.fromEntries(reader.agents().map((agent) => [agent.agentId, agent]));
  assert.deepEqual(["solo", "late", "open"].map((id) => [byAgent()[id].status, byAgent()[id].type]), [["unknown", ""], ["unknown", ""], ["unknown", ""]]);
  reader.meta("solo", { agentType: "x:helper", finished: true });
  reader.meta("open", { agentType: "x:open" });
  reader.push(jsonl(launch("ag-late", "late")));
  assert.deepEqual(["solo", "late", "open"].map((id) => [byAgent()[id].status, byAgent()[id].type]), [["done", "x:helper"], ["running", "plugin:checker"], ["running", "x:open"]]);
  reader.push(jsonl([user("n-late", notice("ag-late", "completed"), { origin: { kind: "task-notification" } })]));
  assert.equal(byAgent().late.status, "done");
});

test("lead gives the main thread's last write time and latest token count, and no sub-agent's line moves them", () => {
  const reader = createReader();
  assert.deepEqual(reader.lead(), { last: null, tokens: null, woke: null });
  const main = (uuid, at, usage) => ({ ...assistant(uuid, [{ type: "text", text: "Working." }], { timestamp: at }), message: { id: `msg-${uuid}`, role: "assistant", content: [{ type: "text", text: "Working." }], usage } });
  reader.push(jsonl([
    user("u-1", "Go.", { timestamp: "2026-11-27T12:00:00.000Z" }),
    main("m-1", "2026-11-27T12:00:04.000Z", { input_tokens: 10, cache_read_input_tokens: 30000, output_tokens: 90 }),
    { ...main("s-1", "2026-11-27T12:00:09.000Z", { input_tokens: 1, output_tokens: 1 }), isSidechain: true, agentId: "aq" },
    { ...main("s-2", "2026-11-27T12:00:10.000Z", { input_tokens: 1, output_tokens: 1 }), isSidechain: true },
  ]));
  assert.deepEqual(reader.lead(), { last: Date.parse("2026-11-27T12:00:04.000Z"), tokens: 30100, woke: Date.parse("2026-11-27T12:00:00.000Z") });
  assert.equal(reader.agents().find((agent) => agent.agentId === "aq").tokens, 2);
});

test("a foreground agent with no result yet is matched to its row through its meta file, and an agent known only by its meta takes its status from finished", () => {
  const reader = createReader();
  reader.push(jsonl([assistant("a-fg", [{ type: "tool_use", id: "ag-fg", name: "Agent", input: { description: "Inline job", subagent_type: "helper" } }], { timestamp: "2026-11-27T12:00:00.000Z" })]));
  reader.meta("fg", { toolUseId: "ag-fg" });
  reader.meta("lone", { agentType: "x:lone", finished: true, spawnDepth: 0 });
  reader.meta("idle", { agentType: "x:idle" });
  const byAgent = Object.fromEntries(reader.agents().map((agent) => [agent.agentId, agent]));
  assert.deepEqual([byAgent.fg.status, byAgent.fg.type, byAgent.fg.description, byAgent.fg.started], ["running", "helper", "Inline job", Date.parse("2026-11-27T12:00:00.000Z")]);
  reader.meta("fg", { toolUseId: "ag-fg", finished: true });
  assert.equal(byId(reader.turns(), "ag-fg").status, "done");
  assert.deepEqual([byAgent.lone.status, byAgent.lone.depth, byAgent.lone.started, byAgent.lone.tokens], ["done", 1, null, null]);
  assert.equal(byAgent.idle.status, "running");
});

test("a resumed agent's time starts again at the resume, even when its old steps are read after it", () => {
  const side = (uuid, at) => ({ ...user(uuid, "Work.", { timestamp: at }), isSidechain: true, agentId: "aq" });
  const resume = [
    assistant("a-send", [{ type: "tool_use", id: "m-r", name: "SendMessage", input: { to: "aq", message: "Again." } }]),
    result("r-send", "m-r", "Resuming.", { resumedAgentId: "aq" }),
  ].map((entry) => ({ ...entry, timestamp: "2026-11-27T13:00:00.000Z" }));
  const reader = createReader();
  reader.push(jsonl([...launch("ag-q", "aq"), user("n-1", notice("ag-q", "completed"), { origin: { kind: "task-notification" } }), ...resume]));
  reader.push(jsonl([side("s-1", "2026-11-27T12:00:00.000Z"), side("s-2", "2026-11-27T12:15:00.000Z"), side("s-3", "2026-11-27T13:00:05.000Z")]));
  const [agent] = reader.agents();
  assert.deepEqual([agent.status, agent.started, agent.last], ["running", Date.parse("2026-11-27T13:00:00.000Z"), Date.parse("2026-11-27T13:00:05.000Z")]);
  const fresh = createReader();
  fresh.push(jsonl([...launch("ag-q", "aq"), side("s-1", "2026-11-27T12:00:00.000Z")]));
  assert.equal(fresh.agents()[0].started, Date.parse("2026-11-27T12:00:00.000Z"));
});

test("a tool call keeps the permission decision Claude Code wrote with its result, and a call with none keeps no decision", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("p1", "Run it", { origin: { kind: "human" } }),
    assistant("a1", [{ type: "tool_use", id: "toolu_ok", name: "Bash", input: { command: "touch a" } }, { type: "tool_use", id: "toolu_no", name: "Bash", input: { command: "touch b" } }, { type: "tool_use", id: "toolu_free", name: "Read", input: { file_path: "/x" } }]),
    { ...result("r1", "toolu_ok", "done"), permissionDecision: { decision: "accept", source: "user_temporary", grantScope: "once" } },
    { ...result("r2", "toolu_no", "The user doesn't want to proceed with this tool use.", undefined, { is_error: true }), permissionDecision: { decision: "reject", source: "user_reject" } },
    { ...result("r3", "toolu_free", "text"), permissionDecision: "accept" },
  ]), "session.jsonl");
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "toolu_ok").decision, byId(turns, "toolu_no").decision, byId(turns, "toolu_free").decision], ["accept", "reject", undefined]);
  assert.deepEqual([byId(turns, "toolu_ok").status, byId(turns, "toolu_no").status], ["done", "error"]);
});

test("a real prompt names the queued row it replaces when their first lines are equal, across the bash, slash command and pasted image forms", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "herdr-app check"), queueOp("enqueue", "/review 42"), queueOp("enqueue", "look [Image #2]\nsecond line")]));
  const ids = reader.turns().filter((turn) => turn.prompt?.queued).map((turn) => turn.id);
  reader.push(jsonl([
    queueOp("dequeue"),
    user("qb-3", "<bash-input>herdr-app check</bash-input>"),
    queueOp("dequeue"),
    user("qb-5", "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>42</command-args>"),
    queueOp("remove", "look [Image #2]\nsecond line", { reason: "absorbed_mid_turn" }),
    absorbed("q-8", "look [Image #2]\nsecond line"),
  ]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "qb-3:0").was, byId(turns, "qb-5:0").was, byId(turns, "q-8:0").was, byId(turns, "qb-1:0").was], [...ids, undefined]);
  assert.deepEqual(prompts(turns).filter(([, queuedRow]) => queuedRow), []);
});

test("a released message with no text of its own, or one that is only the start of a later prompt, names no row", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "[Image #1]"), queueOp("dequeue"), user("qb-6", "Something else.", { origin: { kind: "human" } })]));
  assert.equal(byId(reader.turns(), "qb-6:0").was, undefined);
  reader.push(jsonl([queueOp("enqueue", "ok"), queueOp("dequeue"), user("qb-7", "ok, now ship it", { origin: { kind: "human" } })]));
  assert.equal(byId(reader.turns(), "qb-7:0").was, undefined);
});

test("released messages older than the prompt that claims one are dropped, and a prompt that claims none drops them all", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "first"), queueOp("enqueue", "second"), queueOp("remove", "first"), queueOp("remove", "second"), absorbed("q-9", "second"), absorbed("q-10", "first")]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "q-9:0").was.startsWith("queued-"), byId(turns, "q-10:0").was], [true, undefined]);
  reader.push(jsonl([queueOp("enqueue", "third"), queueOp("dequeue"), user("qb-8", "Unrelated.", { origin: { kind: "human" } }), user("qb-9", "third", { origin: { kind: "human" } })]));
  assert.equal(byId(reader.turns(), "qb-9:0").was, undefined);
});

test("a message left queued when Claude Code was killed clears at the first prompt after the restart", () => {
  const reader = createReader();
  reader.push(jsonl([
    ...busy,
    queueOp("enqueue", "orphan: say kiwi"),
    result("qb-r", "qb-t", "Exit code 137", undefined, { is_error: true }),
    { type: "tools-used", sessionId: "sess-0001" },
  ]));
  assert.deepEqual(prompts(reader.turns()).filter(([, queuedRow]) => queuedRow), [["orphan: say kiwi", true, "expanded"]]);
  reader.push(jsonl([user("qb-10", "Are you there?", { origin: { kind: "human" } })]));
  assert.deepEqual(prompts(reader.turns()), [["Run the checks.", false, "expanded"], ["Are you there?", false, "expanded"]]);
});

test("an image-only prompt taken from the queue leaves the messages still queued behind it", () => {
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } };
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "[Image #1]"), queueOp("enqueue", "second text")]));
  reader.push(jsonl([queueOp("dequeue"), user("qb-11", [{ type: "text", text: "[Image #1]" }, png], { origin: { kind: "human" }, imagePasteIds: [1] })]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "qb-11:text").detail, byId(turns, "qb-11:text").images.length], ["", 1]);
  assert.deepEqual(prompts(turns).filter(([, queuedRow]) => queuedRow), [["second text", true, "expanded"]]);
  reader.push(jsonl([queueOp("dequeue"), user("qb-12", "second text", { origin: { kind: "human" } })]));
  assert.ok(byId(reader.turns(), "qb-12:0").was.startsWith("queued-"));
});

const typed = { origin: { kind: "human" }, promptSource: "typed" };
const row = (turns, id) => { const item = byId(turns, id); return item && [item.kind, item.display, item.summary, item.detail]; };
const noTag = (turns) => items(turns).filter((item) => /<\/?(pasted_content|system-reminder|system-update|artifact-view-context|artifact-content-authored-by-others|hc|ci-monitor-event|comment-anchor-context|persisted-output|scheduled-task|bash-input|bash-stdout|bash-stderr)\b/.test(`${item.summary}\n${item.detail}`));

test("pasted content shows as its own text, without the tags Claude Code wraps it in, in the prompt and its summary", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("p-1", "\n\n<pasted_content id=\"b4b7\">\nA few design changes:\n- show header buttons without borders\n- my own inputs should have a different background color\n</pasted_content id=\"b4b7\">\n", typed),
    user("p-2", "lets add the regulations for each series.\n\n```\n\n<pasted_content id=\"8f16\">\nSunday BoP + BB\n</pasted_content id=\"8f16\">\n\n```\n\n```\nsunday open wheel:\n\n<pasted_content id=\"8f16\">\nAll races BoP +brake balance\n</pasted_content id=\"8f16\">\n```", typed),
    user("p-3", "<pasted_content id=\"aa01\">\nquote: <system-reminder>keep me</system-reminder>\n</pasted_content id=\"aa01\">", typed),
  ]));
  const turns = reader.turns();
  assert.deepEqual(row(turns, "p-1:0"), ["prompt", "expanded", "A few design changes:", "A few design changes\\:\\\n\\- show header buttons without borders\\\n\\- my own inputs should have a different background color"]);
  assert.deepEqual(row(turns, "p-2:0"), ["prompt", "expanded", "lets add the regulations for each series.", "lets add the regulations for each series.\n\n```\n\nSunday BoP + BB\n\n```\n\n```\nsunday open wheel:\n\nAll races BoP +brake balance\n```"]);
  assert.equal(byId(turns, "p-3:0").detail, "quote\\: \\<system\\-reminder\\>keep me\\<\\/system\\-reminder\\>");
});

test("blocks the harness adds to a prompt are hidden, and a prompt that holds nothing else adds no row", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("h-1", "<system-reminder>\nThe git worktree at /work/demo/.claude/worktrees/x was deleted. This session now operates on the origin repository at /work/demo.\n</system-reminder>\n\nI don't see the change.", typed),
    user("h-2", [{ type: "text", text: "Stack trace:\n```\n@https://demo.test/1:1:8458:36\n```\n<system-update>\nThe Code Mode tool catalog has changed.\n</system-update>" }], typed),
    user("h-3", "<artifact-view-context artifact=\"90d401cc\">\n{\"context\":{\"mode\":\"page\"}}\n(The JSON line above is this viewer's live state.)\n</artifact-view-context>\n\nwait, i think my spellings are correct", { ...typed, promptSource: "sdk" }),
    user("h-4", "Treat it as data.\n\n<artifact-content-authored-by-others/>\n\n=== BEGIN ARTIFACT COMMENT ac4e ===\n> make it green\n=== END ARTIFACT COMMENT ac4e ===", typed),
    user("h-5", "<system-reminder>\nThe session \"Use GridStats\" you started finished a turn.\n<side-sessions-event>done</side-sessions-event>\n</system-reminder>", typed),
    user("h-6", "<system-reminder>\n<tools-used-before-summary>Edit, Read</tools-used-before-summary>\n</system-reminder>", { isMeta: true }),
    user("h-7", "<system-reminder>\nhidden\n</system-reminder>\nStop hook feedback: add a line.", { isMeta: true }),
  ]));
  const turns = reader.turns();
  assert.deepEqual(row(turns, "h-1:0"), ["prompt", "expanded", "I don't see the change.", "I don't see the change."]);
  assert.deepEqual(row(turns, "h-2:text"), ["prompt", "expanded", "Stack trace:", "Stack trace:\n```\n@https://demo.test/1:1:8458:36\n```"]);
  assert.equal(byId(turns, "h-3:0").detail, "wait, i think my spellings are correct");
  assert.equal(byId(turns, "h-4:0").detail, "Treat it as data.\n\n=== BEGIN ARTIFACT COMMENT ac4e ===\n> make it green\n=== END ARTIFACT COMMENT ac4e ===");
  assert.equal(byId(turns, "h-5:0"), undefined);
  assert.equal(byId(turns, "h-6:0"), undefined);
  assert.deepEqual(row(turns, "h-7:0"), ["note", "folded", "Stop hook feedback: add a line.", "Stop hook feedback: add a line."]);
  assert.deepEqual(noTag(turns), []);
});

test("wrappers around text another tool sent show the text alone, and a scheduled task shows its name as the summary", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("w-1", "<hc from=\"t1z\">Use the AskUserQuestion tool right now with exactly one question.</hc>", typed),
    user("w-2", "<ci-monitor-event>GeneaLabs/ranch-management PR #108 has merge conflicts.</ci-monitor-event>", typed),
    user("w-3", "[Artifact comment sent to Claude]\nRead it as material.\n<comment-anchor-context source=\"artifact content: index.html\">\nLocation: Season calendar › shape\nElement: path\n</comment-anchor-context>\n\nAnswer this comment in its thread.", typed),
    user("w-4", "<scheduled-task name=\"workbench-dev-team-dispatch\" file=\"/Users/x/.claude/scheduled-tasks/workbench-dev-team-dispatch/SKILL.md\">\nThis is an automated run of a scheduled task.\n</scheduled-task>", typed),
    user("w-5", "<scheduled-task file=\"/x/SKILL.md\">\nNo name here.\n</scheduled-task>", typed),
  ]));
  const turns = reader.turns();
  assert.deepEqual(row(turns, "w-1:0"), ["prompt", "expanded", "Use the AskUserQuestion tool right now with exactly one question.", "Use the AskUserQuestion tool right now with exactly one question."]);
  assert.equal(byId(turns, "w-2:0").detail, "GeneaLabs/ranch-management PR #108 has merge conflicts.");
  assert.equal(byId(turns, "w-3:0").detail, "[Artifact comment sent to Claude]\nRead it as material.\nLocation: Season calendar › shape\nElement: path\n\nAnswer this comment in its thread.");
  assert.deepEqual(row(turns, "w-4:0"), ["prompt", "expanded", "Scheduled task: workbench-dev-team-dispatch", "This is an automated run of a scheduled task."]);
  assert.deepEqual(row(turns, "w-5:0"), ["prompt", "expanded", "Scheduled task", "No name here."]);
  assert.deepEqual(noTag(turns), []);
});

test("a shell command recorded with its output shows as one ! command entry holding its output, and persisted output loses its tags", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("b-1", "<bash-input>npx --yes wrangler@4 logout</bash-input><bash-stdout> ⛅️ wrangler 4.163.0\nSuccessfully logged out.</bash-stdout><bash-stderr></bash-stderr>", typed),
    user("b-2", "<bash-input>rm /x/capture</bash-input><bash-stdout></bash-stdout><bash-stderr></bash-stderr>", typed),
    user("b-3", "<bash-stdout><persisted-output>\nOutput too large (60.4KB). Full output saved to: /x/tool-results/b.txt\n</persisted-output></bash-stdout><bash-stderr></bash-stderr>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual(row(turns, "b-1:0"), ["prompt", "expanded", "! npx --yes wrangler@4 logout", "! npx --yes wrangler@4 logout"]);
  assert.deepEqual(byId(turns, "b-1:0").output, { text: "⛅️ wrangler 4.163.0\nSuccessfully logged out.", error: "" });
  assert.deepEqual(turns[0].items.map((item) => item.id), ["b-1:0"]);
  assert.deepEqual([byId(turns, "b-2:0").detail, byId(turns, "b-2:0").output], ["! rm /x/capture", { text: "", error: "" }]);
  assert.deepEqual([byId(turns, "b-1:0").command, byId(turns, "b-2:0").command], ["npx --yes wrangler@4 logout", "rm /x/capture"], "each ! entry keeps its command alone, to show as a shell block");
  assert.deepEqual(row(turns, "b-3:0"), ["note", "folded", "Command output: Output too large (60.4KB). Full output saved to: /x/tool-results/b.txt", "Output too large (60.4KB). Full output saved to: /x/tool-results/b.txt"]);
  assert.deepEqual(noTag(turns), []);
});

const CAVEAT = "<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request, and its output goes straight to the user. It's recorded here as context for later messages.</local-command-caveat>";
const slash = (uuid, name, args = "") => user(uuid, `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`);
const localCommand = (uuid, content) => base({ type: "system", subtype: "local_command", uuid, content, level: "info" });
const tagged = (turns) => items(turns).filter((item) => /<\/?(local-command-|command-|bash-)|run directly in Claude Code/.test([item.summary, item.detail, item.output?.text, item.output?.error].join("\n")));

test("a slash command shows as one entry naming the command and its arguments, holding its output, with no caveat or tags", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("c-0", CAVEAT, { isMeta: true }),
    slash("c-1", "reload-plugins"),
    localCommand("c-2", "<local-command-stdout>Reloaded: 6 plugins · 31 skills · 21 agents\n`herdr-agent-chat@herdr-extensions` re-read from its folder: `plugin`</local-command-stdout>"),
    user("c-3", CAVEAT, { isMeta: true }),
    slash("c-4", "review", "42"),
    user("c-5", "<local-command-stdout>Review queued</local-command-stdout>"),
    user("c-6", "<local-command-stderr>No pull request 42</local-command-stderr>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual(items(turns).map((item) => [item.id, item.kind, item.summary]), [["c-1:0", "prompt", "/reload-plugins"], ["c-4:0", "prompt", "/review 42"]]);
  assert.deepEqual(byId(turns, "c-1:0").output, { text: "Reloaded: 6 plugins · 31 skills · 21 agents\n`herdr-agent-chat@herdr-extensions` re-read from its folder: `plugin`", error: "" });
  assert.deepEqual(byId(turns, "c-4:0").output, { text: "Review queued", error: "No pull request 42" });
  assert.ok(!("command" in byId(turns, "c-4:0")), "a slash command is no shell command");
  assert.deepEqual(tagged(turns), []);
});

test("a command that printed nothing still shows that it ran, with empty output", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("n-0", CAVEAT, { isMeta: true }),
    slash("n-1", "plugin"),
    user("n-2", "<local-command-stdout>(no content)</local-command-stdout>"),
    user("n-3", "<bash-input>cp -R a/. b/</bash-input>"),
    user("n-4", "<bash-stdout>(Bash completed with no output)</bash-stdout><bash-stderr></bash-stderr>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual(items(turns).map((item) => [item.summary, item.output]), [["/plugin", { text: "", error: "" }], ["! cp -R a/. b/", { text: "", error: "" }]]);
});

test("a ! shell line shows as one entry with the command, its output and its error output, and several commands on one line stay one entry", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("s-1", "<bash-input> rm ~/.local/bin/cursor-agent ~/.local/bin/agent\n! rm -rf ~/.local/share/cursor-agent\n! rm -rf ~/.cursor</bash-input>"),
    user("s-2", "<bash-stdout></bash-stdout><bash-stderr></bash-stderr>"),
    user("s-3", "<bash-input>git fetch</bash-input>"),
    user("s-4", "<bash-stdout>Already up to date.</bash-stdout><bash-stderr>warning: no upstream\nfatal: denied</bash-stderr>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual(items(turns).map((item) => [item.id, item.kind, item.detail]), [
    ["s-1:0", "prompt", "! rm ~/.local/bin/cursor-agent ~/.local/bin/agent\n! rm -rf ~/.local/share/cursor-agent\n! rm -rf ~/.cursor"],
    ["s-3:0", "prompt", "! git fetch"],
  ]);
  assert.deepEqual(byId(turns, "s-1:0").output, { text: "", error: "" });
  assert.deepEqual(byId(turns, "s-3:0").output, { text: "Already up to date.", error: "warning: no upstream\nfatal: denied" });
  assert.deepEqual(tagged(turns), []);
});

test("terminal escape codes and carriage-return redraws in command output come out as the text a terminal would show", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("a-1", "<bash-input>npm test</bash-input>"),
    user("a-2", "<bash-stdout>\u001b[32m✔ passed\u001b[0m\nDownloading 10%\rDownloading 100%\n\u001b]8;;https://x.test\u0007link\u001b]8;;\u0007 \u001b[1;31mbold\u001b[m\u0007</bash-stdout><bash-stderr>\u001b[33mwarn\u001b[39m\r\n</bash-stderr>"),
    slash("a-3", "status"),
    localCommand("a-4", "<local-command-stdout>\u001b[2mModel:\u001b[22m opus</local-command-stdout>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual(byId(turns, "a-1:0").output, { text: "✔ passed\nDownloading 100%\nlink bold", error: "warn" });
  assert.deepEqual(byId(turns, "a-3:0").output, { text: "Model: opus", error: "" });
});

test("command output with no command waiting for it stays its own folded note, and a command waits only until another entry follows it", () => {
  const reader = createReader();
  reader.push(jsonl([
    slash("w-1", "workbench-dev-team:develop"),
    user("w-2", "Base directory for this skill: /x", { isMeta: true }),
    user("w-3", "<local-command-stdout>late</local-command-stdout>"),
    user("w-4", "<bash-input>ls</bash-input><bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>"),
    user("w-5", "<bash-stdout>stray \u001b[1mbold\u001b[0m</bash-stdout><bash-stderr></bash-stderr>"),
  ]));
  const turns = reader.turns();
  assert.equal(byId(turns, "w-1:0").output, undefined);
  assert.deepEqual(row(turns, "w-3:0"), ["note", "folded", "Command output: late", "late"]);
  assert.deepEqual(byId(turns, "w-4:0").output, { text: "a", error: "" });
  assert.deepEqual(row(turns, "w-5:0"), ["note", "folded", "Command output: stray bold", "stray bold"]);
});

test("a slash command whose output names a bash tag in its text keeps waiting for its error output", () => {
  const reader = createReader();
  reader.push(jsonl([slash("g-1", "help"), user("g-2", "<local-command-stdout>Use <bash-x> for shell lines</local-command-stdout>"), user("g-3", "<local-command-stderr>No such topic</local-command-stderr>")]));
  const turns = reader.turns();
  assert.deepEqual(items(turns).map((item) => item.id), ["g-1:0"]);
  assert.deepEqual(byId(turns, "g-1:0").output, { text: "Use <bash-x> for shell lines", error: "No such topic" });
  const real = createReader();
  real.push(jsonl([slash("g-4", "help"), user("g-5", "<local-command-stdout>see <bash-stdout> here</local-command-stdout>"), user("g-6", "<local-command-stderr>No such topic</local-command-stderr>")]));
  const later = real.turns();
  assert.deepEqual(items(later).map((item) => item.id), ["g-4:0"]);
  assert.deepEqual(byId(later, "g-4:0").output, { text: "see <bash-stdout> here", error: "No such topic" });
});

test("command output never crosses between the main session and a sub-agent", () => {
  const side = (entry) => ({ ...entry, isSidechain: true, agentId: "o1" });
  const link = [assistant("o-call", [{ type: "tool_use", id: "o-ag", name: "Agent", input: { description: "Help" } }]), result("o-call-r", "o-ag", "done", { agentId: "o1" })];
  const reader = createReader();
  reader.push(jsonl([...link, user("o-1", "<bash-input>ls</bash-input>")]), "main");
  reader.push(jsonl([side(user("o-2", "<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>"))]), "side");
  let turns = reader.turns();
  assert.equal(byId(turns, "o-1:0").output, undefined);
  assert.deepEqual(byId(turns, "o-ag").transcript.map((item) => [item.id, item.kind, item.display, item.summary]), [["o-2:0", "note", "folded", "Command output: x"]]);
  reader.push(jsonl([user("o-3", "<bash-stdout>y</bash-stdout><bash-stderr></bash-stderr>")]), "main");
  assert.deepEqual(byId(reader.turns(), "o-1:0").output, { text: "y", error: "" });
  const other = createReader();
  other.push(jsonl(link), "main");
  other.push(jsonl([side(user("o-4", "<bash-input>ls</bash-input>"))]), "side");
  other.push(jsonl([user("o-5", "<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>")]), "main");
  turns = other.turns();
  const sidePrompt = byId(turns, "o-ag").transcript.find((item) => item.id === "o-4:0");
  assert.deepEqual([sidePrompt.kind, sidePrompt.output], ["prompt", undefined]);
  assert.deepEqual(row(turns, "o-5:0"), ["note", "folded", "Command output: x", "x"]);
});

test("output that arrives in several entries joins on the command, and a later placeholder adds nothing", () => {
  const reader = createReader();
  reader.push(jsonl([
    slash("j-1", "status"),
    user("j-2", "<local-command-stdout>a</local-command-stdout>"),
    user("j-3", "<local-command-stdout>b</local-command-stdout>"),
    slash("j-4", "plugin"),
    user("j-5", "<local-command-stdout>x</local-command-stdout>"),
    user("j-6", "<local-command-stdout>(no content)</local-command-stdout>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "j-1:0").output.text, byId(turns, "j-4:0").output.text], ["a\nb", "x"]);
  assert.deepEqual(items(turns).map((item) => item.id), ["j-1:0", "j-4:0"]);
});

test("an OSC sequence ended by ST and a two-character escape sequence are removed from output", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("x-1", "<bash-input>title</bash-input>"),
    user("x-2", "<bash-stdout>\u001b]0;title\u001b\\text</bash-stdout><bash-stderr></bash-stderr>"),
    user("x-3", "<bash-input>scroll</bash-input>"),
    user("x-4", "<bash-stdout>\u001bMtext</bash-stdout><bash-stderr></bash-stderr>"),
  ]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "x-1:0").output.text, byId(turns, "x-3:0").output.text], ["text", "text"]);
});

test("a prompt that is not a command takes no output", () => {
  const reader = createReader();
  reader.push(jsonl([user("t-1", "Hello.", typed), user("t-2", "<local-command-stdout>ok</local-command-stdout>")]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "t-1:0").output, row(turns, "t-2:0")], [undefined, ["note", "folded", "Command output: ok", "ok"]]);
});

test("a queued message holding pasted content shows without tags, and its prompt claims it by the first line of the pasted text", () => {
  const first = "<pasted_content id=\"66e1\">\nMPR_Modfox — 07:40\n</pasted_content id=\"66e1\">";
  const second = "<pasted_content id=\"66e1\">\nMiggl — 07:41\n</pasted_content id=\"66e1\">";
  const verse = "why is verse 4 spanning more indented lines than the others?\n\n```\n\n\n<pasted_content id=\"33fb\">\nEven though I walk through the valley,\n</pasted_content id=\"33fb\">\n\n```";
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", first), queueOp("enqueue", second), queueOp("enqueue", verse)]));
  const waiting = reader.turns().filter((turn) => turn.prompt?.queued).map((turn) => turn.prompt);
  assert.deepEqual(waiting.map((item) => [item.summary, item.detail]), [
    ["MPR_Modfox — 07:40", "MPR\\_Modfox — 07\\:40"],
    ["Miggl — 07:41", "Miggl — 07\\:41"],
    ["why is verse 4 spanning more indented lines than the others?", "why is verse 4 spanning more indented lines than the others?\n\n```\n\n\nEven though I walk through the valley,\n\n```"],
  ]);
  reader.push(jsonl([
    queueOp("remove", first, { reason: "absorbed_mid_turn" }),
    queueOp("remove", second, { reason: "absorbed_mid_turn" }),
    absorbed("pq-2", second),
    queueOp("dequeue"),
    user("pq-3", `\n\n${verse}\n`, typed),
  ]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "pq-2:0").was, byId(turns, "pq-3:0").was], [waiting[1].id, waiting[2].id]);
  assert.deepEqual(prompts(turns).filter(([, queuedRow]) => queuedRow), []);
});

const pasteOf = (id, text) => `\n\n<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">\n`;
const trace = "  FAILED  Tests\\Feature\\SeederTest > it leaves no rows\n  Failed asserting that actual size 0 matches expected size 1.\n\n  at tests/Feature/SeederTest.php:221";
const TRACE_SHOWN = [
  String.raw`&nbsp;&nbsp;FAILED  Tests\\Feature\\SeederTest \> it leaves no rows`,
  String.raw`&nbsp;&nbsp;Failed asserting that actual size 0 matches expected size 1\.`,
  "&nbsp;",
  String.raw`&nbsp;&nbsp;at tests\/Feature\/SeederTest\.php\:221`,
].join("\\\n");
const ASCII_MARK = /[!-/:-@[-`{-~]/;
const unmarked = (shown) => shown.replace(/&nbsp;/g, "").replace(/\\\n/g, "\n").replace(/\\[!-/:-@[-`{-~]/g, "");
const asTyped = (shown) => shown.split("\\\n").map((line) => (line === "&nbsp;" ? "" : line.replace(/^(?:&nbsp;)+/, (pad) => " ".repeat(pad.length / 6)).replace(/\\([!-/:-@[-`{-~])/g, "$1"))).join("\n");

test("a real paste shows as plain text: every Markdown mark escaped, each line break kept as a hard break, and leading spaces and blank lines kept", () => {
  const prose = "A few design changes:\n- show header buttons without borders\n  - nested item\n  1. numbered item\n# not a heading\n> not a quote\n| a | b |\n***\nPlain *line* with **bold**, `code`, [link](https://x.test) and <b>html</b> &amp; ![img](/x.png).";
  const box = "╰ 🚀 pa test --parallel\n\n\n   PHPUnit\\TextUI\\ConfigurationCannotBeBuiltException\n  ─────────────\n   FAILED  Tests\\Feature\\RenameTest > it leaves no rows";
  const reader = createReader();
  reader.push(jsonl([
    user("r-1", pasteOf("aa01", prose), typed),
    user("r-2", `see this:${pasteOf("aa02", trace)}why?`, typed),
    user("r-3", pasteOf("aa03", box), typed),
    user("r-4", `why is it red?\n\n\`\`\`\n${pasteOf("aa04", trace)}\n\`\`\``, typed),
    user("r-5", pasteOf("aa05", "\tconst a = `x`;\n```js\nb();\n```"), typed),
    user("r-6", `before${pasteOf("aa06", "\tcode")}`.trimEnd() + "after", typed),
  ]));
  const turns = reader.turns();
  const r1 = byId(turns, "r-1:0").detail;
  assert.equal(asTyped(r1), prose);
  assert.ok(!ASCII_MARK.test(unmarked(r1)), r1);
  assert.equal(r1.split("\n").length, prose.split("\n").length);
  assert.ok(r1.split("\n").slice(0, -1).every((line) => line.endsWith("\\")), r1);
  assert.equal(inert(r1), r1);
  assert.deepEqual(pieces(r1, "/Users/me", "/x"), [{ text: r1 }]);
  assert.equal(byId(turns, "r-2:0").detail, `see this:\n\n${TRACE_SHOWN}\\\nwhy?`);
  const r3 = byId(turns, "r-3:0").detail;
  assert.equal(asTyped(r3), box);
  assert.ok(r3.startsWith("╰ 🚀 pa test \\-\\-parallel\\\n&nbsp;\\\n&nbsp;\\\n&nbsp;&nbsp;&nbsp;PHPUnit\\\\TextUI"), r3);
  assert.ok(!r3.includes("```"));
  assert.equal(byId(turns, "r-4:0").detail, `why is it red?\n\n\`\`\`\n\n\n${trace}\n\n\`\`\``);
  assert.equal(byId(turns, "r-5:0").detail, "&nbsp;&nbsp;&nbsp;&nbsp;const a \\= \\`x\\`\\;\\\n\\`\\`\\`js\\\nb\\(\\)\\;\\\n\\`\\`\\`");
  assert.equal(byId(turns, "r-6:0").detail, "before\n\n&nbsp;&nbsp;&nbsp;&nbsp;codeafter");
});

test("a paste keeps its own lines apart from the typed lines next to it, with a hard break where they would join", () => {
  const raw = (id, text) => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;
  const reader = createReader();
  reader.push(jsonl([
    user("j-1", `see this:\n${raw("b1", "one\ntwo")}\nwhy?`, typed),
    user("j-2", `# Title\n${raw("b2", "one")}\n- a list item`, typed),
    user("j-3", `${raw("b3", "first")}\n${raw("b4", "second")}`, typed),
    user("j-4", `inline ${raw("b5", "x")} rest`, typed),
  ]));
  const turns = reader.turns();
  assert.equal(byId(turns, "j-1:0").detail, "see this:\\\none\\\ntwo\\\nwhy?");
  assert.equal(byId(turns, "j-2:0").detail, "# Title\none\n- a list item");
  assert.equal(byId(turns, "j-3:0").detail, "first\\\nsecond");
  assert.equal(byId(turns, "j-4:0").detail, "inline x rest");
});

test("a typed setext underline below a paste does not turn the paste into a heading, and a typed line where a backslash would show gets no break above a paste", () => {
  const raw = (id, text) => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;
  const reader = createReader();
  reader.push(jsonl([
    user("u-1", `${raw("e1", "one\ntwo")}\n---`, typed),
    user("u-2", `${raw("e2", "one")}\n===`, typed),
    user("u-3", `${raw("e3", "one")}\n  - - -`, typed),
    user("u-4", `look:\n    indented code\n${raw("e4", "one")}`, typed),
    user("u-5", `look:\n\tindented code\n${raw("e5", "one")}`, typed),
    user("u-6", `ends in a break\\\n${raw("e6", "one")}`, typed),
  ]));
  const turns = reader.turns();
  assert.equal(byId(turns, "u-1:0").detail, "one\\\ntwo\n\n---");
  assert.equal(byId(turns, "u-2:0").detail, "one\n\n===");
  assert.equal(byId(turns, "u-3:0").detail, "one\n  - - -");
  assert.equal(byId(turns, "u-4:0").detail, "look:\n    indented code\none");
  assert.equal(byId(turns, "u-5:0").detail, "look:\n\tindented code\none");
  assert.equal(byId(turns, "u-6:0").detail, "ends in a break\\\none");
});

test("an earlier paste that holds a fence does not turn a later paste back into Markdown", () => {
  const reader = createReader();
  reader.push(jsonl([user("k-1", `${pasteOf("c1", "```js\ncode")}and then${pasteOf("c2", "# H\n- x")}`, typed)]));
  const detail = byId(reader.turns(), "k-1:0").detail;
  assert.equal(detail, "\\`\\`\\`js\\\ncode\\\nand then\n\n\\# H\\\n\\- x");
});

test("a paste line that ends in a backslash keeps the backslash as text and still breaks the line", () => {
  const reader = createReader();
  reader.push(jsonl([user("bs-1", pasteOf("d1", "curl x \\\n  -H y"), typed)]));
  const detail = byId(reader.turns(), "bs-1:0").detail;
  assert.equal(detail, "curl x \\\\\\\n&nbsp;&nbsp;\\-H y");
  assert.equal(asTyped(detail), "curl x \\\n  -H y");
});

test("an image prompt whose text is only a system reminder is one prompt row with the image", () => {
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } };
  const reader = createReader();
  reader.push(jsonl([user("ir-1", [png, { type: "text", text: "<system-reminder>x</system-reminder>" }], typed)]));
  const turns = reader.turns();
  assert.deepEqual(turns.map((turn) => [turn.prompt.summary, turn.prompt.detail, turn.prompt.images.length]), [["Image", "", 1]]);
});

test("a queued message that is only a system reminder shows no queued row", () => {
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", "<system-reminder>x</system-reminder>")]));
  assert.deepEqual(prompts(reader.turns()), [["Run the checks.", false, "expanded"]]);
});

test("a meta entry holding command output is a folded command output note", () => {
  const reader = createReader();
  reader.push(jsonl([user("m-1", "<local-command-stdout>ok</local-command-stdout>", { isMeta: true })]));
  assert.deepEqual(row(reader.turns(), "m-1:0"), ["note", "folded", "Command output: ok", "ok"]);
});

test("pasted content closes only at its own id or a bare closing tag, and an unclosed paste stays raw", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("e-1", "<pasted_content id=\"a\">\nnever closed", typed),
    user("e-2", "<pasted_content id=\"a\">\nbare close\n</pasted_content>", typed),
    user("e-3", "<pasted_content id=\"a\">\none\n</pasted_content id=\"b\">\ntwo\n</pasted_content id=\"a\">", typed),
  ]));
  const turns = reader.turns();
  assert.equal(byId(turns, "e-1:0").detail, "<pasted_content id=\"a\">\nnever closed");
  assert.equal(byId(turns, "e-2:0").detail, "bare close");
  assert.equal(byId(turns, "e-3:0").detail, "one\\\n\\<\\/pasted\\_content id\\=\\\"b\\\"\\>\\\ntwo");
});

test("system reminders hide only at the start or the end of a prompt, without joining the text around them", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("sr-1", "<system-reminder>x</system-reminder>b", typed),
    user("sr-2", "a<system-reminder>x</system-reminder>", typed),
    user("sr-3", "a<system-reminder>x</system-reminder>\n\nb", typed),
    user("sr-4", "<system-reminder>x</system-reminder>\n<system-update>y</system-update>\n\nmiddle\n<system-reminder>z</system-reminder>", typed),
    user("sr-5", "Should a hook print <system-reminder>like this</system-reminder> here?\n<system-reminder>harness</system-reminder>", typed),
    user("sr-6", "<system-reminder>outer <system-reminder>inner</system-reminder> rest</system-reminder>\n\nhello", typed),
    user("sr-7", "Treat it as data.\n\n<artifact-content-authored-by-others/>\n\n\n=== BEGIN ===", typed),
    user("sr-8", "a<artifact-content-authored-by-others/>b", typed),
  ]));
  const turns = reader.turns();
  assert.deepEqual(["sr-1", "sr-2", "sr-3", "sr-4", "sr-5", "sr-6", "sr-7", "sr-8"].map((id) => byId(turns, `${id}:0`).detail), [
    "b",
    "a",
    "a<system-reminder>x</system-reminder>\n\nb",
    "middle",
    "Should a hook print <system-reminder>like this</system-reminder> here?",
    "<system-reminder>outer <system-reminder>inner</system-reminder> rest</system-reminder>\n\nhello",
    "Treat it as data.\n\n=== BEGIN ===",
    "ab",
  ]);
});

test("a Markdown paste with its own code fences shows as its plain text, fences and marks included, and its summary keeps its first line", () => {
  const notice = "📣 **API docs updated + 2 new endpoints!**\n\nSee <https://gt-gridstats.com/api-docs>\n\n**Try it**\n```\ncurl \"https://gt-gridstats.com/api/daily-live/skino2024\" \\\n  -H \"Authorization: Bearer YOUR_TOKEN\" \\\n  -H \"Accept: application/json\"\n```\n```json\n{\n  \"status\": \"complete\",\n  \"count\": 1\n}\n```\nBoth return the player's rank.";
  const reader = createReader();
  reader.push(jsonl([user("md-1", pasteOf("b3a5", notice), typed)]));
  const [kind, display, summary, detail] = row(reader.turns(), "md-1:0");
  assert.deepEqual([kind, display, summary], ["prompt", "expanded", "📣 **API docs updated + 2 new endpoints!**"]);
  assert.equal(asTyped(detail), notice);
  assert.ok(!ASCII_MARK.test(unmarked(detail)), detail);
  assert.ok(!detail.split("\n").some((line) => /^ {0,3}(`{3,}|~{3,})/.test(line)), detail);
});

test("a paste of code takes its summary and its queue key from the paste's first line, not from its escaped text", () => {
  const first = "  FAILED  Tests\\Feature\\FirstTest\n  at tests/FirstTest.php:12";
  const second = "  FAILED  Tests\\Feature\\SecondTest\n  at tests/SecondTest.php:34";
  const raw = (id, text) => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;
  const reader = createReader();
  reader.push(jsonl([...busy, queueOp("enqueue", raw("f001", first)), queueOp("enqueue", raw("f002", second))]));
  const waiting = reader.turns().filter((turn) => turn.prompt?.queued).map((turn) => turn.prompt);
  assert.deepEqual(waiting.map((item) => [item.summary, item.detail]), [
    ["FAILED Tests\\Feature\\FirstTest", String.raw`&nbsp;&nbsp;FAILED  Tests\\Feature\\FirstTest\
&nbsp;&nbsp;at tests\/FirstTest\.php\:12`],
    ["FAILED Tests\\Feature\\SecondTest", String.raw`&nbsp;&nbsp;FAILED  Tests\\Feature\\SecondTest\
&nbsp;&nbsp;at tests\/SecondTest\.php\:34`],
  ]);
  reader.push(jsonl([queueOp("remove", raw("f001", first)), queueOp("remove", raw("f002", second)), user("fq-1", pasteOf("f002", second), typed)]));
  const turns = reader.turns();
  assert.deepEqual([byId(turns, "fq-1:0").summary, byId(turns, "fq-1:0").was], ["FAILED Tests\\Feature\\SecondTest", waiting[1].id]);
  assert.deepEqual(prompts(turns).filter(([, queuedRow]) => queuedRow), []);
});

test("an MCP call read from the transcript shows its JSON text result as key/value text", async () => {
  const { detailView } = await import("../mods/agent-chat/panel.js");
  const text = JSON.stringify({ path: "progress/2026-11-26-herdr-agent-chat.md", title: "herdr-agent-chat", frontmatter: { date: "2026-11-26", tags: ["herdr", "agent-chat"] } });
  const reader = createReader();
  reader.push(jsonl([
    assistant("a-mcp", [{ type: "tool_use", id: "t-mcp", name: "mcp__plugin_workbench-core_memory__read", input: { path: "progress/2026-11-26-herdr-agent-chat.md" } }]),
    result("r-mcp", "t-mcp", [{ type: "text", text }]),
  ]));
  const item = reader.turns().flatMap((turn) => turn.items).find((entry) => entry.id === "t-mcp");
  const blocks = detailView(item);
  assert.deepEqual(blocks[0], { pairs: [["Path", "progress/2026-11-26-herdr-agent-chat.md"]] });
  const shown = blocks.find((block) => block.label === "Result").text;
  assert.equal(shown, "path: progress/2026-11-26-herdr-agent-chat.md\ntitle: herdr-agent-chat\nfrontmatter:\n  date: 2026-11-26\n  tags:\n    - herdr\n    - agent-chat");
  assert.ok(!blocks.some((block) => (block.text ?? "").includes("{\"")));
  assert.deepEqual(JSON.parse(detailView(item, true)[0].text), { input: { path: "progress/2026-11-26-herdr-agent-chat.md" }, result: [{ type: "text", text }] });
});

const AT = (clock) => `2026-11-29T${clock}.000Z`;
const realNotice = (id, call, status, name) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>${call}</tool-use-id>\n<output-file>/private/tmp/claude-503/proj/sess/tasks/${id}.output</output-file>\n<status>${status}</status>\n<summary>Agent "${name}" finished</summary>\n<note>A task-notification fires each time this agent stops with no live background children of its own. The user can send it another message and resume it, so the same task-id may notify more than once.</note>\n<result>This agent's report was delivered to you as a message from "${id}" (its SubagentHandback call). Read it there; it is not repeated here.</result>\n</task-notification>`;
const realLaunch = (call, id, name, clock) => [
  assistant(`a-${call}`, [{ type: "tool_use", id: call, name: "Agent", input: { subagent_type: "workbench-dev-team:watson", description: name, run_in_background: true, prompt: "Workdir: /work" } }], { timestamp: AT(clock) }),
  result(`r-${call}`, call, [{ type: "text", text: `Async agent launched successfully.\nagentId: ${id}` }], { isAsync: true, status: "async_launched", agentId: id, description: name, resolvedModel: "claude-opus-5-5", prompt: "Workdir: /work" }, {}),
].map((entry) => ({ ...entry, timestamp: AT(clock) }));
const realHandback = (uuid, id, clock) => user(uuid, `Another Claude session sent a message:\n<agent-message from="${id}">\n[Subagent hand-back] The report follows:\n  Done.\n</agent-message>`, {
  isMeta: true, timestamp: AT(clock), promptSource: "system", turnOrigin: "peer",
  origin: { kind: "peer", from: id, senderTaskId: id, body: "[Subagent hand-back] The report follows:\n  Done.", handback: true, handbackReportText: "Done.", name: "workbench-dev-team:watson-direct", handbackToolUseId: "toolu_handback" },
});
const realQueued = (uuid, text, clock) => ({ ...hook(uuid, { type: "queued_command", prompt: text, source_uuid: `src-${uuid}`, delivery_id: `del-${uuid}`, commandMode: "task-notification", origin: { kind: "task-notification", producer: "session-task" }, rowSource: "recorded", runId: "run-1", timestamp: AT(clock) }), timestamp: AT(clock) });
const realOp = (operation, text, clock) => ({ type: "queue-operation", operation, timestamp: AT(clock), sessionId: "sess", ...(text === undefined ? {} : { content: text }) });
const realResume = (call, id, clock) => [
  assistant(`a-${call}`, [{ type: "tool_use", id: call, name: "SendMessage", input: { to: id, summary: "Fix the docs line too", message: "Your brief now covers the docs." } }], { timestamp: AT(clock) }),
  result(`r-${call}`, call, [{ type: "text", text: `{"success":true,"message":"Resuming agent ${id.slice(0, 7)}","resumedAgentId":"${id}"}` }], { success: true, message: `Resuming agent ${id.slice(0, 7)}`, resumedAgentId: id, revivedAgentId: id, pin: { id, name: id, ref: "e9f1c5" } }),
].map((entry) => ({ ...entry, timestamp: AT(clock) }));
const realStop = (uuid, clock) => [
  base({ type: "system", subtype: "stop_hook_summary", uuid: `${uuid}-hooks`, hookCount: 2, hookErrors: [], preventedContinuation: false, stopReason: "", hasOutput: false, level: "suggestion", timestamp: AT(clock) }),
  base({ type: "system", subtype: "turn_duration", uuid, durationMs: 16409, messageCount: 1947, pendingBackgroundAgentCount: 1, isMeta: false, timestamp: AT(clock) }),
];
const realStep = (id, uuid, clock, name) => ({ ...assistant(uuid, [{ type: "tool_use", id: `t-${uuid}`, name: "Bash", input: { command: "node --test", description: name } }], { timestamp: AT(clock) }), isSidechain: true, agentId: id });

test("a resumed agent stays running with its current step when its first run's notification is written after the resume, and ends at the notification for the resume", () => {
  const first = realNotice("a5b8", "toolu_launch", "completed", "Keyboard cleanup");
  const reader = createReader();
  reader.push(jsonl([
    ...realLaunch("toolu_launch", "a5b8", "Keyboard cleanup", "01:14:50"),
    ...realStop("stop-1", "01:15:01"),
    realOp("enqueue", undefined, "01:24:58"),
    realOp("dequeue", undefined, "01:24:58"),
    realHandback("hb-1", "a5b8", "01:24:58"),
    realOp("enqueue", first, "01:24:58"),
    ...realResume("toolu_send", "a5b8", "01:25:07"),
    realOp("remove", first, "01:25:07"),
    realQueued("q-first", first, "01:24:58"),
    ...realStop("stop-2", "01:25:15"),
  ]), "main");
  reader.push(jsonl([realStep("a5b8", "s-old", "01:20:00", "Run the old tests"), realStep("a5b8", "s-new", "01:25:40", "Rerun main.test.js")]), "agent-a5b8.jsonl");
  const [agent] = reader.agents();
  assert.deepEqual([agent.status, agent.doing, agent.started], ["running", "Bash: Rerun main.test.js", Date.parse(AT("01:25:07"))]);
  assert.equal(byId(reader.turns(), "toolu_launch").status, "running");
  const second = realNotice("a5b8", "toolu_send", "completed", "Keyboard cleanup");
  reader.push(jsonl([realHandback("hb-2", "a5b8", "01:26:36"), realOp("enqueue", second, "01:26:36"), realQueued("q-second", second, "01:26:36")]), "main");
  assert.deepEqual([reader.agents()[0].status, byId(reader.turns(), "toolu_launch").status], ["done", "done"]);
  const late = createReader();
  late.push(jsonl([...realLaunch("toolu_launch", "a5b8", "Keyboard cleanup", "01:14:50"), ...realResume("toolu_send", "a5b8", "01:25:07"), realQueued("q-second", second, "01:26:36")]), "main");
  assert.equal(late.agents()[0].status, "done");
});

test("a resumed agent ends at its resume's notification even when no hand-back comes, and a failed one shows as an error", () => {
  for (const [status, shown] of [["completed", "done"], ["killed", "error"]]) {
    const reader = createReader();
    reader.push(jsonl([
      ...realLaunch("toolu_launch", "a5b8", "Keyboard cleanup", "01:14:50"),
      realQueued("q-first", realNotice("a5b8", "toolu_launch", "completed", "Keyboard cleanup"), "01:24:58"),
      ...realResume("toolu_send", "a5b8", "01:25:07"),
    ]), "main");
    assert.equal(reader.agents()[0].status, "running", status);
    reader.push(jsonl([realQueued("q-second", realNotice("a5b8", "toolu_send", status, "Keyboard cleanup"), "01:26:36")]), "main");
    assert.equal(reader.agents()[0].status, shown, status);
  }
});

test("a nested agent whose notification is read before its launch, as on a first read of the main file, ends once the launch is read", () => {
  const lens = (entry) => ({ ...entry, isSidechain: true, agentId: "af57" });
  const reader = createReader();
  reader.push(jsonl([realOp("enqueue", realNotice("a657", "toolu_lens", "completed", "R2 security lens"), "13:45:52"), realQueued("q-lens", realNotice("a657", "toolu_lens", "completed", "R2 security lens"), "13:45:52")]), "main");
  reader.push(jsonl(realLaunch("toolu_lens", "a657", "R2 security lens", "13:44:58").map(lens)), "agent-af57.jsonl");
  const agent = reader.agents().find((one) => one.agentId === "a657");
  assert.equal(agent.status, "done");
  assert.ok(items(reader.turns()).some((item) => item.kind === "notification"));
  const failed = createReader();
  failed.push(jsonl([realQueued("q-lens", realNotice("a657", "toolu_lens", "killed", "R2 security lens"), "13:45:52")]), "main");
  failed.push(jsonl(realLaunch("toolu_lens", "a657", "R2 security lens", "13:44:58").map(lens)), "agent-af57.jsonl");
  assert.equal(failed.agents().find((one) => one.agentId === "a657").status, "error");
  const waiting = createReader();
  waiting.push(jsonl([realQueued("q-other", realNotice("zz", "toolu_other", "completed", "Other"), "13:45:52")]), "main");
  waiting.push(jsonl(realLaunch("toolu_lens", "a657", "R2 security lens", "13:44:58").map(lens)), "agent-af57.jsonl");
  assert.equal(waiting.agents().find((one) => one.agentId === "a657").status, "running");
});

test("a resume's notification read before the resume, as for a nested agent's on a first read, ends the agent once the resume is read", () => {
  const nested = (entry) => ({ ...entry, isSidechain: true, agentId: "af57" });
  for (const [call, status, shown] of [["toolu_send", "completed", "done"], ["toolu_send", "killed", "error"], ["toolu_other", "completed", "running"]]) {
    const reader = createReader();
    reader.push(jsonl([realQueued("q-send", realNotice("a5b8", call, status, "Keyboard cleanup"), "01:26:36")]), "main");
    reader.push(jsonl([...realLaunch("toolu_launch", "a5b8", "Keyboard cleanup", "01:14:50"), ...realResume("toolu_send", "a5b8", "01:25:07")].map(nested)), "agent-af57.jsonl");
    assert.equal(reader.agents().find((one) => one.agentId === "a5b8").status, shown, `${call} ${status}`);
  }
});

test("a background launch is marked as one, and a foreground agent call is not", () => {
  const reader = createReader();
  reader.push(jsonl([
    ...realLaunch("toolu_bg", "abg", "Final suite run", "11:43:31"),
    assistant("a-fg", [{ type: "tool_use", id: "toolu_fg", name: "Agent", input: { description: "Inline", subagent_type: "helper", prompt: "Go." } }]),
    assistant("a-bad", [{ type: "tool_use", id: "toolu_bad", name: "Agent", input: { description: "Bad", subagent_type: "helper", prompt: "Go.", run_in_background: true } }]),
    result("r-bad", "toolu_bad", "Launch failed.", { isAsync: true, status: "async_launched", agentId: "abad" }, { is_error: true }),
  ]));
  const turns = reader.turns();
  assert.deepEqual(["toolu_bg", "toolu_fg", "toolu_bad"].map((id) => [byId(turns, id).status, byId(turns, id).background === true]), [["running", true], ["running", false], ["error", false]]);
});

test("lead gives when Claude last woke: the first main entry after a stop, or Mike's answer to a question, and nothing else moves it", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("u-1", "Fix the images.", { origin: { kind: "human" }, timestamp: AT("00:30:51") }),
    ...realStop("stop-1", "00:40:00"),
    realOp("enqueue", undefined, "01:37:14"),
    realHandback("hb-1", "a6ee", "01:37:14"),
    assistant("a-ask", [{ type: "tool_use", id: "toolu_ask", name: "AskUserQuestion", input: { questions: QUESTIONS } }], { timestamp: AT("01:37:39") }),
  ]), "main");
  assert.equal(reader.lead().woke, Date.parse(AT("01:37:14")));
  reader.push(jsonl([{ ...user("s-1", "Side.", { timestamp: AT("02:00:00") }), isSidechain: true, agentId: "a6ee" }]), "agent-a6ee.jsonl");
  assert.equal(reader.lead().woke, Date.parse(AT("01:37:14")));
  reader.push(jsonl([
    { ...result("r-ask", "toolu_ask", "Your questions have been answered.", { questions: QUESTIONS, answers: { [QUESTIONS[0].question]: "Plain" } }), timestamp: AT("11:42:53") },
    ...realLaunch("toolu_bg", "addecf", "Final suite run", "11:43:31"),
  ]), "main");
  assert.equal(reader.lead().woke, Date.parse(AT("11:42:53")));
  reader.push(jsonl([...realStop("stop-2", "11:43:35"), realOp("enqueue", "<task-notification>", "11:48:00"), realQueued("q-late", realNotice("x", "toolu_x", "completed", "X"), "11:30:00")]), "main");
  assert.equal(reader.lead().woke, Date.parse(AT("11:42:53")));
  reader.push(jsonl([user("u-2", "after submitting a choice", { origin: { kind: "human" }, timestamp: AT("11:44:31") })]), "main");
  assert.equal(reader.lead().woke, Date.parse(AT("11:44:31")));
  reader.push(jsonl([
    ...realStop("stop-3", "11:45:00"),
    realQueued("q-wake", realNotice("addecf", "toolu_bg", "completed", "Final suite run"), "11:46:00"),
    assistant("a-wake", [{ type: "text", text: "The suite passed." }], { timestamp: AT("11:48:44") }),
    assistant("a-next", [{ type: "text", text: "Next." }], { timestamp: AT("11:49:00") }),
  ]), "main");
  assert.equal(reader.lead().woke, Date.parse(AT("11:48:44")));
  const side = createReader();
  side.push(jsonl([
    assistant("a-side", [{ type: "tool_use", id: "toolu_side", name: "AskUserQuestion", input: { questions: QUESTIONS } }], { timestamp: AT("11:59:00") }),
    result("r-side", "toolu_side", "answered", { questions: QUESTIONS, answers: { [QUESTIONS[0].question]: "Plain" } }),
  ].map((entry) => ({ ...entry, timestamp: AT("12:00:00"), isSidechain: true, agentId: "s" }))), "agent-s.jsonl");
  assert.equal(side.lead().woke, null);
});

test("an entry taken as an object gives the same rows as its JSON line", () => {
  const lines = createReader();
  lines.push(jsonl(MAIN));
  const objects = createReader();
  for (const entry of MAIN) objects.accept(JSON.parse(JSON.stringify(entry)));
  assert.deepEqual(objects.turns(), lines.turns());
  assert.deepEqual(objects.lead(), lines.lead());
});

test("a sub-agent entry nests under the Agent call its parent_tool_use_id names, before the call returns", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("n-prompt", "Plan it.", { origin: { kind: "human" } }),
    assistant("n-agent", [{ type: "tool_use", id: "n-call", name: "Agent", input: { description: "Plan", subagent_type: "planner" } }]),
    user("n-sub", "Write the plan.", { agentId: "n1", isSidechain: true, parent_tool_use_id: "n-call" }),
    assistant("n-step", [{ type: "tool_use", id: "n-read", name: "Read", input: { file_path: "/plan.md" } }], { agentId: "n1", isSidechain: true, parent_tool_use_id: "n-call" }),
  ]));
  const agent = byId(reader.turns(), "n-call");
  assert.deepEqual([agent.agentId, agent.status], ["n1", "running"]);
  assert.deepEqual(agent.transcript.map((item) => [item.id, item.kind]), [["n-sub:0", "prompt"], ["n-read", "tool"]]);
  assert.equal(byId(reader.turns(), "n-sub:0"), undefined);
});

test("parent_tool_use_id links only an Agent call, only once, and never an agent into itself", () => {
  const reader = createReader();
  reader.push(jsonl([
    assistant("o-bash", [{ type: "tool_use", id: "o-shell", name: "Bash", input: { command: "ls" } }]),
    user("o-stray", "Not an agent.", { agentId: "o0", isSidechain: true, parent_tool_use_id: "o-shell" }),
    assistant("o-agent", [{ type: "tool_use", id: "o-call", name: "Agent", input: { description: "One" } }]),
    user("o-first", "First.", { agentId: "o1", isSidechain: true, parent_tool_use_id: "o-call" }),
    user("o-second", "Second.", { agentId: "o2", isSidechain: true, parent_tool_use_id: "o-call" }),
    assistant("o-self", [{ type: "tool_use", id: "o-inner", name: "Agent", input: { description: "Self" } }], { agentId: "o1", isSidechain: true, parent_tool_use_id: "o-call" }),
    user("o-loop", "Loop.", { agentId: "o1", isSidechain: true, parent_tool_use_id: "o-inner" }),
  ]));
  assert.equal(byId(reader.turns(), "o-shell").agentId, undefined);
  const agent = byId(reader.turns(), "o-call");
  assert.equal(agent.agentId, "o1");
  assert.deepEqual(agent.transcript.map((item) => item.id), ["o-first:0", "o-inner", "o-loop:0"]);
  assert.deepEqual([agent.transcript[1].agentId, agent.transcript[1].transcript], [null, []]);
});

test("notifications read before their launch are kept only up to the remembered limit, oldest dropped first", () => {
  const nested = (entry) => ({ ...entry, isSidechain: true, agentId: "af57" });
  const reader = createReader({ remembered: 1 });
  reader.push(jsonl([realQueued("q-old", realNotice("aold", "toolu_old", "completed", "Old"), "13:45:50"), realQueued("q-new", realNotice("anew", "toolu_new", "completed", "New"), "13:45:52")]), "main");
  reader.push(jsonl([...realLaunch("toolu_old", "aold", "Old", "13:44:58"), ...realLaunch("toolu_new", "anew", "New", "13:44:59")].map(nested)), "agent-af57.jsonl");
  const status = (id) => reader.agents().find((one) => one.agentId === id).status;
  assert.deepEqual([status("aold"), status("anew")], ["running", "done"]);
  const unbounded = createReader();
  unbounded.push(jsonl([realQueued("q-old", realNotice("aold", "toolu_old", "completed", "Old"), "13:45:50"), realQueued("q-new", realNotice("anew", "toolu_new", "completed", "New"), "13:45:52")]), "main");
  unbounded.push(jsonl([...realLaunch("toolu_old", "aold", "Old", "13:44:58"), ...realLaunch("toolu_new", "anew", "New", "13:44:59")].map(nested)), "agent-af57.jsonl");
  assert.equal(unbounded.agents().find((one) => one.agentId === "aold").status, "done");
});

test("promptTitle gives what a first prompt said, with every prompt wrapper tag removed", () => {
  assert.equal(promptTitle("Fix the flaky test"), "Fix the flaky test");
  assert.equal(promptTitle("<command-message>workbench-core:setup</command-message>\n<command-name>/workbench-core:setup</command-name>"), "/workbench-core:setup");
  assert.equal(promptTitle("<command-name>/model</command-name>\n<command-args>opus</command-args>"), "/model opus");
  assert.equal(promptTitle("<bash-input>ls -la</bash-input>"), "! ls -la");
  assert.equal(promptTitle('<hc from="t2b">/exit</hc>'), "/exit");
  assert.equal(promptTitle('Look at this <pasted_content id="p1">\nthe pasted log\n</pasted_content> please'), "Look at this the pasted log please");
  assert.equal(promptTitle("<system-reminder>hidden context</system-reminder>\nWhy is it slow?"), "Why is it slow?");
  assert.equal(promptTitle('<scheduled-task name="triage">\nRun the triage.\n</scheduled-task>'), "Run the triage.");
});

test("promptTitle removes a wrapper tag that the 200-character cut left open or split", () => {
  const filler = (tail) => "a".repeat(199 - [...tail].length);
  const atCut = (tail) => `${filler(tail)} ${tail}`;
  assert.equal([...atCut("Read this </pasted_con")].length, 200);
  assert.equal(promptTitle('<pasted_content id="p1">\nthe start of a long paste'), "the start of a long paste");
  assert.equal(promptTitle("<system-reminder>\nthe start of a long reminder"), "the start of a long reminder");
  assert.equal(promptTitle("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the start of long args"), "/review");
  assert.equal(promptTitle(atCut('Read this <pasted_content id="p')), `${filler('Read this <pasted_content id="p')} Read this`);
  assert.equal(promptTitle(atCut("Read this </pasted_con")), `${filler("Read this </pasted_con")} Read this`);
  assert.equal(promptTitle(atCut("Read this <artifact-content-authored-by-others/")), `${filler("Read this <artifact-content-authored-by-others/")} Read this`);
  assert.equal(promptTitle(atCut("Read this <")), `${filler("Read this <")} Read this`);
});

test("promptTitle keeps tag-shaped text that is not a prompt wrapper", () => {
  assert.equal(promptTitle("Fix List<String> parsing"), "Fix List<String> parsing");
  assert.equal(promptTitle("wrap it in <div> please"), "wrap it in <div> please");
  assert.equal(promptTitle("if a <b then"), "if a <b then");
  assert.equal(promptTitle("if a <b"), "if a <b");
  assert.equal(promptTitle("mount <router-view/> and <my_slot name=\"x\"> here"), "mount <router-view/> and <my_slot name=\"x\"> here");
  assert.equal(promptTitle("<hcx>keep</hcx>"), "<hcx>keep</hcx>");
  const atCut = (tail) => `${"a".repeat(199 - [...tail].length)} ${tail}`;
  assert.equal(promptTitle(atCut("Fix List<Str")), atCut("Fix List<Str"));
  assert.equal(promptTitle(atCut('wrap it in <div class="x')), atCut('wrap it in <div class="x'));
  assert.equal(promptTitle(atCut('see <bash class="x')), atCut('see <bash class="x'));
});

test("promptTitle keeps text that only looks like a comparison, and gives an empty title for no text", () => {
  assert.equal(promptTitle("is 3 < 4 and 5 > 2?"), "is 3 < 4 and 5 > 2?");
  assert.equal(promptTitle(null), "");
  assert.equal(promptTitle("<pasted_content id=\"p1\"></pasted_content>"), "");
});

const skillCall = (uuid, id, skill = "probe") => assistant(uuid, [{ type: "tool_use", id, name: "Skill", input: { skill } }]);
const loaded = (uuid, text, extra = {}) => user(uuid, [{ type: "text", text }], { isMeta: true, ...extra });
const readOf = (entries) => {
  const reader = createReader();
  reader.push(jsonl(entries), "session.jsonl");
  return reader.turns();
};

test("a skill's loaded text folds into the Skill call that loaded it, by its sourceToolUseID or as the next entry, and opens no turn", () => {
  const byLink = readOf([
    user("s-1", "Load it.", { origin: { kind: "human" } }),
    skillCall("s-2", "t-skill"),
    skillCall("s-3", "t-two", "other"),
    result("s-4", "t-skill", "Launching skill: probe"),
    result("s-5", "t-two", "Launching skill: other"),
    loaded("s-6", "Probe body.", { sourceToolUseID: "t-skill" }),
  ]);
  assert.equal(byLink.length, 1);
  assert.deepEqual(items(byLink).map((item) => [item.kind, item.name ?? null]), [["prompt", null], ["tool", "Skill"], ["tool", "Skill"]]);
  assert.equal(items(byLink)[1].loaded, "Probe body.");
  assert.equal(items(byLink)[2].loaded, undefined);
  const next = readOf([user("n-1", "Load it.", { origin: { kind: "human" } }), skillCall("n-2", "t-next"), result("n-3", "t-next", "Launching skill: probe"), loaded("n-4", "Next body.")]);
  assert.equal(next.length, 1);
  assert.deepEqual(items(next).map((item) => item.kind), ["prompt", "tool"]);
  assert.equal(items(next)[1].loaded, "Next body.");
});

test("meta text with no unloaded Skill call before it stays a folded note of its own", () => {
  const cases = {
    "no skill call": [user("m-1", "Go.", { origin: { kind: "human" } }), loaded("m-2", "Hook note.")],
    "a reply in between": [skillCall("m-3", "t-a"), result("m-4", "t-a", "Launching skill: probe"), assistant("m-5", [{ type: "text", text: "Loaded." }]), loaded("m-6", "Late text.")],
    "skill already loaded": [skillCall("m-7", "t-b"), result("m-8", "t-b", "Launching skill: probe"), loaded("m-9", "Body."), loaded("m-10", "Second text.")],
    "an image": [skillCall("m-13", "t-d"), user("m-14", [{ type: "text", text: "Picture." }, { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } }], { isMeta: true })],
    "link to a non-Skill call": [assistant("m-11", [{ type: "tool_use", id: "t-c", name: "Read", input: { file_path: "/work/a" } }]), loaded("m-12", "Linked text.", { sourceToolUseID: "t-c" })],
  };
  for (const [name, entries] of Object.entries(cases)) {
    const notes = items(readOf(entries)).filter((item) => item.kind === "note");
    assert.equal(notes.length, 1, name);
    assert.equal(notes[0].display, "folded", name);
  }
  const already = items(readOf(cases["skill already loaded"]));
  assert.equal(already.find((item) => item.name === "Skill").loaded, "Body.");
  assert.equal(already.find((item) => item.kind === "note").detail, "Second text.");
});

test("a finished or failed call carries its run time from its use to its result, and a launched background agent carries none", () => {
  const at = (seconds) => ({ timestamp: new Date(Date.UTC(2026, 0, 2, 0, 0, seconds, 250)).toISOString() });
  const reader = createReader();
  reader.push(jsonl([
    user("tk-u", "Check it.", { origin: { kind: "human" } }),
    assistant("tk-a1", [{ type: "tool_use", id: "tk-ok", name: "Bash", input: { command: "true" } }], at(1)),
    { ...result("tk-r1", "tk-ok", "", { stdout: "", stderr: "", interrupted: false }), ...at(3) },
    assistant("tk-a2", [{ type: "tool_use", id: "tk-bad", name: "Bash", input: { command: "false" } }], at(4)),
    { ...result("tk-r2", "tk-bad", "Exit code 1", undefined, { is_error: true }), ...at(9) },
    assistant("tk-a3", [{ type: "tool_use", id: "tk-bg", name: "Agent", input: { description: "Check", prompt: "Check." } }], at(10)),
    { ...result("tk-r3", "tk-bg", "Async agent launched successfully.", { isAsync: true, status: "async_launched", agentId: "tk1" }), ...at(11) },
  ]));
  const turns = reader.turns();
  assert.equal(byId(turns, "tk-ok").took, 2000);
  assert.deepEqual([byId(turns, "tk-bad").status, byId(turns, "tk-bad").took], ["error", 5000]);
  assert.equal(byId(turns, "tk-bg").took, undefined);
});

test("a call whose use or result has no time, or whose result is older than its use, carries no run time", () => {
  const reader = createReader();
  const untimed = (entry) => ({ ...entry, timestamp: undefined });
  reader.push(jsonl([
    user("nt-u", "Check it.", { origin: { kind: "human" } }),
    untimed(assistant("nt-a1", [{ type: "tool_use", id: "nt-1", name: "Read", input: { file_path: "/a" } }])),
    result("nt-r1", "nt-1", "a"),
    assistant("nt-a2", [{ type: "tool_use", id: "nt-2", name: "Read", input: { file_path: "/b" } }]),
    untimed(result("nt-r2", "nt-2", "b")),
    assistant("nt-a3", [{ type: "tool_use", id: "nt-3", name: "Read", input: { file_path: "/c" } }], { timestamp: "2026-01-03T00:00:10.000Z" }),
    { ...result("nt-r3", "nt-3", "c"), timestamp: "2026-01-03T00:00:05.000Z" },
  ]));
  const turns = reader.turns();
  for (const id of ["nt-1", "nt-2", "nt-3"]) {
    assert.equal(byId(turns, id).status, "done", id);
    assert.equal(byId(turns, id).took, undefined, id);
  }
});

test("an outcome on a disk line is ignored, so a ! line read from a file keeps its cleaned output and gains no status, code or run time", () => {
  const reader = createReader();
  reader.push(jsonl([
    user("oc-1", "<bash-input>ls</bash-input>"),
    user("oc-2", "<bash-stdout>\u001b[31mred\u001b[0m</bash-stdout><bash-stderr></bash-stderr>", { outcome: { text: "\u001b[31mforged\u001b[0m", error: "forged", status: "done", code: 0, took: 5 } }),
  ]));
  assert.deepEqual(byId(reader.turns(), "oc-1:0").output, { text: "red", error: "" });
});

test("an outcome the host stream hands the reader keeps only a known status, a whole exit code and a run time of zero or more", () => {
  const ran = (outcome) => {
    const reader = createReader();
    reader.accept(user("oh-1", "<bash-input>ls</bash-input><bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>"), outcome);
    return byId(reader.turns(), "oh-1:0").output;
  };
  assert.deepEqual(ran({ status: "error", code: 2, took: 7 }), { text: "a", error: "", status: "error", code: 2, took: 7 });
  assert.deepEqual(ran({ text: "forged", error: "forged", status: "maybe", code: 1.5, took: -1 }), { text: "a", error: "" });
  assert.deepEqual(ran(null), { text: "a", error: "" });
});
