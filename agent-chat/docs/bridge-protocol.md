# Bridge protocol

The Claude Code plugin in `plugin/` and the Herdr mod talk through files in
one folder. This page is the contract. A mod built against it needs nothing
from the hook code.

Protocol version: **1**. Every file below carries `"protocol": 1`. The hook
treats a panel beat of another version as stale, and refuses an answer of
another version.

## The folder

```
~/.config/herdr-app/agent-chat/
  panels/<terminal>/<panel>.json  written by the mod
  questions/<id>.json             written by the hook
  answers/<id>.json               written by the mod
  messages/<terminal>.json        written by the hook
  sessions/<terminal>.json        written by the hook
```

- The folder sits under `~/.config/herdr-app`, the one place a mod can write.
  It is not `data/` or `shared.json`, which Herdr owns. It is not inside
  `mods/`, because Herdr reloads a mod when a file in its folder changes.
- The mod makes `agent-chat/` and `panels/<terminal>/` before it writes its
  first beat. On a fresh install nothing else has made them yet, and the hooks
  ask the mod nothing until a beat exists.
- The hooks make `questions/`, `answers/`, `messages/` and `sessions/` when
  they write to them. They never make `~/.config/herdr-app` itself. When that
  folder is missing, Herdr is not installed, and the hooks do nothing.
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

## Panel beat

A question goes to the mod only while a chat panel that shows the asking
terminal is on screen. Each such panel says so in its own beat file.

```json
{ "protocol": 1, "terminal": "t1y", "at": 1795430400000, "showing": ["toolu_01AbC"] }
```

- A panel copy writes `panels/<terminal>/<panel>.json` every **500 ms**
  while its pane is on screen, with `at` set to `Date.now()`. `terminal` is
  the terminal the panel shows. `showing` lists the `id` of every question
  card the panel has drawn and still shows.
- While the Herdr window is hidden (`window().visible` is false: minimized,
  covered, on another Space or on a sleeping display), `showing` lists every
  open question of the terminal that the panel has read, drawn or not. The
  card then waits in the panel for Mike to come back, and does not move to
  the terminal dialog. Only the hook's deadline ends that wait.
- On screen means all of these hold: Herdr has a window, the panel's pane is
  in the shown tab of the shown space, and no other pane of that tab is
  zoomed. A panel that does not know its own pane yet counts as off screen.
  It learns its pane when it starts as the only chat pane in the shown tab,
  or when it next has the keyboard.
- When the panel goes off screen, or closes, it deletes its own beat file.
  A copy that stops without closing, such as after a reload or a crash,
  leaves a file that goes stale.
- A beat is fresh when its `protocol` is 1, its `terminal` matches, and
  `-250 <= now - at <= 1500`. The hook reads its clock after it reads the
  beats, and the 250 ms allows for a small step of the clock. Any other
  beat, a missing one and one that does not parse count as no beat.
- When a panel starts, it deletes each beat file of its terminal whose `at`
  is more than 60 seconds old, so stopped copies leave nothing behind.

The hook reads every beat for its terminal:

- **No fresh beat** when the call arrives: the hook writes nothing, and the
  terminal dialog shows at once.
- **No fresh beat** while it waits: the dialog shows within 100 ms.
- **Fresh beats, none listing the question**, more than **1500 ms** after
  the hook wrote it: the dialog shows. A panel that is alive but does not show
  this question, such as one that cannot read it, gives it back this way.
- **A fresh beat that lists the question**: the hook keeps waiting.

So a question that no panel shows reaches the terminal dialog within about
1600 ms of the call. A panel that goes off screen or closes gives it back
within about 600 ms. A copy that stops without closing gives it back within
about 1600 ms of its last beat. A session never waits on a panel that is not
on screen. A hidden Herdr window does not count as off screen: its card waits
until the 540 s deadline, and then the terminal dialog shows.

The first time a panel lists a question, it alerts Mike once for that card.
It plays Herdr's `blocked` sound. It also posts a toast whose click focuses
the panel's pane, unless the window is both visible and active. When Herdr
already shows the terminal's agent as `blocked`, Herdr has alerted for it,
and the panel adds neither.

## Question

The hook writes `questions/<id>.json` when Claude Code calls `AskUserQuestion`
and a fresh panel beat exists for its terminal.

```json
{
  "protocol": 1,
  "id": "toolu_01AbC",
  "terminal": "t1y",
  "session_id": "5f0c…",
  "cwd": "/Users/mike/Developer/project",
  "transcript_path": "/Users/mike/.claude/projects/…/5f0c….jsonl",
  "asked_at": 1795430400000,
  "expires_at": 1795430940000,
  "pid": 41234,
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
- Each question text is unique within one call. The hook does not ask the mod
  about a call with a repeated or empty question text.
- `expires_at` is the hook's deadline. After it, the hook gives the question
  to the terminal dialog.
- `pid` is the hook's process. A question file that outlives its `expires_at`
  belongs to a hook that was killed hard, and the mod can ignore it.
- The hook deletes the question file when it ends, on every path: answer,
  deadline, no panel showing it, refused answer, or a stop from Claude Code. A
  question file that disappears is no longer open.

To find the questions for a pane, match `terminal` to the pane's terminal.
Never show a question in a pane of another terminal, and never list it in
another terminal's beat.

## Answer

The mod writes `answers/<id>.json`, with the `<id>` of the question it
answers.

```json
{
  "protocol": 1,
  "id": "toolu_01AbC",
  "terminal": "t1y",
  "session_id": "5f0c…",
  "answers": { "Which framework?": "React" }
}
```

- Copy `id`, `terminal` and `session_id` from the question file. The hook
  refuses an answer whose `id`, `terminal`, `session_id` or `protocol` does not
  match its own question.
- `answers` maps each question text to its answer, as a string.
  - Single-select: the option's `label`.
  - Multi-select: the chosen labels joined with `", "`, such as
    `"Lint, Tests"`.
  - Free text: any text, such as a typed answer or "Explain more first".
    Claude receives it word for word and acts on it.
- Answer every question of the call. `answers` must hold exactly the question
  texts, no more and no fewer, and no answer may be empty or only spaces.
- Check that the question file still exists before you write. If it is gone,
  write nothing. Write the answer atomically, as above. Do not delete the
  question file yourself when you answer: the hook removes both files.
- After you write, check the question file again. If it is gone and your
  answer is still there, the hook ended before it read the answer. Delete
  your own answer file, because no hook will remove it.

The hook reads the answer within 100 ms. A valid answer resumes Claude with
it, and no terminal dialog shows. An answer the hook refuses sends the call to
the terminal dialog at once. A file that does not parse yet counts as not
written, and the hook keeps waiting.

## Send a question back to the terminal

Delete `questions/<id>.json`. The hook sees it gone within 100 ms, ends, and
the terminal dialog shows. Use it for an "Answer in terminal" action, or when
the mod cannot write its answer.

## Final message

The `Stop` hook writes `messages/<terminal>.json` at the end of every turn,
whether or not the mod runs, so a mod that starts later still finds the last
message.

```json
{
  "protocol": 1,
  "terminal": "t1y",
  "session_id": "5f0c…",
  "cwd": "/Users/mike/Developer/project",
  "transcript_path": "/Users/mike/.claude/projects/…/5f0c….jsonl",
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
  "cwd": "/Users/mike/Developer/project",
  "transcript_path": "/Users/mike/.claude/projects/…/5f0c….jsonl",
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

## When the hook does nothing

In each case below, the `AskUserQuestion` hook prints nothing and exits at
once, and Claude Code shows its own terminal dialog. The `Stop` and
`SessionStart` hooks write nothing in the first four.

- `HC_TERMINAL_ID` is not set, as outside Herdr, or is not a plain name.
- `CLAUDE_CODE_ENTRYPOINT` is not `cli`. An interactive session gets `cli`. A
  headless `claude -p` run started from a Herdr terminal inherits that
  terminal's `HC_TERMINAL_ID` but gets `sdk-cli`, measured on Claude Code
  2.1.332. So a headless run never overwrites the terminal's message or
  session record, and never asks the mod a question in the terminal's name.
- `~/.config/herdr-app` does not exist.
- `node` is not on the hook's `PATH`.
- No fresh panel beat exists for its terminal.
- The call is not a well-formed `AskUserQuestion`: no `tool_use_id`, no
  `session_id`, no questions, or a repeated or empty question text.

## Timing

| What | Value |
|---|---|
| Panel beat interval (mod) | 500 ms |
| Panel beat stale after | 1500 ms |
| Panel beat accepted ahead of the hook's clock | 250 ms |
| A panel must list the question within | 1500 ms of the call |
| Old beat files removed after | 60 s |
| Hook poll for answer and panel beats | 100 ms |
| Hook deadline for an answer | 540 s (9 minutes) |
| Hook timeout in `hooks.json` | 600 s |

## Watching for changes

`watchFolder` on the absolute path of `agent-chat` tells the mod when a file
in `questions`, `messages` or `sessions` arrives or goes. Ignore changes under
`panels` and `answers`, which the mod writes itself. Read the folder once when the watch starts,
and again on each change. Keep a slow timer as a fallback, because Herdr can
reclaim an idle watch.
