import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFTS_KEY, OPEN_MS, OPEN_STEP_MS, openChat, openTarget, refusedText } from "../mods/agent-chat/open.js";
import { START_KEY, takeStart } from "../mods/agent-chat/launch.js";
import { HOSTED_KEY } from "../mods/agent-chat/switch.js";

const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const NOW = 1_000_000;
const SPACES = [
  { id: "s1", machine: null, folder: "/work/demo", tabs: [{ id: "tab1" }] },
  { id: "vps/s2", machine: "vps", folder: "~/site", tabs: [{ id: "vps/tab7" }] },
  { id: "s3", machine: null, folder: "", tabs: [{ id: "tab9" }] },
];

function fakeHerdr({ spaces = SPACES, focused = null, makesSpace = (args) => ({ id: args.machine ? `${args.machine}/s8` : "s8", machine: args.machine || null, folder: args.folder, tabs: [{ id: args.machine ? `${args.machine}/tab8` : "tab8" }] }), makesPane = true, makesTab = true, refuses = {} } = {}) {
  const state = { spaces: [...spaces], panes: [{ pane: "p1", tab: "tab1", terminal: "t1" }], store: {}, runs: [], sleeps: 0 };
  const io = {
    spaces: () => state.spaces,
    panes: () => state.panes,
    focused: () => focused,
    run: (name, args) => {
      state.runs.push([name, args]);
      if (refuses[name]) throw new Error(refuses[name]);
      if (name === "space.new" && makesSpace) state.spaces = [...state.spaces, ...[makesSpace(args)].flat()];
      if (name === "tab.new" && makesTab) state.spaces = state.spaces.map((space) => (space.id === args.space ? { ...space, tabs: [...space.tabs, { id: "new-tab" }] } : space));
      if (name === "tab.new" && makesPane === "late") state.late = { pane: "chat-late", tab: "new-tab", mod: "agent-chat" };
      if (name === "tab.new" && makesPane === true) state.panes = [...state.panes, { pane: `${args.space.includes("/") ? args.space.split("/")[0] + "/" : ""}chat-1`, tab: "new-tab", mod: "agent-chat" }];
      return null;
    },
    shared: (key) => state.store[key],
    setShared: (key, value) => {
      state.store[key] = value;
      return null;
    },
    sleep: async () => {
      state.sleeps += 1;
      if (state.late && state.sleeps > OPEN_MS / OPEN_STEP_MS) state.panes = [...state.panes, state.late];
    },
    now: () => NOW,
    uuid: () => SESSION,
  };
  return { io, state };
}

const startOf = (state) => takeStart(state.store[START_KEY], SESSION, NOW).start;

test("openTarget takes a listed space's id, machine and folder, and the focused terminal's folder when that terminal is in the space", () => {
  assert.deepEqual(openTarget({ space: "s1" }, SPACES, null), { kind: "tab", space: "s1", machine: null, folder: "/work/demo" });
  assert.deepEqual(openTarget({ space: "vps/s2" }, SPACES, null), { kind: "tab", space: "vps/s2", machine: "vps", folder: "~/site" });
  assert.deepEqual(openTarget({ space: "s3" }, SPACES, null), { kind: "tab", space: "s3", machine: null, folder: null }, "an empty folder starts at the machine's home");
  assert.equal(openTarget({ space: "s1" }, SPACES, { space: "s1", cwd: "/work/demo/api" }).folder, "/work/demo/api");
  assert.equal(openTarget({ space: "vps/s2" }, SPACES, { space: "vps/s2", cwd: "/home/me/site/docs" }).folder, "/home/me/site/docs");
  assert.equal(openTarget({ space: "s1" }, SPACES, { space: "vps/s2", cwd: "/home/me/site" }).folder, "/work/demo", "a terminal in another space does not lend its folder");
  assert.equal(openTarget({ space: "s1" }, SPACES, { space: "s1", cwd: null }).folder, "/work/demo");
});

test("openTarget takes a folder and a machine for a new space, with no machine or an empty one meaning this computer", () => {
  assert.deepEqual(openTarget({ folder: "/work/new" }, SPACES, null), { kind: "space", folder: "/work/new", machine: null });
  assert.deepEqual(openTarget({ folder: "~/site", machine: "vps" }, SPACES, null), { kind: "space", folder: "~/site", machine: "vps" });
  assert.deepEqual(openTarget({ folder: "~", machine: "" }, SPACES, null), { kind: "space", folder: "~", machine: null });
  assert.deepEqual(openTarget({ folder: "/work/new", machine: null }, SPACES, null), { kind: "space", folder: "/work/new", machine: null });
});

test("openTarget refuses a request with no space or folder, with both, with an unlisted space, a relative or control-character folder, or a machine that is not text", () => {
  for (const request of [null, undefined, "s1", [], {}, { space: "s1", folder: "/work" }, { space: "s1", pane: "p1" }, { folder: "/work", pane: "p1" }, { machine: "vps" }]) {
    assert.deepEqual(openTarget(request, SPACES, null), { refused: "request" }, JSON.stringify(request));
  }
  assert.deepEqual(openTarget({ space: "gone" }, SPACES, null), { refused: "space", space: "gone" });
  assert.deepEqual(openTarget({ space: "" }, SPACES, null), { refused: "space", space: "" });
  assert.deepEqual(openTarget({ space: 3 }, SPACES, null), { refused: "space", space: 3 });
  for (const folder of ["work/new", "", "~me/x", "/work/\nnew", "~/a\u0007", 7, null]) {
    assert.deepEqual(openTarget({ folder }, SPACES, null), { refused: "folder" }, JSON.stringify(folder));
  }
  assert.deepEqual(openTarget({ folder: "/work", machine: 4 }, SPACES, null), { refused: "machine" });
});

test("refusedText names each refusal", () => {
  assert.match(refusedText({ refused: "space", space: "gone" }), /does not list the space "gone", so no chat tab was opened/);
  assert.match(refusedText({ refused: "folder" }), /not an absolute path or a path under ~, so no space was opened/);
  assert.match(refusedText({ refused: "machine" }), /not a machine name, so no space was opened/);
  const reasons = ["space", "pane", "folder", "machine", "prompt", "account", "request"].map((refused) => refusedText({ refused, space: "gone", pane: "gone" }));
  assert.equal(new Set(reasons).size, reasons.length, "each refusal has its own reason");
});

test("a space's request opens one new tab in that space whose only pane is a new chat in the space's folder on this computer", async () => {
  const { io, state } = fakeHerdr();
  const outcome = await openChat({ request: { space: "s1" }, io });
  assert.deepEqual(outcome, { pane: "chat-1", session: SESSION });
  assert.deepEqual(state.runs, [["tab.new", { space: "s1", mod: "agent-chat", props: { session: SESSION, machine: null } }]]);
  assert.deepEqual(startOf(state), { folder: "/work/demo", at: NOW }, "a fresh start, not a resume, in the space's folder");
  assert.deepEqual(state.store[HOSTED_KEY], { "chat-1": { session: SESSION, machine: null } });
});

test("a tab in a space on another machine starts its chat on that machine, in that space's folder", async () => {
  const { io, state } = fakeHerdr();
  const outcome = await openChat({ request: { space: "vps/s2" }, io });
  assert.deepEqual(outcome, { pane: "vps/chat-1", session: SESSION });
  assert.deepEqual(state.runs, [["tab.new", { space: "vps/s2", mod: "agent-chat", props: { session: SESSION, machine: "vps" } }]]);
  assert.deepEqual(startOf(state), { folder: "~/site", at: NOW });
  assert.deepEqual(state.store[HOSTED_KEY], { "vps/chat-1": { session: SESSION, machine: "vps" } });
});

test("a folder's request opens a new space for it, puts a new chat tab in that space, and closes the space's first terminal tab", async () => {
  const { io, state } = fakeHerdr();
  const outcome = await openChat({ request: { folder: "/work/new" }, io });
  assert.deepEqual(outcome, { pane: "chat-1", session: SESSION });
  assert.deepEqual(state.runs, [
    ["space.new", { folder: "/work/new", machine: "" }],
    ["tab.new", { space: "s8", mod: "agent-chat", props: { session: SESSION, machine: null } }],
    ["tab.close", { id: "tab8", confirmed: true }],
  ]);
  assert.deepEqual(startOf(state), { folder: "/work/new", at: NOW });
});

test("a new space on another machine starts its chat on the machine Herdr lists for that space", async () => {
  const { io, state } = fakeHerdr();
  const outcome = await openChat({ request: { folder: "~/site", machine: "vps" }, io });
  assert.deepEqual(outcome, { pane: "vps/chat-1", session: SESSION });
  assert.deepEqual(state.runs, [
    ["space.new", { folder: "~/site", machine: "vps" }],
    ["tab.new", { space: "vps/s8", mod: "agent-chat", props: { session: SESSION, machine: "vps" } }],
    ["tab.close", { id: "vps/tab8", confirmed: true }],
  ]);
  assert.deepEqual(state.store[HOSTED_KEY], { "vps/chat-1": { session: SESSION, machine: "vps" } });

  const listed = fakeHerdr({ makesSpace: (args) => ({ id: "edge/s8", machine: "edge", folder: args.folder, tabs: [{ id: "edge/tab8" }] }) });
  await openChat({ request: { folder: "~/site", machine: "vps" }, io: listed.io });
  assert.equal(listed.state.runs[1][1].props.machine, "edge", "the space's own machine wins over the request's");
});

test("a refused request runs no command and says why", async () => {
  const { io, state } = fakeHerdr();
  assert.deepEqual(await openChat({ request: { space: "gone" }, io }), { failure: refusedText({ refused: "space", space: "gone" }) });
  assert.deepEqual(await openChat({ request: { folder: "relative" }, io }), { failure: refusedText({ refused: "folder" }) });
  assert.deepEqual(state.runs, []);
  assert.equal(state.store[START_KEY], undefined);
});

test("when space.new fails or the new space never shows, no chat tab opens and the outcome says why", async () => {
  const refused = fakeHerdr({ refuses: { "space.new": "no such machine" } });
  assert.deepEqual(await openChat({ request: { folder: "/work/new", machine: "gone" }, io: refused.io }), { failure: "Herdr could not open a space for /work/new: no such machine" });
  assert.deepEqual(refused.state.runs.map(([name]) => name), ["space.new"]);

  const hidden = fakeHerdr({ makesSpace: null });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io: hidden.io }), { failure: "Herdr did not show the new space for /work/new, so no chat was opened." });
  assert.deepEqual(hidden.state.runs.map(([name]) => name), ["space.new"]);
  assert.equal(hidden.state.sleeps, OPEN_MS / OPEN_STEP_MS, "it waits the whole bound before it gives up");

  const two = fakeHerdr({ makesSpace: (args) => [{ id: "s8", machine: null, folder: args.folder, tabs: [{ id: "tab8" }] }, { id: "s9", machine: null, folder: "/elsewhere", tabs: [{ id: "tab9" }] }] });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io: two.io }), { failure: "Herdr did not show the new space for /work/new, so no chat was opened." });
  assert.deepEqual(two.state.runs.map(([name]) => name), ["space.new"], "two new spaces leave it unsure which one is its own, so no chat lands in either");

  const tabless = fakeHerdr({ makesSpace: (args) => ({ id: "s8", machine: null, folder: args.folder, tabs: [] }) });
  assert.match((await openChat({ request: { folder: "/work/new" }, io: tabless.io })).failure, /did not show the new space/);
});

test("when tab.new fails, the start offer is taken back, a new space keeps its terminal tab, and the outcome says why", async () => {
  const { io, state } = fakeHerdr({ refuses: { "tab.new": "layout unavailable" } });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io }), { failure: "Herdr could not open a chat tab: layout unavailable" });
  assert.deepEqual(state.runs.map(([name]) => name), ["space.new", "tab.new"]);
  assert.equal(startOf(state), null);
  assert.equal(state.store[HOSTED_KEY], undefined);
});

test("when Herdr lists the chat's pane only after the wait, the opener reports no failure, leaves the hosted record to the chat pane, and still closes a new space's terminal tab", async () => {
  const { io, state } = fakeHerdr({ makesPane: "late" });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io }), { pane: null, session: SESSION });
  assert.equal(state.sleeps, OPEN_MS / OPEN_STEP_MS, "it waits the whole bound before it stops looking");
  assert.deepEqual(state.runs.map(([name]) => name), ["space.new", "tab.new", "tab.close"]);
  assert.equal(state.store[HOSTED_KEY], undefined);
  assert.deepEqual(startOf(state), { folder: "/work/new", at: NOW }, "the start offer stays for the chat pane to take");

  const never = fakeHerdr({ makesPane: false });
  assert.deepEqual(await openChat({ request: { space: "s1" }, io: never.io }), { pane: null, session: SESSION });
  assert.equal(never.state.sleeps, OPEN_MS / OPEN_STEP_MS);
});

test("a folder's request whose chat pane never shows closes the terminal tab once the new space lists the chat tab beside it", async () => {
  const { io, state } = fakeHerdr({ makesPane: false });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io }), { pane: null, session: SESSION });
  assert.deepEqual(state.runs.map(([name]) => name), ["space.new", "tab.new", "tab.close"]);
  assert.deepEqual(state.runs[2][1], { id: "tab8", confirmed: true });
});

test("a new space that lists no tab besides its terminal tab keeps that tab and says why, whether or not the chat pane shows", async () => {
  const kept = "Herdr does not list a chat tab in the new space, so its terminal tab stays open.";
  for (const makesPane of [false, true, "late"]) {
    const { io, state } = fakeHerdr({ makesPane, makesTab: false });
    const outcome = await openChat({ request: { folder: "/work/new" }, io });
    assert.equal(outcome.failure, kept, String(makesPane));
    assert.equal(outcome.session, SESSION);
    assert.deepEqual(state.runs.map(([name]) => name), ["space.new", "tab.new"], `${makesPane}: no tab.close`);
  }

  const gone = fakeHerdr({ makesPane: false, makesTab: false });
  gone.io.run = ((run) => (name, args) => {
    const result = run(name, args);
    if (name === "tab.new") gone.state.spaces = gone.state.spaces.filter((space) => space.id !== "s8");
    return result;
  })(gone.io.run);
  assert.equal((await openChat({ request: { folder: "/work/new" }, io: gone.io })).failure, kept, "a space Herdr no longer lists keeps nothing to close");
  assert.deepEqual(gone.state.runs.map(([name]) => name), ["space.new", "tab.new"]);

  const blank = fakeHerdr({ makesPane: false, makesTab: false, makesSpace: (args) => ({ id: "s8", machine: null, folder: args.folder, tabs: [{ id: "tab8" }, { id: "" }, null] }) });
  assert.equal((await openChat({ request: { folder: "/work/new" }, io: blank.io })).failure, kept, "a tab with no id or a null entry is not a chat tab");
  assert.deepEqual(blank.state.runs.map(([name]) => name), ["space.new", "tab.new"]);
});

test("when the terminal tab cannot close, the chat stays open and the outcome says so", async () => {
  const { io, state } = fakeHerdr({ refuses: { "tab.close": "busy" } });
  assert.deepEqual(await openChat({ request: { folder: "/work/new" }, io }), {
    pane: "chat-1",
    session: SESSION,
    failure: "Herdr could not close the new space's terminal tab: busy. The chat is open in the tab beside it.",
  });
  assert.deepEqual(state.store[HOSTED_KEY], { "chat-1": { session: SESSION, machine: null } });
});

test("openTarget carries a first message on both shapes, and refuses one that is not text or holds only white space", () => {
  assert.deepEqual(openTarget({ space: "s1", prompt: "Fix the build" }, SPACES, null), { kind: "tab", space: "s1", machine: null, folder: "/work/demo", prompt: "Fix the build" });
  assert.deepEqual(openTarget({ folder: "~/site", machine: "vps", prompt: "Hi" }, SPACES, null), { kind: "space", folder: "~/site", machine: "vps", prompt: "Hi" });
  for (const prompt of ["", "  \n", 4, null, ["Hi"]]) {
    assert.deepEqual(openTarget({ space: "s1", prompt }, SPACES, null), { refused: "prompt" }, JSON.stringify(prompt));
    assert.deepEqual(openTarget({ folder: "/work/new", prompt }, SPACES, null), { refused: "prompt" }, JSON.stringify(prompt));
  }
  assert.notEqual(refusedText({ refused: "prompt" }), refusedText({ refused: "request" }));
});

test("a first message goes into the start offer the new chat takes, in a space's new tab and in a new space alike, and a refused one opens nothing", async () => {
  const tab = fakeHerdr();
  await openChat({ request: { space: "s1", prompt: "Fix the build" }, io: tab.io });
  assert.deepEqual(startOf(tab.state), { folder: "/work/demo", prompt: "Fix the build", at: NOW });

  const space = fakeHerdr();
  await openChat({ request: { folder: "~/site", machine: "vps", prompt: "Hi" }, io: space.io });
  assert.deepEqual(startOf(space.state), { folder: "~/site", prompt: "Hi", at: NOW });
  assert.deepEqual(space.state.runs.map(([name]) => name), ["space.new", "tab.new", "tab.close"]);

  const blank = fakeHerdr();
  assert.ok((await openChat({ request: { space: "s1", prompt: " " }, io: blank.io })).failure);
  assert.deepEqual(blank.state.runs, []);
  assert.equal(blank.state.store[START_KEY], undefined);
});

const PANES = [{ pane: "p1", tab: "tab1", terminal: "t1" }, { pane: "draft-9", tab: "vps/tab7", mod: "agent-chat" }, { pane: "lost", tab: "tab-gone", mod: "agent-chat" }, { pane: "chat-5", tab: "tab1", mod: "agent-chat" }];
const DRAFTS = { "draft-9": true, lost: true, p1: true };
const draftHerdr = (options) => {
  const made = fakeHerdr(options);
  made.state.panes = [...PANES];
  made.state.store[DRAFTS_KEY] = { ...DRAFTS };
  return made;
};

test("openTarget takes a draft request to a New chat tab in the active space, else to a new space at this computer's home, and refuses a draft with anything else", () => {
  const active = SPACES.map((space) => ({ ...space, active: space.id === "vps/s2" }));
  assert.deepEqual(openTarget({ draft: true }, active, null), { kind: "tab", space: "vps/s2", draft: true });
  for (const spaces of [SPACES, SPACES.map((space) => ({ ...space, active: false })), [], null]) {
    assert.deepEqual(openTarget({ draft: true }, spaces, null), { kind: "space", folder: "~", machine: null, draft: true }, JSON.stringify(spaces));
  }
  for (const request of [{ draft: false }, { draft: "yes" }, { draft: true, space: "s1" }, { draft: true, prompt: "Hi" }, { draft: true, folder: "/work" }]) {
    assert.deepEqual(openTarget(request, active, null), { refused: "request" }, JSON.stringify(request));
  }
});

test("a draft request opens a tab whose only pane is the New chat pane, offers no chat start and records no hosted chat", async () => {
  const { io, state } = fakeHerdr({ spaces: SPACES.map((space) => ({ ...space, active: space.id === "s1" })) });
  assert.deepEqual(await openChat({ request: { draft: true }, io }), { draft: true });
  assert.deepEqual(state.runs, [["tab.new", { space: "s1", mod: "agent-chat", props: { draft: true } }]]);
  assert.equal(state.store[START_KEY], undefined);
  assert.equal(state.store[HOSTED_KEY], undefined);
});

test("a draft request with no active space opens a new space at this computer's home, puts the New chat tab in it, and closes its terminal tab", async () => {
  const { io, state } = fakeHerdr({ spaces: [] });
  assert.deepEqual(await openChat({ request: { draft: true }, io }), { draft: true });
  assert.deepEqual(state.runs, [
    ["space.new", { folder: "~", machine: "" }],
    ["tab.new", { space: "s8", mod: "agent-chat", props: { draft: true, madeSpace: true } }],
    ["tab.close", { id: "tab8", confirmed: true }],
  ]);
  assert.equal(state.store[START_KEY], undefined);
});

test("a draft request into a space it made marks the New chat pane as the one that made its space, and one into an open space does not", async () => {
  const made = fakeHerdr({ spaces: [] });
  await openChat({ request: { draft: true }, io: made.io });
  assert.deepEqual(made.state.runs[1][1].props, { draft: true, madeSpace: true });
  const open = fakeHerdr({ spaces: SPACES.map((space) => ({ ...space, active: space.id === "s1" })) });
  await openChat({ request: { draft: true }, io: open.io });
  assert.deepEqual(open.state.runs[0][1].props, { draft: true });
});

test("when Herdr cannot open the New chat tab, or lists no tab beside a new space's terminal tab, the outcome fails and the terminal tab stays", async () => {
  const refused = fakeHerdr({ spaces: [], refuses: { "tab.new": "layout unavailable" } });
  const failed = await openChat({ request: { draft: true }, io: refused.io });
  assert.equal(typeof failed.failure, "string");
  assert.equal(failed.draft, undefined);
  assert.deepEqual(refused.state.runs.map(([name]) => name), ["space.new", "tab.new"]);
  const hidden = fakeHerdr({ spaces: [], makesTab: false });
  const outcome = await openChat({ request: { draft: true }, io: hidden.io });
  assert.equal(outcome.draft, true);
  assert.equal(typeof outcome.failure, "string");
  assert.deepEqual(hidden.state.runs.map(([name]) => name), ["space.new", "tab.new"]);
});

test("openTarget takes a pane request to a listed New chat pane's own space, its machine and its folder", () => {
  assert.deepEqual(openTarget({ pane: "draft-9", prompt: "Hi" }, SPACES, null, PANES, DRAFTS), { kind: "pane", pane: "draft-9", space: "vps/s2", machine: "vps", folder: "~/site", prompt: "Hi" });
  for (const pane of ["lost", "nope", "", 4]) assert.deepEqual(openTarget({ pane }, SPACES, null, PANES, DRAFTS), { refused: "pane", pane }, JSON.stringify(pane));
  assert.deepEqual(openTarget({ pane: "draft-9" }, SPACES, null, [], DRAFTS), { refused: "pane", pane: "draft-9" }, "with no pane list nothing is found");
});

test("a pane request refuses any pane but a New chat pane: a terminal, a chat pane, or an agent-chat pane not listed as a draft, and runs nothing", async () => {
  for (const [pane, drafts] of [["p1", DRAFTS], ["chat-5", DRAFTS], ["draft-9", {}], ["draft-9", undefined], ["draft-9", { "draft-9": "yes" }]]) {
    assert.deepEqual(openTarget({ pane, prompt: "Hi" }, SPACES, null, PANES, drafts), { refused: "pane", pane }, `${pane} ${JSON.stringify(drafts)}`);
  }
  const { io, state } = draftHerdr();
  const outcome = await openChat({ request: { pane: "p1", prompt: "Hi" }, io });
  assert.equal(typeof outcome.failure, "string");
  assert.deepEqual(state.runs, []);
  assert.equal(state.store[START_KEY], undefined);
});

test("a pane request opens the chat beside that pane, records it as hosted, and then closes the pane, so the chat takes its place in the same tab", async () => {
  const { io, state } = draftHerdr();
  io.run = ((run) => (name, args) => {
    run(name, args);
    if (name === "pane.split") state.panes = [...state.panes, { pane: "vps/chat-2", tab: "vps/tab7", mod: "agent-chat" }];
  })(io.run);
  const outcome = await openChat({ request: { pane: "draft-9", prompt: "Fix it", account: "/home/me/.claude-work" }, io });
  assert.deepEqual(outcome, { pane: "vps/chat-2", session: SESSION });
  assert.deepEqual(state.runs, [
    ["pane.split", { direction: "right", pane: "draft-9", mod: "agent-chat", props: { session: SESSION, machine: "vps" } }],
    ["pane.close", { pane: "draft-9" }],
  ]);
  assert.deepEqual(startOf(state), { folder: "~/site", prompt: "Fix it", account: "/home/me/.claude-work", at: NOW });
  assert.deepEqual(state.store[HOSTED_KEY], { "vps/chat-2": { session: SESSION, machine: "vps" } });
});

test("a pane request whose split fails takes the start offer back, keeps the pane and reports no chat", async () => {
  const { io, state } = draftHerdr({ refuses: { "pane.split": "no room" } });
  const outcome = await openChat({ request: { pane: "draft-9", prompt: "Hi" }, io });
  assert.equal(typeof outcome.failure, "string");
  assert.equal(outcome.session, undefined);
  assert.equal(startOf(state), null);
  assert.deepEqual(state.runs.map(([name]) => name), ["pane.split"]);
});

test("a pane request whose chat pane never shows takes the start offer back, so a late pane starts no chat, keeps the pane and reports no chat", async () => {
  const { io, state } = draftHerdr();
  const outcome = await openChat({ request: { pane: "draft-9", prompt: "Hi" }, io });
  assert.equal(typeof outcome.failure, "string");
  assert.equal(outcome.session, undefined, "no chat came of it, so the New chat pane may send again");
  assert.equal(startOf(state), null);
  assert.equal(state.store[HOSTED_KEY], undefined);
  assert.deepEqual(state.runs.map(([name]) => name), ["pane.split"]);
});

test("a pane request whose chat pane took its start but shows only after the wait still closes the New chat pane and reports the chat", async () => {
  const { io, state } = draftHerdr();
  io.run = ((run) => (name, args) => {
    run(name, args);
    if (name === "pane.split") state.store[START_KEY] = {};
  })(io.run);
  const outcome = await openChat({ request: { pane: "draft-9", prompt: "Hi" }, io });
  assert.deepEqual(outcome, { pane: null, session: SESSION });
  assert.deepEqual(state.runs.map(([name, args]) => [name, args.pane]), [["pane.split", "draft-9"], ["pane.close", "draft-9"]]);
  assert.equal(state.store[HOSTED_KEY], undefined, "the chat pane records itself once it shows");
});

test("a pane request whose New chat pane cannot close keeps the chat, its hosted record and its session, and fails", async () => {
  const { io, state } = draftHerdr({ refuses: { "pane.close": "busy" } });
  io.run = ((run) => (name, args) => {
    if (name === "pane.split") state.panes = [...state.panes, { pane: "vps/chat-2", tab: "vps/tab7", mod: "agent-chat" }];
    return run(name, args);
  })(io.run);
  const kept = await openChat({ request: { pane: "draft-9", prompt: "Hi" }, io });
  assert.equal(kept.pane, "vps/chat-2");
  assert.equal(kept.session, SESSION);
  assert.equal(typeof kept.failure, "string");
  assert.deepEqual(state.store[HOSTED_KEY], { "vps/chat-2": { session: SESSION, machine: "vps" } });
});

test("openTarget carries an absolute account folder on every chat shape, and refuses one that is not", () => {
  assert.equal(openTarget({ space: "s1", account: "/Users/me/.claude-work" }, SPACES, null).account, "/Users/me/.claude-work");
  assert.equal(openTarget({ folder: "/work/new", account: "/Users/me/.claude-work" }, SPACES, null).account, "/Users/me/.claude-work");
  assert.equal("account" in openTarget({ space: "s1" }, SPACES, null), false);
  for (const account of ["", "relative/.claude", "/a\u0007", 4, null]) {
    assert.deepEqual(openTarget({ space: "s1", account }, SPACES, null), { refused: "account" }, JSON.stringify(account));
    assert.deepEqual(openTarget({ folder: "/work/new", account }, SPACES, null), { refused: "account" }, JSON.stringify(account));
  }
});

test("an account goes into the start offer the new chat takes, in a space's new tab and in a new space alike", async () => {
  const tab = fakeHerdr();
  await openChat({ request: { space: "s1", prompt: "Hi", account: "/Users/me/.claude-work" }, io: tab.io });
  assert.deepEqual(startOf(tab.state), { folder: "/work/demo", prompt: "Hi", account: "/Users/me/.claude-work", at: NOW });
  const space = fakeHerdr();
  await openChat({ request: { folder: "~/site", machine: "vps", account: "/home/me/.claude" }, io: space.io });
  assert.deepEqual(startOf(space.state), { folder: "~/site", account: "/home/me/.claude", at: NOW });
});
