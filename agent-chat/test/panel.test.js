import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { DETAIL_LIMIT, DETAIL_LINES, RESULT_LIMIT, RESULT_LINES, DONE_MS, FAILED_MS, PAGE, WINDOW, activity, allot, localImage, palette, say, pieces, crewLine, crewSummary, duration, tokenText, atEnd, follow, bridgeTouched, chunks, claudeIn, complete, iconOf, indexOf, inert, keyAction, latest, pickSession, rawOf, rows, sessionFiles, statusText, step, terminalOf, touches, transcriptPath, utf8Length, detailView, bounded, codeFence, outputView, ranWith, windowStart } from "../mods/agent-chat/panel.js";

const HOME = "/home/me";
const PATH = `${HOME}/.claude/projects/-work-demo/sess-1.jsonl`;
const record = (extra) => ({ protocol: 1, terminal: "t1", session_id: "sess-1", transcript_path: PATH, at: 10, ...extra });

const item = (id, kind, display = "folded", extra = {}) => ({ id, kind, display, summary: id, detail: `${id} detail`, ...extra });
const turn = (id, items) => ({ id, prompt: items[0]?.kind === "prompt" ? items[0] : null, items });
const TURNS = [
  turn("p1", [item("p1", "prompt", "expanded"), item("th", "thinking"), item("ag", "agent", "folded", { transcript: [item("s1", "tool"), item("s2", "agent", "folded", { transcript: [item("s3", "tool")] })] }), item("r1", "reply", "expanded")]),
  turn("p2", [item("p2", "prompt", "expanded"), item("tl", "tool"), item("r2", "reply", "expanded")]),
];
const fresh = (extra = {}) => ({ selected: null, follow: true, shown: WINDOW, open: new Map(), leave: false, ...extra });
const keys = (list) => list.map((row) => row.key);

test("terminalOf takes only a plain terminal name from the props", () => {
  assert.equal(terminalOf({ terminal: "t1y" }), "t1y");
  for (const terminal of ["", "a/b", "box/t1", "t 1", "../t1", null, 7, undefined]) assert.equal(terminalOf({ terminal }), null, String(terminal));
  assert.equal(terminalOf(null), null);
  assert.equal(terminalOf(undefined), null);
});

test("transcriptPath accepts only a jsonl file one folder deep in the home's Claude projects", () => {
  assert.equal(transcriptPath(PATH, HOME), PATH);
  assert.equal(transcriptPath(PATH, `${HOME}/`), PATH);
  for (const path of [
    "/etc/passwd",
    `${HOME}/.claude/projects/sess.jsonl`,
    `${HOME}/.claude/projects/-work/sub/sess.jsonl`,
    `${HOME}/.claude/projects/../sess.jsonl/x.jsonl`,
    `${HOME}/.claude/projects/-work/../../x.jsonl`,
    `${HOME}/.claude/projects/../projects/x.jsonl`,
    `${HOME}/.claude/projects/-work/.jsonl`,
    `${HOME}/.claude/projects/-work/sess.json`,
    `${HOME}/.claude/projects//sess.jsonl`,
    `${HOME}/.claude/projects/-work/se\0ss.jsonl`,
    `/home/meet/.claude/projects/-work/sess.jsonl`,
    ".claude/projects/-work/sess.jsonl",
    "",
    null,
    42,
  ]) assert.equal(transcriptPath(path, HOME), null, String(path));
  assert.equal(transcriptPath(PATH, "home/me"), null);
  assert.equal(transcriptPath(PATH, null), null);
});

test("pickSession takes the newest valid record for this terminal", () => {
  const sessions = record({ session_id: "new", transcript_path: `${HOME}/.claude/projects/-work-demo/new.jsonl`, at: 30 });
  const messages = record({ at: 20 });
  assert.deepEqual(pickSession([sessions, messages], "t1", HOME), { path: `${HOME}/.claude/projects/-work-demo/new.jsonl`, at: 30, session: "new", cwd: null });
  assert.deepEqual(pickSession([record({ at: 5 }), messages], "t1", HOME), { path: PATH, at: 20, session: "sess-1", cwd: null });
  assert.equal(pickSession([record({ session_id: 4 })], "t1", HOME).session, null);
  assert.equal(pickSession([record({ cwd: "/work/demo" })], "t1", HOME).cwd, "/work/demo");
  for (const cwd of ["work/demo", "", 7]) assert.equal(pickSession([record({ cwd })], "t1", HOME).cwd, null, String(cwd));
});

test("pickSession ignores another terminal's record and every malformed one", () => {
  assert.equal(pickSession([record({ terminal: "t2", at: 99 })], "t1", HOME), null);
  assert.equal(pickSession([record({ terminal: "t2", at: 99 }), record({ at: 1 })], "t1", HOME).at, 1);
  for (const bad of [record({ protocol: 2 }), record({ transcript_path: "/etc/passwd" }), record({ at: "10" }), record({ at: NaN }), record({ at: Infinity }), null, "x", 3, []]) {
    assert.equal(pickSession([bad], "t1", HOME), null, JSON.stringify(bad));
  }
  assert.equal(pickSession(null, "t1", HOME), null);
  assert.equal(pickSession([], "t1", HOME), null);
});

test("claudeIn says a terminal runs Claude Code only while herdr-core lists it live with a Claude agent", () => {
  assert.equal(claudeIn([{ address: "t1", state: "live", agent: "claude-code" }], "t1"), true);
  assert.equal(claudeIn([{ address: "t1", state: "live", agent: "zsh" }], "t1"), false);
  assert.equal(claudeIn([{ address: "t1", state: "finished", agent: "claude-code" }], "t1"), false);
  assert.equal(claudeIn([{ address: "t2", state: "live", agent: "claude-code" }], "t1"), false);
  assert.equal(claudeIn([{ address: "t1" }], "t1"), true);
  assert.equal(claudeIn([], "t1"), false);
  assert.equal(claudeIn(null, "t1"), false);
});

test("sessionFiles names the transcript, its project folder, its session folder and its sub-agent folder", () => {
  assert.deepEqual(sessionFiles(PATH), { main: PATH, project: `${HOME}/.claude/projects/-work-demo`, session: `${HOME}/.claude/projects/-work-demo/sess-1`, subagents: `${HOME}/.claude/projects/-work-demo/sess-1/subagents` });
});

test("touches keeps only changes to this session's files", () => {
  const files = sessionFiles(PATH);
  assert.equal(touches(null, files), true);
  assert.equal(touches([PATH], files), true);
  assert.equal(touches([`${files.subagents}/agent-a.jsonl`], files), true);
  assert.equal(touches([files.project], files), true);
  assert.equal(touches([`${HOME}/.claude`], files), true);
  assert.equal(touches([`${files.project}/other-session.jsonl`, `${files.project}/sess-10.jsonl`], files), false);
  assert.equal(touches([files.session], files), true);
  assert.equal(touches([`${files.session}/tool-results/r.txt`], files), true);
  assert.equal(touches([`${files.project}/sess-1/subagents-x/a.jsonl`], files), true);
  assert.equal(touches([`${files.project}/sess-10/subagents/a.jsonl`, `${files.project}/sess-1x`], files), false);
  assert.equal(touches([], files), false);
});

test("bridgeTouched keeps only changes to this terminal's session and message records", () => {
  const bridge = `${HOME}/.config/herdr-app/agent-chat`;
  assert.equal(bridgeTouched(null, bridge, "t1"), true);
  assert.equal(bridgeTouched([`${bridge}/sessions/t1.json`], bridge, "t1"), true);
  assert.equal(bridgeTouched([`${bridge}/messages/t1.json`], bridge, "t1"), true);
  assert.equal(bridgeTouched([bridge], bridge, "t1"), true);
  assert.equal(bridgeTouched([`${HOME}/.config`], bridge, "t1"), true);
  assert.equal(bridgeTouched([`${bridge}/sessions/t2.json`, `${bridge}/messages/t1y.json`, `${bridge}/heartbeat.json`, `${bridge}/sessions/t1.json.123.tmp`], bridge, "t1"), false);
});

test("complete keeps text up to and including the last newline", () => {
  assert.equal(complete("a\nb\nc"), "a\nb\n");
  assert.equal(complete("a\n"), "a\n");
  assert.equal(complete("abc"), "");
  assert.equal(complete(""), "");
  assert.equal(complete(null), "");
});

test("utf8Length counts bytes as UTF-8 encodes them", () => {
  for (const text of ["", "plain", "é", "naïve café", "→ ✓", "日本語", "emoji 😀 and 🧪", "\ud800 lone", "end \udc00", "mixed é😀→a\n"]) {
    assert.equal(utf8Length(text), Buffer.byteLength(text, "utf8"), JSON.stringify(text));
  }
});

test("chunks splits at line ends into pieces of about the size, and rejoins whole", () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i} ${"x".repeat(i)}\n`).join("");
  const pieces = chunks(text, 100);
  assert.equal(pieces.join(""), text);
  assert.ok(pieces.length > 5);
  assert.ok(pieces.every((piece) => piece.endsWith("\n")));
  assert.ok(pieces.slice(0, -1).every((piece) => piece.length >= 100));
  assert.deepEqual(chunks("a\nb\n", 1000), ["a\nb\n"]);
  assert.deepEqual(chunks("", 10), []);
});

test("inert turns Markdown images into text and leaves code alone", () => {
  assert.equal(inert("See ![logo](https://example.com/x.png) here"), "See !\\[logo](https://example.com/x.png) here");
  assert.equal(inert("![a][ref] and ![b](c)"), "!\\[a][ref] and !\\[b](c)");
  assert.equal(inert("Use `![x](y)` in code"), "Use `![x](y)` in code");
  assert.equal(inert("Use ``a ` ![x](y)`` then ![z](w)"), "Use ``a ` ![x](y)`` then !\\[z](w)");
  assert.equal(inert("Odd ` tick ![x](y)"), "Odd ` tick !\\[x](y)");
  assert.equal(inert("```md\n![x](y)\n```\n![z](w)"), "```md\n![x](y)\n```\n!\\[z](w)");
  assert.equal(inert("~~~\n![x](y)\n```\n![x](y)\n~~~\n![z](w)"), "~~~\n![x](y)\n```\n![x](y)\n~~~\n!\\[z](w)");
  assert.equal(inert("````\n```\n![x](y)\n````\n![z](w)"), "````\n```\n![x](y)\n````\n!\\[z](w)");
  assert.equal(inert("**bold** and [link](https://x.test)"), "**bold** and [link](https://x.test)");
  assert.equal(inert(null), "");
});

test("inert treats a backslash-escaped backtick as a literal, so it opens no code span", () => {
  assert.equal(inert("\\`![x](https://e/a.png)`"), "\\`!\\[x](https://e/a.png)`");
  assert.equal(inert("\\\\![x](https://e/a.png)"), "\\\\!\\[x](https://e/a.png)");
  assert.equal(inert("\\![x](https://e/a.png)"), "\\![x](https://e/a.png)", "an escaped ! starts no image");
});

test("inert opens no backtick fence whose info string holds a backtick", () => {
  assert.equal(inert("```x`\n![x](https://e/a.png)"), "```x`\n!\\[x](https://e/a.png)");
  assert.equal(inert("~~~x`\n![x](y)\n~~~"), "~~~x`\n![x](y)\n~~~", "a tilde fence may hold a backtick");
});

test("localImage takes only an absolute, file or home path to a picture file, and never a URL", () => {
  assert.equal(localImage("/shots/a.png", HOME), "/shots/a.png");
  assert.equal(localImage("/shots/My%20Shot.JPG", HOME), "/shots/My Shot.JPG");
  assert.equal(localImage("file:///shots/a.jpeg", HOME), "/shots/a.jpeg");
  assert.equal(localImage("file://localhost/shots/a.gif", HOME), "/shots/a.gif");
  assert.equal(localImage("~/shots/a.webp", HOME), `${HOME}/shots/a.webp`);
  assert.equal(localImage("~/shots/a.webp", `${HOME}/`), `${HOME}/shots/a.webp`);
  assert.equal(localImage("/shots/logo.SVG", HOME), "/shots/logo.SVG");
  for (const target of [
    "https://tracker.test/p.png",
    "http://tracker.test/p.png",
    "HTTPS://tracker.test/p.png",
    "//tracker.test/p.png",
    "data:image/png;base64,AAAA",
    "file://tracker.test/p.png",
    "shots/a.png",
    "./a.png",
    "/shots/a.tiff",
    "/shots/a.png.txt",
    "/shots/a%00.png",
    "/shots/%E0%A4%A.png",
    null,
  ]) assert.equal(localImage(target, HOME), null, String(target));
  assert.equal(localImage("~/a.png", "relative"), null);
  assert.equal(localImage("~/a.png", undefined), null);
});

test("localImage resolves a relative path against the entry's working folder, and normalizes every path", () => {
  assert.equal(localImage("docs/shot.png", HOME, "/work/demo"), "/work/demo/docs/shot.png");
  assert.equal(localImage("./docs/../shot.png", HOME, "/work/demo/"), "/work/demo/shot.png");
  assert.equal(localImage("../../../../etc/x.png", HOME, "/work/demo"), "/etc/x.png");
  assert.equal(localImage("my%20shot.png", HOME, "/work"), "/work/my shot.png");
  assert.equal(localImage("/a/./b/../c.png", HOME, "/work"), "/a/c.png");
  assert.equal(localImage("docs/shot.png", HOME, "/work/100%done"), "/work/100%done/docs/shot.png");
  assert.equal(localImage("a%20b.png", HOME, "/work/a%41"), "/work/a%41/a b.png");
  assert.equal(localImage("~/a%20b.png", "/Users/100%me"), "/Users/100%me/a b.png");
  assert.equal(localImage("shot.png", HOME, "/"), "/shot.png");
  assert.equal(localImage("docs/shot.png", HOME, "relative/dir"), null);
  assert.equal(localImage("docs/shot.png", HOME, ""), null);
  assert.equal(localImage("docs/shot.png", HOME, undefined), null);
  assert.equal(localImage("//tracker.test/p.png", HOME, "/work"), null);
  assert.equal(localImage("https://tracker.test/p.png", HOME, "/work"), null);
  assert.deepEqual(pieces("![a](docs/a.png)", HOME, "/work"), [{ path: "/work/docs/a.png", line: "![a](docs/a.png)" }]);
  assert.deepEqual(pieces("![a](docs/a.png)", HOME), [{ text: "![a](docs/a.png)" }]);
});

test("pieces lifts a local image that stands on its own line, and leaves every other image in the text", () => {
  assert.deepEqual(pieces("Before\n![shot](/shots/a.png)\nAfter", HOME), [{ text: "Before" }, { path: "/shots/a.png", line: "![shot](/shots/a.png)" }, { text: "After" }]);
  assert.deepEqual(pieces("![a](</shots/my shot.png>)", HOME), [{ path: "/shots/my shot.png", line: "![a](</shots/my shot.png>)" }]);
  assert.deepEqual(pieces("   ![a](/shots/a.png \"Title\")  ", HOME), [{ path: "/shots/a.png", line: "   ![a](/shots/a.png \"Title\")  " }]);
  for (const markdown of [
    "![x](https://tracker.test/p.png)",
    "See ![x](/shots/a.png) inline",
    "    ![x](/shots/a.png)",
    "> ![x](/shots/a.png)",
    "![x](/shots/a.png) ![y](/shots/b.png)",
    "![x](shots/a.png)",
    "```\n![x](/shots/a.png)\n```",
    "~~~~\n```\n![x](/shots/a.png)\n~~~~",
  ]) assert.deepEqual(pieces(markdown, HOME), [{ text: markdown }], markdown);
  assert.deepEqual(pieces("```\ncode\n```\n![x](/shots/a.png)", HOME), [{ text: "```\ncode\n```" }, { path: "/shots/a.png", line: "![x](/shots/a.png)" }]);
  assert.deepEqual(pieces("", HOME), [{ text: "" }]);
  assert.deepEqual(pieces(null, HOME), []);
});

test("allot hands the preview budget to the newest rows first", () => {
  assert.deepEqual(allot([2, 0, 3, 1], 10), [2, 0, 3, 1]);
  assert.deepEqual(allot([2, 0, 3, 1], 3), [0, 0, 2, 1]);
  assert.deepEqual(allot([2, 3], 0), [0, 0]);
  assert.deepEqual(allot([], 5), []);
});

test("rows lists every item of every turn, and an open agent row nests its own transcript", () => {
  assert.deepEqual(keys(rows(TURNS, new Map())), ["p1", "th", "ag", "r1", "p2", "tl", "r2"]);
  const open = new Map([["ag", "open"]]);
  const list = rows(TURNS, open);
  assert.deepEqual(keys(list), ["p1", "th", "ag", "ag/s1", "ag/s2", "r1", "p2", "tl", "r2"]);
  assert.deepEqual(list.map((row) => [row.depth, row.turn]), [[0, 0], [0, 0], [0, 0], [1, 0], [1, 0], [0, 0], [0, 1], [0, 1], [0, 1]]);
  open.set("ag/s2", "open");
  assert.deepEqual(keys(rows(TURNS, open)).slice(3, 6), ["ag/s1", "ag/s2", "ag/s2/s3"]);
  assert.equal(rows(TURNS, new Map([["th", "all"]]))[1].all, true);
});

test("rows ignores an open mark on an expanded item and a closed parent hides its children", () => {
  const list = rows(TURNS, new Map([["p1", "open"], ["ag/s2", "open"]]));
  assert.equal(list[0].open, false);
  assert.deepEqual(keys(list), ["p1", "th", "ag", "r1", "p2", "tl", "r2"]);
  assert.deepEqual(rows(null, new Map()), []);
});

test("latest marks the newest reply, and leaves every older one out", () => {
  assert.deepEqual([...latest(rows(TURNS, new Map()))], ["r2"]);
});

test("latest keeps the newest reply while a prompt, a question, a tool or a sub-agent comes after it", () => {
  const after = [...TURNS, turn("p3", [item("p3", "prompt", "expanded"), item("q", "question", "expanded"), item("tl3", "tool"), item("ag3", "agent", "folded", { transcript: [item("s9", "reply", "expanded")] })])];
  assert.deepEqual([...latest(rows(after, new Map([["ag3", "open"]])))], ["r2"]);
});

test("latest takes every reply and error in a row at the end, and stops at the first other row", () => {
  const run = [turn("p1", [item("p1", "prompt", "expanded"), item("r0", "reply", "expanded"), item("q", "question", "expanded"), item("ra", "reply", "expanded"), item("e", "error", "expanded"), item("rb", "reply", "expanded")])];
  assert.deepEqual([...latest(rows(run, new Map()))].sort(), ["e", "ra", "rb"]);
});

test("latest stops at a row inside an opened agent, and never takes it", () => {
  const nested = [turn("p1", [item("p1", "prompt", "expanded"), item("r0", "reply", "expanded"), item("ag", "agent", "folded", { transcript: [item("s1", "reply", "expanded")] }), item("ra", "reply", "expanded")])];
  const list = rows(nested, new Map([["ag", "open"]]));
  assert.deepEqual(keys(list), ["p1", "r0", "ag", "ag/s1", "ra"]);
  assert.deepEqual([...latest(list)], ["ra"]);
});

test("latest marks nothing without a reply or an error, and never a folded narration or a question", () => {
  const none = [turn("p1", [item("p1", "prompt", "expanded"), item("n", "narration"), item("q", "question", "expanded"), item("tl", "tool")])];
  assert.deepEqual([...latest(rows(none, new Map()))], []);
  assert.deepEqual([...latest([])], []);
});

test("indexOf falls back to the nearest listed parent of a key that went away", () => {
  const list = rows(TURNS, new Map());
  assert.equal(indexOf(list, "ag"), 2);
  assert.equal(indexOf(list, "ag/s2/s3"), 2);
  assert.equal(indexOf(list, "gone"), -1);
  assert.equal(indexOf(list, null), -1);
});

test("windowStart shows the last rows of a long session", () => {
  assert.equal(windowStart(10, WINDOW), 0);
  assert.equal(windowStart(WINDOW + 7, WINDOW), 7);
});

test("atEnd reads the end of a scroll area, and counts an unreadable one as at the end", () => {
  const area = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  assert.equal(atEnd(area(400, 100, 500)), true);
  assert.equal(atEnd(area(399.5, 100, 500)), true);
  assert.equal(atEnd(area(300, 100, 500)), false);
  assert.equal(atEnd(area(0, 0, 0)), true);
  assert.equal(atEnd({ offset() { throw new Error("released"); } }), true);
});

test("follow pins at the end, keeps a pin while the content grows under it, and drops it once the view moves up", () => {
  const area = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  assert.deepEqual(follow({ pinned: false, y: 100 }, area(400, 100, 500)), { pinned: true, y: 400 });
  assert.deepEqual(follow({ pinned: true, y: 400 }, area(400, 100, 900)), { pinned: true, y: 400 });
  assert.deepEqual(follow({ pinned: true, y: 400 }, area(500, 100, 900)), { pinned: true, y: 500 });
  assert.deepEqual(follow({ pinned: true, y: 400 }, area(399, 100, 900)), { pinned: false, y: 399 });
  assert.deepEqual(follow({ pinned: false, y: 200 }, area(300, 100, 900)), { pinned: false, y: 300 });
  assert.deepEqual(follow({ pinned: true, y: null }, area(0, 100, 900)), { pinned: true, y: 0 });
  assert.deepEqual(follow({ pinned: true, y: 400 }, area(300, 100, 400)), { pinned: true, y: 300 });
  assert.deepEqual(follow({ pinned: false, y: 5 }, { offset() { throw new Error("released"); } }), { pinned: true, y: null });
});

test("keyAction maps the panel's keys and leaves chords to Herdr", () => {
  const press = (key, modifiers = {}) => keyAction({ key, modifiers });
  assert.deepEqual(["down", "j", "up", "k", "pagedown", "pageup", "enter", "space", "right", "l", "left", "h", "end", "home", "g", "]", "[", "m", "v", "escape", "a", "tab", "i", "x"].map((k) => press(k)),
    ["next", "next", "prev", "prev", "page-down", "page-up", "toggle", "toggle", "open", "open", "close", "close", "latest", "first", "first", "next-turn", "prev-turn", "more", "raw", "leave", "answer", "answer", "compose", "stop"]);
  assert.equal(press("g", { shift: true }), "latest");
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { function: true }, { shift: true }]) assert.equal(press("j", modifiers), null, JSON.stringify(modifiers));
  assert.equal(press("x", { platform: true }), null);
  assert.equal(press("q"), null);
  assert.equal(keyAction(null), null);
});

test("step moves the selection, starting from the latest row, and follows only at the end", () => {
  const list = rows(TURNS, new Map());
  let state = step(fresh(), "prev", list);
  assert.deepEqual([state.selected, state.follow], ["r2", true]);
  state = step(state, "prev", list);
  assert.deepEqual([state.selected, state.follow], ["tl", false]);
  state = step(state, "next", list);
  assert.deepEqual([state.selected, state.follow], ["r2", true]);
  assert.equal(step(state, "next", list).selected, "r2");
  assert.equal(step(fresh({ selected: "p1" }), "prev", list).selected, "p1");
  assert.equal(step(fresh({ selected: "p1" }), "page-down", list).selected, "r2");
  assert.equal(step(fresh({ selected: "r2" }), "page-up", list).selected, "p1");
  assert.equal(step(fresh({ selected: "gone" }), "next", list).selected, "r2");
});

test("step jumps to the latest row and to the first shown row", () => {
  const list = rows(TURNS, new Map());
  assert.deepEqual([step(fresh({ selected: "p1", follow: false }), "latest", list).selected, step(fresh({ selected: "p1", follow: false }), "latest", list).follow], ["r2", true]);
  assert.equal(step(fresh({ selected: "r2" }), "first", list).selected, "p1");
  assert.equal(step(fresh({ selected: "r2", shown: 3 }), "first", list).selected, "p2");
});

test("step moves between turns", () => {
  const list = rows(TURNS, new Map());
  assert.equal(step(fresh({ selected: "th" }), "next-turn", list).selected, "p2");
  assert.equal(step(fresh({ selected: "tl" }), "next-turn", list).selected, "r2");
  assert.equal(step(fresh({ selected: "tl" }), "prev-turn", list).selected, "p2");
  assert.equal(step(fresh({ selected: "p2" }), "prev-turn", list).selected, "p1");
  assert.equal(step(fresh({ selected: "p1" }), "prev-turn", list).selected, "p1");
});

test("step opens and closes a folded row, and leaves an expanded row as it is", () => {
  const list = rows(TURNS, new Map());
  const opened = step(fresh({ selected: "th" }), "toggle", list);
  assert.deepEqual([...opened.open], [["th", "open"]]);
  assert.equal(opened.follow, false);
  assert.deepEqual([...step(opened, "toggle", rows(TURNS, opened.open)).open], []);
  assert.deepEqual([...step(fresh({ selected: "th" }), "open", list).open], [["th", "open"]]);
  assert.deepEqual([...step({ ...opened }, "close", rows(TURNS, opened.open)).open], []);
  const expanded = step(fresh({ selected: "p1" }), "toggle", list);
  assert.deepEqual([expanded.selected, [...expanded.open]], ["p1", []]);
  assert.equal(step(fresh({ selected: "p1" }), "open", list).open.size, 0);
});

test("step opens and closes an expanded question row, which keeps its place in the list", () => {
  const asked = [turn("p", [item("p", "prompt", "expanded"), item("q", "question", "expanded"), item("r", "reply", "expanded")])];
  const list = rows(asked, new Map());
  assert.equal(list[1].open, false);
  const opened = step(fresh({ selected: "q" }), "toggle", list);
  assert.deepEqual([...opened.open], [["q", "open"]]);
  const after = rows(asked, opened.open);
  assert.deepEqual([keys(after), after[1].open], [["p", "q", "r"], true]);
  assert.deepEqual([...step(opened, "close", after).open], []);
  assert.deepEqual([...step(fresh({ selected: "q" }), "open", list).open], [["q", "open"]]);
  assert.equal(step(fresh({ selected: "r" }), "toggle", list).open.size, 0);
});

test("step stores no open state on a question that is still being asked, and rows ignores one", () => {
  const asking = [turn("p", [item("p", "prompt", "expanded"), item("q", "question", "expanded", { status: "open" })])];
  const list = rows(asking, new Map());
  for (const action of ["toggle", "open"]) assert.equal(step(fresh({ selected: "q" }), action, list).open.size, 0, action);
  assert.equal(rows(asking, new Map([["q", "open"]]))[1].open, false);
});

test("step walks into an open agent's transcript and back out to the agent", () => {
  const open = new Map([["ag", "open"]]);
  const list = rows(TURNS, open);
  assert.equal(step(fresh({ selected: "ag", open }), "open", list).selected, "ag/s1");
  assert.equal(step(fresh({ selected: "th", open: new Map([["th", "open"]]) }), "open", rows(TURNS, new Map([["th", "open"]]))).selected, "th");
  const back = step(fresh({ selected: "ag/s2", open }), "close", list);
  assert.deepEqual([back.selected, [...back.open]], ["ag", [["ag", "open"]]]);
  assert.equal(step(fresh({ selected: "th", open }), "close", list).selected, "th");
});

test("step shows all of a clipped detail only when the open row is clipped", () => {
  const big = [turn("p", [item("p", "prompt", "expanded"), item("b", "tool", "folded", { detail: "y".repeat(DETAIL_LIMIT + 1) }), item("s", "tool")])];
  const open = new Map([["b", "open"], ["s", "open"]]);
  const list = rows(big, open);
  assert.equal(step(fresh({ selected: "b", open }), "more", list).open.get("b"), "all");
  assert.equal(step(fresh({ selected: "s", open }), "more", list).open.get("s"), "open");
  assert.equal(step(fresh({ selected: "b" }), "more", rows(big, new Map())).open.size, 0);
});

test("step grows the shown window when the selection moves above it", () => {
  const many = [turn("p", [item("p", "prompt", "expanded"), ...Array.from({ length: WINDOW + 20 }, (_, i) => item(`t${i}`, "tool"))])];
  const list = rows(many, new Map());
  const top = list[windowStart(list.length, WINDOW)].key;
  const state = step(fresh({ selected: top }), "prev", list);
  assert.equal(state.shown, WINDOW * 2);
  assert.equal(step(fresh({ selected: list[list.length - 1].key }), "prev", list).shown, WINDOW);
  assert.equal(step(fresh({ selected: list[PAGE + 1].key, shown: WINDOW }), "first", list).shown, WINDOW);
});

test("step marks leave for escape, and does nothing on an empty list", () => {
  assert.equal(step(fresh(), "leave", []).leave, true);
  assert.equal(step(fresh({ leave: true }), "next", []).leave, false);
  assert.equal(step(fresh(), "next", []).selected, null);
  assert.equal(step(fresh({ leave: true }), "unknown", rows(TURNS, new Map())).leave, false);
});

test("iconOf names a shipped Lucide SVG for the thinking, sub-agent, tool and message kinds, and none for any other kind", () => {
  const paths = ["thinking", "agent", "tool", "message"].map((kind) => iconOf({ kind }));
  assert.deepEqual(paths, ["brain", "bot", "wrench", "message-square"].map((name) => `mods/agent-chat/${name}.svg`));
  for (const path of paths) assert.match(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), /^<svg [^>]*fill="none" stroke="currentColor"/, path);
  assert.match(readFileSync(new URL("../mods/agent-chat/LICENSE-Lucide.txt", import.meta.url), "utf8"), /^ISC License\n\nCopyright \(c\) \d{4} Lucide Icons and Contributors/);
  for (const kind of ["hook", "note", "notification", "compaction", "narration", "prompt", "reply", "error", "question", "constructor", "toString", "", undefined]) assert.equal(iconOf({ kind }), null, String(kind));
  assert.equal(iconOf(null), null);
  assert.equal(iconOf(undefined), null);
});

test("statusText names running, failed and question states", () => {
  assert.equal(statusText({ kind: "tool", status: "running" }), "running");
  assert.equal(statusText({ kind: "agent", status: "error" }), "failed");
  assert.equal(statusText({ kind: "tool", status: "done" }), "");
  assert.equal(statusText({ kind: "question", status: "open" }), "Answer in the terminal");
  assert.equal(statusText({ kind: "question", status: "answered" }), "Answered");
  assert.equal(statusText({ kind: "question", status: "declined" }), "Declined");
  assert.equal(statusText({ kind: "thinking" }), "");
});

test("the panel logic imports nothing and runs without Node globals", () => {
  const source = readFileSync(new URL("../mods/agent-chat/panel.js", import.meta.url), "utf8");
  assert.ok(!/^\s*import\b/m.test(source));
  const sandbox = {};
  runInNewContext(`${source.replace(/^export /gm, "")}\nglobalThis.utf8Length = utf8Length;`, sandbox);
  for (const name of ["process", "require", "Buffer", "setTimeout", "setInterval"]) assert.equal(runInNewContext(`typeof ${name}`, sandbox), "undefined", name);
  assert.equal(sandbox.utf8Length("é"), 2);
});

const crew = (agentId, status, started, last, extra = {}) => ({ agentId, status, type: "plugin:worker", description: `${agentId} job`, depth: 1, started, last, tokens: null, doing: "", ...extra });

test("activity keeps running agents, finished ones for DONE_MS and failed ones for FAILED_MS after their last write, running first, and drops an agent of unknown status", () => {
  const now = 10_000_000;
  const list = [
    crew("old-done", "done", 0, now - DONE_MS - 1),
    crew("done-late", "done", 0, now - 1000),
    crew("done-edge", "done", 0, now - DONE_MS),
    crew("fail-edge", "error", 0, now - FAILED_MS),
    crew("old-fail", "error", 0, now - FAILED_MS - 1),
    crew("run-new", "running", now - 10, null),
    crew("run-old", "running", 5, 0),
    crew("no-times", "done", null, null),
    crew("unknown-now", "unknown", now - 10, now - 10),
  ];
  assert.deepEqual(activity(list, now).map((agent) => agent.agentId), ["run-old", "run-new", "fail-edge", "done-late", "done-edge"]);
  assert.deepEqual(activity(null, now), []);
});

test("duration and tokenText read as short labels at each unit's edges", () => {
  assert.deepEqual([0, 999, 59999, 60000, 61000, 3599999, 3600000, 3660000, -5].map(duration), ["0s", "0s", "59s", "1m 00s", "1m 01s", "59m 59s", "1h 00m", "1h 01m", "0s"]);
  assert.equal(duration(NaN), "");
  assert.deepEqual([0, 999, 1000, 42200, 999499, 999500, 1250000].map(tokenText), ["0 tokens", "999 tokens", "1k tokens", "42k tokens", "999k tokens", "1.0M tokens", "1.3M tokens"]);
  for (const bad of [null, undefined, NaN, -1, "12"]) assert.equal(tokenText(bad), "", String(bad));
});

test("crewLine names the agent by its type, shows its step while running and its description after, and times to now or to its last write", () => {
  const now = 100_000;
  assert.deepEqual(crewLine(crew("a", "running", 40_000, 90_000, { doing: "Bash: Run it", tokens: 4200 }), now), { name: "worker", what: "Bash: Run it", tokens: "4k tokens", ran: "1m 00s", status: "running" });
  assert.deepEqual(crewLine(crew("a", "running", 40_000, 90_000), now).what, "a job");
  assert.deepEqual(crewLine(crew("a", "done", 40_000, 90_000, { doing: "Bash: Run it" }), now), { name: "worker", what: "a job", tokens: "", ran: "50s", status: "done" });
  assert.equal(crewLine(crew("a", "error", 40_000, null), now).ran, "0s");
  assert.equal(crewLine(crew("a", "error", 40_000, null), now).status, "failed");
  assert.deepEqual([crewLine(crew("a", "running", null, null, { type: "" }), now).name, crewLine(crew("a", "running", null, null), now).ran], ["agent", ""]);
});

test("crewSummary counts running, failed and done agents and leaves out the empty counts", () => {
  assert.equal(crewSummary([crew("a", "running"), crew("b", "running"), crew("c", "done"), crew("d", "error")]), "Agents · 2 running · 1 failed · 1 done");
  assert.equal(crewSummary([crew("c", "done")]), "Agents · 1 done");
});

const call = (name, input, result = null, extra = {}) => ({ id: `t-${name}`, kind: "tool", display: "folded", name, summary: name, detail: "", status: result === null ? "running" : "done", input, result, output: result, ...extra });
const texts = (blocks) => blocks.flatMap((block) => (block.pairs ? block.pairs.map(([, value]) => value) : [block.text]));
const pairsOf = (blocks) => blocks.flatMap((block) => block.pairs ?? []);
const labelled = (blocks, label) => blocks.find((block) => block.label === label);
const noJson = (blocks) => {
  for (const text of texts(blocks)) assert.doesNotMatch(text, /^\s*[[{]\s*"|"\s*:\s*[[{"\d]/m, text);
};

test("detailView shows a Bash call as its description, its command and its output", () => {
  const blocks = detailView(call("Bash", { command: "git status --short", description: "Show working tree status", timeout: 120000 }, "M agent-chat/README.md"));
  assert.deepEqual(blocks[0], { text: "Show working tree status", markdown: true });
  assert.deepEqual(labelled(blocks, "Command"), { label: "Command", text: "git status --short", code: true });
  assert.deepEqual(pairsOf(blocks), [["Timeout", "120000"]]);
  assert.deepEqual(labelled(blocks, "Output"), { label: "Output", text: "M agent-chat/README.md", code: true, result: true });
  noJson(blocks);
});

test("detailView shows a Read, a Write and an Edit by file, with the content or a diff", () => {
  const read = detailView(call("Read", { file_path: "/work/keys.json", offset: 10, limit: 2 }, "10\t{\n11\t  \"global\": {"));
  assert.deepEqual(pairsOf(read), [["File", "/work/keys.json"], ["Offset", "10"], ["Limit", "2"]]);
  assert.equal(labelled(read, "Content").text, "10\t{\n11\t  \"global\": {");
  const write = detailView(call("Write", { file_path: "/work/notes.txt", content: "one\ntwo" }, "File created successfully at: /work/notes.txt"));
  assert.deepEqual(pairsOf(write), [["File", "/work/notes.txt"]]);
  assert.deepEqual([labelled(write, "Content").text, labelled(write, "Result").text], ["one\ntwo", "File created successfully at: /work/notes.txt"]);
  const edit = detailView(call("Edit", { replace_all: false, file_path: "/work/keys.json", old_string: "a\nb", new_string: "c" }, "The file /work/keys.json has been updated successfully."));
  assert.deepEqual(labelled(edit, "Change"), { label: "Change", text: "- a\n- b\n+ c", code: true });
  assert.deepEqual(pairsOf(edit), [["File", "/work/keys.json"], ["Replace all", "no"]]);
  assert.ok(!texts(edit).some((text) => text.includes("old_string")));
  const multi = detailView(call("MultiEdit", { file_path: "/work/a.js", edits: [{ old_string: "x", new_string: "y" }, { old_string: "p", new_string: "q", replace_all: true }] }));
  assert.deepEqual(multi.filter((block) => block.label?.startsWith("Change")).map((block) => [block.label, block.text]), [["Change 1", "- x\n+ y"], ["Change 2", "- p\n+ q"]]);
});

test("detailView shows Grep and Glob by pattern and path, with their matches", () => {
  const grep = detailView(call("Grep", { pattern: "VariableAnalysis", path: "/work/src", output_mode: "content", "-n": "true" }, "src/a.php:3:VariableAnalysis"));
  assert.deepEqual(pairsOf(grep), [["Pattern", "VariableAnalysis"], ["Path", "/work/src"], ["Output mode", "content"], ["-n", "true"]]);
  assert.equal(labelled(grep, "Matches").text, "src/a.php:3:VariableAnalysis");
  const glob = detailView(call("Glob", { pattern: "/work/hooks/**" }, "/work/hooks/a.sh\n/work/hooks/b.sh"));
  assert.deepEqual([pairsOf(glob), labelled(glob, "Matches").text], [[["Pattern", "/work/hooks/**"]], "/work/hooks/a.sh\n/work/hooks/b.sh"]);
});

test("detailView shows a sub-agent by type and description, with its prompt and result as Markdown", () => {
  const agent = { ...call("Agent", { subagent_type: "workbench-dev-team:watson", description: "Write agent-chat README", run_in_background: true, prompt: "Workdir: /work\nGoal: a README" }, "Done. **Two** files changed."), kind: "agent" };
  const blocks = detailView(agent);
  assert.deepEqual(pairsOf(blocks), [["Type", "workbench-dev-team:watson"], ["Description", "Write agent-chat README"], ["Run in background", "yes"]]);
  assert.deepEqual(labelled(blocks, "Prompt"), { label: "Prompt", text: "Workdir: /work\nGoal: a README", markdown: true });
  assert.deepEqual(labelled(blocks, "Result"), { label: "Result", text: "Done. **Two** files changed.", markdown: true, result: true });
  const message = detailView({ ...call("SendMessage", { to: "watson", summary: "Fix the test", message: "Rerun **panel** tests." }, "Message sent."), kind: "message" });
  assert.deepEqual(pairsOf(message), [["To", "watson"], ["Summary", "Fix the test"]]);
  assert.equal(labelled(message, "Message").text, "Rerun **panel** tests.");
});

test("detailView lists todos with their state", () => {
  const blocks = detailView(call("TodoWrite", { todos: [{ content: "Survey", status: "completed" }, { content: "Build", status: "in_progress" }, { content: "Test", status: "pending" }, { content: "Odd", status: "constructor" }] }, "Todos have been modified"));
  assert.equal(labelled(blocks, "Todos").text, "☑ Survey\n◐ Build\n☐ Test\n☐ Odd");
});

test("detailView shows an unknown or MCP tool as key/value text and never as raw JSON", () => {
  const input = { repo: "mike/herdr", number: 12, draft: false, labels: ["bug", "ui"], filter: { state: "open", owner: { login: "mike" } }, body: "line one\nline two", empty: "" };
  const result = JSON.stringify({ result: [{ path: "a.md", score: 0.5 }], total: 1 });
  const blocks = detailView(call("mcp__the-index__find_item", input, result));
  assert.deepEqual(pairsOf(blocks), [["Repo", "mike/herdr"], ["Number", "12"], ["Draft", "no"]]);
  assert.equal(labelled(blocks, "Labels").text, "- bug\n- ui");
  assert.equal(labelled(blocks, "Filter").text, "state: open\nowner:\n  login: mike");
  assert.equal(labelled(blocks, "Body").text, "line one\nline two");
  assert.equal(labelled(blocks, "Result").text, "result:\n  -\n    path: a.md\n    score: 0.5\ntotal: 1");
  assert.equal(labelled(blocks, "Empty"), undefined);
  noJson(blocks);
  assert.equal(labelled(detailView(call("mcp__x__y", {}, "{not json")), "Result").text, "{not json");
  assert.equal(labelled(detailView(call("Bash", { command: "gh api x" }, "{\"a\":1}")), "Output").text, "{\"a\":1}", "a known tool shows its output as it came");
  assert.deepEqual(detailView(call("constructor", { a: 1 })), [{ pairs: [["A", "1"]] }]);
  let deep = { leaf: "bottom" };
  for (let n = 0; n < 5000; n += 1) deep = { a: deep };
  const nested = labelled(detailView(call("mcp__x__y", { deep })), "Deep").text;
  assert.ok(nested.endsWith("…") && !nested.includes("bottom") && nested.split("\n").length < 20, "deep nesting stops at a fixed depth");
});

test("detailView labels a failed call's result as an error, in plain text", () => {
  const blocks = detailView(call("Agent", { prompt: "Go" }, "Agent crashed", { kind: "agent", status: "error" }));
  assert.deepEqual(labelled(blocks, "Error"), { label: "Error", text: "Agent crashed", code: true, result: true });
  assert.equal(detailView(call("Bash", { command: "ls" })).some((block) => block.label === "Output"), false, "a running call shows no result yet");
});

test("detailView shows a hook by its fields and output, and other rows by their detail", () => {
  const hook = { id: "h", kind: "hook", display: "folded", event: "PreToolUse", name: "PreToolUse:Write", type: "hook_error", output: "lint warning", exitCode: 1, raw: { type: "hook_error", hookEvent: "PreToolUse" }, detail: "lint warning" };
  assert.deepEqual(detailView(hook), [{ pairs: [["Event", "PreToolUse"], ["Name", "PreToolUse:Write"], ["Type", "hook_error"], ["Exit code", "1"]] }, { label: "Output", text: "lint warning", code: true, result: true }]);
  assert.deepEqual(detailView({ kind: "thinking", detail: "Ponder." }), [{ text: "Ponder.", code: true }]);
  assert.deepEqual(detailView({ kind: "note", detail: "" }), []);
  assert.deepEqual(detailView({ kind: "thinking", detail: "Ponder." }, true), [{ text: "Ponder.", code: true }]);
});

test("rawOf and the JSON view hold the original input and result, with image data left out", () => {
  const output = [{ type: "text", text: "Shot" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } }];
  const item = call("Read", { file_path: "/work/a.png" }, "Shot", { output });
  const [block, ...rest] = detailView(item, true);
  assert.deepEqual([block.json, rest], [true, []]);
  assert.deepEqual(JSON.parse(block.text), { input: { file_path: "/work/a.png" }, result: [output[0], { type: "image", source: { type: "base64", media_type: "image/png", data: "<4 base64 characters>" } }] });
  assert.match(block.text, /^\{\n {2}"input": \{\n {4}"file_path"/);
  assert.equal(output[1].source.data, "QUJD", "the item keeps its image");
  assert.deepEqual(rawOf(call("Bash", { command: "ls" })), { input: { command: "ls" }, result: null });
  assert.deepEqual(rawOf({ kind: "hook", raw: { type: "hook_success" } }), { type: "hook_success" });
  for (const item of [{ kind: "thinking", detail: "x" }, { kind: "hook" }, { kind: "message", direction: "in", text: "hi" }, null]) assert.equal(rawOf(item), null);
});

test("bounded caps a detail by lines and characters across its blocks, and all shows every character", () => {
  const long = Array.from({ length: DETAIL_LINES + 10 }, (_, i) => `line ${i}`).join("\n");
  const pairs = { pairs: [["File", "/a"], ["Limit", "2"]] };
  const cut = bounded([pairs, { label: "Output", text: long, code: true }, { label: "After", text: "tail", code: true }]);
  assert.deepEqual(cut.blocks[0], pairs);
  assert.equal(cut.blocks[1].text.split("\n").length, DETAIL_LINES - 2);
  assert.equal(cut.blocks[1].label, "Output");
  assert.equal(cut.blocks.length, 2);
  assert.equal(cut.more, long.length - cut.blocks[1].text.length + "tail".length);
  const wide = bounded([{ text: "x".repeat(DETAIL_LIMIT + 7), code: true }]);
  assert.deepEqual([wide.blocks[0].text.length, wide.more], [DETAIL_LIMIT, 7]);
  const exact = [{ text: "x".repeat(DETAIL_LIMIT), code: true }];
  assert.deepEqual(bounded(exact), { blocks: exact, more: 0 });
  const all = [{ text: long, code: true }];
  assert.deepEqual(bounded(all, true), { blocks: all, more: 0 });
  const split = bounded([{ text: "a\n".repeat(DETAIL_LINES - 1), code: true }, { text: "b\nc\nd", code: true }]);
  assert.deepEqual([split.blocks.length, split.more], [1, "b\nc\nd".length]);
});

test("a command's output shows as Output and Error output, capped at the result size, and all shows every character", () => {
  const long = Array.from({ length: RESULT_LINES * 5 }, (_, i) => `line ${i}`).join("\n");
  const ran = item("c", "prompt", "expanded", { output: { text: long, error: "fatal: denied" } });
  const cut = outputView(ran);
  assert.deepEqual(cut.blocks.map((block) => block.label), ["Output"]);
  assert.equal(cut.blocks[0].text.split("\n").length, RESULT_LINES);
  assert.equal(cut.more, long.length - cut.blocks[0].text.length + "fatal: denied".length);
  assert.deepEqual(outputView(ran, true), { blocks: [{ label: "Output", text: long, code: true }, { label: "Error output", text: "fatal: denied", code: true }], more: 0 });
  const wide = outputView(item("w", "prompt", "expanded", { output: { text: "x".repeat(RESULT_LIMIT + 3), error: "" } }));
  assert.deepEqual([wide.blocks[0].text.length, wide.more], [RESULT_LIMIT, 3]);
  assert.deepEqual(outputView(item("e", "prompt", "expanded", { output: { text: "", error: "oops" } })).blocks.map((block) => [block.label, block.text]), [["Error output", "oops"]]);
  assert.deepEqual(outputView(item("n", "prompt", "expanded", { output: { text: "", error: "" } })), { blocks: [], more: 0 });
  assert.deepEqual([ranWith(ran), ranWith(item("p", "prompt", "expanded")), ranWith(item("t", "tool", "folded", { output: {} }))], [true, false, false]);
});

test("step shows all of a command's clipped output, and close clips it again", () => {
  const long = "y\n".repeat(RESULT_LINES * 3);
  const turns = [turn("c", [item("c", "prompt", "expanded", { output: { text: long, error: "" } }), item("s", "prompt", "expanded", { output: { text: "ok", error: "" } })])];
  const all = step(fresh({ selected: "c" }), "more", rows(turns, new Map()));
  assert.equal(all.open.get("c"), "all");
  const list = rows(turns, all.open);
  assert.equal(list[0].all, true);
  assert.equal(step(all, "close", list).open.size, 0);
  assert.equal(step(fresh({ selected: "s" }), "more", list).open.size, 0);
  assert.equal(rows([turn("p", [item("p", "prompt", "expanded")])], new Map([["p", "all"]]))[0].all, false);
});

test("codeFence picks a fence longer than any backtick run in the text", () => {
  assert.equal(codeFence("{}", "json"), "```json\n{}\n```");
  assert.equal(codeFence('{"a": "````"}', "json"), '`````json\n{"a": "````"}\n`````');
});

test("step switches an open folded row between readable and JSON, by row, and keeps the pick after it closes", () => {
  const tool = item("tl", "tool", "folded", { input: { command: "ls" }, result: "a" });
  const turns = [turn("p", [item("p", "prompt", "expanded"), tool, item("th", "thinking")])];
  const open = new Map([["tl", "open"], ["th", "open"]]);
  const list = rows(turns, open);
  const on = step(fresh({ selected: "tl", open }), "raw", list);
  assert.deepEqual([[...on.raw], on.selected, on.follow], [["tl"], "tl", false]);
  assert.deepEqual([...step(on, "raw", list).raw], []);
  const closed = step(on, "close", list);
  assert.deepEqual([...closed.raw], ["tl"]);
  assert.equal(step(closed, "raw", rows(turns, closed.open)).raw.has("tl"), true, "a closed row does not switch");
  assert.equal(step(fresh({ selected: "th", open }), "raw", list).raw, undefined, "a row with no call has no JSON view");
  assert.equal(step(fresh({ selected: "p", open }), "raw", list).raw, undefined);
});

test("step shows all of a row clipped in the view it shows", () => {
  const short = item("tl", "tool", "folded", { input: { command: "x".repeat(DETAIL_LIMIT - 20) }, result: "ok" });
  const turns = [turn("p", [item("p", "prompt", "expanded"), short])];
  const open = new Map([["tl", "open"]]);
  const list = rows(turns, open);
  assert.equal(step(fresh({ selected: "tl", open }), "more", list).open.get("tl"), "open");
  assert.equal(step(fresh({ selected: "tl", open, raw: new Set(["tl"]) }), "more", list).open.get("tl"), "all");
});

test("bounded keeps room for the result after a long input", () => {
  const prompt = Array.from({ length: 60 }, (_, i) => `Step ${i}`).join("\n");
  const agent = { ...call("Agent", { subagent_type: "watson", description: "Build", prompt }, "Done."), kind: "agent" };
  const cut = bounded(detailView(agent));
  assert.deepEqual(cut.blocks.at(-1), { label: "Result", text: "Done.", result: true, markdown: true });
  assert.ok(cut.blocks.find((block) => block.label === "Prompt").text.split("\n").length < 60);
  assert.ok(cut.more > 0);
  const heredoc = `cat <<'EOF'\n${"line\n".repeat(80)}EOF`;
  const output = Array.from({ length: 30 }, (_, i) => `out ${i}`).join("\n");
  const bash = bounded(detailView(call("Bash", { command: heredoc }, output)));
  const shown = bash.blocks.find((block) => block.label === "Output").text.split("\n");
  assert.deepEqual(shown.slice(0, 2), ["out 0", "out 1"]);
  assert.ok(shown.length >= RESULT_LINES);
  assert.ok(bash.blocks.reduce((sum, block) => sum + (block.pairs ? block.pairs.length : block.text.split("\n").length), 0) <= DETAIL_LINES);
  const write = bounded(detailView(call("Write", { file_path: "/a", content: "x".repeat(DETAIL_LIMIT * 2) }, "File created successfully at: /a")));
  assert.equal(write.blocks.at(-1).text, "File created successfully at: /a");
  assert.ok(write.blocks.reduce((sum, block) => sum + (block.text?.length ?? 0), 0) <= DETAIL_LIMIT);
});

test("detailView shows WebFetch and WebSearch by URL and query, with the prompt and result", () => {
  const fetch = detailView(call("WebFetch", { url: "https://docs.example.com/rtsp", prompt: "Which UDP ports does the RTSP server use?" }, "The server uses **ports 6000-6100**."));
  assert.deepEqual(pairsOf(fetch), [["URL", "https://docs.example.com/rtsp"]]);
  assert.deepEqual(labelled(fetch, "Prompt"), { label: "Prompt", text: "Which UDP ports does the RTSP server use?", markdown: true });
  assert.deepEqual(labelled(fetch, "Result"), { label: "Result", text: "The server uses **ports 6000-6100**.", result: true, markdown: true });
  const search = detailView(call("WebSearch", { query: "Fourthwall webhook secret" }, "1. Fourthwall docs: webhooks"));
  assert.deepEqual(pairsOf(search), [["Query", "Fourthwall webhook secret"]]);
  assert.equal(labelled(search, "Result").text, "1. Fourthwall docs: webhooks");
  noJson(fetch);
  noJson(search);
});

test("step switches the JSON view on an open hook, agent or outgoing message row, and not on an incoming message", () => {
  const hook = item("hk", "hook", "folded", { event: "Stop", raw: { type: "hook_success" } });
  const agent = item("ag", "agent", "folded", { input: { prompt: "Go" }, result: "Done", transcript: [] });
  const out = item("mo", "message", "folded", { direction: "out", input: { to: "watson", message: "Hi" } });
  const back = item("mi", "message", "folded", { direction: "in", text: "Hi" });
  const turns = [turn("p", [item("p", "prompt", "expanded"), hook, agent, out, back])];
  const open = new Map(["hk", "ag", "mo", "mi"].map((key) => [key, "open"]));
  const list = rows(turns, open);
  for (const key of ["hk", "ag", "mo"]) assert.deepEqual([...step(fresh({ selected: key, open }), "raw", list).raw], [key], key);
  assert.equal(step(fresh({ selected: "mi", open }), "raw", list).raw, undefined);
});

const COLORS = ["background", "foreground", "muted", "dim", "accent", "border", "surface", "raised", "selection", "selected", "hover", "working", "blocked"];

test("palette gives a color for every key the panel reads when the theme is null, empty or holds null or unusable fields", () => {
  for (const theme of [null, undefined, {}, Object.fromEntries(COLORS.map((key) => [key, null])), { foreground: 3, background: "red" }]) {
    const t = palette(theme);
    for (const key of COLORS) assert.match(t[key], /^#[0-9a-fA-F]+$/, `${key} of ${JSON.stringify(theme)}`);
  }
});

test("palette keeps the theme's own colors", () => {
  const theme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i).padStart(6, "0")}`]));
  assert.deepEqual(palette(theme), theme);
});

test("say keeps a string and a finite number as text, and turns every other value into empty text", () => {
  assert.equal(say("Done"), "Done");
  assert.equal(say(42), "42");
  for (const value of [null, undefined, NaN, Infinity, {}, ["a"], true]) assert.equal(say(value), "", String(value));
});

test("rows and activity skip null turns, items, sub-agent entries and crew members", () => {
  const agent = item("g", "agent", "folded", { transcript: [null, item("g1", "reply", "expanded")] });
  const list = rows([null, { items: null }, { items: [null, agent] }], new Map([["g", true]]));
  assert.deepEqual(list.map((row) => row.key), ["g", "g/g1"]);
  assert.deepEqual(activity([null, { agentId: "x", status: "running" }], 0).map((a) => a.agentId), ["x"]);
});
