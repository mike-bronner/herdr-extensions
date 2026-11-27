const SESSION = "sess-0001";
let tick = 0;

export const base = (extra) => {
  tick += 1;
  return { parentUuid: null, isSidechain: false, sessionId: SESSION, cwd: "/work/demo", version: "9.9.9", gitBranch: "main", userType: "external", entrypoint: "cli", timestamp: `2026-01-01T00:00:${String(tick).padStart(2, "0")}.000Z`, ...extra };
};
export const user = (uuid, content, extra = {}) => base({ type: "user", uuid, message: { role: "user", content }, ...extra });
export const assistant = (uuid, content, extra = {}) => base({ type: "assistant", uuid, message: { model: "model-x", id: `msg-${uuid}`, type: "message", role: "assistant", content, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }, ...extra });
export const result = (uuid, id, content, toolUseResult, extra = {}) => user(uuid, [{ tool_use_id: id, type: "tool_result", content, ...extra }], toolUseResult === undefined ? {} : { toolUseResult });
export const hook = (uuid, attachment) => base({ type: "attachment", uuid, attachment });
const sidechain = (agentId) => (entry) => ({ ...entry, isSidechain: true, agentId });

export const QUESTIONS = [
  { question: "Which tone should the notes use?", header: "Tone", multiSelect: false, options: [{ label: "Plain", description: "Short factual bullets" }, { label: "Friendly", description: "Warmer wording", preview: "Hi all, this release..." }] },
  { question: "Which sections go in?", header: "Sections", multiSelect: true, options: [{ label: "Fixes", description: "Bug fixes" }, { label: "Features", description: "New features" }] },
];

export const MAIN = [
  { type: "permission-mode", permissionMode: "default", sessionId: SESSION },
  base({ type: "attachment", uuid: "x-style", attachment: { type: "output_style", style: "plain" } }),
  { type: "api-request-blob", sessionId: SESSION, message: { role: "assistant", content: [{ type: "text", text: "This blob must never show." }] } },
  user("u1", "Plan the release notes.", { origin: { kind: "human" }, promptId: "p1" }),
  hook("h-prompt", { type: "hook_additional_context", content: ["Prompt context added."], hookName: "UserPromptSubmit", toolUseID: "hook-unrelated", hookEvent: "UserPromptSubmit" }),
  assistant("a-think-1", [{ type: "thinking", thinking: "", signature: "sig" }]),
  assistant("a-think-2", [{ type: "thinking", thinking: "Check the changelog first.\nThen draft.", signature: "sig" }]),
  assistant("a-text-1", [{ type: "text", text: "I will read the changelog." }]),
  assistant("a-bash", [{ type: "tool_use", id: "t-bash", name: "Bash", input: { command: "cat CHANGELOG.md", description: "Read the changelog" } }]),
  hook("h-bash", { type: "hook_success", hookName: "PostToolUse:Bash", toolUseID: "t-bash", hookEvent: "PostToolUse", content: "", stdout: "hook ok", stderr: "", exitCode: 0, command: "check.sh", durationMs: 5 }),
  result("r-bash", "t-bash", "## 1.0.0\n- First release", { stdout: "## 1.0.0\n- First release", stderr: "", interrupted: false }),
  assistant("a-read", [{ type: "tool_use", id: "t-read", name: "Read", input: { file_path: "/work/demo/MISSING.md" } }]),
  result("r-read", "t-read", "File does not exist.", "Error: File does not exist.", { is_error: true }),
  assistant("a-ask", [{ type: "tool_use", id: "q-1", name: "AskUserQuestion", input: { questions: QUESTIONS } }]),
  result("r-ask", "q-1", "Your questions have been answered: \"Which tone should the notes use?\"=\"Plain\", \"Which sections go in?\"=\"Fixes, Features\".", { questions: QUESTIONS, answers: { "Which tone should the notes use?": "Plain", "Which sections go in?": "Fixes, Features" }, annotations: {} }),
  assistant("a-agent", [{ type: "tool_use", id: "ag-1", name: "Agent", input: { description: "Draft the notes", subagent_type: "writer", prompt: "Draft notes from the changelog." } }]),
  result("r-agent", "ag-1", [{ type: "text", text: "Draft ready: three bullets." }], { status: "completed", agentId: "a1", prompt: "Draft notes from the changelog.", content: [{ type: "text", text: "Draft ready: three bullets." }] }),
  assistant("a-bg", [{ type: "tool_use", id: "ag-2", name: "Agent", input: { description: "Check links", subagent_type: "checker", prompt: "Check every link.", run_in_background: true } }]),
  result("r-bg", "ag-2", [{ type: "text", text: "Async agent launched successfully." }], { isAsync: true, status: "async_launched", agentId: "a2", description: "Check links", prompt: "Check every link.", outputFile: "/tmp/out", canReadOutputFile: true }),
  assistant("a-send", [{ type: "tool_use", id: "m-1", name: "SendMessage", input: { to: "a2", summary: "Also check images", message: "Please also check image links." } }]),
  result("r-send", "m-1", "Message sent to a2.", { success: true, message: "Message sent" }),
  user("u-peer", "<agent-message from=\"a2\">\nLinks look fine so far.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "a2", name: "checker", body: "Links look fine so far." } }),
  user("u-peer-bare", "<cross-session-message from=\"s-other\" from-name=\"docs-session\" from-mode=\"auto\">\nDocs are frozen.\n</cross-session-message>", { isMeta: true }),
  user("u-note-1", "<task-notification>\n<task-id>a2</task-id>\n<tool-use-id>ag-2</tool-use-id>\n<status>completed</status>\n<summary>Agent \"Check links\" completed</summary>\n<result>All 12 links resolve.</result>\n</task-notification>", { origin: { kind: "task-notification" } }),
  user("u-note-2", "<task-notification>\n<task-id>b9</task-id>\n<tool-use-id>t-gone</tool-use-id>\n<status>completed</status>\n<summary>Background command \"Build docs\" completed (exit code 0)</summary>\n</task-notification>", { origin: { kind: "task-notification" } }),
  assistant("a-text-2", [{ type: "text", text: "Here are the release notes.\n\n- Fixes\n- Features" }]),
  base({ type: "system", subtype: "stop_hook_summary", uuid: "s-stop-1", hookCount: 1, hookInfos: [{ command: "stop.sh", durationMs: 3 }], hookErrors: ["Stop hook said: add a summary line."], preventedContinuation: false, stopReason: "", hasOutput: true, level: "suggestion" }),
  base({ type: "system", subtype: "stop_hook_summary", uuid: "s-stop-2", hookCount: 1, hookInfos: [], hookErrors: [], preventedContinuation: false, stopReason: "", hasOutput: false }),
  base({ type: "system", subtype: "turn_duration", uuid: "s-dur", durationMs: 1000, messageCount: 9 }),
  user("u-meta", "Stop hook feedback:\nAdd a summary line.", { isMeta: true }),
  assistant("a-text-3", [{ type: "text", text: "Summary added." }]),
  assistant("a-text-1", [{ type: "text", text: "I will read the changelog." }]),
  user("u2", "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>42</command-args>"),
  user("u-out", "<local-command-stdout>Review queued</local-command-stdout>"),
  user("u-compact", "This session is being continued from a previous conversation. Summary: notes drafted.", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
  base({ type: "system", subtype: "compact_boundary", uuid: "s-compact", content: "Conversation compacted", compactMetadata: { trigger: "auto", preTokens: 10 } }),
  user("u3", "<bash-input>git status</bash-input>"),
  user("u-bash-out", "<bash-stdout>nothing to commit</bash-stdout><bash-stderr></bash-stderr>"),
  assistant("a-edit", [{ type: "tool_use", id: "t-edit", name: "Edit", input: { file_path: "/work/demo/NOTES.md", old_string: "a", new_string: "b" } }]),
  user("r-edit", [{ type: "tool_result", tool_use_id: "t-edit", content: "The user doesn't want to proceed with this tool use.", is_error: true }, { type: "text", text: "[Request interrupted by user for tool use]" }]),
  assistant("a-err", [{ type: "text", text: "API Error: overloaded" }], { isApiErrorMessage: true }),
  user("u4", [{ type: "text", text: "Does this screenshot match?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }], { origin: { kind: "human" } }),
  assistant("a-text-4", [{ type: "text", text: "Pick one tone." }]),
  assistant("a-ask-2", [{ type: "tool_use", id: "q-2", name: "AskUserQuestion", input: { questions: [QUESTIONS[0]] } }]),
  result("r-ask-2", "q-2", "The user doesn't want to proceed with this tool use.", "Error: rejected", { is_error: true }),
  assistant("a-glob", [{ type: "tool_use", id: "t-glob", name: "Glob", input: { pattern: "*.png" } }]),
  result("r-glob", "t-glob", "shot.png"),
  assistant("a-bg-3", [{ type: "tool_use", id: "ag-3", name: "Agent", input: { description: "Compare shots", subagent_type: "viewer", prompt: "Compare the shots.", run_in_background: true } }]),
  result("r-bg-3", "ag-3", [{ type: "text", text: "Async agent launched successfully." }], { isAsync: true, status: "async_launched", agentId: "a4" }),
  user("u-handback", "<agent-message from=\"a4\">\nShots match.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "a4", name: "viewer", body: "Shots match.", handback: true, handbackReportText: "Shots match. Both are 800 by 600." } }),
  base({ type: "user", uuid: "x-side", isSidechain: true, message: { role: "user", content: "Orphan sidechain prompt." } }),
  user("u-peer-from", "<agent-message from=\"a7\">\nSeen.\n</agent-message>", { isMeta: true }),
  user("u-bash-err", "<bash-stdout></bash-stdout><bash-stderr>fatal: no remote</bash-stderr>"),
  user("u-cmd-err", "<local-command-stderr>Unknown command</local-command-stderr>"),
  user("u-caveat", "<local-command-caveat>Caveat: the messages below were generated by the user.</local-command-caveat>", { isMeta: true }),
  user("u5", "Why does <command-name>/x</command-name> appear in the docs?", { origin: { kind: "human" } }),
  assistant("a-bg-5", [{ type: "tool_use", id: "ag-5", name: "Agent", input: { description: "Tidy", run_in_background: true } }]),
  result("r-bg-5", "ag-5", "Async agent launched successfully.", { status: "async_launched", agentId: "a5" }),
  user("u-note-5", "<task-notification>\n<tool-use-id>ag-5</tool-use-id>\n<status>done</status>\n<summary>Agent \"Tidy\" finished</summary>\n</task-notification>", { origin: { kind: "task-notification" } }),
  assistant("a-bg-6", [{ type: "tool_use", id: "ag-6", name: "Agent", input: { description: "Sweep", run_in_background: true } }]),
  result("r-bg-6", "ag-6", "Async agent launched successfully.", { isAsync: true, agentId: "a6" }),
  user("u-note-6", "<task-notification>\n<tool-use-id>ag-6</tool-use-id>\n<status>success</status>\n<summary>Swept</summary>\n<result>Swept 3 files.</result>\n</task-notification>"),
  user("u-note-7", "<task-notification>\n<tool-use-id>t-nothing</tool-use-id>\n<status>killed</status>\n</task-notification>"),
  base({ type: "system", subtype: "away_summary", uuid: "s-away", content: "While you were away: notes drafted." }),
  hook("h-stderr", { type: "hook_non_blocking_error", hookName: "PreToolUse:Write", toolUseID: "t-unknown", hookEvent: "PreToolUse", stderr: "lint warning", exitCode: 1 }),
  hook("h-empty", { type: "hook_cancelled", hookName: "", toolUseID: "t-unknown", hookEvent: "" }),
  user("u-peer-late", "<agent-message from=\"a9\">\nUnrelated.\n</agent-message>", { isMeta: true, origin: { kind: "peer", from: "a9", name: "stray", body: "Unrelated.", handback: true } }),
  base({ type: "system", subtype: "informational", uuid: "s-info", level: "notice", content: "Session resumed." }),
  assistant("a-ask-3", [{ type: "tool_use", id: "q-3", name: "AskUserQuestion", input: { questions: [QUESTIONS[1]] } }]),
];

const a1 = sidechain("a1");
const a3 = sidechain("a3");

export const AGENTS = {
  a1: [
    a1(user("s1-u", "Draft notes from the changelog.", { promptId: "p1" })),
    a1(assistant("s1-think", [{ type: "thinking", thinking: "Three bullets will do.", signature: "sig" }])),
    a1(assistant("s1-grep", [{ type: "tool_use", id: "st-grep", name: "Grep", input: { pattern: "release", path: "/work/demo" } }])),
    a1(result("s1-r-grep", "st-grep", "CHANGELOG.md:1:release", { mode: "content" })),
    a1(assistant("s1-agent", [{ type: "tool_use", id: "st-agent", name: "Agent", input: { description: "Spell check", subagent_type: "speller", prompt: "Spell check the draft." } }])),
    a1(result("s1-r-agent", "st-agent", [{ type: "text", text: "No typos." }], { status: "completed", agentId: "a3" })),
    a1(assistant("s1-text", [{ type: "text", text: "Draft ready: three bullets." }])),
  ],
  a3: [
    a3(user("s3-u", "Spell check the draft.")),
    a3(assistant("s3-text", [{ type: "text", text: "No typos." }])),
  ],
};

export const jsonl = (entries) => entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
