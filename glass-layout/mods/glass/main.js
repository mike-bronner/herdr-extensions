import { View, div } from "gpui-kit";
import { props } from "herdr";
import { paneHeader } from "./header.js";
import { published, shown } from "./controls.js";

export default class Glass extends View {
  init(_props, cx) {
    this.hovered = false;
    this.expires = Infinity;
    cx.timer.every(2000, cx => {
      if (Date.now() >= this.expires && shown(props()?.pane)) cx.notify();
    });
  }

  render() {
    const pane = props()?.pane;
    if (!pane) return div();
    const controls = published(pane);
    this.expires = Math.min(...controls.map(entry => entry.expires));
    return paneHeader(pane, this.hovered, (hovered, cx) => {
      this.hovered = hovered;
      cx.notify();
    }, controls);
  }
}
