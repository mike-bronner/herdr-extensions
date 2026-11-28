import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const plugin = fileURLToPath(new URL("../plugin", import.meta.url));
const hooks = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf8")).hooks;
const commandFor = (event, at = 0) => hooks[event][at].hooks[0].command;

function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".config", "herdr-app", "agent-chat"), { recursive: true });
  return dir;
}

const rootOf = (h) => join(h, ".config", "herdr-app", "agent-chat");

function run(event, input, env, raw = false, at = 0) {
  const child = spawn("/bin/sh", ["-c", commandFor(event, at)], {
    env: { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: plugin, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const started = Date.now();
  const done = new Promise((resolve) => {
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr, ms: Date.now() - started }));
  });
  child.stdin.on("error", () => {});
  child.stdin.end(raw ? input : JSON.stringify(input));
  return { child, done };
}

const call = {
  hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_use_id: "toolu_cli", session_id: "s-cli", cwd: "/work",
  tool_input: { questions: [{ question: "Ship it?", header: "Ship", multiSelect: false, options: [{ label: "Yes", description: "" }, { label: "No", description: "" }] }] },
};

async function questionFile(h, ms = 3000) {
  const path = join(rootOf(h), "questions", "toolu_cli.json");
  const end = Date.now() + ms;
  while (!existsSync(path)) {
    if (Date.now() > end) throw new Error("no question file");
    await sleep(10);
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

test("outside Herdr the AskUserQuestion hook prints nothing and exits 0, so the dialog shows", async (t) => {
  const h = home(t);
  const { done } = run("PreToolUse", call, { HOME: h, CLAUDE_CODE_ENTRYPOINT: "cli" });
  const r = await done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("in Herdr the AskUserQuestion hook writes the question, prints nothing and returns at once, so the dialog shows", async (t) => {
  const h = home(t);
  const { done } = run("PreToolUse", call, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" });
  const r = await done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.ok(r.ms < 2000, `took ${r.ms}ms`);
  const q = await questionFile(h, 0);
  assert.deepEqual([q.id, q.terminal, q.session_id, q.questions], ["toolu_cli", "t1y", "s-cli", call.tool_input.questions]);
});

test("the AskUserQuestion hook asks Claude Code for a short timeout, because it never waits", () => {
  assert.ok(hooks.PreToolUse[0].hooks[0].timeout <= 10);
  assert.equal(hooks.PreToolUse[0].matcher, "AskUserQuestion");
});

test("the PostToolUse hook removes the answered question and prints nothing", async (t) => {
  const h = home(t);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  await run("PreToolUse", call, env).done;
  assert.equal(hooks.PostToolUse[0].matcher, "AskUserQuestion");
  const r = await run("PostToolUse", { ...call, hook_event_name: "PostToolUse", tool_response: {} }, env).done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(join(rootOf(h), "questions")), []);
});

test("the Stop hook clears the terminal's open questions", async (t) => {
  const h = home(t);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  await run("PreToolUse", call, env).done;
  const r = await run("Stop", { session_id: "s-cli", last_assistant_message: "Stopped." }, env).done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(join(rootOf(h), "questions")), []);
});

const tool = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "toolu_bash", session_id: "s-cli", cwd: "/work", tool_input: { command: "rm -rf build", description: "Clean" } };
const asked = { hook_event_name: "PermissionRequest", tool_name: "Bash", session_id: "s-cli", cwd: "/work", tool_input: { command: "rm -rf build", description: "Clean" }, permission_suggestions: [] };

test("the call hook runs for every tool, and the PermissionRequest hook writes the prompt under the call's id and prints no decision", async (t) => {
  const h = home(t);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  assert.equal(hooks.PreToolUse[1].matcher, undefined);
  assert.equal(hooks.PermissionRequest[0].matcher, undefined);
  assert.ok(hooks.PreToolUse[1].hooks[0].timeout <= 10 && hooks.PermissionRequest[0].hooks[0].timeout <= 10);
  const pre = await run("PreToolUse", tool, env, false, 1).done;
  const r = await run("PermissionRequest", asked, env).done;
  for (const out of [pre, r]) assert.deepEqual([out.code, out.stdout, out.stderr], [0, "", ""]);
  const doc = JSON.parse(readFileSync(join(rootOf(h), "permissions", "toolu_bash.json"), "utf8"));
  assert.deepEqual([doc.id, doc.terminal, doc.tool_name, doc.tool_input], ["toolu_bash", "t1y", "Bash", asked.tool_input]);
});

test("outside Herdr the call and PermissionRequest hooks write nothing and print nothing", async (t) => {
  const h = home(t);
  const env = { HOME: h, CLAUDE_CODE_ENTRYPOINT: "cli" };
  const pre = await run("PreToolUse", tool, env, false, 1).done;
  const r = await run("PermissionRequest", asked, env).done;
  for (const out of [pre, r]) assert.deepEqual([out.code, out.stdout, out.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(rootOf(h)), []);
});

const start = { hook_event_name: "SessionStart", session_id: "s-cli", cwd: "/work", transcript_path: "/home/me/.claude/projects/-work/s-cli.jsonl", source: "startup" };

test("a headless run in a Herdr terminal steps aside in every hook", async (t) => {
  const h = home(t);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };
  const ask = await run("PreToolUse", call, env).done;
  const settled = await run("PostToolUse", call, env).done;
  const stop = await run("Stop", { last_assistant_message: "hi" }, env).done;
  const session = await run("SessionStart", start, env).done;
  for (const r of [ask, settled, stop, session]) assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(rootOf(h)), []);
});

test("with no node on the PATH every hook prints nothing and exits 0", async (t) => {
  const h = home(t);
  const PATH = "/usr/bin:/bin";
  assert.notEqual(spawnSync("/bin/sh", ["-c", "command -v node"], { env: { PATH } }).status, 0);
  const env = { PATH, HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  for (const event of ["PreToolUse", "PostToolUse", "Stop", "SessionStart"]) {
    const r = await run(event, event === "SessionStart" ? start : call, env).done;
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""], event);
  }
  for (const [event, at] of [["PreToolUse", 1], ["PermissionRequest", 0]]) {
    const r = await run(event, event === "PreToolUse" ? tool : asked, env, false, at).done;
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""], event);
  }
  assert.deepEqual(readdirSync(rootOf(h)), []);
});

test("stdin that is not JSON gives exit 0 and no output or bridge writes, in every hook", async (t) => {
  const h = home(t);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  for (const [event, at] of [["PreToolUse", 0], ["PreToolUse", 1], ["PermissionRequest", 0], ["PostToolUse", 0], ["Stop", 0], ["SessionStart", 0]]) {
    const r = await run(event, "{not json", env, true, at).done;
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""], event);
  }
  assert.deepEqual(readdirSync(rootOf(h)), []);
});

test("the Stop hook writes the final message for its terminal and prints nothing", async (t) => {
  const h = home(t);
  const { done } = run("Stop", { session_id: "s-cli", cwd: "/work", last_assistant_message: "All **done**." }, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" });
  const r = await done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  const doc = JSON.parse(readFileSync(join(rootOf(h), "messages", "t1y.json"), "utf8"));
  assert.equal(doc.message, "All **done**.");
  assert.equal(doc.terminal, "t1y");
});

test("outside Herdr the Stop hook writes nothing", async (t) => {
  const h = home(t);
  const r = await run("Stop", { last_assistant_message: "hi" }, { HOME: h, CLAUDE_CODE_ENTRYPOINT: "cli" }).done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(existsSync(join(rootOf(h), "messages")), false);
});

test("the SessionStart hook records its terminal's transcript and prints nothing, so Claude gets no added context", async (t) => {
  const h = home(t);
  const r = await run("SessionStart", start, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" }).done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  const doc = JSON.parse(readFileSync(join(rootOf(h), "sessions", "t1y.json"), "utf8"));
  assert.deepEqual([doc.protocol, doc.terminal, doc.session_id, doc.transcript_path, doc.source], [1, "t1y", "s-cli", start.transcript_path, "startup"]);
  assert.equal(typeof doc.at, "number");
});

test("outside Herdr the SessionStart hook writes nothing", async (t) => {
  const h = home(t);
  const r = await run("SessionStart", start, { HOME: h, CLAUDE_CODE_ENTRYPOINT: "cli" }).done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(existsSync(join(rootOf(h), "sessions")), false);
});

test("with no ~/.config/herdr-app folder the call and PermissionRequest hooks create nothing and print nothing", async (t) => {
  const h = mkdtempSync(join(tmpdir(), "agent-chat-bare-"));
  t.after(() => rmSync(h, { recursive: true, force: true }));
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const pre = await run("PreToolUse", tool, env, false, 1).done;
  const r = await run("PermissionRequest", asked, env).done;
  for (const out of [pre, r]) assert.deepEqual([out.code, out.stdout, out.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(h), []);
});
