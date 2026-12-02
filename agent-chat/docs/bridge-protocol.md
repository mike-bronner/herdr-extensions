# Bridge protocol

The Claude Code plugin in `plugin/` and the Herdr mod talk through files in
one folder. This page is the contract. A mod built against it needs nothing
from the hook code.

Protocol version: **1**. Every file below carries `"protocol": 1`, except
the panel beat, which carries `"protocol": 2`. A reader ignores a file of
another version.

## The folder

```
~/.config/herdr-app/agent-chat/
  questions/<id>.json             written by the hook
  permissions/<id>.json           written by the hook
  calls/<terminal>/<agent>.json   written by the hook, read by the hook
  messages/<terminal>.json        written by the hook
  sessions/<terminal>.json        written by the hook
  panels/<terminal>/<panel>.json  written by the mod, read by people
  notes/<terminal>.json           written by the mod, read by people
```

- The folder sits under `~/.config/herdr-app`, the one place a mod can write.
  It is not `data/` or `shared.json`, which Herdr owns. It is not inside
  `mods/`, because Herdr reloads a mod when a file in its folder changes.
- The hooks make `questions/`, `permissions/`, `calls/`, `messages/` and
  `sessions/` when they write to them. They never make `~/.config/herdr-app` itself. When that folder is
  missing, Herdr is not installed, and the hooks do nothing. The mod makes
  `agent-chat/`, `panels/<terminal>/` and `notes/` before it writes there.
- `<id>` is the `tool_use_id` of the `AskUserQuestion` call, or of the call
  that waits on a permission prompt, such as `toolu_01AbC`. It is unique per
  call.
- `<agent>` is the sub-agent's `agent_id`, or `main` for the session's own
  calls.
- `<terminal>` is the Herdr terminal address from `HC_TERMINAL_ID`, such as
  `t1y`.
- `<panel>` names one running copy of the chat panel. The copy picks it when
  it starts, such as `mi3k2x-1v8a0c`, and keeps it until it ends.
- All three are plain names: letters, digits, `_` and `-`, at most 128
  characters. When `<id>` or `<terminal>` is anything else, the hooks do
  nothing.
- Every file is JSON in UTF-8. Read only names that end in `.json`. Every
  writer replaces a file atomically. The hooks write a temporary file in the
  same folder, with a name that does not end in `.json`, and then rename it
  into place. The mod writes with Herdr's `writeTextFile`, which replaces a
  file atomically. So a reader never sees half a file.
- Times are milliseconds since the Unix epoch, as `Date.now()` gives them.

## How a question flows

1. Claude Code calls `AskUserQuestion`. The `PreToolUse` hook writes
   `questions/<id>.json` and exits at once. It prints nothing, so Claude Code
   shows its terminal dialog at once, as it does without the plugin. The hook
   never holds the call and never answers it.
2. Every chat panel that shows the asking terminal reads the file and shows
   the question as a card. A panel that opens later still finds it.
3. Mike answers in the terminal dialog or on the card. The card answers by
   typing into the terminal dialog, as the section below describes. There is
   no deadline: the dialog and the card both stay until one of them answers.
4. When Claude has the answer or the cancel, the question file goes, and the
   card goes with it.

Herdr marks the terminal `blocked` and plays its "needs you" alert as soon as
the dialog shows. That happens before a card can act, and it is expected.

## Question

```json
{
  "protocol": 1,
  "id": "toolu_01AbC",
  "terminal": "t1y",
  "session_id": "5f0c…",
  "cwd": "/Users/you/Developer/project",
  "transcript_path": "/Users/you/.claude/projects/…/5f0c….jsonl",
  "asked_at": 1795430400000,
  "questions": [
    {
      "question": "Which framework?",
      "header": "Framework",
      "multiSelect": false,
      "options": [
        { "label": "React", "description": "Component library" },
        { "label": "Vue", "description": "Progressive framework" }
      ]
    }
  ]
}
```

- `cwd` and `transcript_path` are optional. They are absent when Claude Code
  does not send them. Every other field is always there.
- `questions` is the tool's own `questions` array, unchanged, with every field
  Claude Code sent, previews included.
- Each question text is unique within one call. The hook writes no file for a
  call with a repeated or empty question text.
- The hook writes the file whether or not a chat panel runs.
- The question has no deadline. A reader ignores the `expires_at` and `pid`
  fields that an older hook wrote.

To find the questions for a pane, match `terminal` to the pane's terminal.
Never show a question in a pane of another terminal, and never type into
another terminal for it.

### When the question file goes

A question file that disappears is no longer open. These remove it:

- The `PostToolUse` hook, as soon as Claude has the answer, from the card or
  from the terminal. It removes only `questions/<id>.json` of its own call,
  and only when the file names its own terminal.
- The `Stop` hook at the end of every turn, and the `SessionStart` hook when a
  session starts. Each removes every question file of its own terminal,
  because no dialog of the main session stays open past either one. `Stop`
  keeps the files when its input lists any `background_tasks`, because a
  background agent may still have its dialog open. Claude Code sends that
  field as an array of `{ id, type, status, description, command }`.
- The chat panel, once the session's transcript holds the call's
  `tool_result`, answered or cancelled. Claude Code writes the
  `AskUserQuestion` call to the transcript only after it has the answer, so
  the result arrives with the call. The panel also removes a settled question
  file whenever it reads the questions, such as when it starts.
- The chat panel, when it starts and every 5 s while the window shows, for a
  question of any terminal that is gone. A terminal is gone when `terminals()`
  no longer lists it as live and running Claude Code, or when the question's
  `session_id` is not the one in that terminal's `sessions/<terminal>.json`.
  This clears the file of a terminal that closed, or of a Claude that was
  killed, while its dialog was open. When `terminals()` is empty, or the
  session record is missing or unreadable, the panel removes nothing.

The panel drops a card as soon as its file goes or the transcript holds the
call's `tool_result`, also while the card's typing run is still going.
Normally one read of the question files runs at a time. A load that comes
while one runs makes that read run once more when it ends, and its caller
waits 5 s at most. A read still running after 5 s is left to finish on its
own, and the next load starts a new read. At most one read is left that way.
While it and the new read both run, a load starts nothing, and the panel
notes `cards held`. A late read still updates the cards, unless a newer
read already did or the panel dropped a card after it started. A card whose answer the card itself confirmed stays dropped until
its file goes or the transcript holds its result, even when the delete of
its file hangs.

A cancel with Esc runs no hook at all: neither `PostToolUse`,
`PostToolUseFailure` nor `Stop`. An answer runs `PostToolUse` and then `Stop`.
Both were measured on Claude Code 2.1.332. So a cancelled question goes when
an open panel reads the transcript, or else at the terminal's next `Stop` or
`SessionStart`.

## Answering from the card

The card offers "Send answer", "Cancel question" and "Answer in terminal".
A card with several questions shows one question per tab, as the dialog does,
and its last tab, "Submit", lists the answers and offers "Submit answers" and
"Cancel" in place of the first two. Moving between the card's tabs types
nothing. The card types every answer in one run when Mike submits, so the
dialog is still untouched at the pre-check below.
"Answer in terminal" only moves the focus to the terminal, and the card stays
until the dialog is answered there.

The card types into the terminal dialog with `hc`, through Herdr's
`herdr.hc`. It types only into the terminal named in the question file. The
moves below were measured on Claude Code 2.1.332:

| Answer | Keys |
|---|---|
| Single-select | The option's digit |
| Single-select, typed text | Digit n+1 (Type something), then `hc send <t> <text> --force` |
| Multi-select | Each option's digit to toggle it, `down` to the Submit row, `enter` |
| Multi-select, typed text | The toggles, then `send --force`, then `enter` when its row is not checked, then `down` to Submit and `enter` |
| Several questions | Each question's keys in turn, then `1` on Review your answers |
| One multi-select question | Its keys, then `1` on Review your answers |
| Cancel | `esc` |

`n` is the number of options in that question. `hc keys` takes named keys and
digits but no text, so typed text goes through `hc send`, which pastes the
text and presses Enter. Without `--force`, `hc send` refuses a blocked
terminal.

The card runs these guards, and stops at the first one that fails:

1. **Pre-check.** `hc get` shows the status `blocked`, kind `question`, with a
   `msg` that names the first question. The card records the turn. `hc read`
   shows the dialog: the question text above the option rows, wrapped or not
   (Claude Code draws a wrapped question with a `│` bar on each line), and the option labels in order above "Esc to cancel", with the tab row for
   several questions. The dialog must be untouched: the cursor on option 1, no
   option checked, no typed text and no answered tab.
2. **Before each key.** The card presses `f12` first. It is a no-op in the
   dialog, and `hc keys` holds it until 3 s after Mike's last keystroke in the
   terminal. Then the card reads the screen, which must match the screen it
   last read, and then the status, which must still be `blocked` on a
   question with the same turn. Only then does it send the key.
3. **After each key.** The reply must show the status `blocked` with the same
   turn, except after the key that ends the dialog.
4. **Review.** Before it presses `1`, the review lines must match the card's
   answers. The review draws a wrapped question with the same `│` bar, and
   the card reads any line that starts with the bar, at any spacing, as
   question text.
5. **Post-check.** The transcript must hold the call's `tool_result` within
   15 s: its `toolUseResult.answers` match the card's answers, or it is an
   error for a cancel.
6. **Deadline.** A run of any card, question or approval, that has not ended
   after 90 s stops with "the typing did not finish in time". If a call of
   that run returns later, the run sends no further key.

When a guard fails before the first key, the card says it typed nothing and
leaves the question to the terminal. When one fails later, the card says the
dialog may hold part of the answer. The card then offers only "Answer in
terminal", which moves the focus to the terminal. It never types into that
dialog again, because the dialog is no longer untouched.

The card's answers follow the tool's own format. Single-select gives the
option's `label`, or the typed text in its place. Multi-select gives the chosen
labels in option order, then the typed text, joined with `", "`, such as
`"Lint, Tests"`.

**Remaining risk.** The status check is the last call before each key. If Mike
closes the dialog after that check and before a typed text arrives, the paste
lands in Claude Code's prompt, and its Enter sends the text as a new prompt.
The gap is one `hc` round trip: about 40 ms for `hc keys` measured from a
shell. Through `herdr.hc` it was not measured.
A digit or a named key that arrives late is checked by the reply in guard 3.

## How a permission prompt flows

1. Claude Code is about to call a tool. The `PreToolUse` hook for every tool
   replaces `calls/<terminal>/<agent>.json` with the call: its `tool_use_id`,
   `tool_name` and `tool_input`. Each agent runs its calls one at a time, so
   this file holds the agent's call in progress.
2. When Claude Code is about to show a permission prompt for the call, the
   `PermissionRequest` hook runs. Its input carries no `tool_use_id`. The hook
   matches it to the call record of its agent: the same session, the same
   `agent_id`, the same `tool_name` and the same `tool_input`, compared key by
   key. On a match it writes `permissions/<id>.json` and exits at once. On no
   match it writes nothing.
3. The hook prints nothing, so it never allows, denies or holds the call.
   Claude Code shows its prompt as it does without the plugin. A closed or
   broken panel leaves the prompt as it is.
4. A chat panel for the terminal reads the file. It shows an approval card
   only once Herdr reports the terminal blocked on this prompt, because
   another `PermissionRequest` hook can decide the request, and then no
   prompt shows. It reads the option labels from the terminal screen,
   because the labels differ by tool and by rule, and the hook input does not
   hold them.
5. Mike answers in the terminal or on the card. The card goes when the
   prompt is answered or rejected in either place.

`PermissionRequest` fires only when a prompt will show, about 50 ms after
`PreToolUse`. It also fires for `AskUserQuestion`, which has its own card, so
neither hook writes anything for `AskUserQuestion`. Claude Code's folder-trust
dialog also makes Herdr report a permission, but no hook runs for it, so it
gets no card. All of this was measured on Claude Code 2.1.332.

## Call

```json
{
  "protocol": 1,
  "terminal": "t1y",
  "session_id": "5f0c…",
  "agent_id": null,
  "tool_use_id": "toolu_01AbC",
  "tool_name": "Bash",
  "tool_input": { "command": "npm publish", "description": "Publish" },
  "at": 1795430400000
}
```

- `agent_id` is `null` for the session's own calls.
- The hooks write it, and the permission file, with mode `0600`, because
  both hold the call's full input.
- Only the hooks use the record. The mod reads it only to sweep it.
- When the hook replaces an agent's call record, it removes the permission
  file of the call before, because that call is past its prompt.
- The `Stop` hook removes `calls/<terminal>/` when its input lists no
  `background_tasks`, by the same rule as for questions. The `SessionStart`
  hook removes it too.
- The chat panel sweeps the records of a gone terminal or an old session,
  as it sweeps questions, and removes a terminal's folder once it is empty.

## Permission

```json
{
  "protocol": 1,
  "id": "toolu_01AbC",
  "terminal": "t1y",
  "session_id": "5f0c…",
  "agent_id": "a7cc4e959ec4f3d1f",
  "agent_type": "general-purpose",
  "cwd": "/Users/you/Developer/project",
  "transcript_path": "/Users/you/.claude/projects/…/5f0c….jsonl",
  "asked_at": 1795430400000,
  "tool_name": "Bash",
  "tool_input": { "command": "npm publish", "description": "Publish" }
}
```

- `agent_id` and `agent_type` are there only for a sub-agent's call.
- `cwd` and `transcript_path` are optional, as in a question.
- `tool_input` is the tool's own input, unchanged.
- The file holds no option labels. Claude Code's `permission_suggestions` do
  not match the options on screen, so the hook does not copy them.

### When the permission file goes

- The `PreToolUse` hook of the agent's next call, as above.
- The `Stop` hook and the `SessionStart` hook, by the same rules as for
  questions. `SessionStart` also removes the terminal's call records.
- The chat panel, once the transcript holds the call's `tool_result`. A
  sub-agent's result is in `subagents/agent-<agent_id>.jsonl` beside the
  session transcript.
- The chat panel, when the prompt has left the terminal for 3 checks in a
  row, 1 s apart. Once the card has read its prompt, the prompt has left when
  the terminal is no longer blocked on a permission with the card's `msg`.
  Before that, it has left when the terminal is not blocked at all and the
  file is more than 5 s old. An unreadable status counts as not left.
- The chat panel's sweep for gone terminals and sessions, as for questions.

A plain No or Esc in the terminal runs no hook at all, so the last three
paths clear that card.

## Answering a permission from the card

The card shows each option of the prompt with its number and label, as the
screen shows them. A label that wraps onto a second line is read as one
label. An option that saves a permission rule ("don't ask again", "always
allow") or switches the permission mode carries a warning on the card.

When the prompt shows "Tab to amend", the card adds a row to type a note to
Claude after the first option when it reads exactly `Yes`, and after the last
option when it reads exactly `No`.

| Answer | Keys |
|---|---|
| An option | Its digit, which picks the row at once |
| Yes with a note | `tab` on row 1, then `hc send <t> <text> --force` |
| No with a note | `down` to the No row, one row at a time, then `tab`, then `hc send <t> <text> --force` |

After `tab`, the row reads "Yes, and tell Claude what to do next" or "No,
and tell Claude what to do differently". The card waits for that row under
the cursor before it sends the text. Esc and plain No both reject the call.

The card runs these guards, and stops at the first one that fails:

1. **Pre-check.** `hc get` shows the status `blocked`, kind `permission`,
   with the `msg` Herdr builds from the call, and a finite turn. The card
   records the turn. The `msg` is checked for these tools:

   | Tool | `msg` | On screen |
   |---|---|---|
   | `Bash` | `approve Bash: <command lines, trimmed, joined by a space>` | The command, with spaces and `│` removed on both sides |
   | `Write` | `approve Write: <file_path>` | The file name |
   | `Edit` | `approve Update: <file_path>` | The file name |
   | `mcp__<server>__<tool>` | `approve <server> - <tool> (MCP)` | Each `key: <JSON value>` of the input |

   For any other tool the card shows the call and offers only "Answer in
   terminal". `hc read` shows the prompt: the block from the last `─` rule
   to "Esc to cancel", with a "Do you want" line and the call's input above
   it. The title line says "· from the <agent_type> agent" for a sub-agent's
   prompt and nothing like it for the session's own. The options are numbered
   1 to n, with n from 2 to 9, and their labels match the card's. The cursor
   is on option 1, and no option reads "and tell Claude what to do".
2. **Before each key.** The `f12` barrier, then the screen, which must
   match the screen last read, then the status, which must still be
   `blocked` on a permission with the same `msg` and turn. Only then does the
   card send the key.
3. **After each key.** The reply must show the status `blocked` with the
   same turn, except after the key that ends the prompt.
4. **Post-check.** Within 15 s, either the transcript holds the call's
   `tool_result` with a `permissionDecision` of `accept` for a Yes or
   `reject` for a No, or the terminal is no longer blocked on this prompt. A
   plain No writes its `tool_result` with no `permissionDecision`. An
   approved call writes its `tool_result` only when the tool ends, so the
   prompt leaving the terminal also counts.

A note to Claude that is empty, holds a line break or starts with a dash is
not typed. When a guard fails, the card says what it typed, as a question
card does, and offers only "Answer in terminal".

**Remaining risk.** Two sub-agents of the same type that ask for the same
call with the same input show the same prompt, and the card cannot tell them
apart. The paste gap described for questions applies to a note to Claude
too.

## Panel beat

The beat is a record of which panels show which terminal, and what each
panel shows. The hooks never read it. It and the notes below exist for
reading after the fact, such as when a card does not show.

```json
{ "protocol": 2, "terminal": "t1y", "at": 1795430400000, "showing": ["toolu_01AbC"] }
```

The beat carries protocol 2 on purpose. A session started before the plugin
update still runs the 0.1.0 `AskUserQuestion` hook, which holds a call while a
protocol-1 beat lists it. That hook reads a protocol-2 beat as no panel, so it
gives up at once and the terminal dialog shows.

- A panel copy writes `panels/<terminal>/<panel>.json` every **500 ms**
  while its pane is on screen, with `at` set to `Date.now()`. `terminal` is
  the terminal the panel shows. `showing` lists the `id` of every question
  and approval card the panel has drawn and still shows. While the Herdr
  window is hidden (`window().visible` is false), `showing` lists every open
  question and permission of the terminal that the panel has read, drawn or
  not.
- On screen means all of these hold: Herdr has a window, the panel's pane is
  in the shown tab of the shown space, and no other pane of that tab is
  zoomed. A panel that does not know its own pane counts as off screen, and
  says so in the panel.
- Panels record which chat pane shows which terminal in the Herdr shared
  value `agent-chat.panes`, as `{ "<terminal>": ["<pane>", ...] }`. The
  header copy that ran **Agent chat (terminal)** records the pane its split made, and a panel records the pane
  it knows on each beat. Each pane
  belongs to one terminal, and panes Herdr no longer lists drop out.
- The `agent-chat-pane` header reads `agent-chat.panes` both ways to pair a
  terminal pane with a chat pane in the same tab. It writes one more shared
  value, `agent-chat.latest`, as `{ "pane": "<chat pane>", "at": <ms> }`,
  which jumps that panel to its newest row once per `at`. Only the header
  copy of the focused pane acts on the switch key. On a hosted chat pane it
  also writes `agent-chat.switch`, and on a terminal pane its Chat writes
  `agent-chat.takeover` and `agent-chat.taking` (see host-protocol.md,
  "Switch between chat and terminal").
- On every beat a panel checks its pane. It keeps the pane it knows while
  Herdr lists it as a chat pane and the record does not give it to another
  terminal. Otherwise it takes the one pane recorded for its terminal, or
  the only chat pane Herdr lists when no other terminal claims it. In every
  other case it does not guess. It shows the notice, and clicking the
  notice teaches it the pane. The pane is where an alert's toast sends the
  focus.
- A beat that does not finish within 5 seconds no longer holds the next
  one back, and a slow read of the questions delays a beat by 1 second at
  most.
- Each panel notes why it beats or stops in `notes/<terminal>.json`:
  `{ "protocol": 1, "terminal": "t1y", "entries": [{ "at": 1795430400000,
  "panel": "mwz1n78p-1hm3v75", "reason": "tab hidden" }] }`. The file keeps
  the last 100 entries. The beat reasons are `beating`, `no window`,
  `pane unknown`, `tab hidden`, `other pane zoomed`, `pulse stuck` (a beat
  ran longer than 5 s), `cards slow` (the question read took longer than
  1 s), `write failed` and `closed`. The panel also writes `cards held` once
  for each read that holds a load back, as described in "When the question
  file goes".
- Only the beat reasons and `agents running` are written once per change.
  `cards slow` is written once each time the question read turns slow. The
  press reasons below are written on every press.
- The panel also notes each press of a card's **Send answer** or **Submit
  answers**, and how each typing run ended. These entries carry three more
  fields: `card` (the call's id), `how` and `outcome`. A field of the entry
  never replaces `at`, `panel` or `reason`.
  - `send press`: the press itself. `how` is `click` or `key`. `outcome`
    is `sending`, `unanswered` (a question has no answer yet) or `busy` (the
    card is typing already). A stopped card shows no Send stop, so it
    notes no press.
  - `send result`: how a typing run ended, with no `how`. Every run writes
    one: an answer, a cancel, and an approval pick or note. `outcome` is `sent`,
    `stopped: <why>`, `closed: <why>` (the card went while its run failed or
    ran out of time, with `the card closed` when the card went first),
    `still typing`, `not typed` or `unanswered`.
  - `card press`: a press on a card the panel no longer holds. `how` is
    `click`, `key` or `send`, and `outcome` is `no open card`.
- The panel notes `agents running` each time the set of running rows in
  its agents list changes, and not on a redraw that leaves the set as it
  was. The entry carries `terminal`, `transcript` (the session file the
  pane follows, or `null`) and `rows`. Each row holds `id`, `type`,
  `description`, `lead` (`true` for the Claude entry) and `waiting` (why
  the Claude entry waits, or `null`). A list that stops running anything
  writes an entry with no rows.
  When the pane follows a new session after it noted running rows, the
  next draw writes an entry with the new `transcript`, even when the rows
  match.
- The panel notes `feed read failed` each time a read of the session
  transcript, a sub-agent transcript or a meta file fails or throws, a meta
  file holds JSON that does not parse, or the sub-agent folder listing
  fails. The entry carries `terminal`, `file` (the path it read) and
  `error` (the error's message). A missing file or folder is not noted,
  and neither is a read that runs out of time.
  - A sub-agent file, a meta file or the listing that fails is tried again
    on each later change, four times at most. After that it is tried only
    on a change that names it, and it is not noted again until a read of
    it works.
  - A line whose handling throws costs only that line. The rest of the
    file is still read.
- The panel notes `keys` once when it opens if Herdr refuses the command
  list's key bindings. The entry carries `error` (the refusal's message).
  The panel still opens, but Up, Down, Tab and Esc then stay the text
  area's own keys while the list is open.
- When the panel goes off screen, or closes, it deletes its own beat file.
  A copy that stops without closing, such as after a reload or a crash,
  leaves a file that goes stale.
- When a panel starts, it deletes each beat file of its terminal whose `at`
  is more than 60 seconds old, so stopped copies leave nothing behind.

The first time a panel lists a card, it alerts Mike once for that card. A
panel lists an approval card only once Herdr has reported its prompt, so a
request that another hook decided alerts nothing.
It plays Herdr's `blocked` sound. It also posts a toast whose click focuses
the panel's pane, unless the window is both visible and active. When Herdr
already shows the terminal's agent as `blocked`, Herdr has alerted for it,
and the panel adds neither.

## Final message

The `Stop` hook writes `messages/<terminal>.json` at the end of every turn,
whether or not the mod runs, so a mod that starts later still finds the last
message.

```json
{
  "protocol": 1,
  "terminal": "t1y",
  "session_id": "5f0c…",
  "cwd": "/Users/you/Developer/project",
  "transcript_path": "/Users/you/.claude/projects/…/5f0c….jsonl",
  "at": 1795430400000,
  "message": "## Done\n\nThe tests pass."
}
```

- `session_id`, `cwd` and `transcript_path` are optional. They are absent
  when Claude Code does not send them.
- `at` is the change key. A file with a new `at` holds a new message.
- `message` is Claude Code's `last_assistant_message`: the full final text of
  the turn, Markdown intact.
- Each turn replaces the file for its terminal. Other terminals' files stay as
  they are.
- A turn with an empty final text writes nothing, so the last message stays.
- `session_id` tells a new session in the same terminal from the old one.

## Session

The `SessionStart` hook writes `sessions/<terminal>.json` when an interactive
session starts in a Herdr terminal: a new session, a resume, a `/clear` or a
compaction. The panel reads it to find the transcript of the session in its
terminal before the first turn ends. Continue in chat, and the pane
header's Chat switch, read its `session_id` and `cwd` to resume the
terminal's last session in a chat (host-protocol.md, "Continue in chat
(D9)" and "Chat, from a terminal pane").

```json
{
  "protocol": 1,
  "terminal": "t1y",
  "session_id": "5f0c…",
  "cwd": "/Users/you/Developer/project",
  "transcript_path": "/Users/you/.claude/projects/…/5f0c….jsonl",
  "source": "startup",
  "at": 1795430400000
}
```

- `cwd` and `source` are optional. They are absent when Claude Code does not
  send them. `source` is Claude Code's own word, such as `startup`, `resume`,
  `clear` or `compact`.
- The hook writes nothing when `session_id` or `transcript_path` is missing
  or empty.
- Each start replaces the file for its terminal. Other terminals' files stay
  as they are.
- The hook prints nothing, so Claude gets no added context from it.
- The transcript file may not exist yet: Claude Code writes it with the first
  message.

To find a pane's transcript, read `sessions/<terminal>.json` and
`messages/<terminal>.json`, and take the `transcript_path` of the one with
the larger `at`. A record for a session that ended stays in place, so check
that the terminal still runs Claude Code before you show it.

## When the hooks do nothing

In each case below, every hook prints nothing, writes nothing and exits at
once. The `AskUserQuestion` call goes on to the terminal dialog, and a
permission prompt to the terminal, as usual.

- `HC_TERMINAL_ID` is not set, as outside Herdr, or is not a plain name.
- `CLAUDE_CODE_ENTRYPOINT` is not `cli`. An interactive session gets `cli`. A
  headless `claude -p` run started from a Herdr terminal inherits that
  terminal's `HC_TERMINAL_ID` but gets `sdk-cli`, measured on Claude Code
  2.1.332. So a headless run never overwrites the terminal's message or
  session record, never clears its questions, and never writes a question in
  the terminal's name.
- `~/.config/herdr-app` does not exist.
- `node` is not on the hook's `PATH`.
- The input is not JSON.

The `AskUserQuestion` hook also writes nothing for a call that is not a
well-formed `AskUserQuestion`: no `tool_use_id`, no `session_id`, no
questions, or a repeated or empty question text.

The call hook and the `PermissionRequest` hook write nothing for
`AskUserQuestion`, for a call with no `session_id`, a `tool_input` that is not
an object, or an `agent_id` or `tool_use_id` that is not a plain name. The
`PermissionRequest` hook also writes nothing when the request matches no call
record.

## Timing

| What | Value |
|---|---|
| `PreToolUse`, `PermissionRequest`, `PostToolUse`, `Stop` and `SessionStart` timeout in `hooks.json` | 10 s |
| Panel checks an approval card's prompt | 1 s |
| Approval card goes after the prompt has left for | 3 checks |
| An unread approval card counts as left only after | 5 s |
| Panel beat interval (mod) | 500 ms |
| Old beat files removed after | 60 s |
| `hc keys` holds a key after Mike's last keystroke | 3 s |
| Card waits for the dialog to show each step | 4 s |
| Card waits for Claude's result after the last key | 15 s |
| A card's typing run stops after | 90 s |
| A caller waits for a question read for at most | 5 s |
| Card polls the screen and the transcript | 150 ms |

## Watching for changes

`watchFolder` on the absolute path of `agent-chat` tells the mod when a file
in `questions`, `permissions`, `messages` or `sessions` arrives or goes. Ignore changes under
`panels` and `notes`, which the mod writes itself. Read the folder once when the watch starts,
and again on each change. Keep a slow timer as a fallback, because Herdr can
reclaim an idle watch.
