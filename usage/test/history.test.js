import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { history, reset, want, due, wake, begin, settle, abandon, adopt, summarize, trends, back, refresh, identify, sinceOf, dayOf, OTHER, RANGES, SLOTS, FRESH_MS, RETRY_MS, WANT_MS, WAKE_MS, BUSY_MS, DAYS, OLD_MS, HEARD_FOR_MS } from "../mods/usage/history.js";
import { estimate } from "../mods/usage/prices.js";
import { SCAN_TIMEOUT_MS } from "../mods/usage/scan.js";
import { TICK_MS, parseProbe, accountName, ownLabel } from "../mods/usage/usage.js";
import { gather } from "../mods/usage/accounts.js";

const NOW = new Date(2026, 11, 23, 15, 0).getTime();
const LOCAL = [{ name: null, layout: "ready" }];
const TWO = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
const agents = { claude: { status: "found", older: false }, codex: { status: "none" }, opencode: { status: "none" } };

const row = (o = {}) => ({ day: dayOf(NOW), agent: "claude", project: "/Users/m/Developer/shop", model: "claude-opus-5-5", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, messages: 1, recordedCost: null, ...o });
const spent = (o = {}) => ({ day: dayOf(NOW), agent: "claude", project: "/Users/m/Developer/shop", seconds: 60, ...o });
const result = (rows, time = [], extra = {}) => ({ ok: true, host: "h", since: sinceOf(NOW), complete: true, agents, rows, time, stats: { filesRead: 1, bytesRead: 1, pending: 0, ms: 1 }, ...extra });

function load(key, outcome, at = NOW) {
  want(at);
  const turn = begin(key, at);
  assert.equal(settle(key, turn, outcome, at), true);
}

beforeEach(() => reset());

test("one project on two machines, under different folders, shows as one with the time, tokens and cost of both", () => {
  load("", result([row({ input: 100, output: 10, cacheRead: 1000, cacheWrite: 20, cacheWriteLong: 30 })], [spent({ seconds: 600 })]));
  load("studio", result([row({ project: "/home/m/src/shop", input: 5, output: 1 })], [spent({ project: "/home/m/src/shop", seconds: 120 })]));
  const s = summarize(TWO, 30);
  assert.equal(s.projects.length, 1);
  const [p] = s.projects;
  assert.equal(p.name, "shop");
  assert.equal(p.seconds, 720);
  assert.equal(p.input, 100 + 1000 + 20 + 30 + 5);
  assert.equal(p.uncached, 105);
  assert.equal(p.output, 11);
  const expected = estimate([row({ input: 100, output: 10, cacheRead: 1000, cacheWrite: 20, cacheWriteLong: 30 }), row({ input: 5, output: 1 })]).rows.reduce((a, r) => a + r.cost, 0);
  assert.ok(Math.abs(p.cost - expected) < 1e-12);
  assert.equal(p.models.length, 1);
  assert.ok(Math.abs(p.models[0].cost - expected) < 1e-12);
});

test("a machine Herdr no longer lists adds nothing", () => {
  load("", result([row({ input: 1e6 })]));
  load("gone", result([row({ project: "/x/other", input: 1e6 })]));
  assert.deepEqual(summarize(LOCAL, 30).projects.map((p) => p.name), ["shop"]);
});

test("each range counts its own last days, today included, and nothing before", () => {
  const days = [0, 6, 7, 29, 30, 89, 90].map((back) => row({ day: dayOf(NOW, back), output: 10 ** back.toString().length * (back + 1) }));
  load("", result(days, [0, 6, 7, 29, 30, 89].map((back) => spent({ day: dayOf(NOW, back), seconds: back + 1 }))));
  const out = (n) => summarize(LOCAL, n).projects[0];
  const sum = (backs) => backs.reduce((a, b) => a + 10 ** b.toString().length * (b + 1), 0);
  assert.equal(out(7).output, sum([0, 6]));
  assert.equal(out(30).output, sum([0, 6, 7, 29]));
  assert.equal(out(90).output, sum([0, 6, 7, 29, 30, 89]));
  assert.equal(out(7).seconds, 1 + 7);
  assert.equal(out(30).seconds, 1 + 7 + 8 + 30);
});

test("projects come most expensive first, and the top cost sets the shared scale", () => {
  load("", result([
    row({ project: "/r/cheap", input: 1e6 }),
    row({ project: "/r/dear", input: 3e6 }),
    row({ project: "/r/mid", input: 2e6 }),
  ]));
  const s = summarize(LOCAL, 7);
  assert.deepEqual(s.projects.map((p) => p.name), ["dear", "mid", "cheap"]);
  assert.equal(s.top, s.projects[0].cost);
});

test("a model without a list price is named, kept out of the cost, and its tokens still count", () => {
  load("", result([row({ model: "claude-new-9", input: 500, output: 7 }), row({ input: 1e6 })]));
  const s = summarize(LOCAL, 7);
  const [p] = s.projects;
  const unknown = p.models.find((m) => m.model === "claude-new-9");
  assert.equal(unknown.priced, false);
  assert.equal(p.unpriced, true);
  assert.equal(p.input, 1e6 + 500);
  assert.equal(p.cost, estimate([row({ input: 1e6 })]).rows[0].cost);
  assert.deepEqual(s.notices.filter((n) => n.kind === "unpriced"), [{ kind: "unpriced", agent: "claude", model: "claude-new-9" }]);
  assert.equal(p.models.at(-1), unknown);
});

test("a project whose only model has no price is not given a cost of zero", () => {
  load("", result([row({ model: "mystery", input: 5 })]));
  const [p] = summarize(LOCAL, 7).projects;
  assert.equal(p.unpriced, true);
  assert.equal(p.models[0].priced, false);
});

test("an agent's recorded cost is used as it is", () => {
  load("", result([row({ agent: "opencode", model: "free-model", recordedCost: 1.25 })]));
  assert.equal(summarize(LOCAL, 7).projects[0].cost, 1.25);
});

test("each model keeps one color slot in every project and every range, ranked by its 90-day cost within its agent", () => {
  const old = dayOf(NOW, 60);
  load("", result([
    row({ project: "/r/a", model: "claude-haiku-5-5", input: 2e5, day: old }),
    row({ project: "/r/a", model: "claude-haiku-5-5", input: 1 }),
    row({ project: "/r/b", model: "claude-opus-5-5", input: 1e3 }),
    row({ project: "/r/b", model: "claude-sonnet-5-6", input: 1e3 }),
    row({ project: "/r/b", model: "claude-opus-4-1", input: 3e3 }),
    row({ project: "/r/c", agent: "codex", model: "gpt-6.2-sol", input: 1e3 }),
    row({ project: "/r/c", agent: "codex", model: "gpt-6-luna", input: 1e3 }),
    row({ project: "/r/c", agent: "codex", model: "gpt-6.3-astra", input: 1e3 }),
    row({ project: "/r/a", agent: "opencode", model: "x", recordedCost: 1 }),
  ]));
  const slotsIn = (days) => Object.fromEntries(summarize(LOCAL, days).projects.flatMap((p) => p.models.map((m) => [`${m.agent} ${m.model}`, m.slot])));
  const week = slotsIn(7);
  assert.deepEqual(week, slotsIn(90));
  assert.deepEqual(week, {
    "claude claude-opus-4-1": SLOTS.claude[0],
    "claude claude-haiku-5-5": SLOTS.claude[1],
    "claude claude-opus-5-5": SLOTS.claude[2],
    "claude claude-sonnet-5-6": OTHER,
    "codex gpt-6.3-astra": SLOTS.codex[0],
    "codex gpt-6.2-sol": SLOTS.codex[1],
    "codex gpt-6-luna": OTHER,
    "opencode x": SLOTS.opencode[0],
  });
});

test("the home folder and records with no folder each stay their own project", () => {
  load("", result([row({ project: "/Users/m", input: 1e6 }), row({ project: "", input: 2e6 })]));
  load("studio", result([row({ project: "/home/m", input: 1e6 })]));
  assert.deepEqual(summarize(TWO, 7).projects.map((p) => p.name).sort(), ["", "~"]);
});

test("with no usage in the range there are no projects, and the read is known to have happened", () => {
  load("", result([row({ day: dayOf(NOW, 40), input: 1 })]));
  const s = summarize(LOCAL, 30);
  assert.deepEqual(s.projects, []);
  assert.equal(s.read, true);
  reset();
  assert.equal(summarize(LOCAL, 30).read, false);
});

test("a scan starts only while someone wants the figures", () => {
  assert.equal(due("", NOW), false);
  want(NOW);
  assert.equal(due("", NOW), true);
  assert.equal(due("", NOW + WANT_MS + 1), false);
});

test("one machine never gets a second scan while its first may still run", () => {
  want(NOW);
  begin("", NOW);
  assert.equal(due("", NOW), false);
  want(NOW + SCAN_TIMEOUT_MS);
  assert.equal(due("", NOW + SCAN_TIMEOUT_MS), false);
  want(NOW + SCAN_TIMEOUT_MS + RETRY_MS);
  assert.equal(due("", NOW + SCAN_TIMEOUT_MS + RETRY_MS), true);
});

test("a finished scan is read again after a while, a failed one sooner, and one that ran out of time at once", () => {
  load("", result([]));
  want(NOW + FRESH_MS - 1);
  assert.equal(due("", NOW + FRESH_MS - 1), false);
  want(NOW + FRESH_MS);
  assert.equal(due("", NOW + FRESH_MS), true);
  reset();
  load("", { ok: false, code: "unreachable", detail: "x" });
  want(NOW + RETRY_MS - 1);
  assert.equal(due("", NOW + RETRY_MS - 1), false);
  assert.equal(due("", NOW + RETRY_MS), true);
  reset();
  load("", result([], [], { complete: false, stats: { pending: 3 } }));
  assert.equal(due("", NOW), true);
  reset();
  load("", result([], [], { complete: false, agents: { ...agents, opencode: { status: "pending" } } }));
  assert.equal(due("", NOW), true);
  reset();
  load("", result([], [], { complete: false, agents: { ...agents, claude: { status: "partial", error: "unreadable", unreadable: 1, paths: ["/p"] } } }));
  assert.equal(due("", NOW), false);
});

test("a busy answer from this Mac or a remote shows that machine as reading, with no failure, and keeps the figures it has", () => {
  load("", result([row({ input: 1e6 })]));
  load("", { ok: false, code: "busy" }, NOW + FRESH_MS);
  load("studio", { ok: false, code: "busy" });
  const s = summarize(TWO, 7);
  assert.deepEqual(s.projects.map((p) => p.name), ["shop"]);
  assert.deepEqual(s.notices, [
    { kind: "scanning", machine: null, first: false },
    { kind: "scanning", machine: "studio", first: true },
  ]);
  assert.deepEqual(s.busy, [null, "studio"]);
  assert.equal(s.complete, false);
  assert.equal(trends(TWO, 7).charts.length > 0, true);
});

test("after a busy answer the machine is read again on the next tick, and again after each further busy answer", () => {
  assert.ok(BUSY_MS < TICK_MS);
  load("studio", { ok: false, code: "busy" });
  want(NOW + BUSY_MS - 1);
  assert.equal(due("studio", NOW + BUSY_MS - 1), false);
  assert.equal(due("studio", NOW + BUSY_MS), true);
  load("studio", { ok: false, code: "busy" }, NOW + TICK_MS);
  want(NOW + 2 * TICK_MS);
  assert.equal(due("studio", NOW + 2 * TICK_MS), true);
  load("studio", result([row({ input: 1 })]), NOW + 2 * TICK_MS);
  assert.equal(due("studio", NOW + 2 * TICK_MS + BUSY_MS), false);
  assert.deepEqual(summarize([{ name: "studio", layout: "ready" }], 7).notices, []);
});

function busyEveryTick(key, from, until) {
  let at = from;
  for (; at <= until; at += TICK_MS) load(key, { ok: false, code: "busy" }, at);
  return at - TICK_MS;
}

test("busy answers on every tick for longer than a read may run show a fault, and it tries again after the failure wait", () => {
  load("", result([row({ input: 1e6 })]));
  const first = NOW + FRESH_MS;
  busyEveryTick("", first, first + SCAN_TIMEOUT_MS);
  assert.deepEqual(summarize(LOCAL, 7).notices, [{ kind: "scanning", machine: null, first: false }]);
  const late = busyEveryTick("", first + SCAN_TIMEOUT_MS + TICK_MS, first + SCAN_TIMEOUT_MS + TICK_MS);
  const s = summarize(LOCAL, 7);
  assert.deepEqual(s.notices, [{ kind: "failed", machine: null, code: "stuck", detail: null, kept: true }]);
  assert.deepEqual(s.busy, []);
  assert.equal(s.projects.length, 1);
  want(late + RETRY_MS - 1);
  assert.equal(due("", late + RETRY_MS - 1), false);
  assert.equal(due("", late + RETRY_MS), true);
  load("", { ok: false, code: "busy" }, late + RETRY_MS);
  assert.equal(summarize(LOCAL, 7).notices[0].code, "stuck");
  load("", result([row({ input: 2e6 })]), late + 2 * RETRY_MS);
  load("", { ok: false, code: "busy" }, late + 2 * RETRY_MS + 1);
  assert.deepEqual(summarize(LOCAL, 7).notices, [{ kind: "scanning", machine: null, first: false }]);
});

test("a busy answer after a pause in tries starts the count again, so it reads as reading and not as a fault", () => {
  load("studio", { ok: false, code: "busy" });
  const back = NOW + WANT_MS + SCAN_TIMEOUT_MS;
  load("studio", { ok: false, code: "busy" }, back);
  assert.deepEqual(summarize([{ name: "studio", layout: "ready" }], 7).notices, [{ kind: "scanning", machine: "studio", first: true }]);
  busyEveryTick("studio", back + TICK_MS, back + SCAN_TIMEOUT_MS);
  assert.equal(summarize([{ name: "studio", layout: "ready" }], 7).notices[0].kind, "scanning");
  busyEveryTick("studio", back + SCAN_TIMEOUT_MS + TICK_MS, back + SCAN_TIMEOUT_MS + TICK_MS);
  assert.equal(summarize([{ name: "studio", layout: "ready" }], 7).notices[0].code, "stuck");
});

test("any other failure after a busy answer keeps its own notice and retry wait", () => {
  load("", { ok: false, code: "busy" });
  load("", { ok: false, code: "exit", detail: 2 }, NOW + BUSY_MS);
  assert.deepEqual(summarize(LOCAL, 7).notices, [{ kind: "failed", machine: null, code: "exit", detail: 2, kept: false }]);
  want(NOW + 2 * BUSY_MS);
  assert.equal(due("", NOW + 2 * BUSY_MS), false);
  assert.equal(due("", NOW + BUSY_MS + RETRY_MS), true);
  load("", { ok: false, code: "busy" }, NOW + SCAN_TIMEOUT_MS + RETRY_MS);
  assert.deepEqual(summarize(LOCAL, 7).notices, [{ kind: "scanning", machine: null, first: true }]);
});

test("a scan from an earlier turn cannot settle a newer one", () => {
  want(NOW);
  const first = begin("", NOW);
  const second = begin("", NOW + 1);
  assert.equal(settle("", first, result([row({ input: 1 })]), NOW + 2), false);
  assert.equal(history.machines.get("").busy, NOW + 1);
  assert.equal(settle("", second, result([row({ input: 2 })]), NOW + 3), true);
  assert.equal(history.machines.get("").busy, null);
});

test("after a failed scan the last figures stay, with the failure", () => {
  load("", result([row({ input: 1e6 })]));
  load("", { ok: false, code: "exit", detail: 2 }, NOW + FRESH_MS);
  const s = summarize(LOCAL, 7);
  assert.equal(s.projects.length, 1);
  assert.deepEqual(s.notices, [{ kind: "failed", machine: null, code: "exit", detail: 2, kept: true }]);
});

test("the notices name a running scan, a first scan, a machine not read yet, a machine Herdr cannot reach, unreadable folders, and a scan out of time", () => {
  const list = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }, { name: "lab", layout: "unavailable" }, { name: "new", layout: "loading" }, { name: "far", layout: "ready" }];
  load("studio", result([], [], { complete: false, agents: { ...agents, claude: { status: "partial", error: "unreadable", unreadable: 4, paths: ["/a", "/b"] }, opencode: { status: "error", error: "opencode-unreadable" } }, stats: { pending: 2 } }));
  load("lab", result([]));
  want(NOW);
  begin("", NOW);
  begin("studio", NOW);
  assert.deepEqual(summarize(list, 7).notices, [
    { kind: "scanning", machine: null, first: true },
    { kind: "scanning", machine: "studio", first: false },
    { kind: "agent", machine: "studio", agent: "claude", status: "partial", code: "unreadable", count: 4, path: "/a" },
    { kind: "agent", machine: "studio", agent: "opencode", status: "error", code: "opencode-unreadable", count: 0, path: null },
    { kind: "pending", machine: "studio", files: 2 },
    { kind: "unavailable", machine: "lab", kept: true },
    { kind: "connecting", machine: "new" },
    { kind: "waiting", machine: "far" },
  ]);
  assert.deepEqual(summarize(list, 7).busy, [null, "studio"]);
});

test("the same figures give the same summary without counting again, and new figures count again", () => {
  load("", result([row({ input: 1 })]));
  const first = summarize(LOCAL, 7);
  assert.equal(summarize(LOCAL, 7), first);
  assert.notEqual(summarize(LOCAL, 30), first);
  load("", result([row({ input: 2 })]));
  assert.equal(summarize(LOCAL, 7).projects[0].input, 2);
});

test("a wake goes out only when a readable machine is due, and not more often than every few seconds", () => {
  assert.equal(wake(LOCAL, NOW), false);
  want(NOW);
  assert.equal(wake([{ name: "lab", layout: "unavailable" }], NOW), false);
  assert.equal(wake(LOCAL, NOW), true);
  assert.equal(wake(LOCAL, NOW + WAKE_MS - 1), false);
  want(NOW + WAKE_MS);
  assert.equal(wake(LOCAL, NOW + WAKE_MS), true);
  begin("", NOW + WAKE_MS);
  want(NOW + 2 * WAKE_MS);
  assert.equal(wake(LOCAL, NOW + 2 * WAKE_MS), false);
});

test("the scan asks for the last 90 days, today included", () => {
  assert.equal(DAYS, 90);
  assert.equal(sinceOf(NOW), dayOf(NOW, 89));
  assert.equal(dayOf(new Date(2026, 2, 1, 12).getTime(), 1), "2026-02-28");
});

test("after midnight each range moves on by a day once the figures are refreshed", () => {
  load("", result([row({ day: dayOf(NOW, 6), output: 7 })]));
  assert.equal(summarize(LOCAL, 7).projects[0].output, 7);
  const tomorrow = NOW + 86_400_000;
  refresh(NOW + 1000);
  assert.equal(summarize(LOCAL, 7).projects[0].output, 7);
  refresh(tomorrow);
  assert.deepEqual(summarize(LOCAL, 7).projects, []);
  assert.equal(summarize(LOCAL, 30).projects[0].output, 7);
});

const cardsOf = (entries) => {
  const ids = identify(entries);
  const groups = new Map();
  for (const e of entries) {
    const { id, name } = ids.get(`${e.machine}\n${e.path}`);
    if (!groups.has(id)) groups.set(id, { name, paths: [] });
    groups.get(id).paths.push(`${e.machine}:${e.path}`);
  }
  return [...groups.values()].map((g) => ({ name: g.name, paths: g.paths.sort() })).sort((a, b) => (a.paths[0] < b.paths[0] ? -1 : 1));
};

test("two folders of one name on one machine are two projects, each named by enough of its parent folders", () => {
  assert.deepEqual(cardsOf([{ machine: "", path: "/a/x" }, { machine: "", path: "/b/x" }]), [
    { name: "a/x", paths: [":/a/x"] },
    { name: "b/x", paths: [":/b/x"] },
  ]);
  assert.deepEqual(cardsOf([{ machine: "", path: "/s/a/x" }, { machine: "", path: "/t/a/x" }]).map((c) => c.name), ["s/a/x", "t/a/x"]);
});

test("one folder of a name on each of two machines is one project", () => {
  assert.deepEqual(cardsOf([{ machine: "", path: "/a/x" }, { machine: "m2", path: "/c/x" }]), [{ name: "x", paths: [":/a/x", "m2:/c/x"] }]);
});

test("a lone folder joins the folder on the other machine whose path ending matches best, and stays alone when only the name matches", () => {
  assert.deepEqual(cardsOf([{ machine: "", path: "/p/a/x" }, { machine: "", path: "/p/b/x" }, { machine: "m2", path: "/q/a/x" }]), [
    { name: "a/x", paths: [":/p/a/x", "m2:/q/a/x"] },
    { name: "b/x", paths: [":/p/b/x"] },
  ]);
  assert.deepEqual(cardsOf([{ machine: "", path: "/a/x" }, { machine: "", path: "/b/x" }, { machine: "m2", path: "/c/x" }]).map((c) => c.paths), [[":/a/x"], [":/b/x"], ["m2:/c/x"]]);
});

test("two folders of a project never join through a third machine", () => {
  const cards = cardsOf([
    { machine: "a", path: "/p/one/x" }, { machine: "a", path: "/p/two/x" },
    { machine: "b", path: "/q/one/x" },
    { machine: "c", path: "/q/one/x" }, { machine: "c", path: "/r/two/x" },
  ]);
  for (const c of cards) assert.equal(new Set(c.paths.map((p) => p.split(":")[0])).size, c.paths.length);
});

test("the projects do not depend on the order of the machines or their folders", () => {
  const entries = [
    { machine: "", path: "/p/a/x" }, { machine: "", path: "/p/b/x" }, { machine: "m2", path: "/q/a/x" },
    { machine: "m3", path: "/z/b/x" }, { machine: "m3", path: "/z/c/x" }, { machine: "", path: "/y" },
  ];
  const shuffled = [entries[4], entries[2], entries[5], entries[0], entries[3], entries[1]];
  assert.deepEqual(cardsOf(shuffled), cardsOf(entries));
  load("m3", result([row({ project: "/z/b/x", input: 1 }), row({ project: "/z/c/x", input: 2 })]));
  load("", result([row({ project: "/p/a/x", input: 3 }), row({ project: "/p/b/x", input: 4 })]));
  load("m2", result([row({ project: "/q/a/x", input: 5 })]));
  const list = [{ name: null, layout: "ready" }, { name: "m2", layout: "ready" }, { name: "m3", layout: "ready" }];
  const names = (l) => summarize(l, 7).projects.map((p) => [p.name, p.input]);
  assert.deepEqual(names([list[2], list[0], list[1]]), names(list));
});

test("a model with a recorded cost on some rows and none on others keeps the recorded part in its cost, marked as partly priced", () => {
  load("", result([row({ agent: "opencode", model: "free-model", recordedCost: 1.25, input: 1 }), row({ agent: "opencode", model: "free-model", input: 2 }), row({ input: 1e6 })]));
  const s = summarize(LOCAL, 7);
  const [p] = s.projects;
  const free = p.models.find((m) => m.model === "free-model");
  assert.equal(free.cost, 1.25);
  assert.equal(free.priced, true);
  assert.equal(free.unpriced, true);
  assert.ok(Math.abs(p.models.reduce((a, m) => a + m.cost, 0) - p.cost) < 1e-12);
  assert.equal(p.unpriced, true);
  assert.deepEqual(s.notices.map((n) => n.kind), ["unpriced"]);
});

test("the figures count as complete only with every machine read in full", () => {
  load("", result([row({ input: 1 })]));
  assert.equal(summarize(LOCAL, 7).complete, true);
  const cases = [
    () => load("", result([], [], { complete: false, stats: { pending: 1 } })),
    () => load("", result([], [], { complete: false, agents: { ...agents, codex: { status: "partial", error: "unreadable", unreadable: 1, paths: [] } } })),
    () => load("", result([], [], { complete: false, agents: { ...agents, codex: { status: "error", error: "unreadable", unreadable: 1, paths: [] } } })),
    () => load("", { ok: false, code: "busy" }),
  ];
  for (const make of cases) {
    reset();
    make();
    assert.equal(summarize(LOCAL, 7).complete, false);
  }
  reset();
  load("", result([]));
  assert.equal(summarize([{ name: null, layout: "ready" }, { name: "lab", layout: "unavailable" }], 7).complete, false);
  assert.equal(summarize([{ name: null, layout: "ready" }, { name: "new", layout: "ready" }], 7).complete, false);
});

test("the kept summary changes when a machine goes away or Herdr cannot reach it, with no new read", () => {
  load("", result([row({ input: 1e6 })]));
  load("studio", result([row({ project: "/r/lab", input: 2e6 })]));
  const version = history.version;
  assert.deepEqual(summarize(TWO, 7).projects.map((p) => p.name), ["lab", "shop"]);
  assert.deepEqual(summarize(LOCAL, 7).projects.map((p) => p.name), ["shop"]);
  const away = summarize([LOCAL[0], { name: "studio", layout: "unavailable" }], 7);
  assert.deepEqual(away.notices, [{ kind: "unavailable", machine: "studio", kept: true }]);
  assert.equal(history.version, version);
});

test("a join that would put two paths of one machine on one card is refused", () => {
  assert.deepEqual(cardsOf([
    { machine: "a", path: "/q/b/x" }, { machine: "a", path: "/r/d/x" },
    { machine: "b", path: "/p/b/x" },
    { machine: "c", path: "/r/d/x" },
  ]), [
    { name: "b/x", paths: ["a:/q/b/x", "b:/p/b/x"] },
    { name: "d/x", paths: ["a:/r/d/x", "c:/r/d/x"] },
  ]);
});

test("the same full path on another machine wins over a longer path that only ends the same", () => {
  assert.deepEqual(cardsOf([{ machine: "m1", path: "/a/x" }, { machine: "m1", path: "/b/a/x" }, { machine: "m2", path: "/a/x" }]), [
    { name: "/a/x", paths: ["m1:/a/x", "m2:/a/x"] },
    { name: "b/a/x", paths: ["m1:/b/a/x"] },
  ]);
});

test("two home folders on one machine get different names, and each joins its own path on another machine", () => {
  const homes = identify([{ machine: "", path: "/Users/m" }, { machine: "", path: "/root" }]);
  assert.notEqual(homes.get("\n/Users/m").name, homes.get("\n/root").name);
  const both = identify([{ machine: "", path: "/Users/m" }, { machine: "", path: "/root" }, { machine: "m2", path: "/Users/m" }, { machine: "m2", path: "/root" }]);
  assert.equal(both.get("\n/Users/m").id, both.get("m2\n/Users/m").id);
  assert.equal(both.get("\n/root").id, both.get("m2\n/root").id);
  assert.notEqual(both.get("\n/Users/m").name, both.get("\n/root").name);
});

test("card names are always unique across many machines with shared endings", () => {
  const ids = identify([
    { machine: "m1", path: "/s/a/x" }, { machine: "m1", path: "/t/a/x" },
    { machine: "m2", path: "/s/a/x" }, { machine: "m2", path: "/t/a/x" }, { machine: "m2", path: "/u/a/x" },
    { machine: "m3", path: "/s/a/x" }, { machine: "m3", path: "/v/a/x" },
  ]);
  const cards = new Map([...ids.values()].map((c) => [c.id, c]));
  const names = [...cards.values()].map((c) => c.name);
  assert.equal(new Set(names).size, names.length);
});

test("the home folders of two machines join into one card", () => {
  want(NOW);
  load("", result([row({ project: "/Users/m", input: 1 })]));
  load("studio", result([row({ project: "/home/m", input: 2 })]));
  const [home] = summarize(TWO, 7).projects;
  assert.equal(home.name, "~");
  assert.equal(home.input, 3);
});

const close = (a, b) => Math.abs(a - b) < 1e-9;
const chart = (list, days, id) => trends(list, days).charts.find((c) => c.id === id);
const figureOn = (c, i, key) => c.days[i].get(key) ?? null;

test("Trends gives one day per local day of the range, ending today, and one chart for the total and one per provider with use in it", () => {
  load("", result([row({ input: 1e6 }), row({ agent: "codex", model: "gpt-6.2-sol", input: 1e6, day: dayOf(NOW, 3) }), row({ agent: "opencode", model: "x", recordedCost: 1, day: dayOf(NOW, 20) })]));
  for (const days of [7, 30, 90]) {
    const t = trends(LOCAL, days);
    assert.equal(t.days.length, days);
    assert.equal(t.days.at(-1), dayOf(NOW));
    assert.equal(t.days[0], dayOf(NOW, days - 1));
    assert.equal(t.today, dayOf(NOW));
    for (const c of t.charts) assert.equal(c.days.length, days);
  }
  assert.deepEqual(trends(LOCAL, 7).charts.map((c) => c.id), ["total", "claude", "codex"]);
  assert.deepEqual(trends(LOCAL, 30).charts.map((c) => c.id), ["total", "claude", "codex", "opencode"]);
});

test("each day is split by model, summed over machines, and the chart totals equal the Projects totals for the same range", () => {
  const rows = (o) => [
    row({ input: 100, output: 10, cacheRead: 1000, cacheWrite: 20, cacheWriteLong: 30, day: dayOf(NOW, 1), ...o }),
    row({ model: "claude-sonnet-5-6", input: 5e4, day: dayOf(NOW, 10), ...o }),
    row({ agent: "codex", model: "gpt-6.2-sol", input: 7e4, output: 3, day: dayOf(NOW, 40), ...o }),
    row({ project: "/r/other", agent: "codex", model: "gpt-6.2-sol", recordedCost: 2.5, input: 9, day: dayOf(NOW, 40), ...o }),
  ];
  load("", result(rows({})));
  load("studio", result(rows({ project: "/home/m/src/shop" })));
  for (const days of [7, 30, 90]) {
    const s = summarize(TWO, days);
    const t = trends(TWO, days);
    const cost = s.projects.reduce((a, p) => a + p.cost, 0);
    const tokens = s.projects.reduce((a, p) => a + p.input + p.output, 0);
    const [total, ...providers] = t.charts;
    assert.ok(close(total.cost, cost));
    assert.equal(total.tokens, tokens);
    for (const c of providers) {
      const own = s.projects.flatMap((p) => p.models).filter((m) => m.agent === c.agent).reduce((a, m) => a + m.cost, 0);
      assert.ok(close(c.cost, own));
    }
    assert.ok(close(providers.reduce((a, c) => a + c.cost, 0), total.cost));
  }
  const c = chart(TWO, 7, "claude");
  const one = estimate([row({ input: 100, output: 10, cacheRead: 1000, cacheWrite: 20, cacheWriteLong: 30 })]).rows[0].cost;
  const opus = figureOn(c, 5, "claude\nclaude-opus-5-5");
  assert.ok(close(opus.cost, 2 * one));
  assert.equal(opus.tokens, 2 * (100 + 10 + 1000 + 20 + 30));
  assert.equal(figureOn(c, 6, "claude\nclaude-opus-5-5"), null);
  assert.equal(figureOn(c, 5, "claude\nclaude-sonnet-5-6"), null);
  assert.ok(figureOn(chart(TWO, 30, "total"), 19, "claude\nclaude-sonnet-5-6").cost > 0);
});

test("each model keeps the color slot it has in Projects, in every range, and the models without their own color share one part on top", () => {
  load("", result([
    row({ model: "claude-opus-4-1", input: 4e3 }),
    row({ model: "claude-haiku-5-5", input: 3e5 }),
    row({ model: "claude-opus-5-5", input: 1e3 }),
    row({ model: "claude-sonnet-5-6", input: 1e3 }),
    row({ model: "claude-sonnet-4-5", input: 10 }),
    row({ agent: "codex", model: "gpt-6.2-sol", input: 1e3, day: dayOf(NOW, 50) }),
  ]));
  const projectSlots = Object.fromEntries(summarize(LOCAL, 7).projects.flatMap((p) => p.models.map((m) => [m.key, m.slot])));
  for (const days of [7, 90]) {
    const c = chart(LOCAL, days, "claude");
    assert.deepEqual(Object.fromEntries(c.models.map((m) => [m.key, m.slot])), projectSlots);
    assert.deepEqual(c.groups.map((g) => g.slot), [...SLOTS.claude, OTHER]);
    assert.deepEqual([...c.groups.at(-1).keys].sort(), ["claude\nclaude-sonnet-4-5", "claude\nclaude-sonnet-5-6"]);
    assert.deepEqual(c.models.map((m) => m.key), c.groups.flatMap((g) => g.keys));
  }
  const total = chart(LOCAL, 90, "total");
  assert.deepEqual(total.groups.map((g) => g.slot), [...SLOTS.claude, SLOTS.codex[0], OTHER]);
});

test("the 7-day average uses the days before the range when they were read, and is missing where a day of its window was not read", () => {
  const backs = Array.from({ length: 96 }, (_, i) => i);
  load("", result(backs.map((b) => row({ agent: "codex", model: "gpt-6.2-sol", input: 1000 * (b + 1), day: dayOf(NOW, b) }))));
  const tokensOn = (b) => (b < DAYS ? 1000 * (b + 1) : 0);
  const avg = (b) => [0, 1, 2, 3, 4, 5, 6].reduce((a, k) => a + tokensOn(b + k), 0) / 7;
  const week = chart(LOCAL, 7, "codex");
  assert.equal(week.trend.tokens[0], avg(6));
  assert.equal(week.trend.tokens[5], avg(1));
  const quarter = chart(LOCAL, 90, "codex");
  assert.deepEqual(quarter.trend.tokens.slice(0, 6), [null, null, null, null, null, null]);
  assert.equal(quarter.trend.tokens[6], avg(83));
  assert.ok(close(quarter.trend.cost[6], [0, 1, 2, 3, 4, 5, 6].reduce((a, k) => a + figureOn(quarter, 6 - k, "codex\ngpt-6.2-sol").cost, 0) / 7));
});

test("an unfinished today has no average, so the line ends at yesterday", () => {
  load("", result([0, 1, 2, 3, 4, 5, 6, 7, 8].map((b) => row({ agent: "codex", model: "gpt-6.2-sol", input: 1000, day: dayOf(NOW, b) }))));
  for (const days of [7, 30, 90]) {
    const c = chart(LOCAL, days, "codex");
    assert.equal(c.trend.tokens.at(-1), null);
    assert.equal(c.trend.cost.at(-1), null);
    assert.equal(c.trend.tokens.at(-2), 1000);
  }
});

test("Claude Code's use before its earliest record on any machine is not known, so no average covers it, while Codex and OpenCode days with no records are real zeros and get no mark", () => {
  const first = dayOf(NOW, 12);
  load("", result([
    row({ day: first, input: 1e3 }),
    row({ day: dayOf(NOW, 1), input: 1e3 }),
    row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 20), input: 1e3 }),
    row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 2), input: 1e3 }),
    row({ agent: "opencode", model: "x", recordedCost: 1, day: dayOf(NOW, 9), input: 1e3 }),
  ]));
  const at = (b) => 29 - b;
  const c = chart(LOCAL, 30, "claude");
  assert.equal(c.known, first);
  assert.deepEqual(c.marks, [{ day: first, machine: null, at: at(12) }]);
  assert.equal(c.trend.tokens[at(7)], null);
  assert.equal(c.trend.tokens[at(6)], 1e3 / 7);
  const total = chart(LOCAL, 30, "total");
  assert.equal(total.known, first);
  assert.deepEqual(total.marks, c.marks);
  assert.equal(total.trend.tokens[at(7)], null);
  assert.equal(total.trend.tokens[at(6)], 2e3 / 7);
  for (const id of ["codex", "opencode"]) {
    const other = chart(LOCAL, 30, id);
    assert.equal(other.known, sinceOf(NOW));
    assert.deepEqual(other.marks, []);
    assert.equal(other.held, null);
  }
  const codex = chart(LOCAL, 30, "codex");
  assert.equal(codex.trend.tokens[at(25)], 0);
  assert.equal(codex.trend.tokens[at(20)], 1e3 / 7);
});

test("each machine whose Claude Code records start inside the range gets its own mark naming it, and the earliest record on any machine sets the known days", () => {
  const list = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }, { name: "lab", layout: "ready" }];
  load("", result([row({ day: dayOf(NOW, 40), input: 1 }), row({ input: 1 })]));
  load("studio", result([row({ day: dayOf(NOW, 5), input: 1 })]));
  load("lab", result([row({ day: dayOf(NOW, 3), input: 1 }), row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 2), input: 1 })]));
  for (const id of ["claude", "total"]) {
    const c = chart(list, 30, id);
    assert.equal(c.known, dayOf(NOW, 40));
    assert.deepEqual(c.marks, [{ day: dayOf(NOW, 5), machine: "studio", at: 24 }, { day: dayOf(NOW, 3), machine: "lab", at: 26 }]);
    assert.notEqual(c.trend.tokens[0], null);
  }
  assert.deepEqual(chart(list, 30, "codex").marks, []);
  assert.deepEqual(chart(list, 90, "claude").marks.map((m) => m.machine), [null, "studio", "lab"]);
  assert.deepEqual(chart(list, 7, "claude").marks.map((m) => m.machine), ["studio", "lab"]);
});

test("a first record on the range's first day or up to five days before it holds back the average, and says why, and an earlier one does not", () => {
  for (const [b, held] of [[6, true], [8, true], [11, true], [12, false], [20, false]]) {
    reset();
    load("", result([row({ day: dayOf(NOW, b), input: 1 }), row({ input: 1 })]));
    const c = chart(LOCAL, 7, "claude");
    assert.equal(c.held !== null, held, `${b}`);
    if (held) {
      assert.deepEqual(c.held, { from: dayOf(NOW, b), until: dayOf(NOW, b - 6), reason: "record" });
      assert.equal(c.trend.tokens[0], null);
    } else assert.notEqual(c.trend.tokens[0], null);
    assert.deepEqual(chart(LOCAL, 7, "total").held, c.held);
  }
  assert.deepEqual(chart(LOCAL, 7, "claude").marks, []);
});

test("in the 90-day range the average waits a week for want of earlier reads, and says why", () => {
  load("", result([row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 89), input: 1 }), row({ agent: "codex", model: "gpt-6.2-sol", input: 1 })]));
  const c = chart(LOCAL, 90, "codex");
  assert.deepEqual(c.held, { from: sinceOf(NOW), until: dayOf(NOW, 83), reason: "read" });
  assert.equal(c.trend.tokens[5], null);
  assert.notEqual(c.trend.tokens[6], null);
  assert.equal(chart(LOCAL, 30, "codex").held, null);
});

test("the 7-day average counts every model of the chart in its week, also one with no use inside the range, which stays out of the legend", () => {
  load("", result([
    row({ agent: "codex", model: "gpt-a", day: dayOf(NOW, 12), input: 7000 }),
    row({ agent: "codex", model: "gpt-b", day: dayOf(NOW, 3), input: 10 }),
  ]));
  for (const id of ["codex", "total"]) {
    const c = chart(LOCAL, 7, id);
    assert.equal(c.trend.tokens[0], 1000);
    assert.deepEqual(c.models.map((m) => m.model), ["gpt-b"]);
  }
});

test("use dated after this computer's today counts as today in both tabs, so the totals agree and every mark falls inside the range", () => {
  const tomorrow = dayOf(NOW, -1);
  load("", result([row({ input: 1e3, day: dayOf(NOW, 2) })]));
  load("studio", result([row({ input: 5e5, output: 7, day: tomorrow }), row({ agent: "codex", model: "gpt-6.2-sol", input: 3e3, day: tomorrow })], [spent({ day: tomorrow })]));
  for (const days of [7, 30, 90]) {
    const s = summarize(TWO, days);
    const t = trends(TWO, days);
    const [total] = t.charts;
    assert.ok(close(total.cost, s.projects.reduce((a, p) => a + p.cost, 0)), `${days}`);
    assert.equal(total.tokens, s.projects.reduce((a, p) => a + p.input + p.output, 0));
    for (const c of t.charts) for (const m of c.marks) assert.ok(m.at >= 0 && m.at < days, JSON.stringify(m));
    assert.equal(figureOn(chart(TWO, days, "claude"), days - 1, "claude\nclaude-opus-5-5").tokens, 5e5 + 7);
  }
  assert.deepEqual(chart(TWO, 7, "claude").marks, [{ day: dayOf(NOW, 2), machine: null, at: 4 }, { day: dayOf(NOW), machine: "studio", at: 6 }]);
});

test("in cost, a week with use but no price has no average, and a week with priced and unpriced use is marked as leaving something out", () => {
  load("", result([
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((b) => row({ agent: "codex", model: "mystery", day: dayOf(NOW, b), input: 100 })),
    row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 3), input: 1e6 }),
  ]));
  const c = chart(LOCAL, 7, "codex");
  assert.equal(c.trend.cost[0], null);
  assert.equal(c.partial[0], false);
  assert.ok(c.trend.tokens[0] > 0);
  assert.ok(c.trend.cost[3] > 0);
  assert.equal(c.partial[3], true);
  load("", result([row({ agent: "codex", model: "gpt-6.2-sol", day: dayOf(NOW, 3), input: 1e6 })]));
  const priced = chart(LOCAL, 7, "codex");
  assert.equal(priced.partial[3], false);
  assert.equal(priced.trend.cost[0], 0);
});

test("the first record counts working time with no tokens, and comes from the earliest machine", () => {
  load("", result([row({ day: dayOf(NOW, 2), input: 1 })], [spent({ day: dayOf(NOW, 9) })]));
  load("studio", result([row({ day: dayOf(NOW, 15), input: 1 })]));
  assert.equal(chart(LOCAL, 30, "claude").known, dayOf(NOW, 9));
  assert.equal(chart(TWO, 30, "claude").known, dayOf(NOW, 15));
});

test("a model without a price is marked on its days and in the chart, never given a price of zero, and its tokens count", () => {
  load("", result([row({ model: "claude-new-9", input: 500, output: 5 }), row({ input: 1e6, day: dayOf(NOW, 1) })]));
  const c = chart(LOCAL, 7, "claude");
  const m = c.models.find((x) => x.model === "claude-new-9");
  assert.equal(m.priced, false);
  assert.equal(m.unpriced, true);
  assert.equal(m.tokens, 505);
  const day = figureOn(c, 6, m.key);
  assert.deepEqual([day.priced, day.unpriced, day.tokens], [false, true, 505]);
  assert.equal(c.unpriced, true);
  assert.equal(chart(LOCAL, 7, "total").unpriced, true);
});

test("with no reads there are no days and no charts, and the same figures give the same answer without counting again", () => {
  assert.deepEqual(trends(LOCAL, 30).charts, []);
  load("", result([row({ input: 1 })]));
  const a = trends(LOCAL, 30);
  assert.equal(trends(LOCAL, 30), a);
  load("", result([row({ input: 2 })]));
  assert.notEqual(trends(LOCAL, 30), a);
});

test("back counts local days across a month end and across both daylight saving changes of a time zone that has them", () => {
  const was = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.notEqual(new Date(2026, 9, 31, 12).getTimezoneOffset(), new Date(2026, 10, 1, 12).getTimezoneOffset());
    assert.notEqual(new Date(2026, 2, 7, 12).getTimezoneOffset(), new Date(2026, 2, 8, 12).getTimezoneOffset());
    assert.equal(back("2026-03-01", 1), "2026-02-28");
    assert.equal(back("2026-03-09", 1), "2026-03-08");
    assert.equal(back("2026-03-09", 2), "2026-03-07");
    assert.equal(back("2026-11-02", 1), "2026-11-01");
    assert.equal(back("2026-11-08", 7), "2026-11-01");
    assert.equal(back("2026-11-01", -1), "2026-11-02");
    assert.equal(back("2026-01-03", 0), "2026-01-03");
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});

const olderAgents = (claude) => ({ ...agents, claude: { status: "found", ...claude } });

test("a machine that holds Claude Code records older than the read has every day of the read known, with no mark, and only the read holds back the average", () => {
  load("", result([row({ day: dayOf(NOW, 88), input: 1e3 }), row({ day: dayOf(NOW, 2), input: 1e3 })], [], { agents: olderAgents({ older: true }) }));
  for (const id of ["claude", "total"]) {
    const c = chart(LOCAL, 90, id);
    assert.equal(c.known, sinceOf(NOW));
    assert.deepEqual(c.marks, []);
    assert.deepEqual(c.held, { from: sinceOf(NOW), until: dayOf(NOW, 83), reason: "read" });
    assert.equal(c.trend.tokens[6], 1e3 / 7);
  }
});

test("use that resumed inside the range after a long pause is known from the read's start when older records exist", () => {
  load("", result([row({ day: dayOf(NOW, 20), input: 7e3 })], [], { agents: olderAgents({ older: true }) }));
  const c = chart(LOCAL, 30, "claude");
  assert.equal(c.known, sinceOf(NOW));
  assert.deepEqual(c.marks, []);
  assert.equal(c.held, null);
  assert.equal(c.trend.tokens[0], 0);
  assert.equal(c.trend.tokens[9], 1e3);
});

test("a complete read that holds nothing older than its first Claude Code record marks that record and gives it as the reason the days before are not known", () => {
  load("", result([row({ day: dayOf(NOW, 20), input: 7e3 })], [], { agents: olderAgents({ older: false }) }));
  const c = chart(LOCAL, 30, "claude");
  assert.equal(c.known, dayOf(NOW, 20));
  assert.deepEqual(c.marks, [{ day: dayOf(NOW, 20), machine: null, at: 9 }]);
  assert.deepEqual(c.held, { from: dayOf(NOW, 20), until: dayOf(NOW, 14), reason: "record" });
  assert.equal(c.trend.tokens[0], null);
});

test("with Claude Code read in part, a read still pending, or no answer from the scanner, no first record is claimed, and the days before the earliest record read stay not known because the read is not complete", () => {
  const cases = [
    { agents: olderAgents({ older: true, status: "partial" }) },
    { agents: olderAgents({ older: true }), stats: { pending: 3 } },
    { agents: olderAgents({ older: null, status: "partial" }) },
    { agents: olderAgents({}) },
  ];
  for (const extra of cases) {
    reset();
    load("", result([row({ day: dayOf(NOW, 20), input: 7e3 })], [], extra));
    for (const id of ["claude", "total"]) {
      const c = chart(LOCAL, 30, id);
      assert.equal(c.known, dayOf(NOW, 20), JSON.stringify(extra));
      assert.deepEqual(c.marks, [], JSON.stringify(extra));
      assert.equal(c.held?.reason, "unread", JSON.stringify(extra));
      assert.notEqual(c.basis, "record", JSON.stringify(extra));
      assert.equal(c.trend.tokens[0], null);
    }
  }
});

test("of two machines, the one read in full with nothing older gets its mark, the one read in part gets none, and the read in part is the reason for the days not known", () => {
  load("", result([row({ day: dayOf(NOW, 2), input: 1 })]));
  load("studio", result([row({ day: dayOf(NOW, 5), input: 1 })], [], { agents: olderAgents({ older: null, status: "partial" }) }));
  const c = chart(TWO, 30, "claude");
  assert.equal(c.known, dayOf(NOW, 5));
  assert.deepEqual(c.marks, [{ day: dayOf(NOW, 2), machine: null, at: 27 }]);
  assert.equal(c.held?.reason, "unread");
});

test("a listed machine with no Claude Code row in the read still makes the reason unread when its read is partial, failed, pending or missing, and this computer keeps its mark and its first known day", () => {
  const studio = [
    result([], [], { complete: false, agents: olderAgents({ older: true, status: "partial" }) }),
    result([], [], { complete: false, agents: { ...agents, claude: { status: "error", error: "unreadable" } } }),
    result([], [], { agents: olderAgents({ older: true }), stats: { filesRead: 1, bytesRead: 1, pending: 2, ms: 1 } }),
    null,
  ];
  for (const outcome of studio) {
    reset();
    load("", result([row({ day: dayOf(NOW, 20), input: 7e3 })]));
    if (outcome) load("studio", outcome);
    for (const id of ["claude", "total"]) {
      const c = chart(TWO, 30, id);
      assert.equal(c.held?.reason, "unread", `${id} ${JSON.stringify(outcome?.agents?.claude ?? null)}`);
      assert.equal(c.known, dayOf(NOW, 20));
      assert.deepEqual(c.marks, [{ day: dayOf(NOW, 20), machine: null, at: 9 }]);
    }
  }
});

test("when every listed machine is read in full, one with no Claude Code row leaves the first record as the reason and the earliest record read as the first known day", () => {
  load("", result([row({ day: dayOf(NOW, 20), input: 7e3 })]));
  load("studio", result([], [], { agents: { ...agents, claude: { status: "none", older: false } } }));
  for (const id of ["claude", "total"]) {
    const c = chart(TWO, 30, id);
    assert.equal(c.held?.reason, "record");
    assert.equal(c.known, dayOf(NOW, 20));
    assert.deepEqual(c.marks, [{ day: dayOf(NOW, 20), machine: null, at: 9 }]);
  }
});

test("of two machines, one that holds older records makes the read known, and the other still gets its mark", () => {
  load("", result([row({ day: dayOf(NOW, 2), input: 1 })], [], { agents: olderAgents({ older: true }) }));
  load("studio", result([row({ day: dayOf(NOW, 5), input: 1 })]));
  const c = chart(TWO, 30, "claude");
  assert.equal(c.known, sinceOf(NOW));
  assert.deepEqual(c.marks, [{ day: dayOf(NOW, 5), machine: "studio", at: 24 }]);
});

const status = (o = {}) => ({ busy: null, error: null, blocked: null, finished: NOW, read: NOW, changed: NOW, ...o });

test("every change of a machine's read state gets a newer stamp, also within one millisecond", () => {
  want(NOW);
  const turn = begin("", NOW);
  const started = history.machines.get("").changed;
  settle("", turn, result([row()]), NOW);
  assert.ok(history.machines.get("").changed > started);
});

test("a saved read state is taken only when it is newer than the one held, and a held one is never replaced by an older file", () => {
  assert.equal(adopt("", status(), { result: result([row({ input: 1e6 })]), read: NOW }, NOW, false), true);
  assert.equal(summarize(LOCAL, 7).projects.length, 1);
  assert.equal(adopt("", status({ error: { code: "exit", detail: 1 } }), null, NOW, false), false);
  assert.equal(history.machines.get("").error, null);
  assert.equal(adopt("", status({ changed: NOW + 1, busy: NOW + 1 }), null, NOW + 1, false), true);
  assert.equal(history.machines.get("").busy, NOW + 1);
  assert.equal(summarize(LOCAL, 7).projects.length, 1);
});

test("loading in the block clears a saved running read, also one a window loaded first, but not a read the block itself started", () => {
  adopt("", status({ busy: NOW }), null, NOW, false);
  assert.equal(history.machines.get("").busy, NOW);
  assert.equal(adopt("", status({ busy: NOW }), null, NOW, true), true);
  assert.equal(history.machines.get("").busy, null);
  reset();
  adopt("studio", status({ busy: NOW }), null, NOW, true);
  assert.equal(history.machines.get("studio").busy, null);
  reset();
  want(NOW);
  begin("", NOW);
  assert.equal(adopt("", status({ busy: NOW, changed: 0 }), null, NOW, true), false);
  assert.equal(history.machines.get("").busy, NOW);
});

test("a read state with no figures is due at once, so a damaged saved read counts as none", () => {
  adopt("", status(), null, NOW, true);
  want(NOW);
  assert.equal(history.machines.get("").result, null);
  assert.equal(due("", NOW), true);
});

test("a closed block's read is marked not running only for its own turn", () => {
  want(NOW);
  const first = begin("", NOW);
  const second = begin("", NOW + 1);
  assert.equal(abandon("", first, NOW + 2), false);
  assert.equal(history.machines.get("").busy, NOW + 1);
  assert.equal(abandon("", second, NOW + 2), true);
  assert.equal(history.machines.get("").busy, null);
  assert.equal(settle("", second, result([row()]), NOW + 3), true);
});

test("saved figures older than the old mark name the time of their read, and newer ones do not", () => {
  load("", result([row({ input: 1e6 })]));
  assert.deepEqual(summarize(LOCAL, 7, NOW + OLD_MS - 1).notices, []);
  const [n] = summarize(LOCAL, 7, NOW + OLD_MS).notices;
  assert.equal(n.kind, "saved");
  assert.equal(n.machine, null);
  assert.ok(n.when);
  assert.deepEqual(summarize(LOCAL, 7).notices, []);
});

test("a saved read newer than the one held is taken even when its state is not newer, and an older one never replaces it", () => {
  adopt("", status({ read: NOW }), { result: result([row({ input: 1e6 })]), read: NOW }, NOW, false);
  assert.equal(adopt("", status({ read: NOW }), { result: result([row({ input: 1e6 }), row({ project: "/r/new", input: 9e6 })]), read: NOW + 1 }, NOW + 1, false), true);
  assert.equal(history.machines.get("").read, NOW + 1);
  assert.equal(summarize(LOCAL, 7).projects.length, 2);
  assert.equal(adopt("", status({ read: NOW }), { result: result([row({ input: 1 })]), read: NOW }, NOW + 2, false), false);
  assert.equal(summarize(LOCAL, 7).projects.length, 2);
});

test("a saved running read is believed only while a block was heard from lately and the read is young enough", () => {
  adopt("", status({ busy: NOW, read: null }), null, NOW, false);
  history.heard = NOW;
  assert.equal(summarize(LOCAL, 7, NOW + 60_000).notices[0].kind, "scanning");
  assert.notEqual(summarize(LOCAL, 7, NOW + HEARD_FOR_MS).notices[0]?.kind, "scanning");
  history.heard = NOW + SCAN_TIMEOUT_MS + RETRY_MS;
  assert.notEqual(summarize(LOCAL, 7, NOW + SCAN_TIMEOUT_MS + RETRY_MS).notices[0]?.kind, "scanning");
});

test("the project figures are built once per change, and only the notices follow the clock", () => {
  load("", result([row({ input: 1e6 })]));
  const first = summarize(LOCAL, 7, NOW);
  const later = summarize(LOCAL, 7, NOW + OLD_MS);
  assert.equal(later.projects, first.projects);
  assert.notDeepEqual(later.notices, first.notices);
});

const MAIN = "/Users/m/.claude";
const INSIGHT = "/Users/m/.claude-insight";
const CACHE = "/Users/m/.claude-memory-cache";
const CODEX = "/Users/m/.codex";
const OPENCODE = "/Users/m/.local/share/opencode";
const weekly = { ok: true, limits: [{ kind: "weekly", usedPercent: 10, resetsAt: new Date(NOW + 86_400_000).toISOString() }] };
const signIn = (folder, email, o = {}) => ({ agent: "claude", name: folder.split("/").pop(), folder, label: email ?? "", email, organization: null, plan: "Max", planType: "max", usage: email ? weekly : { ok: false, error: "no-token", message: "No sign-in." }, ...o });
const codexIn = (folder, email) => signIn(folder, email, { agent: "codex", label: email.split("@")[0], plan: "Plus", planType: "plus", usage: { ok: false, error: "idle", message: "Idle." } });
const probed = (machines, list = LOCAL) => gather(Object.fromEntries(Object.entries(machines).map(([key, accounts]) => [key, {
  at: NOW, accounts: parseProbe({ code: 0, stdout: JSON.stringify({ version: 1, accounts }) }).accounts,
}])), list, NOW).accounts;
const homesOf = (...list) => list.map(([agent, home, older = false, names = [home]]) => ({ agent, home, names, older }));
const near = (a, b) => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));
const sumOf = (items, f) => items.reduce((a, x) => a + x[f], 0);

function signedInMac() {
  load("", result([
    row({ home: MAIN, input: 1e6, output: 10 }),
    row({ home: MAIN, project: "/Users/m/Developer/api", input: 2e6, day: dayOf(NOW, 12) }),
    row({ home: INSIGHT, input: 3e6, day: dayOf(NOW, 40) }),
    row({ home: CACHE, input: 4e5, project: "/Users/m/.claude-memory-cache" }),
    row({ home: CODEX, agent: "codex", model: "gpt-6.2-sol", input: 5e5, day: dayOf(NOW, 3) }),
    row({ home: OPENCODE, agent: "opencode", model: "x", recordedCost: 0.75, day: dayOf(NOW, 2) }),
  ], [
    spent({ home: MAIN, seconds: 600 }),
    spent({ home: INSIGHT, seconds: 900, day: dayOf(NOW, 40) }),
    spent({ home: CODEX, agent: "codex", seconds: 120, day: dayOf(NOW, 3) }),
  ], { homes: homesOf(["claude", MAIN], ["claude", INSIGHT], ["claude", CACHE], ["codex", CODEX], ["opencode", OPENCODE]) }));
  return probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "b@example.com"), signIn(CACHE, null), codexIn(CODEX, "c@example.com")] });
}

test("each figure goes to the account signed in to its home folder, and a folder with no sign-in or no probed account is a group named by its agent and folder", () => {
  const accounts = signedInMac();
  const s = summarize(LOCAL, 90, NOW, accounts);
  const named = (e) => ({ name: accountName(e.a), label: ownLabel(e.a, e.a.plan) });
  const byEmail = Object.fromEntries(accounts.map((e) => [e.a.email ?? e.a.folder, e]));
  assert.deepEqual(s.accounts.map((g) => [g.agent, g.account.name, g.account.label, g.account.signedIn, g.input]), [
    ["claude", "Claude", "a@example.com", true, 3e6],
    ["claude", "Claude", "b@example.com", true, 3e6],
    ["claude", "Claude Code", "~/.claude-memory-cache", false, 4e5],
    ["codex", "ChatGPT", "c", true, 5e5],
    ["opencode", "OpenCode", "~/.local/share/opencode", false, 0],
  ]);
  for (const email of ["a@example.com", "b@example.com", "c@example.com"]) {
    const g = s.accounts.find((x) => x.account.label === named(byEmail[email]).label);
    assert.equal(g.account.name, named(byEmail[email]).name);
    assert.equal(g.account.plan, byEmail[email].a.plan);
  }
  const a = s.accounts[0];
  assert.deepEqual(a.projects.map((p) => [p.name, p.input, p.seconds]), [["api", 2e6, 0], ["shop", 1e6, 600]]);
  assert.deepEqual(a.models.map((m) => [m.key, m.slot]), [["claude\nclaude-opus-5-5", 0]]);
  assert.equal(new Set(s.accounts.map((g) => g.id)).size, 5);
  assert.ok(s.accounts.every((g) => !g.id.includes("@") && !g.id.includes("/")));
  assert.deepEqual(s.accounts.filter((g) => !g.account.signedIn).map((g) => g.account.machine), [null, null]);
});

test("in every range the account subtotals of cost, tokens and time add up to the overall figures, and each account's projects add up to its subtotal", () => {
  const accounts = signedInMac();
  for (const days of RANGES) {
    const s = summarize(LOCAL, days, NOW, accounts);
    assert.ok(s.accounts.length > 0);
    for (const f of ["seconds", "input", "uncached", "output", "cost"]) {
      assert.ok(near(sumOf(s.accounts, f), sumOf(s.projects, f)), `${days} ${f}`);
      for (const g of s.accounts) assert.ok(near(sumOf(g.projects, f), g[f]), `${days} ${f} ${g.id}`);
    }
    assert.ok(near(sumOf(s.accounts.flatMap((g) => g.models), "cost"), sumOf(s.projects.flatMap((p) => p.models), "cost")));
  }
  assert.deepEqual(summarize(LOCAL, 7, NOW, accounts).accounts.map((g) => g.account.label), ["a@example.com", "~/.claude-memory-cache", "c", "~/.local/share/opencode"]);
});

test("one account signed in on two machines and in two folders is one group, and its project on both machines is one project", () => {
  load("", result([row({ home: MAIN, input: 1e6 }), row({ home: INSIGHT, input: 2e6 })], [], { homes: homesOf(["claude", MAIN], ["claude", INSIGHT]) }));
  load("studio", result([row({ home: "/home/m/.claude", project: "/home/m/src/shop", input: 3e6 })], [spent({ home: "/home/m/.claude", project: "/home/m/src/shop", seconds: 60 })], { homes: homesOf(["claude", "/home/m/.claude"]) }));
  const accounts = probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "A@Example.com")], studio: [signIn("/home/m/.claude", "a@example.com")] }, TWO);
  const s = summarize(TWO, 30, NOW, accounts);
  assert.equal(s.accounts.length, 1);
  assert.deepEqual(s.accounts[0].projects.map((p) => [p.name, p.input, p.seconds]), [["shop", 6e6, 60]]);
  assert.equal(s.accounts[0].account.signedIn, true);
});

test("a home matches the probe's folder through any spelling the scanner found it under, a doubled or trailing slash included", () => {
  load("", result([row({ home: "/Volumes/data/claude", input: 1e6 }), row({ home: "/Volumes/data/other", input: 2e6 })], [],
    { homes: homesOf(["claude", "/Volumes/data/claude", false, [MAIN]], ["claude", "/Volumes/data/other", false, ["/Users/m/.claude-other"]]) }));
  const accounts = probed({ "": [signIn("/Users/m//.claude/", "a@example.com"), signIn("/Volumes/data/other", "b@example.com")] });
  assert.deepEqual(summarize(LOCAL, 30, NOW, accounts).accounts.map((g) => [g.account.label, g.input]), [["b@example.com", 2e6], ["a@example.com", 1e6]]);
});

test("before the accounts arrive every home is its own group named by its folder, and the groups follow the accounts once they arrive", () => {
  load("", result([row({ home: MAIN, input: 1e6 }), row({ home: INSIGHT, input: 2e6 })], [], { homes: homesOf(["claude", MAIN], ["claude", INSIGHT]) }));
  const before = summarize(LOCAL, 30, NOW);
  assert.deepEqual(before.accounts.map((g) => [g.account.name, g.account.label, g.account.signedIn]), [["Claude Code", "~/.claude-insight", false], ["Claude Code", "~/.claude", false]]);
  const after = summarize(LOCAL, 30, NOW, probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "a@example.com")] }));
  assert.deepEqual(after.accounts.map((g) => [g.account.label, g.input]), [["a@example.com", 3e6]]);
  assert.deepEqual(trends(LOCAL, 30).accounts.map((c) => c.account.label), ["~/.claude-insight", "~/.claude"]);
});

test("the same unknown folder on two machines is two groups, each naming its machine, and an account on one machine does not claim the other's folder", () => {
  load("", result([row({ home: CACHE, input: 1e6 }), row({ home: MAIN, input: 5e6 })], [], { homes: homesOf(["claude", CACHE], ["claude", MAIN]) }));
  load("studio", result([row({ home: CACHE, input: 2e6 }), row({ home: MAIN, input: 3e6 })], [], { homes: homesOf(["claude", CACHE], ["claude", MAIN]) }));
  const accounts = probed({ "": [signIn(MAIN, "a@example.com")] }, TWO);
  const s = summarize(TWO, 30, NOW, accounts);
  assert.deepEqual(s.accounts.map((g) => [g.account.label, g.account.machine, g.input]), [
    ["a@example.com", null, 5e6],
    ["~/.claude", "studio", 3e6],
    ["~/.claude-memory-cache", "studio", 2e6],
    ["~/.claude-memory-cache", null, 1e6],
  ]);
});

test("Trends gives one chart per account under the total, with the same ids as Projects, and their days add up to the total chart", () => {
  const accounts = signedInMac();
  for (const days of RANGES) {
    const t = trends(LOCAL, days, accounts);
    const s = summarize(LOCAL, days, NOW, accounts);
    const [total] = t.charts;
    assert.equal(total.id, "total");
    assert.deepEqual(t.accounts.map((c) => c.id).sort(), s.accounts.map((g) => g.id).sort());
    for (const f of ["cost", "tokens"]) assert.ok(near(sumOf(t.accounts, f), total[f]), `${days} ${f}`);
    total.days.forEach((day, i) => {
      const parts = t.accounts.flatMap((c) => [...c.days[i].values()]);
      assert.ok(near(sumOf(parts, "tokens"), sumOf([...day.values()], "tokens")), `${days} day ${i}`);
    });
    for (const c of t.accounts) assert.equal(c.days.length, days);
  }
  assert.deepEqual(trends(LOCAL, 90, accounts).accounts.map((c) => [c.agent, c.account.label]), [
    ["claude", "a@example.com"], ["claude", "b@example.com"], ["claude", "~/.claude-memory-cache"], ["codex", "c"], ["opencode", "~/.local/share/opencode"],
  ]);
});

test("an account's chart knows its days from its own homes: a home with older records is known from the read's start, and a home whose records start inside the range gets a mark naming its machine", () => {
  load("", result([row({ home: MAIN, input: 1e6, day: dayOf(NOW, 5) }), row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 10) }), row({ home: CODEX, agent: "codex", model: "gpt-6.2-sol", input: 1, day: dayOf(NOW, 4) })], [],
    { homes: homesOf(["claude", MAIN, true], ["claude", INSIGHT, false], ["codex", CODEX, false]), agents: { ...agents, claude: { status: "found", older: true } } }));
  load("studio", result([row({ home: "/home/m/.claude", input: 1e6, day: dayOf(NOW, 8) })], [], { homes: homesOf(["claude", "/home/m/.claude", false]) }));
  const accounts = probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "b@example.com"), codexIn(CODEX, "c@example.com")], studio: [signIn("/home/m/.claude", "b@example.com")] }, TWO);
  const t = trends(TWO, 30, accounts);
  const of = (label) => t.accounts.find((c) => c.account.label === label);
  const start = back(dayOf(NOW), DAYS - 1);
  assert.deepEqual([of("a@example.com").known, of("a@example.com").marks, of("a@example.com").held], [start, [], null]);
  const b = of("b@example.com");
  assert.equal(b.known, dayOf(NOW, 10));
  assert.equal(b.basis, "record");
  assert.deepEqual(b.marks, [{ day: dayOf(NOW, 10), machine: null, at: 19 }, { day: dayOf(NOW, 8), machine: "studio", at: 21 }]);
  assert.equal(b.trend.tokens[19 + 5], null);
  assert.notEqual(b.trend.tokens[19 + 6], null);
  assert.deepEqual([of("c").known, of("c").marks], [start, []]);
  assert.equal(t.charts[0].known, start);
});

test("an account read in part, or with a read still pending, claims no first record, and its days before the earliest record stay not known for want of a full read", () => {
  load("", result([row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 10) })], [], { homes: homesOf(["claude", INSIGHT, null]) }));
  const accounts = probed({ "": [signIn(INSIGHT, "b@example.com")] });
  const c = trends(LOCAL, 30, accounts).accounts[0];
  assert.deepEqual([c.known, c.basis, c.marks], [dayOf(NOW, 10), "unread", []]);
  reset();
  load("", result([row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 10) })], [], { homes: homesOf(["claude", INSIGHT, false]), stats: { filesRead: 1, bytesRead: 1, pending: 2, ms: 1 } }));
  const p = trends(LOCAL, 30, accounts).accounts[0];
  assert.deepEqual([p.known, p.basis, p.marks], [dayOf(NOW, 10), "unread", []]);
});

test("an account signed in on a listed machine that has no read yet has its days before the first record not known for want of a full read, as the provider chart has", () => {
  load("", result([row({ home: MAIN, input: 1e6, day: dayOf(NOW, 10) })], [], { homes: homesOf(["claude", MAIN, false]) }));
  const accounts = probed({ "": [signIn(MAIN, "a@example.com")], studio: [signIn("/home/m/.claude", "a@example.com")] }, TWO);
  const t = trends(TWO, 30, accounts);
  assert.deepEqual([t.accounts[0].basis, t.charts.find((c) => c.id === "claude").basis], ["unread", "unread"]);
  assert.deepEqual(trends(LOCAL, 30, probed({ "": [signIn(MAIN, "a@example.com")] })).accounts[0].basis, "record");
});

test("a home the scanner lists only from saved records, and saved records with no home, read as fully known once the scanner says whether they hold older records", () => {
  const gone = "/Users/m/.claude-gone";
  load("", result([row({ home: gone, input: 1e6, day: dayOf(NOW, 10) }), row({ home: "", input: 2e6, day: dayOf(NOW, 8) })], [],
    { homes: [{ agent: "claude", home: gone, names: [], older: false }, { agent: "claude", home: "", names: [], older: false }] }));
  const t = trends(LOCAL, 30, []);
  const of = (label) => t.accounts.find((c) => c.account.label === label);
  assert.deepEqual([of("~/.claude-gone").basis, of("~/.claude-gone").marks.map((m) => m.day)], ["record", [dayOf(NOW, 10)]]);
  assert.deepEqual([of(null).basis, of(null).known, of(null).account.name, of(null).account.signedIn], ["record", dayOf(NOW, 8), "Claude Code", false]);
});

test("two homes of one account on one machine give one mark at the earlier first record, and a home with older records makes every day known", () => {
  load("", result([row({ home: MAIN, input: 1e6, day: dayOf(NOW, 5) }), row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 12) })], [],
    { homes: homesOf(["claude", MAIN, false], ["claude", INSIGHT, false]) }));
  const accounts = probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "a@example.com")] });
  const c = trends(LOCAL, 30, accounts).accounts[0];
  assert.deepEqual([c.known, c.basis, c.marks], [dayOf(NOW, 12), "record", [{ day: dayOf(NOW, 12), machine: null, at: 17 }]]);
  reset();
  load("", result([row({ home: MAIN, input: 1e6, day: dayOf(NOW, 5) }), row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 12) })], [],
    { homes: homesOf(["claude", MAIN, true], ["claude", INSIGHT, false]) }));
  const d = trends(LOCAL, 30, accounts).accounts[0];
  assert.deepEqual([d.known, d.basis, d.marks], [back(dayOf(NOW), DAYS - 1), "record", []]);
  reset();
  load("", result([row({ home: MAIN, input: 1e6, day: dayOf(NOW, 5) }), row({ home: INSIGHT, input: 1e6, day: dayOf(NOW, 12) })], [],
    { homes: homesOf(["claude", MAIN, null], ["claude", INSIGHT, false]) }));
  const e = trends(LOCAL, 30, accounts).accounts[0];
  assert.deepEqual([e.known, e.basis, e.marks], [dayOf(NOW, 12), "unread", []]);
});

test("Trends on the same figures names its charts by folder with no accounts, and by account once the accounts arrive", () => {
  load("", result([row({ home: MAIN, input: 1e6 }), row({ home: INSIGHT, input: 2e6 })], [], { homes: homesOf(["claude", MAIN], ["claude", INSIGHT]) }));
  assert.deepEqual(trends(LOCAL, 30).accounts.map((c) => [c.account.label, c.account.signedIn]), [["~/.claude-insight", false], ["~/.claude", false]]);
  const accounts = probed({ "": [signIn(MAIN, "a@example.com"), signIn(INSIGHT, "b@example.com")] });
  assert.deepEqual(trends(LOCAL, 30, accounts).accounts.map((c) => [c.account.label, c.account.signedIn]), [["b@example.com", true], ["a@example.com", true]]);
});

test("OpenCode history stays a group with no account beside a probed OpenCode account", () => {
  load("", result([row({ home: OPENCODE, agent: "opencode", model: "x", recordedCost: 1 })], [], { homes: homesOf(["opencode", OPENCODE]) }));
  const go = { agent: "opencode", name: "opencode", folder: "opencode/ab12cd34", label: "Acme", email: "o@example.com", organization: "Acme", keyId: "ab12cd34", plan: "Go", planType: "go",
    usage: { ok: true, limits: [{ kind: "rolling", usedPercent: 5, resetsAt: new Date(NOW + 3_600_000).toISOString() }] } };
  const accounts = probed({ "": [go] });
  assert.equal(accounts.length, 1);
  assert.deepEqual(summarize(LOCAL, 30, NOW, accounts).accounts.map((g) => [g.account.name, g.account.label, g.account.signedIn]), [["OpenCode", "~/.local/share/opencode", false]]);
  assert.deepEqual(trends(LOCAL, 30, accounts).accounts.map((c) => c.account.signedIn), [false]);
});
