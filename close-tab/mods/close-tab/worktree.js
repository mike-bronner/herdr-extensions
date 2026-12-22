import { exec } from "herdr";

const CHECK = 8_000;
const SHOWN = 100;

const slash = (path) => (path ?? "").replace(/\\/g, "/").replace(/(.)\/+$/, "$1");

export function inside(path, dir) {
  const [p, d] = [slash(path), slash(dir)];
  return Boolean(p && d) && (p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`));
}

export async function git(cwd, args, on, timeout = CHECK) {
  const r = await exec("git", args, { cwd, on: on ?? null, timeout });
  return { ok: r.code === 0, out: (r.stdout ?? "").replace(/\n+$/, ""), err: (r.stderr || r.stdout || "").trim() };
}

const lines = (text) => text.split("\n").filter(Boolean);

export function place(space, paneList) {
  const tabs = new Set((space?.tabs ?? []).map((tab) => tab.id));
  return paneList.find((p) => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd || space?.folder || null;
}

export function records(text) {
  return text.split(/\n\n+/).filter(Boolean).map((block) => {
    const fields = block.split("\n");
    const field = (name) => fields.find((f) => f === name || f.startsWith(`${name} `));
    const lock = field("locked");
    return {
      path: fields[0].replace(/^worktree /, ""),
      bare: fields.includes("bare"),
      branch: field("branch")?.slice(7).replace(/^refs\/heads\//, "") ?? null,
      lock: lock === undefined ? null : lock.slice(7),
    };
  });
}

export async function checkout(folder, on, timeout = CHECK) {
  const top = await git(folder, ["rev-parse", "--show-toplevel"], on, timeout);
  if (!top.ok) return null;
  const list = await git(top.out, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], on, timeout);
  if (!list.ok) throw new Error(list.err || "git worktree list failed.");
  const all = records(list.out);
  const at = all.findIndex((r) => r.path === top.out);
  const own = all[at];
  return { top: top.out, main: all[0]?.path ?? null, linked: at > 0 && !own.bare, lock: own?.lock ?? null, branch: own?.branch ?? null };
}

async function modules(gitDir, config, on, out = [], parent = "") {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok) return out;
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    if (!(await git(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"], on)).ok) continue;
    const pinned = await git(gitDir, ["--git-dir", gitDir, "rev-parse", `HEAD:${record.slice(at + 1)}`], on);
    out.push({ name: parent + name, dir, pinned: pinned.ok ? pinned.out : "" });
    if ((await git(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"], on)).ok) await modules(dir, ["--blob", "HEAD:.gitmodules"], on, out, `${parent + name}/`);
  }
  return out;
}

export async function risks(top, on) {
  const status = await git(top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "status", "--porcelain"], on);
  if (!status.ok) throw new Error(status.err || "git status failed.");
  const head = await git(top, ["rev-parse", "--verify", "-q", "HEAD"], on);
  let loose = [];
  if (head.ok) {
    const r = await git(top, ["rev-list", "-n", String(SHOWN), "HEAD", "--not", "--branches", "--tags", "--remotes"], on);
    if (!r.ok) throw new Error(r.err || "git rev-list failed.");
    loose = lines(r.out);
  }
  const gitDir = await git(top, ["rev-parse", "--absolute-git-dir"], on);
  if (!gitDir.ok) throw new Error(gitDir.err || "git rev-parse failed.");
  const mods = await modules(gitDir.out, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const m of mods) {
    const r = await git(gitDir.out, ["--git-dir", m.dir, "rev-list", "-n", String(SHOWN), "--all", "--not", "--remotes", ...(m.pinned ? [m.pinned] : [])], on);
    if (!r.ok) throw new Error(r.err || `Couldn't check submodule ${m.name}.`);
    if (r.out) unpushed.push({ name: m.name, commits: lines(r.out) });
  }
  return { files: lines(status.out), loose, unpushed, submodules: mods.length };
}

export function marks(found) {
  if (!found) return new Set();
  return new Set([
    ...found.files.map((f) => `file ${f}`),
    ...found.loose.map((c) => `commit ${c}`),
    ...found.unpushed.flatMap((u) => u.commits.map((c) => `submodule ${u.name} ${c}`)),
  ]);
}

export const unseen = (found, drawn) => [...marks(found)].some((mark) => !drawn.has(mark));

export const lost = (found) => Boolean(found && (found.files.length || found.loose.length || found.unpushed.length));

const machineOf = (address) => (address.includes("/") ? address.slice(0, address.lastIndexOf("/")) : null);
const local = (id) => id?.slice(id.lastIndexOf("/") + 1);

export function own(space, paneList, terminalList) {
  const tabs = new Set(space.tabs.map((tab) => tab.id));
  const mine = new Set(paneList.filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
  const machine = space.machine ?? null;
  for (const t of terminalList) {
    if (machineOf(t.address) === machine && t.labels?.["herdr.space"] === local(space.id)) mine.add(t.address);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const t of terminalList) {
      if (t.parent && mine.has(t.parent) && !mine.has(t.address)) { mine.add(t.address); grew = true; }
    }
  }
  return mine;
}

export function users(top, space, spaceList, paneList, terminalList) {
  const machine = space.machine ?? null;
  const mine = own(space, paneList, terminalList);
  const spaceOf = new Map(spaceList.flatMap((s) => s.tabs.map((tab) => [tab.id, s])));
  const names = new Set();
  const told = new Set();
  for (const p of paneList) {
    const s = spaceOf.get(p.tab);
    if (!s || s.id === space.id || (s.machine ?? null) !== machine || !inside(p.cwd, top)) continue;
    names.add(`space ${s.name}`);
    if (p.terminal) told.add(p.terminal);
  }
  for (const t of terminalList) {
    if (t.state === "live" && !mine.has(t.address) && !told.has(t.address) && machineOf(t.address) === machine && inside(t.cwd, top)) names.add(`terminal ${t.address}`);
  }
  return [...names];
}

export function running(top, machine, terminalList) {
  return terminalList.filter((t) => t.state === "live" && machineOf(t.address) === (machine ?? null) && inside(t.cwd, top)).map((t) => t.address);
}
