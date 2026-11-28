import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, bridgeRoot, clearQuestions, pending, recordSession, recordStop, settle } from "../plugin/hooks/bridge.mjs";

function home(t, { app = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (app) mkdirSync(join(dir, ".config", "herdr-app"), { recursive: true });
  return dir;
}

const rootOf = (h) => join(h, ".config", "herdr-app", "agent-chat");
const envFor = (h, terminal = "t1y", entrypoint = "cli") => ({ HOME: h, CLAUDE_CODE_ENTRYPOINT: entrypoint, ...(terminal === null ? {} : { HC_TERMINAL_ID: terminal }) });

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive" }] };

function call(questions = [pick], id = "toolu_01A", session = "s-1") {
  return {
    hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_use_id: id, session_id: session,
    cwd: "/work", transcript_path: "/work/t.jsonl", tool_input: { questions },
  };
}

const questionPath = (h, id) => join(rootOf(h), "questions", `${id}.json`);
const questionOf = (h, id) => JSON.parse(readFileSync(questionPath(h, id), "utf8"));
const questionNames = (h) => (existsSync(join(rootOf(h), "questions")) ? readdirSync(join(rootOf(h), "questions")).sort() : []);
const done = (id = "toolu_01A", extra = {}) => ({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", tool_use_id: id, session_id: "s-1", ...extra });

test("the hook puts the question on the bridge at once, tagged with its terminal and session, and returns no decision", (t) => {
  const h = home(t);
  const started = Date.now();
  assert.equal(ask(call(), envFor(h), 1795430400000), true);
  assert.ok(Date.now() - started < 100);
  assert.deepEqual(questionOf(h, "toolu_01A"), {
    protocol: 1, id: "toolu_01A", terminal: "t1y", session_id: "s-1", cwd: "/work", transcript_path: "/work/t.jsonl",
    asked_at: 1795430400000, questions: [pick],
  });
  assert.equal(existsSync(join(rootOf(h), "answers")), false);
});

test("the question goes on the bridge with no chat panel running, so a panel opened later still shows it", (t) => {
  const h = home(t);
  assert.equal(existsSync(join(rootOf(h), "panels")), false);
  assert.equal(ask(call(), envFor(h)), true);
  assert.deepEqual(questionNames(h), ["toolu_01A.json"]);
});

test("the hook writes the question file atomically and leaves no temporary file", (t) => {
  const h = home(t);
  ask(call(), envFor(h));
  ask(call(undefined, "toolu_01B"), envFor(h));
  assert.deepEqual(questionNames(h), ["toolu_01A.json", "toolu_01B.json"]);
});

test("the hook steps aside with no terminal, a terminal id that is not a plain name, or no Herdr config folder", (t) => {
  const h = home(t);
  assert.equal(ask(call(), envFor(h, null)), false);
  assert.equal(ask(call(), envFor(h, "")), false);
  assert.equal(ask(call(), envFor(h, "../t1")), false);
  assert.equal(ask(call(), { HC_TERMINAL_ID: "t1", CLAUDE_CODE_ENTRYPOINT: "cli" }), false);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
  const bare = home(t, { app: false });
  assert.equal(bridgeRoot({ HOME: bare }), null);
  assert.equal(ask(call(), envFor(bare)), false);
  assert.equal(existsSync(join(bare, ".config")), false);
});

test("a run that is not the terminal's interactive session writes no question", (t) => {
  const h = home(t);
  assert.equal(ask(call(), envFor(h, "t1y", "sdk-cli")), false);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("a call the hook cannot hand on safely writes nothing", (t) => {
  const h = home(t);
  assert.equal(ask(call([pick, pick]), envFor(h)), false);
  assert.equal(ask({ ...call(), tool_use_id: "../x" }, envFor(h)), false);
  assert.equal(ask(null, envFor(h)), false);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("with questions/ taken by a plain file the hook returns false and throws nothing", (t) => {
  const h = home(t);
  mkdirSync(rootOf(h), { recursive: true });
  writeFileSync(join(rootOf(h), "questions"), "");
  assert.equal(ask(call(), envFor(h)), false);
});

test("the PostToolUse hook removes the answered question of its own terminal", (t) => {
  const h = home(t);
  ask(call(), envFor(h));
  ask(call(undefined, "toolu_01B"), envFor(h));
  assert.equal(settle(done(), envFor(h)), true);
  assert.deepEqual(questionNames(h), ["toolu_01B.json"]);
});

test("the PostToolUse hook leaves another terminal's question, another tool's call and a bad id alone", (t) => {
  const h = home(t);
  ask(call(), envFor(h, "t2"));
  assert.equal(settle(done(), envFor(h)), false);
  assert.equal(settle(done("toolu_01A", { tool_name: "Bash" }), envFor(h, "t2")), false);
  assert.equal(settle(done("../toolu_01A"), envFor(h, "t2")), false);
  assert.equal(settle(done(), envFor(h, "t2", "sdk-cli")), false);
  assert.equal(settle(null, envFor(h, "t2")), false);
  assert.deepEqual(questionNames(h), ["toolu_01A.json"]);
  assert.equal(settle(done("toolu_gone"), envFor(h, "t2")), false);
});

test("clearing a terminal's questions removes only that terminal's files", (t) => {
  const h = home(t);
  ask(call(undefined, "toolu_a"), envFor(h, "t1"));
  ask(call(undefined, "toolu_b"), envFor(h, "t1"));
  ask(call(undefined, "toolu_c"), envFor(h, "t2"));
  writeFileSync(questionPath(h, "broken"), "{not json");
  assert.equal(clearQuestions(rootOf(h), "t1"), 2);
  assert.deepEqual(questionNames(h), ["broken.json", "toolu_c.json"]);
  assert.equal(clearQuestions(join(h, "nowhere"), "t1"), 0);
});

test("the end of a turn clears the terminal's questions, even a turn with no final text", (t) => {
  const h = home(t);
  ask(call(undefined, "toolu_a"), envFor(h, "t1"));
  ask(call(undefined, "toolu_c"), envFor(h, "t2"));
  assert.equal(recordStop({ session_id: "s-1", last_assistant_message: "" }, envFor(h, "t1")), false);
  assert.deepEqual(questionNames(h), ["toolu_c.json"]);
});

test("a Stop with background tasks still running leaves the terminal's questions, since one of them may still ask", (t) => {
  const h = home(t);
  ask(call(undefined, "toolu_a"), envFor(h, "t1"));
  const running = [{ id: "btbidmrdx", type: "shell", status: "running", description: "Sleep", command: "sleep 45" }];
  assert.equal(recordStop({ session_id: "s-1", last_assistant_message: "OK", background_tasks: running }, envFor(h, "t1")), true);
  recordStop({ session_id: "s-1", last_assistant_message: "OK", background_tasks: { odd: true } }, envFor(h, "t1"));
  assert.deepEqual(questionNames(h), ["toolu_a.json"]);
  recordStop({ session_id: "s-1", last_assistant_message: "OK", background_tasks: [] }, envFor(h, "t1"));
  assert.deepEqual(questionNames(h), []);
});

test("a headless Stop or SessionStart in the terminal clears none of its questions", (t) => {
  const h = home(t);
  ask(call(undefined, "toolu_a"), envFor(h, "t1"));
  recordStop({ last_assistant_message: "hi" }, envFor(h, "t1", "sdk-cli"));
  recordSession({ session_id: "s-x", transcript_path: "/x.jsonl" }, envFor(h, "t1", "sdk-cli"));
  assert.deepEqual(questionNames(h), ["toolu_a.json"]);
});

test("a new session in the terminal clears the questions of the session before it", (t) => {
  const h = home(t);
  ask(call(undefined, "toolu_a"), envFor(h, "t1"));
  ask(call(undefined, "toolu_c"), envFor(h, "t2"));
  assert.equal(recordSession({ session_id: "s-2", transcript_path: "/x.jsonl", source: "resume" }, envFor(h, "t1")), true);
  assert.deepEqual(questionNames(h), ["toolu_c.json"]);
});

test("pending refuses a call it cannot answer safely", (t) => {
  const h = home(t);
  const env = envFor(h);
  assert.ok(pending(call(), env));
  assert.equal(pending({ ...call(), tool_name: "Bash" }, env), null);
  assert.equal(pending({ ...call(), tool_use_id: "../x" }, env), null);
  assert.equal(pending({ ...call(), tool_use_id: undefined }, env), null);
  assert.equal(pending({ ...call(), session_id: "" }, env), null);
  assert.equal(pending(call([]), env), null);
  assert.equal(pending(call([pick, pick]), env), null);
  assert.equal(pending(call([{ ...pick, question: "" }]), env), null);
  assert.equal(pending({ ...call(), tool_input: {} }, env), null);
  assert.equal(pending(null, env), null);
});

test("the Stop hook keeps the latest final message per terminal", (t) => {
  const h = home(t);
  const stop = (terminal, message, at) => recordStop({ session_id: `s-${terminal}`, cwd: "/work", transcript_path: "/work/t.jsonl", last_assistant_message: message }, envFor(h, terminal), at);
  assert.equal(stop("t1", "First **answer**", 1), true);
  assert.equal(stop("t2", "Other terminal", 2), true);
  assert.equal(stop("t1", "# Done\n\n- item", 3), true);
  const read = (terminal) => JSON.parse(readFileSync(join(rootOf(h), "messages", `${terminal}.json`), "utf8"));
  assert.deepEqual(read("t1"), { protocol: 1, terminal: "t1", session_id: "s-t1", cwd: "/work", transcript_path: "/work/t.jsonl", at: 3, message: "# Done\n\n- item" });
  assert.equal(read("t2").message, "Other terminal");
  assert.deepEqual(readdirSync(join(rootOf(h), "messages")).sort(), ["t1.json", "t2.json"]);
});

test("a non-interactive Stop leaves the terminal's message file unchanged", (t) => {
  const h = home(t);
  assert.equal(recordStop({ session_id: "s-main", last_assistant_message: "Main session" }, envFor(h), 1), true);
  const path = join(rootOf(h), "messages", "t1y.json");
  const before = readFileSync(path, "utf8");
  assert.equal(recordStop({ session_id: "s-headless", last_assistant_message: "Headless run" }, envFor(h, "t1y", "sdk-cli"), 2), false);
  assert.equal(readFileSync(path, "utf8"), before);
});

test("the Stop hook returns false when messages/ is taken by a plain file", (t) => {
  const h = home(t);
  mkdirSync(rootOf(h), { recursive: true });
  writeFileSync(join(rootOf(h), "messages"), "");
  assert.equal(recordStop({ last_assistant_message: "hi" }, envFor(h)), false);
});

test("the Stop hook writes nothing without a terminal, a Herdr config folder or a message", (t) => {
  const h = home(t);
  assert.equal(recordStop({ last_assistant_message: "hi" }, envFor(h, null)), false);
  assert.equal(recordStop({ last_assistant_message: "hi" }, envFor(h, "a/b")), false);
  assert.equal(recordStop({ last_assistant_message: "" }, envFor(h)), false);
  assert.equal(recordStop({ last_assistant_message: 4 }, envFor(h)), false);
  assert.equal(recordStop({}, envFor(h)), false);
  assert.equal(recordStop(null, envFor(h)), false);
  assert.equal(existsSync(rootOf(h)), false);
  const bare = home(t, { app: false });
  assert.equal(recordStop({ last_assistant_message: "hi" }, envFor(bare)), false);
  assert.equal(existsSync(join(bare, ".config")), false);
});

const started = (session, extra = {}) => ({ hook_event_name: "SessionStart", session_id: session, cwd: "/work", transcript_path: `/home/me/.claude/projects/-work/${session}.jsonl`, source: "startup", ...extra });
const sessionOf = (h, terminal) => JSON.parse(readFileSync(join(rootOf(h), "sessions", `${terminal}.json`), "utf8"));

test("the SessionStart hook records each terminal's session, and a new session replaces the old one", (t) => {
  const h = home(t);
  assert.equal(recordSession(started("s-a"), envFor(h, "t1"), 1), true);
  assert.equal(recordSession(started("s-b"), envFor(h, "t2"), 2), true);
  assert.equal(recordSession(started("s-c", { source: "clear" }), envFor(h, "t1"), 3), true);
  assert.deepEqual(sessionOf(h, "t1"), { protocol: 1, terminal: "t1", session_id: "s-c", cwd: "/work", transcript_path: "/home/me/.claude/projects/-work/s-c.jsonl", source: "clear", at: 3 });
  assert.equal(sessionOf(h, "t2").session_id, "s-b");
  assert.deepEqual(readdirSync(join(rootOf(h), "sessions")).sort(), ["t1.json", "t2.json"]);
});

test("a session record leaves out a source that is not a string", (t) => {
  const h = home(t);
  assert.equal(recordSession(started("s-a", { source: 7 }), envFor(h), 1), true);
  assert.equal(Object.hasOwn(sessionOf(h, "t1y"), "source"), false);
});

test("a non-interactive SessionStart leaves the terminal's session record unchanged", (t) => {
  const h = home(t);
  assert.equal(recordSession(started("s-main"), envFor(h), 1), true);
  assert.equal(recordSession(started("s-headless"), envFor(h, "t1y", "sdk-cli"), 2), false);
  assert.equal(sessionOf(h, "t1y").session_id, "s-main");
});

test("the SessionStart hook returns false when sessions/ is taken by a plain file", (t) => {
  const h = home(t);
  mkdirSync(rootOf(h), { recursive: true });
  writeFileSync(join(rootOf(h), "sessions"), "");
  assert.equal(recordSession(started("s-a"), envFor(h)), false);
});

test("the SessionStart hook writes nothing without a terminal, a Herdr config folder, a session or a transcript", (t) => {
  const h = home(t);
  assert.equal(recordSession(started("s-a"), envFor(h, null)), false);
  assert.equal(recordSession(started("s-a"), envFor(h, "a/b")), false);
  assert.equal(recordSession(started(""), envFor(h)), false);
  assert.equal(recordSession(started("s-a", { session_id: 4 }), envFor(h)), false);
  assert.equal(recordSession(started("s-a", { transcript_path: "" }), envFor(h)), false);
  assert.equal(recordSession(started("s-a", { transcript_path: null }), envFor(h)), false);
  assert.equal(recordSession(null, envFor(h)), false);
  assert.equal(existsSync(rootOf(h)), false);
  const bare = home(t, { app: false });
  assert.equal(recordSession(started("s-a"), envFor(bare)), false);
  assert.equal(existsSync(join(bare, ".config")), false);
});
