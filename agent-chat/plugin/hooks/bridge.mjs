import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const PROTOCOL = 1;
export const STALE_MS = 1500;
export const SKEW_MS = 250;
export const SHOW_MS = 1500;
export const POLL_MS = 100;
export const DEADLINE_MS = 540000;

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

export function panelState(root, terminal, id, now) {
  let names;
  try {
    names = readdirSync(join(root, "panels", terminal));
  } catch {
    return "none";
  }
  const beats = names.filter((name) => name.endsWith(".json")).map((name) => readJson(join(root, "panels", terminal, name)));
  const at = now ?? Date.now();
  const fresh = beats.filter((beat) => beat?.protocol === PROTOCOL && beat.terminal === terminal && Number.isFinite(beat.at) && at - beat.at >= -SKEW_MS && at - beat.at <= STALE_MS);
  if (fresh.some((beat) => Array.isArray(beat.showing) && beat.showing.includes(id))) return "showing";
  return fresh.length ? "alive" : "none";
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
  return {
    root, terminal, texts, id,
    question: join(root, "questions", `${id}.json`),
    answer: join(root, "answers", `${id}.json`),
  };
}

export function release(p) {
  rmSync(p.question, { force: true });
  rmSync(p.answer, { force: true });
}

function answersFrom(doc, p, input) {
  if (doc?.protocol !== PROTOCOL || doc.id !== p.id || doc.terminal !== p.terminal || doc.session_id !== input.session_id) return null;
  const answers = doc.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return null;
  const keys = Object.keys(answers);
  if (keys.length !== p.texts.length || !p.texts.every((t) => Object.hasOwn(answers, t))) return null;
  if (keys.some((k) => typeof answers[k] !== "string" || !answers[k].trim())) return null;
  return Object.fromEntries(p.texts.map((t) => [t, answers[t]]));
}

function allow(input, answers) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { ...input.tool_input, answers },
    },
  };
}

async function wait(p, input, pollMs, askedAt, deadline) {
  for (;;) {
    const gone = !existsSync(p.question);
    const doc = readJson(p.answer);
    if (doc !== undefined) {
      const answers = answersFrom(doc, p, input);
      return answers ? allow(input, answers) : null;
    }
    if (gone || Date.now() >= deadline) return null;
    const state = panelState(p.root, p.terminal, p.id);
    if (state === "none" || (state === "alive" && Date.now() - askedAt > SHOW_MS)) return null;
    await sleep(pollMs);
  }
}

export async function ask(input, env, { pollMs = POLL_MS, deadlineMs = DEADLINE_MS } = {}) {
  const p = pending(input, env);
  if (!p || panelState(p.root, p.terminal, p.id) === "none") return null;
  try {
    mkdirSync(join(p.root, "questions"), { recursive: true });
    mkdirSync(join(p.root, "answers"), { recursive: true });
    rmSync(p.answer, { force: true });
    const askedAt = Date.now();
    const deadline = askedAt + deadlineMs;
    writeJson(p.question, {
      protocol: PROTOCOL,
      id: p.id,
      terminal: p.terminal,
      session_id: input.session_id,
      cwd: input.cwd,
      transcript_path: input.transcript_path,
      asked_at: askedAt,
      expires_at: deadline,
      pid: process.pid,
      questions: input.tool_input.questions,
    });
    return await wait(p, input, pollMs, askedAt, deadline);
  } catch {
    return null;
  } finally {
    try { release(p); } catch {}
  }
}

export function recordStop(input, env, now = Date.now()) {
  const terminal = terminalOf(env);
  const root = bridgeRoot(env);
  const message = input?.last_assistant_message;
  if (!terminal || !root || typeof message !== "string" || !message.trim()) return false;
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
  const session = input?.session_id;
  const transcript = input?.transcript_path;
  if (!terminal || !root || typeof session !== "string" || !session || typeof transcript !== "string" || !transcript) return false;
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
