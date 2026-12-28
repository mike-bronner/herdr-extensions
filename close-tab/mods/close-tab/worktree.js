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
  return { ok: r.code === 0, code: r.code, out: (r.stdout ?? "").replace(/\n+$/, ""), err: (r.stderr || r.stdout || "").trim() };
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
  return {
    top: top.out,
    main: all[0]?.path ?? null,
    linked: at > 0 && !own.bare,
    lock: own?.lock ?? null,
    branch: own?.branch ?? null,
    nested: all.filter((r) => r.path !== top.out && inside(r.path, top.out)).map((r) => r.path),
  };
}

const STATUS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"];

export async function status(top, on) {
  const files = [];
  const ignored = [];
  const walk = async (dir, prefix) => {
    const r = await git(dir, STATUS, on);
    if (!r.ok) throw new Error(r.err || "git status failed.");
    for (const line of lines(r.out)) (line.startsWith("!! ") ? ignored : files).push(prefix + line.slice(3));
    const staged = await git(dir, ["ls-files", "--stage", "-z"], on);
    if (!staged.ok) throw new Error(staged.err || "git ls-files failed.");
    for (const entry of staged.out.split("\0").filter((e) => e.startsWith("160000 "))) {
      const path = entry.slice(entry.indexOf("\t") + 1);
      const sub = `${dir}/${path}`;
      const at = await git(dir, ["-C", sub, "rev-parse", "--show-toplevel"], on);
      if (at.ok && slash(at.out) === slash(sub)) await walk(sub, `${prefix}${path}/`);
    }
  };
  await walk(top, "");
  return { files, ignored };
}

async function scan(root, on) {
  const r = await exec("sh", ["-c", '[ -d "$1" ] || exit 0; cd "$1" && find . -type d -name objects -prune -print', "sh", root], { on: on ?? null, timeout: CHECK });
  if (r.code !== 0) throw new Error((r.stderr || "").trim() || `Couldn't list ${root}.`);
  return lines(r.stdout).map((l) => l.replace(/^\.\//, "").replace(/\/?objects$/, "")).filter(Boolean).map((rel) => `${root}/${rel}`);
}

async function pins(gitDir, config, on, out = new Map()) {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok && keys.code !== 1) throw new Error(keys.err || "git config failed.");
  if (!keys.ok) return out;
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    const tree = await git(gitDir, ["--git-dir", gitDir, "ls-tree", "HEAD", "--", record.slice(at + 1)], on);
    if (!tree.ok) throw new Error(tree.err || "git ls-tree failed.");
    out.set(dir, tree.out.split(/\s+/)[2] ?? "");
    const nested = await git(gitDir, ["--git-dir", dir, "--work-tree", dir, "ls-tree", "HEAD", "--", ".gitmodules"], on);
    if (nested.ok && nested.out) await pins(dir, ["--blob", "HEAD:.gitmodules"], on, out);
  }
  return out;
}

export async function risks(top, on) {
  const { files, ignored } = await status(top, on);
  const head = await git(top, ["rev-parse", "--verify", "-q", "HEAD"], on);
  if (!head.ok && head.code !== 1) throw new Error(head.err || "git rev-parse failed.");
  let loose = [];
  if (head.ok) {
    const r = await git(top, ["rev-list", "-n", String(SHOWN), "HEAD", "--not", "--branches", "--tags", "--remotes"], on);
    if (!r.ok) throw new Error(r.err || "git rev-list failed.");
    loose = lines(r.out);
  }
  const dirs = await git(top, ["rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir"], on);
  if (!dirs.ok) throw new Error(dirs.err || "git rev-parse failed.");
  const [gitDir, common] = lines(dirs.out);
  const own = `${gitDir}/modules`;
  const found = await scan(own, on);
  const kept = new Set(gitDir === common ? [] : await scan(`${common}/modules`, on));
  const pinned = await pins(gitDir, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const dir of found) {
    const pin = pinned.get(dir) ?? "";
    const copy = `${common}/modules${dir.slice(own.length)}`;
    let held = gitDir === common && Boolean(pin);
    if (pin && kept.has(copy)) {
      const r = await git(top, ["--git-dir", copy, "--work-tree", copy, "rev-parse", "--verify", "-q", `${pin}^{commit}`], on);
      if (!r.ok && r.code !== 1) throw new Error(r.err || "git rev-parse failed.");
      held = r.ok;
    }
    const name = dir.slice(own.length + 1).replace(/\/modules\//g, "/");
    const r = await git(top, ["--git-dir", dir, "--work-tree", dir, "rev-list", "-n", String(SHOWN), "--all", "--not", "--remotes", ...(held ? [pin] : [])], on);
    if (!r.ok) throw new Error(r.err || `Couldn't check submodule ${name}.`);
    if (r.out) unpushed.push({ name, commits: lines(r.out) });
  }
  return { files, ignored, loose, unpushed, submodules: found.length };
}

export function groups(ignored) {
  const by = new Map();
  for (const path of ignored) {
    const cut = path.indexOf("/");
    const key = cut >= 0 && cut < path.length - 1 ? path.slice(0, cut + 1) : path;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(path);
  }
  return [...by].map(([key, paths]) => (paths.length > 1 ? { key, count: paths.length } : { key: paths[0], count: 1 }));
}

export function marks(found) {
  if (!found) return new Set();
  return new Set([
    ...found.files.map((f) => `file ${f}`),
    ...groups(found.ignored).map((g) => `ignored ${g.key}`),
    ...found.loose.map((c) => `commit ${c}`),
    ...found.unpushed.flatMap((u) => u.commits.map((c) => `submodule ${u.name} ${c}`)),
  ]);
}

export const unseen = (found, drawn) => [...marks(found)].some((mark) => !drawn.has(mark));

const machineOf = (address) => (address.includes("/") ? address.slice(0, address.lastIndexOf("/")) : null);
const local = (id) => id?.slice(id.lastIndexOf("/") + 1);

export const HOSTED = "agent-chat.hosted";
const SESSION = "agent-chat.session";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHELL = /^-?(?:(?:ba|z|da|k|tc|c|fi)?sh|nu)$/;

function sessionOf(hosted, pane) {
  const entry = hosted !== null && typeof hosted === "object" && !Array.isArray(hosted) && Object.hasOwn(hosted, pane) ? hosted[pane] : null;
  return typeof entry?.session === "string" && UUID.test(entry.session) ? entry.session : null;
}

const chatsOf = (paneList, hosted, keep) => paneList.filter((p) => p.mod === "agent-chat" && keep(p)).map((p) => ({ pane: p, session: sessionOf(hosted, p.pane) })).filter((c) => c.session);

const hostOf = (terminalList, session, machine) => terminalList.find((t) => t.state === "live" && t.labels?.[SESSION] === session && machineOf(t.address) === machine) ?? null;

export function hosts(space, paneList, terminalList, hosted) {
  const tabs = new Set(space.tabs.map((tab) => tab.id));
  const machine = space.machine ?? null;
  const elsewhere = new Set(chatsOf(paneList, hosted, (p) => !tabs.has(p.tab)).map((c) => c.session));
  const found = new Map();
  for (const { session } of chatsOf(paneList, hosted, (p) => tabs.has(p.tab))) {
    const host = elsewhere.has(session) ? null : hostOf(terminalList, session, machine);
    if (host) found.set(host.address, host);
  }
  return [...found.values()];
}

export function own(space, paneList, terminalList, hosted) {
  const tabs = new Set(space.tabs.map((tab) => tab.id));
  const mine = new Set(paneList.filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
  const machine = space.machine ?? null;
  for (const t of terminalList) {
    if (machineOf(t.address) === machine && t.labels?.["herdr.space"] === local(space.id)) mine.add(t.address);
  }
  for (const host of hosts(space, paneList, terminalList, hosted)) mine.add(host.address);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of terminalList) {
      if (t.parent && mine.has(t.parent) && !mine.has(t.address)) { mine.add(t.address); grew = true; }
    }
  }
  return mine;
}

const base = (name) => (typeof name === "string" ? name.slice(name.lastIndexOf("/") + 1) : "");
const shell = (t) => Number.isInteger(t.pid) && t.foreground?.pid === t.pid && SHELL.test(base(t.foreground.name)) && !(t.foreground.argv ?? []).includes("-c");

export async function idle(top, machine, paneList, terminalList) {
  const shown = new Set(paneList.map((p) => p.terminal).filter(Boolean));
  const found = new Set();
  for (const t of terminalList) {
    if (t.state !== "live" || machineOf(t.address) !== (machine ?? null) || shown.has(t.address) || t.parent || t.labels?.["herdr.space"] || t.labels?.[SESSION]) continue;
    if (!inside(t.cwd, top) || !inside(t.foreground?.cwd, top) || !shell(t)) continue;
    const r = await exec("pgrep", ["-P", String(t.pid)], { on: machine ?? null, timeout: CHECK }).catch(() => null);
    if (r?.code === 1 && !(r.stdout ?? "").trim()) found.add(t.address);
  }
  return found;
}

export function describe(t, spaceList = []) {
  const label = t.labels ?? {};
  const where = label.where ? ` from ${label.where}` : "";
  const at = ` (${t.address})`;
  if (label[SESSION]) return `a chat with no open pane${t.report?.title ? `, ${t.report.title},` : ""}${at}`;
  const machine = machineOf(t.address);
  const s = label["herdr.space"] && spaceList.find((x) => (x.machine ?? null) === machine && local(x.id) === label["herdr.space"]);
  if (s) return `a terminal of space ${s.name}${at}`;
  const name = t.program?.name || base(t.foreground?.name) || "";
  if (shell(t)) return `a hidden ${name} shell with a program running in it${where}${at}`;
  return `${name ? `a hidden terminal running ${name}` : "a hidden terminal"}${where}${at}`;
}

export function users(top, space, { spaces: spaceList, panes: paneList, terminals: terminalList, hosted = null, idle: quiet = new Set() }) {
  const machine = space.machine ?? null;
  const mine = own(space, paneList, terminalList, hosted);
  const spaceOf = new Map(spaceList.flatMap((s) => s.tabs.map((tab) => [tab.id, s])));
  const others = spaceList.filter((s) => s.id !== space.id && (s.machine ?? null) === machine);
  const names = new Set(others.filter((s) => inside(s.folder, top)).map((s) => `space ${s.name}`));
  const told = new Set();
  for (const p of paneList) {
    const s = spaceOf.get(p.tab);
    if (!s || !others.includes(s) || !inside(p.cwd, top)) continue;
    names.add(`space ${s.name}`);
    if (p.terminal) told.add(p.terminal);
  }
  for (const { pane, session } of chatsOf(paneList, hosted, (p) => others.includes(spaceOf.get(p.tab)))) {
    const host = hostOf(terminalList, session, machine);
    if (!host || !inside(host.cwd, top)) continue;
    names.add(`the chat in space ${spaceOf.get(pane.tab).name}`);
    told.add(host.address);
  }
  for (const t of terminalList) {
    if (t.state === "live" && !mine.has(t.address) && !told.has(t.address) && !quiet.has(t.address) && machineOf(t.address) === machine && inside(t.cwd, top)) names.add(describe(t, spaceList));
  }
  return [...names];
}

export function running(top, machine, terminalList, quiet = new Set()) {
  return terminalList.filter((t) => t.state === "live" && !quiet.has(t.address) && machineOf(t.address) === (machine ?? null) && inside(t.cwd, top));
}
