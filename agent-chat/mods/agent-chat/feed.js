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

export const fileChips = (item) => (item.kind === "prompt" && Array.isArray(item.attached) ? item.attached.filter((path) => typeof path === "string" && !lined(path)) : []);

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
  let incomplete = true;
  const missed = new Set();
  const throws = new Map();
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

  const absent = (error) => error?.code === "ENOENT" || /ENOENT/.test(String(error?.message ?? error));

  const capped = (file) => (throws.get(file) ?? 0) >= FILE_TRIES;

  function fail(io, file, error) {
    if (capped(file)) return;
    throws.set(file, (throws.get(file) ?? 0) + 1);
    if (typeof io.failed === "function") io.failed(file, error);
  }

  async function bounded(io, key, call, file) {
    const LATE = Symbol("late");
    const started = once(key, call);
    try {
      const late = typeof io.sleep === "function" ? [io.sleep(FILE_MS).then(() => LATE)] : [];
      const value = await Promise.race([started.call, ...late]);
      if (value !== LATE) return value;
      started.misses += 1;
      if (started.misses >= FILE_TRIES && pending.get(key) === started) pending.delete(key);
      return null;
    } catch (error) {
      if (!absent(error)) fail(io, file, error);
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
    const text = await bounded(io, `${file}\n${done}`, () => (done === 0 ? io.read(file) : io.tail(file, done)), file);
    if (typeof text !== "string") return null;
    if (file === files.main) ready = true;
    const whole = complete(text);
    if (!whole) return false;
    let consumed = done;
    let failure = null;
    try {
      for (const piece of chunks(whole, CHUNK)) {
        try {
          reader.push(piece, file);
        } catch (error) {
          failure ??= error;
        } finally {
          consumed += utf8Length(piece);
          bytes.set(file, consumed);
        }
        if (whole.length > CHUNK) await io.pause();
      }
    } finally {
      version += 1;
    }
    if (failure) throw failure;
    return true;
  }

  async function names(io) {
    const found = await bounded(io, `${files.subagents}\nlist`, () => io.list(files.subagents), files.subagents);
    return Array.isArray(found) ? found.filter((name) => typeof name === "string" && !name.includes("/")).sort() : null;
  }

  async function note(name, io) {
    const file = `${files.subagents}/${name}`;
    const text = await bounded(io, `${file}\n0`, () => io.read(file), file);
    if (typeof text !== "string") return false;
    if (text === metas.get(file)) return true;
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      fail(io, file, error);
      return false;
    }
    reader.meta(META.exec(name)[1], value);
    metas.set(file, text);
    version += 1;
    return true;
  }

  async function guard(file, io, call) {
    try {
      return await call();
    } catch (error) {
      fail(io, file, error);
      return null;
    }
  }

  async function attempt(file, io, call) {
    if ((await guard(file, io, call)) !== true) return missed.add(file);
    missed.delete(file);
    throws.delete(file);
  }

  const due = (file) => missed.has(file) && !capped(file);
  const unread = (file, seen) => !seen.has(file) && !capped(file);

  async function crewStep(io, wants, fresh) {
    incomplete = true;
    const listed = await names(io);
    const paths = new Map((listed ?? []).map((name) => [name, `${files.subagents}/${name}`]));
    for (const [name, file] of paths) if (META.test(name) && fresh(file)) await attempt(file, io, () => note(name, io));
    for (const [name, file] of paths) if (name.endsWith(".jsonl") && wants(file)) await attempt(file, io, async () => (await grow(file, io)) !== null && bytes.has(file));
    if (listed !== null) {
      throws.delete(files.subagents);
      for (const file of missed) if (!paths.has(file.slice(files.subagents.length + 1))) missed.delete(file);
    }
    incomplete = (listed === null && !capped(files.subagents)) || [...missed].some(due);
  }

  const ancestor = (p) => p === files.subagents || files.subagents.startsWith(`${p}/`) || files.main.startsWith(`${p}/`);
  const inside = (p) => p.startsWith(`${files.session}/`);

  async function run(changed, io) {
    if (!touches(changed, files)) return;
    const broad = !Array.isArray(changed) || changed.some(ancestor);
    const named = (file) => broad || changed.includes(file) || due(file);
    if (named(files.main) || !bytes.has(files.main)) await guard(files.main, io, async () => {
      const grew = await grow(files.main, io);
      if (grew !== null) throws.delete(files.main);
      if (grew) await attachments(io);
    });
    if (!broad && !incomplete && !changed.some(inside)) return;
    await crewStep(io, (file) => named(file) || unread(file, bytes), (file) => named(file) || unread(file, metas));
  }

  function catchUp(io) {
    chain = chain.then(() => crewStep(io, (file) => due(file) || unread(file, bytes), (file) => due(file) || unread(file, metas))).catch(() => {});
    return chain;
  }

  function sync(changed, io) {
    chain = chain.then(() => run(changed, io)).catch(() => {});
    return chain;
  }

  return {
    files,
    sync,
    catchUp,
    turns: () => reader.turns(),
    agents: () => reader.agents(),
    lead: () => reader.lead(),
    get version() { return version; },
    get ready() { return ready; },
    get incomplete() { return incomplete; },
  };
}
