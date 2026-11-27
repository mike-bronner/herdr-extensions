import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ask, bridgeRoot, panelState, pending, recordSession, recordStop, SHOW_MS, SKEW_MS, STALE_MS } from "../plugin/hooks/bridge.mjs";

function home(t, { app = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (app) mkdirSync(join(dir, ".config", "herdr-app"), { recursive: true });
  return dir;
}

const rootOf = (h) => join(h, ".config", "herdr-app", "agent-chat");
const envFor = (h, terminal = "t1y", entrypoint = "cli") => ({ HOME: h, CLAUDE_CODE_ENTRYPOINT: entrypoint, ...(terminal === null ? {} : { HC_TERMINAL_ID: terminal }) });

const beatPath = (h, terminal, panel) => join(rootOf(h), "panels", terminal, `${panel}.json`);

function beat(h, doc, { terminal = "t1y", panel = "p1" } = {}) {
  const body = doc ?? { protocol: 1, terminal, at: Date.now(), showing: [] };
  mkdirSync(join(rootOf(h), "panels", terminal), { recursive: true });
  writeFileSync(beatPath(h, terminal, panel), typeof body === "string" ? body : JSON.stringify(body));
}

function shownBy(h, terminal) {
  const dir = join(rootOf(h), "questions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => {
    try { return JSON.parse(readFileSync(join(dir, n), "utf8")); } catch { return null; }
  }).filter((q) => q?.terminal === terminal).map((q) => q.id);
}

function keepBeating(t, h, { ms = 100, terminal = "t1y", panel = "p1", show = true } = {}) {
  const write = () => beat(h, { protocol: 1, terminal, at: Date.now(), showing: show ? shownBy(h, terminal) : [] }, { terminal, panel });
  write();
  const timer = setInterval(write, ms);
  t.after(() => clearInterval(timer));
  return () => clearInterval(timer);
}

const pick = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "Components" }, { label: "Vue", description: "Progressive" }] };
const many = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "" }, { label: "Types", description: "" }, { label: "Tests", description: "" }] };

function call(questions = [pick], id = "toolu_01A", session = "s-1") {
  return {
    hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_use_id: id, session_id: session,
    cwd: "/work", transcript_path: "/work/t.jsonl", tool_input: { questions },
  };
}

async function questionFile(h, id, ms = 3000) {
  const path = join(rootOf(h), "questions", `${id}.json`);
  const end = Date.now() + ms;
  while (!existsSync(path)) {
    if (Date.now() > end) throw new Error(`no question file for ${id}`);
    await sleep(10);
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

function answer(h, q, answers, extra = {}) {
  writeFileSync(join(rootOf(h), "answers", `${q.id}.json`), JSON.stringify({ protocol: 1, id: q.id, terminal: q.terminal, session_id: q.session_id, answers, ...extra }));
}

const leftovers = (h) => ["questions", "answers"].flatMap((d) => existsSync(join(rootOf(h), d)) ? readdirSync(join(rootOf(h), d)) : []);

const fast = { pollMs: 20 };

test("a fresh panel beat puts the question on the bridge, tagged with its terminal and session", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  const q = await questionFile(h, "toolu_01A");
  assert.equal(q.protocol, 1);
  assert.equal(q.id, "toolu_01A");
  assert.equal(q.terminal, "t1y");
  assert.equal(q.session_id, "s-1");
  assert.equal(q.cwd, "/work");
  assert.equal(q.transcript_path, "/work/t.jsonl");
  assert.equal(q.pid, process.pid);
  assert.deepEqual(q.questions, [pick]);
  assert.ok(q.expires_at > q.asked_at);
  answer(h, q, { "Which framework?": "React" });
  await run;
});

test("a single-select answer resumes Claude with the original input plus the answers map", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const input = call();
  const run = ask(input, envFor(h), fast);
  answer(h, await questionFile(h, "toolu_01A"), { "Which framework?": "Vue" });
  assert.deepEqual(await run, {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { questions: [pick], answers: { "Which framework?": "Vue" } },
    },
  });
  assert.deepEqual(leftovers(h), []);
});

test("multi-select, several questions and free text all pass through as the mod wrote them", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call([pick, many]), envFor(h), fast);
  const answers = { "Which framework?": "Explain the trade-offs between these two first", "Which checks?": "Lint, Tests" };
  answer(h, await questionFile(h, "toolu_01A"), answers);
  const out = await run;
  assert.deepEqual(out.hookSpecificOutput.updatedInput, { questions: [pick, many], answers });
});

test("an answer arrives even when the mod wrote it in pieces, once the file parses", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  const q = await questionFile(h, "toolu_01A");
  const path = join(rootOf(h), "answers", `${q.id}.json`);
  writeFileSync(path, '{"protocol":1,');
  await sleep(100);
  assert.ok(existsSync(join(rootOf(h), "questions", `${q.id}.json`)));
  answer(h, q, { "Which framework?": "React" });
  assert.equal((await run).hookSpecificOutput.updatedInput.answers["Which framework?"], "React");
});

test("with no panel beat the hook steps aside at once and writes nothing", async (t) => {
  const h = home(t);
  const started = Date.now();
  assert.equal(await ask(call(), envFor(h), fast), null);
  assert.ok(Date.now() - started < 100);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("only a panel of the asking terminal counts: another terminal's live panel sends the call to the dialog at once", async (t) => {
  const h = home(t);
  keepBeating(t, h, { terminal: "t2" });
  beat(h, { protocol: 1, terminal: "t2", at: Date.now(), showing: ["toolu_01A"] }, { terminal: "t1y", panel: "wrong" });
  const started = Date.now();
  assert.equal(await ask(call(), envFor(h, "t1y"), fast), null);
  assert.ok(Date.now() - started < 100);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("a beat that is old, from the future, of another protocol, of another terminal or unreadable counts as no beat", async (t) => {
  for (const doc of [
    { protocol: 1, terminal: "t1y", at: Date.now() - STALE_MS - 50, showing: [] },
    { protocol: 1, terminal: "t1y", at: Date.now() + SKEW_MS + 1000, showing: [] },
    { protocol: 2, terminal: "t1y", at: Date.now(), showing: [] },
    { protocol: 1, terminal: "t2", at: Date.now(), showing: [] },
    { protocol: 1, at: Date.now(), showing: [] },
    { protocol: 1, terminal: "t1y", at: "now", showing: [] },
    { protocol: 1, terminal: "t1y", showing: [] },
    "{not json",
  ]) {
    const h = home(t);
    beat(h, doc);
    assert.equal(await ask(call(), envFor(h), fast), null, JSON.stringify(doc));
    assert.equal(existsSync(join(rootOf(h), "questions")), false);
  }
});

test("a beat file whose name does not end in .json is not read", (t) => {
  const h = home(t);
  mkdirSync(join(rootOf(h), "panels", "t1y"), { recursive: true });
  writeFileSync(join(rootOf(h), "panels", "t1y", "p1.json.tmp"), JSON.stringify({ protocol: 1, terminal: "t1y", at: 10000, showing: ["q"] }));
  assert.equal(panelState(rootOf(h), "t1y", "q", 10000), "none");
});

test("panelState holds a beat from the stale limit back to a small clock skew ahead, and tells showing from alive", (t) => {
  const h = home(t);
  beat(h, { protocol: 1, terminal: "t1y", at: 10000, showing: ["q1"] });
  const state = (id, now) => panelState(rootOf(h), "t1y", id, now);
  assert.equal(state("q1", 10000), "showing");
  assert.equal(state("q2", 10000), "alive");
  assert.equal(state("q1", 10000 + STALE_MS), "showing");
  assert.equal(state("q1", 10001 + STALE_MS), "none");
  assert.equal(state("q1", 10000 - SKEW_MS), "showing");
  assert.equal(state("q1", 9999 - SKEW_MS), "none");
  assert.equal(panelState(rootOf(h), "t2", "q1", 10000), "none");
  beat(h, { protocol: 1, terminal: "t1y", at: 10000, showing: "q1" });
  assert.equal(state("q1", 10000), "alive");
  beat(h, { protocol: 1, terminal: "t1y", at: 10000, showing: ["q2"] }, { panel: "p2" });
  assert.equal(state("q2", 10000), "showing");
});

test("a beat a few milliseconds ahead of the hook's clock counts as fresh, so the question goes to the mod", async (t) => {
  const h = home(t);
  beat(h, { protocol: 1, terminal: "t1y", at: Date.now() + 5, showing: ["toolu_01A"] });
  const run = ask(call(), envFor(h), { ...fast, deadlineMs: 200 });
  await questionFile(h, "toolu_01A");
  await run;
});

test("a live panel that never lists the question gives it to the dialog within 2 seconds of the call", async (t) => {
  const h = home(t);
  keepBeating(t, h, { show: false });
  const started = Date.now();
  const run = ask(call(), envFor(h), fast);
  await questionFile(h, "toolu_01A");
  assert.equal(await run, null);
  const waited = Date.now() - started;
  assert.ok(waited > SHOW_MS && waited < 2000, `stepped aside after ${waited}ms`);
  assert.deepEqual(leftovers(h), []);
});

test("a panel that lists the question keeps the hook waiting past the listing limit until the answer comes", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  const q = await questionFile(h, "toolu_01A");
  await sleep(SHOW_MS + 400);
  assert.ok(existsSync(join(rootOf(h), "questions", "toolu_01A.json")));
  answer(h, q, { "Which framework?": "React" });
  assert.equal((await run).hookSpecificOutput.updatedInput.answers["Which framework?"], "React");
});

test("one of two panels listing the question is enough", async (t) => {
  const h = home(t);
  keepBeating(t, h, { panel: "shows" });
  keepBeating(t, h, { panel: "other", show: false });
  const run = ask(call(), envFor(h), fast);
  const q = await questionFile(h, "toolu_01A");
  await sleep(SHOW_MS + 300);
  assert.ok(existsSync(join(rootOf(h), "questions", "toolu_01A.json")));
  answer(h, q, { "Which framework?": "Vue" });
  assert.equal((await run).hookSpecificOutput.updatedInput.answers["Which framework?"], "Vue");
});

test("a panel that deletes its beat, as when it hides or closes, sends the question to the dialog within 200 ms", async (t) => {
  const h = home(t);
  const stop = keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  await questionFile(h, "toolu_01A");
  await sleep(300);
  stop();
  rmSync(beatPath(h, "t1y", "p1"));
  const gone = Date.now();
  assert.equal(await run, null);
  assert.ok(Date.now() - gone < 200, `took ${Date.now() - gone}ms`);
  assert.deepEqual(leftovers(h), []);
});

test("a panel that stops listing the question after the listing limit sends it to the dialog at once", async (t) => {
  const h = home(t);
  const stop = keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  await questionFile(h, "toolu_01A");
  await sleep(SHOW_MS + 100);
  stop();
  keepBeating(t, h, { show: false });
  const dropped = Date.now();
  assert.equal(await run, null);
  assert.ok(Date.now() - dropped < 300, `took ${Date.now() - dropped}ms`);
});

test("a beat in another terminal's folder that lists the question keeps no hook waiting", async (t) => {
  const h = home(t);
  keepBeating(t, h, { show: false });
  const other = setInterval(() => beat(h, { protocol: 1, terminal: "t2", at: Date.now(), showing: ["toolu_01A"] }, { terminal: "t2" }), 100);
  t.after(() => clearInterval(other));
  const started = Date.now();
  assert.equal(await ask(call(), envFor(h), fast), null);
  assert.ok(Date.now() - started < 2000);
});

test("the deadline passing with no answer steps aside and clears the bridge", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const started = Date.now();
  const run = ask(call(), envFor(h), { ...fast, deadlineMs: 300 });
  await questionFile(h, "toolu_01A");
  assert.equal(await run, null);
  assert.ok(Date.now() - started >= 300);
  assert.deepEqual(leftovers(h), []);
});

test("a beat that goes stale while waiting, as when Herdr quits or the mod reloads, steps aside within 2 seconds of the last beat", async (t) => {
  const h = home(t);
  const stop = keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  await questionFile(h, "toolu_01A");
  await sleep(200);
  stop();
  const lastBeat = JSON.parse(readFileSync(beatPath(h, "t1y", "p1"), "utf8")).at;
  assert.equal(await run, null);
  const waited = Date.now() - lastBeat;
  assert.ok(waited > STALE_MS && waited < 2000, `stepped aside ${waited}ms after the last beat`);
  assert.deepEqual(leftovers(h), []);
});

test("the mod removing the question file sends it back to the terminal", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call(), envFor(h), fast);
  const q = await questionFile(h, "toolu_01A");
  rmSync(join(rootOf(h), "questions", `${q.id}.json`));
  assert.equal(await run, null);
});

test("an answer for one terminal never answers another terminal's question", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  keepBeating(t, h, { terminal: "t1" });
  keepBeating(t, h, { terminal: "t2" });
  const first = ask(call([pick], "toolu_A", "s-a"), envFor(h, "t1"), fast);
  const second = ask(call([pick], "toolu_B", "s-b"), envFor(h, "t2"), fast);
  const qa = await questionFile(h, "toolu_A");
  const qb = await questionFile(h, "toolu_B");
  assert.equal(qa.terminal, "t1");
  assert.equal(qb.terminal, "t2");
  answer(h, qa, { "Which framework?": "React" });
  assert.equal((await first).hookSpecificOutput.updatedInput.answers["Which framework?"], "React");
  await sleep(100);
  assert.ok(existsSync(join(rootOf(h), "questions", "toolu_B.json")));
  answer(h, qb, { "Which framework?": "Vue" });
  assert.equal((await second).hookSpecificOutput.updatedInput.answers["Which framework?"], "Vue");
});

test("an answer the mod writes just before it removes the question still resumes Claude", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const run = ask(call(), envFor(h), { pollMs: 300 });
  const q = await questionFile(h, "toolu_01A");
  answer(h, q, { "Which framework?": "React" });
  rmSync(join(rootOf(h), "questions", `${q.id}.json`));
  assert.equal((await run).hookSpecificOutput.updatedInput.answers["Which framework?"], "React");
});

test("a valid answer left at the call's answer path before the call is never returned", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  mkdirSync(join(rootOf(h), "answers"), { recursive: true });
  answer(h, { id: "toolu_01A", terminal: "t1y", session_id: "s-1" }, { "Which framework?": "React" });
  assert.equal(await ask(call(), envFor(h), { ...fast, deadlineMs: 200 }), null);
  assert.deepEqual(leftovers(h), []);
});

test("with both calls pending, an answer at A's path carrying B's terminal and session is refused while B still resolves", async (t) => {
  const h = home(t);
  keepBeating(t, h, { terminal: "t1" });
  keepBeating(t, h, { terminal: "t2" });
  const first = ask(call([pick], "toolu_A", "s-a"), envFor(h, "t1"), fast);
  const second = ask(call([pick], "toolu_B", "s-b"), envFor(h, "t2"), fast);
  const qa = await questionFile(h, "toolu_A");
  const qb = await questionFile(h, "toolu_B");
  answer(h, qa, { "Which framework?": "React" }, { terminal: qb.terminal, session_id: qb.session_id });
  assert.equal(await first, null);
  assert.ok(existsSync(join(rootOf(h), "questions", "toolu_B.json")));
  answer(h, qb, { "Which framework?": "Vue" });
  assert.equal((await second).hookSpecificOutput.updatedInput.answers["Which framework?"], "Vue");
});

test("a fresh beat with questions/ taken by a plain file gives no answer, throws nothing and leaves no files", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  writeFileSync(join(rootOf(h), "questions"), "");
  assert.equal(await ask(call(), envFor(h), fast), null);
  assert.deepEqual(readdirSync(rootOf(h)).sort(), ["panels", "questions"]);
});

test("a run that is not the terminal's interactive session steps aside, even under a fresh panel beat", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  for (const entrypoint of ["sdk-cli", "", undefined]) {
    const env = envFor(h, "t1y", entrypoint);
    if (entrypoint === undefined) delete env.CLAUDE_CODE_ENTRYPOINT;
    assert.equal(await ask(call(), env, fast), null);
  }
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("an answer file tagged with another terminal, session, id or protocol is refused, and the dialog shows", async (t) => {
  for (const extra of [{ terminal: "t2" }, { session_id: "s-other" }, { id: "toolu_other" }, { protocol: 2 }]) {
    const h = home(t);
    keepBeating(t, h);
    const run = ask(call(), envFor(h), fast);
    answer(h, await questionFile(h, "toolu_01A"), { "Which framework?": "React" }, extra);
    assert.equal(await run, null, JSON.stringify(extra));
    assert.deepEqual(leftovers(h), []);
  }
});

test("an answers map that misses, adds or blanks a question is refused, and the dialog shows", async (t) => {
  for (const answers of [
    { "Which framework?": "React" },
    { "Which framework?": "React", "Which checks?": "Lint", "Extra?": "x" },
    { "Which framework?": "React", "Which checks?": "  " },
    { "Which framework?": "React", "Which checks?": ["Lint"] },
    ["React", "Lint"],
    null,
  ]) {
    const h = home(t);
    keepBeating(t, h);
    const run = ask(call([pick, many]), envFor(h), fast);
    answer(h, await questionFile(h, "toolu_01A"), answers);
    assert.equal(await run, null, JSON.stringify(answers));
  }
});

test("the hook steps aside with no terminal, a terminal id that is not a plain name, or no Herdr config folder", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  assert.equal(await ask(call(), envFor(h, null), fast), null);
  assert.equal(await ask(call(), envFor(h, ""), fast), null);
  assert.equal(await ask(call(), envFor(h, "../t1"), fast), null);
  assert.equal(await ask(call(), { HC_TERMINAL_ID: "t1", CLAUDE_CODE_ENTRYPOINT: "cli" }, fast), null);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
  const bare = home(t, { app: false });
  assert.equal(bridgeRoot({ HOME: bare }), null);
  assert.equal(await ask(call(), envFor(bare), fast), null);
  assert.equal(existsSync(join(bare, ".config")), false);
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
