import { exec } from "herdr";

const AT_ONCE = 6;
export const RETRY = 60000;
export const WAIT = 5000;

const base = path => path.replace(/\/+$/, "").split("/").pop();

export function repoName(common) {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
}

export const placeKey = (machine, cwd) => JSON.stringify([machine ?? null, cwd]);

export const remotesOf = text => [...new Set(text.split("\n").map(line => /^\S+\s+(?:\w[\w+.-]*:\/\/[^/\s]+\/|[^@\s/]+@[^:\s/]+:\/?)(?:\S*\/)?([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s/.exec(`${line} `)?.[1]?.toLowerCase()).filter(Boolean))];

export const LINKS = "^(remote\\..*\\.url|branch\\.pr-[0-9]+\\.(remote|merge))$";

export function readLinks(text) {
  const values = new Map();
  for (const entry of text.split("\0")) {
    const at = entry.indexOf("\n");
    if (at > 0) values.set(entry.slice(0, at), [...values.get(entry.slice(0, at)) ?? [], entry.slice(at + 1)]);
  }
  const one = key => values.get(key)?.length === 1 ? values.get(key)[0] : null;
  const links = new Map();
  for (const key of values.keys()) {
    const number = /^branch\.pr-([1-9]\d*)\.merge$/.exec(key)?.[1];
    if (!number || one(key) !== `refs/pull/${number}/head`) continue;
    const branch = `pr-${number}`, remote = one(`branch.${branch}.remote`), url = remote && values.get(`remote.${remote}.url`)?.[0];
    const repo = url && remotesOf(`${remote} ${url} `)[0];
    if (repo) links.set(branch, repo);
  }
  return links;
}

export function places(spaces, panes) {
  const first = new Map(), out = new Map();
  const spaceOf = new Map(spaces.flatMap(s => s.tabs.map(tab => [tab.id, s])));
  for (const p of panes) {
    const s = spaceOf.get(p.tab);
    if (s && p.cwd && !first.has(s.id)) first.set(s.id, p.cwd);
  }
  for (const p of panes) {
    const s = spaceOf.get(p.tab);
    const cwd = s && (p.cwd || first.get(s.id) || s.folder);
    if (cwd) out.set(p.pane, { machine: s.machine ?? null, cwd, key: placeKey(s.machine, cwd) });
  }
  return out;
}

function due(wanted, known, pending, ready) {
  const busy = new Map();
  for (const machine of pending.values()) busy.set(machine, (busy.get(machine) ?? 0) + 1);
  for (const key of known.keys()) if (!wanted.has(key)) known.delete(key);
  return [...wanted.values()].filter(w => {
    const n = busy.get(w.machine) ?? 0;
    if (pending.has(w.key) || n >= AT_ONCE || !ready(known.get(w.key))) return false;
    busy.set(w.machine, n + 1);
    pending.set(w.key, w.machine);
    return true;
  });
}

export function readWorktrees(text, machine, links = new Map()) {
  return text.split("\0\0").map((block, i) => {
    const lines = block.split("\0"), path = lines.find(l => l.startsWith("worktree "))?.slice(9);
    const branch = lines.find(l => l.startsWith("branch refs/heads/"))?.slice(18);
    if (!path || !branch || lines.some(l => l === "bare" || l.startsWith("prunable"))) return null;
    return { id: placeKey(machine, path), machine, path, branch, main: i === 0, ...(links.has(branch) && { link: links.get(branch) }) };
  }).filter(Boolean);
}

export class Checkouts {
  constructor() {
    this.known = new Map();
    this.pending = new Map();
  }

  at(key) {
    return this.known.get(key)?.checkout ?? null;
  }

  take(where, now) {
    const wanted = new Map([...where.values()].map(w => [w.key, w]));
    return due(wanted, this.known, this.pending, seen => !seen || (!seen.sure && now - seen.at >= RETRY));
  }

  async look({ machine, cwd, key }) {
    const git = args => exec("git", args, { cwd, on: machine, timeout: WAIT });
    const done = { checkout: null, sure: false, at: Date.now() };
    try {
      const all = await Promise.allSettled([
        git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
        git(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]),
        git(["symbolic-ref", "-q", "HEAD"]),
        git(["remote", "-v"]),
        git(["config", "-z", "--get-regexp", LINKS]),
      ]);
      const failed = all.slice(0, 3).find(r => r.status === "rejected");
      if (failed) throw failed.reason;
      const [top, dirs, head, remote, config] = all.map(r => r.value);
      if (top.code !== 0 || dirs.code !== 0) {
        done.sure = /not a git repository/i.test(top.code !== 0 ? top.stderr : dirs.stderr);
      } else if (head.code === 0 || (head.code === 1 && !head.stderr.trim())) {
        const root = top.stdout.replace(/\n$/, ""), [dir, common] = dirs.stdout.split("\n");
        const branch = head.code === 0 ? head.stdout.trim().replace(/^refs\/heads\//, "") || null : null;
        if (root && dir && common) {
          const read = config?.code === 0 || config?.code === 1;
          done.checkout = { repo: placeKey(machine, common), name: repoName(common), id: placeKey(machine, root), main: dir === common, branch, remotes: remote?.code === 0 ? remotesOf(remote.stdout) : [], links: read ? readLinks(config.stdout) : new Map() };
          done.sure = remote?.code === 0 && read;
        }
      }
    } catch {}
    this.known.set(key, done);
    this.pending.delete(key);
  }
}

export class Worktrees {
  constructor() {
    this.known = new Map();
    this.pending = new Map();
  }

  of(repo) {
    return this.known.get(repo)?.trees ?? [];
  }

  take(repos, now) {
    return due(repos, this.known, this.pending, seen => !seen || now - seen.at >= RETRY);
  }

  async look({ machine, cwd, key }) {
    let trees = this.of(key);
    try {
      const git = args => exec("git", args, { cwd, on: machine, timeout: WAIT });
      const [r, config] = await Promise.all([git(["worktree", "list", "--porcelain", "-z"]), git(["config", "-z", "--get-regexp", LINKS])]);
      if (r.code === 0 && (config.code === 0 || config.code === 1)) trees = readWorktrees(r.stdout, machine, readLinks(config.stdout));
    } catch {}
    this.known.set(key, { trees, at: Date.now() });
    this.pending.delete(key);
  }
}
