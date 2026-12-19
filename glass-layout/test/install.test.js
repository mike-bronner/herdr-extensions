import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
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
  "sheet-tabs-browser": "browser-panel/mods/sheet-tabs-browser",
  browser: "browser-panel/mods/browser",
  usage: "usage/mods/usage",
  "copy-indicator": "copy-indicator/mods/copy-indicator",
};
const SHIPPED = ["sheet-side", "files", "changes"];
const ELSEWHERE = ["branch-pr", "desktop-notifications", "dock-badge"];

function install(home) {
  return spawnSync("sh", [script], { env: { HOME: home, HERDR_APP_HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
}

function withHome(body) {
  const home = mkdtempSync(join(tmpdir(), "glass-install-"));
  try {
    body(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const same = (from, to) => readdirSync(from).every((name) => readFileSync(join(from, name)).equals(readFileSync(join(to, name))));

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
    assert.match(result.stderr, /herdr-app is not on PATH/);
    assert.equal(result.status, 1);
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
