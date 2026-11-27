import { createReader } from "./transcript.js";
import { chunks, complete, sessionFiles, touches, utf8Length } from "./panel.js";

export const CHUNK = 262144;

export function createFeed(path, make = createReader) {
  const files = sessionFiles(path);
  const reader = make();
  const bytes = new Map();
  let version = 0;
  let ready = false;
  let chain = Promise.resolve();

  async function grow(file, io) {
    const done = bytes.get(file) ?? 0;
    let text = null;
    try {
      text = done === 0 ? await io.read(file) : await io.tail(file, done);
    } catch {
      text = null;
    }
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

  async function agents(io) {
    let names = [];
    try {
      names = await io.list(files.subagents);
    } catch {
      names = [];
    }
    return (Array.isArray(names) ? names : [])
      .filter((name) => typeof name === "string" && name.endsWith(".jsonl") && !name.includes("/"))
      .sort()
      .map((name) => `${files.subagents}/${name}`);
  }

  async function run(changed, io) {
    if (!touches(changed, files)) return;
    const broad = !Array.isArray(changed) || changed.some((p) => p === files.project || p === files.subagents || files.main.startsWith(`${p}/`));
    const wants = (file) => broad || changed.includes(file) || !bytes.has(file);
    if (wants(files.main)) await grow(files.main, io);
    if (!broad && !changed.some((p) => p.startsWith(`${files.subagents}/`))) return;
    for (const file of await agents(io)) if (wants(file)) await grow(file, io);
  }

  function sync(changed, io) {
    chain = chain.then(() => run(changed, io)).catch(() => {});
    return chain;
  }

  return {
    files,
    sync,
    turns: () => reader.turns(),
    get version() { return version; },
    get ready() { return ready; },
  };
}
