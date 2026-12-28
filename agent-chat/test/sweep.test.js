import { test } from "node:test";
import assert from "node:assert/strict";
import * as chatCopy from "../mods/agent-chat/sweep.js";
import * as headerCopy from "../mods/agent-chat-pane/sweep.js";
import { HOSTED_KEY, SWITCHING_KEY, SWITCHING_MS, TAKING_KEY } from "../mods/agent-chat/switch.js";
import { DRAFTS_KEY } from "../mods/agent-chat/open.js";
import { SESSION_LABEL } from "../mods/agent-chat-pane/pair.js";
import { SWITCH_LABEL } from "../mods/agent-chat/continue.js";

const A = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const host = (address, session, state = "live", extra = {}) => ({ address, state, labels: { [SESSION_LABEL]: session }, ...extra });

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

async function run(m, w, steps, from = new Map()) {
  let seen = from;
  for (const step of steps) {
    w.at += step;
    seen = m.sweep(seen, w.io);
    await settle();
  }
  return seen;
}

const every = (m, ms) => Array.from({ length: Math.ceil(ms / m.SWEEP_MS) }, () => m.SWEEP_MS);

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

  const shownA = { chat1: { session: A, machine: null } };
  const chat1 = [{ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab2" }];

  test(`${name}: of two hosts for a shown session, the sweep keeps the newest and ends the older once both stay for DUPLICATE_MS`, async () => {
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 }), host("t9", A, "live", { created_ms: 1000 })], panes: chat1, hosted: shownA });
    const seen = await run(m, w, [0, ...every(m, m.DUPLICATE_MS - m.SWEEP_MS)]);
    assert.deepEqual(w.killed, [], "a duplicate gets the longer grace, so a starting host can still refuse and exit");
    await run(m, w, [m.SWEEP_MS], seen);
    assert.deepEqual(w.killed, [["kill", "t9"]], "a newer host outlives its startup lock check only by holding the lock, so the older one is the stray");
  });

  test(`${name}: of three hosts for a shown session, the two older ones end`, async () => {
    const w = world({ terminals: [host("t7", A, "live", { created_ms: 3000 }), host("t8", A, "live", { created_ms: 5000 }), host("t9", A, "live", { created_ms: 4000 })], panes: chat1, hosted: shownA });
    await run(m, w, [0, ...every(m, m.DUPLICATE_MS)]);
    assert.deepEqual(w.killed.sort(), [["kill", "t7"], ["kill", "t9"]]);
  });

  test(`${name}: a duplicate that leaves during the grace ends nothing, and a lone host of a shown session is never a duplicate`, async () => {
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 }), host("t9", A, "live", { created_ms: 1000 })], panes: chat1, hosted: shownA });
    const seen = await run(m, w, [0, m.SWEEP_MS]);
    w.terminals = [w.terminals[1]];
    await run(m, w, every(m, 2 * m.DUPLICATE_MS), seen);
    assert.deepEqual(w.killed, []);
  });

  test(`${name}: hosts of one session on two machines are not duplicates`, async () => {
    const machines = [{ name: null, layout: "ready" }, { name: "vps", layout: "ready" }];
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 }), host("vps/t9", A, "live", { created_ms: 1000 })], panes: chat1, hosted: shownA, machines });
    await run(m, w, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
    assert.deepEqual(w.killed, []);
  });

  test(`${name}: duplicates on a remote machine end through the machine address`, async () => {
    const machines = [{ name: null, layout: "ready" }, { name: "vps", layout: "ready" }];
    const w = world({ terminals: [host("vps/t8", A, "live", { created_ms: 2000 }), host("vps/t9", A, "live", { created_ms: 1000 })], panes: chat1, hosted: { chat1: { session: A, machine: "vps" } }, machines });
    await run(m, w, [0, ...every(m, m.DUPLICATE_MS)]);
    assert.deepEqual(w.killed, [["kill", "vps/t9"]]);
  });

  test(`${name}: duplicates end nothing when the newest cannot be told, by a tie or a missing start time`, async () => {
    for (const times of [[2000, 2000], [2000, undefined], [2000, "1000"]]) {
      const w = world({ terminals: [host("t8", A, "live", { created_ms: times[0] }), host("t9", A, "live", { created_ms: times[1] })], panes: chat1, hosted: shownA });
      await run(m, w, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
      assert.deepEqual(w.killed, [], JSON.stringify(times));
    }
    const three = world({ terminals: [host("t7", A, "live", { created_ms: 1000 }), host("t8", A, "live", { created_ms: 2000 }), host("t9", A, "live", { created_ms: 2000 })], panes: chat1, hosted: shownA });
    await run(m, three, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
    assert.deepEqual(three.killed, [], "a tie for newest keeps the whole group");
  });

  test(`${name}: an orphan host that is mid-turn or waiting on an answer stays, and ends ORPHAN_MS after it goes quiet`, async () => {
    for (const status of ["working", "blocked"]) {
      const w = world({ terminals: [host("t9", A, "live", { status })], panes: [] });
      let seen = await run(m, w, [0, ...every(m, 3 * m.ORPHAN_MS)]);
      assert.deepEqual(w.killed, [], status);
      w.terminals = [host("t9", A, "live", { status: "idle" })];
      seen = await run(m, w, [m.SWEEP_MS, m.SWEEP_MS], seen);
      assert.deepEqual(w.killed, [], `${status}: the grace starts when the host goes quiet`);
      await run(m, w, [m.SWEEP_MS], seen);
      assert.deepEqual(w.killed, [["kill", "t9"]], status);
    }
  });

  test(`${name}: an orphan host whose status is idle, done or unreported ends, and one with a status the sweep does not know stays`, async () => {
    for (const status of ["idle", "done", null, undefined]) {
      const w = world({ terminals: [host("t9", A, "live", { status })], panes: [] });
      await run(m, w, [0, m.ORPHAN_MS]);
      assert.deepEqual(w.killed, [["kill", "t9"]], String(status));
    }
    for (const status of ["thinking", "error", { app: "agent-chat", state: "idle" }, ""]) {
      const w = world({ terminals: [host("t9", A, "live", { status })], panes: [] });
      await run(m, w, [0, ...every(m, 2 * m.ORPHAN_MS)]);
      assert.deepEqual(w.killed, [], JSON.stringify(status));
    }
  });

  test(`${name}: an older duplicate that is mid-turn or waiting stays until it goes quiet`, async () => {
    for (const status of ["working", "blocked"]) {
      const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 }), host("t9", A, "live", { created_ms: 1000, status })], panes: chat1, hosted: shownA });
      const seen = await run(m, w, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
      assert.deepEqual(w.killed, [], status);
      w.terminals[1] = host("t9", A, "live", { created_ms: 1000, status: "idle" });
      const quiet = await run(m, w, [m.SWEEP_MS, ...every(m, m.DUPLICATE_MS - m.SWEEP_MS)], seen);
      assert.deepEqual(w.killed, [], `${status}: the grace starts again when the host goes quiet`);
      await run(m, w, [m.SWEEP_MS], quiet);
      assert.deepEqual(w.killed, [["kill", "t9"]], status);
    }
  });

  test(`${name}: a busy newest host is still the one kept, so its quiet older duplicate ends and it never does`, async () => {
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000, status: "working" }), host("t9", A, "live", { created_ms: 1000, status: "idle" })], panes: chat1, hosted: shownA });
    await run(m, w, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: when a duplicate pair loses its pane, the older host ends at once and the kept host gets its full ORPHAN_MS`, async () => {
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 }), host("t9", A, "live", { created_ms: 1000 })], panes: chat1, hosted: shownA });
    let seen = await run(m, w, [0, m.SWEEP_MS, m.SWEEP_MS, m.SWEEP_MS]);
    assert.deepEqual(w.killed, []);
    w.panes = w.panes.filter((p) => p.pane !== "chat1");
    seen = await run(m, w, [m.SWEEP_MS], seen);
    assert.deepEqual(w.killed, [["kill", "t9"]], "the older host was already sighted past ORPHAN_MS");
    seen = await run(m, w, [m.SWEEP_MS], seen);
    assert.deepEqual(w.killed, [["kill", "t9"]], "the kept host's grace starts when the pane closes");
    await run(m, w, [m.SWEEP_MS], seen);
    assert.deepEqual(w.killed, [["kill", "t9"], ["kill", "t8"]]);
  });

  test(`${name}: terminals that agent-chat did not start are never ended, quiet or busy, with or without a session id`, async () => {
    const foreign = [
      { address: "t3", state: "live", argv: ["claude"], status: "idle", labels: { "herdr.space": "sp1" } },
      { address: "t4", state: "live", argv: ["node", "host.mjs", "run"], status: "idle", name: "hc-chat", labels: { "herdr-chat.session": A }, created_ms: 1000 },
      { address: "t5", state: "live", argv: ["node", "host.mjs", "run"], status: "working", labels: { "herdr-chat.session": A }, created_ms: 900 },
      { address: "t6", state: "live", argv: ["claude", "--resume", A], status: "done", name: `ac-${A.slice(0, 29)}`, created_ms: 800 },
      { address: "t2", state: "live", status: "idle", labels: { [SWITCH_LABEL]: A }, created_ms: 700 },
    ];
    const orphaned = world({ terminals: foreign, panes: [] });
    await run(m, orphaned, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
    assert.deepEqual(orphaned.killed, []);
    const shown = world({ terminals: [host("t8", A, "live", { created_ms: 100 }), ...foreign], panes: chat1, hosted: shownA });
    await run(m, shown, [0, ...every(m, 2 * m.DUPLICATE_MS)]);
    assert.deepEqual(shown.killed, [], "a foreign terminal never makes agent-chat's own host look like a duplicate");
  });

  test(`${name}: a block copy, which has no pane of its own, ends a host whose last chat pane closed while no chat pane shows`, async () => {
    const w = closedChat();
    w.own = null;
    w.io.block = () => true;
    await run(m, w, [0, m.ORPHAN_MS]);
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: a block copy finds nothing while panes() lists no pane, and a copy that is not a block still needs its own pane listed`, async () => {
    const empty = closedChat();
    empty.own = null;
    empty.panes = [];
    empty.io.block = () => true;
    await run(m, empty, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(empty.killed, []);
    const paneless = closedChat();
    paneless.own = null;
    await run(m, paneless, [0, m.ORPHAN_MS, m.ORPHAN_MS]);
    assert.deepEqual(paneless.killed, [], "without the block flag a copy with no pane sweeps nothing");
  });

  test(`${name}: a block copy and a pane header copy sweeping the same store end a closed chat's host once`, async () => {
    const w = closedChat();
    const header = { ...w.io };
    const block = { ...w.io, own: () => null, block: () => true };
    let seenHeader = new Map();
    let seenBlock = new Map();
    for (const step of [0, m.SWEEP_MS, m.ORPHAN_MS, m.SWEEP_MS]) {
      w.at += step;
      seenBlock = m.sweep(seenBlock, block);
      seenHeader = m.sweep(seenHeader, header);
      await settle();
    }
    assert.deepEqual(w.killed, [["kill", "t9"]]);
  });

  test(`${name}: a sweep with nothing to end reads only Herdr's in-memory lists and shared values, and runs no command`, async () => {
    const calls = [];
    const w = world({ terminals: [host("t8", A, "live", { created_ms: 2000 })], panes: chat1, hosted: shownA });
    for (const [key, fn] of Object.entries(w.io)) w.io[key] = (...args) => { calls.push(key); return fn(...args); };
    await run(m, w, every(m, 2 * m.DUPLICATE_MS));
    assert.deepEqual(w.killed, []);
    assert.deepEqual([...new Set(calls)].sort(), ["machines", "now", "own", "panes", "shared", "terminals"]);
  });
}
