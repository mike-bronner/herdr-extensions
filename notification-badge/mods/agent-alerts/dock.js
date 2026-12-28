export const WATCH = 200;
export const LEAD = 1000;
export const LATE = 1000;
const DOCK_LEVEL = 20;

export const SCRIPT = `ObjC.import("AppKit");
ObjC.import("CoreGraphics");
const at = Date.now();
const age = (type) => $.CGEventSourceSecondsSinceLastEventType(0, type);
const pointer = $.CGEventGetLocation($.CGEventCreate(null));
const prefs = $.NSUserDefaults.alloc.initWithSuiteName("com.apple.dock");
const pref = (key) => ObjC.unwrap(prefs.objectForKey(key)) ?? null;
const count = (key) => {
  const list = prefs.objectForKey(key);
  return list.isNil() ? null : Number(list.count);
};
const app = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.apple.dock").js[0];
const pid = app ? app.processIdentifier : -1;
const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) ?? [];
JSON.stringify({
  at,
  since: age(1),
  key: age(10),
  flags: age(12),
  x: pointer.x,
  y: pointer.y,
  docks: windows.filter((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === ${DOCK_LEVEL}).map(({ kCGWindowBounds: b }) => [b.X, b.Y, b.Width, b.Height]),
  orientation: pref("orientation"),
  tile: pref("tilesize"),
  apps: count("persistent-apps"),
  others: count("persistent-others"),
  staticOnly: pref("static-only"),
});`;

export const dockArgs = () => ["-l", "JavaScript", "-e", SCRIPT];

const number = (value) => typeof value === "number" && Number.isFinite(value);
const count = (value) => Number.isInteger(value) && value >= 0;

export function readFacts(text) {
  try {
    const facts = JSON.parse(text);
    return facts !== null && typeof facts === "object" ? facts : null;
  } catch {
    return null;
  }
}

export function iconSpan(facts) {
  if (!number(facts?.tile) || facts.tile <= 0 || !count(facts.others)) return null;
  if (facts.staticOnly !== true && !count(facts.apps)) return null;
  return ((facts.staticOnly === true ? 0 : facts.apps) + facts.others + 1) * facts.tile;
}

export function onDock(facts) {
  if (!Array.isArray(facts?.docks) || facts.docks.length !== 1 || !number(facts.x) || !number(facts.y)) return false;
  const dock = facts.docks[0];
  if (!Array.isArray(dock) || dock.length !== 4 || !dock.every(number)) return false;
  const [left, top, width, height] = dock;
  const { x, y, tile } = facts;
  const span = iconSpan(facts);
  if (span === null || x < left || x >= left + width || y < top || y >= top + height) return false;
  const edges = {
    bottom: [top + height - y, Math.abs(x - (left + width / 2))],
    left: [x - left, Math.abs(y - (top + height / 2))],
    right: [left + width - x, Math.abs(y - (top + height / 2))],
  };
  const side = facts.orientation ?? "bottom";
  if (typeof side !== "string" || !Object.hasOwn(edges, side)) return false;
  const [depth, along] = edges[side];
  return depth < tile && along < span / 2;
}

export function dockClick(facts, seenAt) {
  if (!number(facts?.at) || !number(seenAt) || ![facts.since, facts.key, facts.flags].every((age) => number(age) && age >= 0)) return false;
  if (facts.key <= facts.since || facts.flags <= facts.since) return false;
  const pressedAt = facts.at - facts.since * 1000;
  return pressedAt <= seenAt && pressedAt >= seenAt - LEAD && onDock(facts);
}

export const sameFocus = (a, b) => Boolean(a && b) && ["space", "tab", "pane", "terminal"].every((key) => a[key] === b[key]);
