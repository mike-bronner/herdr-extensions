import { fileName, usable } from "./attach.js";
import { MAX_BYTES, TIMEOUT_MS } from "./preview.js";

export const REFRESH_MS = 24 * 60 * 60 * 1000;

const TEMPORARY = /^(?:\/private)?\/var\/folders\/[^/]+\/[^/]+\/T\/TemporaryItems\//;

export const fleeting = (path) => usable(path) && TEMPORARY.test(path);

async function within(io, work) {
  const late = Symbol("late");
  const done = await Promise.race([Promise.resolve().then(work).catch(() => null), io.sleep(TIMEOUT_MS).then(() => late)]);
  return done === late ? null : done;
}

const fits = (size) => size > 0 && size <= MAX_BYTES;
const exec = (io, command, args) => within(io, () => io.exec(command, args, { timeout: TIMEOUT_MS }));
const ours = (path, io) => typeof path === "string" && path.startsWith(`${io.root}/`) && /^[0-9a-f]{16}-[^/]+$/.test(path.slice(io.root.length + 1));

async function reuse(copy, io) {
  if (!(await io.exists(copy))) return false;
  await exec(io, "touch", ["-c", copy]);
  return true;
}

async function sizeOf(path, io) {
  const found = await exec(io, "stat", ["-L", "-f", "%HT|%z", path]);
  if (found?.code !== 0) return null;
  const [type, size] = String(found.stdout ?? "").trim().split("|");
  return { regular: type === "Regular File", size: Number(size) };
}

async function inProcess(path, io) {
  const bytes = await within(io, () => io.read(path));
  if (!bytes) return undefined;
  if (!fits(bytes.length)) return null;
  const copy = `${io.root}/${io.hash(bytes)}-${fileName(path)}`;
  if (!(await reuse(copy, io))) await io.write(copy, bytes);
  return copy;
}

async function byChild(path, size, io) {
  const copy = `${io.root}/${io.hash(`${path}|${size}`)}-${fileName(path)}`;
  const done = await exec(io, "cp", [path, copy]);
  return done?.code === 0 && await io.exists(copy) ? copy : null;
}

async function keepOne(path, io) {
  try {
    const found = await sizeOf(path, io);
    if (found && !(found.regular && fits(found.size))) return null;
    await io.mkdir(io.root).catch(() => {});
    const copy = await inProcess(path, io);
    if (copy !== undefined) return copy;
    return found ? await byChild(path, found.size, io) : null;
  } catch {
    return null;
  }
}

export async function keepFiles(paths, io) {
  const out = { paths: [], lost: [] };
  for (const path of Array.isArray(paths) ? paths : []) {
    if (!fleeting(path)) out.paths.push(path);
    else {
      const copy = await keepOne(path, io);
      if (copy) out.paths.push(copy);
      else out.lost.push(fileName(path));
    }
  }
  return out;
}

export async function refreshKept(paths, io) {
  for (const path of Array.isArray(paths) ? paths : []) if (ours(path, io)) await exec(io, "touch", ["-c", path]);
}

export const lostNote = (lost) => (lost?.length
  ? `Not added: ${lost.join(", ")} could not be read, because macOS keeps a screenshot thumbnail's file in a private temporary folder and deletes it soon. Let the thumbnail save to the Desktop first, then drop the saved file.`
  : null);
