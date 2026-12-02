import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARGUMENT_BYTES, HOST_FILES, INSTALL_POLL_MS, INSTALL_TIMEOUT_MS, INSTALL_WAIT_MS, REMOTE_ROOT, createInstaller, installText, partsOf } from "../mods/agent-chat/install.js";

const SOURCE = fileURLToPath(new URL("../mods/agent-chat/host/", import.meta.url));
const INSTALLER = readFileSync(join(SOURCE, "install.cjs"), "utf8");
const OWN = JSON.parse(readFileSync(join(SOURCE, "version.json"), "utf8"));
const NPM_ARGS = ["ci", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"];
const HOUR = 3600000;
const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const THIRD = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
const ROOT = "/Users/me/.config/herdr-app/agent-chat";
const MOD = "/Users/me/.config/herdr-app/mods/agent-chat/host";

const settle = async () => {
  for (let at = 0; at < 20; at += 1) await new Promise((resolve) => setImmediate(resolve));
};

function modIo({ reply = OWN, check, install, files = {} } = {}) {
  const io = { calls: [], reads: [] };
  io.read = async (path) => {
    io.reads.push(path);
    const name = path.slice(MOD.length + 1);
    if (name in files) return files[name];
    return readFileSync(join(SOURCE, name));
  };
  io.exec = async (command, args, options) => {
    io.calls.push({ command, args, options });
    if (args[1] === "version") return check ? check() : { code: 0, stdout: JSON.stringify({ ...reply, sdk: OWN.sdk, node: "v24.1.0" }), stderr: "" };
    return install ? install(args) : { code: 0, stdout: JSON.stringify({ ok: true, version: OWN.version }), stderr: "" };
  };
  return io;
}

const installerOf = (io) => createInstaller({ source: MOD, root: ROOT, exec: io.exec, read: io.read });

function filesFrom(args) {
  const found = new Map();
  for (const part of args.slice(3)) {
    const [name, index, data] = part.split(":");
    const list = found.get(name) ?? [];
    assert.equal(Number(index), list.length);
    list.push(data);
    found.set(name, list);
  }
  return new Map([...found].map(([name, list]) => [name, Buffer.from(list.join(""), "base64")]));
}

test("a host that reports the mod's own protocol and version is ready, and nothing is installed", async () => {
  const io = modIo();
  const outcome = await installerOf(io).ensure(null);
  assert.deepEqual(outcome, { ok: true, root: ROOT, host: `${ROOT}/host/${OWN.version}/host.mjs` });
  assert.deepEqual(io.calls, [{ command: "node", args: [`${ROOT}/host/${OWN.version}/host.mjs`, "version"], options: { on: null } }]);
});

test("a remote machine is checked through on with a home-relative host path, and installed under ~/", async () => {
  const io = modIo({ reply: { ...OWN, version: "0.9.0" } });
  const outcome = await installerOf(io).ensure("vps");
  assert.equal(REMOTE_ROOT, "~/.config/herdr-app/agent-chat");
  assert.deepEqual(outcome, { ok: true, root: REMOTE_ROOT, host: `.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs` });
  assert.deepEqual(io.calls[0], { command: "node", args: [`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "version"], options: { on: "vps" } });
  assert.equal(io.calls[1].args[2], "~/.config/herdr-app/agent-chat");
  assert.deepEqual(io.calls[1].options, { on: "vps", timeout: 300000 });
});

for (const [name, check] of [
  ["another host version", () => ({ code: 0, stdout: JSON.stringify({ ...OWN, version: "0.9.0" }), stderr: "" })],
  ["another protocol", () => ({ code: 0, stdout: JSON.stringify({ ...OWN, protocol: OWN.protocol + 1 }), stderr: "" })],
  ["no host there", () => ({ code: 1, stdout: "", stderr: "Cannot find module" })],
  ["a broken host", () => ({ code: 4, stdout: JSON.stringify({ error: "broken", reason: "sdk" }), stderr: "" })],
]) {
  test(`${name} makes the mod run the installer with the four files as base64 parts and a 300 s timeout`, async () => {
    const io = modIo({ check });
    const outcome = await installerOf(io).ensure(null);
    assert.equal(outcome.ok, true);
    assert.equal(io.calls.length, 2);
    const { command, args, options } = io.calls[1];
    assert.equal(command, "node");
    assert.equal(args[0], "-e");
    assert.equal(args[1], INSTALLER);
    assert.equal(args[2], ROOT);
    assert.deepEqual(options, { on: null, timeout: INSTALL_TIMEOUT_MS });
    assert.equal(INSTALL_TIMEOUT_MS, 300000);
    const files = filesFrom(args);
    assert.deepEqual([...files.keys()], HOST_FILES);
    assert.deepEqual(HOST_FILES, ["host.mjs", "version.json", "package.json", "package-lock.json"]);
    for (const file of HOST_FILES) assert.deepEqual(files.get(file), readFileSync(join(SOURCE, file)));
    for (const arg of args) assert.ok(Buffer.byteLength(arg) <= ARGUMENT_BYTES);
  });
}

test("each part is <file>:<index>:<base64> and at most the argument bound", () => {
  assert.equal(ARGUMENT_BYTES, 96 * 1024);
  const bytes = Buffer.alloc(3 * ARGUMENT_BYTES, 7);
  const parts = partsOf("host.mjs", bytes);
  assert.ok(parts.length >= 4);
  parts.forEach((part, index) => {
    assert.ok(part.startsWith(`host.mjs:${index}:`));
    assert.ok(Buffer.byteLength(part) <= ARGUMENT_BYTES);
  });
  assert.ok(Buffer.byteLength(parts[0]) > ARGUMENT_BYTES - 4);
  assert.deepEqual(Buffer.from(parts.map((part) => part.split(":")[2]).join(""), "base64"), bytes);
  assert.deepEqual(partsOf("package.json", new Uint8Array(0)), ["package.json:0:"]);
});

test("the check runs once per installer and machine, and concurrent callers share it", async () => {
  const io = modIo();
  const installer = installerOf(io);
  const [a, b] = await Promise.all([installer.ensure(null), installer.ensure("")]);
  assert.deepEqual(a, b);
  await installer.ensure(null);
  assert.equal(io.calls.length, 1);
  await installer.ensure("vps");
  await installer.ensure("vps");
  assert.equal(io.calls.length, 2);
  assert.equal(io.calls[1].options.on, "vps");
});

test("a failed check is tried again on the next ensure", async () => {
  let fail = true;
  const io = modIo({ check: () => (fail ? Promise.reject(new Error("spawn node ENOENT")) : { code: 0, stdout: JSON.stringify(OWN), stderr: "" }) });
  const installer = installerOf(io);
  assert.equal((await installer.ensure(null)).ok, false);
  fail = false;
  assert.equal((await installer.ensure(null)).ok, true);
  assert.equal(io.calls.length, 2);
});

test("install progress reaches every listener as a status the chat can draw", async () => {
  let finish;
  const io = modIo({ reply: { ...OWN, version: "0.9.0" }, install: () => new Promise((resolve) => (finish = resolve)) });
  const installer = installerOf(io);
  const seen = [];
  const later = [];
  const done = installer.ensure("vps", (status) => seen.push(status));
  await settle();
  installer.ensure("vps", (status) => later.push(status));
  assert.deepEqual(installer.status("vps"), { state: "installing" });
  finish({ code: 0, stdout: JSON.stringify({ ok: true, version: OWN.version }), stderr: "" });
  await done;
  assert.deepEqual(seen.map((status) => status.state), ["checking", "installing", "ready"]);
  assert.deepEqual(later.map((status) => status.state), ["installing", "ready"]);
  assert.deepEqual(installer.status("vps"), { state: "ready" });
  assert.equal(installer.status(null), null);
  for (const status of seen.slice(0, 2)) assert.equal(typeof installText(status, "vps"), "string");
  assert.equal(installText(seen[2], "vps"), null);
});

test("exec rejecting at the check fails with no-node and its reason", async () => {
  const io = modIo({ check: () => Promise.reject(new Error("node: not found")) });
  const installer = installerOf(io);
  const outcome = await installer.ensure("vps");
  assert.deepEqual(outcome, { ok: false, error: "no-node", reason: "node: not found" });
  assert.deepEqual(installer.status("vps"), { state: "failed", error: "no-node", reason: "node: not found" });
  assert.equal(typeof installText(installer.status("vps"), "vps"), "string");
  assert.equal(io.calls.length, 1);
});

test("the installer's error reaches the status", async () => {
  const io = modIo({ reply: { ...OWN, version: "0.9.0" }, install: () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "node-version" }), stderr: "" }) });
  const installer = installerOf(io);
  assert.deepEqual(await installer.ensure(null), { ok: false, error: "node-version", reason: null });
  assert.deepEqual(installer.status(null), { state: "failed", error: "node-version", reason: null });
  assert.equal(typeof installText(installer.status(null), null), "string");
});

for (const [name, install, reason] of [
  ["exec rejecting at the install", () => Promise.reject(new Error("timed out")), "timed out"],
  ["an installer that prints no reply", () => ({ code: 137, stdout: "", stderr: "killed" }), "killed"],
  ["an installer that reports another version", () => ({ code: 0, stdout: JSON.stringify({ ok: true, version: "0.9.0" }), stderr: "" }), null],
]) {
  test(`${name} fails with no-reply`, async () => {
    const io = modIo({ reply: { ...OWN, version: "0.9.0" }, install });
    const installer = installerOf(io);
    assert.deepEqual(await installer.ensure(null), { ok: false, error: "no-reply", reason });
    assert.equal(installer.status(null).state, "failed");
  });
}

test("a version.json the mod cannot read fails with unreadable and runs nothing", async () => {
  const io = modIo({ files: { "version.json": Buffer.from("{") } });
  assert.deepEqual(await installerOf(io).ensure(null), { ok: false, error: "unreadable", reason: "version.json" });
  assert.equal(io.calls.length, 0);
});

test("the mod reads only its four host files and the installer", async () => {
  const io = modIo({ reply: { ...OWN, version: "0.9.0" } });
  await installerOf(io).ensure(null);
  assert.deepEqual(new Set(io.reads), new Set([...HOST_FILES, "install.cjs"].map((name) => `${MOD}/${name}`)));
});

function machine(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "agent-chat-install-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  const bin = join(base, "bin");
  const log = join(base, "npm.log");
  mkdirSync(home);
  mkdirSync(bin);
  return { base, home, bin, log, root: join(home, ".config", "herdr-app", "agent-chat") };
}

function stubNpm(ctx) {
  const path = join(ctx.bin, "npm");
  writeFileSync(path, `#!${process.execPath}
const fs = require("fs");
fs.appendFileSync(${JSON.stringify(ctx.log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + "\\n");
if (process.env.FAKE_NPM === "fail") { process.stderr.write("npm ERR! network"); process.exit(1); }
if (process.env.FAKE_NPM !== "empty") fs.symlinkSync(${JSON.stringify(join(SOURCE, "node_modules"))}, "node_modules");
`);
  chmodSync(path, 0o755);
}

const npmCalls = (ctx) => (existsSync(ctx.log) ? readFileSync(ctx.log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

function runInstaller(ctx, { root = ctx.root, files = {}, env = {} } = {}) {
  const parts = HOST_FILES.flatMap((name) => partsOf(name, files[name] ?? readFileSync(join(SOURCE, name))));
  const result = spawnSync(process.execPath, ["-e", INSTALLER, root, ...parts], { env: { PATH: ctx.bin, HOME: ctx.home, ...env }, encoding: "utf8" });
  return { ...result, reply: JSON.parse(result.stdout) };
}

const hostFolder = (ctx) => join(ctx.root, "host");
const listing = (ctx) => readdirSync(hostFolder(ctx)).sort();

function placeVersion(ctx, version, { modules = true, mtime } = {}) {
  const dir = join(hostFolder(ctx), version);
  mkdirSync(dir, { recursive: true });
  for (const name of HOST_FILES) cpSync(join(SOURCE, name), join(dir, name));
  writeFileSync(join(dir, "version.json"), JSON.stringify({ ...OWN, version: version.startsWith(".") ? OWN.version : version }));
  if (modules) symlinkSync(join(SOURCE, "node_modules"), join(dir, "node_modules"));
  if (mtime) utimesSync(dir, mtime / 1000, mtime / 1000);
  return dir;
}

function placeHost(ctx, id, { pid, at = Date.now(), beat = Date.now(), version, statePid = pid }) {
  const dir = join(ctx.root, "hosts", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "lock"), JSON.stringify({ pid, at }));
  writeFileSync(join(dir, "state.json"), JSON.stringify({ protocol: OWN.protocol, version, pid: statePid, beat_at: beat }));
}

test("the installer writes the files, runs npm ci, checks the host and renames the folder to its version", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.equal(result.status, 0);
  assert.deepEqual(listing(ctx), [OWN.version]);
  for (const name of HOST_FILES) assert.deepEqual(readFileSync(join(hostFolder(ctx), OWN.version, name)), readFileSync(join(SOURCE, name)));
  const calls = npmCalls(ctx);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, NPM_ARGS);
  assert.match(calls[0].cwd, new RegExp(`^${hostFolder(ctx)}/\\.${OWN.version.replaceAll(".", "\\.")}-[0-9a-f]+$`));
  const version = spawnSync(process.execPath, [join(hostFolder(ctx), OWN.version, "host.mjs"), "version"], { encoding: "utf8" });
  assert.equal(JSON.parse(version.stdout).version, OWN.version);
});

test("the installer expands a leading ~/ in the root with the machine's home folder", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const result = runInstaller(ctx, { root: REMOTE_ROOT });
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(existsSync(join(ctx.home, ".config", "herdr-app", "agent-chat", "host", OWN.version, "host.mjs")));
  assert.ok(!existsSync(join(ctx.base, "~")));
});

test("a Node outside the SDK's engines range prints node-version and writes nothing", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const lock = JSON.parse(readFileSync(join(SOURCE, "package-lock.json"), "utf8"));
  lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].engines.node = ">=999.0.0";
  const result = runInstaller(ctx, { files: { "package-lock.json": Buffer.from(JSON.stringify(lock)) } });
  assert.deepEqual(result.reply, { ok: false, error: "node-version" });
  assert.notEqual(result.status, 0);
  assert.ok(!existsSync(ctx.root));
  assert.deepEqual(npmCalls(ctx), []);
});

test("a Node inside the SDK's engines range passes the check", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const lock = JSON.parse(readFileSync(join(SOURCE, "package-lock.json"), "utf8"));
  assert.equal(lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].engines.node, ">=18.14.0");
  lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].engines.node = `>= 18.14.0 <${process.versions.node.split(".")[0] - 0 + 1}`;
  const result = runInstaller(ctx, { files: { "package-lock.json": Buffer.from(JSON.stringify(lock)) } });
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
});

for (const [name, env, error] of [
  ["npm failing", { FAKE_NPM: "fail" }, "npm"],
  ["npm missing from PATH", null, "npm"],
  ["a host that does not report its version after npm ci", { FAKE_NPM: "empty" }, "broken"],
]) {
  test(`${name} fails with ${error} and leaves no folder behind`, (t) => {
    const ctx = machine(t);
    if (env) stubNpm(ctx);
    const result = runInstaller(ctx, { env: env ?? {} });
    assert.equal(result.reply.ok, false);
    assert.equal(result.reply.error, error);
    assert.deepEqual(listing(ctx), []);
  });
}

for (const [name, mutate] of [
  ["a relative root", (args) => (args.root = "relative/agent-chat")],
  ["a missing file", (args) => (args.drop = "package.json")],
  ["an unknown file", (args) => (args.extra = "other.js:0:QQ==")],
  ["a gap in a file's parts", (args) => (args.gap = true)],
  ["a root with a .. segment", (args) => (args.root = `${args.root}/../elsewhere`)],
  ["an empty root", (args) => (args.root = "")],
]) {
  test(`${name} prints bad-arguments`, (t) => {
    const ctx = machine(t);
    stubNpm(ctx);
    const args = { root: ctx.root };
    mutate(args);
    let parts = HOST_FILES.filter((file) => file !== args.drop).flatMap((file) => partsOf(file, readFileSync(join(SOURCE, file))));
    if (args.extra) parts.push(args.extra);
    if (args.gap) parts = parts.map((part) => part.replace(/^version\.json:0:/, "version.json:1:"));
    const result = spawnSync(process.execPath, ["-e", INSTALLER, args.root, ...parts], { env: { PATH: ctx.bin, HOME: ctx.home }, encoding: "utf8" });
    assert.equal(JSON.parse(result.stdout).error, "bad-arguments");
    assert.deepEqual(npmCalls(ctx), []);
  });
}

test("when another copy already installed the same version, the installer deletes its own folder and uses that one", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const theirs = placeVersion(ctx, OWN.version);
  writeFileSync(join(theirs, "theirs"), "");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(existsSync(join(theirs, "theirs")));
  assert.deepEqual(listing(ctx), [OWN.version]);
  assert.equal(npmCalls(ctx).length, 1);
});

test("an existing folder of the same version that fails its check is replaced by the new one", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const theirs = placeVersion(ctx, OWN.version, { modules: false });
  writeFileSync(join(theirs, "theirs"), "");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(!existsSync(join(theirs, "theirs")));
  assert.ok(existsSync(join(theirs, "node_modules")));
  const aside = listing(ctx).filter((name) => name !== OWN.version);
  assert.equal(aside.length, 1);
  assert.match(aside[0], new RegExp(`^\\.${OWN.version.replaceAll(".", "\\.")}-[0-9a-f]{12}$`));
  assert.ok(existsSync(join(hostFolder(ctx), aside[0], "theirs")));
});

test("pruning keeps the installer's version, the two newest others and every version a held lock names", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const old = Date.now() - 2 * HOUR;
  for (const version of ["0.1.0", "0.2.0", "0.3.0", "0.9.0", "0.10.0"]) placeVersion(ctx, version);
  placeVersion(ctx, `.0.9.0-aaaaaa`, { mtime: old });
  placeVersion(ctx, `.0.9.0-bbbbbb`);
  mkdirSync(join(hostFolder(ctx), "notes"));
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  placeHost(ctx, ID, { pid: process.pid, version: "0.1.0" });
  placeHost(ctx, OTHER, { pid: dead, version: "0.2.0" });
  placeHost(ctx, THIRD, { pid: process.pid, at: old, beat: old, version: "0.3.0" });
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.deepEqual(listing(ctx), [".0.9.0-bbbbbb", "0.1.0", "0.10.0", "0.9.0", OWN.version, "notes"].sort());
});

test("pruning deletes no version while a held host's state.json names none", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  for (const version of ["0.1.0", "0.2.0", "0.3.0"]) placeVersion(ctx, version);
  placeHost(ctx, ID, { pid: process.pid, version: undefined });
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.deepEqual(listing(ctx), ["0.1.0", "0.2.0", "0.3.0", OWN.version]);
});

test("pruning counts no version from a held host whose state.json is from another run", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  for (const version of ["0.1.0", "0.2.0", "0.3.0"]) placeVersion(ctx, version);
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  placeHost(ctx, ID, { pid: process.pid, statePid: dead, version: "0.3.0" });
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.deepEqual(listing(ctx), ["0.1.0", "0.2.0", "0.3.0", OWN.version]);
});

test("pruning deletes a temporary folder older than one hour and keeps a fresh one", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  placeVersion(ctx, ".0.9.0-aaaaaa", { mtime: Date.now() - 2 * HOUR });
  placeVersion(ctx, ".0.9.0-bbbbbb");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.deepEqual(listing(ctx), [".0.9.0-bbbbbb", OWN.version]);
});

test("a version folder whose version.json cannot be read counts as the oldest", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  for (const version of ["0.1.0", "0.2.0", "0.9.0"]) placeVersion(ctx, version);
  writeFileSync(join(hostFolder(ctx), "0.9.0", "version.json"), "{");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.deepEqual(listing(ctx), ["0.1.0", "0.2.0", OWN.version]);
});

test("a prune that cannot complete leaves the install ok", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  mkdirSync(ctx.root, { recursive: true });
  writeFileSync(join(ctx.root, "hosts"), "");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(existsSync(join(hostFolder(ctx), OWN.version, "host.mjs")));
});

test("an error outside the named ones prints failed with a reason and exits 1", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  writeFileSync(join(ctx.base, "file"), "");
  const result = runInstaller(ctx, { root: join(ctx.base, "file", "agent-chat") });
  assert.equal(result.reply.ok, false);
  assert.equal(result.reply.error, "failed");
  assert.equal(typeof result.reply.reason, "string");
  assert.equal(result.status, 1);
});

test("two installers that find a broken folder of their version both succeed", async (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const theirs = placeVersion(ctx, OWN.version, { modules: false });
  const parts = HOST_FILES.flatMap((name) => partsOf(name, readFileSync(join(SOURCE, name))));
  const once = () =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ["-e", INSTALLER, ctx.root, ...parts], { env: { PATH: ctx.bin, HOME: ctx.home } });
      let out = "";
      child.stdout.on("data", (data) => (out += data));
      child.on("close", (code) => resolve({ code, reply: JSON.parse(out) }));
    });
  const results = await Promise.all([once(), once()]);
  for (const result of results) assert.deepEqual(result, { code: 0, reply: { ok: true, version: OWN.version } });
  const version = spawnSync(process.execPath, [join(theirs, "host.mjs"), "version"], { encoding: "utf8" });
  assert.equal(JSON.parse(version.stdout).version, OWN.version);
});

const major = Number(process.versions.node.split(".")[0]);
const minor = Number(process.versions.node.split(".")[1]);

for (const range of [`^${major}.0.0 || >=${major + 1}`, "^18.17.0 || >=20", `~${major}.${minor}`, `${major}.x`, `${major}`, "*", `>=${major - 1}.x <${major + 1}.x`]) {
  test(`the engines range ${range} is met on this Node`, (t) => {
    const ctx = machine(t);
    stubNpm(ctx);
    assert.deepEqual(runInstaller(ctx, { files: engines(range) }).reply, { ok: true, version: OWN.version });
  });
}

for (const range of ["^999.0.0", `~${major - 1}.0`, `${major - 1}.x`, `<${major}`]) {
  test(`the engines range ${range} is not met on this Node`, (t) => {
    const ctx = machine(t);
    stubNpm(ctx);
    assert.deepEqual(runInstaller(ctx, { files: engines(range) }).reply, { ok: false, error: "node-version" });
  });
}

test("an engines range the installer cannot read fails node-version with a reason that names it", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const result = runInstaller(ctx, { files: engines("18.0.0 - 99.0.0") });
  assert.equal(result.reply.ok, false);
  assert.equal(result.reply.error, "node-version");
  assert.ok(result.reply.reason.includes("18.0.0 - 99.0.0"));
  assert.ok(!existsSync(ctx.root));
});

function engines(range) {
  const lock = JSON.parse(readFileSync(join(SOURCE, "package-lock.json"), "utf8"));
  lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].engines.node = range;
  return { "package-lock.json": Buffer.from(JSON.stringify(lock)) };
}

test("an installer reply with an error and a reason reaches the status as is", async () => {
  const io = modIo({ reply: { ...OWN, version: "0.9.0" }, install: () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "npm", reason: "x" }), stderr: "" }) });
  const installer = installerOf(io);
  assert.deepEqual(await installer.ensure(null), { ok: false, error: "npm", reason: "x" });
  assert.deepEqual(installer.status(null), { state: "failed", error: "npm", reason: "x" });
});

test("a run that throws after the version read fails with failed", async () => {
  const install = () => ({ code: 1, stdout: "", get stderr() { throw new Error("reply broke"); } });
  const io = modIo({ reply: { ...OWN, version: "0.9.0" }, install });
  const installer = installerOf(io);
  const outcome = await installer.ensure(null);
  assert.deepEqual(outcome, { ok: false, error: "failed", reason: "reply broke" });
  assert.deepEqual(installer.status(null), { state: "failed", error: "failed", reason: "reply broke" });
});

test("the text for each status differs, and a failure's text names its reason and the machine", () => {
  const failures = [
    { state: "failed", error: "no-node", reason: "spawn node ENOENT" },
    { state: "failed", error: "node-version", reason: "cannot read the range" },
    { state: "failed", error: "npm", reason: "npm ERR! network" },
  ];
  for (const status of failures) {
    const text = installText(status, "vps");
    assert.ok(text.includes(status.reason));
    assert.ok(text.includes("vps"));
  }
  const texts = [{ state: "checking" }, { state: "installing" }, { state: "failed", error: "node-version", reason: null }, { state: "failed", error: "timeout", reason: null }, ...failures].map((status) => installText(status, "vps"));
  assert.equal(new Set(texts).size, texts.length);
});

function actingHost(ctx, act) {
  const dir = placeVersion(ctx, OWN.version, { modules: false });
  writeFileSync(join(dir, "theirs"), "");
  writeFileSync(join(dir, "host.mjs"), `import { cpSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
const final = ${JSON.stringify(dir)};
const source = ${JSON.stringify(SOURCE)};
renameSync(final, ${JSON.stringify(join(hostFolder(ctx), "side"))});
if (${JSON.stringify(act)} === "replace") {
  cpSync(source, final, { recursive: true, filter: (path) => !path.includes("node_modules") });
  symlinkSync(source + "node_modules", final + "/node_modules");
  writeFileSync(final + "/marker", "");
}
process.exit(1);
`);
  return dir;
}

test("a folder that another installer replaces after the check is renamed back and used", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const final = actingHost(ctx, "replace");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(existsSync(join(final, "marker")));
  assert.deepEqual(listing(ctx), [OWN.version, "side"]);
  assert.ok(existsSync(join(hostFolder(ctx), "side", "theirs")));
});

test("a folder that another installer moves away after the check gives way to the installer's own", (t) => {
  const ctx = machine(t);
  stubNpm(ctx);
  const final = actingHost(ctx, "move");
  const result = runInstaller(ctx);
  assert.deepEqual(result.reply, { ok: true, version: OWN.version });
  assert.ok(!existsSync(join(final, "marker")));
  assert.ok(!existsSync(join(final, "theirs")));
  assert.deepEqual(readFileSync(join(final, "host.mjs")), readFileSync(join(SOURCE, "host.mjs")));
  assert.deepEqual(listing(ctx), [OWN.version, "side"]);
});

test("version.json's sdk is the exact SDK pin of package.json and package-lock.json", () => {
  const pin = JSON.parse(readFileSync(join(SOURCE, "package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"];
  const lock = JSON.parse(readFileSync(join(SOURCE, "package-lock.json"), "utf8"));
  assert.match(OWN.sdk, /^\d+\.\d+\.\d+$/);
  assert.equal(pin, OWN.sdk);
  assert.equal(lock.packages[""].dependencies["@anthropic-ai/claude-agent-sdk"], OWN.sdk);
  assert.equal(lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].version, OWN.sdk);
});

test("a listener that throws stops neither the other listeners nor the check", async () => {
  const io = modIo();
  const installer = installerOf(io);
  const heard = [];
  const first = installer.ensure("vps", (status) => {
    if (status.state !== "checking") throw new Error("closed copy");
  });
  installer.ensure("vps", (status) => heard.push(status.state));
  assert.deepEqual(await first, { ok: true, root: REMOTE_ROOT, host: `${REMOTE_ROOT.slice(2)}/host/${OWN.version}/host.mjs` });
  assert.deepEqual(heard, ["checking", "ready"]);
});

const never = () => new Promise(() => {});
const placedHost = () => {
  const host = { placed: false };
  host.check = () => (host.placed ? { code: 0, stdout: JSON.stringify(OWN), stderr: "" } : { code: 1, stdout: "", stderr: "Cannot find module" });
  host.install = () => {
    host.placed = true;
    return never();
  };
  return host;
};
const READY = { ok: true, root: ROOT, host: `${ROOT}/host/${OWN.version}/host.mjs` };

async function outcomeOf(promise) {
  const pending = Symbol("pending");
  let left = 200;
  const ticks = async () => {
    while (left-- > 0) await new Promise((resolve) => setImmediate(resolve));
    return pending;
  };
  const outcome = await Promise.race([promise, ticks()]);
  left = 0;
  return outcome === pending ? "pending" : outcome;
}

test("a pane that joins an install whose reply never comes, such as one a closed copy started, moves on once the host answers its version check", async () => {
  const host = placedHost();
  const io = modIo({ check: host.check, install: host.install });
  const installer = installerOf(io);
  const first = installer.ensure(null, () => {}, never);
  await settle();
  assert.equal(installer.status(null).state, "installing");
  assert.equal(host.placed, true, "the installer ran and placed the host");
  const seen = [];
  const sleeps = [];
  const second = installer.ensure(null, (status) => seen.push(status.state), async (ms) => {
    sleeps.push(ms);
  });
  assert.deepEqual(await outcomeOf(second), READY);
  assert.deepEqual(await outcomeOf(first), READY, "the closed copy's waiters get the same outcome");
  assert.deepEqual(seen, ["installing", "ready"]);
  assert.deepEqual(sleeps, [INSTALL_POLL_MS]);
  assert.deepEqual(installer.status(null), { state: "ready" });
});

test("the wait checks the version only while the installer runs, not while the first check runs", async () => {
  const io = modIo({ check: never });
  const installer = installerOf(io);
  const sleeps = [];
  const done = installer.ensure("vps", () => {}, async (ms) => {
    sleeps.push(ms);
    await settle();
  });
  while (sleeps.length < 5) await settle();
  assert.equal(io.calls.length, 1, "only the first check ran");
  assert.equal(installer.status("vps").state, "checking");
  assert.equal(await outcomeOf(done), "pending");
});

test("an install that neither replies nor places the host fails with timeout after the wait, and the next ensure checks again", async () => {
  const io = modIo({ check: () => ({ code: 1, stdout: "", stderr: "Cannot find module" }), install: never });
  const installer = installerOf(io);
  const sleeps = [];
  const statuses = [];
  const outcome = await installer.ensure(null, (status) => statuses.push(status), async (ms) => {
    sleeps.push(ms);
  });
  assert.deepEqual(outcome, { ok: false, error: "timeout", reason: null });
  assert.deepEqual(statuses.at(-1), { state: "failed", error: "timeout", reason: null });
  assert.equal(sleeps.reduce((sum, ms) => sum + ms, 0), INSTALL_WAIT_MS);
  assert.ok(INSTALL_WAIT_MS > INSTALL_TIMEOUT_MS + 30000, "the wait outlasts the check's and the installer's own exec timeouts");
  assert.equal(typeof installText(statuses.at(-1), null), "string");
  const calls = io.calls.length;
  installer.ensure(null);
  await settle();
  assert.equal(io.calls[calls]?.args[1], "version", "a timed-out machine is checked again");
});

test("a reply that comes after the wait already settled changes nothing", async () => {
  let reply;
  const host = placedHost();
  const io = modIo({ check: host.check, install: () => ((host.placed = true), new Promise((resolve) => (reply = resolve))) });
  const installer = installerOf(io);
  const statuses = [];
  const outcome = await installer.ensure(null, (status) => statuses.push(status.state), async () => {});
  assert.deepEqual(outcome, READY);
  reply({ code: 1, stdout: JSON.stringify({ ok: false, error: "npm", reason: "late" }), stderr: "" });
  await settle();
  assert.deepEqual(installer.status(null), { state: "ready" });
  assert.deepEqual(statuses, ["checking", "installing", "ready"]);
});

test("an ensure with no sleep runs no version poll while the install stays installing", async () => {
  const host = placedHost();
  const io = modIo({ check: host.check, install: host.install });
  const installer = installerOf(io);
  const done = installer.ensure(null, () => {});
  await settle();
  assert.equal(installer.status(null).state, "installing");
  const versions = () => io.calls.filter((call) => call.args[1] === "version").length;
  assert.equal(versions(), 1);
  for (let n = 0; n < 20; n += 1) await settle();
  assert.equal(versions(), 1, "no poll checks the version");
  assert.equal(installer.status(null).state, "installing");
  assert.equal(await outcomeOf(done), "pending");
});
