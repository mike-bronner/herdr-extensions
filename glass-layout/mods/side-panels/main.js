import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, checking, run, theme, shared, layout, window, nextCommand } from "herdr";
import { ACTIONS, BINDINGS, BLOCK, CAPTIONS, CARD, CARD_NODES, KEYS, KEY_CONTEXT, PANEL_NODES, PANELS, captionSize, captionsWidth, findNode, offered, openFill, placedBlock, savedChoices, shownOf } from "./group.js";

const CLEAR = "#00000000";
const both = seen => seen.panel && seen.card;
let keysBound = false;

export default class SidePanels extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.at = null;
    this.ids = [];
    this.captions = [];
    this.cardNodes = [];
    this.panelNodes = [];
    this.state = { panel: false, card: false, active: null };
    this.pending = null;
    this.repaired = false;
    this.aligning = null;
    if (checking()) return;
    this.bindKeys(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command !== "focus" && command !== "focus-last") continue;
        this.at = command === "focus-last" ? this.captions[0] ?? null : null;
        this.focus.focus();
        cx.notify();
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

  key(command, cx) {
    const onPills = !this.captions.includes(this.at), group = onPills ? this.ids : this.captions;
    if (command === "leave") {
      run("pane.go", { direction: "down" });
    } else if (command === "next-group" || command === "prev-group") {
      const other = onPills ? this.captions : this.ids;
      if ((command === "next-group") === onPills && other.length) this.at = onPills ? other[0] : this.firstPill();
      else run(`sheet-tabs-browser.${command === "next-group" ? "focus-first" : "focus-last"}`);
    } else if (command === "activate") {
      if (this.ids.includes(this.at)) this.toggle(this.at, cx);
      else if (this.captions.includes(this.at)) run(CAPTIONS[this.at]);
    } else {
      const i = group.indexOf(this.at) + (command === "next" ? 1 : -1);
      this.at = group[Math.min(group.length - 1, Math.max(0, i))] ?? null;
    }
    cx.notify();
  }

  firstPill() {
    return this.ids.find(id => this.on(id)) ?? this.ids[0] ?? null;
  }

  fit(root, w) {
    const block = placedBlock(root, "side-panels");
    const want = BLOCK + captionsWidth(w.platform);
    if (!block || this.fitted === want || block.size?.px === want) return;
    this.fitted = want;
    run("layout.resize", { id: block.id, px: want });
  }

  on(id) {
    return shownOf(this.state) === id;
  }

  toggle(id, cx) {
    const value = this.on(id) ? null : id;
    if (this.space !== undefined) this.save(this.space, value);
    this.show(value, cx);
  }

  save(space, value) {
    const choices = savedChoices();
    if (checking() || choices[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...choices, [space]: value }));
  }

  show(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    const from = this.state, card = value === CARD, panel = Boolean(value) && !card;
    if (from.card && !card) for (const id of this.cardNodes) run("layout.hide", { id });
    if (from.panel && !panel) for (const id of this.panelNodes) run("layout.hide", { id });
    if (panel && from.active !== value) run("layout.select", { stack: "panel-body", child: value });
    if (panel && !from.panel) for (const id of this.panelNodes) run("layout.show", { id });
    if (card && !from.card) for (const id of this.cardNodes) run("layout.show", { id });
    this.state = { panel, card, active: panel ? value : from.active };
  }

  align(root, seen) {
    const off = [...this.cardNodes.map(id => [id, !seen.card]), ...this.panelNodes.map(id => [id, !seen.panel])]
      .filter(([id, hidden]) => Boolean(findNode(root, id)?.hidden) !== hidden);
    const key = JSON.stringify(off);
    if (key === this.aligning) return;
    this.aligning = key;
    for (const [id, hidden] of off) run(hidden ? "layout.hide" : "layout.show", { id });
  }

  sync(space, seen, cx, root) {
    if (space?.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space?.id;
      this.pending = null;
      this.state = seen;
      const stored = space ? savedChoices()[space.id] : null;
      const want = this.ids.includes(stored) ? stored : null;
      if (space && switching && (both(seen) || want !== shownOf(seen))) {
        this.repaired = both(seen);
        this.show(want, cx);
        return;
      }
    }
    if (this.pending && (both(seen) || this.pending.want !== shownOf(seen))) return;
    this.pending = null;
    this.state = seen;
    if (both(seen)) {
      if (!this.repaired) {
        this.repaired = true;
        this.show(seen.active, cx);
      }
      return;
    }
    this.repaired = false;
    this.align(root, seen);
    if (!space) return;
    const now = shownOf(seen), stored = savedChoices()[space.id];
    if (now !== null || typeof stored !== "string" || this.ids.includes(stored)) this.save(space.id, now);
  }

  render(cx) {
    const t = theme();
    const root = layout();
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body"), card = findNode(root, CARD);
    const picked = shared("workspace.panels");
    this.ids = offered(Array.isArray(picked) ? picked : ["files", "changes"], body, card);
    this.cardNodes = CARD_NODES.filter(id => findNode(root, id));
    this.panelNodes = PANEL_NODES.filter(id => findNode(root, id));
    const w = window();
    this.captions = w?.buttons ? Object.keys(CAPTIONS) : [];
    if (w?.buttons) this.fit(root, w);
    this.sync(spaces().find(s => s.active), { panel: Boolean(panel && !panel.hidden), card: Boolean(card && !card.hidden), active: body?.active ?? null }, cx, root);
    const focused = this.focus.is_focused();
    if (focused && !this.ids.includes(this.at) && !this.captions.includes(this.at)) this.at = this.firstPill() ?? this.captions[0] ?? null;
    const stop = (_e, cx) => cx.stop_propagation();
    const pill = id => {
      const [label, icon] = PANELS[id];
      const on = this.on(id);
      return div().id(`panel-${id}`).h(28).w(32).flex_none().flex().items_center().justify_center()
        .rounded(14).border_2().border_color(focused && this.at === id ? t.accent : CLEAR).when(on, el => el.bg(openFill(t))).text_color(on ? t.accent : t.foreground)
        .when(!on, el => el.hover(s => s.bg(t.hover))).accessibility_label(on ? `${label}, shown` : label).tooltip(label)
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.toggle(id, cx); }).child(svg(icon).size(15));
    };
    const keys = Object.entries(ACTIONS).reduce((el, [name, command]) => el.on_action(name, (_e, cx) => this.key(command, cx)),
      div().id("side-panel-keys").absolute().size(0).key_context(KEY_CONTEXT).track_focus(this.focus))
      .on_key_down((e, cx) => { if (this.keysUnbound && KEYS[e.keystroke]) this.key(KEYS[e.keystroke], cx); });
    const windows = w?.platform === "windows", size = captionSize(w?.platform);
    const caption = (id, name, label) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(windows ? 6 : size / 2).when(!windows, el => el.bg(t.raised)).border_2().border_color(focused && this.at === id ? t.accent : CLEAR)
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).accessibility_label(label).tooltip(label)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run(CAPTIONS[id]); })
      .child(svg(`mods/sheet-tabs-browser/win-${name}.svg`).size(windows ? 16 : 14));
    return h_flex().id("side-panels").relative().size_full().pr(12).gap(12).items_center().justify_end()
      .child(keys)
      .when(this.ids.length > 0, el => el.child(h_flex().id("panel-capsule").h(36).px(4).gap(2).flex_none().items_center().rounded(18)
        .bg(t.raised).border_1().border_color(t.border).shadow_sm()
        .children(this.ids.map(pill))))
      .when(this.captions.length > 0, el => el.child(h_flex().id("window-buttons").gap(8).flex_none().items_center()
        .child(caption("minimize", "min", "Minimize"))
        .child(caption("maximize", w.maximized ? "restore" : "max", w.maximized ? "Restore" : "Maximize"))
        .child(caption("close-window", "close", "Close window"))));
  }
}
