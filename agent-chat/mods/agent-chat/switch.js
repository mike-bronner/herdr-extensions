import { installText } from "./install.js";
import { UUID, absolute, listSessions, readSessions } from "./launch.js";
import { EXIT_WAIT_MS, SWITCH_LABEL, claudeSession, claudeState, continueText, exitClaude, shellStays, startOf, switchLabel, transcriptAccount } from "./continue.js";

export const HOSTED_KEY = "agent-chat.hosted";
export const SWITCH_KEY = "agent-chat.switch";
export const RESUME_KEY = "agent-chat.resume";
export const SWITCHING_KEY = "agent-chat.switching";
export const TAKEOVER_KEY = "agent-chat.takeover";
export const TAKING_KEY = "agent-chat.taking";
export const DECLINED_KEY = "agent-chat.declined";
export const SWITCH_MS = 10000;
export const SWITCHING_MS = 120000;
export const END_WAIT_MS = 30000;
export const GONE_MS = 5000;
const GONE_LINE = 'if kill -0 "$1" 2>/dev/null; then echo alive; else echo gone; fi';
export const SHOW_WAIT_MS = 10000;
export const CLAUDE_WAIT_MS = 20000;
export const TAKEN_STEP_MS = 1000;
export const SWITCH_STEP_MS = 50;
export const SWITCH_CHARS = 500;
export const HELD_WAIT_MS = 5000;
export const HELD_STEP_MS = 250;
export const TAKING_LINGER_MS = 3000;

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const said = (error) => String(error?.message ?? error);
const cut = (text) => String(text ?? "").trim().slice(-SWITCH_CHARS) || null;

function parse(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

const hostedEntry = (entry) => UUID.test(entry?.session ?? "") && (entry.machine === null || (typeof entry.machine === "string" && entry.machine !== ""));

const chatPanes = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export function withHosted(value, panes, pane, session, machine, takeover = null) {
  const live = chatPanes(panes);
  const kept = Object.entries(recordOf(value)).filter(([id, entry]) => id !== pane && live.has(id) && hostedEntry(entry));
  return { ...Object.fromEntries(kept), [pane]: { session, machine, ...(takeover ? { takeover } : {}) } };
}

export function selfHosted(value, panes, pane, session, machine, takeover = null) {
  return chatPanes(panes).has(pane) && !hostedEntry(recordOf(value)[pane]) ? withHosted(value, panes, pane, session, machine, takeover) : null;
}

export function tookOver(value, panes, takeover) {
  const live = chatPanes(panes);
  const found = Object.entries(recordOf(value)).find(([id, entry]) => live.has(id) && hostedEntry(entry) && entry.takeover === takeover);
  return found ? { pane: found[0], id: found[1].session, machine: found[1].machine } : null;
}

const text = (value) => typeof value === "string" && value !== "";
const textOrNull = (value) => value === null || text(value);
const takeoverEntry = (entry, now) => text(entry?.terminal) && text(entry.pane) && text(entry.chat) && textOrNull(entry.machine) && textOrNull(entry.cwd)
  && Number.isFinite(entry.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS;

export function takeTakeover(value, token, now) {
  const fresh = Object.entries(recordOf(value)).filter(([id, entry]) => UUID.test(id) && takeoverEntry(entry, now));
  const mine = fresh.find(([id]) => id === token);
  if (!mine) return { entry: null, rest: Object.fromEntries(fresh) };
  const { terminal, pane, chat, machine, cwd, auto, fill } = mine[1];
  return { entry: { terminal, pane, chat, machine, cwd, auto: auto === true, fill: auto === true && fill === true }, rest: Object.fromEntries(fresh.filter((item) => item !== mine)) };
}

const switchEntry = (entry, now) => UUID.test(entry?.session ?? "") && Number.isFinite(entry.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS;

export function takeSwitch(value, pane, session, now) {
  const fresh = Object.entries(recordOf(value)).filter(([, entry]) => switchEntry(entry, now));
  const mine = fresh.find(([id, entry]) => id === pane && entry.session === session);
  return { pane: mine ? pane : null, rest: Object.fromEntries(fresh.filter((item) => item !== mine)) };
}

const busy = (value, now) => Object.fromEntries(Object.entries(recordOf(value)).filter(([id, at]) => UUID.test(id) && Number.isFinite(at) && now - at >= 0 && now - at < SWITCHING_MS));
export const switchingNow = (value, session, now) => Object.hasOwn(busy(value, now), session);
export const withSwitching = (value, session, now) => ({ ...busy(value, now), [session]: now });
export const withoutSwitching = (value, session, now) => Object.fromEntries(Object.entries(busy(value, now)).filter(([id]) => id !== session));

const taking = (value, now) => Object.fromEntries(Object.entries(recordOf(value)).filter(([terminal, at]) => terminal !== "" && Number.isFinite(at) && now - at >= 0 && now - at < SWITCHING_MS));
export const withoutTaking = (value, terminal, now) => Object.fromEntries(Object.entries(taking(value, now)).filter(([id]) => id !== terminal));
export const retaking = (value, terminal, now) => (now - taking(value, now)[terminal] < SWITCH_MS ? null : { ...taking(value, now), [terminal]: now });

export function hostedPane(value, panes, session) {
  const live = new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));
  const mine = Object.entries(recordOf(value)).filter(([id, entry]) => live.has(id) && entry?.session === session);
  return mine.length === 1 ? mine[0][0] : null;
}

export function tabOf(panes, spaces, pane, machine) {
  const me = listOf(panes).find((p) => p.pane === pane);
  const space = me && listOf(spaces).find((item) => listOf(item.tabs).some((tab) => tab.id === me.tab));
  return space && (space.machine ?? null) === machine ? me.tab : null;
}

const CONFIG_VAR = "AGENT_CHAT_CLAUDE_CONFIG_DIR";

export function claudeLine(id, flag = "--resume") {
  const resume = id ? ` ${flag} ${id}` : "";
  return `cd "$1" || exit; while [ -n "$3" ] && kill -0 "$3" 2>/dev/null; do sleep 0.05; done; s="\${SHELL:-/bin/sh}"; c=claude; if [ -n "$4" ]; then export ${CONFIG_VAR}="$4"; c='env CLAUDE_CONFIG_DIR="$${CONFIG_VAR}" claude'; fi; "$s" -l -c "$c${resume}"; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then if [ -n "$4" ]; then CLAUDE_CONFIG_DIR="$4" "$HOME/.local/bin/claude"${resume}; else "$HOME/.local/bin/claude"${resume}; fi; fi; exec "$s" -l`;
}

export const splitArgs = ({ id, resume = true, pane, cwd, pid = null, configDir = null }) => ({ direction: "right", pane, argv: ["/bin/sh", "-c", claudeLine(id, resume ? "--resume" : "--session-id"), "sh", cwd, id, pid === null ? "" : String(pid), absolute(configDir) ? configDir : ""] });
export const hostPid = (pid) => Number.isInteger(pid) && pid > 1;

export async function hostGone(pid, machine, exec) {
  if (!hostPid(pid)) return false;
  const probed = await Promise.resolve().then(() => exec("/bin/sh", ["-c", GONE_LINE, "sh", String(pid)], { on: machine, timeout: GONE_MS })).catch(() => null);
  return probed?.code === 0 && String(probed.stdout ?? "").trim() === "gone";
}

const liveTerminal = (entry) => typeof entry.state !== "string" || entry.state === "live";
const marked = (argv, id) => Array.isArray(argv) && argv[0] === "/bin/sh" && argv[3] === "sh" && argv[5] === id;

const sessionTerminals = (terminals, id) => listOf(terminals).filter((entry) => liveTerminal(entry) && typeof entry.address === "string" && (entry.labels?.[SWITCH_LABEL] === id || marked(entry.argv, id)));

export async function switchTerminal(terminals, id, hc) {
  for (const entry of sessionTerminals(terminals, id)) {
    if ((await claudeState(terminals, entry.address, hc)) !== "gone") return entry.address;
  }
  return null;
}
export const labelArgs = (terminal, id) => ["label", "--json", terminal, `${SWITCH_LABEL}=${id}`];
export const killArgs = (terminal) => ["kill", "--json", terminal];

export const onMachine = (address, machine) => (machine ? address.startsWith(`${machine}/`) : !address.includes("/"));
const hcSaid = (result) => parse(result?.stdout)?.error?.message ?? parse(result?.stderr)?.error?.message ?? (result?.stderr || result?.stdout);
const hcRun = (io, args) => Promise.resolve().then(() => io.hc(args)).catch((error) => ({ code: null, stderr: said(error) }));

async function waitFor(check, ms, io) {
  const until = io.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (io.now() >= until) return null;
    await io.sleep(SWITCH_STEP_MS);
  }
}

const later = (after, before) => Number.isFinite(after) && Number.isFinite(before) && after > before;
export const tookSession = (before, after) => before != null && Boolean(after) && (before === false || later(after.at, before.at) || (before.held === false && after.held === true));

async function claudeConfirmed({ address, id, machine, cwd, configDir, hostOf, io }) {
  let host;
  let base;
  let due = 0;
  const entryOf = async () => {
    if (host === undefined) host = await Promise.resolve().then(hostOf).catch(() => null);
    const read = absolute(host) ? await readSessions({ machine, host, io, cwd, configDir }) : null;
    return read ? read.sessions.find((entry) => entry.id === id) ?? false : null;
  };
  const took = async () => {
    if (base == null) return false;
    const after = await entryOf();
    due = io.now() + TAKEN_STEP_MS;
    return tookSession(base, after);
  };
  const confirmed = async () => {
    if ((await claudeState(io.terminals(), address, io.hc)) === "running") return true;
    if (base !== undefined) return io.now() >= due && took();
    base = await entryOf();
    due = io.now() + TAKEN_STEP_MS;
    return false;
  };
  return Boolean((await waitFor(confirmed, CLAUDE_WAIT_MS, io)) || (await took()));
}

export async function switchToTerminal({ id, machine = null, pane, chat, io }) {
  if (!UUID.test(id ?? "")) return { failure: "session" };
  const tab = tabOf(io.panes(), io.spaces(), pane, machine);
  if (!tab) return { failure: "pane" };
  const held = await switchTerminal(io.terminals(), id, io.hc);
  if (held) return { failure: "terminal", address: held };
  const ended = chat.end();
  if (ended && !["ended", "missing"].includes(ended.kind)) return { failure: "host" };
  const host = chat.host();
  const cwd = chat.folder();
  if (!host) return { failure: "attaching" };
  if (!absolute(cwd)) return { failure: "folder" };
  const pid = ended ? null : chat.pid();
  if (!ended && !hostPid(pid)) return { failure: "host" };
  const read = await readSessions({ machine, host, io, cwd });
  if (!read) return { failure: "sessions", cwd };
  const saved = read.sessions.find((entry) => entry.id === id);
  const recorded = chat.configDir();
  const configDir = absolute(recorded) ? recorded : read.configDir;
  if (ended && saved?.alive) return { failure: "alive" };
  const shown = listOf(io.panes()).filter((p) => p.tab === tab);
  const zoomed = Boolean(shown.find((p) => p.pane === pane)?.zoomed);
  const covered = zoomed || shown.length === 1;
  const before = new Set(listOf(io.panes()).map((p) => p.pane));
  const known = new Set(listOf(io.terminals()).map((entry) => entry.address));
  try {
    io.run("pane.split", splitArgs({ id, resume: Boolean(saved), pane, cwd, pid, configDir }));
  } catch (error) {
    return { failure: "split", reason: cut(said(error)) };
  }
  const opened = await waitFor(() => {
    const fresh = listOf(io.panes()).filter((p) => p.tab === tab && !before.has(p.pane));
    return fresh.length === 1 && typeof fresh[0].terminal === "string" && fresh[0].terminal !== "" ? fresh[0] : null;
  }, SHOW_WAIT_MS, io);
  const end = async (outcome, address) => {
    const killed = onMachine(address, machine) ? await hcRun(io, killArgs(address)) : null;
    return { ...outcome, address, ended: killed?.code === 0 };
  };
  if (!opened) {
    const late = sessionTerminals(io.terminals(), id).find((entry) => !known.has(entry.address))?.address;
    return late ? end({ failure: "shown" }, late) : { failure: "shown" };
  }
  const zoomedOf = (target) => Boolean(listOf(io.panes()).find((p) => p.pane === target)?.zoomed);
  const tryRun = (name, args) => {
    try {
      io.run(name, args);
      return true;
    } catch {
      return false;
    }
  };
  if (!covered) tryRun("pane.swap", { pane: opened.pane, target: pane });
  if (covered && !zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
  const address = opened.terminal;
  const kept = async () => {
    const away = !onMachine(address, machine);
    const labelled = away ? null : await hcRun(io, labelArgs(address, id));
    const label = away ? { away: true } : labelled?.code === 0 ? {} : { label: cut(hcSaid(labelled)) ?? "" };
    if (!ended) {
      const failed = await chat.stop();
      const gone = async () => Boolean(chat.end()) || (await Promise.resolve().then(() => chat.gone?.()).catch(() => false)) === true;
      if (failed && !(await gone())) return { ...label, note: "stop", reason: failed };
      if (!(await waitFor(gone, END_WAIT_MS, io))) return { ...label, note: "running" };
      const end = chat.end();
      if (end && !["ended", "missing"].includes(end.kind)) return { ...label, note: "host" };
    }
    if (!(await claudeConfirmed({ address, id, machine, cwd, configDir, hostOf: () => host, io }))) return { ...label, note: "claude" };
    return label;
  };
  const noted = await kept();
  try {
    io.run("pane.close", { pane });
  } catch (error) {
    if (zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
    return { ...noted, failure: "close", reason: cut(said(error)) };
  }
  if (!zoomed && zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
  return { address, ...noted };
}

const where = (machine) => machine ?? "this computer";
const waits = (address) => `Terminal ${address} stays, and its Claude Code starts once the host's process ends.`;

function noteOf(outcome, machine) {
  const why = outcome.reason ? `: ${outcome.reason}` : "";
  if (outcome.note === "stop") return `The stop command did not reach the host${why}. ${waits(outcome.address)}`;
  if (outcome.note === "running") return `The host did not end within ${END_WAIT_MS / 1000} s. ${waits(outcome.address)}`;
  if (outcome.note === "host") return `The chat cannot tell whether its host has ended. ${waits(outcome.address)}`;
  if (outcome.note === "claude") return `The chat could not confirm within ${CLAUDE_WAIT_MS / 1000} s that Claude Code runs in terminal ${outcome.address}. Check the terminal.`;
  return null;
}

export function switchNote(outcome, machine) {
  const away = outcome.away ? `Herdr named the new terminal ${outcome.address}, which is not an address on ${where(machine)}, so it was not labelled. The terminal stays.` : null;
  const label = typeof outcome.label === "string" ? `hc could not label terminal ${outcome.address}${outcome.label ? `: ${outcome.label}` : ""}.` : null;
  const notes = [away, label, noteOf(outcome, machine)].filter(Boolean);
  return notes.length ? notes.join(" ") : null;
}

export function switchText(outcome, machine) {
  const why = outcome.reason ? `: ${outcome.reason}` : "";
  if (outcome.failure === "busy") return "A switch of this session already runs. Wait for its outcome.";
  if (outcome.failure === "terminal") return `Terminal ${outcome.address} runs this session's Claude Code already, so the chat started nothing. Close that terminal first.`;
  if (outcome.failure === "session") return "The chat does not know its Claude Code session id, so no terminal was opened.";
  if (outcome.failure === "pane") return "Herdr no longer lists this chat pane in a tab of the session's machine, so no terminal was opened.";
  if (outcome.failure === "attaching") return "The chat has not reached its host yet. Switch again once it shows the session.";
  if (outcome.failure === "host") return "The chat cannot tell whether its host has ended, so no terminal was opened.";
  if (outcome.failure === "folder") return "Herdr does not know the session's folder, so no terminal was opened.";
  if (outcome.failure === "sessions") return `Herdr could not list the Claude Code sessions in ${outcome.cwd} on ${where(machine)}, so no terminal was opened.`;
  if (outcome.failure === "alive") return "An agent-chat host runs this session again, so no terminal was opened.";
  if (outcome.failure === "split") return `Herdr could not open a terminal beside the chat${why}. The chat stays open.`;
  if (outcome.failure === "shown" && !outcome.address) return `Herdr did not show the new terminal in this tab within ${SHOW_WAIT_MS / 1000} s. The chat stays open. If the terminal shows later, the chat refuses to switch again while Claude Code runs in it.`;
  if (outcome.failure === "shown") return `Herdr did not show terminal ${outcome.address} in this tab within ${SHOW_WAIT_MS / 1000} s.${outcome.ended ? " The switch ended that terminal, and the chat stays open." : " The switch could not end it, so the chat stays open beside it."}`;
  if (outcome.failure === "close") return `Herdr could not close the chat pane${why}. The terminal is open beside it.`;
  return `The switch to a terminal failed${why}.`;
}

function lookup(entry, cwd, installer, io, show, configDir) {
  const ready = installer.ensure(entry.machine, (status) => show({ install: status }));
  const label = switchLabel(entry.terminal, io.hc).then((named) => named ?? argvSession(io.terminals(), entry.terminal));
  const kept = entry.auto ? label.then((id) => transcriptAccount(id, cwd, entry.machine, io)) : null;
  const listed = Promise.all([ready, kept]).then(([found, account]) => (found?.ok && absolute(cwd) ? listSessions({ machine: entry.machine, host: found.host, io, cwd, configDir: configDir ?? account ?? null }) : null));
  const made = switchMade(entry.terminal, io);
  const found = Promise.all([ready, label, made, listed, kept]);
  found.catch(() => {});
  return { found, made };
}

export async function switchToChat({ entry, installer, io, show, still = () => true }) {
  const claude = () => claudeState(io.terminals(), entry.terminal, io.hc);
  const own = !entry.auto && (await claude()) === "running" ? await claudeSession(entry.terminal, entry.machine, io, entry.cwd) : null;
  const cwd = own?.cwd ?? entry.cwd;
  if (own) show({ own: { id: own.id, cwd, resume: true, configDir: own.configDir } });
  let looked = null;
  const look = () => (looked ??= lookup(entry, cwd, installer, io, show, own?.configDir));
  const left = async (outcome) => (looked ? { ...outcome, made: await looked.made.catch(() => false) } : outcome);
  const exited = entry.auto ? null : await exitClaude({ terminal: entry.terminal, claude, stays: () => shellStays(entry.terminal, io.hc), io, show, typed: look, still });
  if (exited) return left(exited);
  const state = await claude();
  if (state !== "gone") return left({ refused: state });
  show({ exiting: false, starting: true });
  const [ready, label, made, early, kept] = await look().found;
  let listed = early;
  if (!ready?.ok) return { failure: "install", reason: installText({ state: "failed", error: ready?.error ?? "failed", reason: ready?.reason ?? null }, entry.machine), made };
  if (!absolute(cwd)) return { refused: "folder" };
  if (!listed) return { failure: "sessions", cwd, made };
  const id = own?.id ?? label;
  let mine = id && listed.find((item) => item.id === id);
  for (const until = io.now() + HELD_WAIT_MS; mine?.held && !mine.alive;) {
    if (io.now() >= until) return { refused: "held", session: id };
    listed = await listSessions({ machine: entry.machine, host: ready.host, io, cwd, configDir: own?.configDir ?? kept ?? null });
    if (!listed) return { failure: "sessions", cwd, made };
    mine = listed.find((item) => item.id === id);
    if (mine?.held && !mine.alive) await io.sleep(HELD_STEP_MS);
  }
  if (own) show({ own: { id: own.id, cwd, resume: Boolean(mine), configDir: own.configDir } });
  if (mine?.alive) return { refused: "alive" };
  if (entry.auto && !mine) return { refused: "session" };
  if ((await claude()) !== "gone") return { refused: "running" };
  if (mine) {
    const start = startOf(mine, cwd);
    const adopt = own?.configDir ?? kept;
    return { ...start, start: { ...start.start, ...(adopt ? { adopt } : {}) }, made };
  }
  if (own) return { id: own.id, start: { folder: cwd }, made };
  const sessions = listed.filter((item) => UUID.test(item.id));
  return sessions.length ? { sessions, cwd, made } : { ...startOf(null, cwd, io.uuid), made };
}

const argvSession = (terminals, terminal) => {
  const argv = listOf(terminals).find((item) => item.address === terminal)?.argv;
  return UUID.test(argv?.[5] ?? "") && marked(argv, argv[5]) ? argv[5] : null;
};

const switchOwn = (item) => UUID.test(item?.labels?.[SWITCH_LABEL] ?? "") || (UUID.test(item?.argv?.[5] ?? "") && marked(item.argv, item.argv[5]));

async function switchMade(terminal, io) {
  return switchOwn(listOf(io.terminals()).find((item) => item.address === terminal)) || Boolean(await switchLabel(terminal, io.hc));
}

export async function closeTerminal({ terminal, pane, machine }, io) {
  try {
    io.run("pane.close", { pane });
    return "closed";
  } catch {}
  return onMachine(terminal, machine) && (await hcRun(io, killArgs(terminal)))?.code === 0 ? "killed" : null;
}

export const hostedElsewhere = (value, panes, session, pane) => {
  const live = chatPanes(panes);
  return Object.entries(recordOf(value)).some(([id, entry]) => id !== pane && live.has(id) && entry?.session === session);
};

export async function claudeBack({ entry, own, io, still, hostOf = () => null }) {
  const { chat, machine } = entry;
  const tab = listOf(io.panes()).find((p) => p.pane === chat)?.tab;
  if (!tab) return { failure: "pane" };
  if (!absolute(own.cwd)) return { failure: "folder" };
  const zoomedOf = (target) => Boolean(listOf(io.panes()).find((p) => p.pane === target)?.zoomed);
  const zoomed = zoomedOf(chat);
  const before = new Set(listOf(io.panes()).map((p) => p.pane));
  const known = new Set(listOf(io.terminals()).map((item) => item.address));
  const tryRun = (name, args) => {
    try {
      io.run(name, args);
      return true;
    } catch {
      return false;
    }
  };
  try {
    io.run("pane.split", splitArgs({ id: own.id, resume: own.resume, pane: chat, cwd: own.cwd, configDir: own.configDir }));
  } catch (error) {
    return { failure: "split", reason: cut(said(error)) };
  }
  let opened = null;
  let swapped = false;
  const end = async (outcome, address) => {
    const killed = onMachine(address, machine) ? await hcRun(io, killArgs(address)) : null;
    return { ...outcome, address, ended: killed?.code === 0 };
  };
  const drop = async (outcome) => {
    if (!opened) {
      const late = sessionTerminals(io.terminals(), own.id).find((item) => !known.has(item.address))?.address;
      return late ? end(outcome, late) : outcome;
    }
    const closed = tryRun("pane.close", { pane: opened.pane });
    const result = closed ? { ...outcome, address: opened.terminal, ended: true } : await end(outcome, opened.terminal);
    if (!closed && swapped) tryRun("pane.swap", { pane: chat, target: opened.pane });
    if (zoomed && !zoomedOf(chat)) tryRun("pane.zoom", { pane: chat });
    return result;
  };
  try {
    opened = await waitFor(() => {
      const fresh = listOf(io.panes()).filter((p) => p.tab === tab && !before.has(p.pane));
      return fresh.length === 1 && typeof fresh[0].terminal === "string" && fresh[0].terminal !== "" ? fresh[0] : null;
    }, SHOW_WAIT_MS, io);
    if (!opened) return drop({ failure: "shown" });
    const address = opened.terminal;
    if (!onMachine(address, machine)) return drop({ failure: "address" });
    if (zoomed) tryRun("pane.zoom", { pane: opened.pane });
    else swapped = tryRun("pane.swap", { pane: opened.pane, target: chat });
    const labelled = await hcRun(io, labelArgs(address, own.id));
    if (labelled?.code !== 0) return drop({ failure: "label", reason: cut(hcSaid(labelled)) });
    const confirmed = await claudeConfirmed({ address, id: own.id, machine, cwd: own.cwd, configDir: own.configDir ?? null, hostOf, io });
    if (confirmed && still()) return { address };
    if (zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
    return { failure: confirmed ? "closed" : "claude", address, kept: true };
  } catch (error) {
    return drop({ failure: "error", reason: cut(said(error)) });
  }
}

export async function sessionHeld({ own, machine, hostOf, io }) {
  const host = await Promise.resolve().then(hostOf).catch(() => null);
  const listed = typeof host === "string" && host !== "" ? await listSessions({ machine, host, io, cwd: own.cwd, configDir: absolute(own.configDir) ? own.configDir : null }) : null;
  if (!listed) return "unread";
  const mine = listed.find((item) => item.id === own.id);
  return mine?.held || mine?.alive ? "held" : null;
}

export function backText(outcome) {
  const why = outcome.reason ? `: ${outcome.reason}` : "";
  if (outcome.failure === "held") return "A live Claude Code process holds this session, so Back started no Claude Code. End that Claude Code, then switch again.";
  if (outcome.failure === "unread") return `Herdr could not tell whether a live Claude Code process holds this session, so Back started no Claude Code. Once no other Claude Code runs it, resume it in the terminal with claude --resume ${outcome.id}.`;
  if (outcome.failure === "hosted") return "An agent-chat pane hosts this session, so Back started no Claude Code. The terminal is back in its place.";
  if (outcome.kept && outcome.failure === "closed") return `Claude Code runs in terminal ${outcome.address}, but the chat closed or changed while Back started it. The terminal stays open with the session.`;
  if (outcome.kept) return `The chat could not confirm within ${CLAUDE_WAIT_MS / 1000} s that Claude Code runs in terminal ${outcome.address}. Claude Code may run there, so that terminal stays open beside your terminal. Check it before you close it.`;
  const failed = `Herdr could not start Claude Code in a new terminal${why}`;
  if (outcome.address && !outcome.ended) return `${failed}. The switch could not close terminal ${outcome.address}, so it stays open beside your terminal and can still run the session.`;
  return `${failed}, so the terminal is back in its place without it.`;
}

export function strandedText(kind) {
  if (kind === "closed") return "The terminal has closed, so there is no way back to it. Close this pane.";
  if (kind === "hosted") return "Another chat pane runs this session now. Close this pane.";
  return null;
}

export function takeoverText(state, machine) {
  const why = state.reason ? `: ${state.reason}` : "";
  if (state.failure === "lost") return "This chat pane got no switch from the terminal's header, so it changed nothing. Close this pane.";
  if (state.failure === "back") return `Herdr could not put the terminal back in its place${why}.`;
  if (state.refused === "status") return state.status ? `Claude Code reports ${state.status} in the terminal, so nothing was typed and the chat started nothing. Switch again once it is idle or done.` : "Herdr could not read Claude Code's status in the terminal, so nothing was typed and the chat started nothing.";
  if (state.refused === "called") return "The switch was called off before Claude Code's turn ended, so nothing was typed and the chat started nothing.";
  if (state.refused === "alone") return "Claude Code is the terminal's own program, so /exit would close the terminal. Nothing was typed, and the chat started nothing.";
  if (state.refused === "exit") return `Claude Code did not exit in the terminal within ${EXIT_WAIT_MS / 1000} s, so the chat started nothing.`;
  if (state.failure === "exit") return `Herdr could not type /exit into the terminal${why}. The chat started nothing.`;
  if (state.refused === "running") return "Claude Code still runs in the terminal, so the chat started nothing.";
  if (state.refused === "unknown") return "Herdr cannot tell whether Claude Code runs in the terminal, so nothing was typed and the chat started nothing.";
  if (state.refused === "folder") return "Herdr does not know the terminal's folder, so the chat started nothing.";
  if (state.refused === "alive") return "An agent-chat host runs the terminal's session already, so the chat started nothing. Open its chat instead.";
  if (state.refused === "held") return `A Claude Code process still holds the terminal's session after ${HELD_WAIT_MS / 1000} s, so the chat started nothing. End that Claude Code, then switch again.`;
  if (state.refused === "session") return "The terminal's session has no transcript to resume, so the chat started nothing.";
  if (state.failure === "sessions") return `Herdr could not list the Claude Code sessions in ${state.cwd} on ${where(machine)}, so the chat started nothing.`;
  if (state.failure === "install") return state.reason;
  if (state.failure) return `The switch to a chat failed${why}.`;
  if (state.busy) return "Opening the chat…";
  if (state.sessions) return continueText(state, machine);
  if (state.turn) return `Waiting for Claude Code to finish its turn in the terminal, where it reports ${state.turn}. Nothing is typed there until then. If it asks a question or for a permission, answer it in the terminal, and the switch then goes on by itself. Back to terminal calls the switch off.`;
  if (state.exiting) return "Ending Claude Code in the terminal…";
  if (state.starting) return installText(state.install, machine) ?? "Starting the chat…";
  return "Taking the terminal's place…";
}
