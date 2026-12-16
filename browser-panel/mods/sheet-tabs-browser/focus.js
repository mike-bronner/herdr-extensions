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
  const groups = [...new Set(controls.map(c => c.group))];
  const target = groups[(groups.indexOf(group) + (command === "next-group" ? 1 : -1) + groups.length) % groups.length];
  const members = controls.filter(c => c.group === target);
  return (members.find(c => c.entry) ?? members[0]).id;
}
