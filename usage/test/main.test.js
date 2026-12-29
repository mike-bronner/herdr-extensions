import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `
const make = () => {
  const node = { id: null, calls: [], kids: [] };
  const el = new Proxy(node, {
    get: (t, k) => {
      if (k === "node") return node;
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "id") node.id = args[0];
        if (k === "child") node.kids.push(args[0]?.node ?? String(args[0]));
        if (k === "children") for (const kid of args[0]) node.kids.push(kid?.node ?? String(kid));
        node.calls.push([k, ...args]);
        return el;
      };
    },
  });
  return el;
};`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { const el = make(); el.icon(path); return el; };
    const builder = (ops) => { const b = { ops }; for (const k of ["move_to", "line_to", "add_polygon", "close", "dash_array"]) b[k] = (...a) => { ops.push([k, ...a]); return b; }; b.build = () => ({ ops }); return b; };
    export const PathBuilder = { stroke: (width) => builder([["stroke", width]]), fill: () => builder([["fill"]]) };`,
  "gpui-base": `${element} export const v_flex = () => make(); export const h_flex = () => make(); export const ScrollHandle = { new: () => globalThis.host.scrollHandle() };`,
  herdr: ["exec", "readTextFile", "writeTextFile", "home", "appHome", "machines", "checking", "settings", "theme", "window", "run", "layout", "props", "shared", "setShared", "nextCommand", "openOverlay", "closeOverlay"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  const found = await next(specifier, context);
  const instance = context.parentURL?.startsWith("file:") ? new URL(context.parentURL).search : "";
  if (instance && specifier.startsWith(".") && found.url.startsWith("file:")) return { ...found, url: found.url.split("?")[0] + instance };
  return found;
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: Usage, ABSENT_MS } = await import("../mods/usage/main.js");
const { REFRESH_MS, TICK_MS, PROBE_TIMEOUT_MS, clock, heat, since } = await import("../mods/usage/usage.js");
const { live } = await import("../mods/usage/window.js");
const { machineNotice } = await import("../mods/usage/accounts.js");
const other = {
  Usage: (await import("../mods/usage/main.js?instance=other")).default,
  live: (await import("../mods/usage/window.js?instance=other")).live,
  saved: await import("../mods/usage/saved.js?instance=other"),
  history: await import("../mods/usage/history.js?instance=other"),
};
const { reset: resetHistory, history, dayOf, FRESH_MS } = await import("../mods/usage/history.js");
const { noticeText } = await import("../mods/usage/projects.js");
const savedMod = await import("../mods/usage/saved.js");
const FOLDER = "/home/m/.cache/herdr-usage";
const SAVED_FILE = `${FOLDER}/saved.json`;

const SCRIPT = "#!/bin/sh\necho probe\n";
const START = Date.parse("2026-11-29T12:00:00Z");

const tagged = (overrides, base) => {
  const tag = overrides.folder ?? overrides.label;
  return tag ? `${tag.replace(/\W/g, "").toLowerCase()}@example.com` : base;
};

const claude = (overrides = {}) => ({
  agent: "claude",
  name: ".claude",
  folder: "/Users/m/.claude",
  label: "Acme Inc",
  email: tagged(overrides, "m@example.com"),
  organization: "Acme Inc",
  plan: "Max (20x)",
  planType: "max",
  usage: {
    ok: true,
    limits: [
      { kind: "session", model: null, usedPercent: 42.5, resetsAt: new Date(START + 3 * 3600_000).toISOString(), severity: "normal", active: true },
      { kind: "weekly_all", model: null, usedPercent: 86, resetsAt: new Date(2026, 11, 2, 9, 0).toISOString(), severity: "warning", active: true },
      { kind: "weekly_scoped", model: "Sonnet", usedPercent: 3, resetsAt: null, severity: "normal", active: false },
    ],
    credits: {
      enabled: true,
      usedPercent: 4,
      used: { amountMinor: 1250, currency: "USD", exponent: 2 },
      limit: { amountMinor: 30000, currency: "USD", exponent: 2 },
      balance: null,
      autoReload: true,
      canPurchase: true,
      disabledReason: null,
      severity: "normal",
    },
  },
  ...overrides,
});

const codex = (overrides = {}) => ({
  agent: "codex",
  name: ".codex",
  folder: "/Users/m/.codex",
  label: "coder",
  email: tagged(overrides, "coder@example.com"),
  organization: null,
  plan: "Pro",
  usage: {
    ok: true,
    limitReached: false,
    limits: [
      { kind: "primary", name: null, usedPercent: 12.5, windowSeconds: 18000, resetsAt: new Date(START + 2 * 3600_000).toISOString() },
      { kind: "secondary", name: null, usedPercent: 91, windowSeconds: 604800, resetsAt: new Date(2026, 11, 2, 9, 0).toISOString() },
      { kind: "primary", name: "code_review", usedPercent: 5, windowSeconds: 604800, resetsAt: null },
      { kind: "primary", name: "GPT-5-Codex-Spark", usedPercent: 60, windowSeconds: 18000, resetsAt: new Date(START + 30 * 60_000).toISOString() },
    ],
    credits: { hasCredits: true, unlimited: false, balance: "12.50" },
  },
  ...overrides,
});

const opencode = (overrides = {}) => ({
  agent: "opencode",
  name: "opencode",
  folder: "opencode/ab12cd34",
  label: "Acme Go",
  email: "go@example.com",
  organization: "Acme Go",
  keyId: "ab12cd34",
  plan: "Go",
  planType: "go",
  usage: {
    ok: true,
    limits: [
      { kind: "rolling", usedPercent: 30, resetsAt: new Date(START + 2 * 3600_000).toISOString() },
      { kind: "weekly", usedPercent: 64, resetsAt: new Date(2026, 11, 2, 9, 0).toISOString() },
      { kind: "monthly", usedPercent: 50, resetsAt: new Date(2026, 11, 20).toISOString() },
    ],
  },
  ...overrides,
});

const cursor = (overrides = {}) => ({
  agent: "cursor",
  name: "cursor",
  folder: "cursor/cd34ef56",
  label: "Cursor",
  email: null,
  organization: null,
  keyId: "cd34ef56",
  plan: "Pro",
  planType: "pro",
  usage: { ok: true, limits: [
    { kind: "plan", usedPercent: 42.5, resetsAt: new Date(2026, 11, 29, 12, 30).toISOString() },
    { kind: "api", usedPercent: 7, resetsAt: new Date(2026, 11, 29, 12, 30).toISOString() },
  ] },
  ...overrides,
});

const copilot = (overrides = {}) => ({
  agent: "copilot",
  name: "copilot",
  folder: "copilot/ab12cd34",
  label: "octo-cat",
  email: null,
  organization: null,
  keyId: "ab12cd34",
  plan: "Business",
  planType: "business",
  usage: { ok: true, limits: [{ kind: "ai_credits", usedPercent: 62.5, resetsAt: new Date(2026, 11, 20).toISOString() }], credits: null },
  ...overrides,
});

const grok = (overrides = {}) => ({
  agent: "grok",
  name: "grok",
  folder: "/Users/m/.grok",
  label: "grok",
  email: "grok@example.com",
  organization: null,
  keyId: "aa11bb22",
  plan: "SuperGrok",
  planType: "supergrok",
  usage: { ok: true, limits: [{ kind: "weekly", usedPercent: 41.5, resetsAt: new Date(2026, 11, 2, 9, 0).toISOString() }] },
  ...overrides,
});

const SCANNER = "print('scan')\n";
const FOUND = { claude: { status: "found", files: 1, older: false }, codex: { status: "none", files: 0 }, opencode: { status: "none" } };
const scanned = (rows, time = [], extra = {}) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 4, ok: true, host: "box", since: "2026-09-01", complete: true, agents: FOUND, homes: [], rows, time, stats: { filesRead: 1, bytesRead: 1, pending: 0, ms: 5 }, ...extra }) });
const answer = (accounts) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 1, machine: { host: "box", os: "Darwin" }, generatedAt: "x", accounts }) });

let disk, writes, savesFail, unpaired, cut, cutCalls, scans, scanReplies, now, listed, calls, replies, store, isChecking, visible, realNow, look, colors, tree, resized, given, sharedStore, sharedWrites, overlays, commands, scrolled, area, sharedValues;

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  realNow = Date.now;
  now = START;
  Date.now = () => now;
  listed = [{ name: null, layout: "ready" }];
  calls = [];
  replies = {};
  store = new Map();
  isChecking = false;
  visible = true;
  look = { zoom: 1 };
  colors = {};
  tree = sidebar("usage");
  resized = [];
  given = {};
  sharedStore = new Map();
  sharedWrites = [];
  overlays = [];
  commands = [];
  scrolled = [];
  area = { y: 0, h: 0, c: 0 };
  sharedValues = [];
  scans = [];
  scanReplies = {};
  resetHistory();
  other.history.reset();
  for (const mod of [savedMod, other.saved]) clearSaved(mod);
  disk = new Map();
  writes = [];
  savesFail = null;
  unpaired = [];
  cut = false;
  cutCalls = [];
  live.copies.clear();
  live.windows.clear();
  other.live.copies.clear();
  other.live.windows.clear();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.host = {
    exec: (command, args, options) => {
      if (cut) {
        cutCalls.push(["exec", args?.[2]]);
        return Promise.reject(new Error("closed"));
      }
      if (args?.[2] === "usage-save") return Promise.resolve(saveStub(args.slice(3)));
      if (args?.[2] === "scan") {
        scans.push({ command, args, options });
        const reply = scanReplies[options?.on ?? ""] ?? scanned([]);
        return typeof reply === "function" ? reply() : Promise.resolve(reply);
      }
      calls.push({ command, args, options });
      const reply = replies[options?.on ?? ""] ?? answer([claude()]);
      return typeof reply === "function" ? reply() : Promise.resolve(reply);
    },
    readTextFile: async (path) => (path === "/home/m/.config/herdr-app/mods/usage/probe.sh" ? SCRIPT : path === "/home/m/.config/herdr-app/mods/usage/scan.py" ? SCANNER : disk.get(path) ?? null),
    writeTextFile: async (path, text, expected) => {
      if (cut) {
        cutCalls.push(["writeTextFile", path]);
        throw new Error("closed");
      }
      if ((disk.get(path) ?? null) !== expected) throw new Error("stale snapshot");
      writes.push(path);
      disk.set(path, text);
      return null;
    },
    home: () => "/home/m",
    appHome: () => "/home/m/.config/herdr-app",
    machines: () => listed,
    checking: () => isChecking,
    settings: () => look,
    theme: () => colors,
    window: () => ({ visible }),
    run: (name, args) => { resized.push({ name, args }); return null; },
    layout: () => tree,
    props: () => given,
    shared: (key) => sharedStore.get(key),
    setShared: (key, value) => { if (cut) cutCalls.push(["setShared", key]); sharedWrites.push(key); sharedValues.push(JSON.stringify([key, value])); sharedStore.set(key, value); },
    nextCommand: () => new Promise((resolve) => commands.push(resolve)),
    openOverlay: (spec) => { overlays.push(spec); return `overlay-${overlays.length}`; },
    closeOverlay: (id) => { overlays.push({ closed: id }); return null; },
    scrollHandle: () => ({
      scroll_to_item: (i) => scrolled.push(i),
      offset: () => ({ x: 0, y: area.y }),
      viewport_size: () => ({ width: 0, height: area.h }),
      content_size: () => ({ width: 0, height: area.c }),
    }),
  };
});

afterEach(async () => {
  await savedMod.settled();
  await other.saved.settled();
  assert.deepEqual(unpaired, [], "saved.json named a history read whose file was not there");
  Date.now = realNow;
  delete globalThis.window;
});

function clearSaved(mod) {
  mod.saved.limits = Object.create(null);
  mod.saved.blocks = Object.create(null);
  mod.saved.own = null;
  mod.saved.written = 0;
  mod.restored.clear();
  mod.onDisk.clear();
}

function saveStub([folder, draft, path]) {
  if (folder !== FOLDER) return { code: 1, stdout: "", stderr: "wrong folder" };
  if (draft === undefined) return { code: 0, stdout: "", stderr: "" };
  if (path === undefined) {
    disk.delete(draft);
    return { code: 0, stdout: "", stderr: "" };
  }
  if (savesFail && savesFail(path)) {
    disk.delete(draft);
    return { code: 1, stdout: "", stderr: "no room" };
  }
  if (!disk.has(draft)) return { code: 1, stdout: "", stderr: "no draft" };
  disk.set(path, disk.get(draft));
  disk.delete(draft);
  if (path === SAVED_FILE) {
    for (const [key, st] of Object.entries(JSON.parse(disk.get(path)).history)) {
      const file = disk.get(`${FOLDER}/${savedMod.resultName(key)}`);
      let read = null;
      try {
        read = JSON.parse(file).read;
      } catch {
        read = null;
      }
      if (st.read !== null && (read === null || read < st.read)) unpaired.push({ key, read: st.read });
    }
  }
  return { code: 0, stdout: "", stderr: "" };
}

const savedFile = () => JSON.parse(disk.get(SAVED_FILE));
const flushed = async (cx) => {
  await savedMod.settled();
  await other.saved.settled();
  if (cx) await cx.settle();
};

function sidebar(id) {
  return {
    id: "root", type: "row", children: [
      { id: "sidebar-lists", type: "column", children: [
        { id: "agents", type: "block", content: { mod: "agents" } },
        { id, type: "block", content: { mod: "usage" }, size: { px: 70 } },
      ] },
      { id: "main", type: "block", content: { tab: "active" } },
    ],
  };
}

function context() {
  const cx = {
    timers: [],
    later: [],
    tasks: [],
    notified: 0,
    notify() { cx.notified++; },
    spawn(body) { cx.tasks.push(body(cx)); },
    timer: { every: (ms, handler) => { cx.timers.push({ ms, handler }); }, after: (ms, handler) => { cx.later.push({ ms, handler }); } },
    stopped: 0,
    stop_propagation() { cx.stopped++; },
    handles: [],
    focus_handle() {
      const h = { focused: false, focus() { for (const x of cx.handles) x.focused = false; h.focused = true; }, is_focused: () => h.focused };
      cx.handles.push(h);
      return h;
    },
  };
  cx.settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  return cx;
}

async function start({ expanded = true } = {}) {
  if (expanded && !store.has("view")) store.set("view", JSON.stringify({ expanded: true }));
  const view = new Usage();
  const cx = context();
  view.init({}, cx);
  await cx.settle();
  return { view, cx };
}

const flat = (node) => (typeof node === "string" ? [node] : node.kids.flatMap(flat));
const shown = (view) => flat(view.render().node).join("\n");
function find(node, id) {
  if (typeof node === "string") return null;
  if (node.id === id) return node;
  for (const kid of node.kids) {
    const hit = find(kid, id);
    if (hit) return hit;
  }
  return null;
}
const byId = (view, id) => find(view.render().node, id);
const call = (node, name) => node.calls.find(([k]) => k === name);

test("during herdr-app check the mod starts no timer and runs no probe", async () => {
  isChecking = true;
  const { cx } = await start();
  assert.equal(cx.timers.length, 0);
  assert.equal(calls.length, 0);
});

test("the probe's text goes to /bin/sh on its own argument, with a timeout, and nothing else", async () => {
  await start();
  assert.deepEqual(calls, [{ command: "/bin/sh", args: ["-c", SCRIPT, "probe"], options: { on: null, timeout: PROBE_TIMEOUT_MS } }]);
});

test("every Claude figure shows: limits, resets, per-model weekly, credits and the plan", async () => {
  const { view } = await start();
  const lines = shown(view).split("\n");
  for (const want of ["Usage", "Acme Inc", "Max (20x)", "5-hour", "43%", "in 3h 0m", "Weekly", "86%", "Wed 9am", "Sonnet", "3%", "not started", "Credits", "4%", "$12.50 used of $300.00 · auto-reload on"]) {
    assert.ok(lines.includes(want), `${want} is missing from ${JSON.stringify(lines)}`);
  }
  assert.deepEqual(call(byId(view, "usage-local:a0-head"), "tooltip"), ["tooltip", "m@example.com"]);
  assert.deepEqual(byId(view, "usage-local:a0-credits-detail").kids, ["$12.50 used of $300.00 · auto-reload on"]);
});

test("credits that are off say so, with the reason", async () => {
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: { ...claude().usage.credits, enabled: false, disabledReason: "out_of_credits" } } })]);
  const { view } = await start();
  assert.match(shown(view), /off · out of credits/);
});

test("cards have no machine headings: each card names the machines its account is on", async () => {
  const one = await start();
  assert.deepEqual(flat(byId(one.view, "usage-local:a0-machines")), ["This computer"]);
  listed = [{ name: null, layout: "ready" }, { name: "workshop", layout: "ready" }];
  replies.workshop = answer([claude({ label: "Remote Org" })]);
  const two = await start();
  assert.equal(byId(two.view, "usage-local-machine"), null);
  assert.deepEqual(flat(byId(two.view, "usage-local:a0-machines")), ["This computer"]);
  assert.deepEqual(flat(byId(two.view, "usage-m:workshop:a0-machines")), ["workshop"]);
});

test("one account found on several machines is one card, listing every machine, with the newest figures", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  const late = deferred();
  replies.studio = () => late.promise;
  const { view } = await start();
  const fresher = claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 70 } : l));
  now += 1000;
  late.resolve(answer([claude({ name: ".claude-x", folder: "/Users/m/.claude-x", email: "m@example.com", usage: { ...claude().usage, limits: fresher } })]));
  await new Promise((r) => setImmediate(r));
  assert.equal(byId(view, "usage-m:studio:a0"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "studio"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["5-hour", "70%", "in 2h 59m"]);
});

test("accounts match on agent, email and organization: another organization or agent is its own card", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies.studio = answer([
    claude({ email: "m@example.com", organization: "Other Org", label: "Other" }),
    codex({ email: "m@example.com" }),
    claude({ email: "M@Example.com", folder: "/x" }),
  ]);
  const { view } = await start();
  assert.ok(byId(view, "usage-m:studio:a0"));
  assert.ok(byId(view, "usage-m:studio:a1"));
  assert.equal(byId(view, "usage-m:studio:a2"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "studio"]);
});

test("accounts with no email are never merged", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude({ email: null })]);
  replies.studio = answer([claude({ email: null })]);
  const { view } = await start();
  assert.ok(byId(view, "usage-local:a0"));
  assert.ok(byId(view, "usage-m:studio:a0"));
});

test("machines are asked at once, so a slow remote holds up none of the others", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "slow", layout: "ready" }, { name: "workshop", layout: "ready" }];
  const slow = deferred();
  replies.slow = () => slow.promise;
  const { view } = await start();
  assert.deepEqual(calls.map((c) => c.options.on), [null, "slow", "workshop"]);
  const text = shown(view);
  assert.match(text, /slow\nChecking…/);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "workshop"]);
  slow.resolve(answer([claude({ label: "Late Org" })]));
  await new Promise((r) => setImmediate(r));
  assert.match(shown(view), /Late Org/);
});

test("an unreachable or loading remote shows why, is not asked, and the others still show", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }, { name: "boot", layout: "loading" }];
  const { view } = await start();
  assert.deepEqual(calls.map((c) => c.options.on), [null]);
  const text = shown(view);
  assert.match(text, /down\nUnreachable · Herdr cannot reach this machine/);
  assert.match(text, /boot\nConnecting…/);
  assert.match(text, /Acme Inc/);
});

test("a remote whose probe cannot start, fails or times out shows its reason in its own place", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "gone", layout: "ready" }, { name: "bad", layout: "ready" }, { name: "late", layout: "ready" }];
  replies.gone = () => Promise.reject(new Error("machine is unreachable"));
  replies.bad = { code: 127, stdout: "", stderr: "sh: curl: not found\n" };
  replies.late = () => Promise.reject(new Error("timed out after 60000 ms"));
  const { view } = await start();
  const text = shown(view);
  assert.match(text, /gone\nCould not run the probe: machine is unreachable/);
  assert.match(text, /bad\nThe probe exited with code 127: sh: curl: not found/);
  assert.match(text, /late\nCould not run the probe: timed out after 60000 ms/);
  assert.match(text, /Claude\nMax \(20x\)\nAcme Inc\nThis computer\nused by Claude Code\n5-hour/);
});

test("a machine with no sign-ins says so", async () => {
  replies[""] = answer([]);
  const { view } = await start();
  assert.match(shown(view), /No sign-ins found for any supported agent/);
});

test("each account fails on its own row with its reason, and the others still show", async () => {
  replies[""] = answer([
    claude({ folder: "/a", label: "Locked", plan: null, usage: { ok: false, error: "keychain-locked", message: "The login keychain is locked or refused access (security exit 51). Unlock it on this machine." } }),
    claude({ folder: "/b", label: "Sleeper", plan: null, usage: { ok: false, error: "idle", message: "m", expiredAt: new Date(2026, 10, 29, 3, 12).getTime() } }),
    claude({ folder: "/c", label: "Fine" }),
  ]);
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], "The login keychain is locked or refused access (security exit 51). Unlock it on this machine.");
  assert.equal(byId(view, "usage-local:a1-notice").kids[0], "Idle since 3:12am · open Claude Code to refresh");
  assert.equal(byId(view, "usage-local:a2-notice"), null);
  assert.ok(byId(view, "usage-local:a2-figures"));
  assert.equal(byId(view, "usage-local:a0-figures"), null);
});

test("an account kind this mod has no view for still shows as its own account", async () => {
  replies[""] = answer([{ agent: "gemini", name: "gemini", folder: "/Users/m/.gemini", label: "m@example.com", usage: { ok: true, limits: [], credits: null } }, claude()]);
  const { view } = await start();
  assert.match(shown(view), /Acme Inc[\s\S]*m@example.com\nThis computer\nThis mod cannot show gemini accounts yet/);
});

test("the next probe waits 15 minutes, then runs on the timer", async () => {
  const { cx } = await start();
  assert.equal(cx.timers[0].ms, TICK_MS);
  now += REFRESH_MS - 1;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(calls.length, 1);
  now += 1;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(calls.length, 2);
});

test("the refresh button asks every reachable machine at once, without waiting", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "workshop", layout: "ready" }, { name: "down", layout: "unavailable" }];
  const { view, cx } = await start();
  assert.deepEqual(call(byId(view, "usage-refresh"), "tooltip"), ["tooltip", `Refresh usage · updated ${clock(START)}`]);
  const slow = deferred();
  replies[""] = () => slow.promise;
  replies.workshop = answer([claude({ label: "Fresh Org" })]);
  now += 60_000;
  call(byId(view, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  assert.deepEqual(calls.map((c) => c.options.on), [null, "workshop", null, "workshop"]);
  assert.deepEqual(flat(byId(view, "usage-m:workshop:a0-machines")), ["workshop"]);
  assert.match(shown(view), /Fresh Org/);
  assert.deepEqual(call(byId(view, "usage-refresh"), "tooltip"), ["tooltip", `Refresh usage · updated ${clock(now)}`]);
});

test("the refresh button skips a machine whose probe is still running", async () => {
  const slow = deferred();
  replies[""] = () => slow.promise;
  const { view, cx } = await start();
  call(byId(view, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(call(byId(view, "usage-refresh").kids[0], "icon"), ["icon", "mods/workspace-chrome/spinner.svg"]);
});

test("a failed refresh keeps the last good figures on screen, dimmed, under the reason", async () => {
  const { view, cx } = await start();
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 1]);
  replies[""] = { code: 1, stdout: "", stderr: "boom" };
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.match(shown(view), /The probe exited with code 1: boom[\s\S]*43%/);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
});

test("a rate-limited account keeps its figures and says when it is tried again", async () => {
  const { view, cx } = await start();
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], `Rate limited by Anthropic · retrying ${clock(now + 1800_000)}`);
  assert.match(shown(view), /43%/);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(calls.length, 2);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(calls.length, 3);
});

const restart = async () => {
  await flushed();
  resetHistory();
  clearSaved(savedMod);
  live.copies.clear();
  commands.length = 0;
  given = {};
};

test("a restart shows the saved figures and waits out the 15 minutes before asking again", async () => {
  await start();
  await flushed();
  assert.equal(savedFile().limits[""].busy, false);
  assert.equal(store.has("machines"), false);
  await restart();
  now += 60_000;
  calls = [];
  const { view } = await start();
  assert.equal(calls.length, 0);
  assert.match(shown(view), /Acme Inc[\s\S]*43%/);
});

test("figures saved in local storage by an earlier version show after the update, move to the saved file and leave local storage", async () => {
  await start();
  await flushed();
  const kept = savedFile().limits;
  await restart();
  disk.clear();
  store.set("machines", JSON.stringify(kept));
  now += 60_000;
  calls = [];
  const { view } = await start();
  await flushed();
  assert.equal(calls.length, 0);
  assert.match(shown(view), /Acme Inc[\s\S]*43%/);
  assert.deepEqual(Object.keys(savedFile().limits), [""]);
  assert.equal(store.has("machines"), false);
});

for (const [what, text] of [
  ["cut off", (good) => good.slice(0, good.length / 2)],
  ["from another version", (good) => JSON.stringify({ ...JSON.parse(good), version: 0 })],
  ["from a newer version", (good) => JSON.stringify({ ...JSON.parse(good), version: 2 })],
  ["written in the future", (good) => JSON.stringify({ ...JSON.parse(good), written: now + 86_400_000 })],
  ["with a check in the future", (good) => {
    const file = JSON.parse(good);
    file.limits[""].attempt = now + 86_400_000;
    return JSON.stringify(file);
  }],
  ["with an account in another form", (good) => {
    const file = JSON.parse(good);
    file.limits[""].accounts = [{ agent: "claude" }];
    return JSON.stringify(file);
  }],
  ["not JSON", () => "{not json"],
]) {
  test(`saved figures ${what} count as nothing saved: the block asks at once and the window waits for it`, async () => {
    await start();
    await flushed();
    const good = disk.get(SAVED_FILE);
    await restart();
    disk.set(SAVED_FILE, text(good));
    calls = [];
    const reply = deferred();
    replies[""] = () => reply.promise;
    await start();
    assert.equal(calls.length, 1);
    const { view } = openWin();
    pick(view, context(), "limits");
    assert.deepEqual(flat(byId(view, "win-notices")), [machineNotice({ name: null }, { busy: true }).text]);
    reply.resolve(answer([claude()]));
    await flushed();
  });
}

test("a hidden window runs no probe until it shows again", async () => {
  visible = false;
  const { cx } = await start();
  assert.equal(calls.length, 0);
  visible = true;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(calls.length, 1);
});

test("a remote that comes online is asked on the next tick", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "workshop", layout: "loading" }];
  const { cx } = await start();
  assert.deepEqual(calls.map((c) => c.options.on), [null]);
  listed = [{ name: null, layout: "ready" }, { name: "workshop", layout: "ready" }];
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.deepEqual(calls.map((c) => c.options.on), [null, "workshop"]);
});

test("a narrow sidebar shows each account's tightest percent and no header", async () => {
  const { view, cx } = await start();
  const resize = call(view.render().node, "on_size_change")[1];
  resize({ width: 76, height: 300 }, cx);
  const text = shown(view);
  assert.doesNotMatch(text, /Usage/);
  assert.match(text, /^86%$/m);
  assert.match(call(byId(view, "usage-local:a0"), "tooltip")[1], /^Claude · Max \(20x\) · Acme Inc · This computer\nused by Claude Code\n5-hour 43%/);
});

test("a missing probe script is that machine's stated reason", async () => {
  globalThis.host.readTextFile = async () => null;
  const { view } = await start();
  assert.equal(calls.length, 0);
  assert.equal(byId(view, "usage-local:notice").kids[0], "Could not run the probe: the probe script is missing from the mod's folder");
});

test("the narrow switch goes by the width at the person's zoom, and flipping it redraws", async () => {
  const { view, cx } = await start();
  const resize = (width) => call(view.render().node, "on_size_change")[1]({ width, height: 300 }, cx);
  look = { zoom: 2 };
  const before = cx.notified;
  resize(400);
  assert.equal(cx.notified, before);
  assert.match(shown(view), /^Usage$/m);
  resize(300);
  assert.equal(cx.notified, before + 1);
  assert.doesNotMatch(shown(view), /^Usage$/m);
  resize(400);
  assert.equal(cx.notified, before + 2);
  assert.match(shown(view), /^Usage$/m);
  look = {};
  resize(150);
  assert.doesNotMatch(shown(view), /^Usage$/m);
  resize(170);
  assert.match(shown(view), /^Usage$/m);
});

test("in the narrow sidebar an account with every limit reset shows a dim dash", async () => {
  colors = { dim: "#dim" };
  const past = new Date(START - 1).toISOString();
  replies[""] = answer([claude({ usage: { ok: true, limits: claude().usage.limits.map((l) => ({ ...l, resetsAt: past })), credits: null } })]);
  const { view, cx } = await start();
  call(view.render().node, "on_size_change")[1]({ width: 76, height: 300 }, cx);
  const row = byId(view, "usage-local:a0");
  assert.deepEqual(row.kids, ["–"]);
  assert.deepEqual(call(row, "text_color"), ["text_color", "#dim"]);
  assert.deepEqual(call(row, "opacity"), ["opacity", 1]);
});

test("in the narrow sidebar a failed account shows its kept percent, dimmed", async () => {
  const { view, cx } = await start();
  replies[""] = answer([claude({ usage: { ok: false, error: "idle", message: "m", expiredAt: null } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  call(view.render().node, "on_size_change")[1]({ width: 76, height: 300 }, cx);
  const row = byId(view, "usage-local:a0");
  assert.deepEqual(row.kids, ["86%"]);
  assert.deepEqual(call(row, "opacity"), ["opacity", 0.5]);
});

test("before any probe, with the window hidden, the machine reads Not checked yet", async () => {
  visible = false;
  const { view } = await start();
  assert.equal(byId(view, "usage-local:notice").kids[0], "Not checked yet");
});

test("a remote that goes unavailable says so and keeps its saved figures, dimmed", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "ready" }];
  replies.down = answer([claude({ label: "Down Org" })]);
  await start();
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }];
  calls = [];
  const { view } = await start();
  assert.equal(calls.length, 0);
  assert.deepEqual(flat(byId(view, "usage-m:down:notice")), ["down", "Unreachable · Herdr cannot reach this machine"]);
  assert.deepEqual(call(byId(view, "usage-m:down:a0-figures"), "opacity"), ["opacity", 0.5]);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 1]);
});

test("a failed probe after a long Retry-After brings the wait back to 15 minutes", async () => {
  const { cx } = await start();
  const tick = async (ms) => { now += ms; cx.timers[0].handler(cx); await cx.settle(); return calls.length; };
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 3600 } })]);
  assert.equal(await tick(REFRESH_MS), 2);
  replies[""] = { code: 1, stdout: "", stderr: "boom" };
  assert.equal(await tick(REFRESH_MS), 2);
  assert.equal(await tick(3600_000 - REFRESH_MS), 3);
  replies[""] = answer([claude()]);
  assert.equal(await tick(REFRESH_MS - 1), 3);
  assert.equal(await tick(1), 4);
});

const barFill = (view, id) => byId(view, `${id}-bar`).kids[0];

test("credits take the high color on a warning, clamp the bar, and read plain off with no reason", async () => {
  colors = { blocked: "#high", ansi5: "#purple" };
  const credits = claude().usage.credits;
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: { ...credits, usedPercent: 150, severity: "warning" } } })]);
  const { view, cx } = await start();
  assert.deepEqual(call(barFill(view, "usage-local:a0-credits"), "w"), ["w", "100%"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-credits"), "bg"), ["bg", "#high"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-credits-pct"), "text_color"), ["text_color", "#high"]);
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: { ...credits, severity: "normal" } } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.deepEqual(call(barFill(view, "usage-local:a0-credits"), "bg"), ["bg", "#purple"]);
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: { ...credits, enabled: false, disabledReason: null } } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.deepEqual(flat(byId(view, "usage-local:a0-credits")), ["Credits", "off"]);
  assert.equal(byId(view, "usage-local:a0-credits-bar"), null);
});

test("credits with a reset date say when they reset, under the credits line", async () => {
  colors = { muted: "#muted" };
  const credits = { ...claude().usage.credits, resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([claude({ usage: { ...claude().usage, credits } })]);
  const { view } = await start();
  const note = byId(view, "usage-local:a0-credits-note");
  assert.deepEqual(note.kids, ["Resets Dec 1"]);
  assert.deepEqual(call(note, "text_color"), ["text_color", "#muted"]);
  assert.match(shown(view), /\$12\.50 used of \$300\.00 · auto-reload on\nResets Dec 1/);
});

test("capped credits read full, keep their figures and say the monthly spend limit is hit, as /usage does", async () => {
  colors = { ansi1: "#crit", blocked: "#alert" };
  const credits = { ...claude().usage.credits, enabled: false, capped: true, usedPercent: 0, disabledReason: "org_spend_cap_reached", resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([claude({ usage: { ...claude().usage, credits } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-credits")), ["Credits", "100%"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-credits"), "w"), ["w", "100%"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-credits"), "bg"), ["bg", "#crit"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-credits-pct"), "text_color"), ["text_color", "#crit"]);
  assert.deepEqual(byId(view, "usage-local:a0-credits-detail").kids, ["$12.50 used of $300.00 · auto-reload on"]);
  const note = byId(view, "usage-local:a0-credits-note");
  assert.deepEqual(note.kids, ["You've hit your monthly spend limit · Resets Dec 1"]);
  assert.deepEqual(call(note, "text_color"), ["text_color", "#alert"]);
});

test("credits with no reset date and no cap have no note", async () => {
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-credits-note"), null);
});

test("a Codex account shows each window by its length, its named limits, its credits and its plan", async () => {
  replies[""] = answer([codex()]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["ChatGPT", "Pro", "coder"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-head"), "tooltip"), ["tooltip", "coder@example.com"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["5-hour", "13%", "in 2h 0m"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["Weekly", "91%", "Wed 9am"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-g2")), ["Code review"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l2")), ["Weekly", "5%", "not started"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-g3")), ["GPT-5-Codex-Spark"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l3")), ["5-hour", "60%", "in 30m"]);
  assert.equal(byId(view, "usage-local:a0-g0"), null);
  assert.equal(byId(view, "usage-local:a0-g1"), null);
  assert.deepEqual(call(byId(view, "usage-local:a0-l3"), "tooltip"), ["tooltip", "GPT-5-Codex-Spark · 5-hour · 60% used · in 30m"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-credits")), ["Credits", "balance 12.50"]);
  assert.equal(byId(view, "usage-local:a0-notice"), null);
  assert.doesNotMatch(shown(view), /cannot show/);
});

test("a Go plan with one 30-day window and no credits shows the window, its reset date and no credits row", async () => {
  replies[""] = answer([codex({ plan: "Go", usage: { ok: true, limitReached: false, limits: [{ kind: "primary", name: null, usedPercent: 0, windowSeconds: 2592000, resetsAt: new Date(2026, 11, 29, 13, 16).toISOString() }], credits: { hasCredits: false, unlimited: false, balance: null } } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["ChatGPT", "Go", "coder"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["30-day", "0%", "Dec 29"]);
  assert.equal(byId(view, "usage-local:a0-credits"), null);
});

test("unlimited Codex credits say so", async () => {
  replies[""] = answer([codex({ usage: { ...codex().usage, credits: { hasCredits: true, unlimited: true, balance: null } } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-credits")), ["Credits", "unlimited"]);
});

test("each failed Codex account states its reason on its own row, and the Claude row still shows", async () => {
  replies[""] = answer([
    codex({ folder: "/k", label: "Keyring", plan: null, usage: { ok: false, error: "keyring-store", message: "Codex keeps this sign-in in the system keyring, which the probe does not read." } }),
    codex({ folder: "/i", label: "Sleeper", usage: { ok: false, error: "idle", message: "m", expiredAt: new Date(2026, 10, 29, 3, 12).getTime() } }),
    codex({ folder: "/n", label: "Empty", plan: "Free", usage: { ok: false, error: "no-data", message: "Codex reports no plan limits for this account." } }),
    claude(),
  ]);
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], "Codex keeps this sign-in in the system keyring, which the probe does not read.");
  assert.equal(byId(view, "usage-local:a1-notice").kids[0], "Idle since 3:12am · open Codex to refresh");
  assert.equal(byId(view, "usage-local:a2-notice").kids[0], "Codex reports no plan limits for this account.");
  assert.deepEqual(flat(byId(view, "usage-local:a2-head")), ["ChatGPT", "Free", "Empty"]);
  for (const i of [0, 1, 2]) assert.equal(byId(view, `usage-local:a${i}-figures`), null);
  assert.ok(byId(view, "usage-local:a3-figures"));
  assert.match(shown(view), /Acme Inc[\s\S]*43%/);
});

test("a Codex folder signed in with an API key is titled OpenAI API and drawn as the OpenAI logo in idle grey, beside a ChatGPT sign-in", async () => {
  colors = { dim: "#dim", blocked: "#alert" };
  const message = "This Codex folder signs in with an API key, which has no plan limits.";
  replies[""] = answer([codex({ folder: "/k", label: ".codex-api", email: null, plan: null, usage: { ok: false, error: "api-key", message } }), codex()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/openai.svg", logoSize: 20, color: "#dim", parts: 1, inner: 0, plain: true });
  assert.equal(mark(view, "usage-local:a1-cell-face").icon, "mods/usage/openai.svg");
  assert.equal(tip(byId(view, "usage-local:a0-cell")), `OpenAI API · .codex-api · This computer\nused by Codex\n${message}`);
  assert.match(tip(byId(view, "usage-local:a1-cell")), /^ChatGPT · Pro · coder · This computer\nused by Codex\n/);
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-head")), ["OpenAI API", ".codex-api"]);
  assert.equal(byId(open.view, "usage-local:a0-apps").kids[0], "used by Codex");
  assert.equal(byId(open.view, "usage-local:a0-notice").kids[0], message);
  assert.equal(call(byId(open.view, "usage-local:a0-notice"), "text_color")[1], "#dim");
  assert.equal(mark(open.view, "usage-local:a0-face").icon, "mods/usage/openai.svg");
  assert.deepEqual(flat(byId(open.view, "usage-local:a1-head")), ["ChatGPT", "Pro", "coder"]);
});

test("a Claude Code folder signed in through the Console is titled Anthropic API and drawn as the Anthropic logo in idle grey, beside a Claude subscription drawn as the Claude logo", async () => {
  colors = { dim: "#dim", blocked: "#alert" };
  const message = "This Claude Code folder signs in through the Claude Console, which has no plan limits.";
  replies[""] = answer([claude({ folder: "/k", label: "pat", email: "pat@example.com", organization: null, plan: null, planType: null, usage: { ok: false, error: "api-key", message } }), claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/anthropic.svg", logoSize: 20, color: "#dim", parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 29]);
  assert.deepEqual(mark(view, "usage-local:a1-cell-face"), { size: 20, icon: "mods/usage/claude.svg", logoSize: 20, color: heat(86, "warning"), parts: 1, inner: 0, plain: true });
  assert.equal(tip(byId(view, "usage-local:a0-cell")), `Anthropic API · pat · This computer\nused by Claude Code\n${message}`);
  assert.match(tip(byId(view, "usage-local:a1-cell")), /^Claude · Max \(20x\) · Acme Inc · This computer\nused by Claude Code\n/);
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-head")), ["Anthropic API", "pat"]);
  assert.equal(byId(open.view, "usage-local:a0-apps").kids[0], "used by Claude Code");
  assert.equal(byId(open.view, "usage-local:a0-notice").kids[0], message);
  assert.equal(call(byId(open.view, "usage-local:a0-notice"), "text_color")[1], "#dim");
  assert.equal(byId(open.view, "usage-local:a0-figures"), null);
  assert.deepEqual(mark(open.view, "usage-local:a0-face"), { size: 10, icon: "mods/usage/anthropic.svg", logoSize: 10, color: "#dim", parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(open.view, "usage-local:a0-face"), "w"), ["w", 14.5]);
  assert.deepEqual(flat(byId(open.view, "usage-local:a1-head")), ["Claude", "Max (20x)", "Acme Inc"]);
  assert.equal(mark(open.view, "usage-local:a1-face").icon, "mods/usage/claude.svg");
});

for (const [make, vendor, icon] of [[claude, "Anthropic API", "mods/usage/anthropic.svg"], [codex, "OpenAI API", "mods/usage/openai.svg"]]) {
  test(`a ${make().agent} folder that answered ok and then signs in with an API key is titled ${vendor} and drawn in idle grey, with no kept plan or figures`, async () => {
    colors = { chrome: "#16181d", dim: "#dim", blocked: "#alert" };
    const plan = make().plan;
    replies[""] = answer([make()]);
    const { view, cx } = await start({ expanded: false });
    assert.notEqual(mark(view, "usage-local:a0-cell-face").color, "#dim");
    replies[""] = answer([make({ plan: null, planType: null, usage: { ok: false, error: "api-key", message: "key" } })]);
    now += REFRESH_MS;
    cx.timers[0].handler(cx);
    await cx.settle();
    assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon, logoSize: 20, color: "#dim", parts: 1, inner: 0, plain: true });
    assert.match(tip(byId(view, "usage-local:a0-cell")), new RegExp(`^${vendor} · `));
    assert.doesNotMatch(tip(byId(view, "usage-local:a0-cell")), new RegExp(plan.replace(/[()]/g, "\\$&")));
    const open = await start();
    assert.equal(flat(byId(open.view, "usage-local:a0-head"))[0], vendor);
    assert.ok(!flat(byId(open.view, "usage-local:a0-head")).includes(plan));
    assert.equal(byId(open.view, "usage-local:a0-figures"), null);
    assert.equal(mark(open.view, "usage-local:a0-face").color, "#dim");
  });
}

test("a rate-limited Codex account keeps its figures dimmed and names OpenAI", async () => {
  replies[""] = answer([codex()]);
  const { view, cx } = await start();
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 1]);
  replies[""] = answer([codex({ plan: null, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], `Rate limited by OpenAI · retrying ${clock(now + 1800_000)}`);
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["ChatGPT", "Pro", "coder"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["Weekly", "91%", "Wed 9am"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
});

test("folded, a rate-limited Codex account's hover keeps its kept plan and its own label", async () => {
  replies[""] = answer([codex()]);
  const { view, cx } = await start({ expanded: false });
  replies[""] = answer([codex({ plan: null, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(byId(view, "usage-local:a0-head"), null);
  assert.match(tip(byId(view, "usage-local:a0-cell")), /^ChatGPT · Pro · coder · This computer\nused by Codex\nRate limited by OpenAI/);
});

test("a Codex account the mod cannot read says so instead of showing figures", async () => {
  replies[""] = answer([codex({ usage: { ...codex().usage, credits: { enabled: true } } })]);
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], "The probe's answer for this account could not be read.");
  assert.equal(byId(view, "usage-local:a0-figures"), null);
});

test("in the narrow sidebar a Codex account shows its tightest percent", async () => {
  replies[""] = answer([codex(), claude()]);
  const { view, cx } = await start();
  call(view.render().node, "on_size_change")[1]({ width: 76, height: 300 }, cx);
  assert.deepEqual(byId(view, "usage-local:a0").kids, ["91%"]);
  assert.match(call(byId(view, "usage-local:a0"), "tooltip")[1], /^ChatGPT · Pro · coder · This computer\nused by Codex\n5-hour 13%/);
  assert.deepEqual(byId(view, "usage-local:a1").kids, ["86%"]);
});

test("in the narrow sidebar an account in error and a machine notice each state their reason, and the rest still show", async () => {
  colors = { blocked: "#alert" };
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }];
  replies[""] = answer([
    claude({ folder: "/a", label: "Locked", usage: { ok: false, error: "keychain-locked", message: "The login keychain is locked." } }),
    claude({ folder: "/b" }),
  ]);
  const { view, cx } = await start();
  call(view.render().node, "on_size_change")[1]({ width: 76, height: 300 }, cx);
  assert.deepEqual(byId(view, "usage-local:a0").kids, ["!"]);
  assert.deepEqual(call(byId(view, "usage-local:a0"), "text_color"), ["text_color", "#alert"]);
  assert.match(call(byId(view, "usage-local:a0"), "tooltip")[1], /\nThe login keychain is locked\.$/);
  assert.deepEqual(byId(view, "usage-m:down:notice").kids, ["×"]);
  assert.deepEqual(call(byId(view, "usage-m:down:notice"), "tooltip"), ["tooltip", "down\nUnreachable · Herdr cannot reach this machine"]);
  assert.deepEqual(byId(view, "usage-local:a1").kids, ["86%"]);
});

test("Codex accounts on a remote name that machine on their card", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "workshop", layout: "ready" }];
  replies.workshop = answer([codex({ label: "remote-coder" })]);
  const { view } = await start();
  assert.match(shown(view), /ChatGPT\nPro\nremote-coder\nworkshop\nused by Codex\n5-hour/);
  assert.deepEqual(flat(byId(view, "usage-m:workshop:a0-l0")), ["5-hour", "13%", "in 2h 0m"]);
});

test("an unnamed extra limit after the code review limit gets its own heading", async () => {
  const at = new Date(START + 3600_000).toISOString();
  replies[""] = answer([codex({ usage: { ok: true, limitReached: false, credits: null, limits: [
    { kind: "primary", name: null, usedPercent: 10, windowSeconds: 18000, resetsAt: at },
    { kind: "primary", name: "code_review", usedPercent: 20, windowSeconds: 604800, resetsAt: null },
    { kind: "primary", name: null, usedPercent: 30, windowSeconds: 18000, resetsAt: at },
  ] } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["5-hour", "10%", "in 1h 0m"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-g1")), ["Code review"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["Weekly", "20%", "not started"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-g2")), ["Other limit"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l2")), ["5-hour", "30%", "in 1h 0m"]);
});

test("unfolded, each account is one card: its logo, name and plan, its machines, then one row per limit with a short bar", async () => {
  replies[""] = answer([claude(), codex()]);
  const { view } = await start();
  for (const [i, rows] of [[0, ["l0", "l1", "l2", "credits", "credits-detail"]], [1, ["l0", "l1", "g2", "l2", "g3", "l3", "credits"]]]) {
    const card = byId(view, `usage-local:a${i}`);
    assert.deepEqual(card.kids.map((k) => k.id), [`usage-local:a${i}-head`, `usage-local:a${i}-machines`, `usage-local:a${i}-apps`, `usage-local:a${i}-figures`]);
    assert.ok(call(card, "border"));
    assert.ok(byId(view, `usage-local:a${i}-face`));
    const figures = byId(view, `usage-local:a${i}-figures`);
    assert.deepEqual(figures.kids.map((k) => k.id), rows.map((r) => `usage-local:a${i}-${r}`));
    for (const row of figures.kids.filter((k) => /-l\d+$/.test(k.id))) assert.ok(find(row, `${row.id}-bar`), `${row.id} has no bar`);
  }
  assert.deepEqual(call(barFill(view, "usage-local:a0-l0"), "w"), ["w", "42.5%"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-l0"), "bg"), ["bg", heat(42.5, "normal")]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-l1"), "bg"), ["bg", heat(86, "warning")]);
  assert.deepEqual(call(byId(view, "usage-local:a0-l1-pct"), "text_color"), ["text_color", heat(86, "warning")]);
  assert.deepEqual(call(barFill(view, "usage-local:a1-l1"), "bg"), ["bg", heat(91, "normal")]);
  assert.deepEqual(call(barFill(view, "usage-local:a1-l3"), "bg"), ["bg", heat(60, "normal")]);
});

const cells = (view) => byId(view, "usage-row").kids.filter((k) => k.id?.endsWith("-cell"));
const tip = (node) => call(node, "tooltip")[1];

test("the block starts folded: one logo per account in one row, Claude first, and no figures as text", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([codex(), claude()]);
  replies.studio = answer([claude({ label: "Remote Org" })]);
  const { view } = await start({ expanded: false });
  assert.equal(byId(view, "usage-local:a0"), null);
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a1-cell", "usage-m:studio:a0-cell", "usage-local:a0-cell"]);
  assert.deepEqual(byId(view, "usage-row").kids.map((k) => k.id), ["usage-local:a1-cell", "usage-m:studio:a0-cell", "usage-local:a0-cell"]);
  assert.deepEqual(call(byId(view, "usage-local:a1-cell-face"), "w"), ["w", 20]);
  assert.deepEqual(call(byId(view, "usage-local:a1-cell-face"), "h"), ["h", 20]);
  assert.equal(mark(view, "usage-local:a1-cell-face").icon, "mods/usage/claude.svg");
  assert.deepEqual(mark(view, "usage-local:a0-cell-face").size, 20);
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 20]);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face").icon, "mods/usage/openai.svg");
  assert.doesNotMatch(shown(view), /%|This computer|studio/);
  assert.deepEqual(flat(byId(view, "usage-toggle")), ["Usage", "▸"]);
});

test("the folded row's first mark starts at the heading's left edge, and the row ends at the refresh icon's right edge", async () => {
  replies[""] = answer([codex(), claude()]);
  const { view } = await start({ expanded: false });
  const value = (node, name) => call(node, name)[1];
  const head = value(byId(view, "usage-head"), "px");
  const row = byId(view, "usage-row");
  const button = value(byId(view, "usage-refresh"), "p");
  assert.equal(call(row, "px"), undefined);
  assert.equal(cells(view).length, 2);
  for (const cell of cells(view)) {
    assert.equal(value(row, "pl") + value(cell, "px"), head);
    assert.equal(value(row, "pr") + value(cell, "px"), head + button);
  }
});

test("with no accounts, a machine's chip starts at the heading's left edge, and the row ends at the refresh icon's right edge", async () => {
  replies[""] = answer([]);
  const { view } = await start({ expanded: false });
  const value = (node, name) => call(node, name)[1];
  const head = value(byId(view, "usage-head"), "px");
  const row = byId(view, "usage-row");
  const button = value(byId(view, "usage-refresh"), "p");
  const chip = byId(view, "usage-local:chip");
  assert.deepEqual(row.kids.map((k) => k.id), [chip.id]);
  assert.equal(value(row, "pl") + value(chip, "mx"), head);
  assert.equal(value(row, "pr") + value(chip, "mx"), head + button);
});

test("unfolded, a machine's notice line starts at the heading's left edge, with one machine or several", async () => {
  const value = (node, name) => call(node, name)[1];
  globalThis.host.readTextFile = async () => null;
  const one = (await start()).view;
  const single = byId(one, "usage-local:notice");
  assert.deepEqual(single.kids, ["Could not run the probe: the probe script is missing from the mod's folder"]);
  assert.equal(value(byId(one, "usage-list"), "px") + value(single, "px"), value(byId(one, "usage-head"), "px"));

  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }];
  const { view } = await start();
  const list = byId(view, "usage-list");
  const notice = find(list, "usage-m:down:notice");
  assert.ok(find(list, "usage-cards").kids.includes(notice));
  assert.deepEqual(flat(notice.kids[0]), ["down"]);
  assert.equal(value(list, "px") + value(notice, "px"), value(byId(view, "usage-head"), "px"));
});

test("hovering a folded logo gives the account, plan, machine, every limit with its reset, and credits", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  const credits = { ...claude().usage.credits, resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([codex()]);
  replies.studio = answer([claude({ usage: { ...claude().usage, credits } })]);
  const { view } = await start({ expanded: false });
  assert.equal(tip(byId(view, "usage-m:studio:a0-cell")), [
    "Claude · Max (20x) · Acme Inc · studio",
    "used by Claude Code",
    "5-hour 43% · in 3h 0m",
    "Weekly 86% · Wed 9am",
    "Sonnet 3% · not started",
    "Credits 4% · $12.50 of $300.00 · Resets Dec 1",
  ].join("\n"));
  assert.equal(tip(byId(view, "usage-local:a0-cell")), [
    "ChatGPT · Pro · coder · This computer",
    "used by Codex",
    "5-hour 13% · in 2h 0m",
    "Weekly 91% · Wed 9am",
    "Code review · Weekly 5% · not started",
    "GPT-5-Codex-Spark · 5-hour 60% · in 30m",
    "Credits balance 12.50",
  ].join("\n"));
});

test("hover names capped credits, credits that are off, and a failed account's reason", async () => {
  const capped = { ...claude().usage.credits, enabled: false, capped: true, usedPercent: 100, resetsAt: null };
  replies[""] = answer([
    claude({ folder: "/a", usage: { ...claude().usage, credits: capped } }),
    claude({ folder: "/b", label: "Off", usage: { ...claude().usage, credits: { ...capped, capped: false } } }),
    claude({ folder: "/c", label: "Locked", plan: null, usage: { ok: false, error: "keychain-locked", message: "The keychain is locked." } }),
  ]);
  const { view } = await start({ expanded: false });
  assert.match(tip(byId(view, "usage-local:a0-cell")), /\nCredits 100% · \$12\.50 of \$300\.00 · You've hit your monthly spend limit$/);
  assert.match(tip(byId(view, "usage-local:a1-cell")), /\nCredits off$/);
  assert.equal(tip(byId(view, "usage-local:a2-cell")), "Claude · Locked · This computer\nused by Claude Code\nThe keychain is locked.");
});

const HEAT_TABLE = [[0, "normal"], [49, "normal"], [50, "normal"], [74, "normal"], [75, "normal"], [89, "normal"], [90, "normal"], [100, "normal"], [30, "warning"]].map(([p, s]) => [p, s, heat(p, s)]);
const oneLimit = (usedPercent, severity, kind = "session") => ({ ok: true, limits: [{ kind, model: null, usedPercent, resetsAt: new Date(START + 3600_000).toISOString(), severity, active: true }], credits: null });
const mark = (view, id) => {
  const box = byId(view, id);
  const logo = box.kids[0];
  return { size: call(box, "h")[1], icon: call(logo, "icon")?.[1], logoSize: call(logo, "h")?.[1], color: call(logo, "text_color")?.[1], parts: box.kids.length, inner: logo.kids.length, plain: !box.calls.some(([k]) => ["bg", "rounded", "border", "overflow_hidden"].includes(k)) };
};

for (const [pct, severity, color] of HEAT_TABLE) {
  test(`a Claude account at ${pct}% (${severity}) folds to the bare Claude logo, 20px square, in the blend for that percent`, async () => {
    colors = { chrome: "#16181d", dim: "#dim", blocked: "#alert" };
    replies[""] = answer([claude({ usage: oneLimit(pct, severity) })]);
    const { view } = await start({ expanded: false });
    assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/claude.svg", logoSize: 20, color, parts: 1, inner: 0, plain: true });
    assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 20]);
  });

  if (severity === "normal") test(`a Codex account at ${pct}% is the bare logo, as tall as the Claude logo, in the blend for that percent`, async () => {
    colors = { chrome: "#16181d", dim: "#dim", blocked: "#alert" };
    replies[""] = answer([codex({ usage: { ...oneLimit(pct, severity, "primary"), limits: [{ kind: "primary", name: null, usedPercent: pct, windowSeconds: 18000, resetsAt: new Date(START + 3600_000).toISOString() }] } })]);
    const { view } = await start({ expanded: false });
    assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/openai.svg", logoSize: 20, color, parts: 1, inner: 0, plain: true });
  });
}

test("on a light theme, the marks and bars take the light blend", async () => {
  colors = { chrome: "#f2f1ec" };
  replies[""] = answer([claude({ usage: oneLimit(100, "normal") }), codex()]);
  const { view } = await start({ expanded: false });
  assert.equal(heat(100, "normal", true), "#9f1239");
  assert.equal(mark(view, "usage-local:a0-cell-face").color, "#9f1239");
  assert.equal(mark(view, "usage-local:a1-cell-face").color, heat(91, "normal", true));
  call(byId(view, "usage-toggle"), "on_click")[1]({}, context());
  assert.deepEqual(call(barFill(view, "usage-local:a1-l0"), "bg"), ["bg", heat(12.5, "normal", true)]);
});

test("on the narrow rail, each percent takes the blend for its tightest limit", async () => {
  const { view, cx } = await start();
  call(view.render().node, "on_size_change")[1]({ width: 76, height: 300 }, cx);
  assert.deepEqual(call(byId(view, "usage-local:a0"), "text_color"), ["text_color", heat(86, "warning")]);
});

test("folded, no mark has a box behind it, not even the one nearest its limit", async () => {
  colors = { ansi1: "#crit", blocked: "#high" };
  replies[""] = answer([claude({ folder: "/a" }), codex()]);
  const { view } = await start({ expanded: false });
  assert.equal(cells(view).length, 2);
  for (const c of cells(view)) {
    assert.equal(call(c, "bg"), undefined, c.id);
    assert.equal(call(c, "rounded"), undefined, c.id);
    assert.equal(call(c, "border"), undefined, c.id);
  }
  assert.equal(mark(view, "usage-local:a1-cell-face").color, heat(91, "normal"));
  assert.equal(mark(view, "usage-local:a1-cell-face").plain, true);
});

test("with no accounts the row still draws", async () => {
  replies[""] = answer([]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view), []);
  assert.deepEqual(flat(byId(view, "usage-local:chip")), ["…", "This computer"]);
});

const layoutSize = (view, cx, width = 268) => call(view.render().node, "on_size_change")[1]({ width: width * (Number(look.zoom) || 1), height: 500 }, cx);
const rowSize = (view, height, id = "usage-row") => call(byId(view, id), "on_size_change")[1]({ width: 240, height }, context());
const asked = () => resized.map((r) => [r.name, r.args.id, r.args.px]);

test("folded, the block resizes to the header and its mark rows", async () => {
  const { view } = await start({ expanded: false });
  rowSize(view, 34.4);
  assert.deepEqual(asked(), [["layout.resize", "usage", 70]]);
  rowSize(view, 64);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 99]);
});

test("folded at zoom 2, the mark rows' window px count at zoom 1", async () => {
  look = { zoom: 2 };
  const { view } = await start({ expanded: false });
  rowSize(view, 120);
  assert.deepEqual(asked(), [["layout.resize", "usage", 95]]);
});

const viewport = (height) => { globalThis.window = { viewport_size: () => ({ width: 1280, height }) }; };
const paint = (view, cx) => {
  view.render(cx);
  for (const { ms, handler } of cx.later.splice(0)) {
    assert.equal(ms, 0);
    handler(cx);
  }
};

test("unfolded with cards under the cap, the block is the header, the border and the cards with the gap under the last one", async () => {
  viewport(1500);
  const { view, cx } = await start();
  paint(view, cx);
  layoutSize(view, cx);
  assert.deepEqual(resized, []);
  rowSize(view, 300.2, "usage-cards");
  assert.deepEqual(asked(), [["layout.resize", "usage", 336]]);
});

test("unfolded with cards taller than the cap, the block is a third of the window's height and the list still scrolls", async () => {
  viewport(900);
  const { view, cx } = await start();
  paint(view, cx);
  rowSize(view, 600, "usage-cards");
  assert.deepEqual(asked(), [["layout.resize", "usage", 300]]);
  assert.ok(call(byId(view, "usage-list"), "overflow_y_scrollbar"));
});

test("unfolded, the cap is a third of the window's height at the person's zoom", async () => {
  look = { zoom: 2 };
  viewport(1801);
  const { view, cx } = await start();
  paint(view, cx);
  rowSize(view, 1200, "usage-cards");
  assert.deepEqual(asked(), [["layout.resize", "usage", 300]]);
});

test("unfolded, a zoom change at the same window height refits the block to the new cap", async () => {
  viewport(1800);
  const { view, cx } = await start();
  paint(view, cx);
  rowSize(view, 1200, "usage-cards");
  assert.deepEqual(asked(), [["layout.resize", "usage", 600]]);
  look = { zoom: 2 };
  paint(view, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 600], ["layout.resize", "usage", 300]]);
});

test("unfolded, the cap follows the window's height and the block follows its cards", async () => {
  viewport(900);
  const { view, cx } = await start();
  paint(view, cx);
  rowSize(view, 600, "usage-cards");
  viewport(1200);
  paint(view, cx);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 400]);
  rowSize(view, 300, "usage-cards");
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 335]);
  rowSize(view, 322, "usage-cards");
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 357]);
  viewport(600);
  paint(view, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 300], ["layout.resize", "usage", 400], ["layout.resize", "usage", 335], ["layout.resize", "usage", 357], ["layout.resize", "usage", 200]]);
});

test("a render at an unchanged window height schedules no resize", async () => {
  viewport(900);
  const { view, cx } = await start();
  view.render(cx);
  assert.equal(cx.later.length, 1);
  view.render(cx);
  assert.equal(cx.later.length, 1);
});

for (const [name, win] of [["no window", undefined], ["no viewport size", {}], ["a zero height", { viewport_size: () => ({ width: 0, height: 0 }) }], ["a height that is not a number", { viewport_size: () => ({ width: 1, height: "tall" }) }]]) {
  test(`unfolded with ${name}, the cap is 360 px`, async () => {
    globalThis.window = win;
    const { view, cx } = await start();
    paint(view, cx);
    rowSize(view, 600, "usage-cards");
    assert.deepEqual(asked(), [["layout.resize", "usage", 360]]);
    rowSize(view, 200, "usage-cards");
    assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 235]);
  });
}

test("unfolded, folding returns the block to the folded height, and unfolding to the cards' height", async () => {
  viewport(1500);
  const { view, cx } = await start();
  paint(view, cx);
  rowSize(view, 300, "usage-cards");
  assert.deepEqual(asked(), [["layout.resize", "usage", 335]]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.equal(resized.length, 1);
  rowSize(view, 30);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 65]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 335]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 335], ["layout.resize", "usage", 65], ["layout.resize", "usage", 335], ["layout.resize", "usage", 65]]);
});

test("during herdr-app check a render schedules no resize", async () => {
  isChecking = true;
  viewport(900);
  const { view, cx } = await start();
  view.render(cx);
  assert.deepEqual(cx.later, []);
});

test("unfolded, the cards scroll inside the block", async () => {
  const { view } = await start();
  const list = byId(view, "usage-list");
  assert.ok(call(list, "overflow_y_scrollbar"));
  assert.ok(call(list, "flex_1"));
  assert.deepEqual(call(list, "min_h"), ["min_h", 0]);
  assert.ok(find(list, "usage-local:a0"));
});

test("unfolded, the space below the last card is the gap between cards, and it scrolls with the cards", async () => {
  replies[""] = answer([claude({ folder: "/a" }), codex(), claude({ folder: "/b", label: "Other" })]);
  const { view } = await start();
  const list = byId(view, "usage-list");
  const cards = find(list, "usage-cards");
  assert.deepEqual(list.kids.map((k) => k.id), ["usage-cards"]);
  assert.equal(call(list, "pb"), undefined);
  assert.equal(call(list, "py"), undefined);
  assert.equal(call(list, "gap"), undefined);
  assert.ok(call(cards, "flex_none"));
  assert.equal(call(cards, "overflow_y_scrollbar"), undefined);
  assert.equal(cards.kids.length, 3);
  assert.ok(cards.kids.every((card) => call(card, "border")));
  assert.ok(call(cards, "gap")[1] > 0);
  assert.equal(call(cards, "pb")[1], call(cards, "gap")[1]);
});

const PALETTES = {
  paper: { light: true, chrome: "#f1f1ee", background: "#ffffff", surface: "#ffffff", canvas: "#fafaf9", popover: "#ffffff", raised: "#f6f6f6", border: "#00000017", hover: "#0000000c", foreground: "#1b1b1e", muted: "#69696b", dim: "#7f7f81", ansi1: "#c62a2a", ansi2: "#1a7f37", ansi3: "#8f5d00", ansi5: "#7a45c8", blocked: "#c93c2c" },
  graphite: { light: false, chrome: "#101114", background: "#17191d", surface: "#17191d", canvas: "#131518", popover: "#25272b", raised: "#2c2e31", border: "#ffffff18", hover: "#ffffff0e", foreground: "#eeeeef", muted: "#98999b", dim: "#696a6d", ansi1: "#dc8c95", ansi2: "#a6bd91", ansi3: "#d8be87", ansi5: "#b5a2ce", blocked: "#f0705f" },
  ink: { light: false, chrome: "#0c1016", background: "#111720", surface: "#111720", canvas: "#0e131b", popover: "#1f252d", raised: "#262c34", border: "#ffffff18", hover: "#ffffff0e", foreground: "#eeeeef", muted: "#96989c", dim: "#65696f", ansi1: "#e58c9a", ansi2: "#89c5aa", ansi3: "#d9be82", ansi5: "#b9a0e2", blocked: "#f0705f" },
  moss: { light: false, chrome: "#0e1311", background: "#151c19", surface: "#151c19", canvas: "#121815", popover: "#232a27", raised: "#2a302e", border: "#ffffff18", hover: "#ffffff0e", foreground: "#eeeeef", muted: "#979a99", dim: "#676c6a", ansi1: "#df978d", ansi2: "#a0c4a2", ansi3: "#d4bc8b", ansi5: "#bba4c8", blocked: "#f0705f" },
};
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const composite = (top, under) => {
  const alpha = top.length === 9 ? parseInt(top.slice(7), 16) / 255 : 1;
  const below = channels(under);
  return `#${channels(top).map((c, i) => Math.round(c * alpha + below[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
};
const luminance = (hex) => {
  const [r, g, b] = channels(hex).map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("a card is filled with the theme color the terminal panes draw their background with", async () => {
  colors = { ...PALETTES.graphite, background: "#1e1f20" };
  replies[""] = answer([claude()]);
  const { view } = await start();
  assert.equal(call(byId(view, "usage-local:a0"), "bg")[1], "#1e1f20");
});

test("a card is filled with the theme's surface when the theme's background is translucent, so a glass window never shows through it", async () => {
  for (const background of ["#1e1f2000", "#1e1f2080"]) {
    colors = { ...PALETTES.graphite, background, surface: "#1e1f21" };
    replies[""] = answer([claude()]);
    const { view } = await start();
    assert.equal(call(byId(view, "usage-local:a0"), "bg")[1], "#1e1f21", background);
  }
});

const fillOnPanel = async (palette) => {
  colors = palette;
  replies[""] = answer([claude()]);
  const { view } = await start();
  const panel = call(view.render().node, "bg")[1];
  return { fill: composite(call(byId(view, "usage-local:a0"), "bg")[1], panel), panel };
};

for (const [name, palette] of Object.entries(PALETTES)) {
  test(`on ${name}, a card's fill is lighter than the panel behind it`, async () => {
    const { fill, panel } = await fillOnPanel(palette);
    assert.ok(luminance(fill) > luminance(panel), `${fill} on ${panel}`);
  });

  if (!palette.light) {
    test(`on ${name}, a card's fill is a visible step brighter than the panel behind it`, { todo: "the pane background sits within 1.1:1 of the panel in every dark preset" }, async () => {
      const { fill, panel } = await fillOnPanel(palette);
      assert.ok(contrast(fill, panel) >= 1.2, `${fill} on ${panel}: ${contrast(fill, panel).toFixed(3)}`);
    });
  }
}

const cardTexts = (node, under, color = null, out = []) => {
  if (typeof node === "string") return out;
  const bg = call(node, "bg")?.[1];
  const behind = bg ? composite(bg, under) : under;
  const ink = call(node, "text_color")?.[1] ?? color;
  if (!call(node, "icon") && ink && node.kids.some((k) => typeof k === "string")) out.push({ id: node.id, text: node.kids.filter((k) => typeof k === "string").join(""), ink, behind });
  for (const kid of node.kids) cardTexts(kid, behind, ink, out);
  return out;
};
const everyCardKind = () => {
  const capped = { ...claude().usage.credits, enabled: false, capped: true, usedPercent: 100, resetsAt: new Date(2026, 11, 1).toISOString() };
  const warned = { ...claude().usage.credits, severity: "warning", resetsAt: new Date(2026, 11, 1).toISOString() };
  return [
    claude({ folder: "/a", usage: { ...claude().usage, credits: warned } }),
    claude({ folder: "/b", label: "Capped", usage: { ...claude().usage, credits: capped } }),
    claude({ folder: "/c", label: "Locked", usage: { ok: false, error: "keychain-locked", message: "The keychain is locked." } }),
    claude({ folder: "/d", label: "Busy", usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } }),
    codex(),
  ];
};
const SHORT_PERCENTS = {
  paper: ["usage-local:a0-l0-pct", "usage-local:a0-l2-pct", "usage-local:a1-l0-pct", "usage-local:a1-l2-pct", "usage-local:a4-l0-pct", "usage-local:a4-l2-pct", "usage-local:a4-l3-pct"],
  graphite: ["usage-local:a4-l1-pct"],
  ink: [],
  moss: ["usage-local:a4-l1-pct"],
};
const knownGap = (name, x) => x.ink === PALETTES[name].dim || SHORT_PERCENTS[name].includes(x.id);

for (const name of Object.keys(PALETTES)) {
  test(`on ${name}, every card text but the ones measured short reads at 4.5:1 or more against the card's fill`, async () => {
    const palette = PALETTES[name];
    colors = palette;
    replies[""] = answer(everyCardKind());
    const { view } = await start();
    const panel = call(view.render().node, "bg")[1];
    const texts = byId(view, "usage-cards").kids.flatMap((card) => cardTexts(card, panel));
    const inks = new Set(texts.map((x) => x.ink));
    for (const ink of [palette.foreground, palette.muted, palette.ansi5, palette.blocked, palette.ansi3, palette.ansi1]) assert.ok(inks.has(ink), ink);
    const checked = texts.filter((x) => !knownGap(name, x));
    assert.ok(checked.length > 20);
    assert.ok(checked.some((x) => /-l\d+-pct$/.test(x.id ?? "")));
    assert.deepEqual(SHORT_PERCENTS[name].filter((id) => !texts.some((x) => x.id === id)), []);
    for (const x of checked) assert.ok(contrast(x.ink, x.behind) >= 4.5, `${x.id} "${x.text}": ${x.ink} on ${x.behind} is ${contrast(x.ink, x.behind).toFixed(2)}:1`);
  });

  test(`on ${name}, the card texts measured short read at 4.5:1 against the card's fill`, { todo: "the theme's dim color falls short of 4.5:1 on the pane background, and so do the limit percents named for this palette" }, async () => {
    const palette = PALETTES[name];
    colors = palette;
    replies[""] = answer(everyCardKind());
    const { view } = await start();
    const panel = call(view.render().node, "bg")[1];
    const gaps = byId(view, "usage-cards").kids.flatMap((card) => cardTexts(card, panel)).filter((x) => knownGap(name, x));
    assert.ok(gaps.length > 0);
    const short = gaps.filter((x) => contrast(x.ink, x.behind) < 4.5).map((x) => `${x.id} "${x.text}": ${x.ink} on ${x.behind} is ${contrast(x.ink, x.behind).toFixed(2)}:1`);
    assert.deepEqual(short, []);
  });
}

test("a height already asked for is not asked again", async () => {
  const { view, cx } = await start({ expanded: false });
  rowSize(view, 30);
  rowSize(view, 30);
  layoutSize(view, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 65]]);
});

test("the resize names the layout's usage block by its own id", async () => {
  tree = sidebar("meter");
  const { view } = await start({ expanded: false });
  rowSize(view, 30);
  assert.deepEqual(asked(), [["layout.resize", "meter", 65]]);
});

for (const [name, block] of [["a number for an id", { id: 42 }], ["no id", {}]]) {
  test(`a usage block with ${name} is not resized`, async () => {
    tree = { id: "root", type: "column", children: [{ ...block, type: "block", content: { mod: "usage" } }, { id: "usage", type: "block", content: { mod: "agents" } }] };
    const { view } = await start({ expanded: false });
    rowSize(view, 30);
    assert.deepEqual(resized, []);
  });
}

test("with no usage block in the layout, nothing is resized", async () => {
  tree = { id: "root", type: "column", children: [{ id: "agents", type: "block", content: { mod: "agents" } }, { id: "usage", type: "block", content: { mod: "usage-other" } }] };
  const { view, cx } = await start();
  layoutSize(view, cx);
  assert.deepEqual(resized, []);
  tree = null;
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  rowSize(view, 30);
  assert.deepEqual(resized, []);
});

test("during herdr-app check nothing is resized", async () => {
  isChecking = true;
  const { view, cx } = await start();
  layoutSize(view, cx);
  assert.deepEqual(resized, []);
});

test("on the narrow rail, the block fits its rows, folded or not", async () => {
  const { view, cx } = await start();
  layoutSize(view, cx, 76);
  assert.deepEqual(resized, []);
  rowSize(view, 66, "usage-rail");
  assert.deepEqual(asked(), [["layout.resize", "usage", 67]]);
  layoutSize(view, cx, 268);
  rowSize(view, 200, "usage-cards");
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 235]);
});

test("folded, a Claude account in error is its logo in the alert color, an idle one is its logo in grey, and kept figures are dimmed", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    claude({ folder: "/a", label: "Locked", usage: { ok: false, error: "keychain-locked", message: "m" } }),
    claude({ folder: "/b", label: "Sleeper", usage: { ok: false, error: "idle", message: "m", expiredAt: null } }),
    claude({ folder: "/c" }),
  ]);
  const { view } = await start({ expanded: false });
  for (const [i, color] of [[0, "#alert"], [1, "#dim"], [2, heat(86, "warning")]]) {
    assert.deepEqual(mark(view, `usage-local:a${i}-cell-face`), { size: 20, icon: "mods/usage/claude.svg", logoSize: 20, color, parts: 1, inner: 0, plain: true });
  }
  assert.deepEqual(call(byId(view, "usage-local:a0-cell"), "opacity"), ["opacity", 1]);
  assert.deepEqual(call(byId(view, "usage-local:a2-cell"), "opacity"), ["opacity", 1]);
});

test("folded, a machine that cannot be read is a chip with its reason on hover, and its kept accounts dim", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "ready" }];
  replies.down = answer([claude({ label: "Down Org" })]);
  await start({ expanded: false });
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }, { name: "boot", layout: "loading" }];
  const { view } = await start({ expanded: false });
  assert.deepEqual(flat(byId(view, "usage-m:down:chip")), ["×", "down"]);
  assert.equal(tip(byId(view, "usage-m:down:chip")), "down\nUnreachable · Herdr cannot reach this machine");
  assert.deepEqual(flat(byId(view, "usage-m:boot:chip")), ["…", "boot"]);
  assert.deepEqual(call(byId(view, "usage-m:down:a0-cell"), "opacity"), ["opacity", 0.5]);
  assert.deepEqual(call(byId(view, "usage-local:a0-cell"), "opacity"), ["opacity", 1]);
  assert.equal(byId(view, "usage-local:chip"), null);
});

test("folded, a rate-limited account keeps its logo from the last figures, dimmed", async () => {
  const { view, cx } = await start({ expanded: false });
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/claude.svg", logoSize: 20, color: heat(86, "warning"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell"), "opacity"), ["opacity", 0.5]);
  assert.match(tip(byId(view, "usage-local:a0-cell")), /Rate limited by Anthropic[\s\S]*Weekly 86%/);
});

test("an account kind with no view folds to its name, with the reason on hover", async () => {
  replies[""] = answer([{ agent: "gemini", name: "gemini", folder: "/g", label: "gem", usage: { ok: true, limits: [], credits: null } }, claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a1-cell", "usage-local:a0-cell"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-cell")), ["gem"]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), "gem · This computer\nThis mod cannot show gemini accounts yet");
});

test("clicking the header unfolds the block, and the choice is kept across restarts", async () => {
  const { view, cx } = await start({ expanded: false });
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.ok(byId(view, "usage-local:a0-figures"));
  assert.deepEqual(JSON.parse(store.get("view")), { expanded: true });
  assert.deepEqual(flat(byId(view, "usage-toggle")), ["Usage", "▾"]);
  const again = await start();
  assert.ok(byId(again.view, "usage-local:a0-figures"));
  call(byId(again.view, "usage-toggle"), "on_click")[1]({}, again.cx);
  assert.equal(byId(again.view, "usage-local:a0-figures"), null);
  assert.deepEqual(JSON.parse(store.get("view")), { expanded: false });
  const third = await start();
  assert.equal(byId(third.view, "usage-local:a0-figures"), null);
});

test("a saved fold state that is not readable starts folded", async () => {
  store.set("view", "{nope");
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-figures"), null);
  assert.ok(byId(view, "usage-local:a0-cell"));
});

test("the card head's Claude logo is 10px square, in its tightest limit's blend, the alert color in error, or grey when idle", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    claude({ folder: "/a" }),
    claude({ folder: "/b", label: "Locked", usage: { ok: false, error: "keychain-locked", message: "m" } }),
    claude({ folder: "/c", label: "Sleeper", usage: { ok: false, error: "idle", message: "m", expiredAt: null } }),
  ]);
  const { view } = await start();
  for (const [i, color] of [[0, heat(86, "warning")], [1, "#alert"], [2, "#dim"]]) {
    assert.deepEqual(mark(view, `usage-local:a${i}-face`), { size: 10, icon: "mods/usage/claude.svg", logoSize: 10, color, parts: 1, inner: 0, plain: true });
    assert.deepEqual(call(byId(view, `usage-local:a${i}-face`), "w"), ["w", 10]);
  }
});

test("a long failure reason stays on one line, with the whole reason on hover", async () => {
  const message = "The login keychain is locked or refused access (security exit 51). Unlock it on this machine.";
  replies[""] = answer([claude({ usage: { ok: false, error: "keychain-locked", message } })]);
  const { view } = await start();
  const line = byId(view, "usage-local:a0-notice");
  assert.ok(call(line, "truncate"));
  assert.deepEqual(call(line, "tooltip"), ["tooltip", message]);
  assert.deepEqual(byId(view, "usage-local:a0").kids.map((k) => k.id), ["usage-local:a0-head", "usage-local:a0-machines", "usage-local:a0-apps", "usage-local:a0-notice"]);
});

test("an idle time from before today carries its day", async () => {
  replies[""] = answer([claude({ usage: { ok: false, error: "idle", message: "m", expiredAt: new Date(2026, 10, 27, 14, 46).getTime() } })]);
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], "Idle since Fri 2:46pm · open Claude Code to refresh");
});

test("credits with no amount show only the percent", async () => {
  const credits = { ...claude().usage.credits, used: null, limit: null, balance: null, autoReload: null };
  replies[""] = answer([claude({ usage: { ...claude().usage, credits } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-credits")), ["Credits", "4%"]);
  assert.equal(call(byId(view, "usage-local:a0-credits"), "tooltip"), undefined);
});

test("only an error takes the alert color: a rate-limited or quiet account with no figures is grey", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    claude({ folder: "/a", usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } }),
    codex({ folder: "/b", usage: { ok: false, error: "no-data", message: "Codex reports no plan limits for this account." } }),
  ]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, "#dim");
  assert.equal(mark(view, "usage-local:a1-cell-face").color, "#dim");
});

test("a Codex account in error is the whole logo in the alert color, like a Claude account in error, with no badge", async () => {
  colors = { blocked: "#alert" };
  replies[""] = answer([codex({ usage: { ok: false, error: "keyring-store", message: "m" } }), claude({ usage: { ok: false, error: "keychain-locked", message: "m" } })]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/openai.svg", logoSize: 20, color: "#alert", parts: 1, inner: 0, plain: true });
  assert.deepEqual(mark(view, "usage-local:a1-cell-face"), { size: 20, icon: "mods/usage/claude.svg", logoSize: 20, color: "#alert", parts: 1, inner: 0, plain: true });
});

test("a Claude account with figures but no open limit is the logo at the 0% color", async () => {
  replies[""] = answer([claude({ usage: { ...claude().usage, limits: [{ kind: "session", model: null, usedPercent: 40, resetsAt: new Date(START - 60_000).toISOString(), severity: "normal", active: true }] } })]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, heat(0, null));
});

test("a Codex account with figures but no open limit is the logo at the 0% color", async () => {
  replies[""] = answer([codex({ usage: { ...codex().usage, limits: [{ kind: "primary", name: null, usedPercent: 40, windowSeconds: 18000, resetsAt: new Date(START - 60_000).toISOString() }] } })]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, heat(0, null));
});

test("the card head's Codex logo is the bare logo, as tall as the card head's Claude logo, in its tightest limit's blend", async () => {
  replies[""] = answer([codex(), claude()]);
  const { view } = await start();
  assert.deepEqual(mark(view, "usage-local:a0-face"), { size: 10, icon: "mods/usage/openai.svg", logoSize: 10, color: heat(91, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a1-face"), "h"), ["h", 10]);
});

test("a copy that fails on another machine shows its reason on the card and on hover, and marks that machine", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies.studio = answer([claude({ name: ".claude-s", folder: "/s", email: "m@example.com", usage: { ok: false, error: "keychain-locked", message: "The login keychain is locked." } })]);
  const { view } = await start();
  assert.equal(byId(view, "usage-m:studio:a0"), null);
  assert.deepEqual(byId(view, "usage-local:a0-other0").kids, ["studio: The login keychain is locked."]);
  assert.deepEqual(call(byId(view, "usage-local:a0-other0"), "text_color"), ["text_color", "#alert"]);
  assert.equal(byId(view, "usage-local:a0-notice"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "studio !"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 1]);
  store.set("view", JSON.stringify({ expanded: false }));
  const folded = await start();
  assert.match(call(byId(folded.view, "usage-local:a0-cell"), "tooltip")[1], /^Claude · Max \(20x\) · Acme Inc · This computer, studio\nused by Claude Code\nstudio: The login keychain is locked\.\n5-hour 43%/);
  assert.deepEqual(call(byId(folded.view, "usage-local:a0-cell"), "opacity"), ["opacity", 1]);
});

test("when every copy fails, the card gives each machine's reason", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude({ email: "m@example.com", usage: { ok: false, error: "keychain-locked", message: "The login keychain is locked." } })]);
  replies.studio = answer([claude({ email: "m@example.com", usage: { ok: false, error: "token-rejected", message: "Sign-in rejected, sign in again." } })]);
  const { view } = await start();
  assert.deepEqual(byId(view, "usage-local:a0-notice").kids, ["The login keychain is locked."]);
  assert.deepEqual(byId(view, "usage-local:a0-other0").kids, ["studio: Sign-in rejected, sign in again."]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer !", "·", "studio !"]);
});

test("an older remote copy beside a newer local copy keeps the local figures", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  const local = deferred();
  replies[""] = () => local.promise;
  const older = claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 10 } : l));
  replies.studio = answer([claude({ name: ".claude-s", folder: "/s", email: "m@example.com", usage: { ...claude().usage, limits: older } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-m:studio:a0-l0")).slice(0, 2), ["5-hour", "10%"]);
  now += 1000;
  local.resolve(answer([claude()]));
  await new Promise((r) => setImmediate(r));
  assert.equal(byId(view, "usage-m:studio:a0"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")).slice(0, 2), ["5-hour", "43%"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "studio"]);
});

test("two folders on one machine with the same sign-in are one card naming that machine once", async () => {
  replies[""] = answer([claude({ folder: "/a", email: "m@example.com" }), claude({ folder: "/b", email: "m@example.com" })]);
  const { view } = await start();
  assert.ok(byId(view, "usage-local:a0"));
  assert.equal(byId(view, "usage-local:a1"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer"]);
});

test("element ids keep a machine named like another machine's account apart", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "x", layout: "ready" }, { name: "x:a0", layout: "ready" }];
  replies.x = answer([claude({ label: "On X" })]);
  replies["x:a0"] = answer([claude({ label: "On Odd" })]);
  const { view } = await start();
  assert.match(flat(byId(view, "usage-m:x:a0-head")).join(" "), /On X/);
  assert.match(flat(byId(view, "usage-m:x%3Aa0:a0-head")).join(" "), /On Odd/);
});

test("folded, the row is Claude, then Codex, then OpenCode", async () => {
  replies[""] = answer([opencode(), codex(), claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a2-cell", "usage-local:a1-cell", "usage-local:a0-cell"]);
});

test("an OpenCode Go account folds to the bare OpenCode logo, as tall as the Claude logo, in its tightest window's blend", async () => {
  replies[""] = answer([opencode()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/opencode.svg", logoSize: 20, color: heat(64, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 16]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), [
    "OpenCode · Go · Acme Go · This computer",
    "5-hour 30% · in 2h 0m",
    "Weekly 64% · Wed 9am",
    "Monthly 50% · Dec 20",
  ].join("\n"));
});

test("an OpenCode Go account in error is the logo in the alert color, idle is grey, and the reason shows", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    opencode({ folder: "opencode/a1", keyId: "a1", email: "a@example.com", usage: { ok: false, error: "token-rejected", message: "OpenCode rejected the sign-in (HTTP 401). Sign in again with opencode auth login." } }),
    opencode({ folder: "opencode/b2", keyId: "b2", email: "b@example.com", usage: { ok: false, error: "no-go-plan", message: "This OpenCode account has no Go subscription." } }),
  ]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, "#alert");
  assert.equal(mark(view, "usage-local:a1-cell-face").color, "#dim");
  assert.match(tip(byId(view, "usage-local:a0-cell")), /Sign in again with opencode auth login\.$/);
  assert.match(tip(byId(view, "usage-local:a1-cell")), /has no Go subscription\.$/);
});

test("unfolded, an OpenCode Go card has the logo, the Go pill, and 5-hour, Weekly and Monthly rows in the blend", async () => {
  replies[""] = answer([opencode()]);
  const { view } = await start();
  const card = byId(view, "usage-local:a0");
  assert.deepEqual(card.kids.map((k) => k.id), ["usage-local:a0-head", "usage-local:a0-machines", "usage-local:a0-figures"]);
  assert.deepEqual(mark(view, "usage-local:a0-face"), { size: 10, icon: "mods/usage/opencode.svg", logoSize: 10, color: heat(64, "normal"), parts: 1, inner: 0, plain: true });
  assert.ok(flat(byId(view, "usage-local:a0-head")).includes("Go"));
  assert.deepEqual(byId(view, "usage-local:a0-figures").kids.map((k) => k.id), ["usage-local:a0-l0", "usage-local:a0-l1", "usage-local:a0-l2"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["5-hour", "30%", "in 2h 0m"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["Weekly", "64%", "Wed 9am"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l2")), ["Monthly", "50%", "Dec 20"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-l2"), "bg"), ["bg", heat(50, "normal")]);
});

test("one OpenCode account on two machines is one account naming both, and another account is its own", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([opencode()]);
  replies.studio = answer([opencode(), opencode({ folder: "opencode/ffff0000", keyId: "ffff0000", email: "other@example.com" })]);
  const { view } = await start({ expanded: false });
  assert.equal(cells(view).length, 2);
  assert.match(tip(byId(view, "usage-local:a0-cell")), /^OpenCode · Go · Acme Go · This computer, studio\n/);
});

test("folded, the row is Claude, Codex, OpenCode, then Cursor", async () => {
  replies[""] = answer([cursor(), opencode(), codex(), claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a3-cell", "usage-local:a2-cell", "usage-local:a1-cell", "usage-local:a0-cell"]);
});

test("a Cursor account folds to the bare Cursor logo, as tall as the Claude logo, in its tightest bucket's blend", async () => {
  replies[""] = answer([cursor()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/cursor.svg", logoSize: 20, color: heat(42.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 17.5]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), ["Cursor · Pro · This computer", "Plan 43% · Dec 29", "API 7% · Dec 29"].join("\n"));
});

test("unfolded, a Cursor card has the logo, the plan pill and Plan and API rows in the blend", async () => {
  replies[""] = answer([cursor()]);
  const { view } = await start();
  assert.deepEqual(mark(view, "usage-local:a0-face"), { size: 10, icon: "mods/usage/cursor.svg", logoSize: 10, color: heat(42.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.ok(flat(byId(view, "usage-local:a0-head")).includes("Pro"));
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["Plan", "43%", "Dec 29"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["API", "7%", "Dec 29"]);
  assert.deepEqual(call(barFill(view, "usage-local:a0-l1"), "bg"), ["bg", heat(7, "normal")]);
});

test("a Cursor account that is not signed in shows the reason in the alert color", async () => {
  colors = { blocked: "#alert" };
  replies[""] = answer([cursor({ keyId: null, folder: "cursor/none", plan: null, planType: null, usage: { ok: false, error: "not-signed-in", message: "The Cursor CLI is not signed in on this machine. Sign in with cursor-agent login." } })]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, "#alert");
  assert.match(tip(byId(view, "usage-local:a0-cell")), /Sign in with cursor-agent login\.$/);
});

test("a Pi sign-in to the same Claude account folds into the Claude account, which is used by Claude Code and Pi", async () => {
  replies[""] = answer([claude(), claude({ source: "pi", name: "pi", folder: "/Users/m/.pi/agent#anthropic", email: "m@example.com" })]);
  const { view } = await start();
  assert.equal(byId(view, "usage-local:a1"), null);
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["Claude", "Max (20x)", "Acme Inc"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-apps")), ["used by Claude Code · Pi"]);
  assert.doesNotMatch(shown(view), /via Pi/);
  store.set("view", JSON.stringify({ expanded: false }));
  const folded = await start({ expanded: false });
  assert.deepEqual(cells(folded.view).map((c) => c.id), ["usage-local:a0-cell"]);
  assert.match(tip(byId(folded.view, "usage-local:a0-cell")), /^Claude · Max \(20x\) · Acme Inc · This computer\nused by Claude Code · Pi\n5-hour 43%/);
});

test("a Pi sign-in to another Claude account is its own Claude account, used by Pi alone", async () => {
  replies[""] = answer([claude(), claude({ source: "pi", name: "pi", folder: "/p#anthropic", label: "Other Org", email: "other@example.com", organization: "Other Org" })]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a0-cell", "usage-local:a1-cell"]);
  assert.match(tip(byId(view, "usage-local:a1-cell")), /^Claude · Max \(20x\) · Other Org · This computer\nused by Pi\n/);
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-apps")), ["used by Claude Code"]);
  assert.deepEqual(flat(byId(open.view, "usage-local:a1-apps")), ["used by Pi"]);
  assert.deepEqual(flat(byId(open.view, "usage-local:a1-machines")), ["This computer"]);
});

test("two Claude accounts keep their own labels beside the same title", async () => {
  replies[""] = answer([claude(), claude({ folder: "/b", label: "Other Org", organization: "Other Org" })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-label")), ["Acme Inc"]);
  assert.deepEqual(flat(byId(view, "usage-local:a1-label")), ["Other Org"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")).slice(0, 2), flat(byId(view, "usage-local:a1-head")).slice(0, 2));
});

test("the used-by line names the app before Pi, whichever machine reported Pi first", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude({ source: "pi", name: "pi", folder: "/p#anthropic", email: "m@example.com" })]);
  replies.studio = answer([claude()]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-apps")), ["used by Claude Code · Pi"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-machines")), ["This computer", "·", "studio"]);
});

test("a Pi sign-in to the same Codex account folds into the ChatGPT account, used by Codex and Pi", async () => {
  replies[""] = answer([codex(), codex({ source: "pi", name: "pi", folder: "/p#openai-codex", email: "coder@example.com" })]);
  const { view } = await start({ expanded: false });
  assert.equal(cells(view).length, 1);
  assert.match(tip(byId(view, "usage-local:a0-cell")), /^ChatGPT · Pro · coder · This computer\nused by Codex · Pi\n5-hour 13%/);
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-apps")), ["used by Codex · Pi"]);
});

test("a stand-in label is not shown beside the title: Pi's unnamed Claude, a Codex label that is its plan, and Cursor", async () => {
  replies[""] = answer([
    claude({ source: "pi", name: "pi", folder: "/p#anthropic", label: "Claude", email: null, organization: null }),
    codex({ source: "pi", name: "pi", folder: "/p#openai-codex", label: "Pro", email: null }),
    cursor(),
  ]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["Claude", "Max (20x)"]);
  assert.deepEqual(flat(byId(view, "usage-local:a1-head")), ["ChatGPT", "Pro"]);
  assert.deepEqual(flat(byId(view, "usage-local:a2-head")), ["Cursor", "Pro"]);
  for (const i of [0, 1, 2]) assert.equal(byId(view, `usage-local:a${i}-label`), null);
});

test("app plans keep their app's name and list no apps", async () => {
  const kiro = { agent: "kiro", name: "kiro", folder: "/k", label: "Kiro", email: null, organization: null, keyId: null, plan: null, planType: null,
    usage: { ok: true, limits: [{ kind: "monthly_credits", usedPercent: 12.5, resetsAt: new Date(2026, 11, 20).toISOString() }] } };
  const kimi = { agent: "kimi", name: "kimi", folder: "/m", label: "Kimi", email: null, organization: null, keyId: null, plan: "Advanced", planType: "advanced",
    usage: { ok: true, limits: [{ kind: "weekly", usedPercent: 10, resetsAt: new Date(2026, 11, 2, 9, 0).toISOString() }] } };
  replies[""] = answer([opencode(), cursor(), copilot(), grok(), kiro, kimi]);
  const { view } = await start();
  const heads = [0, 1, 2, 3, 4, 5].map((i) => flat(byId(view, `usage-local:a${i}-head`)));
  assert.deepEqual(heads, [
    ["OpenCode", "Go", "Acme Go"],
    ["Cursor", "Pro"],
    ["GitHub Copilot", "Business", "octo-cat"],
    ["Grok", "SuperGrok", "grok"],
    ["Kiro"],
    ["Kimi", "Advanced"],
  ]);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.equal(byId(view, `usage-local:a${i}-apps`), null);
  assert.doesNotMatch(shown(view), /used by/);
});

test("an idle account found only through Pi asks to open Pi", async () => {
  replies[""] = answer([claude({ source: "pi", email: null, label: "Claude", usage: { ok: false, error: "idle", message: "m", expiredAt: null } })]);
  const { view } = await start();
  assert.match(shown(view), /open Pi to refresh/);
});

test("folded, Copilot comes after Cursor", async () => {
  replies[""] = answer([copilot(), cursor(), claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a2-cell", "usage-local:a1-cell", "usage-local:a0-cell"]);
});

test("a Copilot account folds to the bare Copilot logo, as tall as the Claude logo, in its allowance's blend", async () => {
  replies[""] = answer([copilot()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/copilot.svg", logoSize: 20, color: heat(62.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 25.5]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), ["GitHub Copilot · Business · octo-cat · This computer", "Credits 63% · Dec 20"].join("\n"));
});

test("unfolded, a Copilot card has one allowance row, or an unlimited row for an unlimited plan", async () => {
  replies[""] = answer([copilot(), copilot({ folder: "copilot/ff", keyId: "ff", label: "octo-dog", usage: { ok: true, limits: [], credits: { label: "Credits", unlimited: true } } })]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["Credits", "63%", "Dec 20"]);
  assert.deepEqual(flat(byId(view, "usage-local:a1-credits")), ["Credits", "unlimited"]);
  assert.equal(mark(view, "usage-local:a1-face").color, heat(0, null));
  store.set("view", JSON.stringify({ expanded: false }));
  const folded = await start({ expanded: false });
  assert.match(tip(byId(folded.view, "usage-local:a1-cell")), /\nCredits unlimited$/);
});

test("folded, Grok comes after Copilot, as the bare Grok logo in its weekly blend", async () => {
  replies[""] = answer([grok(), copilot(), claude()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a2-cell", "usage-local:a1-cell", "usage-local:a0-cell"]);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/grok.svg", logoSize: 20, color: heat(41.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 21]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), ["Grok · SuperGrok · grok · This computer", "Weekly 42% · Wed 9am"].join("\n"));
});

test("unfolded, a Grok card has its weekly row", async () => {
  replies[""] = answer([grok()]);
  const { view } = await start();
  assert.deepEqual(flat(byId(view, "usage-local:a0-l0")), ["Weekly", "42%", "Wed 9am"]);
  assert.ok(flat(byId(view, "usage-local:a0-head")).includes("SuperGrok"));
});

test("folded, Kiro comes after Grok, as the bare Kiro logo in its credits' blend, with a Credits card row", async () => {
  const kiro = { agent: "kiro", name: "kiro", folder: "/Users/m/kiro/data.sqlite3", label: "Kiro", email: null, organization: null, keyId: null, plan: null, planType: null,
    usage: { ok: true, limits: [{ kind: "monthly_credits", usedPercent: 12.5, resetsAt: new Date(2026, 11, 20).toISOString() }] } };
  replies[""] = answer([kiro, grok()]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a1-cell", "usage-local:a0-cell"]);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/kiro.svg", logoSize: 20, color: heat(12.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 16.5]);
  assert.equal(tip(byId(view, "usage-local:a0-cell")), ["Kiro · This computer", "Credits 13% · Dec 20"].join("\n"));
  store.set("view", JSON.stringify({ expanded: true }));
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-l0")), ["Credits", "13%", "Dec 20"]);
});

test("folded, Kimi comes after Kiro, as the bare Kimi logo in its tightest window's blend, with its rows unfolded", async () => {
  const kimi = { agent: "kimi", name: "kimi", folder: "/Users/m/.kimi-code", label: "Kimi", email: null, organization: null, keyId: null, plan: "Advanced", planType: "advanced",
    usage: { ok: true, limits: [
      { kind: "rolling", usedPercent: 69.5, resetsAt: new Date(START + 2 * 3600_000).toISOString() },
      { kind: "monthly", usedPercent: 25, resetsAt: new Date(2026, 11, 20).toISOString() },
    ] } };
  const kiro = { agent: "kiro", name: "kiro", folder: "/Users/m/kiro/data.sqlite3", label: "Kiro", email: null, organization: null, keyId: null, plan: null, planType: null,
    usage: { ok: true, limits: [{ kind: "monthly_credits", usedPercent: 12.5, resetsAt: new Date(2026, 11, 20).toISOString() }] } };
  replies[""] = answer([kimi, kiro]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a1-cell", "usage-local:a0-cell"]);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/kimi.svg", logoSize: 20, color: heat(69.5, "normal"), parts: 1, inner: 0, plain: true });
  assert.deepEqual(call(byId(view, "usage-local:a0-cell-face"), "w"), ["w", 21]);
  store.set("view", JSON.stringify({ expanded: true }));
  const open = await start();
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-l0")), ["5-hour", "70%", "in 2h 0m"]);
  assert.deepEqual(flat(byId(open.view, "usage-local:a0-l1")), ["Monthly", "25%", "Dec 20"]);
});

test("each account it can draw goes to the shared ring list, each with its own worst limit's figure, the colour the mod gives that figure, a reset and its own logo", async () => {
  replies[""] = answer([claude(), codex()]);
  const { view } = await start();
  view.render();
  const { accounts } = sharedStore.get("usage.rings");
  assert.deepEqual(accounts.map((a) => a.percent), [86, 91]);
  assert.deepEqual(accounts.map((a) => a.color), [heat(86, "warning"), heat(91, "normal")]);
  assert.notEqual(accounts[0].color, accounts[1].color);
  for (const a of accounts) {
    assert.ok(a.reset);
    assert.ok(a.logo.startsWith("mods/usage/"));
    assert.equal(a.stale, false);
  }
  assert.notEqual(accounts[0].logo, accounts[1].logo);
});

test("each shared ring entry also carries its 5-hour session and its week, each with its own figure, colour and reset, and an account with neither window carries none", async () => {
  const kiro = { agent: "kiro", name: "kiro", folder: "/Users/m/kiro/data.sqlite3", label: "Kiro", email: null, organization: null, keyId: null, plan: null, planType: null,
    usage: { ok: true, limits: [{ kind: "monthly_credits", usedPercent: 12.5, resetsAt: new Date(2026, 11, 20).toISOString() }] } };
  replies[""] = answer([claude(), codex(), kiro]);
  const { view } = await start();
  view.render();
  const [own, chat, credits] = sharedStore.get("usage.rings").accounts;
  assert.deepEqual([own.session.percent, own.week.percent], [42.5, 86]);
  assert.deepEqual([own.session.color, own.week.color], [heat(42.5, "normal"), heat(86, "warning")]);
  assert.match(own.session.reset, /^in 3h/);
  assert.equal(own.week.reset, own.reset);
  assert.notEqual(own.session.reset, own.week.reset);
  assert.deepEqual([chat.session.percent, chat.week.percent], [12.5, 91]);
  assert.deepEqual([chat.session.color, chat.week.color], [heat(12.5, "normal"), heat(91, "normal")]);
  assert.match(chat.session.reset, /^in 2h/);
  assert.deepEqual([credits.session, credits.week, credits.percent], [null, null, 12.5]);
});

test("a Claude account with credits on shares its credits' used percent and bare reset date, and one with no reset known shares a null reset", async () => {
  const on = { ...claude().usage.credits, usedPercent: 88, resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([
    claude({ folder: "/a", usage: { ...claude().usage, credits: on } }),
    claude({ folder: "/b", usage: { ...claude().usage, credits: { ...on, resetsAt: null } } }),
  ]);
  const { view } = await start();
  view.render();
  const [dated, undated] = sharedStore.get("usage.rings").accounts;
  assert.equal(dated.credits.percent, 88);
  assert.equal(dated.credits.reset, "Dec 1");
  assert.equal(undated.credits.percent, 88);
  assert.equal(undated.credits.reset, null);
  assert.deepEqual(Object.keys(dated.credits).sort(), ["color", "percent", "reset"]);
});

test("the shared credits colour is the one the Credits row draws, at normal severity, at a warning and when capped", async () => {
  colors = { ansi5: "#purple", blocked: "#high", ansi1: "#crit" };
  const credits = claude().usage.credits;
  replies[""] = answer([
    claude({ folder: "/a", usage: { ...claude().usage, credits: { ...credits, severity: "normal" } } }),
    claude({ folder: "/b", usage: { ...claude().usage, credits: { ...credits, severity: "warning" } } }),
    claude({ folder: "/c", usage: { ...claude().usage, credits: { ...credits, enabled: false, capped: true } } }),
  ]);
  const { view } = await start();
  view.render();
  const shades = sharedStore.get("usage.rings").accounts.map((a) => a.credits.color);
  shades.forEach((shade, i) => assert.deepEqual(call(barFill(view, `usage-local:a${i}-credits`), "bg"), ["bg", shade]));
  assert.deepEqual(shades, ["#purple", "#high", "#crit"]);
});

test("a Claude account at its spend cap shares 100 as its credits figure, even with credits switched off", async () => {
  const capped = { ...claude().usage.credits, enabled: false, capped: true, usedPercent: 40, disabledReason: "out_of_credits", resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: capped } })]);
  const { view } = await start();
  view.render();
  const [ring] = sharedStore.get("usage.rings").accounts;
  assert.equal(ring.credits.percent, 100);
  assert.equal(ring.credits.reset, "Dec 1");
});

test("the shared credits figure is null for credits that are off and not capped, for no credits read, and for Codex and Copilot credits", async () => {
  replies[""] = answer([
    claude({ folder: "/a", usage: { ...claude().usage, credits: { ...claude().usage.credits, enabled: false, disabledReason: "out_of_credits" } } }),
    claude({ folder: "/b", usage: { ...claude().usage, credits: null } }),
    codex(),
    codex({ folder: "/c", label: "Unlimited", usage: { ...codex().usage, credits: { hasCredits: true, unlimited: true, balance: null } } }),
    copilot({ usage: { ...copilot().usage, credits: { label: "Credits", unlimited: true } } }),
  ]);
  const { view } = await start();
  view.render();
  const { accounts } = sharedStore.get("usage.rings");
  assert.equal(accounts.length, 5);
  for (const a of accounts) assert.equal(a.credits, null);
});

test("an account whose figures are kept from an earlier read shares its kept credits, marked stale", async () => {
  replies[""] = answer([claude({ usage: { ...claude().usage, credits: { ...claude().usage.credits, usedPercent: 88 } } })]);
  const { view, cx } = await start();
  view.render();
  replies[""] = answer([claude({ usage: { ok: false, error: "idle", message: "m", expiredAt: null } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  view.render();
  const [ring] = sharedStore.get("usage.rings").accounts;
  assert.equal(ring.stale, true);
  assert.equal(ring.credits.percent, 88);
});

test("the shared ring list carries only what a ring needs: no account email, label or organization, no machine name and no money amount", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude({ label: "m@example.com" })]);
  replies.studio = answer([codex({ label: "coder@example.com" })]);
  const { view } = await start();
  view.render();
  const { accounts } = sharedStore.get("usage.rings");
  assert.equal(accounts.length, 2);
  for (const a of accounts) {
    assert.deepEqual(Object.keys(a).sort(), ["color", "credits", "logo", "name", "percent", "ratio", "reset", "session", "stale", "week"]);
    for (const w of [a.session, a.week]) assert.deepEqual(Object.keys(w).sort(), ["color", "percent", "reset"]);
  }
  const text = JSON.stringify(accounts);
  for (const secret of ["example.com", "studio", "Acme", "USD", "$", "amountMinor", "1250", "12.50", "30000", "300.00"]) assert.ok(!text.includes(secret), secret);
});

test("an account it cannot draw stays out of the shared ring list", async () => {
  replies[""] = answer([claude(), claude({ agent: "mystery", email: "x@example.com", label: "Mystery" })]);
  const { view } = await start();
  view.render();
  assert.equal(sharedStore.get("usage.rings").accounts.length, 1);
});

test("an account with no figures yet still gets a ring, with no figure and no reset", async () => {
  replies[""] = answer([claude({ usage: { ok: false, error: "expired" } })]);
  const { view } = await start();
  view.render();
  const [ring] = sharedStore.get("usage.rings").accounts;
  assert.equal(ring.percent, null);
  assert.equal(ring.reset, null);
});

test("a render that changes nothing writes the shared ring list once", async () => {
  const { view } = await start();
  view.render();
  view.render();
  assert.equal(sharedWrites.filter((key) => key === "usage.rings").length, 1);
});

test("during herdr-app check the mod writes no shared ring list", async () => {
  isChecking = true;
  const { view } = await start();
  view.render();
  assert.equal(sharedWrites.length, 0);
});

test("headless, it still probes and publishes, but draws nothing and never resizes its block", async () => {
  given = { headless: true };
  const { view } = await start({ expanded: false });
  const drawn = view.render().node;
  assert.equal(calls.length, 1);
  assert.equal(drawn.kids.length, 0);
  assert.equal(sharedStore.get("usage.rings").accounts.length, 1);
  view.measured("rowHeight", { height: 40 });
  assert.deepEqual(resized, []);
});

test("without headless, the same measure resizes its block, so the headless test above is measuring the guard", async () => {
  const { view } = await start({ expanded: false });
  view.render();
  view.measured("rowHeight", { height: 40 });
  assert.ok(resized.some((r) => r.name === "layout.resize"));
});

const WINDOW = { mod: "usage", kind: "dialog", props: { part: "window" } };
const opened = () => overlays.map((o) => (o.closed ? o : { mod: o.mod, kind: o.kind, props: o.props }));

function openWin(overlay = "overlay-9") {
  given = { part: "window", overlay };
  const view = new Usage();
  const cx = context();
  view.init({}, cx);
  return { view, cx };
}

const meters = (view, card) => {
  const found = [];
  const walk = (node) => {
    if (typeof node === "string") return;
    if (new RegExp(`^${card}-l\\d+$`).test(node.id ?? "") && call(node, "role")?.[1] === "meter") found.push(node.id);
    node.kids.forEach(walk);
  };
  walk(view.render().node);
  return found;
};
const press = (view, cx, key) => call(view.render().node, "on_key_down")[1]({ key }, cx);
const pick = (view, cx, id) => call(byId(view, `usage-window-tab-${id}`), "on_click")[1]({}, cx);

test("a click on a logo in the folded row opens the Usage window as a dialog and leaves the fold alone", async () => {
  const { view } = await start({ expanded: false });
  call(byId(view, "usage-local:a0-cell"), "on_click")[1]({}, context());
  assert.deepEqual(opened(), [WINDOW]);
  assert.equal(byId(view, "usage-local:a0-figures"), null);
  assert.equal(store.get("view"), undefined);
  assert.deepEqual(call(byId(view, "usage-local:a0-cell"), "role"), ["role", "button"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-cell"), "accessibility_label"), ["accessibility_label", "Claude, open the Usage window"]);
});

test("a click on a card in the unfolded list opens the Usage window", async () => {
  const { view } = await start();
  call(byId(view, "usage-local:a0"), "on_click")[1]({}, context());
  assert.deepEqual(opened(), [WINDOW]);
  assert.deepEqual(call(byId(view, "usage-local:a0"), "role"), ["role", "button"]);
});

test("the refresh button still refreshes and opens no window", async () => {
  const { view, cx } = await start();
  call(byId(view, "usage-refresh"), "on_click")[1]({}, cx);
  assert.deepEqual(overlays, []);
});

test("another mod opens the window with the usage.window command, also while the block is headless", async () => {
  given = { headless: true };
  await start({ expanded: false });
  assert.equal(commands.length, 1);
  commands.shift()("focus");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(overlays, []);
  commands.shift()("window");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened(), [WINDOW]);
  assert.equal(commands.length, 1);
});

test("during herdr-app check the block waits for no command", async () => {
  isChecking = true;
  (await start()).view.render();
  assert.equal(commands.length, 0);
});


test("the window copy runs no probe, starts no probe timer, waits for no command and shares nothing", async () => {
  const { cx } = openWin();
  await cx.settle();
  assert.equal(calls.length, 0);
  assert.deepEqual(cx.timers.map((x) => x.ms), [60_000]);
  assert.equal(commands.length, 0);
  assert.deepEqual(sharedWrites, []);
});

test("the window has the title Usage, the three tabs, and a close button, each with a spoken label", async () => {
  const { view } = openWin();
  const root = view.render().node;
  assert.deepEqual(call(root, "role"), ["role", "dialog"]);
  assert.deepEqual(flat(byId(view, "usage-window-title")), ["Usage"]);
  for (const [i, label] of ["Limits", "Projects", "Trends"].entries()) {
    const tab = byId(view, `usage-window-tab-${label.toLowerCase()}`);
    assert.deepEqual(call(tab, "role"), ["role", "tab"]);
    assert.deepEqual(call(tab, "accessibility_label"), ["accessibility_label", label]);
    assert.deepEqual(call(tab, "set_position"), ["set_position", i + 1, 3]);
    assert.ok(call(tab, "tab_index"));
    assert.ok(call(tab, "track_focus"));
  }
  const close = byId(view, "usage-window-close");
  assert.deepEqual(call(close, "accessibility_label"), ["accessibility_label", "Close the Usage window"]);
  assert.ok(call(close, "tab_index"));
  assert.ok(call(close, "track_focus"));
});

test("the window takes the keyboard when it opens, but not during herdr-app check", async () => {
  const { cx } = openWin();
  assert.equal(cx.handles[0].focused, true);
  isChecking = true;
  const checked = openWin();
  assert.equal(checked.cx.handles.some((h) => h.focused), false);
  assert.equal(checked.cx.timers.length, 0);
});

test("Limits shows one bar per limit of every account, with the name, percent and reset", async () => {
  replies[""] = answer([claude(), codex()]);
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(meters(view, "win-usage-local:a0").length, 3);
  assert.deepEqual(meters(view, "win-usage-local:a1").length, 4);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")), ["5-hour", "43%", "resets in 3h 0m"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l1")), ["Weekly", "86%", "resets Wed 9am"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l2")), ["Sonnet", "3%", "not started"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a1-l2")).slice(0, 2), ["Code review · Weekly", "5%"]);
  assert.deepEqual(call(byId(view, "win-usage-local:a0-l0"), "accessibility_label"), ["accessibility_label", "5-hour, 43% used, resets in 3h 0m"]);
});

test("a Limits card shows the logo, account, plan, label, machines, email and apps", async () => {
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.equal(call(byId(view, "win-usage-local:a0-face").kids[0], "icon")[1], "mods/usage/claude.svg");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-name")), ["Claude"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-plan")), ["Max (20x)"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-label")), ["Acme Inc"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-machines")), ["This computer"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-who")), ["m@example.com · used by Claude Code"]);
  assert.match(call(byId(view, "win-usage-local:a0"), "accessibility_label")[1], /^Claude · Max \(20x\) · Acme Inc · This computer\nused by Claude Code\n5-hour 43%/);
});

test("Limits shows credits with their amounts, and the spend cap when it is hit", async () => {
  replies[""] = answer([
    claude(),
    claude({ folder: "/b", label: "Capped", usage: { ...claude().usage, credits: { ...claude().usage.credits, usedPercent: 100, capped: true, resetsAt: new Date(2026, 11, 20).toISOString() } } }),
    codex(),
  ]);
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-credits")), ["Credits", "4%", "$12.50 used of $300.00 · auto-reload on"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a1-credits")).slice(-1), ["You've hit your monthly spend limit · Resets Dec 20"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a2-credits")), ["Credits", "balance 12.50"]);
});

test("Limits names sign-in and network problems, and shows kept figures fainter", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }];
  replies[""] = answer([
    claude({ folder: "/a", label: "Locked", plan: null, usage: { ok: false, error: "keychain-locked", message: "The keychain is locked." } }),
    { agent: "gemini", name: "gemini", folder: "/g", label: "gem", usage: { ok: true, limits: [], credits: null } },
  ]);
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-notices")), ["down · Unreachable · Herdr cannot reach this machine"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-notice")), ["The keychain is locked."]);
  assert.equal(byId(view, "win-usage-local:a0-figures"), null);
  assert.deepEqual(flat(byId(view, "win-usage-local:a1-notice")), ["This mod cannot show gemini accounts yet"]);
});

test("after a failed refresh, Limits keeps the last figures, fainter, under the reason", async () => {
  const { view: block, cx } = await start();
  block.render();
  replies[""] = { code: 1, stdout: "", stderr: "boom\n" };
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  block.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.match(flat(byId(view, "win-notices"))[0], /boom/);
  assert.deepEqual(call(byId(view, "win-usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
});

test("Limits shows one account found on several machines as one card naming each machine, and each other machine's problem", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies.studio = answer([claude({ name: ".claude-x", folder: "/x", email: "m@example.com", usage: { ok: false, error: "keychain-locked", message: "Locked there." } })]);
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.equal(byId(view, "win-usage-m:studio:a0"), null);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-machines")), ["This computer", "·", "studio !"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-other0")), ["studio: Locked there."]);
});

const columnsOf = (view) => byId(view, "win-cards").kids.map((col) => col.kids.map((c) => c.id));
const short = (n) => claude({ folder: `/Users/m/.claude-${n}`, usage: { ok: true, limits: claude().usage.limits.slice(0, 2), credits: null } });
const lone = () => codex({ usage: { ok: true, limitReached: false, limits: codex().usage.limits.slice(0, 1), credits: null } });

test("Limits puts the cards in two columns, and one in a narrow window", async () => {
  replies[""] = answer([claude(), codex(), opencode()]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.equal(columnsOf(view).length, 2);
  assert.equal(columnsOf(view).flat().length, 3);
  const before = cx.notified;
  call(view.render().node, "on_size_change")[1]({ width: 500, height: 400 }, cx);
  assert.equal(cx.notified, before + 1);
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0", "win-usage-local:a1", "win-usage-local:a2"]]);
  grows(byId(view, "win-col-0"));
  call(view.render().node, "on_size_change")[1]({ width: 480, height: 400 }, cx);
  assert.equal(cx.notified, before + 1);
});

test("Limits places each card in the column that is shortest so far, so a short third card sits under the short first one", async () => {
  replies[""] = answer([short(1), claude(), lone()]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0", "win-usage-local:a2"], ["win-usage-local:a1"]]);
});

test("Limits starts the columns left to right in account order, and puts a card under the tall one once the other column grows past it", async () => {
  replies[""] = answer([claude(), short(1), short(2), short(3)]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0", "win-usage-local:a3"], ["win-usage-local:a1", "win-usage-local:a2"]]);
});

const grows = (col) => {
  assert.ok(call(col, "flex_1"));
  assert.deepEqual(call(col, "min_w"), ["min_w", 0]);
  assert.deepEqual(col.calls.filter(([k]) => /^p[xytrbl]?$/.test(k)), []);
};

for (const [name, accounts] of [["one account", [claude()]], ["an odd number of accounts", [claude(), codex(), opencode()]], ["an even number of accounts", [claude(), codex()]]]) {
  test(`Limits gives each of the two columns an equal share of the width with ${name}, so every card has the same width`, async () => {
    replies[""] = answer(accounts);
    (await start()).view.render();
    const { view, cx } = openWin();
    pick(view, cx, "limits");
    const cols = byId(view, "win-cards").kids;
    assert.equal(cols.length, 2);
    for (const col of cols) grows(col);
    for (const card of cols.flatMap((c) => c.kids)) assert.deepEqual(card.calls.filter(([k]) => k.startsWith("flex") || k === "w" || k === "w_full"), []);
  });
}

test("Limits puts a third card under the second when the second is the short one", async () => {
  replies[""] = answer([claude(), short(1), lone()]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0"], ["win-usage-local:a1", "win-usage-local:a2"]]);
});

const third = (view) => columnsOf(view).findIndex((col) => col.includes("win-usage-local:a2"));

test("Limits counts a reason line and a kept-figures line in a card's height, and keeps the placement as the reason's time moves on", async () => {
  const { view: block, cx } = await start();
  replies[""] = answer([short(1), short(2), lone()]);
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  block.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.equal(third(view), 0);
  now += REFRESH_MS;
  replies[""] = answer([
    claude({ folder: "/Users/m/.claude-1", usage: { ok: false, error: "idle", message: "m", expiredAt: now - 3600_000 } }),
    short(2),
    lone(),
  ]);
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  block.render();
  assert.ok(byId(view, "win-usage-local:a0-notice"));
  assert.ok(byId(view, "win-usage-local:a0-kept"));
  const placed = columnsOf(view);
  assert.equal(third(view), 1);
  const idle = flat(byId(view, "win-usage-local:a0-notice"));
  now += 24 * 3600_000;
  assert.notDeepEqual(flat(byId(view, "win-usage-local:a0-notice")), idle);
  assert.deepEqual(columnsOf(view), placed);
});

test("Limits counts another machine's reason line in a merged card's height", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([short(1), short(2), lone()]);
  replies.studio = answer([claude({ name: ".claude-x", folder: "/x", email: short(1).email, usage: { ok: false, error: "keychain-locked", message: "Locked there." } })]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.ok(byId(view, "win-usage-local:a0-other0"));
  assert.equal(third(view), 1);
});

const empty = (folder) => claude({ folder, usage: { ok: true, limits: [], credits: null } });
const locked = (folder) => claude({ folder, plan: null, usage: { ok: false, error: "keychain-locked", message: "The keychain is locked." } });
const gemini = (folder) => ({ agent: "gemini", name: "gemini", folder, label: "gem", email: `${folder.slice(1)}@example.com`, usage: { ok: true, limits: [], credits: null } });

test("Limits counts the not-supported line of an agent the mod does not know in a card's height", async () => {
  replies[""] = answer([locked("/a"), gemini("/g"), gemini("/h")]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.ok(byId(view, "win-usage-local:a0-notice"));
  assert.equal(byId(view, "win-usage-local:a0-figures"), null);
  assert.ok(byId(view, "win-usage-local:a1-notice"));
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0", "win-usage-local:a2"], ["win-usage-local:a1"]]);
});

test("Limits counts a reason line in a card's height when the card has no figures", async () => {
  replies[""] = answer([locked("/a"), empty("/b"), gemini("/g")]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0"], ["win-usage-local:a1", "win-usage-local:a2"]]);
});

test("Limits counts the gap above an empty figures box in a card's height", async () => {
  replies[""] = answer([empty("/a"), opencode({ email: null, usage: { ok: false, error: "token-rejected", message: "Rejected." } }), gemini("/g")]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.ok(byId(view, "win-usage-local:a0-figures"));
  assert.equal(byId(view, "win-usage-local:a1-who"), null);
  assert.ok(byId(view, "win-usage-local:a1-notice"));
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0"], ["win-usage-local:a1", "win-usage-local:a2"]]);
});

test("Limits counts the kept-figures line in a card's height", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([short(1), short(2), lone()]);
  replies.studio = answer([claude({ name: ".claude-x", folder: "/x", email: short(2).email, usage: { ok: false, error: "keychain-locked", message: "Locked there." } })]);
  const { view: block, cx } = await start();
  block.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.ok(byId(view, "win-usage-local:a1-other0"));
  assert.equal(third(view), 0);
  now += REFRESH_MS;
  replies[""] = answer([claude({ folder: "/Users/m/.claude-1", usage: { ok: false, error: "idle", message: "m", expiredAt: now - 3600_000 } }), short(2), lone()]);
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  block.render();
  assert.ok(byId(view, "win-usage-local:a0-notice"));
  assert.ok(byId(view, "win-usage-local:a0-kept"));
  assert.ok(byId(view, "win-usage-local:a1-other0"));
  assert.equal(third(view), 1);
});

test("Limits counts a credits meter with its detail and note as taller than one credits line", async () => {
  const credits = (folder, c) => claude({ folder, usage: { ok: true, limits: claude().usage.limits.slice(0, 2), credits: { ...claude().usage.credits, ...c } } });
  replies[""] = answer([
    credits("/a", { capped: true, usedPercent: 100, resetsAt: new Date(2026, 11, 20).toISOString() }),
    credits("/b", { enabled: false, disabledReason: "out_of_credits" }),
    lone(),
  ]);
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  assert.equal(flat(byId(view, "win-usage-local:a0-credits")).length, 4);
  assert.equal(flat(byId(view, "win-usage-local:a1-credits")).length, 2);
  assert.equal(third(view), 1);
});

test("Limits keeps the placement between redraws while the figures stay the same, with the notices above the cards", async () => {
  replies[""] = answer([short(1), claude(), lone()]);
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }];
  (await start()).view.render();
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  const first = columnsOf(view);
  now += 60_000;
  assert.deepEqual(columnsOf(view), first);
  assert.deepEqual(columnsOf(view), [["win-usage-local:a0", "win-usage-local:a2"], ["win-usage-local:a1"]]);
  const rows = byId(view, "usage-window-rows").kids;
  assert.deepEqual(rows.map((r) => r.id), ["win-notices", "win-cards"]);
});

test("the window follows the shared figures while it is open", async () => {
  const { view: block, cx } = await start();
  block.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "43%"]);
  now += 60_000;
  const fresher = claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 70 } : l));
  replies[""] = answer([claude({ usage: { ...claude().usage, limits: fresher } })]);
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  block.render();
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "70%"]);
});


test("Trends can be chosen and shows the range and the cost or tokens switch, with no chart before a read", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "trends");
  assert.deepEqual(call(byId(view, "usage-window-tab-trends"), "aria_selected"), ["aria_selected", true]);
  assert.ok(byId(view, "usage-window-range"));
  assert.ok(byId(view, "usage-window-metric"));
  assert.equal(byId(view, "trend-total"), null);
  assert.equal(byId(view, "trend-empty"), null);
  pick(view, cx, "limits");
});

const crow = (o = {}) => ({ day: dayOf(START), agent: "claude", home: "/Users/m/.claude", project: "/Users/m/Developer/shop", model: "claude-opus-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, messages: 1, recordedCost: null, ...o });
const scanFailed = (error) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 4, ok: false, error }) });
const wakes = () => resized.filter((r) => r.name === "usage.scan").length;
const minute = (win) => win.cx.timers.find((x) => x.ms === 60_000).handler(win.cx);

async function projects() {
  const block = await start();
  const win = openWin();
  pick(win.view, win.cx, "projects");
  win.view.render();
  return { block, win };
}

async function deliver(block, command = "scan") {
  commands.shift()(command);
  await block.cx.settle();
}

const groupsOf = (view) => byId(view, "proj-accounts")?.kids ?? [];
const isOpen = (view, g) => call(byId(view, `${g.id}-sum`), "accessibility_label")[1].endsWith(", expanded");
const toggle = (view, g) => call(byId(view, `${g.id}-sum`), "on_click")[1]({}, context());
function openAll(view) {
  for (const g of groupsOf(view)) if (!isOpen(view, g)) toggle(view, g);
}
const projectCards = (view) => {
  openAll(view);
  return groupsOf(view).flatMap((g) => find(g, `${g.id}-projects`)?.kids ?? []);
};
const cards = (view) => projectCards(view).map((k) => flat(find(k, `${k.id}-name`))[0]);
const spins = (node) => (typeof node === "string" ? false : node.calls.some(([k]) => k === "spin") || node.kids.some(spins));

test("Projects asks the block once for a scan of each machine and shows one card per project, most expensive first, one project on two machines as one", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }, { name: "lab", layout: "loading" }];
  scanReplies[""] = scanned([crow({ project: "/r/cheap", input: 1e6 }), crow({ project: "/Users/m/Developer/dear", input: 3e6 })], [{ day: dayOf(START), agent: "claude", home: "/Users/m/.claude", project: "/r/cheap", seconds: 3600 }]);
  scanReplies.studio = scanned([crow({ project: "/home/m/src/dear", input: 1e6 })]);
  const { block, win } = await projects();
  assert.equal(wakes(), 1);
  assert.equal(scans.length, 0);
  await deliver(block);
  assert.deepEqual(scans.map((s) => s.options.on), [null, "studio"]);
  for (const s of scans) {
    assert.equal(s.command, "/bin/sh");
    assert.equal(s.args[3], SCANNER);
    assert.equal(s.args[s.args.indexOf("--since") + 1], dayOf(START, 89));
  }
  assert.deepEqual(cards(win.view), ["dear", "cheap"]);
  win.view.render();
  block.view.tick(block.cx);
  await deliver(block);
  assert.equal(scans.length, 2);
  pick(win.view, win.cx, "limits");
});

test("no scan starts before the Projects tab is shown, and none after the window closes", async () => {
  const block = await start();
  const win = openWin();
  pick(win.view, win.cx, "limits");
  win.view.render();
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.equal(scans.length, 0);
  pick(win.view, win.cx, "projects");
  win.view.render();
  press(win.view, win.cx, "escape");
  now += 3 * 60_000;
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.equal(scans.length, 0);
  pick(win.view, win.cx, "limits");
});

test("the block's own tick starts a wanted scan when the scan command does not reach it", async () => {
  const { block, win } = await projects();
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.equal(scans.length, 1);
  pick(win.view, win.cx, "limits");
});

test("a draw never waits on a scan: the tab says a scan runs, keeps the figures it has while a newer one runs, and picks up the new ones", async () => {
  const { block, win } = await projects();
  const first = deferred();
  scanReplies[""] = () => first.promise;
  await deliver(block);
  assert.equal(byId(win.view, "proj-accounts"), null);
  assert.ok(spins(byId(win.view, "proj-notices")));
  assert.equal(byId(win.view, "proj-empty"), null);
  first.resolve(scanned([crow({ input: 1e6 })]));
  await block.cx.settle();
  assert.deepEqual(cards(win.view), ["shop"]);
  assert.ok(!spins(win.view.render().node));
  now += 5 * 60_000;
  minute(win);
  const second = deferred();
  scanReplies[""] = () => second.promise;
  await deliver(block);
  assert.equal(scans.length, 2);
  assert.deepEqual(cards(win.view), ["shop"]);
  assert.ok(spins(byId(win.view, "proj-notices")));
  second.resolve(scanned([crow({ input: 1e6 }), crow({ project: "/r/new", input: 9e6 })]));
  await block.cx.settle();
  assert.deepEqual(cards(win.view), ["new", "shop"]);
  pick(win.view, win.cx, "limits");
});

test("a remote whose scanner answers busy reads as a running scan in Projects and Trends, keeps the other figures, and is read again on the next tick once the other read ends", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  scanReplies.studio = scanFailed("busy");
  const { block, win } = await projects();
  await deliver(block);
  assert.deepEqual(cards(win.view), ["shop"]);
  const notices = byId(win.view, "proj-notices").kids;
  assert.equal(notices.length, 1);
  assert.ok(spins(notices[0]));
  pick(win.view, win.cx, "trends");
  assert.ok(spins(byId(win.view, "trend-notices")));
  assert.notEqual(byId(win.view, "trend-total"), null);
  pick(win.view, win.cx, "projects");
  scanReplies.studio = scanned([crow({ project: "/home/m/lab", input: 5e6 })]);
  now += TICK_MS;
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.deepEqual(scans.map((s) => s.options.on), [null, "studio", "studio"]);
  assert.deepEqual(cards(win.view), ["lab", "shop"]);
  assert.equal(byId(win.view, "proj-notices"), null);
  pick(win.view, win.cx, "limits");
});

test("busy answers that kept coming for more than 5 minutes are a fault, and a plain busy answer is not", async () => {
  const { noticeText } = await import("../mods/usage/projects.js");
  const reading = noticeText({ kind: "scanning", machine: null, first: false }, false);
  const stuck = noticeText({ kind: "failed", machine: null, code: "stuck", detail: null, kept: true }, false);
  assert.notEqual(reading.tone, "alert");
  assert.equal(reading.busy, true);
  assert.equal(stuck.tone, "alert");
  assert.notEqual(stuck.busy, true);
});

test("closing the window, switching tabs or changing the range during a scan throws nothing and starts no second scan of the machine", async () => {
  const { block, win } = await projects();
  const running = deferred();
  scanReplies[""] = () => running.promise;
  await deliver(block);
  call(byId(win.view, "usage-window-range-7"), "on_click")[1]({}, win.cx);
  pick(win.view, win.cx, "limits");
  pick(win.view, win.cx, "projects");
  win.view.render();
  press(win.view, win.cx, "escape");
  await win.view.close();
  const again = openWin("overlay-2");
  pick(again.view, again.cx, "projects");
  again.view.render();
  block.view.tick(block.cx);
  while (commands.length > 1) commands.shift()("scan");
  await block.cx.settle();
  assert.equal(scans.length, 1);
  running.resolve(scanned([crow({ input: 1e6 })]));
  await block.cx.settle();
  call(byId(again.view, "usage-window-range-30"), "on_click")[1]({}, again.cx);
  assert.deepEqual(cards(again.view), ["shop"]);
  pick(again.view, again.cx, "limits");
});

test("a block that closes during a scan leaves the machine not reading, and the next block copy may read it at once", async () => {
  const { block, win } = await projects();
  scanReplies[""] = () => new Promise(() => {});
  await deliver(block);
  assert.ok(spins(byId(win.view, "proj-notices")));
  await block.view.close();
  await flushed();
  assert.equal(savedFile().history[""].busy, null);
  assert.deepEqual(savedFile().blocks, {});
  assert.ok(!spins(win.view.render().node));
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.equal(scans.length, 1);
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  given = {};
  const next = await start();
  minute(win);
  next.view.tick(next.cx);
  await flushed(next.cx);
  assert.equal(scans.length, 2);
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "limits");
});

test("the range shows 7, 30 or 90 days, by click and by keyboard, and stays chosen for the next window", async () => {
  scanReplies[""] = scanned([crow({ day: dayOf(START, 10), input: 1e6 }), crow({ day: dayOf(START, 40), project: "/r/old", input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  const { view, cx } = win;
  const group = byId(view, "usage-window-range");
  assert.deepEqual(call(group, "role"), ["role", "radio_group"]);
  assert.ok(call(group, "accessibility_label"));
  for (const [i, d] of [7, 30, 90].entries()) {
    const b = byId(view, `usage-window-range-${d}`);
    assert.deepEqual(call(b, "role"), ["role", "radio_button"]);
    assert.deepEqual(call(b, "set_position"), ["set_position", i + 1, 3]);
    assert.ok(call(b, "accessibility_label"));
    assert.ok(call(b, "track_focus"));
    assert.ok(call(b, "tab_index"));
  }
  const selected = () => [7, 30, 90].filter((d) => call(byId(view, `usage-window-range-${d}`), "aria_selected")[1]);
  assert.deepEqual(selected(), [30]);
  assert.deepEqual(cards(view), ["shop"]);
  call(byId(view, "usage-window-range-7"), "on_click")[1]({}, cx);
  assert.deepEqual(selected(), [7]);
  assert.deepEqual(cards(view), []);
  assert.ok(byId(view, "proj-empty"));
  cx.handles[4].focus();
  press(view, cx, "right");
  press(view, cx, "right");
  assert.deepEqual(selected(), [90]);
  assert.equal(cx.handles[6].focused, true);
  assert.deepEqual(cards(view).sort(), ["old", "shop"]);
  assert.ok(byId(view, "usage-window-projects"));
  press(view, cx, "right");
  assert.deepEqual(selected(), [7]);
  cx.handles[5].focus();
  press(view, cx, "enter");
  assert.deepEqual(selected(), [30]);
  cx.handles[6].focus();
  press(view, cx, "space");
  assert.deepEqual(selected(), [90]);
  const next = openWin("overlay-3");
  assert.equal(call(byId(next.view, "usage-window-range-90"), "aria_selected")[1], true);
  call(byId(view, "usage-window-range-30"), "on_click")[1]({}, cx);
  cx.handles[2].focus();
  press(view, cx, "left");
  assert.ok(byId(view, "usage-window-limits"));
  assert.equal(cx.handles[1].focused, true);
  pick(view, cx, "limits");
});

test("every account and project bar is on one shared scale, with one part per priced model, so an account's bar is as long as its projects' bars together, the same model alike in every card, and a legend naming every model", async () => {
  scanReplies[""] = scanned([
    crow({ project: "/r/a", input: 3e6 }),
    crow({ project: "/r/a", model: "claude-sonnet-5-6", input: 1e6 }),
    crow({ project: "/r/a", agent: "codex", home: "/Users/m/.codex", model: "gpt-6.2-sol", input: 1e5 }),
    crow({ project: "/r/b", input: 1e6 }),
    crow({ project: "/r/b", model: "claude-new-9", input: 5 }),
  ]);
  const { block, win } = await projects();
  await deliver(block);
  const { view } = win;
  openAll(view);
  const segs = (id) => byId(view, `${id}-bar`).kids.map((k) => ({ w: parseFloat(call(k, "w")[1]), bg: call(k.kids[0], "bg")[1] }));
  const length = (parts) => parts.reduce((x, p) => x + p.w, 0);
  const byColor = (parts) => parts.reduce((m, p) => m.set(p.bg, (m.get(p.bg) ?? 0) + p.w), new Map());
  const [first, second] = groupsOf(view).map((g) => g.id);
  const a = segs("proj-0");
  const b = segs("proj-1");
  const c = segs("proj-2");
  assert.equal(a.length, 2);
  assert.equal(b.length, 1);
  assert.ok(Math.abs(length(segs(first)) - 100) < 1e-9);
  const own = byColor(segs(first));
  const parts = byColor([...a, ...b]);
  assert.deepEqual([...own.keys()].sort(), [...parts.keys()].sort());
  for (const [bg, w] of own) assert.ok(Math.abs(parts.get(bg) - w) < 1e-9, bg);
  assert.ok(length(segs(second)) > 0 && length(segs(second)) < length(a));
  assert.ok(Math.abs(length(c) - length(segs(second))) < 1e-9);
  assert.ok(Math.abs(a[0].w - 3 * b[0].w) < 1e-9);
  assert.equal(b[0].bg, a[0].bg);
  assert.notEqual(a[1].bg, a[0].bg);
  assert.equal(byId(view, "proj-1-models").kids.length, 2);
  const { modelName } = await import("../mods/usage/projects.js");
  assert.ok(flat(byId(view, "proj-1-model1")).join(" ").includes(modelName("claude", "claude-new-9")));
  for (const id of ["proj-0", "proj-0-bar", "proj-0-model0", "proj-1-model1"]) assert.ok(call(byId(view, id), "accessibility_label"), id);
  assert.deepEqual(call(byId(view, "proj-0"), "role"), ["role", "group"]);
  assert.ok(flat(byId(view, "proj-notices")).join(" ").includes(modelName("claude", "claude-new-9")));
  pick(view, win.cx, "limits");
});

test("a project whose models have no price draws no bar and is not shown as costing nothing", async () => {
  scanReplies[""] = scanned([crow({ model: "mystery", input: 5 })]);
  const { block, win } = await projects();
  await deliver(block);
  openAll(win.view);
  assert.equal(byId(win.view, "proj-0-bar"), null);
  const { usd } = await import("../mods/usage/projects.js");
  assert.ok(!flat(byId(win.view, "proj-0-cost")).join("").startsWith(usd(0)));
  pick(win.view, win.cx, "limits");
});

test("a failed machine, an unreadable agent folder and a scan out of time are each named, by machine when there are several", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  scanReplies[""] = scanned([crow({ input: 1e6 })], [], { complete: false, agents: { ...FOUND, codex: { status: "partial", error: "unreadable", unreadable: 3, paths: ["/Users/m/.codex/sessions/x"], files: 9 } }, stats: { filesRead: 1, bytesRead: 1, pending: 4, ms: 5 } });
  scanReplies.studio = scanFailed("no-python");
  const { block, win } = await projects();
  await deliver(block);
  const notes = byId(win.view, "proj-notices").kids;
  assert.equal(notes.length, 3);
  for (const n of notes) assert.deepEqual(call(n, "role"), ["role", "status"]);
  const { noticeText } = await import("../mods/usage/projects.js");
  const text = notes.map((n) => flat(n).join(" "));
  assert.deepEqual(text, [
    noticeText({ kind: "agent", machine: null, agent: "codex", status: "partial", code: "unreadable", count: 3, path: "/Users/m/.codex/sessions/x" }, true).text,
    noticeText({ kind: "pending", machine: null, files: 4 }, true).text,
    noticeText({ kind: "failed", machine: "studio", code: "no-python", detail: null, kept: false }, true).text,
  ]);
  assert.ok(text[0].includes("/Users/m/.codex/sessions/x"));
  assert.ok(text[2].includes("studio"));
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "limits");
});

test("every scanner failure code gets its own line, an unknown one still gets a line, and an OpenCode error names its path when it has one", async () => {
  const { noticeText } = await import("../mods/usage/projects.js");
  const codes = ["no-python", "old-python", "stuck", "no-script", "unreachable", "exit", "no-output", "unknown-form", "bad-arguments", "something-new"];
  const lines = codes.map((code) => noticeText({ kind: "failed", machine: null, code, detail: 3, kept: false }, false).text);
  for (const line of lines) assert.ok(line.length > 0);
  assert.equal(new Set(lines.slice(0, 6)).size, 6);
  assert.ok(lines[5].includes("3"));
  assert.notEqual(noticeText({ kind: "failed", machine: null, code: "stuck", kept: true }, false).text, noticeText({ kind: "failed", machine: null, code: "stuck", kept: false }, false).text);
  for (const code of ["opencode-unreadable", "opencode-unknown-form"]) {
    const n = { kind: "agent", machine: null, agent: "opencode", status: "error", code, count: 0 };
    assert.ok(noticeText({ ...n, path: "/Users/m/.local/share/opencode/opencode.db" }, false).text.includes("/Users/m/.local/share/opencode/opencode.db"));
    assert.ok(noticeText({ ...n, path: null }, false).text.length > 0);
  }
});

test("with no usage in the range, Projects says so; before any read it does not", async () => {
  const { block, win } = await projects();
  assert.equal(byId(win.view, "proj-empty"), null);
  await deliver(block);
  assert.ok(byId(win.view, "proj-empty"));
  assert.equal(byId(win.view, "proj-accounts"), null);
  pick(win.view, win.cx, "limits");
});

test("in a narrow window a card puts its name and cost on the first line and its time and tokens under them", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  const { view, cx } = win;
  openAll(view);
  const direct = () => byId(view, "proj-0-head").kids.map((k) => k.id);
  assert.ok(direct().includes("proj-0-cost"));
  call(view.render().node, "on_size_change")[1]({ width: 480, height: 400 }, cx);
  assert.ok(!direct().includes("proj-0-cost"));
  const [top, under] = byId(view, "proj-0-head").kids;
  assert.ok(find(top, "proj-0-name") && find(top, "proj-0-cost"));
  assert.ok(find(under, "proj-0-time") && find(under, "proj-0-in") && find(under, "proj-0-out"));
  assert.ok(call(byId(view, "proj-0-name"), "truncate"));
  pick(view, cx, "limits");
});

test("no project name, folder or machine name reaches shared state or local storage", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  scanReplies[""] = scanned([crow({ project: "/Users/m/Developer/secret-shop", input: 1e6 })], [{ day: dayOf(START), agent: "claude", home: "/Users/m/.claude", project: "/Users/m/Developer/secret-shop", seconds: 60 }]);
  scanReplies.studio = scanned([crow({ project: "/home/m/hidden-lab", input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  block.view.render();
  assert.deepEqual(cards(win.view).sort(), ["hidden-lab", "secret-shop"]);
  for (const secret of ["secret-shop", "hidden-lab", "/Users/m/Developer", "/home/m", "studio"]) assert.ok(!sharedValues.join("\n").includes(secret), `${secret} reached shared state`);
  for (const secret of ["secret-shop", "hidden-lab", "/Users/m/Developer", "/home/m"]) assert.ok(![...store.values()].join("\n").includes(secret), `${secret} reached local storage`);
  pick(win.view, win.cx, "limits");
});

test("Left on the range steps back and wraps from the first part to the last", async () => {
  const { block, win } = await projects();
  await deliver(block);
  const { view, cx } = win;
  const selected = () => [7, 30, 90].filter((d) => call(byId(view, `usage-window-range-${d}`), "aria_selected")[1]);
  cx.handles[5].focus();
  press(view, cx, "left");
  assert.deepEqual(selected(), [7]);
  assert.equal(cx.handles[4].focused, true);
  press(view, cx, "left");
  assert.deepEqual(selected(), [90]);
  assert.equal(cx.handles[6].focused, true);
  assert.ok(byId(view, "usage-window-projects"));
  call(byId(view, "usage-window-range-30"), "on_click")[1]({}, cx);
  pick(view, cx, "limits");
});

test("the change count rises when a scan starts and again when it settles", async () => {
  const { block, win } = await projects();
  const running = deferred();
  scanReplies[""] = () => running.promise;
  const count = () => sharedWrites.filter((k) => k === "usage.changed").length;
  const before = count();
  await deliver(block);
  const started = count();
  assert.ok(started > before);
  running.resolve(scanned([crow({ input: 1 })]));
  await flushed(block.cx);
  assert.ok(count() > started);
  pick(win.view, win.cx, "limits");
});

test("after midnight the block's tick moves each range on by a day", async () => {
  scanReplies[""] = scanned([crow({ day: dayOf(START, 6), input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  call(byId(win.view, "usage-window-range-7"), "on_click")[1]({}, win.cx);
  assert.deepEqual(cards(win.view), ["shop"]);
  now += 86_400_000;
  assert.deepEqual(cards(win.view), ["shop"]);
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.deepEqual(cards(win.view), []);
  call(byId(win.view, "usage-window-range-30"), "on_click")[1]({}, win.cx);
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "limits");
});

test("during herdr-app check the Projects tab starts no scan and changes no scan state", async () => {
  isChecking = true;
  const block = await start();
  const win = openWin();
  pick(win.view, win.cx, "projects");
  win.view.render();
  block.view.tick(block.cx);
  await block.cx.settle();
  assert.equal(scans.length, 0);
  assert.equal(wakes(), 0);
  assert.equal(history.wanted, 0);
  assert.equal(history.machines.size, 0);
  pick(win.view, win.cx, "limits");
});

test("a card shows the project's own figures, and its spoken label carries them, with a priced, a partly priced and an unpriced model", async () => {
  const { usd, tokens, hours, costText, spoken, modelName } = await import("../mods/usage/projects.js");
  const { summarize } = await import("../mods/usage/history.js");
  scanReplies[""] = scanned([
    crow({ input: 1e6, output: 2000, cacheRead: 5e6, cacheWrite: 1000 }),
    crow({ model: "free-model", recordedCost: 1.25, input: 10 }),
    crow({ model: "free-model", input: 20 }),
    crow({ model: "mystery", input: 30 }),
  ], [{ day: dayOf(START), agent: "claude", home: "/Users/m/.claude", project: "/Users/m/Developer/shop", seconds: 5400 }]);
  const { block, win } = await projects();
  await deliver(block);
  const { view } = win;
  const [p] = summarize([{ name: null, layout: "ready" }], 30).projects;
  assert.equal(p.input, 1e6 + 5e6 + 1000 + 10 + 20 + 30);
  openAll(view);
  assert.deepEqual(flat(byId(view, "proj-0-time")), [hours(5400)]);
  assert.ok(flat(byId(view, "proj-0-in"))[0].startsWith(tokens(p.input)));
  assert.ok(flat(byId(view, "proj-0-out"))[0].startsWith(tokens(2000)));
  assert.deepEqual(flat(byId(view, "proj-0-cost")), [costText(p)]);
  assert.ok(costText(p).startsWith(usd(p.cost)) && costText(p) !== usd(p.cost));
  const label = call(byId(view, "proj-0"), "accessibility_label")[1];
  assert.equal(label, spoken(p));
  for (const part of [usd(p.cost), hours(5400), tokens(p.input), tokens(p.uncached), tokens(2000)]) assert.ok(label.includes(part), part);
  const segments = byId(view, "proj-0-bar").kids.length;
  assert.equal(segments, 2);
  const legend = byId(view, "proj-0-models").kids.map((k) => flat(k).join(" "));
  assert.equal(legend.length, 3);
  assert.ok(legend[0].includes(modelName("claude", "claude-opus-5-5")) && legend[0].includes(usd(p.models[0].cost)));
  assert.ok(legend[1].includes(modelName("claude", "free-model")) && legend[1].includes(usd(1.25)));
  assert.notEqual(legend[1], `${modelName("claude", "free-model")} ${usd(1.25)}`);
  assert.ok(legend[2].includes(modelName("claude", "mystery")) && !legend[2].includes("$"));
  pick(view, win.cx, "limits");
});

test("the spoken label counts one unpriced model in the singular", async () => {
  const { spoken } = await import("../mods/usage/projects.js");
  const base = { name: "shop", seconds: 60, input: 1, uncached: 1, output: 1, cost: 1, unpriced: true };
  const one = spoken({ ...base, models: [{ unpriced: true }, { unpriced: false }] });
  const two = spoken({ ...base, models: [{ unpriced: true }, { unpriced: true }] });
  assert.ok(!one.includes("1 models"));
  assert.ok(two.includes("2 models"));
});

test("every notice kind and variant gets its own line, none the same as the fallback", async () => {
  const { noticeText } = await import("../mods/usage/projects.js");
  const kinds = [
    { kind: "connecting", machine: "m" },
    { kind: "unavailable", machine: "m", kept: false },
    { kind: "unavailable", machine: "m", kept: true },
    { kind: "scanning", machine: "m", first: true },
    { kind: "scanning", machine: "m", first: false },
    { kind: "waiting", machine: "m" },
    ...["no-python", "old-python", "stuck", "time-up", "no-script", "unreachable", "exit"].flatMap((code) => [false, true].map((kept) => ({ kind: "failed", machine: "m", code, detail: 2, kept }))),
    { kind: "agent", machine: "m", agent: "claude", status: "partial", code: "unreadable", count: 2, path: "/p" },
    { kind: "agent", machine: "m", agent: "claude", status: "error", code: "unreadable", count: 2, path: "/p" },
    { kind: "agent", machine: "m", agent: "claude", status: "partial", code: "unreadable", count: 2, path: null },
    { kind: "agent", machine: "m", agent: "opencode", status: "error", code: "opencode-unreadable", count: 0, path: "/db" },
    { kind: "agent", machine: "m", agent: "opencode", status: "error", code: "opencode-unreadable", count: 0, path: null },
    { kind: "agent", machine: "m", agent: "opencode", status: "error", code: "opencode-unknown-form", count: 0, path: "/db" },
    { kind: "agent", machine: "m", agent: "opencode", status: "error", code: "opencode-unknown-form", count: 0, path: null },
    { kind: "pending", machine: "m", files: 3 },
    { kind: "pending", machine: "m", files: 0 },
    { kind: "unpriced", agent: "claude", model: "mystery" },
  ];
  const texts = kinds.map((n) => noticeText(n, true).text);
  const fallback = noticeText({ kind: "never-heard-of", machine: "m" }, true).text;
  assert.equal(new Set(texts).size, texts.length);
  for (const text of texts) assert.notEqual(text, fallback);
  for (const n of kinds) if (n.machine) assert.notEqual(noticeText(n, true).text, noticeText(n, false).text);
});

test("with no usage in the range but an incomplete read, the empty line says the figures are incomplete", async () => {
  scanReplies[""] = scanned([], [], { complete: false, stats: { filesRead: 1, bytesRead: 1, pending: 2, ms: 5 } });
  const { block, win } = await projects();
  await deliver(block);
  const incomplete = flat(byId(win.view, "proj-empty")).join(" ");
  now += 10 * 60_000;
  scanReplies[""] = scanned([]);
  minute(win);
  await deliver(block);
  const complete = flat(byId(win.view, "proj-empty")).join(" ");
  assert.notEqual(incomplete, complete);
  pick(win.view, win.cx, "limits");
});

test("a recorded cost on part of a model's use shows in the bar and the legend, and the parts add up to the card's cost", async () => {
  const { usd } = await import("../mods/usage/projects.js");
  scanReplies[""] = scanned([crow({ agent: "opencode", model: "free-model", recordedCost: 1.25, input: 1 }), crow({ agent: "opencode", model: "free-model", input: 2 })]);
  const { block, win } = await projects();
  await deliver(block);
  openAll(win.view);
  assert.equal(byId(win.view, "proj-0-bar").kids.length, 1);
  assert.ok(flat(byId(win.view, "proj-0-model0")).join(" ").includes(usd(1.25)));
  assert.ok(flat(byId(win.view, "proj-0-cost")).join(" ").includes(usd(1.25)));
  pick(win.view, win.cx, "limits");
});

test("the window asks for a scan from its events and its minute timer, never from a draw", async () => {
  const block = await start();
  const win = openWin();
  pick(win.view, win.cx, "projects");
  assert.equal(wakes(), 1);
  await deliver(block);
  now += 10 * 60_000;
  win.view.render();
  win.view.render();
  assert.equal(wakes(), 1);
  minute(win);
  assert.equal(wakes(), 2);
  pick(win.view, win.cx, "limits");
});

function realistic(projectCount) {
  const models = [["claude", "claude-opus-5-5"], ["claude", "claude-sonnet-5-6"], ["claude", "claude-haiku-5-5"], ["codex", "gpt-6.2-sol"], ["codex", "gpt-6-luna"], ["opencode", "big-pickle"]];
  const rows = [];
  const time = [];
  for (let d = 0; d < 90; d++) {
    for (let p = 0; p < projectCount; p++) {
      const project = `/Users/m/Developer/project-${p}`;
      for (let k = 0; k < 3; k++) {
        const [agent, model] = models[(p + k * 2) % models.length];
        rows.push(crow({ day: dayOf(START, d), agent, project, model, input: 1000 * (k + 1), output: 500, cacheRead: 2e6, cacheWrite: 1e4, messages: 40 }));
        rows.push(crow({ day: dayOf(START, d), agent, project, model: `${model} (fast)`, input: 10, output: 5, messages: 1 }));
      }
      time.push({ day: dayOf(START, d), agent: "claude", home: "/Users/m/.claude", project, seconds: 1800 });
      time.push({ day: dayOf(START, d), agent: "codex", home: "/Users/m/.codex", project, seconds: 600 });
    }
  }
  return scanned(rows, time);
}

for (const [count, label] of [[50, "the real count of projects"], [300, "six times that many"]]) {
  test(`a Projects draw with 90 days of ${label} stays well under Herdr's 50 ms`, async (t) => {
    scanReplies[""] = realistic(count);
    const { block, win } = await projects();
    await deliver(block);
    const { view, cx } = win;
    call(byId(view, "usage-window-range-90"), "on_click")[1]({}, cx);
    openAll(view);
    const time = (draw) => { const at = performance.now(); draw(); return performance.now() - at; };
    const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const cold = median(Array.from({ length: 7 }, () => { history.version++; return time(() => view.render()); }));
    const warm = median(Array.from({ length: 7 }, () => time(() => view.render())));
    t.diagnostic(`${count} projects: median first draw after a scan ${cold.toFixed(1)} ms, median later draw ${warm.toFixed(1)} ms`);
    const { summarize } = await import("../mods/usage/history.js");
    const { gather } = await import("../mods/usage/accounts.js");
    const groups = summarize(listed, 90, now, gather(savedMod.trusted(now), listed, now).accounts).accounts;
    assert.deepEqual(groups.map((g) => g.projects.length), [count, count, count, count / 2]);
    assert.equal(projectCards(view).length, count * 7 / 2);
    assert.ok(cold < 50, `the median first draw took ${cold} ms`);
    assert.ok(warm < 50, `the median later draw took ${warm} ms`);
    call(byId(view, "usage-window-range-30"), "on_click")[1]({}, cx);
    pick(view, cx, "limits");
  });
}

test("the last chosen tab is where the next window opens", async () => {
  const first = openWin();
  pick(first.view, first.cx, "trends");
  const second = openWin();
  assert.ok(byId(second.view, "usage-window-trends"));
  assert.deepEqual(call(byId(second.view, "usage-window-tab-trends"), "aria_selected"), ["aria_selected", true]);
  pick(second.view, second.cx, "limits");
});

test("Escape closes the window once", async () => {
  const { view, cx } = openWin("overlay-7");
  press(view, cx, "escape");
  press(view, cx, "escape");
  assert.deepEqual(overlays, [{ closed: "overlay-7" }]);
});

test("the close button closes the window by click, Enter or Space", async () => {
  const clicked = openWin("overlay-1");
  call(byId(clicked.view, "usage-window-close"), "on_click")[1]({}, clicked.cx);
  const keyed = openWin("overlay-2");
  keyed.cx.handles.at(-1).focus();
  press(keyed.view, keyed.cx, "enter");
  const spaced = openWin("overlay-3");
  spaced.cx.handles.at(-1).focus();
  press(spaced.view, spaced.cx, "space");
  assert.deepEqual(overlays, [{ closed: "overlay-1" }, { closed: "overlay-2" }, { closed: "overlay-3" }]);
});

test("Left and Right move between tabs, wrapping, and carry the keyboard along when it is on a tab", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  press(view, cx, "right");
  assert.ok(byId(view, "usage-window-projects"));
  assert.equal(cx.handles[0].focused, true);
  press(view, cx, "left");
  press(view, cx, "left");
  assert.ok(byId(view, "usage-window-trends"));
  cx.handles[3].focus();
  press(view, cx, "right");
  assert.ok(byId(view, "usage-window-limits"));
  assert.equal(cx.handles[1].focused, true);
  assert.deepEqual(overlays, []);
});

test("Enter or Space on a focused tab chooses it", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  cx.handles[2].focus();
  press(view, cx, "enter");
  assert.ok(byId(view, "usage-window-projects"));
  cx.handles[3].focus();
  press(view, cx, "space");
  assert.ok(byId(view, "usage-window-trends"));
  pick(view, cx, "limits");
});

test("the block shares only a change count for the window, and only when its figures change", async () => {
  const { view: block, cx } = await start();
  const count = sharedStore.get("usage.changed");
  const writes = sharedWrites.length;
  block.render();
  block.render();
  assert.ok(count > 0);
  assert.deepEqual(sharedWrites.slice(writes).filter((key) => key === "usage.changed"), []);
  replies[""] = answer([claude({ label: "Other" })]);
  call(byId(block, "usage-refresh"), "on_click")[1]({}, cx);
  await cx.settle();
  const later = sharedStore.get("usage.changed");
  assert.ok(later > count);
  block.render();
  assert.equal(sharedStore.get("usage.changed"), later);
  assert.equal(sharedStore.has("usage.state"), false);
});

test("a click on a row of the narrow rail, not a card, opens the Usage window", async () => {
  const { view } = await start();
  view.width = 100;
  assert.equal(byId(view, "usage-cards"), null);
  const row = find(byId(view, "usage-rail"), "usage-local:a0");
  assert.deepEqual(flat(row), ["86%"]);
  call(row, "on_click")[1]({}, context());
  assert.deepEqual(opened(), [WINDOW]);
  assert.deepEqual(call(row, "accessibility_label"), ["accessibility_label", "Claude, open the Usage window"]);
});

test("a click on the heading folds the block and opens no window", async () => {
  const { view, cx } = await start({ expanded: false });
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.deepEqual(overlays, []);
});

const fits = (o, room, zoom) => o.width > 1 && o.height > 1 && o.width < room.width / zoom && o.height < room.height / zoom;

test("in a small Herdr window the Usage window fits inside it, at the person's zoom", async () => {
  const room = { width: 1400, height: 1000 };
  globalThis.window = { viewport_size: () => room };
  look = { zoom: 2 };
  const { view, cx } = await start({ expanded: false });
  view.render(cx);
  call(byId(view, "usage-local:a0-cell"), "on_click")[1]({}, context());
  assert.deepEqual(opened(), [WINDOW]);
  assert.ok(fits(overlays[0], room, 2), JSON.stringify(overlays[0]));
});

test("in a large Herdr window the Usage window still fits, and is no smaller than in a small one", async () => {
  const sizes = [];
  for (const room of [{ width: 900, height: 700 }, { width: 4000, height: 3000 }]) {
    overlays = [];
    live.windows.clear();
    globalThis.window = { viewport_size: () => room };
    const { view, cx } = await start({ expanded: false });
    view.render(cx);
    call(byId(view, "usage-local:a0-cell"), "on_click")[1]({}, context());
    assert.ok(fits(overlays[0], room, 1), JSON.stringify(overlays[0]));
    sizes.push(overlays[0]);
  }
  assert.ok(sizes[1].width >= sizes[0].width && sizes[1].height >= sizes[0].height);
});

test("the usage.window command redraws the block after it opens the window", async () => {
  const { cx } = await start({ expanded: false });
  const before = cx.notified;
  commands.shift()("window");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened(), [WINDOW]);
  assert.equal(cx.notified, before + 1);
});

test("with two copies of the block, the window shows the newer figures whichever copy drew last", async () => {
  const older = await start();
  older.view.render();
  now += 60_000;
  const fresher = claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 70 } : l));
  replies[""] = answer([claude({ usage: { ...claude().usage, limits: fresher } })]);
  const newer = await start();
  newer.view.tick(newer.cx, true);
  await newer.cx.settle();
  newer.view.render();
  older.view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "70%"]);
  await newer.view.close();
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "70%"]);
  await older.view.close();
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "70%"]);
});

test("after a good check and then a failed one for the same account, Limits keeps the old figures, the plan and the account's reason", async () => {
  const { view: block, cx } = await start();
  block.render();
  replies[""] = answer([claude({ plan: null, usage: { ok: false, error: "token-rejected", message: "Sign in to Claude Code again." } })]);
  block.tick(cx, true);
  await cx.settle();
  block.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-notice")), ["Sign in to Claude Code again."]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-plan")), ["Max (20x)"]);
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "43%"]);
  assert.deepEqual(call(byId(view, "win-usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
});

test("a key the window uses is stopped there, and a key it does not use passes through", async () => {
  const used = openWin();
  press(used.view, used.cx, "right");
  assert.equal(used.cx.stopped, 1);
  const unused = openWin();
  const before = unused.cx.notified;
  press(unused.view, unused.cx, "a");
  assert.equal(unused.cx.stopped, 0);
  assert.equal(unused.cx.notified, before);
  assert.deepEqual(overlays, []);
  pick(used.view, used.cx, "limits");
});

test("the window, the tab strip and the tab panel each carry a role and a spoken label", async () => {
  const { view } = openWin();
  pick(view, context(), "limits");
  const root = view.render().node;
  assert.deepEqual([call(root, "role"), call(root, "accessibility_label")], [["role", "dialog"], ["accessibility_label", "Usage"]]);
  const strip = byId(view, "usage-window-tabs");
  assert.deepEqual([call(strip, "role"), call(strip, "accessibility_label")], [["role", "tab_list"], ["accessibility_label", "Usage views"]]);
  const panel = byId(view, "usage-window-limits");
  assert.deepEqual([call(panel, "role"), call(panel, "accessibility_label")], [["role", "tab_panel"], ["accessibility_label", "Limits"]]);
});

test("on every tab, in light and dark, the window rounds the background it paints and nothing between it and the frame paints a square one", async () => {
  for (const palette of [PALETTES.paper, PALETTES.graphite]) {
    colors = palette;
    const { view } = openWin();
    for (const tab of ["limits", "projects", "trends"]) {
      pick(view, context(), tab);
      const root = view.render().node;
      assert.ok(call(root, "bg"), tab);
      assert.ok(call(root, "rounded")?.[1] > 0, tab);
      for (const id of ["usage-window-head", `usage-window-${tab}`]) assert.equal(call(byId(view, id), "bg"), undefined, `${tab} ${id}`);
    }
  }
});

test("the window's minute timer asks for a redraw", async () => {
  const { cx } = openWin();
  const before = cx.notified;
  cx.timers[0].handler(cx);
  assert.equal(cx.notified, before + 1);
});

const measure = (view, cx, height) => call(byId(view, "usage-window-rows"), "on_size_change")[1]({ width: 800, height }, cx);
const anchorTops = (view, tab = "limits") => byId(view, `usage-window-${tab}`).kids.slice(1).map((a) => a.calls.find(([k]) => k === "top")[1]);
const reveals = (view, tab) => anchorTops(view, tab)[scrolled.at(-1) - 1];

test("Up, Down, Page Up and Page Down move the view from where it stands now, also after a wheel scroll", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 500, h: 300, c: 2000 };
  measure(view, cx, area.c);
  const after = (key) => {
    press(view, cx, key);
    const top = reveals(view);
    return key === "down" || key === "pagedown" ? top - area.h + 1 : top;
  };
  const down = after("down");
  assert.ok(down > area.y && down < area.y + area.h / 2, `down to ${down}`);
  const up = after("up");
  assert.ok(up < area.y && up > area.y - area.h / 2, `up to ${up}`);
  const pageDown = after("pagedown");
  assert.ok(pageDown > area.y + area.h / 2 && pageDown <= area.y + area.h, `page down to ${pageDown}`);
  const pageUp = after("pageup");
  assert.ok(pageUp < area.y - area.h / 2 && pageUp >= area.y - area.h, `page up to ${pageUp}`);
  area.y = 1200;
  assert.ok(after("down") > 1200);
});

test("Home and End go to the very top and the very bottom", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 500, h: 300, c: 2000 };
  measure(view, cx, area.c);
  press(view, cx, "home");
  assert.equal(reveals(view), 0);
  press(view, cx, "end");
  assert.equal(reveals(view), area.c - 1);
});

test("every part of a card taller than the panel can be scrolled into view", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 0, h: 120, c: 1000 };
  measure(view, cx, area.c);
  const tops = anchorTops(view);
  assert.equal(tops[0], 0);
  assert.equal(tops.at(-1), area.c - 1);
  for (let i = 1; i < tops.length; i++) assert.ok(tops[i] - tops[i - 1] < area.h, `a gap of ${tops[i] - tops[i - 1]}`);
  for (const a of byId(view, "usage-window-limits").kids.slice(1)) assert.ok(call(a, "absolute"));
});

test("at the bottom, Down stays at the bottom", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 1700, h: 300, c: 2000 };
  measure(view, cx, area.c);
  press(view, cx, "down");
  assert.equal(reveals(view), area.c - 1);
});

test("no email, label, organization, folder or machine name is ever written to shared state, though the window shows them", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies.studio = answer([codex({ label: "remote-coder" })]);
  given = { headless: true };
  const { view: block, cx } = await start();
  block.render();
  block.tick(cx, true);
  await cx.settle();
  block.render();
  scanReplies.studio = scanned([crow({ project: "/Users/m/Developer/secret-shop", input: 1e6 })]);
  const { view } = openWin();
  pick(view, context(), "projects");
  view.render();
  commands.shift()("scan");
  await flushed(cx);
  assert.deepEqual(cards(view), ["secret-shop"]);
  const far = await openOther();
  pick(far.view, far.cx, "projects");
  assert.deepEqual(cards(far.view), ["secret-shop"]);
  pick(view, context(), "limits");
  const drawn = flat(view.render().node).join("\n");
  for (const secret of ["m@example.com", "Acme Inc", "studio", "remote-coder", "remotecoder@example.com"]) assert.ok(drawn.includes(secret), `the window does not show ${secret}`);
  const secrets = ["m@example.com", "Acme Inc", "studio", "remote-coder", "remotecoder@example.com", "secret-shop"];
  assert.deepEqual([...new Set(sharedValues.map((v) => JSON.parse(v)[0]))].sort(), ["usage.changed", "usage.rings"]);
  for (const value of [...sharedValues, ...store.values()]) for (const secret of [...secrets, "/Users/m"]) assert.ok(!value.includes(secret), `${secret} reached shared state or local storage: ${value}`);
});

const CHECKING = machineNotice({ name: null }, { busy: true }).text;
const NOT_CHECKED = machineNotice({ name: null }, undefined).text;
const FIRST_READ = noticeText({ kind: "scanning", machine: null, first: true }, false).text;
const headlessBlock = async () => {
  const keep = given;
  given = { headless: true };
  const block = await start({ expanded: false });
  given = keep;
  return block;
};
const limitsOf = (view) => {
  pick(view, context(), "limits");
  return { notices: byId(view, "win-notices"), first: byId(view, "win-usage-local:a0-l0") };
};
const percentOf = (view) => flat(limitsOf(view).first).slice(1, 2)[0];
const openOther = async () => {
  const keep = given;
  given = { part: "window", overlay: "overlay-9" };
  const view = new other.Usage();
  const cx = context();
  view.init({}, cx);
  given = keep;
  await cx.settle();
  return { view, cx };
};
const redraw = async (win) => {
  win.view.render(win.cx);
  await win.cx.settle();
};
const fresherReply = () => answer([claude({ usage: { ...claude().usage, limits: claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 70 } : l)) } })]);
const notices = (view, id) => flat(byId(view, id) ?? { kids: [] }).join("\n");

async function savedEverything() {
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  await flushed(block.cx);
  assert.deepEqual(cards(win.view), ["shop"]);
  await win.view.close();
  await block.view.close();
  await flushed();
  await restart();
  calls = [];
  scans = [];
  resized = [];
}

test("after a restart, a window on another instance of the modules shows Limits, Projects and Trends from the saved files, with no check and no read", async () => {
  await savedEverything();
  now += 60_000;
  const win = await openOther();
  assert.equal(percentOf(win.view), "43%");
  assert.equal(limitsOf(win.view).notices, null);
  pick(win.view, win.cx, "projects");
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "trends");
  assert.notEqual(byId(win.view, "trend-total"), null);
  assert.equal(calls.length, 0);
  assert.equal(scans.length, 0);
  assert.equal(win.cx.timers.some((x) => x.ms === TICK_MS), false);
  pick(win.view, win.cx, "limits");
});

test("after a reload, a window that starts before the block shows the saved figures at once, and the block then starts no check and no read of fresh figures", async () => {
  await savedEverything();
  now += 60_000;
  const win = openWin();
  await win.cx.settle();
  assert.equal(percentOf(win.view), "43%");
  pick(win.view, win.cx, "projects");
  assert.deepEqual(cards(win.view), ["shop"]);
  given = {};
  const block = await start();
  await deliver(block);
  block.view.tick(block.cx);
  await flushed(block.cx);
  assert.equal(calls.length, 0);
  assert.equal(scans.length, 0);
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "limits");
});

test("old saved figures say from when they are, in Limits and in Projects, and fresh ones say nothing of it", async () => {
  await savedEverything();
  const { cx } = await openOther();
  assert.equal(cx.timers.some((x) => x.ms === TICK_MS), false);
  const fresh = await openOther();
  assert.equal(limitsOf(fresh.view).notices, null);
  pick(fresh.view, fresh.cx, "projects");
  assert.equal(byId(fresh.view, "proj-notices"), null);
  now += 2 * REFRESH_MS;
  const old = await openOther();
  const at = since(START, now);
  pick(old.view, old.cx, "limits");
  assert.ok(notices(old.view, "win-notices").includes(at));
  pick(old.view, old.cx, "projects");
  assert.ok(notices(old.view, "proj-notices").includes(at));
  assert.deepEqual(cards(old.view), ["shop"]);
  pick(old.view, old.cx, "limits");
});

test("after a restart, a read starts only when the saved history is older than the refresh time, and the window starts no check of the vendors", async () => {
  await savedEverything();
  now += FRESH_MS - 60_000;
  const block = await start();
  const win = await openOther();
  pick(win.view, win.cx, "projects");
  win.view.render();
  await deliver(block);
  assert.equal(scans.length, 0);
  now += 60_000;
  minute(win);
  assert.ok(wakes() > 0);
  await deliver(block);
  assert.equal(scans.length, 1);
  assert.equal(calls.length, 0);
  await flushed(block.cx);
  pick(win.view, win.cx, "limits");
});

test("a refresh behind saved figures is quiet: Projects keeps its cards with no first-read line, and Limits keeps its figures with no checking line", async () => {
  await savedEverything();
  now += 2 * REFRESH_MS;
  const probe = deferred();
  replies[""] = () => probe.promise;
  const read = deferred();
  scanReplies[""] = () => read.promise;
  const block = await start();
  assert.equal(calls.length, 1);
  const win = await openOther();
  pick(win.view, win.cx, "projects");
  win.view.render();
  await deliver(block);
  assert.equal(scans.length, 1);
  await flushed();
  await redraw(win);
  assert.deepEqual(cards(win.view), ["shop"]);
  assert.ok(!notices(win.view, "proj-notices").includes(FIRST_READ));
  assert.ok(spins(byId(win.view, "proj-notices")));
  assert.equal(percentOf(win.view), "43%");
  assert.ok(!notices(win.view, "win-notices").includes(CHECKING));
  probe.resolve(fresherReply());
  read.resolve(scanned([crow({ input: 1e6 }), crow({ project: "/r/new", input: 9e6 })]));
  await flushed(block.cx);
  await redraw(win);
  assert.equal(percentOf(win.view), "70%");
  assert.equal(limitsOf(win.view).notices, null);
  pick(win.view, win.cx, "projects");
  assert.deepEqual(cards(win.view), ["new", "shop"]);
  pick(win.view, win.cx, "limits");
});

test("a machine with nothing saved shows the first-read line in a window on another instance while the block reads it", async () => {
  const block = await start();
  const win = await openOther();
  const read = deferred();
  scanReplies[""] = () => read.promise;
  pick(win.view, win.cx, "projects");
  win.view.render();
  await deliver(block);
  await flushed();
  await redraw(win);
  assert.ok(notices(win.view, "proj-notices").includes(FIRST_READ));
  read.resolve(scanned([crow({ input: 1e6 })]));
  await flushed(block.cx);
  await redraw(win);
  assert.deepEqual(cards(win.view), ["shop"]);
  assert.equal(byId(win.view, "proj-notices"), null);
  pick(win.view, win.cx, "limits");
});

test("a new check reaches an open window on another instance by itself, and its Projects tab gets the block to read", async () => {
  const { view: block, cx } = await headlessBlock();
  const win = await openOther();
  assert.equal(percentOf(win.view), "43%");
  now += 60_000;
  replies[""] = fresherReply();
  block.tick(cx, true);
  await flushed(cx);
  await redraw(win);
  assert.equal(percentOf(win.view), "70%");
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  resized = [];
  pick(win.view, win.cx, "projects");
  assert.equal(wakes(), 1);
  commands.shift()("scan");
  await flushed(cx);
  assert.equal(scans.length, 1);
  await redraw(win);
  assert.deepEqual(cards(win.view), ["shop"]);
  pick(win.view, win.cx, "limits");
});

test("a window on another instance says a check is coming for a machine with nothing saved while a block runs, and that it is not checked yet once no block runs", async () => {
  assert.notEqual(CHECKING, NOT_CHECKED);
  visible = false;
  const { view: block } = await headlessBlock();
  visible = true;
  assert.equal(calls.length, 0);
  await flushed();
  const win = await openOther();
  assert.deepEqual(flat(limitsOf(win.view).notices), [CHECKING]);
  await block.close();
  await flushed();
  await redraw(win);
  assert.deepEqual(flat(limitsOf(win.view).notices), [NOT_CHECKED]);
});

test("a block that closes during a check leaves no checking line behind, also when the check ends after it closed", async () => {
  const reply = deferred();
  replies[""] = () => reply.promise;
  const { view: block, cx } = await headlessBlock();
  await flushed();
  assert.equal(savedFile().limits[""].busy, true);
  await block.close();
  reply.resolve(answer([claude()]));
  await flushed(cx);
  assert.equal(savedFile().limits[""].busy, false);
  assert.equal(savedFile().limits[""].at, undefined);
  const win = await openOther();
  assert.deepEqual(flat(limitsOf(win.view).notices), [NOT_CHECKED]);
});

for (const [what, damage] of [
  ["cut off", (file) => file.slice(0, file.length / 2)],
  ["from another version", (file) => JSON.stringify({ ...JSON.parse(file), version: 2 })],
  ["for another machine", (file) => JSON.stringify({ ...JSON.parse(file), key: "studio" })],
  ["read in the future", (file) => JSON.stringify({ ...JSON.parse(file), read: now + 86_400_000 })],
  ["with rows in another form", (file) => {
    const data = JSON.parse(file);
    data.result.rows = [["2026-11-29", "claude"]];
    return JSON.stringify(data);
  }],
  ["written before figures named their home folder", (file) => {
    const data = JSON.parse(file);
    data.result.rows = data.result.rows.map((r) => r.slice(0, -1));
    data.result.time = data.result.time.map((t) => t.slice(0, -1));
    delete data.result.folders;
    delete data.result.homes;
    return JSON.stringify(data);
  }],
]) {
  test(`a saved history ${what} counts as none: Projects shows the first-read line and no cards while the block reads`, async () => {
    await savedEverything();
    const path = `${FOLDER}/${savedMod.resultName("")}`;
    disk.set(path, damage(disk.get(path)));
    const read = deferred();
    scanReplies[""] = () => read.promise;
    const block = await start();
    const win = await openOther();
    pick(win.view, win.cx, "projects");
    win.view.render();
    await deliver(block);
    assert.equal(scans.length, 1);
    await flushed();
    await redraw(win);
    assert.deepEqual(cards(win.view), []);
    assert.ok(notices(win.view, "proj-notices").includes(FIRST_READ));
    read.resolve(scanned([crow({ input: 1e6 })]));
    await flushed(block.cx);
    pick(win.view, win.cx, "limits");
  });
}

test("the saved files hold no token, prompt or reply, the history is stored in short form, and a file past the read limit is not written", async () => {
  await savedEverything();
  const result = JSON.parse(disk.get(`${FOLDER}/${savedMod.resultName("")}`));
  assert.deepEqual(result.result.projects, ["/Users/m/Developer/shop"]);
  assert.ok(Array.isArray(result.result.rows[0]));
  const back = savedMod.parseResult(result, "", now).result;
  assert.deepEqual(back.rows, [crow({ input: 1e6 })]);
  const timed = { ...back, homes: [{ agent: "claude", home: "/Users/m/.claude", names: ["/Users/m/.claude"], older: false }], time: [{ day: dayOf(START), agent: "claude", home: "/Users/m/.claude-insight", project: "/r/other", seconds: 90 }] };
  const two = { ...timed, rows: [...back.rows, { ...back.rows[0], home: "/Users/m/.claude-insight", input: 7 }] };
  const again = savedMod.decode(savedMod.encode(two));
  assert.deepEqual([again.time, again.homes, again.rows.map((r) => [r.home, r.input])], [timed.time, timed.homes, [["/Users/m/.claude", 1e6], ["/Users/m/.claude-insight", 7]]]);
  for (const text of disk.values()) assert.ok(!/token"|prompt|"reply|"message"|Bearer/i.test(text), text.slice(0, 200));
  assert.equal(savedMod.bytes("aé€😀"), 1 + 2 + 3 + 4);
  writes = [];
  assert.equal(await savedMod.queue("big.json", () => "x".repeat(savedMod.LIMIT_BYTES + 1)), false);
  assert.deepEqual(writes, []);
  assert.equal(disk.has(`${FOLDER}/big.json`), false);
});

test("a saved file is in a folder only the user can open before it exists, is readable by the user only, and leaves no draft behind", async () => {
  const { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { execFile } = await import("node:child_process");
  const root = await mkdtemp(`${tmpdir()}/usage-saved-`);
  try {
    await mkdir(`${root}/.cache/herdr-usage`, { recursive: true, mode: 0o755 });
    const modes = [];
    const fake = globalThis.host;
    globalThis.host = {
      ...fake,
      home: () => root,
      writeTextFile: async (path, text) => {
        modes.push((await stat(`${root}/.cache/herdr-usage`)).mode & 0o777);
        await writeFile(path, text, { flag: "wx", mode: 0o644 });
        return null;
      },
      readTextFile: async (path) => readFile(path, "utf8").catch(() => null),
      exec: (command, args) => new Promise((resolve) => execFile(command, args, (e, stdout, stderr) => resolve({ code: e ? e.code ?? 1 : 0, stdout, stderr }))),
    };
    assert.equal(await savedMod.queue(savedMod.SAVED, () => "{\"secret\":1}"), true);
    assert.deepEqual(modes, [0o700]);
    assert.equal((await stat(`${root}/.cache/herdr-usage`)).mode & 0o777, 0o700);
    assert.equal((await stat(`${root}/.cache/herdr-usage/${savedMod.SAVED}`)).mode & 0o777, 0o600);
    assert.equal(await readFile(`${root}/.cache/herdr-usage/${savedMod.SAVED}`, "utf8"), "{\"secret\":1}");
    assert.equal(await savedMod.queue(savedMod.SAVED, () => "{\"secret\":2}"), true);
    assert.deepEqual(await readdir(`${root}/.cache/herdr-usage`), [savedMod.SAVED]);
    assert.equal((await stat(`${root}/.cache/herdr-usage/${savedMod.SAVED}`)).mode & 0o777, 0o600);
    await rm(`${root}/.cache/herdr-usage`, { recursive: true });
    assert.equal(await savedMod.queue(savedMod.SAVED, () => "{\"secret\":3}"), true);
    assert.deepEqual(modes, [0o700, 0o700, 0o700]);
    assert.equal((await stat(`${root}/.cache/herdr-usage/${savedMod.SAVED}`)).mode & 0o777, 0o600);
    globalThis.host = fake;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const resultPath = (key = "") => `${FOLDER}/${savedMod.resultName(key)}`;
const fileRead = (key = "") => JSON.parse(disk.get(resultPath(key))).read;

test("saved.json names a new history read only once its file is in place, so a window never pairs a read with other figures and ends on the newest", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  const { block, win } = await projects();
  await deliver(block);
  await flushed(block.cx);
  const first = fileRead();
  const far = await openOther();
  pick(far.view, far.cx, "projects");
  assert.deepEqual(cards(far.view), ["shop"]);
  savesFail = (path) => path === resultPath();
  now += FRESH_MS;
  scanReplies[""] = scanned([crow({ input: 1e6 }), crow({ project: "/r/new", input: 9e6 })]);
  minute(win);
  block.view.tick(block.cx);
  await flushed(block.cx);
  assert.equal(scans.length, 2);
  assert.equal(fileRead(), first);
  assert.equal(savedFile().history[""].read, first);
  await redraw(far);
  assert.deepEqual(cards(far.view), ["shop"]);
  savesFail = null;
  now += FRESH_MS;
  minute(win);
  block.view.tick(block.cx);
  await flushed(block.cx);
  assert.equal(scans.length, 3);
  assert.equal(savedFile().history[""].read, now);
  await redraw(far);
  assert.deepEqual(cards(far.view), ["new", "shop"]);
  pick(win.view, win.cx, "limits");
});

test("close waits for its save: right after it resolves the file names no running check and no running block, and nothing issued later reaches Herdr", async () => {
  const probe = deferred();
  replies[""] = () => probe.promise;
  const read = deferred();
  scanReplies[""] = () => read.promise;
  const { block, win } = await projects();
  await deliver(block);
  await block.view.close();
  assert.equal(savedFile().limits[""].busy, false);
  assert.equal(savedFile().history[""].busy, null);
  assert.deepEqual(savedFile().blocks, {});
  const before = new Map(disk);
  cut = true;
  probe.resolve(answer([claude()]));
  read.resolve(scanned([crow({ input: 1e6 })]));
  await flushed(block.cx);
  cut = false;
  assert.deepEqual(cutCalls, []);
  assert.deepEqual([...disk], [...before]);
  pick(win.view, win.cx, "limits");
});

test("a window stops trusting a running block and running checks and reads once the block has not been heard of for long, as after a crash", async () => {
  const probe = deferred();
  replies[""] = () => probe.promise;
  const read = deferred();
  scanReplies[""] = () => read.promise;
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies.studio = answer([codex()]);
  const { block } = await projects();
  await deliver(block);
  await flushed();
  const crashed = new Map(disk);
  await restart();
  disk = crashed;
  const fresh = await openOther();
  pick(fresh.view, fresh.cx, "limits");
  assert.ok(notices(fresh.view, "win-notices").includes(CHECKING));
  pick(fresh.view, fresh.cx, "projects");
  assert.ok(notices(fresh.view, "proj-notices").includes(FIRST_READ));
  now += savedMod.ALIVE_MS;
  const late = await openOther();
  pick(late.view, late.cx, "limits");
  assert.ok(!notices(late.view, "win-notices").includes(CHECKING));
  assert.ok(notices(late.view, "win-notices").includes(NOT_CHECKED));
  pick(late.view, late.cx, "projects");
  assert.ok(!notices(late.view, "proj-notices").includes(FIRST_READ));
  pick(late.view, late.cx, "limits");
  probe.resolve(answer([claude()]));
  read.resolve(scanned([]));
});

test("a running block keeps a window's trust with a small save every two minutes, also while Herdr is hidden", async () => {
  const { view: block, cx } = await headlessBlock();
  await flushed();
  const count = () => writes.filter((p) => p.startsWith(SAVED_FILE)).length;
  const first = count();
  visible = false;
  for (let t = 0; t < savedMod.HEARD_MS; t += TICK_MS) {
    now += TICK_MS;
    block.tick(cx);
  }
  await flushed(cx);
  assert.equal(count(), first + 1);
  now += savedMod.ALIVE_MS - savedMod.HEARD_MS;
  const win = await openOther();
  assert.equal(calls.length, 1);
  assert.equal(limitsOf(win.view).notices !== null && notices(win.view, "win-notices").includes(NOT_CHECKED), false);
});

const changes = () => sharedWrites.filter((k) => k === "usage.changed").length;
const savesOf = () => writes.filter((p) => p.startsWith(SAVED_FILE)).length;
const topPercent = (file, key = "") => file.limits[key].accounts[0].usage.limits[0].usedPercent;

const farBlock = async () => {
  const keep = given;
  given = { headless: true };
  const view = new other.Usage();
  const cx = context();
  view.init({}, cx);
  await flushed(cx);
  given = keep;
  return { view, cx };
};

test("a sign of life that changes no figure raises the change count at most once, and a window on another instance trusts the block while it runs and stops once it is gone", async () => {
  visible = false;
  const { view: block, cx } = await headlessBlock();
  await flushed();
  const win = await openOther();
  assert.deepEqual(flat(limitsOf(win.view).notices), [CHECKING]);
  const minute = win.cx.timers.find((t) => t.ms === 60_000);
  let beats = 0;
  for (let t = TICK_MS; t <= 2 * savedMod.ALIVE_MS; t += TICK_MS) {
    now += TICK_MS;
    const [saves, before] = [savesOf(), changes()];
    block.tick(cx);
    await flushed(cx);
    if (savesOf() > saves) beats++;
    assert.ok(changes() - before <= 1, `a sign of life raised the change count ${changes() - before} times`);
    if (t % 60_000 === 0) {
      minute.handler(win.cx);
      await win.cx.settle();
    }
  }
  assert.ok(beats >= 4, `${beats} signs of life`);
  assert.equal(calls.length, 0);
  assert.deepEqual(flat(limitsOf(win.view).notices), [CHECKING]);
  for (let t = 60_000; t <= savedMod.ALIVE_MS; t += 60_000) {
    now += 60_000;
    minute.handler(win.cx);
    await win.cx.settle();
  }
  assert.deepEqual(flat(limitsOf(win.view).notices), [NOT_CHECKED]);
});

test("a save by a block keeps the newer figures and history read that a block on another instance saved", async () => {
  const near = await start();
  await flushed();
  const far = await farBlock();
  now += 60_000;
  replies[""] = fresherReply();
  far.view.tick(far.cx, true);
  await flushed(far.cx);
  assert.equal(topPercent(savedFile()), 70);
  scanReplies[""] = scanned([crow({ input: 1e6 })]);
  other.history.want(now);
  far.view.tick(far.cx);
  await flushed(far.cx);
  const read = other.history.history.machines.get("").read;
  assert.equal(savedFile().history[""].read, read);
  assert.equal(topPercent({ limits: savedMod.saved.limits }), 42.5);
  assert.equal(history.machines.size, 0);
  await near.view.close();
  assert.equal(topPercent(savedFile()), 70);
  assert.equal(savedFile().history[""].read, read);
  assert.ok(disk.has(resultPath()));
  assert.deepEqual(Object.keys(savedFile().blocks), [other.saved.ID]);
  await far.view.close();
});

test("a block closing on one instance leaves a block running on another named in the file", async () => {
  const keep = given;
  given = { headless: true };
  const far = new other.Usage();
  const farCx = context();
  far.init({}, farCx);
  await flushed(farCx);
  given = keep;
  const near = await headlessBlock();
  await flushed();
  assert.equal(Object.keys(savedFile().blocks).length, 2);
  await near.view.close();
  assert.deepEqual(Object.values(savedFile().blocks), [now]);
  live.copies.clear();
  const win = await openOther();
  pick(win.view, win.cx, "limits");
  await far.close();
});

test("Limits says the age of kept figures when the machine's check failed, it is unreachable or still connecting, and when one account kept its figures on a healthy machine", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "ready" }, { name: "boot", layout: "ready" }];
  replies.down = answer([codex()]);
  replies.boot = answer([opencode()]);
  const { view: block, cx } = await headlessBlock();
  await flushed();
  now += 60_000;
  replies[""] = { code: 1, stdout: "", stderr: "boom\n" };
  block.tick(cx, true);
  await flushed(cx);
  listed = [{ name: null, layout: "ready" }, { name: "down", layout: "unavailable" }, { name: "boot", layout: "loading" }];
  const win = await openOther();
  const lines = flat(limitsOf(win.view).notices);
  assert.equal(lines.length, 3);
  for (const [i, key] of ["", "down", "boot"].entries()) assert.ok(lines[i].includes(since(savedFile().limits[key].at, now)), lines[i]);
  listed = [{ name: null, layout: "ready" }];
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } })]);
  now += 60_000;
  block.tick(cx, true);
  await flushed(cx);
  await redraw(win);
  pick(win.view, win.cx, "limits");
  assert.equal(limitsOf(win.view).notices, null);
  assert.ok(flat(byId(win.view, "win-usage-local:a0-kept")).join("").includes(since(START, now)));
  await block.close();
});

for (const [what, damage] of [
  ["an account that is null", (file) => { file.limits[""].accounts = [null]; }],
  ["a limit that is null", (file) => { file.limits[""].accounts[0].usage.limits = [null]; }],
  ["kept figures with an empty usage", (file) => { file.limits[""].accounts[0].usage = { ok: false, error: "x", message: "m" }; file.limits[""].accounts[0].kept = { usage: {}, at: START, plan: null }; }],
  ["a limit with no percent", (file) => { delete file.limits[""].accounts[0].usage.limits[0].usedPercent; }],
  ["a machine named __proto__", (file) => { file.limits = JSON.parse(`{"__proto__": ${JSON.stringify(file.limits[""])}, "": ${JSON.stringify(file.limits[""])}}`); }],
]) {
  test(`saved figures with ${what} never stop a draw and change no prototype`, async () => {
    await start();
    await flushed();
    const file = savedFile();
    damage(file);
    await restart();
    disk.set(SAVED_FILE, JSON.stringify(file));
    const win = await openOther();
    for (const tab of ["limits", "projects", "trends"]) {
      pick(win.view, win.cx, tab);
      win.view.render();
    }
    assert.equal(Object.getPrototypeOf(other.saved.saved.limits), null);
    assert.equal(Object.prototype.accounts, undefined);
    pick(win.view, win.cx, "limits");
  });
}

test("a reload during a first check does not hold back the next block, while a wait a vendor asked for still counts", async () => {
  replies[""] = () => new Promise(() => {});
  await start();
  await flushed();
  assert.equal(savedFile().limits[""].busy, true);
  await restart();
  calls = [];
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 3600 } })]);
  const next = await start();
  assert.equal(calls.length, 1);
  await flushed(next.cx);
  await restart();
  calls = [];
  now += REFRESH_MS;
  const third = await start();
  assert.equal(calls.length, 0);
  now += 3600_000;
  third.view.tick(third.cx);
  await flushed(third.cx);
  assert.equal(calls.length, 1);
});

test("a write that fails while the figures move out of local storage keeps them there until a write succeeds", async () => {
  await start();
  await flushed();
  const kept = savedFile().limits;
  await restart();
  disk.clear();
  store.set("machines", JSON.stringify(kept));
  savesFail = () => true;
  const { view, cx } = await start();
  await flushed(cx);
  assert.equal(store.has("machines"), true);
  assert.equal(disk.has(SAVED_FILE), false);
  assert.equal([...disk.keys()].some((k) => k.endsWith(".tmp")), false);
  savesFail = null;
  view.save();
  await flushed(cx);
  assert.equal(store.has("machines"), false);
  assert.ok(savedFile().limits[""]);
});

test("writes to one file that overlap land one after another, the newest last, and each write makes the folder private first", async () => {
  const order = [];
  const fake = globalThis.host.exec;
  let folderSteps = 0;
  globalThis.host.exec = (command, args, options) => {
    if (args?.[2] === "usage-save" && args.length === 4) folderSteps++;
    if (args?.[2] === "usage-save" && args.length === 6) order.push(disk.get(args[4]));
    return fake(command, args, options);
  };
  const results = await Promise.all([1, 2, 3].map((n) => savedMod.queue("order.json", () => `{"n":${n}}`)));
  globalThis.host.exec = fake;
  assert.deepEqual(results, [true, true, true]);
  assert.deepEqual(order, ['{"n":1}', '{"n":2}', '{"n":3}']);
  assert.equal(disk.get(`${FOLDER}/order.json`), '{"n":3}');
  assert.equal(folderSteps, 3);
});

test("Trends says the age of old saved figures", async () => {
  await savedEverything();
  now += 2 * FRESH_MS;
  const win = await openOther();
  pick(win.view, win.cx, "trends");
  assert.ok(notices(win.view, "trend-notices").includes(since(START, now)));
  assert.notEqual(byId(win.view, "trend-total"), null);
  pick(win.view, win.cx, "limits");
});

test("a window on old saved figures with no block running starts no check and no read", async () => {
  await savedEverything();
  writes = [];
  now += 2 * REFRESH_MS;
  const win = await openOther();
  for (const tab of ["limits", "projects", "trends"]) pick(win.view, win.cx, tab);
  minute(win);
  await flushed(win.cx);
  assert.equal(calls.length, 0);
  assert.equal(scans.length, 0);
  assert.deepEqual(writes, []);
  pick(win.view, win.cx, "limits");
});

test("token, prompt and reply fields in a probe answer or a scanner answer reach no saved file", async () => {
  const secret = "sk-secret-token-1234";
  const leaky = { ...claude(), token: secret, prompt: secret, reply: secret, usage: { ...claude().usage, accessToken: secret } };
  replies[""] = { code: 0, stderr: "", stdout: JSON.stringify({ version: 1, machine: { host: "box", token: secret }, generatedAt: "x", token: secret, accounts: [leaky] }) };
  scanReplies[""] = { code: 0, stderr: "", stdout: JSON.stringify({
    version: 4, ok: true, host: "box", since: "2026-09-01", complete: true, prompt: secret, homes: [],
    agents: { ...FOUND, claude: { ...FOUND.claude, token: secret, reply: { text: secret } } },
    rows: [{ ...crow({ input: 1e6 }), prompt: secret }], time: [], stats: { filesRead: 1, bytesRead: 1, pending: 0, ms: 5, prompt: secret },
  }) };
  const { block, win } = await projects();
  await deliver(block);
  await flushed(block.cx);
  assert.deepEqual(cards(win.view), ["shop"]);
  assert.ok(disk.size >= 2);
  for (const [path, text] of disk) assert.ok(!text.includes(secret), `${path} holds the secret`);
  pick(win.view, win.cx, "limits");
});

test("a draft left by a failed move is removed", async () => {
  savesFail = () => true;
  assert.equal(await savedMod.queue("x.json", () => "{}"), false);
  assert.deepEqual([...disk.keys()], []);
  const fake = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => (args?.[2] === "usage-save" && args.length === 6 ? Promise.reject(new Error("gone")) : fake(command, args, options));
  savesFail = null;
  assert.equal(await savedMod.queue("x.json", () => "{}"), false);
  globalThis.host.exec = fake;
  assert.deepEqual([...disk.keys()], []);
});

test("saved figures of a machine gone from Herdr's list are cleared after a while, and those of a machine offline or loading stay", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "gone", layout: "ready" }, { name: "off", layout: "ready" }];
  replies.gone = answer([codex({ email: "gone@example.com" })]);
  replies.off = answer([opencode()]);
  scanReplies.gone = scanned([crow({ project: "/g/proj", input: 1 })]);
  const { block, win } = await projects();
  await deliver(block);
  await flushed(block.cx);
  assert.ok(disk.has(resultPath("gone")));
  listed = [{ name: null, layout: "ready" }, { name: "off", layout: "unavailable" }];
  block.view.tick(block.cx);
  now += ABSENT_MS - 1;
  block.view.tick(block.cx);
  await flushed(block.cx);
  assert.ok(savedFile().limits.gone);
  listed = [{ name: null, layout: "ready" }, { name: "off", layout: "loading" }];
  now += 1;
  block.view.tick(block.cx);
  await flushed(block.cx);
  assert.equal(savedFile().limits.gone, undefined);
  assert.equal(savedFile().history.gone, undefined);
  assert.equal(disk.has(resultPath("gone")), false);
  assert.ok(!disk.get(SAVED_FILE).includes("gone@example.com"));
  assert.ok(savedFile().limits.off);
  pick(win.view, win.cx, "limits");
});

test("a machine list that holds only this computer, as when Herdr loses its connection, clears no remote's saved figures, and a remote taken out while another stays listed is cleared once it is listed that way for a while", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }, { name: "lab", layout: "ready" }];
  replies.studio = answer([codex({ email: "studio@example.com" })]);
  replies.lab = answer([opencode()]);
  scanReplies.studio = scanned([crow({ project: "/s/proj", input: 1 })]);
  const { block, win } = await projects();
  await deliver(block);
  await flushed(block.cx);
  assert.ok(disk.has(resultPath("studio")));
  const step = async (machines, by) => {
    listed = [{ name: null, layout: "ready" }, ...machines.map((name) => ({ name, layout: "ready" }))];
    now += by;
    block.view.tick(block.cx);
    await flushed(block.cx);
  };
  await step(["lab"], 0);
  await step([], 0);
  await step([], ABSENT_MS);
  await step([], 2 * ABSENT_MS);
  for (const key of ["studio", "lab"]) assert.ok(savedFile().limits[key], key);
  assert.ok(savedFile().history.studio);
  assert.ok(disk.has(resultPath("studio")));
  await step(["lab"], 0);
  await step(["lab"], ABSENT_MS - 1);
  assert.ok(savedFile().limits.studio);
  await step(["lab"], 1);
  assert.equal(savedFile().limits.studio, undefined);
  assert.equal(savedFile().history.studio, undefined);
  assert.equal(disk.has(resultPath("studio")), false);
  assert.ok(savedFile().limits.lab);
  pick(win.view, win.cx, "limits");
});

test("with no block running, the window says the machines are not checked yet", async () => {
  live.copies.clear();
  live.windows.clear();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-notices")), ["Not checked yet"]);
});

const click = async (view) => call(byId(view, "usage-local:a0-cell"), "on_click")[1]({}, context());
const openCopy = (id) => {
  const keep = given;
  const copy = openWin(id);
  given = keep;
  return copy;
};

test("opening the window again closes the Usage window that is open now, by the id it has", async () => {
  const { view } = await start({ expanded: false });
  await click(view);
  openCopy("overlay-1");
  await click(view);
  assert.deepEqual(opened(), [WINDOW, { closed: "overlay-1" }, WINDOW]);
});

test("after a source reload, the open window still names itself, so opening again closes it and no second dialog stacks", async () => {
  const { view } = await start({ expanded: false });
  await click(view);
  live.windows.clear();
  openCopy("overlay-1");
  const reloaded = await start({ expanded: false });
  await click(reloaded.view);
  assert.deepEqual(opened(), [WINDOW, { closed: "overlay-1" }, WINDOW]);
});

test("a window that closed itself, or that Herdr closed, is never closed again by the next opening", async () => {
  const { view } = await start({ expanded: false });
  const self = openCopy("overlay-7");
  press(self.view, self.cx, "escape");
  const herdr = openCopy("overlay-8");
  await herdr.view.close();
  overlays.length = 0;
  await click(view);
  assert.deepEqual(opened(), [WINDOW]);
});

test("no dialog id is kept in local storage or shared state, so after a restart nothing stale can be closed", async () => {
  const { view } = await start({ expanded: false });
  await click(view);
  openCopy("overlay-1");
  assert.ok(![...store.values()].some((v) => v.includes("overlay-1")), JSON.stringify([...store]));
  assert.ok(!sharedValues.some((v) => v.includes("overlay-1")));
  live.windows.clear();
  overlays.length = 0;
  const restarted = await start({ expanded: false });
  await click(restarted.view);
  assert.deepEqual(opened(), [WINDOW]);
});

test("during herdr-app check the window copy registers no id", async () => {
  isChecking = true;
  openCopy("overlay-3");
  assert.equal(live.windows.size, 0);
});

test("the scroll markers follow the tab's own content when cards go away, whatever extent the area reported before", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 0, h: 300, c: 5000 };
  measure(view, cx, 2000);
  assert.equal(anchorTops(view).at(-1), 1999);
  const before = cx.notified;
  measure(view, cx, 500);
  assert.equal(cx.notified, before + 1);
  assert.equal(anchorTops(view).at(-1), 499);
  press(view, cx, "end");
  assert.equal(reveals(view), 499);
});

test("after a switch from a long tab to a short one, the scroll markers follow the short tab", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 0, h: 300, c: 5000 };
  measure(view, cx, 2000);
  pick(view, cx, "projects");
  assert.deepEqual(anchorTops(view, "projects"), [0]);
  measure(view, cx, 60);
  assert.equal(anchorTops(view, "projects").at(-1), 59);
  press(view, cx, "end");
  assert.equal(reveals(view, "projects"), 59);
  pick(view, cx, "limits");
});

test("two openings with no window copy started in between leave one window", async () => {
  const { view } = await start({ expanded: false });
  await click(view);
  await click(view);
  assert.deepEqual(opened(), [WINDOW, { closed: "overlay-1" }, WINDOW]);
});

test("the usage.window command reaching two copies of the block leaves one window", async () => {
  await start({ expanded: false });
  await start({ expanded: false });
  assert.equal(commands.length, 2);
  for (const send of commands.splice(0)) send("window");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened(), [WINDOW, { closed: "overlay-1" }, WINDOW]);
});

test("near the top, Up and Page Up reach the very top", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 30, h: 300, c: 2000 };
  measure(view, cx, area.c);
  press(view, cx, "up");
  assert.equal(reveals(view), 0);
  area.y = 200;
  press(view, cx, "pageup");
  assert.equal(reveals(view), 0);
});

test("of two copies checked at the same moment, the window shows the one with the later recheck, in either draw order", async () => {
  for (const order of [["one", "two"], ["two", "one"]]) {
    live.copies.clear();
    store.clear();
    given = {};
    replies[""] = answer([claude()]);
    const one = await start();
    const two = await start();
    assert.equal(two.view.state[""].at, one.view.state[""].at);
    now += 60_000;
    replies[""] = { code: 1, stdout: "", stderr: "boom\n" };
    two.view.tick(two.cx, true);
    await two.cx.settle();
    const copies = { one, two };
    for (const name of order) copies[name].view.render();
    const { view } = openWin();
    pick(view, context(), "limits");
    assert.match(flat(byId(view, "win-notices"))[0], /boom/, order.join(" then "));
    assert.deepEqual(call(byId(view, "win-usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
  }
});

test("the window shows the newer figures also when the copy with the older ones saves last", async () => {
  const older = await start();
  older.view.state[""] = { ...older.view.state[""], attempt: START - 1 };
  now += 60_000;
  const fresher = claude().usage.limits.map((l, i) => (i === 0 ? { ...l, usedPercent: 70 } : l));
  replies[""] = answer([claude({ usage: { ...claude().usage, limits: fresher } })]);
  const newer = await start();
  newer.view.tick(newer.cx, true);
  await newer.cx.settle();
  older.view.save();
  await flushed();
  assert.equal(savedFile().limits[""].at, now);
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(flat(byId(view, "win-usage-local:a0-l0")).slice(0, 2), ["5-hour", "70%"]);
});

test("a card from a good check is not shown fainter", async () => {
  (await start()).view.render();
  const { view } = openWin();
  pick(view, context(), "limits");
  assert.deepEqual(call(byId(view, "win-usage-local:a0-figures"), "opacity"), ["opacity", 1]);
});

test("a tab change starts at the top, by click and by key, and choosing the current tab again leaves the view where it is", async () => {
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  scrolled.length = 0;
  pick(view, cx, "projects");
  assert.deepEqual(scrolled, [1]);
  press(view, cx, "right");
  assert.deepEqual(scrolled, [1, 1]);
  pick(view, cx, "trends");
  cx.handles[3].focus();
  press(view, cx, "enter");
  assert.deepEqual(scrolled, [1, 1]);
  pick(view, cx, "limits");
});

test("at zoom 2, a rows height reported in window pixels gives markers that end at the content's own end, and End reaches it", async () => {
  look = { zoom: 2 };
  const { view, cx } = openWin();
  pick(view, cx, "limits");
  area = { y: 0, h: 300, c: 5000 };
  measure(view, cx, 2000);
  assert.equal(anchorTops(view).at(-1), 999);
  press(view, cx, "end");
  assert.equal(reveals(view), 999);
});

const { div: kitDiv } = await import("gpui-kit");
const { usd: usdOf, tokens: tokensOf, modelName: nameOfModel } = await import("../mods/usage/projects.js");
const { summarize: summarizeHistory, trends: trendsOf, SLOTS: slotsOf } = await import("../mods/usage/history.js");
const { monthDay } = await import("../mods/usage/usage.js");
const { scale: scaleOf, axisText } = await import("../mods/usage/trends.js");
const { gather: gatherOf } = await import("../mods/usage/accounts.js");
const HANDLE = { cost: 7, tokens: 8, charts: 9 };
const DAY = 86_400_000;

function painter() {
  globalThis.window = { paint_path: (path, color) => { const el = kitDiv(); el.painted(path, color); return el; } };
}
const paintedIn = (node) => (node.kids ?? []).filter((k) => typeof k !== "string" && call(k, "painted"));
const painting = (view, id) => {
  const node = byId(view, id);
  return node && call(node, "painted") ? { ops: call(node, "painted")[1].ops, color: call(node, "painted")[2] } : null;
};
const polygonsOf = (p) => p.ops.filter(([k]) => k === "add_polygon").map(([, points]) => points.map(([x, y]) => [parseFloat(x), parseFloat(y)]));
const pointsOf = (p) => p.ops.filter(([k]) => k === "move_to" || k === "line_to").map(([, x, y]) => [parseFloat(x), parseFloat(y)]);
const text = (view, id) => flat(byId(view, id)).join(" ");
const label = (view, id) => call(byId(view, id), "accessibility_label")[1];
const signedIn = () => gatherOf(savedMod.trusted(now), listed, now).accounts;
const dataIn = (days) => trendsOf(listed, days, signedIn());
const chartIn = (days, agent) => (agent === "total" ? dataIn(days).charts[0] : dataIn(days).accounts.find((c) => c.agent === agent));
const cardOf = (agent) => `trend-${dataIn(90).accounts.find((c) => c.agent === agent).id}`;
const focusOn = (view, id) => call(byId(view, id), "track_focus")[1].focus();
const accountCards = (view) => (byId(view, "trend-accounts")?.kids ?? []).flatMap((row) => row.kids.flatMap((cell) => cell.kids.map((k) => k.id)));
const notesIn = (view, id) => (byId(view, id)?.kids ?? []).filter((k) => typeof k !== "string" && /-mark\d+$/.test(k.id ?? "")).map((k) => flat(k).join(" "));
const legendItem = (view, id, name) => byId(view, `${id}-models`).kids.find((k) => call(k, "accessibility_label")[1].includes(name));
const markOf = (view, id, name) => legendItem(view, id, name).kids[0];
const range = (view, cx, days) => call(byId(view, `usage-window-range-${days}`), "on_click")[1]({}, cx);
const metric = (view, cx, m) => call(byId(view, `usage-window-metric-${m}`), "on_click")[1]({}, cx);

async function trendsWin() {
  painter();
  const block = await start();
  const win = openWin();
  pick(win.view, win.cx, "trends");
  win.view.render();
  return { block, win };
}

const leave = (win) => {
  range(win.view, win.cx, 30);
  metric(win.view, win.cx, "cost");
  pick(win.view, win.cx, "limits");
};

const homeOf = (older, agent = "claude", home = "/Users/m/.claude") => ({ agent, home, names: [home], older });
const mixedRows = () => [
  crow({ input: 2e6, day: dayOf(START, 1) }),
  crow({ model: "claude-sonnet-5-6", input: 1e6, day: dayOf(START, 1) }),
  crow({ input: 1e6 }),
  crow({ agent: "codex", model: "gpt-6.2-sol", project: "/r/api", input: 3e6, output: 10, day: dayOf(START, 2) }),
];
const mixed = () => scanned(mixedRows());

test("Trends asks the block for a scan once, as Projects does, and shows a total chart and one chart per account with use in the range", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  assert.equal(wakes(), 1);
  await deliver(block);
  const C = cardOf("claude");
  const X = cardOf("codex");
  assert.equal(scans.length, 1);
  const { view } = win;
  for (const id of ["trend-total", C, X]) {
    assert.ok(byId(view, id), id);
    assert.ok(byId(view, `${id}-axis`), id);
    assert.ok(byId(view, `${id}-total`), id);
  }
  assert.equal(dataIn(30).accounts.some((c) => c.agent === "opencode"), false);
  assert.deepEqual(accountCards(view), dataIn(30).accounts.map((c) => `trend-${c.id}`));
  assert.deepEqual(accountCards(view).sort(), [C, X].sort());
  assert.ok(byId(view, "trend-note"));
  range(view, win.cx, 7);
  assert.equal(trendsOf(listed, 7).days.length, 7);
  const dates = text(view, "trend-total-dates");
  assert.ok(dates.includes(monthDay(START - 6 * DAY)) && dates.includes(monthDay(START)), dates);
  assert.equal(scans.length, 1);
  leave(win);
});

const beta = () => claude({ name: ".claude-insight", folder: "/Users/m/.claude-insight", label: "Beta Lab", organization: "Beta Lab" });
const accountRows = () => [
  crow({ input: 3e6 }),
  crow({ home: "/Users/m/.claude-insight", model: "claude-sonnet-5-6", input: 2e6, day: dayOf(START, 1) }),
  crow({ agent: "codex", home: "/Users/m/.codex", model: "gpt-6.2-sol", input: 1e6, day: dayOf(START, 10) }),
];
const opencodeRow = (home = "/Users/m/.local/share/opencode") => crow({ agent: "opencode", home, model: "big-pickle", input: 5e5 });
const chartOf = (view, id) => dataIn(90).accounts.find((c) => `trend-${c.id}` === id);
const later = (cx) => { for (const { handler } of cx.later.splice(0)) handler(cx); };
const focusedCard = (view) => [byId(view, "trend-total") ? "trend-total" : null, ...accountCards(view)].filter(Boolean).find((id) => call(byId(view, id), "track_focus")?.[1].focused);
const everything = (node) => (typeof node === "string" ? [node] : [node.id ?? "", ...node.calls.filter(([k]) => k === "accessibility_label").map(([, v]) => v), ...node.kids.flatMap(everything)]);

test("Trends shows the total chart first and one chart per account with use in the range under it, each named as its Limits card is, and use of no known account named by its app and folder", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude(), beta(), codex()]);
  scanReplies[""] = scanned([...accountRows(), opencodeRow()]);
  scanReplies.studio = scanned([opencodeRow("/home/m/.local/share/opencode")]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  const rows = byId(view, "usage-window-rows").kids.map((k) => k.id);
  assert.ok(rows.indexOf("trend-total") >= 0 && rows.indexOf("trend-total") + 1 === rows.indexOf("trend-accounts"), `${rows}`);
  for (const id of ["trend-claude", "trend-codex", "trend-opencode"]) assert.equal(byId(view, id), null);
  const cards = accountCards(view);
  assert.deepEqual(cards, dataIn(30).accounts.map((c) => `trend-${c.id}`));
  assert.equal(cards.length, 5);
  const named = (id) => ["name", "label", "plan"].map((k) => (byId(view, `${id}-${k}`) ? text(view, `${id}-${k}`) : null));
  const signed = cards.filter((id) => chartOf(view, id).account.signedIn);
  const heads = signed.map(named);
  for (const [id, [name, place, plan]] of signed.map((id, k) => [id, heads[k]])) {
    assert.ok(label(view, id).startsWith(`${[name, plan, place].filter(Boolean).join(", ")}: `), label(view, id));
  }
  const claudes = signed.filter((id) => chartOf(view, id).agent === "claude");
  assert.equal(claudes.length, 2);
  assert.notDeepEqual(named(claudes[0]), named(claudes[1]));
  assert.notEqual(label(view, claudes[0]).split(":")[0], label(view, claudes[1]).split(":")[0]);
  const unknown = cards.filter((id) => !chartOf(view, id).account.signedIn);
  assert.deepEqual(unknown.map(named).sort(), [["OpenCode", "This computer · ~/.local/share/opencode", null], ["OpenCode", "studio · ~/.local/share/opencode", null]]);
  for (const id of unknown) {
    assert.ok(label(view, id).startsWith(`OpenCode, no known account, ${named(id)[1]}: `), label(view, id));
    assert.equal(text(view, `${id}-unknown`), "no known account");
  }
  for (const id of signed) assert.equal(byId(view, `${id}-unknown`), null);
  assert.ok(text(view, "trend-note").includes("each account has its own chart"));
  const trendsSaid = everything(byId(view, "usage-window-trends")).join("\n");
  assert.ok(!trendsSaid.includes("@") && !trendsSaid.includes("example.com"));
  range(view, cx, 7);
  assert.equal(accountCards(view).length, 4);
  assert.ok(!accountCards(view).some((id) => chartOf(view, id).agent === "codex"));
  pick(view, cx, "limits");
  const limits = [0, 1, 2].map((i) => named(`win-usage-local:a${i}`)).map(([name, place, plan]) => [name, place || null, plan]);
  assert.deepEqual([...heads].sort(), [...limits].sort());
  pick(view, cx, "trends");
  leave(win);
});

test("two signed-in accounts with the same name, plan and label are told apart by their emails, on screen and spoken, and their ids hold no email", async () => {
  replies[""] = answer([claude(), claude({ name: ".claude-insight", folder: "/Users/m/.claude-insight" })]);
  scanReplies[""] = scanned(accountRows().slice(0, 2));
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view } = win;
  const cards = accountCards(view);
  assert.equal(cards.length, 2);
  const heads = cards.map((id) => text(view, `${id}-label`));
  assert.deepEqual([...heads].sort(), ["Acme Inc · m@example.com", "Acme Inc · usersmclaudeinsight@example.com"]);
  for (const [k, id] of cards.entries()) assert.ok(label(view, id).startsWith(`Claude, Max (20x), ${heads[k]}: `), label(view, id));
  assert.ok(cards.every((id) => !id.includes("@")));
  leave(win);
});

test("a folder of no known account on the only machine listed is named by its app and folder alone, on screen and spoken", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6 }), opencodeRow()]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view } = win;
  const id = cardOf("opencode");
  assert.equal(text(view, `${id}-name`), "OpenCode");
  assert.equal(text(view, `${id}-unknown`), "no known account");
  assert.equal(text(view, `${id}-label`), "~/.local/share/opencode");
  assert.ok(label(view, id).startsWith("OpenCode, no known account, ~/.local/share/opencode: "), label(view, id));
  leave(win);
});

test("a window being checked or already closed asks for no timer, even with more charts than handles", async () => {
  replies[""] = answer([claude(), beta(), codex()]);
  scanReplies[""] = scanned([...accountRows(), opencodeRow()]);
  const { block, win } = await trendsWin();
  await deliver(block);
  assert.equal(accountCards(win.view).length, 4);
  isChecking = true;
  const checked = openWin("overlay-5");
  pick(checked.view, checked.cx, "trends");
  checked.view.render(checked.cx);
  assert.equal(accountCards(checked.view).length, 4);
  assert.equal(checked.cx.later.length, 0);
  isChecking = false;
  const closed = openWin("overlay-6");
  pick(closed.view, closed.cx, "trends");
  call(byId(closed.view, "usage-window-close"), "on_click")[1]({}, closed.cx);
  closed.view.render(closed.cx);
  assert.equal(closed.cx.later.length, 0);
  win.view.render(win.cx);
  assert.equal(win.cx.later.length, 1);
  leave(win);
});

test("the account charts add up to the total chart in cost and in tokens, in every range and on every day", async () => {
  replies[""] = answer([claude(), beta(), codex()]);
  scanReplies[""] = scanned([...accountRows(), opencodeRow(), crow({ agent: "codex", home: "/Users/m/.codex", model: "mystery", input: 70 })]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  for (const days of [7, 30, 90]) {
    range(view, cx, days);
    const d = dataIn(days);
    const [total] = d.charts;
    assert.deepEqual(accountCards(view), d.accounts.map((c) => `trend-${c.id}`));
    for (const f of ["cost", "tokens"]) {
      assert.ok(near(d.accounts.reduce((a, c) => a + c[f], 0), total[f]), `${days} ${f}`);
      total.days.forEach((day, i) => {
        const sum = (m) => [...m.values()].reduce((a, x) => a + x[f], 0);
        assert.ok(near(d.accounts.reduce((a, c) => a + sum(c.days[i]), 0), sum(day)), `${days} ${f} ${i}`);
      });
    }
    metric(view, cx, "tokens");
    assert.ok(text(view, "trend-total-total").includes(tokensOf(d.accounts.reduce((a, c) => a + c.tokens, 0))));
    metric(view, cx, "cost");
  }
  leave(win);
});

test("every chart is reached with Tab in order and read by day with the keys, also when an account appears or vanishes while the window is open, and the keyboard never stays on a chart that is gone", async () => {
  replies[""] = answer([claude(), beta(), codex()]);
  scanReplies[""] = scanned([...accountRows(), opencodeRow()]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  view.render(cx);
  const cards = () => ["trend-total", ...accountCards(view)];
  assert.equal(cards().length, 5);
  assert.equal(call(byId(view, cards()[4]), "track_focus"), undefined);
  assert.equal(cx.later.length, 1);
  later(cx);
  view.render(cx);
  assert.equal(cx.later.length, 0);
  const handles = cards().map((id) => call(byId(view, id), "track_focus")[1]);
  assert.equal(new Set(handles).size, 5);
  assert.deepEqual(cards().map((id) => call(byId(view, id), "tab_index")[1]), [0, 1, 2, 3, 4].map((k) => HANDLE.charts + k));
  const codexId = cards().find((id) => chartOf(view, id)?.agent === "codex");
  const at = cards().indexOf(codexId);
  focusOn(view, codexId);
  press(view, cx, "home");
  assert.ok(text(view, `${codexId}-caption`).includes(monthDay(START - 29 * DAY)));
  press(view, cx, "end");
  assert.ok(text(view, `${codexId}-caption`).includes(monthDay(START)));
  range(view, cx, 7);
  view.render(cx);
  assert.equal(byId(view, codexId), null);
  later(cx);
  const now7 = cards();
  assert.equal(cx.handles.filter((h) => h.focused).length, 1);
  assert.equal(focusedCard(view), now7[Math.min(at, now7.length - 1)]);
  press(view, cx, "home");
  assert.ok(text(view, `${focusedCard(view)}-caption`).includes(monthDay(START - 6 * DAY)));
  range(view, cx, 30);
  view.render(cx);
  later(cx);
  view.render(cx);
  assert.ok(byId(view, codexId));
  assert.deepEqual(cards().map((id) => call(byId(view, id), "tab_index")[1]), [0, 1, 2, 3, 4].map((k) => HANDLE.charts + k));
  focusOn(view, codexId);
  press(view, cx, "end");
  press(view, cx, "left");
  assert.ok(text(view, `${codexId}-caption`).includes(monthDay(START - DAY)));
  scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 50) })]);
  now += 5 * 60_000;
  minute(win);
  await deliver(block);
  view.render(cx);
  assert.equal(byId(view, "trend-total"), null);
  later(cx);
  assert.equal(cx.handles[0].focused, true);
  assert.equal(cx.handles.filter((h) => h.focused).length, 1);
  leave(win);
});

test("with an odd number of account charts every chart has the same width at two columns, and the charts stack at full width in a narrow window", async () => {
  replies[""] = answer([claude(), beta(), codex()]);
  scanReplies[""] = scanned(accountRows());
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  const grid = () => byId(view, "trend-accounts").kids.map((row) => row.kids);
  const shape = (cell) => cell.calls.filter(([k]) => k !== "id" && k !== "child" && k !== "children");
  assert.deepEqual(grid().map((cells) => cells.length), [2, 2]);
  const cells = grid().flat();
  assert.equal(cells[3].kids.length, 0);
  for (const cell of cells) assert.deepEqual(shape(cell), [["flex_1"], ["min_w", 0]]);
  for (const cell of cells.slice(0, 3)) {
    assert.equal(cell.kids.length, 1);
    assert.ok(call(cell.kids[0], "flex_1") && call(cell.kids[0], "min_w")[1] === 0);
  }
  call(view.render().node, "on_size_change")[1]({ width: 500, height: 400 }, cx);
  assert.deepEqual(grid().map((c) => c.length), [1, 1, 1]);
  assert.deepEqual(grid().flat().map((cell) => cell.kids[0].id), accountCards(view));
  leave(win);
});

const valueOf = (label) => {
  const [, num, unit] = label.match(/^\$?([\d.]+)([KMB]?)$/);
  return Number(num) * ({ "": 1, K: 1e3, M: 1e6, B: 1e9 })[unit];
};

test("each chart's value scale starts at zero, has round steps, reaches past its highest bar, and labels each step with a different, right value", async () => {
  for (const max of [0.0004, 0.004, 0.02, 0.07, 0.3, 1, 7.2, 13, 99, 250, 1234, 12_500, 4.5e7, 3.2e9]) {
    const { top, ticks } = scaleOf(max);
    assert.ok(top >= max, `${max}`);
    assert.equal(ticks.at(-1), 0);
    assert.equal(ticks[0], top);
    const step = ticks[0] - ticks[1];
    const mantissa = step / 10 ** Math.floor(Math.log10(step));
    assert.ok([1, 2, 2.5, 5].some((m) => Math.abs(m - mantissa) < 1e-9), `${max}: ${step}`);
    for (const m of ["cost", "tokens"]) {
      const labels = ticks.map((v) => axisText(m, v, step));
      assert.equal(new Set(labels).size, labels.length, `${m} ${max}: ${labels}`);
      labels.forEach((l, k) => assert.ok(Math.abs(valueOf(l) - ticks[k]) <= 1e-9 * Math.max(1, ticks[k]), `${m} ${max}: ${l} for ${ticks[k]}`));
    }
  }
});

test("every model part is one fill, today's apart from the full days, inside the last day and a fainter form of the same color, and each chart has its own scale", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const X = cardOf("codex");
  const { view } = win;
  const slot = 100 / 30;
  const today = painting(view, `${C}-part0-today`);
  const full = painting(view, `${C}-part0`);
  const sonnet = painting(view, `${C}-part1`);
  assert.equal(painting(view, `${C}-part1-today`), null);
  assert.equal(polygonsOf(today).length, 1);
  for (const [x] of polygonsOf(today)[0]) assert.ok(x >= 29 * slot && x <= 30 * slot, `${x}`);
  for (const p of [full, sonnet]) for (const poly of polygonsOf(p)) for (const [x] of poly) assert.ok(x >= 28 * slot && x <= 29 * slot, `${x}`);
  assert.equal(paintedIn(byId(view, `${C}-plot`)).filter((k) => /-part\d+(-today)?$/.test(k.id)).length, 3);
  assert.notEqual(today.color, full.color);
  assert.ok(today.color.startsWith(full.color), `${today.color} from ${full.color}`);
  assert.notEqual(full.color, sonnet.color);
  const tops = (id) => flat(byId(view, `${id}-axis`))[0];
  assert.notEqual(tops(C), tops(X));
  leave(win);
});

test("each model has the color and the legend entry it has in Projects, in every range and with cost or tokens, ranked by its use over 90 days", async () => {
  scanReplies[""] = scanned([...mixedRows(), crow({ model: "claude-opus-4-1", input: 5e7, day: dayOf(START, 45) })]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const X = cardOf("codex");
  const { view, cx } = win;
  assert.equal(chartIn(7, "claude").models.find((m) => m.model === "claude-opus-5-5").slot, slotsOf.claude[1]);
  const names = [nameOfModel("claude", "claude-opus-5-5"), nameOfModel("claude", "claude-sonnet-5-6"), nameOfModel("codex", "gpt-6.2-sol")];
  const colors = (legends) => names.map((n) => {
    const id = legends.find((l) => byId(view, `${l}-models`) && legendItem(view, l, n));
    return call(markOf(view, id, n), "bg")[1];
  });
  for (const days of [7, 30, 90]) {
    range(view, cx, days);
    const seen = [];
    for (const m of ["cost", "tokens"]) {
      metric(view, cx, m);
      seen.push(JSON.stringify(colors([C, X])));
      seen.push(JSON.stringify(colors(["trend-total"])));
    }
    assert.equal(new Set(seen).size, 1, `${days}`);
    const trend = colors([C, X]);
    pick(view, cx, "projects");
    assert.deepEqual(colors(projectCards(view).map((k) => k.id)), trend, `${days}`);
    if (days === 90) {
      const old = nameOfModel("claude", "claude-opus-4-1");
      const projectsOld = call(markOf(view, projectCards(view).map((k) => k.id).find((l) => legendItem(view, l, old)), old), "bg")[1];
      pick(view, cx, "trends");
      assert.equal(call(markOf(view, C, old), "bg")[1], projectsOld);
    } else pick(view, cx, "trends");
  }
  leave(win);
});

test("the switch shows cost or tokens by click and by keyboard, and both totals equal the Projects figures for the range", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const X = cardOf("codex");
  const { view, cx } = win;
  const chosen = (m) => call(byId(view, `usage-window-metric-${m}`), "aria_selected")[1];
  for (const days of [7, 30, 90]) {
    range(view, cx, days);
    const s = summarizeHistory(listed, days);
    const cost = s.projects.reduce((a, p) => a + p.cost, 0);
    const toks = s.projects.reduce((a, p) => a + p.input + p.output, 0);
    const codex = s.projects.flatMap((p) => p.models).filter((m) => m.agent === "codex").reduce((a, m) => a + m.cost, 0);
    metric(view, cx, "cost");
    assert.ok(text(view, "trend-total-total").includes(usdOf(cost)));
    assert.ok(text(view, `${X}-total`).includes(usdOf(codex)));
    cx.handles[HANDLE.tokens].focus();
    press(view, cx, "enter");
    assert.equal(chosen("tokens"), true);
    assert.ok(text(view, "trend-total-total").includes(tokensOf(toks)));
    cx.handles[HANDLE.cost].focus();
    press(view, cx, "space");
    assert.equal(chosen("cost"), true);
    assert.ok(text(view, "trend-total-total").includes(usdOf(cost)));
    press(view, cx, "right");
    assert.equal(cx.handles[HANDLE.tokens].focused, true);
    assert.equal(chosen("tokens"), true);
    press(view, cx, "right");
    assert.equal(chosen("cost"), true);
    assert.ok(byId(view, "usage-window-trends"));
  }
  assert.deepEqual(call(byId(view, "usage-window-metric-cost"), "role"), ["role", "radio_button"]);
  assert.deepEqual(call(byId(view, "usage-window-metric"), "role"), ["role", "radio_group"]);
  leave(win);
});

test("a day's date, total and figure per model can be read by pointing at it, in every chart at once, and pointing away clears it", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const X = cardOf("codex");
  const { view, cx } = win;
  const notes = cx.notified;
  const move = (x) => call(byId(view, `${C}-plot`), "on_mouse_move")[1]({ local_position: { x, y: 5 }, bounds: { x: 0, y: 0, width: 300, height: 100 } }, cx);
  move(300 * (28.5 / 30));
  assert.equal(cx.notified, notes + 1);
  move(300 * (28.6 / 30));
  assert.equal(cx.notified, notes + 1);
  const d = chartIn(30, "claude").days[28];
  const opus = d.get("claude\nclaude-opus-5-5").cost;
  const sonnet = d.get("claude\nclaude-sonnet-5-6").cost;
  const caption = text(view, `${C}-caption`);
  assert.ok(caption.includes(monthDay(START - DAY)), caption);
  assert.ok(caption.includes(usdOf(opus + sonnet)), caption);
  assert.ok(text(view, `${C}-models`).includes(usdOf(opus)));
  assert.ok(text(view, `${C}-models`).includes(usdOf(sonnet)));
  assert.ok(text(view, "trend-total-caption").includes(usdOf(opus + sonnet)));
  assert.ok(!text(view, `${X}-models`).includes(usdOf(chartIn(30, "codex").cost)));
  assert.deepEqual(call(byId(view, `${C}-caption`), "role"), ["role", "status"]);
  assert.ok(byId(view, `${C}-day`));
  call(byId(view, `${C}-plot`), "on_hover")[1](false, cx);
  assert.ok(!text(view, `${C}-caption`).includes(monthDay(START - DAY)));
  assert.equal(byId(view, `${C}-day`), null);
  leave(win);
});

test("with the keyboard on a chart, Left, Right, Home and End pick a day, and the chart's spoken label carries the date, the total and each model", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const { view, cx } = win;
  range(view, cx, 7);
  assert.deepEqual(call(byId(view, "trend-total"), "tab_index"), ["tab_index", HANDLE.charts]);
  assert.deepEqual(call(byId(view, C), "tab_index"), ["tab_index", HANDLE.charts + 1 + accountCards(view).indexOf(C)]);
  focusOn(view, C);
  const stopped = cx.stopped;
  press(view, cx, "left");
  assert.equal(cx.stopped, stopped + 1);
  assert.ok(byId(view, "usage-window-trends"));
  const today = chartIn(7, "claude").days[6].get("claude\nclaude-opus-5-5").cost;
  assert.ok(text(view, `${C}-caption`).includes(usdOf(today)));
  press(view, cx, "left");
  const said = label(view, C);
  assert.ok(said.includes(monthDay(START - DAY)), said);
  assert.ok(said.includes(nameOfModel("claude", "claude-opus-5-5")), said);
  assert.ok(said.includes(nameOfModel("claude", "claude-sonnet-5-6")), said);
  const d = chartIn(7, "claude").days[5];
  assert.ok(said.includes(usdOf(d.get("claude\nclaude-opus-5-5").cost + d.get("claude\nclaude-sonnet-5-6").cost)), said);
  press(view, cx, "home");
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START - 6 * DAY)));
  press(view, cx, "left");
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START - 6 * DAY)));
  press(view, cx, "end");
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START)));
  press(view, cx, "right");
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START)));
  call(byId(view, `${C}-plot`), "on_hover")[1](false, cx);
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START)));
  assert.deepEqual(call(byId(view, C), "role"), ["role", "group"]);
  focusOn(view, "trend-total");
  press(view, cx, "home");
  assert.ok(text(view, "trend-total-caption").includes(monthDay(START - 6 * DAY)));
  leave(win);
});

test("each chart's line is its 7-day average, drawn only where its whole week is known and never through today", async () => {
  scanReplies[""] = scanned(Array.from({ length: 20 }, (_, b) => crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e5 * (b + 1), day: dayOf(START, b) })));
  const { block, win } = await trendsWin();
  await deliver(block);
  const X = cardOf("codex");
  const { view, cx } = win;
  range(view, cx, 7);
  const points = pointsOf(painting(view, `${X}-line`));
  assert.equal(points.length, 6);
  assert.ok(Math.max(...points.map(([x]) => x)) < 100 * (6 / 7));
  const avg = chartIn(7, "codex").trend.cost[0];
  const days30 = chartIn(30, "codex").days;
  assert.ok(Math.abs(avg - [0, 1, 2, 3, 4, 5, 6].reduce((a, k) => a + days30[23 - k].get("codex\ngpt-6.2-sol").cost, 0) / 7) < 1e-9);
  focusOn(view, X);
  press(view, cx, "home");
  assert.ok(text(view, `${X}-caption`).includes(usdOf(avg)));
  press(view, cx, "end");
  assert.ok(!text(view, `${X}-caption`).includes(usdOf(avg)));
  leave(win);
});

test("each machine whose Claude Code records start inside the range is marked by name, days before the earliest record read as not known, and the line waits a week after it and says so", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 10) }), crow({ input: 1e6, day: dayOf(START, 1) }), crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e6, day: dayOf(START, 20) }), crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e6 })], [], { homes: [homeOf(false), homeOf(false, "codex")] });
  scanReplies.studio = scanned([crow({ input: 1e6, day: dayOf(START, 5) })], [], { homes: [homeOf(false)] });
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const X = cardOf("codex");
  const { view, cx } = win;
  const claude = notesIn(view, C).join(" | ");
  for (const fact of [monthDay(START - 10 * DAY), monthDay(START - 5 * DAY), "studio", monthDay(START - 4 * DAY)]) assert.ok(claude.includes(fact), `${fact}: ${claude}`);
  assert.deepEqual(notesIn(view, "trend-total"), notesIn(view, C));
  assert.deepEqual(notesIn(view, X), []);
  assert.ok(label(view, C).includes("studio"));
  assert.equal(pointsOf(painting(view, `${C}-marks`)).length, 4);
  assert.equal(painting(view, `${X}-marks`), null);
  const xs = pointsOf(painting(view, `${C}-line`)).map(([x]) => x);
  assert.ok(Math.min(...xs) > 100 * ((29 - 10 + 6) / 30));
  focusOn(view, C);
  press(view, cx, "home");
  assert.ok(!text(view, `${C}-caption`).includes("$"), text(view, `${C}-caption`));
  assert.ok(!text(view, `${C}-models`).includes("$"));
  assert.ok(!label(view, C).includes(usdOf(0)));
  for (let i = 0; i < 9; i++) press(view, cx, "right");
  assert.ok(text(view, "trend-total-caption").includes(monthDay(START - 20 * DAY)));
  const codex = chartIn(30, "codex").days[9].get("codex\ngpt-6.2-sol").cost;
  assert.ok(text(view, "trend-total-caption").includes(usdOf(codex)));
  press(view, cx, "end");
  assert.ok(text(view, `${C}-caption`).includes("$"));
  leave(win);
});

test("a first record on the range's first day or a few days before it says why the line waits, with no mark in the plot", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 9) }), crow({ input: 1e6 })], [], { homes: [homeOf(false)] });
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const { view, cx } = win;
  range(view, cx, 7);
  const said = notesIn(view, C).join(" ");
  assert.ok(said.includes(monthDay(START - 9 * DAY)) && said.includes(monthDay(START - 3 * DAY)), said);
  assert.equal(painting(view, `${C}-marks`), null);
  assert.ok(label(view, C).includes(monthDay(START - 9 * DAY)));
  range(view, cx, 30);
  assert.ok(notesIn(view, C).join(" ").includes(monthDay(START - 9 * DAY)));
  leave(win);
});

test("with Claude Code read in part, a read still pending, or no answer from the scanner, nothing in the tab names the earliest record read as a first record, and the line still waits with a reason", async () => {
  const cases = [
    { complete: false, agents: { ...FOUND, claude: { status: "partial", older: true, error: "unreadable", unreadable: 2, paths: ["/x"] } }, homes: [homeOf(null)] },
    { agents: { ...FOUND, claude: { status: "found", older: true } }, stats: { filesRead: 1, bytesRead: 1, pending: 3, ms: 5 }, homes: [homeOf(true)] },
    { complete: false, agents: { ...FOUND, claude: { status: "partial", older: null, error: "unreadable", unreadable: 2, paths: ["/x"] } }, homes: [homeOf(null)] },
    { agents: { ...FOUND, claude: { status: "found", files: 1 } } },
  ];
  for (const extra of cases) {
    scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 10) }), crow({ input: 1e6 })], [], extra);
    const { block, win } = await trendsWin();
    await deliver(block);
    const C = cardOf("claude");
    const { view, cx } = win;
    const first = monthDay(START - 10 * DAY);
    for (const id of [C, "trend-total"]) {
      const said = notesIn(view, id);
      assert.ok(said.length > 0, JSON.stringify(extra));
      assert.ok(!said.join(" ").includes(first), said.join(" "));
      assert.ok(!label(view, id).includes(first), label(view, id));
      assert.equal(painting(view, `${id}-marks`), null);
    }
    focusOn(view, C);
    press(view, cx, "home");
    const before = text(view, `${C}-caption`);
    assert.ok(!before.includes("$") && !before.includes(first), before);
    leave(win);
  }
});

test("unpriced models, failed machines, unreadable folders and unfinished scans are named as in Projects, nothing unpriced reads as zero, and an unpriced model's legend mark is drawn as in Projects", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  scanReplies[""] = scanned([crow({ model: "claude-new-9", input: 5 }), crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e6 })], [], { complete: false, agents: { ...FOUND, claude: { status: "partial", error: "unreadable", unreadable: 2, paths: ["/x"] } }, stats: { filesRead: 1, bytesRead: 1, pending: 3, ms: 5 } });
  scanReplies.studio = scanFailed("no-python");
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const { view, cx } = win;
  const lines = flat(byId(view, "trend-notices"));
  assert.ok(lines.some((l) => l.includes(nameOfModel("claude", "claude-new-9"))));
  assert.ok(!text(view, `${C}-total`).includes(usdOf(0)));
  assert.ok(!text(view, `${C}-models`).includes(usdOf(0)));
  const name = nameOfModel("claude", "claude-new-9");
  const trendMark = markOf(view, C, name);
  focusOn(view, C);
  press(view, cx, "end");
  assert.ok(!text(view, `${C}-caption`).includes(usdOf(0)));
  assert.ok(!text(view, `${C}-models`).includes(usdOf(0)));
  pick(view, cx, "projects");
  assert.deepEqual(flat(byId(view, "proj-notices")), lines);
  const projectMark = markOf(view, projectCards(view).map((k) => k.id).find((l) => byId(view, `${l}-models`) && legendItem(view, l, name)), name);
  const style = (mark) => ["bg", "border", "border_color"].map((k) => Boolean(call(mark, k)));
  assert.deepEqual(style(trendMark), style(projectMark));
  assert.deepEqual(style(trendMark), [false, true, true]);
  pick(view, cx, "trends");
  leave(win);
});

test("in cost, a week of unpriced use has no average and no line, and a day and a week with priced and unpriced use say they leave something out", async () => {
  scanReplies[""] = scanned([
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((b) => crow({ agent: "codex", model: "mystery", input: 100, day: dayOf(START, b) })),
    crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e6, day: dayOf(START, 2) }),
  ]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const X = cardOf("codex");
  const { view, cx } = win;
  range(view, cx, 7);
  const xs = pointsOf(painting(view, `${X}-line`)).map(([x]) => x);
  assert.ok(Math.min(...xs) > 100 * (3 / 7), `${xs}`);
  metric(view, cx, "tokens");
  assert.ok(Math.min(...pointsOf(painting(view, `${X}-line`)).map(([x]) => x)) < 100 * (1 / 7));
  metric(view, cx, "cost");
  focusOn(view, X);
  press(view, cx, "home");
  assert.ok(!text(view, `${X}-caption`).includes("$"), text(view, `${X}-caption`));
  for (let i = 0; i < 4; i++) press(view, cx, "right");
  const c = chartIn(7, "codex");
  assert.ok(text(view, `${X}-caption`).includes(`${usdOf(c.days[4].get("codex\ngpt-6.2-sol").cost)}+`), text(view, `${X}-caption`));
  assert.ok(text(view, `${X}-caption`).includes(`${usdOf(c.trend.cost[4])}+`), text(view, `${X}-caption`));
  leave(win);
});

test("with no use in the range, Trends says so in the words Projects uses; before any read it does not", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 40) })]);
  const { block, win } = await trendsWin();
  assert.equal(byId(win.view, "trend-empty"), null);
  await deliver(block);
  const { view, cx } = win;
  assert.ok(byId(view, "trend-empty"));
  assert.equal(byId(view, "trend-total"), null);
  const said = text(view, "trend-empty");
  pick(view, cx, "projects");
  assert.equal(text(view, "proj-empty"), said);
  pick(view, cx, "trends");
  range(view, cx, 90);
  assert.equal(byId(view, "trend-empty"), null);
  assert.ok(byId(view, "trend-total"));
  leave(win);
});

test("a Trends draw never waits on a scan, keeps its charts while a newer scan runs, and starts no second scan of a machine", async () => {
  const { block, win } = await trendsWin();
  const first = deferred();
  scanReplies[""] = () => first.promise;
  await deliver(block);
  assert.equal(byId(win.view, "trend-total"), null);
  assert.ok(spins(byId(win.view, "trend-notices")));
  first.resolve(scanned([crow({ input: 1e6 })]));
  await block.cx.settle();
  assert.ok(byId(win.view, "trend-total"));
  now += 5 * 60_000;
  minute(win);
  const second = deferred();
  scanReplies[""] = () => second.promise;
  await deliver(block);
  pick(win.view, win.cx, "projects");
  pick(win.view, win.cx, "trends");
  block.view.tick(block.cx);
  while (commands.length > 1) commands.shift()("scan");
  await block.cx.settle();
  assert.equal(scans.length, 2);
  assert.ok(byId(win.view, "trend-total"));
  assert.ok(spins(byId(win.view, "trend-notices")));
  second.resolve(scanned([crow({ input: 1e6 }), crow({ agent: "codex", model: "gpt-6.2-sol", input: 1e6 })]));
  await block.cx.settle();
  assert.ok(byId(win.view, cardOf("codex")));
  leave(win);
});

test("a pointer move from a draw of another range picks no day, so the next draw is unharmed", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  const old = call(byId(view, "trend-total-plot"), "on_mouse_move")[1];
  range(view, cx, 7);
  const notes = cx.notified;
  old({ local_position: { x: 290, y: 5 }, bounds: { x: 0, y: 0, width: 300, height: 100 } }, cx);
  old({ local_position: { x: 5, y: 5 }, bounds: { x: 0, y: 0, width: 300, height: 100 } }, cx);
  assert.equal(cx.notified, notes);
  assert.equal(byId(view, "trend-total-day"), null);
  call(byId(view, "trend-total-plot"), "on_mouse_move")[1]({ local_position: { x: 290, y: 5 }, bounds: { x: 0, y: 0, width: 300, height: 100 } }, cx);
  assert.ok(text(view, "trend-total-caption").includes(monthDay(START)));
  leave(win);
});

test("past midnight with the window open and a day picked, the next draw moves the range on and still reads a day inside it", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const { view, cx } = win;
  range(view, cx, 7);
  focusOn(view, C);
  press(view, cx, "end");
  assert.ok(text(view, `${C}-caption`).includes(monthDay(START)));
  now += DAY;
  block.view.tick(block.cx);
  await block.cx.settle();
  const caption = text(view, `${C}-caption`);
  assert.ok(caption.includes(monthDay(START + DAY)), caption);
  assert.ok(caption.includes(usdOf(0)), caption);
  press(view, cx, "left");
  assert.ok(text(view, `${C}-caption`).includes(usdOf(chartIn(7, "claude").days[5].get("claude\nclaude-opus-5-5").cost)));
  leave(win);
});

test("without a path painter the tab still draws its charts' text and throws nothing", async () => {
  scanReplies[""] = mixed();
  const { block, win } = await trendsWin();
  delete globalThis.window;
  await deliver(block);
  assert.ok(byId(win.view, "trend-total-total"));
  assert.deepEqual(paintedIn(byId(win.view, "trend-total-plot")), []);
  leave(win);
});

test("no project name, folder or machine name reaches shared state or local storage from the Trends tab, though a mark names the machine", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio-box", layout: "ready" }];
  scanReplies[""] = scanned([crow({ project: "/Users/m/Developer/secret-shop", input: 1e6, day: dayOf(START, 40) }), crow({ project: "/Users/m/Developer/secret-shop", input: 1e6 })], [], { homes: [homeOf(false)] });
  scanReplies["studio-box"] = scanned([crow({ project: "/home/m/hidden-api", input: 1e6, day: dayOf(START, 3) })], [], { homes: [homeOf(false)] });
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  assert.ok(notesIn(win.view, C).join(" ").includes("studio-box"));
  block.view.render();
  for (const secret of ["secret-shop", "hidden-api", "studio-box", "/Users/m/Developer", "/home/m/hidden"]) assert.ok(!sharedValues.join("\n").includes(secret), `${secret} reached shared state`);
  for (const secret of ["secret-shop", "hidden-api", "/Users/m/Developer", "/home/m/hidden"]) assert.ok(![...store.values()].join("\n").includes(secret), `${secret} reached local storage`);
  leave(win);
});

function trendData() {
  const claude = ["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
  const variants = [...claude, "claude-opus-5-6 (fast)", "claude-opus-5-5 (fast)", "claude-haiku-5-5 (long)"];
  const models = [...variants.map((m) => ["claude", m]), ["codex", "gpt-6.2-sol"], ["codex", "gpt-6-luna"], ["codex", "gpt-6.3-astra"], ["opencode", "big-pickle"], ["opencode", "claude-sonnet-5-6"]];
  const rows = [];
  for (let d = 0; d < 90; d++) {
    for (let p = 0; p < 50; p++) {
      for (const [agent, model] of models.filter((_, k) => (k + p + d) % 3 === 0)) {
        rows.push(crow({ day: dayOf(START, d), agent, project: `/Users/m/Developer/project-${p}`, model, input: 1000 + d, output: 500, cacheRead: 2e6, cacheWrite: 1e4, messages: 40 }));
      }
    }
  }
  return { reply: scanned(rows), models: models.length };
}

test("a Trends draw with 90 days, three accounts and the real count of models stays well under Herdr's 50 ms", async (t) => {
  const { reply, models } = trendData();
  scanReplies[""] = reply;
  const { block, win } = await trendsWin();
  await deliver(block);
  const { view, cx } = win;
  range(view, cx, 90);
  const time = (draw) => { const at = performance.now(); draw(); return performance.now() - at; };
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const cold = median(Array.from({ length: 7 }, () => { history.version++; return time(() => view.render()); }));
  const warm = median(Array.from({ length: 7 }, () => time(() => view.render())));
  const move = (x) => call(byId(view, "trend-total-plot"), "on_mouse_move")[1]({ local_position: { x, y: 5 }, bounds: { x: 0, y: 0, width: 900, height: 150 } }, cx);
  const hover = median(Array.from({ length: 7 }, (_, i) => time(() => { move(i * 100 + 5); view.render(); })));
  const polygons = paintedIn(byId(view, "trend-total-plot")).reduce((a, k) => a + call(k, "painted")[1].ops.filter(([op]) => op === "add_polygon").length, 0);
  t.diagnostic(`${models} models: median first draw after a scan ${cold.toFixed(1)} ms, median later draw ${warm.toFixed(1)} ms, median draw after a pointer move ${hover.toFixed(1)} ms, ${polygons} bar parts in the total chart`);
  assert.deepEqual(dataIn(90).accounts.map((c) => c.agent).sort(), ["claude", "codex", "opencode"]);
  assert.equal(accountCards(view).length, 3);
  assert.equal(trendsOf(listed, 90).charts[0].models.length, models);
  assert.ok(polygons > 500);
  assert.ok(cold < 50, `the median first draw took ${cold} ms`);
  assert.ok(warm < 20, `the median later draw took ${warm} ms`);
  assert.ok(hover < 20, `the median draw after a pointer move took ${hover} ms`);
  leave(win);
});

test("a lone day with an average draws a short line across that day", async () => {
  scanReplies[""] = scanned([crow({ input: 1e6, day: dayOf(START, 7) }), crow({ input: 1e6 })]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const C = cardOf("claude");
  const { view, cx } = win;
  range(view, cx, 7);
  assert.deepEqual(chartIn(7, "claude").trend.tokens.map((v) => v !== null), [false, false, false, false, false, true, false]);
  const points = pointsOf(painting(view, `${C}-line`));
  assert.equal(points.length, 2);
  assert.equal(points[0][1], points[1][1]);
  for (const [x] of points) assert.ok(x > 100 * (5 / 7) && x < 100 * (6 / 7), `${x}`);
  assert.ok(points[1][0] - points[0][0] > 100 / 7 / 3);
  leave(win);
});

test("the spoken forms of a partly priced and a fully unpriced model say what Projects says, by range and by day", async () => {
  scanReplies[""] = scanned([
    crow({ agent: "codex", model: "mystery-a", project: "/r/a", recordedCost: 2, input: 10 }),
    crow({ agent: "codex", model: "mystery-a", project: "/r/a", input: 20, day: dayOf(START, 1) }),
    crow({ agent: "codex", model: "mystery-b", project: "/r/a", input: 30 }),
  ]);
  const { block, win } = await trendsWin();
  await deliver(block);
  const X = cardOf("codex");
  const { view, cx } = win;
  const partly = nameOfModel("codex", "mystery-a");
  const none = nameOfModel("codex", "mystery-b");
  const spoken = (id, name) => call(legendItem(view, id, name), "accessibility_label")[1];
  const trend = [spoken(X, partly), spoken(X, none)];
  assert.ok(trend[0].includes(partly) && trend[0].includes(usdOf(2)), trend[0]);
  assert.ok(trend[1].includes(none) && !trend[1].includes("$"), trend[1]);
  assert.notEqual(trend[0].split(usdOf(2))[1], "");
  pick(view, cx, "projects");
  openAll(view);
  assert.deepEqual([spoken("proj-0", partly), spoken("proj-0", none)], trend);
  pick(view, cx, "trends");
  focusOn(view, X);
  press(view, cx, "end");
  const today = label(view, X);
  assert.ok(today.includes(partly) && today.includes(usdOf(2)), today);
  assert.ok(today.includes(none), today);
  assert.equal(spoken(X, none), trend[1]);
  press(view, cx, "left");
  const yesterday = spoken(X, partly);
  assert.ok(yesterday.includes(partly) && !yesterday.includes("$"), yesterday);
  leave(win);
});


const { hours: hoursOf } = await import("../mods/usage/projects.js");
const gamma = () => claude({ name: ".claude-gamma", folder: "/Users/m/.claude-gamma", label: "Gamma Co", organization: "Gamma Co" });
const gammaRows = () => [
  crow({ home: "/Users/m/.claude-gamma", project: "/r/one", input: 3e6, output: 100 }),
  crow({ home: "/Users/m/.claude-gamma", project: "/r/two", model: "claude-sonnet-5-6", input: 1e6, cacheRead: 2e6 }),
  crow({ home: "/Users/m/.claude-gamma", project: "/r/two", model: "mystery", input: 40 }),
  crow({ agent: "codex", home: "/Users/m/.codex-gamma", project: "/r/one", model: "gpt-6.2-sol", input: 2e6, output: 300, day: dayOf(START, 10) }),
  crow({ agent: "opencode", home: "/Users/m/.local/share/opencode-gamma", project: "/r/two", model: "big-pickle", input: 5e5 }),
];
const gammaTime = () => [
  { day: dayOf(START), agent: "claude", home: "/Users/m/.claude-gamma", project: "/r/one", seconds: 3600 },
  { day: dayOf(START), agent: "claude", home: "/Users/m/.claude-gamma", project: "/r/two", seconds: 600 },
  { day: dayOf(START, 10), agent: "codex", home: "/Users/m/.codex-gamma", project: "/r/one", seconds: 1200 },
];
const twin = () => claude({ name: ".claude-twin", folder: "/Users/m/.claude-twin" });
const groupsIn = (days) => summarizeHistory(listed, days, now, signedIn()).accounts;
const sumLabel = (view, g) => label(view, `${g.id}-sum`);
const closeAll = (view) => { for (const g of groupsOf(view)) if (isOpen(view, g)) toggle(view, g); };
const focusedGroup = (view) => groupsOf(view).find((g) => call(byId(view, `${g.id}-sum`), "track_focus")?.[1].focused)?.id;
const focusedNode = (node) => (typeof node === "string" ? null : call(node, "track_focus")?.[1].focused ? node : node.kids.map(focusedNode).find(Boolean) ?? null);
function typed(view, cx, key) {
  press(view, cx, key);
  const node = focusedNode(view.render().node);
  const click = (key === "enter" || key === "space") && node && call(node, "on_click");
  if (click) click[1]({}, cx);
}
const headOf = (view, g) => ["name", "unknown", "label", "plan", "time", "in", "out", "cost"].map((k) => (byId(view, `${g.id}-${k}`) ? text(view, `${g.id}-${k}`) : null));

async function gammaWin() {
  replies[""] = answer([gamma()]);
  scanReplies[""] = scanned(gammaRows(), gammaTime());
  const { block, win } = await projects();
  await deliver(block);
  return win;
}

test("Projects shows one collapsed group per account with use in the range, with its name, time, tokens, cost and a subtotal bar by model, says all of it aloud, and draws no project of a collapsed group", async () => {
  const { view, cx } = await gammaWin();
  const groups = groupsOf(view);
  assert.deepEqual(groups.map((g) => g.id), groupsIn(30).map((g) => `proj-${g.id}`));
  const [mine, codexFolder, opencodeFolder] = groups;
  assert.deepEqual(headOf(view, mine), ["Claude", null, "Gamma Co", "Max (20x)", "1h 10m", "6.0M in", "100 out", "$14.20+"]);
  assert.deepEqual(headOf(view, codexFolder), ["Codex", "no known account", "~/.codex-gamma", null, "20m", "2.0M in", "300 out", "$4.00"]);
  assert.deepEqual(headOf(view, opencodeFolder).slice(0, 4), ["OpenCode", "no known account", "~/.local/share/opencode-gamma", null]);
  assert.equal(sumLabel(view, mine), "Claude, Max (20x), Gamma Co: $14.20 estimated cost, leaving out part of 1 model that has no list price, 1h 10m working time, 6.0M tokens in including cached tokens, 4.0M of them not cached, 100 tokens out, 2 projects, collapsed");
  assert.equal(sumLabel(view, codexFolder), "Codex, no known account, ~/.codex-gamma: $4.00 estimated cost, 20m working time, 2.0M tokens in including cached tokens, 2.0M of them not cached, 300 tokens out, 1 project, collapsed");
  assert.equal(byId(view, `${mine.id}-bar`).kids.length, 2);
  assert.equal(byId(view, `${mine.id}-models`).kids.length, 3);
  assert.equal(byId(view, `${codexFolder.id}-bar`).kids.length, 1);
  for (const g of groups) {
    assert.equal(isOpen(view, g), false, g.id);
    assert.equal(byId(view, `${g.id}-projects`), null, g.id);
  }
  assert.equal(byId(view, "proj-0"), null);
  toggle(view, mine);
  assert.equal(sumLabel(view, mine), "Claude, Max (20x), Gamma Co: $14.20 estimated cost, leaving out part of 1 model that has no list price, 1h 10m working time, 6.0M tokens in including cached tokens, 4.0M of them not cached, 100 tokens out, 2 projects, expanded");
  toggle(view, mine);
  const ids = everything(byId(view, "usage-window-projects")).filter((x) => /^proj-/.test(x));
  assert.ok(ids.every((x) => !x.includes("@") && !x.includes("example")), ids.join(" "));
  pick(view, cx, "limits");
});

test("accounts of the same name, plan and label show their emails, an account with a name of its own shows none, and folders of no known account on two machines are named by machine, on screen and spoken", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([claude(), twin(), beta()]);
  scanReplies[""] = scanned([crow({ input: 3e6 }), crow({ home: "/Users/m/.claude-twin", input: 2e6 }), crow({ home: "/Users/m/.claude-insight", input: 1e6 }), opencodeRow()]);
  scanReplies.studio = scanned([opencodeRow("/home/m/.local/share/opencode")]);
  const { block, win } = await projects();
  await deliver(block);
  const { view, cx } = win;
  const shown = groupsOf(view).map((g) => [text(view, `${g.id}-name`), text(view, `${g.id}-label`)]);
  assert.deepEqual(shown.sort(), [
    ["Claude", "Acme Inc · m@example.com"],
    ["Claude", "Acme Inc · usersmclaudetwin@example.com"],
    ["Claude", "Beta Lab"],
    ["OpenCode", "This computer · ~/.local/share/opencode"],
    ["OpenCode", "studio · ~/.local/share/opencode"],
  ]);
  const said = groupsOf(view).map((g) => sumLabel(view, g).split(": ")[0]);
  assert.deepEqual(said.sort(), [
    "Claude, Max (20x), Acme Inc · m@example.com",
    "Claude, Max (20x), Acme Inc · usersmclaudetwin@example.com",
    "Claude, Max (20x), Beta Lab",
    "OpenCode, no known account, This computer · ~/.local/share/opencode",
    "OpenCode, no known account, studio · ~/.local/share/opencode",
  ]);
  assert.ok(groupsOf(view).every((g) => !g.id.includes("@")));
  pick(view, cx, "limits");
});

test("an account whose name another signed-in account shares shows its email in Projects and in Trends alike, also when the other has no use in the range", async () => {
  replies[""] = answer([claude(), twin()]);
  scanReplies[""] = scanned([crow({ input: 3e6 }), crow({ home: "/Users/m/.claude-twin", input: 2e6, day: dayOf(START, 40) })]);
  painter();
  const { block, win } = await projects();
  await deliver(block);
  const { view, cx } = win;
  const [g] = groupsOf(view);
  assert.equal(groupsOf(view).length, 1);
  assert.equal(text(view, `${g.id}-label`), "Acme Inc · m@example.com");
  pick(view, cx, "trends");
  assert.deepEqual(accountCards(view).map((id) => text(view, `${id}-label`)), ["Acme Inc · m@example.com"]);
  leave(win);
});

test("an account opens by click into its projects, each with its own figures and bar, several stay open at once, and a click closes one again", async () => {
  const { view, cx } = await gammaWin();
  const groups = groupsIn(30);
  const [first, second] = groups.map((g) => ({ id: `proj-${g.id}`, g }));
  toggle(view, first);
  assert.equal(isOpen(view, first), true);
  const shown = byId(view, `${first.id}-projects`).kids;
  assert.deepEqual(shown.map((k) => text(view, `${k.id}-name`)), ["one", "two"]);
  assert.deepEqual(["time", "in", "out", "cost"].map((k) => text(view, `${shown[0].id}-${k}`)), ["1h 00m", "3.0M in", "100 out", "$12.00"]);
  assert.deepEqual(["time", "in", "out", "cost"].map((k) => text(view, `${shown[1].id}-${k}`)), ["10m", "3.0M in", "0 out", "$2.20+"]);
  assert.equal(byId(view, `${shown[0].id}-bar`).kids.length, 1);
  assert.equal(byId(view, `${shown[1].id}-models`).kids.length, 2);
  assert.equal(byId(view, `${second.id}-projects`), null);
  toggle(view, second);
  assert.equal(byId(view, `${first.id}-projects`).kids.length, 2);
  assert.equal(byId(view, `${second.id}-projects`).kids.length, 1);
  toggle(view, first);
  assert.equal(byId(view, `${first.id}-projects`), null);
  assert.ok(sumLabel(view, first).endsWith(", collapsed"));
  assert.ok(byId(view, `${second.id}-projects`));
  closeAll(view);
  pick(view, cx, "limits");
});

test("an open account stays open through a redraw, a change of range, a change of tab, and closing and opening the window", async () => {
  const { view, cx } = await gammaWin();
  const [g] = groupsOf(view);
  toggle(view, g);
  view.render();
  assert.equal(isOpen(view, g), true);
  range(view, cx, 7);
  assert.equal(isOpen(view, g), true);
  range(view, cx, 90);
  assert.equal(isOpen(view, g), true);
  pick(view, cx, "trends");
  pick(view, cx, "projects");
  assert.equal(isOpen(view, g), true);
  press(view, cx, "escape");
  const next = openWin("overlay-9");
  assert.ok(byId(next.view, "usage-window-projects"));
  assert.equal(isOpen(next.view, g), true);
  assert.ok(byId(next.view, `${g.id}-projects`));
  closeAll(next.view);
  range(next.view, next.cx, 30);
  pick(next.view, next.cx, "limits");
});

test("each account is reached with Tab, opens and closes once per press of Enter or Space, opens with Right and closes with Left without changing the tab, and when one vanishes the keyboard moves to the account in its place", async () => {
  const { view, cx } = await gammaWin();
  view.render(cx);
  later(cx);
  const sums = () => groupsOf(view).map((g) => byId(view, `${g.id}-sum`));
  assert.equal(sums().length, 3);
  for (const s of sums()) assert.deepEqual(call(s, "role"), ["role", "button"]);
  assert.deepEqual(sums().map((s) => call(s, "tab_index")[1]), [0, 1, 2].map((k) => HANDLE.charts + k));
  assert.equal(new Set(sums().map((s) => call(s, "track_focus")[1])).size, 3);
  const gone = { id: `proj-${groupsIn(30).find((g) => g.agent === "codex").id}` };
  const at = groupsOf(view).findIndex((g) => g.id === gone.id);
  focusOn(view, `${gone.id}-sum`);
  typed(view, cx, "enter");
  assert.equal(isOpen(view, gone), true);
  typed(view, cx, "enter");
  assert.equal(isOpen(view, gone), false);
  typed(view, cx, "space");
  assert.equal(isOpen(view, gone), true);
  typed(view, cx, "space");
  assert.equal(isOpen(view, gone), false);
  for (const [key, open] of [["left", false], ["right", true], ["right", true], ["left", false]]) {
    typed(view, cx, key);
    assert.equal(isOpen(view, gone), open, key);
    assert.ok(byId(view, "usage-window-projects"), key);
    assert.equal(focusedGroup(view), gone.id, key);
  }
  typed(view, cx, "right");
  range(view, cx, 7);
  view.render(cx);
  assert.equal(byId(view, gone.id), null);
  later(cx);
  const left = groupsOf(view).map((g) => g.id);
  assert.equal(left.length, 2);
  assert.equal(cx.handles.filter((h) => h.focused).length, 1);
  assert.equal(focusedGroup(view), left[Math.min(at, left.length - 1)]);
  range(view, cx, 30);
  view.render(cx);
  later(cx);
  assert.equal(isOpen(view, gone), true);
  assert.ok(call(byId(view, `${gone.id}-sum`), "track_focus"));
  focusOn(view, `${gone.id}-sum`);
  pick(view, cx, "trends");
  assert.equal(cx.handles.filter((h) => h.focused).length, 1);
  assert.equal(cx.handles[3].focused, true);
  pick(view, cx, "projects");
  closeAll(view);
  pick(view, cx, "limits");
});

test("with more accounts than focus handles, a checked or closed window asks for no timer, an open one asks once, and then every account has its handle and its place in the Tab order", async () => {
  scanReplies[""] = scanned([1, 2, 3, 4, 5, 6].map((i) => crow({ home: `/Users/m/.claude-p${i}`, input: i * 1e6 })));
  const { block, win } = await projects();
  await deliver(block);
  win.view.render(win.cx);
  assert.equal(groupsOf(win.view).length, 6);
  assert.equal(win.cx.later.length, 1);
  isChecking = true;
  const checked = openWin("overlay-5");
  pick(checked.view, checked.cx, "projects");
  checked.view.render(checked.cx);
  assert.equal(groupsOf(checked.view).length, 6);
  assert.equal(checked.cx.later.length, 0);
  isChecking = false;
  const closed = openWin("overlay-6");
  call(byId(closed.view, "usage-window-close"), "on_click")[1]({}, closed.cx);
  closed.view.render(closed.cx);
  assert.equal(closed.cx.later.length, 0);
  later(win.cx);
  const sums = groupsOf(win.view).map((g) => byId(win.view, `${g.id}-sum`));
  assert.equal(new Set(sums.map((s) => call(s, "track_focus")?.[1])).size, 6);
  assert.ok(sums.every((s) => call(s, "track_focus")));
  assert.deepEqual(sums.map((s) => call(s, "tab_index")[1]), [0, 1, 2, 3, 4, 5].map((k) => HANDLE.charts + k));
  pick(win.view, win.cx, "limits");
});
