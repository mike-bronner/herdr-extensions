import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, closeOverlay, layout, nextCommand, openOverlay, panes, props, run, setAgentOrder, setShared, settings, shared, spaces, theme, updates, window } from "herdr";
import { COLORS, WIDTH, age, collapse, collapsed, expand, gather, isOpen, markFill, openProjects, setOpen, showPane, spaceColors, toggleProject, usageRings } from "./model.js";
import { HALO, STATUS, glyph, grounded, halo, prMarks, prWords, programIcon, projectMark, statusMark, usageRing, veil } from "./look.js";
import { Checkouts, places } from "./repos.js";
import { PULLS, Pulls, headKey, pullOf } from "./pulls.js";
import { AVATARS, Avatars, avatarOf, loginOf } from "./avatars.js";

const PARTS = ["top", "list", "peek"];
const REACH = "keyboard";
const LIGHTS = 64;
const TOP = 46;
const LOOK = 1000;
const stop = (_e, cx) => cx.stop_propagation();
const BUTTONS = ["left", "right", "middle", "back", "forward"];
const kindWord = main => main === true ? "main checkout" : main === false ? "worktree" : null;
const folded = (line, open) => line.idle.length ? (open ? "expanded" : "collapsed") : null;
const branchName = line => line.branch ?? (line.detached ? "detached" : null);
const lineWords = (card, line) => card.repo ? [kindWord(line.main), branchName(line), line.count] : [line.count];
const lineLabel = (card, line, open) => [card.name, ...lineWords(card, line), ...prWords(line.pr), folded(line, open)].filter(Boolean).join(", ");
const cardLabel = (card, open) => [card.name, ...card.lines.map(l => lineWords(card, l).filter(Boolean).join(" ")),
  card.idle.length ? (open ? "expanded" : "collapsed") : null].filter(Boolean).join(", ");
const rowLabel = r => [r.title, ...(r.checkout ? [r.checkout.name, kindWord(r.checkout.main), r.branch] : [r.project]), ...prWords(r.pr), STATUS[r.status]].filter(Boolean).join(", ");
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
    this.git = new Checkouts();
    this.pulls = new Pulls();
    this.avatars = new Avatars(shared(AVATARS));
    if (checking() || !this.part) return;
    if (this.part !== "top") {
      this.look(cx);
      cx.timer.every(LOOK, cx => {
        this.look(cx);
        this.pull(cx);
      });
    }
    if (this.part === "peek") return;
    cx.spawn(async cx => {
      for (;;) {
        if (!this.takes(await nextCommand())) continue;
        this.focus.focus();
        cx.notify();
      }
    });
  }

  look(cx) {
    for (const place of this.git.take(places(spaces(), panes()), Date.now())) cx.spawn(async cx => {
      await this.git.look(place);
      cx.notify();
    });
  }

  pull(cx) {
    if (this.part !== "list" || window()?.visible === false) return;
    const ps = panes(), where = places(spaces(), ps), heads = new Map();
    for (const p of ps) {
      const place = where.get(p.pane), c = place && this.git.at(place.key);
      if (c && p.branch) heads.set(headKey(c.repo, p.branch), { machine: place.machine, cwd: place.cwd, branch: p.branch });
    }
    const wanted = this.pulls.due(heads, Date.now());
    const publish = () => {
      const shown = this.pulls.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(PULLS) ?? {})) setShared(PULLS, shown);
    };
    if (!wanted.length) publish();
    for (const head of wanted) cx.spawn(async () => {
      await this.pulls.look(head);
      publish();
    });
    this.fetchFaces(cx);
  }

  fetchFaces(cx) {
    const logins = new Set(Object.values(this.pulls.shown()).flatMap(pr => pr.reviewers.map(loginOf)).filter(Boolean));
    for (const login of this.avatars.due(logins, Date.now())) cx.spawn(async () => {
      await this.avatars.fetch(login);
      const shown = this.avatars.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(AVATARS) ?? {})) setShared(AVATARS, shown);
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

  checkoutMark(t, main) {
    if (main === false) return glyph("git-branch", 10).text_color(t.dim);
    return h_flex().w(10).flex_none().justify_center().child(div().size(5).rounded_full().bg(t.dim));
  }

  trail(t, r, colors) {
    const c = r.checkout;
    return h_flex().id(`trail-${r.pane}`).min_w(0).gap(4).items_center().text_size(11).text_color(t.dim)
      .child(projectMark(t, r.card, colors[r.card.space], 13))
      .child(div().min_w(0).truncate().text_color(t.muted).child(r.card.name))
      .when(Boolean(c), el => el.child(this.checkoutMark(t, c.main))
        .when(Boolean(r.branch), el => el.child(div().min_w(0).truncate().child(r.branch))))
      .when(Boolean(r.pr), el => el.children(prMarks(t, r.pr, `trail-${r.pane}`)));
  }

  inboxRow(t, r, now, colors) {
    const id = `row-${r.pane}`, time = this.timeOf(r, now), mark = statusMark(t, r.status);
    const face = h_flex().gap(8).px(8).py(5).rounded(8).items_center()
      .bg(r.selected ? t.background : t.hover).when(!r.selected, el => el.hover(s => s.bg(t.selected)))
      .child(programIcon(t, r, 14))
      .child(v_flex().flex_1().min_w(0)
        .child(this.title(id, r.title).text_size(12.5).font_medium().text_color(t.foreground))
        .child(this.trail(t, r, colors)))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)))
      .when(Boolean(mark), el => el.child(mark));
    return this.pressable(t, id, face, 8, rowLabel(r), () => showPane(r), this.cut(id) && r.title);
  }

  idleRow(t, r, now) {
    const id = `row-${r.pane}`, time = this.timeOf(r, now);
    const face = h_flex().ml(18).gap(8).px(8).py(4).rounded(7).items_center()
      .when(r.selected, el => el.bg(t.background)).when(!r.selected, el => el.hover(s => s.bg(t.selected)))
      .child(programIcon(t, r, 13))
      .child(this.title(id, r.title).flex_1().text_size(12).text_color(t.foreground))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)));
    return this.pressable(t, id, face, 7, rowLabel(r), () => showPane(r), this.cut(id) && r.title);
  }

  chevron(t, line, open) {
    return line.idle.length ? glyph(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim) : div().w(11).flex_none();
  }

  cardHead(t, card, color) {
    return h_flex().id(`card-${card.key}`).gap(8).px(8).py(4).items_center()
      .child(projectMark(t, card, color, 18))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(card.name));
  }

  lineRow(t, card, line, open, color) {
    const id = `line-${line.id}`, name = card.repo ? branchName(line) ?? "" : card.name;
    const face = h_flex().gap(7).px(6).py(4).rounded(7).items_center().hover(s => s.bg(t.selected))
      .child(this.chevron(t, line, open))
      .child(card.repo ? this.checkoutMark(t, line.main) : projectMark(t, card, color, 18))
      .child(this.title(id, name).flex_1().text_size(12).when(!card.repo || line.main, el => el.font_semibold()).text_color(t.foreground))
      .when(Boolean(line.pr), el => el.children(prMarks(t, line.pr, id)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(line.count));
    return this.pressable(t, id, face, 7, lineLabel(card, line, open), this.lineStop(line, open).act, this.cut(id) && name);
  }

  lineStop(line, unfolded) {
    if (!line.idle.length) return { act: () => run("space.select", { id: line.space }), fold: null };
    return { act: () => toggleProject(line.id), fold: want => { if (want !== unfolded) toggleProject(line.id); } };
  }

  cardStop(card, open) {
    const lines = card.lines.filter(l => l.idle.length), unfolded = lines.some(l => isOpen(l, open));
    if (!lines.length) return { unfolded, act: () => run("space.select", { id: card.space }), fold: null };
    const ids = lines.map(l => l.id);
    return { unfolded, act: () => setOpen(ids, !unfolded), fold: want => { if (want !== unfolded) setOpen(ids, want); } };
  }

  segment(t, el, first, last) {
    return div().flex_none().px(4).bg(t.hover).when(first, el => el.mt(4).pt(4).rounded_t(12)).when(!first, el => el.mt(-2))
      .when(last, el => el.pb(4).rounded_b(12)).child(el);
  }

  entries(t, data, colors) {
    const open = openProjects(), now = Date.now(), out = [];
    const add = (draw, stop) => out.push({ draw, stop });
    for (const g of data.inbox) {
      add(() => this.heading(t, `inbox-${g.status}`, STATUS[g.status], g.rows.length, g.status === "blocked"));
      for (const r of g.rows) add(() => this.inboxRow(t, r, now, colors), { id: `row-${r.pane}`, act: () => showPane(r) });
    }
    add(() => this.heading(t, "idle", STATUS.idle));
    for (const card of data.cards) {
      const color = colors[card.space], parts = [];
      const part = (draw, stop) => parts.push({ draw, stop });
      if (card.repo) part(() => this.cardHead(t, card, color));
      for (const line of card.lines) {
        const unfolded = isOpen(line, open);
        part(() => this.lineRow(t, card, line, unfolded, color), { id: `line-${line.id}`, ...this.lineStop(line, unfolded) });
        if (unfolded) for (const r of line.idle) part(() => this.idleRow(t, r, now), { id: `row-${r.pane}`, act: () => showPane(r) });
      }
      parts.forEach((p, i) => add(() => this.segment(t, p.draw(), i === 0, i === parts.length - 1), p.stop));
    }
    return out;
  }

  data() {
    const all = spaces(), ps = panes();
    const { colors, changed } = spaceColors(all);
    if (changed && this.part === "list" && !checking()) setShared(COLORS, colors);
    const where = places(all, ps);
    const checkoutOf = p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null;
    const saved = shared(PULLS), faces = shared(AVATARS);
    const prOf = (repo, branch) => {
      const pr = pullOf(saved, repo, branch);
      return pr && { ...pr, reviewers: pr.reviewers.map(r => ({ ...r, avatar: avatarOf(faces, r) })) };
    };
    return { data: gather({ panes: ps, spaces: all, agents: agents(), checkoutOf, pullOf: prOf }), colors };
  }

  order(data) {
    const shown = [...data.inbox.flatMap(g => g.rows), ...data.cards.flatMap(c => c.idle)];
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
        .children(rings.map((a, i) => usageRing(t, a, 28, `usage-${i}`)))));
  }

  tile(t, r, colors) {
    const mark = statusMark(t, r.status), color = colors[r.card.space];
    return div().relative().size(36).flex_none().flex().items_center().justify_center().rounded(10)
      .bg(r.selected ? t.background : t.hover).child(programIcon(t, r, 18))
      .when(Boolean(mark), el => el.child(div().id(`rail-mark-${r.pane}`).absolute().top(-3).right(-3).child(mark)))
      .child(h_flex().id(`rail-repo-${r.pane}`).absolute().bottom(-4).left(-4).p(1).gap(1).rounded(6).bg(t.background).items_center()
        .child(projectMark(t, r.card, color, 14))
        .when(r.checkout?.main === false, el => el.child(glyph("git-branch", 9).text_color(markFill(t, color)))));
  }

  railCard(t, card, color) {
    return v_flex().w(38).flex_none().items_center().gap(4).px(5).py(6).rounded(12).bg(t.hover)
      .child(projectMark(t, card, color, 28))
      .children(card.lines.map(l => div().id(`rail-bar-${l.id}`).w(22).h(5).flex_none().rounded(3).bg(markFill(t, color)).opacity(l.busy ? 1 : 0.4)));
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
    for (const r of data.inbox.flatMap(g => g.rows)) add(`rail-row-${r.pane}`, this.tile(t, r, colors), rowLabel(r), r.title, () => showPane(r));
    if (rows.length) rows.push({ draw: () => div().id("rail-gap").flex_none().h(6) });
    for (const card of data.cards) {
      const own = this.cardStop(card, open);
      add(`rail-card-${card.key}`, this.railCard(t, card, colors[card.space]), cardLabel(card, own.unfolded), card.name, own.act, own.fold);
      for (const line of card.lines) if (isOpen(line, open)) for (const r of line.idle) add(`rail-row-${r.pane}`, div().size(28).flex().items_center().justify_center().rounded(8)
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
