import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, focused, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, theme, home, layout } from "herdr";
import { LATEST_KEY, PANES_KEY, localTerminal, newChat, nextView, pairOf, shownOf, switchCommand, withChat } from "./pair.js";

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
  const before = panes();
  try {
    run("pane.split", { direction: "right", pane, mod: "agent-chat", props: { terminal: target.terminal } });
  } catch (error) {
    failed(`Herdr could not open a chat pane: ${String(error?.message ?? error)}`);
    return;
  }
  for (let waited = 0; ; waited += SPLIT_STEP_MS) {
    const chat = newChat(before, panes());
    if (chat) {
      setShared(PANES_KEY, withChat(shared(PANES_KEY), panes(), target.terminal, chat));
      return;
    }
    if (waited >= SPLIT_MS) {
      failed("Herdr could not open a chat pane.");
      return;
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
          act();
        }))
      .child(svg(`mods/agent-chat-pane/${icon}.svg`).size(14));
  }

  switcher(t, pair, pane, hovered) {
    const shown = shownOf(pair);
    const show = (view) => () => run(...switchCommand(pair, view));
    return h_flex()
      .id(`ph-views-${pane}`)
      .flex_none()
      .gap(2)
      .when(hovered, el => el.role("tab_list"))
      .child(this.button(t, `ph-terminal-${pane}`, "terminal", show("terminal"), hovered, { marked: shown === "terminal", tip: "Show terminal", tab: true }))
      .child(this.button(t, `ph-chat-${pane}`, "message-square", show("chat"), hovered, { marked: shown === "chat", tip: "Show chat", tab: true }));
  }

  tools(t, p, pair, chat, hovered) {
    const pane = p.pane;
    const command = (name, args) => () => run(name, args);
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
      .when(Boolean(pair), el => el.child(this.switcher(t, pair, pane, hovered)))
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
