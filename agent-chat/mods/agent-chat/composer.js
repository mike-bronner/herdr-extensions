export const CLEAR_KEY = "cmd-shift-backspace";
export const PICK_KEY = "cmd-o";
export const BOX_FILES_KEY = "alt-tab";
export const COMPOSE_ROWS = [1, 8];
export const draftKey = (id) => `agent-chat.draft.${id}`;

export const boxKey = (event) => ({ [PICK_KEY]: "pick", [CLEAR_KEY]: "clear", [BOX_FILES_KEY]: "files" })[event?.keystroke] ?? null;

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

export function sendButton({ stopping = false, text = "", working = false } = {}) {
  if (stopping) return { label: "Stopping…", act: null };
  if (String(text ?? "").trim()) return { label: working ? "Queue" : "Send", act: "send" };
  return working ? { label: "Stop", act: "stop" } : { label: "Send", act: null };
}

export const RING_STEPS = 8;

const amount = (value) => Number.isFinite(value) && value >= 0;

export function usageShown({ tokens, window, cost } = {}) {
  const used = amount(tokens) && amount(window) && window > 0 ? Math.min(100, Math.round((tokens / window) * 100)) : null;
  const ring = used === null ? null : Math.min(used < 100 ? RING_STEPS - 1 : RING_STEPS, Math.max(used > 0 ? 1 : 0, Math.round((used / 100) * RING_STEPS)));
  return { used, ring, cost: amount(cost) ? `$${cost.toFixed(2)}` : null };
}
