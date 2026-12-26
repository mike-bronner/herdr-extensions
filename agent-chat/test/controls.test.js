import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIRM_MODES, EFFORTS, MODES, controlCommand, createControls, effortOf, effortShort, modelsOf, shownModel } from "../mods/agent-chat/controls.js";

const FROM = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const cmd = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const meta = (n) => ({ id: cmd(n), from: FROM, at: 1795430400000 + n });
const ack = (n, name, extra) => ({ seq: n, at: 1, kind: "ack", cmd_id: cmd(n), cmd: name, from: FROM, ...extra });

const wire = readFileSync(new URL("./fixtures/stream/controls.wire.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const INIT = wire.find(({ msg }) => Array.isArray(msg?.response?.response?.models)).msg.response.response;

test("each control builds the host's inbox command with its one field, and interrupt with none", () => {
  const base = { protocol: 1, id: cmd(1), from: FROM, at: 1795430400001 };
  assert.deepEqual(controlCommand("set_model", "haiku", meta(1)), { ...base, cmd: "set_model", model: "haiku" });
  assert.deepEqual(controlCommand("set_permission_mode", "acceptEdits", meta(1)), { ...base, cmd: "set_permission_mode", mode: "acceptEdits" });
  assert.deepEqual(controlCommand("set_effort", "xhigh", meta(1)), { ...base, cmd: "set_effort", effort: "xhigh" });
  assert.deepEqual(controlCommand("set_effort", null, meta(1)), { ...base, cmd: "set_effort", effort: null });
  assert.deepEqual(controlCommand("interrupt", undefined, meta(1)), { ...base, cmd: "interrupt" });
});

test("the offered modes are the six the host takes, two of them ask first, and the effort levels are the five the host takes", () => {
  assert.deepEqual([...MODES].sort(), ["acceptEdits", "auto", "bypassPermissions", "default", "dontAsk", "plan"]);
  assert.deepEqual([...CONFIRM_MODES].sort(), ["bypassPermissions", "dontAsk"]);
  assert.deepEqual(EFFORTS, ["low", "medium", "high", "xhigh", "max"]);
});

test("each model's effort levels are the known levels its init.json entry lists, in the host's order, and none when it does not support effort", () => {
  assert.ok(modelsOf(INIT).every((entry) => entry.efforts.join() === EFFORTS.join()));
  const models = modelsOf({ models: [
    { value: "a", supportsEffort: true, supportedEffortLevels: ["max", "low", "ultra", 3] },
    { value: "b", supportsEffort: false, supportedEffortLevels: ["low"] },
    { value: "c", supportedEffortLevels: ["high"] },
    { value: "d", supportsEffort: true },
    { value: "e", supportsEffort: true, supportedEffortLevels: "high" },
  ] });
  assert.deepEqual(models.map((entry) => [entry.value, entry.efforts]), [["a", ["low", "max"]], ["b", []], ["c", ["high"]], ["d", []], ["e", []]]);
  assert.deepEqual(shownModel("claude-unlisted-1", models, null).efforts, []);
});

test("an effort from state.json is a known level or null, and anything else counts as absent", () => {
  for (const level of EFFORTS) assert.equal(effortOf(level), level);
  assert.equal(effortOf(null), null);
  for (const value of [undefined, "extreme", 3, "", {}]) assert.equal(effortOf(value), undefined);
});

test("the composer's effort picker reads default for the model's default, the level's short name for a level, and effort while it is unknown", () => {
  assert.equal(effortShort(null), "default");
  assert.equal(effortShort(undefined), "effort");
  assert.deepEqual(EFFORTS.map(effortShort), ["low", "medium", "high", "extra high", "max"]);
});

test("the model list comes from init.json models, by value, skipping entries with no value and repeats", () => {
  assert.deepEqual(modelsOf(INIT).map((entry) => [entry.value, entry.model]), [
    ["default", "claude-opus-5-5"],
    ["opus", "claude-opus-5-5"],
    ["claude-fable-5-2[1m]", "claude-fable-5-2"],
    ["sonnet", "claude-sonnet-5-5"],
    ["haiku", "claude-haiku-5-5"],
  ]);
  assert.deepEqual(modelsOf({ models: [{ value: "" }, { displayName: "x" }, null, { value: "haiku" }, { value: "haiku", resolvedModel: "other" }] }).map((entry) => [entry.value, entry.model]), [["haiku", "haiku"]]);
  for (const init of [null, {}, { models: "opus" }]) assert.deepEqual(modelsOf(init), []);
});

test("the shown model follows the host's model id: a value, then a resolved model, then the id itself, and the pane's own pick only while the host's id matches it", () => {
  const models = modelsOf(INIT);
  assert.equal(shownModel("haiku", models, null).value, "haiku");
  assert.equal(shownModel("claude-haiku-5-5", models, null).value, "haiku");
  assert.equal(shownModel("claude-opus-5-5", models, null).value, "default");
  assert.equal(shownModel("claude-opus-5-5", models, { value: "opus", model: "claude-opus-5-5" }).value, "opus");
  assert.equal(shownModel("claude-haiku-5-5", models, { value: "opus", model: "claude-opus-5-5" }).value, "haiku");
  assert.equal(shownModel("claude-unlisted-1", models, null).value, "claude-unlisted-1");
  assert.equal(shownModel(null, models, null), null);
  assert.equal(shownModel("claude-opus-5-5", models, { value: "gone", model: "claude-opus-5-5" }).value, "default", "a pick that is not in the list falls back to the host's id");
});

test("an ack for this pane's command ends it with its result, or with the error and Claude Code's message when refused", () => {
  const controls = createControls();
  const model = controlCommand("set_model", "opus", meta(1));
  const mode = controlCommand("set_permission_mode", "bypassPermissions", meta(2));
  controls.sent(model);
  controls.sent(mode);
  assert.deepEqual([controls.sending("set_model"), controls.sending("set_permission_mode"), controls.sending("interrupt")], [true, true, false]);
  assert.equal(controls.line(ack(9, "set_model", { cmd_id: cmd(9), ok: true, result: { model: "x" } })), null, "another command's ack is not this pane's");
  assert.deepEqual(controls.line(ack(1, "set_model", { ok: true, result: { model: "claude-opus-5-5" } })), { cmd: "set_model", result: { model: "claude-opus-5-5" } });
  assert.deepEqual(controls.picked(), { value: "opus", model: "claude-opus-5-5" });
  assert.deepEqual(controls.line(ack(2, "set_permission_mode", { ok: false, error: "claude", message: "Cannot set permission mode to bypassPermissions" })), { cmd: "set_permission_mode", refused: "claude", message: "Cannot set permission mode to bypassPermissions" });
  assert.deepEqual([controls.sending("set_model"), controls.sending("set_permission_mode")], [false, false]);
  assert.equal(controls.line({ ...ack(2, "set_permission_mode", { ok: true, result: { mode: "plan" } }), seq: 20 }), null, "a second ack line for the same id changes nothing");
});

test("an ack line applied again after its apply was cut off gives the same outcome again, so the refusal or the stop it carries is not lost", () => {
  const controls = createControls();
  controls.sent(controlCommand("set_permission_mode", "bypassPermissions", meta(2)));
  controls.sent(controlCommand("interrupt", undefined, meta(3)));
  const refused = ack(2, "set_permission_mode", { ok: false, error: "claude", message: "no" });
  const stopped = ack(3, "interrupt", { ok: true, result: { still_queued: ["q1"] } });
  const first = [controls.line(refused), controls.line(stopped)];
  assert.deepEqual([controls.line(stopped)], [first[1]]);
  assert.equal(controls.busy(), false);
  const again = createControls();
  again.sent(controlCommand("set_permission_mode", "bypassPermissions", meta(2)));
  const once = again.line(refused);
  assert.deepEqual(again.line(refused), once);
  assert.equal(again.line({ ...refused, seq: 21 }), null);
});

test("an interrupt ack hands back still_queued, and a refused ack with no error reads refused", () => {
  const controls = createControls();
  controls.sent(controlCommand("interrupt", undefined, meta(3)));
  assert.deepEqual(controls.line(ack(3, "interrupt", { ok: true, result: { still_queued: ["m1"] } })), { cmd: "interrupt", result: { still_queued: ["m1"] } });
  controls.sent(controlCommand("interrupt", undefined, meta(4)));
  assert.deepEqual(controls.line(ack(4, "interrupt", { ok: false })), { cmd: "interrupt", refused: "refused", message: null });
});

test("an ok set_model ack with no model keeps the earlier pick, and a new run forgets the pick and the pending commands", () => {
  const controls = createControls();
  controls.sent(controlCommand("set_model", "opus", meta(5)));
  controls.line(ack(5, "set_model", { ok: true, result: { model: "claude-opus-5-5" } }));
  controls.sent(controlCommand("set_model", "haiku", meta(6)));
  assert.deepEqual(controls.line(ack(6, "set_model", { ok: true, result: {} })), { cmd: "set_model", result: {} });
  assert.deepEqual(controls.picked(), { value: "opus", model: "claude-opus-5-5" });
  controls.sent(controlCommand("set_model", "sonnet", meta(7)));
  controls.line(ack(7, "set_model", { ok: true }));
  assert.deepEqual(controls.picked(), { value: "opus", model: "claude-opus-5-5" }, "an ack with no result keeps the pick too");
  const fresh = createControls();
  fresh.sent(controlCommand("set_model", "haiku", meta(8)));
  fresh.line(ack(8, "set_model", { ok: true, result: { model: 7 } }));
  assert.equal(fresh.picked(), null, "a model that is not text sets no pick");
  controls.sent(controlCommand("set_effort", "low", meta(9)));
  controls.reset();
  assert.deepEqual([controls.picked(), controls.sending("set_effort")], [null, false]);
  assert.equal(controls.line(ack(9, "set_effort", { ok: true, result: { effort: "low" } })), null);
});

test("a failed delivery or the end of the host drops the pending command, so its late ack is ignored", () => {
  const controls = createControls();
  const command = controlCommand("set_model", "haiku", meta(12));
  controls.sent(command);
  assert.equal(controls.pending(command), true);
  controls.failed(command);
  assert.equal(controls.pending(command), false);
  controls.sent(controlCommand("interrupt", undefined, meta(13)));
  controls.end();
  assert.equal(controls.line(ack(13, "interrupt", { ok: true, result: { still_queued: [] } })), null);
});

test("the controls are busy while any command waits for its ack, and not once its ack, failure or the end drops it", () => {
  const controls = createControls();
  assert.equal(controls.busy(), false);
  controls.sent(controlCommand("set_effort", "high", meta(20)));
  assert.equal(controls.busy(), true);
  controls.line(ack(20, "set_effort", { ok: true, result: { effort: "high" } }));
  assert.equal(controls.busy(), false, "acked");
  const failed = controlCommand("set_model", "haiku", meta(21));
  controls.sent(failed);
  controls.failed(failed);
  assert.equal(controls.busy(), false, "failed");
  controls.sent(controlCommand("set_permission_mode", "plan", meta(22)));
  controls.end();
  assert.equal(controls.busy(), false, "ended");
});
