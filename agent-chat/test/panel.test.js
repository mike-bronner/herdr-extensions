import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { DETAIL_LIMIT, DETAIL_LINES, RESULT_LIMIT, RESULT_LINES, DONE_MS, FAILED_MS, FAILURE_LIMIT, FAILURE_LINES, PAGE, WINDOW, activity, callState, failureOf, ranState, tookText, allot, imagePaths, localImage, palette, say, fenced, pieces, crewLine, crewSummary, costText, duration, tokenText, atEnd, follow, complete, iconOf, indexOf, inert, keyAction, literal, literalLines, bubbleOf, fills, rawOf, rows, statusText, step, utf8Length, detailView, bounded, codeFence, outputView, ranWith, windowStart } from "../mods/agent-chat/panel.js";

const HOME = "/home/me";

const item = (id, kind, display = "folded", extra = {}) => ({ id, kind, display, summary: id, detail: `${id} detail`, ...extra });
const turn = (id, items) => ({ id, prompt: items[0]?.kind === "prompt" ? items[0] : null, items });
const TURNS = [
  turn("p1", [item("p1", "prompt", "expanded"), item("th", "thinking"), item("ag", "agent", "folded", { transcript: [item("s1", "tool"), item("s2", "agent", "folded", { transcript: [item("s3", "tool")] })] }), item("r1", "reply", "expanded")]),
  turn("p2", [item("p2", "prompt", "expanded"), item("tl", "tool"), item("r2", "reply", "expanded")]),
];
const fresh = (extra = {}) => ({ selected: null, follow: true, shown: WINDOW, open: new Map(), ...extra });
const keys = (list) => list.map((row) => row.key);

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

test("inert leaves an autolink as it is, and still turns an image after one or after an escaped < into text", () => {
  assert.equal(inert("<https://a.test/?q=![1]>"), "<https://a.test/?q=![1]>");
  assert.equal(inert("<https://a.test/> ![x](https://e/a.png)"), "<https://a.test/> !\\[x](https://e/a.png)");
  assert.equal(inert("<https://a.test/>![x](https://e/a.png)"), "<https://a.test/>!\\[x](https://e/a.png)");
  assert.equal(inert("\\<https://a.test/![x](https://e/a.png)>"), "\\<https://a.test/!\\[x](https://e/a.png)>");
  assert.equal(inert("<https://a.test/ ![x](https://e/a.png)>"), "<https://a.test/ !\\[x](https://e/a.png)>", "a space ends no autolink");
  assert.equal(inert("<a ![x](https://e/a.png)>"), "<a !\\[x](https://e/a.png)>", "no scheme starts no autolink");
});

test("inert keeps no code span or autolink as written where the parser may not open it, so the image after it stays text", () => {
  const live = /(^|[^\\])!\[/;
  const routes = [
    "[a](x<ab:)![i](https://e/a.png)>",
    '[a](x "<ab:")![i](https://e/a.png)>',
    "|a|b|\n|-|-|\n|<https://a.test/|![i](https://e/a.png)>|",
    "[a](x`)![i](https://e/a.png)`",
    "|a|b|\n|-|-|\n|`|![i](https://e/a.png)`|",
    "<ab:`> ![x](https://e/a.png) `",
    "a | b\n`x|![i](https://e/a.png)`",
    "a `b\nc` ![i](https://e/a.png) `d`",
    "# a `b\n`![i](https://e/a.png)`",
    "[r]: <ab:`> `![i](https://e/a.png)`",
    "[a](<x`>)![i](https://e/a.png)`",
    "[a\nb](x<ab:)![i](https://e/a.png)>",
    '<span title="`">![i](https://e/a.png)`',
    "> [a](x`)![i](https://e/a.png)`",
  ];
  for (const text of routes) assert.doesNotMatch(inert(text), live, JSON.stringify(text));
  assert.equal(inert("[a](u) `![x](y)`"), "[a](u) `!\\[x](y)`", "after a link, code that holds an image takes a backslash");
});

test("inert keeps code and autolinks as written in ordinary text, quoted text and paragraphs after a blank line", () => {
  assert.equal(inert("> Use `![x](y)` here"), "> Use `![x](y)` here");
  assert.equal(inert("See <https://a.test/?q=![1]> and `![x](y)`"), "See <https://a.test/?q=![1]> and `![x](y)`");
  assert.equal(inert("[a](x`)\n\n`![x](y)`"), "[a](x`)\n\n`![x](y)`");
  assert.equal(inert("a | b\n```\nc\n```\n`![x](y)`"), "a | b\n```\nc\n```\n`![x](y)`");
});

test("inert and fenced count only spaces and tabs as blank and end a line at \r, \r\n or \n, as CommonMark does", () => {
  const live = /(^|[^\\])!\[/;
  for (const space of ["\u00a0", "\u3000", "\ufeff", "\v", "\f"]) {
    const text = `a \`\`\n${space}\n\`\` ![i](https://e/p.png) \`\``;
    assert.doesNotMatch(inert(text), live, JSON.stringify(space));
  }
  assert.doesNotMatch(inert("`a\r\r![i](https://e/p.png)`"), live);
  assert.doesNotMatch(inert("~~~\r~~~\n![i](https://e/p.png)"), live);
  const parts = fenced("```\nx\n```\r![i](https://e/p.png)\n");
  const text = parts.find((part) => !("code" in part) && part.text.includes("![i]"));
  assert.ok(text, JSON.stringify(parts));
  assert.deepEqual(parts.filter((part) => "code" in part).map((part) => part.code), ["x"]);
  assert.doesNotMatch(inert(text.text), live);
  assert.equal(inert("`![x](y)`\r\n \t\r\n`![x](y)`"), "`![x](y)`\n \t\n`![x](y)`", "a CRLF blank line still ends a paragraph");
  assert.equal(inert("a | b\r\n\r\n`![x](y)`"), "a | b\n\n`![x](y)`");
  assert.equal(inert("```\r\n![x](y)\r\n```\r\n![z](w)"), "```\n![x](y)\n```\n!\\[z](w)", "a CRLF fence still closes");
  assert.deepEqual(fenced("```sh\r\nls\r\n```\r\nafter").map((part) => part.code ?? part.text), ["ls", "after"]);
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

test("fenced splits each fenced code block out of the text, with its body to copy and its language", () => {
  assert.deepEqual(fenced("Run this:\n\n```bash title\nnpm test\nnpm run lint\n```\n\nThen this."), [
    { text: "Run this:\n" },
    { text: "```bash title\nnpm test\nnpm run lint\n```", code: "npm test\nnpm run lint", info: "bash" },
    { text: "\nThen this." },
  ]);
  assert.deepEqual(fenced("````md\n```js\nx\n```\n````"), [{ text: "````md\n```js\nx\n```\n````", code: "```js\nx\n```", info: "md" }], "a longer fence holds a shorter one");
  assert.deepEqual(fenced("  ```\n  a\n    b\n c\n  ```"), [{ text: "  ```\n  a\n    b\n c\n  ```", code: "a\n  b\nc", info: "" }], "the fence's indent comes off each line, and no more");
  assert.deepEqual(fenced("Partial:\n```py\nprint(1)"), [{ text: "Partial:" }, { text: "```py\nprint(1)", code: "print(1)", info: "py" }], "a fence still open runs to the end");
  assert.deepEqual(fenced("```\na\n```\n\n~~~\nb\n~~~"), [{ text: "```\na\n```", code: "a", info: "" }, { text: "~~~\nb\n~~~", code: "b", info: "" }], "blank lines between blocks make no text part");
  assert.deepEqual(fenced("```\n```"), [{ text: "```\n```", code: "", info: "" }]);
  for (const text of ["Use ```js x``` inline", "    ```\n    indented code\n    ```", "", "plain"]) assert.deepEqual(fenced(text), [{ text }], text);
  assert.deepEqual(fenced(null), []);
});

test("imagePaths finds each absolute picture path in a text, quoted, bare or shell-escaped, with spaces in the name", () => {
  const shot = "/Users/mike/Downloads/Screenshot 2026-12-17 at 9.13.38 AM.png";
  assert.deepEqual(imagePaths(`herdr keeps loosing connection to herdr-core "${shot}"`), [shot]);
  assert.deepEqual(imagePaths(`look at ${shot} now`), [shot]);
  assert.deepEqual(imagePaths(`look at ${shot}.`), [shot]);
  assert.deepEqual(imagePaths("drag /Users/mike/Screenshot\\ 2026\\ AM.png in"), ["/Users/mike/Screenshot 2026 AM.png"]);
  assert.deepEqual(imagePaths("(/tmp/x.JPG) '/tmp/a.jpeg' \"/tmp/Mike's shot.png\" `/tmp/c.webp`\n/tmp/../tmp/d.gif and /tmp/e.svg"), ["/tmp/x.JPG", "/tmp/a.jpeg", "/tmp/Mike's shot.png", "/tmp/c.webp", "/tmp/d.gif", "/tmp/e.svg"]);
  assert.deepEqual(imagePaths(`"${shot}" and again ${shot}`), [shot], "a path named twice shows once");
  assert.deepEqual(imagePaths("Compare /tmp/notes.txt with /tmp/b.png"), ["/tmp/b.png"], "a bare path never runs across a space into the next path");
});

test("imagePaths finds nothing in text that only looks like a picture path", () => {
  for (const text of ["folder/shot.png", "https://tracker.test/p.png", "//server/share/p.png", "/tmp/a.png.bak", "/tmp/notes.txt", "/tmp/shot.heic.txt", "/tmp/dir/", "x/tmp/a.png", "\"/tmp/a\0.png\"", "", "plain words"]) {
    assert.deepEqual(imagePaths(text), [], text);
  }
  assert.deepEqual(imagePaths(null), []);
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
  ]) assert.deepEqual(pieces(markdown, HOME), [{ text: markdown }], markdown);
  assert.deepEqual(pieces("```\n![x](/shots/a.png)\n```", HOME), [{ text: "```\n![x](/shots/a.png)\n```", code: "![x](/shots/a.png)", info: "" }]);
  assert.deepEqual(pieces("~~~~\n```\n![x](/shots/a.png)\n~~~~", HOME), [{ text: "~~~~\n```\n![x](/shots/a.png)\n~~~~", code: "```\n![x](/shots/a.png)", info: "" }]);
  assert.deepEqual(pieces("```\ncode\n```\n![x](/shots/a.png)", HOME), [{ text: "```\ncode\n```", code: "code", info: "" }, { path: "/shots/a.png", line: "![x](/shots/a.png)" }]);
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

test("bubbleOf gives every top-level prompt the user's bubble and every top-level reply, older and newest, the agent's", () => {
  const list = rows(TURNS, new Map());
  assert.deepEqual(list.map((row) => [row.key, bubbleOf(row)]).filter(([, bubble]) => bubble), [["p1", "you"], ["r1", "agent"], ["p2", "you"], ["r2", "agent"]]);
});

test("bubbleOf gives no bubble to thinking, tool runs, sub-agents, their rows, questions, errors or a folded reply", () => {
  const chat = [turn("p1", [item("p1", "prompt", "expanded"), item("th", "thinking"), item("tl", "tool"), item("th2", "thinking"), item("q", "question", "expanded"), item("e", "error", "expanded"), item("ms", "message"), item("rf", "reply"),
    item("ag", "agent", "folded", { transcript: [item("sp", "prompt", "expanded"), item("sr", "reply", "expanded"), item("st", "tool")] }), item("r", "reply", "expanded")])];
  const list = rows(chat, new Map([["ag", "open"]]));
  assert.ok(list.some((row) => row.depth > 0 && row.item.kind === "reply" && row.item.display === "expanded"), "an expanded sub-agent reply is listed");
  assert.deepEqual(list.filter((row) => bubbleOf(row)).map((row) => row.key), ["p1", "r"]);
  for (const kind of ["constructor", "toString", "", undefined]) assert.equal(bubbleOf({ depth: 0, key: "x", item: item("x", kind, "expanded") }), null, String(kind));
  assert.equal(bubbleOf(null), null);
});

test("fills give the user's and the agent's bubbles distinct tints of the pane that keep the theme's text readable at WCAG AA", () => {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const themes = [["#ffffff", "#1f2328"], ["#f5f0e1", "#3b3a36"], ["#fafafa", "#383a42"], ["#1e1e2e", "#cdd6f4"], ["#282828", "#ebdbb2"], ["#002b36", "#93a1a1"], ["#000000", "#ffffff"], ["#0d1117ff", "#e6edf3ff"]];
  for (const [background, foreground] of themes) {
    const t = palette({ background, foreground });
    const { you, agent } = fills(t);
    for (const [name, fill] of [["you", you], ["agent", agent]]) {
      assert.match(fill, /^#[0-9a-f]{6}$/, `${background}: ${name}`);
      assert.notEqual(fill, background.slice(0, 7), `${background}: ${name} stands out from the pane`);
      assert.ok(contrast(foreground.slice(0, 7), fill) >= 4.5, `${background}: ${name} text reads at WCAG AA on ${fill}`);
    }
    assert.notEqual(you, agent, `${background}: the two bubbles differ`);
  }
});

test("fills fall back to the theme's selection and surface when the pane color or the text color is not a solid hex color", () => {
  for (const theme of [null, {}, { background: "#ffffff", foreground: "#000" }, { background: "#fff", foreground: "#000000" }]) {
    const t = palette({ ...theme, selection: "#123456", surface: "#654321" });
    assert.deepEqual(fills(t), { you: "#123456", agent: "#654321" }, JSON.stringify(theme));
  }
  for (const background of ["#00000000", "#ffffff80"]) assert.deepEqual(fills(palette({ background, foreground: "#000000", selection: "#123456" })), { you: "#123456", agent: background }, background);
});

test("fills tint the theme's surface when the theme's background is translucent and the surface is solid", () => {
  for (const background of ["#ffffff00", "#1c1c1e80"]) {
    const glass = fills(palette({ background, foreground: "#000000", surface: "#f0f0f0", selection: "#123456" }));
    assert.deepEqual(glass, fills(palette({ background: "#f0f0f0", foreground: "#000000" })), background);
    assert.notEqual(glass.agent, "#f0f0f0", `${background}: the agent bubble stands out from the surface it sits on`);
  }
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

test("follow pins at the end, keeps a pin while the content grows under it, and drops it once the reader moves the view up", () => {
  const area = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  const at = (y, view, content, pinned = true) => ({ pinned, y, view, content });
  assert.deepEqual(follow(at(100, 100, 500, false), area(400, 100, 500)), at(400, 100, 500));
  assert.deepEqual(follow(at(400, 100, 500), area(400, 100, 900)), at(400, 100, 900));
  assert.deepEqual(follow(at(400, 100, 900), area(500, 100, 900)), at(500, 100, 900));
  assert.deepEqual(follow(at(400, 100, 900), area(399, 100, 900)), at(399, 100, 900, false), "a move up with nothing resized is the reader's");
  assert.deepEqual(follow(at(400, 100, 900), area(399, 100, 900), true), at(399, 100, 900, false), "an end request cannot move the view up when nothing resized");
  assert.deepEqual(follow(at(400, 100, 900), area(300, 100, 960)), at(300, 100, 960, false), "a move up that no end request or shrink explains is the reader's, even as a row grows");
  assert.deepEqual(follow(at(200, 100, 900, false), area(300, 100, 900)), at(300, 100, 900, false));
  assert.deepEqual(follow(at(null, null, null), area(0, 100, 900)), at(0, 100, 900));
  assert.deepEqual(follow(at(400, 100, 500), area(300, 100, 400)), at(300, 100, 400));
  assert.deepEqual(follow(at(5, 100, 900, false), { offset() { throw new Error("released"); } }), at(null, null, null));
});

test("follow keeps the pin when the view moved up because of the layout, then a row grew before the next look", () => {
  const area = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  const at = (y, view, content, pinned = true) => ({ pinned, y, view, content });
  assert.deepEqual(follow(at(800, 100, 900), area(700, 100, 960), true), at(700, 100, 960), "an end request after rows above folded or left the window; a scrollbar drag is caught by the bar itself, not here");
  assert.deepEqual(follow(at(800, 100, 900), area(700, 160, 900)), at(700, 160, 900), "the viewport grew, so the view was held at the new end");
  assert.deepEqual(follow(at(800, 100, 900), area(700, 100, 840)), at(700, 100, 840), "the content shrank, so the view was held at the new end");
});

test("keyAction maps the panel's keys and leaves chords to Herdr", () => {
  const press = (key, modifiers = {}) => keyAction({ key, modifiers });
  assert.deepEqual(["down", "j", "up", "k", "pagedown", "pageup", "enter", "space", "right", "l", "left", "h", "end", "home", "g", "]", "[", "m", "v", "a", "tab", "i", "x", "p", "s", "c"].map((k) => press(k)),
    ["next", "next", "prev", "prev", "page-down", "page-up", "toggle", "toggle", "open", "open", "close", "close", "latest", "first", "first", "next-turn", "prev-turn", "more", "raw", "answer", "answer", "compose", "stop", "session", "send-now", "cancel-queued"]);
  assert.equal(press("g", { shift: true }), "latest");
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { function: true }, { shift: true }]) assert.equal(press("j", modifiers), null, JSON.stringify(modifiers));
  assert.equal(press("x", { platform: true }), null);
  assert.equal(press("s", { platform: true }), null, "Cmd+S stays Herdr's");
  assert.equal(press("q"), null);
  assert.equal(press("escape"), null);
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
  const big = [turn("p", [item("p", "prompt", "expanded"), item("b", "tool", "folded", { detail: "y".repeat(DETAIL_LIMIT + 1) }), item("s", "note")])];
  const open = new Map([["b", "open"], ["s", "open"]]);
  const list = rows(big, open);
  assert.equal(step(fresh({ selected: "b", open }), "more", list).open.get("b"), "all");
  assert.equal(step(fresh({ selected: "s", open }), "more", list).open.get("s"), "open");
  assert.equal(step(fresh({ selected: "b" }), "more", rows(big, new Map())).open.size, 0);
});

test("step grows the shown window when the selection moves above it", () => {
  const many = [turn("p", [item("p", "prompt", "expanded"), ...Array.from({ length: WINDOW + 20 }, (_, i) => item(`t${i}`, "note"))])];
  const list = rows(many, new Map());
  const top = list[windowStart(list.length, WINDOW)].key;
  const state = step(fresh({ selected: top }), "prev", list);
  assert.equal(state.shown, WINDOW * 2);
  assert.equal(step(fresh({ selected: list[list.length - 1].key }), "prev", list).shown, WINDOW);
  assert.equal(step(fresh({ selected: list[PAGE + 1].key, shown: WINDOW }), "first", list).shown, WINDOW);
});

test("step does nothing on an empty list or for an unknown action", () => {
  const start = fresh();
  assert.equal(step(start, "next", []), start);
  assert.equal(step(start, "unknown", rows(TURNS, new Map())), start);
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

test("iconOf gives a Bash tool row the shipped terminal icon on its own, in a fold and in a sub-agent, and every other tool the wrench", () => {
  const terminal = "mods/agent-chat/terminal.svg";
  const wrench = "mods/agent-chat/wrench.svg";
  assert.match(readFileSync(new URL(`../${terminal}`, import.meta.url), "utf8"), /^<svg [^>]*fill="none" stroke="currentColor"/);
  const tool = (id, name) => item(id, "tool", "folded", { name });
  const chat = [turn("p", [
    item("p", "prompt", "expanded"), tool("lone", "Bash"), item("r1", "reply", "expanded"),
    tool("fb", "Bash"), tool("fr", "Read"),
    item("ag", "agent", "folded", { name: "Agent", transcript: [tool("sb", "Bash"), tool("sg", "Grep")] }),
  ])];
  const list = rows(chat, new Map([["run-fb", "open"], ["ag", "open"]]));
  const icon = (key) => iconOf(list.find((row) => row.key === key).item);
  assert.deepEqual(["lone", "fb", "ag/sb"].map(icon), [terminal, terminal, terminal]);
  assert.deepEqual(["fr", "ag/sg"].map(icon), [wrench, wrench]);
  for (const name of ["Read", "Write", "Edit", "Grep", "Glob", "WebFetch", "Skill", "BashOutput", "bash", "tool", "", undefined]) assert.equal(iconOf(tool("t", name)), wrench, String(name));
  assert.equal(iconOf(item("p", "prompt", "expanded", { name: "Bash", output: { text: "ok" } })), null);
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

test("costText marks a cost as an estimate in dollars and cents, and shows nothing without a cost", () => {
  assert.deepEqual([0, 0.0049, 0.005, 0.04, 12.3, 99.994, 99.995, 1234.4].map(costText), ["<$0.01", "<$0.01", "≈$0.01", "≈$0.04", "≈$12.30", "≈$99.99", "≈$100", "≈$1234"]);
  for (const bad of [null, undefined, NaN, -0.5, "1"]) assert.equal(costText(bad), "", String(bad));
});

test("crewLine shows a dash for the cost of an agent with tokens but no rate yet, never $0.00, and no cost without tokens", () => {
  const now = 100_000;
  assert.equal(crewLine(crew("a", "running", 40_000, null, { tokens: 950, cost: 0.04 }), now).cost, "≈$0.04");
  assert.equal(crewLine(crew("a", "running", 40_000, null, { tokens: 950, cost: null }), now).cost, "–");
  assert.equal(crewLine(crew("a", "running", 40_000, null, { tokens: 950 }), now).cost, "–");
  assert.equal(crewLine(crew("a", "running", 40_000, null, { tokens: null, cost: 0.04 }), now).cost, "");
});

test("crewLine shows the run's spend beside the cost, with the same dash before a rate and nothing without tokens", () => {
  const now = 100_000;
  const line = (extra) => crewLine(crew("a", "running", 40_000, null, extra), now);
  assert.deepEqual([line({ tokens: 950, cost: 0.04, spent: 1.5 }).cost, line({ tokens: 950, cost: 0.04, spent: 1.5 }).spent], ["≈$0.04", "≈$1.50"]);
  assert.equal(line({ tokens: 950, cost: 0.04, spent: null }).spent, "–");
  assert.equal(line({ tokens: 950, cost: 0.04 }).spent, "–");
  assert.equal(line({ tokens: null, spent: 1.5 }).spent, "");
});

test("crewLine names the agent by its type, shows its step while running and its description after, and times to now or to its last write", () => {
  const now = 100_000;
  assert.deepEqual(crewLine(crew("a", "running", 40_000, 90_000, { doing: "Bash: Run it", tokens: 4200 }), now), { name: "worker", what: "Bash: Run it", tokens: "4k tokens", cost: "–", spent: "–", ran: "1m 00s", status: "running" });
  assert.deepEqual(crewLine(crew("a", "running", 40_000, 90_000), now).what, "a job");
  assert.deepEqual(crewLine(crew("a", "done", 40_000, 90_000, { doing: "Bash: Run it" }), now), { name: "worker", what: "a job", tokens: "", cost: "", spent: "", ran: "50s", status: "done" });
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
  assert.deepEqual(labelled(blocks, "Command"), { label: "Command", text: "git status --short", code: true, lang: "bash", type: "shell" });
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
  assert.deepEqual(labelled(edit, "Change"), { label: "Change", text: "- a\n- b\n+ c", code: true, type: "diff" });
  assert.deepEqual(pairsOf(edit), [["File", "/work/keys.json"], ["Replace all", "no"]]);
  assert.ok(!texts(edit).some((text) => text.includes("old_string")));
  const multi = detailView(call("MultiEdit", { file_path: "/work/a.js", edits: [{ old_string: "x", new_string: "y" }, { old_string: "p", new_string: "q", replace_all: true }] }));
  assert.deepEqual(multi.filter((block) => block.label?.startsWith("Change")).map((block) => [block.label, block.text, block.type]), [["Change 1", "- x\n+ y", "diff"], ["Change 2", "- p\n+ q", "diff"]]);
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
  assert.equal(cut.blocks[1].full, long, "a cut block keeps its whole text to copy");
  assert.equal(wide.blocks[0].full, "x".repeat(DETAIL_LIMIT + 7));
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
  const turns = [turn("p", [item("p", "prompt", "expanded"), tool, item("th", "note")])];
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
    for (const key of [...COLORS, "ok"]) assert.match(t[key], /^#[0-9a-fA-F]+$/, `${key} of ${JSON.stringify(theme)}`);
  }
});

test("palette keeps the theme's own colors, and takes success from the theme's green", () => {
  const theme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i).padStart(6, "0")}`]));
  assert.deepEqual(palette({ ...theme, ansi2: "#00ff00" }), { ...theme, ok: "#00ff00" });
  assert.equal(palette(theme).ok, theme.foreground, "a theme with no green gives success the ink color");
});

test("palette paints the theme's surface for the background when the theme's background is translucent, so no paper or ink drawn in it is see-through", () => {
  const theme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i).padStart(6, "0")}`]));
  for (const background of ["#ffffff00", "#1c1c1e00", "#0a0b0c80", "#0A0B0CFE"]) {
    assert.deepEqual(palette({ ...theme, background }), { ...theme, background: theme.surface, ok: theme.foreground }, background);
    const bare = palette({ background, foreground: "#000000", surface: "#f0f0f0" });
    for (const key of ["background", "raised", "selection", "selected", "hover", "border"]) assert.equal(bare[key], "#f0f0f0", `${background}: ${key} falls back to the surface`);
  }
});

test("palette keeps an opaque or unparsed theme background as it is, and keeps a translucent one when the theme has no surface", () => {
  for (const background of ["#0a0b0c", "#0a0b0cff", "#0A0B0CFF", "#abc"]) {
    const t = palette({ background, foreground: "#000000", surface: "#f0f0f0" });
    assert.deepEqual([t.background, t.raised, t.hover], [background, background, background], background);
  }
  assert.equal(palette({ background: "#ffffff00", foreground: "#000000" }).background, "#ffffff00");
  assert.equal(palette({ foreground: "#000000", surface: "#f0f0f0" }).background, "#00000000", "a theme with no background keeps the clear default");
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

test("a streaming Bash result shows its newest lines, or its newest characters, and all shows the whole output", () => {
  const output = Array.from({ length: 30 }, (_, i) => `out ${i}`).join("\n");
  const running = { ...call("Bash", { command: "make" }, output), status: "running", streaming: true };
  const cut = bounded(detailView(running));
  const shown = cut.blocks.find((block) => block.label === "Output").text.split("\n");
  assert.deepEqual(shown, Array.from({ length: RESULT_LINES }, (_, i) => `out ${30 - RESULT_LINES + i}`));
  assert.equal(cut.more, output.length - shown.join("\n").length);
  assert.equal(cut.blocks.find((block) => block.label === "Output").full, output, "the newest lines shown still copy as the whole output");
  assert.equal(bounded(detailView(running), true).blocks.find((block) => block.label === "Output").text, output);
  const line = `${"z".repeat(RESULT_LIMIT * 2)}end`;
  const wide = bounded(detailView({ ...running, result: line })).blocks.find((block) => block.label === "Output").text;
  assert.deepEqual([wide.length, wide.endsWith("end")], [RESULT_LIMIT, true]);
  const short = "one\ntwo\n";
  assert.equal(bounded(detailView({ ...running, result: short })).blocks.find((block) => block.label === "Output").text, short);
  assert.deepEqual(bounded(detailView({ ...running, streaming: false })).blocks.find((block) => block.label === "Output").text.split("\n").slice(0, 2), ["out 0", "out 1"]);
});

test("a streaming result that starts with a line break keeps every line when it fits", () => {
  for (const text of ["\n", "\nabc"]) {
    const block = { label: "Output", text, result: true, newest: true, code: true };
    assert.deepEqual(bounded([block]), { blocks: [block], more: 0 }, JSON.stringify(text));
  }
  assert.equal(bounded(detailView({ ...call("Bash", { command: "make" }, "\nabc"), status: "running", streaming: true })).blocks.at(-1).text, "\nabc");
});

const tooled = (id, name, extra = {}) => item(id, "tool", "folded", { name, status: "done", ...extra });
const RUN = [turn("p", [
  item("p", "prompt", "expanded"),
  tooled("a", "Bash"), item("t", "thinking"), tooled("b", "Read"),
  item("r", "reply", "expanded"),
  tooled("c", "Bash"),
  item("q", "question", "expanded"),
  tooled("d", "Grep"), tooled("e", "Glob"),
  item("x", "error", "expanded"),
  tooled("f", "Edit"), item("ag", "agent"), tooled("g", "Write"), item("n", "note"), tooled("h", "Bash"),
])];

test("rows folds each run of two or more tool calls and thinking into one entry, and every other item stays its own row", () => {
  const list = rows(RUN, new Map());
  assert.deepEqual(keys(list), ["p", "run-a", "r", "c", "q", "run-d", "x", "f", "ag", "g", "n", "h"]);
  assert.deepEqual(list.filter((row) => row.item.kind === "run").map((row) => [row.depth, row.open, row.item.items.map((one) => one.id)]), [[0, false, ["a", "t", "b"]], [0, false, ["d", "e"]]]);
  assert.equal(list[1].item.display, "folded");
});

test("an open run lists each of its calls as its own row, keyed by the call alone, which opens on its own", () => {
  const open = new Map([["run-a", "open"], ["b", "open"]]);
  const list = rows(RUN, open);
  assert.deepEqual(keys(list).slice(0, 6), ["p", "run-a", "a", "t", "b", "r"]);
  assert.deepEqual(list.slice(2, 5).map((row) => [row.depth, row.open, row.item.id]), [[1, false, "a"], [1, false, "t"], [1, true, "b"]]);
  assert.equal(step(fresh({ selected: "run-a", open }), "open", list).selected, "a");
  assert.equal(step(fresh({ selected: "t", open }), "close", list).selected, "run-a");
});

test("a run is marked running while any call runs, failed when a call failed and none runs, and done otherwise", () => {
  const of = (...calls) => rows([turn("p", [item("p", "prompt", "expanded"), ...calls])], new Map())[1].item;
  assert.equal(of(tooled("a", "Bash", { status: "error" }), tooled("b", "Bash", { status: "running" })).status, "running");
  assert.equal(of(tooled("a", "Bash", { status: "error" }), tooled("b", "Bash")).status, "error");
  assert.equal(of(tooled("a", "Bash"), item("t", "thinking")).status, "done");
});

test("while the session works, the run that ends the newest turn shows open, until it ends or the person closes it", () => {
  const tail = [turn("p", [item("p", "prompt", "expanded"), tooled("a", "Bash"), tooled("b", "Read")])];
  const runOf = (turns, open = new Map(), live = true) => rows(turns, open, live).find((row) => row.item.kind === "run");
  assert.equal(runOf(tail).open, true);
  assert.deepEqual(keys(rows(tail, new Map(), true)), ["p", "run-a", "a", "b"]);
  assert.equal(runOf(tail, new Map(), false).open, false);
  assert.equal(runOf([turn("p", [...tail[0].items, item("r", "reply", "expanded")])]).open, false, "a reply ends the run");
  assert.equal(runOf([...tail, turn("o", [item("o", "prompt", "expanded", { pending: { state: "sending" } })])]).open, true, "a prompt still sending does not end it");
  assert.equal(runOf([...tail, turn("p2", [item("p2", "prompt", "expanded")])]).open, false, "a newer turn ends it");
  assert.equal(runOf(tail, new Map([["run-a", "closed"]])).open, false);
  const list = rows(tail, new Map(), true);
  const closed = step(fresh({ selected: "run-a" }), "toggle", list);
  assert.deepEqual([...closed.open], [["run-a", "closed"]]);
  assert.equal(runOf(tail, closed.open).open, false);
  const reopened = step({ ...closed, selected: "run-a" }, "toggle", rows(tail, closed.open, true));
  assert.deepEqual([...reopened.open], [["run-a", "open"]]);
  assert.deepEqual([...step(fresh({ selected: "b" }), "close", list).open], [], "closing a call inside the run moves to the run and closes nothing");
  assert.deepEqual([...step(fresh({ selected: "run-a" }), "close", list).open], [["run-a", "closed"]]);
});

test("an open Skill call shows the skill's loaded text after its result", () => {
  const skill = { kind: "tool", name: "Skill", status: "done", input: { skill: "probe" }, result: "Launching skill: probe", loaded: "Probe body." };
  const blocks = detailView(skill);
  assert.equal(blocks.at(-1).text, "Probe body.");
  assert.equal(blocks.at(-1).markdown, true);
  assert.ok(blocks.findIndex((block) => block.result) < blocks.length - 1);
  assert.ok(!detailView({ ...skill, loaded: undefined }).some((block) => block.text === "Probe body."));
});

test("a call keeps its open, show-all and raw marks when a second call joins it into a run", () => {
  const lone = [turn("p", [item("p", "prompt", "expanded"), tooled("a", "Bash", { input: { command: "ls" }, result: "x" })])];
  const joined = [turn("p", [...lone[0].items, tooled("b", "Read")])];
  for (const mark of ["open", "all"]) {
    const open = new Map([["a", mark]]);
    assert.deepEqual(rows(lone, open).map((row) => [row.key, row.open, row.all]).at(-1), ["a", true, mark === "all"]);
    const child = rows(joined, open, true).find((row) => row.item.id === "a" && row.depth === 1);
    assert.deepEqual([child.key, child.open, child.all], ["a", true, mark === "all"], mark);
  }
  const raw = step(fresh({ selected: "a", open: new Map([["a", "open"]]) }), "raw", rows(lone, new Map([["a", "open"]])));
  const inRun = rows(joined, raw.open, true);
  assert.ok(raw.raw.has(inRun.find((row) => row.item.id === "a" && row.depth === 1).key));
});

test("a call inside a run that folds shut points the selection at the run, and close from a call selects its run", () => {
  const tail = [turn("p", [item("p", "prompt", "expanded"), tooled("a", "Bash"), tooled("b", "Read")])];
  const shut = rows(tail, new Map());
  assert.equal(indexOf(shut, "b"), 1);
  assert.equal(indexOf(shut, "gone"), -1);
  assert.equal(step(fresh({ selected: "b" }), "next", shut).selected, "run-a");
});

test("callState gives each tool, agent and message call its status, with the run time from its result once it ended", () => {
  for (const kind of ["tool", "agent", "message"]) {
    assert.deepEqual(callState({ kind, status: "done", took: 1500 }), { status: "done", ms: 1500 }, kind);
    assert.deepEqual(callState({ kind, status: "error", took: 0 }), { status: "error", ms: 0 }, kind);
  }
});

test("callState shows no run time for an ended call whose timing is unknown or broken", () => {
  for (const took of [undefined, null, -1, Number.NaN, Infinity, "1500"]) assert.deepEqual(callState({ kind: "tool", status: "done", took }), { status: "done", ms: null }, String(took));
});

test("a running call counts its time from its start only when given the time now, and never shows less than nothing", () => {
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  const item = { kind: "tool", status: "running", timestamp: "2026-01-01T00:00:00.000Z" };
  assert.deepEqual(callState(item, start + 4200), { status: "running", ms: 4200 });
  assert.deepEqual(callState(item, start - 900), { status: "running", ms: 0 });
  assert.deepEqual(callState(item), { status: "running", ms: null });
  assert.deepEqual(callState({ ...item, timestamp: null }, start), { status: "running", ms: null });
});

test("callState leaves out thinking, runs, prompts, questions, hooks and calls of no known status", () => {
  for (const item of [{ kind: "thinking", status: "done" }, { kind: "run", status: "error" }, { kind: "prompt" }, { kind: "question", status: "answered" }, { kind: "hook" }, { kind: "tool" }, { kind: "tool", status: "unknown" }, null]) {
    assert.equal(callState(item, 0), null, JSON.stringify(item));
  }
});

test("ranState reads a ! line's outcome only when it has an ended status", () => {
  assert.deepEqual(ranState({ text: "", error: "", status: "error", code: 2, took: 30 }), { status: "error", ms: 30, code: 2 });
  assert.deepEqual(ranState({ text: "", error: "", status: "done" }), { status: "done", ms: null, code: null });
  for (const output of [{ text: "a", error: "" }, { status: "running" }, null, undefined]) assert.equal(ranState(output), null, JSON.stringify(output));
});

test("tookText writes a known run time and nothing for an unknown one", () => {
  for (const ms of [0, 999, 1000, 59999, 60000, 3600000]) assert.notEqual(tookText(ms), "", String(ms));
  for (const ms of [null, undefined, Number.NaN]) assert.equal(tookText(ms), "");
});

test("failureOf gives a failed call the start of its error output, bounded, and nothing for any other row", () => {
  const short = failureOf({ kind: "tool", status: "error", result: "\nExit code 1\nboom\n" });
  assert.deepEqual(short, { text: "Exit code 1\nboom", more: false });
  const long = failureOf({ kind: "tool", status: "error", result: Array.from({ length: 50 }, (_, n) => `line ${n}`).join("\n") });
  assert.ok(long.text.startsWith("line 0\n"));
  assert.ok(long.text.split("\n").length <= FAILURE_LINES && long.more);
  const wide = failureOf({ kind: "agent", status: "error", result: "x".repeat(FAILURE_LIMIT * 3) });
  assert.ok(wide.text.length <= FAILURE_LIMIT && wide.more);
  for (const item of [{ kind: "tool", status: "done", result: "ok" }, { kind: "tool", status: "error", result: "  " }, { kind: "tool", status: "error", result: null }, { kind: "thinking", status: "error", result: "x" }, { kind: "run", status: "error" }]) {
    assert.equal(failureOf(item), null, JSON.stringify(item));
  }
});

test("literal escapes every ASCII punctuation mark, so no Markdown, HTML or entity in the text takes effect", () => {
  const marks = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  assert.equal(literal(marks), [...marks].map((c) => `\\${c}`).join(""));
  assert.equal(literal("a *b* <i>c</i> &amp; é 9"), "a \\*b\\* \\<i\\>c\\<\\/i\\> \\&amp\\; é 9");
  assert.equal(literal("# h\n- x\n1. y\n> q\n```\n---"), "\\# h\\\n\\- x\\\n1\\. y\\\n\\> q\\\n\\`\\`\\`\\\n\\-\\-\\-");
});

test("literal keeps every line as its own hard-broken line, repeated, leading, trailing and whitespace-only lines included", () => {
  assert.equal(literal("one\ntwo"), "one\\\ntwo");
  assert.equal(literal("one\r\ntwo\rthree"), "one\\\ntwo\\\nthree");
  assert.equal(literal("one\n\n\n\ntwo"), "one\\\n\\\n\\\n\\\ntwo");
  assert.equal(literal("\n\nmid"), "\\\n\\\nmid");
  assert.equal(literal("mid\n\n\n"), "mid\\\n\\\n&#32;");
  assert.equal(literal("one\n  \t \nthree"), "one\\\n&#32;&#32;&#9;&#32;\\\nthree");
  assert.equal(literal("\n"), "&#32;");
});

test("literal treats a final line break as the end of the last line, not a line of its own", () => {
  assert.equal(literal("done\n"), "done");
  assert.equal(literal("done\r\n"), "done");
});

test("literal keeps leading, inner and trailing spaces and tabs, so a command of four spaces copies as it will run", () => {
  assert.equal(literal("    "), "&#32;&#32;&#32;&#32;");
  assert.equal(literal("    four\n\tone tab\n  a  b\tc"), "&#32;&#32;&#32;&#32;four\\\n&#9;one tab\\\n&#32;&#32;a  b\tc");
  assert.equal(literal("trail  \ntab\t\t"), "trail&#32;&#32;\\\ntab&#9;&#9;");
  assert.equal(literal("last line  "), "last line&#32;&#32;");
});

test("literal shows a line that ends in a backslash or in spaces as typed, and keeps the break after it", () => {
  assert.equal(literal("end\\\nnext"), "end\\\\\\\nnext");
  assert.equal(literal("end\\"), "end\\\\");
  assert.equal(literal("two  \nnext"), "two&#32;&#32;\\\nnext");
});

test("literal gives nothing for empty or non-text input", () => {
  for (const value of ["", null, undefined, 3, {}]) assert.equal(literal(value), "", JSON.stringify(value));
});

test("literalLines keeps every line as its own hard-broken line, blank and whitespace-only ones included, with each line escaped as literal escapes it", () => {
  assert.equal(literalLines(["a *b*", "", "  c", "\t", "    "]), `${literal("a *b*")}\\\n\\\n${literal("  c")}\\\n&#9;\\\n&#32;&#32;&#32;&#32;`);
  assert.equal(literalLines(["", "y"]), "\\\ny");
  assert.equal(literalLines(["x", ""]), "x\\\n&#32;");
  assert.equal(literalLines(["only"]), "only");
  assert.equal(literalLines([]), "");
  for (const value of [null, undefined, "text", 3]) assert.equal(literalLines(value), "", JSON.stringify(value));
});
