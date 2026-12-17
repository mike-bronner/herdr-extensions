export const KEY_CONTEXT = "SheetTabsBrowser";

export const KEYS = {
  tab: "next-group",
  "shift-tab": "prev-group",
  right: "next",
  left: "prev",
  enter: "activate",
  space: "activate",
  escape: "leave",
};

const action = command => `sheet_tabs_browser_${command.replace("-", "_")}`;

export const ACTIONS = Object.fromEntries(Object.values(KEYS).map(command => [action(command), command]));

export const BINDINGS = Object.entries(KEYS).map(([keystroke, command]) => ({ keystroke, action: action(command), context: KEY_CONTEXT }));

const groupsOf = controls => [...new Set(controls.map(c => c.group))];

function entryOf(controls, group) {
  const members = controls.filter(c => c.group === group);
  return (members.find(c => c.entry) ?? members[0])?.id ?? null;
}

export function current(controls, at, index) {
  if (controls.some(c => c.id === at)) return at;
  if (!controls.length) return null;
  if (Number.isInteger(index)) return controls[Math.min(Math.max(index, 0), controls.length - 1)].id;
  return (controls.find(c => c.entry) ?? controls[0]).id;
}

export function move(controls, at, command) {
  const i = controls.findIndex(c => c.id === at);
  if (i < 0) return current(controls, at);
  const { group } = controls[i];
  if (command === "next" || command === "prev") {
    const next = controls[i + (command === "next" ? 1 : -1)];
    return next?.group === group ? next.id : at;
  }
  const groups = groupsOf(controls);
  return entryOf(controls, groups[(groups.indexOf(group) + (command === "next-group" ? 1 : -1) + groups.length) % groups.length]);
}

export function edge(controls, command) {
  const groups = groupsOf(controls);
  return entryOf(controls, command === "focus-last" ? groups.at(-1) : groups[0]);
}

export function leaves(controls, at, command) {
  const groups = groupsOf(controls);
  const end = command === "next-group" ? groups.at(-1) : command === "prev-group" ? groups[0] : undefined;
  return end !== undefined && controls.find(c => c.id === at)?.group === end;
}
