import { test } from "node:test";
import assert from "node:assert/strict";
import { accountName, listNote, matchingAccounts, matchingProjects, newChatRequest, ownPlace, projectAccounts, projectKey, projectName, projectsOf } from "../mods/agent-chat/newchat.js";
import { accountsArgs } from "../mods/agent-chat/continue.js";
import { TAIL_TIMEOUT_MS } from "../mods/agent-chat/source.js";

const SPACES = [{ id: "s1" }, { id: "vps/s2" }];
const LIST = {
  at: 1_000,
  projects: [
    { path: "/work/api", machine: null, kind: "project", space: "s1" },
    { path: "~/site", machine: "vps", kind: "project", space: "vps/s2" },
    { path: "/work/web", machine: null, kind: "worktree", space: null },
    { path: "/srv/tools", machine: "edge", kind: "project", space: null },
  ],
};

test("projectsOf keeps project-finder's order, with every machine's projects, and open spaces first", () => {
  const found = projectsOf(LIST, SPACES);
  assert.equal(found.state, "ready");
  assert.deepEqual(found.projects.map((p) => [p.path, p.machine, p.space]), [
    ["/work/api", null, "s1"],
    ["~/site", "vps", "vps/s2"],
    ["/work/web", null, null],
    ["/srv/tools", "edge", null],
  ]);
  const late = { at: 1, projects: [LIST.projects[2], LIST.projects[0]] };
  assert.deepEqual(projectsOf(late, SPACES).projects.map((p) => p.path), ["/work/api", "/work/web"], "a project with an open space moves ahead of one with none");
});

test("projectsOf drops a space Herdr no longer lists, so that project counts as having no open space", () => {
  const found = projectsOf({ at: 1, projects: [{ path: "/work/web", machine: null, space: null }, { path: "/work/api", machine: null, space: "gone" }] }, SPACES);
  assert.deepEqual(found.projects.map((p) => [p.path, p.space]), [["/work/web", null], ["/work/api", null]]);
});

test("projectsOf reads any other shape as no list, skips malformed entries, and tells an empty list from one still being searched", () => {
  for (const value of [undefined, null, "list", [], {}, { projects: "x" }, { at: 1, projects: null }]) {
    assert.deepEqual(projectsOf(value, SPACES), { state: "none", projects: [] }, JSON.stringify(value));
  }
  const bad = [null, "x", { path: "relative" }, { path: "/ok", machine: 3 }, { path: "/ok", space: 4 }, { path: "/a\u0007" }, { machine: null }];
  assert.deepEqual(projectsOf({ at: 1, projects: bad }, SPACES), { state: "empty", projects: [] });
  assert.deepEqual(projectsOf({ at: null, projects: [] }, SPACES), { state: "searching", projects: [] });
  assert.deepEqual(projectsOf({ at: 5, projects: [...bad, { path: "/ok" }] }, SPACES).projects, [{ path: "/ok", machine: null, kind: "project", space: null }]);
  assert.equal(projectsOf({ at: 5, projects: [{ path: "/ok", machine: "" }] }, SPACES).projects[0].machine, null, "an empty machine is this computer");
});

test("matchingProjects keeps the projects whose folder or machine holds every typed word, in their order, ignoring case", () => {
  const { projects } = projectsOf(LIST, SPACES);
  assert.deepEqual(matchingProjects(projects, "").map((p) => p.path), projects.map((p) => p.path));
  assert.deepEqual(matchingProjects(projects, "  WORK ").map((p) => p.path), ["/work/api", "/work/web"]);
  assert.deepEqual(matchingProjects(projects, "vps").map((p) => p.path), ["~/site"], "the machine name matches too");
  assert.deepEqual(matchingProjects(projects, "work web").map((p) => p.path), ["/work/web"]);
  assert.deepEqual(matchingProjects(projects, "nothing"), []);
});

test("projectKey tells the same folder on two machines apart, and projectName is the folder's last part", () => {
  assert.notEqual(projectKey({ path: "/srv/tools", machine: "edge" }), projectKey({ path: "/srv/tools", machine: null }));
  assert.equal(projectName({ path: "/work/api/" }), "api");
  assert.equal(projectName({ path: "~" }), "~");
});

test("newChatRequest opens a tab in the project's listed space, else a new space for its folder on its machine, with the message as the first turn", () => {
  const [api, site, web, tools] = projectsOf(LIST, SPACES).projects;
  assert.deepEqual(newChatRequest(" Fix it ", api, null, SPACES), { open: { space: "s1", prompt: "Fix it" } });
  assert.deepEqual(newChatRequest("Hi", site, null, SPACES), { open: { space: "vps/s2", prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", web, null, SPACES), { open: { folder: "/work/web", machine: null, prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", tools, null, SPACES), { open: { folder: "/srv/tools", machine: "edge", prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", api, null, [{ id: "vps/s2" }]), { open: { folder: "/work/api", machine: null, prompt: "Hi" } }, "a space closed since the pick opens a new one");
});

test("newChatRequest carries an absolute account folder on every shape, and drops one that is not", () => {
  const [api, , web] = projectsOf(LIST, SPACES).projects;
  assert.deepEqual(newChatRequest("Hi", api, "/Users/me/.claude-work", SPACES), { open: { space: "s1", prompt: "Hi", account: "/Users/me/.claude-work" } });
  assert.deepEqual(newChatRequest("Hi", web, "/Users/me/.claude-work", SPACES).open.account, "/Users/me/.claude-work");
  assert.deepEqual(newChatRequest("Hi", api, "/Users/me/.claude-work", SPACES, { pane: "p9", space: "s1" }).open, { pane: "p9", prompt: "Hi", account: "/Users/me/.claude-work" });
  for (const account of [null, undefined, "", "relative/.claude"]) assert.equal("account" in newChatRequest("Hi", api, account, SPACES).open, false, JSON.stringify(account));
});

test("newChatRequest puts the chat in the New chat pane's place when the project's space is the pane's own space, and in a new tab of that space otherwise", () => {
  const [api, site, web] = projectsOf(LIST, SPACES).projects;
  assert.deepEqual(newChatRequest("Hi", api, null, SPACES, { pane: "p9", space: "s1" }), { open: { pane: "p9", prompt: "Hi" }, inPlace: true });
  assert.deepEqual(newChatRequest("Hi", site, null, SPACES, { pane: "p9", space: "s1" }), { open: { space: "vps/s2", prompt: "Hi" } }, "another project's space gets a new tab");
  assert.deepEqual(newChatRequest("Hi", web, null, SPACES, { pane: "p9", space: "s1" }), { open: { folder: "/work/web", machine: null, prompt: "Hi" } }, "a project with no space gets a new space");
  assert.deepEqual(newChatRequest("Hi", api, null, SPACES, { pane: null, space: "s1" }), { open: { space: "s1", prompt: "Hi" } }, "without its own pane id the pane cannot be replaced");
  assert.deepEqual(newChatRequest("Hi", api, null, [{ id: "vps/s2" }], { pane: "p9", space: "s1" }), { open: { folder: "/work/api", machine: null, prompt: "Hi" } }, "a space Herdr no longer lists is not the pane's own");
});

test("newChatRequest refuses an empty message before a missing project, and opens nothing for either", () => {
  const [api] = projectsOf(LIST, SPACES).projects;
  for (const message of ["", "   ", undefined]) assert.deepEqual(newChatRequest(message, api, null, SPACES), { refused: "message" });
  assert.deepEqual(newChatRequest("", null, null, SPACES), { refused: "message" });
  assert.deepEqual(newChatRequest("Hi", null, "/Users/me/.claude", SPACES), { refused: "project" });
});

test("matchingAccounts keeps the account folders that hold every typed word, ignoring case, and accountName is the folder's last part", () => {
  const accounts = ["/Users/me/.claude", "/Users/me/.claude-work", "/Users/me/.claude-insight"];
  assert.deepEqual(matchingAccounts(accounts, ""), accounts);
  assert.deepEqual(matchingAccounts(accounts, " WORK "), ["/Users/me/.claude-work"]);
  assert.deepEqual(matchingAccounts(accounts, "nothing"), []);
  assert.equal(accountName("/Users/me/.claude-work/"), ".claude-work");
});

test("projectAccounts runs the accounts script on the project's machine and keeps the project's account first, with only absolute folders, each once", async () => {
  const calls = [];
  let reply = { code: 0, stdout: JSON.stringify({ account: "/home/me/.claude-work", accounts: ["/home/me/.claude-work", "/home/me/.claude", "relative", 4, "/home/me/.claude"] }), stderr: "" };
  const io = { exec: async (command, args, options) => {
    calls.push([command, args, options]);
    if (reply instanceof Error) throw reply;
    return reply;
  } };
  assert.deepEqual(await projectAccounts({ path: "~/site", machine: "vps" }, io), { account: "/home/me/.claude-work", accounts: ["/home/me/.claude-work", "/home/me/.claude"] });
  assert.deepEqual(calls, [["node", accountsArgs("~/site"), { on: "vps", timeout: TAIL_TIMEOUT_MS }]]);
  reply = { code: 0, stdout: JSON.stringify({ account: "/home/me/.claude-work", accounts: [] }), stderr: "" };
  assert.deepEqual((await projectAccounts({ path: "/work/api", machine: null }, io)).accounts, ["/home/me/.claude-work"], "the project's account is listed even when the reply leaves it out");
  for (const bad of [
    { code: 0, stdout: JSON.stringify({ account: "relative", accounts: [] }), stderr: "" },
    { code: 0, stdout: JSON.stringify({ account: "/a", accounts: "/a" }), stderr: "" },
    { code: 0, stdout: "not json", stderr: "" },
    { code: 1, stdout: JSON.stringify({ account: "/a", accounts: [] }), stderr: "" },
    new Error("exec gone"),
  ]) {
    reply = bad;
    assert.equal(await projectAccounts({ path: "/work/api", machine: null }, io), null, String(bad.stdout ?? bad.message));
  }
  calls.length = 0;
  for (const project of [null, { path: "relative" }, { path: "~me/x" }]) assert.equal(await projectAccounts(project, io), null);
  assert.deepEqual(calls, [], "no project folder runs nothing");
});

test("ownPlace finds a pane's tab and space, and gives null for what Herdr does not list", () => {
  const panes = [{ pane: "p9", tab: "tab2" }, { pane: "p1", tab: "tab-gone" }];
  const spaces = [{ id: "s1", tabs: [{ id: "tab1" }] }, { id: "s2", tabs: [{ id: "tab2" }] }];
  assert.deepEqual(ownPlace(panes, spaces, "p9"), { pane: "p9", tab: "tab2", space: "s2" });
  assert.deepEqual(ownPlace(panes, spaces, "p1"), { pane: "p1", tab: "tab-gone", space: null });
  assert.deepEqual(ownPlace(panes, spaces, "nope"), { pane: "nope", tab: null, space: null });
  assert.deepEqual(ownPlace(panes, spaces, undefined), { pane: null, tab: null, space: null });
  assert.deepEqual(ownPlace(null, null, "p9"), { pane: "p9", tab: null, space: null });
});

test("listNote gives a reason for every list state but a ready one, and a different reason for each", () => {
  const states = ["missing", "none", "searching", "empty"];
  for (const state of states) assert.ok(listNote(state), state);
  assert.equal(new Set(states.map(listNote)).size, states.length);
  assert.equal(listNote("ready"), null);
});
