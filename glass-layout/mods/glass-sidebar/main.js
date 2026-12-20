import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, layout, nextCommand, openOverlay, panes, placement, props, run, setAgentOrder, setShared, settings, spaces, theme, updates, window } from "herdr";
import { COLORS, SIDEBAR, age, collapse, collapsed, expand, findNode, gather, isOpen, openProjects, showPane, spaceColors, toggleProject, usageRings } from "./model.js";
import { HALO, STATUS, glyph, grounded, halo, programIcon, projectMark, ringLabel, statusMark, usageRing } from "./look.js";

const PARTS = ["top", "list", "drawer"];
const REACH = "keyboard";
const LIGHTS = 64;
const CELL = 48;
const DRAWER = 284;
const ABOVE = 100;
const stop = (_e, cx) => cx.stop_propagation();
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
    if (checking() || !this.part) return;
    cx.spawn(async cx => {
      for (;;) {
        if (!this.takes(await nextCommand())) continue;
        this.focus.focus();
        cx.notify();
      }
    });
  }

  takes(command) {
    const shut = collapsed(layout());
    if (command === "focus") return this.part !== "drawer" || shut;
    return command === REACH && this.part === (shut ? "drawer" : "list");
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
    else if (e.key === back && this.part === "list") run("pane.go", { direction: "up" });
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

  pressable(t, id, face, radius, label, act) {
    return halo(div().id(id).flex_none(), this.holder() === id, radius, t, this.focus).child(face)
      .cursor_pointer().role("button").accessibility_label(label).tooltip(label)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); act(); });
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
        .when(Boolean(c.dot), el => el.child(div().absolute().top(4).right(5).size(5).rounded_full().bg(t.accent))), 14, c.label, c.act)));
  }

  top(t) {
    const root = layout(), w = window();
    const node = findNode(root, SIDEBAR);
    if (node && !node.hidden && !(node.size?.px >= 160) && !this.healed && !checking()) {
      this.healed = true;
      expand(root);
    }
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && Array.isArray(root?.traffic_lights);
    const lead = lights ? (root.traffic_lights[0] + LIGHTS) / (Number(settings()?.zoom) || 1) + 12 : 12;
    const controls = this.controls(true);
    this.settle(controls);
    return this.keyed(h_flex().id("glass-sidebar-top").relative().size_full().pl(lead).pr(12).items_center())
      .child(this.pill(t, controls, false));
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
    const time = this.timeOf(r, now), mark = statusMark(t, r.status);
    const face = h_flex().gap(8).px(8).py(5).rounded(8).items_center()
      .bg(r.selected ? t.background : t.hover).when(!r.selected, el => el.hover(s => s.bg(t.selected)))
      .child(programIcon(t, r, 14))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(12.5).font_medium().text_color(t.foreground).child(r.title))
        .child(div().truncate().text_size(11).text_color(t.dim).child(where(r))))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)))
      .when(Boolean(mark), el => el.child(mark));
    return this.pressable(t, `row-${r.pane}`, face, 8, rowLabel(r), () => showPane(r));
  }

  idleRow(t, r, now) {
    const time = this.timeOf(r, now);
    const face = h_flex().ml(22).gap(8).px(8).py(4).rounded(7).items_center()
      .when(r.selected, el => el.bg(t.background)).when(!r.selected, el => el.hover(s => s.bg(t.hover)))
      .child(programIcon(t, r, 13))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(r.title))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)));
    return this.pressable(t, `row-${r.pane}`, face, 7, rowLabel(r), () => showPane(r));
  }

  projectRow(t, p, open, color) {
    const label = projectLabel(p, open);
    const { act } = this.projectStop(p, open);
    const face = h_flex().gap(7).px(6).py(4).rounded(7).items_center().hover(s => s.bg(t.hover))
      .child(p.idle.length ? glyph(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim) : div().w(11).flex_none())
      .child(projectMark(t, p, color, 18))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(p.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(p.count));
    return this.pressable(t, `project-${p.id}`, face, 7, label, act);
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

  list(t) {
    const { data, colors } = this.data();
    this.order(data);
    const entries = this.entries(t, data, colors);
    this.settle(entries.flatMap((e, child) => e.stop ? [{ ...e.stop, child }] : []));
    const rings = usageRings();
    return this.keyed(v_flex().id("glass-sidebar-list").relative().size_full().min_h(0))
      .child(v_flex().id("glass-sidebar-rows").flex_1().min_h(0).px(10).pb(8).gap(2).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(entries.map(e => e.draw())))
      .when(rings.length > 0, el => el.child(h_flex().id("glass-sidebar-usage").flex_none().flex_wrap().px(14).pt(8).pb(12).gap(10)
        .children(rings.map((a, i) => h_flex().id(`usage-cell-${i}`).gap(6).items_center()
          .child(usageRing(t, a, 28, `usage-${i}`))
          .when(Boolean(a.reset), el => el.child(div().text_size(11).text_color(t.dim).child(a.reset)))))));
  }

  drawerRow(t, id, cell, body, label, act, right) {
    const face = h_flex().pr(10).items_center().rounded(8).when(right, el => el.flex_row_reverse().pr(0).pl(10))
      .child(h_flex().w(CELL).py(3).flex_none().justify_center().child(cell))
      .child(v_flex().flex_1().min_w(0).children(body));
    if (!act) return face.id(id).flex_none().accessibility_label(label).tooltip(label);
    return this.pressable(t, id, face.hover(s => s.bg(t.hover)), 8, label, act);
  }

  drawerTile(t, r) {
    const mark = statusMark(t, r.status);
    return div().relative().size(36).flex_none().flex().items_center().justify_center().rounded(10)
      .bg(r.selected ? t.background : t.raised).child(programIcon(t, r, 18))
      .when(Boolean(mark), el => el.child(div().id(`drawer-mark-${r.pane}`).absolute().top(-3).right(-3).child(mark)));
  }

  drawer(t) {
    if (!collapsed(layout())) return div();
    const right = placement()?.edge === "right";
    const { data, colors } = this.data();
    const open = openProjects(), now = Date.now();
    const zoom = Number(settings()?.zoom) || 1;
    const room = globalThis.window?.viewport_size?.()?.height;
    const height = Number.isFinite(room) && room > 0 ? Math.max(200, room / zoom - ABOVE) : null;
    const controls = this.controls(false);
    const text = (title, sub) => [div().truncate().text_size(12.5).font_medium().text_color(t.foreground).child(title),
      ...(sub ? [div().truncate().text_size(11).text_color(t.dim).child(sub)] : [])];
    const line = id => div().id(id).flex_none().mx(12).my(4).h(1).bg(t.border);
    const rows = [];
    const add = (draw, stop) => rows.push({ draw, stop });
    for (const r of data.inbox.flatMap(g => g.rows)) add(() => this.drawerRow(t, `drawer-row-${r.pane}`, this.drawerTile(t, r),
      text(r.title, [where(r), this.timeOf(r, now)].filter(Boolean).join(" · ")), rowLabel(r), () => showPane(r), right), { id: `drawer-row-${r.pane}`, act: () => showPane(r) });
    if (rows.length) add(() => line("drawer-line-tree"));
    for (const p of data.projects) {
      const unfolded = isOpen(p, open), own = this.projectStop(p, unfolded);
      const mark = () => projectMark(t, p, colors[p.id], 28).relative()
        .when(p.idle.length > 0, el => el.child(h_flex().absolute().bottom(-5).right(-6).h(15).min_w(15).px(3).rounded(8).bg(t.popover)
          .border_1().border_color(t.border).items_center().justify_center().text_size(9.5).font_semibold().text_color(t.foreground)
          .child(String(p.idle.length))));
      add(() => this.drawerRow(t, `drawer-project-${p.id}`, mark(), text(p.name, p.count), projectLabel(p, unfolded), own.act, right),
        { id: `drawer-project-${p.id}`, ...own });
      if (!unfolded) continue;
      for (const r of p.idle) add(() => this.drawerRow(t, `drawer-row-${r.pane}`, programIcon(t, r, 14),
        text(r.title, [r.branch, this.timeOf(r, now)].filter(Boolean).join(" · ")), rowLabel(r), () => showPane(r), right), { id: `drawer-row-${r.pane}`, act: () => showPane(r) });
    }
    this.settle([...controls.map(c => ({ id: c.id, act: c.act })), ...rows.flatMap((e, child) => e.stop ? [{ ...e.stop, child }] : [])]);
    const head = h_flex().id("drawer-controls").flex_none().items_start().when(right, el => el.flex_row_reverse())
      .child(h_flex().w(CELL).flex_none().justify_center().child(this.pill(t, controls, true)))
      .child(v_flex().flex_1().min_w(0).py(4).gap(HALO).children(controls.map(c => h_flex().id(`${c.id}-name`).h(28).items_center()
        .when(right, el => el.justify_end().pr(10)).text_size(12).text_color(t.muted).child(c.label))));
    const rings = usageRings();
    return this.keyed(v_flex().id("glass-sidebar-drawer").relative().w(DRAWER).when(height !== null, el => el.h(height)).py(8).rounded(10).bg(t.popover))
      .child(head)
      .child(line("drawer-line-inbox"))
      .child(v_flex().id("drawer-rows").when(height !== null, el => el.flex_1().min_h(0)).gap(4).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(rows.map(e => e.draw())))
      .when(rings.length > 0, el => el.child(line("drawer-line-usage")).child(v_flex().id("drawer-usage").flex_none().gap(4)
        .children(rings.map((a, i) => this.drawerRow(t, `drawer-usage-${i}`, usageRing(t, a, 28, `drawer-ring-${i}`), text(a.name, a.reset), ringLabel(a), null, right)))));
  }

  render() {
    const t = grounded(theme());
    if (this.part === "top") return this.top(t);
    if (this.part === "list") return this.list(t);
    if (this.part === "drawer") return this.drawer(t);
    return div();
  }
}
