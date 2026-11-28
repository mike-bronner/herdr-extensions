import { FILES_ACTION, FILES_KEY } from "./attach.js";

export const COMPOSE_CONTEXT = "AgentChatComposer";
export const ENTER_ACTION = "agent_chat_compose_enter";
export const NEWLINE_ACTION = "agent_chat_compose_newline";
export const CLEAR_ACTION = "agent_chat_compose_clear";
export const CLEAR_KEY = "cmd-shift-backspace";
export const PICK_ACTION = "agent_chat_compose_pick";
export const PICK_KEY = "cmd-o";
export const COMPOSE_ROWS = [1, 8];
export const ANSWER_CONTEXT = "AgentChatAnswer";
export const draftKey = (terminal) => `agent-chat.draft.${terminal}`;

const INNER = `${COMPOSE_CONTEXT} > !AgentChatComposerNone`;
const ANSWER_INNER = `${ANSWER_CONTEXT} > !AgentChatComposerNone`;

export const plainBindings = () => [
  { keystroke: "enter", action: ENTER_ACTION, context: COMPOSE_CONTEXT },
  { keystroke: "shift-enter", action: NEWLINE_ACTION, context: COMPOSE_CONTEXT },
  { keystroke: CLEAR_KEY, action: CLEAR_ACTION, context: COMPOSE_CONTEXT },
  { keystroke: PICK_KEY, action: PICK_ACTION, context: COMPOSE_CONTEXT },
  { keystroke: FILES_KEY, action: FILES_ACTION, context: COMPOSE_CONTEXT },
  { keystroke: FILES_KEY, action: FILES_ACTION, context: ANSWER_CONTEXT },
];

export const innerBindings = () => [
  { keystroke: "enter", action: ENTER_ACTION, context: INNER },
  { keystroke: "shift-enter", action: NEWLINE_ACTION, context: INNER },
  { keystroke: CLEAR_KEY, action: CLEAR_ACTION, context: INNER },
  { keystroke: PICK_KEY, action: PICK_ACTION, context: INNER },
  { keystroke: FILES_KEY, action: FILES_ACTION, context: INNER },
  { keystroke: FILES_KEY, action: FILES_ACTION, context: ANSWER_INNER },
];

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function openFence(text) {
  let open = null;
  for (const line of String(text ?? "").split("\n")) {
    const m = FENCE.exec(line);
    if (!m) continue;
    const mark = m[1][0];
    if (!open && !(mark === "`" && m[2].includes("`"))) open = { mark, size: m[1].length };
    else if (open && mark === open.mark && m[1].length >= open.size && !m[2].trim()) open = null;
  }
  return open !== null;
}

export function withoutNewline(prev, now, range) {
  const at = range?.start;
  if (typeof prev !== "string" || typeof now !== "string" || prev === now || !Number.isInteger(at) || at < 1 || at > now.length) return null;
  const k = now.lastIndexOf("\n", at - 1);
  if (k === -1 || !/^[ \t]*$/.test(now.slice(k + 1, at))) return null;
  const tail = now.slice(at);
  const end = prev.length - tail.length;
  if (end < k || now.slice(0, k) !== prev.slice(0, k) || prev.slice(end) !== tail || prev.slice(k, end).includes("\n")) return null;
  return { text: prev, at: k };
}

export function afterEnter(prev, now, range, shift) {
  const undone = withoutNewline(prev, now, range);
  const text = undone?.text ?? now;
  const at = undone?.at ?? range?.start ?? text.length;
  if (shift || openFence(text.slice(0, at))) return undone ? { act: "keep" } : { act: "newline" };
  return { act: "send", text };
}

function docOf(result) {
  try {
    const doc = JSON.parse(result?.stdout ?? "");
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

export function earlyWhy(claude, cards, permission = false) {
  if (!claude) return "no Claude Code session runs in this terminal";
  if (cards > 0 && permission) return "Claude is asking for permission, so answer the card first";
  if (cards > 0) return "Claude is asking a question, so answer it first";
  return null;
}

export function statusWhy(result) {
  const doc = docOf(result);
  if (result?.code !== 0 || !doc || doc.error) return "the panel could not read the terminal's state";
  const status = doc.status;
  if (status?.state !== "blocked") return null;
  if (status.kind === "question") return "Claude is waiting on a question in the terminal";
  if (status.kind === "permission") return "Claude is waiting on a permission prompt in the terminal";
  return "Claude is waiting on you in the terminal";
}

export function stopWhy(result) {
  const why = statusWhy(result);
  if (why) return why;
  return docOf(result).status?.state === "working" ? null : "Claude is not working, so there is no turn to stop";
}

export function sendButton({ sending = false, stopping = false, text = "", working = false } = {}) {
  if (stopping) return { label: "Stopping…", act: null };
  if (sending) return { label: "Sending…", act: null };
  if (String(text ?? "").trim()) return { label: working ? "Queue" : "Send", act: "send" };
  return working ? { label: "Stop", act: "stop" } : { label: "Send", act: null };
}

export function sentWhy(result, unconfirmed = "hc did not confirm the send, so check the terminal before you send again") {
  const doc = docOf(result);
  if (result?.code === 0 && doc && !doc.error && doc.started !== false) return null;
  if (typeof doc?.error?.message === "string") return `hc refused it: ${doc.error.message}`;
  return unconfirmed;
}

export const stoppedWhy = (result) => sentWhy(result, "hc did not confirm the Esc, so check the terminal");

export const sendArgs = (terminal, text) => ["send", "--json", terminal, "--", text];
export const sendNowArgs = (terminal) => ["keys", "--json", terminal, "ctrl+enter"];
export const stopArgs = (terminal) => ["keys", "--json", terminal, "esc"];

const sentForm = (text) => String(text ?? "").replace(/\r\n?/g, "\n").trim();

export const sentKey = (terminal) => `agent-chat.sent.${terminal}`;

export function sentTexts(terminal, limit = 200, store = null) {
  const key = terminal ? sentKey(terminal) : null;
  const storage = () => store ?? (typeof localStorage === "undefined" ? null : localStorage);
  let texts = [];
  const load = () => {
    try {
      const list = key ? JSON.parse(storage()?.getItem(key) ?? "null") : null;
      if (Array.isArray(list)) texts = list.filter((text) => typeof text === "string").slice(-limit);
    } catch {}
    return texts;
  };
  return {
    add(text) {
      const form = sentForm(text);
      if (!form) return;
      texts = [...load(), form].slice(-limit);
      try {
        if (key) storage()?.setItem(key, JSON.stringify(texts));
      } catch {}
    },
    has(text) {
      const form = sentForm(text);
      return Boolean(form) && load().includes(form);
    },
  };
}
