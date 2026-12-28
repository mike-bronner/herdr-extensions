export const WATCH = 200;
export const LEAD = 1000;
export const LATE = 1000;
const DOCK_LEVEL = 20;
const SEPARATOR = 0.5;
const TOLERANCE = 0.5;

export const SCRIPT = `ObjC.import("AppKit");
ObjC.import("CoreGraphics");
const at = Date.now();
const age = (type) => $.CGEventSourceSecondsSinceLastEventType(0, type);
const pointer = $.CGEventGetLocation($.CGEventCreate(null));
const prefs = $.NSUserDefaults.alloc.initWithSuiteName("com.apple.dock");
const pref = (key) => ObjC.unwrap(prefs.objectForKey(key)) ?? null;
const ids = (key) => {
  const list = ObjC.deepUnwrap(prefs.objectForKey(key));
  return Array.isArray(list) ? list.map((tile) => tile?.["tile-data"]?.["bundle-identifier"] ?? null) : null;
};
const workspace = $.NSWorkspace.sharedWorkspace;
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
  me: ObjC.unwrap(workspace.frontmostApplication.bundleIdentifier) ?? null,
  kept: ids("persistent-apps"),
  recent: ids("recent-apps"),
  others: ids("persistent-others"),
  running: workspace.runningApplications.js.filter((a) => Number(a.activationPolicy) === 0).map((a) => ObjC.unwrap(a.bundleIdentifier) ?? null),
  showRecents: pref("show-recents"),
  staticOnly: pref("static-only"),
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

const FINDER = "com.apple.finder";
const ids = (value) => Array.isArray(value) && value.every((id) => id === null || typeof id === "string");

export function herdrSlots(facts) {
  const { me, kept, recent, others, running, showRecents, staticOnly } = facts ?? {};
  if (typeof me !== "string" || me === FINDER || staticOnly === true || !ids(kept) || !ids(others) || !ids(running)) return null;
  if (recent != null && !ids(recent)) return null;
  const middle = [...new Set([...(showRecents === false ? [] : recent ?? []), ...running])].filter((id) => id !== null && id !== FINDER && !kept.includes(id));
  const count = 1 + kept.length + middle.length + others.length + 1;
  const split = showRecents !== false && middle.length > 0;
  const separators = split ? 2 : 1;
  const at = kept.indexOf(me);
  if (at !== -1) return { first: 1 + at, last: 1 + at, before: 0, count, separators };
  if (!middle.includes(me)) return null;
  return { first: 1 + kept.length, last: kept.length + middle.length, before: split ? 1 : 0, count, separators };
}

export function herdrArea(facts) {
  const slots = herdrSlots(facts);
  if (!slots || !number(facts.tile) || facts.tile <= 0) return null;
  const { tile } = facts;
  const { first, last, before, count, separators } = slots;
  const offset = (slot, gap) => (slot + 0.5 - count / 2) * tile + (before - separators / 2) * gap;
  const ends = [offset(first, 0), offset(first, tile * SEPARATOR), offset(last, 0), offset(last, tile * SEPARATOR)];
  const reach = tile * (0.5 + TOLERANCE);
  return [Math.min(...ends) - reach, Math.max(...ends) + reach];
}

export function onDock(facts) {
  if (!Array.isArray(facts?.docks) || facts.docks.length !== 1 || !number(facts.x) || !number(facts.y)) return false;
  const dock = facts.docks[0];
  if (!Array.isArray(dock) || dock.length !== 4 || !dock.every(number)) return false;
  const [left, top, width, height] = dock;
  const { x, y, tile } = facts;
  const area = herdrArea(facts);
  if (area === null || x < left || x >= left + width || y < top || y >= top + height) return false;
  const edges = {
    bottom: [top + height - y, x - (left + width / 2)],
    left: [x - left, y - (top + height / 2)],
    right: [left + width - x, y - (top + height / 2)],
  };
  const side = facts.orientation ?? "bottom";
  if (typeof side !== "string" || !Object.hasOwn(edges, side)) return false;
  const [depth, along] = edges[side];
  return depth < tile && along > area[0] && along < area[1];
}

export function dockClick(facts, seenAt) {
  if (!number(facts?.at) || !number(seenAt) || ![facts.since, facts.key, facts.flags].every((age) => number(age) && age >= 0)) return false;
  if (facts.key <= facts.since || facts.flags <= facts.since) return false;
  const pressedAt = facts.at - facts.since * 1000;
  return pressedAt <= seenAt && pressedAt >= seenAt - LEAD && onDock(facts);
}

export const sameFocus = (a, b) => Boolean(a && b) && ["space", "tab", "pane", "terminal"].every((key) => a[key] === b[key]);
