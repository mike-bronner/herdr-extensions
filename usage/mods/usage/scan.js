import { LONG } from "./prices.js";

export const SCAN_TIMEOUT_MS = 300_000;
export const SCAN_BUDGET_S = 240;
export const SCAN_LIMIT_S = 280;
export const COVERED = ["claude", "codex", "opencode"];
export const NOT_COVERED = ["cursor", "copilot", "grok", "kiro", "kimi", "pi"];

export const LAUNCH = [
  `command -v python3 >/dev/null 2>&1 || { echo '{"version":4,"ok":false,"error":"no-python"}'; exit 0; }`,
  `python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 7))' || { echo '{"version":4,"ok":false,"error":"old-python"}'; exit 0; }`,
  `s=$1; shift`,
  `if command -v taskpolicy >/dev/null 2>&1; then exec taskpolicy -c utility python3 -I -c "$s" "$@"; fi`,
  `if command -v ionice >/dev/null 2>&1; then exec ionice -c 3 python3 -I -c "$s" "$@"; fi`,
  `exec python3 -I -c "$s" "$@"`,
].join("\n");

const CODES = new Set(["no-python", "old-python", "busy", "time-up", "bad-arguments"]);
const FIELDS = ["input", "output", "cacheRead", "cacheWrite", "cacheWriteLong", "messages"];

const amount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const name = (v) => typeof v === "string";

function validRow(r) {
  return r && typeof r === "object" && name(r.day) && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && name(r.agent) && name(r.home) && name(r.project) && name(r.model)
    && FIELDS.every((f) => amount(r[f])) && (r.recordedCost === null || amount(r.recordedCost));
}

const validTime = (t) => t && typeof t === "object" && name(t.day) && /^\d{4}-\d{2}-\d{2}$/.test(t.day) && name(t.agent) && name(t.home) && name(t.project) && amount(t.seconds);

const validHome = (h) => h && typeof h === "object" && name(h.agent) && name(h.home) && Array.isArray(h.names) && h.names.every(name) && (h.older === null || typeof h.older === "boolean");

const validAgents = (a) => a && typeof a === "object" && !Array.isArray(a) && Object.values(a).every((s) => s && name(s.status));

export function parseScan(result) {
  if (result.code !== 0) return { ok: false, code: "exit", detail: result.code };
  let out;
  try {
    out = JSON.parse(result.stdout.trim().split("\n").pop());
  } catch {
    return { ok: false, code: "no-output" };
  }
  if (!out || out.version !== 4) return { ok: false, code: "unknown-form" };
  if (out.ok !== true) return { ok: false, code: CODES.has(out.error) ? out.error : "unknown-form" };
  return checked(out) ?? { ok: false, code: "unknown-form" };
}

const pick = (from, keys, keep) => Object.fromEntries(keys.filter((k) => keep(from?.[k])).map((k) => [k, from[k]]));
const AGENT_FIELDS = ["status", "error", "files", "unreadable", "older"];
const STATS = ["filesRead", "bytesRead", "pending", "ms"];
const ROW = ["day", "agent", "home", "project", "model", ...FIELDS, "recordedCost"];

function agentOf(a) {
  const out = pick(a, AGENT_FIELDS, (v) => typeof v === "string" || typeof v === "boolean" || amount(v));
  if (Array.isArray(a.paths)) out.paths = a.paths.filter(name);
  return out;
}

export function checked(out) {
  if (!out || !Array.isArray(out.rows) || !out.rows.every(validRow) || !Array.isArray(out.time) || !out.time.every(validTime) || !validAgents(out.agents)
    || !Array.isArray(out.homes) || !out.homes.every(validHome)) return null;
  return {
    ok: true,
    host: name(out.host) ? out.host : null,
    since: name(out.since) ? out.since : null,
    complete: out.complete === true,
    agents: Object.fromEntries(Object.entries(out.agents).filter(([k]) => k !== "__proto__").map(([k, a]) => [k, agentOf(a)])),
    homes: out.homes.map((h) => ({ agent: h.agent, home: h.home, names: [...h.names], older: h.older })),
    rows: out.rows.map((r) => pick(r, ROW, () => true)),
    time: out.time.map((t) => ({ day: t.day, agent: t.agent, home: t.home, project: t.project, seconds: t.seconds })),
    stats: pick(out.stats, STATS, amount),
  };
}

export const scanArgs = (script, since, budget = SCAN_BUDGET_S) => ["-c", LAUNCH, "scan", script, "--since", since, "--budget", String(budget), "--limit", String(SCAN_LIMIT_S), "--long", JSON.stringify(LONG)];

export async function runScan({ exec, script, on = null, since, budget = SCAN_BUDGET_S }) {
  if (!script) return { ok: false, code: "no-script" };
  try {
    return parseScan(await exec("/bin/sh", scanArgs(script, since, budget), { on, timeout: SCAN_TIMEOUT_MS }));
  } catch (e) {
    return { ok: false, code: "unreachable", detail: e?.message ?? String(e) };
  }
}
