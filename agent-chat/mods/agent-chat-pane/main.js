import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, focused, hc, machines, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, terminals, theme, home, window } from "herdr";
import { randomUUID } from "crypto";
import { DECLINED_KEY, HANDBACK_MS, HOSTED_KEY, PROBE_MS, SEEN_LABEL, SWITCH_KEY, TAKEOVER_KEY, TAKING_KEY, chatHost, chatStatus, claudeIn, handback, hostedOf, lineIn, lineback, newChat, takingNow, unseenTurn, withSwitch, withTakeover, withTaking, withoutTaking } from "./pair.js";
import { SWEEP_MS, sweep } from "./sweep.js";
import { PUMP_MS, createPump } from "./pump.js";

const SPLIT_MS = 500;
const SPLIT_STEP_MS = 50;
const HC_LINE = 'PATH="$PATH:$HOME/.local/bin" exec hc "$@"';
const probeOpen = (at, now) => at !== null && now - at >= 0 && now - at < PROBE_MS;

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

function uiZoom() {
  const value = Number(settings()?.zoom);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

const failed = (body, level = "error") => notify({ title: "Agent chat", body, level });

async function splitChat({ pane, props }, pump) {
  const before = panes();
  try {
    run("pane.split", { direction: "right", pane, mod: "agent-chat", props });
  } catch (error) {
    failed(`Herdr could not open a chat pane: ${String(error?.message ?? error)}`);
    return null;
  }
  for (let waited = 0; ; waited += SPLIT_STEP_MS) {
    const chat = newChat(before, panes());
    if (chat) return chat;
    if (waited >= SPLIT_MS) {
      failed("Herdr could not open a chat pane.");
      return null;
    }
    await pump.sleep(SPLIT_STEP_MS);
  }
}

export const CONTINUE_SIZE = { width: 560, height: 420 };

export function continueChat() {
  const target = focused();
  const pane = target?.pane;
  if (!pane || pane !== props()?.pane) return;
  if (!target.terminal) {
    failed("Focus a terminal first, then use Continue in chat.", "info");
    return;
  }
  try {
    openOverlay({ mod: "agent-chat", kind: "dialog", ...CONTINUE_SIZE, props: { continue: { terminal: target.terminal, pane, space: target.space ?? null, cwd: target.cwd ?? null } } });
  } catch (error) {
    failed(`Herdr could not open Continue in chat: ${String(error?.message ?? error)}`);
  }
}

export const OPEN_OVERLAY = { mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1 };

export function newChatTab() {
  const target = focused();
  if (!target?.pane || target.pane !== props()?.pane) return;
  if (!target.space) {
    failed("Herdr does not say which space the focused pane is in, so no chat tab was opened.");
    return;
  }
  try {
    openOverlay({ ...OPEN_OVERLAY, props: { open: { space: target.space } } });
  } catch (error) {
    failed(`Herdr could not open a chat tab: ${String(error?.message ?? error)}`);
  }
}

let taking = false;

function tryRun(name, args) {
  try {
    run(name, args);
  } catch {}
}

export async function chatInPlace(p, pump, auto = false) {
  if (!p?.terminal || taking) return;
  taking = true;
  let took = false;
  const untake = () => {
    setShared(TAKING_KEY, withoutTaking(shared(TAKING_KEY), p.terminal, Date.now()));
    took = false;
  };
  try {
    const space = spaces().find((item) => (item.tabs ?? []).some((tab) => tab.id === p.tab));
    if (!space) {
      failed("Herdr does not list this terminal's tab in a space, so no chat was opened.");
      return;
    }
    if (auto && takingNow(shared(DECLINED_KEY), p.terminal, Date.now())) return;
    if (takingNow(shared(TAKING_KEY), p.terminal, Date.now())) {
      if (auto) return;
      failed("A switch of this terminal to a chat already runs. Wait for its outcome.", "info");
      return;
    }
    setShared(TAKING_KEY, withTaking(shared(TAKING_KEY), p.terminal, Date.now()));
    took = true;
    const token = randomUUID();
    const alone = panes().filter((item) => item.tab === p.tab).length === 1;
    const chat = await splitChat({ pane: p.pane, props: { takeover: token } }, pump);
    if (!chat) return untake();
    const fill = alone || Boolean(p.zoomed);
    if (!auto) {
      if (fill && !panes().find((item) => item.pane === chat)?.zoomed) tryRun("pane.zoom", { pane: chat });
      try {
        run("pane.swap", { pane: chat, target: p.pane });
      } catch (error) {
        failed(`Herdr could not put the chat in the terminal's place: ${String(error?.message ?? error)}. The terminal stays.`);
        if (p.zoomed) tryRun("pane.zoom", { pane: p.pane });
        tryRun("pane.close", { pane: chat });
        return untake();
      }
    }
    setShared(TAKEOVER_KEY, withTakeover(shared(TAKEOVER_KEY), token, { terminal: p.terminal, pane: p.pane, chat, machine: space.machine ?? null, cwd: p.cwd ?? null, auto, fill }, Date.now()));
  } catch (error) {
    failed(`Continue in chat stopped: ${String(error?.message ?? error)}`);
    if (took) {
      try {
        untake();
      } catch {}
    }
  } finally {
    taking = false;
  }
}

export function terminalInPlace(pane) {
  const session = hostedOf(shared(HOSTED_KEY), pane);
  if (!session) return;
  setShared(SWITCH_KEY, withSwitch(shared(SWITCH_KEY), pane, session, Date.now()));
  try {
    run("agent-chat.switch");
  } catch (error) {
    failed(`Herdr could not reach the chat: ${String(error?.message ?? error)}`);
  }
}

const VIEW_ICONS = { terminal: "terminal", chat: "message-square" };

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    this.toolsWidth = 0;
    this.watched = null;
    this.seen = false;
    this.settled = null;
    this.probing = null;
    if (checking()) return;
    this.pump = createPump(() => Date.now());
    cx.timer.every(PUMP_MS, (cx) => this.pump.run(cx, (error) => failed(String(error?.message ?? error))));
    cx.timer.every(HANDBACK_MS, (cx) => this.watch(cx));
    let seen = new Map();
    const io = { own: () => props()?.pane, terminals: () => terminals(), panes: () => panes(), machines: () => machines(), shared: (key) => shared(key), setShared: (key, value) => setShared(key, value), hc: (args) => hc(args), now: () => Date.now() };
    cx.timer.every(SWEEP_MS, () => {
      seen = sweep(seen, io);
    });
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "continue") continueChat();
        if (command === "newtab") newChatTab();
        this.pump.mark();
      }
    });
  }

  watch(cx) {
    const p = this.me();
    if (p?.terminal !== this.watched) Object.assign(this, { watched: p?.terminal, seen: false, settled: null });
    const state = claudeIn(terminals(), p?.terminal);
    const { seen, fire } = handback(this.seen, state);
    this.seen = seen;
    if (state === null) this.settled = null;
    if (fire) cx.spawn(async () => chatInPlace(p, this.pump, true));
    else if (state === "gone" || state === "unknown") this.probe(p.terminal);
    this.look(p);
  }

  probe(terminal) {
    if (this.settled === terminal || probeOpen(this.probing, Date.now())) return;
    const at = Date.now();
    this.probing = at;
    Promise.resolve().then(() => exec("/bin/sh", ["-c", HC_LINE, "sh", "get", "--json", terminal], { timeout: PROBE_MS })).catch(() => null).then((result) => {
      if (this.probing !== at) return;
      this.probing = null;
      const p = this.me();
      const state = claudeIn(terminals(), terminal);
      if (!probeOpen(at, Date.now()) || p?.terminal !== terminal || state === null || state === "running") return;
      const { seen, fire, settled } = lineback(this.seen, lineIn(result));
      this.seen = seen;
      if (settled) this.settled = terminal;
      if (fire) chatInPlace(p, this.pump, true);
    });
  }

  host(p) {
    return p?.mod === "agent-chat" ? chatHost(terminals(), hostedOf(shared(HOSTED_KEY), p.pane)) : null;
  }

  look(p) {
    if (!p?.focused || window()?.active !== true) return;
    const host = this.host(p);
    const turn = unseenTurn(host);
    const key = turn === null ? null : `${host.address}:${turn}`;
    if (!key || key === this.looked) return;
    this.looked = key;
    const retry = () => { if (this.looked === key) this.looked = null; };
    Promise.resolve().then(() => hc(["label", host.address, `${SEEN_LABEL}=${turn}`])).then((result) => { if (result?.code !== 0) retry(); }, retry);
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, act, shown, { tip = null } = {}) {
    return div()
      .id(id)
      .flex_none()
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .when(shown, el => el
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .when(Boolean(tip), el => el.role("button").accessibility_label(tip).tooltip(tip))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          act(cx);
        }))
      .child(svg(`mods/agent-chat-pane/${icon}.svg`).size(14));
  }

  views(p) {
    const pane = p.pane;
    if (p.mod === "agent-chat") return hostedOf(shared(HOSTED_KEY), pane) ? { view: "terminal", show: () => terminalInPlace(pane), tip: "Continue in a terminal" } : null;
    if (!p.terminal) return null;
    return { view: "chat", show: (cx) => cx.spawn(async () => chatInPlace(panes().find((item) => item.pane === pane), this.pump)), tip: "Continue in chat" };
  }

  tools(t, p, hovered) {
    const pane = p.pane;
    const command = (name, args) => () => run(name, args);
    const views = this.views(p);
    return h_flex()
      .id(`ph-tools-${pane}`)
      .absolute()
      .top_0()
      .bottom_0()
      .right_0()
      .pl(8)
      .gap(8)
      .items_center()
      .on_size_change((measured, cx) => {
        const width = measured.width / uiZoom();
        if (width === this.toolsWidth) return;
        this.toolsWidth = width;
        cx.notify();
      })
      .when(Boolean(views), el => el.child(this.button(t, `ph-${views.view}-${pane}`, VIEW_ICONS[views.view], views.show, hovered, { tip: views.tip })))
      .child(this.button(t, `ph-r-${pane}`, "split-right", command("pane.split", { direction: "right", pane }), hovered))
      .child(this.button(t, `ph-d-${pane}`, "split-down", command("pane.split", { direction: "down", pane }), hovered))
      .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", command("pane.zoom", { pane }), hovered))
      .child(this.button(t, `ph-x-${pane}`, "close", command("pane.close", { pane }), hovered));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    const background = p.program_background;
    const t = background ? programInk(theme(), background) : theme();
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const status = p.mod === "agent-chat" ? chatStatus(this.host(p)) : p.status;
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(14)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().id(`ph-name-${pane}`).min_w(0).truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/agent-chat-pane/unzoom.svg").size(12))
        .child(`Zoomed · ${panes().filter(o => o.tab === p.tab).length} panes`)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .child(h_flex()
        .id(`ph-end-${pane}`)
        .flex_none()
        .h_full()
        .items_center()
        .when(["working", "blocked", "done"].includes(status), el => el.child(this.mark(t, pane, status)))
        .child(div()
          .id(`ph-reveal-${pane}`)
          .relative()
          .flex_none()
          .h_full()
          .overflow_hidden()
          .w(this.hovered ? this.toolsWidth : 0)
          .transition("width", { duration: 160, easing: "ease-out" })
          .child(this.tools(t, p, this.hovered))));
  }

  mark(t, pane, st) {
    if (st === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    if (st === "done") return div().id(`ph-dot-${pane}`).size(7).flex_none().rounded(4).bg(t.done);
    return div()
      .id(`ph-badge-${pane}`)
      .flex_none()
      .px(6)
      .h(18)
      .flex()
      .items_center()
      .rounded(5)
      .bg(t.blocked + "26")
      .text_size(10.5)
      .font_semibold()
      .text_color(t.blocked)
      .child("Needs you");
  }
}
