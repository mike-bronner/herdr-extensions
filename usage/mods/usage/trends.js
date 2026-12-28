import { div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { monthDay, weekday } from "./usage.js";
import { summarize, trends, DAYS } from "./history.js";
import { colorOf, usd, tokens, modelName, noticeText, noticeLine, emptyText } from "./projects.js";
import { CLAUDE_LOGO, OPENAI_LOGO, OPENCODE_LOGO } from "./logos.js";

export const METRICS = ["cost", "tokens"];
const LOGOS = { claude: [CLAUDE_LOGO, 1], codex: [OPENAI_LOGO, 1], opencode: [OPENCODE_LOGO, 0.8] };
const TALL = { total: 150, account: 100 };
const AXIS = 44;
const LABEL = 14;
const BAR = 0.7;
const FADED = "66";
const NOTE = "Under the total, each account has its own chart, and use in a folder that no known account owns has a chart named by its app and folder. The account charts add up to the total. The line in each chart is its 7-day average, up to yesterday. Each chart has its own scale. Bars stack the models in the legend's order from the bottom, and gray models share one part. Today's bar is faded because the day is not over. Cost is an estimate at API list prices. Tokens are tokens in, cached ones included, plus tokens out. Point at a day, or Tab to a chart and press Left or Right, to read its figures.";
const READ = "Only 90 days are read, so the 7-day average starts on the range's seventh day.";
const UNKNOWN = "not known";
const STEPS = [1, 2, 2.5, 5, 10];

const dateOf = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};
const short = (day) => monthDay(dateOf(day));
const pct = (n) => `${Number(n.toFixed(3))}%`;
const placeOf = (account, many) => [account.signedIn || !many ? null : account.machine ?? "This computer", account.label].filter(Boolean).join(" · ") || null;
const nameOf = (chart, many) => {
  const a = chart.account;
  if (!a) return "All providers";
  return [a.name, a.plan, placeOf(a, many), a.signedIn ? null : "no known account"].filter(Boolean).join(", ");
};

export function scale(max) {
  if (!(max > 0)) return { top: 1, ticks: [1, 0] };
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = STEPS.map((s) => s * mag).find((s) => s >= raw);
  const count = Math.ceil(max / step - 1e-9);
  return { top: step * count, ticks: Array.from({ length: count + 1 }, (_, i) => step * (count - i)) };
}

function places(n) {
  for (let d = 0; d < 12; d++) if (Math.abs(Math.round(n * 10 ** d) - n * 10 ** d) < 1e-6) return d;
  return 12;
}

function compact(n, step) {
  const [d, u] = n >= 1e9 ? [1e9, "B"] : n >= 1e6 ? [1e6, "M"] : n >= 1e3 ? [1e3, "K"] : [1, ""];
  return `${Number((n / d).toFixed(places(step / d)))}${u}`;
}

export function axisText(metric, v, step) {
  if (metric === "tokens") return compact(v, step);
  if (v === 0) return "$0";
  return v < 1 ? `$${v.toFixed(Math.max(2, places(step)))}` : `$${compact(v, step)}`;
}

function amount(metric, figure) {
  if (metric === "tokens") return tokens(figure.tokens);
  if (!figure.priced) return "no price";
  return figure.unpriced ? `${usd(figure.cost)}+` : usd(figure.cost);
}

const said = (metric, figure) => (metric === "tokens" ? `${tokens(figure.tokens)} tokens` : !figure.priced ? "no list price" : figure.unpriced ? `${usd(figure.cost)} estimated, the rest has no list price` : `${usd(figure.cost)} estimated`);

function dayFigure(chart, i) {
  const out = { cost: 0, tokens: 0, priced: false, unpriced: false };
  for (const d of chart.days[i].values()) {
    out.cost += d.cost;
    out.tokens += d.tokens;
    out.priced ||= d.priced;
    out.unpriced ||= d.unpriced;
  }
  return { ...out, priced: out.priced || !out.unpriced };
}

const totalFigure = (chart) => ({ cost: chart.cost, tokens: chart.tokens, priced: chart.models.some((m) => m.priced) || !chart.unpriced, unpriced: chart.unpriced });
const unknownOn = (chart, data, i) => data.days[i] < chart.known;
const modelUnknown = (chart, data, i, m) => unknownOn(chart, data, i) && m.agent === "claude";

function geometry(chart, metric, n, todayAt, tall) {
  const sums = chart.days.map((m) => chart.groups.map((g) => g.keys.reduce((a, k) => a + (m.get(k)?.[metric] ?? 0), 0)));
  const max = Math.max(0, ...sums.map((parts) => parts.reduce((a, x) => a + x, 0)), ...chart.trend[metric].filter((x) => x !== null));
  const { top, ticks } = scale(max);
  const slot = 100 / n;
  const gap = 100 / tall;
  const y = (v) => 100 - (v / top) * 100;
  const fills = chart.groups.map(() => [null, null]);
  sums.forEach((parts, i) => {
    const x0 = i * slot + (slot * (1 - BAR)) / 2;
    const x1 = x0 + slot * BAR;
    let base = 0;
    parts.forEach((v, k) => {
      if (v <= 0) return;
      const low = y(base) - (base > 0 ? gap : 0);
      base += v;
      const high = y(base);
      if (low - high <= 0) return;
      const at = i === todayAt ? 1 : 0;
      fills[k][at] ??= PathBuilder.fill();
      fills[k][at].add_polygon([[pct(x0), pct(high)], [pct(x1), pct(high)], [pct(x1), pct(low)], [pct(x0), pct(low)]], true);
    });
  });
  let line = null;
  let open = false;
  chart.trend[metric].forEach((v, i) => {
    if (v === null) {
      open = false;
      return;
    }
    const next = chart.trend[metric][i + 1];
    const point = [pct((i + 0.5) * slot), pct(y(v))];
    line ??= PathBuilder.stroke(1.5);
    if (!open && (next === undefined || next === null)) {
      line.move_to(pct((i + (1 - BAR) / 2) * slot), point[1]).line_to(pct((i + (1 + BAR) / 2) * slot), point[1]);
      return;
    }
    if (open) line.line_to(...point);
    else line.move_to(...point);
    open = true;
  });
  const grid = ticks.reduce((p, v) => p.move_to("0%", pct(y(v))).line_to("100%", pct(y(v))), PathBuilder.stroke(1)).build();
  const marks = chart.marks.length ? chart.marks.reduce((p, m) => {
    const x = pct(m.at * slot);
    return p.move_to(x, "0%").line_to(x, "100%");
  }, PathBuilder.stroke(1).dash_array([3, 3])).build() : null;
  return {
    top,
    ticks,
    grid,
    marks,
    line: line?.build() ?? null,
    parts: chart.groups.map((g, k) => ({ slot: g.slot, full: fills[k][0]?.build() ?? null, today: fills[k][1]?.build() ?? null })),
  };
}

const drawn = new WeakMap();

function shapes(data, chart, metric) {
  if (!drawn.has(data)) drawn.set(data, new Map());
  const cache = drawn.get(data);
  const key = `${chart.id}|${metric}`;
  if (!cache.has(key)) cache.set(key, geometry(chart, metric, data.days.length, data.days.indexOf(data.today), chart.agent === null ? TALL.total : TALL.account));
  return cache.get(key);
}

function marksText(chart, many) {
  return chart.marks.map((m) => `First Claude Code record${many ? ` on ${m.machine ?? "this computer"}` : ""}: ${short(m.day)}.`);
}

function heldText(chart, data) {
  const h = chart.held;
  if (h?.reason === "unread") {
    return h.until < data.today
      ? `The 7-day average starts ${short(h.until)}, because Claude Code's records could not all be read.`
      : "No 7-day average yet, because Claude Code's records could not all be read.";
  }
  if (h?.reason !== "record") return null;
  return h.until < data.today
    ? `The 7-day average starts ${short(h.until)}, a week after the first Claude Code record on ${short(h.from)}.`
    : `No 7-day average yet, because the first Claude Code record is on ${short(h.from)}.`;
}

const notesOf = (chart, data, many) => [...marksText(chart, many), heldText(chart, data)].filter(Boolean);

function averageText(chart, i, metric) {
  const avg = chart.trend[metric][i];
  if (avg === null) return "";
  return `, 7-day average ${metric === "tokens" ? tokens(avg) : `${usd(avg)}${chart.partial[i] ? "+" : ""}`}`;
}

function dayText(chart, data, i, metric) {
  const day = data.days[i];
  const when = `${weekday(dateOf(day))}, ${short(day)}${day === data.today ? ", today so far" : ""}`;
  if (!unknownOn(chart, data, i)) return `${when}: ${amount(metric, dayFigure(chart, i))}${averageText(chart, i, metric)}`;
  const why = chart.basis === "record" ? "before the first Claude Code record" : "because Claude Code's records could not all be read";
  if (chart.days[i].size) return `${when}: ${amount(metric, dayFigure(chart, i))} without Claude Code, which is ${UNKNOWN} ${why}`;
  return `${when}: ${UNKNOWN}, ${why}`;
}

function modelFigure(chart, data, metric, at, m, speech) {
  if (at === null) return speech ? said(metric, m) : amount(metric, m);
  if (modelUnknown(chart, data, at, m)) return UNKNOWN;
  const f = chart.days[at].get(m.key);
  if (!f) return speech ? "no use" : "none";
  return speech ? said(metric, f) : amount(metric, f);
}

function legend(t, id, chart, data, metric, at) {
  return h_flex().id(`${id}-models`).flex_wrap().gap_x(14).gap_y(3).text_size(11.5).text_color(t.muted).role("list").accessibility_label("Models")
    .children(chart.models.map((m, k) => {
      const name = modelName(m.agent, m.model);
      const mark = div().flex_none().size(9).rounded(3);
      return h_flex().id(`${id}-model${k}`).gap(5).items_center().role("list_item").accessibility_label(`${name}, ${modelFigure(chart, data, metric, at, m, true)}`)
        .child(m.priced ? mark.bg(colorOf(t, m.slot)) : mark.border(1).border_color(t.muted))
        .child(div().child(`${name} ${modelFigure(chart, data, metric, at, m, false)}`));
    }));
}

function spokenChart(chart, data, metric, at, shape, many) {
  const step = shape.ticks[0] - shape.ticks[1];
  const parts = [`${nameOf(chart, many)}: ${said(metric, totalFigure(chart))} in the last ${data.days.length} days. The scale runs from ${axisText(metric, 0, step)} to ${axisText(metric, shape.top, step)}.`, ...notesOf(chart, data, many)];
  if (at !== null) {
    const models = chart.models.map((m) => `${modelName(m.agent, m.model)} ${modelFigure(chart, data, metric, at, m, true)}`);
    parts.push(`${dayText(chart, data, at, metric)}. ${models.join(", ")}.`);
  } else parts.push("Press Left or Right for each day's figures.");
  return parts.join(" ");
}

function plot(t, id, data, shape, tall, trend) {
  const n = data.days.length;
  const paint = globalThis.window?.paint_path;
  const draw = (name, path, color) => (path && paint ? [paint.call(globalThis.window, path, color).id(`${id}-${name}`).absolute().top(0).left(0).size_full()] : []);
  const at = trend.day;
  return div().id(`${id}-plot`).flex_1().min_w(0).h(tall).mt(LABEL / 2).relative()
    .on_mouse_move((e, cx) => {
      const w = e.bounds?.width;
      if (!(w > 0)) return;
      trend.point(Math.min(n - 1, Math.max(0, Math.floor((e.local_position.x / w) * n))), n, cx);
    })
    .on_hover((over, cx) => {
      if (!over) trend.point(null, n, cx);
    })
    .when(at !== null, (el) => el.child(div().id(`${id}-day`).absolute().top(0).bottom(0).left(pct((at * 100) / n)).w(pct(100 / n)).rounded(2).bg(t.foreground + "14")))
    .children(draw("grid", shape.grid, t.border))
    .children(shape.parts.flatMap((p, k) => [...draw(`part${k}`, p.full, colorOf(t, p.slot)), ...draw(`part${k}-today`, p.today, colorOf(t, p.slot) + FADED)]))
    .children(draw("marks", shape.marks, t.muted))
    .children(draw("line", shape.line, t.foreground));
}

function accountHead(t, el, id, name, a, many) {
  const label = placeOf(a, many);
  return el.child(name.flex_none().child(a.name))
    .child(div().id(`${id}-label`).flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).when(Boolean(label), (el) => el.child(label)))
    .when(Boolean(a.plan), (el) => el.child(div().id(`${id}-plan`).flex_none().px(8).h(18).flex().items_center().rounded_full().bg(t.ansi5 + "26").text_size(10.5).font_semibold().text_color(t.ansi5).child(a.plan)));
}

function chartCard(t, chart, data, metric, trend, many, focus) {
  const id = `trend-${chart.id}`;
  const tall = chart.agent === null ? TALL.total : TALL.account;
  const shape = shapes(data, chart, metric);
  const step = shape.ticks[0] - shape.ticks[1];
  const at = trend.day;
  const n = data.days.length;
  const logo = LOGOS[chart.agent];
  const a = chart.account;
  const name = div().id(`${id}-name`).font_semibold().text_color(t.foreground);
  const head = h_flex().id(`${id}-head`).gap(6).items_center()
    .when(Boolean(logo), (el) => el.child(svg(logo[0]).flex_none().w(13 * logo[1]).h(13).text_color(t.foreground)))
    .when(!a, (el) => el.child(name.flex_1().min_w(0).truncate().child(nameOf(chart, many))))
    .when(Boolean(a), (el) => accountHead(t, el, id, name, a, many))
    .child(div().id(`${id}-total`).flex_none().font_semibold().text_color(t.foreground).child(metric === "tokens" ? `${tokens(chart.tokens)} tokens` : chart.unpriced && chart.cost === 0 ? "No price" : amount("cost", totalFigure(chart))));
  const axis = v_flex().id(`${id}-axis`).flex_none().w(AXIS).h(tall + LABEL).pr(6).justify_between().text_size(10.5).text_color(t.muted)
    .children(shape.ticks.map((v, k) => div().id(`${id}-tick${k}`).h(LABEL).text_right().child(axisText(metric, v, step))));
  const picks = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  const dates = h_flex().id(`${id}-dates`).pl(AXIS).justify_between().text_size(10.5).text_color(t.muted)
    .children(picks.map((i) => div().id(`${id}-date${i}`).child(short(data.days[i]))));
  const caption = div().id(`${id}-caption`).text_size(11.5).text_color(t.foreground).role("status")
    .child(at === null ? `Last ${n} days` : dayText(chart, data, at, metric));
  return v_flex().id(id).flex_1().min_w(0).px(14).py(10).gap(6).rounded(10).border(1).border_color(trend.ring(focus.handle)).bg(t.foreground + "0a")
    .when(Boolean(focus.handle), (el) => el.track_focus(focus.handle).tab_index(focus.index))
    .role("group").accessibility_label(spokenChart(chart, data, metric, at, shape, many))
    .child(head)
    .child(h_flex().id(`${id}-body`).items_start().child(axis).child(plot(t, id, data, shape, tall, trend)))
    .child(dates)
    .children(notesOf(chart, data, many).map((text, k) => div().id(`${id}-mark${k}`).text_size(11.5).text_color(t.muted).child(text)))
    .child(caption)
    .child(legend(t, id, chart, data, metric, at));
}

function grid(charts, card, columns) {
  const rows = [];
  for (let i = 0; i < charts.length; i += columns) {
    const row = i / columns;
    const cells = charts.slice(i, i + columns).map((c) => v_flex().id(`trend-${c.id}-cell`).flex_1().min_w(0).child(card(c)));
    while (cells.length < columns) cells.push(v_flex().id(`trend-row${row}-gap${cells.length}`).flex_1().min_w(0));
    rows.push(h_flex().id(`trend-row${row}`).gap(12).items_start().children(cells));
  }
  return v_flex().id("trend-accounts").flex_none().gap(12).children(rows);
}

export function trendsTab(t, { v, list, range, trend, now, columns }) {
  const s = summarize(list, range.days, now, v.accounts);
  const data = trends(list, range.days, v.accounts);
  const many = list.length > 1;
  const shown = { ...trend, day: trend.day !== null && trend.day < data.days.length ? trend.day : null };
  const rows = [
    h_flex().id("trend-top").flex_none().flex_wrap().gap(12).items_center().justify_between()
      .child(range.control())
      .child(trend.control()),
  ];
  if (s.notices.length) rows.push(v_flex().id("trend-notices").flex_none().gap(4).children(s.notices.map((n, k) => noticeLine(t, `trend-notice-${k}`, noticeText(n, many)))));
  if (s.read && !data.charts.length) rows.push(div().id("trend-empty").text_color(t.muted).child(emptyText(s, range.days)));
  const total = data.charts.find((c) => c.agent === null);
  const accounts = total ? data.accounts : [];
  const focusOf = trend.track(total ? [total.id, ...accounts.map((c) => c.id)] : []);
  const card = (c) => chartCard(t, c, data, trend.metric, shown, many, focusOf(c.id));
  if (total) rows.push(card(total));
  if (accounts.length) rows.push(grid(accounts, card, columns));
  if (data.charts.length) rows.push(div().id("trend-note").text_size(11.5).text_color(t.muted).child(range.days === DAYS ? `${NOTE} ${READ}` : NOTE));
  return rows;
}
