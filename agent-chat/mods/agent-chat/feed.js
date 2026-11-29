import { filesOf, pathsOf } from "./asked.js";
import { usable, withPaths } from "./attach.js";
import { createReader } from "./transcript.js";
import { PICTURE, chunks, complete, sessionFiles, touches, utf8Length } from "./panel.js";

export const CHUNK = 262144;
export const EXISTS_MS = 1000;
export const FILE_MS = 15000;
export const FILE_TRIES = 4;
const META = /^agent-([A-Za-z0-9_-]{1,128})\.meta\.json$/;

const lined = (path) => PICTURE.test(path) && !/[<>]/.test(path);

export const fileChips = (item) => (item.kind === "prompt" && Array.isArray(item.attached) ? item.attached.filter((path) => !lined(path)) : []);

export function withPictures(text, attached, sent = attached) {
  const { rest, files } = filesOf(text, (path) => sent.includes(path));
  if (!files.some((path) => attached.includes(path))) return text;
  const left = withPaths(rest, files.filter((path) => !attached.includes(path))).trim();
  const shown = files.filter((path) => attached.includes(path) && lined(path));
  return [left, shown.map((path) => `![](<${path.replaceAll("%", "%25")}>)`).join("\n")].filter(Boolean).join("\n\n");
}

const sentPaths = (item) => (item.kind === "prompt" && Array.isArray(item.paths) && typeof item.detail === "string" ? filesOf(item.detail, (path) => usable(path) && item.paths.includes(path)).files : null);

export function createFeed(path, make = createReader) {
  const files = sessionFiles(path);
  const reader = make();
  const bytes = new Map();
  const metas = new Map();
  let version = 0;
  let ready = false;
  let chain = Promise.resolve();
  const checked = new WeakSet();

  const pending = new Map();

  function once(key, call) {
    const known = pending.get(key);
    if (known) return known;
    const started = { call: Promise.resolve().then(call), misses: 0 };
    pending.set(key, started);
    const drop = () => pending.get(key) === started && pending.delete(key);
    started.call.then(drop, drop);
    return started;
  }

  async function bounded(io, key, call) {
    const LATE = Symbol("late");
    const started = once(key, call);
    try {
      const late = typeof io.sleep === "function" ? [io.sleep(FILE_MS).then(() => LATE)] : [];
      const value = await Promise.race([started.call, ...late]);
      if (value !== LATE) return value;
      started.misses += 1;
      if (started.misses >= FILE_TRIES && pending.get(key) === started) pending.delete(key);
      return null;
    } catch {
      return null;
    }
  }

  async function present(path, io) {
    try {
      const late = typeof io.sleep === "function" ? [io.sleep(EXISTS_MS).then(() => false)] : [];
      return (await Promise.race([io.exists(path), ...late])) === true;
    } catch {
      return false;
    }
  }

  async function attachments(io) {
    for (const turn of reader.turns()) for (const item of turn.items) {
      const paths = item.kind === "question" && item.answers ? pathsOf(item) : sentPaths(item);
      if (!Array.isArray(paths) || checked.has(item)) continue;
      checked.add(item);
      const found = [];
      for (const path of paths) if (await present(path, io)) found.push(path);
      if (!found.length) continue;
      item.attached = found;
      if (item.kind === "prompt") item.detail = withPictures(item.detail, found, paths);
      version += 1;
    }
  }

  async function grow(file, io) {
    const done = bytes.get(file) ?? 0;
    const text = await bounded(io, `${file}\n${done}`, () => (done === 0 ? io.read(file) : io.tail(file, done)));
    if (typeof text !== "string") return false;
    if (file === files.main) ready = true;
    const whole = complete(text);
    if (!whole) return false;
    let consumed = done;
    for (const piece of chunks(whole, CHUNK)) {
      reader.push(piece, file);
      consumed += utf8Length(piece);
      bytes.set(file, consumed);
      if (whole.length > CHUNK) await io.pause();
    }
    version += 1;
    return true;
  }

  async function names(io) {
    const found = await bounded(io, `${files.subagents}\nlist`, () => io.list(files.subagents));
    return (Array.isArray(found) ? found : []).filter((name) => typeof name === "string" && !name.includes("/")).sort();
  }

  async function note(name, io) {
    const file = `${files.subagents}/${name}`;
    const text = await bounded(io, `${file}\n0`, () => io.read(file));
    if (typeof text !== "string" || text === metas.get(file)) return;
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    metas.set(file, text);
    reader.meta(META.exec(name)[1], value);
    version += 1;
  }

  async function run(changed, io) {
    if (!touches(changed, files)) return;
    const broad = !Array.isArray(changed) || changed.some((p) => p === files.project || p === files.subagents || files.main.startsWith(`${p}/`));
    const wants = (file) => broad || changed.includes(file) || !bytes.has(file);
    if (wants(files.main) && await grow(files.main, io)) await attachments(io);
    if (!broad && !changed.some((p) => p.startsWith(`${files.subagents}/`))) return;
    const listed = await names(io);
    for (const name of listed) if (name.endsWith(".jsonl") && wants(`${files.subagents}/${name}`)) await grow(`${files.subagents}/${name}`, io);
    for (const name of listed) if (META.test(name) && (broad || changed.includes(`${files.subagents}/${name}`) || !metas.has(`${files.subagents}/${name}`))) await note(name, io);
  }

  function sync(changed, io) {
    chain = chain.then(() => run(changed, io)).catch(() => {});
    return chain;
  }

  return {
    files,
    sync,
    turns: () => reader.turns(),
    agents: () => reader.agents(),
    lead: () => reader.lead(),
    get version() { return version; },
    get ready() { return ready; },
  };
}
