export const WINDOW = 150;
export const PAGE = 10;
export const PREVIEWS = 48;
export const THUMB = 96;

const INK = ["foreground", "muted", "dim", "accent", "working", "blocked"];
const PAPER = ["background", "surface", "raised", "selection", "selected", "hover", "border"];

const translucent = (color) => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);

export function palette(theme) {
  const color = (key) => (typeof theme?.[key] === "string" && theme[key].startsWith("#") ? theme[key] : null);
  const given = color("background"), ink = color("foreground") ?? "#808080", paper = (translucent(given) && color("surface")) || given || "#00000000";
  return Object.fromEntries([...INK.map((key) => [key, color(key) ?? ink]), ...PAPER.map((key) => [key, key === "background" ? paper : color(key) ?? paper]), ["ok", color("ansi2") ?? ink]]);
}

const BLUE = [59, 130, 246];
const rgbOf = (hex) => (/^#[0-9a-f]{6}(ff)?$/i.test(hex ?? "") ? [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) : null);
const mix = (paper, ink, share) => `#${paper.map((c, at) => Math.round(c + (ink[at] - c) * share).toString(16).padStart(2, "0")).join("")}`;

export function fills(t) {
  const paper = rgbOf(t?.background), ink = rgbOf(t?.foreground);
  if (!paper || !ink) return { you: t?.selection, agent: t?.surface };
  return { you: mix(paper, BLUE, 0.14), agent: mix(paper, ink, 0.07) };
}

export const say = (value) => (typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "");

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

const blank = (line) => /^[ \t]*$/.test(line);

function ticksAt(text, at) {
  let end = at;
  while (text[end] === "`") end += 1;
  return end - at;
}

const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\x00-\x20\x7f<>]*>/y;

const autolinkAt = (text, at) => {
  AUTOLINK.lastIndex = at;
  return AUTOLINK.exec(text)?.[0].length ?? 0;
};

const escapeText = (text) => text.replace(/\\[\s\S]|!\[/g, (found) => (found === "![" ? "!\\[" : found));

function spansOf(line) {
  const parts = [];
  let loose = false;
  let from = 0;
  let at = 0;
  const take = (start, end) => {
    if (start > from) parts.push({ span: false, text: line.slice(from, start) });
    parts.push({ span: true, text: line.slice(start, end) });
    at = from = end;
  };
  while (at < line.length) {
    if (line[at] === "\\") at += 2;
    else if (line[at] === "`") {
      const run = ticksAt(line, at);
      let close = -1;
      for (let scan = line.indexOf("`", at + run); scan !== -1; scan = line.indexOf("`", scan + ticksAt(line, scan))) {
        if (ticksAt(line, scan) === run) {
          close = scan;
          break;
        }
      }
      if (close === -1) {
        loose = true;
        at += run;
      } else take(at, close + run);
    } else if (line[at] === "<" && autolinkAt(line, at)) take(at, at + autolinkAt(line, at));
    else at += 1;
  }
  if (line.length > from) parts.push({ span: false, text: line.slice(from) });
  return { parts, loose };
}

const QUOTED = /^ {0,3}(?:> ?)*/;

function escapeBlock(block) {
  let dirty = block.some((line) => line.includes("|"));
  return block.map((line) => {
    const { parts, loose } = spansOf(line);
    const shown = parts.map((part, at) => {
      if (part.span) {
        const kept = !dirty && !(part.text[0] === "<" && part.text.includes("`"));
        dirty ||= !kept;
        return kept ? part.text : escapeText(part.text);
      }
      dirty ||= /[[\]<>]/.test(at ? part.text : part.text.replace(QUOTED, ""));
      return escapeText(part.text);
    }).join("");
    dirty ||= loose;
    return shown;
  });
}

function fenceAt(fence, line) {
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (fence) return { code: true, fence: open && open[1][0] === fence[0] && open[1].length >= fence.length && blank(line.slice(open[0].length)) ? null : fence };
  const fenced = open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"));
  return { code: Boolean(fenced), fence: fenced ? open[1] : null };
}

export function inert(markdown) {
  if (typeof markdown !== "string") return "";
  let fence = null;
  const lines = split(markdown).map((line) => {
    const at = fenceAt(fence, line);
    fence = at.fence;
    return { line, code: at.code };
  });
  const out = [];
  for (let at = 0; at < lines.length;) {
    if (lines[at].code || blank(lines[at].line)) {
      out.push(lines[at].line);
      at += 1;
      continue;
    }
    let end = at;
    while (end < lines.length && !lines[end].code && !blank(lines[end].line)) end += 1;
    out.push(...escapeBlock(lines.slice(at, end).map((each) => each.line)));
    at = end;
  }
  return out.join("\n");
}

const PUNCTUATION = /[!-/:-@[-`{-~]/g;
const SPACES = { " ": "&#32;", "\t": "&#9;" };
const EDGES = /^[ \t]+|[ \t]+$/g;

const literalLine = (line) => line.replace(PUNCTUATION, "\\$&").replace(EDGES, (run) => [...run].map((c) => SPACES[c]).join(""));

const hardBroken = (lines) => {
  const shown = lines.map(literalLine);
  if (shown.at(-1) === "") shown[shown.length - 1] = SPACES[" "];
  return shown.join("\\\n");
};

const split = (text) => text.replace(/\r\n?/g, "\n").split("\n");

export function literal(text) {
  if (typeof text !== "string" || text === "") return "";
  const lines = split(text);
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return hardBroken(lines);
}

export function literalLines(lines) {
  return Array.isArray(lines) && lines.length ? hardBroken(lines.flatMap((line) => split(say(line)))) : "";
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

const QUOTED_PATH = /(["'`])(\/(?:(?!\1)[^\n])*?)\1/g;
const BARE_PATH = /\/(?:\\.|[^\s\\"'`<>]|[^\S\n](?![\s/]))*?\.(?:png|jpe?g|gif|webp|svg)(?=$|[\s"'`)\]>,;:!?]|\.(?:\s|$))/iy;

export function imagePaths(text) {
  if (typeof text !== "string") return [];
  const found = [];
  for (const match of text.matchAll(QUOTED_PATH)) found.push([match.index, match[2]]);
  for (const match of text.matchAll(/(?<=^|[\s([<])\//gm)) {
    BARE_PATH.lastIndex = match.index;
    const bare = BARE_PATH.exec(text);
    if (bare) found.push([match.index, bare[0].replace(/\\(.)/g, "$1")]);
  }
  const paths = found.sort((a, b) => a[0] - b[0]).map(([, path]) => path)
    .filter((path) => !path.startsWith("//") && !path.includes("\0") && PICTURE.test(path)).map(normal);
  return [...new Set(paths)];
}

export function fenced(markdown) {
  const out = [];
  let fence = null;
  let block = null;
  for (const line of typeof markdown === "string" ? split(markdown) : []) {
    const at = fenceAt(fence, line);
    if (block) {
      block.text += `\n${line}`;
      if (at.fence) block.lines.push(line.replace(new RegExp(`^ {0,${block.indent}}`), ""));
      else block = null;
    } else if (at.fence) {
      block = { text: line, lines: [], indent: /^ */.exec(line)[0].length, info: line.trim().slice(at.fence.length).trim().split(/\s+/)[0] };
      out.push(block);
    } else if (out.length && !out[out.length - 1].lines) {
      out[out.length - 1].text += `\n${line}`;
    } else {
      out.push({ text: line });
    }
    fence = at.fence;
  }
  const parts = out.map((part) => (part.lines ? { text: part.text, code: part.lines.join("\n"), info: part.info } : part));
  return parts.length > 1 ? parts.filter((part) => "code" in part || part.text.trim()) : parts;
}

export function pieces(markdown, home, cwd) {
  const out = [];
  for (const part of fenced(markdown)) {
    if ("code" in part) {
      out.push(part);
      continue;
    }
    for (const line of part.text.split("\n")) {
      const image = IMAGE_LINE.exec(line);
      const path = image ? localImage(image[1] ?? image[2], home, cwd) : null;
      const last = out[out.length - 1];
      if (path) out.push({ path, line });
      else if (last && "text" in last && !("code" in last)) last.text += `\n${line}`;
      else out.push({ text: line });
    }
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
  type: "diff",
});

const TODO = { completed: "☑", in_progress: "◐" };

const SPECS = {
  Bash: { prose: ["description"], code: ["command"], lang: "bash", type: "shell", result: "Output" },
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
  for (const key of take(spec.code, filled)) blocks.push({ label: label(key), text: input[key], code: true, ...(spec.lang ? { lang: spec.lang } : {}), ...(spec.type ? { type: spec.type } : {}) });
  if (spec.extra) blocks.push(...spec.extra(input).filter((block) => block.text));
  blocks.push(...fields(input, used));
  const data = Object.hasOwn(SPECS, item.name) ? null : parsed(item.result);
  if (filled(item.result)) blocks.push({ label: item.status === "error" ? "Error" : spec.result ?? "Result", text: data ? plain(data) : item.result, result: true, ...(item.streaming ? { newest: true } : {}), ...(spec.proseResult && item.status !== "error" ? { markdown: true } : { code: true }) });
  if (filled(item.loaded)) blocks.push({ label: "Skill content", text: item.loaded, markdown: true });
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

function newestAt(text, lines, chars) {
  const start = Math.max(0, text.length - chars);
  let at = text.endsWith("\n") ? text.length - 1 : text.length;
  for (let n = 0; n < lines; n += 1) {
    at = at > 0 ? text.lastIndexOf("\n", at - 1) : -1;
    if (at < start) return start;
  }
  return at + 1;
}

export function bounded(blocks, all = false, most = { lines: DETAIL_LINES, chars: DETAIL_LIMIT }) {
  if (all) return { blocks, more: 0 };
  const growing = blocks.find((block) => block.result && block.newest);
  const start = growing ? newestAt(growing.text, RESULT_LINES, RESULT_LIMIT) : 0;
  if (start > 0) {
    const shown = bounded(blocks.map((block) => (block === growing ? { ...block, text: block.text.slice(start), full: block.full ?? block.text, newest: false } : block)), false, most);
    return { blocks: shown.blocks, more: shown.more + start };
  }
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
    out.push(end < block.text.length ? { ...block, text: block.text.slice(0, end), full: block.full ?? block.text } : block);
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

export const codeType = (info) => say(info).trim() || "plain text";

export function codeFence(text, info = "") {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const mark = "`".repeat(Math.max(3, longest + 1));
  return `${mark}${info}\n${text}\n${mark}`;
}

export const folded = (item) => item?.display !== "expanded";

const opens = (item) => folded(item) || (item?.kind === "question" && item.status !== "open");

const SPEAKERS = new Map([["prompt", "you"], ["reply", "agent"]]);

export const bubbleOf = (row) => (row?.depth === 0 && !folded(row.item) && SPEAKERS.get(row.item?.kind)) || null;

const ICONS = new Map([["thinking", "brain"], ["agent", "bot"], ["tool", "wrench"], ["message", "message-square"]]);

const iconName = (item) => (item?.kind === "tool" && item.name === "Bash" ? "terminal" : ICONS.get(item?.kind));

export const iconOf = (item) => (ICONS.has(item?.kind) ? `mods/agent-chat/${iconName(item)}.svg` : null);

const RUN_KINDS = new Set(["tool", "thinking"]);
const inRun = (item) => RUN_KINDS.has(item?.kind);
const DOES = {
  Bash: ["ran", "shell command"],
  Read: ["read", "file"],
  Write: ["wrote", "file"],
  Edit: ["edited", "file"],
  MultiEdit: ["edited", "file"],
  NotebookEdit: ["edited", "notebook"],
  Grep: ["ran", "search"],
  Glob: ["ran", "search"],
  WebFetch: ["fetched", "page"],
  WebSearch: ["ran", "web search"],
  Skill: ["loaded", "skill"],
};
const plural = (noun, count) => (count === 1 ? noun : /(s|ch|sh)$/.test(noun) ? `${noun}es` : `${noun}s`);

export function runSummary(items) {
  const counts = new Map();
  for (const item of items) {
    const phrase = item.kind === "thinking" ? ["thought"] : Object.hasOwn(DOES, item.name) ? DOES[item.name] : ["called", "tool"];
    const key = phrase.join(" ");
    counts.set(key, { phrase, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  const text = [...counts.values()].map(({ phrase: [verb, noun], count }) => (noun ? `${verb} ${count} ${plural(noun, count)}` : count === 1 ? `${verb} once` : `${verb} ${count} times`)).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function grouped(items) {
  const out = [];
  for (const item of items) {
    const last = out.at(-1);
    if (inRun(item) && last?.kind === "run") last.items.push(item);
    else if (inRun(item) && inRun(last)) out[out.length - 1] = { id: `run-${last.id}`, kind: "run", display: "folded", items: [last, item] };
    else out.push(item);
  }
  return out.map((entry) => {
    if (entry.kind !== "run") return entry;
    const failed = entry.items.filter((item) => item.status === "error").length;
    const status = entry.items.some((item) => item.status === "running") ? "running" : failed ? "error" : "done";
    return { ...entry, summary: runSummary(entry.items), status, failed };
  });
}

export function rows(turns, open, live = false) {
  const out = [];
  const shown = (Array.isArray(turns) ? turns : []).map((turn) => grouped((Array.isArray(turn?.items) ? turn.items : []).filter(isObject)));
  const working = live ? shown.findLast((entries) => entries.some((entry) => !entry.pending)) : null;
  const current = working?.at(-1)?.kind === "run" ? working.at(-1) : null;
  const visit = (item, depth, parent, turn, inRunOf = null) => {
    const key = parent === null || inRunOf ? item.id : `${parent}/${item.id}`;
    const state = opens(item) || ranWith(item) ? open.get(key) : undefined;
    const isOpen = item.kind === "run" ? state !== "closed" && (Boolean(state) || item === current) : Boolean(state);
    out.push({ key, item, depth, turn, open: isOpen, all: state === "all", ...(inRunOf ? { parent: inRunOf } : {}) });
    if (isOpen && item.kind === "run") for (const child of item.items) visit(child, depth + 1, key, turn, key);
    if (state && item.kind === "agent") for (const child of Array.isArray(item.transcript) ? item.transcript.filter(isObject) : []) visit(child, depth + 1, key, turn);
  };
  shown.forEach((entries, index) => entries.forEach((item) => visit(item, 0, null, index)));
  return out;
}

export function indexOf(list, key) {
  if (key === null || key === undefined) return -1;
  for (let at = key; ; at = at.slice(0, at.lastIndexOf("/"))) {
    const found = list.findIndex((row) => row.key === at);
    if (found !== -1) return found;
    if (!at.includes("/")) return list.findIndex((row) => row.item.kind === "run" && row.item.items.some((one) => one.id === at));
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

function placeOf(scroll) {
  try {
    return { y: scroll.offset().y, view: scroll.viewport_size().height, content: scroll.content_size().height };
  } catch {
    return { y: null, view: null, content: null };
  }
}

export function follow(stick, scroll, asked = false) {
  const place = placeOf(scroll);
  if (atEnd(scroll)) return { pinned: true, ...place };
  const same = place.view === stick.view && place.content === stick.content;
  const layout = asked || place.view > stick.view || place.content < stick.content;
  return { pinned: stick.pinned && !(place.y < stick.y && (same || !layout)), ...place };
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
    m: "more", v: "raw",
    a: "answer", tab: "answer",
    i: "compose", x: "stop", s: "send-now", c: "cancel-queued",
    p: "session",
  }[key] ?? null;
}

const parentKey = (key) => key.slice(0, key.lastIndexOf("/"));

export function step(state, action, list) {
  const last = list.length - 1;
  if (last < 0) return state;
  const current = indexOf(list, state.selected);
  const here = current === -1 ? last : current;
  const row = list[here];
  const select = (index) => {
    const at = Math.max(0, Math.min(last, index));
    let shown = state.shown;
    while (at < list.length - shown) shown += WINDOW;
    return { ...state, selected: list[at].key, follow: at === last, shown };
  };
  const closed = row.item.kind === "run" ? "closed" : null;
  const setOpen = (value) => {
    const open = new Map(state.open);
    if (value) open.set(row.key, value);
    else open.delete(row.key);
    return { ...state, selected: row.key, open, follow: false };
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
    case "toggle": return opens(row.item) ? setOpen(row.open ? closed : "open") : select(here);
    case "open":
      if (!opens(row.item)) return select(here);
      if (!row.open) return setOpen("open");
      return list[here + 1]?.depth > row.depth ? select(here + 1) : select(here);
    case "close":
      if ((opens(row.item) || ranWith(row.item)) && row.open) return setOpen(closed);
      return row.depth > 0 ? select(indexOf(list, row.parent ?? parentKey(row.key))) : select(here);
    case "more": return (folded(row.item) && row.open && bounded(detailView(row.item, Boolean(state.raw?.has(row.key)))).more > 0) || (ranWith(row.item) && outputView(row.item).more > 0) ? setOpen("all") : select(here);
    case "raw": {
      if (!folded(row.item) || !row.open || !rawOf(row.item)) return select(here);
      const raw = new Set(state.raw ?? []);
      if (!raw.delete(row.key)) raw.add(row.key);
      return { ...state, selected: row.key, raw, follow: false };
    }
    default: return state;
  }
}

export function statusText(item) {
  if (item.kind === "run") return item.status === "error" ? `${item.failed} failed` : "";
  if (item.kind === "question") return { open: "Answer in the terminal", answered: "Answered", declined: "Declined" }[item.status] ?? "";
  return { running: "running", error: "failed" }[item.status] ?? "";
}

const CALLS = new Set(["tool", "agent", "message"]);
const ENDED = new Set(["done", "error"]);

export function callState(item, now = null) {
  if (!CALLS.has(item?.kind) || !(item.status === "running" || ENDED.has(item.status))) return null;
  const started = Date.parse(item.timestamp ?? "");
  const ms = item.status !== "running" ? (Number.isFinite(item.took) && item.took >= 0 ? item.took : null) : Number.isFinite(now) && Number.isFinite(started) ? Math.max(0, now - started) : null;
  return { status: item.status, ms };
}

export function ranState(output) {
  if (!isObject(output) || !ENDED.has(output.status)) return null;
  return { status: output.status, ms: Number.isFinite(output.took) && output.took >= 0 ? output.took : null, code: Number.isInteger(output.code) ? output.code : null };
}

export const tookText = (ms) => (!Number.isFinite(ms) ? "" : ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(Math.floor(ms / 100) / 10).toFixed(1)}s` : duration(ms));

export const FAILURE_LINES = 4;
export const FAILURE_LIMIT = 400;

export function failureOf(item) {
  if (!CALLS.has(item?.kind) || item.status !== "error" || !filled(item.result)) return null;
  const text = item.result.trim();
  const end = cutAt(text, FAILURE_LINES, FAILURE_LIMIT);
  return { text: text.slice(0, end), more: end < text.length };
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

export const NO_COST = "–";

export function costText(dollars) {
  if (!Number.isFinite(dollars) || dollars < 0) return "";
  if (dollars < 0.005) return "<$0.01";
  return `≈$${dollars < 99.995 ? dollars.toFixed(2) : Math.round(dollars)}`;
}

export function crewLine(agent, now) {
  const name = String(agent.type ?? "").split(":").pop() || "agent";
  const ran = Number.isFinite(agent.started) ? duration((agent.status === "running" ? now : endOf(agent)) - agent.started) : "";
  const what = agent.status === "running" ? agent.doing || agent.description : agent.description;
  const tokens = tokenText(agent.tokens);
  const priced = (dollars) => tokens && (costText(dollars) || NO_COST);
  return { name, what, tokens, cost: priced(agent.cost), spent: priced(agent.spent), ran, status: crewState(agent) };
}

export function crewSummary(list) {
  const parts = ["running", "failed", "done"].map((state) => [list.filter((agent) => crewState(agent) === state).length, state]).filter(([count]) => count);
  return ["Agents", ...parts.map(([count, state]) => `${count} ${state}`)].join(" · ");
}
