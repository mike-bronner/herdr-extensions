export const PROTOCOL = 1;
export const WINDOW = 150;
export const PAGE = 10;
export const PREVIEWS = 48;
export const THUMB = 96;

const NAME = /^[A-Za-z0-9_-]{1,128}$/;
const SEGMENT = /^(?!\.\.?$)[^/\0]+$/;

export const plainName = (value) => typeof value === "string" && NAME.test(value);

const INK = ["foreground", "muted", "dim", "accent", "working", "blocked"];
const PAPER = ["background", "surface", "raised", "selection", "selected", "hover", "border"];

export function palette(theme) {
  const color = (key) => (typeof theme?.[key] === "string" && theme[key].startsWith("#") ? theme[key] : null);
  const ink = color("foreground") ?? "#808080", paper = color("background") ?? "#00000000";
  return Object.fromEntries([...INK.map((key) => [key, color(key) ?? ink]), ...PAPER.map((key) => [key, color(key) ?? paper])]);
}

export const say = (value) => (typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "");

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
    if (!best || record.at > best.at) best = { path, at: record.at, session: typeof record.session_id === "string" ? record.session_id : null, cwd: typeof record.cwd === "string" && record.cwd.startsWith("/") ? record.cwd : null };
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
  return { main: path, project: path.slice(0, path.lastIndexOf("/")), session: base, subagents: `${base}/subagents` };
}

export function touches(changed, files) {
  if (!Array.isArray(changed)) return true;
  return changed.some((path) => path === files.main || path === files.project || path === files.session || path.startsWith(`${files.session}/`) || files.main.startsWith(`${path}/`));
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
    if (text[at] === "\\" && at + 1 < text.length) {
      out += text.slice(at, at + 2);
      at += 2;
    } else if (text[at] === "`") {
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
  const fenced = open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"));
  return { code: Boolean(fenced), fence: fenced ? open[1] : null };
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

export const DETAIL_LIMIT = 4000;
export const DETAIL_LINES = 40;
export const RESULT_LINES = 10;
export const RESULT_LIMIT = 1000;
const PAIR_LENGTH = 160;
const PLAIN_DEPTH = 12;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const filled = (value) => typeof value === "string" && value.trim() !== "";

const LABELS = { file_path: "File", notebook_path: "Notebook", url: "URL", subagent_type: "Type", old_string: "Old", new_string: "New", to: "To" };

function label(key) {
  if (Object.hasOwn(LABELS, key)) return LABELS[key];
  if (key.startsWith("-")) return key;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

const scalar = (value) => value === null || ["string", "number", "boolean"].includes(typeof value);

function short(value) {
  if (value === null) return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

const pairable = (value) => scalar(value) && !(typeof value === "string" && (value.includes("\n") || value.length > PAIR_LENGTH));

function plain(value, pad = "") {
  const line = (text) => short(text).split("\n").join(`\n${pad}  `);
  if (pad.length >= PLAIN_DEPTH * 2 && !scalar(value)) return `${pad}…`;
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}(empty)`;
    return value.map((entry) => (scalar(entry) ? `${pad}- ${line(entry)}` : `${pad}-\n${plain(entry, `${pad}  `)}`)).join("\n");
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return `${pad}(empty)`;
    return entries.map(([key, entry]) => (scalar(entry) ? `${pad}${key}: ${line(entry)}` : `${pad}${key}:\n${plain(entry, `${pad}  `)}`)).join("\n");
  }
  return `${pad}${line(value)}`;
}

function fields(input, skip = new Set()) {
  const rest = Object.entries(input).filter(([key, value]) => !skip.has(key) && value !== undefined && value !== "");
  const pairs = rest.filter(([, value]) => pairable(value)).map(([key, value]) => [label(key), short(value)]);
  const blocks = rest.filter(([, value]) => !pairable(value)).map(([key, value]) => ({ label: label(key), text: typeof value === "string" ? value : plain(value), code: true }));
  return [...(pairs.length ? [{ pairs }] : []), ...blocks];
}

const diff = (title, before, after) => ({
  label: title,
  text: [...String(before ?? "").split("\n").map((row) => `- ${row}`), ...String(after ?? "").split("\n").map((row) => `+ ${row}`)].join("\n"),
  code: true,
});

const TODO = { completed: "☑", in_progress: "◐" };

const SPECS = {
  Bash: { prose: ["description"], code: ["command"], result: "Output" },
  Read: { pairs: ["file_path"], result: "Content" },
  Write: { pairs: ["file_path"], code: ["content"] },
  Edit: { pairs: ["file_path"], extra: (input) => [diff("Change", input.old_string, input.new_string)], skip: ["old_string", "new_string"] },
  MultiEdit: {
    pairs: ["file_path"],
    extra: (input) => (Array.isArray(input.edits) ? input.edits : []).filter(isObject).map((edit, at, all) => diff(all.length > 1 ? `Change ${at + 1}` : "Change", edit.old_string, edit.new_string)),
    skip: ["edits"],
  },
  Grep: { pairs: ["pattern", "path"], result: "Matches" },
  Glob: { pairs: ["pattern", "path"], result: "Matches" },
  WebFetch: { pairs: ["url"], prose: ["prompt"], proseResult: true },
  WebSearch: { pairs: ["query"] },
  TodoWrite: {
    extra: (input) => [{ label: "Todos", text: (Array.isArray(input.todos) ? input.todos : []).filter(isObject).map((todo) => `${Object.hasOwn(TODO, todo.status) ? TODO[todo.status] : "☐"} ${short(todo.content ?? "")}`).join("\n"), code: true }],
    skip: ["todos"],
  },
  Agent: { pairs: ["subagent_type", "description"], prose: ["prompt"], proseResult: true },
  Task: { pairs: ["subagent_type", "description"], prose: ["prompt"], proseResult: true },
  SendMessage: { pairs: ["to", "recipient", "summary"], prose: ["message", "content"], proseResult: true },
};

function parsed(text) {
  if (typeof text !== "string" || !/^\s*[[{]/.test(text)) return null;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function callView(item) {
  const input = item.input;
  const spec = Object.hasOwn(SPECS, item.name) ? SPECS[item.name] : {};
  const used = new Set(spec.skip ?? []);
  const take = (keys, ok) => (keys ?? []).filter((key) => ok(input[key]) && used.add(key));
  const blocks = [];
  for (const key of take(spec.prose, filled)) blocks.push({ text: input[key], markdown: true, ...(key === "description" ? {} : { label: label(key) }) });
  const pairs = take(spec.pairs, (value) => pairable(value) && value !== "").map((key) => [label(key), short(input[key])]);
  if (pairs.length) blocks.push({ pairs });
  for (const key of take(spec.code, filled)) blocks.push({ label: label(key), text: input[key], code: true });
  if (spec.extra) blocks.push(...spec.extra(input).filter((block) => block.text));
  blocks.push(...fields(input, used));
  const data = Object.hasOwn(SPECS, item.name) ? null : parsed(item.result);
  if (filled(item.result)) blocks.push({ label: item.status === "error" ? "Error" : spec.result ?? "Result", text: data ? plain(data) : item.result, result: true, ...(spec.proseResult && item.status !== "error" ? { markdown: true } : { code: true }) });
  return blocks;
}

function hookView(item) {
  const pairs = [["Event", item.event], ["Name", item.name], ["Type", item.type], ["Exit code", item.exitCode]].filter(([, value]) => value !== null && value !== undefined && value !== "").map(([key, value]) => [key, short(value)]);
  return [...(pairs.length ? [{ pairs }] : []), ...(filled(item.output) ? [{ label: "Output", text: item.output, code: true, result: true }] : [])];
}

function scrub(content) {
  if (!Array.isArray(content)) return content;
  return content.map((block) => {
    const source = isObject(block) && block.type === "image" && isObject(block.source) ? block.source : null;
    return source && typeof source.data === "string" ? { ...block, source: { ...source, data: `<${source.data.length} base64 characters>` } } : block;
  });
}

export function rawOf(item) {
  if (isObject(item?.input)) return { input: item.input, result: scrub(item.output ?? item.result ?? null) };
  if (item?.kind === "hook" && isObject(item.raw)) return item.raw;
  return null;
}

function pretty(value) {
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "";
  }
}

export function detailView(item, raw = false) {
  if (raw) {
    const source = rawOf(item);
    if (source) return [{ text: pretty(source), json: true }];
  }
  if (isObject(item?.input)) return callView(item);
  if (item?.kind === "hook") return hookView(item);
  return filled(item?.detail) ? [{ text: item.detail, code: true }] : [];
}

function cutAt(text, lines, chars) {
  let end = Math.min(text.length, chars);
  let at = -1;
  for (let n = 0; n < lines; n += 1) {
    at = text.indexOf("\n", at + 1);
    if (at === -1 || at >= end) return end;
  }
  return at;
}

export function bounded(blocks, all = false, most = { lines: DETAIL_LINES, chars: DETAIL_LIMIT }) {
  if (all) return { blocks, more: 0 };
  const tail = blocks.find((block) => block.result);
  const keep = tail ? { lines: tail.text.slice(0, cutAt(tail.text, RESULT_LINES, RESULT_LIMIT)).split("\n").length, chars: Math.min(RESULT_LIMIT, tail.text.length) } : { lines: 0, chars: 0 };
  let lines = most.lines - keep.lines;
  let chars = most.chars - keep.chars;
  let more = 0;
  const out = [];
  for (const block of blocks) {
    if (block === tail) {
      lines = Math.max(lines, 0) + keep.lines;
      chars = Math.max(chars, 0) + keep.chars;
    }
    if (block.pairs) {
      out.push(block);
      lines -= block.pairs.length;
      continue;
    }
    if (lines <= 0 || chars <= 0) {
      more += block.text.length;
      continue;
    }
    const end = cutAt(block.text, lines, chars);
    out.push(end < block.text.length ? { ...block, text: block.text.slice(0, end) } : block);
    more += block.text.length - end;
    lines -= block.text.slice(0, end).split("\n").length;
    chars -= end;
  }
  return { blocks: out, more };
}

export const ranWith = (item) => item?.kind === "prompt" && isObject(item.output);

export function outputView(item, all = false) {
  const blocks = [["Output", item.output.text], ["Error output", item.output.error]].filter(([, text]) => filled(text)).map(([label, text]) => ({ label, text, code: true }));
  return bounded(blocks, all, { lines: RESULT_LINES, chars: RESULT_LIMIT });
}

export function codeFence(text, info = "") {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const mark = "`".repeat(Math.max(3, longest + 1));
  return `${mark}${info}\n${text}\n${mark}`;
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
    const state = opens(item) || ranWith(item) ? open.get(key) : undefined;
    out.push({ key, item, depth, turn, open: Boolean(state), all: state === "all" });
    if (state && item.kind === "agent") for (const child of Array.isArray(item.transcript) ? item.transcript.filter(isObject) : []) visit(child, depth + 1, key, turn);
  };
  (Array.isArray(turns) ? turns : []).forEach((turn, index) => (Array.isArray(turn?.items) ? turn.items : []).filter(isObject).forEach((item) => visit(item, 0, null, index)));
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
    m: "more", v: "raw", escape: "leave",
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
      if ((opens(row.item) || ranWith(row.item)) && row.open) return setOpen(null);
      return row.depth > 0 ? select(indexOf(list, parentKey(row.key))) : select(here);
    case "more": return (folded(row.item) && row.open && bounded(detailView(row.item, Boolean(state.raw?.has(row.key)))).more > 0) || (ranWith(row.item) && outputView(row.item).more > 0) ? setOpen("all") : select(here);
    case "raw": {
      if (!folded(row.item) || !row.open || !rawOf(row.item)) return select(here);
      const raw = new Set(state.raw ?? []);
      if (!raw.delete(row.key)) raw.add(row.key);
      return { ...state, selected: row.key, raw, follow: false, leave: false };
    }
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
const crewState = (agent) => (agent.status === "unknown" ? null : agent.status === "running" ? "running" : agent.status === "error" ? "failed" : "done");
const endOf = (agent) => agent.last ?? agent.started ?? 0;

export function activity(list, now) {
  return (Array.isArray(list) ? list : []).filter(isObject)
    .filter((agent) => agent.status === "running" || (agent.status !== "unknown" && now - endOf(agent) <= (agent.status === "error" ? FAILED_MS : DONE_MS)))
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
