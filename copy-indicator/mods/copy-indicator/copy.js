export const POLL_MS = 250;
export const SHOW_MS = 800;
export const OFFSET = 12;
export const PILL = { mod: "copy-indicator", kind: "window", frame: "none", at: "pointer", width: 84, height: 24, props: { pill: true } };

export const pillAt = (pointer) => (pointer ? { ...PILL, at: { x: pointer.x + OFFSET, y: pointer.y + OFFSET } } : PILL);

export function step(seen, win, read) {
  if (win?.visible !== true || win.active !== true) return { seen: null, show: false };
  const text = read();
  return { seen: { text }, show: seen !== null && typeof text === "string" && text !== seen.text };
}
