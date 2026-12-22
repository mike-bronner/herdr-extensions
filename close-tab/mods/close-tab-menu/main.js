import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, window, spaces } from "herdr";

const MAC = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" };
const OTHER = { ctrl: "Ctrl", alt: "Alt", shift: "⇧", cmd: "Super" };

export function shortcut(actions, list, mac) {
  const bound = list.find((k) => k.section === "global" && actions.includes(k.action))?.keys;
  if (!bound || /\s/.test(bound.trim())) return "";
  const parts = bound.split("-");
  const key = parts.pop();
  const names = mac ? MAC : OTHER;
  if (parts.some((p) => !names[p])) return bound;
  const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
  return [...Object.keys(names).filter((m) => parts.includes(m)).map((m) => names[m]), label].join(mac ? "" : " ");
}

export function closeTab(id) {
  const space = spaces().find((s) => s.tabs.some((tab) => tab.id === id));
  if (space?.tabs.length === 1) openOverlay({ mod: "close-tab", kind: "dialog", width: 460, props: { tab: id } });
  else run("tab.close", { id });
}

function items(target) {
  return [
    { label: "Rename", icon: "square-pen", actions: ["tab.rename"], go: () => run("tab.rename", { id: target.id }) },
    { label: "New tab", icon: "plus", actions: ["tab.new"], go: () => run("tab.new", { space: target.space }) },
    { label: "Close", icon: "x", actions: ["mod.open:close-tab", "tab.close"], go: () => closeTab(target.id) },
  ];
}

export default class CloseTabMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(i) {
    const it = items(props()?.target ?? {})[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    it.go();
  }

  render(cx) {
    const t = theme();
    const list = items(props()?.target ?? {});
    const bound = keys();
    const mac = window()?.platform === "macos";
    return v_flex()
      .id("close-tab-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(list.map((it, i) =>
        v_flex()
          .when(it.label === "Close", (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(h_flex()
            .id(`mi-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click(() => this.choose(i))
            .child(svg(`mods/workspace-chrome/${it.icon}.svg`).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(it.label))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it.actions, bound, mac))))));
  }
}
