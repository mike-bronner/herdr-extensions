import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { window, checking, props, theme, openOverlay, closeOverlay } from "herdr";
import { POLL_MS, SHOW_MS, pillAt, step } from "./copy.js";

export default class CopyIndicator extends View {
  init(_props, cx) {
    this.poll = null;
    this.seen = null;
    this.pill = null;
    this.pointer = null;
    if (checking() || props()?.pill) return;
    this.poll = cx.timer.every(POLL_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  tick(cx) {
    const next = step(this.seen, window(), () => cx.read_from_clipboard());
    this.seen = next.seen;
    if (next.show) this.show(cx);
  }

  show(cx) {
    if (this.pill) {
      this.pill.timer.cancel();
      closeOverlay(this.pill.id);
    }
    const id = openOverlay(pillAt(this.pointer));
    this.pill = {
      id,
      timer: cx.timer.after(SHOW_MS, () => {
        if (this.pill?.id !== id) return;
        this.pill = null;
        closeOverlay(id);
      }),
    };
  }

  close() {
    this.poll?.cancel();
    this.poll = null;
    if (!this.pill) return;
    this.pill.timer.cancel();
    closeOverlay(this.pill.id);
    this.pill = null;
  }

  render() {
    if (props()?.pill) return this.renderPill();
    return div()
      .id("copy-indicator")
      .size_full()
      .on_window_mouse_move((event) => {
        this.pointer = { x: event.position.x, y: event.position.y };
      });
  }

  renderPill() {
    const t = theme();
    return h_flex()
      .id("copy-indicator-pill")
      .size_full()
      .gap(4)
      .items_center()
      .justify_center()
      .rounded(12)
      .bg(t.popover)
      .border_1()
      .border_color(t.border)
      .text_size(12)
      .text_color(t.foreground)
      .child(div().text_color(t.done).child("✓"))
      .child(div().child("Copied"));
  }
}
