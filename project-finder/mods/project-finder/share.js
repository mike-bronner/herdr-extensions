import { cachedView, cacheText, fresher, mergeResult, readRecords, storedRecord } from "./cache.js";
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

export const sharedRecords = (value, machines) => readRecords(value?.records, machines) ?? [];

export const knownRecords = (own, value, machines, now) => fresher(sharedRecords(value, machines), own, now);

const later = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

export async function refreshProjects(setup, records, io, onResult = () => {}) {
  const started = io.now();
  let failure = null;
  const publish = (when = null) => {
    try {
      const value = io.shared(PROJECTS_KEY);
      records = knownRecords(records, value, setup.machines, io.now());
      const { rows } = cachedView(records, setup.machines);
      const projects = projectList(rows, openSpaces(io.spaces(), io.panes(), rows));
      io.setShared(PROJECTS_KEY, { at: later(lastRefresh(value), when), projects, records: records.map(storedRecord) });
    } catch (error) {
      failure = error;
    }
  };
  publish();
  const found = await discoverAll(setup, io.exec, (result) => {
    if (result.failed === undefined) records = mergeResult(records, { ...result, found: started }, io.now());
    publish();
    if (result.failed === undefined) io.saveCache(cacheText(records));
    onResult(result, records);
  });
  publish(io.now());
  return { found, records, failure };
}
