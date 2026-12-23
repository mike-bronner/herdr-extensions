import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NOTE_BYTES, SHOWN_CHARS, SHOWN_LINES, SHOWN_RULES, SHOWN_WIDTH, approvalStep, approvalStops, denyWhy, freshApproval, savedRules, shownInput, withNote } from "../mods/agent-chat/approval.js";
import { approvalCommand, askerOf, cardOf, createRequests } from "../mods/agent-chat/requests.js";

const FROM = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const cmd = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const meta = (n) => ({ id: cmd(n), from: FROM, at: 1795430400000 + n });
const base = (n, id) => ({ protocol: 1, id: cmd(n), from: FROM, at: 1795430400000 + n, cmd: "answer", request_id: id });

const asked = (name) => readFileSync(new URL(`./fixtures/stream/${name}`, import.meta.url), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.msg?.request?.subtype === "can_use_tool").map(({ msg }) => ({
  request_id: msg.request_id, type: "permission", tool_name: msg.request.tool_name, display_name: msg.request.display_name, input: msg.request.input,
  description: msg.request.description ?? null, suggestions: msg.request.permission_suggestions ?? null, blocked_path: msg.request.blocked_path ?? null,
  tool_use_id: msg.request.tool_use_id, parent_tool_use_id: null, agent_id: msg.request.agent_id ?? null, decision_reason_type: msg.request.decision_reason_type ?? null,
}));

const permission = (id, extra = {}) => ({ request_id: id, type: "permission", tool_name: "Bash", input: { command: "ls" }, suggestions: null, tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null, ...extra });
const texts = (card) => card.shown.lines.map(({ mark, text }) => [mark, text]);
const choices = (card) => approvalStops(card).filter((stop) => stop.choice).map((stop) => stop.choice);

test("a recorded Bash permission request reads as an approval card with its command, its description and the rule Always allow saves", () => {
  const [request] = asked("bash.wire.jsonl");
  const card = cardOf(request);
  assert.deepEqual([card.id, card.request_id, card.kind, card.tool_name, card.unreadable, card.always], ["3b931db4-4bc2-43ac-962e-530cf616ed0b", "3b931db4-4bc2-43ac-962e-530cf616ed0b", "permission", "Bash", false, true]);
  assert.deepEqual(texts(card), [["code", "touch allowed-once.txt"], ["text", "Create empty file allowed-once.txt"]]);
  assert.deepEqual(card.rules, ["Bash(touch allowed-once.txt)"], "only the addRules allow suggestion counts, not addDirectories or setMode");
  assert.deepEqual(choices(card), ["allow", "always", "deny", "stop"]);
});

test("a recorded sub-agent permission request names the asking agent and the rule for the part that needs asking", () => {
  const [request] = asked("subagent.wire.jsonl");
  const card = cardOf({ ...request, parent_tool_use_id: "toolu_agent" });
  assert.equal(card.agent_id, "a910a979ded2e5a28");
  assert.deepEqual(card.rules, ["Bash(xxd)"]);
  assert.deepEqual(askerOf(card, [{ agentId: "a910a979ded2e5a28", type: "general-purpose", description: "Count lines" }]), { type: "general-purpose", description: "Count lines" });
});

test("a request with no addRules allow suggestion offers no Always allow", () => {
  const cases = [
    permission("none"),
    permission("empty", { suggestions: [] }),
    permission("mode", { suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] }),
    permission("deny-rule", { suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls" }], behavior: "deny", destination: "localSettings" }] }),
    permission("junk", { suggestions: "addRules" }),
  ];
  for (const entry of cases) {
    const card = cardOf(entry);
    assert.deepEqual([card.always, card.rules], [false, []], entry.request_id);
    assert.deepEqual(choices(card), ["allow", "deny", "stop"], entry.request_id);
  }
  const bare = cardOf(permission("bare", { suggestions: [{ type: "addRules", rules: [{ toolName: "WebSearch" }], behavior: "allow", destination: "localSettings" }] }));
  assert.deepEqual([bare.always, bare.rules], [true, ["WebSearch"]], "a rule with no content reads as the tool name, as the host writes it");
});

test("a stub, a dropped line and an input that is not an object read as unreadable, still offer Allow once and Deny, and never Always allow", () => {
  const rule = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls" }], behavior: "allow", destination: "localSettings" }];
  const cases = [
    { request_id: "s1", type: "permission", tool_name: "Bash", tool_use_id: "toolu_s1", agent_id: null, seq: 9, stub: true },
    permission("d1", { input: undefined, suggestions: undefined, dropped: true }),
    permission("d2", { dropped: true, suggestions: rule }),
    permission("m1", { input: "ls", suggestions: rule }),
  ];
  for (const entry of cases) {
    const card = cardOf(entry);
    assert.deepEqual([card.unreadable, card.shown, card.always, card.tool_name], [true, null, false, "Bash"], entry.request_id);
    assert.deepEqual(choices(card), ["allow", "deny", "stop"], entry.request_id);
  }
  const cut = cardOf(permission("c1", { input: { command: "x".repeat(40) }, cut: ["input.command"] }));
  assert.equal(cut.unreadable, false, "a cut command still shows its first part, which the bound would cut anyway");
});

test("an edit shows its file path and the removed and added lines, a write its path and content, and a multi-edit each edit", () => {
  assert.deepEqual(shownInput("Edit", { file_path: "/p/a.js", old_string: "one\ntwo", new_string: "three" }).lines.map(({ mark, text }) => [mark, text]), [["path", "/p/a.js"], ["del", "one"], ["del", "two"], ["add", "three"]]);
  assert.deepEqual(shownInput("Edit", { file_path: "/p/a.js", old_string: "a", new_string: "b", replace_all: true }).lines.map(({ mark }) => mark), ["path", "del", "add", "text"]);
  assert.deepEqual(shownInput("Write", { file_path: "/p/b.md", content: "# B\nbody" }).lines.map(({ mark, text }) => [mark, text]), [["path", "/p/b.md"], ["add", "# B"], ["add", "body"]]);
  assert.deepEqual(shownInput("MultiEdit", { file_path: "/p/c.js", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] }).lines.map(({ mark, text }) => [mark, text]), [["path", "/p/c.js"], ["del", "a"], ["add", "b"], ["del", "c"], ["add", "d"]]);
  assert.deepEqual(shownInput("mcp__docs__search", { query: "hooks", limit: 5 }).lines.map(({ mark, text }) => [mark, text]), [["code", "query: hooks"], ["code", "limit: 5"]]);
  assert.equal(shownInput("Bash", null), null);
});

test("an edit, a write and a command from a CRLF file show one line per line of the file, with no added blank line", () => {
  assert.deepEqual(texts({ shown: shownInput("Edit", { file_path: "/p/a.js", old_string: "one\r\ntwo\r\n", new_string: "uno\r\n\r\ndos" }) }), [["path", "/p/a.js"], ["del", "one"], ["del", "two"], ["del", ""], ["add", "uno"], ["add", ""], ["add", "dos"]]);
  assert.deepEqual(texts({ shown: shownInput("Write", { file_path: "/p/b.md", content: "# B\r\nbody\rold mac\n  last  " }) }), [["path", "/p/b.md"], ["add", "# B"], ["add", "body"], ["add", "old mac"], ["add", "  last  "]]);
  assert.deepEqual(texts({ shown: shownInput("Bash", { command: "a \\\r\n  b" }) }), [["code", "a \\"], ["code", "  b"]]);
});

test("the shown input stays within its line, width and character bounds however large the input, and says when it cut", () => {
  const lines = shownInput("Bash", { command: Array.from({ length: 500 }, (_v, n) => `echo ${n}`).join("\n") });
  assert.deepEqual([lines.lines.length, lines.cut], [SHOWN_LINES, true]);
  const wide = shownInput("Bash", { command: "y".repeat(100000) });
  assert.deepEqual([wide.lines.length, wide.lines[0].text.length, wide.cut], [1, SHOWN_WIDTH, true]);
  const many = shownInput("Write", { file_path: "/p/big", content: Array.from({ length: 20 }, () => "z".repeat(1500)).join("\n") });
  assert.ok(many.lines.reduce((sum, line) => sum + line.text.length, 0) <= SHOWN_CHARS);
  assert.equal(many.cut, true);
  const exact = shownInput("Bash", { command: Array.from({ length: SHOWN_LINES - 1 }, () => "ok").join("\n"), description: "fits" });
  assert.deepEqual([exact.lines.length, exact.cut], [SHOWN_LINES, false], "an input that fits exactly is not marked cut");
  const emoji = shownInput("Bash", { command: `${"a".repeat(SHOWN_WIDTH - 1)}😀` });
  assert.equal(emoji.lines[0].text, "a".repeat(SHOWN_WIDTH - 1), "the cut never splits a character");
});

test("a Bash input shows every key the host allows with, after its command and description, so a sandbox bypass is never hidden", () => {
  const shown = shownInput("Bash", { command: "ls", description: "List files", dangerouslyDisableSandbox: true, timeout: 600000, run_in_background: false });
  assert.deepEqual(shown.lines.map(({ mark, text }) => [mark, text]), [["code", "ls"], ["text", "List files"], ["code", "dangerouslyDisableSandbox: true"], ["code", "timeout: 600000"], ["code", "run_in_background: false"]]);
  assert.equal(shown.cut, false);
  const odd = shownInput("Bash", { command: "ls", description: 7 });
  assert.deepEqual(odd.lines.map(({ text }) => text), ["ls", "description: 7"], "a description that is not text shows as a key");
});

test("an edit, a multi-edit and a write show every key they do not draw as lines, and a multi-edit's odd edit shows raw", () => {
  const lines = (tool, input) => shownInput(tool, input).lines.map(({ mark, text }) => [mark, text]);
  assert.deepEqual(lines("Edit", { file_path: "/p/a.js", old_string: "a", new_string: "b", replace_all: false, extra: { x: 1 } }), [["path", "/p/a.js"], ["del", "a"], ["add", "b"], ["code", "extra: {\"x\":1}"]]);
  assert.deepEqual(lines("Edit", { file_path: "/p/a.js", notebook_path: "/p/n.ipynb", old_string: "a", new_string: "b", replace_all: "yes" }), [["path", "/p/a.js"], ["del", "a"], ["add", "b"], ["code", "notebook_path: /p/n.ipynb"], ["code", "replace_all: yes"]]);
  const multi = lines("MultiEdit", { file_path: "/p/c.js", edits: [{ old_string: "a", new_string: "b", replace_all: true, why: "x" }, "raw"], mode: 1 });
  assert.deepEqual(multi.map(([mark, text]) => (mark === "text" ? [mark] : [mark, text])), [["path", "/p/c.js"], ["del", "a"], ["add", "b"], ["text"], ["code", "why: x"], ["code", "raw"], ["code", "mode: 1"]]);
  assert.deepEqual(lines("MultiEdit", { file_path: "/p/c.js", edits: "none" }), [["code", "file_path: /p/c.js"], ["code", "edits: none"]], "edits that are not a list show every key");
  assert.deepEqual(lines("Write", { file_path: "/p/b.md", content: "x", mode: "0755" }), [["path", "/p/b.md"], ["add", "x"], ["code", "mode: 0755"]]);
  assert.deepEqual(lines("Write", { file_path: "/p/b.md", content: 5 }), [["code", "file_path: /p/b.md"], ["code", "content: 5"]]);
});

test("the extra keys stay within the same bounds and the card says when they are cut", () => {
  const wide = shownInput("Bash", { command: "c".repeat(SHOWN_CHARS), dangerouslyDisableSandbox: true });
  assert.deepEqual([wide.lines.map(({ text }) => text.length), wide.lines[1].text, wide.cut], [[SHOWN_WIDTH, 31], "dangerouslyDisableSandbox: true", true], "a wide command is cut and the key after it still shows");
  const full = shownInput("Bash", { command: Array.from({ length: 3 }, () => "c".repeat(SHOWN_WIDTH)).join("\n"), dangerouslyDisableSandbox: true });
  assert.deepEqual([full.lines.length, full.cut], [3, true], "a key past the character bound is cut, and the card says so");
});

test("the cut never leaves half a character, and a line that ends in a lone high surrogate keeps it", () => {
  const lone = shownInput("Bash", { command: "abc\ud83d" });
  assert.deepEqual([lone.lines[0].text, lone.cut], ["abc\ud83d", false]);
  const filler = (n) => Array.from({ length: 3 }, (_v, i) => (i < 2 ? "f".repeat(SHOWN_WIDTH) : "f".repeat(n - 2 * SHOWN_WIDTH))).join("\n");
  const edge = shownInput("Bash", { command: `${filler(SHOWN_CHARS - 1)}\n😀 and more` });
  assert.equal(edge.cut, true);
  assert.ok(edge.lines.every((line) => !/[\ud800-\udbff]$/.test(line.text)), "no line ends in a lone surrogate");
  assert.equal(edge.lines.reduce((sum, line) => sum + line.text.length, 0), SHOWN_CHARS - 1);
  const exact = shownInput("Bash", { command: filler(SHOWN_CHARS) });
  assert.deepEqual([exact.lines.reduce((sum, line) => sum + line.text.length, 0), exact.cut], [SHOWN_CHARS, false]);
});

test("the rule list shows what the host saves: unreadable rules raw, long rules marked cut, and a bounded list with a count of the rest", () => {
  const allow = (rules) => [{ type: "addRules", rules, behavior: "allow", destination: "localSettings" }];
  assert.deepEqual(savedRules(allow([null, {}])), { always: true, rules: ["null", "{}"], more: 0 });
  assert.deepEqual(savedRules(allow([{ toolName: "Bash", ruleContent: 3 }])).rules, ["{\"toolName\":\"Bash\",\"ruleContent\":3}"]);
  assert.deepEqual(savedRules([{ type: "addRules", rules: "Bash", behavior: "allow" }]).rules, ['"Bash"'], "rules that are not a list show raw");
  assert.deepEqual(savedRules([{ type: "addRules", behavior: "allow" }, ...allow([{ toolName: "Bash", ruleContent: "ls" }])]), { always: true, rules: ["Bash(ls)"], more: 0 }, "a suggestion with no rules key lists nothing, as the host's answered.rules does");
  const long = savedRules(allow([{ toolName: "Bash", ruleContent: "r".repeat(SHOWN_WIDTH) }])).rules[0];
  assert.deepEqual([long.length, long.endsWith("…"), long.startsWith("Bash(rrr")], [SHOWN_WIDTH + 1, true, true]);
  const fits = savedRules(allow([{ toolName: "B", ruleContent: "r".repeat(SHOWN_WIDTH - 3) }])).rules[0];
  assert.equal(fits.length, SHOWN_WIDTH, "a rule at the width is not marked");
  const many = savedRules(allow(Array.from({ length: SHOWN_RULES + 3 }, (_v, n) => ({ toolName: `T${n}` }))));
  assert.deepEqual([many.rules.length, many.rules.at(-1), many.more], [SHOWN_RULES, `T${SHOWN_RULES - 1}`, 3]);
});

test("Allow once, Always allow, Deny and Deny and stop build the host's answer commands", () => {
  const card = cardOf(asked("bash.wire.jsonl")[2]);
  const id = card.request_id;
  assert.deepEqual(approvalCommand(card, "allow", "", meta(1)), { ...base(1, id), behavior: "allow" });
  assert.deepEqual(approvalCommand(card, "always", "ignored", meta(2)), { ...base(2, id), behavior: "allow", always: true });
  assert.deepEqual(approvalCommand(card, "deny", "", meta(3)), { ...base(3, id), behavior: "deny" });
  assert.deepEqual(approvalCommand(card, "deny", "  Use a temp folder.  ", meta(4)), { ...base(4, id), behavior: "deny", message: "Use a temp folder." });
  assert.deepEqual(approvalCommand(card, "stop", " \n ", meta(5)), { ...base(5, id), behavior: "deny", interrupt: true });
  assert.deepEqual(approvalCommand(card, "stop", "Stop here.", meta(6)), { ...base(6, id), behavior: "deny", message: "Stop here.", interrupt: true });
  assert.deepEqual(approvalCommand(card, "other", "", meta(7)), { ...base(7, id), behavior: "deny" }, "an unknown choice denies");
});

test("the card's keys move between its stops, open the note on the note row, and choose an answer elsewhere", () => {
  const card = cardOf(asked("bash.wire.jsonl")[0]);
  let state = freshApproval();
  assert.deepEqual(approvalStep(card, state, "choose").effect, "allow");
  state = approvalStep(card, state, "next").state;
  assert.deepEqual(approvalStep(card, state, "choose").effect, "always");
  state = approvalStep(card, state, "next").state;
  assert.deepEqual(approvalStep(card, state, "toggle").effect, "type");
  assert.deepEqual(approvalStep(card, approvalStep(card, state, "last").state, "choose").effect, "stop");
  assert.deepEqual(approvalStep(card, { ...state, cursor: 3 }, "choose").effect, "deny");
  assert.deepEqual(approvalStep(card, state, "feed").effect, "feed");
  assert.deepEqual(approvalStep(card, { ...state, sending: true }, "choose"), { state: { ...state, sending: true }, effect: null }, "a card that sends takes no key");
});

test("a deny whose note passes the host's 8 KiB limit sends nothing and says why, while allow still goes and a note at the limit denies", () => {
  const card = cardOf(asked("bash.wire.jsonl")[0]);
  const long = { ...freshApproval(), texts: { deny: "é".repeat(NOTE_BYTES / 2 + 1) } };
  for (const cursor of [3, 4]) {
    const { state, effect } = approvalStep(card, { ...long, cursor }, "choose");
    assert.deepEqual([effect, Boolean(state.note)], [null, true], `stop ${cursor}`);
  }
  assert.equal(approvalStep(card, { ...long, cursor: 0 }, "choose").effect, "allow");
  assert.equal(approvalStep(card, { ...freshApproval(), texts: { deny: "é".repeat(NOTE_BYTES / 2) }, cursor: 3 }, "choose").effect, "deny");
});

test("the 8 KiB note limit counts the trimmed note: 8192 bytes passes, 8193 is refused, and leading spaces do not count", () => {
  assert.equal(denyWhy("a".repeat(NOTE_BYTES)), null);
  assert.notEqual(denyWhy("a".repeat(NOTE_BYTES + 1)), null);
  assert.equal(denyWhy(`  ${"a".repeat(NOTE_BYTES)}`), null);
});

test("shortening an over-limit note clears the card's limit note, and other notes stay", () => {
  const card = cardOf(asked("bash.wire.jsonl")[0]);
  const over = approvalStep(card, { ...freshApproval(), texts: { deny: "a".repeat(NOTE_BYTES + 1) }, cursor: 3 }, "choose").state;
  assert.ok(over.note);
  assert.equal(withNote(over, "a".repeat(NOTE_BYTES + 2)).note, over.note, "a note still over the limit keeps it");
  assert.deepEqual(withNote(over, "Shorter."), { ...over, texts: { deny: "Shorter." }, note: null });
  const refused = { ...freshApproval(), note: "The host refused this answer (no-rule)." };
  assert.equal(withNote(refused, "x").note, refused.note);
});

test("a permission card goes through the request store as a question card does: it closes on this pane's own answered line and on a cancel", () => {
  const [first, second] = asked("bash.wire.jsonl");
  const store = createRequests();
  store.state({ beat_at: 1, requests: [{ ...first, seq: 3 }, { ...second, seq: 4 }] });
  const command = approvalCommand(store.cards()[0], "always", "", meta(1));
  store.sent(command);
  assert.equal(store.waiting(first.request_id), true);
  assert.deepEqual(store.line({ seq: 5, at: 2, kind: "answered", request_id: first.request_id, behavior: "allow", always: true, rules: ["Bash(touch allowed-once.txt)"], interrupt: false, by: cmd(1) }), [{ request_id: first.request_id, closed: "answered" }]);
  assert.deepEqual(store.line({ seq: 6, at: 3, kind: "cancelled", request_id: second.request_id, reason: "withdrawn" }), [{ request_id: second.request_id, closed: "withdrawn" }]);
  assert.deepEqual(store.cards(), []);
});
