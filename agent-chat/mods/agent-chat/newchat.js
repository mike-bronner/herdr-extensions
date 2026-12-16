import { spaceFolder } from "./open.js";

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

export function matchingProjects(projects, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return projects.filter((project) => {
    const hay = `${project.path} ${project.machine ?? ""}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

export function pickedAt(shown, selected) {
  const at = shown.findIndex((project) => projectKey(project) === selected);
  return at === -1 ? 0 : at;
}

export function newChatRequest(message, project, spaces) {
  const prompt = typeof message === "string" ? message.trim() : "";
  if (!prompt) return { refused: "message" };
  if (!project) return { refused: "project" };
  const listed = text(project.space) && (Array.isArray(spaces) ? spaces : []).some((space) => space?.id === project.space);
  return { open: listed ? { space: project.space, prompt } : { folder: project.path, machine: project.machine, prompt } };
}

export function listNote(state) {
  if (state === "missing") return "Project Finder is not installed, so there is no project list to pick from. Install the project-finder mod to start a chat here.";
  if (state === "none") return "Project Finder has not shared a project list yet. It is searching your machines now. If no list comes, update Project Finder.";
  if (state === "searching") return "Project Finder is searching your machines for projects…";
  if (state === "empty") return "Project Finder found no projects on your machines, so there is nothing to pick.";
  return null;
}
