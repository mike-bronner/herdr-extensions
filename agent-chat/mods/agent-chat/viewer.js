export const PAN_STEP = 40;
export const LINE_PX = 20;
export const FIT = { zoomed: false, x: 0, y: 0 };

const positive = (value) => Number.isFinite(value) && value > 0;
const clamp = (value, max) => Math.min(Math.max(0, value), Math.max(0, max));
const number = (value) => (Number.isFinite(value) ? value : 0);

export function zoomable(size, box) {
  return [size?.width, size?.height, box?.width, box?.height].every(positive) && (size.width > box.width || size.height > box.height);
}

export function pan(view, dx, dy, size, box) {
  return { ...view, x: clamp(view.x + dx, size.width - box.width), y: clamp(view.y + dy, size.height - box.height) };
}

export function toggle(view, size, box) {
  if (view.zoomed || !zoomable(size, box)) return FIT;
  return pan({ zoomed: true, x: 0, y: 0 }, (size.width - box.width) / 2, (size.height - box.height) / 2, size, box);
}

export function placed(view, size, box) {
  const at = (offset, length, room) => (length < room ? (room - length) / 2 : -clamp(offset, length - room));
  return { left: at(view.x, size.width, box.width), top: at(view.y, size.height, box.height) };
}

export function wheelStep(event, zoom) {
  const lines = event?.delta_lines;
  if (lines && (number(lines.x) || number(lines.y))) return { x: -number(lines.x) * LINE_PX, y: -number(lines.y) * LINE_PX };
  const scale = positive(zoom) ? zoom : 1;
  return { x: -number(event?.delta?.x) / scale, y: -number(event?.delta?.y) / scale };
}

const MOVES = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function viewerKey(event) {
  const key = event?.key;
  if (key === "escape") return { close: true };
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function || mods.shift) return null;
  if (key === "z" || key === "space") return { zoom: true };
  const move = MOVES[key];
  return move ? { dx: move[0] * PAN_STEP, dy: move[1] * PAN_STEP } : null;
}

export function viewerHint(size, box, view) {
  if (!zoomable(size, box)) return "Esc closes";
  return view.zoomed ? "Click or Z to fit · Scroll or arrows to move · Esc closes" : "Click or Z for full size · Esc closes";
}
