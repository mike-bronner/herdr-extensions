import { exec } from "herdr";
import { QUICK, SAFE_BRANCH, fetchRemotes, plain } from "./clones.js";
import { repoOf } from "./pulls.js";

export const MERGES = "glass-sidebar.merges";
export const NAMED = 3;
export const MERGE = [
  "objects=$(git rev-parse --path-format=absolute --git-path objects) || exit 125",
  "dir=$(mktemp -d) || exit 125",
  `trap 'rm -rf "$dir"' EXIT`,
  `GIT_OBJECT_DIRECTORY="$dir" GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects" git merge-tree --write-tree --name-only -z --no-messages "$1" "$2"`,
].join("\n");

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const oidOf = text => typeof text === "string" && OID.test(text) ? text : null;

export const triable = pr => pr?.conflicts === true && typeof pr.url === "string" && Boolean(oidOf(pr.oid) && oidOf(pr.baseOid)) && typeof pr.base === "string" && Boolean(pr.base);

export function readMerge(r) {
  if (r?.code === 0) return { total: 0 };
  const [tree, ...rest] = String(r?.stdout ?? "").split("\0");
  if (r?.code !== 1 || !OID.test(tree)) return null;
  const files = [...new Set(rest.filter(Boolean))];
  return files.length ? { total: files.length, files: files.slice(0, NAMED).map(file => plain(file, 200)) } : null;
}

const merged = (path, base, head) => exec("sh", ["-c", MERGE, "sh", base, head], { cwd: path, on: null, timeout: QUICK }).then(readMerge, () => null);

async function localBase(path, repo, base) {
  if (!SAFE_BRANCH.test(base)) return null;
  const listed = await exec("git", ["remote", "-v"], { cwd: path, on: null, timeout: QUICK });
  if (listed.code !== 0) return null;
  const names = [...new Set(fetchRemotes(listed.stdout).filter(r => r.repo === repo && SAFE_BRANCH.test(r.name)).map(r => r.name))].sort((a, b) => (b === "origin") - (a === "origin"));
  const refs = names.map(name => `refs/remotes/${name}/${base}`);
  if (!refs.length) return null;
  const found = await exec("git", ["for-each-ref", "--format=%(objectname) %(objecttype) %(refname)", ...refs], { cwd: path, on: null, timeout: QUICK });
  if (found.code !== 0) return null;
  const at = new Map(found.stdout.split("\n").map(line => line.split(" ")).filter(([oid, type]) => oidOf(oid) && type === "commit").map(([oid, , ref]) => [ref, oid]));
  return refs.map(ref => at.get(ref)).find(Boolean) ?? null;
}

export async function conflicted(pr, clones) {
  const repo = repoOf(pr.url)?.toLowerCase();
  for (const { path } of clones) {
    const exact = await merged(path, pr.baseOid, pr.oid);
    if (exact) return exact.total ? { ...exact, exact: true } : null;
    const older = repo ? await localBase(path, repo, pr.base).catch(() => null) : null;
    const local = older && older !== pr.baseOid ? await merged(path, older, pr.oid) : null;
    if (local) return local.total ? { ...local, exact: false } : null;
  }
  return null;
}

const cleanMerge = m => {
  if (!m || !oidOf(m.head) || !oidOf(m.base)) return null;
  const counted = Number.isInteger(m.total) && m.total > 0 && Array.isArray(m.files) && m.files.length > 0 && m.files.length <= NAMED && m.files.every(f => typeof f === "string") && typeof m.exact === "boolean";
  return counted ? { head: m.head, base: m.base, total: m.total, files: m.files.map(f => plain(f, 200)), exact: m.exact } : { head: m.head, base: m.base, total: null };
};

export const mergesOf = saved => saved && typeof saved === "object" && !Array.isArray(saved)
  ? Object.fromEntries(Object.entries(saved).map(([url, m]) => [url, cleanMerge(m)]).filter(([, m]) => m)) : {};

const same = (m, pr) => Boolean(m) && m.head === pr.oid && m.base === pr.baseOid;
export const mergeFor = (merges, pr) => pr && Object.hasOwn(merges, pr.url ?? "") && same(merges[pr.url], pr) && merges[pr.url].total ? merges[pr.url] : null;

export class Merges {
  constructor(saved) {
    this.found = mergesOf(saved);
    this.pending = new Set();
  }

  due(cards) {
    const jobs = new Map();
    for (const { pr, clones } of cards) {
      if (!triable(pr) || !clones?.length || this.pending.has(pr.url) || jobs.has(pr.url) || same(Object.hasOwn(this.found, pr.url) ? this.found[pr.url] : null, pr)) continue;
      jobs.set(pr.url, { pr, clones });
    }
    for (const url of jobs.keys()) this.pending.add(url);
    return [...jobs.values()];
  }

  async look({ pr, clones }) {
    const found = await conflicted(pr, clones).catch(() => null);
    this.found = { ...this.found, [pr.url]: { head: pr.oid, base: pr.baseOid, total: found?.total ?? null, ...(found && { files: found.files, exact: found.exact }) } };
    this.pending.delete(pr.url);
  }

  shown() {
    return this.found;
  }
}
