import { joinParts, opensBlock } from "./composer.js";

export class Blocks {
  constructor(make, value) {
    this.make = make;
    this.at = 0;
    this.inside = false;
    this.parts = [this.part("text", value)];
  }

  part(kind, value) {
    const part = { kind, prev: value, now: value, cut: 0 };
    part.state = this.make(value, part);
    return part;
  }

  current() {
    return this.parts[this.at];
  }

  shown() {
    return this.parts.filter((part) => !this.hidden(part));
  }

  hidden(part) {
    return part === this.parts[0] && this.parts.length > 1 && this.at !== 0 && part.state.value() === "";
  }

  value() {
    return joinParts(this.parts.map((part) => ({ kind: part.kind, text: part.state.value() })));
  }

  seen(part) {
    const now = part.state.value();
    if (now !== part.now) Object.assign(part, { prev: part.now, now });
  }

  put(part, text) {
    part.state.set_value(text);
    Object.assign(part, { prev: text, now: text });
  }

  set_value(text) {
    const [first, ...rest] = this.parts;
    const moved = this.at !== 0;
    for (const part of rest) part.state.release();
    this.parts = [first];
    this.at = 0;
    this.put(first, text);
    if (moved && this.inside) first.state.focus();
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
    part.cut += 1;
    this.parts.splice(i + 1, 0, this.part("code", cut.code), this.part("text", cut.after));
    this.go(i + 1, offset);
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

  step(step) {
    const part = this.current();
    const text = part.state.value();
    const { start, end } = part.state.selected_range();
    if (step < 0 ? text.slice(0, start).includes("\n") : text.slice(end).includes("\n")) return "pass";
    if (this.target(step) === null) return part.kind === "code" ? "stay" : "pass";
    if (part.kind === "text" && (step < 0 ? start !== 0 : end !== text.length)) return "watch";
    this.leave(part, step);
    return "moved";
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
