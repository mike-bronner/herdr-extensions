export const PROTOCOL = 1;
export const WINDOW = 150;
export const PAGE = 10;
export const DETAIL_LIMIT = 20000;
export const PREVIEWS = 48;
export const THUMB = 96;

const NAME = /^[A-Za-z0-9_-]{1,128}$/;
const SEGMENT = /^(?!\.\.?$)[^/\0]+$/;

export const plainName = (value) => typeof value === "string" && NAME.test(value);

export const terminalOf = (props) => (plainName(props?.terminal) ? props.terminal : null);

export function transcriptPath(value, home) {
  if (typeof value !== "string" || typeof home !== "string" || !home.startsWith("/")) return null;
  const root = `${home.replace(/\/+$/, "")}/.claude/projects/`;
  if (!value.startsWith(root) || !value.endsWith(".jsonl")) return null;
  const parts = value.slice(root.length).split("/");
  return parts.length === 2 && parts.every((part) => SEGMENT.test(part)) && parts[1].length > ".jsonl".length ? value : null;
}

export function pickSession(records, terminal, home) {
  let best = null;
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== "object" || record.protocol !== PROTOCOL || record.terminal !== terminal) continue;
    const path = transcriptPath(record.transcript_path, home);
    if (!path || !Number.isFinite(record.at)) continue;
    if (!best || record.at > best.at) best = { path, at: record.at, session: typeof record.session_id === "string" ? record.session_id : null };
  }
  return best;
}

export function claudeIn(terminals, terminal) {
  const entry = (Array.isArray(terminals) ? terminals : []).find((t) => t?.address === terminal);
  if (!entry) return false;
  if (typeof entry.state === "string" && entry.state !== "live") return false;
  return typeof entry.agent === "string" ? /claude/i.test(entry.agent) : true;
}

export function sessionFiles(path) {
  const base = path.slice(0, -".jsonl".length);
  return { main: path, project: path.slice(0, path.lastIndexOf("/")), subagents: `${base}/subagents` };
}

export function touches(changed, files) {
  if (!Array.isArray(changed)) return true;
  return changed.some((path) => path === files.main || path === files.project || path === files.subagents || path.startsWith(`${files.subagents}/`) || files.main.startsWith(`${path}/`));
}

export function bridgeTouched(changed, bridge, terminal) {
  if (!Array.isArray(changed)) return true;
  const mine = [bridge, `${bridge}/sessions`, `${bridge}/messages`, `${bridge}/sessions/${terminal}.json`, `${bridge}/messages/${terminal}.json`];
  return changed.some((path) => mine.includes(path) || bridge.startsWith(`${path}/`));
}

export function complete(text) {
  return typeof text === "string" ? text.slice(0, text.lastIndexOf("\n") + 1) : "";
}

export function utf8Length(text) {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00 && at + 1 < text.length && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      at += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function chunks(text, size) {
  const out = [];
  let start = 0;
  while (start < text.length) {
    const cut = text.indexOf("\n", Math.min(text.length - 1, start + size - 1));
    const end = cut === -1 ? text.length : cut + 1;
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

function ticksAt(text, at) {
  let end = at;
  while (text[end] === "`") end += 1;
  return end - at;
}

function escapeImages(text) {
  let out = "";
  let at = 0;
  while (at < text.length) {
    if (text[at] === "`") {
      const run = ticksAt(text, at);
      let close = -1;
      for (let scan = text.indexOf("`", at + run); scan !== -1; scan = text.indexOf("`", scan + ticksAt(text, scan))) {
        if (ticksAt(text, scan) === run) {
          close = scan;
          break;
        }
      }
      const end = close === -1 ? at + run : close + run;
      out += text.slice(at, end);
      at = end;
    } else if (text.startsWith("![", at)) {
      out += "!\\[";
      at += 2;
    } else {
      out += text[at];
      at += 1;
    }
  }
  return out;
}

function fenceAt(fence, line) {
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (fence) return { code: true, fence: open && open[1][0] === fence[0] && open[1].length >= fence.length && !line.slice(open[0].length).trim() ? null : fence };
  return { code: Boolean(open), fence: open ? open[1] : null };
}

export function inert(markdown) {
  if (typeof markdown !== "string") return "";
  let fence = null;
  return markdown.split("\n").map((line) => {
    const at = fenceAt(fence, line);
    fence = at.fence;
    return at.code ? line : escapeImages(line);
  }).join("\n");
}

export const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
const IMAGE_LINE = /^ {0,3}!\[[^\]]*\]\((?:<([^<>\n]+)>|([^\s()<>]+))(?:\s+"[^"\n]*")?\)\s*$/;

const absolute = (dir) => (typeof dir === "string" && dir.startsWith("/") ? dir.replace(/\/+$/, "") : null);

function normal(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export function localImage(target, home, cwd) {
  if (typeof target !== "string" || !target || target.startsWith("//")) return null;
  let base = null;
  let rest = target;
  if (/^file:\/\//i.test(rest)) rest = rest.replace(/^file:\/\/(localhost)?/i, "");
  else if (rest.startsWith("~/")) [base, rest] = [absolute(home), rest.slice(2)];
  else if (/^[a-z][a-z0-9+.-]*:/i.test(rest)) return null;
  else if (!rest.startsWith("/")) base = absolute(cwd);
  if (base === null && !rest.startsWith("/")) return null;
  try {
    rest = decodeURIComponent(rest);
  } catch {
    return null;
  }
  const path = base !== null ? `${base}/${rest}` : rest;
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\0") && PICTURE.test(path) ? normal(path) : null;
}

export function pieces(markdown, home, cwd) {
  const out = [];
  const text = (line) => {
    const last = out[out.length - 1];
    if (last && "text" in last) last.text += `\n${line}`;
    else out.push({ text: line });
  };
  let fence = null;
  for (const line of typeof markdown === "string" ? markdown.split("\n") : []) {
    const at = fenceAt(fence, line);
    fence = at.fence;
    const image = at.code ? null : IMAGE_LINE.exec(line);
    const path = image ? localImage(image[1] ?? image[2], home, cwd) : null;
    if (path) out.push({ path, line });
    else text(line);
  }
  return out;
}

export function allot(counts, total) {
  const out = counts.map(() => 0);
  let left = total;
  for (let at = counts.length - 1; at >= 0 && left > 0; at -= 1) {
    out[at] = Math.min(left, counts[at]);
    left -= out[at];
  }
  return out;
}

export function clip(text, all) {
  const value = typeof text === "string" ? text : "";
  if (all || value.length <= DETAIL_LIMIT) return { text: value, more: 0 };
  return { text: value.slice(0, DETAIL_LIMIT), more: value.length - DETAIL_LIMIT };
}

export const folded = (item) => item?.display !== "expanded";

const opens = (item) => folded(item) || (item?.kind === "question" && item.status !== "open");

const READABLE = new Set(["reply", "error"]);

const readable = (item) => !folded(item) && READABLE.has(item?.kind);

export function latest(list) {
  const keys = new Set();
  let at = list.findLastIndex((row) => row.depth === 0 && readable(row.item));
  for (; at >= 0 && list[at].depth === 0 && readable(list[at].item); at -= 1) keys.add(list[at].key);
  return keys;
}

const ICONS = new Map([["thinking", "brain"], ["agent", "bot"], ["tool", "wrench"], ["message", "message-square"]]);

export const iconOf = (item) => (ICONS.has(item?.kind) ? `mods/agent-chat/${ICONS.get(item.kind)}.svg` : null);

export function rows(turns, open) {
  const out = [];
  const visit = (item, depth, parent, turn) => {
    const key = parent === null ? item.id : `${parent}/${item.id}`;
    const state = opens(item) ? open.get(key) : undefined;
    out.push({ key, item, depth, turn, open: Boolean(state), all: state === "all" });
    if (state && item.kind === "agent") for (const child of Array.isArray(item.transcript) ? item.transcript : []) visit(child, depth + 1, key, turn);
  };
  (Array.isArray(turns) ? turns : []).forEach((turn, index) => turn.items.forEach((item) => visit(item, 0, null, index)));
  return out;
}

export function indexOf(list, key) {
  if (key === null || key === undefined) return -1;
  for (let at = key; ; at = at.slice(0, at.lastIndexOf("/"))) {
    const found = list.findIndex((row) => row.key === at);
    if (found !== -1 || !at.includes("/")) return found;
  }
}

export function windowStart(length, shown) {
  return Math.max(0, length - shown);
}

export function atEnd(scroll) {
  try {
    const offset = scroll.offset();
    return offset.y + scroll.viewport_size().height >= scroll.content_size().height - 1;
  } catch {
    return true;
  }
}

function topOf(scroll) {
  try {
    return scroll.offset().y;
  } catch {
    return null;
  }
}

export function follow(stick, scroll) {
  const y = topOf(scroll);
  if (atEnd(scroll)) return { pinned: true, y };
  return { pinned: stick.pinned && !(y < stick.y), y };
}

export function keyAction(event) {
  const key = event?.key;
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function) return null;
  if (mods.shift) return key === "g" ? "latest" : null;
  return {
    down: "next", j: "next", up: "prev", k: "prev",
    pagedown: "page-down", pageup: "page-up",
    enter: "toggle", space: "toggle",
    right: "open", l: "open", left: "close", h: "close",
    end: "latest", home: "first", g: "first",
    "]": "next-turn", "[": "prev-turn",
    m: "more", escape: "leave",
    a: "answer", tab: "answer",
    i: "compose", x: "stop",
  }[key] ?? null;
}

const parentKey = (key) => key.slice(0, key.lastIndexOf("/"));

export function step(state, action, list) {
  const last = list.length - 1;
  if (action === "leave") return { ...state, leave: true };
  if (last < 0) return { ...state, leave: false };
  const current = indexOf(list, state.selected);
  const here = current === -1 ? last : current;
  const row = list[here];
  const select = (index) => {
    const at = Math.max(0, Math.min(last, index));
    let shown = state.shown;
    while (at < list.length - shown) shown += WINDOW;
    return { ...state, selected: list[at].key, follow: at === last, shown, leave: false };
  };
  const setOpen = (value) => {
    const open = new Map(state.open);
    if (value) open.set(row.key, value);
    else open.delete(row.key);
    return { ...state, selected: row.key, open, follow: false, leave: false };
  };
  const firstOf = (turn) => list.findIndex((r) => r.turn === turn);
  switch (action) {
    case "next": return select(current === -1 ? last : here + 1);
    case "prev": return select(current === -1 ? last : here - 1);
    case "page-down": return select(here + PAGE);
    case "page-up": return select(here - PAGE);
    case "latest": return select(last);
    case "first": return select(windowStart(list.length, state.shown));
    case "next-turn": {
      const next = list.findIndex((r, at) => at > here && r.turn > row.turn);
      return select(next === -1 ? last : next);
    }
    case "prev-turn": {
      const start = firstOf(row.turn);
      return select(start < here ? start : Math.max(0, firstOf(row.turn - 1)));
    }
    case "toggle": return opens(row.item) ? setOpen(row.open ? null : "open") : select(here);
    case "open":
      if (!opens(row.item)) return select(here);
      if (!row.open) return setOpen("open");
      return list[here + 1]?.depth > row.depth ? select(here + 1) : select(here);
    case "close":
      if (opens(row.item) && row.open) return setOpen(null);
      return row.depth > 0 ? select(indexOf(list, parentKey(row.key))) : select(here);
    case "more": return folded(row.item) && row.open && clip(row.item.detail, false).more > 0 ? setOpen("all") : select(here);
    default: return { ...state, leave: false };
  }
}

export function statusText(item) {
  if (item.kind === "question") return { open: "Answer in the terminal", answered: "Answered", declined: "Declined" }[item.status] ?? "";
  return { running: "running", error: "failed" }[item.status] ?? "";
}

export const DONE_MS = 60000;
export const FAILED_MS = 300000;
export const CREW_ROWS = 4;

const RANK = { running: 0, failed: 1, done: 2 };
const crewState = (agent) => (agent.status === "running" ? "running" : agent.status === "error" ? "failed" : "done");
const endOf = (agent) => agent.last ?? agent.started ?? 0;

export function activity(list, now) {
  return (Array.isArray(list) ? list : [])
    .filter((agent) => agent.status === "running" || now - endOf(agent) <= (agent.status === "error" ? FAILED_MS : DONE_MS))
    .sort((a, b) => RANK[crewState(a)] - RANK[crewState(b)] || (a.status === "running" ? (a.started ?? 0) - (b.started ?? 0) : endOf(b) - endOf(a)));
}

export function duration(ms) {
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function tokenText(count) {
  if (!Number.isFinite(count) || count < 0) return "";
  if (count < 1000) return `${count} tokens`;
  if (count < 999500) return `${Math.round(count / 1000)}k tokens`;
  return `${(count / 1000000).toFixed(1)}M tokens`;
}

export function crewLine(agent, now) {
  const name = String(agent.type ?? "").split(":").pop() || "agent";
  const ran = Number.isFinite(agent.started) ? duration((agent.status === "running" ? now : endOf(agent)) - agent.started) : "";
  const what = agent.status === "running" ? agent.doing || agent.description : agent.description;
  return { name, what, tokens: tokenText(agent.tokens), ran, status: crewState(agent) };
}

export function crewSummary(list) {
  const parts = ["running", "failed", "done"].map((state) => [list.filter((agent) => crewState(agent) === state).length, state]).filter(([count]) => count);
  return ["Agents", ...parts.map(([count, state]) => `${count} ${state}`)].join(" · ");
}
