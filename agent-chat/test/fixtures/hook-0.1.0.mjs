import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const PROTOCOL = 1;
const STALE_MS = 1500;
const SKEW_MS = 250;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

export function panelState(root, terminal, id, now) {
  let names;
  try {
    names = readdirSync(join(root, "panels", terminal));
  } catch {
    return "none";
  }
  const beats = names.filter((name) => name.endsWith(".json")).map((name) => readJson(join(root, "panels", terminal, name)));
  const at = now ?? Date.now();
  const fresh = beats.filter((beat) => beat?.protocol === PROTOCOL && beat.terminal === terminal && Number.isFinite(beat.at) && at - beat.at >= -SKEW_MS && at - beat.at <= STALE_MS);
  if (fresh.some((beat) => Array.isArray(beat.showing) && beat.showing.includes(id))) return "showing";
  return fresh.length ? "alive" : "none";
}
