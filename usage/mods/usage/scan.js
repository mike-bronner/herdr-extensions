import { LONG } from "./prices.js";

export const SCAN_TIMEOUT_MS = 300_000;
export const SCAN_BUDGET_S = 240;
export const SCAN_LIMIT_S = 280;
export const COVERED = ["claude", "codex", "opencode"];
export const NOT_COVERED = ["cursor", "copilot", "grok", "kiro", "kimi", "pi"];

export const LAUNCH = [
  `command -v python3 >/dev/null 2>&1 || { echo '{"version":3,"ok":false,"error":"no-python"}'; exit 0; }`,
  `python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 7))' || { echo '{"version":3,"ok":false,"error":"old-python"}'; exit 0; }`,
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
  return r && typeof r === "object" && name(r.day) && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && name(r.agent) && name(r.project) && name(r.model)
    && FIELDS.every((f) => amount(r[f])) && (r.recordedCost === null || amount(r.recordedCost));
}

const validTime = (t) => t && typeof t === "object" && name(t.day) && /^\d{4}-\d{2}-\d{2}$/.test(t.day) && name(t.agent) && name(t.project) && amount(t.seconds);

const validAgents = (a) => a && typeof a === "object" && !Array.isArray(a) && Object.values(a).every((s) => s && name(s.status));

export function parseScan(result) {
  if (result.code !== 0) return { ok: false, code: "exit", detail: result.code };
  let out;
  try {
    out = JSON.parse(result.stdout.trim().split("\n").pop());
  } catch {
    return { ok: false, code: "no-output" };
  }
  if (!out || out.version !== 3) return { ok: false, code: "unknown-form" };
  if (out.ok !== true) return { ok: false, code: CODES.has(out.error) ? out.error : "unknown-form" };
  if (!Array.isArray(out.rows) || !out.rows.every(validRow) || !Array.isArray(out.time) || !out.time.every(validTime) || !validAgents(out.agents)) return { ok: false, code: "unknown-form" };
  return { ok: true, host: out.host, since: out.since, complete: out.complete === true, agents: out.agents, rows: out.rows, time: out.time, stats: out.stats };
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
