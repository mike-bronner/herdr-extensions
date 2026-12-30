import { absolute } from "./launch.js";

const FACTS = [["folder", "Folder"], ["branch", "Branch"], ["model", "Model"], ["mode", "Mode"], ["session", "Session"]];
const PR_STATES = new Set(["OPEN", "CLOSED", "MERGED"]);
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value) => Number.isInteger(value) && value >= 0;

export const linkable = (folder, machine) => !machine && absolute(folder);

export const plain = (text) => (typeof text === "string" ? text.replace(BIDI, "").replace(BREAKS, " ").trim() : "");

export const prLink = (url) => typeof url === "string" && /^https:\/\/[\x21-\x7e]+$/.test(url);

export function webLink(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /\s/.test(value) || plain(value) !== value) return null;
  try {
    return new URL(value).hostname ? value : null;
  } catch {
    return null;
  }
}

export function sessionFacts(chat) {
  return FACTS.map(([key, label]) => ({ key, label, value: plain(chat?.[key]), link: key === "folder" && linkable(chat?.[key], chat?.machine) })).filter((fact) => fact.value);
}

export function upstreamOf(value) {
  const name = plain(value?.name);
  return name && count(value.ahead) && count(value.behind) ? { name, ahead: value.ahead, behind: value.behind } : null;
}

export function prOf(value) {
  if (!isObject(value) || value.status !== "found" || !Number.isInteger(value.number) || value.number < 1) return null;
  return {
    number: value.number,
    state: PR_STATES.has(value.state) ? value.state : null,
    title: plain(value.title) || null,
    author: plain(value.author) || null,
    comments: count(value.comments) ? value.comments : null,
    url: prLink(value.url) ? value.url : null,
  };
}

export function gitFacts(chat) {
  const machine = chat?.machine ? plain(chat.hostName) : "";
  const upstream = upstreamOf(chat?.upstream);
  const pr = prOf(chat?.pr);
  return [
    machine && { key: "machine", label: "Machine", value: machine },
    upstream && { key: "upstream", label: "Upstream", ...upstream },
    pr && { key: "pr", label: "Pull request", ...pr },
  ].filter(Boolean);
}

export const runTime = (started, stopped, now) => (Number.isFinite(started) && started > 0 ? Math.max(0, (Number.isFinite(stopped) ? stopped : now) - started) : null);

export function statFacts({ stats, started, stopped, now }) {
  const models = (Array.isArray(stats?.models) ? stats.models : []).map(({ model, tokens }) => ({ key: "model", label: plain(model), tokens })).filter((row) => row.label && Number.isFinite(row.tokens) && row.tokens > 0);
  const ran = runTime(started, stopped, now);
  return [
    ...models,
    Number.isFinite(stats?.cost) && stats.cost >= 0 && { key: "cost", label: "Cost", cost: stats.cost },
    ran !== null && { key: "ran", label: "Run time", ms: ran },
  ].filter(Boolean);
}

export function panelKey(event) {
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function || mods.shift) return null;
  return { escape: "close", p: "close", enter: "open", space: "open", o: "pr" }[event?.key] ?? null;
}
