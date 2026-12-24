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

const SESSION = "11111111-2222-4333-8444-555555555555";
const NOTIFIER = "/home/mods/agent-alerts/HerdrNotifierDark.app/Contents/MacOS/terminal-notifier";
const chatPane = (pane, tab) => ({ pane, mod: "agent-chat", terminal: null, tab, title: "agent-chat", name: null });
const chatHost = (status, more = {}) => ({ address: "t9", state: "live", status, labels: { "agent-chat.session": SESSION }, report: { title: "Fix the login" }, ...more });
const terminalAgent = (status) => ({ address: "t1", pane: "q1", tab: "tab-b", space_name: "web", tab_name: "B", status, title: "Rename the job", program: { name: "Claude Code" } });

let world, badges, execs, runs, tick, spawned;

beforeEach(() => {
  world = {
    agents: [],
    terminals: [chatHost("working")],
    panes: [chatPane("p1", "tab-a"), { pane: "q1", terminal: "t1", tab: "tab-b" }],
    spaces: [{ id: "s1", name: "web", tabs: [{ id: "tab-a", name: "A" }, { id: "tab-b", name: "B" }, { id: "tab-x", name: "X" }] }],
    hosted: { p1: { session: SESSION, machine: null } },
    focus: { space: "s1", tab: "tab-x", pane: null, terminal: null },
    active: false,
  };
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
    focused: () => world.focus,
    window: () => ({ platform: "macos", active: world.active }),
    appHome: () => "/home",
    checking: () => false,
    setBadge: (text) => badges.push(text),
    run: (command, args) => runs.push([command, args]),
    exec: async (command, args) => {
      execs.push([command, args]);
      if (command === "/usr/bin/which") return { code: 0, stdout: "/bin/herdr-app\n" };
      if (command === NOTIFIER) return { code: 0, stdout: "" };
      return { code: 1, stdout: "" };
    },
  };
  let refresh;
  new AgentAlerts().init({}, { timer: { every: (_ms, callback) => (refresh = callback) } });
  const cx = { spawn: (job) => spawned.push(job()) };
  tick = async () => {
    refresh(cx);
    while (spawned.length) await spawned.shift();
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

test("Herdr turning active while a chat and a terminal agent wait runs no Herdr command and reads no focus", async () => {
  let focusReads = 0;
  globalThis.host.focused = () => (focusReads++, world.focus);
  world.agents = [terminalAgent("working")];
  await tick();
  world.terminals = [chatHost("blocked")];
  world.agents = [terminalAgent("blocked")];
  await tick();
  assert.equal(posts().length, 2);
  for (const active of [true, false, true, true, false, true]) {
    world.active = active;
    await tick();
  }
  assert.deepEqual(badges, [null, "2"]);
  assert.deepEqual(runs, []);
  assert.equal(focusReads, 0);
});
