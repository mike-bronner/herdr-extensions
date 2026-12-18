export const PANELS = {
  files: ["Files", "mods/files/file.svg"],
  changes: ["Changes", "mods/changes/changes.svg"],
  browser: ["Browser", "mods/sheet-tabs-browser/browser.svg"],
  "pull-requests": ["Pull requests", "mods/branch-pr/icons/pull-request.svg"],
};

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const STACKED_ONLY = ["browser", "pull-requests"];

export function offered(enabled, body) {
  const stacked = id => body?.type === "stack" && Array.isArray(body.children) && body.children.some(child => child?.id === id);
  return Object.keys(PANELS).filter(id => STACKED_ONLY.includes(id) ? stacked(id) : enabled.includes(id));
}

export const openFill = t => /^#[0-9a-f]{8}$/i.test(t.background ?? "") && !/ff$/i.test(t.background) ? t.surface : t.background;

export const shownOf = ({ panel, active }) => panel ? active ?? null : null;

export function savedChoices() {
  try {
    const choices = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (choices && typeof choices === "object" && !Array.isArray(choices)) return choices;
  } catch {}
  return {};
}

export const landing = { grip: null, pills: null };

export const BLOCK = 162;

export const CAPTIONS = { minimize: "window.minimize", maximize: "window.maximize", "close-window": "window.close" };

export const captionSize = platform => platform === "windows" ? 28 : 22;

export const captionsWidth = platform => 12 + 3 * captionSize(platform) + 2 * 8;

export const placedBlock = (node, mod) => node?.content?.mod === mod && !node.content.props?.grip ? node : (node?.children ?? []).reduce((found, child) => found ?? placedBlock(child, mod), null);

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
