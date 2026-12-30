import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, readFileSync } from "node:fs";

const element = `const record = globalThis.chatRecord = globalThis.chatRecord ?? { calls: [] };
const el = (kind, ...arg) => {
  const node = { kind, args: arg, ids: [], kids: [], calls: [] };
  record.calls.push([kind, ...arg]);
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      record.calls.push([name, ...a]);
      t.calls.push([name, ...a]);
      if (name === "id") t.ids.push(a[0]);
      if (name === "child") t.kids.push(a[0]);
      if (name === "children") t.kids.push(...(Array.isArray(a[0]) ? a[0] : [a[0]]));
      if (name === "when") return a[0] ? a[1](e) : e;
      if (name === "hover") a[0](el("style"));
      return e;
    };
  } });
  return e;
};`;
const herdr = ["agents", "appHome", "checking", "closeOverlay", "exec", "focused", "hc", "home", "layout", "machines", "nextCommand", "notify", "openOverlay", "panes", "pickFiles", "playSound", "props", "readTextFile", "run", "setShared", "settings", "shared", "spaces", "terminals", "theme", "watchFolder", "window", "writeTextFile"];
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el("div"); export const svg = (path) => el("svg", path); export const image = (path) => el("image", path);`,
  "gpui-base": `${element} export const v_flex = () => el("v_flex"); export const h_flex = () => el("h_flex");
    export const Input = { new: (state) => el("Input", state) };
    export const InputState = { new: (options) => globalThis.host.state(options) };
    export const Textarea = { new: (state) => el("Textarea", state) };
    export const TextareaState = { new: (options) => globalThis.host.state(options) };
    export const ScrollHandle = { new: () => ({ offset: () => ({ x: 0, y: 0 }), viewport_size: () => ({ width: 0, height: 0 }), content_size: () => ({ width: 0, height: 0 }), scroll_to_item() {} }) };
    export const Scrollbar = { vertical: (name) => el("Scrollbar", name) };
    export const TextView = { markdown: (id, text) => el("markdown", id, text) };`,
  herdr: herdr.map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
  websocket: `export const WebSocket = { connect: (...a) => (globalThis.host?.connect ? globalThis.host.connect(...a) : Promise.reject(new Error("no socket in this test"))) };`,
  "fs/promises": `export * from "node:fs/promises"; export const exists = async () => false;`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.chatRecord = { calls: [] };
const { default: AgentChat } = await import("../mods/agent-chat/main.js");
const { freshState } = await import("../mods/agent-chat/card.js");
const { freshApproval } = await import("../mods/agent-chat/approval.js");
const { cardOf } = await import("../mods/agent-chat/requests.js");
const { FIT } = await import("../mods/agent-chat/viewer.js");
const { codeFence, palette } = await import("../mods/agent-chat/panel.js");

const COLORS = ["background", "foreground", "muted", "dim", "accent", "border", "surface", "raised", "selection", "selected", "hover", "working", "blocked", "ansi2"];
const fullTheme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i).padStart(6, "0")}`]));
const now = Date.now();

function state(options) {
  return { options, text: options?.value ?? "", on() { return true; }, value() { return this.text; }, set_value(text) { this.text = text; }, selected_range: () => ({ start: 0, end: 0 }), set_auto_grow() {}, focus() {}, blur() {} };
}

let host;
function reset(fields = {}) {
  globalThis.chatRecord.calls = [];
  host = {
    appHome: () => "/nowhere/herdr-app",
    checking: () => true,
    home: () => "/nowhere",
    layout: () => null,
    panes: () => [{ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }],
    props: () => ({ session: "0d6f4b8a-7c11-4c3a-9e21-5f0c2b9d4e10", machine: null, pane: "chat1" }),
    settings: () => ({ zoom: 1 }),
    shared: () => null,
    spaces: () => [],
    terminals: () => [{ address: "t1", state: "live", agent: "claude-code" }],
    theme: () => fullTheme,
    window: () => ({ visible: true }),
    focused: () => null,
    state,
    ...fields,
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function context() {
  return { notify() {}, spawn() {}, sleep: async () => {}, focus_handle: () => ({ focused: false, focus() {}, is_focused() { return this.focused; } }), timer: { every() {} }, bind_keys: () => 0 };
}

const question = (extra = {}) => ({ question: "Which one?", header: "Pick", options: [{ label: "A", description: "First", preview: "a" }, { label: "B" }], ...extra });
const ask = (id, questions) => cardOf({ request_id: id, type: "question", tool_name: "AskUserQuestion", input: { questions } });
const approval = (extra = {}) => cardOf({ request_id: "toolu_p", type: "permission", tool_name: "Bash", input: { command: "ls" }, suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls" }], behavior: "allow", destination: "localSettings" }], ...extra });

function items() {
  return [
    { id: "u1", kind: "prompt", display: "expanded", summary: "Go", detail: "Look at ![shot](/a.png)", images: ["/b.png"], output: { text: "out", error: "err" }, pending: { state: "queued", why: null, missing: null, paused: false }, timestamp: new Date(now).toISOString() },
    { id: "a1", kind: "reply", display: "expanded", summary: "Done", detail: "Here" },
    { id: "e1", kind: "error", display: "expanded", summary: "Bad", detail: "Broke" },
    { id: "k1", kind: "thinking", display: "folded", summary: "Think", detail: "Hmm", status: "done" },
    { id: "b1", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls", description: "List" }, result: "a\nb", status: "error", images: ["/d.png"] },
    { id: "r1", kind: "tool", display: "folded", name: "Bash", summary: "Bash: run", input: { command: "sleep 1" }, status: "running" },
    { id: "h1", kind: "hook", display: "folded", summary: "Hook", event: "Stop", name: "Stop", type: "command", exitCode: 0, output: "ok" },
    { id: "g1", kind: "agent", display: "folded", summary: "Agent", detail: "Draft", transcript: [{ id: "g1a", kind: "reply", display: "expanded", summary: "Inner", detail: "Inner reply" }] },
    { id: "q1", kind: "question", display: "expanded", status: "answered", summary: "Asked", questions: [question()], answers: { "Which one?": "A" }, annotations: { "Which one?": { notes: "Note", preview: "pre" } }, attached: [] },
    { id: "q2", kind: "question", display: "expanded", status: "declined", summary: "Asked", questions: [question({ header: "" })], result: "the user said:\nno" },
  ];
}

function feed(turns, crew = [], lead = { woke: now - 5000, last: now, tokens: 1200 }) {
  return { ready: true, version: 1, turns: () => turns, agents: () => crew, lead: () => lead, files: { main: "/nowhere/s.jsonl" } };
}

const crew = () => [
  { agentId: "x1", type: "plugin:writer", description: "Draft", doing: "Typing", status: "running", started: now - 4000, last: now, tokens: 1500, depth: 2 },
  { agentId: "x2", type: "checker", description: "Check", status: "error", started: now - 9000, last: now - 1000, tokens: 20, depth: 1 },
];

const previews = (shown = (path) => `previews/${path.slice(1)}`, size = () => ({ width: 4000, height: 3000 })) => ({ shown, size, serve: async () => {} });

function open(setup = {}) {
  const view = new AgentChat();
  const cx = context();
  view.init(host.props(), cx);
  view.chat = { ...view.chat, attached: true, hostState: "running" };
  view.feed = setup.feed ?? feed([{ prompt: items()[0], items: items() }], crew());
  view.state = { ...view.state, open: new Map(items().map((item) => [item.id, "all"])), raw: new Set() };
  view.previews = setup.previews ?? previews();
  view.files = setup.files ?? ["/a.png", "/notes.txt"];
  view.cards = setup.cards ?? [ask("toolu_1", [question()]), ask("toolu_2", [question(), question({ question: "Second?", header: undefined, multiSelect: true })]), approval()];
  view.answers = setup.answers ?? new Map([["toolu_1", { tab: 0, cursor: 0, picks: [[0]], texts: ["Mine"], sending: false, note: "Card note" }], ["toolu_2", { tab: 2, cursor: 0, picks: [[0], []], texts: ["", ""], sending: false }], ["toolu_p", { ...freshApproval(), note: "Approval note" }]]);
  view.compose = { ...view.compose, note: "A note" };
  view.box.set_value(setup.text ?? "");
  view.viewer = setup.viewer === undefined ? "/a.png" : setup.viewer;
  view.viewBox = setup.viewBox === undefined ? { width: 400, height: 300 } : setup.viewBox;
  view.view = setup.zoomed ? { ...FIT, zoomed: true } : FIT;
  Object.assign(view, setup.extra ?? {});
  return { view, cx };
}

function render(setup) {
  const { view } = open(setup);
  globalThis.chatRecord.calls = [];
  view.render();
  return view;
}

const bad = (value) => value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value));
const badCalls = () => globalThis.chatRecord.calls.filter(([name, ...args]) => name !== "when" && args.some(bad));
const called = (name) => globalThis.chatRecord.calls.some(([n]) => n === name);
const childTexts = () => globalThis.chatRecord.calls.flatMap(([name, arg, text]) => (name === "child" && typeof arg === "string" ? [arg] : name === "markdown" ? [text] : []));

test("the full panel renders every part with no null value, so the null cases below reach the same calls", () => {
  render({ zoomed: true, text: "/", extra: { typing: { id: "toolu_1", q: 0 } } });
  for (const name of ["markdown", "image", "svg", "Input", "Textarea", "Scrollbar", "frames", "tooltip", "bg", "border_color", "text_color", "pl", "w", "h", "left", "top"]) assert.ok(called(name), name);
  const texts = childTexts();
  for (const text of ["Claude asks", "Claude asks 2 questions", "Claude asks to use Bash", "Send answer", "No answer", "A note"]) assert.ok(texts.some((t) => t.includes(text)), `${text} in ${JSON.stringify(texts)}`);
  assert.deepEqual(badCalls(), []);
});

test("the panel passes no null value when every Herdr read returns null", () => {
  reset({ theme: () => null, settings: () => null, terminals: () => null, panes: () => null, shared: () => null, window: () => null, spaces: () => null });
  render({ zoomed: true });
  assert.ok(called("bg"));
  assert.deepEqual(badCalls(), []);
});

test("the panel passes no null value when Herdr's reads hold null or missing fields", () => {
  const cases = [
    { theme: () => ({}), settings: () => ({}) },
    { theme: () => Object.fromEntries(COLORS.map((key) => [key, null])), settings: () => ({ zoom: null }) },
    { theme: () => ({ background: 3, foreground: "red" }), settings: () => ({ zoom: 0 }), shared: () => ({ at: null }) },
  ];
  for (const fields of cases) {
    reset(fields);
    render({ zoomed: true });
    assert.deepEqual(badCalls(), [], JSON.stringify(Object.keys(fields)));
  }
});

test("the panel passes no null value when the feed's turns, items and crew hold null or missing fields", () => {
  const blank = (item) => Object.fromEntries(Object.entries(item).map(([key, value]) => [key, ["id", "kind", "display"].includes(key) ? value : null]));
  const shapes = [
    feed(null, null, null),
    feed([null, { prompt: null, items: null }, { items: [null, ...items().map(blank)] }], [null, { agentId: null, status: "running", depth: null, type: null, description: null, doing: null, tokens: null, started: null }], { woke: null, last: null, tokens: null }),
    feed([{ prompt: { timestamp: null, summary: null }, items: items().map((item) => ({ ...item, summary: undefined, detail: undefined, status: undefined })) }], [{ agentId: "y", status: "done", last: now, depth: undefined }]),
    feed([{ items: [{ id: "q", kind: "question", display: "expanded", status: "open", questions: [{ question: null, header: null, options: null }] }, { id: "q3", kind: "question", display: "expanded", status: "answered", questions: null }] }]),
    feed([{ items: [{ id: "z", kind: "tool", display: "folded", input: { command: null }, result: null, output: null }, { id: "p", kind: "prompt", display: "expanded", detail: null, images: [null], output: { text: null, error: null }, pending: { state: null } }] }]),
  ];
  for (const shape of shapes) {
    const { view } = open({ feed: shape });
    view.state = { ...view.state, open: new Map(["z", "p", "q", "q3", ...items().map((item) => item.id)].map((id) => [id, "all"])) };
    globalThis.chatRecord.calls = [];
    view.render();
    assert.deepEqual(badCalls(), []);
  }
});

const descendants = (node) => [node, ...node.kids.filter((kid) => Array.isArray(kid?.kids)).flatMap(descendants)];

test("each prompt renders in a you block of its own, each expanded reply in a reply block, and a folded row in neither", () => {
  const view = render({ cards: [] });
  const nodes = descendants(view.render());
  const byId = new Map(nodes.flatMap((node) => node.ids.map((id) => [id, node])));
  const ids = [...byId.keys()];
  const prompts = view.list.filter((row) => row.item.kind === "prompt");
  const replies = view.list.filter((row) => row.item.kind === "reply" && row.item.display === "expanded");
  const folds = view.list.filter((row) => row.item.display !== "expanded");
  assert.ok(prompts.length > 0 && folds.length > 0);
  assert.ok(replies.some((row) => row.depth === 0) && replies.some((row) => row.depth > 0), "a top reply and a sub-agent's reply both render");
  assert.deepEqual(ids.filter((id) => id.startsWith("you-")).sort(), prompts.map((row) => `you-${row.key}`).sort());
  assert.deepEqual(ids.filter((id) => id.startsWith("reply-")).sort(), replies.map((row) => `reply-${row.key}`).sort());
  for (const row of [...prompts, ...replies]) {
    const block = byId.get(`${row.item.kind === "prompt" ? "you" : "reply"}-${row.key}`);
    assert.ok(descendants(byId.get(`row-${row.key}`)).includes(block), `${row.key} sits in its own row`);
    assert.ok(descendants(block).some((node) => node.kind === "markdown"), `${row.key} holds its text`);
  }
  for (const row of folds) assert.ok(!descendants(byId.get(`row-${row.key}`)).some((node) => node.ids.some((id) => /^(you|reply)-/.test(id))), row.key);
});

test("selecting a row of any kind leaves the row itself unchanged, focused or not, so no row draws a selection strip", () => {
  const own = (key, selected, focused) => {
    const { view } = open({ cards: [] });
    view.state = { ...view.state, selected };
    view.h.focused = focused;
    const byId = new Map(descendants(view.render()).flatMap((node) => node.ids.map((id) => [id, node])));
    return byId.get(`row-${key}`).calls.filter(([name, ...args]) => !["child", "children"].includes(name) && !args.some((arg) => typeof arg === "function"));
  };
  const list = render({ cards: [] }).list;
  assert.deepEqual([...new Set(list.map((row) => row.item.kind))].sort(), ["agent", "error", "hook", "prompt", "question", "reply", "run"]);
  for (const { key } of list) for (const focused of [false, true]) assert.deepEqual(own(key, key, focused), own(key, null, focused), `${key} focused ${focused}`);
});

test("a prompt's bubble holds its image thumbs, its shell output and its queued line, not only its text", () => {
  const view = render({ cards: [] });
  const byId = new Map(descendants(view.render()).flatMap((node) => node.ids.map((id) => [id, node])));
  const row = view.list.find((each) => each.item.id === "u1");
  assert.ok(row);
  const inside = descendants(byId.get(`you-${row.key}`)).flatMap((node) => node.ids);
  assert.ok(inside.some((id) => id.startsWith(`img-${row.key}-`)), `a thumb in ${JSON.stringify(inside)}`);
  assert.ok(inside.includes(`output-${row.key}`), `the shell output in ${JSON.stringify(inside)}`);
  assert.ok(inside.includes(`pending-line-${row.key}`), `the queued line in ${JSON.stringify(inside)}`);
});

test("the crew list puts tokens, spend and run time in fixed-width right-aligned cells, so each lines up in one column at mixed widths, and gives the cost no cell", () => {
  const rows = [
    { agentId: "c1", type: "writer", description: "Small", status: "running", started: now - 4000, last: now, tokens: 950, cost: 0.04, spent: 0.5, depth: 1 },
    { agentId: "c2", type: "reader", description: "Large", status: "running", started: now - 4_000_000, last: now, tokens: 1_200_000, cost: 12.3, spent: 345.6, depth: 1 },
    { agentId: "c3", type: "shell", description: "No tokens", status: "running", started: now - 1000, last: now, tokens: null, cost: null, depth: 1 },
    { agentId: "c4", type: "early", description: "No rate", status: "running", started: now - 1000, last: now, tokens: 3000, cost: null, depth: 1 },
  ];
  render({ feed: feed([{ prompt: items()[0], items: items() }], rows, { woke: now - 5000, last: now, tokens: 1200, rate: 0.00001 }), cards: [] });
  const calls = globalThis.chatRecord.calls;
  const cell = (id) => {
    const at = calls.findIndex(([name, arg]) => name === "id" && arg === id);
    assert.ok(at >= 0, id);
    return calls.slice(at + 1, at + 4).map(([name, arg]) => (name === "w" ? `w ${arg}` : name)).join(" ");
  };
  assert.ok(!calls.some(([name, arg]) => name === "id" && /^agent-.*-cost$/.test(arg)));
  for (const column of ["tokens", "spent", "ran"]) {
    const shapes = ["main", ...rows.map((row) => row.agentId)].map((id) => cell(`agent-${id}-${column}`));
    assert.equal(new Set(shapes).size, 1, `${column}: ${JSON.stringify(shapes)}`);
    assert.match(shapes[0], /^flex_none w \d+ text_right$/, column);
  }
  const texts = childTexts();
  for (const text of ["950 tokens", "1.2M tokens", "3k tokens", "1k tokens", "≈$0.50", "≈$346", "–"]) assert.ok(texts.includes(text), `${text} in ${JSON.stringify(texts)}`);
  for (const text of ["≈$0.04", "≈$12.30"]) assert.ok(!texts.includes(text), `${text} is not a cell`);
  assert.ok(!texts.some((text) => text.includes("$0.00")));
  assert.deepEqual(badCalls(), []);
});

test("the spend cell's tooltip says what the spend means and carries the cost, shows the cost even beside a dash spend, and is absent without either figure, on a dash or on a row with no tokens", () => {
  const rows = [
    { agentId: "p1", type: "writer", description: "Both", status: "running", started: now - 4000, last: now, tokens: 950, cost: 0.04, spent: 0.9, depth: 1 },
    { agentId: "p2", type: "early", description: "No rate", status: "running", started: now - 4000, last: now, tokens: 3000, cost: null, spent: null, depth: 1 },
    { agentId: "p3", type: "fresh", description: "Cost only", status: "running", started: now - 4000, last: now, tokens: 950, cost: 0.04, spent: null, depth: 1 },
    { agentId: "p4", type: "later", description: "Spend only", status: "running", started: now - 4000, last: now, tokens: 950, cost: null, spent: 0.9, depth: 1 },
    { agentId: "p5", type: "quiet", description: "No tokens", status: "running", started: now - 4000, last: now, tokens: null, cost: null, spent: null, depth: 1 },
  ];
  render({ feed: feed([{ prompt: items()[0], items: items() }], rows, { woke: now - 5000, last: now, tokens: null }), cards: [] });
  const calls = globalThis.chatRecord.calls;
  const tipsOf = (id) => {
    const at = calls.findIndex(([name, arg]) => name === "id" && arg === id);
    assert.ok(at >= 0, id);
    const next = calls.findIndex(([name], n) => n > at && name === "id");
    return calls.slice(at + 1, next).filter(([name]) => name === "tooltip").map(([, tip]) => tip);
  };
  const [both] = tipsOf("agent-p1-spent");
  const [costOnly] = tipsOf("agent-p3-spent");
  const [meaning] = tipsOf("agent-p4-spent");
  assert.deepEqual(tipsOf("agent-p2-spent"), []);
  assert.deepEqual(tipsOf("agent-p5-spent"), []);
  assert.ok(meaning && !meaning.includes("≈$"), meaning);
  assert.ok(costOnly?.includes("≈$0.04") && !costOnly.includes(meaning), costOnly);
  assert.ok(both?.includes(meaning) && both.includes("≈$0.04"), both);
  assert.ok(childTexts().includes("–"));
});

test("the panel passes no null value when cards, card answers, previews and attachments hold null or missing fields", () => {
  const cases = [
    { cards: [ask("toolu_1", [question({ header: undefined, options: [{ label: "A" }] })]), approval({ agent_id: "sub1", tool_name: null, suggestions: null })], answers: new Map([["toolu_1", { ...freshState(ask("toolu_1", [question()])), tab: undefined, cursor: undefined, note: null }], ["toolu_p", { ...freshApproval(), cursor: undefined, note: undefined }]]) },
    { cards: [ask("toolu_2", [question(), question({ question: "Second?" })])], answers: new Map([["toolu_2", { ...freshState(ask("toolu_2", [question(), question({ question: "Second?" })])), tab: 2 }]]) },
    { cards: [approval({ stub: true }), ask("toolu_3", null)] },
    { previews: previews(() => null, () => null), viewBox: null, zoomed: true },
    { previews: previews(() => "previews/a.png", () => ({ width: null, height: undefined })), viewBox: { width: null, height: 0 }, zoomed: true },
    { previews: previews(() => undefined, () => ({ width: 5000, height: 5000 })), files: ["/ok.png"], viewer: null },
  ];
  for (const setup of cases) {
    assert.ok((setup.cards ?? []).every(Boolean), "every card passes the panel's own check");
    render(setup);
    assert.deepEqual(badCalls(), [], JSON.stringify(Object.keys(setup)));
  }
});

const startedAt = new Date(now - 3000).toISOString();
const calls = () => [
  { id: "c-ok", kind: "tool", display: "folded", name: "Read", summary: "Read: /a", input: { file_path: "/a" }, result: "a", status: "done", took: 1200, timestamp: startedAt },
  { id: "p-1", kind: "prompt", display: "expanded", summary: "Next", detail: "Next" },
  { id: "c-old", kind: "tool", display: "folded", name: "Read", summary: "Read: /b", input: { file_path: "/b" }, result: "b", status: "done", timestamp: null },
  { id: "p-2", kind: "prompt", display: "expanded", summary: "Next", detail: "Next" },
  { id: "c-bad", kind: "tool", display: "folded", name: "Bash", summary: "Bash: false", input: { command: "false" }, result: "Exit code 1\nno such file", status: "error", took: 300, timestamp: startedAt },
  { id: "p-3", kind: "prompt", display: "expanded", summary: "Next", detail: "Next" },
  { id: "c-run", kind: "tool", display: "folded", name: "Bash", summary: "Bash: sleep", input: { command: "sleep 9" }, result: null, status: "running", timestamp: startedAt },
];

function drawCalls({ list = calls(), open: opened = [], chat = {} } = {}) {
  const { view } = open({ feed: feed([{ prompt: list[0], items: list }]), cards: [] });
  view.state = { ...view.state, open: new Map(opened.map((key) => [key, "open"])), raw: new Set() };
  view.chat = { ...view.chat, ...chat };
  const nodes = descendants(view.render());
  const byId = new Map(nodes.flatMap((node) => node.ids.map((id) => [id, node])));
  const inRow = (key) => descendants(byId.get(`row-${key}`)).flatMap((node) => node.ids);
  return { view, byId, inRow };
}

const textIn = (node) => descendants(node).flatMap((each) => [...(each.kind === "markdown" ? [each.args[1]] : []), ...each.kids.filter((kid) => typeof kid === "string")]).join("\n");

test("a finished call row carries a success mark and its run time, and one with no timing carries the mark alone", () => {
  const { inRow } = drawCalls();
  assert.ok(inRow("c-ok").includes("call-done-c-ok"));
  assert.ok(inRow("c-ok").includes("took-c-ok"));
  assert.ok(inRow("c-old").includes("call-done-c-old"));
  assert.ok(!inRow("c-old").includes("took-c-old"), "no made-up run time for a call with no timing");
});

test("a failed call row carries a failure mark and its run time, and shows its error output while folded", () => {
  const { byId, inRow } = drawCalls();
  assert.ok(inRow("c-bad").includes("call-error-c-bad"));
  assert.ok(inRow("c-bad").includes("took-c-bad"));
  assert.match(textIn(byId.get("failure-c-bad")), /no such file/);
});

test("an open failed call shows its error in its detail instead of the folded excerpt", () => {
  const { byId, inRow } = drawCalls({ open: ["c-bad"] });
  assert.ok(!inRow("c-bad").includes("failure-c-bad"));
  assert.match(textIn(byId.get("detail-c-bad")), /no such file/);
});

test("a running call shows its time so far only while the session works, and none once the chat ended or went idle", () => {
  assert.ok(drawCalls({ chat: { hostState: "running", end: null } }).inRow("c-run").includes("took-c-run"));
  for (const chat of [{ hostState: "running", end: { reason: "exit" } }, { hostState: "idle", end: null }]) {
    const { inRow } = drawCalls({ chat });
    assert.ok(inRow("c-run").includes("call-running-c-run"), JSON.stringify(chat));
    assert.ok(!inRow("c-run").includes("took-c-run"), JSON.stringify(chat));
  }
});

const running = () => [
  { id: "r-tool", kind: "tool", display: "folded", name: "Read", summary: "Read: /c", input: { file_path: "/c" }, result: null, status: "running", timestamp: startedAt },
  { id: "p-4", kind: "prompt", display: "expanded", summary: "Next", detail: "Next" },
  { id: "r-shell", kind: "tool", display: "folded", name: "Bash", summary: "Bash: sleep", input: { command: "sleep 9" }, result: null, status: "running", timestamp: startedAt },
  { id: "p-5", kind: "prompt", display: "expanded", summary: "Next", detail: "Next" },
  { id: "r-agent", kind: "agent", display: "folded", name: "Agent", summary: "Agent: Draft", input: { prompt: "Draft" }, result: null, status: "running", timestamp: startedAt },
];
const finish = (item, status) => ({ ...item, status, took: 900, result: status === "error" ? "Exit code 1\nboom" : "ok" });
const spins = (node) => descendants(node).some((each) => each.calls.some(([name]) => name === "frames"));
const markPath = (node) => descendants(node).find((each) => each.kind === "svg")?.args[0];
const slotWidth = (node) => node.calls.filter(([name]) => name === "w");
const working = { hostState: "running", end: null };

test("a running tool call, shell run and crew agent each show a spinner in the mark slot after their run time, and no other spinner on the row", () => {
  const { byId, inRow } = drawCalls({ list: running(), chat: working });
  for (const key of ["r-tool", "r-shell", "r-agent"]) {
    const ids = inRow(key);
    assert.ok(ids.indexOf(`took-${key}`) >= 0 && ids.indexOf(`took-${key}`) < ids.indexOf(`mark-${key}`), `${key}: ${JSON.stringify(ids)}`);
    const slot = byId.get(`mark-${key}`);
    assert.ok(spins(slot), key);
    assert.equal(markPath(slot), undefined, key);
    const inSlot = new Set(descendants(slot));
    const outside = descendants(byId.get(`row-${key}`)).filter((node) => !inSlot.has(node));
    assert.ok(!outside.some((node) => node.calls.some(([name]) => name === "frames")), `${key} has one spinner, in its mark slot`);
  }
});

test("the mark slot is the same for a spinner, a check and an x, so running and finished times line up", () => {
  const [tool, , shell, , agent] = running();
  const list = [tool, { id: "p-a", kind: "prompt", display: "expanded", summary: "a", detail: "a" }, finish(shell, "done"), { id: "p-b", kind: "prompt", display: "expanded", summary: "b", detail: "b" }, finish(agent, "error")];
  const { byId } = drawCalls({ list, chat: working });
  const [spinner, check, x] = ["r-tool", "r-shell", "r-agent"].map((key) => byId.get(`mark-${key}`));
  assert.ok(spins(spinner) && markPath(check)?.endsWith("check.svg") && markPath(x)?.endsWith("x.svg"));
  assert.equal(slotWidth(spinner).length, 1, "the slot sets its own width");
  assert.deepEqual(slotWidth(check), slotWidth(spinner));
  assert.deepEqual(slotWidth(x), slotWidth(spinner));
  for (const slot of [spinner, check, x]) assert.ok(slot.calls.some(([name]) => name === "flex_none"), "the slot neither grows nor shrinks");
});

test("when a running item finishes, its spinner gives way to the check or the x in the same slot", () => {
  for (const [status, icon] of [["done", "check.svg"], ["error", "x.svg"]]) {
    const before = drawCalls({ list: running(), chat: working });
    assert.ok(spins(before.byId.get("mark-r-shell")), status);
    const after = drawCalls({ list: running().map((item) => (item.id === "r-shell" ? finish(item, status) : item)), chat: working });
    const slot = after.byId.get("mark-r-shell");
    assert.ok(!spins(slot), status);
    assert.ok(markPath(slot)?.endsWith(icon), status);
    assert.ok(after.inRow("r-shell").includes(`call-${status}-r-shell`) && after.inRow("r-shell").includes("took-r-shell"), status);
  }
});

const runRow = (status) => {
  const [tool, , shell] = running();
  const list = [finish(tool, "done"), status === "running" ? shell : finish(shell, status), { id: "p-r", kind: "prompt", display: "expanded", summary: "after", detail: "after" }];
  const { view, byId } = drawCalls({ list, chat: working });
  const run = view.list.find((row) => row.item.kind === "run");
  assert.ok(run, "the two adjacent calls group into a run");
  assert.equal(run.item.status, status);
  const nodes = descendants(byId.get(`row-${run.key}`));
  return { spinners: nodes.filter((node) => node.calls.some(([name]) => name === "frames")).length, ids: nodes.flatMap((node) => node.ids) };
};

test("a run group with a running call shows one spinner on its own row, and no call mark or mark slot", () => {
  const { spinners, ids } = runRow("running");
  assert.equal(spinners, 1);
  assert.ok(!ids.some((id) => id.startsWith("mark-") || id.startsWith("call-")), JSON.stringify(ids));
});

test("a finished run group shows no spinner on its own row", () => {
  for (const status of ["done", "error"]) {
    const { spinners, ids } = runRow(status);
    assert.equal(spinners, 0, status);
    assert.ok(!ids.some((id) => id.startsWith("mark-") || id.startsWith("call-")), JSON.stringify(ids));
  }
});

const lost = { hostState: "idle", end: { kind: "ended", reason: "session-not-found", unsent: [] } };
const resumableEnd = { hostState: "idle", end: { kind: "ended", reason: "claude-exited", unsent: [] } };
const ICONS = { check: "mods/agent-chat/check.svg", x: "mods/agent-chat/x.svg" };
const interruptedIcon = () => markPath(drawCalls({ list: running(), chat: lost }).byId.get("mark-r-tool"));
const runningCrew = () => [{ agentId: "s1", type: "worker", description: "Work", doing: "Typing", status: "running", started: now - 4000, last: now, tokens: 20, depth: 1 }];
const hasIcon = (node, path) => descendants(node).some((each) => each.kind === "svg" && each.args[0] === path);

function drawCrew(chat) {
  const { view } = open({ feed: feed([{ prompt: items()[0], items: items() }], runningCrew()), cards: [] });
  view.chat = { ...view.chat, ...chat };
  const strip = descendants(view.render()).find((node) => node.ids.includes("agent-s1"));
  const panel = view.panelAgent(palette(fullTheme), runningCrew()[0], { name: "worker", what: "Typing", status: "running" });
  return { strip, panel };
}

const groupRow = (chat) => {
  const [tool, , shell] = running();
  const { view, byId } = drawCalls({ list: [finish(tool, "done"), shell, { id: "p-r", kind: "prompt", display: "expanded", summary: "after", detail: "after" }], chat });
  const run = view.list.find((row) => row.item.kind === "run");
  assert.equal(run.item.status, "running");
  return byId.get(`row-${run.key}`);
};

test("the interrupted mark is a shipped icon apart from the check and the x", () => {
  const icon = interruptedIcon();
  assert.ok(icon && shipped(icon), icon);
  assert.notEqual(icon, ICONS.check);
  assert.notEqual(icon, ICONS.x);
});

test("in an ended chat that cannot be resumed, a running tool call, shell run and agent each show the interrupted mark in the mark slot and no spinner", () => {
  const { byId, inRow } = drawCalls({ list: running(), chat: lost });
  for (const key of ["r-tool", "r-shell", "r-agent"]) {
    assert.ok(!spins(byId.get(`row-${key}`)), key);
    assert.equal(markPath(byId.get(`mark-${key}`)), interruptedIcon(), key);
    assert.ok(inRow(key).includes(`call-interrupted-${key}`), key);
  }
});

test("the interrupted mark sits in a mark slot of the same width as the spinner, check and x", () => {
  const [tool, , shell, , agent] = running();
  const list = [tool, { id: "p-a", kind: "prompt", display: "expanded", summary: "a", detail: "a" }, finish(shell, "done"), { id: "p-b", kind: "prompt", display: "expanded", summary: "b", detail: "b" }, finish(agent, "error")];
  const slots = drawCalls({ list, chat: working }).byId;
  const interrupted = drawCalls({ list: running(), chat: lost }).byId.get("mark-r-tool");
  assert.equal(slotWidth(interrupted).length, 1);
  for (const key of ["r-tool", "r-shell", "r-agent"]) assert.deepEqual(slotWidth(interrupted), slotWidth(slots.get(`mark-${key}`)), key);
  assert.ok(interrupted.calls.some(([name]) => name === "flex_none"));
});

test("in an ended chat that cannot be resumed, a running run group shows the interrupted mark on its own row and no spinner", () => {
  const row = groupRow(lost);
  assert.ok(!spins(row));
  assert.ok(hasIcon(row, interruptedIcon()));
});

test("in an ended chat that cannot be resumed, a running crew row in the strip and the session panel shows the interrupted mark and no spinner", () => {
  const { strip, panel } = drawCrew(lost);
  for (const row of [strip, panel]) {
    assert.ok(!spins(row));
    assert.equal(markIn(row).icon, interruptedIcon());
  }
});

test("in a working chat or an ended chat that can still be resumed, running calls, run groups and crew rows keep their spinner and show no interrupted mark", () => {
  for (const chat of [working, resumableEnd, { hostState: "idle", end: null }]) {
    const label = JSON.stringify(chat);
    const { byId } = drawCalls({ list: running(), chat });
    for (const key of ["r-tool", "r-shell", "r-agent"]) assert.ok(spins(byId.get(`mark-${key}`)), `${key} ${label}`);
    const row = groupRow(chat);
    const { strip, panel } = drawCrew(chat);
    for (const each of [row, strip, panel]) {
      assert.ok(spins(each), label);
      assert.ok(!hasIcon(each, interruptedIcon()), label);
    }
  }
});

test("a call that finished before the chat ended keeps its check or x in an ended chat that cannot be resumed", () => {
  const [tool, , shell] = running();
  const { byId } = drawCalls({ list: [finish(tool, "done"), { id: "p-a", kind: "prompt", display: "expanded", summary: "a", detail: "a" }, finish(shell, "error")], chat: lost });
  assert.equal(markPath(byId.get("mark-r-tool")), ICONS.check);
  assert.equal(markPath(byId.get("mark-r-shell")), ICONS.x);
});

test("each call inside an open run carries its own mark, run time and error output under its own key", () => {
  const list = calls().filter((item) => item.kind !== "prompt");
  const { view, byId, inRow } = drawCalls({ list, open: ["run-c-ok"], chat: { hostState: "idle" } });
  const run = view.list.find((row) => row.item.kind === "run");
  assert.ok(run?.open);
  assert.ok(inRow("c-ok").includes("took-c-ok") && inRow("c-ok").includes("call-done-c-ok"));
  assert.ok(inRow("c-bad").includes("call-error-c-bad"));
  assert.match(textIn(byId.get("failure-c-bad")), /no such file/);
  assert.ok(!inRow(run.key).some((id) => id.startsWith("call-")), "the run's own row carries no call mark");
});

test("a ! line with a known outcome shows it in its bubble, and one read back from history without one shows none", () => {
  const list = [
    { id: "b-fail", kind: "prompt", display: "expanded", summary: "! false", detail: "! false", output: { text: "", error: "nope", status: "error", code: 1, took: 20 } },
    { id: "b-old", kind: "prompt", display: "expanded", summary: "! ls", detail: "! ls", output: { text: "a", error: "" } },
  ];
  const { inRow } = drawCalls({ list });
  assert.ok(inRow("b-fail").includes("ran-error-b-fail"));
  assert.ok(!inRow("b-old").some((id) => id.startsWith("ran-")));
});

test("the one-second clock redraws while a shown call runs in a working session, and not once the call or the session stopped", () => {
  const ticks = (list, chat) => {
    const { view } = drawCalls({ list, chat });
    let notified = 0;
    view.crew = () => [];
    view.clock({ notify: () => { notified += 1; }, spawn() {} });
    return notified;
  };
  const running = calls().filter((item) => item.id === "c-run");
  const ended = calls().filter((item) => item.id === "c-ok");
  assert.equal(ticks(running, { hostState: "running", end: null }), 1);
  assert.equal(ticks(running, { hostState: "running", end: { reason: "exit" } }), 0);
  assert.equal(ticks(ended, { hostState: "running", end: null }), 0);
  assert.equal(ticks(running.map((item) => ({ ...item, timestamp: null })), { hostState: "running", end: null }), 0, "a running call with no start time shows no time to redraw");
});

test("the clock does not redraw for a running call above the shown window", () => {
  const { view } = drawCalls({ list: [...calls().filter((item) => item.id === "c-run"), ...Array.from({ length: 6 }, (_, n) => ({ id: `w-${n}`, kind: "reply", display: "expanded", summary: "r", detail: "r" }))], chat: { hostState: "running", end: null } });
  const notified = () => {
    let count = 0;
    view.crew = () => [];
    view.clock({ notify: () => { count += 1; }, spawn() {} });
    return count;
  };
  assert.equal(notified(), 1);
  view.state = { ...view.state, shown: 3 };
  assert.ok(view.list.findIndex((row) => row.key === "c-run") < view.list.length - 3);
  assert.equal(notified(), 0);
});

test("a ! line with no output still shows its outcome beside its no-output line, and one with no status shows none", () => {
  const prompt = (output) => ({ id: "b-empty", kind: "prompt", display: "expanded", summary: "! true", detail: "! true", output });
  const failed = drawCalls({ list: [prompt({ text: "", error: "", status: "error", code: 1, took: 5 })] }).inRow("b-empty");
  assert.ok(failed.includes("ran-error-b-empty") && failed.includes("output-b-empty"), JSON.stringify(failed));
  const plain = drawCalls({ list: [prompt({ text: "", error: "" })] }).inRow("b-empty");
  assert.ok(plain.includes("output-b-empty") && !plain.some((id) => id.startsWith("ran-")), JSON.stringify(plain));
});

function clipboard() {
  const cx = { copied: [], stopped: 0, notified: 0, wakes: [] };
  return Object.assign(cx, {
    write_to_clipboard: (text) => cx.copied.push(text),
    stop_propagation: () => { cx.stopped += 1; },
    notify: () => { cx.notified += 1; },
    timer: { after: (_ms, fn) => cx.wakes.push(() => fn(cx)) },
  });
}

const copiesIn = (node) => descendants(node).filter((each) => each.ids.some((id) => id.startsWith("copy-")));
const press = (node, cx) => node.calls.find(([name]) => name === "on_click").at(-1)(null, cx);
const fencesIn = (node) => descendants(node).filter((each) => each.kind === "markdown").map((each) => each.args[1]);

function copyAll(node) {
  const cx = clipboard();
  for (const button of copiesIn(node)) press(button, cx);
  return cx;
}

test("a Bash call shows its command as a bash code block and its output in a block of its own, and each copies alone, the output whole", () => {
  const output = Array.from({ length: 40 }, (_, n) => `line ${n}`).join("\n");
  const list = [{ id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls -la /work", description: "List" }, result: output, status: "done", took: 5 }];
  const { byId } = drawCalls({ list, open: ["c-sh"] });
  const detail = byId.get("detail-c-sh");
  assert.ok(fencesIn(detail).includes(codeFence("ls -la /work", "bash")), JSON.stringify(fencesIn(detail)));
  assert.ok(!textIn(detail).includes(output), "the output is cut in the view");
  assert.deepEqual(copyAll(detail).copied.sort(), [output, "ls -la /work"].sort());
});

test("copying shows a brief mark on that control only, keeps the row as it was, and the mark goes once its time is up", async () => {
  const list = [{ id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls" }, result: "a\nb", status: "done" }];
  const { view, byId } = drawCalls({ list, open: ["c-sh"] });
  const [first, second] = copiesIn(byId.get("detail-c-sh"));
  const mark = (node) => `copied-${node.ids.find((id) => id.startsWith("copy-")).slice("copy-".length)}`;
  const before = view.state;
  const cx = clipboard();
  press(first, cx);
  assert.equal(cx.stopped, 1, "the click does not reach the row");
  assert.equal(view.state, before, "the row stays open and selected as it was");
  const drawn = () => new Set(descendants(view.render()).flatMap((node) => node.ids));
  assert.ok(drawn().has(mark(first)));
  assert.ok(!drawn().has(mark(second)));
  const shown = cx.notified;
  cx.wakes.shift()();
  await new Promise((done) => setImmediate(done));
  assert.ok(!drawn().has(mark(first)));
  assert.ok(cx.notified > shown, "the panel redraws when the mark goes");
});

test("a newer copy keeps its mark when an older one's time runs out", async () => {
  const list = [{ id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls" }, result: "a\nb", status: "done" }];
  const { view, byId } = drawCalls({ list, open: ["c-sh"] });
  const [first, second] = copiesIn(byId.get("detail-c-sh"));
  const cx = clipboard();
  press(first, cx);
  press(second, cx);
  cx.wakes.shift()();
  await new Promise((done) => setImmediate(done));
  const ids = new Set(descendants(view.render()).flatMap((node) => node.ids));
  assert.ok(ids.has(`copied-${second.ids.find((id) => id.startsWith("copy-")).slice("copy-".length)}`));
});

test("every fenced code block in a reply, a prompt and a folded detail copies its code without the fence", () => {
  const list = [
    { id: "p-code", kind: "prompt", display: "expanded", summary: "Fix", detail: "Fix this:\n```js\nlet a = 1;\n```" },
    { id: "a-code", kind: "reply", display: "expanded", summary: "Try", detail: "Try:\n\n```sh\nnpm test\n```\n\nThen:\n\n~~~\nnpm run lint\n~~~" },
    { id: "s-code", kind: "tool", display: "folded", name: "Skill", summary: "Skill", input: { skill: "x" }, result: "ok", status: "done", loaded: "Run:\n```bash\nmake\n```" },
  ];
  const { byId } = drawCalls({ list, open: ["s-code"] });
  assert.deepEqual(copyAll(byId.get("you-p-code")).copied, ["let a = 1;"]);
  assert.deepEqual(copyAll(byId.get("reply-a-code")).copied, ["npm test", "npm run lint"]);
  assert.ok(fencesIn(byId.get("reply-a-code")).some((text) => text.includes("Try:")), "the text around the blocks still shows");
  assert.ok(copyAll(byId.get("detail-s-code")).copied.includes("make"));
});

test("a ! line shows its command as a bash code block in its bubble, copied apart from its output and error output", () => {
  const list = [{ id: "b-cmd", kind: "prompt", display: "expanded", summary: "! git status", detail: "! git status", command: "git status", output: { text: "clean", error: "warn", status: "done", took: 3 } }];
  const { byId, inRow } = drawCalls({ list });
  const bubble = byId.get("you-b-cmd");
  assert.ok(fencesIn(bubble).includes(codeFence("git status", "bash")), JSON.stringify(fencesIn(bubble)));
  assert.deepEqual(copyAll(bubble).copied.sort(), ["clean", "git status", "warn"]);
  assert.ok(inRow("b-cmd").includes("ran-done-b-cmd"), "the outcome mark still shows");
});

function headerOf(byId, id) {
  const frame = byId.get(`code-${id}`);
  const head = frame.kids[0];
  const button = byId.get(`copy-${id}`);
  return { frame, head, type: textIn(byId.get(`code-type-${id}`)), button, inHead: descendants(head).includes(button) };
}

test("every code block opens with a header row that names its content type and holds its Copy button", () => {
  const list = [
    { id: "p-paste", kind: "prompt", display: "expanded", summary: "Fix", detail: "Fix this:\n```\npasted line\n```" },
    { id: "a-lang", kind: "reply", display: "expanded", summary: "Try", detail: "Try:\n\n```js\nlet a = 1;\n```" },
    { id: "b-sh", kind: "prompt", display: "expanded", summary: "! git status", detail: "! git status", command: "git status", output: { text: "clean", error: "" } },
    { id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls -la" }, result: "a", status: "done" },
  ];
  const { byId } = drawCalls({ list, open: ["c-sh"] });
  for (const [id, type, code] of [["p-paste#1", "plain text", "pasted line"], ["a-lang#1", "js", "let a = 1;"], ["cmd-b-sh", "shell", "git status"], ["c-sh-0", "Command · shell", "ls -la"]]) {
    const header = headerOf(byId, id);
    assert.ok(header.head.ids.includes(`code-head-${id}`), `${id} starts with its header`);
    assert.equal(header.type, type, id);
    assert.ok(header.inHead, `${id} keeps its Copy button in the header`);
    assert.ok(!header.frame.kids.includes(header.button), `${id} has no Copy button on a line of its own`);
    const cx = clipboard();
    press(header.button, cx);
    assert.deepEqual(cx.copied, [code], id);
  }
});

test("a code block's content type falls back to plain text when its fence names none", () => {
  const list = [{ id: "a-blank", kind: "reply", display: "expanded", summary: "Try", detail: "```\none\n```\n\n~~~\ntwo\n~~~" }];
  const { byId } = drawCalls({ list });
  assert.deepEqual(["a-blank#0", "a-blank#1"].map((id) => headerOf(byId, id).type), ["plain text", "plain text"]);
});

test("the chat rows reach the pane's left and right edges with no side padding", () => {
  const { byId } = drawCalls();
  const rows = byId.get("chat-rows");
  assert.ok(rows, "the chat rows draw");
  const sides = rows.calls.filter(([name]) => ["p", "px", "pl", "pr"].includes(name));
  assert.deepEqual(sides, [], JSON.stringify(sides));
});

test("a prompt whose command is missing or not text shows its text as before", () => {
  for (const command of [undefined, null, "", 3]) {
    const list = [{ id: "b-x", kind: "prompt", display: "expanded", summary: "! ls", detail: "! ls", command, output: { text: "a", error: "" } }];
    const { byId } = drawCalls({ list });
    assert.ok(fencesIn(byId.get("you-b-x")).includes("! ls"), String(command));
  }
});

const linkHost = (answer = async () => ({ code: 0, stdout: "", stderr: "" })) => {
  const seen = { ran: [], notices: [] };
  reset({ exec: (...args) => { seen.ran.push(args); return answer(); }, notify: (note) => seen.notices.push(note) });
  return seen;
};

async function clickLink(node, url) {
  const handler = node.calls.find(([name]) => name === "on_link_click")?.[1];
  assert.equal(typeof handler, "function", node.args[0]);
  const tasks = [];
  handler(url, { spawn: (task) => tasks.push(task()) });
  await Promise.all(tasks);
  return tasks.length;
}

const WEB = "https://tracker.test/a/b?c=1&d=%20#e";
const OPENED = (url) => [["/usr/bin/open", [url], { timeout: 10000 }]];
const linkViews = () => {
  const list = [
    { id: "a-code", kind: "reply", display: "expanded", summary: "Try", detail: "<b>x</b> [link](https://tracker.test)\n```sh\nnpm test\n```" },
    { id: "b-cmd", kind: "prompt", display: "expanded", summary: "! ls", detail: "! ls", command: "ls", output: { text: "a", error: "" } },
    { id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls", description: "List `it`" }, result: "a", status: "done", loaded: "```\nx\n```" },
  ];
  const trees = [descendants(render({ cards: [] }).render()), descendants(drawCalls({ list, open: ["c-sh"] }).view.render())];
  return trees.flat().filter((node) => node.kind === "markdown");
};
const replyView = () => linkViews().find((node) => node.args[0] === "md-a1");

test("every markdown view keeps raw HTML off and opens a clicked web link once in the browser, code blocks, open tool rows and sub-agent results included", async () => {
  const seen = linkHost();
  const views = linkViews();
  const ids = views.map((node) => node.args[0]);
  for (const id of ["md-a1", "md-g1/g1a", "plain-md-g1-", "code-md-", "detail-md-c-sh"]) assert.ok(ids.some((each) => each.startsWith(id)), `${id} in ${JSON.stringify(ids)}`);
  for (const node of views) {
    assert.ok(node.calls.some(([name, value]) => name === "raw_html" && value === false), node.args[0]);
    seen.ran.length = 0;
    assert.equal(await clickLink(node, WEB), 1, node.args[0]);
    assert.deepEqual(seen.ran, OPENED(WEB), node.args[0]);
  }
  assert.deepEqual(seen.notices, []);
});

test("a clicked http link opens as given, upper-case scheme and port included", async () => {
  const seen = linkHost();
  const node = replyView();
  for (const url of ["http://example.com", "HTTPS://Example.com:8443/x", "http://127.0.0.1:8080/"]) {
    seen.ran.length = 0;
    await clickLink(node, url);
    assert.deepEqual(seen.ran, OPENED(url), url);
  }
  assert.deepEqual(seen.notices, []);
});

test("a clicked link with another scheme, a path, a malformed address or a value that is not text opens nothing and throws nothing", async () => {
  const seen = linkHost();
  const node = replyView();
  seen.ran.length = 0;
  const refused = ["file:///etc/passwd", "mailto:a@b.test", "javascript:alert(1)", "vscode://file/x", "ftp://example.com", "x-apple.systempreferences:", "/abs/path", "relative/path", "./x", "#top", "", "https://", "http://", "http://[::1", "https://exa mple.com", " https://example.com", "https://example.com\n", "https://example.com/\u0000", "https://example.com/\u202eb", "-a https://example.com", null, undefined, 42, {}, ["https://example.com"]];
  for (const url of refused) assert.equal(await clickLink(node, url), 0, String(url));
  assert.deepEqual(seen.ran, []);
  assert.deepEqual(seen.notices, []);
});

test("an allowed link that does not open posts an error notice that names the link, with no control or bidi character in it", async () => {
  for (const answer of [async () => ({ code: 1, stdout: "", stderr: "no" }), async () => { throw new Error("no open"); }]) {
    const seen = linkHost(answer);
    const node = replyView();
    seen.ran.length = 0;
    await clickLink(node, WEB);
    assert.deepEqual(seen.ran, OPENED(WEB));
    assert.deepEqual(seen.notices, [{ title: "Agent chat", body: `The link ${WEB} could not be opened.`, level: "error" }]);
    assert.doesNotMatch(seen.notices[0].body, /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/);
  }
});

test("a ! line's command reserves no thumbnail for an image line in it, so an older row's thumbnail still draws", () => {
  const list = [
    { id: "a-old", kind: "reply", display: "expanded", summary: "Shot", detail: "![old](/shots/old.png)" },
    { id: "b-img", kind: "prompt", display: "expanded", summary: "! echo", detail: "! echo\n![a](/abs/x.png)", command: "echo\n![a](/abs/x.png)", output: { text: "", error: "" } },
  ];
  const { view } = open({ feed: feed([{ prompt: list[0], items: list }]), cards: [] });
  const ids = descendants(view.render()).flatMap((node) => node.ids);
  const row = view.list.find((each) => each.item.id === "b-img");
  assert.equal(view.previewCount(row), 0);
  assert.ok(ids.some((id) => id.startsWith("img-a-old")), JSON.stringify(ids.filter((id) => id.startsWith("img-"))));
  assert.ok(!ids.some((id) => id.startsWith("img-b-img")));
});

test("a reply that names an image path reserves no thumbnail, and a prompt with the same text reserves one", () => {
  const detail = "Saved it to /shots/a.png for you.";
  const list = [
    { id: "a-reply", kind: "reply", display: "expanded", summary: "Saved", detail },
    { id: "b-prompt", kind: "prompt", display: "expanded", summary: "Saved", detail },
  ];
  const { view } = open({ feed: feed([{ prompt: list[1], items: list }]), cards: [] });
  view.render();
  const count = (id) => view.previewCount(view.list.find((each) => each.item.id === id));
  assert.equal(count("a-reply"), 0);
  assert.equal(count("b-prompt"), 1);
});

test("the Ended bar's unsent text copies whole, without the fence, and its view keeps raw HTML off and opens web links", async () => {
  const text = `${"x".repeat(600)}\n<b>y</b>`;
  const { view } = open({ cards: [] });
  view.chat = { ...view.chat, end: { kind: "ended", reason: "session-not-found", unsent: [{ qid: null, text, paths: ["/work/a.md"] }] } };
  const nodes = descendants(view.render());
  const button = nodes.find((node) => node.ids.includes("copy-chat-ended-unsent-0"));
  assert.ok(button);
  const cx = clipboard();
  press(button, cx);
  assert.deepEqual(cx.copied, [`${text}\n/work/a.md`]);
  const md = nodes.find((node) => node.kind === "markdown" && node.args[0] === "code-md-chat-ended-unsent-0");
  assert.ok(md.calls.some(([name, value]) => name === "raw_html" && value === false));
  const seen = { ran: [] };
  host.exec = (...args) => { seen.ran.push(args); return Promise.resolve({ code: 0 }); };
  assert.equal(await clickLink(md, WEB), 1);
  assert.deepEqual(seen.ran, OPENED(WEB));
});

const SYMBOLS = /[\p{Extended_Pictographic}\u2022\u00D7\u25A0-\u25FF\u2600-\u27BF]/u;
const iconsIn = (node) => descendants(node).filter((each) => each.kind === "svg").map((each) => each.args[0]);
const shipped = (path) => existsSync(new URL(`../mods/agent-chat/${path.slice("mods/agent-chat/".length)}`, import.meta.url));

test("a call row's success and failure marks are shipped icons, one for each outcome, with no symbol character, and a running call has no icon, only its spinner", () => {
  const { byId } = drawCalls({ chat: { hostState: "idle" } });
  const [done, old, failed, running] = ["call-done-c-ok", "call-done-c-old", "call-error-c-bad", "call-running-c-run"].map((id) => byId.get(id));
  for (const mark of [done, old, failed]) {
    assert.equal(iconsIn(mark).length, 1, JSON.stringify(mark.ids));
    assert.ok(shipped(iconsIn(mark)[0]), iconsIn(mark)[0]);
    assert.doesNotMatch(textIn(mark), SYMBOLS);
  }
  assert.deepEqual(iconsIn(done), iconsIn(old));
  assert.notDeepEqual(iconsIn(done), iconsIn(failed));
  assert.deepEqual(iconsIn(running), []);
  assert.ok(spins(running));
});

test("a ! line's outcome mark is a shipped icon, one for each outcome, with no symbol character in its text", () => {
  const prompt = (id, status) => ({ id, kind: "prompt", display: "expanded", summary: "! x", detail: "! x", output: { text: "out", error: "", status, code: status === "error" ? 1 : 0, took: 5 } });
  const { byId } = drawCalls({ list: [prompt("b-ok", "done"), prompt("b-bad", "error")] });
  const done = byId.get("ran-done-b-ok");
  const failed = byId.get("ran-error-b-bad");
  for (const mark of [done, failed]) {
    assert.equal(iconsIn(mark).length, 1);
    assert.ok(shipped(iconsIn(mark)[0]), iconsIn(mark)[0]);
    assert.doesNotMatch(textIn(mark), SYMBOLS);
  }
  assert.notDeepEqual(iconsIn(done), iconsIn(failed));
});

const markIn = (node) => {
  const mark = descendants(node).find((each) => each.kind === "svg");
  return { icon: mark.args[0], color: mark.calls.findLast(([name]) => name === "text_color")?.[1] };
};

test("a done call or ! run shows a plain check mark in the success color, and a failed one a plain x mark in the failure color", () => {
  const t = palette(fullTheme);
  assert.ok(t.ok !== t.dim && t.ok !== t.blocked && t.ok !== t.foreground, "the theme gives success its own color");
  const success = { icon: "mods/agent-chat/check.svg", color: t.ok };
  const failure = { icon: "mods/agent-chat/x.svg", color: t.blocked };
  const { byId } = drawCalls();
  assert.deepEqual(markIn(byId.get("call-done-c-ok")), success);
  assert.deepEqual(markIn(byId.get("call-done-c-old")), success);
  assert.deepEqual(markIn(byId.get("call-error-c-bad")), failure);
  const prompt = (id, status) => ({ id, kind: "prompt", display: "expanded", summary: "! x", detail: "! x", output: { text: "out", error: "", status, code: status === "error" ? 1 : 0, took: 5 } });
  const ran = drawCalls({ list: [prompt("b-ok", "done"), prompt("b-bad", "error")] }).byId;
  assert.deepEqual(markIn(ran.get("ran-done-b-ok")), success);
  assert.deepEqual(markIn(ran.get("ran-error-b-bad")), failure);
});

test("a finished agent in the crew shows a plain check mark in the success color, a failed one a plain x mark in the failure color, and a waiting one keeps its question mark", () => {
  const t = palette(fullTheme);
  const agent = (agentId, status, waiting) => ({ agentId, type: "worker", description: "Work", status, started: now - 9000, last: now - 1000, tokens: 20, depth: 1, ...(waiting ? { waiting } : {}) });
  const { view } = open({ feed: feed([{ prompt: items()[0], items: items() }], [agent("d1", "done"), agent("f1", "error"), agent("w1", "done", "needs you")]), cards: [] });
  const byId = new Map(descendants(view.render()).flatMap((node) => node.ids.map((id) => [id, node])));
  assert.deepEqual(markIn(byId.get("agent-d1")), { icon: "mods/agent-chat/check.svg", color: t.ok });
  assert.deepEqual(markIn(byId.get("agent-f1")), { icon: "mods/agent-chat/x.svg", color: t.blocked });
  assert.deepEqual(markIn(byId.get("agent-w1")), { icon: "mods/agent-chat/circle-question-mark.svg", color: t.blocked });
});

test("the Copy control and its copied mark each show a shipped icon and no symbol character", () => {
  const list = [{ id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls" }, result: "a", status: "done" }];
  const { view, byId } = drawCalls({ list, open: ["c-sh"] });
  const [button] = copiesIn(byId.get("detail-c-sh"));
  const id = button.ids.find((each) => each.startsWith("copy-")).slice("copy-".length);
  assert.equal(iconsIn(button).length, 1);
  press(button, clipboard());
  const nodes = descendants(view.render());
  const mark = nodes.find((node) => node.ids.includes(`copied-${id}`));
  assert.equal(iconsIn(mark).length, 1);
  assert.notDeepEqual(iconsIn(mark), iconsIn(button), "the copied mark reads apart from the Copy control");
  for (const node of [button, mark]) assert.doesNotMatch(textIn(node), SYMBOLS);
  for (const path of [...iconsIn(button), ...iconsIn(mark)]) assert.ok(shipped(path), path);
});

test("no text in the full panel uses an emoji or a symbol mark, and every icon it draws ships with the mod", () => {
  const { view } = open({ zoomed: true });
  view.feed = feed([{ prompt: items()[0], items: [...items(), { id: "u2", kind: "prompt", display: "expanded", summary: "! x", detail: "! x", output: { text: "", error: "", status: "error", code: 1, took: 5 } }] }], crew());
  view.state = { ...view.state, open: new Map(["u2", ...items().map((item) => item.id)].map((id) => [id, "all"])) };
  const first = descendants(view.render());
  const copy = first.flatMap((node) => node.ids).find((id) => id.startsWith("copy-"));
  view.copied = { id: copy.slice("copy-".length) };
  globalThis.chatRecord.calls = [];
  const nodes = descendants(view.render());
  for (const id of ["ran-error-u2", `copied-${copy.slice("copy-".length)}`, "agent-x2", "viewer-close"]) assert.ok(nodes.some((node) => node.ids.includes(id)), id);
  assert.deepEqual(childTexts().filter((text) => SYMBOLS.test(text)), []);
  const icons = nodes.filter((node) => node.kind === "svg").map((node) => node.args[0]);
  for (const path of icons) assert.ok(shipped(path), path);
});

test("a question card's tab bar draws arrow icons that ship with the mod, and no arrow character in its text", () => {
  const card = ask("toolu_t", [question(), question({ question: "Second?", header: "Other" })]);
  const { view } = open({ cards: [card], answers: new Map([["toolu_t", freshState(card)]]) });
  const tabs = descendants(view.render()).find((node) => node.ids.includes("card-toolu_t-tabs"));
  const icons = iconsIn(tabs);
  for (const name of ["arrow-left", "arrow-right"]) assert.ok(icons.includes(`mods/agent-chat/${name}.svg`), name);
  for (const path of icons) assert.ok(shipped(path), path);
  assert.doesNotMatch(textIn(tabs), /[\u2190-\u21FF]/u);
});

test("every icon the chat code names ships with the mod, the marks and both disclosure states included", () => {
  const source = readFileSync(new URL("../mods/agent-chat/main.js", import.meta.url), "utf8");
  const calls = [...source.matchAll(/\bicon\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)].map((match) => match[1]);
  const names = calls.flatMap((args) => [...args.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  for (const name of ["x", "circle-question-mark", "chevron-right", "chevron-down", "square", "square-check", "circle", "circle-dot", "dot", "check", "copy", "pencil", "arrow-left", "arrow-right"]) assert.ok(names.includes(name), name);
  for (const name of names) assert.ok(existsSync(new URL(`../mods/agent-chat/${name}.svg`, import.meta.url)), name);
});

test("the enabled send button draws its icon in the theme's surface on a translucent background, and in the theme's background on an opaque one", () => {
  for (const [background, ink] of [["#ffffff00", fullTheme.surface], ["#1c1c1e80", fullTheme.surface], [fullTheme.background, fullTheme.background], ["#000000ff", "#000000ff"]]) {
    reset({ theme: () => ({ ...fullTheme, background }) });
    const { view } = open({ text: "Hi" });
    const byId = new Map(descendants(view.render()).flatMap((node) => node.ids.map((id) => [id, node])));
    const send = byId.get("chat-compose-send");
    assert.deepEqual(send.calls.filter(([name]) => name === "disabled"), [["disabled", false]], background);
    assert.deepEqual(send.calls.filter(([name]) => name === "bg"), [["bg", fullTheme.foreground]], background);
    assert.equal(markIn(send).color, ink, background);
    assert.deepEqual(byId.get("agent-chat").calls.filter(([name]) => name === "bg"), [["bg", ink]], `${background}: the chat pane paints the same paper`);
  }
});

test("on the Glass themes' clear background the enabled send button's icon is opaque and reads at 3:1 on the button", () => {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const glass of [{ background: "#ffffff00", surface: "#ffffff", foreground: "#1d1d1f" }, { background: "#1c1c1e00", surface: "#1c1c1e", foreground: "#f5f5f7" }]) {
    reset({ theme: () => ({ ...fullTheme, ...glass }) });
    const { view } = open({ text: "Hi" });
    const send = new Map(descendants(view.render()).flatMap((node) => node.ids.map((id) => [id, node]))).get("chat-compose-send");
    const icon = markIn(send).color, button = send.calls.find(([name]) => name === "bg")[1];
    assert.match(icon, /^#[0-9a-f]{6}$/i, glass.background);
    assert.ok(contrast(icon, button) >= 3, `${glass.background}: ${icon} on ${button}`);
  }
});

const textViews = (node) => descendants(node).filter((each) => each.kind === "markdown");
const pick = (view, text, cx) => view.calls.find(([name]) => name === "on_selection_change")[1](text === undefined ? null : { text }, cx);
const byIdOf = (root) => new Map(descendants(root).flatMap((node) => node.ids.map((id) => [id, node])));

function messageViews() {
  const { view } = open({ cards: [] });
  const shown = textViews(view.render());
  const { byId } = drawCalls();
  const failure = textViews(byId.get("failure-c-bad"));
  const next = (id) => ({ id, kind: "prompt", display: "expanded", summary: "Next", detail: "Next" });
  const list = [
    next("p-a"), { id: "k-x", kind: "thinking", display: "folded", summary: "Think", detail: "Hmm *so*", status: "done" },
    next("p-b"), { id: "b-x", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls", description: "List *it*" }, result: "a\nb", status: "done" },
    next("p-c"), { id: "a-code", kind: "reply", display: "expanded", summary: "Code", detail: "Look:\n\n```js\nx()\n```" },
  ];
  const { byId: more } = drawCalls({ list, open: ["k-x", "b-x"] });
  const extra = ["row-k-x", "row-b-x", "row-a-code"].flatMap((id) => textViews(more.get(id)));
  const { view: ended } = open({ cards: [] });
  ended.chat = { ...ended.chat, end: { kind: "ended", reason: "exit", unsent: [] }, resume: { failure: { error: "state" } } };
  return [...shown, ...failure, ...extra, ...textViews(ended.render())];
}

test("every message text view, from replies, code, prompts, thinking, tool details, errors and notices, is selectable and copies exactly the settled selection", () => {
  const views = messageViews();
  const ids = views.map((each) => each.args[0]);
  for (const prefix of ["md-u1", "md-a1", "md-g1/g1a", "code-md-a-code", "detail-md-b-x", "plain-md-k-x-", "pair-md-h1-", "error-md-e1", "failure-md-c-bad", "chat-composer-note-md", "chat-ended-reason-md", "chat-ended-note-md"]) assert.ok(ids.some((id) => id.startsWith(prefix)), `${prefix} in ${JSON.stringify(ids)}`);
  for (const each of views) {
    assert.ok(each.calls.some(([name, value]) => name === "selectable" && value === true), each.args[0]);
    const cx = clipboard();
    pick(each, "  two words\nand a line ", cx);
    assert.deepEqual(cx.copied, ["  two words\nand a line "], each.args[0]);
  }
});

test("a cleared or blank selection leaves the clipboard alone", () => {
  for (const each of messageViews()) {
    const cx = clipboard();
    for (const text of [undefined, "", "   ", "\n\t"]) pick(each, text, cx);
    pick(each, { not: "text" }, cx);
    assert.deepEqual(cx.copied, [], each.args[0]);
  }
});

test("with Herdr's copy_on_select off a selection copies nothing, and with it on, unset or settings unreadable it copies", () => {
  const cases = [[{ copy_on_select: false }, []], [{ copy_on_select: true }, ["word"]], [{ zoom: 1 }, ["word"]], [null, ["word"]]];
  for (const [settings, copied] of cases) {
    reset({ settings: () => settings });
    const views = messageViews();
    assert.ok(views.length > 0);
    for (const each of views) {
      const cx = clipboard();
      pick(each, "word", cx);
      assert.deepEqual(cx.copied, copied, `${JSON.stringify(settings)} ${each.args[0]}`);
    }
  }
});

test("text that was plain is drawn from its own text unchanged", async () => {
  const { literal } = await import("../mods/agent-chat/panel.js");
  const list = [
    { id: "e-x", kind: "error", display: "expanded", summary: "Bad", detail: "API *error* <500>" },
    { id: "k-x", kind: "thinking", display: "folded", summary: "Think", detail: "# not a heading\n    indented `code`", status: "done" },
    { id: "h-x", kind: "hook", display: "folded", summary: "Hook", event: "Stop", name: "_x_", type: "command", exitCode: 0, output: "- out" },
  ];
  const { byId } = drawCalls({ list, open: ["k-x", "h-x"] });
  const text = (id) => textViews(byId.get(id)).map((each) => each.args[1]);
  assert.deepEqual(text("row-e-x"), [literal("API *error* <500>")]);
  assert.deepEqual(text("detail-k-x"), [literal("# not a heading\n    indented `code`")]);
  assert.ok(text("detail-h-x").includes(literal("_x_")) && text("detail-h-x").includes(literal("- out")), JSON.stringify(text("detail-h-x")));
});

test("a prompt is still drawn as typed, never through the plain-text escape", () => {
  const typed = "Use **bold** and `code` # here";
  const list = [{ id: "p-x", kind: "prompt", display: "expanded", summary: "Use", detail: typed }];
  const { byId } = drawCalls({ list });
  assert.deepEqual(textViews(byId.get("you-p-x")).map((each) => each.args[1]), [typed]);
});

test("the message box and other text fields carry no selection copy", () => {
  const { view } = open({ cards: [], text: "draft" });
  const nodes = descendants(view.render());
  const fields = nodes.filter((node) => node.kind === "Input" || node.kind === "Textarea");
  assert.ok(fields.length > 0);
  for (const field of fields) assert.ok(!descendants(field).some((node) => node.calls.some(([name]) => name === "on_selection_change")), field.kind);
  const box = byIdOf(view.render()).get("chat-compose-field");
  assert.ok(box && textViews(box).length === 0, "nothing in the message box is a selectable text view");
});

function dragSetup() {
  const list = [{ id: "c-sh", kind: "tool", display: "folded", name: "Bash", summary: "Bash: ls", input: { command: "ls" }, result: "a\nb", status: "done" }];
  const { view, byId } = drawCalls({ list, open: ["c-sh"] });
  const handler = (id, name) => byId.get(id).calls.filter(([n]) => n === name).at(-1).at(-1);
  const cx = { ...context(), ...clipboard() };
  return {
    view,
    down: (x, y) => handler("row-c-sh", "on_mouse_down")({ button: "left", click_count: 1, position: { x, y }, modifiers: {} }, cx),
    move: (x, y, pressed = "left") => handler("chat-wheel", "on_window_mouse_move")({ position: { x, y }, local_position: { x, y }, modifiers: {}, ...(pressed ? { pressed_button: pressed } : {}) }, cx),
    click: () => handler("row-c-sh", "on_click")({ click_count: 1, modifiers: {} }, cx),
    open: () => view.state.open?.has("c-sh") === true,
  };
}

test("a drag that selects text in a row does not fold, select or toggle the row, and the next plain click does", () => {
  const drag = dragSetup();
  drag.view.state = { ...drag.view.state, selected: null };
  drag.down(10, 10);
  drag.move(30, 12);
  drag.click();
  assert.ok(drag.open(), "the drag left the row open");
  assert.equal(drag.view.state.selected, null, "the drag selected no row");
  drag.down(10, 10);
  drag.click();
  assert.ok(!drag.open(), "a plain click folds it as before");
  assert.equal(drag.view.state.selected, "c-sh");
});

test("a press with a small jitter, a move with no button held, or a click with no press seen still acts as a click", () => {
  for (const steps of [(d) => { d.down(10, 10); d.move(12, 11); }, (d) => { d.down(10, 10); d.move(60, 60, null); }, (d) => { d.move(60, 60); }]) {
    const drag = dragSetup();
    steps(drag);
    drag.click();
    assert.ok(!drag.open(), steps.toString());
  }
});

test("a drag that ended outside the row does not swallow the next press's click", () => {
  const drag = dragSetup();
  drag.down(10, 10);
  drag.move(200, 200);
  drag.down(10, 10);
  drag.click();
  assert.ok(!drag.open());
});

test("a key pressed on a message row after a drag that ended outside it still acts", () => {
  const drag = dragSetup();
  drag.view.viewer = null;
  drag.view.state = { ...drag.view.state, selected: "c-sh" };
  drag.down(10, 10);
  drag.move(200, 200);
  drag.view.key({ key: "enter", modifiers: {} }, { ...context(), stop_propagation() {} });
  assert.ok(!drag.open(), "Enter folds the selected row");
});

const viewOf = (root, id) => textViews(root).find((each) => each.args[0] === id);
const asked = (id, extra) => ({ id, kind: "question", display: "expanded", status: "answered", summary: "Asked", questions: [question()], attached: [], ...extra });

function cardViews(cards) {
  const { view } = open(cards ? { cards } : {});
  const float = byIdOf(view.render()).get("chat-cards-float");
  const list = [asked("q-own", { answers: { "Which one?": "Mine" }, annotations: { "Which one?": { notes: "Why", preview: "pre" } } }), asked("q-no", { status: "declined", answers: undefined, result: "the user said:\nnot now" })];
  const { byId } = drawCalls({ list, open: ["q-own", "q-no"] });
  const { byId: closed } = drawCalls({ list: [asked("q-line", { answers: { "Which one?": "A" } })] });
  return [...textViews(float), ...["row-q-own", "row-q-no"].flatMap((id) => textViews(byId.get(id))), ...textViews(closed.get("row-q-line"))];
}

test("the question and approval cards and answered question rows draw their text as selectable views that copy exactly the settled selection", () => {
  const views = cardViews();
  const ids = views.map((each) => each.args[0]);
  const want = [
    "card-md-toolu_1-asker", "card-md-toolu_1-header-0", "card-md-toolu_1-question-0", "card-md-toolu_1-label-0-0", "card-md-toolu_1-label-0-1", "card-md-toolu_1-description-0-0", "card-md-toolu_1-preview-0-0",
    "card-md-toolu_p-asker", "card-md-toolu_p-title", "card-md-toolu_p-input-0", "card-md-toolu_p-rules",
    "asked-md-q-own-0-header", "asked-md-q-own-0-question", "asked-md-q-own-0-label-0", "asked-md-q-own-0-description-0", "asked-md-q-own-0-own", "asked-md-q-own-0-note", "asked-md-q-own-0-preview", "asked-md-q-no-why", "asked-md-q-line-0-picks",
  ];
  for (const id of want) assert.ok(ids.includes(id), `${id} in ${JSON.stringify(ids)}`);
  for (const each of views) {
    assert.ok(each.calls.some(([name, value]) => name === "selectable" && value === true), each.args[0]);
    assert.ok(each.calls.some(([name, value]) => name === "raw_html" && value === false), each.args[0]);
    const cx = clipboard();
    pick(each, "  ls -la\n| grep x ", cx);
    assert.deepEqual(cx.copied, ["  ls -la\n| grep x "], each.args[0]);
  }
});

test("a card's cleared or blank selection leaves the clipboard alone, and with copy_on_select off a card copies nothing", () => {
  for (const each of cardViews()) {
    const cx = clipboard();
    for (const text of [undefined, "", "   ", "\n\t"]) pick(each, text, cx);
    assert.deepEqual(cx.copied, [], each.args[0]);
  }
  reset({ settings: () => ({ copy_on_select: false }) });
  const views = cardViews();
  assert.ok(views.length > 0);
  for (const each of views) {
    const cx = clipboard();
    pick(each, "word", cx);
    assert.deepEqual(cx.copied, [], each.args[0]);
  }
});

test("agent text in a card with Markdown or HTML in it is drawn as typed", async () => {
  const { literal, literalLines } = await import("../mods/agent-chat/panel.js");
  const odd = { question: "Run `rm` *now*?", header: "<b>Go</b>", options: [{ label: "**Yes**", description: "[link](http://x) & more", preview: "# not a heading\n    indented" }, { label: "No" }] };
  const command = "if true; then\n  echo *hi*\n\nfi";
  const cards = [ask("q-odd", [odd]), approval({ request_id: "p-odd", tool_name: "Bash", input: { command, description: "Say <hi>" } })];
  const { view } = open({ cards, answers: new Map() });
  const root = view.render();
  const textOf = (id) => viewOf(root, id).args[1];
  assert.equal(textOf("card-md-q-odd-question-0"), literal(odd.question));
  assert.equal(textOf("card-md-q-odd-header-0"), literal(odd.header));
  assert.equal(textOf("card-md-q-odd-label-0-0"), literal("**Yes**"));
  assert.equal(textOf("card-md-q-odd-description-0-0"), literal("[link](http://x) & more"));
  assert.equal(textOf("card-md-q-odd-preview-0-0"), literal(odd.options[0].preview));
  assert.equal(textOf("card-md-p-odd-input-0"), literalLines(command.split("\n")));
  assert.equal(textOf("card-md-p-odd-input-1"), literalLines(["Say <hi>"]));
  assert.ok(!viewOf(root, "card-md-p-odd-input-2"), "the command's lines share one view, so a selection can span them");
});

test("an approval's blank line keeps its own line, and an edit's removed lines and its added lines each share a view of their own", async () => {
  const { literalLines } = await import("../mods/agent-chat/panel.js");
  const cards = [approval({ request_id: "p-ed", tool_name: "Edit", input: { file_path: "/w/a.txt", old_string: "one\ntwo", new_string: "uno\n\ndos" } })];
  const { view } = open({ cards, answers: new Map() });
  const root = view.render();
  const runs = [["/w/a.txt"], ["- one", "- two"], ["+ uno", "+ ", "+ dos"]];
  runs.forEach((lines, n) => assert.equal(viewOf(root, `card-md-p-ed-input-${n}`).args[1], literalLines(lines), String(n)));
  assert.ok(!viewOf(root, "card-md-p-ed-input-3"));
});

test("an edit and a write card for a CRLF file draw one line per line of the file, so the text shows and copies with no added blank line", async () => {
  const { literalLines } = await import("../mods/agent-chat/panel.js");
  const cards = [
    approval({ request_id: "p-crlf", tool_name: "Edit", input: { file_path: "/w/a.txt", old_string: "one\r\ntwo", new_string: "uno\r\n\r\n  dos" } }),
    approval({ request_id: "p-wr", tool_name: "Write", input: { file_path: "/w/b.txt", content: "first\r\nsecond\r\n" } }),
  ];
  const { view } = open({ cards, answers: new Map() });
  const root = view.render();
  [["/w/a.txt"], ["- one", "- two"], ["+ uno", "+ ", "+   dos"]].forEach((lines, n) => assert.equal(viewOf(root, `card-md-p-crlf-input-${n}`).args[1], literalLines(lines), String(n)));
  assert.equal(viewOf(root, "card-md-p-wr-input-1").args[1], literalLines(["+ first", "+ second", "+ "]));
});

function cardDrag(cards, answers) {
  const { view } = open({ cards, answers });
  const cx = { ...context(), ...clipboard(), spawned: 0, spawn() { cx.spawned += 1; } };
  const handler = (id, name) => {
    const node = byIdOf(view.render()).get(id);
    assert.ok(node, `${id} is drawn`);
    return node.calls.filter(([n]) => n === name).at(-1).at(-1);
  };
  return {
    view,
    down: (x, y) => handler("chat-cards-column", "on_mouse_down")({ button: "left", click_count: 1, position: { x, y }, modifiers: {} }, cx),
    move: (x, y) => handler("chat-cards-float", "on_window_mouse_move")({ position: { x, y }, local_position: { x, y }, modifiers: {}, pressed_button: "left" }, cx),
    click: (id) => handler(id, "on_click")({ click_count: 1, modifiers: {} }, cx),
    cx,
  };
}

const TARGETS = ["card-q-d-stop-1", "card-q-d-tab-1", "card-q-d-stop-2", "card-q-d-cancel", "card-p-d-allow", "card-p-d-always", "card-p-d-deny", "card-p-d-stop", "card-p-d-note-row"];
const dragCards = () => {
  const two = () => ask("q-d", [question(), question({ question: "Second?" })]);
  return cardDrag([two(), approval({ request_id: "p-d" })], new Map([["q-d", freshState(two())], ["p-d", freshApproval()]]));
};
const answersOf = (drag) => JSON.stringify([drag.cx.spawned, ...drag.view.answers.entries()]);

test("a plain click on each option, tab and button changes the card's answer state, so the drag test below can see a click", () => {
  for (const id of TARGETS) {
    const drag = dragCards();
    const was = answersOf(drag);
    drag.down(10, 10);
    drag.click(id);
    assert.notEqual(answersOf(drag), was, id);
  }
});

test("a drag that selects text on an option, a tab or a button picks, switches, answers and approves nothing, and the next plain click does", () => {
  const drag = dragCards();
  const was = answersOf(drag);
  for (const id of TARGETS) {
    drag.down(10, 10);
    drag.move(40, 12);
    drag.click(id);
    assert.equal(answersOf(drag), was, id);
  }
  drag.down(10, 10);
  drag.move(11, 11);
  drag.click("card-q-d-stop-1");
  assert.deepEqual(drag.view.answers.get("q-d").picks[0], [1], "a plain click with a small jitter still picks");
  drag.down(10, 10);
  drag.click("card-q-d-tab-1");
  assert.equal(drag.view.answers.get("q-d").tab, 1, "a plain click still switches the tab");
});

test("a drag that ended off a card does not swallow the next press's click on it", () => {
  const card = ask("q-e", [question()]);
  const drag = cardDrag([card], new Map([["q-e", freshState(card)]]));
  drag.down(10, 10);
  drag.move(300, 300);
  drag.down(10, 10);
  drag.click("card-q-e-stop-0");
  assert.deepEqual(drag.view.answers.get("q-e").picks[0], [0]);
});

test("a key pressed on a card after a drag that ended off it still acts", () => {
  const card = ask("q-k", [question()]);
  const drag = cardDrag([card], new Map([["q-k", freshState(card)]]));
  drag.view.viewer = null;
  drag.view.active = "q-k";
  drag.view.zone = "card";
  drag.down(10, 10);
  drag.move(300, 300);
  drag.view.key({ key: "space", modifiers: {} }, { ...drag.cx, stop_propagation() {} });
  assert.deepEqual(drag.view.answers.get("q-k").picks[0], [0], "Space picks the option under the cursor");
});

test("the card's own answer field carries no selection copy", () => {
  const { view } = open({ extra: { typing: { id: "toolu_1", q: 0 } } });
  const card = byIdOf(view.render()).get("card-toolu_1-input");
  assert.ok(card && descendants(card).some((node) => node.kind === "Input"), "the card's field is drawn");
  assert.ok(!descendants(card).some((node) => node.calls.some(([name]) => name === "on_selection_change")));
});
