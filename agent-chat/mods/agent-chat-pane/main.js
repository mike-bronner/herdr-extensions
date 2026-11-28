import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, focused, nextCommand, panes, props, run, setShared, shared, theme, home, layout } from "herdr";
import { ACTIVITY_KEY, LATEST_KEY, PANES_KEY, activityOf, nextView, pairOf, shownOf, switchCommand } from "./pair.js";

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

export function toggle() {
  const pane = focused()?.pane;
  if (!pane || pane !== props()?.pane) return;
  const pair = pairOf(panes(), shared(PANES_KEY), pane);
  if (pair) run(...switchCommand(pair, nextView(pair, pane)));
}

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        if (await nextCommand() === "toggle") toggle();
        cx.notify();
      }
    });
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/agent-chat-pane/${icon}.svg`).size(14));
  }

  label(t, id, text, marked, act) {
    return div()
      .id(id)
      .flex_none()
      .px(8)
      .h(20)
      .flex()
      .items_center()
      .rounded(5)
      .text_size(12)
      .cursor_pointer()
      .when(marked, el => el.bg(t.hover).text_color(t.foreground).font_medium())
      .when(!marked, el => el.text_color(t.dim))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act();
      })
      .child(text);
  }

  switcher(t, pair, pane) {
    const shown = shownOf(pair);
    const show = (view) => () => run(...switchCommand(pair, view));
    return h_flex()
      .id(`ph-views-${pane}`)
      .flex_none()
      .p(2)
      .gap(2)
      .rounded(6)
      .child(this.label(t, `ph-terminal-${pane}`, "Terminal", shown === "terminal", show("terminal")))
      .child(this.label(t, `ph-chat-${pane}`, "Chat", shown === "chat", show("chat")));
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
    const st = shown.status;
    const doing = pair ? activityOf(shared(ACTIVITY_KEY), pair.terminal.terminal, st) : "";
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
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(shown.cwd)))
      .when(Boolean(doing), el => el.child(div().id(`ph-doing-${pane}`).flex_shrink(1).min_w(0).max_w(360).truncate().text_color(t.foreground).child(doing)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(chat, el => el.child(this.label(t, `ph-latest-${pane}`, "Latest", false, () => setShared(LATEST_KEY, { pane, at: Date.now() }))))
      .when(Boolean(pair), el => el.child(this.switcher(t, pair, pane)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
