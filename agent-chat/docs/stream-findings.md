# Stream-json findings

Measured on 2026-11-30 against Claude Code 2.1.332 and
`@anthropic-ai/claude-agent-sdk` 0.3.332, on macOS, with Node 24. Each
answer below cites the recorded lines it rests on, as `<file>:<line>` in
`test/fixtures/stream/`.

## How the fixtures were recorded

A Node script called the SDK's `query()` with an async-iterable prompt, as a
long-lived host does. Its `spawnClaudeCodeProcess` option started `claude`
itself and copied every line on stdin and stdout into one file per session.
Each fixture line is one JSON object:

- `dir`: `spawn` (the command and arguments the SDK chose), `in` (a line the
  SDK wrote to Claude Code's stdin), `out` (a line Claude Code wrote to
  stdout), `note` (what the script saw or decided, such as the arguments the
  SDK passed to `canUseTool`), or `exit`.
- `t`: milliseconds since the script started.
- `msg`: the parsed line.

Unless a section says otherwise, every session ran with `cwd` set to a
scratch project, `permissionMode: 'default'`, `settingSources: ['project',
'local']`, `includePartialMessages: true`, and the extra argument
`--replay-user-messages`. `think.wire.jsonl` ran without the replay
argument. User settings were left out so that the user's hooks, plugins
and saved defaults did not run inside the spike. See "What user settings
change" at the end.

These values were replaced, and nothing else changed:

- the email address became `user@example.com`, the home folder
  `/Users/user`, and the macOS user id in temp paths `501`;
- the plan name (`subscriptionType`) became `<plan>`;
- usage figures became 0 (`utilization` in `rate_limit_event`, `percent`,
  `used_credits` and `monthly_limit`), `overageStatus` became `allowed`
  and `overageDisabledReason` became null;
- the account's claude.ai connectors became one connector, `claude.ai
  Example`, whose tools are `mcp__claude_ai_Example__tool_1` and on;
- the `/cost` report text in `slash.wire.jsonl` was removed.

Session ids, message ids and thinking signatures are real.

| Fixture | What it holds |
|---|---|
| `plain.wire.jsonl`, `plain.api.json` | One streamed text turn; the initialize response; `supportedCommands()` and `supportedModels()` |
| `think.wire.jsonl` | A turn with summarized thinking, streamed |
| `tool.wire.jsonl` | A Read tool call and its result, with `input_json_delta` partials |
| `subagent.wire.jsonl` | An Agent tool call, the sub-agent's own Bash call and its permission request, task events |
| `ask.wire.jsonl` | An AskUserQuestion request and its answer |
| `bash.wire.jsonl` | Five Bash turns: allow once, deny, always allow, the same command again, a new command |
| `denyinterrupt.wire.jsonl` | A deny with `interrupt: true` |
| `always-allow.settings.local.json` | The project file the always-allow answer wrote |
| `resume.wire.jsonl` | `--resume` of the `plain` session |
| `midturn.wire.jsonl` | A user message sent while a Bash tool ran |
| `interrupt.wire.jsonl` | An interrupt during streamed text, then a new turn |
| `bang.wire.jsonl` | A `!echo` line sent as a user message |
| `controls.wire.jsonl` | `set_model` and `set_permission_mode` between turns |
| `slash.wire.jsonl` | `/cost` sent as a user message |
| `init-bundled.wire.jsonl` | The SDK's bundled binary, initialize only |
| `commands-changed.json` | One `system/commands_changed` message, built as the section "commands_changed" says |
| `osc7501.events.jsonl` | `hc events` for a terminal that sent OSC 7501 reports |

## Which claude runs

- `pathToClaudeCodeExecutable: '/Users/user/.local/bin/claude'` works. The
  SDK runs that path (`plain.wire.jsonl:1`), and the session reports
  `claude_code_version` 2.1.332 in the initialize response and in
  `system/init` (`plain.wire.jsonl:4`, `:6`).
- Without the option, the SDK runs its own binary from the optional package
  `@anthropic-ai/claude-agent-sdk-darwin-arm64`, at
  `node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude`
  (`init-bundled.wire.jsonl:1`). SDK 0.3.332 bundles Claude Code 2.1.332
  (`init-bundled.wire.jsonl:3`). Inference from this one pair, not
  measured: the SDK version tracks the CLI version, so 0.3.N bundles 2.1.N.
- The arguments the SDK adds: `--output-format stream-json --verbose
  --input-format stream-json`, `--permission-prompt-tool=stdio` (because
  `canUseTool` is set), `--setting-sources=…`, `--permission-mode=…`,
  `--include-partial-messages`, `--thinking=adaptive
  --thinking-display=summarized` for `thinking: {type: 'adaptive', display:
  'summarized'}`, and `--resume=<id>` (`resume.wire.jsonl:1`). The SDK does
  not add `--replay-user-messages`. Pass it through `extraArgs:
  {'replay-user-messages': null}`.
- The SDK always sends `initialize` first, before any user message
  (`plain.wire.jsonl:2`).
- The spike ran inside a Claude Code session, and the child inherited
  `CLAUDE_CODE_ENTRYPOINT=cli` from it (`plain.wire.jsonl:1`, field
  `entrypoint`). The host must set its own environment for the child, not
  pass through a Claude Code session's.

## Message shapes

### system/init

`plain.wire.jsonl:6`. Keys: `cwd`, `session_id`, `tools`, `mcp_servers`,
`model` (resolved, for example `claude-opus-5-5`), `permissionMode`,
`slash_commands`, `terminal_slash_commands`, `apiKeySource`,
`claude_code_version`, `output_style`, `agents`, `skills`, `plugins`,
`capabilities`, `memory_paths`, `original_cwd`, `additional_directories`,
`messaging_socket_path`, `fast_mode_state`, `per_turn_effort_active`,
`view_mode`, `uuid` and others.

`system/init` comes again at the start of every turn, not once per
process (`bash.wire.jsonl:6`, `:67`, `:114`, `:160`, `:201`). After
`set_model` or `set_permission_mode`, the next turn's `init` carries the
new model and mode (`controls.wire.jsonl:31`, `:60`). A resumed session
sends no `init` until the first user message (`resume.wire.jsonl:3` to
`:7`).

### Session state and status

- `{type: 'system', subtype: 'session_state_changed', state, sdk_host_only:
  true}`, with `state` one of `running`, `requires_action`, `idle`.
  `running` comes when a turn starts, `requires_action` comes just before
  each `can_use_tool` request, `running` after the answer, and `idle` after
  the `result` (`subagent.wire.jsonl:89`, `ask.wire.jsonl:43`). This is the
  status the host reports to Herdr. With
  `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, Claude Code 2.1.347 sends it
  without `sdk_host_only`, so SDK 0.3.332 passes it on to the host.
- `{type: 'system', subtype: 'status', status: 'requesting'}` before each
  model request (`tool.wire.jsonl:7`, `:31`). After a mode change it comes
  as `{status: null, permissionMode: 'acceptEdits'}`
  (`controls.wire.jsonl:29`, `:54`).
- `{type: 'system', subtype: 'thinking_tokens', estimated_tokens,
  estimated_tokens_delta}` while the model thinks (`think.wire.jsonl:10`).
- `rate_limit_event` with `rate_limit_info` after each model reply
  (`plain.wire.jsonl:22`).

### User messages

- With `--replay-user-messages`, every user message the host sent comes
  back on stdout with `isReplay: true`, a `uuid`, a `timestamp` and the real
  `session_id`, when Claude Code takes it into the conversation
  (`plain.wire.jsonl:8`). The host can match its own row to this echo by
  text, and then by `uuid`.
- The host may send `session_id: ""` (`plain.wire.jsonl:3`).

### Assistant messages

- One `assistant` line per content block, not one per API message. Blocks
  of one API message share `message.id` (`subagent.wire.jsonl:105`, `:121`).
- Text: `content: [{type: 'text', text}]` (`plain.wire.jsonl:18`).
- Thinking: `content: [{type: 'thinking', thinking, signature}]`. With
  `display: 'summarized'` the text is a summary (`think.wire.jsonl:36`). In
  other turns the model thought briefly and `thinking` was empty, with a
  signature only (`subagent.wire.jsonl:105`, `ask.wire.jsonl:60`). The
  line also carries `thinking_duration_ms` and `thinking_display`.
- Tool use: `content: [{type: 'tool_use', id, name, input, caller: {type:
  'direct'}}]` (`tool.wire.jsonl:25`).
- Every line carries `parent_tool_use_id`, `session_id`, `uuid`,
  `timestamp`, `request_id`, and `message.usage`.

### Tool results

`user` lines with `content: [{type: 'tool_result', tool_use_id, content,
is_error}]`, plus `tool_use_result` (the tool's structured output, for
example `{stdout, stderr, interrupted}` for Bash or `{file: {filePath,
numLines}}` for Read) and `tool_result_meta: [{id, permission_decision:
{decision, source, reason_type}}]` (`tool.wire.jsonl:30`,
`bash.wire.jsonl:38`). `source` tells how the call was allowed:
`user_temporary` (allowed once), `user_permanent` with `reason_type: 'rule'`
(an always-allow rule), `config` with `reason_type: 'mode'` (allowed by the
mode, such as a Read), `user_reject` (denied).

### result

`plain.wire.jsonl:23`. Keys include `type: 'result'`, `subtype`
(`success` or `error_during_execution`), `is_error`, `result` (the last
text), `terminal_reason` (`completed`, `aborted_streaming`,
`aborted_tools`), `stop_reason`, `num_turns`, `duration_ms`,
`total_cost_usd`, `usage`, `modelUsage`, `permission_denials: [{tool_name,
tool_use_id, tool_input}]` (`bash.wire.jsonl:110`), `queued_turn_count`,
`result_index` (counts results in this process: 0 to 4 across the five
turns of `bash.wire.jsonl`, at `:63`, `:110`, `:155`, `:197`, `:245`), `subagent_stats` and `uuid`.

### stream_event partials

With `includePartialMessages`, the raw API stream comes as `{type:
'stream_event', event, parent_tool_use_id, session_id, uuid,
api_message_id}`:

- `message_start` (`plain.wire.jsonl:9`), `content_block_start` with
  `content_block.type` `text`, `thinking` or `tool_use`
  (`tool.wire.jsonl:10`), `content_block_delta` with `text_delta`,
  `thinking_delta` (`think.wire.jsonl:11`), `signature_delta`
  (`think.wire.jsonl:35`) or `input_json_delta` (`tool.wire.jsonl:11`),
  `content_block_stop`, `message_delta` with `stop_reason`, and
  `message_stop`.
- Thinking events also carry `thinking_display`.
- The complete `assistant` line for a block comes right after its last
  delta and before its `content_block_stop` (`plain.wire.jsonl:18`).
- After an interrupt, `message_stop` carries `abandoned_blocks:
  {api_message_id, from_block_index}` (`interrupt.wire.jsonl:80`).
- No partials came for the sub-agent's own model calls: every
  `stream_event` in `subagent.wire.jsonl` has `parent_tool_use_id: null`.

### Task events

- An Agent call: `system/task_started` with `task_id`, `run_id`,
  `tool_use_id` (the Agent tool_use id), `description`, `subagent_type`,
  `is_backgrounded`, `spawn_depth`, `task_type: 'local_agent'` and `prompt`
  (`subagent.wire.jsonl:82`). Then `system/task_progress` with `description`
  (for example "Running Count lines and inspect last byte"), `usage:
  {total_tokens, tool_uses, duration_ms}` and `last_tool_name` (`:87`).
  Then `system/task_updated` with `patch: {status: 'completed', end_time}`
  (`:97`), and `system/task_notification` with `status`, `output_file`,
  `summary` (the sub-agent's final report) and `usage` (`:98`).
- A Bash call that runs for a while: `task_started` with `task_type:
  'local_bash'`, then `task_notification` with `status: 'completed'`
  (`midturn.wire.jsonl:33`, `:34`).
- `get_task_output` with that `task_id` reads the command's output while it
  runs, measured on Claude Code 2.1.347 with SDK 0.3.332 and the command
  `for i in 1 2 3 4 5 6; do echo line $i; sleep 1; done`. `task_started`
  came about 3.7 s after the tool_use, with four lines already written.
  Each reply was `{output, total_bytes, truncated, task_id}`, and `output`
  grew line by line. No `tool_progress` message came. After
  `task_notification` the reply was empty, with `total_bytes: 0`. A
  `task_id` the session does not have is refused with "no shell or Monitor
  task with that task_id in this session".

## Sub-agents and parent_tool_use_id

Yes. Every message the sub-agent itself produces carries
`parent_tool_use_id` set to the Agent call's `tool_use_id`, and also
`agent_id` set to the task id:

- the sub-agent's prompt, as a `user` line with a text block
  (`subagent.wire.jsonl:84`);
- its `assistant` tool_use (`:88`);
- its tool results (`:96`).

The sub-agent's last assistant text is not sent as a line. Its report
arrives in `task_notification.summary` (`:98`) and as the Agent call's own
`tool_result` (`:99`), which has `parent_tool_use_id: null`. A sub-agent's
permission request is an ordinary `can_use_tool` request
(`subagent.wire.jsonl:90`). It names the sub-agent's own `tool_use_id` and
carries `request.agent_id`, equal to the `task_id` of the sub-agent's
`task_started` (`a910a979ded2e5a28` at `:90` and `:82`).

## Permission requests

### Bash

The request, `bash.wire.jsonl:29`:

```json
{"type":"control_request","request_id":"<uuid>","request":{
  "subtype":"can_use_tool","tool_name":"Bash","display_name":"Bash",
  "input":{"command":"touch allowed-once.txt","description":"Create empty file allowed-once.txt"},
  "description":"Create empty file allowed-once.txt",
  "permission_suggestions":[
    {"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"touch allowed-once.txt"}],"behavior":"allow","destination":"localSettings"},
    {"type":"addDirectories","directories":["<project>"],"destination":"session"},
    {"type":"setMode","mode":"acceptEdits","destination":"session"}],
  "blocked_path":"<project>/allowed-once.txt",
  "tool_use_id":"toolu_…"}}
```

- The SDK hands these to `canUseTool(toolName, input, {signal, suggestions,
  blockedPath, displayName, description, toolUseID, requestId,
  decisionReasonType})` (`bash.wire.jsonl:30`). In the sub-agent case,
  `decisionReasonType` was `subcommandResults` (`subagent.wire.jsonl:91`).
- The always-allow suggestion is the exact command, not a prefix:
  `Bash(touch always.txt)` (`bash.wire.jsonl:135`). A compound command
  gets a rule for the part that needs asking: `wc -l notes.txt && tail -c 1
  notes.txt | xxd` suggested `xxd` only (`subagent.wire.jsonl:90`).

### Answers

The SDK writes `{type: 'control_response', response: {subtype: 'success',
request_id, response: <decision plus toolUseID>}}`. Claude Code echoes
every answer back on stdout with the same `request_id`
(`bash.wire.jsonl:32` in, `:36` out).

- Allow once: `{behavior: 'allow', updatedInput: <input>}`. Tool result
  `permission_decision.source: 'user_temporary'` (`bash.wire.jsonl:32`,
  `:38`).
- Deny: `{behavior: 'deny', message: '…'}`. The tool result has
  `is_error: true` and the message as its text, `non_execution_kind:
  'permission-rule'`, source `user_reject`. The model reads the message and
  goes on, and the turn ends with `success` and the call in
  `permission_denials` (`bash.wire.jsonl:91`, `:96`, `:110`).
- Deny and stop: `{behavior: 'deny', message, interrupt: true}`. The tool
  result text is Claude Code's fixed "The user doesn't want to proceed…STOP"
  text, not the message. Then a `user` line `[Request interrupted by user
  for tool use]`, then `result` with `subtype: 'error_during_execution'`,
  `terminal_reason: 'aborted_tools'` (`denyinterrupt.wire.jsonl:33`,
  `:37`, `:38`, `:39`). When stdin then closed, Claude Code exited with
  code 1 and the SDK's iterator threw "Claude Code returned an error result"
  (`denyinterrupt.wire.jsonl:41`, `:42`).
- Always allow: `{behavior: 'allow', updatedInput, updatedPermissions:
  [{type: 'addRules', rules: [{toolName: 'Bash', ruleContent: 'touch
  always.txt'}], behavior: 'allow', destination: 'localSettings'}]}`
  (`bash.wire.jsonl:138`). Claude Code wrote
  `<project>/.claude/settings.local.json` by the end of the turn: the
  script read it right after that turn's `result` (`bash.wire.jsonl:155`,
  `:156`, `always-allow.settings.local.json`):

  ```json
  {"permissions":{"allow":["Bash(touch always.txt)"]}}
  ```

  The same command in the next turn ran with no request, and its result
  names `source: 'user_permanent', reason_type: 'rule'`
  (`bash.wire.jsonl:178`, `:182`). A different command was asked again
  (`bash.wire.jsonl:225`). The project folder held only `notes.txt` when
  the spike made it (`mkdir -p …/project`, then `printf … >
  project/notes.txt`), and `ls -la project` after this session listed a
  new `.claude/` beside the touched files. So Claude Code made the folder.
  User settings did not change (see "Settings files").

### AskUserQuestion

The request, `ask.wire.jsonl:44`:

```json
{"type":"control_request","request_id":"<uuid>","request":{
  "subtype":"can_use_tool","tool_name":"AskUserQuestion","display_name":"AskUserQuestion",
  "input":{"questions":[{"question":"Which color do you prefer?","header":"Color",
    "options":[{"label":"Red","description":"You prefer red."},{"label":"Blue","description":"You prefer blue."}],
    "multiSelect":false}]},
  "tool_use_id":"toolu_…","requires_user_interaction":true}}
```

It has no `permission_suggestions`, no `description` and no
`blocked_path`, and it adds `requires_user_interaction: true`. The answer
is an allow whose `updatedInput` is the input plus `answers`, keyed by
question text (`ask.wire.jsonl:48`):

```json
{"behavior":"allow","updatedInput":{"questions":[…],"answers":{"Which color do you prefer?":"Blue"}}}
```

The tool result reads `Your questions have been answered: "Which color do
you prefer?"="Blue". …`, with `tool_use_result` holding the questions and
answers (`ask.wire.jsonl:54`). The SDK types also accept `annotations`
keyed by question text, with `notes` and `preview`. The spike did not send
them.

## initialize

The response, `plain.wire.jsonl:4` (and `plain.api.json`), holds:

- `commands`: 51 entries of `{name, description, argumentHint, builtin,
  aliases?}`, with project and local settings only. `supportedCommands()`
  returns the same list (`plain.api.json`).
- `models`: `default`, `opus`, `claude-fable-5-2[1m]`, `sonnet`, `haiku`,
  each with `value`, `resolvedModel`, `displayName`, `description`,
  `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`,
  `supportsFastMode` and more. `supportedModels()` returns the same list.
- `agents` (`claude`, `Explore`, `general-purpose`, `Plan`,
  `statusline-setup`), `output_style`, `available_output_styles`,
  `account: {email, organization, subscriptionType, apiProvider}`, `pid`,
  `claude_code_version`, `current_permission_mode`, `session_state`,
  `fast_mode_state`, `capabilities`, and remote-control flags.

## Resume

`--resume <id>` does not replay old messages. Between the initialize
response and the first new user message, eight seconds passed with no
output at all (`resume.wire.jsonl:3`, `:4`, `:5`). The session keeps its
id, the model remembers the old question (`resume.wire.jsonl:22`), and the
new turn appends to the same transcript file,
`~/.claude/projects/<cwd with / as ->/<session id>.jsonl` for this plain
path. "`sessions`" in `host-protocol.md` gives the rule for other
characters. So the host
reads history from that transcript to show old rows. The SDK exports
`getSessionMessages(sessionId, {dir})` for this, which reads the same file.
The spike could not run it: workbench-core's full-suite gate refused the
script, so its output is not measured here.

## A user message sent mid-turn

The message went in while a 12-second Bash call ran
(`midturn.wire.jsonl:32`). Claude Code held it until the tool returned,
then took it into the same turn: its replay comes right after the
`tool_result`, still with the time it was sent (`:35`, `:36`). The model
answered both in one reply (`:45`), and there was one `result` with
`queued_turn_count: 0` (`:49`). No second turn started in the next 30
seconds (`:51`). The SDK message type also has `priority: 'now' | 'next' |
'later'`. The spike sent no priority.

## A turn a background agent wakes

Read on 2026-12-23 in the host logs of live agent-chat sessions, not in the
recorded fixtures, so no line numbers are cited. When a background agent
ends after the main turn's `result`, Claude Code starts a new main turn
with no user message. The events came in this order, in many chats:

1. `result` of the main turn.
2. Later, `system/task_notification` for the background agent.
3. `system/background_tasks_changed`.
4. `system/init` of the new turn.

No `session_state_changed` came between them, so `session_state` stayed
`running` from the first turn into the new one. `queued_turn_count` was
present on every recorded `result`, and was 0 on every one read. The host
takes a count above 0 as a turn Claude Code queued and starts next.

## A "!" line

Claude Code has no shell escape in stream-json. `!echo hello-from-bang`
went to the model as ordinary text (`bang.wire.jsonl:3`, `:8`). The model
chose to run it with its own Bash tool (`:31`, `:36`) and then answered.
So a `!` line costs a model turn and depends on the model's choice. This
supports D8: the host runs the line itself and passes the output to Claude.

## set_model and set_permission_mode

- `{subtype: 'set_model', model: 'haiku'}` answers `{model:
  'claude-haiku-5-5'}`, and Claude Code also emits a replayed user line
  `<local-command-stdout>Set model to `haiku (claude-haiku-5-5)`</local-command-stdout>`
  (`controls.wire.jsonl:19`, `:21`, `:22`). The next turn's `init` and
  replies use haiku (`:31`, `:42`). `set_model` with no `model` goes back to
  the default and answers `{model: 'claude-opus-5-5'}` (`:53`, `:56`).
- `{subtype: 'set_permission_mode', mode: 'acceptEdits'}` answers `{mode:
  'acceptEdits'}`, then a `system/status` with `permissionMode`
  (`controls.wire.jsonl:25`, `:26`, `:29`).
- Neither wrote `~/.claude/settings.json` or `~/.claude.json` (see
  "Settings files").

## Interrupt

`{subtype: 'interrupt'}` while text streamed answered at once with
`{still_queued: []}` (`interrupt.wire.jsonl:73`, `:74`). Then came the
partial `assistant` text written so far, a `user` line `[Request
interrupted by user]`, `message_stop` with `abandoned_blocks`, and `result`
with `subtype: 'error_during_execution'`, `terminal_reason:
'aborted_streaming'` (`:76`, `:77`, `:80`, `:81`). The process stayed up:
the next user message started a normal turn (`:82` to `:96`).

## Slash commands

A slash command is a user message with its text. `/cost` ran locally with
no model call: a synthetic `assistant` line (`model: '<synthetic>'`) with
`local_command_source`, `local_command_run: {command: 'usage'}` and a
structured `usage_report`, then a `result` (`slash.wire.jsonl:7`, `:8`).

### commands_changed

A live host log on 2026-12-01 (Claude Code 2.1.332, macOS) held two
`system/commands_changed` messages right after `initialize`, while plugin
hooks ran. Keys: `type`, `subtype`, `commands`, `uuid`, `session_id` and
`written_at`. `commands` is the whole list in the initialize response's
entry form, plus `plugin` on plugin commands. Each message added plugin
commands that the initialize response did not list.

`commands-changed.json` is not a wire recording. Its `commands` are the
initialize response's commands from `slash.wire.jsonl` plus three plugin
entries copied from that live log. Its `session_id` is the one in
`slash.wire.jsonl`, and its `uuid` and `written_at` were made up.

## OSC 7501 status

`hc schema` describes the record: `state` (idle, working, done, blocked or
error), `kind` (permission, question or auth, blocked only), `progress`
(0 to 100), `msg`, `title` and `app`, plus `records` by id for programs
that report on several things. It does not give the escape format. The
format below comes from Claude Code 2.1.332's own emitter, read from its
binary, and was then confirmed against herdr-core (`osc7501.events.jsonl`;
`hc --version` printed `hc 0.1.22`, and `hc server status --json` reported
`"version":"0.1.22"`):

```
ESC ] 7501 ; state=<state>:app=<app>[:id=<id>][:kind=<kind>][:progress=<0-100>][:title=<base64>][:msg=<base64>] ESC \
ESC ] 7501 ; state=clear[:id=<id>] ESC \
```

- Fields are joined with `:`. `title` and `msg` are base64 of UTF-8. Claude
  Code cuts a title to 192 and a message to 2048 before encoding, and limits
  an id to 32 characters of `A-Za-z0-9_.+-`.
- A report without `id` replaces the root record whole. A report with `id`
  sets that record and leaves the root alone. `state=clear` removes the
  root record (the status goes to null), and `state=clear:id=<id>` removes
  one record (`osc7501.events.jsonl:2` to `:10`).
- `ESC ] 7501 ; ? ESC \` asks what the terminal reads. The probe script
  sent it and printed what came back on stdin. `hc read` of that terminal
  showed (not saved as a fixture):

  ```
  reply: "\u001b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\u001b\\"
  ```

- Plain-text `msg` values are dropped. The probe sent
  `:state=blocked:kind=permission:msg=approve Bash: touch x.txt:app=agent-chat`,
  and `hc get <terminal> --json` then showed `"status":{"app":"agent-chat","kind":"permission","state":"blocked"}`,
  with no `msg`. A later probe sent `msg=busy` and `msg=two words here`,
  and no status event carried a `msg` (not saved as a fixture).
- Fields joined with `;` are not read. A first probe sent six reports such
  as `state=working;app=agent-chat;title=Spike host` and
  `state=idle;app=agent-chat`. `hc read` showed all six printed, and `hc
  get <terminal> --json` still showed `"reported":false,"status":null`
  (not saved as a fixture).
- A report of `state=<s>` alone, as in the notification-badge recipe, works
  (`state=idle` gave `"status":{"state":"idle"}` in the same probes).

### Does a labelled hc terminal show in Herdr's agent list?

No. A terminal started with `hc run --bg --no-parent --label
agent-chat.session=spike -- node <script>` that reported `blocked` was
recorded by the core: `hc get --json` showed
`"status":{"app":"agent-chat","kind":"permission","state":"blocked","title":"Spike host"}`
and `"parent":null`. But `herdr-app ls`, which lists every pane's terminal
and its sub-agents, did not name it: with the terminal's address `t35`,
`herdr-app ls > applist.json; grep -c '"t35"' applist.json` printed `0`
(not saved as a fixture). Herdr's own notes for agents explain why:
`agents()` lists terminals in panes, and Herdr shows only terminals labelled
`herdr.space=<id>` and `herdr.tab=<id>`, or sub-agents of a terminal in a
tab. So the host's status reaches Herdr's list only with those labels
(which give it a pane in that tab) or with a parent in the chat's tab. The
spike did not test either, because both change the user's open window.

## Settings files

Copies of `~/.claude/settings.json` and `~/.claude.json` were taken before
the first session. After the last one, `shasum` gave the same SHA-1 for
each file and its copy (`f54d53b4…` for `settings.json`, `bc43ec8a…` for
`.claude.json`), and `cmp -s` of `settings.json` and its copy succeeded.

## What user settings change

The spike left user settings out. A host that loads them, as the SDK does
by default, can get a different session:

- A user's settings can set `permissions.defaultMode: auto`. Then a session
  started with no `permissionMode` runs in auto mode, and most calls never
  reach `canUseTool`. Pass `permissionMode: 'default'` to get requests.
- A user's settings can set a `model`, which changes the default model.
- A user's plugins add commands and skills to `initialize` and `init`, and
  a user's hooks run in the session.
- The account's claude.ai connectors appear in `init` whatever
  `settingSources` says: `mcp_servers` lists them with `source:
  'claudeai'`, and `tools` lists their `mcp__claude_ai_*` tools
  (`plain.wire.jsonl:6`, `bash.wire.jsonl:67`).
