export const SWEEP_MS = 5000;
export const ORPHAN_MS = 10000;
export const ENDING_MS = 60000;
export const ENDING_KEY = "agent-chat.ending";
export const EMPTY_KEY = "agent-chat.empty";

const HOSTED_KEY = "agent-chat.hosted";
const DRAFTS_KEY = "agent-chat.drafts";
const SWITCHING_KEY = "agent-chat.switching";
const TAKING_KEY = "agent-chat.taking";
const SESSION_LABEL = "agent-chat.session";
const MARK_MS = 120000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const fresh = (at, now, ms) => Number.isFinite(at) && now - at >= 0 && now - at < ms;
const marked = (value, now) => Object.values(recordOf(value)).some((at) => fresh(at, now, MARK_MS));
const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);
const sessionOf = (terminal) => terminal.labels?.[SESSION_LABEL];

export function hostless({ own, terminals, panes, machines, hosted, drafts, empty, switching, taking, now }) {
  const all = listOf(panes);
  if (!all.some((p) => p.pane === own) || marked(switching, now) || marked(taking, now)) return null;
  const shown = new Set();
  for (const { pane } of all.filter((p) => p.mod === "agent-chat")) {
    const session = recordOf(recordOf(hosted)[pane]).session;
    if (UUID.test(session ?? "")) shown.add(session);
    else if (recordOf(drafts)[pane] !== true && recordOf(empty)[pane] !== true) return null;
  }
  const ready = new Set(listOf(machines).filter((m) => m.layout === "ready").map((m) => m.name ?? null));
  return listOf(terminals).filter((t) => t.state === "live" && typeof t.address === "string" && t.address !== ""
    && UUID.test(sessionOf(t) ?? "") && !shown.has(sessionOf(t)) && ready.has(machineOf(t.address)));
}

export function sighted(seen, found, ending, now) {
  if (found === null) return { seen: new Map(), end: [] };
  const next = new Map(found.map(({ address }) => {
    const before = seen.get(address);
    return [address, { first: before && now - before.last <= ORPHAN_MS ? before.first : now, last: now }];
  }));
  const end = found.map(({ address }) => address).filter((address) => now - next.get(address).first >= ORPHAN_MS && !fresh(recordOf(ending)[address], now, ENDING_MS));
  return { seen: next, end };
}

export const withEnding = (value, addresses, now) => ({
  ...Object.fromEntries(Object.entries(recordOf(value)).filter(([, at]) => fresh(at, now, ENDING_MS))),
  ...Object.fromEntries(addresses.map((address) => [address, now])),
});

export function sweep(seen, io) {
  const now = io.now();
  const found = hostless({
    own: io.own(),
    terminals: io.terminals(),
    panes: io.panes(),
    machines: io.machines(),
    hosted: io.shared(HOSTED_KEY),
    drafts: io.shared(DRAFTS_KEY),
    empty: io.shared(EMPTY_KEY),
    switching: io.shared(SWITCHING_KEY),
    taking: io.shared(TAKING_KEY),
    now,
  });
  const { seen: next, end } = sighted(seen, found, io.shared(ENDING_KEY), now);
  if (end.length === 0) return next;
  io.setShared(ENDING_KEY, withEnding(io.shared(ENDING_KEY), end, now));
  for (const address of end) Promise.resolve().then(() => io.hc(["kill", address])).catch(() => {});
  return next;
}
