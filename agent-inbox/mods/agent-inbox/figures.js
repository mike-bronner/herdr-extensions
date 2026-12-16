import { exec, watchFolder, window } from "herdr";
import { base, both, place, repoName } from "./spaces.js";

export const FALLBACK = 30000;
const AT_ONCE = 4;

const listOf = value => Array.isArray(value) ? value.filter(item => item !== null && typeof item === "object") : [];
const folder = value => typeof value === "string" && value !== "" ? value : null;

export function locate(agent, { terminals, panes, spaces }) {
  const terminal = listOf(terminals).find(t => t.address === agent.address);
  const own = folder(terminal?.foreground?.cwd) ?? folder(terminal?.cwd)
    ?? folder(listOf(panes).find(p => p.pane === agent.pane)?.cwd);
  if (own) return { machine: agent.address.includes("/") ? agent.address.split("/")[0] : null, cwd: own };
  const space = listOf(spaces).find(s => s.id === agent.space);
  const cwd = space ? folder(place(space, listOf(panes))) : null;
  return cwd ? { machine: space.machine ?? null, cwd } : null;
}

export function figuresFrom(common, status) {
  const lines = status.split("\n").filter(Boolean);
  const header = key => lines.find(line => line.startsWith(`# branch.${key} `))?.slice(`# branch.${key} `.length);
  const head = header("head");
  if (!head) throw new Error("git status gave no branch");
  const ab = /^\+(\d+) -(\d+)$/.exec(header("ab") ?? "");
  const detached = head === "(detached)";
  return {
    project: repoName(common),
    git: true,
    branch: detached ? null : head,
    detached,
    changes: lines.filter(line => !line.startsWith("#")).length,
    upstream: Boolean(ab),
    unpushed: ab ? Number(ab[1]) : null,
  };
}

export async function readFigures(on, cwd) {
  const [common, status] = await both(
    exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
    exec("git", ["--no-optional-locks", "status", "--porcelain=v2", "--branch"], { cwd, on }),
  );
  if (common.code !== 0 && /not a git repository/i.test(common.stderr)) {
    return { figures: { project: base(cwd), git: false, branch: null, detached: false, changes: null, upstream: null, unpushed: null }, repo: null };
  }
  if (common.code !== 0 || status.code !== 0) throw new Error(common.stderr || status.stderr || "git failed");
  const repo = common.stdout.trim();
  const figures = figuresFrom(repo, status.stdout);
  if (figures.upstream || !figures.branch) return { figures, repo };
  const ahead = await exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{push}"], { cwd, on });
  const counts = ahead.code === 0 ? /^(\d+)\s+\d+$/.exec(ahead.stdout.trim()) : null;
  return { figures: counts ? { ...figures, upstream: true, unpushed: Number(counts[1]) } : figures, repo };
}

export class AgentFigures {
  constructor() {
    this.figures = {};
    this.checked = {};
    this.repos = {};
    this.keys = {};
    this.statuses = {};
    this.used = new Set();
    this.pending = new Set();
    this.watching = new Map();
  }

  of(agent) {
    return this.figures[this.keys[agent.address]] ?? null;
  }

  due(list, live, now) {
    const keys = {};
    const statuses = {};
    const due = new Set();
    for (const agent of list) {
      const where = locate(agent, live);
      if (!where) continue;
      const key = JSON.stringify([where.machine, where.cwd]);
      keys[agent.address] = key;
      statuses[agent.address] = agent.status;
      if (!(key in this.checked)) due.add(key);
      else if (this.statuses[agent.address] === "working" && agent.status !== "working") due.add(key);
      else if (now - this.checked[key] > FALLBACK) due.add(key);
    }
    const used = new Set(Object.values(keys));
    for (const key of new Set([...Object.keys(this.checked), ...Object.keys(this.figures)])) {
      if (used.has(key)) continue;
      delete this.checked[key];
      delete this.figures[key];
      delete this.repos[key];
    }
    const repos = new Set(Object.values(this.repos));
    for (const [repo, pending] of this.watching) if (!repos.has(repo)) {
      this.watching.delete(repo);
      pending.cancel();
    }
    this.used = used;
    this.keys = keys;
    this.statuses = statuses;
    return due;
  }

  tick(list, live, cx) {
    const due = this.due(list, live, Date.now());
    if (due.size) this.refresh(due, cx);
  }

  refresh(keys, cx) {
    for (const key of keys) this.pending.add(key);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      let changed = false;
      try {
        while (this.pending.size) {
          const batch = [...this.pending];
          this.pending.clear();
          let next = 0;
          await Promise.all(Array.from({ length: Math.min(AT_ONCE, batch.length) }, async () => {
            while (next < batch.length) if (await this.check(batch[next++], cx)) changed = true;
          }));
        }
      } finally {
        this.refreshing = false;
      }
      if (changed) cx.notify();
    });
  }

  async check(key, cx) {
    if (!this.used.has(key)) return false;
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    let read;
    try { read = await readFigures(on, cwd); } catch { return false; }
    if (!(key in this.checked)) return false;
    const changed = JSON.stringify(this.figures[key]) !== JSON.stringify(read.figures);
    this.figures[key] = read.figures;
    if (!on && read.repo) {
      this.repos[key] = read.repo;
      this.watch(read.repo, cx);
    } else delete this.repos[key];
    return changed;
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async cx => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const keys = Object.keys(this.repos).filter(key => this.repos[key] === repo);
          if (!keys.length) break;
          if (window()?.visible) this.refresh(keys, cx);
          else for (const key of keys) this.checked[key] = 0;
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }
}
