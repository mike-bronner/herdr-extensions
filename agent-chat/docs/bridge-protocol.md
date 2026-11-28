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
  messages/<terminal>.json        written by the hook
  sessions/<terminal>.json        written by the hook
  panels/<terminal>/<panel>.json  written by the mod, read by people
  notes/<terminal>.json           written by the mod, read by people
```

- The folder sits under `~/.config/herdr-app`, the one place a mod can write.
  It is not `data/` or `shared.json`, which Herdr owns. It is not inside
  `mods/`, because Herdr reloads a mod when a file in its folder changes.
- The hooks make `questions/`, `messages/` and `sessions/` when they write to
  them. They never make `~/.config/herdr-app` itself. When that folder is
  missing, Herdr is not installed, and the hooks do nothing. The mod makes
  `agent-chat/`, `panels/<terminal>/` and `notes/` before it writes there.
- `<id>` is the `tool_use_id` of the `AskUserQuestion` call, such as
  `toolu_01AbC`. It is unique per call.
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

A cancel with Esc runs no hook at all: neither `PostToolUse`,
`PostToolUseFailure` nor `Stop`. An answer runs `PostToolUse` and then `Stop`.
Both were measured on Claude Code 2.1.332. So a cancelled question goes when
an open panel reads the transcript, or else at the terminal's next `Stop` or
`SessionStart`.

## Answering from the card

The card offers "Send answer", "Cancel question" and "Answer in terminal".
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
   answers.
5. **Post-check.** The transcript must hold the call's `tool_result` within
   15 s: its `toolUseResult.answers` match the card's answers, or it is an
   error for a cancel.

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
  card the panel has drawn and still shows. While the Herdr window is hidden
  (`window().visible` is false), `showing` lists every open question of the
  terminal that the panel has read, drawn or not.
- On screen means all of these hold: Herdr has a window, the panel's pane is
  in the shown tab of the shown space, and no other pane of that tab is
  zoomed. A panel that does not know its own pane counts as off screen, and
  says so in the panel.
- Panels record which chat pane shows which terminal in the Herdr shared
  value `agent-chat.panes`, as `{ "<terminal>": ["<pane>", ...] }`. The
  launcher records the pane its split made, and a panel records the pane
  it knows on each beat. Each pane
  belongs to one terminal, and panes Herdr no longer lists drop out.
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
  "panel": "mwz1n78p-1hm3v75", "reason": "tab hidden" }] }`. It writes an
  entry only when the reason changes, and the file keeps the last 100
  entries. The reasons are `beating`, `no window`, `pane unknown`,
  `tab hidden`, `other pane zoomed`, `pulse stuck` (a beat ran longer than
  5 s), `cards slow` (the question read took longer than 1 s), `write
  failed` and `closed`.
- When the panel goes off screen, or closes, it deletes its own beat file.
  A copy that stops without closing, such as after a reload or a crash,
  leaves a file that goes stale.
- When a panel starts, it deletes each beat file of its terminal whose `at`
  is more than 60 seconds old, so stopped copies leave nothing behind.

The first time a panel lists a question, it alerts Mike once for that card.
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
terminal before the first turn ends.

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
once. The `AskUserQuestion` call goes on to the terminal dialog as usual.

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

## Timing

| What | Value |
|---|---|
| `PreToolUse`, `PostToolUse`, `Stop` and `SessionStart` timeout in `hooks.json` | 10 s |
| Panel beat interval (mod) | 500 ms |
| Old beat files removed after | 60 s |
| `hc keys` holds a key after Mike's last keystroke | 3 s |
| Card waits for the dialog to show each step | 4 s |
| Card waits for Claude's result after the last key | 15 s |
| Card polls the screen and the transcript | 150 ms |

## Watching for changes

`watchFolder` on the absolute path of `agent-chat` tells the mod when a file
in `questions`, `messages` or `sessions` arrives or goes. Ignore changes under
`panels` and `notes`, which the mod writes itself. Read the folder once when the watch starts,
and again on each change. Keep a slow timer as a fallback, because Herdr can
reclaim an idle watch.
