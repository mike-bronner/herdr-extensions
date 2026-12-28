export class FocusPool {
  constructor(cx, count, fallback) {
    this.free = Array.from({ length: count }, () => cx.focus_handle());
    this.held = new Map();
    this.parked = [];
    this.order = [];
    this.target = null;
    this.at = 0;
    this.waiting = false;
    this.fallback = fallback;
  }

  get(id) {
    return this.held.get(id) ?? null;
  }

  owns() {
    return this.focused() !== undefined || this.parked.some((h) => h.is_focused());
  }

  focused() {
    for (const [id, h] of this.held) if (h.is_focused()) return id;
    return undefined;
  }

  sync(ids, cx) {
    const keep = new Set(ids);
    for (const [id, h] of this.held) {
      if (keep.has(id)) continue;
      this.held.delete(id);
      if (h.is_focused()) {
        this.at = Math.max(0, this.order.indexOf(id));
        this.target = null;
        this.parked.push(h);
      } else this.free.push(h);
    }
    if (this.parked.length && !keep.has(this.target)) {
      if (this.target !== null) this.at = Math.max(0, this.order.indexOf(this.target));
      this.target = ids[Math.min(this.at, ids.length - 1)] ?? null;
    }
    this.order = ids;
    for (const id of ids) if (!this.held.has(id) && this.free.length) this.held.set(id, this.free.shift());
    if (!this.waiting && cx && (this.parked.length || ids.some((id) => !this.held.has(id)))) {
      this.waiting = true;
      cx.timer.after(0, (cx) => this.settle(cx));
    }
  }

  settle(cx) {
    this.waiting = false;
    for (const id of this.order) if (!this.held.has(id)) this.held.set(id, this.free.shift() ?? cx.focus_handle());
    if (this.parked.some((h) => h.is_focused())) (this.held.get(this.target) ?? this.fallback).focus();
    this.free.push(...this.parked);
    this.parked = [];
    this.target = null;
    cx.notify();
  }
}
