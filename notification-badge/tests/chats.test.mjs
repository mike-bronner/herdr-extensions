import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { clickCommand, notifierArgs } from "../mods/agent-alerts/banner.js";
import { HOSTED, chatAgents, chatStatus, hostOf, withChats } from "../mods/agent-alerts/chats.js";
import { bannerFocus, bannerKey, compare, focusOf, jumpTo, movedOn, needsYou } from "../mods/agent-alerts/watch.js";

const S1 = "11111111-2222-4333-8444-555555555555";
const S2 = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const chatPane = (pane, tab = "tab-c") => ({ pane, mod: "agent-chat", terminal: null, tab, title: "agent-chat", name: null });
const host = (address, session, status, more = {}) => ({ address, state: "live", status, labels: { "agent-chat.session": session }, report: { title: "Fix the login" }, ...more });
const agent = (address, status, more = {}) => ({ address, status, tab: `tab-${address}`, space_name: "api", tab_name: "Tab 2", title: "Rename the billing job", program: { name: "Claude Code" }, ...more });
const spaces = [{ id: "s1", name: "web", tabs: [{ id: "tab-c", name: "Chat" }, { id: "tab-t1", name: "Tab 2" }] }];
const world = (status, more = {}) => ({
  panes: [chatPane("p1")],
  terminals: [host("t9", S1, status)],
  hosted: { p1: { session: S1, machine: null } },
  spaces,
  ...more,
});
const watched = (agents, live) => withChats(agents, chatAgents(live), live);

test("HOSTED names the record agent-chat shares", () => {
  assert.equal(HOSTED, "agent-chat.hosted");
});

test("a chat pane whose host is blocked counts on the badge beside the blocked terminal agents", () => {
  const list = watched([agent("t1", "blocked"), agent("t2", "working")], world("blocked"));
  assert.equal(needsYou(list, world("blocked").terminals), 2);
  assert.equal(needsYou(watched([agent("t1", "blocked")], world("working")), []), 1);
});

test("the badge drops when the chat no longer waits", () => {
  for (const status of ["working", "idle"]) assert.equal(needsYou(watched([], world(status)), []), 0, status);
});

test("a chat row carries the host's address and status, the pane's place and the chat's title", () => {
  assert.deepEqual(chatAgents(world("blocked")), [{
    address: "t9", status: "blocked", chat: true, pane: "p1", tab: "tab-c", tabs: ["tab-c"], space_name: "web", tab_name: "Chat",
    title: "Fix the login", pane_name: null, program: { name: "Agent chat" },
  }]);
});

test("a chat's title falls back to the pane's name, then to Agent chat, and an unknown tab leaves the place empty", () => {
  const named = world("blocked", { panes: [{ ...chatPane("p1", "gone"), name: "Billing" }], terminals: [host("t9", S1, "blocked", { report: {} })] });
  assert.deepEqual(chatAgents(named).map(({ title, pane_name, space_name, tab_name }) => ({ title, pane_name, space_name, tab_name })), [{ title: "Billing", pane_name: "Billing", space_name: "", tab_name: "" }]);
  const bare = world("blocked", { terminals: [host("t9", S1, "blocked", { report: null })] });
  assert.equal(chatAgents(bare)[0].title, "Agent chat");
});

test("a host that already shows in agents() is counted once, as the terminal agent", () => {
  const list = watched([agent("t9", "blocked")], world("blocked"));
  assert.deepEqual(list.map((a) => a.address), ["t9"]);
  assert.equal(list[0].chat, undefined);
  assert.equal(needsYou(list, []), 1);
});

test("two chat panes that point at the same host count once", () => {
  const live = world("blocked", { panes: [chatPane("p1"), chatPane("p2")], hosted: { p1: { session: S1 }, p2: { session: S1 } } });
  assert.deepEqual(chatAgents(live).map((c) => c.pane), ["p1"]);
  assert.equal(needsYou(watched([], live), []), 1);
});

test("with two chat panes on one session in different tabs, either pane on screen stops the jump", () => {
  const live = world("blocked", { panes: [chatPane("p1", "tab-c"), chatPane("p2", "tab-d"), chatPane("p3", "tab-d")], hosted: { p1: { session: S1 }, p2: { session: S1 }, p3: { session: S1 } } });
  const list = watched([agent("t3", "blocked", { tab: "tab-t1" })], live);
  assert.deepEqual(chatAgents(live).map((c) => c.tabs), [["tab-c", "tab-d"]]);
  assert.equal(needsYou(list, []), 2);
  assert.equal(jumpTo(activation(list, { focus: { tab: "tab-c" } })), null);
  assert.equal(jumpTo(activation(list, { focus: { tab: "tab-d" } })), null);
  assert.deepEqual(jumpTo(activation(list, { focus: { tab: "tab-x" } })), ["pane.focus", { pane: "p1" }]);
  const banners = new Map([["t9", bannerKey("blocked", ["pane.focus", { pane: "p1" }])]]);
  assert.equal(bannerFocus(banners, list, { tab: "tab-x" }, { tab: "tab-d", terminal: null }), true);
});

test("two chats with their own hosts each count", () => {
  const live = world("blocked", {
    panes: [chatPane("p1"), chatPane("p2")],
    terminals: [host("t9", S1, "blocked"), host("t8", S2, "blocked")],
    hosted: { p1: { session: S1 }, p2: { session: S2 } },
  });
  assert.equal(needsYou(watched([], live), []), 2);
});

test("a host with no chat pane adds nothing", () => {
  assert.deepEqual(chatAgents(world("blocked", { panes: [] })), []);
  assert.deepEqual(chatAgents(world("blocked", { panes: [{ pane: "p1", terminal: "t9", tab: "tab-c" }] })), []);
});

test("a chat pane with no live host adds nothing", () => {
  assert.deepEqual(chatAgents(world("blocked", { terminals: [] })), []);
  assert.deepEqual(chatAgents(world("blocked", { terminals: [host("t9", S1, "blocked", { state: "ended" })] })), []);
  assert.deepEqual(chatAgents(world("blocked", { terminals: [host("t9", S2, "blocked")] })), []);
  assert.deepEqual(chatAgents(world("blocked", { terminals: [host("", S1, "blocked")] })), []);
  assert.deepEqual(chatAgents(world("blocked", { terminals: [host(null, S1, "blocked")] })), []);
  assert.deepEqual(chatAgents(world(null)), []);
  assert.deepEqual(chatAgents(world("unknown")), []);
});

test("a missing or malformed shared record adds nothing and throws nothing", () => {
  for (const hosted of [undefined, null, "p1", 7, [], [{ session: S1 }], {}, { p1: null }, { p1: "x" }, { p1: {} }, { p1: { session: "not-a-uuid" } }, { p1: { session: "" } }, { p1: { session: 5 } }]) {
    assert.deepEqual(chatAgents(world("blocked", { hosted })), [], JSON.stringify(hosted));
  }
});

test("a session of any shape adds nothing and throws nothing, and a blocked terminal agent beside it still counts, alerts and jumps", () => {
  const throwing = { get session() { throw new Error("bad record"); } };
  const sessions = [{ toString: 1 }, { toString: () => S1 }, Object.create(null), [S1], Symbol("s"), 12n, true, () => S1, `${S1}\n`, ` ${S1}`];
  for (const session of sessions) {
    const live = world("blocked", { hosted: { p1: { session } } });
    assert.deepEqual(chatAgents(live), [], String(typeof session));
    const list = watched([agent("t1", "blocked")], live);
    assert.equal(needsYou(list, live.terminals), 1);
    assert.deepEqual(compare(new Map([["t1", "working"]]), list, live.terminals, false).alerts.map((a) => a.focus), [["agent.focus", { terminal: "t1" }]]);
    assert.deepEqual(jumpTo(activation(list, { focus: { tab: "tab-x" } })), ["agent.focus", { terminal: "t1" }]);
  }
  assert.deepEqual(chatAgents(world("blocked", { hosted: { p1: throwing } })), []);
  const trap = new Proxy({}, { has() { throw new Error("trap"); }, getOwnPropertyDescriptor() { throw new Error("trap"); } });
  assert.deepEqual(chatAgents(world("blocked", { hosted: trap })), []);
});

test("a record with no session never pairs with a live blocked terminal that has no session label", () => {
  const bare = { address: "t7", state: "live", status: "blocked", labels: {} };
  const unlabelled = { address: "t6", state: "live", status: "blocked" };
  for (const hosted of [{ p1: {} }, { p1: { session: undefined } }, { p1: { session: null } }, {}]) {
    const live = world("blocked", { terminals: [bare, unlabelled], hosted });
    assert.deepEqual(chatAgents(live), [], JSON.stringify(hosted));
    assert.equal(hostOf(live.terminals, hosted, "p1"), null);
  }
});

test("only the pane's own entry in the record counts, not one it inherits", () => {
  assert.deepEqual(chatAgents(world("blocked", { panes: [chatPane("toString")], hosted: Object.create({ toString: { session: S1 } }) })), []);
});

test("missing or malformed lists add nothing and throw nothing", () => {
  for (const broken of [{ panes: undefined }, { panes: null }, { panes: "x" }, { panes: [null, 3] }, { terminals: undefined }, { terminals: {} }, { terminals: [null, "t9"] }]) {
    assert.deepEqual(chatAgents(world("blocked", broken)), [], JSON.stringify(broken));
  }
  for (const spaces of [undefined, null, [null, { tabs: null }, { tabs: [null] }]]) {
    assert.equal(chatAgents(world("blocked", { spaces }))[0].tab_name, "", JSON.stringify(spaces));
  }
  assert.deepEqual(chatAgents({}), []);
  assert.deepEqual(withChats(undefined, []), []);
  assert.deepEqual(withChats(null, chatAgents(world("blocked"))).map((a) => a.address), ["t9"]);
});

test("terminal agents and their sub-agents count as before when chats are present", () => {
  const terminals = [{ address: "t1" }, { address: "t2", parent: "t1" }, ...world("blocked").terminals];
  const list = watched([agent("t1", "blocked"), agent("t2", "blocked"), null], world("blocked"));
  assert.equal(needsYou(list, terminals), 2);
  assert.equal(needsYou(watched([agent("t1", "blocked"), agent("t2", "blocked")], world("blocked", { panes: [] })), terminals), 1);
});

test("a turn that is not a whole number reads idle, not done", () => {
  for (const turn of [2.5, "3", NaN, Infinity, -1, null]) assert.equal(chatStatus({ status: "idle", turn, labels: {} }), "idle", String(turn));
});

test("a blank title falls back to the pane's name", () => {
  for (const title of ["", "   ", "\n\t"]) {
    const live = world("blocked", { panes: [{ ...chatPane("p1"), name: "Billing" }], terminals: [host("t9", S1, "blocked", { report: { title } })] });
    assert.equal(chatAgents(live)[0].title, "Billing", JSON.stringify(title));
  }
});

test("a pane id with shell characters comes out of the click command unchanged", () => {
  const pane = `p1'; echo "$(false)" \`true\` & | ; $HOME * \\ '"'`;
  const live = world("blocked", { panes: [chatPane(pane)], hosted: { [pane]: { session: S1 } } });
  const [alert] = compare(new Map(), watched([], live), [], false).alerts;
  const output = execFileSync("/bin/sh", ["-c", clickCommand("/bin/echo", alert.focus)], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(output.slice("do pane.focus ".length)), { pane });
});

test("a chat's status reads done after a turn nobody has looked at, and idle once seen", () => {
  assert.equal(chatStatus({ status: "idle", turn: 3, labels: {} }), "done");
  assert.equal(chatStatus({ status: "idle", turn: 3, labels: { "herdr.seen": "3" } }), "idle");
  assert.equal(chatStatus({ status: "idle", turn: 0, labels: {} }), "idle");
  assert.equal(chatStatus({ status: "idle" }), "idle");
  assert.equal(chatStatus({ status: "working" }), "working");
  assert.equal(chatStatus({ status: "blocked" }), "blocked");
  assert.equal(chatStatus({ status: "done" }), null);
  assert.equal(chatStatus(null), null);
});

test("hostOf takes the live host that carries the pane's session", () => {
  const terminals = [host("t1", S1, "idle", { state: "ended" }), host("t2", S1, "working")];
  assert.equal(hostOf(terminals, { p1: { session: S1 } }, "p1").address, "t2");
  assert.equal(hostOf(terminals, { p1: { session: S1 } }, "p2"), null);
});

test("with Herdr in the background, a chat that starts to need you posts one banner", () => {
  const first = compare(new Map([["t9", "working"]]), watched([], world("blocked")), [], false);
  assert.deepEqual(first.alerts, [{
    address: "t9", status: "blocked", title: "Agent chat needs you", subtitle: "web › Chat", body: "Fix the login", focus: ["pane.focus", { pane: "p1" }],
  }]);
  assert.deepEqual(compare(first.statuses, watched([], world("blocked")), [], false).alerts, []);
});

test("with Herdr in the background, a chat that finishes its turn posts one finished banner", () => {
  const done = world("idle", { terminals: [host("t9", S1, "idle", { turn: 2, labels: { "agent-chat.session": S1 } })] });
  const { alerts, statuses } = compare(new Map([["t9", "working"]]), watched([], done), [], false);
  assert.deepEqual(alerts.map((a) => [a.title, a.status]), [["Agent chat finished", "done"]]);
  assert.deepEqual(compare(statuses, watched([], done), [], false).alerts, []);
});

test("with Herdr active, a chat posts no banner", () => {
  assert.deepEqual(compare(new Map([["t9", "working"]]), watched([], world("blocked")), [], true).alerts, []);
});

const p1 = ["pane.focus", { pane: "p1" }];

test("a chat's banner goes away when the chat moves on or its host goes", () => {
  const banners = new Map([["t9", bannerKey("blocked", p1)]]);
  const seen = world("idle", { terminals: [host("t9", S1, "idle", { turn: 2, labels: { "agent-chat.session": S1, "herdr.seen": "2" } })] });
  assert.deepEqual(movedOn(banners, compare(null, watched([], world("blocked")), [], false).keys), []);
  assert.deepEqual(movedOn(banners, compare(null, watched([], world("working")), [], false).keys), ["t9"]);
  assert.deepEqual(movedOn(new Map([["t9", bannerKey("done", p1)]]), compare(null, watched([], seen), [], false).keys), ["t9"]);
  assert.deepEqual(movedOn(banners, compare(null, watched([], world("blocked", { terminals: [] })), [], false).keys), ["t9"]);
});

test("a chat's banner goes away when the chat moves to another pane with the same status", () => {
  const [alert] = compare(new Map(), watched([], world("blocked")), [], false).alerts;
  const banners = new Map([[alert.address, bannerKey(alert.status, alert.focus)]]);
  const moved = world("blocked", { panes: [chatPane("p2", "tab-d")], hosted: { p2: { session: S1 } } });
  assert.deepEqual(movedOn(banners, compare(null, watched([], world("blocked")), [], false).keys), []);
  assert.deepEqual(movedOn(banners, compare(null, watched([], moved), [], false).keys), ["t9"]);
});

test("a chat's banner click runs pane.focus on its pane through the shell", () => {
  const [alert] = compare(new Map(), watched([], world("blocked")), [], false).alerts;
  const output = execFileSync("/bin/sh", ["-c", clickCommand("/bin/echo", alert.focus)], { encoding: "utf8" });
  assert.equal(output, `do pane.focus {"pane":"p1"}\n`);
  assert.ok(notifierArgs(alert, clickCommand("/bin/echo", alert.focus)).includes("-execute"));
});

test("a terminal agent's banner click still runs agent.focus on its terminal", () => {
  const [alert] = compare(new Map(), [agent("vps/t1", "blocked")], [], false).alerts;
  assert.deepEqual(alert.focus, ["agent.focus", { terminal: "vps/t1" }]);
  assert.equal(execFileSync("/bin/sh", ["-c", clickCommand("/bin/echo", alert.focus)], { encoding: "utf8" }), `do agent.focus {"terminal":"vps/t1"}\n`);
});

test("focusOf leads to a chat's pane and to a terminal agent's terminal", () => {
  assert.deepEqual(focusOf(chatAgents(world("blocked"))[0]), ["pane.focus", { pane: "p1" }]);
  assert.deepEqual(focusOf(agent("t1", "blocked")), ["agent.focus", { terminal: "t1" }]);
});

const activation = (agents, more = {}) => ({ was: false, win: { active: true }, focus: { tab: "tab-t1" }, agents, terminals: [], banners: new Map(), now: 10_000, clickedAt: null, ...more });

test("Herdr coming to the front jumps to a waiting chat's pane", () => {
  assert.deepEqual(jumpTo(activation(watched([agent("t1", "working")], world("blocked")))), ["pane.focus", { pane: "p1" }]);
});

test("the jump takes the first waiting agent in space, tab and pane order, chat or terminal", () => {
  const layout = [
    { id: "s1", name: "web", tabs: [{ id: "tab-a", name: "A" }, { id: "tab-b", name: "B" }] },
    { id: "s2", name: "api", tabs: [{ id: "tab-z", name: "Z" }] },
  ];
  const term = (address, pane, tab) => agent(address, "blocked", { pane, tab });
  const at = (chatTab, panes) => world("blocked", { spaces: layout, panes, hosted: { p1: { session: S1 } }, ...(chatTab ? {} : {}) });
  const chatIn = (tab) => chatPane("p1", tab);
  const order = (agents, live) => watched(agents, live).map((a) => a.address);

  const chatFirst = at(null, [chatIn("tab-a"), { pane: "q1", tab: "tab-b" }, { pane: "q2", tab: "tab-z" }]);
  assert.deepEqual(order([term("t1", "q1", "tab-b"), term("t2", "q2", "tab-z")], chatFirst), ["t9", "t1", "t2"]);
  assert.deepEqual(jumpTo(activation(watched([term("t1", "q1", "tab-b"), term("t2", "q2", "tab-z")], chatFirst), { focus: { tab: "tab-x" } })), ["pane.focus", { pane: "p1" }]);

  const chatMiddle = at(null, [{ pane: "q1", tab: "tab-a" }, chatIn("tab-b"), { pane: "q2", tab: "tab-z" }]);
  assert.deepEqual(order([term("t1", "q1", "tab-a"), term("t2", "q2", "tab-z")], chatMiddle), ["t1", "t9", "t2"]);
  assert.deepEqual(jumpTo(activation(watched([term("t1", "q1", "tab-a"), term("t2", "q2", "tab-z")], chatMiddle), { focus: { tab: "tab-x" } })), ["agent.focus", { terminal: "t1" }]);

  const chatLast = at(null, [{ pane: "q1", tab: "tab-a" }, { pane: "q2", tab: "tab-a" }, chatIn("tab-z")]);
  assert.deepEqual(order([term("t1", "q1", "tab-a"), term("t2", "q2", "tab-a")], chatLast), ["t1", "t2", "t9"]);

  const samePaneOrder = at(null, [{ pane: "q1", tab: "tab-a" }, chatIn("tab-a"), { pane: "q2", tab: "tab-a" }]);
  assert.deepEqual(order([term("t1", "q1", "tab-a"), term("t2", "q2", "tab-a")], samePaneOrder), ["t1", "t9", "t2"]);
});

test("the jump visits two chats in space, tab and pane order when the panes are listed in another order", () => {
  const layout = [
    { id: "s1", name: "web", tabs: [{ id: "tab-a", name: "A" }, { id: "tab-b", name: "B" }] },
    { id: "s2", name: "api", tabs: [{ id: "tab-z", name: "Z" }] },
  ];
  const two = (later, first, firstStatus = "blocked") => ({
    spaces: layout,
    panes: [chatPane("p2", later), chatPane("p1", first)],
    terminals: [host("t2", S2, "blocked"), host("t1", S1, firstStatus)],
    hosted: { p1: { session: S1 }, p2: { session: S2 } },
  });
  for (const [later, first] of [["tab-z", "tab-a"], ["tab-b", "tab-a"]]) {
    const live = two(later, first);
    assert.deepEqual(watched([], live).map((a) => a.address), ["t1", "t2"], later);
    assert.deepEqual(jumpTo(activation(watched([], live), { focus: { tab: "tab-x" } })), ["pane.focus", { pane: "p1" }], later);
    const answered = two(later, first, "working");
    assert.deepEqual(jumpTo(activation(watched([], answered), { focus: { tab: first } })), ["pane.focus", { pane: "p2" }], later);
  }
});

test("terminal agents keep their own order around chats, and a chat on an unknown tab comes last", () => {
  const unknown = world("blocked", { panes: [chatPane("p1", "gone")] });
  assert.deepEqual(watched([agent("t1", "blocked"), agent("t3", "blocked")], unknown).map((a) => a.address), ["t1", "t3", "t9"]);
  const placed = world("blocked", { panes: [chatPane("p1", "tab-t1")] });
  assert.deepEqual(watched([agent("t5", "blocked", { tab: "gone" }), agent("t3", "blocked", { tab: "gone" })], placed).map((a) => a.address), ["t5", "t3", "t9"]);
});

test("no jump when the chat on screen waits or has its banner up", () => {
  const blocked = watched([agent("t3", "blocked")], world("blocked"));
  assert.equal(jumpTo(activation(blocked, { focus: { tab: "tab-c" } })), null);
  const finished = watched([agent("t3", "blocked")], world("idle", { terminals: [host("t9", S1, "idle", { turn: 1, labels: { "agent-chat.session": S1 } })] }));
  assert.equal(jumpTo(activation(finished, { focus: { tab: "tab-c" }, banners: new Map([["t9", "done"]]) })), null);
  assert.deepEqual(jumpTo(activation(finished, { focus: { tab: "tab-c" } })), ["agent.focus", { terminal: "t3" }]);
});

test("a banner click that lands on a chat's tab counts as a banner click", () => {
  const list = watched([agent("t1", "working")], world("blocked"));
  const banners = new Map([["t9", "blocked"]]);
  assert.equal(bannerFocus(banners, list, { tab: "tab-t1", terminal: "t1" }, { tab: "tab-c", terminal: null }), true);
  assert.equal(bannerFocus(new Map(), list, { tab: "tab-t1", terminal: "t1" }, { tab: "tab-c", terminal: null }), false);
});
