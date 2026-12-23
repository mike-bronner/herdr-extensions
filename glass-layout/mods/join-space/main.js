import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { checking, closeOverlay, exec, focused, home, machines, notify, openOverlay, panes, props, run, setShared, shared, spaces, terminals, theme, window } from "herdr";
import { ANSWER, ASKING, ASK_LIMIT, KEEP_WAIT, LATE, LATE_ANSWER, MOVING, PARK_WAIT, WAIT, WINDOW, Watch, holders, keepSpace, shape, shown } from "./watch.js";

const TICK = 1000;
const WIDTH = 460;
const stop = (_e, cx) => cx.stop_propagation();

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
      return;
    }
    this.watch = new Watch();
    this.looking = false;
    this.seen = undefined;
    this.dropped = null;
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
    else if (this.watch.pending.size) this.consider(cx, list, now);
  }

  hear(now) {
    const asking = shared(ASKING);
    if (asking && now - asking.at > ASK_LIMIT) {
      this.dropped = asking.ask;
      setShared(ASKING, null);
    }
    const answer = shared(ANSWER);
    if (!answer || answer.done || answer.ask === this.seen) return;
    this.seen = answer.ask;
    const current = shared(ASKING);
    if (current?.ask === answer.ask) {
      setShared(ANSWER, { ...answer, done: true });
      setShared(ASKING, null);
      if (answer.choice === "move") this.start(current, now);
    } else if (answer.choice === "move" && (answer.ask === this.dropped || now - (answer.at ?? 0) < LATE_ANSWER)) {
      setShared(ANSWER, { ...answer, done: true });
      notify({ title: `${answer.name ?? "The new space"} stays its own space`, body: "Its question was answered after Join space stopped waiting for the answer, so nothing moved.", level: "info" });
    }
  }

  consider(cx, list, now) {
    const all = panes(), terms = terminals(), focus = focused(), win = window(), asking = shared(ASKING);
    for (const [id, at] of this.watch.pending) {
      const space = list.find((s) => s.id === id);
      const found = shape(space, all, terms);
      if (!space || found === "many" || now - at > WINDOW) {
        this.watch.pending.delete(id);
        continue;
      }
      if (found === "none" || asking || this.looking || !shown(space, focus, win)) continue;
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
    if (same === "none" || shared(ASKING) || shared(MOVING) || !shown(still, focused(), window())) {
      this.watch.pending.set(space.id, at);
      return;
    }
    const ask = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const request = { ask, at: Date.now(), space: space.id, name: still.name, tab: still.tabs[0].id, terminal: pane.terminal, target: target.id, targetName: target.name, machine: space.machine ?? null, top };
    setShared(ASKING, request);
    openOverlay({ mod: "join-space", kind: "dialog", width: WIDTH, props: { ask, space: space.id, name: still.name, target: target.id, top, branch: same.branch ?? null, machine: space.machine ?? null } });
  }

  start(request, now) {
    const list = spaces(), own = list.find((s) => s.id === request.space);
    if (!own) return;
    const found = shape(own, panes(), terminals());
    const reason = !list.some((s) => s.id === request.target) ? "The other space closed, so nothing was moved."
      : found === "many" ? "It holds more than one terminal now, so nothing was moved."
      : found === "none" || found.terminal !== request.terminal ? "Its terminal changed, so nothing was moved." : "";
    if (reason) {
      notify({ title: `${own.name} stays its own space`, body: reason, level: "info" });
      return;
    }
    setShared(MOVING, { ...request, at: now, keptAt: null, madeAt: null, tries: 0, late: false, noticed: false });
    run("space.select", { id: request.target });
    run("terminal.park", { terminal: request.terminal });
  }

  tend(now) {
    const move = shared(MOVING);
    const save = (next) => setShared(MOVING, next);
    if (!machines().some((m) => (m.name ?? null) === (move.machine ?? null) && m.layout === "ready")) return;
    if (!terminals().some((t) => t.address === move.terminal && t.state === "live")) return save(null);
    const pane = panes().find((p) => p.terminal === move.terminal);
    if (pane && pane.tab !== move.tab) {
      save(null);
      run("tab.select", { id: pane.tab });
      run("pane.focus", { pane: pane.pane });
      return;
    }
    const list = spaces();
    if (pane) {
      if (now - move.at > LATE) return save(null);
      if (!move.late && now - move.at > PARK_WAIT) {
        if (list.some((s) => s.id === move.space)) run("space.select", { id: move.space });
        notify({ title: `${move.name} keeps its terminal for now`, body: `Herdr has not taken the terminal out of it yet. If Herdr does so within five minutes, the terminal goes to a new tab of ${move.targetName}.`, level: "warning" });
        save({ ...move, late: true });
      }
      return;
    }
    if (move.keptAt !== null && now - move.keptAt < KEEP_WAIT) return;
    const to = keepSpace(move, list);
    if (!to) {
      if (move.madeAt === null || now - move.madeAt >= KEEP_WAIT) {
        run("space.new", { machine: move.machine ?? "", folder: move.top, focus: true });
        save({ ...move, madeAt: now });
      }
      return;
    }
    if (!to.active) run("space.select", { id: to.id });
    run("terminal.keep", { terminal: move.terminal, place: "tab" });
    const tries = move.tries + 1;
    if (tries >= 2 && !move.noticed) notify({ title: "A terminal runs without a pane", body: `Herdr has not given ${move.terminal} a pane yet. Join space asks again every 10 seconds while Glass shows. Click to ask now.`, level: "error", action: { name: "terminal.keep", args: { terminal: move.terminal, place: "tab" } } });
    save({ ...move, keptAt: now, tries, noticed: move.noticed || tries >= 2 });
  }

  reply(choice) {
    if (this.answered) return;
    this.answered = true;
    setShared(ANSWER, { ask: this.ask, choice, at: Date.now(), name: props()?.name ?? null });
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
