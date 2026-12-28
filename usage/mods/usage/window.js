import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { openOverlay, closeOverlay, props, settings, machines, theme, checking, run, shared } from "herdr";
import { machineList, grounded, isDue, keyOf } from "./usage.js";
import { gather } from "./accounts.js";
import { limitsTab } from "./limits.js";
import { projectsTab } from "./projects.js";
import { want, wake, refresh, RANGES } from "./history.js";
import { restore, trusted, alive } from "./saved.js";
import { trendsTab, METRICS } from "./trends.js";
import { FocusPool } from "./focus.js";

export const CHANGED = "usage.changed";
export const live = { copies: new Set(), windows: new Set() };
export const SIZE = { width: 880, height: 640 };
const MARGIN = 24;
const SMALLEST = 240;
const ONE_COLUMN = 600;
const MINUTE = 60_000;
const STEP = 40;
const CLEAR = "#00000000";

export const TABS = [
  { id: "limits", label: "Limits", body: limitsTab },
  { id: "projects", label: "Projects", body: projectsTab, history: true, groups: true },
  { id: "trends", label: "Trends", body: trendsTab, history: true, charts: true },
];

let chosen = TABS[0].id;
let span = 30;
let metric = METRICS[0];
const opened = new Set();

const METRIC_LABELS = { cost: "Cost", tokens: "Tokens" };
const rangeKey = (days) => `range-${days}`;
const metricKey = (m) => `metric-${m}`;
const RANGE_AT = TABS.length + 1;
const METRIC_AT = RANGE_AT + RANGES.length;
const CHART_AT = METRIC_AT + METRICS.length;
const CHARTS = 4;
const zoomOf = () => Number(settings()?.zoom) || 1;
const columnsOf = (width) => (width !== null && width < ONE_COLUMN ? 1 : 2);

export function openWindow() {
  const room = globalThis.window?.viewport_size?.();
  const fit = (want, have) => (Number.isFinite(have) && have > 0 ? Math.max(SMALLEST, Math.min(want, Math.floor(have / zoomOf()) - 2 * MARGIN)) : want);
  for (const id of live.windows) closeOverlay(id);
  live.windows.clear();
  live.windows.add(openOverlay({ mod: "usage", kind: "dialog", width: fit(SIZE.width, room?.width), height: fit(SIZE.height, room?.height), props: { part: "window" } }));
}

export class UsageWindow {
  constructor(cx) {
    this.focus = cx.focus_handle();
    this.handles = Object.fromEntries([...TABS.map((x) => x.id), ...RANGES.map(rangeKey), ...METRICS.map(metricKey)].map((k) => [k, cx.focus_handle()]));
    this.charts = new FocusPool(cx, CHARTS, this.focus);
    this.groups = new FocusPool(cx, CHARTS, this.focus);
    this.handles.close = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.width = null;
    this.tall = 0;
    this.day = null;
    this.closed = false;
    this.id = props()?.overlay ?? null;
    if (checking()) return;
    if (this.id) live.windows.add(this.id);
    this.focus.focus();
    this.count = shared(CHANGED);
    this.reload(cx);
    this.ask();
    cx.timer.every(MINUTE, (cx) => {
      refresh(Date.now());
      this.ask();
      this.reload(cx);
      cx.notify();
    });
  }

  reload(cx) {
    cx.spawn(async (cx) => {
      await restore(machineList(machines()).map((m) => keyOf(m.name)), Date.now(), false);
      if (!this.closed) cx.notify();
    });
  }

  tab() {
    return TABS.find((x) => x.id === chosen) ?? TABS[0];
  }

  select(id) {
    if (id === chosen) return;
    const stranded = this.groups.owns() || this.charts.owns();
    chosen = id;
    if (stranded) this.handles[id].focus();
    this.day = null;
    this.ask();
    this.tall = 0;
    this.scroll.scroll_to_item(1);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.forget();
    closeOverlay(this.id);
  }

  forget() {
    live.windows.delete(this.id);
  }

  step(by) {
    const at = TABS.findIndex((x) => x.id === this.tab().id);
    const next = TABS[(at + by + TABS.length) % TABS.length].id;
    const onTab = TABS.some((x) => this.handles[x.id].is_focused());
    this.select(next);
    if (onTab) this.handles[next].focus();
  }

  anchors() {
    const end = Math.max(Math.floor(this.tall) - 1, 0);
    const tops = [];
    for (let y = 0; y < end; y += STEP) tops.push(y);
    return [...tops, end];
  }

  move(by) {
    const tops = this.anchors();
    const at = this.scroll.offset().y;
    const seen = this.scroll.viewport_size().height;
    const pick = by === -Infinity ? 0 : by === Infinity ? tops.length - 1
      : by > 0 ? tops.findIndex((y) => y >= at + seen + by - 1) : tops.findLastIndex((y) => y <= at + by);
    this.scroll.scroll_to_item(1 + (pick >= 0 ? pick : by > 0 ? tops.length - 1 : 0));
  }

  pickRange(days) {
    if (days !== span) this.day = null;
    span = days;
  }

  pickMetric(m) {
    metric = m;
  }

  stepMetric(by) {
    const next = METRICS[(METRICS.indexOf(metric) + by + METRICS.length) % METRICS.length];
    this.pickMetric(next);
    this.handles[metricKey(next)].focus();
  }

  point(index, count, cx) {
    if (count !== span || (index !== null && !(index >= 0 && index < span))) return;
    if (index === null && this.day?.by !== "mouse") return;
    const next = index === null ? null : { index, by: "mouse" };
    if (next?.index === this.day?.index && next?.by === this.day?.by) return;
    this.day = next;
    cx.notify();
  }

  moveDay(k) {
    const last = span - 1;
    const at = this.day?.index;
    const index = k === "home" ? 0 : k === "end" ? last : at === undefined ? last : Math.min(last, Math.max(0, at + (k === "left" ? -1 : 1)));
    this.day = { index, by: "key" };
  }

  stepRange(by) {
    const next = RANGES[(RANGES.indexOf(span) + by + RANGES.length) % RANGES.length];
    this.pickRange(next);
    this.handles[rangeKey(next)].focus();
  }

  key(e, cx) {
    const k = e.key;
    const focusedTab = TABS.find((x) => this.handles[x.id].is_focused());
    const focusedRange = this.tab().history ? RANGES.find((d) => this.handles[rangeKey(d)].is_focused()) : undefined;
    const focusedMetric = this.tab().charts ? METRICS.find((m) => this.handles[metricKey(m)].is_focused()) : undefined;
    const focusedChart = this.tab().charts ? this.charts.focused() : undefined;
    const focusedGroup = this.tab().groups ? this.groups.focused() : undefined;
    if (k === "escape") this.close();
    else if ((k === "left" || k === "right") && focusedGroup) this.fold(focusedGroup, k === "right");
    else if ((k === "enter" || k === "space") && focusedMetric) this.pickMetric(focusedMetric);
    else if ((k === "left" || k === "right") && focusedMetric) this.stepMetric(k === "left" ? -1 : 1);
    else if ((k === "left" || k === "right" || k === "home" || k === "end") && focusedChart) this.moveDay(k);
    else if ((k === "enter" || k === "space") && focusedTab) this.select(focusedTab.id);
    else if ((k === "enter" || k === "space") && focusedRange) this.pickRange(focusedRange);
    else if ((k === "enter" || k === "space") && this.handles.close.is_focused()) this.close();
    else if ((k === "left" || k === "right") && focusedRange) this.stepRange(k === "left" ? -1 : 1);
    else if (k === "left" || k === "right") this.step(k === "left" ? -1 : 1);
    else if (k === "down" || k === "up") this.move(k === "down" ? STEP : -STEP);
    else if (k === "pagedown" || k === "pageup") this.move((k === "pagedown" ? 1 : -1) * Math.max(STEP, this.scroll.viewport_size().height - STEP));
    else if (k === "home" || k === "end") this.move(k === "home" ? -Infinity : Infinity);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  ring(t, handle) {
    return handle?.is_focused() ? t.accent : CLEAR;
  }

  tabs(t) {
    const tab = this.tab();
    return h_flex().id("usage-window-tabs").flex_none().p(2).gap(2).rounded(8).bg(t.foreground + "0f")
      .role("tab_list").accessibility_label("Usage views")
      .children(TABS.map((x, i) => {
        const on = x.id === tab.id;
        return div().id(`usage-window-tab-${x.id}`).h(24).px(14).flex().items_center().rounded(6).border(1)
          .border_color(this.ring(t, this.handles[x.id])).text_size(12)
          .track_focus(this.handles[x.id]).tab_index(i)
          .role("tab").aria_selected(on).set_position(i + 1, TABS.length).accessibility_label(x.label)
          .cursor_pointer()
          .when(on, (el) => el.bg(t.raised ?? t.background).font_medium().text_color(t.foreground))
          .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, cx) => { this.select(x.id); cx.notify(); })
          .child(x.label);
      }));
  }

  rangeBar(t) {
    return h_flex().id("usage-window-range").flex_none().p(2).gap(2).rounded(8).bg(t.foreground + "0f")
      .role("radio_group").accessibility_label("Days shown")
      .children(RANGES.map((d, i) => {
        const on = d === span;
        const handle = this.handles[rangeKey(d)];
        return div().id(`usage-window-range-${d}`).h(22).px(11).flex().items_center().rounded(6).border(1)
          .border_color(this.ring(t, handle)).text_size(12)
          .track_focus(handle).tab_index(RANGE_AT + i)
          .role("radio_button").aria_selected(on).set_position(i + 1, RANGES.length).accessibility_label(`Last ${d} days`)
          .cursor_pointer()
          .when(on, (el) => el.bg(t.raised ?? t.background).font_medium().text_color(t.foreground))
          .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, cx) => { this.pickRange(d); cx.notify(); })
          .child(`${d} days`);
      }));
  }

  metricBar(t) {
    return h_flex().id("usage-window-metric").flex_none().p(2).gap(2).rounded(8).bg(t.foreground + "0f")
      .role("radio_group").accessibility_label("Figures shown")
      .children(METRICS.map((m, i) => {
        const on = m === metric;
        const handle = this.handles[metricKey(m)];
        return div().id(`usage-window-metric-${m}`).h(22).px(11).flex().items_center().rounded(6).border(1)
          .border_color(this.ring(t, handle)).text_size(12)
          .track_focus(handle).tab_index(METRIC_AT + i)
          .role("radio_button").aria_selected(on).set_position(i + 1, METRICS.length).accessibility_label(METRIC_LABELS[m])
          .cursor_pointer()
          .when(on, (el) => el.bg(t.raised ?? t.background).font_medium().text_color(t.foreground))
          .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, cx) => { this.pickMetric(m); cx.notify(); })
          .child(METRIC_LABELS[m]);
      }));
  }

  trend(t, cx) {
    return {
      metric,
      day: this.day?.index ?? null,
      control: () => this.metricBar(t),
      track: (ids) => {
        this.charts.sync(ids, checking() || this.closed ? null : cx);
        return (id) => ({ handle: this.charts.get(id), index: CHART_AT + ids.indexOf(id) });
      },
      ring: (handle) => this.ring(t, handle),
      point: (index, count, cx) => this.point(index, count, cx),
    };
  }

  fold(id, open) {
    if (open) opened.add(id);
    else opened.delete(id);
  }

  folds(t, cx) {
    return {
      open: (id) => opened.has(id),
      toggle: (id, cx) => {
        this.fold(id, !opened.has(id));
        cx.notify();
      },
      track: (ids) => {
        this.groups.sync(ids, checking() || this.closed ? null : cx);
        return (id) => ({ handle: this.groups.get(id), index: CHART_AT + ids.indexOf(id) });
      },
      ring: (handle) => this.ring(t, handle),
    };
  }

  ask() {
    if (checking() || this.closed || !this.tab().history) return;
    const now = Date.now();
    want(now);
    if (wake(machineList(machines()), now)) run("usage.scan");
  }

  closeButton(t) {
    return div().id("usage-window-close").flex_none().size(24).rounded_full().border(1).border_color(this.ring(t, this.handles.close))
      .flex().items_center().justify_center().text_size(12).text_color(t.muted).bg(t.foreground + "0f")
      .track_focus(this.handles.close).tab_index(TABS.length)
      .role("button").accessibility_label("Close the Usage window")
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => this.close())
      .child("✕");
  }

  render(cx) {
    if (cx && !checking() && !this.closed && shared(CHANGED) !== this.count) {
      this.count = shared(CHANGED);
      this.reload(cx);
    }
    const t = grounded(theme());
    const now = Date.now();
    const tab = this.tab();
    const list = machineList(machines());
    const v = gather(trusted(now), list, now, { due: (s) => alive(now) && isDue(s, now), aged: true });
    const rows = tab.body(t, { v, now, list, columns: columnsOf(this.width), range: { days: span, control: () => this.rangeBar(t) }, trend: this.trend(t, cx), fold: this.folds(t, cx) });
    const head = h_flex().id("usage-window-head").flex_none().h(52).px(16).items_center().border_b(1).border_color(t.border)
      .child(div().id("usage-window-title").flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).role("heading").child("Usage"))
      .child(this.tabs(t))
      .child(h_flex().flex_1().justify_end().child(this.closeButton(t)));
    return v_flex().id("usage-window").size_full().min_h(0).rounded(8).bg(t.popover).text_size(13)
      .track_focus(this.focus).on_key_down((e, cx) => this.key(e, cx))
      .role("dialog").accessibility_label("Usage")
      .on_size_change((size, cx) => {
        const was = columnsOf(this.width);
        this.width = size.width / zoomOf();
        if (columnsOf(this.width) !== was) cx.notify();
      })
      .child(head)
      .child(div().id(`usage-window-${tab.id}`).flex_1().min_h(0).relative().overflow_y_scrollbar().track_scroll(this.scroll)
        .role("tab_panel").accessibility_label(tab.label)
        .child(v_flex().id("usage-window-rows").p(16).gap(12).children(rows).on_size_change((size, cx) => {
          const tall = size.height / zoomOf();
          if (Math.floor(tall) === Math.floor(this.tall)) return;
          this.tall = tall;
          cx.notify();
        }))
        .children(this.anchors().map((y, i) => div().id(`usage-window-anchor-${i}`).absolute().left(0).top(y).w(1).h(1))));
  }
}
