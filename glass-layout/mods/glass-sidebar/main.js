import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Popup, ScrollHandle } from "gpui-base";
import { agents, checking, closeOverlay, knownAgents, layout, machines, nextCommand, notify, openOverlay, panes, props, run, setAgentOrder, setShared, settings, shared, spaces, terminals, theme, updates, window } from "herdr";
import { COLORS, FILTERS, WIDTH, age, arrange, collapse, collapsed, expand, filterOf, filtered, foldedSections, gather, isOpen, markFill, openProjects, setFilter, setFolded, setOpen, showPane, spaceColors, toggleProject, usageRings } from "./model.js";
import { AWAY, HALO, HEADING, REASON, STATUS, assignedWords, awayMark, behindWords, checksMark, checksWords, diffWords, faceLabel, glyph, grounded, halo, issueWords, lifted, prLabel, prPill, programIcon, projectMark, reviewerFaces, statusMark, threadWords, usageRing, veil } from "./look.js";
import { Checkouts, Worktrees, places } from "./repos.js";
import { DETAILS, Details, PULLS, Pulls, SEARCH, Search, askable, detailOf, headKey, pullOf, repoOf, searchOf } from "./pulls.js";
import { AVATARS, Avatars, avatarOf, loginOf } from "./avatars.js";
import { CHAT, HOSTED, withChats } from "./chats.js";

const PARTS = ["top", "list", "peek"];
const REACH = "keyboard";
const LIGHTS = 64;
const TOP = 46;
const LOOK = 1000;
const OPEN_AFTER = 500;
const SHUT_AFTER = 300;
const FULL = 248;
const GAP = 4;
const stop = (_e, cx) => cx.stop_propagation();
const BUTTONS = ["left", "right", "middle", "back", "forward"];
const kindWord = main => main === true ? "main checkout" : main === false ? "worktree" : null;
const branchName = r => r.branch ?? (r.detached ? "detached" : null);
const folded = (line, open) => line.rows.length ? (open ? "expanded" : "collapsed") : null;
const lineWords = (card, line) => [...(card.repo ? [kindWord(line.main), branchName(line)] : []), line.count];
const lineLabel = (card, line, open, machine) => [card.name, machine, ...lineWords(card, line), folded(line, open)].filter(Boolean).join(", ");
const repoLabel = (card, open, machine) => [card.name, machine, ...card.lines.map(l => lineWords(card, l).filter(Boolean).join(" ")), card.rows.length ? (open ? "expanded" : "collapsed") : null].filter(Boolean).join(", ");
const rowLabel = r => [r.title, ...(r.checkout ? [r.card.name, kindWord(r.checkout.main), branchName(r)] : [r.project]), STATUS[r.status]].filter(Boolean).join(", ");
const agentOf = card => [card.lead, ...card.rows].find(r => r?.kind === "agent") ?? null;
const agentWords = r => r && [r.program?.name, "agent session open"].filter(Boolean).join(" ");
const foldWords = shut => shut ? "collapsed" : "expanded";
const byWho = card => card.kind === "review" && card.pr.author ? `by ${card.pr.author}` : null;
const cardLabel = (card, machine) => !card.pr ? [REASON[card.reason], rowLabel(card.lead), machine].filter(Boolean).join(", ") : [REASON[card.reason], prLabel(card.pr), card.pr.title, agentWords(agentOf(card)), card.url ? card.repo : card.name, machine, byWho(card), assignedWords(card.pr), kindWord(card.main), card.branch, checksWords(card.pr.checks),
  diffWords(card.pr), card.pr.conflicts ? "has conflicts" : null, threadWords(card.pr), behindWords(card.pr), issueWords(card.pr), ...card.pr.reviewers.map(faceLabel), ...card.rows.map(r => `${r.title} ${STATUS[r.status].toLowerCase()}`), card.url ? AWAY : card.place ? NO_PANE : null].filter(Boolean).join(", ");
const cardAct = card => card.url ? cx => cx.open_url(card.url)
  : card.place ? () => run("space.new", { folder: card.place.folder, machine: card.place.machine ?? "" }) : () => showPane(card.lead);
const livePanes = () => withChats(panes(), terminals(), shared(HOSTED));
const HERE = "This computer";
const NO_PANE = "no pane open, opens a new space";
const CHIP = { all: "All", mine: "Mine", review: "To review" };
const AWAY_HEADING = "On GitHub only";
const step = (filter, by) => FILTERS[Math.min(Math.max(FILTERS.indexOf(filter) + by, 0), FILTERS.length - 1)];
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
    this.trees = new Worktrees();
    this.many = false;
    this.pulls = new Pulls();
    this.search = new Search();
    this.details = new Details();
    this.over = new Map();
    this.pointed = null;
    this.wait = null;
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
    const where = places(spaces(), livePanes()), repos = new Map();
    for (const place of this.git.take(where, Date.now())) cx.spawn(async cx => {
      await this.git.look(place);
      cx.notify();
    });
    for (const { machine, cwd, key } of where.values()) {
      const c = this.git.at(key);
      if (c && !repos.has(c.repo)) repos.set(c.repo, { key: c.repo, machine, cwd });
    }
    for (const repo of this.trees.take(repos, Date.now())) cx.spawn(async cx => {
      await this.trees.look(repo);
      cx.notify();
    });
  }

  machineOf(card) {
    return this.many && !card.url ? card.machine ?? HERE : null;
  }

  machineTag(t, id, card) {
    return div().id(`${id}-machine`).flex_none().max_w(96).truncate().text_size(11).text_color(t.dim).child(this.machineOf(card));
  }

  pull(cx) {
    if (this.part !== "list" || window()?.visible === false) return;
    const all = spaces(), ps = livePanes(), where = places(all, ps), heads = new Map();
    const checkoutOf = p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null;
    for (const { checkout: c, branch, rows } of gather({ panes: ps, spaces: all, agents: [], checkoutOf }).checkouts) {
      const place = where.get(rows[0].pane);
      if (branch) heads.set(headKey(c.repo, branch), { machine: place.machine, cwd: place.cwd, branch });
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
    if (this.search.due(Date.now())) cx.spawn(async () => {
      await this.search.look();
      const found = this.search.shown();
      if (JSON.stringify(found) !== JSON.stringify(shared(SEARCH) ?? {})) setShared(SEARCH, found);
    });
    this.ask(cx);
    this.fetchFaces(cx);
  }

  ask(cx) {
    const found = this.search.shown(), asked = askable([...Object.values(this.pulls.shown()), ...found.mine, ...found.review]);
    if (!asked.length || this.search.pending || this.pulls.pending.size || this.git.pending.size || !this.details.due(Date.now())) return;
    cx.spawn(async () => {
      await this.details.look(asked);
      const shown = this.details.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(DETAILS) ?? {})) setShared(DETAILS, shown);
    });
  }

  fetchFaces(cx) {
    const found = this.search.shown(), all = [...Object.values(this.pulls.shown()), ...found.mine, ...found.review];
    const logins = new Set(all.flatMap(pr => pr.reviewers.map(loginOf)).filter(Boolean));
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
    const vertical = this.part !== "top", here = this.stops[this.at];
    const forward = vertical ? "down" : "right", back = vertical ? "up" : "left";
    const next = by => {
      let i = this.at + by;
      while (this.stops[i]?.lane) i += by;
      return this.stops[i] ? i : null;
    };
    if (e.key === "enter" || e.key === "space") here.act(cx);
    else if (e.key === "escape") run("pane.go", { direction: "right" });
    else if (vertical && e.key === "right" && this.stops[this.at + 1]?.lane === (here.lane ?? here.id)) this.at++;
    else if (vertical && e.key === "left" && here.lane) this.at--;
    else if (e.key === back && here.lane) this.at = this.stops.findIndex(s => s.id === here.lane);
    else if (e.key === forward && next(1) !== null) this.at = next(1);
    else if (e.key === back && next(-1) !== null) this.at = next(-1);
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

  keyLane() {
    const here = this.focus.is_focused() ? this.stops[this.at] : null;
    return here?.lane ?? (here?.full ? here.id : null);
  }

  point(zone, id, on, cx) {
    if (on) this.over.set(zone, id);
    else this.over.delete(zone);
    const want = [...this.over.values()].at(-1) ?? null;
    this.wait?.cancel();
    this.wait = want === this.pointed ? null : cx.timer.after(want ? OPEN_AFTER : SHUT_AFTER, cx => {
      this.pointed = want;
      cx.notify();
    });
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
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); act(cx); });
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
      { id: "glass-sidebar-computer", icon: glyph(machine ? "server" : "monitor", 15), label: `Computer: ${machine ?? HERE}`, act: openMachines },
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

  heading(t, id, key, title, n, shut, urgent = false) {
    const face = h_flex().px(6).py(3).gap(6).rounded(7).items_center().text_size(11).font_semibold().hover(s => s.bg(t.hover))
      .text_color(urgent ? t.blocked : t.muted)
      .child(glyph(shut ? "chevron-right" : "chevron-down", 11).text_color(t.dim))
      .child(title)
      .child(div().text_color(t.dim).font_medium().child(String(n)));
    return div().flex_none().pt(7).child(this.pressable(t, id, face, 7, `${title}, ${n}, ${foldWords(shut)}`, this.headingStop(id, key, shut).act));
  }

  headingStop(id, key, shut) {
    return { id, act: () => setFolded(key, !shut), fold: want => { if (want === shut) setFolded(key, !want); } };
  }

  timeOf(r, now) {
    return r.since ? age(now - r.since) : null;
  }

  checkoutMark(t, main) {
    if (main === false) return glyph("git-branch", 10).text_color(t.dim);
    return h_flex().w(10).flex_none().justify_center().child(div().size(5).rounded_full().bg(t.dim));
  }

  paneRow(t, r) {
    const id = `row-${r.pane}`;
    const face = h_flex().ml(18).gap(8).px(8).py(4).rounded(7).items_center()
      .when(r.selected, el => el.bg(t.selected)).when(!r.selected, el => el.hover(s => s.bg(t.hover)))
      .child(programIcon(t, r, 13))
      .child(this.title(id, r.title).flex_1().text_size(12).text_color(t.foreground));
    return this.pressable(t, id, face, 7, rowLabel(r), () => showPane(r), this.cut(id) && r.title);
  }

  chevron(t, line, open) {
    return line.rows.length ? glyph(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim) : div().w(11).flex_none();
  }

  cardHead(t, card, color) {
    return h_flex().id(`repo-${card.key}`).gap(8).px(8).py(4).items_center()
      .child(projectMark(t, card, color, 18))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(card.name))
      .when(Boolean(this.machineOf(card)), el => el.child(this.machineTag(t, `repo-${card.key}`, card)));
  }

  lineRow(t, card, line, open, color) {
    const id = `line-${line.id}`, name = card.repo ? branchName(line) ?? "" : card.name;
    const face = h_flex().gap(7).px(6).py(4).rounded(7).items_center().hover(s => s.bg(t.hover))
      .child(this.chevron(t, line, open))
      .child(card.repo ? this.checkoutMark(t, line.main) : projectMark(t, card, color, 18))
      .child(this.title(id, name).flex_1().text_size(12).when(!card.repo || line.main, el => el.font_semibold()).text_color(t.foreground))
      .when(!card.repo && Boolean(this.machineOf(card)), el => el.child(this.machineTag(t, id, card)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(line.count));
    return this.pressable(t, id, face, 7, lineLabel(card, line, open, this.machineOf(card)), this.lineStop(line, open).act, this.cut(id) && name);
  }

  lineStop(line, unfolded) {
    if (!line.rows.length) return { act: () => run("space.select", { id: line.space }), fold: null };
    return { act: () => toggleProject(line.id), fold: want => { if (want !== unfolded) toggleProject(line.id); } };
  }

  cardStop(card, open) {
    const lines = card.lines.filter(l => l.rows.length), unfolded = lines.some(l => isOpen(l, open));
    if (!lines.length) return { unfolded, act: () => run("space.select", { id: card.space }), fold: null };
    const ids = lines.map(l => l.id);
    return { unfolded, act: () => setOpen(ids, !unfolded), fold: want => { if (want !== unfolded) setOpen(ids, want); } };
  }

  segment(t, el, first, last) {
    return div().flex_none().px(4).bg(t.raised).border_x_1().border_color(t.border)
      .when(first, el => el.mt(4).pt(4).rounded_t(12).border_t_1()).when(!first, el => el.mt(-GAP))
      .when(last, el => el.pb(4).rounded_b(12).border_b_1()).child(el);
  }

  placeRow(t, card, id) {
    return h_flex().id(`${id}-branch`).gap(5).items_center().text_size(11).text_color(t.dim)
      .child(div().flex_none().max_w(110).truncate().font_medium().child(card.name))
      .when(card.main !== null, el => el.child(h_flex().id(`${id}-checkout`).flex_1().min_w(0).gap(5).items_center()
        .child(this.checkoutMark(t, card.main))
        .child(div().flex_1().min_w(0).truncate().child(card.branch ?? (card.lead?.detached ? "detached" : "")))))
      .when(Boolean(this.machineOf(card)), el => el.when(card.main === null, el => el.child(div().flex_1())).child(this.machineTag(t, id, card)));
  }

  pullRow(t, card, id, faces, checks) {
    const pr = card.pr;
    return h_flex().id(`${id}-pull`).gap(4).items_center().text_size(11)
      .child(prPill(t, pr, `${id}-pr`))
      .when(Boolean(checks), el => el.child(checks))
      .when(pr.conflicts, el => el.child(div().id(`${id}-conflicts`).flex_none().font_semibold().text_color(t.blocked).child("conflicts")))
      .child(div().flex_1())
      .when(Boolean(faces), el => el.child(faces));
  }

  titleRow(t, card, id, text, time, lead) {
    const mark = statusMark(t, card.status);
    return h_flex().gap(6).items_center()
      .when(Boolean(lead), el => el.child(lead))
      .child(this.title(id, text).flex_1().text_size(12.5).font_medium().text_color(t.foreground))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)))
      .when(Boolean(mark), el => el.child(mark));
  }

  hovering(t, card, id, body, text) {
    const face = div().px(8).py(6).rounded(10).bg(t.raised).border_1().border_color(t.border).child(body);
    const trigger = this.pressable(t, id, face, 10, cardLabel(card, this.machineOf(card)), cardAct(card), this.cut(id) && text).on_hover((on, cx) => this.point(id, id, on, cx));
    return Popup.new(`${id}-anchor`, trigger).flex().flex_col().flex_none().anchor("top_left")
      .when(this.pointed === id || this.keyLane() === id, el => el.content(this.fullCard(t, card, id)));
  }

  agentMark(t, card, id) {
    const r = agentOf(card), words = agentWords(r);
    return r && div().id(`${id}-session`).flex_none().tooltip(words).accessibility_label(words).child(programIcon(t, r, 14));
  }

  prCard(t, card, now, colors) {
    const id = `card-${card.key}`, pr = card.pr, faces = reviewerFaces(t, pr, id);
    const checks = pr.checks && checksMark(t, pr.checks, `${id}-checks`);
    const body = card.url
      ? h_flex().gap(6).items_center()
        .child(projectMark(t, card.mark, colors[card.mark.space], 14))
        .child(prPill(t, pr, `${id}-pr`))
        .child(this.title(id, pr.title).flex_1().text_size(12.5).font_medium().text_color(t.foreground))
        .when(Boolean(faces), el => el.child(faces)).when(Boolean(checks), el => el.child(checks))
        .child(awayMark(t, `${id}-away`, 12))
      : v_flex().gap(4)
        .child(this.titleRow(t, card, id, pr.title, card.activity ? age(now - card.activity) : null, this.agentMark(t, card, id)))
        .child(this.placeRow(t, card, id))
        .child(this.pullRow(t, card, id, faces, checks));
    return this.hovering(t, card, id, body, pr.title);
  }

  agentCard(t, card, now) {
    const id = `card-${card.key}`, r = card.lead;
    const body = v_flex().gap(4)
      .child(this.titleRow(t, card, id, r.title, this.timeOf(r, now), programIcon(t, r, 14)))
      .child(this.placeRow(t, card, id));
    return this.hovering(t, card, id, body, r.title);
  }

  actions(card) {
    const id = `card-${card.key}`, url = card.pr?.url, branch = card.branch ?? card.pr?.branch;
    const terminal = [card.lead, ...card.rows].find(r => r && r.kind !== "view" && r.program !== CHAT);
    return [
      url && { id: `${id}-open`, icon: svg("mods/glass-sidebar/external-link.svg").size(13).flex_none(), label: "Open on GitHub", act: cx => cx.open_url(url) },
      terminal && { id: `${id}-agent`, icon: glyph("plus", 13), label: "New agent here", act: () => this.startAgent(terminal) },
      branch && { id: `${id}-copy`, icon: glyph("git-branch", 13), label: "Copy branch", act: cx => cx.write_to_clipboard(branch) },
    ].filter(Boolean);
  }

  async startAgent(row) {
    let agent = null;
    try {
      agent = (await knownAgents({ on: spaces().find(s => s.id === row.space)?.machine ?? null })).find(a => a?.installed === true && Array.isArray(a.run) && a.run.length > 0) ?? null;
    } catch {}
    if (!agent) {
      notify({ title: "No agent to start", body: "Herdr found no installed agent on this pane's machine.", level: "warning" });
      return;
    }
    showPane(row);
    run("pane.split", { direction: "right", pane: row.pane, argv: agent.run });
  }

  fullCard(t, card, id) {
    const pr = card.pr, full = `${id}-hover`;
    const facts = !pr ? [] : [
      ["author", byWho(card)],
      ["assignees", assignedWords(pr)],
      ["size", diffWords(pr)],
      ["conflicts", pr.conflicts ? "Has conflicts" : null, t.blocked],
      ["threads", threadWords(pr)],
      ["behind", behindWords(pr)],
      ["issue", issueWords(pr)],
    ].filter(([, words]) => words);
    const fact = ([key, words, color]) => div().id(`${full}-${key}`).px(8).py(4).text_size(11.5)
      .text_color(color ?? t.foreground).child(words[0].toUpperCase() + words.slice(1));
    const action = a => this.pressable(t, a.id, h_flex().gap(7).px(8).py(4).rounded(6).items_center().hover(s => s.bg(t.hover))
      .text_size(11.5).font_medium().text_color(t.foreground).child(a.icon.text_color(t.muted)).child(a.label), 6, a.label, a.act);
    return v_flex().id(full).w(FULL).mt(4).p(6).rounded(12).bg(lifted(t)).border_1().border_color(t.border).shadow_lg()
      .on_hover((on, cx) => this.point(full, id, on, cx)).on_mouse_down("left", stop)
      .child(v_flex().id(`${full}-head`).px(4).pb(3).gap(1)
        .child(div().id(`${full}-repo`).text_size(11).text_color(t.muted).child((pr && repoOf(pr.url)) ?? card.name))
        .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(pr ? `#${pr.number} ${pr.title}` : card.lead.title)))
      .children(facts.map(fact))
      .children(this.actions(card).map(action));
  }

  chips(t, feed, filter) {
    const id = "glass-sidebar-filter", counts = { all: feed.length, mine: filtered(feed, "mine").length, review: filtered(feed, "review").length };
    const chip = name => div().id(`filter-${name}`).flex_none().flex().items_center().gap(5).h(22).px(9).rounded(11).text_size(12).cursor_pointer()
      .role("radio_button").aria_selected(name === filter).accessibility_label(`${CHIP[name]}, ${counts[name]}`)
      .when(name === filter, el => el.bg(t.background).font_semibold().text_color(t.foreground))
      .when(name !== filter, el => el.text_color(t.muted).hover(s => s.bg(t.selected)))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); setFilter(name); })
      .child(CHIP[name]).child(div().id(`filter-${name}-count`).text_color(t.dim).font_medium().child(String(counts[name])));
    return halo(div().id(id).flex_none(), this.holder() === id, 13, t, this.focus)
      .role("radio_group").accessibility_label(`Filter, showing ${CHIP[filter]}, ${counts[filter]}`)
      .child(h_flex().p(2).gap(2).rounded(13).bg(t.hover).children(FILTERS.map(chip)));
  }

  moreRow(t, { kind, shown, total }) {
    const words = `${CHIP[kind]}: ${shown} of ${total}, more on GitHub`;
    return div().id(`feed-more-${kind}`).flex_none().px(8).py(2).text_size(11).text_color(t.muted).accessibility_label(words).child(words);
  }

  filterStop(filter) {
    return { id: "glass-sidebar-filter", act: () => setFilter(FILTERS[(FILTERS.indexOf(filter) + 1) % FILTERS.length]), fold: right => setFilter(step(filter, right ? 1 : -1)) };
  }

  entries(t, data, colors) {
    const open = openProjects(), now = Date.now(), out = [];
    const add = (draw, stops = []) => out.push({ draw, stops });
    const filter = filterOf(), all = [...data.feed, ...data.agents], { sections, away } = arrange(data, filter);
    if (all.length) add(() => this.chips(t, all, filter), [this.filterStop(filter)]);
    const lane = this.keyLane(), folds = foldedSections();
    const section = (key, id, title, n, urgent = false) => {
      const shut = folds.has(key);
      add(() => this.heading(t, id, key, title, n, shut, urgent), [this.headingStop(id, key, shut)]);
      return !shut;
    };
    const place = card => {
      const id = `card-${card.key}`, inner = lane === id ? this.actions(card).map(a => ({ id: a.id, act: a.act, lane: id })) : [];
      add(() => card.pr ? this.prCard(t, card, now, colors) : this.agentCard(t, card, now), [{ id, act: cardAct(card), full: true }, ...inner]);
    };
    for (const { status, cards } of sections) if (section(status, `section-${status}`, HEADING[status], cards.length, status === "blocked")) cards.forEach(place);
    if (!away.length || section("away", "away", AWAY_HEADING, away.length)) {
      away.forEach(place);
      for (const more of data.more.filter(m => filter === "all" || m.kind === filter)) add(() => this.moreRow(t, more));
    }
    if (data.cards.length && !section("others", "others", "Other panes", data.cards.reduce((n, c) => n + c.rows.length, 0))) return out;
    for (const card of data.cards) {
      const color = colors[card.space], parts = [];
      const part = (draw, stop) => parts.push({ draw, stop });
      if (card.repo) part(() => this.cardHead(t, card, color));
      for (const line of card.lines) {
        const unfolded = isOpen(line, open);
        part(() => this.lineRow(t, card, line, unfolded, color), { id: `line-${line.id}`, ...this.lineStop(line, unfolded) });
        if (unfolded) for (const r of line.rows) part(() => this.paneRow(t, r), { id: `row-${r.pane}`, act: () => showPane(r) });
      }
      parts.forEach((p, i) => add(() => this.segment(t, p.draw(), i === 0, i === parts.length - 1), p.stop ? [p.stop] : []));
    }
    return out;
  }

  data() {
    const all = spaces(), ps = livePanes();
    const { colors, changed } = spaceColors(all);
    if (changed && this.part === "list" && !checking()) setShared(COLORS, colors);
    const where = places(all, ps);
    const checkoutOf = p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null;
    const saved = shared(PULLS), faces = shared(AVATARS), details = shared(DETAILS);
    const dressed = pr => pr && { ...pr, ...detailOf(details, pr.url), reviewers: pr.reviewers.map(r => ({ ...r, avatar: avatarOf(faces, r) })) };
    const prOf = (repo, branch) => dressed(pullOf(saved, repo, branch));
    const search = searchOf(shared(SEARCH)), away = { ...search, mine: search.mine.map(dressed), review: search.review.map(dressed) };
    this.many = machines().filter(m => m.layout !== "unavailable").length > 1;
    return { data: gather({ panes: ps, spaces: all, agents: agents(), checkoutOf, pullOf: prOf, treesOf: repo => this.trees.of(repo), away }), colors };
  }

  order(data, folds = new Set()) {
    const groups = [...arrange(data, "all").sections.map(s => [s.status, s.cards.flatMap(c => c.rows)]), ["others", data.cards.flatMap(c => c.rows)]];
    const shown = [...groups.filter(([key]) => !folds.has(key)), ...groups.filter(([key]) => folds.has(key))].flatMap(([, rows]) => rows);
    const address = new Map(agents().map(a => [a.pane, a.address]));
    const addresses = shown.map(r => address.get(r.pane)).filter(Boolean);
    const key = addresses.join(" ");
    if (key === this.ordered || checking()) return;
    this.ordered = key;
    setAgentOrder(addresses);
  }

  list(t, keyboard = true) {
    const { data, colors } = this.data();
    if (keyboard) this.order(data, foldedSections());
    const entries = this.entries(t, data, colors);
    if (keyboard) this.settle(entries.flatMap((e, child) => e.stops.map(stop => ({ ...stop, child }))));
    const rings = usageRings();
    const body = v_flex().id("glass-sidebar-list").relative().size_full().min_h(0);
    return (keyboard ? this.keyed(body) : body)
      .child(v_flex().id("glass-sidebar-rows").flex_1().min_h(0).px(10).pb(8).gap(GAP).overflow_y_scrollbar().when(keyboard, el => el.track_scroll(this.scroll))
        .children(entries.map(e => e.draw())))
      .when(rings.length > 0, el => el.child(h_flex().id("glass-sidebar-usage").flex_none().flex_wrap().px(14).pt(8).pb(12).gap(10)
        .children(rings.map((a, i) => usageRing(t, a, 28, `usage-${i}`)))));
  }

  railCard(t, card, color) {
    return v_flex().relative().w(38).flex_none().items_center().gap(4).px(5).py(6).rounded(12).bg(t.raised).border_1().border_color(t.border)
      .child(projectMark(t, card, color, 28))
      .children(card.lines.map(l => div().id(`rail-bar-${l.id}`).w(22).h(5).flex_none().rounded(3).bg(markFill(t, color)).opacity(0.4)));
  }

  railPane(t, r) {
    return div().size(28).flex().items_center().justify_center().rounded(8)
      .when(r.selected, el => el.bg(t.selected)).child(programIcon(t, r, 14));
  }

  agentTile(t, card, colors) {
    const r = card.lead, mark = statusMark(t, card.status);
    return v_flex().relative().w(36).flex_none().p(2).rounded(10).bg(t.raised).border_1().border_color(t.border)
      .child(v_flex().items_center().gap(3).py(3).rounded(7).when(r.selected, el => el.bg(t.selected))
        .child(projectMark(t, card.mark, colors[card.mark.space], 14))
        .child(programIcon(t, r, 14)))
      .when(Boolean(mark), el => el.child(div().id(`rail-agent-mark-${r.pane}`).absolute().top(-3).right(-3).child(mark)));
  }

  prTile(t, card, colors) {
    const mark = card.url ? awayMark(t, `rail-pr-away-${card.key}`, 10) : statusMark(t, card.status);
    return v_flex().relative().w(36).flex_none().p(2).rounded(10).bg(t.raised).border_1().border_color(t.border)
      .child(v_flex().items_center().gap(2).py(2).rounded(7).when(card.rows.some(r => r.selected), el => el.bg(t.selected))
        .child(projectMark(t, card.mark, colors[card.mark.space], 14))
        .child(prPill(t, card.pr, `rail-pr-${card.key}-pr`)))
      .when(Boolean(mark), el => el.child(div().id(`rail-pr-mark-${card.key}`).absolute().top(-3).right(-3).child(mark)));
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
    const { sections, away } = arrange(data, filterOf()), gap = id => { if (rows.length) rows.push({ draw: () => div().id(id).flex_none().h(6) }); };
    const tile = card => card.pr ? add(`rail-pr-${card.key}`, this.prTile(t, card, colors), cardLabel(card, this.machineOf(card)), card.pr.title, cardAct(card))
      : add(`rail-agent-${card.lead.pane}`, this.agentTile(t, card, colors), cardLabel(card, this.machineOf(card)), card.lead.title, cardAct(card));
    sections.forEach(s => s.cards.forEach(tile));
    if (away.length) gap("rail-away-gap");
    away.forEach(tile);
    if (data.cards.length) gap("rail-gap");
    for (const card of data.cards) {
      const own = this.cardStop(card, open);
      add(`rail-card-${card.key}`, this.railCard(t, card, colors[card.space]), repoLabel(card, own.unfolded, this.machineOf(card)), card.name, own.act, own.fold);
      for (const line of card.lines) if (isOpen(line, open)) for (const r of line.rows) add(`rail-row-${r.pane}`, this.railPane(t, r), rowLabel(r), r.title, () => showPane(r));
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
