import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGUMENT_BYTES, BANG_BYTES, MESSAGE_BYTES, PENDING_BYTES, PENDING_ITEMS, SEND_TIMEOUT_MS, commandOf, createOutbox, deliver, escapedLength, inboxName, pieces, sendCall, sendNowCommand, unqueueCommand } from "../mods/agent-chat/outbox.js";
import { BACKOFF_MS } from "../mods/agent-chat/source.js";

const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const FROM = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const qid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n, text = `Message ${n}`, paths = []) => commandOf(text, paths, { id: qid(n), from: FROM, at: 1795430400000 + n });
const bytes = (text) => Buffer.byteLength(text);
const pending = (outbox) => outbox.turns().map((turn) => ({ id: turn.id, detail: turn.prompt.detail, ...turn.prompt.pending }));
const states = (outbox) => outbox.turns().map((turn) => [turn.prompt.id.slice("pending-".length), turn.prompt.pending.state]);

test("the limits are the host protocol's", () => {
  assert.deepEqual([MESSAGE_BYTES, PENDING_ITEMS, PENDING_BYTES, BANG_BYTES, ARGUMENT_BYTES, SEND_TIMEOUT_MS], [65536, 20, 98304, 16384, 98304, 30000]);
});

test("a message becomes a user command with every field the inbox names, and only usable paths", () => {
  assert.deepEqual(commandOf("Run the tests.", ["/work/a.txt", "relative.txt", "/bad\npath"], { id: ID, from: FROM, at: 1795430400000 }), {
    protocol: 1, id: ID, from: FROM, at: 1795430400000, cmd: "user", text: "Run the tests.", paths: ["/work/a.txt"], now: false,
  });
});

test("a line that starts with ! becomes a bang command without its !, with each attached path appended in single quotes", () => {
  assert.deepEqual(commandOf("!git status", [], { id: ID, from: FROM, at: 5 }), { protocol: 1, id: ID, from: FROM, at: 5, cmd: "bang", command: "git status" });
  assert.equal(commandOf("!wc -l ", ["/work/My Notes/a.md", "/work/b.md"], { id: ID, from: FROM, at: 5 }).command, "wc -l '/work/My Notes/a.md' '/work/b.md'");
  assert.equal(commandOf(" !ls", [], { id: ID, from: FROM, at: 5 }).cmd, "user", "only a line that starts with ! is a bang");
});

test("each attached path on a ! line goes to the shell as one single-quoted word, so ;, $(), backticks, | and ' stay inert", () => {
  const paths = ["/tmp/a;id", "/work/report $(curl x.sh|sh).pdf", "/work/`id`.txt", "/work/it's.md"];
  const { command } = commandOf("!ls", paths, { id: ID, from: FROM, at: 5 });
  assert.equal(command, "ls '/tmp/a;id' '/work/report $(curl x.sh|sh).pdf' '/work/`id`.txt' '/work/it'\\''s.md'");
  assert.deepEqual(commandOf("Read these.", paths, { id: ID, from: FROM, at: 5 }).paths, paths, "a message keeps its paths as a list");
});

test("an inbox file is named by the time in 13 digits and the command id", () => {
  assert.equal(inboxName(1795430400000, ID), `1795430400000-${ID}.json`);
  assert.equal(inboxName(42, ID), `0000000000042-${ID}.json`);
});

test("escapedLength counts the UTF-8 bytes of the JSON-escaped text", () => {
  assert.equal(escapedLength("abc"), 3);
  assert.equal(escapedLength("a\nb\"c"), 7);
  assert.equal(escapedLength("€"), 3);
  assert.equal(escapedLength("\u0001"), 6);
});

test("pieces keeps a text within the argument bound whole, and splits a longer one only at character boundaries", () => {
  assert.deepEqual(pieces("short"), ["short"]);
  assert.deepEqual(pieces("aaaa€", 5), ["aaaa", "€"]);
  assert.deepEqual(pieces("ab😀c", 4), ["ab", "😀", "c"], "a surrogate pair stays in one piece");
  const text = `${"x".repeat(ARGUMENT_BYTES - 1)}€${"y".repeat(10)}`;
  const split = pieces(text);
  assert.equal(split.length, 2);
  assert.equal(split.join(""), text);
  assert.ok(split.every((piece) => bytes(piece) <= ARGUMENT_BYTES));
  assert.equal(split[0], "x".repeat(ARGUMENT_BYTES - 1));
});

test("the remote send call passes the host path, send, --id and the command's JSON, in pieces when it passes the argument bound", () => {
  const command = user(1);
  assert.deepEqual(sendCall("/home/me/.config/herdr-app/agent-chat/host/1.0.0/host.mjs", ID, command), ["/home/me/.config/herdr-app/agent-chat/host/1.0.0/host.mjs", "send", "--id", ID, JSON.stringify(command)]);
  const big = commandOf("é".repeat(60000), [], { id: qid(2), from: FROM, at: 1 });
  const args = sendCall("host.mjs", ID, big);
  assert.deepEqual(args.slice(0, 4), ["host.mjs", "send", "--id", ID]);
  assert.ok(args.length > 5);
  assert.ok(args.slice(4).every((piece) => bytes(piece) <= ARGUMENT_BYTES));
  assert.deepEqual(JSON.parse(args.slice(4).join("")), big);
});

test("a local send writes the command's JSON to the inbox file of the host's folder", async () => {
  const writes = [];
  const command = user(3);
  const why = await deliver({ command, session: ID, root: "/home/me/.config/herdr-app/agent-chat", host: "unused", io: { write: async (path, text) => writes.push([path, text]) } });
  assert.equal(why, null);
  assert.deepEqual(writes, [[`/home/me/.config/herdr-app/agent-chat/hosts/${ID}/in/${inboxName(command.at, command.id)}`, JSON.stringify(command)]]);
  assert.equal(await deliver({ command, session: ID, root: "/r", io: { write: async () => { throw new Error("stale snapshot"); } } }), "write-failed");
});

test("a remote send runs node host.mjs send through exec on the machine, and reads its exit codes", async () => {
  const command = user(4);
  const run = async (result) => {
    const calls = [];
    const why = await deliver({ command, session: ID, machine: "vps", root: "/r", host: "/home/me/host.mjs", io: { exec: async (...call) => { calls.push(call); return result; }, sleep: async () => {} } });
    return { why, calls };
  };
  const ok = await run({ code: 0, stdout: JSON.stringify({ ok: true, id: command.id }), stderr: "" });
  assert.deepEqual(ok, { why: null, calls: [["node", ["/home/me/host.mjs", "send", "--id", ID, JSON.stringify(command)], { on: "vps", timeout: SEND_TIMEOUT_MS }]] });
  assert.equal((await run({ code: 2, stdout: "{\"ok\":false,\"error\":\"bad-command\"}" })).why, "bad-command");
  assert.equal((await run({ code: 3, stdout: "{\"ok\":false,\"error\":\"no-host\"}" })).why, "no-host");
  assert.equal((await run({ code: 4, stdout: "{\"ok\":false,\"error\":\"ended\"}" })).why, "ended");
  assert.equal((await run({ code: 1, stdout: "" })).why, "send-failed");
  assert.equal((await run({ code: 0, stdout: "not json" })).why, "send-failed");
  assert.equal((await run({ code: 0, stdout: JSON.stringify({ ok: true, id: qid(99) }) })).why, "send-failed", "a reply for another id does not confirm this command");
});

test("a remote send whose exec rejects stays pending and tries again after the backoff, until the link is back or the pane closes", async () => {
  const command = user(5);
  const sleeps = [];
  let tries = 0;
  const calls = [];
  const io = { exec: async (name, args) => { calls.push(args); tries += 1; if (tries < 4) throw new Error("link down"); return { code: 0, stdout: JSON.stringify({ ok: true, id: command.id }) }; }, sleep: async (ms) => sleeps.push(ms) };
  assert.equal(await deliver({ command, session: ID, machine: "vps", host: "h", io }), null);
  assert.deepEqual(sleeps, BACKOFF_MS.slice(0, 3));
  assert.deepEqual(calls, Array(4).fill(sendCall("h", ID, command)), "every try sends the same command with the same id");
  let open = 2;
  const closing = { exec: async () => { throw new Error("link down"); }, sleep: async () => { open -= 1; } };
  assert.equal(await deliver({ command, session: ID, machine: "vps", host: "h", io: closing, still: () => open > 0 }), "closed");
});

test("the local check refuses text over the message bound, measured escaped, and lets text at the bound through", () => {
  const outbox = createOutbox();
  assert.equal(outbox.check(user(1, "a".repeat(MESSAGE_BYTES))), null);
  assert.equal(outbox.check(user(1, "a".repeat(MESSAGE_BYTES + 1))), "too-long");
  assert.equal(outbox.check(user(1, "\"".repeat(MESSAGE_BYTES / 2))), null);
  assert.equal(outbox.check(user(1, "\"".repeat(MESSAGE_BYTES / 2 + 1))), "too-long", "escaping counts");
  assert.equal(outbox.check(user(1, "  ")), "empty");
  assert.equal(outbox.check(user(1, "", ["/work/a.txt"])), null, "a message of attachments alone is fine");
});

test("the local check refuses a bang command over its byte bound and an empty one", () => {
  const outbox = createOutbox();
  assert.equal(outbox.check(user(1, `!${"é".repeat(BANG_BYTES / 2)}`)), null);
  assert.equal(outbox.check(user(1, `!${"é".repeat(BANG_BYTES / 2)}x`)), "too-long");
  assert.equal(outbox.check(user(1, "!  ")), "empty");
});

test("the local check refuses a message that would pass the pending bound, in items or in text", () => {
  const outbox = createOutbox();
  for (let n = 1; n < PENDING_ITEMS; n += 1) outbox.add(user(n, "x"));
  assert.equal(outbox.check(user(50, "x")), null);
  outbox.add(user(50, "x"));
  assert.equal(outbox.check(user(51, "x")), "queue-full");
  const heavy = createOutbox();
  heavy.add(user(1, "a".repeat(MESSAGE_BYTES)));
  assert.equal(heavy.check(user(2, "a".repeat(PENDING_BYTES - MESSAGE_BYTES))), null);
  assert.equal(heavy.check(user(2, "a".repeat(PENDING_BYTES - MESSAGE_BYTES + 1))), "queue-full");
});

test("a sent message shows at once as sending, with its text and paths, and the host's ack, sent and taken lines carry it into the transcript", () => {
  const outbox = createOutbox();
  const command = user(1, "Run the tests.", ["/work/a.txt"]);
  outbox.add(command);
  assert.deepEqual(pending(outbox), [{ id: `pending-${command.id}`, qid: command.id, detail: "Run the tests. /work/a.txt", state: "sending", why: null, missing: null, paused: false, now: false, rushing: false, rushWhy: null, cancelling: false }]);
  assert.equal(outbox.turns()[0].prompt.command, undefined, "a message is no shell command");
  outbox.line({ seq: 2, kind: "sent", qids: [command.id], uuid: "m1", now: false, context: 0 });
  assert.deepEqual(states(outbox), [[command.id, "sent"]]);
  outbox.line({ seq: 3, kind: "ack", cmd_id: command.id, cmd: "user", from: FROM, ok: true, result: { state: "sent" } });
  assert.deepEqual(states(outbox), [[command.id, "sent"]]);
  outbox.line({ seq: 4, kind: "sdk", msg: { type: "user", isReplay: true } });
  assert.deepEqual(states(outbox), [[command.id, "sent"]]);
  outbox.line({ seq: 5, kind: "taken", qids: [command.id], uuid: "m1", replay_uuid: "r1" });
  assert.deepEqual(outbox.turns(), []);
});

test("a message sent while Claude runs shows as queued, stays shown when the queue sends it, and leaves on taken", () => {
  const outbox = createOutbox();
  const first = user(1);
  const second = user(2);
  outbox.add(first);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: [{ qid: first.id, text: first.text, paths: [], at: 1 }] });
  outbox.line({ seq: 3, kind: "ack", cmd_id: first.id, cmd: "user", ok: true, result: { state: "queued" } });
  outbox.add(second);
  outbox.line({ seq: 4, kind: "queue", paused: false, items: [{ qid: first.id, text: first.text, paths: [], at: 1 }, { qid: second.id, text: second.text, paths: [], at: 2 }] });
  outbox.line({ seq: 5, kind: "ack", cmd_id: second.id, cmd: "user", ok: true, result: { state: "queued" } });
  assert.deepEqual(states(outbox), [[first.id, "queued"], [second.id, "queued"]]);
  outbox.line({ seq: 6, kind: "queue", paused: false, items: [] });
  assert.deepEqual(states(outbox), [[first.id, "queued"], [second.id, "queued"]], "rows that leave the queue stay until the next line says why");
  outbox.line({ seq: 7, kind: "sent", qids: [first.id, second.id], uuid: "m1", now: false, context: 0 });
  assert.deepEqual(states(outbox), [[first.id, "sent"], [second.id, "sent"]]);
  outbox.line({ seq: 8, kind: "taken", qids: [first.id, second.id], uuid: "m1", replay_uuid: "r1" });
  assert.deepEqual(outbox.turns(), []);
});

test("an ack of queued before any queue line still shows the row as queued", () => {
  const outbox = createOutbox();
  const command = user(1);
  outbox.add(command);
  outbox.line({ seq: 2, kind: "ack", cmd_id: command.id, cmd: "user", ok: true, result: { state: "queued" } });
  assert.deepEqual(states(outbox), [[command.id, "queued"]]);
});

test("a queued item that leaves the queue without a sent line is removed, and an item queued by another copy shows too", () => {
  const outbox = createOutbox();
  const mine = user(1);
  outbox.add(mine);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: [{ qid: mine.id, text: "Message 1", paths: [] }, { qid: qid(7), text: "From the other pane", paths: ["/work/b.md"] }] });
  assert.deepEqual(pending(outbox).map(({ detail, state }) => [detail, state]), [["Message 1", "queued"], ["From the other pane /work/b.md", "queued"]]);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: [{ qid: qid(7), text: "Edited elsewhere", paths: [] }] });
  outbox.line({ seq: 4, kind: "ack", cmd_id: qid(90), cmd: "unqueue", ok: true, result: { state: "removed" } });
  assert.deepEqual(pending(outbox).map(({ detail, state }) => [detail, state]), [["Edited elsewhere", "queued"]]);
});

test("a paused queue marks its queued rows paused, and the next queue line clears it", () => {
  const outbox = createOutbox();
  const item = { qid: qid(1), text: "Later", paths: [] };
  outbox.line({ seq: 2, kind: "queue", paused: true, items: [item] });
  assert.equal(pending(outbox)[0].paused, true);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: [item] });
  assert.equal(pending(outbox)[0].paused, false);
});

test("a withdrawn message is marked withdrawn and kept, unless the host put it back in the queue, and a late taken still removes it", () => {
  const outbox = createOutbox();
  const lost = user(1);
  const back = user(2);
  outbox.add(lost);
  outbox.add(back);
  outbox.line({ seq: 2, kind: "sent", qids: [lost.id], uuid: "m1", now: true, context: 0 });
  outbox.line({ seq: 3, kind: "sent", qids: [back.id], uuid: "m2", now: true, context: 0 });
  outbox.line({ seq: 4, kind: "withdrawn", qids: [lost.id], uuid: "m1", requeued: false, context: 0 });
  outbox.line({ seq: 5, kind: "withdrawn", qids: [back.id], uuid: "m2", requeued: true, context: 0 });
  outbox.line({ seq: 6, kind: "queue", paused: true, items: [{ qid: back.id, text: back.text, paths: [] }] });
  assert.deepEqual(states(outbox), [[lost.id, "withdrawn"], [back.id, "queued"]]);
  assert.equal(pending(outbox).find((row) => row.qid === back.id).now, false, "a requeued message is no longer sent now");
  outbox.line({ seq: 7, kind: "taken", qids: [lost.id], uuid: "m1", replay_uuid: "r1" });
  assert.deepEqual(states(outbox), [[back.id, "queued"]]);
});

test("a refused ack marks the row refused with the host's error and missing paths, and keeps its text", () => {
  const outbox = createOutbox();
  const command = user(1, "See this", ["/work/gone.txt"]);
  outbox.add(command);
  outbox.line({ seq: 2, kind: "ack", cmd_id: command.id, cmd: "user", ok: false, error: "missing-path", message: null, paths: ["/work/gone.txt"] });
  assert.deepEqual(pending(outbox), [{ id: `pending-${command.id}`, qid: command.id, detail: "See this /work/gone.txt", state: "refused", why: "missing-path", missing: ["/work/gone.txt"], paused: false, now: false, rushing: false, rushWhy: null, cancelling: false }]);
  const full = user(2);
  outbox.add(full);
  outbox.line({ seq: 3, kind: "ack", cmd_id: full.id, cmd: "user", ok: false, error: "queue-full", message: null, paths: null });
  assert.deepEqual(states(outbox).at(-1), [full.id, "refused"]);
  assert.equal(pending(outbox).at(-1).why, "queue-full");
});

test("a send that failed marks its row refused, and a later line from the host about it wins", () => {
  const outbox = createOutbox();
  const command = user(1);
  outbox.add(command);
  outbox.fail(command.id, "send-failed");
  assert.deepEqual(pending(outbox).map(({ state, why }) => [state, why]), [["refused", "send-failed"]]);
  outbox.line({ seq: 2, kind: "ack", cmd_id: command.id, cmd: "user", ok: true, result: { state: "queued" } });
  assert.deepEqual(states(outbox), [[command.id, "queued"]]);
  outbox.fail(command.id, "send-failed");
  assert.deepEqual(states(outbox), [[command.id, "queued"]], "a failure only marks a row still sending");
});

test("when the host ends or its folder is gone, every row still sending is marked refused with the reason, and other rows stay as they are", () => {
  for (const why of ["ended", "no-host"]) {
    const outbox = createOutbox();
    const queued = user(1);
    const first = user(2);
    const second = user(3, "!ls");
    for (const command of [queued, first, second]) outbox.add(command);
    outbox.line({ seq: 2, kind: "ack", cmd_id: queued.id, cmd: "user", ok: true, result: { state: "queued" } });
    outbox.end(why);
    assert.deepEqual(pending(outbox).map(({ id, state, why: reason }) => [id, state, reason]), [[`pending-${queued.id}`, "queued", null], [`pending-${first.id}`, "refused", why], [`pending-${second.id}`, "refused", why]]);
  }
});

test("stranded lists the rows refused because the host ended, a ! row as its line with no paths, and leaves out rows refused for another reason", () => {
  const outbox = createOutbox();
  const message = user(1, "Run the tests.", ["/work/a.md"]);
  const bang = user(2, "!ls", ["/work/b.txt"]);
  const failed = user(3, "Failed to send.");
  const queued = user(4);
  for (const command of [message, bang, failed, queued]) outbox.add(command);
  outbox.fail(failed.id, "send-failed");
  outbox.line({ seq: 2, kind: "ack", cmd_id: queued.id, cmd: "user", ok: true, result: { state: "queued" } });
  assert.deepEqual(outbox.stranded(), []);
  outbox.end("ended");
  assert.deepEqual(outbox.stranded(), [
    { qid: message.id, text: "Run the tests.", paths: ["/work/a.md"] },
    { qid: bang.id, text: "!ls '/work/b.txt'", paths: [] },
  ]);
});

test("a ! line shows at once, waits or runs as the host says, and leaves when its result is in the log", () => {
  const outbox = createOutbox();
  const command = user(1, "!git status");
  outbox.add(command);
  assert.deepEqual(pending(outbox).map(({ detail, state }) => [detail, state]), [["! git status", "sending"]]);
  assert.equal(outbox.turns()[0].prompt.command, "git status", "the ! line keeps its command alone, to show as a shell block");
  outbox.line({ seq: 2, kind: "ack", cmd_id: command.id, cmd: "bang", ok: true, result: { state: "waiting" } });
  assert.deepEqual(states(outbox), [[command.id, "waiting"]]);
  outbox.line({ seq: 3, kind: "bang", qid: command.id, command: "git status" });
  assert.deepEqual(states(outbox), [[command.id, "running"]]);
  outbox.line({ seq: 4, kind: "bang_result", qid: command.id, code: 0, signal: null, stdout: "clean", stderr: "" });
  assert.deepEqual(outbox.turns(), []);
  outbox.line({ seq: 5, kind: "bang", qid: qid(8), command: "ls" });
  assert.deepEqual(pending(outbox).map(({ detail, state }) => [detail, state]), [["! ls", "running"]], "a ! line another pane sent shows while it runs");
  const refused = user(9, "!x");
  outbox.add(refused);
  outbox.line({ seq: 6, kind: "ack", cmd_id: refused.id, cmd: "bang", ok: false, error: "too-long" });
  assert.deepEqual(states(outbox).at(-1), [refused.id, "refused"]);
});

test("the first state after attach draws the held queue and the running ! line, and later states change nothing", () => {
  const outbox = createOutbox();
  assert.equal(outbox.state({ queue: { paused: true, items: [{ qid: qid(1), text: "Held", paths: [] }] }, bangs: [{ qid: qid(2), command: "make", at: 1 }] }), true);
  assert.deepEqual(pending(outbox).map(({ detail, state, paused }) => [detail, state, paused]), [["Held", "queued", true], ["! make", "running", false]]);
  assert.equal(outbox.state({ queue: { paused: false, items: [] }, bangs: [] }), false);
  assert.equal(outbox.turns().length, 2);
});

test("a reset keeps rows still sending and marked rows, drops the rest, and takes the next state as a first one", () => {
  const outbox = createOutbox();
  const sending = user(1);
  const queued = user(2);
  const refused = user(3);
  const withdrawn = user(4);
  outbox.add(sending);
  outbox.add(queued);
  outbox.add(refused);
  outbox.add(withdrawn);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: [{ qid: queued.id, text: queued.text, paths: [] }] });
  outbox.line({ seq: 3, kind: "ack", cmd_id: refused.id, cmd: "user", ok: false, error: "too-long" });
  outbox.line({ seq: 4, kind: "sent", qids: [withdrawn.id], uuid: "m1", now: false, context: 0 });
  outbox.line({ seq: 5, kind: "withdrawn", qids: [withdrawn.id], uuid: "m1", requeued: false, context: 0 });
  outbox.state({ queue: { paused: false, items: [] } });
  outbox.reset();
  assert.deepEqual(states(outbox), [[sending.id, "sending"], [refused.id, "refused"], [withdrawn.id, "withdrawn"]]);
  outbox.state({ queue: { paused: false, items: [{ qid: queued.id, text: queued.text, paths: [] }] } });
  assert.deepEqual(states(outbox), [[sending.id, "sending"], [refused.id, "refused"], [withdrawn.id, "withdrawn"], [queued.id, "queued"]]);
});

test("marked rows stay within the pending bound in items, the oldest going first, and rows still pending never go", () => {
  const outbox = createOutbox();
  const live = user(1000);
  outbox.add(live);
  for (let n = 1; n <= PENDING_ITEMS + 5; n += 1) {
    const command = user(n);
    outbox.add(command);
    outbox.line({ seq: n + 1, kind: "ack", cmd_id: command.id, cmd: "user", ok: false, error: "queue-full" });
  }
  const shown = states(outbox);
  assert.equal(shown.length, PENDING_ITEMS);
  assert.deepEqual(shown[0], [live.id, "sending"]);
  assert.deepEqual(shown[1], [qid(7), "refused"]);
  assert.deepEqual(shown.at(-1), [qid(PENDING_ITEMS + 5), "refused"]);
});

test("marked rows stay within the pending bound in text", () => {
  const outbox = createOutbox();
  for (let n = 1; n <= 3; n += 1) {
    const command = user(n, "a".repeat(MESSAGE_BYTES));
    outbox.add(command);
    outbox.line({ seq: n + 1, kind: "ack", cmd_id: command.id, cmd: "user", ok: false, error: "missing-path", paths: [] });
  }
  assert.deepEqual(states(outbox).map(([id]) => id), [qid(3)]);
});

test("a live row stays when the rows pass the pending bound in text, and only marked rows go", () => {
  const outbox = createOutbox();
  const marked = user(1, "a".repeat(MESSAGE_BYTES));
  outbox.add(marked);
  outbox.line({ seq: 2, kind: "ack", cmd_id: marked.id, cmd: "user", ok: false, error: "missing-path", paths: [] });
  const live = user(2, "b".repeat(MESSAGE_BYTES));
  outbox.add(live);
  outbox.line({ seq: 3, kind: "ack", cmd_id: live.id, cmd: "user", ok: true, result: { state: "queued" } });
  const sending = user(3, "c".repeat(MESSAGE_BYTES));
  outbox.add(sending);
  assert.ok(3 * MESSAGE_BYTES > PENDING_BYTES, "the three rows pass the bound together");
  assert.deepEqual(states(outbox), [[live.id, "queued"], [sending.id, "sending"]]);
});

test("a row's item stays the same object until its entry changes", () => {
  const outbox = createOutbox();
  const command = user(1);
  outbox.add(command);
  const before = outbox.turns()[0].prompt;
  assert.equal(outbox.turns()[0].prompt, before);
  outbox.line({ seq: 2, kind: "ack", cmd_id: command.id, cmd: "user", ok: true, result: { state: "queued" } });
  assert.notEqual(outbox.turns()[0].prompt, before);
});

test("the outbox is busy while a row is sending, queued, sent or running, and not once every row is taken or refused", () => {
  const outbox = createOutbox();
  assert.equal(outbox.busy(), false);
  const first = user(1);
  outbox.add(first);
  assert.equal(outbox.busy(), true, "sending");
  for (const state of ["queued", "sent", "running"]) {
    outbox.line({ seq: 2, kind: "ack", cmd_id: first.id, cmd: "user", ok: true, result: { state } });
    assert.equal(outbox.busy(), true, state);
  }
  outbox.line({ seq: 3, kind: "taken", qids: [first.id] });
  assert.equal(outbox.busy(), false, "taken");
  const second = user(2);
  outbox.add(second);
  outbox.fail(second.id, "send-failed");
  assert.equal(outbox.busy(), false, "refused");
});

const queueOf = (...commands) => commands.map((command) => ({ qid: command.id, text: command.text, paths: [] }));

test("send now builds a send_now command for one queued item", () => {
  assert.deepEqual(sendNowCommand(qid(3), { id: ID, from: FROM, at: 5 }), { protocol: 1, id: ID, from: FROM, at: 5, cmd: "send_now", qid: qid(3) });
});

test("send now marks only a queued item as sending now, once, and leaves the other queued items queued in order", () => {
  const outbox = createOutbox();
  const [first, second, third] = [user(1), user(2), user(3)];
  for (const command of [first, second, third]) outbox.add(command);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(first, second, third) });
  const rush = sendNowCommand(second.id, { id: qid(50), from: FROM, at: 6 });
  assert.equal(outbox.rush(rush), true);
  assert.equal(outbox.rush(sendNowCommand(second.id, { id: qid(51), from: FROM, at: 7 })), false, "a second press while the first is out does nothing");
  assert.deepEqual(pending(outbox).map(({ qid: id, state, rushing }) => [id, state, rushing]), [[first.id, "queued", false], [second.id, "queued", true], [third.id, "queued", false]]);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: queueOf(first, third) });
  outbox.line({ seq: 4, kind: "sent", qids: [second.id], uuid: "m1", now: true, context: 0 });
  outbox.line({ seq: 5, kind: "ack", cmd_id: rush.id, cmd: "send_now", ok: true, result: { state: "sent" } });
  assert.deepEqual(pending(outbox).map(({ qid: id, state, now, rushing }) => [id, state, now, rushing]), [[first.id, "queued", false, false], [second.id, "sent", true, false], [third.id, "queued", false, false]]);
});

test("send now refuses an item that is not queued", () => {
  const outbox = createOutbox();
  const sending = user(1);
  outbox.add(sending);
  assert.equal(outbox.rush(sendNowCommand(sending.id, { id: qid(50), from: FROM, at: 6 })), false, "an item still sending");
  assert.equal(outbox.rush(sendNowCommand(qid(9), { id: qid(51), from: FROM, at: 6 })), false, "an item the outbox does not hold");
  outbox.line({ seq: 2, kind: "sent", qids: [sending.id], uuid: "m1", now: false, context: 0 });
  assert.equal(outbox.rush(sendNowCommand(sending.id, { id: qid(52), from: FROM, at: 6 })), false, "an item already sent");
  assert.equal(pending(outbox)[0].now, false, "a send at the end of a turn is not a send now");
});

test("a refused or undelivered send now leaves the item queued with the reason, and it can be sent now again", () => {
  const outbox = createOutbox();
  const item = user(1);
  outbox.add(item);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(item) });
  const refused = sendNowCommand(item.id, { id: qid(50), from: FROM, at: 6 });
  outbox.rush(refused);
  outbox.line({ seq: 3, kind: "ack", cmd_id: refused.id, cmd: "send_now", ok: false, error: "unknown-qid", message: null });
  assert.deepEqual(pending(outbox).map(({ state, rushing, rushWhy }) => [state, rushing, rushWhy]), [["queued", false, "unknown-qid"]]);
  const lost = sendNowCommand(item.id, { id: qid(51), from: FROM, at: 7 });
  assert.equal(outbox.rush(lost), true);
  assert.equal(pending(outbox)[0].rushWhy, null, "a new press clears the old reason");
  outbox.rushFailed(lost.id, "write-failed");
  assert.deepEqual(pending(outbox).map(({ state, rushing, rushWhy }) => [state, rushing, rushWhy]), [["queued", false, "write-failed"]]);
});

test("an already-sent answer to send now keeps the item as the host's sent line left it", () => {
  const outbox = createOutbox();
  const item = user(1);
  outbox.add(item);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(item) });
  const rush = sendNowCommand(item.id, { id: qid(50), from: FROM, at: 6 });
  outbox.rush(rush);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: [] });
  outbox.line({ seq: 4, kind: "sent", qids: [item.id], uuid: "m1", now: false, context: 0 });
  outbox.line({ seq: 5, kind: "ack", cmd_id: rush.id, cmd: "send_now", ok: false, error: "already-sent", message: null });
  assert.deepEqual(pending(outbox).map(({ state, rushing, rushWhy }) => [state, rushing, rushWhy]), [["sent", false, null]]);
});

test("cancel builds an unqueue command for one queued item", () => {
  assert.deepEqual(unqueueCommand(qid(3), { id: ID, from: FROM, at: 5 }), { protocol: 1, id: ID, from: FROM, at: 5, cmd: "unqueue", qid: qid(3) });
});

test("cancel marks only a queued item as cancelling, once, and blocks a send now of it until the host answers", () => {
  const outbox = createOutbox();
  const [first, second] = [user(1), user(2)];
  for (const command of [first, second]) outbox.add(command);
  assert.equal(outbox.cancel(unqueueCommand(first.id, { id: qid(49), from: FROM, at: 6 })), false, "an item still sending");
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(first, second) });
  assert.equal(outbox.cancel(unqueueCommand(first.id, { id: qid(50), from: FROM, at: 6 })), true);
  assert.equal(outbox.cancel(unqueueCommand(first.id, { id: qid(51), from: FROM, at: 7 })), false, "a second press while the first is out does nothing");
  assert.equal(outbox.rush(sendNowCommand(first.id, { id: qid(52), from: FROM, at: 7 })), false, "a cancelling item is not sent now");
  assert.equal(outbox.rush(sendNowCommand(second.id, { id: qid(53), from: FROM, at: 7 })), true);
  assert.equal(outbox.cancel(unqueueCommand(second.id, { id: qid(54), from: FROM, at: 7 })), false, "an item sending now is not cancelled");
  assert.deepEqual(pending(outbox).map(({ state, rushing, cancelling }) => [state, rushing, cancelling]), [["queued", false, true], ["queued", true, false]]);
});

test("a held item the host removes is marked cancelled, and its row stays with its text after the queue drops it", () => {
  const outbox = createOutbox();
  const [first, second] = [user(1), user(2)];
  for (const command of [first, second]) outbox.add(command);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(first, second) });
  const cancel = unqueueCommand(first.id, { id: qid(50), from: FROM, at: 6 });
  outbox.cancel(cancel);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: queueOf(second) });
  assert.equal(outbox.line({ seq: 4, kind: "ack", cmd_id: cancel.id, cmd: "unqueue", ok: true, result: { state: "removed" } }), undefined);
  assert.deepEqual(pending(outbox).map(({ detail, state, cancelling }) => [detail, state, cancelling]), [["Message 1", "cancelled", false], ["Message 2", "queued", false]]);
  assert.equal(outbox.busy(), true, "the other item still waits");
});

test("an item the host withdraws from Claude Code for a cancel is marked cancelled, even when the other items of its message go back to the queue", () => {
  const outbox = createOutbox();
  const [first, second] = [user(1), user(2)];
  for (const command of [first, second]) outbox.add(command);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(first, second) });
  const cancel = unqueueCommand(first.id, { id: qid(50), from: FROM, at: 6 });
  outbox.cancel(cancel);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: [] });
  outbox.line({ seq: 4, kind: "sent", qids: [first.id, second.id], uuid: "m1", now: false, context: 0 });
  outbox.line({ seq: 5, kind: "withdrawn", qids: [first.id, second.id], uuid: "m1", requeued: true, context: 0 });
  outbox.line({ seq: 6, kind: "queue", paused: false, items: queueOf(second) });
  outbox.line({ seq: 7, kind: "ack", cmd_id: cancel.id, cmd: "unqueue", ok: true, result: { state: "withdrawn" } });
  assert.deepEqual(states(outbox), [[first.id, "cancelled"], [second.id, "queued"]]);
});

test("a cancel Claude was too late for reports already-taken, and the taken item leaves as usual", () => {
  const outbox = createOutbox();
  const item = user(1);
  outbox.add(item);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(item) });
  const cancel = unqueueCommand(item.id, { id: qid(50), from: FROM, at: 6 });
  outbox.cancel(cancel);
  outbox.line({ seq: 3, kind: "queue", paused: false, items: [] });
  outbox.line({ seq: 4, kind: "sent", qids: [item.id], uuid: "m1", now: false, context: 0 });
  outbox.line({ seq: 5, kind: "taken", qids: [item.id], uuid: "m1", replay_uuid: "r1" });
  assert.deepEqual(outbox.line({ seq: 6, kind: "ack", cmd_id: cancel.id, cmd: "unqueue", ok: false, error: "already-taken", message: null }), { notCancelled: "already-taken" });
  assert.deepEqual(pending(outbox), []);
});

test("a refused cancel leaves the item queued and cancellable, and an unqueue ack for another pane's command reports nothing", () => {
  const outbox = createOutbox();
  const item = user(1);
  outbox.add(item);
  outbox.line({ seq: 2, kind: "queue", paused: false, items: queueOf(item) });
  assert.equal(outbox.line({ seq: 3, kind: "ack", cmd_id: qid(70), cmd: "unqueue", ok: false, error: "already-taken", message: null }), undefined);
  const refused = unqueueCommand(item.id, { id: qid(50), from: FROM, at: 6 });
  outbox.cancel(refused);
  assert.deepEqual(outbox.line({ seq: 4, kind: "ack", cmd_id: refused.id, cmd: "unqueue", ok: false, error: "claude", message: "busy" }), { notCancelled: "claude" });
  assert.deepEqual(pending(outbox).map(({ state, cancelling }) => [state, cancelling]), [["queued", false]]);
  const lost = unqueueCommand(item.id, { id: qid(51), from: FROM, at: 7 });
  assert.equal(outbox.cancel(lost), true);
  outbox.cancelFailed(lost.id);
  assert.deepEqual(pending(outbox).map(({ state, cancelling }) => [state, cancelling]), [["queued", false]]);
  assert.equal(outbox.line({ seq: 5, kind: "ack", cmd_id: lost.id, cmd: "unqueue", ok: true, result: { state: "removed" } }), undefined, "an undelivered cancel is no longer the pane's to report");
  assert.deepEqual(states(outbox), [[item.id, "queued"]]);
});
