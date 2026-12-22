import { exec } from "herdr";
import { LINKS, placeKey, readLinks, readWorktrees, remotesOf } from "./repos.js";

export const CLONES = "glass-sidebar.clones";
export const OPENING = "glass-sidebar.opening";
export const EVERY = 600000;
export const RETRY = 60000;
export const SCAN = 120000;
export const FETCH = 120000;
export const ADD = 600000;
export const QUICK = 20000;
export const SETTLE = 30000;
export const SCRIPT = [
  `find -L "$1" -mindepth 1 -maxdepth 4 \\( -path "$1/Library" -prune \\) -o \\( -name .git -prune -print \\) -o \\( -name '.*' -prune \\) 2>/dev/null | while IFS= read -r found; do`,
  `  dir=\${found%/.git}`,
  `  common=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || continue`,
  `  printf '\\036%s\\n%s\\n' "$dir" "$common"`,
  `  git -C "$dir" remote -v 2>/dev/null`,
  "done",
].join("\n");

const own = (common, dir) => common === `${dir}/.git`;

export function folderName(common) {
  const parts = (common.endsWith("/.git") ? common.slice(0, -5) : common).split("/");
  return parts.at(-1) === ".bare" ? parts.at(-2) : parts.at(-1);
}

const remoteNamed = line => ({ name: line.split(/\s/)[0], repo: remotesOf(line)[0] });

export function readClones(text) {
  const found = new Map();
  for (const block of text.split("\x1e").slice(1)) {
    const [dir, common, ...lines] = block.split("\n");
    if (!dir?.startsWith("/") || !common?.startsWith("/")) continue;
    const remotes = [...new Map(lines.map(remoteNamed).filter(r => r.name && r.repo).map(r => [`${r.name} ${r.repo}`, r])).values()];
    if (!found.has(common) || own(common, dir)) found.set(common, { path: dir, common, name: folderName(common), remotes });
  }
  return [...found.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

const cleanClone = c => c && typeof c.path === "string" && c.path.startsWith("/") && typeof c.common === "string" && typeof c.name === "string" && c.name && Array.isArray(c.remotes)
  ? { path: c.path, common: c.common, name: c.name, remotes: c.remotes.filter(r => typeof r?.name === "string" && typeof r.repo === "string").map(r => ({ name: r.name, repo: r.repo })) } : null;

export const clonesOf = saved => (Array.isArray(saved) ? saved : []).map(cleanClone).filter(Boolean);

export function clonesFor(repo, checkouts, saved) {
  const want = repo?.toLowerCase();
  if (!want) return [];
  const found = new Map();
  for (const c of saved) {
    if (c.remotes.some(r => r.repo === want)) found.set(c.common, { path: c.path, name: c.name, open: false, origin: c.remotes.some(r => r.name === "origin" && r.repo === want) });
  }
  for (const { checkout: c } of checkouts) {
    const [machine, common] = JSON.parse(c.repo), [, path] = JSON.parse(c.id);
    if (machine !== null || !c.remotes?.includes(want)) continue;
    const seen = found.get(common);
    if (!seen?.open) found.set(common, { path: seen?.path ?? path, name: folderName(common), open: true, origin: seen?.origin ?? false });
  }
  return [...found.values()].sort((a, b) => (b.open - a.open) || (b.origin - a.origin) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(({ path, name }) => ({ path, name }));
}

export const worktreeable = card => Boolean(card.url && (card.pr.fork || card.pr.branch) && card.clones?.length);

export function slug(branch) {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function worktreeRoot(text, home) {
  const directory = (text === null ? {} : JSON.parse(text))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.trim();
  if (path === "~" || path.startsWith("~/")) path = home.replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/")) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}

const SAFE_PART = /^(?!\.\.?$)[^/\0]+$/;
const SAFE_BRANCH = /^(?!-)[^\0-\x20\x7f~^:?*[\\]+$/;

export function worktreePath(root, name, branch) {
  const leaf = slug(branch);
  if (!SAFE_PART.test(name) || !SAFE_PART.test(leaf)) throw new Error(`Glass will not place a worktree for ${branch} outside ${root}.`);
  return `${root}/${name}/${leaf}`;
}

const reason = (r, fallback) => (r.stderr || r.stdout || "").trim() || fallback;

export async function openPull({ repo, branch: head, number, fork, clones }, { root, home }) {
  if (fork && !(Number.isInteger(number) && number > 0)) throw new Error("Glass could not read the pull request's number.");
  const branch = fork ? `pr-${number}` : head;
  if (typeof branch !== "string" || !SAFE_BRANCH.test(branch)) throw new Error(`The branch name ${JSON.stringify(String(branch))} is not one Glass will check out.`);
  const [clone] = clones;
  if (!clone) throw new Error(`No clone of ${repo} on this computer.`);
  const git = (args, timeout = QUICK, cwd = clone.path) => exec("git", args, { cwd, on: null, timeout });
  const ours = async cwd => {
    if (!fork) return true;
    const r = await git(["config", "-z", "--get-regexp", LINKS], QUICK, cwd);
    if (r.code !== 0 && r.code !== 1) throw new Error(reason(r, `git could not read what ${branch} tracks in ${cwd}.`));
    return readLinks(r.code === 0 ? r.stdout : "").get(branch) === repo.toLowerCase();
  };
  const valid = await git(["check-ref-format", `refs/heads/${branch}`]);
  if (valid.code !== 0) throw new Error(`Git does not accept the branch name ${branch}.`);
  for (const c of clones) {
    const listed = await exec("git", ["worktree", "list", "--porcelain", "-z"], { cwd: c.path, on: null, timeout: QUICK }).catch(error => ({ code: -1, stderr: String(error?.message ?? error) }));
    if (listed.code !== 0) {
      if (c === clone) throw new Error(reason(listed, `git worktree list failed in ${clone.path}.`));
      continue;
    }
    const there = readWorktrees(listed.stdout, null).find(w => w.branch === branch);
    if (there && await ours(c.path).catch(error => { if (c === clone) throw error; return false; })) return { folder: there.path, made: false, notices: [] };
  }
  const remotes = await git(["remote", "-v"]);
  if (remotes.code !== 0) throw new Error(reason(remotes, `git remote failed in ${clone.path}.`));
  const named = remotes.stdout.split("\n").map(remoteNamed).filter(r => r.repo === repo.toLowerCase() && r.name && !r.name.startsWith("-"));
  const remote = (named.find(r => r.name === "origin") ?? named[0])?.name;
  if (!remote) throw new Error(`${clone.path} has no remote for ${repo}.`);
  const merge = fork ? `refs/pull/${number}/head` : `refs/heads/${branch}`, tracking = `refs/remotes/${remote}/${branch}`;
  const upstream = `${remote}/${merge.replace(/^refs\/(heads\/)?/, "")}`;
  const folder = worktreePath(root, clone.name, branch);
  if ((await exec("test", ["-e", folder], { on: null, timeout: QUICK })).code === 0) throw new Error(`${folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder} already exists.`);
  const pushedCommit = fork ? async () => {
    const fetched = await git(["fetch", "--porcelain", "--no-tags", remote, merge], FETCH);
    if (fetched.code !== 0) throw new Error(reason(fetched, `git fetch of #${number} failed.`));
    const sha = /^\S [0-9a-f]+ ([0-9a-f]{40}|[0-9a-f]{64}) FETCH_HEAD$/m.exec(fetched.stdout)?.[1];
    const pushed = sha && await git(["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
    if (!pushed || pushed.code !== 0) throw new Error(`${remote} has no commit for #${number}.`);
    return sha;
  } : async () => {
    const fetched = await git(["fetch", "--no-tags", remote, `+refs/heads/${branch}:${tracking}`], FETCH);
    if (fetched.code !== 0) throw new Error(reason(fetched, `git fetch of ${branch} failed.`));
    const pushed = await git(["rev-parse", "--verify", "--quiet", `${tracking}^{commit}`]);
    if (pushed.code !== 0) throw new Error(`${remote} has no branch ${branch}.`);
    return pushed.stdout.trim();
  };
  const add = async args => {
    const added = await git(args, ADD);
    if (added.code === 0) return [];
    const listed = await git(["worktree", "list", "--porcelain", "-z"]).catch(() => ({ code: -1 }));
    const top = await git(["rev-parse", "--show-toplevel"], QUICK, folder).catch(() => ({ code: -1 }));
    const here = [folder, top.code === 0 ? top.stdout.trim() : folder];
    if (listed.code === 0 && readWorktrees(listed.stdout, null).some(w => here.includes(w.path) && w.branch === branch)) {
      return [`The worktree exists, but git reports that its post-checkout hook or a later step failed: ${reason(added, "git gave no reason.")}`];
    }
    throw new Error(reason(added, "git worktree add failed."));
  };
  const setting = key => `branch.${branch}.${key}`;
  const read = async key => {
    const r = await git(["config", "--get", setting(key)]);
    if (r.code !== 0 && r.code !== 1) throw new Error(reason(r, `git could not read what ${branch} tracks.`));
    return r.code === 0 ? r.stdout.trim() : "";
  };
  const track = async () => {
    const was = { remote: await read("remote"), merge: await read("merge") };
    if (was.remote === remote && was.merge === merge) return [];
    for (const [key, value] of [["remote", remote], ["merge", merge]]) {
      const set = await git(["config", "--replace-all", setting(key), value]);
      if (set.code !== 0) throw new Error(reason(set, `git could not write ${setting(key)}.`));
    }
    const before = [was.remote === "." ? "" : was.remote, was.merge.replace(/^refs\/(heads\/)?/, "")].filter(Boolean).join("/");
    return before ? [`${branch} tracked ${before} and now tracks ${upstream}.`] : [];
  };
  const tracked = () => track().catch(error => [`The worktree is open, but ${branch} does not track ${upstream}: ${error?.message ?? error}`]);
  const local = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
  if (local.code === 0 && !await ours(clone.path)) throw new Error(`${branch} on this computer does not track #${number} of ${repo}, so Glass leaves it alone.`);
  if (local.code !== 0) {
    const start = await pushedCommit();
    const notices = await add(["worktree", "add", "--no-track", "-b", branch, folder, fork ? start : tracking]);
    return { folder, made: true, notices: [...notices, ...await tracked()] };
  }
  const notices = await add(["worktree", "add", folder, branch]);
  const kept = error => { notices.push(`The worktree holds ${branch} as it was on this computer: ${error?.message ?? error}`); return null; };
  const ancestor = async (older, newer) => {
    const r = await git(["merge-base", "--is-ancestor", older, newer]);
    if (r.code !== 0 && r.code !== 1) throw new Error(reason(r, "git merge-base failed."));
    return r.code === 0;
  };
  const catchUp = async (mine, theirs) => {
    if (mine === theirs) return;
    if (await ancestor(mine, theirs)) {
      const moved = await git(["merge", "--ff-only", theirs], ADD, folder);
      if (moved.code !== 0) throw new Error(reason(moved, `git could not fast-forward ${branch}.`));
    } else if (!await ancestor(theirs, mine)) {
      notices.push(`GitHub has newer commits on ${branch} than this computer. The worktree holds the local commits, and nothing was merged.`);
    }
  };
  const theirs = await pushedCommit().catch(kept);
  if (theirs) {
    await catchUp(local.stdout.trim(), theirs).catch(kept);
    notices.push(...await tracked());
  }
  return { folder, made: true, notices };
}

export const spaceAt = (rows, folder) => rows.find(r => r.checkout?.id === placeKey(null, folder))?.space ?? null;

export class Clones {
  constructor(saved) {
    this.at = null;
    this.wait = EVERY;
    this.pending = false;
    this.found = clonesOf(saved);
  }

  due(now) {
    if (this.pending || (this.at !== null && now - this.at < this.wait)) return false;
    this.pending = true;
    return true;
  }

  async look(home) {
    let found = null;
    try {
      const r = await exec("sh", ["-c", SCRIPT, "sh", home], { on: null, timeout: SCAN });
      if (r.code === 0) found = readClones(r.stdout);
    } catch {}
    if (found) this.found = found;
    this.wait = found ? EVERY : RETRY;
    this.at = Date.now();
    this.pending = false;
  }

  shown() {
    return this.found;
  }
}
