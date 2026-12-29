import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { badgeText, bannerKey, bannerText, compare, dockTarget, movedOn, badgeCount, quote, readable, topLevelAgents } from "../mods/agent-alerts/watch.js";

const agent = (address, status, more = {}) => ({
  address,
  status,
  tab: `tab-${address}`,
  space_name: "api",
  tab_name: "Tab 2",
  title: "Rename the billing job",
  program: { name: "Claude Code" },
  ...more,
});
const before = (entries) => new Map(entries);
const inBackground = false;
const herdrActive = true;

test("leaves out sub-agents, empty entries and missing lists", () => {
  const agents = [agent("t1", "blocked"), agent("t2", "blocked"), null, { status: "blocked" }];
  const terminals = [{ address: "t1" }, { address: "t2", parent: "t1" }, null];
  assert.deepEqual(topLevelAgents(agents, terminals).map((a) => a.address), ["t1"]);
  assert.deepEqual(topLevelAgents(undefined, undefined), []);
  assert.deepEqual(topLevelAgents(null, null), []);
});

test("the badge counts agents in status blocked or done, and never working or idle ones", () => {
  const agents = ["blocked", "working", "done", "idle", "blocked"].map((status, i) => agent(`t${i}`, status));
  assert.equal(badgeCount(agents, []), 3);
  assert.equal(badgeCount([agent("t1", "working"), agent("t2", "idle")], []), 0);
});

test("the badge leaves out done sub-agents", () => {
  const terminals = [{ address: "t2", parent: "t1" }];
  assert.equal(badgeCount([agent("t1", "done"), agent("t2", "done")], terminals), 1);
});

test("the badge leaves out sub-agents, the terminals that have a parent", () => {
  const terminals = [{ address: "t1" }, { address: "t2", parent: "t1" }];
  assert.equal(badgeCount([agent("t1", "blocked"), agent("t2", "blocked")], terminals), 1);
});

test("the badge counts agents on other machines by their full address", () => {
  const terminals = [{ address: "t7", parent: "t1" }];
  assert.equal(badgeCount([agent("vps/t7", "blocked"), agent("t7", "blocked")], terminals), 1);
});

test("the badge counts zero with no agents or terminals, and skips empty entries", () => {
  assert.equal(badgeCount(undefined, undefined), 0);
  assert.equal(badgeCount(null, null), 0);
  assert.equal(badgeCount([], []), 0);
  assert.equal(badgeCount([null, agent("t1", "blocked")], [null, undefined]), 1);
});

test("the badge shows the count, and clears at zero", () => {
  assert.equal(badgeText(3), "3");
  assert.equal(badgeText(1), "1");
  assert.equal(badgeText(0), null);
});

test("the first check after start posts nothing", () => {
  const { statuses, alerts } = compare(null, [agent("t1", "blocked"), agent("t2", "done")], [], inBackground);
  assert.deepEqual(alerts, []);
  assert.deepEqual([...statuses], [["t1", "blocked"], ["t2", "done"]]);
});

test("an agent that first shows up after the first check, already blocked, gets a banner", () => {
  const { alerts } = compare(before([["t1", "working"]]), [agent("t1", "working"), agent("t9", "blocked")], [], inBackground);
  assert.deepEqual(alerts.map((a) => [a.address, a.title]), [["t9", "Claude Code needs you"]]);
});

test("an agent that first shows up after the first check in any other status gets no banner", () => {
  for (const status of ["working", "done", "idle"]) {
    assert.deepEqual(compare(new Map(), [agent("t9", status)], [], inBackground).alerts, [], status);
  }
});

test("alerts when an agent starts needing you", () => {
  for (const was of ["working", "done", "idle"]) {
    const { alerts } = compare(before([["t1", was]]), [agent("t1", "blocked")], [], inBackground);
    assert.deepEqual(alerts, [{ address: "t1", status: "blocked", title: "Claude Code needs you", subtitle: "api › Tab 2", body: "Rename the billing job", focus: ["agent.focus", { terminal: "t1" }] }]);
  }
});

test("does not alert again while an agent stays blocked", () => {
  assert.deepEqual(compare(before([["t1", "blocked"]]), [agent("t1", "blocked")], [], inBackground).alerts, []);
});

test("a finish while Herdr is in the background gets a banner", () => {
  for (const now of ["done", "idle"]) {
    const { alerts } = compare(before([["t1", "working"]]), [agent("t1", now)], [], inBackground);
    assert.deepEqual(alerts.map((a) => [a.title, a.status]), [["Claude Code finished", now]]);
  }
});

test("while Herdr is active, no banner of either kind goes out, and statuses are still recorded", () => {
  for (const was of ["working", "done", "idle", undefined]) {
    const last = before(was ? [["t1", was]] : []);
    const { alerts, statuses } = compare(last, [agent("t1", "blocked")], [], herdrActive);
    assert.deepEqual(alerts, [], String(was));
    assert.deepEqual([...statuses], [["t1", "blocked"]]);
  }
  for (const now of ["done", "idle"]) {
    assert.deepEqual(compare(before([["t1", "working"]]), [agent("t1", now)], [], herdrActive).alerts, [], now);
  }
});

test("an alert that arose while Herdr was active is dropped, not posted once Herdr goes to the background", () => {
  const list = [agent("t1", "blocked"), agent("t2", "done")];
  const whileActive = compare(before([["t1", "working"], ["t2", "working"]]), list, [], herdrActive);
  assert.deepEqual(whileActive.alerts, []);
  const afterwards = compare(whileActive.statuses, list, [], inBackground);
  assert.deepEqual(afterwards.alerts, []);
  assert.equal(badgeCount(list, []), 2);
});

test("an agent that needs you again after Herdr goes to the background gets a banner", () => {
  const whileActive = compare(before([["t1", "working"]]), [agent("t1", "blocked")], [], herdrActive);
  const working = compare(whileActive.statuses, [agent("t1", "working")], [], inBackground);
  const { alerts } = compare(working.statuses, [agent("t1", "blocked")], [], inBackground);
  assert.deepEqual(alerts.map((a) => [a.address, a.title]), [["t1", "Claude Code needs you"]]);
});

test("a finish counts only after working", () => {
  for (const was of ["blocked", "idle", "done"]) {
    assert.deepEqual(compare(before([["t1", was]]), [agent("t1", "done")], [], inBackground).alerts, [], was);
  }
  assert.deepEqual(compare(before([["t1", "idle"]]), [agent("t1", "working")], [], inBackground).alerts, []);
});

test("a blocked sub-agent stays silent", () => {
  const terminals = [{ address: "t2", parent: "t1" }];
  const { alerts, statuses } = compare(before([["t2", "working"]]), [agent("t2", "blocked")], terminals, inBackground);
  assert.deepEqual(alerts, []);
  assert.equal(statuses.has("t2"), false);
});

test("an agent that leaves the list is forgotten", () => {
  assert.deepEqual([...compare(before([["t1", "working"]]), [], [], inBackground).statuses], []);
});

test("the banner falls back when names are missing", () => {
  const bare = { address: "t4", app: "pi", program: null, title: "", pane_name: null, space_name: "", tab_name: "Tab 1" };
  assert.deepEqual(bannerText(bare, "finished"), { title: "pi finished", subtitle: "Tab 1", body: "t4" });
  assert.deepEqual(bannerText({ address: "t5", pane_name: "server" }, "blocked"), { title: "Agent needs you", subtitle: "", body: "server" });
});

test("banner text drops leading characters terminal-notifier cannot read", () => {
  assert.equal(readable("[WIP] login"), "WIP] login");
  assert.equal(readable(' "(1) {x} -- <y> \\z'), "1) {x} -- <y> \\z");
  assert.equal(readable("--force"), "force");
  assert.equal(readable("it's [fine]"), "it's [fine]");
  assert.equal(readable(null), "");
  const odd = { address: "t4", program: { name: "-pi" }, app: "pi", space_name: "(api", tab_name: "{Tab", title: "[]" };
  assert.deepEqual(bannerText(odd, "blocked"), { title: "pi needs you", subtitle: "api › Tab", body: "]" });
  const empty = { address: "t5", program: { name: "[(" }, space_name: '"', tab_name: "-", title: "-", pane_name: "(" };
  assert.deepEqual(bannerText(empty, "finished"), { title: "Agent finished", subtitle: "", body: "t5" });
});

test("a banner moves on when its agent's status changes or the agent goes", () => {
  const key = (address, status) => [address, bannerKey(status, ["agent.focus", { terminal: address }])];
  const banners = before([key("t1", "blocked"), key("t2", "done"), key("t3", "blocked")]);
  const { keys } = compare(null, [agent("t1", "blocked"), agent("t2", "idle")], [], inBackground);
  assert.deepEqual(movedOn(banners, keys), ["t2", "t3"]);
});

test("quoting survives the shell for any text", () => {
  for (const text of ["t1", "it's", `{"terminal":"t1"}`, "$(rm -rf ~) `x` ; | &", "'"]) {
    assert.equal(execFileSync("/bin/sh", ["-c", `printf %s ${quote(text)}`], { encoding: "utf8" }), text);
  }
});

const placed = (address, status, pane, tab) => agent(address, status, { pane, tab });
const live = {
  spaces: [{ id: "s1", tabs: [{ id: "a" }, { id: "b" }] }, { id: "s2", tabs: [{ id: "c" }] }],
  panes: [{ pane: "p3" }, { pane: "p1" }, { pane: "p2" }, { pane: "p4" }],
};

test("the first waiting one follows the sidebar's published order, past entries that no longer wait or are gone", () => {
  const agents = [placed("t1", "blocked", "p1", "a"), placed("t2", "working", "p2", "a"), placed("t3", "blocked", "p3", "c")];
  assert.equal(dockTarget(agents, [], ["gone", "p2", "p3", "p1"], live).address, "t3");
});

test("without a published order, or with none of it still waiting, the first waiting one is first by space, then tab, then pane", () => {
  const agents = [placed("t3", "blocked", "p3", "c"), placed("t2", "blocked", "p2", "b"), placed("t4", "blocked", "p4", "a"), placed("t1", "blocked", "p1", "a")];
  for (const shown of [undefined, null, "p3", {}, [], ["gone"]]) assert.equal(dockTarget(agents, [], shown, live).address, "t1", String(shown));
});

test("a waiting one with no known place comes after the placed ones, in list order", () => {
  const agents = [placed("t8", "blocked", "p8", "x"), placed("t9", "blocked", "p9", undefined), placed("t3", "blocked", "p3", "c")];
  assert.equal(dockTarget(agents, [], null, live).address, "t3");
  assert.equal(dockTarget(agents.slice(0, 2), [], null, live).address, "t8");
  assert.equal(dockTarget(agents.slice(0, 2), [], null, {}).address, "t8");
});

test("sub-agents and agents that do not wait are never the first waiting one, and with nothing waiting there is none", () => {
  const agents = [placed("t1", "blocked", "p1", "a"), placed("t2", "blocked", "p2", "a")];
  assert.equal(dockTarget(agents, [{ address: "t1", parent: "t2" }], ["p1", "p2"], live).address, "t2");
  assert.equal(dockTarget([placed("t1", "working", "p1", "a")], [], ["p1"], live), null);
  assert.equal(dockTarget(undefined, undefined, undefined, undefined), null);
});

test("the fallback order puts an earlier tab of a space first, even when its pane comes later in the pane list", () => {
  const agents = [placed("t2", "blocked", "p2", "b"), placed("t4", "blocked", "p4", "a")];
  assert.equal(dockTarget(agents, [], null, live).address, "t4");
  assert.equal(dockTarget(agents, [], null, { panes: live.panes, spaces: [{ id: "s1", tabs: [{ id: "b" }, { id: "a" }] }] }).address, "t2");
});

test("with none blocked, the Dock target is the first done one by space, then tab, then pane", () => {
  const agents = [placed("t3", "done", "p3", "c"), placed("t2", "working", "p2", "a"), placed("t4", "done", "p4", "b"), placed("t1", "idle", "p1", "a")];
  assert.equal(dockTarget(agents, [], ["p3"], live).address, "t4");
});

test("with none blocked and a done one in focus, by its pane, a chat's second pane or its terminal, there is no Dock target", () => {
  const chat = { ...placed("t9", "done", "p5", "c"), chat: true, panes: ["p5", "p6"] };
  const agents = [placed("t1", "done", "p1", "a"), chat];
  for (const focus of [{ pane: "p1" }, { pane: "p6" }, { pane: null, terminal: "t1" }]) assert.equal(dockTarget(agents, [], null, live, focus), null, JSON.stringify(focus));
  assert.equal(dockTarget(agents, [], null, live, { pane: "p2", terminal: null }).address, "t1");
  assert.equal(dockTarget([...agents, placed("t3", "blocked", "p3", "c")], [], null, live, { pane: "p1" }).address, "t3");
});

test("a blocked one wins over a done one placed earlier", () => {
  const agents = [placed("t1", "done", "p1", "a"), placed("t3", "blocked", "p3", "c")];
  assert.equal(dockTarget(agents, [], null, live).address, "t3");
});

test("a done sub-agent is never the Dock target, and with nothing blocked or done there is none", () => {
  const agents = [placed("t1", "done", "p1", "a"), placed("t2", "done", "p2", "b")];
  assert.equal(dockTarget(agents, [{ address: "t1", parent: "t2" }], null, live).address, "t2");
  assert.equal(dockTarget([placed("t1", "done", "p1", "a")], [{ address: "t1", parent: "t2" }], null, live), null);
  assert.equal(dockTarget([placed("t1", "idle", "p1", "a"), placed("t2", "working", "p2", "a")], [], null, live), null);
});

test("a published pane that shows a chat a second time, or a sub-agent's pane before its card's top-level agent, still finds the first card's waiting one", () => {
  const chat = { ...placed("t9", "blocked", "p5", "c"), chat: true, panes: ["p5", "p6"] };
  assert.equal(dockTarget([placed("t1", "blocked", "p1", "a"), chat], [], ["p6", "p1"], live).address, "t9");
  const agents = [placed("t7", "blocked", "p7", "b"), placed("t8", "blocked", "p8", "b"), placed("t1", "blocked", "p1", "a")];
  assert.equal(dockTarget(agents, [{ address: "t7", parent: "t8" }], ["p7", "p8", "p1"], live).address, "t8");
});
