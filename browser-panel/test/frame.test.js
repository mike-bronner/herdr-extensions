import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `
const make = () => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        globalThis.drawn.push([id, k]);
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const image = () => make(); export const svg = () => make();`,
  "gpui-base": `${element} export const v_flex = () => make(); export const h_flex = () => make(); export const Input = { new: () => make() }; export const InputState = { new: () => { let v = ''; return { on() {}, value: () => v, set_value(x) { v = x; }, set_selected_range() {}, focus() {}, blur() {} }; } };`,
  herdr: ["exec", "run", "focused", "spaces", "panes", "machines", "theme", "window", "layout", "checking", "settings", "hc", "appHome", "readTextFile", "watchFolder", "props"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
  websocket: "export const WebSocket = { connect: async () => { throw new Error('no socket'); } };",
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: Browser } = await import("../mods/browser/main.js");

const TARGET = { address: "t6", machine: null, id: "t6", session: "herdr-t6", since: 1 };
let shownProps;

beforeEach(() => {
  globalThis.drawn = [];
  shownProps = null;
  const stored = new Map();
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)) };
  globalThis.host = {
    checking: () => true,
    window: () => ({ visible: true }),
    settings: () => ({ zoom: 1 }),
    props: () => shownProps,
    layout: () => ({ id: "root", type: "row", children: [{ id: "panel", type: "column", children: [{ id: "panel-body", type: "stack", active: "browser", children: [{ id: "browser", type: "block", content: { mod: "browser" } }] }] }] }),
    run: () => null,
    machines: () => [{ name: null, layout: "ready" }],
    focused: () => ({ space: "s1", tab: "a1", pane: "p1", terminal: "t6", cwd: "/home/me/shop" }),
    spaces: () => [{ id: "s1", machine: null, tabs: [{ id: "a1" }] }],
    panes: () => [{ pane: "p1", terminal: "t6", tab: "a1", cwd: "/home/me/shop" }],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    hc: async () => ({ code: 0, stdout: "{}", stderr: "" }),
  };
});

function shown(props, { live = false } = {}) {
  shownProps = props;
  const b = new Browser();
  const cx = { notify() {}, focus_handle: () => ({ is_focused: () => false, focus() {} }), spawn: () => null, timer: { every() {}, after() {} } };
  b.init({}, cx);
  b.target = TARGET;
  b.folder = "/home/me/shop";
  if (live) b.keep("", { at: Date.now(), os: "Darwin", tools: { agentBrowser: true }, sessions: [{ session: "herdr-t6", namespace: null, pid: 77, port: null, engine: "chrome", url: "https://agent.test/" }], error: null });
  globalThis.drawn = [];
  b.render(cx);
  return globalThis.drawn;
}

const framed = (drawn) => drawn.some(([id, k]) => id === "browser" && k === "border_1");
const pageCorners = (drawn) => drawn.filter(([id, k]) => id === "browser-page" && k === "rounded_b").length;

for (const [props, frame] of [[null, true], [{}, true], [{ bare: false }, true], [{ bare: true }, false]]) {
  test(`render draws the Browser's own frame ${frame ? "with" : "without"} props ${JSON.stringify(props)}`, () => {
    assert.equal(framed(shown(props)), frame);
  });
}

test("a running page draws the Browser frame only when not bare, around the page it shows", () => {
  for (const props of [null, { bare: true }]) {
    const drawn = shown(props, { live: true });
    assert.equal(pageCorners(drawn), 1, JSON.stringify(props));
    assert.equal(framed(drawn), props === null);
  }
});
