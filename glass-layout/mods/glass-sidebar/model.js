import { run, setShared, settings, shared, window } from "herdr";
import { headKey, ignoredIn, mergeChecks, repoOf, sortedChecks, unsettled } from "./pulls.js";
import { pullBranch } from "./repos.js";

export const INBOX = ["blocked", "working", "done"];
export const SECTIONS = ["blocked", "done", "working", "idle", "waiting", "review", "handoff"];
export const OPEN = "glass-sidebar.open";
export const FILTER = "glass-sidebar.filter";
export const PROJECT = "glass-sidebar.project";
export const FOLDED = "glass-sidebar.folded";
export const FOLDS = [...SECTIONS, "away", "others"];
export const FILTERS = ["all", "mine", "review"];
export const COLORS = "space.colors";
export const RINGS = "usage.rings";
export const SIDEBAR = "sidebar";
export const TOP = "sidebar-top";
export const WIDTH = 268;
export const MAX = 480;
export const HALO = 4;
export const EDGE = 12;
export const PILL = { controls: 4, button: 30, pad: 3, border: 1 };
const LIGHTS = 64;

export const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
const STRONG = { ansi6: "#1a8378", ansi3: "#b55b34", ansi4: "#3d71d4", ansi5: "#7461e0", ansi2: "#2b844f", ansi1: "#bd4d81" };
const KINDS = [["agent", "agent", "agents"], ["shell", "shell", "shells"], ["view", "view", "views"]];

const clean = text => (text ?? "").replace(/^[^\p{L}\p{N}~/([]+/u, "").trim();

export function paneTitle(p) {
  if (p.name) return p.name;
  const title = clean(p.title);
  const program = p.program?.name;
  const telling = title && title !== p.terminal && !/^t\d+$/.test(title) && title !== program
    && title.toLowerCase() !== p.program?.key && !/^[~/]/.test(title) && !title.includes("@");
  return telling ? title : program || p.mod || "terminal";
}

export const kindOf = p => p.program?.agent || p.status ? "agent" : p.terminal === null ? "view" : "shell";

export const REASONS = ["needs", "asked", "changes", "ready", "review", "draft"];
const urgency = status => [...INBOX, "idle"].indexOf(status);

export function reasonOf(pr, rows, kind = "mine") {
  if (rows.some(r => r.status === "blocked")) return "needs";
  if (kind === "review") return "asked";
  if (pr.review === "changes") return "changes";
  if (pr.draft) return "draft";
  if (pr.review === "approved" && ["passing", "running", "none"].includes(mergeChecks(pr)) && !pr.conflicts) return "ready";
  return "review";
}

export function leadOf(rows) {
  if (!rows.length) return null;
  const rank = r => r.status === "blocked" ? 0 : 1;
  return rows.reduce((best, r) => rank(r) < rank(best) || (rank(r) === rank(best) && (r.since ?? -Infinity) > (best.since ?? -Infinity)) ? r : best);
}

export const statusOf = rows => rows.reduce((worst, r) => urgency(r.status) < urgency(worst) ? r.status : worst, "idle");

export function gather({ panes, spaces, agents, checkoutOf = () => null, pullOf = () => null, treesOf = () => [], away = { mine: [], review: [] }, ignores = null }) {
  const where = new Map(spaces.flatMap(space => space.tabs.map(tab => [tab.id, { space, tab }])));
  const since = new Map(agents.map(a => [a.pane, a.since]));
  const rows = panes.flatMap(p => {
    const at = where.get(p.tab);
    if (!at) return [];
    return [{
      pane: p.pane,
      tab: p.tab,
      space: at.space.id,
      project: at.space.name,
      machine: at.space.machine ?? null,
      own: p.branch ?? null,
      checkout: checkoutOf(p) ?? null,
      title: paneTitle(p),
      status: INBOX.includes(p.status) ? p.status : "idle",
      kind: kindOf(p),
      program: p.program ?? null,
      since: since.get(p.pane) ?? p.since ?? null,
      selected: Boolean(at.space.active && at.tab.active && p.focused),
    }];
  });
  const order = new Map(spaces.map((space, i) => [space.id, i]));
  const placed = [...rows].sort((a, b) => order.get(a.space) - order.get(b.space));
  const marks = new Map(), checkouts = new Map();
  for (const r of placed) {
    const c = r.checkout;
    if (!c) continue;
    if (!marks.has(c.repo) || (c.main && !marks.get(c.repo).main)) marks.set(c.repo, { key: c.repo, name: c.name, space: r.space, main: c.main });
    if (!checkouts.has(c.id)) checkouts.set(c.id, { checkout: c, rows: [] });
    checkouts.get(c.id).rows.push(r);
  }
  for (const entry of checkouts.values()) entry.branch = entry.rows.find(r => r.own)?.own ?? entry.checkout.branch ?? null;
  const feed = new Map(), found = [...away.mine, ...away.review];
  const forkOf = (c, branch, link) => found.find(pr => pr.fork && [repoOf(pr.url), pr.head].some(repo => c.remotes?.includes(repo?.toLowerCase())) && pullBranch(pr, branch, link, c.remotes ?? [])) ?? null;
  const checkedOut = (c, branch) => found.find(pr => !pr.fork && pr.branch === branch && c.remotes?.includes(repoOf(pr.url)?.toLowerCase())) ?? null;
  for (const r of rows) {
    const c = r.checkout, entry = c && checkouts.get(c.id);
    r.card = c ? marks.get(c.repo) : { key: r.space, name: r.project, space: r.space };
    r.branch = entry ? entry.branch : r.own;
    r.detached = Boolean(c) && !r.branch;
    r.pr = c && r.branch ? forkOf(c, r.branch, c.links ? c.links.get(r.branch) ?? null : undefined) ?? pullOf(c.repo, r.branch) ?? checkedOut(c, r.branch) : null;
  }
  const pulled = rows.filter(r => r.pr), pullKey = r => r.pr.url || headKey(r.checkout.repo, r.branch);
  const held = new Set(pulled.map(r => r.pr.url).filter(Boolean)), heads = new Set(pulled.map(r => headKey(r.checkout.repo, r.branch)));
  const spaceCards = [], agentCards = [], cards = [];
  for (const space of spaces) {
    const own = rows.filter(r => r.space === space.id), crew = own.filter(r => r.kind === "agent"), pulls = own.filter(r => r.pr);
    const lead = leadOf(crew.length ? crew : own), key = `space:${space.id}`;
    if (pulls.length) {
      const top = lead?.pr ? lead : leadOf(pulls), extra = [...new Map(pulls.filter(r => pullKey(r) !== pullKey(top)).map(r => [pullKey(r), r.pr])).values()];
      spaceCards.push({ key, pr: top.pr, extra, mark: top.card, name: top.checkout.name, main: top.checkout.main, branch: top.branch, machine: top.machine, rows: own, lead });
    } else if (crew.length) {
      agentCards.push({ key, pr: null, kind: "mine", kinds: ["mine"], reason: statusOf(own) === "blocked" ? "needs" : null, mark: lead.card, name: lead.card.name, machine: lead.machine,
        main: lead.checkout?.main ?? null, branch: lead.branch, rows: own, lead, status: statusOf(own), activity: lead.since });
    } else cards.push(otherCard(space, own, marks));
  }
  for (const { checkout: c } of new Map([...checkouts.values()].map(e => [e.checkout.repo, e])).values()) {
    for (const w of treesOf(c.repo)) {
      const pr = checkouts.has(w.id) ? null : forkOf(c, w.branch, w.link ?? null) ?? pullOf(c.repo, w.branch) ?? checkedOut(c, w.branch), key = headKey(c.repo, w.branch);
      if (!pr || heads.has(key) || feed.has(key) || held.has(pr.url)) continue;
      if (pr.url) held.add(pr.url);
      feed.set(key, { key, pr, extra: [], mark: marks.get(c.repo), name: c.name, main: w.main, branch: w.branch, machine: w.machine, place: { machine: w.machine, folder: w.path }, rows: [], lead: null });
    }
  }
  const asked = new Set(away.review.map(pr => pr.url)), own = new Set(away.mine.map(pr => pr.url)), seen = new Set(held);
  const sideOf = pr => asked.has(pr.url) && !own.has(pr.url) && !(away.me && pr.author === away.me) ? "review" : "mine";
  const me = away.me?.toLowerCase();
  const handedOf = pr => Boolean(me) && (own.has(pr.url) || pr.author?.toLowerCase() === me) && Array.isArray(pr.assignees)
    && pr.assignees.some(login => login.toLowerCase() !== me);
  const reviewers = pr => Array.isArray(pr.reviewers) ? pr.reviewers : [];
  const allAsked = away.total?.review <= away.review.length;
  const ownWaits = pr => reviewers(pr).some(r => r.state === "waiting") && !reviewers(pr).some(r => r.state === "changes" || r.name?.toLowerCase() === me)
    && pr.draft === false && pr.conflicts === false && ["passing", "running", "none"].includes(sortedChecks(pr, ignoredIn(ignores, pr))) && pr.wholeReviews === true && pr.threads === 0 && pr.review !== "approved" && !unsettled(pr);
  const othersWait = pr => Boolean(pr.author) && Array.isArray(pr.assignees) && !pr.assignees.some(login => login.toLowerCase() === me)
    && pr.wholeReviews === true && pr.namedRequests === true && Array.isArray(pr.reviewers) && !pr.reviewers.some(r => r.state === "waiting" && (r.team === true ? !allAsked : r.name?.toLowerCase() === me));
  const waitsOn = pr => Boolean(me) && !asked.has(pr.url) && ((own.has(pr.url) || pr.author?.toLowerCase() === me) ? ownWaits(pr) : othersWait(pr));
  for (const card of [...spaceCards, ...feed.values()]) {
    const all = [card.pr, ...card.extra];
    Object.assign(card, { kind: sideOf(card.pr), kinds: [...new Set(all.map(sideOf))], handed: all.every(handedOf), waiting: all.every(waitsOn) });
  }
  for (const pr of [...away.mine, ...away.review]) {
    if (seen.has(pr.url)) continue;
    seen.add(pr.url);
    const repo = repoOf(pr.url), name = repo.split("/")[1];
    feed.set(pr.url, { key: JSON.stringify([pr.url]), pr, extra: [], kind: sideOf(pr), kinds: [sideOf(pr)], handed: handedOf(pr), waiting: waitsOn(pr), url: pr.url, repo, mark: { key: repo, name }, name, branch: pr.branch, rows: [], lead: null });
  }
  const more = ["mine", "review"].filter(kind => away.total?.[kind] > away[kind].length && away.done?.[kind] !== true).map(kind => ({ kind, shown: away[kind].length, total: away.total[kind] }));
  const feedCards = [...spaceCards, ...feed.values()].map(card => Object.assign(card, { reason: reasonOf(card.pr, card.rows, card.kind), activity: card.pr.updated, status: statusOf(card.rows) }))
    .sort((a, b) => REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason) || (b.activity ?? -Infinity) - (a.activity ?? -Infinity) || a.pr.number - b.pr.number);
  const focus = rows.find(r => r.selected);
  for (const card of [...feedCards, ...agentCards, ...cards]) {
    card.active = Boolean(focus) && card.rows.includes(focus);
    card.repos = reposOf([{ name: card.name, space: card.mark?.space ?? card.space }, ...card.rows.filter(r => r.checkout).map(r => r.card)]);
  }
  return { rows, feed: feedCards, agents: agentCards, more, checkouts: [...checkouts.values()], cards };
}

function reposOf(marks) {
  const found = new Map();
  for (const { name, space } of marks) if (name && !found.has(name)) found.set(name, { name, space: space ?? null });
  return [...found.values()];
}

function otherCard(space, own, marks) {
  const lines = new Map(), first = own.find(r => r.checkout);
  if (!own.length) lines.set(space.id, { id: space.id, main: null, repo: null, rows: [], space: space.id, branch: null, detached: false });
  for (const r of own) {
    const c = r.checkout, id = c ? `${space.id}:${c.id}` : space.id;
    if (!lines.has(id)) lines.set(id, { id, main: c ? c.main : null, repo: c ? r.card.name : null, rows: [], space: space.id, branch: c ? r.branch : null, detached: r.detached });
    lines.get(id).rows.push(r);
  }
  const sorted = [...lines.values()].sort((a, b) => (b.main === true) - (a.main === true)).map(line => ({ ...line, count: countText(line.rows) }));
  return { key: space.id, repo: Boolean(first), name: first ? first.checkout.name : space.name, project: space.name, space: first ? marks.get(first.checkout.repo).space : space.id,
    machine: space.machine ?? null, lines: sorted, rows: sorted.flatMap(l => l.rows) };
}

export function filterOf(saved = shared(FILTER)) {
  return FILTERS.includes(saved) ? saved : "all";
}

export const setFilter = filter => setShared(FILTER, filter);

export const filtered = (feed, filter) => filter === "all" ? feed : feed.filter(card => card.kinds.includes(filter) || card.reason === "needs");

export const hangsOnBranch = card => Boolean(card.url) && !card.handed && card.kinds.includes("mine");

const placeOf = card => card.handed && (card.url || card.status === "idle") ? "handoff" : card.status === "idle" && !card.kinds.includes("mine") ? "review" : card.url && !card.local ? "away" : card.status === "idle" && card.waiting ? "waiting" : card.status;

export const projectOf = (saved = shared(PROJECT)) => typeof saved === "string" && saved ? saved : null;

export const setProject = name => setShared(PROJECT, name);

export const inProject = (cards, project) => project === null ? cards : cards.filter(card => card.repos.some(repo => repo.name === project) || card.reason === "needs");

export function projects({ feed, agents, cards }, chosen = null) {
  const found = new Map();
  for (const repo of [...feed, ...agents, ...cards].flatMap(card => card.repos)) if (!found.has(repo.name)) found.set(repo.name, repo);
  if (chosen !== null && !found.has(chosen)) found.set(chosen, { name: chosen, space: null });
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function arrange({ feed, agents }, filter, project = null) {
  const shown = inProject(filtered([...feed, ...agents], filter), project);
  return {
    sections: SECTIONS.map(status => ({ status, cards: shown.filter(card => placeOf(card) === status) })).filter(s => s.cards.length),
    away: shown.filter(card => placeOf(card) === "away"),
  };
}

export function countText(rows) {
  if (!rows.length) return "no panes";
  return KINDS.map(([kind, one, many]) => {
    const n = rows.filter(r => r.kind === kind).length;
    return n ? `${n} ${n === 1 ? one : many}` : null;
  }).filter(Boolean).join(" · ");
}

export function openProjects() {
  const saved = shared(OPEN);
  return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []);
}

export const isOpen = (line, open) => line.rows.length > 0 && open.has(line.id);

export function setOpen(ids, on) {
  const open = openProjects();
  for (const id of ids) if (on) open.add(id); else open.delete(id);
  setShared(OPEN, [...open]);
}

export function foldedSections(saved = shared(FOLDED)) {
  return new Set(Array.isArray(saved) ? saved.filter(key => FOLDS.includes(key)) : []);
}

export function setFolded(key, on) {
  const folded = foldedSections();
  if (on) folded.add(key); else folded.delete(key);
  setShared(FOLDED, [...folded]);
}

export const toggleProject = id => setOpen([id], !openProjects().has(id));

export function spaceColors(spaces) {
  const saved = shared(COLORS);
  const colors = saved && typeof saved === "object" && !Array.isArray(saved) ? { ...saved } : {};
  const counts = new Map(PALETTE.map(color => [color, 0]));
  for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
  let changed = false;
  for (const space of spaces) {
    if (colors[space.id] || space.name === "~") continue;
    let pick = PALETTE[0];
    for (const [color, n] of counts) if (n < counts.get(pick)) pick = color;
    colors[space.id] = pick;
    counts.set(pick, counts.get(pick) + 1);
    changed = true;
  }
  return { colors, changed };
}

export const REMEMBERED = 2000;

const KEPT = Symbol(), MINUS_ZERO = Symbol();

export function remembered(make, most = REMEMBERED) {
  let seen = new Map(), size = 0;
  return (...args) => {
    const keys = [args.length, ...args.map(arg => Object.is(arg, -0) ? MINUS_ZERO : arg)];
    let node = seen;
    for (const key of keys) node = node?.get(key);
    if (node?.has(KEPT)) return node.get(KEPT);
    if (size >= most) [seen, size] = [new Map(), 0];
    const value = make(...args);
    node = seen;
    for (const key of keys) {
      if (!node.has(key)) node.set(key, new Map());
      node = node.get(key);
    }
    node.set(KEPT, value);
    size++;
    return value;
  };
}

export const markFill = (t, color) => STRONG[color] ?? (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color : t.dim);

const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const markInk = remembered(fill => /^#[0-9a-f]{6}/i.test(fill ?? "") && 1.05 / (luminance(fill) + 0.05) < 4.5 ? "#000000" : "#ffffff");

function span(ms) {
  const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60);
  return minutes < 1 ? null : minutes < 60 ? [minutes, "minute"] : hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
}

export const age = ms => { const s = span(ms); return s ? `${s[0]}${s[1][0]}` : "<1m"; };
export const ageWords = ms => { const s = span(ms); return s ? `${s[0]} ${s[1]}${s[0] === 1 ? "" : "s"}` : "less than a minute"; };

export function showPane(row) {
  run("space.select", { id: row.space });
  run("tab.select", { id: row.tab });
  run("pane.focus", { pane: row.pane });
}

const LOGOS = new Map(Object.entries({
  anthropic: [1.567, 0.211], claude: [1.098, 0], copilot: [1.278, 0.139], cursor: [1.002, 0], grok: [1.444, 0],
  kimi: [1.433, 0], kiro: [1.053, 0], openai: [1.022, 0], opencode: [1.281, 0],
}).map(([name, fit]) => [`mods/usage/${name}.svg`, fit]));

const figure = (f, window) => ({
  window,
  percent: Number.isFinite(f.percent) ? Math.min(Math.max(f.percent, 0), 100) : null,
  color: typeof f.color === "string" && /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : null,
  reset: typeof f.reset === "string" ? f.reset : null,
});

export function usageRings(saved = shared(RINGS)) {
  const accounts = Array.isArray(saved?.accounts) ? saved.accounts : [];
  return accounts.filter(a => a && typeof a.name === "string" && LOGOS.has(a.logo)).map(a => {
    const worst = figure(a, null);
    const windows = ["week", "session"].filter(w => Number.isFinite(a[w]?.percent)).map(w => figure(a[w], w));
    return {
      name: a.name,
      logo: a.logo,
      reach: LOGOS.get(a.logo)[0],
      lift: LOGOS.get(a.logo)[1],
      ratio: Number.isFinite(a.ratio) && a.ratio > 0 ? a.ratio : 1,
      percent: worst.percent,
      color: worst.color,
      reset: worst.reset,
      rings: [...(windows.length ? windows : [worst]), ...(Number.isFinite(a.credits?.percent) ? [figure(a.credits, "credits")] : [])],
      stale: a.stale === true,
    };
  });
}

export const STAMPS = "glass-sidebar.stamps";
const stampsOf = (saved = shared(STAMPS)) => saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
const counted = n => Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER;
export const stampOf = (key, saved) => counted(stampsOf(saved)[key]) ? stampsOf(saved)[key] : 0;

export function save(key, value) {
  setShared(key, value);
  const stamps = stampsOf();
  setShared(STAMPS, { ...stamps, [key]: stampOf(key, stamps) + 1 });
}

export class Kept {
  constructor(make) {
    this.make = make;
    this.kept = null;
    this.made = 0;
  }

  of(stamp, read) {
    if (this.kept?.stamp === stamp) return this.kept.value;
    const value = this.make(read());
    this.made++;
    this.kept = { stamp, value };
    return value;
  }
}

export class Same {
  constructor() {
    this.was = new Map();
    this.now = new Map();
  }

  of(key, value) {
    const text = JSON.stringify(value), kept = this.now.get(key) ?? this.was.get(key), same = kept?.text === text ? kept.value : value;
    this.now.set(key, { text, value: same });
    return same;
  }

  turn() {
    this.was = this.now;
    this.now = new Map();
  }
}

export function spans(sizes, gap, from, to, keep = new Set()) {
  const out = [];
  let y = 0, skip = null;
  sizes.forEach((h, i) => {
    if (keep.has(i) || (y + h >= from && y <= to)) {
      if (skip) out.push(skip);
      skip = null;
      out.push(i);
    } else skip = skip ? { at: skip.at, h: skip.h + gap + h } : { at: i, h };
    y += h + gap;
  });
  if (skip) out.push(skip);
  return out;
}

const IGNORES = "waiting_ignores_checks";
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const listBlock = node => node?.content?.mod === "glass-sidebar" && node.content.props?.part === "list" ? node : (node?.children ?? []).reduce((found, child) => found ?? listBlock(child), null);
export const ignoresIn = root => listBlock(root)?.content.props[IGNORES] ?? null;

export function ignoresOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return new Map();
  return new Map(Object.entries(value).filter(([repo, names]) => REPO.test(repo) && Array.isArray(names) && names.every(name => typeof name === "string" && name.trim()))
    .map(([repo, names]) => [repo.toLowerCase(), new Set(names)]));
}

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function rowStart(root) {
  const w = window();
  const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && Array.isArray(root?.traffic_lights);
  return lights ? (root.traffic_lights[0] + LIGHTS) / (Number(settings()?.zoom) || 1) + EDGE : EDGE;
}

export const capsuleWidth = () => PILL.controls * PILL.button + (PILL.controls - 1) * HALO + 2 * (PILL.pad + PILL.border);

export const openMin = root => Math.ceil(rowStart(root) + capsuleWidth() + EDGE);

export function collapsed(root) {
  const node = findNode(root, SIDEBAR), px = node?.size?.px;
  return Boolean(node) && !node.hidden && Number.isFinite(px) && px < openMin(root);
}

export const railWidth = () => window()?.platform === "macos" ? 76 : 44;

export function collapse() {
  run("layout.resize", { id: SIDEBAR, px: railWidth() });
}

export function openWidth(root) {
  const px = findNode(root, TOP)?.size?.px;
  return Number.isFinite(px) ? Math.min(Math.max(px, openMin(root)), MAX) : WIDTH;
}

export function expand(root) {
  const node = findNode(root, SIDEBAR);
  if (!(node?.size?.px >= openMin(root))) run("layout.resize", { id: SIDEBAR, px: openWidth(root) });
  if (node?.hidden) run("layout.show", { id: SIDEBAR });
}

export function fitting(root) {
  const node = findNode(root, SIDEBAR), top = findNode(root, TOP), px = node?.size?.px;
  if (!node || node.hidden || !Number.isFinite(px)) return null;
  if (px < openMin(root)) return px === railWidth() ? null : { id: SIDEBAR, px: railWidth() };
  return top && top.size?.px !== px ? { id: TOP, px } : null;
}
