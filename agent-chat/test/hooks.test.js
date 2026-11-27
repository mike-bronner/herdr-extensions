import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { DEADLINE_MS } from "../plugin/hooks/bridge.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const plugin = fileURLToPath(new URL("../plugin", import.meta.url));
const hooks = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf8")).hooks;
const commandFor = (event) => hooks[event][0].hooks[0].command;

function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "agent-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".config", "herdr-app", "agent-chat"), { recursive: true });
  return dir;
}

const rootOf = (h) => join(h, ".config", "herdr-app", "agent-chat");

function keepBeating(t, h) {
  mkdirSync(join(rootOf(h), "panels", "t1y"), { recursive: true });
  const write = () => writeFileSync(join(rootOf(h), "panels", "t1y", "p1.json"), JSON.stringify({ protocol: 1, terminal: "t1y", at: Date.now(), showing: ["toolu_cli"] }));
  write();
  const timer = setInterval(write, 200);
  t.after(() => clearInterval(timer));
}

function run(event, input, env, raw = false) {
  const child = spawn("/bin/sh", ["-c", commandFor(event)], {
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
  keepBeating(t, h);
  const { done } = run("PreToolUse", call, { HOME: h, CLAUDE_CODE_ENTRYPOINT: "cli" });
  const r = await done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.equal(existsSync(join(rootOf(h), "questions")), false);
});

test("with no panel beat the AskUserQuestion hook prints nothing and ends well within 2 seconds", async (t) => {
  const h = home(t);
  const { done } = run("PreToolUse", call, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" });
  const r = await done;
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.ok(r.ms < 2000, `took ${r.ms}ms`);
});

test("with a live mod the AskUserQuestion hook prints the allow decision carrying the mod's answer", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const { done } = run("PreToolUse", call, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" });
  const q = await questionFile(h);
  assert.equal(q.terminal, "t1y");
  writeFileSync(join(rootOf(h), "answers", "toolu_cli.json"), JSON.stringify({ protocol: 1, id: q.id, terminal: q.terminal, session_id: q.session_id, answers: { "Ship it?": "Yes" } }));
  const r = await done;
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { ...call.tool_input, answers: { "Ship it?": "Yes" } },
    },
  });
  assert.deepEqual(readdirSync(join(rootOf(h), "questions")), []);
});

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  test(`a hook stopped with ${signal} while it waits clears its question and prints nothing`, async (t) => {
    const h = home(t);
    keepBeating(t, h);
    const { child, done } = run("PreToolUse", call, { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" });
    await questionFile(h);
    child.kill(signal);
    const r = await done;
    assert.deepEqual([r.code, r.stdout], [0, ""]);
    assert.deepEqual(readdirSync(join(rootOf(h), "questions")), []);
  });
}

test("the hook's own deadline ends before Claude Code's PreToolUse timeout", () => {
  assert.ok(DEADLINE_MS < hooks.PreToolUse[0].hooks[0].timeout * 1000);
});

const start = { hook_event_name: "SessionStart", session_id: "s-cli", cwd: "/work", transcript_path: "/home/me/.claude/projects/-work/s-cli.jsonl", source: "startup" };

test("a headless run in a Herdr terminal steps aside in every hook", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };
  const ask = await run("PreToolUse", call, env).done;
  const stop = await run("Stop", { last_assistant_message: "hi" }, env).done;
  const session = await run("SessionStart", start, env).done;
  for (const r of [ask, stop, session]) assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  assert.deepEqual(readdirSync(rootOf(h)), ["panels"]);
});

test("with no node on the PATH every hook prints nothing and exits 0", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const PATH = "/usr/bin:/bin";
  assert.notEqual(spawnSync("/bin/sh", ["-c", "command -v node"], { env: { PATH } }).status, 0);
  const env = { PATH, HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  for (const event of ["PreToolUse", "Stop", "SessionStart"]) {
    const r = await run(event, event === "SessionStart" ? start : call, env).done;
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""], event);
  }
  assert.deepEqual(readdirSync(rootOf(h)), ["panels"]);
});

test("stdin that is not JSON gives exit 0 and no output or bridge writes, in every hook", async (t) => {
  const h = home(t);
  keepBeating(t, h);
  const env = { HOME: h, HC_TERMINAL_ID: "t1y", CLAUDE_CODE_ENTRYPOINT: "cli" };
  for (const event of ["PreToolUse", "Stop", "SessionStart"]) {
    const r = await run(event, "{not json", env, true).done;
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""], event);
  }
  assert.deepEqual(readdirSync(rootOf(h)), ["panels"]);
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
