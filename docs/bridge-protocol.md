# Bridge protocol

The Claude Code plugin in `plugin/` and the Herdr mod talk through files in
one folder. This page is the contract. A mod built against it needs nothing
from the hook code.

Protocol version: **1**. Every file below carries `"protocol": 1`. The hook
treats a heartbeat of another version as stale, and refuses an answer of
another version.

## The folder

```
~/.config/herdr-app/agent-chat/
  heartbeat.json            written by the mod
  questions/<id>.json       written by the hook
  answers/<id>.json         written by the mod
  messages/<terminal>.json  written by the hook
  sessions/<terminal>.json  written by the hook
```

- The folder sits under `~/.config/herdr-app`, the one place a mod can write.
  It is not `data/` or `shared.json`, which Herdr owns. It is not inside
  `mods/`, because Herdr reloads a mod when a file in its folder changes.
- The mod makes `agent-chat/` before it writes its first heartbeat. On a fresh
  install nothing else has made it yet, and the hooks ask the mod nothing
  until a heartbeat exists.
- The hooks make `questions/`, `answers/`, `messages/` and `sessions/` when
  they write to them. They never make `~/.config/herdr-app` itself. When that
  folder is missing, Herdr is not installed, and the hooks do nothing.
- `<id>` is the `tool_use_id` of the `AskUserQuestion` call, such as
  `toolu_01AbC`. It is unique per call.
- `<terminal>` is the Herdr terminal address from `HC_TERMINAL_ID`, such as
  `t1y`.
- Both are plain names: letters, digits, `_` and `-`, at most 128 characters.
  When either is anything else, the hooks do nothing.
- Every file is JSON in UTF-8. Read only names that end in `.json`. Every
  writer writes a temporary file in the same folder, with a name that does not
  end in `.json`, and then renames it into place. So a reader never sees half
  a file.
- Times are milliseconds since the Unix epoch, as `Date.now()` gives them.

## Heartbeat

The mod writes the heartbeat. The hook asks the mod only while it is fresh.

```json
{ "protocol": 1, "at": 1795430400000 }
```

- Write it every **500 ms** while the mod runs, with `at` set to `Date.now()`.
  Write it atomically, as above. A half-written heartbeat reads as no
  heartbeat.
- The hook judges it fresh when `-250 <= now - at <= 1500`. The 250 ms
  allows for a beat that lands between the hook reading its clock and reading
  the file. A heartbeat older than 1500 ms, more than 250 ms in the future, of
  another protocol, without a number in `at`, or that does not parse is stale.
- Stop writing it when the mod should not get questions, for example when it
  closes. Do not delete it: a stale file and a missing file mean the same.

The 1500 ms limit and the 100 ms poll keep the terminal dialog within 2
seconds of a call when the mod dies: the hook sees the stale heartbeat at most
about 1600 ms after the last beat.

## Question

The hook writes `questions/<id>.json` when Claude Code calls `AskUserQuestion`
and the heartbeat is fresh.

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
  deadline, stale heartbeat, refused answer, or a stop from Claude Code. A
  question file that disappears is no longer open.

To find the questions for a pane, match `terminal` to the pane's terminal.
Never show a question in a pane of another terminal.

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
the mod will not show the question.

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
- The heartbeat is stale.
- The call is not a well-formed `AskUserQuestion`: no `tool_use_id`, no
  `session_id`, no questions, or a repeated or empty question text.

## Timing

| What | Value |
|---|---|
| Heartbeat interval (mod) | 500 ms |
| Heartbeat stale after | 1500 ms |
| Heartbeat accepted ahead of the hook's clock | 250 ms |
| Hook poll for answer and heartbeat | 100 ms |
| Hook deadline for an answer | 540 s (9 minutes) |
| Hook timeout in `hooks.json` | 600 s |

## Watching for changes

`watchFolder` on the absolute paths of `questions`, `messages` and
`sessions` tells the mod when a file arrives or goes. Read the folder once when the watch starts,
and again on each change. Keep a slow timer as a fallback, because Herdr can
reclaim an idle watch.
