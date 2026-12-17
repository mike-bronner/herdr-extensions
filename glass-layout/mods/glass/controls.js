import { panes, spaces, shared, setShared } from "herdr";

export const PUBLISHERS = "glass.header.publishers";
export const controlsKey = (mod, pane) => `glass.header.controls.${mod}.${pane}`;
export const clickKey = (mod, pane) => `glass.header.click.${mod}.${pane}`;

const TONES = ["working", "blocked", "done"];
const text = value => typeof value === "string" && value.trim() !== "";
let clicks = 0;

function control(raw) {
  if (!raw || typeof raw !== "object" || !text(raw.id)) return null;
  if (!text(raw.icon) && !text(raw.label)) return null;
  if (!text(raw.label) && !text(raw.tooltip)) return null;
  return {
    id: raw.id,
    icon: text(raw.icon) ? raw.icon : null,
    label: text(raw.label) ? raw.label : null,
    tooltip: text(raw.tooltip) ? raw.tooltip : null,
    action: text(raw.action) ? raw.action : null,
    on: typeof raw.on === "boolean" ? raw.on : null,
    tone: TONES.includes(raw.tone) ? raw.tone : null,
    spin: raw.spin === true,
  };
}

export function shown(pane) {
  const p = panes().find(item => item.pane === pane);
  const tab = spaces().find(space => space.active)?.tabs.find(item => item.id === p?.tab);
  return Boolean(tab?.active && (!tab.zoomed || p.zoomed));
}

export function published(pane, now = Date.now()) {
  const names = shared(PUBLISHERS);
  if (!Array.isArray(names)) return [];
  return [...new Set(names)].filter(name => text(name) && /^[\w-]+$/.test(name)).flatMap(mod => {
    const entry = shared(controlsKey(mod, pane));
    if (!entry || typeof entry !== "object" || !Number.isFinite(entry.expires) || entry.expires <= now || !Array.isArray(entry.controls)) return [];
    const controls = entry.controls.map(control).filter((c, i, all) => c && all.findIndex(other => other?.id === c.id) === i);
    return controls.length ? [{ mod, expires: entry.expires, controls }] : [];
  });
}

export function deliver(mod, pane, { id, action }) {
  const at = Date.now();
  setShared(clickKey(mod, pane), { id: `${at}-${++clicks}`, pane, control: id, action, at });
}
