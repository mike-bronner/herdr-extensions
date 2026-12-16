import { test } from "node:test";
import assert from "node:assert/strict";
import * as chatCopy from "../mods/agent-chat/sweep.js";
import * as headerCopy from "../mods/agent-chat-pane/sweep.js";
import { HOSTED_KEY, SWITCHING_KEY, SWITCHING_MS, TAKING_KEY } from "../mods/agent-chat/switch.js";
import { DRAFTS_KEY } from "../mods/agent-chat/open.js";
import { SESSION_LABEL, SWITCH_LABEL } from "../mods/agent-chat-pane/pair.js";

const A = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const host = (address, session, state = "live") => ({ address, state, labels: { [SESSION_LABEL]: session } });

function world({ terminals, panes, hosted = {}, store = {}, machines = [{ name: null, layout: "ready" }], own = "p1" }) {
  const w = {
    at: 1_000_000,
    killed: [],
    own,
    terminals,
    panes: [{ pane: "p1", terminal: "t1", tab: "tab1" }, ...panes],
    machines,
    store: { [HOSTED_KEY]: hosted, ...store },
  };
  w.io = {
    own: () => w.own,
    terminals: () => w.terminals,
    panes: () => w.panes,
    machines: () => w.machines,
    shared: (key) => w.store[key],
    setShared: (key, value) => { w.store[key] = value; return null; },
    hc: (args) => { w.killed.push(args); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); },
    now: () => w.at,
  };
  return w;
}

const settle = () => new Promise((r) => setImmediate(r));

async function run(m, w, steps) {
  let seen = new Map();
  for (const step of steps) {
    w.at += step;
    seen = m.sweep(seen, w.io);
    await settle();
  }
  return seen;
}

const closedChat = () => world({ terminals: [host("t9", A)], panes: [] });

for (const [name, m] of [["agent-chat", chatCopy], ["agent-chat-pane", headerCopy]]) {
  test(`${name}: a host whose chat pane closed ends with hc kill once it stays without a pane for ORPHAN_MS`, async () => {
    const w = closedChat();
    let seen = new Map();
    for (const step of [0, m.SWEEP_MS]) {
      w.at += step;
      seen = m.sweep(seen, w.io);
    }
    await settle();
    assert.deepEqual(w.killed, [], "two sightings inside ORPHAN_MS end nothing");
    w.at += m.ORPHAN_MS - m.SWEEP_MS;
    m.sweep(seen, w.io);
    await settle();
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: the end comes within ORPHAN_MS plus one SWEEP_MS of the close`, async () => {
    const w = closedChat();
    let seen = new Map();
    for (let waited = 0; waited <= m.ORPHAN_MS + m.SWEEP_MS && w.killed.length === 0; waited += m.SWEEP_MS) {
      seen = m.sweep(seen, w.io);
      await settle();
      w.at += m.SWEEP_MS;
    }
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: a host on another machine ends through its machine address when that machine's layout is ready`, async () => {
    const w = world({ terminals: [host("vps/t9", A)], panes: [], machines: [{ name: null, layout: "ready" }, { name: "vps", layout: "ready" }] });
    await run(m, w, [0, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, [["kill", "vps/t9"]]);
  });

  test(`${name}: a host stays while its machine's layout is loading, unavailable or unknown`, async () => {
    for (const machines of [[{ name: null, layout: "ready" }, { name: "vps", layout: "loading" }], [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }], [{ name: null, layout: "ready" }]]) {
      const w = world({ terminals: [host("vps/t9", A)], panes: [], machines });
      await run(m, w, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
      assert.deepEqual(w.killed, [], JSON.stringify(machines));
    }
    const local = world({ terminals: [host("t9", A)], panes: [], machines: [{ name: null, layout: "loading" }] });
    await run(m, local, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(local.killed, []);
  });

  test(`${name}: nothing ends while Herdr does not list the sweeping copy's own pane, as when the window goes away`, async () => {
    const w = world({ terminals: [host("t9", A)], panes: [], own: "gone" });
    await run(m, w, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, []);
    const empty = world({ terminals: [host("t9", A)], panes: [] });
    empty.panes = [];
    await run(m, empty, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(empty.killed, []);
  });

  test(`${name}: a chat pane that comes back after a restart keeps its host`, async () => {
    const w = world({ terminals: [host("t9", A)], panes: [{ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab2" }], hosted: { chat1: { session: A, machine: null } } });
    await run(m, w, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, []);
  });

  test(`${name}: sightings from before a gap longer than ORPHAN_MS do not count, so one read after a pause ends nothing`, async () => {
    const w = closedChat();
    let seen = await run(m, w, [0]);
    w.at += m.ORPHAN_MS + 1;
    seen = m.sweep(seen, w.io);
    await settle();
    assert.deepEqual(w.killed, []);
    w.at += m.ORPHAN_MS;
    m.sweep(seen, w.io);
    await settle();
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: a host still shown by another chat pane keeps running when one of its panes closes`, async () => {
    const w = world({ terminals: [host("t9", A)], panes: [{ pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" }], hosted: { chat1: { session: A, machine: null }, chat2: { session: A, machine: null } } });
    await run(m, w, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, []);
  });

  test(`${name}: only the session without a pane ends when another session keeps its pane`, async () => {
    const w = world({ terminals: [host("t9", A), host("t10", B)], panes: [{ pane: "chat2", terminal: null, mod: "agent-chat", tab: "tab2" }], hosted: { chat1: { session: A, machine: null }, chat2: { session: B, machine: null } } });
    await run(m, w, [0, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: a host whose pane shows again during the grace is not ended`, async () => {
    const w = closedChat();
    let seen = await run(m, w, [0, m.SWEEP_MS]);
    w.panes = [...w.panes, { pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1" }];
    w.store[HOSTED_KEY] = { chat1: { session: A, machine: null } };
    w.at += m.SWEEP_MS;
    seen = m.sweep(seen, w.io);
    w.panes = w.panes.filter((p) => p.pane !== "chat1");
    w.at += m.SWEEP_MS;
    seen = m.sweep(seen, w.io);
    await settle();
    assert.deepEqual(w.killed, [], "the grace starts again once the pane goes");
  });

  test(`${name}: nothing ends while a switch or a takeover is running, and a switch mark older than SWITCHING_MS no longer holds it back`, async () => {
    const switching = closedChat();
    switching.store[SWITCHING_KEY] = { [A]: switching.at };
    await run(m, switching, [0, m.ORPHAN_MS]);
    assert.deepEqual(switching.killed, []);
    const taking = closedChat();
    taking.store[TAKING_KEY] = { t1: taking.at };
    await run(m, taking, [0, m.ORPHAN_MS]);
    assert.deepEqual(taking.killed, []);
    const stale = closedChat();
    stale.store[SWITCHING_KEY] = { [A]: stale.at - SWITCHING_MS };
    await run(m, stale, [0, m.ORPHAN_MS]);
    assert.deepEqual(stale.killed, [["kill", "t9"]]);
  });

  test(`${name}: a chat pane with no session on record holds every host, while a New chat pane does not`, async () => {
    const unknown = world({ terminals: [host("t9", A)], panes: [{ pane: "chat3", terminal: null, mod: "agent-chat", tab: "tab2" }] });
    await run(m, unknown, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(unknown.killed, [], "a takeover or start pane may not have recorded its session yet");
    const draft = world({ terminals: [host("t9", A)], panes: [{ pane: "chat3", terminal: null, mod: "agent-chat", tab: "tab2" }], store: { [DRAFTS_KEY]: { chat3: true } } });
    await run(m, draft, [0, m.ORPHAN_MS]);
    assert.deepEqual(draft.killed, [["kill", "t9"]]);
  });

  test(`${name}: a takeover pane marked as showing no session lets the sweep end an orphan host, and keeps a shown host and every switch terminal`, async () => {
    const chats = [{ pane: "chat3", terminal: null, mod: "agent-chat", tab: "tab2" }, { pane: "chat4", terminal: null, mod: "agent-chat", tab: "tab2" }];
    const terminals = [host("t8", B), host("t9", A), { address: "t2", state: "live", labels: { [SWITCH_LABEL]: A } }];
    const hosted = { chat4: { session: B, machine: null } };
    const w = world({ terminals, panes: chats, hosted, store: { [m.EMPTY_KEY]: { chat3: true } } });
    await run(m, w, [0, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, [["kill", "t9"]]);
    const unmarked = world({ terminals, panes: chats, hosted, store: { [m.EMPTY_KEY]: { chat3: "yes", chat9: true } } });
    await run(m, unmarked, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(unmarked.killed, [], "only a true mark for the pane itself counts");
  });

  test(`${name}: terminals that are not live agent-chat hosts are never ended`, async () => {
    const w = world({ terminals: [host("t9", A, "finished"), { address: "t3", state: "live", labels: {} }, { address: "t4", state: "live" }, host("t5", "not-a-session"), host("", A)], panes: [] });
    await run(m, w, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, []);
  });

  test(`${name}: once one copy ends a host, other copies leave it for ENDING_MS and then may end it again`, async () => {
    const w = closedChat();
    let first = new Map();
    let second = new Map();
    for (const step of [0, m.ORPHAN_MS]) {
      w.at += step;
      first = m.sweep(first, w.io);
      second = m.sweep(second, w.io);
    }
    await settle();
    assert.deepEqual(w.killed, [["kill", "t9"]]);
    for (let waited = m.SWEEP_MS; waited < m.ENDING_MS; waited += m.SWEEP_MS) {
      w.at += m.SWEEP_MS;
      second = m.sweep(second, w.io);
    }
    await settle();
    assert.deepEqual(w.killed, [["kill", "t9"]]);
    w.at += m.SWEEP_MS;
    m.sweep(second, w.io);
    await settle();
    assert.deepEqual(w.killed, [["kill", "t9"], ["kill", "t9"]]);
  });

  test(`${name}: a failing hc kill is swallowed so the sweep keeps running`, async () => {
    const w = closedChat();
    w.io.hc = () => { throw new Error("hc gone"); };
    await run(m, w, [0, m.ORPHAN_MS]);
    assert.ok(Number.isFinite(w.store[m.ENDING_KEY].t9));
  });
}
