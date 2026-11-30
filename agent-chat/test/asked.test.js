import { test } from "node:test";
import assert from "node:assert/strict";
import { filesOf, outcomeOf, pathsOf, picksOf, replyOf } from "../mods/agent-chat/asked.js";

const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";

const FINDINGS = {
  question: "Which of the remaining findings should Watson fix in PR #15 now? The rest become follow-up issues.",
  header: "Fix now",
  multiSelect: true,
  options: [
    { label: "One shared BetaCode class", description: "Merge the two decoders." },
    { label: "Importer structure", description: "Split the importer by stage." },
    { label: "Config, labels and docs", description: "Move labels into config and update the docs." },
    { label: "Test support cleanup", description: "Drop the unused helpers." },
  ],
};
const WORKTREE = {
  question: "Should Watson do the issue #27 fix in the current worktree fix-nrsvue-prose?",
  header: "Worktree",
  multiSelect: false,
  options: [
    { label: "Use fix-nrsvue-prose (Recommended)", description: "It is clean, with nothing beyond main." },
    { label: "New worktree", description: "Start from main." },
  ],
};
const PROCEED = {
  question: "The findings comment is waiting on four read-only production reads. How do you want to proceed?",
  header: "Next step",
  multiSelect: false,
  options: [{ label: "Post now", description: "Post without the reads." }, { label: "Wait", description: "Wait for the reads." }],
};

const item = (questions, extra) => ({ kind: "question", status: "answered", questions, answers: null, result: null, ...extra });

test("a single-select pick is a pick, with no own text and no files", () => {
  const reply = replyOf(item([WORKTREE], { answers: { [WORKTREE.question]: "Use fix-nrsvue-prose (Recommended)" } }), 0);
  assert.deepEqual(reply, { picks: ["Use fix-nrsvue-prose (Recommended)"], own: "", files: [], note: "", preview: "" });
});

test("a single-select answer that is no label is the user's own text", () => {
  const reply = replyOf(item([PROCEED], { answers: { [PROCEED.question]: "dont you need to show me the commands?" } }), 0);
  assert.deepEqual([reply.picks, reply.own], [[], "dont you need to show me the commands?"]);
});

test("multi-select picks split on labels, so a label that holds a comma stays one pick and own text after them stays whole", () => {
  const answer = "One shared BetaCode class, Importer structure, \"Config, labels and docs\", Test support cleanup, work with the bible-models session to get the updates added there in a new PR";
  assert.deepEqual(picksOf(FINDINGS, answer), {
    picks: ["One shared BetaCode class", "Importer structure", "Config, labels and docs", "Test support cleanup"],
    own: "work with the bible-models session to get the updates added there in a new PR",
  });
  assert.deepEqual(picksOf(FINDINGS, "\"Config, labels and docs\""), { picks: ["Config, labels and docs"], own: "" });
  assert.deepEqual(picksOf(FINDINGS, "Importer structure, Importer structure"), { picks: ["Importer structure"], own: "Importer structure" });
  assert.deepEqual(picksOf(FINDINGS, "none of these"), { picks: [], own: "none of these" });
});

const any = () => true;

test("attached paths after the answer text become files, quoted or not, and leave the text", () => {
  assert.deepEqual(filesOf("fix the spacing /Users/mike/Desktop/shot.png \"/Users/mike/Desktop/Screen Shot 2.png\"", any), {
    rest: "fix the spacing",
    files: ["/Users/mike/Desktop/shot.png", "/Users/mike/Desktop/Screen Shot 2.png"],
  });
  assert.deepEqual(filesOf("\"/tmp/a \\\"b\\\".txt\"", any), { rest: "", files: ["/tmp/a \"b\".txt"] });
});

test("a trailing path counts as attached only when it is a file that exists, and the text stays whole otherwise", () => {
  assert.deepEqual(filesOf("edit /etc/hosts.conf"), { rest: "edit /etc/hosts.conf", files: [] });
  const real = (path) => path === "/Users/mike/Desktop/shot.png";
  assert.deepEqual(filesOf("compare /Users/mike/Desktop/old.png /Users/mike/Desktop/shot.png", real), { rest: "compare /Users/mike/Desktop/old.png", files: ["/Users/mike/Desktop/shot.png"] });
});

test("a reply takes as attachments only the paths the transcript read found, and pathsOf lists every candidate", () => {
  const asked = item([WORKTREE, FINDINGS], { answers: { [WORKTREE.question]: "edit /etc/hosts.conf", [FINDINGS.question]: "Importer structure, /Users/mike/Desktop/plan.pdf" } });
  assert.deepEqual(pathsOf(asked), ["/etc/hosts.conf", "/Users/mike/Desktop/plan.pdf"]);
  assert.deepEqual([replyOf(asked, 0).own, replyOf(asked, 0).files, replyOf(asked, 1).own, replyOf(asked, 1).files], ["edit /etc/hosts.conf", [], "/Users/mike/Desktop/plan.pdf", []]);
  asked.attached = ["/Users/mike/Desktop/plan.pdf"];
  const reply = replyOf(asked, 1);
  assert.deepEqual([reply.picks, reply.own, reply.files], [["Importer structure"], "", ["/Users/mike/Desktop/plan.pdf"]]);
  assert.deepEqual(replyOf(asked, 0).files, []);
});

test("a notes-only answer has no answer text, only its note", () => {
  const annotations = { [PROCEED.question]: { notes: "it is connected again" } };
  const reply = replyOf(item([PROCEED], { answers: { [PROCEED.question]: "(notes only)" }, annotations }), 0);
  assert.deepEqual(reply, { picks: [], own: "", files: [], note: "it is connected again", preview: "" });
});

test("own text that Claude Code quoted for its comma loses one pair of quotes and its escapes", () => {
  const STALL = { question: "Which follow-ups go into this PR?", header: "Follow-ups", multiSelect: true, options: [{ label: "Holmes stall hook", description: "" }, { label: "Flaky scan-run-logs test", description: "" }] };
  const answer = "Holmes stall hook, Flaky scan-run-logs test, \"also update sherlock to ask for changes in the same PR if bugs, security, or integrity problems are discovered,\"";
  assert.deepEqual(picksOf(STALL, answer), {
    picks: ["Holmes stall hook", "Flaky scan-run-logs test"],
    own: "also update sherlock to ask for changes in the same PR if bugs, security, or integrity problems are discovered,",
  });
  assert.deepEqual(picksOf(STALL, "\"say \\\"no\\\", then stop\""), { picks: [], own: "say \"no\", then stop" });
});

test("a label that ends in a path is still one pick", () => {
  const q = { ...WORKTREE, options: [{ label: "Edit /etc/hosts.conf", description: "" }] };
  assert.deepEqual(replyOf(item([q], { answers: { [q.question]: "Edit /etc/hosts.conf" } }), 0).picks, ["Edit /etc/hosts.conf"]);
});

test("a note and the selected preview come from the question's annotation", () => {
  const annotations = { [WORKTREE.question]: { preview: "branch fix-nrsvue-prose\nclean", notes: "  why do we need a new worktree?  " } };
  const reply = replyOf(item([WORKTREE], { answers: { [WORKTREE.question]: "New worktree" }, annotations }), 0);
  assert.deepEqual([reply.note, reply.preview], ["why do we need a new worktree?", "branch fix-nrsvue-prose\nclean"]);
});

test("a question with no answer of its own has no reply, also when its text names an object property", () => {
  const two = item([FINDINGS, WORKTREE], { answers: { [FINDINGS.question]: "Importer structure" } });
  assert.equal(replyOf(two, 1), null);
  const proto = { question: "toString", header: "", multiSelect: false, options: [{ label: "A", description: "" }] };
  assert.equal(replyOf(item([proto], { answers: {}, annotations: {} }), 0), null);
  assert.equal(replyOf(item([proto], { answers: null }), 0), null);
  assert.equal(replyOf(item([WORKTREE], { answers: { [WORKTREE.question]: "  " } }), 0), null);
});

test("an answered question reads Answered, and an open one points to the terminal with no no-answer text", () => {
  assert.deepEqual(outcomeOf(item([WORKTREE], { answers: {}, result: "Your questions have been answered." })), { label: "Answered", why: "", none: "No answer" });
  assert.deepEqual(outcomeOf(item([WORKTREE], { status: "open" })), { label: "Answer in the terminal", why: "", none: "" });
});

test("an answered question with no answers recorded keeps the result text as its reason", () => {
  assert.deepEqual(outcomeOf(item([WORKTREE], { result: " Answered elsewhere. " })), { label: "Answered", why: "Answered elsewhere.", none: "No answer" });
});

test("a question cancelled with Esc reads Cancelled, with no reason", () => {
  assert.deepEqual(outcomeOf(item([WORKTREE], { status: "declined", result: REJECTED })), { label: "Cancelled", why: "", none: "No answer" });
});

test("a question cancelled with the user's words keeps only those words as the reason", () => {
  const result = `${REJECTED} To tell you how to proceed, the user said:\nask me again after the build`;
  assert.deepEqual(outcomeOf(item([WORKTREE], { status: "declined", result })), { label: "Cancelled", why: "ask me again after the build", none: "No answer" });
});

test("a question cancelled to clarify reads so, without Claude Code's instructions to Claude", () => {
  const result = `${REJECTED} To tell you how to proceed, the user said:\nThe user wants to clarify these questions.\n    This means they may have additional information, context or questions for you.\n    Take their response into account and then reformulate the questions if appropriate.\n    Start by asking them what they would like to clarify.\n\n    Questions asked:\n- "${WORKTREE.question}"\n  (No answer provided)`;
  assert.deepEqual(outcomeOf(item([WORKTREE], { status: "declined", result })), { label: "Cancelled to clarify", why: "", none: "No answer" });
});

test("a question a hook refused was never shown, and the refusal is its reason without the error tags", () => {
  const result = "<tool_use_error>AskUserQuestion was refused: its commit question also names a push, a merge or a release.</tool_use_error>";
  assert.deepEqual(outcomeOf(item([WORKTREE], { status: "declined", result })), {
    label: "Not shown", why: "AskUserQuestion was refused: its commit question also names a push, a merge or a release.", none: "Not asked",
  });
});

test("replyOf gives no reply for a missing or null question, and picksOf reads no label from a null option list or option", () => {
  assert.equal(replyOf({ questions: null, answers: { Go: "Yes" } }, 0), null);
  assert.equal(replyOf({ questions: [null], answers: { Go: "Yes" } }, 0), null);
  assert.deepEqual(picksOf({ question: "Go", options: null }, "Yes"), { picks: [], own: "Yes" });
  assert.deepEqual(picksOf({ question: "Go", options: [null, { label: null }, { label: "Yes" }] }, "Yes"), { picks: ["Yes"], own: "" });
});
