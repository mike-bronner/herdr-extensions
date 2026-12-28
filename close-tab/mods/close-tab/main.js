import { View, div, uniform_list } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, panes, terminals, focused, checking, notify, home, shared } from "herdr";
import { HOSTED, checkout, describe, git, groups, hosts, idle, marks, own, place, risks, running, status, unseen, users } from "./worktree.js";

const WAIT = 10_000;
const LONG = 600_000;
const ROW = 18;
const ROWS = 6;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function losses(found) {
  if (!found) return [];
  return [
    ...found.files,
    ...found.unpushed.map((u) => `${plural(u.commits.length, "commit", "commits")} in submodule ${u.name} that no remote has`),
    ...(found.loose.length ? [`${plural(found.loose.length, "commit", "commits")} on no branch`] : []),
  ];
}

export default class CloseTab extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.at = "close";
    this.target = null;
    this.found = null;
    this.drawn = new Set();
    this.busy = false;
    this.stage = null;
    this.error = "";
    this.name = "";
    this.idle = new Set();
    if (checking()) return;
    this.tab = props()?.tab ?? focused()?.tab ?? null;
    const space = this.space();
    if (!space) {
      this.leave();
      if (!this.tab) run("tab.close", {});
      return;
    }
    if (space.tabs.length > 1) {
      this.leave();
      run("tab.close", { id: this.tab });
      return;
    }
    this.spaceId = space.id;
    this.machine = space.machine ?? null;
    this.name = space.name;
    const folder = place(space, panes());
    if (!folder) return;
    cx.spawn(async (cx) => {
      try {
        const found = await checkout(folder, this.machine);
        if (!found?.linked) return;
        this.idle = await idle(found.top, this.machine, panes(), terminals());
        this.target = found;
        cx.notify();
        const risk = await risks(found.top, this.machine);
        if (!this.busy) this.found = risk;
        cx.notify();
      } catch {}
    });
  }

  space() {
    return spaces().find((s) => s.tabs.some((tab) => tab.id === this.tab));
  }

  open() {
    return spaces().some((s) => s.id === this.spaceId);
  }

  leave() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  blocked() {
    const t = this.target;
    if (!t) return "";
    if (t.lock !== null) return t.lock ? `The worktree is locked: ${t.lock}` : "The worktree is locked.";
    if (t.nested?.length) return `Another worktree lies inside it: ${t.nested.map((p) => this.path(p)).join(", ")}.`;
    const using = this.using(t.top, this.idle);
    return using.length ? `The worktree is in use by ${using.join(", ")}.` : "";
  }

  using(top, quiet) {
    const space = spaces().find((s) => s.id === this.spaceId);
    if (space) return users(top, space, { spaces: spaces(), panes: panes(), terminals: terminals(), hosted: shared(HOSTED), idle: quiet });
    return running(top, this.machine, terminals(), quiet).map((t) => describe(t, spaces()));
  }

  busyChats() {
    const space = spaces().find((s) => s.id === this.spaceId);
    return space ? hosts(space, panes(), terminals(), shared(HOSTED)).filter((h) => h.status === "working" || h.status === "blocked") : [];
  }

  choices() {
    return [
      ...(this.target && !this.busy && !this.blocked() ? ["delete"] : []),
      "cancel",
      ...(this.open() && !this.busy ? ["close"] : []),
    ];
  }

  cancel() {
    this.leave();
  }

  closeOnly() {
    if (this.busy) return;
    this.leave();
    if (this.open()) run("tab.close", { id: this.tab, confirmed: true });
  }

  press(id, cx) {
    if (!this.choices().includes(id)) return;
    if (id === "cancel") return this.cancel();
    if (id === "close") return this.closeOnly();
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try { this.error = await this.remove(cx); }
      catch (error) { this.error = `The worktree stays: ${error?.message ?? error}`; }
      this.busy = false;
      this.stage = null;
      if (this.error) {
        this.at = this.choices().includes("delete") ? "delete" : "cancel";
        cx.notify();
      } else this.leave();
    });
  }

  async remove(cx) {
    const on = this.machine;
    const where = this.target.top;
    const c = await checkout(where, on, LONG);
    if (!c || c.top !== where) return `${this.path(where)} is no longer a git worktree, so nothing was deleted.`;
    this.target = c;
    if (!c.linked) return `${this.path(where)} is the repository's main checkout, so it stays.`;
    if (c.lock !== null) return c.lock ? `The worktree is locked, so it stays: ${c.lock}` : "The worktree is locked, so it stays.";
    if (c.nested.length) return `The worktree stays, because another worktree lies inside it: ${c.nested.map((p) => this.path(p)).join(", ")}.`;
    const quiet = await idle(where, on, panes(), terminals());
    const using = this.using(where, quiet);
    if (using.length) return `The worktree stays, because ${using.join(", ")} uses it.`;
    let found = await risks(where, on);
    if (unseen(found, this.drawn)) {
      this.found = found;
      return "The work above would be lost, so nothing was deleted yet. Choose Close and delete again to lose it.";
    }
    const still = await idle(where, on, panes(), terminals());
    const started = terminals().filter((t) => t.state === "live" && quiet.has(t.address) && !still.has(t.address));
    if (started.length) return `The worktree stays, because ${started.map((t) => describe(t, spaces())).join(", ")} started a program.`;
    const late = this.using(where, still);
    if (late.length) return `The worktree stays, because ${late.join(", ")} uses it.`;
    const space = spaces().find((s) => s.id === this.spaceId);
    const chats = space ? hosts(space, panes(), terminals(), shared(HOSTED)).map((h) => h.address) : [];
    const ends = [...chats, ...[...still].filter((a) => quiet.has(a))];
    const mine = new Set([...(space ? own(space, panes(), terminals(), shared(HOSTED)) : []), ...ends]);
    this.stage = "closing";
    if (space) run("space.close", { id: space.id, confirmed: true });
    for (const terminal of ends) run("terminal.kill", { terminal });
    const deadline = Date.now() + WAIT;
    while (terminals().some((t) => t.state === "live" && mine.has(t.address))) {
      if (Date.now() >= deadline) return "The space's programs have not stopped, so the worktree stays. Choose Close and delete again to retry.";
      await cx.sleep(50);
    }
    const left = running(where, on, terminals());
    if (left.length) return `The worktree stays, because ${left.map((t) => describe(t, spaces())).join(", ")} still runs in it.`;
    found = await risks(where, on);
    if (unseen(found, this.drawn)) {
      this.found = found;
      return "New work appeared in the worktree, so it stays. Choose Close and delete again to lose that work too.";
    }
    const last = await status(where, on);
    if (unseen({ ...found, ...last }, this.drawn)) {
      this.found = { ...found, ...last };
      return "New work appeared in the worktree, so it stays. Choose Close and delete again to lose that work too.";
    }
    this.stage = "removing";
    const force = last.files.length > 0 || found.submodules > 0;
    const r = await git(c.main, ["worktree", "remove", ...(force ? ["--force"] : []), where], on, LONG);
    if (!r.ok) return `The worktree stays: ${r.err || "git worktree remove failed."}`;
    return "";
  }

  async close() {
    if (!this.busy || !this.target) return;
    const where = this.path(this.target.top);
    if (this.stage === "removing") notify({ title: "The worktree delete may not have finished", body: `Its dialog closed while git removed ${where}. Check that folder.`, level: "warning" });
    else notify({ title: "The worktree stays", body: `${where} was not deleted, because its dialog closed first.`, level: "warning" });
  }

  path(p) {
    const h = this.machine ? null : home();
    return h && (p === h || p.startsWith(`${h}/`)) ? `~${p.slice(h.length)}` : p;
  }

  key(e, cx) {
    const k = e.keystroke;
    const list = this.choices();
    const step = (by) => { this.at = list[(Math.max(0, list.indexOf(this.at)) + by + list.length) % list.length]; };
    if (k === "escape") this.cancel();
    else if (k === "enter") { if (this.open()) this.closeOnly(); else if (!this.busy) this.cancel(); }
    else if (k === "space") this.press(list.includes(this.at) ? this.at : "cancel", cx);
    else if (k === "tab" || k === "right") step(1);
    else if (k === "shift-tab" || k === "left") step(-1);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const list = this.choices();
    if (!list.includes(this.at)) this.at = list.includes("close") ? "close" : "cancel";
    const reason = this.target && !this.busy ? this.blocked() : "";
    const chats = this.target && !this.busy && !reason ? this.busyChats() : [];
    if (this.target && this.found && this.shown !== this.found) {
      this.shown = this.found;
      this.lose = losses(this.found);
      this.ignored = groups(this.found.ignored).map((g) => (g.count > 1 ? `${g.key} (${g.count} ignored entries)` : g.key));
      this.drawn = new Set([...this.drawn, ...marks(this.found)]);
    }
    const lose = this.target ? this.lose ?? [] : [];
    const ignored = this.target ? this.ignored ?? [] : [];
    const scroll = (id, color, head, rows) => v_flex().gap(4).text_color(color).child(head)
      .child(div().relative().w_full().h(Math.min(rows.length, ROWS) * ROW)
        .child(uniform_list(id, rows.length, (i) => `${id}-${i}`, (range) => rows.slice(range.start, range.end).map((line) => div().h(ROW).truncate().child(`• ${line}`))).size_full())
        .child(Scrollbar.vertical(id).absolute().inset_0()));
    const button = (id, label, solid) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
        .border_color(this.at === id ? t.accent : solid ? t.solid : t.input)
        .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.foreground)
        .when(list.includes(id), (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => this.press(id, cx)))
        .when(!list.includes(id), (el) => el.opacity(0.5))
        .child(label);
    return v_flex()
      .id("close-tab")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(`Close ${this.name}?`)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().text_color(t.muted).child(this.open() ? "This is the space's last tab, so the space closes too." : "The space is closed."))
      .when(Boolean(this.target), (el) => el.child(div().text_color(t.muted).child(`Close and delete also deletes the worktree ${this.path(this.target.top)}. ${this.target.branch ? `The branch ${this.target.branch} and its commits stay.` : "No branch is checked out there."}`)))
      .when(lose.length > 0, (el) => el.child(scroll("losses", t.blocked, "Deleting the worktree loses:", lose)))
      .when(ignored.length > 0, (el) => el.child(scroll("ignored", t.muted, "Ignored files that go with it:", ignored)))
      .when(chats.length > 0, (el) => el.child(div().text_color(t.blocked).child(`${chats.length === 1 ? "The chat in this space is" : `${chats.length} chats in this space are`} still working or waiting for you. Close and delete ends ${chats.length === 1 ? "it" : "them"}.`)))
      .when(Boolean(reason), (el) => el.child(div().text_color(t.blocked).child(reason)))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .when(this.busy, (el) => el.child(h_flex().gap(6).text_color(t.muted).child(div().frames(SPINNER, 90)).child("Deleting the worktree…")))
      .child(
        h_flex()
          .gap(8)
          .text_size(12)
          .when(Boolean(this.target), (el) => el.child(button("delete", "Close and delete worktree", false)))
          .child(div().flex_1())
          .child(button("cancel", "Cancel", false))
          .when(this.open(), (el) => el.child(button("close", "Close", true))),
      )
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child(this.open() ? "↵ close · tab moves · space chooses · esc cancel" : "tab moves · space chooses · esc cancel"));
  }
}
