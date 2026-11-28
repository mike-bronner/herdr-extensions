import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

function writeJson(path, doc) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc));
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

export function clearQuestions(root, terminal) {
  let names;
  try {
    names = readdirSync(join(root, "questions"));
  } catch {
    return 0;
  }
  let cleared = 0;
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    try {
      if (drop(join(root, "questions", name), terminal)) cleared += 1;
    } catch {}
  }
  return cleared;
}

export function recordStop(input, env, now = Date.now()) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  if (!terminal || !root || !input || typeof input !== "object") return false;
  const tasks = input.background_tasks;
  if (tasks === undefined || (Array.isArray(tasks) && tasks.length === 0)) clearQuestions(root, terminal);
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

export async function readStdin(stream = process.stdin) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}
