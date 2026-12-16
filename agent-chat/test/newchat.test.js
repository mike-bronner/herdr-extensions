import { test } from "node:test";
import assert from "node:assert/strict";
import { listNote, matchingProjects, newChatRequest, pickedAt, projectKey, projectName, projectsOf } from "../mods/agent-chat/newchat.js";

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

test("pickedAt finds the selected project by folder and machine, and falls back to the first row", () => {
  const { projects } = projectsOf(LIST, SPACES);
  assert.equal(pickedAt(projects, projectKey(projects[3])), 3);
  assert.equal(pickedAt(projects, projectKey({ path: "/srv/tools", machine: null })), 0, "the same folder on another machine is another project");
  assert.equal(pickedAt(projects, null), 0);
  assert.equal(projectName({ path: "/work/api/" }), "api");
  assert.equal(projectName({ path: "~" }), "~");
});

test("newChatRequest opens a tab in the project's listed space, else a new space for its folder on its machine, with the message as the first turn", () => {
  const [api, site, web, tools] = projectsOf(LIST, SPACES).projects;
  assert.deepEqual(newChatRequest(" Fix it ", api, SPACES), { open: { space: "s1", prompt: "Fix it" } });
  assert.deepEqual(newChatRequest("Hi", site, SPACES), { open: { space: "vps/s2", prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", web, SPACES), { open: { folder: "/work/web", machine: null, prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", tools, SPACES), { open: { folder: "/srv/tools", machine: "edge", prompt: "Hi" } });
  assert.deepEqual(newChatRequest("Hi", api, [{ id: "vps/s2" }]), { open: { folder: "/work/api", machine: null, prompt: "Hi" } }, "a space closed since the pick opens a new one");
});

test("newChatRequest refuses an empty message before a missing project, and opens nothing for either", () => {
  const [api] = projectsOf(LIST, SPACES).projects;
  for (const message of ["", "   ", undefined]) assert.deepEqual(newChatRequest(message, api, SPACES), { refused: "message" });
  assert.deepEqual(newChatRequest("", null, SPACES), { refused: "message" });
  assert.deepEqual(newChatRequest("Hi", null, SPACES), { refused: "project" });
});

test("listNote gives a reason for every list state but a ready one, and a different reason for each", () => {
  const states = ["missing", "none", "searching", "empty"];
  for (const state of states) assert.ok(listNote(state), state);
  assert.equal(new Set(states.map(listNote)).size, states.length);
  assert.equal(listNote("ready"), null);
});
