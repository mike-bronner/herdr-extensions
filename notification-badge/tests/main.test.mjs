import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";

const stubs = {
  "gpui-kit": `const el = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : () => el) }); export class View {} export const div = () => el;`,
  herdr: ["agents", "terminals", "panes", "spaces", "shared", "focused", "window", "exec", "run", "appHome", "setBadge", "checking"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: AgentAlerts } = await import("../mods/agent-alerts/main.js");
const { LATE, WATCH } = await import("../mods/agent-alerts/dock.js");

const SESSION = "11111111-2222-4333-8444-555555555555";
const NOTIFIER = "/home/mods/agent-alerts/HerdrNotifierDark.app/Contents/MacOS/terminal-notifier";
const chatPane = (pane, tab) => ({ pane, mod: "agent-chat", terminal: null, tab, title: "agent-chat", name: null });
const chatHost = (status, more = {}) => ({ address: "t9", state: "live", status, labels: { "agent-chat.session": SESSION }, report: { title: "Fix the login" }, ...more });
const terminalAgent = (status) => ({ address: "t1", pane: "q1", tab: "tab-b", space_name: "web", tab_name: "B", status, title: "Rename the job", program: { name: "Claude Code" } });

let world, badges, execs, runs, tick, watch, spawned, clock, focusReads, view, renderCx;

beforeEach(() => {
  world = {
    agents: [],
    terminals: [chatHost("working")],
    panes: [chatPane("p1", "tab-a"), { pane: "q1", terminal: "t1", tab: "tab-b" }],
    spaces: [{ id: "s1", name: "web", tabs: [{ id: "tab-a", name: "A" }, { id: "tab-b", name: "B" }, { id: "tab-x", name: "X" }] }],
    hosted: { p1: { session: SESSION, machine: null } },
    focus: { space: "s1", tab: "tab-x", pane: null, terminal: null },
    active: false,
    dock: null,
    answer: null,
  };
  clock = 1_000_000;
  Date.now = () => clock;
  focusReads = 0;
  badges = [];
  execs = [];
  runs = [];
  spawned = [];
  globalThis.host = {
    agents: () => world.agents,
    terminals: () => world.terminals,
    panes: () => world.panes,
    spaces: () => world.spaces,
    shared: (key) => (key === "agent-chat.hosted" ? world.hosted : undefined),
    focused: () => (focusReads++, world.focus),
    window: () => ({ platform: "macos", active: world.active }),
    appHome: () => "/home",
    checking: () => false,
    setBadge: (text) => badges.push(text),
    run: (command, args) => runs.push([command, args]),
    exec: async (command, args) => {
      execs.push([command, args]);
      if (command === "/usr/bin/which") return { code: 0, stdout: "/bin/herdr-app\n" };
      if (command === NOTIFIER) return { code: 0, stdout: "" };
      if (command === "/usr/bin/osascript") return world.answer ? world.answer() : world.dock ? { code: 0, stdout: JSON.stringify(world.dock) } : { code: 1, stdout: "" };
      return { code: 1, stdout: "" };
    },
  };
  const timers = new Map();
  view = new AgentAlerts();
  view.init({}, { timer: { every: (ms, callback) => timers.set(ms, callback) } });
  const cx = { spawn: (job) => spawned.push(job()) };
  renderCx = cx;
  const drain = async () => {
    while (spawned.length) await spawned.shift();
  };
  tick = async () => {
    timers.get(2000)(cx);
    await drain();
  };
  watch = async () => {
    timers.get(WATCH)(cx);
    await drain();
  };
});

const posts = () => execs.filter(([command, args]) => command === NOTIFIER && !args.includes("-remove")).map(([, args]) => args);
const removals = () => execs.filter(([command, args]) => command === NOTIFIER && args.includes("-remove")).map(([, args]) => args.at(-1));
const clickOf = (args) => args[args.indexOf("-execute") + 1];

test("a chat that needs Mike sets the badge and posts a banner whose click shows its pane, then clears the badge and removes the banner", async () => {
  await tick();
  assert.deepEqual(badges, [null]);
  assert.deepEqual(posts(), []);

  world.terminals = [chatHost("blocked")];
  await tick();
  assert.deepEqual(badges, [null, "1"]);
  assert.equal(posts().length, 1);
  assert.equal(clickOf(posts()[0]), `'/bin/herdr-app' 'do' 'pane.focus' '{"pane":"p1"}'`);

  world.terminals = [chatHost("working")];
  await tick();
  assert.deepEqual(badges, [null, "1", null]);
  assert.deepEqual(removals(), ["herdr-agent-alerts-t9"]);
});

test("a chat record whose session has no usable toString leaves a blocked terminal agent its badge and banner", async () => {
  world.hosted = { p1: { session: { toString: 1 } } };
  world.terminals = [chatHost("blocked")];
  world.agents = [terminalAgent("working")];
  await tick();
  world.agents = [terminalAgent("blocked")];
  await tick();
  assert.deepEqual(badges, [null, "1"]);
  assert.equal(posts().length, 1);
  assert.equal(clickOf(posts()[0]), `'/bin/herdr-app' 'do' 'agent.focus' '{"terminal":"t1"}'`);
});

test("when a chat moves to another pane while its banner is up, the banner goes and no click leads to the old pane", async () => {
  await tick();
  world.terminals = [chatHost("blocked")];
  await tick();
  assert.equal(clickOf(posts()[0]), `'/bin/herdr-app' 'do' 'pane.focus' '{"pane":"p1"}'`);

  world.panes = [chatPane("p2", "tab-b")];
  world.hosted = { p2: { session: SESSION, machine: null } };
  await tick();
  assert.deepEqual(removals(), ["herdr-agent-alerts-t9"]);
  assert.equal(posts().length, 1);
  assert.deepEqual(badges, [null, "1"]);
});

const HERDR = "dev.herdr.app";
const dockLayout = { me: HERDR, kept: ["com.apple.Safari", "com.apple.mail", "com.apple.Terminal"], recent: [HERDR], others: [null], running: ["com.apple.finder", HERDR], showRecents: null, staticOnly: null };
const pressed = (ago, more = {}) => ({ at: clock, since: ago / 1000, key: 90, flags: 90, x: 1280 + (4.5 - 3.5) * 69, y: 1400, docks: [[0, 0, 2560, 1440]], orientation: null, tile: 69, ...dockLayout, ...more });
const checks = () => execs.filter(([command]) => command === "/usr/bin/osascript").length;

async function bothWaiting() {
  world.agents = [terminalAgent("working")];
  await tick();
  world.terminals = [chatHost("blocked")];
  world.agents = [terminalAgent("blocked")];
  await tick();
  await watch();
}

async function comeForward() {
  world.active = true;
  await watch();
}

test("a Dock click that brings Herdr forward shows the first waiting one in Herdr's space, tab and pane order when the sidebar publishes no order", async () => {
  await bothWaiting();
  world.dock = pressed(120);
  await comeForward();
  assert.deepEqual(runs, [["pane.focus", { pane: "p1" }]]);
});

test("a Dock click shows the first waiting one in the order the sidebar shows them", async () => {
  globalThis.host.shared = (key) => (key === "agent-chat.hosted" ? world.hosted : key === "glass-sidebar.needs-you" ? ["gone", "q1", "p1"] : undefined);
  await bothWaiting();
  world.dock = pressed(120);
  await comeForward();
  assert.deepEqual(runs, [["agent.focus", { terminal: "t1" }]]);
});

test("the jump follows the activation at the next quick check, without waiting for the 2-second check", async () => {
  await bothWaiting();
  world.dock = pressed(120);
  assert.ok(WATCH <= 250);
  await comeForward();
  assert.equal(runs.length, 1);
  assert.equal(execs.filter(([command]) => command === "/usr/bin/osascript").length, 1);
});

test("Cmd-Tab, a click on Herdr's own window, a banner click and another app's popup closing move nothing", async () => {
  await bothWaiting();
  const ways = {
    "Cmd-Tab, no press for minutes": pressed(240000),
    "a click on Herdr's window low on the screen, the Dock hidden": pressed(120, { docks: [] }),
    "a banner click, top right": pressed(120, { x: 2400, y: 40 }),
    "a popup's button in the middle of the screen": pressed(120, { x: 1280, y: 700 }),
  };
  for (const [way, facts] of Object.entries(ways)) {
    world.dock = facts;
    await comeForward();
    world.active = false;
    await watch();
    assert.deepEqual(runs, [], way);
  }
  assert.equal(checks(), 4);
});

test("with the Dock shown and a fresh press, a click above or beside the Dock, on another screen, or a Cmd-Tab after the press moves nothing", async () => {
  await bothWaiting();
  const ways = {
    "Herdr's window above the resting Dock": pressed(120, { y: 1340 }),
    "Herdr's window beside a centered Dock": pressed(120, { x: 200, y: 1430 }),
    "another Dock icon far from Herdr's": pressed(120, { x: 1280 - 3 * 69 }),
    "the bottom of a second screen": pressed(120, { docks: [[0, 0, 2560, 1440]], x: 3000, y: 1430 }),
    "a Dock window on each of two screens": pressed(120, { docks: [[0, 0, 2560, 1440], [2560, 0, 1920, 1080]] }),
    "Cmd-Tab after a Dock press": pressed(400, { key: 0.1, flags: 0.2 }),
    "a modifier change after a Dock press": pressed(400, { flags: 0.2 }),
  };
  for (const [way, facts] of Object.entries(ways)) {
    world.dock = facts;
    await comeForward();
    world.active = false;
    await watch();
    assert.deepEqual(runs, [], way);
  }
  assert.equal(checks(), 7);
});

test("the render that sees Herdr turn active starts the check and the jump, without a timer tick", async () => {
  await bothWaiting();
  world.dock = pressed(120);
  world.active = true;
  view.render(renderCx);
  while (spawned.length) await spawned.shift();
  assert.equal(checks(), 1);
  assert.deepEqual(runs, [["pane.focus", { pane: "p1" }]]);
});

test("a done chat sets the badge, and a Dock click with nothing blocked shows it, past a blocked sub-agent", async () => {
  world.terminals = [chatHost("idle", { turn: 1 }), { address: "t2", parent: "t1", state: "live" }];
  world.agents = [terminalAgent("working"), { ...terminalAgent("blocked"), address: "t2", pane: "q2" }];
  await tick();
  assert.deepEqual(badges, ["1"]);
  await watch();
  world.dock = pressed(120);
  await comeForward();
  assert.deepEqual(runs, [["pane.focus", { pane: "p1" }]]);
});

test("a Dock click shows the one that needs Mike before a done one", async () => {
  world.terminals = [chatHost("idle", { turn: 1 })];
  world.agents = [terminalAgent("blocked")];
  await tick();
  assert.deepEqual(badges, ["2"]);
  await watch();
  world.dock = pressed(120);
  await comeForward();
  assert.deepEqual(runs, [["agent.focus", { terminal: "t1" }]]);
});

const seenChat = () => chatHost("idle", { turn: 1, labels: { "agent-chat.session": SESSION, "herdr.seen": "1" } });

async function lookedAtDuringCheck(focus, look) {
  await tick();
  await watch();
  world.focus = focus;
  world.answer = () => {
    look();
    return { code: 0, stdout: JSON.stringify(pressed(120)) };
  };
  await comeForward();
  assert.equal(checks(), 1);
}

test("a Dock click back to a done chat in focus moves nothing, even when the chat is marked seen while the click check runs", async () => {
  world.terminals = [chatHost("idle", { turn: 1 })];
  world.agents = [terminalAgent("done")];
  await lookedAtDuringCheck({ space: "s1", tab: "tab-a", pane: "p1", terminal: null }, () => (world.terminals = [seenChat()]));
  assert.deepEqual(runs, []);
});

test("a Dock click back to a done agent in focus moves nothing, even when it turns idle while the click check runs", async () => {
  world.terminals = [chatHost("idle", { turn: 1 })];
  world.agents = [terminalAgent("done")];
  await lookedAtDuringCheck({ space: "s1", tab: "tab-b", pane: "q1", terminal: "t1" }, () => (world.agents = [terminalAgent("idle")]));
  assert.deepEqual(runs, []);
});

test("a Dock click back to a done chat in focus still shows a blocked agent elsewhere", async () => {
  world.terminals = [chatHost("idle", { turn: 1 })];
  world.agents = [terminalAgent("blocked")];
  await lookedAtDuringCheck({ space: "s1", tab: "tab-a", pane: "p1", terminal: null }, () => (world.terminals = [seenChat()]));
  assert.deepEqual(runs, [["agent.focus", { terminal: "t1" }]]);
});

test("a done chat and a done agent leave the badge once seen, and a Dock click then moves nothing", async () => {
  world.terminals = [chatHost("idle", { turn: 1 })];
  world.agents = [terminalAgent("done")];
  await tick();
  assert.deepEqual(badges, ["2"]);
  world.terminals = [seenChat()];
  await tick();
  assert.deepEqual(badges, ["2", "1"]);
  world.agents = [terminalAgent("idle")];
  await tick();
  assert.deepEqual(badges, ["2", "1", null]);
  await watch();
  world.dock = pressed(120);
  await comeForward();
  assert.equal(checks(), 1);
  assert.deepEqual(runs, []);
});

test("a Dock click with nothing waiting moves nothing", async () => {
  world.agents = [terminalAgent("working")];
  await tick();
  await watch();
  world.dock = pressed(120);
  await comeForward();
  assert.equal(checks(), 1);
  assert.deepEqual(runs, []);
});

test("no jump when Mike moved to another pane, left Herdr, or the check answered late, failed or gave no answer", async () => {
  await bothWaiting();
  const cases = {
    "moved to another pane": () => {
      world.focus = { ...world.focus, pane: "q1" };
      return { code: 0, stdout: JSON.stringify(pressed(120)) };
    },
    "left Herdr": () => {
      world.active = false;
      return { code: 0, stdout: JSON.stringify(pressed(120)) };
    },
    "answered late": () => {
      const facts = pressed(120);
      clock += LATE + 1;
      return { code: 0, stdout: JSON.stringify(facts) };
    },
    "failed": () => ({ code: 1, stdout: "" }),
    "no answer": () => Promise.reject(new Error("timed out")),
    "an answer that is not JSON": () => ({ code: 0, stdout: "execution error" }),
  };
  const start = world.focus;
  for (const [what, answer] of Object.entries(cases)) {
    world.focus = start;
    world.answer = answer;
    await comeForward();
    world.active = false;
    await watch();
    assert.deepEqual(runs, [], what);
  }
  assert.equal(checks(), Object.keys(cases).length);
});

test("a Dock click while Herdr is already in front, or Herdr already active when the mod starts, runs no check and moves nothing", async () => {
  world.active = true;
  world.dock = pressed(120);
  await bothWaiting();
  await watch();
  assert.equal(execs.filter(([command]) => command === "/usr/bin/osascript").length, 0);
  assert.deepEqual(runs, []);
});

test("coming forward reads the focus only when Herdr turns active, and the badge and banners stay as they were", async () => {
  await bothWaiting();
  assert.equal(focusReads, 0);
  assert.equal(posts().length, 2);
  for (const active of [true, false, true, true, false, true]) {
    world.active = active;
    await watch();
    await tick();
  }
  assert.deepEqual(badges, [null, "2"]);
  assert.deepEqual(runs, []);
  assert.equal(posts().length, 2);
  assert.equal(focusReads, 3);
});
