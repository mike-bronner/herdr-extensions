import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, checking, run, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, props, readTextFile, appHome } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";
import { SIDE_PANELS, panelIds, placesMod } from "./panels.js";
import { ACTIONS, BINDINGS, KEYS, KEY_CONTEXT, current, edge, leaves, move } from "./focus.js";
import { capsuleRoom, capsuleShift, centerInsets, headingRoom, sheetInset } from "./center.js";


const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;
const TOOLBAR_TABS = 160;
const TOOLBAR_TITLE = 232;
const CLEAR = "#00000000";
const HALO = 4;
const PANELS = { files: ["Files", "mods/files/file.svg"], changes: ["Changes", "mods/changes/changes.svg"], browser: ["Browser", "mods/sheet-tabs-browser/browser.svg"] };
let keysBound = false;

function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export function statusMark(status) {
  return status === "working" ? { shape: "spinner", label: "Working" }
    : status === "blocked" ? { shape: "badge", label: "Needs you" }
    : status === "done" ? { shape: "check", label: "Done" }
    : null;
}

export function subtitle(tabs) {
  const count = st => tabs.filter(tab => tab.status === st).length;
  return [`${tabs.length} ${tabs.length === 1 ? "tab" : "tabs"}`, count("blocked") && `${count("blocked")} ${count("blocked") === 1 ? "needs" : "need"} you`, count("working") && `${count("working")} working`].filter(Boolean).join(" · ");
}

function luminance(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function inkOn(hex) {
  return contrast(hex, "#000000") >= contrast(hex, "#ffffff") ? "#000000" : "#ffffff";
}

const ringOn = (accent, ground) => contrast(accent, ground) >= 3 ? accent : inkOn(ground);

const translucent = color => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);
const grounded = t => translucent(t.background) ? { ...t, background: t.surface } : t;

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    this.toolbar = props()?.style === "toolbar";
    this.restoreButton = props()?.restore_sidebar !== false;
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.controls = [];
    this.at = null;
    this.atIndex = null;
    this.focus = cx.focus_handle();
    this.sizes = {};
    this.closeDialog = false;
    if (checking()) return;
    this.bindKeys(cx);
    cx.spawn(async (cx) => {
      this.closeDialog = await readTextFile(`${appHome()}/mods/close-tab/main.js`).then((text) => text !== null, () => false);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (!["focus", "focus-first", "focus-last"].includes(command)) continue;
        this.at = command === "focus" ? null : edge(this.controls, command);
        this.atIndex = null;
        this.takeFocus(cx);
      }
    });
  }

  bindKeys(cx) {
    if (keysBound) return;
    try {
      cx.bind_keys(BINDINGS);
      keysBound = true;
    } catch {
      this.keysUnbound = true;
    }
  }

  takeFocus(cx) {
    this.focus.focus();
    cx.notify();
  }

  key(command, cx) {
    if (command === "leave") {
      run("pane.go", { direction: "down" });
    } else if (command === "activate") {
      this.controls.find(c => c.id === this.at)?.activate(cx);
    } else if (this.handoff && leaves(this.controls, current(this.controls, this.at, this.atIndex), command)) {
      run(`${SIDE_PANELS}.${command === "next-group" ? "focus" : "focus-last"}`);
    } else {
      this.at = move(this.controls, current(this.controls, this.at, this.atIndex), command);
      this.atIndex = this.controls.findIndex(c => c.id === this.at);
      const tab = this.controls[this.atIndex]?.tab;
      if (tab !== undefined) this.scroll.scroll_to_item(tab);
    }
    cx.notify();
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  keyboard({ space, shown, restoring, w, closable, panelButtons, panelOn }) {
    const newTab = () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
    this.controls = [
      ...(restoring ? [{ id: "restore-sidebar", group: "sidebar", activate: toggleSidebar }] : []),
      ...shown.flatMap((c, tab) => [
        { id: `tab-${c.id}`, group: "tabs", tab, entry: c.active, mouse: true, activate: () => run("tab.select", { id: c.id }) },
        ...(closable(c) ? [{ id: `close-${c.id}`, group: "tabs", tab, activate: () => this.closeTab(space, c) }] : []),
      ]),
      { id: "tab-new", group: "tabs", activate: newTab },
      ...panelButtons.map(id => ({ id: `panel-${id}`, group: "panels", activate: cx => this.choosePanel(space, panelOn(id) ? null : id, cx) })),
      ...(w?.buttons ? [
        { id: "minimize", group: "window", activate: () => run("window.minimize") },
        { id: "maximize", group: "window", activate: () => run("window.maximize") },
        { id: "close-window", group: "window", activate: () => run("window.close") },
      ] : []),
    ];
    const focused = this.focus.is_focused();
    if (focused) {
      this.at = current(this.controls, this.at, this.atIndex);
      this.atIndex = this.controls.findIndex(c => c.id === this.at);
    }
    const held = focused && this.controls.some(c => c.id === this.at);
    const clicks = held && !this.controls.find(c => c.id === this.at).mouse;
    const command = (el, [name, cmd]) => el.on_action(name, (_e, cx) => this.key(cmd, cx));
    return {
      ring: id => held && this.at === id,
      act: id => (_e, cx) => { cx.stop_propagation(); this.controls.find(c => c.id === id)?.activate(cx); },
      keyed: el => Object.entries(ACTIONS).reduce(command, el.key_context(KEY_CONTEXT))
        .on_key_down((e, cx) => { if (this.keysUnbound && KEYS[e.keystroke] && !(clicks && KEYS[e.keystroke] === "activate")) this.key(KEYS[e.keystroke], cx); }),
      keys: div().id("toolbar-keys").absolute().size(0).when(!held, el => el.track_focus(this.focus)),
    };
  }

  closeTab(space, c) {
    if (this.closeDialog && space.tabs.length === 1) openOverlay({ mod: "close-tab", kind: "dialog", width: 460, props: { tab: c.id } });
    else run("tab.close", { id: c.id });
  }

  tabMenu(space, c) {
    openOverlay({ mod: this.closeDialog ? "close-tab-menu" : "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } });
  }

  tabMouse(el, c, i, shown, space) {
    return el
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
      .on_mouse_up("left", () => {
        const from = this.pressed; this.pressed = null;
        if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
        else run("tab.select", { id: c.id });
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.tabMenu(space, c); });
  }

  render(cx) {
    const t = grounded(theme());
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), system = window();
    this.handoff = placesMod(root, SIDE_PANELS);
    const w = this.handoff && system ? { ...system, buttons: false } : system;
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const picked = shared("workspace.panels");
    const enabled = Array.isArray(picked) ? picked : ["files", "changes"];
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const panels = this.handoff ? [] : panelIds(enabled, body);
    const windows = w?.platform === "windows";
    const rowWidth = this.rowWidth ?? Infinity;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restoring = Boolean(sidebar?.hidden) && this.restoreButton;
    const restore = restoring ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const left = Math.max((this.toolbar ? sheetInset(root) : null) ?? (compact ? 4 : 11), lightsPadding);
    const right = compact ? 4 : 12;
    if (!this.handoff) this.syncPanel(space, panel, body, panels, cx);
    const panelOn = id => Boolean(panel && !panel.hidden && body?.active === id);
    const row = { t, root, space, shown, active, allPanes, restoring, w, panels, panelOn, windows, rowWidth, captions, restore, compact, left, right };
    return (this.toolbar ? this.renderToolbar(row) : this.renderSheet(row))
      .on_size_change(({ width }, cx) => {
        if (width / settings().zoom === this.rowWidth) return;
        this.rowWidth = width / settings().zoom;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e));
  }

  renderSheet({ t, space, shown, active, allPanes, restoring, w, panels, panelOn, windows, rowWidth, captions, restore, compact, left, right }) {
    const selected = shown[active]?.id;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    const panelWidths = (panels.includes("files") ? 64 : 0) + (panels.includes("changes") ? 86 : 0) + (panels.includes("browser") ? 86 : 0);
    const iconWidths = panels.filter(panel => panel === "files" || panel === "changes" || panel === "browser").length * 32;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;
    const panelButtons = panelIcons ? Object.keys(PANELS).filter(id => panels.includes(id)) : [];
    const { ring, act, keyed, keys } = this.keyboard({ space, shown, restoring, w, closable: c => c.active && !narrowTab, panelButtons, panelOn });
    const focusRing = (el, ground) => el.border_2().border_color(CLEAR).track_focus(this.focus)
      .focus(s => s.border_color(ground ? ringOn(t.accent, ground) : t.accent));
    const inset = (id, px) => px - (ring(id) ? 2 : 0);

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(act(id)).child(icon).when(ring(id), focusRing);
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/sheet-tabs-browser/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ground = c.active && (sheetColor ?? t.background);
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const id = `tab-${c.id}`, close = `close-${c.id}`;
      const tab = this.tabMouse(h_flex().id(id).h(TAB_HEIGHT).px(inset(id, squeeze ? 4 : 13)).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .when(ring(id), el => focusRing(el, ground)), c, i, shown, space)
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(close).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click(act(close)).child(svg("mods/pane/close.svg").size(12))
          .when(ring(close), el => focusRing(el.rounded(4), ground))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    const panelButton = key => {
      const [label, icon] = PANELS[key];
      const on = panelOn(key), id = `panel-${key}`;
      return h_flex().id(id).h(28).px(inset(id, 9)).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(on ? `${label}, shown` : label).when(!panelLabels, el => el.tooltip(label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(act(id)).child(svg(icon).size(14)).when(panelLabels, el => el.child(label))
        .when(ring(id), focusRing);
    };
    const windowIcon = name => svg(`mods/sheet-tabs-browser/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return keyed(h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right))
      .child(keys)
      .when(restoring, el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(act("restore-sidebar")).child(svg("mods/workspace-chrome/sidebar.svg").size(15))
          .when(ring("restore-sidebar"), focusRing))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab")))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .children(panelButtons.map(panelButton))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", !windows, captionSize)))));
  }

  renderToolbar({ t, root, space, shown, active, allPanes, restoring, w, panels, panelOn, windows, rowWidth, compact, left, right }) {
    const offered = Object.keys(PANELS).filter(id => panels.includes(id));
    const captionWidth = w?.buttons ? (compact ? 3 * 20 + 2 * 4 : 3 * (windows ? 28 : 22) + 2 * 8) + 12 : 0;
    const room = rowWidth - left - right - (restoring ? 32 + 12 : 0) - captionWidth;
    const panelWidth = offered.length ? offered.length * (32 + HALO) - HALO + 10 + 12 : 0;
    const showPanels = room >= TOOLBAR_TABS + panelWidth;
    const showTitle = showPanels && room >= TOOLBAR_TABS + panelWidth + TOOLBAR_TITLE;
    const panelButtons = showPanels ? offered : [];
    const tabWidth = room - (showPanels ? panelWidth : 0) - (showTitle ? TOOLBAR_TITLE : 0) - 2 * 12 - 32 - 10 - HALO;
    const { ring, act, keyed, keys } = this.keyboard({ space, shown, restoring, w, closable: c => c.active, panelButtons, panelOn });
    const hasLead = restoring || showTitle, hasTrail = panelButtons.length > 0 || Boolean(w?.buttons);
    const row = { width: rowWidth, left, right, lead: hasLead ? this.sizes.lead : 0, trail: hasTrail ? this.sizes.trail : 0 };
    const clipped = this.scroll.content_size().width - this.sizes.tabs;
    const insets = centerInsets(root), capsuleWidth = this.sizes.capsule + (clipped > 0 ? clipped : 0);
    const shift = capsuleShift({ ...row, insets, capsule: capsuleWidth });
    const restoreWidth = restoring ? 32 + 12 : 0;
    const headRoom = headingRoom({ ...row, insets, capsule: capsuleWidth }) - restoreWidth;
    const titleWidth = Math.max(TOOLBAR_TITLE - 12, Number.isFinite(headRoom) ? headRoom : 0);
    const lead = showTitle ? Math.min(row.lead, restoreWidth + titleWidth) : row.lead;
    const chrome = this.sizes.capsule - this.sizes.tabs + 2 * HALO;
    const activeWidth = [capsuleRoom({ ...row, lead }) - chrome, tabWidth].find(Number.isFinite);
    const measure = key => ({ width }, cx) => {
      if (this.sizes[key] === width / settings().zoom) return;
      this.sizes[key] = width / settings().zoom;
      cx.notify();
    };
    const stop = (_e, cx) => cx.stop_propagation();
    const halo = (el, id, radius, focused = s => s) => el.when(ring(id), el => el.m(-HALO).border(HALO).border_color(CLEAR).rounded(radius + HALO)
      .track_focus(this.focus).focus(s => focused(s.border_color(t.halo ?? t.accent))));
    const iconButton = (id, icon, label, on = false) => halo(div().id(id).flex_none(), id, 14)
      .accessibility_label(on ? `${label}, shown` : label).tooltip(label).on_mouse_down("left", stop).on_click(act(id))
      .child(div().relative().h(28).w(32).flex().items_center().justify_center().rounded(14)
        .when(on, el => el.bg(t.selected)).text_color(on ? t.accent : t.foreground).hover(s => s.bg(t.hover)).child(svg(icon).size(15))
        .when(on, el => el.child(div().absolute().bottom(3).left(14).size(4).rounded(2).bg(t.accent))));
    const capsule = (pad = 4, gap = HALO) => h_flex().h(36).px(pad).gap(gap).items_center().rounded(18)
      .bg(t.raised).border_1().border_color(t.border).shadow_sm();
    const glyph = c => {
      const mark = statusMark(c.status);
      if (!mark) return null;
      const el = mark.shape === "spinner" ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
        : mark.shape === "badge" ? h_flex().size(14).flex_none().rounded(7).bg(t.blocked).items_center().justify_center().text_size(10).font_bold().text_color(t.background).child("!")
        : svg("mods/workspace-chrome/circle-check.svg").size(13).flex_none().text_color(t.done);
      return el.accessibility_label(mark.label);
    };
    const segment = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const mark = glyph(c);
      const id = `tab-${c.id}`, close = `close-${c.id}`;
      return this.tabMouse(halo(h_flex().id(id).flex_none(), id, 14)
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .when(c.active && Number.isFinite(activeWidth), el => el.max_w(Math.max(0, activeWidth) + (ring(id) ? 2 * HALO : 0)))
        .accessibility_label(name).tooltip(name), c, i, shown, space)
        .child(h_flex().min_w(0).h(28).px(12).gap(6).items_center().rounded(14).text_size(13)
          .when(c.active, el => el.bg(t.background).font_medium())
          .when(!c.active, el => el.hover(s => s.bg(t.hover)))
          .text_color(c.active ? t.foreground : t.muted)
          .when(Boolean(program?.icon), el => el.child((program.tint ? svg(program.icon).size(14).text_color(c.active ? t.foreground : t.muted) : image(program.icon).size(14)).flex_none()))
          .child(div().min_w(0).max_w(180).truncate().child(name))
          .when(Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent).accessibility_label("Zoomed")))
          .when(Boolean(mark), el => el.child(mark))
          .when(c.active, el => el.child(halo(div().id(close).flex_none(), close, 8, s => s.text_color(t.foreground)).text_color(t.muted)
            .accessibility_label("Close tab").tooltip("Close tab").on_mouse_down("left", stop).on_click(act(close))
            .child(div().p(2).rounded(8).hover(s => s.bg(t.hover).text_color(t.foreground)).child(svg("mods/pane/close.svg").size(11))))));
    };
    const windowButton = (id, name, label) => halo(div().id(id).flex_none(), id, windows ? 6 : 11)
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(act(id))
      .child(div().size(compact ? 20 : windows ? 28 : 22).flex().items_center().justify_center().rounded(windows ? 6 : 11)
        .when(!windows, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .child(svg(`mods/sheet-tabs-browser/win-${name}.svg`).size(windows && !compact ? 16 : 14)));
    return keyed(h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right).gap(12).items_center())
      .child(keys)
      .when(hasLead, el => el.child(h_flex().id("toolbar-lead").flex_none().gap(12).items_center().on_size_change(measure("lead"))
        .when(restoring, el => el.child(iconButton("restore-sidebar", "mods/workspace-chrome/sidebar.svg", "Show sidebar")))
        .when(showTitle, el => el.child(capsule(14, 8).id("toolbar-title").flex_none().max_w(titleWidth).min_w(0)
          .child(div().min_w(0).max_w(titleWidth - 2 * 14 - 2 - 8).flex_shrink_0().text_size(13).font_semibold().text_color(t.foreground).truncate().child(space?.name ?? "Herdr"))
          .child(div().min_w(0).text_size(12).text_color(t.muted).truncate().child(subtitle(shown)))))))
      .child(div().flex_1())
      .child(capsule().id("tab-capsule").flex_initial().min_w(0).on_size_change(measure("capsule"))
        .when(shift > 0, el => el.ml(shift)).when(shift < 0, el => el.mr(-shift))
        .child(div().relative().flex_initial().min_w(0).mx(-HALO).my(-HALO)
          .child(h_flex().id("tab-scroll").min_w(0).px(HALO).py(HALO).gap(HALO).items_center().overflow_x_scroll().track_scroll(this.scroll)
            .on_size_change(({ width }, cx) => {
              this.sizes.tabs = width / settings().zoom;
              if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); }
            })
            .children(shown.map(segment)))
          .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().bottom(HALO - 4).left(HALO).right(HALO).h(6))))
        .child(iconButton("tab-new", "mods/workspace-chrome/plus.svg", "New tab")))
      .child(div().flex_1())
      .when(hasTrail, el => el.child(h_flex().id("toolbar-trail").flex_none().gap(12).items_center().on_size_change(measure("trail"))
        .when(panelButtons.length > 0, el => el.child(capsule().id("panel-capsule").flex_none()
          .children(panelButtons.map(id => iconButton(`panel-${id}`, PANELS[id][1], PANELS[id][0], panelOn(id))))))
        .when(Boolean(w?.buttons), el => el.child(h_flex().gap(compact ? 4 : 8).flex_none().items_center()
          .child(windowButton("minimize", "min", "Minimize"))
          .child(windowButton("maximize", w.maximized ? "restore" : "max", w.maximized ? "Restore" : "Maximize"))
          .child(windowButton("close-window", "close", "Close window"))))));
  }
}
