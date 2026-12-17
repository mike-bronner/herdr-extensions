import { endedChats } from "./chats.js";

export const IDLE_SETTING = "agent-inbox.idleMinutes";
export const DEFAULT_IDLE_MINUTES = 30;

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);

export function idleTime(settingsText) {
  let minutes;
  try { minutes = JSON.parse(settingsText ?? "null")?.[IDLE_SETTING]; } catch {}
  return (typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_IDLE_MINUTES) * 60000;
}

export function closableSpaces({ spaces, panes, terminals, hosted, agents }, seen, home) {
  if (typeof home !== "string" || home === "") return new Set();
  const live = { panes, terminals, spaces, hosted };
  const ended = new Set(endedChats(live, seen).map((row) => row.pane));
  const running = listOf(agents);
  const agentPanes = new Set(running.map((a) => a.pane));
  const agentSpaces = new Set(running.map((a) => a.space));
  const idleShell = (p) => Boolean(p.terminal) && !p.mod && p.program?.shell === true && !p.program.agent && p.status !== "working";
  const quiet = (p) => !agentPanes.has(p.pane) && p.cwd !== home && (p.mod === "agent-chat" ? ended.has(p.pane) : idleShell(p));
  return new Set(listOf(spaces).filter((s) => {
    if ((s.machine ?? null) !== null || s.name === "~" || s.folder === home || agentSpaces.has(s.id) || !Array.isArray(s.tabs)) return false;
    const tabs = listOf(s.tabs).map((tab) => tab.id);
    const mine = listOf(panes).filter((p) => tabs.includes(p.tab));
    return tabs.length > 0 && tabs.every((id) => mine.some((p) => p.tab === id)) && mine.every(quiet);
  }).map((s) => s.id));
}
