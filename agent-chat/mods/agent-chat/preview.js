export const FOLDER = "mods/agent-chat-images";
export const MAX_BYTES = 50 * 1024 * 1024;
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 40000000;
export const MAX_SVG_BYTES = 5 * 1024 * 1024;
export const MAX_REFS = 12;
export const MAX_WRAPPER_SIDE = 4096;
export const DEFAULT_SIDE = 1024;
export const KEEP_DAYS = 30;
export const TIMEOUT_MS = 20000;
export const RECHECK_MS = 5000;
export const RETRY_MS = 5000;
export const MAX_RETRY_MS = 300000;
const MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
const MEDIA = new Set(Object.values(MIME));
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const REFUSED = { kind: "refused" };
const MISSED = { kind: "missed" };
const UNITS = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
const UNSAFE_SVG = /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|@import|<foreignObject|<script|&#|\\|\0|<\/?[A-Za-z_][\w.-]*:/i;

function selfContained(text) {
  if (UNSAFE_SVG.test(text)) return false;
  const hrefs = text.match(/href\s*=/gi) ?? [];
  const local = [...text.matchAll(/href\s*=\s*(["'])#[^"']*\1/gi)];
  const urls = text.match(/url\s*\(/gi) ?? [];
  const fragments = [...text.matchAll(/url\s*\(\s*(["']?)#[^"')]*\1\s*\)/gi)];
  return hrefs.length === local.length && urls.length === fragments.length && local.length + fragments.length <= MAX_REFS;
}

const be16 = (b, at) => (b[at] << 8) | b[at + 1];
const be32 = (b, at) => (b[at] * 0x1000000) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
const le16 = (b, at) => b[at] | (b[at + 1] << 8);
const le24 = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const ascii = (b, at, text) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function latin1(bytes) {
  let out = "";
  for (let at = 0; at < bytes.length; at += 32768) out += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return out;
}

function jpegSize(b) {
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    if (be16(b, at + 2) < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: be16(b, at + 7), height: be16(b, at + 5) };
    at += 2 + be16(b, at + 2);
  }
  return null;
}

function webpSize(b) {
  if (ascii(b, 12, "VP8 ") && b.length >= 30) return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  if (ascii(b, 12, "VP8L") && b.length >= 25 && b[20] === 0x2f) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, "VP8X") && b.length >= 30) return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  return null;
}

function length(value) {
  const match = /^\s*([0-9]*\.?[0-9]+)\s*([a-z]*)\s*$/i.exec(value ?? "");
  const unit = match ? UNITS[match[2].toLowerCase()] : undefined;
  return unit ? Number(match[1]) * unit : null;
}

const SVG_ROOT = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?=[\s/>])/i;

const SIZE_NAMES = ["width", "height", "viewBox"];

function rootAttributes(text) {
  const start = SVG_ROOT.exec(text);
  if (!start) return null;
  const attrs = new Map();
  let at = start[0].length;
  for (;;) {
    const gap = /^\s*/.exec(text.slice(at, at + 4096))[0].length;
    at += gap;
    if (text.startsWith(">", at) || text.startsWith("/>", at)) return attrs;
    if (!gap) return null;
    const pair = /^([^\s=/>"']+)\s*=\s*(["'])/.exec(text.slice(at, at + 4096));
    if (!pair) return null;
    const close = text.indexOf(pair[2], at + pair[0].length);
    if (close === -1) return null;
    const name = pair[1];
    if (attrs.has(name) || SIZE_NAMES.some((size) => size !== name && size.toLowerCase() === name.toLowerCase())) return null;
    attrs.set(name, text.slice(at + pair[0].length, close));
    at = close + 1;
  }
}

function svgSize(text) {
  const attrs = rootAttributes(text);
  if (!attrs) return null;
  const box = (attrs.get("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const boxed = box.length === 4 && box.every(Number.isFinite) ? { width: box[2], height: box[3] } : null;
  const size = (name) => {
    const value = attrs.get(name);
    return value === undefined || value.trim().endsWith("%") ? boxed?.[name] ?? 100 : length(value);
  };
  const width = size("width");
  const height = size("height");
  return width === null || height === null ? null : { width: Math.ceil(width), height: Math.ceil(height) };
}

export function measure(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  if (b.length >= 24 && ascii(b, 0, "\x89PNG\r\n\x1a\n") && ascii(b, 12, "IHDR")) return { ext: "png", width: be32(b, 16), height: be32(b, 20) };
  if (b.length >= 10 && (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return { ext: "gif", width: le16(b, 6), height: le16(b, 8) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", ...jpegSize(b) };
  if (b.length >= 16 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return { ext: "webp", ...webpSize(b) };
  if (b.length <= MAX_SVG_BYTES && SVG_ROOT.test(latin1(b.subarray(0, 4096)))) {
    const text = latin1(b);
    return { ext: "svg", text, ...svgSize(text) };
  }
  return null;
}

export function inspect(bytes) {
  const found = measure(bytes);
  if (!found || (found.ext === "svg" && !selfContained(found.text))) return null;
  const { ext, width = 0, height = 0 } = found;
  if (!(width > 0 && height > 0) || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) return null;
  return { ext, mime: MIME[ext], width, height };
}

export function fit(width, height) {
  const scale = Math.min(1, MAX_WRAPPER_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function wrapper(info, base64) {
  const { width, height } = info;
  const href = `data:${info.mime};base64,${base64}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<image x="0" y="0" width="${width}" height="${height}" href="${href}" xlink:href="${href}"/></svg>`;
}

export function createPreviews(io) {
  const fromData = new WeakMap();
  const fromFile = new Map();
  const waiting = [];
  const queued = new Set();
  const reading = new Set();
  let wake = null;

  const known = (source) => (typeof source === "string" ? fromFile : fromData);
  const at = (name) => `${io.root}/${name}`;

  function shown(source) {
    const entry = known(source).get(source);
    if ((!entry || (!entry.final && io.now() >= entry.due)) && !queued.has(source)) {
      queued.add(source);
      waiting.push(source);
      wake?.();
    }
    return entry?.name ? `${FOLDER}/${entry.name}` : null;
  }

  function size(source) {
    const entry = known(source).get(source);
    return entry?.name && entry.width > 0 && entry.height > 0 ? { width: entry.width, height: entry.height } : null;
  }

  const run = async (command, args) => {
    try {
      return await io.exec(command, args, { timeout: TIMEOUT_MS }) ?? null;
    } catch {
      return null;
    }
  };

  async function stamp(path) {
    const result = await run("stat", ["-L", "-f", "%HT|%z|%m|%c|%i", path]);
    if (!result || result.code !== 0) return null;
    const [type, size, ...times] = String(result.stdout ?? "").trim().split("|");
    return { regular: type === "Regular File" && Number(size) > 0 && Number(size) <= MAX_BYTES, stamp: [size, ...times].join("|") };
  }

  async function read(path, sleep) {
    if (reading.has(path)) throw new Error("an earlier read has not settled");
    reading.add(path);
    const late = Symbol("late");
    const pending = Promise.resolve().then(() => io.read(path)).finally(() => reading.delete(path));
    const bytes = await Promise.race([pending, sleep(TIMEOUT_MS).then(() => late)]);
    if (bytes === late) throw new Error("read timed out");
    return bytes;
  }

  async function data(source) {
    if (!MEDIA.has(source.media) || !BASE64.test(source.data)) return REFUSED;
    const bytes = io.decode(source.data);
    if (!bytes.length) return REFUSED;
    const found = measure(bytes);
    const sized = found?.width > 0 && found?.height > 0;
    const info = { mime: found ? MIME[found.ext] : source.media, ...fit(sized ? found.width : DEFAULT_SIDE, sized ? found.height : DEFAULT_SIDE) };
    const name = `${io.hash(bytes)}.svg`;
    if (await io.exists(at(name))) await run("touch", [at(name)]);
    else await io.write(at(name), wrapper(info, source.data));
    return { kind: "ready", name, width: info.width, height: info.height };
  }

  async function file(path, prev, sleep) {
    const found = await stamp(path);
    if (!found) return MISSED;
    if (prev?.stamp === found.stamp && (!prev.name || await io.exists(at(prev.name)))) return { ...prev, kind: "same" };
    if (!found.regular) return { ...REFUSED, stamp: found.stamp };
    const bytes = await read(path, sleep);
    const info = bytes.length <= MAX_BYTES ? inspect(bytes) : null;
    if (!info) return { ...REFUSED, stamp: found.stamp };
    const name = `${io.hash(`${path}|${found.stamp}`)}.${info.ext}`;
    if (await io.exists(at(name))) await run("touch", ["-h", at(name)]);
    else await run("ln", ["-s", path, at(name)]);
    return await io.exists(at(name)) ? { kind: "ready", name, stamp: found.stamp, width: info.width, height: info.height } : MISSED;
  }

  function settle(source, prev, outcome) {
    const now = io.now();
    if (outcome.kind === "missed") {
      const wait = prev?.missed ? Math.min(prev.wait * 2, MAX_RETRY_MS) : RETRY_MS;
      return { name: null, final: false, missed: true, wait, due: now + wait };
    }
    const { kind, ...kept } = outcome;
    return { ...kept, name: kind === "refused" ? null : kept.name, final: typeof source !== "string", missed: false, wait: RETRY_MS, due: now + RECHECK_MS };
  }

  async function serve(notify, sleep, open = () => true) {
    await io.mkdir(io.root).catch(() => {});
    if (!open()) return;
    await run("find", [io.root, "-mindepth", "1", "-maxdepth", "1", "(", "-type", "l", "-o", "-type", "f", ")", "-mtime", `+${KEEP_DAYS}`, "-delete"]);
    for (;;) {
      if (!waiting.length) await new Promise((resolve) => { wake = resolve; });
      wake = null;
      const source = waiting.pop();
      const map = known(source);
      const prev = map.get(source);
      let outcome;
      try {
        outcome = typeof source === "string" ? await file(source, prev, sleep) : await data(source);
      } catch {
        outcome = MISSED;
      }
      const entry = settle(source, prev, outcome);
      map.set(source, entry);
      queued.delete(source);
      if (entry.name !== (prev?.name ?? null)) notify();
    }
  }

  return { shown, size, serve };
}
