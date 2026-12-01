const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const FILES = ["host.mjs", "version.json", "package.json", "package-lock.json"];
const PART = /^([^:]+):(\d+):([A-Za-z0-9+/=]*)$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const TEMPORARY = /^\.(\d+\.\d+\.\d+)-[0-9a-f]+$/;
const HOUR = 3600000;
const STALE = 15000;
const BEAT = 2000;
const REASON = 2048;
const NPM_TIMEOUT = 240000;

class Refusal extends Error {
  constructor(error, reason) {
    super(reason === undefined ? error : String(reason));
    this.error = error;
    this.reason = reason === undefined ? undefined : String(reason).slice(-REASON);
  }
}

const numbers = (text) => String(text).replace(/^v/, "").split(".").map((part) => parseInt(part, 10) || 0);

function compare(a, b) {
  for (let at = 0; at < 3; at++) if ((a[at] || 0) !== (b[at] || 0)) return (a[at] || 0) - (b[at] || 0);
  return 0;
}

const PIECE = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/;
const TESTS = { ">=": (order) => order >= 0, "<=": (order) => order <= 0, ">": (order) => order > 0, "<": (order) => order < 0, "=": (order) => order === 0 };

function bounds(item) {
  const match = PIECE.exec(item);
  if (!match) return null;
  const op = match[1] || "=";
  const known = [];
  for (const part of [match[2], match[3], match[4]]) {
    if (part === undefined || /^[xX*]$/.test(part)) break;
    known.push(Number(part));
  }
  const low = [known[0] || 0, known[1] || 0, known[2] || 0];
  const up = (at) => known.slice(0, at).concat([known[at] + 1, 0, 0]).slice(0, 3);
  const count = known.length;
  if (count === 0) return op === "<" || op === ">" ? null : [];
  if (op === "=") return count === 3 ? [["=", low]] : [[">=", low], ["<", up(count - 1)]];
  if (op === "~") return [[">=", low], ["<", up(Math.min(1, count - 1))]];
  if (op === "^") {
    const first = known.findIndex((part) => part !== 0);
    return [[">=", low], ["<", up(first === -1 ? count - 1 : first)]];
  }
  if (op === ">") return count === 3 ? [[">", low]] : [[">=", up(count - 1)]];
  if (op === "<=") return count === 3 ? [["<=", low]] : [["<", up(count - 1)]];
  return [[op, low]];
}

function satisfies(version, range) {
  if (typeof range !== "string") return null;
  const alternatives = range.split("||").map((alternative) => alternative.trim().replace(/(\^|~|[<>]=?|=)\s+/g, "$1").split(/\s+/).map(bounds));
  if (alternatives.some((items) => items.some((item) => item === null))) return null;
  const have = numbers(version);
  return alternatives.some((items) => items.every((item) => item.every(([op, at]) => TESTS[op](compare(have, at)))));
}

function rootOf(given) {
  if (typeof given !== "string" || given === "" || /[\0-\x1f]/.test(given) || given.split("/").includes("..")) throw new Refusal("bad-arguments", "root");
  const root = given.startsWith("~/") ? path.join(os.homedir(), given.slice(2)) : given;
  if (!path.isAbsolute(root)) throw new Refusal("bad-arguments", "root");
  return root;
}

function filesOf(parts) {
  const found = new Map();
  for (const part of parts) {
    const match = PART.exec(part);
    if (!match || !FILES.includes(match[1])) throw new Refusal("bad-arguments", "part");
    const list = found.get(match[1]) || [];
    const index = Number(match[2]);
    if (index >= parts.length || list[index] !== undefined) throw new Refusal("bad-arguments", "part");
    list[index] = match[3];
    found.set(match[1], list);
  }
  const files = new Map();
  for (const name of FILES) {
    const list = found.get(name);
    if (!list) throw new Refusal("bad-arguments", `missing ${name}`);
    for (let index = 0; index < list.length; index++) if (list[index] === undefined) throw new Refusal("bad-arguments", `missing ${name}`);
    files.set(name, Buffer.from(list.join(""), "base64"));
  }
  return files;
}

function parse(files, name) {
  try {
    return JSON.parse(files.get(name).toString("utf8"));
  } catch {
    throw new Refusal("bad-arguments", name);
  }
}

function checkNode(files) {
  const lock = parse(files, "package-lock.json");
  const wanted = Object.keys(parse(files, "package.json").dependencies || {});
  for (const name of wanted) {
    const entry = lock.packages && lock.packages[`node_modules/${name}`];
    const range = entry && entry.engines && entry.engines.node;
    const met = satisfies(process.version, range);
    if (met === null) throw new Refusal("node-version", `cannot read the node range ${typeof range === "string" ? JSON.stringify(range) : "of " + name}`);
    if (!met) throw new Refusal("node-version");
  }
}

function check(dir, own) {
  const result = spawnSync(process.execPath, [path.join(dir, "host.mjs"), "version"], { encoding: "utf8", timeout: 60000 });
  try {
    const reply = JSON.parse(result.stdout);
    return result.status === 0 && reply.protocol === own.protocol && reply.version === own.version;
  } catch {
    return false;
  }
}

const random = () => crypto.randomBytes(6).toString("hex");

function moved(from, to) {
  try {
    fs.renameSync(from, to);
    return true;
  } catch (error) {
    if (error.code === "ENOTEMPTY" || error.code === "EEXIST" || error.code === "ENOENT") return false;
    throw error;
  }
}

function inode(dir) {
  try {
    return fs.statSync(dir).ino;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function place(made, final, own) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (moved(made, final)) return;
    const seen = inode(final);
    if (seen === null) continue;
    if (check(final, own)) return fs.rmSync(made, { recursive: true, force: true });
    const aside = path.join(path.dirname(final), `.${own.version}-${random()}`);
    if (moved(final, aside) && inode(aside) !== seen) moved(aside, final);
  }
  throw new Error(`could not place ${final}`);
}

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function running(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

const young = (at) => Number.isFinite(at) && Date.now() - at < STALE;

function look(dir) {
  const lock = readJson(path.join(dir, "lock"));
  const state = readJson(path.join(dir, "state.json"));
  const pid = lock && lock.pid;
  return { pid, fresh: young(lock && lock.at) || young(state && state.beat_at), version: state && state.pid === pid ? state.version : undefined };
}

async function inUse(root) {
  const hosts = path.join(root, "hosts");
  let names = [];
  try {
    names = fs.readdirSync(hosts);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const seen = names.map((name) => path.join(hosts, name)).map((dir) => ({ dir, now: look(dir) })).filter((host) => running(host.now.pid));
  if (seen.some((host) => !host.now.fresh)) await new Promise((done) => setTimeout(done, 2 * BEAT));
  const held = seen.map((host) => (host.now.fresh ? host.now : look(host.dir))).filter((now) => running(now.pid) && now.fresh);
  if (held.some((now) => typeof now.version !== "string")) return null;
  return new Set(held.map((now) => now.version));
}

async function prune(root, own) {
  const used = await inUse(root);
  const folder = path.join(root, "host");
  const entries = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const gone = (name) => fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  for (const entry of entries) {
    if (TEMPORARY.test(entry.name) && Date.now() - fs.statSync(path.join(folder, entry.name)).mtimeMs > HOUR) gone(entry.name);
  }
  if (!used) return;
  const others = entries
    .filter((entry) => VERSION.test(entry.name) && entry.name !== own.version)
    .map((entry) => {
      const found = readJson(path.join(folder, entry.name, "version.json"));
      return { name: entry.name, version: found && typeof found.version === "string" && VERSION.test(found.version) ? numbers(found.version) : null };
    })
    .sort((a, b) => (a.version && b.version ? compare(b.version, a.version) : a.version ? -1 : b.version ? 1 : 0));
  others.slice(2).filter((other) => !used.has(other.name)).forEach((other) => gone(other.name));
}

async function install(args) {
  const root = rootOf(args[0]);
  const files = filesOf(args.slice(1));
  const own = parse(files, "version.json");
  if (!Number.isInteger(own.protocol) || typeof own.version !== "string" || !VERSION.test(own.version)) throw new Refusal("bad-arguments", "version.json");
  checkNode(files);
  const folder = path.join(root, "host");
  fs.mkdirSync(folder, { recursive: true });
  const made = path.join(folder, `.${own.version}-${random()}`);
  fs.mkdirSync(made);
  try {
    for (const name of FILES) fs.writeFileSync(path.join(made, name), files.get(name));
    files.clear();
    const npm = spawnSync("npm", ["ci", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: made, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, timeout: NPM_TIMEOUT });
    if (npm.error || npm.status !== 0) throw new Refusal("npm", npm.error ? npm.error.message : npm.stderr || `exit ${npm.status}`);
    if (!check(made, own)) throw new Refusal("broken", "host.mjs version");
    place(made, path.join(folder, own.version), own);
  } catch (error) {
    fs.rmSync(made, { recursive: true, force: true });
    throw error;
  }
  try {
    await prune(root, own);
  } catch {}
  return { ok: true, version: own.version };
}

install(process.argv.slice(1))
  .catch((error) => (error instanceof Refusal ? { ok: false, error: error.error, reason: error.reason } : { ok: false, error: "failed", reason: String(error && error.message).slice(-REASON) }))
  .then((reply) => {
    fs.writeSync(1, `${JSON.stringify(reply)}\n`);
    process.exitCode = reply.ok ? 0 : 1;
  });
