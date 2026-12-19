export const GAP = 12;

const isToolbar = node => node?.type === "block" && node.content?.mod === "sheet-tabs-browser" && node.content.props?.style === "toolbar";
const count = node => (isToolbar(node) ? 1 : 0) + (node?.children ?? []).reduce((n, child) => n + count(child), 0);

function pathTo(node) {
  if (isToolbar(node)) return [node];
  for (const child of node?.children ?? []) {
    const path = pathTo(child);
    if (path) return [node, ...path];
  }
  return null;
}

function across(padding) {
  const px = Array.isArray(padding) ? padding[1] : padding ?? 0;
  return Number.isFinite(px) ? px : null;
}

function fixedWidth(node) {
  const px = node.size?.px;
  return Number.isFinite(px) ? Math.min(node.max ?? Infinity, Math.max(node.min ?? 0, px)) : null;
}

export function windowInsets(root) {
  const path = count(root) === 1 ? pathTo(root) : null;
  if (!path) return null;
  const insets = { left: 0, right: 0 };
  for (const [depth, node] of path.entries()) {
    const pad = across(node.padding);
    if (pad === null) return null;
    insets.left += pad;
    insets.right += pad;
    if (node.type !== "row" || depth === path.length - 1) continue;
    const shown = node.children.filter(child => !child.hidden);
    const at = shown.indexOf(path[depth + 1]);
    const between = (node.gap ?? 0) + (node.divider?.width ?? 0);
    for (const [side, siblings] of [["left", shown.slice(0, at)], ["right", shown.slice(at + 1)]]) {
      for (const sibling of siblings) {
        const width = fixedWidth(sibling);
        if (width === null) return null;
        insets[side] += width + between;
      }
    }
  }
  return insets;
}

const start = ({ left, lead }) => left + (lead ? lead + GAP : 0) + GAP;
const end = ({ width, right, trail }) => width - right - (trail ? trail + GAP : 0) - GAP;
const centered = ({ insets, width, capsule }) => (width + insets.right - insets.left - capsule) / 2;

export const capsuleRoom = ({ width, left, right, lead, trail }) => [lead, trail].every(Number.isFinite)
  ? end({ width, right, trail }) - start({ left, lead })
  : NaN;

export function capsuleShift({ insets, width, left, right, lead, trail, capsule }) {
  if (!insets || ![width, lead, trail, capsule].every(Number.isFinite)) return 0;
  const first = start({ left, lead });
  const last = end({ width, right, trail }) - capsule;
  if (last <= first) return 0;
  return 2 * Math.min(last, Math.max(first, centered({ insets, width, capsule }))) - first - last;
}

export function headingRoom({ insets, width, left, right, trail, capsule }) {
  if (![width, trail, capsule].every(Number.isFinite)) return NaN;
  const last = end({ width, right, trail }) - capsule;
  return Math.min(last, centered({ insets: insets ?? { left: 0, right: 0 }, width, capsule })) - 2 * GAP - left;
}
