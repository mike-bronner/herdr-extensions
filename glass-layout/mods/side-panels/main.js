import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, checking, run, theme, shared, layout, window, nextCommand, props } from "herdr";
import { dragWidth, startDrag } from "./grip.js";
import { ACTIONS, BINDINGS, BLOCK, CAPTIONS, KEYS, KEY_CONTEXT, PANELS, captionSize, captionsWidth, findNode, landing, offered, openFill, placedBlock, savedChoices, shownOf } from "./group.js";

const CLEAR = "#00000000";
const HALO = 4;
let keysBound = false;

export default class SidePanels extends View {
  init(_props, cx) {
    this.grip = props()?.grip === true;
    this.hovered = false;
    this.drag = null;
    if (this.grip) return this.passFocusOn(cx);
    this.focus = cx.focus_handle();
    this.at = null;
    this.ids = [];
    this.captions = [];
    this.state = { panel: false, active: null };
    this.pending = null;
    if (checking()) return;
    this.bindKeys(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command !== "focus" && command !== "focus-last") continue;
        if (command === "focus") this.tookFocus(cx);
        this.at = command === "focus-last" ? this.captions[0] ?? null : null;
        this.focus.focus();
        cx.notify();
      }
    });
  }

  passFocusOn(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        if (await nextCommand() !== "focus") continue;
        if (landing.pills) {
          landing.pills = null;
          continue;
        }
        const wait = { by: this, taken: false };
        landing.grip = wait;
        cx.timer.after(100, () => {
          if (landing.grip === wait) landing.grip = null;
          if (!wait.taken && !this.closed) run("pane.go", { direction: "left" });
        });
      }
    });
  }

  tookFocus(cx) {
    if (landing.grip) {
      landing.grip.taken = true;
      landing.grip = null;
      return;
    }
    const mark = { by: this };
    landing.pills = mark;
    cx.timer.after(100, () => { if (landing.pills === mark) landing.pills = null; });
  }

  async close() {
    this.closed = true;
    if (landing.grip?.by === this) landing.grip = null;
    if (landing.pills?.by === this) landing.pills = null;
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
    const from = this.state, panel = Boolean(value);
    if (from.panel && !panel) run("layout.hide", { id: "panel" });
    if (panel && from.active !== value) run("layout.select", { stack: "panel-body", child: value });
    if (panel && !from.panel) run("layout.show", { id: "panel" });
    this.state = { panel, active: panel ? value : from.active };
  }

  sync(space, seen, cx) {
    if (space?.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space?.id;
      this.pending = null;
      this.state = seen;
      const stored = space ? savedChoices()[space.id] : null;
      const want = this.ids.includes(stored) ? stored : null;
      if (space && switching && want !== shownOf(seen)) {
        this.show(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== shownOf(seen)) return;
    this.pending = null;
    this.state = seen;
    if (!space) return;
    const now = shownOf(seen), stored = savedChoices()[space.id];
    if (now !== null || typeof stored !== "string" || this.ids.includes(stored)) this.save(space.id, now);
  }

  press(event, cx) {
    cx.stop_propagation();
    if (checking()) return;
    this.drag = startDrag(layout(), event);
    cx.notify();
  }

  move(event, cx) {
    if (!this.drag) return;
    if (event.pressed_button !== "left") return this.release(cx);
    const px = dragWidth(this.drag, event.position.x);
    if (px === this.drag.sent) return;
    this.drag.sent = px;
    run("layout.resize", { id: "panel", px });
  }

  release(cx) {
    if (!this.drag) return;
    this.drag = null;
    cx.notify();
  }

  renderGrip(t) {
    return div().id("side-panel-grip").size_full().flex().items_center().justify_center().cursor_col_resize()
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_mouse_down("left", (event, cx) => this.press(event, cx))
      .on_window_mouse_move((event, cx) => this.move(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.release(cx))
      .when(this.hovered || Boolean(this.drag), el => el.child(div().id("side-panel-grip-bar").w(4).h(36).rounded(2).bg(t.foreground)));
  }

  render(cx) {
    const t = theme();
    if (this.grip) return this.renderGrip(t);
    const root = layout();
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const picked = shared("workspace.panels");
    this.ids = panel ? offered(Array.isArray(picked) ? picked : ["files", "changes"], body) : [];
    const w = window();
    this.captions = w?.buttons ? Object.keys(CAPTIONS) : [];
    if (w?.buttons) this.fit(root, w);
    this.sync(spaces().find(s => s.active), { panel: Boolean(panel && !panel.hidden), active: body?.active ?? null }, cx);
    const focused = this.focus.is_focused();
    if (focused && !this.ids.includes(this.at) && !this.captions.includes(this.at)) this.at = this.firstPill() ?? this.captions[0] ?? null;
    const holder = focused && (this.ids.includes(this.at) || this.captions.includes(this.at)) ? this.at : null;
    const ring = (id, element, radius, face) => div().id(element).flex_none().child(face.rounded(radius))
      .when(holder === id, el => el.m(-HALO).border(HALO).border_color(CLEAR).rounded(radius + HALO)
        .track_focus(this.focus).focus(s => s.border_color(t.halo ?? t.accent)));
    const stop = (_e, cx) => cx.stop_propagation();
    const pill = id => {
      const [label, icon] = PANELS[id];
      const on = this.on(id);
      return ring(id, `panel-${id}`, 14, div().h(28).w(32).flex().items_center().justify_center()
        .when(on, el => el.bg(openFill(t))).text_color(on ? t.accent : t.foreground)
        .when(!on, el => el.hover(s => s.bg(t.hover))).child(svg(icon).size(15)))
        .accessibility_label(on ? `${label}, shown` : label).tooltip(label)
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.toggle(id, cx); });
    };
    const windows = w?.platform === "windows", size = captionSize(w?.platform);
    const caption = (id, name, label) => ring(id, id, windows ? 6 : size / 2, div().size(size).flex().items_center().justify_center()
      .when(!windows, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .child(svg(`mods/sheet-tabs-browser/win-${name}.svg`).size(windows ? 16 : 14)))
      .accessibility_label(label).tooltip(label)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run(CAPTIONS[id]); });
    return Object.entries(ACTIONS).reduce((el, [name, command]) => el.on_action(name, (_e, cx) => this.key(command, cx)),
      h_flex().id("side-panels").relative().size_full().pr(12).gap(12).items_center().justify_end().key_context(KEY_CONTEXT))
      .on_key_down((e, cx) => {
        const command = KEYS[e.keystroke];
        if (this.keysUnbound && command && (command !== "activate" || holder === null)) this.key(command, cx);
      })
      .child(div().id("side-panel-keys").absolute().size(0).when(holder === null, el => el.track_focus(this.focus)))
      .when(this.ids.length > 0, el => el.child(h_flex().id("panel-capsule").h(36).px(4).gap(HALO).flex_none().items_center().rounded(18)
        .bg(t.raised).border_1().border_color(t.border).shadow_sm()
        .children(this.ids.map(pill))))
      .when(this.captions.length > 0, el => el.child(h_flex().id("window-buttons").gap(8).flex_none().items_center()
        .child(caption("minimize", "min", "Minimize"))
        .child(caption("maximize", w.maximized ? "restore" : "max", w.maximized ? "Restore" : "Maximize"))
        .child(caption("close-window", "close", "Close window"))));
  }
}
