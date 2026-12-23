import { estimate } from "./prices.js";
import { keyOf } from "./usage.js";
import { SCAN_TIMEOUT_MS } from "./scan.js";

export const DAYS = 90;
export const RANGES = [7, 30, DAYS];
export const FRESH_MS = 5 * 60_000;
export const RETRY_MS = 60_000;
export const WANT_MS = 2 * 60_000;
export const WAKE_MS = 5_000;
export const SLOTS = { claude: [0, 1, 2], codex: [3, 4], opencode: [5] };
export const OTHER = "other";

export const history = { machines: new Map(), wanted: 0, woken: 0, version: 0, turn: 0 };
const memo = { key: null, value: null };

export function reset() {
  history.machines.clear();
  history.wanted = 0;
  history.woken = 0;
  history.version++;
  memo.key = null;
}

const pad = (n) => String(n).padStart(2, "0");

export function dayOf(now, back = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const sinceOf = (now) => dayOf(now, DAYS - 1);

export function want(now) {
  history.wanted = now;
}

const pendingOf = (result) => (result.stats?.pending ?? 0) > 0 || Object.values(result.agents ?? {}).some((a) => a.status === "pending");

export function due(key, now) {
  if (now - history.wanted > WANT_MS) return false;
  const s = history.machines.get(key);
  if (!s) return true;
  if (s.busy !== null) return now - s.busy >= SCAN_TIMEOUT_MS + RETRY_MS;
  if (s.error) return now - s.finished >= RETRY_MS;
  return pendingOf(s.result) || now - s.finished >= FRESH_MS;
}

export const readable = (list) => list.filter((m) => m.name === null || m.layout === "ready");

export function wake(list, now) {
  if (now - history.woken < WAKE_MS || !readable(list).some((m) => due(keyOf(m.name), now))) return false;
  history.woken = now;
  return true;
}

export function begin(key, now) {
  const turn = ++history.turn;
  history.machines.set(key, { result: null, error: null, finished: 0, ...history.machines.get(key), busy: now, turn });
  history.version++;
  return turn;
}

export function settle(key, turn, outcome, now) {
  const s = history.machines.get(key);
  if (!s || s.turn !== turn) return false;
  history.machines.set(key, outcome.ok
    ? { ...s, busy: null, finished: now, error: null, result: outcome, bundle: bundle(outcome, now) }
    : { ...s, busy: null, finished: now, error: { code: outcome.code, detail: outcome.detail ?? null } });
  history.version++;
  return true;
}

export function refresh(now) {
  const today = dayOf(now);
  for (const [key, s] of history.machines) {
    if (!s.result || s.bundle.today === today) continue;
    history.machines.set(key, { ...s, bundle: bundle(s.result, now) });
    history.version++;
  }
}

const modelKey = (r) => `${r.agent}\n${r.model}`;
const segmentsOf = (path) => (path === "" ? [""] : /^\/(Users|home)\/[^/]+$|^\/root$/.test(path) ? ["~"] : path.split("/").filter(Boolean));

function bundle(result, now) {
  const { rows } = estimate(result.rows);
  const froms = RANGES.map((days) => dayOf(now, days - 1));
  const ranges = RANGES.map(() => new Map());
  const spent = new Map();
  const paths = new Set();
  const project = (range, path) => {
    if (!range.has(path)) range.set(path, { path, seconds: 0, input: 0, uncached: 0, output: 0, models: new Map() });
    return range.get(path);
  };
  for (const r of rows) {
    const key = modelKey(r);
    if (r.cost !== null) spent.set(key, (spent.get(key) ?? 0) + r.cost);
    paths.add(r.project);
    froms.forEach((from, i) => {
      if (r.day < from) return;
      const p = project(ranges[i], r.project);
      p.uncached += r.input;
      p.input += r.input + r.cacheRead + r.cacheWrite + r.cacheWriteLong;
      p.output += r.output;
      if (!p.models.has(key)) p.models.set(key, { key, agent: r.agent, model: r.model, cost: 0, priced: false, unpriced: false });
      const mm = p.models.get(key);
      if (r.cost === null) mm.unpriced = true;
      else {
        mm.priced = true;
        mm.cost += r.cost;
      }
    });
  }
  for (const t of result.time) {
    paths.add(t.project);
    froms.forEach((from, i) => {
      if (t.day >= from) project(ranges[i], t.project).seconds += t.seconds;
    });
  }
  return { today: dayOf(now), spent, paths, ranges: Object.fromEntries(RANGES.map((days, i) => [days, ranges[i]])) };
}

function common(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

const score = (a, b) => 2 * common(a.segments, b.segments) + (a.path === b.path ? 1 : 0);

function bestIn(node, others) {
  let best = null;
  let top = 0;
  let tie = false;
  for (const o of others) {
    const n = score(node, o);
    if (n > top) [best, top, tie] = [o, n, false];
    else if (n === top) tie = true;
  }
  return tie ? null : best;
}

function clustered(nodes) {
  const machines = [...new Set(nodes.map((n) => n.machine))].sort();
  const on = Object.fromEntries(machines.map((m) => [m, nodes.filter((n) => n.machine === m)]));
  const edges = [];
  machines.forEach((a, i) => machines.slice(i + 1).forEach((b) => {
    for (const x of on[a]) {
      const y = bestIn(x, on[b]);
      if (y && bestIn(y, on[a]) === x) edges.push([score(x, y), x, y]);
    }
  }));
  edges.sort((p, q) => q[0] - p[0] || (p[1].key < q[1].key ? -1 : p[1].key > q[1].key ? 1 : p[2].key < q[2].key ? -1 : 1));
  const root = new Map(nodes.map((n) => [n, { nodes: [n], machines: new Set([n.machine]) }]));
  for (const [, x, y] of edges) {
    const cx = root.get(x);
    const cy = root.get(y);
    if (cx === cy || [...cy.machines].some((m) => cx.machines.has(m))) continue;
    for (const n of cy.nodes) {
      cx.nodes.push(n);
      cx.machines.add(n.machine);
      root.set(n, cx);
    }
  }
  return [...new Set(root.values())].map((c) => c.nodes.sort((p, q) => (p.path < q.path ? -1 : p.path > q.path ? 1 : p.machine < q.machine ? -1 : 1)));
}

function labelled(clusters) {
  const reps = clusters.map((c) => c[0]);
  const alone = (i, same) => reps.every((other, j) => j === i || !same(other));
  return reps.map((r, i) => {
    for (let k = 1; k <= r.segments.length; k++) {
      const label = r.segments.slice(-k).join("/");
      if (alone(i, (o) => o.segments.slice(-k).join("/") === label)) return label;
    }
    return r.path;
  });
}

export function identify(entries) {
  const groups = new Map();
  for (const e of entries) {
    const segments = segmentsOf(e.path);
    const node = { ...e, segments, key: `${e.machine}\n${e.path}` };
    const name = segments.at(-1);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(node);
  }
  const ids = new Map();
  for (const [name, nodes] of groups) {
    const clusters = clustered(nodes);
    const labels = labelled(clusters);
    clusters.forEach((c, i) => {
      const id = `${name}\n${c[0].key}`;
      for (const n of c) ids.set(n.key, { id, name: labels[i] });
    });
  }
  return ids;
}

function colorSlots(spentMaps) {
  const spent = new Map();
  for (const map of spentMaps) for (const [key, cost] of map) spent.set(key, (spent.get(key) ?? 0) + cost);
  const slots = new Map();
  for (const [agent, free] of Object.entries(SLOTS)) {
    const ranked = [...spent].filter(([k]) => k.startsWith(`${agent}\n`)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    ranked.forEach(([k], i) => slots.set(k, i < free.length ? free[i] : OTHER));
  }
  return slots;
}

const PARTIAL = new Set(["failed", "agent", "pending", "unavailable", "connecting", "scanning", "waiting"]);

function noticesOf(list, extra) {
  const notices = [];
  for (const m of list) {
    const s = history.machines.get(keyOf(m.name));
    const machine = m.name;
    const kept = Boolean(s?.result);
    if (m.name !== null && m.layout === "loading") notices.push({ kind: "connecting", machine });
    else if (m.name !== null && m.layout !== "ready") notices.push({ kind: "unavailable", machine, kept });
    else if (s?.busy != null) notices.push({ kind: "scanning", machine, first: !kept });
    else if (!s) notices.push({ kind: "waiting", machine });
    if (s?.error && s.busy == null) notices.push({ kind: "failed", machine, code: s.error.code, detail: s.error.detail, kept });
    if (!s?.result) continue;
    for (const [agent, a] of Object.entries(s.result.agents)) {
      if (a.status === "partial" || a.status === "error") notices.push({ kind: "agent", machine, agent, status: a.status, code: a.error ?? null, count: a.unreadable ?? 0, path: a.paths?.[0] ?? null });
    }
    if (pendingOf(s.result)) notices.push({ kind: "pending", machine, files: s.result.stats?.pending ?? 0 });
  }
  return [...notices, ...extra];
}

const byCost = (a, b) => b.cost - a.cost || a.unpriced - b.unpriced || (a.key < b.key ? -1 : 1);

export function summarize(list, days) {
  const key = `${history.version}|${days}|${JSON.stringify(list)}`;
  if (memo.key === key) return memo.value;
  const sources = list.map((m) => [keyOf(m.name), history.machines.get(keyOf(m.name))]).filter(([, s]) => s?.result);
  const ids = identify(sources.flatMap(([machine, s]) => [...s.bundle.paths].map((path) => ({ machine, path }))));
  const slots = colorSlots(sources.map(([, s]) => s.bundle.spent));
  const projects = new Map();
  const unpriced = new Map();
  for (const [machine, s] of sources) {
    for (const p of s.bundle.ranges[days]?.values() ?? []) {
      const { id, name } = ids.get(`${machine}\n${p.path}`);
      if (!projects.has(id)) projects.set(id, { id, name, seconds: 0, input: 0, uncached: 0, output: 0, cost: 0, unpriced: false, models: new Map() });
      const q = projects.get(id);
      q.seconds += p.seconds;
      q.input += p.input;
      q.uncached += p.uncached;
      q.output += p.output;
      for (const m of p.models.values()) {
        if (!q.models.has(m.key)) q.models.set(m.key, { key: m.key, agent: m.agent, model: m.model, cost: 0, priced: false, unpriced: false, slot: slots.get(m.key) ?? OTHER });
        const mm = q.models.get(m.key);
        mm.cost += m.cost;
        q.cost += m.cost;
        mm.priced ||= m.priced;
        if (!m.unpriced) continue;
        mm.unpriced = true;
        q.unpriced = true;
        unpriced.set(m.key, { kind: "unpriced", agent: m.agent, model: m.model });
      }
    }
  }
  const ranked = [...projects.values()]
    .map((p) => ({ ...p, models: [...p.models.values()].sort(byCost) }))
    .sort((a, b) => b.cost - a.cost || b.seconds - a.seconds || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
  const busy = readable(list).filter((m) => history.machines.get(keyOf(m.name))?.busy != null).map((m) => m.name);
  const notices = noticesOf(list, [...unpriced.values()]);
  const complete = notices.every((n) => !PARTIAL.has(n.kind));
  const value = { projects: ranked, top: ranked[0]?.cost ?? 0, read: sources.length > 0, complete, busy, notices };
  memo.key = key;
  memo.value = value;
  return value;
}
