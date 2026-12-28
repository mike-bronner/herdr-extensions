export const WATCH = 200;
export const LEAD = 1000;
export const LATE = 1000;
const MARGIN = 24;
const TILE = 64;
const LARGE = 128;
const DOCK_LEVEL = 20;

export const SCRIPT = `ObjC.import("AppKit");
ObjC.import("CoreGraphics");
const at = Date.now();
const pointer = $.NSEvent.mouseLocation;
const prefs = $.NSUserDefaults.alloc.initWithSuiteName("com.apple.dock");
const pref = (key) => ObjC.unwrap(prefs.objectForKey(key)) ?? null;
const app = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.apple.dock").js[0];
const pid = app ? app.processIdentifier : -1;
const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) ?? [];
JSON.stringify({
  at,
  since: $.CGEventSourceSecondsSinceLastEventType(0, 1),
  x: pointer.x,
  y: pointer.y,
  screens: $.NSScreen.screens.js.map((s) => [s.frame.origin.x, s.frame.origin.y, s.frame.size.width, s.frame.size.height]),
  orientation: pref("orientation"),
  tile: pref("tilesize"),
  large: pref("largesize"),
  magnify: pref("magnification"),
  shown: windows.some((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === ${DOCK_LEVEL}),
});`;

export const dockArgs = () => ["-l", "JavaScript", "-e", SCRIPT];

const number = (value) => typeof value === "number" && Number.isFinite(value);

export function readFacts(text) {
  try {
    const facts = JSON.parse(text);
    return facts !== null && typeof facts === "object" ? facts : null;
  } catch {
    return null;
  }
}

export function onDock(facts) {
  if (facts?.shown !== true || !number(facts.x) || !number(facts.y) || !Array.isArray(facts.screens)) return false;
  const { x, y } = facts;
  const screen = facts.screens.find((s) => Array.isArray(s) && s.length === 4 && s.every(number) && x >= s[0] && x < s[0] + s[2] && y >= s[1] && y < s[1] + s[3]);
  if (!screen) return false;
  const tile = number(facts.tile) && facts.tile > 0 ? facts.tile : TILE;
  const size = (facts.magnify === true || facts.magnify === 1 ? Math.max(tile, number(facts.large) ? facts.large : LARGE) : tile) + MARGIN;
  const [left, bottom, width] = screen;
  const edge = { bottom: y - bottom, left: x - left, right: left + width - x }[facts.orientation ?? "bottom"];
  return edge < size;
}

export function dockClick(facts, seenAt) {
  if (!number(facts?.at) || !number(facts.since) || facts.since < 0 || !number(seenAt)) return false;
  const pressedAt = facts.at - facts.since * 1000;
  return pressedAt <= seenAt && pressedAt >= seenAt - LEAD && onDock(facts);
}

export const sameFocus = (a, b) => Boolean(a && b) && ["space", "tab", "pane", "terminal"].every((key) => a[key] === b[key]);
