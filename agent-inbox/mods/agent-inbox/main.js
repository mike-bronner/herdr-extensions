import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, keys, layout, nextCommand, openOverlay, props, readTextFile, run, spaces, theme, updates, window } from "herdr";
import { AgentList, allAgents, ring, sourceList } from "./agents.js";
import { SidebarMenu, formatShortcut, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";

const NEW_CHAT = "agent-inbox-new-chat";
const CHAT_MOD = "mods/agent-chat/main.js";
const EXPAND = "sheet-agents-expand";
const FOCUS_WATCH_MS = 100;
const openNewChat = () => openOverlay({ mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1, props: { open: { draft: true } } });
const translucent = color => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);
const grounded = t => translucent(t.background) ? { ...t, background: t.surface } : t;

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    this.flat = sourceList(options);
    const persist = !checking();
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist);
      this.scroll = ScrollHandle.new();
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
      this.focus = cx.focus_handle();
      this.chat = false;
      cx.spawn(async cx => {
        const text = await Promise.resolve().then(() => readTextFile(`${appHome()}/${CHAT_MOD}`)).catch(() => null);
        if (typeof text !== "string") return;
        this.chat = true;
        cx.notify();
      });
      if (persist) cx.spawn(async cx => {
        for (;;) {
          if (await nextCommand() !== "focus") continue;
          this.agents.resolve();
          this.focus.focus();
          cx.notify();
          this.watchFocus(cx);
        }
      });
    }
  }

  watchFocus(cx) {
    this.focusWatch ??= cx.timer.every(FOCUS_WATCH_MS, cx => {
      const focused = this.focus.is_focused();
      if (focused !== this.agents.keyboard) cx.notify();
      if (focused) return;
      this.focusWatch.cancel();
      this.focusWatch = null;
    });
  }

  agentKey(e, cx) {
    this.watchFocus(cx);
    if (!this.agents.key(e, cx)) return;
    cx.stop_propagation();
    cx.notify();
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  search(t, mac, width) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  top(t, narrow, mac, width) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "sheet-sidebar-toggle", "sidebar", label,
      toggleSidebar);
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      const rail = h_flex().size_full().justify_center();
      return hasLights && window()?.titlebar === "none" ? rail : rail.pt(11).items_center().child(toggle);
    }

    if (hasLights) return h_flex().size_full().pt(11).pr(8).items_center().justify_end().child(toggle);
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().child(this.search(t, mac, width)).child(toggle);
  }

  agentsTitle(t) {
    const list = allAgents();
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .when(!this.flat, el => el.text_size(11.5).font_medium().text_color(t.dim))
      .when(this.flat, el => el.text_size(11).font_semibold().text_color(t.muted)).child(title);
  }

  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const label = machine ?? "This computer";
    const openMachines = () => openOverlay({ mod: "agent-inbox", kind: "popup", width: 220, height: 320,
      props: { menu: "machines" } });
    const { app, mode } = updates();
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    if (narrow) return h_flex().size_full().items_center().justify_center()
      .child(this.button(t, "sheet-machines", machine ? "server" : "monitor", label, openMachines).w(22))
      .child(settings.w(22));

    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border)
      .child(h_flex().id("sheet-machines").h(28).min_w(0).px(8).gap(9).items_center().rounded(7)
        .text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(openMachines)
        .child(icon(machine ? "server" : "monitor", 15))
        .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 13)))
      .child(settings);
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t, narrow, mac, width) {
    const searchRow = mac && !narrow && !window()?.fullscreen;
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, narrow, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      .child(this.heading(t, narrow ? "" : "Spaces").mt(1).mx(narrow ? 0 : 8)
        .when(narrow, el => el.justify_center().px(0))
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  newChat(t) {
    const label = "Start a new chat";
    return ring(this.button(t, NEW_CHAT, "plus", label, openNewChat)
      .role("button").accessibility_label(label), this.agents.ringed(NEW_CHAT), t);
  }

  agentList(t, narrow) {
    const lead = this.chat ? [{ id: NEW_CHAT, controls: [{ id: NEW_CHAT, act: openNewChat }] }] : [];
    const tail = narrow ? [{ id: EXPAND, controls: [{ id: EXPAND, act: toggleSidebar }] }] : [];
    const rows = this.agents.rows(t, narrow, { flat: this.flat, keyboard: Boolean(this.focus?.is_focused()), lead, tail });
    return v_flex().id("sheet-agents-list").size_full().min_h(0).text_size(13)
      .when(Boolean(this.focus), el => el.track_focus(this.focus))
      .on_key_down((e, cx) => this.agentKey(e, cx))
      .on_mouse_down("left", (_e, cx) => this.watchFocus(cx))
      .child(this.heading(t, narrow ? "" : this.agentsTitle(t)).mx(narrow ? 0 : 8).mt(6)
        .when(narrow, el => el.justify_center().px(0)).when(Boolean(this.chat), el => el.child(this.newChat(t))))
      .when(!narrow && allAgents().length === 0, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").children(rows))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(ring(div().id(EXPAND).text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"), this.agents.ringed(EXPAND), t))));
  }

  render() {
    const t = grounded(theme());
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos", width);
      case "foot": return this.footer(t, narrow);
      case "agents": return this.agents ? this.agentList(t, narrow) : div().size_full();
      default: return this.spaces ? this.spaceList(t, narrow, window()?.platform === "macos", width) : div().size_full();
    }
  }
}
