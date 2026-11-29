import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIRM_MS } from "../mods/agent-chat/dialog.js";
import { awayNow, callDone, showsNow, callItem, freshPermission, headline, lasting, permissionStep, permissionStops, promptBlock, promptOf, readPermission, rowsOf, typePermission } from "../mods/agent-chat/permission.js";
import { BASH_ROWS, permissionPrompt } from "./fixtures/permission.js";

const RULE = "─".repeat(120);
const DASH = "╌".repeat(120);

const cardOf = (extra = {}) => ({ kind: "permission", id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 1, agent_id: null, agent_type: "", tool_name: "Bash", tool_input: { command: "curl --version", description: "Print curl version" }, ...extra });
const docOf = (extra = {}) => ({ protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 5, tool_name: "Bash", tool_input: { command: "ls" }, ...extra });

function ioFor(sim, extra = {}) {
  let clock = 0;
  return {
    hc: sim.hc,
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    alive: () => true,
    call: async () => (sim.result ? { decision: sim.result.decision, result: "ok" } : null),
    ...extra,
  };
}

const shownOf = (sim, card = cardOf()) => promptOf(card, sim.got(), sim.screen()).prompt;
const keysSent = (sim) => sim.calls.filter(([cmd, , key]) => cmd === "send" || (cmd === "keys" && key !== "f12")).map(([cmd, , ...rest]) => (cmd === "send" ? `send:${rest[0]}` : rest[0]));

test("headline builds Herdr's status message for each measured tool, and null for any other", () => {
  assert.equal(headline("Bash", { command: "touch m1.txt\n  touch m2.txt\n" }), "approve Bash: touch m1.txt touch m2.txt");
  assert.equal(headline("Write", { file_path: "/p/notes.txt" }), "approve Write: /p/notes.txt");
  assert.equal(headline("Edit", { file_path: "/p/notes.txt" }), "approve Update: /p/notes.txt");
  assert.equal(headline("mcp__probe__ping", { word: "zebra" }), "approve probe - ping (MCP)");
  assert.equal(headline("WebFetch", { url: "https://x" }), null);
  assert.equal(headline("Bash", { command: "  \n" }), null);
  assert.equal(headline("Write", {}), null);
});

test("readPermission takes a well-formed permission of its own terminal, and refuses AskUserQuestion, another terminal and bad fields", () => {
  assert.deepEqual(readPermission(docOf({ agent_id: "a7cc", agent_type: "general-purpose" }), "toolu_1.json", "t1"), {
    kind: "permission", id: "toolu_1", terminal: "t1", session_id: "s-1", asked_at: 5, agent_id: "a7cc", agent_type: "general-purpose", tool_name: "Bash", tool_input: { command: "ls" },
  });
  assert.equal(readPermission(docOf(), "toolu_1.json", "t1").agent_id, null);
  for (const [doc, name, terminal] of [
    [docOf({ tool_name: "AskUserQuestion" }), "toolu_1.json", "t1"],
    [docOf(), "toolu_1.json", "t2"],
    [docOf(), "toolu_2.json", "t1"],
    [docOf({ protocol: 2 }), "toolu_1.json", "t1"],
    [docOf({ agent_id: "../x" }), "toolu_1.json", "t1"],
    [docOf({ tool_input: "ls" }), "toolu_1.json", "t1"],
    [docOf({ session_id: "" }), "toolu_1.json", "t1"],
    [docOf({ asked_at: "now" }), "toolu_1.json", "t1"],
    [null, "toolu_1.json", "t1"],
  ]) assert.equal(readPermission(doc, name, terminal), null);
});

test("promptOf reads the option labels from the screen, with the amend footer, for the call the card holds", () => {
  const sim = permissionPrompt();
  const found = promptOf(cardOf(), sim.got(), sim.screen());
  assert.deepEqual(found.prompt.rows, BASH_ROWS.map((label, at) => ({ n: at + 1, label })));
  assert.equal(found.prompt.amend, true);
  assert.equal(found.prompt.cursor, 1);
});

test("an ask rule shows only Yes and No, and the card reads exactly those", () => {
  const sim = permissionPrompt({ command: "touch c.txt", rows: ["Yes", "No"], rule: "Rule Bash(touch *) from shared project settings says to ask." });
  const card = cardOf({ tool_input: { command: "touch c.txt" } });
  assert.deepEqual(promptOf(card, sim.got(), sim.screen()).prompt.rows, [{ n: 1, label: "Yes" }, { n: 2, label: "No" }]);
});

test("a label wrapped onto a second line is read as one label, and a multi-line command is found inside its box", () => {
  const command = "touch m1.txt\ntouch m2.txt";
  const text = [RULE, " Bash command", " Create two files", DASH, " │ touch m1.txt", " │ touch m2.txt", DASH, " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and always allow access to /Users/me/Developer/project", "      from this project", "   3. No", "", " Esc to cancel · Tab to amend"].join("\n");
  const got = { turn: 3, status: { state: "blocked", kind: "permission", msg: "approve Bash: touch m1.txt touch m2.txt" } };
  const found = promptOf(cardOf({ tool_input: { command } }), got, text);
  assert.equal(found.prompt.rows[1].label, "Yes, and always allow access to /Users/me/Developer/project from this project");
  assert.equal(found.prompt.rows.length, 3);
});

test("the Edit and MCP prompts measured on Claude Code 2.1.332 read with their own options", () => {
  const edit = [RULE, " Edit file", " notes.txt", DASH, " 1 -hello", " 1 +world", DASH, " Do you want to make this edit to notes.txt?", " ❯ 1. Yes", "   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)", "   3. No", "", " Esc to cancel · Tab to amend"].join("\n");
  const editCard = cardOf({ tool_name: "Edit", tool_input: { file_path: "/p/notes.txt", old_string: "hello", new_string: "world" } });
  const found = promptOf(editCard, { turn: 1, status: { state: "blocked", kind: "permission", msg: "approve Update: /p/notes.txt" } }, edit);
  assert.deepEqual(found.prompt.rows.map((row) => row.n), [1, 2, 3]);
  const mcp = [RULE, " Tool use", " probe — Ping Tool: (MCP)", DASH, ' word: "zebra"', DASH, " About the probe — Ping Tool:", " │ Return pong with the given word", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again for probe — Ping commands in /p", "   3. No", "", " Esc to cancel · Tab to amend"].join("\n");
  const mcpCard = cardOf({ tool_name: "mcp__probe__ping", tool_input: { word: "zebra" } });
  assert.equal(promptOf(mcpCard, { turn: 1, status: { state: "blocked", kind: "permission", msg: "approve probe - ping (MCP)" } }, mcp).prompt.rows[1].label, "Yes, and don't ask again for probe — Ping commands in /p");
  assert.match(promptOf({ ...mcpCard, tool_input: { word: "yak" } }, { turn: 1, status: { state: "blocked", kind: "permission", msg: "approve probe - ping (MCP)" } }, mcp).why, /another call/);
});

test("promptOf refuses a status, a screen or an agent that does not match the card", () => {
  const sim = permissionPrompt();
  const card = cardOf();
  assert.match(promptOf(card, { ...sim.got(), status: { state: "blocked", kind: "question", msg: "answer: x" } }, sim.screen()).why, /not waiting on a permission/);
  assert.match(promptOf(card, { ...sim.got(), status: { state: "blocked", kind: "permission", msg: "approve Bash: ls" } }, sim.screen()).why, /another prompt/);
  assert.match(promptOf(card, sim.got(), "❯ nothing here").why, /not on screen/);
  assert.match(promptOf(cardOf({ tool_name: "WebFetch", tool_input: { url: "u" } }), sim.got(), sim.screen()).why, /cannot check a WebFetch prompt/);
  assert.match(promptOf(cardOf({ agent_id: "a1", agent_type: "general-purpose" }), sim.got(), sim.screen()).why, /another agent/);
  const sub = permissionPrompt({ agent: "general-purpose" });
  assert.ok(promptOf(cardOf({ agent_id: "a1", agent_type: "general-purpose" }), sub.got(), sub.screen()).prompt);
  assert.match(promptOf(cardOf({ agent_id: "a1", agent_type: "Explore" }), sub.got(), sub.screen()).why, /another agent/);
  assert.match(promptOf(card, sub.got(), sub.screen()).why, /another agent/);
});

test("the AskUserQuestion dialog is no permission prompt to the card", () => {
  const ask = [RULE, " ☐ Pick", "Pick?", "❯ 1. A", "     a", "  2. B", "  3. Type something.", RULE, "  4. Chat about this", "Enter to select · ↑/↓ to navigate · Esc to cancel"].join("\n");
  const got = { turn: 1, status: { state: "blocked", kind: "permission", msg: "approve Bash: curl --version" } };
  assert.equal(promptBlock(ask).length, 3);
  assert.deepEqual(rowsOf(promptBlock(ask)), []);
  assert.match(promptOf(cardOf(), got, ask).why, /asks nothing/);
});

test("options that save a rule or change the permission mode carry a warning, and the plain answers none", () => {
  assert.match(lasting("Yes, and don’t ask again for: curl *"), /Saves a permission rule/);
  assert.match(lasting("Yes, and don't ask again for probe — Ping commands in /p"), /Saves a permission rule/);
  assert.match(lasting("Yes, and always allow access to /p from this project"), /Saves a permission rule/);
  assert.match(lasting("Yes, and switch to auto mode · auto mode handles these prompts for you"), /Changes the permission mode, so/);
  assert.match(lasting("Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)"), /rest of this session/);
  for (const label of ["Yes", "No", "Yes, and tell Claude what to do next"]) assert.equal(lasting(label), null);
});

test("the card's stops are each option, a note row after Yes and after No when the prompt can amend, and the terminal button", () => {
  const prompt = { rows: [{ n: 1, label: "Yes" }, { n: 2, label: "Yes, and don’t ask again" }, { n: 3, label: "No" }], amend: true };
  assert.deepEqual(permissionStops(prompt), [{ row: 1 }, { row: 1, amend: "yes" }, { row: 2 }, { row: 3 }, { row: 3, amend: "no" }, { back: true }]);
  assert.deepEqual(permissionStops({ ...prompt, amend: false }), [{ row: 1 }, { row: 2 }, { row: 3 }, { back: true }]);
  assert.deepEqual(permissionStops(null), [{ back: true }]);
});

test("permissionStep picks an option, types a note, leaves for the terminal, and does nothing while it types or after a stop", () => {
  const prompt = { rows: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }], amend: true };
  const state = { ...freshPermission(), prompt };
  assert.equal(permissionStep(state, "choose").effect, "pick");
  assert.equal(permissionStep({ ...state, cursor: 1 }, "toggle").effect, "type");
  assert.equal(permissionStep({ ...state, cursor: 4 }, "choose").effect, "back");
  assert.equal(permissionStep(state, "next").state.cursor, 1);
  assert.equal(permissionStep(state, "last").state.cursor, 4);
  assert.equal(permissionStep(state, "feed").effect, "feed");
  assert.equal(permissionStep({ ...state, sending: true }, "choose").effect, null);
  const stopped = { ...state, stopped: { typed: false, why: "x" } };
  assert.deepEqual(permissionStops(prompt, stopped.stopped), [{ back: true }], "a stopped card hides its rows, so only Answer in terminal is a stop");
  for (const action of ["next", "prev", "first", "last"]) assert.equal(permissionStep(stopped, action).state.cursor, 0);
  assert.equal(permissionStep(stopped, "choose").effect, "back");
  assert.equal(permissionStep({ ...stopped, cursor: 4 }, "choose").effect, "back");
});

test("an option is its digit, sent right after the barrier, the screen and the status, and Claude receives it", async () => {
  const sim = permissionPrompt();
  const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 2 });
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["2"]);
  assert.equal(sim.result.label, BASH_ROWS[1]);
  assert.deepEqual(sim.calls.map((args) => args.slice(0, 3).join(" ")), ["get t1 --json", "read t1 --json", "keys t1 f12", "read t1 --json", "get t1 --json", "keys t1 2"]);
  assert.ok(sim.calls.every((args) => args[1] === "t1"));
});

test("a run that ends while the guard's status check waits sends no key once that check returns", async () => {
  const sim = permissionPrompt();
  let live = true;
  let release;
  const gate = new Promise((r) => { release = r; });
  const hc = async (args) => {
    if (args[0] === "get" && sim.calls.some(([cmd, , key]) => cmd === "keys" && key === "f12")) {
      const out = sim.hc(args);
      await gate;
      return out;
    }
    return sim.hc(args);
  };
  const running = typePermission(ioFor(sim, { hc, alive: () => live }), "t1", cardOf(), shownOf(sim), { row: 2 });
  await new Promise((r) => setTimeout(r, 20));
  live = false;
  release();
  const out = await running;
  assert.deepEqual([out.ok, out.typed, out.why], [false, false, "the panel closed"]);
  assert.deepEqual(sim.calls.map((args) => args.slice(0, 3).join(" ")), ["get t1 --json", "read t1 --json", "keys t1 f12", "read t1 --json", "get t1 --json"]);
  assert.deepEqual(keysSent(sim), []);
});

test("Yes with a note presses Tab on Yes, waits for the note row, and pastes the note with send --force", async () => {
  const sim = permissionPrompt();
  const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 1, amend: "yes", text: "then reply DONE" });
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["tab", "send:then reply DONE"]);
  assert.deepEqual([sim.result.row, sim.result.text, sim.result.decision], [1, "then reply DONE", "accept"]);
  assert.deepEqual(sim.calls.find(([cmd]) => cmd === "send"), ["send", "t1", "then reply DONE", "--force", "--json"]);
});

test("No with a note moves down to No one row at a time, presses Tab, and pastes the note, and Claude rejects the call", async () => {
  const sim = permissionPrompt();
  const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 4, amend: "no", text: "use git status instead" });
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(keysSent(sim), ["down", "down", "down", "tab", "send:use git status instead"]);
  assert.deepEqual([sim.result.row, sim.result.decision], [4, "reject"]);
});

test("nothing is typed when the pre-check fails", async (t) => {
  const cases = [
    ["the status names another call", (sim) => { sim.msg = "approve Bash: ls"; }, /another prompt/],
    ["the cursor moved in the terminal", (sim) => { sim.cursor = 2; }, /cursor has moved/],
    ["the options differ from the card", (sim) => { sim.rows[1] = "Yes, and don’t ask again for: curl --version"; }, /differ from the card/],
    ["the prompt already holds a note", (sim) => { sim.amended = 1; sim.rows[0] = "Yes, and tell Claude what to do next"; }, /differ from the card|already holds a note/],
    ["the terminal is not blocked", (sim) => { sim.state = "working"; }, /not waiting on a permission/],
  ];
  for (const [name, spoil, why] of cases) {
    await t.test(name, async () => {
      const sim = permissionPrompt();
      const shown = shownOf(sim);
      spoil(sim);
      const out = await typePermission(ioFor(sim), "t1", cardOf(), shown, { row: 1 });
      assert.equal(out.ok, false);
      assert.equal(out.typed, false);
      assert.match(out.why, why);
      assert.deepEqual(keysSent(sim), []);
      assert.equal(sim.calls.some(([cmd, , key]) => cmd === "keys" && key === "f12"), false);
    });
  }
});

test("a sub-agent's card types only into that agent's prompt", async () => {
  const sim = permissionPrompt({ agent: "general-purpose" });
  const sub = cardOf({ agent_id: "a7cc", agent_type: "general-purpose" });
  assert.deepEqual(await typePermission(ioFor(sim), "t1", sub, shownOf(sim, sub), { row: 1 }), { ok: true });
  const main = permissionPrompt({ agent: "general-purpose" });
  const out = await typePermission(ioFor(main), "t1", cardOf(), shownOf(main, sub), { row: 1 });
  assert.deepEqual([out.typed, keysSent(main)], [false, []]);
  assert.match(out.why, /another agent/);
});

test("a screen that changes after the barrier stops the key before it goes in", async () => {
  const sim = permissionPrompt();
  sim.before.push((args, s) => { if (args[0] === "keys" && args[2] === "f12") s.cursor = 3; });
  const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 1 });
  assert.deepEqual(out, { ok: false, typed: false, why: "the prompt changed on screen" });
  assert.deepEqual(keysSent(sim), []);
});

test("a prompt answered in the terminal during the guard stops the card with nothing typed", async () => {
  const sim = permissionPrompt();
  sim.before.push((args, s) => { if (args[0] === "keys" && args[2] === "f12") { s.state = "working"; s.turn += 1; } });
  const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 1 });
  assert.equal(out.typed, false);
  assert.match(out.why, /another turn/);
});

test("a note with a line break, a leading dash or no text types nothing", async () => {
  for (const text of ["two\nlines", "-rf", "   "]) {
    const sim = permissionPrompt();
    const out = await typePermission(ioFor(sim), "t1", cardOf(), shownOf(sim), { row: 1, amend: "yes", text });
    assert.equal(out.typed, false);
    assert.deepEqual(sim.calls, []);
  }
});

test("the post-check needs Claude's matching decision, or the prompt gone from the terminal", async () => {
  const wrong = permissionPrompt();
  const out = await typePermission(ioFor(wrong, { call: async () => ({ decision: "reject", result: "" }) }), "t1", cardOf(), shownOf(wrong), { row: 1 });
  assert.deepEqual(out, { ok: false, typed: true, why: "Claude received a different answer than the card's" });

  const gone = permissionPrompt();
  assert.deepEqual(await typePermission(ioFor(gone, { call: async () => null }), "t1", cardOf(), shownOf(gone), { row: 1 }), { ok: true });

  const stuck = permissionPrompt();
  stuck.drop = (name) => name === "1";
  let clock = 0;
  const io = ioFor(stuck, { call: async () => null, now: () => clock, sleep: async (ms) => { clock += ms; } });
  const late = await typePermission(io, "t1", cardOf(), shownOf(stuck), { row: 1 });
  assert.deepEqual(late, { ok: false, typed: true, why: "Claude did not confirm the answer in time" });
  assert.ok(clock >= CONFIRM_MS);
});

test("callItem finds a call's transcript row at any depth, and callDone only once it has a result", () => {
  const turns = [{ items: [{ kind: "agent", id: "toolu_a", transcript: [{ kind: "tool", id: "toolu_1", status: "running", result: null }] }] }];
  assert.equal(callItem(turns, "toolu_1").id, "toolu_1");
  assert.equal(callDone(turns, "toolu_1"), false);
  turns[0].items[0].transcript[0].result = "";
  assert.equal(callDone(turns, "toolu_1"), true);
  assert.equal(callItem([{ items: [{ kind: "question", id: "toolu_1" }] }], "toolu_1"), null);
  assert.equal(callDone(null, "toolu_1"), false);
});

test("a card counts as away once its seen prompt leaves the screen, or when nothing blocks the terminal well after the ask, and never on an unreadable status", () => {
  const card = cardOf({ asked_at: 1000 });
  const seen = { ...freshPermission(), prompt: { rows: [], amend: false } };
  const mine = { turn: 1, status: { state: "blocked", kind: "permission", msg: "approve Bash: curl --version" } };
  const other = { turn: 2, status: { state: "blocked", kind: "permission", msg: "approve Bash: ls" } };
  const free = { turn: 3, status: { state: "working" } };
  assert.equal(awayNow(card, seen, mine, 2000), false);
  assert.equal(awayNow(card, seen, other, 2000), true);
  assert.equal(awayNow(card, seen, free, 2000), true);
  assert.equal(awayNow(card, seen, null, 2000), false);
  assert.equal(awayNow(card, freshPermission(), other, 99000), false);
  assert.equal(awayNow(card, freshPermission(), free, 2000), false);
  assert.equal(awayNow(card, freshPermission(), free, 7000), true);
});

test("showsNow is true only while Herdr reports this card's prompt, or any permission prompt for a tool the card cannot check", () => {
  const blocked = (msg) => ({ turn: 1, status: { state: "blocked", kind: "permission", msg } });
  assert.equal(showsNow(cardOf(), blocked("approve Bash: curl --version")), true);
  assert.equal(showsNow(cardOf(), blocked("approve Bash: ls")), false);
  assert.equal(showsNow(cardOf(), { turn: 1, status: { state: "working" } }), false);
  assert.equal(showsNow(cardOf(), null), false);
  const web = cardOf({ tool_name: "WebFetch", tool_input: { url: "u" } });
  assert.equal(showsNow(web, blocked("approve WebFetch: u")), true);
  assert.equal(showsNow(web, { turn: 1, status: { state: "blocked", kind: "question", msg: "answer: x" } }), false);
});
