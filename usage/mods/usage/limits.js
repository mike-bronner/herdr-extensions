import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { percent, notice, accountName, ownLabel, since } from "./usage.js";
import { heatOf, tones, figuresOf, known, limitName, limitReset, logoOf, creditsParts, creditsColor, summary, tintOf, figuresFrom } from "./accounts.js";

const resetWords = (text) => (text === "not started" || text === "reset" ? text : `resets ${text}`);
const fill = (pct) => `${Math.min(Math.max(pct, 0), 100)}%`;

function line(t, id, n) {
  return div().id(id).text_size(11.5).text_color(tones(t)[n.tone]).child(n.text);
}

function meter(t, id, name, pct, color, under) {
  const words = under.map((u) => u.text);
  return v_flex().id(id).gap(4).role("meter").accessibility_label([`${name}, ${percent(pct)} used`, ...words].join(", "))
    .child(h_flex().id(`${id}-top`).gap(8).items_center().justify_between().text_size(12)
      .child(div().id(`${id}-name`).min_w(0).truncate().text_color(t.foreground).child(name))
      .child(div().id(`${id}-pct`).flex_none().font_semibold().text_color(color).child(percent(pct))))
    .child(div().id(`${id}-bar`).h(4).rounded_full().overflow_hidden().bg(t.foreground + "14")
      .child(div().h_full().rounded_full().bg(color).w(fill(pct))))
    .children(under.map((u, k) => div().id(`${id}-under${k}`).text_size(11).text_color(u.color ?? t.muted).child(u.text)));
}

function plain(t, id, name, text) {
  return h_flex().id(id).gap(8).items_center().justify_between().text_size(12)
    .child(div().id(`${id}-name`).flex_none().text_color(t.foreground).child(name))
    .child(div().id(`${id}-text`).min_w(0).truncate().text_color(t.muted).child(text));
}

function figureBlocks(t, a, id, figures, now) {
  const limits = figures.limits.map((l, i) => meter(t, `${id}-l${i}`, limitName(a, figures, l, i), l.usedPercent, heatOf(t, l), [{ text: resetWords(limitReset(a, l, now)) }]));
  const c = figures.credits;
  const p = c ? creditsParts(a, c) : null;
  if (!p) return limits;
  if (p.text) return [...limits, plain(t, `${id}-credits`, p.label, p.text)];
  const under = [p.detail && { text: p.detail }, p.note && { text: p.note, color: c.capped ? tones(t).alert : null }].filter(Boolean);
  return [...limits, meter(t, `${id}-credits`, p.label, p.percent, creditsColor(t, c), under)];
}

function card(t, e) {
  const { a, ctx } = e;
  const id = `win-${e.id}`;
  const plan = a.plan ?? a.kept?.plan;
  const label = ownLabel(a, plan);
  const [path, ratio] = logoOf(a);
  const head = h_flex().id(`${id}-head`).gap(8).items_center()
    .when(known(a), (el) => el.child(div().id(`${id}-face`).flex_none().w(Math.round(14 * ratio * 2) / 2).h(14).child(svg(path).size_full().text_color(tintOf(t, a, ctx)))))
    .child(div().id(`${id}-name`).flex_none().font_semibold().text_color(t.foreground).child(accountName(a)))
    .child(div().id(`${id}-label`).flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).when(Boolean(label), (el) => el.child(label)))
    .when(Boolean(plan), (el) => el.child(div().id(`${id}-plan`).flex_none().px(8).h(18).flex().items_center().rounded_full().bg(t.ansi5 + "26").text_size(10.5).font_semibold().text_color(t.ansi5).child(plan)));
  const where = h_flex().id(`${id}-machines`).flex_wrap().gap(4).text_size(11)
    .children(e.machines.flatMap((m, k) => {
      const mark = m.n && m.n.tone !== "quiet";
      const name = div().flex_none().text_color(m.n ? tones(t)[m.n.tone] : t.dim).child(mark ? `${m.name} !` : m.name);
      return k ? [div().flex_none().text_color(t.dim).child("·"), name] : [name];
    }));
  const who = [a.email, e.apps].filter(Boolean).join(" · ");
  const base = v_flex().id(id).min_w(0).p(14).gap(10).rounded(10).bg(t.foreground + "0a")
    .role("group").accessibility_label(summary(e))
    .child(v_flex().id(`${id}-top`).gap(3).child(head).child(where)
      .when(Boolean(who), (el) => el.child(div().id(`${id}-who`).truncate().text_size(11).text_color(t.dim).child(who))));
  if (!known(a)) return base.child(line(t, `${id}-notice`, { tone: "quiet", text: `This mod cannot show ${a.agent} accounts yet` }));
  const figures = figuresOf(a);
  const n = notice(a, ctx.next, ctx.now);
  const stale = !a.usage.ok || ctx.stale;
  const keptAt = !a.usage.ok && figures && a.kept?.at != null ? figuresFrom(since(a.kept.at, ctx.now)) : null;
  return base
    .when(Boolean(n), (el) => el.child(line(t, `${id}-notice`, n)))
    .when(Boolean(keptAt), (el) => el.child(line(t, `${id}-kept`, { tone: "quiet", text: keptAt })))
    .children(e.others.map((o, k) => line(t, `${id}-other${k}`, { tone: o.n.tone, text: `${o.machine}: ${o.n.text}` })))
    .when(Boolean(figures), (el) => el.child(v_flex().id(`${id}-figures`).gap(10).opacity(stale ? 0.5 : 1).children(figureBlocks(t, a, id, figures, ctx.now))));
}

const LINE = 16;
const meterHeight = (under) => LINE + 8 + under * (4 + LINE);

function figuresHeight(a, figures) {
  const c = figures.credits;
  const p = c ? creditsParts(a, c) : null;
  const credits = p ? [p.text ? LINE : meterHeight([p.detail, p.note].filter(Boolean).length)] : [];
  const blocks = [...figures.limits.map(() => meterHeight(1)), ...credits];
  return blocks.reduce((sum, h, i) => sum + h + (i ? 10 : 0), 0);
}

function heightOf(e) {
  const { a, ctx } = e;
  const top = 28 + 18 + 3 + LINE + (a.email || e.apps ? 3 + LINE : 0);
  if (!known(a)) return top + 10 + LINE;
  const figures = figuresOf(a);
  const lines = [notice(a, ctx.next, ctx.now), !a.usage.ok && figures && a.kept?.at != null, ...e.others].filter(Boolean).length;
  return top + lines * (10 + LINE) + (figures ? 10 + figuresHeight(a, figures) : 0);
}

function placed(accounts, columns) {
  const cols = Array.from({ length: columns }, () => ({ height: 0, accounts: [] }));
  for (const e of accounts) {
    const col = cols.reduce((low, c) => (c.height < low.height ? c : low));
    col.accounts.push(e);
    col.height += heightOf(e) + 12;
  }
  return cols.map((c) => c.accounts);
}

export function limitsTab(t, { v, columns }) {
  const rows = [];
  if (v.notices.length) {
    rows.push(v_flex().id("win-notices").gap(4).children(v.notices.map((x) => line(t, `win-${x.id}:notice`, { tone: x.n.tone, text: v.many ? `${x.machine} · ${x.n.text}` : x.n.text }))));
  }
  if (!v.accounts.length && !v.notices.length) rows.push(div().id("win-empty").text_color(t.muted).child("No sign-ins found for any supported agent."));
  if (v.accounts.length) {
    rows.push(h_flex().id("win-cards").flex_none().gap(12).items_start()
      .children(placed(v.accounts, columns).map((list, k) => v_flex().id(`win-col-${k}`).flex_1().min_w(0).gap(12).children(list.map((e) => card(t, e))))));
  }
  return rows;
}
