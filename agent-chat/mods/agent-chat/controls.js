import { HOST_PROTOCOL } from "./source.js";

export const MODES = ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const CONFIRM_MODES = ["bypassPermissions", "dontAsk"];

const MODE_LABELS = { default: "Ask first", acceptEdits: "Accept edits", plan: "Plan", auto: "Auto", dontAsk: "Don't ask", bypassPermissions: "Bypass permissions" };
const EFFORT_SHORT = { low: "low", medium: "medium", high: "high", xhigh: "extra high", max: "max" };
const EFFORT_LABELS = { low: "Low effort", medium: "Medium effort", high: "High effort", xhigh: "Extra high effort", max: "Max effort" };

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asText = (value) => (typeof value === "string" ? value : "");

const FIELDS = { set_model: "model", set_permission_mode: "mode", set_effort: "effort" };

export function controlCommand(cmd, value, { id, from, at }) {
  const base = { protocol: HOST_PROTOCOL, id, from, at, cmd };
  return FIELDS[cmd] ? { ...base, [FIELDS[cmd]]: value } : base;
}

export function modelsOf(init) {
  const seen = new Set();
  return (Array.isArray(init?.models) ? init.models : []).flatMap((entry) => {
    const value = asText(entry?.value);
    if (!value || seen.has(value)) return [];
    seen.add(value);
    const efforts = entry.supportsEffort === false || !Array.isArray(entry.supportedEffortLevels) ? [] : EFFORTS.filter((level) => entry.supportedEffortLevels.includes(level));
    return [{ value, label: asText(entry.displayName) || value, model: asText(entry.resolvedModel) || value, efforts }];
  });
}

export function shownModel(model, models, picked) {
  if (typeof model !== "string" || !model) return null;
  const chosen = picked?.model === model ? models.find((entry) => entry.value === picked.value) : null;
  return chosen ?? models.find((entry) => entry.value === model) ?? models.find((entry) => entry.model === model) ?? { value: model, label: model, model, efforts: [] };
}

export const modeLabel = (mode) => MODE_LABELS[mode] ?? mode;

export const effortOf = (value) => (value === null ? null : EFFORTS.includes(value) ? value : undefined);

export const effortLabel = (effort) => (effort === undefined ? "Effort" : effort === null ? "Default effort" : EFFORT_LABELS[effort]);

export const effortShort = (effort) => (effort === undefined ? "effort" : effort === null ? "default" : EFFORT_SHORT[effort]);

export function createControls() {
  const mine = new Map();
  let picked = null;
  let last = null;

  function ack(line) {
    if (Number.isInteger(line.seq) && last?.seq === line.seq && last.cmd_id === line.cmd_id) return last.outcome;
    const own = mine.get(line.cmd_id);
    if (!own) return null;
    const result = isObject(line.result) ? line.result : {};
    const outcome = line.ok !== true ? { cmd: own.cmd, refused: asText(line.error) || "refused", message: asText(line.message) || null } : { cmd: own.cmd, result };
    if (line.ok === true && own.cmd === "set_model" && asText(result.model)) picked = { value: own.value, model: result.model };
    last = { seq: line.seq, cmd_id: line.cmd_id, outcome };
    mine.delete(line.cmd_id);
    return outcome;
  }

  return {
    sent: (command) => mine.set(command.id, { cmd: command.cmd, value: command[FIELDS[command.cmd]] }),
    failed: (command) => mine.delete(command.id),
    pending: (command) => mine.has(command.id),
    sending: (cmd) => [...mine.values()].some((entry) => entry.cmd === cmd),
    busy: () => mine.size > 0,
    line: (entry) => (isObject(entry) && entry.kind === "ack" ? ack(entry) : null),
    picked: () => picked,
    end: () => mine.clear(),
    reset: () => {
      mine.clear();
      picked = null;
      last = null;
    },
  };
}
