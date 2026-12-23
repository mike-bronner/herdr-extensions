import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPump } from "../mods/agent-chat/pump.js";

const clock = () => {
  const time = { now: 1000 };
  return { time, now: () => time.now };
};
const cx = () => ({ notified: 0, notify() { this.notified += 1; } });

test("a pump wakes each sleep on the first run at or after its time, and no earlier", async () => {
  const { time, now } = clock();
  const pump = createPump(now);
  const woke = [];
  pump.sleep(100).then(() => woke.push("short"));
  pump.sleep(300).then(() => woke.push("long"));
  pump.sleep().then(() => woke.push("now"));
  time.now = 1099;
  pump.run(cx());
  await null;
  assert.deepEqual(woke, ["now"]);
  time.now = 1100;
  pump.run(cx());
  await null;
  assert.deepEqual(woke, ["now", "short"]);
  time.now = 2000;
  pump.run(cx());
  pump.run(cx());
  await null;
  assert.deepEqual(woke, ["now", "short", "long"]);
});

test("a pump redraws once per run after a mark, and not on a run with no mark", () => {
  const pump = createPump(() => 0);
  const view = cx();
  pump.run(view);
  assert.equal(view.notified, 0);
  pump.mark();
  pump.mark();
  pump.run(view);
  assert.equal(view.notified, 1);
  pump.run(view);
  assert.equal(view.notified, 1);
});

test("a pump runs each later step once with the run's cx, in order, and a step that throws is reported while the rest and the redraw still run", () => {
  const pump = createPump(() => 0);
  const view = cx();
  const ran = [];
  const failed = [];
  pump.later((given) => ran.push(["first", given === view]));
  pump.later(() => {
    throw new Error("broken step");
  });
  pump.later((given) => ran.push(["last", given === view]));
  pump.mark();
  pump.run(view, (error) => failed.push(error.message));
  assert.deepEqual(ran, [["first", true], ["last", true]]);
  assert.deepEqual(failed, ["broken step"]);
  assert.equal(view.notified, 1);
  pump.run(view);
  assert.equal(ran.length, 2);
});

test("a step added by a later step waits for the next run", () => {
  const pump = createPump(() => 0);
  const ran = [];
  pump.later(() => {
    ran.push("outer");
    pump.later(() => ran.push("inner"));
  });
  pump.run(cx());
  assert.deepEqual(ran, ["outer"]);
  pump.run(cx());
  assert.deepEqual(ran, ["outer", "inner"]);
});

test("a closed pump still wakes its sleeps, runs no step and redraws nothing, and is idle only once no sleep is left", async () => {
  const { time, now } = clock();
  const pump = createPump(now);
  const view = cx();
  const ran = [];
  let woke = false;
  pump.sleep(100).then(() => (woke = true));
  pump.later(() => ran.push("step"));
  pump.mark();
  assert.equal(pump.idle(), false);
  pump.close();
  pump.later(() => ran.push("late"));
  assert.equal(pump.idle(), false, "a sleep is still waiting");
  time.now = 1100;
  pump.run(view);
  await null;
  assert.equal(woke, true);
  assert.deepEqual(ran, []);
  assert.equal(view.notified, 0);
  assert.equal(pump.idle(), true);
});

test("a closed pump is not idle while held work runs, even with no sleep waiting, and the held work's answer or failure reaches its caller", async () => {
  const pump = createPump(() => 0);
  pump.close();
  assert.equal(pump.idle(), true);
  let finish;
  const held = pump.hold(() => new Promise((resolve) => (finish = resolve)));
  assert.equal(pump.idle(), false);
  await null;
  finish("done");
  assert.equal(await held, "done");
  assert.equal(pump.idle(), true);
  await assert.rejects(pump.hold(async () => {
    throw new Error("broken");
  }), /broken/);
  assert.equal(pump.idle(), true);
});

test("a run with a pending redraw on a cx whose notify throws reports the error and does not throw", () => {
  const pump = createPump(() => 0);
  const failed = [];
  pump.mark();
  assert.doesNotThrow(() => pump.run({ notify() { throw new Error("closed copy"); } }, (error) => failed.push(error.message)));
  assert.deepEqual(failed, ["closed copy"]);
  const view = cx();
  pump.run(view);
  assert.equal(view.notified, 0, "the failed redraw is not repeated");
});

test("the header's copy of pump.js is byte for byte the chat's copy, so both wake waits and redraw the same way", () => {
  const read = (mod) => readFileSync(new URL(`../mods/${mod}/pump.js`, import.meta.url), "utf8");
  assert.equal(read("agent-chat-pane"), read("agent-chat"));
});
