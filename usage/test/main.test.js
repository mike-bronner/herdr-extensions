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
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { const el = make(); el.icon(path); return el; };`,
  "gpui-base": `${element} export const v_flex = () => make(); export const h_flex = () => make();`,
  herdr: ["exec", "readTextFile", "appHome", "machines", "checking", "settings", "theme", "window", "run", "layout"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: Usage } = await import("../mods/usage/main.js");
const { REFRESH_MS, TICK_MS, PROBE_TIMEOUT_MS, clock, heat } = await import("../mods/usage/usage.js");
const { sprite } = await import("../mods/usage/mascot.js");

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

const answer = (accounts) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 1, machine: { host: "box", os: "Darwin" }, generatedAt: "x", accounts }) });

let now, listed, calls, replies, store, isChecking, visible, realNow, look, colors, tree, resized;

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
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.host = {
    exec: (command, args, options) => {
      calls.push({ command, args, options });
      const reply = replies[options?.on ?? ""] ?? answer([claude()]);
      return typeof reply === "function" ? reply() : Promise.resolve(reply);
    },
    readTextFile: async (path) => (path === "/home/m/.config/herdr-app/mods/usage/probe.sh" ? SCRIPT : null),
    appHome: () => "/home/m/.config/herdr-app",
    machines: () => listed,
    checking: () => isChecking,
    settings: () => look,
    theme: () => colors,
    window: () => ({ visible }),
    run: (name, args) => { resized.push({ name, args }); return null; },
    layout: () => tree,
  };
});

afterEach(() => {
  Date.now = realNow;
});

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
    tasks: [],
    notified: 0,
    notify() { cx.notified++; },
    spawn(body) { cx.tasks.push(body(cx)); },
    timer: { every: (ms, handler) => { cx.timers.push({ ms, handler }); } },
    stop_propagation() {},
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
  assert.match(text, /Acme Inc\nMax \(20x\)\nThis computer\n5-hour/);
});

test("a machine with no sign-ins says so", async () => {
  replies[""] = answer([]);
  const { view } = await start();
  assert.match(shown(view), /No Claude Code or Codex sign-ins found/);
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

test("a restart shows the saved figures and waits out the 15 minutes before asking again", async () => {
  await start();
  const saved = JSON.parse(store.get("machines"));
  assert.equal(saved[""].busy, undefined);
  now += 60_000;
  calls = [];
  const { view } = await start();
  assert.equal(calls.length, 0);
  assert.match(shown(view), /Acme Inc[\s\S]*43%/);
});

test("saved state that is not readable is dropped, and the mod asks again", async () => {
  store.set("machines", "{not json");
  await start();
  assert.equal(calls.length, 1);
});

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
  assert.match(call(byId(view, "usage-local:a0"), "tooltip")[1], /^Acme Inc · Max \(20x\) · This computer\n5-hour 43%/);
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

const fills = (node) => node.kids.map((k) => call(k, "bg")[1]);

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
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["coder", "Pro"]);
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
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["coder", "Go"]);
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
  assert.deepEqual(flat(byId(view, "usage-local:a2-head")), ["Empty", "Free"]);
  for (const i of [0, 1, 2]) assert.equal(byId(view, `usage-local:a${i}-figures`), null);
  assert.ok(byId(view, "usage-local:a3-figures"));
  assert.match(shown(view), /Acme Inc[\s\S]*43%/);
});

test("a rate-limited Codex account keeps its figures dimmed and names OpenAI", async () => {
  replies[""] = answer([codex()]);
  const { view, cx } = await start();
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 1]);
  replies[""] = answer([codex({ plan: null, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
  assert.equal(byId(view, "usage-local:a0-notice").kids[0], `Rate limited by OpenAI · retrying ${clock(now + 1800_000)}`);
  assert.deepEqual(flat(byId(view, "usage-local:a0-head")), ["coder", "Pro"]);
  assert.deepEqual(flat(byId(view, "usage-local:a0-l1")), ["Weekly", "91%", "Wed 9am"]);
  assert.deepEqual(call(byId(view, "usage-local:a0-figures"), "opacity"), ["opacity", 0.5]);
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
  assert.match(call(byId(view, "usage-local:a0"), "tooltip")[1], /^coder · Pro · This computer\n5-hour 13%/);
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
  assert.match(shown(view), /remote-coder\nPro\nworkshop\n5-hour/);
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

test("unfolded, each account is one card: its mascot, name and plan, its machines, then one row per limit with a short bar", async () => {
  replies[""] = answer([claude(), codex()]);
  const { view } = await start();
  for (const [i, rows] of [[0, ["l0", "l1", "l2", "credits", "credits-detail"]], [1, ["l0", "l1", "g2", "l2", "g3", "l3", "credits"]]]) {
    const card = byId(view, `usage-local:a${i}`);
    assert.deepEqual(card.kids.map((k) => k.id), [`usage-local:a${i}-head`, `usage-local:a${i}-machines`, `usage-local:a${i}-figures`]);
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

test("the block starts folded: one mascot per account in one row, Claude first, and no figures as text", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  replies[""] = answer([codex(), claude()]);
  replies.studio = answer([claude({ label: "Remote Org" })]);
  const { view } = await start({ expanded: false });
  assert.equal(byId(view, "usage-local:a0"), null);
  assert.deepEqual(cells(view).map((c) => c.id), ["usage-local:a1-cell", "usage-m:studio:a0-cell", "usage-local:a0-cell"]);
  assert.deepEqual(byId(view, "usage-row").kids.map((k) => k.id), ["usage-local:a1-cell", "usage-m:studio:a0-cell", "usage-local:a0-cell"]);
  assert.deepEqual(call(byId(view, "usage-local:a1-cell-face"), "w"), ["w", 32]);
  assert.deepEqual(call(byId(view, "usage-local:a1-cell-face"), "h"), ["h", 20]);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face").size, 20);
  assert.deepEqual(mark(view, "usage-local:a0-cell-face").icon, "mods/usage/codex.svg");
  assert.doesNotMatch(shown(view), /%|This computer|studio/);
  assert.deepEqual(flat(byId(view, "usage-toggle")), ["Usage", "▸"]);
});

test("hovering a folded mascot gives the account, plan, machine, every limit with its reset, and credits", async () => {
  listed = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
  const credits = { ...claude().usage.credits, resetsAt: new Date(2026, 11, 1).toISOString() };
  replies[""] = answer([codex()]);
  replies.studio = answer([claude({ usage: { ...claude().usage, credits } })]);
  const { view } = await start({ expanded: false });
  assert.equal(tip(byId(view, "usage-m:studio:a0-cell")), [
    "Acme Inc · Max (20x) · studio",
    "5-hour 43% · in 3h 0m",
    "Weekly 86% · Wed 9am",
    "Sonnet 3% · not started",
    "Credits 4% · $12.50 of $300.00 · Resets Dec 1",
  ].join("\n"));
  assert.equal(tip(byId(view, "usage-local:a0-cell")), [
    "coder · Pro · This computer",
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
  assert.equal(tip(byId(view, "usage-local:a2-cell")), "Locked · This computer\nThe keychain is locked.");
});

const MOOD_TABLE = [[0, "normal", "calm"], [49, "normal", "calm"], [50, "normal", "squint"], [74, "normal", "squint"], [75, "normal", "sweat"], [89, "normal", "sweat"], [90, "normal", "panic"], [100, "normal", "panic"], [30, "warning", "sweat"]].map(([p, s, m]) => [p, s, m, heat(p, s)]);
const oneLimit = (usedPercent, severity, kind = "session") => ({ ok: true, limits: [{ kind, model: null, usedPercent, resetsAt: new Date(START + 3600_000).toISOString(), severity, active: true }], credits: null });
const mark = (view, id) => {
  const box = byId(view, id);
  const logo = box.kids[0];
  return { size: call(box, "size")[1], icon: call(logo, "icon")?.[1], logoSize: call(logo, "size")?.[1], color: call(logo, "text_color")?.[1], parts: box.kids.length, inner: logo.kids.length, plain: !box.calls.some(([k]) => ["bg", "rounded", "border", "overflow_hidden"].includes(k)) };
};
const boxes = (node) => node.kids.map((k) => [call(k, "left")[1], call(k, "top")[1], call(k, "w")[1], call(k, "h")[1], call(k, "bg")[1]]);

for (const [pct, severity, mood, color] of MOOD_TABLE) {
  test(`a Claude account at ${pct}% (${severity}) folds to the ${mood} mascot, its whole body in the blend for that percent`, async () => {
    colors = { ansi1: "#crit", ansi2: "#low", ansi3: "#mid", blocked: "#high", ansi4: "#drop", muted: "#muted" };
    replies[""] = answer([claude({ usage: oneLimit(pct, severity) })]);
    const { view } = await start({ expanded: false });
    const want = sprite(mood).rects.map((p) => [p.c * 2, p.r * 2, p.w * 2, p.h * 2, p.ch === "#" ? color : p.ch === "w" ? "#drop" : "#muted"]);
    assert.deepEqual(boxes(byId(view, "usage-local:a0-cell-face")), want);
  });

  if (severity === "normal") test(`a Codex account at ${pct}% is the bare logo, as tall as the mascots, in the blend for that percent`, async () => {
    colors = { chrome: "#16181d", dim: "#dim", blocked: "#alert" };
    replies[""] = answer([codex({ usage: { ...oneLimit(pct, severity, "primary"), limits: [{ kind: "primary", name: null, usedPercent: pct, windowSeconds: 18000, resetsAt: new Date(START + 3600_000).toISOString() }] } })]);
    const { view } = await start({ expanded: false });
    assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/codex.svg", logoSize: 20, color, parts: 1, inner: 0, plain: true });
  });
}

test("on a light theme, the marks and bars take the light blend", async () => {
  colors = { chrome: "#f2f1ec" };
  replies[""] = answer([claude({ usage: oneLimit(100, "normal") }), codex()]);
  const { view } = await start({ expanded: false });
  assert.equal(heat(100, "normal", true), "#9f1239");
  assert.ok(fills(byId(view, "usage-local:a0-cell-face")).includes("#9f1239"));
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

test("unfolded, the block grows to 360 px, and folding returns it to the folded height", async () => {
  const { view, cx } = await start();
  layoutSize(view, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 360]]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.equal(resized.length, 1);
  rowSize(view, 30);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 65]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 360]);
  call(byId(view, "usage-toggle"), "on_click")[1]({}, cx);
  assert.deepEqual(asked(), [["layout.resize", "usage", 360], ["layout.resize", "usage", 65], ["layout.resize", "usage", 360], ["layout.resize", "usage", 65]]);
});

test("unfolded, the cards scroll inside the block", async () => {
  const { view } = await start();
  const list = byId(view, "usage-list");
  assert.ok(call(list, "overflow_y_scrollbar"));
  assert.ok(call(list, "flex_1"));
  assert.deepEqual(call(list, "min_h"), ["min_h", 0]);
  assert.ok(find(list, "usage-local:a0"));
});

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
  assert.deepEqual(asked().at(-1), ["layout.resize", "usage", 360]);
});

test("folded, an error shows the knocked-out mascot, an idle account sleeps, and kept figures are dimmed", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    claude({ folder: "/a", label: "Locked", usage: { ok: false, error: "keychain-locked", message: "m" } }),
    claude({ folder: "/b", label: "Sleeper", usage: { ok: false, error: "idle", message: "m", expiredAt: null } }),
    claude({ folder: "/c" }),
  ]);
  const { view } = await start({ expanded: false });
  const colorsOf = (i) => [...new Set(fills(byId(view, `usage-local:a${i}-cell-face`)))];
  assert.deepEqual(colorsOf(0), ["#alert"]);
  assert.ok(colorsOf(1).includes("#dim"));
  assert.ok(!colorsOf(1).includes("#alert"));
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

test("folded, a rate-limited account keeps its mascot from the last figures, dimmed", async () => {
  const { view, cx } = await start({ expanded: false });
  replies[""] = answer([claude({ usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 1800 } })]);
  now += REFRESH_MS;
  cx.timers[0].handler(cx);
  await cx.settle();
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

test("clicking the header or a mascot unfolds the block, and the choice is kept across restarts", async () => {
  const { view, cx } = await start({ expanded: false });
  call(byId(view, "usage-local:a0-cell"), "on_click")[1]({}, cx);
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

test("the card's own mascot wears its tightest limit's mood, at one pixel a cell", async () => {
  colors = { blocked: "#high", ansi4: "#drop", muted: "#muted" };
  const { view } = await start();
  const want = sprite("sweat").rects.map((p) => [p.c, p.r, p.w, p.h, p.ch === "#" ? heat(86, "warning") : p.ch === "w" ? "#drop" : "#muted"]);
  assert.deepEqual(boxes(byId(view, "usage-local:a0-face")), want);
});

test("a long failure reason stays on one line, with the whole reason on hover", async () => {
  const message = "The login keychain is locked or refused access (security exit 51). Unlock it on this machine.";
  replies[""] = answer([claude({ usage: { ok: false, error: "keychain-locked", message } })]);
  const { view } = await start();
  const line = byId(view, "usage-local:a0-notice");
  assert.ok(call(line, "truncate"));
  assert.deepEqual(call(line, "tooltip"), ["tooltip", message]);
  assert.deepEqual(byId(view, "usage-local:a0").kids.map((k) => k.id), ["usage-local:a0-head", "usage-local:a0-machines", "usage-local:a0-notice"]);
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

test("only an error knocks the mascot out: a rate-limited or quiet account with no figures sleeps", async () => {
  colors = { blocked: "#alert", dim: "#dim" };
  replies[""] = answer([
    claude({ folder: "/a", usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } }),
    codex({ folder: "/b", usage: { ok: false, error: "no-data", message: "Codex reports no plan limits for this account." } }),
  ]);
  const { view } = await start({ expanded: false });
  const used = new Set(fills(byId(view, "usage-local:a0-cell-face")));
  assert.ok(used.has("#dim"));
  assert.ok(!used.has("#alert"));
  assert.equal(mark(view, "usage-local:a1-cell-face").color, "#dim");
});

test("a Codex account in error is the whole logo in the alert color, like the knocked-out mascot, with no badge", async () => {
  colors = { blocked: "#alert" };
  replies[""] = answer([codex({ usage: { ok: false, error: "keyring-store", message: "m" } }), claude({ usage: { ok: false, error: "keychain-locked", message: "m" } })]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(mark(view, "usage-local:a0-cell-face"), { size: 20, icon: "mods/usage/codex.svg", logoSize: 20, color: "#alert", parts: 1, inner: 0, plain: true });
  assert.deepEqual([...new Set(fills(byId(view, "usage-local:a1-cell-face")))], ["#alert"]);
});

test("a Claude account with figures but no open limit is the calm mascot, whole, at the 0% color", async () => {
  colors = { ansi4: "#drop", muted: "#muted" };
  replies[""] = answer([claude({ usage: { ...claude().usage, limits: [{ kind: "session", model: null, usedPercent: 40, resetsAt: new Date(START - 60_000).toISOString(), severity: "normal", active: true }] } })]);
  const { view } = await start({ expanded: false });
  assert.deepEqual(boxes(byId(view, "usage-local:a0-cell-face")), sprite("calm").rects.map((p) => [p.c * 2, p.r * 2, p.w * 2, p.h * 2, p.ch === "#" ? heat(0, null) : "#muted"]));
  assert.ok(!fills(byId(view, "usage-local:a0-cell-face")).some((c) => /d97757/i.test(c)));
});

test("a Codex account with figures but no open limit is the logo at the 0% color", async () => {
  replies[""] = answer([codex({ usage: { ...codex().usage, limits: [{ kind: "primary", name: null, usedPercent: 40, windowSeconds: 18000, resetsAt: new Date(START - 60_000).toISOString() }] } })]);
  const { view } = await start({ expanded: false });
  assert.equal(mark(view, "usage-local:a0-cell-face").color, heat(0, null));
});

test("the card head's Codex logo is the bare logo, as tall as the card head's mascot, in its tightest limit's blend", async () => {
  replies[""] = answer([codex(), claude()]);
  const { view } = await start();
  assert.deepEqual(mark(view, "usage-local:a0-face"), { size: 10, icon: "mods/usage/codex.svg", logoSize: 10, color: heat(91, "normal"), parts: 1, inner: 0, plain: true });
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
  assert.match(call(byId(folded.view, "usage-local:a0-cell"), "tooltip")[1], /^Acme Inc · Max \(20x\) · This computer, studio\nstudio: The login keychain is locked\.\n5-hour 43%/);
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
