import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { history, reset, want, due, wake, begin, settle, summarize, refresh, identify, sinceOf, dayOf, OTHER, SLOTS, FRESH_MS, RETRY_MS, WANT_MS, WAKE_MS, DAYS } from "../mods/usage/history.js";
import { estimate } from "../mods/usage/prices.js";
import { SCAN_TIMEOUT_MS } from "../mods/usage/scan.js";

const NOW = new Date(2026, 11, 23, 15, 0).getTime();
const LOCAL = [{ name: null, layout: "ready" }];
const TWO = [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }];
const agents = { claude: { status: "found" }, codex: { status: "none" }, opencode: { status: "none" } };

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
  load("", { ok: false, code: "busy" });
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
