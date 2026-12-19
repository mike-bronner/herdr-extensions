export const GAP = 12;

const isToolbar = node => node?.type === "block" && node.content?.mod === "sheet-tabs-browser" && node.content.props?.style === "toolbar";
const count = node => (isToolbar(node) ? 1 : 0) + (node?.children ?? []).reduce((n, child) => n + count(child), 0);

function pathTo(node, match) {
  if (match(node)) return [node];
  for (const child of node?.children ?? []) {
    const path = pathTo(child, match);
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

function outerInsets(path) {
  if (path.some(node => node.hidden)) return null;
  const insets = { left: 0, right: 0 };
  for (const [depth, node] of path.slice(0, -1).entries()) {
    const pad = across(node.padding);
    if (pad === null) return null;
    insets.left += pad;
    insets.right += pad;
    if (node.type !== "row") continue;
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

export function windowInsets(root) {
  const path = count(root) === 1 ? pathTo(root, isToolbar) : null;
  const insets = path && outerInsets(path);
  const pad = insets && across(path.at(-1).padding);
  return Number.isFinite(pad) ? { left: insets.left + pad, right: insets.right + pad } : null;
}

function sheetInsets(root) {
  const insets = windowInsets(root);
  const path = insets && pathTo(root, node => node?.id === "sheet");
  const sheet = path && outerInsets(path);
  return sheet && { left: insets.left - sheet.left, right: insets.right - sheet.right };
}

export function sheetInset(root) {
  const insets = sheetInsets(root);
  return insets ? 0 - insets.left : null;
}

export const centerInsets = root => sheetInsets(root) ?? windowInsets(root);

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
