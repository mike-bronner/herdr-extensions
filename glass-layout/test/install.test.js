import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const script = join(repo, "glass-layout/install.sh");
const layout = JSON.parse(readFileSync(join(repo, "glass-layout/layouts/glass.json"), "utf8"));
const MODS = {
  glass: "glass-layout/mods/glass",
  "side-panels": "glass-layout/mods/side-panels",
  "glass-sidebar": "glass-layout/mods/glass-sidebar",
  "join-space": "glass-layout/mods/join-space",
  "sheet-tabs-browser": "browser-panel/mods/sheet-tabs-browser",
  browser: "browser-panel/mods/browser",
  usage: "usage/mods/usage",
  "copy-indicator": "copy-indicator/mods/copy-indicator",
  "agent-alerts": "notification-badge/mods/agent-alerts",
  "close-tab": "close-tab/mods/close-tab",
  "close-tab-menu": "close-tab/mods/close-tab-menu",
};
const SHIPPED = ["sheet-side", "files", "changes"];
const ELSEWHERE = ["branch-pr"];

function install(home, path = "/usr/bin:/bin") {
  return spawnSync("sh", [script], { env: { HOME: home, HERDR_APP_HOME: home, PATH: path }, encoding: "utf8" });
}

function withHome(body) {
  const home = mkdtempSync(join(tmpdir(), "glass-install-"));
  try {
    body(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const same = (from, to) => readdirSync(from, { withFileTypes: true }).every((entry) => entry.isDirectory() ? same(join(from, entry.name), join(to, entry.name)) : readFileSync(join(from, entry.name)).equals(readFileSync(join(to, entry.name))));

test("every mod Glass names is installed by the step, ships with Herdr, or is listed as coming from elsewhere", () => {
  const nodes = (node) => [node, ...(node.children ?? []).flatMap(nodes)];
  const named = new Set(nodes(layout).flatMap((n) => [n.content?.mod, n.content?.pane?.header?.content?.mod]).filter(Boolean));
  assert.deepEqual([...named].filter((m) => !(m in MODS) && !SHIPPED.includes(m) && !ELSEWHERE.includes(m)), []);
});

test("one run into an empty Herdr home installs the layout, its themes and every mod, each from its own folder", () => {
  withHome((home) => {
    const result = install(home);
    for (const file of ["layouts/glass.json", "layouts/glass.svg", "themes/glass-light.json", "themes/glass-dark.json"]) {
      assert.ok(readFileSync(join(home, file)).equals(readFileSync(join(repo, "glass-layout", file))), file);
    }
    for (const [name, folder] of Object.entries(MODS)) assert.ok(same(join(repo, folder), join(home, "mods", name)), name);
    assert.deepEqual(readdirSync(join(home, "mods/glass-sidebar/fonts")).sort(), ["GlassGeist-Bold.ttf", "LICENSE-Geist.txt"]);
    assert.match(result.stderr, /herdr-app is not on PATH/);
    assert.equal(result.status, 1);
  });
});

test("with herdr-app on PATH, the run checks every mod it installed, the close-tab mods included, and succeeds", () => {
  withHome((home) => {
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\necho "$HERDR_APP_HOME $*" >> "${join(home, "checks")}"\n`);
    chmodSync(join(bin, "herdr-app"), 0o755);
    const result = install(home, `${bin}:/usr/bin:/bin`);
    assert.equal(result.status, 0, result.stderr);
    const checked = readFileSync(join(home, "checks"), "utf8").trim().split("\n");
    assert.deepEqual(checked, Object.keys(MODS).map((name) => `${home} check ${join(home, "mods", name)}`));
  });
});

test("a run leaves an existing keys.json as it was, creates none, and names the Cmd-W binding for the close-tab dialog", () => {
  withHome((home) => {
    const keys = '{ "global": { "cmd-w": "tab.close", "cmd-k": "palette.open" } }\n';
    writeFileSync(join(home, "keys.json"), keys);
    const result = install(home);
    assert.equal(readFileSync(join(home, "keys.json"), "utf8"), keys);
    assert.match(result.stdout, /"cmd-w": "mod\.open:close-tab"/);
  });
  withHome((home) => {
    install(home);
    assert.equal(existsSync(join(home, "keys.json")), false);
  });
});

test("a run leaves other mods, an agent-chat symlink included, as they were", () => {
  withHome((home) => {
    mkdirSync(join(home, "mods"), { recursive: true });
    symlinkSync(mkdtempSync(join(home, "linked-")), join(home, "mods/agent-chat-pane"));
    install(home);
    assert.ok(lstatSync(join(home, "mods/agent-chat-pane")).isSymbolicLink());
  });
});

test("a run keeps the notifier copies built earlier inside the installed agent-alerts folder", () => {
  withHome((home) => {
    const notifiers = ["HerdrNotifier.app", "HerdrNotifierDark.app"].map((app) => join(home, "mods/agent-alerts", app, "Contents/Info.plist"));
    for (const file of notifiers) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "built here");
    }
    install(home);
    for (const file of notifiers) assert.equal(readFileSync(file, "utf8"), "built here", file);
    assert.ok(same(join(repo, MODS["agent-alerts"]), join(home, "mods/agent-alerts")));
  });
});

test("a run names no older notification mod as one it cannot install", () => {
  withHome((home) => {
    const out = install(home).stdout;
    for (const name of ["desktop-notifications", "dock-badge"]) assert.ok(!out.includes(name), name);
  });
});

test("a symlinked destination stops the run before anything is copied", () => {
  withHome((home) => {
    mkdirSync(join(home, "mods"), { recursive: true });
    const elsewhere = mkdtempSync(join(home, "elsewhere-"));
    symlinkSync(elsewhere, join(home, "mods/usage"));
    const result = install(home);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /mods\/usage is a symlink/);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.deepEqual(readdirSync(join(home, "mods")), ["usage"]);
    assert.equal(existsSync(join(home, "layouts")), false);
    assert.equal(existsSync(join(home, "themes")), false);
  });
});

test("a run names each mod Glass uses that it cannot install", () => {
  withHome((home) => {
    const line = install(home).stdout.split("\n").find((l) => l.startsWith("Not installed:"));
    assert.ok(line, "no Not installed line");
    for (const name of ELSEWHERE) assert.ok(line.includes(name), name);
  });
});

const shippedText = readFileSync(join(repo, "glass-layout/layouts/glass.json"), "utf8");
const block = (layout, id) => {
  const walk = (node) => (node.id === id ? node : (node.children ?? []).map(walk).find(Boolean));
  return walk(layout);
};
const after = (layout, parent, sibling, child) => {
  const children = block(layout, parent).children;
  children.splice(children.findIndex((c) => c.id === sibling) + 1, 0, child);
  return layout;
};
const helper = (id) => ({ id, type: "block", content: { mod: id, props: { housekeeping: true } }, size: { px: 0 } });
function personal(base, repoName = "owner/repo", id = "housekeeper") {
  const copy = structuredClone(base);
  block(copy, "sidebar-list").content.props.waiting_ignores_checks = { [repoName]: ["run-checks"] };
  return after(copy, "helpers", "copy-indicator", helper(id));
}
function older() {
  const copy = structuredClone(layout);
  copy.options.pane_gaps.label = "Gaps";
  return after(copy, "helpers", "usage", helper("retired"));
}
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const live = (home) => join(home, "layouts/glass.json");
const read = (home) => JSON.parse(readFileSync(live(home), "utf8"));
const backups = (home) => readdirSync(join(home, "layouts")).filter((name) => name.startsWith("glass.json.pre-install-"));
function seed(home, value, record) {
  mkdirSync(join(home, "layouts"), { recursive: true });
  writeFileSync(live(home), typeof value === "string" ? value : json(value));
  if (record) writeFileSync(join(home, "layouts/glass.json.shipped"), json(record));
}
const noHistory = (home) => ({ GIT_DIR: join(home, "no-git") });

function installWith(home, env, path = "/usr/bin:/bin", at = script) {
  return spawnSync("sh", [at], { env: { HOME: home, HERDR_APP_HOME: home, PATH: path, ...env }, encoding: "utf8" });
}

function withHistory(home, versions, nested = false) {
  const top = join(home, "clone");
  const clone = nested ? join(top, "inner") : top;
  for (const folder of [...Object.values(MODS), "glass-layout/layouts", "glass-layout/themes"]) cpSync(join(repo, folder), join(clone, folder), { recursive: true });
  for (const file of ["install.sh", "merge-layout.jq"]) cpSync(join(repo, "glass-layout", file), join(clone, "glass-layout", file));
  const git = (...args) => execFileSync("git", ["-C", top, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { env: { PATH: "/usr/bin:/bin", HOME: home } });
  git("init", "-q");
  for (const version of [...versions, layout]) {
    writeFileSync(join(clone, "glass-layout/layouts/glass.json"), json(version));
    git("add", "-A");
    git("commit", "-q", "-m", "layout");
  }
  writeFileSync(join(clone, "glass-layout/layouts/glass.json"), shippedText);
  return join(clone, "glass-layout/install.sh");
}

test("a first install over a copy with no record keeps an added prop on a shipped block and an added block in its place, and takes every other shipped change from the version in the clone's history it came from", () => {
  withHome((home) => {
    const at = withHistory(home, [older()]);
    const before = json(personal(older()));
    seed(home, before);
    const result = installWith(home, {}, "/usr/bin:/bin", at);
    assert.deepEqual(read(home), personal(layout));
    assert.equal(block(read(home), "retired"), undefined);
    assert.equal(read(home).options.pane_gaps.label, "Pane gaps");
    assert.deepEqual(block(read(home), "helpers").children.map((c) => c.id), ["usage", "agent-alerts", "copy-indicator", "housekeeper", "join-space"]);
    assert.match(result.stdout, /Kept from your layout:\n  added sidebar-list: content\.props\.waiting_ignores_checks\n  added housekeeper\n/);
    assert.equal(backups(home).length, 1);
    assert.equal(readFileSync(join(home, "layouts", backups(home)[0]), "utf8"), before);
    assert.ok(result.stdout.includes(`Your earlier layout is in ${join(home, "layouts", backups(home)[0])}. To undo, copy ${join(home, "layouts", backups(home)[0])} back to ${live(home)}, and delete ${join(home, "layouts/glass.json.shipped")}.`));
  });
});

test("with a record of the installed version, a value the person changed stays and a value only the newer shipped layout changed is updated", () => {
  withHome((home) => {
    const mine = older();
    mine.options.pane_gaps.default = "8";
    seed(home, mine, older());
    const result = installWith(home, noHistory(home));
    const merged = read(home);
    assert.equal(merged.options.pane_gaps.default, "8");
    assert.equal(merged.options.pane_gaps.label, "Pane gaps");
    assert.equal(block(merged, "retired"), undefined);
    assert.match(result.stdout, /Kept from your layout:\n  changed layout: options\.pane_gaps\.default\n/);
    assert.ok(!result.stdout.includes("follow the shipped layout"));
  });
});

test("a block the person removed stays removed while the shipped layout leaves it as it was", () => {
  withHome((home) => {
    const mine = structuredClone(layout);
    const helpers = block(mine, "helpers");
    helpers.children = helpers.children.filter((c) => c.id !== "copy-indicator");
    seed(home, mine, layout);
    const result = installWith(home, noHistory(home));
    assert.equal(block(read(home), "copy-indicator"), undefined);
    assert.match(result.stdout, /  removed copy-indicator\n/);
  });
});

test("the first install over Mike's live copy, with no record and no history, keeps its waiting_ignores_checks and its agent-chat block", () => {
  for (const env of [noHistory, () => ({})]) {
    withHome((home) => {
      const mike = personal(layout, "insight-llc/decisioncloud", "agent-chat");
      seed(home, mike);
      const result = installWith(home, env(home));
      assert.deepEqual(read(home), mike);
      assert.deepEqual(block(read(home), "sidebar-list").content.props.waiting_ignores_checks, { "insight-llc/decisioncloud": ["run-checks"] });
      assert.deepEqual(block(read(home), "agent-chat"), helper("agent-chat"));
      assert.match(result.stdout, /added agent-chat/);
    });
  }
});

test("with no record and no history, an added block stays and a changed value takes the shipped value, and the run names it", () => {
  withHome((home) => {
    seed(home, personal(older()));
    const result = installWith(home, noHistory(home));
    assert.equal(read(home).options.pane_gaps.label, "Pane gaps");
    assert.ok(block(read(home), "retired"));
    assert.match(result.stdout, /follow the shipped layout\. If you had changed or removed one of them, do it again:\n  changed layout: options\.pane_gaps\.label\n/);
  });
});

test("a conflict the install cannot settle changes nothing, installs nothing and names the conflict", () => {
  withHome((home) => {
    const base = structuredClone(layout);
    base.options.pane_gaps.default = "4";
    const mine = structuredClone(layout);
    mine.options.pane_gaps.default = "8";
    seed(home, mine, base);
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1);
    assert.equal(readFileSync(live(home), "utf8"), json(mine));
    assert.deepEqual(JSON.parse(readFileSync(join(home, "layouts/glass.json.shipped"), "utf8")), base);
    assert.match(result.stderr, /cannot settle them:\n  layout: options\.pane_gaps\.default\n/);
    assert.match(result.stderr, /Nothing was installed\./);
    assert.deepEqual(readdirSync(join(home, "layouts")).sort(), ["glass.json", "glass.json.shipped"]);
    assert.equal(existsSync(join(home, "mods")), false);
  });
});

test("a shipped block removed while the person changed it is a conflict", () => {
  withHome((home) => {
    const mine = older();
    block(mine, "retired").size.px = 4;
    seed(home, mine, older());
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /  retired\n/);
    assert.equal(readFileSync(live(home), "utf8"), json(mine));
  });
});

test("a layout file that is not valid JSON changes nothing and gets a clear message", () => {
  for (const broken of ['{ "id": "root", ', "{} {}\n", "[]\n"]) {
    withHome((home) => {
      seed(home, broken);
      const result = installWith(home, noHistory(home));
      assert.equal(result.status, 1);
      assert.equal(readFileSync(live(home), "utf8"), broken);
      assert.match(result.stderr, /glass\.json is not valid JSON, so the install cannot keep your settings\./);
      assert.equal(existsSync(join(home, "mods")), false);
    });
  }
});

test("without jq a changed layout is left as it was with a message, and an unchanged one is still updated", () => {
  withHome((home) => {
    const bin = join(home, "bin");
    mkdirSync(bin);
    for (const tool of ["sh", "dirname", "basename", "mkdir", "mktemp", "cmp", "rm", "cp", "mv", "date", "git", "cat", "chmod", "grep"]) {
      symlinkSync(existsSync(join("/bin", tool)) ? join("/bin", tool) : join("/usr/bin", tool), join(bin, tool));
    }
    seed(home, personal(layout));
    const result = installWith(home, {}, bin);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /jq is not on PATH/);
    assert.equal(readFileSync(live(home), "utf8"), json(personal(layout)));
    seed(home, older(), older());
    installWith(home, {}, bin);
    assert.equal(readFileSync(live(home), "utf8"), shippedText);
    assert.equal(backups(home).length, 1);
  });
});

test("a second install with no change in between gives the same file and no new backup, after a plain install and after a merge", () => {
  withHome((home) => {
    install(home);
    installWith(home, noHistory(home));
    assert.equal(readFileSync(live(home), "utf8"), shippedText);
    assert.equal(readFileSync(join(home, "layouts/glass.json.shipped"), "utf8"), shippedText);
    assert.deepEqual(backups(home), []);
  });
  withHome((home) => {
    seed(home, personal(older()), older());
    installWith(home, noHistory(home));
    const first = readFileSync(live(home), "utf8");
    installWith(home, noHistory(home));
    assert.equal(readFileSync(live(home), "utf8"), first);
    assert.equal(backups(home).length, 1);
    assert.deepEqual(readdirSync(join(home, "layouts")).filter((name) => name.startsWith(".")), []);
  });
});

test("a symlinked layout file stops the run before anything is copied", () => {
  withHome((home) => {
    mkdirSync(join(home, "layouts"), { recursive: true });
    writeFileSync(join(home, "mine.json"), json(personal(layout)));
    symlinkSync(join(home, "mine.json"), live(home));
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /glass\.json is a symlink/);
    assert.ok(lstatSync(live(home)).isSymbolicLink());
    assert.equal(existsSync(join(home, "mods")), false);
  });
});

const ids = (value, id) => block(value, id).children.map((c) => c.id);
const order = (value, id, list) => {
  const parent = block(value, id);
  parent.children = list.map((name) => parent.children.find((c) => c.id === name));
  return value;
};

test("a clone whose history holds only the shipped layout, or that sits inside another repository, takes the route with no base", () => {
  for (const nested of [false, true]) {
    withHome((home) => {
      const at = withHistory(home, nested ? [older()] : [], nested);
      seed(home, personal(older()));
      const result = installWith(home, {}, "/usr/bin:/bin", at);
      assert.equal(read(home).options.pane_gaps.label, "Pane gaps");
      assert.match(result.stdout, /No record shows which layout you installed before/);
      assert.match(result.stdout, /  changed layout: options\.pane_gaps\.label\n/);
      assert.ok(!/Kept from your layout:\n(  .*\n)*  changed layout: options\.pane_gaps\.label/.test(result.stdout));
    });
  }
});

test("an untouched copy of an old version becomes the shipped layout when the next version differs from it only by a false value, in both directions", () => {
  const resizable = (value) => {
    block(value, "usage").resizable = false;
    return value;
  };
  for (const [first, second] of [[resizable(older()), older()], [older(), resizable(older())]]) {
    withHome((home) => {
      const at = withHistory(home, [first, second]);
      seed(home, first);
      const result = installWith(home, {}, "/usr/bin:/bin", at);
      assert.deepEqual(read(home), layout);
      assert.ok(!result.stdout.includes("Kept from your layout"), result.stdout);
    });
  }
});

test("the person's order of a parent's blocks stays while the shipped order is unchanged, and otherwise the shipped order wins and the run names the parent", () => {
  const shippedOrder = ids(layout, "helpers");
  const reversed = [...shippedOrder].reverse();
  withHome((home) => {
    seed(home, order(structuredClone(layout), "helpers", reversed), layout);
    const result = installWith(home, noHistory(home));
    assert.deepEqual(ids(read(home), "helpers"), reversed);
    assert.match(result.stdout, /Kept from your layout:\n  changed order of helpers: children\n/);
  });
  withHome((home) => {
    const base = order(structuredClone(layout), "helpers", [shippedOrder.at(-1), ...shippedOrder.slice(0, -1)]);
    seed(home, order(structuredClone(layout), "helpers", reversed), base);
    const result = installWith(home, noHistory(home));
    assert.deepEqual(ids(read(home), "helpers"), shippedOrder);
    assert.match(result.stdout, /These take the shipped order of their blocks, because your order could not be kept:\n  helpers: children\n/);
  });
  withHome((home) => {
    seed(home, order(structuredClone(layout), "helpers", reversed));
    const result = installWith(home, noHistory(home));
    assert.deepEqual(ids(read(home), "helpers"), shippedOrder);
    assert.match(result.stdout, /take the shipped order[^\n]*\n  helpers: children\n/);
  });
});

test("the backup and what was kept are named as soon as the new layout is in place, also when a later copy step fails", () => {
  withHome((home) => {
    seed(home, personal(older()), older());
    mkdirSync(join(home, "themes"));
    chmodSync(join(home, "themes"), 0o555);
    try {
      const result = installWith(home, noHistory(home));
      assert.notEqual(result.status, 0);
      assert.deepEqual(read(home), personal(layout));
      assert.match(result.stdout, /Your earlier layout is in .*glass\.json\.pre-install-/);
      assert.match(result.stdout, /Kept from your layout:\n  added sidebar-list/);
    } finally {
      chmodSync(join(home, "themes"), 0o755);
    }
  });
});

test("the undo the run names puts back the layout and its record, so the next install brings the shipped changes again", () => {
  withHome((home) => {
    seed(home, personal(older()), older());
    const first = installWith(home, noHistory(home));
    const merged = readFileSync(live(home), "utf8");
    const [, layoutFrom, layoutTo, recordFrom, recordTo] = first.stdout.match(/To undo, copy (\S+) back to (\S+), and (\S+) back to (\S+)\.\n/);
    cpSync(layoutFrom, layoutTo);
    cpSync(recordFrom, recordTo);
    assert.equal(readFileSync(live(home), "utf8"), json(personal(older())));
    assert.deepEqual(JSON.parse(readFileSync(recordTo, "utf8")), older());
    installWith(home, noHistory(home));
    assert.equal(readFileSync(live(home), "utf8"), merged);
  });
  withHome((home) => {
    const at = withHistory(home, [older()]);
    seed(home, personal(older()));
    const first = installWith(home, {}, "/usr/bin:/bin", at);
    const merged = readFileSync(live(home), "utf8");
    const [, layoutFrom, layoutTo, record] = first.stdout.match(/To undo, copy (\S+) back to (\S+), and delete (\S+)\.\n/);
    cpSync(layoutFrom, layoutTo);
    rmSync(record);
    installWith(home, {}, "/usr/bin:/bin", at);
    assert.equal(readFileSync(live(home), "utf8"), merged);
    assert.deepEqual(read(home), personal(layout));
  });
});

test("the layout keeps the mode of the earlier file, and a first install gives it 0644", () => {
  withHome((home) => {
    seed(home, personal(older()), older());
    chmodSync(live(home), 0o640);
    installWith(home, noHistory(home));
    assert.equal(lstatSync(live(home)).mode & 0o777, 0o640);
    assert.deepEqual(read(home), personal(layout));
  });
  withHome((home) => {
    install(home);
    assert.equal(lstatSync(live(home)).mode & 0o777, 0o644);
  });
});

test("with no base, a shipped block the person had taken out comes back and the run names it", () => {
  withHome((home) => {
    const mine = structuredClone(layout);
    block(mine, "helpers").children = block(mine, "helpers").children.filter((c) => c.id !== "copy-indicator");
    seed(home, mine);
    const result = installWith(home, noHistory(home));
    assert.ok(block(read(home), "copy-indicator"));
    assert.match(result.stdout, /do it again:\n  added copy-indicator\n/);
  });
});

test("a symlinked record stops the run before anything is written", () => {
  withHome((home) => {
    seed(home, personal(layout));
    writeFileSync(join(home, "elsewhere.json"), json(older()));
    symlinkSync(join(home, "elsewhere.json"), join(home, "layouts/glass.json.shipped"));
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /glass\.json\.shipped is a symlink/);
    assert.equal(readFileSync(join(home, "elsewhere.json"), "utf8"), json(older()));
    assert.equal(readFileSync(live(home), "utf8"), json(personal(layout)));
  });
});

test("a record that is not valid JSON takes the route without a record", () => {
  withHome((home) => {
    seed(home, personal(older()));
    writeFileSync(join(home, "layouts/glass.json.shipped"), "{ broken");
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /No record shows which layout you installed before/);
    assert.ok(block(read(home), "housekeeper"));
    assert.equal(readFileSync(join(home, "layouts/glass.json.shipped"), "utf8"), shippedText);
  });
});

test("a record wins over the clone's history", () => {
  withHome((home) => {
    const at = withHistory(home, [older()]);
    const base = structuredClone(layout);
    base.options.pane_gaps.default = "8";
    seed(home, personal(base), base);
    installWith(home, {}, "/usr/bin:/bin", at);
    assert.equal(read(home).options.pane_gaps.default, "off");
    assert.ok(block(read(home), "housekeeper"));
  });
});

test("a block the person took out while the shipped layout changed it is a conflict that changes nothing", () => {
  withHome((home) => {
    const base = structuredClone(layout);
    block(base, "copy-indicator").size = { px: 7 };
    const mine = structuredClone(base);
    block(mine, "helpers").children = block(mine, "helpers").children.filter((c) => c.id !== "copy-indicator");
    seed(home, mine, base);
    const result = installWith(home, noHistory(home));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot settle them:\n  copy-indicator\n/);
    assert.equal(readFileSync(live(home), "utf8"), json(mine));
    assert.deepEqual(JSON.parse(readFileSync(join(home, "layouts/glass.json.shipped"), "utf8")), base);
  });
});
