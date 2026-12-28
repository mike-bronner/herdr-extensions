import { home, readTextFile, writeTextFile, exec } from "herdr";
import { checked } from "./scan.js";
import { savedAccount, hashOf, PROBE_TIMEOUT_MS, TICK_MS } from "./usage.js";
import { history, adopt } from "./history.js";

export const VERSION = 1;
export const SAVED = "saved.json";
export const LIMIT_BYTES = 1_000_000;
export const HEARD_MS = 2 * 60_000;
export const ALIVE_MS = 5 * 60_000;
const SKEW_MS = 60_000;
export const SAVE = [
  "umask 077",
  "d=$1",
  "shift",
  'mkdir -p "$d" && chmod 700 "$d" || { [ "$#" -gt 0 ] && rm -f "$1"; exit 1; }',
  '[ "$#" -eq 0 ] && exit 0',
  '[ "$#" -eq 1 ] && { rm -f "$1"; exit 0; }',
  'chmod 600 "$1" && mv -f "$1" "$2" || { rm -f "$1"; exit 1; }',
].join("\n");

const table = () => Object.create(null);
export const ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
export const saved = { limits: table(), blocks: table(), own: null, written: 0 };
export const restored = new Set();
export const onDisk = new Map();
export const dropped = new Set();

export const folder = () => `${home()}/.cache/herdr-usage`;

export const resultName = (key) => `history-${hashOf(key)}.json`;

export function bytes(text) {
  let n = text.length;
  for (const c of text) if (c > "\x7f") n += c > "\u07ff" ? 2 : 1;
  return n;
}

const time = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const stamp = (v, now) => time(v) && v <= now + SKEW_MS;
const maybe = (v, now) => v === null || v === undefined || stamp(v, now);
const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const words = (v) => v === null || v === undefined || typeof v === "string";
const safe = (key) => key !== "__proto__";

export function readMachine(s, now) {
  if (!record(s) || !Array.isArray(s.accounts) || !maybe(s.at, now) || !maybe(s.attempt, now) || !maybe(s.answered, now) || !words(s.error) || !words(s.host)) return null;
  if (s.wait !== undefined && s.wait !== null && !time(s.wait)) return null;
  const accounts = s.accounts.map(savedAccount);
  if (accounts.includes(null)) return null;
  return { accounts, at: s.at ?? undefined, attempt: s.attempt ?? undefined, answered: s.answered ?? undefined, error: s.error ?? null, host: s.host ?? null, wait: s.wait ?? undefined, busy: s.busy === true };
}

const readState = (s, now) => (record(s) && time(s.finished) && stamp(s.changed, now) && maybe(s.busy, now) && maybe(s.blocked, now) && maybe(s.read, now)
  && (s.error === null || (record(s.error) && typeof s.error.code === "string"))
  ? { busy: s.busy ?? null, blocked: s.blocked ?? null, error: s.error, finished: s.finished, read: s.read ?? null, changed: s.changed }
  : null);

function entries(value, read, now) {
  const out = table();
  if (!record(value)) return out;
  for (const [key, s] of Object.entries(value)) {
    const v = safe(key) ? read(s, now) : null;
    if (v) out[key] = v;
  }
  return out;
}

async function readJson(path) {
  try {
    const text = await readTextFile(path);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

export function parseSaved(file, now) {
  if (!record(file) || file.version !== VERSION || !stamp(file.written, now)) return null;
  return {
    written: file.written,
    blocks: entries(file.blocks, (t) => (stamp(t, now) ? t : null), now),
    limits: entries(file.limits, readMachine, now),
    history: entries(file.history, readState, now),
  };
}

const FIELDS = ["input", "output", "cacheRead", "cacheWrite", "cacheWriteLong", "messages", "recordedCost"];

export function encode(result) {
  const projects = [...new Set([...result.rows.map((r) => r.project), ...result.time.map((t) => t.project)])];
  const models = [...new Set(result.rows.map((r) => r.model))];
  const folders = [...new Set([...result.rows.map((r) => r.home), ...result.time.map((t) => t.home)])];
  const p = new Map(projects.map((x, i) => [x, i]));
  const m = new Map(models.map((x, i) => [x, i]));
  const h = new Map(folders.map((x, i) => [x, i]));
  return {
    host: result.host ?? null,
    since: result.since ?? null,
    complete: result.complete === true,
    agents: result.agents,
    stats: result.stats ?? null,
    homes: result.homes,
    projects,
    models,
    folders,
    rows: result.rows.map((r) => [r.day, r.agent, p.get(r.project), m.get(r.model), ...FIELDS.map((f) => r[f]), h.get(r.home)]),
    time: result.time.map((t) => [t.day, t.agent, p.get(t.project), t.seconds, h.get(t.home)]),
  };
}

export function decode(data) {
  if (!record(data) || ![data.projects, data.models, data.folders, data.rows, data.time].every(Array.isArray)) return null;
  const row = (r) => (Array.isArray(r) && r.length === 5 + FIELDS.length
    ? { day: r[0], agent: r[1], home: data.folders[r[4 + FIELDS.length]], project: data.projects[r[2]], model: data.models[r[3]], ...Object.fromEntries(FIELDS.map((f, i) => [f, r[4 + i]])) }
    : null);
  const spent = (t) => (Array.isArray(t) && t.length === 5 ? { day: t[0], agent: t[1], home: data.folders[t[4]], project: data.projects[t[2]], seconds: t[3] } : null);
  return checked({ ...data, rows: data.rows.map(row), time: data.time.map(spent) });
}

export function parseResult(file, key, now) {
  if (!record(file) || file.version !== VERSION || file.key !== key || !stamp(file.read, now)) return null;
  const result = decode(file.result);
  return result && { result, read: file.read };
}

const fresher = (x, y) => (x.at ?? 0) - (y.at ?? 0) || (x.attempt ?? 0) - (y.attempt ?? 0);

const later = (x, y) => fresher(x, y) >= 0;
const newerFigures = (x, y) => (x.at ?? 0) > (y.at ?? 0);

export function keep(limits, wins = null) {
  for (const [key, s] of Object.entries(limits)) {
    if (!safe(key) || (wins && dropped.has(key))) continue;
    if (!wins) dropped.delete(key);
    if (!saved.limits[key] || (wins ?? later)(s, saved.limits[key])) saved.limits[key] = s;
  }
}

export function heard(now) {
  saved.own = now;
  saved.blocks[ID] = now;
  saved.written = now;
}

export function leave(now) {
  saved.own = null;
  delete saved.blocks[ID];
  saved.written = now;
}

export const alive = (now) => Object.values(saved.blocks).some((t) => now - t < ALIVE_MS);

export function trusted(now) {
  const live = alive(now);
  const out = table();
  for (const [key, s] of Object.entries(saved.limits)) out[key] = s.busy && !(live && now - (s.attempt ?? 0) < PROBE_TIMEOUT_MS + TICK_MS) ? { ...s, busy: false } : s;
  return out;
}

export function forgetMachine(key) {
  delete saved.limits[key];
  onDisk.delete(key);
  dropped.add(key);
}

function take(data, wins) {
  keep(data.limits, wins);
  saved.blocks = Object.assign(table(), data.blocks);
  if (saved.own !== null) saved.blocks[ID] = saved.own;
  else delete saved.blocks[ID];
  history.heard = Math.max(0, ...Object.values(saved.blocks));
}

const readSaved = async (now) => parseSaved(await readJson(`${folder()}/${SAVED}`), now);

export async function restore(keys, now, idle) {
  const data = await readSaved(now);
  if (data) take(data, later);
  for (const key of keys) {
    const status = data?.history[key];
    if (status) {
      const s = history.machines.get(key);
      const kept = status.read !== null && status.read !== s?.read ? parseResult(await readJson(`${folder()}/${resultName(key)}`), key, now) : null;
      adopt(key, status, kept, now, idle);
      if (idle && kept) onDisk.set(key, kept.read);
    }
    if (idle) restored.add(key);
  }
}

export function snapshot(theirs = table()) {
  const status = {};
  for (const [key, s] of history.machines) {
    status[key] = { busy: s.busy ?? null, error: s.error ?? null, blocked: s.blocked ?? null, finished: s.finished ?? 0, read: onDisk.get(key) ?? null, changed: s.changed ?? 0 };
  }
  for (const [key, s] of Object.entries(theirs)) if (!dropped.has(key) && !(status[key]?.changed >= s.changed)) status[key] = s;
  return JSON.stringify({ version: VERSION, written: saved.written, blocks: saved.blocks, limits: saved.limits, history: status });
}

async function write(name, text) {
  if (text === null || bytes(text) > LIMIT_BYTES) return false;
  const dir = folder();
  const path = `${dir}/${name}`;
  const draft = `${path}.${Date.now().toString(36)}${Math.random().toString(36).slice(2)}.tmp`;
  let drafted = false;
  try {
    if ((await exec("/bin/sh", ["-c", SAVE, "usage-save", dir])).code !== 0) return false;
    await writeTextFile(draft, text, null);
    drafted = true;
    return (await exec("/bin/sh", ["-c", SAVE, "usage-save", dir, draft, path])).code === 0;
  } catch {
    if (drafted) await exec("/bin/sh", ["-c", SAVE, "usage-save", dir, draft]).catch(() => null);
    return false;
  }
}

async function remove(name) {
  const dir = folder();
  try {
    return (await exec("/bin/sh", ["-c", SAVE, "usage-save", dir, `${dir}/${name}`])).code === 0;
  } catch {
    return false;
  }
}

const chains = new Map();

function chain(name, step) {
  const next = (chains.get(name) ?? Promise.resolve()).then(step).catch(() => false);
  chains.set(name, next);
  return next;
}

export const queue = (name, make) => chain(name, () => write(name, make()));

export const saveSaved = () => chain(SAVED, async () => {
  const data = await readSaved(Date.now());
  if (data) take(data, newerFigures);
  return write(SAVED, snapshot(data?.history));
});

export function saveResult(key) {
  return chain(resultName(key), async () => {
    const s = history.machines.get(key);
    if (!s?.result) return false;
    const read = s.read;
    const ok = await write(resultName(key), JSON.stringify({ version: VERSION, key, read, result: encode(s.result) }));
    if (ok) onDisk.set(key, read);
    return ok;
  });
}

export const dropResult = (key) => chain(resultName(key), () => remove(resultName(key)));

export const settled = () => Promise.all(chains.values());
