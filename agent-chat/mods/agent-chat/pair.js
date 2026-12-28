export const HOSTED_KEY = "agent-chat.hosted";
export const SWITCH_KEY = "agent-chat.switch";
export const TAKEOVER_KEY = "agent-chat.takeover";
export const TAKING_KEY = "agent-chat.taking";
export const DECLINED_KEY = "agent-chat.declined";
export const SWITCH_MS = 10000;
export const SWITCHING_MS = 120000;
export const SWITCH_LABEL = "agent-chat.terminal";
export const HANDBACK_MS = 1000;
export const PROBE_MS = 5000;

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

const chatIds = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export function newChat(before, after) {
  const old = chatIds(before);
  const added = [...chatIds(after)].filter((pane) => !old.has(pane));
  return added.length === 1 ? added[0] : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});

export function hostedOf(record, pane) {
  const entry = recordOf(record)[pane];
  return UUID.test(entry?.session ?? "") ? entry.session : null;
}

export const SESSION_LABEL = "agent-chat.session";
export const SEEN_LABEL = "herdr.seen";

export function chatHost(terminals, session) {
  if (!UUID.test(session ?? "")) return null;
  return listOf(terminals).find((entry) => entry.state === "live" && entry.labels?.[SESSION_LABEL] === session) ?? null;
}

export const unseenTurn = (host) => (Number.isInteger(host?.turn) && host.turn > 0 && host.labels?.[SEEN_LABEL] !== String(host.turn) ? host.turn : null);

export function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return unseenTurn(host) === null ? "idle" : "done";
}

export function withSwitch(record, pane, session, now) {
  const fresh = Object.entries(recordOf(record)).filter(([id, entry]) => id !== pane && UUID.test(entry?.session ?? "") && Number.isFinite(entry.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS);
  return { ...Object.fromEntries(fresh), [pane]: { session, at: now } };
}

export function withTakeover(record, token, { terminal, pane, chat, machine, cwd, auto = false, fill = false }, now) {
  const fresh = Object.entries(recordOf(record)).filter(([id, entry]) => id !== token && UUID.test(id) && Number.isFinite(entry?.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS);
  return { ...Object.fromEntries(fresh), [token]: { terminal, pane, chat, machine, cwd, ...(auto ? { auto: true, fill } : {}), at: now } };
}

const taking = (record, now) => Object.fromEntries(Object.entries(recordOf(record)).filter(([terminal, at]) => terminal !== "" && Number.isFinite(at) && now - at >= 0 && now - at < SWITCHING_MS));
export const takingNow = (record, terminal, now) => Object.hasOwn(taking(record, now), terminal);
export const withTaking = (record, terminal, now) => ({ ...taking(record, now), [terminal]: now });
export const withoutTaking = (record, terminal, now) => Object.fromEntries(Object.entries(taking(record, now)).filter(([id]) => id !== terminal));

const text = (value) => typeof value === "string" && value !== "";
const switchMade = (entry) => UUID.test(entry.labels?.[SWITCH_LABEL] ?? "") || (Array.isArray(entry.argv) && entry.argv[0] === "/bin/sh" && entry.argv[3] === "sh" && UUID.test(entry.argv[5] ?? ""));

function agentOf(entry) {
  if (text(entry.report?.app)) return entry.report.app;
  const program = entry.program;
  return (program?.shell === true || program?.agent === true) && text(program.key) ? program.key : null;
}

export function claudeIn(terminals, terminal) {
  const entry = text(terminal) ? listOf(terminals).find((item) => item.address === terminal) : null;
  if (!entry || (typeof entry.state === "string" && entry.state !== "live") || !switchMade(entry)) return null;
  const agent = agentOf(entry);
  return agent ? (/claude/i.test(agent) ? "running" : "gone") : "unknown";
}

export function handback(seen, state) {
  if (state === "running") return { seen: "claude", fire: false };
  if (state === "gone" && seen === "claude") return { seen: false, fire: true };
  return { seen: state === null ? false : seen, fire: false };
}

export function lineback(seen, state) {
  if (state === "running") return { seen: seen || "line", fire: false, settled: false };
  if (state === "gone") return { seen: false, fire: Boolean(seen), settled: true };
  return { seen, fire: false, settled: false };
}

function parsed(raw) {
  try {
    return recordOf(JSON.parse(raw));
  } catch {
    return {};
  }
}

const lineArgv = (argv) => argv[0] === "/bin/sh" && argv[1] === "-c" && argv[3] === "sh" && UUID.test(argv[5] ?? "");

export function lineIn(result) {
  const core = result?.code === 0 ? parsed(result.stdout) : {};
  const argv = core.state === "live" ? core.foreground?.argv : null;
  if (!Array.isArray(argv) || argv.length === 0) return "unknown";
  return lineArgv(argv) ? "running" : "gone";
}
