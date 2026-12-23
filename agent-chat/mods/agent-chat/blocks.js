import { afterEnter, joinParts, offsetIn, opensBlock, splitFences, withoutNewline } from "./composer.js";

const lineStart = (text, at) => (at > 0 ? text.lastIndexOf("\n", at - 1) + 1 : 0);

export class Blocks {
  constructor(make, value) {
    this.make = make;
    this.inside = false;
    this.parts = this.pieces(value).map((piece) => this.part(piece.kind, piece.text, piece));
    this.at = this.parts.length - 1;
    if (this.at) this.toEnd();
  }

  part(kind, value, { fence, keep } = {}) {
    const part = { kind, prev: value, now: value, cut: 0, fence, keep };
    part.state = this.make(value, part);
    return part;
  }

  pieces(text) {
    return typeof text === "string" && !text.startsWith("!") ? splitFences(text) : [{ kind: "text", text }];
  }

  current() {
    return this.parts[this.at];
  }

  shown() {
    return this.parts.filter((part) => !this.hidden(part));
  }

  hidden(part) {
    return part === this.parts[0] && this.parts.length > 1 && this.at !== 0 && !part.keep && part.state.value() === "";
  }

  written() {
    return this.parts.map((part) => ({ kind: part.kind, text: part.state.value(), fence: part.fence, keep: part.keep }));
  }

  value() {
    return joinParts(this.written());
  }

  shell() {
    return this.parts.length > 1 && this.value().startsWith("!");
  }

  plain() {
    if (!this.shell()) return false;
    this.unpress();
    const text = this.value();
    const { start, end } = this.current().state.selected_range();
    const [from, to] = [start, end].map((offset) => offsetIn(this.written(), this.at, offset));
    const [first, ...rest] = this.parts;
    const moved = this.at !== 0;
    for (const part of rest) part.state.release();
    this.parts = [first];
    this.at = 0;
    this.put(first, text);
    Object.assign(first, { cut: first.cut + 1, keep: false });
    first.state.set_selected_range({ start: from, end: to });
    if (moved && this.inside) first.state.focus();
    return true;
  }

  press(part, shift) {
    const now = part.state.value();
    const range = part.state.selected_range();
    const undo = part.kind === "text" ? withoutNewline(part.prev, now, range) : null;
    const first = part.enter?.now === part.prev ? part.enter : undo;
    part.enter = undo && afterEnter(part.prev, now, range, shift).act === "send" ? { ...first, now } : null;
    return part.enter;
  }

  unpress() {
    for (const part of this.parts) {
      const { enter } = part;
      part.enter = null;
      if (!enter || part.state.value() !== enter.now) continue;
      this.put(part, enter.text);
      part.state.set_selected_range({ start: enter.at, end: enter.at });
      part.cut += 1;
    }
  }

  seen(part) {
    const now = part.state.value();
    if (now !== part.now) Object.assign(part, { prev: part.now, now });
  }

  put(part, text) {
    part.state.set_value(text);
    Object.assign(part, { prev: text, now: text });
  }

  toEnd() {
    const { state } = this.current();
    const end = state.value().length;
    state.set_selected_range({ start: end, end });
  }

  set_value(text) {
    const [first, ...rest] = this.parts;
    const was = this.current();
    for (const part of rest) part.state.release();
    const [head, ...more] = this.pieces(text);
    this.parts = [first];
    this.put(first, head.text);
    first.keep = head.keep;
    this.parts.push(...more.map((piece) => this.part(piece.kind, piece.text, piece)));
    this.at = this.parts.length - 1;
    if (this.at) this.toEnd();
    if (was !== this.current() && this.inside) this.focus();
  }

  opening(part) {
    if (part.kind !== "text" || !this.parts.includes(part) || this.value().startsWith("!")) return null;
    const text = part.state.value();
    const range = part.state.selected_range();
    return opensBlock(text, range) ? { at: range.start, head: text.slice(0, range.start) } : null;
  }

  open(part, mark) {
    if (part.kind !== "text" || !this.parts.includes(part) || this.value().startsWith("!")) return false;
    const text = part.state.value();
    const cut = text.slice(0, mark.at) === mark.head ? opensBlock(text, { start: mark.at, end: mark.at }) : null;
    if (!cut) return false;
    const offset = Math.max(0, Math.min(cut.code.length, part.state.selected_range().end - mark.at));
    const i = this.parts.indexOf(part);
    this.put(part, cut.before);
    Object.assign(part, { cut: part.cut + 1, keep: false });
    this.parts.splice(i + 1, 0, this.part("code", cut.code), this.part("text", cut.after));
    this.go(i + 1, offset);
    return true;
  }

  folded(part) {
    if (part.kind !== "text" || !this.parts.includes(part) || this.value().startsWith("!")) return null;
    const pieces = splitFences(part.state.value());
    return pieces.length > 1 ? pieces : null;
  }

  unfold(part) {
    if (!this.folded(part)) return false;
    this.unpress();
    const pieces = this.folded(part);
    if (!pieces) return true;
    const [head, ...more] = pieces;
    const end = part.state.selected_range().end;
    const i = this.parts.indexOf(part);
    const was = this.at;
    this.put(part, head.text);
    Object.assign(part, { cut: part.cut + 1, keep: head.keep });
    this.parts.splice(i + 1, 0, ...more.map((piece) => this.part(piece.kind, piece.text, piece)));
    if (was > i) this.at = was + more.length;
    if (was !== i) return true;
    const k = pieces.findLastIndex((piece) => piece.from <= end);
    const piece = pieces[k];
    const past = piece.kind === "code" && end > piece.from + piece.text.length;
    this.go(i + k + (past ? 1 : 0), past ? 0 : Math.min(end - piece.from, piece.text.length));
    return true;
  }

  drop() {
    const i = this.at;
    const part = this.parts[i];
    if (part.kind !== "code" || part.state.value() !== "") return false;
    this.unpress();
    const [before, after] = [this.parts[i - 1], this.parts[i + 1]];
    const kept = [before, after].filter((side) => side.keep || side.state.value() !== "");
    const offset = kept[0] === before ? before.state.value().length : 0;
    const text = kept.map((side) => side.state.value()).join("\n");
    part.state.release();
    after.state.release();
    this.parts.splice(i, 2);
    this.put(before, text);
    Object.assign(before, { cut: before.cut + 1, keep: before.keep || after.keep });
    this.go(i - 1, offset);
    this.plain();
    return true;
  }

  go(i, offset) {
    this.at = i;
    const { state } = this.parts[i];
    state.focus();
    state.set_selected_range({ start: offset, end: offset });
  }

  target(step) {
    const next = this.at + step;
    return next >= 0 && next < this.parts.length && !this.hidden(this.parts[next]) ? next : null;
  }

  leave(part, step) {
    const next = part === this.current() ? this.target(step) : null;
    if (next === null) return false;
    this.go(next, step < 0 ? this.parts[next].state.value().length : 0);
    return true;
  }

  edge(step) {
    const part = this.current();
    const text = part.state.value();
    const { start, end } = part.state.selected_range();
    if (step < 0 ? text.slice(0, start).includes("\n") : text.slice(end).includes("\n")) return "pass";
    if (this.target(step) === null) return part.kind === "code" ? "stay" : "pass";
    if (part.kind === "text" && (step < 0 ? start !== 0 : end !== text.length)) return "watch";
    return "move";
  }

  step(step) {
    const plan = this.edge(step);
    if (plan !== "move") return plan;
    this.leave(this.current(), step);
    return "moved";
  }

  row(step) {
    const { state } = this.current();
    const text = state.value();
    const { start, end } = state.selected_range();
    const at = step < 0 ? start : end;
    const head = lineStart(text, at);
    const next = text.indexOf("\n", at);
    const from = step < 0 ? (head ? lineStart(text, head - 1) : null) : next === -1 ? null : next + 1;
    const stop = from === null ? -1 : text.indexOf("\n", from);
    const to = from === null ? (step < 0 ? 0 : text.length) : from + Math.min(at - head, (stop === -1 ? text.length : stop) - from);
    state.set_selected_range({ start: to, end: to });
  }

  erase() {
    const { state } = this.current();
    const text = state.value();
    const { start, end } = state.selected_range();
    if (start === end && start === 0) return false;
    const before = start === end ? [...new Intl.Segmenter().segment(text.slice(0, start))].at(-1).segment.length : 0;
    state.set_selected_range({ start: start - before, end });
    state.replace("");
    return true;
  }

  collapsed() {
    const { start, end } = this.current().state.selected_range();
    return start === end;
  }

  keys() {
    const taken = (plan) => plan === "stay" || plan === "move";
    return { up: taken(this.edge(-1)), down: taken(this.edge(1)) };
  }

  mark() {
    const part = this.current();
    this.marked = { part, ...part.state.selected_range() };
  }

  still() {
    const part = this.current();
    const { start, end } = part.state.selected_range();
    return this.marked?.part === part && this.marked.start === start && this.marked.end === end;
  }

  focus() {
    this.current().state.focus();
  }

  blur() {
    this.current().state.blur();
  }

  set_selected_range(range) {
    this.current().state.set_selected_range(range);
  }

  onFocus(part, inside) {
    if (inside && this.parts.includes(part)) Object.assign(this, { at: this.parts.indexOf(part), inside: true });
    else if (!inside && part === this.current()) this.inside = false;
  }
}
