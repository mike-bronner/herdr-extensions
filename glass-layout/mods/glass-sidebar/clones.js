import { exec } from "herdr";
import { LINKS, placeKey, pullBranch, readLinks, readWorktrees, remoteRepos, remotesOf } from "./repos.js";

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

const wantedOf = repos => [repos].flat().filter(r => typeof r === "string" && r).map(r => r.toLowerCase());

function savedFor(wants, saved) {
  const found = new Map(), want = repo => wants.includes(repo);
  for (const c of saved) {
    if (c.remotes.some(r => want(r.repo))) found.set(c.common, { path: c.path, common: c.common, name: c.name, open: false, origin: c.remotes.some(r => r.name === "origin" && want(r.repo)) });
  }
  return found;
}

export const localOf = checkouts => checkouts.flatMap(({ checkout: c }) => {
  const [machine, common] = JSON.parse(c.repo), [, path] = JSON.parse(c.id);
  return machine === null && c.remotes?.length ? [{ common, path, remotes: c.remotes }] : [];
});

function matched(wants, local, saved) {
  const found = new Map(saved);
  for (const { common, path, remotes } of local) {
    if (!remotes.some(repo => wants.includes(repo))) continue;
    const seen = found.get(common);
    if (!seen?.open) found.set(common, { path: seen?.path ?? path, common, name: folderName(common), open: true, origin: seen?.origin ?? false });
  }
  return [...found.values()].sort((a, b) => (b.open - a.open) || (b.origin - a.origin) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(({ path, common, name }) => ({ path, common, name }));
}

export const named = homes => homes.map(({ path, name }) => ({ path, name }));

export function clonesFor(repos, checkouts, saved) {
  const wants = wantedOf(repos);
  return wants.length ? named(matched(wants, localOf(checkouts), savedFor(wants, saved))) : [];
}

export class Matches {
  constructor() {
    this.saved = null;
    this.by = new Map();
    this.made = 0;
  }

  of(repos, local, saved) {
    return named(this.homes(repos, local, saved));
  }

  homes(repos, local, saved) {
    const wants = wantedOf(repos), key = JSON.stringify(wants);
    if (!wants.length) return [];
    if (saved !== this.saved) [this.saved, this.by] = [saved, new Map()];
    if (!this.by.has(key)) {
      this.made++;
      this.by.set(key, savedFor(wants, saved));
    }
    return matched(wants, local, this.by.get(key));
  }
}

export const worktreeable = card => Boolean(card.url && card.pr.branch && (!card.pr.fork || card.pr.head) && card.clones?.length);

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
export const SAFE_BRANCH = /^(?!-)[^\0-\x20\x7f~^:?*[\\]+$/;

export function worktreePath(root, name, branch) {
  const leaf = slug(branch);
  if (!SAFE_PART.test(name) || !SAFE_PART.test(leaf)) throw new Error(`Glass will not place a worktree for ${branch} outside ${root}.`);
  return `${root}/${name}/${leaf}`;
}

const UNPLAIN = /[\p{Cf}\p{Cc}]|[^\S ]|  |^ | $/u;

export function plain(text, max) {
  const raw = String(text ?? "");
  if (raw.length <= max && !UNPLAIN.test(raw)) return raw;
  const chars = [...raw.replace(/\p{Cf}+/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join("");
}

export function tail(path, max) {
  const chars = [...plain(path, Infinity)];
  if (chars.length <= max) return chars.join("");
  const end = chars.slice(1 - max).join(""), at = end.indexOf("/");
  return `…${at >= 0 && at < end.length - 1 ? end.slice(at) : end}`;
}

const ownerOf = head => String(head ?? "").split("/")[0].toLowerCase();

export function question({ number, title, head, branch }) {
  const owner = plain(String(head ?? "").split("/")[0], 39) || "someone else", named = plain(title, 120);
  return {
    title: `Open ${owner}'s fork in a worktree?`,
    pull: `Pull request #${number}${named ? `: ${named}` : ""}`,
    from: `From ${plain(head, 140)}`,
    branch: `Branch ${plain(branch, 120)}`,
    warning: `This branch holds ${owner}'s code, not yours. Making the worktree runs your git hooks on it, and anything they copy in is open to that code. A tool or agent you start there can run that code as you.`,
  };
}

const shell = text => /^[\w./:@+=-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;

const SIGNED = /(\w[\w+.-]*:\/\/)([^\s/@'"]*)@/g;
const unsigned = text => String(text).replace(SIGNED, (_, scheme, user) => /^(git\+)?ssh(\+git)?:\/\/$/i.test(scheme) && user ? `${scheme}${user.split(":")[0]}@` : scheme);

const treesOf = text => text.split("\0\0").map(block => {
  const lines = block.split("\0"), field = name => lines.find(l => l.startsWith(`${name} `))?.slice(name.length + 1);
  return { path: field("worktree"), head: field("HEAD") ?? "", branch: field("branch")?.replace(/^refs\/heads\//, "") ?? null, bare: lines.includes("bare"), prunable: lines.some(l => l === "prunable" || l.startsWith("prunable ")) };
}).filter(w => w.path && !w.bare);

const reason = (r, fallback) => (r.stderr || r.stdout || "").trim() || fallback;

const HOLDER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const ADDRESS = /^(\w[\w+.-]*:\/\/[^/\s]+\/|[^-@\s/:][^@\s/:]*@[^:\s/]+:\/?)(\S*\/)?[^/\s]+\/[^/\s]+?(?:\.git)?\/?$/;

export function addressOf(url, repo) {
  const parts = ADDRESS.exec(url ?? "");
  return parts && HOLDER.test(repo ?? "") ? `${unsigned(parts[1])}${parts[2] ?? ""}${repo}.git` : null;
}

export const fetchRemotes = text => text.split("\n").filter(line => line.split(/\s+/)[2] === "(fetch)").map(line => ({ ...remoteNamed(line), url: line.split(/\s+/)[1] }))
  .filter(r => r.name && r.repo && !r.name.startsWith("-"));

export const openPull = (pull, options) => opening(pull, options).then(
  done => ({ ...done, notices: done.notices.map(unsigned) }),
  error => { throw new Error(unsigned(error?.message ?? error)); });

async function opening({ repo, branch: wanted, fork, head, clones }, { root, home, login = null, agreed = false }) {
  if (fork && !(typeof head === "string" && HOLDER.test(head))) throw new Error("Glass could not read which repo holds the pull request's branch.");
  if (typeof wanted !== "string" || !SAFE_BRANCH.test(wanted)) throw new Error(`The branch name ${JSON.stringify(String(wanted))} is not one Glass will check out.`);
  const [clone] = clones;
  if (!clone) throw new Error(`No clone of ${repo} on this computer.`);
  const holder = (fork ? head : repo).toLowerCase(), prefixed = fork ? `${head.split("/")[0]}/${wanted}` : null;
  const git = (args, timeout = QUICK, cwd = clone.path) => exec("git", args, { cwd, on: null, timeout });
  for (const name of [wanted, prefixed].filter(Boolean)) {
    const valid = await git(["check-ref-format", `refs/heads/${name}`]);
    if (valid.code !== 0) throw new Error(`Git does not accept the branch name ${name}.`);
  }
  const proof = async cwd => {
    const [config, listed] = await Promise.all([fork ? git(["config", "-z", "--get-regexp", LINKS], QUICK, cwd) : { code: 1, stdout: "" }, git(["remote", "-v"], QUICK, cwd)]);
    if (config.code !== 0 && config.code !== 1) throw new Error(reason(config, `git could not read which branches track what in ${cwd}.`));
    if (listed.code !== 0) throw new Error(reason(listed, `git remote failed in ${cwd}.`));
    const links = readLinks(config.code === 0 ? config.stdout : "", remoteRepos(listed.stdout)), held = remotesOf(listed.stdout);
    const names = new Set(listed.stdout.split("\n").map(line => line.split(/\s/)[0]).filter(Boolean));
    return { links, names, remotes: fetchRemotes(listed.stdout), is: local => pullBranch({ head: holder, branch: wanted }, local, links.get(local) ?? null, held) };
  };
  let here = null, trees = "";
  for (const c of clones) {
    const listed = await exec("git", ["worktree", "list", "--porcelain", "-z"], { cwd: c.path, on: null, timeout: QUICK }).catch(error => ({ code: -1, stderr: String(error?.message ?? error) }));
    if (listed.code !== 0) {
      if (c === clone) throw new Error(reason(listed, `git worktree list failed in ${clone.path}.`));
      continue;
    }
    const known = !fork ? { is: local => local === wanted } : await proof(c.path).catch(error => { if (c === clone) throw error; return null; });
    if (c === clone) [here, trees] = [known, listed.stdout];
    const there = known && readWorktrees(listed.stdout, null).find(w => known.is(w.branch));
    if (there) return { folder: there.path, made: false, notices: [] };
  }
  const tilde = path => path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  const physical = async path => {
    if (!path?.startsWith("/")) return null;
    const r = await exec("pwd", ["-P"], { cwd: path, on: null, timeout: QUICK });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const commonOf = async (cwd, more = []) => {
    const r = await git(["rev-parse", "--path-format=absolute", ...more, "--git-common-dir"], QUICK, cwd);
    if (r.code !== 0) return null;
    const lines = r.stdout.split("\n");
    return [...lines.slice(0, more.length), await physical(lines[more.length])];
  };
  const existing = async folder => {
    if ((await exec("test", ["-e", folder], { on: null, timeout: QUICK })).code !== 0) return null;
    const [[at, prefix, common], [mine]] = await Promise.all([commonOf(folder, ["--show-toplevel", "--show-prefix"]), commonOf(clone.path)].map(p => p.catch(() => null).then(r => r ?? [])));
    const tree = prefix === "" && common && common === mine && treesOf(trees).find(w => [folder, at].includes(w.path));
    if (!tree) throw new Error(`${tilde(folder)} already exists and is not a worktree of ${tilde(clone.path)}.`);
    const holds = tree.branch ? `holds the branch ${tree.branch}, which Glass does not know as the pull request's branch ${wanted}` : `has no branch checked out, only commit ${tree.head.slice(0, 12)}`;
    return { folder: tree.path, made: false, notices: [`${tilde(tree.path)} ${holds}. Glass opened it as it is and changed nothing.`] };
  };
  if (!fork) {
    const there = await existing(worktreePath(root, clone.name, wanted));
    if (there) return there;
    here = await proof(clone.path);
  }
  const pick = want => here.remotes.find(r => r.repo === want && r.name === "origin") ?? here.remotes.find(r => r.repo === want);
  const holding = pick(holder);
  const remote = holding?.name ?? (fork ? addressOf(pick(repo.toLowerCase())?.url, head) : null);
  if (!remote) throw new Error(`${clone.path} has no remote for ${fork ? head : repo}.`);
  const heads = await git(["for-each-ref", "--format=%(refname)", "refs/heads/"]);
  if (heads.code !== 0) throw new Error(reason(heads, `git could not list the branches in ${clone.path}.`));
  const fold = name => name.toLowerCase(), branches = heads.stdout.split("\n").filter(Boolean).map(ref => ref.replace(/^refs\/heads\//, ""));
  const blurs = name => branches.some(b => b !== name && fold(b) === fold(name));
  if (!fork && blurs(wanted)) throw new Error(`A branch whose name differs from ${wanted} only in letter case is in ${clone.path}, so Glass makes no worktree for ${wanted}.`);
  const localOf = name => git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`]);
  let branch = wanted, local = await localOf(wanted);
  if (fork && (local.code !== 0 || !here.is(wanted) || blurs(wanted))) {
    const other = await localOf(prefixed);
    if (other.code === 0 && here.is(prefixed) && !blurs(prefixed)) [branch, local] = [prefixed, other];
    else {
      const free = [[wanted, local], [prefixed, other]].filter(([name, r]) => r.code !== 0 && !blurs(name)).map(([name]) => name);
      const hides = name => [...here.names].map(fold).some(r => fold(name) === r || fold(name).startsWith(`${r}/`));
      if (!free.length) throw new Error(`Branches named ${wanted} and ${prefixed}, or names that differ from them only in letter case, are on this computer and are not the branch of ${head}, so Glass leaves them alone.`);
      branch = free.find(name => !hides(name));
      if (!branch) throw new Error(`A branch named ${free.join(" or ")} would hide a remote's branch of the same name in ${clone.path}, so Glass makes no branch for ${head}.`);
      local = branch === wanted ? local : other;
    }
  }
  const merge = `refs/heads/${wanted}`, tracking = `refs/remotes/${remote}/${wanted}`;
  const upstream = `${holding?.name ?? head}/${wanted}`;
  const folder = worktreePath(root, clone.name, branch);
  const pushWords = branch === wanted ? [] : [`${branch} does not have the pull request's branch name, so a plain git push does not reach the pull request. Push with: git push ${shell(remote)} ${shell(`HEAD:${merge}`)}`];
  const there = fork && await existing(folder);
  if (there) return there;
  if (fork && !agreed && ownerOf(head) !== String(login ?? "").toLowerCase()) return { asking: true, made: false, notices: [] };
  const pushedCommit = fork ? async () => {
    const fetched = await git(["fetch", "--porcelain", "--no-tags", remote, merge], FETCH);
    if (fetched.code !== 0) throw new Error(reason(fetched, `git fetch of ${wanted} from ${head} failed.`));
    const sha = /^\S [0-9a-f]+ ([0-9a-f]{40}|[0-9a-f]{64}) FETCH_HEAD$/m.exec(fetched.stdout)?.[1];
    const pushed = sha && await git(["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
    if (!pushed || pushed.code !== 0) throw new Error(`${head} has no commit for ${wanted}.`);
    return sha;
  } : async () => {
    const fetched = await git(["fetch", "--no-tags", remote, `+refs/heads/${wanted}:${tracking}`], FETCH);
    if (fetched.code !== 0) throw new Error(reason(fetched, `git fetch of ${wanted} failed.`));
    const pushed = await git(["rev-parse", "--verify", "--quiet", `${tracking}^{commit}`]);
    if (pushed.code !== 0) throw new Error(`${remote} has no branch ${wanted}.`);
    return pushed.stdout.trim();
  };
  const add = async args => {
    const added = await git(args, ADD);
    if (added.code === 0) return [];
    const listed = await git(["worktree", "list", "--porcelain", "-z"]).catch(() => ({ code: -1 }));
    const top = await git(["rev-parse", "--show-toplevel"], QUICK, folder).catch(() => ({ code: -1 }));
    const at = [folder, top.code === 0 ? top.stdout.trim() : folder];
    if (listed.code === 0 && readWorktrees(listed.stdout, null).some(w => at.includes(w.path) && w.branch === branch)) {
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
  const values = async key => {
    const r = await git(["config", "--get-all", setting(key)]);
    if (r.code !== 0 && r.code !== 1) throw new Error(reason(r, `git could not read what ${branch} tracks.`));
    return r.code === 0 ? r.stdout.replace(/\n$/, "").split("\n") : [];
  };
  const write = async (wrote = []) => {
    for (const [key, value] of [["remote", remote], ["merge", merge]]) {
      const set = await git(["config", "--replace-all", setting(key), value]);
      if (set.code !== 0) throw new Error(reason(set, `git could not write ${setting(key)}.`));
      wrote.push(key);
    }
  };
  const track = async () => {
    const was = { remote: await read("remote"), merge: await read("merge") };
    if (was.remote === remote && was.merge === merge) return [];
    await write();
    const before = [was.remote === "." ? "" : was.remote, was.merge.replace(/^refs\/(heads\/)?/, "")].filter(Boolean).join("/");
    return before ? [`${branch} tracked ${before} and now tracks ${upstream}.`] : [];
  };
  const tracked = () => track().catch(error => [`The worktree is open, but ${branch} does not track ${upstream}: ${error?.message ?? error}`]);
  if (local.code !== 0) {
    const start = await pushedCommit();
    if (fork) {
      const was = { remote: await values("remote"), merge: await values("merge") }, wrote = [];
      try {
        await write(wrote);
        const made = await git(["branch", "--no-track", branch, start]);
        if (made.code !== 0) throw new Error(reason(made, `git could not make the branch ${branch}.`));
      } catch (error) {
        for (const key of wrote) {
          await git(["config", "--unset-all", setting(key)]).catch(() => null);
          for (const value of was[key]) await git(["config", "--add", setting(key), value]).catch(() => null);
        }
        throw error;
      }
      return { folder, made: true, notices: [...await add(["worktree", "add", folder, branch]), ...pushWords] };
    }
    const notices = await add(["worktree", "add", "--no-track", "-b", branch, folder, tracking]);
    return { folder, made: true, notices: [...notices, ...await tracked()] };
  }
  const notices = [...await add(["worktree", "add", folder, branch]), ...pushWords];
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
      notices.push(`GitHub has newer commits on ${wanted} than ${branch === wanted ? "this computer" : `${branch} on this computer`}. The worktree holds the local commits, and nothing was merged.`);
    }
  };
  const theirs = await pushedCommit().catch(kept);
  if (theirs) {
    await catchUp(local.stdout.trim(), theirs).catch(kept);
    if (!fork || !here.links.has(branch)) notices.push(...await tracked());
  }
  return { folder, made: true, notices };
}

export async function usable(clone) {
  const git = args => exec("git", args, { cwd: clone.path, on: null, timeout: QUICK });
  const bare = await git(["rev-parse", "--is-bare-repository"]);
  if (bare.code !== 0) throw new Error(reason(bare, `git could not read ${clone.path}.`));
  if (bare.stdout.trim() !== "true") return clone.path;
  const listed = await git(["worktree", "list", "--porcelain", "-z"]);
  if (listed.code !== 0) throw new Error(reason(listed, `git worktree list failed in ${clone.path}.`));
  for (const tree of treesOf(listed.stdout).filter(w => !w.prunable)) {
    if ((await exec("test", ["-d", tree.path], { on: null, timeout: QUICK })).code === 0) return tree.path;
  }
  throw new Error(`${clone.name} is a bare repo with no worktree folder, so Herdr's worktree dialog has no checkout to start from.`);
}

export const spaceAt = (rows, folder) => rows.find(r => r.checkout?.id === placeKey(null, folder))?.space ?? null;

export class Clones {
  constructor(saved) {
    this.at = null;
    this.wait = EVERY;
    this.pending = false;
    this.scanned = false;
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
    if (found) [this.found, this.scanned] = [found, true];
    this.wait = found ? EVERY : RETRY;
    this.at = Date.now();
    this.pending = false;
  }

  shown() {
    return this.found;
  }
}
