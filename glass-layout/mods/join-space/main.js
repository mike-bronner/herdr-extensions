import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { checking, closeOverlay, exec, focused, home, machines, notify, openOverlay, panes, props, run, setShared, shared, spaces, terminals, theme, window } from "herdr";
import { ANSWER, ASKING, BEAT, DEAD, FRESH, KEEP_WAIT, LINGER, LOAD, MOVING, TRIES, WAIT, WINDOW, Watch, holders, keepSpace, shape, shown } from "./watch.js";

const TICK = 1000;
const WIDTH = 460;
const stop = (_e, cx) => cx.stop_propagation();
const ready = (machine) => machines().some((m) => (m.name ?? null) === (machine ?? null) && m.layout === "ready");
const waiting = () => {
  const answer = shared(ANSWER);
  return Boolean(answer) && !answer.done;
};
const freshMove = (now) => {
  const move = shared(MOVING);
  return Boolean(move) && now - move.at <= FRESH;
};

async function topOf(cwd, machine) {
  try {
    const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: machine, timeout: WAIT });
    const top = r.code === 0 ? r.stdout.trim() : "";
    return top || null;
  } catch {
    return null;
  }
}

export default class JoinSpace extends View {
  init(_props, cx) {
    this.ask = props()?.ask ?? null;
    if (this.ask) {
      this.handle = cx.focus_handle();
      this.handle.focus();
      this.at = "move";
      this.answered = false;
      if (checking()) return;
      const beat = () => {
        const asking = shared(ASKING);
        if (!this.answered && (!asking || asking.ask === this.ask)) setShared(ASKING, { ask: this.ask, at: Date.now() });
      };
      cx.timer.every(BEAT, beat);
      beat();
      return;
    }
    this.watch = new Watch();
    this.looking = false;
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.check(cx));
    this.check(cx);
  }

  check(cx) {
    if (checking()) return;
    const now = Date.now();
    const list = spaces();
    this.watch.see(list, machines(), now);
    this.hear(now);
    if (shared(MOVING)) this.tend(now);
    if (this.watch.pending.size) this.consider(cx, list, now);
  }

  hear(now) {
    const asking = shared(ASKING);
    if (asking && now - asking.at > DEAD) setShared(ASKING, null);
    const answer = shared(ANSWER);
    if (!answer || answer.done) return;
    const fresh = now - answer.at <= FRESH;
    if (answer.choice === "move" && fresh && !ready(answer.machine)) return;
    setShared(ANSWER, { ...answer, done: true });
    if (shared(ASKING)?.ask === answer.ask) setShared(ASKING, null);
    if (answer.choice !== "move") return;
    if (fresh) return this.start(answer, now);
    const own = spaces().find((s) => s.id === answer.space);
    if (own) notify({ title: `${own.name} stays its own space`, body: "Move was chosen more than a minute before Join space could act on it, so nothing moved.", level: "info" });
  }

  consider(cx, list, now) {
    const all = panes(), terms = terminals(), focus = focused(), win = window(), busy = shared(ASKING) || waiting() || freshMove(now);
    for (const [id, at] of this.watch.pending) {
      const space = list.find((s) => s.id === id);
      const found = shape(space, all, terms);
      if (!space || found === "many" || now - at > WINDOW) {
        this.watch.pending.delete(id);
        continue;
      }
      if (found === "none" || busy || this.looking || !shown(space, focus, win)) continue;
      this.watch.pending.delete(id);
      this.looking = true;
      cx.spawn(async () => {
        try { await this.look(space, found, at); }
        finally { this.looking = false; }
      });
    }
  }

  async look(space, pane, at) {
    const top = await topOf(pane.cwd, space.machine);
    if (!top) return;
    const list = spaces();
    const tops = new Map();
    let target = null;
    for (const { space: other, cwd } of holders(space, top, list, panes()).sort((a, b) => list.indexOf(a.space) - list.indexOf(b.space))) {
      if (!tops.has(cwd)) tops.set(cwd, await topOf(cwd, space.machine));
      if (tops.get(cwd) === top) { target = other; break; }
    }
    if (!target) return;
    const now = spaces(), still = now.find((s) => s.id === space.id), same = shape(still, panes(), terminals());
    if (!still || !now.some((s) => s.id === target.id) || same === "many" || (same !== "none" && same.terminal !== pane.terminal)) return;
    if (same === "none" || shared(ASKING) || waiting() || freshMove(Date.now()) || !shown(still, focused(), window())) {
      this.watch.pending.set(space.id, at);
      return;
    }
    const ask = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setShared(ASKING, { ask, at: Date.now() });
    openOverlay({ mod: "join-space", kind: "dialog", width: WIDTH, props: { ask, space: space.id, name: still.name, tab: still.tabs[0].id, terminal: pane.terminal, target: target.id, machine: space.machine ?? null, top, branch: same.branch ?? null } });
  }

  start(answer, now) {
    const list = spaces(), own = list.find((s) => s.id === answer.space);
    if (!own) return;
    const found = shape(own, panes(), terminals());
    const reason = !list.some((s) => s.id === answer.target) ? "The other space closed, so nothing was moved."
      : found === "many" ? "It holds more than one terminal now, so nothing was moved."
      : found === "none" || found.terminal !== answer.terminal ? "Its terminal changed, so nothing was moved." : "";
    if (reason) {
      notify({ title: `${own.name} stays its own space`, body: reason, level: "info" });
      return;
    }
    const old = shared(MOVING);
    if (old) this.end(old);
    const { terminal, tab, space, target, machine, top, name, at } = answer;
    setShared(MOVING, { terminal, tab, space, target, machine, top, name, at: Math.min(at, now), tries: 0, triedAt: null, made: false, opened: false });
    run("space.select", { id: target });
    run("terminal.park", { terminal });
  }

  end(move) {
    setShared(MOVING, null);
    const from = move.name ? `from ${move.name} ` : "";
    if (!ready(move.machine)) {
      notify({ title: "A terminal may have no pane", body: `The terminal ${from}was being moved when its machine could not be reached. Once the machine is back, check whether the terminal has a pane.`, level: "warning" });
      return;
    }
    if (!terminals().some((t) => t.address === move.terminal && t.state === "live") || panes().some((p) => p.terminal === move.terminal)) return;
    const room = spaces().some((s) => (s.machine ?? null) === (move.machine ?? null));
    notify({ title: "A terminal runs without a pane", body: room ? `The terminal ${from}has no pane. Click to see it and keep it in a tab.` : `The terminal ${from}has no pane. Click to see it. To keep it in a tab, open a space on its machine first.`, level: "warning", action: { name: "terminal.peek", args: { terminal: move.terminal } } });
  }

  tend(now) {
    const move = shared(MOVING);
    const age = now - move.at;
    const key = `${move.terminal} ${move.at}`;
    if (this.seen?.key !== key) this.seen = { key, at: now };
    if (!ready(move.machine)) {
      if (age > LINGER && now - this.seen.at > LOAD) this.end(move);
      return;
    }
    const pane = panes().find((p) => p.terminal === move.terminal);
    const alive = terminals().some((t) => t.address === move.terminal && t.state === "live");
    if (!alive || (pane && pane.tab !== move.tab)) {
      if (alive && age <= FRESH) {
        run("tab.select", { id: pane.tab });
        run("pane.focus", { pane: pane.pane });
      }
      return this.end(move);
    }
    if (pane) {
      if (age > LINGER) this.end(move);
      return;
    }
    if (age > FRESH || move.tries >= TRIES) {
      if (move.triedAt === null || now - move.triedAt >= KEEP_WAIT) this.end(move);
      return;
    }
    const to = keepSpace(move, spaces());
    if (move.triedAt !== null && now - move.triedAt < KEEP_WAIT && !(move.opened && to)) return;
    if (!to) {
      if (!move.made) run("space.new", { machine: move.machine ?? "", folder: move.top, focus: true });
    } else {
      if (!to.active) run("space.select", { id: to.id });
      run("terminal.keep", { terminal: move.terminal, place: "tab" });
    }
    setShared(MOVING, { ...move, tries: move.tries + 1, triedAt: now, made: move.made || !to, opened: !to });
  }

  reply(choice) {
    if (this.answered) return;
    this.answered = true;
    const { space, name, tab, terminal, target, machine, top } = props() ?? {};
    setShared(ANSWER, { ask: this.ask, choice, at: Date.now(), space, name, tab, terminal, target, machine, top });
    closeOverlay(props()?.overlay);
  }

  close() {
    if (this.ask) this.reply("keep");
  }

  key(e, cx) {
    const k = e.keystroke;
    if (k === "escape") this.reply("keep");
    else if (k === "enter" || k === "space") this.reply(this.at);
    else if (["tab", "shift-tab", "left", "right"].includes(k)) this.at = this.at === "move" ? "keep" : "move";
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  path(p, machine) {
    const h = machine ? null : home();
    return h && (p === h || p.startsWith(`${h}/`)) ? `~${p.slice(h.length)}` : p;
  }

  render(cx) {
    if (!this.ask) {
      this.check(cx);
      return div().id("join-space");
    }
    const t = theme(), p = props() ?? {}, list = spaces();
    const target = list.find((s) => s.id === p.target);
    if (!target || !list.some((s) => s.id === p.space)) {
      this.reply("keep");
      return div().id("join-space-ask");
    }
    const where = this.path(p.top ?? "", p.machine);
    const title = `Move this terminal to ${target.name}?`;
    const line = p.branch ? `${target.name} already holds the branch ${p.branch}, in ${where}.` : `${target.name} already holds the checkout ${where}.`;
    const button = (id, label, solid) =>
      h_flex().id(`join-space-${id}`).h(32).px(14).items_center().rounded(8).border_1()
        .border_color(this.at === id ? t.accent : solid ? t.solid : t.input)
        .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.foreground)
        .cursor_pointer().hover((s) => s.opacity(0.88)).role("button").accessibility_label(label)
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.reply(id); })
        .child(label);
    return v_flex()
      .id("join-space-ask")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .role("alert_dialog")
      .accessibility_label(`${title} ${line}`)
      .w_full()
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(title)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().id("join-space-line").text_color(t.muted).child(line))
      .child(div().text_color(t.muted).child(`Move puts it in a new tab of ${target.name}, still running, and this space closes. Keep leaves both spaces as they are.`))
      .child(h_flex().gap(8).text_size(12).child(div().flex_1()).child(button("keep", "Keep both spaces", false)).child(button("move", `Move to ${target.name}`, true)))
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child("tab moves · ↵ or space chooses · esc keep"));
  }
}
