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

export async function refreshProjects(setup, records, io, onResult = () => {}) {
  const at = lastRefresh(io.shared(PROJECTS_KEY));
  const publish = (when) => {
    const { rows } = cachedView(records, setup.machines);
    io.setShared(PROJECTS_KEY, { at: when, projects: projectList(rows, openSpaces(io.spaces(), io.panes(), rows)) });
  };
  publish(at);
  const found = await discoverAll(setup, io.exec, (result) => {
    if (result.failed === undefined) {
      records = mergeResult(records, result);
      io.saveCache(cacheText(records));
    }
    publish(at);
    onResult(result, records);
  });
  publish(io.now());
  return { found, records };
}
