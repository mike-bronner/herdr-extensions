import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, closeOverlay, layout, nextCommand, openOverlay, panes, props, run, setAgentOrder, setShared, settings, spaces, theme, updates, window } from "herdr";
import { COLORS, WIDTH, age, collapse, collapsed, expand, gather, isOpen, openProjects, showPane, spaceColors, toggleProject, usageRings } from "./model.js";
import { HALO, STATUS, glyph, grounded, halo, programIcon, projectMark, statusMark, usageRing, veil } from "./look.js";

const PARTS = ["top", "list", "peek"];
const REACH = "keyboard";
const LIGHTS = 64;
const TOP = 46;
const stop = (_e, cx) => cx.stop_propagation();
const BUTTONS = ["left", "right", "middle", "back", "forward"];
const where = r => [r.project, r.branch].filter(Boolean).join(" · ");
const projectLabel = (p, open) => [p.name, p.count, p.idle.length ? (open ? "expanded" : "collapsed") : null].filter(Boolean).join(", ");
const rowLabel = r => [r.title, r.project, r.branch, STATUS[r.status]].filter(Boolean).join(", ");
const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } });

export default class GlassSidebar extends View {
  init(_props, cx) {
    this.part = PARTS.includes(props()?.part) ? props().part : null;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.at = 0;
    this.stops = [];
    this.rail = false;
    this.peeked = null;
    this.shut = false;
    this.widths = new Map();
    if (checking() || !this.part || this.part === "peek") return;
    cx.spawn(async cx => {
      for (;;) {
        if (!this.takes(await nextCommand())) continue;
        this.focus.focus();
        cx.notify();
      }
    });
  }

  close() {
    if (this.peeked) closeOverlay(this.peeked);
    this.peeked = null;
  }

  takes(command) {
    if (command === "focus") return this.part === "list" || !collapsed(layout());
    return command === REACH && this.part === "list";
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (m.control || m.alt || m.platform || m.function || !this.stops.length) return;
    const vertical = this.part !== "top", last = this.stops.length - 1, here = this.stops[this.at];
    const forward = vertical ? "down" : "right", back = vertical ? "up" : "left";
    if (e.key === "enter" || e.key === "space") here.act();
    else if (e.key === "escape") run("pane.go", { direction: "right" });
    else if (e.key === forward && this.at < last) this.at++;
    else if (e.key === back && this.at > 0) this.at--;
    else if (e.key === back && this.part === "list" && !this.rail) run("pane.go", { direction: "up" });
    else if (!vertical && e.key === "down") run("pane.go", { direction: "down" });
    else if (vertical && (e.key === "left" || e.key === "right") && here.fold) here.fold(e.key === "right");
    else return;
    const child = this.stops[this.at].child;
    if (child !== undefined) this.scroll.scroll_to_item(child);
    cx.stop_propagation();
    cx.notify();
  }

  keyed(el) {
    return el.on_key_down((e, cx) => this.key(e, cx))
      .child(div().id(`glass-sidebar-keys-${this.part}`).absolute().size(0).when(this.holder() === null, el => el.track_focus(this.focus)));
  }

  holder() {
    return this.focus.is_focused() ? this.stops[this.at]?.id ?? null : null;
  }

  settle(stops) {
    const before = this.stops[this.at]?.id;
    this.stops = stops;
    const kept = stops.findIndex(s => s.id === before);
    this.at = kept >= 0 ? kept : Math.min(this.at, Math.max(0, stops.length - 1));
  }

  pressable(t, id, face, radius, label, act, tip) {
    return halo(div().id(id).flex_none(), this.holder() === id, radius, t, this.focus).child(face)
      .cursor_pointer().role("button").accessibility_label(label).when(Boolean(tip), el => el.tooltip(tip))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); act(); });
  }

  fits(id, side, width, cx) {
    const was = this.cut(id);
    this.widths.set(id, { ...this.widths.get(id), [side]: width });
    if (this.cut(id) !== was) cx.notify();
  }

  cut(id) {
    const w = this.widths.get(id);
    return Boolean(w && w.full > w.shown);
  }

  title(id, text) {
    return div().id(`${id}-title`).relative().min_w(0).on_size_change((s, cx) => this.fits(id, "shown", s.width, cx))
      .child(div().truncate().child(text))
      .child(div().id(`${id}-full`).absolute().top(0).left(0).h(0).overflow_hidden().whitespace_nowrap()
        .on_size_change((s, cx) => this.fits(id, "full", s.width, cx)).child(text));
  }

  controls(open) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const { app, mode } = updates();
    const update = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));
    return [
      { id: "glass-sidebar-toggle", icon: glyph("sidebar", 15), label: open ? "Collapse sidebar" : "Expand sidebar", act: open ? collapse : () => expand(layout()) },
      { id: "glass-sidebar-palette", icon: svg("mods/glass-sidebar/command.svg").size(15).flex_none(), label: "Command palette", act: () => run("app.palette") },
      { id: "glass-sidebar-settings", icon: glyph("settings", 15), label: update ? "Settings, update ready" : "Settings", act: () => run("app.settings"), dot: update },
      { id: "glass-sidebar-computer", icon: glyph(machine ? "server" : "monitor", 15), label: `Computer: ${machine ?? "This computer"}`, act: openMachines },
    ];
  }

  pill(t, controls, vertical) {
    return (vertical ? v_flex() : h_flex()).id(`glass-sidebar-pill-${this.part}`).flex_none().p(3).gap(HALO).items_center()
      .rounded(17).bg(t.raised).border_1().border_color(t.border).shadow_sm()
      .children(controls.map(c => this.pressable(t, c.id, div().relative().h(28).w(30).flex().items_center().justify_center().rounded(14)
        .text_color(t.foreground).hover(s => s.bg(t.hover)).child(c.icon)
        .when(Boolean(c.dot), el => el.child(div().absolute().top(4).right(5).size(5).rounded_full().bg(t.accent))), 14, c.label, c.act, c.label)));
  }

  top(t, keyboard = true) {
    const root = layout(), w = window();
    const rail = collapsed(root);
    if (keyboard && rail) {
      this.settle([]);
      return div();
    }
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && Array.isArray(root?.traffic_lights);
    const lead = lights ? (root.traffic_lights[0] + LIGHTS) / (Number(settings()?.zoom) || 1) + 12 : 12;
    const controls = this.controls(!rail);
    const row = h_flex().id("glass-sidebar-top").relative().size_full().pl(lead).pr(12).items_center();
    if (!keyboard) return row.child(this.pill(t, controls, false));
    this.settle(controls);
    return this.keyed(row).child(this.pill(t, controls, false));
  }

  heading(t, id, title, n, urgent = false) {
    return h_flex().id(id).flex_none().px(8).pt(10).pb(3).gap(6).items_center().text_size(11).font_semibold()
      .text_color(urgent ? t.blocked : t.muted).child(title)
      .when(n !== undefined, el => el.child(div().text_color(t.dim).font_medium().child(String(n))));
  }

  timeOf(r, now) {
    return r.since ? age(now - r.since) : null;
  }

  inboxRow(t, r, now) {
    const id = `row-${r.pane}`, time = this.timeOf(r, now), mark = statusMark(t, r.status);
    const face = h_flex().gap(8).px(8).py(5).rounded(8).items_center()
      .bg(r.selected ? t.background : t.hover).when(!r.selected, el => el.hover(s => s.bg(t.selected)))
      .child(programIcon(t, r, 14))
      .child(v_flex().flex_1().min_w(0)
        .child(this.title(id, r.title).text_size(12.5).font_medium().text_color(t.foreground))
        .child(div().truncate().text_size(11).text_color(t.dim).child(where(r))))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)))
      .when(Boolean(mark), el => el.child(mark));
    return this.pressable(t, id, face, 8, rowLabel(r), () => showPane(r), this.cut(id) && r.title);
  }

  idleRow(t, r, now) {
    const id = `row-${r.pane}`, time = this.timeOf(r, now);
    const face = h_flex().ml(22).gap(8).px(8).py(4).rounded(7).items_center()
      .when(r.selected, el => el.bg(t.background)).when(!r.selected, el => el.hover(s => s.bg(t.hover)))
      .child(programIcon(t, r, 13))
      .child(this.title(id, r.title).flex_1().text_size(12).text_color(t.foreground))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)));
    return this.pressable(t, id, face, 7, rowLabel(r), () => showPane(r), this.cut(id) && r.title);
  }

  projectRow(t, p, open, color) {
    const id = `project-${p.id}`, label = projectLabel(p, open);
    const { act } = this.projectStop(p, open);
    const face = h_flex().gap(7).px(6).py(4).rounded(7).items_center().hover(s => s.bg(t.hover))
      .child(p.idle.length ? glyph(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim) : div().w(11).flex_none())
      .child(projectMark(t, p, color, 18))
      .child(this.title(id, p.name).flex_1().text_size(12).font_semibold().text_color(t.foreground))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(p.count));
    return this.pressable(t, id, face, 7, label, act, this.cut(id) && p.name);
  }

  branchLabel(t, id, branch) {
    return h_flex().id(id).flex_none().pl(36).pt(3).gap(5).items_center().text_size(11).text_color(t.dim)
      .child(glyph("git-branch", 10)).child(div().min_w(0).truncate().child(branch));
  }

  projectStop(p, unfolded) {
    if (!p.idle.length) return { act: () => run("space.select", { id: p.id }), fold: null };
    return { act: () => toggleProject(p.id), fold: want => { if (want !== unfolded) toggleProject(p.id); } };
  }

  entries(t, data, colors) {
    const open = openProjects(), now = Date.now(), out = [];
    const add = (draw, stop) => out.push({ draw, stop });
    for (const g of data.inbox) {
      add(() => this.heading(t, `inbox-${g.status}`, STATUS[g.status], g.rows.length, g.status === "blocked"));
      for (const r of g.rows) add(() => this.inboxRow(t, r, now), { id: `row-${r.pane}`, act: () => showPane(r) });
    }
    add(() => this.heading(t, "idle", STATUS.idle));
    for (const p of data.projects) {
      const unfolded = isOpen(p, open);
      add(() => this.projectRow(t, p, unfolded, colors[p.id]), { id: `project-${p.id}`, ...this.projectStop(p, unfolded) });
      if (!unfolded) continue;
      for (const g of p.groups) {
        if (g.branch) add(() => this.branchLabel(t, `branch-${p.id}-${g.branch}`, g.branch));
        for (const r of g.rows) add(() => this.idleRow(t, r, now), { id: `row-${r.pane}`, act: () => showPane(r) });
      }
    }
    return out;
  }

  data() {
    const all = spaces();
    const { colors, changed } = spaceColors(all);
    if (changed && this.part === "list" && !checking()) setShared(COLORS, colors);
    return { data: gather({ panes: panes(), spaces: all, agents: agents() }), colors };
  }

  order(data) {
    const shown = [...data.inbox.flatMap(g => g.rows), ...data.projects.flatMap(p => p.idle)];
    const address = new Map(agents().map(a => [a.pane, a.address]));
    const addresses = shown.map(r => address.get(r.pane)).filter(Boolean);
    const key = addresses.join(" ");
    if (key === this.ordered || checking()) return;
    this.ordered = key;
    setAgentOrder(addresses);
  }

  list(t, keyboard = true) {
    const { data, colors } = this.data();
    if (keyboard) this.order(data);
    const entries = this.entries(t, data, colors);
    if (keyboard) this.settle(entries.flatMap((e, child) => e.stop ? [{ ...e.stop, child }] : []));
    const rings = usageRings();
    const body = v_flex().id("glass-sidebar-list").relative().size_full().min_h(0);
    return (keyboard ? this.keyed(body) : body)
      .child(v_flex().id("glass-sidebar-rows").flex_1().min_h(0).px(10).pb(8).gap(2).overflow_y_scrollbar().when(keyboard, el => el.track_scroll(this.scroll))
        .children(entries.map(e => e.draw())))
      .when(rings.length > 0, el => el.child(h_flex().id("glass-sidebar-usage").flex_none().flex_wrap().px(14).pt(8).pb(12).gap(10)
        .children(rings.map((a, i) => h_flex().id(`usage-cell-${i}`).gap(6).items_center()
          .child(usageRing(t, a, 28, `usage-${i}`))
          .when(Boolean(a.reset), el => el.child(div().text_size(11).text_color(t.dim).child(a.reset)))))));
  }

  tile(t, r) {
    const mark = statusMark(t, r.status);
    return div().relative().size(36).flex_none().flex().items_center().justify_center().rounded(10)
      .bg(r.selected ? t.background : t.hover).child(programIcon(t, r, 18))
      .when(Boolean(mark), el => el.child(div().id(`rail-mark-${r.pane}`).absolute().top(-3).right(-3).child(mark)));
  }

  mark(t, p, color) {
    return projectMark(t, p, color, 28).relative()
      .when(p.idle.length > 0, el => el.child(h_flex().absolute().bottom(-5).right(-6).h(15).min_w(15).px(3).rounded(8).bg(t.popover)
        .border_1().border_color(t.border).items_center().justify_center().text_size(9.5).font_semibold().text_color(t.foreground)
        .child(String(p.idle.length))));
  }

  peek() {
    if (this.peeked) closeOverlay(this.peeked);
    this.peeked = openOverlay({ mod: "glass-sidebar", kind: "window", frame: "none", props: { part: "peek" }, at: { x: 0, y: 0 }, width: WIDTH, height: 1 });
  }

  railView(t) {
    const { data, colors } = this.data();
    this.order(data);
    const open = openProjects(), controls = this.controls(false), rows = [];
    const add = (id, face, label, tip, act, fold) => rows.push({ draw: () => this.pressable(t, id, face, 10, label, act, tip), stop: { id, act, fold } });
    for (const r of data.inbox.flatMap(g => g.rows)) add(`rail-row-${r.pane}`, this.tile(t, r), rowLabel(r), r.title, () => showPane(r));
    if (rows.length) rows.push({ draw: () => div().id("rail-gap").flex_none().h(6) });
    for (const p of data.projects) {
      const unfolded = isOpen(p, open), own = this.projectStop(p, unfolded);
      add(`rail-project-${p.id}`, this.mark(t, p, colors[p.id]), projectLabel(p, unfolded), p.name, own.act, own.fold);
      if (unfolded) for (const r of p.idle) add(`rail-row-${r.pane}`, div().size(28).flex().items_center().justify_center().rounded(8)
        .when(r.selected, el => el.bg(t.background)).child(programIcon(t, r, 14)), rowLabel(r), r.title, () => showPane(r));
    }
    this.settle([...controls.map(c => ({ id: c.id, act: c.act })), ...rows.flatMap((e, child) => e.stop ? [{ ...e.stop, child }] : [])]);
    const rings = usageRings();
    return this.keyed(v_flex().id("glass-sidebar-rail").relative().size_full().min_h(0).items_center().pt(4)
      .on_hover(hovered => { if (hovered) this.peek(); }))
      .child(this.pill(t, controls, true))
      .child(v_flex().id("rail-rows").flex_1().min_h(0).w_full().items_center().py(10).gap(6).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(rows.map(e => e.draw())))
      .when(rings.length > 0, el => el.child(v_flex().id("rail-usage").flex_none().items_center().pb(12).gap(8)
        .children(rings.map((a, i) => usageRing(t, a, 28, `rail-ring-${i}`)))));
  }

  peekView(t) {
    const shut = () => {
      if (this.shut) return;
      this.shut = true;
      closeOverlay(props()?.overlay);
    };
    if (!collapsed(layout())) {
      shut();
      return div();
    }
    return BUTTONS.reduce((el, button) => el.on_mouse_down(button, stop), v_flex().id("glass-sidebar-peek").size_full().bg(veil(t))
      .on_hover(hovered => { if (!hovered) shut(); })
      .on_window_mouse_move(e => { if (e.position.x / (Number(settings()?.zoom) || 1) >= WIDTH) shut(); })
      .on_mouse_down_out(shut))
      .child(div().id("glass-sidebar-peek-top").flex_none().h(TOP).child(this.top(t, false)))
      .child(div().id("glass-sidebar-peek-list").flex_1().min_h(0).child(this.list(t, false)));
  }

  render() {
    const t = grounded(theme());
    this.rail = collapsed(layout());
    if (this.part === "top") return this.top(t);
    if (this.part === "list") return this.rail ? this.railView(t) : this.list(t);
    if (this.part === "peek") return this.peekView(t);
    return div();
  }
}
