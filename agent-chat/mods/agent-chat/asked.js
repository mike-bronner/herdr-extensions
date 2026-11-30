import { statusText } from "./panel.js";

const text = (value) => (typeof value === "string" ? value : "");
const entry = (map, key) => (map && typeof map === "object" && Object.hasOwn(map, key) ? map[key] : undefined);
const TRAILING_PATH = /(^|,?\s+)("\/(?:[^"\\]|\\.)*"|\/[^\s"]+)$/;
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;
const NOTES_ONLY = "(notes only)";
const unescape = (value) => value.replace(/\\(["\\])/g, "$1");

export function filesOf(value, attached = () => false) {
  const files = [];
  let rest = value;
  for (let found = TRAILING_PATH.exec(rest); found; found = TRAILING_PATH.exec(rest)) {
    const path = found[2].startsWith("\"") ? unescape(found[2].slice(1, -1)) : found[2];
    if (!attached(path)) break;
    files.unshift(path);
    rest = rest.slice(0, found.index);
  }
  return { rest, files };
}

export function picksOf(question, answer) {
  const labels = (Array.isArray(question.options) ? question.options : []).map((option) => text(option?.label)).filter(Boolean);
  if (!question.multiSelect) return labels.includes(answer) ? { picks: [answer], own: "" } : { picks: [], own: answer };
  const forms = labels.flatMap((label) => [[label, label], [label, `"${label}"`]]).sort((a, b) => b[1].length - a[1].length);
  const picks = [];
  let rest = answer;
  for (;;) {
    const found = forms.find(([label, form]) => !picks.includes(label) && (rest === form || rest.startsWith(`${form}, `)));
    if (!found) {
      const quoted = QUOTED.exec(rest);
      return { picks, own: quoted ? unescape(quoted[1]) : rest };
    }
    picks.push(found[0]);
    rest = rest.slice(found[1].length + 2);
  }
}

const ownOf = (item, question) => {
  const answer = entry(item.answers, question.question);
  if (typeof answer !== "string" || !answer.trim()) return null;
  return answer === NOTES_ONLY ? { picks: [], own: "" } : picksOf(question, answer);
};

export const pathsOf = (item) => item.questions.flatMap((question) => filesOf(ownOf(item, question)?.own ?? "", () => true).files);

export function replyOf(item, at) {
  const question = Array.isArray(item.questions) ? item.questions[at] : null;
  const chosen = question && typeof question === "object" ? ownOf(item, question) : null;
  if (!chosen) return null;
  const note = entry(item.annotations, question.question);
  const attached = Array.isArray(item.attached) ? item.attached : [];
  const { rest, files } = filesOf(chosen.own, (path) => attached.includes(path));
  return { picks: chosen.picks, own: rest.trim(), files, note: text(note?.notes).trim(), preview: text(note?.preview) };
}

export function outcomeOf(item) {
  if (item.status === "open") return { label: statusText(item), why: "", none: "" };
  if (item.status !== "declined") return { label: statusText(item), why: item.answers ? "" : text(item.result).trim(), none: "No answer" };
  const result = text(item.result).trim();
  const refused = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/.exec(result);
  if (refused) return { label: "Not shown", why: refused[1].trim(), none: "Not asked" };
  if (result.includes("The user wants to clarify these questions.")) return { label: "Cancelled to clarify", why: "", none: "No answer" };
  const said = /the user said:\n([\s\S]*)$/.exec(result);
  return { label: "Cancelled", why: said ? said[1].trim() : "", none: "No answer" };
}
