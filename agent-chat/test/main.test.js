import { after, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { copyFileSync, existsSync, lstatSync, lutimesSync, readlinkSync, symlinkSync, utimesSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { MAIN, AGENTS, jsonl, user, assistant, hook } from "./fixtures/session.js";
import { claudeDialog } from "./fixtures/dialog.js";
import { NOTES_MAX } from "../mods/agent-chat/card.js";
import { SHOWN_RULES } from "../mods/agent-chat/approval.js";
import { BASH_ROWS, permissionPrompt } from "./fixtures/permission.js";

const element = `
const make = () => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      if (k === "__id") return id;
      return (...args) => {
        if (k === "child" || k === "children") for (const kid of k === "child" ? [args[0]] : args[0]) if (typeof kid === "function" && kid.__id) globalThis.tree.push([id, kid.__id]);
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push(String(args[0]));
        if (k === "frames") globalThis.drawn.push("spinner");
        if (["flex_none", "flex_shrink", "flex_1", "min_h", "max_h", "max_h_2_3", "overflow_y_scrollbar", "overflow_y_scroll", "relative", "absolute", "inset_0", "h", "w", "left", "top", "size_full", "overflow_hidden", "pl", "max_w", "size", "truncate"].includes(k)) globalThis.styles.push([id, k, ...args]);
        if (k === "key_context" || k === "tooltip" || k === "accessibility_label" || k === "disabled") globalThis.styles.push([id, k, ...args]);
        if (String(id).startsWith("chat-compose-") && ["p", "right", "text_size", "line_height"].includes(k)) globalThis.styles.push([id, k, ...args]);
        if (k === "on_click" || k === "on_hover" || k === "on_key_down" || k === "on_mouse_down" || k === "on_scroll_wheel" || k === "on_drop" || k === "on_action" || k === "on_size_change") globalThis.handlers.push([k, args[args.length - 1], id, args[0]]);
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { globalThis.drawn.push("svg:" + path); return make(); }; export const image = (path) => { globalThis.drawn.push("image:" + path); return make(); };`,
  "gpui-base": `${element} export const v_flex = () => make(); export const h_flex = () => make();
    export const Input = { new: (state) => { globalThis.inputs.push(state); return make(); } };
    export const InputState = { new: (options) => globalThis.host.input(options) };
    export const Textarea = { new: (state) => { globalThis.textareas.push(state); return make(); } };
    export const TextareaState = { new: (options) => globalThis.host.textarea(options) };
    export const ScrollHandle = { new: () => globalThis.scroll };
    export const Scrollbar = { vertical: (name) => { const el = make(); el.id("scrollbar:" + name); return el; } };
    export const TextView = { markdown: (id, text) => { globalThis.markdown.push([id, text]); return make(); } };`,
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "focused", "hc", "home", "layout", "nextCommand", "notify", "openOverlay", "panes", "pickFiles", "playSound", "props", "readTextFile", "run", "setShared", "settings", "shared", "spaces", "terminals", "theme", "watchFolder", "window", "writeTextFile"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
  "fs/promises": `export * from "node:fs/promises"; import { access, readFile as nodeReadFile, readdir as nodeReaddir, unlink as nodeUnlink } from "node:fs/promises";
    export const exists = (path) => access(path).then(() => true, () => false);
    export const readFile = async (path, ...rest) => { const text = await nodeReadFile(globalThis.mapPath ? globalThis.mapPath(path) : path, ...rest); await globalThis.readHold?.(path); return text; };
    export const readdir = async (path, ...rest) => { globalThis.listed?.push(path); await globalThis.readHold?.(path); return nodeReaddir(path, ...rest); };
    export const unlink = async (path) => { await globalThis.unlinkHold?.(path); return nodeUnlink(path); };`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: AgentChat, CATCH_UP_MS } = await import("../mods/agent-chat/main.js");
const copyOf = async (name) => (await import(`../mods/agent-chat/main.js?copy=${name}`)).default;
const Launcher = await copyOf("launcher");
const { START_KEY, START_MS, startingText } = await import("../mods/agent-chat/launch.js");
const { LOAD_MS, READ_MS, STUCK_MS, stops } = await import("../mods/agent-chat/card.js");
const { TYPE_MS } = await import("../mods/agent-chat/dialog.js");
const { permissionStops } = await import("../mods/agent-chat/permission.js");
const { PREVIEWS, THUMB, WINDOW, windowStart } = await import("../mods/agent-chat/panel.js");
const { WINDOW_ROWS } = await import("../mods/agent-chat/transcript.js");
const { FOLDER, KEEP_DAYS } = await import("../mods/agent-chat/preview.js");
const { BEAT_MS } = await import("../mods/agent-chat/source.js");
const { SWITCHING_MS, claudeLine, killArgs, labelArgs, splitArgs } = await import("../mods/agent-chat/switch.js");
const { draftKey } = await import("../mods/agent-chat/composer.js");
const { filesKey } = await import("../mods/agent-chat/attach.js");
const { REFRESH_MS } = await import("../mods/agent-chat/keep.js");
const { ATTACH_BYTES, RECHECK_MS, STALE_MS, TAIL_TIMEOUT_MS } = await import("../mods/agent-chat/source.js");
const { LEAD_ID, STEP_LENGTH, cleanStep, crewHeading, stepOf } = await import("../mods/agent-chat/doing.js");

const everBound = [];
const views = [];
const made = new Map();
const clock = performance.now.bind(performance);
let saved, store, h, commands, notes, closed, live, watches, focusedNow, scrolled, livePanes, liveSpaces, shownWindow, writes, sounds, liveAgents, bindRefusal;

const project = () => join(h, ".claude", "projects", "-work-demo");
const transcript = (name = "sess-1") => join(project(), `${name}.jsonl`);
const bridge = () => join(h, ".config", "herdr-app", "agent-chat");

function record(dir, terminal, name, at) {
  mkdirSync(join(bridge(), dir), { recursive: true });
  writeFileSync(join(bridge(), dir, `${terminal}.json`), JSON.stringify({ protocol: 1, terminal, session_id: name, transcript_path: transcript(name), at }));
}

after(() => assert.deepEqual([...made].filter(([dir]) => existsSync(dir)).map(([, name]) => name), [], "no test leaves its temp folder behind"));

beforeEach((t) => {
  h = mkdtempSync(join(tmpdir(), "agent-chat-main-"));
  t.after(async () => {
    for (const view of views.splice(0)) {
      await view.close().catch(() => {});
      await view.noting;
    }
    rmSync(h, { recursive: true, force: true, maxRetries: 5 });
  });
  made.set(h, t.name);
  mkdirSync(project(), { recursive: true });
  commands = [];
  store = {};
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
  bindRefusal = null;
  everBound.length = 0;
  sounds = [];
  liveAgents = [];
  globalThis.inputs = [];
  globalThis.textareas = [];
  saved = new Map();
  globalThis.localStorage = { getItem: (k) => (saved.has(k) ? saved.get(k) : null), setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
  globalThis.styles = [];
  globalThis.tree = [];
  globalThis.drawn = [];
  globalThis.handlers = [];
  globalThis.markdown = [];
  globalThis.mapPath = undefined;
  globalThis.readHold = undefined;
  globalThis.unlinkHold = undefined;
  globalThis.listed = [];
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
    hc: async () => ({ code: 1, stdout: "", stderr: "no hc" }),
    nextCommand: () => new Promise(() => {}),
    notify: (n) => notes.push(n),
    props: () => globalThis.shownProps,
    run: (name, args) => {
      commands.push([name, args]);
      if (name === "pane.split" && args?.mod === "agent-chat") livePanes = [...livePanes, { pane: `chat-split-${commands.length}`, terminal: null, mod: "agent-chat", tab: "tab1" }];
      return null;
    },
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
    shared: (key) => store[key],
    setShared: (key, value) => { store[key] = value; return null; },
    agents: () => liveAgents,
    settings: () => ({ zoom: 1 }),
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
        set_value(text) { this.text = text; this.range = null; },
        selected_range() { return this.range ?? { start: this.text.length, end: this.text.length }; },
        focus() { this.focused += 1; },
        blur() { this.blurred += 1; },
        release() { this.released = true; return true; } };
      globalThis.input = state;
      return state;
    },
    pickFiles: async () => null,
    textarea: (options) => {
      const state = { options, text: options?.value ?? "", range: null, rows: null, focused: 0, blurred: 0, moves: [], handlers: {},
        on(event, fn) { this.handlers[event] = fn; return true; },
        value() { return this.text; },
        set_value(text) { this.text = text; this.range = null; },
        selected_range() { return this.range ?? { start: this.text.length, end: this.text.length }; },
        set_selected_range(range) { this.range = range; },
        replace(text) { const { start, end } = this.selected_range(); this.text = this.text.slice(0, start) + text + this.text.slice(end); this.range = { start: start + text.length, end: start + text.length }; },
        set_auto_grow(min, max) { this.rows = [min, max]; },
        focus() { this.focused += 1; },
        blur() { this.blurred += 1; } };
      globalThis.box = state;
      return state;
    },
  };
});

function context() {
  const cx = { tasks: [], timers: {}, notified: 0, stopped: 0, propagated: 0, propagate() { cx.propagated += 1; }, bind_keys(list) { if (bindRefusal) throw bindRefusal; everBound.push(list); return list.length; }, notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, focus_handle: () => ({ focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } }), sleep: (ms = 0) => new Promise((r) => { const at = setTimeout(r, ms); if (ms >= READ_MS) at.unref(); }), timer: { every: (ms, fn) => { cx.timers[ms] = fn; cx.tick = fn; } }, spawn(body) { const p = Promise.resolve().then(() => body(cx)); cx.tasks.push(p); return p; } };
  return cx;
}

function herdrContext() {
  const cx = context();
  cx.spawn = (body) => {
    const p = Promise.resolve(body(cx));
    cx.tasks.push(p);
    return p;
  };
  return cx;
}

function buildingRefuses() {
  const building = { now: false };
  for (const name of ["setShared", "run", "hc", "exec"]) {
    const real = globalThis.host[name];
    globalThis.host[name] = (...args) => {
      if (building.now) throw new Error("could not find host pane");
      return real(...args);
    };
  }
  return building;
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 10)); };

async function open(props = { terminal: "t1" }, Chat = AgentChat) {
  globalThis.shownProps = props;
  const view = new Chat();
  views.push(view);
  const cx = context();
  view.init(props, cx);
  if (props?.overlay) await Promise.all(cx.tasks);
  await settle();
  if (view.terminal && !globalThis.host.checking()) await until(() => view.bridgeWatched);
  return { view, cx };
}

function draw(view) {
  globalThis.drawn = [];
  globalThis.handlers = [];
  globalThis.markdown = [];
  globalThis.styles = [];
  globalThis.tree = [];
  view.render(context());
  return globalThis.drawn.join("\n");
}

const prompt = (uuid, text) => user(uuid, text, { origin: { kind: "human" } });
const reply = (uuid, text) => assistant(uuid, [{ type: "text", text }]);

test("the Agent chat overlay opens a new session even with a terminal request left in the shared store, and leaves that value alone", async () => {
  liveSpaces = [{ id: "s1", machine: null, folder: "/work/demo", active: true, tabs: [{ id: "tab1", active: true }] }];
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  const left = { path: "terminal", at: Date.now() };
  store["agent-chat.launch"] = left;
  await open({ overlay: "ov" });
  assert.equal(commands.length, 1);
  assert.deepEqual(Object.keys(commands[0][1].props), ["session", "machine"]);
  assert.equal(store["agent-chat.launch"], left);
});

test("Agent chat (terminal) splits from the focused pane's header copy, and the chat pane Herdr builds inside that split finds its pane and draws its terminal's transcript", async () => {
  const { terminalChat } = await import("../mods/agent-chat-pane/main.js");
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "Mine"), reply("a1", "Reply to **mine**")]));
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  const Built = await copyOf("built-by-header");
  let chat = null;
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name !== "pane.split") return null;
    const headerProps = globalThis.shownProps;
    globalThis.shownProps = args.props;
    building.now = true;
    try {
      chat = new Built();
      views.push(chat);
      chat.init(globalThis.shownProps, herdrContext());
    } finally {
      building.now = false;
      globalThis.shownProps = headerProps;
    }
    livePanes = [...livePanes, { pane: "chat-term", terminal: null, mod: "agent-chat", tab: "tab1" }];
    return null;
  };
  const building = buildingRefuses();
  globalThis.shownProps = { pane: "p1" };
  await terminalChat(herdrContext());
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { terminal: "t1" } }]]);
  assert.deepEqual(notes, []);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat-term"] });
  assert.equal(store[START_KEY], undefined);
  await until(() => chat.bridgeWatched);
  draw(chat);
  assert.deepEqual(globalThis.markdown, [["md-u1:0", "Mine"], ["md-a1:0", "Reply to **mine**"]]);
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST_SOURCE = new URL("../mods/agent-chat/host/", import.meta.url);
const OWN = JSON.parse(readFileSync(new URL("version.json", HOST_SOURCE), "utf8"));
const chatHome = mkdtempSync(join(tmpdir(), "agent-chat-launch-"));
const chatApp = join(chatHome, ".config", "herdr-app");
const chatRoot = join(chatApp, "agent-chat");
const chatHostPath = `${chatRoot}/host/${OWN.version}/host.mjs`;
mkdirSync(join(chatApp, "mods", "agent-chat", "host"), { recursive: true });
copyFileSync(new URL("version.json", HOST_SOURCE), join(chatApp, "mods", "agent-chat", "host", "version.json"));
after(() => rmSync(chatHome, { recursive: true, force: true }));

const sdkReply = (n) => ({ type: "assistant", uuid: `a-${n}`, parent_tool_use_id: null, message: { id: `m-${n}`, role: "assistant", content: [{ type: "text", text: `Host reply ${n}` }] } });
const sdkPrompt = (n) => ({ type: "user", uuid: `u-${n}`, isReplay: true, message: { role: "user", content: `Host prompt ${n}` } });

function hostWrites(id, messages) {
  const dir = join(chatRoot, "hosts", id);
  mkdirSync(join(dir, "log"), { recursive: true });
  mkdirSync(join(dir, "in"), { recursive: true });
  const log = messages.map((msg, at) => `${JSON.stringify({ seq: at + 1, at: 1, kind: "sdk", msg })}\n`).join("");
  writeFileSync(join(dir, "log", "000000000001.jsonl"), log);
  writeFileSync(join(dir, "state.json"), JSON.stringify({ protocol: 1, version: OWN.version, id, run: 1, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: Buffer.byteLength(log) }], requests: [], queue: { paused: false, items: [] }, ended: null }));
}

function chatMachine({ messages = [sdkReply(1)], writes = true, state = "finished", words = "host: claude was not found\n", settingsText = null } = {}) {
  const calls = [];
  globalThis.host.appHome = () => chatApp;
  globalThis.host.home = () => chatHome;
  rmSync(join(chatApp, "settings.json"), { force: true });
  if (settingsText !== null) writeFileSync(join(chatApp, "settings.json"), settingsText);
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  globalThis.host.hc = async (args) => {
    calls.push(["hc", args]);
    if (args[0] === "run") {
      if (writes) hostWrites(args[args.indexOf("--id") + 1], messages);
      return { code: 0, stdout: JSON.stringify({ address: "t35" }), stderr: "" };
    }
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t35", state }), stderr: "" };
    if (args[0] === "read") return { code: 0, stdout: words, stderr: "" };
    return { code: 1, stdout: "", stderr: "no hc" };
  };
  return calls;
}

const chatSpaces = () => [{ id: "s1", machine: null, folder: "/work/demo", active: true, tabs: [{ id: "tab1", active: true }] }, { id: "vps/s2", machine: "vps", folder: "~/site", active: false, tabs: [{ id: "vps/tab7", active: true }] }];

let paneCount = 0;

async function launchFrom(target, list = chatSpaces(), makes = true) {
  liveSpaces = list;
  focusedNow = target;
  commands = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (makes && name === "pane.split" && args.mod === "agent-chat") livePanes = [...livePanes, { pane: `chat-new-${(paneCount += 1)}`, terminal: null, mod: "agent-chat", tab: "tab1" }];
  };
  await open({ overlay: "ov-1" }, Launcher);
  const split = commands.find(([name]) => name === "pane.split");
  return split?.[1] ?? null;
}

const seen = (view) => [draw(view), ...globalThis.markdown.map(([, md]) => md)].join("\n");
const versionCalls = (calls, machine = null) => calls.filter(([kind, , args, options]) => kind === "exec" && args[1] === "version" && options?.on === machine);

test("the palette opens a new chat beside the focused pane, with props naming a new lowercase session id and the space's machine", async () => {
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.deepEqual(closed, ["ov-1"]);
  assert.deepEqual(Object.keys(split.props), ["session", "machine"]);
  assert.match(split.props.session, UUID);
  assert.deepEqual({ ...split, props: { ...split.props, session: "id" } }, { direction: "right", pane: "p1", mod: "agent-chat", props: { session: "id", machine: null } });
  const again = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.notEqual(again.props.session, split.props.session);
  const remote = await launchFrom({ space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: null });
  assert.equal(remote.props.machine, "vps");
  assert.equal(remote.pane, "vps/p3");
  assert.deepEqual(notes, []);
});

test("the palette splits a pane of the focused tab when no model pane has focus, and nothing when no space has focus", async () => {
  livePanes = [{ pane: "p9", terminal: "t9", tab: "tab1" }];
  assert.equal((await launchFrom({ space: "s1", tab: "tab1", pane: null, terminal: "t9" })).pane, "p9");
  for (const target of [null, { space: "gone", tab: "tab1", pane: "p1", terminal: null }]) {
    notes = [];
    assert.equal(await launchFrom(target), null, JSON.stringify(target));
    assert.equal(notes.length, 1);
  }
});

test("a new chat checks the install, starts the host with hc run, and then draws the session's rows from its log", async () => {
  const calls = chatMachine({ messages: [sdkPrompt(1), sdkReply(1)] });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  const first = calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "run");
  assert.ok(calls.slice(0, first).every(([kind]) => kind === "exec"));
  assert.ok(versionCalls(calls).length <= 1);
  assert.deepEqual(calls[first][1], [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${id.slice(0, 29)}`, "--cwd", "/work/demo",
    "--label", `agent-chat.session=${id}`,
    "--", "node", chatHostPath, "run", "--id", id,
  ]);
  assert.match(seen(view), /Host prompt 1/);
  assert.ok(watches.some((entry) => entry.dir === join(chatRoot, "hosts", id)));
});

test("a new chat on a remote machine checks the install there first and passes --on to hc run", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args.includes("--wait")) return new Promise(() => {});
    return { code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, state: { protocol: 1, run: 1, first_seq: 1, segments: [] }, lines: [], alive: true }), stderr: "" };
  };
  const split = await launchFrom({ space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: null });
  const id = split.props.session;
  await open(split.props);
  await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "run"));
  const run = calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "run");
  const check = calls.findIndex(([kind, command]) => kind === "exec" && command === "node");
  assert.deepEqual(calls[check], ["exec", "node", [`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "version"], { on: "vps" }]);
  assert.ok(check < run);
  assert.deepEqual(calls[run][1], [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${id.slice(0, 29)}`, "--cwd", "/home/me/site", "--on", "vps",
    "--label", `agent-chat.session=${id}`,
    "--", "node", `/home/me/.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "run", "--id", id,
  ]);
});

const SHOW_ON = JSON.stringify({ zoom: 1, "agent-chat.showHost": true });
const hcCalls = (calls, verb) => calls.filter(([kind, args]) => kind === "hc" && (!verb || args[0] === verb)).map(([, args]) => args);

const hostToggle = () => globalThis.handlers.find(([k, , at]) => k === "on_click" && at === "chat-host-toggle")?.[1];

function gatedContext() {
  const cx = context();
  cx.sleeps = [];
  cx.gates = [];
  cx.sleep = (ms) => {
    cx.sleeps.push(ms);
    return new Promise((r) => cx.gates.push(r));
  };
  return cx;
}

test("hc run labels the host with its session only, whether agent-chat.showHost is on, off or unset", async () => {
  for (const settingsText of [SHOW_ON, JSON.stringify({ zoom: 1, "agent-chat.showHost": false }), null]) {
    const calls = chatMachine({ settingsText });
    const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
    const { view } = await open(split.props);
    await until(() => seen(view).includes("Host reply 1"));
    const args = hcCalls(calls, "run")[0];
    assert.deepEqual(args.filter((arg, at) => args[at - 1] === "--label"), [`agent-chat.session=${split.props.session}`], String(settingsText));
  }
});

test("with showHost on, a new chat reads the host terminal at the address hc run gave, only once the host view is opened", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON, words: "14:02:11 request Bash: touch x.txt\n" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  draw(view);
  const toggle = hostToggle();
  assert.ok(toggle);
  await settle();
  assert.deepEqual(hcCalls(calls).map((args) => args[0]), ["run"]);
  toggle(null, gatedContext());
  await until(() => hcCalls(calls, "read").length === 1);
  assert.deepEqual(hcCalls(calls).slice(1), [["read", "t35", "--lines", "40"]]);
  await until(() => draw(view).includes("14:02:11 request Bash: touch x.txt"));
});

test("with showHost on, a restored chat pane finds its host terminal through the session label, preferring a live one", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON, words: "restored host output\n" });
  const id = "2a9e4b7d-8c11-4d6f-9b8a-7c119e215f0c";
  hostWrites(id, [sdkReply(7)]);
  const answer = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "ls") return answer(args);
    calls.push(["hc", args]);
    return { code: 0, stdout: JSON.stringify({ terminals: [{ address: "t9", state: "finished" }, { address: "t44", state: "live" }, { address: "t50", state: "finished" }] }), stderr: "" };
  };
  const { view } = await open({ session: id, machine: null });
  await until(() => seen(view).includes("Host reply 7"));
  draw(view);
  hostToggle()(null, gatedContext());
  await until(() => hcCalls(calls, "read").length === 1);
  assert.deepEqual(hcCalls(calls), [["ls", "--json", "--all", "--label", `agent-chat.session=${id}`], ["read", "t44", "--lines", "40"]]);
  await until(() => draw(view).includes("restored host output"));
});

test("a host view opened again during a slow read starts no second read, and never draws the stale result", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON });
  const held = [];
  const answer = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "read") return answer(args);
    calls.push(["hc", args]);
    const text = await new Promise((r) => held.push(r));
    return { code: 0, stdout: text, stderr: "" };
  };
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  draw(view);
  const cx = gatedContext();
  hostToggle()(null, cx);
  await until(() => held.length === 1);
  draw(view);
  hostToggle()(null, cx);
  draw(view);
  hostToggle()(null, cx);
  await settle();
  assert.equal(hcCalls(calls, "read").length, 1);
  held[0]("stale host output");
  await until(() => held.length === 2);
  assert.ok(!draw(view).includes("stale host output"));
  assert.deepEqual(hcCalls(calls).slice(1), [["read", "t35", "--lines", "40"], ["read", "t35", "--lines", "40"]]);
  held[1]("fresh host output");
  await until(() => draw(view).includes("fresh host output"));
  assert.ok(!draw(view).includes("stale host output"));
  assert.equal(hcCalls(calls, "read").length, 2);
});

test("a host view closed and opened again while its loop sleeps leaves only the new loop reading", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  const reads = () => hcCalls(calls, "read").length;
  draw(view);
  const cx = gatedContext();
  hostToggle()(null, cx);
  await until(() => cx.gates.length === 1);
  assert.equal(reads(), 1);
  hostToggle()(null, cx);
  hostToggle()(null, cx);
  await until(() => cx.gates.length === 2);
  assert.equal(reads(), 2);
  cx.gates[0]();
  await settle();
  assert.equal(reads(), 2);
  assert.equal(cx.sleeps.length, 2);
});

test("after a failed hc read, the next read looks the host up again by its session label", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON });
  const answer = globalThis.host.hc;
  let failures = 1;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "read" || failures === 0) return answer(args);
    failures -= 1;
    calls.push(["hc", args]);
    return { code: 1, stdout: "", stderr: "no terminal" };
  };
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  draw(view);
  const cx = gatedContext();
  hostToggle()(null, cx);
  await until(() => cx.gates.length === 1);
  cx.gates[0]();
  await until(() => hcCalls(calls).length === 3);
  assert.deepEqual(hcCalls(calls).slice(1), [["read", "t35", "--lines", "40"], ["ls", "--json", "--all", "--label", `agent-chat.session=${id}`]]);
});

test("with showHost off or unset, a chat pane has no host view and calls no hc read", async () => {
  for (const settingsText of [JSON.stringify({ zoom: 1, "agent-chat.showHost": false }), JSON.stringify({ "agent-chat.showHost": "yes" }), "not json", null]) {
    const calls = chatMachine({ settingsText });
    const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
    const { view } = await open(split.props);
    await until(() => seen(view).includes("Host reply 1"));
    await settle();
    draw(view);
    assert.equal(hostToggle(), undefined, String(settingsText));
    assert.ok(!globalThis.tree.some((pair) => pair.includes("chat-host")), String(settingsText));
    assert.deepEqual(hcCalls(calls).map((args) => args[0]), ["run"], String(settingsText));
  }
});

test("the host view refreshes every 2000 ms only while it is open and its pane lives, and holds at most the last 8192 characters", async () => {
  const calls = chatMachine({ settingsText: SHOW_ON, words: `${"a".repeat(100)}${"b".repeat(8192)}` });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props);
  await until(() => seen(view).includes("Host reply 1"));
  const reads = () => hcCalls(calls, "read").length;
  draw(view);
  const cx = gatedContext();
  hostToggle()(null, cx);
  await until(() => cx.gates.length === 1);
  assert.equal(reads(), 1);
  draw(view);
  assert.ok(globalThis.drawn.includes("b".repeat(8192)));
  assert.ok(!globalThis.drawn.some((text) => text.includes("ab")));
  cx.gates[0]();
  await until(() => cx.gates.length === 2);
  assert.equal(reads(), 2);
  hostToggle()(null, cx);
  cx.gates[1]();
  await settle();
  assert.equal(reads(), 2);
  assert.ok(!draw(view).includes("b".repeat(8192)));
  hostToggle()(null, cx);
  await until(() => cx.gates.length === 3);
  assert.equal(reads(), 3);
  await view.close();
  cx.gates[2]();
  await settle();
  assert.equal(reads(), 3);
  assert.deepEqual(cx.sleeps, [2000, 2000, 2000]);
});

test("a host that exits before its state.json shows a failed start with the host's reason, and the next start checks the install again", async () => {
  const calls = chatMachine({ writes: false, words: "host: claude was not found\n" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props);
  await until(() => draw(view).includes("host: claude was not found"));
  assert.ok(!draw(view).includes("Session not found"));
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "read").map(([, args]) => args), [["read", "t35", "--lines", "20"]]);
  const before = versionCalls(calls).length;
  const next = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  await open(next.props);
  await until(() => calls.filter(([kind, args]) => kind === "hc" && args[0] === "run").length === 2);
  assert.equal(versionCalls(calls).length, before + 1);
});

test("a started chat keeps the machine ready, so the next start runs no install check", async () => {
  const calls = chatMachine();
  const first = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const one = await open(first.props);
  await until(() => seen(one.view).includes("Host reply 1"));
  const before = versionCalls(calls).length;
  const second = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const two = await open(second.props);
  await until(() => seen(two.view).includes("Host reply 1"));
  assert.equal(versionCalls(calls).length, before);
});

test("an install that fails shows its reason in the chat and starts no host", async () => {
  const calls = chatMachine();
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    throw new Error("node: command not found");
  };
  const split = await launchFrom({ space: "box/s3", tab: "box/tab1", pane: "box/p1", terminal: null }, [...chatSpaces(), { id: "box/s3", machine: "box", folder: "/srv", active: false, tabs: [{ id: "box/tab1", active: true }] }]);
  const { view } = await open(split.props);
  await until(() => draw(view).includes("node: command not found"));
  assert.ok(!calls.some(([kind]) => kind === "hc"));
});

test("a chat whose redraw throws does not keep install news from another chat on the same machine", async () => {
  const calls = chatMachine();
  const releases = [];
  globalThis.host.exec = (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return new Promise((resolve, reject) => releases.push(reject));
    return Promise.resolve({ code: 1, stdout: "", stderr: "" });
  };
  const list = [...chatSpaces(), { id: "slow/s4", machine: "slow", folder: "/srv", active: false, tabs: [{ id: "slow/tab1", active: true }] }];
  const target = { space: "slow/s4", tab: "slow/tab1", pane: "slow/p1", terminal: null };
  const one = await open((await launchFrom(target, list)).props);
  const two = await open((await launchFrom(target, list)).props);
  await until(() => releases.length === 2);
  one.cx.notify = () => { throw new Error("closed copy"); };
  for (const release of releases) release(new Error("node: command not found"));
  await until(() => draw(two.view).includes("node: command not found"));
  assert.match(draw(one.view), /node: command not found/);
});

const hostRuns = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "run").map(([, args]) => args[args.indexOf("--id") + 1]);

test("a palette split Herdr refuses leaves no start behind, so a pane opened later with that id starts no host", async () => {
  const calls = chatMachine();
  liveSpaces = chatSpaces();
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    throw new Error("split refused");
  };
  await open({ overlay: "ov-1" }, Launcher);
  const split = commands.find(([name]) => name === "pane.split")[1];
  assert.equal(notes.length, 1);
  const { view } = await open(split.props);
  await until(() => draw(view).includes("Session not found"));
  assert.deepEqual(hostRuns(calls), []);
});

test("a palette split that returns but shows no pane in time shows a notice and keeps its start, so a pane that shows later starts its host", async () => {
  const calls = chatMachine();
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), false);
  assert.equal(notes.length, 1);
  assert.deepEqual(store[START_KEY][split.props.session], { folder: "/work/demo", at: store[START_KEY][split.props.session].at });
  const { view } = await open(split.props, await copyOf("later"));
  await until(() => seen(view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [split.props.session]);
});

test("a palette split whose error Herdr throws shows that error, leaves no start behind, and closes the launcher after the split", async () => {
  chatMachine();
  liveSpaces = chatSpaces();
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  const closedAtSplit = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    closedAtSplit.push(closed.length);
    throw new Error("pane p1 is not in the layout");
  };
  await open({ overlay: "ov-1" }, Launcher);
  assert.deepEqual(closedAtSplit, [0]);
  assert.deepEqual(closed, ["ov-1"]);
  assert.equal(notes.length, 1);
  assert.ok(notes[0].body.includes("pane p1 is not in the layout"));
  assert.ok(!(commands[0][1].props.session in (store[START_KEY] ?? {})));
});

test("a chat pane Herdr builds inside the palette's split, before it places the pane, makes no host call then, and still starts its host", async () => {
  const calls = chatMachine();
  liveSpaces = chatSpaces();
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  const Placed = await copyOf("placed");
  let chat = null;
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    const launcherProps = globalThis.shownProps;
    globalThis.shownProps = args.props;
    building.now = true;
    try {
      chat = new Placed();
      views.push(chat);
      chat.init(args.props, herdrContext());
    } finally {
      building.now = false;
      globalThis.shownProps = launcherProps;
    }
    livePanes = [...livePanes, { pane: "chat-placed", terminal: null, mod: "agent-chat", tab: "tab1" }];
  };
  const building = buildingRefuses();
  await open({ overlay: "ov-1" }, Launcher);
  assert.deepEqual(notes, []);
  await until(() => seen(chat).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [commands[0][1].props.session]);
});

test("a palette split whose pane shows in Herdr's pane list only after the call returns counts as opened, and its pane still starts the host", async () => {
  const calls = chatMachine();
  liveSpaces = chatSpaces();
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1" };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    setTimeout(() => { livePanes = [...livePanes, { pane: "chat-late", terminal: null, mod: "agent-chat", tab: "tab1" }]; }, 120);
  };
  await open({ overlay: "ov-1" }, Launcher);
  const split = commands[0][1];
  assert.deepEqual(notes, []);
  assert.ok(split.props.session in store[START_KEY]);
  const { view } = await open(split.props, await copyOf("late-pane"));
  await until(() => seen(view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [split.props.session]);
});

test("a pane in a mod copy apart from the launcher's checks the install, runs hc and waits, in that pane", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view } = await open(split.props, await copyOf("pane-a"));
  await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "get"));
  const run = calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "run");
  assert.equal(versionCalls(calls.slice(0, run)).length, 1);
  assert.deepEqual(hostRuns(calls), [split.props.session]);
  hostWrites(split.props.session, [sdkReply(1)]);
  await until(() => seen(view).includes("Host reply 1"), 5000);
});

test("a pane's start wait watches the hosts folder, so a host that writes state.json attaches at that change and not at the next beat", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view } = await open(split.props, await copyOf("pane-watch"));
  await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "get"));
  const hosts = watches.filter((w) => w.dir === join(chatRoot, "hosts") && !w.cancelled);
  assert.equal(hosts.length, 1);
  hostWrites(id, [sdkReply(1)]);
  hosts[0].fire([join(chatRoot, "hosts", id, "state.json")]);
  await until(() => seen(view).includes("Host reply 1"), BEAT_MS / 2);
  assert.equal(calls.filter(([kind, args]) => kind === "hc" && args[0] === "get").length, 1);
});

test("a pane reopened, or restored in a fresh mod copy, for a session whose start was taken starts no second host", async () => {
  const calls = chatMachine();
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const first = await open(split.props, await copyOf("pane-b"));
  await until(() => seen(first.view).includes("Host reply 1"));
  for (const Chat of [await copyOf("pane-b"), await copyOf("restored")]) {
    const { view } = await open(split.props, Chat);
    await until(() => seen(view).includes("Host reply 1"));
  }
  assert.deepEqual(hostRuns(calls), [split.props.session]);
});

test("two quick launches each hand their own start to their own pane", async () => {
  const calls = chatMachine();
  const one = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const two = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.notEqual(one.props.session, two.props.session);
  const second = await open(two.props, await copyOf("pane-c"));
  const first = await open(one.props, await copyOf("pane-d"));
  await until(() => seen(second.view).includes("Host reply 1") && seen(first.view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [two.props.session, one.props.session]);
});

test("a hand-off as old as the start window starts no host", async () => {
  const calls = chatMachine();
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const real = Date.now;
  Date.now = () => real() + START_MS;
  try {
    const { view } = await open(split.props, await copyOf("late"));
    await until(() => draw(view).includes("Session not found"));
  } finally {
    Date.now = real;
  }
  assert.deepEqual(hostRuns(calls), []);
});

test("a hand-off left in the shared value from before a restart starts no host in a restored pane", async () => {
  const calls = chatMachine();
  const id = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  store[START_KEY] = { [id]: { folder: "/work/demo", at: Date.now() - START_MS } };
  const { view } = await open({ session: id, machine: null }, await copyOf("after-restart"));
  await until(() => draw(view).includes("Session not found"));
  assert.deepEqual(hostRuns(calls), []);
});

test("a chat closed during the start wait attaches nothing once state.json appears", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  const reads = [];
  globalThis.host.readTextFile = async (path) => {
    reads.push(path);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  };
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view } = await open(split.props);
  await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "get"));
  await view.close();
  const closedAt = reads.length;
  const watched = watches.length;
  hostWrites(id, [sdkReply(1)]);
  await until(() => reads.slice(closedAt).some((path) => path.endsWith(`${id}/state.json`)), 5000);
  await settle();
  assert.deepEqual(reads.slice(closedAt).filter((path) => !path.endsWith(`${id}/state.json`)), []);
  assert.ok(!reads.some((path) => path.includes(`${id}/log/`)));
  assert.deepEqual(watches.slice(watched).filter((w) => w.dir !== join(chatRoot, "hosts")), [], "only the start wait watches, and nothing attaches");
  assert.ok(!calls.some(([kind, , args]) => kind === "exec" && args?.[1] === "tail"));
});

test("a chat closed during the start wait still kills a host that never writes state.json, at the deadline", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  try {
    const { view } = await open(split.props);
    await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "get"));
    await view.close();
    skew = 31000;
    await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"), 5000);
  } finally {
    Date.now = real;
  }
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), [["kill", "t35"]]);
});

test("a chat pane opened for a session this copy did not start attaches without hc run", async () => {
  const calls = chatMachine();
  const id = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  hostWrites(id, [sdkReply(7)]);
  const { view } = await open({ session: id, machine: null });
  await until(() => seen(view).includes("Host reply 7"));
  assert.ok(!calls.some(([kind]) => kind === "hc"));
});

test("a chat pane for a session with no host folder shows Session not found", async () => {
  chatMachine();
  const { view } = await open({ session: "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d", machine: null });
  await until(() => draw(view).includes("Session not found"));
});

test("a chat pane holds only the bounded window of a long log", async () => {
  chatMachine();
  const id = "1b7d4c3a-9e21-4d6f-8b8a-7c115f0c2a9e";
  hostWrites(id, Array.from({ length: WINDOW_ROWS + 50 }, (_, n) => [sdkPrompt(n), sdkReply(n)]).flat());
  const { view } = await open({ session: id, machine: null });
  await until(() => seen(view).includes(`Host reply ${WINDOW_ROWS + 49}`));
  const held = view.feed.turns().flatMap((turn) => turn.items);
  assert.ok(held.length <= WINDOW_ROWS);
  assert.ok(!held.some((item) => item.detail === "Host prompt 0"));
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

test("folded thinking, sub-agent, tool and message rows carry their Lucide icon, and other folded rows only the arrow", async () => {
  record("sessions", "t1", "sess-1", 10);
  const call = (uuid, id, name, input) => [assistant(uuid, [{ type: "tool_use", id, name, input }]), user(`r-${id}`, [{ type: "tool_result", tool_use_id: id, content: "ok" }])];
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Go"),
    assistant("a1", [{ type: "thinking", thinking: "", signature: "s" }]),
    assistant("a2", [{ type: "thinking", thinking: "Weigh the options.", signature: "s" }]),
    reply("a3", "I will look."),
    ...call("a4", "t1", "Bash", { command: "ls", description: "List files" }),
    ...call("a5", "t2", "mcp__memory__search", { query: "notes" }),
    ...call("a6", "t3", "Skill", { skill: "develop" }),
    ...call("a7", "t4", "SlashCommand", { command: "/review 42" }),
    ...call("a8", "t5", "Agent", { subagent_type: "writer", description: "Draft" }),
    ...call("a9", "t6", "SendMessage", { to: "lead", message: "Hi" }),
    user("p1", "<agent-message from=\"a2\">\nLinks look fine.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "a2", name: "checker", body: "Links look fine." } }),
    { type: "attachment", uuid: "h1", attachment: { type: "hook_success", hookName: "Stop", hookEvent: "Stop", toolUseID: "none", content: "", stdout: "ok" } },
    user("n1", "Note text", { isMeta: true }),
    user("n2", "<task-notification>\n<tool-use-id>gone</tool-use-id>\n<status>completed</status>\n<summary>Build done</summary>\n</task-notification>", { origin: { kind: "task-notification" } }),
    user("c1", "Summary of before", { isCompactSummary: true }),
  ]));
  const { view } = await open();
  draw(view);
  const drawn = globalThis.drawn;
  const before = (summary) => {
    const at = drawn.findIndex((text) => text.startsWith(summary));
    assert.ok(at > 1, summary);
    return drawn.slice(at - 2, at);
  };
  const icon = (name) => `svg:mods/agent-chat/${name}.svg`;
  assert.deepEqual(before("Thinking: Weigh the options."), ["▸", icon("brain")]);
  assert.deepEqual(before("Agent (writer): Draft"), ["▸", icon("bot")]);
  for (const summary of ["Bash: List files", "mcp__memory__search: notes", "Skill: develop", "SlashCommand: /review 42"]) assert.deepEqual(before(summary), ["▸", icon("wrench")], summary);
  assert.deepEqual(before("Message to lead: Hi"), ["▸", icon("message-square")]);
  assert.deepEqual(before("Message from checker"), ["▸", icon("message-square")]);
  for (const summary of ["I will look.", "Hook Stop", "Note text", "Build done", "Conversation compacted"]) assert.equal(before(summary)[1], "▸", summary);
  assert.ok(!drawn.includes("Thinking"));
  const controls = ["paperclip", "x", "arrow-up", "clock", "square"].map(icon);
  assert.equal(drawn.filter((text) => text.startsWith("svg:") && !controls.includes(text)).length, 8);
  assert.ok(!drawn.some((text) => /\p{Extended_Pictographic}/u.test(text)), "no emoji icon is drawn");
});

test("a running folded row draws its spinner on the left, between the arrow and the icon, and a failed row keeps its status on the right", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Go"),
    assistant("a1", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "make", description: "Build it" } }]),
    assistant("a2", [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "false", description: "Break it" } }]),
    user("r2", [{ type: "tool_result", tool_use_id: "t2", content: "boom", is_error: true }]),
    assistant("a3", [{ type: "tool_use", id: "t3", name: "Bash", input: { command: "true", description: "Pass it" } }]),
    user("r3", [{ type: "tool_result", tool_use_id: "t3", content: "ok" }]),
  ]));
  const { view } = await open();
  draw(view);
  const drawn = globalThis.drawn;
  const icon = "svg:mods/agent-chat/wrench.svg";
  const running = drawn.indexOf("Bash: Build it");
  assert.deepEqual(drawn.slice(running - 3, running + 2), ["▸", "spinner", icon, "Bash: Build it", "▸"]);
  const failed = drawn.indexOf("Bash: Break it");
  assert.deepEqual(drawn.slice(failed - 2, failed + 2), ["▸", icon, "Bash: Break it", "failed"]);
  const done = drawn.indexOf("Bash: Pass it");
  assert.deepEqual(drawn.slice(done - 2, done + 1), ["▸", icon, "Bash: Pass it"]);
  assert.equal(drawn.filter((text) => text === "spinner").length, 1);
});

function imaging() {
  const calls = [];
  const tail = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command === "tail") return tail(command, args, options);
    calls.push([command, ...args]);
    const last = args.at(-1);
    if (command === "stat") {
      if (!existsSync(last)) return { code: 1, stdout: "", stderr: "No such file" };
      const info = statSync(last);
      return { code: 0, stdout: `${info.isFile() ? "Regular File" : "Directory"}|${info.size}|${Math.floor(info.mtimeMs / 1000)}\n`, stderr: "" };
    }
    if (command === "ln") symlinkSync(args.at(-2), last);
    return { code: 0, stdout: "", stderr: "" };
  };
  return calls;
}

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w, h, tag = "") => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(w), ...u32(h), 8, 6, 0, 0, 0, ...Buffer.from(tag)]);
const pasted = (bytes) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from(bytes).toString("base64") } });
const images = () => join(h, ".config", "herdr-app", FOLDER);
const pictures = () => globalThis.drawn.filter((text) => text.startsWith("image:"));

test("an image pasted into a prompt is drawn from its transcript data, and a click shows it whole in the panel until the X or Esc closes it", async () => {
  const calls = imaging();
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([user("u1", [{ type: "text", text: "Why is this red? [Image #1]" }, pasted(png(40, 20))], { origin: { kind: "human" }, imagePasteIds: [1] })]));
  const { view, cx } = await open();
  const before = cx.notified;
  draw(view);
  assert.deepEqual(globalThis.markdown, [["md-u1:text", "Why is this red?"]]);
  assert.deepEqual(pictures(), []);
  assert.ok(globalThis.drawn.includes("[image]"));
  await settle();
  assert.ok(cx.notified > before);
  draw(view);
  const [shown] = pictures();
  assert.match(shown, new RegExp(`^image:${FOLDER}/[0-9a-f]{32}\\.svg$`));
  const wrapper = readFileSync(join(h, ".config", "herdr-app", shown.slice("image:".length)), "utf8");
  assert.match(wrapper, /width="40" height="20"/);
  assert.ok(wrapper.includes(`href="data:image/png;base64,${Buffer.from(png(40, 20)).toString("base64")}"`));
  assert.ok(globalThis.drawn.includes("Loading"), "a placeholder sits under the image until it draws");
  assert.ok(!globalThis.drawn.includes("[image]"));
  assert.ok(!globalThis.drawn.some((text) => text.includes("[Image #1]")));
  assert.ok(globalThis.styles.some(([id, k, value]) => id === "img-u1:text-0" && k === "size" && value === THUMB));
  assert.ok(!globalThis.drawn.includes("×"));
  const handler = (id) => globalThis.handlers.find(([k, , at]) => k === "on_click" && at === id)[1];
  const clicked = context();
  handler("img-u1:text-0")(null, clicked);
  assert.equal(clicked.stopped, 1);
  assert.ok(clicked.notified > 0);
  draw(view);
  assert.deepEqual(pictures(), [shown, shown], "the full view draws through the same wrapper");
  assert.ok(globalThis.drawn.includes("×"));
  assert.equal(globalThis.tree.filter(([parent]) => parent === "agent-chat").at(-1)[1], "viewer", "the full view covers the whole panel, above the rows and the dock");
  assert.ok(!globalThis.tree.some(([parent, kid]) => parent === "chat-wheel" && kid === "viewer"));
  assert.ok(globalThis.styles.some(([id, k]) => id === "viewer" && k === "inset_0"));
  assert.ok(globalThis.styles.some(([id, k]) => id === "agent-chat" && k === "relative"));
  const pressed = context();
  globalThis.handlers.find(([k, , at]) => k === "on_mouse_down" && at === "viewer")[1](null, pressed);
  assert.equal(pressed.stopped, 1, "a press on the full view never reaches the message box under it");
  handler("viewer-close")(null, context());
  draw(view);
  assert.deepEqual(pictures(), [shown]);
  assert.ok(!globalThis.drawn.includes("×"));
  handler("img-u1:text-0")(null, context());
  draw(view);
  assert.equal(pictures().length, 2);
  const esc = context();
  view.key({ key: "escape", modifiers: {} }, esc);
  assert.equal(esc.stopped, 1);
  draw(view);
  assert.deepEqual(pictures(), [shown]);
  assert.deepEqual(commands.filter(([name]) => name === "pane.focus"), [], "Esc closes the view before it would leave the panel");
  assert.deepEqual(readdirSync(images()), [shown.split("/").at(-1)], "only the wrapper, no copy");
  assert.ok(!calls.some(([command]) => command === "open"));
});

test("while the full view is open it takes every key, and a session switch or a refused image closes it", async () => {
  imaging();
  const shot = join(h, "shot.png");
  writeFileSync(shot, png(20, 10));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "One"), reply("a1", `![shot](${shot})`), prompt("u2", "Two")]));
  writeFileSync(transcript("sess-2"), jsonl([prompt("u9", "Other session")]));
  const { view, cx } = await open();
  draw(view);
  await settle();
  draw(view);
  const show = () => {
    globalThis.handlers.find(([k, , id]) => k === "on_click" && id === "img-a1:0#0")[1](null, context());
    draw(view);
    assert.equal(pictures().length, 2);
  };
  show();
  const selected = view.state.selected;
  for (const key of ["up", "k", "g", "enter", "i", "a", "end"]) {
    const keyed = context();
    view.key({ key, modifiers: {} }, keyed);
    assert.equal(keyed.stopped, 1, key);
  }
  assert.equal(view.state.selected, selected);
  assert.equal(globalThis.box.focused, 0);
  draw(view);
  assert.equal(pictures().length, 2, "the view is still open");
  record("sessions", "t1", "sess-2", 20);
  watches.find((w) => w.dir === bridge()).fire([join(bridge(), "sessions", "t1.json")]);
  await settle();
  draw(view);
  assert.deepEqual(pictures(), []);
  assert.ok(!globalThis.drawn.includes("×"));
  assert.equal(view.viewer, null);
  assert.ok(cx.notified > 0);
});

async function viewerOf(width, height) {
  imaging();
  const shot = join(h, "shot.png");
  writeFileSync(shot, png(width, height));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "One"), reply("a1", `![shot](${shot})`)]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  globalThis.handlers.find(([k, , id]) => k === "on_click" && id === "img-a1:0#0")[1](null, context());
  draw(view);
  return view;
}

const on = (kind, id) => globalThis.handlers.find(([k, , at]) => k === kind && at === id)?.[1];
const picked = (k) => globalThis.styles.filter(([id, name]) => id === null && name === k).map(([, , ...args]) => args);
const measureBox = (view, width, height) => {
  const cx = context();
  on("on_size_change", "viewer-image")({ width, height }, cx);
  draw(view);
  return cx;
};

test("a full view of an image larger than the panel zooms to full size on a click, scrolls by wheel and arrows, and fits again on a second click", async () => {
  const view = await viewerOf(2000, 1000);
  assert.equal(on("on_click", "viewer-image"), undefined, "no zoom before the box is measured");
  globalThis.host.settings = () => ({ zoom: 2 });
  const measured = measureBox(view, 800, 600);
  assert.equal(measured.notified, 1);
  assert.deepEqual(view.viewBox, { width: 400, height: 300 }, "the box is kept in script pixels");
  assert.equal(measureBox(view, 800, 600).notified, 0, "an unchanged size asks for no redraw");
  assert.ok(globalThis.drawn.includes("Click or Z for full size · Esc closes"));
  assert.deepEqual(picked("w"), [], "the fit image has no size of its own");
  const zoomIn = context();
  on("on_click", "viewer-image")(null, zoomIn);
  assert.equal(zoomIn.stopped, 1);
  assert.ok(zoomIn.notified > 0);
  draw(view);
  assert.deepEqual([picked("w"), picked("h"), picked("left"), picked("top")], [[[2000]], [[1000]], [[-800]], [[-350]]], "full size, centered");
  assert.ok(globalThis.styles.some(([id, k]) => id === "viewer-image" && k === "overflow_hidden"));
  assert.ok(globalThis.drawn.includes("Click or Z to fit · Scroll or arrows to move · Esc closes"));
  for (const key of ["right", "down"]) view.key({ key, modifiers: {} }, context());
  draw(view);
  assert.deepEqual([picked("left"), picked("top")], [[[-840]], [[-390]]]);
  const wheel = context();
  on("on_scroll_wheel", "viewer")({ delta: { x: 100, y: -2000 } }, wheel);
  assert.equal(wheel.stopped, 1, "the chat behind does not see the wheel");
  draw(view);
  assert.deepEqual([picked("left"), picked("top")], [[[-790]], [[-700]]], "the wheel moves in script pixels and stops at the bottom edge");
  for (const key of ["left", "up"]) view.key({ key, modifiers: {} }, context());
  draw(view);
  assert.deepEqual([picked("left"), picked("top")], [[[-750]], [[-660]]]);
  on("on_click", "viewer-image")(null, context());
  draw(view);
  assert.deepEqual(picked("w"), [], "a second click fits it again");
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  view.key({ key: "down", modifiers: {} }, context());
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 }, "the arrows do not move a fit image");
});

test("Z toggles zoom like the click, and Esc closes a zoomed view and starts the next one fit", async () => {
  const view = await viewerOf(2000, 1000);
  measureBox(view, 400, 300);
  const zed = context();
  view.key({ key: "z", modifiers: {} }, zed);
  assert.equal(zed.stopped, 1);
  draw(view);
  assert.deepEqual(picked("w"), [[2000]]);
  view.key({ key: "z", modifiers: {} }, context());
  draw(view);
  assert.deepEqual(picked("w"), []);
  view.key({ key: "space", modifiers: {} }, context());
  assert.equal(view.view.zoomed, true);
  const esc = context();
  view.key({ key: "escape", modifiers: {} }, esc);
  assert.equal(esc.stopped, 1);
  assert.equal(view.viewer, null);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  draw(view);
  assert.deepEqual(pictures().length, 1, "only the thumbnail is left");
  globalThis.handlers.find(([k, , id]) => k === "on_click" && id === "img-a1:0#0")[1](null, context());
  draw(view);
  assert.deepEqual(picked("w"), [], "the view opens fit");
  assert.ok(globalThis.drawn.includes("Click or Z for full size · Esc closes"));
});

test("a full view of an image that already fits offers no zoom, and its keys and wheel do nothing", async () => {
  const view = await viewerOf(20, 10);
  measureBox(view, 400, 300);
  assert.equal(on("on_click", "viewer-image"), undefined);
  assert.ok(globalThis.drawn.includes("Esc closes"));
  assert.ok(!globalThis.drawn.some((text) => text.includes("Z ")));
  assert.equal(view.stick.pinned, true);
  const wheel = context();
  on("on_scroll_wheel", "viewer")({ delta: { x: 0, y: 50 } }, wheel);
  assert.equal(wheel.stopped, 1, "the chat behind does not see the wheel");
  assert.equal(view.stick.pinned, true, "the chat keeps following new messages");
  for (const key of ["z", "space", "down", "right"]) {
    const keyed = context();
    view.key({ key, modifiers: {} }, keyed);
    assert.equal(keyed.stopped, 1, key);
  }
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  draw(view);
  assert.deepEqual(picked("w"), []);
  assert.equal(pictures().length, 2, "the view is still open");
});

test("a zoomed view whose box grows past the image draws it fit again", async () => {
  const view = await viewerOf(2000, 1000);
  measureBox(view, 400, 300);
  view.key({ key: "z", modifiers: {} }, context());
  measureBox(view, 2400, 1200);
  assert.deepEqual(picked("w"), []);
  assert.ok(globalThis.drawn.includes("Esc closes"));
  assert.equal(on("on_click", "viewer-image"), undefined);
});

test("a wheel over a fit view of a zoomable image is stopped, leaves the chat following, and does not zoom or move", async () => {
  const view = await viewerOf(2000, 1000);
  measureBox(view, 400, 300);
  assert.equal(view.stick.pinned, true);
  const wheel = context();
  on("on_scroll_wheel", "viewer")({ delta: { x: 0, y: 50 } }, wheel);
  assert.equal(wheel.stopped, 1);
  assert.equal(view.stick.pinned, true);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
});

test("a box change clamps a zoomed view at once, and a box the image fits resets it to fit for good", async () => {
  const view = await viewerOf(2000, 1000);
  measureBox(view, 400, 300);
  view.key({ key: "z", modifiers: {} }, context());
  on("on_scroll_wheel", "viewer")({ delta: { x: -5000, y: -5000 } }, context());
  assert.deepEqual(view.view, { zoomed: true, x: 1600, y: 700 });
  measureBox(view, 1000, 500);
  assert.deepEqual(view.view, { zoomed: true, x: 1000, y: 500 }, "the offset is clamped to the larger box");
  view.key({ key: "left", modifiers: {} }, context());
  draw(view);
  assert.deepEqual(picked("left"), [[-960]], "the first left press moves the image");
  measureBox(view, 2400, 1200);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  measureBox(view, 400, 300);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 }, "a smaller box again does not zoom by itself");
  assert.deepEqual(picked("w"), []);
});

test("a full view whose image size is unknown offers no zoom", async () => {
  const view = await viewerOf(2000, 1000);
  view.previews.size = () => null;
  measureBox(view, 400, 300);
  assert.equal(on("on_click", "viewer-image"), undefined);
  assert.ok(globalThis.drawn.includes("Esc closes"));
  assert.ok(!globalThis.drawn.some((text) => text.includes("Z ")));
  view.key({ key: "z", modifiers: {} }, context());
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  const wheel = context();
  on("on_scroll_wheel", "viewer")({ delta: { x: 0, y: 50 } }, wheel);
  assert.equal(wheel.stopped, 1);
  assert.equal(view.stick.pinned, true);
});

test("the X button closes a zoomed view and resets its zoom", async () => {
  const view = await viewerOf(2000, 1000);
  measureBox(view, 400, 300);
  view.key({ key: "z", modifiers: {} }, context());
  assert.equal(view.view.zoomed, true);
  on("on_click", "viewer-close")(null, context());
  assert.equal(view.viewer, null);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
});

test("a full view whose image is refused at a recheck closes, resets its zoom and gives the focus back", async () => {
  imaging();
  const shot = join(h, "shot.png");
  writeFileSync(shot, png(2000, 1000));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "One"), reply("a1", `![shot](${shot})`)]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  globalThis.handlers.find(([k, , id]) => k === "on_click" && id === "img-a1:0#0")[1](null, context());
  draw(view);
  measureBox(view, 400, 300);
  view.key({ key: "z", modifiers: {} }, context());
  assert.equal(view.view.zoomed, true);
  view.h.focused = false;
  writeFileSync(shot, png(60000, 60000, "grown"));
  view.previews.shown(shot);
  const realNow = Date.now;
  Date.now = () => realNow() + 60000;
  try {
    view.previews.shown(shot);
    await settle();
  } finally {
    Date.now = realNow;
  }
  draw(view);
  assert.equal(view.viewer, null);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  assert.ok(!globalThis.drawn.includes("×"));
  assert.equal(view.h.is_focused(), true);
});

test("a pasted image or a tool's image is drawn as it is, with no size or SVG check", async () => {
  imaging();
  record("sessions", "t1", "sess-1", 10);
  const unsafe = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60000" height="60000"><image href="/Users/me/secret.png"/></svg>');
  writeFileSync(transcript(), jsonl([
    user("u1", [{ type: "text", text: "Huge" }, pasted(png(60000, 60000))], { origin: { kind: "human" } }),
    user("u2", [{ type: "text", text: "Vector" }, { type: "image", source: { type: "base64", media_type: "image/svg+xml", data: unsafe.toString("base64") } }], { origin: { kind: "human" } }),
    user("u3", [{ type: "text", text: "Odd" }, { type: "image", source: { type: "base64", media_type: "image/webp", data: Buffer.from("not a header").toString("base64") } }], { origin: { kind: "human" } }),
  ]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  assert.equal(pictures().length, 3);
  const wrappers = pictures().map((rel) => readFileSync(join(h, ".config", "herdr-app", rel.slice("image:".length)), "utf8"));
  assert.match(wrappers[0], /width="4096" height="4096"/);
  assert.match(wrappers[1], /href="data:image\/svg\+xml;base64,/);
  assert.match(wrappers[2], /width="1024" height="1024".*href="data:image\/webp;base64,/);
});

test("a Markdown image of a readable local file is drawn through a link to it, and a remote, missing, unsafe or oversized one stays text", async () => {
  const calls = imaging();
  const shot = join(h, "Shot 1\u202fAM.png");
  const logo = join(h, "logo.svg");
  const peek = join(h, "peek.svg");
  const bomb = join(h, "bomb.png");
  writeFileSync(shot, png(1970, 220));
  writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32"/></svg>');
  writeFileSync(peek, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><image href="/Volumes/share/x.png"/></svg>');
  writeFileSync(bomb, png(60000, 60000));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Show it"), reply("a1", `Here it is:\n![shot](<${shot}>)\n![remote](https://tracker.test/p.png)\n![gone](${join(h, "gone.png")})\n![logo](${logo})\n![peek](${peek})\n![bomb](${bomb})\nDone.`)]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  assert.equal(pictures().length, 2);
  assert.deepEqual(globalThis.markdown.slice(1), [
    ["md-a1:0", "Here it is:"],
    ["md-a1:0#2", "!\\[remote](https://tracker.test/p.png)"],
    ["md-a1:0#3", `!\\[gone](${join(h, "gone.png")})`],
    ["md-a1:0#5", `!\\[peek](${peek})`],
    ["md-a1:0#6", `!\\[bomb](${bomb})`],
    ["md-a1:0#7", "Done."],
  ]);
  assert.ok(!calls.some((call) => call.some((arg) => String(arg).includes("tracker.test"))));
  const links = readdirSync(images()).map((name) => join(images(), name));
  assert.equal(links.length, 2);
  for (const link of links) assert.ok(lstatSync(link).isSymbolicLink(), link);
  assert.deepEqual(links.map((link) => readlinkSync(link)).sort(), [logo, shot].sort());
  const logoLink = pictures().find((rel) => rel.endsWith(".svg"));
  globalThis.handlers.find(([k, , id]) => k === "on_click" && id === "img-a1:0#4")[1](null, context());
  draw(view);
  assert.equal(pictures().filter((rel) => rel === logoLink).length, 2, "the full view draws through the same link");
  assert.ok(!calls.some(([command]) => command === "open"));
});

test("a relative Markdown image path is resolved against the reply's working folder and checked like any other", async () => {
  imaging();
  mkdirSync(join(h, "docs"));
  writeFileSync(join(h, "docs", "shot.png"), png(30, 20));
  writeFileSync(join(h, "docs", "bomb.png"), png(60000, 60000));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Show it"),
    assistant("a1", [{ type: "text", text: "![a](docs/shot.png)\n![b](./docs/../docs/shot.png)\n![c](docs/bomb.png)\n![d](docs/none.png)" }], { cwd: h }),
    assistant("a2", [{ type: "text", text: "![e](docs/shot.png)" }], { cwd: "" }),
  ]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  assert.equal(new Set(pictures()).size, 1);
  assert.equal(pictures().length, 2);
  assert.deepEqual(readdirSync(images()).map((name) => readlinkSync(join(images(), name))), [join(h, "docs", "shot.png")]);
  assert.deepEqual(globalThis.markdown.slice(1).map(([, md]) => md), ["!\\[c](docs/bomb.png)", "!\\[d](docs/none.png)", "!\\[e](docs/shot.png)"]);
});

test("only the newest images in the shown rows get thumbnails, and an opened folded row shares that budget", async () => {
  const calls = imaging();
  record("sessions", "t1", "sess-1", 10);
  const shots = Array.from({ length: PREVIEWS + 3 }, (_, i) => {
    const path = join(h, `shot-${i}.png`);
    writeFileSync(path, png(10 + i, 10));
    return reply(`r${i}`, `Shot ${i}\n![shot ${i}](${path})`);
  });
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Show them"),
    user("u2", [{ type: "text", text: "Pasted" }, pasted(png(5, 5, "pasted"))], { origin: { kind: "human" } }),
    ...shots,
    prompt("u3", "Read the tool shot"),
    assistant("t-a", [{ type: "tool_use", id: "t-shot", name: "Read", input: { file_path: join(h, "tool.png") } }]),
    user("t-r", [{ type: "tool_result", tool_use_id: "t-shot", content: [pasted(png(7, 7, "tool"))] }]),
  ]));
  const { view } = await open();
  const slots = () => globalThis.drawn.filter((text) => text === "[image]" || text.startsWith("image:")).map((text) => (text === "[image]" ? "text" : "thumb"));
  const escaped = () => globalThis.markdown.filter(([, md]) => md.startsWith("!\\[shot")).map(([, md]) => md);
  draw(view);
  await settle();
  draw(view);
  assert.deepEqual(slots(), ["text", ...Array(PREVIEWS).fill("thumb")], "a closed folded row spends nothing");
  assert.deepEqual(escaped(), [0, 1, 2].map((i) => `!\\[shot ${i}](${join(h, `shot-${i}.png`)})`));
  view.state = { ...view.state, open: new Map([["t-shot", "open"]]) };
  view.rebuild();
  draw(view);
  await settle();
  draw(view);
  assert.deepEqual(slots(), ["text", ...Array(PREVIEWS).fill("thumb")]);
  assert.deepEqual(escaped(), [0, 1, 2, 3].map((i) => `!\\[shot ${i}](${join(h, `shot-${i}.png`)})`));
  assert.ok(globalThis.drawn.lastIndexOf("Read: " + join(h, "tool.png")) < globalThis.drawn.findLastIndex((text) => text.startsWith("image:")));
  assert.equal(new Set(pictures()).size, PREVIEWS);
  assert.equal(calls.filter(([command]) => command === "ln").length, PREVIEWS);
  assert.equal(readdirSync(images()).filter((name) => name.endsWith(".svg")).length, 1, "the tool image is drawn from its wrapper");
});

test("during a check, a pasted image and a local Markdown image draw no thumbnail and run no command", async () => {
  globalThis.host.checking = () => true;
  const calls = imaging();
  const shot = join(h, "shot.png");
  writeFileSync(shot, png(10, 10));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([user("u1", [{ type: "text", text: "Pasted" }, pasted(png(10, 10))], { origin: { kind: "human" } }), reply("a1", `![shot](${shot})`)]));
  const { view } = await open();
  await view.locate(context());
  for (let i = 0; i < 2; i += 1) {
    draw(view);
    await settle();
  }
  assert.ok(globalThis.markdown.some(([, md]) => md === `!\\[shot](${shot})`));
  assert.ok(globalThis.drawn.includes("[image]"));
  assert.deepEqual(pictures(), []);
  assert.deepEqual(calls, []);
  assert.ok(!existsSync(images()));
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
  globalThis.scroll.at = { y: 400, view: 100, content: 500 };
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

const at = (y, view, content) => { globalThis.scroll.at = { y, view, content }; };
const prompts = (from, to) => Array.from({ length: to - from }, (_, i) => prompt(`u${from + i}`, `Prompt ${from + i}`));
const grow = async (entries) => {
  appendFileSync(transcript(), jsonl(entries));
  watches.filter((w) => w.dir === project() && !w.cancelled).at(-1).fire([transcript()]);
  await settle();
};
const endOf = (view) => view.list.length - windowStart(view.list.length, view.state.shown) + (windowStart(view.list.length, view.state.shown) > 0 ? 1 : 0);
const handler = (kind, id) => globalThis.handlers.find(([k, , at]) => k === kind && at === id)[1];

test("a fresh copy, as a mod reload starts, lands on the newest content with no input and asks for the end again while its layout grows", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "One"), reply("a2", "Two")]));
  const { view, cx } = await open();
  draw(view);
  assert.deepEqual(scrolled, [3]);
  at(400, 100, 900);
  const before = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, before + 1);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [3]);
  at(800, 100, 900);
  const still = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, still);
});

test("while the view follows, new content keeps the bottom in view, also when the 150-row window moves on", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(prompts(0, WINDOW + 5)));
  const { view } = await open();
  draw(view);
  assert.deepEqual(scrolled, [WINDOW + 1]);
  assert.equal(globalThis.markdown[0][0], "md-u5:0");
  at(4000, 100, 4100);
  draw(view);
  at(4000, 100, 4300);
  await grow(prompts(WINDOW + 5, WINDOW + 8));
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [WINDOW + 1]);
  assert.equal(globalThis.markdown[0][0], "md-u8:0");
  assert.equal(view.state.selected, `u${WINDOW + 7}:0`);
});

test("a wheel turn up stops the follow, so new content and an opened fold move nothing, and a wheel turn back down to the end follows again", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([...prompts(0, WINDOW + 5), assistant("th", [{ type: "thinking", thinking: "Hmm.", signature: "s" }])]));
  const { view, cx } = await open();
  at(4000, 100, 4100);
  draw(view);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(4000, 100, 4300);
  await grow(prompts(WINDOW + 5, WINDOW + 8));
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  assert.equal(globalThis.markdown[0][0], "md-u6:0");
  assert.equal(view.state.selected, "th:0");
  view.click("th:0", cx);
  scrolled = [];
  draw(view);
  assert.equal(globalThis.markdown[0][0], "md-u6:0");
  assert.deepEqual(scrolled, [view.list.findIndex((row) => row.key === "th:0") - 6 + 1]);
  assert.ok(view.state.shown > WINDOW, "the held window has grown");
  at(4300, 100, 4500);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: -30 } }, cx);
  assert.equal(view.stick.pinned, false, "a wheel turn down short of the end does not follow");
  at(4400, 100, 4500);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: -30 } }, cx);
  assert.equal(view.stick.pinned, true, "a wheel turn down to the end follows at once");
  assert.equal(windowStart(view.list.length, view.state.shown), view.list.length - WINDOW);
  await grow(prompts(WINDOW + 8, WINDOW + 9));
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [WINDOW + 1]);
});

test("the Latest button resumes the follow and shrinks a held window back to 150 rows", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(prompts(0, WINDOW + 5)));
  const { view, cx } = await open();
  at(4000, 100, 4100);
  draw(view);
  at(3000, 100, 4100);
  await grow(prompts(WINDOW + 5, WINDOW + 25));
  draw(view);
  assert.equal(windowStart(view.list.length, view.state.shown), 5);
  store["agent-chat.latest"] = { pane: "chat1", at: 1 };
  scrolled = [];
  draw(view);
  assert.equal(windowStart(view.list.length, view.state.shown), view.list.length - WINDOW);
  assert.deepEqual(scrolled, [WINDOW + 1]);
});

test("a session switch follows the new session's end, even after a scroll up in the old one", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript("sess-1"), jsonl([prompt("u1", "Start"), reply("a1", "One"), reply("a2", "Two")]));
  writeFileSync(transcript("sess-2"), jsonl([prompt("v1", "After clear"), reply("b1", "Fresh")]));
  const { view, cx } = await open();
  at(400, 100, 500);
  draw(view);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(200, 100, 500);
  draw(view);
  assert.equal(view.stick.pinned, false);
  record("sessions", "t1", "sess-2", 20);
  watches.find((w) => w.dir === bridge()).fire([join(bridge(), "sessions", "t1.json")]);
  await settle();
  scrolled = [];
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["After clear", "Fresh"]);
  assert.deepEqual(scrolled, [2]);
});

test("the follow takes a fresh sample once its end request has run, so a small move up right after new content stops it with no wheel event", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(prompts(0, 3)));
  const { view, cx } = await open();
  const gates = [];
  const sleep = cx.sleep;
  cx.sleep = (ms) => (ms === 120 ? new Promise((r) => gates.push(r)) : sleep(ms));
  at(400, 100, 500);
  draw(view);
  await grow(prompts(3, 6));
  draw(view);
  at(700, 100, 800);
  assert.ok(gates.length > 0, "the sync asked for a fresh sample");
  for (const open of gates.splice(0)) open();
  await settle();
  at(690, 100, 800);
  await grow(prompts(6, 7));
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  assert.equal(view.stick.pinned, false);
});

test("scrolling up another way, by the scroll bar or a key that reveals an earlier row, stops the follow, and the Latest button, G or End resumes it", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "One"), reply("a2", "Two")]));
  const { view, cx } = await open();
  at(400, 100, 500);
  draw(view);
  at(200, 100, 500);
  await grow([reply("a3", "Three")]);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  store["agent-chat.latest"] = { pane: "chat1", at: 1 };
  draw(view);
  assert.deepEqual(scrolled, [4]);
  at(400, 100, 500);
  draw(view);
  scrolled = [];
  view.key({ key: "k", modifiers: {} }, cx);
  draw(view);
  assert.deepEqual(scrolled, [2]);
  await grow([reply("a4", "Four")]);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [5], "a selected row still in view keeps the follow");
  at(500, 100, 600);
  draw(view);
  view.key({ key: "g", modifiers: {} }, cx);
  draw(view);
  at(0, 100, 600);
  await grow([reply("a5", "Five")]);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  for (const [key, modifiers] of [["g", { shift: true }], ["end", {}]]) {
    at(0, 100, 700);
    draw(view);
    view.key({ key: "home", modifiers: {} }, cx);
    draw(view);
    view.key({ key, modifiers }, cx);
    scrolled = [];
    draw(view);
    assert.deepEqual(scrolled, [6], key);
  }
});

test("the end check re-draws nothing while the panel has no rows to follow", async () => {
  record("sessions", "t1", "sess-1", 10);
  const { view, cx } = await open();
  at(0, 100, 900);
  draw(view);
  const before = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, before);
});

test("the Show earlier button stops the follow, so the earlier rows stay in view", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(prompts(0, WINDOW + 5)));
  const { view, cx } = await open();
  at(0, 100, 4100);
  draw(view);
  handler("on_click", "chat-earlier")({}, cx);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  assert.equal(globalThis.markdown[0][0], "md-u0:0");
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
  press("q");
  press("c", { control: true });
  assert.equal(cx.stopped, 6);
});

test("a row click opens and closes the row", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "thinking", thinking: "Hmm.", signature: "s" }]), reply("a2", "Done.")]));
  const { view, cx } = await open();
  view.click("a1:0", cx);
  assert.deepEqual([view.state.selected, view.state.open.get("a1:0")], ["a1:0", "open"]);
  view.click("a1:0", cx);
  assert.equal(view.state.open.has("a1:0"), false);
});

test("the panel draws no header row of its own: the pane header carries the label, Latest and the switch", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), reply("a1", "Done.")]));
  const { view } = await open();
  const lines = draw(view).split("\n");
  for (const word of ["Latest", "Terminal", "Chat · t1", "Chat"]) assert.ok(!lines.includes(word), word);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-header"));
  assert.ok(globalThis.markdown.some(([, text]) => text === "Done."));
});

test("Latest in the pane header jumps this panel to the end, once per press, and never another pane's panel", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "One"), reply("a2", "Two")]));
  store["agent-chat.latest"] = { pane: "chat1", at: 5 };
  const { view } = await open();
  view.state = { ...view.state, selected: "u1:0", follow: false };
  draw(view);
  assert.deepEqual([view.state.selected, view.state.follow], ["u1:0", false], "a press made before the panel opened is not replayed");
  store["agent-chat.latest"] = { pane: "chat-other", at: 6 };
  draw(view);
  assert.deepEqual([view.state.selected, view.state.follow], ["u1:0", false]);
  store["agent-chat.latest"] = { pane: "chat1", at: "6" };
  draw(view);
  assert.equal(view.state.follow, false, "a press with no number for its time is ignored");
  store["agent-chat.latest"] = { pane: "chat1", at: 7 };
  draw(view);
  assert.deepEqual([view.state.selected, view.state.follow], ["a2:0", true]);
  view.state = { ...view.state, selected: "u1:0", follow: false };
  draw(view);
  assert.deepEqual([view.state.selected, view.state.follow], ["u1:0", false], "the same press does not jump twice");
});

test("a zoomed and focused chat pane takes the keyboard once, and again after the next zoom", async () => {
  const { view, cx } = await open();
  const zoom = (on, focused = on) => { livePanes = livePanes.map((p) => (p.pane === "chat1" ? { ...p, zoomed: on, focused } : p)); };
  const tick = () => cx.timers[250](cx);
  tick();
  assert.equal(view.h.is_focused(), false, "a pane that is not zoomed is left alone");
  zoom(true, false);
  tick();
  assert.equal(view.h.is_focused(), false, "a zoomed pane without the tab's focus is left alone");
  zoom(true);
  tick();
  assert.equal(view.h.is_focused(), true);
  view.h.focused = false;
  tick();
  assert.equal(view.h.is_focused(), false, "a later move of the keyboard away is kept");
  zoom(false);
  tick();
  zoom(true);
  view.composing = true;
  tick();
  assert.equal(view.h.is_focused(), false, "the message box keeps the keyboard");
  view.composing = false;
  zoom(false);
  tick();
  zoom(true);
  tick();
  assert.equal(view.h.is_focused(), true);
});

test("a long session shows its last rows first and an earlier button that grows the window", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(Array.from({ length: 200 }, (_, i) => prompt(`u${i}`, `Prompt ${i}`))));
  const { view, cx } = await open();
  const text = draw(view);
  assert.equal(globalThis.markdown.length, 150);
  assert.equal(globalThis.markdown[0][1], "Prompt 50");
  assert.match(text, /Show 50 earlier/);
  at(0, 100, 4100);
  const earlier = globalThis.handlers.filter(([kind]) => kind === "on_click")[0][1];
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
  assert.match(draw(view), /Waiting for this terminal's Claude Code session/);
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
  const bounded = draw(view);
  assert.doesNotMatch(bounded, /y{4001}/);
  assert.match(bounded, /Show all, 26001 more characters \(m\)/);
  const clickOf = (id) => globalThis.handlers.find(([kind, , at]) => kind === "on_click" && at === id)[1];
  dispatch([clickOf("more-t-big"), clickOf("row-t-big")], cx);
  assert.equal(view.state.open.get("t-big"), "all");
  assert.match(draw(view), /y{30000}/);
});

test("a command's entry shows its output and error output under it, clipped with a Show all link, and a command with no output says so", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    user("c1", "<bash-input>make</bash-input>"),
    user("c2", `<bash-stdout>${"z".repeat(5000)}</bash-stdout><bash-stderr>\u001b[31mfatal: denied\u001b[0m</bash-stderr>`),
    user("c3", "<command-name>/plugin</command-name>\n<command-message>plugin</command-message>\n<command-args></command-args>"),
    user("c4", "<local-command-stdout>(no content)</local-command-stdout>"),
  ]));
  const { view, cx } = await open();
  const clipped = draw(view);
  assert.doesNotMatch(clipped, /z{5000}/);
  assert.doesNotMatch(clipped, /\u001b|<bash-|<local-command-|fatal: denied/);
  assert.ok(clipped.split("\n").includes("Output") && clipped.includes("No output"));
  assert.match(clipped, /Show all, \d+ more characters \(m\)/);
  const clickOf = (id) => globalThis.handlers.find(([kind, , at]) => kind === "on_click" && at === id)[1];
  dispatch([clickOf("output-more-c1:0"), clickOf("row-c1:0")], cx);
  assert.equal(view.state.open.get("c1:0"), "all");
  const all = draw(view);
  assert.match(all, /z{5000}/);
  assert.ok(all.split("\n").includes("Error output") && all.split("\n").includes("fatal: denied"));
  assert.doesNotMatch(all, /Show all/);
});

test("an open tool row shows its call in readable form, and v or a click switches it to JSON in a code block and back", async () => {
  record("sessions", "t1", "sess-1", 10);
  const input = { command: "git status --short", description: "Show working tree status" };
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "tool_use", id: "t-git", name: "Bash", input }]), user("r1", [{ type: "tool_result", tool_use_id: "t-git", content: "M README.md" }])]));
  const { view, cx } = await open();
  const json = () => globalThis.markdown.filter(([id]) => id.startsWith("detail-md-t-git")).map(([, text]) => text).filter((text) => text.startsWith("```json"));
  const closed = draw(view);
  assert.ok(!closed.includes("Command") && !closed.includes("JSON (v)"), "a folded row stays closed");
  view.click("t-git", cx);
  let drawn = draw(view).split("\n");
  for (const text of ["Command", "git status --short", "Output", "M README.md", "JSON (v)"]) assert.ok(drawn.includes(text), text);
  assert.deepEqual(json(), []);
  assert.ok(!drawn.some((text) => text.includes("\"command\"")));
  const before = cx.notified;
  view.key({ key: "v", modifiers: {} }, cx);
  assert.equal(cx.notified, before + 1);
  drawn = draw(view).split("\n");
  assert.deepEqual(json(), [`\`\`\`json\n${JSON.stringify({ input, result: "M README.md" }, null, 2)}\n\`\`\``]);
  assert.ok(drawn.includes("Readable view (v)") && !drawn.includes("Command"));
  view.click("t-git", cx);
  view.click("t-git", cx);
  draw(view);
  assert.equal(json().length, 1, "the row keeps its JSON view after it closes and opens again");
  const clickOf = (id) => globalThis.handlers.find(([kind, , at]) => kind === "on_click" && at === id)[1];
  dispatch([clickOf("raw-t-git"), clickOf("row-t-git")], cx);
  assert.equal(view.state.open.get("t-git"), "open", "the switch's click stays on the switch");
  drawn = draw(view).split("\n");
  assert.deepEqual(json(), []);
  assert.ok(drawn.includes("Command") && drawn.includes("JSON (v)"));
});

test("the JSON view of a long result is capped until m shows all of it", async () => {
  record("sessions", "t1", "sess-1", 10);
  const output = Array.from({ length: 1000 }, (_, i) => `row ${i}`).join("\n");
  writeFileSync(transcript(), jsonl([prompt("u1", "Go"), assistant("a1", [{ type: "tool_use", id: "t-long", name: "Bash", input: { command: "seq" } }]), user("r1", [{ type: "tool_result", tool_use_id: "t-long", content: output }])]));
  const { view, cx } = await open();
  const full = `\`\`\`json\n${JSON.stringify({ input: { command: "seq" }, result: output }, null, 2)}\n\`\`\``;
  const json = () => globalThis.markdown.map(([, text]) => text).find((text) => text.startsWith("```json"));
  view.click("t-long", cx);
  view.key({ key: "v", modifiers: {} }, cx);
  const capped = draw(view);
  assert.ok(json().length < full.length && full.startsWith(json().slice(0, -4)), "the capped JSON is the start of the full JSON");
  assert.match(capped, /Show all, \d+ more characters \(m\)/);
  view.key({ key: "m", modifiers: {} }, cx);
  assert.doesNotMatch(draw(view), /Show all/);
  assert.equal(json(), full);
});

test("a sub-agent's result renders inert, and a tool image keeps its thumbnail in both views", async () => {
  imaging();
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Go"),
    assistant("a1", [{ type: "tool_use", id: "ag-1", name: "Agent", input: { subagent_type: "watson", description: "Check", prompt: "Check it." } }]),
    user("r1", [{ type: "tool_result", tool_use_id: "ag-1", content: [{ type: "text", text: "Done ![x](https://example.com/x.png) <img src=\"https://example.com/y.png\">" }] }]),
    assistant("a2", [{ type: "tool_use", id: "t-shot", name: "Read", input: { file_path: join(h, "tool.png") } }]),
    user("r2", [{ type: "tool_result", tool_use_id: "t-shot", content: [pasted(png(7, 7, "tool"))] }]),
  ]));
  const { view, cx } = await open();
  view.click("ag-1", cx);
  draw(view);
  const result = globalThis.markdown.find(([, text]) => text.startsWith("Done"));
  assert.equal(result[1], "Done !\\[x](https://example.com/x.png) <img src=\"https://example.com/y.png\">");
  assert.ok(globalThis.drawn.includes("watson") && globalThis.markdown.some(([, text]) => text === "Check it."));
  view.click("t-shot", cx);
  draw(view);
  await settle();
  draw(view);
  assert.equal(pictures().length, 1);
  view.key({ key: "v", modifiers: {} }, cx);
  draw(view);
  assert.equal(pictures().length, 1);
  assert.ok(globalThis.markdown.some(([, text]) => text.startsWith("```json") && text.includes("<4")), "the JSON view leaves the image data out");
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
const beatDir = (terminal = "t1") => join(bridge(), "panels", terminal);

function asks(id, terminal = "t1", questions = [pickQ]) {
  mkdirSync(join(bridge(), "questions"), { recursive: true });
  writeFileSync(questionPath(id), JSON.stringify({ protocol: 1, id, terminal, session_id: "sess-1", asked_at: Date.now(), questions }));
}

const beatsOf = (terminal = "t1") => (existsSync(beatDir(terminal)) ? readdirSync(beatDir(terminal)).map((n) => JSON.parse(readFileSync(join(beatDir(terminal), n), "utf8"))) : []);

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
  asks("toolu_1", "t1", [pickQ]);
  asks("toolu_9", "t2", [otherQ]);
  const { view } = await open();
  const text = draw(view);
  for (const part of ["Claude asks", "Framework", "Which framework?", "Choose one", "React", "A component library with a large ecosystem", "Vue", "A progressive framework", "<template>\n  <App />\n</template>", "Type your own answer", "Send answer", "Cancel question", "Answer in terminal"]) assert.ok(text.includes(part), part);
  assert.equal(text.split("\n").filter((line) => line === "○").length, 2);
  assert.ok(!text.includes("Deploy where?") && !text.includes("✔ Submit") && !text.includes("Review your answers"));
  assert.match(text, /Waiting for this terminal's Claude Code session/);
});

test("a card with several questions shows a tab row and one question at a time, and the arrows and the tabs move between them", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  let text = draw(view).split("\n");
  for (const part of ["Claude asks 2 questions", "☐ Framework", "☐ Checks", "✔ Submit", "Which framework?", "Choose one", "React", "Vue", "Type your own answer", "Cancel question", "Answer in terminal"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("Which checks?") && !text.includes("Send answer") && !text.includes("Next"));
  assert.match(text.join("\n"), /←/);
  press(view, cx, "right");
  text = draw(view).split("\n");
  for (const part of ["Which checks?", "Choose any", "Lint", "Style rules", "Tests", "Unit tests", "Next"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("Which framework?"));
  assert.equal(text.filter((line) => line === "☐").length, 3);
  press(view, cx, "right");
  text = draw(view).split("\n");
  for (const part of ["Review your answers", "● Which framework?", "● Which checks?", "1. Submit answers", "2. Cancel", "Answer in terminal"]) assert.ok(text.includes(part), part);
  assert.equal(text.filter((line) => line === "→ Not answered yet").length, 2);
  assert.ok(!text.includes("Cancel question") && !text.includes("Choose any"));
  press(view, cx, "left");
  assert.equal(view.answers.get("toolu_1").tab, 1);
  draw(view);
  clickOn("card-toolu_1-tab-0", cx);
  assert.deepEqual([view.answers.get("toolu_1").tab, view.zone], [0, "card"]);
  assert.ok(draw(view).split("\n").includes("Which framework?"));
  clickOn("card-toolu_1-tab-2", cx);
  assert.ok(draw(view).split("\n").includes("Review your answers"));
});

test("left and right pass through on a one-question card, and leave its state alone", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  assert.deepEqual([cx.stopped, view.zone, view.answers.get("toolu_1").cursor], [1, "card", 1]);
  const before = { ...view.answers.get("toolu_1") };
  const stopped = cx.stopped;
  press(view, cx, "left");
  press(view, cx, "right");
  assert.equal(cx.stopped, stopped);
  assert.deepEqual(view.answers.get("toolu_1"), before);
});

test("the key hint names ←/→ only for a card with several questions", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view } = await open();
  assert.ok(draw(view).split("\n").some((line) => line.startsWith("j/k move") && line.includes("←/→ question")));
  rmSync(questionPath("toolu_1"));
  asks("toolu_2");
  const lone = await open();
  const hint = draw(lone.view).split("\n").find((line) => line.startsWith("j/k move"));
  assert.ok(hint && !hint.includes("←/→"), hint);
});

test("a typed answer on a tab's own-answer row marks that tab answered", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  assert.ok(draw(view).split("\n").includes("☐ Framework"));
  for (const key of ["j", "j", "enter"]) press(view, cx, key);
  globalThis.input.text = "Svelte";
  globalThis.input.handlers.change({}, cx);
  const text = draw(view).split("\n");
  assert.ok(text.includes("☒ Framework") && text.includes("☐ Checks"));
});

test("the multi-select marks and the single pick show what is chosen", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "enter");
  let text = draw(view).split("\n");
  assert.ok(text.includes("☒ Framework") && text.includes("☐ Checks"));
  press(view, cx, "space");
  text = draw(view).split("\n");
  assert.deepEqual([text.filter((l) => l === "☑").length, text.filter((l) => l === "☐").length], [1, 2]);
  assert.ok(text.includes("☒ Checks"));
  press(view, cx, "left");
  text = draw(view).split("\n");
  assert.deepEqual([text.filter((l) => l === "●").length, text.filter((l) => l === "○").length], [1, 1]);
  press(view, cx, "right");
  press(view, cx, "right");
  text = draw(view).split("\n");
  assert.ok(text.includes("→ Vue") && text.includes("→ Lint"));
});

test("while its pane is on screen the panel beats for its terminal and lists only the cards it has drawn", async () => {
  asks("toolu_1");
  asks("toolu_9", "t2", [otherQ]);
  const { view, cx } = await open();
  await pulse(cx);
  assert.deepEqual(beatsOf().map((b) => [b.protocol, b.terminal, b.showing]), [[2, "t1", []]]);
  assert.ok(Math.abs(beatsOf()[0].at - Date.now()) < 1000);
  draw(view);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  assert.deepEqual(beatsOf("t2"), []);
});

test("a hook still on plugin 0.1.0 reads the new beat as no panel, so it shows the dialog at once instead of holding the call", async () => {
  const { panelState } = await import("./fixtures/hook-0.1.0.mjs");
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  assert.equal(panelState(bridge(), "t1", "toolu_1"), "none");
  shownWindow = { visible: false, active: false };
  await pulse(cx);
  assert.equal(panelState(bridge(), "t1", "toolu_1"), "none");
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

const LOST = "This panel cannot tell which pane it is, so its alerts cannot bring you here. Click here to fix it.";

test("a panel that cannot tell its own pane says so, does not beat, and learns its pane from the keyboard", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }];
  const { view, cx } = await open();
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  assert.ok(draw(view).includes(LOST));
  focusedNow = { pane: "chat2", terminal: null };
  press(view, cx, "j");
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  assert.ok(!draw(view).includes(LOST));
});

test("clicking the notice of a panel that cannot tell its own pane teaches it the pane and starts the beat", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }];
  const { view, cx } = await open();
  draw(view);
  focusedNow = { pane: "chat2", terminal: null };
  clickOn("chat-lost", cx);
  assert.equal(view.h.is_focused(), true);
  assert.ok(!draw(view).includes(LOST));
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
});

test("a panel that starts while its tab is not shown, as after a mod reload, takes its recorded pane and beats once the tab shows", async () => {
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  livePanes = [...livePanes, { pane: "p2", terminal: "t2", tab: "tab2" }, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" }];
  store["agent-chat.panes"] = { t1: ["chat1"], t2: ["chat2"] };
  const { view, cx } = await open();
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  assert.ok(!draw(view).includes(LOST));
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }] }];
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
});

test("a panel never takes another terminal's chat pane from beside its own terminal", async () => {
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chatB", terminal: null, mod: "agent-chat", tab: "tab1" }, { pane: "chatA", terminal: null, mod: "agent-chat", tab: "tab3" }];
  store["agent-chat.panes"] = { t2: ["chatB"] };
  const { view, cx } = await open();
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  assert.ok(draw(view).includes(LOST));
  store["agent-chat.panes"] = { t2: ["chatB"], t1: ["chatA"] };
  liveSpaces = [{ active: true, tabs: [{ id: "tab3", active: true }] }];
  await pulse(cx);
  assert.equal(view.pane, "chatA");
  assert.equal(beatsOf().length, 1);
});

test("a panel holding a pane that the record gives to another terminal lets it go and says so", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab1" }];
  const { view, cx } = await open({ terminal: "t1", pane: "chat2" });
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat2"] });
  store["agent-chat.panes"] = { t2: ["chat2"] };
  await pulse(cx);
  assert.equal(view.pane, null);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  assert.ok(draw(view).includes(LOST));
});

test("no notice shows in a panel without a terminal or in the launcher", async () => {
  const { view } = await open({});
  assert.ok(!draw(view).includes(LOST));
  const launcher = await open({ overlay: "ov-1" });
  assert.ok(!draw(launcher.view).includes(LOST));
});

test("an open panel keeps beating as focus moves between it and the terminal, and through a tab switch away and back", async () => {
  const { view, cx } = await open();
  await pulse(cx);
  const first = beatsOf()[0].at;
  focusedNow = { pane: "chat1", terminal: null };
  press(view, cx, "j");
  view.h.focus();
  await pulse(cx);
  const second = beatsOf()[0].at;
  assert.ok(second > first);
  view.h.focused = false;
  focusedNow = { pane: "p1", terminal: "t1" };
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  assert.ok(beatsOf()[0].at > second);
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  focusedNow = { pane: "p9", terminal: "t9" };
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }] }];
  focusedNow = { pane: "p1", terminal: "t1" };
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  assert.ok(beatsOf()[0].at > first);
});

test("a panel whose pane goes missing from Herdr's panes finds its new pane and beats again", async () => {
  const { cx } = await open();
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat5", terminal: null, mod: "agent-chat", tab: "tab1" }];
  await pulse(cx);
  assert.equal(beatsOf().length, 1);
  assert.equal(beatsOf()[0].terminal, "t1");
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
});

test("a pulse that never finishes holds the next ones back only for STUCK_MS, then the panel beats again", async () => {
  const { cx } = await open();
  const write = globalThis.host.writeTextFile;
  let hung = 0;
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(beatDir()) && hung++ === 0 ? new Promise(() => {}) : write(...a));
  await pulse(cx);
  await pulse(cx);
  assert.equal(hung, 1);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  const now = Date.now;
  Date.now = () => now() + STUCK_MS + 1;
  try {
    await pulse(cx);
  } finally {
    Date.now = now;
  }
  assert.ok(hung > 1);
  assert.equal(beatsOf().length, 1);
});

test("a hung beat write that lands after the panel closed leaves no beat behind", async () => {
  const { view, cx } = await open();
  const write = globalThis.host.writeTextFile;
  let release;
  globalThis.host.writeTextFile = (...a) => {
    if (!a[0].startsWith(beatDir()) || release) return write(...a);
    return new Promise((r) => { release = () => r(write(...a)); });
  };
  await pulse(cx);
  const now = Date.now;
  Date.now = () => now() + STUCK_MS + 1;
  try {
    await pulse(cx);
  } finally {
    Date.now = now;
  }
  assert.equal(beatsOf().length, 1);
  await view.close();
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  release();
  await settle();
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
});

const notesOf = () => (existsSync(join(bridge(), "notes", "t1.json")) ? JSON.parse(readFileSync(join(bridge(), "notes", "t1.json"), "utf8")) : null);
const reasons = () => notesOf()?.entries.map((e) => e.reason) ?? [];

test("the panel notes each change in why it beats or not, with the time and its panel id, once per change", async () => {
  const { view, cx } = await open();
  await pulse(cx);
  await pulse(cx);
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: false }, { id: "tab2", active: true }] }];
  await pulse(cx);
  await pulse(cx);
  liveSpaces = [{ active: true, tabs: [{ id: "tab1", active: true }] }];
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, zoomed: true } : p));
  await pulse(cx);
  livePanes = livePanes.map((p) => ({ ...p, zoomed: false }));
  shownWindow = null;
  await pulse(cx);
  shownWindow = { visible: true };
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  await pulse(cx);
  await view.close();
  await settle();
  assert.deepEqual(reasons(), ["beating", "tab hidden", "other pane zoomed", "no window", "pane unknown", "closed"]);
  const doc = notesOf();
  assert.equal(doc.protocol, 1);
  assert.equal(doc.terminal, "t1");
  assert.ok(doc.entries.every((e) => e.panel === view.panel && Math.abs(e.at - Date.now()) < 10000));
});

test("the panel notes a stuck pulse, a slow card read and a failed beat write", async () => {
  const { view, cx } = await open();
  const write = globalThis.host.writeTextFile;
  let hang = true;
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(beatDir()) && hang ? (hang = false, new Promise(() => {})) : write(...a));
  await pulse(cx);
  const now = Date.now;
  Date.now = () => now() + STUCK_MS + 1;
  try {
    await pulse(cx);
  } finally {
    Date.now = now;
  }
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(beatDir()) ? Promise.reject(new Error("disk")) : write(...a));
  await pulse(cx);
  globalThis.host.writeTextFile = write;
  view.loading = { late: false, held: false, done: new Promise(() => {}) };
  cx.timers[500](cx);
  await new Promise((r) => setTimeout(r, LOAD_MS + 200));
  assert.deepEqual(reasons(), ["pulse stuck", "beating", "write failed", "cards slow", "beating"]);
});

test("a card read that never finishes delays the beat by LOAD_MS at most", async () => {
  const { view, cx } = await open();
  view.loading = { late: false, held: false, done: new Promise(() => {}) };
  cx.timers[500](cx);
  await new Promise((r) => setTimeout(r, LOAD_MS + 200));
  assert.equal(beatsOf().length, 1);
});

test("a panel opened with its pane in props uses that pane", async () => {
  livePanes = [...livePanes, { pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" }];
  const { cx } = await open({ terminal: "t1", pane: "chat2" });
  await pulse(cx);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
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

function terminalWith(questions, { id = "toolu_1", terminal = "t1" } = {}) {
  record("sessions", "t1", "sess-1", 10);
  if (!existsSync(transcript())) writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
  const sim = claudeDialog(questions, { terminal });
  let written = false;
  globalThis.host.hc = async (args) => {
    const out = await sim.hc(args);
    if (sim.result && !written) {
      written = true;
      answeredInTerminal(id, questions, sim.result);
    }
    return out;
  };
  return sim;
}

function answeredInTerminal(id, questions, result) {
  const declined = result.status === "declined";
  appendFileSync(transcript(), jsonl([
    assistant(`a-${id}`, [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions } }]),
    user(`r-${id}`, [{ type: "tool_result", tool_use_id: id, content: declined ? "The user doesn't want to proceed." : "answered", ...(declined ? { is_error: true } : {}) }], declined ? {} : { toolUseResult: { questions, answers: result.answers } }),
  ]));
}

const typedKeys = (sim) => sim.calls.filter(([cmd, , key]) => cmd === "send" || (cmd === "keys" && key !== "f12")).map(([cmd, , ...rest]) => (cmd === "send" ? `send:${rest[0]}` : rest[0]));

async function until(test, ms = 3000) {
  const end = clock() + ms;
  while (!(await test())) {
    if (clock() > end) assert.fail("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const cardGone = (view, id = "toolu_1") => () => !view.cards.some((card) => card.id === id) && !existsSync(questionPath(id));

test("Enter picks a single-select option and moves to Send, and Enter there types the answer into the asking terminal's dialog", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "enter");
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(typedKeys(sim), ["2"]);
  assert.deepEqual(sim.result.answers, { "Which framework?": "Vue" });
  assert.ok(sim.calls.every((args) => args[1] === "t1"));
  const shown = draw(view).split("\n");
  assert.ok(!shown.includes("Send answer"));
  assert.ok(shown.includes("Answered"));
});

test("while the card types, it says so and offers no buttons", async () => {
  terminalWith([pickQ]);
  globalThis.host.hc = () => new Promise(() => {});
  asks("toolu_1");
  const { view, cx } = await open();
  const late = fastBounds(cx, READ_MS);
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  const text = draw(view);
  assert.match(text, /Typing into the terminal…/);
  assert.ok(!text.includes("Send answer") && !text.includes("Cancel question") && !text.includes("Answer in terminal"));
  late();
  await until(() => resultNote(view, "toolu_1"));
});

test("the keyboard answers several questions in one call, with multi-select labels toggled in the dialog", async () => {
  const sim = terminalWith([pickQ, manyQ]);
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  for (const key of ["enter", "j", "j", "space", "k", "k", "enter", "j", "j", "j", "j", "enter"]) press(view, cx, key);
  assert.deepEqual([view.answers.get("toolu_1").tab, view.answers.get("toolu_1").cursor], [2, 0]);
  assert.deepEqual(typedKeys(sim), []);
  const review = draw(view).split("\n");
  assert.ok(review.includes("→ React") && review.includes("→ Lint, Tests"));
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(typedKeys(sim), ["1", "1", "3", "down", "down", "enter", "1"]);
  assert.deepEqual(sim.result.answers, { "Which framework?": "React", "Which checks?": "Lint, Tests" });
});

test("own answers typed on several tabs reach the dialog as written, single-select and multi-select alike", async () => {
  const sim = terminalWith([pickQ, manyQ]);
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  for (const key of ["j", "j", "enter"]) press(view, cx, key);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 });
  globalThis.input.text = "Svelte";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  assert.deepEqual([view.answers.get("toolu_1").tab, view.answers.get("toolu_1").cursor], [1, 0]);
  for (const key of ["j", "space", "j", "j", "enter"]) press(view, cx, key);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 1 });
  globalThis.input.text = "Smoke";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  assert.equal(view.answers.get("toolu_1").tab, 2);
  const review = draw(view).split("\n");
  assert.ok(review.includes("→ Svelte") && review.includes("→ Types, Smoke"));
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which framework?": "Svelte", "Which checks?": "Types, Smoke" });
  assert.ok(typedKeys(sim).includes("send:Svelte") && typedKeys(sim).includes("send:Smoke"));
});

test("Cancel on the Submit tab presses esc in the dialog, and Claude receives a cancel", async () => {
  const sim = terminalWith([pickQ, manyQ]);
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  for (const key of ["enter", "space", "right", "j", "enter"]) press(view, cx, key);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual([typedKeys(sim), sim.result.status], [["esc"], "declined"]);
});

test("Send with a question unanswered types nothing and moves to that question", async () => {
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const calls = [];
  globalThis.host.hc = async (args) => { calls.push(args); return { code: 1, stdout: "", stderr: "" }; };
  const { view, cx } = await open();
  for (const key of ["enter", "right", "enter"]) press(view, cx, key);
  await settle();
  assert.deepEqual(calls, []);
  assert.deepEqual([view.answers.get("toolu_1").tab, view.answers.get("toolu_1").cursor], [1, 0]);
  assert.ok(draw(view).split("\n").includes("Not sent: Checks has no answer yet."));
});

test("a click on Send answer with nothing picked or typed sends nothing and says why on the card until an option is picked", async () => {
  asks("toolu_1", "t1", [manyQ]);
  const calls = [];
  globalThis.host.hc = async (args) => { calls.push(args); return { code: 1, stdout: "", stderr: "" }; };
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.ok(draw(view).split("\n").includes("Not sent: pick an option or type your own answer first."));
  clickOn("card-toolu_1-stop-0", cx);
  assert.ok(!draw(view).includes("Not sent:"));
});

test("an answer that is gone by the time the send starts sends nothing and says why on the card", async () => {
  asks("toolu_1", "t1", [manyQ]);
  const calls = [];
  globalThis.host.hc = async (args) => { calls.push(args); return { code: 1, stdout: "", stderr: "" }; };
  const { view, cx } = await open();
  draw(view);
  await view.send(cx, view.cards[0]);
  assert.deepEqual(calls, []);
  assert.ok(draw(view).split("\n").includes("Not sent: pick an option or type your own answer first."));
});

test("a typed answer goes in through the text field and is pasted into the dialog as written", async () => {
  const sim = terminalWith([pickQ]);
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
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(typedKeys(sim), ["3", "send:Explain the trade-offs first"]);
  assert.deepEqual(sim.result.answers, { "Which framework?": "Explain the trade-offs first" });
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
  const sim = terminalWith([pickQ, manyQ]);
  asks("toolu_1", "t1", [pickQ, manyQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-1", cx);
  assert.equal(view.answers.get("toolu_1").tab, 0);
  draw(view);
  clickOn("card-toolu_1-tab-1", cx);
  draw(view);
  clickOn("card-toolu_1-stop-0", cx);
  clickOn("card-toolu_1-stop-2", cx);
  clickOn("card-toolu_1-stop-1", cx);
  clickOn("card-toolu_1-stop-1", cx);
  clickOn("card-toolu_1-stop-3", cx);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 1 });
  globalThis.input.text = "and the smoke run";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  clickOn("card-toolu_1-next", cx);
  assert.equal(view.answers.get("toolu_1").tab, 2);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which framework?": "Vue", "Which checks?": "Lint, Tests, and the smoke run" });
});

test("Cancel question presses esc in the dialog, by keyboard and by mouse, and Claude receives a cancel", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  press(view, cx, "end");
  press(view, cx, "k");
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual([typedKeys(sim), sim.result.status], [["esc"], "declined"]);
  assert.ok(draw(view).split("\n").includes("Cancelled"));
  const again = terminalWith([pickQ], { id: "toolu_2" });
  asks("toolu_2");
  const second = await open();
  draw(second.view);
  clickOn("card-toolu_2-cancel", second.cx);
  await until(cardGone(second.view, "toolu_2"));
  await until(() => resultNote(second.view, "toolu_2"));
  assert.equal(again.result.status, "declined");
});

test("Answer in terminal moves the focus to the asking terminal and keeps the card, by keyboard and by mouse", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  press(view, cx, "end");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
  assert.ok(existsSync(questionPath("toolu_1")));
  draw(view);
  clickOn("card-toolu_1-back", cx);
  assert.equal(commands.length, 2);
  assert.match(draw(view), /Which framework\?/);
});

test("Esc and Answer in terminal switch to the terminal view while the chat is zoomed, and only focus the terminal otherwise", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  press(view, cx, "escape");
  press(view, cx, "escape");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
  livePanes = [{ pane: "p9", terminal: "t1", tab: "tab2" }, { pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", zoomed: true, focused: true }];
  press(view, cx, "escape");
  assert.deepEqual(commands.at(-1), ["pane.zoom", { pane: "p1" }], "the terminal pane in the chat's own tab");
  commands = [];
  press(view, cx, "tab");
  press(view, cx, "end");
  press(view, cx, "enter");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]], "Answer in terminal");
  assert.ok(existsSync(questionPath("toolu_1")));
});

test("a card whose pre-check fails types nothing, says why and leaves the question to the terminal", async () => {
  const sim = terminalWith([pickQ]);
  sim.cursor[0] = 2;
  asks("toolu_1");
  const { view, cx } = await open();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await until(() => view.answers.get("toolu_1")?.stopped);
  assert.deepEqual(typedKeys(sim), []);
  const text = draw(view);
  assert.match(text, /Did not type: the dialog's cursor has moved\. Answer in the terminal\./);
  assert.ok(!text.includes("Send answer") && !text.includes("Cancel question"));
  assert.ok(text.includes("Answer in terminal"));
  assert.ok(existsSync(questionPath("toolu_1")));
  press(view, cx, "end");
  press(view, cx, "k");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(typedKeys(sim), []);
});

test("a card stopped part way through says the dialog may hold part of the answer", async () => {
  const sim = terminalWith([manyQ]);
  let f12 = 0;
  sim.before.push((args, s) => {
    if (args[0] === "keys" && args[2] === "f12" && (f12 += 1) === 2) s.turn += 1;
  });
  asks("toolu_1", "t1", [manyQ]);
  const { view, cx } = await open();
  for (const key of ["space", "j", "space", "end", "k", "k", "enter"]) press(view, cx, key);
  await until(() => view.answers.get("toolu_1")?.stopped);
  assert.deepEqual(typedKeys(sim), ["1"]);
  assert.match(draw(view), /Stopped typing: the terminal moved on to another turn\. The terminal dialog may hold part of the answer, so finish it there\./);
});

test("a panel that closed types no key", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  await view.close();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await until(() => view.answers.get("toolu_1")?.stopped);
  assert.deepEqual(typedKeys(sim), []);
  assert.equal(view.answers.get("toolu_1").stopped.why, "the panel closed");
});

const fireFeed = () => watches.filter((w) => w.dir === project() && !w.cancelled).at(-1).fire([transcript()]);

for (const [how, result, row] of [["answered", { status: "answered", answers: { "Which framework?": "React" } }, "Answered"], ["cancelled", { status: "declined" }, "Cancelled"]]) {
  test(`a question ${how} in the terminal takes its card away as the transcript shows the result, and deletes its file`, async () => {
    record("sessions", "t1", "sess-1", 10);
    writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
    asks("toolu_1");
    const { view } = await open();
    assert.match(draw(view), /Send answer/);
    answeredInTerminal("toolu_1", [pickQ], result);
    fireFeed();
    await until(cardGone(view));
    const shown = draw(view).split("\n");
    assert.ok(!shown.includes("Send answer"));
    assert.ok(shown.includes(row));
    assert.deepEqual(readdirSync(join(bridge(), "questions")), []);
  });
}

test("a panel clears question files whose terminal is gone or whose session ended, and keeps a live open question", async () => {
  live = [{ address: "t1", state: "live", agent: "claude-code" }, { address: "t2", state: "live", agent: "claude-code" }, { address: "t3", state: "live", agent: "claude-code" }];
  asks("toolu_live", "t1");
  asks("toolu_gone", "t9");
  asks("toolu_old", "t2");
  asks("toolu_kept", "t3");
  mkdirSync(join(bridge(), "sessions"), { recursive: true });
  writeFileSync(join(bridge(), "sessions", "t2.json"), JSON.stringify({ protocol: 1, terminal: "t2", session_id: "s-new", transcript_path: transcript(), at: 1 }));
  writeFileSync(join(bridge(), "sessions", "t3.json"), JSON.stringify({ protocol: 1, terminal: "t3", session_id: "sess-1", transcript_path: transcript(), at: 1 }));
  const { view, cx } = await open();
  assert.deepEqual(readdirSync(join(bridge(), "questions")).sort(), ["toolu_kept.json", "toolu_live.json"]);
  assert.match(draw(view), /Which framework\?/);
  live = [{ address: "t1", state: "finished" }, { address: "t3", state: "live", agent: "claude-code" }];
  cx.timers[5000](cx);
  await settle();
  assert.deepEqual(readdirSync(join(bridge(), "questions")), ["toolu_kept.json"]);
});

function askedRow(id, questions, content, meta, extra = {}) {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Ask me"),
    assistant(`a-${id}`, [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions } }]),
    user(`r-${id}`, [{ type: "tool_result", tool_use_id: id, content, ...extra }], meta ? { toolUseResult: meta } : {}),
  ]));
}

test("an answered question row shows one line per question with its answer, and opening it shows the full questions and options", async () => {
  const shot = join(h, "shot.png");
  writeFileSync(shot, "png");
  const answers = { "Which framework?": `use Svelte ${shot}`, "Which checks?": "Lint, Tests, and docs /etc/none-such.conf" };
  const annotations = { "Which checks?": { notes: "skip the slow ones\nand the flaky ones" } };
  askedRow("toolu_a", [pickQ, manyQ, otherQ], "Your questions have been answered.", { questions: [pickQ, manyQ, otherQ], answers, annotations });
  const { view, cx } = await open();
  let shown = draw(view).split("\n");
  for (const line of ["Answered", "▸", "Framework", "“use Svelte”", "Attached: shot.png", "Checks", "Lint · Tests", "“and docs /etc/none-such.conf”", "Note: skip the slow ones", "Target", "No answer"]) assert.ok(shown.includes(line), line);
  for (const line of ["Which framework?", "Which checks?", "Deploy where?", "A component library with a large ecosystem", "Style rules"]) assert.ok(!shown.includes(line), line);
  assert.ok(!shown.some((line) => line.startsWith("Answer:") || line.includes("Your questions have been answered")));
  view.click("toolu_a", cx);
  shown = draw(view).split("\n");
  for (const line of ["▾", "Which framework?", "Which checks?", "Deploy where?", "A component library with a large ecosystem", "Style rules", "Unit tests", "Own answer: use Svelte", `Attached: ${shot}`, "Own answer: and docs /etc/none-such.conf", "Note: skip the slow ones", "and the flaky ones"]) assert.ok(shown.includes(line), line);
  assert.equal(shown.filter((line) => line === "✓").length, 2);
  assert.ok(!shown.some((line) => line.startsWith("Answer:") || line.includes("Your questions have been answered")));
  press(view, cx, "h");
  shown = draw(view).split("\n");
  assert.ok(!shown.includes("Which framework?"));
  assert.ok(shown.includes("“use Svelte”"));
});

test("an answered question row marks the chosen option and shows the selected preview when open", async () => {
  askedRow("toolu_p", [pickQ], "answered", { questions: [pickQ], answers: { "Which framework?": "Vue" }, annotations: { "Which framework?": { preview: "<template>\n  <App />\n</template>" } } });
  const { view, cx } = await open();
  let shown = draw(view).split("\n");
  assert.ok(shown.includes("Vue"));
  assert.ok(!shown.includes("<template>\n  <App />\n</template>"));
  view.click("toolu_p", cx);
  shown = draw(view).split("\n");
  for (const line of ["<template>", "  <App />", "</template>"]) assert.ok(shown.includes(line), line);
  const marks = shown.filter((line) => line === "✓" || line === "•");
  assert.deepEqual(marks, ["•", "✓"]);
});

test("a question cancelled to clarify reads so, and never shows Claude Code's instructions to Claude", async () => {
  const result = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nThe user wants to clarify these questions.\n    This means they may have additional information, context or questions for you.\n    Take their response into account and then reformulate the questions if appropriate.\n    Start by asking them what they would like to clarify.\n\n    Questions asked:\n- \"Which framework?\"\n  (No answer provided)";
  askedRow("toolu_c", [pickQ], result, null, { is_error: true });
  const { view, cx } = await open();
  for (const opened of [false, true]) {
    if (opened) view.click("toolu_c", cx);
    const text = draw(view);
    assert.ok(text.split("\n").includes("Cancelled to clarify"));
    assert.ok(text.split("\n").includes("No answer"));
    assert.ok(!text.includes("doesn't want to proceed") && !text.includes("reformulate"), `opened: ${opened}`);
  }
});

test("a question cancelled with a note shows the note once opened, and a refused one reads as never shown", async () => {
  askedRow("toolu_n", [pickQ], "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nask me after the build", null, { is_error: true });
  let { view, cx } = await open();
  assert.ok(!draw(view).split("\n").includes("ask me after the build"));
  view.click("toolu_n", cx);
  let shown = draw(view).split("\n");
  assert.ok(shown.includes("Cancelled") && shown.includes("ask me after the build"));
  assert.ok(!shown.some((line) => line.includes("doesn't want to proceed")));
  askedRow("toolu_r", [pickQ], "<tool_use_error>AskUserQuestion was refused: ask the commit question alone.</tool_use_error>", null, { is_error: true });
  ({ view, cx } = await open());
  shown = draw(view).split("\n");
  assert.ok(shown.includes("Not shown") && shown.includes("Not asked"));
  view.click("toolu_r", cx);
  shown = draw(view).split("\n");
  assert.ok(shown.includes("AskUserQuestion was refused: ask the commit question alone."));
  assert.ok(!shown.some((line) => line.includes("tool_use_error")));
});

test("a panel that cannot see any terminal clears no question file", async () => {
  live = [];
  asks("toolu_1", "t1");
  asks("toolu_9", "t9");
  await open();
  assert.deepEqual(readdirSync(join(bridge(), "questions")).sort(), ["toolu_1.json", "toolu_9.json"]);
});

test("a panel that opens after the terminal answered shows no card and deletes the left-over question file", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
  answeredInTerminal("toolu_1", [pickQ], { status: "answered", answers: { "Which framework?": "Vue" } });
  asks("toolu_1");
  const { view, cx } = await open();
  await view.loadCards(cx);
  assert.deepEqual(view.cards, []);
  assert.equal(existsSync(questionPath("toolu_1")), false);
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
  await until(() => view.cards.some((card) => card.id === "toolu_1"));
  assert.match(draw(view), /Which framework\?/);
  assert.equal(view.zone, "card");
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, ["toolu_1"]);
  rmSync(questionPath("toolu_1"));
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_1")]);
  await settle();
  await until(() => !view.cards.some((card) => card.id === "toolu_1"));
  assert.ok(!draw(view).includes("Which framework?"));
  assert.equal(view.zone, "feed");
  await pulse(cx);
  assert.deepEqual(beatsOf()[0].showing, []);
});

const aboveStrip = (text) => {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith("Agents ·"));
  return at === -1 ? lines : lines.slice(0, at);
};

test("an open question shows once, as its card, and its transcript row comes back pointing to the terminal once the card goes", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me"), assistant("a-ask", [{ type: "tool_use", id: "toolu_1", name: "AskUserQuestion", input: { questions: [pickQ] } }])]));
  asks("toolu_1");
  const { view, cx } = await open();
  const lines = () => aboveStrip(draw(view));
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
  await until(() => !view.cards.some((card) => card.id === "toolu_1"));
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
  await until(() => view.cards.some((card) => card.id === "toolu_1"));
  const once = () => {
    shown = aboveStrip(draw(view));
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

test("answering one terminal's card types only into that terminal", async () => {
  live = [...live, { address: "t2", state: "live", agent: "claude-code" }];
  const sim = terminalWith([pickQ]);
  asks("toolu_1", "t1");
  asks("toolu_2", "t2");
  const { view, cx } = await open();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.ok(sim.calls.length > 0);
  assert.ok(sim.calls.every((args) => args[1] === "t1"));
  assert.ok(existsSync(questionPath("toolu_2")));
});

const hookEnv = () => ({ HOME: h, HC_TERMINAL_ID: "t1", CLAUDE_CODE_ENTRYPOINT: "cli" });
const hookCall = (questions) => ({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_use_id: "toolu_live", session_id: "s-live", tool_input: { questions } });

test("end to end: the hook writes the call and returns at once, the open panel shows it, the card types the answer, and the PostToolUse hook clears it", async () => {
  const { ask: hookAsk, settle: hookSettle } = await import("../plugin/hooks/bridge.mjs");
  const sim = terminalWith([pickQ, manyQ], { id: "toolu_live" });
  const { view, cx } = await open();
  assert.equal(hookAsk(hookCall([pickQ, manyQ]), hookEnv()), true);
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_live")]);
  await settle();
  await until(() => view.cards.some((card) => card.id === "toolu_live"));
  assert.match(draw(view), /☐ Checks/);
  for (const key of ["j", "enter", "space", "right", "enter"]) press(view, cx, key);
  await until(() => sim.result);
  assert.deepEqual(sim.result.answers, { "Which framework?": "Vue", "Which checks?": "Lint" });
  hookSettle({ tool_name: "AskUserQuestion", tool_use_id: "toolu_live" }, hookEnv());
  await until(cardGone(view, "toolu_live"));
  await until(() => resultNote(view, "toolu_live"));
  assert.deepEqual(readdirSync(join(bridge(), "questions")), []);
  assert.equal(existsSync(join(bridge(), "answers")), false);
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

const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const subagents = () => join(project(), "sess-1", "subagents");
const agentFile = (id) => join(subagents(), `agent-${id}.jsonl`);
const metaFile = (id) => join(subagents(), `agent-${id}.meta.json`);
const sideUser = (id, uuid, at) => user(uuid, "Do the work.", { isSidechain: true, agentId: id, timestamp: iso(at) });
const sideStep = (id, uuid, at, usage, content) => ({ ...assistant(uuid, content, { isSidechain: true, agentId: id, timestamp: iso(at) }), message: { model: "model-x", id: `msg-${uuid}`, type: "message", role: "assistant", content, usage } });
const bash = (uuid, description) => [{ type: "tool_use", id: `tool-${uuid}`, name: "Bash", input: { command: "true", description } }];

function launched(id, call, { description = "Check links", type = "plugin:checker", meta = {} } = {}) {
  appendFileSync(transcript(), jsonl([
    assistant(`a-${call}`, [{ type: "tool_use", id: call, name: "Agent", input: { description, subagent_type: type, prompt: "Check.", run_in_background: true } }]),
    user(`r-${call}`, [{ type: "tool_result", tool_use_id: call, content: "Async agent launched successfully." }], { toolUseResult: { isAsync: true, status: "async_launched", agentId: id } }),
  ]));
  mkdirSync(subagents(), { recursive: true });
  writeFileSync(metaFile(id), JSON.stringify({ agentType: type, description, toolUseId: call, spawnDepth: 1, ...meta }));
}

function frozen(t, at) {
  const real = Date.now;
  let now = at;
  Date.now = () => now;
  t.after(() => { Date.now = real; });
  return (ms) => { now += ms; };
}

const fire = async (paths) => {
  watches.filter((w) => w.dir === project() && !w.cancelled).at(-1).fire(paths);
  await settle();
};

test("a running sub-agent shows in the strip with its name, spinner, what it does, its tokens and its time, and these update live", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  launched("live1", "ag-live");
  writeFileSync(agentFile("live1"), jsonl([sideUser("live1", "s-u", NOW - 5000), sideStep("live1", "s-a", NOW - 2000, { input_tokens: 1000, cache_read_input_tokens: 41000, output_tokens: 200 }, bash("s-a", "Run the checks"))]));
  const { view, cx } = await open();
  draw(view);
  const drawn = globalThis.drawn;
  const at = drawn.indexOf("checker");
  assert.ok(at > 0, "the strip names the agent");
  assert.deepEqual(drawn.slice(at - 2, at + 4), ["spinner", "svg:mods/agent-chat/bot.svg", "checker", "Bash: Run the checks", "42k tokens", "5s"]);
  assert.ok(drawn.includes("Agents · 1 running"));
  const row = drawn.indexOf("Agent (plugin:checker): Check links");
  assert.deepEqual(drawn.slice(row - 3, row), ["▸", "spinner", "svg:mods/agent-chat/bot.svg"]);
  appendFileSync(agentFile("live1"), jsonl([sideStep("live1", "s-b", NOW + 1000, { input_tokens: 2000, cache_read_input_tokens: 88000, output_tokens: 300 }, bash("s-b", "Read the report"))]));
  await fire([agentFile("live1")]);
  later(61000);
  const before = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, before + 1);
  const next = draw(view);
  assert.match(next, /Bash: Read the report\n90k tokens\n1m 06s/);
});

test("the strip clock re-draws only while the strip has entries and the window shows", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  const { cx } = await open();
  const quiet = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, quiet);
  launched("live1", "ag-live");
  await fire([transcript(), metaFile("live1")]);
  shownWindow = { visible: false };
  const hidden = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, hidden);
  shownWindow = { visible: true };
  cx.timers[1000](cx);
  assert.equal(cx.notified, hidden + 1);
});

test("a sub-agent whose meta file says finished turns done in the strip and in its chat row, and leaves the strip after a minute", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  launched("live1", "ag-live");
  writeFileSync(agentFile("live1"), jsonl([sideUser("live1", "s-u", NOW - 5000), sideStep("live1", "s-a", NOW - 1000, { input_tokens: 10, output_tokens: 5 }, bash("s-a", "Run the checks"))]));
  const { view, cx } = await open();
  assert.ok(draw(view).includes("Agents · 1 running"));
  writeFileSync(metaFile("live1"), JSON.stringify({ agentType: "plugin:checker", description: "Check links", toolUseId: "ag-live", finished: true }));
  await fire([metaFile("live1")]);
  const text = draw(view);
  assert.ok(!globalThis.drawn.includes("spinner"));
  const at = globalThis.drawn.indexOf("checker");
  assert.deepEqual(globalThis.drawn.slice(at - 2, at + 5), ["✓", "svg:mods/agent-chat/bot.svg", "checker", "Check links", "done", "15 tokens", "4s"]);
  assert.ok(text.includes("Agents · 1 done"));
  assert.equal(view.list.find((row) => row.item.id === "ag-live").item.status, "done");
  later(59000);
  draw(view);
  assert.ok(globalThis.drawn.includes("checker"));
  later(2000);
  const gone = draw(view);
  assert.ok(!globalThis.drawn.includes("checker"));
  assert.ok(!gone.includes("Agents ·"));
  assert.ok(gone.includes("Agent (plugin:checker): Check links"));
  const idle = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, idle);
});

test("a failed completion that arrives as a queued notification shows failed in the strip and on the chat row", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  launched("live1", "ag-live");
  writeFileSync(agentFile("live1"), jsonl([sideUser("live1", "s-u", NOW - 5000)]));
  const { view } = await open();
  appendFileSync(transcript(), jsonl([hook("q-note", { type: "queued_command", commandMode: "task-notification", origin: { kind: "task-notification" }, prompt: "<task-notification>\n<tool-use-id>ag-live</tool-use-id>\n<status>failed</status>\n<summary>Agent failed</summary>\n</task-notification>" })]));
  await fire([transcript()]);
  const drawn = (draw(view), globalThis.drawn);
  assert.ok(!drawn.includes("spinner"));
  const row = drawn.indexOf("Agent (plugin:checker): Check links");
  assert.equal(drawn[row + 1], "failed");
  const at = drawn.indexOf("checker");
  assert.deepEqual(drawn.slice(at - 2, at + 3), ["✕", "svg:mods/agent-chat/bot.svg", "checker", "Check links", "failed"]);
  assert.ok(drawn.includes("Agents · 1 failed"));
});

test("the strip sits below the message box, with the question card above the box, outside the chat's scroll area, keeps its summary line, and scrolls within a fixed height however many agents run", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  for (let n = 0; n < 12; n += 1) launched(`many${n}`, `ag-${n}`, { description: `Job ${n}` });
  asks("toolu_1");
  const { view } = await open();
  const text = draw(view);
  assert.ok(text.includes("Agents · 1 waiting · 12 running"), "Claude waits on the open card");
  for (let n = 0; n < 12; n += 1) assert.ok(text.includes(`Job ${n}`), `Job ${n}`);
  assert.ok(text.indexOf("Agent (plugin:checker): Job 11") < text.indexOf("Agents · 1 waiting"));
  assert.ok(text.indexOf("Claude asks") < text.indexOf("Agents · 1 waiting"));
  const styles = (id) => globalThis.styles.filter(([at]) => at === id).map(([, ...rest]) => rest);
  assert.deepEqual(styles("chat-agents"), [["flex_none"]]);
  assert.deepEqual(styles("chat-agents-list"), [["flex_shrink", 1], ["min_h", 0], ["max_h", 94], ["overflow_y_scroll"]]);
  assert.deepEqual(styles("chat-cards").slice(0, 3), [["flex_none"], ["max_h_2_3"], ["overflow_y_scroll"]]);
  const root = globalThis.tree.filter(([parent]) => parent === "agent-chat").map(([, kid]) => kid);
  assert.deepEqual(root.slice(-5), ["chat-wheel", "chat-cards", "chat-composer", "chat-agents", "chat-agents-list"]);
  assert.deepEqual(globalThis.tree.filter(([parent]) => parent === "chat-wheel").map(([, kid]) => kid), ["chat-rows", "scrollbar:chat-rows"]);
  assert.ok(!globalThis.tree.some(([parent, kid]) => ["chat-wheel", "chat-rows"].includes(parent) && kid.startsWith("chat-agents")));
});

test("no strip shows when the session has no sub-agents", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl(MAIN.slice(0, 5)));
  const { view } = await open();
  draw(view);
  assert.ok(!globalThis.drawn.some((text) => text.startsWith("Agents")));
  assert.deepEqual(globalThis.styles.filter(([id]) => id === "chat-agents"), []);
});

test("strip rows keep one fixed height, indent nested agents up to a small depth, and cut a long name short", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  launched("top", "ag-top");
  launched("lens", "ag-lens", { meta: { spawnDepth: 2 } });
  launched("deep", "ag-deep", { type: `plugin:${"x".repeat(200)}`, meta: { spawnDepth: 9 } });
  const { view } = await open();
  draw(view);
  const style = (id, kind) => globalThis.styles.filter(([at, k]) => at === id && k === kind).map(([, , ...args]) => args);
  for (const id of ["top", "lens", "deep"]) assert.deepEqual(style(`agent-${id}`, "h"), [[22]], id);
  assert.deepEqual([style("agent-top", "pl"), style("agent-lens", "pl"), style("agent-deep", "pl")], [[[0]], [[12]], [[36]]]);
  assert.deepEqual([style("agent-deep-name", "max_w"), style("agent-deep-name", "truncate")], [[[140]], [[]]]);
});

const MARKDOWN = "- Check this:\n\n```js\nconst a = 1;\n  indented();\n```\nThen \"quote\" $HOME `tick`";

function claudeAt(status = { app: "claude-code", state: "idle" }, sent = () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" })) {
  const calls = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t1", status }), stderr: "" };
    if (args[0] === "send") return sent(args);
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return calls;
}

const sends = (calls) => calls.filter(([cmd]) => cmd === "send");
const shownStops = (view, id, cx) => {
  draw(view);
  const shown = new Set();
  const click = view.cardClick;
  view.cardClick = (_id, n) => shown.add(n);
  for (const [k, fn, at] of globalThis.handlers) if (k === "on_click" && new RegExp(`^card-${id}-(stop-\\d+|row-\\d+|amend-\\w+|send|cancel|next|back)$`).test(at)) fn({}, cx);
  view.cardClick = click;
  return shown;
};
const pressEnter = (cx, event = {}) => {
  globalThis.box.replace("\n");
  globalThis.box.handlers.change({}, cx);
  globalThis.box.handlers.submit(event, cx);
};
const keyOn = (id, keystroke, cx) => {
  const parts = keystroke.split("-");
  const modifiers = { platform: parts.includes("cmd"), shift: parts.includes("shift"), alt: parts.includes("alt"), control: parts.includes("ctrl") };
  globalThis.handlers.find(([k, , at]) => k === "on_key_down" && at === id)[1]({ keystroke, key: parts.at(-1), modifiers }, cx);
};
const boxKeyDown = (keystroke, cx) => keyOn("chat-compose-box", keystroke, cx);
const typeIn = (text, cx, range) => {
  globalThis.box.text = text;
  globalThis.box.range = range ?? null;
  globalThis.box.handlers.change({}, cx);
};
const noteOf = (text) => text.split("\n").find((line) => line.startsWith("Not sent") || line.startsWith("Nothing added"));

async function composing() {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "Ready.")]));
  const opened = await open();
  draw(opened.view);
  return opened;
}

test("the message box sits last at the bottom, outside the chat's scroll area, and grows with its text up to eight rows", async () => {
  const { view } = await composing();
  draw(view);
  const root = globalThis.tree.filter(([parent]) => parent === "agent-chat").map(([, kid]) => kid);
  assert.equal(root.at(-1), "chat-composer");
  assert.deepEqual(globalThis.box.rows, [1, 8]);
  assert.ok(globalThis.textareas.length > 0 && globalThis.textareas.every((state) => state === globalThis.box));
  assert.deepEqual(globalThis.styles.filter(([id]) => id === "chat-composer").map(([, ...rest]) => rest), [["flex_none"]]);
  assert.ok(!globalThis.tree.some(([parent, kid]) => ["chat-wheel", "chat-rows"].includes(parent) && kid.startsWith("chat-compose")));
});

test("the box state is made once in init, and the box carries no key context or action while no command list is open", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Start")]));
  const { view } = await open();
  await open();
  await open({ terminal: "t2" });
  const box = globalThis.box;
  draw(view);
  draw(view);
  assert.equal(globalThis.box, box);
  assert.ok(!globalThis.styles.some(([id, k]) => id === "chat-compose-box" && k === "key_context"));
  assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_action" && id === "chat-compose-box"));
});

test("Enter sends the box's Markdown to the panel's own terminal exactly as typed, as one prompt, and empties the box", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  typeIn(MARKDOWN, cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", MARKDOWN]]);
  assert.ok(calls.every((args) => args.includes("t1") && !args.includes("--force")));
  assert.equal(globalThis.box.text, "");
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), null);
  assert.equal(noteOf(draw(view)), undefined);
});

test("Shift+Enter and Enter inside an open ``` fence add a line break and send nothing", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  typeIn("Look:", cx);
  draw(view);
  pressEnter(cx, { shift: true });
  await settle();
  assert.equal(globalThis.box.text, "Look:\n");
  typeIn("Look:\n```js", cx);
  pressEnter(cx);
  await settle();
  assert.equal(globalThis.box.text, "Look:\n```js\n");
  typeIn("Look:\n```js\nx()\n```", cx, { start: 12, end: 12 });
  pressEnter(cx);
  await settle();
  assert.equal(globalThis.box.text, "Look:\n```js\n\nx()\n```", "the cursor inside the fence decides");
  assert.deepEqual(sends(calls), []);
  globalThis.box.range = null;
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Look:\n```js\n\nx()\n```"]], "after the closing fence Enter sends");
});

test("when the textarea handles Enter itself, its line break comes out again and the text is sent; Shift+Enter and a fence keep it", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  draw(view);
  typeIn("Hello", cx);
  typeIn("Hello\n", cx);
  globalThis.box.handlers.submit({ shift: true }, cx);
  await settle();
  assert.equal(globalThis.box.text, "Hello\n");
  typeIn("Hello\nworld", cx);
  typeIn("Hello\nworld\n", cx);
  globalThis.box.handlers.submit({ shift: false }, cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Hello\nworld"]]);
  typeIn("```", cx);
  typeIn("```\n", cx);
  globalThis.box.handlers.submit({}, cx);
  await settle();
  assert.equal(globalThis.box.text, "```\n");
  assert.equal(sends(calls).length, 1);
});

test("a submit with no line break of the textarea's own still sends, and one inside a fence adds the break", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  draw(view);
  typeIn("```", cx);
  globalThis.box.handlers.submit({}, cx);
  await settle();
  assert.equal(globalThis.box.text, "```\n");
  typeIn("Plain", cx);
  globalThis.box.handlers.submit({ secondary: true }, cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Plain"]]);
});

test("the Send button sends, and an empty or blank box sends nothing", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  typeIn("   \n ", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  assert.deepEqual(calls, []);
  typeIn("Run the tests", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Run the tests"]]);
});

test("a code-looking text sent from the box comes back as a paste and shows exactly as typed, while a real paste of the same shape shows as escaped plain text", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  const typedText = "Run this:\n  npm test -- --watch\n\tthen tell me";
  const pastedText = "Got this:\n  FAILED  Tests\\Feature\\SeederTest\n\tat tests/SeederTest.php:221";
  typeIn(typedText, cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", typedText]]);
  const paste = (id, text) => `\n\n<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">\n`;
  appendFileSync(transcript(), jsonl([prompt("u2", paste("b4b7", typedText)), prompt("u3", paste("c0de", pastedText))]));
  watches.find((w) => w.dir === project()).fire([transcript()]);
  await settle();
  draw(view);
  const plain = [String.raw`Got this\:`, String.raw`&nbsp;&nbsp;FAILED  Tests\\Feature\\SeederTest`, String.raw`&nbsp;&nbsp;&nbsp;&nbsp;at tests\/SeederTest\.php\:221`].join("\\\n");
  assert.deepEqual(globalThis.markdown.map(([, md]) => md).slice(-2), [typedText, plain]);
  const reopened = await open();
  draw(reopened.view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md).slice(-2), [typedText, plain], "a new panel copy reading the transcript again still knows the sent text");
});

const sentWith = async (file) => {
  const text = `The header is wrong here. "${file}"`;
  globalThis.localStorage.setItem("agent-chat.sent.t1", JSON.stringify([{ text, files: [file] }]));
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", text)]));
  const { view } = await open();
  draw(view);
  await settle();
  draw(view);
  return view;
};

test("a send from the box records its attached paths with the text in the sent log", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  typeIn("Look at this", cx);
  handler("on_drop", "agent-chat")({ paths: ["/Users/me/Shot 1.png"] }, cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Look at this \"/Users/me/Shot 1.png\""]]);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem("agent-chat.sent.t1")), [{ text: "Look at this \"/Users/me/Shot 1.png\"", files: ["/Users/me/Shot 1.png"] }]);
});

test("a prompt sent from the box with an attached image shows the image as a thumbnail and not its path", async () => {
  imaging();
  const shot = join(h, "Screen Shot 1.png");
  writeFileSync(shot, png(20, 10));
  const view = await sentWith(shot);
  await settle();
  draw(view);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md.trim()), ["The header is wrong here."]);
  assert.equal(pictures().length, 1);
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "img-u1:0#1"), "the thumbnail opens the full view on a click");
  assert.ok(!globalThis.drawn.some((text) => String(text).includes("Screen Shot 1")), "no path text and no file chip");
});

test("a prompt sent from the box with an attached file that is not an image shows the box's file chip and not its path", async () => {
  const notes = join(h, "release notes.pdf");
  writeFileSync(notes, "%PDF-1.4");
  await sentWith(notes);
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["The header is wrong here."]);
  const at = globalThis.drawn.indexOf("svg:mods/agent-chat/file.svg");
  assert.ok(at !== -1, "the file icon is drawn");
  assert.equal(globalThis.drawn[at + 1], "release notes.pdf");
  assert.ok(!globalThis.drawn.some((text) => String(text).includes(notes) && text !== notes), "the path shows only as the chip's tooltip, if at all");
  assert.ok(!globalThis.markdown.some(([, md]) => md.includes(notes)));
});

test("while a question card is open the box sends nothing, says why and keeps the draft", async () => {
  const calls = claudeAt();
  asks("toolu_1");
  const { view, cx } = await composing();
  typeIn("Never mind that", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(globalThis.box.text, "Never mind that");
  assert.match(noteOf(draw(view)), /^Not sent: Claude is asking a question, so answer the card first\. Your text stays in the box\.$/);
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), "Never mind that");
});

test("a terminal blocked on a dialog, a refused send or an unreadable state sends nothing more, says why and keeps the draft", async () => {
  for (const [status, sent, why] of [
    [{ state: "blocked", kind: "question" }, null, /waiting on a question in the terminal/],
    [{ state: "blocked", kind: "permission" }, null, /permission prompt/],
    [{ state: "idle" }, () => ({ code: 9, stdout: JSON.stringify({ error: { kind: "blocked", message: "t1 is blocked (question)" } }), stderr: "" }), /hc refused it: t1 is blocked \(question\)/],
    [{ state: "idle" }, () => ({ code: 1, stdout: "", stderr: "boom" }), /did not confirm the send/],
    [{ state: "idle" }, () => { throw new Error("gone"); }, /did not confirm the send/],
  ]) {
    const calls = claudeAt(status, sent ?? (() => assert.fail("sent into a blocked terminal")));
    const { view, cx } = await composing();
    typeIn("Keep me", cx);
    draw(view);
    pressEnter(cx);
    await settle();
    assert.equal(sends(calls).length, sent ? 1 : 0);
    assert.equal(globalThis.box.text, "Keep me");
    assert.match(noteOf(draw(view)), why);
    typeIn("Keep me!", cx);
    assert.equal(noteOf(draw(view)), undefined, "the next edit clears the note");
  }
});

test("a terminal with no Claude session gets no send", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  live = [{ address: "t1", state: "live", agent: "codex" }];
  typeIn("Hello", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.match(noteOf(draw(view)), /no Claude Code session runs in this terminal/);
});

test("the draft is saved per terminal as it is typed and comes back in a fresh copy, as a mod reload starts", async () => {
  const { cx } = await composing();
  typeIn("Half a thought", cx);
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), "Half a thought");
  const first = globalThis.box;
  await open();
  assert.notEqual(globalThis.box, first);
  assert.equal(globalThis.box.text, "Half a thought");
  await open({ terminal: "t2" });
  assert.equal(globalThis.box.text, "");
});

test("an edit made while the send is on its way stays in the box", async () => {
  let release;
  const calls = claudeAt(undefined, () => new Promise((r) => { release = () => r({ code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }); }));
  const { view, cx } = await composing();
  typeIn("First", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  draw(view);
  assert.equal(globalThis.styles.findLast(([id, k]) => id === "chat-compose-send" && k === "tooltip")[2], "Sending…");
  pressEnter(cx);
  await settle();
  typeIn("First, then more", cx);
  release();
  await settle();
  assert.equal(sends(calls).length, 1);
  assert.equal(globalThis.box.text, ", then more", "the sent part leaves the box, so the next Enter does not send it again");
  assert.equal(noteOf(draw(view)), undefined);
});

test("an edit during the send that changed the sent text keeps the box as it is and says the sent text is still there", async () => {
  let release;
  claudeAt(undefined, () => new Promise((r) => { release = () => r({ code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }); }));
  const { view, cx } = await composing();
  typeIn("First", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  typeIn("Fist", cx);
  release();
  await settle();
  assert.equal(globalThis.box.text, "Fist");
  assert.ok(draw(view).split("\n").includes("Sent. The box still holds the sent text and your edit."));
});

test("pressing i in a panel with no terminal does nothing and throws nothing", async () => {
  const { view, cx } = await open({});
  assert.match(draw(view), /Open Agent chat from the command palette/);
  press(view, cx, "i");
  assert.equal(cx.stopped, 0);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-composer"));
});

test("an hc get that fails or rejects sends nothing, says why and keeps the draft", async () => {
  for (const got of [async () => ({ code: 3, stdout: JSON.stringify({ error: { message: "no terminal" } }), stderr: "" }), async () => { throw new Error("gone"); }]) {
    const calls = [];
    globalThis.host.hc = async (args) => {
      calls.push(args);
      if (args[0] === "get") return got();
      assert.fail("sent after a failed get");
    };
    const { view, cx } = await composing();
    typeIn("Keep me", cx);
    draw(view);
    pressEnter(cx);
    await settle();
    assert.deepEqual(sends(calls), []);
    assert.equal(globalThis.box.text, "Keep me");
    assert.match(noteOf(draw(view)), /^Not sent: the panel could not read the terminal's state\. Your text stays in the box\.$/);
  }
});

test("a localStorage that throws still mounts the box, keeps what is typed and sends", async () => {
  globalThis.localStorage = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
  const calls = claudeAt();
  const { view, cx } = await composing();
  assert.equal(globalThis.box.text, "");
  typeIn("Still here", cx);
  draw(view);
  assert.equal(globalThis.box.text, "Still here");
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Still here"]]);
  assert.equal(globalThis.box.text, "");
});

test("a refused send leaves a scrolled-up chat where it was", async () => {
  claudeAt({ state: "blocked", kind: "question" });
  const { view, cx } = await composing();
  typeIn("Hold on", cx);
  at(0, 100, 500);
  draw(view);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  assert.equal(view.stick.pinned, false);
  pressEnter(cx);
  await settle();
  assert.equal(view.stick.pinned, false);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
});

test("a picker that gives no usable path changes nothing and says so in its own words", async () => {
  let answer;
  globalThis.host.pickFiles = async () => answer;
  const { view, cx } = await composing();
  typeIn("See", cx);
  for (answer of [[], ["rel.png"]]) {
    draw(view);
    clickOn("chat-compose-files", cx);
    await settle();
    assert.equal(globalThis.box.text, "See");
    assert.match(noteOf(draw(view)), /^Nothing added: the picked files held no file path on this computer\.$/);
  }
});

const actOn = (id, name, cx) => globalThis.handlers.find(([k, , at, action]) => k === "on_action" && at === id && action === name)[1]({ action: name }, cx);
const chipIds = (row) => globalThis.handlers.filter(([k, , id]) => k === "on_click" && new RegExp(`^${row}-\\d+$`).test(id)).map(([, , id]) => id);
const storedFiles = () => JSON.parse(globalThis.localStorage.getItem("agent-chat.files.t1") ?? "null");

test("a file dropped anywhere on the pane with no question open attaches to the box as a chip, leaves the text alone and is kept for the terminal", async () => {
  const { view, cx } = await composing();
  typeIn("Read and fix", cx, { start: 4, end: 4 });
  draw(view);
  assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_drop" && id === "chat-composer"), "the box has no drop of its own: the pane takes every drop");
  handler("on_drop", "agent-chat")({ paths: ["/Users/me/a.txt", "/Users/me/My Notes/b.md"] }, cx);
  assert.equal(globalThis.box.text, "Read and fix");
  assert.deepEqual(view.files, ["/Users/me/a.txt", "/Users/me/My Notes/b.md"]);
  assert.deepEqual(storedFiles(), ["/Users/me/a.txt", "/Users/me/My Notes/b.md"]);
  assert.ok(globalThis.box.focused > 0);
  const text = draw(view).split("\n");
  assert.deepEqual(chipIds("chat-files"), ["chat-files-0", "chat-files-1"]);
  assert.ok(text.includes("a.txt") && text.includes("b.md"), "a file that is no image shows its name");
  assert.equal(text.filter((line) => line === "svg:mods/agent-chat/file.svg").length, 2, "and a file icon");
  assert.ok(!text.includes("×"), "the × shows only on hover");
  handler("on_drop", "agent-chat")({ paths: ["relative.txt"] }, cx);
  assert.match(noteOf(draw(view)), /^Nothing added: the drop held no file path on this computer\.$/);
  assert.equal(view.files.length, 2);
  const reopened = await open();
  assert.deepEqual(reopened.view.files, ["/Users/me/a.txt", "/Users/me/My Notes/b.md"], "a fresh copy finds the kept attachments");
});

test("an attached image shows as its own thumbnail through a checked link, and a file that is no image is never read for one", async () => {
  const calls = imaging();
  const shot = join(h, "Shot 1.png");
  const notes = join(h, "notes.txt");
  writeFileSync(shot, png(40, 20));
  writeFileSync(notes, "plain");
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: [shot, notes] }, cx);
  draw(view);
  await settle();
  const text = draw(view).split("\n");
  assert.equal(pictures().length, 1);
  assert.ok(pictures()[0].startsWith(`image:${FOLDER}/`));
  assert.ok(!text.includes("Shot 1.png"), "an image shows its picture, not its name");
  assert.ok(text.includes("notes.txt"));
  const links = readdirSync(images()).map((name) => readlinkSync(join(images(), name)));
  assert.deepEqual(links, [shot]);
  assert.ok(!calls.some((call) => call.includes(notes)), "no command touches the text file");
});

const TEMPORARY = "/var/folders/zz/test/T/TemporaryItems/NSIRD_screencaptureui_x";
const real = (path) => (typeof path === "string" && path.startsWith(`${TEMPORARY}/`) ? join(h, "temporary", path.slice(TEMPORARY.length + 1)) : path);
const screenshotAt = (name = "Screenshot 1.png") => {
  mkdirSync(join(h, "temporary"), { recursive: true });
  return `${TEMPORARY}/${name}`;
};
const DAY_MS = 24 * 60 * 60 * 1000;
const age = (path, days) => { const then = new Date(Date.now() - days * DAY_MS); utimesSync(path, then, then); };
const fresh = (path) => Date.now() - statSync(path).mtimeMs < 60 * 1000;

function temporary() {
  imaging();
  const inner = globalThis.host.exec;
  const calls = [];
  const ok = { code: 0, stdout: "", stderr: "" };
  globalThis.mapPath = real;
  globalThis.host.exec = async (command, args, options) => {
    if (command !== "tail") calls.push([command, ...args]);
    const mapped = args.map(real);
    if (command === "touch") {
      const now = new Date();
      const flags = mapped.filter((arg) => arg.startsWith("-"));
      for (const path of mapped.filter((arg) => !arg.startsWith("-"))) {
        if (!existsSync(path) && !(flags.includes("-h") && lstatSync(path, { throwIfNoEntry: false }))) {
          if (!flags.includes("-c")) writeFileSync(path, "");
        } else if (flags.includes("-h")) lutimesSync(path, now, now);
        else utimesSync(path, now, now);
      }
      return ok;
    }
    if (command === "cp") {
      copyFileSync(mapped[0], mapped[1]);
      return ok;
    }
    if (command === "find") {
      if (existsSync(mapped[0])) for (const name of readdirSync(mapped[0])) if (Date.now() - lstatSync(join(mapped[0], name)).mtimeMs > KEEP_DAYS * DAY_MS) rmSync(join(mapped[0], name));
      return ok;
    }
    return inner(command, mapped, options);
  };
  return calls;
}
const keptCopy = (bytes, name = "Screenshot 1.png") => join(images(), `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-${name}`);

test("a screenshot dropped from a temporary folder is copied at the drop, attaches as the copy, shows its picture after macOS deletes it, and sends the copy's path", async () => {
  const calls = temporary();
  const hc = claudeAt();
  const shot = screenshotAt();
  const bytes = png(40, 20, "shot");
  writeFileSync(real(shot), bytes);
  const notes = join(h, "notes.txt");
  writeFileSync(notes, "plain");
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: [shot, notes] }, cx);
  await settle();
  const copy = keptCopy(bytes);
  assert.deepEqual(view.files, [copy, notes], "the copy takes the screenshot's place, and the ordinary file stays as it was");
  assert.deepEqual(readFileSync(copy), bytes);
  rmSync(real(shot));
  draw(view);
  await settle();
  const text = draw(view).split("\n");
  assert.equal(pictures().length, 1, "the copy draws as a thumbnail after the original is gone");
  assert.ok(!text.includes("Screenshot 1.png"));
  assert.equal(noteOf(text.join("\n")), undefined);
  assert.ok(!calls.some(([command]) => command === "cp"), "the in-process read was enough");
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(hc), [["send", "--json", "t1", "--", `"${copy}" ${notes}`]]);
});

test("a screenshot that cannot be read is not attached, the dock says why and how to attach it, and its path is never sent", async () => {
  const calls = temporary();
  const hc = claudeAt();
  const shot = screenshotAt("Screenshot 2.png");
  const { view, cx } = await composing();
  typeIn("Look", cx);
  handler("on_drop", "agent-chat")({ paths: [shot, "/Users/me/a.txt"] }, cx);
  await settle();
  assert.deepEqual(view.files, ["/Users/me/a.txt"]);
  assert.ok(calls.some(([command, ...args]) => command === "stat" && args.at(-1) === shot), "the child process was tried after the in-process read failed");
  const note = draw(view).split("\n").find((line) => line.startsWith("Not added"));
  assert.equal(note, "Not added: Screenshot 2.png could not be read, because macOS keeps a screenshot thumbnail's file in a private temporary folder and deletes it soon. Let the thumbnail save to the Desktop first, then drop the saved file.");
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(hc), [["send", "--json", "t1", "--", "Look /Users/me/a.txt"]]);
  assert.ok(!JSON.stringify(sends(hc)).includes("Screenshot 2"));
  handler("on_drop", "agent-chat")({ paths: [shot] }, cx);
  await settle();
  assert.deepEqual(view.files, []);
  assert.ok(draw(view).split("\n").some((line) => line.startsWith("Not added: Screenshot 2.png")), "a drop of only the lost file adds nothing and keeps the note");
});

test("a screenshot dropped on a card's own-answer row attaches the copy to that answer", async () => {
  terminalWith([pickQ]);
  asks("toolu_1");
  temporary();
  const shot = screenshotAt();
  const bytes = png(10, 10, "card");
  writeFileSync(real(shot), bytes);
  const { view, cx } = await open();
  draw(view);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: [shot] }, cx);
  await settle();
  assert.deepEqual(view.answers.get("toolu_1").files, [[keptCopy(bytes)]]);
  assert.deepEqual(view.files, []);
});

test("a kept copy that a saved draft attaches survives the 30-day sweep, and a re-drop refreshes its age", async () => {
  temporary();
  mkdirSync(images(), { recursive: true });
  const bytes = png(12, 12, "old");
  const copy = keptCopy(bytes);
  const orphan = join(images(), "0000000000000000-Old.png");
  writeFileSync(copy, bytes);
  writeFileSync(orphan, bytes);
  age(copy, KEEP_DAYS + 2);
  age(orphan, KEEP_DAYS + 2);
  globalThis.localStorage.setItem("agent-chat.files.t1", JSON.stringify([copy]));
  const { view, cx } = await composing();
  await settle();
  assert.ok(!existsSync(orphan), "the sweep ran and removed an old copy no draft attaches");
  assert.ok(existsSync(copy), "the attached copy survived the sweep");
  assert.ok(fresh(copy));
  assert.deepEqual(view.files, [copy]);
  const shot = screenshotAt();
  writeFileSync(real(shot), bytes);
  age(copy, KEEP_DAYS - 1);
  handler("on_drop", "agent-chat")({ paths: [shot] }, cx);
  await settle();
  assert.deepEqual(view.files, [copy]);
  assert.ok(fresh(copy), "dropping the same screenshot again refreshes its copy's age");
});

test("a draft whose kept copy is already gone does not make an empty file in its place", async () => {
  const calls = temporary();
  mkdirSync(images(), { recursive: true });
  const copy = keptCopy(png(12, 12, "gone"));
  globalThis.localStorage.setItem("agent-chat.files.t1", JSON.stringify([copy]));
  await composing();
  await settle();
  assert.ok(calls.some(([command, ...args]) => command === "touch" && args.at(-1) === copy), "the panel tried to refresh it");
  assert.ok(!existsSync(copy));
});

test("a panel left open refreshes the copies its draft and open cards attach once a day", async () => {
  terminalWith([pickQ]);
  asks("toolu_1");
  temporary();
  const boxBytes = png(12, 12, "box");
  const cardBytes = png(12, 12, "card");
  const cardShot = screenshotAt("Card.png");
  writeFileSync(real(cardShot), cardBytes);
  const { view, cx } = await open();
  draw(view);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: [cardShot] }, cx);
  await settle();
  const boxCopy = keptCopy(boxBytes, "Box.png");
  const cardCopy = keptCopy(cardBytes, "Card.png");
  view.setFiles([boxCopy]);
  writeFileSync(boxCopy, boxBytes);
  assert.deepEqual(view.answers.get("toolu_1").files, [[cardCopy]]);
  age(boxCopy, KEEP_DAYS - 1);
  age(cardCopy, KEEP_DAYS - 1);
  cx.timers[REFRESH_MS](cx);
  await settle();
  assert.ok(fresh(boxCopy), "the box's copy");
  assert.ok(fresh(cardCopy), "the open card's copy");
});

test("a lost screenshot's note joins the note of a path that could not be placed", async () => {
  temporary();
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: [screenshotAt("Screenshot 3.png"), "relative.txt"] }, cx);
  await settle();
  const note = draw(view).split("\n").find((line) => line.startsWith("Nothing added"));
  assert.ok(note.startsWith("Nothing added: the drop held no file path on this computer. "), note);
  assert.ok(note.includes("Not added: Screenshot 3.png could not be read"), note);
  assert.deepEqual(view.files, []);
});

test("a screenshot dropped on a card that closes before its copy is ready says so", async () => {
  terminalWith([pickQ]);
  asks("toolu_1");
  temporary();
  const shot = screenshotAt();
  writeFileSync(real(shot), png(10, 10, "gone"));
  const { view, cx } = await open();
  draw(view);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: [shot] }, cx);
  view.answers.delete("toolu_1");
  await settle();
  assert.ok(draw(view).split("\n").includes("Nothing added: the question card closed before the drop arrived."));
  assert.deepEqual(view.files, []);
});

test("hovering an attachment shows its ×, and the × removes only that one", async () => {
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: ["/a.txt", "/b.txt", "/c.txt"] }, cx);
  draw(view);
  handler("on_hover", "chat-files-1")(true, cx);
  let text = draw(view);
  assert.equal(text.split("\n").filter((line) => line === "×").length, 1);
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-files-1-remove"));
  handler("on_hover", "chat-files-1")(false, cx);
  text = draw(view);
  assert.ok(!text.split("\n").includes("×"), "the × goes when the pointer leaves");
  handler("on_hover", "chat-files-1")(true, cx);
  draw(view);
  clickOn("chat-files-1-remove", cx);
  assert.deepEqual(view.files, ["/a.txt", "/c.txt"]);
  assert.deepEqual(storedFiles(), ["/a.txt", "/c.txt"]);
  draw(view);
  assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-files-1-remove"), "the chip that takes the removed one's place shows no × until it is hovered");
  handler("on_hover", "chat-files-0")(true, cx);
  draw(view);
  clickOn("chat-files-0-remove", cx);
  assert.deepEqual(view.files, ["/c.txt"]);
  draw(view);
  handler("on_hover", "chat-files-0")(true, cx);
  draw(view);
  clickOn("chat-files-0-remove", cx);
  assert.deepEqual(view.files, []);
  assert.equal(storedFiles(), null, "the kept copy goes with the last one");
  draw(view);
  assert.deepEqual(chipIds("chat-files"), []);
});

test("a removed chip's hover does not pass to a chip attached later at its place, in the box or on a card", async () => {
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: ["/a.txt"] }, cx);
  draw(view);
  handler("on_hover", "chat-files-0")(true, cx);
  draw(view);
  clickOn("chat-files-0-remove", cx);
  handler("on_drop", "agent-chat")({ paths: ["/b.txt"] }, cx);
  draw(view);
  assert.deepEqual(chipIds("chat-files"), ["chat-files-0"]);
  assert.ok(!globalThis.handlers.some(([, , id]) => id === "chat-files-0-remove"));
  record("sessions", "t1", "sess-1", 10);
  asks("toolu_1");
  await view.loadCards(cx);
  draw(view);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: ["/c.txt"] }, cx);
  draw(view);
  handler("on_hover", "card-toolu_1-files-0-0")(true, cx);
  draw(view);
  clickOn("card-toolu_1-files-0-0-remove", cx);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: ["/d.txt"] }, cx);
  draw(view);
  assert.deepEqual(chipIds("card-toolu_1-files-0"), ["card-toolu_1-files-0-0"]);
  assert.ok(!globalThis.handlers.some(([, , id]) => id === "card-toolu_1-files-0-0-remove"));
});

test("Option+Tab in a card's answer field passes on with nothing attached, moves onto the answer's attachments with one, and every other key passes on", async () => {
  terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-2", cx);
  draw(view);
  const before = cx.stopped;
  keyOn("card-toolu_1-input", "alt-tab", cx);
  assert.equal(cx.stopped, before);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 }, "the answer field keeps the keys");
  assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_action" && id === "card-toolu_1-input"), "no keymap action is left on the answer field");
  assert.ok(globalThis.styles.findLast(([at, k]) => at === "card-toolu_1-input" && k === "tooltip")[2].includes("⌥⇥"), "the field's tooltip names the key");
  handler("on_drop", "card-toolu_1-stop-2")({ paths: ["/a.txt"] }, cx);
  draw(view);
  const dropped = cx.stopped;
  for (const keystroke of ["shift-tab", "tab", "cmd-o", "cmd-shift-backspace", "enter"]) keyOn("card-toolu_1-input", keystroke, cx);
  assert.equal(cx.stopped, dropped, "Shift+Tab and the box's chords stay the field's own");
  assert.equal(view.chipAt, null);
  keyOn("card-toolu_1-input", "alt-tab", cx);
  assert.equal(cx.stopped, dropped + 1, "with an attachment it moves onto it and stops the key there");
  assert.deepEqual(view.chipAt, { where: { id: "toolu_1", q: 0 }, at: 0 });
});

test("the Files button attaches to the message box while a question card shows a question or its review step, and with no card open", async () => {
  let answer = ["/picked.png"];
  globalThis.host.pickFiles = async () => answer;
  terminalWith([pickQ, otherQ]);
  asks("toolu_1", "t1", [pickQ, otherQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-tab-1", cx);
  draw(view);
  assert.equal(view.activeCard()?.id, "toolu_1");
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(view.files, ["/picked.png"]);
  assert.deepEqual(view.answers.get("toolu_1").files, [[], []]);
  answer = ["rel.png"];
  clickOn("chat-compose-files", cx);
  await settle();
  assert.match(noteOf(draw(view)), /^Nothing added: the picked files held no file path on this computer\.$/);
  answer = ["/review.png"];
  clickOn("card-toolu_1-tab-2", cx);
  draw(view);
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(view.files, ["/picked.png", "/review.png"]);
  assert.deepEqual(view.answers.get("toolu_1").files, [[], []]);
  assert.equal(noteOf(draw(view)), undefined);
  rmSync(questionPath("toolu_1"));
  await view.loadCards(cx);
  draw(view);
  answer = ["/later.png"];
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(view.files, ["/picked.png", "/review.png", "/later.png"]);
});

test("Option+Tab in the box moves the keys onto its attachments: the arrows pick, Backspace removes, and Esc or the last removal goes back to the box", async () => {
  const { view, cx } = await composing();
  draw(view);
  const before = cx.stopped;
  boxKeyDown("alt-tab", cx);
  assert.equal(view.chipAt, null, "with nothing attached, Option+Tab does nothing");
  assert.equal(cx.stopped, before, "and passes the key on");
  handler("on_drop", "agent-chat")({ paths: ["/a.txt", "/b.txt", "/c.txt"] }, cx);
  draw(view);
  boxKeyDown("shift-tab", cx);
  assert.equal(view.chipAt, null, "Shift+Tab stays the text area's own key");
  boxKeyDown("alt-tab", cx);
  assert.equal(cx.stopped, before + 1, "the key that moves stops there");
  assert.equal(view.filesFocus.is_focused(), true);
  assert.deepEqual(view.chipAt, { where: "box", at: 2 });
  let text = draw(view).split("\n");
  assert.ok(text.includes("←/→ pick · Backspace removes · Esc back to typing"));
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-files-2-remove"), "the picked one shows its ×");
  const down = handler("on_key_down", "chat-files");
  const stopped = cx.stopped;
  down({ key: "left", modifiers: {} }, cx);
  assert.deepEqual(view.chipAt, { where: "box", at: 1 });
  down({ key: "j", modifiers: {} }, cx);
  assert.equal(cx.stopped, stopped + 2, "the row keeps every key from the chat");
  down({ key: "backspace", modifiers: {} }, cx);
  assert.deepEqual(view.files, ["/a.txt", "/c.txt"]);
  assert.deepEqual(view.chipAt, { where: "box", at: 1 });
  const focused = globalThis.box.focused;
  down({ key: "escape", modifiers: {} }, cx);
  assert.equal(view.chipAt, null);
  assert.equal(globalThis.box.focused, focused + 1);
  draw(view);
  clickOn("chat-files-0", cx);
  assert.deepEqual(view.chipAt, { where: "box", at: 0 }, "a click on an attachment picks it too");
  draw(view);
  handler("on_key_down", "chat-files")({ key: "delete", modifiers: {} }, cx);
  handler("on_key_down", "chat-files")({ key: "delete", modifiers: {} }, cx);
  assert.deepEqual(view.files, []);
  assert.equal(view.chipAt, null);
  assert.equal(globalThis.box.focused, focused + 2, "the last removal hands the keys back to the box");
});

test("a send adds the attached paths after the text, quoted as needed, and empties the box and its attachments", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  typeIn("Look at these", cx);
  handler("on_drop", "agent-chat")({ paths: ["/a.png", "/My Notes/b.md"] }, cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "Look at these /a.png \"/My Notes/b.md\""]]);
  assert.equal(globalThis.box.text, "");
  assert.deepEqual(view.files, []);
  assert.equal(storedFiles(), null);
});

test("attachments alone make a message: the button reads Send and Enter sends just their paths", async () => {
  const calls = claudeAt();
  const { view, cx } = await composing();
  liveAgents = [{ address: "t1", status: "working" }];
  assert.equal(sendLabel(view), "Stop");
  handler("on_drop", "agent-chat")({ paths: ["/a.png"] }, cx);
  assert.equal(sendLabel(view), "Queue");
  liveAgents = [];
  assert.equal(sendLabel(view), "Send");
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "/a.png"]]);
  assert.deepEqual(view.files, []);
});

test("a refused send keeps the attachments, and one dropped while the send was on its way stays after it", async () => {
  claudeAt({ state: "blocked", kind: "question" });
  const { view, cx } = await composing();
  typeIn("Hold on", cx);
  handler("on_drop", "agent-chat")({ paths: ["/a.png"] }, cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(view.files, ["/a.png"]);
  assert.deepEqual(storedFiles(), ["/a.png"]);
  let release;
  claudeAt({ app: "claude-code", state: "idle" }, () => new Promise((r) => { release = () => r({ code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }); }));
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  handler("on_drop", "agent-chat")({ paths: ["/later.png"] }, cx);
  release();
  await settle();
  assert.deepEqual(view.files, ["/later.png"]);
});

test("the Files button attaches the picked files as chips, a cancel attaches nothing, and a failed picker says so", async () => {
  const picks = [];
  let answer = ["/tmp/one file.png"];
  globalThis.host.pickFiles = async (options) => {
    picks.push(options);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const { view, cx } = await composing();
  typeIn("See", cx);
  draw(view);
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(picks, [{ prompt: "Add", multiple: true }]);
  assert.equal(globalThis.box.text, "See");
  assert.deepEqual(view.files, ["/tmp/one file.png"]);
  draw(view);
  assert.deepEqual(chipIds("chat-files"), ["chat-files-0"]);
  answer = null;
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(view.files, ["/tmp/one file.png"]);
  assert.equal(noteOf(draw(view)), undefined);
  answer = new Error("no picker");
  clickOn("chat-compose-files", cx);
  await settle();
  assert.match(noteOf(draw(view)), /^Nothing added: the file picker failed\.$/);
});

test("i moves the keyboard into the box, the chat's keys leave typing alone, and Esc hands the keys back to the chat", async () => {
  const { view, cx } = await composing();
  press(view, cx, "i");
  assert.equal(globalThis.box.focused, 1);
  globalThis.box.handlers.focus({}, cx);
  const selected = view.state.selected;
  const stopped = cx.stopped;
  for (const key of ["j", "k", "enter", "a", "g", "space"]) press(view, cx, key);
  assert.deepEqual([view.state.selected, cx.stopped, commands.length], [selected, stopped, 0]);
  press(view, cx, "escape");
  assert.deepEqual([globalThis.box.blurred, cx.stopped, commands.length], [1, stopped + 1, 0]);
  globalThis.box.handlers.blur({}, cx);
  press(view, cx, "k");
  assert.notEqual(view.state.selected, selected);
});

test("the chat keeps following its newest content as the box grows, and a send brings a scrolled-up chat back to the end", async () => {
  claudeAt();
  const { view, cx } = await composing();
  scrolled = [];
  typeIn("one\ntwo\nthree\nfour", cx);
  draw(view);
  assert.deepEqual(scrolled, [2]);
  at(0, 100, 500);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  assert.equal(view.stick.pinned, false);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, []);
  pressEnter(cx);
  await settle();
  assert.equal(view.stick.pinned, true);
  draw(view);
  assert.deepEqual(scrolled, [2]);
});

test("the chat takes all the height the dock leaves, and the dock sits at the very bottom", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  launched("top", "ag-top");
  asks("toolu_1");
  const { view } = await open();
  draw(view);
  const styles = (id) => globalThis.styles.filter(([at]) => at === id).map(([, ...rest]) => rest);
  const root = globalThis.tree.filter(([parent]) => parent === "agent-chat").map(([, kid]) => kid);
  assert.deepEqual(root, ["chat-wheel", "chat-cards", "chat-composer", "chat-agents", "chat-agents-list"]);
  const grows = root.filter((id) => styles(id).some(([k]) => k === "flex_1"));
  assert.deepEqual(grows, ["chat-wheel"], "only the chat grows, so the dock is pushed to the bottom");
  assert.deepEqual(styles("chat-wheel"), [["relative"], ["flex_1"], ["min_h", 0]]);
  assert.deepEqual(styles("chat-rows"), [["absolute"], ["inset_0"], ["overflow_y_scroll"]], "the scroll area fills the chat's box");
  assert.deepEqual(styles("scrollbar:chat-rows"), [["absolute"], ["inset_0"]]);
  assert.deepEqual(globalThis.styles.filter(([, k]) => k === "overflow_y_scrollbar"), [], "overflow_y_scrollbar wraps its element, and the wrapper drops the flex sizing");
  for (const id of ["chat-agents", "chat-cards", "chat-composer"]) assert.ok(styles(id).some(([k]) => k === "flex_none"), id);
});

test("a file dropped on a card's own-answer row attaches to that answer, keeps the drop from the pane, and the card types its path as the answer", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  const stopped = cx.stopped;
  handler("on_drop", "card-toolu_1-stop-2")({ paths: ["/Users/me/Shot 1.png"] }, cx);
  assert.equal(cx.stopped, stopped + 1, "the pane's own drop does not take it a second time");
  assert.deepEqual(view.answers.get("toolu_1").files, [["/Users/me/Shot 1.png"]]);
  assert.equal(view.answers.get("toolu_1").texts[0], "");
  assert.deepEqual(view.files, []);
  draw(view);
  assert.deepEqual(chipIds("card-toolu_1-files-0"), ["card-toolu_1-files-0-0"]);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which framework?": "\"/Users/me/Shot 1.png\"" });
});

test("a multi-select answer with a pick, own text holding a comma and an attached file with a space in its path submits from the card, and Claude receives exactly that answer", async () => {
  const sim = terminalWith([manyQ]);
  asks("toolu_1", "t1", [manyQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-0", cx);
  draw(view);
  clickOn("card-toolu_1-stop-3", cx);
  globalThis.input.text = "Types did not run, the hint is off";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  handler("on_drop", "card-toolu_1-stop-3")({ paths: ["/Users/me/Screen Shot 1.png"] }, cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which checks?": "Lint, \"Types did not run, the hint is off \\\"/Users/me/Screen Shot 1.png\\\"\"" });
});

const liveQ = { question: "After the restart, which of these checks worked? Tick each one that behaved as described, and add a note under Other for anything that did not.", header: "Live checks", multiSelect: true, options: [{ label: "Multi-select sends", description: "A multi-select card sent with picks, your own text and an attachment, and Claude got the answer." }, { label: "Cmd+O and Clear", description: "Cmd+O in the message box opened the file picker with no 'o' typed, and Cmd+Shift+Backspace cleared the text and attachments." }, { label: "Option+Tab", description: "Option+Tab moved to an attachment in the box and in a card's own-answer field, and did nothing with no attachment. Tab and Shift+Tab acted as the text box's own keys." }, { label: "Hint and Enter", description: "The light hint sat where the first letter appears, 8 lines grew the box with none cut off, Enter sent and Shift+Enter added a line." }] };
const sendNotes = async (view) => {
  await view.noting;
  return (notesOf()?.entries ?? []).filter((e) => e.reason.startsWith("send") || e.reason === "card press").map(({ reason, card, how, outcome }) => ({ reason, card, how, outcome }));
};
const resultNote = async (view, card) => (await sendNotes(view)).some((e) => e.reason === "send result" && (!card || e.card === card));

test("Send answer clicked on a one-question multi-select card with four options, own text and an attachment submits it, and the notes file records the press and its result", async () => {
  const sim = terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-0", cx);
  draw(view);
  clickOn("card-toolu_1-stop-2", cx);
  draw(view);
  clickOn("card-toolu_1-stop-4", cx);
  globalThis.input.text = "Send does nothing";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  handler("on_drop", "card-toolu_1-stop-4")({ paths: ["/Users/me/Shot.png"] }, cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view));
  assert.deepEqual(sim.result.answers, { [liveQ.question]: "Multi-select sends, Option+Tab, Send does nothing /Users/me/Shot.png" });
  assert.deepEqual(await sendNotes(view), [
    { reason: "send press", card: "toolu_1", how: "click", outcome: "sending" },
    { reason: "send result", card: "toolu_1", how: undefined, outcome: "sent" },
  ]);
});

test("Enter on Send answer of a one-question multi-select card submits the options ticked with Space, and the notes file records a key press", async () => {
  const sim = terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  for (const key of ["space", "j", "j", "space", "j", "j", "j"]) press(view, cx, key);
  assert.equal(view.answers.get("toolu_1").cursor, 5);
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view));
  assert.deepEqual(sim.result.answers, { [liveQ.question]: "Multi-select sends, Option+Tab" });
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.how, e.outcome]), [["send press", "key", "sending"], ["send result", undefined, "sent"]]);
});

test("while the message box holds the keyboard the card does not claim the keys, Enter reaches the box instead of Send, and after Esc Enter on Send submits", async () => {
  const sim = terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-1", cx);
  view.cardAct("toolu_1", "last", cx);
  view.cardAct("toolu_1", "prev", cx);
  view.cardAct("toolu_1", "prev", cx);
  globalThis.box.handlers.focus({}, cx);
  const lines = draw(view).split("\n");
  assert.ok(lines.includes("Press Esc to leave the message box, then a or Tab to answer"), "the hint says how to reach the card");
  assert.ok(!lines.some((line) => line.startsWith("j/k move")), "the card does not show its key hint while the box has the keys");
  press(view, cx, "enter");
  await settle();
  assert.deepEqual(await sendNotes(view), [], "Enter in the box is not a press of Send");
  press(view, cx, "escape");
  globalThis.box.handlers.blur({}, cx);
  assert.ok(draw(view).split("\n").some((line) => line.startsWith("j/k move")));
  press(view, cx, "enter");
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { [liveQ.question]: "Cmd+O and Clear" });
});

test("while a card's attachments hold the keyboard the card does not show its key hint", async () => {
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  handler("on_drop", "card-toolu_1-stop-4")({ paths: ["/a.png"] }, cx);
  draw(view);
  clickOn("card-toolu_1-files-0-0", cx);
  const lines = draw(view).split("\n");
  assert.ok(lines.includes("←/→ pick · Backspace removes · Esc back to typing"));
  assert.ok(!lines.some((line) => line.startsWith("j/k move")));
});

test("a click on Send answer of a card this panel no longer holds says so under the box and notes the press, instead of doing nothing", async () => {
  terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-0", cx);
  draw(view);
  rmSync(questionPath("toolu_1"));
  await view.loadCards(cx);
  clickOn("card-toolu_1-send", cx);
  assert.ok(draw(view).split("\n").includes("That question is no longer open in this panel. If the terminal still asks it, answer it there."));
  assert.deepEqual(await sendNotes(view), [{ reason: "card press", card: "toolu_1", how: "click", outcome: "no open card" }]);
});

test("Send answer with nothing ticked notes the press as unanswered, and a send the terminal refuses notes why it stopped, as the card shows", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-send", cx);
  assert.ok(draw(view).split("\n").includes("Not sent: pick an option or type your own answer first."));
  clickOn("card-toolu_1-stop-3", cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(() => Boolean(view.answers.get("toolu_1")?.stopped));
  await settle();
  assert.ok(draw(view).split("\n").includes("Did not type: the terminal is not waiting on a question. Answer in the terminal."));
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.how, e.outcome]), [
    ["send press", "click", "unanswered"],
    ["send press", "click", "sending"],
    ["send result", undefined, "stopped: the terminal is not waiting on a question"],
  ]);
  assert.ok(!draw(view).split("\n").includes("Send answer"), "a stopped card shows no Send answer button");
  const shown = shownStops(view, "toolu_1", cx);
  assert.deepEqual([...shown].sort(), [0, 1, 2, 3, 4, 5], "the options, the own-answer row and Answer in terminal are drawn");
  assert.equal(view.answers.get("toolu_1").cursor, 5, "the cursor that sat on Send moved to Answer in terminal");
  const reached = new Set();
  for (const key of ["j", "j", "j", "j", "j", "j", "j", "k", "k", "k", "k", "k", "k", "k", "end", "home"]) {
    press(view, cx, key);
    reached.add(view.answers.get("toolu_1").cursor);
  }
  press(view, cx, "tab");
  press(view, cx, "tab");
  reached.add(view.answers.get("toolu_1").cursor);
  assert.deepEqual([...reached].sort(), [...shown].sort(), "j, k and Tab reach every shown control and no hidden one");
  press(view, cx, "end");
  press(view, cx, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }], "Answer in terminal still works by key");
  await settle();
  assert.equal((await sendNotes(view)).length, 3, "no key reaches a Send stop on a stopped card");
  assert.ok(draw(view).split("\n").includes("Did not type: the terminal is not waiting on a question. Answer in the terminal."), "the stop stays on the card");
});

test("a stopped card with two questions draws and reaches only its shown stops on a question tab, and only Answer in terminal on the review tab", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
  asks("toolu_1", "t1", [manyQ, otherQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-cancel", cx);
  await until(() => Boolean(view.answers.get("toolu_1")?.stopped));
  const card = view.cards.find((c) => c.id === "toolu_1");
  const state = view.answers.get("toolu_1");
  assert.equal(state.tab, 0);
  const list = stops(card, 0, state.stopped);
  assert.deepEqual(list, [{ q: 0, option: 0 }, { q: 0, option: 1 }, { q: 0, option: 2 }, { q: 0, other: true }, { q: 0, next: true }, { back: true }]);
  const drawn = draw(view);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "card-toolu_1-cancel"), "no Cancel question button");
  assert.ok(drawn.split("\n").includes("Answer in terminal") && drawn.split("\n").includes("Next"));
  const shown = shownStops(view, "toolu_1", cx);
  assert.deepEqual([...shown].sort(), list.map((_s, n) => n));
  const reached = new Set();
  for (const key of ["home", "j", "j", "j", "j", "j", "j", "k", "k", "k", "k", "k", "k", "end", "home"]) {
    press(view, cx, key);
    reached.add(view.answers.get("toolu_1").cursor);
  }
  press(view, cx, "tab");
  press(view, cx, "tab");
  reached.add(view.answers.get("toolu_1").cursor);
  assert.deepEqual([...reached].sort(), [...shown].sort());
  press(view, cx, "right");
  press(view, cx, "right");
  assert.equal(view.answers.get("toolu_1").tab, 2);
  draw(view);
  for (const id of ["card-toolu_1-send", "card-toolu_1-cancel"]) assert.ok(!globalThis.tree.some(([, kid]) => kid === id), `${id} is not drawn`);
  assert.deepEqual([...shownStops(view, "toolu_1", cx)], [0]);
  assert.deepEqual(stops(card, 2, view.answers.get("toolu_1").stopped)[view.answers.get("toolu_1").cursor], { back: true });
  press(view, cx, "j");
  assert.equal(view.answers.get("toolu_1").cursor, 0);
});

test("a Cancel that stops typing leaves the cursor on Answer in terminal, the last stop the stopped card shows", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-cancel", cx);
  await until(() => Boolean(view.answers.get("toolu_1")?.stopped));
  assert.ok(!shownStops(view, "toolu_1", cx).has(6));
  assert.equal(view.answers.get("toolu_1").cursor, 5);
  press(view, cx, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
});

test("a second press of Send answer while the card types its first answer is noted as busy, and the first send still goes through", async () => {
  const sim = terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-1", cx);
  draw(view);
  const typing = globalThis.host.hc;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.host.hc = async (args) => { await held; return typing(args); };
  clickOn("card-toolu_1-send", cx);
  await until(() => view.answers.get("toolu_1")?.sending === true);
  clickOn("card-toolu_1-send", cx);
  release();
  await until(cardGone(view));
  await until(() => resultNote(view));
  assert.deepEqual(sim.result.answers, { [liveQ.question]: "Cmd+O and Clear" });
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.how, e.outcome]), [
    ["send press", "click", "sending"],
    ["send press", "click", "busy"],
    ["send result", undefined, "sent"],
  ]);
});

for (const how of ["key", "click"]) {
  test(`Submit answers on the review tab of a card with two questions, pressed by ${how}, sends both answers and notes the press and its result`, async () => {
    const sim = terminalWith([pickQ, manyQ]);
    asks("toolu_1", "t1", [pickQ, manyQ]);
    const { view, cx } = await open();
    draw(view);
    clickOn("card-toolu_1-stop-0", cx);
    draw(view);
    clickOn("card-toolu_1-tab-1", cx);
    draw(view);
    clickOn("card-toolu_1-stop-0", cx);
    draw(view);
    clickOn("card-toolu_1-tab-2", cx);
    assert.ok(draw(view).split("\n").includes("Review your answers"));
    if (how === "key") press(view, cx, "enter");
    else clickOn("card-toolu_1-send", cx);
    await until(cardGone(view));
    await until(() => resultNote(view));
    assert.deepEqual(sim.result.answers, { "Which framework?": "React", "Which checks?": "Lint" });
    assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.how, e.outcome]), [["send press", how, "sending"], ["send result", undefined, "sent"]]);
  });
}

test("while the box's own attachments hold the keyboard with a card open, the card shows no key hint and Enter there is no press of Send", async () => {
  terminalWith([liveQ]);
  asks("toolu_1", "t1", [liveQ]);
  const { view, cx } = await open();
  view.setFiles(["/a.txt"]);
  draw(view);
  boxKeyDown("alt-tab", cx);
  assert.equal(view.filesFocus.is_focused(), true);
  const lines = draw(view).split("\n");
  assert.ok(!lines.some((line) => line.startsWith("j/k move")), "the card does not claim the keys");
  keyOn("chat-files", "enter", cx);
  await settle();
  assert.deepEqual(await sendNotes(view), []);
  assert.ok(view.cards.some((card) => card.id === "toolu_1"));
});

test("a file dropped anywhere on the pane while a question card is open attaches to the message box, leaves the card's answer alone, and a drop with no usable path changes nothing", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-stop-2", cx);
  globalThis.input.text = "See here";
  globalThis.input.handlers.change({}, cx);
  draw(view);
  assert.equal(view.activeCard()?.id, "toolu_1");
  handler("on_drop", "agent-chat")({ paths: ["/tmp/a.png"] }, cx);
  assert.equal(globalThis.input.text, "See here");
  assert.deepEqual(view.files, ["/tmp/a.png"]);
  assert.deepEqual(view.answers.get("toolu_1").files, [[]], "the card's answer gets nothing");
  handler("on_drop", "agent-chat")({ paths: ["a.png"] }, cx);
  assert.deepEqual(view.files, ["/tmp/a.png"]);
  assert.ok(draw(view).split("\n").includes("Nothing added: the drop held no file path on this computer."));
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which framework?": "See here" });
});

test("on a card with several questions a pane drop attaches to the message box on a question's tab and on the review step", async () => {
  terminalWith([pickQ, otherQ]);
  asks("toolu_1", "t1", [pickQ, otherQ]);
  const { view, cx } = await open();
  draw(view);
  clickOn("card-toolu_1-tab-1", cx);
  handler("on_drop", "agent-chat")({ paths: ["/b.png"] }, cx);
  assert.deepEqual(view.files, ["/b.png"]);
  draw(view);
  clickOn("card-toolu_1-tab-2", cx);
  handler("on_drop", "agent-chat")({ paths: ["/c.png"] }, cx);
  assert.deepEqual(view.files, ["/b.png", "/c.png"]);
  assert.deepEqual(view.answers.get("toolu_1").files, [[], []]);
  const text = draw(view).split("\n");
  assert.equal(noteOf(text.join("\n")), undefined);
  assert.ok(text.includes("→ Not answered yet"), "the review shows no attachment as an answer");
});

const permissionPath = (id) => join(bridge(), "permissions", `${id}.json`);
const curl = { command: "curl --version", description: "Print curl version" };

function asksPermission(id = "toolu_P", extra = {}) {
  mkdirSync(join(bridge(), "permissions"), { recursive: true });
  writeFileSync(permissionPath(id), JSON.stringify({ protocol: 1, id, terminal: "t1", session_id: "sess-1", asked_at: Date.now(), tool_name: "Bash", tool_input: curl, ...extra }));
}

function promptIn(options = {}, { id = "toolu_P", write = true } = {}) {
  record("sessions", "t1", "sess-1", 10);
  if (!existsSync(transcript())) writeFileSync(transcript(), jsonl([prompt("u1", "Run curl")]));
  const sim = permissionPrompt(options);
  let written = false;
  globalThis.host.hc = async (args) => {
    const out = await sim.hc(args);
    if (sim.result && !written && write) {
      written = true;
      appendFileSync(transcript(), jsonl([
        assistant(`a-${id}`, [{ type: "tool_use", id, name: "Bash", input: curl }]),
        { ...user(`r-${id}`, [{ type: "tool_result", tool_use_id: id, content: "done", ...(sim.result.decision === "reject" ? { is_error: true } : {}) }]), permissionDecision: { decision: sim.result.decision } },
      ]));
    }
    return out;
  };
  return sim;
}

const permissionGone = (view, id = "toolu_P") => () => !view.cards.some((card) => card.id === id) && !existsSync(permissionPath(id));

async function tick(view, cx, times = 1) {
  for (let n = 0; n < times; n += 1) {
    await view.inspecting;
    const from = cx.tasks.length;
    cx.timers[1000](cx);
    await Promise.all(cx.tasks.slice(from));
    await view.inspecting;
  }
}

async function openReady() {
  const opened = await open();
  await opened.view.inspecting;
  return opened;
}

test("while a permission card is open, a pane drop and the Files button attach to the box", async () => {
  globalThis.host.pickFiles = async () => ["/b.png"];
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  assert.equal(view.visible()[0]?.kind, "permission");
  handler("on_drop", "agent-chat")({ paths: ["/a.png"] }, cx);
  assert.deepEqual(view.files, ["/a.png"]);
  clickOn("chat-compose-files", cx);
  await settle();
  assert.deepEqual(view.files, ["/a.png", "/b.png"]);
});

test("a card's attachments show under its own answer, the × or the keys remove them, and Esc goes back to typing the answer", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  handler("on_drop", "card-toolu_1-stop-2")({ paths: ["/a.txt", "/b.txt", "/c.txt"] }, cx);
  draw(view);
  handler("on_hover", "card-toolu_1-files-0-0")(true, cx);
  draw(view);
  clickOn("card-toolu_1-files-0-0-remove", cx);
  assert.deepEqual(view.answers.get("toolu_1").files, [["/b.txt", "/c.txt"]]);
  draw(view);
  clickOn("card-toolu_1-stop-2", cx);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 });
  draw(view);
  keyOn("card-toolu_1-input", "alt-tab", cx);
  assert.equal(view.typing, null);
  assert.equal(view.cardFilesFocus.is_focused(), true);
  assert.deepEqual(view.chipAt, { where: { id: "toolu_1", q: 0 }, at: 1 });
  draw(view);
  handler("on_key_down", "card-toolu_1-files-0")({ key: "backspace", modifiers: {} }, cx);
  assert.deepEqual(view.answers.get("toolu_1").files, [["/b.txt"]]);
  draw(view);
  handler("on_key_down", "card-toolu_1-files-0")({ key: "escape", modifiers: {} }, cx);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 });
  globalThis.input.handlers.blur({}, cx);
  draw(view);
  clickOn("card-toolu_1-send", cx);
  await until(cardGone(view));
  await until(() => resultNote(view, "toolu_1"));
  assert.deepEqual(sim.result.answers, { "Which framework?": "/b.txt" });
});

test("a permission prompt shows a card with the terminal prompt's own options, a warning on each lasting one, and the note rows", async () => {
  promptIn();
  asksPermission();
  const { view } = await openReady();
  const text = draw(view);
  for (const part of ["Claude asks for permission", "Bash", "curl --version", ...BASH_ROWS, "1.", "4.", "Yes, and tell Claude what to do next…", "No, and tell Claude what to do differently…", "Answer in terminal"]) assert.ok(text.includes(part), part);
  assert.ok(text.includes("⚠ Saves a permission rule, so Claude Code stops asking for this."));
  assert.ok(text.includes("⚠ Changes the permission mode, so Claude Code stops asking for prompts like this."));
  assert.equal(text.split("\n").filter((line) => line.startsWith("⚠")).length, 2);
});

test("a permission card stays out of view until Herdr reports its prompt, and then shows the prompt's options", async () => {
  const sim = promptIn();
  sim.state = "working";
  asksPermission();
  const { view, cx } = await openReady();
  let text = draw(view);
  assert.ok(!text.includes("Claude asks for permission") && !text.includes("Yes"));
  assert.deepEqual(view.visible(), []);
  sim.state = "blocked";
  await tick(view, cx);
  text = draw(view);
  assert.ok(text.includes("Claude asks for permission") && text.includes(BASH_ROWS[1]));
});

test("a permission file for a prompt that never shows, as when another hook decides it, plays no sound and posts no toast, and the prompt showing later alerts once", async () => {
  shownWindow = { visible: false, active: false };
  const sim = promptIn();
  sim.state = "working";
  const { view, cx } = await openReady();
  await pulse(cx);
  asksPermission();
  await view.loadCards(cx);
  await tick(view, cx);
  await pulse(cx);
  await pulse(cx);
  assert.deepEqual([sounds, notes.length], [[], 0]);
  assert.ok(beatsOf().every((beat) => beat.showing.length === 0));
  sim.state = "blocked";
  await tick(view, cx);
  await pulse(cx);
  await pulse(cx);
  assert.deepEqual([sounds, notes.length], [["blocked"], 1]);
});

test("a card whose prompt comes back before the third check resets its count and stays", async () => {
  const sim = promptIn({}, { write: false });
  asksPermission();
  const { view, cx } = await openReady();
  sim.state = "working";
  await tick(view, cx, 2);
  assert.equal(view.answers.get("toolu_P").away, 2);
  sim.state = "blocked";
  await tick(view, cx);
  assert.equal(view.answers.get("toolu_P").away, 0);
  sim.state = "working";
  await tick(view, cx, 2);
  assert.ok(existsSync(permissionPath("toolu_P")) && view.cards.length === 1);
});

test("a card that is typing is not counted away, however long its prompt is gone", async () => {
  const sim = promptIn({}, { write: false });
  asksPermission();
  const { view, cx } = await openReady();
  view.answers.set("toolu_P", { ...view.answers.get("toolu_P"), sending: true });
  sim.state = "working";
  await tick(view, cx, 3);
  assert.ok(existsSync(permissionPath("toolu_P")));
  assert.equal(view.answers.get("toolu_P").away, 0);
});

test("left and right pass through on a permission card, and leave its state alone", async () => {
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  press(view, cx, "j");
  assert.deepEqual([cx.stopped, view.zone, view.answers.get("toolu_P").cursor], [1, "card", 1]);
  const before = { ...view.answers.get("toolu_P") };
  const stopped = cx.stopped;
  press(view, cx, "left");
  press(view, cx, "right");
  assert.equal(cx.stopped, stopped);
  assert.deepEqual(view.answers.get("toolu_P"), before);
});

for (const leave of ["Esc", "blur"]) {
  test(`${leave} on a permission card's note row keeps the note and types nothing`, async () => {
    const sim = promptIn();
    asksPermission();
    const { view, cx } = await openReady();
    draw(view);
    press(view, cx, "end");
    press(view, cx, "k");
    press(view, cx, "space");
    assert.deepEqual(view.typing, { id: "toolu_P", q: "no" });
    globalThis.input.text = "use ls instead";
    globalThis.input.handlers.change({}, cx);
    if (leave === "Esc") press(view, cx, "escape");
    else globalThis.input.handlers.blur({}, cx);
    await settle();
    assert.equal(view.typing, null);
    assert.deepEqual(typedKeys(sim), []);
    assert.equal(view.answers.get("toolu_P").texts.no, "use ls instead");
    assert.ok(existsSync(permissionPath("toolu_P")));
  });
}

test("the panel sweeps the call records of a gone terminal or an old session, and keeps the live session's", async () => {
  promptIn();
  const calls = (terminal) => join(bridge(), "calls", terminal);
  for (const [terminal, session] of [["t9", "s-9"], ["t1", "sess-1"]]) {
    mkdirSync(calls(terminal), { recursive: true });
    writeFileSync(join(calls(terminal), "main.json"), JSON.stringify({ protocol: 1, terminal, session_id: session, agent_id: null, tool_use_id: "toolu_x", tool_name: "Bash", tool_input: { command: "ls" }, at: 1 }));
  }
  writeFileSync(join(calls("t1"), "a1.json"), JSON.stringify({ protocol: 1, terminal: "t1", session_id: "sess-0", agent_id: "a1", tool_use_id: "toolu_y", tool_name: "Bash", tool_input: { command: "ls" }, at: 1 }));
  await openReady();
  assert.equal(existsSync(calls("t9")), false);
  assert.deepEqual(readdirSync(calls("t1")), ["main.json"]);
});

test("an AskUserQuestion permission file and a permission prompt with no hook file, such as folder trust, show no approval card", async () => {
  promptIn();
  asksPermission("toolu_Q", { tool_name: "AskUserQuestion", tool_input: { questions: [pickQ] } });
  const { view, cx } = await openReady();
  await tick(view, cx);
  assert.deepEqual(view.cards, []);
  assert.ok(!draw(view).includes("Claude asks for permission"));
});

test("picking an option on the card types its digit into the asking terminal, and the card goes", async () => {
  const sim = promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  clickOn("card-toolu_P-row-2", cx);
  await until(permissionGone(view));
  await until(() => resultNote(view, "toolu_P"));
  assert.deepEqual(typedKeys(sim), ["2"]);
  assert.equal(sim.result.label, BASH_ROWS[1]);
  assert.ok(sim.calls.every((args) => args[1] === "t1"));
});

test("Yes with a note types Tab on Yes and pastes the note from the card", async () => {
  const sim = promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  press(view, cx, "j");
  press(view, cx, "enter");
  assert.deepEqual(view.typing, { id: "toolu_P", q: "yes" });
  globalThis.input.text = "then reply DONE";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  await until(permissionGone(view));
  await until(() => resultNote(view, "toolu_P"));
  assert.deepEqual(typedKeys(sim), ["tab", "send:then reply DONE"]);
  assert.deepEqual([sim.result.row, sim.result.text], [1, "then reply DONE"]);
});

test("No with a note moves to No in the prompt, and Claude gets the rejection with the note", async () => {
  const sim = promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  press(view, cx, "end");
  press(view, cx, "k");
  press(view, cx, "space");
  assert.deepEqual(view.typing, { id: "toolu_P", q: "no" });
  globalThis.input.text = "do not run it";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  await until(permissionGone(view));
  await until(() => resultNote(view, "toolu_P"));
  assert.deepEqual(typedKeys(sim), ["down", "down", "down", "tab", "send:do not run it"]);
  assert.equal(sim.result.decision, "reject");
});

test("a card whose prompt differs from the terminal types nothing and leaves the prompt to the terminal", async () => {
  const sim = promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  sim.cursor = 3;
  clickOn("card-toolu_P-row-1", cx);
  await until(() => view.answers.get("toolu_P").stopped);
  assert.deepEqual(typedKeys(sim), []);
  assert.ok(draw(view).includes("Did not type: the prompt's cursor has moved. Answer in the terminal."));
  assert.ok(existsSync(permissionPath("toolu_P")));
  assert.deepEqual([...shownStops(view, "toolu_P", cx)], [0], "the stopped card draws only Answer in terminal");
  for (const key of ["j", "j", "k", "end", "home"]) {
    press(view, cx, key);
    assert.equal(view.answers.get("toolu_P").cursor, 0, `${key} keeps the cursor on Answer in terminal`);
  }
  press(view, cx, "enter");
  assert.deepEqual(commands.at(-1), ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(typedKeys(sim), []);
});

test("a permission card that stops on a later row pulls the cursor back to Answer in terminal before any key", async () => {
  const sim = promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  press(view, cx, "a");
  const rows = permissionStops(view.answers.get("toolu_P").prompt);
  const second = rows.findIndex((stop) => stop.row === 2 && !stop.amend);
  assert.ok(second > 0);
  for (let n = 0; n < second; n += 1) press(view, cx, "j");
  assert.equal(view.answers.get("toolu_P").cursor, second);
  sim.cursor = 3;
  press(view, cx, "enter");
  await until(() => view.answers.get("toolu_P").stopped);
  assert.equal(view.answers.get("toolu_P").cursor, 0);
  assert.deepEqual(typedKeys(sim), []);
});

test("a plain No or Esc in the terminal, which runs no hook, clears the card once the prompt has left for three checks", async () => {
  const sim = promptIn({}, { write: false });
  asksPermission();
  const { view, cx } = await openReady();
  assert.equal(view.cards.length, 1);
  await sim.hc(["keys", "t1", "esc", "--json"]);
  await tick(view, cx, 2);
  assert.equal(view.cards.length, 1);
  await tick(view, cx);
  await until(permissionGone(view));
});

test("the card goes as soon as the transcript holds the call's result, answered in the terminal", async () => {
  promptIn({}, { write: false });
  asksPermission();
  const { view, cx } = await openReady();
  appendFileSync(transcript(), jsonl([
    assistant("a-P", [{ type: "tool_use", id: "toolu_P", name: "Bash", input: curl }]),
    { ...user("r-P", [{ type: "tool_result", tool_use_id: "toolu_P", content: "Not run · rejected", is_error: true }]), permissionDecision: { decision: "reject" } },
  ]));
  await view.sync(cx, null);
  await until(permissionGone(view));
});

test("a sub-agent's card names the agent and types into the prompt from that agent", async () => {
  const sim = promptIn({ agent: "general-purpose" }, { write: false });
  asksPermission("toolu_P", { agent_id: "a7cc", agent_type: "general-purpose" });
  const { view, cx } = await openReady();
  const text = draw(view);
  assert.ok(text.includes("The general-purpose agent asks for permission"));
  clickOn("card-toolu_P-row-1", cx);
  await until(permissionGone(view));
  await until(() => resultNote(view, "toolu_P"));
  assert.deepEqual(typedKeys(sim), ["1"]);
});

test("a permission card that arrives while the window is hidden alerts once with a toast that names the call", async () => {
  shownWindow = { visible: false, active: false };
  promptIn();
  const { cx } = await open();
  await pulse(cx);
  asksPermission();
  await pulse(cx);
  await pulse(cx);
  assert.deepEqual(sounds, ["blocked"]);
  assert.deepEqual([notes.length, notes[0].title, notes[0].body], [1, "Claude asks for permission", "Bash: curl --version"]);
});

test("the message box sends nothing while a permission card is open, and says why", async () => {
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  await until(() => view.visible()[0]?.kind === "permission");
  globalThis.box.text = "hello";
  view.sendNow(cx);
  await settle();
  assert.ok(draw(view).includes("Not sent: Claude is asking for permission, so answer the card first. Your text stays in the box."));
});

test("a permission file that arrives while the panel runs shows its card on the bridge watch", async () => {
  promptIn();
  const { view } = await openReady();
  assert.deepEqual(view.cards, []);
  asksPermission();
  watches.filter((w) => w.dir === bridge() && !w.cancelled).at(-1).fire([permissionPath("toolu_P")]);
  await until(() => view.cards.some((card) => card.id === "toolu_P") && view.answers.get("toolu_P").prompt);
  assert.ok(draw(view).includes(BASH_ROWS[1]));
});

test("a zoomed chat leaves the keyboard with a question card's answer row while it is being typed in", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  for (const key of ["j", "j", "enter"]) press(view, cx, key);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 }, "typing in the answer row");
  livePanes = livePanes.map((p) => (p.pane === "chat1" ? { ...p, zoomed: true, focused: true } : p));
  view.h.focused = false;
  cx.timers[250](cx);
  assert.equal(view.h.is_focused(), false);
  assert.equal(view.composing, false, "the message box plays no part");
});

test("Esc and Answer in terminal on a permission card switch to the terminal view while the chat is zoomed", async () => {
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  draw(view);
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", zoomed: true, focused: true }];
  commands = [];
  press(view, cx, "end");
  press(view, cx, "enter");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]], "Answer in terminal");
  assert.ok(view.cards.some((card) => card.id === "toolu_P"), "the card stays");
  commands = [];
  press(view, cx, "escape");
  press(view, cx, "escape");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]], "Esc to the chat, then Esc out of it");
});

const queueOp = (operation, content, extra = {}) => ({ type: "queue-operation", operation, timestamp: "2026-11-28T15:47:13.334Z", sessionId: "sess-1", ...(content === undefined ? {} : { content }), ...extra });
const absorbed = (uuid, text) => hook(uuid, { type: "queued_command", prompt: text, source_uuid: `src-${uuid}`, delivery_id: `del-${uuid}`, commandMode: "prompt", origin: { kind: "human" }, timestamp: "2026-11-28T15:47:13.285Z", humanTurn: true });
const queuedRows = (view) => view.list.filter((row) => row.item.queued).map((row) => row.item.detail);

function hcFor(keys) {
  const calls = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t1", status: { app: "claude-code", state: "working" } }), stderr: "" };
    if (args[0] === "keys") return keys(args);
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return calls;
}

async function queuedChat(extra = []) {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Run the checks."), assistant("a1", [{ type: "tool_use", id: "t-run", name: "Bash", input: { command: "npm test" } }]), queueOp("enqueue", "Also check images."), ...extra]));
  const opened = await open();
  draw(opened.view);
  return opened;
}

test("a queued prompt row shows Queued, a Send now button with its key, that it sends every queued message and what happens to a running tool, and a sent prompt shows none of them", async () => {
  const { view } = await queuedChat();
  assert.deepEqual(queuedRows(view), ["Also check images."]);
  const text = draw(view);
  const key = view.list.find((row) => row.item.queued).key;
  assert.ok(text.includes("Queued") && text.includes("Send now (s)") && text.includes("Sends every queued message, not only this one. A tool running in the foreground moves to the background."));
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === `send-now-${key}`));
  assert.deepEqual(globalThis.markdown.map(([, md]) => md), ["Run the checks.", "Also check images."]);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "queued-line-u1:0"));
  assert.equal(text.split("\n").filter((line) => line === "Queued").length, 1);
});

test("Send now checks the terminal, then presses ctrl+enter in it, and a click on it does not toggle the row", async () => {
  const { view, cx } = await queuedChat();
  const calls = hcFor(() => ({ code: 0, stdout: JSON.stringify({ status: "working", turn: 1 }), stderr: "" }));
  const key = view.list.find((row) => row.item.queued).key;
  draw(view);
  const clickOf = (id) => globalThis.handlers.find(([kind, , at]) => kind === "on_click" && at === id)[1];
  dispatch([clickOf(`send-now-${key}`), clickOf(`row-${key}`)], cx);
  await settle();
  assert.deepEqual(calls, [["get", "--json", "t1"], ["keys", "--json", "t1", "ctrl+enter"]]);
  assert.equal(view.state.selected, key);
  assert.equal(view.compose.note, null);
  assert.equal(view.compose.sending, false);
});

test("Send now shows hc's refusal, or Claude waiting on you, in the note under the message box and presses no key then", async () => {
  const { view, cx } = await queuedChat();
  hcFor(() => ({ code: 9, stdout: JSON.stringify({ error: { kind: "gone", message: "t1 has ended" } }), stderr: "" }));
  view.sendQueued(cx);
  await settle();
  assert.equal(view.compose.note, "Not sent now: hc refused it: t1 has ended. The message stays queued.");
  assert.ok(draw(view).includes("Not sent now: hc refused it: t1 has ended. The message stays queued."));
  const calls = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    return { code: 0, stdout: JSON.stringify({ address: "t1", status: { app: "claude-code", state: "blocked", kind: "permission" } }), stderr: "" };
  };
  view.sendQueued(cx);
  await settle();
  assert.deepEqual(calls, [["get", "--json", "t1"]]);
  assert.equal(view.compose.note, "Not sent now: Claude is waiting on a permission prompt in the terminal. The message stays queued.");
});

test("s on a selected queued row sends it now, and s on any other row does nothing", async () => {
  const { view, cx } = await queuedChat();
  const calls = hcFor(() => ({ code: 0, stdout: JSON.stringify({ status: "working", turn: 1 }), stderr: "" }));
  press(view, cx, "home");
  const stopped = cx.stopped;
  press(view, cx, "s");
  press(view, cx, "s", { control: true });
  await settle();
  assert.deepEqual([calls, cx.stopped], [[], stopped]);
  press(view, cx, "end");
  assert.equal(view.list.find((row) => row.key === view.state.selected).item.queued, true);
  press(view, cx, "s", { platform: true });
  await settle();
  assert.deepEqual(calls, []);
  press(view, cx, "s");
  await settle();
  assert.deepEqual(calls, [["get", "--json", "t1"], ["keys", "--json", "t1", "ctrl+enter"]]);
  assert.equal(cx.stopped, stopped + 2);
});

test("a selection on a queued row stays on the same message when Claude takes it and its row becomes the real prompt", async () => {
  const { view, cx } = await queuedChat([queueOp("enqueue", "Then run lint.")]);
  assert.deepEqual(queuedRows(view), ["Also check images.", "Then run lint."]);
  const first = view.list.find((row) => row.item.detail === "Also check images.").key;
  view.click(first, cx);
  assert.equal(view.state.follow, false);
  appendFileSync(transcript(), jsonl([queueOp("remove", "Also check images.", { reason: "absorbed_mid_turn" }), absorbed("q-1", "Also check images.")]));
  fireFeed();
  await settle();
  assert.deepEqual(queuedRows(view), ["Then run lint."]);
  assert.equal(view.state.selected, "q-1:0");
  appendFileSync(transcript(), jsonl([reply("a2", "Images are fine.")]));
  const second = view.list.find((row) => row.item.detail === "Then run lint.").key;
  view.state = { ...view.state, selected: second, follow: false };
  fireFeed();
  await settle();
  appendFileSync(transcript(), jsonl([queueOp("dequeue"), user("u2", [{ type: "text", text: "Then run lint." }], { origin: { kind: "human" } })]));
  fireFeed();
  await settle();
  assert.deepEqual(queuedRows(view), []);
  assert.equal(view.state.selected, "u2:text");
});

test("Send now presses no key when Claude takes the message while the terminal check is still out", async () => {
  const { view, cx } = await queuedChat();
  const calls = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    if (args[0] !== "get") return { code: 0, stdout: JSON.stringify({ status: "working", turn: 1 }), stderr: "" };
    appendFileSync(transcript(), jsonl([queueOp("remove", "Also check images.", { reason: "absorbed_mid_turn" }), absorbed("q-2", "Also check images.")]));
    fireFeed();
    await settle();
    return { code: 0, stdout: JSON.stringify({ address: "t1", status: { app: "claude-code", state: "working" } }), stderr: "" };
  };
  view.sendQueued(cx);
  await settle();
  await settle();
  assert.deepEqual(calls, [["get", "--json", "t1"]]);
  assert.deepEqual(queuedRows(view), []);
  assert.equal(view.compose.note, "Not sent now: Claude took the queued messages already.");
});

test("with a question or permission card open, Send now and s call no hc and say why under the message box", async () => {
  const calls = [];
  const watch = () => {
    const inner = globalThis.host.hc;
    globalThis.host.hc = async (args) => { calls.push(args); return inner(args); };
  };
  asks("toolu_1");
  const asked = await queuedChat();
  watch();
  asked.view.sendQueued(asked.cx);
  await settle();
  assert.ok(draw(asked.view).includes("Not sent now: Claude is asking a question, so answer the card first. The message stays queued."));
  asked.view.compose = { ...asked.view.compose, note: null };
  assert.equal(asked.view.zone, "card");
  press(asked.view, asked.cx, "s");
  await settle();
  assert.equal(asked.view.compose.note, null);
  asked.view.zone = "feed";
  press(asked.view, asked.cx, "end");
  press(asked.view, asked.cx, "s");
  await settle();
  assert.equal(asked.view.compose.note, "Not sent now: Claude is asking a question, so answer the card first. The message stays queued.");
  assert.deepEqual(calls, []);

  rmSync(join(bridge(), "questions"), { recursive: true, force: true });
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Run curl"), queueOp("enqueue", "Also check images.")]));
  promptIn();
  asksPermission();
  const permitted = await openReady();
  watch();
  permitted.view.sendQueued(permitted.cx);
  await settle();
  assert.ok(draw(permitted.view).includes("Not sent now: Claude is asking for permission, so answer the card first. The message stays queued."));
  assert.deepEqual(calls.filter(([cmd]) => cmd === "keys" || cmd === "get"), []);
});

test("with no Claude in the terminal, queued rows hide, s finds none, and Send now calls no hc", async () => {
  const { view, cx } = await queuedChat();
  const calls = hcFor(() => ({ code: 0, stdout: "{}", stderr: "" }));
  live = [{ address: "t1", state: "finished", agent: "claude-code" }];
  view.rebuild();
  assert.deepEqual(queuedRows(view), []);
  press(view, cx, "end");
  press(view, cx, "s");
  view.sendQueued(cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(view.compose.note, "Not sent now: no Claude Code session runs in this terminal.");
});

test("a Claude that Herdr shows idle or done has nothing queued, so its stale queued rows hide, and a working or blocked one keeps them", async () => {
  const { view } = await queuedChat();
  for (const [status, shown] of [["idle", []], ["done", []], ["working", ["Also check images."]], ["blocked", ["Also check images."]]]) {
    liveAgents = [{ address: "t1", status }];
    view.rebuild();
    assert.deepEqual(queuedRows(view), shown, status);
  }
  liveAgents = [{ address: "t2", status: "idle" }];
  view.rebuild();
  assert.deepEqual(queuedRows(view), ["Also check images."]);
});

test("s with control, alt, shift or command on the queued row sends nothing", async () => {
  const { view, cx } = await queuedChat();
  const calls = hcFor(() => ({ code: 0, stdout: JSON.stringify({ status: "working", turn: 1 }), stderr: "" }));
  press(view, cx, "end");
  assert.equal(view.list.find((row) => row.key === view.state.selected).item.queued, true);
  for (const modifier of ["control", "alt", "shift", "platform"]) press(view, cx, "s", { [modifier]: true });
  await settle();
  assert.deepEqual(calls, []);
});

test("a reveal on a queued row moves to the real prompt when Claude takes the message", async () => {
  const { view } = await queuedChat([queueOp("enqueue", "Then run lint.")]);
  const first = view.list.find((row) => row.item.detail === "Also check images.").key;
  view.reveal = first;
  view.state = { ...view.state, selected: null, follow: false };
  view.stick = { ...view.stick, pinned: false };
  appendFileSync(transcript(), jsonl([queueOp("remove", "Also check images.", { reason: "absorbed_mid_turn" }), absorbed("q-3", "Also check images.")]));
  fireFeed();
  await settle();
  assert.equal(view.reveal, "q-3:0");
});

const doingTurn = (items, prompt = { kind: "prompt" }) => ({ prompt, items });
const doingTool = (uuid, id, name, input) => assistant(uuid, [{ type: "tool_use", id, name, input }]);
const doingDone = (uuid, id) => user(uuid, [{ tool_use_id: id, type: "tool_result", content: "ok" }]);
const leadStep = (view) => view.crew().find((agent) => agent.agentId === LEAD_ID)?.doing;

test("the step is the last running main-thread item of the newest turn, else its open question, else its last finished step, else nothing", () => {
  const bash = { kind: "tool", status: "running", summary: "Bash: run the tests" };
  const agent = { kind: "agent", status: "running", summary: "Agent (watson): build it" };
  const ask = { kind: "question", status: "open", summary: "Which tone?" };
  assert.equal(stepOf([doingTurn([bash, agent, { kind: "tool", status: "done", summary: "Read: a.js" }])]), "Agent (watson): build it");
  assert.equal(stepOf([doingTurn([ask, bash])]), "Bash: run the tests", "a running item wins over an open question");
  assert.equal(stepOf([doingTurn([{ ...ask, status: "answered" }, ask, { kind: "tool", status: "error", summary: "Bash: x" }])]), "Which tone?");
  assert.equal(stepOf([doingTurn([{ kind: "message", direction: "out", status: "running", summary: "Message to a2: hi" }])]), "Message to a2: hi");
  assert.equal(stepOf([doingTurn([{ kind: "notification", status: "running", summary: "Note" }, { kind: "reply", summary: "Done." }])]), "", "only calls count as steps");
  assert.equal(stepOf([doingTurn([{ ...bash, status: "done" }, { kind: "tool", status: "error", summary: "Read: a.js" }, { kind: "reply", summary: "Next I will edit." }])]), "Read: a.js", "with nothing running, the last finished call stays the step");
  assert.equal(stepOf([doingTurn([{ ...ask, status: "answered" }, { kind: "reply", summary: "Thanks." }])]), "Which tone?", "an answered question stays the step until the next one starts");
  assert.equal(stepOf([doingTurn([{ ...ask, status: "answered" }, bash])]), "Bash: run the tests");
  const done = { kind: "tool", status: "done", summary: "Bash: done before the stop" };
  const stopped = (items, count) => ({ ...doingTurn(items), stopped: count });
  assert.equal(stepOf([stopped([done, { kind: "reply", summary: "Done." }, { kind: "notification", status: "completed", summary: "Build docs completed" }], 2)]), "", "a finished call does not cross a stop");
  assert.equal(stepOf([stopped([bash, { kind: "reply", summary: "Done." }, { kind: "notification", summary: "Woke" }], 2)]), "Bash: run the tests", "a call still running crosses a stop");
  assert.equal(stepOf([stopped([ask, { kind: "notification", summary: "Woke" }], 1)]), "Which tone?", "an open question crosses a stop");
  assert.equal(stepOf([stopped([done, { kind: "tool", status: "done", summary: "Read: after the wake" }], 1)]), "Read: after the wake", "a call after the stop is held again");
  assert.equal(stepOf([doingTurn([done, { kind: "message", direction: "in", peer: "a2", summary: "Message from a2: hi" }])]), "Bash: done before the stop", "an incoming message is never the agent's step");
  assert.equal(stepOf([doingTurn([{ kind: "message", direction: "out", status: "done", summary: "Message to a2: hi" }])]), "Message to a2: hi");
  assert.equal(stepOf([doingTurn([{ kind: "message", direction: "in", status: "done", summary: "Message from a2: hi" }])]), "", "only outgoing messages are the agent's calls");
  assert.equal(stepOf([doingTurn([bash]), doingTurn([{ kind: "reply", summary: "Hi" }])]), "", "a new turn drops the last turn's step");
  assert.equal(stepOf([doingTurn([bash]), doingTurn([{ kind: "prompt", queued: true }], { kind: "prompt", queued: true })]), "Bash: run the tests", "a queued prompt starts no turn");
  assert.equal(stepOf(undefined), "");
  assert.equal(stepOf([]), "");
});

test("the step text is one line with no control, bidi or other invisible characters, capped at its length", () => {
  assert.equal(cleanStep("Bash:\u001b[31m red\u0007\u202e evil\u2066 \u200f x\u0085y\u061c"), "Bash: [31m red evil x y");
  assert.equal(cleanStep("  a\n\tb  "), "a b");
  assert.equal(cleanStep(42), "");
  assert.equal(cleanStep("a\u200bb"), "ab", "a zero-width space is stripped");
  assert.equal(cleanStep("a\u{e0041}b"), "ab", "a tag character is stripped");
  assert.equal(cleanStep("a\ud800b"), "ab", "a lone surrogate is stripped");
  assert.equal(cleanStep("a\u00adb\u2060c\u2064"), "abc");
  assert.equal(cleanStep("Read: \u{1f468}\u200d\u{1f469}\u200d\u{1f467}"), "Read: \u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "a zero-width joiner keeps an emoji sequence whole");
  assert.equal(cleanStep("Read: \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"), "Read: \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "a zero-width non-joiner stays in Persian text");
  assert.equal(cleanStep("\u200d\u200c \u200d"), "", "a step of joiners only gives nothing");
  assert.equal(cleanStep("\u200b\u{e0041}\udc00\u2063"), "", "a step of invisible characters only gives nothing");
  const long = cleanStep(`${"😀".repeat(STEP_LENGTH)}tail`);
  assert.equal(Array.from(long).length, STEP_LENGTH);
  assert.ok(long.endsWith("…"));
  assert.equal(long, `${"\u{1f600}".repeat(STEP_LENGTH - 1)}\u2026`, "the cap counts characters, so no emoji is cut in half");
  assert.equal(cleanStep("x".repeat(STEP_LENGTH)), "x".repeat(STEP_LENGTH), "a step at the cap is kept whole");
});

test("the panel writes no agent-chat.activity value while it reads, hides, starts a new turn or loses its session", async () => {
  const keys = [];
  const set = globalThis.host.setShared;
  globalThis.host.setShared = (key, value) => {
    keys.push(key);
    return set(key, value);
  };
  liveAgents = [{ address: "t1", status: "working" }];
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ship it"), doingTool("a1", "c1", "Bash", { command: "npm test", description: "Run the tests" })]));
  const { view, cx } = await open();
  assert.equal(leadStep(view), "Bash: Run the tests", "the panel read the step");
  livePanes = livePanes.map((p) => (p.pane === "p1" ? { ...p, zoomed: true } : p));
  shownWindow = { visible: false };
  appendFileSync(transcript(), jsonl([doingDone("r1", "c1"), prompt("u2", "Next task")]));
  fireFeed();
  await settle();
  assert.equal(view.feed.turns().length, 2);
  rmSync(join(bridge(), "sessions", "t1.json"));
  await view.locate(cx);
  assert.equal(view.feed, null);
  assert.ok(!keys.includes("agent-chat.activity"), keys.join(", "));
  assert.ok(!Object.hasOwn(store, "agent-chat.activity"));
});

test("a finished step stays the main agent's step while nothing runs, until the next step starts", async () => {
  liveAgents = [{ address: "t1", status: "working" }];
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ship it"), doingTool("a1", "c1", "Bash", { command: "npm test", description: "Run the tests" })]));
  const { view } = await open();
  assert.equal(leadStep(view), "Bash: Run the tests");
  appendFileSync(transcript(), jsonl([doingDone("r1", "c1"), reply("a2", "The tests pass. Next I will edit.")]));
  fireFeed();
  await settle();
  assert.equal(leadStep(view), "Bash: Run the tests", "the gap between calls keeps the last step");
  appendFileSync(transcript(), jsonl([doingTool("a3", "c2", "Edit", { file_path: "/work/demo/a.js", old_string: "a", new_string: "b" })]));
  fireFeed();
  await settle();
  assert.equal(leadStep(view), "Edit: /work/demo/a.js");
});

test("a wake after the turn stopped, with no prompt, does not bring the finished call back as the step", async () => {
  liveAgents = [{ address: "t1", status: "working" }];
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Ship it"), doingTool("a1", "c1", "Bash", { command: "npm test", description: "Run the tests" })]));
  const { view } = await open();
  assert.equal(leadStep(view), "Bash: Run the tests");
  appendFileSync(transcript(), jsonl([
    doingDone("r1", "c1"),
    reply("a2", "The tests pass."),
    { type: "system", subtype: "turn_duration", uuid: "s-dur", isSidechain: false, sessionId: "sess-0001", timestamp: "2026-01-01T00:00:59.000Z", durationMs: 1000, messageCount: 4 },
    user("u-note", "<task-notification>\n<task-id>b9</task-id>\n<tool-use-id>t-gone</tool-use-id>\n<status>completed</status>\n<summary>Background command \"Build docs\" completed (exit code 0)</summary>\n</task-notification>", { origin: { kind: "task-notification" } }),
  ]));
  fireFeed();
  await settle();
  assert.equal(view.feed.turns().length, 1, "the wake opened no new turn");
  assert.equal(view.feed.turns()[0].stopped, 3);
  assert.equal(leadStep(view), "");
});

test("an incoming peer message after the agent's own message call leaves that call as the step", async () => {
  liveAgents = [{ address: "t1", status: "working" }];
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Coordinate"),
    doingTool("a1", "m1", "SendMessage", { to: "a2", summary: "Check images", message: "Please check images." }),
    user("r1", [{ tool_use_id: "m1", type: "tool_result", content: "Message sent to a2." }], { toolUseResult: { success: true } }),
  ]));
  const { view } = await open();
  assert.equal(leadStep(view), "Message to a2: Check images");
  appendFileSync(transcript(), jsonl([user("u-peer", "<agent-message from=\"a2\">\nImages look fine.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "a2", name: "checker", body: "Images look fine." } })]));
  fireFeed();
  await settle();
  assert.deepEqual([view.feed.turns().length, view.feed.turns()[0].items.at(-1).kind, view.feed.turns()[0].items.at(-1).direction], [1, "message", "in"]);
  assert.equal(leadStep(view), "Message to a2: Check images");
});

test("a running sub-agent's own calls never become the main agent's step: only the main thread counts", async () => {
  liveAgents = [{ address: "t1", status: "working" }];
  record("sessions", "t1", "sess-1", 10);
  const side = (entry) => ({ ...entry, isSidechain: true, agentId: "a9" });
  writeFileSync(transcript(), jsonl([
    prompt("u1", "Review the change"),
    doingTool("a1", "c1", "Agent", { description: "Review it", subagent_type: "holmes", prompt: "Review." }),
    side(doingTool("s1", "c9", "Bash", { command: "npm test", description: "Run the sub-agent's tests" })),
  ]));
  const { view } = await open();
  assert.equal(leadStep(view), "Agent (holmes): Review it");
});

function stopAt(status, during = () => {}) {
  const calls = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    if (args[0] === "get") {
      during();
      return { code: 0, stdout: JSON.stringify({ address: "t1", status }), stderr: "" };
    }
    if (args[0] === "keys") return { code: 0, stdout: JSON.stringify({ status: "idle", turn: 1 }), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return calls;
}

const keysOf = (calls) => calls.filter(([cmd]) => cmd === "keys");
const sendLabel = (view) => {
  draw(view);
  return globalThis.styles.findLast(([id, k]) => id === "chat-compose-send" && k === "tooltip")[2].split(" · ")[0];
};

test("Clear shows only while the box holds text or an attachment", async () => {
  const { view, cx } = await composing();
  const shown = () => globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-compose-clear");
  assert.ok(!shown(), "an empty box has no Clear");
  typeIn("Draft", cx);
  draw(view);
  assert.ok(shown());
  typeIn("", cx);
  draw(view);
  assert.ok(!shown());
  handler("on_drop", "agent-chat")({ paths: ["/work/demo/b.png"] }, cx);
  draw(view);
  assert.ok(shown(), "an attachment alone shows Clear");
  clickOn("chat-compose-clear", cx);
  assert.deepEqual(view.files, []);
  draw(view);
  assert.ok(!shown());
});

test("the box's icon controls carry an accessible name, report when they are off, and draw the icon of what they do", async () => {
  let release;
  claudeAt(undefined, () => new Promise((r) => { release = () => r({ code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }); }));
  const { view, cx } = await composing();
  const icons = ["paperclip", "x", "arrow-up", "clock", "square"].map((name) => `svg:mods/agent-chat/${name}.svg`);
  const shown = () => {
    draw(view);
    return globalThis.drawn.filter((text) => icons.includes(text) || text === "spinner").map((text) => text.replace(/^svg:mods\/agent-chat\/(.*)\.svg$/, "$1"));
  };
  const last = (id, kind) => globalThis.styles.findLast(([at, k]) => at === id && k === kind)?.[2];
  assert.deepEqual(shown(), ["paperclip", "arrow-up"]);
  assert.equal(last("chat-compose-files", "accessibility_label"), "Attach files");
  assert.equal(last("chat-compose-send", "accessibility_label"), "Send");
  assert.equal(last("chat-compose-send", "disabled"), true, "Send with nothing to send is off");
  typeIn("Draft", cx);
  assert.deepEqual(shown(), ["paperclip", "x", "arrow-up"]);
  assert.equal(last("chat-compose-clear", "accessibility_label"), "Clear the message");
  assert.equal(last("chat-compose-clear", "disabled"), false);
  assert.equal(last("chat-compose-send", "disabled"), false);
  liveAgents = [{ address: "t1", status: "working" }];
  const iconsOnly = () => shown().filter((name) => name !== "spinner");
  assert.deepEqual(iconsOnly(), ["paperclip", "x", "clock"], "a working turn draws its own spinner outside the box");
  assert.equal(last("chat-compose-send", "accessibility_label"), "Queue");
  typeIn("", cx);
  assert.deepEqual(iconsOnly(), ["paperclip", "square"]);
  assert.equal(last("chat-compose-send", "accessibility_label"), "Stop");
  liveAgents = [];
  typeIn("Ship it", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  assert.deepEqual(shown(), ["paperclip", "x", "spinner"]);
  assert.equal(last("chat-compose-send", "accessibility_label"), "Sending…");
  assert.equal(last("chat-compose-send", "disabled"), true);
  assert.equal(last("chat-compose-clear", "disabled"), true, "Clear is off while a send is on its way");
  release();
  await settle();
});

test("Cmd+O pressed in the box reaches the box's own key handler, which picks files the way the paperclip does, and other keys pass on", async () => {
  let picks = 0;
  globalThis.host.pickFiles = async () => {
    picks += 1;
    return ["/picked.png"];
  };
  const { view, cx } = await composing();
  const before = cx.stopped;
  for (const keystroke of ["o", "cmd-shift-o", "shift-tab", "enter"]) boxKeyDown(keystroke, cx);
  await settle();
  assert.equal(picks, 0);
  assert.equal(cx.stopped, before, "keys the box does not use go on to the text area and the panel");
  boxKeyDown("cmd-o", cx);
  await settle();
  assert.equal(picks, 1);
  assert.equal(cx.stopped, before + 1);
  assert.deepEqual(view.files, ["/picked.png"]);
  draw(view);
  const tip = globalThis.styles.findLast(([at, k]) => at === "chat-compose-files" && k === "tooltip")?.[2];
  assert.ok(tip.includes("⌘O") && tip.includes("⌥⇥"), "the paperclip's tooltip names both keys");
  assert.ok(!globalThis.handlers.some(([k, , id, action]) => k === "on_action" && id === "chat-compose-box" && ["agent_chat_compose_pick", "agent_chat_compose_clear", "agent_chat_files_focus"].includes(action)));
});

test("the box's hint is a dim label laid over the text area at the text area's own text origin, size and line height, and shows only while the box holds no text", async () => {
  const { view, cx } = await composing();
  const hint = "Message Claude · Enter sends · Shift+Enter adds a line · drop files anywhere";
  assert.ok(draw(view).includes(hint));
  assert.equal(globalThis.box.options?.placeholder, undefined, "the text area's own placeholder draws as dark as typed text");
  const style = (id, kind) => globalThis.styles.filter(([at, k]) => at === id && k === kind).map(([, , ...args]) => args);
  assert.deepEqual(style("chat-compose-input", "p"), [[0]], "the text area's padding is set, not left to the control");
  const pad = style("chat-compose-box", "p");
  assert.equal(pad.length, 1, "the box sets its padding");
  for (const side of ["top", "left", "right"]) assert.deepEqual(style("chat-compose-hint", side), pad, side);
  for (const kind of ["text_size", "line_height"]) {
    assert.equal(style("chat-compose-input", kind).length, 1, `the text area sets its ${kind}`);
    assert.deepEqual(style("chat-compose-hint", kind), style("chat-compose-input", kind), kind);
  }
  typeIn("Hello", cx);
  assert.ok(!draw(view).includes(hint));
  handler("on_drop", "agent-chat")({ paths: ["/work/demo/b.png"] }, cx);
  assert.ok(!draw(view).includes(hint));
  typeIn("", cx);
  assert.ok(draw(view).includes(hint), "an attachment alone leaves the box's text empty, so the hint returns");
});

test("Clear and Cmd+Shift+Backspace in the box empty the draft, its attachments and their stored copies", async () => {
  const { view, cx } = await composing();
  handler("on_drop", "agent-chat")({ paths: ["/work/demo/b.png"] }, cx);
  typeIn("Look at /work/demo/a.png ", cx);
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), "Look at /work/demo/a.png ");
  draw(view);
  clickOn("chat-compose-clear", cx);
  assert.equal(globalThis.box.text, "");
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), null);
  assert.deepEqual(view.files, []);
  assert.equal(storedFiles(), null);
  handler("on_drop", "agent-chat")({ paths: ["/work/demo/c.png"] }, cx);
  draw(view);
  let stopped = cx.stopped;
  boxKeyDown("cmd-shift-backspace", cx);
  assert.equal(cx.stopped, stopped + 1, "the chord stops at the box");
  assert.deepEqual(view.files, [], "Clear takes attachments with an empty box too");
  typeIn("Again", cx);
  draw(view);
  stopped = cx.stopped;
  boxKeyDown("cmd-shift-backspace", cx);
  assert.equal(cx.stopped, stopped + 1);
  assert.equal(globalThis.box.text, "");
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), null);
  const reopened = await open();
  draw(reopened.view);
  assert.equal(globalThis.box.text, "", "a fresh copy finds no stored draft");
});

test("Clear does nothing while a send is on its way, so the sent text is still taken out of the box", async () => {
  let release;
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => new Promise((r) => { release = () => r({ code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }); }));
  const { view, cx } = await composing();
  typeIn("Ship it", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  draw(view);
  clickOn("chat-compose-clear", cx);
  assert.equal(globalThis.box.text, "Ship it");
  release();
  await settle();
  assert.equal(sends(calls).length, 1);
  assert.equal(globalThis.box.text, "");
  assert.equal(view.compose.note, null);
});

test("the send button reads Send while Claude is idle, Queue for text while it works, and Stop for an empty box while it works", async () => {
  const { view, cx } = await composing();
  assert.equal(sendLabel(view), "Send");
  liveAgents = [{ address: "t1", status: "working" }];
  assert.equal(sendLabel(view), "Stop");
  typeIn("Next, add docs", cx);
  assert.equal(sendLabel(view), "Queue");
  liveAgents = [{ address: "t1", status: "blocked" }];
  assert.equal(sendLabel(view), "Send");
  typeIn("", cx);
  assert.equal(sendLabel(view), "Send");
});

test("Stop checks the terminal, then presses Esc in it once, and x in the chat does the same", async () => {
  const calls = stopAt({ app: "claude-code", state: "working" });
  const { view, cx } = await composing();
  liveAgents = [{ address: "t1", status: "working" }];
  draw(view);
  clickOn("chat-compose-send", cx);
  assert.equal(sendLabel(view), "Stopping…");
  await settle();
  assert.deepEqual(calls, [["get", "--json", "t1"], ["keys", "--json", "t1", "esc"]]);
  assert.equal(view.compose.note, null);
  press(view, cx, "x");
  await settle();
  assert.equal(keysOf(calls).length, 2);
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { shift: true }]) press(view, cx, "x", modifiers);
  await settle();
  assert.equal(keysOf(calls).length, 2);
});

test("Stop never presses Esc into a question or permission dialog, an idle Claude or a state it cannot read, and says why", async () => {
  for (const [status, why] of [
    [{ state: "blocked", kind: "question" }, "Not stopped: Claude is waiting on a question in the terminal."],
    [{ state: "blocked", kind: "permission" }, "Not stopped: Claude is waiting on a permission prompt in the terminal."],
    [{ state: "idle" }, "Not stopped: Claude is not working, so there is no turn to stop."],
  ]) {
    const calls = stopAt(status);
    const { view, cx } = await composing();
    press(view, cx, "x");
    await settle();
    assert.deepEqual(keysOf(calls), [], JSON.stringify(status));
    assert.ok(draw(view).includes(why), why);
  }
  globalThis.host.hc = async () => { throw new Error("gone"); };
  const { view, cx } = await composing();
  press(view, cx, "x");
  await settle();
  assert.equal(view.compose.note, "Not stopped: the panel could not read the terminal's state.");
});

test("with a question or permission card open, Stop calls no hc and says why", async () => {
  const calls = stopAt({ state: "working" });
  asks("toolu_1");
  const asked = await composing();
  asked.view.stopTurn(asked.cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(asked.view.compose.note, "Not stopped: Claude is asking a question, so answer the card first.");
  rmSync(join(bridge(), "questions"), { recursive: true, force: true });
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  const later = [];
  const inner = globalThis.host.hc;
  globalThis.host.hc = async (args) => { later.push(args); return inner(args); };
  view.stopTurn(cx);
  await settle();
  assert.deepEqual(later, []);
  assert.equal(view.compose.note, "Not stopped: Claude is asking for permission, so answer the card first.");
});

test("a card that opens while Stop checks the terminal stops the Esc", async () => {
  const calls = stopAt({ state: "working" }, () => view.cards.push({ kind: "question", id: "late", terminal: "t1" }));
  const { view, cx } = await composing();
  const shown = view.visible;
  view.visible = () => view.cards.filter((card) => card.id === "late").concat(shown.call(view));
  view.stopTurn(cx);
  await settle();
  assert.deepEqual(keysOf(calls), []);
  assert.equal(calls.length, 1);
  assert.match(view.compose.note, /asking a question/);
});

test("with no Claude in the terminal, Stop calls no hc", async () => {
  const calls = stopAt({ state: "working" });
  const { view, cx } = await composing();
  live = [{ address: "t1", state: "live", agent: "codex" }];
  view.stopTurn(cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.match(view.compose.note, /no Claude Code session/);
});

test("the agents list shows the main agent first, beside its sub-agents, with its step, tokens and time while it works, and done after it stops", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  const lead = { ...assistant("m-1", bash("m-1", "Run the tests"), { timestamp: iso(NOW - 2000) }), message: { model: "model-x", id: "msg-m-1", type: "message", role: "assistant", content: bash("m-1", "Run the tests"), usage: { input_tokens: 100, cache_read_input_tokens: 11900, output_tokens: 0 } } };
  writeFileSync(transcript(), jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]));
  launched("live1", "ag-live");
  appendFileSync(transcript(), jsonl([lead]));
  liveAgents = [{ address: "t1", status: "working" }];
  const { view } = await open();
  draw(view);
  let drawn = globalThis.drawn;
  const at = drawn.indexOf("Claude");
  assert.ok(at > 0, "the main agent has its own entry");
  assert.deepEqual(drawn.slice(at - 2, at + 4), ["spinner", "svg:mods/agent-chat/bot.svg", "Claude", "Bash: Run the tests", "12k tokens", "10s"]);
  assert.ok(at < drawn.indexOf("checker"), "the main agent comes before its sub-agents");
  assert.ok(drawn.includes("Agents · 2 running"));
  liveAgents = [{ address: "t1", status: "idle" }];
  draw(view);
  drawn = globalThis.drawn;
  const done = drawn.indexOf("Claude");
  assert.deepEqual(drawn.slice(done - 2, done + 5), ["✓", "svg:mods/agent-chat/bot.svg", "Claude", "Fix the build", "done", "12k tokens", "8s"]);
  assert.ok(drawn.includes("Agents · 1 running · 1 done"));
  later(57000);
  draw(view);
  assert.ok(globalThis.drawn.includes("Claude"));
  later(2000);
  draw(view);
  assert.ok(!globalThis.drawn.includes("Claude"), "a stopped main agent leaves the list after a minute");
  liveAgents = [{ address: "t1", status: "working" }];
  draw(view);
  assert.ok(globalThis.drawn.includes("Claude"), "it comes back when it works again");
});

test("the agents list shows the main agent waiting, with no spinner and not counted as running, while Herdr shows it blocked or a question card is open", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  const lead = { ...assistant("m-1", bash("m-1", "Run the tests"), { timestamp: iso(NOW - 2000) }), message: { model: "model-x", id: "msg-m-1", type: "message", role: "assistant", content: bash("m-1", "Run the tests"), usage: { input_tokens: 100, cache_read_input_tokens: 11900, output_tokens: 0 } } };
  writeFileSync(transcript(), jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) }), lead]));
  liveAgents = [{ address: "t1", status: "blocked" }];
  const { view } = await open();
  const row = () => {
    const drawn = globalThis.drawn;
    const at = drawn.indexOf("Claude");
    return drawn.slice(at - 2, at + 6);
  };
  let text = draw(view);
  assert.equal(row()[0], "?");
  assert.deepEqual(row().slice(1), ["svg:mods/agent-chat/bot.svg", "Claude", "Bash: Run the tests", "waiting for you", "12k tokens", "10s"]);
  assert.ok(text.includes("Agents · 1 waiting"));
  assert.ok(!text.includes("running"));
  later(120000);
  draw(view);
  assert.equal(row()[6], "2m 10s", "a waiting main agent stays listed and its time keeps the running rule");
  liveAgents = [{ address: "t1", status: "working" }];
  asks("toolu_1");
  watches.filter((w) => w.dir === bridge()).at(-1).fire([questionPath("toolu_1")]);
  await settle();
  await until(() => view.cards.some((card) => card.id === "toolu_1"));
  text = draw(view);
  assert.ok(text.includes("Claude asks"), "the question card is open");
  assert.equal(row()[0], "?", "an open card beats Herdr's working");
  assert.equal(row()[4], "asking a question");
  assert.ok(text.includes("Agents · 1 waiting"));
});

test("the agents list shows the main agent done, with no spinner, once Herdr shows it idle and no card is open", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]));
  liveAgents = [{ address: "t1", status: "idle" }];
  const { view } = await open();
  const text = draw(view);
  const at = globalThis.drawn.indexOf("Claude");
  assert.deepEqual(globalThis.drawn.slice(at - 2, at + 3), ["✓", "svg:mods/agent-chat/bot.svg", "Claude", "Fix the build", "done"]);
  assert.ok(!globalThis.drawn.includes("spinner"));
  assert.ok(text.includes("Agents · 1 done"));
});

test("the main agent takes no entry while Herdr shows no Claude in the terminal", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  liveAgents = [{ address: "t1", status: "working" }];
  live = [{ address: "t1", state: "live", agent: "codex" }];
  const { view } = await open();
  draw(view);
  assert.ok(!globalThis.drawn.includes("Claude"));
  assert.deepEqual(view.crew(), []);
});

const runningNotes = async (view) => {
  await view.noting;
  return (notesOf()?.entries ?? []).filter((e) => e.reason === "agents running");
};

test("a change in the agents list's running rows notes them once, with the time, the panel, the terminal and the transcript the pane follows", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]));
  launched("live1", "ag-live");
  liveAgents = [{ address: "t1", status: "working" }];
  const { view } = await open();
  draw(view);
  let notes = await runningNotes(view);
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0], {
    terminal: "t1",
    transcript: transcript(),
    rows: [
      { id: "main", type: "Claude", description: "Fix the build", lead: true, waiting: null },
      { id: "live1", type: "plugin:checker", description: "Check links", lead: false, waiting: null },
    ],
    at: NOW,
    panel: view.panel,
    reason: "agents running",
  });
  later(1000);
  liveAgents = [{ address: "t1", status: "blocked" }];
  draw(view);
  notes = await runningNotes(view);
  assert.equal(notes.length, 2);
  assert.equal(notes[1].at, NOW + 1000);
  assert.deepEqual(notes[1].rows.map((row) => [row.id, row.lead, row.waiting]), [["main", true, "waiting for you"], ["live1", false, null]]);
  liveAgents = [{ address: "t1", status: "idle" }];
  writeFileSync(metaFile("live1"), JSON.stringify({ agentType: "plugin:checker", description: "Check links", toolUseId: "ag-live", finished: true }));
  await fire([metaFile("live1")]);
  draw(view);
  notes = await runningNotes(view);
  assert.equal(notes.length, 3);
  assert.deepEqual(notes[2].rows, [], "the list emptying of running rows is a change too");
});

test("redraws with the same running rows add no note, and a panel with no running rows notes nothing", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  liveAgents = [{ address: "t1", status: "idle" }];
  const { view } = await open();
  draw(view);
  assert.deepEqual(await runningNotes(view), []);
  launched("live1", "ag-live");
  await fire([transcript(), metaFile("live1")]);
  for (let n = 0; n < 20; n += 1) {
    later(1000);
    draw(view);
  }
  const notes = await runningNotes(view);
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].rows.map((row) => row.id), ["live1"]);
});

test("a session switch notes the running rows again with the new transcript, even when the rows match, and notes an empty list after running rows", async (t) => {
  frozen(t, NOW);
  const asked = jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]);
  record("sessions", "t1", "sess-1", 10);
  for (const name of ["sess-1", "sess-2", "sess-3"]) writeFileSync(transcript(name), asked);
  liveAgents = [{ address: "t1", status: "working" }];
  const { view } = await open();
  const switchTo = async (name, at) => {
    record("sessions", "t1", name, at);
    watches.filter((w) => w.dir === bridge()).at(-1).fire([join(bridge(), "sessions", "t1.json")]);
    await settle();
  };
  draw(view);
  await switchTo("sess-2", 20);
  draw(view);
  let notes = await runningNotes(view);
  assert.deepEqual(notes.map((e) => [e.transcript, e.rows.map((row) => row.id)]), [[transcript("sess-1"), ["main"]], [transcript("sess-2"), ["main"]]]);
  liveAgents = [{ address: "t1", status: "idle" }];
  await switchTo("sess-3", 30);
  draw(view);
  notes = await runningNotes(view);
  assert.equal(notes.length, 3);
  assert.deepEqual([notes[2].transcript, notes[2].rows], [transcript("sess-3"), []]);
});

test("an idle pane that switches session writes no running-row note", async (t) => {
  frozen(t, NOW);
  const asked = jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]);
  record("sessions", "t1", "sess-1", 10);
  for (const name of ["sess-1", "sess-2"]) writeFileSync(transcript(name), asked);
  liveAgents = [{ address: "t1", status: "idle" }];
  const { view } = await open();
  draw(view);
  record("sessions", "t1", "sess-2", 20);
  watches.filter((w) => w.dir === bridge()).at(-1).fire([join(bridge(), "sessions", "t1.json")]);
  await settle();
  draw(view);
  assert.equal(view.feed.files.main, transcript("sess-2"), "the pane follows the second session");
  assert.deepEqual(await runningNotes(view), []);
});

test("running-row notes keep the notes file within its bound, and the agents list draws as it did", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([user("u1", "Fix the build", { origin: { kind: "human" }, timestamp: iso(NOW - 10000) })]));
  const { view } = await open();
  const strip = () => {
    const drawn = globalThis.drawn;
    return drawn.slice(drawn.indexOf("Claude") - 2);
  };
  liveAgents = [{ address: "t1", status: "working" }];
  draw(view);
  const working = strip();
  liveAgents = [{ address: "t1", status: "idle" }];
  draw(view);
  const idle = strip();
  for (let n = 0; n < NOTES_MAX + 10; n += 1) {
    liveAgents = [{ address: "t1", status: n % 2 ? "idle" : "working" }];
    draw(view);
    assert.deepEqual(strip(), n % 2 ? idle : working);
  }
  await view.noting;
  const entries = notesOf().entries;
  assert.equal(entries.length, NOTES_MAX);
  assert.ok(entries.every((e) => e.reason === "agents running"));
  assert.deepEqual(entries.at(-1).rows, []);
});

test("an Esc that hc fails or refuses leaves a Not stopped note and ends the stop", async () => {
  for (const [keys, why] of [
    [() => ({ code: 1, stdout: "", stderr: "boom" }), "Not stopped: hc did not confirm the Esc, so check the terminal."],
    [() => ({ code: 9, stdout: JSON.stringify({ error: { kind: "gone", message: "t1 has ended" } }), stderr: "" }), "Not stopped: hc refused it: t1 has ended."],
  ]) {
    const calls = [];
    globalThis.host.hc = async (args) => {
      calls.push(args);
      if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t1", status: { state: "working" } }), stderr: "" };
      return keys(args);
    };
    const { view, cx } = await composing();
    liveAgents = [{ address: "t1", status: "working" }];
    draw(view);
    clickOn("chat-compose-send", cx);
    await settle();
    assert.deepEqual(keysOf(calls), [["keys", "--json", "t1", "esc"]]);
    assert.equal(view.compose.note, why);
    assert.equal(view.compose.stopping, false);
    assert.ok(draw(view).includes(why));
  }
});

function heldHc(hold) {
  const calls = [];
  const gates = [];
  globalThis.host.hc = async (args) => {
    calls.push(args);
    if (hold(args)) await new Promise((r) => gates.push(r));
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t1", status: { state: "working" } }), stderr: "" };
    return { code: 0, stdout: JSON.stringify({ started: true, status: "working", turn: 1 }), stderr: "" };
  };
  return { calls, release: () => gates.splice(0).forEach((r) => r()) };
}

test("a second x while a stop is on its way presses no second Esc", async () => {
  const held = heldHc(([cmd]) => cmd === "get");
  const { view, cx } = await composing();
  press(view, cx, "x");
  press(view, cx, "x");
  await settle();
  assert.deepEqual(held.calls, [["get", "--json", "t1"]]);
  held.release();
  await settle();
  assert.deepEqual(keysOf(held.calls), [["keys", "--json", "t1", "esc"]]);
  assert.equal(held.calls.length, 2);
  assert.equal(view.compose.stopping, false);
});

test("x while a send is on its way starts no stop", async () => {
  const held = heldHc(([cmd]) => cmd === "send");
  const { view, cx } = await composing();
  typeIn("Ship it", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  const before = held.calls.length;
  press(view, cx, "x");
  await settle();
  assert.deepEqual(held.calls.slice(before), []);
  assert.equal(view.compose.stopping, false);
  held.release();
  await settle();
  assert.deepEqual(keysOf(held.calls), []);
});

test("Send while a stop is on its way sends nothing and keeps the text", async () => {
  const held = heldHc(([cmd]) => cmd === "get");
  const { view, cx } = await composing();
  press(view, cx, "x");
  await settle();
  typeIn("Then do this", cx);
  draw(view);
  clickOn("chat-compose-send", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(held.calls), []);
  assert.equal(globalThis.box.text, "Then do this");
  held.release();
  await settle();
  assert.deepEqual(sends(held.calls), []);
});

test("x typed in the message box, in a card's own-answer row or on a card goes to that text or card, not to Stop", async () => {
  const calls = stopAt({ state: "working" });
  const composed = await composing();
  composed.view.composing = true;
  press(composed.view, composed.cx, "x");
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(composed.view.compose.stopping, false);

  asks("toolu_1");
  const { view, cx } = await open();
  draw(view);
  assert.equal(view.zone, "card");
  const onCard = [];
  globalThis.host.hc = async (args) => { onCard.push(args); return { code: 1, stdout: "", stderr: "unexpected" }; };
  press(view, cx, "x");
  await settle();
  assert.deepEqual([onCard, view.compose.stopping], [[], false]);
  for (const key of ["j", "j", "enter"]) press(view, cx, key);
  assert.deepEqual(view.typing, { id: "toolu_1", q: 0 });
  press(view, cx, "x");
  await settle();
  assert.deepEqual([onCard, view.compose.stopping], [[], false]);
});

function fastBounds(cx, read = 20) {
  const sleep = cx.sleep;
  let late;
  const deadline = new Promise((r) => { late = r; });
  cx.sleep = (ms) => (ms === TYPE_MS ? deadline : sleep(ms === READ_MS ? read : ms));
  return late;
}

const hangTyping = () => { globalThis.host.hc = () => new Promise(() => {}); };
const QUESTIONS = join("agent-chat", "questions");
const fireBridge = (path) => watches.filter((w) => w.dir === bridge()).at(-1).fire([path]);

function gated() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const real = globalThis.host.hc;
  globalThis.host.hc = (args) => gate.then(() => real(args));
  return release;
}

async function sendsFromBox(view, cx) {
  const calls = claudeAt();
  typeIn("Next step", cx);
  draw(view);
  pressEnter(cx);
  await until(() => sends(calls).length === 1);
  assert.equal(noteOf(draw(view)), undefined);
}

test("a card the hook removes closes and frees the message box while its typing run hangs, also when a card read was still running", async () => {
  asks("toolu_1");
  const { view, cx } = await composing();
  const late = fastBounds(cx, READ_MS);
  hangTyping();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.match(draw(view), /Typing into the terminal…/);
  let release;
  let reached = false;
  const held = new Promise((r) => { release = r; });
  globalThis.readHold = (path) => (path === questionPath("toolu_1") ? (reached = true, held) : undefined);
  view.loadCards(cx);
  await until(() => reached);
  rmSync(questionPath("toolu_1"));
  fireBridge(questionPath("toolu_1"));
  await settle();
  assert.equal(view.cards.length, 1);
  release();
  await until(() => view.cards.length === 0);
  const text = draw(view);
  assert.ok(!text.includes("Typing into the terminal…") && !text.includes("Which framework?"));
  await sendsFromBox(view, cx);
  late();
  await until(() => resultNote(view));
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.outcome]), [["send press", "sending"], ["send result", "closed: the typing did not finish in time"]]);
});

test("question reads that never end leave at most two in flight, however many loads come, and the panel notes that it held a load back", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  fastBounds(cx);
  const dir = join(bridge(), "questions");
  globalThis.listed = [];
  globalThis.readHold = (path) => (path === dir ? new Promise(() => {}) : undefined);
  for (let n = 0; n < 10; n += 1) await view.loadCards(cx);
  await pulse(cx);
  await pulse(cx);
  assert.equal(globalThis.listed.filter((path) => path === dir).length, 2);
  await view.noting;
  assert.equal(reasons().filter((reason) => reason === "cards held").length, 1);
});

test("a question read that never ends gives way to a new read, so a question asked later still gets its card", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  fastBounds(cx);
  const dir = join(bridge(), "questions");
  globalThis.listed = [];
  let hung = false;
  globalThis.readHold = (path) => (path === dir && !hung ? (hung = true, new Promise(() => {})) : undefined);
  view.loadCards(cx);
  await until(() => hung);
  asks("toolu_2", "t1", [otherQ]);
  fireBridge(questionPath("toolu_2"));
  await until(async () => {
    await pulse(cx);
    return view.cards.some((card) => card.id === "toolu_2");
  }, 2000);
  assert.ok(draw(view).includes("Deploy where?"));
  assert.ok(globalThis.listed.filter((path) => path === dir).length <= 2);
});
for (const [how, result, row] of [["answered", { status: "answered", answers: { "Which framework?": "React" } }, "Answered"], ["cancelled", { status: "declined" }, "Cancelled"]]) {
  test(`a card closes as soon as the transcript holds its ${how} tool_result, while its typing run and every card read hang, and the box then sends`, async () => {
    record("sessions", "t1", "sess-1", 10);
    writeFileSync(transcript(), jsonl([prompt("u1", "Ask me")]));
    asks("toolu_1");
    const { view, cx } = await open();
    fastBounds(cx);
    hangTyping();
    press(view, cx, "enter");
    press(view, cx, "enter");
    await settle();
    assert.match(draw(view), /Typing into the terminal…/);
    globalThis.readHold = (path) => (path.includes(QUESTIONS) ? new Promise(() => {}) : undefined);
    answeredInTerminal("toolu_1", [pickQ], result);
    fireFeed();
    await until(() => view.cards.length === 0);
    const shown = draw(view).split("\n");
    assert.ok(!shown.includes("Typing into the terminal…") && !shown.includes("Send answer"));
    assert.ok(shown.includes(row));
    await sendsFromBox(view, cx);
  });
}

test("a typing run that never resolves stops at its deadline with the reason on the card and in the notes, and types nothing when its hung call returns", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  const late = fastBounds(cx);
  const release = gated();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  assert.match(draw(view), /Typing into the terminal…/);
  late();
  await until(() => Boolean(view.answers.get("toolu_1")?.stopped));
  const text = draw(view);
  assert.ok(!text.includes("Typing into the terminal…"));
  assert.ok(text.includes("Stopped typing: the typing did not finish in time. The terminal dialog may hold part of the answer, so finish it there."));
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.outcome]), [["send press", "sending"], ["send result", "stopped: the typing did not finish in time"]]);
  release();
  await settle();
  assert.ok(sim.calls.length > 0, "the hung call returned");
  assert.deepEqual(typedKeys(sim), []);
  assert.deepEqual(view.cards.map((card) => card.id), ["toolu_1"]);
});

test("a run whose card has gone sends no key and no barrier once its hung call returns", async () => {
  const sim = terminalWith([pickQ]);
  asks("toolu_1");
  const { view, cx } = await open();
  fastBounds(cx);
  const release = gated();
  press(view, cx, "enter");
  press(view, cx, "enter");
  await settle();
  rmSync(questionPath("toolu_1"));
  fireBridge(questionPath("toolu_1"));
  await until(() => view.cards.length === 0);
  release();
  await until(() => resultNote(view));
  assert.ok(sim.calls.length > 0, "the hung call returned");
  assert.deepEqual(sim.calls.filter(([cmd]) => cmd === "keys" || cmd === "send"), []);
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.outcome]), [["send press", "sending"], ["send result", "closed: the card closed"]]);
});

test("a cancel run that never resolves stops at its deadline with the reason on the card and a send result note", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  const late = fastBounds(cx);
  hangTyping();
  draw(view);
  clickOn("card-toolu_1-cancel", cx);
  await settle();
  assert.match(draw(view), /Typing into the terminal…/);
  late();
  await until(() => Boolean(view.answers.get("toolu_1")?.stopped));
  const text = draw(view);
  assert.ok(!text.includes("Typing into the terminal…"));
  assert.ok(text.includes("Stopped typing: the typing did not finish in time. The terminal dialog may hold part of the answer, so finish it there."));
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.card, e.outcome]), [["send result", "toolu_1", "stopped: the typing did not finish in time"]]);
});

test("an approval pick that never resolves stops at its deadline with the reason on the card and a send result note", async () => {
  promptIn();
  asksPermission();
  const { view, cx } = await openReady();
  const late = fastBounds(cx);
  hangTyping();
  draw(view);
  clickOn("card-toolu_P-row-2", cx);
  await settle();
  assert.match(draw(view), /Typing into the terminal…/);
  late();
  await until(() => Boolean(view.answers.get("toolu_P")?.stopped));
  const text = draw(view);
  assert.ok(!text.includes("Typing into the terminal…"));
  assert.ok(text.includes("Stopped typing: the typing did not finish in time. The terminal dialog may hold part of the answer, so finish it there."));
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.card, e.outcome]), [["send result", "toolu_P", "stopped: the typing did not finish in time"]]);
});

test("an approval the card confirmed stays gone while the delete of its file hangs, and the note reads sent", async () => {
  promptIn({}, { write: false });
  asksPermission();
  const { view, cx } = await openReady();
  fastBounds(cx);
  globalThis.unlinkHold = (path) => (path === permissionPath("toolu_P") ? new Promise(() => {}) : undefined);
  draw(view);
  clickOn("card-toolu_P-row-2", cx);
  await until(() => resultNote(view));
  assert.deepEqual(view.cards, []);
  assert.ok(existsSync(permissionPath("toolu_P")));
  await view.loadCards(cx);
  await pulse(cx);
  await tick(view, cx);
  assert.deepEqual(view.cards, []);
  assert.deepEqual((await sendNotes(view)).map((e) => [e.reason, e.outcome]), [["send result", "sent"]]);
});

test("a read that listed a card before dropCards changes no card when it ends, so the dropped card stays gone", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  fastBounds(cx);
  let release;
  let reached = false;
  const held = new Promise((r) => { release = r; });
  globalThis.readHold = (path) => (path === questionPath("toolu_1") ? (reached = true, held) : undefined);
  view.loadCards(cx);
  await until(() => reached);
  view.dropCards((card) => card.id === "toolu_1", cx);
  assert.deepEqual(view.cards, []);
  release();
  await settle();
  assert.deepEqual(view.cards, []);
});

test("question reads that each take longer than the read limit still update the cards while pulses keep starting new reads", async () => {
  asks("toolu_1");
  const { view, cx } = await open();
  fastBounds(cx);
  const dir = join(bridge(), "questions");
  globalThis.readHold = (path) => (path === dir ? new Promise((r) => setTimeout(r, 30)) : undefined);
  const beats = setInterval(() => cx.timers[500](cx), 10);
  try {
    asks("toolu_2", "t1", [otherQ]);
    fireBridge(questionPath("toolu_2"));
    await until(() => view.cards.some((card) => card.id === "toolu_2"), 300);
    rmSync(questionPath("toolu_1"));
    fireBridge(questionPath("toolu_1"));
    await until(() => !view.cards.some((card) => card.id === "toolu_1"), 300);
  } finally {
    clearInterval(beats);
  }
  assert.deepEqual(view.cards.map((card) => card.id), ["toolu_2"]);
});

test("a sub-agent known only from its own lines shows no running row and no running note, and shows once its meta arrives", async (t) => {
  frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  mkdirSync(subagents(), { recursive: true });
  writeFileSync(agentFile("ghost"), jsonl([sideUser("ghost", "g-u", NOW - 5000)]));
  liveAgents = [{ address: "t1", status: "idle" }];
  const { view } = await open();
  draw(view);
  assert.equal(view.feed.agents().find((agent) => agent.agentId === "ghost").status, "unknown");
  assert.ok(!globalThis.drawn.some((text) => /\brunning\b/.test(String(text))), "nothing is drawn as running");
  assert.deepEqual(await runningNotes(view), []);
  writeFileSync(metaFile("ghost"), JSON.stringify({ agentType: "plugin:checker", description: "Check links" }));
  await fire([metaFile("ghost")]);
  draw(view);
  assert.ok(globalThis.drawn.includes("Agents · 1 running"));
  assert.deepEqual((await runningNotes(view)).at(-1).rows, [{ id: "ghost", type: "plugin:checker", description: "Check links", lead: false, waiting: null }]);
});

test("while the feed watch is set, the slow timer reads sub-agent files no watch reported once its catch-up time has passed, and reads no sub-agent file when none is new", async (t) => {
  const later = frozen(t, NOW);
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  mkdirSync(subagents(), { recursive: true });
  writeFileSync(agentFile("old"), jsonl([sideUser("old", "o-u", NOW - 5000)]));
  writeFileSync(metaFile("old"), JSON.stringify({ agentType: "plugin:old", finished: true }));
  const { view, cx } = await open();
  const exec = globalThis.host.exec;
  const tails = [];
  globalThis.host.exec = async (command, args) => { tails.push(args[2]); return exec(command, args); };
  writeFileSync(metaFile("quiet"), JSON.stringify({ agentType: "plugin:checker", description: "Check links" }));
  writeFileSync(agentFile("quiet"), jsonl([sideUser("quiet", "q-u", NOW)]));
  appendFileSync(agentFile("old"), jsonl([sideUser("old", "o-2", NOW)]));
  later(CATCH_UP_MS / 2);
  cx.tick(cx);
  await settle();
  assert.equal(view.feed.agents().some((agent) => agent.agentId === "quiet"), false, "no pass before the catch-up time");
  later(CATCH_UP_MS / 2);
  cx.tick(cx);
  await settle();
  assert.equal(view.feed.agents().find((agent) => agent.agentId === "quiet").status, "running");
  assert.deepEqual(tails.filter((path) => path !== transcript()), [], "the pass reads only new files");
  const version = view.feed.version;
  later(CATCH_UP_MS);
  cx.tick(cx);
  await settle();
  assert.equal(view.feed.version, version);
  assert.deepEqual(tails.filter((path) => path !== transcript()), []);
  shownWindow = { visible: false };
  writeFileSync(metaFile("hidden"), JSON.stringify({ agentType: "plugin:hidden" }));
  later(CATCH_UP_MS);
  cx.tick(cx);
  await settle();
  assert.equal(view.feed.agents().some((agent) => agent.agentId === "hidden"), false, "no pass while the window is hidden");
});

test("a sub-agent read that throws notes the file as a feed read failure, and a later main transcript change reads the rest of it once", async () => {
  record("sessions", "t1", "sess-1", 10);
  writeFileSync(transcript(), jsonl([prompt("u1", "Go")]));
  mkdirSync(subagents(), { recursive: true });
  writeFileSync(metaFile("big"), JSON.stringify({ agentType: "plugin:big", finished: true }));
  const { view, cx } = await open();
  const steps = Array.from({ length: 400 }, (_, at) => sideUser("big", `b-${at}`, NOW + at));
  writeFileSync(agentFile("big"), jsonl(steps).replace(/Do the work\./g, () => `Do the work. ${"x".repeat(1000)}`));
  const sleep = cx.sleep;
  cx.sleep = (ms = 0) => (ms === 0 ? Promise.reject(new Error("paused out")) : sleep(ms));
  await fire([agentFile("big")]);
  cx.sleep = sleep;
  await view.noting;
  const failed = (notesOf()?.entries ?? []).filter((e) => e.reason === "feed read failed");
  assert.deepEqual(failed.map((e) => [e.terminal, e.file, e.error]), [["t1", agentFile("big"), "paused out"]]);
  assert.equal(view.feed.incomplete, true);
  const exec = globalThis.host.exec;
  const tails = [];
  globalThis.host.exec = async (command, args) => { tails.push([args[2], Number(args[1].slice(1)) - 1]); return exec(command, args); };
  appendFileSync(transcript(), jsonl([reply("a1", "Still here.")]));
  await fire([transcript()]);
  assert.equal(view.feed.incomplete, false);
  const [[file, from]] = tails.filter(([path]) => path === agentFile("big"));
  assert.equal(file, agentFile("big"));
  assert.ok(from > 0 && from < statSync(agentFile("big")).size, "the read goes on from its place");
  assert.deepEqual([view.feed.agents().find((agent) => agent.agentId === "big").last, view.feed.agents().find((agent) => agent.agentId === "big").status], [NOW + 399, "done"]);
});

function commandWorld() {
  const user = join(h, ".claude");
  const work = join(h, "work");
  const dev = join(user, "plugins", "cache", "market", "workbench-dev-team", "1.0.0");
  const skillAt = (dir, name, description) => {
    mkdirSync(join(dir, "skills", name), { recursive: true });
    writeFileSync(join(dir, "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n`);
  };
  skillAt(user, "fluidmeet", "Read the meetings.");
  skillAt(user, "fluidnotes", "Keep notes.");
  skillAt(join(work, ".claude"), "deploy", "Deploy this app.");
  mkdirSync(join(work, ".claude", "commands"), { recursive: true });
  writeFileSync(join(work, ".claude", "commands", "seed.md"), "---\ndescription: Seed the database.\n---\nSeed it.\n");
  skillAt(dev, "develop", "Apply the standards.");
  writeFileSync(join(user, "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "workbench-dev-team@market": [{ scope: "user", installPath: dev }] } }));
  writeFileSync(join(user, "settings.json"), JSON.stringify({ enabledPlugins: { "workbench-dev-team@market": true } }));
  mkdirSync(join(bridge(), "sessions"), { recursive: true });
  writeFileSync(join(bridge(), "sessions", "t1.json"), JSON.stringify({ protocol: 1, terminal: "t1", session_id: "sess-1", cwd: work, transcript_path: transcript("sess-1"), at: 10 }));
  writeFileSync(transcript(), jsonl([prompt("u1", "Start"), reply("a1", "Ready.")]));
}

async function commandBox() {
  commandWorld();
  const opened = await open();
  draw(opened.view);
  return opened;
}

const listed = (view) => {
  draw(view);
  const rows = globalThis.tree.filter(([parent, kid]) => parent === "chat-commands" && kid.startsWith("chat-command-")).map(([, kid]) => kid);
  return rows.map((id) => globalThis.handlers.find(([k, , at, button]) => k === "on_mouse_down" && at === id && button === "left") && id);
};
const mouseClick = (view, id, cx) => {
  const press = globalThis.handlers.filter(([k, , at, button]) => k === "on_mouse_down" && at === id && button === "left");
  assert.ok(press.length, `no press handler on ${id}`);
  globalThis.box.handlers.blur({}, cx);
  press.at(-1)[1]({ button: "left", click_count: 1, position: { x: 0, y: 0 } }, cx);
  draw(view);
};
const listText = (view) => {
  const text = draw(view);
  return globalThis.tree.some(([, kid]) => kid === "chat-commands") ? text : null;
};
const textareaKeys = {
  up: () => globalThis.box.moves.push("up"),
  down: () => globalThis.box.moves.push("down"),
  tab: (cx) => {
    globalThis.box.replace("  ");
    globalThis.box.handlers.change({}, cx);
  },
  enter: (cx) => pressEnter(cx),
  escape: () => {},
};
const keyPress = (keystroke, cx) => {
  const context = globalThis.styles.findLast(([id, k]) => id === "chat-compose-box" && k === "key_context")?.[2];
  const binding = context && everBound.flat().findLast((b) => b.keystroke === keystroke && b.context === `${context} > Input`);
  const action = binding && globalThis.handlers.findLast(([k, , at, name]) => k === "on_action" && at === "chat-compose-box" && name === binding.action);
  if (action) {
    const propagated = cx.propagated;
    action[1]({ action: binding.action }, cx);
    if (cx.propagated === propagated) return "list";
  }
  if (textareaKeys[keystroke]) {
    textareaKeys[keystroke](cx);
    return "textarea";
  }
  boxKeyDown(keystroke, cx);
  return "key down";
};

test("typing / at the start of the box lists built-ins, user and project skills and commands, and enabled plugin skills, each with its description", async () => {
  const { view, cx } = await commandBox();
  assert.equal(listText(view), null);
  typeIn("/", cx);
  await settle();
  assert.ok(listText(view).split("\n").some((line) => /^\d+ commands · /.test(line)));
  for (const [query, name, description] of [["fluidm", "/fluidmeet", "Read the meetings."], ["fluidn", "/fluidnotes", "Keep notes."], ["depl", "/deploy", "Deploy this app."], ["seed", "/seed", "Seed the database."], ["workbench", "/workbench-dev-team:develop", "Apply the standards."], ["model", "/model", "Switch model"], ["reload-p", "/reload-plugins", "Activate pending plugin changes in the current session"]]) {
    typeIn(`/${query}`, cx);
    const lines = listText(view).split("\n");
    assert.ok(lines.includes(name) && lines.includes(description), name);
  }
});

test("the command list narrows as Mike types and closes once the text is no lone slash word", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  const text = listText(view);
  assert.ok(text.includes("/fluidmeet") && text.includes("/fluidnotes"));
  assert.ok(!text.split("\n").includes("/model") && !text.split("\n").includes("/deploy"));
  assert.equal(listed(view).length, 2);
  typeIn("/dev", cx);
  assert.ok(listText(view).split("\n").includes("/workbench-dev-team:develop"), "a plugin skill matches by its own name after the plugin's");
  for (const text of ["/zzz", "/fluid ", "hello /fluid", " /fluid", "/fluid\nmore", ""]) {
    typeIn(text, cx);
    assert.equal(listText(view), null, JSON.stringify(text));
  }
});

test("with the list open, Down, Up, Ctrl+N and Ctrl+P reach the list through its key bindings, move the highlight and wrap, and Tab picks it", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  assert.equal(keyPress("down", cx), "list");
  assert.equal(globalThis.box.text, "/fluidnotes");
  draw(view);
  assert.equal(keyPress("tab", cx), "list");
  assert.equal(globalThis.box.text, "/fluidnotes ");
  assert.deepEqual(globalThis.box.selected_range(), { start: 12, end: 12 });
  assert.equal(listText(view), null);
  typeIn("/fluid", cx);
  draw(view);
  keyPress("up", cx);
  keyPress("tab", cx);
  assert.equal(globalThis.box.text, "/fluidnotes ", "Up from the first entry wraps to the last");
  typeIn("/fluid", cx);
  draw(view);
  keyPress("ctrl-n", cx);
  draw(view);
  keyPress("ctrl-p", cx);
  draw(view);
  keyPress("tab", cx);
  assert.equal(globalThis.box.text, "/fluidmeet ");
  typeIn("/fluid", cx);
  draw(view);
  keyPress("down", cx);
  typeIn("/fluidm", cx);
  draw(view);
  keyPress("tab", cx);
  assert.equal(globalThis.box.text, "/fluidmeet ", "a new query starts at the top again");
  assert.deepEqual(globalThis.box.moves, [], "the text area's own Up and Down never ran");
});

test("each move puts the highlighted command in the box with the cursor at the end, and the list stays filtered by what Mike typed", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  const shown = () => {
    const text = listText(view);
    assert.ok(text, "the list stays open");
    return text.split("\n").filter((line) => line.startsWith("/"));
  };
  const before = shown();
  assert.deepEqual(before, ["/fluidmeet", "/fluidnotes"]);
  for (const [key, text] of [["down", "/fluidnotes"], ["down", "/fluidmeet"], ["up", "/fluidnotes"], ["ctrl-p", "/fluidmeet"], ["ctrl-n", "/fluidnotes"]]) {
    keyPress(key, cx);
    assert.equal(globalThis.box.text, text, key);
    assert.deepEqual(globalThis.box.selected_range(), { start: text.length, end: text.length }, key);
    assert.equal(view.compose.now, text, key);
    assert.deepEqual(shown(), before, key);
  }
  globalThis.box.handlers.change({}, cx);
  assert.deepEqual(shown(), before, "a change event for the filled text keeps the list and its highlight");
  assert.equal(keyPress("tab", cx), "list");
  assert.equal(globalThis.box.text, "/fluidnotes ");
});

test("Esc after moving puts back what Mike typed, with the cursor at the end, and closes the list", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  keyPress("down", cx);
  draw(view);
  keyPress("up", cx);
  draw(view);
  assert.equal(keyPress("escape", cx), "list");
  assert.equal(globalThis.box.text, "/fluid");
  assert.deepEqual(globalThis.box.selected_range(), { start: 6, end: 6 });
  assert.equal(view.compose.now, "/fluid");
  assert.equal(listText(view), null);
  typeIn("/fluidn", cx);
  assert.ok(listText(view).includes("/fluidnotes"));
});

test("typing after a move filters by the new text again", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  keyPress("down", cx);
  typeIn("/fluidm", cx);
  const text = listText(view).split("\n");
  assert.ok(text.includes("/fluidmeet") && !text.includes("/fluidnotes"));
});

test("with the list closed, Up, Down, Tab and Esc are the text area's own keys", async () => {
  const { view, cx } = await commandBox();
  typeIn("Hello", cx);
  draw(view);
  assert.ok(!globalThis.styles.some(([id, k]) => id === "chat-compose-box" && k === "key_context"));
  for (const keystroke of ["up", "down", "tab", "escape"]) assert.equal(keyPress(keystroke, cx), "textarea", keystroke);
  assert.deepEqual(globalThis.box.moves, ["up", "down"]);
  assert.equal(globalThis.box.text, "Hello  ");
});

test("a list key pressed after the list closed but before it redraws goes on to the text area", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  typeIn("/fluid more", cx);
  assert.equal(keyPress("down", cx), "textarea");
  assert.deepEqual(globalThis.box.moves, ["down"]);
  assert.equal(keyPress("tab", cx), "textarea");
  assert.equal(globalThis.box.text, "/fluid more  ");
});

test("a new panel binds the six list keys once, each to its action in the list's context over the text area", async () => {
  await commandBox();
  assert.deepEqual(everBound, [[
    { keystroke: "up", action: "agent_chat_menu_up", context: "AgentChatCommands > Input" },
    { keystroke: "ctrl-p", action: "agent_chat_menu_up", context: "AgentChatCommands > Input" },
    { keystroke: "down", action: "agent_chat_menu_down", context: "AgentChatCommands > Input" },
    { keystroke: "ctrl-n", action: "agent_chat_menu_down", context: "AgentChatCommands > Input" },
    { keystroke: "tab", action: "agent_chat_menu_pick", context: "AgentChatCommands > Input" },
    { keystroke: "escape", action: "agent_chat_menu_close", context: "AgentChatCommands > Input" },
  ]]);
});

test("a refused key binding is noted, the panel still opens, and the list keys stay the text area's", async () => {
  bindRefusal = new Error("bad context");
  const { view, cx } = await commandBox();
  await view.noting;
  assert.deepEqual((notesOf()?.entries ?? []).filter((e) => e.reason === "keys").map((e) => e.error), ["bad context"]);
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  for (const keystroke of ["up", "down", "tab", "escape"]) assert.equal(keyPress(keystroke, cx), "textarea", keystroke);
  assert.deepEqual(globalThis.box.moves, ["up", "down"]);
  assert.equal(view.menu.at, 0, "the highlight stays put");
  assert.equal(view.menu.fill ?? null, null);
});

test("after a move and Tab, Backspace back to the whole name filters by that name, and Enter sends it", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  keyPress("down", cx);
  draw(view);
  keyPress("tab", cx);
  assert.equal(globalThis.box.text, "/fluidnotes ");
  typeIn("/fluidnotes", cx);
  const shown = listText(view).split("\n").filter((line) => line.startsWith("/"));
  assert.deepEqual(shown, ["/fluidnotes"]);
  keyPress("enter", cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "/fluidnotes"]]);
});

test("after a filled command is sent, or the box is cleared, typing that name by hand filters by it, and Enter sends it", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  for (const [how, end] of [["send", (cx) => keyPress("enter", cx)], ["clear", (cx) => boxKeyDown("cmd-shift-backspace", cx)]]) {
    typeIn("/fluid", cx);
    draw(view);
    keyPress("down", cx);
    draw(view);
    end(cx);
    await settle();
    assert.equal(globalThis.box.text, "", how);
    typeIn("/fluidnotes", cx);
    assert.deepEqual(listText(view).split("\n").filter((line) => line.startsWith("/")), ["/fluidnotes"], how);
    keyPress("enter", cx);
    await settle();
    assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/fluidnotes"], how);
  }
  assert.equal(sends(calls).length, 3);
});

test("a mouse click on a listed command picks it on the press, keeps the keyboard in the box and sends nothing", async () => {
  const calls = claudeAt();
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  const focused = globalThis.box.focused;
  const stopped = cx.stopped;
  const [, second] = listed(view);
  mouseClick(view, second, cx);
  assert.equal(globalThis.box.text, "/fluidnotes ");
  assert.deepEqual(globalThis.box.selected_range(), { start: 12, end: 12 });
  assert.ok(globalThis.box.focused > focused);
  assert.equal(cx.stopped, stopped + 1);
  assert.equal(listText(view), null);
  await settle();
  assert.deepEqual(sends(calls), []);
  typeIn("/fluid", cx);
  assert.equal(listed(view).length, 2);
  assert.ok(!globalThis.handlers.some(([k, , at]) => k === "on_click" && /^chat-command-\d+$/.test(at)), "a listed command has no click handler");
});

test("Esc closes the command list through its key binding without leaving the box, and typing on opens it again", async () => {
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  const blurred = globalThis.box.blurred;
  assert.equal(keyPress("escape", cx), "list");
  assert.equal(globalThis.box.blurred, blurred);
  assert.equal(globalThis.box.text, "/fluid");
  assert.equal(listText(view), null);
  assert.equal(keyPress("down", cx), "textarea", "with the list closed the arrow keys are the box's");
  typeIn("/fluidn", cx);
  assert.ok(listText(view).includes("/fluidnotes"));
});

test("Enter on a partial command picks the highlighted one and sends nothing; Enter on a whole command name sends it", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  typeIn("/fluid", cx);
  draw(view);
  assert.equal(keyPress("enter", cx), "textarea", "Enter is the text area's own key and reaches the list through its submit event");
  await settle();
  assert.equal(globalThis.box.text, "/fluidmeet ");
  assert.deepEqual(sends(calls), []);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "/fluidmeet "]]);
  typeIn("/fluidnotes", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/fluidnotes"], "a whole name with the list open sends at once");
  typeIn("/fluid", cx);
  draw(view);
  keyPress("escape", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/fluid"], "with the list closed Enter sends what is typed");
});

test("a slash command from the box is pasted into the terminal and entered as typed, and hc's answer that no turn started counts as sent", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: false, status: "done", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/reload-plugins", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "/reload-plugins"]]);
  assert.equal(globalThis.box.text, "");
  assert.equal(noteOf(draw(view)), undefined);
  typeIn("/effort low", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/effort low"]);
  assert.equal(noteOf(draw(view)), undefined);
  typeIn("Hello", cx);
  pressEnter(cx);
  await settle();
  assert.match(noteOf(draw(view)), /^Not sent: hc did not confirm the send/, "a prompt that started no turn is still unconfirmed");
  typeIn("/Users/mike/shot.png what is this?", cx);
  pressEnter(cx);
  await settle();
  assert.match(noteOf(draw(view)), /^Not sent: hc did not confirm the send/, "a prompt that starts with a path is no command");
});

test("a line that starts with ! is sent as typed, so Claude Code runs it in shell mode", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "working", turn: 2 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("!git status --short", cx);
  draw(view);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "!git status --short"]]);
  assert.equal(globalThis.box.text, "");
  assert.equal(noteOf(draw(view)), undefined);
  assert.equal(listText(view), null);
});

test("a command that refuses to send shows the refusal and keeps the text, as a prompt does", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 9, stdout: JSON.stringify({ error: { kind: "gone", message: "t1 has ended" } }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/model", cx);
  pressEnter(cx);
  await settle();
  assert.equal(sends(calls).length, 1);
  assert.equal(noteOf(draw(view)), "Not sent: hc refused it: t1 has ended. Your text stays in the box.");
  assert.equal(globalThis.box.text, "/model");
  assert.ok(!draw(view).includes("menu is open in the terminal"));
});

test("a menu command such as /model runs, and the chat says its menu is open in the terminal, with Show terminal switching to the terminal view", async () => {
  claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: false, status: "done", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/model", cx);
  pressEnter(cx);
  await settle();
  const text = draw(view);
  assert.ok(text.split("\n").includes("The /model menu is open in the terminal. Answer it there."));
  assert.ok(text.split("\n").includes("Show terminal"));
  assert.equal(noteOf(text), undefined);
  commands = [];
  clickOn("chat-composer-terminal", cx);
  assert.deepEqual(commands, [["pane.focus", { terminal: "t1" }]]);
  assert.ok(!draw(view).includes("menu is open in the terminal"), "the note goes once Mike follows it");
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", zoomed: true, focused: true }];
  typeIn("/cost", cx);
  pressEnter(cx);
  await settle();
  assert.ok(draw(view).split("\n").includes("The /usage menu is open in the terminal. Answer it there."), "an alias names its command");
  commands = [];
  clickOn("chat-composer-terminal", cx);
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]], "with the chat zoomed it switches to the terminal view");
});

test("a menu command with an argument, or a command that opens no menu, shows no menu note, and the next send clears an old one", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: false, status: "done", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  for (const line of ["/model sonnet", "/compact", "!ls", "What is /model?"]) {
    typeIn(line, cx);
    pressEnter(cx);
    await settle();
    assert.ok(!draw(view).includes("menu is open in the terminal"), line);
  }
  typeIn("/config", cx);
  pressEnter(cx);
  await settle();
  assert.ok(draw(view).includes("The /config menu is open in the terminal."));
  typeIn("/compact", cx);
  pressEnter(cx);
  await settle();
  assert.ok(!draw(view).includes("menu is open in the terminal"));
  assert.equal(sends(calls).length, 6);
});

test("Down or Ctrl+N through the list's key binding, then Enter through the text area's submit event, runs the command the box now shows", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/", cx);
  await settle();
  for (const key of ["down", "ctrl-n"]) {
    typeIn("/fluid", cx);
    draw(view);
    assert.equal(keyPress(key, cx), "list", key);
    assert.equal(globalThis.box.text, "/fluidnotes", key);
    draw(view);
    assert.equal(keyPress("enter", cx), "textarea", key);
    await settle();
    assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/fluidnotes"], key);
  }
  assert.equal(sends(calls).length, 2);
});

test("Enter after Down or Up onto a name that starts another name sends the name the box shows, not the longer one", async () => {
  const calls = claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: true, status: "idle", turn: 1 }), stderr: "" }));
  commandWorld();
  for (const name of ["hello", "helper"]) {
    mkdirSync(join(h, ".claude", "skills", name), { recursive: true });
    writeFileSync(join(h, ".claude", "skills", name, "SKILL.md"), `---\ndescription: ${name}.\n---\n`);
  }
  const { view, cx } = await open();
  draw(view);
  typeIn("/", cx);
  await settle();
  for (const keys of [["down"], ["up", "up"]]) {
    typeIn("/hel", cx);
    assert.deepEqual(listText(view).split("\n").filter((line) => line.startsWith("/")), ["/hello", "/help", "/helper"]);
    for (const key of keys) {
      keyPress(key, cx);
      draw(view);
    }
    assert.equal(globalThis.box.text, "/help", keys.join(" "));
    const shown = [];
    const change = globalThis.box.handlers.change;
    globalThis.box.handlers.change = (e, cx) => {
      shown.push(globalThis.box.text);
      change(e, cx);
    };
    keyPress("enter", cx);
    globalThis.box.handlers.change = change;
    await settle();
    assert.deepEqual(sends(calls).at(-1), ["send", "--json", "t1", "--", "/help"], keys.join(" "));
    assert.ok(globalThis.box.text !== "/helper " && !shown.includes("/helper "), keys.join(" "));
  }
  assert.equal(sends(calls).length, 2);
});

test("Enter on an exact name or alias runs it, even when another entry starts with the same letters", async () => {
  const calls = claudeAt();
  commandWorld();
  mkdirSync(join(h, ".claude", "skills", "rc-tools"), { recursive: true });
  writeFileSync(join(h, ".claude", "skills", "rc-tools", "SKILL.md"), "---\ndescription: RC tools.\n---\n");
  const { view, cx } = await open();
  draw(view);
  typeIn("/", cx);
  await settle();
  typeIn("/rc", cx);
  assert.ok(listText(view).includes("/rc-tools"));
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(calls), [["send", "--json", "t1", "--", "/rc"]]);
});

test("typing in the box clears the note that a menu is open in the terminal", async () => {
  claudeAt({ app: "claude-code", state: "idle" }, () => ({ code: 0, stdout: JSON.stringify({ started: false, status: "done", turn: 1 }), stderr: "" }));
  const { view, cx } = await commandBox();
  typeIn("/model", cx);
  pressEnter(cx);
  await settle();
  assert.ok(draw(view).includes("The /model menu is open in the terminal."));
  typeIn("Next", cx);
  assert.ok(!draw(view).includes("menu is open in the terminal"));
});

const SESSION_ID = "7c115f0c-2a9e-4b7d-8c3a-9e210d6f4b8a";
const INBOX_NAME = /^(\d{13})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const hostDir = (id = SESSION_ID) => join(chatRoot, "hosts", id);
const inboxOf = (id = SESSION_ID) => (existsSync(join(hostDir(id), "in")) ? readdirSync(join(hostDir(id), "in")).sort() : []);
const pendingRows = (view) => view.feed.turns().filter((turn) => turn.prompt?.pending).map((turn) => [turn.prompt.detail, turn.prompt.pending.state]);
const pendingWhy = (view) => view.feed.turns().filter((turn) => turn.prompt?.pending).map((turn) => [turn.prompt.pending.state, turn.prompt.pending.why]);
const shownCount = (view, text) => {
  draw(view);
  return globalThis.markdown.filter(([, md]) => md === text).length;
};

function hostAppend(id, lines, patch = {}) {
  const log = join(hostDir(id), "log", "000000000001.jsonl");
  const seq = readFileSync(log, "utf8").split("\n").filter(Boolean).length;
  appendFileSync(log, lines.map((line, at) => `${JSON.stringify({ seq: seq + at + 1, at: 1, ...line })}\n`).join(""));
  const state = JSON.parse(readFileSync(join(hostDir(id), "state.json"), "utf8"));
  writeFileSync(join(hostDir(id), "state.json"), JSON.stringify({ ...state, ...patch, beat_at: Date.now(), segments: [{ first: 1, bytes: statSync(log).size }] }));
}

const HOST_PID = 4242;

async function sessionPane({ state = "idle", requests = [], patch = {} } = {}) {
  const calls = chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [], { session_state: state, requests, pid: HOST_PID, ...patch });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  const opened = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(opened.view).includes("Host reply 1"));
  draw(opened.view);
  return { ...opened, calls };
}

const inboxCommand = (name) => JSON.parse(readFileSync(join(hostDir(), "in", name), "utf8"));

test("Enter in a session pane writes one user command with its attachments to the host's inbox, and shows the message at once as a pending row", async () => {
  const { view, cx, calls } = await sessionPane();
  typeIn("Run the tests.", cx);
  handler("on_drop", "agent-chat")({ paths: ["/work/My Notes/a.md"] }, cx);
  assert.deepEqual(view.files, ["/work/My Notes/a.md"], "a drop attaches to the main box");
  draw(view);
  const write = globalThis.host.writeTextFile;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  globalThis.host.writeTextFile = async (...a) => {
    if (a[0].startsWith(join(hostDir(), "in"))) await held;
    return write(...a);
  };
  try {
    pressEnter(cx);
    await until(() => pendingRows(view).length === 1);
    assert.deepEqual(inboxOf(), [], "the write has not ended yet");
    assert.deepEqual(pendingRows(view), [["Run the tests. \"/work/My Notes/a.md\"", "sending"]], "the row shows before the write ends");
    assert.deepEqual([globalThis.box.text, view.files], ["", []], "the box clears before the write ends");
  } finally {
    release();
    globalThis.host.writeTextFile = write;
  }
  await until(() => inboxOf().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "user", text: "Run the tests.", paths: ["/work/My Notes/a.md"], now: false });
  assert.match(view.from, UUID);
  assert.deepEqual(pendingRows(view), [["Run the tests. \"/work/My Notes/a.md\"", "sending"]]);
  assert.equal(shownCount(view, "Run the tests. \"/work/My Notes/a.md\""), 1);
  assert.deepEqual([globalThis.box.text, view.files], ["", []]);
  assert.ok(!calls.some(([kind]) => kind === "hc"), "a session pane sends nothing through hc");
  typeIn("Second.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 2);
  assert.equal(inboxCommand(inboxOf()[1]).from, view.from, "one pane keeps one from");
});

test("a pending message is confirmed by the host's sent line and leaves on taken, so the replayed message shows once", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Run the tests.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const { id } = inboxCommand(inboxOf()[0]);
  hostAppend(SESSION_ID, [{ kind: "sent", qids: [id], uuid: "m1", now: false, context: 0 }, { kind: "ack", cmd_id: id, cmd: "user", from: view.from, ok: true, result: { state: "sent" } }], { session_state: "running" });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Run the tests.", "sent"]]);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "user", uuid: "r1", isReplay: true, message: { role: "user", content: "Run the tests." } } }, { kind: "taken", qids: [id], uuid: "m1", replay_uuid: "r1" }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), []);
  assert.equal(shownCount(view, "Run the tests."), 1);
});

test("a message sent while Claude runs shows as queued, follows the host's queue, and moves into the transcript when taken", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  assert.equal(view.working(), true);
  typeIn("Then commit.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const { id, text } = inboxCommand(inboxOf()[0]);
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: [{ qid: id, text, paths: [], at: 1 }] }, { kind: "ack", cmd_id: id, cmd: "user", from: view.from, ok: true, result: { state: "queued" } }], { queue: { paused: false, items: [{ qid: id, text, paths: [], at: 1 }] } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Then commit.", "queued"]]);
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: [] }, { kind: "sent", qids: [id], uuid: "m2", now: false, context: 0 }], { queue: { paused: false, items: [] } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Then commit.", "sent"]]);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "user", uuid: "r2", isReplay: true, message: { role: "user", content: "Then commit." } } }, { kind: "taken", qids: [id], uuid: "m2", replay_uuid: "r2" }], { session_state: "idle" });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), []);
  assert.equal(shownCount(view, "Then commit."), 1);
  assert.equal(view.working(), false);
});

test("a message the host refuses stays in the chat, marked refused, with the files it could not find", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Read it", cx);
  handler("on_drop", "agent-chat")({ paths: ["/work/gone.txt"] }, cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const { id } = inboxCommand(inboxOf()[0]);
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "user", from: view.from, ok: false, error: "missing-path", message: null, paths: ["/work/gone.txt"] }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Read it /work/gone.txt", "refused"]]);
  assert.equal(shownCount(view, "Read it /work/gone.txt"), 1);
  assert.ok(draw(view).includes("/work/gone.txt"), "the row names the file the host could not find");
});

test("a ! line in a session pane writes a bang command, shows at once, and becomes one row with its output when its result is in", async () => {
  const { view, cx } = await sessionPane();
  typeIn("!git status", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "bang", command: "git status" });
  assert.deepEqual(pendingRows(view), [["! git status", "sending"]]);
  hostAppend(SESSION_ID, [{ kind: "bang", qid: id, command: "git status" }, { kind: "ack", cmd_id: id, cmd: "bang", from: view.from, ok: true, result: { state: "running" } }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["! git status", "running"]]);
  hostAppend(SESSION_ID, [{ kind: "bang_result", qid: id, code: 0, signal: null, stdout: "nothing to commit", stderr: "", stdout_cut: 0, stderr_cut: 0, timed_out: false, duration_ms: 12 }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), []);
  const row = view.feed.turns().flatMap((turn) => turn.items).find((item) => item.detail === "! git status");
  assert.deepEqual(row.output, { text: "nothing to commit", error: "" });
});

test("a session pane refuses at once a message over the host's limit, and one sent before the pane is attached, keeping the text in the box", async () => {
  const { view, cx } = await sessionPane();
  typeIn("a".repeat(65537), cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual([inboxOf(), pendingRows(view)], [[], []]);
  assert.equal(globalThis.box.text, "a".repeat(65537));
  assert.ok(view.compose.note);
  chatMachine();
  const { cx: lone } = await open({ session: "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d", machine: null });
  typeIn("Hello", lone);
  pressEnter(lone);
  await settle();
  assert.equal(globalThis.box.text, "Hello");
  assert.ok(!existsSync(join(chatRoot, "hosts", "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d")));
});

test("messages sent in a starting chat before it reaches its host are held, then written once each and in order once it attaches", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "run" ? gate.then(() => hc(args)) : hc(args));
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view, cx } = await open(split.props);
  await until(() => view.chat.starting);
  typeIn("first", cx);
  pressEnter(cx);
  await settle();
  typeIn("second", cx);
  pressEnter(cx);
  await settle();
  assert.equal(globalThis.box.text, "");
  assert.ok(view.compose.note);
  assert.deepEqual(inboxOf(id), []);
  release();
  await until(() => view.chat.attached && inboxOf(id).length === 2);
  await settle();
  const written = inboxOf(id).map((name) => JSON.parse(readFileSync(join(hostDir(id), "in", name), "utf8")));
  assert.deepEqual(written.map((command) => [command.cmd, command.text]), [["user", "first"], ["user", "second"]]);
  assert.equal(new Set(written.map((command) => command.id)).size, 2);
  assert.equal(view.compose.note, null);
  assert.equal(pendingRows(view).length, 2);
});

test("messages held in a starting chat go back in the box, in order, when the host does not start", async () => {
  chatMachine();
  const hc = globalThis.host.hc;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  globalThis.host.hc = async (args) => (args[0] === "run" ? gate.then(() => ({ code: 1, stdout: "", stderr: "no room" })) : hc(args));
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view, cx } = await open(split.props);
  await until(() => view.chat.starting);
  typeIn("first", cx);
  pressEnter(cx);
  await settle();
  typeIn("second", cx);
  pressEnter(cx);
  await settle();
  release();
  await until(() => view.chat.failure);
  await settle();
  assert.equal(globalThis.box.text, "first\n\nsecond");
  assert.ok(view.compose.note);
  assert.deepEqual(inboxOf(id), []);
  typeIn("third", cx);
  pressEnter(cx);
  await settle();
  assert.match(globalThis.box.text, /third/, "a chat whose start failed holds nothing more");
});

async function heldInstall(name) {
  const calls = chatMachine();
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    await gate;
    throw new Error("node: command not found");
  };
  const { view, cx } = await open(split.props, await copyOf(name));
  await until(() => view.chat.install?.state === "checking");
  return { calls, id: split.props.session, view, cx, fail: () => release() };
}

test("messages held while the install check runs go back in the box, in order, when the install fails, and a later send is not held", async () => {
  const { calls, id, view, cx, fail } = await heldInstall("held-install");
  typeIn("first", cx);
  pressEnter(cx);
  await settle();
  typeIn("second", cx);
  pressEnter(cx);
  await settle();
  assert.equal(globalThis.box.text, "");
  fail();
  await until(() => view.chat.install?.state === "failed");
  await settle();
  assert.equal(globalThis.box.text, "first\n\nsecond");
  assert.deepEqual(inboxOf(id), []);
  assert.deepEqual(hcRuns(calls), []);
  typeIn("third", cx);
  pressEnter(cx);
  await settle();
  assert.match(globalThis.box.text, /third/, "a chat whose install failed holds nothing more");
  assert.deepEqual(inboxOf(id), []);
});

test("files held with messages go back in the box once each, beside a file still attached there, when the chat does not reach its host", async () => {
  const { view, cx, fail } = await heldInstall("held-files");
  view.setFiles(["/work/a.md", "/work/b.md"]);
  typeIn("first", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(view.files, []);
  view.setFiles(["/work/b.md", "/work/c.md"]);
  typeIn("second", cx);
  pressEnter(cx);
  await settle();
  view.setFiles(["/work/a.md"]);
  fail();
  await until(() => view.chat.install?.state === "failed");
  await settle();
  assert.deepEqual(view.files, ["/work/a.md", "/work/b.md", "/work/c.md"]);
  assert.equal(globalThis.box.text, "first\n\nsecond");
});

test("a held message whose inbox write fails once the chat attaches is refused with write-failed, and the next held message is still written once", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "run" ? gate.then(() => hc(args)) : hc(args));
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  const { view, cx } = await open(split.props);
  await until(() => view.chat.starting);
  typeIn("first", cx);
  pressEnter(cx);
  await settle();
  typeIn("second", cx);
  pressEnter(cx);
  await settle();
  const write = globalThis.host.writeTextFile;
  let writes = 0;
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(join(hostDir(id), "in")) && writes++ === 0 ? Promise.reject(new Error("disk full")) : write(...a));
  try {
    release();
    await until(() => view.chat.attached && inboxOf(id).length === 1 && pendingRows(view)[0]?.[1] === "refused");
    await settle();
  } finally {
    globalThis.host.writeTextFile = write;
  }
  const written = inboxOf(id).map((name) => JSON.parse(readFileSync(join(hostDir(id), "in", name), "utf8")));
  assert.deepEqual(written.map((command) => [command.cmd, command.text]), [["user", "second"]]);
  assert.equal(writes, 2);
  assert.deepEqual(pendingRows(view).map(([text]) => text), ["first", "second"]);
  assert.deepEqual(pendingWhy(view)[0], ["refused", "write-failed"]);
  assert.notEqual(pendingRows(view)[1][1], "refused");
});

test("a session pane keeps its draft and attached files under the session id", async () => {
  const { cx } = await sessionPane();
  typeIn("Half a thought", cx);
  handler("on_drop", "agent-chat")({ paths: ["/work/a.md"] }, cx);
  assert.equal(globalThis.localStorage.getItem(`agent-chat.draft.${SESSION_ID}`), "Half a thought");
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(`agent-chat.files.${SESSION_ID}`)), ["/work/a.md"]);
  assert.equal(globalThis.localStorage.getItem("agent-chat.draft.t1"), null);
});

test("a command file the pane cannot write marks its row refused with write-failed", async () => {
  const { view, cx } = await sessionPane();
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(join(hostDir(), "in")) ? Promise.reject(new Error("disk full")) : write(...a));
  try {
    typeIn("Run the tests.", cx);
    pressEnter(cx);
    await until(() => pendingRows(view)[0]?.[1] === "refused");
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.deepEqual(pendingRows(view), [["Run the tests.", "refused"]]);
  assert.deepEqual(pendingWhy(view), [["refused", "write-failed"]]);
  assert.deepEqual(inboxOf(), []);
});

test("when the host ends, a row still sending is marked refused with ended, and Enter then keeps the text and writes nothing", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Run the tests.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.deepEqual(pendingRows(view), [["Run the tests.", "sending"]]);
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, reason: "stopped", unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "ended");
  assert.deepEqual(pendingWhy(view), [["refused", "ended"]]);
  assert.equal(view.compose.note, null);
  typeIn("After the end.", cx);
  pressEnter(cx);
  await settle();
  assert.equal(globalThis.box.text, "After the end.");
  assert.ok(view.compose.note);
  assert.equal(inboxOf().length, 1);
  assert.deepEqual(pendingWhy(view), [["refused", "ended"]]);
});

const SLASH_WIRE = readFileSync(new URL("./fixtures/stream/slash.wire.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const INIT_REPLY = SLASH_WIRE.find(({ msg }) => Array.isArray(msg?.response?.response?.commands)).msg.response.response;
const COMMANDS_CHANGED = JSON.parse(readFileSync(new URL("./fixtures/stream/commands-changed.json", import.meta.url), "utf8"));
const listNames = (view) => (listText(view) ?? "").split("\n").filter((line) => line.startsWith("/"));

async function hostInit(view, init = INIT_REPLY) {
  writeFileSync(join(hostDir(), "init.json"), JSON.stringify(init));
  hostAppend(SESSION_ID, [{ kind: "initialize", claude_code_version: init.claude_code_version }]);
  await view.source.tick();
}

test("in a session pane, Up and Down move through the command list and fill the box with the command, as in a terminal pane", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  typeIn("/", cx);
  await settle();
  typeIn("/mo", cx);
  draw(view);
  assert.equal(keyPress("down", cx), "list");
  const first = globalThis.box.text;
  assert.match(first, /^\/\S+$/);
  draw(view);
  assert.equal(keyPress("up", cx), "list");
  assert.notEqual(globalThis.box.text, first);
  assert.match(globalThis.box.text, /^\/\S+$/);
});

test("before the session's init arrives, a local session pane offers the disk list marked provisional, refuses a terminal-only built-in, sends a chat built-in as typed, and drops the disk list once init arrives", async (t) => {
  t.after(() => rmSync(join(chatHome, ".claude", "skills", "disk-only"), { recursive: true, force: true }));
  mkdirSync(join(chatHome, ".claude", "skills", "disk-only"), { recursive: true });
  writeFileSync(join(chatHome, ".claude", "skills", "disk-only", "SKILL.md"), "---\ndescription: Only on disk.\n---\n");
  const { view, cx } = await sessionPane();
  typeIn("/", cx);
  await settle();
  typeIn("/disk", cx);
  assert.deepEqual(listNames(view), ["/disk-only"]);
  assert.ok(globalThis.tree.some(([, kid]) => kid === "chat-command-provisional-0"));
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-commands-loading"));
  typeIn("/plug", cx);
  const names = listNames(view);
  assert.ok(globalThis.tree.some(([, kid]) => kid === `chat-command-terminal-${names.indexOf("/plugin")}`));
  typeIn("/plugin", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.equal(globalThis.box.text, "/plugin");
  assert.ok(view.compose.note);
  typeIn("/compact", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "/compact");
  await hostInit(view);
  typeIn("/", cx);
  await settle();
  typeIn("/disk", cx);
  assert.deepEqual(listNames(view), []);
  typeIn("/mo", cx);
  assert.ok(listNames(view).includes("/model"));
  assert.ok(!globalThis.tree.some(([, kid]) => String(kid).startsWith("chat-command-provisional-")));
});

test("a disk list read that ends after the session's init arrived does not replace the session's list", async () => {
  const { view, cx } = await sessionPane();
  const read = globalThis.host.readTextFile;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let asked = false;
  globalThis.host.readTextFile = async (path) => (String(path).includes("/.claude/") ? ((asked = true), await held, read(path)) : read(path));
  try {
    typeIn("/", cx);
    await settle();
    assert.ok(asked, "the disk read is held while init arrives");
    typeIn("/mo", cx);
    draw(view);
    assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-commands-loading"), "a local pane shows no loading row");
    await hostInit(view);
    release();
    await settle();
  } finally {
    globalThis.host.readTextFile = read;
  }
  typeIn("/deep-res", cx);
  assert.deepEqual(listNames(view), ["/deep-research"]);
  assert.ok(!view.commands.some((entry) => entry.provisional));
});

test("a session pane shows that Claude Code is starting until initialize, with the SessionStart hooks that have started and answered", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, []);
  const { view } = await open({ session: SESSION_ID, machine: null });
  await until(() => view.chat.attached);
  assert.deepEqual(view.starting.state(), { hooks: [] });
  assert.ok(draw(view).includes(startingText({ hooks: [] })));
  const hooks = [
    { kind: "sdk", msg: { type: "system", subtype: "hook_started", hook_id: "h1", hook_name: "SessionStart:startup", hook_event: "SessionStart" } },
    { kind: "sdk", msg: { type: "system", subtype: "hook_started", hook_id: "h2", hook_name: "SessionStart:startup", hook_event: "SessionStart" } },
    { kind: "sdk", msg: { type: "system", subtype: "hook_response", hook_id: "h1", hook_name: "SessionStart:startup", hook_event: "SessionStart", exit_code: 0, outcome: "success" } },
  ];
  hostAppend(SESSION_ID, hooks);
  await view.source.tick();
  const state = view.starting.state();
  assert.deepEqual(state, { hooks: [{ name: "SessionStart:startup", done: true }, { name: "SessionStart:startup", done: false }] });
  assert.ok(draw(view).includes(startingText(state)));
  await hostInit(view);
  assert.equal(view.starting.state(), null);
  assert.ok(!draw(view).includes(startingText({ hooks: [] }).split(".")[0]));
});

test("a session pane lists the commands of its init.json, and a commands_changed message replaces them", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  typeIn("/", cx);
  await settle();
  typeIn("/deep-res", cx);
  assert.deepEqual(listNames(view), ["/deep-research"]);
  assert.ok(draw(view).includes(INIT_REPLY.commands.find((entry) => entry.name === "deep-research").description));
  typeIn("/orchestr", cx);
  assert.deepEqual(listNames(view), []);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: COMMANDS_CHANGED }]);
  await view.source.tick();
  typeIn("/orchestr", cx);
  assert.deepEqual(listNames(view), ["/orchestrator"]);
});

test("a pane that attaches after commands_changed keeps that list over the older init.json", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  writeFileSync(join(hostDir(), "init.json"), JSON.stringify(INIT_REPLY));
  hostAppend(SESSION_ID, [{ kind: "initialize", claude_code_version: INIT_REPLY.claude_code_version }, { kind: "sdk", msg: COMMANDS_CHANGED }]);
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(view).includes("Host reply 1"));
  typeIn("/", cx);
  await settle();
  typeIn("/orchestr", cx);
  assert.deepEqual(listNames(view), ["/orchestrator"]);
});

test("sending a command the session does not list, by name or alias, shows a notice and writes nothing, while its own commands and other slash text go out", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  for (const typed of ["/plugin", "/plugins install x", "/permissions"]) {
    typeIn(typed, cx);
    pressEnter(cx);
    await settle();
    assert.deepEqual(inboxOf(), [], typed);
    assert.equal(globalThis.box.text, typed);
    assert.ok(view.compose.note, typed);
    assert.deepEqual(pendingRows(view), []);
  }
  typeIn("/compact", cx);
  assert.equal(view.compose.note, null);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "/compact");
  typeIn("/tmp is full", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 2);
  assert.equal(inboxCommand(inboxOf()[1]).text, "/tmp is full");
});

test("the list marks a built-in the session does not run as terminal only, and picking it fills the box and shows a notice", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  typeIn("/", cx);
  await settle();
  typeIn("/plug", cx);
  const names = listNames(view);
  assert.ok(names.includes("/plugin"));
  const at = names.indexOf("/plugin");
  assert.ok(globalThis.tree.some(([, kid]) => kid === `chat-command-terminal-${at}`));
  assert.ok(!globalThis.tree.some(([, kid]) => kid === `chat-command-terminal-${names.indexOf("/reload-plugins")}`));
  for (let n = 0; n < at; n += 1) keyPress("down", cx);
  draw(view);
  assert.equal(keyPress("tab", cx), "list");
  assert.equal(globalThis.box.text, "/plugin ");
  assert.ok(view.compose.note);
  assert.deepEqual(inboxOf(), []);
});

const hasId = (id) => globalThis.tree.some(([, kid]) => kid === id);
const hasIdFrom = (prefix) => globalThis.tree.some(([, kid]) => String(kid).startsWith(prefix));

function hostNewRun(messages) {
  hostWrites(SESSION_ID, messages);
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), run: 2 }));
  rmSync(join(hostDir(), "init.json"), { force: true });
}

function diskOnly(t, name = "disk-only") {
  t.after(() => rmSync(join(chatHome, ".claude", "skills", name), { recursive: true, force: true }));
  mkdirSync(join(chatHome, ".claude", "skills", name), { recursive: true });
  writeFileSync(join(chatHome, ".claude", "skills", name, "SKILL.md"), "---\ndescription: Only on disk.\n---\n");
}

test("a session pane with rows shows a starting status line until initialize, and again after a new run", async () => {
  const { view } = await sessionPane();
  draw(view);
  assert.ok(hasId("chat-starting"));
  assert.ok(!hasId("chat-empty"));
  await hostInit(view);
  draw(view);
  assert.ok(!hasId("chat-starting"));
  hostNewRun([sdkReply(2)]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 2"));
  assert.notEqual(view.starting.state(), null);
  draw(view);
  assert.ok(hasId("chat-starting"));
});

test("a message sent before initialize shows as waiting for Claude Code to start, then as sending until the host acks it", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Run the tests.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  draw(view);
  assert.ok(hasIdFrom("pending-start-"));
  assert.ok(!hasIdFrom("pending-line-"));
  assert.deepEqual(pendingRows(view), [["Run the tests.", "sending"]]);
  await hostInit(view);
  draw(view);
  assert.ok(!hasIdFrom("pending-start-"));
  assert.ok(hasIdFrom("pending-line-"));
  const id = inboxCommand(inboxOf()[0]).id;
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "user", from: view.from, ok: true, result: { state: "queued" } }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Run the tests.", "queued"]]);
});

test("before init, a disk entry named like a terminal-only built-in says the session runs it, so it goes out as typed", async (t) => {
  diskOnly(t, "plugin");
  const { view, cx } = await sessionPane();
  typeIn("/", cx);
  await settle();
  typeIn("/plugin", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "/plugin");
  assert.equal(view.compose.note, null);
});

test("a local session pane reads its disk list when it attaches, and a send before that read ends waits for it, so a disk skill named plugin lets /plugin through", async (t) => {
  diskOnly(t, "plugin");
  const read = globalThis.host.readTextFile;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let asked = false;
  globalThis.host.readTextFile = async (path) => (String(path).includes("/.claude/") ? ((asked = true), await held, read(path)) : read(path));
  let view, cx;
  try {
    ({ view, cx } = await sessionPane());
    assert.ok(asked, "the disk read starts at attach, with no menu opened");
    assert.equal(view.commands, null);
    typeIn("/plugin install x", cx);
    pressEnter(cx);
    await settle();
    assert.deepEqual(inboxOf(), []);
    assert.equal(view.compose.note, null);
    release();
    await until(() => inboxOf().length === 1);
  } finally {
    release();
    globalThis.host.readTextFile = read;
  }
  assert.equal(inboxCommand(inboxOf()[0]).text, "/plugin install x");
  assert.equal(view.compose.note, null);
});

test("a local session pane keeps its disk list through an init with no command array and through a new run, and shows no loading row", async (t) => {
  diskOnly(t);
  const { view, cx } = await sessionPane();
  typeIn("/", cx);
  await settle();
  await hostInit(view, { ...INIT_REPLY, commands: "none" });
  typeIn("/disk", cx);
  assert.deepEqual(listNames(view), ["/disk-only"]);
  assert.ok(hasId("chat-command-provisional-0"));
  assert.ok(!hasId("chat-commands-loading"));
  await hostInit(view);
  typeIn("/disk-", cx);
  assert.deepEqual(listNames(view), []);
  hostNewRun([sdkReply(2)]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 2"));
  typeIn("/disk", cx);
  assert.deepEqual(listNames(view), ["/disk-only"]);
  assert.ok(hasId("chat-command-provisional-0"));
  assert.ok(!hasId("chat-commands-loading"));
  typeIn("/plugin", cx);
  pressEnter(cx);
  await settle();
  assert.ok(view.compose.note);
  assert.equal(globalThis.box.text, "/plugin");
});

async function remotePane({ send = (args) => ({ code: 0, stdout: JSON.stringify({ ok: true, id: JSON.parse(args.slice(4).join("")).id }), stderr: "" }), wait = () => new Promise(() => {}), init = null, state = {}, lines = () => [] } = {}) {
  const calls = chatMachine();
  const id = SESSION_ID;
  const tailState = { protocol: 1, version: OWN.version, id, run: 1, pid: HOST_PID, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null, ...state };
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[1] === "send") return send(args);
    if (args.includes("--wait")) return wait();
    return { code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 1, gap: false, lines: lines(args), live: null, state: tailState, alive: true, init: args.includes("--with-init") ? init : null }), stderr: "" };
  };
  const { view, cx } = await open({ session: id, machine: "vps" });
  await until(() => view.chat.attached);
  draw(view);
  return { view, cx, calls, id };
}

test("a remote send that exits 3 or 4 marks its row refused with no-host or ended", async () => {
  for (const [code, error] of [[3, "no-host"], [4, "ended"]]) {
    const { view, cx } = await remotePane({ send: () => ({ code, stdout: JSON.stringify({ ok: false, error }), stderr: "" }) });
    typeIn("Deploy it.", cx);
    pressEnter(cx);
    await until(() => pendingWhy(view)[0]?.[0] === "refused");
    assert.deepEqual(pendingWhy(view), [["refused", error]]);
  }
});

test("when a remote host's folder is gone, a row still sending is marked refused with no-host", async () => {
  let gone;
  const { view, cx } = await remotePane({ send: () => new Promise(() => {}), wait: () => new Promise((resolve) => (gone = resolve)) });
  typeIn("Deploy it.", cx);
  pressEnter(cx);
  await until(() => gone && pendingWhy(view).length === 1);
  assert.deepEqual(pendingWhy(view), [["sending", null]]);
  gone({ code: 3, stdout: "", stderr: "" });
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "missing");
  assert.deepEqual(pendingWhy(view), [["refused", "no-host"]]);
});

test("a remote session pane lists the commands of the init.json that tail --with-init brings", async () => {
  const { view, cx, calls } = await remotePane({ init: INIT_REPLY });
  assert.ok(calls.some(([kind, , args]) => kind === "exec" && args[1] === "tail" && args.includes("--with-init")));
  typeIn("/", cx);
  await settle();
  typeIn("/deep-res", cx);
  assert.deepEqual(listNames(view), ["/deep-research"]);
});

test("a remote session pane offers no disk list before init and shows that its commands are loading", async (t) => {
  t.after(() => rmSync(join(chatHome, ".claude", "skills", "disk-only"), { recursive: true, force: true }));
  mkdirSync(join(chatHome, ".claude", "skills", "disk-only"), { recursive: true });
  writeFileSync(join(chatHome, ".claude", "skills", "disk-only", "SKILL.md"), "---\ndescription: Only on disk.\n---\n");
  const { view, cx } = await remotePane();
  typeIn("/", cx);
  await settle();
  for (const typed of ["/", "/disk", "/mo"]) {
    typeIn(typed, cx);
    assert.equal(listText(view), null, typed);
    assert.ok(globalThis.tree.some(([, kid]) => kid === "chat-commands-loading"), typed);
  }
});

test("before its list arrives, a remote session pane refuses a terminal-only built-in with the notice and sends a chat built-in as typed", async () => {
  const { view, cx, calls } = await remotePane();
  const sends = () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send");
  typeIn("/marketplace add x", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(sends(), []);
  assert.equal(globalThis.box.text, "/marketplace add x");
  assert.ok(view.compose.note);
  typeIn("/compact", cx);
  pressEnter(cx);
  await until(() => sends().length === 1);
  assert.equal(JSON.parse(sends()[0][2].slice(4).join("")).text, "/compact");
});

test("Esc closes a remote session pane's loading row, and typing more opens it again", async () => {
  const { view, cx } = await remotePane();
  typeIn("/", cx);
  await settle();
  typeIn("/mo", cx);
  draw(view);
  assert.ok(hasId("chat-commands-loading"));
  assert.equal(keyPress("escape", cx), "list");
  draw(view);
  assert.ok(!hasId("chat-commands-loading"));
  typeIn("/mod", cx);
  draw(view);
  assert.ok(hasId("chat-commands-loading"));
});

test("a remote session pane sends its command with node host.mjs send through exec on the machine", async () => {
  const { view, cx, calls, id } = await remotePane();
  typeIn("Deploy it.", cx);
  pressEnter(cx);
  await until(() => calls.some(([kind, , args]) => kind === "exec" && args[1] === "send"));
  const [, command, args, options] = calls.find(([kind, , call]) => kind === "exec" && call[1] === "send");
  const sent = JSON.parse(args.slice(4).join(""));
  assert.deepEqual([command, args.slice(0, 4), options], ["node", [`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "send", "--id", id], { on: "vps", timeout: 30000 }]);
  assert.deepEqual(sent, { protocol: 1, id: sent.id, from: view.from, at: sent.at, cmd: "user", text: "Deploy it.", paths: [], now: false });
  assert.match(sent.id, UUID);
  assert.deepEqual(pendingRows(view), [["Deploy it.", "sending"]]);
});

const controlFiles = (cmd) => inboxOf().map(inboxCommand).filter((command) => command.cmd === cmd);
const controlShown = (view) => {
  const shown = view.controlValues();
  return { model: shown.model?.value ?? null, mode: shown.mode, effort: shown.effort };
};
const optionsOf = (view) => view.controlOptions(view.picker, view.controlValues());

async function pickIn(view, cx, key, value) {
  draw(view);
  clickOn(`chat-control-${key}`, cx);
  draw(view);
  const at = optionsOf(view).findIndex((option) => option.value === value);
  assert.ok(at >= 0, `${key} offers ${value}`);
  clickOn(`chat-control-option-${at}`, cx);
  await settle();
}

test("a session pane shows the model and mode from state.json, falls back to init.json's mode, and offers the init.json models and the host's modes", async () => {
  const { view, cx } = await sessionPane();
  assert.deepEqual(controlShown(view), { model: null, mode: "default", effort: undefined });
  await hostInit(view, { ...INIT_REPLY, current_permission_mode: "plan" });
  assert.equal(controlShown(view).mode, "plan", "with no mode in state.json the pane shows init.json's");
  hostAppend(SESSION_ID, [], { model: "claude-haiku-5-5", permission_mode: "acceptEdits" });
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: "haiku", mode: "acceptEdits", effort: undefined });
  draw(view);
  clickOn("chat-control-model", cx);
  draw(view);
  assert.deepEqual(optionsOf(view).map((option) => [option.value, option.on]), [["default", false], ["opus", false], ["claude-fable-5-2[1m]", false], ["sonnet", false], ["haiku", true]]);
  clickOn("chat-control-mode", cx);
  draw(view);
  assert.deepEqual(optionsOf(view).filter((option) => option.on).map((option) => option.value), ["acceptEdits"]);
  assert.deepEqual(optionsOf(view).map((option) => option.value).sort(), ["acceptEdits", "auto", "bypassPermissions", "default", "dontAsk", "plan"]);
  assert.ok(hasId("chat-control-list"));
  clickOn("chat-control-mode", cx);
  draw(view);
  assert.ok(!hasId("chat-control-list"), "a second click closes the list");
  hostAppend(SESSION_ID, [], { model: { id: "x" }, permission_mode: 7 });
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: null, mode: "plan", effort: undefined }, "a model or mode that is not a string counts as absent");
  draw(view);
  assert.deepEqual(inboxOf(), []);
});

const controlDisabled = (key) => globalThis.styles.filter(([id, kind]) => id === `chat-control-${key}` && kind === "disabled").map(([, , value]) => value);

test("before Claude Code has started, a session pane's control row says so, disables its controls and opens no list, and after initialize it opens them", async () => {
  const { view, cx } = await sessionPane();
  assert.equal(view.chat.attached, true);
  assert.ok(view.controls, "the pane is attached to the host");
  draw(view);
  assert.ok(hasId("chat-controls-wait"));
  for (const key of ["model", "mode", "effort"]) {
    assert.deepEqual(controlDisabled(key), [true]);
    clickOn(`chat-control-${key}`, cx);
    assert.equal(view.picker, null, `${key} opens no list`);
  }
  draw(view);
  assert.ok(!hasId("chat-control-list"));
  await hostInit(view, { ...INIT_REPLY, models: [] });
  draw(view);
  assert.ok(!hasId("chat-controls-wait"));
  for (const key of ["model", "mode", "effort"]) assert.deepEqual(controlDisabled(key), [false]);
  clickOn("chat-control-model", cx);
  draw(view);
  assert.equal(view.picker, "model");
  assert.ok(hasId("chat-control-list"));
  assert.ok(hasId("chat-control-empty"), "a session with no models says so");
  hostNewRun([sdkReply(2)]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 2"));
  draw(view);
  assert.ok(hasId("chat-controls-wait"), "a new run waits for Claude Code again");
  assert.ok(!hasId("chat-control-list"));
  assert.deepEqual(controlDisabled("model"), [true]);
  view.chat.end = { kind: "ended" };
  draw(view);
  assert.ok(!hasId("chat-controls-wait"), "an ended session does not say it is starting");
  assert.deepEqual(controlDisabled("model"), [], "an ended session draws no controls");
  assert.ok(hasId("chat-ended"));
  assert.deepEqual(inboxOf(), []);
});

test("picking a model or a mode writes set_model or set_permission_mode, and the shown value moves only when state.json does", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5", permission_mode: "default" });
  await view.source.tick();
  await pickIn(view, cx, "model", "sonnet");
  await until(() => controlFiles("set_model").length === 1);
  const [model] = controlFiles("set_model");
  assert.deepEqual(model, { protocol: 1, id: model.id, from: view.from, at: model.at, cmd: "set_model", model: "sonnet" });
  assert.match(model.id, UUID);
  await pickIn(view, cx, "mode", "plan");
  await until(() => controlFiles("set_permission_mode").length === 1);
  const [mode] = controlFiles("set_permission_mode");
  assert.deepEqual(mode, { protocol: 1, id: mode.id, from: view.from, at: mode.at, cmd: "set_permission_mode", mode: "plan" });
  assert.equal(view.picker, null, "a pick closes the list");
  assert.deepEqual(controlShown(view), { model: "default", mode: "default", effort: undefined }, "a pick alone moves nothing");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: model.id, cmd: "set_model", from: view.from, ok: true, result: { model: "claude-sonnet-5-5" } }, { kind: "ack", cmd_id: mode.id, cmd: "set_permission_mode", from: view.from, ok: true, result: { mode: "plan" } }]);
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: "default", mode: "default", effort: undefined }, "an ack with no state.json change moves nothing");
  hostAppend(SESSION_ID, [], { model: "claude-sonnet-5-5", permission_mode: "plan" });
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: "sonnet", mode: "plan", effort: undefined });
  hostAppend(SESSION_ID, [], { model: "claude-haiku-5-5", permission_mode: "acceptEdits" });
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: "haiku", mode: "acceptEdits", effort: undefined }, "a change made elsewhere shows too");
});

test("a pick of the model the host already runs shows that pick once the host acks it", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5" });
  await view.source.tick();
  assert.equal(controlShown(view).model, "default");
  await pickIn(view, cx, "model", "opus");
  await until(() => controlFiles("set_model").length === 1);
  const [{ id }] = controlFiles("set_model");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "set_model", from: view.from, ok: true, result: { model: "claude-opus-5-5" } }]);
  await view.source.tick();
  assert.equal(controlShown(view).model, "opus");
});

test("a control the host refuses shows the error and Claude Code's message, and keeps the host's value", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5", permission_mode: "default" });
  await view.source.tick();
  await pickIn(view, cx, "mode", "bypassPermissions");
  draw(view);
  clickOn("chat-control-confirm-yes", cx);
  await until(() => controlFiles("set_permission_mode").length === 1);
  const [{ id }] = controlFiles("set_permission_mode");
  assert.equal(view.controls.sending("set_permission_mode"), true);
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "set_permission_mode", from: view.from, ok: false, error: "claude", message: "Cannot set permission mode to bypassPermissions" }]);
  await view.source.tick();
  assert.equal(view.controls.sending("set_permission_mode"), false);
  assert.ok(view.compose.note.includes("Cannot set permission mode to bypassPermissions"));
  assert.ok(draw(view).includes(view.compose.note));
  assert.equal(controlShown(view).mode, "default");
  await pickIn(view, cx, "model", "haiku");
  await until(() => controlFiles("set_model").length === 1);
  assert.equal(view.compose.note, null, "a new pick clears the old refusal");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: controlFiles("set_model")[0].id, cmd: "set_model", from: view.from, ok: false, error: "bad-command", message: null }]);
  await view.source.tick();
  assert.ok(view.compose.note);
  assert.equal(controlShown(view).model, "default");
});

test("a control picked after the host ended writes nothing and says why", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  view.chat.end = { kind: "ended" };
  view.picker = "mode";
  view.pickControl("mode", "plan", cx);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.ok(view.compose.note);
});

const EFFORT_MODELS = INIT_REPLY.models.map((entry) => (entry.value === "haiku" ? { ...entry, supportedEffortLevels: ["low", "high", "ultra"] } : entry.value === "sonnet" ? { ...entry, supportsEffort: false } : entry));

test("the effort control offers the default and the levels the current model lists, writes set_effort, and shows a level only once state.json carries it", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view, { ...INIT_REPLY, models: EFFORT_MODELS });
  assert.equal(controlShown(view).effort, undefined, "a host with no effort in state.json shows none");
  hostAppend(SESSION_ID, [], { model: "claude-haiku-5-5", effort: null });
  await view.source.tick();
  assert.equal(controlShown(view).effort, null);
  draw(view);
  clickOn("chat-control-effort", cx);
  draw(view);
  assert.deepEqual(optionsOf(view).map((option) => [option.value, option.on]), [[null, true], ["low", false], ["high", false]]);
  clickOn("chat-control-effort", cx);
  await pickIn(view, cx, "effort", "high");
  await until(() => controlFiles("set_effort").length === 1);
  const [high] = controlFiles("set_effort");
  assert.deepEqual(high, { protocol: 1, id: high.id, from: view.from, at: high.at, cmd: "set_effort", effort: "high" });
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: high.id, cmd: "set_effort", from: view.from, ok: true, result: { effort: "high" } }]);
  await view.source.tick();
  assert.equal(controlShown(view).effort, null, "an ack with no state.json change moves nothing");
  hostAppend(SESSION_ID, [], { effort: "high" });
  await view.source.tick();
  assert.equal(controlShown(view).effort, "high");
  await pickIn(view, cx, "effort", null);
  await until(() => controlFiles("set_effort").length === 2);
  assert.equal(controlFiles("set_effort").find((file) => file.id !== high.id).effort, null);
  hostAppend(SESSION_ID, [], { effort: "max" });
  await view.source.tick();
  assert.equal(controlShown(view).effort, "max", "a level another pane set shows too");
  hostAppend(SESSION_ID, [], { effort: "extreme" });
  await view.source.tick();
  assert.equal(controlShown(view).effort, undefined, "a level the pane does not know counts as absent");
  hostAppend(SESSION_ID, [], { model: "claude-sonnet-5-5" });
  await view.source.tick();
  draw(view);
  clickOn("chat-control-effort", cx);
  draw(view);
  assert.deepEqual(optionsOf(view), []);
  assert.ok(hasId("chat-control-empty"), "a model without effort offers no levels");
  clickOn("chat-control-effort", cx);
  hostAppend(SESSION_ID, [], { model: "claude-unlisted-1" });
  await view.source.tick();
  assert.deepEqual(view.controlOptions("effort", view.controlValues()), [], "a model missing from init.json offers no levels");
});

test("a pane that attaches to a host whose state.json already records an effort shows that effort before any pick", async () => {
  const { view } = await sessionPane({ patch: { model: "claude-opus-5-5", effort: "xhigh" } });
  assert.equal(controlShown(view).effort, "xhigh");
  await hostInit(view);
  assert.deepEqual(view.controlOptions("effort", view.controlValues()).filter((option) => option.on).map((option) => option.value), ["xhigh"]);
});

test("while the running model is unknown, the effort list offers the default and the levels every init.json model lists", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view, { ...INIT_REPLY, models: INIT_REPLY.models.map((entry) => (entry.value === "haiku" ? { ...entry, supportedEffortLevels: ["high", "low", "ultra"] } : entry)) });
  assert.equal(controlShown(view).model, null);
  draw(view);
  clickOn("chat-control-effort", cx);
  draw(view);
  assert.deepEqual(optionsOf(view).map((option) => option.value), [null, "low", "high"]);
  clickOn("chat-control-effort", cx);
  await pickIn(view, cx, "effort", "low");
  await until(() => controlFiles("set_effort").length === 1);
  assert.equal(controlFiles("set_effort")[0].effort, "low");
});

test("while the running model is unknown, one init.json model without effort leaves no level to offer, not even the default", async () => {
  const { view } = await sessionPane();
  await hostInit(view, { ...INIT_REPLY, models: EFFORT_MODELS });
  assert.equal(controlShown(view).model, null);
  assert.deepEqual(view.controlOptions("effort", view.controlValues()), []);
});

const endedThrough = {
  ended: async () => {
    const { view, cx } = await sessionPane();
    await hostInit(view);
    await pickIn(view, cx, "mode", "bypassPermissions");
    draw(view);
    assert.ok(hasId("chat-control-confirm"));
    return { view, cx, sent: () => controlFiles("set_permission_mode"), end: () => hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } }) };
  },
  missing: async () => {
    let gone;
    const { view, cx, calls } = await remotePane({ init: INIT_REPLY, wait: () => new Promise((resolve) => (gone = resolve)) });
    await until(() => gone);
    view.pickControl("mode", "bypassPermissions", cx);
    return { view, cx, end: () => gone({ code: 3, stdout: "", stderr: "" }), sent: () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send") };
  },
};

for (const [kind, open] of Object.entries(endedThrough)) {
  test(`a host end through ${kind} drops an open mode confirmation, and a later confirm writes nothing`, async () => {
    const { view, cx, end, sent } = await open();
    assert.equal(view.confirming, "bypassPermissions");
    end();
    await view.source.tick?.();
    await until(() => view.chat.end);
    assert.equal(view.chat.end.kind, kind);
    assert.equal(view.confirming, null);
    draw(view);
    assert.ok(!hasId("chat-control-confirm"));
    view.confirmMode(true, cx);
    await settle();
    assert.deepEqual(sent(), []);
    assert.equal(view.controls.sending("set_permission_mode"), false);
  });
}

test("picking Bypass permissions or Don't ask asks first: Cancel writes nothing, and the confirm writes the mode", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [], { permission_mode: "default" });
  await view.source.tick();
  for (const mode of ["bypassPermissions", "dontAsk"]) {
    await pickIn(view, cx, "mode", mode);
    assert.equal(view.confirming, mode);
    assert.equal(view.picker, null);
    draw(view);
    assert.ok(hasId("chat-control-confirm"));
    await settle();
    assert.deepEqual(controlFiles("set_permission_mode"), [], `${mode} waits for the confirm`);
    clickOn("chat-control-confirm-no", cx);
    await settle();
    draw(view);
    assert.equal(view.confirming, null);
    assert.ok(!hasId("chat-control-confirm"));
    assert.deepEqual(controlFiles("set_permission_mode"), [], `cancel sends no ${mode}`);
  }
  await pickIn(view, cx, "mode", "dontAsk");
  draw(view);
  clickOn("chat-control-mode", cx);
  assert.equal(view.confirming, null, "opening a list drops the confirm");
  clickOn("chat-control-mode", cx);
  const sent = [];
  for (const mode of ["dontAsk", "bypassPermissions"]) {
    await pickIn(view, cx, "mode", mode);
    draw(view);
    clickOn("chat-control-confirm-yes", cx);
    await until(() => controlFiles("set_permission_mode").length === sent.length + 1);
    const command = controlFiles("set_permission_mode").find((file) => !sent.includes(file.id));
    assert.deepEqual(command, { protocol: 1, id: command.id, from: view.from, at: command.at, cmd: "set_permission_mode", mode });
    assert.equal(view.confirming, null);
    hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: command.id, cmd: "set_permission_mode", from: view.from, ok: true, result: { mode } }]);
    await view.source.tick();
    sent.push(command.id);
  }
});

test("every other mode goes out on one click, with no confirm", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  const sent = [];
  for (const mode of ["acceptEdits", "plan", "auto", "default"]) {
    await pickIn(view, cx, "mode", mode);
    assert.equal(view.confirming, null);
    await until(() => controlFiles("set_permission_mode").length === sent.length + 1);
    const command = controlFiles("set_permission_mode").find((file) => !sent.includes(file.id));
    assert.equal(command.mode, mode);
    hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: command.id, cmd: "set_permission_mode", from: view.from, ok: true, result: { mode } }]);
    await view.source.tick();
    sent.push(command.id);
  }
});

test("a second pick of a control whose first pick is not acked yet writes no second file", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  await pickIn(view, cx, "model", "sonnet");
  await until(() => controlFiles("set_model").length === 1);
  await pickIn(view, cx, "model", "haiku");
  await settle();
  assert.deepEqual(controlFiles("set_model").map((file) => file.model), ["sonnet"]);
});

test("a control whose command cannot be written ends its pick with the reason, and the next pick goes out", async () => {
  const { view, cx } = await sessionPane({ patch: { model: "claude-opus-5-5" } });
  await hostInit(view);
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (path, ...rest) => {
    if (path.startsWith(join(hostDir(), "in"))) throw new Error("disk full");
    return write(path, ...rest);
  };
  try {
    await pickIn(view, cx, "effort", "low");
    await until(() => !view.controls.sending("set_effort"));
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.deepEqual(controlFiles("set_effort"), []);
  assert.ok(view.compose.note);
  await pickIn(view, cx, "effort", "low");
  await until(() => controlFiles("set_effort").length === 1);
  assert.equal(view.compose.note, null);
});

test("when the host ends while a control is on its way, the pick and the open list end, and the late ack changes nothing", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5" });
  await view.source.tick();
  await pickIn(view, cx, "model", "opus");
  await until(() => controlFiles("set_model").length === 1);
  const [{ id }] = controlFiles("set_model");
  draw(view);
  clickOn("chat-control-mode", cx);
  assert.equal(view.picker, "mode");
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.deepEqual([view.controls.sending("set_model"), view.picker], [false, null]);
  const note = view.compose.note;
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "set_model", from: view.from, ok: true, result: { model: "claude-opus-5-5" } }]);
  await view.source.tick();
  assert.deepEqual([view.controls.picked(), view.compose.note], [null, note]);
  assert.equal(view.controls.line({ seq: 99, at: 1, kind: "ack", cmd_id: id, cmd: "set_model", from: view.from, ok: true, result: { model: "claude-opus-5-5" } }), null);
  view.controlLine(view.controls.line({ seq: 100, at: 1, kind: "ack", cmd_id: id, cmd: "set_model", from: view.from, ok: false, error: "claude", message: "late" }));
  assert.deepEqual([view.controls.picked(), view.compose.note, controlShown(view).model], [null, note, "default"]);
});

test("a new run forgets the pane's model pick, its unacked controls, its stop, its confirm, and the old run's models and mode", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  await hostInit(view, { ...INIT_REPLY, current_permission_mode: "plan" });
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5" });
  await view.source.tick();
  await pickIn(view, cx, "model", "opus");
  await until(() => controlFiles("set_model").length === 1);
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: controlFiles("set_model")[0].id, cmd: "set_model", from: view.from, ok: true, result: { model: "claude-opus-5-5" } }]);
  await view.source.tick();
  assert.deepEqual(controlShown(view), { model: "opus", mode: "plan", effort: undefined });
  await pickIn(view, cx, "effort", "low");
  await until(() => controlFiles("set_effort").length === 1);
  draw(view);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  await pickIn(view, cx, "mode", "bypassPermissions");
  assert.deepEqual([view.controls.sending("set_effort"), view.controls.sending("interrupt"), view.compose.stopping, view.confirming, view.models.length], [true, true, true, "bypassPermissions", 5]);
  hostNewRun([sdkReply(2)]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 2"));
  assert.deepEqual([view.controls.sending("set_effort"), view.controls.sending("interrupt"), view.compose.stopping, view.confirming, view.picker, view.models], [false, false, false, null, null, []]);
  assert.equal(controlShown(view).mode, "default", "the old run's init.json mode is gone");
  await hostInit(view);
  hostAppend(SESSION_ID, [], { model: "claude-opus-5-5" });
  await view.source.tick();
  assert.equal(controlShown(view).model, "default", "the old run's pick of opus is gone");
});

test("Stop in a running session pane writes the interrupt command, and x does the same, once while it is on its way", async () => {
  const { view, cx, calls } = await sessionPane({ state: "running" });
  draw(view);
  assert.deepEqual(globalThis.styles.filter(([id, k]) => id === "chat-compose-send" && k === "disabled").map(([, , on]) => on), [false]);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  const [stop] = controlFiles("interrupt");
  assert.deepEqual(stop, { protocol: 1, id: stop.id, from: view.from, at: stop.at, cmd: "interrupt" });
  assert.equal(view.compose.stopping, true);
  view.key({ key: "x", modifiers: {} }, cx);
  await settle();
  assert.equal(controlFiles("interrupt").length, 1, "no second interrupt while one is on its way");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: stop.id, cmd: "interrupt", from: view.from, ok: true, result: { still_queued: [] } }], { session_state: "idle" });
  await view.source.tick();
  assert.equal(view.compose.stopping, false);
  assert.ok(view.compose.note, "the pane says the turn stopped");
  hostAppend(SESSION_ID, [], { session_state: "running" });
  await view.source.tick();
  view.key({ key: "x", modifiers: {} }, cx);
  await until(() => controlFiles("interrupt").length === 2);
  assert.ok(!calls.some(([kind]) => kind === "hc"), "a session pane stops through the inbox, never hc");
});

test("x in a running session pane writes no interrupt while the unfocused box holds text or a file, and does once the box is empty", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  typeIn("Not yet.", cx);
  assert.equal(view.composing, false);
  view.key({ key: "x", modifiers: {} }, cx);
  await settle();
  assert.deepEqual([controlFiles("interrupt"), view.compose.stopping], [[], false]);
  typeIn("", cx);
  handler("on_drop", "agent-chat")({ paths: ["/work/a.md"] }, cx);
  view.key({ key: "x", modifiers: {} }, cx);
  await settle();
  assert.deepEqual(controlFiles("interrupt"), [], "an attached file counts as text in the box");
  view.setFiles([]);
  view.key({ key: "x", modifiers: {} }, cx);
  await until(() => controlFiles("interrupt").length === 1);
});

test("Stop and x after the host ended write nothing and say why", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.working(), true);
  view.key({ key: "x", modifiers: {} }, cx);
  await settle();
  assert.deepEqual([controlFiles("interrupt"), view.compose.stopping, view.controls.sending("interrupt")], [[], false, false]);
  assert.ok(view.compose.note);
  view.compose = { ...view.compose, note: null };
  view.stopTurn(cx);
  await settle();
  assert.deepEqual([inboxOf(), view.compose.stopping], [[], false]);
  assert.ok(view.compose.note);
});

test("an idle session pane offers no Stop, and x writes nothing", async () => {
  const { view, cx } = await sessionPane();
  draw(view);
  assert.deepEqual(globalThis.styles.filter(([id, k]) => id === "chat-compose-send" && k === "disabled").map(([, , on]) => on), [true]);
  view.key({ key: "x", modifiers: {} }, cx);
  await settle();
  assert.equal(view.compose.stopping, false);
  assert.deepEqual(inboxOf(), []);
});

test("after a stop, a sent message Claude Code keeps stays sent and is counted, and a withdrawn one goes back to the paused queue", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  for (const [n, text] of ["Keep this.", "Pull this."].entries()) {
    typeIn(text, cx);
    pressEnter(cx);
    await until(() => controlFiles("user").length === n + 1);
  }
  const [kept, pulled] = controlFiles("user");
  hostAppend(SESSION_ID, [{ kind: "sent", qids: [kept.id], uuid: "m1", now: true, context: 0 }, { kind: "sent", qids: [pulled.id], uuid: "m2", now: true, context: 0 }]);
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Keep this.", "sent"], ["Pull this.", "sent"]]);
  draw(view);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  const [stop] = controlFiles("interrupt");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: stop.id, cmd: "interrupt", from: view.from, ok: true, result: { still_queued: ["m1", "m3", "m4"] } }]);
  await view.source.tick();
  assert.match(view.compose.note, /\b3\b/, "the note counts the three messages Claude Code keeps");
  assert.doesNotMatch(view.compose.note, /\b1\b/);
  hostAppend(SESSION_ID, [{ kind: "queue", paused: true, items: [{ qid: pulled.id, text: "Pull this.", paths: [], at: 1 }] }, { kind: "withdrawn", qids: [pulled.id], uuid: "m2", requeued: true, context: 0 }], { session_state: "idle", queue: { paused: true, items: [{ qid: pulled.id, text: "Pull this.", paths: [], at: 1 }] } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Keep this.", "sent"], ["Pull this.", "queued"]]);
  assert.equal(view.feed.turns().find((turn) => turn.prompt?.detail === "Pull this.").prompt.pending.paused, true);
});

test("a stop the host refuses, or one that cannot be written, ends the stop with the reason", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  draw(view);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  const [stop] = controlFiles("interrupt");
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: stop.id, cmd: "interrupt", from: view.from, ok: false, error: "claude", message: "No active query" }]);
  await view.source.tick();
  assert.equal(view.compose.stopping, false);
  assert.ok(view.compose.note.includes("No active query"));
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (path, ...rest) => {
    if (path.startsWith(join(hostDir(), "in"))) throw new Error("disk full");
    return write(path, ...rest);
  };
  try {
    view.key({ key: "x", modifiers: {} }, cx);
    await until(() => view.compose.stopping === false);
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.equal(controlFiles("interrupt").length, 1);
  assert.equal(view.controls.sending("interrupt"), false);
  assert.ok(view.compose.note);
});

test("a stop on its way when the host ends ends with the session", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  draw(view);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.compose.stopping, false);
  assert.equal(view.controls.sending("interrupt"), false);
});

const COLOR = { question: "Which color do you prefer?", header: "Color", options: [{ label: "Red", description: "You prefer red." }, { label: "Blue", description: "You prefer blue." }], multiSelect: false };
const CHECKS = { question: "Which checks?", header: "Checks", options: [{ label: "Lint", description: "Style" }, { label: "Types", description: "Strict" }, { label: "Tests", description: "Unit" }], multiSelect: true };
const askRequest = (id, questions = [COLOR], extra = {}) => ({ request_id: id, type: "question", tool_name: "AskUserQuestion", display_name: "AskUserQuestion", input: { questions }, description: null, suggestions: null, blocked_path: null, tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null, decision_reason_type: null, ...extra });
const askCall = (id, questions = [COLOR]) => ({ kind: "sdk", msg: { type: "assistant", uuid: `ask-${id}`, parent_tool_use_id: null, message: { id: `m-ask-${id}`, role: "assistant", content: [{ type: "tool_use", id: `toolu_${id}`, name: "AskUserQuestion", input: { questions } }] } } });
const asksNow = (id, questions, extra) => ({ kind: "request", at: Date.now() + 1000, ...askRequest(id, questions, extra) });
const answerFiles = () => inboxOf().map(inboxCommand).filter((command) => command.cmd === "answer");

async function asking(id, questions = [COLOR], extra = {}) {
  const pane = await sessionPane();
  hostAppend(SESSION_ID, [askCall(id, questions), asksNow(id, questions, extra)], { session_state: "requires_action", requests: [askRequest(id, questions, extra)] });
  await pane.view.source.tick();
  draw(pane.view);
  return pane;
}

test("a question request from the host draws a question card with its header, question, options and descriptions, in place of its own row", async () => {
  const { view } = await asking("q-1");
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-1"]);
  const shown = draw(view);
  for (const text of ["Color", "Which color do you prefer?", "Red", "You prefer red.", "Blue", "You prefer blue."]) assert.ok(shown.includes(text), text);
  assert.ok(!view.list.some((row) => row.item.kind === "question"), "the open question shows once, as its card");
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "card-q-1-stop-2"), "the card offers its own text");
  assert.ok(!globalThis.handlers.some(([, , at]) => at === "card-q-1-back"), "a host question offers no Answer in terminal");
});

test("a pane that attaches while a question is open draws its card from state.json requests", async () => {
  const { view } = await sessionPane({ state: "requires_action", requests: [{ ...askRequest("q-2", [COLOR, CHECKS]), seq: 1 }] });
  await until(() => view.cards.length === 1);
  const shown = draw(view);
  assert.deepEqual(view.cards.map((card) => [card.request_id, card.questions.map((q) => q.multiSelect)]), [["q-2", [false, true]]]);
  assert.ok(shown.includes("Which color do you prefer?"));
});

test("picking options and typing an own answer on a multi-select question sends the host's answer command with the answers map through the inbox", async () => {
  const { view, cx } = await asking("q-3", [CHECKS]);
  clickOn("card-q-3-stop-0", cx);
  draw(view);
  clickOn("card-q-3-stop-2", cx);
  draw(view);
  clickOn("card-q-3-stop-3", cx);
  globalThis.input.text = "Fuzz";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  draw(view);
  clickOn("card-q-3-send", cx);
  await until(() => answerFiles().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "answer", request_id: "q-3", answers: { "Which checks?": "Lint, Tests, Fuzz" } });
  assert.equal(view.answers.get("q-3").sending, true);
});

test("picking a single option sends that label as the answer, and Cancel question sends a deny", async () => {
  const { view, cx } = await asking("q-4");
  clickOn("card-q-4-stop-1", cx);
  draw(view);
  clickOn("card-q-4-send", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles().map(({ request_id, answers, behavior }) => ({ request_id, answers, behavior })), [{ request_id: "q-4", answers: { "Which color do you prefer?": "Blue" }, behavior: undefined }]);
  rmSync(join(hostDir(), "in"), { recursive: true, force: true });
  mkdirSync(join(hostDir(), "in"));
  view.answers.set("q-4", { ...view.answers.get("q-4"), sending: false });
  draw(view);
  clickOn("card-q-4-cancel", cx);
  await until(() => answerFiles().length === 1);
  const [cancel] = answerFiles();
  assert.deepEqual(cancel, { protocol: 1, id: cancel.id, from: view.from, at: cancel.at, cmd: "answer", request_id: "q-4", behavior: "deny" });
});

test("Send with no answer picked writes nothing and keeps the card open", async () => {
  const { view, cx } = await asking("q-5");
  clickOn("card-q-5-send", cx);
  await settle();
  assert.deepEqual(answerFiles(), []);
  assert.ok(view.answers.get("q-5").note);
  assert.equal(view.answers.get("q-5").sending, false);
});

test("the host's answered line for this pane's answer closes the card with no note, and the question's row shows again", async () => {
  const { view, cx } = await asking("q-6");
  clickOn("card-q-6-stop-0", cx);
  draw(view);
  clickOn("card-q-6-send", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-6", behavior: "allow", always: false, rules: [], interrupt: false, by: id }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} }], { session_state: "running", requests: [] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards, []);
  assert.equal(view.compose.note, null);
  assert.ok(view.list.some((row) => row.item.kind === "question"));
});

test("an answer that lost the first-answer race closes the card with a note, and a later refusal of it changes nothing", async () => {
  const { view, cx } = await asking("q-7");
  clickOn("card-q-7-stop-0", cx);
  draw(view);
  clickOn("card-q-7-send", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-7", behavior: "allow", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "already-answered", message: null, paths: null }], { requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.answers.has("q-7"), false);
  assert.ok(view.compose.note);
  assert.ok(draw(view).includes(view.compose.note), "the note shows in the chat");
});

test("a question the host cancels closes its card with a note, whether Claude withdrew it or the host ended", async () => {
  for (const reason of ["withdrawn", "host-ended"]) {
    const { view } = await asking(`q-8-${reason}`);
    hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: `q-8-${reason}`, reason }], { requests: [] });
    await view.source.tick();
    assert.deepEqual(view.cards, [], reason);
    assert.ok(view.compose.note, reason);
  }
});

test("a refused answer keeps the card open with a note and lets Send try again", async () => {
  const { view, cx } = await asking("q-9");
  clickOn("card-q-9-stop-0", cx);
  draw(view);
  clickOn("card-q-9-send", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "bad-answer", message: null, paths: null }]);
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-9"]);
  assert.deepEqual([view.answers.get("q-9").sending, Boolean(view.answers.get("q-9").note)], [false, true]);
  draw(view);
  clickOn("card-q-9-send", cx);
  await until(() => answerFiles().length === 2);
});

test("an answer file the pane cannot write keeps the card open with a note", async () => {
  const { view, cx } = await asking("q-10");
  clickOn("card-q-10-stop-0", cx);
  draw(view);
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async () => { throw new Error("disk full"); };
  try {
    clickOn("card-q-10-send", cx);
    await until(() => view.answers.get("q-10").note);
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.deepEqual([view.cards.length, view.answers.get("q-10").sending], [1, false]);
});

test("while a question card is open, the main box still sends a message and a drop attaches to the main box, not the card", async () => {
  const { view, cx } = await asking("q-11");
  assert.equal(view.zone, "card");
  handler("on_drop", "agent-chat")({ paths: ["/work/a.md"] }, cx);
  assert.deepEqual(view.files, ["/work/a.md"]);
  assert.deepEqual(view.answers.get("q-11").files, [[]]);
  assert.ok(!globalThis.handlers.some(([kind, , at]) => kind === "on_drop" && String(at).startsWith("card-q-11")), "the card takes no drop");
  typeIn("Check this file too.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const sent = inboxCommand(inboxOf()[0]);
  assert.deepEqual([sent.cmd, sent.text, sent.paths], ["user", "Check this file too.", ["/work/a.md"]]);
  assert.deepEqual(view.cards.map((card) => card.id), ["q-11"], "the card stays open");
});

test("a sub-agent's question names the agent that asked", async () => {
  const pane = await sessionPane();
  const { view } = pane;
  hostAppend(SESSION_ID, [
    { kind: "sdk", at: Date.now() + 1000, msg: { type: "system", subtype: "task_started", uuid: "ts-1", task_id: "a910", tool_use_id: "toolu_agent", description: "Fix the parser", subagent_type: "workbench-dev-team:watson", task_type: "local_agent" } },
    asksNow("q-12", [COLOR], { agent_id: "a910", parent_tool_use_id: "toolu_agent" }),
  ], { requests: [askRequest("q-12", [COLOR], { agent_id: "a910", parent_tool_use_id: "toolu_agent" })] });
  await view.source.tick();
  const shown = draw(view);
  assert.deepEqual(view.cards.map((card) => card.agent_id), ["a910"]);
  assert.ok(shown.includes("watson") && shown.includes("Fix the parser"), "the card names the agent's type and task");
});

test("a stub in state.json shows the full question once its request line is read, and a question too large to show offers Cancel only", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  const stub = { request_id: "q-13", type: "question", tool_name: "AskUserQuestion", tool_use_id: "toolu_q-13", agent_id: null, seq: 3, stub: true };
  hostAppend(SESSION_ID, [askCall("q-13"), { kind: "request", ...askRequest("q-13") }], { session_state: "requires_action", requests: [stub] });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  await until(() => view.cards.length === 1 && !view.cards[0].unreadable);
  assert.deepEqual(view.answers.get("q-13").picks, [[]]);
  draw(view);
  clickOn("card-q-13-stop-0", cx);
  draw(view);
  clickOn("card-q-13-send", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles()[0].answers, { "Which color do you prefer?": "Red" });
  hostAppend(SESSION_ID, [{ kind: "request", at: Date.now() + 1000, ...askRequest("q-14"), input: undefined, dropped: true }]);
  await view.source.tick();
  draw(view);
  const offered = globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && String(at).startsWith("card-q-14-")).map(([, , at]) => at);
  assert.deepEqual(offered, ["card-q-14-cancel"]);
  clickOn("card-q-14-cancel", cx);
  await until(() => answerFiles().length === 2);
  assert.deepEqual(answerFiles().map(({ request_id, behavior }) => [request_id, behavior]).find(([id]) => id === "q-14"), ["q-14", "deny"]);
});

const sendHandler = (id) => globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && at === id).at(-1)[1];
const remoteAnswers = (calls) => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send").map(([, , args]) => JSON.parse(args.slice(4).join(""))).filter((command) => command.cmd === "answer");

test("when the host ends, an open question card closes, and its Send from before the end writes nothing", async () => {
  const { view, cx } = await asking("q-20");
  clickOn("card-q-20-stop-0", cx);
  draw(view);
  const send = sendHandler("card-q-20-send");
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, reason: "stopped", unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "ended");
  assert.deepEqual(view.cards, []);
  send({}, cx);
  await settle();
  assert.deepEqual(answerFiles(), []);
});

test("another protocol in state.json closes an open question card", async () => {
  const { view } = await asking("q-21");
  hostAppend(SESSION_ID, [], { protocol: 2 });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "mismatch");
  assert.deepEqual(view.cards, []);
});

test("a new run closes an open question card that its state.json does not list", async () => {
  const { view } = await asking("q-22");
  hostNewRun([sdkReply(2)]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 2"));
  assert.deepEqual(view.cards, []);
});

test("a remote host whose folder is gone, that refuses tail, or that answers with another protocol closes an open question card", async () => {
  for (const [reply, kind] of [[{ code: 3, stdout: "", stderr: "" }, "missing"], [{ code: 2, stdout: "", stderr: "bad --from" }, "refused"], [{ code: 0, stdout: JSON.stringify({ protocol: 1, mismatch: 2 }), stderr: "" }, "mismatch"]]) {
    let answer;
    const { view } = await remotePane({ state: { session_state: "requires_action", requests: [askRequest("q-23")] }, wait: () => new Promise((resolve) => (answer = resolve)) });
    await until(() => view.cards.length === 1 && answer);
    answer(reply);
    await until(() => view.chat.end);
    assert.equal(view.chat.end.kind, kind);
    assert.deepEqual(view.cards, [], kind);
  }
});

test("a remote answer on its way stops trying once the host answers tail with another protocol", async () => {
  let answer;
  let sends = 0;
  const { view, cx } = await remotePane({
    state: { session_state: "requires_action", requests: [askRequest("q-24")] },
    send: () => {
      sends += 1;
      return Promise.reject(new Error("unreachable"));
    },
    wait: () => new Promise((resolve) => (answer = resolve)),
  });
  await until(() => view.cards.length === 1 && answer);
  draw(view);
  clickOn("card-q-24-stop-0", cx);
  draw(view);
  clickOn("card-q-24-send", cx);
  await until(() => sends === 1);
  answer({ code: 0, stdout: JSON.stringify({ protocol: 1, mismatch: 2 }), stderr: "" });
  await until(() => view.chat.end);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(sends, 1);
});

test("a reread of the same run while an answer is on its way shows the card as still sending, and the host's answered line closes it as this pane's own", async () => {
  const { view, cx } = await asking("q-25");
  clickOn("card-q-25-stop-0", cx);
  draw(view);
  clickOn("card-q-25-send", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  assert.deepEqual(view.answers.get("q-25").picks, [[0]]);
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), first_seq: 99 }));
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-25"]);
  assert.deepEqual(view.answers.get("q-25").picks, [[]], "the reread opened the card again");
  assert.equal(view.answers.get("q-25").sending, true);
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-25", behavior: "allow", always: false, rules: [], interrupt: false, by: id }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} }], { first_seq: 1, session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.compose.note, null);
});

function stubBeforeRead(id) {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [askCall(id), { kind: "request", ...askRequest(id) }]);
  const later = `${JSON.stringify({ seq: 4, at: 1, kind: "sdk", msg: sdkReply(2) })}\n`;
  writeFileSync(join(hostDir(), "log", "000000000004.jsonl"), later);
  const path = join(hostDir(), "state.json");
  const stub = { request_id: id, type: "question", tool_name: "AskUserQuestion", tool_use_id: `toolu_${id}`, agent_id: null, seq: 3, stub: true };
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), session_state: "requires_action", segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 4, bytes: Buffer.byteLength(later) }], requests: [stub] }));
  mkdirSync(join(hostDir(), "in"), { recursive: true });
}

test("a stub whose request line lies before the attach read is read by its seq locally and becomes a full card that sends an answer", async () => {
  stubBeforeRead("q-26");
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(view).includes("Host reply 2"));
  assert.ok(!seen(view).includes("Host reply 1"), "the attach read starts after the stub's line");
  await until(() => view.cards.length === 1 && !view.cards[0].unreadable);
  draw(view);
  clickOn("card-q-26-stop-1", cx);
  draw(view);
  clickOn("card-q-26-send", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles()[0].answers, { "Which color do you prefer?": "Blue" });
});

test("a stub whose segment is gone stays a card that offers Cancel only", async () => {
  stubBeforeRead("q-27");
  rmSync(join(hostDir(), "log", "000000000001.jsonl"));
  const { view } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(view).includes("Host reply 2") && view.cards.length === 1);
  await settle();
  assert.equal(view.cards[0].unreadable, true);
  draw(view);
  assert.deepEqual(globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && String(at).startsWith("card-q-27-")).map(([, , at]) => at), ["card-q-27-cancel"]);
});

test("a remote stub whose request line lies before the attach read is fetched with a one-line tail from its seq and becomes a full card that sends an answer", async () => {
  const stub = { request_id: "q-28", type: "question", tool_name: "AskUserQuestion", tool_use_id: "toolu_q-28", agent_id: null, seq: 7, stub: true };
  const { view, cx, calls } = await remotePane({
    state: { session_state: "requires_action", segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 10 }], requests: [stub] },
    lines: (args) => (args.includes("--max-bytes") ? [{ seq: 7, at: 1, kind: "request", ...askRequest("q-28") }] : []),
  });
  await until(() => view.cards.length === 1 && !view.cards[0].unreadable);
  assert.ok(calls.some(([kind, , args]) => kind === "exec" && args.slice(1).join(" ") === `tail --id ${SESSION_ID} --from 7 --max-bytes 1`));
  draw(view);
  clickOn("card-q-28-stop-0", cx);
  draw(view);
  clickOn("card-q-28-send", cx);
  await until(() => remoteAnswers(calls).length === 1);
  assert.deepEqual(remoteAnswers(calls)[0].answers, { "Which color do you prefer?": "Red" });
});

test("a session pane asks for the end again while its layout grows, so its last row does not stay under the message box", async () => {
  const { view, cx } = await sessionPane();
  draw(view);
  at(400, 100, 900);
  const before = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, before + 1);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)]);
  at(800, 100, 900);
  const still = cx.notified;
  cx.timers[1000](cx);
  assert.equal(cx.notified, still);
});

const RULE = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "touch x.txt" }], behavior: "allow", destination: "localSettings" }, { type: "setMode", mode: "acceptEdits", destination: "session" }];
const bashRequest = (id, extra = {}) => ({ request_id: id, type: "permission", tool_name: "Bash", display_name: "Bash", input: { command: "touch x.txt", description: "Make x.txt" }, description: "Make x.txt", suggestions: RULE, blocked_path: null, tool_use_id: `toolu_${id}`, parent_tool_use_id: null, agent_id: null, decision_reason_type: null, ...extra });
const bashCall = (id) => ({ kind: "sdk", msg: { type: "assistant", uuid: `bash-${id}`, parent_tool_use_id: null, message: { id: `m-bash-${id}`, role: "assistant", content: [{ type: "tool_use", id: `toolu_${id}`, name: "Bash", input: { command: "touch x.txt", description: "Make x.txt" } }] } } });
const cardClicks = (id) => [...new Set(globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && String(at).startsWith(`card-${id}-`)).map(([, , at]) => at))];
const answerOfFile = (command) => { const { id, from, at, ...rest } = command; return rest; };

async function approving(id, extra = {}) {
  const pane = await sessionPane();
  hostAppend(SESSION_ID, [bashCall(id), { kind: "request", at: Date.now() + 1000, ...bashRequest(id, extra) }], { session_state: "requires_action", requests: [bashRequest(id, extra)] });
  await pane.view.source.tick();
  draw(pane.view);
  return pane;
}

async function approved(id, act, extra = {}) {
  const pane = await approving(id, extra);
  act(pane);
  await until(() => answerFiles().length === 1);
  const [command] = answerFiles();
  assert.equal(command.from, pane.view.from);
  assert.match(command.id, /^[0-9a-f-]{36}$/);
  return { ...pane, command };
}

test("a permission request from the host draws an approval card that names the tool, shows its command and the rule Always allow saves, and offers the four answers", async () => {
  const { view } = await approving("p-1");
  assert.deepEqual(view.cards.map((card) => [card.request_id, card.kind]), [["p-1", "permission"]]);
  const shown = draw(view);
  for (const text of ["Bash", "touch x.txt", "Make x.txt", "Bash(touch x.txt)"]) assert.ok(shown.includes(text), text);
  assert.deepEqual(cardClicks("p-1").sort(), ["card-p-1-allow", "card-p-1-always", "card-p-1-deny", "card-p-1-note-row", "card-p-1-stop"]);
  assert.equal(view.zone, "card");
});

test("a pane that attaches while a permission request is open draws its approval card from state.json requests", async () => {
  const { view } = await sessionPane({ state: "requires_action", requests: [{ ...bashRequest("p-2"), seq: 1 }] });
  await until(() => view.cards.length === 1);
  assert.ok(draw(view).includes("touch x.txt"));
  assert.ok(cardClicks("p-2").includes("card-p-2-allow"));
});

test("Allow once sends the host's allow, by click and by Enter", async () => {
  const { command } = await approved("p-3", ({ cx }) => clickOn("card-p-3-allow", cx));
  assert.deepEqual(answerOfFile(command), { protocol: 1, cmd: "answer", request_id: "p-3", behavior: "allow" });
  rmSync(join(hostDir(), "in"), { recursive: true, force: true });
  mkdirSync(join(hostDir(), "in"));
  const keyed = await approved("p-4", ({ view, cx }) => press(view, cx, "enter"));
  assert.deepEqual(answerOfFile(keyed.command), { protocol: 1, cmd: "answer", request_id: "p-4", behavior: "allow" });
});

test("Always allow sends an allow with always, so the host saves the request's suggested rule to local settings", async () => {
  const { command, view } = await approved("p-5", ({ cx }) => clickOn("card-p-5-always", cx));
  assert.deepEqual(answerOfFile(command), { protocol: 1, cmd: "answer", request_id: "p-5", behavior: "allow", always: true });
  assert.equal(view.answers.get("p-5").sending, true);
});

test("a permission request with no rule to save offers no Always allow", async () => {
  const { view } = await approving("p-6", { suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] });
  assert.equal(view.cards[0].always, false);
  assert.ok(!cardClicks("p-6").includes("card-p-6-always"));
  assert.ok(!draw(view).includes("Bash(touch x.txt)"));
});

test("Deny sends a deny with the note typed on the card, and Deny and stop adds interrupt", async () => {
  const { command } = await approved("p-7", ({ view, cx }) => {
    clickOn("card-p-7-note-row", cx);
    globalThis.input.text = "Write it under tmp/ instead.";
    globalThis.input.handlers.change({}, cx);
    globalThis.input.handlers.submit({}, cx);
    draw(view);
    clickOn("card-p-7-deny", cx);
  });
  assert.deepEqual(answerOfFile(command), { protocol: 1, cmd: "answer", request_id: "p-7", behavior: "deny", message: "Write it under tmp/ instead." });
  rmSync(join(hostDir(), "in"), { recursive: true, force: true });
  mkdirSync(join(hostDir(), "in"));
  const stopped = await approved("p-8", ({ cx }) => clickOn("card-p-8-stop", cx));
  assert.deepEqual(answerOfFile(stopped.command), { protocol: 1, cmd: "answer", request_id: "p-8", behavior: "deny", interrupt: true });
});

test("the host's answered line for this pane's answer closes the approval card with no note", async () => {
  const { view, command } = await approved("p-9", ({ cx }) => clickOn("card-p-9-always", cx));
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "p-9", behavior: "allow", always: true, rules: ["Bash(touch x.txt)"], interrupt: false, by: command.id }, { kind: "ack", cmd_id: command.id, cmd: "answer", from: view.from, ok: true, result: {} }], { session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.compose.note, null);
});

test("an approval card closes with a note when another pane answered first, when it lost the race, and when the host cancels it", async () => {
  const other = await approving("p-10");
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "p-10", behavior: "deny", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }], { requests: [] });
  await other.view.source.tick();
  assert.deepEqual([other.view.cards.length, Boolean(other.view.compose.note)], [0, true]);
  const lost = await approved("p-11", ({ cx }) => clickOn("card-p-11-allow", cx));
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: lost.command.id, cmd: "answer", from: lost.view.from, ok: false, error: "already-answered", message: null, paths: null }]);
  await lost.view.source.tick();
  assert.deepEqual([lost.view.cards.length, lost.view.answers.has("p-11"), Boolean(lost.view.compose.note)], [0, false, true]);
  for (const reason of ["withdrawn", "host-ended"]) {
    const { view } = await approving(`p-12-${reason}`);
    hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: `p-12-${reason}`, reason }], { requests: [] });
    await view.source.tick();
    assert.deepEqual([view.cards.length, Boolean(view.compose.note)], [0, true], reason);
  }
});

test("a refused approval, such as no-rule, keeps the card open with a note and lets it answer again", async () => {
  const { view, cx, command } = await approved("p-13", ({ cx }) => clickOn("card-p-13-always", cx));
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: command.id, cmd: "answer", from: view.from, ok: false, error: "no-rule", message: null, paths: null }]);
  await view.source.tick();
  assert.deepEqual([view.cards.length, view.answers.get("p-13").sending, Boolean(view.answers.get("p-13").note)], [1, false, true]);
  draw(view);
  clickOn("card-p-13-allow", cx);
  await until(() => answerFiles().length === 2);
});

test("when the host ends or its protocol changes, an open approval card closes, and its Allow from before the end writes nothing", async () => {
  const { view, cx } = await approving("p-14");
  const allow = sendHandler("card-p-14-allow");
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, reason: "stopped", unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.deepEqual(view.cards, []);
  allow({}, cx);
  await settle();
  assert.deepEqual(answerFiles(), []);
  const mismatch = await approving("p-15");
  hostAppend(SESSION_ID, [], { protocol: 2 });
  await mismatch.view.source.tick();
  await until(() => mismatch.view.chat.end);
  assert.deepEqual(mismatch.view.cards, []);
});

test("while an approval card is open, the main box still sends a message and a drop attaches to the main box", async () => {
  const { view, cx } = await approving("p-16");
  handler("on_drop", "agent-chat")({ paths: ["/work/a.md"] }, cx);
  assert.deepEqual(view.files, ["/work/a.md"]);
  assert.ok(!globalThis.handlers.some(([kind, , at]) => kind === "on_drop" && String(at).startsWith("card-p-16")), "the card takes no drop");
  typeIn("Use tmp/ for scratch files.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const sent = inboxCommand(inboxOf()[0]);
  assert.deepEqual([sent.cmd, sent.text, sent.paths], ["user", "Use tmp/ for scratch files.", ["/work/a.md"]]);
  assert.deepEqual(view.cards.map((card) => card.id), ["p-16"]);
});

test("a sub-agent's permission request names on its card only the agent that asked", async () => {
  const { view } = await sessionPane();
  const extra = { agent_id: "a910", parent_tool_use_id: "toolu_agent" };
  hostAppend(SESSION_ID, [
    { kind: "sdk", at: Date.now() + 1000, msg: { type: "system", subtype: "task_started", uuid: "ts-2", task_id: "a910", tool_use_id: "toolu_agent", description: "Fix the parser", subagent_type: "workbench-dev-team:watson", task_type: "local_agent" } },
    { kind: "sdk", at: Date.now() + 1000, msg: { type: "system", subtype: "task_started", uuid: "ts-3", task_id: "a920", tool_use_id: "toolu_other", description: "Review the diff", subagent_type: "workbench-dev-team:holmes", task_type: "local_agent" } },
    { kind: "request", at: Date.now() + 1000, ...bashRequest("p-17", extra) },
  ], { requests: [bashRequest("p-17", extra)] });
  await view.source.tick();
  const lines = draw(view).split("\n");
  assert.ok(lines.includes("Review the diff"), "the crew strip lists the other sub-agent too");
  const asker = lines.filter((line) => line.includes("Bash") && line.includes("Fix the parser"));
  assert.equal(asker.length, 1, "one card line names the tool and the asking agent's task");
  assert.ok(asker[0].includes("watson"));
  assert.ok(!lines.some((line) => line.includes("Bash") && (line.includes("holmes") || line.includes("Review the diff"))), "no card line names the other sub-agent");
});

test("an approval card shows every key of a Bash input, so a sandbox bypass is in sight before Allow", async () => {
  const { view } = await approving("p-21", { input: { command: "ls", dangerouslyDisableSandbox: true, timeout: 5000 } });
  const lines = draw(view).split("\n");
  for (const line of ["ls", "dangerouslyDisableSandbox: true", "timeout: 5000"]) assert.ok(lines.includes(line), line);
});

test("an approval card names at most a bounded list of rules, with a count of the rest", async () => {
  const rules = Array.from({ length: SHOWN_RULES + 2 }, (_v, n) => ({ toolName: `Tool${n}` }));
  const { view } = await approving("p-22", { suggestions: [{ type: "addRules", rules, behavior: "allow", destination: "localSettings" }] });
  assert.deepEqual([view.cards[0].rules.length, view.cards[0].more], [SHOWN_RULES, 2]);
  const shown = draw(view);
  assert.ok(shown.includes(`Tool${SHOWN_RULES - 1}`) && !shown.includes(`Tool${SHOWN_RULES}`));
});

test("shortening an over-limit deny note clears the card's limit note", async () => {
  const { view, cx } = await approving("p-23");
  const type = (text) => {
    clickOn("card-p-23-note-row", cx);
    globalThis.input.text = text;
    globalThis.input.handlers.change({}, cx);
    globalThis.input.handlers.submit({}, cx);
    draw(view);
  };
  const noted = () => globalThis.tree.some(([, kid]) => kid === "card-p-23-note");
  type("a".repeat(9 * 1024));
  clickOn("card-p-23-deny", cx);
  draw(view);
  assert.deepEqual([Boolean(view.answers.get("p-23").note), noted(), answerFiles().length], [true, true, 0]);
  type("Use tmp/ instead.");
  assert.deepEqual([view.answers.get("p-23").note, noted()], [null, false]);
  clickOn("card-p-23-deny", cx);
  await until(() => answerFiles().length === 1);
  assert.equal(answerFiles()[0].message, "Use tmp/ instead.");
});

test("a permission stub whose request line lies before the attach read is read by its seq locally and becomes a full card with Always allow", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [bashCall("p-18"), { kind: "request", ...bashRequest("p-18") }]);
  const later = `${JSON.stringify({ seq: 4, at: 1, kind: "sdk", msg: sdkReply(2) })}\n`;
  writeFileSync(join(hostDir(), "log", "000000000004.jsonl"), later);
  const path = join(hostDir(), "state.json");
  const stub = { request_id: "p-18", type: "permission", tool_name: "Bash", tool_use_id: "toolu_p-18", agent_id: null, seq: 3, stub: true };
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), session_state: "requires_action", segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 4, bytes: Buffer.byteLength(later) }], requests: [stub] }));
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  await until(() => view.cards.length === 1 && !view.cards[0].unreadable);
  assert.ok(draw(view).includes("touch x.txt"));
  clickOn("card-p-18-always", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerOfFile(answerFiles()[0]), { protocol: 1, cmd: "answer", request_id: "p-18", behavior: "allow", always: true });
});

test("a remote permission stub is fetched with a one-line tail from its seq and becomes a full card", async () => {
  const stub = { request_id: "p-19", type: "permission", tool_name: "Bash", tool_use_id: "toolu_p-19", agent_id: null, seq: 7, stub: true };
  const { view, calls } = await remotePane({
    state: { session_state: "requires_action", segments: [{ first: 1, bytes: ATTACH_BYTES }, { first: 40, bytes: 10 }], requests: [stub] },
    lines: (args) => (args.includes("--max-bytes") ? [{ seq: 7, at: 1, kind: "request", ...bashRequest("p-19") }] : []),
  });
  await until(() => view.cards.length === 1 && !view.cards[0].unreadable);
  assert.ok(calls.some(([kind, , args]) => kind === "exec" && args.slice(1).join(" ") === `tail --id ${SESSION_ID} --from 7 --max-bytes 1`));
  assert.ok(draw(view).includes("touch x.txt"));
});

test("a permission request too large to show still offers Allow once and the two denies, and no Always allow", async () => {
  const { view, cx } = await approving("p-20", { input: undefined, suggestions: undefined, dropped: true });
  assert.equal(view.cards[0].unreadable, true);
  assert.deepEqual(cardClicks("p-20").sort(), ["card-p-20-allow", "card-p-20-deny", "card-p-20-note-row", "card-p-20-stop"]);
  clickOn("card-p-20-deny", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerOfFile(answerFiles()[0]), { protocol: 1, cmd: "answer", request_id: "p-20", behavior: "deny" });
});

const taskLine = (msg, at = Date.now() + 1000) => ({ kind: "sdk", at, msg: { type: "system", ...msg } });
const listedTask = (id, extra = {}) => ({ task_id: id, tool_use_id: `toolu_${id}`, description: `Task ${id}`, subagent_type: "workbench-dev-team:watson", task_type: "local_agent", started_at: Date.now() - 5000, last_tool_name: null, usage: { total_tokens: 4200 }, ...extra });
const crewIds = (view) => view.crew().map((agent) => agent.agentId);
const crewOf = (view, id) => view.crew().find((agent) => agent.agentId === id);

test("on attach a session pane draws the main agent and every task in state.tasks before it reads the log, and the log's replayed task lines change no row", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [
    taskLine({ subtype: "task_started", task_id: "old", tool_use_id: "toolu_old", description: "Ended before the restart", task_type: "local_agent" }, 1),
    taskLine({ subtype: "task_notification", task_id: "old", status: "completed" }, 1),
    taskLine({ subtype: "task_started", task_id: "a910", tool_use_id: "toolu_a910", description: "Task a910", subagent_type: "workbench-dev-team:watson", task_type: "local_agent" }, 1),
  ], { session_state: "running", tasks: [listedTask("a910"), listedTask("bh1", { subagent_type: null, task_type: "local_bash", usage: null })] });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  const read = globalThis.host.readTextFile;
  let release;
  let asked = false;
  const held = new Promise((resolve) => (release = resolve));
  globalThis.host.readTextFile = async (path) => (String(path).includes("/log/0") ? ((asked = true), await held, read(path)) : read(path));
  try {
    const { view, cx } = await open({ session: SESSION_ID, machine: null });
    await until(() => asked && view.feed?.ready);
    const before = crewIds(view);
    assert.deepEqual(before, [LEAD_ID, "a910", "bh1"]);
    assert.deepEqual([crewOf(view, LEAD_ID).status, crewOf(view, "a910").status, crewOf(view, "a910").tokens, crewOf(view, "bh1").status], ["running", "running", 4200, "running"]);
    draw(view);
    for (const id of ["chat-agents", `agent-${LEAD_ID}`, "agent-a910", "agent-bh1"]) assert.ok(hasId(id), id);
    release();
    await until(() => seen(view).includes("Host reply 1"));
    assert.deepEqual(crewIds(view), before);
    assert.equal(crewOf(view, "a910").tokens, 4200, "a replayed task_started does not restart the row");
    const ticks = cx.notified;
    cx.timers[1000](cx);
    assert.equal(cx.notified, ticks + 1, "the clock re-draws the running strip");
  } finally {
    globalThis.host.readTextFile = read;
  }
});

test("a session pane's task lines start, update and end rows, and the main agent's row follows session_state", async () => {
  const { view } = await sessionPane({ state: "running" });
  assert.deepEqual(crewIds(view), [LEAD_ID]);
  hostAppend(SESSION_ID, [
    taskLine({ subtype: "task_started", task_id: "a1", tool_use_id: "toolu_a1", description: "Fix the parser", subagent_type: "workbench-dev-team:watson", task_type: "local_agent", spawn_depth: 2 }),
    taskLine({ subtype: "task_started", task_id: "b1", tool_use_id: "toolu_b1", description: "Run the suite", task_type: "local_bash" }),
    taskLine({ subtype: "task_started", task_id: "k1", tool_use_id: "toolu_k1", description: "Watch the log", task_type: "local_bash" }),
    taskLine({ subtype: "task_progress", task_id: "a1", description: "Reading the parser", usage: { total_tokens: 900 } }),
  ]);
  await view.source.tick();
  const a1 = crewOf(view, "a1");
  assert.deepEqual([a1.status, a1.type, a1.description, a1.doing, a1.tokens, a1.depth], ["running", "workbench-dev-team:watson", "Fix the parser", "Reading the parser", 900, 2]);
  hostAppend(SESSION_ID, [
    taskLine({ subtype: "task_updated", task_id: "a1", patch: { status: "completed", end_time: Date.now() } }),
    taskLine({ subtype: "task_notification", task_id: "b1", status: "failed" }),
    taskLine({ subtype: "task_updated", task_id: "k1", patch: { status: "killed" } }),
    { kind: "sdk", at: Date.now() + 1000, msg: { type: "result", subtype: "success" } },
  ], { session_state: "idle" });
  await view.source.tick();
  assert.deepEqual(["a1", "b1", "k1", LEAD_ID].map((id) => crewOf(view, id)?.status), ["done", "error", "error", "done"]);
});

test("the strip's waiting count matches the open cards, and each card marks the row of the agent that asked", async () => {
  const { view } = await sessionPane({ state: "running" });
  const extra = { agent_id: "a910", parent_tool_use_id: "toolu_a910" };
  hostAppend(SESSION_ID, [
    taskLine({ subtype: "task_started", task_id: "a910", tool_use_id: "toolu_a910", description: "Fix the parser", subagent_type: "workbench-dev-team:watson", task_type: "local_agent" }),
    taskLine({ subtype: "task_started", task_id: "a920", tool_use_id: "toolu_a920", description: "Review the diff", subagent_type: "workbench-dev-team:holmes", task_type: "local_agent" }),
    { kind: "request", at: Date.now() + 1000, ...bashRequest("p-30") },
    { kind: "request", at: Date.now() + 1000, ...bashRequest("p-31") },
    { kind: "request", at: Date.now() + 1000, ...askRequest("q-32", [COLOR], extra) },
  ], { session_state: "requires_action", requests: [bashRequest("p-30"), bashRequest("p-31"), askRequest("q-32", [COLOR], extra)] });
  await view.source.tick();
  assert.equal(view.cards.length, 3);
  const crew = view.crew();
  assert.deepEqual(crew.filter((agent) => agent.waiting).map((agent) => agent.agentId).sort(), ["a910", LEAD_ID]);
  assert.equal(crewOf(view, "a920").waiting, undefined);
  draw(view);
  assert.ok(globalThis.drawn.includes(crewHeading(crew, 3)), "the heading counts three open cards");
  assert.ok(!globalThis.drawn.includes(crewHeading(crew)), "not the two waiting rows");
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-32", reason: "withdrawn" }], { requests: [bashRequest("p-30"), bashRequest("p-31")] });
  await view.source.tick();
  assert.deepEqual(view.crew().filter((agent) => agent.waiting).map((agent) => agent.agentId), [LEAD_ID]);
});

test("when the host ends, a session pane's running task rows go and the main agent's row is done", async () => {
  const { view } = await sessionPane({ state: "running" });
  hostAppend(SESSION_ID, [
    taskLine({ subtype: "task_started", task_id: "a1", tool_use_id: "toolu_a1", description: "Fix the parser", task_type: "local_agent" }),
    { kind: "exit", at: Date.now() + 1000, code: 0, reason: "stopped", unsent: [] },
  ], { ended: { at: Date.now(), code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(crewOf(view, "a1"), undefined);
  assert.notEqual(crewOf(view, LEAD_ID)?.status, "running");
});

const RESUME_CWD = "/work/demo";
const historyPrompt = (n) => ({ type: "user", uuid: `u-${n}`, session_id: SESSION_ID, parent_tool_use_id: null, message: { role: "user", content: `Host prompt ${n}` } });

function hostResumes(messages, run = 2) {
  const dir = hostDir();
  rmSync(join(dir, "log"), { recursive: true, force: true });
  mkdirSync(join(dir, "log"), { recursive: true });
  const lines = [{ kind: "start", run, resume: true }, ...messages.map((msg) => ({ kind: "history", msg })), { kind: "history_end", count: messages.length, skipped: 0 }];
  const log = lines.map((line, at) => `${JSON.stringify({ seq: at + 1, at: Date.now(), ...line })}\n`).join("");
  writeFileSync(join(dir, "log", "000000000001.jsonl"), log);
  const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  writeFileSync(join(dir, "state.json"), JSON.stringify({ ...state, run, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: Buffer.byteLength(log) }], requests: [], queue: { paused: false, items: [] }, ended: null }));
}

function resuming(calls, { sessions = () => ({ code: 0, stdout: JSON.stringify({ sessions: [{ session_id: SESSION_ID, host: "ended" }] }), stderr: "" }), run = (args) => {
  hostResumes([historyPrompt(1), sdkReply(1)]);
  return { code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" };
} } = {}) {
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (args[1] !== "sessions") return exec(command, args, options);
    calls.push(["exec", command, args, options]);
    return sessions(args);
  };
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "run") return hc(args);
    calls.push(["hc", args]);
    return run(args);
  };
}

async function endedPane(lines, ended, patch = {}) {
  const opened = await sessionPane({ patch: { cwd: RESUME_CWD, session_id: SESSION_ID, ...patch } });
  hostAppend(SESSION_ID, lines, { ended });
  await opened.view.source.tick();
  await until(() => opened.view.chat.end);
  draw(opened.view);
  return opened;
}

const UNSENT_ITEM = { qid: "0b9c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11", text: "Then run the tests.", paths: ["/work/a.md"] };
const exitOf = (reason, unsent = [], extra = {}) => ({ kind: "exit", code: reason === "claude-failed" ? 1 : 0, signal: null, reason, error: null, unsent, ...extra });

test("when the host ends by an exit line, the pane shows the Ended bar with the exit's reason and Resume in place of the box, and Enter sends nothing", async () => {
  const { view, cx } = await endedPane([exitOf("claude-failed", [], { error: "boom" })], { at: 1, code: 1, reason: "claude-failed", unsent: [] });
  assert.equal(view.chat.end.kind, "ended");
  assert.equal(view.chat.end.reason, "claude-failed");
  assert.equal(view.chat.end.error, "boom");
  assert.ok(hasId("chat-ended"));
  assert.ok(hasId("chat-resume"));
  assert.ok(!hasId("chat-composer"));
  assert.ok(seen(view).includes("Host reply 1"), "the rows stay");
  typeIn("After the end.", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.equal(globalThis.box.text, "After the end.");
});

test("when state.json alone shows the host ended, the pane shows the Ended bar with that reason", async () => {
  const { view } = await endedPane([], { at: 1, code: 0, reason: "claude-exited", unsent: [] });
  assert.equal(view.chat.end.reason, "claude-exited");
  assert.ok(hasId("chat-ended") && hasId("chat-resume") && !hasId("chat-composer"));
});

test("a local host whose heartbeat stays stale is ended as lost, with the Ended bar", async () => {
  const { view } = await sessionPane();
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), beat_at: Date.now() - STALE_MS - 1000 }));
  await view.source.tick();
  assert.equal(view.chat.end, null);
  const real = Date.now;
  Date.now = () => real() + RECHECK_MS;
  try {
    await view.source.tick();
  } finally {
    Date.now = real;
  }
  await until(() => view.chat.end);
  assert.equal(view.chat.end.reason, "lost");
  draw(view);
  assert.ok(hasId("chat-ended") && hasId("chat-resume") && !hasId("chat-composer"));
});

test("a remote host that tail reports not alive is ended as lost, with the Ended bar", async () => {
  let answer;
  const { view } = await remotePane({ wait: () => new Promise((resolve) => (answer = resolve)) });
  await until(() => answer);
  const state = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, beat_at: 1, session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null };
  answer({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 1, gap: false, lines: [], live: null, state, alive: false, init: null }), stderr: "" });
  await until(() => view.chat.end);
  assert.equal(view.chat.end.reason, "lost");
  draw(view);
  assert.ok(hasId("chat-ended") && hasId("chat-resume") && !hasId("chat-composer"));
});

test("Resume checks the install, runs hc run with --resume in state.json's folder, and attaches again: history shows once, and the unsent messages go back in the box once", async () => {
  const { view, cx, calls } = await sessionPane({ patch: { cwd: RESUME_CWD, session_id: SESSION_ID } });
  typeIn("Also lint.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  hostAppend(SESSION_ID, [exitOf("stopped", [UNSENT_ITEM])], { ended: { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.deepEqual(pendingWhy(view), [["refused", "ended"]]);
  typeIn("My draft.", cx);
  resuming(calls);
  const versions = versionCalls(calls).length;
  draw(view);
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end && seen(view).includes("Host reply 1"));
  const run = calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "run");
  assert.ok(versionCalls(calls.slice(0, run)).length > versions, "the install is checked before hc run");
  const sessions = calls.find(([kind, , args]) => kind === "exec" && args[1] === "sessions");
  assert.deepEqual(sessions[2], [chatHostPath, "sessions", "--cwd", RESUME_CWD]);
  assert.deepEqual(calls[run][1], [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${SESSION_ID.slice(0, 29)}`, "--cwd", RESUME_CWD,
    "--label", `agent-chat.session=${SESSION_ID}`,
    "--", "node", chatHostPath, "run", "--id", SESSION_ID, "--resume",
  ]);
  assert.equal(shownCount(view, "Host reply 1"), 1);
  assert.ok(seen(view).includes("Host prompt 1"));
  assert.deepEqual(pendingRows(view), []);
  assert.equal(globalThis.box.text, "Then run the tests.\n\nAlso lint.\n\nMy draft.");
  assert.deepEqual(view.files, ["/work/a.md"]);
  draw(view);
  assert.ok(hasId("chat-composer") && !hasId("chat-ended"));
  assert.equal(view.chat.address, "t36");
});

test("a Resume that fails says why and keeps the unsent messages in the box once, and a second Resume does not add them again", async () => {
  const { view, cx, calls } = await endedPane([exitOf("stopped", [UNSENT_ITEM])], { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] });
  let runs = 0;
  resuming(calls, {
    run: () => {
      runs += 1;
      if (runs === 1) return { code: 1, stdout: "", stderr: JSON.stringify({ error: { message: "no terminal" } }) };
      hostResumes([sdkReply(1)]);
      return { code: 0, stdout: JSON.stringify({ address: "t37" }), stderr: "" };
    },
  });
  clickOn("chat-resume", cx);
  await until(() => view.chat.resume?.failure);
  assert.equal(view.chat.resume.failure.error, "hc");
  assert.equal(view.chat.end.kind, "ended");
  draw(view);
  assert.ok(hasId("chat-ended-note") && hasId("chat-resume"));
  assert.equal(globalThis.box.text, "Then run the tests.");
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end);
  assert.equal(runs, 2);
  assert.equal(globalThis.box.text, "Then run the tests.");
  assert.deepEqual(view.files, ["/work/a.md"]);
});

test("Resume starts nothing and keeps the box as it is when sessions names a live host for the session or cannot answer", async () => {
  for (const [sessions, error] of [[() => ({ code: 0, stdout: JSON.stringify({ sessions: [{ session_id: SESSION_ID, host: "alive" }] }), stderr: "" }), "running"], [() => ({ code: 1, stdout: "", stderr: "" }), "sessions"]]) {
    const { view, cx, calls } = await endedPane([exitOf("stopped", [UNSENT_ITEM])], { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] });
    resuming(calls, { sessions });
    clickOn("chat-resume", cx);
    await until(() => view.chat.resume?.failure);
    assert.equal(view.chat.resume.failure.error, error);
    assert.deepEqual(hostRuns(calls), []);
    assert.equal(globalThis.box.text, "");
  }
});

test("Resume of a session whose host already runs again, such as from another pane, starts no host, attaches to it, and puts back only this pane's rows the host never took", async () => {
  const { view, cx, calls } = await sessionPane({ patch: { cwd: RESUME_CWD, session_id: SESSION_ID } });
  typeIn("Also lint.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  hostAppend(SESSION_ID, [exitOf("stopped", [UNSENT_ITEM])], { ended: { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] } });
  await view.source.tick();
  await until(() => view.chat.end);
  draw(view);
  resuming(calls);
  hostResumes([sdkReply(1), sdkReply(2)]);
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end && seen(view).includes("Host reply 2"));
  assert.deepEqual(hostRuns(calls), []);
  assert.ok(!calls.some(([kind, , args]) => kind === "exec" && args[1] === "sessions"));
  assert.equal(globalThis.box.text, "Also lint.");
  assert.deepEqual(view.files, []);
  assert.equal(shownCount(view, "Host reply 1"), 1);
});

test("a remote session whose tail drops shows Reconnecting, tries again from the next seq after a backoff, and draws each row once", async () => {
  const line = (seq) => ({ seq, at: 1, kind: "sdk", msg: sdkReply(seq + 10) });
  const tailState = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null };
  const reply = (lines) => ({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 1, gap: false, lines, live: null, state: tailState, alive: true, init: null }), stderr: "" });
  let polls = 0;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const { view, calls } = await remotePane({
    wait: () => {
      polls += 1;
      if (polls === 1) return reply([line(1)]);
      if (polls === 2) return Promise.reject(new Error("ssh: connection reset"));
      if (polls === 3) return held.then(() => reply([line(2)]));
      return new Promise(() => {});
    },
  });
  await until(() => polls === 3 && view.chat.link === false);
  draw(view);
  assert.ok(hasId("chat-link"));
  assert.ok(hasId("chat-composer"));
  assert.equal(view.chat.end, null);
  release();
  await until(() => seen(view).includes("Host reply 12"));
  assert.equal(view.chat.link, true);
  draw(view);
  assert.ok(!hasId("chat-link"));
  const froms = calls.filter(([kind, , args]) => kind === "exec" && args[1] === "tail" && args.includes("--wait")).map(([, , args]) => args[args.indexOf("--from") + 1]);
  assert.deepEqual(froms.slice(0, 3), ["1", "2", "2"]);
  assert.equal(shownCount(view, "Host reply 11"), 1);
  assert.equal(shownCount(view, "Host reply 12"), 1);
});

test("a local session whose watch Herdr reclaims reads again from where it was, and draws each row once", async () => {
  const { view } = await sessionPane();
  const watch = () => watches.filter((entry) => entry.dir === hostDir() && !entry.cancelled).at(-1);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(2) }]);
  const reclaimed = watch();
  reclaimed.fire([]);
  await until(() => seen(view).includes("Host reply 2"));
  await until(() => watch() && watch() !== reclaimed);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(3) }]);
  watch().fire([join(hostDir(), "log", "000000000001.jsonl")]);
  await until(() => seen(view).includes("Host reply 3"));
  for (const n of [1, 2, 3]) assert.equal(shownCount(view, `Host reply ${n}`), 1, `reply ${n}`);
  assert.equal(view.chat.end, null);
});

test("another protocol shows the mismatch state with no Resume and no box, locally and remotely", async () => {
  const { view, cx, calls } = await sessionPane();
  hostAppend(SESSION_ID, [], { protocol: 2 });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "mismatch");
  draw(view);
  assert.ok(!hasId("chat-resume") && !hasId("chat-ended") && !hasId("chat-composer"));
  view.resume(cx);
  await settle();
  assert.deepEqual(hostRuns(calls), []);
  let answer;
  const remote = await remotePane({ wait: () => new Promise((resolve) => (answer = resolve)) });
  await until(() => answer);
  answer({ code: 0, stdout: JSON.stringify({ protocol: 1, mismatch: 2 }), stderr: "" });
  await until(() => remote.view.chat.end);
  assert.equal(remote.view.chat.end.kind, "mismatch");
  draw(remote.view);
  assert.ok(!hasId("chat-resume") && !hasId("chat-composer"));
});

test("a session pane closed and opened again in a fresh mod copy, as after a Herdr restart, attaches to the host that kept running and draws each row once", async () => {
  const { view, calls } = await sessionPane();
  await view.close();
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(2) }, { kind: "sdk", msg: sdkReply(3) }]);
  const restored = await open({ session: SESSION_ID, machine: null }, await copyOf("restored-host"));
  await until(() => seen(restored.view).includes("Host reply 3"));
  assert.equal(restored.view.chat.attached, true);
  assert.equal(restored.view.chat.end, null);
  for (const n of [1, 2, 3]) assert.equal(shownCount(restored.view, `Host reply ${n}`), 1, `reply ${n}`);
  assert.deepEqual(hostRuns(calls), []);
});

test("a double click on Resume before the start wait ends runs hc run once and puts the unsent messages back once", async () => {
  const { view, cx, calls } = await endedPane([exitOf("stopped", [UNSENT_ITEM])], { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  resuming(calls, {
    run: () => held.then(() => {
      hostResumes([sdkReply(1)]);
      return { code: 0, stdout: JSON.stringify({ address: "t38" }), stderr: "" };
    }),
  });
  clickOn("chat-resume", cx);
  clickOn("chat-resume", cx);
  await until(() => hostRuns(calls).length === 1);
  clickOn("chat-resume", cx);
  release();
  await until(() => view.chat.attached && !view.chat.end);
  await settle();
  assert.equal(hostRuns(calls).length, 1);
  assert.equal(globalThis.box.text, "Then run the tests.");
  assert.deepEqual(view.files, ["/work/a.md"]);
});

const unsentShownIn = () => globalThis.markdown.filter(([id]) => String(id).startsWith("chat-ended-unsent-")).map(([, md]) => md);

test("an Ended bar whose exit reason is session-not-found offers no Resume and lists the unsent texts and paths in the bar, leaving the box and draft alone, and a reopen in a fresh mod copy lists them once", async () => {
  const { view, cx, calls } = await sessionPane({ patch: { cwd: RESUME_CWD, session_id: SESSION_ID } });
  typeIn("My draft.", cx);
  const second = { qid: "1c9c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11", text: "And lint.", paths: [] };
  const unsent = [UNSENT_ITEM, null, { text: 5 }, second];
  hostAppend(SESSION_ID, [exitOf("session-not-found", unsent)], { ended: { at: 1, code: 6, reason: "session-not-found", unsent } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.reason, "session-not-found");
  draw(view);
  assert.ok(hasId("chat-ended") && !hasId("chat-resume") && !hasId("chat-composer"));
  const listed = unsentShownIn();
  assert.equal(listed.length, 2);
  assert.ok(listed[0].includes("Then run the tests.") && listed[0].includes("/work/a.md"));
  assert.ok(listed[1].includes("And lint."));
  assert.equal(globalThis.box.text, "My draft.");
  assert.deepEqual(view.files, []);
  assert.equal(globalThis.localStorage.getItem(view.draft), "My draft.");
  assert.deepEqual(inboxOf(), []);
  resuming(calls);
  view.resume(cx);
  await settle();
  assert.deepEqual(hostRuns(calls), []);
  assert.equal(view.chat.resume ?? null, null);
  await view.close();
  const reopened = await open({ session: SESSION_ID, machine: null }, await copyOf("not-found-reopen"));
  await until(() => reopened.view.chat.end);
  draw(reopened.view);
  assert.equal(unsentShownIn().length, 2);
  assert.equal(globalThis.box.text, "My draft.");
  assert.equal(globalThis.localStorage.getItem(reopened.view.draft), "My draft.");
  assert.deepEqual(reopened.view.files, []);
});

test("the Ended bar and Resume skip unsent entries that are not objects with string text", async () => {
  const unsent = [null, "x", 7, [], { text: 5 }, UNSENT_ITEM];
  const { view, cx, calls } = await endedPane([exitOf("stopped", unsent)], { at: 1, code: 0, reason: "stopped", unsent });
  assert.ok(hasId("chat-ended") && hasId("chat-resume"));
  assert.deepEqual(view.leftOver(unsent), [UNSENT_ITEM]);
  resuming(calls);
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end);
  assert.equal(globalThis.box.text, "Then run the tests.");
});

test("/exit and /quit in a session pane write the host's stop command and never a user command, and the pane then shows the Ended bar", async () => {
  for (const [typed, init] of [["/exit", true], ["/quit", false]]) {
    const { view, cx, calls } = await sessionPane();
    if (init) await hostInit(view);
    typeIn(typed, cx);
    assert.equal(view.compose.note, null, typed);
    pressEnter(cx);
    await until(() => controlFiles("stop").length === 1);
    const [stop] = controlFiles("stop");
    assert.deepEqual(stop, { protocol: 1, id: stop.id, from: view.from, at: stop.at, cmd: "stop" });
    assert.deepEqual(inboxOf().map(inboxCommand).map((command) => command.cmd), ["stop"], typed);
    assert.deepEqual(pendingRows(view), []);
    assert.equal(globalThis.box.text, "");
    assert.ok(!calls.some(([kind]) => kind === "hc"), "a session pane stops through the inbox, never hc");
    hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
    await view.source.tick();
    await until(() => view.chat.end);
    assert.equal(view.chat.end.reason, "stopped");
    draw(view);
    assert.ok(hasId("chat-ended") && hasId("chat-resume") && !hasId("chat-composer"), typed);
  }
});

test("/exit in an ended session pane writes nothing and keeps the text in the box", async () => {
  const { view, cx } = await endedPane([exitOf("stopped")], { at: 1, code: 0, reason: "stopped", unsent: [] });
  typeIn("/exit", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.equal(globalThis.box.text, "/exit");
  assert.ok(view.compose.note);
});

test("/exit in a remote session pane sends one stop command through send and no user command", async () => {
  const { cx, calls } = await remotePane();
  typeIn("/exit", cx);
  pressEnter(cx);
  const sent = () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send").map(([, , args]) => JSON.parse(args.slice(4).join("")));
  await until(() => sent().length === 1);
  await settle();
  const [stop] = sent();
  assert.equal(sent().length, 1);
  assert.equal(stop.cmd, "stop");
  assert.equal(stop.protocol, 1);
  assert.match(stop.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.ok(!sent().some((command) => command.cmd === "user"));
});

test("a stop for /exit that fails to reach the host sets a note and leaves the session open, and a host that ends first sets no note", async () => {
  for (const endsFirst of [false, true]) {
    const { view, cx } = await sessionPane();
    const write = globalThis.host.writeTextFile;
    let fail;
    const held = new Promise((resolve) => (fail = resolve));
    globalThis.host.writeTextFile = async (...a) => {
      if (a[0].startsWith(join(hostDir(), "in"))) {
        await held;
        throw new Error("disk full");
      }
      return write(...a);
    };
    try {
      typeIn("/exit", cx);
      pressEnter(cx);
      await settle();
      assert.equal(view.compose.note, null);
      if (endsFirst) {
        hostAppend(SESSION_ID, [exitOf("claude-exited")], { ended: { at: 1, code: 0, reason: "claude-exited", unsent: [] } });
        await view.source.tick();
        await until(() => view.chat.end);
      }
      fail();
      await settle();
    } finally {
      globalThis.host.writeTextFile = write;
    }
    assert.deepEqual(inboxOf(), []);
    if (endsFirst) assert.equal(view.compose.note, null, "a host that ended first needs no note");
    else {
      assert.ok(view.compose.note);
      assert.equal(view.chat.end, null);
    }
  }
});

test("/exit in a detached session pane, after its folder is gone, writes nothing, keeps the text and sets a note", async () => {
  let gone;
  const { view, cx, calls } = await remotePane({ wait: () => new Promise((resolve) => (gone = resolve)) });
  await until(() => gone);
  gone({ code: 3, stdout: "", stderr: "" });
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "missing");
  typeIn("/exit", cx);
  pressEnter(cx);
  await settle();
  assert.ok(!calls.some(([kind, , args]) => kind === "exec" && args[1] === "send"));
  assert.equal(globalThis.box.text, "/exit");
  assert.ok(view.compose.note);
});

const CONTINUE_ID = "3e9a1c55-8b2d-4f6e-9a07-c4d1e2f3a4b5";
const PICKED_ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const ownRecord = () => join(chatRoot, "sessions", "t1.json");
const continueEntry = (id, host = "ended", prompt = `First prompt of ${id.slice(0, 4)}`) => ({ session_id: id, modified_at: Date.now() - 120000, bytes: 10, first_prompt: prompt, host });
const replayLines = (id) => {
  const messages = [{ ...historyPrompt(1), session_id: id }, sdkReply(1)];
  return [{ kind: "start", run: 1, resume: true }, ...messages.map((msg) => ({ kind: "history", msg })), { kind: "history_end", count: messages.length, skipped: 0 }].map((line, at) => ({ seq: at + 1, at: Date.now(), ...line }));
};
const continueState = (id, cwd, bytes = 10) => ({ protocol: 1, version: OWN.version, id, run: 1, cwd, session_id: id, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes }], requests: [], queue: { paused: false, items: [] }, ended: null });

function hostContinues(id, cwd) {
  const dir = hostDir(id);
  mkdirSync(join(dir, "log"), { recursive: true });
  const log = replayLines(id).map((line) => `${JSON.stringify(line)}\n`).join("");
  writeFileSync(join(dir, "log", "000000000001.jsonl"), log);
  writeFileSync(join(dir, "state.json"), JSON.stringify(continueState(id, cwd, Buffer.byteLength(log))));
}

function continueMachine(t, { sessions = () => [continueEntry(CONTINUE_ID)], record = null, remote = false, core = {} } = {}) {
  const calls = chatMachine();
  for (const id of [CONTINUE_ID, PICKED_ID]) rmSync(hostDir(id), { recursive: true, force: true });
  rmSync(join(chatRoot, "sessions"), { recursive: true, force: true });
  t.after(() => {
    for (const id of [CONTINUE_ID, PICKED_ID]) rmSync(hostDir(id), { recursive: true, force: true });
    rmSync(join(chatRoot, "sessions"), { recursive: true, force: true });
  });
  if (record) {
    mkdirSync(join(chatRoot, "sessions"), { recursive: true });
    writeFileSync(ownRecord(), JSON.stringify({ protocol: 1, terminal: "t1", session_id: CONTINUE_ID, cwd: RESUME_CWD, transcript_path: "/x.jsonl", at: 1, ...record }));
  }
  const started = new Map();
  const delivered = new Set();
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[1] === "sessions") return { code: 0, stdout: JSON.stringify({ sessions: sessions(args) }), stderr: "" };
    if (args[1] === "tail") {
      const id = args[args.indexOf("--id") + 1];
      if (!started.has(id)) return { code: 3, stdout: JSON.stringify({ error: "no-host" }), stderr: "" };
      const lines = replayLines(id);
      const reply = { protocol: 1, run: 1, from: 1, next: lines.length + 1, gap: false, lines: [], live: null, state: continueState(id, started.get(id)), alive: true, init: null };
      if (!args.includes("--wait")) return { code: 0, stdout: JSON.stringify(reply), stderr: "" };
      if (delivered.has(id)) return new Promise(() => {});
      delivered.add(id);
      return { code: 0, stdout: JSON.stringify({ ...reply, lines }), stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  globalThis.host.hc = async (args) => {
    calls.push(["hc", args]);
    if (args[0] === "run") {
      const id = args[args.indexOf("--id") + 1];
      const cwd = args[args.indexOf("--cwd") + 1];
      started.set(id, cwd);
      if (!remote) hostContinues(id, cwd);
      return { code: 0, stdout: JSON.stringify({ address: "t40" }), stderr: "" };
    }
    if (args[0] === "get" && Object.hasOwn(core, args[2])) return core[args[2]] ? { code: 0, stdout: JSON.stringify(core[args[2]]), stderr: "" } : { code: 3, stdout: JSON.stringify({ error: { kind: "not_found" } }), stderr: "" };
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t40", state: "live" }), stderr: "" };
    return { code: 1, stdout: "", stderr: "no hc" };
  };
  return calls;
}

const SHELL_PROGRAM = { key: "shell", name: "zsh", shell: true, agent: false };
const CLAUDE_PROGRAM = { key: "claude", name: "Claude Code", shell: false, agent: true };
const UNLISTED_PROGRAM = { key: "program", name: "2.1.334", shell: false, agent: false };
const listedTerminal = (address, claude) => {
  if (claude === "zsh") return { address, state: "live", status: null, report: null, program: SHELL_PROGRAM };
  if (claude === "claude-code") return { address, state: "live", status: "idle", report: { app: "claude-code", state: "idle" }, program: CLAUDE_PROGRAM };
  return { address, state: "live", status: null, report: null, program: UNLISTED_PROGRAM };
};
const coreTerminal = (address, claude) => ({ address, state: "live", status: claude ? { app: claude, state: "idle" } : null, foreground: claude ? { argv: ["claude"], name: "2.1.334" } : { argv: ["/bin/zsh", "-l"], name: "zsh" } });

async function continueFrom(target, { claude = "zsh", hold = false, start = null } = {}) {
  const { continueChat } = await import("../mods/agent-chat-pane/main.js");
  const Built = await copyOf(`continue-${(paneCount += 1)}`);
  const terminal = target.terminal;
  live = [listedTerminal(terminal, claude)];
  livePanes = [{ pane: target.pane, terminal, tab: target.tab }];
  liveSpaces = chatSpaces();
  focusedNow = target;
  commands = [];
  const copies = { overlay: null, chat: null, overlays: [], reads: [] };
  const build = (props) => {
    const headerProps = globalThis.shownProps;
    globalThis.shownProps = props;
    building.now = true;
    try {
      const view = new Built();
      views.push(view);
      view.init(props, herdrContext());
      return view;
    } finally {
      building.now = false;
      globalThis.shownProps = headerProps;
    }
  };
  globalThis.host.openOverlay = (spec) => {
    copies.overlays.push(spec);
    copies.overlay = build({ ...spec.props, overlay: "ov-c" });
    return "ov-c";
  };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name !== "pane.split") return null;
    if (!hold) copies.chat = build(args.props);
    livePanes = [...livePanes, { pane: `chat-c-${paneCount}`, terminal: null, mod: "agent-chat", tab: target.tab }];
    return null;
  };
  const building = buildingRefuses();
  const read = globalThis.host.readTextFile;
  globalThis.host.readTextFile = (...args) => {
    if (building.now) throw new Error("could not find host pane");
    copies.reads.push(args[0]);
    return read(...args);
  };
  globalThis.shownProps = { pane: target.pane };
  if (start) start();
  else continueChat();
  assert.equal(copies.overlays.length, 1);
  return copies;
}

const LOCAL_TERMINAL = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/work/elsewhere" };
const REMOTE_TERMINAL = { space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: "vps/t7", cwd: "/home/me/site" };
const sessionsCalls = (calls) => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "sessions");
const hcRuns = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "run").map(([, args]) => args);

test("Continue in chat on a terminal whose Claude Code exited resumes its own last session in a new host in that session's folder, and opens a session chat pane on it across the copies", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.chat?.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  assert.deepEqual(copies.overlays[0].props, { continue: { terminal: "t1", pane: "p1", space: "s1", cwd: "/work/elsewhere" } });
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { session: CONTINUE_ID, machine: null } }]]);
  assert.deepEqual(closed, ["ov-c"]);
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [
    [[chatHostPath, "sessions", "--cwd", RESUME_CWD], { on: null, timeout: TAIL_TIMEOUT_MS }],
    [[chatHostPath, "sessions", "--cwd", RESUME_CWD], { on: null, timeout: TAIL_TIMEOUT_MS }],
  ]);
  assert.deepEqual(hcRuns(calls), [[
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${CONTINUE_ID.slice(0, 29)}`, "--cwd", RESUME_CWD,
    "--label", `agent-chat.session=${CONTINUE_ID}`,
    "--", "node", chatHostPath, "run", "--id", CONTINUE_ID, "--resume",
  ]]);
  const run = calls.findIndex(([kind, args]) => kind === "hc" && args[0] === "run");
  assert.ok(versionCalls(calls.slice(0, run)).length >= 1, "the install is checked before hc run");
  assert.ok(seen(copies.chat).includes("Host prompt 1"), "the history replays");
  assert.equal(copies.chat.chat.id, CONTINUE_ID);
  assert.equal(store[START_KEY]?.[CONTINUE_ID], undefined, "the pane took its start");
  assert.deepEqual(notes, []);
});

test("Continue in chat on a remote terminal reads no bridge record, lists the folder's sessions there with their first prompts, and a pick resumes it there with on", async (t) => {
  const calls = continueMachine(t, { remote: true, sessions: () => [continueEntry(CONTINUE_ID, "alive", "Still hosted"), continueEntry(PICKED_ID, "ended", "Fix the flaky test")] });
  const copies = await continueFrom(REMOTE_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [[[`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(copies.reads.filter((path) => path.includes("/sessions/")), []);
  const shown = draw(copies.overlay);
  assert.ok(shown.includes("Still hosted") && shown.includes("Fix the flaky test"));
  assert.ok(hasId("continue-row-0") && hasId("continue-row-1"));
  assert.deepEqual(commands, []);
  const cx = context();
  clickOn("continue-row-1", cx);
  await until(() => copies.chat?.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "vps/p3", mod: "agent-chat", props: { session: PICKED_ID, machine: "vps" } }]]);
  assert.deepEqual(hcRuns(calls), [[
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${PICKED_ID.slice(0, 29)}`, "--cwd", "/home/me/site",
    "--on", "vps", "--label", `agent-chat.session=${PICKED_ID}`,
    "--", "node", `/home/me/.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "run", "--id", PICKED_ID, "--resume",
  ]]);
  assert.ok(versionCalls(calls, "vps").length >= 1);
  assert.ok(seen(copies.chat).includes("Host prompt 1"));
  assert.deepEqual(closed, ["ov-c"]);
});

test("Continue in chat on a local terminal with no bridge record shows the folder's sessions as a pick list", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID, "ended", "Write the docs")] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  assert.deepEqual(copies.reads.filter((path) => path.includes("/sessions/")), [ownRecord()]);
  assert.deepEqual(sessionsCalls(calls)[0][2], [chatHostPath, "sessions", "--cwd", "/work/elsewhere"]);
  assert.ok(draw(copies.overlay).includes("Write the docs"));
  assert.deepEqual(commands, []);
  assert.deepEqual(hcRuns(calls), []);
});

const coreGets = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "get" && args[2] !== "t40").map(([, args]) => args);

test("Continue in chat on a terminal that terminals() does not name resumes when hc get finds a live shell there", async (t) => {
  const calls = continueMachine(t, { record: {}, core: { t1: coreTerminal("t1", null) } });
  const copies = await continueFrom(LOCAL_TERMINAL, { claude: null });
  await until(() => copies.chat?.chat?.attached);
  assert.deepEqual(coreGets(calls), [["get", "--json", "t1"], ["get", "--json", "t1"]]);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { session: CONTINUE_ID, machine: null } }]]);
  assert.equal(copies.overlay.continuing.refused, null);
});

test("Continue in chat refuses, and starts and lists nothing, while Claude Code still runs in the terminal or Herdr cannot tell", async (t) => {
  const cases = [
    ["claude-code", {}, "running", []],
    [null, { t1: coreTerminal("t1", "claude-code") }, "running", [["get", "--json", "t1"]]],
    [null, { t1: null }, "unknown", [["get", "--json", "t1"]]],
  ];
  for (const [claude, core, refused, gets] of cases) {
    const calls = continueMachine(t, { record: {}, core });
    const copies = await continueFrom(LOCAL_TERMINAL, { claude });
    await until(() => copies.overlay.continuing.refused);
    assert.equal(copies.overlay.continuing.refused, refused);
    assert.deepEqual(calls, gets.map((args) => ["hc", args]));
    assert.deepEqual(commands, []);
    assert.equal(store[START_KEY], undefined);
    draw(copies.overlay);
    assert.ok(hasId("continue-note") && hasId("continue-close"));
    clickOn("continue-close", context());
    assert.deepEqual(closed.splice(0), ["ov-c"]);
  }
});

test("Continue in chat refuses the terminal's own session, and a picked one, when sessions reports an alive host for it", async (t) => {
  const calls = continueMachine(t, { record: {}, sessions: () => [continueEntry(CONTINUE_ID, "alive")] });
  const own = await continueFrom(LOCAL_TERMINAL);
  await until(() => own.overlay.continuing.refused);
  assert.equal(own.overlay.continuing.refused, "alive");
  assert.deepEqual(commands, []);
  assert.deepEqual(hcRuns(calls), []);
  const picked = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID, "alive")] });
  const list = await continueFrom(LOCAL_TERMINAL);
  await until(() => list.overlay.continuing.sessions);
  draw(list.overlay);
  assert.ok(globalThis.styles.some(([id, kind, value]) => id === "continue-row-0" && kind === "disabled" && value === true));
  clickOn("continue-row-0", context());
  await until(() => list.overlay.continuing.refused);
  assert.equal(list.overlay.continuing.refused, "alive");
  assert.deepEqual(commands, []);
  assert.deepEqual(hcRuns(picked), []);
  assert.equal(store[START_KEY], undefined);
});

test("a pick made after Claude Code started again in the terminal is refused and opens nothing", async (t) => {
  const core = { t1: coreTerminal("t1", null) };
  const rechecks = [
    [listedTerminal("t1", "claude-code"), null, "running"],
    [listedTerminal("t1", null), coreTerminal("t1", "claude-code"), "running"],
    [listedTerminal("t1", null), null, "unknown"],
  ];
  for (const [entry, after, refused] of rechecks) {
    continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)], core });
    const copies = await continueFrom(LOCAL_TERMINAL);
    await until(() => copies.overlay.continuing.sessions);
    live = [entry];
    core.t1 = after;
    draw(copies.overlay);
    clickOn("continue-row-0", context());
    await until(() => copies.overlay.continuing.refused);
    assert.equal(copies.overlay.continuing.refused, refused);
    assert.equal(copies.overlay.continuing.busy, false);
    assert.deepEqual(commands, []);
    assert.equal(store[START_KEY], undefined);
    core.t1 = coreTerminal("t1", null);
  }
});

function holdCalls(kind, held) {
  const gates = [];
  const real = globalThis.host[kind];
  globalThis.host[kind] = async (...args) => {
    if (held(...args)) await new Promise((open) => gates.push(open));
    return real(...args);
  };
  return gates;
}

test("a dialog closed while its sessions call or its pick-time check is out opens no pane, hands over no start and runs no hc run", async (t) => {
  const listing = continueMachine(t, { record: {} });
  const sessionsHeld = holdCalls("exec", (_command, args) => args[1] === "sessions");
  const early = await continueFrom(LOCAL_TERMINAL);
  await until(() => sessionsHeld.length === 1);
  await early.overlay.close();
  sessionsHeld[0]();
  await until(() => sessionsCalls(listing).length === 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(commands, []);
  assert.equal(store[START_KEY], undefined);
  assert.deepEqual(hcRuns(listing), []);

  const picking = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)], core: { t1: coreTerminal("t1", null) } });
  const checkHeld = holdCalls("hc", (args) => args[0] === "get" && args[2] === "t1");
  const late = await continueFrom(LOCAL_TERMINAL);
  await until(() => late.overlay.continuing.sessions);
  live = [listedTerminal("t1", null)];
  draw(late.overlay);
  clickOn("continue-row-0", context());
  await until(() => checkHeld.length === 1);
  await late.overlay.close();
  checkHeld[0]();
  await until(() => picking.some(([kind, args]) => kind === "hc" && args[0] === "get" && args[2] === "t1"));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(commands, []);
  assert.equal(store[START_KEY], undefined);
  assert.deepEqual(hcRuns(picking), []);
});

test("a pick whose pane.split Herdr refuses takes its start back, shows a notice and closes the dialog", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "pane.split") throw new Error("no room");
    return null;
  };
  draw(copies.overlay);
  clickOn("continue-row-0", context());
  await until(() => closed.length === 1);
  assert.deepEqual(commands.map(([name]) => name), ["pane.split"]);
  assert.equal(store[START_KEY]?.[PICKED_ID], undefined);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /no room/);
  assert.deepEqual(closed, ["ov-c"]);
  assert.deepEqual(hcRuns(calls), []);
});

test("two quick clicks on a session row open one chat pane and start one host", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  clickOn("continue-row-0", context());
  clickOn("continue-row-0", context());
  await until(() => copies.chat?.chat?.attached);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(commands.filter(([name]) => name === "pane.split").length, 1);
  assert.equal(hcRuns(calls).length, 1);
  assert.deepEqual(closed, ["ov-c"]);
});

test("a chat pane whose resume start finds an alive host by then says so and runs no hc run", async (t) => {
  let checks = 0;
  const calls = continueMachine(t, { record: {}, sessions: () => [continueEntry(CONTINUE_ID, (checks += 1) > 1 ? "alive" : "ended")] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.chat?.chat?.failure);
  assert.equal(copies.chat.chat.failure.error, "running");
  assert.deepEqual(hcRuns(calls), []);
  assert.equal(sessionsCalls(calls).length, 2);
});

const splits = () => commands.filter(([name]) => name === "pane.split").map(([, args]) => args);
const labels = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "label").map(([, args]) => args);
const claudeRunning = (address) => ({ address, state: "live", status: "idle", report: { app: "claude-code", state: "idle" }, program: CLAUDE_PROGRAM });
const SWITCH_PANE = "chat-switch";

function listen() {
  const listening = [];
  globalThis.host.nextCommand = () => new Promise((resolve) => listening.push(resolve));
  return listening;
}

function switchMachine(calls, listening, { address = "t77", machine = null, sessions = () => [continueEntry(SESSION_ID)], shows = true } = {}) {
  const prefix = machine ? `${machine}/` : "";
  livePanes = [{ pane: `${prefix}${SWITCH_PANE}`, terminal: null, mod: "agent-chat", tab: machine ? "vps/tab7" : "tab1" }];
  liveSpaces = chatSpaces();
  store["agent-chat.hosted"] = { [`${prefix}${SWITCH_PANE}`]: { session: SESSION_ID, machine } };
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "label") return hc(args);
    calls.push(["hc", args]);
    return { code: 0, stdout: "{}", stderr: "" };
  };
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (args[1] !== "sessions") return exec(command, args, options);
    calls.push(["exec", command, args, options]);
    return { code: 0, stdout: JSON.stringify({ sessions: sessions() }), stderr: "" };
  };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "agent-chat.switch") listening.splice(0).forEach((resolve) => resolve("switch"));
    if (name === "pane.split" && shows) {
      livePanes = [...livePanes, { pane: `${prefix}term-new`, terminal: address, tab: machine ? "vps/tab7" : "tab1" }];
      live = [...live, { ...claudeRunning(address), argv: args.argv }];
    }
    if (name === "pane.close") {
      const closed = livePanes.find((p) => p.pane === args.pane)?.terminal;
      livePanes = livePanes.filter((p) => p.pane !== args.pane);
      live = live.filter((entry) => !closed || entry.address !== closed);
    }
    return null;
  };
  commands = [];
}

test("Terminal in a hosted chat pane's header puts a terminal gated on the host's pid in the chat's place, then sends the host's stop, and closes the chat once the host ended and claude --resume runs, across the copies", async () => {
  const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  store["agent-chat.hosted"] = { [SWITCH_PANE]: { session: SESSION_ID, machine: null } };
  terminalInPlace(SWITCH_PANE);
  await until(() => controlFiles("stop").length === 1);
  const [stop] = controlFiles("stop");
  assert.deepEqual(stop, { protocol: 1, id: stop.id, from: view.from, at: stop.at, cmd: "stop" });
  assert.deepEqual(store["agent-chat.switch"], {}, "the chat copy took the request");
  await settle();
  assert.deepEqual(commands, [
    ["agent-chat.switch", undefined],
    ["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-new" }],
  ], "the terminal covers the chat before the stop, and the chat stays while the host runs");
  assert.deepEqual(labels(calls), [labelArgs("t77", SESSION_ID)]);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [[[chatHostPath, "sessions", "--cwd", "/work/demo"], { on: null, timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(commands.slice(3), [["pane.close", { pane: SWITCH_PANE }]]);
  assert.deepEqual(notes, []);
  assert.equal(view.switching, false);
  assert.deepEqual(store["agent-chat.switching"], {});
});

test("Terminal on a remote hosted chat pane opens the terminal on that machine, stops the host through send, and closes the chat once the tail shows its exit", async () => {
  const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
  const listening = listen();
  let ended;
  const exit = { seq: 1, at: 1, ...exitOf("stopped") };
  const state = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, cwd: "/home/me/site" };
  const { view, calls } = await remotePane({ state: { cwd: "/home/me/site" }, wait: () => new Promise((resolve) => (ended = resolve)) });
  switchMachine(calls, listening, { address: "vps/t77", machine: "vps" });
  store["agent-chat.hosted"] = { [`vps/${SWITCH_PANE}`]: { session: SESSION_ID, machine: "vps" } };
  terminalInPlace(`vps/${SWITCH_PANE}`);
  const sent = () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send").map(([, , args, options]) => [JSON.parse(args.slice(4).join("")), options]);
  await until(() => sent().length === 1 && ended);
  assert.equal(sent()[0][0].cmd, "stop");
  assert.equal(sent()[0][1].on, "vps");
  await settle();
  assert.deepEqual(splits(), [splitArgs({ id: SESSION_ID, pane: `vps/${SWITCH_PANE}`, cwd: "/home/me/site", pid: HOST_PID })]);
  assert.ok(!commands.some(([name]) => name === "pane.close"));
  ended({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 2, gap: false, lines: [exit], live: null, state: { ...state, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } }, alive: false, init: null }), stderr: "" });
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.equal(view.chat.end.kind, "ended");
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [[[`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(labels(calls), [labelArgs("vps/t77", SESSION_ID)]);
  assert.deepEqual(commands.slice(1), [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: `vps/${SWITCH_PANE}`, cwd: "/home/me/site", pid: HOST_PID })],
    ["pane.zoom", { pane: "vps/term-new" }],
    ["pane.close", { pane: `vps/${SWITCH_PANE}` }],
  ]);
});

test("a switch request for another session, or a stale one, starts nothing in a chat copy", async () => {
  const listening = listen();
  const { calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  for (const request of [{ session: CONTINUE_ID, at: Date.now() }, { session: SESSION_ID, at: Date.now() - 60000 }]) {
    store["agent-chat.switch"] = { [SWITCH_PANE]: request };
    listening.splice(0).forEach((resolve) => resolve("switch"));
    await settle();
  }
  assert.deepEqual(controlFiles("stop"), []);
  assert.deepEqual(splits(), []);
  assert.deepEqual(commands, []);
});

test("when the host does not end, the switch closes its gated terminal and the chat pane stays, and when the terminal never shows in a pane nothing is closed, and a notice gives each reason", async (t) => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  listening.splice(0).forEach((resolve) => resolve("switch"));
  await until(() => controlFiles("stop").length === 1);
  t.mock.timers.tick(31000);
  await until(() => notes.length === 1);
  assert.equal(notes[0].level, "error");
  assert.deepEqual(commands, [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-new" }],
    ["pane.close", { pane: "term-new" }],
  ], "only the switch's own terminal is closed");
  assert.equal(view.switching, false);
  t.mock.timers.reset();
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  notes = [];
  switchMachine(calls, listening, { shows: false });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  listening.splice(0).forEach((resolve) => resolve("switch"));
  await until(() => splits().length === 1);
  t.mock.timers.tick(11000);
  await until(() => notes.length === 1);
  assert.deepEqual(commands, [["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo" })]], "the chat pane stays, and nothing is closed");
  assert.equal(labels(calls).length, 1, "the terminal that never shows is never labelled");
  assert.equal(controlFiles("stop").length, 1, "an ended host gets no second stop");
  assert.equal(view.switching, false);
});

const NEW_SESSION = "9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const ask = (listening) => {
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  listening.splice(0).forEach((resolve) => resolve("switch"));
};

test("after a /clear the switch resumes the session id state.json names now, and checks that id for a live host", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo", session_id: SESSION_ID } });
  let sessions = [continueEntry(SESSION_ID), continueEntry(NEW_SESSION, "alive")];
  switchMachine(calls, listening, { sessions: () => sessions });
  hostAppend(SESSION_ID, [], { session_id: NEW_SESSION, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  hostAppend(SESSION_ID, [exitOf("stopped")]);
  await view.source.tick();
  await until(() => view.chat.end && view.chat.session === NEW_SESSION);
  ask(listening);
  await until(() => notes.length === 1);
  assert.deepEqual(splits(), [], "a live host for the new id stops the switch");
  notes = [];
  sessions = [continueEntry(SESSION_ID, "alive"), continueEntry(NEW_SESSION)];
  ask(listening);
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(splits(), [splitArgs({ id: NEW_SESSION, pane: SWITCH_PANE, cwd: "/work/demo" })]);
  assert.deepEqual(labels(calls), [labelArgs("t77", NEW_SESSION)]);
  assert.deepEqual(notes, []);
});

test("two chat copies of one session take one switch request between them: one stop, one terminal, and the request is gone", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  const { view: copy } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(copy).includes("Host reply 1"));
  switchMachine(calls, listening);
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  assert.deepEqual(store["agent-chat.switch"], {});
  assert.equal([view, copy].filter((v) => v.switching).length, 1);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await copy.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  await settle();
  assert.equal(controlFiles("stop").length, 1);
  assert.equal(splits().length, 1);
  assert.deepEqual(store["agent-chat.switch"], {});
  assert.deepEqual(notes, []);
});

test("a second switch while one runs, in the same copy or another copy of the session, starts nothing and gives a notice", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  const { view: copy } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(copy).includes("Host reply 1"));
  switchMachine(calls, listening);
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  const running = view.switching ? view : copy;
  const other = running === view ? copy : view;
  other.switchAsked(context());
  running.switchAsked(context());
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  other.switchAsked(context());
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "info");
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  running.switchAsked(context());
  assert.equal(notes.length, 2);
  assert.ok(!other.switching);
  assert.deepEqual(store["agent-chat.switch"], {});
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await copy.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  await settle();
  assert.equal(controlFiles("stop").length, 1);
  assert.equal(splits().length, 1);
  assert.equal(running.switching, false);
  assert.deepEqual(store["agent-chat.switching"], {});
});

test("a stop the inbox write cannot deliver, and a switch that throws, each give a notice and end the switch", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (...a) => {
    if (a[0].startsWith(join(hostDir(), "in"))) throw new Error("disk full");
    return write(...a);
  };
  ask(listening);
  await until(() => notes.length === 1);
  globalThis.host.writeTextFile = write;
  assert.equal(notes[0].level, "error");
  assert.equal(view.switching, false);
  assert.deepEqual(store["agent-chat.switching"], {});
  assert.deepEqual(commands, [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-new" }],
    ["pane.close", { pane: "term-new" }],
  ], "the gated terminal is closed, and the chat stays");
  assert.equal(view.chat.end, null);
  notes = [];
  commands = [];
  const spacesNow = globalThis.host.spaces;
  globalThis.host.spaces = () => {
    throw new Error("model gone");
  };
  ask(listening);
  await until(() => notes.length === 1);
  globalThis.host.spaces = spacesNow;
  assert.match(notes[0].body, /model gone/);
  assert.equal(view.switching, false);
  assert.deepEqual(store["agent-chat.switching"], {});
  assert.deepEqual(controlFiles("stop"), []);
});

function exitsOn(calls, { exits = true, own = false, sent = { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" } } = {}) {
  const hc = globalThis.host.hc;
  let ended = false;
  globalThis.host.hc = async (args) => {
    if (args[0] === "get" && live.some((entry) => entry.address === args[2]) && !ended) {
      calls.push(["hc", args]);
      return { code: 0, stdout: JSON.stringify({ address: args[2], state: "live", pid: 10, foreground: { pid: own ? 10 : 11, name: "", argv: [] } }), stderr: "" };
    }
    if (args[0] !== "send") return hc(args);
    calls.push(["hc", args]);
    const terminal = args[args.indexOf("--") - 1];
    if (exits && sent.code === 0) setTimeout(() => {
      ended = true;
      live = [listedTerminal(terminal, "zsh")];
    }, 50);
    return sent;
  };
}
const exitSends = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "send").map(([, args]) => args);
const typedExit = (terminal) => ["send", "--json", "--if", "idle", terminal, "--", "/exit"];
const UUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function takeoverFrom(target, { claude = "zsh", setup = null } = {}) {
  const { chatInPlace } = await import("../mods/agent-chat-pane/main.js");
  const Built = await copyOf(`takeover-${(paneCount += 1)}`);
  const chat = `${target.machine ? `${target.machine}/` : ""}chat-t-${paneCount}`;
  live = [listedTerminal(target.terminal, claude)];
  livePanes = [{ pane: target.pane, terminal: target.terminal, tab: target.tab, cwd: target.cwd }];
  liveSpaces = chatSpaces();
  commands = [];
  const copies = { chat: null, pane: chat, token: null };
  const build = (props) => {
    globalThis.shownProps = props;
    building.now = true;
    try {
      const view = new Built();
      views.push(view);
      view.init(props, herdrContext());
      return view;
    } finally {
      building.now = false;
    }
  };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "pane.split") {
      livePanes = [...livePanes, { pane: chat, terminal: null, mod: "agent-chat", tab: target.tab }];
      copies.token = args.props.takeover;
      copies.chat = build(args.props);
    }
    if (name === "pane.close" || name === "terminal.park") {
      livePanes = livePanes.filter((p) => p.pane !== args.pane && (name !== "terminal.park" || p.terminal !== args.terminal));
      if (livePanes.filter((p) => p.tab === target.tab).length === 1) livePanes = livePanes.map((p) => ({ ...p, zoomed: false }));
    }
    if (name === "pane.zoom") {
      const on = !livePanes.find((p) => p.pane === args.pane)?.zoomed;
      livePanes = livePanes.map((p) => (p.tab === target.tab ? { ...p, zoomed: p.pane === args.pane && on } : p));
    }
    return null;
  };
  const building = buildingRefuses();
  setup?.();
  await chatInPlace({ pane: target.pane, terminal: target.terminal, tab: target.tab, cwd: target.cwd }, context());
  return copies;
}

const TAKE_LOCAL = { tab: "tab1", pane: "p1", terminal: "t1", cwd: "/work/elsewhere", machine: null };
const TAKE_REMOTE = { tab: "vps/tab7", pane: "vps/p3", terminal: "vps/t7", cwd: "/home/me/site", machine: "vps" };
const handedOver = (copies, target = TAKE_LOCAL) => [
  ["pane.split", { direction: "right", pane: target.pane, mod: "agent-chat", props: { takeover: copies.token } }],
  ["pane.zoom", { pane: copies.pane }],
  ["pane.swap", { pane: copies.pane, target: target.pane }],
];
const backed = async (copies) => {
  draw(copies.chat);
  clickOn("chat-back-terminal", context());
  await settle();
};

test("Chat in a terminal pane's header opens no dialog: a chat pane takes the terminal's place at once, resumes the terminal's own session from the bridge record, and parks the terminal only once the chat is attached", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const copies = await takeoverFrom(TAKE_LOCAL);
  assert.deepEqual(commands, handedOver(copies), "the chat is in the terminal's place before any host call");
  assert.match(copies.token, UUID_ID);
  assert.ok(copies.chat.takeover, "the pane runs the switch itself");
  await until(() => copies.chat.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  const [run] = hcRuns(calls);
  assert.equal(run[run.indexOf("--id") + 1], CONTINUE_ID);
  assert.ok(run.includes("--resume"));
  assert.equal(run[run.indexOf("--cwd") + 1], RESUME_CWD);
  assert.deepEqual(store["agent-chat.hosted"], { [copies.pane]: { session: CONTINUE_ID, machine: null, takeover: copies.token } });
  assert.deepEqual(store["agent-chat.takeover"], {});
  assert.deepEqual(store["agent-chat.taking"], {}, "the parked terminal takes Chat again");
  assert.deepEqual(exitSends(calls), []);
  assert.equal(copies.chat.takeover, null);
  assert.deepEqual(notes, []);
  assert.equal(calls.filter(([kind, , args]) => kind === "exec" && args?.[1] === "sessions").length, 1, "the chat starts on the takeover's own list, with no second one");
});

test("Chat on a terminal where Claude Code runs types /exit only through the idle check, waits until it ends, and starts the chat after that", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls) });
  await until(() => exitSends(calls).length === 1);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.equal(copies.chat.takeover.exiting, true);
  assert.deepEqual(hcRuns(calls), [], "nothing starts while Claude Code runs");
  await until(() => copies.chat.chat?.attached);
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  assert.equal(hcRuns(calls).length, 1);
  assert.deepEqual(notes, []);
});

test("Chat on a terminal whose session has no transcript starts a fresh chat in the same folder and machine, and parks the terminal once it is attached", async (t) => {
  const calls = continueMachine(t, { record: {}, sessions: () => [continueEntry(PICKED_ID)] });
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.chat?.attached);
  const [run] = hcRuns(calls);
  const id = run[run.indexOf("--id") + 1];
  assert.match(id, UUID_ID);
  assert.ok(![CONTINUE_ID, PICKED_ID].includes(id));
  assert.ok(!run.includes("--resume"));
  assert.equal(run[run.indexOf("--cwd") + 1], RESUME_CWD);
  assert.deepEqual(store["agent-chat.hosted"][copies.pane], { session: id, machine: null, takeover: copies.token });
  assert.deepEqual(commands.at(-1), ["terminal.park", { terminal: "t1" }]);
});

test("Chat on a remote terminal takes the session from its agent-chat.terminal label, reads no bridge record, and resumes it on that machine", async (t) => {
  const calls = continueMachine(t, { remote: true, sessions: () => [continueEntry(PICKED_ID)], core: { "vps/t7": { address: "vps/t7", state: "live", labels: { "agent-chat.terminal": PICKED_ID } } } });
  const copies = await takeoverFrom(TAKE_REMOTE);
  await until(() => copies.chat.chat?.attached);
  await until(() => commands.length === 4);
  assert.deepEqual(commands, [...handedOver(copies, TAKE_REMOTE), ["pane.close", { pane: "vps/p3" }]], "the switch made this terminal, so it is closed, not parked");
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--id") + 1], run[run.indexOf("--on") + 1], run.includes("--resume")], [PICKED_ID, "vps", true]);
  assert.deepEqual(store["agent-chat.hosted"][copies.pane], { session: PICKED_ID, machine: "vps", takeover: copies.token });
  assert.ok(!copies.chat.takeover);
});

test("Chat on a terminal whose Claude Code is not idle refuses with working in the pane, starts nothing, and Back to terminal swaps the terminal back and closes the chat pane", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { sent: { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" } }) });
  await until(() => copies.chat.takeover.refused);
  assert.equal(copies.chat.takeover.refused, "working");
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls)], [[], []]);
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.equal(store["agent-chat.hosted"], undefined);
});

test("Chat refuses in the pane, types nothing and offers Back, when Claude Code is the terminal's own program or Herdr cannot tell whether it runs", async (t) => {
  for (const [claude, own, refused] of [["claude-code", true, "alone"], ["unlisted", false, "unknown"]]) {
    const calls = continueMachine(t, { record: {}, core: own ? {} : { t1: null } });
    const copies = await takeoverFrom(TAKE_LOCAL, { claude, setup: () => exitsOn(calls, { own }) });
    await until(() => copies.chat.takeover.refused);
    assert.equal(copies.chat.takeover.refused, refused);
    assert.deepEqual(store["agent-chat.taking"], {}, refused);
    assert.deepEqual(exitSends(calls), [], refused);
    assert.deepEqual(hcRuns(calls), []);
    draw(copies.chat);
    assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"), refused);
  }
});

test("Chat refuses when Claude Code does not exit within the wait, and fails with hc's reason when /exit cannot be typed, and starts nothing", async (t) => {
  const calls = continueMachine(t, { record: {} });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { exits: false }) });
  await until(() => exitSends(calls).length === 1);
  await settle();
  t.mock.timers.tick(31000);
  await until(() => copies.chat.takeover.refused);
  t.mock.timers.reset();
  assert.equal(copies.chat.takeover.refused, "exit");
  assert.equal(sessionsCalls(calls).length, 1, "the sessions list ran while Claude Code exited");
  assert.deepEqual(hcRuns(calls), [], "no host started");
  const blocked = continueMachine(t, { record: {} });
  const again = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(blocked, { sent: { code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "the terminal is blocked" } }) } }) });
  await until(() => again.chat.takeover.failure);
  assert.deepEqual([again.chat.takeover.failure, again.chat.takeover.reason], ["exit", "the terminal is blocked"]);
  assert.deepEqual(hcRuns(blocked), []);
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
});

test("a takeover copy that closes while Claude Code exits in the terminal writes no start offer and no hosted record, parks nothing and shows no notice", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls) });
  await until(() => exitSends(calls).length === 1);
  await copies.chat.close();
  await until(() => sessionsCalls(calls).length === 1);
  await settle();
  assert.deepEqual([store["agent-chat.start"], store["agent-chat.hosted"]], [undefined, undefined]);
  assert.deepEqual(commands, handedOver(copies));
  assert.deepEqual([hcRuns(calls), notes], [[], []]);
});

test("Chat on a terminal the switch made closes it once the chat attaches: through Herdr's pane close, else hc kill on its machine, and parks it only when both fail", async (t) => {
  for (const [closes, killed] of [[true, null], [false, 0], [false, 1]]) {
    const calls = continueMachine(t, { record: {}, core: { t1: { address: "t1", state: "live", labels: { "agent-chat.terminal": CONTINUE_ID } } } });
    const copies = await takeoverFrom(TAKE_LOCAL, { setup: () => {
      const run = globalThis.host.run;
      globalThis.host.run = (name, args) => {
        if (name === "pane.close" && args.pane === "p1" && !closes) throw new Error("pane busy");
        return run(name, args);
      };
      const hc = globalThis.host.hc;
      globalThis.host.hc = async (args) => {
        if (args[0] !== "kill") return hc(args);
        calls.push(["hc", args]);
        return { code: killed, stdout: "{}", stderr: "" };
      };
    } });
    await until(() => copies.chat.chat?.attached && !copies.chat.takeover);
    await settle();
    const tail = closes ? [["pane.close", { pane: "p1" }]] : killed === 0 ? [] : [["terminal.park", { terminal: "t1" }]];
    assert.deepEqual(commands, [...handedOver(copies), ...tail], `${closes} ${killed}`);
    assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), closes ? [] : [killArgs("t1")]);
    assert.deepEqual(store["agent-chat.taking"], {});
  }
});

test("a takeover whose install runs past the switch run keeps its terminal's taking mark fresh, so a second Chat there still starts nothing", async (t) => {
  const calls = continueMachine(t, { record: {} });
  let release;
  const exec = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => (args[1] === "version" && !release ? new Promise((resolve) => (release = () => resolve(exec(command, args, options)))) : exec(command, args, options));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => release);
  for (let waited = 0; waited <= SWITCHING_MS; waited += 10000) {
    t.mock.timers.tick(10000);
    await new Promise((r) => setTimeout(r, 150));
  }
  const { chatInPlace } = await import("../mods/agent-chat-pane/main.js");
  await chatInPlace({ pane: TAKE_LOCAL.pane, terminal: TAKE_LOCAL.terminal, tab: TAKE_LOCAL.tab, cwd: TAKE_LOCAL.cwd }, context());
  assert.deepEqual(commands, handedOver(copies));
  assert.deepEqual(store["agent-chat.takeover"], {});
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "info");
  assert.deepEqual(hcRuns(calls), []);
  release();
  t.mock.timers.reset();
  await until(() => copies.chat.chat?.attached);
});

test("Chat on a terminal beside other panes zooms nothing, so they stay in view, and Back to terminal swaps and closes with no zoom", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "run" ? (calls.push(["hc", args]), { code: 1, stdout: "", stderr: "hc refused" }) : hc(args));
  const copies = await takeoverFrom(TAKE_LOCAL, { setup: () => {
    livePanes = [...livePanes, { pane: "p9", terminal: "t9", tab: "tab1" }];
  } });
  assert.deepEqual(commands, [
    ["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { takeover: copies.token } }],
    ["pane.swap", { pane: copies.pane, target: "p1" }],
  ]);
  await until(() => copies.chat.chat?.failure);
  await backed(copies);
  assert.deepEqual(commands.slice(2), [["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.ok(livePanes.every((p) => !p.zoomed));
});

test("a chat that fails to start keeps the terminal unparked, and Back to terminal puts it back; a swap Herdr refuses keeps both panes and says why", async (t) => {
  const calls = continueMachine(t, { record: {} });
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "run" ? (calls.push(["hc", args]), { code: 1, stdout: "", stderr: "hc refused" }) : hc(args));
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.chat?.failure);
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    if (name === "pane.swap") throw new Error("not in the same tab");
    return run(name, args);
  };
  await backed(copies);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /not in the same tab/);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }]], "the zoom moves to the terminal, so it is in view beside the chat");
  assert.deepEqual(Object.keys(store["agent-chat.taking"]), ["t1"]);
  globalThis.host.run = run;
  await backed(copies);
  assert.deepEqual(commands.slice(4), [["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a takeover whose started host ends before its first state offers Back to terminal and stops refreshing the terminal's taking mark", async (t) => {
  const calls = continueMachine(t, { remote: true, sessions: () => [continueEntry(PICKED_ID)], core: { "vps/t7": { address: "vps/t7", state: "live", labels: { "agent-chat.terminal": PICKED_ID } } } });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const copies = await takeoverFrom(TAKE_REMOTE, { setup: () => {
    let tails = null;
    const hc = globalThis.host.hc;
    globalThis.host.hc = async (args) => {
      if (args[0] === "run") tails = 0;
      return hc(args);
    };
    const exec = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => (args[1] === "tail" && tails !== null && (tails += 1) > 1 ? { code: 3, stdout: JSON.stringify({ error: "no-host" }), stderr: "" } : exec(command, args, options));
  } });
  await until(() => copies.chat.chat?.end);
  assert.equal(copies.chat.chat.end.kind, "missing");
  assert.equal(copies.chat.chat.attached, false);
  assert.equal(hcRuns(calls).length, 1);
  const marked = store["agent-chat.taking"]["vps/t7"];
  assert.ok(Number.isFinite(marked));
  t.mock.timers.tick(11000);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(store["agent-chat.taking"]["vps/t7"], marked);
  t.mock.timers.reset();
  draw(copies.chat);
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"));
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies, TAKE_REMOTE), ["pane.zoom", { pane: "vps/p3" }], ["pane.swap", { pane: copies.pane, target: "vps/p3" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a park Herdr refuses keeps the terminal and the attached chat and shows Herdr's reason", async (t) => {
  continueMachine(t, { record: {} });
  const copies = await takeoverFrom(TAKE_LOCAL, { setup: () => {
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name === "terminal.park") throw new Error("terminal busy");
      return run(name, args);
    };
  } });
  await until(() => notes.length === 1);
  assert.match(notes[0].body, /terminal busy/);
  assert.ok(copies.chat.chat.attached);
  assert.deepEqual(commands, handedOver(copies));
});

test("a takeover pane that gets no hand-off says so and offers no action, and a restored pane whose token the hosted record names reopens its chat with no exit and no start", async (t) => {
  const calls = continueMachine(t, { record: {} });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  liveSpaces = chatSpaces();
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat-lost", terminal: null, mod: "agent-chat", tab: "tab1" }];
  const { view } = await open({ takeover: CONTINUE_ID });
  t.mock.timers.tick(11000);
  await until(() => view.takeover.failure);
  t.mock.timers.reset();
  assert.equal(view.takeover.failure, "lost");
  draw(view);
  assert.ok(!globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"));
  hostContinues(PICKED_ID, RESUME_CWD);
  store["agent-chat.hosted"] = { "chat-lost": { session: PICKED_ID, machine: null, takeover: CONTINUE_ID } };
  commands = [];
  const { view: restored } = await open({ takeover: CONTINUE_ID });
  await until(() => restored.chat?.attached);
  assert.equal(restored.takeover, null);
  assert.deepEqual([hcRuns(calls), exitSends(calls), commands], [[], [], []]);
});

test("the palette's Agent chat records its new pane as a hosted chat pane with its session and machine", async () => {
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.deepEqual(store["agent-chat.hosted"], { [`chat-new-${paneCount}`]: { session: split.props.session, machine: null } });
  const remote = await launchFrom({ space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: null });
  assert.deepEqual(store["agent-chat.hosted"][`chat-new-${paneCount}`], { session: remote.props.session, machine: "vps" });
});

test("Terminal on a running chat whose session has no transcript yet lists the sessions before the stop, and puts a terminal with a fresh claude in the session's folder in the chat's place", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  const stopsAtList = [];
  switchMachine(calls, listening, {
    sessions: () => {
      stopsAtList.push(controlFiles("stop").length);
      return [];
    },
  });
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  assert.deepEqual(stopsAtList, [0], "the list ran once, before the stop");
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(labels(calls), [labelArgs("t77", SESSION_ID)]);
  assert.deepEqual(commands, [
    ["pane.split", splitArgs({ id: SESSION_ID, resume: false, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-new" }],
    ["pane.close", { pane: SWITCH_PANE }],
  ]);
  assert.equal(commands[0][1].argv[2], claudeLine(null));
  assert.deepEqual(notes, []);
});

test("Terminal on a running chat whose sessions list fails sends no stop, so the host keeps running and the chat stays", async () => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (args[1] === "sessions" ? { code: 1, stdout: "", stderr: "no node" } : exec(command, args, options));
  ask(listening);
  await until(() => notes.length === 1);
  await settle();
  assert.equal(notes[0].level, "error");
  assert.deepEqual(controlFiles("stop"), []);
  assert.deepEqual(commands, []);
  assert.equal(view.chat.end, null);
  assert.equal(view.switching, false);
});

const NEW_CHAT_PANE = "chat-fresh";

function newChatMachine(livePane = SWITCH_PANE) {
  livePanes = [{ pane: livePane, terminal: null, mod: "agent-chat", tab: "tab1" }];
  liveSpaces = chatSpaces();
  store["agent-chat.hosted"] = { [livePane]: { session: SESSION_ID, machine: null } };
  commands = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "pane.split" && args.mod === "agent-chat") livePanes = [...livePanes, { pane: NEW_CHAT_PANE, terminal: null, mod: "agent-chat", tab: "tab1" }];
    if (name === "pane.close") livePanes = livePanes.filter((p) => p.pane !== args.pane);
    return null;
  };
}

test("an Ended bar for session-not-found offers New chat and no Resume, and New chat starts a fresh session in the same folder and machine through the launcher's start, in this chat's place, carrying the unsent messages and the draft", async () => {
  const { view, cx } = await endedPane([exitOf("session-not-found", [UNSENT_ITEM])], { at: 1, code: 6, reason: "session-not-found", unsent: [UNSENT_ITEM] });
  typeIn("My draft.", cx);
  draw(view);
  assert.ok(hasId("chat-new") && !hasId("chat-resume"));
  newChatMachine();
  clickOn("chat-new", cx);
  await until(() => commands.some(([name]) => name === "pane.close"));
  const [[, split]] = commands;
  const session = split.props.session;
  assert.match(session, UUID);
  assert.notEqual(session, SESSION_ID);
  assert.deepEqual(commands, [
    ["pane.split", { direction: "right", pane: SWITCH_PANE, mod: "agent-chat", props: { session, machine: null } }],
    ["pane.swap", { pane: NEW_CHAT_PANE, target: SWITCH_PANE }],
    ["pane.close", { pane: SWITCH_PANE }],
  ]);
  assert.deepEqual(Object.keys(store["agent-chat.start"]), [session]);
  assert.equal(store["agent-chat.start"][session].folder, RESUME_CWD);
  assert.equal(store["agent-chat.start"][session].resume, undefined);
  assert.deepEqual(store["agent-chat.hosted"][NEW_CHAT_PANE], { session, machine: null });
  assert.equal(globalThis.localStorage.getItem(draftKey(session)), "Then run the tests.\n\nMy draft.");
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(filesKey(session))), ["/work/a.md"]);
  assert.deepEqual(notes, []);
});

test("an Ended bar for another reason offers no New chat, and New chat does nothing there", async () => {
  const { view, cx } = await endedPane([exitOf("stopped")], { at: 1, code: 0, reason: "stopped", unsent: [] });
  assert.ok(hasId("chat-resume") && !hasId("chat-new"));
  newChatMachine();
  view.newChat(cx);
  await settle();
  assert.deepEqual(commands, []);
});

test("New chat with no pane Herdr can name for the chat, or a split Herdr refuses, starts nothing, leaves no offer behind and says why", async () => {
  const { view, cx } = await endedPane([exitOf("session-not-found")], { at: 1, code: 6, reason: "session-not-found", unsent: [] });
  newChatMachine();
  store["agent-chat.hosted"] = {};
  view.newChat(cx);
  await settle();
  assert.deepEqual(commands, []);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  notes = [];
  newChatMachine();
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    if (name === "pane.split") throw new Error("layout unavailable");
    return run(name, args);
  };
  view.newChat(cx);
  await until(() => notes.length === 1);
  assert.match(notes[0].body, /layout unavailable/);
  assert.deepEqual(store["agent-chat.start"], {});
  assert.equal(view.chat.fresh, false);
  assert.deepEqual([...saved.keys()].filter((key) => key.startsWith("agent-chat.draft.") && !key.endsWith(SESSION_ID)), []);
});

test("New chat on a remote session's ended chat starts the fresh session on that machine, in the folder the host's state named", async () => {
  const { view, cx } = await remotePane({ state: { cwd: "/home/me/site" } });
  await until(() => view.chat.folder === "/home/me/site");
  view.chat.end = { kind: "ended", reason: "session-not-found", unsent: [] };
  newChatMachine(`vps/${SWITCH_PANE}`);
  store["agent-chat.hosted"] = { [`vps/${SWITCH_PANE}`]: { session: SESSION_ID, machine: "vps" } };
  view.newChat(cx);
  await until(() => commands.some(([name]) => name === "pane.close"));
  const session = commands[0][1].props.session;
  assert.deepEqual(commands[0], ["pane.split", { direction: "right", pane: `vps/${SWITCH_PANE}`, mod: "agent-chat", props: { session, machine: "vps" } }]);
  assert.equal(store["agent-chat.start"][session].folder, "/home/me/site");
});

const STOPPED = { at: 1, code: 0, reason: "stopped", unsent: [] };

test("while a switch to a terminal runs, the chat pane shows its progress in place of the composer and the Ended bar, and the composer or the Ended bar is back once it fails", async (t) => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  draw(view);
  assert.ok(hasId("chat-switching") && !hasId("chat-composer"));
  t.mock.timers.tick(31000);
  await until(() => !view.switching);
  t.mock.timers.reset();
  draw(view);
  assert.ok(!hasId("chat-switching") && hasId("chat-composer"));
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => view.chat.end);
  switchMachine(calls, listening, { shows: false });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  ask(listening);
  await until(() => splits().length === 1);
  draw(view);
  assert.ok(hasId("chat-switching") && !hasId("chat-ended") && !hasId("chat-resume"));
  t.mock.timers.tick(11000);
  await until(() => !view.switching);
  t.mock.timers.reset();
  draw(view);
  assert.ok(!hasId("chat-switching") && hasId("chat-ended") && hasId("chat-resume"));
});

test("Resume starts nothing while a switch of the session runs, and says why", async (t) => {
  const listening = listen();
  const { view, cx, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => view.chat.end);
  switchMachine(calls, listening, { shows: false });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  ask(listening);
  await until(() => splits().length === 1);
  assert.ok(view.switching && view.chat.end);
  view.resume(cx);
  await settle();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "info");
  assert.deepEqual(hcRuns(calls), []);
  assert.ok(!view.chat.resume?.busy);
  t.mock.timers.tick(11000);
  await until(() => !view.switching);
  t.mock.timers.reset();
  assert.deepEqual(hcRuns(calls), []);
});

test("after a close of the chat Herdr refuses, the switch's terminal keeps the session, so Resume, New chat and a second switch start nothing while it lives", async () => {
  const listening = listen();
  const { view, cx, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    if (name === "pane.close" && args.pane === SWITCH_PANE) {
      commands.push([name, args]);
      throw new Error("not in the same tab");
    }
    return run(name, args);
  };
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => notes.length === 1);
  assert.match(notes[0].body, /not in the same tab/);
  notes = [];
  commands = [];
  view.resume(cx);
  view.chat.end = { kind: "ended", reason: "session-not-found", unsent: [] };
  view.newChat(cx);
  view.chat.end = { kind: "ended", reason: "stopped", unsent: [] };
  ask(listening);
  await settle();
  assert.equal(notes.length, 3);
  assert.ok(notes.slice(0, 2).every((note) => note.level === "info" && note.body.includes("t77")));
  assert.match(notes[2].body, /t77/);
  assert.deepEqual([hcRuns(calls), commands, splits()], [[], [], []]);
  assert.equal(view.chat.fresh, undefined);
});

test("a terminal that Chat parked holds the session only while Claude Code runs in it: after Terminal and Chat with park, Resume and Terminal again each go ahead", async () => {
  const refusesClose = () => {
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name === "pane.close" && args.pane === "term-new") throw new Error("pane busy");
      return run(name, args);
    };
  };
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  let runs = 1;
  resuming(calls, { run: () => {
    hostResumes([historyPrompt(1), sdkReply(1)], (runs += 1));
    return { code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" };
  } });
  const terminal = (address) => live.find((entry) => entry.address === address);
  const inner = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] === "label") {
      const [key, value] = args[3].split("=");
      live = live.map((entry) => (entry.address === args[2] ? { ...entry, labels: { [key]: value } } : entry));
    }
    if (args[0] === "get" && terminal(args[2])) {
      calls.push(["hc", args]);
      return { code: 0, stdout: JSON.stringify({ address: args[2], state: "live", pid: 10, foreground: { pid: 11, name: "zsh", argv: ["/bin/zsh"] }, labels: terminal(args[2]).labels ?? {} }), stderr: "" };
    }
    if (args[0] === "send") {
      calls.push(["hc", args]);
      const address = args[args.indexOf("--") - 1];
      setTimeout(() => (live = live.map((entry) => (entry.address === address ? { ...entry, status: null, report: null, program: SHELL_PROGRAM } : entry))), 20);
      return { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
    }
    return inner(args);
  };
  ask(listening);
  await until(() => controlFiles("stop").length === 1);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(terminal("t77").labels, { "agent-chat.terminal": SESSION_ID });
  assert.equal(terminal("t77").argv[5], SESSION_ID);
  await view.close();

  const switched = live;
  const copies = await takeoverFrom({ tab: "tab1", pane: "term-new", terminal: "t77", cwd: "/work/demo", machine: null }, { setup: () => {
    live = switched;
    refusesClose();
  } });
  await until(() => copies.chat.chat?.attached && commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(exitSends(calls), [typedExit("t77")]);
  assert.deepEqual(commands.at(-1), ["terminal.park", { terminal: "t77" }], "a made terminal that Herdr will not close and hc cannot kill is parked");
  assert.ok(calls.some(([kind, args]) => kind === "hc" && args[0] === "kill" && args[2] === "t77"));
  assert.deepEqual([terminal("t77").state, terminal("t77").program, terminal("t77").labels], ["live", SHELL_PROGRAM, { "agent-chat.terminal": SESSION_ID }]);
  assert.equal(hcRuns(calls).length, 1);

  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await copies.chat.source.tick();
  await until(() => copies.chat.chat.end);
  copies.chat.resume(context());
  await until(() => hcRuns(calls).length === 2 && copies.chat.chat.attached && !copies.chat.chat.end);

  commands = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "pane.split") {
      livePanes = [...livePanes, { pane: "term-2", terminal: "t78", tab: "tab1" }];
      live = [...live, { ...claudeRunning("t78"), argv: args.argv }];
    }
    if (name === "pane.close") livePanes = livePanes.filter((p) => p.pane !== args.pane);
    return null;
  };
  store["agent-chat.switch"] = { [copies.pane]: { session: SESSION_ID, at: Date.now() } };
  copies.chat.switchAsked(context());
  await until(() => controlFiles("stop").length === 2);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await copies.chat.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(commands, [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: copies.pane, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-2" }],
    ["pane.close", { pane: copies.pane }],
  ]);
  assert.deepEqual(terminal("t78").labels, { "agent-chat.terminal": SESSION_ID });
  assert.deepEqual(notes, []);
});

test("two chat panes on one session: a switch request for pane B is taken only by the copy in pane B", async () => {
  const listening = listen();
  const { view: a, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  const { view: b } = await open({ session: SESSION_ID, machine: null, pane: "chat-b" });
  await until(() => seen(b).includes("Host reply 1"));
  switchMachine(calls, listening);
  livePanes = [...livePanes, { pane: "chat-b", terminal: null, mod: "agent-chat", tab: "tab1" }];
  store["agent-chat.switch"] = { "chat-b": { session: SESSION_ID, at: Date.now() } };
  globalThis.shownProps = { session: SESSION_ID, machine: null, pane: SWITCH_PANE };
  a.switchAsked(context());
  assert.ok(!a.switching);
  assert.deepEqual(Object.keys(store["agent-chat.switch"]), ["chat-b"]);
  globalThis.shownProps = { session: SESSION_ID, machine: null, pane: "chat-b" };
  b.switchAsked(context());
  assert.ok(b.switching);
  assert.deepEqual(store["agent-chat.switch"], {});
  await until(() => controlFiles("stop").length === 1);
});

test("New chat holds the carried draft in exactly one new chat: a refused split clears it and allows another try, a refused swap or close keeps the new chat and refuses a second New chat, and the ended chat keeps its own draft", async () => {
  const { view, cx } = await endedPane([exitOf("session-not-found", [UNSENT_ITEM])], { at: 1, code: 6, reason: "session-not-found", unsent: [UNSENT_ITEM] });
  typeIn("My draft.", cx);
  const drafts = () => [...saved.keys()].filter((key) => key.startsWith("agent-chat.draft.") && !key.endsWith(SESSION_ID) && globalThis.localStorage.getItem(key));
  const own = () => globalThis.localStorage.getItem(draftKey(SESSION_ID));
  const ownBefore = own();
  newChatMachine();
  const run = globalThis.host.run;
  const refusing = (refused) => (name, args) => {
    if (name === refused) {
      commands.push([name, args]);
      throw new Error(`${refused} refused`);
    }
    return run(name, args);
  };
  globalThis.host.run = refusing("pane.split");
  view.newChat(cx);
  await until(() => notes.length === 1);
  assert.deepEqual([drafts(), view.chat.fresh], [[], false]);
  for (const refused of ["pane.swap", "pane.close"]) {
    notes = [];
    newChatMachine();
    view.chat.fresh = false;
    globalThis.host.run = refusing(refused);
    view.newChat(cx);
    await until(() => notes.length === 1);
    assert.match(notes[0].body, new RegExp(`${refused} refused`));
    assert.equal(view.chat.fresh, true, refused);
    const session = splits()[0].props.session;
    assert.equal(globalThis.localStorage.getItem(draftKey(session)), "Then run the tests.\n\nMy draft.", refused);
    assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(filesKey(session))), ["/work/a.md"], refused);
    const before = commands.length;
    view.newChat(cx);
    await settle();
    assert.equal(commands.length, before, `a second New chat after a refused ${refused} starts nothing`);
  }
  assert.equal(own(), ownBefore, "the ended chat keeps its own draft");
  assert.equal(view.box.value(), "My draft.");
});
