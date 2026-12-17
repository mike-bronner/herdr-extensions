import { HOSTED_KEY, PROBE_MS, SEEN_LABEL, TAKEOVER_KEY, TAKING_KEY, chatHost, claudeIn, handback, hostedOf, lineIn, lineback, takingNow, unseenTurn, withTakeover, withTaking, withoutTaking } from "./pair.js";

export const HC_LINE = 'PATH="$PATH:$HOME/.local/bin" exec hc "$@"';

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const probeOpen = (at, now) => at !== null && now - at >= 0 && now - at < PROBE_MS;
const shownIn = (panes, terminal) => listOf(panes).find((p) => p.terminal === terminal) ?? null;

export function createKeeper(io) {
  const watched = new Map();
  const taking = new Set();
  let looked = null;

  async function take(p) {
    const terminal = p.terminal;
    if (taking.has(terminal)) return;
    const space = listOf(io.spaces()).find((item) => listOf(item.tabs).some((tab) => tab.id === p.tab));
    if (!space) return io.notify("Herdr does not list this terminal's tab in a space, so no chat was opened.");
    if (takingNow(io.shared(TAKING_KEY), terminal, io.now())) return;
    taking.add(terminal);
    io.setShared(TAKING_KEY, withTaking(io.shared(TAKING_KEY), terminal, io.now()));
    try {
      const token = io.uuid();
      const fill = listOf(io.panes()).filter((item) => item.tab === p.tab).length === 1 || Boolean(p.zoomed);
      const { pane: chat, why } = await io.split({ direction: "right", pane: p.pane, mod: "agent-chat", props: { takeover: token } });
      if (!chat) {
        io.notify(why ? `Herdr could not open a chat pane: ${why}` : "Herdr could not open a chat pane.");
        io.setShared(TAKING_KEY, withoutTaking(io.shared(TAKING_KEY), terminal, io.now()));
        return;
      }
      io.setShared(TAKEOVER_KEY, withTakeover(io.shared(TAKEOVER_KEY), token, { terminal, pane: p.pane, chat, machine: space.machine ?? null, cwd: p.cwd ?? null, auto: true, fill }, io.now()));
    } finally {
      taking.delete(terminal);
    }
  }

  function probe(terminal, entry) {
    const at = io.now();
    if (entry.settled || probeOpen(entry.probing, at)) return;
    entry.probing = at;
    Promise.resolve().then(() => io.exec("/bin/sh", ["-c", HC_LINE, "sh", "get", "--json", terminal], { timeout: PROBE_MS })).catch(() => null).then((result) => {
      if (entry.probing !== at) return;
      entry.probing = null;
      const p = shownIn(io.panes(), terminal);
      const state = claudeIn(io.terminals(), terminal);
      if (!probeOpen(at, io.now()) || !p || watched.get(terminal) !== entry || state === null || state === "running") return;
      const { seen, fire, settled } = lineback(entry.seen, lineIn(result));
      entry.seen = seen;
      if (settled) entry.settled = true;
      if (fire) take(p).catch(() => {});
    });
  }

  function watch() {
    const panes = listOf(io.panes()).filter((p) => typeof p.terminal === "string" && p.terminal !== "");
    const terminals = io.terminals();
    for (const [terminal, entry] of watched) if (!shownIn(panes, terminal) && !probeOpen(entry.probing, io.now())) watched.delete(terminal);
    for (const p of panes) {
      const state = claudeIn(terminals, p.terminal);
      const entry = watched.get(p.terminal);
      if (state === null) {
        if (entry) Object.assign(entry, { seen: false, settled: false });
        continue;
      }
      const next = entry ?? { seen: false, settled: false, probing: null };
      watched.set(p.terminal, next);
      const { seen, fire } = handback(next.seen, state);
      next.seen = seen;
      if (fire) take(p).catch(() => {});
      else if (state === "gone" || state === "unknown") probe(p.terminal, next);
    }
  }

  function look() {
    if (io.window()?.active !== true) return;
    const own = io.focused()?.pane;
    const p = listOf(io.panes()).find((item) => item.pane === own && item.mod === "agent-chat");
    const host = p ? chatHost(io.terminals(), hostedOf(io.shared(HOSTED_KEY), p.pane)) : null;
    const turn = unseenTurn(host);
    const key = turn === null ? null : `${host.address}:${turn}`;
    if (!key || key === looked) return;
    looked = key;
    const retry = () => { if (looked === key) looked = null; };
    Promise.resolve().then(() => io.hc(["label", host.address, `${SEEN_LABEL}=${turn}`])).then((result) => { if (result?.code !== 0) retry(); }, retry);
  }

  return {
    step() {
      watch();
      look();
    },
  };
}
