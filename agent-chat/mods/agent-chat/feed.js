import { createReader } from "./transcript.js";
import { chunks, complete, sessionFiles, touches, utf8Length } from "./panel.js";

export const CHUNK = 262144;
const META = /^agent-([A-Za-z0-9_-]{1,128})\.meta\.json$/;

export function createFeed(path, make = createReader) {
  const files = sessionFiles(path);
  const reader = make();
  const bytes = new Map();
  const metas = new Map();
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

  async function names(io) {
    try {
      const found = await io.list(files.subagents);
      return (Array.isArray(found) ? found : []).filter((name) => typeof name === "string" && !name.includes("/")).sort();
    } catch {
      return [];
    }
  }

  async function note(name, io) {
    const file = `${files.subagents}/${name}`;
    let text = null;
    try {
      text = await io.read(file);
    } catch {
      return;
    }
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
    if (wants(files.main)) await grow(files.main, io);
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
