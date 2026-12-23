export const filesKey = (id) => `agent-chat.files.${id}`;

export const usable = (path) => typeof path === "string" && path.startsWith("/") && !/[\u0000-\u001f\u007f]/.test(path);

const quoted = (path) => (/[\s"]/.test(path) ? `"${path.replace(/["\\]/g, "\\$&")}"` : path);

export function attach(list, paths) {
  const fresh = (Array.isArray(paths) ? paths : []).filter(usable);
  return fresh.length ? [...new Set([...(list ?? []), ...fresh])] : null;
}

export const detach = (list, at) => (list ?? []).filter((_path, n) => n !== at);

const FENCE_END = /(^|\n) {0,3}(`{3,}|~{3,})[^\n]*$/;

export function withPaths(text, paths) {
  const list = (paths ?? []).filter(usable);
  const value = String(text ?? "");
  if (!list.length) return value;
  const body = value.trimEnd();
  return [body, list.map(quoted).join(" ")].filter(Boolean).join(FENCE_END.test(body) ? "\n" : " ");
}

export const fileName = (path) => String(path).slice(String(path).lastIndexOf("/") + 1) || String(path);

export function savedFiles(key, store) {
  try {
    const list = JSON.parse(store?.getItem(key) ?? "null");
    return Array.isArray(list) ? [...new Set(list.filter(usable))] : [];
  } catch {
    return [];
  }
}

export function saveFiles(key, list, store) {
  try {
    if (list.length) store?.setItem(key, JSON.stringify(list));
    else store?.removeItem(key);
  } catch {}
}

export function chipKey(event) {
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function) return null;
  if (mods.shift) return event?.key === "tab" ? "back" : null;
  return { left: "prev", h: "prev", right: "next", l: "next", backspace: "remove", delete: "remove", escape: "back" }[event?.key] ?? null;
}

export function chipStep(count, at, action) {
  const here = Math.max(0, Math.min(count - 1, at ?? count - 1));
  if (action === "prev") return { at: Math.max(0, here - 1) };
  if (action === "next") return { at: Math.min(count - 1, here + 1) };
  if (action === "remove") return { remove: here, at: Math.min(here, count - 2), back: count <= 1 };
  if (action === "back") return { at: here, back: true };
  return { at: here };
}
