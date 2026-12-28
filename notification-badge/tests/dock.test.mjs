import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { LATE, LEAD, WATCH, dockArgs, dockClick, iconSpan, onDock, readFacts, sameFocus } from "../mods/agent-alerts/dock.js";

const SEEN = 5_000_000;
const SCREEN = [0, 0, 2560, 1440];
const facts = (more = {}) => ({ at: SEEN + 300, since: 0.4, key: 90, flags: 90, x: 1280, y: 1400, docks: [SCREEN], orientation: null, tile: 69, apps: 11, others: 1, staticOnly: null, ...more });

test("the icons span the Dock's own items and the Trash, each a tile wide, and an unknown tile size or item count gives no span", () => {
  assert.equal(iconSpan(facts()), 13 * 69);
  assert.equal(iconSpan(facts({ staticOnly: true, apps: null })), 2 * 69);
  for (const more of [{ tile: null }, { tile: 0 }, { tile: "69" }, { apps: null }, { others: null }, { apps: 1.5 }, { others: -1 }]) assert.equal(iconSpan(facts(more)), null, JSON.stringify(more));
});

test("the pointer counts only within a tile's depth of the Dock's edge and within the span its icons must cover, centered", () => {
  const half = (13 * 69) / 2;
  assert.equal(onDock(facts()), true);
  assert.equal(onDock(facts({ y: 1440 - 68.9 })), true);
  assert.equal(onDock(facts({ y: 1440 - 69 })), false);
  assert.equal(onDock(facts({ x: 1280 - half + 1 })), true);
  assert.equal(onDock(facts({ x: 1280 - half })), false);
  assert.equal(onDock(facts({ x: 1280 + half })), false);
});

test("a click on Herdr's window above a resting Dock, or beside a centered Dock, does not count", () => {
  assert.equal(onDock(facts({ y: 1340 })), false);
  assert.equal(onDock(facts({ x: 200, y: 1430 })), false);
  assert.equal(onDock(facts({ x: 2400, y: 1430 })), false);
});

test("the pointer must be on the screen of the Dock's own window, so the bottom of a second screen does not count", () => {
  assert.equal(onDock(facts({ x: 3000, y: 1430 })), false);
  assert.equal(onDock(facts({ docks: [[2560, 0, 1920, 1080]], x: 3520, y: 1075 })), true);
  assert.equal(onDock(facts({ docks: [[2560, 0, 1920, 1080]], x: 1280, y: 1430 })), false);
});

test("no Dock window on screen, more than one, or a broken one, does not count", () => {
  for (const docks of [[], [SCREEN, [2560, 0, 1920, 1080]], [[0, 0, "wide", 1440]], [null], null]) assert.equal(onDock(facts({ docks })), false, JSON.stringify(docks));
});

test("a Dock on the left or the right edge counts from that edge and along its middle, and an orientation it does not know counts nowhere", () => {
  assert.equal(onDock(facts({ orientation: "left", x: 10, y: 720 })), true);
  assert.equal(onDock(facts({ orientation: "left", x: 10, y: 100 })), false);
  assert.equal(onDock(facts({ orientation: "left", x: 1280, y: 1400 })), false);
  assert.equal(onDock(facts({ orientation: "right", x: 2550, y: 720 })), true);
  assert.equal(onDock(facts({ orientation: "right", x: 10, y: 720 })), false);
  assert.equal(onDock(facts({ orientation: "bottom" })), true);
  for (const orientation of ["top", "constructor", 3]) assert.equal(onDock(facts({ orientation })), false, String(orientation));
});

test("an unset tile size or item list leaves the layout unknown, so nothing counts", () => {
  assert.equal(onDock(facts({ tile: null })), false);
  assert.equal(onDock(facts({ apps: null })), false);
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
  for (const key of ["orientation", "tile", "apps", "others", "staticOnly"]) assert.ok(key in out, key);
});
