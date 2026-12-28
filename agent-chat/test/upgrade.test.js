import { test } from "node:test";
import assert from "node:assert/strict";
import { olderHost, quietHost, upgradeDue } from "../mods/agent-chat/upgrade.js";

const QUIET = { protocol: 1, version: "1.4.0", session_state: "idle", requests: [], queue: { paused: false, items: [] }, bangs: [], pending_context: 0, tasks: [], ended: null };
const ITEM = { qid: "0b9c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11", text: "Then run the tests.", paths: [], at: 1 };

test("a host is older only when its version is below the mod's, number by number", () => {
  for (const version of ["1.4.9", "0.9.0", "1.5.0", "1.4.10"]) assert.equal(olderHost(version, "1.5.1"), true, version);
  assert.equal(olderHost("1.9.0", "1.10.0"), true, "numbers compare as numbers, not text");
  for (const version of ["1.5.1", "1.5.2", "1.6.0", "2.0.0", "1.10.0"]) assert.equal(olderHost(version, "1.5.1"), false, version);
});

test("a version that is missing or not three numbers is never older, and neither is any version when the mod's own is unknown", () => {
  for (const version of [undefined, null, 1, "", "1.4", "1.4.0-beta", "v1.4.0", "1.4.0.1"]) assert.equal(olderHost(version, "1.5.0"), false, String(version));
  for (const own of [undefined, null, "", "1.5"]) assert.equal(olderHost("1.0.0", own), false, String(own));
});

test("a host is quiet when it is idle with no request, no queued item, no running ! line, no held ! result and no task", () => {
  assert.equal(quietHost(QUIET), true);
  assert.equal(quietHost({ ...QUIET, queue: { paused: true, items: [] } }), true, "a paused empty queue holds nothing");
});

test("a running turn, an open request, a queued item, a running ! line, a held ! result, a task, a background task or an exit makes the host not quiet", () => {
  const busy = {
    running: { session_state: "running" },
    "requires action": { session_state: "requires_action" },
    request: { requests: [{ request_id: "r1", type: "permission" }] },
    queued: { queue: { paused: false, items: [ITEM] } },
    "paused queue": { queue: { paused: true, items: [ITEM] } },
    bang: { bangs: [{ qid: ITEM.qid, command: "make", at: 1 }] },
    "held result": { pending_context: 1 },
    task: { tasks: [{ task_id: "t1" }] },
    "background task": { background_tasks: ["b1"] },
    ended: { ended: { at: 1, code: 0, reason: "stopped", unsent: [] } },
  };
  for (const [name, patch] of Object.entries(busy)) assert.equal(quietHost({ ...QUIET, ...patch }), false, name);
});

test("a state whose quiet fields are missing or malformed is not quiet", () => {
  for (const field of ["session_state", "requests", "queue", "bangs", "pending_context", "tasks", "ended"]) {
    const { [field]: _gone, ...rest } = QUIET;
    assert.equal(quietHost(rest), false, `no ${field}`);
  }
  const malformed = { requests: {}, queue: { items: "none" }, bangs: null, pending_context: "0", tasks: {}, session_state: "IDLE" };
  for (const [field, value] of Object.entries(malformed)) assert.equal(quietHost({ ...QUIET, [field]: value }), false, `${field} ${JSON.stringify(value)}`);
  for (const state of [null, undefined, "idle", []]) assert.equal(quietHost(state), false, String(state));
});

test("a state from a host before background_tasks is quiet without the field, and one with an empty list is quiet, but a list of another type is not", () => {
  assert.equal("background_tasks" in QUIET, false);
  assert.equal(quietHost({ ...QUIET, background_tasks: [] }), true);
  for (const value of [null, {}, "b1", 0]) assert.equal(quietHost({ ...QUIET, background_tasks: value }), false, JSON.stringify(value));
  assert.equal(upgradeDue({ ...QUIET, background_tasks: ["b1"] }, "1.5.0"), false, "an older host with background work waits");
});

test("an upgrade is due only for an older host that is quiet", () => {
  assert.equal(upgradeDue(QUIET, "1.5.0"), true);
  assert.equal(upgradeDue({ ...QUIET, session_state: "running" }, "1.5.0"), false, "an older host in a turn waits");
  assert.equal(upgradeDue(QUIET, "1.4.0"), false, "the mod's own version");
  assert.equal(upgradeDue(QUIET, "1.3.0"), false, "a newer host");
  assert.equal(upgradeDue({ ...QUIET, version: undefined }, "1.5.0"), false, "no version");
  assert.equal(upgradeDue(null, "1.5.0"), false);
});
