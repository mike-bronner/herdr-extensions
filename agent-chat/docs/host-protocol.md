# Host protocol

An agent-chat session runs Claude Code through a host process on the
session's machine, the way the Claude desktop app does. This page is the
contract between that host and the agent-chat mod. The measurements it
rests on are in `stream-findings.md`, and the recorded sessions it names
are in `test/fixtures/stream/`.

Host protocol version: **1**.

## The parts

- **The host** is one Node ESM script, `host.mjs`, with the Agent SDK
  (`@anthropic-ai/claude-agent-sdk`) as its only dependency. It has the
  subcommands `run`, `send`, `tail`, `sessions` and `version`. `run` is the
  long-lived process. The other four are short calls.
- **The mod** is `mods/agent-chat`. It installs and starts hosts, writes
  commands, reads what the hosts write, and draws the chat.
- **herdr-core** keeps a host alive across Herdr app restarts. A core
  restart or a reboot ends it. The mod ends a host that no chat pane shows
  (see "A closed chat pane"), and every host but one for a session that
  has two or more (see "Duplicate hosts").

The mod starts a host with `hc`:

```
hc run --bg --json --no-parent --outlive-parent --name ac-<id29> --cwd <folder> [--on <machine>] --label agent-chat.session=<id> -- node <root>/host/<version>/host.mjs run --id <id> [--resume [--adopt <account folder>]] [--config-dir <account folder>]
```

- `<root>` is the agent-chat folder on that machine (see "The folder"), as
  an absolute path, because nothing expands `~` in `hc run`'s arguments. For
  a remote machine the mod first asks the machine's home with
  `exec('node', ['-p', "require('os').homedir()"], {on})`. A home that is
  not an absolute path fails the start.
- `<version>` is the host version the mod installed there (see "Versions,
  install and update").
- `<id>` is the session id, a lowercase UUID. `<id29>` is its first 29
  characters, because `hc` accepts a name of at most 32 characters. The
  folder, the label and `--id` carry the full `<id>`.
- `<folder>` is the space's folder, with a leading `~` expanded with the
  machine's home, or the home when the space has no folder. At a resume it
  is `state.json` `cwd`.
- A resume runs `hc run` again with the same name. A name must be unique
  only among live terminals, and the old host's terminal has finished.
- `--on` is there only for a remote machine.
- The command sets no environment. The host loads the folder's mise
  environment itself on the machine it runs on (see "The folder's
  environment"). So a new chat, a resume, a takeover and a switch get the
  same environment, on this computer and with `--on`.
- The mod never adds the `herdr.space` or `herdr.tab` label. A host started
  with those labels gets a pane in the layout, and a Herdr app restart ends
  it with `SIGHUP`.

## The folder

```
<root>/
  host/<version>/
    host.mjs
    version.json
    package.json
    package-lock.json
    node_modules/
  hosts/<id>/
    lock
    state.json
    init.json
    live.json
    log/<first seq>.jsonl
    in/<time>-<uuid>.json
```

- `<root>` is `~/.config/herdr-app/agent-chat` on the session's machine.
  On this computer the mod uses `appHome()` + `/agent-chat`, so
  `$HERDR_APP_HOME` moves it. The host takes `<root>` as two folders above
  its own `host.mjs`, so it writes next to the copy it runs from.
- In the repository the host lives in `mods/agent-chat/host/`, with
  `version.json`, `package.json`, which pins the SDK to an exact version,
  `package-lock.json`, and the installer `install.cjs`, which the install
  does not copy. Git ignores that folder's `node_modules/`. A host run from
  the source tree would take `mods/` as `<root>` and write `mods/hosts/`,
  so a host only ever runs from `<root>/host/<version>/`.
- `<id>` is the Claude Code session id the host started or resumed.
- `<first seq>` is the `seq` of a segment's first line, as 12 digits with
  leading zeros, such as `000000000001.jsonl`. Name order is seq order.
- `<time>` is `Date.now()` as 13 digits with leading zeros. `<uuid>` is a
  random lowercase UUID, which is also the command's `id`. Name order is
  send order.
- Every file is UTF-8. `state.json`, `init.json` and `live.json` hold one
  JSON object. A log segment holds one JSON object per line, ending in
  `\n`.
- Times are milliseconds since the Unix epoch on the host's machine.
- Readers ignore fields and log kinds they do not know.

| File | Written by | Read by |
|---|---|---|
| `lock` | host `run` | host `run`, `tail`, `sessions`, the installer |
| `state.json` | host `run` | mod, `tail`, `sessions`, the installer |
| `init.json` | host `run` | mod, `tail` |
| `live.json` | host `run` | mod, `tail` |
| `log/*.jsonl` | host `run`, append only | mod, `tail` |
| `in/*.json` | mod (local), `send` (remote) | host `run`, which deletes each file it applies |

- The host replaces `state.json`, `init.json` and `live.json` atomically:
  it writes `.<name>.tmp` in the same folder, then renames it into place.
- The host appends whole lines to the newest segment, one `write` per line.
  A reader that finds a last line without `\n` treats it as not yet
  written.
- The mod cannot rename files, so a new inbox file may be seen half
  written. The host retries such a file (see "The inbox").
- The log is split into segments because the mod reads a file only whole,
  and `readTextFile` stops at 1 MiB.

### Who may read and write

The host folder holds each tool call's full input, and a file in `in/` can
run a `!` line or approve a permission. So:

- `hosts/`, `hosts/<id>/`, `log/` and `in/` are mode 0700. The host sets
  them so at every start.
- Every file the host writes there, temporary ones included, is created
  with mode 0600.
- The mod cannot set a file's mode. Its `in/` files are safe because `in/`
  is 0700.
- The host applies only `in/` files that are regular files owned by its
  own user. It renames any other to `<name>.bad` and writes a `notice` with
  `level: "error"`.
- `host/<version>/` holds only code, and keeps npm's default modes.

### Ids

Every id in a name or a command is a lowercase UUID: 8, 4, 4, 4 and 12
characters of `0-9a-f`, joined with `-`. Every subcommand that takes
`--id` checks it this way before it touches a file. The host and `send`
check a command's `id` the same way.

## Limits

Bounds that several sections share, by name. A bound that one section
uses is stated there.

| Name | Value | What it bounds |
|---|---|---|
| beat | 2 s | Time between `state.json` heartbeats |
| stale | 15 s | Heartbeat age at which a host may be dead |
| segment | 256 KiB | One log segment |
| line | 128 KiB | One log line |
| string | 32 KiB | One string anywhere in a log line or `state.json` |
| state | 512 KiB | `state.json` |
| init | 512 KiB | `init.json` |
| run log | 32 MiB | All segments of one run |
| live | 256 KiB | `live.json` |
| live text | 64 KiB | Text kept per block in `live.json`. **string** does not apply there |
| live rate | 100 ms | Shortest time between two `live.json` writes |
| live output | 8 KiB | Output text kept per entry of `live.json` `outputs` |
| outputs | 8 | Bash tasks the host polls for output at one time |
| output poll | 1 s | Time from one `get_task_output` reply to the next request for that task |
| history | 500 entries or 4 MiB | `history` lines written at a resume, each counted as written, line break included |
| message | 64 KiB | The text of one `user` or `edit` command |
| pending | 20 items and 96 KiB of text in all | Queued items plus items sent and not yet taken |
| bang command | 16 KiB | The command of one `!` line |
| bang output | the last 30,000 characters, at most 24 KiB | Output kept per stream of one `!` line |
| bang time | 120 s | Run time of one `!` line |
| tasks | 50 | Tasks listed in `state.json` |
| spend read | 4 MiB | Transcript bytes the host reads for `spend` in one count |
| spend recent | 8 | Message ids kept per transcript file in `spend`, to count a split message once |
| stop | 5 s | Wait for Claude Code to end after `stop` or a signal, and again after `SIGKILL` |
| argument | 96 KiB | One argument the mod passes through `exec` |
| tail wait | 25 s at most | One long-poll. The mod passes 20 s |
| tail bytes | 256 KiB by default, 1 MiB at most | Log text in one `tail` reply |
| tail settle | 100 ms | Time `tail` waits after the first change, to batch |
| start wait | 30 s | Wait for a new host's `state.json` after `hc run` |
| start hand-off | 30 s | Age of an `agent-chat.start` entry, past which a pane takes it as no start |
| split check | 0.5 s | Wait for a new chat pane to show in Herdr's pane list |
| view step | 25 ms | Time between two runs of the pane's timer that redraws it and wakes the mod's waits |
| lost | 30 s | View timer time a reader on this computer may pass with no beat and no pass progress before the timer replaces it |
| timer gap | 5 s | Most that one gap between two view timer runs counts toward **lost** |
| confirm wait | 50 s | Longest wait for one more read of the host after the answer wait ends with no ack: **lost** plus 20 s for the new reader's read |
| window | 300 rows and 2 MiB of row text | What the mod holds per chat |
| attach read | 1 MiB | Log the mod reads when it attaches |
| retention | 30 days | How long an ended or lost host's folder stays |
| mise wait | 5 s | Run time of `mise env` when the host loads a folder's environment |
| git wait | 5 s | Run time of each `git` call that reads `state.json` `branch` or `upstream` |
| gh wait | 15 s | Run time of the `gh` call that reads `state.json` `pr` |
| refresh | 60 s | Time between two reads of `branch`, `upstream` and `pr` with no `result` |
| tool output | 64 KiB | Output one `git` or `gh` call may print. A call that prints more is ended and counts as failed |
| settle | 400 ms | Wait after a `result` before the host sets `idle`, when Claude Code sends no `session_state_changed` |
| quiet | 90 s | Time a running turn may pass with no output from Claude Code before the host writes a notice |
| interrupt wait | 8 s | Time Claude Code has to end the turn after `interrupt`, before the host ends Claude Code |
| push window | 4 frames | Frames a push link may hold that its client has not acked |
| push hello | 5 s | Wait for a push client's request, then for its hello |
| push clients | 8 | Push links a host holds at one time |
| push frame | 64 KiB | One frame a push client sends |

Sizes are bytes of UTF-8. The text sizes of **message** and **pending** are
measured as the text's JSON-escaped form, as it appears in a log line.

## `run`

```
node host.mjs run --id <id> [--resume] [--adopt <folder>] [--config-dir <folder>] [--model <model>] [--permission-mode <mode>] [--claude <path>]
```

- `--id` is required. Without `--resume`, the host starts a new Claude Code
  session whose id is `<id>`. With `--resume`, it resumes the session that
  `state.json` `session_id` names, or `<id>` when there is none.
- `--model` and `--permission-mode` set the session's model and mode. The
  mode is one of `default`, `acceptEdits`, `bypassPermissions`, `plan`,
  `dontAsk` and `auto`, and `default` when not given. A new run starts from
  its arguments, never from the old run's `state.json`. The mod passes
  neither.
- `--adopt` names another account folder that may hold the session's
  transcript, as an absolute path with no control character. It goes only
  with `--resume`. The resume copies the transcript from it first (see
  "History"). The mod passes it when a chat takes over a terminal whose
  Claude Code ran under that account.
- `--config-dir` names the account folder to run under, as an absolute path
  with no control character. The host sets `CLAUDE_CONFIG_DIR` to it after
  it loads the folder's environment, so it wins over the folder's mise
  value and the one `hc run` gave. The mod passes it when the New chat pane
  starts a chat under a picked account.
- `--claude` names the `claude` program as a path to a file. Without it,
  the host takes the first executable `claude` in the absolute folders of
  its `PATH`, then `~/.local/bin/claude`.
- The working folder is the process's own, which `hc run --cwd` sets.
- An argument given twice, an unknown argument, or a valued argument with
  no value or an empty one is a bad argument.

### The folder's environment

A terminal pane gets its folder's environment from the shell's mise hook,
such as a `CLAUDE_CONFIG_DIR` that a `mise.toml` sets for that folder.
`hc run` loads no shell, so the host loads that environment itself:

1. Find `mise`: the first executable `mise` in the absolute folders of
   `PATH`, then `~/.local/bin/mise`.
2. Run `mise env --json` in the folder, with no shell, stdin closed and
   stderr dropped, for at most **mise wait**. Past that, kill it.
3. If it exits with code 0 and prints a JSON object whose values are all
   strings, set each name to its value in the host's own environment. The
   object holds the variables mise sets for the folder and `PATH` with
   mise's folders in it.

When `mise` is not found, fails, runs too long or prints anything else, the
host keeps the environment `hc run` gave it and starts as usual. A broken
mise never stops a chat from opening.

`run` does this for its working folder at the end of step 1 below, so the
session-record check, the transcript of a resume, the search for `claude`
and Claude Code itself all use the folder's `CLAUDE_CONFIG_DIR` and `PATH`.
A `--config-dir` replaces that `CLAUDE_CONFIG_DIR` for all of them.
`sessions` does it for its `--cwd`. Both name the account folder that
results, `CLAUDE_CONFIG_DIR` as an absolute path or else `~/.claude`, as
`config_dir`: `run` in `state.json`, and `sessions` in its reply.

### Startup, in order

1. Check the arguments. On a bad argument, print the reason on stderr and
   exit with code 2. Then load the folder's environment, and set
   `CLAUDE_CONFIG_DIR` to `--config-dir` when given.
2. Read `version.json` next to `host.mjs`, load the SDK, and read
   `claudeCodeVersion` from the SDK's own `package.json`. If any of these
   fails, print the reason and exit with code 4.
3. Make `hosts/<id>/` and take `lock` (see "The lock"). If another host
   holds it, exit with code 3.
4. Refuse with code 3 when the session this run would start or resume is
   held elsewhere:
   - another folder under `hosts/` whose lock is held has that
     `state.json` `session_id`, as after `/clear`, or
   - a Claude Code session record, a `*.json` file in `sessions/` under
     `CLAUDE_CONFIG_DIR` (or `~/.claude`), has that `sessionId` and a `pid`
     that runs. Every Claude Code launch writes one, an Agent SDK launch
     included. When `CLAUDE_CONFIG_DIR` names another folder, the host
     checks `~/.claude/sessions/` too, because a Claude Code started before
     the folder's environment can hold the session there. A record whose
     `pid` is gone, or that does not parse, is ignored. A missing
     `sessions/` folder means no holder. A folder that cannot be read
     refuses, because the host cannot tell.

   This runs before the host starts its own Claude Code. Before it exits,
   the host deletes `lock` only if `lock` still names its pid, and deletes
   `hosts/<id>/` only if this run made it and it is empty.
5. Delete each sibling folder under `hosts/` whose lock is not held and
   whose `state.json` `ended.at`, or `beat_at` when `ended` is null, is
   older than **retention**.
6. Check that `lock` still names this host's pid. If not, exit with code 3
   before touching any old run file.
7. Set `run` to the old `state.json` `run` plus 1, or 1. Keep the old
   `spend` when it counts the session this run uses. Delete the old
   `log/`, `live.json`, `init.json` and every file in `in/`. Set the folder
   modes.
8. Install the signal handlers, then write `state.json`.
9. Find `claude`.
10. Write the `start` line as seq 1. Its `claude` is the program found, or
    null.
11. If no `claude` was found, write `exit` with reason `claude-not-found`
    and exit with code 5.
12. With `--resume`, copy the transcript from the `--adopt` folder, then
    from `~/.claude`, when the transcript folder lacks it, then write `history` lines from the
    session's transcript, then `history_end` (see "History").
13. Start the SDK's `query()`. When its initialize response arrives, write
    `init.json`, then the `initialize` line, then the Claude Code version
    notice when one is due (see "Mismatch"), then start reading the inbox.
14. Apply the inbox and copy SDK messages to the log until Claude Code exits
    or a `stop` command arrives.

### The lock

`lock` holds `{"pid": <pid>, "at": <time>}`, the host's process id and the
time it took the lock. The host never rewrites it.

**Creating it.** The host writes that content to `.claim.<uuid>.tmp` in the
same folder, created exclusively with mode 0600, hard-links it to `lock`,
and deletes the temporary file. The link fails when `lock` exists, so
`lock` never shows without its content and only one starter creates it.

**A held lock.** A lock is held only when both hold:

- the process `lock` names runs. A process the checker may not signal
  counts as running.
- `lock` `at`, or `state.json` `beat_at`, is younger than **stale**.

When the process runs and both times are older, the checker waits
2 × **beat** and reads both files again, because a host that just woke from
sleep beats within one **beat**. `run`, the prune of startup step 5, the
installer's prune, `tail`'s `alive` and `sessions`' `host` all use this
rule.

**Taking over a free lock.** One starter at a time, through a gate file
`.takeover`, created the same way as `lock`:

1. Read `lock`'s text. If the lock is held, refuse with code 3.
2. Create `.takeover`. If it exists and its `at` is younger than **stale**,
   refuse with code 3. If it is older, delete it and go back to step 1.
3. Delete `lock` only if its text is still the text read in step 1, then
   create `lock`. Delete `.takeover` in either case.
4. A starter that has not created `lock` after three tries refuses with
   code 3.

**Ownership.** The host checks that `lock` still names its pid at startup
step 6, at every **beat**, before it deletes `lock` at a refusal, and
before it writes `exit`. When the check fails while the host runs, the
lock is lost (see "Exit").

### SDK options

The host calls `query()` with an async-iterable prompt that it feeds from
the inbox, and these options:

- `pathToClaudeCodeExecutable`: the `claude` found. The host never runs
  the SDK's bundled binary, and the install leaves out its optional
  packages.
- `cwd`: the process's working folder.
- `sessionId: <id>` for a new session, `resume: <session id>` with
  `--resume`.
- `permissionMode`: always passed. It is `--permission-mode` when given,
  else the `permissions.defaultMode` of the folder's settings, else
  `default`. Without it, Claude Code would fall back to `auto` where that
  is its default, and no call would reach `canUseTool`.
- `model`: `--model`, when given.
- `settingSources: ['user', 'project', 'local']`, so the session loads the
  same settings, hooks, plugins and commands as a terminal session.
- `includePartialMessages: true`.
- `thinking: {type: 'adaptive', display: 'summarized'}`, so thinking rows
  have text. The host leaves it out when the folder's settings set
  `alwaysThinkingEnabled: false`, so Claude Code follows them.
- `extraArgs: {'replay-user-messages': null}`.
- `canUseTool`: the request handler (see "Permissions and questions").
- `stderr`: each line that is not blank becomes a `notice` with `level:
  "warn"` and `source: "claude-stderr"`. The host also keeps the newest
  8 KiB of stderr to tell why Claude Code failed.
- `env`: the child environment below, with
  `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` and
  `WORKBENCH_ATTENDED_HOST=herdr-agent-chat` added.

The host reads the folder's settings before it starts Claude Code, with the
SDK's `resolveSettings` for the same `settingSources` and `cwd`, after
`CLAUDE_CONFIG_DIR` is set from mise. It passes the result through
`filterEscalatingDefaultMode`, so an escalating mode from the project's
committed settings counts as no mode, as Claude Code does. A mode, `model`
or `effortLevel` the host does not know counts as none. If the read
fails, the host writes a `warn` notice and goes on as if the settings named
none of them.

The host registers no SDK hooks, MCP servers, elicitation handler or
dialog handler. The SDK answers Claude Code's other control requests
itself: `elicitation` gets `{action: "decline"}`, `hook_callback` and
`mcp_message` get an error, and `request_user_dialog` is never sent,
because the host declares no dialog kinds.

When `query()` fails before the initialize response or while the host reads
its messages, the host checks the error text and Claude Code's stderr:

- `Session ID <id> is already in use`: `exit` with reason
  `session-exists` and code 6.
- `No conversation found with session ID`: `exit` with reason
  `session-not-found` and code 6.
- Anything else: `exit` with reason `claude-failed` and code 1. When the
  text says `terminated by signal <name>`, `exit.signal` names it.

### The child environment

Claude Code gets the host's environment, with the folder's environment
loaded, without `CLAUDECODE`,
`CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT`, and every `HC_` and
`HERDR_` variable. So the child takes on neither the settings of a Claude
Code session that started the host nor the identity of the host's
terminal. Everything else passes through. `!` lines get the same
environment. The host adds `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` for
Claude Code only.

The host also sets `WORKBENCH_ATTENDED_HOST=herdr-agent-chat` for Claude
Code only, over any value in its own environment, for a new session and a
resume alike. The SDK starts Claude Code with
`CLAUDE_CODE_ENTRYPOINT=sdk-ts` and `CLAUDE_CODE_CHILD_SESSION=1`, so
workbench-core would read the session as an unattended `-p` run and refuse
actions the user types in the chat, such as a release. workbench-core
0.74.0 and later read a session that starts with this value as attended.

### Exit

The host exits when Claude Code exits, after a `stop` command, or when
Claude Code ignores an interrupt (see "Interrupt"). It never starts Claude
Code again by itself. In order:

1. Write `cancelled` with reason `host-ended` for every open request.
2. Write `exit`, then `state.json` with `ended` set. In that write
   `ended.unsent` takes the held items and `queue.items` becomes empty.
3. Delete `lock` and exit.

On `stop`, and on an ignored interrupt, the host closes the SDK query,
waits up to **stop** for Claude Code to end, then kills it with `SIGKILL`
and waits up to **stop** more.

| Code | Reason in `exit` | Meaning |
|---|---|---|
| 0 | `claude-exited`, `stopped` or `signal` | Claude Code ended, or `stop` or a signal ended it |
| 1 | `claude-failed` or `host-error` | Claude Code failed, or the host failed. `host-error` carries the host's stack in `error` |
| 1 | `interrupt-ignored` | Claude Code did not end the turn within **interrupt wait** of an `interrupt`, so the host ended it |
| 1 | none, no `exit` line | The lock was lost |
| 2 | none | Bad arguments, nothing written |
| 3 | none | Another host or Claude Code process holds this id or session, the session records cannot be read, or the lock was taken during startup |
| 4 | none | The install is broken, such as a missing SDK |
| 5 | `claude-not-found` | No `claude` program |
| 6 | `session-exists` or `session-not-found` | Claude Code cannot use the session id |

**Lock lost.** A running host whose `lock` no longer names its pid stops
within one **beat**. It stops beating, writing `live.json` and reading the
inbox, and closes the SDK query. It writes nothing more to the folder: no
`exit` line, `ended` stays null, and `lock` stays as the new owner left
it. It prints `<time> exit lock-lost 1` on its terminal, a reason on
stderr, and exits with code 1.

**Signals.** From startup step 8 on, the host handles `SIGTERM`, `SIGHUP`
and `SIGINT`. A signal during the history replay keeps the SDK from
starting. On the first signal the host closes the SDK query and ends
Claude Code as for `stop`. A second signal skips the rest of the wait and
kills Claude Code at once. If `lock` still names the host, it then ends as
above, with reason `signal`, code 0 and the signal's name in `signal`.
Otherwise it takes the lock-lost path. A signal before step 8 meets Node's
default and ends the process with nothing written, before Claude Code has
started.

The host reaches Claude Code's process through the SDK query's
`transport.process`, an internal field of the pinned SDK, so an SDK update
must be checked for it. The kill goes to Claude Code's own process id, not
to a process group.

**Readable output.** The host prints one line per log line on its own
terminal, such as `14:02:11 request Bash: touch x.txt`, cut to 200
characters. `hc read <address>` shows it.

## The log

Every log line has this envelope, plus the fields of its kind:

```json
{"seq": 42, "at": 1795430400000, "kind": "sdk"}
```

- `seq` starts at 1 in each run and goes up by 1 with each line.
- A line is at most **line**, by the cut rule below.
- A segment is at most **segment**. A line that would pass that starts a
  new segment, named by that line's `seq`. A segment holds at least one
  line.
- When a run's segments pass **run log**, the host deletes the oldest
  segment and raises `first_seq` in `state.json`.
- Partial messages never go to the log. They go to `live.json`.

### The cut rule

Every log line passes this rule before the host writes it:

1. Cut each string longer than **string** to its first **string**, at a
   character boundary, and list the cut paths in `cut`, such as
   `"cut": ["msg.message.content.0.content"]`. The `text` of a queued item,
   in `queue` and `exit` lines, is never cut: **message** and **pending**
   bound it, and a Resume puts it back whole.
2. If the line is still longer than **line**, keep only the fields the
   table names for its kind, and add `"dropped": true`. A dropped line has
   no `cut` list.

| Kind | Fields kept when dropped |
|---|---|
| `sdk`, `history` | `msg.type`, `msg.subtype`, `msg.uuid`, `msg.message.id`, `msg.parent_tool_use_id` |
| `request` | Every field but `input` and `suggestions` |
| any other kind | Every field that is not a string, an object or a list |

The host keeps the full request in memory, so a decision never depends on
what was cut. A card for a dropped request shows no input.

### `start`

The first line of every run.

```json
{"seq": 1, "at": 1795430400000, "kind": "start", "protocol": 1, "version": "1.0.0", "run": 3, "id": "5f0c…", "session_id": "5f0c…", "resume": true, "cwd": "/Users/you/Developer/project", "claude": "/Users/you/.local/bin/claude", "sdk": "0.1.0", "node": "v24.1.0"}
```

`version`, `protocol` and `sdk` come from `version.json`.

### `history` and `history_end`

Written only at a resume, right after `start` and before any `sdk` line.
Each `history` line carries one transcript entry in `msg`, oldest first,
in the shape of an `sdk` line's message (see "History").

```json
{"seq": 2, "at": 1795430400000, "kind": "history", "msg": {"type": "user", "uuid": "…", "session_id": "5f0c…", "parent_tool_use_id": null, "timestamp": "2026-12-01T16:43:58.190Z", "message": {"role": "user", "content": "…"}}}
{"seq": 3, "at": 1795430400000, "kind": "history_end", "count": 1, "skipped": 0}
```

| `msg` field | From the transcript entry |
|---|---|
| `type` | `type`: `user`, `assistant` or `system` |
| `subtype` | `subtype`, on `system` only, which is always `compact_boundary` |
| `uuid` | `uuid` |
| `session_id` | `sessionId` |
| `parent_tool_use_id` | Always null |
| `timestamp` | `timestamp` |
| `message` | `message`, on `user` and `assistant` |
| `tool_use_result` | `toolUseResult`, when the entry has it |
| `is_meta` | `true`, when `isMeta` is true |
| `isCompactSummary` | `true`, when `isCompactSummary` is true |
| `compact_metadata` | `{trigger, pre_tokens}` from `compactMetadata`, on `system` when it is an object |

A field the entry does not have is left out. `count` is the number of
`history` lines written, and `skipped` counts the older entries that
**history** left out.

### `initialize`

The initialize response arrived, and `init.json` holds it. Written once
per run. The line carries only the Claude Code version, because the
response can be larger than **line**.

```json
{"seq": 4, "at": 1795430400000, "kind": "initialize", "claude_code_version": "2.0.0"}
```

### `sdk`

Every message the SDK's iterator gives, in `msg`, unchanged but for cuts,
except two types, which go to `live.json` instead: `stream_event` and
`system/thinking_tokens`.

So `sdk` lines carry `system/init` (at the start of every turn),
`system/status`, `system/task_*`, `system/compact_boundary`,
`system/api_retry`, `system/commands_changed`,
`system/session_state_changed`, SessionStart hook messages, `assistant`
(one line per content block), `user` (tool results, a sub-agent's prompt,
and replays with `isReplay: true`), `result`, `rate_limit_event`, and any
type the SDK adds later. The pinned SDK drops every message marked
`sdk_host_only`. Claude Code marks `system/session_state_changed` that way
unless `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` is set. The host sets it.

```json
{"seq": 9, "at": 1795430400000, "kind": "sdk", "msg": {"type": "assistant", "parent_tool_use_id": null, "session_id": "5f0c…", "uuid": "…", "message": {"id": "msg_…", "content": [{"type": "text", "text": "Done."}]}}}
```

### `request`

A permission request or a question that waits for an answer.

```json
{"seq": 30, "at": 1795430400000, "kind": "request", "request_id": "…", "type": "permission", "tool_name": "Bash", "display_name": "Bash", "input": {"command": "touch x.txt", "description": "Create x.txt"}, "description": "Create x.txt", "suggestions": [{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "touch x.txt"}], "behavior": "allow", "destination": "localSettings"}], "blocked_path": "/Users/you/Developer/project/x.txt", "tool_use_id": "toolu_…", "parent_tool_use_id": null, "agent_id": null, "decision_reason_type": null}
```

- `type` is `question` when `tool_name` is `AskUserQuestion`, and
  `permission` otherwise.
- `request_id` is the SDK's, or a random UUID when the SDK gives none.
- `display_name`, `description`, `suggestions`, `blocked_path` and
  `decision_reason_type` are what the SDK passed to `canUseTool`, or null.
  `display_name` falls back to `tool_name`.
- `agent_id` and `parent_tool_use_id` name the sub-agent that asks, or are
  null for the main session (see "Sub-agents").

### `answered`

A request got its first answer.

```json
{"seq": 31, "at": 1795430400000, "kind": "answered", "request_id": "…", "behavior": "allow", "always": true, "rules": ["Bash(touch x.txt)"], "interrupt": false, "by": "<command id>"}
```

`by` is the `id` of the `answer` command. `rules` lists the saved rules
(see "Permissions and questions").

### `cancelled`

A request ended with no answer.

```json
{"seq": 32, "at": 1795430400000, "kind": "cancelled", "request_id": "…", "reason": "withdrawn"}
```

`reason` is `withdrawn` when Claude Code withdrew it (the SDK aborted the
`canUseTool` signal), or `host-ended`.

### `queue`

The whole queue, after each change.

```json
{"seq": 50, "at": 1795430400000, "kind": "queue", "paused": false, "items": [{"qid": "<command id>", "text": "Then run the tests.", "paths": [], "at": 1795430400000}]}
```

### `sent`, `taken` and `withdrawn`

The life of a user message after it leaves the queue.

```json
{"seq": 51, "at": 1795430400000, "kind": "sent", "qids": ["<command id>"], "uuid": "<message uuid>", "now": false, "context": 1}
{"seq": 60, "at": 1795430400000, "kind": "taken", "qids": ["<command id>"], "uuid": "<message uuid>", "replay_uuid": "…"}
{"seq": 61, "at": 1795430400000, "kind": "withdrawn", "qids": ["<command id>"], "uuid": "<message uuid>", "requeued": false, "context": 1}
```

- `sent`: the host wrote the message to Claude Code. `qids` lists every
  queued item in it, `now` is true for a message sent mid-turn on request,
  and `context` counts the `!` results it carried.
- `taken`: Claude Code took the message into the conversation, shown by its
  replay. `replay_uuid` is the replay's `uuid`, or null.
- `withdrawn`: the message left Claude Code after `sent` and before
  `taken`, through `unqueue` or an interrupt. `requeued` is true when the
  host put items back in the queue. `context` counts the `!` results that
  went back to the held context.
- A message gets `taken` or `withdrawn`, never both, with one exception: a
  replay that arrives after `withdrawn` still gets `taken`, and the host
  then removes its requeued items and its `!` results again.

### `bang` and `bang_result`

A `!` line the host runs.

```json
{"seq": 70, "at": 1795430400000, "kind": "bang", "qid": "<command id>", "command": "git status"}
{"seq": 71, "at": 1795430400000, "kind": "bang_result", "qid": "<command id>", "code": 0, "signal": null, "stdout": "…", "stderr": "", "stdout_cut": 0, "stderr_cut": 0, "timed_out": false, "duration_ms": 140}
```

- `code` is the exit code, or null when a signal ended the command, or
  when the shell could not start. `signal` is the signal's name, or null.
- `stdout_cut` and `stderr_cut` count the bytes dropped from the start of
  each stream by **bang output**.
- `timed_out` is true when **bang time** ended the command.
- When the shell cannot start, `stderr` holds the spawn error.

### `ack`

The answer to one inbox command.

```json
{"seq": 72, "at": 1795430400000, "kind": "ack", "cmd_id": "<command id>", "cmd": "user", "from": "<mod copy>", "ok": true, "result": {"state": "queued"}}
{"seq": 73, "at": 1795430400000, "kind": "ack", "cmd_id": "<command id>", "cmd": "answer", "from": "<mod copy>", "ok": false, "error": "already-answered", "message": null, "paths": null}
```

| Field | Type | Meaning |
|---|---|---|
| `cmd_id` | string or null | The command's `id`, null when the file could not be read |
| `cmd` | string or null | The command's `cmd` |
| `from` | string or null | The command's `from` |
| `ok` | boolean | Whether the command was applied |
| `result` | object | When `ok` is true, as "Commands" says |
| `error` | string | When `ok` is false: an error code from "The inbox" |
| `message` | string or null | At most 2 KiB. Claude Code's error text for `claude`, the parse error for `unreadable` |
| `paths` | list or null | For `missing-path`: the paths that do not exist |

### `notice`

Something the user may need to see that is not a Claude Code message.

```json
{"seq": 80, "at": 1795430400000, "kind": "notice", "level": "warn", "source": "claude-stderr", "text": "…"}
```

- `level` is `warn` or `error`. `source` is `host` or `claude-stderr`.
- `text` is at most 2 KiB. The host writes at most 50 `notice` lines a
  minute, then one line that says how many it left out.

### `exit`

The last line of a run.

```json
{"seq": 900, "at": 1795430400000, "kind": "exit", "code": 0, "signal": null, "reason": "claude-exited", "error": null, "unsent": [{"qid": "<command id>", "text": "Then run the tests.", "paths": []}]}
```

- `code` and `reason` are as the table in "Exit" says. `signal` names the
  signal the host got, with reason `signal`, or the signal that ended
  Claude Code, with reason `claude-failed`, when the error text says so.
  Otherwise it is null.
- `error` is at most 2 KiB of the host's or Claude Code's error text, or
  null.
- `unsent` lists the queued items that never went out, in queue order, as
  `{qid, text, paths}`. `state.json` `ended.unsent` holds the same list.

## `live.json`

Streaming text and the output of a running Bash command, so the log grows
only by whole messages.

```json
{"protocol": 1, "run": 3, "rev": 118, "at": 1795430400000, "thinking_tokens": 812, "message": {"api_message_id": "msg_…", "parent_tool_use_id": null, "blocks": [{"index": 0, "type": "thinking", "text": "…", "cut": 0, "seq": 140}, {"index": 1, "type": "text", "text": "Here is the plan", "cut": 0, "seq": null}]}, "outputs": [{"tool_use_id": "toolu_…", "task_id": "b1x…", "text": "line 1\nline 2\n", "cut": 0, "truncated": false, "total_bytes": 14}]}
```

- The host builds `message` from `stream_event` messages: `message_start`
  opens it, `content_block_start` adds a block, each `text_delta`,
  `thinking_delta` or `input_json_delta` adds to a block's `text`, and
  `message_stop` sets `message` to null. A `tool_use` block also has `name`
  and `id`.
- A block keeps at most **live text**, the newest part, cut at a character
  boundary. `cut` counts the characters dropped from its start. When the
  file would pass **live**, the host cuts the oldest blocks further, and
  then the outputs.
- `outputs` holds the output so far of each Bash command that runs, as
  "A running Bash command" says, in the order the commands started.
  `tool_use_id` names the Bash call and `task_id` its task. `text` is the
  newest part of the output, at most **live output**, cut at a character
  boundary, and `cut` counts the characters the host dropped from the start
  of what Claude Code returned. `truncated` is Claude Code's own flag: the
  text it returned holds only the end of a longer output. `total_bytes` is
  the size of the whole output. The list is empty when no command runs.
- Stream events of a sub-agent, with a `parent_tool_use_id`, are ignored.
- When a block's complete `assistant` line is in the log, the host sets the
  block's `seq` to that line's `seq` and writes the file at once. The mod
  hides a live block whose `seq` it has read, so a block never shows twice.
- `thinking_tokens` is the latest `estimated_tokens` of
  `system/thinking_tokens`, or null. A `result` sets it back to null.
- `rev` goes up with each write. The host writes at most once per **live
  rate**, but for a `seq` change. At exit it writes the file once more with
  `message: null` and no outputs, unless it never wrote it.

## `state.json`

The heartbeat, and what a mod needs to draw the session when it attaches.

```json
{
  "protocol": 1,
  "version": "1.0.0",
  "id": "5f0c…",
  "run": 3,
  "pid": 48211,
  "started_at": 1795430400000,
  "beat_at": 1795430460000,
  "session_id": "5f0c…",
  "cwd": "/Users/you/Developer/project",
  "config_dir": "/Users/you/.claude",
  "machine": "studio.local",
  "branch": "main",
  "upstream": {"name": "origin/main", "ahead": 2, "behind": 0},
  "pr": {"status": "found", "number": 42, "title": "Show the session panel", "state": "OPEN", "author": "octocat", "comments": 3, "url": "https://github.com/acme/repo/pull/42"},
  "model": "claude-opus-5-5",
  "permission_mode": "default",
  "effort": null,
  "session_state": "requires_action",
  "main_turn": true,
  "first_seq": 1,
  "segments": [{"first": 1, "bytes": 262000}, {"first": 812, "bytes": 40311}],
  "requests": [],
  "queue": {"paused": false, "items": []},
  "bangs": [],
  "pending_context": 0,
  "tasks": [],
  "spend": null,
  "push": {"port": 52114, "token": "9f2c…"},
  "ended": null
}
```

- `protocol` and `version` are the host's own, `id` is the folder's
  `<id>`, `pid` is the host's process id, and `started_at` is when the run
  began.
- The host writes it every **beat**, and right after any other field
  changes.
- It is at most **state**. Every string passes step 1 of the cut rule, but
  queued item text in `queue.items` and `ended.unsent`. When the file would
  still pass **state**, the host turns open requests into stubs, the
  largest first: `{request_id, type, tool_name, tool_use_id, agent_id, seq,
  stub: true}`. The mod reads the full request from the log line at `seq`:
  locally from its segment, remotely with `tail --from <seq> --max-bytes
  1`. It retries a failed read while `state.json` still lists the stub.
- `session_id` is the id Claude Code reports in `system/init`. It starts as
  the session `run` starts or resumes, and changes when the session
  changes its id, such as after `/clear`. A resume uses the new id.
- `config_dir` is the account folder Claude Code runs under: the
  `CLAUDE_CONFIG_DIR` after the folder's environment, as an absolute path,
  or `~/.claude` when none is set. A switch to the terminal starts Claude
  Code under it. A host before 1.13.0 writes none.
- `session_state` is the turn state Claude Code reports. It is `idle` at
  start, and each `system/session_state_changed` sets it to that message's
  `state`: `running` when a turn starts, `requires_action` just before each
  request, `running` again after the answer, and `idle` once the turn is
  over, which can be after `result` while background agents still run.
  Background commands alone do not hold it: with the main turn over and
  only background commands left, Claude Code sends `idle`, measured with
  host 1.29.0 on 2026-12-28.
  The host derives none of these itself. Claude Code 2.1.347, run through
  SDK 0.3.332, sends all three.
  - Fallback: until Claude Code sends its first `session_state_changed` in
    this run, the host derives the state. It sets `running` on each
    `system/init`, `requires_action` while a request is open and `running`
    again when the last one closes, and `idle` **settle** after each
    `result` whose `queued_turn_count` is 0 or absent. A `result` with a
    `queued_turn_count` above 0 leaves it `running`, because Claude Code
    starts the queued turn next. So a user message in the **settle** window after a `result`
    is queued. Once the first `session_state_changed` has come, the host
    stops deriving `session_state` and waits for Claude Code's own
    `idle`. When
    events come, Claude Code's `running` comes before `system/init`.
- `main_turn` is true while the main agent's own turn runs, apart from
  background agents and background commands. `session_state` stays
  `running` after the main turn's `result` until the last background
  agent ends, and `main_turn` tells that time from a turn in progress.
  - It is false at start. A message the host sends sets it true, and so
    do `system/init` and an `assistant` message with no
    `parent_tool_use_id`. So a turn a finished background agent starts,
    with no user message, counts.
  - A `result` sets it false. With no `session_state_changed` in the run,
    the `idle` the host sets **settle** after the `result` sets it false
    instead. A `session_state` of `idle` sets it false too, with or without
    a `result`.
  - A `result` with a `queued_turn_count` above 0 leaves it true. Claude
    Code holds a message for a turn of its own, such as a Send now message
    that came too late for the turn that ended, and starts that turn next.
    The queue then goes out at that turn's `result`. The host reads the
    count and not its list of sent messages, so a replay that never comes
    does not hold the queue. A count that is not a whole number counts as
    0. When the queued turn never starts, Claude Code's own `idle` sets it
    false. In a run with no `session_state_changed`, no `idle` comes, so it
    stays true until a later turn's `result`, such as the turn of a Send
    now message. Claude Code 2.1.347 reports its turn state, so the host
    accepts this.
  - An `idle` that comes while a message sent since the last `result` or
    `session_state_changed` has had no replay leaves it true. Claude Code
    reported that `idle` before the message reached it, so the host takes
    the turn as still starting: the **interrupt wait** and the **quiet**
    clock run as for a message sent at `idle`. Only the replay of a message
    sent in that time counts. A message from before it, whose replay never
    came, does not. A message taken back with `unqueue` does not count
    either.
  - A take-back can set it false again. A message the host sends while it
    is false opens a window of waiting messages, and a stale `idle` opens
    one with the messages that made it stale. A message sent while a window
    is open joins it. A message taken back with `unqueue` before Claude
    Code takes it leaves the window, and the take-back that empties the
    window sets it false, whatever the order of the take-backs. A replay,
    `system/init`, an `assistant` message with no `parent_tool_use_id`, a
    `result` and any `session_state_changed` but a stale `idle` close the
    window, and a stale `idle` replaces it. A message from an earlier turn
    whose replay never came is in no window. The items put back then go
    out at once, unless the queue is paused. A Send now message taken back
    while it is true with no window open leaves it true.
  - A sub-agent's messages, an open request and a `session_state` other
    than `idle` do not change it.
  - The queue waits while it is true. A host before 1.21.0 writes no
    `main_turn`, and its queue waits for `idle`. A host 1.21.0 reads no
    `queued_turn_count`, and a message taken back leaves it true. In a host
    1.22.0, a sent message whose replay never came keeps a later message
    that is taken back from setting it false. In a host 1.24.0 and earlier,
    a stale `idle` opens no window, so taking back the message that made it
    stale leaves it true.
- `machine` is the host name of the computer the host runs on, so for a
  remote session it names the remote machine. A host before 1.16.0 writes
  none.
- `branch`, `upstream` and `pr` are the session facts. The host reads them
  in `cwd`, on the machine it runs on, at start, after each `result`, and
  every **refresh**. Each read runs apart from the chat, so a slow or hung
  `git` or `gh` never holds up a turn or a command. Only the newest read's
  answers count. A `git` or `gh` call past its wait is killed and changes
  nothing, so each field keeps its last value. When a read finds a branch
  other than `branch`, the host sets `upstream` and `pr` to null before it
  reads them for the new branch, so a call past its wait leaves them null
  and never pairs the new branch with the old branch's values. The host
  kills any call
  still running when it ends. Each call runs with `GIT_TERMINAL_PROMPT=0`
  and `GH_PROMPT_DISABLED=1`, so neither tool asks for input. None of these
  reads writes a notice. A host before 1.16.0 writes no `upstream` and no
  `pr`, and a mod treats either as unknown.
- `branch` is the git branch of `cwd`, from `git symbolic-ref --short -q
  HEAD`. It is null until the first read ends. It is also null when `cwd`
  is not in a git repository, `HEAD` is detached, git is not on the
  `PATH`, git prints more than **tool output**, or the name holds a control
  character (U+0000 to U+001F or U+007F to U+009F). A mod treats an
  absent `branch` as unknown.
- `upstream` is `{name, ahead, behind}` for `branch`, from `git
  for-each-ref --format=%(upstream:short)%09%(upstream:track,nobracket)
  refs/heads/<branch>`. `name` is the upstream, such as `origin/main`.
  `ahead` counts the commits on `branch` that are not on the upstream, and
  `behind` the commits on the upstream that are not on `branch`, both 0
  when the two are level. The counts come from the last fetch, because the
  host never fetches. `upstream` is null when `branch` is null, the branch
  has no upstream, its upstream is gone, its name holds a control
  character, or the read fails.
- `pr` is the pull request of `branch`, from `gh pr view --json
  number,title,state,author,comments,url`, or null until the first read ends.
  `status` is one of these:
  - `found`: the read gave a valid pull request. `number` is its number,
    `title` its title, `state` one of `OPEN`, `CLOSED` or `MERGED`,
    `author` its author's login, `comments` the count of its comments, and
    `url` its `https://` link. With no argument, gh can give a closed or
    merged pull request of the branch, so a mod reads `state` before it
    treats the pull request as open. `title` and `author` hold no control
    character, and `url` holds only printable ASCII.
  - `none`: gh says the branch has no pull request.
  - `unavailable`: the host cannot tell. `branch` is null, gh is not on
    the `PATH`, gh is not logged in, the repository has no GitHub remote,
    or gh gave anything else, such as a link that is not `https://`, a
    `state` that is not one of the three, a control character in `title`,
    `author` or `url`, or more than **tool output**.
- `model` starts as `--model`, or the settings' `model`, or null, then
  follows each `system/init` and `set_model` result. `permission_mode`
  starts as the `permissionMode` the host passes (see "SDK options"), then
  follows the initialize response's `current_permission_mode` and each
  `system/init`, `system/status` and `set_permission_mode` result.
- `effort` starts as the settings' `effortLevel`, or null, the model's
  default, and follows each ok `set_effort`. An ok `set_effort` with null
  sets it back to the settings' `effortLevel`, or null. A mod treats an
  absent `effort` as unknown.
- `segments` lists the log's segments, oldest first.
- `requests` holds every open request, each as its `request` line with
  `seq` and without `kind`.
- `queue` is the latest `queue` line without `seq`, `at` and `kind`.
- `bangs` lists the `!` line that runs now: `[{qid, command, at}]`.
- `pending_context` counts the `!` results that wait for the next user
  message.
- `tasks` lists the tasks started and not yet ended: `[{task_id,
  tool_use_id, description, subagent_type, task_type, spawn_depth,
  started_at, step, last_tool_name, usage}]`, at most **tasks**, the oldest
  leaving first.
  `task_started` adds a task, or replaces one with the same `task_id`.
  `spawn_depth` is the nesting depth from `task_started`: 1 for an agent the
  main thread started, N+1 for an agent started inside a depth-N agent. It
  is null when `task_started` carries no positive whole number there, which
  the SDK does for a task that is not an agent. No later line changes it. A
  host before 1.24.0 writes no `spawn_depth`.
  `task_progress` sets `step` from its `description`, and updates
  `last_tool_name` and `usage`. `task_notification` removes the task, and
  so does `task_updated` whose `patch.status` is `completed`, `failed` or
  `killed`. `description` and `step` are cut to 1 KiB.
- `background_tasks` lists the `task_id` of each background task that
  runs now, from Claude Code's last `system/background_tasks_changed`, in
  its order, at most **tasks**. Each such message replaces the whole list.
  An entry with `ambient: true` is left out, because Claude Code marks
  tasks that are not activity that way, and so is an entry with no string
  `task_id`. A message whose `tasks` is not an array changes nothing. The
  list is empty at start, because Claude Code sends none at startup. Only
  background work is in it: a foreground Bash call or agent joins it when
  it moves to the background. Unlike `tasks`, a missed `task_notification`
  cannot keep an entry in it. A host before 1.30.0 writes no
  `background_tasks`.
- `spend` holds the token totals of the session's agents, read from Claude
  Code's own transcripts, or null before the first count: `{session,
  folder, main, agents}`. `session` is the `session_id` counted, and
  `folder` is `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<project folder>`.
  `main` counts `<folder>/<session>.jsonl`, and `agents` holds one entry
  per sub-agent file `<folder>/<session>/subagents/agent-<agent id>.jsonl`,
  keyed by that agent id. Each entry is `{offset, ino, recent, models}`, and
  an agent's entry also has `tool_use_id`: the `toolUseId` of its
  `agent-<agent id>.meta.json` when that is 1 to 64 letters, digits, `_`
  or `-`, or an empty string. The host reads the meta file once.
  - `models` maps each model to the tokens of its assistant messages:
    input, output, cache read and cache creation. The main file skips
    `isSidechain` entries. Messages with no `message.id`, or with a model
    that is empty or starts with `<`, count nothing.
  - Claude Code writes one line per content block, and each line repeats
    the message's usage. A message counts once by `message.id`: `recent`
    keeps the last **spend recent** ids with their tokens, and a later line
    of the same message adds only the tokens beyond the ones counted.
  - `offset` is how far the host has read, at a line break, and `ino` is
    the file's inode. Every **beat**, and once before exit, the host reads
    on from `offset`, at most **spend read** in all. Once that is used,
    each file still moves on one line per count. A file whose inode
    differs, or which is shorter than `offset`, counts again from the
    start.
  - A sub-agent file that a count finds whole with no new bytes, while
    its task is not in `tasks`, becomes `{offset, ino, models,
    tool_use_id, done: true}`. The host does not open it again until its
    task is in `tasks` again.
  - When `state.json` would still pass **state** after the request stubs,
    the host leaves agent entries out of the file, the `done` ones first,
    until it fits. Its own totals keep them, and a new run counts a left
    out file again from the start.
  - A new run keeps the old `state.json` `spend` when its `session` is the
    session the run starts or resumes. Totals of another session or folder
    count again from the start.
- `push` names the run's push link as `{port, token}`: a port on
  `127.0.0.1` and 64 hex digits. It is null when the host cannot listen,
  and it becomes null in the same write that sets `ended`. A host before
  1.18.0 writes none. See "Push".
- `ended` is null while the host runs. At exit it becomes `{at, code,
  reason, unsent}`, and `beat_at` stops changing. A lost host leaves
  `ended` null, and its `queue.items` is then the record of its unsent
  messages.

## `init.json`

The initialize response, unchanged but for cuts: `commands`, `models`,
`agents`, `output_style`, `available_output_styles`, `account`, `pid`,
`claude_code_version`, `current_permission_mode` and the rest. A mod that
attaches late takes the command list, models and agents from it.

- Every string in it is cut to 2 KiB, with no `cut` list.
- If it still passes **init**, the host drops each command's
  `description` and `argumentHint` and adds `"dropped": true`. If it still
  passes **init**, it drops each agent's and model's `description` too.
- If it still passes **init**, the host writes it as it is. A reader that
  finds it over **init** treats it as unreadable.

How the mod uses it:

- **The command list.** `init.json` `commands` gives the session's list,
  and each `sdk` line with `system/commands_changed` replaces it with its
  own `commands`. A `commands_changed` read in this run wins over
  `init.json`, because the mod can read `init.json` after it. A new run
  empties the list.
- **Starting.** Until it has read an `initialize` line or `init.json` in
  this run, a session pane shows that Claude Code is starting. It counts
  the SessionStart `hook_started` and `hook_response` messages, matched by
  `hook_id`, and names the hooks that have not answered, at most 50 hooks
  and 120 characters of each name. A slow SessionStart hook can hold the
  initialize response for minutes.
- **The controls.** The model, mode and effort pickers take their choices
  from `init.json` `models`, and stay off until Claude Code has started.

## Push

A host also pushes what it writes over a WebSocket, so a chat on the same
computer gets a line without waiting on its folder watch. The files stay
the record of truth. The link carries copies only, and the mod reads the
files whenever it cannot trust the link.

### The listener

- At start the host listens on `127.0.0.1` on a free port, and on no
  other address. It names the port and a random 32-byte token in
  `state.json` `push`. Only the host's user can read `state.json`, so only
  that user's processes learn the token.
- The listener takes an upgrade of `GET /` with `Sec-WebSocket-Version: 13`
  and a 16-byte key. It answers any other upgrade with 400, and a plain
  request with 426.
- It holds at most **push clients** connections at one time. A
  connection that has not sent its whole request within **push hello** is
  closed, so stalled connections cannot hold every slot.
- At the end of the run the host writes `state.json` with `ended` set and
  `push` null, then closes every link and the listener.

### Frames

Each message is one JSON text frame. A client sends two kinds:

- `{"t": "hello", "token": "<token>"}` as its first message, within
  **push hello**. The host closes a link with code 1008, and sends it
  nothing, when the first message is not a hello with this run's token, or
  when no message comes in time.
- `{"t": "ack", "n": <n>}` after it applied frame `n`. An ack of a frame
  not sent, or of a frame at or before the last ack, changes nothing.

Text that is not JSON closes the link with 1007. A frame over **push
frame**, a fragmented frame and an unmasked frame close it with 1002.

The host sends these kinds. Each frame also carries `n`, which numbers the
link's frames from 1, and `run`:

| `t` | Fields | When |
|---|---|---|
| `welcome` | `protocol`, `version` | As frame 1, in answer to the hello |
| `line` | `first`, `at`, `text` | After each log line it writes. `text` is the line without its line break, `first` is the first `seq` of its segment, and `at` is its byte offset in that segment |
| `state` | `state` | After each `state.json` write, with the document as written |
| `live` | `live` | After each `live.json` write |
| `init` | `init` | After each `init.json` write |
| `resync` | none | When an ack frees the window after the host dropped frames |

A link may hold at most **push window** frames that its client has not
acked. The host drops each frame past that, and sends one `resync` in their
place once an ack frees room.

### How the mod uses it

- A chat on this computer opens the link that `state.json` `push` names,
  at `ws://127.0.0.1:<port>/`, through Herdr's `websocket` module, and
  sends the hello. It opens no link for a remote session, for a
  `state.json` with no valid `push`, or for an ended run.
- It applies each frame on the same serial chain as its watch and its
  beat, then acks it.
- A `line` frame whose `seq` is the next one, and whose `first` and `at`
  match the place the mod has read up to, gives the line and moves that
  place. A line that opens a new segment has `first` equal to its `seq`
  and `at` 0. A line the mod has read already is skipped.
- These make the mod read the files, as a full reload does: each welcome,
  a gap in `n`, a gap in the line `seq`s, a `first` or `at` that does not
  match, a `line` whose `text` is not a log line, a `resync`, and a frame
  of another `run`.
- A first frame that is not a welcome, as frame 1, of the mod's own
  protocol closes the link.
- When a link drops after its welcome, the mod reads the files. After a
  link drops or cannot open, the next `state.json` the mod reads opens a
  new one after 1, 2, 4, 8, 16, then every 30 s. A welcome starts the waits
  again from 1 s.
- The folder watch and the beat run as they do with no link. A link that
  never opens, or drops, shows no "Reconnecting".
- A watch batch can read `state.json` before the link gives the `state`
  frames the host sent earlier, so the mod orders every state it gets by
  the end of the log it lists: the `first` of its newest segment, then that
  segment's `bytes`. The mod drops a state of its own `run` whose log ends
  before that of the state it holds, from the link or from a file read,
  and keeps the state it holds. The host writes a log line before each
  change of `requests`, so two states with the same log end list the same
  requests. `beat_at` is no order key, because two writes in the same
  millisecond share it.
- When Herdr loads a newer build of the mod, the older build's objects can
  live on and keep their links open. Each build of `source.js` numbers
  itself in a count that all builds in Herdr's runtime share. Before a
  build opens a link, it closes every link an older build left open. A
  build older than the newest one that opened a link opens no link, and a
  link of an older build that is still opening is closed as soon as it
  opens. A build that loads but opens no link, such as a broken save that
  leaves the older build running, closes nothing and stops no build.

## The inbox

The mod gives the host commands as files in `in/`.

```json
{"protocol": 1, "id": "<uuid from the name>", "cmd": "user", "from": "<mod copy>", "at": 1795430400000, "text": "Run the tests.", "paths": [], "now": false}
```

- The file name is `<time>-<uuid>.json`, and `id` is the same `<uuid>`. A
  `.json` file whose name has another shape, or whose `id` differs from its
  name, gets `error: "bad-command"` and is renamed to `<name>.bad`.
- `from` names the mod copy that sent it. Each chat pane picks a random
  UUID when it opens.
- Locally the mod writes the file with `writeTextFile(path, text, null)`.
  Remotely it calls `send`.
- The host starts reading `in/` once Claude Code answers `initialize`. It
  watches the folder, also reads it every **beat**, and applies files in
  name order, one at a time. It skips names that start with `.` or do not
  end in `.json`.
- A file that does not parse may be half written. The host tries it again
  every 200 ms. After 5 s it renames it to `<name>.bad` and writes an `ack`
  with `error: "unreadable"`.
- After it applies a command, the host writes one `ack` and deletes the
  file. `stop` is the one command with no `ack`.
- The host applies each command `id` at most once. It keeps the replies of
  the last 256 commands, and answers a repeated `id` with the first reply.
  So a command that `send` writes twice under two names reaches Claude Code
  once.
- A file the host fails to apply gets a `notice` with `level: "error"` and
  is deleted.

### Commands

| `cmd` | Fields | `ack.result` when ok |
|---|---|---|
| `user` | `text` string, `paths` list of strings, `now` boolean | `{state: "sent"}` or `{state: "queued"}` |
| `edit` | `qid` UUID, `text` string, `paths` list of strings | `{}` |
| `unqueue` | `qid` UUID | `{state: "removed"}` or `{state: "withdrawn"}` |
| `send_now` | `qid` UUID | `{state: "sent"}` |
| `bang` | `command` string | `{state: "running"}` or `{state: "waiting"}` |
| `answer` | see "Permissions and questions" | `{}` |
| `interrupt` | none | `{still_queued}`, a list of message uuids |
| `set_model` | `model`, a string or null | `{model}`, the model Claude Code set, or null |
| `set_permission_mode` | `mode`, one of the six `run` takes | `{mode}`, the mode Claude Code set, or null |
| `set_effort` | `effort`: `low`, `medium`, `high`, `xhigh`, `max` or null | `{effort}` |
| `set_max_thinking_tokens` | `tokens`, a whole number of at least 0, or null | `{}` |
| `stop` | none | none, see below |

Errors any command can get:

- `bad-command`: an unknown `cmd`, a missing field, or a field of the wrong
  type, `from` and `at` included. Nothing changes.
- `protocol`: a `protocol` that is not the host's own. `stop` never gets
  it.
- `ended`: the host has begun to exit.
- `claude`: Claude Code refused a control request. Its text is in
  `message`, and nothing changes.

**`user`** sends a message.

- `paths` lists absolute paths of attached files on the host's machine.
  Each starts with `/` and holds no control character, or the ack is
  `bad-command`. Each must exist, or the ack is `missing-path` with the
  missing paths in `paths`.
- The host appends the paths to the text: the text with trailing white
  space removed, then each path, joined by single spaces. When the text's
  last line is a code fence line, such as the closing fence of a block, the
  paths start on a new line, so the fence still closes. Hosts before 1.20.0
  put them after a space. A path that holds white space or `"` goes in
  double quotes, with each `"` and `\` escaped.
- Text over **message** gets `too-long`.
- The held items plus the items of every message sent and not yet taken or
  withdrawn, with this one added, must fit **pending**, or the ack is
  `queue-full` and nothing is sent or queued. This holds for every path
  below, because a sent message can come back to the queue.
- When `now` is true, the host sends it at once and alone, even mid-turn:
  `sent`.
- When `main_turn` is false, the host sends every held item and then this
  message, as one message, and clears `paused`: `sent`. This holds while
  background agents or background commands still run.
- Otherwise the host queues it and clears `paused`: `queued`.
- The command's `id` becomes the item's `qid`.

**`edit`** replaces the text and paths of a held item, with the checks of
`user`, its new text counted in place of its old. An item that has been
sent gets `already-sent`. Any other `qid` the queue does not hold gets
`unknown-qid`.

**`unqueue`** cancels an item.

- A held item leaves the queue: `removed`.
- For a sent item not yet taken, the host asks Claude Code to cancel the
  message with the SDK's `cancelAsyncMessage(uuid)`. If Claude Code drops
  it, the host writes `withdrawn` and acks `withdrawn`. The other items of
  that message go back to the queue, and its `!` results to the held
  context. If Claude Code has taken it, the ack is `already-taken`.
- A taken item gets `already-taken`. Any other `qid` gets `unknown-qid`.

**`send_now`** takes a held item out of the queue and sends it at once,
even mid-turn. An item that has been sent gets `already-sent`, and any
other `qid` gets `unknown-qid`.

**`bang`** runs a `!` line (see "`!` lines"). `command` is the line
without its `!`. A command over **bang command** gets `too-long`. While
another `!` line runs, it waits: `waiting`.

**`answer`** answers a request (see "Permissions and questions").

**`interrupt`** pauses the queue, stops a running `!` line, and calls the
SDK's `interrupt()` (see "Interrupt").

**`set_model`** sends Claude Code a `set_model` control request.
**`set_permission_mode`** calls the SDK's `setPermissionMode`, and
**`set_max_thinking_tokens`** its `setMaxThinkingTokens`. **`set_effort`**
calls `applyFlagSettings({effortLevel})`, and null drops the flag, so
the settings' `effortLevel` or the model's default applies. On an ok
answer the host updates `state.json` `model`, `permission_mode` or
`effort`. The mod sends no `set_max_thinking_tokens`.

**`stop`** ends the host as "Exit" says. Its shape is frozen for every
protocol version: `{"cmd": "stop", "id": "…"}` in a well-named file, with
every other field ignored. It writes no `ack`: the `exit` line is its
answer. A session pane sends it for `/exit` and `/quit`, for the switch to
a terminal, and to restart an older host.

## How things flow

### A user message

1. The mod shows the message at once as a pending row and writes `user`.
2. The host acks `sent` or `queued`.
3. When the host sends the message, it writes `sent`. It sends an
   `SDKUserMessage` with its own `uuid`, the `!` context first, then the
   text, and `session_id: ""`.
4. Claude Code replays the message as an `sdk` user line with `isReplay:
   true`. The host matches the replay to its message by `uuid`, else by
   text, and writes `taken`.
5. The mod draws the user row from the replay and drops the pending row.

The mod keys a pending row by the command's `id`, which is the item's
`qid`. Before it writes, it refuses what it can check itself: text over
**message**, a `!` command over **bang command** or empty, and its own
pending rows over **pending**. Then:

- an `ack` sets the row's state from `result.state`, or marks it refused
  with the error.
- `queue` lines set their items to queued, and add rows for items another
  pane sent.
- **Send now** on a queued row writes `send_now` with the row's `qid`. A
  refused ack or a failed write leaves the row queued, with the reason.
- **Cancel** on a queued row writes `unqueue` with the row's `qid`. An ok
  ack, `removed` or `withdrawn`, marks the row cancelled, and the row stays
  with its text. A refused ack, `already-taken` included, or a failed write
  leaves the row as the host's lines set it, and the pane says it was not
  cancelled.
- `sent` sets its rows to sent, and `taken` removes them.
- `withdrawn` marks its rows withdrawn, or queued when `requeued` is true.
- A send the mod could not deliver marks its row refused. A later line
  about that row wins.
- When the host ends, rows still sending are marked refused with `ended`,
  and with `no-host` when the folder is gone.
- Refused and withdrawn rows stay with their text, so no message is lost
  without a sign. They count against **pending** in the mod, and the
  oldest go first when a new row needs the room.

A message sent mid-turn waits in Claude Code until the running tool
returns, then joins the same turn. So `sent` can come long before `taken`.

### The queue

- The host, not Claude Code, holds the queue, so Edit and Cancel work until
  an item is sent.
- When `main_turn` turns false, and the queue holds items and is not
  paused, the host sends every held item as one message, in queue order,
  with the texts joined by a blank line. That happens at one of these:
  - The main turn's `result`, once Claude Code has sent a
    `session_state_changed` in this run. With background agents,
    `session_state` is still `running` then.
  - **settle** after the main turn's `result`, with no
    `session_state_changed` in the run.
  - A `session_state` of `idle` with no `result`, unless it is the stale
    `idle` that "`main_turn`" describes.
  - A take-back that ends the main turn, as below.

  A `result` with a `queued_turn_count` above 0 sends nothing. The queue
  then goes out at the `result` of the turn Claude Code queued.
- The queue waits while `main_turn` is true. A send sets it true until the
  `result` of the turn the send starts, so a second message never goes
  into that turn.
- A message taken back with `unqueue` before Claude Code takes it ends
  that wait when no other message of its window still waits, whatever the
  order of the take-backs (see "`main_turn`" for the windows). Its other
  items then go out at once unless the queue is paused. A sent message
  from an earlier turn whose replay never came does not count.
- An interrupt pauses the queue. It goes out again with the next `user`
  command, after the held items, or item by item with `send_now`.
- When the host ends, `exit.unsent` lists the held items.

### `!` lines

A `!` line sent as a user message goes to the model as text and costs a
turn. So the mod sends a line that starts with `!` as `bang`, with the
line after its `!` as `command`. It appends attached paths, each in single
quotes with each `'` written as `'\''`, so the shell takes each as one
word.

1. The host writes `bang` and runs the command with `$SHELL -c`, or `/bin/sh
   -c`, in the session's folder, with the child environment, in a process
   group of its own.
2. It keeps the last **bang output** of each stream, and kills the process
   group after **bang time**, or on `interrupt` or exit.
3. It writes `bang_result`, and starts the next waiting `!` line.
4. It holds the result as context and raises `pending_context`. The next
   message it sends starts with one text block per held result:
   `<bash-input>git status</bash-input>\n<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`,
   the form Claude Code's own `!` mode writes to the transcript.
   `pending_context` goes back to 0.
5. If that message is `withdrawn`, its results go back to the held
   context, ahead of newer ones.
6. A `!` line needs no idle session and starts no turn. Context that no
   message carries before the host ends is not sent.

The mod draws one row from the `bang` line's command, or the `bangs` of
`state.json` when it attached mid-run, and the `bang_result`. It leaves the
`<bash-input>` blocks out of a replayed user row, because they already show
as rows.

### Permissions and questions

Claude Code asks through `can_use_tool`, and the SDK calls the host's
`canUseTool(toolName, input, options)`. The host:

1. Writes `request` and adds it to `state.json` `requests`.
2. Waits for the first valid `answer` with that `request_id`, or for the
   SDK's abort signal. It sets no time limit.
3. On an answer, writes `answered`, removes the request, and returns the
   decision to the SDK.
4. On the abort signal, writes `cancelled` with reason `withdrawn`, removes
   the request, and returns a deny.

The first answer per `request_id` wins. Several mod copies can show the
same card. A later answer gets `already-answered`, an answer to a cancelled
request gets `withdrawn`, and an id the host never saw gets
`unknown-request`. A malformed answer gets `bad-answer`, and the request
stays open.

The fields of `answer`:

| Field | Type | When |
|---|---|---|
| `request_id` | string | Always |
| `behavior` | `"allow"` or `"deny"` | A permission, and a question's cancel |
| `always` | boolean, false when absent | A permission allow only |
| `message` | string of at most 8 KiB, optional | A deny only |
| `interrupt` | boolean, false when absent | A deny only |
| `answers` | object of question text to answer string | A question's answer, with no `behavior` |
| `annotations` | object of question text to `{notes?, preview?}` strings, optional | A question's answer only |

The host builds each decision from these fields and the request it holds.
The mod never sends `updatedInput` or `updatedPermissions`.

| `answer` fields | Decision the host returns |
|---|---|
| `behavior: "allow"` | `{behavior: "allow", updatedInput: <the request's input>}` |
| `behavior: "allow", always: true` | The same, plus `updatedPermissions` (below) |
| `behavior: "deny", message?, interrupt?` | `{behavior: "deny", message}`, plus `interrupt: true` when given |
| `answers`, `annotations?` | `{behavior: "allow", updatedInput: {questions, answers, annotations}}` |

- A deny with no `message`, or an empty one, gets the message `The user
  denied this in agent chat.` A deny with a note gets `The user denied this
  in agent chat, with this note: <note>`, so Claude knows the user wrote
  it.
- A deny with `interrupt: true` ends the turn: Claude Code writes `[Request
  interrupted by user for tool use]` and a `result` with `terminal_reason:
  "aborted_tools"`.
- A permission answer with `answers` or `annotations`, a question answer
  with `always`, and a question allow without `answers` get `bad-answer`.

**Always allow** saves the rule in the project, as Claude Code's own "don't
ask again" does. The host takes every suggestion with `type: "addRules"`
and `behavior: "allow"`, sets each one's `destination` to `localSettings`,
and returns them as `updatedPermissions`. Claude Code then writes the rules
to `<project>/.claude/settings.local.json`. A rule is what Claude Code
suggests, such as the exact command `Bash(touch x.txt)`. A request with no
such suggestion gets `no-rule`, and the mod offers Always allow only when
there is one.

`answered.rules` lists each saved rule as `Tool(content)`, or `Tool` with
no content. A rule that is not an object with a string `toolName` and an
optional string `ruleContent` is listed as its JSON, and a `rules` value
that is not a list as one JSON entry. A malformed rule never stops the
answer.

**Questions** (`tool_name` `AskUserQuestion`):

- `answers` maps each question's exact text to a non-empty answer. A single
  choice is the option's label, a multi-select joins labels with `, `, and
  free text is the text. A missing or extra key gets `bad-answer`.
- `annotations` maps question text to `{notes?, preview?}`.
- Cancelling a question is a `deny`.
- A card for a question whose `input` was cut or dropped offers Cancel
  only, because an answer must name each question's exact text.

### Sub-agents

Every message a sub-agent produces carries `parent_tool_use_id`, the
`tool_use_id` of its Agent call, and `agent_id`, its `task_id`. The mod
nests these rows under the Agent row.

A sub-agent's permission request names the sub-agent's own `tool_use_id`.
The host fills `request.agent_id` from `agentID` in the `canUseTool`
options. Otherwise, and for `parent_tool_use_id` always, it looks up the
`assistant` line whose `tool_use` block has that `tool_use_id`. That line
comes before the request, so the host keeps a map of `tool_use_id` to
`{agent_id, parent_tool_use_id}` until the turn's `result`.

### Interrupt

`interrupt` answers at once. Claude Code then writes the partial text as an
`assistant` line, `[Request interrupted by user]`, `message_stop` with
`abandoned_blocks`, and a `result` with `terminal_reason:
"aborted_streaming"`. Open requests are withdrawn. The process stays up,
and the next message starts a normal turn.

A message sent mid-turn can still wait in Claude Code when the interrupt
comes. The answer's `still_queued` lists the `uuid`s of the messages Claude
Code keeps. For each message sent and not yet taken:

- If `still_queued` names it, it stays sent, and gets `taken` when its
  replay comes.
- If not, the host writes `withdrawn` with `requeued: true` once the
  interrupt's `result` has come with no replay of it. Its items go back to
  the head of the paused queue, and its `!` results to the held context.
  **pending** already counted them, so they fit.

A session pane's Stop writes `interrupt` and sends no second one before
the ack.

**Interrupt wait.** An `interrupt` that comes while `session_state` is not
`idle`, or while a message sent at `idle` waits for its turn to start,
starts a timer of **interrupt wait**. A message sent at a `result` and
followed by an `idle` that Claude Code reported before the message
reached it also waits for its turn to start. The timer belongs to the
work the `interrupt` was aimed at, and only that work's end stops it:

- The main turn running at the `interrupt` ends at its `result`, or at an
  `idle` with no `result`, the stale `idle` of "`main_turn`" included.
- Background agents and background commands that run while no main turn
  runs end at an `idle`, stale or not. A `result` does not end them,
  because it comes from a turn that started after the `interrupt`. While
  a main turn runs, they do not hold the timer. It stops when a main turn
  starts, and starts again with the full **interrupt wait** when no main
  turn runs, such as at that turn's `result` with no `queued_turn_count`.
  So a message sent just before or after the `interrupt` can run a turn
  longer than **interrupt wait**, and background work that still ignores
  the `interrupt` after it ends the host.
- The `interrupt` waits for each message that is not yet taken and was
  sent after Claude Code's last `session_state_changed` or `result`, and
  for each message a new main turn waits for: a message sent while no main
  turn ran, and the messages a turn waits for after a stale `idle`. Such a
  message stays in the wait only until its turn starts. It ends at a
  `result`, at a take-back of it, at a stale `idle` it did not make stale,
  or at the start of any main turn while no main turn the `interrupt` was
  aimed at still runs: a replay, `system/init` or an `assistant` message
  with no `parent_tool_use_id`. The turn that starts is not work the timer
  waits on, so a turn longer than **interrupt wait** keeps the host
  running. A new `interrupt` during that turn is aimed at it. If Claude
  Code never starts the turn, the timer runs out.
- The `idle` the host sets **settle** after a `result`, and an `idle` with
  no message waiting for its turn, end all of it.

The timer stops when all the work it belongs to has ended. A message sent
after the `interrupt` is not that work, so its take-back and its `result`
do not stop the timer, and its turn does not inherit the timer. The timer
stops before the queue goes out, so a turn the queue then starts gets no
timer from the earlier `interrupt`. A second `interrupt` does not
restart the timer, and adds the work it is aimed at to the work the timer
waits on. If it runs out, the host takes Claude Code as stuck. It ends Claude Code as for
`stop` and exits with reason `interrupt-ignored` and code 1. The chat
shows the Ended bar with **Resume**, and the resume starts a new Claude
Code on the same session. An `interrupt` whose control request Claude Code
never answers gets its `ack` when the host closes the SDK query: `ok:
false`, error `claude`, and the SDK's message `Query closed before response
received`. An `interrupt` at `idle` with no message waiting starts no
timer. A host 1.26.0 and earlier holds background work to the timer
while a main turn runs, so it ends Claude Code when a main turn that
started after the `interrupt` runs longer than **interrupt wait**. Hosts
1.27.0 and 1.28.0 also give back a message the answer leaves out before
any `result`, at the answer or at a stale `idle`.

### A running Bash command

Claude Code makes a Bash call that runs for more than a few seconds a task,
with `system/task_started`, `task_type: "local_bash"` and the call's
`tool_use_id`. A short call gets no task, and its output shows only with
its `tool_result`.

- The host polls a task with the `get_task_output` control request, when
  the task is in the foreground and of the main thread: `is_backgrounded`
  is not true, and the message has no `parent_task_id`. It polls at most
  **outputs** tasks at one time, and a task past that gets no polls.
- Claude Code answers with `output`, the last 8 KiB the command wrote,
  `total_bytes` and `truncated`. The host sends the next request one
  **output poll** after each reply, so two requests for one task never
  overlap.
- When `total_bytes` grew, the host puts the reply in `live.json`
  `outputs`. Otherwise it writes nothing.
- The polls of a task stop at its `task_notification`, at a `task_updated`
  that ends it or moves it to the background, at the call's `tool_result`,
  and at a `result`. The host then takes the task out of `outputs`, and
  drops a reply that comes after that.
- A refused request, such as from a Claude Code that does not know
  `get_task_output`, or a reply without a string `output` and a whole
  `total_bytes`, stops the polls of that task with no notice, takes it out
  of `outputs` and frees its place among the **outputs** tasks. The output
  then shows only with the `tool_result`.
- The output never goes to the log. The `tool_result` carries the final
  output, and the mod shows that in place of the polled text.
- While the call runs, the mod shows the polled text as the row's output,
  its newest 10 lines or 1000 characters, with **Show all** for the rest.

### A quiet turn

While `session_state` is `running`, or a message sent at `idle` or at a
`result` waits for its turn to start, the host watches for output from Claude Code. Every
message the SDK reads counts as output, `stream_event` and
`thinking_tokens` included. A `get_task_output` reply counts only when its
`total_bytes` grew, so a command that keeps printing gets no notice, and a
command that hangs with no output still gets one. The clock starts again at
each message, and when the turn starts or an answer moves it from
`requires_action` back to `running`. An open request and `idle` stop the clock.

When **quiet** passes with no output, the host writes one `notice` with
`level: "warn"` and `source: "host"`: `Claude Code has sent no output for
90 s. The turn still runs, because a long tool run or a background agent
can be quiet.` It checks at each **beat**, so the notice comes within one
**beat** after **quiet**. It never ends or interrupts the turn. It writes
no second notice for the same quiet stretch. The next message ends the
stretch, so a later stretch of **quiet** gets a new notice. Nothing clears
a notice: the next output shows in the chat after it.

### Model, mode and effort

`set_model` and `set_permission_mode` act from the next turn, whose
`system/init` carries the new values. `set_model` also makes Claude Code
replay a `<local-command-stdout>Set model to …</local-command-stdout>` user
line. Neither writes user settings. `set_effort` applies from the next
message.

A session pane shows the three values from `state.json`, never from its own
pick alone, so every pane on a session shows the same values. It sends
`set_model` with an `init.json` `models` entry's `value`, and offers only
the effort levels that entry's `supportedEffortLevels` lists.

## Subcommands

The short subcommands run as `node <root>/host/<version>/host.mjs`. Each
prints one JSON object on stdout and exits. `exec` runs no shell, so the
path the mod passes to `exec` is absolute, or relative to the home folder,
where `exec` starts, such as
`.config/herdr-app/agent-chat/host/1.0.0/host.mjs`.

### `send`

```
node host.mjs send --id <id> <json> [<json> …]
```

- `--id <id>` comes first. The arguments after it are pieces of one JSON
  text, joined with nothing between them, so a split may fall anywhere.
- The mod passes the command as one argument when it is at most
  **argument**, and otherwise splits it at character boundaries into
  pieces of at most **argument**.
- `send` checks that the text is a JSON object with a string `cmd`, and
  that its `id`, when present, is a lowercase UUID. It adds `id`, `at` and
  `protocol` when they are missing, and writes `in/<time>-<id>.json`
  through a temporary name and a rename.
- The mod runs it with `exec('node', [<host.mjs>, 'send', '--id', <id>,
  <json>…], {on, timeout: 30000})`. Exit 0 with `ok: true` and the
  command's `id` delivers the command, and any other reply marks the row
  refused. An `exec` that rejects or times out is a dropped link: the mod
  tries the same command again after 1, 2, 4, 8, 16, then every 30 s, while
  the pane is open. A retry can write a second file for a command whose
  reply got lost. The host applies that `id` once.

| Exit | stdout |
|---|---|
| 0 | `{"ok": true, "id": "…"}` |
| 2 | `{"ok": false, "error": "bad-command"}` |
| 3 | `{"ok": false, "error": "no-host"}`: no `hosts/<id>/` folder |
| 4 | `{"ok": false, "error": "ended"}`: `state.json` has `ended` set |

### `tail`

```
node host.mjs tail --id <id> --from <seq | latest> [--wait <ms>] [--max-bytes <n>] [--live-rev <n>] [--with-init]
```

```json
{"protocol": 1, "run": 3, "from": 812, "next": 830, "gap": false, "lines": [], "live": null, "state": {}, "alive": true, "init": null}
```

- `--from` is a `seq` of at least 1, or `latest`.
- `lines` holds the parsed log lines from `from` on, up to `--max-bytes` of
  line text, default and cap as **tail bytes**, and at least one line when
  one exists. A line that is not a JSON object with a whole-number `seq` is
  skipped.
- `gap` is true when `--from` is older than the oldest segment in `log/`.
  `from` is then that segment's first `seq`, and otherwise `--from`.
- `next` is the `seq` to pass as the next `--from`.
- `--from latest` returns no lines, and `from` and `next` set to the newest
  `seq` plus 1.
- `state` is `state.json` as it is now.
- `live` is `live.json` when its `rev` differs from `--live-rev`, else null.
- `init` is `init.json` with `--with-init`, else null, and null while
  `init.json` does not exist.
- `alive` is true while `state.ended` is null and the lock is held. It is
  computed on the host's machine, so two machines' clocks are never
  compared.
- `--wait` makes it a long-poll. With nothing new, `tail` waits up to
  `--wait` ms, at most **tail wait**, for a new line, a new `live` rev, a
  change of `state` other than `beat_at`, or a change of `alive`. After the
  first change it waits **tail settle** more, then prints. It watches the
  folder and polls every 250 ms. During a long-poll it starts no lock
  recheck that would end after `--wait`, and keeps its first `alive`
  instead.
- `protocol` is the protocol of this `host.mjs`. When `state.json`'s
  `protocol` differs, it prints `{"protocol": 1, "mismatch": 2, "state":
  {…}}`, with the folder's protocol in `mismatch`, and no lines.

| Exit | stdout |
|---|---|
| 0 | A reply, `alive: false` included |
| 1 | `{"error": "unreadable"}`: `state.json` exists but cannot be read, does not parse, is not an object or passes **state**, or a log segment cannot be read or passes **segment** |
| 2 | `{"error": "bad-arguments"}`, with the reason on stderr |
| 3 | `{"error": "no-host"}`: no `hosts/<id>/` folder, or no `state.json` in it |

The mod reads exit 2 as a refusal and stops following the session, and
exit 3 as "Session not found". It reads any other failure, and an `exec`
that rejects or times out, as a dropped link.

### `sessions`

```
node host.mjs sessions --cwd <folder>
```

Lists at most 20 Claude Code transcripts of the project at `<folder>`, for
Continue in chat and for resuming a past session.

```json
{"sessions": [{"session_id": "…", "modified_at": 1795430400000, "bytes": 182311, "first_prompt": "Fix the flaky test in…", "title": "Flaky test fix", "host": "ended", "held": false}], "config_dir": "/Users/you/.claude"}
```

- `--cwd` is required: an absolute path with no control character. The
  host loads that folder's environment first (see "The folder's
  environment"). A folder that does not exist loads none.
- `--config-dir`, an absolute path with no control character, reads the
  transcripts of that account folder in place of the folder's own
  `CLAUDE_CONFIG_DIR`. The mod passes it for the account a terminal's
  Claude Code ran under.
- A transcript is a file `<session id>.jsonl`, with a lowercase UUID as the
  id, in the project's transcript folder (below). The host goes through them
  by modification time, newest first, then by `session_id`. It skips each
  automated session and stops at 20, so automated runs never push a
  person's session out of the list.
- `modified_at` is the file's modification time in whole milliseconds, and
  `bytes` is its size.
- `first_prompt` is the text of the first `user` entry that is not
  `isMeta` and holds text: the string content, or its `text` blocks joined
  with a line break, cut to 200 code points. It is null when there is
  none. The host reads each transcript as a stream, up to that entry.
- `title` is the last `custom-title` entry's `customTitle`, else the last
  `ai-title` entry's `aiTitle`, trimmed, cut like `first_prompt`, and null
  when empty or absent. The host reads it from a listed transcript's last
  64 KiB, because Claude Code appends these entries again after each turn.
- `host` is `alive` or `ended` when a host folder's name, or its
  `state.json` `session_id`, is that id, and null otherwise. It is `alive`
  when the lock is held and `ended` is not set, and `alive` wins over
  several folders. A folder whose `state.json` cannot be read matches only
  by name, and counts as alive while its lock is held.
- `held` is true when a live Claude Code process holds the session: a
  record in `sessions/` under `CLAUDE_CONFIG_DIR` or `~/.claude`, as the
  startup check reads them (see "Startup, in order"), names the session
  and its `pid` runs. With `--config-dir`, it reads that folder's records,
  and the records of the folder's own `CLAUDE_CONFIG_DIR` too, because the
  resumed host runs under that account. When a sessions folder cannot be read, `held` is
  true for every session. The mod takes a missing `held` as true.
- A transcript that is gone by the time `sessions` reads it is left out.
- `config_dir` is the account folder whose transcripts it read, named as
  `state.json` names it.
- A project with no transcript folder prints `{"sessions": [],
  "config_dir": …}`.

A session is **automated** when its first prompt shows that no person
typed it:

- its text, past leading white space, starts with `<scheduled-task`, or
- it has `isSidechain` true, or
- it carries `origin`, `promptSource` or `turnOrigin`, and neither
  `turnOrigin` nor `origin.kind` is `human`.

A prompt with none of those fields is a person's, as a slash command such
as `/clear` writes none. A session that an agent-chat host ran, by its
host folder, is never automated, even though the SDK marks its prompts. A
host folder goes after **retention**, so such a session can drop out of
the list after that.

**The transcript folder** is `<config>/projects/<name>`, with `<config>`
the `CLAUDE_CONFIG_DIR` when it is set and not empty, else `~/.claude`. The
host passes `CLAUDE_CONFIG_DIR` on to Claude Code, so both read the same
folder. `<name>` comes from `<folder>`, as Claude Code names it:

1. Resolve `<folder>` to its real path. A path that does not exist stays
   as given.
2. On macOS, normalize it to Unicode NFC.
3. Replace every UTF-16 code unit other than `A-Z`, `a-z` and `0-9` with
   `-`.
4. A name longer than 200 characters keeps its first 200, then `-` and the
   path's hash in base 36: the absolute value of the 32-bit hash
   `h = (h << 5) - h + code unit` over the path's UTF-16 code units.

`test/fixtures/project-folders.json` records real cases of this rule.

| Exit | stdout |
|---|---|
| 0 | `{"sessions": […], "config_dir": …}` |
| 1 | `{"error": "unreadable"}`: the transcript folder, a transcript or the hosts folder cannot be read |
| 2 | `{"error": "bad-arguments"}`, with the reason on stderr |

### `version`

```
node host.mjs version
```

```json
{"protocol": 1, "version": "1.0.0", "sdk": "0.1.0", "node": "v24.1.0"}
```

`protocol`, `version` and `sdk` come from `version.json`, and `node` is the
running Node's version. It also checks that the SDK loads.

| Exit | stdout |
|---|---|
| 0 | The version object |
| 2 | `{"error": "bad-arguments"}`: `version` takes no argument |
| 4 | `{"error": "broken", "reason": "…"}`: the SDK cannot be loaded or `version.json` cannot be read |

## History

`--resume` does not replay old messages. So at a resume the host replays
the transcript itself, before the SDK starts. History shows the live
chain of the conversation, not every entry, and it reaches back across
each compaction.

- The transcript is `<session id>.jsonl` in the transcript folder of the
  host's working folder (see "`sessions`").
- First the host may copy the transcript from another account folder: the
  `--adopt` folder, then `~/.claude`. A host from before the folder's
  environment ran under `~/.claude` even where mise sets another
  `CLAUDE_CONFIG_DIR`, so its transcript is there. A terminal's Claude Code
  may have run under any account, which `--adopt` names. The host copies
  from a folder when all of these hold:
  - the transcript folder is not the one under that folder,
  - it holds no `<session id>.jsonl`, and
  - the same project folder under `<that folder>/projects` holds one.

  It copies the session's folder `<session id>/` first, with its
  `subagents/` and `tool-results/`, but only when the destination has no
  such folder. It then copies the transcript to a temporary name and links
  it in place, so a transcript that appears meanwhile is never
  overwritten. When the link finds a transcript there already, the copy
  counts as done, with no notice, and the replay reads that transcript.
  The source stays where it is, and the host always deletes the temporary
  file. When any other step fails, the host removes the session folder it
  copied, writes a `warn` notice, and the resume goes on with no
  transcript, as below.
- The host reads the file twice, each time as a stream. A line that does
  not parse, or is not a JSON object, is passed over.
- The first read finds the live chain. The host keeps each entry's `uuid`
  and its parent. The parent is `parentUuid`, except on a
  `compact_boundary`, where it is `logicalParentUuid`. Claude Code writes a
  boundary with a null `parentUuid`, and `logicalParentUuid` names the
  last entry before the compaction. From the newest `user` or `assistant`
  entry whose `isSidechain` is not true, the host follows the parents back
  until a parent the file does not hold, or an entry it already visited.
  A missing or non-string parent ends the walk too. Each entry joins the
  chain at most once, so a malformed transcript cannot loop the walk. This
  leaves out the turns a rewind abandoned, as Claude Code does.
- The chain then takes in the side-branch tool results. When Claude makes
  parallel tool calls, Claude Code writes one `assistant` entry per call
  and links the result of an earlier call to that call's entry, so the
  result sits off the chain. The first read also keeps the `tool_use` ids
  of each `assistant` entry, and the `tool_use_id`s of each `user` entry
  whose content is a non-empty list of `tool_result` blocks with string
  ids. Sidechain entries, and entries with no message or no content list,
  are passed over. Such a `user` entry off the chain joins it when each id it
  answers is a `tool_use` on the chain that no chain entry answers yet.
  When several entries answer the same call, only the first in file order
  joins. A result from a rewound turn answers no call on the chain, so it
  stays out. Entries below a side-branch result, such as its attachments,
  do not join.
- The second read writes one `history` line per live-chain entry of type
  `user` or `assistant`, and per `system/compact_boundary`, in file order.
  Other entries are passed over.
- The chain crosses every compaction. So the entries that Claude Code
  kept across a compaction, and the older conversation, replay before the
  `system/compact_boundary`. The compaction summary, a `user` entry with
  `isCompactSummary`, replays after it, and the newer entries follow.
- The host keeps the newest entries within **history** and counts the rest
  in `history_end.skipped`. Entries from before a compaction count toward
  these limits too. Each line passes the cut rule before the host measures
  it.
- With no transcript, the host writes `history_end` with `count` 0, and
  Claude Code then ends the run as `session-not-found`. A transcript that
  cannot be read gets a `warn` notice, then the same `history_end`, and the
  run goes on.
- A signal or a lost lock during the replay ends it at once, with no
  `history_end`, and the SDK does not start.

The mod draws `history` lines with the same normalizer as `sdk` lines.

## Status in Herdr

The host reports its status on its own terminal with OSC 7501, in the
format Claude Code uses:

```
ESC ] 7501 ; state=<state>:app=agent-chat[:kind=<kind>][:title=<base64>][:msg=<base64>] ESC \
ESC ] 7501 ; state=clear ESC \
```

- `title` and `msg` are base64 of UTF-8. Before encoding, the host turns
  each run of white space into one space, trims the ends, and cuts a title
  to 192 characters and a message to 2048. An empty field is left out.
- `title` is the text, with its paths, of the first message with non-blank
  text that the host sends in this run. Until then it is the last part of
  the session's folder.
- `kind` and `msg` come only with `state=blocked` and an open request.
  A question wins over a permission request, and the oldest of the winning
  type gives them. For a question `msg` is the first question's text. For a
  permission it is the display name, then `: ` and the first non-blank of
  the input's `command`, the input's `file_path` and the request's
  `description`.

| `session_state` | Report |
|---|---|
| `idle`, with `background_tasks` empty | `state=idle` |
| `idle`, with `background_tasks` not empty | `state=working` |
| `running` | `state=working` |
| `requires_action` | `state=blocked`, with `kind=question` or `kind=permission` when a request is open |
| any other | no report |

So a chat whose main turn is over shows `working` while a background agent
or background command runs, and `idle` once Claude Code's background task
list is empty. An open request still shows `blocked`. `main_turn`, and so
the queue and the mod's activity line, do not follow this report. A host
before 1.30.0 maps `session_state` alone, so with only background commands
left it reports `idle`.

The host checks the report each time `state.json` changes in memory, and
writes it only when it differs from the last one. When the run's outcome
is known, it writes `state=clear` once, before it ends Claude Code, and no
report after it. A host that a startup check refuses writes no report.
Herdr drops a terminal's status when its process ends.

The mod's own status strip reads `state.json`. Herdr's agent list does not
show the host's terminal, which has no pane.

## Versions, install and update

### Two numbers

- **The protocol**, an integer, is this page's version. It goes up on any
  change a reader of the old version would get wrong: a removed or renamed
  field or kind, a changed meaning, or a new command an old host must not
  ignore. A new optional field or log kind keeps it, because readers ignore
  what they do not know.
- **The host version**, `major.minor.patch`, goes up with every change to
  `host.mjs` or to the SDK pin.

Both live in `mods/agent-chat/host/version.json`, which the mod reads and
the install copies next to `host.mjs`:

```json
{"protocol": 1, "version": "1.0.0", "sdk": "0.1.0"}
```

`sdk` repeats the exact pin in `package.json`, and `start.sdk` comes from
it. A test checks that it equals the pin in `package.json` and
`package-lock.json`.

### Install on a machine

Before it starts a host on a machine it has not confirmed ready, each
caller, such as a chat or the Continue in chat dialog, runs its own check:

1. Run `node <host.mjs> version` through `exec`, with `on` for a remote
   machine. If it names the mod's own protocol and host version, the host
   is ready.
2. Otherwise run the installer the mod carries, `host/install.cjs`, as
   `exec('node', ['-e', <installer>, <root>, <part>, …], {on, timeout:
   300000})`. The installer gets `host.mjs`, `version.json`, `package.json`
   and `package-lock.json` as base64 parts, each part
   `<file>:<index>:<base64>` and at most **argument**. `<root>` is
   `~/.config/herdr-app/agent-chat` for a remote machine, which the
   installer expands itself, and an absolute path on this computer.
3. The installer:
   - checks its arguments: an absolute root with no `..` segment and no
     control character, parts for the four files only with no gap, JSON
     files that parse, and a `version.json` with an integer `protocol` and
     a `major.minor.patch` `version`.
   - checks that its Node meets the SDK's `engines` range, read from
     `package-lock.json`. A range it cannot read counts as not met.
   - writes the files into `<root>/host/.<version>-<random>/`.
   - runs `npm ci --omit=optional --ignore-scripts --no-audit --no-fund`
     there, with a 240 s timeout, so npm installs exactly the locked tree
     with no platform binary of Claude Code and runs no package script.
   - runs `host.mjs version` there, which must name the protocol and
     version of `version.json`.
   - renames the folder to `<root>/host/<version>/`. When another installer
     placed that folder first and it passes the same check, it uses that
     one and deletes its own. A broken folder there is moved aside.
   - prunes old versions. It keeps its own, the two newest others, and
     every version a host with a held lock uses. When a held host's version
     is unknown, it deletes no version folder. It deletes another
     installer's temporary folder only when it is more than an hour old. A
     failed prune does not fail the install.
   - on every error deletes its own temporary folder.
4. The mod shows install progress and any failure in the chat.

npm needs network access to the registry on that machine.

| Exit | Installer stdout |
|---|---|
| 0 | `{"ok": true, "version": "1.0.0"}` |
| 1 | `{"ok": false, "error": "bad-arguments", "reason": "…"}` |
| 1 | `{"ok": false, "error": "node-version"}`: Node does not meet the range |
| 1 | `{"ok": false, "error": "node-version", "reason": "…"}`: the range cannot be read |
| 1 | `{"ok": false, "error": "npm", "reason": "…"}`: `npm` is missing, failed or timed out |
| 1 | `{"ok": false, "error": "broken", "reason": "…"}`: the new folder's `host.mjs version` failed |
| 1 | `{"ok": false, "error": "failed", "reason": "…"}`: any other error |

Each `reason` is at most its last 2 KiB.

A caller's status is `{"state": "checking"}`, `{"state": "installing"}`,
`{"state": "ready"}` or `{"state": "failed", "error", "reason"}`. Beside
the installer's errors, `error` can be the mod's own: `no-node` when `exec`
rejects at step 1, `no-reply` when it rejects at step 2 or the installer
prints no reply or another version, `unreadable` when the mod cannot read
its own files, and `failed` for any other error.

Callers never share a check, because Herdr cancels a closed mod copy's
pending calls and their promises never settle. Two callers can then
install the same version at once, which the installer allows. A mod copy
remembers a ready machine while it runs. A failed check remembers nothing.
A start that fails makes it forget the machine, unless a resume check
refused the start before any host ran. Resume always checks again.

A running host keeps running from its own version folder after an update.

### Mismatch

- The mod reads `protocol` from `state.json`, or `tail`'s `mismatch`.
- Same protocol: the mod talks to the host, whatever its version. An older
  host version restarts on the mod's own (below).
- Another protocol: the mod stops reading the session and sends no
  command. The chat shows "This session runs an older host." with no box
  and no Resume.
- A host refuses every command of another protocol but `stop`.

The host compares the Claude Code version in the initialize response with
`claudeCodeVersion` in the installed SDK's `package.json`, number by
number. An older Claude Code gets a `warn` notice from `host` right after
the `initialize` line, and the host still runs it.

### Push across versions

`push` is an optional field and the push link is an addition, so the
protocol stays 1, and every pairing of host and mod versions keeps the
files.

- A host before 1.18.0 writes no `push`. A newer mod opens no link to it
  and follows it through the files alone.
- A mod from before push ignores `push`. It follows a newer host through
  the files, which the host writes the same with or without a link.
- A mod whose link gets a welcome of another protocol closes the link and
  stays on the files.
- A remote session never uses push, whatever its host writes. The remote
  host still listens on its own loopback address, and the mod long-polls
  with `tail` as before.

### Restart of an older host

An attached chat restarts a host whose `state.json` `version` is older than
the mod's own, so a session gets the current host with no step from the
user. It works the same on this computer and on a remote machine.

1. On each `state.json` it reads, the chat checks that the host is older
   and quiet. Older means a `major.minor.patch` `version` below the mod's
   own, number by number. A missing or malformed version is never older.
2. Quiet means that a restart loses nothing: `ended` is null,
   `session_state` is `idle`, and `requests`, `queue.items`, `bangs` and
   `tasks` are empty lists and `pending_context` is 0. `background_tasks`
   is an empty list, or missing, as in a host before 1.30.0. The chat's own
   outbox must have no row that is sending, queued, sent, running or waiting,
   and no unacked control command. Any other
   missing field, or one of another type, is not quiet.
3. The chat sends `stop`. From then until the restart ends it sends nothing
   else, and says that the host restarts on the current version.
4. When the host ends with reason `stopped`, the chat runs Resume by
   itself.
5. Each attach tries the restart once. When `stop` cannot be delivered, the
   chat stays on the older host. Any other end shows as usual.

Another mod copy can still write a command between this chat's check and
its `stop`, and the `stop` then ends the turn it started.

## Attach and the end of a host

### Starting a chat

A chat pane's props are `{session, machine}`: the session's `<id>` and the
space's machine name, or null for this computer. Props with `takeover`
instead mean a chat that takes a terminal's place (see "Switch between chat
and terminal").

Whatever opens a chat pane hands the start over in the shared value
`agent-chat.start`, an object keyed by `<id>`:
`{"<id>": {"folder": <folder or null>, "at": <time>}}`. A resume start adds
`"resume": true` and needs an absolute folder. It may add `"adopt":
<account folder>`, which the pane passes to `run` as `--adopt` when it is
absolute. A fresh start may add `"prompt": <text>`, the chat's first
message: the pane sends it as a `user` command once it attaches, the same as
a message typed while the chat starts. A fresh start may add `"account":
<account folder>`, which the pane passes to `run` as `--config-dir` when it
is absolute. Each write keeps the other
entries under **start hand-off** old. The opener then splits a chat pane
with props `{session: <id>, machine}`. A takeover opens the chat in its own
pane instead. When the pane does not show in
Herdr's pane list within **split check**, it keeps the entry, so a pane
that shows later still starts. Once the pane shows, the opener records it
in `agent-chat.hosted`, an object keyed by pane id:
`{"<pane>": {"session": <id>, "machine": <machine or null>}}`. The
`agent-chat-pane` header reads that record to know which panes are session
chat panes.

The pane takes its entry out of `agent-chat.start` in its first task, and
only when it is under **start hand-off** old and well formed. It then:

1. Runs the install check for the machine.
2. If it took a start, starts the host with `hc run` and waits for it, as
   "Attach" step 1 says. A resume start first reads the old run's `run`,
   from `state.json` or `tail --from latest`, and runs `sessions --cwd
   <folder>`, unless its opener listed them already. It starts nothing
   when that list names `<id>` with `host: "alive"`, or fails. Then only a `state.json` with a greater `run` counts
   as the start. The host's own startup check refuses a session another
   process holds.
3. Attaches.

A pane that took no start, such as one restored after a Herdr restart,
only checks the install and attaches. It never starts a second host.

### Attach

1. Read `state.json` and `init.json`: locally with `readTextFile`, remotely
   with `tail --from latest --with-init`. With no folder or no `state.json`,
   the chat shows "Session not found", with no box and no Resume. Right
   after `hc run`, the launcher waits for `state.json` first:
   - It takes the terminal's `address` from `hc run`'s JSON reply. A reply
     that does not exit 0 or names no address is a failed start.
   - It reads `state.json` again until it exists, the host exits, or
     **start wait** passes. Locally it watches the `hosts` folder and reads
     at least every **beat**, or every 250 ms when the watch fails.
     Remotely it runs `tail --from latest` again 250 ms after each answer.
   - At most once every **beat** it runs `hc get <address> --json`. A
     `state` other than `live` means the host exited. The launcher then
     reads `state.json` once more, and with none gives the last 2048
     characters of `hc read <address> --lines 20` as the reason.
   - After **start wait** it ends the host with `hc kill <address>`.
2. Pick the oldest segment such that it and every newer one hold at most
   **attach read**, from `state.segments`, and read forward from its first
   `seq`, one segment or one `tail` reply at a time. Keep only the newest
   **window** of rows.
3. Draw open cards from `state.requests`, the queue from `state.queue`,
   running `!` lines from `state.bangs`, and the agents strip from
   `state.tasks`, so what started before the read range still shows. The
   mod takes these from the first `state.json` of a run. A replayed
   `request` or `task_*` line whose `at` is before that `state.json`'s
   `beat_at` is one that `state.json` already accounts for, so it opens no
   card and changes no row. A stub whose `seq` lies before the read range
   is read by its `seq`. After each read of `state.json` and the log lines
   that read takes in, the mod checks its cards against `state.requests`.
   It opens a card for each listed request that has none, unless a log line
   closed that request already. It closes each card whose request the list
   leaves out, unless the card's `request` line has an `at` at or after
   that `state.json`'s `beat_at`. A `state.json` with no `beat_at` closes
   no card whose `request` line has an `at`. So a card follows the host even when the
   mod misses an `answered`, `cancelled` or `ack` line.
4. Follow the log:
   - Locally: watch `<root>/hosts/<id>` with `watchFolder`. On each batch,
     read on from the offset reached in the current segment, then each
     newer one, and read `state.json` and `live.json` when the batch names
     them or the folder. Every **beat** a timer also reads `state.json`,
     and the log when `segments` shows more than the mod has read, because
     Herdr may reclaim an idle watch. A new watch after a cancelled or
     failed one reloads everything. When `state.json` names a push link,
     the mod also takes each line and file from it (see "Push").
   - Remotely: a loop of `tail --from <next> --wait 20000 --live-rev <rev>`
     with an `exec` timeout of 30 s. It adds `--with-init` after a reply
     whose lines held an `initialize` line, until a reply carries `init`.

When a reply or `state.json` shows another `run`, or `tail` reports `gap`,
the mod drops its rows and attaches again.

### A dropped link

When `exec` rejects or times out for a remote session, the mod shows
"Reconnecting" and tries `tail` again from its last `seq` plus 1 after 1,
2, 4, 8, 16, then every 30 s. A dropped link never marks the session
ended. Rows stay, and commands not yet delivered stay as sending rows.

Locally, a read of a host file that rejects, or a line or `state.json` that
the mod fails to apply, also shows "Reconnecting". The mod skips the line
that failed, keeps its watch and its beat, and reads again on the next watch
batch or beat. A beat or full reload with no failure takes "Reconnecting"
away. A failure that repeats shows it once, and the beat still waits
**beat** between reads.

A local read that gives no answer for 10 s counts as a read that rejects.
The mod checks its reads every 2.5 s and gives one up only after two checks
saw it, so a check that wakes late, such as after a sleep, gives up no read.
A read that answers after it was given up changes nothing. A pass that
has no read waiting and has made no progress for 20 s, seen by two checks,
is dropped the same way: it shows "Reconnecting", the next watch batch,
beat or push runs, and anything the dropped pass does when it wakes changes
nothing. Herdr can also end the job that runs a pass, or a loop of the
reader, without running its `catch` or `finally`, so a dropped pass never
wakes and the reader stops. A reader on this computer that makes no beat and
no pass progress while the view timer runs for **lost** is replaced from that
timer. A gap between two timer runs counts as at most **timer gap**, so the
time a Mac sleeps never counts. The mod closes the old reader and its push
link, and starts a new one that reads on from just after the last line whose
rows and cards it applied in full. A reader that never finished its first
attach is followed by one that attaches from the start, and an `init.json`
read that was waiting carries over. The new reader reports the link on its
first pass, so a good pass takes "Reconnecting" away. A line that was being
applied when the job ended is applied again: a row added before the cut is
not added twice, a `!` line's result still shows, and the last ack or
`answered` line gives its refusal, close or stop again. A reader replaced
while it applied a line counts toward that line, and any line applied since
the last replacement starts the count again. The third such replacement for
one line starts after that line, writes a `skipped` trace event, and the chat
says that one entry could not be shown. Nothing an old reader does later reaches the rows or cards. A
remote reader is never replaced. A question answer whose ack or `answered`
line has not come within the answer wait gets one more full read of the
host, on the replaced reader when one was replaced in that time, for up to
**confirm wait**, before its card comes back with the not-confirmed note.
An answer from a reader that was replaced counts for nothing. The mod applies a line, `state.json` or push frame to its rows,
tasks, controls and cards with no Herdr view context. Only a timer that runs
every **view step** redraws the pane, refreshes the cards, starts the work a
line asks for, such as an upgrade or a resume, and wakes the waits between
beats, checks and retries. The same timer runs a new chat's start, which
focuses the message box and sends the first message, and the message an
Enter sends. It also wakes the wait for an answer's ack and the retries of a
message, send now, control or answer, and redraws the note a failed one
gives. Every other wait of the mod runs on the same timer: a switch to a
terminal and its stop, a takeover and Back to terminal, Continue in chat, the
open and New chat launchers, a split, the preview worker, the kept-copy
refresh and drop, and the slide and card-size waits. A Copied mark clears
from a one-shot timer of its own. The mod uses a view context only inside a
timer run or a handler Herdr calls, never after a wait. So a refused view context never stops a pass, never leaves a line half
applied, and never leaves an answer, a message, a start, a switch, a takeover
or a launcher unfinished. Once the pane closes, the timer only wakes the
waits still running, such as the start wait or a switch's hand-over, and
stops once no wait, start wait, resume, switch, takeover, launcher or split
is left. When a read is
given up or answers late, a pass is dropped, a reader is replaced, a handler throws, the beat
makes no pass for 10 s, or an open card has no size from Herdr 1 s after it opened, the mod
writes its last 300 read, watch, beat and card events to
`<root>/trace/<id>.jsonl`, outside `hosts/`, and goes on writing there for
60 s after the last such event. With no such event it writes nothing there. A
trace write of its own that gets no answer for 10 s is given up at the next
event or check, so a stuck write never stops the trace.

Remotely, a `tail` reply whose line or `state.json` the mod fails to apply
shows "Reconnecting" the same way. The mod skips the line that failed and
tries `tail` again from its last `seq` plus 1 after the same waits as a
dropped link. A reply applied with no failure takes "Reconnecting" away.

A failure to apply never hides a dead host. The mod checks for the end
before it checks its cards, and checks it again after a failure. After a
failure it takes an `ended` state or a dead host as final only when the log
has no line left to read: locally when the reader has the bytes
`state.json` lists, remotely when the reply carried no lines. Two failures
in a row that leave the reader's place unchanged also end the chat. An
`exit` line ends it at once.

### A dead host

The host is dead when any of these holds:

- The log has an `exit` line, or `state.ended` is set.
- Remotely, `tail` reports `alive: false`, and Herdr shows no live host
  terminal.
- Locally, `beat_at` is older than **stale** on two reads at least 5 s
  apart, so a computer that just woke from sleep does not count, and Herdr
  shows no live host terminal.

The live host terminal is a terminal in `terminals()` whose state is `live`,
whose label `agent-chat.session` is `<id>`, and whose address is on the
session's machine: no `<machine>/` prefix for a local session, and that
prefix for a remote one. While that terminal is live, a stale heartbeat or
`alive: false` is not an end. The mod shows "Reconnecting", goes on reading,
and checks the terminal again at every **beat** locally, or at every `tail`
reply remotely. Remotely it keeps `--wait` meanwhile. A fresh heartbeat, or
a reply with `alive: true`, takes "Reconnecting" away. There is no time
limit: the chat waits as long as Herdr shows the terminal live. When the
terminal is gone, finished or not shown, or `terminals()` fails, the mod
takes the end as before. An `exit` line or `state.ended` ends the chat even
while the terminal is live.

"Reconnecting" has three causes: a failed read or apply, a dropped link, and
this wait on a live host terminal. It goes away only when none of them is
left. A `state.json` or reply that shows another `run`, or a `gap`, does not
end the wait.

Locally, a `state.json` that is gone after the mod attached does not end the
chat while the host terminal is live. The mod keeps the last `beat_at` it
read, so once that goes stale it shows "Reconnecting" and waits as above.
Once the terminal is gone, it ends the chat as `lost`. Remotely, `tail`
exits 3 for a folder with no `state.json`, and the mod shows "Session not
found".

A host that died without `exit`, such as at a core restart, a reboot or a
lost lock, leaves `ended` null. The mod treats it as ended with reason
`lost`.

Before it takes the end as final, the mod reads the log to its end, so no
line goes missing. Remotely it leaves out `--wait` and reads on until a
reply has no lines or it has read the `exit` line.

### A closed chat pane

The host outlives the pane that started it, so the mod ends a host that no
chat pane shows. Every chat pane, New chat pane, `agent-chat-pane` header
copy and agent-chat block copy (see "The block copy") sweeps every
**sweep**. A sweep reads `terminals()`, `panes()`,
`machines()` and the shared values, and finds the hosts without a pane:

- live terminals labelled `agent-chat.session=<id>` with a lowercase UUID,
- whose `<id>` no chat pane shows. A chat pane shows the session that its
  `agent-chat.hosted` entry names,
- on a machine whose layout `machines()` reports `ready`. A machine is the
  part of the terminal's address before `/`, or this computer when it has
  none,
- that are quiet: the terminal's `status` in `terminals()` is `idle`,
  `done`, or null or missing. The host reports `working` while a turn runs
  or background work runs, background commands included, and `blocked`
  while a question or a permission waits (see "Status in Herdr"). So the
  host of a closed chat stays until its background work ends. Any other value counts as busy. A sweep does not count a busy
  host as found, so its time without a pane starts again once it is quiet.

A sweep finds nothing, and forgets what it saw, when any of these holds:

- `panes()` does not list the sweeping copy's own pane, as when the window
  goes away. A block copy has no pane, so for it the rule is that `panes()`
  lists no pane at all.
- An `agent-chat.switching` or `agent-chat.taking` entry is younger than
  **switch run**.
- A chat pane has no `agent-chat.hosted` entry, no `agent-chat.drafts`
  entry and no `agent-chat.empty` entry, such as a takeover or a start that
  has not recorded its session.

A takeover pane that ends with no session marks itself in the shared value
`agent-chat.empty`, an object keyed by pane id, `{"<pane>": true}`. It
ends that way when it gets no hand-off, when the switch fails or refuses,
when it lists the folder's sessions for a pick, or after Back to terminal.
The mark says that the pane shows no session, so the sweep goes on. The
pane drops its mark when it starts a session, and when it closes. While
it lists sessions for a pick, it keeps its terminal's `agent-chat.taking`
entry fresh, so a second Chat there starts nothing, and that entry still
holds the sweep until the pick or Back to terminal.

The sweep ends only terminals labelled `agent-chat.session`. The terminal
that the user handed to a takeover, and every terminal a switch makes,
carry `agent-chat.terminal` instead, so the sweep never ends them. Nor does
it end any other terminal, such as a herdr-chat host or a terminal that
runs Claude Code, whatever its name, program or other labels.

Before each of its sweeps, a chat pane that shows a session and has no
`agent-chat.hosted` entry writes its entry again, with its takeover token
when it came from a takeover. A New chat pane without its
`agent-chat.drafts` entry, and an ended takeover pane without its
`agent-chat.empty` entry, writes that entry again. An entry can go missing
because every write keeps only the entries of panes that `panes()` lists at
that moment, such as while a remote machine's layout loads. So a missing
entry holds the sweep only until that pane's next sweep. A takeover pane
that has not yet ended holds the sweep until it ends.

A host that each sweep has found for **orphan**, or for **duplicate** when
"Duplicate hosts" found it, with no gap longer than **orphan** between two
sweeps, ends with `hc kill <address>`. The host takes
the signal path of "Exit". The copy first records the address in the shared
value `agent-chat.ending`, an object keyed by address, `{"<address>":
<time>}`, and no copy ends that address again for **ending**.

Herdr keeps a closed window's layout, so a pane that comes back after a
window close or an app restart still shows its session, and its host keeps
running. A copy runs only while the window is open, so nothing ends then.
When the closed tab held the last chat pane, the layout's block copy or an
`agent-chat-pane` header copy ends the host within **orphan** plus one
**sweep**. A layout with neither ends it only at the next sweep of a chat
pane that opens later.

### The block copy

A layout can place agent-chat as a hidden block, the way Herdr's
`desktop-notifications` and `dock-badge` sit in 0px blocks. The block is
a copy of agent-chat with the props `{"housekeeping": true}` and no pane.
It draws an empty block and opens no chat. It runs the housekeeping that no
chat pane can run once the last chat pane closes:

- the sweep of "A closed chat pane" and "Duplicate hosts", every
  **sweep**,
- the automatic take-back of "Switch between chat and terminal", every
  **take-back step**, for every pane whose terminal a switch made,
- the `herdr.seen=<turn>` label of "Seen" below, every **take-back step**,
- the header controls of "Header controls for Glass" below, for every
  pane, every **header step**.

A copy with `housekeeping` set and a `pane` or an `overlay` in its props
is not a block copy. Add the block to the root node's `children`:

```json
{ "id": "agent-chat", "type": "block", "content": { "mod": "agent-chat", "props": { "housekeeping": true } }, "size": { "px": 0 } }
```

The block copy runs beside the `agent-chat-pane` header, so both can act
on one host or one terminal:

- Every copy records a host it ends in `agent-chat.ending` before it ends
  it, so no second copy ends that host within **ending**.
- A take-back records its terminal in `agent-chat.taking` before it splits
  a chat pane, so a second copy starts nothing for that terminal.
- Every writer of `herdr.seen` writes the host's own `turn` as it reads it
  then, so two writers set the same value.

Each Herdr window that shows the layout runs its own block copy. The
same records keep those copies apart.

**Seen.** While the active window's focused pane is a chat pane whose
`agent-chat.hosted` entry names a live host, and that host's `turn` is not
its `herdr.seen` label, the block copy runs `hc label <address>
herdr.seen=<turn>` once for that turn. When the label does not take, it
writes it again at the next **take-back step**. The `agent-chat-pane`
header does the same for its own pane.

| Name | Value | What it bounds |
|---|---|---|
| sweep | 5 s | Time between two sweeps of one copy |
| orphan | 10 s | Time a host goes without a pane before a sweep ends it |
| duplicate | 30 s | Time two or more hosts serve one session before a sweep ends the extra ones |
| ending | 60 s | Time other copies leave a host alone after one copy ended it |

### Header controls for Glass

The Glass layout's header mod, `glass`, draws controls that other mods
publish to shared keys. Its README, "Header controls from other mods",
defines the format, and agent-chat follows it. agent-chat publishes as the
mod `agent-chat`.

**Who publishes.** Two kinds of copy run the same header step, every
**header step**:

- a chat pane's own copy, for its own pane only,
- the block copy, for every pane in `panes()`.

A copy publishes nothing while `window()?.visible` is not `true`, or while
no node in `layout()` has a `header` whose `content.mod` is `glass`. It
sweeps gone panes only while the window is visible. It reads and acts on
clicks in every step.

**What it publishes.** For each pane that is shown on this screen, by the
Glass README's `shown()`:

- A pane with a terminal that is not a chat pane gets one control:
  `{id: "chat", icon: "mods/agent-chat/message-square.svg", tooltip:
  "Continue in chat", action: "show-chat"}`.
- A chat pane whose `agent-chat.hosted` entry names a session gets its
  status mark, if any, then `{id: "terminal", icon:
  "mods/agent-chat/terminal.svg", tooltip: "Continue in a terminal",
  action: "show-terminal"}`. The status is the one "Chat status for other
  mods" in the README defines. The mark has the id `status`:
  - `working`: `{icon: "mods/workspace-chrome/spinner.svg", spin: true,
    tone: "working", tooltip: "Working"}`,
  - `blocked`: `{label: "Needs you", tone: "blocked", tooltip: "Claude
    waits for you"}`,
  - `done`: `{icon: "mods/agent-chat/done.svg", tone: "done", tooltip:
    "Done"}`.
- Any other pane gets none.

The entry is `{expires: <now> + lease, controls}` under
`glass.header.controls.agent-chat.<pane>`. The first write also adds
`agent-chat` to `glass.header.publishers` when it is missing, and the pane
to `agent-chat.header-panes` when it is missing.

**When it writes.** Every write redraws the whole window, so a step writes
only:

- when the controls a shown pane should get differ from its entry, as on a
  status change,
- when a shown pane's entry has less than lease minus **renew** left. So
  the entry renews **renew** after the last write, whichever copy wrote it.
  A pane that shows again after more than **renew** gets a fresh entry in
  the next step. When two copies publish one pane, the second finds the
  entry fresh and writes nothing.
- `null` to a shown pane's entry when the pane no longer gets controls, as
  when its session ends.

A pane that is not shown is never written. Its entry runs out after
**lease**. Each step also sweeps `agent-chat.header-panes`: for each pane
that `panes()` no longer lists, it writes `null` to its controls key and
its click key, and then writes the list again without it. `close()` writes
`null` to the copy's own pane, or, in the block copy, to every listed pane.
No step writes `null` to a key that is already empty.

**Clicks.** The `glass` header writes each click to
`glass.header.click.agent-chat.<pane>` as `{id, pane, control, action,
at}`. Each copy keeps the last click id it handled per pane:

- The first time a copy meets a pane, it takes the record's current `id`
  as handled, or none when there is no record. So a click from before a
  restart runs nothing, and the first click on a pane met with no record
  runs.
- A record whose `id` is not a non-empty string is ignored.
- A click acts only when the pane still offers a control with its
  `action`.
- Before it acts, a copy reads `agent-chat.header-clicks`, an object keyed
  by pane id that holds the click id last acted on. When it already holds
  this click's id, another copy acted, and this copy does nothing.
  Otherwise the copy writes the id there, keeps only panes that
  `panes()` lists, and acts.

`show-chat` runs the same steps as the `agent-chat-pane` header's
**Continue in chat** (see "Switch between chat and terminal"): it records
the terminal in `agent-chat.taking`, splits a chat pane with props
`{takeover: <token>}`, zooms it when the terminal was alone or zoomed,
swaps it into the terminal's place and writes the `agent-chat.takeover`
entry without `auto`. When `agent-chat.taking` already holds the terminal,
as while the header's own **Continue in chat** runs, it starts nothing and
shows a notice.

`show-terminal` runs the same steps as the header's **Continue in a
terminal**: it writes `agent-chat.switch` for the pane and runs the app
command `agent-chat.switch`. The chat copy of that pane takes the entry
once, and `agent-chat.switching` refuses a second switch of one session.

| Name | Value | What it bounds |
|---|---|---|
| header step | 250 ms | Time between two header steps of one copy |
| lease | 30 s | Time an entry stays drawn after its last write |
| renew | 10 s | Time from one write of a shown pane's entry to its renewal |

**The block copy's timer is not measured.** Herdr's `AGENTS.md` says a
copy starts the first time it shows and its timers then run while it is
hidden. Nobody has measured whether a 0px block counts as shown, so
whether the block copy starts and runs its header step is not known. Herdr's
own `dock-badge` and `desktop-notifications`, and this repo's
`copy-indicator`, sit in 0px blocks and do all of their work from a
`cx.timer`, so they work only if such a copy starts. A chat pane does not
depend on the block: its own copy publishes and acts for it. A terminal
pane does: without a running block copy, it gets no Chat control in Glass.

### Duplicate hosts

The same sweep also finds extra hosts for one session, such as hosts left
from a crash, a mod reload, an older mod build, or two starts that raced.
It groups the hosts that a chat pane shows, under the same rules as
above, by machine and `<id>`. In a group of two or more, it keeps the
terminal with the greatest `created_ms` in `terminals()` and finds the
rest. A busy host is not found, as above.

The newest host is the one that holds `lock`. A host that starts while
another holds the lock refuses with code 3 during its startup, which ends
inside **duplicate**. So a newer host that is still live after
**duplicate** took the lock, and every older host has lost it.

A group finds no host when any terminal in it has no number in
`created_ms`, or when two terminals share the greatest one, because the
sweep cannot tell which host writes. Hosts of one `<id>` on two machines
are not duplicates, because each machine has its own folder and lock. An
orphan group, whose `<id>` no chat pane shows, ends whole as above.

A sweep reads only `terminals()`, `panes()`, `machines()` and shared
values, which Herdr holds in memory. It reads no file and runs no command
until it ends a host. So with nothing to end, a sweep costs the same while
the window is hidden as the copy's other timers.

### Ended, with Resume

When the host is dead, the chat shows its rows and an Ended bar in place of
the box, with the reason and **Resume**. Nothing resumes by itself but the
restart of an older host and the take-back from a terminal (see "Switch
between chat and terminal"). The reason comes from the `exit` line or
`state.ended`, with its `error`, or is `lost`.

When the reason is `session-not-found`, a resume would fail the same way.
The bar offers **New chat** instead, which opens a new session in the same
folder and machine in the chat's place, carrying the unsent texts and the
box's text in its saved draft. It also lists each `ended.unsent` entry as
text to copy.

Resume:

1. Checks the install again.
2. Reads the session's state, locally `state.json`, remotely `tail --from
   latest`. If a host runs for the id, the chat only attaches to it.
   Otherwise it runs `sessions --cwd <cwd>` with `state.json` `cwd`, and
   stops when that names `state.json` `session_id` with `host: "alive"`.
   A `state.json` that cannot be read, is of another protocol or has no
   absolute `cwd`, and a `sessions` call that fails, stop the resume.
3. Puts the old run's unsent messages back in the box, ahead of its text:
   `ended.unsent`, or `queue.items` when the host was lost, plus this
   pane's rows the host never took. It does so once per attach.
4. Starts `hc run … -- node host.mjs run --id <id> --resume` in
   `state.json` `cwd`, with the mod's current host version, and waits as
   "Attach" says, for a `state.json` whose `run` is greater than the old
   one.
5. The new run writes `start` and `history`, so the mod drops the old rows
   and draws the replayed transcript.

### Continue in chat

The palette's **Continue in chat** runs the `agent-chat-pane` header's
`continue` command in the focused pane's copy. On a terminal pane it opens
an `agent-chat` dialog with `openOverlay` and the props `{"continue":
{"terminal", "pane", "space", "cwd"}}`. The dialog:

1. Refuses while Claude Code still runs in the terminal, or when Herdr
   cannot tell. It reads `terminals()`, and `hc get --json <terminal>` when
   that names no agent.
2. Runs the install check, then `sessions --cwd <folder>` with the
   terminal's folder, and lists the sessions with **New chat** first. A
   session whose `host` is `alive` cannot be picked.
3. On a pick, checks the terminal again, then starts the chat as
   "Starting a chat" says, beside the terminal's pane. A picked session
   starts with `{"folder", "resume": true}` under its id, and New chat
   with `{"folder"}` under a new UUID.

Every host call runs in the copy that waits for its answer, so a dialog
closed with Esc leaves nothing that another copy waits on.

### Switch between chat and terminal

The `agent-chat-pane` header gives each session a Chat | Terminal switch.
Only one process runs a session at a time, so each direction ends the
other side before Claude Code starts on the session: the host with `stop`,
and Claude Code in a terminal with a typed `/exit`. The new pane takes the
old pane's place with `pane.zoom` or `pane.swap` as soon as it shows.

**Terminal, from a chat.** The header writes `agent-chat.switch`, an object
keyed by pane id, `{"<pane>": {"session": <id>, "at": <time>}}`, and runs
the app command `agent-chat.switch`. The chat copy whose pane the entry
names takes it, and marks the switch in `agent-chat.switching`, keyed by
`<id>`, so a second click starts nothing. It then:

1. Refuses when a live terminal already holds the session, and runs every
   check that can refuse before it stops anything, `sessions --cwd
   <folder>` included.
2. Splits a terminal beside the chat with `pane.split {direction: "right",
   pane: <chat pane>, argv: ["/bin/sh", "-c", <line>, "sh", <folder>,
   <session id>, <host pid>, <account folder>]}`. `<host pid>` is
   `state.json` `pid`, or empty when the host has ended. The session id is
   the last `session_id` the chat read. `<account folder>` is the last
   `state.json` `config_dir` the chat read, else the `config_dir` of
   `sessions --cwd <folder>`, else empty. Each must be an absolute path. The
   line is:

   ```sh
   cd "$1" || exit; while [ -n "$3" ] && kill -0 "$3" 2>/dev/null; do sleep 0.05; done; s="${SHELL:-/bin/sh}"; c=claude; if [ -n "$4" ]; then export AGENT_CHAT_CLAUDE_CONFIG_DIR="$4"; c='env CLAUDE_CONFIG_DIR="$AGENT_CHAT_CLAUDE_CONFIG_DIR" claude'; fi; "$s" -l -c "$c --resume <session id>"; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then if [ -n "$4" ]; then CLAUDE_CONFIG_DIR="$4" "$HOME/.local/bin/claude" --resume <session id>; else "$HOME/.local/bin/claude" --resume <session id>; fi; fi; exec "$s" -l
   ```

   The loop holds Claude Code back while the host's process lives. When
   `sessions` does not list the session, it has no transcript yet, and the
   line uses `--session-id` in place of `--resume`. With an account folder,
   `env` sets `CLAUDE_CONFIG_DIR` after the login shell's profile has run,
   so a profile or mise hook that sets another account for the folder does
   not win. The terminal's Claude Code then runs under the chat's account,
   on the session's machine. After Claude Code exits the login shell keeps
   the terminal.
3. Labels the terminal `agent-chat.terminal=<session id>` with `hc label`.
4. Sends `stop`, and waits up to **end wait** for the host to end. The
   host counts as ended when the chat's feed shows its end, or when a
   probe on the session's machine finds no process with the host's pid.
   So a frozen or slow feed cannot hold the switch back.
5. Waits up to **Claude wait** until Claude Code runs in the terminal, then
   closes the chat pane. Claude Code runs when Herdr names it, or when
   `sessions --cwd <folder> --config-dir <account folder>` shows that it
   took the session after the host ended. The switch reads `sessions` once
   when Herdr first does not name Claude Code, then each **taken step**.
   The session counts as taken when its `modified_at` is later than in that
   first read, when its `held` was `false` there and is `true` now, or when
   the first read did not list it and a later one does. A failed read, or
   a value missing on either side, counts as nothing. Herdr's foreground is
   the foreground process group's leader, which in this terminal is the
   `/bin/sh` of the line, so its foreground name and argv do not name
   Claude Code there.

Once the terminal shows in a pane, the switch never closes it and never
puts the chat back by itself. A terminal whose address is off the session's
machine is not labelled, and the switch still stops the host. When the
label fails or is skipped, the stop does not reach the host, the host
does not end within **end wait**, or the Claude wait runs out, the switch
keeps the terminal, closes the chat pane, and gives a notice. The
terminal's line holds Claude Code back while the host's process lives, so
Claude Code never runs beside the host. Only the checks before the split
refuse, and they leave the chat as it was.

**Chat, from a terminal.** The header marks the terminal in
`agent-chat.taking`, keyed by terminal address, splits an `agent-chat` pane
with props `{takeover: <token>}`, puts it in the terminal's place, and
hands over `{terminal, pane, chat, machine, cwd, at}` in
`agent-chat.takeover`, keyed by token. The chat copy then:

1. Reads which session the terminal's Claude Code runs, before anything is
   typed: Claude Code's record `sessions/<pid>.json` for the terminal's
   foreground pid, read on the terminal's machine. It looks in the account
   folder that mise sets for the terminal's folder, as "The folder's
   environment" finds it, then under `CLAUDE_CONFIG_DIR`, then under
   `~/.claude`. Of the records whose `pid` matches, it takes the one whose
   file changed last, so a stale record a crashed Claude Code left under
   another account never hides the live one. The record counts when its `sessionId` is a lowercase UUID. Its account folder is
   the one Back to terminal passes as `<account folder>`. Without a record,
   the session is the one the terminal's `agent-chat.terminal` label names,
   and without a label, the session id in the sixth item of the switch's
   `/bin/sh` argv.
2. Types `/exit` with `hc send --json --if idle <terminal> -- /exit`, and
   without `--if` when Claude Code reports `done`. It waits up to **exit
   wait** for Claude Code to exit.
3. Starts the chat in its own pane, as "Starting a chat" says: a resume
   when `sessions` lists the session, a new session under that id when it
   does not, and otherwise a session list with **New chat** first. It
   refuses a session that `sessions` lists with `host: "alive"`. The
   first `sessions` call starts once `/exit` is typed, so the switch is not
   slower, and the old Claude Code can still be ending when it answers.
   So when that answer lists the session with `held` true, the chat copy
   calls `sessions` again as soon as Claude Code reads `gone`, then
   every **held step**, and goes on as soon as an answer lists the session
   with `held` false. When every answer within **held wait** still lists it
   as held, it refuses. Once `sessions` answers, it reads Claude Code's state again,
   as in step 2, and refuses with `running` unless it reads `gone`, because
   the terminal's login shell can start Claude Code on the session again.
   With a record, `sessions` runs with `--config-dir <record's account
   folder>`, and the resume passes `--adopt` with that folder, so the chat's
   host copies the transcript into its own account.
4. Once the chat has attached, closes a terminal the switch made, and parks
   a terminal the user started with `terminal.park`. Before it closes a
   terminal the switch made, it reads Claude Code's state there again, and
   leaves the terminal alone unless it reads `gone`.

When Chat refuses or fails, as at its end or at a pick, or its chat ends
before it attaches, the pane marks the terminal in the shared value
`agent-chat.declined`, an object keyed by terminal address,
`{"<terminal>": <ms>}`. It keeps that mark fresh while it stays with no
session, and drops it after **Back to terminal** and when it closes. An
entry younger than **switch run** counts. While it counts, no copy takes
that terminal back by itself (see "Chat, by itself, once Claude Code
exits"), so no second chat pane opens beside the refused one. Chat on that
terminal is not held by it. The pane drops its terminal's
`agent-chat.taking` entry **taking linger** after the mark starts, and at
once when it closes, so the sweep goes on. Until then, a copy whose code
reads only `agent-chat.taking`, as a pane opened before this mark existed,
also starts nothing.

When a step fails, the pane offers **Back to terminal**, which brings
Claude Code back on the session in a new terminal, with the line above, no
host pid, and the account folder its record was found in. First it calls
`sessions` for the session's folder and account, through the host the
install check found. When that lists the session as `held` or `alive`, or
cannot be read, Back starts no Claude Code, gives a notice that says why,
and puts the terminal back, or leaves the pane as it is when no pane shows
the terminal. When the list cannot be read, as when the host is not
installed, the notice gives `claude --resume <session id>` to run in the
terminal once no other Claude Code runs the session. It confirms
Claude Code in that terminal as step 5 of "Terminal, from a chat" does,
reading `sessions` through the host the install check found, or through
Herdr. When the Claude wait runs out, Back closes
nothing, ends the new terminal's zoom so it stays beside the chat, and
gives a notice. Back never closes a terminal whose Claude Code it
confirmed: when the chat closed or its takeover changed during the wait,
the terminal stays open out of zoom, with a notice. A later Chat on that
terminal refuses while Herdr shows Claude Code there or a Claude Code
process holds the session, so the session never gets a second process.
A failed pane offers no **Back to terminal** when no way back can work:
no pane in `panes()` shows its terminal, and the pane does not know the
terminal's session from its record, refused with `alive`, or finds
another live chat pane whose `agent-chat.hosted` entry names the session.
It then says so and asks you to close the pane. Back with a known session
opens a new terminal, so it needs no old one, and it puts nothing away
when no pane shows the old terminal. While the terminal is still shown,
Back stays on offer. When another chat pane runs the session then, Back
starts no Claude Code and puts the terminal back.

**Chat, by itself, once Claude Code exits.** Each `agent-chat-pane` header
copy watches its own terminal every **take-back step**, and the block copy
(see "The block copy") watches the terminal of every pane the same way.
What follows says "the copy" for either. It watches only a
live terminal that a switch made: one with an `agent-chat.terminal` label
that holds a session id, or the switch's `/bin/sh` argv with a session id
in its sixth item. It reads Claude Code's state the way step 1 of
"Continue in chat" reads it from `terminals()`: `running` when the
terminal's agent report or program names Claude, `gone` when it names
another program, and unknown when it names none. A copy that has
seen `running` and then reads `gone` starts the switch above once, as the
Chat button does, with `"auto": true` in its `agent-chat.takeover` entry,
and `"fill": true` when the terminal is alone in its tab or zoomed. An
unknown read keeps what the copy has seen.

A switch that confirmed Claude Code only through `sessions` leaves
`terminals()` naming a shell, because Herdr's foreground there is the
line's `/bin/sh`. So while `terminals()` reads `gone` or unknown, and the
copy has not fired from a `running` it saw there, the copy also reads the
terminal with `hc get --json <terminal>`, one read at a time. It runs
`hc` on this computer through Herdr's `exec`, from `PATH` or else
`~/.local/bin`, with a timeout of the **probe limit**, so Herdr ends
a read that hangs. When the foreground argv is the line's (`/bin/sh`,
`-c`, then `sh` third and a session id fifth), the line still runs, and
the copy counts Claude Code as seen. When the live foreground argv is
anything else, the line has reached `exec "$s" -l`, so Claude Code has
exited. A copy that saw the line then starts the switch above once, as
for `gone`. A failed read, or a read with no foreground argv, keeps what
the copy has seen. Once a read shows the line ended, the copy reads that
terminal no more, so these reads run only while a switched session waits
for its take-back. A read that has not answered within the probe
limit is ended, and the next take-back step reads again. A read whose start
lies ahead of the clock, as after the clock was set back, is given up the
same way. The copy
drops an answer that comes after the probe limit, after a newer read
started, after its pane moved to another terminal, or once `terminals()`
no longer counts the terminal as a switch terminal or names Claude Code
there again.

A terminal that stops counting as a switch terminal clears what the copy
has seen and lets it read again. So does a move of the pane to another
terminal: what the copy saw in one terminal never starts a take-back for
another. While a
switch of the terminal to a chat runs, as after Chat typed `/exit`, or
while `agent-chat.declined` marks the terminal, the copy starts nothing
and shows no notice. That exit then counts as seen, so the copy starts
nothing for it once the mark goes.

An `auto` switch differs from Chat in these ways, so it never ends a Claude
Code that runs again or starts a host beside one:

- The copy splits the chat pane beside the terminal and leaves it there.
  The chat copy zooms it (with `fill`) and swaps it into the terminal's
  place only after every check below passes.
- It types nothing and reads no session record (`sessions/<pid>.json`). It refuses when Claude
  Code does not read `gone`, which `hc get` settles when `terminals()`
  names no program.
- The session is the one the terminal's label names, or its argv names as
  in step 1. It refuses when `sessions` does not list that session, or
  lists it as alive, and offers no list. A session listed as held waits
  for **held wait**, as in step 3 of Chat, because the copy can see `gone`
  while the old Claude Code still ends. It refuses when the session is
  still held after that.
- With a session id from the label or the argv, and before `sessions`, it
  finds the account folder that holds the session's transcript, on the
  session's machine. It looks under `projects/<name>/<session id>.jsonl`
  (see "`sessions`") in the account folder that mise sets for the folder,
  then `CLAUDE_CONFIG_DIR`, then `~/.claude`, then each `~/.claude-*` folder
  that has a `projects` folder. The newest copy wins. Without a session id
  it searches nothing and refuses, as above. When it finds one, `sessions` runs with
  `--config-dir <that folder>` and the resume passes `--adopt` with it.
  When it finds none, `sessions` runs without `--config-dir` and the resume
  passes no `--adopt`.
- On any refusal, it closes the chat pane with no notice, so the terminal
  never leaves its place.
- A failure, such as an install check or a `sessions` call that fails, or
  an error, is not a refusal. The chat copy swaps the pane into the
  terminal's place and shows the failure with **Back to terminal**, as
  Chat does.

`sessions` runs on the session's machine, so the `held` check and the
host's own startup check cover a remote session too. The Chat button stays
the manual way back.

**Resume, from another mod.** Another mod writes `agent-chat.resume` in the
same shape as `agent-chat.switch` and runs the app command
`agent-chat.resume`. The chat copy whose pane and session the entry names
takes it and runs the Ended bar's Resume, with the same checks. A chat that
cannot resume, because its session still runs or Claude Code no longer has
the session, starts nothing and gives a notice.

| Name | Value | What it bounds |
|---|---|---|
| switch hand-off | 10 s | Age of an `agent-chat.switch`, `agent-chat.resume` or `agent-chat.takeover` entry, past which a copy takes it as no request |
| switch run | 120 s | Age of an `agent-chat.switching`, `agent-chat.taking` or `agent-chat.declined` entry, past which a switch no longer counts as running |
| held wait | 5 s | Wait, after Claude Code reads `gone`, for `sessions` to list the session as no longer held |
| held step | 250 ms | Time between two `sessions` calls in the held wait |
| taking linger | 3 s | Time a refused or failed Chat pane keeps its terminal's `agent-chat.taking` entry after it marks `agent-chat.declined` |
| end wait | 30 s | Wait for the host to end after the switch's `stop` |
| gone probe | 5 s | `exec` timeout of the probe that looks for the host's pid |
| show wait | 10 s | Wait for the new terminal to show in Herdr's pane list |
| Claude wait | 20 s | Wait for Claude Code to run in the new terminal |
| taken step | 1 s | Time between two `sessions` reads while the Claude wait cannot confirm Claude Code |
| exit wait | 30 s | Wait for Claude Code to exit after the send of `/exit` returns |
| take-back step | 1 s | Time between two reads of a switch terminal by its header copy or the block copy |
| probe limit | 5 s | Wait for one `hc get` read of a switch terminal's foreground, at which Herdr ends it and the copy reads again |

While a switch of the session runs, or a terminal holds the session,
Resume and New chat start nothing.

## The memory bound

All mods share one script VM capped at 256 MiB, so nothing the mod holds
may grow with a session's length. Per chat it holds:

- at most **window** of rows, the oldest going first.
- one raw read at a time: one segment, or one `tail` reply, dropped once
  converted.
- the latest `live.json`, `state.json` and `init.json`, each within its
  bound. A running Bash row shows its `outputs` entry from that `live.json`.
- pending rows within **pending**, and the commands of at most 20 running
  `!` lines.
- one card per open request, and at most **tasks** rows in the agents
  strip, each step cut to 80 characters.

The host side stays bounded too: no partials, polled Bash output or
`thinking_tokens` in the log, at most **outputs** polled tasks, every line
within **line**, every file within its bound, queued text within
**pending**, a run's log within **run log**, `!` output within **bang
output**, rate-limited notices, and each ended or lost host's folder gone
after **retention**. The host is a Node process outside Herdr, so its
memory does not count against the VM, and it still reads transcripts and
logs as streams.
