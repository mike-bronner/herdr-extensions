import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, appHome, machines, checking, settings, theme, window, run, layout, props, shared, setShared, nextCommand } from "herdr";
import {
  TICK_MS, PROBE_TIMEOUT_MS, keyOf, machineList, parseProbe, merge, waitMs, isDue,
  limitLabel, percent, clock, notice, windowLabel, groupHeading, grounded, accountName, ownLabel, sessionAndWeek, monthDay,
} from "./usage.js";
import { heatOf, tones, figuresOf, known, limitName, limitReset, logoOf, gather, creditsParts, creditsColor, summary, tintOf } from "./accounts.js";
import { CHANGED, live, UsageWindow, openWindow } from "./window.js";
import { runScan } from "./scan.js";
import { due, begin, settle, abandon, forget, want, sinceOf, readable, refresh, history } from "./history.js";
import { saved, restored, restore, keep, saveSaved, saveResult, dropResult, forgetMachine, heard, leave, readMachine, HEARD_MS } from "./saved.js";

const STORE = "machines";
export const RINGS = "usage.rings";
const VIEW = "view";
const NARROW = 160;
const HEAD_PX = 34;
const INSET = 16;
const GUTTER = 10;
const CARD_GAP = 6;
const OPEN_PX = 360;
export const ABSENT_MS = 10 * 60_000;

function load() {
  try {
    const kept = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    if (!kept || typeof kept !== "object" || Array.isArray(kept)) return {};
    const now = Date.now();
    return Object.fromEntries(Object.entries(kept).filter(([k]) => k !== "__proto__").map(([k, s]) => [k, readMachine(s, now)]).filter(([, s]) => s));
  } catch {
    return {};
  }
}

const settled = (s) => (s.busy ? { ...s, busy: false, attempt: s.answered } : { ...s, busy: false });

function loadExpanded() {
  try {
    return JSON.parse(localStorage.getItem(VIEW) ?? "null")?.expanded === true;
  } catch {
    return false;
  }
}

export default class Usage extends View {
  init(_props, cx) {
    if (props()?.part === "window") {
      this.dialog = new UsageWindow(cx);
      return;
    }
    this.width = null;
    this.rowHeight = null;
    this.railHeight = null;
    this.cardsHeight = null;
    this.room = null;
    this.asked = null;
    this.headless = props()?.headless === true;
    this.state = Object.create(null);
    this.turns = new Set();
    this.absent = new Map();
    this.expanded = loadExpanded();
    if (checking()) return;
    live.copies.add(this);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      await restore(machineList(machines()).map((m) => keyOf(m.name)), Date.now(), true);
      if (this.gone) return;
      const kept = Object.entries(saved.limits);
      this.state = Object.assign(Object.create(null), kept.length ? Object.fromEntries(kept.map(([k, s]) => [k, settled(s)])) : load());
      this.ready = true;
      this.save();
      this.tick(cx);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "scan") {
          want(Date.now());
          this.scan(cx);
        }
        if (command !== "window") continue;
        this.openWindow();
        cx.notify();
      }
    });
  }

  openWindow() {
    openWindow();
  }

  async close() {
    if (this.dialog) return this.dialog.forget();
    if (checking() || this.gone) return;
    this.gone = true;
    live.copies.delete(this);
    if (!this.ready) return;
    const now = Date.now();
    keep(this.state);
    for (const [key, s] of Object.entries(this.state)) {
      if (!s.busy) continue;
      this.state[key] = settled(s);
      if (saved.limits[key]?.attempt === s.attempt) saved.limits[key] = this.state[key];
    }
    for (const [key, s] of history.machines) if (this.turns.has(s.turn)) abandon(key, s.turn, now);
    if (!live.copies.size) leave(now);
    await this.persist();
  }

  save() {
    if (checking() || this.gone || !this.ready) return;
    keep(this.state);
    heard(Date.now());
    this.persist();
  }

  persist(quiet = false) {
    if (!quiet) this.changed();
    return saveSaved().then((ok) => {
      if (ok && localStorage.getItem(STORE) !== null) localStorage.removeItem(STORE);
      if (!quiet) this.changed();
    });
  }

  beat(now) {
    if (now - (saved.own ?? 0) < HEARD_MS) return;
    heard(now);
    this.persist(true);
  }

  prune(list, now) {
    if (!list.some((m) => m.name !== null)) {
      this.absent.clear();
      return;
    }
    const listed = new Set(list.map((m) => keyOf(m.name)));
    const known = new Set([...Object.keys(this.state), ...Object.keys(saved.limits), ...history.machines.keys()]);
    let gone = false;
    for (const key of known) {
      if (listed.has(key)) {
        this.absent.delete(key);
        continue;
      }
      if (!this.absent.has(key)) this.absent.set(key, now);
      if (now - this.absent.get(key) < ABSENT_MS) continue;
      this.absent.delete(key);
      delete this.state[key];
      forgetMachine(key);
      forget(key);
      dropResult(key);
      gone = true;
    }
    if (gone) this.persist();
  }

  narrow() {
    return this.width !== null && this.width < NARROW;
  }

  toggle(cx) {
    this.expanded = !this.expanded;
    localStorage.setItem(VIEW, JSON.stringify({ expanded: this.expanded }));
    this.fit();
    cx.notify();
  }

  blockId() {
    const find = (n) => {
      if (!n || typeof n !== "object") return null;
      if (n.type === "block" && n.content?.mod === "usage") return typeof n.id === "string" ? n.id : null;
      return (Array.isArray(n.children) ? n.children : []).map(find).find(Boolean) ?? null;
    };
    return find(layout());
  }

  fit() {
    if (checking() || this.headless) return;
    const narrow = this.narrow();
    const open = !narrow && this.expanded;
    const content = narrow ? this.railHeight : open ? this.cardsHeight : this.rowHeight;
    const fits = content === null ? null : Math.ceil(content + (narrow ? 1 : HEAD_PX + 1));
    const px = open && fits !== null ? Math.min(fits, this.room === null ? OPEN_PX : Math.floor(this.room / 3)) : fits;
    if (px === null || px === this.asked) return;
    const id = this.blockId();
    if (!id) return;
    this.asked = px;
    run("layout.resize", { id, px });
  }

  roomOf() {
    const height = globalThis.window?.viewport_size?.()?.height;
    return Number.isFinite(height) && height > 0 ? height / (Number(settings()?.zoom) || 1) : null;
  }

  measured(key, size) {
    this[key] = size.height / (Number(settings()?.zoom) || 1);
    this.fit();
  }

  tick(cx, force = false) {
    if (!this.ready || this.gone) return;
    const now = Date.now();
    const list = machineList(machines());
    this.beat(now);
    this.prune(list, now);
    if (!force && window()?.visible === false) return;
    let changed = force;
    for (const m of list) {
      if (m.name !== null && m.layout !== "ready") continue;
      const s = this.state[keyOf(m.name)];
      if (force ? s?.busy : !isDue(s, now)) continue;
      this.probe(m.name, cx);
      changed = true;
    }
    this.scan(cx);
    const seen = `${Math.floor(now / 60_000)} ${JSON.stringify(list)}`;
    if (seen !== this.seen) changed = true;
    this.seen = seen;
    if (changed) cx.notify();
  }

  probe(name, cx) {
    const key = keyOf(name);
    this.state[key] = { accounts: [], ...this.state[key], busy: true, attempt: Date.now() };
    this.save();
    cx.spawn(async (cx) => {
      let outcome;
      try {
        const script = await readTextFile(`${appHome()}/mods/usage/probe.sh`);
        if (!script) throw new Error("the probe script is missing from the mod's folder");
        outcome = parseProbe(await exec("/bin/sh", ["-c", script, "probe"], { on: name, timeout: PROBE_TIMEOUT_MS }));
      } catch (e) {
        outcome = { ok: false, error: `Could not run the probe: ${e?.message ?? String(e)}` };
      }
      if (this.gone) return;
      this.settle(key, outcome, Date.now());
      cx.notify();
    });
  }

  scan(cx) {
    if (checking() || !this.ready || this.gone) return;
    const now = Date.now();
    refresh(now);
    const keys = readable(machineList(machines())).map((m) => [m, keyOf(m.name)]);
    const unread = keys.map(([, key]) => key).filter((key) => !restored.has(key));
    if (unread.length) {
      unread.forEach((key) => restored.add(key));
      cx.spawn(async (cx) => {
        await restore(unread, Date.now(), true);
        this.scan(cx);
      });
    }
    let started = false;
    for (const [m, key] of keys) {
      if (unread.includes(key) || !due(key, now)) continue;
      const turn = begin(key, now);
      this.turns.add(turn);
      started = true;
      cx.spawn(async (cx) => {
        let script = null;
        try {
          script = await readTextFile(`${appHome()}/mods/usage/scan.py`);
        } catch {
          script = null;
        }
        const outcome = await runScan({ exec, script, on: m.name, since: sinceOf(now) });
        if (this.gone) return;
        this.turns.delete(turn);
        if (!settle(key, turn, outcome, Date.now())) return;
        if (outcome.ok) saveResult(key).then(() => this.persist());
        else this.persist();
        cx.notify();
      });
    }
    if (started) this.persist();
  }

  changed() {
    setShared(CHANGED, (Number(shared(CHANGED)) || 0) + 1);
  }

  settle(key, outcome, now) {
    const s = this.state[key];
    this.state[key] = outcome.ok
      ? { ...s, busy: false, answered: s.attempt, error: null, host: outcome.host, at: now, accounts: merge(s.accounts, outcome.accounts, now), wait: waitMs(outcome.accounts) }
      : { ...s, busy: false, answered: s.attempt, error: outcome.error, wait: undefined };
    this.save();
  }

  line(t, id, n) {
    return div().id(id).truncate().text_size(11).text_color(tones(t)[n.tone]).tooltip(n.text).child(n.text);
  }

  logo(id, path, color, w, h) {
    return div().id(id).flex_none().w(w).h(h).child(svg(path).w(w).h(h).text_color(color));
  }

  face(t, id, a, ctx, h) {
    const [path, ratio] = logoOf(a);
    return this.logo(id, path, tintOf(t, a, ctx), Math.round(h * ratio * 2) / 2, h);
  }

  publish(t, v) {
    if (checking()) return;
    const accounts = v.accounts.filter((e) => known(e.a)).map((e) => {
      const [logo, ratio] = logoOf(e.a);
      const figures = figuresOf(e.a);
      const { session, week } = sessionAndWeek(figures?.limits, e.ctx.now);
      const figure = (l) => l && { percent: l.usedPercent, color: heatOf(t, l), reset: limitReset(e.a, l, e.ctx.now) };
      const c = figures?.credits;
      return {
        name: accountName(e.a),
        logo,
        ratio,
        percent: e.top ? e.top.limit.usedPercent : null,
        color: tintOf(t, e.a, e.ctx),
        reset: e.top ? limitReset(e.a, e.top.limit, e.ctx.now) : null,
        session: figure(session),
        week: figure(week),
        credits: c?.enabled || c?.capped ? { percent: c.usedPercent, color: creditsColor(t, c), reset: c.resetsAt === null ? null : monthDay(c.resetsAt) } : null,
        stale: (!e.a.usage.ok && Boolean(figures)) || e.ctx.stale,
      };
    });
    if (JSON.stringify(shared(RINGS)) !== JSON.stringify({ accounts })) setShared(RINGS, { accounts });
  }

  bar(t, id, pct, color) {
    return div().id(id).flex_1().min_w(12).h(4).rounded_full().overflow_hidden().bg(t.foreground + "14")
      .child(div().h_full().rounded_full().bg(color).w(`${Math.min(Math.max(pct, 0), 100)}%`));
  }

  row(t, id, label, pct, color, reset) {
    return h_flex().id(id).h(18).gap(6).items_center().text_size(11.5)
      .child(div().flex_none().w(48).truncate().text_color(t.foreground).child(label))
      .child(this.bar(t, `${id}-bar`, pct, color))
      .child(div().id(`${id}-pct`).flex_none().w(32).text_right().font_semibold().text_color(color).child(percent(pct)))
      .child(div().flex_none().w(68).text_right().truncate().text_size(11).text_color(t.muted).when(Boolean(reset), (el) => el.child(reset)));
  }

  plain(t, id, label, text) {
    return h_flex().id(id).h(18).gap(6).items_center().text_size(11.5)
      .child(div().flex_none().w(48).truncate().text_color(t.foreground).child(label))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(text));
  }

  sub(t, id, text, color) {
    return div().id(id).pl(54).truncate().text_size(10.5).text_color(color).tooltip(text).child(text);
  }

  limitRows(t, a, id, figures, now) {
    return figures.limits.flatMap((l, i) => {
      const heading = a.agent === "codex" ? groupHeading(figures.limits, i) : null;
      const label = a.agent === "codex" ? windowLabel(l) : limitLabel(l);
      const row = this.row(t, `${id}-l${i}`, label, l.usedPercent, heatOf(t, l), limitReset(a, l, now))
        .tooltip(`${limitName(a, figures, l, i)} · ${percent(l.usedPercent)} used · ${limitReset(a, l, now)}`);
      return heading ? [div().id(`${id}-g${i}`).pt(2).truncate().text_size(11).text_color(t.muted).child(heading), row] : [row];
    });
  }

  creditsRows(t, a, id, c) {
    const p = creditsParts(a, c);
    if (!p) return [];
    if (p.text) return [this.plain(t, id, p.label, p.text)];
    return [
      this.row(t, id, p.label, p.percent, creditsColor(t, c), null),
      ...(p.detail ? [this.sub(t, `${id}-detail`, p.detail, t.muted)] : []),
      ...(p.note ? [this.sub(t, `${id}-note`, p.note, c.capped ? tones(t).alert : t.muted)] : []),
    ];
  }

  card(t, e) {
    const { a, id, ctx } = e;
    const plan = a.plan ?? a.kept?.plan;
    const label = ownLabel(a, plan);
    const head = h_flex().id(`${id}-head`).h(18).gap(6).items_center()
      .when(known(a), (el) => el.child(div().flex_none().w(16).flex().items_center().justify_center().child(this.face(t, `${id}-face`, a, ctx, 10))))
      .child(div().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(accountName(a)))
      .when(Boolean(plan), (el) => el.child(div().flex_none().px(6).h(15).rounded_full().bg(t.ansi5 + "26").text_size(10).font_semibold().text_color(t.ansi5).flex().items_center().child(plan)))
      .when(Boolean(label), (el) => el.child(div().id(`${id}-label`).flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(label)))
      .when(Boolean(a.email), (el) => el.tooltip(a.email));
    const machinesLine = h_flex().id(`${id}-machines`).gap(4).overflow_hidden().text_size(10.5)
      .children(e.machines.flatMap((m, k) => {
        const mark = m.n && m.n.tone !== "quiet";
        const name = div().flex_none().text_color(m.n ? tones(t)[m.n.tone] : t.dim).when(Boolean(m.n), (el) => el.tooltip(m.n.text)).child(mark ? `${m.name} !` : m.name);
        return k ? [div().flex_none().text_color(t.dim).child("·"), name] : [name];
      }));
    const card = v_flex().id(id).px(7).pt(5).pb(6).gap(1).rounded(8).border(1).border_color(t.border).bg(t.background)
      .cursor_pointer().role("button").accessibility_label(this.opens(e)).on_click(() => this.openWindow())
      .child(head).child(machinesLine)
      .when(Boolean(e.apps), (el) => el.child(div().id(`${id}-apps`).truncate().text_size(10.5).text_color(t.dim).child(e.apps)));
    if (!known(a)) return card.child(this.line(t, `${id}-notice`, { tone: "quiet", text: `This mod cannot show ${a.agent} accounts yet` }));
    const figures = figuresOf(a);
    const n = notice(a, ctx.next, ctx.now);
    const stale = !a.usage.ok || ctx.stale;
    return card
      .when(Boolean(n), (el) => el.child(this.line(t, `${id}-notice`, n)))
      .children(e.others.map((o, k) => this.line(t, `${id}-other${k}`, { tone: o.n.tone, text: `${o.machine}: ${o.n.text}` })))
      .when(Boolean(figures), (el) => el.child(v_flex().id(`${id}-figures`).pt(2).opacity(stale ? 0.5 : 1)
        .children([...this.limitRows(t, a, id, figures, ctx.now), ...(figures.credits ? this.creditsRows(t, a, `${id}-credits`, figures.credits) : [])])));
  }

  opens(e) {
    return `${accountName(e.a)}, open the Usage window`;
  }

  collapsed(t, v) {
    const cells = [];
    v.accounts.forEach((e) => {
      cells.push(div().id(`${e.id}-cell`).flex_none().px(1).py(3).cursor_pointer()
        .tooltip(summary(e))
        .opacity((!e.a.usage.ok && figuresOf(e.a)) || e.ctx.stale ? 0.5 : 1)
        .role("button").accessibility_label(this.opens(e))
        .on_click(() => this.openWindow())
        .child(known(e.a) ? this.face(t, `${e.id}-cell-face`, e.a, e.ctx, 20) : div().h(20).px(4).flex().items_center().text_size(10).text_color(t.dim).child(e.a.label)));
    });
    for (const x of v.notices) {
      const color = tones(t)[x.n.tone];
      cells.push(h_flex().id(`${x.id}:chip`).flex_none().max_w(150).h(18).mt(3).mx(1).px(6).gap(3).rounded_full().items_center()
        .bg(color + "1f").tooltip(`${x.machine}\n${x.n.text}`)
        .child(div().text_size(9).font_bold().text_color(color).child(x.n.tone === "alert" ? "×" : "…"))
        .child(div().truncate().text_size(10).text_color(color).child(x.machine)));
    }
    return h_flex().id("usage-row").on_size_change((size) => this.measured("rowHeight", size)).flex_wrap().gap_x(2).gap_y(4).pl(INSET - 1).pr(INSET + 1).pb(8).items_start().children(cells);
  }

  expandedList(t, v) {
    const notices = v.notices.map((x) => (v.many
      ? h_flex().id(`${x.id}:notice`).gap(6).px(INSET - GUTTER).items_center().text_size(11).tooltip(x.n.text)
        .child(div().flex_none().font_medium().text_color(t.dim).child(x.machine))
        .child(div().flex_1().min_w(0).truncate().text_color(tones(t)[x.n.tone]).child(x.n.text))
      : this.line(t, `${x.id}:notice`, x.n).px(INSET - GUTTER)));
    return [...notices, ...v.accounts.map((e) => this.card(t, e))];
  }

  narrowList(t, v) {
    const rows = v.accounts.map((e) => {
      const figures = figuresOf(e.a);
      return div().id(e.id).h(22).px(4).text_size(11.5).text_center().tooltip(summary(e))
        .cursor_pointer().role("button").accessibility_label(this.opens(e)).on_click(() => this.openWindow())
        .text_color(e.top ? heatOf(t, e.top.limit) : figures || !known(e.a) ? t.dim : tones(t)[notice(e.a, e.ctx.next, e.ctx.now)?.tone ?? "quiet"])
        .opacity(e.a.usage.ok ? 1 : 0.5)
        .child(e.top ? percent(e.top.limit.usedPercent) : figures || !known(e.a) || notice(e.a, e.ctx.next, e.ctx.now)?.tone !== "alert" ? "–" : "!");
    });
    const notices = v.notices.map((x) => div().id(`${x.id}:notice`).h(22).px(4).text_size(11.5).text_center()
      .text_color(tones(t)[x.n.tone]).tooltip(`${x.machine}\n${x.n.text}`).child(x.n.tone === "alert" ? "×" : "…"));
    return [...rows, ...notices];
  }

  refreshButton(t, busy, updated) {
    return div().id("usage-refresh").p(2).rounded(4).text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(updated ? `Refresh usage · updated ${clock(updated)}` : "Refresh usage")
      .on_click((_e, cx) => this.tick(cx, true))
      .child(busy
        ? svg("mods/workspace-chrome/spinner.svg").size(13).spin(900)
        : svg("mods/usage/refresh.svg").size(13));
  }

  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    const room = this.roomOf();
    if (room !== this.room) {
      this.room = room;
      if (!checking()) cx.timer.after(0, () => this.fit());
    }
    const t = grounded(theme());
    const now = Date.now();
    const list = machineList(machines());
    const narrow = this.narrow();
    const busy = list.some((m) => this.state[keyOf(m.name)]?.busy);
    const updated = Math.max(0, ...list.map((m) => this.state[keyOf(m.name)]?.at ?? 0)) || null;
    const v = gather(this.state, list, now);
    this.publish(t, v);
    if (this.headless) return div().id("usage");

    const body = narrow
      ? v_flex().id("usage-list").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().id("usage-rail").flex_none().on_size_change((size) => this.measured("railHeight", size)).children(this.narrowList(t, v)))
      : this.expanded
        ? v_flex().id("usage-list").flex_1().min_h(0).px(GUTTER).overflow_y_scrollbar()
          .child(v_flex().id("usage-cards").flex_none().gap(CARD_GAP).pb(CARD_GAP).on_size_change((size) => this.measured("cardsHeight", size)).children(this.expandedList(t, v)))
        : v_flex().id("usage-list").flex_1().min_h(0).overflow_y_scrollbar().child(this.collapsed(t, v));

    return v_flex()
      .id("usage")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .on_size_change((size, cx) => {
        const was = this.narrow();
        this.width = size.width / (Number(settings()?.zoom) || 1);
        if (this.narrow() !== was) cx.notify();
        this.fit();
      })
      .when(!narrow, (el) => el.child(h_flex().id("usage-head").px(INSET).h(HEAD_PX).pt(10).pb(4).flex_none().items_center().justify_between()
        .child(h_flex().id("usage-toggle").gap(4).items_center().cursor_pointer()
          .tooltip(this.expanded ? "Fold to one logo per account" : "Show every account's limits")
          .on_click((_e, cx) => this.toggle(cx))
          .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Usage"))
          .child(div().text_size(9).text_color(t.dim).child(this.expanded ? "▾" : "▸")))
        .child(this.refreshButton(t, busy, updated))))
      .child(body);
  }
}
