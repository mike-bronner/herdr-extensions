import { test } from "node:test";
import assert from "node:assert/strict";
import { HOST_CHARS, HOST_LINES, HOST_MS, hostAddress, hostListArgs, hostReadArgs, readHost } from "../mods/agent-chat/hostview.js";

const ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const listed = (terminals) => JSON.stringify({ hidden_finished: 0, machines: [], terminals });

function fakeHc(replies) {
  const calls = [];
  const hc = async (args) => {
    calls.push(args);
    const reply = replies[args[0]];
    if (reply instanceof Error) throw reply;
    return reply ?? { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { calls, hc };
}

test("the host view reads 40 lines every 2000 ms and holds at most 8192 characters", () => {
  assert.equal(HOST_LINES, 40);
  assert.equal(HOST_MS, 2000);
  assert.equal(HOST_CHARS, 8192);
  assert.deepEqual(hostReadArgs("vps/t7"), ["read", "vps/t7", "--lines", "40"]);
  assert.deepEqual(hostListArgs(ID), ["ls", "--json", "--all", "--label", `agent-chat.session=${ID}`]);
});

test("the host's address is its live terminal, else the last one listed, else none", () => {
  assert.equal(hostAddress(listed([{ address: "t9", state: "finished" }, { address: "vps/t44", state: "live" }, { address: "t50", state: "finished" }])), "vps/t44");
  assert.equal(hostAddress(listed([{ address: "t9", state: "finished" }, { address: "t50", state: "finished" }])), "t50");
  assert.equal(hostAddress(listed([{ address: "", state: "live" }, { address: 7, state: "live" }, { state: "live" }, null])), null);
  for (const text of [listed([]), JSON.stringify({ terminals: "t1" }), "{}", "null", "not json", null]) assert.equal(hostAddress(text), null, String(text));
});

test("a known address is read directly, with no hc ls", async () => {
  const { calls, hc } = fakeHc({ read: { code: 0, stdout: "line one\nline two\n", stderr: "" } });
  assert.deepEqual(await readHost({ id: ID, address: "t35", hc }), { address: "t35", text: "line one\nline two\n", failed: false });
  assert.deepEqual(calls, [["read", "t35", "--lines", "40"]]);
});

test("with no address, the host is found by its session label and then read", async () => {
  const { calls, hc } = fakeHc({ ls: { code: 0, stdout: listed([{ address: "t44", state: "live" }]), stderr: "" }, read: { code: 0, stdout: "out", stderr: "" } });
  assert.deepEqual(await readHost({ id: ID, hc }), { address: "t44", text: "out", failed: false });
  assert.deepEqual(calls, [["ls", "--json", "--all", "--label", `agent-chat.session=${ID}`], ["read", "t44", "--lines", "40"]]);
});

test("a session with no labelled terminal is not found, and nothing is read", async () => {
  const { calls, hc } = fakeHc({ ls: { code: 0, stdout: listed([]), stderr: "" } });
  assert.deepEqual(await readHost({ id: ID, hc }), { address: null, text: null, failed: false });
  assert.deepEqual(calls.map((args) => args[0]), ["ls"]);
});

test("an hc ls or hc read that fails or throws is a failed read that keeps no address", async () => {
  const failed = { address: null, text: null, failed: true };
  const cases = [
    [{ address: null, replies: { ls: { code: 1, stdout: "", stderr: "down" } } }, ["ls"]],
    [{ address: null, replies: { ls: new Error("down") } }, ["ls"]],
    [{ address: "t35", replies: { read: { code: 1, stdout: "", stderr: "no terminal" } } }, ["read"]],
    [{ address: "t35", replies: { read: new Error("down") } }, ["read"]],
    [{ address: "t35", replies: { read: null } }, ["read"]],
  ];
  for (const [{ address, replies }, verbs] of cases) {
    const { calls, hc } = fakeHc(replies);
    assert.deepEqual(await readHost({ id: ID, address, hc }), failed, JSON.stringify(replies));
    assert.deepEqual(calls.map((args) => args[0]), verbs);
  }
});

test("the text kept is the last 8192 characters of what hc read printed", async () => {
  const { hc } = fakeHc({ read: { code: 0, stdout: `${"a".repeat(10)}${"b".repeat(8192)}`, stderr: "" } });
  assert.equal((await readHost({ id: ID, address: "t35", hc })).text, "b".repeat(8192));
});
