import { exec } from "herdr";

export const AT_ONCE = 6;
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

export const LINKS = "^branch\\..+\\.(remote|merge)$";

export const remoteRepos = text => new Map(text.split("\n").map(line => [line.split(/\s/)[0], remotesOf(line)[0]]).filter(([name, repo]) => name && repo).reverse());

export function readLinks(text, remotes) {
  const values = new Map();
  for (const entry of text.split("\0")) {
    const at = entry.indexOf("\n"), key = /^branch\.(.+)\.(remote|merge)$/.exec(at > 0 ? entry.slice(0, at) : "");
    if (!key) continue;
    const seen = values.get(key[1]) ?? { remote: [], merge: [] };
    seen[key[2]].push(entry.slice(at + 1));
    values.set(key[1], seen);
  }
  const links = new Map();
  for (const [branch, { remote: [remote, ...more], merge: [merge, ...others] }] of values) {
    const one = !more.length && !others.length;
    const repo = one && remote ? remotes.get(remote) ?? (/[:/]/.test(remote) ? remotesOf(`url ${remote} `)[0] ?? null : null) : null;
    links.set(branch, { repo, branch: one ? /^refs\/heads\/(.+)$/.exec(merge ?? "")?.[1] ?? null : null });
  }
  return links;
}

export function pullBranch(pr, local, link, remotes) {
  const head = typeof pr?.head === "string" ? pr.head.toLowerCase() : null;
  if (!head || !pr.branch || !local || link === undefined) return false;
  return link ? link.repo === head && link.branch === pr.branch : local === pr.branch && remotes.includes(head);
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
    if (cwd) out.set(p.pane, { machine: s.machine ?? null, cwd, key: placeKey(s.machine, cwd), branch: p.branch ?? null });
  }
  return out;
}

function due(wanted, known, pending, ready) {
  const busy = new Map();
  for (const machine of pending.values()) busy.set(machine, (busy.get(machine) ?? 0) + 1);
  for (const key of known.keys()) if (!wanted.has(key)) known.delete(key);
  return [...wanted.values()].filter(w => {
    const n = busy.get(w.machine) ?? 0;
    if (pending.has(w.key) || n >= AT_ONCE || !ready(known.get(w.key), w)) return false;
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

const plainCheckout = c => c && { ...c, links: c.links && [...c.links] };

export class Checkouts {
  constructor() {
    this.known = new Map();
    this.pending = new Map();
    this.version = 0;
  }

  at(key) {
    return this.known.get(key)?.checkout ?? null;
  }

  take(where, now) {
    const wanted = new Map();
    for (const w of where.values()) if (!wanted.get(w.key)?.branch) wanted.set(w.key, w);
    return due(wanted, this.known, this.pending, (seen, w) => !seen || (!seen.sure && now - seen.at >= RETRY) || Boolean(w.branch && w.branch !== seen.branch));
  }

  async look({ machine, cwd, key, branch: live }) {
    const git = args => exec("git", args, { cwd, on: machine, timeout: WAIT });
    const done = { checkout: null, sure: false, at: Date.now(), branch: live ?? null }, before = this.known.get(key);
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
          const read = remote?.code === 0 && (config?.code === 0 || config?.code === 1);
          done.checkout = { repo: placeKey(machine, common), name: repoName(common), id: placeKey(machine, root), main: dir === common, branch, remotes: remote?.code === 0 ? remotesOf(remote.stdout) : [], links: read ? readLinks(config.stdout, remoteRepos(remote.stdout)) : null };
          done.sure = read;
        }
      }
    } catch {}
    const was = before?.checkout ?? null, next = !done.sure && !done.checkout && was ? was : done.checkout;
    const same = JSON.stringify(plainCheckout(was)) === JSON.stringify(plainCheckout(next));
    this.known.set(key, { ...done, checkout: same ? was : next });
    this.pending.delete(key);
    if (!same) this.version++;
    return !same;
  }
}

export class Worktrees {
  constructor() {
    this.known = new Map();
    this.pending = new Map();
    this.version = 0;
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
      const [r, config, remote] = await Promise.all([git(["worktree", "list", "--porcelain", "-z"]), git(["config", "-z", "--get-regexp", LINKS]), git(["remote", "-v"])]);
      if (r.code === 0 && remote.code === 0 && (config.code === 0 || config.code === 1)) trees = readWorktrees(r.stdout, machine, readLinks(config.stdout, remoteRepos(remote.stdout)));
    } catch {}
    const same = JSON.stringify(trees) === JSON.stringify(this.of(key));
    this.known.set(key, { trees: same ? this.of(key) : trees, at: Date.now() });
    this.pending.delete(key);
    if (!same) this.version++;
    return !same;
  }
}
