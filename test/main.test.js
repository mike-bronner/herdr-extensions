import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIN, AGENTS, jsonl, user, assistant } from "./fixtures/session.js";

const element = `
const make = () => {
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push(String(args[0]));
        if (k === "on_click" || k === "on_key_down" || k === "on_mouse_down") globalThis.handlers.push([k, args[args.length - 1]]);
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make();`,
  "gpui-base": `${element} export const v_flex = () => make(); export const h_flex = () => make();
    export const ScrollHandle = { new: () => globalThis.scroll };
    export const TextView = { markdown: (id, text) => { globalThis.markdown.push([id, text]); return make(); } };`,
  herdr: ["appHome", "checking", "closeOverlay", "exec", "focused", "home", "nextCommand", "notify", "props", "run", "terminals", "theme", "watchFolder", "window"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: AgentChat } = await import("../mods/agent-chat/main.js");

let h, commands, notes, closed, live, watches, focusedNow, scrolled;

const project = () => join(h, ".claude", "projects", "-work-demo");
const transcript = (name = "sess-1") => join(project(), `${name}.jsonl`);
const bridge = () => join(h, ".config", "herdr-app", "agent-chat");

function record(dir, terminal, name, at) {
  mkdirSync(join(bridge(), dir), { recursive: true });
  writeFileSync(join(bridge(), dir, `${terminal}.json`), JSON.stringify({ protocol: 1, terminal, session_id: name, transcript_path: transcript(name), at }));
}

beforeEach((t) => {
  h = mkdtempSync(join(tmpdir(), "agent-chat-main-"));
  t.after(() => rmSync(h, { recursive: true, force: true }));
  mkdirSync(project(), { recursive: true });
  commands = [];
  notes = [];
  closed = [];
  watches = [];
  scrolled = [];
  live = [{ address: "t1", state: "live", agent: "claude-code" }];
  focusedNow = { pane: "p1", terminal: "t1" };
  globalThis.drawn = [];
  globalThis.handlers = [];
  globalThis.markdown = [];
  globalThis.scroll = { at: { y: 0, view: 0, content: 0 }, offset() { return { x: 0, y: this.at.y }; }, viewport_size() { return { width: 0, height: this.at.view }; }, content_size() { return { width: 0, height: this.at.content }; }, scroll_to_item: (i) => scrolled.push(i) };
  globalThis.host = {
    appHome: () => join(h, ".config", "herdr-app"),
    home: () => h,
    checking: () => false,
    closeOverlay: (id) => closed.push(id),
    exec: async (command, args) => {
      assert.equal(command, "tail");
      const bytes = Number(args[1].slice(1)) - 1;
      return { code: 0, stdout: readFileSync(args[2]).subarray(bytes).toString("utf8"), stderr: "" };
    },
    focused: () => focusedNow,
    nextCommand: () => new Promise(() => {}),
    notify: (n) => notes.push(n),
    props: () => globalThis.shownProps,
    run: (name, args) => commands.push([name, args]),
    terminals: () => live,
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    watchFolder: (dir) => {
      let resolve;
      const p = new Promise((r) => { resolve = r; });
      const entry = { dir, fire: resolve, p, cancelled: false };
      p.cancel = () => { entry.cancelled = true; resolve([]); };
      watches.push(entry);
      return p;
    },
    window: () => ({ visible: true }),
  };
});

function context() {
  const cx = { tasks: [], notified: 0, stopped: 0, notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, focus_handle: () => ({ focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } }), sleep: async () => {}, timer: { every: (ms, fn) => { cx.tick = fn; } }, spawn(body) { const p = Promise.resolve().then(() => body(cx)); cx.tasks.push(p); return p; } };
  return cx;
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 10)); };

async function open(props = { terminal: "t1" }) {
  globalThis.shownProps = props;
  const view = new AgentChat();
  const cx = context();
  view.init(props, cx);
  await settle();
  return { view, cx };
}

function draw(view) {
  globalThis.drawn = [];
  globalThis.handlers = [];
  globalThis.markdown = [];
  view.render(context());
  return globalThis.drawn.join("\n");
}

const prompt = (uuid, text) => user(uuid, text, { origin: { kind: "human" } });
const reply = (uuid, text) => assistant(uuid, [{ type: "text", text }]);

test("the palette launcher splits a chat pane beside the focused terminal, tied to that terminal", async () => {
  const { view } = await open({ overlay: "ov-1" });
  assert.deepEqual(closed, ["ov-1"]);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { terminal: "t1" } }]]);
  assert.deepEqual(notes, []);
  draw(view);
});

test("the launcher splits nothing when no terminal on this computer has focus", async () => {
  for (const target of [{ pane: "p-mod", terminal: null }, { pane: "p2", terminal: "box/t6" }, null]) {
    focusedNow = target;
    commands = [];
    notes = [];
    await open({ overlay: "ov" });
    assert.deepEqual(commands, [], JSON.stringify(target));
    assert.equal(notes.length, 1);
  }
});

test("a pane opened without a terminal shows how to open it and reads nothing", async () => {
  const { view } = await open({});
  assert.match(draw(view), /command palette/);
  assert.deepEqual(watches, []);
});

test("a terminal that runs no Claude Code shows a calm empty state, even with an old session on record", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Old prompt")]));
  live = [{ address: "t1", state: "live", agent: "zsh" }];
  const { view } = await open();
  const text = draw(view);
  assert.match(text, /No Claude Code session in this terminal/);
  assert.deepEqual(globalThis.markdown, []);
});

test("a Claude terminal with no session on record yet waits calmly", async () => {
  const { view } = await open();
  assert.match(draw(view), /Waiting for this terminal's Claude Code session/);
});

test("a session whose transcript is not written yet waits for its first message", async () => {
  record("sessions", "t1", "sess-1", 10);
  const { view } = await open();
  assert.match(draw(view), /Waiting for the session's first message/);
});

test("the panel shows its own terminal's session, never another terminal's", async () => {
  record("sessions", "t1", "sess-1", 10);
  record("sessions", "t2", "sess-2", 99);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "Mine"), reply("a1", "Reply to **mine**")]));
  writeFileSync(transcript("sess-2"), jsonl([prompt("u9", "Not mine")]));
  const { view } = await open();
  draw(view);
  assert.deepEqual(globalThis.markdown, [["md-u1:0", "Mine"], ["md-a1:0", "Reply to **mine**"]]);
});

test("prompts and replies render as Markdown with images made inert, and folded kinds as one-line rows", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(MAIN));
  const { view } = await open();
  const text = draw(view);
  assert.ok(globalThis.markdown.some(([id, md]) => id === "md-u1:0" && md === "Plan the release notes."));
  assert.ok(globalThis.markdown.some(([, md]) => md === "Here are the release notes.\n\n- Fixes\n- Features"));
  assert.match(text, /Thinking: Check the changelog first\./);
  assert.match(text, /Bash: Read the changelog/);
  assert.match(text, /Agent \(writer\): Draft the notes/);
  assert.ok(!text.includes("hook ok"));
});

test("a reply image never reaches the Markdown view as an image", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Show it"), reply("a1", "Here ![x](https://tracker.test/p.png)")]));
  const { view } = await open();
  draw(view);
  assert.deepEqual(globalThis.markdown[1], ["md-a1:0", "Here !\\[x](https://tracker.test/p.png)"]);
});

test("a session record replaced by a newer one switches the panel to the new transcript", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "First session")]));
  writeFileSync(transcript("sess-2"), jsonl([prompt("u2", "After clear")]));
  const { view, cx } = await open();
  record("sessions", "t1", "sess-2", 20);
  watches.find((w) => w.dir === bridge()).fire([join(bridge(), "sessions", "t1.json")]);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["After clear"]);
  assert.ok(cx.notified > 0);
});

test("new transcript lines appear when the project folder reports them, and the view follows the end", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const { view } = await open();
  draw(view);
  appendFileSync(transcript(), jsonl([reply("a1", "Working on it.")]));
  scrolled = [];
  watches.find((w) => w.dir === project()).fire([transcript()]);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Start", "Working on it."]);
  assert.deepEqual(scrolled, [2]);
  assert.equal(view.state.selected, "a1:0");
});

test("new lines do not pull the view down while it is scrolled up", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "One")]));
  const { view, cx } = await open();
  draw(view);
  view.key({ key: "up", modifiers: {} }, cx);
  draw(view);
  globalThis.scroll.at = { y: 0, view: 100, content: 500 };
  scrolled = [];
  appendFileSync(transcript(), jsonl([reply("a2", "Two")]));
  watches.find((w) => w.dir === project()).fire([transcript()]);
  await settle();
  draw(view);
  assert.deepEqual(scrolled, []);
  assert.equal(view.state.selected, "u1:0");
});

test("a sub-agent's file appearing nests its transcript under the agent row once opened", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(MAIN));
  const { view, cx } = await open();
  const [id, entries] = Object.entries(AGENTS)[0];
  const sub = join(project(), "sess-1", "subagents");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, `agent-${id}.jsonl`), jsonl(entries));
  watches.find((w) => w.dir === project()).fire([join(sub, `agent-${id}.jsonl`)]);
  await settle();
  const agent = view.list.find((row) => row.item.agentId === id);
  view.click(agent.key, cx);
  assert.ok(view.list.some((row) => row.key.startsWith(`${agent.key}/`) && row.depth === 1));
});

test("keys move, open, close, jump to the latest row and leave for the terminal", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "thinking", thinking: "Hmm.", signature: "s" }]), reply("a2", "Done.")]));
  const { view, cx } = await open();
  const press = (key, modifiers = {}) => view.key({ key, modifiers }, cx);
  press("up");
  assert.equal(view.state.selected, "a1:0");
  press("enter");
  assert.equal(view.state.open.get("a1:0"), "open");
  assert.match(draw(view), /Hmm\./);
  press("h");
  assert.equal(view.state.open.has("a1:0"), false);
  press("home");
  assert.equal(view.state.selected, "u1:0");
  scrolled = [];
  press("end");
  draw(view);
  assert.deepEqual([view.state.selected, scrolled], ["a2:0", [3]]);
  press("escape");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
  assert.equal(cx.stopped, 6);
  press("x");
  press("c", { control: true });
  assert.equal(cx.stopped, 6);
});

test("the mouse does the same: a row click toggles it, and the header buttons jump and leave", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "thinking", thinking: "Hmm.", signature: "s" }]), reply("a2", "Done.")]));
  const { view, cx } = await open();
  view.click("a1:0", cx);
  assert.deepEqual([view.state.selected, view.state.open.get("a1:0")], ["a1:0", "open"]);
  view.click("a1:0", cx);
  assert.equal(view.state.open.has("a1:0"), false);
  draw(view);
  const clicks = globalThis.handlers.filter(([kind]) => kind === "on_click").map(([, fn]) => fn);
  const header = clicks.slice(0, 2);
  view.state = { ...view.state, selected: "u1:0", follow: false };
  header[0]({}, cx);
  assert.deepEqual([view.state.selected, view.state.follow], ["a2:0", true]);
  header[1]({}, cx);
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
});

test("a long session shows its last rows first and an earlier button that grows the window", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(Array.from({ length: 200 }, (_, i) => prompt(`u${i}`, `Prompt ${i}`))));
  const { view, cx } = await open();
  const text = draw(view);
  assert.equal(globalThis.markdown.length, 150);
  assert.equal(globalThis.markdown[0][1], "Prompt 50");
  assert.match(text, /Show 50 earlier/);
  const earlier = globalThis.handlers.filter(([kind]) => kind === "on_click")[2][1];
  earlier({}, cx);
  draw(view);
  assert.equal(globalThis.markdown.length, 200);
});

test("closing the pane cancels its folder watches", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  const { view } = await open();
  assert.ok(watches.length >= 2);
  await view.close();
  const results = await Promise.all(watches.map((w) => w.p));
  assert.ok(results.every((r) => Array.isArray(r) && r.length === 0));
});

test("during a check the panel reads nothing and starts no watch", async () => {
  globalThis.host.checking = () => true;
  record("sessions", "t1", "sess-1", 10);
  const { view } = await open();
  assert.deepEqual(watches, []);
  assert.match(draw(view), /Chat · t1/);
});

test("when the project folder cannot be watched, the slow timer catches up and tries the watch again", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const watch = globalThis.host.watchFolder;
  let refuse = true;
  globalThis.host.watchFolder = (dir) => {
    if (refuse && dir === project()) {
      const p = Promise.reject(new Error("no folder"));
      p.cancel = () => {};
      return p;
    }
    return watch(dir);
  };
  const { view, cx } = await open();
  assert.equal(watches.some((w) => w.dir === project()), false);
  appendFileSync(transcript(), jsonl([reply("a1", "Caught up.")]));
  refuse = false;
  cx.tick(cx);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Start", "Caught up."]);
  assert.equal(watches.filter((w) => w.dir === project()).length, 1);
});

test("while the watches are alive the slow timer tails only the main transcript and adds no watch", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const sub = join(project(), "sess-1", "subagents");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "agent-a1.jsonl"), jsonl(AGENTS[Object.keys(AGENTS)[0]]));
  const { cx } = await open();
  const tails = [];
  globalThis.host.exec = async (_command, args) => { tails.push(args[2]); return { code: 0, stdout: "", stderr: "" }; };
  const before = watches.length;
  cx.tick(cx);
  await settle();
  assert.deepEqual(tails, [transcript()]);
  assert.equal(watches.length, before);
});

test("a bridge watch that ends is started again by the slow timer", async () => {
  record("sessions", "t1", "sess-1", 10);
  const { cx } = await open();
  const first = watches.find((w) => w.dir === bridge());
  first.fire([]);
  await settle();
  cx.tick(cx);
  await settle();
  assert.equal(watches.filter((w) => w.dir === bridge()).length, 2);
});

function dispatch(handlers, cx) {
  for (const handler of handlers) {
    const stopped = cx.stopped;
    handler({}, cx);
    if (cx.stopped > stopped) return;
  }
}

test("clicking Show all stops the click there, so the row stays open and shows all of its detail", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "tool_use", id: "t-big", name: "Bash", input: { command: "x" } }]), user("r1", [{ type: "tool_result", tool_use_id: "t-big", content: "y".repeat(30000) }])]));
  const { view, cx } = await open();
  view.click("t-big", cx);
  assert.equal(view.state.open.get("t-big"), "open");
  draw(view);
  const clicks = globalThis.handlers.filter(([kind]) => kind === "on_click").map(([, fn]) => fn);
  const more = clicks.at(-1);
  const row = clicks.at(-2);
  dispatch([more, row], cx);
  assert.equal(view.state.open.get("t-big"), "all");
  assert.match(draw(view), /y{30000}/);
});

test("a write made while a sync runs shows by the next timer tick, with no further watch event", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const { view, cx } = await open();
  const exec = globalThis.host.exec;
  let late = true;
  globalThis.host.exec = async (command, args) => {
    const result = await exec(command, args);
    if (late) {
      late = false;
      appendFileSync(transcript(), jsonl([reply("a2", "Last reply of the turn.")]));
    }
    return result;
  };
  appendFileSync(transcript(), jsonl([reply("a1", "Working.")]));
  watches.find((w) => w.dir === project()).fire([transcript()]);
  await settle();
  assert.equal(watches.filter((w) => w.dir === project()).length, 2);
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Start", "Working."]);
  cx.tick(cx);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Start", "Working.", "Last reply of the turn."]);
});

test("the Stop hook's message file arriving with the same transcript reads the transcript", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const { view } = await open();
  appendFileSync(transcript(), jsonl([reply("a1", "Final words.")]));
  record("messages", "t1", "sess-1", 20);
  watches.find((w) => w.dir === bridge()).fire([join(bridge(), "messages", "t1.json")]);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Start", "Final words."]);
});

test("switching to a new session cancels the old session's pending folder watch", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "First")]));
  const { view } = await open();
  const old = watches.find((w) => w.dir === project());
  assert.equal(old.cancelled, false);
  record("sessions", "t1", "sess-2", 20);
  writeFileSync(transcript("sess-2"), jsonl([prompt("u2", "Second")]));
  watches.find((w) => w.dir === bridge()).fire([join(bridge(), "sessions", "t1.json")]);
  await settle();
  assert.equal(old.cancelled, true);
  assert.equal(watches.filter((w) => w.dir === project() && !w.cancelled).length >= 1, true);
  assert.equal(view.watches.has(old.p), false);
});
