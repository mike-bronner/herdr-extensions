import { appHome, exec } from "herdr";
import { exists, mkdir, readFile, unlink, writeFile } from "fs/promises";

export const AVATARS = "glass-sidebar.avatars";
export const AGE = 3 * 86400000;
export const RETRY = 3600000;
export const LIMIT = 2;
export const SIZE = 48;
export const FOLDER = "mods/glass-sidebar/.avatars";
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const KINDS = { png: [[0, "\x89PNG"]], jpg: [[0, "\xff\xd8\xff"]], gif: [[0, "GIF8"]], webp: [[0, "RIFF"], [8, "WEBP"]] };

export const loginOf = r => r && r.team !== true && typeof r.name === "string" && LOGIN.test(r.name) ? r.name : null;

const kindOf = bytes => Object.keys(KINDS).find(kind =>
  KINDS[kind].every(([at, magic]) => [...magic].every((c, i) => bytes[at + i] === c.charCodeAt(0)))) ?? null;

const valid = seen => seen && typeof seen === "object" && Number.isFinite(seen.next) && (seen.kind === null || Object.hasOwn(KINDS, seen.kind));

export function avatarOf(saved, r) {
  const login = loginOf(r), seen = login && saved && typeof saved === "object" ? saved[login] : null;
  return valid(seen) && seen.kind ? `${FOLDER}/${login}.${seen.kind}` : null;
}

export class Avatars {
  constructor(saved) {
    const entries = saved && typeof saved === "object" ? Object.entries(saved) : [];
    this.known = new Map(entries.filter(([login, seen]) => LOGIN.test(login) && valid(seen)).map(([login, seen]) => [login, { next: seen.next, kind: seen.kind }]));
    this.pending = new Set();
  }

  due(logins, now) {
    const due = [...logins].filter(login => LOGIN.test(login) && !this.pending.has(login) && !(this.known.get(login)?.next > now))
      .slice(0, Math.max(0, LIMIT - this.pending.size));
    for (const login of due) this.pending.add(login);
    return due;
  }

  async fetch(login) {
    const folder = `${appHome()}/${FOLDER}`, part = `${folder}/${login}.part`;
    let kind = null;
    try {
      await mkdir(folder, { recursive: true });
      const r = await exec("curl", ["--fail", "--silent", "--location", "--proto", "=https", "--proto-redir", "=https",
        "--max-time", "20", "--max-filesize", "1000000", "--output", part, `https://github.com/${login}.png?size=${SIZE}`], { on: null, timeout: 30000 });
      if (r.code === 0) {
        const bytes = await readFile(part);
        kind = kindOf(bytes);
        if (kind) await writeFile(`${folder}/${login}.${kind}`, bytes);
      }
    } catch {
      kind = null;
    }
    const stale = kind ? Object.keys(KINDS).filter(other => other !== kind).map(other => `${folder}/${login}.${other}`) : [];
    for (const path of [part, ...stale]) {
      try {
        if (await exists(path)) await unlink(path);
      } catch {}
    }
    const now = Date.now();
    this.known.set(login, kind ? { next: now + AGE, kind } : { next: now + RETRY, kind: this.known.get(login)?.kind ?? null });
    this.pending.delete(login);
  }

  shown() {
    return Object.fromEntries(this.known);
  }
}
