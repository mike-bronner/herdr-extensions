import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIN, AGENTS, jsonl, user, assistant } from "./fixtures/session.js";

const element = `
const make = () => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push(String(args[0]));
        if (k === "on_click" || k === "on_key_down" || k === "on_mouse_down") globalThis.handlers.push([k, args[args.length - 1], id]);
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
    export const Input = { new: (state) => { globalThis.inputs.push(state); return make(); } };
    export const InputState = { new: (options) => globalThis.host.input(options) };
    export const ScrollHandle = { new: () => globalThis.scroll };
    export const TextView = { markdown: (id, text) => { globalThis.markdown.push([id, text]); return make(); } };`,
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "focused", "home", "nextCommand", "notify", "panes", "playSound", "props", "readTextFile", "run", "spaces", "terminals", "theme", "watchFolder", "window", "writeTextFile"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
  "fs/promises": `export * from "node:fs/promises"; import { access } from "node:fs/promises";
    export const exists = (path) => access(path).then(() => true, () => false);`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: AgentChat } = await import("../mods/agent-chat/main.js");

let h, commands, notes, closed, live, watches, focusedNow, scrolled, livePanes, liveSpaces, shownWindow, writes, sounds, liveAgents;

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
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }];
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }] }];
  shownWindow = { visible: true };
  writes = [];
  sounds = [];
  liveAgents = [];
  globalThis.inputs = [];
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
    window: () => shownWindow,
    agents: () => liveAgents,
    playSound: (sound) => { sounds.push(sound); return null; },
    panes: () => livePanes,
    spaces: () => liveSpaces,
    readTextFile: async (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    writeTextFile: async (path, text, expected) => {
      writes.push(path);
      const current = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (current !== expected) throw new Error("stale snapshot");
      writeFileSync(`${path}.tmp`, text);
      renameSync(`${path}.tmp`, path);
      return null;
    },
    input: (options) => {
      const state = { options, text: "", focused: 0, blurred: 0, handlers: {}, released: false,
        on(event, fn) { this.handlers[event] = fn; return true; },
        value() { return this.text; },
        set_value(text) { this.text = text; },
        focus() { this.focused += 1; },
        blur() { this.blurred += 1; },
        release() { this.released = true; return true; } };
      globalThis.input = state;
      return state;
    },
  };
});

function context() {
  const cx = { tasks: [], timers: {}, notified: 0, stopped: 0, notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, focus_handle: () => ({ focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } }), sleep: async () => {}, timer: { every: (ms, fn) => { cx.timers[ms] = fn; cx.tick = fn; } }, spawn(body) { const p = Promise.resolve().then(() => body(cx)); cx.tasks.push(p); return p; } };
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

test("folded thinking, sub-agent and tool rows carry their icon, and other folded rows only the arrow", async () => {
  record("sessions", "t1", "sess-1", 10);
  const call = (uuid, id, name, input) => assistant(uuid, [{ type: "tool_use", id, name, input }]);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Go"),
    assistant("a1", [{ type: "thinking", thinking: "", signature: "s" }]),
    assistant("a2", [{ type: "thinking", thinking: "Weigh the options.", signature: "s" }]),
    reply("a3", "I will look."),
    call("a4", "t1", "Bash", { command: "ls", description: "List files" }),
    call("a5", "t2", "mcp__memory__search", { query: "notes" }),
    call("a6", "t3", "Skill", { skill: "develop" }),
    call("a7", "t4", "SlashCommand", { command: "/review 42" }),
    call("a8", "t5", "Agent", { subagent_type: "writer", description: "Draft" }),
    call("a9", "t6", "SendMessage", { to: "lead", message: "Hi" }),
    { type: "attachment", uuid: "h1", attachment: { type: "hook_success", hookName: "Stop", hookEvent: "Stop", toolUseID: "none", content: "", stdout: "ok" } },
    user("n1", "Note text", { isMeta: true }),
    user("n2", "<task-notification>\n<tool-use-id>gone</tool-use-id>\n<status>completed</status>\n<summary>Build done</summary>\n</task-notification>", { origin: { kind: "task-notification" } }),
    user("c1", "Summary of before", { isCompactSummary: true }),
  ]));
  const { view } = await open();
  draw(view);
  const drawn = globalThis.drawn;
  const before = (summary) => {
    const at = drawn.indexOf(summary);
    assert.ok(at > 1, summary);
    return drawn.slice(at - 2, at);
  };
  assert.deepEqual(before("Thinking: Weigh the options."), ["▸", "🧠"]);
  assert.deepEqual(before("Agent (writer): Draft"), ["▸", "🤖"]);
  for (const summary of ["Bash: List files", "mcp__memory__search: notes", "Skill: develop", "SlashCommand: /review 42"]) assert.deepEqual(before(summary), ["▸", "🛠️"], summary);
  for (const summary of ["I will look.", "Message to lead: Hi", "Hook Stop", "Note text", "Build done", "Conversation compacted"]) assert.equal(before(summary)[1], "▸", summary);
  assert.ok(!drawn.includes("Thinking"));
  assert.equal(drawn.filter((text) => ["🧠", "🤖", "🛠️"].includes(text)).length, 6);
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

const pickQ = { question: "Which framework?", header: "Framework", multiSelect: false, options: [{ label: "React", description: "A component library with a large ecosystem" }, { label: "Vue", description: "A progressive framework", preview: "<template>\n  <App />\n</template>" }] };
const manyQ = { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Lint", description: "Style rules" }, { label: "Types", description: "" }, { label: "Tests", description: "Unit tests" }] };
const otherQ = { question: "Deploy where?", header: "Target", multiSelect: false, options: [{ label: "Staging", description: "" }] };

const questionPath = (id) => join(bridge(), "questions", `${id}.json`);
const answerPath = (id) => join(bridge(), "answers", `${id}.json`);
const beatDir = (terminal = "t1") => join(bridge(), "panels", terminal);

function asks(id, terminal = "t1", questions = [pickQ]) {
  mkdirSync(join(bridge(), "questions"), { recursive: true });
  mkdirSync(join(bridge(), "answers"), { recursive: true });
  writeFileSync(questionPath(id), JSON.stringify({ protocol: 1, id, terminal, session_id: `s-${terminal}`, asked_at: Date.now(), expires_at: Date.now() + 60000, pid: 1, questions }));
}

const beatsOf = (terminal = "t1") => (existsSync(beatDir(terminal)) ? readdirSync(beatDir(terminal)).map((n) => JSON.parse(readFileSync(join(beatDir(terminal), n), "utf8"))) : []);
const answerOf = (id) => JSON.parse(readFileSync(answerPath(id), "utf8"));

async function pulse(cx) {
  cx.timers[500](cx);
  await settle();
}

function clickOn(id, cx) {
  const found = globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && at === id);
  assert.ok(found.length, `no click handler on ${id}`);
  found.at(-1)[1]({}, cx);
}

const press = (view, cx, key, modifiers = {}) => view.key({ key, modifiers }, cx);

test("a question from the panel's own terminal shows as a card with header, full descriptions, preview and select marks; another terminal's never shows", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  asks("toolu_9", "t2", [otherQ]);
  const { view } = await open();
  const text = draw(view);
  for (const part of ["Claude asks 2 questions", "Framework", "Which framework?", "Choose one", "React", "A component library with a large ecosystem", "Vue", "A progressive framework", "<template>\n  <App />\n</template>", "Checks", "Which checks?", "Choose any", "Lint", "Style rules", "Tests", "Unit tests", "Type your own answer", "Send answer", "Answer in terminal"]) assert.ok(text.includes(part), part);
  assert.equal(text.split("\n").filter((line) => line === "○").length, 2);
  assert.equal(text.split("\n").filter((line) => line === "☐").length, 3);
  assert.ok(!text.includes("Deploy where?"));
  assert.match(text, /Waiting for this terminal's Claude Code session/);
});

test("the multi-select marks and the single pick show what is chosen", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "enter");
  press(view, cx, "space");
  const text = draw(view).split("\n");
  assert.deepEqual([text.filter((l) => l === "●").length, text.filter((l) => l === "○").length], [1, 1]);
  assert.deepEqual([text.filter((l) => l === "☑").length, text.filter((l) => l === "☐").length], [1, 2]);
});

test("while its pane is on screen the panel beats for its terminal and lists only the cards it has drawn", async () => {
  asks("toolu_1");
  asks("toolu_9", "t2", [otherQ]);
  const { view, cx } = await open();
  await pulse(cx);
  assert.deepEqual(beatsOf().map((b) => [b.protocol, b.terminal, b.showing]), [[1, "t1", []]]);
  assert.ok(Math.abs(beatsOf()[0].at - Date.now()) < 1000);
  draw(view);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  assert.deepEqual(beatsOf("t2"), []);
});

test("the panel deletes its beat when its tab is not shown, another pane is zoomed, or Herdr has no window", async () => {
  for (const hide of [
    () => { liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }]; },
    () => { liveSpaces = [{ active: false, tabs: [{ id: "tab1", active: true }] }, { active: true, tabs: [{ id: "tab9", active: true }] }]; },
    () => { livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, zoomed: true } : p)); },
    () => { shownWindow = null; },
  ]) {
    livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }];
    liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: true }] }];
    shownWindow = { visible: true };
    const { view, cx } = await open();
    await pulse(cx);
    assert.equal(beatsOf().length, 1);
    hide();
    await pulse(cx);
    assert.deepEqual(beatsOf(), [], hide.toString());
    await view.close();
  }
});

test("a panel that cannot tell its own pane does not beat until it next has the keyboard", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }];
  const { view, cx } = await open();
  await pulse(cx);
  assert.deepEqual(beatsOf(), []);
  focusedNow = { pane: "chat2", terminal: null };
  press(view, cx, "j");
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
});

test("a panel opened with its pane in props uses that pane", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" }];
  const { cx } = await open({ terminal: "t1", pane: "chat2" });
  await pulse(cx);
  assert.deepEqual(beatsOf(), []);
});

test("closing the panel deletes its beat, and old beats of its terminal are cleared when a panel starts", async () => {
  mkdirSync(beatDir(), { recursive: true });
  writeFileSync(join(beatDir(), "old.json"), JSON.stringify({ protocol: 1, terminal: "t1", at: Date.now() - 61000, showing: ["x"] }));
  writeFileSync(join(beatDir(), "live.json"), JSON.stringify({ protocol: 1, terminal: "t1", at: Date.now() - 1000, showing: [] }));
  const { view, cx } = await open();
  assert.deepEqual(readdirSync(beatDir()).sort(), ["live.json"]);
  await pulse(cx);
  assert.equal(readdirSync(beatDir()).length, 2);
  await view.close();
  assert.deepEqual(readdirSync(beatDir()), ["live.json"]);
  await pulse(cx);
  assert.deepEqual(readdirSync(beatDir()), ["live.json"]);
});

test("Enter picks a single-select option and moves to Send, and Enter there writes the answer, echoing id, terminal and session", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(answerOf("toolu_1"), { protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-t1", answers: { "Which framework?": "Vue" } });
  assert.match(draw(view), /Sending…/);
  assert.ok(existsSync(questionPath("toolu_1")));
});

test("the keyboard answers several questions in one call, with multi-select labels joined in option order", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  for (const key of ["enter", "j", "j", "space", "k", "k", "enter", "j", "j", "j", "j", "enter"]) press(view, cx, key);
  await settle();
  assert.deepEqual(answerOf("toolu_1").answers, { "Which framework?": "React", "Which checks?": "Lint, Tests" });
});

test("Send with a question unanswered writes nothing and moves to that question", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  for (const key of ["enter", "j", "j", "j", "j", "enter"]) press(view, cx, key);
  await settle();
  assert.equal(existsSync(answerPath("toolu_1")), false);
  assert.equal(view.answers.get("toolu_1").cursor, 3);
});

test("a typed answer goes in through the text field and is sent as written", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "j");
  press(view, cx, "enter");
  assert.equal(globalThis.input.focused, 1);
  draw(view);
  assert.deepEqual(globalThis.inputs, [globalThis.input]);
  const stopped = cx.stopped;
  press(view, cx, "j");
  press(view, cx, "enter");
  assert.equal(cx.stopped, stopped);
  assert.equal(view.answers.get("toolu_1").cursor, 2);
  globalThis.input.text = "Explain the trade-offs first";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  assert.equal(view.typing, null);
  assert.equal(globalThis.input.blurred, 1);
  assert.equal(view.answers.get("toolu_1").cursor, 3);
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(answerOf("toolu_1").answers, { "Which framework?": "Explain the trade-offs first" });
});

test("Esc leaves the text field and keeps the text, and a blur from elsewhere ends typing without taking the keyboard back", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  for (const key of ["j", "j", "enter"]) press(view, cx, key);
  globalThis.input.text = "Half typed";
  globalThis.input.handlers.change({}, cx);
  press(view, cx, "escape");
  assert.deepEqual([view.typing, view.zone, view.answers.get("toolu_1").texts[0], globalThis.input.blurred], [null, "card", "Half typed", 1]);
  press(view, cx, "enter");
  assert.equal(globalThis.input.text, "Half typed");
  globalThis.input.handlers.blur({}, cx);
  assert.deepEqual([view.typing, globalThis.input.blurred], [null, 1]);
});

test("the mouse picks, toggles, types and sends", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-1", cx);
  clickOn("card-toolu_1-stop-3", cx);
  clickOn("card-toolu_1-stop-5", cx);
  clickOn("card-toolu_1-stop-4", cx);
  clickOn("card-toolu_1-stop-4", cx);
  clickOn("card-toolu_1-stop-6", cx);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 1 });
  globalThis.input.text = "and the smoke run";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await settle();
  assert.deepEqual(answerOf("toolu_1").answers, { "Which framework?": "Vue", "Which checks?": "Lint, Tests, and the smoke run" });
});

test("Answer in terminal deletes the question, by keyboard and by mouse, and the card goes", async () => {
  asks("toolu_1");
  const first = await open();
  press(first.view, first.cx, "end");
  press(first.view, first.cx, "enter");
  await settle();
  assert.equal(existsSync(questionPath("toolu_1")), false);
  assert.ok(!draw(first.view).includes("Which framework?"));
  assert.equal(first.view.zone, "feed");
  asks("toolu_2");
  const second = await open();
  draw(second.view);
  clickOn("card-toolu_2-back", second.cx);
  await settle();
  assert.equal(existsSync(questionPath("toolu_2")), false);
  assert.equal(existsSync(answerPath("toolu_2")), false);
});

test("a card takes the keys while it is open, Esc hands them to the chat and a or Tab brings them back", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), reply("a1", "One"), reply("a2", "Two")]));
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  const selected = view.state.selected;
  press(view, cx, "j");
  assert.deepEqual([view.state.selected, view.answers.get("toolu_1").cursor], [selected, 1]);
  press(view, cx, "escape");
  assert.equal(view.zone, "feed");
  assert.deepEqual(commands, []);
  press(view, cx, "k");
  assert.equal(view.state.selected, "a1:0");
  assert.equal(view.answers.get("toolu_1").cursor, 1);
  press(view, cx, "a");
  assert.equal(view.zone, "card");
  press(view, cx, "escape");
  press(view, cx, "tab");
  assert.equal(view.zone, "card");
  press(view, cx, "escape");
  press(view, cx, "escape");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
  view.click("a2:0", cx);
  assert.equal(view.zone, "feed");
});

test("with no card open, a and Tab are not taken from the panel", async () => {
  const { view, cx } = await open();
  press(view, cx, "a");
  press(view, cx, "tab");
  assert.equal(cx.stopped, 0);
});

test("a card that arrives later takes the keys, and one the hook removes leaves the panel and its beat", async () => {
  const { view, cx } = await open();
  assert.equal(view.zone, "feed");
  asks("toolu_1");
  watches.find((w) => w.dir === bridge()).fire([questionPath("toolu_1")]);
  await settle();
  assert.match(draw(view), /Which framework\?/);
  assert.equal(view.zone, "card");
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  rmSync(questionPath("toolu_1"));
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_1")]);
  await settle();
  assert.ok(!draw(view).includes("Which framework?"));
  assert.equal(view.zone, "feed");
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, []);
});

test("an open question shows once, as its card, and its transcript row comes back pointing to the terminal once the card goes", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me"), assistant("a-ask", [{ type: "tool_use", id: "toolu_1", name: "AskUserQuestion", input: { questions: [pickQ] } }])]));
  asks("toolu_1");
  const { view, cx } = await open();
  const lines = () => draw(view).split("\n");
  let shown = lines();
  assert.equal(shown.filter((l) => l === "Which framework?").length, 1);
  assert.ok(shown.includes("Send answer"));
  assert.ok(!shown.includes("Answer in the terminal"));
  assert.ok(!view.list.some((row) => row.item.id === "toolu_1"));
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  rmSync(questionPath("toolu_1"));
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_1")]);
  await settle();
  shown = lines();
  assert.equal(shown.filter((l) => l === "Which framework?").length, 1);
  assert.ok(!shown.includes("Send answer"));
  assert.ok(shown.includes("Answer in the terminal"));
  assert.ok(view.list.some((row) => row.item.id === "toolu_1"));
});

test("a card that arrives after its transcript row hides the row, and opening and closing another row by key and by click keeps it hidden", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me"), assistant("a1", [{ type: "thinking", thinking: "Hmm.", signature: "s" }]), assistant("a-ask", [{ type: "tool_use", id: "toolu_1", name: "AskUserQuestion", input: { questions: [pickQ] } }])]));
  const { view, cx } = await open();
  let shown = draw(view).split("\n");
  assert.ok(shown.includes("Answer in the terminal"));
  assert.ok(view.list.some((row) => row.item.id === "toolu_1"));
  asks("toolu_1");
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_1")]);
  await settle();
  const once = () => {
    shown = draw(view).split("\n");
    assert.ok(!view.list.some((row) => row.item.id === "toolu_1"));
    assert.equal(shown.filter((l) => l === "Which framework?").length, 1);
    assert.ok(shown.includes("Send answer"));
    assert.ok(!shown.includes("Answer in the terminal"));
  };
  once();
  press(view, cx, "escape");
  assert.equal(view.zone, "feed");
  view.state = { ...view.state, selected: "a1:0", follow: false };
  press(view, cx, "right");
  assert.equal(view.state.open.get("a1:0"), "open");
  once();
  press(view, cx, "left");
  assert.equal(view.state.open.has("a1:0"), false);
  once();
  clickOn("row-a1:0", cx);
  assert.equal(view.state.open.get("a1:0"), "open");
  once();
  clickOn("row-a1:0", cx);
  assert.equal(view.state.open.has("a1:0"), false);
  once();
});

test("answering one terminal's card writes only that terminal's answer", async () => {
  asks("toolu_1", "t1");
  asks("toolu_2", "t2");
  const { view, cx } = await open();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(readdirSync(join(bridge(), "answers")), ["toolu_1.json"]);
  assert.equal(answerOf("toolu_1").terminal, "t1");
});

test("an answer written after the hook ended is deleted again", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (path, text, expected) => {
    await write(path, text, expected);
    if (path === answerPath("toolu_1")) rmSync(questionPath("toolu_1"));
    return null;
  };
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual([existsSync(answerPath("toolu_1")), existsSync(questionPath("toolu_1"))], [false, false]);
});

test("an answer that cannot be written sends the question back to the terminal", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  globalThis.host.writeTextFile = async () => { throw new Error("disk full"); };
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.equal(existsSync(questionPath("toolu_1")), false);
});

test("an answer another panel already wrote is left in place, with the question still open for the hook", async () => {
  asks("toolu_1");
  writeFileSync(answerPath("toolu_1"), JSON.stringify({ protocol: 1, id: "toolu_1", terminal: "t1", session_id: "s-t1", answers: { "Which framework?": "React" } }));
  const { view, cx } = await open();
  press(view, cx, "j");
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.equal(answerOf("toolu_1").answers["Which framework?"], "React");
  assert.ok(existsSync(questionPath("toolu_1")));
});

test("a question whose file is gone by Send writes no answer", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  rmSync(questionPath("toolu_1"));
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.equal(existsSync(answerPath("toolu_1")), false);
});

const hookEnv = () => ({ HOME: h, HC_TERMINAL_ID: "t1", CLAUDE_CODE_ENTRYPOINT: "cli" });
const hookCall = (questions) => ({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_use_id: "toolu_live", session_id: "s-live", tool_input: { questions } });

async function untilFile(path) {
  for (let i = 0; i < 200 && !existsSync(path); i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(existsSync(path), path);
}

test("end to end: the hook hands the call to the open panel, the card answers it, and Claude resumes with that answer", async () => {
  const { ask: hookAsk } = await import("../plugin/hooks/bridge.mjs");
  const { view, cx } = await open();
  await pulse(cx);
  const run = hookAsk(hookCall([pickQ, manyQ]), hookEnv(), { pollMs: 20 });
  await untilFile(questionPath("toolu_live"));
  await pulse(cx);
  draw(view);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_live"]);
  for (const key of ["j", "enter", "space", "end", "k", "enter"]) press(view, cx, key);
  const out = await run;
  assert.deepEqual(out.hookSpecificOutput.updatedInput, { questions: [pickQ, manyQ], answers: { "Which framework?": "Vue", "Which checks?": "Lint" } });
  assert.deepEqual(readdirSync(join(bridge(), "questions")), []);
  assert.deepEqual(readdirSync(join(bridge(), "answers")), []);
});

test("end to end: with the panel's tab hidden the hook gives the call straight to the terminal dialog", async () => {
  const { ask: hookAsk } = await import("../plugin/hooks/bridge.mjs");
  const { cx } = await open();
  await pulse(cx);
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  await pulse(cx);
  const started = Date.now();
  assert.equal(await hookAsk(hookCall([pickQ]), hookEnv(), { pollMs: 20 }), null);
  assert.ok(Date.now() - started < 100);
  assert.equal(existsSync(questionPath("toolu_live")), false);
});

test("end to end: a panel that hides while a card is open sends the call to the terminal dialog", async () => {
  const { ask: hookAsk } = await import("../plugin/hooks/bridge.mjs");
  const { view, cx } = await open();
  await pulse(cx);
  const run = hookAsk(hookCall([pickQ]), hookEnv(), { pollMs: 20 });
  await untilFile(questionPath("toolu_live"));
  await pulse(cx);
  draw(view);
  await pulse(cx);
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  const hidden = Date.now();
  await pulse(cx);
  assert.equal(await run, null);
  assert.ok(Date.now() - hidden < 2000);
});

test("a card drawn before the window hid stays listed while the window is hidden", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  shownWindow = { visible: false, active: false };
  await pulse(cx);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
});

test("a question that arrives while the window is hidden is listed and alerts once with the blocked sound and a toast to the panel", async () => {
  shownWindow = { visible: false, active: false };
  const { cx } = await open();
  await pulse(cx);
  asks("toolu_1");
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  assert.deepEqual(sounds, ["blocked"]);
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].title, notes[0].body, notes[0].action], ["Claude is asking", "Which framework?", { name: "pane.focus", args: { pane: "chat1" } }]);
  await pulse(cx);
  await pulse(cx);
  assert.deepEqual([sounds.length, notes.length], [1, 1]);
  asks("toolu_2", "t1", [otherQ]);
  await pulse(cx);
  assert.deepEqual([sounds.length, notes.length, notes[1].body], [2, 2, "Deploy where?"]);
});

test("a question arriving while the window is visible is listed only once drawn, and alerts by sound alone while Mike is looking", async () => {
  shownWindow = { visible: true, active: true };
  const { view, cx } = await open();
  asks("toolu_1");
  await pulse(cx);
  assert.deepEqual([beatsOf()[0].showing, sounds], [[], []]);
  draw(view);
  await pulse(cx);
  assert.deepEqual([beatsOf()[0].showing, sounds, notes], [["toolu_1"], ["blocked"], []]);
});

test("no alert when Herdr already shows the terminal's agent as blocked, and none for a card in a hidden tab", async () => {
  shownWindow = { visible: false, active: false };
  liveAgents = [{ address: "t1", status: "blocked" }];
  asks("toolu_1");
  const { cx } = await open();
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  assert.deepEqual([sounds, notes], [[], []]);
  liveAgents = [];
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  asks("toolu_2");
  await pulse(cx);
  assert.deepEqual([beatsOf(), sounds, notes], [[], [], []]);
});

test("end to end: while the window is hidden the card waits, and the hook's deadline still hands it to the terminal dialog", async () => {
  const { ask: hookAsk } = await import("../plugin/hooks/bridge.mjs");
  shownWindow = { visible: false, active: false };
  const { view, cx } = await open();
  await pulse(cx);
  const started = Date.now();
  const run = hookAsk(hookCall([pickQ]), hookEnv(), { pollMs: 20, deadlineMs: 400 });
  await untilFile(questionPath("toolu_live"));
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_live"]);
  assert.equal(await run, null);
  assert.ok(Date.now() - started >= 400);
  assert.equal(existsSync(questionPath("toolu_live")), false);
  await pulse(cx);
  assert.ok(!draw(view).includes("Which framework?"));
  assert.deepEqual(beatsOf()[0].showing, []);
});
