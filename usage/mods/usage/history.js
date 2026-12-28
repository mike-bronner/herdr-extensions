import { estimate } from "./prices.js";
import { keyOf, since, accountKey, accountName, ownLabel, appOf, hashOf } from "./usage.js";
import { SCAN_TIMEOUT_MS } from "./scan.js";

export const DAYS = 90;
export const RANGES = [7, 30, DAYS];
export const FRESH_MS = 5 * 60_000;
export const OLD_MS = 2 * FRESH_MS;
export const RETRY_MS = 60_000;
export const WANT_MS = 2 * 60_000;
export const WAKE_MS = 5_000;
export const BUSY_MS = 3_000;
export const GAP_MS = 15_000;
export const SLOTS = { claude: [0, 1, 2], codex: [3, 4], opencode: [5] };
export const OTHER = "other";

export const history = { machines: new Map(), wanted: 0, woken: 0, version: 0, turn: 0, clock: 0, heard: 0 };
export const HEARD_FOR_MS = 5 * 60_000;
const memo = { key: null, value: null };

export function reset() {
  history.machines.clear();
  history.wanted = 0;
  history.woken = 0;
  history.clock = 0;
  history.heard = 0;
  history.version++;
  memo.key = null;
  told.key = null;
  trendMemo.key = null;
}

const pad = (n) => String(n).padStart(2, "0");

export function dayOf(now, back = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const sinceOf = (now) => dayOf(now, DAYS - 1);

const stamp = (now) => (history.clock = Math.max(now, history.clock + 1));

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
  if (s.blocked != null) return now - s.finished >= BUSY_MS;
  return !s.result || pendingOf(s.result) || now - s.finished >= FRESH_MS;
}

export const readable = (list) => list.filter((m) => m.name === null || m.layout === "ready");

export function wake(list, now) {
  if (now - history.woken < WAKE_MS || !readable(list).some((m) => due(keyOf(m.name), now))) return false;
  history.woken = now;
  return true;
}

export function begin(key, now) {
  const turn = ++history.turn;
  history.machines.set(key, { result: null, error: null, finished: 0, read: null, ...history.machines.get(key), busy: now, turn, changed: stamp(now) });
  history.version++;
  return turn;
}

export function forget(key) {
  if (history.machines.delete(key)) history.version++;
}

export function abandon(key, turn, now) {
  const s = history.machines.get(key);
  if (!s || s.turn !== turn || s.busy === null) return false;
  history.machines.set(key, { ...s, busy: null, changed: stamp(now) });
  history.version++;
  return true;
}

export function adopt(key, saved, kept, now, idle) {
  const s = history.machines.get(key);
  history.clock = Math.max(history.clock, saved.changed);
  const takeResult = Boolean(kept) && (s?.read == null || kept.read > s.read);
  const takeState = !s || saved.changed > s.changed;
  const held = takeState ? { ...saved, turn: s?.turn ?? 0 } : s;
  const clear = idle && held.turn === 0 && held.busy !== null;
  if (!takeResult && !takeState && !clear) return false;
  history.machines.set(key, {
    ...held,
    result: takeResult ? kept.result : s?.result ?? null,
    bundle: takeResult ? bundle(kept.result, now) : s?.bundle ?? null,
    read: takeResult ? kept.read : s?.read ?? null,
    busy: clear ? null : held.busy,
    changed: clear ? stamp(now) : held.changed,
  });
  history.version++;
  return true;
}

export function settle(key, turn, outcome, now) {
  const s = history.machines.get(key);
  if (!s || s.turn !== turn) return false;
  const unbroken = s.blocked != null && s.busy - s.finished <= (s.error ? RETRY_MS : BUSY_MS) + GAP_MS;
  const blocked = outcome.code === "busy" ? (unbroken ? s.blocked : now) : null;
  history.machines.set(key, outcome.ok
    ? { ...s, busy: null, finished: now, changed: stamp(now), error: null, blocked, result: outcome, read: now, bundle: bundle(outcome, now) }
    : blocked !== null
      ? { ...s, busy: null, finished: now, changed: stamp(now), blocked, error: now - blocked > SCAN_TIMEOUT_MS ? { code: "stuck", detail: null } : null }
      : { ...s, busy: null, finished: now, changed: stamp(now), blocked, error: { code: outcome.code, detail: outcome.detail ?? null } });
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
const homeOf = (r) => `${r.agent}\n${r.home ?? ""}`;
const segmentsOf = (path) => (path === "" ? [""] : /^\/(Users|home)\/[^/]+$|^\/root$/.test(path) ? ["~"] : path.split("/").filter(Boolean));

function bundle(result, now) {
  const { rows } = estimate(result.rows);
  const froms = RANGES.map((days) => dayOf(now, days - 1));
  const ranges = RANGES.map(() => new Map());
  const spent = new Map();
  const paths = new Set();
  const today = dayOf(now);
  const homes = new Map();
  const upTo = (day) => (day > today ? today : day);
  const homeAt = (r) => {
    const key = homeOf(r);
    if (!homes.has(key)) homes.set(key, { key, agent: r.agent, home: r.home ?? "", names: [], older: null, first: null, daily: new Map() });
    return homes.get(key);
  };
  for (const h of result.homes ?? []) Object.assign(homeAt(h), { names: h.names, older: h.older });
  const seen = (r, day) => {
    const h = homeAt(r);
    if (!h.first || day < h.first) h.first = day;
    return h;
  };
  const project = (range, r) => {
    const key = `${homeOf(r)}\n${r.project}`;
    if (!range.has(key)) range.set(key, { path: r.project, home: homeOf(r), seconds: 0, input: 0, uncached: 0, output: 0, models: new Map() });
    return range.get(key);
  };
  for (const r of rows) {
    const key = modelKey(r);
    if (r.cost !== null) spent.set(key, (spent.get(key) ?? 0) + r.cost);
    paths.add(r.project);
    const on = upTo(r.day);
    const { daily } = seen(r, on);
    if (!daily.has(on)) daily.set(on, new Map());
    const day = daily.get(on);
    if (!day.has(key)) day.set(key, { cost: 0, tokens: 0, priced: false, unpriced: false });
    const d = day.get(key);
    d.tokens += r.input + r.cacheRead + r.cacheWrite + r.cacheWriteLong + r.output;
    if (r.cost === null) d.unpriced = true;
    else {
      d.priced = true;
      d.cost += r.cost;
    }
    froms.forEach((from, i) => {
      if (r.day < from) return;
      const p = project(ranges[i], r);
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
    seen(t, upTo(t.day));
    froms.forEach((from, i) => {
      if (t.day >= from) project(ranges[i], t).seconds += t.seconds;
    });
  }
  const first = {};
  for (const h of homes.values()) if (h.first && (!first[h.agent] || h.first < first[h.agent])) first[h.agent] = h.first;
  return { today, spent, paths, homes, first, ranges: Object.fromEntries(RANGES.map((days, i) => [days, ranges[i]])) };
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

const believed = (s, now, since, within) => now === null || s.turn !== 0 || (now - history.heard < HEARD_FOR_MS && now - since < within);
const reading = (s, now) => (s?.busy != null && believed(s, now, s.busy, SCAN_TIMEOUT_MS + RETRY_MS)) || (s?.blocked != null && !s.error && believed(s, now, s.finished, RETRY_MS));

const PARTIAL = new Set(["failed", "agent", "pending", "unavailable", "connecting", "scanning", "waiting"]);

function noticesOf(list, extra, now) {
  const notices = [];
  for (const m of list) {
    const s = history.machines.get(keyOf(m.name));
    const machine = m.name;
    const kept = Boolean(s?.result);
    if (m.name !== null && m.layout === "loading") notices.push({ kind: "connecting", machine });
    else if (m.name !== null && m.layout !== "ready") notices.push({ kind: "unavailable", machine, kept });
    else if (reading(s, now)) notices.push({ kind: "scanning", machine, first: !kept });
    else if (!s) notices.push({ kind: "waiting", machine });
    if (s?.error && s.busy == null) notices.push({ kind: "failed", machine, code: s.error.code, detail: s.error.detail, kept });
    if (now !== null && kept && s.read !== null && now - s.read >= OLD_MS) notices.push({ kind: "saved", machine, when: since(s.read, now) });
    if (!s?.result) continue;
    for (const [agent, a] of Object.entries(s.result.agents)) {
      if (a.status === "partial" || a.status === "error") notices.push({ kind: "agent", machine, agent, status: a.status, code: a.error ?? null, count: a.unreadable ?? 0, path: a.paths?.[0] ?? null });
    }
    if (pendingOf(s.result)) notices.push({ kind: "pending", machine, files: s.result.stats?.pending ?? 0 });
  }
  return [...notices, ...extra];
}

const byCost = (a, b) => b.cost - a.cost || a.unpriced - b.unpriced || (a.key < b.key ? -1 : 1);

const plain = (path) => path.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
const tilde = (path) => path.replace(/^(\/(Users|home)\/[^/]+|\/root)(?=\/|$)/, "~");

export const ownerIdOf = (a) => {
  const ref = accountKey(a);
  return ref ? `account-${hashOf(ref)}` : null;
};

export function accountOf(a) {
  const plan = a.plan ?? a.kept?.plan ?? null;
  return { name: accountName(a), label: ownLabel(a, plan), plan, signedIn: true, machine: null };
}

function ownersOf(accounts) {
  const owners = new Map();
  for (const e of accounts ?? []) {
    const id = ownerIdOf(e.a);
    if (!id) continue;
    const owner = { id, agent: e.a.agent, machines: new Set((e.folders ?? []).map((f) => f.key)), account: accountOf(e.a) };
    for (const f of e.folders ?? []) owners.set(`${f.key}\n${f.agent}\n${plain(f.folder)}`, owner);
  }
  return owners;
}

const signature = (owners) => JSON.stringify([...owners].map(([k, o]) => [k, o.id, o.account]));

function ownerOf(owners, machine, name, h) {
  for (const path of [h.home, ...h.names]) {
    const owner = owners.get(`${machine}\n${h.agent}\n${plain(path)}`);
    if (owner) return owner;
  }
  return { id: `folder-${hashOf(`${machine}\n${h.key}`)}`, agent: h.agent, machines: new Set([machine]), account: { name: appOf({ agent: h.agent }), label: h.home ? tilde(h.home) : null, plan: null, signedIn: false, machine: name } };
}

const tally = (o) => ({ ...o, seconds: 0, input: 0, uncached: 0, output: 0, cost: 0, unpriced: false, models: new Map() });
const byName = (a, b) => b.cost - a.cost || b.seconds - a.seconds || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1);
const byAccount = (a, b) => b.cost - a.cost || b.seconds - a.seconds || (a.id < b.id ? -1 : 1);
const ranked = (q) => ({ ...q, models: [...q.models.values()].sort(byCost) });

function projectsOf(list, days, accounts) {
  const owners = ownersOf(accounts);
  const key = `${history.version}|${days}|${JSON.stringify(list)}|${signature(owners)}`;
  if (memo.key === key) return memo.value;
  const sources = list.map((m) => [keyOf(m.name), history.machines.get(keyOf(m.name)), m.name]).filter(([, s]) => s?.result);
  const ids = identify(sources.flatMap(([machine, s]) => [...s.bundle.paths].map((path) => ({ machine, path }))));
  const slots = colorSlots(sources.map(([, s]) => s.bundle.spent));
  const projects = new Map();
  const groups = new Map();
  const unpriced = new Map();
  const add = (q, p) => {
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
  };
  for (const [machine, s, where] of sources) {
    for (const p of s.bundle.ranges[days]?.values() ?? []) {
      const { id, name } = ids.get(`${machine}\n${p.path}`);
      const owner = ownerOf(owners, machine, where, s.bundle.homes.get(p.home));
      if (!groups.has(owner.id)) groups.set(owner.id, { ...tally({ id: owner.id, agent: owner.agent, account: owner.account }), projects: new Map() });
      const g = groups.get(owner.id);
      if (!projects.has(id)) projects.set(id, tally({ id, name }));
      if (!g.projects.has(id)) g.projects.set(id, tally({ id, name }));
      for (const q of [projects.get(id), g, g.projects.get(id)]) add(q, p);
    }
  }
  const all = [...projects.values()].map(ranked).sort(byName);
  const owned = [...groups.values()].map((g) => ({ ...ranked(g), projects: [...g.projects.values()].map(ranked).sort(byName) })).sort(byAccount);
  const value = { projects: all, accounts: owned, top: all[0]?.cost ?? 0, read: sources.length > 0, unpriced: [...unpriced.values()] };
  memo.key = key;
  memo.value = value;
  return value;
}

const told = { key: null, base: null, value: null };

export function summarize(list, days, now = null, accounts = []) {
  const base = projectsOf(list, days, accounts);
  const key = `${history.version}|${now === null ? "" : Math.floor(now / 60_000)}|${JSON.stringify(list)}`;
  if (told.key === key && told.base === base) return told.value;
  const busy = readable(list).filter((m) => reading(history.machines.get(keyOf(m.name)), now)).map((m) => m.name);
  const notices = noticesOf(list, base.unpriced, now);
  const complete = notices.every((n) => !PARTIAL.has(n.kind));
  const value = { projects: base.projects, accounts: base.accounts, top: base.top, read: base.read, complete, busy, notices };
  Object.assign(told, { key, base, value });
  return value;
}

const AGENT_ORDER = ["claude", "codex", "opencode"];
const DELETES_RECORDS = "claude";
const AVERAGE = 7;
const trendMemo = { key: null, value: null };

export function back(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return dayOf(new Date(y, m - 1, d, 12).getTime(), n);
}

const slotRank = (slot) => (slot === OTHER ? Infinity : slot);
const counts = (chartAgent, agent) => chartAgent === null || chartAgent === agent;

function merged(dailies, ext, slots, rangeStart) {
  const daily = new Map();
  const models = new Map();
  for (const from of dailies) {
    for (const day of ext) {
      const src = from.get(day);
      if (!src) continue;
      if (!daily.has(day)) daily.set(day, new Map());
      const into = daily.get(day);
      for (const [k, d] of src) {
        if (!into.has(k)) into.set(k, { cost: 0, tokens: 0, priced: false, unpriced: false });
        const sum = into.get(k);
        sum.cost += d.cost;
        sum.tokens += d.tokens;
        sum.priced ||= d.priced;
        sum.unpriced ||= d.unpriced;
        if (day < rangeStart) continue;
        if (!models.has(k)) {
          const [agent, model] = k.split("\n");
          models.set(k, { key: k, agent, model, slot: slots.get(k) ?? OTHER, cost: 0, tokens: 0, priced: false, unpriced: false });
        }
        const m = models.get(k);
        m.cost += d.cost;
        m.tokens += d.tokens;
        m.priced ||= d.priced;
        m.unpriced ||= d.unpriced;
      }
    }
  }
  return { daily, models };
}

function chartOf(agent, models, daily, ext, range, today, known, basis, start, marks) {
  const own = [...models.values()].filter((m) => counts(agent, m.agent));
  if (!own.length) return null;
  own.sort((a, b) => slotRank(a.slot) - slotRank(b.slot) || b.cost - a.cost || b.tokens - a.tokens || (a.key < b.key ? -1 : 1));
  const groups = [];
  for (const m of own) {
    const id = m.slot === OTHER ? OTHER : m.key;
    if (!groups.some((g) => g.id === id)) groups.push({ id, slot: m.slot, keys: [] });
    groups.find((g) => g.id === id).keys.push(m.key);
  }
  const lead = ext.length - range.length;
  const whole = ext.map((day) => {
    const out = { cost: 0, tokens: 0, priced: false, unpriced: false };
    for (const [k, d] of daily.get(day) ?? []) {
      if (!counts(agent, k.split("\n")[0])) continue;
      out.cost += d.cost;
      out.tokens += d.tokens;
      out.priced ||= d.priced;
      out.unpriced ||= d.unpriced;
    }
    return out;
  });
  const average = { cost: [], tokens: [] };
  const partial = range.map(() => false);
  range.forEach((day, i) => {
    const j = i + lead;
    const week = whole.slice(j - AVERAGE + 1, j + 1);
    const open = j < AVERAGE - 1 || day >= today || ext[j - AVERAGE + 1] < known;
    average.tokens.push(open ? null : week.reduce((a, d) => a + d.tokens, 0) / AVERAGE);
    const priced = week.some((d) => d.priced);
    const unpriced = week.some((d) => d.unpriced);
    average.cost.push(open || (!priced && unpriced) ? null : week.reduce((a, d) => a + d.cost, 0) / AVERAGE);
    partial[i] = !open && priced && unpriced;
  });
  const from = known > start ? known : start;
  const held = back(range[0], AVERAGE - 1) < from && from <= today ? { from, until: back(from, -(AVERAGE - 1)), reason: known > start ? basis : "read" } : null;
  const days = ext.slice(lead).map((day) => {
    const out = new Map();
    for (const m of own) {
      const d = daily.get(day)?.get(m.key);
      if (d) out.set(m.key, d);
    }
    return out;
  });
  return {
    id: agent ?? "total",
    agent,
    models: own,
    groups,
    days,
    known,
    basis,
    marks,
    held,
    trend: average,
    partial,
    cost: own.reduce((a, m) => a + m.cost, 0),
    tokens: own.reduce((a, m) => a + m.tokens, 0),
    unpriced: own.some((m) => m.unpriced),
  };
}

function readOf(result, agent) {
  const a = result?.agents?.[agent];
  if (!(a?.status === "found" || a?.status === "none") || pendingOf(result)) return "unsure";
  return a.older === true ? "older" : a.older === false ? "none" : "unsure";
}

function recordsOf(firsts, sure, start, range, today) {
  const kept = firsts.filter((f) => f.day || f.read === "older");
  const known = kept.some((f) => f.read === "older") ? start : kept.reduce((a, f) => (a === null || f.day < a ? f.day : a), null);
  const marks = kept.filter((f) => f.read === "none" && f.day > range[0] && f.day <= today)
    .map((f) => ({ day: f.day, machine: f.machine, at: range.indexOf(f.day) }))
    .sort((a, b) => a.at - b.at || ((a.machine ?? "") < (b.machine ?? "") ? -1 : 1));
  return { known: known ?? start, basis: sure ? "record" : "unread", marks };
}

const homeRead = (result, h) => (pendingOf(result) || typeof h.older !== "boolean" ? "unsure" : h.older ? "older" : "none");

function machineFirsts(parts) {
  const on = new Map();
  for (const { key, machine, s, h } of parts) {
    if (!on.has(key)) on.set(key, { machine, day: null, reads: [] });
    const f = on.get(key);
    if (h.first && (!f.day || h.first < f.day)) f.day = h.first;
    f.reads.push(homeRead(s.result, h));
  }
  return [...on.values()].map(({ machine, day, reads }) => ({ machine, day, read: reads.includes("older") ? "older" : reads.includes("unsure") ? "unsure" : "none" }));
}

function accountCharts(sources, owners, unread, ext, range, today, start, slots) {
  const groups = new Map();
  for (const [name, s] of sources) {
    for (const h of s.bundle.homes.values()) {
      const owner = ownerOf(owners, keyOf(name), name, h);
      if (!groups.has(owner.id)) groups.set(owner.id, { owner, parts: [] });
      groups.get(owner.id).parts.push({ key: keyOf(name), machine: name, s, h });
    }
  }
  const charts = [];
  for (const { owner, parts } of groups.values()) {
    const { daily, models } = merged(parts.map((p) => p.h.daily), ext, slots, range[0]);
    const firsts = machineFirsts(parts);
    const sure = firsts.every((f) => f.read !== "unsure") && ![...owner.machines].some((key) => unread.has(key));
    const r = owner.agent === DELETES_RECORDS ? recordsOf(firsts, sure, start, range, today) : { known: start, basis: "record", marks: [] };
    const chart = chartOf(null, models, daily, ext, range, today, r.known, r.basis, start, r.marks);
    if (chart) charts.push({ ...chart, id: owner.id, agent: owner.agent, account: owner.account });
  }
  return charts.sort((a, b) => b.cost - a.cost || b.tokens - a.tokens || (a.id < b.id ? -1 : 1));
}

export function trends(list, days, accounts = []) {
  const owners = ownersOf(accounts);
  const key = `${history.version}|${days}|${JSON.stringify(list)}|${signature(owners)}`;
  if (trendMemo.key === key) return trendMemo.value;
  const sources = list.map((m) => [m.name, history.machines.get(keyOf(m.name))]).filter(([, s]) => s?.result);
  const today = sources.reduce((a, [, s]) => (s.bundle.today > a ? s.bundle.today : a), "");
  let value = { today, days: [], charts: [], accounts: [] };
  if (sources.length) {
    const start = back(today, DAYS - 1);
    const range = Array.from({ length: days }, (_, i) => back(today, days - 1 - i));
    const ext = [...Array.from({ length: AVERAGE - 1 }, (_, i) => back(range[0], AVERAGE - 1 - i)).filter((d) => d >= start), ...range];
    const slots = colorSlots(sources.map(([, s]) => s.bundle.spent));
    const { daily, models } = merged(sources.flatMap(([, s]) => [...s.bundle.homes.values()].map((h) => h.daily)), ext, slots, range[0]);
    const firsts = sources.map(([machine, s]) => ({ machine, day: s.bundle.first[DELETES_RECORDS], read: readOf(s.result, DELETES_RECORDS) }));
    const sure = list.every((m) => readOf(history.machines.get(keyOf(m.name))?.result, DELETES_RECORDS) !== "unsure");
    const claude = recordsOf(firsts, sure, start, range, today);
    const knownOf = (agent) => (agent === null || agent === DELETES_RECORDS ? claude.known : start);
    const marksOf = (agent) => (agent === null || agent === DELETES_RECORDS ? claude.marks : []);
    const charts = [null, ...AGENT_ORDER].map((a) => chartOf(a, models, daily, ext, range, today, knownOf(a), claude.basis, start, marksOf(a))).filter(Boolean);
    const unread = new Set(list.map((m) => keyOf(m.name)).filter((key) => !history.machines.get(key)?.result));
    value = { today, days: range, charts, accounts: accountCharts(sources, owners, unread, ext, range, today, start, slots) };
  }
  trendMemo.key = key;
  trendMemo.value = value;
  return value;
}
