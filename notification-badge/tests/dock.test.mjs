import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { LATE, LEAD, WATCH, dockArgs, dockClick, onDock, readFacts, sameFocus } from "../mods/agent-alerts/dock.js";

const SEEN = 5_000_000;
const facts = (more = {}) => ({ at: SEEN + 300, since: 0.4, x: 1200, y: 20, screens: [[0, 0, 2560, 1440]], orientation: null, tile: 69, large: null, magnify: null, shown: true, ...more });

test("the pointer on the shown Dock at the bottom edge counts, and a pointer above the Dock's band does not", () => {
  assert.equal(onDock(facts({ y: 0 })), true);
  assert.equal(onDock(facts({ y: 69 + 23 })), true);
  assert.equal(onDock(facts({ y: 69 + 24 })), false);
  assert.equal(onDock(facts({ y: 700 })), false);
});

test("a hidden Dock never counts, so a click on a window low on the screen is not a Dock click", () => {
  assert.equal(onDock(facts({ shown: false })), false);
  assert.equal(onDock(facts({ shown: undefined })), false);
  assert.equal(onDock(facts({ shown: 1 })), false);
});

test("a Dock on the left or the right edge counts from that edge, and an orientation it does not know counts nowhere", () => {
  assert.equal(onDock(facts({ orientation: "left", x: 10, y: 700 })), true);
  assert.equal(onDock(facts({ orientation: "left", x: 1200, y: 20 })), false);
  assert.equal(onDock(facts({ orientation: "right", x: 2550, y: 700 })), true);
  assert.equal(onDock(facts({ orientation: "right", x: 10, y: 700 })), false);
  assert.equal(onDock(facts({ orientation: "bottom" })), true);
  assert.equal(onDock(facts({ orientation: "top" })), false);
  assert.equal(onDock(facts({ orientation: "constructor" })), false);
});

test("the band follows the tile size, takes the magnified size when magnification is on, and falls back to the default tile size", () => {
  assert.equal(onDock(facts({ tile: 32, y: 60 })), false);
  assert.equal(onDock(facts({ tile: 32, magnify: true, large: 100, y: 110 })), true);
  assert.equal(onDock(facts({ tile: 32, magnify: 1, large: null, y: 140 })), true);
  assert.equal(onDock(facts({ tile: 32, magnify: false, large: 100, y: 110 })), false);
  assert.equal(onDock(facts({ tile: null, y: 64 + 23 })), true);
  assert.equal(onDock(facts({ tile: -5, y: 64 + 24 })), false);
});

test("the Dock is looked for on the screen that holds the pointer, so a second screen's bottom edge counts and a pointer on no screen does not", () => {
  const screens = [[0, 0, 2560, 1440], [2560, -200, 1920, 1080]];
  assert.equal(onDock(facts({ screens, x: 3000, y: -190 })), true);
  assert.equal(onDock(facts({ screens, x: 3000, y: 20 })), false);
  assert.equal(onDock(facts({ screens, x: 9000, y: 20 })), false);
  assert.equal(onDock(facts({ screens: [[0, 0, "wide", 1440]] })), false);
  assert.equal(onDock(facts({ screens: null })), false);
});

test("missing or broken facts never count", () => {
  for (const broken of [null, undefined, {}, facts({ x: "1" }), facts({ y: NaN }), facts({ screens: [] })]) assert.equal(onDock(broken), false);
});

test("a Dock click needs a press no more than a second before Herdr was seen active, and never after it", () => {
  const pressedAgo = (ms) => facts({ at: SEEN, since: ms / 1000 });
  assert.equal(dockClick(pressedAgo(0), SEEN), true);
  assert.equal(dockClick(pressedAgo(LEAD), SEEN), true);
  assert.equal(dockClick(pressedAgo(LEAD + 1), SEEN), false);
  assert.equal(dockClick(facts({ at: SEEN + 300, since: 0.2 }), SEEN), false);
});

test("a Dock click also needs the pointer on the shown Dock", () => {
  assert.equal(dockClick(facts(), SEEN), true);
  assert.equal(dockClick(facts({ shown: false }), SEEN), false);
  assert.equal(dockClick(facts({ y: 700 }), SEEN), false);
});

test("a check with no time, a negative or missing time since the press, or no time Herdr was seen active never counts", () => {
  assert.equal(dockClick(facts({ at: null }), SEEN), false);
  assert.equal(dockClick(facts({ since: -0.1 }), SEEN), false);
  assert.equal(dockClick(facts({ since: "0.1" }), SEEN), false);
  assert.equal(dockClick(facts(), undefined), false);
  assert.equal(dockClick(null, SEEN), false);
});

test("readFacts takes an object from the check's output, and nothing from text that is not one", () => {
  assert.deepEqual(readFacts('{"shown":true}'), { shown: true });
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
  for (const key of ["at", "since", "x", "y"]) assert.equal(typeof out[key], "number", key);
  assert.ok(Array.isArray(out.screens) && out.screens.length > 0);
  assert.equal(typeof out.shown, "boolean");
  for (const key of ["orientation", "tile", "large", "magnify"]) assert.ok(key in out, key);
});
