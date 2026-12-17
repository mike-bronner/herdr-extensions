export function panelIds(enabled, body) {
  const rest = enabled.filter((id) => id !== "browser");
  return body?.type === "stack" && Array.isArray(body.children) && body.children.some((child) => child?.id === "browser") ? [...rest, "browser"] : rest;
}

export const SIDE_PANELS = "side-panels";

export const placesMod = (node, mod) => node?.content?.mod === mod || (node?.children ?? []).some((child) => placesMod(child, mod));
