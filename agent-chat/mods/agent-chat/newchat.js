import { accountsArgs } from "./continue.js";
import { absolute } from "./launch.js";
import { spaceFolder } from "./open.js";
import { TAIL_TIMEOUT_MS } from "./source.js";

export const NEW_DRAFT_KEY = "agent-chat.new-chat";
export const PROJECTS_KEY = "project-finder.projects";
export const PROJECT_FINDER = "project-finder";
export const REFRESH_OVERLAY = { mod: PROJECT_FINDER, kind: "window", frame: "none", width: 1, height: 1, key: "project-finder.refresh", props: { refresh: true } };
export const OPEN_OVERLAY = { mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1 };

const text = (value) => typeof value === "string" && value !== "";
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const valid = (entry) => object(entry) && spaceFolder(entry.path)
  && (entry.machine === null || entry.machine === undefined || typeof entry.machine === "string")
  && (entry.space === null || entry.space === undefined || typeof entry.space === "string");

export function projectsOf(value, spaces) {
  if (!object(value) || !Array.isArray(value.projects)) return { state: "none", projects: [] };
  const live = new Set((Array.isArray(spaces) ? spaces : []).map((space) => space?.id).filter(text));
  const projects = value.projects.filter(valid).map((entry) => ({
    path: entry.path,
    machine: text(entry.machine) ? entry.machine : null,
    kind: entry.kind === "worktree" ? "worktree" : "project",
    space: live.has(entry.space) ? entry.space : null,
  }));
  const ordered = [...projects.filter((entry) => entry.space), ...projects.filter((entry) => !entry.space)];
  if (ordered.length) return { state: "ready", projects: ordered };
  return { state: Number.isFinite(value.at) ? "empty" : "searching", projects: [] };
}

export const projectKey = (project) => `${project.machine ?? ""}\n${project.path}`;

export const projectName = (project) => project.path.replace(/\/+$/, "").split("/").pop() || project.path;

const wordsOf = (query) => String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
const holds = (hay, query) => wordsOf(query).every((word) => hay.toLowerCase().includes(word));

export const matchingProjects = (projects, query) => projects.filter((project) => holds(`${project.path} ${project.machine ?? ""}`, query));

export const matchingAccounts = (accounts, query) => accounts.filter((account) => holds(account, query));

export function newChatRequest(message, project, account, spaces, here = {}) {
  const prompt = typeof message === "string" ? message.trim() : "";
  if (!prompt) return { refused: "message" };
  if (!project) return { refused: "project" };
  const first = absolute(account) ? { prompt, account } : { prompt };
  const listed = text(project.space) && (Array.isArray(spaces) ? spaces : []).some((space) => space?.id === project.space);
  if (listed && text(here.pane) && project.space === here.space) return { open: { pane: here.pane, ...first }, inPlace: true };
  return { open: listed ? { space: project.space, ...first } : { folder: project.path, machine: project.machine, ...first } };
}

export const accountName = (dir) => dir.replace(/\/+$/, "").split("/").pop() || dir;

export async function projectAccounts(project, io) {
  if (!spaceFolder(project?.path)) return null;
  const read = await Promise.resolve().then(() => io.exec("node", accountsArgs(project.path), { on: project.machine, timeout: TAIL_TIMEOUT_MS })).catch(() => null);
  let reply = null;
  try {
    reply = read?.code === 0 ? JSON.parse(read.stdout) : null;
  } catch {}
  if (!absolute(reply?.account) || !Array.isArray(reply.accounts)) return null;
  return { account: reply.account, accounts: [...new Set([reply.account, ...reply.accounts.filter(absolute)])] };
}

export function ownPlace(panes, spaces, pane) {
  const tab = text(pane) ? (Array.isArray(panes) ? panes : []).find((item) => item?.pane === pane)?.tab : null;
  const space = text(tab) ? (Array.isArray(spaces) ? spaces : []).find((item) => (Array.isArray(item?.tabs) ? item.tabs : []).some((entry) => entry?.id === tab)) : null;
  return { pane: text(pane) ? pane : null, tab: text(tab) ? tab : null, space: text(space?.id) ? space.id : null };
}

export function listNote(state) {
  if (state === "missing") return "Project Finder is not installed, so there is no project list to pick from. Install the project-finder mod to start a chat here.";
  if (state === "none") return "Project Finder has not shared a project list yet. It is searching your machines now. If no list comes, update Project Finder.";
  if (state === "searching") return "Project Finder is searching your machines for projects…";
  if (state === "empty") return "Project Finder found no projects on your machines, so there is nothing to pick.";
  return null;
}
