import { installText } from "./install.js";
import { UUID, absolute, listSessions } from "./launch.js";
import { EXIT_WAIT_MS, SWITCH_LABEL, claudeState, exitClaude, ownSession, shellStays, switchLabel } from "./continue.js";

export const HOSTED_KEY = "agent-chat.hosted";
export const SWITCH_KEY = "agent-chat.switch";
export const SWITCHING_KEY = "agent-chat.switching";
export const TAKEOVER_KEY = "agent-chat.takeover";
export const TAKING_KEY = "agent-chat.taking";
export const SWITCH_MS = 10000;
export const SWITCHING_MS = 120000;
export const END_WAIT_MS = 30000;
export const SHOW_WAIT_MS = 10000;
export const CLAUDE_WAIT_MS = 20000;
export const SWITCH_STEP_MS = 50;
export const SWITCH_CHARS = 500;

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
  const { terminal, pane, chat, machine, cwd } = mine[1];
  return { entry: { terminal, pane, chat, machine, cwd }, rest: Object.fromEntries(fresh.filter((item) => item !== mine)) };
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

export function claudeLine(id) {
  const resume = id ? ` --resume ${id}` : "";
  return `cd "$1" || exit; while [ -n "$3" ] && kill -0 "$3" 2>/dev/null; do sleep 0.05; done; s="\${SHELL:-/bin/sh}"; "$s" -l -c 'claude${resume}'; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then "$HOME/.local/bin/claude"${resume}; fi; exec "$s" -l`;
}

export const splitArgs = ({ id, resume = true, pane, cwd, pid = null }) => ({ direction: "right", pane, argv: ["/bin/sh", "-c", claudeLine(resume ? id : null), "sh", cwd, id, pid === null ? "" : String(pid)] });
export const hostPid = (pid) => Number.isInteger(pid) && pid > 1;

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
  const listed = await listSessions({ machine, host, io, cwd });
  if (!listed) return { failure: "sessions", cwd };
  const saved = listed.find((entry) => entry.id === id);
  if (ended && saved?.alive) return { failure: "alive" };
  const shown = listOf(io.panes()).filter((p) => p.tab === tab);
  const zoomed = Boolean(shown.find((p) => p.pane === pane)?.zoomed);
  const covered = zoomed || shown.length === 1;
  const before = new Set(listOf(io.panes()).map((p) => p.pane));
  const known = new Set(listOf(io.terminals()).map((entry) => entry.address));
  try {
    io.run("pane.split", splitArgs({ id, resume: Boolean(saved), pane, cwd, pid }));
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
  const swapped = !covered && tryRun("pane.swap", { pane: opened.pane, target: pane });
  if (covered && !zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
  const address = opened.terminal;
  const drop = async (outcome) => {
    const closed = tryRun("pane.close", { pane: opened.pane });
    const result = closed ? { ...outcome, address, ended: true } : await end(outcome, address);
    if (!closed && swapped) tryRun("pane.swap", { pane, target: opened.pane });
    if (zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
    if (zoomedOf(pane) !== zoomed) tryRun("pane.zoom", { pane });
    return result;
  };
  if (!onMachine(address, machine)) return drop({ failure: "address" });
  const labelled = await hcRun(io, labelArgs(address, id));
  if (labelled?.code !== 0) return drop({ failure: "label", reason: cut(hcSaid(labelled)) });
  if (!ended) {
    const failed = await chat.stop();
    if (failed && !chat.end()) return drop({ failure: "stop", reason: failed });
    if (!(await waitFor(() => chat.end(), END_WAIT_MS, io))) return drop({ failure: "running" });
    if (!["ended", "missing"].includes(chat.end().kind)) return drop({ failure: "host" });
  }
  const runs = await waitFor(async () => (await claudeState(io.terminals(), address, io.hc)) === "running", CLAUDE_WAIT_MS, io);
  if (!runs) return drop({ failure: "claude" });
  try {
    io.run("pane.close", { pane });
  } catch (error) {
    if (zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
    return { failure: "close", reason: cut(said(error)) };
  }
  if (!zoomed && zoomedOf(opened.pane)) tryRun("pane.zoom", { pane: opened.pane });
  return { address };
}

const where = (machine) => machine ?? "this computer";
const dropped = (outcome) => (outcome.ended ? " The switch closed that terminal, and the chat stays open." : " The switch could not close it, so it stays beside the chat. The chat stays open.");

export function switchText(outcome, machine) {
  const why = outcome.reason ? `: ${outcome.reason}` : "";
  if (outcome.failure === "busy") return "A switch of this session already runs. Wait for its outcome.";
  if (outcome.failure === "terminal") return `Terminal ${outcome.address} runs this session's Claude Code already, so the chat started nothing. Close that terminal first.`;
  if (outcome.failure === "session") return "The chat does not know its Claude Code session id, so no terminal was opened.";
  if (outcome.failure === "pane") return "Herdr no longer lists this chat pane in a tab of the session's machine, so no terminal was opened.";
  if (outcome.failure === "attaching") return "The chat has not reached its host yet. Switch again once it shows the session.";
  if (outcome.failure === "stop") return `The stop command did not reach the host${why}.${dropped(outcome)}`;
  if (outcome.failure === "running") return `The host did not end within ${END_WAIT_MS / 1000} s, so Claude Code never started in terminal ${outcome.address}.${dropped(outcome)}`;
  if (outcome.failure === "host" && outcome.address) return `The chat cannot tell whether its host has ended, so Claude Code never started in terminal ${outcome.address}.${dropped(outcome)}`;
  if (outcome.failure === "host") return "The chat cannot tell whether its host has ended, so no terminal was opened.";
  if (outcome.failure === "folder") return "Herdr does not know the session's folder, so no terminal was opened.";
  if (outcome.failure === "sessions") return `Herdr could not list the Claude Code sessions in ${outcome.cwd} on ${where(machine)}, so no terminal was opened.`;
  if (outcome.failure === "alive") return "An agent-chat host runs this session again, so no terminal was opened.";
  if (outcome.failure === "split") return `Herdr could not open a terminal beside the chat${why}. The chat stays open.`;
  if (outcome.failure === "shown" && !outcome.address) return `Herdr did not show the new terminal in this tab within ${SHOW_WAIT_MS / 1000} s. The chat stays open. If the terminal shows later, the chat refuses to switch again while Claude Code runs in it.`;
  if (outcome.failure === "shown") return `Herdr did not show terminal ${outcome.address} in this tab within ${SHOW_WAIT_MS / 1000} s.${outcome.ended ? " The switch ended that terminal, and the chat stays open." : " The switch could not end it, so the chat stays open beside it."}`;
  if (outcome.failure === "address") return `Herdr named the new terminal ${outcome.address}, which is not an address on ${where(machine)}.${dropped(outcome)}`;
  if (outcome.failure === "label") return `hc could not label terminal ${outcome.address}${why}.${dropped(outcome)}`;
  if (outcome.failure === "claude") return `Claude Code did not start in terminal ${outcome.address} within ${CLAUDE_WAIT_MS / 1000} s.${dropped(outcome)}`;
  if (outcome.failure === "close") return `Herdr could not close the chat pane${why}. The terminal is open beside it.`;
  return `The switch to a terminal failed${why}.`;
}

const LOCAL = /^[A-Za-z0-9_-]{1,128}$/;

async function ownOf({ terminal, machine }, io) {
  if (!machine && LOCAL.test(terminal)) {
    const own = ownSession(await Promise.resolve().then(() => io.read(`${io.bridge}/sessions/${terminal}.json`)).catch(() => null), terminal);
    if (own) return own;
  }
  const id = await switchLabel(terminal, io.hc);
  return id ? { id, cwd: null } : null;
}

function lookup(entry, installer, io, show) {
  const ready = installer.ensure(entry.machine, (status) => show({ install: status }));
  const own = ownOf(entry, io);
  const listed = Promise.all([ready, own]).then(([found, mine]) => {
    const cwd = mine?.cwd ?? entry.cwd;
    return found?.ok && absolute(cwd) ? listSessions({ machine: entry.machine, host: found.host, io, cwd }) : null;
  });
  const found = Promise.all([ready, own, switchMade(entry.terminal, io), listed]);
  found.catch(() => {});
  return found;
}

export async function switchToChat({ entry, installer, io, show }) {
  const claude = () => claudeState(io.terminals(), entry.terminal, io.hc);
  let found = null;
  const look = () => (found ??= lookup(entry, installer, io, show));
  const exited = await exitClaude({ terminal: entry.terminal, claude, stays: () => shellStays(entry.terminal, io.hc), io, show, typed: look });
  if (exited) return exited;
  const state = await claude();
  if (state !== "gone") return { refused: state };
  show({ exiting: false, starting: true });
  const [ready, own, made, listed] = await look();
  if (!ready?.ok) return { failure: "install", reason: installText({ state: "failed", error: ready?.error ?? "failed", reason: ready?.reason ?? null }, entry.machine) };
  const cwd = own?.cwd ?? entry.cwd;
  if (!absolute(cwd)) return { refused: "folder" };
  if (!listed) return { failure: "sessions", cwd };
  const mine = own && listed.find((item) => item.id === own.id);
  if (mine?.alive) return { refused: "alive" };
  return mine ? { id: mine.id, start: { folder: cwd, resume: true }, made } : { id: io.uuid(), start: { folder: cwd }, made };
}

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

export function takeoverText(state, machine) {
  const why = state.reason ? `: ${state.reason}` : "";
  if (state.failure === "lost") return "This chat pane got no switch from the terminal's header, so it changed nothing. Close this pane.";
  if (state.failure === "back") return `Herdr could not put the terminal back in its place${why}.`;
  if (state.refused === "working") return "Claude Code is not idle in the terminal, so nothing was typed and the chat started nothing. Wait for its turn to end, or stop it, then switch again.";
  if (state.refused === "alone") return "Claude Code is the terminal's own program, so /exit would close the terminal. Nothing was typed, and the chat started nothing.";
  if (state.refused === "exit") return `Claude Code did not exit in the terminal within ${EXIT_WAIT_MS / 1000} s, so the chat started nothing.`;
  if (state.failure === "exit") return `Herdr could not type /exit into the terminal${why}. The chat started nothing.`;
  if (state.refused === "running") return "Claude Code still runs in the terminal, so the chat started nothing.";
  if (state.refused === "unknown") return "Herdr cannot tell whether Claude Code runs in the terminal, so nothing was typed and the chat started nothing.";
  if (state.refused === "folder") return "Herdr does not know the terminal's folder, so the chat started nothing.";
  if (state.refused === "alive") return "An agent-chat host runs the terminal's session already, so the chat started nothing. Open its chat instead.";
  if (state.failure === "sessions") return `Herdr could not list the Claude Code sessions in ${state.cwd} on ${where(machine)}, so the chat started nothing.`;
  if (state.failure === "install") return state.reason;
  if (state.failure) return `The switch to a chat failed${why}.`;
  if (state.exiting) return "Ending Claude Code in the terminal…";
  if (state.starting) return installText(state.install, machine) ?? "Starting the chat…";
  return "Taking the terminal's place…";
}
