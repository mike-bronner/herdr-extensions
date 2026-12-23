export const SCAN_TIMEOUT_MS = 300_000;
export const SCAN_BUDGET_S = 240;
export const COVERED = ["claude", "codex", "opencode"];
export const NOT_COVERED = ["cursor", "copilot", "grok", "kiro", "kimi", "pi"];

export const LAUNCH = [
  `command -v python3 >/dev/null 2>&1 || { echo '{"version":1,"ok":false,"error":"no-python"}'; exit 0; }`,
  `python3 -c 'import sys; sys.exit(sys.version_info < (3, 7))' || { echo '{"version":1,"ok":false,"error":"old-python"}'; exit 0; }`,
  `s=$1; shift`,
  `if command -v taskpolicy >/dev/null 2>&1; then exec taskpolicy -c utility python3 -c "$s" "$@"; fi`,
  `if command -v ionice >/dev/null 2>&1; then exec ionice -c 3 python3 -c "$s" "$@"; fi`,
  `exec python3 -c "$s" "$@"`,
].join("\n");

const REASONS = {
  "no-python": "Python 3 is not installed on this machine, so its usage history cannot be read",
  "old-python": "This machine's Python 3 is older than 3.7, so its usage history cannot be read",
  busy: "Another usage scan is running on this machine",
  "bad-arguments": "The mod asked the scan for a range it does not know",
};
const FIELDS = ["input", "output", "cacheRead", "cacheWrite", "cacheWriteLong", "seconds", "messages"];
const UNKNOWN = "The scan answered in a form the mod does not know";

const amount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const name = (v) => typeof v === "string";

function validRow(r) {
  return r && typeof r === "object" && name(r.day) && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && name(r.agent) && name(r.project) && name(r.model)
    && FIELDS.every((f) => amount(r[f])) && (r.recordedCost === null || amount(r.recordedCost));
}

export function parseScan(result) {
  if (result.code !== 0) return { ok: false, error: `The usage scan exited with code ${result.code}` };
  let out;
  try {
    out = JSON.parse(result.stdout.trim().split("\n").pop());
  } catch {
    return { ok: false, error: "The usage scan returned no figures" };
  }
  if (!out || out.version !== 1) return { ok: false, error: UNKNOWN };
  if (out.ok !== true) return { ok: false, error: REASONS[out.error] ?? UNKNOWN };
  if (!Array.isArray(out.rows) || !out.rows.every(validRow) || !out.agents || typeof out.agents !== "object") return { ok: false, error: UNKNOWN };
  return { ok: true, host: out.host, since: out.since, complete: out.complete === true, agents: out.agents, rows: out.rows, stats: out.stats };
}

export async function runScan({ exec, script, on = null, since, budget = SCAN_BUDGET_S }) {
  if (!script) return { ok: false, error: "The scan script is missing from the mod's folder" };
  try {
    return parseScan(await exec("/bin/sh", ["-c", LAUNCH, "scan", script, "--since", since, "--budget", String(budget)], { on, timeout: SCAN_TIMEOUT_MS }));
  } catch (e) {
    return { ok: false, error: `Could not run the usage scan: ${e?.message ?? String(e)}` };
  }
}
