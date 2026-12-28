import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { LATE, LEAD, WATCH, dockArgs, dockClick, herdrArea, herdrSlots, onDock, readFacts, sameFocus } from "../mods/agent-alerts/dock.js";

const SEEN = 5_000_000;
const SCREEN = [0, 0, 2560, 1440];
const HERDR = "dev.herdr.app";
const KEPT = ["com.apple.apps.launcher", "com.apple.Safari", "dev.zed.Zed", "com.apple.mail", "com.apple.MobileSMS", "com.tinyspeck.slackmacgap", "com.apple.iCal", "com.apple.Terminal", "com.apple.reminders", "com.apple.campo", "com.apple.Notes"];
const RECENT = ["com.apple.Music", HERDR, "com.anthropic.claudefordesktop"];
const RUNNING = ["com.apple.mail", "com.apple.Safari.WebApp.one", "com.apple.finder", "com.apple.Terminal", "com.apple.Music", HERDR, "com.apple.Safari", "com.anthropic.claudefordesktop", "com.tinyspeck.slackmacgap"];
const layout = { me: HERDR, kept: KEPT, recent: RECENT, others: [null], running: RUNNING, showRecents: null, staticOnly: null };
const ICON = 1280 + (13.5 - 9) * 69;
const facts = (more = {}) => ({ at: SEEN + 300, since: 0.4, key: 90, flags: 90, x: ICON, y: 1400, docks: [SCREEN], orientation: null, tile: 69, ...layout, ...more });
const apps = (n) => Array.from({ length: n }, (_, i) => `com.example.app${i}`);

test("Herdr only among the recent and running apps sits in the section after Finder and the kept apps, which holds every recent or running app that is not kept", () => {
  assert.deepEqual(herdrSlots(facts()), { first: 12, last: 15, before: 1, count: 18, separators: 2 });
  assert.deepEqual(herdrArea(facts()), [(12.5 - 9) * 69 - 69, (15.5 - 9) * 69 + 69]);
});

test("Herdr kept in the Dock sits in its own slot after Finder, and its area is that slot with the separators' room and half a tile either side", () => {
  const kept = [...KEPT.slice(0, 4), HERDR, ...KEPT.slice(4)];
  const slots = herdrSlots(facts({ kept }));
  assert.deepEqual(slots, { first: 5, last: 5, before: 0, count: 18, separators: 2 });
  const center = (5.5 - 9) * 69;
  assert.deepEqual(herdrArea(facts({ kept })), [center - 34.5 - 69, center + 69]);
  assert.equal(onDock(facts({ kept, x: 1280 + center })), true);
  assert.equal(onDock(facts({ kept })), false);
});

test("the recent section grows with the apps open, so Herdr's area moves right with few and with many other apps running", () => {
  const few = herdrArea(facts({ running: [HERDR, "com.apple.finder"], recent: [HERDR] }));
  assert.deepEqual(herdrSlots(facts({ running: [HERDR, "com.apple.finder"], recent: [HERDR] })), { first: 12, last: 12, before: 1, count: 15, separators: 2 });
  assert.deepEqual(few, [(12.5 - 7.5) * 69 - 69, (12.5 - 7.5) * 69 + 69]);
  const many = facts({ running: [...RUNNING, ...apps(8)] });
  assert.deepEqual(herdrSlots(many), { first: 12, last: 23, before: 1, count: 26, separators: 2 });
  assert.deepEqual(herdrArea(many), [(12.5 - 13) * 69 - 69, (23.5 - 13) * 69 + 69]);
  assert.equal(onDock({ ...many, x: 1280 + (23.5 - 13) * 69 }), true);
  assert.equal(onDock(facts({ x: 1280 + (23.5 - 13) * 69 })), false);
});

test("with recent apps off only running apps fill that section, right after the kept apps with no separator before it, and Finder, kept apps and empty ids never count twice", () => {
  assert.deepEqual(herdrSlots(facts({ showRecents: false, recent: ["com.example.gone"] })), { first: 12, last: 15, before: 0, count: 18, separators: 1 });
  assert.deepEqual(herdrArea(facts({ showRecents: false })), [(12.5 - 9) * 69 - 17.25 - 69, (15.5 - 9) * 69 + 69]);
  assert.deepEqual(herdrSlots(facts({ showRecents: false, running: [HERDR] })), { first: 12, last: 12, before: 0, count: 15, separators: 1 });
  assert.deepEqual(herdrSlots(facts({ running: [HERDR, null, "com.apple.finder", "com.apple.mail"], recent: null })), { first: 12, last: 12, before: 1, count: 15, separators: 2 });
});

test("an unknown Herdr, a Herdr the Dock does not show, static-only mode, or a broken list gives no area", () => {
  for (const more of [{ me: null }, { me: "com.apple.finder" }, { me: "com.example.none" }, { staticOnly: true }, { kept: null }, { others: "1" }, { running: [3] }, { recent: [{}] }, { tile: null }, { tile: 0 }, { tile: "69" }]) {
    assert.equal(herdrArea(facts(more)), null, JSON.stringify(more));
    assert.equal(onDock(facts(more)), false, JSON.stringify(more));
  }
});

test("the pointer counts only within a tile's depth of the Dock's edge and inside Herdr's area", () => {
  const [low, high] = herdrArea(facts());
  assert.equal(onDock(facts()), true);
  assert.equal(onDock(facts({ y: 1440 - 68.9 })), true);
  assert.equal(onDock(facts({ y: 1440 - 69 })), false);
  assert.equal(onDock(facts({ x: 1280 + low + 0.1 })), true);
  assert.equal(onDock(facts({ x: 1280 + low })), false);
  assert.equal(onDock(facts({ x: 1280 + high })), false);
  assert.equal(onDock(facts({ x: 1280 })), false);
});

test("a click on Herdr's window above a resting Dock, or beside a centered Dock, does not count", () => {
  assert.equal(onDock(facts({ y: 1340 })), false);
  assert.equal(onDock(facts({ x: 200, y: 1430 })), false);
  assert.equal(onDock(facts({ x: 2400, y: 1430 })), false);
});

test("the pointer must be on the screen of the Dock's own window, so the bottom of a second screen does not count", () => {
  assert.equal(onDock(facts({ x: 3000, y: 1430 })), false);
  assert.equal(onDock(facts({ docks: [[2560, 0, 1920, 1080]], x: 3520 + (ICON - 1280), y: 1075 })), true);
  assert.equal(onDock(facts({ docks: [[2560, 0, 1920, 1080]], y: 1430 })), false);
});

test("no Dock window on screen, more than one, or a broken one, does not count", () => {
  for (const docks of [[], [SCREEN, [2560, 0, 1920, 1080]], [[0, 0, "wide", 1440]], [null], null]) assert.equal(onDock(facts({ docks })), false, JSON.stringify(docks));
});

test("a Dock on the left or the right edge counts from that edge and along it from the top, and an orientation it does not know counts nowhere", () => {
  const along = 720 + (ICON - 1280);
  assert.equal(onDock(facts({ orientation: "left", x: 10, y: along })), true);
  assert.equal(onDock(facts({ orientation: "left", x: 10, y: 720 - (ICON - 1280) })), false);
  assert.equal(onDock(facts({ orientation: "left", x: ICON, y: 1400 })), false);
  assert.equal(onDock(facts({ orientation: "right", x: 2550, y: along })), true);
  assert.equal(onDock(facts({ orientation: "right", x: 10, y: along })), false);
  assert.equal(onDock(facts({ orientation: "bottom" })), true);
  for (const orientation of ["top", "constructor", 3]) assert.equal(onDock(facts({ orientation })), false, String(orientation));
});

test("missing or broken facts never count", () => {
  for (const broken of [null, undefined, {}, facts({ x: "1" }), facts({ y: NaN })]) assert.equal(onDock(broken), false);
});

test("a Dock click needs a press no more than a second before Herdr was seen active, and never after it", () => {
  const pressedAgo = (ms) => facts({ at: SEEN, since: ms / 1000 });
  assert.equal(dockClick(pressedAgo(0), SEEN), true);
  assert.equal(dockClick(pressedAgo(LEAD), SEEN), true);
  assert.equal(dockClick(pressedAgo(LEAD + 1), SEEN), false);
  assert.equal(dockClick(facts({ at: SEEN + 300, since: 0.2 }), SEEN), false);
});

test("a key press or a modifier change after the mouse press, such as Cmd-Tab, is no Dock click", () => {
  assert.equal(dockClick(facts({ key: 0.3 }), SEEN), false);
  assert.equal(dockClick(facts({ flags: 0.3 }), SEEN), false);
  assert.equal(dockClick(facts({ key: 0.4 }), SEEN), false);
  assert.equal(dockClick(facts({ key: 0.5, flags: 0.5 }), SEEN), true);
});

test("a Dock click also needs the pointer on the Dock's icons", () => {
  assert.equal(dockClick(facts(), SEEN), true);
  assert.equal(dockClick(facts({ docks: [] }), SEEN), false);
  assert.equal(dockClick(facts({ y: 700 }), SEEN), false);
});

test("a check with no time, a negative or missing age, or no time Herdr was seen active never counts", () => {
  for (const more of [{ at: null }, { since: -0.1 }, { since: "0.1" }, { key: null }, { flags: undefined }, { key: -1 }]) assert.equal(dockClick(facts(more), SEEN), false, JSON.stringify(more));
  assert.equal(dockClick(facts(), undefined), false);
  assert.equal(dockClick(null, SEEN), false);
});

test("readFacts takes an object from the check's output, and nothing from text that is not one", () => {
  assert.deepEqual(readFacts('{"docks":[]}'), { docks: [] });
  for (const text of ["", "null", "3", "execution error: -1728", undefined]) assert.equal(readFacts(text), null);
});

test("the focus is the same only when its space, tab, pane and terminal all match", () => {
  const focus = { space: "s1", tab: "t1", pane: "p1", terminal: null, cwd: "/a" };
  assert.equal(sameFocus(focus, { ...focus, cwd: "/b" }), true);
  for (const key of ["space", "tab", "pane", "terminal"]) assert.equal(sameFocus(focus, { ...focus, [key]: "other" }), false, key);
  assert.equal(sameFocus(null, focus), false);
  assert.equal(sameFocus(focus, null), false);
});

test("the quick check runs often enough to follow an activation well inside the old 2 seconds, and gives up on a late answer", () => {
  assert.ok(WATCH + LATE < 2000);
});

test("on macOS the check's script runs and reports every fact the decision reads", { skip: process.platform !== "darwin" }, () => {
  const out = readFacts(execFileSync("/usr/bin/osascript", dockArgs(), { encoding: "utf8", timeout: 10000 }));
  assert.ok(out);
  for (const key of ["at", "since", "key", "flags", "x", "y"]) assert.equal(typeof out[key], "number", key);
  assert.ok(Array.isArray(out.docks));
  for (const key of ["orientation", "tile", "showRecents", "staticOnly"]) assert.ok(key in out, key);
  for (const key of ["kept", "others", "running"]) assert.ok(Array.isArray(out[key]), key);
  assert.equal(typeof out.me, "string");
});
