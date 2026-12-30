import { exec } from "herdr";
import { EVERY, QUICK, SAFE_BRANCH, fetchRemotes, plain } from "./clones.js";
import { repoOf } from "./pulls.js";
import { AT_ONCE } from "./repos.js";

export const MERGES = "glass-sidebar.merges";
export const NAMED = 3;
export const AGAIN = EVERY;
export const STUCK = 4 * QUICK;
export const MERGE = [
  "unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_CONFIG GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT GIT_ATTR_SOURCE GIT_NAMESPACE GIT_REPLACE_REF_BASE",
  "objects=$(git rev-parse --path-format=absolute --git-path objects) || exit 125",
  "format=$(git rev-parse --show-object-format) || exit 125",
  `dir=$(mktemp -d "\${TMPDIR:-/tmp}/glass-merge.XXXXXXXX") || exit 125`,
  `trap 'rm -rf "$dir"' EXIT`,
  "export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_NO_LAZY_FETCH=1 GIT_NO_REPLACE_OBJECTS=1",
  `git init -q --bare --template= --object-format="$format" "$dir/repo" || exit 125`,
  `printf '%s\\n' "$objects" > "$dir/repo/objects/info/alternates" || exit 125`,
  `GIT_DIR="$dir/repo" git merge-tree --write-tree --name-only -z --no-messages "$1" "$2"`,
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
  for (const { path } of clones) {
    const exact = await merged(path, pr.baseOid, pr.oid);
    if (exact) return exact.total ? { ...exact, exact: true } : null;
  }
  const repo = repoOf(pr.url)?.toLowerCase();
  if (!repo || !SAFE_BRANCH.test(pr.base)) return null;
  for (const { path } of clones) {
    const older = await localBase(path, repo, pr.base).catch(() => null);
    const local = older && older !== pr.baseOid ? await merged(path, older, pr.oid) : null;
    if (local) return local.total ? { ...local, exact: false } : null;
  }
  return null;
}

const cleanMerge = m => {
  if (!m || !oidOf(m.head) || !oidOf(m.base)) return null;
  const at = Number.isFinite(m.at) ? m.at : 0;
  const counted = Number.isInteger(m.total) && m.total > 0 && Array.isArray(m.files) && m.files.length > 0 && m.files.length <= NAMED && m.files.every(f => typeof f === "string") && typeof m.exact === "boolean";
  return counted ? { head: m.head, base: m.base, total: m.total, files: m.files.map(f => plain(f, 200)), exact: m.exact, at } : { head: m.head, base: m.base, total: null, at };
};

export const mergesOf = saved => saved && typeof saved === "object" && !Array.isArray(saved)
  ? Object.fromEntries(Object.entries(saved).map(([url, m]) => [url, cleanMerge(m)]).filter(([, m]) => m)) : {};

const same = (m, pr) => Boolean(m) && m.head === pr.oid && m.base === pr.baseOid;
export const mergeFor = (merges, pr) => pr && Object.hasOwn(merges, pr.url ?? "") && same(merges[pr.url], pr) && merges[pr.url].total ? merges[pr.url] : null;
const settled = (m, pr, now) => same(m, pr) && (m.exact === true || now - m.at < AGAIN);

const hereAt = key => {
  const [machine, path] = JSON.parse(key);
  return machine === null && typeof path === "string" && path.startsWith("/") ? [path] : [];
};

export function mergeClones(card) {
  if (card.url) return card.clones ?? [];
  const own = [...card.rows.filter(r => r.checkout && r.pr?.url === card.pr?.url).map(r => r.checkout.id), ...(card.place ? [JSON.stringify([card.place.machine ?? null, card.place.folder])] : [])];
  return [...new Set(own.flatMap(hereAt))].map(path => ({ path }));
}

export class Merges {
  constructor(saved) {
    this.found = mergesOf(saved);
    this.pending = new Map();
  }

  due(cards, now) {
    for (const [url, job] of this.pending) if (now - job.at >= STUCK) {
      this.pending.delete(url);
      this.settle(job.pr, null, now);
    }
    const jobs = new Map();
    for (const { pr, clones } of cards) {
      if (this.pending.size + jobs.size >= AT_ONCE) break;
      if (!triable(pr) || !clones?.length || this.pending.has(pr.url) || jobs.has(pr.url) || settled(this.at(pr.url), pr, now)) continue;
      jobs.set(pr.url, { pr, clones, at: now });
    }
    for (const [url, job] of jobs) this.pending.set(url, job);
    return [...jobs.values()];
  }

  async look(job) {
    const found = await conflicted(job.pr, job.clones).catch(() => null), url = job.pr.url;
    if (this.pending.get(url) === job) this.pending.delete(url);
    else if (this.pending.has(url) || !found?.total || !same(this.at(url), job.pr) || this.at(url).exact) return;
    this.settle(job.pr, found, Date.now());
  }

  at(url) {
    return Object.hasOwn(this.found, url) ? this.found[url] : null;
  }

  settle(pr, found, now) {
    const before = this.at(pr.url), kept = found?.total ? found : same(before, pr) && before.total ? before : null;
    this.found = { ...this.found, [pr.url]: { head: pr.oid, base: pr.baseOid, total: kept?.total ?? null, ...(kept && { files: kept.files, exact: kept.exact }), at: now } };
  }

  keep(urls) {
    if (Object.keys(this.found).some(url => !urls.has(url))) this.found = Object.fromEntries(Object.entries(this.found).filter(([url]) => urls.has(url)));
  }

  shown() {
    return this.found;
  }
}
