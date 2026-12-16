import { absolute } from "./launch.js";

const FACTS = [["folder", "Folder"], ["branch", "Branch"], ["model", "Model"], ["mode", "Mode"], ["session", "Session"]];

const shown = (value) => typeof value === "string" && value.trim() !== "";

export const linkable = (folder, machine) => !machine && absolute(folder);

export function sessionFacts(chat) {
  return FACTS.filter(([key]) => shown(chat?.[key])).map(([key, label]) => ({ key, label, value: chat[key], link: key === "folder" && linkable(chat[key], chat.machine) }));
}

export function panelKey(event) {
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function || mods.shift) return null;
  return { escape: "close", p: "close", enter: "open", space: "open" }[event?.key] ?? null;
}
