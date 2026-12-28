import { cacheText, cachedView, mergeResult } from "./cache.js";
import { buildEntries, discoverAll, openSpaces, sameProject } from "./picker.js";

export const PROJECTS_KEY = "project-finder.projects";
const KIND_NAME = { repo: "project", worktree: "worktree" };

export function projectList(rows, open) {
  return buildEntries(rows, open, 0).map(({ path, machine, kind }) => ({
    path,
    machine,
    kind: KIND_NAME[kind],
    space: open.find((o) => sameProject(o, { path, machine }))?.id ?? null,
  }));
}

export const lastRefresh = (value) => (Number.isFinite(value?.at) ? value.at : null);

const later = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

let newest = 0;

export async function refreshProjects(setup, records, io, onResult = () => {}) {
  const mine = ++newest;
  const publish = (when = null) => {
    if (mine !== newest) return;
    const { rows } = cachedView(records, setup.machines);
    const at = later(lastRefresh(io.shared(PROJECTS_KEY)), when);
    io.setShared(PROJECTS_KEY, { at, projects: projectList(rows, openSpaces(io.spaces(), io.panes(), rows)) });
  };
  publish();
  const found = await discoverAll(setup, io.exec, (result) => {
    if (result.failed === undefined) {
      records = mergeResult(records, result);
      if (mine === newest) io.saveCache(cacheText(records));
    }
    publish();
    onResult(result, records);
  });
  publish(io.now());
  return { found, records };
}
