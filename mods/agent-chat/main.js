import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, home, nextCommand, notify, props, run, terminals, theme, watchFolder, window } from "herdr";
import { mkdir, readFile, readdir } from "fs/promises";
import { createFeed } from "./feed.js";
import { WINDOW, atEnd, bridgeTouched, claudeIn, clip, folded, indexOf, inert, keyAction, pickSession, plainName, rows, statusText, step, terminalOf, touches, windowStart } from "./panel.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SYNC_MS = 5000;

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

function files(cx) {
  return {
    read: (path) => readFile(path, "utf8"),
    tail: async (path, bytes) => {
      const result = await exec("tail", ["-c", `+${bytes + 1}`, path]);
      return result.code === 0 ? result.stdout : null;
    },
    list: (dir) => readdir(dir),
    pause: () => cx.sleep(0),
  };
}

function launch(overlay) {
  const target = focused();
  closeOverlay(overlay);
  if (target?.pane && plainName(target.terminal)) run("pane.split", { direction: "right", pane: target.pane, mod: "agent-chat", props: { terminal: target.terminal } });
  else notify({ title: "Agent chat", body: "Focus a terminal on this computer first, then open Agent chat.", level: "info" });
}

export default class AgentChat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.launcher = Boolean(p.overlay);
    if (this.launcher) {
      if (!checking()) cx.spawn(async () => launch(p.overlay));
      return;
    }
    this.terminal = terminalOf(p);
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.state = { selected: null, follow: true, shown: WINDOW, open: new Map(), leave: false };
    this.feed = null;
    this.list = [];
    this.seen = -1;
    this.reveal = null;
    this.watches = new Set();
    this.slots = {};
    this.home = home();
    this.bridge = `${appHome()}/agent-chat`;
    if (checking() || !this.terminal) return;
    cx.spawn(async (cx) => {
      for (;;) {
        if (await nextCommand() === "focus") this.h.focus();
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      try { await mkdir(this.bridge, { recursive: true }); } catch {}
      await this.locate(cx);
      this.watchBridge(cx);
    });
    cx.timer.every(SYNC_MS, (cx) => {
      if (window()?.visible === false) return;
      cx.spawn(async (cx) => {
        this.watchBridge(cx);
        await this.locate(cx);
        const feed = this.feed;
        if (!feed || this.watching === feed) return;
        this.watchFeed(cx, feed);
        await this.sync(cx, null);
      });
    });
  }

  watchBridge(cx) {
    if (this.bridgeWatched) return;
    this.bridgeWatched = true;
    cx.spawn(async (cx) => {
      await this.watch("bridge", this.bridge, (changed) => bridgeTouched(changed, this.bridge, this.terminal), () => this.locate(cx));
      this.bridgeWatched = false;
    });
  }

  watchFeed(cx, feed) {
    if (this.watching === feed) return;
    this.watching = feed;
    cx.spawn(async (cx) => {
      await this.watch("feed", feed.files.project, (changed) => touches(changed, feed.files), (changed) => this.sync(cx, changed), () => this.feed === feed);
      if (this.watching === feed) this.watching = null;
    });
  }

  arm(slot, dir) {
    const pending = watchFolder(dir);
    pending.catch(() => {});
    this.watches.add(pending);
    this.slots[slot] = pending;
    return pending;
  }

  disarm(slot, pending) {
    this.watches.delete(pending);
    if (this.slots[slot] === pending) delete this.slots[slot];
  }

  async watch(slot, dir, wanted, then, alive = () => true) {
    let pending = this.arm(slot, dir);
    for (;;) {
      let changed;
      try {
        changed = await pending;
      } catch {
        this.disarm(slot, pending);
        return;
      }
      this.disarm(slot, pending);
      if (!alive() || (Array.isArray(changed) && changed.length === 0)) return;
      pending = this.arm(slot, dir);
      if (wanted(changed)) await then(changed);
      if (!alive()) {
        pending.cancel();
        this.disarm(slot, pending);
        return;
      }
    }
  }

  async locate(cx) {
    if (this.locating) return;
    this.locating = true;
    try {
      await this.switchTo(cx);
    } finally {
      this.locating = false;
    }
  }

  async switchTo(cx) {
    const records = await Promise.all(["sessions", "messages"].map((dir) => readJson(`${this.bridge}/${dir}/${this.terminal}.json`)));
    const found = pickSession(records, this.terminal, this.home);
    if ((found?.path ?? null) === (this.feed?.files.main ?? null)) {
      if (this.feed) await this.sync(cx, [this.feed.files.main]);
      return;
    }
    this.slots.feed?.cancel();
    const feed = found ? createFeed(found.path) : null;
    this.feed = feed;
    this.list = [];
    this.seen = -1;
    this.state = { selected: null, follow: true, shown: WINDOW, open: new Map(), leave: false };
    this.reveal = "end";
    cx.notify();
    if (!feed) return;
    this.watchFeed(cx, feed);
    await this.sync(cx, null);
  }

  async sync(cx, changed) {
    const feed = this.feed;
    if (!feed) return;
    await feed.sync(changed, files(cx));
    if (this.feed !== feed || feed.version === this.seen) return;
    const stick = this.reveal === "end" || atEnd(this.scroll);
    this.refresh();
    if (stick && this.list.length) {
      this.reveal = "end";
      if (this.state.follow) this.state = { ...this.state, selected: this.list[this.list.length - 1].key };
    }
    cx.notify();
  }

  refresh() {
    this.seen = this.feed?.version ?? -1;
    this.list = this.feed ? rows(this.feed.turns(), this.state.open) : [];
  }

  apply(action) {
    const before = this.state.open;
    this.state = step(this.state, action, this.list);
    if (this.state.leave) {
      this.state = { ...this.state, leave: false };
      run("pane.focus", { terminal: this.terminal });
      return;
    }
    if (this.state.open !== before) this.list = rows(this.feed?.turns() ?? [], this.state.open);
    this.reveal = this.state.follow ? "end" : this.state.selected;
  }

  key(event, cx) {
    const action = keyAction(event);
    if (!action) return;
    cx.stop_propagation();
    this.apply(action);
    cx.notify();
  }

  click(key, cx) {
    this.h.focus();
    this.state = { ...this.state, selected: key };
    this.apply("toggle");
    cx.notify();
  }

  async close() {
    for (const pending of this.watches ?? []) pending.cancel();
    this.feed = null;
  }

  body(t) {
    if (!this.terminal) return this.empty(t, "Open Agent chat from the command palette while a terminal has focus.");
    if (!claudeIn(terminals(), this.terminal)) return this.empty(t, "No Claude Code session in this terminal.");
    if (!this.feed) return this.empty(t, "Waiting for this terminal's Claude Code session. It shows here once the session starts with the agent-chat plugin on.");
    if (!this.feed.ready) return this.empty(t, "Waiting for the session's first message.");
    if (!this.list.length) return this.empty(t, "No messages yet.");
    const start = windowStart(this.list.length, this.state.shown);
    const shown = this.list.slice(start);
    const earlier = start > 0;
    const selected = indexOf(this.list, this.state.selected);
    if (this.reveal !== null) {
      const at = this.reveal === "end" ? shown.length + (earlier ? 1 : 0) : indexOf(this.list, this.reveal) - start + (earlier ? 1 : 0);
      if (at >= 0) this.scroll.scroll_to_item(at);
      this.reveal = null;
    }
    return v_flex().id("chat-rows").flex_1().min_h(0).px(12).pt(8).overflow_y_scrollbar().track_scroll(this.scroll)
      .when(earlier, (el) => el.child(div().id("chat-earlier").py(6).text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          this.state = { ...this.state, shown: this.state.shown + WINDOW, follow: false };
          cx.notify();
        })
        .child(`Show ${Math.min(WINDOW, start)} earlier`)))
      .children(shown.map((row, at) => this.row(t, row, start + at === selected)))
      .child(div().id("chat-end").h(12));
  }

  empty(t, text) {
    return v_flex().id("chat-empty").flex_1().items_center().justify_center().px(24)
      .child(div().text_size(13).text_color(t.dim).text_center().child(text));
  }

  row(t, row, selected) {
    const { item, key } = row;
    const focus = selected && this.h.is_focused();
    const base = div().id(`row-${key}`).w_full().min_w(0).pl(row.depth * 16).rounded(6).border_l(2)
      .border_color(selected ? (focus ? t.accent : t.border) : "#00000000")
      .on_click((_e, cx) => this.click(key, cx));
    if (folded(item)) return base.child(this.foldedRow(t, row, focus));
    if (item.kind === "prompt") return base.mt(14).mb(6).child(div().px(12).py(8).rounded(10).bg(t.raised).child(this.markdown(key, item.detail)));
    if (item.kind === "question") return base.my(6).child(this.question(t, item));
    if (item.kind === "error") return base.my(4).px(10).child(div().text_size(13).text_color(t.blocked).whitespace_normal().child(item.detail));
    return base.my(4).px(10).child(this.markdown(key, item.detail));
  }

  markdown(key, text) {
    return TextView.markdown(`md-${key}`, inert(text)).raw_html(false).on_link_click(() => {})
      .text_size(14).w_full().min_w(0).scrollable(false).selectable(true);
  }

  foldedRow(t, row, focus) {
    const { item } = row;
    const status = statusText(item);
    const line = h_flex().h(24).px(8).gap(6).items_center().text_size(12).text_color(focus ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground))
      .child(div().flex_none().w(10).child(row.open ? "▾" : "▸"))
      .child(div().flex_1().min_w(0).truncate().child(item.summary))
      .when(item.status === "running", (el) => el.child(div().flex_none().text_color(t.working).frames(SPINNER, 90)))
      .when(Boolean(status) && item.status !== "running", (el) => el.child(div().flex_none().text_color(item.status === "error" ? t.blocked : t.dim).child(status)));
    if (!row.open) return line;
    const shown = clip(item.detail, row.all);
    return v_flex().child(line)
      .when(Boolean(shown.text), (el) => el.child(div().ml(24).mr(8).mb(6).px(10).py(8).rounded(6).bg(t.surface).text_size(12).font_family("monospace").text_color(t.muted).whitespace_normal().child(shown.text)))
      .when(shown.more > 0, (el) => el.child(div().id(`more-${row.key}`).ml(24).mb(6).text_size(12).text_color(t.accent).cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.state = { ...this.state, selected: row.key };
          this.apply("more");
          cx.notify();
        })
        .child(`Show all, ${shown.more} more characters (m)`)));
  }

  question(t, item) {
    return v_flex().px(12).py(10).gap(8).rounded(10).border_1().border_color(t.border)
      .child(div().text_size(11).text_color(t.dim).child(statusText(item)))
      .children(item.questions.map((q, at) => v_flex().id(`q-${item.id}-${at}`).gap(4)
        .when(Boolean(q.header), (el) => el.child(div().text_size(11).text_color(t.accent).child(q.header)))
        .child(div().text_size(14).text_color(t.foreground).whitespace_normal().child(q.question))
        .children(q.options.map((o, n) => h_flex().id(`q-${item.id}-${at}-${n}`).gap(6).text_size(13)
          .child(div().flex_none().text_color(item.answers?.[q.question]?.split(", ").includes(o.label) ? t.accent : t.dim).child("•"))
          .child(div().flex_none().text_color(t.foreground).child(o.label))
          .when(Boolean(o.description), (el) => el.child(div().flex_1().min_w(0).text_color(t.dim).whitespace_normal().child(o.description)))))
        .when(typeof item.answers?.[q.question] === "string", (el) => el.child(div().text_size(12).text_color(t.muted).whitespace_normal().child(`Answer: ${item.answers[q.question]}`)))));
  }

  header(t) {
    const button = (id, label, act) => div().id(id).px(8).py(2).rounded(6).text_size(12).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        act();
        cx.notify();
      })
      .child(label);
    return h_flex().id("chat-header").h(30).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(this.terminal ? `Chat · ${this.terminal}` : "Chat"))
      .when(Boolean(this.terminal), (el) => el
        .child(button("chat-latest", "Latest", () => this.apply("latest")))
        .child(button("chat-leave", "Terminal", () => this.apply("leave"))));
  }

  render() {
    if (this.launcher) return div();
    const t = theme();
    if (this.feed && this.feed.version !== this.seen) this.refresh();
    return v_flex().id("agent-chat").size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.h)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", () => this.h.focus())
      .child(this.header(t))
      .child(this.body(t));
  }
}
