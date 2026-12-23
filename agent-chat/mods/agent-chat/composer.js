export const CLEAR_KEY = "cmd-shift-backspace";
export const PICK_KEY = "cmd-o";
export const BOX_FILES_KEY = "alt-tab";
export const COMPOSE_ROWS = [1, 8];
export const draftKey = (id) => `agent-chat.draft.${id}`;

export const boxKey = (event) => ({ [PICK_KEY]: "pick", [CLEAR_KEY]: "clear", [BOX_FILES_KEY]: "files" })[event?.keystroke] ?? null;

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)\r?$/;
const ITEM = /^(?: *(?:[-+*]|\d{1,9}[.)]) +)+/;

const width = (line) => {
  let col = 0;
  for (const c of line) {
    if (c === " ") col += 1;
    else if (c === "\t") col += 4 - (col % 4);
    else break;
  }
  return col;
};

const strip = (line, cols) => {
  let col = 0;
  let i = 0;
  while (col < cols && (line[i] === " " || line[i] === "\t")) {
    col += line[i] === "\t" ? 4 - (col % 4) : 1;
    i += 1;
  }
  return " ".repeat(Math.max(0, col - cols)) + line.slice(i);
};

const listAt = (line, list) => {
  if (!/\S/.test(line)) return list;
  const kept = list.filter((col) => col <= width(line));
  const item = ITEM.exec(line)?.[0].length;
  return item ? [...kept, item] : kept;
};

const opener = (line) => {
  const item = ITEM.exec(line)?.[0].length ?? 0;
  const m = FENCE.exec(line.slice(item));
  return m && !(m[2][0] === "`" && m[3].includes("`")) ? { mark: m[2][0], size: m[2].length, item } : null;
};

const ends = (line, open) => open.item > 0 && /\S/.test(line) && width(line) < open.item;

const closes = (line, open) => {
  const col = open.col ?? open.item;
  const m = width(line) >= col && FENCE.exec(strip(line, col));
  return Boolean(m) && m[2][0] === open.mark && m[2].length >= open.size && !m[3].trim();
};

const leaves = (line, col) => /\S/.test(line) && width(line) < col && (ITEM.test(line) || opener(line) !== null);

const openAt = (lines, i, list) => {
  const open = opener(lines[i]);
  if (!open || open.item || !list.length) return open;
  const col = list.at(-1);
  const rest = lines.slice(i + 1);
  const end = rest.findIndex((line) => leaves(line, col));
  return rest.slice(0, end < 0 ? rest.length : end).some((line) => closes(line, { ...open, col })) ? { ...open, col } : { ...open, item: col };
};

function fenceOf(text) {
  const lines = String(text ?? "").split("\n");
  let open = null;
  let list = [];
  lines.forEach((line, i) => {
    if (open && ends(line, open)) open = null;
    if (open) {
      if (closes(line, open)) open = null;
      return;
    }
    list = listAt(line, list);
    open = openAt(lines, i, list);
  });
  return open;
}

export const openFence = (text) => fenceOf(text) !== null;

export function opensBlock(text, range) {
  const at = range?.start;
  if (typeof text !== "string" || !Number.isInteger(at) || at !== range.end || at < 3 || at > text.length) return null;
  const k = text.lastIndexOf("\n", at - 1) + 1;
  const open = fenceOf(text.slice(0, k));
  if (text.slice(k, at) !== "```" || (open && !ends("```", open))) return null;
  const rest = text.slice(at);
  const end = rest.includes("\n") ? rest.indexOf("\n") : rest.length;
  return { before: text.slice(0, Math.max(0, k - 1)), code: rest.slice(0, end), after: rest.slice(end + 1) };
}

const longestRun = (code, mark) => Array.from(code.matchAll(new RegExp(`${mark}+`, "g"))).reduce((most, m) => Math.max(most, m[0].length), 0);

const fenced = (code, fence) => {
  const open = fence && opener(fence.open);
  if (open && !code.split("\n").some((line) => closes(line, open))) return `${fence.open}\n${code}\n${fence.close}`;
  const [, indent, run, info] = open ? FENCE.exec(fence.open) : [null, "", "```", ""];
  const mark = run[0].repeat(Math.max(run.length, longestRun(code, run[0]) + 1));
  return `${indent}${mark}${info}\n${code}\n${indent}${mark}`;
};

const closed = (text, next) => {
  const open = fenceOf(text);
  return open && !ends(next, open) ? `${text}\n${" ".repeat(open.item)}${open.mark.repeat(open.size)}` : text;
};

const written = (parts) => {
  const codes = parts.map((part) => (part.kind === "code" ? fenced(part.text, part.fence) : null));
  return parts
    .map((part, at) => codes[at] ?? (at < parts.length - 1 ? closed(part.text, codes[at + 1] ?? "") : part.text))
    .map((text, at) => (parts[at].kind === "code" || text !== "" || parts[at].keep ? text : null));
};

export const joinParts = (parts) => written(parts).filter((text) => text !== null).join("\n");

export function offsetIn(parts, i, offset) {
  const texts = written(parts);
  const head = texts.slice(0, i).reduce((sum, text) => (text === null ? sum : sum + text.length + 1), 0);
  const inner = parts[i].kind === "code" ? texts[i].indexOf("\n") + 1 : 0;
  return Math.min(joinParts(parts).length, head + inner + offset);
}

export function splitFences(text) {
  const whole = [{ kind: "text", text, keep: false, from: 0 }];
  if (typeof text !== "string") return whole;
  const lines = text.split("\n");
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
  const plain = (from, to) => {
    const kept = lines.slice(from, to).join("\n");
    return { kind: "text", text: kept, keep: to > from && kept === "", from: starts[from] };
  };
  const parts = [];
  let open = null;
  let list = [];
  let from = 0;
  lines.forEach((line, i) => {
    if (open && ends(line, open)) open = null;
    if (!open) {
      list = listAt(line, list);
      const fence = openAt(lines, i, list);
      open = fence && { ...fence, at: i };
      return;
    }
    if (!closes(line, open)) return;
    if (i > open.at + 1 && !open.item) {
      parts.push(plain(from, open.at), { kind: "code", text: lines.slice(open.at + 1, i).join("\n"), fence: { open: lines[open.at], close: line }, from: starts[open.at + 1] });
      from = i + 1;
    }
    open = null;
  });
  parts.push(plain(from, lines.length));
  return parts.length > 1 && joinParts(parts) === text ? parts : whole;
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

export function sendButton({ stopping = false, text = "", working = false, queues = working } = {}) {
  if (stopping) return { label: "Stopping…", act: null };
  if (String(text ?? "").trim()) return { label: queues ? "Queue" : "Send", act: "send" };
  return working ? { label: "Stop", act: "stop" } : { label: "Send", act: null };
}

export const RING_STEPS = 8;

const amount = (value) => Number.isFinite(value) && value >= 0;

export function usageShown({ tokens, window, cost } = {}) {
  const used = amount(tokens) && amount(window) && window > 0 ? Math.min(100, Math.round((tokens / window) * 100)) : null;
  const ring = used === null ? null : Math.min(used < 100 ? RING_STEPS - 1 : RING_STEPS, Math.max(used > 0 ? 1 : 0, Math.round((used / 100) * RING_STEPS)));
  return { used, ring, cost: amount(cost) ? `$${cost.toFixed(2)}` : null };
}
