export const ANSWER = "join-space.answer";
export const ASKING = "join-space.asking";
export const MOVING = "join-space.moving";
export const ALIVE = "join-space.alive";
export const WINDOW = 5000;
export const WAIT = 5000;
export const FRESH = 60_000;
export const KEEP_WAIT = 10_000;
export const TRIES = 3;
export const LINGER = 300_000;
export const BEAT = 3000;
export const DEAD = 10_000;

export const under = (top, cwd) => cwd === top || cwd.startsWith(top.endsWith("/") ? top : `${top}/`);

const localId = (space) => (space.machine && space.id.startsWith(`${space.machine}/`) ? space.id.slice(space.machine.length + 1) : space.id);
const onMachine = (machine, address) => (machine ? address.startsWith(`${machine}/`) : !address.includes("/"));

export function shape(space, panes, terminals) {
  if (!space || space.tabs.length !== 1) return "many";
  const own = panes.filter((p) => p.tab === space.tabs[0].id);
  if (own.length > 1) return "many";
  if (!own.length) return "none";
  const pane = own[0];
  if (!pane.terminal) return "many";
  const id = localId(space);
  const more = terminals.some((t) => t.state === "live" && t.address !== pane.terminal
    && (t.parent === pane.terminal || (onMachine(space.machine, t.address) && t.labels?.["herdr.space"] === id)));
  if (more) return "many";
  return pane.cwd ? pane : "none";
}

export const shown = (space, focus, win) => Boolean(space?.active && focus?.space === space.id && win?.active === true);

export class Watch {
  constructor() {
    this.known = new Set();
    this.ready = new Set();
    this.pending = new Map();
    this.sig = null;
  }

  see(list, machines, now) {
    const ready = new Set(machines.filter((m) => m.layout === "ready").map((m) => m.name ?? ""));
    const sig = JSON.stringify([list.map((s) => s.id), [...ready]]);
    if (sig === this.sig) return;
    this.sig = sig;
    const ids = new Set(list.map((s) => s.id));
    for (const id of this.known) if (!ids.has(id)) this.known.delete(id);
    for (const id of this.pending.keys()) if (!ids.has(id)) this.pending.delete(id);
    for (const s of list) {
      if (this.known.has(s.id)) continue;
      this.known.add(s.id);
      const m = s.machine ?? "";
      if (this.ready.has(m) && ready.has(m)) this.pending.set(s.id, now);
    }
    this.ready = ready;
  }
}

export function holders(space, top, list, panes) {
  const tabs = new Map(list.filter((s) => s.id !== space.id && (s.machine ?? null) === (space.machine ?? null)).flatMap((s) => s.tabs.map((t) => [t.id, s])));
  const found = [];
  for (const p of panes) {
    const s = tabs.get(p.tab);
    if (s && p.terminal && p.cwd && under(top, p.cwd)) found.push({ space: s, cwd: p.cwd });
  }
  return found;
}

export function keepSpace(move, list) {
  const machine = move.machine ?? null;
  const there = list.filter((s) => (s.machine ?? null) === machine && s.id !== move.space);
  return there.find((s) => s.id === move.target) ?? there.find((s) => s.active) ?? there[0] ?? null;
}
