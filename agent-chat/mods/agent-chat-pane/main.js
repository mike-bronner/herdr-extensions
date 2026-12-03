import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, focused, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, theme, home, layout } from "herdr";
import { randomUUID } from "crypto";
import { HOSTED_KEY, LATEST_KEY, PANES_KEY, SWITCH_KEY, TAKEOVER_KEY, TAKING_KEY, hostedOf, localTerminal, newChat, nextView, pairOf, shownOf, switchCommand, takingNow, withChat, withSwitch, withTakeover, withTaking, withoutTaking } from "./pair.js";

const SPLIT_MS = 500;
const SPLIT_STEP_MS = 50;

function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function uiZoom() {
  const value = Number(settings()?.zoom);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

export function toggle() {
  const pane = focused()?.pane;
  if (!pane || pane !== props()?.pane) return;
  const pair = pairOf(panes(), shared(PANES_KEY), pane);
  if (pair) run(...switchCommand(pair, nextView(pair, pane)));
}

const failed = (body, level = "error") => notify({ title: "Agent chat", body, level });

export async function terminalChat(cx) {
  const target = focused();
  const pane = target?.pane;
  if (!pane || pane !== props()?.pane) return;
  if (!localTerminal(target.terminal)) {
    failed("Focus a terminal on this computer first, then open Agent chat.", "info");
    return;
  }
  const chat = await splitChat({ pane, props: { terminal: target.terminal } }, cx);
  if (chat) setShared(PANES_KEY, withChat(shared(PANES_KEY), panes(), target.terminal, chat));
}

async function splitChat({ pane, props }, cx) {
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
    await cx.sleep(SPLIT_STEP_MS);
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

let taking = false;

function tryRun(name, args) {
  try {
    run(name, args);
  } catch {}
}

export async function chatInPlace(p, cx) {
  if (!p?.terminal || taking) return;
  const space = spaces().find((item) => (item.tabs ?? []).some((tab) => tab.id === p.tab));
  if (!space) {
    failed("Herdr does not list this terminal's tab in a space, so no chat was opened.");
    return;
  }
  if (takingNow(shared(TAKING_KEY), p.terminal, Date.now())) {
    failed("A switch of this terminal to a chat already runs. Wait for its outcome.", "info");
    return;
  }
  taking = true;
  setShared(TAKING_KEY, withTaking(shared(TAKING_KEY), p.terminal, Date.now()));
  const untake = () => setShared(TAKING_KEY, withoutTaking(shared(TAKING_KEY), p.terminal, Date.now()));
  try {
    const token = randomUUID();
    const alone = panes().filter((item) => item.tab === p.tab).length === 1;
    const chat = await splitChat({ pane: p.pane, props: { takeover: token } }, cx);
    if (!chat) return untake();
    if ((alone || p.zoomed) && !panes().find((item) => item.pane === chat)?.zoomed) tryRun("pane.zoom", { pane: chat });
    try {
      run("pane.swap", { pane: chat, target: p.pane });
    } catch (error) {
      failed(`Herdr could not put the chat in the terminal's place: ${String(error?.message ?? error)}. The terminal stays.`);
      if (p.zoomed) tryRun("pane.zoom", { pane: p.pane });
      tryRun("pane.close", { pane: chat });
      return untake();
    }
    setShared(TAKEOVER_KEY, withTakeover(shared(TAKEOVER_KEY), token, { terminal: p.terminal, pane: p.pane, chat, machine: space.machine ?? null, cwd: p.cwd ?? null }, Date.now()));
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

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    this.toolsWidth = 0;
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "toggle") toggle();
        else if (command === "chat") await terminalChat(cx);
        else if (command === "continue") continueChat();
        cx.notify();
      }
    });
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, act, shown, { marked = false, tip = null, tab = false } = {}) {
    return div()
      .id(id)
      .flex_none()
      .p(3)
      .rounded(4)
      .when(marked, el => el.bg(t.hover).text_color(t.foreground))
      .when(!marked, el => el.text_color(t.dim))
      .when(shown, el => el
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .when(Boolean(tip), el => el.role(tab ? "tab" : "button").accessibility_label(tip).tooltip(tip))
        .when(tab, el => el.aria_selected(marked))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          act(cx);
        }))
      .child(svg(`mods/agent-chat-pane/${icon}.svg`).size(14));
  }

  switcher(t, pane, hovered, { shown, show, tips }) {
    return h_flex()
      .id(`ph-views-${pane}`)
      .flex_none()
      .gap(2)
      .when(hovered, el => el.role("tab_list"))
      .child(this.button(t, `ph-terminal-${pane}`, "terminal", (cx) => show("terminal", cx), hovered, { marked: shown === "terminal", tip: tips.terminal, tab: true }))
      .child(this.button(t, `ph-chat-${pane}`, "message-square", (cx) => show("chat", cx), hovered, { marked: shown === "chat", tip: tips.chat, tab: true }));
  }

  views(p, pair) {
    const pane = p.pane;
    if (pair) return { shown: shownOf(pair), show: (view) => run(...switchCommand(pair, view)), tips: { terminal: "Show terminal", chat: "Show chat" } };
    const shown = p.mod === "agent-chat" ? (hostedOf(shared(HOSTED_KEY), pane) ? "chat" : null) : p.terminal ? "terminal" : null;
    if (!shown) return null;
    const show = (view, cx) => {
      if (view === shown) return;
      if (view === "terminal") terminalInPlace(pane);
      else cx.spawn(async (cx) => chatInPlace(panes().find((item) => item.pane === pane), cx));
    };
    return { shown, show, tips: { terminal: "Continue in a terminal", chat: "Continue in chat" } };
  }

  tools(t, p, pair, chat, hovered) {
    const pane = p.pane;
    const command = (name, args) => () => run(name, args);
    const views = this.views(p, pair);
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
      .when(chat, el => el.child(this.button(t, `ph-latest-${pane}`, "arrow-down", () => setShared(LATEST_KEY, { pane, at: Date.now() }), hovered, { tip: "Jump to latest" })))
      .when(Boolean(views), el => el.child(this.switcher(t, pane, hovered, views)))
      .child(this.button(t, `ph-r-${pane}`, "split-right", command("pane.split", { direction: "right", pane }), hovered))
      .child(this.button(t, `ph-d-${pane}`, "split-down", command("pane.split", { direction: "down", pane }), hovered))
      .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", command("pane.zoom", { pane }), hovered))
      .child(this.button(t, `ph-x-${pane}`, "close", command("pane.close", { pane }), hovered));
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    const pair = pairOf(panes(), shared(PANES_KEY), pane);
    const chat = pair?.chat.pane === pane;
    const shown = chat ? pair.terminal : p;
    const name = shown.name || ((shown.program?.agent || shown.program?.shell) && shown.program.name) || shown.title || shown.program?.name || "shell";
    const pic = icon(shown.program, 14, t.dim);
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().id(`ph-name-${pane}`).min_w(0).truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(shown.cwd)))
      .child(h_flex()
        .id(`ph-end-${pane}`)
        .flex_none()
        .h_full()
        .items_center()
        .when(["working", "blocked", "done"].includes(shown.status), el => el.child(this.mark(t, pane, shown.status)))
        .child(div()
          .id(`ph-reveal-${pane}`)
          .relative()
          .flex_none()
          .h_full()
          .overflow_hidden()
          .w(this.hovered ? this.toolsWidth : 0)
          .transition("width", { duration: 160, easing: "ease-out" })
          .child(this.tools(t, p, pair, chat, this.hovered))));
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
