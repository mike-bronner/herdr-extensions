import { findNode } from "./group.js";

const isGrip = node => node?.content?.mod === "side-panels" && node.content.props?.grip === true;
const findGrip = node => isGrip(node) ? node : (node?.children ?? []).reduce((found, child) => found ?? findGrip(child), null);

export function startDrag(root, event) {
  const node = findNode(root, "panel"), px = node?.size?.px;
  const scale = event.bounds?.width / findGrip(root)?.size?.px;
  if (!Number.isFinite(px) || !Number.isFinite(node.min) || !Number.isFinite(node.max) || node.min > node.max) return null;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return { x: event.position.x, scale, px, min: node.min, max: node.max, sent: px };
}

export const dragWidth = ({ x, scale, px, min, max }, at) => Math.round(Math.min(max, Math.max(min, px + (x - at) / scale)));
