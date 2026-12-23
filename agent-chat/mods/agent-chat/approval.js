import { utf8Length } from "./panel.js";

export const NOTE_BYTES = 8192;
export const SHOWN_LINES = 40;
export const SHOWN_WIDTH = 2000;
export const SHOWN_CHARS = 6000;
export const SHOWN_RULES = 10;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);
const asText = (value) => (typeof value === "string" ? value : "");

const split = (mark, text) => String(text).split(/\r\n?|\n/).map((part) => ({ mark, text: part }));
const valueText = (value) => (typeof value === "string" ? value : JSON.stringify(value) ?? String(value));
const strings = (input, keys) => keys.filter((key) => typeof input[key] === "string");
const fields = (input, used) => Object.entries(input).filter(([key]) => !used.includes(key)).flatMap(([key, value]) => split("code", `${key}: ${valueText(value)}`));
const edited = (edit, used = []) => (isObject(edit)
  ? [...split("del", asText(edit.old_string)), ...split("add", asText(edit.new_string)), ...(edit.replace_all === true ? [{ mark: "text", text: "Replaces every match." }] : []), ...fields(edit, [...used, ...strings(edit, ["old_string", "new_string"]), ...(typeof edit.replace_all === "boolean" ? ["replace_all"] : [])])]
  : split("code", valueText(edit)));

function linesOf(tool, input) {
  const at = ["file_path", "notebook_path"].find((key) => asText(input[key]));
  const head = at ? [{ mark: "path", text: input[at] }] : [];
  const typed = (lines, used) => [...lines, ...fields(input, used)];
  if (tool === "Bash" && typeof input.command === "string") return typed([...split("code", input.command), ...(asText(input.description) ? split("text", input.description) : [])], ["command", ...strings(input, ["description"])]);
  if (tool === "Edit" && at) return [...head, ...edited(input, [at])];
  if (tool === "MultiEdit" && at && Array.isArray(input.edits)) return typed([...head, ...input.edits.flatMap((edit) => edited(edit))], [at, "edits"]);
  if (tool === "Write" && at && typeof input.content === "string") return typed([...head, ...split("add", input.content)], [at, "content"]);
  return fields(input, []);
}

const whole = (text, end) => (end < text.length && /[\ud800-\udbff]/.test(text[end - 1] ?? "") ? text.slice(0, end - 1) : text.slice(0, end));

export function shownInput(tool, input) {
  if (!isObject(input)) return null;
  const lines = [];
  let left = SHOWN_CHARS;
  let cut = false;
  for (const line of linesOf(tool, input)) {
    const text = whole(line.text, Math.min(SHOWN_WIDTH, left));
    if (lines.length === SHOWN_LINES || left <= 0 || (line.text && !text)) {
      cut = true;
      break;
    }
    if (text.length < line.text.length) cut = true;
    lines.push({ mark: line.mark, text });
    left -= text.length;
  }
  return { lines, cut };
}

const allowRules = (suggestions) => asList(suggestions).filter((suggestion) => isObject(suggestion) && suggestion.type === "addRules" && suggestion.behavior === "allow");

const readableRule = (rule) => isObject(rule) && typeof rule.toolName === "string" && (rule.ruleContent === undefined || typeof rule.ruleContent === "string");

const ruleText = (rule) => (!readableRule(rule) ? JSON.stringify(rule) ?? String(rule) : rule.ruleContent === undefined ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`);

const bounded = (text) => {
  const shown = whole(text, SHOWN_WIDTH);
  return shown.length < text.length ? `${shown}…` : shown;
};

export function savedRules(suggestions) {
  const rules = allowRules(suggestions);
  const all = rules.flatMap((suggestion) => (Array.isArray(suggestion.rules) ? suggestion.rules : suggestion.rules === undefined ? [] : [suggestion.rules]).map(ruleText));
  return { always: rules.length > 0, rules: all.slice(0, SHOWN_RULES).map(bounded), more: Math.max(0, all.length - SHOWN_RULES) };
}

const LONG_NOTE = `The note to Claude is longer than the host takes (${NOTE_BYTES / 1024} KiB). Shorten it, or deny with no note.`;

export const freshApproval = () => ({ cursor: 0, texts: { deny: "" }, sending: false, note: null });

export const approvalStops = (card) => [{ choice: "allow" }, ...(card.always ? [{ choice: "always" }] : []), { note: true }, { choice: "deny" }, { choice: "stop" }];

export const denyWhy = (text) => (utf8Length(text.trim()) > NOTE_BYTES ? LONG_NOTE : null);

export const withNote = (state, text) => ({ ...state, texts: { ...state.texts, deny: text }, note: state.note === LONG_NOTE && !denyWhy(text) ? null : state.note });

export function approvalStep(card, state, action) {
  const list = approvalStops(card);
  const here = Math.max(0, Math.min(list.length - 1, state.cursor));
  const move = (cursor) => ({ state: { ...state, cursor: Math.max(0, Math.min(list.length - 1, cursor)) }, effect: null });
  if (state.sending) return { state, effect: null };
  switch (action) {
    case "next": return move(here + 1);
    case "prev": return move(here - 1);
    case "first": return move(0);
    case "last": return move(list.length - 1);
    case "feed": return { state, effect: "feed" };
    case "toggle":
    case "choose": {
      const stop = list[here];
      const at = { ...state, cursor: here };
      if (stop.note) return { state: at, effect: "type" };
      const why = stop.choice === "allow" || stop.choice === "always" ? null : denyWhy(state.texts.deny);
      return why ? { state: { ...at, note: why }, effect: null } : { state: at, effect: stop.choice };
    }
    default: return { state, effect: null };
  }
}
