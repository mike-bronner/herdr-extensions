import { after, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { copyFileSync, existsSync, lstatSync, readlinkSync, symlinkSync, utimesSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { SHOWN_RULES } from "../mods/agent-chat/approval.js";
import { MEASURE_WAIT_MS, SLIDE_MS } from "../mods/agent-chat/card.js";
import { TURN_STEP_MS } from "../mods/agent-chat/continue.js";

const element = `
const make = () => {
  let id = null;
  let ink;
  const calls = [];
  const plain = [];
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      if (k === "__id") return id;
      if (k === "__calls") return calls;
      if (k === "__plain") return plain;
      return (...args) => {
        calls.push(k);
        if (k === "child" || k === "children") for (const kid of k === "child" ? [args[0]] : args[0]) if (typeof kid === "function" && kid.__id) globalThis.tree.push([id, kid.__id]);
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push(String(args[0]));
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.texts?.push([id, String(args[0])]);
        if (k === "text_color") ink = args[0];
        if (k === "child" && typeof args[0] === "string") globalThis.inked?.push([args[0], ink]);
        if (k === "child" && typeof args[0] === "string" && ink === undefined) plain.push(args[0]);
        if (k === "child" && typeof args[0] === "function" && ink !== undefined) for (const text of args[0].__plain ?? []) globalThis.inked?.push([text, ink]);
        if (k === "frames") globalThis.drawn.push("spinner");
        if (k === "frames") globalThis.frames?.push([id, ...args]);
        if (k === "bg") globalThis.paints?.push([id, args[0]]);
        if (["flex_none", "flex_shrink", "flex_1", "min_h", "max_h", "max_h_2_3", "overflow_y_scrollbar", "overflow_y_scroll", "relative", "absolute", "inset_0", "h", "w", "left", "top", "bottom", "size_full", "overflow_hidden", "pl", "pt", "pb", "max_w", "size", "truncate", "rounded", "rounded_t", "rounded_b", "border_t", "border_b", "mt", "mb", "transition"].includes(k)) globalThis.styles.push([id, k, ...args]);
        if (k === "key_context" || k === "font_family" || k === "tooltip" || k === "accessibility_label" || k === "disabled") globalThis.styles.push([id, k, ...args]);
        if (String(id).startsWith("chat-compose-") && ["p", "right", "text_size", "line_height"].includes(k)) globalThis.styles.push([id, k, ...args]);
        if (k === "on_click" || k === "on_hover" || k === "on_key_down" || k === "on_key_up" || k === "on_modifiers_changed" || k === "on_window_mouse_up" || k === "on_mouse_down" || k === "on_scroll_wheel" || k === "on_drop" || k === "on_action" || k === "on_size_change" || k === "on_window_mouse_move") globalThis.handlers.push([k, args[args.length - 1], id, args[0]]);
        if (k === "child" && typeof args[0] === "function" && args[0].__id) globalThis.boxes?.push([args[0].__id, [...calls], [...args[0].__calls]]);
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
    export const Textarea = { new: (state) => { globalThis.textareas.push(state); const el = make(); globalThis.textareaEls.push([state, el]); return el; } };
    export const TextareaState = { new: (options) => globalThis.host.textarea(options) };
    export const ScrollHandle = { new: () => globalThis.scroll };
    export const Scrollbar = { vertical: (name) => { const el = make(); el.id("scrollbar:" + name); return el; } };
    const LITERAL = /^(error|failure|pair|plain|card|asked)-md-|^chat-(composer-note|ended-(reason|note))-md$/;
    const readable = (text) => text.replace(/\\\\([!-/:-@[-\`{-~\\n])|&#32;|&#9;/g, (whole, mark) => mark ?? (whole === "&#9;" ? "\\t" : " "));
    export const TextView = { markdown: (id, text) => { globalThis.markdown.push([id, text]); const el = make(); if (LITERAL.test(id)) el.child(readable(text)); return el; } };`,
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "focused", "hc", "home", "layout", "machines", "nextCommand", "notify", "openOverlay", "panes", "pickFiles", "playSound", "props", "readTextFile", "run", "setShared", "settings", "shared", "spaces", "terminals", "theme", "watchFolder", "window", "writeTextFile"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
  websocket: `export const WebSocket = { connect: (...a) => (globalThis.host?.connect ? globalThis.host.connect(...a) : Promise.reject(new Error("no socket in this test"))) };`,
  "fs/promises": `export { writeFile } from "node:fs/promises"; import { access, mkdir as nodeMkdir, readFile as nodeReadFile, readdir as nodeReaddir, unlink as nodeUnlink } from "node:fs/promises";
    export const exists = (path) => access(path).then(() => true, () => false);
    export const readFile = async (path, ...rest) => { const text = await nodeReadFile(globalThis.mapPath ? globalThis.mapPath(path) : path, ...rest); await globalThis.readHold?.(path); return text; };
    export const readdir = async (path, ...rest) => { globalThis.listed?.push(path); await globalThis.readHold?.(path); return nodeReaddir(path, ...rest); };
    export const unlink = async (path) => { await globalThis.unlinkHold?.(path); return nodeUnlink(path); };
    export const mkdir = async (path, ...rest) => { globalThis.madeDirs?.push(path); await globalThis.mkdirHold?.(path); return nodeMkdir(path, ...rest); };`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: AgentChat } = await import("../mods/agent-chat/main.js");
const { ANSWER_WAIT_MS } = await import("../mods/agent-chat/requests.js");
const copyOf = async (name) => (await import(`../mods/agent-chat/main.js?copy=${name}`)).default;
const { START_KEY, START_MS, startingText } = await import("../mods/agent-chat/launch.js");
const { stops } = await import("../mods/agent-chat/card.js");
const { PREVIEWS, THUMB, WINDOW, costText, fills, indexOf, palette, windowStart } = await import("../mods/agent-chat/panel.js");
const { WINDOW_ROWS } = await import("../mods/agent-chat/transcript.js");
const { FOLDER, KEEP_DAYS, createPreviews } = await import("../mods/agent-chat/preview.js");
const { BEAT_MS, LOST_MS, READ_LIMIT_MS, WATCH_MS } = await import("../mods/agent-chat/source.js");
const { EXIT_WAIT_MS, accountsArgs, transcriptArgs } = await import("../mods/agent-chat/continue.js");
const { DRAFTS_KEY } = await import("../mods/agent-chat/open.js");
const { sessionHeading } = await import("../mods/agent-chat/tasks.js");
const { HELD_WAIT_MS, HOSTED_KEY, RESUME_KEY, SWITCHING_MS, SWITCH_MS, TAKING_LINGER_MS, backText, strandedText, claudeLine, killArgs, labelArgs, splitArgs, withHosted } = await import("../mods/agent-chat/switch.js");
const { draftKey } = await import("../mods/agent-chat/composer.js");
const { NEW_DRAFT_KEY, OPEN_OVERLAY, PROJECTS_KEY, REFRESH_OVERLAY, listNote } = await import("../mods/agent-chat/newchat.js");
const { filesKey } = await import("../mods/agent-chat/attach.js");
const { REFRESH_MS, lostNote } = await import("../mods/agent-chat/keep.js");
const { ATTACH_BYTES, RECHECK_MS, STALE_MS, TAIL_TIMEOUT_MS } = await import("../mods/agent-chat/source.js");
const { LEAD_ID, STEP_LENGTH, cleanStep, crewHeading, stepOf } = await import("../mods/agent-chat/doing.js");
const { modeLabel } = await import("../mods/agent-chat/controls.js");
const { EMPTY_KEY, ORPHAN_MS, SWEEP_MS } = await import("../mods/agent-chat/sweep.js");
const { PUMP_MS } = await import("../mods/agent-chat/pump.js");
const pumps = new Set();

const everBound = [];
const views = [];
const made = new Map();
const clock = performance.now.bind(performance);
let saved, store, h, commands, notes, closed, live, watches, focusedNow, scrolled, livePanes, liveSpaces, shownWindow, writes, sounds, liveAgents, bindRefusal;

after(() => assert.deepEqual([...made].filter(([dir]) => existsSync(dir)).map(([, name]) => name), [], "no test leaves its temp folder behind"));

beforeEach((t) => {
  h = mkdtempSync(join(tmpdir(), "agent-chat-main-"));
  t.after(async () => {
    for (const view of views.splice(0)) {
      await view.close().catch(() => {});
      await view.noting;
    }
    for (const pump of pumps) clearInterval(pump);
    pumps.clear();
    rmSync(h, { recursive: true, force: true, maxRetries: 5 });
  });
  made.set(h, t.name);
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
  globalThis.textareaEls = [];
  globalThis.reported = [];
  globalThis.usedReleased = [];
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
  globalThis.mkdirHold = undefined;
  globalThis.listed = [];
  globalThis.madeDirs = [];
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
    machines: () => [{ name: null, layout: "ready" }],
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
      const state = { options, text: options?.value ?? "", focused: 0, blurred: 0, handlers: {}, released: false,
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
      const state = { options, text: options?.value ?? "", range: null, rows: null, wrap: true, focused: 0, blurred: 0, moves: [], handlers: {}, released: false,
        on(event, fn) { this.handlers[event] = fn; return true; },
        value() { return this.text; },
        set_value(text) { this.text = text; this.range = null; },
        selected_range() { return this.range ?? { start: this.text.length, end: this.text.length }; },
        set_selected_range(range) { this.range = range; },
        replace(text) { const { start, end } = this.selected_range(); this.text = this.text.slice(0, start) + text + this.text.slice(end); this.range = { start: start + text.length, end: start + text.length }; },
        set_auto_grow(min, max) { this.rows = [min, max]; },
        set_soft_wrap(wrap) { this.wrap = wrap; },
        focus() { this.focused += 1; },
        blur() { this.blurred += 1; },
        release() { this.released = true; return true; } };
      const live = new Set(["value", "set_value", "selected_range", "set_selected_range", "replace", "set_auto_grow", "set_soft_wrap", "focus", "blur", "release"]);
      const guarded = new Proxy(state, { get: (target, key) => (live.has(key) && target.released ? () => { globalThis.usedReleased.push(String(key)); throw new Error(`textarea ${String(key)} after release`); } : target[key]) });
      globalThis.box = guarded;
      return guarded;
    },
  };
});

function context() {
  const cx = { tasks: [], timers: {}, notified: 0, stopped: 0, propagated: 0, propagate() { cx.propagated += 1; }, bind_keys(list) { if (bindRefusal) throw bindRefusal; everBound.push(list); return list.length; }, notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, focus_handle: () => ({ focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } }), sleep: (ms = 0) => new Promise((r) => { const at = setTimeout(r, ms); if (ms >= 5000) at.unref(); }), timer: { every: (ms, fn) => { cx.timers[ms] = fn; if (ms !== PUMP_MS) return void (cx.tick = fn); const pump = setInterval(() => fn(cx), ms); pumps.add(pump); return { cancel: () => { clearInterval(pump); cx.pumpCancelled = true; } }; }, after: (ms, fn) => { cx.later = fn; } }, spawn(body) { const p = Promise.resolve().then(() => body(cx)); cx.tasks.push(p); return p; } };
  return cx;
}

let strictCalls = null;

function strictContext() {
  const harness = hostCalls(strictCalls);
  harness.strict();
  harness.root.within = harness.call;
  return harness.root;
}

const enter = (cx, fn) => (cx.within ? cx.within(fn)() : fn());

function strictly(t) {
  strictCalls = [];
  t.after(() => {
    strictCalls = null;
  });
  return strictCalls;
}

function strictClick(id) {
  const cx = strictContext();
  enter(cx, () => clickOn(id, cx));
}

function herdrContext() {
  if (strictCalls) return strictContext();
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

async function open(props, Chat = AgentChat) {
  globalThis.shownProps = props;
  const view = new Chat();
  views.push(view);
  const cx = strictCalls ? strictContext() : context();
  enter(cx, () => view.init(props, cx));
  if (props?.overlay) await Promise.all(cx.tasks);
  await settle();
  return { view, cx };
}

function draw(view) {
  globalThis.drawn = [];
  globalThis.texts = [];
  globalThis.frames = [];
  globalThis.paints = [];
  globalThis.inked = [];
  globalThis.boxes = [];
  globalThis.handlers = [];
  globalThis.markdown = [];
  globalThis.styles = [];
  globalThis.tree = [];
  view.render(context());
  return globalThis.drawn.join("\n");
}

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

const folderOf = (space) => (space?.folder?.startsWith("~/") ? `/home/me${space.folder.slice(1)}` : space?.folder ?? null);

async function newChatFrom(target, list = chatSpaces(), setup = null) {
  liveSpaces = list;
  focusedNow = target;
  commands = [];
  const space = list.find((item) => item.id === target.space);
  const terminal = target.terminal ?? (space?.machine ? `${space.machine}/t1` : "t1");
  const request = { terminal, pane: target.pane, space: target.space, cwd: target.cwd ?? folderOf(space) };
  const { appHome, exec, hc } = globalThis.host;
  globalThis.host.appHome = () => chatApp;
  globalThis.host.hc = async (args) => (args[0] === "get" && args[2] === terminal ? { code: 0, stdout: JSON.stringify({ address: terminal, state: "live", foreground: { argv: ["/bin/zsh", "-l"], name: "zsh" } }), stderr: "" } : hc(args));
  globalThis.host.exec = async (command, args, options) => {
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[0] === "-e") return record && args[2] === String(record.pid) ? { code: 0, stdout: JSON.stringify({ dir: "/Users/me/.claude-work", record }), stderr: "" } : { code: 1, stdout: "", stderr: "ENOENT" };
    if (args[1] === "sessions") return { code: 0, stdout: JSON.stringify({ sessions: [] }), stderr: "" };
    return exec(command, args, options);
  };
  setup?.();
  try {
    await open({ overlay: "ov-1", continue: request }, await copyOf(`new-chat-${(paneCount += 1)}`));
  } finally {
    Object.assign(globalThis.host, { appHome, exec, hc });
  }
  return commands.find(([name]) => name === "pane.split")?.[1] ?? null;
}

async function launchFrom(target, list = chatSpaces(), makes = true) {
  return newChatFrom(target, list, () => {
    globalThis.host.run = (name, args) => {
      commands.push([name, args]);
      if (makes && name === "pane.split" && args.mod === "agent-chat") livePanes = [...livePanes, { pane: `chat-new-${(paneCount += 1)}`, terminal: null, mod: "agent-chat", tab: "tab1" }];
    };
  });
}

const seen = (view) => [draw(view), ...globalThis.markdown.map(([, md]) => md)].join("\n");
const versionCalls = (calls, machine = null) => calls.filter(([kind, , args, options]) => kind === "exec" && args[1] === "version" && options?.on === machine);

test("Continue in chat on a terminal whose folder has no session starts a new chat beside the terminal with no list: a new lowercase session id, the space's machine, and a fresh start in the terminal's folder", async () => {
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/work/elsewhere" });
  assert.deepEqual(closed, ["ov-1"]);
  assert.match(split.props.session, UUID);
  assert.deepEqual({ ...split, props: { ...split.props, session: "id" } }, { direction: "right", pane: "p1", mod: "agent-chat", props: { session: "id", machine: null } });
  assert.deepEqual(store[START_KEY][split.props.session], { folder: "/work/elsewhere", at: store[START_KEY][split.props.session].at });
  const again = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.notEqual(again.props.session, split.props.session);
  const remote = await launchFrom({ space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: "vps/t7", cwd: "/home/me/site" });
  assert.equal(remote.props.machine, "vps");
  assert.equal(remote.pane, "vps/p3");
  assert.deepEqual(store[START_KEY][remote.props.session], { folder: "/home/me/site", at: store[START_KEY][remote.props.session].at });
  assert.deepEqual(notes, []);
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

async function openFrom(request, { list = chatSpaces(), focus = null, makes = true, tabs = true } = {}) {
  liveSpaces = list;
  focusedNow = focus;
  commands = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "space.new") liveSpaces = [...liveSpaces, { id: args.machine ? `${args.machine}/s8` : "s8", machine: args.machine || null, folder: args.folder, tabs: [{ id: args.machine ? `${args.machine}/tab8` : "tab8" }] }];
    if (tabs && name === "tab.new") liveSpaces = liveSpaces.map((space) => (space.id === args.space ? { ...space, tabs: [...(space.tabs ?? []), { id: "new-tab" }] } : space));
    if (makes && name === "tab.new" && args.mod === "agent-chat") livePanes = [...livePanes, { pane: `chat-tab-${(paneCount += 1)}`, terminal: null, mod: "agent-chat", tab: "new-tab" }];
    return null;
  };
  await open({ overlay: "ov-open", open: request }, await copyOf(`open-${(paneCount += 1)}`));
  return commands.find(([name]) => name === "tab.new")?.[1] ?? null;
}

test("the open launcher opens a new tab in the given space whose only pane is a new chat, which starts a fresh host in the space's folder, and then closes itself", async () => {
  const calls = chatMachine({ messages: [sdkReply(1)] });
  const tab = await openFrom({ space: "s1" });
  assert.deepEqual(closed, ["ov-open"]);
  assert.deepEqual(notes, []);
  assert.match(tab.props.session, UUID);
  assert.deepEqual(commands.map(([name]) => name), ["tab.new"]);
  assert.deepEqual(tab, { space: "s1", mod: "agent-chat", props: { session: tab.props.session, machine: null } });
  const id = tab.props.session;
  const { view } = await open(tab.props);
  await until(() => seen(view).includes("Host reply 1"));
  const run = calls.find(([kind, args]) => kind === "hc" && args[0] === "run")[1];
  assert.deepEqual(run, [
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${id.slice(0, 29)}`, "--cwd", "/work/demo",
    "--label", `agent-chat.session=${id}`,
    "--", "node", chatHostPath, "run", "--id", id,
  ]);
});

test("the open launcher starts a remote space's chat on that machine, in the space's folder there", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args.includes("--wait")) return new Promise(() => {});
    return { code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, state: { protocol: 1, run: 1, first_seq: 1, segments: [] }, lines: [], alive: true }), stderr: "" };
  };
  const tab = await openFrom({ space: "vps/s2" });
  assert.deepEqual(tab, { space: "vps/s2", mod: "agent-chat", props: { session: tab.props.session, machine: "vps" } });
  await open(tab.props);
  await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "run"));
  const run = calls.find(([kind, args]) => kind === "hc" && args[0] === "run")[1];
  assert.deepEqual(run.slice(7, 12), ["--cwd", "/home/me/site", "--on", "vps", "--label"]);
});

test("the open launcher opens a new space for a folder, headed by a new chat tab, and closes the space's terminal tab", async () => {
  const tab = await openFrom({ folder: "/work/fresh" });
  assert.deepEqual(commands, [
    ["space.new", { folder: "/work/fresh", machine: "" }],
    ["tab.new", { space: "s8", mod: "agent-chat", props: { session: tab.props.session, machine: null } }],
    ["tab.close", { id: "tab8", confirmed: true }],
  ]);
  assert.deepEqual(store[START_KEY][tab.props.session], { folder: "/work/fresh", at: store[START_KEY][tab.props.session].at });
  assert.deepEqual(closed, ["ov-open"]);
  assert.deepEqual(notes, []);
  const remote = await openFrom({ folder: "~/site", machine: "vps" });
  assert.equal(remote.space, "vps/s8");
  assert.equal(remote.props.machine, "vps");
});

test("the open launcher keeps a new space's terminal tab and gives a notice when Herdr lists no chat tab in that space", async () => {
  await openFrom({ folder: "/work/fresh" }, { tabs: false });
  assert.deepEqual(commands.map(([name]) => name), ["space.new", "tab.new"]);
  assert.deepEqual(notes.map(({ body, level }) => [body, level]), [["Herdr does not list a chat tab in the new space, so its terminal tab stays open.", "error"]]);
  assert.deepEqual(closed, ["ov-open"]);
});

test("a refused or failed open shows its reason as a notice and still closes the launcher", async () => {
  assert.equal(await openFrom({ space: "gone" }), null);
  assert.deepEqual(commands, []);
  assert.deepEqual(notes.map(({ body, level }) => [body, level]), [['Herdr does not list the space "gone", so no chat tab was opened.', "error"]]);
  assert.deepEqual(closed, ["ov-open"]);
  notes.length = 0;
  globalThis.host.spaces = () => {
    throw new Error("layout gone");
  };
  assert.equal(await openFrom({ space: "s1" }), null);
  assert.deepEqual(notes.map(({ body, level }) => [body, level]), [["Herdr could not open the chat: layout gone", "error"]]);
  assert.deepEqual(closed, ["ov-open", "ov-open"]);
});

test("a chat pane that takes a start offer records itself as hosted once Herdr lists it, as when the opener stopped waiting for it, and keeps an entry already there", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  const tab = await openFrom({ space: "s1" }, { makes: false });
  assert.deepEqual(notes, [], "a pane listed late is no failure");
  assert.equal(store[HOSTED_KEY], undefined);
  await open({ ...tab.props, pane: "chat-late" });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(store[HOSTED_KEY], undefined, "nothing is recorded before Herdr lists the pane");
  livePanes = [...livePanes, { pane: "chat-late", terminal: null, mod: "agent-chat", tab: "new-tab" }];
  await until(() => store[HOSTED_KEY]?.["chat-late"]);
  assert.deepEqual(store[HOSTED_KEY]["chat-late"], { session: tab.props.session, machine: null });

  const token = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const kept = await openFrom({ space: "s1" }, { makes: false });
  livePanes = [...livePanes, { pane: "chat-kept", terminal: null, mod: "agent-chat", tab: "new-tab" }];
  store[HOSTED_KEY] = { ...store[HOSTED_KEY], "chat-kept": { session: kept.props.session, machine: null, takeover: token } };
  await open({ ...kept.props, pane: "chat-kept" });
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(store[HOSTED_KEY]["chat-kept"], { session: kept.props.session, machine: null, takeover: token });
});

const SHOW_ON = JSON.stringify({ zoom: 1, "agent-chat.showHost": true });
const hcCalls = (calls, verb) => calls.filter(([kind, args]) => kind === "hc" && (!verb || args[0] === verb)).map(([, args]) => args);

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

test("whatever agent-chat.showHost holds, a chat pane draws no host terminal section and reads no host terminal", async () => {
  for (const settingsText of [SHOW_ON, JSON.stringify({ zoom: 1, "agent-chat.showHost": false }), JSON.stringify({ "agent-chat.showHost": "yes" }), "not json", null]) {
    const calls = chatMachine({ settingsText });
    const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
    const { view } = await open(split.props);
    await until(() => seen(view).includes("Host reply 1"));
    await settle();
    draw(view);
    assert.ok(!globalThis.tree.some((pair) => pair.includes("chat-host")), String(settingsText));
    assert.deepEqual(hcCalls(calls).map((args) => args[0]), ["run"], String(settingsText));
  }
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

test("a new chat's split Herdr refuses leaves no start behind, so a pane opened later with that id starts no host", async () => {
  const calls = chatMachine();
  const split = await newChatFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), () => {
    globalThis.host.run = (name, args) => {
      commands.push([name, args]);
      throw new Error("split refused");
    };
  });
  assert.equal(notes.length, 1);
  const { view } = await open(split.props);
  await until(() => draw(view).includes("Session not found"));
  assert.deepEqual(hostRuns(calls), []);
});

test("a new chat's split that returns but shows no pane in time shows a notice and keeps its start, so a pane that shows later starts its host", async () => {
  const calls = chatMachine();
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), false);
  assert.equal(notes.length, 1);
  assert.deepEqual(store[START_KEY][split.props.session], { folder: "/work/demo", at: store[START_KEY][split.props.session].at });
  const { view } = await open(split.props, await copyOf("later"));
  await until(() => seen(view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [split.props.session]);
});

test("a new chat's split whose error Herdr throws shows that error, leaves no start behind, and closes the dialog after the split", async () => {
  chatMachine();
  const closedAtSplit = [];
  await newChatFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), () => {
    globalThis.host.run = (name, args) => {
      commands.push([name, args]);
      closedAtSplit.push(closed.length);
      throw new Error("pane p1 is not in the layout");
    };
  });
  assert.deepEqual(closedAtSplit, [0]);
  assert.deepEqual(closed, ["ov-1"]);
  assert.equal(notes.length, 1);
  assert.ok(notes[0].body.includes("pane p1 is not in the layout"));
  assert.ok(!(commands[0][1].props.session in (store[START_KEY] ?? {})));
});

test("a chat pane Herdr builds inside a new chat's split, before it places the pane, makes no host call then, and still starts its host", async () => {
  const calls = chatMachine();
  const Placed = await copyOf("placed");
  let chat = null;
  let building = null;
  await newChatFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), () => {
    globalThis.host.run = (name, args) => {
      commands.push([name, args]);
      const dialogProps = globalThis.shownProps;
      globalThis.shownProps = args.props;
      building.now = true;
      try {
        chat = new Placed();
        views.push(chat);
        chat.init(args.props, herdrContext());
      } finally {
        building.now = false;
        globalThis.shownProps = dialogProps;
      }
      livePanes = [...livePanes, { pane: "chat-placed", terminal: null, mod: "agent-chat", tab: "tab1" }];
    };
    building = buildingRefuses();
  });
  assert.deepEqual(notes, []);
  await until(() => seen(chat).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [commands[0][1].props.session]);
});

test("a new chat's split whose pane shows in Herdr's pane list only after the call returns counts as opened, and its pane still starts the host", async () => {
  const calls = chatMachine();
  await newChatFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" }, chatSpaces(), () => {
    globalThis.host.run = (name, args) => {
      commands.push([name, args]);
      setTimeout(() => { livePanes = [...livePanes, { pane: "chat-late", terminal: null, mod: "agent-chat", tab: "tab1" }]; }, 120);
    };
  });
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

test("a chat closed during the start wait still kills a host that never writes state.json at the deadline, when each hc get answers slower than one view timer run", async () => {
  const calls = chatMachine({ writes: false, state: "live" });
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] === "get") await new Promise((resolve) => setTimeout(resolve, PUMP_MS * 6));
    return hc(args);
  };
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  try {
    const { view, cx } = await open(split.props);
    await until(() => calls.some(([kind, args]) => kind === "hc" && args[0] === "get"));
    await view.close();
    await new Promise((resolve) => setTimeout(resolve, PUMP_MS * 4));
    assert.equal(cx.pumpCancelled, undefined, "the timer runs on while the start wait waits on hc get");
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

test("a chat copy ends the host of a chat whose pane closed once it has been gone for ORPHAN_MS, and keeps its own session's host", async (t) => {
  chatMachine();
  const own = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const closedSession = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  store[HOSTED_KEY] = { chat1: { session: own, machine: null } };
  live = [{ address: "t8", state: "live", labels: { "agent-chat.session": own } }, { address: "t9", state: "live", labels: { "agent-chat.session": closedSession } }];
  const killed = [];
  globalThis.host.hc = async (args) => { killed.push(args); return { code: 0, stdout: "", stderr: "" }; };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { cx } = await open({ session: own, machine: null, pane: "chat1" });
  cx.timers[SWEEP_MS](cx);
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed.filter(([verb]) => verb === "kill"), [["kill", "t9"]]);
});

const killsOnly = (killed) => async (args) => {
  if (args[0] !== "kill") return { code: 1, stdout: "", stderr: "no hc" };
  killed.push(args);
  return { code: 0, stdout: "", stderr: "" };
};

test("a chat copy whose pane has no hosted entry writes it back from the session it shows before it sweeps, so an orphan host still ends", async (t) => {
  chatMachine();
  const own = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const orphan = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  live = [{ address: "t8", state: "live", labels: { "agent-chat.session": own } }, { address: "t9", state: "live", labels: { "agent-chat.session": orphan } }];
  const killed = [];
  globalThis.host.hc = killsOnly(killed);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { cx } = await open({ session: own, machine: null, pane: "chat1" });
  assert.equal(store[HOSTED_KEY]?.chat1, undefined);
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store[HOSTED_KEY].chat1, { session: own, machine: null });
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, [["kill", "t9"]]);
});

test("a hosted write while a remote chat pane is unlisted drops its entry, and once the remote layout is back the remote copy writes it again, so the sweep ends the remote orphan and keeps every shown host", async (t) => {
  chatMachine();
  const near = { session: "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d", machine: null, pane: "chat1" };
  const far = { session: "4c3a9e21-0d6f-4b8a-8c11-5f0c2a9e1b7d", machine: "vps", pane: "vps/chat5" };
  const orphan = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  const farPane = { pane: far.pane, terminal: null, mod: "agent-chat", tab: "vps/tab2" };
  let layout = "ready";
  globalThis.host.machines = () => [{ name: null, layout: "ready" }, { name: "vps", layout }];
  livePanes = [...livePanes, farPane];
  live = [
    { address: "t8", state: "live", labels: { "agent-chat.session": near.session } },
    { address: "vps/t8", state: "live", labels: { "agent-chat.session": far.session } },
    { address: "vps/t9", state: "live", labels: { "agent-chat.session": orphan } },
  ];
  store[HOSTED_KEY] = { chat1: { session: near.session, machine: null }, [far.pane]: { session: far.session, machine: "vps" } };
  const killed = [];
  globalThis.host.hc = killsOnly(killed);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const nearCopy = await open(near);
  const farCopy = await open(far);
  const sweepOf = (copy, props) => {
    globalThis.shownProps = props;
    copy.cx.timers[SWEEP_MS](copy.cx);
  };
  layout = "loading";
  livePanes = livePanes.filter((p) => p !== farPane);
  store[HOSTED_KEY] = withHosted(store[HOSTED_KEY], livePanes, "chat1", near.session, null);
  assert.equal(store[HOSTED_KEY][far.pane], undefined);
  layout = "ready";
  livePanes = [...livePanes, farPane];
  sweepOf(nearCopy, near);
  sweepOf(farCopy, far);
  assert.deepEqual(store[HOSTED_KEY][far.pane], { session: far.session, machine: "vps" });
  t.mock.timers.tick(ORPHAN_MS);
  sweepOf(nearCopy, near);
  sweepOf(farCopy, far);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, [["kill", "vps/t9"]]);
});

test("a restored takeover pane whose hosted entry went missing writes it back with its takeover token, so the next restore still finds its chat", async () => {
  chatMachine();
  const token = "7c115f0c-2a9e-4b7d-8c11-0d6f4b8a9e21";
  const id = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  store[HOSTED_KEY] = { chat1: { session: id, machine: null, takeover: token } };
  const { view, cx } = await open({ takeover: token, pane: "chat1" });
  await until(() => view.chat?.id === id);
  store[HOSTED_KEY] = {};
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store[HOSTED_KEY], { chat1: { session: id, machine: null, takeover: token } });
  const again = await open({ takeover: token, pane: "chat1" });
  await until(() => again.view.chat?.id === id);
});

test("a chat pane whose takeover prop is not a UUID writes back its hosted entry with no takeover key", async () => {
  chatMachine();
  const id = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const { cx } = await open({ session: id, machine: null, pane: "chat1", takeover: "not-a-uuid" });
  assert.equal(store[HOSTED_KEY]?.chat1, undefined);
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store[HOSTED_KEY].chat1, { session: id, machine: null });
});

test("a takeover pane that has no chat yet and has not ended writes nothing before its sweep", async () => {
  chatMachine();
  const { view, cx } = await open({ takeover: "7c115f0c-2a9e-4b7d-8c11-0d6f4b8a9e21", pane: "chat1" });
  assert.ok(view.takeover && !view.chat && !view.takeover.failure);
  const before = structuredClone(store);
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store, before);
});

test("a closed chat copy's sweep timer ends nothing, even a host orphaned past ORPHAN_MS", async (t) => {
  chatMachine();
  const own = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const orphan = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  store[HOSTED_KEY] = { chat1: { session: own, machine: null } };
  live = [{ address: "t8", state: "live", labels: { "agent-chat.session": own } }, { address: "t9", state: "live", labels: { "agent-chat.session": orphan } }];
  const killed = [];
  globalThis.host.hc = killsOnly(killed);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { view, cx } = await open({ session: own, machine: null, pane: "chat1" });
  await view.close();
  cx.timers[SWEEP_MS](cx);
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, []);
});

test("a New chat pane sweeps hosts too, and neither a launcher overlay nor a check starts a sweep", async () => {
  const draft = await open({ draft: true, pane: "chat1" }, await copyOf("sweep-draft"));
  assert.equal(typeof draft.cx.timers[SWEEP_MS], "function");
  const overlay = await open({ overlay: "ov-sweep" });
  assert.equal(overlay.cx.timers[SWEEP_MS], undefined);
  globalThis.host.checking = () => true;
  const checked = await open({ session: "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d", machine: null, pane: "chat1" });
  assert.equal(checked.cx.timers[SWEEP_MS], undefined);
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

test("a pane opened with no session shows how to open a chat and reads nothing", async () => {
  const { view } = await open({});
  assert.notEqual(draw(view), "");
  assert.deepEqual(watches, []);
});

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w, h, tag = "") => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(w), ...u32(h), 8, 6, 0, 0, 0, ...Buffer.from(tag)]);
const on = (kind, id) => globalThis.handlers.find(([k, , at]) => k === kind && at === id)?.[1];
const picked = (k) => globalThis.styles.filter(([id, name]) => id === null && name === k).map(([, , ...args]) => args);
const at = (y, view, content) => { globalThis.scroll.at = { y, view, content }; };
const endOf = (view) => view.list.length - windowStart(view.list.length, view.state.shown) + (windowStart(view.list.length, view.state.shown) > 0 ? 1 : 0);
const handler = (kind, id) => globalThis.handlers.find(([k, , at]) => k === kind && at === id)[1];

function clickOn(id, cx) {
  const found = globalThis.handlers.filter(([kind, , at]) => kind === "on_click" && at === id);
  assert.ok(found.length, `no click handler on ${id}`);
  found.at(-1)[1]({}, cx);
}

const press = (view, cx, key, modifiers = {}) => view.key({ key, modifiers }, cx);

async function until(test, ms = 3000) {
  const end = clock() + ms;
  while (!(await test())) {
    if (clock() > end) assert.fail("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const bash = (uuid, description) => [{ type: "tool_use", id: `tool-${uuid}`, name: "Bash", input: { command: "true", description } }];

const pressEnter = (cx, event = {}, box = globalThis.box) => {
  box.replace("\n");
  box.handlers.change({}, cx);
  box.handlers.submit(event, cx);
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
const chipIds = (row) => globalThis.handlers.filter(([k, , id]) => k === "on_click" && new RegExp(`^${row}-\\d+$`).test(id)).map(([, , id]) => id);
const storedFiles = () => JSON.parse(globalThis.localStorage.getItem(`agent-chat.files.${SESSION_ID}`) ?? "null");

const DAY_MS = 24 * 60 * 60 * 1000;
const age = (path, days) => { const then = new Date(Date.now() - days * DAY_MS); utimesSync(path, then, then); };
const fresh = (path) => Date.now() - statSync(path).mtimeMs < 60 * 1000;

const doingTurn = (items, prompt = { kind: "prompt" }) => ({ prompt, items });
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

function gated() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const real = globalThis.host.hc;
  globalThis.host.hc = (args) => gate.then(() => real(args));
  return release;
}

const listed = (view) => {
  draw(view);
  const rows = globalThis.tree.filter(([parent, kid]) => parent === "chat-commands" && kid.startsWith("chat-command-")).map(([, kid]) => kid);
  return rows.map((id) => globalThis.handlers.find(([k, , at, button]) => k === "on_mouse_down" && at === id && button === "left") && id);
};
const listText = (view) => {
  const text = draw(view);
  return globalThis.tree.some(([, kid]) => kid === "chat-commands") ? text : null;
};
const textareaKeys = {
  up: (cx, box) => {
    box.moves.push("up");
    box.row?.(-1);
  },
  down: (cx, box) => {
    box.moves.push("down");
    box.row?.(1);
  },
  tab: (cx, box) => {
    box.replace("  ");
    box.handlers.change({}, cx);
  },
  enter: (cx, box) => pressEnter(cx, {}, box),
  escape: () => {},
  "shift-up": (cx, box) => {
    const { start, end } = box.selected_range();
    box.row?.(-1);
    const moved = box.selected_range().start;
    box.range = { start: box.row && moved !== start ? moved : 0, end };
  },
  "shift-down": (cx, box) => {
    const { start, end } = box.selected_range();
    box.row?.(1);
    const moved = box.selected_range().end;
    box.range = { start, end: box.row && moved !== end ? moved : box.text.length };
  },
  home: (cx, box) => cursorAt(box, lineOf(box)[0]),
  end: (cx, box) => cursorAt(box, lineOf(box)[1]),
  "cmd-left": (cx, box) => cursorAt(box, lineOf(box)[0]),
  "cmd-right": (cx, box) => cursorAt(box, lineOf(box)[1]),
  "cmd-up": (cx, box) => cursorAt(box, 0),
  "cmd-down": (cx, box) => cursorAt(box, box.text.length),
  "alt-left": (cx, box) => cursorAt(box, Math.max(lineOf(box)[0], box.text.lastIndexOf(" ", box.selected_range().start - 2) + 1)),
  "alt-right": (cx, box) => {
    const space = box.text.indexOf(" ", box.selected_range().end + 1);
    cursorAt(box, Math.min(lineOf(box)[1], space === -1 ? box.text.length : space));
  },
  "cmd-z": (cx, box) => box.history?.undo(cx),
  "cmd-shift-z": (cx, box) => box.history?.redo(cx),
  "cmd-v": (cx, box) => {
    box.replace(box.clipboard ?? "");
    box.handlers.change({}, cx);
  },
  backspace: (cx, box) => {
    const { start, end } = box.selected_range();
    const before = [...new Intl.Segmenter().segment(box.text.slice(0, start))].at(-1)?.segment ?? "";
    box.set_selected_range({ start: start === end ? start - before.length : start, end });
    box.replace("");
    box.handlers.change({}, cx);
  },
};
const lineOf = (box) => {
  const { start } = box.selected_range();
  const end = box.text.indexOf("\n", start);
  return [start > 0 ? box.text.lastIndexOf("\n", start - 1) + 1 : 0, end === -1 ? box.text.length : end];
};
const focusPath = (box) => {
  const at = globalThis.textareaEls.findLast(([state]) => state === box)?.[1].__id?.match(/-(\d+)$/)?.[1];
  return [...(at ? [`chat-compose-code-${at}`] : []), "chat-compose-box", "chat-compose-field"];
};
const keyPress = (keystroke, cx, box = globalThis.box) => {
  const path = focusPath(box);
  const contexts = path.map((id) => globalThis.styles.findLast(([at, k]) => at === id && k === "key_context")?.[2]).filter(Boolean);
  const binding = everBound.flat().findLast((b) => b.keystroke === keystroke && contexts.some((context) => b.context === `${context} > Input`));
  if (binding) {
    const action = path.map((id) => globalThis.handlers.findLast(([k, , at, name]) => k === "on_action" && at === id && name === binding.action)).find(Boolean);
    const propagated = cx.propagated;
    action?.[1]({ action: binding.action }, cx);
    if (action && cx.propagated === propagated) return "list";
    globalThis.reported.push(binding.action);
    return "lost";
  }
  if (textareaKeys[keystroke]) {
    textareaKeys[keystroke](cx, box);
    return "textarea";
  }
  boxKeyDown(keystroke, cx);
  return "key down";
};
const keyUp = (keystroke, cx, box = globalThis.box) => {
  const parts = keystroke.split("-");
  const event = { keystroke, key: parts.at(-1), modifiers: { platform: parts.includes("cmd"), shift: parts.includes("shift"), alt: parts.includes("alt"), control: parts.includes("ctrl") } };
  for (const id of focusPath(box)) globalThis.handlers.findLast(([k, , at]) => k === "on_key_up" && at === id)?.[1](event, cx);
};
const mouseUp = (cx) => globalThis.handlers.filter(([k]) => k === "on_window_mouse_up").forEach(([, handler]) => handler({ button: "left" }, cx));
const frame = (view, cx) => {
  if (cx.framed === cx.notified) return;
  cx.framed = cx.notified;
  draw(view);
};
const modifiersUp = (cx, box = globalThis.box) => {
  const event = { modifiers: { platform: false, shift: false, alt: false, control: false, function: false }, capslock: { on: false } };
  for (const id of focusPath(box)) globalThis.handlers.findLast(([k, , at]) => k === "on_modifiers_changed" && at === id)?.[1](event, cx);
};
const tap = (view, keystroke, cx, box = globalThis.box) => {
  frame(view, cx);
  const took = keyPress(keystroke, cx, box);
  if (!keystroke.split("-").includes("cmd")) keyUp(keystroke, cx, box);
  return took;
};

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

async function sessionPane({ state = "idle", requests = [], patch = {}, props = {} } = {}) {
  const calls = chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [], { session_state: state, requests, pid: HOST_PID, ...patch });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  const opened = await open({ session: SESSION_ID, machine: null, ...props });
  await until(() => seen(opened.view).includes("Host reply 1"));
  draw(opened.view);
  return { ...opened, calls };
}

function taskContexts() {
  const late = [];
  const root = context();
  const child = (parent, name) => {
    const cx = { ...parent, done: false };
    for (const method of ["notify", "sleep"]) {
      cx[method] = (...args) => {
        if (cx.done) late.push([name, method]);
        return root[method](...args);
      };
    }
    cx.spawn = (body) => {
      if (cx.done) late.push([name, "spawn"]);
      const task = child(cx, `${name}>task`);
      const p = Promise.resolve().then(() => body(task)).finally(() => {
        task.done = true;
      });
      root.tasks.push(p);
      return p;
    };
    return cx;
  };
  root.spawn = child(root, "init").spawn;
  return { root, late };
}

test("a session pane uses a Herdr cx only while the task or callback it came from runs, so the source's loops and the feed's updates never use a finished task's cx", async () => {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [], { session_state: "running", pid: HOST_PID });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  globalThis.shownProps = { session: SESSION_ID, machine: null };
  const view = new AgentChat();
  views.push(view);
  const { root, late } = taskContexts();
  view.init(globalThis.shownProps, root);
  await until(() => seen(view).includes("Host reply 1"));
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(2) }], { session_state: "idle" });
  watches.at(-1).fire([join(hostDir(), "log", "000000000001.jsonl"), join(hostDir(), "state.json")]);
  await until(() => seen(view).includes("Host reply 2") && view.chat.hostState === "idle");
  await new Promise((resolve) => setTimeout(resolve, BEAT_MS + 100));
  assert.deepEqual(late, []);
});

function hostCalls(refused = []) {
  let inside = 0;
  let strict = false;
  const root = context();
  const call = (fn) => (...args) => {
    inside += 1;
    try {
      return fn(...args);
    } finally {
      inside -= 1;
    }
  };
  const guard = (name) => {
    if (!strict || inside) return;
    refused.push(name);
    throw new Error(`${name} used outside a host call`);
  };
  for (const name of ["notify", "sleep", "focus_handle", "bind_keys", "stop_propagation", "propagate"]) {
    const real = root[name];
    root[name] = (...args) => {
      guard(name);
      return real(...args);
    };
  }
  const spawn = root.spawn;
  root.spawn = (body) => {
    guard("spawn");
    return spawn(call(body));
  };
  const { every, after } = root.timer;
  root.timer = {
    every: (ms, fn) => {
      guard("timer");
      return every(ms, call(fn));
    },
    after: (ms, fn) => {
      guard("timer");
      return after(ms, call(fn));
    },
  };
  return { root, refused, call, strict: () => (strict = true) };
}

async function refusingPane({ state = "running", patch = {} } = {}) {
  const calls = chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [], { session_state: state, pid: HOST_PID, ...patch });
  mkdirSync(join(hostDir(), "in"), { recursive: true });
  globalThis.shownProps = { session: SESSION_ID, machine: null };
  const view = new AgentChat();
  views.push(view);
  const harness = hostCalls();
  harness.call(() => view.init(globalThis.shownProps, harness.root))();
  await until(() => seen(view).includes("Host reply 1"));
  harness.strict();
  return { view, calls, ...harness };
}

function hostFires() {
  watches.at(-1).fire([join(hostDir(), "log", "000000000001.jsonl"), join(hostDir(), "state.json")]);
}

test("a closed session pane redraws nothing more, and cancels its view timer once no wait of its own is left", async () => {
  const { view, cx } = await sessionPane();
  assert.equal(typeof cx.timers[PUMP_MS], "function");
  await view.close();
  const was = cx.notified;
  view.pump.mark();
  await settle();
  assert.equal(cx.notified, was);
  let woke = false;
  view.pump.sleep(100).then(() => (woke = true));
  await until(() => woke);
  await until(() => cx.pumpCancelled === true, 6000);
  assert.equal(cx.notified, was);
});

test("with a cx that refuses every use outside a host call, a session pane still applies log lines, states, new requests, answered lines and acks to the stream, task rows, lead state and cards, and redraws from its timer", async () => {
  const { view, root, refused } = await refusingPane();
  const before = root.notified;
  hostAppend(SESSION_ID, [
    { kind: "sdk", msg: sdkReply(2) },
    taskLine({ subtype: "task_started", task_id: "t-hc", tool_use_id: "toolu_t-hc", description: "Task t-hc", subagent_type: "workbench-dev-team:watson", task_type: "local_agent" }),
    askCall("q-hc"),
    asksNow("q-hc"),
  ], { session_state: "requires_action", requests: [askRequest("q-hc")], tasks: [listedTask("t-hc")] });
  hostFires();
  await until(() => view.cards.some((card) => card.id === "q-hc") && crewIds(view).includes("t-hc") && view.chat.hostState === "requires_action");
  assert.ok(view.feed.turns().some((turn) => JSON.stringify(turn).includes("Host reply 2")), "the stream took the reply");
  assert.notEqual(leadOf(view).waiting, null, "the lead waits on the open question");
  await until(() => root.notified > before);
  draw(view);
  assert.ok(seen(view).includes("Host reply 2"), "the redraw shows the reply");
  const command = { id: "c0ffee00-1111-4222-8333-444455556666", request_id: "q-hc" };
  view.requests.sent(command);
  const asked = root.notified;
  hostAppend(SESSION_ID, [
    { kind: "answered", request_id: "q-hc", behavior: "allow", always: false, rules: [], interrupt: false, by: command.id },
    { kind: "ack", cmd_id: command.id, cmd: "answer", from: view.from, ok: true, result: {} },
  ], { session_state: "running", requests: [] });
  hostFires();
  await until(() => view.cards.length === 0 && !view.requests.pending(command) && view.chat.hostState === "running");
  assert.equal(leadOf(view).waiting, null, "the lead no longer waits once the answer is taken");
  await until(() => root.notified > asked);
  assert.deepEqual(refused, []);
});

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

const QUEUED = ["a1b2c3d4-0000-4000-8000-000000000001", "a1b2c3d4-0000-4000-8000-000000000002", "a1b2c3d4-0000-4000-8000-000000000003"];
const queuedItems = (qids) => qids.map((qid, n) => ({ qid, text: `Queued ${QUEUED.indexOf(qid) + 1}`, paths: [], at: n + 1 }));
const pendingOf = (view, qid) => view.feed.turns().find((turn) => turn.prompt?.pending?.qid === qid)?.prompt.pending;

async function queuedPane() {
  const opened = await sessionPane({ state: "running" });
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems(QUEUED) }], { queue: { paused: false, items: queuedItems(QUEUED) } });
  await opened.view.source.tick();
  draw(opened.view);
  return opened;
}

test("Send now on a queued row writes send_now for that item, and the host's sent line shows it sent now while the others stay queued in order", async () => {
  const { view, cx } = await queuedPane();
  assert.deepEqual(QUEUED.map((qid) => Boolean(on("on_click", `send-now-pending-${qid}`))), [true, true, true], "each queued row has the control");
  clickOn(`send-now-pending-${QUEUED[1]}`, cx);
  await until(() => inboxOf().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "send_now", qid: QUEUED[1] });
  assert.equal(pendingOf(view, QUEUED[1]).rushing, true);
  draw(view);
  assert.equal(on("on_click", `send-now-pending-${QUEUED[1]}`), undefined, "a row sending now offers no second press");
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems([QUEUED[0], QUEUED[2]]) }, { kind: "sent", qids: [QUEUED[1]], uuid: "m1", now: true, context: 0 }, { kind: "ack", cmd_id: id, cmd: "send_now", from: view.from, ok: true, result: { state: "sent" } }], { queue: { paused: false, items: queuedItems([QUEUED[0], QUEUED[2]]) } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Queued 1", "queued"], ["Queued 2", "sent"], ["Queued 3", "queued"]]);
  assert.equal(pendingOf(view, QUEUED[1]).now, true, "the row knows it went out mid-turn");
  assert.equal(view.working(), true, "the turn goes on");
  assert.ok(!inboxOf().some((file) => inboxCommand(file).cmd === "interrupt"), "no interrupt is written");
  draw(view);
  assert.deepEqual(QUEUED.map((qid) => Boolean(on("on_click", `send-now-pending-${qid}`))), [true, false, true], "the sent row no longer offers Send now");
});

test("s sends the selected queued row now, and a second s or a c on that row while it goes out writes nothing", async () => {
  const { view, cx } = await queuedPane();
  view.state = { ...view.state, selected: `pending-${QUEUED[2]}` };
  press(view, cx, "s");
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["send_now", QUEUED[2]]);
  draw(view);
  assert.equal(view.list.find((row) => row.key === `pending-${QUEUED[2]}`).item.pending.rushing, true, "the redrawn list holds the row as sending now");
  press(view, cx, "s");
  press(view, cx, "c");
  await settle();
  assert.equal(inboxOf().length, 1);
  assert.deepEqual(QUEUED.map((qid) => [pendingOf(view, qid).rushing, pendingOf(view, qid).cancelling]), [[false, false], [false, false], [true, false]], "no other message moves");
});

test("c cancels the selected queued row, and a second c or an s on that row while the cancel is out writes nothing", async () => {
  const { view, cx } = await queuedPane();
  view.state = { ...view.state, selected: `pending-${QUEUED[1]}` };
  press(view, cx, "c");
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["unqueue", QUEUED[1]]);
  draw(view);
  assert.equal(view.list.find((row) => row.key === `pending-${QUEUED[1]}`).item.pending.cancelling, true, "the redrawn list holds the row as cancelling");
  press(view, cx, "c");
  press(view, cx, "s");
  await settle();
  assert.equal(inboxOf().length, 1);
  assert.deepEqual(QUEUED.map((qid) => [pendingOf(view, qid).rushing, pendingOf(view, qid).cancelling]), [[false, false], [false, true], [false, false]], "no other message moves");
});

test("s with the selection on a row that is not queued, such as the row that was last before the message was sent, sends the next queued message now", async () => {
  const { view, cx } = await queuedPane();
  view.state = { ...view.state, selected: view.list[0].key };
  assert.equal(view.list[0].item.pending, undefined, "the first row is the host's reply");
  press(view, cx, "s");
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["send_now", QUEUED[0]]);
});

test("s in the message box is typed, not taken as Send now", async () => {
  const { view, cx } = await queuedPane();
  globalThis.box.handlers.focus({}, cx);
  press(view, cx, "s");
  await settle();
  assert.deepEqual(inboxOf(), []);
});

test("Cancel on a queued row writes unqueue for that item, and the host's answer marks the row cancelled while the others stay queued", async () => {
  const { view, cx } = await queuedPane();
  assert.deepEqual(QUEUED.map((qid) => Boolean(on("on_click", `cancel-queued-pending-${qid}`))), [true, true, true], "each queued row has the control");
  clickOn(`cancel-queued-pending-${QUEUED[1]}`, cx);
  await until(() => inboxOf().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "unqueue", qid: QUEUED[1] });
  draw(view);
  assert.equal(on("on_click", `cancel-queued-pending-${QUEUED[1]}`), undefined, "a row being cancelled offers no second press");
  assert.equal(on("on_click", `send-now-pending-${QUEUED[1]}`), undefined, "a row being cancelled offers no Send now");
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems([QUEUED[0], QUEUED[2]]) }, { kind: "ack", cmd_id: id, cmd: "unqueue", from: view.from, ok: true, result: { state: "removed" } }], { queue: { paused: false, items: queuedItems([QUEUED[0], QUEUED[2]]) } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), [["Queued 1", "queued"], ["Queued 2", "cancelled"], ["Queued 3", "queued"]]);
  assert.ok(!inboxOf().some((file) => inboxCommand(file).cmd === "send_now"), "nothing sends the cancelled message");
});

test("c with the selection on a row that is not queued and several messages queued cancels nothing and sets a note", async () => {
  const { view, cx } = await queuedPane();
  view.state = { ...view.state, selected: view.list[0].key };
  press(view, cx, "c");
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.ok(view.compose.note, "the pane says why");
  assert.deepEqual(QUEUED.map((qid) => [pendingOf(view, qid).state, pendingOf(view, qid).cancelling]), QUEUED.map(() => ["queued", false]));
});

test("c with the selection on a row that is not queued cancels the one queued message when only one is queued", async () => {
  const opened = await sessionPane({ state: "running" });
  const { view, cx } = opened;
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems([QUEUED[1]]) }], { queue: { paused: false, items: queuedItems([QUEUED[1]]) } });
  await view.source.tick();
  draw(view);
  view.state = { ...view.state, selected: view.list[0].key };
  assert.equal(view.list[0].item.pending, undefined, "the first row is the host's reply");
  press(view, cx, "c");
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["unqueue", QUEUED[1]]);
});

test("a cancel that comes after Claude took the message says it was not cancelled", async () => {
  const { view, cx } = await queuedPane();
  clickOn(`cancel-queued-pending-${QUEUED[0]}`, cx);
  await until(() => inboxOf().length === 1);
  const { id } = inboxCommand(inboxOf()[0]);
  hostAppend(SESSION_ID, [
    { kind: "queue", paused: false, items: [] },
    { kind: "sent", qids: QUEUED, uuid: "m1", now: false, context: 0 },
    { kind: "taken", qids: QUEUED, uuid: "m1", replay_uuid: "r1" },
    { kind: "ack", cmd_id: id, cmd: "unqueue", from: view.from, ok: false, error: "already-taken", message: null },
  ], { queue: { paused: false, items: [] } });
  await view.source.tick();
  assert.deepEqual(pendingRows(view), []);
  assert.ok(view.compose.note, "the pane says the message was not cancelled");
  assert.equal(inboxOf().length, 1, "nothing more is written");
});

test("Cancel and c write nothing and leave the row queued once the session has ended", async () => {
  const { view, cx } = await queuedPane();
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: queuedItems(QUEUED) }], { ended: { at: 1, code: 0, reason: "stopped", unsent: queuedItems(QUEUED) } });
  await until(() => view.chat.end);
  draw(view);
  clickOn(`cancel-queued-pending-${QUEUED[0]}`, cx);
  assert.ok(view.compose.note, "the click reached the refusal");
  view.compose = { ...view.compose, note: null };
  view.state = { ...view.state, selected: `pending-${QUEUED[0]}` };
  press(view, cx, "c");
  assert.ok(view.compose.note, "c reached the refusal");
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual([pendingOf(view, QUEUED[0]).state, pendingOf(view, QUEUED[0]).cancelling], ["queued", false]);
});

test("a cancel whose inbox write fails leaves the row queued and cancellable, and says it was not cancelled", async () => {
  const { view, cx } = await queuedPane();
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (...a) => {
    if (a[0].startsWith(join(hostDir(), "in"))) throw new Error("disk full");
    return write(...a);
  };
  try {
    clickOn(`cancel-queued-pending-${QUEUED[0]}`, cx);
    await until(() => view.compose.note);
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.ok(view.compose.note);
  assert.deepEqual([pendingOf(view, QUEUED[0]).state, pendingOf(view, QUEUED[0]).cancelling], ["queued", false]);
  draw(view);
  assert.ok(on("on_click", `cancel-queued-pending-${QUEUED[0]}`), "the row can be cancelled again");
});

test("Enter in an empty message box sends the next queued message now", async () => {
  const { cx } = await queuedPane();
  typeIn("", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["send_now", QUEUED[0]]);
  assert.equal(globalThis.box.text, "", "the box stays empty");
});

test("Enter with text in the box, or with only attachments, sends that message as before while messages are queued", async () => {
  const { view, cx } = await queuedPane();
  typeIn("More.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).text], ["user", "More."]);
  view.setFiles(["/work/a.md"]);
  typeIn("", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 2);
  const commands = inboxOf().map(inboxCommand);
  assert.deepEqual(commands.find((command) => command.text !== "More.")?.paths, ["/work/a.md"]);
  assert.ok(!commands.some((command) => command.cmd === "send_now"));
});

for (const [name, stop] of [
  ["while the host restarts on the current version", async (view) => { view.upgrading = true; }],
  ["once the session has ended", async (view) => {
    hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: queuedItems(QUEUED) }], { ended: { at: 1, code: 0, reason: "stopped", unsent: queuedItems(QUEUED) } });
    await until(() => view.chat.end);
  }],
]) {
  test(`Enter in an empty message box with messages queued writes nothing, sets a note and leaves them queued ${name}`, async () => {
    const { view, cx } = await queuedPane();
    await stop(view);
    view.compose = { ...view.compose, note: null };
    typeIn("", cx);
    pressEnter(cx);
    await settle();
    assert.deepEqual(inboxOf(), []);
    assert.ok(view.compose.note);
    assert.deepEqual(QUEUED.map((qid) => [pendingOf(view, qid).state, pendingOf(view, qid).rushing]), QUEUED.map(() => ["queued", false]));
  });
}

test("Enter in an empty message box with nothing queued writes nothing", async () => {
  const { cx } = await sessionPane({ state: "running" });
  typeIn("", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), []);
});

test("a send now the host refuses leaves the row queued with the reason, and it can be sent now again", async () => {
  const { view, cx } = await queuedPane();
  clickOn(`send-now-pending-${QUEUED[0]}`, cx);
  await until(() => inboxOf().length === 1);
  const { id } = inboxCommand(inboxOf()[0]);
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "send_now", from: view.from, ok: false, error: "unknown-qid", message: null }]);
  await view.source.tick();
  assert.deepEqual([pendingOf(view, QUEUED[0]).state, pendingOf(view, QUEUED[0]).rushing, pendingOf(view, QUEUED[0]).rushWhy], ["queued", false, "unknown-qid"]);
  draw(view);
  clickOn(`send-now-pending-${QUEUED[0]}`, cx);
  await until(() => inboxOf().length === 2);
});

async function refusedSendNow(view, cx) {
  const target = `pending-${QUEUED[1]}`;
  draw(view);
  clickOn(`send-now-${target}`, cx);
  assert.ok(view.compose.note, "the control reached the refusal");
  view.compose = { ...view.compose, note: null };
  view.state = { ...view.state, selected: target };
  assert.equal(view.selectedQueued(), QUEUED[1], "s targets the queued row");
  press(view, cx, "s");
  assert.ok(view.compose.note, "s reached the refusal");
  await settle();
  assert.deepEqual(inboxOf(), [], "nothing reaches the inbox");
  assert.deepEqual([pendingOf(view, QUEUED[1]).state, pendingOf(view, QUEUED[1]).rushing], ["queued", false], "the row stays queued and not in flight");
}

test("Send now and s write nothing and leave the row queued while the host restarts on the current version", async () => {
  const { view, cx } = await queuedPane();
  view.upgrading = true;
  await refusedSendNow(view, cx);
});

test("Send now and s write nothing and leave the row queued once the session has ended", async () => {
  const { view, cx } = await queuedPane();
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, signal: null, reason: "stopped", error: null, unsent: queuedItems(QUEUED) }], { ended: { at: 1, code: 0, reason: "stopped", unsent: queuedItems(QUEUED) } });
  await until(() => view.chat.end);
  await refusedSendNow(view, cx);
});

test("Send now and s write nothing and leave the row queued while the pane is detached from its host", async () => {
  const { view, cx } = await queuedPane();
  view.outbox = null;
  await refusedSendNow(view, cx);
});

test("a send now whose inbox write fails leaves the row queued with write-failed", async () => {
  const { view, cx } = await queuedPane();
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async (...a) => {
    if (a[0].startsWith(join(hostDir(), "in"))) throw new Error("disk full");
    return write(...a);
  };
  try {
    clickOn(`send-now-pending-${QUEUED[0]}`, cx);
    await until(() => pendingOf(view, QUEUED[0]).rushWhy === "write-failed");
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.deepEqual([pendingOf(view, QUEUED[0]).state, pendingOf(view, QUEUED[0]).rushing], ["queued", false]);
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
  assert.deepEqual(row.output, { text: "nothing to commit", error: "", status: "done", code: 0, took: 12 });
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

test("with a cx that refuses every use outside a host call, messages held in a starting chat are still written once each and in order once it attaches", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "run" ? gate.then(() => hc(args)) : hc(args));
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const id = split.props.session;
  globalThis.shownProps = split.props;
  const view = new AgentChat();
  views.push(view);
  const { root, refused, call, strict } = hostCalls();
  call(() => view.init(split.props, root))();
  await until(() => view.chat.starting);
  for (const text of ["first", "second"]) {
    call(() => {
      typeIn(text, root);
      pressEnter(root);
    })();
    await settle();
  }
  assert.deepEqual(inboxOf(id), []);
  strict();
  release();
  await until(() => view.chat.attached && inboxOf(id).length === 2);
  await settle();
  const written = inboxOf(id).map((name) => JSON.parse(readFileSync(join(hostDir(id), "in", name), "utf8")));
  assert.deepEqual(written.map((command) => [command.cmd, command.text]), [["user", "first"], ["user", "second"]]);
  assert.deepEqual(refused, []);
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

test("a session pane left open refreshes once a day the kept copies its draft attaches, and touches no other file", async (t) => {
  const { view, cx, calls } = await sessionPane();
  const kept = join(chatApp, FOLDER);
  assert.ok(globalThis.madeDirs.includes(kept) && calls.some(([kind, command, args]) => kind === "exec" && command === "find" && args[0] === kept), "an open pane's preview worker makes its folder and clears it");
  const bytes = png(12, 12, "box");
  const copy = join(kept, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-Box.png`);
  mkdirSync(kept, { recursive: true });
  writeFileSync(copy, bytes);
  t.after(() => rmSync(copy, { force: true }));
  const touched = [];
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command !== "touch") return exec(command, args, options);
    touched.push(args);
    const now = new Date();
    utimesSync(args.at(-1), now, now);
    return { code: 0, stdout: "", stderr: "" };
  };
  view.setFiles([copy, "/work/a.md"]);
  age(copy, KEEP_DAYS - 1);
  assert.ok(!fresh(copy));
  cx.timers[REFRESH_MS](cx);
  await settle();
  assert.ok(fresh(copy), "the box's kept copy");
  assert.deepEqual(touched, [["-c", copy]], "a file outside the kept folder is never touched");
});

test("a session pane closed while it refreshes its kept copies starts no preview worker, so the preview folder gets no mkdir and no cleanup", async (t) => {
  const kept = join(chatApp, FOLDER);
  const bytes = png(12, 12, "box");
  const copy = join(kept, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-Box.png`);
  mkdirSync(kept, { recursive: true });
  writeFileSync(copy, bytes);
  t.after(() => rmSync(copy, { force: true }));
  globalThis.localStorage.setItem(`agent-chat.files.${SESSION_ID}`, JSON.stringify([copy]));
  const calls = chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [], { session_state: "idle", pid: HOST_PID });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command !== "touch") return exec(command, args, options);
    calls.push(["exec", command, args, options]);
    await held;
    return { code: 0, stdout: "", stderr: "" };
  };
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  assert.deepEqual(calls.filter(([kind, command]) => kind === "exec" && command === "touch").map(([, , args]) => args), [["-c", copy]]);
  let finished = false;
  cx.tasks[0].then(() => { finished = true; });
  await view.close();
  release();
  await until(() => finished);
  await settle();
  assert.deepEqual(calls.filter(([kind, command]) => kind === "exec" && command === "find"), []);
  assert.deepEqual(globalThis.madeDirs.filter((path) => path === kept), []);
});

test("a session pane closed while its preview worker makes the preview folder runs no cleanup there", async () => {
  const kept = join(chatApp, FOLDER);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.mkdirHold = (path) => (path === kept ? held : undefined);
  const { view, cx, calls } = await sessionPane();
  assert.deepEqual(view.files, []);
  await until(() => globalThis.madeDirs.includes(kept));
  let finished = false;
  cx.tasks[0].then(() => { finished = true; });
  await view.close();
  release();
  await until(() => finished);
  await settle();
  assert.deepEqual(calls.filter(([kind, command, args]) => kind === "exec" && command === "find" && args[0] === kept), []);
});

test("hovering an attachment shows its ×, and the × removes only that one", async () => {
  const { view, cx } = await sessionPane();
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
  assert.equal(storedFiles(), null, "the kept list goes with the last one");
  draw(view);
  assert.deepEqual(chipIds("chat-files"), []);
});

test("Option+Tab in the box moves the keys onto its attachments: the arrows pick, Backspace removes, and Esc or the last removal goes back to the box", async () => {
  const { view, cx } = await sessionPane();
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
  assert.equal(view.chipAt, 2);
  const text = draw(view).split("\n");
  assert.ok(text.includes("←/→ pick · Backspace removes · Esc back to typing"));
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-files-2-remove"), "the picked one shows its ×");
  const down = handler("on_key_down", "chat-files");
  const stopped = cx.stopped;
  down({ key: "left", modifiers: {} }, cx);
  assert.equal(view.chipAt, 1);
  down({ key: "j", modifiers: {} }, cx);
  assert.equal(cx.stopped, stopped + 2, "the row keeps every key from the chat");
  down({ key: "backspace", modifiers: {} }, cx);
  assert.deepEqual(view.files, ["/a.txt", "/c.txt"]);
  assert.equal(view.chipAt, 1);
  const focused = globalThis.box.focused;
  down({ key: "escape", modifiers: {} }, cx);
  assert.equal(view.chipAt, null);
  assert.equal(globalThis.box.focused, focused + 1);
  draw(view);
  clickOn("chat-files-0", cx);
  assert.equal(view.chipAt, 0, "a click on an attachment picks it too");
  draw(view);
  handler("on_key_down", "chat-files")({ key: "delete", modifiers: {} }, cx);
  handler("on_key_down", "chat-files")({ key: "delete", modifiers: {} }, cx);
  assert.deepEqual(view.files, []);
  assert.equal(view.chipAt, null);
  assert.equal(globalThis.box.focused, focused + 2, "the last removal hands the keys back to the box");
});

test("Clear and Cmd+Shift+Backspace in the box empty the draft, its attachments and their stored copies", async () => {
  const { view, cx } = await sessionPane();
  handler("on_drop", "agent-chat")({ paths: ["/work/demo/b.png"] }, cx);
  typeIn("Look at /work/demo/a.png ", cx);
  assert.equal(globalThis.localStorage.getItem(`agent-chat.draft.${SESSION_ID}`), "Look at /work/demo/a.png ");
  draw(view);
  clickOn("chat-compose-clear", cx);
  assert.equal(globalThis.box.text, "");
  assert.equal(globalThis.localStorage.getItem(`agent-chat.draft.${SESSION_ID}`), null);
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
  assert.equal(globalThis.localStorage.getItem(`agent-chat.draft.${SESSION_ID}`), null);
  const reopened = await open({ session: SESSION_ID, machine: null });
  draw(reopened.view);
  assert.equal(globalThis.box.text, "", "a fresh copy finds no stored draft");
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
const kidsOf = (id) => globalThis.tree.filter(([parent]) => parent === id).map(([, kid]) => kid);
const textAt = (id) => globalThis.texts.filter(([at]) => at === id).map(([, text]) => text).join("");
const drawnIcons = () => globalThis.drawn.filter((item) => item.startsWith("svg:mods/agent-chat/")).map((item) => item.slice(4));

test("the composer is one box with the input on top and a bottom row of attach, the model, effort and mode pickers, and send, each picker with its icon", async () => {
  const { view } = await sessionPane();
  draw(view);
  assert.deepEqual(kidsOf("chat-compose-field"), ["chat-compose-box", "chat-composer-row"]);
  assert.deepEqual(kidsOf("chat-composer-row"), ["chat-compose-files", "chat-control-row", "chat-compose-session", "chat-compose-send"], "no context or cost before Claude Code reports them");
  assert.deepEqual(kidsOf("chat-control-row"), ["chat-control-model", "chat-control-effort", "chat-control-mode"]);
  for (const icon of ["bot", "sparkles", "shield", "chevron-down", "paperclip"]) assert.ok(drawnIcons().includes(`mods/agent-chat/${icon}.svg`), icon);
  assert.ok(globalThis.drawn.includes("Message Claude Code…"));
  assert.ok(globalThis.drawn.includes("effort") && globalThis.drawn.includes("Ask first"), "an unknown effort shows as effort, and the mode its value");
  hostAppend(SESSION_ID, [], { effort: null });
  await view.source.tick();
  draw(view);
  assert.ok(globalThis.drawn.includes("default"), "the model's default effort shows as default");
});

test("every icon the chat draws is a file in the mod", async () => {
  const { view, cx } = await sessionPane();
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "result", subtype: "success", uuid: "r-icons", total_cost_usd: 1 } }], { branch: "main" });
  await view.source.tick();
  typeIn("Hi", cx);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(0, 100, 4300);
  draw(view);
  const icons = drawnIcons();
  for (const icon of ["git-branch", "arrow-down", "arrow-up", "x", "info"]) assert.ok(icons.includes(`mods/agent-chat/${icon}.svg`), icon);
  for (const icon of icons) assert.ok(existsSync(new URL(`../mods/agent-chat/${icon.slice("mods/agent-chat/".length)}`, import.meta.url)), icon);
  for (let step = 0; step <= 8; step += 1) assert.ok(existsSync(new URL(`../mods/agent-chat/ring-${step}.svg`, import.meta.url)), `ring ${step}`);
});

test("the composer's bottom row shows the context used as a ring and a percent, and the session cost, once Claude Code reports them", async () => {
  const { view } = await sessionPane();
  draw(view);
  assert.ok(!hasId("chat-usage"));
  hostAppend(SESSION_ID, [
    { kind: "sdk", msg: { type: "system", subtype: "init", session_id: SESSION_ID, model: "claude-opus-5-5", cwd: "/work" } },
    { kind: "sdk", msg: { type: "assistant", uuid: "a-usage", parent_tool_use_id: null, message: { id: "m-usage", role: "assistant", content: [{ type: "text", text: "Counted." }], usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: 478998, output_tokens: 1000 } } } },
  ]);
  await view.source.tick();
  await until(() => seen(view).includes("Counted."));
  draw(view);
  assert.ok(!hasId("chat-usage"), "tokens alone give no percent without the model's context window");
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "result", subtype: "success", uuid: "r-usage", total_cost_usd: 6.8912, modelUsage: { "claude-opus-5-5": { contextWindow: 1000000 } } } }]);
  await view.source.tick();
  draw(view);
  assert.deepEqual(kidsOf("chat-composer-row"), ["chat-compose-files", "chat-control-row", "chat-usage", "chat-compose-session", "chat-compose-send"]);
  assert.deepEqual(kidsOf("chat-usage"), ["chat-usage-context", "chat-usage-cost"]);
  assert.ok(globalThis.drawn.includes("48%") && globalThis.drawn.includes("$6.89"));
  assert.ok(drawnIcons().includes("mods/agent-chat/ring-4.svg"));
});

async function panelPane() {
  const folder = join(h, "work");
  mkdirSync(folder);
  const pane = await sessionPane({ patch: { cwd: folder, branch: "feat/panel", session_id: SESSION_ID, model: "claude-opus-5-5", permission_mode: "plan" } });
  const opens = [];
  globalThis.host.exec = async (command, args) => {
    pane.calls.push(["exec", command, args]);
    if (command === "/usr/bin/open") return opens.shift() ?? { code: 0, stdout: "", stderr: "" };
    if (command === "/bin/test" && args[0] === "-d") return { code: statSync(args[1], { throwIfNoEntry: false })?.isDirectory() ? 0 : 1, stdout: "", stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  const opened = () => pane.calls.filter(([kind, command]) => kind === "exec" && command === "/usr/bin/open").map(([, , args]) => args);
  return { ...pane, folder, opens, opened };
}

const panelKeyDown = (key, cx = context()) => {
  handler("on_key_down", "chat-session-panel")({ key, modifiers: {} }, cx);
  return cx;
};

test("the session button opens a panel that floats over the chat, takes the focus, and closes on the button or its x, giving the focus back", async () => {
  const { view, cx } = await panelPane();
  draw(view);
  assert.ok(!hasId("chat-session-panel"));
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.ok(hasId("chat-session-panel"));
  assert.ok(kidsOf("agent-chat").includes("chat-session-float") && globalThis.styles.some(([id, k]) => id === "chat-session-float" && k === "absolute"), "the panel floats over the pane");
  assert.ok(hasId("chat-wheel") && hasId("chat-composer"), "the chat and the box stay drawn under it");
  assert.equal(view.panelFocus.is_focused(), true);
  view.h.focused = false;
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.ok(!hasId("chat-session-panel"));
  assert.equal(view.h.is_focused(), true);
  clickOn("chat-compose-session", cx);
  draw(view);
  view.h.focused = false;
  clickOn("chat-session-close", cx);
  draw(view);
  assert.ok(!hasId("chat-session-panel"));
  assert.equal(view.h.is_focused(), true);
});

test("p in the chat opens the session panel, which keeps every key from the chat, and Esc or p in it closes it and gives the focus back", async () => {
  const { view, cx } = await panelPane();
  press(view, cx, "p");
  draw(view);
  assert.ok(hasId("chat-session-panel"));
  assert.equal(view.panelFocus.is_focused(), true);
  const selected = view.state.selected;
  for (const key of ["j", "k", "x", "i", "a"]) assert.equal(panelKeyDown(key).stopped, 1, key);
  assert.equal(view.state.selected, selected);
  assert.ok(hasId("chat-session-panel"));
  view.h.focused = false;
  const esc = panelKeyDown("escape");
  assert.equal(esc.stopped, 1);
  assert.equal(view.panel, null);
  assert.equal(view.h.is_focused(), true);
  press(view, cx, "p");
  draw(view);
  view.h.focused = false;
  panelKeyDown("p");
  assert.equal(view.panel, null);
  assert.equal(view.h.is_focused(), true);
});

test("p in a pane with no chat opens no session panel and passes the key on", async () => {
  const { view } = await open({});
  const keyed = context();
  press(view, keyed, "p");
  assert.equal(view.panel, null);
  assert.equal(keyed.stopped, 0);
});

test("Esc while the message box has the focus closes the session panel first, and the box keeps the focus and its text", async () => {
  const { view, cx } = await panelPane();
  globalThis.box.handlers.focus({}, cx);
  typeIn("Half a message", cx);
  draw(view);
  clickOn("chat-compose-session", cx);
  assert.equal(view.panelFocus.is_focused(), true);
  const { focused, blurred } = globalThis.box;
  const esc = context();
  view.key({ key: "escape", modifiers: {} }, esc);
  assert.equal(esc.stopped, 1);
  assert.equal(view.panel, null);
  assert.equal(globalThis.box.blurred, blurred, "the box's own Esc did not run");
  assert.equal(globalThis.box.focused, focused + 1, "the focus goes back to the box");
  assert.equal(globalThis.box.text, "Half a message");
});

test("Esc on the attachments closes the session panel first, and the attachments keep the focus and their pick", async () => {
  const { view, cx } = await panelPane();
  handler("on_drop", "agent-chat")({ paths: ["/a.txt", "/b.txt"] }, cx);
  draw(view);
  boxKeyDown("alt-tab", cx);
  assert.equal(view.chipAt, 1);
  clickOn("chat-compose-session", cx);
  draw(view);
  view.filesFocus.focused = false;
  const esc = context();
  handler("on_key_down", "chat-files")({ key: "escape", modifiers: {} }, esc);
  assert.equal(view.panel, null);
  assert.equal(view.chipAt, 1, "the attachments' own Esc did not run");
  assert.equal(view.filesFocus.is_focused(), true);
});

test("with the command list open, Esc closes the session panel first and leaves the list open", async () => {
  const { view, cx } = await remotePane();
  typeIn("/", cx);
  await settle();
  typeIn("/mo", cx);
  draw(view);
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.ok(hasId("chat-commands-loading"));
  assert.equal(keyPress("escape", cx), "list", "the list takes Esc and closes the session panel");
  draw(view);
  assert.equal(view.panel, null);
  assert.ok(hasId("chat-commands-loading"));
  assert.equal(keyPress("escape", cx), "list");
  draw(view);
  assert.equal(hasId("chat-commands-loading"), false);
  assert.deepEqual(globalThis.reported, []);
});

test("a key the command list catches in the moment its list has no items is taken with no error, leaves the text as it was, and redraws the box", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  typeIn("/", cx);
  await settle();
  typeIn("/mo", cx);
  draw(view);
  assert.ok(hasId("chat-commands"));
  globalThis.box.text = "/zzzz";
  for (const keystroke of ["down", "up", "tab", "escape"]) {
    const notified = cx.notified;
    assert.equal(keyPress(keystroke, cx), "list", keystroke);
    assert.ok(cx.notified > notified, keystroke);
  }
  assert.equal(globalThis.box.text, "/zzzz");
  assert.deepEqual(globalThis.reported, []);
  draw(view);
  assert.equal(hasId("chat-commands"), false);
});

test("the session panel shows the folder, branch, model, mode and session id from the pane's state, and leaves out what the state lacks", async () => {
  const { view, cx, folder } = await panelPane();
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  for (const key of ["folder", "branch", "model", "mode", "session"]) assert.ok(hasId(`chat-session-${key}`), key);
  assert.deepEqual(kidsOf("chat-session-panel").filter((id) => id.startsWith("chat-session-")), ["chat-session-facts"], "the session facts sit in their own section");
  for (const value of [folder, "feat/panel", view.controlValues().model.label, modeLabel("plan"), SESSION_ID]) assert.ok(text.includes(value), value);
  hostAppend(SESSION_ID, [], { branch: null });
  await view.source.tick();
  draw(view);
  assert.ok(!hasId("chat-session-branch"));
  assert.ok(hasId("chat-session-folder"));
});

test("the folder in the session panel is a link that opens the folder on a click or Enter, and a folder that is gone or will not open gives an error", async () => {
  const { view, cx, folder, opens, opened } = await panelPane();
  clickOn("chat-compose-session", cx);
  draw(view);
  clickOn("chat-session-folder-link", cx);
  await until(() => opened().length === 1);
  assert.deepEqual(opened(), [["-a", "Finder", folder]], "open always shows the folder in Finder, so a package folder is never launched");
  panelKeyDown("enter", cx);
  await until(() => opened().length === 2);
  await settle();
  assert.deepEqual(notes, []);
  opens.push({ code: 1, stdout: "", stderr: "no" });
  panelKeyDown("enter", cx);
  await until(() => notes.length === 1);
  assert.equal(notes[0].level, "error");
  hostAppend(SESSION_ID, [], { cwd: join(h, "gone") });
  await view.source.tick();
  draw(view);
  clickOn("chat-session-folder-link", cx);
  await until(() => notes.length === 2);
  assert.equal(opened().length, 3, "a folder that is gone is never handed to open");
  assert.equal(notes[1].level, "error");
});

test("a session folder that is a file is never handed to open, on a click or Enter, and each try gives one error notice", async () => {
  const { view, cx, opened } = await panelPane();
  const file = join(h, "notes.txt");
  writeFileSync(file, "x");
  hostAppend(SESSION_ID, [], { cwd: file });
  await view.source.tick();
  clickOn("chat-compose-session", cx);
  draw(view);
  clickOn("chat-session-folder-link", cx);
  await until(() => notes.length === 1);
  assert.equal(notes[0].level, "error");
  panelKeyDown("enter", cx);
  await until(() => notes.length === 2);
  assert.equal(notes[1].level, "error");
  await settle();
  assert.deepEqual(opened(), []);
  assert.equal(notes.length, 2);
});

test("when the session ends while the panel is open from the message box, closing the panel gives the focus to the chat, not the box", async () => {
  const { view, cx } = await panelPane();
  globalThis.box.handlers.focus({}, cx);
  draw(view);
  clickOn("chat-compose-session", cx);
  hostAppend(SESSION_ID, [], { ended: { reason: "exited", at: Date.now() } });
  await view.source.tick();
  await until(() => view.chat.end);
  draw(view);
  assert.ok(!hasId("chat-composer"));
  const { focused } = globalThis.box;
  view.h.focused = false;
  view.key({ key: "escape", modifiers: {} }, context());
  assert.equal(view.panel, null);
  assert.equal(globalThis.box.focused, focused);
  assert.equal(view.h.is_focused(), true);
});

test("a remote session's folder shows in the session panel as text, with no link, and Enter opens nothing", async () => {
  const { view, cx, calls } = await remotePane({ state: { cwd: "/srv/site" } });
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  assert.ok(text.includes("/srv/site"));
  assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "chat-session-folder-link"));
  panelKeyDown("enter", cx);
  await settle();
  assert.ok(!calls.some(([kind, command]) => kind === "exec" && command === "/usr/bin/open"));
});

const PANEL_PR = { status: "found", number: 42, title: "Show the session panel", state: "OPEN", author: "octocat", comments: 3, url: "https://github.com/acme/repo/pull/42" };
const panelSections = () => kidsOf("chat-session-panel").filter((id) => id.startsWith("chat-session-"));

test("the session panel shows a Git section with the upstream and its counts and the found pull request, and a local chat names no machine", async () => {
  const { view, cx } = await panelPane();
  hostAppend(SESSION_ID, [], { machine: "studio.local", upstream: { name: "origin/feat/panel", ahead: 2, behind: 1 }, pr: PANEL_PR });
  await view.source.tick();
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  assert.deepEqual(panelSections(), ["chat-session-facts", "chat-session-git"]);
  assert.deepEqual(kidsOf("chat-session-git").filter((id) => id.startsWith("chat-session-")), ["chat-session-upstream", "chat-session-pr"]);
  for (const value of ["Show the session panel", "origin/feat/panel"]) assert.ok(text.some((line) => line.includes(value)), value);
  assert.ok(text.some((line) => line.includes("octocat")));
  assert.ok(!text.some((line) => line.includes("studio.local")), "a local chat's machine is this computer");
  const head = () => draw(view).split("\n").find((line) => line.includes("#42"));
  const open = head();
  hostAppend(SESSION_ID, [], { pr: { ...PANEL_PR, state: "MERGED" } });
  await view.source.tick();
  assert.notEqual(head(), open, "the pull request's state shows");
  const upstream = () => draw(view).split("\n").find((line) => line.includes("origin/feat/panel"));
  const level = upstream();
  for (const counts of [{ ahead: 5, behind: 1 }, { ahead: 2, behind: 7 }]) {
    hostAppend(SESSION_ID, [], { upstream: { name: "origin/feat/panel", ...counts } });
    await view.source.tick();
    assert.notEqual(upstream(), level, JSON.stringify(counts));
  }
  const comments = () => draw(view).split("\n").find((line) => line.includes("octocat"));
  const three = comments();
  hostAppend(SESSION_ID, [], { pr: { ...PANEL_PR, state: "MERGED", comments: 9 } });
  await view.source.tick();
  assert.notEqual(comments(), three, "the comment count shows");
});

test("the pull request link opens its URL on a click or o, and a URL that will not open gives an error", async () => {
  const { view, cx, opens, opened } = await panelPane();
  hostAppend(SESSION_ID, [], { pr: PANEL_PR });
  await view.source.tick();
  clickOn("chat-compose-session", cx);
  draw(view);
  clickOn("chat-session-pr-link", cx);
  await until(() => opened().length === 1);
  assert.deepEqual(opened(), [[PANEL_PR.url]]);
  panelKeyDown("o", cx);
  await until(() => opened().length === 2);
  await settle();
  assert.deepEqual(notes, []);
  opens.push({ code: 1, stdout: "", stderr: "no" });
  panelKeyDown("o", cx);
  await until(() => notes.length === 1);
  assert.equal(notes[0].level, "error");
});

test("a pull request whose URL is not https shows its title as text, and neither a click nor o opens anything", async () => {
  const { view, cx, opened } = await panelPane();
  hostAppend(SESSION_ID, [], { pr: { ...PANEL_PR, url: "http://github.com/acme/repo/pull/42" } });
  await view.source.tick();
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  assert.ok(text.includes("Show the session panel"));
  assert.ok(!hasId("chat-session-pr-link"));
  panelKeyDown("o", cx);
  await settle();
  assert.deepEqual(opened(), []);
});

const PANEL_UNSAFE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/;

test("bidi controls in the branch, folder, model and mode never reach the panel or the branch below the box, and the folder link opens the real folder", async () => {
  const { view, cx, opened } = await panelPane();
  const folder = join(h, "a\u202eb");
  mkdirSync(folder);
  hostAppend(SESSION_ID, [], { cwd: folder, branch: "feat/\u202epanel\u2066", model: "claude-\u202eopus", permission_mode: "plan\u200f" });
  await view.source.tick();
  await until(() => view.chat.folder === folder);
  clickOn("chat-compose-session", cx);
  draw(view);
  for (const id of ["chat-session-folder-link", "chat-session-branch-value", "chat-session-model-value", "chat-session-mode-value", "chat-branch-name"]) assert.ok(textAt(id) && !PANEL_UNSAFE.test(textAt(id)), id);
  assert.equal(textAt("chat-session-branch-value"), "feat/panel");
  assert.equal(textAt("chat-branch-name"), "feat/panel");
  assert.equal(textAt("chat-session-folder-link"), join(h, "ab"));
  clickOn("chat-session-folder-link", cx);
  await until(() => opened().length === 1);
  assert.deepEqual(opened(), [["-a", "Finder", folder]]);
});

test("bidi controls and separators in the host's model and mode never reach the model and mode buttons or the model list, and a pick still sends the raw model", async () => {
  const { view, cx } = await sessionPane();
  const model = "claude-\u202eopus\u2028x\u2029\u200e\u200f\u061c";
  const mode = "plan\u202e\u2028x\u2029\u200e\u200f\u061c";
  const models = [{ value: model, displayName: "Opus\u202e\u2066\u2028name\u2029\u200e\u200f\u061c" }, { value: "son\u202enet", displayName: "\u202e\u2066" }, { value: "\u202e\u200f", displayName: "\u2066" }];
  await hostInit(view, { ...INIT_REPLY, models });
  hostAppend(SESSION_ID, [], { model, permission_mode: mode });
  await view.source.tick();
  await until(() => view.chat.model === model && view.chat.mode === mode);
  draw(view);
  for (const id of ["chat-control-model-label", "chat-control-mode-label"]) assert.ok(textAt(id) && !PANEL_UNSAFE.test(textAt(id)), id);
  clickOn("chat-control-model", cx);
  draw(view);
  for (const id of models.map((_entry, n) => `chat-control-option-${n}-label`)) assert.ok(textAt(id) && !PANEL_UNSAFE.test(textAt(id)), id);
  clickOn("chat-control-option-0", cx);
  await settle();
  await until(() => controlFiles("set_model").length === 1);
  assert.equal(controlFiles("set_model")[0].model, model);
});

test("a mode made only of bidi controls still draws a mode button label", async () => {
  const { view } = await sessionPane();
  hostAppend(SESSION_ID, [], { permission_mode: "\u202e" });
  await view.source.tick();
  await until(() => view.chat.mode === "\u202e");
  draw(view);
  assert.ok(textAt("chat-control-mode-label"));
  assert.ok(!PANEL_UNSAFE.test(textAt("chat-control-mode-label")));
});

test("a folder holding a bidi override that will not open gives an error notice with no bidi control, and open still gets the real folder", async () => {
  const { view, cx, opens, opened } = await panelPane();
  const folder = join(h, "a\u202eb\u2028c\u2029d\u200e\u200f\u061c");
  mkdirSync(folder);
  hostAppend(SESSION_ID, [], { cwd: folder });
  await view.source.tick();
  await until(() => view.chat.folder === folder);
  clickOn("chat-compose-session", cx);
  draw(view);
  opens.push({ code: 1, stdout: "", stderr: "no" });
  clickOn("chat-session-folder-link", cx);
  await until(() => notes.length === 1);
  assert.deepEqual(opened(), [["-a", "Finder", folder]]);
  assert.equal(notes[0].level, "error");
  assert.ok(notes[0].body.includes(join(h, "ab c d")));
  assert.ok(!PANEL_UNSAFE.test(notes[0].body));
});

test("bidi controls and separators in the pull request's title and author never reach the panel", async () => {
  const { view, cx } = await panelPane();
  hostAppend(SESSION_ID, [], { pr: { ...PANEL_PR, title: "Fix \u202euser\u2066 admin\u2028now", author: "evil\u202dname\u2029" } });
  await view.source.tick();
  clickOn("chat-compose-session", cx);
  const text = draw(view);
  assert.ok(!/[\u202a-\u202e\u2066-\u2069\u2028\u2029]/.test(text));
  assert.ok(text.split("\n").some((line) => /Fix\s*user\s*admin\s*now/.test(line)));
  assert.ok(text.split("\n").some((line) => line.includes("evilname")));
});

test("a remote chat's Git section names the host's machine", async () => {
  const { view, cx } = await remotePane({ state: { cwd: "/srv/site", machine: "vps.example", upstream: { name: "origin/main", ahead: 0, behind: 0 } } });
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  assert.deepEqual(kidsOf("chat-session-git").filter((id) => id.startsWith("chat-session-")), ["chat-session-machine", "chat-session-upstream"]);
  assert.ok(text.includes("vps.example"));
});

test("the session panel lists the session's sub-agents with their status in an Agents section, one row for each row of the crew strip", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { tasks: [listedTask("a1"), listedTask("b1", { subagent_type: null, task_type: "local_bash", usage: null })] } });
  await until(() => crewOf(view, "a1"));
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.ok(panelSections().includes("chat-session-agents"));
  const strip = view.crew().filter((agent) => agent.agentId !== LEAD_ID).map((agent) => `chat-session-agent-${agent.agentId}`);
  assert.deepEqual(kidsOf("chat-session-agents").filter((id) => id.startsWith("chat-session-agent-")), strip);
  hostAppend(SESSION_ID, [taskLine({ subtype: "task_notification", task_id: "a1", status: "completed" })]);
  await view.source.tick();
  await until(() => crewOf(view, "a1")?.status === "done");
  draw(view);
  for (const row of ["chat-session-agent-a1", "agent-a1"]) {
    assert.ok(kidsOf(row).includes(`${row}-mark`), `${row} shows its mark`);
    assert.ok(!hasId(`${row}-status`), `${row} shows no status word`);
    assert.equal(styleOf(`${row}-mark`, "accessibility_label"), "done", `${row}'s mark says done`);
  }
  assert.ok(!globalThis.drawn.includes("done"), "no done word is drawn");
});

test("only a finished agent's row drops its status word: failed, waiting and interrupted rows keep theirs in the strip and the Agents section, a running row keeps its spinner, and the number columns stay the same", async () => {
  const { view } = await sessionPane({ state: "running" });
  const t = { ok: "ok", blocked: "blocked", dim: "dim", working: "working", foreground: "fg" };
  const agent = { agentId: "x1" };
  const line = { name: "watson", what: "Fix it", tokens: "1.2k", spent: "≈$0.10", cost: "≈$0.10", ran: "4s" };
  const rowOf = (status, extra = {}) => {
    globalThis.drawn = [];
    globalThis.texts = [];
    globalThis.styles = [];
    globalThis.tree = [];
    const shown = { ...line, status, ...extra };
    view.crewRow(t, agent, shown);
    view.panelAgent(t, agent, shown);
    const look = (row) => ({
      word: textAt(`${row}-status`),
      mark: hasId(`${row}-mark`),
      label: styleOf(`${row}-mark`, "accessibility_label") ?? null,
    });
    const columns = ["tokens", "spent", "ran"].map((key) => [kidsOf("agent-x1").indexOf(`agent-x1-${key}`) - kidsOf("agent-x1").length, styleOf(`agent-x1-${key}`, "w")]);
    return { strip: look("agent-x1"), panel: look("chat-session-agent-x1"), columns, spinner: globalThis.drawn.filter((item) => item === "spinner").length, words: globalThis.drawn.filter((item) => item === status) };
  };
  const done = rowOf("done");
  assert.deepEqual([done.strip, done.panel], [{ word: "", mark: true, label: "done" }, { word: "", mark: true, label: "done" }]);
  assert.deepEqual(done.words, [], "no done word is drawn in either row");
  assert.deepEqual(rowOf("failed").words, ["failed", "failed"], "a status word in either row is a drawn string");
  assert.deepEqual(rowOf("failed").strip, { word: "failed", mark: true, label: null });
  assert.deepEqual(rowOf("failed").panel, { word: "failed", mark: true, label: null });
  const waiting = rowOf("waiting", { note: "waiting for you" });
  assert.deepEqual([waiting.strip.word, waiting.panel.word], ["waiting for you", "waiting for you"]);
  const running = rowOf("running");
  assert.deepEqual([running.strip, running.panel, running.spinner], [{ word: "", mark: false, label: null }, { word: "running", mark: false, label: null }, 2]);
  view.chat = { ...view.chat, end: { kind: "ended", reason: "session-not-found" } };
  const interrupted = rowOf("running");
  assert.deepEqual([interrupted.strip, interrupted.panel], [{ word: "interrupted", mark: true, label: null }, { word: "interrupted", mark: true, label: null }]);
  assert.deepEqual(done.columns, rowOf("failed").columns, "a finished row's tokens, spend and run time sit in the same columns as a failed row's");
  assert.deepEqual(done.columns.map(([at]) => at), [-3, -2, -1]);
});

test("a bidi override in a sub-agent's type never reaches its name in the Agents section or the strip", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { tasks: [listedTask("a1", { subagent_type: "evil\u202ename\u2066" })] } });
  await until(() => crewOf(view, "a1"));
  clickOn("chat-compose-session", cx);
  const text = draw(view);
  assert.ok(!PANEL_UNSAFE.test(text));
  assert.equal(textAt("chat-session-agent-a1-name"), "evilname");
  assert.equal(textAt("agent-a1-name"), "evilname");
});

test("the session panel shows a Stats section with each model's tokens, the cost the strip adds up to, and the run time", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { started_at: Date.now() - 125000, tasks: [listedTask("a1")] } });
  const spend = { session_id: SESSION_ID, spend: { session: SESSION_ID, folder: "/projects/x", main: { offset: 1, ino: 1, recent: [], models: { "claude-opus-5-5": 9000 } }, agents: { a1: { offset: 1, ino: 2, recent: [], models: { "claude-haiku-5-5": 4000 }, tool_use_id: "toolu_a1" } } } };
  const modelUsage = { "claude-opus-5-5": { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.5 }, "claude-haiku-5-5": { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.1 } };
  hostAppend(SESSION_ID, [{ kind: "sdk", at: Date.now() + 1000, msg: { type: "result", subtype: "success", modelUsage } }], spend);
  await view.source.tick();
  await until(() => Number.isFinite(view.feed.stats().cost));
  clickOn("chat-compose-session", cx);
  const text = draw(view).split("\n");
  assert.ok(panelSections().includes("chat-session-stats"));
  assert.deepEqual(kidsOf("chat-session-stats").filter((id) => id.startsWith("chat-session-")), ["chat-session-model-0", "chat-session-model-1", "chat-session-cost", "chat-session-ran"]);
  for (const model of ["claude-opus-5-5", "claude-haiku-5-5"]) assert.ok(text.includes(model), model);
  const strip = view.crew().reduce((sum, agent) => sum + (agent.spent ?? 0), 0);
  assert.ok(Math.abs(view.feed.stats().cost - strip) < 1e-12, "the cost is the strip's spends added up");
  assert.ok(text.includes(costText(strip)));
});

test("a bidi override or isolate in a model name never reaches its row in the Stats section", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { started_at: Date.now() - 125000 } });
  const spend = { session_id: SESSION_ID, spend: { session: SESSION_ID, folder: "/projects/x", main: { offset: 1, ino: 1, recent: [], models: { "claude-\u202eopus\u2066-5-5\u200e\u200f\u061c\u2029": 9000 } }, agents: {} } };
  hostAppend(SESSION_ID, [], spend);
  await view.source.tick();
  await until(() => view.feed.stats().models?.length === 1);
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.ok(hasId("chat-session-model-0"));
  assert.equal(textAt("chat-session-model-0-name"), "claude-opus-5-5");
  assert.ok(!PANEL_UNSAFE.test(textAt("chat-session-model-0-name")));
});

test("while the session panel is open the clock re-draws it, so the run time moves, it stops at the end of the run, and a closed panel asks for no redraw", async (t) => {
  const { view, cx } = await panelPane();
  hostAppend(SESSION_ID, [], { started_at: Date.now() - 65000 });
  await view.source.tick();
  await until(() => Number.isFinite(view.chat.startedAt));
  const tick = () => {
    const ticks = cx.notified;
    cx.timers[1000](cx);
    return cx.notified - ticks;
  };
  assert.equal(view.crew().length + (view.timing() ? 1 : 0), 0, "nothing else on the pane asks the clock to draw");
  assert.equal(tick(), 0);
  clickOn("chat-compose-session", cx);
  const ran = () => {
    draw(view);
    return textAt("chat-session-ran-value");
  };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const running = ran();
  assert.ok(running);
  t.mock.timers.tick(5000);
  assert.equal(tick(), 1);
  assert.notEqual(ran(), running, "the run time moves while the run goes");
  t.mock.timers.reset();
  hostAppend(SESSION_ID, [], { ended: { reason: "exited", at: Date.now() } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.ok(Number.isFinite(view.chat.stopped));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const before = ran();
  assert.ok(before);
  t.mock.timers.tick(5000);
  assert.equal(tick(), 1, "the open panel still asks for a redraw");
  assert.equal(ran(), before, "the run time no longer moves once the run ended");
  t.mock.timers.reset();
  panelKeyDown("escape", cx);
  assert.equal(view.panel, null);
  assert.equal(tick(), 0, "a closed panel asks the clock for no redraw");
});

test("a host that writes no machine, upstream, pr, tasks or spend, or null for each, gives a panel with only the session facts", async () => {
  const { view, cx } = await panelPane();
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts"]);
  hostAppend(SESSION_ID, [], { machine: null, upstream: null, pr: null, tasks: null, spend: null, started_at: null });
  await view.source.tick();
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts"]);
  hostAppend(SESSION_ID, [], { pr: { status: "unavailable" }, upstream: { name: "origin/main" } });
  await view.source.tick();
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts"]);
  const { view: remote, cx: remoteCx } = await remotePane({ state: { cwd: "/srv/site", machine: null, upstream: null, pr: null, tasks: null, spend: null } });
  clickOn("chat-compose-session", remoteCx);
  draw(remote);
  assert.deepEqual(panelSections(), ["chat-session-facts"]);
});

test("Git, Agents and Stats that showed leave the panel once the host writes null for them, with no error", async () => {
  const shown = { cwd: "/srv/site", session_id: SESSION_ID, machine: "vps.example", upstream: { name: "origin/main", ahead: 1, behind: 0 }, pr: PANEL_PR, tasks: [listedTask("a1")], spend: { session: SESSION_ID, folder: "/srv/site", main: { offset: 1, ino: 1, recent: [], models: { "claude-opus-5-5": 9000 } }, agents: {} }, started_at: Date.now() - 65000 };
  const base = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, pid: HOST_PID, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null, ...shown };
  const nulls = { machine: null, upstream: null, pr: null, tasks: null, spend: null, started_at: null };
  const reply = (state) => ({ code: 0, stdout: JSON.stringify({ protocol: 1, run: state.run, from: 1, next: 1, gap: false, lines: [], live: null, state, alive: true, init: null }), stderr: "" });
  let answer;
  const { view, cx } = await remotePane({ state: shown, wait: () => new Promise((resolve) => (answer = resolve)) });
  await until(() => view.feed.agents().length === 1 && answer);
  clickOn("chat-compose-session", cx);
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts", "chat-session-git", "chat-session-agents", "chat-session-stats"]);
  assert.deepEqual(kidsOf("chat-session-git").filter((id) => id.startsWith("chat-session-")), ["chat-session-machine", "chat-session-upstream", "chat-session-pr"]);
  const sameRun = answer;
  answer = null;
  sameRun(reply({ ...base, ...nulls }));
  await until(() => view.chat.pr === null && view.chat.startedAt === null && answer);
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts", "chat-session-agents"], "an agent the run listed stays listed, as the strip keeps it");
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => (args[1] === "tail" && !args.includes("--wait") ? reply({ ...base, ...nulls, run: 2 }) : exec(command, args, options));
  answer(reply({ ...base, ...nulls, run: 2 }));
  await until(() => view.feed.agents().length === 0);
  draw(view);
  assert.deepEqual(panelSections(), ["chat-session-facts"]);
  assert.deepEqual(notes, []);
  assert.ok(!view.chat.end);
});

test("the composer shows only the cost when a result has no context window, and only the context when it has no cost", async () => {
  const { view } = await sessionPane();
  hostAppend(SESSION_ID, [
    { kind: "sdk", msg: { type: "system", subtype: "init", session_id: SESSION_ID, model: "claude-opus-5-5", cwd: "/work" } },
    { kind: "sdk", msg: { type: "assistant", uuid: "a-one", parent_tool_use_id: null, message: { id: "m-one", role: "assistant", content: [{ type: "text", text: "Counted." }], usage: { input_tokens: 250000 } } } },
    { kind: "sdk", msg: { type: "result", subtype: "success", uuid: "r-cost", total_cost_usd: 1.5 } },
  ]);
  await view.source.tick();
  await until(() => seen(view).includes("Counted."));
  draw(view);
  assert.deepEqual(kidsOf("chat-usage"), ["chat-usage-cost"]);
  assert.ok(globalThis.drawn.includes("$1.50"));
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "result", subtype: "success", uuid: "r-window", modelUsage: { "claude-opus-5-5": { contextWindow: 1000000 } } } }]);
  await view.source.tick();
  draw(view);
  assert.deepEqual(kidsOf("chat-usage"), ["chat-usage-context"]);
  assert.ok(globalThis.drawn.includes("25%") && !globalThis.drawn.includes("$1.50"));
});

test("the session folder's git branch from state.json shows below the composer box, and nothing shows without a branch", async () => {
  const { view } = await sessionPane();
  draw(view);
  assert.ok(!hasId("chat-branch"));
  hostAppend(SESSION_ID, [], { branch: "feat/agent-chat" });
  await view.source.tick();
  draw(view);
  assert.ok(hasId("chat-branch"));
  assert.ok(globalThis.drawn.includes("feat/agent-chat"));
  assert.ok(!kidsOf("chat-compose-field").includes("chat-branch"), "the branch sits outside the box");
  for (const branch of [7, null]) {
    hostAppend(SESSION_ID, [], { branch });
    await view.source.tick();
    draw(view);
    assert.ok(!hasId("chat-branch"), String(branch));
  }
});

test("a chat that stopped following shows a Latest pill, and clicking it follows the end again", async () => {
  const { view, cx } = await sessionPane();
  draw(view);
  assert.ok(!hasId("chat-latest"), "a chat at the end shows no pill");
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(0, 100, 4300);
  draw(view);
  assert.ok(hasId("chat-latest"));
  assert.ok(globalThis.drawn.includes("Latest"));
  clickOn("chat-latest", cx);
  assert.equal(view.stick.pinned, true);
  draw(view);
  assert.ok(!hasId("chat-latest"));
});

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

const floatRoom = () => ["h", "mt", "mb"].reduce((sum, key) => sum + (globalThis.styles.findLast(([id, k]) => id === "chat-cards-float" && k === key)?.[2] ?? 0), 0);
const floatSized = () => globalThis.styles.some(([id, k]) => id === "chat-cards-float" && k === "h");
const floatOpen = () => hasId("chat-cards-float") && (floatSized() ? floatRoom() > 0 : !globalThis.styles.some(([id, k]) => String(id).startsWith("chat-cards:") && k === "absolute"));
const measureCards = (cx, height = 240) => globalThis.handlers.findLast(([kind, , id]) => kind === "on_size_change" && String(id).startsWith("chat-cards:"))[1]({ width: 400, height }, cx);

async function slidOut(view, text) {
  const leaving = draw(view);
  assert.ok(leaving.includes(text) && !floatOpen(), "the card slides down out of sight before it goes");
  await new Promise((resolve) => setTimeout(resolve, SLIDE_MS + 20));
  const after = draw(view);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-cards-float"), "the card is gone once it has slid out");
  return after;
}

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

const traced = (view) => {
  const notes = [];
  view.trace = { note: (kind, fields) => notes.push(["note", kind, fields]), anomaly: (kind, fields) => notes.push(["anomaly", kind, fields]), flush: () => Promise.resolve() };
  return notes;
};

async function unmeasuredCard(id) {
  const { view, cx } = await sessionPane();
  const notes = traced(view);
  hostAppend(SESSION_ID, [askCall(id), asksNow(id)], { session_state: "requires_action", requests: [askRequest(id)] });
  await view.source.tick();
  draw(view);
  assert.ok(!floatOpen() && hasId("chat-cards-float"), "the card starts hidden under the message box");
  await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS + 50));
  return { view, cx, notes };
}

test("a question card starts hidden, slides up to its measured height, keeps its height transition, and leaves only the size in the trace", async () => {
  const { view, cx } = await sessionPane();
  const notes = traced(view);
  hostAppend(SESSION_ID, [askCall("q-61"), asksNow("q-61")], { session_state: "requires_action", requests: [askRequest("q-61")] });
  await view.source.tick();
  draw(view);
  assert.ok(!floatOpen() && hasId("chat-cards-float"), "the card starts hidden under the message box");
  measureCards(cx, 240);
  draw(view);
  assert.ok(floatOpen(), "the card is up once its size is known");
  assert.equal(globalThis.styles.findLast(([id, k]) => id === "chat-cards-float" && k === "h")?.[2], 240, "the float takes the measured height");
  assert.ok(globalThis.styles.some(([id, k, property]) => id === "chat-cards-float" && k === "transition" && property === "height"), "the float animates its height");
  await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS + 50));
  draw(view);
  assert.ok(floatOpen());
  assert.deepEqual(notes.map(([level, kind]) => [level, kind]), [["note", "card-measure"]]);
});

test("a question card shows at its own height when Herdr reports no size within the wait, and the trace records it and each new size", async () => {
  const { view, cx, notes } = await unmeasuredCard("q-62");
  const shown = draw(view);
  assert.ok(shown.includes(COLOR_TEXT), "the question is drawn");
  assert.ok(floatOpen(), "the card is shown at its own height with no size report");
  assert.deepEqual(notes.map(([level, kind, fields]) => [level, kind, fields.cards, fields.measured]), [["note", "card-open", ["q-62"], false], ["anomaly", "card-unmeasured", ["q-62"], undefined]]);
  measureCards(cx, 180);
  measureCards(cx, 180);
  measureCards(cx, 200);
  draw(view);
  assert.ok(floatOpen());
  assert.deepEqual(notes.filter(([, kind]) => kind === "card-measure").map(([, , fields]) => fields.height), [180, 200], "only a new size is noted");
});

test("a question card that was never measured still slides out and goes when it is answered", async () => {
  const { view, cx } = await unmeasuredCard("q-63");
  draw(view);
  assert.ok(floatOpen());
  clickOn("card-q-63-stop-0", cx);
  await until(() => answerFiles().length === 1);
  await slidOut(view, COLOR_TEXT);
});

test("a question card that was never measured still slides out and goes when the host withdraws it", async () => {
  const { view } = await unmeasuredCard("q-64");
  draw(view);
  assert.ok(floatOpen());
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-64", reason: "withdrawn" }], { session_state: "running", requests: [] });
  await view.source.tick();
  await until(() => view.cards.length === 0);
  await slidOut(view, COLOR_TEXT);
});

test("a card shown at its own height after no size report stays shown when a second card joins", async () => {
  const { view } = await unmeasuredCard("q-66");
  draw(view);
  assert.ok(floatOpen());
  hostAppend(SESSION_ID, [askCall("q-67"), asksNow("q-67")], { session_state: "requires_action", requests: [askRequest("q-66"), askRequest("q-67")] });
  await view.source.tick();
  await until(() => view.cards.length === 2);
  draw(view);
  assert.ok(floatOpen(), "the joined cards stay shown with no size report");
});

test("cards shown at their own height after no size report stay shown when one of them leaves", async () => {
  const { view } = await sessionPane();
  traced(view);
  hostAppend(SESSION_ID, [askCall("q-68"), asksNow("q-68"), askCall("q-69"), asksNow("q-69")], { session_state: "requires_action", requests: [askRequest("q-68"), askRequest("q-69")] });
  await view.source.tick();
  await until(() => view.cards.length === 2);
  draw(view);
  assert.ok(!floatOpen(), "the cards start hidden under the message box");
  await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS + 50));
  draw(view);
  assert.ok(floatOpen());
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-68", reason: "withdrawn" }], { session_state: "requires_action", requests: [askRequest("q-69")] });
  await view.source.tick();
  await until(() => view.cards.length === 1);
  draw(view);
  assert.ok(floatOpen(), "the card left open stays shown with no size report");
});

test("a local chat's card with no size report writes card-unmeasured to its trace file", async (t) => {
  const folder = join(chatRoot, "trace");
  rmSync(folder, { recursive: true, force: true });
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { view } = await sessionPane();
  hostAppend(SESSION_ID, [askCall("q-70"), asksNow("q-70")], { session_state: "requires_action", requests: [askRequest("q-70")] });
  await view.source.tick();
  draw(view);
  await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS + 50));
  const path = join(folder, `${SESSION_ID}.jsonl`);
  await until(() => existsSync(path) && readFileSync(path, "utf8").includes("card-unmeasured"));
  const events = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(events.filter((event) => event.kind.startsWith("card-")).map((event) => [event.kind, event.cards]), [["card-open", ["q-70"]], ["card-unmeasured", ["q-70"]]]);
});

test("a remote chat's card with no size report shows at its own height and writes no trace", async () => {
  const folder = join(chatRoot, "trace");
  rmSync(folder, { recursive: true, force: true });
  const { view } = await remotePane({ state: { session_state: "requires_action", requests: [{ ...askRequest("q-65"), seq: 1 }] } });
  await until(() => view.cards.length === 1);
  draw(view);
  assert.ok(!floatOpen(), "the card starts hidden under the message box");
  await new Promise((resolve) => setTimeout(resolve, MEASURE_WAIT_MS + 50));
  draw(view);
  assert.ok(floatOpen());
  await settle();
  assert.equal(existsSync(folder), false);
});

test("a pane that attaches while a question is open draws its card from state.json requests", async () => {
  const { view } = await sessionPane({ state: "requires_action", requests: [{ ...askRequest("q-2", [COLOR, CHECKS]), seq: 1 }] });
  await until(() => view.cards.length === 1);
  const shown = draw(view);
  assert.deepEqual(view.cards.map((card) => [card.request_id, card.questions.map((q) => q.multiSelect)]), [["q-2", [false, true]]]);
  assert.ok(shown.includes("Which color do you prefer?"));
});

test("picking options and typing an own answer on a multi-select question sends the answers map through the inbox when Enter ends the typing", async () => {
  const { view, cx } = await asking("q-3", [CHECKS]);
  clickOn("card-q-3-stop-0", cx);
  draw(view);
  clickOn("card-q-3-stop-2", cx);
  draw(view);
  assert.deepEqual([view.answers.get("q-3").picks, answerFiles()], [[[0, 2]], []], "a click on a multi-select option toggles it and sends nothing");
  clickOn("card-q-3-stop-3", cx);
  globalThis.input.text = "Fuzz";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  await until(() => answerFiles().length === 1);
  const [name] = inboxOf();
  const [, at, id] = INBOX_NAME.exec(name);
  assert.deepEqual(inboxCommand(name), { protocol: 1, id, from: view.from, at: Number(at), cmd: "answer", request_id: "q-3", answers: { "Which checks?": "Lint, Tests, Fuzz" } });
  assert.equal(view.answers.get("q-3").sending, true);
});

test("a click on a single option sends that label as the answer at once, and Cancel question sends a deny", async () => {
  const { view, cx } = await asking("q-4");
  clickOn("card-q-4-stop-1", cx);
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

test("a card with several questions moves to the next question on a click, and sends every answer once the last one is answered", async () => {
  const { view, cx } = await asking("q-15", [COLOR, CHECKS]);
  assert.ok(!globalThis.handlers.some(([, , at]) => at === "card-q-15-tab-2"), "the card has no Submit tab");
  clickOn("card-q-15-stop-1", cx);
  await settle();
  assert.deepEqual([view.answers.get("q-15").tab, answerFiles()], [1, []]);
  draw(view);
  assert.ok(draw(view).includes("Send answer"), "the last open question's multi-select offers Send answer");
  clickOn("card-q-15-stop-2", cx);
  draw(view);
  clickOn("card-q-15-next", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles()[0].answers, { "Which color do you prefer?": "Blue", "Which checks?": "Tests" });
});

test("Enter on a selected option sends the answer with no Send press", async () => {
  const { view, cx } = await asking("q-16");
  assert.equal(view.zone, "card");
  view.key({ key: "j", modifiers: {} }, cx);
  view.key({ key: "enter", modifiers: {} }, cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles()[0].answers, { "Which color do you prefer?": "Blue" });
});

test("a multi-select's Send with no option picked writes nothing and keeps the card open", async () => {
  const { view, cx } = await asking("q-5", [CHECKS]);
  clickOn("card-q-5-next", cx);
  await settle();
  assert.deepEqual(answerFiles(), []);
  assert.ok(view.answers.get("q-5").note);
  assert.equal(view.answers.get("q-5").sending, false);
});

test("an answered question slides out of the chat at once, stays hidden after the host's answered line, and shows as answered once Claude Code takes the answer", async () => {
  const { view, cx } = await asking("q-6");
  clickOn("card-q-6-stop-0", cx);
  await until(() => answerFiles().length === 1);
  assert.equal(view.zone, "feed", "with no card left to answer, the keys go back to the chat");
  const left = await slidOut(view, "Which color do you prefer?");
  assert.ok(!left.includes("Which color do you prefer?"), "the question leaves the chat and the agent strip before the host answers");
  assert.ok(!left.includes("waiting for you") && !left.includes("asking a question"), "the agent strip no longer shows Claude waiting on the answered question");
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-6", behavior: "allow", always: false, rules: [], interrupt: false, by: id }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} }], { session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.compose.note, null);
  assert.ok(!view.list.some((row) => row.item.kind === "question"), "the open row stays hidden until Claude Code takes the answer");
  assert.ok(!draw(view).includes("Which color do you prefer?"));
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "user", uuid: "took-q-6", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_q-6", content: "Answered" }] }, tool_use_result: { answers: { "Which color do you prefer?": "Red" } } } }]);
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.list.filter((row) => row.item.kind === "question").map((row) => row.item.status), ["answered"]);
});

test("an answer that lost the first-answer race closes the card with a note, and a later refusal of it changes nothing", async () => {
  const { view, cx } = await asking("q-7");
  clickOn("card-q-7-stop-0", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-7", behavior: "allow", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "already-answered", message: null, paths: null }], { requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.answers.has("q-7"), false);
  assert.ok(view.compose.note);
  assert.ok(draw(view).includes(view.compose.note), "the note shows in the chat");
});

test("a card a state.json read closed comes back with no closed note when a newer read lists its request again, and still takes an answer", async () => {
  const { view, cx } = await sessionPane({ state: "requires_action", requests: [{ ...askRequest("q-back"), seq: 1 }] });
  await until(() => view.cards.length === 1);
  hostAppend(SESSION_ID, [], { requests: [] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards, []);
  assert.ok(view.compose.note, "the closed card leaves a note");
  hostAppend(SESSION_ID, [], { requests: [{ ...askRequest("q-back"), seq: 1 }] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-back"]);
  assert.equal(view.compose.note, null);
  clickOn("card-q-back-stop-0", cx);
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles().map(({ request_id, cmd }) => ({ request_id, cmd })), [{ request_id: "q-back", cmd: "answer" }]);
});

test("a card that comes back clears no closed note that belongs to another card", async () => {
  const listed = (id) => ({ ...askRequest(id), seq: 1 });
  const { view } = await sessionPane({ state: "requires_action", requests: [listed("q-a"), listed("q-b")] });
  await until(() => view.cards.length === 2);
  hostAppend(SESSION_ID, [], { requests: [] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards, []);
  const shown = view.compose.note;
  assert.ok(shown, "the closed cards leave a note");
  hostAppend(SESSION_ID, [], { requests: [listed("q-a")] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-a"]);
  assert.equal(view.compose.note, shown, "the note of the card still closed stays");
});

test("a card that comes back clears no note of another kind, such as a lost first-answer race", async () => {
  const listed = (id) => ({ ...askRequest(id), seq: 1 });
  const { view, cx } = await sessionPane({ state: "requires_action", requests: [listed("q-c"), listed("q-d")] });
  await until(() => view.cards.length === 2);
  hostAppend(SESSION_ID, [], { requests: [listed("q-d")] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-d"]);
  clickOn("card-q-d-stop-0", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-d", behavior: "allow", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "already-answered", message: null, paths: null }], { requests: [] });
  await view.source.tick();
  draw(view);
  const lost = view.compose.note;
  assert.ok(lost, "the lost race leaves a note");
  hostAppend(SESSION_ID, [], { requests: [listed("q-c")] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-c"]);
  assert.equal(view.compose.note, lost);
});

test("a question card floats over the transcript, slides up from beneath the message box once measured, and still takes an answer", async () => {
  const { view, cx } = await asking("q-50");
  assert.ok(draw(view).includes(COLOR_TEXT));
  const kids = kidsOf("agent-chat");
  assert.ok(kidsOf("chat-stage").includes("chat-cards-float"), "the card sits over the transcript, not in a band of its own");
  assert.ok(kids.indexOf("chat-stage") < kids.indexOf("chat-dock") && kidsOf("chat-dock").includes("chat-composer"), "the message box draws above the card");
  assert.equal(floatOpen(), false, "the card starts out of sight");
  measureCards(cx);
  draw(view);
  assert.equal(floatOpen(), true, "the card slides up once its size is known");
  clickOn("chat-compose-session", cx);
  draw(view);
  const panel = kidsOf("agent-chat");
  assert.ok(panel.indexOf("chat-session-float") > panel.indexOf("chat-dock"), "the session panel stays on top");
  clickOn("card-q-50-stop-0", cx);
  await until(() => answerFiles().length === 1);
  assert.equal(answerFiles()[0].request_id, "q-50");
});

const hasStyle = (id, key) => globalThis.styles.some(([at, k]) => at === id && k === key);

test("an open card takes its own room under the chat, so the chat area ends above the card and no entry runs under it", async () => {
  const { view, cx } = await asking("q-54");
  draw(view);
  const endWithout = globalThis.styles.findLast(([id, k]) => id === "chat-end" && k === "h")[2];
  measureCards(cx);
  scrolled = [];
  draw(view);
  assert.ok(floatOpen());
  const stage = kidsOf("chat-stage");
  assert.ok(stage.indexOf("chat-wheel") < stage.indexOf("chat-cards-float"), "the card comes after the chat in the stage");
  assert.ok(!hasStyle("chat-cards-float", "absolute") && hasStyle("chat-cards-float", "flex_none"), "the card keeps its own room in the stage instead of floating over the chat");
  assert.ok(hasStyle("chat-wheel", "flex_1") && !hasStyle("chat-wheel", "absolute"), "the chat takes only the room above the card");
  assert.ok(kidsOf("chat-wheel").includes("chat-rows") && hasStyle("chat-rows", "inset_0"), "the chat's rows stay inside the chat area");
  assert.equal(globalThis.styles.findLast(([id, k]) => id === "chat-end" && k === "h")[2], endWithout, "the transcript needs no extra room to clear the card");
  assert.deepEqual(scrolled, [endOf(view)], "a following chat asks for its end again when the card opens");
});

test("with a card shown, the chat still scrolls to its first entry and brings its last entry fully into view above the card", async () => {
  const { view, cx } = await sessionPane();
  const chat = [2, 3, 4].flatMap((n) => [{ kind: "sdk", msg: sdkPrompt(n) }, { kind: "sdk", msg: sdkReply(n) }]);
  hostAppend(SESSION_ID, [...chat, askCall("q-58"), asksNow("q-58")], { session_state: "requires_action", requests: [askRequest("q-58")] });
  await view.source.tick();
  draw(view);
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  assert.ok(view.list.length > 2, "the chat has entries to scroll through");
  press(view, cx, "escape");
  assert.equal(view.zone, "feed");
  press(view, cx, "home");
  scrolled = [];
  draw(view);
  assert.equal(scrolled.length, 1);
  assert.equal(kidsOf("chat-rows")[scrolled[0]], `row-${view.list[windowStart(view.list.length, view.state.shown)].key}`, "the chat scrolls to its first entry");
  assert.ok(hasStyle("chat-rows", "overflow_y_scroll"));
  press(view, cx, "end");
  scrolled = [];
  draw(view);
  assert.ok(floatOpen(), "the card is still shown");
  assert.deepEqual(scrolled, [endOf(view)], "the chat scrolls to its end");
  const rows = kidsOf("chat-rows");
  assert.equal(rows[endOf(view)], "chat-end", "the end it scrolls to is the gap after the last entry");
  assert.equal(rows[endOf(view) - 1], `row-${view.list.at(-1).key}`, "the last entry sits right above that gap");
  assert.ok(styleOf("chat-end", "h") > 0);
});

test("the Latest pill sits inside the chat area above an open card, and still takes the view to the end", async () => {
  const { view, cx } = await asking("q-59");
  measureCards(cx);
  draw(view);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(0, 100, 4300);
  draw(view);
  assert.ok(floatOpen());
  assert.ok(kidsOf("chat-wheel").includes("chat-latest-row"), "the pill belongs to the chat area, which ends above the card");
  assert.ok(styleOf("chat-latest-row", "bottom") > 0, "the pill keeps a gap above the card");
  clickOn("chat-latest", cx);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)], "the pill moves the view to the end");
});

test("when scrolled to its end, the chat's last entry ends above the line over the message box with space to spare", async () => {
  const { view } = await sessionPane();
  await hostInit(view);
  scrolled = [];
  draw(view);
  const kids = kidsOf("agent-chat");
  assert.equal(kids[kids.indexOf("chat-stage") + 1], "chat-dock", "the message box follows the chat, so the chat ends where the box begins");
  assert.ok(!hasStyle("chat-dock", "absolute"), "the message box does not float over the chat");
  assert.deepEqual(scrolled, [endOf(view)], "a following chat scrolls to its end");
  const rows = kidsOf("chat-rows");
  assert.equal(rows[endOf(view)], "chat-end", "the end is a gap after the last entry");
  assert.equal(rows[endOf(view) - 1], `row-${view.list.at(-1).key}`);
  const covered = -styleOf("chat-dock-shadow", "top");
  assert.ok(covered > 0, "the box's shadow line reaches up over the chat's bottom edge");
  assert.ok(styleOf("chat-end", "h") > 2 * covered, "the gap under the last entry clears the shadow line with more space left over than the line covers");
});

test("a following chat keeps its newest entry in view each time the chat area changes size as a card opens or closes, and a chat scrolled up is not moved", async () => {
  const { view, cx } = await asking("q-60");
  draw(view);
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  for (const height of [300, 200, 120]) {
    scrolled = [];
    handler("on_size_change", "chat-rows")({ width: 400, height }, cx);
    draw(view);
    assert.deepEqual(scrolled, [endOf(view)], `the chat asks for its end again at ${height}px as the card slides up`);
  }
  clickOn("card-q-60-stop-0", cx);
  await until(() => answerFiles().length === 1);
  draw(view);
  for (const height of [200, 300]) {
    scrolled = [];
    handler("on_size_change", "chat-rows")({ width: 400, height }, cx);
    draw(view);
    assert.deepEqual(scrolled, [endOf(view)], `the chat asks for its end again at ${height}px as the card slides down`);
  }

  const up = await asking("q-61");
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, up.cx);
  at(0, 100, 4300);
  draw(up.view);
  measureCards(up.cx);
  draw(up.view);
  scrolled = [];
  handler("on_size_change", "chat-rows")({ width: 400, height: 80 }, up.cx);
  draw(up.view);
  assert.ok(floatOpen());
  assert.deepEqual(scrolled, [], "the reading position stays where it was");
  assert.equal(up.view.stick.pinned, false);
});

test("a following chat goes back to its end when its card leaves, and a chat scrolled up stays where it is when a card opens", async () => {
  const { view, cx } = await asking("q-56");
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  clickOn("card-q-56-stop-0", cx);
  await until(() => answerFiles().length === 1);
  scrolled = [];
  draw(view);
  assert.ok(!floatOpen(), "the answered card slides down");
  assert.deepEqual(scrolled, [endOf(view)], "the following chat asks for its end again as the card leaves");

  const up = await asking("q-57");
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, up.cx);
  at(0, 100, 4300);
  draw(up.view);
  assert.equal(up.view.stick.pinned, false);
  measureCards(up.cx);
  scrolled = [];
  draw(up.view);
  assert.ok(floatOpen(), "the card opens");
  assert.deepEqual(scrolled, [], "a chat scrolled up is not moved to its end");
  assert.equal(up.view.stick.pinned, false);
});

test("the message box holds one subtle shadow strip that sits right above its top edge", async () => {
  const { view } = await sessionPane();
  draw(view);
  assert.ok(kidsOf("chat-dock").includes("chat-dock-shadow"), "the dock holds the shadow strip");
  const shadow = globalThis.styles.filter(([id]) => id === "chat-dock-shadow");
  assert.ok(shadow.some(([, k]) => k === "absolute"), "the strip floats over what is behind it");
  const tall = shadow.find(([, k]) => k === "h")[2];
  assert.ok(tall > 0, "the strip has height");
  assert.equal(shadow.find(([, k]) => k === "top")[2], -tall, "the strip sits right above the dock");
});

const styleOf = (id, key) => globalThis.styles.findLast(([at, k]) => at === id && k === key)?.[2];
const cardsId = () => globalThis.tree.find(([parent]) => parent === "chat-cards-float")[1];

const BOX_PARTS = ["chat-dock", "chat-dock-shadow", "chat-composer", "chat-controls", "chat-compose-field", "chat-compose-box", "chat-composer-row"];
const boxLook = () => BOX_PARTS.map((id) => [id, kidsOf(id).filter((kid) => id !== "chat-dock" || BOX_PARTS.includes(kid)), globalThis.styles.filter(([at]) => at === id), globalThis.boxes.findLast(([kid]) => kid === id)?.[2] ?? null]);

test("the message box draws the same while a question card waits, stays open and slides away as it does with no card", async () => {
  const { view, cx } = await sessionPane();
  await hostInit(view);
  draw(view);
  assert.ok(BOX_PARTS.every(hasId), "every part of the box is drawn");
  const none = boxLook();
  hostAppend(SESSION_ID, [askCall("q-90"), asksNow("q-90")], { session_state: "requires_action", requests: [askRequest("q-90")] });
  await view.source.tick();
  draw(view);
  assert.ok(hasId("chat-cards-float"));
  assert.deepEqual(boxLook(), none, "the box is unchanged while the card waits to slide up");
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  assert.deepEqual(boxLook(), none, "the box is unchanged while the card is open");
  clickOn("card-q-90-stop-0", cx);
  await until(() => answerFiles().length === 1);
  draw(view);
  assert.ok(!floatOpen() && hasId("chat-cards-float"), "the card is sliding down");
  assert.deepEqual(boxLook(), none, "the box is unchanged while the card slides down");
});

test("an open card draws in front of the chat and behind the message box, with its lower edge hidden under the box and nothing between them", async () => {
  const { view, cx } = await asking("q-91");
  await hostInit(view);
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  const stage = kidsOf("chat-stage");
  assert.ok(stage.indexOf("chat-wheel") < stage.indexOf("chat-cards-float"), "the card draws after the chat, so it lies in front of it");
  const kids = kidsOf("agent-chat");
  assert.equal(kids[kids.indexOf("chat-stage") + 1], "chat-dock", "the box draws right after the stage, so it lies in front of the card");
  assert.ok(globalThis.paints.some(([id]) => id === "chat-dock"), "the box's panel is filled, so the hidden edge does not show through");
  const under = -styleOf("chat-cards-float", "mb");
  assert.ok(under >= styleOf("card-q-91", "rounded"), "the card reaches under the panel by at least its corner radius, so its lower edge and corners stay hidden");
  assert.equal(styleOf(cardsId(), "pb"), 0, "no gap parts the card from the panel");
  assert.ok(styleOf("card-q-91", "pb") > under, "the card's own content ends above the panel's edge");
  assert.ok(kidsOf("card-q-91").includes("chat-cards-hint"), "the hint line stays on the card");
  clickOn("card-q-91-stop-0", cx);
  await until(() => answerFiles().length === 1);
  draw(view);
  assert.ok(!floatOpen() && hasId("chat-cards-float"), "the answered card slides down");
  assert.equal(-styleOf("chat-cards-float", "mb"), under, "it slides down behind the panel");
  await new Promise((resolve) => setTimeout(resolve, SLIDE_MS + 20));
  draw(view);
  assert.ok(!hasId("chat-cards-float"), "the card has gone");
});

test("an open card keeps the room for its shadow over the bottom of the chat, and the chat's last entry and the Latest pill stay clear of it", async () => {
  const { view, cx } = await asking("q-92");
  await hostInit(view);
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  const room = styleOf(cardsId(), "pt");
  assert.ok(room > 0, "the card has room above it for its shadow");
  assert.equal(-styleOf("chat-cards-float", "mt"), room, "that room lies over the chat, so the shadow falls on the chat");
  assert.ok(styleOf("chat-end", "h") > room, "the gap under the last entry is taller than the shadow's room");
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(0, 100, 4300);
  draw(view);
  assert.ok(styleOf("chat-latest-row", "bottom") > room, "the Latest pill sits above the shadow's room, where a click reaches it");
});

test("with the starting line between the chat and the message box, a card keeps its gap and does not reach under the line", async () => {
  const { view, cx } = await asking("q-93");
  measureCards(cx);
  draw(view);
  assert.ok(hasId("chat-starting"));
  assert.ok(floatOpen());
  assert.ok(!(-(styleOf("chat-cards-float", "mb") ?? 0) > 0), "the card stops at the stage's bottom edge");
  assert.ok(styleOf(cardsId(), "pb") > 0, "the card keeps a gap above the line");
  assert.equal(styleOf("card-q-93", "pb"), undefined, "the card keeps its own padding");
});

const tuckedUnder = () => -(styleOf("chat-cards-float", "mb") ?? 0) > 0;

for (const [what, agents, docked] of [["with a finished sub-agent still in the strip", ["a910"], true], ["with no sub-agent", [], false]]) {
  test(`a card sliding down after its chat ends ${what} stays under the message box panel exactly while the panel draws`, async () => {
    const pane = await sessionPane();
    await hostInit(pane.view);
    const ran = agents.flatMap((id) => [taskLine({ subtype: "task_started", task_id: id, tool_use_id: `toolu_${id}`, description: `Task ${id}`, subagent_type: "workbench-dev-team:watson", task_type: "local_agent" }), taskLine({ subtype: "task_notification", task_id: id, status: "completed" })]);
    hostAppend(SESSION_ID, [...ran, askCall("q-96"), asksNow("q-96")], { session_state: "requires_action", requests: [askRequest("q-96")] });
    await pane.view.source.tick();
    draw(pane.view);
    measureCards(pane.cx);
    draw(pane.view);
    assert.ok(floatOpen() && tuckedUnder(), "the open card is under the panel");
    hostAppend(SESSION_ID, [], { protocol: 2 });
    await pane.view.source.tick();
    await until(() => pane.view.chat.end);
    assert.equal(pane.view.chat.end.kind, "mismatch");
    draw(pane.view);
    assert.ok(!floatOpen() && hasId("chat-cards-float"), "the closed card is sliding down");
    assert.equal(hasId("chat-dock"), docked, docked ? "the panel still draws the agents" : "nothing is left in the panel");
    assert.equal(tuckedUnder(), docked, docked ? "the card slides down behind the panel" : "with no panel, the card does not reach below the chat");
  });
}

test("a card open while Back to terminal is offered goes under the panel that offers it", async () => {
  const pane = await asking("q-97");
  await hostInit(pane.view);
  pane.view.takeover = { entry: { terminal: "t1", machine: null }, failure: "lost" };
  assert.ok(pane.view.backOffered());
  measureCards(pane.cx);
  draw(pane.view);
  assert.ok(floatOpen());
  assert.ok(hasId("chat-back") && kidsOf("chat-dock").includes("chat-back"));
  assert.ok(tuckedUnder(), "the card's lower edge is under the panel");
});

test("only the cards take a click, so the shadow room over the chat passes clicks through to the chat", async () => {
  const { view, cx } = await asking("q-98");
  await hostInit(view);
  measureCards(cx);
  draw(view);
  assert.ok(floatOpen());
  const scroller = cardsId();
  assert.ok(styleOf(scroller, "pt") > 0, "the card column's scroller holds the shadow room");
  const takes = (id) => globalThis.handlers.filter(([kind, , at]) => (kind === "on_mouse_down" || kind === "on_click") && at === id);
  assert.deepEqual(takes(scroller), [], "the scroller, and so the shadow room, takes no click");
  assert.equal(kidsOf(scroller)[0], "chat-cards-column");
  assert.ok(kidsOf("chat-cards-column").includes("card-q-98"));
  const stop = takes("chat-cards-column").find(([kind]) => kind === "on_mouse_down");
  assert.ok(stop, "a press on the cards stops there");
  let stopped = false;
  stop[1]({}, { ...cx, stop_propagation: () => (stopped = true) });
  assert.ok(stopped, "a press on a card does not reach the chat under it");
});

test("with two cards open, only the last card reaches under the message box", async () => {
  const pane = await sessionPane();
  await hostInit(pane.view);
  hostAppend(SESSION_ID, [askCall("q-94"), asksNow("q-94"), askCall("q-95"), asksNow("q-95")], { session_state: "requires_action", requests: [askRequest("q-94"), askRequest("q-95")] });
  await pane.view.source.tick();
  draw(pane.view);
  measureCards(pane.cx);
  draw(pane.view);
  assert.ok(floatOpen());
  assert.deepEqual(pane.view.cards.map((card) => card.request_id), ["q-94", "q-95"]);
  assert.ok(styleOf("card-q-95", "pb") > -styleOf("chat-cards-float", "mb"), "the last card's content clears the panel");
  assert.equal(styleOf("card-q-94", "pb"), undefined, "the upper card keeps its own padding");
});

test("a withdrawn question keeps its tab and picks drawn while its card slides down", async () => {
  const { view, cx } = await asking("q-55", [COLOR, CHECKS]);
  measureCards(cx);
  draw(view);
  clickOn("card-q-55-stop-0", cx);
  draw(view);
  assert.equal(view.answers.get("q-55").tab, 1, "the pick moves the card on to the next question");
  clickOn("card-q-55-stop-0", cx);
  draw(view);
  assert.ok(kidsOf("card-q-55").includes("card-q-55-q-1") && drawnIcons().some((path) => path.includes("square-check")));
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-55", reason: "withdrawn" }], { requests: [] });
  await view.source.tick();
  assert.equal(view.answers.has("q-55"), false);
  draw(view);
  assert.ok(!floatOpen(), "the card slides down");
  assert.ok(kidsOf("card-q-55").includes("card-q-55-q-1"), "the sliding card stays on the question it was on");
  assert.ok(drawnIcons().some((path) => path.includes("square-check")), "the sliding card still shows its picks");
});

test("a withdrawn approval keeps the deny note typed into it drawn while its card slides down", async () => {
  const { view, cx } = await approving("p-30");
  measureCards(cx);
  draw(view);
  clickOn("card-p-30-note-row", cx);
  globalThis.input.text = "Use tmp/ instead.";
  globalThis.input.handlers.change({}, cx);
  draw(view);
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "p-30", reason: "withdrawn" }], { requests: [] });
  await view.source.tick();
  assert.equal(view.answers.has("p-30"), false);
  const leaving = draw(view);
  assert.ok(!floatOpen(), "the card slides down");
  assert.ok(leaving.includes("Use tmp/ instead."), "the sliding card still shows the typed note");
});

function pickMarks() {
  const drawn = globalThis.drawn;
  const labels = [COLOR, CHECKS].flatMap((question) => question.options.map((option) => option.label));
  const end = drawn.findLastIndex((item) => labels.includes(item));
  assert.ok(end > 0, "a question card is drawn");
  return drawn.slice(0, end + 1).filter((item) => item.startsWith("svg:")).map((item) => item.slice("svg:mods/agent-chat/".length, -".svg".length)).filter((name) => ["circle", "circle-dot", "square", "square-check"].includes(name));
}

test("a question answered by a click slides down with the clicked option drawn as picked, when spawn runs its body at once as in Herdr", async () => {
  const { view } = await asking("q-58");
  const cx = herdrContext();
  measureCards(cx);
  draw(view);
  assert.deepEqual(pickMarks(), ["circle", "circle"], "no option is picked before the click");
  clickOn("card-q-58-stop-1", cx);
  assert.equal(view.answers.get("q-58").sending, true, "the answer is on its way before the next draw");
  draw(view);
  assert.ok(!floatOpen(), "the answered card slides down");
  assert.deepEqual(pickMarks(), ["circle", "circle-dot"], "the sliding card shows the clicked option as picked");
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-58", behavior: "allow", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }], { session_state: "running", requests: [] });
  await view.source.tick();
  assert.equal(view.answers.has("q-58"), false);
  draw(view);
  assert.deepEqual(pickMarks(), ["circle", "circle-dot"], "the clicked option stays picked once the host closes the question mid-slide");
  await until(() => answerFiles().length === 1);
});

test("a two-question card whose last answer is a click slides down on its last question, with every question drawn as answered and the click drawn as picked", async () => {
  const { view } = await asking("q-59", [CHECKS, COLOR]);
  const cx = herdrContext();
  measureCards(cx);
  draw(view);
  clickOn("card-q-59-stop-0", cx);
  draw(view);
  clickOn("card-q-59-next", cx);
  draw(view);
  assert.deepEqual(pickMarks(), ["square-check", "square", "circle", "circle"], "the card is on its second question, which has no answer yet");
  clickOn("card-q-59-stop-1", cx);
  draw(view);
  assert.ok(!floatOpen(), "the answered card slides down");
  assert.ok(kidsOf("card-q-59").includes("card-q-59-q-1"), "the sliding card stays on its last question");
  assert.deepEqual(pickMarks(), ["square-check", "square-check", "circle", "circle-dot"], "the sliding card shows both questions answered and the clicked option picked");
  await until(() => answerFiles().length === 1);
  assert.deepEqual(answerFiles()[0].answers, { "Which checks?": "Lint", "Which color do you prefer?": "Blue" });
});

test("a card that replaces every open card is drawn in a new card column", async () => {
  const { view, cx } = await asking("q-60");
  measureCards(cx);
  draw(view);
  const column = () => globalThis.handlers.findLast(([kind, , id]) => kind === "on_size_change" && String(id).startsWith("chat-cards:"))[2];
  const before = column();
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-60", reason: "withdrawn" }, askCall("q-61"), asksNow("q-61")], { session_state: "requires_action", requests: [askRequest("q-61")] });
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-61"]);
  draw(view);
  assert.ok(kidsOf("chat-cards-float").includes(column()));
  assert.notEqual(column(), before, "the new card gets a column of its own");
});

test("a withdrawn question slides its card down out of sight, and a click on the card while it slides does nothing", async () => {
  const { view, cx } = await asking("q-51");
  measureCards(cx);
  draw(view);
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-51", reason: "withdrawn" }], { requests: [] });
  await view.source.tick();
  const note = view.compose.note;
  assert.ok(note);
  assert.ok(draw(view).includes(COLOR_TEXT) && !floatOpen(), "the card slides down");
  assert.ok(globalThis.tree.some(([, kid]) => kid === "chat-cards-hint"), "the sliding card keeps its key hint");
  clickOn("card-q-51-stop-0", cx);
  assert.equal(view.compose.note, note, "the sliding card takes no click");
  await slidOut(view, COLOR_TEXT);
});

test("a card that slides down asks for one more draw once the slide is over, which takes it out of the pane", async () => {
  const { view, cx } = await asking("q-53");
  measureCards(cx);
  draw(view);
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-53", reason: "withdrawn" }], { requests: [] });
  await view.source.tick();
  const frame = context();
  globalThis.drawn = [];
  globalThis.tree = [];
  view.render(frame);
  assert.ok(globalThis.tree.some(([, kid]) => kid === "chat-cards-float"));
  assert.equal(frame.tasks.length, 1, "the slide-out asks for one later draw");
  const was = cx.notified;
  await Promise.all(frame.tasks);
  await until(() => cx.notified > was);
  assert.equal(frame.notified, 0, "the later draw comes from the view timer, not the finished render's cx");
  draw(view);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-cards-float"), "the redraw takes the card out");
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

test("a refused answer brings the hidden card back with the host's reason and lets a click try again", async () => {
  const { view, cx } = await asking("q-9");
  clickOn("card-q-9-stop-0", cx);
  await until(() => answerFiles().length === 1);
  assert.ok(!(await slidOut(view, "Which color do you prefer?")).includes("Which color do you prefer?"));
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "bad-answer", message: null, paths: null }]);
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-9"]);
  assert.deepEqual([view.answers.get("q-9").sending, view.zone, view.active], [false, "card", "q-9"]);
  assert.match(view.answers.get("q-9").note, /bad-answer/);
  const shown = draw(view);
  assert.ok(shown.includes("Which color do you prefer?") && shown.includes(view.answers.get("q-9").note), "the card shows again with the reason");
  clickOn("card-q-9-stop-0", cx);
  await until(() => answerFiles().length === 2);
});

test("an answer file the pane cannot write keeps the card open with a note", async () => {
  const { view, cx } = await asking("q-10");
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = async () => { throw new Error("disk full"); };
  try {
    clickOn("card-q-10-stop-0", cx);
    await until(() => view.answers.get("q-10").note);
  } finally {
    globalThis.host.writeTextFile = write;
  }
  assert.deepEqual([view.cards.length, view.answers.get("q-10").sending, view.zone], [1, false, "card"]);
  assert.ok(draw(view).includes(view.answers.get("q-10").note), "the card shows again with the reason");
});

test("while a question card is open, the main box still sends a message and a drop attaches to the main box, not the card", async () => {
  const { view, cx } = await asking("q-11");
  assert.equal(view.zone, "card");
  handler("on_drop", "agent-chat")({ paths: ["/work/a.md"] }, cx);
  assert.deepEqual(view.files, ["/work/a.md"]);
  assert.equal(view.answers.get("q-11").files, undefined, "a card answer holds no attachments");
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
  const send = sendHandler("card-q-20-stop-0");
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
  await until(() => sends === 1);
  answer({ code: 0, stdout: JSON.stringify({ protocol: 1, mismatch: 2 }), stderr: "" });
  await until(() => view.chat.end);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(sends, 1);
});

test("a reread of the same run while an answer is on its way shows the card as still sending, and the host's answered line closes it as this pane's own", async () => {
  const { view, cx } = await asking("q-25");
  clickOn("card-q-25-stop-0", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  assert.deepEqual(view.answers.get("q-25").picks, [[0]]);
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), first_seq: 99 }));
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-25"]);
  assert.deepEqual(view.answers.get("q-25").picks, [[]], "the reread opened the card again");
  assert.equal(view.answers.get("q-25").sending, true);
  assert.ok(!(await slidOut(view, "Which color do you prefer?")).includes("Which color do you prefer?"), "a card still sending stays hidden");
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

const lastRow = (view) => `row-${view.list.at(-1).key}`;

for (const [what, id] of [["its last row grows", lastRow], ["the message box takes more height", () => "chat-rows"]]) {
  test(`a following session pane asks for the end again in the frame after ${what}, without waiting for the clock`, async () => {
    const { view, cx } = await sessionPane();
    at(800, 100, 900);
    draw(view);
    at(800, 100, 960);
    const before = cx.notified;
    handler("on_size_change", id(view))({ width: 400, height: 160 }, cx);
    assert.equal(cx.notified, before + 1);
    scrolled = [];
    draw(view);
    assert.deepEqual(scrolled, [endOf(view)]);
  });

  test(`a session pane scrolled up to read stays where it is when ${what}`, async () => {
    const { view, cx } = await sessionPane();
    at(800, 100, 900);
    draw(view);
    handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
    at(700, 100, 960);
    const before = cx.notified;
    handler("on_size_change", id(view))({ width: 400, height: 160 }, cx);
    assert.equal(cx.notified, before);
    scrolled = [];
    draw(view);
    assert.deepEqual(scrolled, []);
  });

  test(`a session pane scrolled up without the wheel, by the scrollbar or a key, stays where it is when ${what}`, async () => {
    const { view, cx } = await sessionPane();
    at(800, 100, 900);
    draw(view);
    at(700, 100, 960);
    assert.equal(view.stick.pinned, true, "no wheel event has stopped the follow yet");
    const before = cx.notified;
    handler("on_size_change", id(view))({ width: 400, height: 160 }, cx);
    assert.equal(cx.notified, before + 1);
    scrolled = [];
    draw(view);
    assert.deepEqual(scrolled, []);
    assert.equal(view.stick.pinned, false);
  });
}

const reply = async (view, n) => {
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(n) }]);
  await view.source.tick();
};

test("a following session pane asks for no scroll when it redraws and nothing has changed size, and asks for the end once a reply arrives", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  scrolled = [];
  cx.timers[1000](cx);
  draw(view);
  draw(view);
  assert.deepEqual(scrolled, [], "redraws at the end ask for nothing");
  await reply(view, 2);
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)]);
  at(860, 100, 960);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [], "once the end is reached, the next redraw asks for nothing");
});

test("a following session pane keeps following when its end request moved the view up and its newest row then grows before it looks again", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  await reply(view, 2);
  draw(view);
  at(700, 100, 960);
  handler("on_size_change", lastRow(view))({ width: 400, height: 160 }, cx);
  scrolled = [];
  draw(view);
  assert.equal(view.stick.pinned, true);
  assert.deepEqual(scrolled, [endOf(view)]);
  assert.ok(!hasId("chat-latest"));
});

test("a following session pane keeps following and asks for its end once when the viewport grows, as when a card leaves the dock", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  at(700, 160, 900);
  handler("on_size_change", "chat-rows")({ width: 400, height: 160 }, cx);
  scrolled = [];
  draw(view);
  assert.equal(view.stick.pinned, true);
  assert.deepEqual(scrolled, [endOf(view)]);
});

test("a press on the scrollbar stops the follow, even while an end request is pending and rows grow", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  await reply(view, 2);
  draw(view);
  handler("on_mouse_down", "chat-scrollbar")({ button: "left" }, cx);
  at(700, 100, 960);
  scrolled = [];
  draw(view);
  assert.equal(view.stick.pinned, false);
  assert.deepEqual(scrolled, []);
  assert.ok(hasId("chat-latest"));
});

test("a drag held over the scrollbar stops the follow, and a move with no button held or away from the bar does not", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  const move = handler("on_window_mouse_move", "chat-scrollbar");
  const bounds = { x: 384, y: 0, width: 16, height: 100 };
  move({ position: { x: 390, y: 50 }, local_position: { x: 6, y: 50 }, bounds, modifiers: {} }, cx);
  move({ position: { x: 200, y: 50 }, local_position: { x: -184, y: 50 }, bounds, modifiers: {}, pressed_button: "left" }, cx);
  assert.equal(view.stick.pinned, true);
  await reply(view, 2);
  draw(view);
  handler("on_window_mouse_move", "chat-scrollbar")({ position: { x: 390, y: 40 }, local_position: { x: 6, y: 40 }, bounds, modifiers: {}, pressed_button: "left" }, cx);
  at(700, 100, 960);
  scrolled = [];
  draw(view);
  assert.equal(view.stick.pinned, false);
  assert.deepEqual(scrolled, []);
});

test("a session pane scrolled up by the scrollbar keeps its place while replies arrive and rows grow", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  at(800, 100, 900);
  draw(view);
  at(500, 100, 900);
  cx.timers[1000](cx);
  assert.equal(view.stick.pinned, false);
  await reply(view, 2);
  at(500, 100, 960);
  handler("on_size_change", lastRow(view))({ width: 400, height: 160 }, cx);
  scrolled = [];
  draw(view);
  cx.timers[1000](cx);
  draw(view);
  assert.deepEqual(scrolled, []);
  assert.equal(view.stick.pinned, false);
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
  await slidOut(view, "touch x.txt");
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

test("an approval card draws an edit's added lines in the theme's success color and its removed lines in its blocked color", async () => {
  globalThis.host.theme = () => ({ background: "#ffffff", foreground: "#1f2328", muted: "#57606a", accent: "#0969da", blocked: "#cf222e", ansi2: "#1a7f37" });
  const t = palette(globalThis.host.theme());
  const { view } = await approving("p-24", { tool_name: "Edit", display_name: "Edit", input: { file_path: "/work/a.txt", old_string: "gone one\ngone two", new_string: "came one\ncame two" } });
  draw(view);
  const inkOf = (text) => globalThis.inked.filter(([drawn, ink]) => drawn === text && ink !== undefined).map(([, ink]) => ink);
  assert.equal(typeof t.ok, "string", "the palette defines a success color");
  assert.notEqual(t.ok, t.blocked, "success and blocked are different colors");
  assert.deepEqual(inkOf("+ came one\n+ came two"), [t.ok]);
  assert.deepEqual(inkOf("- gone one\n- gone two"), [t.blocked]);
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

const LIVE_STEP = "running the Request model tests";
const liveRows = () => kidsOf("chat-rows");
const liveText = () => globalThis.texts.filter(([id]) => id === "chat-live-text").map(([, text]) => text).join("");
const liveAgent = (n) => [sdkUse(n, "Agent", { subagent_type: "workbench-dev-team:watson", description: "Fix the parser", run_in_background: true, prompt: "Go." }), sdkDone(n, "Async agent launched successfully.", { tool_use_result: { isAsync: true, status: "async_launched", agentId: "a1" } })];
const turnState = async (view, mainTurn, lines = [], patch = {}) => {
  hostAppend(SESSION_ID, lines, { session_state: "running", main_turn: mainTurn, ...patch });
  await view.source.tick();
  await until(() => view.chat.mainTurn === mainTurn);
  draw(view);
};
const callIds = (key) => globalThis.tree.map(([, kid]) => String(kid)).filter((id) => id.startsWith("call-") && id.endsWith(`-${key}`));
const spins = (key) => callIds(key).some((id) => id === `call-running-${key}`);
const rowOfCall = (view, n) => view.list.find((row) => row.item?.id === `toolu_run${n}`);

test("with the main turn over and a background agent running, the message list shows no live line and nothing in it moves, while its row stays", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true, tasks: [listedTask("a1", { step: LIVE_STEP })] } });
  await turnState(view, true, liveAgent(1));
  await until(() => rowOfCall(view, 1));
  const key = rowOfCall(view, 1).key;
  draw(view);
  assert.ok(spins(key), "the background agent's row spins while the main turn runs");
  assert.ok(hasId("chat-live"), "a row for background work is no running step of the main agent's, so the line shows beside it");
  await turnState(view, false);
  assert.ok(hasId(`row-${key}`), "the background agent's row stays");
  assert.ok(callIds(key).length === 1 && !spins(key), `its row shows no running mark once the main turn is over: ${callIds(key)}`);
  assert.ok(!hasId("chat-live"), "no live line once the main turn is over");
  assert.ok(hasId("agent-a1"), "the agents list still shows the sub-agent");
  await turnState(view, true);
  assert.ok(spins(key) && hasId("chat-live"), "both come back when the next main turn starts");
});

test("while the main turn runs, the list ends with a live line for the main agent, also between a sent message and its first output, and not beside its own running row", async () => {
  const { view, cx } = await sessionPane({ state: "idle", patch: { main_turn: false } });
  assert.ok(!hasId("chat-live"));
  await turnState(view, true, [{ kind: "sdk", at: Date.now() + 1000, msg: sdkPrompt(2) }]);
  await until(() => seen(view).includes("Host prompt 2"));
  draw(view);
  let rows = liveRows();
  assert.deepEqual(rows.slice(-3), [`row-${view.list.at(-1).key}`, "chat-live", "chat-end"], "the line sits right after the sent message, at the end of the list");
  assert.equal(view.list.at(-1).item.kind, "prompt");
  const [[, frames, every]] = globalThis.frames.filter(([id]) => id === "chat-live-mark");
  assert.ok(Array.isArray(frames) && new Set(frames).size > 1 && every > 0, "the mark is a spinner that steps through its frames");
  await turnState(view, true, [sdkUse(3, "Bash", { command: "npm test", description: "Run the tests" })]);
  await until(() => rowOfCall(view, 3));
  draw(view);
  assert.ok(spins(rowOfCall(view, 3).key), "the main agent's own running row shows its step");
  assert.ok(!hasId("chat-live"), "no second indicator beside the main agent's own running row");
  await turnState(view, true, [sdkDone(3, "ok")]);
  await until(() => rowOfCall(view, 3)?.item.status === "done");
  draw(view);
  assert.ok(hasId("chat-live"), "the line comes back while Claude thinks after the step");
  press(view, cx, "end");
  scrolled = [];
  draw(view);
  rows = liveRows();
  assert.deepEqual(scrolled, [rows.indexOf("chat-end")], "staying at the end scrolls to the gap under the live line");
});

test("the live line names no sub-agent, no sub-agent's step and no count while sub-agents run during the main turn", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true, tasks: [listedTask("a1", { step: LIVE_STEP }), listedTask("a2", { subagent_type: "workbench-dev-team:holmes", step: "Reviewing the diff" })] } });
  await until(() => crewOf(view, "a1") && crewOf(view, "a2"));
  draw(view);
  const one = liveText();
  assert.ok(one, "the main turn draws the line");
  for (const part of ["watson", "holmes", LIVE_STEP, "Reviewing the diff", "Task a1"]) assert.ok(!one.includes(part), `${part}: ${one}`);
  const { view: alone } = await sessionPane({ state: "running", patch: { main_turn: true } });
  draw(alone);
  assert.equal(liveText(), one, "the line reads the same with no sub-agent running");
});

test("the live line is no row of the list, so selection, the keyboard actions and copying act on the messages as before", async () => {
  const reply = { kind: "sdk", at: Date.now() + 1000, msg: sdkText("c-last", "Run this:\n\n```sh\nnpm test\n```") };
  const { view: before } = await sessionPane({ state: "running", patch: { main_turn: false } });
  hostAppend(SESSION_ID, [reply]);
  await before.source.tick();
  await until(() => seen(before).includes("Run this"));
  const plainList = before.list.map((row) => row.key);
  const { view, cx } = await sessionPane({ state: "running", patch: { main_turn: true } });
  hostAppend(SESSION_ID, [reply]);
  await view.source.tick();
  await until(() => seen(view).includes("Run this"));
  draw(view);
  assert.ok(hasId("chat-live"));
  assert.deepEqual(view.list.map((row) => row.key), plainList, "the list holds the same rows with the line drawn");
  press(view, cx, "end");
  assert.equal(view.state.selected, view.list.at(-1).key, "End selects the last message, not the line");
  press(view, cx, "down");
  assert.equal(view.state.selected, view.list.at(-1).key, "moving down from the last message stays on it");
  draw(view);
  assert.ok(!globalThis.handlers.some(([, , id]) => String(id).startsWith("chat-live")), "the line takes no clicks and offers no copy");
  const copy = globalThis.handlers.findLast(([kind, , id]) => kind === "on_click" && String(id).startsWith("copy-"));
  assert.ok(copy, "the last message offers Copy with the line drawn");
  const copied = [];
  copy[1]({}, { ...context(), write_to_clipboard: (text) => copied.push(text) });
  assert.deepEqual(copied, ["npm test"], "Copy puts the last message's code on the clipboard");
  const parents = new Map(globalThis.tree.map(([parent, kid]) => [kid, parent]));
  const chain = [];
  for (let id = copy[2]; id != null; id = parents.get(id)) chain.push(id);
  const last = view.list.at(-1).key;
  assert.equal(liveRows().at(-3), `row-${last}`, "the last row of the message list sits right above the line");
  assert.ok(chain.includes(`reply-${last}`), `the copied reply is the last row of the message list: ${chain.join(" < ")}`);
});

test("the live line goes after a queued row, so the queued rows stay where they are", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { main_turn: true } });
  typeIn("Wait for this.", cx);
  pressEnter(cx);
  await until(() => controlFiles("user").length === 1);
  const [held] = controlFiles("user");
  const queue = { paused: false, items: [{ qid: held.id, text: "Wait for this.", paths: [], at: 1 }] };
  await turnState(view, true, [{ kind: "queue", ...queue }], { queue });
  await until(() => pendingRows(view).length === 1);
  assert.deepEqual(pendingRows(view), [["Wait for this.", "queued"]]);
  draw(view);
  const rows = liveRows();
  assert.equal(rows.at(-2), "chat-live");
  assert.equal(rows.at(-3), `row-${view.list.at(-1).key}`);
  assert.equal(view.list.at(-1).item.pending?.state, "queued", "the queued row is the last message, right above the line");
});

test("while the main agent's tool runs and messages wait in the outbox, the list shows the tool's running row and no live line, and the agents list names the tool's step", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { main_turn: true } });
  await turnState(view, true, [sdkUse(3, "Bash", { command: "npm test", description: "Run the tests" })]);
  await until(() => rowOfCall(view, 3));
  for (const [n, text] of ["Wait for this.", "And this."].entries()) {
    typeIn(text, cx);
    pressEnter(cx);
    await until(() => view.feed.turns().filter((turn) => turn.prompt?.pending).length === n + 1);
  }
  draw(view);
  assert.ok(spins(rowOfCall(view, 3).key), "the tool's own row shows it runs");
  assert.ok(!hasId("chat-live"), "no second line beside the tool's running row");
  const lead = crewOf(view, LEAD_ID);
  assert.equal(lead.status, "running");
  assert.ok(lead.doing);
  assert.equal(lead.doing, cleanStep(rowOfCall(view, 3).item.summary), "the agents list names the running tool's step");
});

test("the live line goes when the main turn ends and while a question or approval card waits, and comes back with the next main turn", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true } });
  assert.ok(hasId("chat-live"));
  await turnState(view, false, [{ kind: "sdk", at: Date.now() + 1000, msg: { type: "result", subtype: "success" } }], { session_state: "idle" });
  assert.ok(!hasId("chat-live"), "the line goes when the main turn ends");
  assert.deepEqual(liveRows().slice(-2), [`row-${view.list.at(-1).key}`, "chat-end"]);
  await turnState(view, true);
  assert.ok(hasId("chat-live"), "the next main turn brings it back");
  for (const request of [askRequest("q-71"), { ...askRequest("p-71"), type: "permission", tool_name: "Bash", display_name: "Bash", input: { command: "ls" } }]) {
    hostAppend(SESSION_ID, [{ kind: "request", at: Date.now() + 1000, ...request }], { session_state: "requires_action", main_turn: true, requests: [request] });
    await view.source.tick();
    await until(() => view.shownCards().length === 1);
    draw(view);
    assert.ok(!hasId("chat-live"), `no line while a ${request.type} card waits`);
    hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: request.request_id, reason: "withdrawn" }], { session_state: "running", main_turn: true, requests: [] });
    await view.source.tick();
    await until(() => view.shownCards().length === 0);
    draw(view);
    assert.ok(hasId("chat-live"), `the line comes back once the ${request.type} card goes`);
  }
});

test("an ended chat draws no live line, even while its last state says the main turn runs", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true } });
  assert.ok(hasId("chat-live"));
  hostAppend(SESSION_ID, [exitOf("stopped")], { session_state: "running", main_turn: true, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.mainTurn, true);
  draw(view);
  assert.ok(hasId("chat-ended"));
  assert.ok(!hasId("chat-live"), "the ended chat draws no line");
  const end = view.chat.end;
  view.chat = { ...view.chat, end: null };
  draw(view);
  assert.ok(hasId("chat-live"), "the same state draws the line in a chat that has not ended");
  view.chat = { ...view.chat, end };
});

const sendLabel = () => styleOf("chat-compose-send", "accessibility_label");

test("the send button queues text only while the main turn runs or the host writes no main_turn, and offers Stop for an empty box in every running state", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { main_turn: true } });
  for (const mainTurn of [true, false, null, true]) {
    await turnState(view, mainTurn);
    typeIn("Hi", cx);
    draw(view);
    assert.equal(sendLabel(), mainTurn === false ? "Send" : "Queue", `main_turn ${mainTurn}: the button says whether the host queues it`);
    typeIn("", cx);
    draw(view);
    assert.equal(sendLabel(), "Stop", `main_turn ${mainTurn}: an empty box offers Stop`);
  }
  await turnState(view, false);
  clickOn("chat-compose-send", cx);
  await until(() => controlFiles("interrupt").length === 1);
  assert.equal(view.compose.stopping, true, "Stop works while only background work runs");
});

test("a message sent now says it waits for the turn only while the main turn runs or the host writes no main_turn", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true, queue: { paused: false, items: queuedItems([QUEUED[0]]) } } });
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems([QUEUED[0]]) }, { kind: "queue", paused: false, items: [] }, { kind: "sent", qids: [QUEUED[0]], uuid: "m1", now: true, context: 0 }], { queue: { paused: false, items: [] } });
  await view.source.tick();
  await until(() => pendingOf(view, QUEUED[0])?.now === true);
  const status = () => {
    draw(view);
    return globalThis.texts.filter(([id]) => String(id).startsWith("pending-line-")).map(([, text]) => text);
  };
  const midTurn = status();
  view.chat = { ...view.chat, hostState: "idle" };
  const newTurn = status();
  view.chat = { ...view.chat, hostState: "running" };
  assert.equal(midTurn.length, 1);
  assert.notDeepEqual(midTurn, newTurn, "a running main turn and an idle session read differently");
  await turnState(view, false);
  assert.deepEqual(status(), newTurn, "with only background work, the status reads as for an idle session");
  await turnState(view, null);
  assert.deepEqual(status(), midTurn, "a host that writes no main_turn reads as a running main turn");
  await turnState(view, true);
  assert.deepEqual(status(), midTurn);
});

test("a running call counts its time while the main turn runs, stops when main_turn goes false, and counts again with the next main turn", async () => {
  const { view } = await sessionPane({ state: "running", patch: { main_turn: true } });
  const use = sdkUse(3, "Bash", { command: "sleep 60", description: "Wait" });
  await turnState(view, true, [{ ...use, msg: { ...use.msg, timestamp: new Date(Date.now() - 5000).toISOString() } }]);
  await until(() => rowOfCall(view, 3));
  const key = rowOfCall(view, 3).key;
  draw(view);
  assert.ok(hasId(`took-${key}`), "the running call counts its time during the main turn");
  await turnState(view, false);
  assert.ok(!hasId(`took-${key}`), "no running time once the main turn is over");
  await turnState(view, true);
  assert.ok(hasId(`took-${key}`), "the next main turn brings the running time back");
});

test("with a card open, the send button and a message sent now read as for a running main turn, and as for a new turn once only background work runs", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { main_turn: true, queue: { paused: false, items: queuedItems([QUEUED[0]]) } } });
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems([QUEUED[0]]) }, { kind: "queue", paused: false, items: [] }, { kind: "sent", qids: [QUEUED[0]], uuid: "m1", now: true, context: 0 }], { queue: { paused: false, items: [] } });
  await view.source.tick();
  await until(() => pendingOf(view, QUEUED[0])?.now === true);
  const status = () => {
    draw(view);
    return globalThis.texts.filter(([id]) => String(id).startsWith("pending-line-")).map(([, text]) => text);
  };
  const noCard = status();
  view.chat = { ...view.chat, hostState: "idle" };
  const newTurn = status();
  view.chat = { ...view.chat, hostState: "running" };
  typeIn("Hi", cx);
  const request = askRequest("q-81");
  hostAppend(SESSION_ID, [{ kind: "request", at: Date.now() + 1000, ...request }], { session_state: "requires_action", main_turn: true, requests: [request] });
  await view.source.tick();
  await until(() => view.shownCards().length === 1);
  const withCard = status();
  assert.equal(sendLabel(), "Queue", "a card in the main turn leaves the text queued");
  assert.equal(withCard.length, 1);
  assert.notDeepEqual(withCard, noCard, "the status says the open card holds the message");
  assert.notDeepEqual(withCard, newTurn);
  await turnState(view, false, [], { session_state: "requires_action", requests: [request] });
  assert.equal(view.shownCards().length, 1);
  assert.deepEqual(status(), newTurn, "with only background work and a card open, the status reads as for a new turn");
  assert.equal(sendLabel(), "Send", "with only background work and a card open, the button sends");
});

test("with a host that writes no main_turn, a running session draws no live line and its rows spin as before", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: { tasks: [listedTask("a1", { step: LIVE_STEP })] } });
  hostAppend(SESSION_ID, liveAgent(1));
  await view.source.tick();
  await until(() => seen(view).includes("Fix the parser") && crewOf(view, "a1"));
  assert.equal(view.chat.mainTurn, null);
  draw(view);
  assert.ok(!hasId("chat-live"));
  assert.ok(spins(rowOfCall(view, 1).key), "the background agent's row spins as before");
  assert.equal(liveRows().at(-2), `row-${view.list.at(-1).key}`);
  press(view, cx, "end");
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)], "the end it scrolls to is the same as before");
});

test("the main agent's row costs its tokens at its model's rate from the result's modelUsage, and has no cost before that result", async () => {
  const { view } = await sessionPane({ state: "running" });
  const usage = { input_tokens: 4, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2996, output_tokens: 0 };
  hostAppend(SESSION_ID, [{ kind: "sdk", at: Date.now() + 1000, msg: { type: "assistant", uuid: "a-cost", parent_tool_use_id: null, message: { id: "m-cost", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Priced reply" }], usage } } }]);
  await view.source.tick();
  await until(() => crewOf(view, LEAD_ID)?.tokens === 4000);
  assert.equal(crewOf(view, LEAD_ID).cost, null, "no rate exists before the first result");
  const modelUsage = {
    "claude-opus-5-5": { inputTokens: 10, outputTokens: 90, cacheReadInputTokens: 800, cacheCreationInputTokens: 100, costUSD: 0.5 },
    "claude-haiku-5-5": { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.001 },
  };
  hostAppend(SESSION_ID, [{ kind: "sdk", at: Date.now() + 2000, msg: { type: "result", subtype: "success", modelUsage } }]);
  await view.source.tick();
  await until(() => crewOf(view, LEAD_ID)?.cost !== null);
  assert.ok(Math.abs(crewOf(view, LEAD_ID).cost - 4000 * (0.5 / 1000)) < 1e-12, String(crewOf(view, LEAD_ID).cost));
});

test("main.js hands state.json's spend totals to the crew and merges tasks.lead() into the main agent's stat, so the row shows its run's spend once a rate exists", async () => {
  const { view } = await sessionPane({ state: "running" });
  const usage = { input_tokens: 4, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2996, output_tokens: 0 };
  const spend = (tokens) => ({ session_id: SESSION_ID, spend: { session: SESSION_ID, folder: "/projects/x", main: { offset: 1, ino: 1, recent: [], models: { "claude-opus-5-5": tokens } }, agents: {} } });
  hostAppend(SESSION_ID, [{ kind: "sdk", at: Date.now() + 1000, msg: { type: "assistant", uuid: "a-spend", parent_tool_use_id: null, message: { id: "m-spend", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Priced reply" }], usage } } }], spend(9000));
  await view.source.tick();
  await until(() => crewOf(view, LEAD_ID)?.tokens === 4000);
  assert.equal(crewOf(view, LEAD_ID).spent, null, "no rate exists before the first result");
  const modelUsage = { "claude-opus-5-5": { inputTokens: 10, outputTokens: 90, cacheReadInputTokens: 800, cacheCreationInputTokens: 100, costUSD: 0.5 } };
  hostAppend(SESSION_ID, [{ kind: "sdk", at: Date.now() + 2000, msg: { type: "result", subtype: "success", modelUsage } }]);
  await view.source.tick();
  await until(() => crewOf(view, LEAD_ID)?.spent !== null);
  assert.ok(Math.abs(crewOf(view, LEAD_ID).spent - 9000 * (0.5 / 1000)) < 1e-12, String(crewOf(view, LEAD_ID).spent));
  hostAppend(SESSION_ID, [], spend(12000));
  await view.source.tick();
  await until(() => Math.abs(crewOf(view, LEAD_ID).spent - 6) < 1e-12);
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

const startTask = (id) => taskLine({ subtype: "task_started", task_id: id, tool_use_id: `toolu_${id}`, description: `Task ${id}`, subagent_type: "workbench-dev-team:watson", task_type: "local_agent" });

test("under the message box one line holds the agents summary and the branch, each only when it exists, and the strip draws no heading of its own", async () => {
  const { view } = await sessionPane();
  hostAppend(SESSION_ID, [], { branch: "feat/agent-chat" });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.crew(), []);
  assert.deepEqual(kidsOf("chat-composer-foot"), ["chat-branch"], "a branch and no agents");
  assert.ok(!hasId("chat-agents") && !hasId("chat-agents-list"));
  hostAppend(SESSION_ID, [startTask("a910")], { session_state: "running" });
  await view.source.tick();
  draw(view);
  assert.ok(view.crew().length > 0);
  assert.deepEqual(kidsOf("chat-composer-foot"), ["chat-agents", "chat-branch"], "the summary and the branch share the line");
  assert.ok(globalThis.drawn.includes(sessionHeading(view.crew(), view.shownCards())));
  assert.deepEqual(kidsOf("chat-dock").filter((id) => id !== "chat-dock-shadow"), ["chat-composer", "chat-agents-list"], "the agent rows follow the message box with nothing between");
  assert.ok(hasId("agent-a910"));
  hostAppend(SESSION_ID, [], { branch: null });
  await view.source.tick();
  draw(view);
  assert.deepEqual(kidsOf("chat-composer-foot"), ["chat-agents"], "agents and no branch");
  assert.equal(globalThis.tree.filter(([, kid]) => kid === "chat-agents").length, 1, "the summary shows once");
});

test("with no message box, the summary still shows above the agent rows", async () => {
  const { view } = await sessionPane();
  await hostInit(view);
  hostAppend(SESSION_ID, [startTask("a910"), taskLine({ subtype: "task_notification", task_id: "a910", status: "completed" })], { branch: "feat/agent-chat" });
  await view.source.tick();
  hostAppend(SESSION_ID, [], { protocol: 2 });
  await view.source.tick();
  await until(() => view.chat.end);
  draw(view);
  assert.ok(!hasId("chat-composer") && !hasId("chat-composer-foot"));
  const dock = kidsOf("chat-dock");
  assert.ok(dock.includes("chat-agents") && dock.indexOf("chat-agents") < dock.indexOf("chat-agents-list"), "the summary sits above the rows");
  assert.ok(globalThis.drawn.includes(sessionHeading(view.crew(), view.shownCards())));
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

test("once the host has ended, the pane shows no running task, no waiting agent and no card from the ended host's last state, whether it saw the end or opened on it", async () => {
  const task = { task_id: "a1", tool_use_id: "toolu_a1", description: "Fix the parser", task_type: "local_agent", started_at: Date.now() };
  const ended = { at: Date.now(), code: 0, reason: "stopped", unsent: [] };
  const opened = await sessionPane({ state: "requires_action", requests: [bashRequest("p-1")], patch: { tasks: [task], ended } });
  await until(() => opened.view.chat.end);
  const live = await sessionPane({ state: "requires_action", requests: [bashRequest("p-1")], patch: { tasks: [task] } });
  assert.ok(live.view.working() && live.view.cards.length && crewOf(live.view, "a1")?.status === "running", "the live host shows the task, the card and the working session");
  assert.ok(live.view.crew().some((agent) => agent.waiting), "the live host shows an agent waiting on the user");
  hostAppend(SESSION_ID, [{ kind: "exit", at: Date.now() + 1000, code: 0, reason: "stopped", unsent: [] }], { ended });
  await live.view.source.tick();
  await until(() => live.view.chat.end);
  for (const [name, { view }] of [["opened", opened], ["live", live]]) {
    assert.deepEqual(view.cards, [], name);
    assert.ok(view.crew().every((agent) => agent.status !== "running" && !agent.waiting), name);
  }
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

function resuming(calls, { sessions = () => ({ code: 0, stdout: JSON.stringify({ sessions: [{ session_id: SESSION_ID, host: "ended", held: false }] }), stderr: "" }), run = (args) => {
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

test("a local host whose heartbeat stays stale while Herdr shows its terminal live shows Reconnecting, and ends as lost once the terminal is gone", async () => {
  const { view } = await sessionPane();
  const hostTerminal = { address: "t9", state: "live", labels: { "agent-chat.session": SESSION_ID } };
  live = [...live, hostTerminal];
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), beat_at: Date.now() - STALE_MS - 1000 }));
  await view.source.tick();
  const real = Date.now;
  Date.now = () => real() + RECHECK_MS;
  try {
    await view.source.tick();
    await until(() => view.chat.link === false);
    assert.equal(view.chat.end, null);
    draw(view);
    assert.ok(hasId("chat-link") && hasId("chat-composer") && !hasId("chat-ended"));
    live = live.map((entry) => (entry === hostTerminal ? { ...entry, state: "finished" } : entry));
    await view.source.tick();
  } finally {
    Date.now = real;
  }
  await until(() => view.chat.end);
  assert.equal(view.chat.end.reason, "lost");
});

test("a remote host that tail reports not alive while Herdr shows its terminal live on that machine shows Reconnecting, not an end", async () => {
  let answer;
  live = [...live, { address: "vps/t9", state: "live", labels: { "agent-chat.session": SESSION_ID } }];
  const { view } = await remotePane({ wait: () => new Promise((resolve) => (answer = resolve)) });
  await until(() => answer);
  const first = answer;
  const state = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, beat_at: 1, session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null };
  first({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 1, gap: false, lines: [], live: null, state, alive: false, init: null }), stderr: "" });
  await until(() => view.chat.link === false && answer !== first);
  assert.equal(view.chat.end, null);
  draw(view);
  assert.ok(hasId("chat-link") && hasId("chat-composer") && !hasId("chat-ended"));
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

const unsentShownIn = () => globalThis.markdown.filter(([id]) => String(id).startsWith("code-md-chat-ended-unsent-")).map(([, md]) => md);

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
const continueEntry = (id, host = "ended", prompt = `First prompt of ${id.slice(0, 4)}`) => ({ session_id: id, modified_at: Date.now() - 120000, bytes: 10, first_prompt: prompt, host, held: false });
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

function continueMachine(t, { sessions = () => [continueEntry(CONTINUE_ID)], remote = false, core = {}, record = null } = {}) {
  const calls = chatMachine();
  for (const id of [CONTINUE_ID, PICKED_ID]) rmSync(hostDir(id), { recursive: true, force: true });
  t.after(() => {
    for (const id of [CONTINUE_ID, PICKED_ID]) rmSync(hostDir(id), { recursive: true, force: true });
  });
  const started = new Map();
  const delivered = new Set();
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[0] === "-e") return record && args[2] === String(record.pid) ? { code: 0, stdout: JSON.stringify({ dir: "/Users/me/.claude-work", record }), stderr: "" } : { code: 1, stdout: "", stderr: "ENOENT" };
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
      const cx = herdrContext();
      enter(cx, () => view.init(props, cx));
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

test("Continue in chat on a terminal whose Claude Code exited lists its folder's sessions, and a pick resumes one in a new host in that folder and opens a session chat pane on it across the copies", async (t) => {
  const calls = continueMachine(t);
  const copies = await continueFrom({ ...LOCAL_TERMINAL, cwd: RESUME_CWD });
  await until(() => copies.overlay.continuing.sessions);
  assert.deepEqual(commands, [], "nothing starts before a pick");
  draw(copies.overlay);
  clickOn("continue-row-0", context());
  await until(() => copies.chat?.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  assert.deepEqual(copies.overlays[0].props, { continue: { terminal: "t1", pane: "p1", space: "s1", cwd: RESUME_CWD } });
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

test("Continue in chat on a remote terminal lists the folder's sessions there with their first prompts, and a pick resumes it there with on", async (t) => {
  const calls = continueMachine(t, { remote: true, sessions: () => [continueEntry(CONTINUE_ID, "alive", "Still hosted"), continueEntry(PICKED_ID, "ended", "Fix the flaky test")] });
  const copies = await continueFrom(REMOTE_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [[[`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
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

test("Continue in chat on a local terminal shows the sessions of the folder Herdr names for it as a pick list, and reads no file for them", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID, "ended", "Write the docs")] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  assert.deepEqual(copies.reads.filter((path) => !path.endsWith("settings.json")), []);
  assert.deepEqual(sessionsCalls(calls)[0][2], [chatHostPath, "sessions", "--cwd", "/work/elsewhere"]);
  assert.ok(draw(copies.overlay).includes("Write the docs"));
  assert.deepEqual(commands, []);
  assert.deepEqual(hcRuns(calls), []);
});

test("Continue in chat's list offers New chat first, which starts a fresh session in the terminal's folder on its machine beside the terminal", async (t) => {
  const calls = continueMachine(t, { remote: true, sessions: () => [continueEntry(PICKED_ID, "ended", "Fix the flaky test")] });
  const copies = await continueFrom(REMOTE_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  assert.ok(hasId("continue-new") && hasId("continue-row-0"));
  assert.ok(globalThis.tree.findIndex(([, kid]) => kid === "continue-new") < globalThis.tree.findIndex(([, kid]) => kid === "continue-row-0"));
  clickOn("continue-new", context());
  await until(() => hcRuns(calls).length === 1);
  const [, split] = commands.find(([name]) => name === "pane.split");
  assert.match(split.props.session, UUID);
  assert.notEqual(split.props.session, PICKED_ID);
  assert.deepEqual({ ...split, props: { ...split.props, session: "id" } }, { direction: "right", pane: "vps/p3", mod: "agent-chat", props: { session: "id", machine: "vps" } });
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--id") + 1], run[run.indexOf("--cwd") + 1], run[run.indexOf("--on") + 1], run.includes("--resume")], [split.props.session, "/home/me/site", "vps", false]);
  assert.deepEqual(closed, ["ov-c"]);
});

test("Continue in chat on a terminal whose folder has no session shows no list and starts a new chat there at once", async (t) => {
  const calls = continueMachine(t, { sessions: () => [] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => hcRuns(calls).length === 1);
  const [, split] = commands.find(([name]) => name === "pane.split");
  assert.match(split.props.session, UUID);
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--cwd") + 1], run.includes("--resume")], ["/work/elsewhere", false]);
  assert.deepEqual(copies.overlay.continuing.sessions, []);
  assert.deepEqual(closed, ["ov-c"]);
});

const coreGets = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "get" && args[2] !== "t40").map(([, args]) => args);

test("Continue in chat on a terminal that terminals() does not name resumes when hc get finds a live shell there", async (t) => {
  const calls = continueMachine(t, { core: { t1: coreTerminal("t1", null) } });
  const copies = await continueFrom(LOCAL_TERMINAL, { claude: null });
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  clickOn("continue-row-0", context());
  await until(() => copies.chat?.chat?.attached);
  assert.deepEqual(coreGets(calls), [["get", "--json", "t1"], ["get", "--json", "t1"]]);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { session: CONTINUE_ID, machine: null } }]]);
  assert.equal(copies.overlay.continuing.refused, null);
});

const previewCleanup = ([kind, command, args]) => kind === "exec" && command === "find" && args[0] === join(chatApp, FOLDER);

async function previewCleanupLands(calls) {
  createPreviews({ root: join(chatApp, FOLDER), exec: (...args) => globalThis.host.exec(...args), mkdir: async (path) => mkdirSync(path, { recursive: true }) }).serve(() => {}, () => new Promise(() => {}));
  await until(() => calls.some(previewCleanup));
}

test("Continue in chat refuses, and starts and lists nothing, while Claude Code still runs in the terminal or Herdr cannot tell", async (t) => {
  const cases = [
    ["claude-code", {}, "running", []],
    [null, { t1: coreTerminal("t1", "claude-code") }, "running", [["get", "--json", "t1"]]],
    [null, { t1: null }, "unknown", [["get", "--json", "t1"]]],
  ].flatMap((entry) => [[...entry, false], [...entry, true]]);
  for (const [claude, core, refused, gets, cleanupLands] of cases) {
    const calls = continueMachine(t, { core });
    const copies = await continueFrom(LOCAL_TERMINAL, { claude });
    await until(() => copies.overlay.continuing.refused);
    if (cleanupLands) await previewCleanupLands(calls);
    assert.equal(copies.overlay.continuing.refused, refused);
    assert.deepEqual(calls.filter((call) => !previewCleanup(call)), gets.map((args) => ["hc", args]));
    assert.deepEqual(commands, []);
    assert.equal(store[START_KEY], undefined);
    draw(copies.overlay);
    assert.ok(hasId("continue-note") && hasId("continue-close"));
    clickOn("continue-close", context());
    assert.deepEqual(closed.splice(0), ["ov-c"]);
  }
});

test("Continue in chat refuses a picked session when sessions reports an alive host for it", async (t) => {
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
  const listing = continueMachine(t);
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
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID, (checks += 1) > 1 ? "alive" : "ended")] });
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  clickOn("continue-row-0", context());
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

function switchMachine(calls, listening, { address = "t77", machine = null, sessions = () => [continueEntry(SESSION_ID)], shows = true, configDir = null } = {}) {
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
    return { code: 0, stdout: JSON.stringify({ sessions: sessions(), ...(configDir ? { config_dir: configDir } : {}) }), stderr: "" };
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
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo", config_dir: "/Users/me/.claude-work" } });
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
    ["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID, configDir: "/Users/me/.claude-work" })],
    ["pane.zoom", { pane: "term-new" }],
  ], "the terminal covers the chat before the stop, and the chat stays while the host runs");
  assert.equal(commands[1][1].argv[7], "/Users/me/.claude-work", "Claude Code starts under the account folder the host recorded");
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

test("a Glass Terminal click that the chat copy handles while agent-chat-pane's Terminal switch of that session runs starts no second switch and says one already runs", async () => {
  const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
  const { HEADER_MS, clickKey } = await import("../mods/agent-chat/header.js");
  const listening = listen();
  const { view, cx, calls } = await sessionPane({ patch: { cwd: "/work/demo" }, props: { pane: SWITCH_PANE } });
  switchMachine(calls, listening);
  globalThis.host.layout = () => ({ header: { content: { mod: "glass" } } });
  cx.timers[HEADER_MS](cx);
  terminalInPlace(SWITCH_PANE);
  await until(() => commands.some(([name]) => name === "pane.split"));
  assert.equal(view.switching, true);
  store[clickKey(SWITCH_PANE)] = { id: "c1", pane: SWITCH_PANE, control: "terminal", action: "show-terminal", at: Date.now() };
  cx.timers[HEADER_MS](cx);
  await until(() => notes.length === 1);
  assert.deepEqual(notes.map(({ body, level }) => [body, level]), [["A switch of this session already runs. Wait for its outcome.", "info"]]);
  assert.equal(commands.filter(([name]) => name === "agent-chat.switch").length, 2, "the header ran the same command as the button");
  assert.equal(commands.filter(([name]) => name === "pane.split").length, 1, "one switch only");
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.switching === false);
  assert.equal(commands.filter(([name]) => name === "pane.split").length, 1, "still one switch once the first ends");
});

for (const [label, patch] of [["a relative config_dir", { config_dir: "relative/x" }], ["no config_dir", {}]]) {
  test(`Terminal on a hosted chat whose state.json has ${label} starts Claude Code under the account folder the sessions reply names`, async () => {
    const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
    const listening = listen();
    const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo", ...patch } });
    switchMachine(calls, listening, { configDir: "/Users/me/.claude-insight" });
    store["agent-chat.hosted"] = { [SWITCH_PANE]: { session: SESSION_ID, machine: null } };
    terminalInPlace(SWITCH_PANE);
    await until(() => controlFiles("stop").length === 1);
    await settle();
    assert.deepEqual(splits(), [splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID, configDir: "/Users/me/.claude-insight" })]);
    assert.equal(splits()[0].argv[7], "/Users/me/.claude-insight");
    hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
    await view.source.tick();
    await until(() => commands.some(([name]) => name === "pane.close"));
    assert.deepEqual(notes, []);
  });
}

test("Terminal on a remote hosted chat pane opens the terminal on that machine, stops the host through send, and closes the chat once the tail shows its exit", async () => {
  const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
  const listening = listen();
  let ended;
  const exit = { seq: 1, at: 1, ...exitOf("stopped") };
  const state = { protocol: 1, version: OWN.version, id: SESSION_ID, run: 1, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, cwd: "/home/me/site" };
  const { view, calls } = await remotePane({ state: { cwd: "/home/me/site", config_dir: "/home/me/.claude-work" }, wait: () => new Promise((resolve) => (ended = resolve)) });
  switchMachine(calls, listening, { address: "vps/t77", machine: "vps" });
  store["agent-chat.hosted"] = { [`vps/${SWITCH_PANE}`]: { session: SESSION_ID, machine: "vps" } };
  terminalInPlace(`vps/${SWITCH_PANE}`);
  const sent = () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send").map(([, , args, options]) => [JSON.parse(args.slice(4).join("")), options]);
  await until(() => sent().length === 1 && ended);
  assert.equal(sent()[0][0].cmd, "stop");
  assert.equal(sent()[0][1].on, "vps");
  await settle();
  assert.deepEqual(splits(), [splitArgs({ id: SESSION_ID, pane: `vps/${SWITCH_PANE}`, cwd: "/home/me/site", pid: HOST_PID, configDir: "/home/me/.claude-work" })]);
  assert.equal(splits()[0].argv[7], "/home/me/.claude-work", "the remote host's account folder");
  assert.ok(!commands.some(([name]) => name === "pane.close"));
  ended({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 2, gap: false, lines: [exit], live: null, state: { ...state, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } }, alive: false, init: null }), stderr: "" });
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.equal(view.chat.end.kind, "ended");
  assert.deepEqual(sessionsCalls(calls).map(([, , args, options]) => [args, options]), [[[`.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "sessions", "--cwd", "/home/me/site"], { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  assert.deepEqual(labels(calls), [labelArgs("vps/t77", SESSION_ID)]);
  assert.deepEqual(commands.slice(1), [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: `vps/${SWITCH_PANE}`, cwd: "/home/me/site", pid: HOST_PID, configDir: "/home/me/.claude-work" })],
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

test("when the host does not end, the switch keeps its gated terminal, closes the chat pane and says so, and when the terminal never shows in a pane nothing is closed, and a notice gives each reason", async (t) => {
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
  assert.ok(notes[0].body.includes("t77"));
  assert.deepEqual(commands, [
    ["pane.split", splitArgs({ id: SESSION_ID, pane: SWITCH_PANE, cwd: "/work/demo", pid: HOST_PID })],
    ["pane.zoom", { pane: "term-new" }],
    ["pane.close", { pane: SWITCH_PANE }],
  ], "the terminal stays and the chat pane closes, so the chat never comes back by itself");
  assert.equal(view.switching, false);
  t.mock.timers.reset();
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  notes = [];
  live = live.filter((entry) => entry.address !== "t77");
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

test("a stop the inbox write cannot deliver keeps the gated terminal and closes the chat with a notice, and a switch that throws gives a notice and ends the switch", async () => {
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
    ["pane.close", { pane: SWITCH_PANE }],
  ], "the gated terminal stays, and the chat pane closes");
  assert.ok(notes[0].body.includes("t77"));
  assert.equal(view.chat.end, null);
  notes = [];
  switchMachine(calls, listening);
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

function exitsOn(calls, { exits = true, own = false, status = null, turn = null, labels = {}, sent = { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" } } = {}) {
  const hc = globalThis.host.hc;
  let ended = false;
  const replies = [sent].flat();
  globalThis.host.hc = async (args) => {
    if (args[0] === "get" && live.some((entry) => entry.address === args[2]) && !ended) {
      calls.push(["hc", args]);
      const now = turn ? turn() : status;
      return { code: 0, stdout: JSON.stringify({ address: args[2], state: "live", pid: 10, status: now && { app: "claude-code", state: now }, foreground: { pid: own ? 10 : 11, name: "", argv: [] }, labels }), stderr: "" };
    }
    if (args[0] !== "send") return hc(args);
    calls.push(["hc", args]);
    const terminal = args[args.indexOf("--") - 1];
    const reply = turn ? (args.includes("--if") && turn() !== "idle" ? MISMATCH : { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" }) : replies.length > 1 ? replies.shift() : replies[0];
    if (exits && reply.code === 0) setTimeout(() => {
      ended = true;
      live = [listedTerminal(terminal, "zsh")];
    }, 50);
    return reply;
  };
}
const exitSends = (calls) => calls.filter(([kind, args]) => kind === "hc" && args[0] === "send").map(([, args]) => args);
const typedExit = (terminal, idle = true) => ["send", "--json", ...(idle ? ["--if", "idle"] : []), terminal, "--", "/exit"];
const MISMATCH = { code: 1, stdout: JSON.stringify({ error: { kind: "status_mismatch" } }), stderr: "" };
const UUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function takeoverFrom(target, { claude = "zsh", setup = null, auto = false, own = false } = {}) {
  const { chatInPlace } = await import("../mods/agent-chat-pane/main.js");
  const Built = await copyOf(`takeover-${(paneCount += 1)}`);
  const chat = `${target.machine ? `${target.machine}/` : ""}chat-t-${paneCount}`;
  live = [listedTerminal(target.terminal, claude)];
  livePanes = [{ pane: target.pane, terminal: target.terminal, tab: target.tab, cwd: target.cwd }];
  liveSpaces = chatSpaces();
  commands = [];
  const copies = { chat: null, pane: chat, token: null, cx: null, props: null };
  const build = (props) => {
    globalThis.shownProps = props;
    building.now = true;
    try {
      const view = new Built();
      views.push(view);
      copies.cx = herdrContext();
      copies.props = props;
      enter(copies.cx, () => view.init(props, copies.cx));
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
      copies.chat = build(own ? { ...args.props, pane: chat } : args.props);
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
  await chatInPlace({ pane: target.pane, terminal: target.terminal, tab: target.tab, cwd: target.cwd }, context(), auto);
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

test("Chat in a terminal pane's header opens no dialog: a chat pane takes the terminal's place at once and lists the folder's sessions under New chat, and New chat starts a fresh chat in the terminal's folder and parks the terminal only once the chat is attached", async (t) => {
  const calls = continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL);
  assert.deepEqual(commands, handedOver(copies), "the chat is in the terminal's place before any host call");
  assert.match(copies.token, UUID_ID);
  assert.ok(copies.chat.takeover, "the pane runs the switch itself");
  await until(() => copies.chat.takeover?.sessions);
  assert.deepEqual(copies.chat.takeover.sessions.map((entry) => entry.id), [CONTINUE_ID]);
  assert.deepEqual([hcRuns(calls), commands], [[], handedOver(copies)], "nothing starts before a pick");
  draw(copies.chat);
  assert.ok(hasId("continue-new") && hasId("continue-row-0"));
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"), "the list offers the way back");
  assert.ok(Object.hasOwn(store["agent-chat.taking"], "t1"), "the terminal stays taken while the list shows");
  clickOn("continue-new", context());
  await until(() => copies.chat.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  const [run] = hcRuns(calls);
  const id = run[run.indexOf("--id") + 1];
  assert.match(id, UUID_ID);
  assert.notEqual(id, CONTINUE_ID, "a session the folder lists is not taken without a label");
  assert.ok(!run.includes("--resume"));
  assert.equal(run[run.indexOf("--cwd") + 1], TAKE_LOCAL.cwd);
  assert.deepEqual(store["agent-chat.hosted"], { [copies.pane]: { session: id, machine: null, takeover: copies.token } });
  assert.deepEqual(store["agent-chat.takeover"], {});
  assert.deepEqual(store["agent-chat.taking"], {}, "the parked terminal takes Chat again");
  assert.deepEqual(exitSends(calls), []);
  assert.equal(copies.chat.takeover, null);
  assert.deepEqual(notes, []);
  assert.equal(calls.filter(([kind, , args]) => kind === "exec" && args?.[1] === "sessions").length, 1, "the chat starts on the takeover's own list, with no second one");
});

test("Chat on a terminal where Claude Code runs types /exit only through the idle check, waits until it ends, and starts a new chat after that with no list when the folder has no session", async (t) => {
  const calls = continueMachine(t, { sessions: () => [] });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls) });
  await until(() => exitSends(calls).length === 1);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.equal(copies.chat.takeover.exiting, true);
  assert.deepEqual(hcRuns(calls), [], "nothing starts while Claude Code runs");
  await until(() => copies.chat.chat?.attached);
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  const [run] = hcRuns(calls);
  assert.ok(!run.includes("--resume"));
  assert.equal(run[run.indexOf("--cwd") + 1], TAKE_LOCAL.cwd);
  assert.deepEqual(notes, []);
});

test("Chat on a terminal whose label names a session with no transcript lists the folder's sessions, a picked one resumes in the same folder and machine, and the terminal the switch made closes once the chat is attached", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)], core: { t1: { address: "t1", state: "live", labels: { "agent-chat.terminal": CONTINUE_ID } } } });
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  draw(copies.chat);
  clickOn("continue-row-0", context());
  await until(() => copies.chat.chat?.attached);
  await until(() => commands.length === 4);
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--id") + 1], run[run.indexOf("--cwd") + 1], run.includes("--resume")], [PICKED_ID, TAKE_LOCAL.cwd, true]);
  assert.deepEqual(store["agent-chat.hosted"][copies.pane], { session: PICKED_ID, machine: null, takeover: copies.token });
  assert.equal(sessionsCalls(calls).length, 2, "a picked session is checked for a live host again before its start");
  assert.deepEqual(commands.at(-1), ["pane.close", { pane: "p1" }]);
});

test("the pane's session list keeps a session running in a chat unpickable, and a pick after Claude Code started again in the terminal is refused, starts nothing and offers Back to terminal", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID, "alive"), continueEntry(PICKED_ID)] });
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  draw(copies.chat);
  assert.ok(globalThis.styles.some(([id, kind, value]) => id === "continue-row-0" && kind === "disabled" && value === true));
  assert.ok(globalThis.styles.some(([id, kind, value]) => id === "continue-row-1" && kind === "disabled" && value === false));
  clickOn("continue-row-0", context());
  await settle();
  assert.ok(copies.chat.takeover.sessions, "the list stays");
  live = [claudeRunning("t1")];
  clickOn("continue-row-1", context());
  await until(() => copies.chat.takeover?.refused);
  assert.equal(copies.chat.takeover.refused, "running");
  assert.deepEqual([hcRuns(calls), exitSends(calls), store[START_KEY], store["agent-chat.hosted"]], [[], [], undefined, undefined]);
  await until(() => Object.hasOwn(store["agent-chat.declined"] ?? {}, "t1"));
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
});

test("Back to terminal from the pane's session list puts the terminal back, closes the chat pane and starts nothing", async (t) => {
  const calls = continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual([hcRuns(calls), store[START_KEY], store["agent-chat.taking"]], [[], undefined, {}]);
});

test("Chat on a remote terminal takes the session from its agent-chat.terminal label and resumes it on that machine", async (t) => {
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

const labelled = (address, id) => ({ [address]: { address, state: "live", labels: { "agent-chat.terminal": id } } });
const autoSplit = (copies, target = TAKE_LOCAL) => handedOver(copies, target).slice(0, 1);
const runsAgain = () => {
  live = [listedTerminal("t1", "claude-code")];
};

test("the header's take-back of a switch terminal whose Claude Code has exited resumes the session its label names, types nothing, swaps the chat in only after its checks, and closes the terminal once the chat attaches, on this computer and on a remote machine", async (t) => {
  for (const [target, remote, id] of [[TAKE_LOCAL, false, CONTINUE_ID], [TAKE_REMOTE, true, PICKED_ID]]) {
    let atList = null;
    const calls = continueMachine(t, { remote, sessions: () => {
      atList = commands.map(([name]) => name);
      return [continueEntry(id)];
    }, core: labelled(target.terminal, id) });
    const copies = await takeoverFrom(target, { auto: true });
    await until(() => copies.chat.chat?.attached && !copies.chat.takeover);
    await until(() => commands.length === 4);
    assert.deepEqual(atList, ["pane.split"], "nothing is zoomed or swapped while the checks run");
    assert.deepEqual(commands, [...handedOver(copies, target), ["pane.close", { pane: target.pane }]], target.terminal);
    const [run] = hcRuns(calls);
    assert.deepEqual([run[run.indexOf("--id") + 1], run.includes("--resume"), run.includes("--on") ? run[run.indexOf("--on") + 1] : null], [id, true, target.machine], target.terminal);
    assert.deepEqual(exitSends(calls), [], target.terminal);
    assert.deepEqual(calls.filter(([kind, , args]) => kind === "exec" && args[0] === "-e").map(([, , args]) => args.slice(0, 3)), [transcriptArgs(id, "/").slice(0, 3)], "no session record is read, only the transcript search for the session");
    assert.deepEqual(notes, []);
    assert.deepEqual(store["agent-chat.taking"], {});
  }
});

test("the header's take-back resumes a switch terminal that carries only the switch's argv by the session id in it", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID)] });
  const copies = await takeoverFrom(TAKE_LOCAL, { auto: true, setup: () => {
    live = [{ ...listedTerminal("t1", "zsh"), argv: ["/bin/sh", "-c", "line", "sh", TAKE_LOCAL.cwd, CONTINUE_ID, ""] }];
  } });
  await until(() => copies.chat.chat?.attached && !copies.chat.takeover);
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--id") + 1], run.includes("--resume")], [CONTINUE_ID, true]);
});

test("the header's take-back closes its chat pane, quietly, with no swap, and starts nothing when Claude Code runs there again, Herdr cannot tell, a live Claude Code process holds the session, the session has no transcript, or the terminal names no session", async (t) => {
  const cases = [
    ["running", "claude-code", () => [continueEntry(CONTINUE_ID)], labelled("t1", CONTINUE_ID)],
    ["unknown", "unlisted", () => [continueEntry(CONTINUE_ID)], labelled("t1", CONTINUE_ID)],
    ["held", "zsh", () => [{ ...continueEntry(CONTINUE_ID), held: true }], labelled("t1", CONTINUE_ID)],
    ["no transcript", "zsh", () => [continueEntry(PICKED_ID)], labelled("t1", CONTINUE_ID)],
    ["no label", "zsh", () => [continueEntry(CONTINUE_ID)], {}],
    ["runs again after the lookup", "zsh", () => {
      runsAgain();
      return [continueEntry(CONTINUE_ID)];
    }, labelled("t1", CONTINUE_ID)],
  ];
  for (const [name, claude, sessions, core] of cases) {
    const calls = continueMachine(t, { sessions, core });
    const copies = await takeoverFrom(TAKE_LOCAL, { claude, auto: true });
    await until(() => copies.chat.takeover?.back, HELD_WAIT_MS + 3000);
    await settle();
    assert.deepEqual(commands, [...autoSplit(copies), ["pane.close", { pane: copies.pane }]], name);
    assert.deepEqual(hcRuns(calls), [], `${name}: no host starts`);
    assert.deepEqual(exitSends(calls), [], `${name}: nothing is typed`);
    assert.deepEqual(notes, [], name);
    assert.deepEqual(store["agent-chat.taking"], {}, name);
  }
});

test("the header's take-back whose sessions call fails puts the chat in the terminal's place, shows the failure, and offers Back to terminal", async (t) => {
  const calls = continueMachine(t, { core: labelled("t1", CONTINUE_ID) });
  const copies = await takeoverFrom(TAKE_LOCAL, { auto: true, setup: () => {
    const exec = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => (args[1] === "sessions" ? (calls.push(["exec", command, args, options]), { code: 1, stdout: "", stderr: "" }) : exec(command, args, options));
  } });
  await until(() => copies.chat.takeover?.failure);
  await settle();
  assert.equal(copies.chat.takeover.failure, "sessions");
  assert.deepEqual(commands, handedOver(copies));
  assert.deepEqual(hcRuns(calls), []);
  draw(copies.chat);
  assert.match(seen(copies.chat), /could not list/);
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"));
});

test("Chat on a terminal whose session a live Claude Code process holds, or whose Claude Code runs again after the lookup, starts nothing, says so, offers Back to terminal, and swaps or closes nothing past the hand-over", async (t) => {
  for (const [refused, sessions] of [["held", () => [{ ...continueEntry(CONTINUE_ID), held: true }]], ["running", () => {
    runsAgain();
    return [continueEntry(CONTINUE_ID)];
  }]]) {
    const calls = continueMachine(t, { sessions, core: labelled("t1", CONTINUE_ID) });
    const copies = await takeoverFrom(TAKE_LOCAL);
    await until(() => copies.chat.takeover?.refused, HELD_WAIT_MS + 3000);
    await settle();
    assert.equal(copies.chat.takeover.refused, refused);
    assert.deepEqual(hcRuns(calls), [], refused);
    assert.deepEqual(commands, handedOver(copies), refused);
    draw(copies.chat);
    assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"));
    await until(() => Object.hasOwn(store["agent-chat.declined"] ?? {}, "t1"));
    await copies.chat.close();
    assert.deepEqual([store["agent-chat.declined"], store["agent-chat.taking"]], [{}, {}], `${refused}: closing the refused pane drops both marks`);
  }
});

const switchedLive = (claude, id = PICKED_ID) => ({ ...listedTerminal("t1", claude), labels: { "agent-chat.terminal": id } });

async function chatWhileEnding(t, { sessions, record = OWN_RECORD, back = false }) {
  const { HANDBACK_MS: STEP } = await import("../mods/agent-chat/pair.js");
  const block = await open({ housekeeping: true });
  const calls = continueMachine(t, { sessions, record });
  const keep = () => block.cx.timers[STEP](block.cx);
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    live = [switchedLive("claude-code")];
    keep();
    exitsOn(calls);
    if (back) backTerminal(TAKE_LOCAL, calls);
  } });
  const extra = [];
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    if (name !== "pane.split" || args.mod !== "agent-chat") return run(name, args);
    commands.push([name, args]);
    extra.push(args);
    livePanes = [...livePanes, { pane: `chat-extra-${extra.length}`, terminal: null, mod: "agent-chat", tab: "tab1" }];
    return null;
  };
  await until(() => exitSends(calls).length === 1);
  await until(() => live[0]?.program?.key === "shell");
  live = [switchedLive("zsh")];
  await until(() => copies.chat.takeover?.starting === true || copies.chat.takeoverEnded());
  await settle();
  const steps = async (n, old = false) => {
    for (let i = 0; i < n; i += 1) {
      const declined = store["agent-chat.declined"];
      if (old) delete store["agent-chat.declined"];
      keep();
      if (old) store["agent-chat.declined"] = declined;
      await settle();
    }
  };
  return { calls, copies, extra, steps, oldSteps: (n) => steps(n, true) };
}

test("Chat on a switch terminal whose old Claude Code still ends while the early session list runs resumes the session in its own pane once that process has gone, and the block's take-back opens no second chat pane", async (t) => {
  let ending = true;
  const { calls, copies, extra, steps } = await chatWhileEnding(t, { sessions: () => [{ ...continueEntry(PICKED_ID), held: ending }] });
  await steps(2);
  ending = false;
  await until(() => copies.chat.chat?.attached);
  await steps(3);
  assert.equal(copies.chat.takeover?.refused, undefined);
  assert.deepEqual(extra, [], "no second chat pane opens");
  const [run] = hcRuns(calls);
  assert.equal(run[run.indexOf("--id") + 1], PICKED_ID);
  assert.ok(run.includes("--resume"));
  assert.ok(sessionsCalls(calls).length >= 2, "the session list is read again once Claude Code has ended");
});

const backOn = () => globalThis.handlers.some(([type, , at]) => type === "on_click" && at === "chat-back-terminal");
const backSplits = () => commands.filter(([name, args]) => name === "pane.split" && Array.isArray(args.argv));
const failing = () => {
  throw new Error("disk gone");
};

test("Chat on a switch terminal whose session list fails marks the terminal declined while its pane stays, so neither the block's take-back nor an older copy that reads only the taking mark opens a second chat pane, and Back to terminal still starts the session in a new terminal", async (t) => {
  let fails = true;
  const { calls, copies, extra, steps, oldSteps } = await chatWhileEnding(t, { sessions: () => (fails ? failing() : [continueEntry(PICKED_ID)]), back: true });
  await until(() => copies.chat.takeover?.failure);
  fails = false;
  await oldSteps(2);
  await steps(2);
  assert.deepEqual(extra, [], "no second chat pane opens");
  assert.ok(Object.hasOwn(store["agent-chat.declined"], "t1"));
  store["agent-chat.declined"] = { t1: Date.now() - SWITCHING_MS + 50 };
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(Date.now() - store["agent-chat.declined"].t1 < SWITCH_MS, "the mark stays fresh past its expiry while the pane stays");
  await until(() => !Object.hasOwn(store["agent-chat.taking"], "t1"), TAKING_LINGER_MS + 2000);
  await backed(copies);
  await until(() => !livePanes.some((p) => p.pane === copies.pane));
  assert.equal(backSplits().length, 1, "Back starts the session in a new terminal");
  await until(() => !Object.hasOwn(store["agent-chat.declined"], "t1"));
  await steps(2);
  assert.deepEqual(extra, []);
  assert.deepEqual(hcRuns(calls), []);
});

test("a refused Chat pane that is closed drops its marks, opens no chat pane for that exit, and a later Claude Code that Mike ends in the terminal brings exactly one chat pane back in its place", async (t) => {
  const { copies, extra, steps } = await chatWhileEnding(t, { sessions: failing });
  await until(() => copies.chat.takeover?.failure);
  await steps(2);
  await copies.chat.close();
  assert.ok(!Object.hasOwn(store["agent-chat.declined"], "t1"));
  assert.ok(!Object.hasOwn(store["agent-chat.taking"], "t1"));
  await steps(3);
  assert.deepEqual(extra, []);
  live = [switchedLive("claude-code")];
  await steps(1);
  live = [switchedLive("zsh")];
  await steps(3);
  assert.equal(extra.length, 1);
  assert.equal(extra[0].pane, "p1", "the chat pane opens from the terminal, to take its place");
});

test("a failed Chat pane whose terminal has closed keeps Back when it knows its session, and offers none, with a note on what to do, when it does not or another chat pane runs the session", async (t) => {
  const close = () => {
    livePanes = livePanes.filter((p) => p.pane !== "p1");
  };
  for (const [kind, record, strand] of [
    [null, OWN_RECORD, close],
    ["closed", null, close],
    ["hosted", OWN_RECORD, () => {
      close();
      livePanes = [...livePanes, { pane: "chat-other", terminal: null, mod: "agent-chat", tab: "tab2" }];
      store[HOSTED_KEY] = { ...store[HOSTED_KEY], "chat-other": { session: PICKED_ID, machine: null } };
    }],
  ]) {
    const { copies } = await chatWhileEnding(t, { sessions: failing, record });
    await until(() => copies.chat.takeover?.failure);
    draw(copies.chat);
    assert.ok(backOn(), `${kind}: Back is on offer first`);
    strand();
    draw(copies.chat);
    assert.equal(backOn(), kind === null, String(kind));
    if (kind) assert.ok(seen(copies.chat).includes(strandedText(kind)), kind);
    await copies.chat.close();
  }
});

test("Back to terminal after a held refusal starts no Claude Code while a live process holds the session: it puts the terminal back and says why, and with the terminal gone it keeps the pane", async (t) => {
  for (const shown of [true, false]) {
    const { copies } = await chatWhileEnding(t, { sessions: () => [{ ...continueEntry(PICKED_ID), held: true }], back: true });
    await until(() => copies.chat.takeover?.refused, HELD_WAIT_MS + 3000);
    assert.equal(copies.chat.takeover.refused, "held");
    if (!shown) livePanes = livePanes.filter((p) => p.pane !== "p1");
    notes = [];
    const before = commands.length;
    await backed(copies);
    await until(() => notes.length > 0);
    await settle();
    assert.deepEqual(backSplits(), [], `shown ${shown}: no Claude Code starts`);
    assert.deepEqual(notes.map((note) => note.body), [backText({ failure: "held" })]);
    assert.equal(livePanes.some((p) => p.pane === copies.pane), !shown, `shown ${shown}`);
    assert.equal(commands.slice(before).some(([name]) => name === "pane.swap"), shown, `shown ${shown}: the terminal is put back only where it is shown`);
    await copies.chat.close();
  }
});

test("Back to terminal after a Chat whose install fails starts no Claude Code, puts the terminal back, and gives the unread notice with the resume command", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID)], record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls);
    const exec = globalThis.host.exec;
    globalThis.host.exec = async (command, args, options) => {
      if (args[1] === "version") throw new Error("node: command not found");
      return exec(command, args, options);
    };
  } });
  await until(() => copies.chat.takeover?.failure);
  assert.equal(copies.chat.takeover.failure, "install");
  const before = commands.length;
  await backed(copies);
  await until(() => !livePanes.some((p) => p.pane === copies.pane));
  assert.deepEqual(backSplits(), []);
  assert.deepEqual(hcRuns(calls), []);
  assert.deepEqual(commands.slice(before).map(([name]) => name), ["pane.zoom", "pane.swap", "pane.close"]);
  assert.deepEqual(notes.map((note) => note.body), [backText({ failure: "unread", id: PICKED_ID })]);
});

test("Back to terminal with a known session after the terminal has closed resumes that session in one new terminal, closes the chat pane, and aims nothing at the old terminal", async (t) => {
  const { calls, copies } = await chatWhileEnding(t, { sessions: listFails(), back: true });
  await until(() => copies.chat.takeover?.failure);
  livePanes = livePanes.filter((p) => p.pane !== "p1");
  const before = commands.length;
  await backed(copies);
  await until(() => !livePanes.some((p) => p.pane === copies.pane));
  await settle();
  assert.equal(backSplits().length, 1);
  assert.equal(backSplits()[0][1].argv[5], PICKED_ID);
  const after = commands.slice(before);
  assert.ok(!after.some(([, args]) => args?.pane === "p1" || args?.target === "p1" || args?.terminal === "t1"), JSON.stringify(after));
  assert.ok(!calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"), "nothing is killed");
  assert.deepEqual(notes, []);
});

test("the header's take-back after Claude Code ended in a switch terminal, whose first session list still finds the old process holding the session, resumes it once it is free and ends as one chat pane in the terminal's place", async (t) => {
  let read = 0;
  const calls = continueMachine(t, { sessions: () => [{ ...continueEntry(CONTINUE_ID), held: (read += 1) === 1 }], core: labelled("t1", CONTINUE_ID) });
  const copies = await takeoverFrom(TAKE_LOCAL, { auto: true });
  await until(() => copies.chat.chat?.attached && !copies.chat.takeover);
  await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === "p1"));
  assert.ok(read > 1);
  assert.equal(commands.filter(([name, args]) => name === "pane.split" && args.mod === "agent-chat").length, 1);
  assert.deepEqual(livePanes.map((p) => p.pane), [copies.pane]);
  const [run] = hcRuns(calls);
  assert.deepEqual([run[run.indexOf("--id") + 1], run.includes("--resume")], [CONTINUE_ID, true]);
  assert.deepEqual(notes, []);
});

test("the agent-chat-pane header's take-back starts nothing and shows no notice while a refused Chat pane marks the terminal declined, and its own Chat still opens a pane", async (t) => {
  continueMachine(t, { core: labelled("t1", CONTINUE_ID) });
  store["agent-chat.declined"] = { t1: Date.now() };
  const auto = await takeoverFrom(TAKE_LOCAL, { auto: true });
  assert.equal(auto.chat, null);
  assert.deepEqual(commands, []);
  assert.deepEqual(notes, []);
  const manual = await takeoverFrom(TAKE_LOCAL);
  assert.ok(manual.chat);
  assert.deepEqual(commands, handedOver(manual));
});

test("a switch terminal where Claude Code runs again before the chat attaches is neither closed, killed nor parked, from Chat or the header's take-back", async (t) => {
  for (const auto of [false, true]) {
    const calls = continueMachine(t, { core: labelled("t1", CONTINUE_ID) });
    const copies = await takeoverFrom(TAKE_LOCAL, { auto, setup: () => {
      const hc = globalThis.host.hc;
      globalThis.host.hc = async (args) => {
        if (args[0] === "run") runsAgain();
        return hc(args);
      };
    } });
    await until(() => copies.chat.chat?.attached && !copies.chat.takeover);
    await settle();
    assert.equal(hcRuns(calls).length, 1);
    assert.deepEqual(commands, handedOver(copies), `auto ${auto}`);
    assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill"), [], `auto ${auto}`);
  }
});

test("Chat on a terminal whose Claude Code reports done types /exit with no idle condition once the idle send is refused, waits until it ends, and starts the chat", async (t) => {
  const calls = continueMachine(t, { sessions: () => [] });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { status: "done", sent: [MISMATCH, { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" }] }) });
  await until(() => copies.chat.chat?.attached);
  assert.deepEqual(exitSends(calls), [typedExit("t1"), typedExit("t1", false)]);
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  assert.equal(hcRuns(calls).length, 1);
  assert.deepEqual(notes, []);
});

test("Chat on a terminal whose Claude Code reports a status other than idle, done, working or blocked refuses with it in the pane, starts nothing, and Back to terminal swaps the terminal back and closes the chat pane", async (t) => {
  const calls = continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { status: "unknown", sent: MISMATCH }) });
  await until(() => copies.chat.takeover.refused);
  assert.deepEqual([copies.chat.takeover.refused, copies.chat.takeover.status], ["status", "unknown"]);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls)], [[], []]);
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.equal(store["agent-chat.hosted"], undefined);
});

test("Chat on a terminal whose Claude Code is working waits in the pane with Back to terminal on offer, types /exit only with the idle condition, shows the terminal beside the chat while the turn is blocked, and starts the chat by itself once the turn ends", async (t) => {
  const calls = continueMachine(t, { sessions: () => [] });
  let status = "working";
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { turn: () => status }) });
  await until(() => copies.chat.takeover?.turn === "working");
  draw(copies.chat);
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"), "the wait offers the way back");
  await until(() => exitSends(calls).length >= 2);
  assert.ok(exitSends(calls).every((args) => args.includes("--if")), "nothing but the idle-conditioned /exit is sent while Claude Code works");
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls)], [[], []]);
  assert.ok(store["agent-chat.taking"]?.t1, "the wait holds the terminal's taking mark");
  assert.deepEqual(commands, handedOver(copies), "a working turn keeps the chat over the terminal");
  status = "blocked";
  await until(() => copies.chat.takeover?.turn === "blocked");
  assert.equal(livePanes.find((p) => p.pane === copies.pane)?.zoomed, false, "a blocked turn shows the terminal beside the chat");
  status = "working";
  await until(() => copies.chat.takeover?.turn === "working");
  status = "idle";
  await until(() => copies.chat.chat?.attached);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: copies.pane }], ["pane.zoom", { pane: copies.pane }], ["terminal.park", { terminal: "t1" }]], "the chat takes the tab back for the hand-over");
  assert.equal(hcRuns(calls).length, 1);
  assert.deepEqual(notes, []);
});

test("Back to terminal while Chat waits for Claude Code's turn, blocked or working, calls the wait off: the terminal swaps back, the chat pane closes, and nothing more is typed once the turn ends", async (t) => {
  const calls = continueMachine(t, { record: OWN_RECORD });
  let status = "working";
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls, { turn: () => status });
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => copies.chat.takeover?.turn === "working");
  assert.ok(copies.chat.takeover.own, "the session is known");
  status = "blocked";
  await until(() => copies.chat.takeover?.turn === "blocked");
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: copies.pane }], ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  const sent = exitSends(calls).length;
  status = "idle";
  await new Promise((r) => setTimeout(r, 3 * TURN_STEP_MS));
  assert.equal(exitSends(calls).length, sent, "no /exit after the wait was called off");
  assert.ok(exitSends(calls).every((args) => args.includes("--if")));
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls)], [[], []]);
  assert.equal(store["agent-chat.hosted"], undefined);
  assert.equal(store["agent-chat.taking"]?.t1, undefined);
});

test("Back to terminal during a blocked wait whose in-flight send then lands, with a chat pane Herdr does not close, zooms nothing onto the chat after the swap and starts nothing", async (t) => {
  const calls = continueMachine(t, { record: OWN_RECORD });
  let status = "working";
  let hold = false;
  let held = null;
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls, { turn: () => status });
    const hc = globalThis.host.hc;
    globalThis.host.hc = async (args) => {
      if (args[0] !== "send" || !hold) return hc(args);
      await new Promise((resolve) => (held = resolve));
      return hc(args);
    };
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name !== "pane.close") return run(name, args);
      commands.push([name, args]);
      throw new Error("pane busy");
    };
  } });
  await until(() => copies.chat.takeover?.turn === "working");
  status = "blocked";
  await until(() => copies.chat.takeover?.turn === "blocked");
  hold = true;
  await until(() => held);
  await backed(copies);
  const swapped = commands.findLastIndex(([name]) => name === "pane.swap");
  assert.ok(swapped >= handedOver(copies).length, "Back swapped the terminal back");
  assert.ok(copies.chat.takeover.back);
  status = "idle";
  held();
  await until(() => exitSends(calls).length > 0 && copies.chat.takeover.refused === "called");
  await settle();
  assert.deepEqual(commands.slice(swapped + 1).filter(([name, args]) => name === "pane.zoom" && args.pane === copies.pane), [], "no zoom reaches the chat after the swap");
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls)], [[], []]);
  assert.equal(store["agent-chat.hosted"], undefined);
});

test("a takeover pane closed while it waits for Claude Code's turn types nothing more once the turn ends, and starts nothing", async (t) => {
  const calls = continueMachine(t);
  let status = "working";
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls, { turn: () => status }) });
  await until(() => copies.chat.takeover?.turn === "working");
  await copies.chat.close();
  const sent = exitSends(calls).length;
  status = "idle";
  await new Promise((r) => setTimeout(r, 3 * TURN_STEP_MS));
  assert.equal(exitSends(calls).length, sent);
  assert.deepEqual([hcRuns(calls), sessionsCalls(calls), store["agent-chat.start"], store["agent-chat.hosted"]], [[], [], undefined, undefined]);
  assert.deepEqual(commands, handedOver(copies));
});

const OWN_RECORD = { pid: 11, sessionId: PICKED_ID, cwd: "/work/claude", kind: "interactive" };

test("Chat on a terminal where a Claude Code the user started runs resumes the session its own record names, in the record's folder, with no list, and parks the terminal once the chat is attached", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID), continueEntry(PICKED_ID)], record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls) });
  await until(() => copies.chat.chat?.attached);
  await settle();
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  const [run] = hcRuns(calls);
  assert.equal(run[run.indexOf("--id") + 1], PICKED_ID);
  assert.ok(run.includes("--resume"));
  assert.equal(run[run.indexOf("--cwd") + 1], "/work/claude");
  assert.equal(run[run.indexOf("--adopt") + 1], "/Users/me/.claude-work", "the host copies the transcript from the record's account folder");
  assert.deepEqual(sessionsCalls(calls).map(([, , args]) => args.slice(3)), [["/work/claude", "--config-dir", "/Users/me/.claude-work"]]);
  assert.deepEqual(commands, [...handedOver(copies), ["terminal.park", { terminal: "t1" }]]);
  assert.deepEqual(store["agent-chat.hosted"][copies.pane], { session: PICKED_ID, machine: null, takeover: copies.token });
  assert.deepEqual(notes, []);
});

function backTerminal(target, calls, label = async () => ({ code: 0, stdout: "{}", stderr: "" }), address = "t50", claude = "claude-code") {
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    if (name !== "pane.split" || !args.argv) return run(name, args);
    commands.push([name, args]);
    livePanes = [...livePanes, { pane: "term-back", terminal: address, tab: target.tab }];
    live = [...live, listedTerminal(address, claude)];
    return null;
  };
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] !== "label") return hc(args);
    calls.push(["hc", args]);
    return label();
  };
}

const listFails = () => {
  let reads = 0;
  return () => {
    reads += 1;
    if (reads === 1) throw new Error("disk gone");
    return [continueEntry(PICKED_ID)];
  };
};

test("Back to terminal after Chat ended the terminal's Claude Code starts that session's claude --resume in a new terminal in the chat's place, closes the chat and parks the user's terminal, and types nothing into it", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => copies.chat.takeover?.failure);
  assert.equal(copies.chat.takeover.failure, "sessions");
  await backed(copies);
  await until(() => commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(commands, [
    ...handedOver(copies),
    ["pane.split", splitArgs({ id: PICKED_ID, pane: copies.pane, cwd: "/work/claude", configDir: "/Users/me/.claude-work" })],
    ["pane.zoom", { pane: "term-back" }],
    ["pane.close", { pane: copies.pane }],
    ["terminal.park", { terminal: "t1" }],
  ]);
  assert.deepEqual(exitSends(calls), [typedExit("t1")], "only the takeover's own /exit reached the user's terminal");
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "label").map(([, args]) => args), [labelArgs("t50", PICKED_ID)]);
  assert.ok(!calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  assert.deepEqual(store["agent-chat.taking"], {});
  assert.deepEqual(hcRuns(calls), []);
});

test("Back to terminal whose new terminal Herdr shows only as a shell counts Claude Code as running once the session read through the installer's host moves, closes the chat and keeps the terminal", async (t) => {
  let reads = 0;
  const calls = continueMachine(t, { sessions: () => {
    reads += 1;
    if (reads === 1) throw new Error("disk gone");
    return [{ ...continueEntry(PICKED_ID), modified_at: reads >= 4 ? Date.now() : 1000 }];
  }, record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, undefined, "t50", "zsh");
  } });
  await until(() => copies.chat.takeover?.failure);
  await backed(copies);
  await until(() => commands.some(([name]) => name === "terminal.park"), 10000);
  assert.ok(commands.some(([name, args]) => name === "pane.close" && args.pane === copies.pane), "the chat pane closes");
  assert.ok(!commands.slice(handedOver(copies).length).some(([name, args]) => name === "pane.swap" && args.target === "p1"), "the user's terminal is parked, not swapped back");
  assert.ok(!commands.some(([name, args]) => name === "pane.close" && args.pane === "term-back"));
  assert.ok(!calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  const host = calls.find(([kind, , args]) => kind === "exec" && args[1] === "version")[2][0];
  const backReads = sessionsCalls(calls).slice(1);
  assert.ok(backReads.length >= 2);
  assert.ok(backReads.every(([, , args]) => args[0] === host && args.slice(1).join(" ") === "sessions --cwd /work/claude --config-dir /Users/me/.claude-work"));
});


const touchesUser = (calls) => calls.filter(([kind, args]) => kind === "hc" && args.includes("t1") && args[0] !== "get");

test("a Back to terminal whose new terminal Herdr refuses to label closes only that new terminal, shows an error notice, swaps the chat back for the user's terminal, and never parks, types into or kills the user's terminal", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, async () => ({ code: 1, stdout: "", stderr: "no label" }));
  } });
  await until(() => copies.chat.takeover?.failure);
  const typed = touchesUser(calls).length;
  await backed(copies);
  await until(() => notes.length);
  await settle();
  assert.deepEqual(commands, [
    ...handedOver(copies),
    ["pane.split", splitArgs({ id: PICKED_ID, pane: copies.pane, cwd: "/work/claude", configDir: "/Users/me/.claude-work" })],
    ["pane.zoom", { pane: "term-back" }],
    ["pane.close", { pane: "term-back" }],
    ["pane.zoom", { pane: copies.pane }],
    ["pane.zoom", { pane: "p1" }],
    ["pane.swap", { pane: copies.pane, target: "p1" }],
    ["pane.close", { pane: copies.pane }],
  ]);
  assert.deepEqual(notes.map((note) => note.level), ["error"]);
  assert.equal(touchesUser(calls).length, typed, "no send, label or kill reached the user's terminal on Back");
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.ok(!calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a Back to terminal whose chat closes while the new terminal starts keeps that new terminal once Claude Code runs there, says so, leaves no taking entry, and never parks or kills the user's terminal", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, async () => {
      await copies.chat.close();
      return { code: 0, stdout: "{}", stderr: "" };
    });
  } });
  await until(() => copies.chat.takeover?.failure);
  store["agent-chat.taking"] = { t1: Date.now() };
  await backed(copies);
  await until(() => notes.length);
  await settle();
  assert.ok(!commands.some(([name, args]) => name === "pane.close" && args.pane === "term-back"));
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "closed", address: "t50", kept: true })]]);
  assert.deepEqual(store["agent-chat.taking"], {});
  assert.ok(!calls.some(([kind, args]) => kind === "hc" && args[0] === "kill"));
});

test("a Back to terminal whose takeover ends while the new terminal starts, as when the chat attaches and parks the terminal, keeps that new terminal once Claude Code runs there, says so, and touches the user's terminal no further", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, async () => {
      copies.chat.takeover.parking = true;
      copies.chat.parked();
      return { code: 0, stdout: "{}", stderr: "" };
    });
  } });
  await until(() => copies.chat.takeover?.failure);
  await backed(copies);
  await until(() => notes.length);
  await settle();
  assert.deepEqual(commands.filter(([name]) => name === "terminal.park"), [["terminal.park", { terminal: "t1" }]], "only the attach parked the user's terminal");
  assert.ok(!commands.some(([name, args]) => name === "pane.close" && args.pane === "term-back"));
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "closed", address: "t50", kept: true })]]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a Back to terminal whose new pane Herdr refuses to close and whose hc kill fails reports in its notice that the new terminal stays open, and still kills nothing of the user's", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, async () => ({ code: 1, stdout: "", stderr: "no label" }));
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name === "pane.close" && args.pane === "term-back") throw new Error("pane busy");
      return run(name, args);
    };
    const hc = globalThis.host.hc;
    globalThis.host.hc = async (args) => {
      if (args[0] !== "kill") return hc(args);
      calls.push(["hc", args]);
      return { code: 1, stdout: "", stderr: "no kill" };
    };
  } });
  await until(() => copies.chat.takeover?.failure);
  await backed(copies);
  await until(() => notes.length);
  await settle();
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "label", reason: "no label", address: "t50", ended: false })]]);
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), [killArgs("t50")]);
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("Back to terminal holds the terminal's taking mark past the switch run while its new terminal starts, so a Chat there starts nothing, and removes it after success and after failure", async (t) => {
  for (const labelled of [0, 1]) {
    const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
    let release;
    const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
      exitsOn(calls);
      backTerminal(TAKE_LOCAL, calls, () => new Promise((resolve) => (release = () => resolve({ code: labelled, stdout: "{}", stderr: "" }))));
    } });
    await until(() => copies.chat.takeover?.failure);
    await until(() => !Object.hasOwn(store["agent-chat.taking"] ?? {}, "t1"), TAKING_LINGER_MS + 2000);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    await backed(copies);
    await until(() => release);
    for (let waited = 0; waited <= SWITCHING_MS; waited += 10000) {
      t.mock.timers.tick(10000);
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(Date.now() - store["agent-chat.taking"].t1 < SWITCHING_MS);
    const before = [...commands];
    const noted = notes.length;
    const { chatInPlace } = await import("../mods/agent-chat-pane/main.js");
    await chatInPlace({ pane: TAKE_LOCAL.pane, terminal: TAKE_LOCAL.terminal, tab: TAKE_LOCAL.tab, cwd: TAKE_LOCAL.cwd }, context());
    assert.deepEqual(commands, before);
    assert.deepEqual(notes.slice(noted).map((note) => note.level), ["info"]);
    release();
    await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === copies.pane));
    await settle();
    t.mock.timers.reset();
    assert.deepEqual(store["agent-chat.taking"], {}, labelled ? "after failure" : "after success");
    assert.equal(commands.some(([name]) => name === "terminal.park"), !labelled);
  }
});

test("a second Back to terminal click while the first one runs starts no second terminal", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  let release;
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, () => new Promise((resolve) => (release = () => resolve({ code: 0, stdout: "{}", stderr: "" }))));
  } });
  await until(() => copies.chat.takeover?.failure);
  await backed(copies);
  await until(() => release);
  await backed(copies);
  copies.chat.backToTerminal(context());
  await settle();
  release();
  await until(() => commands.some(([name]) => name === "terminal.park"));
  await settle();
  assert.equal(commands.filter(([name]) => name === "pane.split").length, 2, "the takeover's chat split and one Back split");
  assert.deepEqual(commands.filter(([name, args]) => name === "pane.split" && args.argv), [["pane.split", splitArgs({ id: PICKED_ID, pane: copies.pane, cwd: "/work/claude", configDir: "/Users/me/.claude-work" })]]);
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "label").map(([, args]) => args), [labelArgs("t50", PICKED_ID)]);
  assert.deepEqual(commands.filter(([name]) => name === "terminal.park"), [["terminal.park", { terminal: "t1" }]]);
});

test("a Back to terminal that succeeds on a terminal the switch made ends only that terminal: Herdr's pane close, else hc kill on its machine, and a park only when both fail", async (t) => {
  for (const [target, closes, killed] of [[TAKE_LOCAL, true, null], [TAKE_LOCAL, false, 0], [TAKE_LOCAL, false, 1], [TAKE_REMOTE, false, 0]]) {
    const made = { "agent-chat.terminal": PICKED_ID };
    const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD, remote: Boolean(target.machine), core: { [target.terminal]: { address: target.terminal, state: "live", labels: made } } });
    const address = target.machine ? `${target.machine}/t50` : "t50";
    const copies = await takeoverFrom(target, { claude: "claude-code", setup: () => {
      exitsOn(calls, { labels: made });
      backTerminal(target, calls, undefined, address);
      const run = globalThis.host.run;
      globalThis.host.run = (name, args) => {
        if (name === "pane.close" && args.pane === target.pane && !closes) throw new Error("pane busy");
        return run(name, args);
      };
      const hc = globalThis.host.hc;
      globalThis.host.hc = async (args) => {
        if (args[0] !== "kill") return hc(args);
        calls.push(["hc", args]);
        return { code: killed, stdout: "{}", stderr: "" };
      };
    } });
    await until(() => copies.chat.takeover?.failure);
    assert.equal(copies.chat.takeover.made, true);
    await backed(copies);
    await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === copies.pane));
    await settle();
    const label = `${target.machine} ${closes} ${killed}`;
    const tail = closes ? [["pane.close", { pane: target.pane }]] : killed === 0 ? [] : [["terminal.park", { terminal: target.terminal }]];
    assert.deepEqual(commands.slice(commands.findIndex(([name, args]) => name === "pane.close" && args.pane === copies.pane)), [["pane.close", { pane: copies.pane }], ...tail], label);
    assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill").map(([, args]) => args), closes ? [] : [killArgs(target.terminal)], label);
    assert.ok(!commands.some(([name, args]) => name === "pane.close" && args.pane === "term-back"), label);
    assert.deepEqual(exitSends(calls), [typedExit(target.terminal)], label);
    assert.deepEqual(notes, [], label);
    assert.deepEqual(store["agent-chat.taking"], {}, label);
  }
});

test("a Back to terminal whose takeover ends while its new terminal starts tries no close and no kill of that terminal, even where Herdr would refuse both, and shows the notice that names it", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls, async () => {
      copies.chat.takeover.parking = true;
      copies.chat.parked();
      return { code: 0, stdout: "{}", stderr: "" };
    });
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name === "pane.close" && args.pane === "term-back") throw new Error("pane busy");
      return run(name, args);
    };
    const hc = globalThis.host.hc;
    globalThis.host.hc = async (args) => {
      if (args[0] !== "kill") return hc(args);
      calls.push(["hc", args]);
      return { code: 1, stdout: "", stderr: "no kill" };
    };
  } });
  await until(() => copies.chat.takeover?.failure);
  await backed(copies);
  await until(() => notes.length);
  await settle();
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "closed", address: "t50", kept: true })]]);
  assert.ok(notes[0].body.includes("t50"));
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "kill"), []);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a Back to terminal whose session another live chat pane hosts, as after a second Chat on the terminal, starts no claude --resume and swaps the terminal back", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => copies.chat.takeover?.failure);
  assert.equal(copies.chat.takeover.own.id, PICKED_ID);
  livePanes = [...livePanes, { pane: "chat-second", terminal: null, mod: "agent-chat", tab: "tab2" }];
  store["agent-chat.hosted"] = { "chat-second": { session: PICKED_ID, machine: null, takeover: CONTINUE_ID } };
  await backed(copies);
  await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === copies.pane));
  await settle();
  assert.deepEqual(commands, [...handedOver(copies), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "hosted" })]]);
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && args[0] === "label"), []);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a Back to terminal whose read of the live panes fails after Claude Code is gone starts no claude --resume, kills nothing, and swaps the terminal back with one error notice", async (t) => {
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => copies.chat.takeover?.failure);
  const before = commands.length;
  const terminals = globalThis.host.terminals;
  const panes = globalThis.host.panes;
  let read = false;
  let threw = 0;
  globalThis.host.terminals = () => {
    read = true;
    return terminals();
  };
  globalThis.host.panes = () => {
    if (read && !threw) {
      threw += 1;
      throw new Error("panes gone");
    }
    return panes();
  };
  draw(copies.chat);
  clickOn("chat-back-terminal", context());
  await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === copies.pane));
  await settle();
  assert.equal(threw, 1, "the panes read after the gone check threw");
  assert.deepEqual(commands.slice(before), [["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: copies.pane, target: "p1" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual(notes.map((note) => [note.level, note.body]), [["error", backText({ failure: "hosted" })]]);
  assert.deepEqual(calls.filter(([kind, args]) => kind === "hc" && (args[0] === "label" || args[0] === "kill")), []);
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a Chat refused because Claude Code did not exit in time keeps whether the switch made the terminal, so a later Back closes that terminal", async (t) => {
  const made = { "agent-chat.terminal": PICKED_ID };
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD, core: { t1: { address: "t1", state: "live", labels: made } } });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls, { exits: false, labels: made });
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => exitSends(calls).length);
  await settle();
  t.mock.timers.tick(EXIT_WAIT_MS + 1000);
  await until(() => copies.chat.takeover?.refused);
  t.mock.timers.reset();
  assert.deepEqual([copies.chat.takeover.refused, copies.chat.takeover.made], ["exit", true]);
  live = [listedTerminal("t1", "zsh")];
  await backed(copies);
  await until(() => commands.some(([name, args]) => name === "pane.close" && args.pane === "p1"));
  await settle();
  assert.deepEqual(commands.slice(commands.findIndex(([name, args]) => name === "pane.close" && args.pane === copies.pane)), [["pane.close", { pane: copies.pane }], ["pane.close", { pane: "p1" }]]);
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(exitSends(calls), [typedExit("t1")]);
});

test("Back to terminal puts the user's terminal back as it was when the session runs in a chat elsewhere, when Claude Code still runs there, or when the session is unknown", async (t) => {
  const alive = continueMachine(t, { sessions: () => [continueEntry(PICKED_ID, "alive")], record: OWN_RECORD });
  const refused = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(alive);
    backTerminal(TAKE_LOCAL, alive);
  } });
  await until(() => refused.chat.takeover?.refused);
  assert.equal(refused.chat.takeover.refused, "alive");
  await backed(refused);
  assert.deepEqual(commands, [...handedOver(refused), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: refused.pane, target: "p1" }], ["pane.close", { pane: refused.pane }]]);
  const busy = continueMachine(t, { record: OWN_RECORD });
  const running = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(busy, { status: "unknown", sent: MISMATCH });
    backTerminal(TAKE_LOCAL, busy);
  } });
  await until(() => running.chat.takeover?.refused);
  assert.ok(running.chat.takeover.own, "the session is known");
  await backed(running);
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(commands, [...handedOver(running), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: running.pane, target: "p1" }], ["pane.close", { pane: running.pane }]]);
  const unknown = continueMachine(t, { sessions: () => {
    throw new Error("disk gone");
  } });
  const listless = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(unknown);
    backTerminal(TAKE_LOCAL, unknown);
  } });
  await until(() => listless.chat.takeover?.failure);
  await backed(listless);
  assert.deepEqual(commands, [...handedOver(listless), ["pane.zoom", { pane: "p1" }], ["pane.swap", { pane: listless.pane, target: "p1" }], ["pane.close", { pane: listless.pane }]]);
});

test("Chat refuses in the pane, types nothing and offers Back, when Claude Code is the terminal's own program or Herdr cannot tell whether it runs", async (t) => {
  for (const [claude, own, refused] of [["claude-code", true, "alone"], ["unlisted", false, "unknown"]]) {
    const calls = continueMachine(t, { core: own ? {} : { t1: null } });
    const copies = await takeoverFrom(TAKE_LOCAL, { claude, setup: () => exitsOn(calls, { own }) });
    await until(() => copies.chat.takeover.refused);
    assert.equal(copies.chat.takeover.refused, refused);
    await until(() => Object.hasOwn(store["agent-chat.declined"] ?? {}, "t1"));
    assert.deepEqual(exitSends(calls), [], refused);
    assert.deepEqual(hcRuns(calls), []);
    draw(copies.chat);
    assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"), refused);
    await copies.chat.close();
  }
});

test("Chat refuses when Claude Code does not exit within the wait, and fails with hc's reason when /exit cannot be typed, and starts nothing", async (t) => {
  const calls = continueMachine(t);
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
  const blocked = continueMachine(t);
  const again = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(blocked, { sent: { code: 2, stdout: "", stderr: JSON.stringify({ error: { message: "the terminal is blocked" } }) } }) });
  await until(() => again.chat.takeover.failure);
  assert.deepEqual([again.chat.takeover.failure, again.chat.takeover.reason], ["exit", "the terminal is blocked"]);
  assert.deepEqual(hcRuns(blocked), []);
  assert.ok(!commands.some(([name]) => name === "terminal.park"));
});

test("a takeover copy that closes while Claude Code exits in the terminal writes no start offer and no hosted record, parks nothing and shows no notice", async (t) => {
  const calls = continueMachine(t);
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
    const calls = continueMachine(t, { core: { t1: { address: "t1", state: "live", labels: { "agent-chat.terminal": CONTINUE_ID } } } });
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
  const calls = continueMachine(t, { sessions: () => [] });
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

test("a takeover whose session list waits past the switch run keeps its terminal's taking mark fresh, so a second Chat there still starts nothing", async (t) => {
  const calls = continueMachine(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  for (let waited = 0; waited <= SWITCHING_MS; waited += 10000) {
    t.mock.timers.tick(10000);
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(copies.chat.takeover?.sessions);
  assert.ok(Date.now() - store["agent-chat.taking"].t1 < SWITCHING_MS);
  const { chatInPlace } = await import("../mods/agent-chat-pane/main.js");
  await chatInPlace({ pane: TAKE_LOCAL.pane, terminal: TAKE_LOCAL.terminal, tab: TAKE_LOCAL.tab, cwd: TAKE_LOCAL.cwd }, context());
  assert.deepEqual(commands, handedOver(copies));
  assert.deepEqual(store["agent-chat.takeover"], {});
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "info");
  assert.deepEqual(hcRuns(calls), []);
  t.mock.timers.reset();
});

test("Chat on a terminal beside other panes zooms nothing, so they stay in view, and Back to terminal swaps and closes with no zoom", async (t) => {
  const calls = continueMachine(t, { sessions: () => [] });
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
  const calls = continueMachine(t, { sessions: () => [] });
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

test("a takeover whose started host ends before its first state offers Back to terminal, marks its terminal declined, and lets the terminal's taking mark go after the linger", async (t) => {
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
  assert.ok(Number.isFinite(store["agent-chat.taking"]["vps/t7"]));
  t.mock.timers.tick(11000);
  await new Promise((r) => setTimeout(r, 350));
  assert.ok(Object.hasOwn(store["agent-chat.declined"], "vps/t7"));
  t.mock.timers.tick(TAKING_LINGER_MS);
  await new Promise((r) => setTimeout(r, 350));
  assert.ok(!Object.hasOwn(store["agent-chat.taking"], "vps/t7"), "the sweep is held no longer than the linger");
  assert.ok(Object.hasOwn(store["agent-chat.declined"], "vps/t7"));
  t.mock.timers.reset();
  draw(copies.chat);
  assert.ok(globalThis.handlers.some(([kind, , at]) => kind === "on_click" && at === "chat-back-terminal"));
  await backed(copies);
  assert.deepEqual(commands, [...handedOver(copies, TAKE_REMOTE), ["pane.zoom", { pane: "vps/p3" }], ["pane.swap", { pane: copies.pane, target: "vps/p3" }], ["pane.close", { pane: copies.pane }]]);
  assert.deepEqual(store["agent-chat.taking"], {});
});

test("a park Herdr refuses keeps the terminal and the attached chat and shows Herdr's reason", async (t) => {
  continueMachine(t, { sessions: () => [] });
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
  const calls = continueMachine(t);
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

const ORPHAN_ID = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
const sessionHost = (address, session) => ({ address, state: "live", labels: { "agent-chat.session": session } });
const killsInto = (killed) => {
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => (args[0] === "kill" ? (killed.push(args), { code: 0, stdout: "", stderr: "" }) : hc(args));
};

test("a takeover pane that gets no hand-off marks that it shows no session, so the sweep ends an orphan host and keeps a shown host and a switch terminal", async (t) => {
  continueMachine(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  liveSpaces = chatSpaces();
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }, { pane: "chat-lost", terminal: null, mod: "agent-chat", tab: "tab1" }];
  store[HOSTED_KEY] = { chat1: { session: PICKED_ID, machine: null } };
  live = [{ ...listedTerminal("t1", "zsh"), labels: { "agent-chat.terminal": CONTINUE_ID } }, sessionHost("t8", PICKED_ID), sessionHost("t9", ORPHAN_ID)];
  const killed = [];
  killsInto(killed);
  const props = { takeover: CONTINUE_ID, pane: "chat-lost" };
  const { view, cx } = await open(props);
  cx.timers[SWEEP_MS](cx);
  assert.equal(store[EMPTY_KEY], undefined, "a takeover that has not ended holds the sweep");
  t.mock.timers.tick(11000);
  await until(() => view.takeover.failure);
  assert.equal(view.takeover.failure, "lost");
  globalThis.shownProps = props;
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store[EMPTY_KEY], { "chat-lost": true });
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, [["kill", "t9"]]);
  await view.close();
  assert.deepEqual(store[EMPTY_KEY], {});
});

test("a takeover pane whose switch fails with no session marks that it shows no session, so the sweep ends an orphan host and keeps a shown host and the terminal the user handed over", async (t) => {
  const calls = continueMachine(t, { sessions: () => {
    throw new Error("disk gone");
  } });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", own: true, setup: () => exitsOn(calls) });
  await until(() => copies.chat.takeover?.failure);
  assert.ok(!copies.chat.chat);
  await until(() => !Object.hasOwn(store["agent-chat.taking"] ?? {}, "t1"), TAKING_LINGER_MS + 2000);
  livePanes = [...livePanes, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }];
  store[HOSTED_KEY] = { chat1: { session: PICKED_ID, machine: null } };
  live = [{ ...listedTerminal("t1", "zsh"), labels: { "agent-chat.terminal": CONTINUE_ID } }, sessionHost("t8", PICKED_ID), sessionHost("t9", ORPHAN_ID)];
  const killed = [];
  killsInto(killed);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  globalThis.shownProps = copies.props;
  copies.cx.timers[SWEEP_MS](copies.cx);
  assert.deepEqual(store[EMPTY_KEY], { [copies.pane]: true });
  t.mock.timers.tick(ORPHAN_MS);
  copies.cx.timers[SWEEP_MS](copies.cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, [["kill", "t9"]]);
});

test("a takeover pane whose switch refuses marks that it shows no session", async (t) => {
  const calls = continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", own: true, setup: () => exitsOn(calls, { own: true }) });
  await until(() => copies.chat.takeover?.refused);
  assert.ok(!copies.chat.chat && !copies.chat.takeover.failure);
  globalThis.shownProps = copies.props;
  copies.cx.timers[SWEEP_MS](copies.cx);
  assert.deepEqual(store[EMPTY_KEY], { [copies.pane]: true });
});

test("a take-back pane that Herdr can neither put in the terminal's place nor close marks that it shows no session", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID)] });
  const copies = await takeoverFrom(TAKE_LOCAL, { auto: true, own: true, setup: () => {
    live = [{ ...listedTerminal("t1", "zsh"), argv: ["/bin/sh", "-c", "line", "sh", TAKE_LOCAL.cwd, CONTINUE_ID, ""] }];
    const run = globalThis.host.run;
    globalThis.host.run = (name, args) => {
      if (name === "pane.swap" || name === "pane.close") throw new Error("not in the same tab");
      return run(name, args);
    };
  } });
  await until(() => copies.chat.takeover?.back);
  assert.ok(!copies.chat.chat && !copies.chat.takeover.refused && !copies.chat.takeover.failure);
  assert.deepEqual(hcRuns(calls), []);
  globalThis.shownProps = copies.props;
  copies.cx.timers[SWEEP_MS](copies.cx);
  assert.deepEqual(store[EMPTY_KEY], { [copies.pane]: true });
});

test("a takeover pane that lists sessions for a pick drops its no-session mark once the pick starts a chat", async (t) => {
  continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL, { own: true });
  await until(() => copies.chat.takeover?.sessions);
  globalThis.shownProps = copies.props;
  copies.cx.timers[SWEEP_MS](copies.cx);
  assert.deepEqual(store[EMPTY_KEY], { [copies.pane]: true });
  await copies.chat.takeoverPick(copies.chat.takeover.sessions[0], copies.cx);
  await until(() => copies.chat.chat);
  assert.deepEqual(store[EMPTY_KEY], {});
  assert.equal(store[HOSTED_KEY][copies.pane].session, copies.chat.chat.id);
});

test("Continue in chat's new chat records its new pane as a hosted chat pane with its session and machine", async () => {
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  assert.deepEqual(store["agent-chat.hosted"], { [`chat-new-${paneCount}`]: { session: split.props.session, machine: null } });
  const remote = await launchFrom({ space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: null });
  assert.deepEqual(store["agent-chat.hosted"][`chat-new-${paneCount}`], { session: remote.props.session, machine: "vps" });
});

test("Terminal on a running chat whose session has no transcript yet lists the sessions before the stop, and puts a terminal with a new claude under the session's own id in its folder in the chat's place", async () => {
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
  assert.equal(commands[0][1].argv[2], claudeLine(SESSION_ID, "--session-id"));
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

test("while a switch to a terminal runs, the chat pane shows its progress in place of the composer and the Ended bar, and the composer or the Ended bar is back once it ends", async (t) => {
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
  live = live.filter((entry) => entry.address !== "t77");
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

test("Resume starts nothing while a switch of the session runs, and says why in the Ended bar", async (t) => {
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
  assert.deepEqual(notes, []);
  assert.deepEqual(hcRuns(calls), []);
  assert.ok(!view.chat.resume?.busy);
  const why = `A switch of this session to a terminal has not reported its end, so it was not resumed. Resume again once that switch ends, or after ${SWITCHING_MS / 60000} minutes.`;
  assert.equal(view.chat.resume.failure.reason, why);
  t.mock.timers.tick(11000);
  await until(() => !view.switching);
  t.mock.timers.reset();
  assert.deepEqual(hcRuns(calls), []);
  assert.ok(draw(view).includes(why));
  assert.ok(hasId("chat-ended-note") && hasId("chat-resume"));
});

function stoppedWithUnsent({ switchedAt }) {
  const calls = chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkReply(1)]);
  hostAppend(SESSION_ID, [exitOf("stopped", [UNSENT_ITEM])], { run: 2, cwd: RESUME_CWD, session_id: SESSION_ID, queue: { paused: true, items: [] }, ended: { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] } });
  store["agent-chat.switching"] = { [SESSION_ID]: switchedAt };
  resuming(calls, {
    run: () => {
      hostResumes([historyPrompt(1), sdkReply(1)], 3);
      return { code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" };
    },
  });
  return calls;
}

test("in a fresh mod copy, Resume of a stopped session whose switching mark a cut-off switch left behind says why in the Ended bar and starts nothing while the mark lasts", async () => {
  const calls = stoppedWithUnsent({ switchedAt: Date.now() - 41000 });
  const { view, cx } = await open({ session: SESSION_ID, machine: null }, await copyOf("restarted-mid-switch"));
  await until(() => view.chat.end);
  draw(view);
  assert.ok(draw(view).includes("The session was stopped. Resume puts 1 unsent message back in the box."));
  clickOn("chat-resume", cx);
  await until(() => view.chat.resume?.failure);
  assert.deepEqual(hostRuns(calls), []);
  assert.deepEqual(notes, []);
  assert.ok(draw(view).includes(`A switch of this session to a terminal has not reported its end, so it was not resumed. Resume again once that switch ends, or after ${SWITCHING_MS / 60000} minutes.`));
  assert.ok(hasId("chat-resume") && !view.chat.resume.busy);
  assert.equal(globalThis.box.text, "");
});

test("in a fresh mod copy, Resume of a stopped session whose switching mark is older than SWITCHING_MS starts the host with --resume and puts the unsent message back in the box", async () => {
  const calls = stoppedWithUnsent({ switchedAt: Date.now() - SWITCHING_MS - 1000 });
  const { view, cx } = await open({ session: SESSION_ID, machine: null }, await copyOf("after-mark-lapsed"));
  await until(() => view.chat.end);
  draw(view);
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end && seen(view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [SESSION_ID]);
  assert.ok(hcRuns(calls)[0].includes("--resume"));
  assert.equal(globalThis.box.text, "Then run the tests.");
  assert.deepEqual(view.files, ["/work/a.md"]);
  draw(view);
  assert.ok(hasId("chat-composer") && !hasId("chat-ended"));
});

test("a Resume whose check for a switch terminal throws says why in the Ended bar and starts nothing", async () => {
  const { view, cx, calls } = await endedPane([exitOf("stopped", [UNSENT_ITEM])], { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] });
  resuming(calls);
  const terminalsNow = globalThis.host.terminals;
  globalThis.host.terminals = () => {
    throw new Error("model gone");
  };
  try {
    clickOn("chat-resume", cx);
    await until(() => view.chat.resume?.failure);
  } finally {
    globalThis.host.terminals = terminalsNow;
  }
  assert.deepEqual(hostRuns(calls), []);
  assert.ok(draw(view).includes("Herdr could not check whether a terminal runs this session, so it was not resumed: model gone"));
  assert.ok(hasId("chat-resume") && !view.chat.resume.busy);
  assert.equal(globalThis.box.text, "");
});

test("a New chat whose check for a switch terminal throws says why in the Ended bar and starts no new chat", async () => {
  const { view, cx } = await endedPane([exitOf("session-not-found", [UNSENT_ITEM])], { at: 1, code: 6, reason: "session-not-found", unsent: [UNSENT_ITEM] });
  newChatMachine();
  const terminalsNow = globalThis.host.terminals;
  globalThis.host.terminals = () => {
    throw new Error("model gone");
  };
  try {
    draw(view);
    clickOn("chat-new", cx);
    await until(() => view.chat.resume?.failure);
  } finally {
    globalThis.host.terminals = terminalsNow;
  }
  await settle();
  assert.deepEqual(commands, []);
  assert.equal(view.chat.fresh, undefined);
  assert.deepEqual(notes, []);
  assert.ok(draw(view).includes("Herdr could not check whether a terminal runs this session, so no new chat was started: model gone"));
  assert.ok(hasId("chat-new"));
});

test("when an older host stops for the restart on the current version while a switching mark holds the session, the restart's Resume says why in the Ended bar, starts no host and ends the restart", async () => {
  const { view, calls } = await sessionPane({ patch: { ...OLD_HOST, cwd: RESUME_CWD, session_id: SESSION_ID } });
  await until(() => stopsSent().length === 1);
  assert.equal(view.upgrading, true);
  resuming(calls);
  store["agent-chat.switching"] = { [SESSION_ID]: Date.now() };
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.resume?.failure);
  await settle();
  assert.equal(view.chat.end.upgrade, true);
  assert.equal(view.chat.resume.failure.error, "switch");
  assert.ok(draw(view).includes(`A switch of this session to a terminal has not reported its end, so it was not resumed. Resume again once that switch ends, or after ${SWITCHING_MS / 60000} minutes.`));
  assert.deepEqual(hostRuns(calls), []);
  assert.equal(view.upgrading, false);
});

test("a switch whose cx starts refusing every use mid-way uses it no more, so it still clears its switch mark and gives its own notice, and a Resume after it goes ahead", async (t) => {
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => view.chat.end);
  switchMachine(calls, listening, { shows: false });
  const replaced = { now: false };
  const refusals = [];
  const cx = context();
  const refuse = () => {
    if (!replaced.now) return;
    refusals.push("cx");
    throw new Error("the build was reloaded");
  };
  cx.notify = () => refuse();
  const sleep = cx.sleep;
  cx.sleep = (ms) => (refuse(), sleep(ms));
  cx.spawn = (body) => {
    const task = Promise.resolve().then(() => body(cx));
    task.catch(() => {});
    cx.tasks.push(task);
    return task;
  };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  store["agent-chat.switch"] = { [SWITCH_PANE]: { session: SESSION_ID, at: Date.now() } };
  view.switchAsked(cx);
  await until(() => splits().length === 1);
  assert.deepEqual(Object.keys(store["agent-chat.switching"]), [SESSION_ID]);
  replaced.now = true;
  t.mock.timers.tick(11000);
  await until(() => !view.switching);
  t.mock.timers.reset();
  await Promise.allSettled(cx.tasks);
  assert.deepEqual(store["agent-chat.switching"], {});
  assert.equal(notes.length, 1);
  assert.doesNotMatch(notes[0].body, /the build was reloaded/);
  assert.deepEqual(refusals, []);
  resuming(calls);
  draw(view);
  clickOn("chat-resume", context());
  await until(() => hcRuns(calls).length === 1);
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
  await until(() => view.chat.resume?.failure);
  assert.ok(draw(view).includes("Terminal t77 runs this session's Claude Code, so it was not resumed. Close that terminal first."));
  assert.deepEqual(hcRuns(calls), []);
  view.chat.end = { kind: "ended", reason: "session-not-found", unsent: [] };
  view.newChat(cx);
  await until(() => view.chat.resume?.failure);
  view.chat.end = { kind: "ended", reason: "stopped", unsent: [] };
  ask(listening);
  await settle();
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /t77/);
  assert.ok(draw(view).includes("Terminal t77 runs this session's Claude Code, so no new chat was started. Close that terminal first."));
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

const RESUME_UNSENT = { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] };
const tell = (listening, command) => listening.splice(0).forEach((resolve) => resolve(command));
const askResume = (pane, session = SESSION_ID, at = Date.now()) => (store[RESUME_KEY] = { [pane]: { session, at } });

function resumeHere(panes = [SWITCH_PANE]) {
  livePanes = panes.map((pane) => ({ pane, terminal: null, mod: "agent-chat", tab: "tab1" }));
  store[HOSTED_KEY] = { [SWITCH_PANE]: { session: SESSION_ID, machine: null } };
}

test("the resume command runs the Ended bar's Resume only in the chat whose pane and session the request names, while the request is fresh", async () => {
  const listening = listen();
  const { view, calls } = await endedPane([exitOf("stopped", [UNSENT_ITEM])], RESUME_UNSENT);
  resumeHere();
  resuming(calls);
  for (const [pane, session, at, why] of [["chat-b", SESSION_ID, Date.now(), "another pane"], [SWITCH_PANE, NEW_SESSION, Date.now(), "another session"], [SWITCH_PANE, SESSION_ID, Date.now() - SWITCH_MS, "a stale request"]]) {
    askResume(pane, session, at);
    tell(listening, "resume");
    await settle();
    assert.deepEqual(hostRuns(calls), [], why);
    assert.ok(view.chat.end && !view.chat.resume, why);
  }
  assert.deepEqual(notes, []);
  askResume(SWITCH_PANE);
  tell(listening, "switch");
  await settle();
  assert.deepEqual(hostRuns(calls), [], "the switch command leaves a resume request alone");
  assert.deepEqual(Object.keys(store[RESUME_KEY]), [SWITCH_PANE]);
  tell(listening, "resume");
  await until(() => view.chat.attached && !view.chat.end && seen(view).includes("Host reply 1"));
  assert.deepEqual(hostRuns(calls), [SESSION_ID]);
  assert.deepEqual(store[RESUME_KEY], {});
  assert.equal(globalThis.box.text, "Then run the tests.", "the unsent message goes back in the box, as the Ended bar's Resume puts it");
  assert.deepEqual(notes, []);
});

test("of two chat panes on one ended session, a resume request for pane B is taken only by the copy in pane B", async () => {
  const { view: a, calls } = await endedPane([exitOf("stopped")], STOPPED);
  const { view: b } = await open({ session: SESSION_ID, machine: null, pane: "chat-b" });
  await until(() => b.chat.end);
  resumeHere([SWITCH_PANE, "chat-b"]);
  resuming(calls);
  askResume("chat-b");
  globalThis.shownProps = { session: SESSION_ID, machine: null, pane: SWITCH_PANE };
  a.resumeAsked(context());
  await settle();
  assert.ok(!a.chat.resume);
  assert.deepEqual(Object.keys(store[RESUME_KEY]), ["chat-b"]);
  globalThis.shownProps = { session: SESSION_ID, machine: null, pane: "chat-b" };
  b.resumeAsked(context());
  assert.ok(b.chat.resume?.busy);
  assert.deepEqual(store[RESUME_KEY], {});
  await until(() => b.chat.attached && !b.chat.end);
  assert.deepEqual(hostRuns(calls), [SESSION_ID]);
  assert.ok(a.chat.end);
  assert.deepEqual(notes, []);
});

test("a resume request for a chat whose session still runs, or whose session Claude Code no longer has, starts nothing and gives a notice that says why", async () => {
  const running = await sessionPane();
  resumeHere();
  askResume(SWITCH_PANE);
  running.view.resumeAsked(context());
  await settle();
  assert.deepEqual(notes.map(({ body, level }) => [body, level]), [["This chat's session still runs, so there is nothing to resume.", "info"]]);
  assert.deepEqual(store[RESUME_KEY], {});
  assert.deepEqual(hostRuns(running.calls), []);

  notes = [];
  const missing = await endedPane([exitOf("session-not-found")], { at: 1, code: 6, reason: "session-not-found", unsent: [] });
  resumeHere();
  resuming(missing.calls);
  askResume(SWITCH_PANE);
  missing.view.resumeAsked(context());
  await settle();
  assert.deepEqual(notes.map(({ body }) => body), ["This chat's session cannot be resumed, so it was not resumed. The chat says why."]);
  assert.deepEqual(hostRuns(missing.calls), []);
  assert.ok(!missing.view.chat.resume);
});

test("a resume request while a switch holds the session, or while another host runs it, starts nothing and says why in the Ended bar, as Resume does", async () => {
  const held = await endedPane([exitOf("stopped")], STOPPED);
  resumeHere();
  resuming(held.calls);
  store["agent-chat.switching"] = { [SESSION_ID]: Date.now() };
  askResume(SWITCH_PANE);
  held.view.resumeAsked(context());
  await until(() => held.view.chat.resume?.failure);
  assert.match(held.view.chat.resume.failure.reason, /^A switch of this session to a terminal has not reported its end, so it was not resumed\./);
  assert.ok(draw(held.view).includes(held.view.chat.resume.failure.reason));
  assert.deepEqual(hostRuns(held.calls), []);

  store["agent-chat.switching"] = {};
  const elsewhere = await endedPane([exitOf("stopped")], STOPPED);
  resumeHere();
  resuming(elsewhere.calls, { sessions: () => ({ code: 0, stdout: JSON.stringify({ sessions: [{ session_id: SESSION_ID, host: "alive" }] }), stderr: "" }) });
  askResume(SWITCH_PANE);
  elsewhere.view.resumeAsked(context());
  await until(() => elsewhere.view.chat.resume?.failure);
  assert.equal(elsewhere.view.chat.resume.failure.error, "running");
  draw(elsewhere.view);
  assert.ok(hasId("chat-ended-note"));
  assert.deepEqual(hostRuns(elsewhere.calls), []);
  assert.deepEqual(notes, []);
});

test("a resume request for a pane Herdr no longer lists is taken by no chat and starts nothing", async () => {
  const listening = listen();
  const { view, calls } = await endedPane([exitOf("stopped")], STOPPED);
  resumeHere([]);
  resuming(calls);
  askResume(SWITCH_PANE);
  tell(listening, "resume");
  await settle();
  assert.deepEqual(hostRuns(calls), []);
  assert.ok(view.chat.end && !view.chat.resume);
  assert.deepEqual(Object.keys(store[RESUME_KEY]), [SWITCH_PANE]);
  assert.deepEqual(notes, []);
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

const pictures = () => globalThis.drawn.filter((text) => text.startsWith("image:"));
const keptFolder = () => join(chatApp, FOLDER);
const sdkText = (uuid, text, extra = {}) => ({ type: "assistant", uuid, parent_tool_use_id: null, message: { id: `m-${uuid}`, role: "assistant", content: [{ type: "text", text }] }, ...extra });
const sdkPasted = (uuid, text, bytes) => ({ type: "user", uuid, isReplay: true, message: { role: "user", content: [{ type: "text", text }, { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from(bytes).toString("base64") } }] } });

function previewing() {
  rmSync(keptFolder(), { recursive: true, force: true });
  const calls = [];
  const base = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command === "node") return base(command, args, options);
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

async function imagePane(messages, shown) {
  chatMachine();
  const calls = previewing();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, messages);
  hostAppend(SESSION_ID, [], { pid: HOST_PID });
  const opened = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(opened.view).includes(shown));
  draw(opened.view);
  await settle();
  draw(opened.view);
  return { ...opened, calls };
}

test("in a session pane, a Markdown image of a readable local file draws through a checked link, and a remote, missing or oversized one stays text and never reaches the Markdown view as an image", async () => {
  const shot = join(h, "Shot 1 AM.png");
  const bomb = join(h, "bomb.png");
  writeFileSync(shot, png(1970, 220));
  writeFileSync(bomb, png(60000, 60000));
  const gone = join(h, "gone.png");
  const { calls } = await imagePane([sdkText("a1", `Here it is:\n![shot](<${shot}>)\n![remote](https://tracker.test/p.png)\n![gone](${gone})\n![bomb](${bomb})\nDone.`)], "Done.");
  assert.equal(pictures().length, 1);
  assert.deepEqual(globalThis.markdown, [
    ["md-a1:0", "Here it is:"],
    ["md-a1:0#2", "!\\[remote](https://tracker.test/p.png)"],
    ["md-a1:0#3", `!\\[gone](${gone})`],
    ["md-a1:0#4", `!\\[bomb](${bomb})`],
    ["md-a1:0#5", "Done."],
  ]);
  assert.ok(!calls.some((call) => call.some((arg) => String(arg).includes("tracker.test"))), "a remote image is never fetched or checked");
  const links = readdirSync(keptFolder()).map((name) => join(keptFolder(), name));
  assert.equal(links.length, 1);
  assert.ok(lstatSync(links[0]).isSymbolicLink());
  assert.equal(readlinkSync(links[0]), shot);
  assert.equal(pictures()[0], `image:${FOLDER}/${links[0].split("/").at(-1)}`);
});

test("in a session pane, only the newest images in the shown rows get thumbnails and run a preview command", async () => {
  const shots = Array.from({ length: PREVIEWS + 3 }, (_, i) => {
    const path = join(h, `shot-${i}.png`);
    writeFileSync(path, png(10 + i, 10));
    return path;
  });
  const { view, calls } = await imagePane([...shots.map((path, i) => sdkText(`r${i}`, `Shot ${i}\n![shot ${i}](${path})`)), sdkText("end", "Last")], "Last");
  await until(() => {
    draw(view);
    return new Set(pictures()).size >= PREVIEWS;
  });
  assert.equal(new Set(pictures()).size, PREVIEWS);
  assert.deepEqual(globalThis.markdown.filter(([, md]) => md.startsWith("!\\[shot")).map(([, md]) => md), [0, 1, 2].map((i) => `!\\[shot ${i}](${shots[i]})`));
  const checked = (command) => [...new Set(calls.filter(([name]) => name === command).map((call) => call.at(command === "ln" ? -2 : -1)))].sort();
  assert.deepEqual(checked("stat"), shots.slice(3).sort());
  assert.deepEqual(checked("ln"), shots.slice(3).sort());
});

const sdkTyped = (uuid, text) => ({ type: "user", uuid, isReplay: true, message: { role: "user", content: text } });

test("in a session pane, a prompt that names a local image by its path, quoted or bare and with spaces, shows its thumbnail under the text, which stays as typed", async () => {
  const quoted = join(h, "Screenshot 2026-12-17 at 9.13.38 AM.png");
  const bare = join(h, "Shot 2 at 9 AM.png");
  writeFileSync(quoted, png(40, 20));
  writeFileSync(bare, png(30, 30));
  const typed = `herdr keeps loosing connection to herdr-core "${quoted}"`;
  const second = `and this one ${bare} too`;
  const { view } = await imagePane([sdkTyped("u1", typed), sdkTyped("u2", second), sdkText("a1", "Done.")], "Done.");
  await until(() => {
    draw(view);
    return new Set(pictures()).size === 2;
  });
  const links = readdirSync(keptFolder()).map((name) => join(keptFolder(), name));
  assert.deepEqual(links.map((link) => readlinkSync(link)).sort(), [bare, quoted].sort());
  const promptKeys = globalThis.markdown.filter(([, md]) => md === typed || md === second).map(([id]) => id.slice(3));
  assert.equal(promptKeys.length, 2, "both prompts keep their text exactly as typed, path included");
  for (const key of promptKeys) assert.ok(hasId(`path-${key}-0`), `the prompt ${key} shows the thumbnail of its path`);
  const linkOf = (path) => `image:${FOLDER}/${links.find((link) => readlinkSync(link) === path).split("/").at(-1)}`;
  assert.deepEqual(pictures(), [linkOf(quoted), linkOf(bare)]);
});

test("in a session pane, a prompt path to a missing file, a non-image file, an image-named file that is no image, or text that only looks like a path shows no thumbnail and no error", async () => {
  const plainText = join(h, "notes.txt");
  const fake = join(h, "fake.png");
  writeFileSync(plainText, "plain text");
  writeFileSync(fake, "not a picture");
  const gone = join(h, "gone shot.png");
  const typed = `Look at "${gone}", ${plainText}, ${fake}, folder/shot.png and https://tracker.test/p.png`;
  const { view, calls } = await imagePane([sdkTyped("u1", typed), sdkText("a1", "Done.")], "Done.");
  await until(() => calls.filter(([name]) => name === "stat").length >= 2);
  await settle();
  draw(view);
  assert.deepEqual(pictures(), []);
  assert.ok(globalThis.markdown.some(([, md]) => md === typed), "the text stays as typed");
  assert.ok(!globalThis.tree.some(([, kid]) => String(kid).startsWith("path-") || String(kid).startsWith("paths-")), "no thumbnail or empty strip is drawn");
  assert.ok(!seen(view).includes("[image]"), "no placeholder stands in for a path");
  assert.deepEqual(notes, [], "no note reports an error");
  assert.doesNotMatch(draw(view), /error|failed|could not|refused/i, "the drawn view holds no error text");
  const statted = [...new Set(calls.filter(([name]) => name === "stat").map((call) => call.at(-1)))].sort();
  assert.deepEqual(statted, [fake, gone].sort(), "only paths named as images are checked, and only on this computer");
  assert.ok(!calls.some((call) => call.some((arg) => String(arg).includes("tracker.test") || String(arg).includes("notes.txt"))));
});

async function checkedPane(messages, shown, path) {
  const pane = await imagePane(messages, shown);
  await settle();
  draw(pane.view);
  const touched = (command) => pane.calls.filter(([name, ...args]) => name === command && args.includes(path)).length;
  return { ...pane, touched };
}

test("in a session pane, a reply that names a local image by its bare path shows no path thumbnail and never checks the file", async () => {
  const shot = join(h, "reply shot.png");
  writeFileSync(shot, png(20, 20));
  const { touched } = await checkedPane([sdkText("a1", `Saved it to ${shot} for you.`), sdkText("a2", "Done.")], "Done.", shot);
  assert.ok(!hasIdFrom("path-"));
  assert.equal(touched("stat") + touched("ln"), 0);
  assert.deepEqual(pictures(), []);
});

test("in a session pane, a ! prompt that names a local image shows its command with no path thumbnail and never checks the file", async () => {
  const shot = join(h, "bang shot.png");
  writeFileSync(shot, png(20, 20));
  const { view, touched } = await checkedPane([sdkTyped("u1", `<bash-input>open ${shot}</bash-input>`), sdkText("a1", "Done.")], "Done.", shot);
  assert.ok(seen(view).includes(`open ${shot}`) && hasIdFrom("code-cmd-"), "the prompt shows as its command");
  assert.ok(!hasIdFrom("path-"));
  assert.equal(touched("stat") + touched("ln"), 0);
  assert.deepEqual(pictures(), []);
});

test("in a session pane, a prompt that holds a Markdown image line and the same path in its text draws one picture and checks the file once", async () => {
  const shot = join(h, "both shot.png");
  writeFileSync(shot, png(20, 20));
  const { view, calls } = await imagePane([sdkTyped("u1", `See ${shot} here:\n![s](<${shot}>)`), sdkText("a1", "Done.")], "Done.");
  await until(() => {
    draw(view);
    return pictures().length > 0;
  });
  await settle();
  draw(view);
  assert.equal(pictures().length, 1);
  assert.equal(calls.filter(([name, ...args]) => name === "stat" && args.includes(shot)).length, 1);
  assert.ok(!hasIdFrom("path-"));
});

function remoteLines(msgs) {
  let sent = false;
  const reply = { protocol: 1, run: 1, from: 1, next: msgs.length + 1, gap: false, lines: msgs.map((msg, at) => ({ seq: at + 1, at: 1, kind: "sdk", msg })), live: null, alive: true, init: null };
  return () => (sent ? new Promise(() => {}) : ((sent = true), { code: 0, stdout: JSON.stringify(reply), stderr: "" }));
}

const checkedHere = (calls, path) => calls.some(([kind, command, args]) => kind === "exec" && (command === "stat" || command === "ln") && args.some((arg) => String(arg).includes(path)));

test("in a remote session pane, a prompt path is never looked up on this computer and shows no thumbnail", async () => {
  const shot = join(h, "remote shot.png");
  writeFileSync(shot, png(20, 20));
  const typed = `See "${shot}"`;
  const { view, calls } = await remotePane({ wait: remoteLines([sdkTyped("u1", typed)]) });
  await until(() => globalThis.markdown.some(([, md]) => md === typed) || (draw(view), false));
  await settle();
  draw(view);
  assert.deepEqual(pictures(), []);
  assert.ok(!checkedHere(calls, shot), "the remote path is never checked here");
});

test("in a remote session pane, a Markdown image line with an absolute or home path is never looked up on this computer and stays text", async () => {
  const shot = join(h, "remote md.png");
  writeFileSync(shot, png(20, 20));
  writeFileSync(join(h, "x.png"), png(20, 20));
  const { view, calls } = await remotePane({ wait: remoteLines([sdkText("a1", `![s](<${shot}>)`), sdkText("a2", "![s](~/x.png)"), sdkText("a3", "Done.")]) });
  await until(() => seen(view).includes("Done."));
  await settle();
  draw(view);
  assert.deepEqual(pictures(), []);
  assert.ok(!checkedHere(calls, shot) && !checkedHere(calls, "x.png"), "neither path is checked here");
  const shownText = globalThis.markdown.map(([, md]) => md);
  assert.ok(shownText.includes(`!\\[s](<${shot}>)`), "the absolute line stays text");
  assert.ok(shownText.includes("!\\[s](~/x.png)"), "the home line stays text");
});

async function fullView(width, height) {
  const shot = join(h, "shot.png");
  writeFileSync(shot, png(width, height));
  const pane = await imagePane([sdkText("a1", `![shot](${shot})`), sdkText("a2", "After")], "After");
  assert.equal(pictures().length, 1);
  return { ...pane, shot };
}

test("in a session pane, a click on a thumbnail opens the full view, which takes every key, zooms with z and pans with the arrows, and Esc closes it and gives the focus back", async () => {
  const { view } = await fullView(2000, 1000);
  const [thumb] = pictures();
  const clicked = context();
  handler("on_click", "img-a1:0#0")(null, clicked);
  assert.equal(clicked.stopped, 1);
  assert.ok(clicked.notified > 0);
  draw(view);
  assert.deepEqual(pictures(), [thumb, thumb], "the full view draws through the thumbnail's link");
  assert.equal(globalThis.tree.filter(([parent]) => parent === "agent-chat").at(-1)?.[1], "viewer", "the full view covers the pane");
  const selected = view.state.selected;
  for (const key of ["up", "k", "g", "enter", "end"]) {
    const keyed = context();
    view.key({ key, modifiers: {} }, keyed);
    assert.equal(keyed.stopped, 1, key);
  }
  assert.equal(view.state.selected, selected);
  on("on_size_change", "viewer-image")({ width: 400, height: 300 }, context());
  draw(view);
  view.key({ key: "z", modifiers: {} }, context());
  draw(view);
  assert.deepEqual([picked("w"), picked("h"), picked("left"), picked("top")], [[[2000]], [[1000]], [[-800]], [[-350]]], "z shows the image at full size, centered");
  for (const key of ["right", "down"]) view.key({ key, modifiers: {} }, context());
  draw(view);
  assert.deepEqual([picked("left"), picked("top")], [[[-840]], [[-390]]], "the arrows pan it");
  view.key({ key: "z", modifiers: {} }, context());
  draw(view);
  assert.deepEqual(picked("w"), [], "a second z fits it again");
  view.key({ key: "z", modifiers: {} }, context());
  view.h.focused = false;
  const esc = context();
  view.key({ key: "escape", modifiers: {} }, esc);
  assert.equal(esc.stopped, 1);
  assert.equal(view.viewer, null);
  assert.deepEqual(view.view, { zoomed: false, x: 0, y: 0 });
  assert.equal(view.h.is_focused(), true);
  draw(view);
  assert.deepEqual(pictures(), [thumb]);
});

test("in a session pane, a full view whose image is refused at a recheck closes, resets its zoom and gives the focus back", async () => {
  const { view, shot } = await fullView(2000, 1000);
  handler("on_click", "img-a1:0#0")(null, context());
  draw(view);
  on("on_size_change", "viewer-image")({ width: 400, height: 300 }, context());
  view.key({ key: "z", modifiers: {} }, context());
  assert.equal(view.view.zoomed, true);
  view.h.focused = false;
  writeFileSync(shot, png(60000, 60000, "grown"));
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
  assert.equal(view.h.is_focused(), true);
  assert.equal(globalThis.tree.filter(([parent]) => parent === "agent-chat").some(([, kid]) => kid === "viewer"), false);
});

const replies = (from, to) => Array.from({ length: to - from }, (_, i) => sdkReply(from + i));

async function longPane() {
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, replies(0, WINDOW + 5));
  hostAppend(SESSION_ID, [], { pid: HOST_PID });
  scrolled = [];
  const opened = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(opened.view).includes(`Host reply ${WINDOW + 4}`));
  assert.deepEqual(scrolled, [endOf(opened.view)], "a fresh pane asks for its end once while it opens");
  at(4000, 100, 4100);
  draw(opened.view);
  return opened;
}

const grow = async (view, from, to) => {
  hostAppend(SESSION_ID, replies(from, to).map((msg) => ({ kind: "sdk", msg })));
  await view.source.tick();
};

test("once the chat is taller than its area, the gap under the last entry and every entry keep their height instead of shrinking to fit", async () => {
  const { view } = await longPane();
  await grow(view, WINDOW + 5, WINDOW + 6);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)], "a following chat asks for its end as a new row arrives");
  const rows = kidsOf("chat-rows");
  assert.equal(rows[endOf(view)], "chat-end");
  assert.ok(rows.includes("chat-earlier") && rows.length > WINDOW, "the chat holds more than its area shows");
  assert.deepEqual(rows.filter((id) => !hasStyle(id, "flex_none")), [], "no child of the scrolling chat gives up height to the overflow");
});

test("in a session pane with more than 150 rows, a wheel turn up stops the follow, so new rows move nothing, and End follows the end again with the 150-row window", async () => {
  const { view, cx } = await longPane();
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  assert.equal(view.stick.pinned, false);
  const first = globalThis.markdown[0][0];
  at(4000, 100, 4300);
  await grow(view, WINDOW + 5, WINDOW + 25);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [], "new rows do not scroll a chat that stopped following");
  assert.equal(globalThis.markdown[0][0], first, "the window holds its first row");
  assert.ok(view.state.shown > WINDOW, "the held window has grown");
  view.key({ key: "end", modifiers: {} }, cx);
  assert.equal(view.stick.pinned, true);
  assert.equal(view.state.shown, WINDOW);
  assert.equal(windowStart(view.list.length, view.state.shown), view.list.length - WINDOW);
  await grow(view, WINDOW + 25, WINDOW + 26);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)], "new rows keep the end in view again");
});

test("in a session pane, a wheel turn down short of the end keeps the follow stopped, and one that reaches the end follows again", async () => {
  const { view, cx } = await longPane();
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(3000, 100, 4100);
  await grow(view, WINDOW + 5, WINDOW + 25);
  draw(view);
  assert.ok(view.state.shown > WINDOW);
  at(3500, 100, 4500);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: -30 } }, cx);
  assert.equal(view.stick.pinned, false);
  at(4400, 100, 4500);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: -30 } }, cx);
  assert.equal(view.stick.pinned, true);
  assert.equal(view.state.shown, WINDOW);
  await grow(view, WINDOW + 25, WINDOW + 26);
  scrolled = [];
  draw(view);
  assert.deepEqual(scrolled, [endOf(view)]);
});

const TEMPORARY = "/var/folders/zz/test/T/TemporaryItems/NSIRD_screencaptureui_x";
const real = (path) => (typeof path === "string" && path.startsWith(`${TEMPORARY}/`) ? join(h, "temporary", path.slice(TEMPORARY.length + 1)) : path);

test("in a session pane, a screenshot dropped from a temporary folder attaches its kept copy and not the original, and the message carries the copy's path", async () => {
  const { view, cx } = await sessionPane();
  rmSync(keptFolder(), { recursive: true, force: true });
  globalThis.mapPath = real;
  mkdirSync(join(h, "temporary"), { recursive: true });
  const shot = `${TEMPORARY}/Screenshot 1.png`;
  const bytes = png(40, 20, "shot");
  writeFileSync(real(shot), bytes);
  const notes = join(h, "notes.txt");
  writeFileSync(notes, "plain");
  handler("on_drop", "agent-chat")({ paths: [shot, notes] }, cx);
  await until(() => view.files.length === 2);
  const copy = join(keptFolder(), `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-Screenshot 1.png`);
  assert.deepEqual(view.files, [copy, notes]);
  assert.deepEqual(readFileSync(copy), bytes);
  assert.equal(view.compose.note, null);
  rmSync(real(shot));
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.deepEqual(inboxCommand(inboxOf()[0]).paths, [copy, notes]);
});

test("in a session pane, a screenshot that cannot be read attaches nothing, the compose note says why, and its path is never sent", async () => {
  const { view, cx } = await sessionPane();
  globalThis.mapPath = real;
  mkdirSync(join(h, "temporary"), { recursive: true });
  const shot = `${TEMPORARY}/Screenshot 2.png`;
  const notes = join(h, "notes.txt");
  writeFileSync(notes, "plain");
  typeIn("Look", cx);
  handler("on_drop", "agent-chat")({ paths: [shot, notes] }, cx);
  await until(() => view.compose.note !== null);
  assert.deepEqual(view.files, [notes]);
  assert.equal(view.compose.note, lostNote(["Screenshot 2.png"]));
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const command = inboxCommand(inboxOf()[0]);
  assert.deepEqual(command.paths, [notes]);
  assert.ok(!JSON.stringify(command).includes("Screenshot 2"));
});

const OLD_HOST = { version: "0.9.0", bangs: [], pending_context: 0, tasks: [] };
const stopsSent = () => inboxOf().map(inboxCommand).filter((command) => command.cmd === "stop");
const RUNNING_TASK = { task_id: "t1", tool_use_id: "toolu_t1", description: "Explore the repo", subagent_type: "Explore", task_type: "local_agent", started_at: 1, step: null, last_tool_name: null, usage: null };

async function hostMoves(view, lines, patch) {
  hostAppend(SESSION_ID, lines, patch);
  await view.source.tick();
  await settle();
}

test("an older local host whose chat is quiet gets a stop, and the mod resumes the session on its own host version once the host ends", async () => {
  const { view, cx, calls } = await sessionPane({ patch: { ...OLD_HOST, cwd: RESUME_CWD, session_id: SESSION_ID } });
  await until(() => stopsSent().length === 1);
  const [stop] = stopsSent();
  assert.deepEqual(stop, { protocol: 1, id: stop.id, from: view.from, at: stop.at, cmd: "stop" });
  typeIn("Next step.", cx);
  pressEnter(cx);
  await until(() => view.compose.note);
  assert.equal(view.compose.note, "Not sent: the agent-chat host restarts on the current version. Your text stays in the box.");
  assert.equal(globalThis.box.text, "Next step.");
  assert.equal(inboxOf().length, 1, "only the stop is in the inbox");
  let start;
  resuming(calls, { run: () => new Promise((resolve) => (start = resolve)) });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => start);
  assert.equal(view.chat.end.upgrade, true);
  assert.ok(seen(view).includes("The agent-chat host stopped to restart on the current version."));
  hostResumes([historyPrompt(1), sdkReply(1)]);
  hostAppend(SESSION_ID, [], { version: OWN.version });
  start({ code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" });
  await until(() => hcCalls(calls, "run").length === 1 && view.chat.attached && !view.chat.end);
  assert.deepEqual(hcCalls(calls, "run").at(-1).slice(-7), ["--", "node", chatHostPath, "run", "--id", SESSION_ID, "--resume"]);
  assert.equal(hcCalls(calls, "run").length, 1);
  await hostMoves(view, [], {});
  assert.equal(stopsSent().length, 1, "the restarted host runs the mod's own version, so it gets no second stop");
  pressEnter(cx);
  await until(() => inboxOf().map(inboxCommand).some((command) => command.cmd === "user" && command.text === "Next step."));
});

test("an older host gets no stop while a turn runs, the host queues an item, a task runs or the chat's own message waits, and gets one once all of them clear", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: OLD_HOST });
  await settle();
  assert.deepEqual(stopsSent(), [], "a running turn");
  typeIn("Then commit.", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  const { id, text } = inboxCommand(inboxOf()[0]);
  await hostMoves(view, [], { session_state: "idle", queue: { paused: false, items: [{ qid: id, text, paths: [], at: 1 }] } });
  assert.deepEqual(stopsSent(), [], "a queued item");
  await hostMoves(view, [], { queue: { paused: false, items: [] }, tasks: [RUNNING_TASK] });
  assert.deepEqual(stopsSent(), [], "a running task");
  await hostMoves(view, [], { tasks: [] });
  assert.deepEqual(pendingRows(view).map(([, state]) => state), ["sending"]);
  assert.deepEqual(stopsSent(), [], "the chat's own message the host has not taken");
  await hostMoves(view, [{ kind: "taken", qids: [id], uuid: "m1", replay_uuid: "r1" }], {});
  await hostMoves(view, [], {});
  await until(() => stopsSent().length === 1);
});

test("an older host gets no stop while a question waits for its answer, and gets one once the turn it belongs to ends", async () => {
  const { view } = await sessionPane({ state: "requires_action", requests: [{ ...askRequest("q-9"), seq: 1 }], patch: OLD_HOST });
  await settle();
  assert.equal(view.cards.length, 1);
  await hostMoves(view, [], { session_state: "idle" });
  assert.deepEqual(stopsSent(), [], "an open request, even with the session idle");
  await hostMoves(view, [], { session_state: "running", requests: [] });
  assert.deepEqual(stopsSent(), [], "the turn still runs");
  await hostMoves(view, [], { session_state: "idle" });
  await until(() => stopsSent().length === 1);
});

test("a host of the mod's own version or a newer one gets no stop when the chat is quiet", async () => {
  for (const version of [OWN.version, "99.0.0"]) {
    const { view } = await sessionPane({ patch: { ...OLD_HOST, version } });
    await hostMoves(view, [], {});
    assert.deepEqual(stopsSent(), [], version);
    assert.equal(view.upgrading, undefined);
  }
});

test("a stop for an older host that cannot be written leaves the chat on that host, sends no second stop, and lets the next message through", async () => {
  const write = globalThis.host.writeTextFile;
  let refused = 0;
  globalThis.host.writeTextFile = async (path, text, expected) => {
    if (path.startsWith(join(hostDir(), "in")) && JSON.parse(text).cmd === "stop") {
      refused += 1;
      throw new Error("disk full");
    }
    return write(path, text, expected);
  };
  try {
    const { view, cx } = await sessionPane({ patch: OLD_HOST });
    await until(() => refused === 1 && view.upgrading === false);
    await hostMoves(view, [], {});
    await hostMoves(view, [], {});
    assert.equal(refused, 1);
    assert.equal(view.chat.end, null);
    typeIn("Carry on.", cx);
    pressEnter(cx);
    await until(() => inboxOf().map(inboxCommand).some((command) => command.cmd === "user" && command.text === "Carry on."));
  } finally {
    globalThis.host.writeTextFile = write;
  }
});

test("an older remote host whose chat is quiet gets a stop through send on its machine, and the mod resumes it there with hc run --on", async () => {
  const base = { protocol: 1, id: SESSION_ID, run: 1, pid: HOST_PID, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null, cwd: "/home/me/site", session_id: SESSION_ID, ...OLD_HOST };
  let finish;
  const { view, calls } = await remotePane({ state: base, wait: () => new Promise((resolve) => (finish = resolve)) });
  const sends = () => calls.filter(([kind, , args]) => kind === "exec" && args[1] === "send");
  await until(() => sends().length === 1 && finish);
  const [, , args, options] = sends()[0];
  assert.equal(JSON.parse(args.slice(4).join("")).cmd, "stop");
  assert.deepEqual(options, { on: "vps", timeout: 30000 });
  const ended = { ...base, ended: { at: 1, code: 0, reason: "stopped", unsent: [] } };
  let current = ended;
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, call, opts) => {
    if (call[1] !== "tail" || call.includes("--wait")) return exec(command, call, opts);
    calls.push(["exec", command, call, opts]);
    return { code: 0, stdout: JSON.stringify({ protocol: 1, run: current.run, from: 1, next: 1, gap: false, lines: [], live: null, state: current, alive: current.ended === null, init: null }), stderr: "" };
  };
  resuming(calls, {
    run: () => {
      current = { ...base, run: 2, version: OWN.version, beat_at: Date.now() };
      return { code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" };
    },
  });
  finish({ code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 2, gap: false, lines: [{ seq: 1, at: 1, ...exitOf("stopped") }], live: null, state: ended, alive: false, init: null }), stderr: "" });
  await until(() => hcCalls(calls, "run").length === 1 && view.chat.attached && !view.chat.end);
  assert.deepEqual(hcCalls(calls, "run"), [[
    "run", "--bg", "--json", "--no-parent", "--outlive-parent", "--name", `ac-${SESSION_ID.slice(0, 29)}`, "--cwd", "/home/me/site", "--on", "vps",
    "--label", `agent-chat.session=${SESSION_ID}`,
    "--", "node", `/home/me/.config/herdr-app/agent-chat/host/${OWN.version}/host.mjs`, "run", "--id", SESSION_ID, "--resume",
  ]]);
  await settle();
  assert.equal(sends().length, 1, "the restarted host runs the mod's own version, so it gets no second stop");
});

async function upgradingPane(patch = {}) {
  const opened = await sessionPane({ patch: { ...OLD_HOST, cwd: RESUME_CWD, session_id: SESSION_ID, ...patch } });
  await until(() => stopsSent().length === 1);
  assert.equal(opened.view.upgrading, true);
  return opened;
}

const UPGRADING_NOTE = "the agent-chat host restarts on the current version";

test("/exit while an older host restarts writes no second stop and keeps the text in the box with the restart note", async () => {
  const { view, cx } = await upgradingPane();
  typeIn("/exit", cx);
  pressEnter(cx);
  await until(() => view.compose.note);
  assert.equal(view.compose.note, `Not sent: ${UPGRADING_NOTE}. Your text stays in the box.`);
  assert.equal(globalThis.box.text, "/exit");
  await settle();
  assert.deepEqual(inboxOf().map(inboxCommand), stopsSent(), "the inbox holds only the upgrade stop");
  assert.equal(stopsSent().length, 1);
});

test("an effort pick and an interrupt while an older host restarts each show the restart note, keep stopping off, and write no control command", async () => {
  const { view, cx } = await upgradingPane();
  view.sendControl("set_effort", "high", cx);
  assert.equal(view.compose.note, `Effort not changed: ${UPGRADING_NOTE}.`);
  assert.equal(view.compose.stopping, false);
  view.sendControl("interrupt", undefined, cx);
  assert.equal(view.compose.note, `Not stopped: ${UPGRADING_NOTE}.`);
  assert.equal(view.compose.stopping, false);
  await settle();
  assert.deepEqual(inboxOf().map(inboxCommand).map((command) => command.cmd), ["stop"]);
  assert.equal(view.controls.busy(), false);
});

test("an older idle host gets no stop while the chat's own effort pick waits for its ack, and exactly one once the ack arrives", async () => {
  const { view, cx } = await sessionPane({ state: "running", patch: OLD_HOST });
  view.sendControl("set_effort", "high", cx);
  await until(() => controlFiles("set_effort").length === 1);
  const [pick] = controlFiles("set_effort");
  await hostMoves(view, [], { session_state: "idle" });
  await hostMoves(view, [], {});
  assert.equal(view.controls.busy(), true);
  assert.deepEqual(stopsSent(), [], "an unacked control command");
  await hostMoves(view, [{ kind: "ack", cmd_id: pick.id, cmd: "set_effort", from: view.from, ok: true, result: { effort: "high" } }], { effort: "high" });
  await hostMoves(view, [], {});
  await until(() => stopsSent().length === 1);
  await hostMoves(view, [], {});
  assert.equal(stopsSent().length, 1);
});

test("a host that ends with another reason than stopped while it restarts shows that end, starts no host, and refuses a send as ended", async () => {
  const { view, cx, calls } = await upgradingPane();
  hostAppend(SESSION_ID, [exitOf("claude-exited")], { ended: { at: 1, code: 0, reason: "claude-exited", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.reason, "claude-exited");
  assert.equal(view.chat.end.upgrade, undefined);
  assert.equal(view.upgrading, false);
  await settle();
  assert.deepEqual(hcCalls(calls, "run"), []);
  assert.equal(view.chat.resume?.busy, undefined);
  typeIn("Next step.", cx);
  pressEnter(cx);
  await until(() => view.compose.note);
  assert.equal(view.compose.note, "Not sent: the session has ended. Your text stays in the box.");
});

test("a Resume that fails after the stop of an older host shows the failure with Resume, and the chat no longer counts as restarting", async () => {
  const { view, cx, calls } = await upgradingPane();
  resuming(calls, { run: () => ({ code: 1, stdout: "", stderr: JSON.stringify({ error: { message: "no terminal" } }) }) });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.resume?.failure);
  assert.equal(view.chat.resume.failure.error, "hc");
  assert.equal(view.chat.end.upgrade, true);
  assert.equal(view.upgrading, false);
  assert.equal(hcCalls(calls, "run").length, 1);
  draw(view);
  assert.ok(hasId("chat-resume") && hasId("chat-ended-note"));
  typeIn("Next step.", cx);
  pressEnter(cx);
  await until(() => view.compose.note);
  assert.equal(view.compose.note, "Not sent: the session has ended. Your text stays in the box.");
});

test("a remote host folder that goes away while an older host restarts ends the chat as missing and clears the restart", async () => {
  let gone;
  const state = { cwd: "/home/me/site", session_id: SESSION_ID, ...OLD_HOST };
  const { view, calls } = await remotePane({ state, wait: () => new Promise((resolve) => (gone = resolve)) });
  await until(() => gone && calls.some(([kind, , args]) => kind === "exec" && args[1] === "send"));
  await until(() => view.upgrading === true);
  gone({ code: 3, stdout: "", stderr: "" });
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "missing");
  assert.equal(view.upgrading, false);
});

test("a host of another protocol seen while an older host restarts shows the mismatch state and clears the restart", async () => {
  const { view } = await upgradingPane();
  hostAppend(SESSION_ID, [], { protocol: 2 });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "mismatch");
  assert.equal(view.upgrading, false);
});

test("a remote host that refuses tail while an older host restarts ends the chat as refused and clears the restart", async () => {
  let answer;
  const state = { cwd: "/home/me/site", session_id: SESSION_ID, ...OLD_HOST };
  const { view, calls } = await remotePane({ state, wait: () => new Promise((resolve) => (answer = resolve)) });
  await until(() => answer && calls.some(([kind, , args]) => kind === "exec" && args[1] === "send"));
  await until(() => view.upgrading === true);
  answer({ code: 2, stdout: "", stderr: "bad --from" });
  await until(() => view.chat.end);
  assert.equal(view.chat.end.kind, "refused");
  assert.equal(view.upgrading, false);
});

const COLOR_TEXT = "Which color do you prefer?";

test("with a cx that refuses every use outside a host call, an older host that turns idle still gets its stop, and its stopped end still resumes the chat on a new host", async () => {
  const { view, calls, refused } = await refusingPane({ patch: { ...OLD_HOST, cwd: RESUME_CWD, session_id: SESSION_ID } });
  assert.deepEqual(stopsSent(), [], "the turn still runs");
  hostAppend(SESSION_ID, [], { session_state: "idle" });
  hostFires();
  await until(() => stopsSent().length === 1);
  assert.equal(view.upgrading, true);
  let start;
  resuming(calls, { run: () => new Promise((resolve) => (start = resolve)) });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  hostFires();
  await until(() => start);
  assert.equal(view.chat.end.upgrade, true);
  hostResumes([historyPrompt(1), sdkReply(1)]);
  hostAppend(SESSION_ID, [], { version: OWN.version });
  start({ code: 0, stdout: JSON.stringify({ address: "t36" }), stderr: "" });
  await until(() => hcCalls(calls, "run").length === 1 && view.chat.attached && !view.chat.end);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a question closed by the host while its own answer is typed still takes the focus off the answer box on the next timer run", async () => {
  const { view, root, refused, call } = await refusingPane({ state: "idle" });
  hostAppend(SESSION_ID, [askCall("q-type"), asksNow("q-type")], { session_state: "requires_action", requests: [askRequest("q-type")] });
  hostFires();
  await until(() => view.cards.some((card) => card.id === "q-type"));
  draw(view);
  call(() => clickOn("card-q-type-stop-2", root))();
  assert.ok(view.typing);
  const blurred = globalThis.input.blurred;
  view.h.focused = false;
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-type", behavior: "allow", always: false, rules: [], interrupt: false, by: "11111111-2222-4333-8444-555555555555" }], { session_state: "running", requests: [] });
  hostFires();
  await until(() => view.typing === null);
  await until(() => globalThis.input.blurred > blurred && view.h.focused);
  assert.deepEqual(refused, []);
});

function redrawnAfter(root, ready) {
  const notify = root.notify;
  const seen = { now: false };
  root.notify = (...args) => {
    const result = notify(...args);
    if (ready()) seen.now = true;
    return result;
  };
  return seen;
}

async function refusingAsk(id) {
  const pane = await refusingPane({ state: "idle" });
  hostAppend(SESSION_ID, [askCall(id), asksNow(id)], { session_state: "requires_action", requests: [askRequest(id)] });
  hostFires();
  await until(() => pane.view.cards.some((card) => card.id === id));
  draw(pane.view);
  const real = pane.view.pump.sleep;
  pane.view.pump.sleep = (ms) => real(ms === ANSWER_WAIT_MS ? PUMP_MS * 4 : ms);
  return pane;
}

function inboxRefuses() {
  const write = globalThis.host.writeTextFile;
  globalThis.host.writeTextFile = (...a) => (a[0].startsWith(join(hostDir(), "in")) ? Promise.reject(new Error("disk full")) : write(...a));
  return () => (globalThis.host.writeTextFile = write);
}

test("with a cx that refuses every use outside a host call, an answer the host never confirms brings its card back with its note when the wait ends, and redraws", async () => {
  const { view, root, refused, call } = await refusingAsk("q-hc-wait");
  const redrawn = redrawnAfter(root, () => Boolean(view.answers.get("q-hc-wait")?.note));
  call(() => clickOn("card-q-hc-wait-stop-0", root))();
  await until(() => answerFiles().length === 1);
  assert.equal(view.answers.get("q-hc-wait").sending, true);
  await until(() => view.answers.get("q-hc-wait").sending === false);
  assert.ok(view.answers.get("q-hc-wait").note);
  assert.deepEqual([view.zone, view.active, view.shownCards().map((card) => card.id)], ["card", "q-hc-wait", ["q-hc-wait"]]);
  await until(() => redrawn.now);
  assert.ok(draw(view).includes(COLOR_TEXT), "the card is back in the chat");
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, an answer the host acks closes its card, and the end of the wait does not bring it back", async () => {
  const { view, root, refused, call } = await refusingAsk("q-hc-acked");
  call(() => clickOn("card-q-hc-acked-stop-0", root))();
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [
    { kind: "answered", request_id: "q-hc-acked", behavior: "allow", always: false, rules: [], interrupt: false, by: id },
    { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} },
  ], { session_state: "running", requests: [] });
  hostFires();
  await until(() => view.cards.length === 0);
  await new Promise((resolve) => setTimeout(resolve, PUMP_MS * 10));
  assert.deepEqual([view.cards, view.shownCards(), view.answers.has("q-hc-acked")], [[], [], false]);
  assert.equal(view.compose.note, null);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, an answer whose write fails brings its card back with its note, and redraws", async () => {
  const { view, root, refused, call } = await refusingAsk("q-hc-fail");
  const redrawn = redrawnAfter(root, () => Boolean(view.answers.get("q-hc-fail")?.note));
  const restore = inboxRefuses();
  try {
    call(() => clickOn("card-q-hc-fail-stop-0", root))();
    await until(() => view.answers.get("q-hc-fail").note);
  } finally {
    restore();
  }
  assert.equal(view.answers.get("q-hc-fail").sending, false);
  assert.deepEqual(view.shownCards().map((card) => card.id), ["q-hc-fail"]);
  await until(() => redrawn.now);
  assert.deepEqual(refused, []);
});

async function refusingQueue() {
  const pane = await refusingPane();
  hostAppend(SESSION_ID, [{ kind: "queue", paused: false, items: queuedItems(QUEUED) }], { queue: { paused: false, items: queuedItems(QUEUED) } });
  hostFires();
  await until(() => QUEUED.every((qid) => pendingOf(pane.view, qid)?.state === "queued"));
  draw(pane.view);
  return pane;
}

test("with a cx that refuses every use outside a host call, Enter writes the message to the host inbox, and an empty Enter sends the next queued message now", async () => {
  const { view, root, refused, call } = await refusingQueue();
  call(() => typeIn("Then commit.", root))();
  call(() => pressEnter(root))();
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).text], ["user", "Then commit."]);
  call(() => pressEnter(root))();
  await until(() => inboxOf().length === 2);
  assert.deepEqual(inboxOf().map(inboxCommand).map((command) => [command.cmd, command.qid ?? null]), [["user", null], ["send_now", QUEUED[0]]]);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, Send now writes send_now to the host inbox, and a failed write leaves the row queued with its reason and redraws", async () => {
  const { view, root, refused, call } = await refusingQueue();
  call(() => clickOn(`send-now-pending-${QUEUED[1]}`, root))();
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["send_now", QUEUED[1]]);
  const redrawn = redrawnAfter(root, () => pendingOf(view, QUEUED[0]).rushWhy !== null);
  const restore = inboxRefuses();
  try {
    draw(view);
    call(() => clickOn(`send-now-pending-${QUEUED[0]}`, root))();
    await until(() => pendingOf(view, QUEUED[0]).rushWhy === "write-failed");
  } finally {
    restore();
  }
  assert.deepEqual([pendingOf(view, QUEUED[0]).state, pendingOf(view, QUEUED[0]).rushing], ["queued", false]);
  await until(() => redrawn.now);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a message whose write fails is marked refused with its reason and redraws", async () => {
  const { view, root, refused, call } = await refusingPane({ state: "idle" });
  const redrawn = redrawnAfter(root, () => pendingWhy(view)[0]?.[0] === "refused");
  const restore = inboxRefuses();
  try {
    call(() => typeIn("Run the tests.", root))();
    call(() => pressEnter(root))();
    await until(() => pendingWhy(view)[0]?.[0] === "refused");
  } finally {
    restore();
  }
  assert.deepEqual(pendingWhy(view), [["refused", "write-failed"]]);
  await until(() => redrawn.now);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a message sent while the command list is still read goes out once the read ends", async () => {
  const { view, root, refused, call } = await refusingPane({ state: "idle" });
  let finish;
  view.commands = null;
  view.diskRead = new Promise((resolve) => (finish = resolve));
  call(() => typeIn("After the read.", root))();
  call(() => pressEnter(root))();
  await settle();
  assert.deepEqual(inboxOf(), [], "nothing goes out before the read ends");
  finish();
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).text], ["user", "After the read."]);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a stop writes its interrupt to the host inbox, and a failed write gives its note and redraws", async () => {
  const { view, root, refused, call } = await refusingPane();
  call(() => view.stopTurn(root))();
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).cmd, "interrupt");
  const [{ id }] = inboxOf().map(inboxCommand);
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "interrupt", from: view.from, ok: true, result: { still_queued: [] } }], { session_state: "idle" });
  hostFires();
  await until(() => !view.controls.sending("interrupt") && view.chat.hostState === "idle");
  hostAppend(SESSION_ID, [], { session_state: "running" });
  hostFires();
  await until(() => view.working());
  const redrawn = redrawnAfter(root, () => view.compose.note !== null);
  const restore = inboxRefuses();
  try {
    call(() => view.stopTurn(root))();
    await until(() => !view.controls.sending("interrupt"));
  } finally {
    restore();
  }
  assert.equal(view.compose.stopping, false);
  assert.ok(view.compose.note);
  await until(() => redrawn.now);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, an /exit whose stop write fails gives its note and redraws", async () => {
  const { view, root, refused, call } = await refusingPane();
  const redrawn = redrawnAfter(root, () => view.compose.note !== null);
  const restore = inboxRefuses();
  try {
    call(() => typeIn("/exit", root))();
    call(() => pressEnter(root))();
    await until(() => view.compose.note !== null);
  } finally {
    restore();
  }
  assert.deepEqual([inboxOf(), view.chat.end], [[], null]);
  await until(() => redrawn.now);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a cancel whose write fails leaves the row queued and cancellable again, and redraws", async () => {
  const { view, root, refused, call } = await refusingQueue();
  const redrawn = redrawnAfter(root, () => view.compose.note !== null);
  const restore = inboxRefuses();
  try {
    call(() => clickOn(`cancel-queued-pending-${QUEUED[1]}`, root))();
    await until(() => view.compose.note !== null);
  } finally {
    restore();
  }
  assert.deepEqual([pendingOf(view, QUEUED[1]).state, pendingOf(view, QUEUED[1]).cancelling], ["queued", false]);
  await until(() => redrawn.now);
  draw(view);
  call(() => clickOn(`cancel-queued-pending-${QUEUED[1]}`, root))();
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).qid], ["unqueue", QUEUED[1]]);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a remote older host's stop whose first send throws is sent again after the retry wait", async () => {
  const calls = chatMachine();
  const sends = [];
  let fail;
  const tailState = { protocol: 1, version: OLD_HOST.version, id: SESSION_ID, run: 1, pid: HOST_PID, beat_at: Date.now(), session_state: "idle", first_seq: 1, segments: [{ first: 1, bytes: 10 }], requests: [], queue: { paused: false, items: [] }, ended: null, bangs: [], pending_context: 0, tasks: [] };
  globalThis.host.exec = async (command, args, options) => {
    calls.push(["exec", command, args, options]);
    if (args[1] === "version") return { code: 0, stdout: JSON.stringify({ ...OWN, node: "v24.1.0" }), stderr: "" };
    if (args[0] === "-p") return { code: 0, stdout: "/home/me\n", stderr: "" };
    if (args[1] === "send") {
      const sent = JSON.parse(args.slice(4).join(""));
      sends.push(sent);
      if (sends.length === 1) return new Promise((_resolve, reject) => (fail = reject));
      return { code: 0, stdout: JSON.stringify({ ok: true, id: sent.id }), stderr: "" };
    }
    if (args.includes("--wait")) return new Promise(() => {});
    return { code: 0, stdout: JSON.stringify({ protocol: 1, run: 1, from: 1, next: 1, gap: false, lines: [], live: null, state: tailState, alive: true, init: null }), stderr: "" };
  };
  globalThis.shownProps = { session: SESSION_ID, machine: "vps" };
  const view = new AgentChat();
  views.push(view);
  const { root, refused, call, strict } = hostCalls();
  call(() => view.init(globalThis.shownProps, root))();
  await until(() => fail);
  strict();
  assert.deepEqual([sends.length, sends[0].cmd], [1, "stop"]);
  fail(new Error("ssh dropped"));
  await until(() => sends.length === 2, 5000);
  assert.deepEqual([sends[1].cmd, sends[1].id], ["stop", sends[0].id]);
  assert.equal(view.upgrading, true);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a new chat still focuses its message box, focuses it again on its delayed refocus, and sends its first message", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  const tab = await openFrom({ space: "s1", prompt: "Fix the build" });
  const id = tab.props.session;
  globalThis.shownProps = tab.props;
  const view = new AgentChat();
  views.push(view);
  const { root, refused, call, strict } = hostCalls();
  strict();
  call(() => view.init(tab.props, root))();
  await until(() => view.box.parts[0].state.focused === 1);
  await until(() => view.chat.attached && inboxOf(id).length === 1);
  const [written] = inboxOf(id).map((name) => JSON.parse(readFileSync(join(hostDir(id), "in", name), "utf8")));
  assert.deepEqual([written.cmd, written.text], ["user", "Fix the build"]);
  root.later();
  assert.equal(view.box.parts[0].state.focused, 2);
  assert.deepEqual(refused, []);
});

for (const [how, leave] of [["Esc", (view, cx) => view.key({ key: "escape", modifiers: {} }, cx)], ["a blur", (_view, cx) => globalThis.input.handlers.blur({}, cx)]]) {
  test(`${how} in the own-answer box keeps the typed text and sends nothing`, async () => {
    const { view, cx } = await asking(`q-40-${how}`);
    const id = `q-40-${how}`;
    clickOn(`card-${id}-stop-2`, cx);
    globalThis.input.text = "x";
    globalThis.input.handlers.change({}, cx);
    leave(view, cx);
    await settle();
    assert.equal(view.typing, null);
    assert.deepEqual(answerFiles(), []);
    assert.deepEqual([view.answers.get(id).sending, view.answers.get(id).texts[0]], [false, "x"]);
    assert.ok(draw(view).includes(COLOR_TEXT), "the card stays in the chat");
  });
}

test("Enter in a blank own-answer box sends nothing and says why on the card", async () => {
  const { view, cx } = await asking("q-41");
  clickOn("card-q-41-stop-2", cx);
  globalThis.input.text = "  ";
  globalThis.input.handlers.change({}, cx);
  globalThis.input.handlers.submit({}, cx);
  await settle();
  assert.deepEqual(answerFiles(), []);
  assert.equal(view.answers.get("q-41").note, "Not sent: pick an option or type your own answer first.");
  const shown = draw(view);
  assert.ok(shown.includes(COLOR_TEXT) && shown.includes(view.answers.get("q-41").note));
});

test("a permission card stays in the chat while its answer is sending, and a question card sending beside it leaves", async () => {
  const { view, cx } = await sessionPane();
  hostAppend(SESSION_ID, [bashCall("p-40"), askCall("q-42"), { kind: "request", at: Date.now() + 1000, ...bashRequest("p-40") }, asksNow("q-42")], { session_state: "requires_action", requests: [bashRequest("p-40"), askRequest("q-42")] });
  await view.source.tick();
  draw(view);
  clickOn("card-q-42-stop-0", cx);
  await until(() => answerFiles().length === 1);
  draw(view);
  clickOn("card-p-40-allow", cx);
  await until(() => answerFiles().length === 2);
  assert.deepEqual(["p-40", "q-42"].map((id) => view.answers.get(id).sending), [true, true]);
  const shown = draw(view);
  assert.ok(shown.includes("Sending your answer…"), "the permission card shows that it sends");
  assert.ok(!shown.includes(COLOR_TEXT), "the question card has left");
  assert.deepEqual([view.activeCard()?.id, view.zone], ["p-40", "card"]);
});

const leadOf = (view) => view.crew().find((agent) => agent.agentId === "main");

test("after an answer the lead agent counts as running, and after the host's answered line an open transcript row still does not show it asking", async () => {
  const { view, cx } = await asking("q-43");
  assert.equal(leadOf(view).waiting, "asking a question");
  clickOn("card-q-43-stop-0", cx);
  await until(() => answerFiles().length === 1);
  const sent = leadOf(view);
  assert.deepEqual([sent.status, sent.waiting], ["running", null]);
  assert.notEqual(sent.doing, COLOR_TEXT);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-43", behavior: "allow", always: false, rules: [], interrupt: false, by: id }], { session_state: "running", requests: [] });
  await view.source.tick();
  draw(view);
  assert.ok(view.feed.turns().some((turn) => turn.items.some((item) => item.kind === "question" && item.status === "open")), "the transcript row is still open");
  const after = leadOf(view);
  assert.deepEqual([after.status, after.waiting], ["running", null]);
  assert.notEqual(after.doing, COLOR_TEXT);
});

test("the pane forgets an answered question once its row is answered, and when the cards close", async () => {
  const { view, cx } = await asking("q-44");
  clickOn("card-q-44-stop-0", cx);
  await until(() => answerFiles().length === 1);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-44", behavior: "allow", always: false, rules: [], interrupt: false, by: id }], { session_state: "running", requests: [] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.answeredHere.map((card) => card.id), ["q-44"]);
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: { type: "user", uuid: "took-q-44", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_q-44", content: "Answered" }] }, tool_use_result: { answers: { [COLOR_TEXT]: "Red" } } } }]);
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.answeredHere, []);
  view.answeredHere = [{ id: "q-x", tool_use_id: "toolu_q-x" }];
  hostAppend(SESSION_ID, [{ kind: "exit", code: 0, reason: "stopped", unsent: [] }], { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } });
  await view.source.tick();
  await until(() => view.chat.end);
  assert.deepEqual(view.answeredHere, [], "the host's end clears it");
});

test("a sent answer that gets neither an ack nor an answered line brings its card back with a note, and a late answered line still counts as this pane's", async () => {
  const { view, cx } = await asking("q-45");
  const real = view.pump.sleep;
  let wake = null;
  view.pump.sleep = (ms) => (ms === ANSWER_WAIT_MS ? new Promise((resolve) => (wake = resolve)) : real(ms));
  clickOn("card-q-45-stop-0", cx);
  await until(() => answerFiles().length === 1 && wake);
  assert.equal(view.answers.get("q-45").sending, true);
  assert.ok(!(await slidOut(view, COLOR_TEXT)).includes(COLOR_TEXT));
  wake();
  await until(() => view.answers.get("q-45").sending === false);
  assert.match(view.answers.get("q-45").note, /may not have arrived/);
  assert.deepEqual([view.zone, view.active], ["card", "q-45"]);
  assert.ok(draw(view).includes(COLOR_TEXT), "the card is back in the chat");
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "answered", request_id: "q-45", behavior: "allow", always: false, rules: [], interrupt: false, by: id }], { session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.equal(view.compose.note, null, "a late answer is not called another pane's");
});

test("an answer the host acks in time keeps its card hidden when the wait ends", async () => {
  const { view, cx } = await asking("q-46");
  const real = view.pump.sleep;
  let wake = null;
  view.pump.sleep = (ms) => (ms === ANSWER_WAIT_MS ? new Promise((resolve) => (wake = resolve)) : real(ms));
  clickOn("card-q-46-stop-0", cx);
  await until(() => answerFiles().length === 1 && wake);
  const [{ id }] = answerFiles();
  hostAppend(SESSION_ID, [{ kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} }]);
  await view.source.tick();
  wake();
  await settle();
  assert.deepEqual([view.answers.get("q-46").sending, view.answers.get("q-46").note ?? null], [true, null]);
});

function hostState(patch) {
  const path = join(hostDir(), "state.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), beat_at: Date.now() + 5000, ...patch }));
}

function holdWait(view) {
  const real = view.pump.sleep;
  const held = { wake: null };
  view.pump.sleep = (ms) => (ms === ANSWER_WAIT_MS ? new Promise((resolve) => (held.wake = resolve)) : real(ms));
  return held;
}

test("an answered question whose answered and ack lines the pane missed closes on the next state.json read, and the answer wait does not bring it back", async () => {
  const { view, cx } = await asking("q-70");
  const held = holdWait(view);
  clickOn("card-q-70-stop-0", cx);
  await until(() => answerFiles().length === 1 && held.wake);
  hostState({ session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual([view.cards, view.answers.has("q-70")], [[], false]);
  held.wake();
  await settle();
  await view.source.tick();
  assert.deepEqual([view.cards, view.shownCards(), view.answers.has("q-70")], [[], [], false]);
  assert.equal(answerFiles().length, 1);
});

test("an open question the host closed while the pane missed its lines closes on the next state.json read with a note", async () => {
  const { view } = await asking("q-71");
  hostState({ session_state: "running", requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
  assert.ok(view.compose.note);
});

test("a lingering card the host no longer lists gives way to a new question, and Enter answers the new one", async () => {
  const { view, cx } = await asking("q-72");
  const held = holdWait(view);
  clickOn("card-q-72-stop-0", cx);
  await until(() => answerFiles().length === 1 && held.wake);
  held.wake();
  await until(() => view.answers.get("q-72").sending === false);
  hostAppend(SESSION_ID, [askCall("q-73"), asksNow("q-73")], { session_state: "requires_action", requests: [askRequest("q-73")] });
  hostState({});
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-73"]);
  view.key({ key: "enter", modifiers: {} }, cx);
  await until(() => answerFiles().length === 2);
  assert.equal(answerFiles().at(-1).request_id, "q-73");
});

test("a new question that arrives while an older one is still open becomes the active card, so Enter and a click answer the new one", async () => {
  const { view, cx } = await asking("q-74");
  hostAppend(SESSION_ID, [askCall("q-75"), asksNow("q-75")], { session_state: "requires_action", requests: [askRequest("q-74"), askRequest("q-75")] });
  await view.source.tick();
  assert.deepEqual([view.cards.map((card) => card.id), view.active, view.zone], [["q-74", "q-75"], "q-75", "card"]);
  view.key({ key: "enter", modifiers: {} }, cx);
  await until(() => answerFiles().length === 1);
  assert.equal(answerFiles()[0].request_id, "q-75");
  hostAppend(SESSION_ID, [askCall("q-76"), asksNow("q-76")], { requests: [askRequest("q-74"), askRequest("q-75"), askRequest("q-76")] });
  await view.source.tick();
  draw(view);
  clickOn("card-q-76-stop-1", cx);
  await until(() => answerFiles().length === 2);
  assert.deepEqual(answerFiles().map((command) => command.request_id).sort(), ["q-75", "q-76"]);
});

test("a question that only state.json lists, with no request line, shows a card that takes an answer", async () => {
  const { view, cx } = await sessionPane();
  hostState({ session_state: "requires_action", requests: [{ ...askRequest("q-77"), seq: 9 }] });
  await view.source.tick();
  assert.deepEqual([view.cards.map((card) => card.id), view.active], [["q-77"], "q-77"]);
  draw(view);
  clickOn("card-q-77-stop-0", cx);
  await until(() => answerFiles().length === 1);
  assert.equal(answerFiles()[0].request_id, "q-77");
});

test("a question whose request line is newer than the state.json read stays open through it", async () => {
  const { view } = await asking("q-78");
  hostAppend(SESSION_ID, [], { requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id), ["q-78"]);
  hostState({ requests: [] });
  await view.source.tick();
  assert.deepEqual(view.cards, []);
});

const sdkUse = (n, name, input) => ({ kind: "sdk", msg: { type: "assistant", uuid: `use-${n}`, parent_tool_use_id: null, message: { id: `m-use-${n}`, role: "assistant", content: [{ type: "tool_use", id: `toolu_run${n}`, name, input }] } } });
const sdkDone = (n, content, extra = {}) => ({ kind: "sdk", msg: { type: "user", uuid: `done-${n}`, parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_run${n}`, content }] }, ...extra } });

test("a session pane folds a run of tool calls under one row that stays open while the session works and closes when it goes idle, and a skill's text stays inside its Skill call", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  await hostMoves(view, [
    sdkUse(1, "Bash", { command: "ls" }), sdkDone(1, "a"),
    sdkUse(2, "Skill", { skill: "probe" }), sdkDone(2, "Launching skill: probe", { tool_use_result: { success: true, commandName: "probe" } }),
    { kind: "sdk", msg: { type: "user", uuid: "probe-text", parent_tool_use_id: null, message: { role: "user", content: [{ type: "text", text: "Probe body." }] }, isSynthetic: true } },
  ], { session_state: "running" });
  draw(view);
  const run = view.list.find((row) => row.item.kind === "run");
  assert.ok(run, "the two calls fold into one run");
  assert.deepEqual(view.list.filter((row) => row.depth === 0).map((row) => row.item.kind), ["reply", "run"], "the skill text opens no prompt row");
  assert.deepEqual(view.list.filter((row) => row.parent === run.key).map((row) => row.item.name), ["Bash", "Skill"], "a working session shows the run's calls");
  assert.equal(view.list.at(-1).item.loaded, "Probe body.");
  draw(view);
  assert.ok(!globalThis.markdown.some(([, md]) => md.includes("Probe body.")), "the folded Skill call keeps its text hidden");
  for (const key of [run.key, view.list.at(-1).key]) assert.ok(globalThis.handlers.some(([kind, , id]) => kind === "on_size_change" && id === `row-${key}`), key);
  at(800, 100, 900);
  draw(view);
  at(800, 100, 960);
  const before = cx.notified;
  handler("on_size_change", lastRow(view))({ width: 400, height: 160 }, cx);
  assert.equal(cx.notified, before + 1, "a call inside the run still asks for the end when it grows");
  view.click(view.list.at(-1).key, cx);
  draw(view);
  assert.ok(globalThis.markdown.some(([, md]) => md.includes("Probe body.")), "opening the Skill call shows the skill's text");
  await hostMoves(view, [], { session_state: "idle" });
  draw(view);
  assert.deepEqual(view.list.map((row) => row.item.kind), ["reply", "run"], "the run closes once the session is idle");
});

test("a session pane draws every top-level reply in the agent's bubble for the whole chat, the prompt in the user's, and no other row in either fill", async () => {
  globalThis.host.theme = () => ({ background: "#ffffff", foreground: "#1f2328", surface: "#f0f0f0", raised: "#e0e0e0", selection: "#cce0ff" });
  const { view } = await sessionPane({ state: "running" });
  const think = { kind: "sdk", msg: { type: "assistant", uuid: "think-1", parent_tool_use_id: null, message: { id: "m-think-1", role: "assistant", content: [{ type: "thinking", thinking: "Pondering." }] } } };
  await hostMoves(view, [
    { kind: "sdk", msg: sdkPrompt(2) }, { kind: "sdk", msg: sdkReply(2) }, think,
    sdkUse(1, "Bash", { command: "ls" }), sdkDone(1, "a"), { kind: "sdk", msg: sdkReply(3) },
    sdkUse(2, "Agent", { description: "Help" }), sdkDone(2, "done"), { kind: "sdk", msg: sdkReply(4) },
    sdkUse(3, "SendMessage", { to: "a1", message: "Go on." }), sdkDone(3, "sent"),
  ], { session_state: "running" });
  draw(view);
  const top = view.list.filter((row) => row.depth === 0);
  const replies = top.filter((row) => row.item.kind === "reply");
  assert.deepEqual(replies.map((row) => row.item.detail), ["Host reply 1", "Host reply 2", "Host reply 3", "Host reply 4"], "no reply folds away once a tool, an Agent call or a message follows it");
  const prompt = top.find((row) => row.item.kind === "prompt");
  const fillOf = (id) => globalThis.paints.filter(([at]) => at === id).map(([, color]) => color);
  const paint = fills(palette(globalThis.host.theme()));
  assert.notEqual(paint.you, paint.agent, "the theme gives the user and the agent different fills");
  assert.deepEqual(fillOf(`you-${prompt.key}`), [paint.you], "the prompt bubble has the user's fill");
  for (const row of replies) assert.deepEqual(fillOf(`reply-${row.key}`), [paint.agent], `reply ${row.item.detail}, older or newest, has the agent's fill`);
  assert.deepEqual(top.filter((row) => row.item.kind !== "reply" && row.item.kind !== "prompt").map((row) => row.item.kind), ["run", "agent", "message"], "the tool run with its thinking, the Agent call and the message are drawn");
  const bubbleIds = new Set([`you-${prompt.key}`, ...replies.map((row) => `reply-${row.key}`)]);
  assert.deepEqual(globalThis.paints.filter(([id, color]) => !bubbleIds.has(id) && (color === paint.you || color === paint.agent)), [], "no other element uses a bubble fill");
});

test("a session pane fits every top-level reply bubble to its content on the left, capped at the user bubble's share of the width", async () => {
  const { view } = await sessionPane({ state: "running" });
  await hostMoves(view, [{ kind: "sdk", msg: sdkPrompt(2) }, { kind: "sdk", msg: sdkReply(2) }, sdkUse(1, "Bash", { command: "ls" }), sdkDone(1, "a"), { kind: "sdk", msg: sdkReply(3) }], { session_state: "idle" });
  draw(view);
  const top = view.list.filter((row) => row.depth === 0);
  const replies = top.filter((row) => row.item.kind === "reply");
  assert.ok(replies.length > 1, "older and newest replies are drawn");
  const boxOf = (id) => globalThis.boxes.findLast(([kid]) => kid === id);
  const caps = (calls) => calls.filter((call) => call.startsWith("max_w"));
  const [, youSide, you] = boxOf(`you-${top.find((row) => row.item.kind === "prompt").key}`);
  assert.ok(youSide.includes("justify_end") && caps(you).length > 0, "the user's bubble sits on the right with a width cap");
  for (const row of replies) {
    const [, side, reply] = boxOf(`reply-${row.key}`);
    assert.ok(side.includes("justify_start") && !side.includes("justify_end"), `${row.key} sits on the left`);
    assert.deepEqual(caps(reply), caps(you), `${row.key} has the user bubble's width cap`);
    assert.ok(!reply.some((call) => ["w_full", "flex_1", "flex_grow"].includes(call)), `${row.key} fits its content`);
  }
});

test("a session pane gives the prompt bubble its small corner at the bottom right and every top-level reply bubble its small corner at the bottom left", async () => {
  const { view } = await sessionPane({ state: "running" });
  await hostMoves(view, [{ kind: "sdk", msg: sdkPrompt(2) }, { kind: "sdk", msg: sdkReply(2) }, sdkUse(1, "Bash", { command: "ls" }), sdkDone(1, "a"), { kind: "sdk", msg: sdkReply(3) }], { session_state: "idle" });
  draw(view);
  const top = view.list.filter((row) => row.depth === 0);
  const replies = top.filter((row) => row.item.kind === "reply");
  assert.ok(replies.length > 1, "older and newest replies are drawn");
  const callsOf = (id) => globalThis.boxes.findLast(([kid]) => kid === id)[2];
  const you = callsOf(`you-${top.find((row) => row.item.kind === "prompt").key}`);
  assert.ok(you.includes("rounded_br") && !you.includes("rounded_bl"), "the prompt bubble's small corner is at the bottom right");
  for (const row of replies) {
    const reply = callsOf(`reply-${row.key}`);
    assert.ok(reply.includes("rounded_bl") && !reply.includes("rounded_br"), `${row.key} has its small corner at the bottom left`);
  }
});

test("a selected call stays selected when a second call joins it into a run, and the selection points at the run once it folds", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  await hostMoves(view, [sdkUse(3, "Bash", { command: "ls" })], { session_state: "running" });
  draw(view);
  view.click("toolu_run3", cx);
  view.click("toolu_run3", cx);
  assert.deepEqual([view.state.selected, view.reveal], ["toolu_run3", "toolu_run3"]);
  await hostMoves(view, [sdkDone(3, "a"), sdkUse(4, "Read", { file_path: "/work/a" })], { session_state: "running" });
  view.refresh();
  const at = indexOf(view.list, view.state.selected);
  assert.deepEqual([view.list[at].key, view.list[at].parent, view.reveal], ["toolu_run3", "run-toolu_run3", "toolu_run3"]);
  await hostMoves(view, [], { session_state: "idle" });
  draw(view);
  assert.equal(view.list[indexOf(view.list, view.state.selected)].key, "run-toolu_run3");
});

test("an open Skill call shows the skill's text once it arrives after the call was drawn", async () => {
  const { view, cx } = await sessionPane({ state: "running" });
  await hostMoves(view, [sdkUse(5, "Skill", { skill: "probe" }), sdkDone(5, "Launching skill: probe")], { session_state: "running" });
  draw(view);
  view.click("toolu_run5", cx);
  const before = seen(view);
  assert.ok(before.includes("Launching skill: probe") && !before.includes("Late probe body."), "the open call shows its result and no skill text yet");
  await hostMoves(view, [{ kind: "sdk", msg: { type: "user", uuid: "late-probe", parent_tool_use_id: null, message: { role: "user", content: [{ type: "text", text: "Late probe body." }] }, isSynthetic: true } }], { session_state: "running" });
  assert.ok(seen(view).includes("Late probe body."), "the same open call shows the text once it arrives");
});

const PROJECTS = {
  at: 1,
  projects: [
    { path: "/work/demo", machine: null, kind: "project", space: "s1" },
    { path: "/work/api", machine: null, kind: "project", space: null },
    { path: "~/site", machine: "vps", kind: "project", space: "vps/s2" },
    { path: "/srv/tools", machine: "edge", kind: "worktree", space: "gone" },
  ],
};
const DRAFT_PANE = "draft-1";
const DRAFT_TAB = "tab-draft";
const ACCOUNTS = { account: "/Users/me/.claude-work", accounts: ["/Users/me/.claude-work", "/Users/me/.claude", "/Users/me/.claude-insight"] };
const draftSpaces = () => chatSpaces().map((space) => (space.id === "s1" ? { ...space, tabs: [...space.tabs, { id: DRAFT_TAB, active: true }] } : space));

async function newChatDraft({ finder = true, list = PROJECTS, props = {}, accounts = () => ({ code: 0, stdout: JSON.stringify(ACCOUNTS), stderr: "" }) } = {}) {
  const opened = [];
  const execs = [];
  globalThis.host.openOverlay = (spec) => {
    opened.push(spec);
    return `ov-made-${opened.length}`;
  };
  globalThis.host.exec = async (command, args, options) => {
    execs.push([command, args, options]);
    return accounts(args, options);
  };
  if (finder) {
    mkdirSync(join(h, ".config", "herdr-app", "mods", "project-finder"), { recursive: true });
    writeFileSync(join(h, ".config", "herdr-app", "mods", "project-finder", "mod.json"), "{}");
  }
  if (list !== null) store[PROJECTS_KEY] = list;
  liveSpaces = draftSpaces();
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: DRAFT_PANE, terminal: null, mod: "agent-chat", tab: DRAFT_TAB }];
  closed.length = 0;
  commands = [];
  const { view, cx } = await open({ draft: true, pane: DRAFT_PANE, ...props }, await copyOf(`new-chat-draft-${(paneCount += 1)}`));
  draw(view);
  return { view, cx, opened, execs, prompt: view.drafting.prompt, filter: view.drafting.filter };
}

const typeInto = (input, text, cx) => {
  input.text = text;
  input.handlers.change({}, cx);
};
const draftKeyOn = (view, key, cx) => {
  draw(view);
  keyOn("new-chat", key, cx);
};
const draftClick = (view, id, cx) => {
  draw(view);
  globalThis.handlers.find(([k, , at]) => k === "on_click" && at === id)[1]({}, cx);
};
const rowsOf = (view, kind) => {
  draw(view);
  return globalThis.handlers.filter(([k, , id]) => k === "on_click" && new RegExp(`^new-chat-${kind}-\\d+$`).test(id)).map(([, , id]) => id);
};
const projectRows = (view) => rowsOf(view, "project");
const opensOf = (opened) => opened.filter((spec) => spec.mod === "agent-chat");
const tabCloses = () => commands.filter(([name]) => name === "tab.close");
const pickProjectAt = async (view, n, cx) => {
  draftClick(view, "new-chat-chip", cx);
  draftClick(view, `new-chat-project-${n}`, cx);
  await settle();
};

test("the palette's New chat and agent-inbox's + open request make a New chat tab whose pane is the New chat pane, in the active space", async () => {
  chatMachine();
  const tab = await openFrom({ draft: true });
  assert.deepEqual(tab, { space: "s1", mod: "agent-chat", props: { draft: true } });
  assert.deepEqual(notes, []);
  assert.deepEqual(closed, ["ov-open"]);
  const { view } = await newChatDraft();
  assert.ok(view.drafting, "a pane with the draft prop is the New chat pane");
  assert.equal(view.chat, undefined, "it starts no chat");
});

test("with no active space, the draft open request opens a new space at home with the New chat tab in it", async () => {
  await openFrom({ draft: true }, { list: [] });
  assert.deepEqual(commands.map(([name, args]) => [name, name === "tab.new" ? args.props : args]), [
    ["space.new", { folder: "~", machine: "" }],
    ["tab.new", { draft: true, madeSpace: true }],
    ["tab.close", { id: "tab8", confirmed: true }],
  ]);
  assert.deepEqual(notes, []);
});

test("the New chat pane opens with the prompt focused, the project chip empty, no account chip and no list, asks project-finder to refresh, and opens no popup", async () => {
  const { view, prompt, filter, opened, execs } = await newChatDraft();
  assert.ok(prompt.focused > 0);
  assert.equal(filter.focused, 0);
  assert.equal(view.drafting.project, null);
  assert.deepEqual(projectRows(view), []);
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "new-chat-chip"));
  assert.ok(!globalThis.handlers.some(([, , id]) => id === "new-chat-account"), "no account chip before a project is picked");
  assert.deepEqual(opened, [REFRESH_OVERLAY]);
  assert.deepEqual(execs, []);
  assert.deepEqual(closed, []);
  assert.deepEqual(commands, []);
});

test("the pane takes the keyboard again on Herdr's focus command and on its delayed refocus, on the prompt or on the filter while a list is open", async () => {
  const sent = ["focus"];
  globalThis.host.nextCommand = () => (sent.length ? Promise.resolve(sent.shift()) : new Promise(() => {}));
  const { view, cx, prompt, filter } = await newChatDraft();
  assert.equal(prompt.focused, 2, "the pane focuses the prompt when it opens and again on the focus command");
  cx.later();
  assert.equal(prompt.focused, 3);
  draftKeyOn(view, "tab", cx);
  const filterBefore = filter.focused;
  const promptPicking = prompt.focused;
  cx.later();
  assert.equal(filter.focused, filterBefore + 1);
  assert.equal(prompt.focused, promptPicking);
});

for (const [path, made] of [
  ["the palette's New chat tab", () => openFrom({ space: "s1" })],
  ["the open request for a folder", () => openFrom({ folder: "/work/demo" })],
  ["the New chat pane for a project in another space", () => openFrom({ space: "s1", prompt: "Fix the build" })],
  ["Continue in chat on a terminal whose folder has no session", () => launchFrom(LOCAL_TERMINAL)],
]) {
  test(`a new chat from ${path} opens with its message box focused, and focuses it again on its delayed refocus`, async () => {
    chatMachine();
    const { props } = await made();
    const { view, cx } = await open(props);
    assert.equal(view.box.parts[0].state.focused, 1);
    cx.later();
    assert.equal(view.box.parts[0].state.focused, 2);
  });
}

test("the New chat pane's in-place open hands the keyboard to the chat that replaces it, whose message box still has focus once the first message is sent", async () => {
  const { view, cx, prompt } = await newChatDraft();
  inPlaceRun((name) => {
    if (name === "pane.split") livePanes = [...livePanes, { pane: "chat-made", terminal: null, mod: "agent-chat", tab: DRAFT_TAB }];
  });
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  await settle();
  chatMachine({ messages: [sdkReply(1)] });
  const [{ props }] = splits();
  const chat = await open(props);
  await until(() => chat.view.chat.attached && inboxOf(props.session).length === 1);
  assert.equal(chat.view.box.parts[0].state.text, "", "the first message left the box");
  assert.equal(chat.view.box.parts[0].state.focused, 1);
  assert.equal(chat.view.box.parts[0].state.blurred, 0);
  chat.cx.later();
  assert.equal(chat.view.box.parts[0].state.focused, 2);
});

test("an Ended bar's New chat opens the fresh chat with its message box focused", async () => {
  const { cx } = await endedPane([exitOf("session-not-found")], { at: 1, code: 6, reason: "session-not-found", unsent: [] });
  newChatMachine();
  clickOn("chat-new", cx);
  await until(() => commands.some(([name]) => name === "pane.close"));
  const [[, split]] = commands;
  const fresh = await open(split.props);
  assert.equal(fresh.view.box.parts[0].state.focused, 1);
});

test("New chat from Chat in a terminal pane's header opens the chat with its message box focused, and focuses it again on its delayed refocus", async (t) => {
  continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  draw(copies.chat);
  const click = context();
  clickOn("continue-new", click);
  await until(() => copies.chat.chat?.attached);
  assert.equal(copies.chat.box.parts[0].state.focused, 1);
  copies.cx.later();
  assert.equal(copies.chat.box.parts[0].state.focused, 2);
});

test("New chat from Continue in chat's list opens the chat with its message box focused", async (t) => {
  const calls = continueMachine(t);
  const copies = await continueFrom({ ...LOCAL_TERMINAL, cwd: RESUME_CWD });
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  clickOn("continue-new", context());
  await until(() => hcRuns(calls).length === 1);
  assert.notEqual(copies.chat.chat.id, CONTINUE_ID);
  assert.equal(copies.chat.box.parts[0].state.focused, 1);
});

test("a chat pane reopened on its session, or reopened after its start was taken, leaves the message box unfocused", async () => {
  const existing = await sessionPane();
  assert.equal(existing.view.box.parts[0].state.focused, 0);
  assert.equal(existing.cx.later, undefined);
  chatMachine();
  const split = await launchFrom(LOCAL_TERMINAL);
  const first = await open(split.props);
  await until(() => first.view.chat.attached);
  const again = await open(split.props);
  await until(() => again.view.chat.attached);
  assert.equal(first.view.box.parts[0].state.focused, 1);
  assert.equal(again.view.box.parts[0].state.focused, 0);
  assert.equal(again.cx.later, undefined);
});

test("a session resumed from Continue in chat's list leaves the message box unfocused", async (t) => {
  const calls = continueMachine(t);
  const copies = await continueFrom({ ...LOCAL_TERMINAL, cwd: RESUME_CWD });
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  clickOn("continue-row-0", context());
  await until(() => copies.chat?.chat?.attached);
  assert.ok(hcRuns(calls)[0].includes("--resume"));
  assert.equal(copies.chat.box.parts[0].state.focused, 0);
});

test("Chat on a terminal whose own Claude Code session the folder does not list yet switches that session to the chat and leaves the message box unfocused", async (t) => {
  const calls = continueMachine(t, { sessions: () => [continueEntry(CONTINUE_ID)], record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => exitsOn(calls) });
  await until(() => copies.chat.chat?.attached);
  const [run] = hcRuns(calls);
  assert.equal(run[run.indexOf("--id") + 1], PICKED_ID, "the chat runs the terminal's own session");
  assert.ok(!run.includes("--resume"), "the session starts with no resume, as a new one would");
  assert.equal(copies.chat.box.parts[0].state.focused, 0);
  assert.equal(copies.cx.later, undefined);
});

test("an agent-chat overlay with neither open nor continue, as an old mod.open gives, closes itself and opens nothing", async () => {
  const opened = [];
  globalThis.host.openOverlay = (spec) => opened.push(spec);
  const { view } = await open({ overlay: "ov-bare" }, await copyOf(`bare-${(paneCount += 1)}`));
  assert.deepEqual(closed, ["ov-bare"]);
  assert.deepEqual(opened, []);
  assert.deepEqual(commands, []);
  assert.equal(view.drafting, undefined);
});

test("Tab shows every machine's projects with open spaces first, typing filters them, and arrows and Enter pick one, fill the chip and return focus to the prompt", async () => {
  const { view, cx, prompt, filter } = await newChatDraft();
  draftKeyOn(view, "tab", cx);
  assert.ok(filter.focused > 0);
  assert.deepEqual(projectRows(view), ["new-chat-project-0", "new-chat-project-1", "new-chat-project-2", "new-chat-project-3"]);
  assert.deepEqual(view.shownRows().map((p) => [p.path, p.machine, p.space]), [
    ["/work/demo", null, "s1"],
    ["~/site", "vps", "vps/s2"],
    ["/work/api", null, null],
    ["/srv/tools", "edge", null],
  ]);
  typeInto(filter, "work", cx);
  assert.deepEqual(view.shownRows().map((p) => p.path), ["/work/demo", "/work/api"]);
  assert.equal(projectRows(view).length, 2);
  const focusedBefore = prompt.focused;
  draftKeyOn(view, "down", cx);
  filter.handlers.submit({}, cx);
  assert.deepEqual(view.drafting.project, { path: "/work/api", machine: null, kind: "project", space: null });
  assert.equal(view.drafting.picking, null);
  assert.ok(prompt.focused > focusedBefore);
  assert.deepEqual(projectRows(view), []);
});

test("a picked project's account picker lists the Claude accounts on the project's machine and starts on the account a new chat there would use", async () => {
  const { view, cx, execs } = await newChatDraft();
  await pickProjectAt(view, 1, cx);
  assert.deepEqual(execs.map(([command, args, options]) => [command, args, options.on]), [["node", accountsArgs("~/site"), "vps"]]);
  assert.equal(view.drafting.account, null, "nothing picked yet");
  draw(view);
  assert.ok(globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "new-chat-account"));
  draftClick(view, "new-chat-account", cx);
  assert.equal(view.drafting.picking, "account");
  assert.deepEqual(view.shownRows(), ACCOUNTS.accounts);
  assert.equal(view.drafting.selected, ACCOUNTS.account, "the list starts on the project's own account");
});

test("Tab goes from the prompt to the project list, then to the account list once a project's accounts are known, then back to the prompt", async () => {
  const { view, cx, prompt } = await newChatDraft();
  draftKeyOn(view, "tab", cx);
  draftKeyOn(view, "tab", cx);
  assert.equal(view.drafting.picking, null, "with no project there is no account list to go to");
  await pickProjectAt(view, 0, cx);
  draftKeyOn(view, "tab", cx);
  assert.equal(view.drafting.picking, "project");
  draftKeyOn(view, "down", cx);
  draftKeyOn(view, "tab", cx);
  assert.equal(view.drafting.picking, "account");
  assert.equal(view.drafting.project.path, "/work/demo", "Tab leaves the project list without a pick");
  const before = prompt.focused;
  draftKeyOn(view, "tab", cx);
  assert.equal(view.drafting.picking, null);
  assert.ok(prompt.focused > before);
});

test("arrows and Enter, or a click, pick another account, and picking another project starts its account list over", async () => {
  const { view, cx } = await newChatDraft();
  await pickProjectAt(view, 0, cx);
  draftClick(view, "new-chat-account", cx);
  draftKeyOn(view, "down", cx);
  view.drafting.filter.handlers.submit({}, cx);
  assert.equal(view.drafting.account, "/Users/me/.claude");
  draftClick(view, "new-chat-account", cx);
  draftClick(view, "new-chat-account-2", cx);
  assert.equal(view.drafting.account, "/Users/me/.claude-insight");
  draftClick(view, "new-chat-account", cx);
  typeInto(view.drafting.filter, "insight", cx);
  assert.deepEqual(view.shownRows(), ["/Users/me/.claude-insight"]);
  draftKeyOn(view, "escape", cx);
  await pickProjectAt(view, 1, cx);
  assert.equal(view.drafting.account, null);
  assert.equal(view.drafting.accounts.account, ACCOUNTS.account);
});

test("an account list that arrives after another project was picked is dropped", async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const replies = { "/work/demo": { account: "/Users/me/.claude-demo", accounts: [] }, "/work/api": { account: "/Users/me/.claude-api", accounts: [] } };
  const { view, cx } = await newChatDraft({ accounts: async (args) => {
    if (args[2] === "/work/demo") await held;
    return { code: 0, stdout: JSON.stringify(replies[args[2]]), stderr: "" };
  } });
  draftClick(view, "new-chat-chip", cx);
  draftClick(view, "new-chat-project-0", cx);
  await pickProjectAt(view, 2, cx);
  release();
  await settle();
  assert.equal(view.drafting.project.path, "/work/api");
  assert.equal(view.drafting.accounts.account, "/Users/me/.claude-api");
});

test("Enter for a project in another space opens the chat there through the open request, with the message and the picked account, clears the draft and closes the New chat tab", async () => {
  const { view, cx, prompt, opened } = await newChatDraft();
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 1, cx);
  draftClick(view, "new-chat-account", cx);
  draftClick(view, "new-chat-account-1", cx);
  prompt.handlers.submit({}, cx);
  assert.deepEqual(opensOf(opened), [{ ...OPEN_OVERLAY, props: { open: { space: "vps/s2", prompt: "Fix the build", account: "/Users/me/.claude" } } }]);
  assert.deepEqual(tabCloses(), [["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), null);
  prompt.handlers.submit({}, cx);
  assert.equal(opensOf(opened).length, 1, "a second Enter opens nothing more");
  assert.equal(tabCloses().length, 1);
});

test("Enter with the account left alone opens the chat under the account the project uses, in a new space for a project with no open space", async () => {
  const { view, cx, prompt, opened } = await newChatDraft();
  typeInto(prompt, "Hi", cx);
  await pickProjectAt(view, 3, cx);
  prompt.handlers.submit({}, cx);
  assert.deepEqual(opensOf(opened).map((spec) => spec.props.open), [{ folder: "/srv/tools", machine: "edge", prompt: "Hi", account: ACCOUNTS.account }]);
  assert.equal(tabCloses().length, 1);
});

test("Enter opens a new space on the project's machine for a project whose listed space Herdr no longer shows", async () => {
  const closedSince = await newChatDraft();
  typeInto(closedSince.prompt, "Hi", closedSince.cx);
  await pickProjectAt(closedSince.view, 1, closedSince.cx);
  liveSpaces = draftSpaces().filter((space) => space.id !== "vps/s2");
  closedSince.prompt.handlers.submit({}, closedSince.cx);
  assert.deepEqual(opensOf(closedSince.opened).map((spec) => spec.props.open), [{ folder: "~/site", machine: "vps", prompt: "Hi", account: ACCOUNTS.account }]);
});

const inPlaceRun = (setup) => {
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    setup?.(name, args);
    return null;
  };
};

test("Enter for the project whose space holds the New chat tab turns the pane into the chat in place, with the message and account as its start, clears the draft and closes no tab", async () => {
  const { view, cx, prompt, opened } = await newChatDraft();
  inPlaceRun((name, args) => {
    if (name === "pane.split") livePanes = [...livePanes, { pane: "chat-made", terminal: null, mod: "agent-chat", tab: DRAFT_TAB }];
  });
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  await settle();
  assert.deepEqual(opensOf(opened), [], "the pane opens the chat itself, so it hears how the open went");
  assert.deepEqual(commands.map(([name, args]) => [name, args.pane]), [["pane.split", DRAFT_PANE], ["pane.close", DRAFT_PANE]]);
  const session = splits()[0].props.session;
  assert.deepEqual(store[START_KEY][session].prompt, "Fix the build");
  assert.deepEqual(store[START_KEY][session].account, ACCOUNTS.account);
  assert.deepEqual(store[HOSTED_KEY]["chat-made"], { session, machine: null });
  assert.deepEqual(tabCloses(), []);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), null);
});

test("an in-place open whose pane.split is refused brings the pane back with its message, so Enter can send again", async () => {
  const { view, cx, prompt } = await newChatDraft();
  let refuse = true;
  inPlaceRun((name) => {
    if (name === "pane.split" && refuse) throw new Error("no room");
    if (name === "pane.split") livePanes = [...livePanes, { pane: "chat-made", terminal: null, mod: "agent-chat", tab: DRAFT_TAB }];
  });
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  await settle();
  assert.equal(view.drafting.sent, false);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Fix the build");
  assert.equal(prompt.value(), "Fix the build");
  assert.equal(typeof view.drafting.note, "string");
  assert.equal(store[START_KEY]?.[splits()[0].props.session], undefined, "the start offer is taken back");
  refuse = false;
  prompt.handlers.submit({}, cx);
  await settle();
  assert.equal(splits().length, 2, "Enter sends again");
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), null);
});

test("text typed while an in-place open waits is saved when no chat comes of it, so Esc keeps the newest text for the next pane", async () => {
  const { view, cx, prompt } = await newChatDraft();
  inPlaceRun((name) => {
    if (name === "pane.split") throw new Error("no room");
  });
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  assert.equal(view.drafting.sent, true, "the open has not answered yet");
  typeInto(prompt, "Fix the build, then lint", cx);
  await until(() => view.drafting.sent === false);
  draftKeyOn(view, "escape", cx);
  assert.deepEqual(tabCloses(), [["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), prompt.value());
  assert.equal(prompt.value(), "Fix the build, then lint");
});

test("an in-place open whose chat pane never shows withdraws its start, brings the pane back with its message, and Enter can send again", async () => {
  const { view, cx, prompt } = await newChatDraft();
  inPlaceRun();
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  await until(() => view.drafting.sent === false, 6000);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Fix the build");
  assert.equal(prompt.value(), "Fix the build");
  assert.equal(store[START_KEY]?.[splits()[0].props.session], undefined, "a chat pane that shows late finds no start, so no second chat starts");
  assert.deepEqual(commands.filter(([name]) => name === "pane.close"), []);
  prompt.handlers.submit({}, cx);
  await settle();
  assert.equal(splits().length, 2, "Enter sends again");
});

test("an in-place open whose New chat pane cannot close keeps the chat, empties the pane and its draft, and leaves the pane usable", async () => {
  const { view, cx, prompt } = await newChatDraft();
  inPlaceRun((name) => {
    if (name === "pane.split") livePanes = [...livePanes, { pane: "chat-made", terminal: null, mod: "agent-chat", tab: DRAFT_TAB }];
    if (name === "pane.close") throw new Error("busy");
  });
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 0, cx);
  prompt.handlers.submit({}, cx);
  await settle();
  assert.equal(view.drafting.sent, false);
  assert.equal(prompt.value(), "");
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), null, "the message went to the chat");
  assert.equal(typeof view.drafting.note, "string");
});

test("the New chat pane lists itself as a draft while open, so only it can be replaced in place, and drops itself when it closes", async () => {
  store[DRAFTS_KEY] = { "gone-pane": true };
  const { view } = await newChatDraft();
  assert.deepEqual(store[DRAFTS_KEY], { [DRAFT_PANE]: true }, "a pane Herdr no longer lists is dropped");
  await view.close();
  assert.deepEqual(store[DRAFTS_KEY], {});
});

test("a New chat pane whose draft mark went missing writes it back before it sweeps, so an orphan host still ends", async (t) => {
  const orphan = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
  live = [{ address: "t9", state: "live", labels: { "agent-chat.session": orphan } }];
  const killed = [];
  globalThis.host.hc = killsOnly(killed);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { cx } = await newChatDraft();
  store[DRAFTS_KEY] = {};
  cx.timers[SWEEP_MS](cx);
  assert.deepEqual(store[DRAFTS_KEY], { [DRAFT_PANE]: true });
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(killed, [["kill", "t9"]]);
});

test("closing the New chat tab when it is the last tab of one of your spaces opens a terminal tab there first, so the space stays", async () => {
  const { view, cx } = await newChatDraft();
  liveSpaces = draftSpaces().map((space) => (space.id === "s1" ? { ...space, tabs: [{ id: DRAFT_TAB, active: true }] } : space));
  draftKeyOn(view, "escape", cx);
  assert.deepEqual(commands, [["tab.new", { space: "s1", focus: false }], ["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
});

test("closing the New chat tab closes its space with it when the draft made that space, and only the tab when other tabs are left", async () => {
  const made = await newChatDraft({ props: { madeSpace: true } });
  liveSpaces = draftSpaces().map((space) => (space.id === "s1" ? { ...space, tabs: [{ id: DRAFT_TAB, active: true }] } : space));
  draftKeyOn(made.view, "escape", made.cx);
  assert.deepEqual(commands, [["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
  const shared = await newChatDraft();
  draftKeyOn(shared.view, "escape", shared.cx);
  assert.deepEqual(commands, [["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
});

test("when the accounts cannot be listed, the pane says so and Enter opens the chat with no account, under the project's own", async () => {
  for (const accounts of [() => ({ code: 1, stdout: "", stderr: "no node" }), () => { throw new Error("exec gone"); }]) {
    const { view, cx, prompt, opened } = await newChatDraft({ accounts });
    typeInto(prompt, "Hi", cx);
    await pickProjectAt(view, 1, cx);
    assert.equal(view.drafting.accounts.failed, true);
    draw(view);
    assert.ok(!globalThis.handlers.some(([k, , id]) => k === "on_click" && id === "new-chat-account"), "there is no list to open");
    assert.notEqual(view.draftNote(view.draftList()), null);
    draftKeyOn(view, "tab", cx);
    draftKeyOn(view, "tab", cx);
    assert.equal(view.drafting.picking, null);
    prompt.handlers.submit({}, cx);
    assert.deepEqual(opensOf(opened).map((spec) => spec.props.open), [{ space: "vps/s2", prompt: "Hi" }]);
  }
});

test("the New chat pane's first message reaches the new chat as its first turn once the chat reaches its host", async () => {
  chatMachine({ messages: [sdkReply(1)] });
  const tab = await openFrom({ space: "s1", prompt: "Fix the build" });
  const id = tab.props.session;
  const { view } = await open(tab.props);
  await until(() => view.chat.attached && inboxOf(id).length === 1);
  const [written] = inboxOf(id).map((name) => JSON.parse(readFileSync(join(hostDir(id), "in", name), "utf8")));
  assert.deepEqual([written.cmd, written.text], ["user", "Fix the build"]);
  assert.equal(globalThis.box.text, "");
});

test("the picked account reaches the chat's host, which hc run starts under that account folder", async () => {
  const calls = chatMachine({ messages: [sdkReply(1)] });
  const tab = await openFrom({ space: "s1", prompt: "Hi", account: "/Users/me/.claude-insight" });
  const { view } = await open(tab.props);
  await until(() => view.chat.attached);
  const run = calls.find(([kind, args]) => kind === "hc" && args[0] === "run")[1];
  assert.deepEqual(run.slice(run.indexOf("--config-dir")), ["--config-dir", "/Users/me/.claude-insight"]);
});

test("Enter with no project creates nothing and shows the project list, and Enter with an empty message creates nothing", async () => {
  const { view, cx, prompt, opened } = await newChatDraft();
  typeInto(prompt, "Fix the build", cx);
  prompt.handlers.submit({}, cx);
  assert.deepEqual(opensOf(opened), []);
  assert.equal(view.drafting.picking, "project");
  assert.equal(projectRows(view).length, 4);
  view.drafting.filter.handlers.submit({}, cx);
  await settle();
  typeInto(prompt, "   ", cx);
  prompt.handlers.submit({}, cx);
  assert.deepEqual(opensOf(opened), []);
  assert.deepEqual(commands, []);
  assert.deepEqual(closed, []);
});

test("Esc closes an open list first, then closes the New chat tab and creates nothing, and the next pane shows the same message with the chip empty", async () => {
  const first = await newChatDraft();
  typeInto(first.prompt, "Half a thought", first.cx);
  await pickProjectAt(first.view, 0, first.cx);
  draftKeyOn(first.view, "tab", first.cx);
  draftKeyOn(first.view, "escape", first.cx);
  assert.equal(first.view.drafting.picking, null);
  assert.deepEqual(tabCloses(), []);
  draftKeyOn(first.view, "escape", first.cx);
  assert.deepEqual(tabCloses(), [["tab.close", { id: DRAFT_TAB, confirmed: true }]]);
  assert.deepEqual(opensOf(first.opened), []);
  const again = await newChatDraft();
  assert.equal(again.prompt.value(), "Half a thought");
  assert.equal(again.view.drafting.project, null);
});

test("closing the New chat tab creates nothing and keeps the message for the next pane", async () => {
  const first = await newChatDraft();
  typeInto(first.prompt, "Kept for later", first.cx);
  await pickProjectAt(first.view, 1, first.cx);
  await first.view.close();
  assert.deepEqual(opensOf(first.opened), []);
  assert.deepEqual(commands, []);
  const again = await newChatDraft();
  assert.equal(again.prompt.value(), "Kept for later");
  assert.equal(again.view.drafting.project, null);
});

test("when Herdr does not list the New chat tab, Esc closes nothing and says why", async () => {
  const { view, cx } = await newChatDraft();
  livePanes = livePanes.filter((p) => p.pane !== DRAFT_PANE);
  draftKeyOn(view, "escape", cx);
  assert.deepEqual(tabCloses(), []);
  assert.equal(notes.length, 1);
});

test("with project-finder missing the pane says so, asks it for nothing, and Enter creates nothing", async () => {
  const { view, cx, prompt, opened } = await newChatDraft({ finder: false, list: null });
  assert.deepEqual(opened, []);
  assert.ok(draw(view).includes(listNote("missing")));
  typeInto(prompt, "Hi", cx);
  prompt.handlers.submit({}, cx);
  draftKeyOn(view, "tab", cx);
  assert.deepEqual(projectRows(view), []);
  assert.ok(draw(view).includes(listNote("missing")), "the reason stays in view while the list is open");
  view.drafting.filter.handlers.submit({}, cx);
  prompt.handlers.submit({}, cx);
  assert.deepEqual(opensOf(opened), []);
  assert.deepEqual(commands, []);
});

test("with no project list yet or an empty one the pane says why, and Enter creates nothing", async () => {
  for (const [list, state] of [[null, "none"], [{ at: null, projects: [] }, "searching"], [{ at: 5, projects: [] }, "empty"]]) {
    delete store[PROJECTS_KEY];
    const { view, cx, prompt, opened } = await newChatDraft({ list });
    draftKeyOn(view, "tab", cx);
    assert.ok(draw(view).includes(listNote(state)), state);
    view.drafting.filter.handlers.submit({}, cx);
    typeInto(prompt, "Hi", cx);
    prompt.handlers.submit({}, cx);
    assert.deepEqual(opensOf(opened), [], state);
    assert.deepEqual(commands, [], state);
  }
});

test("the pane shows project-finder's list as soon as it is shared while the pane is open", async () => {
  const { view, cx } = await newChatDraft({ list: null });
  draftKeyOn(view, "tab", cx);
  assert.deepEqual(projectRows(view), []);
  store[PROJECTS_KEY] = PROJECTS;
  assert.equal(projectRows(view).length, 4);
});

test("when the open request fails before a chat tab opens, the first message goes back to the New chat draft, and a newer draft is kept", async () => {
  await openFrom({ space: "gone", prompt: "Fix the build" });
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Fix the build");
  assert.equal(notes.length, 1);
  globalThis.localStorage.setItem(NEW_DRAFT_KEY, "Newer");
  await openFrom({ space: "gone", prompt: "Fix the build" });
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Newer");
  globalThis.localStorage.removeItem(NEW_DRAFT_KEY);
  await openFrom({ space: "s1", prompt: "Opened" });
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), null, "a chat that opened keeps its message");
});

test("when Herdr cannot open project-finder's refresh, a pane with no list says that rather than that a search runs", async () => {
  mkdirSync(join(h, ".config", "herdr-app", "mods", "project-finder"), { recursive: true });
  writeFileSync(join(h, ".config", "herdr-app", "mods", "project-finder", "mod.json"), "{}");
  globalThis.host.openOverlay = () => {
    throw new Error("no such mod");
  };
  const { view } = await open({ draft: true, pane: DRAFT_PANE }, await copyOf(`new-chat-draft-${(paneCount += 1)}`));
  const shown = draw(view);
  assert.ok(shown.includes("no such mod"));
  assert.ok(!shown.includes(listNote("none")));
});

test("when Herdr cannot open the chat, the pane stays open with its draft, closes no tab and says why", async () => {
  const { view, cx, prompt } = await newChatDraft();
  typeInto(prompt, "Fix the build", cx);
  await pickProjectAt(view, 1, cx);
  globalThis.host.openOverlay = () => {
    throw new Error("overlay refused");
  };
  prompt.handlers.submit({}, cx);
  assert.deepEqual(tabCloses(), []);
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Fix the build");
  assert.ok(draw(view).includes("overlay refused"));
});

async function stalling(body) {
  const real = Date.now;
  const read = globalThis.host.readTextFile;
  const exec = globalThis.host.exec;
  const hung = [];
  const at = { skew: 0, on: false };
  const hangs = (path) => new Promise(() => hung.push(path));
  globalThis.host.readTextFile = (path) => (at.on && path.startsWith(join(chatRoot, "hosts")) ? hangs(path) : read(path));
  globalThis.host.exec = (command, args, options) => (at.on && args?.[1] === "tail" ? hangs(args[1]) : exec(command, args, options));
  Date.now = () => real() + at.skew;
  try {
    await body({ hung, stall: () => { at.on = true; }, late: () => { at.skew = READ_LIMIT_MS * 2; } });
  } finally {
    Date.now = real;
  }
}

function quickly(props) {
  globalThis.shownProps = props;
  const view = new AgentChat();
  views.push(view);
  const cx = context();
  cx.sleep = () => new Promise((r) => setTimeout(r, 5));
  view.init(props, cx);
  return view;
}

const traceFolder = () => join(chatRoot, "trace");

test("a local chat whose host read stalls writes its trace to agent-chat/trace/<id>.jsonl in the app home, outside hosts/", async (t) => {
  chatMachine();
  rmSync(traceFolder(), { recursive: true, force: true });
  t.after(() => rmSync(traceFolder(), { recursive: true, force: true }));
  const id = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c12";
  hostWrites(id, [sdkReply(7)]);
  await stalling(async ({ hung, stall, late }) => {
    const view = quickly({ session: id, machine: null });
    await until(() => seen(view).includes("Host reply 7"));
    stall();
    await until(() => hung.length > 0);
    late();
    const path = join(traceFolder(), `${id}.jsonl`);
    await until(() => existsSync(path) && readFileSync(path, "utf8").includes("read-timeout"));
    const given = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)).find((event) => event.kind === "read-timeout");
    assert.ok(given.path.startsWith(join(chatRoot, "hosts", id)));
    assert.deepEqual(readdirSync(traceFolder()), [`${id}.jsonl`]);
    assert.ok(writes.every((written) => !written.startsWith(join(chatRoot, "hosts"))));
  });
});

test("a remote chat whose host stops answering writes no trace", async () => {
  chatMachine();
  rmSync(traceFolder(), { recursive: true, force: true });
  const id = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c13";
  await stalling(async ({ hung, stall, late }) => {
    stall();
    quickly({ session: id, machine: "vps" });
    await until(() => hung.length > 0);
    late();
    await settle();
    await settle();
  });
  assert.ok(!existsSync(traceFolder()));
});

test("a session prop that is not a lowercase UUID opens no chat and writes no trace, even with its host folder there and stalling", async () => {
  chatMachine();
  rmSync(traceFolder(), { recursive: true, force: true });
  const id = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c14";
  hostWrites(id, [sdkReply(7)]);
  await stalling(async ({ stall, late }) => {
    stall();
    late();
    quickly({ session: id.toUpperCase(), machine: null });
    await settle();
    await settle();
  });
  assert.ok(!existsSync(traceFolder()));
});

const traceOf = (id = SESSION_ID) => {
  const file = join(traceFolder(), `${id}.jsonl`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
};

async function deadChain(view, body) {
  const real = Date.now;
  const read = globalThis.host.readTextFile;
  const watch = globalThis.host.watchFolder;
  const sleep = view.pump.sleep;
  const at = { skew: 0, gen: 0, dead: false, hung: [] };
  const never = () => new Promise(() => {});
  const alive = (promise, gen) => promise.then((value) => (gen === at.gen ? value : never()), (error) => (gen === at.gen ? Promise.reject(error) : never()));
  const reader = (ms) => ms === BEAT_MS || ms === WATCH_MS;
  globalThis.host.readTextFile = (path) => {
    if (!path.startsWith(hostDir())) return read(path);
    if (!at.dead) return alive(read(path), at.gen);
    at.hung.push(path);
    return never();
  };
  globalThis.host.watchFolder = (dir) => {
    const given = watch(dir);
    const kept = at.dead ? never() : alive(given, at.gen);
    kept.cancel = given.cancel;
    return kept;
  };
  view.pump.sleep = (ms) => (!reader(ms) ? sleep(ms) : at.dead ? never() : alive(sleep(ms), at.gen));
  Date.now = () => real() + at.skew;
  const end = () => {
    at.gen += 1;
    at.dead = true;
    at.hung = [];
  };
  const resume = () => {
    at.dead = false;
  };
  const pass = async (done) => {
    const from = at.skew;
    while (!(await done())) {
      if (at.skew - from > LOST_MS * 3) assert.fail("no recovery");
      at.skew += 1000;
      await new Promise((r) => setTimeout(r, 30));
    }
    return at.skew - from;
  };
  try {
    await new Promise((r) => setTimeout(r, WATCH_MS + 300));
    await body({ at, end, resume, pass });
  } finally {
    Date.now = real;
    globalThis.host.readTextFile = read;
    globalThis.host.watchFolder = watch;
    view.pump.sleep = sleep;
  }
}

test("a chat pane whose whole read chain dies, reads, sleeps, watch and watchdog, reads its host again from the view timer, twice, closing a question the host closed, showing a new one, keeping draft, files, scroll and picks, and showing each message once", async (t) => {
  rmSync(traceFolder(), { recursive: true, force: true });
  t.after(() => rmSync(traceFolder(), { recursive: true, force: true }));
  const { view, cx } = await asking("q-90", [COLOR, CHECKS]);
  hostAppend(SESSION_ID, [askCall("q-89"), asksNow("q-89")], { requests: [askRequest("q-90", [COLOR, CHECKS]), askRequest("q-89")] });
  await view.source.tick();
  assert.deepEqual(view.cards.map((card) => card.id).sort(), ["q-89", "q-90"]);
  view.active = "q-90";
  clickOn("card-q-90-stop-1", cx);
  await settle();
  view.setDraft("half a thought");
  view.setFiles(["/work/a.md"]);
  handler("on_scroll_wheel", "chat-wheel")({ delta: { x: 0, y: 30 } }, cx);
  at(0, 100, 4300);
  draw(view);
  assert.equal(view.stick.pinned, false);
  scrolled = [];
  const kept = { picks: view.answers.get("q-90"), draft: view.box.value(), files: [...view.files], stick: view.stick, shown: view.state.shown, selected: view.state.selected };
  assert.equal(kept.picks.tab, 1);
  await deadChain(view, async ({ at: dead, end, resume, pass }) => {
    end();
    hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(2) }, { kind: "answered", request_id: "q-89", behavior: "allow", always: false, rules: [], interrupt: false, by: "another-pane" }, askCall("q-92"), asksNow("q-92")], { requests: [askRequest("q-90", [COLOR, CHECKS]), askRequest("q-92")] });
    view.source.tick();
    await until(() => dead.hung.length > 0);
    resume();
    const took = await pass(() => seen(view).includes("Host reply 2"));
    assert.ok(took >= LOST_MS - 2000, "no revive before the lost time");
    assert.deepEqual(view.cards.map((card) => card.id).sort(), ["q-90", "q-92"]);
    end();
    hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(3) }]);
    view.source.tick();
    await until(() => dead.hung.length > 0);
    resume();
    await pass(() => seen(view).includes("Host reply 3"));
    hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(4) }]);
    watches.at(-1).fire([join(hostDir(), "log", "000000000001.jsonl")]);
    await until(() => seen(view).includes("Host reply 4"));
  });
  draw(view);
  for (const text of ["Host reply 1", "Host reply 2", "Host reply 3", "Host reply 4"]) assert.equal(globalThis.markdown.filter(([, md]) => md.includes(text)).length, 1, text);
  assert.equal(view.answers.get("q-90"), kept.picks);
  assert.deepEqual(scrolled, [], "the scrolled-up chat is not moved");
  assert.deepEqual({ draft: view.box.value(), files: view.files, stick: view.stick, shown: view.state.shown, selected: view.state.selected }, { draft: kept.draft, files: kept.files, stick: kept.stick, shown: kept.shown, selected: kept.selected });
  await until(() => traceOf().filter((event) => event.kind === "revive").length === 2);
});

for (const [reply, closed] of [["answered", "answered"], ["already-answered", "lost"]]) {
  test(`an answer the host replies to with ${reply} while the pane's read chain is dead closes its card as ${closed} once the revived loop reads, and the not-confirmed note never comes`, async (t) => {
    rmSync(traceFolder(), { recursive: true, force: true });
    t.after(() => rmSync(traceFolder(), { recursive: true, force: true }));
    const { view, cx } = await asking("q-91");
    const held = holdWait(view);
    const events = [];
    let staled = 0;
    const stale = view.requests.stale;
    view.requests.stale = (command) => {
      staled += 1;
      return stale(command);
    };
    const requestLine = view.requestLine.bind(view);
    view.requestLine = (given) => {
      events.push(...given);
      return requestLine(given);
    };
    await deadChain(view, async ({ at: dead, end, resume, pass }) => {
      clickOn("card-q-91-stop-0", cx);
      await until(() => answerFiles().length === 1 && held.wake);
      const [{ id }] = answerFiles();
      end();
      const lines = reply === "answered"
        ? [{ kind: "answered", request_id: "q-91", behavior: "allow", always: false, rules: [], interrupt: false, by: id }, { kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: true, result: {} }]
        : [{ kind: "ack", cmd_id: id, cmd: "answer", from: view.from, ok: false, error: "already-answered" }];
      hostAppend(SESSION_ID, lines, { session_state: "running", requests: [] });
      view.source.tick();
      await until(() => dead.hung.length > 0);
      held.wake();
      await settle();
      assert.equal(view.answers.get("q-91").sending, true, "the answer check waits on the dead loop");
      resume();
      await pass(() => view.cards.length === 0);
      await settle();
    });
    assert.deepEqual(events.filter((event) => event.request_id === "q-91" && event.closed).map((event) => event.closed), [closed]);
    assert.equal(view.answers.has("q-91"), false);
    assert.equal(view.compose.note === null, closed === "answered");
    assert.equal(staled, 0, "the not-confirmed note never came, not even before the recovery read");
    await until(() => traceOf().some((event) => event.kind === "revive"));
  });
}

test("a line that ends the pane's read job every time is tried twice more, then the chat goes past it, says that one entry was skipped, and shows the lines after it", async () => {
  const { view } = await sessionPane();
  const line = view.requests.line;
  let tries = 0;
  let now = Date.now();
  view.requests.line = (given) => {
    if (given.msg?.uuid !== "a-2") return line(given);
    tries += 1;
    view.source.pulse(now);
    for (let step = 0; step < LOST_MS / 1000 && !view.source.pulse((now += 1000)); step += 1);
    return [];
  };
  hostAppend(SESSION_ID, [{ kind: "sdk", msg: sdkReply(2) }, { kind: "sdk", msg: sdkReply(3) }]);
  await view.source.tick();
  await until(() => seen(view).includes("Host reply 3"));
  assert.equal(tries, 3);
  assert.notEqual(view.compose.note, null);
});

test("a revive check that throws is traced as a threw anomaly for the revive and leaves the view timer running", async () => {
  const { view, cx } = await sessionPane();
  const notes = traced(view);
  view.source.pulse = () => {
    throw new Error("revive refused");
  };
  view.pump.mark();
  assert.doesNotThrow(() => cx.timers[PUMP_MS](context()));
  assert.deepEqual(notes.filter(([, kind, fields]) => kind === "threw" && fields.pass === "revive").map(([, , fields]) => fields.error), ["revive refused"]);
  assert.notEqual(cx.pumpCancelled, true);
});

test("a question card that closes on a stale cx has its redraw refused through the view timer, which reports it as a threw view anomaly in the trace and writes no card event", async (t) => {
  rmSync(traceFolder(), { recursive: true, force: true });
  t.after(() => rmSync(traceFolder(), { recursive: true, force: true }));
  const { view, cx } = await sessionPane({ props: { pane: "p-quiet" } });
  hostAppend(SESSION_ID, [askCall("q-quiet"), asksNow("q-quiet")], { session_state: "requires_action", requests: [askRequest("q-quiet")] });
  await view.source.tick();
  draw(view);
  assert.deepEqual(view.cards.map((card) => card.request_id), ["q-quiet"]);
  view.rebuild();
  const stale = { notify() { throw new Error("stale cx"); } };
  view.setCards([]);
  assert.doesNotThrow(() => cx.timers[PUMP_MS](stale));
  const file = join(traceFolder(), `${SESSION_ID}.jsonl`);
  await until(() => existsSync(file) && readFileSync(file, "utf8").includes("stale cx"));
  const records = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(records.some((record) => record.kind === "threw" && record.pass === "view" && record.error === "stale cx"));
  assert.deepEqual(records.filter((record) => String(record.kind).startsWith("card")), []);
});

test("with a cx that refuses every use outside a host call, Terminal in a hosted chat pane's header still puts the terminal in the chat's place, stops the host, and closes the chat once claude --resume runs", async (t) => {
  const refused = strictly(t);
  const { terminalInPlace } = await import("../mods/agent-chat-pane/main.js");
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  switchMachine(calls, listening);
  store["agent-chat.hosted"] = { [SWITCH_PANE]: { session: SESSION_ID, machine: null } };
  terminalInPlace(SWITCH_PANE);
  await until(() => controlFiles("stop").length === 1);
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(commands.filter(([name]) => name === "pane.close"), [["pane.close", { pane: SWITCH_PANE }]]);
  assert.deepEqual(labels(calls), [labelArgs("t77", SESSION_ID)]);
  assert.deepEqual(notes, []);
  await until(() => !view.switching);
  assert.deepEqual(store["agent-chat.switching"], {});
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a switch whose chat pane closes while it waits still hands the session over: it labels the terminal, waits for Claude Code there, and closes the chat pane", async (t) => {
  const refused = strictly(t);
  const listening = listen();
  const { view, calls } = await sessionPane({ patch: { cwd: "/work/demo" } });
  hostAppend(SESSION_ID, [exitOf("stopped")], { ended: STOPPED });
  await view.source.tick();
  await until(() => view.chat.end);
  switchMachine(calls, listening, { shows: false });
  const hc = globalThis.host.hc;
  globalThis.host.hc = async (args) => {
    if (args[0] === "label") await new Promise((resolve) => setTimeout(resolve, 4 * PUMP_MS));
    return hc(args);
  };
  ask(listening);
  await until(() => splits().length === 1);
  await view.close();
  livePanes = [...livePanes, { pane: "term-new", terminal: "t77", tab: "tab1" }];
  live = [...live, { address: "t77", state: "live", argv: splits()[0].argv }];
  await until(() => labels(calls).length === 1);
  await new Promise((resolve) => setTimeout(resolve, 8 * PUMP_MS));
  assert.ok(!commands.some(([name]) => name === "pane.close"), "the chat stays until Claude Code runs in the terminal");
  live = live.map((entry) => (entry.address === "t77" ? { ...claudeRunning("t77"), argv: entry.argv } : entry));
  await until(() => commands.some(([name]) => name === "pane.close"));
  assert.deepEqual(commands.filter(([name]) => name === "pane.close"), [["pane.close", { pane: SWITCH_PANE }]]);
  await until(() => !view.switching);
  assert.deepEqual(store["agent-chat.switching"], {});
  assert.deepEqual(notes, []);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, Chat in a terminal pane's header lists the folder's sessions, and New chat there starts and attaches a fresh chat and parks the terminal", async (t) => {
  const refused = strictly(t);
  const calls = continueMachine(t);
  const copies = await takeoverFrom(TAKE_LOCAL);
  await until(() => copies.chat.takeover?.sessions);
  draw(copies.chat);
  strictClick("continue-new");
  await until(() => copies.chat.chat?.attached && seen(copies.chat).includes("Host reply 1"));
  await until(() => commands.some(([name]) => name === "terminal.park"));
  assert.equal(hcRuns(calls).length, 1);
  assert.equal(copies.chat.takeover, null);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, Back to terminal after Chat ended the terminal's Claude Code still starts claude --resume in the chat's place, closes the chat and parks the user's terminal", async (t) => {
  const refused = strictly(t);
  const calls = continueMachine(t, { sessions: listFails(), record: OWN_RECORD });
  const copies = await takeoverFrom(TAKE_LOCAL, { claude: "claude-code", setup: () => {
    exitsOn(calls);
    backTerminal(TAKE_LOCAL, calls);
  } });
  await until(() => copies.chat.takeover?.failure);
  draw(copies.chat);
  strictClick("chat-back-terminal");
  await until(() => commands.some(([name]) => name === "terminal.park"));
  assert.deepEqual(commands.slice(handedOver(copies).length).map(([name]) => name), ["pane.split", "pane.zoom", "pane.close", "terminal.park"]);
  assert.deepEqual(store["agent-chat.taking"], {});
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, Continue in chat lists the terminal's sessions, and New chat there opens a chat beside the terminal and closes the launcher", async (t) => {
  const refused = strictly(t);
  const calls = continueMachine(t);
  const copies = await continueFrom(LOCAL_TERMINAL);
  await until(() => copies.overlay.continuing.sessions);
  draw(copies.overlay);
  strictClick("continue-new");
  await until(() => hcRuns(calls).length === 1 && closed.includes("ov-c"));
  assert.equal(splits().length, 1);
  await until(() => copies.chat.chat?.attached);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, the open launcher still waits for a chat tab Herdr shows late, closes itself, and the chat in it starts its host", async (t) => {
  const refused = strictly(t);
  const calls = chatMachine({ messages: [sdkReply(1)] });
  setTimeout(() => {
    livePanes = [...livePanes, { pane: "chat-tab-late", terminal: null, mod: "agent-chat", tab: "new-tab" }];
  }, 4 * PUMP_MS);
  const tab = await openFrom({ space: "s1" }, { makes: false });
  await until(() => closed.includes("ov-open"));
  assert.deepEqual(notes, []);
  assert.match(tab.props.session, UUID);
  const { view } = await open(tab.props);
  await until(() => seen(view).includes("Host reply 1"));
  assert.equal(calls.filter(([kind, args]) => kind === "hc" && args[0] === "run").length, 1);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, an in-place open whose split is refused still brings the New chat pane back with its message", async (t) => {
  const refused = strictly(t);
  const { view, cx, prompt } = await newChatDraft();
  inPlaceRun((name) => {
    if (name === "pane.split") throw new Error("no room");
  });
  enter(cx, () => typeInto(prompt, "Fix the build", cx));
  enter(cx, () => draftClick(view, "new-chat-chip", cx));
  enter(cx, () => draftClick(view, "new-chat-project-0", cx));
  await settle();
  enter(cx, () => prompt.handlers.submit({}, cx));
  await until(() => view.drafting.sent === false && typeof view.drafting.note === "string");
  assert.equal(prompt.value(), "Fix the build");
  assert.equal(globalThis.localStorage.getItem(NEW_DRAFT_KEY), "Fix the build");
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a session pane still makes thumbnails for its newest images and redraws with them", async (t) => {
  const refused = strictly(t);
  const shot = join(h, "shot-strict.png");
  writeFileSync(shot, png(12, 10));
  const { view, cx } = await imagePane([sdkText("r0", `Shot\n![shot](${shot})`), sdkText("end", "Last")], "Last");
  await until(() => {
    draw(view);
    return pictures().length > 0;
  });
  assert.ok(cx.notified > 0);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a session pane's daily refresh still touches the kept copies its draft attaches", async (t) => {
  const refused = strictly(t);
  const { view, cx } = await sessionPane();
  const kept = join(chatApp, FOLDER);
  mkdirSync(kept, { recursive: true });
  const copies = ["first", "second"].map((tag) => {
    const bytes = png(12, 12, `strict-${tag}`);
    const copy = join(kept, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-Strict.png`);
    writeFileSync(copy, bytes);
    t.after(() => rmSync(copy, { force: true }));
    return copy;
  });
  const touched = [];
  const exec = globalThis.host.exec;
  globalThis.host.exec = async (command, args, options) => {
    if (command !== "touch") return exec(command, args, options);
    touched.push(args);
    return { code: 0, stdout: "", stderr: "" };
  };
  view.setFiles(copies);
  cx.timers[REFRESH_MS](cx);
  await until(() => touched.length === 2);
  assert.deepEqual(touched, copies.map((copy) => ["-c", copy]));
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a screenshot dropped from a temporary folder still attaches its kept copy and redraws", async (t) => {
  const refused = strictly(t);
  const { view, cx } = await sessionPane();
  rmSync(keptFolder(), { recursive: true, force: true });
  globalThis.mapPath = real;
  mkdirSync(join(h, "temporary"), { recursive: true });
  const shot = `${TEMPORARY}/Screenshot 9.png`;
  const bytes = png(40, 20, "strict-shot");
  writeFileSync(real(shot), bytes);
  enter(cx, () => handler("on_drop", "agent-chat")({ paths: [shot] }, cx));
  await until(() => view.files.length === 1);
  const copy = join(keptFolder(), `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}-Screenshot 9.png`);
  assert.deepEqual(view.files, [copy]);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a card that slides out still asks for its later draw, which takes it out of the pane", async (t) => {
  const refused = strictly(t);
  const { view, cx } = await asking("q-strict");
  enter(cx, () => measureCards(cx));
  draw(view);
  hostAppend(SESSION_ID, [{ kind: "cancelled", request_id: "q-strict", reason: "withdrawn" }], { requests: [] });
  await view.source.tick();
  const frame = strictContext();
  enter(frame, () => view.render(frame));
  const was = cx.notified;
  await Promise.all(frame.tasks);
  await until(() => cx.notified > was);
  draw(view);
  assert.ok(!globalThis.tree.some(([, kid]) => kid === "chat-cards-float"));
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a code block's Copied mark still clears from its own timer, which redraws the pane", async (t) => {
  const refused = strictly(t);
  chatMachine();
  rmSync(hostDir(), { recursive: true, force: true });
  hostWrites(SESSION_ID, [sdkText("c1", "Run this:\n\n```sh\nnpm test\n```")]);
  hostAppend(SESSION_ID, [], { pid: HOST_PID });
  const { view, cx } = await open({ session: SESSION_ID, machine: null });
  await until(() => seen(view).includes("Run this"));
  draw(view);
  const copy = globalThis.handlers.find(([kind, , id]) => kind === "on_click" && String(id).startsWith("copy-"));
  assert.ok(copy, "the code block offers Copy");
  const click = strictContext();
  const copied = [];
  click.write_to_clipboard = (text) => copied.push(text);
  enter(click, () => copy[1]({}, click));
  assert.deepEqual(copied, ["npm test"]);
  assert.ok(view.copied);
  await settle();
  const was = click.notified;
  click.later(click);
  assert.equal(view.copied, null);
  assert.ok(click.notified > was, "the timer's own cx redraws the pane");
  assert.deepEqual(refused, []);
});

const { default: Header } = await import("../mods/agent-chat-pane/main.js");
const { HANDBACK_MS } = await import("../mods/agent-chat/pair.js");
const { HEADER_MS } = await import("../mods/agent-chat/header.js");
const { blockCopy } = await import("../mods/agent-chat/main.js");
const BLOCK = { housekeeping: true };
const SHOWN = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const CLOSED = "9e215f0c-2a9e-4b7d-8c11-0d6f4b8a7c11";
const blockHost = (address, session, extra = {}) => ({ address, state: "live", labels: { "agent-chat.session": session }, status: "idle", turn: 0, ...extra });
const hcLog = () => {
  const calls = [];
  globalThis.host.hc = async (args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; };
  return calls;
};

test("only a layout copy with housekeeping true and no pane or overlay is a block copy", () => {
  assert.equal(blockCopy(BLOCK), true);
  for (const props of [{}, null, { housekeeping: "yes" }, { housekeeping: true, pane: "chat1" }, { housekeeping: true, overlay: "ov-1" }]) assert.equal(blockCopy(props), false, JSON.stringify(props));
});

test("a block copy draws an empty block, opens and records nothing, runs the header step every HEADER_MS, the take-back step every HANDBACK_MS and the sweep every SWEEP_MS, and runs none of them during a check", async () => {
  const { view, cx } = await open(BLOCK);
  assert.deepEqual(Object.keys(cx.timers).map(Number).sort((a, b) => a - b), [PUMP_MS, HEADER_MS, HANDBACK_MS, SWEEP_MS].sort((a, b) => a - b));
  assert.equal(draw(view), "");
  assert.deepEqual(commands, []);
  assert.deepEqual(store, {});
  globalThis.host.checking = () => true;
  const checked = await open(BLOCK);
  assert.deepEqual(checked.cx.timers, {});
});

test("a block copy alone ends the host of a chat whose last pane closed, with no chat pane and no pane header left, and keeps a shown chat's host", async (t) => {
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  live = [blockHost("t8", CLOSED)];
  const calls = hcLog();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { cx } = await open(BLOCK);
  cx.timers[SWEEP_MS](cx);
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  assert.deepEqual(calls, [["kill", "t8"]]);
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }];
  store[HOSTED_KEY] = { chat1: { session: SHOWN, machine: null } };
  live = [blockHost("t9", SHOWN)];
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  t.mock.timers.tick(ORPHAN_MS);
  cx.timers[SWEEP_MS](cx);
  await settle();
  t.mock.timers.reset();
  assert.deepEqual(calls, [["kill", "t8"]]);
});

test("a block copy takes a session back once Claude Code exits in a terminal a switch made, through Chat's own hand-off, marked auto", async () => {
  const switchTerminal = (program) => ({ address: "t1", state: "live", labels: { "agent-chat.terminal": SHOWN }, ...program });
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1", cwd: "/work" }];
  live = [switchTerminal({ report: { app: "claude-code" }, program: { key: "claude", agent: true } })];
  const { cx } = await open(BLOCK);
  cx.timers[HANDBACK_MS](cx);
  live = [switchTerminal({ report: null, program: { key: "zsh", shell: true } })];
  cx.timers[HANDBACK_MS](cx);
  await settle();
  const splitsMade = commands.filter(([name]) => name === "pane.split");
  assert.equal(splitsMade.length, 1);
  const token = splitsMade[0][1].props.takeover;
  assert.deepEqual(splitsMade[0][1], { direction: "right", pane: "p1", mod: "agent-chat", props: { takeover: token } });
  const { at, ...entry } = store["agent-chat.takeover"][token];
  assert.deepEqual(entry, { terminal: "t1", pane: "p1", chat: "chat-split-1", machine: null, cwd: "/work", auto: true, fill: true });
});

test("a block copy sets herdr.seen to the turn of the chat focused in the active window, with no pane header", async () => {
  livePanes = [{ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", focused: true }];
  focusedNow = { pane: "chat1", terminal: null };
  shownWindow = { visible: true, active: true };
  store[HOSTED_KEY] = { chat1: { session: SHOWN, machine: null } };
  live = [blockHost("t9", SHOWN, { turn: 2 })];
  const calls = hcLog();
  const { cx } = await open(BLOCK);
  cx.timers[HANDBACK_MS](cx);
  await settle();
  assert.deepEqual(calls, [["label", "t9", "herdr.seen=2"]]);
});

const GLASS_TREE = { children: [{ type: "tabs", content: { pane: { header: { content: { mod: "glass" } } } } }] };
const { controlsKey: headerControls, clickKey: headerClick } = await import("../mods/agent-chat/header.js");

test("under the Glass header, the block copy's header step publishes the Chat control of a shown terminal and acts on its click through a split and a swap", async () => {
  globalThis.host.layout = () => GLASS_TREE;
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1", cwd: "/work" }];
  const { cx } = await open(BLOCK);
  cx.timers[HEADER_MS](cx);
  assert.equal(store["glass.header.publishers"].includes("agent-chat"), true);
  assert.deepEqual(store[headerControls("p1")].controls.map((c) => c.id), ["chat"]);
  store[headerClick("p1")] = { id: "c1", pane: "p1", control: "chat", action: "show-chat", at: Date.now() };
  cx.timers[HEADER_MS](cx);
  cx.timers[HEADER_MS](cx);
  await settle();
  const made = commands.filter(([name]) => name === "pane.split" || name === "pane.swap");
  assert.deepEqual(made.map(([name, args]) => [name, args.pane]), [["pane.split", "p1"], ["pane.swap", "chat-split-1"]]);
  await views.at(-1).close();
  assert.equal(store[headerControls("p1")], null);
});

test("under the Glass header, a chat pane's own copy publishes its Terminal control and turns its click into agent-chat.switch, and withdraws it on close", async () => {
  globalThis.host.layout = () => GLASS_TREE;
  const own = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  store[HOSTED_KEY] = { chat1: { session: own, machine: null } };
  const { view, cx } = await open({ session: own, machine: null, pane: "chat1" });
  cx.timers[HEADER_MS](cx);
  assert.equal(store[headerControls("p1")], undefined, "a chat copy publishes for its own pane only");
  assert.deepEqual(store[headerControls("chat1")].controls.map((c) => c.id), ["terminal"]);
  store[headerClick("chat1")] = { id: "c1", pane: "chat1", control: "terminal", action: "show-terminal", at: Date.now() };
  cx.timers[HEADER_MS](cx);
  cx.timers[HEADER_MS](cx);
  assert.deepEqual(commands.filter(([name]) => name === "agent-chat.switch").length, 1);
  assert.equal(store["agent-chat.switch"].chat1.session, own);
  await view.close();
  assert.equal(store[headerControls("chat1")], null);
});

test("with agent-chat-pane still the header, the block copy and the header copies end a closed chat's host once and write only the host's current turn as seen", async (t) => {
  livePanes = [{ pane: "p1", terminal: "t1", tab: "tab1" }, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", focused: true }];
  focusedNow = { pane: "chat1", terminal: null };
  shownWindow = { visible: true, active: true };
  store[HOSTED_KEY] = { chat1: { session: SHOWN, machine: null } };
  live = [blockHost("t8", CLOSED), blockHost("t9", SHOWN, { turn: 2 })];
  const calls = hcLog();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { cx } = await open(BLOCK);
  const headers = ["p1", "chat1"].map((pane) => {
    globalThis.shownProps = { pane };
    const header = new Header();
    const hcx = context();
    hcx.spawn = () => Promise.resolve();
    header.init({ pane }, hcx);
    return { pane, hcx };
  });
  const round = () => {
    cx.timers[HANDBACK_MS](cx);
    cx.timers[SWEEP_MS](cx);
    for (const { pane, hcx } of headers) {
      globalThis.shownProps = { pane };
      hcx.timers[HANDBACK_MS](hcx);
      hcx.timers[SWEEP_MS](hcx);
    }
  };
  round();
  t.mock.timers.tick(ORPHAN_MS);
  round();
  await settle();
  t.mock.timers.tick(SWEEP_MS);
  round();
  await settle();
  const kills = calls.filter(([verb]) => verb === "kill");
  const seen = () => calls.filter(([verb]) => verb === "label").map(([, address, label]) => `${address} ${label}`);
  assert.deepEqual(kills, [["kill", "t8"]]);
  assert.ok(seen().length >= 2, "the header and the block both write");
  assert.deepEqual([...new Set(seen())], ["t9 herdr.seen=2"]);
  live = [blockHost("t9", SHOWN, { turn: 3 })];
  const before = seen().length;
  round();
  await settle();
  t.mock.timers.reset();
  assert.deepEqual([...new Set(seen().slice(before))], ["t9 herdr.seen=3"]);
});


const blockStates = (view) => view.box.parts.map((part) => part.state);
const blockShape = (view) => view.box.parts.map((part) => [part.kind, part.state.text]);
const blockContexts = () => globalThis.styles.filter(([, k, context]) => k === "key_context" && context.startsWith("AgentChatBlock")).map(([id, , context]) => [id, context]);
const opened = async (view, cx, text = "Run:\n```") => {
  typeIn(text, cx);
  await until(() => view.box.parts.length === 3);
  draw(view);
  return blockStates(view);
};
const typeOn = (box, text, cx, at = text.length) => {
  box.text = text;
  box.range = { start: at, end: at };
  box.handlers.change({}, cx);
};
const cursorAt = (box, n) => {
  box.range = { start: n, end: n };
};
const byLine = (box) => {
  box.row = (step) => {
    const lines = box.text.split("\n");
    const before = box.text.slice(0, box.selected_range().start).split("\n");
    const next = before.length - 1 + step;
    if (next < 0 || next >= lines.length) return;
    cursorAt(box, lines.slice(0, next).reduce((n, line) => n + line.length + 1, 0) + Math.min(before.at(-1).length, lines[next].length));
  };
};

test("three backticks typed at the start of a line open a monospace code block at once, with no backticks shown and the cursor inside it", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Run:\n``", cx);
  await settle();
  assert.equal(view.box.parts.length, 1, "two backticks open nothing");
  const [text, code, below] = await opened(view, cx);
  assert.deepEqual(blockShape(view), [["text", "Run:"], ["code", ""], ["text", ""]]);
  assert.deepEqual([code.focused, code.range], [1, { start: 0, end: 0 }]);
  assert.equal(view.box.at, 1);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-input", "chat-compose-code-1", "chat-compose-input-2"]);
  assert.deepEqual(kidsOf("chat-compose-code-1"), ["chat-compose-input-1"]);
  assert.deepEqual(globalThis.textareas.slice(-3), [text, code, below]);
  assert.ok(globalThis.styles.some(([id, k, family]) => id === "chat-compose-input-1" && k === "font_family" && family === "monospace"));
  assert.deepEqual([text.wrap, code.wrap, below.wrap], [true, false, true], "code scrolls sideways, so each of its lines is one row");
});

test("pasted fenced text shows as a monospace code block, with the language kept, the cursor after the paste, and the exact text in the draft", async () => {
  const { view, cx } = await sessionPane();
  const pasted = "See:\n```js\nx\n```\n";
  typeIn(pasted, cx);
  await until(() => view.box.parts.length === 3);
  assert.deepEqual(blockShape(view), [["text", "See:"], ["code", "x"], ["text", ""]]);
  assert.equal(view.box.value(), pasted);
  assert.equal(saved.get(draftKey(SESSION_ID)), pasted);
  const [, , below] = blockStates(view);
  assert.deepEqual([view.box.at, below.focused, below.range], [2, 1, { start: 0, end: 0 }]);
  draw(view);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-input", "chat-compose-code-1", "chat-compose-input-2"]);
  assert.ok(globalThis.styles.some(([id, k, family]) => id === "chat-compose-input-1" && k === "font_family" && family === "monospace"));
  assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]], "at the start of the empty line below, Up leaves for the block and Down stays the text area's");
});

test("fenced text pasted between lines keeps the text around it, and a fence with no end stays text", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Hi\n~~~ sh\nls\n~~~\nBye\n```\nopen", cx, { start: 16, end: 16 });
  await until(() => view.box.parts.length === 3);
  assert.deepEqual(blockShape(view), [["text", "Hi"], ["code", "ls"], ["text", "Bye\n```\nopen"]]);
  assert.equal(view.box.value(), "Hi\n~~~ sh\nls\n~~~\nBye\n```\nopen");
  assert.deepEqual([view.box.at, blockStates(view)[2].range], [2, { start: 0, end: 0 }]);
});

test("pasted fenced text in a message that starts with ! stays text, because the message runs as a shell command", async () => {
  const { view, cx } = await sessionPane();
  typeIn("!cat <<x\n```\ny\n```", cx);
  await settle();
  assert.deepEqual(blockShape(view), [["text", "!cat <<x\n```\ny\n```"]]);
});

test("a message that starts with ! is a shell command, so three backticks in it open no block", async () => {
  const { view, cx } = await sessionPane();
  typeIn("!ls\n```", cx);
  await settle();
  assert.deepEqual(blockShape(view), [["text", "!ls\n```"]]);
});

test("a letter typed before the block opens goes into the block, and an Enter typed before it opens leaves an open block and sends nothing", async () => {
  const { view, cx } = await sessionPane();
  typeIn("Run:\n```", cx);
  typeOn(globalThis.box, "Run:\n```a", cx);
  await until(() => view.box.parts.length === 3);
  assert.deepEqual(blockShape(view), [["text", "Run:"], ["code", "a"], ["text", ""]]);
  assert.deepEqual(blockStates(view)[1].range, { start: 1, end: 1 });
  view.clearDraft(cx);
  const [first] = blockStates(view);
  typeOn(first, "```", cx);
  pressEnter(cx, {}, first);
  await until(() => view.box.parts.length === 3);
  await settle();
  assert.deepEqual(blockShape(view), [["text", ""], ["code", ""], ["text", ""]]);
  assert.equal(view.box.at, 1);
  assert.deepEqual(inboxOf(), []);
});

test("a block opened at the very start of the box shows no line above it, and Up on its first line leaves the cursor where it is", async () => {
  const { view, cx } = await sessionPane();
  const [text, code] = await opened(view, cx, "```");
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-code-1", "chat-compose-input-2"]);
  typeOn(code, "abc", cx, 2);
  assert.equal(tap(view, "up", cx, code), "list", "the block keeps Up");
  assert.deepEqual([view.box.at, code.range, code.moves, text.focused], [1, { start: 2, end: 2 }, [], 0]);
  assert.deepEqual(globalThis.reported, []);
});

test("in a box with a code block Down on the block's last line goes to the empty line below, Up goes back, and Up on its first line goes to the text above", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  byLine(code);
  typeOn(code, "one\ntwo", cx, 1);
  frame(view, cx);
  assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]], "on the block's first line only Up is the block's");
  assert.equal(tap(view, "down", cx, code), "textarea", "Down above the block's last line moves inside it");
  assert.deepEqual([code.moves, code.range], [["down"], { start: 5, end: 5 }]);
  frame(view, cx);
  assert.deepEqual(blockContexts(), [["chat-compose-box", "AgentChatBlockDown"]], "the key's release told the box the cursor is on the last line");
  assert.equal(tap(view, "down", cx, code), "list");
  assert.deepEqual([view.box.at, below.focused, below.range], [2, 1, { start: 0, end: 0 }]);
  assert.equal(tap(view, "down", cx, below), "textarea", "Down on the last line of the box stays the text area's");
  assert.equal(view.box.at, 2);
  assert.equal(tap(view, "up", cx, below), "list");
  assert.deepEqual([view.box.at, code.range], [1, { start: 7, end: 7 }]);
  assert.equal(tap(view, "up", cx, code), "textarea", "Up below the block's first line moves inside it");
  assert.deepEqual([view.box.at, code.range], [1, { start: 3, end: 3 }]);
  assert.equal(tap(view, "up", cx, code), "list");
  assert.deepEqual([view.box.at, text.range], [0, { start: 4, end: 4 }]);
  assert.equal(tap(view, "up", cx, text), "textarea", "Up on the first line of the box stays the text area's");
  assert.equal(view.box.at, 0);
  assert.deepEqual(globalThis.reported, []);
});

test("with the cursor at the end of the code one Down leaves the block, however long its lines are", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  typeOn(code, `${"x".repeat(400)}\n${"y".repeat(400)}`, cx);
  assert.equal(tap(view, "down", cx, code), "list");
  assert.equal(view.box.at, 2);
  assert.equal(below.focused, 1);
  assert.deepEqual(globalThis.reported, []);
});

test("in a long wrapped text line Up and Down move one row at a time, and leave the text only when the text area has no row left to move to", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(below, "w".repeat(300), cx, 150);
  view.box.onFocus(view.box.parts[2], true);
  below.row = (step) => cursorAt(below, below.range.start + step * 60);
  assert.equal(tap(view, "up", cx, below), "textarea");
  assert.deepEqual([view.box.at, below.range], [2, { start: 90, end: 90 }], "a row above in the same line keeps the cursor in the text");
  below.row = () => {};
  assert.equal(tap(view, "up", cx, below), "textarea");
  assert.deepEqual([view.box.at, code.range], [1, { start: 0, end: 0 }], "the release of an Up the text area could not move leaves for the block");
  typeOn(text, "t".repeat(300), cx, 10);
  view.box.go(0, 10);
  mouseUp(cx);
  text.row = (step) => cursorAt(text, text.range.start + step * 60);
  assert.equal(tap(view, "down", cx, text), "textarea");
  assert.deepEqual([view.box.at, text.range], [0, { start: 70, end: 70 }], "a row below in the same line keeps the cursor in the text");
  text.row = () => {};
  assert.equal(tap(view, "down", cx, text), "textarea");
  assert.equal(view.box.at, 1);
  view.box.go(0, 300);
  mouseUp(cx);
  assert.equal(tap(view, "down", cx, text), "list", "at the end of the text Down leaves at once");
  assert.equal(view.box.at, 1);
  assert.deepEqual(globalThis.reported, []);
});

test("an Up that the text area answers by putting the cursor at the start of a wrapped first line stays in the text, and the next Up leaves at once", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  typeOn(below, "w".repeat(300), cx, 30);
  view.box.onFocus(view.box.parts[2], true);
  mouseUp(cx);
  below.row = () => cursorAt(below, 0);
  assert.equal(tap(view, "up", cx, below), "textarea");
  assert.deepEqual([view.box.at, below.range], [2, { start: 0, end: 0 }]);
  assert.equal(tap(view, "up", cx, below), "list");
  assert.deepEqual([view.box.at, code.range, below.moves], [1, { start: 0, end: 0 }, ["up"]]);
  assert.deepEqual(globalThis.reported, []);
});

test("a held Up whose repeats the text area takes stays in the part when its release finds the cursor moved, and the next Up leaves", async () => {
  const { view, cx } = await sessionPane();
  const [text, code] = await opened(view, cx);
  byLine(code);
  typeOn(code, "one\ntwo\nthree", cx, 13);
  mouseUp(cx);
  frame(view, cx);
  for (let n = 0; n < 4; n += 1) assert.equal(keyPress("up", cx, code), "textarea", "repeats arrive with no release between them");
  keyUp("up", cx, code);
  assert.deepEqual([view.box.at, code.range], [1, { start: 3, end: 3 }]);
  assert.equal(tap(view, "up", cx, code), "list");
  assert.deepEqual([view.box.at, text.range], [0, { start: 4, end: 4 }]);
  assert.deepEqual(globalThis.reported, []);
});

test("a block key pressed after the cursor moved with no event seen still moves the cursor as the text area would, with no error, and the box then declares the keys the cursor's place calls for", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "one\ntwo", cx, 1);
  frame(view, cx);
  assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]]);
  cursorAt(code, 6);
  const notified = cx.notified;
  assert.equal(keyPress("up", cx, code), "list");
  assert.deepEqual([view.box.at, code.range, globalThis.reported], [1, { start: 2, end: 2 }, []], "Up goes to the line above, in the same column");
  assert.ok(cx.notified > notified);
  keyUp("up", cx, code);
  frame(view, cx);
  assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]]);
  cursorAt(code, 7);
  frame(view, cx);
  assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]], "no event, so the box still declares Up");
  assert.equal(keyPress("up", cx, code), "list");
  assert.deepEqual([view.box.at, code.range], [1, { start: 3, end: 3 }], "a column past the end of the line above stops at its end");
  keyUp("up", cx, code);
  typeOn(below, "one two", cx, 0);
  view.box.go(2, 0);
  mouseUp(cx);
  frame(view, cx);
  cursorAt(below, 4);
  assert.equal(keyPress("up", cx, below), "list");
  assert.deepEqual([view.box.at, below.range], [2, { start: 0, end: 0 }], "on the first line of the text, Up goes to its start, as the text area does");
  keyUp("up", cx, below);
  typeOn(text, "ab\n\ncd", cx, 6);
  view.box.go(0, 6);
  mouseUp(cx);
  frame(view, cx);
  cursorAt(text, 5);
  assert.equal(keyPress("down", cx, text), "list");
  assert.deepEqual([view.box.at, text.range], [0, { start: 6, end: 6 }], "on the last line of the text, Down goes to its end");
  keyUp("down", cx, text);
  view.box.go(0, 6);
  mouseUp(cx);
  frame(view, cx);
  cursorAt(text, 1);
  assert.equal(keyPress("down", cx, text), "list");
  assert.deepEqual([view.box.at, text.range], [0, { start: 3, end: 3 }], "an empty line below takes the cursor at its start");
  assert.deepEqual(globalThis.reported, []);
});

test("a box with no code block declares no block keys, so Up and Down stay the text area's", async () => {
  const { view, cx } = await sessionPane();
  typeIn("one\ntwo", cx);
  draw(view);
  assert.deepEqual(blockContexts(), []);
  assert.equal(keyPress("up", cx), "textarea");
  assert.equal(keyPress("down", cx), "textarea");
  assert.ok(everBound.flat().some((b) => b.keystroke === "down" && b.context === "AgentChatBlockDown > Input" && b.action === "agent_chat_block_down"));
  assert.ok(everBound.flat().some((b) => b.keystroke === "up" && b.context === "AgentChatBlockUp > Input" && b.action === "agent_chat_block_up"));
  assert.ok(everBound.flat().some((b) => b.keystroke === "backspace" && b.context === "AgentChatBlockBack > Input" && b.action === "agent_chat_block_back"));
  assert.deepEqual(globalThis.reported, []);
});

test("the key model counts an action that no handler takes, or whose handler hands it on, as an error Herdr reports, with the key lost", async () => {
  const { view, cx } = await sessionPane();
  draw(view);
  everBound.push([{ keystroke: "f13", action: "probe_on", context: "Probe > Input" }, { keystroke: "f14", action: "probe_none", context: "Probe > Input" }]);
  globalThis.styles.push(["chat-compose-box", "key_context", "Probe"]);
  globalThis.handlers.push(["on_action", (_e, cx) => cx.propagate(), "chat-compose-box", "probe_on"]);
  const text = globalThis.box.text;
  assert.equal(keyPress("f13", cx), "lost");
  assert.equal(keyPress("f14", cx), "lost");
  assert.deepEqual(globalThis.reported, ["probe_on", "probe_none"]);
  assert.equal(globalThis.box.text, text);
});

test("no Up, Down or Backspace anywhere in a box with code blocks leaves an action of the mod unhandled", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  byLine(code);
  typeOn(code, "one\ntwo", cx, 0);
  typeOn(below, "end", cx, 0);
  for (const box of [text, code, below]) {
    for (const at of [0, 1, box.text.length]) {
      for (const keystroke of ["up", "down", "backspace"]) {
        if (!view.box.parts.some((part) => part.state === box)) continue;
        view.box.go(view.box.parts.findIndex((part) => part.state === box), Math.min(at, box.text.length));
        mouseUp(cx);
        assert.notEqual(tap(view, keystroke, cx, box), "lost", `${keystroke} at ${at} in ${box.text}`);
      }
    }
  }
  assert.deepEqual(globalThis.reported, []);
});

test("Shift, Option and Command with Up, Down and Backspace, and Undo, stay the text area's in a box whose block takes the plain keys, and a Shift+Up release leaves no part", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  frame(view, cx);
  assert.deepEqual(blockContexts().map(([, context]) => context).sort(), ["AgentChatBlockBack", "AgentChatBlockDown", "AgentChatBlockUp"]);
  for (const keystroke of ["shift-up", "alt-up", "cmd-up", "shift-down", "alt-down", "cmd-down", "shift-backspace", "alt-backspace", "cmd-backspace", "cmd-z", "cmd-shift-z"]) {
    assert.ok(["textarea", "key down"].includes(keyPress(keystroke, cx, code)), keystroke);
  }
  assert.deepEqual([blockShape(view), view.box.at], [[["text", "Run:"], ["code", ""], ["text", ""]], 1]);
  typeOn(below, "w".repeat(300), cx, 90);
  view.box.onFocus(view.box.parts[2], true);
  mouseUp(cx);
  frame(view, cx);
  keyPress("shift-up", cx, below);
  keyUp("shift-up", cx, below);
  assert.equal(view.box.at, 2);
  assert.deepEqual(globalThis.reported, []);
});

test("a Shift+Up or Shift+Down whose Shift is released before the arrow crosses into no other part, where the text area could select and where it could not", async () => {
  const { view, cx } = await sessionPane();
  const [text, , below] = await opened(view, cx);
  typeOn(below, "w".repeat(300), cx, 0);
  for (const [box, at, arrow] of [[below, 90, "up"], [below, 0, "up"], [text, 2, "down"], [text, 4, "down"]]) {
    const part = view.box.parts.findIndex((each) => each.state === box);
    view.box.go(part, at);
    mouseUp(cx);
    frame(view, cx);
    assert.equal(keyPress(`shift-${arrow}`, cx, box), "textarea");
    modifiersUp(cx, box);
    keyUp(arrow, cx, box);
    assert.equal(view.box.at, part, `${arrow} at ${at}`);
  }
  assert.deepEqual(globalThis.reported, []);
});

test("with a code block in the message, the first Up after Cmd or Option with an arrow, Home or End moved the cursor in the line below the block does its work", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  typeOn(code, "one\ntwo", cx, 0);
  typeOn(below, "end of it", cx, 0);
  for (const [away, back] of [["cmd-right", "cmd-left"], ["alt-right", "alt-left"], ["end", "home"]]) {
    const move = (keystroke) => {
      tap(view, keystroke, cx, below);
      if (keystroke.startsWith("cmd-")) modifiersUp(cx, below);
    };
    view.box.go(2, 0);
    mouseUp(cx);
    frame(view, cx);
    assert.deepEqual(blockContexts(), [["chat-compose-field", "AgentChatBlockUp"]], away);
    move(away);
    assert.notEqual(below.range.start, 0, away);
    below.row = () => cursorAt(below, 0);
    assert.equal(tap(view, "up", cx, below), "textarea", `${away}: the text area takes the first Up`);
    assert.deepEqual([view.box.at, below.range], [2, { start: 0, end: 0 }], `${away}: the first Up takes the cursor to the start of the line, as the text area does`);
    below.row = undefined;
    move(away);
    move(back);
    assert.equal(below.range.start, 0, back);
    assert.equal(tap(view, "up", cx, below), "list", `${back}: the box takes the first Up`);
    assert.deepEqual([view.box.at, code.range], [1, { start: 7, end: 7 }], `${back}: the first Up leaves for the block`);
  }
  assert.deepEqual(globalThis.reported, []);
});

test("with a code block in the message, the first Down after Cmd with an arrow, a click, undo, redo or a paste put the cursor on the block's last line leaves the block", async () => {
  const { view, cx } = await sessionPane();
  const [, code] = await opened(view, cx);
  let undone = null;
  code.history = { undo: (cx) => typeOn(code, "one\ntwo", cx, 5), redo: (cx) => typeOn(code, undone, cx, 2) };
  const movers = {
    "cmd-down": () => {
      tap(view, "cmd-down", cx, code);
      modifiersUp(cx, code);
    },
    click: () => {
      cursorAt(code, 5);
      mouseUp(cx);
    },
    undo: () => {
      typeOn(code, "one\ntwo\nthree", cx, 0);
      frame(view, cx);
      tap(view, "cmd-z", cx, code);
      modifiersUp(cx, code);
    },
    redo: () => {
      undone = "on";
      tap(view, "cmd-shift-z", cx, code);
      modifiersUp(cx, code);
    },
    paste: () => {
      code.range = { start: 0, end: 4 };
      code.clipboard = "x";
      tap(view, "cmd-v", cx, code);
      modifiersUp(cx, code);
    },
  };
  for (const [name, move] of Object.entries(movers)) {
    typeOn(code, "one\ntwo", cx, 0);
    view.box.go(1, 0);
    mouseUp(cx);
    frame(view, cx);
    assert.ok(!blockContexts().some(([, context]) => context === "AgentChatBlockDown"), name);
    move();
    assert.equal(tap(view, "down", cx, code), "list", name);
    assert.equal(view.box.at, 2, `${name}: the first Down leaves the block`);
  }
  assert.deepEqual(globalThis.reported, []);
});

test("after undo, redo or a paste in a wrapped line below the block, the first Up the text area cannot move leaves for the block", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  below.history = { undo: (cx) => typeOn(below, "w".repeat(300), cx, 100), redo: (cx) => typeOn(below, "w".repeat(310), cx, 110) };
  const edits = {
    "a paste from the menu": () => {
      below.clipboard = "xyz";
      below.replace(below.clipboard);
      below.handlers.change({}, cx);
    },
    undo: () => {
      tap(view, "cmd-z", cx, below);
      modifiersUp(cx, below);
    },
    redo: () => {
      tap(view, "cmd-shift-z", cx, below);
      modifiersUp(cx, below);
    },
  };
  for (const [name, edit] of Object.entries(edits)) {
    typeOn(below, "w".repeat(300), cx, 150);
    view.box.go(2, 150);
    mouseUp(cx);
    edit();
    assert.notEqual(below.range.start, 150, name);
    below.row = () => {};
    assert.equal(tap(view, "up", cx, below), "textarea", name);
    assert.deepEqual([view.box.at, code.range.start], [1, code.text.length], `${name}: the first Up leaves`);
  }
  assert.deepEqual(globalThis.reported, []);
});

test("a Backspace in a block that is no longer empty but not yet redrawn deletes the character or selection before the cursor and keeps the block", async () => {
  const { view, cx } = await sessionPane();
  const [, code] = await opened(view, cx);
  for (const [typed, range, left, at] of [["ab", null, "a", 1], ["abc", { start: 1, end: 3 }, "a", 1], ["x👍🏽", null, "x", 1], ["ab", { start: 0, end: 0 }, "ab", 0]]) {
    typeOn(code, "", cx);
    frame(view, cx);
    assert.ok(blockContexts().some(([, context]) => context === "AgentChatBlockBack"), typed);
    typeOn(code, typed, cx);
    if (range) code.range = range;
    assert.equal(keyPress("backspace", cx, code), "list", typed);
    assert.deepEqual([blockShape(view), code.range], [[["text", "Run:"], ["code", left], ["text", ""]], { start: at, end: at }], typed);
  }
  frame(view, cx);
  assert.ok(!blockContexts().some(([, context]) => context === "AgentChatBlockBack"), "the block holds text, so Backspace is the text area's again");
  assert.deepEqual(globalThis.reported, []);
});

test("moving between parts keeps the box in typing mode whether the old part's blur comes before or after the new part's focus, and Esc still leaves the box", async () => {
  for (const order of ["blur first", "focus first"]) {
    const { view, cx } = await sessionPane();
    const [, code, below] = await opened(view, cx);
    code.handlers.focus({}, cx);
    keyPress("down", cx, code);
    if (order === "blur first") {
      code.handlers.blur({}, cx);
      below.handlers.focus({}, cx);
    } else {
      below.handlers.focus({}, cx);
      code.handlers.blur({}, cx);
    }
    assert.equal(view.composing, true, order);
    press(view, cx, "p");
    assert.equal(view.panel, null, `${order}: a letter typed next is text, not a chat key`);
    press(view, cx, "escape");
    assert.equal(below.blurred, 1, order);
    below.handlers.blur({}, cx);
    assert.equal(view.composing, false, order);
    press(view, cx, "p");
    assert.ok(view.panel, `${order}: out of the box the letter is a chat key again`);
    await view.close();
  }
});

test("Enter inside a code block adds a line, and Enter on the line below sends the text and the block as Markdown without the empty line", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "npm test", cx);
  draw(view);
  keyPress("enter", cx, code);
  await until(() => code.text === "npm test\n");
  await settle();
  assert.deepEqual(inboxOf(), [], "Enter in a block sends nothing");
  typeOn(code, "npm test\nnpm run lint", cx);
  draw(view);
  keyPress("down", cx, code);
  below.handlers.focus({}, cx);
  draw(view);
  const focused = text.focused;
  keyPress("enter", cx, below);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "Run:\n```\nnpm test\nnpm run lint\n```");
  assert.deepEqual(blockShape(view), [["text", ""]], "the box is one empty text line again");
  assert.deepEqual([code.released, below.released], [true, true]);
  assert.equal(blockStates(view)[0], text);
  assert.equal(text.focused, focused + 1, "the keyboard goes back to the box's text line");
  assert.equal(saved.has(draftKey(SESSION_ID)), false, "an empty box keeps no draft");
});

test("two quick Enters below a block send once and never touch the released text areas", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  typeOn(code, "x", cx);
  pressEnter(cx, {}, below);
  pressEnter(cx, {}, below);
  await until(() => inboxOf().length === 1);
  await settle();
  assert.equal(inboxOf().length, 1);
  assert.deepEqual(globalThis.usedReleased, []);
  assert.equal(below.released, true);
});

test("code that itself holds backtick fences is sent inside a longer fence, intact, with text typed below the block after it", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx, "```");
  typeOn(code, "```js\nconst a = `x`;\n```", cx);
  typeOn(below, "Why?", cx);
  draw(view);
  keyPress("enter", cx, below);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "````\n```js\nconst a = `x`;\n```\n````\nWhy?");
});

test("a raw fence left open in the text above a block is closed before the block, so the block is not swallowed", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "npm test", cx);
  typeOn(text, "~~~~py\nprint(1)", cx);
  draw(view);
  keyPress("enter", cx, below);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "~~~~py\nprint(1)\n~~~~\n```\nnpm test\n```");
});

test("Shift+Enter below a code block adds a line, and Enter on the text above the block sends the whole message", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "x", cx);
  typeOn(below, "after", cx);
  pressEnter(cx, { shift: true }, below);
  await until(() => below.text === "after\n");
  await settle();
  assert.deepEqual(inboxOf(), []);
  cursorAt(text, 4);
  pressEnter(cx, {}, text);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "Run:\n```\nx\n```\nafter\n");
});

test("the draft follows typing in a block and below it, as Markdown", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:\n```\n\n```");
  typeOn(code, "npm test", cx);
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:\n```\nnpm test\n```");
  typeOn(below, "Thanks", cx);
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:\n```\nnpm test\n```\nThanks");
});

test("a pane reopened on a saved draft with a four-backtick fence around a three-backtick one shows it as a code block, holds the exact text, and Enter sends it unchanged", async () => {
  const draft = "Look:\n````md\n```js\nx\n```\n````";
  saved.set(draftKey(SESSION_ID), draft);
  const { view, cx } = await sessionPane();
  assert.deepEqual(blockShape(view), [["text", "Look:"], ["code", "```js\nx\n```"], ["text", ""]]);
  assert.equal(view.box.value(), draft);
  assert.deepEqual([view.box.at, blockStates(view)[2].range], [2, { start: 0, end: 0 }]);
  assert.equal(hasId("chat-compose-hint"), false);
  pressEnter(cx, {}, blockStates(view)[2]);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, draft);
});

test("a saved draft with tilde and indented fences, language names and blank lines around its blocks is sent exactly as saved", async () => {
  const draft = "Intro\n\n~~~ sh\nls\n~~~\n\n  ```py\n  y\n  ```\n\nThanks";
  saved.set(draftKey(SESSION_ID), draft);
  const { view, cx } = await sessionPane();
  assert.deepEqual(blockShape(view), [["text", "Intro\n"], ["code", "ls"], ["text", ""], ["code", "  y"], ["text", "\nThanks"]]);
  assert.equal(view.box.value(), draft);
  draw(view);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-input", "chat-compose-code-1", "chat-compose-input-2", "chat-compose-code-3", "chat-compose-input-4"]);
  pressEnter(cx, {}, blockStates(view)[4]);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, draft);
});

test("a saved draft with a fence that has no end stays text, and Enter in that open fence adds a line", async () => {
  const draft = "Look:\n```py\nx";
  saved.set(draftKey(SESSION_ID), draft);
  const { view, cx } = await sessionPane();
  assert.deepEqual(blockShape(view), [["text", draft]]);
  pressEnter(cx, {}, blockStates(view)[0]);
  await settle();
  assert.deepEqual(inboxOf(), []);
});

test("Clear empties a box opened on a draft with a block, and the hint comes back", async () => {
  saved.set(draftKey(SESSION_ID), "```\nx\n```");
  const { view, cx } = await sessionPane();
  const [first, code, below] = blockStates(view);
  draw(view);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-code-1", "chat-compose-input-2"], "a draft that starts with a block shows no line above it");
  boxKeyDown("cmd-shift-backspace", cx);
  draw(view);
  assert.deepEqual(blockShape(view), [["text", ""]]);
  assert.deepEqual([first.released, code.released, below.released], [false, true, true]);
  assert.equal(hasId("chat-compose-hint"), true);
  assert.equal(saved.has(draftKey(SESSION_ID)), false);
});

test("Backspace in an empty code block removes it and leaves the cursor at the end of the text above, with the draft back to that text", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  const focused = text.focused;
  assert.equal(keyPress("backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", "Run:"]]);
  assert.deepEqual([code.released, below.released], [true, true]);
  assert.deepEqual([view.box.at, text.range, text.focused], [0, { start: 4, end: 4 }, focused + 1]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:");
  draw(view);
  assert.deepEqual(blockContexts(), []);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-input"]);
});

test("Backspace in an empty block joins the text above and below it, and a block at the very start leaves the cursor at the start of the text below", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  typeOn(below, "Thanks", cx);
  draw(view);
  assert.equal(keyPress("backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", "Run:\nThanks"]]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:\nThanks");
  view.clearDraft(cx);
  const [first] = blockStates(view);
  typeOn(first, "```", cx);
  await until(() => view.box.parts.length === 3);
  const [, start, after] = blockStates(view);
  typeOn(after, "after", cx);
  draw(view);
  assert.equal(keyPress("backspace", cx, start), "list");
  assert.deepEqual(blockShape(view), [["text", "after"]]);
  assert.deepEqual(first.range, { start: 0, end: 0 });
});

test("Backspace in an empty block with empty text on both sides leaves one empty text line with the cursor in it and no draft", async () => {
  const { view, cx } = await sessionPane();
  const [first, code, below] = await opened(view, cx, "```");
  assert.equal(keyPress("backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", ""]]);
  assert.equal(view.box.value(), "");
  assert.deepEqual([first.released, code.released, below.released], [false, true, true]);
  assert.deepEqual([view.box.at, first.range], [0, { start: 0, end: 0 }]);
  assert.equal(saved.has(draftKey(SESSION_ID)), false);
  draw(view);
  assert.equal(hasId("chat-compose-hint"), true);
});

test("the command list opens again when Backspace in an empty block leaves only a slash command in the box", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx, "```");
  typeOn(below, "/he", cx);
  assert.equal(listText(view), null);
  assert.equal(keyPress("backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", "/he"]]);
  assert.notEqual(listText(view), null, "the slash command is at the start of the box again");
});

test("an Enter that arrives while pasted fenced text is cut into blocks sends nothing and leaves the exact pasted text", async () => {
  const { view, cx } = await sessionPane();
  const [first] = blockStates(view);
  const pasted = "See:\n```js\nx\n```";
  typeIn(pasted, cx);
  pressEnter(cx, {}, first);
  await until(() => view.box.parts.length === 3);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual(globalThis.usedReleased, []);
  assert.deepEqual(blockShape(view), [["text", "See:"], ["code", "x"], ["text", ""]]);
  assert.equal(view.box.value(), pasted);
  assert.equal(saved.get(draftKey(SESSION_ID)), pasted);
});

test("an Enter that arrives while an empty block is dropped sends nothing, touches no released text area, and leaves the exact text", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  pressEnter(cx, {}, below);
  pressEnter(cx, {}, text);
  assert.equal(keyPress("backspace", cx, code), "list");
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual(globalThis.usedReleased, []);
  assert.deepEqual(blockShape(view), [["text", "Run:"]]);
  assert.deepEqual(text.range, { start: 4, end: 4 });
  assert.equal(saved.get(draftKey(SESSION_ID)), "Run:");
});

test("a ! typed before text with a block after it turns the box back into plain text with every fence shown, before an Enter can send it", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "ls", cx);
  text.handlers.focus({}, cx);
  typeOn(text, "!Run:", cx, 1);
  pressEnter(cx, {}, text);
  await until(() => view.box.parts.length === 1);
  await settle();
  assert.deepEqual(inboxOf(), [], "the Enter that came before the box turned plain sends nothing");
  assert.deepEqual(globalThis.usedReleased, []);
  assert.deepEqual(blockShape(view), [["text", "!Run:\n```\nls\n```"]]);
  assert.deepEqual([code.released, below.released, text.range], [true, true, { start: 1, end: 1 }]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "!Run:\n```\nls\n```");
  draw(view);
  assert.deepEqual(blockContexts(), []);
  assert.deepEqual(kidsOf("chat-compose-box"), ["chat-compose-input"]);
  pressEnter(cx, {}, text);
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).command], ["bang", "Run:\n```\nls\n```"], "the shell gets exactly the text shown");
});

const shellBox = async (view, cx) => {
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "ls", cx);
  typeOn(below, "Thanks", cx);
  return [text, code, below];
};
const isPlainShell = (view) => {
  assert.deepEqual(inboxOf(), [], "nothing goes out while the box shows blocks");
  assert.deepEqual(blockShape(view), [["text", "!Run:\n```\nls\n```\nThanks"]]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "!Run:\n```\nls\n```\nThanks");
};
const sentToShell = async () => {
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).cmd, inboxCommand(inboxOf()[0]).command], ["bang", "Run:\n```\nls\n```\nThanks"]);
};

test("an Enter in the text below a block, waiting when a ! is typed at the front, sends nothing and turns the box into plain text, and the next Enter goes to the shell", async () => {
  const { view, cx } = await sessionPane();
  const [text, , below] = await shellBox(view, cx);
  below.handlers.focus({}, cx);
  pressEnter(cx, {}, below);
  typeOn(text, "!Run:", cx, 1);
  await until(() => view.box.parts.length === 1);
  await settle();
  isPlainShell(view);
  pressEnter(cx, {}, text);
  await sentToShell();
});

test("the Send button clicked after a ! is typed in front of a block, before the box turns plain, sends nothing and turns the box into plain text", async () => {
  const { view, cx } = await sessionPane();
  const [text] = await shellBox(view, cx);
  draw(view);
  typeOn(text, "!Run:", cx, 1);
  clickOn("chat-compose-send", cx);
  assert.equal(view.box.parts.length, 1, "the click turns the box plain itself");
  await settle();
  isPlainShell(view);
  draw(view);
  clickOn("chat-compose-send", cx);
  await sentToShell();
});

test("a send that waits on the command list read, and runs after a ! comes to the front of a box with blocks, sends nothing and turns the box into plain text", async () => {
  const { view, cx } = await sessionPane();
  const [text, , below] = await shellBox(view, cx);
  let finish;
  view.commands = null;
  view.diskRead = new Promise((resolve) => (finish = resolve));
  clickOn("chat-compose-send", cx);
  await settle();
  assert.deepEqual([inboxOf(), view.box.parts.length], [[], 3], "the send waits on the read");
  finish();
  for (let i = 0; i < 5; i += 1) await null;
  typeOn(text, "!Run:", cx, 1);
  assert.equal(view.box.parts.length, 3, "the box is still drawn as blocks when the waiting send runs");
  await until(() => view.box.parts.length === 1);
  await settle();
  isPlainShell(view);
  assert.equal(below.released, true);
});

const readHeld = (view) => {
  let finish;
  view.commands = null;
  view.diskRead = new Promise((resolve) => (finish = resolve));
  return () => finish();
};

test("a send that waits on the command list read sends nothing when the text changes before the read ends, leaves the draft as typed, and the next Enter sends the new text", async () => {
  const { view, cx } = await sessionPane();
  const finish = readHeld(view);
  typeIn("Hello", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), [], "the send waits on the read");
  typeIn("Hello there", cx);
  finish();
  await settle();
  assert.deepEqual(inboxOf(), [], "the waiting send belongs to the text it was asked for");
  assert.deepEqual([view.box.value(), saved.get(draftKey(SESSION_ID)), blockShape(view)], ["Hello there", "Hello there", [["text", "Hello there"]]]);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "Hello there");
});

test("a send that waits on the command list read sends nothing when the code in a block changes before the read ends, and the next send sends the new code", async () => {
  const { view, cx } = await sessionPane();
  const [, code] = await opened(view, cx);
  typeOn(code, "ls", cx);
  const finish = readHeld(view);
  draw(view);
  clickOn("chat-compose-send", cx);
  await settle();
  assert.deepEqual(inboxOf(), [], "the send waits on the read");
  typeOn(code, "ls -la", cx);
  finish();
  await settle();
  assert.deepEqual(inboxOf(), [], "the waiting send belongs to the code it was asked for");
  assert.deepEqual([view.box.value(), blockShape(view)], ["Run:\n```\nls -la\n```", [["text", "Run:"], ["code", "ls -la"], ["text", ""]]]);
  draw(view);
  clickOn("chat-compose-send", cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "Run:\n```\nls -la\n```");
});

test("two sends that wait on the command list read with different text send only the second text, once", async () => {
  const { view, cx } = await sessionPane();
  const finish = readHeld(view);
  typeIn("Hello", cx);
  pressEnter(cx);
  typeIn("Hello there", cx);
  pressEnter(cx);
  await settle();
  assert.deepEqual(inboxOf(), [], "both sends wait on the read");
  finish();
  await until(() => inboxOf().length === 1);
  await settle();
  assert.deepEqual(inboxOf().map((item) => inboxCommand(item).text), ["Hello there"]);
});

test("a send that waits on the command list read sends nothing when the attachments change before the read ends, and keeps the text and the new attachments", async () => {
  const { view, cx } = await sessionPane();
  const finish = readHeld(view);
  view.setFiles(["/work/a.md"]);
  typeIn("Look", cx);
  pressEnter(cx);
  await settle();
  view.setFiles(["/work/a.md", "/work/b.md"]);
  finish();
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual([view.box.value(), view.files, storedFiles()], ["Look", ["/work/a.md", "/work/b.md"], ["/work/a.md", "/work/b.md"]]);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).text, inboxCommand(inboxOf()[0]).paths], ["Look", ["/work/a.md", "/work/b.md"]]);
});

test("a send that waits on the command list read sends the message when the attachments are set again with the same files", async () => {
  const { view, cx } = await sessionPane();
  const finish = readHeld(view);
  view.setFiles(["/work/a.md"]);
  typeIn("Look", cx);
  pressEnter(cx);
  await settle();
  view.setFiles(["/work/a.md"]);
  finish();
  await until(() => inboxOf().length === 1);
  assert.deepEqual([inboxCommand(inboxOf()[0]).text, inboxCommand(inboxOf()[0]).paths], ["Look", ["/work/a.md"]]);
});

test("a send that waits on the command list read, when a ! typed at the front turns the box into plain text before the read ends, sends nothing, and only the next send goes to the shell", async () => {
  const { view, cx } = await sessionPane();
  const [text] = await shellBox(view, cx);
  const finish = readHeld(view);
  clickOn("chat-compose-send", cx);
  await settle();
  typeOn(text, "!Run:", cx, 1);
  await until(() => view.box.parts.length === 1);
  finish();
  await settle();
  isPlainShell(view);
  draw(view);
  clickOn("chat-compose-send", cx);
  await sentToShell();
});

test("text typed between two Enters that arrive while pasted fenced text is cut into blocks stays in the box, and nothing is sent", async () => {
  const { view, cx } = await sessionPane();
  const [first] = blockStates(view);
  const pasted = "See:\n```js\nx\n```";
  typeIn(pasted, cx);
  pressEnter(cx, {}, first);
  typeOn(first, `${pasted}\ny`, cx);
  pressEnter(cx, {}, first);
  await until(() => view.box.parts.length === 3);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual(blockShape(view), [["text", "See:"], ["code", "x"], ["text", "y"]]);
  assert.equal(view.box.value(), `${pasted}\ny`);
  assert.equal(saved.get(draftKey(SESSION_ID)), `${pasted}\ny`);
});

test("two Enters that arrive while pasted fenced text is cut into blocks send nothing and leave the value and the draft exactly as pasted", async () => {
  const { view, cx } = await sessionPane();
  const [first] = blockStates(view);
  const pasted = "See:\n```js\nx\n```";
  typeIn(pasted, cx);
  pressEnter(cx, {}, first);
  pressEnter(cx, {}, first);
  await until(() => view.box.parts.length === 3);
  await settle();
  assert.deepEqual(inboxOf(), []);
  assert.deepEqual(blockShape(view), [["text", "See:"], ["code", "x"], ["text", ""]]);
  assert.equal(view.box.value(), pasted);
  assert.equal(saved.get(draftKey(SESSION_ID)), pasted);
});

test("plain text after a list item whose fence was never closed sends on Enter, and three backticks on a later line open a block", async () => {
  const { view, cx } = await sessionPane();
  typeIn("- ```\n  code\nprose", cx);
  pressEnter(cx);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, "- ```\n  code\nprose");
  typeIn("- ```\n  code\nprose\n```", cx);
  await until(() => view.box.parts.length === 3);
  assert.deepEqual(blockShape(view), [["text", "- ```\n  code\nprose"], ["code", ""], ["text", ""]]);
});

test("pasted text that starts with ! in the line above a block turns the box back into plain text", async () => {
  const { view, cx } = await sessionPane();
  const [text, code] = await opened(view, cx, "```");
  typeOn(code, "y", cx);
  text.handlers.focus({}, cx);
  typeOn(text, "!cat <<x", cx);
  await until(() => view.box.parts.length === 1);
  assert.deepEqual(blockShape(view), [["text", "!cat <<x\n```\ny\n```"]]);
  assert.deepEqual(text.range, { start: 8, end: 8 });
});

test("Backspace in an empty first block that brings a ! line to the front turns the box back into plain text with the cursor at its start", async () => {
  const draft = "```\n\n```\n!ls\n```\ny\n```";
  saved.set(draftKey(SESSION_ID), draft);
  const { view, cx } = await sessionPane();
  assert.deepEqual(blockShape(view), [["text", ""], ["code", ""], ["text", "!ls"], ["code", "y"], ["text", ""]]);
  const [first, code] = blockStates(view);
  view.box.go(1, 0);
  draw(view);
  assert.equal(keyPress("backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", "!ls\n```\ny\n```"]]);
  assert.deepEqual([view.box.at, first.range], [0, { start: 0, end: 0 }]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "!ls\n```\ny\n```");
  assert.equal(first.released, false);
});

test("a message that starts with ! put back in a box that holds a block shows as plain text", async () => {
  const { view, cx } = await sessionPane();
  const [, code, below] = await opened(view, cx);
  view.setDraft("!echo\n```\ny\n```");
  assert.deepEqual(blockShape(view), [["text", "!echo\n```\ny\n```"]]);
  assert.deepEqual([code.released, below.released], [true, true]);
  assert.equal(saved.get(draftKey(SESSION_ID)), "!echo\n```\ny\n```");
});

test("a saved draft with CRLF line endings shows its fenced block as a code block and is sent exactly as saved", async () => {
  const draft = "Look:\r\n```sh\r\nls\r\n```\r\nThanks";
  saved.set(draftKey(SESSION_ID), draft);
  const { view, cx } = await sessionPane();
  assert.deepEqual(blockShape(view), [["text", "Look:\r"], ["code", "ls\r"], ["text", "Thanks"]]);
  pressEnter(cx, {}, blockStates(view)[2]);
  await until(() => inboxOf().length === 1);
  assert.equal(inboxCommand(inboxOf()[0]).text, draft);
});

test("a fence on a list item's line stays text when pasted, and a later block is still drawn", async () => {
  const { view, cx } = await sessionPane();
  const pasted = "1. ```\n   code\n   ```\ntext\n\n```\nx\n```";
  typeIn(pasted, cx);
  await until(() => view.box.parts.length === 3);
  assert.deepEqual(blockShape(view), [["text", "1. ```\n   code\n   ```\ntext\n"], ["code", "x"], ["text", ""]]);
  assert.equal(view.box.value(), pasted);
});

test("Backspace in a block that holds code, or in the text around a block, reaches the text area, which deletes the selection or the character before the cursor, and only a block that was already empty is removed", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx);
  typeOn(code, "a😀b", cx, 3);
  typeOn(below, "end", cx, 1);
  view.box.go(0, 4);
  mouseUp(cx);
  assert.equal(tap(view, "backspace", cx, text), "textarea");
  assert.equal(text.text, "Run");
  view.box.go(2, 1);
  mouseUp(cx);
  assert.equal(tap(view, "backspace", cx, below), "textarea");
  assert.equal(below.text, "nd");
  view.box.go(1, 3);
  mouseUp(cx);
  assert.equal(tap(view, "backspace", cx, code), "textarea");
  assert.deepEqual([code.text, code.range], ["ab", { start: 1, end: 1 }], "the emoji goes whole");
  code.range = { start: 0, end: 2 };
  mouseUp(cx);
  assert.equal(tap(view, "backspace", cx, code), "textarea");
  assert.deepEqual(blockShape(view), [["text", "Run"], ["code", ""], ["text", "nd"]], "emptying a block keeps it");
  assert.equal(tap(view, "backspace", cx, code), "list");
  assert.deepEqual(blockShape(view), [["text", "Run\nnd"]]);
  assert.deepEqual(globalThis.reported, []);
});

test("with a code block in the box the hint stays hidden, Clear from inside the block empties the box and gives the keyboard back to it, and no command list opens", async () => {
  const { view, cx } = await sessionPane();
  const [text, code, below] = await opened(view, cx, "```");
  assert.equal(hasId("chat-compose-hint"), false, "an empty block is not an empty box");
  typeOn(below, "/he", cx);
  draw(view);
  assert.equal(listText(view), null, "a slash below a block is not a command");
  code.handlers.focus({}, cx);
  const focused = text.focused;
  boxKeyDown("cmd-shift-backspace", cx);
  draw(view);
  assert.deepEqual(blockShape(view), [["text", ""]]);
  assert.deepEqual([code.released, below.released], [true, true]);
  assert.equal(text.focused, focused + 1);
  assert.equal(hasId("chat-compose-hint"), true);
  assert.deepEqual(blockContexts(), []);
  assert.equal(saved.has(draftKey(SESSION_ID)), false);
});

test("closing the session panel gives the keyboard back to the code block it was opened from", async () => {
  const { view, cx } = await sessionPane();
  const [, code] = await opened(view, cx);
  code.handlers.focus({}, cx);
  clickOn("chat-compose-session", cx);
  assert.ok(view.panel);
  code.handlers.blur({}, cx);
  const focused = code.focused;
  press(view, cx, "escape");
  assert.equal(view.panel, null);
  assert.equal(code.focused, focused + 1);
});

test("attached files go out on their own line after a message that ends in a code block, and the pending bubble shows them so", async () => {
  const { view, cx } = await sessionPane();
  view.setFiles(["/work/a.md"]);
  const [, code, below] = await opened(view, cx);
  typeOn(code, "x", cx);
  keyPress("enter", cx, below);
  await until(() => inboxOf().length === 1);
  const sent = inboxCommand(inboxOf()[0]);
  assert.deepEqual([sent.text, sent.paths], ["Run:\n```\nx\n```", ["/work/a.md"]]);
  assert.deepEqual(pendingRows(view), [["Run:\n```\nx\n```\n/work/a.md", "sending"]]);
});

test("messages held in a starting chat come back in the box as blocks after a block typed there, with the exact Markdown of both", async () => {
  chatMachine();
  const hc = globalThis.host.hc;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  globalThis.host.hc = async (args) => (args[0] === "run" ? gate.then(() => ({ code: 1, stdout: "", stderr: "no room" })) : hc(args));
  const split = await launchFrom({ space: "s1", tab: "tab1", pane: "p1", terminal: "t1" });
  const { view, cx } = await open(split.props);
  await until(() => view.chat.starting);
  typeIn("first\n````\n```\n````", cx);
  await until(() => view.box.parts.length === 3);
  pressEnter(cx, {}, blockStates(view)[2]);
  await until(() => view.box.parts.length === 1);
  typeOn(blockStates(view)[0], "Run:\n```", cx);
  await until(() => view.box.parts.length === 3);
  const [, code] = blockStates(view);
  typeOn(code, "npm test", cx);
  release();
  await until(() => view.chat.failure);
  await settle();
  assert.deepEqual(blockShape(view), [["text", "first"], ["code", "```"], ["text", "\nRun:"], ["code", "npm test"], ["text", ""]]);
  assert.equal(view.box.value(), "first\n````\n```\n````\n\nRun:\n```\nnpm test\n```");
});

test("unsent messages put back by Resume come after nothing lost from a box that holds a block, drawn as blocks with the exact Markdown of both", async () => {
  const { view, cx, calls } = await sessionPane({ patch: { cwd: RESUME_CWD, session_id: SESSION_ID } });
  hostAppend(SESSION_ID, [exitOf("stopped", [UNSENT_ITEM])], { ended: { at: 1, code: 0, reason: "stopped", unsent: [UNSENT_ITEM] } });
  await view.source.tick();
  await until(() => view.chat.end);
  const [, code] = await opened(view, cx);
  typeOn(code, "```\nnested\n```", cx);
  resuming(calls);
  draw(view);
  clickOn("chat-resume", cx);
  await until(() => view.chat.attached && !view.chat.end);
  assert.deepEqual(blockShape(view), [["text", "Then run the tests.\n\nRun:"], ["code", "```\nnested\n```"], ["text", ""]]);
  assert.equal(view.box.value(), "Then run the tests.\n\nRun:\n````\n```\nnested\n```\n````");
});
