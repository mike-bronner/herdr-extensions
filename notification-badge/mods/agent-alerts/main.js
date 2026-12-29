import { View, div } from "gpui-kit";
import { agents, terminals, panes, spaces, shared, focused, window, exec, run, appHome, setBadge, checking } from "herdr";
import { HOSTED, chatAgents, withChats } from "./chats.js";
import { SIDEBAR_ORDER, badgeCount, badgeText, bannerKey, compare, dockTarget, focusOf, movedOn } from "./watch.js";
import { LATE, WATCH, dockArgs, dockClick, readFacts, sameFocus } from "./dock.js";
import { askOnce, clickCommand, deliver, groupOf, notifierArgs, rememberSenders, removeEverywhere } from "./banner.js";

const FOLDER = "mods/agent-alerts";
const BINARY = "Contents/MacOS/terminal-notifier";
const COPIES = { light: "HerdrNotifierDark.app", dark: "HerdrNotifier.app" };
const TIMEOUT = 10000;

export default class AgentAlerts extends View {
  init(_props, cx) {
    this.statuses = null;
    this.banners = new Map();
    this.senders = new Map();
    this.prompted = new Set();
    this.jobs = [];
    this.draining = false;
    this.shown = undefined;
    this.active = null;
    this.own = {};
    this.bundles = new Map();
    for (const [appearance, name] of Object.entries(COPIES)) {
      const bundle = `${appHome()}/${FOLDER}/${name}`;
      this.own[appearance] = `${bundle}/${BINARY}`;
      this.bundles.set(this.own[appearance], bundle);
    }
    if (checking()) return;
    cx.timer.every(2000, (cx) => this.refresh(cx));
    cx.timer.every(WATCH, (cx) => this.watch(cx));
  }

  live() {
    return !checking() && window()?.platform === "macos";
  }

  refresh(cx) {
    if (!this.live()) return;
    let badge, result;
    try {
      const { terms, list } = this.read();
      badge = badgeText(badgeCount(list, terms));
      result = compare(this.statuses, list, terms, Boolean(window()?.active));
    } catch {
      return;
    }
    this.badge(badge);
    this.statuses = result.statuses;
    for (const address of movedOn(this.banners, result.keys)) {
      this.banners.delete(address);
      this.queue(cx, () => this.remove(address));
    }
    for (const alert of result.alerts) {
      this.banners.set(alert.address, bannerKey(alert.status, alert.focus));
      this.queue(cx, () => this.post(alert));
    }
  }

  read() {
    const terms = terminals();
    const live = { panes: panes(), spaces: spaces() };
    return { terms, live, list: withChats(agents(), chatAgents({ ...live, terminals: terms, hosted: shared(HOSTED) })) };
  }

  watch(cx) {
    if (!this.live()) return;
    let active, focus;
    try {
      active = Boolean(window()?.active);
      focus = active && this.active === false ? focused() : null;
    } catch {
      return;
    }
    const cameForward = this.active === false && active;
    this.active = active;
    if (cameForward) {
      const seenAt = Date.now();
      const target = this.dockTarget(focus);
      cx.spawn(() => this.dockJump(seenAt, focus, target));
    }
  }

  dockTarget(focus) {
    try {
      const { terms, live, list } = this.read();
      return dockTarget(list, terms, shared(SIDEBAR_ORDER), live, focus);
    } catch {
      return null;
    }
  }

  async dockJump(seenAt, focus, target) {
    const answer = await exec("/usr/bin/osascript", dockArgs(), { timeout: LATE }).catch(() => null);
    try {
      if (answer?.code !== 0 || Date.now() - seenAt > LATE || !window()?.active || !sameFocus(focus, focused())) return;
      if (target && dockClick(readFacts(answer.stdout), seenAt)) run(...focusOf(target));
    } catch {}
  }

  badge(text) {
    if (text === this.shown) return;
    setBadge(text);
    this.shown = text;
  }

  queue(cx, job) {
    this.jobs.push(job);
    if (this.draining) return;
    this.draining = true;
    cx.spawn(async () => {
      while (this.jobs.length) await this.jobs.shift()().catch(() => {});
      this.draining = false;
    });
  }

  async post(alert) {
    const herdrApp = await this.herdrApp();
    const args = notifierArgs(alert, herdrApp && clickCommand(herdrApp, alert.focus));
    const launch = (bundle) => exec("/usr/bin/open", ["-n", bundle, "--args", ...args], { timeout: TIMEOUT });
    const sent = await deliver({
      dark: await this.dark(),
      own: this.own,
      others: ["terminal-notifier"],
      run: (notifier) => exec(notifier, args, { timeout: TIMEOUT }),
      ask: (refused) => askOnce(refused, this.bundles, this.prompted, launch),
      fallback: () => this.appleScript(alert),
    });
    rememberSenders(this.senders, alert.address, sent);
  }

  remove(address) {
    return removeEverywhere(this.senders, address, (notifier) => exec(notifier, ["-remove", groupOf(address)], { timeout: TIMEOUT }));
  }

  async dark() {
    const r = await exec("/usr/bin/defaults", ["read", "-g", "AppleInterfaceStyle"], { timeout: TIMEOUT }).catch(() => null);
    return r?.code === 0 && r.stdout.trim() === "Dark";
  }

  herdrApp() {
    this.herdrAppPath ??= exec("/usr/bin/which", ["herdr-app"], { timeout: TIMEOUT }).then(
      (r) => (r.code === 0 && r.stdout.trim()) || null,
      () => null,
    );
    return this.herdrAppPath;
  }

  async appleScript(alert) {
    const lines = ["on run {heading, place, message}", "display notification message with title heading subtitle place", "end run"];
    await exec("/usr/bin/osascript", [...lines.flatMap((line) => ["-e", line]), alert.title, alert.subtitle, alert.body], { timeout: TIMEOUT });
  }

  close() {
    if (!checking()) setBadge(null);
  }

  render(cx) {
    this.refresh(cx);
    this.watch(cx);
    return div().id("agent-alerts").size_full();
  }
}
