import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { BUILT_IN, frontmatter, isCommand, matching, menuOf, menuQuery, menuShown, readCommands } from "../mods/agent-chat/commands.js";

const io = {
  list: (dir) => readdir(dir).then((names) => names.filter((n) => !n.startsWith(".")), () => []),
  read: (path) => readFile(path, "utf8").catch(() => null),
};

const put = (path, text) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const skill = (dir, name, head) => put(join(dir, "skills", name, "SKILL.md"), `---\n${head}\n---\n\nBody of ${name}.\n`);
const command = (dir, name, head) => put(join(dir, "commands", `${name}.md`), head === null ? `Run ${name}.\n` : `---\n${head}\n---\nRun ${name}.\n`);

function world(t) {
  const root = mkdtempSync(join(tmpdir(), "agent-chat-commands-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const cwd = join(root, "work");
  const user = join(home, ".claude");
  const plugins = join(user, "plugins");
  const install = (name, version) => join(plugins, "cache", "market", name, version);
  return { root, home, cwd, user, plugins, install };
}

const byName = (list) => Object.fromEntries(list.map((c) => [c.name, c]));

test("frontmatter reads plain, quoted and block values and ignores a file without a head", () => {
  assert.deepEqual(frontmatter("---\nname: develop\ndescription: Apply the standards.\n---\nBody"), { name: "develop", description: "Apply the standards." });
  assert.equal(frontmatter('---\ndescription: "Say \\"hi\\" - then stop."\n---\n').description, 'Say "hi" - then stop.');
  assert.equal(frontmatter("---\ndescription: 'It''s fine'\n---\n").description, "It's fine");
  assert.equal(frontmatter("---\ndescription: |\n  First line\n  second line\nother: x\n---\n").description, "First line second line");
  assert.equal(frontmatter("---\ndescription: >-\n  Folded\n\n  text\n---\n").description, "Folded text");
  assert.equal(frontmatter("---\nother: x\n---\n").description, undefined);
  assert.deepEqual(frontmatter("No head here.\ndescription: not this"), {});
  assert.deepEqual(frontmatter(null), {});
  assert.deepEqual(frontmatter("---\ndescription: open head"), {});
});

test("readCommands lists user and project skills and commands, enabled plugins namespaced, then the built-ins, each with its description", async (t) => {
  const w = world(t);
  skill(w.user, "fluidmeet", 'name: fluidmeet\ndescription: "Read the meetings."');
  skill(w.user, "quiet", "name: quiet");
  command(w.user, "standup", "description: Write the standup");
  command(w.user, "bare", null);
  put(join(w.user, "commands", "notes.txt"), "not a command");
  put(join(w.user, "skills", "loose", "README.md"), "no SKILL.md here");
  skill(join(w.cwd, ".claude"), "deploy", "description: Deploy this app");
  command(join(w.cwd, ".claude"), "seed", "description: Seed the database");
  const dev = w.install("workbench-dev-team", "1.0.0");
  skill(dev, "develop", "name: develop\ndescription: Apply the standards.");
  command(dev, "setup", "description: Configure the plugin\ndisable-model-invocation: true");
  put(join(dev, "commands", "lint.sh"), "#!/bin/sh");
  const off = w.install("off-plugin", "2.0.0");
  skill(off, "hidden", "description: Must not show");
  put(join(w.plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: {
    "workbench-dev-team@market": [{ scope: "user", installPath: dev, version: "1.0.0" }],
    "off-plugin@market": [{ scope: "user", installPath: off, version: "2.0.0" }],
  } }));
  put(join(w.user, "settings.json"), JSON.stringify({ enabledPlugins: { "workbench-dev-team@market": true, "off-plugin@market": false, "missing@market": true } }));

  const list = await readCommands(io, w.home, w.cwd);
  const found = byName(list);
  assert.deepEqual(found["fluidmeet"], { name: "fluidmeet", description: "Read the meetings.", source: "user" });
  assert.deepEqual(found["quiet"], { name: "quiet", description: null, source: "user" });
  assert.deepEqual(found["standup"], { name: "standup", description: "Write the standup", source: "user" });
  assert.deepEqual(found["bare"], { name: "bare", description: null, source: "user" });
  assert.deepEqual(found["deploy"], { name: "deploy", description: "Deploy this app", source: "project" });
  assert.deepEqual(found["seed"], { name: "seed", description: "Seed the database", source: "project" });
  assert.deepEqual(found["workbench-dev-team:develop"], { name: "workbench-dev-team:develop", description: "Apply the standards.", source: "plugin" });
  assert.deepEqual(found["workbench-dev-team:setup"], { name: "workbench-dev-team:setup", description: "Configure the plugin", source: "plugin" });
  for (const name of ["notes.txt", "notes", "loose", "off-plugin:hidden", "workbench-dev-team:lint", "lint.sh", "develop"]) assert.equal(found[name], undefined, name);
  assert.equal(found["model"].source, "built-in");
  assert.equal(found["model"].description, BUILT_IN.find((c) => c.name === "model").description);
  assert.equal(list.length, new Set(list.map((c) => c.name)).size, "every name shows once");
  assert.equal(list.filter((c) => c.source === "built-in").length, BUILT_IN.length);
});

test("a skill marked user-invocable false stays out of the list", async (t) => {
  const w = world(t);
  skill(w.user, "background-only", "description: For Claude only\nuser-invocable: false");
  skill(w.user, "callable", "description: Mine\nuser-invocable: true");
  const found = byName(await readCommands(io, w.home, null));
  assert.equal(found["background-only"], undefined);
  assert.equal(found["callable"].description, "Mine");
});

test("a project entry wins over a user entry and a built-in of the same name", async (t) => {
  const w = world(t);
  skill(join(w.cwd, ".claude"), "review", "description: Project review");
  skill(w.user, "review", "description: User review");
  command(w.user, "model", "description: My own model command");
  const list = await readCommands(io, w.home, w.cwd);
  assert.deepEqual(list.filter((c) => c.name === "review"), [{ name: "review", description: "Project review", source: "project" }]);
  assert.deepEqual(list.filter((c) => c.name === "model"), [{ name: "model", description: "My own model command", source: "user" }]);
});

test("project settings can enable a plugin, and a project-scoped install counts only in its own project", async (t) => {
  const w = world(t);
  const here = w.install("here", "1.0.0");
  const there = w.install("there", "1.0.0");
  const local = w.install("local", "1.0.0");
  skill(here, "go", "description: Here");
  skill(there, "go", "description: There");
  skill(local, "go", "description: Local");
  put(join(w.plugins, "installed_plugins.json"), JSON.stringify({ plugins: {
    "here@market": [{ scope: "project", projectPath: "/elsewhere", installPath: there }, { scope: "project", projectPath: w.cwd, installPath: here }],
    "there@market": [{ scope: "project", projectPath: "/elsewhere", installPath: there }],
    "local@market": [{ scope: "user", installPath: local }],
  } }));
  put(join(w.user, "settings.json"), JSON.stringify({ enabledPlugins: { "local@market": true } }));
  put(join(w.cwd, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "here@market": true, "there@market": true } }));
  put(join(w.cwd, ".claude", "settings.local.json"), JSON.stringify({ enabledPlugins: { "local@market": false } }));
  const found = byName(await readCommands(io, w.home, w.cwd));
  assert.equal(found["here:go"].description, "Here");
  assert.equal(found["there:go"], undefined);
  assert.equal(found["local:go"], undefined, "settings.local.json turns it off for this project");
  const outside = byName(await readCommands(io, w.home, null));
  assert.equal(outside["local:go"].description, "Local");
  assert.equal(outside["here:go"], undefined);
});

test("broken or missing plugin records add no plugin entries and leave the rest of the list", async (t) => {
  const w = world(t);
  skill(w.user, "mine", "description: Mine");
  const dev = w.install("dev", "1.0.0");
  skill(dev, "develop", "description: Dev");
  put(join(w.user, "settings.json"), JSON.stringify({ enabledPlugins: { "dev@market": true } }));
  for (const text of [null, "{not json", "[]", JSON.stringify({ plugins: [] }), JSON.stringify({ plugins: { "dev@market": { installPath: dev } } }), JSON.stringify({ plugins: { "dev@market": [{ scope: "user", installPath: "relative/dev" }] } })]) {
    if (text === null) rmSync(join(w.plugins, "installed_plugins.json"), { force: true });
    else put(join(w.plugins, "installed_plugins.json"), text);
    const found = byName(await readCommands(io, w.home, null));
    assert.equal(found["dev:develop"], undefined, String(text));
    assert.equal(found["mine"].description, "Mine", String(text));
    assert.ok(found["model"], String(text));
  }
  put(join(w.plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "dev@market": [{ scope: "user", installPath: dev }] } }));
  put(join(w.user, "settings.json"), "{broken");
  assert.equal(byName(await readCommands(io, w.home, null))["dev:develop"], undefined, "a broken settings file enables nothing");
  put(join(w.user, "settings.json"), JSON.stringify({ enabledPlugins: { "dev@market": "yes" } }));
  assert.equal(byName(await readCommands(io, w.home, null))["dev:develop"], undefined, "only true enables");
});

test("with no config folders at all the list is the built-ins, and a relative cwd reads no project folder", async (t) => {
  const w = world(t);
  skill(join(w.cwd, ".claude"), "nope", "description: no");
  const list = await readCommands(io, w.home, relative(process.cwd(), w.cwd));
  assert.deepEqual(list.map((c) => c.name), BUILT_IN.map((c) => c.name));
});

test("menuQuery opens the list only for a lone slash word at the start of the box", () => {
  assert.equal(menuQuery("/"), "");
  assert.equal(menuQuery("/mo"), "mo");
  assert.equal(menuQuery("/workbench-dev-team:dev"), "workbench-dev-team:dev");
  for (const text of ["", "mo", " /mo", "/mo ", "/model sonnet", "/Users/mike/file.png", "/mo\n", "a /mo", "!ls", null]) assert.equal(menuQuery(text), null, JSON.stringify(text));
});

test("matching narrows by name prefix first, then by a word inside the name, then anywhere in it, and matches aliases", () => {
  const list = [
    { name: "model" },
    { name: "workbench-dev-team:develop" },
    { name: "memory" },
    { name: "mcp" },
    { name: "usage", aliases: ["cost"] },
    { name: "security-review" },
    { name: "review" },
    { name: "color" },
  ];
  assert.deepEqual(matching(list, "m").map((c) => c.name), ["mcp", "memory", "model", "workbench-dev-team:develop"]);
  assert.deepEqual(matching(list, "mo").map((c) => c.name), ["model", "memory"], "a prefix match comes before a match inside the name");
  assert.deepEqual(matching(list, "dev").map((c) => c.name), ["workbench-dev-team:develop"]);
  assert.deepEqual(matching(list, "rev").map((c) => c.name), ["review", "security-review"]);
  assert.deepEqual(matching(list, "view").map((c) => c.name), ["review", "security-review"]);
  assert.deepEqual(matching(list, "co").map((c) => c.name), ["color", "usage"]);
  assert.deepEqual(matching(list, "MOD").map((c) => c.name), ["model"]);
  assert.deepEqual(matching(list, "zzz"), []);
  const exact = [{ name: "rc-tools" }, { name: "remote-control", aliases: ["rc"] }, { name: "arc" }];
  assert.deepEqual(matching(exact, "rc").map((c) => c.name), ["remote-control", "rc-tools", "arc"], "an exact name or alias comes first");
  assert.deepEqual(matching([{ name: "models" }, { name: "model" }], "model").map((c) => c.name), ["model", "models"]);
  assert.deepEqual(matching(list, "").map((c) => c.name), [...list.map((c) => c.name)].sort());
  assert.deepEqual(matching(null, "a"), []);
});

test("menuShown keeps the highlighted entry inside the shown slice and never shows more rows than asked", () => {
  for (const count of [0, 1, 3, 20]) {
    for (let at = 0; at < Math.max(count, 1); at += 1) {
      const { start, end } = menuShown(count, at, 5);
      assert.ok(end - start <= 5 && start >= 0 && end <= count, `${count} ${at}`);
      if (count) assert.ok(start <= at && at < end, `${count} ${at}`);
    }
  }
  assert.deepEqual(menuShown(3, 0, 5), { start: 0, end: 3 });
});

test("menuOf names a menu command sent with no argument, by its name or an alias, and nothing else", () => {
  assert.equal(menuOf("/model", BUILT_IN), "model");
  assert.equal(menuOf("  /model  ", BUILT_IN), "model");
  assert.equal(menuOf("/config", BUILT_IN), "config");
  assert.equal(menuOf("/plugin", BUILT_IN), "plugin");
  assert.equal(menuOf("/cost", BUILT_IN), "usage");
  assert.equal(menuOf("/Model", BUILT_IN), "model");
  for (const text of ["/model sonnet", "/compact", "/reload-plugins", "/nope", "model", "!ls", "/model\nmore", ""]) assert.equal(menuOf(text, BUILT_IN), null, text);
  assert.equal(menuOf("/model", [{ name: "model", description: "mine" }]), null, "a user command of the same name opens no menu");
  assert.equal(menuOf("/model", null), null);
});

test("isCommand is true for a slash command or a shell line and false for a prompt", () => {
  for (const text of ["/model", "/model sonnet", "/reload-plugins", "/fluidmeet ", "!git status", "!"]) assert.equal(isCommand(text), true, text);
  for (const text of ["Hello", " /model", " !ls", "/", "/Users/mike/shot.png what is this?", "", null]) assert.equal(isCommand(text), false, String(text));
});
