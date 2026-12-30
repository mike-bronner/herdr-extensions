import { test } from "node:test";
import assert from "node:assert/strict";
import { gitFacts, linkable, panelKey, plain, prLink, prOf, sessionFacts, statFacts, upstreamOf, webLink } from "../mods/agent-chat/session.js";

const keys = (facts) => facts.map((fact) => fact.key);

test("sessionFacts lists the folder, branch, model, mode and session id with their values, and leaves out a blank or missing one", () => {
  const chat = { folder: "/work/demo", branch: "main", model: "Opus", mode: "Plan", session: "id-1", machine: null };
  const facts = sessionFacts(chat);
  assert.deepEqual(keys(facts), ["folder", "branch", "model", "mode", "session"]);
  assert.deepEqual(facts.map((fact) => fact.value), ["/work/demo", "main", "Opus", "Plan", "id-1"]);
  assert.deepEqual(keys(sessionFacts({ ...chat, branch: null, model: "  ", session: undefined })), ["folder", "mode"]);
  assert.deepEqual(keys(sessionFacts({ ...chat, branch: 7 })), ["folder", "model", "mode", "session"]);
  assert.deepEqual(sessionFacts(null), []);
});

test("only a local session's absolute folder is a link", () => {
  const link = (chat) => sessionFacts(chat).filter((fact) => fact.link).map((fact) => fact.key);
  assert.deepEqual(link({ folder: "/work/demo", branch: "/work/demo", machine: null }), ["folder"]);
  assert.deepEqual(link({ folder: "/work/demo", machine: "vps" }), []);
  assert.deepEqual(link({ folder: "work/demo", machine: null }), []);
  assert.deepEqual(link({ folder: "/work/a\nb", machine: null }), []);
  assert.equal(linkable("/work/demo", undefined), true);
});

test("panelKey closes on Esc or p, opens the folder on Enter or Space, the pull request on o, and leaves chords and other keys alone", () => {
  const press = (key, modifiers = {}) => panelKey({ key, modifiers });
  assert.deepEqual(["escape", "p", "enter", "space", "o"].map((key) => press(key)), ["close", "close", "open", "open", "pr"]);
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { function: true }, { shift: true }]) assert.equal(press("escape", modifiers), null, JSON.stringify(modifiers));
  assert.equal(press("j"), null);
  assert.equal(panelKey(null), null);
});

const PR = { status: "found", number: 42, title: "Show the session panel", state: "OPEN", author: "octocat", comments: 3, url: "https://github.com/acme/repo/pull/42" };
const UPSTREAM = { name: "origin/main", ahead: 2, behind: 1 };
const gitOf = (chat) => Object.fromEntries(gitFacts(chat).map((fact) => [fact.key, fact]));

test("gitFacts gives a remote chat's machine, the upstream with its counts, and a found pull request with every field", () => {
  const git = gitOf({ machine: "vps", hostName: "vps.example", upstream: UPSTREAM, pr: PR });
  assert.deepEqual(gitFacts({ machine: "vps", hostName: "vps.example", upstream: UPSTREAM, pr: PR }).map((fact) => fact.key), ["machine", "upstream", "pr"]);
  assert.equal(git.machine.value, "vps.example");
  assert.deepEqual([git.upstream.name, git.upstream.ahead, git.upstream.behind], ["origin/main", 2, 1]);
  assert.deepEqual([git.pr.number, git.pr.state, git.pr.title, git.pr.author, git.pr.comments, git.pr.url], [42, "OPEN", PR.title, "octocat", 3, PR.url]);
  for (const state of ["CLOSED", "MERGED"]) assert.equal(prOf({ ...PR, state }).state, state);
});

test("a local chat's machine is left out, because the machine row is for a remote chat", () => {
  assert.equal(gitOf({ machine: null, hostName: "studio.local" }).machine, undefined);
});

test("an older host with no machine, upstream or pr, or null values, gives no git rows", () => {
  assert.deepEqual(gitFacts({ machine: "vps" }), []);
  assert.deepEqual(gitFacts({ machine: "vps", hostName: null, upstream: null, pr: null }), []);
  assert.deepEqual(gitFacts(null), []);
  assert.deepEqual(gitFacts(undefined), []);
});

test("a pr that is none, unavailable or malformed gives no pull request row", () => {
  for (const pr of [{ status: "none" }, { status: "unavailable" }, "unavailable", { ...PR, status: "open" }, { ...PR, number: 0 }, { ...PR, number: "42" }, { ...PR, number: 1.5 }, [PR]]) assert.equal(prOf(pr), null, JSON.stringify(pr));
});

test("a pull request field that is missing, null or invalid is left out, and the rest still shows", () => {
  const pr = prOf({ status: "found", number: 7, title: null, state: "DRAFT", author: 5, comments: -1, url: null });
  assert.deepEqual(pr, { number: 7, state: null, title: null, author: null, comments: null, url: null });
  assert.deepEqual(prOf({ status: "found", number: 7 }), { number: 7, state: null, title: null, author: null, comments: null, url: null });
});

test("an upstream with no name or counts that are not whole numbers of zero or more gives no upstream row", () => {
  for (const upstream of [{ ...UPSTREAM, name: "" }, { ...UPSTREAM, name: null }, { ...UPSTREAM, ahead: -1 }, { ...UPSTREAM, behind: 1.5 }, { name: "origin/main" }, "origin/main"]) assert.equal(upstreamOf(upstream), null, JSON.stringify(upstream));
  assert.deepEqual(upstreamOf({ ...UPSTREAM, ahead: 0, behind: 0 }), { name: "origin/main", ahead: 0, behind: 0 });
});

test("only an https link of printable ASCII can be opened", () => {
  assert.equal(prLink(PR.url), true);
  for (const url of ["http://github.com/a/b/pull/1", "file:///etc/passwd", "javascript:alert(1)", "https://", "https://github.com/a b", "https://github.com/a\u202eb", "https://g\u00edthub.com/a", " https://github.com/a", "-a https://x", null, 42]) assert.equal(prLink(url), false, String(url));
  assert.equal(prOf({ ...PR, url: "http://github.com/acme/repo/pull/42" }).url, null);
  assert.equal(prOf({ ...PR, url: "http://github.com/acme/repo/pull/42" }).title, PR.title, "the title still shows, as text");
});

test("a message link opens only as an http or https address with a host, given back as it came", () => {
  for (const url of ["http://example.com", "https://example.com/a?b=1#c", "HTTPS://Example.com:8443/x", "http://127.0.0.1:8080/", "https://xn--bcher-kva.example/%E2%80%AE"]) assert.equal(webLink(url), url, url);
  for (const url of ["file:///etc/passwd", "mailto:a@b.test", "javascript:alert(1)", "data:text/html,x", "vscode://file/x", "ftp://example.com", "/abs/path", "relative/path", "#top", "", "https://", "http://", "http://[::1", "https://exa mple.com", "https://example.com\t", " https://example.com", "https://example.com/\u0000", "https://example.com/\u0085", "https://example.com/\u2028", "https://example.com/\u202eb", "https://example.com/\u2066", "-a https://example.com", "https:example.com", "http:/example.com", "https:\\\\example.com", "ftp://example.com/?u=http://x", "vscode://file/x?u=https://x", null, undefined, 42, {}, ["https://example.com"]]) assert.equal(webLink(url), null, JSON.stringify(url));
});

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, at) => String.fromCodePoint(from + at));
const UNSAFE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029\n\r]/;
const keepsOrder = (text, ...parts) => parts.every((part, at) => text.indexOf(part) >= 0 && (at === 0 || text.indexOf(part) > text.indexOf(parts[at - 1])));

function assertSafe(chars) {
  for (const char of chars) {
    const hex = char.codePointAt(0).toString(16);
    const pr = prOf({ ...PR, title: `fix${char}user${char}admin`, author: `evil${char}name` });
    for (const text of [pr.title, pr.author]) assert.ok(!UNSAFE.test(text), `U+${hex} is gone from ${JSON.stringify(text)}`);
    assert.ok(keepsOrder(pr.title, "fix", "user", "admin"), `U+${hex} keeps the title's text in order`);
    assert.ok(keepsOrder(pr.author, "evil", "name"), `U+${hex} keeps the author's text in order`);
  }
}

test("bidi embedding and override characters U+202A to U+202E in a pull request's title or author cannot reorder its text", () => {
  assertSafe(range(0x202a, 0x202e));
});

test("bidi isolate characters U+2066 to U+2069 in a pull request's title or author cannot reorder its text", () => {
  assertSafe(range(0x2066, 0x2069));
});

test("bidi marks U+200E, U+200F and U+061C in a pull request's title or author are removed", () => {
  assertSafe(["\u200e", "\u200f", "\u061c"]);
});

test("the line separator U+2028 in a pull request's title or author cannot split its text", () => {
  assertSafe(["\u2028"]);
  assert.equal(prOf({ ...PR, title: "a\u2028b" }).title.split(/\s/).length, 2, "the separator still parts the words");
});

test("the paragraph separator U+2029 in a pull request's title or author cannot split its text", () => {
  assertSafe(["\u2029"]);
});

test("a title made only of bidi controls or separators counts as no title", () => {
  assert.equal(prOf({ ...PR, title: "\u202e\u2066\u2028" }).title, null);
  assert.equal(plain(42), "");
});

test("the upstream name and the machine pass the same bidi cleanup", () => {
  const git = gitOf({ machine: "vps", hostName: "vps\u202e.example", upstream: { ...UPSTREAM, name: "origin/\u2067main" } });
  assert.ok(!UNSAFE.test(git.machine.value) && !UNSAFE.test(git.upstream.name));
});

test("every session fact passes the bidi cleanup, and the folder stays a link", () => {
  const chars = [...range(0x202a, 0x202e), ...range(0x2066, 0x2069), "\u200e", "\u200f", "\u061c", "\u2028", "\u2029"];
  for (const char of chars) {
    const hex = char.codePointAt(0).toString(16);
    const facts = sessionFacts({ folder: `/work/a${char}b`, branch: `feat/${char}main`, model: `Opus${char}`, mode: `Plan${char}x`, session: "id-1", machine: null });
    assert.deepEqual(keys(facts), ["folder", "branch", "model", "mode", "session"], `U+${hex}`);
    for (const fact of facts) assert.ok(!UNSAFE.test(fact.value), `U+${hex} is gone from ${fact.key}`);
    assert.equal(facts[0].link, true, `U+${hex} keeps the folder a link`);
  }
  assert.deepEqual(keys(sessionFacts({ folder: "/work", branch: "\u202e\u2066", machine: null })), ["folder"], "a branch of only bidi controls is left out");
});

const statKeys = (facts) => facts.map((fact) => fact.key);

test("statFacts lists the tokens of each model, the estimated cost and the run time", () => {
  const facts = statFacts({ stats: { models: [{ model: "claude-opus-5-5", tokens: 9000 }, { model: "claude-haiku-5-5", tokens: 100 }], cost: 1.5 }, started: 1000, stopped: null, now: 61000 });
  assert.deepEqual(statKeys(facts), ["model", "model", "cost", "ran"]);
  assert.deepEqual(facts.filter((fact) => fact.key === "model").map((fact) => [fact.label, fact.tokens]), [["claude-opus-5-5", 9000], ["claude-haiku-5-5", 100]]);
  assert.equal(facts.find((fact) => fact.key === "cost").cost, 1.5);
  assert.equal(facts.find((fact) => fact.key === "ran").ms, 60000);
});

test("the run time stops at the end of the run, and never runs backwards", () => {
  assert.equal(statFacts({ stats: null, started: 1000, stopped: 4000, now: 99000 }).find((fact) => fact.key === "ran").ms, 3000);
  assert.equal(statFacts({ stats: null, started: 5000, stopped: null, now: 1000 }).find((fact) => fact.key === "ran").ms, 0);
});

test("a host with no spend, no rate or no start time leaves those stats out", () => {
  assert.deepEqual(statFacts({ stats: null, started: null, stopped: null, now: 1 }), []);
  assert.deepEqual(statFacts({ stats: { models: [], cost: null }, started: undefined, now: 1 }), []);
  assert.deepEqual(statKeys(statFacts({ stats: { models: [{ model: "m", tokens: 5 }], cost: null }, started: null, now: 1 })), ["model"]);
  assert.deepEqual(statFacts({ stats: { models: [{ model: "", tokens: 5 }, { model: "m", tokens: 0 }, { model: "n", tokens: null }], cost: -1 }, started: 0, now: 1 }), []);
});
