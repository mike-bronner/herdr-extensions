import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, appHome, terminals, panes, focused, spaces, hc, home, readTextFile, run, shared, setShared, setAgentOrder, window, layoutOptions } from "herdr";
import { HOSTED_KEY, RESUME_KEY, hostedOf, seenChats, withChats } from "./chats.js";
import { closableSpaces, idleTime } from "./cleanup.js";
import { AgentFigures } from "./figures.js";

const rank = { blocked: 5, done: 4, working: 3, idle: 2, ended: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle", ended: "Ended" };
const liveChats = () => ({ panes: panes(), terminals: terminals(), spaces: spaces(), hosted: shared(HOSTED_KEY) });
function resumeChat(pane) {
  const session = hostedOf(shared(HOSTED_KEY), pane);
  if (session) {
    setShared(RESUME_KEY, { ...(shared(RESUME_KEY) ?? {}), [pane]: { session, at: Date.now() } });
    run("agent-chat.resume");
  }
  run("pane.focus", { pane });
}

export const allAgents = (seen = stored("chats.seen"), live = liveChats()) => withChats(agents(), live, seen);
const closable = (seen, live = liveChats()) => closableSpaces({ ...live, agents: agents() }, seen, home());

const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function telling(title, program, address) {
  const live = clean(title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return live && live !== address && live !== program?.name && !path && !live.includes("@") && live.toLowerCase() !== program?.key ? live : null;
}

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = telling(lead?.title, lead?.program, lead?.terminal ?? lead?.address);
    const own = telling(a.title, a.program, a.address);
    labels.set(a.address, own ?? (tab ? ((tab.name === program || !tab.named || many) && live ? live : tab.name) : a.title || a.program?.name || ""));
  }
  return labels;
}

const whereOf = a => [a.space_name, a.tab_name].filter(Boolean).join(" · ");

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

export const sourceList = options => options?.style === "source-list";

const shapes = { blocked: "badge", working: "spinner", idle: "ring", done: "dot" };
export const statusShape = (status, flat = false) => shapes[status] ?? (flat && status === "ended" ? "dash" : null);

function mark(t, status, compact = false, flat = false) {
  const shape = statusShape(status, flat);
  if (shape === "badge") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (shape === "spinner") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  if (shape === "dash") return slot.child(div().w(8).h(2).rounded(1).bg(t.idle ?? t.dim));
  const dot = div().size(7).rounded_full();
  if (shape === "ring") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return shape === "dot" ? slot.child(dot.bg(t.done)) : slot;
}

const card = { border: 1, pad: 5 };
const onAccent = t => {
  const ink = t.accent_foreground;
  return { ...t, foreground: ink, muted: ink, dim: ink, working: ink, blocked: ink, done: ink, idle: ink, unknown: ink, hover: ink + "26", ring: ink };
};
const treeIndent = card.border + card.pad;

const RING = 2;
export const ring = (el, on, t) => on ? el.border(RING).border_color(t.ring ?? t.accent) : el;
const inset = (n, on, edge = 0) => on ? n - (RING - edge) : n;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function figure(id, icon, n, label) {
  return h_flex().id(id).gap(2).flex_none().items_center().tooltip(label)
    .child(svg(icon).size(11)).child(String(n));
}

function figuresLine(t, address, machine, f) {
  const line = h_flex().h(16).min_w(0).overflow_hidden().gap(8).items_center().text_size(11.5).text_color(t.dim)
    .when(Boolean(machine), el => el.child(div().id(`machine-${address}`).flex_none().tooltip("Machine").child(machine)));
  if (!f) return line;
  const left = h_flex().flex_1().min_w(0).gap(8).items_center().child(div().min_w(0).truncate().text_color(t.muted).child(f.project))
    .when(f.git, el => el.child(h_flex().id(`branch-${address}`).min_w(0).gap(3).items_center().tooltip(f.detached ? "Detached HEAD" : "Branch")
      .child(svg("mods/agent-inbox/git-branch.svg").size(11).flex_none())
      .child(div().min_w(0).truncate().child(f.detached ? "detached" : f.branch))));
  const right = h_flex().flex_shrink_1().min_w(0).gap(8).items_center()
    .when(f.changes > 0, el => el.child(figure(`uncommitted-${address}`, "mods/agent-inbox/pencil.svg", f.changes, plural(f.changes, "uncommitted change", "uncommitted changes"))))
    .when(f.unpushed > 0, el => el.child(figure(`unpushed-${address}`, "mods/agent-inbox/arrow-up.svg", f.unpushed, plural(f.unpushed, "unpushed commit", "unpushed commits"))))
    .when(f.git && !f.upstream, el => el.child(div().id(`upstream-${address}`).min_w(0).truncate().tooltip("No upstream branch").child("no upstream")));
  return line.child(left).child(right);
}

function stored(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const helperChoices = () => stored("helpers.folded");
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

function restamp(record, states, now) {
  let dirty = false;
  for (const [address, s] of states) {
    const previous = record[address];
    if (previous && (previous.s ?? previous.status) === s && Number.isFinite(previous.at)) continue;
    record[address] = { s, at: now };
    dirty = true;
  }
  if (!dirty) return false;
  const live = new Set(states.map(([address]) => address));
  for (const [address, entry] of Object.entries(record)) {
    if (!live.has(address) && !(now - entry?.at <= 30 * 86400000)) delete record[address];
  }
  return true;
}

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    this.changed = stored("agents.changed");
    this.entered = stored("agents.entered");
    this.seen = stored("chats.seen");
    this.quiet = {};
    this.idleMs = idleTime(null);
    this.idleSpacesOpen = localStorage.getItem("spaces.idle.open") === "true";
    this.figures = new AgentFigures();
    this.lines = [];
    this.at = null;
    this.home = 0;
    this.keyboard = false;
    this.flat = false;

    if (persist) {
      cx.timer.every(1000, cx => {
        if (window()?.visible) this.figures.tick(allAgents(this.seen), { terminals: terminals(), panes: panes(), spaces: spaces() }, cx);
      });
      this.loadIdleTime(cx);
      cx.timer.every(30000, cx => {
        this.loadIdleTime(cx);
        if (window()?.visible && (allAgents().length || Object.keys(this.quiet).length)) cx.notify();
      });
    }
  }

  loadIdleTime(cx) {
    cx.spawn(async cx => {
      const text = await Promise.resolve().then(() => readTextFile(`${appHome()}/settings.json`)).catch(() => null);
      const idleMs = idleTime(text);
      if (idleMs === this.idleMs) return;
      this.idleMs = idleMs;
      cx.notify();
    });
  }

  ringed(id) {
    return this.keyboard && this.at?.id === id;
  }

  onLine(line) {
    return this.keyboard && this.at?.line === line;
  }

  controls() {
    return this.lines.flatMap(line => line.controls.map(c => ({ ...c, line: line.id, row: Boolean(line.row) })));
  }

  point(all, i) {
    this.at = { id: all[i].id, line: all[i].line, index: i };
  }

  resolve() {
    const all = this.controls();
    if (!all.length) return all;
    const found = all.findIndex(c => c.id === this.at?.id);
    this.point(all, found >= 0 ? found : Math.min(this.at?.index ?? this.home, all.length - 1));
    return all;
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (m.control || m.alt || m.platform || m.function) return false;
    const all = this.resolve();
    if (!all.length) return false;
    const here = this.at.index;
    const lineStart = all.findIndex(c => c.line === this.at.line);
    const lineEnd = all.findLastIndex(c => c.line === this.at.line);
    let next;
    if (e.key === "enter" || e.key === "space") {
      all[here].act(cx);
      return true;
    }
    if (e.key === "down") next = lineEnd + 1 < all.length ? lineEnd + 1 : here;
    else if (e.key === "up") next = lineStart > 0 ? all.findIndex(c => c.line === all[lineStart - 1].line) : here;
    else if (e.key === "right") next = Math.min(here + 1, lineEnd);
    else if (e.key === "left") next = Math.max(here - 1, lineStart);
    else if (e.key === "tab") next = here + (m.shift ? -1 : 1);
    else return false;
    if (next < 0 || next >= all.length) return false;
    this.point(all, next);
    return true;
  }

  watchQuiet(ids, now) {
    this.quiet = Object.fromEntries([...ids].map(id => [id, this.quiet[id] ?? now]));
  }

  closeSpaces(ids) {
    const quiet = closable(this.seen);
    for (const id of ids) if (quiet.has(id)) run("space.close", { id });
  }

  idleSpaces(t, now, stops) {
    const idle = spaces().filter(s => now - (this.quiet[s.id] ?? now) >= this.idleMs);
    if (!idle.length) return [];
    const open = this.idleSpacesOpen;
    const headerId = "agent-section-idle-spaces";
    const toggle = () => {
      this.idleSpacesOpen = !open;
      if (this.persist) localStorage.setItem("spaces.idle.open", String(this.idleSpacesOpen));
    };
    const closeAll = () => this.closeSpaces(idle.map(s => s.id));
    stops.push({ id: headerId, controls: [{ id: headerId, act: toggle }, ...(open ? [{ id: "close-idle-spaces", act: closeAll }] : [])] });
    const headerRing = this.ringed(headerId);
    const allRing = this.ringed("close-idle-spaces");
    const header = ring(h_flex().id(headerId).mt(4).h(26).px(inset(8, headerRing)).gap(7).flex_none().items_center().text_size(11.5)
      .text_color(t.muted).child(div().font_medium().truncate().child("Idle spaces"))
      .child(div().text_color(t.dim).child(String(idle.length)))
      .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click((_e, cx) => {
        toggle();
        cx.notify();
      })
      .child(div().flex_1())
      .when(open, el => el.child(ring(div().id("close-idle-spaces").px(inset(5, allRing)).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Close every idle space")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          closeAll();
        })
        .child("Close all"), allRing, t)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)), headerRing, t);
    return [header, ...(open ? idle.map(s => {
      const id = `idle-space-${s.id}`;
      const close = `close-idle-${s.id}`;
      const select = () => run("space.select", { id: s.id });
      const closeOne = () => this.closeSpaces([s.id]);
      stops.push({ id, controls: [{ id, act: select }, { id: close, act: closeOne }] });
      const on = this.ringed(id);
      const shown = this.hovered === `space:${s.id}` || this.onLine(id);
      return ring(h_flex().id(id).h(30).px(inset(8, on)).gap(7).rounded(7).flex_none().items_center()
        .hover(st => st.bg(t.hover)).cursor_pointer()
        .on_hover((over, cx) => {
          if (over) this.hovered = `space:${s.id}`;
          else if (this.hovered === `space:${s.id}`) this.hovered = null;
          cx.notify();
        })
        .on_click(select)
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(s.name ?? ""))
        .when(shown, el => el.child(this.action(t, close, "mods/workspace-chrome/x.svg", "Close the space", closeOne)))
        .when(!shown, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(now - this.quiet[s.id])))), on, t);
    }) : [])];
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    if (!restamp(this.changed, list.map(a => [a.address, a.status === "done" ? "idle" : a.status]), now)) return;
    const addresses = new Set(list.map(a => a.address));
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  see(live, now) {
    const seen = seenChats(this.seen, live, now);
    if (JSON.stringify(seen) === JSON.stringify(this.seen)) return;
    this.seen = seen;
    if (this.persist) localStorage.setItem("chats.seen", JSON.stringify(seen));
  }

  enter(items, now) {
    if (restamp(this.entered, items.map(({ agent, section }) => [agent.address, section]), now) && this.persist) {
      localStorage.setItem("agents.entered", JSON.stringify(this.entered));
    }
  }

  row(t, a, label, members, now, folded, forced, quietSpaces, stops) {
    const id = `agent-${a.address}`;
    const fold = () => saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      fold();
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const where = whereOf(a);
    const own = label && label !== a.tab_name ? label : null;
    const title = own || where || label;
    const ink = a.focused ? onAccent(t) : t;
    const color = (a.status === "idle" || a.status === "ended") && !a.focused ? t.muted : ink.foreground;
    const ended = a.status === "ended";
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const focusPane = () => run("pane.focus", { pane: a.pane });
    const resume = () => resumeChat(a.pane);
    const closeTab = () => run("tab.close", { id: a.tab });
    const closeSpace = () => this.closeSpaces([a.space]);
    const pin = cx => this.togglePin(a, cx);
    stops.push({ id, row: true, controls: [
      { id, act: focusPane },
      ...(members.length > 0 && !forced ? [{ id: `helper-fold-${a.address}`, act: fold }] : []),
      ...(ended
        ? [{ id: `resume-${a.address}`, act: resume }, { id: `close-${a.address}`, act: closeTab },
          ...(quietSpaces.has(a.space) ? [{ id: `close-space-${a.address}`, act: closeSpace }] : [])]
        : [{ id: `pin-${a.address}`, act: pin }]),
    ] });
    const shown = this.hovered === a.address || this.onLine(id);
    const on = this.ringed(id);
    const flat = this.flat;
    const edge = flat ? 0 : card.border;
    const foldRing = this.ringed(`helper-fold-${a.address}`);
    const pinRing = this.ringed(`pin-${a.address}`);
    return ring(h_flex().id(id).mt(flat ? 1 : 4).pl(inset(flat ? 8 : card.pad, on, edge)).pr(inset(8, on, edge)).py(inset(flat ? 5 : card.pad, on, edge))
      .rounded(flat ? 7 : 8).flex_none().items_stretch()
      .when(!flat, el => el.border(card.border).border_color(t.border).bg(a.focused ? t.accent : t.background))
      .when(flat, el => el.bg(a.focused ? t.accent : t.hover))
      .when(!a.focused, el => el.hover(s => s.bg(flat ? t.selected : t.hover))).cursor_pointer()
      .tooltip([where, own, machine].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(focusPane)
      .child(v_flex().flex_1().min_w(0).gap(2).child(h_flex().h(20).gap(7).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(color).child(title))
        .when(members.length > 0, el => el.child(ring(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
          .text_size(11.5).text_color(folded ? ink[helperStatus] ?? ink.dim : ink.dim)
          .when(!forced, btn => btn.h(18).px(inset(3, foldRing)).rounded(4).cursor_pointer()
            .hover(s => s.bg(ink.hover))
            .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
          .when(folded, btn => btn.child(String(members.length))), foldRing, ink)))
        .when(shown && ended, el => el
          .child(this.action(ink, `resume-${a.address}`, "mods/agent-inbox/play.svg", "Resume the chat", resume))
          .child(this.action(ink, `close-${a.address}`, "mods/workspace-chrome/x.svg", "Close the tab", closeTab))
          .when(quietSpaces.has(a.space), el => el.child(this.action(ink, `close-space-${a.address}`, "mods/agent-inbox/folder-x.svg", "Close the space", closeSpace))))
        .when(shown && !ended, el => el.child(ring(
          div().id(`pin-${a.address}`).p(inset(2, pinRing)).rounded(4).flex_none().text_color(ink.dim).cursor_pointer()
            .hover(s => s.bg(ink.hover).text_color(ink.foreground))
            .tooltip(a.pinned ? "Unpin" : "Pin to the top")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              pin(cx);
            })
            .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13)), pinRing, ink)))
        .when(!shown, el => el.child(div().flex_none().text_size(11.5).text_color(ink.dim).child(duration)))
        .child(mark(ink, a.status, !a.pinned, flat)))
      .child(figuresLine(ink, a.address, machine, this.figures.of(a)))), on, ink);
  }

  action(t, id, icon, label, act) {
    const on = this.ringed(id);
    return ring(div().id(id).p(inset(2, on)).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(label)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act();
      })
      .child(svg(icon).size(13)), on, t);
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, first, stops) {
    const id = `helper-${parent}-${k.address}`;
    const open = () => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address });
    stops.push({ id, controls: [{ id, act: open }] });
    const on = this.ringed(id);
    const pic = appIcon(k.program, 14, t);
    return ring(h_flex().id(id).h(26).pl(inset(treeIndent, on)).pr(inset(8, on)).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(open)
      .children(lines.map(line => div().self_start().mt(first ? 0 : -4).w(9).h(first ? 13 : 17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(mark(t, status, true, this.flat)), on, t);
  }

  rows(t, rail, { flat = false, keyboard = false, lead = [], tail = [] } = {}) {
    this.flat = flat;
    this.keyboard = keyboard;
    const stops = [...lead];
    const done = items => {
      stops.push(...tail);
      this.lines = stops;
      this.home = Math.max(this.controls().findIndex(c => c.row), 0);
      if (this.at) this.resolve();
      return items;
    };
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const now = Date.now();
    const live = liveChats();
    this.see(live, now);
    const quiet = closable(this.seen, live);
    this.watchQuiet(quiet, now);
    const list = allAgents(this.seen, live).map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    this.track(list, now);
    const every = list.map(a => ({ agent: a, section: status(a) ?? "idle" }));
    this.enter(every, now);
    const top = every.filter(({ agent: a }) => rail || a.pinned || !nested.has(a.address));
    top.sort((a, b) => urgency(b.section) - urgency(a.section)
      || this.entered[a.agent.address].at - this.entered[b.agent.address].at);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    if (rail) return done(ordered.map(({ agent: a }, i) => {
      const id = `agent-${a.address}`;
      const focusPane = () => run("pane.focus", { pane: a.pane });
      stops.push({ id, row: true, controls: [{ id, act: focusPane }] });
      const on = this.ringed(id);
      return h_flex().flex_none().justify_center().child(ring(h_flex().id(id).w(36).h(26).px(on ? 0 : 1).gap(3)
        .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .tooltip(whereOf(a)).on_click(focusPane)
        .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
        .child(mark(t, a.status, true, flat)), on, t));
    }));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const id = `status-${item.section}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: sections[item.section], members: [item], state: item.section });
    }
    return done([...groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const headerId = `agent-section-${id}`;
      const toggle = () => {
        if (idle) {
          this.idleOpen = !open;
          if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
        } else if (open) this.folded.add(id);
        else this.folded.delete(id);
      };
      stops.push({ id: headerId, controls: [{ id: headerId, act: toggle }] });
      const on = this.ringed(headerId);
      const header = ring(h_flex().id(headerId).mt(4).h(26).px(inset(8, on)).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t[state] ?? t.dim).child(div().font_medium().truncate().child(label))
        .child(div().text_color(t.dim).child(String(members.length)))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          toggle();
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim))), on, t);
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, folded, forced, quiet, stops),
          ...(folded ? [] : kids.map((k, i) => this.subRow(t, a.address, k, shown, listed, i === 0, stops)))];
      }) : [])];
    }), ...this.idleSpaces(t, now, stops)]);
  }
}
