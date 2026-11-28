import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const PROTOCOL = 1;

const NAME = /^[A-Za-z0-9_-]{1,128}$/;

export function bridgeRoot(env) {
  if (!env.HOME) return null;
  const app = join(env.HOME, ".config", "herdr-app");
  try {
    return statSync(app).isDirectory() ? join(app, "agent-chat") : null;
  } catch {
    return null;
  }
}

export function terminalOf(env) {
  if (env.CLAUDE_CODE_ENTRYPOINT !== "cli") return null;
  return NAME.test(env.HC_TERMINAL_ID ?? "") ? env.HC_TERMINAL_ID : null;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

const PRIVATE = 0o600;

function writeJson(path, doc, mode) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc), mode === undefined ? undefined : { mode });
  renameSync(tmp, path);
}

function questionsOf(input) {
  const questions = input?.tool_input?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const texts = questions.map((q) => q?.question);
  if (texts.some((t) => typeof t !== "string" || !t) || new Set(texts).size !== texts.length) return null;
  return texts;
}

export function pending(input, env) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  const texts = questionsOf(input);
  if (!terminal || !root || !texts || input.tool_name !== "AskUserQuestion") return null;
  if (!NAME.test(input.tool_use_id ?? "") || typeof input.session_id !== "string" || !input.session_id) return null;
  const id = input.tool_use_id;
  return { root, terminal, texts, id, question: join(root, "questions", `${id}.json`) };
}

export function ask(input, env, now = Date.now()) {
  const p = pending(input, env);
  if (!p) return false;
  try {
    mkdirSync(join(p.root, "questions"), { recursive: true });
    writeJson(p.question, {
      protocol: PROTOCOL,
      id: p.id,
      terminal: p.terminal,
      session_id: input.session_id,
      cwd: input.cwd,
      transcript_path: input.transcript_path,
      asked_at: now,
      questions: input.tool_input.questions,
    });
    return true;
  } catch {
    return false;
  }
}

function drop(path, terminal) {
  if (readJson(path)?.terminal !== terminal) return false;
  rmSync(path, { force: true });
  return true;
}

export function settle(input, env) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  if (!terminal || !root || input?.tool_name !== "AskUserQuestion" || !NAME.test(input.tool_use_id ?? "")) return false;
  try {
    return drop(join(root, "questions", `${input.tool_use_id}.json`), terminal);
  } catch {
    return false;
  }
}

export function clearQuestions(root, terminal, folder = "questions") {
  let names;
  try {
    names = readdirSync(join(root, folder));
  } catch {
    return 0;
  }
  let cleared = 0;
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    try {
      if (drop(join(root, folder, name), terminal)) cleared += 1;
    } catch {}
  }
  return cleared;
}

function dropCalls(root, terminal) {
  try {
    rmSync(join(root, "calls", terminal), { recursive: true, force: true });
  } catch {}
}

export function recordStop(input, env, now = Date.now()) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  if (!terminal || !root || !input || typeof input !== "object") return false;
  const tasks = input.background_tasks;
  if (tasks === undefined || (Array.isArray(tasks) && tasks.length === 0)) {
    clearQuestions(root, terminal);
    clearQuestions(root, terminal, "permissions");
    dropCalls(root, terminal);
  }
  const message = input.last_assistant_message;
  if (typeof message !== "string" || !message.trim()) return false;
  try {
    const dir = join(root, "messages");
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, `${terminal}.json`), {
      protocol: PROTOCOL,
      terminal,
      session_id: input.session_id,
      cwd: input.cwd,
      transcript_path: input.transcript_path,
      at: now,
      message,
    });
    return true;
  } catch {
    return false;
  }
}

export function recordSession(input, env, now = Date.now()) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  if (!terminal || !root || !input || typeof input !== "object") return false;
  clearQuestions(root, terminal);
  clearQuestions(root, terminal, "permissions");
  dropCalls(root, terminal);
  const session = input.session_id;
  const transcript = input.transcript_path;
  if (typeof session !== "string" || !session || typeof transcript !== "string" || !transcript) return false;
  try {
    const dir = join(root, "sessions");
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, `${terminal}.json`), {
      protocol: PROTOCOL,
      terminal,
      session_id: session,
      cwd: input.cwd,
      transcript_path: transcript,
      source: typeof input.source === "string" ? input.source : undefined,
      at: now,
    });
    return true;
  } catch {
    return false;
  }
}

const MAIN = "main";

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const canonical = (value) => JSON.stringify(value, (_key, part) => (isObject(part) ? Object.fromEntries(Object.keys(part).sort().map((key) => [key, part[key]])) : part));

function callOf(input, env) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  if (!terminal || !root || !isObject(input)) return null;
  const agent = input.agent_id === undefined || input.agent_id === null ? MAIN : NAME.test(input.agent_id) && input.agent_id !== MAIN ? input.agent_id : null;
  if (!agent || typeof input.tool_name !== "string" || !input.tool_name || input.tool_name === "AskUserQuestion") return null;
  if (typeof input.session_id !== "string" || !input.session_id || !isObject(input.tool_input)) return null;
  return { root, terminal, agent, path: join(root, "calls", terminal, `${agent}.json`) };
}

export function recordCall(input, env, now = Date.now()) {
  const c = callOf(input, env);
  if (!c || !NAME.test(input.tool_use_id ?? "")) return false;
  try {
    const before = readJson(c.path)?.tool_use_id;
    if (before !== input.tool_use_id && NAME.test(before ?? "")) drop(join(c.root, "permissions", `${before}.json`), c.terminal);
    mkdirSync(dirname(c.path), { recursive: true });
    writeJson(c.path, {
      protocol: PROTOCOL,
      terminal: c.terminal,
      session_id: input.session_id,
      agent_id: c.agent === MAIN ? null : c.agent,
      tool_use_id: input.tool_use_id,
      tool_name: input.tool_name,
      tool_input: input.tool_input,
      at: now,
    }, PRIVATE);
    return true;
  } catch {
    return false;
  }
}

export function recordPermission(input, env, now = Date.now()) {
  const c = callOf(input, env);
  if (!c) return false;
  const call = readJson(c.path);
  if (!isObject(call) || call.protocol !== PROTOCOL || call.terminal !== c.terminal || call.session_id !== input.session_id) return false;
  if (call.tool_name !== input.tool_name || !NAME.test(call.tool_use_id ?? "") || canonical(call.tool_input) !== canonical(input.tool_input)) return false;
  try {
    const dir = join(c.root, "permissions");
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, `${call.tool_use_id}.json`), {
      protocol: PROTOCOL,
      id: call.tool_use_id,
      terminal: c.terminal,
      session_id: input.session_id,
      agent_id: c.agent === MAIN ? undefined : c.agent,
      agent_type: c.agent !== MAIN && typeof input.agent_type === "string" ? input.agent_type : undefined,
      cwd: input.cwd,
      transcript_path: input.transcript_path,
      asked_at: now,
      tool_name: input.tool_name,
      tool_input: input.tool_input,
    }, PRIVATE);
    return true;
  } catch {
    return false;
  }
}

export async function readStdin(stream = process.stdin) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}
