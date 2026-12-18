export const CARD = "pull-requests";
export const CARD_NODES = ["pull-requests-gap", CARD];
export const PANEL_NODES = ["panel-gap", "panel"];
export const PANELS = {
  files: ["Files", "mods/files/file.svg"],
  changes: ["Changes", "mods/changes/changes.svg"],
  browser: ["Browser", "mods/sheet-tabs-browser/browser.svg"],
  [CARD]: ["Pull requests", "mods/branch-pr/icons/pull-request.svg"],
};

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function offered(enabled, body, card) {
  const browser = body?.type === "stack" && Array.isArray(body.children) && body.children.some(child => child?.id === "browser");
  return Object.keys(PANELS).filter(id => id === CARD ? Boolean(card) : id === "browser" ? browser : enabled.includes(id));
}

export const openFill = t => /^#[0-9a-f]{8}$/i.test(t.background ?? "") && !/ff$/i.test(t.background) ? t.surface : t.background;

export const shownOf = ({ panel, card, active }) => panel ? active ?? null : card ? CARD : null;

export function savedChoices() {
  try {
    const choices = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (choices && typeof choices === "object" && !Array.isArray(choices)) return choices;
  } catch {}
  return {};
}

export const BLOCK = 156;

export const CAPTIONS = { minimize: "window.minimize", maximize: "window.maximize", "close-window": "window.close" };

export const captionSize = platform => platform === "windows" ? 28 : 22;

export const captionsWidth = platform => 12 + 3 * captionSize(platform) + 2 * 8;

export const placedBlock = (node, mod) => node?.content?.mod === mod ? node : (node?.children ?? []).reduce((found, child) => found ?? placedBlock(child, mod), null);

export const KEY_CONTEXT = "SidePanels";

export const KEYS = {
  right: "next",
  left: "prev",
  enter: "activate",
  space: "activate",
  escape: "leave",
  tab: "next-group",
  "shift-tab": "prev-group",
};

const action = command => `side_panels_${command.replace("-", "_")}`;

export const ACTIONS = Object.fromEntries(Object.values(KEYS).map(command => [action(command), command]));

export const BINDINGS = Object.entries(KEYS).map(([keystroke, command]) => ({ keystroke, action: action(command), context: KEY_CONTEXT }));
