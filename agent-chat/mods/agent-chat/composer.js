export const CLEAR_KEY = "cmd-shift-backspace";
export const PICK_KEY = "cmd-o";
export const BOX_FILES_KEY = "alt-tab";
export const COMPOSE_ROWS = [1, 8];
export const draftKey = (id) => `agent-chat.draft.${id}`;

export const boxKey = (event) => ({ [PICK_KEY]: "pick", [CLEAR_KEY]: "clear", [BOX_FILES_KEY]: "files" })[event?.keystroke] ?? null;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

function fenceOf(text) {
  let open = null;
  for (const line of String(text ?? "").split("\n")) {
    const m = FENCE.exec(line);
    if (!m) continue;
    const mark = m[1][0];
    if (!open && !(mark === "`" && m[2].includes("`"))) open = { mark, size: m[1].length };
    else if (open && mark === open.mark && m[1].length >= open.size && !m[2].trim()) open = null;
  }
  return open;
}

export const openFence = (text) => fenceOf(text) !== null;

export function opensBlock(text, range) {
  const at = range?.start;
  if (typeof text !== "string" || !Number.isInteger(at) || at !== range.end || at < 3 || at > text.length) return null;
  const k = text.lastIndexOf("\n", at - 1) + 1;
  if (text.slice(k, at) !== "```" || openFence(text.slice(0, k))) return null;
  const rest = text.slice(at);
  const end = rest.includes("\n") ? rest.indexOf("\n") : rest.length;
  return { before: text.slice(0, Math.max(0, k - 1)), code: rest.slice(0, end), after: rest.slice(end + 1) };
}

const longestRun = (code) => Array.from(code.matchAll(/`+/g)).reduce((most, m) => Math.max(most, m[0].length), 0);

const fenced = (code) => {
  const fence = "`".repeat(Math.max(3, longestRun(code) + 1));
  return `${fence}\n${code}\n${fence}`;
};

const closed = (text) => {
  const open = fenceOf(text);
  return open ? `${text}\n${open.mark.repeat(open.size)}` : text;
};

export const joinParts = (parts) => parts
  .map((part, at) => (part.kind === "code" ? fenced(part.text) : at < parts.length - 1 ? closed(part.text) : part.text))
  .filter((text, at) => parts[at].kind === "code" || text !== "")
  .join("\n");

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
