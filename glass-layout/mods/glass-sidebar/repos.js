import { exec } from "herdr";

const AT_ONCE = 6;
export const RETRY = 60000;

const base = path => path.replace(/\/+$/, "").split("/").pop();

export function repoName(common) {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
}

export const placeKey = (machine, cwd) => JSON.stringify([machine ?? null, cwd]);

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

export class Checkouts {
  constructor() {
    this.known = new Map();
  }

  at(key) {
    return this.known.get(key)?.checkout ?? null;
  }

  due(where, now) {
    const keys = new Set([...where.values()].map(w => w.key));
    for (const key of this.known.keys()) if (!keys.has(key)) this.known.delete(key);
    return [...new Map([...where.values()].map(w => [w.key, w])).values()].filter(w => {
      const seen = this.known.get(w.key);
      return !seen || (!seen.sure && now - seen.at >= RETRY);
    });
  }

  async look({ machine, cwd, key }) {
    const git = args => exec("git", ["rev-parse", "--path-format=absolute", ...args], { cwd, on: machine });
    const done = { checkout: null, sure: false, at: Date.now() };
    try {
      const both = await Promise.allSettled([git(["--show-toplevel"]), git(["--git-common-dir"])]);
      const failed = both.find(r => r.status === "rejected");
      if (failed) throw failed.reason;
      const [top, common] = both.map(r => r.value);
      if (top.code !== 0 || common.code !== 0) {
        done.sure = /not a git repository/i.test(top.code !== 0 ? top.stderr : common.stderr);
      } else {
        const root = top.stdout.replace(/\n$/, ""), dir = common.stdout.replace(/\n$/, "");
        if (root && dir) {
          done.checkout = { repo: placeKey(machine, dir), name: repoName(dir), id: placeKey(machine, root), folder: base(root), main: dir === `${root}/.git` };
          done.sure = true;
        }
      }
    } catch {}
    this.known.set(key, done);
  }

  async lookAll(wanted) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, wanted.length) }, async () => {
      while (next < wanted.length) await this.look(wanted[next++]);
    }));
  }
}
